'use strict';

// Run in the head so the first paint and subsequent switches use the same rotation.
const setupThemes = (() => {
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

  function themeForDate(nowMs) {
    const date = new Date(nowMs);
    // Count local calendar days, not elapsed 24-hour periods across DST changes.
    const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
    return rotation.at(day % rotation.length);
  }

  const themeColor = document.querySelector('meta[name="theme-color"]');
  const available = Object.keys(themes).filter(hasStyles);
  const rotation = available.length ? available : ['original'];
  let saved = 'daily';
  try {
    saved = localStorage.getItem(preference) ?? 'daily';
  } catch { /* Storage may be disabled. */ }
  const initialSelection = saved === 'daily' || available.includes(saved) ? saved : rotation[0];

  function applyTheme(id) {
    document.documentElement.dataset.theme = id;
    themeColor.content = themes[id].color;
  }

  applyTheme(initialSelection === 'daily' ? themeForDate(Date.now()) : initialSelection);

  // app.js attaches controls and decorations once the body is available.
  return function setupThemes(onChange) {
    const picker = document.getElementById('theme');
    const label = document.getElementById('theme-label');
    const error = document.getElementById('error');
    const field = document.querySelector('.field');
    const cell = document.querySelector('.code-cell');
    const daily = new Option('每日轮换', 'daily');
    let today;
    let currentId;
    let active;

    picker.add(daily);
    for (const [id, theme] of Object.entries(themes)) {
      const option = new Option(theme.name, id);
      option.disabled = !available.includes(id);
      picker.add(option);
    }

    function detach() {
      active?.reset();
      active?.destroy?.();
      active = undefined;
    }

    function activate(id) {
      if (id === currentId) return;
      detach();
      currentId = id;
      const theme = themes[id];
      applyTheme(id);
      if (theme.errorInDisplay) cell.prepend(error);
      else field.append(error);
      try {
        active = theme.mount?.();
      } catch { /* The shared controls also work without the decoration. */ }
    }

    function sync(nowMs, selectionChanged = false) {
      const scheduled = themeForDate(nowMs);
      if (!selectionChanged && today === scheduled) return;
      today = scheduled;
      daily.text = `每日轮换（今日：${themes[today].name}）`;

      // Keep the saved mode separate from the theme currently on screen.
      const id = daily.selected ? today : picker.value;
      label.textContent = daily.selected ? '轮换' : '主题';
      picker.title = daily.selected ? daily.text : `切换主题（当前为${themes[id].name}）`;
      activate(id);
    }

    picker.value = initialSelection;
    sync(Date.now());

    picker.addEventListener('change', () => {
      const id = picker.value;
      if (id !== daily.value && !available.includes(id)) return;
      sync(Date.now(), true);
      onChange();
      try {
        localStorage.setItem(preference, id);
      } catch { /* The selection still applies for this visit. */ }
    });

    return {
      sync,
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
  };
})();
