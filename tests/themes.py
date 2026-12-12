"""Run with python tests/themes.py using Python Playwright and installed Chrome."""

from base64 import b32encode
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
KEY = b32encode(b"12345678901234567890").decode()  # RFC 6238, Appendix B
PREFERENCE = "totp-now.theme"
THEMES = ["instrument", "spectrum", "station", "original"]


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check_themes(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(error))
    page.on("request", lambda request: check_request(request, url, errors))
    page.add_init_script("""
      window.nowMs = 1111111109999;
      Date.now = () => window.nowMs;
      window.writes = [];
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async text => window.writes.push(text) }
      });
      const start = window.setInterval;
      const stop = window.clearInterval;
      window.timers = new Set();
      window.setInterval = (fn, delay, ...args) => {
        const id = start(() => { if (!window.paused) fn(...args); }, delay);
        window.timers.add(id);
        return id;
      };
      window.clearInterval = id => {
        window.timers.delete(id);
        stop(id);
      };
    """)
    theme = page.locator("#theme")
    root = page.locator("html")
    secret = page.locator("#secret")
    code = page.locator("#code")
    copy = page.locator("#copy")
    progress = page.locator("#progress")

    def switch(name):
        theme.select_option(name)
        expect(root).to_have_attribute("data-theme", name)
        if name != "spectrum":
            expect(page.locator("canvas")).to_have_count(0)

    page.goto(url)
    expect(theme).to_have_value("original")
    page.keyboard.press("Tab")
    expect(theme).to_be_focused()
    page.keyboard.press("Tab")
    expect(secret).to_be_focused()
    secret.fill(KEY)
    expect(code).to_have_text("081804")
    for i in range(50):
        switch(THEMES[i % len(THEMES)])
        expect(secret).to_have_value(KEY)
        expect(code).to_have_text("081804")
        expect(progress).to_have_js_property("value", 1)
        assert page.evaluate("window.timers.size") == 1
        if i < len(THEMES):
            if THEMES[i] == "spectrum":
                expect(page.locator("canvas")).to_have_count(2)
            secret.focus()
            page.keyboard.press("Tab")
            expect(page.locator("#clear")).to_be_focused()
            page.keyboard.press("Tab")
            expect(copy).to_be_focused()
            page.keyboard.press("Enter")
    assert page.evaluate("window.writes") == ["081804"] * len(THEMES)

    # Cross the exact 30-second boundary, then resume a tab with its timer paused.
    # A broken decorative animation must not leave the old code available.
    expect(root).to_have_attribute("data-theme", "spectrum")
    page.evaluate("""() => {
      Element.prototype.animate = () => { throw Error('Animation unavailable'); };
      window.nowMs = 1111111110000;
    }""")
    expect(code).to_have_text("050471")
    expect(progress).to_have_js_property("value", 30)
    copy.click()
    assert page.evaluate("window.writes.at(-1)") == "050471"
    page.evaluate("""() => {
      window.paused = true;
      window.nowMs = 1234567890000;
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    expect(code).to_have_text("005924")
    secret.fill("A0")
    switch("station")
    expect(secret).to_have_attribute("aria-invalid", "true")
    expect(page.locator("#error")).not_to_be_empty()
    expect(copy).to_be_disabled()
    secret.fill(KEY)
    expect(code).to_have_text("005924")
    page.locator("#clear").click()
    switch("instrument")
    expect(secret).to_have_value("")
    expect(code).to_be_empty()
    expect(copy).to_be_disabled()

    secret.fill(KEY)
    expect(code).to_have_text("005924")
    assert page.evaluate("({ ...localStorage })") == {PREFERENCE: "instrument"}
    assert page.evaluate("sessionStorage.length") == 0
    page.reload()
    expect(root).to_have_attribute("data-theme", "instrument")
    expect(theme).to_have_value("instrument")
    expect(secret).to_have_value("")
    expect(code).to_be_empty()
    page.route("**/instrument/theme.css", lambda route: route.abort())
    page.reload()
    expect(theme).to_have_value("original")
    expect(theme.locator("option[value=instrument]")).to_have_js_property("disabled", True)
    page.evaluate("key => localStorage.setItem(key, 'unknown')", PREFERENCE)
    page.reload()
    expect(root).to_have_attribute("data-theme", "original")
    page.add_init_script("""Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage unavailable', 'SecurityError'); }
    });""")
    page.reload()
    expect(theme).to_have_value("original")
    switch("spectrum")
    secret.fill(KEY)
    expect(code).to_have_text("081804")
    assert not errors, errors


def check_mobile(browser, url):
    page = browser.new_page(is_mobile=True, has_touch=True, reduced_motion="reduce",
                            viewport={"width": 320, "height": 568})
    page.add_init_script("""
      Date.now = () => 1234567890000;
      window.writes = [];
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async text => window.writes.push(text) }
      });
    """)
    page.goto(url)
    secret = page.locator("#secret")
    for name in THEMES:
        page.select_option("#theme", name)
        expect(page.locator("html")).to_have_attribute("data-theme", name)
        for width, height in [(320, 568), (568, 320), (390, 844), (844, 390)]:
            page.set_viewport_size({"width": width, "height": height})
            secret.tap()
            expect(secret).to_be_focused()
            secret.fill(KEY)
            expect(page.locator("#code")).to_have_text("005924")
            page.evaluate("document.fonts.ready")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (name, width)
            for selector in ["#theme", "#secret", "#clear", "#copy"]:
                box = page.locator(selector).bounding_box()
                assert box and min(box["width"], box["height"]) >= 44, (name, width, selector, box)
                assert box["x"] >= 0 and box["x"] + box["width"] <= width, (name, width, selector)
            page.locator("#copy").tap()
            assert page.evaluate("window.writes.splice(0)") == ["005924"], (name, width)
            page.locator("#clear").tap()
            expect(secret).to_have_value("")
            expect(page.locator("#code")).to_be_empty()
            expect(page.locator("#copy")).to_be_disabled()
    page.close()


def check_request(request, url, errors):
    if not request.url.startswith(url) or KEY in request.url or KEY in (request.post_data or ""):
        errors.append("Unexpected request or test key in request")


if __name__ == "__main__":
    handler = partial(QuietHandler, directory=ROOT)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with pw.chromium.launch(channel="chrome", headless=True) as browser:
                url = f"http://127.0.0.1:{server.server_port}/"
                check_themes(browser.new_page(), url)
                check_mobile(browser, url)
        finally:
            server.shutdown()
    print("Four themes passed on desktop and emulated mobile.")
