const preference = 'totp-now.theme';

// Each built-in theme can decorate the shared controls. Only timing information
// goes to update(). A theme that owns resources releases them in destroy().
const themes = {
  original: { name: '原版', color: '#f3f6f4' },
  instrument: { name: '精密仪表', color: '#d6d5d4', errorInDisplay: true },
  spectrum: { name: '光谱圆环', color: '#020410', mount: mountSpectrum },
  station: { name: '像素车站', color: '#29194d', errorInDisplay: true, mount: mountStation },
};

function mountStation() {
  const train = document.querySelector('.train');
  return {
    update({ fraction, continuous }) {
      train.classList.toggle('moving', continuous);
      train.style.setProperty('--position', fraction);
    },
    reset() {
      train.classList.remove('moving');
      train.style.removeProperty('--position');
    },
  };
}

function mountSpectrum() {
  const optics = document.querySelector('.optics');
  const ribbons = optics.querySelector('.ribbons');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let disposed = false;
  let pulse;

  // Paint the digits before doing the more expensive, optional artwork.
  let frame;
  import('./themes/spectrum/spectrum.js').then(({ drawSpectrum }) => {
    if (disposed) return;
    function paint() {
      const canvas = document.createElement('canvas');
      const prism = document.createElement('canvas');
      canvas.width = canvas.height = 1536;
      prism.width = prism.height = 1024;
      prism.className = 'prism';
      try {
        drawSpectrum(canvas, prism);
        ribbons.replaceChildren(canvas, prism);
      } catch { /* Keep the CSS scale if canvas drawing fails. */ }
    }
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(paint); });
  }).catch(() => { /* The illustration is optional. */ });

  function stopPulse() {
    pulse?.cancel();
    pulse = undefined;
  }
  reducedMotion.addEventListener('change', stopPulse);
  document.addEventListener('visibilitychange', stopPulse);

  return {
    update({ fraction, step, continuous, rollover }) {
      const sweep = reducedMotion.matches ? step : fraction;
      optics.classList.toggle('sweeping', continuous);
      optics.style.setProperty('--sweep', `${sweep}turn`);
      if (rollover && !reducedMotion.matches && !document.hidden) {
        stopPulse();
        pulse = ribbons.animate?.([
          { transform: 'scale(.985)', opacity: .24 },
          { transform: 'scale(1)', opacity: 1 },
        ], { duration: 560, easing: 'cubic-bezier(.2,.8,.25,1)' });
      }
    },
    reset() {
      stopPulse();
      optics.classList.remove('sweeping');
      optics.style.removeProperty('--sweep');
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(frame);
      reducedMotion.removeEventListener('change', stopPulse);
      document.removeEventListener('visibilitychange', stopPulse);
      for (const canvas of ribbons.children) canvas.width = 0;
      ribbons.replaceChildren();
    },
  };
}

function hasStyles(id) {
  // A blocked same-origin stylesheet can still expose an empty or unreadable sheet.
  try {
    const link = document.querySelector(`link[data-style="${id}"]`);
    return Boolean(link?.sheet?.cssRules.length);
  } catch {
    return false;
  }
}

export function setupThemes(onChange) {
  const picker = document.getElementById('theme');
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const error = document.getElementById('error');
  const field = document.querySelector('.field');
  const cell = document.querySelector('.code-cell');
  const available = new Set();
  let active;

  for (const [id, theme] of Object.entries(themes)) {
    const option = new Option(theme.name, id);
    option.disabled = !hasStyles(id);
    if (!option.disabled) available.add(id);
    picker.add(option);
  }

  function detach() {
    active?.reset();
    active?.destroy?.();
    active = undefined;
  }

  function activate(id) {
    detach();
    const theme = themes[id];
    document.documentElement.dataset.theme = id;
    themeColor.content = theme.color;
    picker.value = id;
    picker.title = `切换主题（当前为${theme.name}）`;
    if (theme.errorInDisplay) cell.prepend(error);
    else field.append(error);
    try {
      active = theme.mount?.();
    } catch { /* The shared controls also work without the decoration. */ }
  }

  let saved;
  try {
    saved = localStorage.getItem(preference);
  } catch { /* Storage may be disabled. */ }
  const fallback = available.values().next().value ?? 'original';
  activate(available.has(saved) ? saved : fallback);

  picker.addEventListener('change', () => {
    const id = picker.value;
    if (!available.has(id)) return;
    activate(id);
    onChange();
    try {
      localStorage.setItem(preference, id);
    } catch { /* The selection still applies for this visit. */ }
  });

  return {
    update(time) {
      try {
        active?.update(time);
      } catch {
        // A failed animation must never stop the clock or leave an old code enabled.
        detach();
      }
    },
    reset() { active?.reset(); },
  };
}
