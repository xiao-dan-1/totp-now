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
  const periodMs = config.periodSeconds * 1000;
  let key = null;
  let revision = 0;
  let windowStartMs = null;
  let currentCode = '';
  let hasGeneratedCode = false;
  let copiedTimer;
  const theme = setupThemes(() => void refresh());
  if (!subtle) throw new Error('请通过 HTTPS 或 localhost 打开此页面。');

  function showFeedback(message, visible = false) {
    feedback.classList.toggle('visually-hidden', !visible);
    feedback.textContent = message;
  }

  function setCopied(copied, failed = false) {
    window.clearTimeout(copiedTimer);
    copy.classList.toggle('is-copied', copied);
    copy.classList.toggle('is-failed', failed);
    copyLabel.textContent = copied ? '已复制' : '复制验证码';
    if (copied) {
      copiedTimer = window.setTimeout(() => setCopied(false), 1800);
    }
  }

  function clearCode(placeholder = '') {
    currentCode = '';
    code.textContent = placeholder;
    code.classList.toggle('code-pending', placeholder !== '');
    setCopied(false);
    // Keep keyboard focus on the button during an automatic refresh.
    copy.disabled = !hasGeneratedCode;
    copy.setAttribute('aria-disabled', 'true');
  }

  function resetResult() {
    revision += 1;
    key = null;
    windowStartMs = null;
    hasGeneratedCode = false;
    error.textContent = '';
    showFeedback('', true);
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

  async function refresh(tick = false) {
    if (!key) return;

    const nowMs = Date.now();
    const startMs = Math.floor(nowMs / periodMs) * periodMs;
    const remainingMs = startMs + periodMs - nowMs;
    const secondsLeft = Math.ceil(remainingMs / 1000);
    const continuous = tick && windowStartMs === startMs && Math.abs(progress.value - secondsLeft) <= 1;
    const rollover = tick && windowStartMs === startMs - periodMs && nowMs - startMs < 400;
    if (progress.value !== secondsLeft) {
      const expiring = secondsLeft <= expiryWarningSeconds;
      progress.value = secondsLeft;
      const seconds = document.createElement('strong');
      seconds.textContent = String(secondsLeft).padStart(expiring ? 1 : 2, '0');
      remaining.replaceChildren(expiring ? '' : '剩余 ', seconds, expiring ? ' 秒后更新' : ' 秒');
      readout.classList.add('is-active');
      readout.classList.toggle('is-expiring', expiring);
      readout.style.setProperty('--life', progress.position);
    }
    theme.update({ fraction: remainingMs / periodMs, step: progress.position, continuous, rollover });
    if (windowStartMs === startMs) return;

    windowStartMs = startMs;
    clearCode(hasGeneratedCode ? '正在更新…' : '正在生成…');
    showFeedback('', true);
    const activeRevision = revision;
    try {
      const result = await generateTotp(subtle, key, nowMs, config);
      if (revision !== activeRevision || windowStartMs !== startMs) return;
      if (Math.floor(Date.now() / periodMs) * periodMs !== startMs) {
        void refresh();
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
      // Announce the first result or a retry, never every automatic refresh.
      if (!hasGeneratedCode || feedback.textContent) {
        showFeedback('验证码已生成，可复制。');
        hasGeneratedCode = true;
      }
    } catch {
      if (revision !== activeRevision || windowStartMs !== startMs) return;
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
      void refresh();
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
    void refresh();
    if (!currentCode) {
      showFeedback('验证码正在更新，请重试。', true);
      return;
    }

    const copiedRevision = revision;
    const copiedWindowMs = windowStartMs;
    let message = '已复制';
    try {
      await clipboard.writeText(currentCode);
    } catch {
      message = '复制失败，请手动复制验证码。';
    }
    if (copiedRevision !== revision || copiedWindowMs !== windowStartMs) return;
    const copied = message === '已复制';
    setCopied(copied, !copied);
    showFeedback(message, !copied);
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refresh();
  });
  window.addEventListener('pageshow', () => void refresh());
  window.addEventListener('pagehide', clearSecret);
  window.setInterval(() => void refresh(true), 200);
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
