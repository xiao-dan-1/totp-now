import { clockAt, counterAt } from './clock.js';
import { expiryWarningSeconds, loadConfig } from './config.js';
import { decodeBase32, generateTotp } from './totp.js';
import { setupThemes } from './themes.js';

const secret = document.getElementById('secret');
const clearButton = document.getElementById('clear');
const copy = document.getElementById('copy');
const copyLabel = copy.querySelector('span');
const code = document.getElementById('code');
const progress = document.getElementById('progress');
const readout = progress.closest('.readout');
const remaining = document.getElementById('remaining');
const error = document.getElementById('error');
const keyNotice = document.getElementById('key-notice');
const feedback = document.getElementById('feedback');
const copyFailure = copy.querySelector('.copy-failure');
const typingDelayMs = 350;

function start(config, subtle, clipboard) {
  let key = null;
  let revision = 0;
  let validationTimer;
  let composing = false;
  let clock = null;
  let currentCode = '';
  let hasGeneratedCode = false;
  let copyAttempt = 0;
  let pendingCopyFeedback = '';
  let copyFeedbackTimer;
  const theme = setupThemes(() => refresh());
  if (!subtle) throw new Error('请通过 HTTPS 或 localhost 打开此页面。');

  function showFeedback(message, visible = false) {
    feedback.classList.toggle('visually-hidden', !visible);
    feedback.textContent = message;
    if (visible && message) {
      // The station theme shows failures inside the button instead of below it.
      const target = copyFailure.getClientRects().length ? copyFailure : feedback;
      const { top, bottom } = target.getBoundingClientRect();
      if (top < 0 || bottom > window.innerHeight) {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }

  function setCopyFeedback(state = 'idle') {
    window.clearTimeout(copyFeedbackTimer);
    const copied = state === 'copied';
    copy.classList.toggle('is-copied', copied);
    copy.classList.toggle('is-failed', state === 'failed');
    copyLabel.textContent = copied ? '已复制' : '复制验证码';
    if (copied) {
      showFeedback('已复制');
    } else if (state === 'retry') {
      showFeedback('本次未复制，请再点一次。', true);
    } else if (state === 'expired') {
      showFeedback('刚复制的是旧码，请重新复制。', true);
    } else if (state === 'failed') {
      showFeedback('复制失败，请手动复制验证码。', true);
    } else {
      showFeedback('', true);
    }
    if (copied || state === 'retry' || state === 'expired') {
      copyFeedbackTimer = window.setTimeout(() => setCopyFeedback(), 1800);
    }
  }

  function clearCode(placeholder = '') {
    currentCode = '';
    code.textContent = placeholder;
    code.classList.toggle('code-pending', placeholder !== '');
    setCopyFeedback();
    // Keep keyboard focus on the button during an automatic refresh.
    copy.disabled = !hasGeneratedCode;
    copy.setAttribute('aria-disabled', 'true');
  }

  function resetResult() {
    revision += 1;
    window.clearTimeout(validationTimer);
    validationTimer = undefined;
    key = null;
    clock = null;
    hasGeneratedCode = false;
    pendingCopyFeedback = '';
    keyNotice.textContent = '';
    error.textContent = '';
    clearButton.disabled = secret.value.length === 0;
    secret.removeAttribute('aria-invalid');
    clearCode();
    progress.value = 0;
    const period = document.createElement('strong');
    period.textContent = config.periodSeconds;
    remaining.replaceChildren('每 ', period, ' 秒更新');
    readout.classList.remove('is-active', 'is-expiring');
    readout.style.removeProperty('--life');
    theme.reset();
  }

  function renderCountdown(secondsLeft, step) {
    const expiring = secondsLeft <= expiryWarningSeconds;
    progress.value = secondsLeft;
    const seconds = document.createElement('strong');
    seconds.textContent = String(secondsLeft).padStart(expiring ? 1 : 2, '0');
    remaining.replaceChildren(expiring ? '' : '剩余 ', seconds, expiring ? ' 秒后更新' : ' 秒');
    readout.classList.add('is-active');
    readout.classList.toggle('is-expiring', expiring);
    readout.style.setProperty('--life', step);
  }

  function refresh(tick = false) {
    const nowMs = Date.now();
    theme.sync(nowMs);
    if (!key) return;

    const previous = clock;
    clock = clockAt(nowMs, config.periodSeconds, previous, tick);
    const { counter, secondsLeft, ...time } = clock;
    if (secondsLeft !== previous?.secondsLeft) renderCountdown(secondsLeft, time.step);
    theme.update(time);
    if (counter !== previous?.counter) void updateCode(nowMs, counter);
  }

  function isCurrent(inputRevision, counter) {
    return revision === inputRevision && clock?.counter === counter;
  }

  async function updateCode(nowMs, counter) {
    clearCode(hasGeneratedCode ? '正在更新…' : '正在生成…');
    const activeRevision = revision;
    try {
      const result = await generateTotp(subtle, key, nowMs, config);
      if (!isCurrent(activeRevision, counter)) return;
      if (counterAt(Date.now(), config.periodSeconds) !== counter) {
        refresh();
        return;
      }
      currentCode = result;
      // A visual gap keeps manually copied codes free of whitespace.
      const lastDigits = document.createElement('span');
      lastDigits.textContent = result.slice(3);
      code.replaceChildren(result.slice(0, 3), lastDigits);
      code.classList.remove('code-pending');
      copy.disabled = false;
      copy.removeAttribute('aria-disabled');
      // Give the user the full retry interval once the new code is ready.
      if (pendingCopyFeedback) {
        setCopyFeedback(pendingCopyFeedback);
        pendingCopyFeedback = '';
      } else if (!hasGeneratedCode) {
        showFeedback('验证码已生成，可复制。');
      }
      hasGeneratedCode = true;
    } catch {
      if (!isCurrent(activeRevision, counter)) return;
      resetResult();
      error.textContent = '无法生成验证码，请重新输入密钥。';
    }
  }

  async function updateSecret() {
    window.clearTimeout(validationTimer);
    validationTimer = undefined;
    const looksLikeCode = /^\d{6}$/.test(secret.value.replace(/\s/g, ''));

    let bytes;
    try {
      bytes = decodeBase32(secret.value);
    } catch (failure) {
      secret.setAttribute('aria-invalid', 'true');
      error.textContent = looksLikeCode ? '请粘贴绑定密钥，而不是六位验证码。' : failure.message;
      return;
    }
    if (looksLikeCode) keyNotice.textContent = '这可能是验证码，请核对绑定密钥。';

    const activeRevision = revision;
    clearCode('正在生成…');
    try {
      const importedKey = await subtle.importKey(
        'raw', bytes, { name: 'HMAC', hash: config.hash }, false, ['sign'],
      );
      if (revision !== activeRevision) return;
      key = importedKey;
      refresh();
    } catch {
      if (revision !== activeRevision) return;
      resetResult();
      error.textContent = '无法读取密钥，请重新输入。';
    } finally {
      bytes.fill(0);
    }
  }

  function clearSecret() {
    composing = false;
    secret.value = '';
    resetResult();
  }

  function handleInput(event) {
    // Invalidate the old result now; only defer work on the new value.
    resetResult();
    if (composing || event.isComposing || !secret.value.trim()) return;
    if (event.inputType === 'insertFromPaste') void updateSecret();
    else validationTimer = window.setTimeout(updateSecret, typingDelayMs);
  }

  secret.addEventListener('input', handleInput);
  secret.addEventListener('compositionstart', () => {
    composing = true;
    resetResult();
  });
  secret.addEventListener('compositionend', event => {
    composing = false;
    handleInput(event);
  });
  secret.addEventListener('blur', event => {
    if (validationTimer !== undefined && event.relatedTarget !== clearButton) {
      void updateSecret();
    }
  });
  clearButton.addEventListener('click', () => {
    clearSecret();
    secret.focus();
    showFeedback('密钥已清空。');
  });
  copy.addEventListener('click', async () => {
    const attempt = ++copyAttempt;
    refresh();
    if (!currentCode) {
      pendingCopyFeedback = 'retry';
      showFeedback('验证码正在更新，请重试。', true);
      return;
    }

    const copiedRevision = revision;
    const copiedCounter = clock.counter;
    let result = 'copied';
    try {
      await clipboard.writeText(currentCode);
    } catch {
      result = 'failed';
    }
    if (revision !== copiedRevision || attempt !== copyAttempt) return;
    // The write can finish across a boundary, before or after the next tick.
    const completedCounter = counterAt(Date.now(), config.periodSeconds);
    if (completedCounter !== clock.counter) refresh();
    if (result === 'copied' && completedCounter !== copiedCounter) result = 'expired';
    if (currentCode) setCopyFeedback(result);
    else pendingCopyFeedback = result;
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  window.addEventListener('pageshow', () => refresh());
  window.addEventListener('pagehide', clearSecret);
  window.setInterval(() => refresh(true), 200);
  progress.max = config.periodSeconds;
  progress.style.setProperty('--period', config.periodSeconds);
  clearSecret();
  secret.disabled = false;
}

try {
  const config = loadConfig();
  const subtle = globalThis.crypto?.subtle;
  start(config, subtle, navigator.clipboard);
} catch (failure) {
  error.textContent = failure.message;
}
