"""Run with python tests/themes.py using Python Playwright and installed Chrome."""

from base64 import b32encode
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
KEY = b32encode(b"12345678901234567890").decode()  # RFC 6238, Appendix B
OTHER_KEY = b32encode(b"foobar").decode()  # RFC 4648, Section 10
PREFERENCE = "totp-now.theme"
THEMES = ["instrument", "spectrum", "station", "original"]


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def mock_clipboard(page):
    page.add_init_script("""
      window.writes = [];
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async text => window.writes.push(text) }
      });
    """)


def check_copy_retry(page, url):
    mock_clipboard(page)
    page.clock.install(time=1111111100)
    page.goto(url)
    page.clock.pause_at(1111111109)
    code = page.locator("#code")
    copy = page.locator("#copy")
    feedback = page.locator("#feedback")
    retry = page.locator("#feedback:not(.visually-hidden)", has_text="本次未复制，请再点一次。")
    page.locator("#secret").fill(KEY)
    expect(code).to_have_text("081804")

    # Cross the boundary without firing the next countdown tick.
    page.clock.set_system_time(1111111110)
    copy.press("Enter")
    expect(code).to_have_text("050471")
    expect(copy).to_be_focused()
    expect(copy).to_have_accessible_name("复制验证码")
    expect(retry).to_be_visible()
    page.clock.run_for(1799)
    expect(retry).to_be_visible()
    assert page.evaluate("window.writes") == []

    # The original retry timer must not erase the new success feedback.
    copy.press("Enter")
    expect(feedback).to_have_text("已复制")
    page.clock.run_for(1)
    expect(feedback).to_have_text("已复制")
    expect(copy).to_have_accessible_name("已复制")
    assert page.evaluate("window.writes") == ["050471"]

    # In a short landscape viewport the message can fall below the button.
    page.set_viewport_size({"width": 568, "height": 320})
    page.clock.set_system_time(1234567890)
    copy.click()
    expect(code).to_have_text("005924")
    expect(retry).to_be_in_viewport(ratio=0.95)
    page.clock.run_for(1800)
    expect(feedback).to_be_empty()
    assert page.evaluate("window.writes") == ["050471"]
    page.close()


def check_themes(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(error))
    page.on("request", lambda request: check_request(request, url, errors))
    mock_clipboard(page)
    page.add_init_script("""
      window.nowMs = 1111111109999;
      Date.now = () => window.nowMs;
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

    # Cross the exact 30-second boundary.
    # A broken decorative animation must not leave the old code available.
    expect(root).to_have_attribute("data-theme", "spectrum")
    page.evaluate("""() => {
      Element.prototype.animate = () => { throw Error('Animation unavailable'); };
      window.nowMs = 1111111110000;
    }""")
    expect(code).to_have_text("050471")
    expect(progress).to_have_js_property("value", 30)
    expect(page.locator("#feedback")).to_be_empty()
    copy.click()
    assert page.evaluate("window.writes.at(-1)") == "050471"

    # Let the copy click be the first event after rollover. Hold the real
    # signatures until the input has changed or been cleared.
    page.evaluate("""() => {
      window.paused = true;
      window.nowMs += 30000;
      window.writes = [];
      window.releaseSignatures = [];
      const sign = crypto.subtle.sign.bind(crypto.subtle);
      crypto.subtle.sign = async (...args) => {
        const result = await sign(...args);
        await new Promise(resolve => window.releaseSignatures.push(resolve));
        return result;
      };
    }""")
    copy.click()
    page.wait_for_function("window.releaseSignatures.length === 1")
    assert page.evaluate("window.writes") == []
    expect(page.locator("#feedback:not(.visually-hidden)")).to_have_text("验证码正在更新，请重试。")
    secret.fill(OTHER_KEY)
    page.wait_for_function("window.releaseSignatures.length === 2")
    page.evaluate("window.releaseSignatures[0]()")
    expect(code).to_have_text("正在生成…")
    expect(page.locator("#feedback")).to_be_empty()
    expect(copy).to_be_disabled()
    page.locator("#clear").click()
    page.evaluate("window.releaseSignatures[1]()")
    expect(secret).to_have_value("")
    expect(code).to_be_empty()
    expect(copy).to_be_disabled()
    assert page.evaluate("window.writes") == []

    # A result can expire while signing, even without another timer tick.
    page.evaluate("window.nowMs = 1111111109999")
    secret.fill(KEY)
    page.wait_for_function("window.releaseSignatures.length === 3")
    page.evaluate("""() => {
      delete crypto.subtle.sign;
      window.nowMs += 1;
      window.releaseSignatures[2]();
    }""")
    expect(code).to_have_text("050471")
    expect(copy).to_be_enabled()
    expect(page.locator("#feedback")).to_have_text("验证码已生成，可复制。")

    # Resume after skipping multiple periods with the timer still paused.
    page.evaluate("""() => {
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
    mock_clipboard(page)
    page.add_init_script("Date.now = () => 1234567890000;")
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
    if not request.url.startswith(url) or any(
        key in request.url or key in (request.post_data or "") for key in (KEY, OTHER_KEY)
    ):
        errors.append("Unexpected request or test key in request")


if __name__ == "__main__":
    handler = partial(QuietHandler, directory=ROOT)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with pw.chromium.launch(channel="chrome", headless=True) as browser:
                url = f"http://127.0.0.1:{server.server_port}/"
                check_copy_retry(browser.new_page(), url)
                check_themes(browser.new_page(), url)
                check_mobile(browser, url)
        finally:
            server.shutdown()
    print("Four themes passed on desktop and emulated mobile.")
