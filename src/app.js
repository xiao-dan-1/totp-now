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
const feedback = document.getElementById('feedback');

function start(config, subtle, clipboard) {
  let key = null;
  let revision = 0;
  let clock = null;
  let currentCode = '';
  let hasGeneratedCode = false;
  let copyNeedsRetry = false;
  let copyFeedbackTimer;
  const theme = setupThemes(() => refresh());
  if (!subtle) throw new Error('请通过 HTTPS 或 localhost 打开此页面。');

  function showFeedback(message, visible = false) {
    feedback.classList.toggle('visually-hidden', !visible);
    feedback.textContent = message;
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
      feedback.scrollIntoView({ block: 'nearest' });
    } else if (state === 'failed') {
      showFeedback('复制失败，请手动复制验证码。', true);
    } else {
      showFeedback('', true);
    }
    if (copied || state === 'retry') {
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
    key = null;
    clock = null;
    hasGeneratedCode = false;
    copyNeedsRetry = false;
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
    if (!key) return;

    const nowMs = Date.now();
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
      if (copyNeedsRetry) {
        copyNeedsRetry = false;
        setCopyFeedback('retry');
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
    resetResult();
    if (!secret.value.trim()) return;

    let bytes;
    try {
      bytes = decodeBase32(secret.value);
    } catch (failure) {
      secret.setAttribute('aria-invalid', 'true');
      error.textContent = failure.message;
      return;
    }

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
    secret.value = '';
    resetResult();
  }

  secret.addEventListener('input', updateSecret);
  clearButton.addEventListener('click', () => {
    clearSecret();
    secret.focus();
    showFeedback('密钥已清空。');
  });
  copy.addEventListener('click', async () => {
    refresh();
    if (!currentCode) {
      copyNeedsRetry = true;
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
    if (isCurrent(copiedRevision, copiedCounter)) setCopyFeedback(result);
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
  if (!CSS.supports('-webkit-text-security', 'disc')) secret.type = 'password';
  secret.disabled = false;
}

try {
  const config = loadConfig();
  const subtle = globalThis.crypto?.subtle;
  start(config, subtle, navigator.clipboard);
} catch (failure) {
  error.textContent = failure.message;
}
