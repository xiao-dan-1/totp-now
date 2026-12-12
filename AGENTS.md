# Repository Guidelines

## Project Structure

This browser-based TOTP calculator takes a Base32 setup key and displays a six-digit code and its remaining validity. `index.html` contains the shared form and theme picker. `styles.css` provides their base styles. In `src/`, `config.js` validates settings, `totp.js` decodes Base32 and calculates codes, and `app.js` handles input, the countdown and clipboard actions.

`src/themes.js` registers the four built-in themes and manages switching and cleanup. Each theme's styles and assets live in `src/themes/<id>/`. Scope styles to the active `data-theme`. Reuse the shared controls and clock. Theme hooks receive timing data and release their listeners, animations and drawing resources on exit. See `README.md` for the theme interface.

## Local Development

Run `python3 -m http.server 8000 --bind 127.0.0.1` from the repository root and open `http://127.0.0.1:8000`. On Windows, use `python` if that is the Python 3 launcher. The static app has no build step or lint command. Use HTTPS for deployment and preserve the relative paths of `index.html`, `styles.css` and `src/`. Keep the footer version in sync with page releases. Document new tooling in `README.md`.

## Coding Style

Use two spaces for indentation in HTML, CSS, and JavaScript. Use `camelCase` for JavaScript functions and variables and `kebab-case` for CSS classes. Pass an explicit timestamp to the TOTP calculation so tests can use a fixed clock. Keep countdown and clipboard behavior in the UI module.

## Testing

- Run `node --test tests/totp.mjs` with Node.js 24 to check the default SHA-1, 30-second, six-digit configuration against public RFC test vectors, Base32 validation, leading zeroes and time-window boundaries.
- Run `python tests/themes.py` with Chrome and Python Playwright installed (`python -m pip install playwright`). It starts a temporary localhost server and checks repeated switching, copying, rollover, clearing, preference storage and fallback behavior.
- The browser test intercepts clipboard writes and simulates tab visibility changes. For device checks, verify that pasting yields six contiguous digits and that returning from the background refreshes the code. Use public test keys in fixtures and screenshots.

## Key Handling

Compute codes locally with Web Crypto. Preserve the input when switching themes and clear it on reset or page exit. Keep keys out of URLs, logs, network requests and persistent browser storage. Persist only the theme ID under `totp-now.theme`. Verify key handling in the browser after changes to input or analytics.

## Commits and Pull Requests

Use short, imperative subjects such as `Add Base32 input validation`. In pull requests, describe the user-facing change and how you verified it. Link a relevant issue when available and include a screenshot for visible UI changes.
