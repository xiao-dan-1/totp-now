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


def open_with_clock(page, url):
    mock_clipboard(page)
    page.clock.install(time=1111111100)
    page.goto(url)
    page.clock.pause_at(1111111109)


def paste_secret(page, value):
    # Simulate the post-paste event without using the system clipboard.
    page.locator("#secret").evaluate("""(field, value) => {
      field.value = value;
      field.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true }));
    }""", value)


def check_native_mask(page, url):
    # Native masking must not depend on script execution or a loaded stylesheet.
    page.route("**/styles.css", lambda route: route.abort())
    page.route("**/app.js", lambda route: route.abort())
    page.goto(url)
    secret = page.locator("#secret")
    expect(secret).to_be_disabled()
    expect(secret).to_have_attribute("type", "password")
    page.unroute("**/app.js")
    page.reload()
    expect(secret).to_be_enabled()
    expect(secret).to_have_attribute("type", "password")
    secret.fill("000000")
    expect(secret).to_have_css("-webkit-text-security", "disc")
    page.close()


def check_secret_input(page, url):
    open_with_clock(page, url)
    secret = page.locator("#secret")
    error = page.locator("#error")
    notice = page.locator("#key-notice")
    code = page.locator("#code")
    copy = page.locator("#copy")
    expect(secret).to_have_attribute("type", "password")
    paste_secret(page, KEY)
    expect(code).to_have_text("081804")  # No clock advance for paste.
    secret.fill(KEY[:1])
    expect(code).to_be_empty()
    expect(copy).to_be_disabled()
    page.clock.run_for(300)
    expect(error).to_be_empty()
    secret.fill(KEY[:2])
    page.clock.run_for(349)
    expect(code).to_be_empty()
    secret.fill(KEY[:4])
    page.clock.run_for(349)
    expect(error).to_be_empty()
    page.clock.run_for(1)
    expect(error).not_to_be_empty()

    secret.dispatch_event("compositionstart")
    secret.fill(KEY)
    page.clock.run_for(500)
    expect(error).to_be_empty()
    expect(code).to_be_empty()
    secret.dispatch_event("compositionend")
    page.clock.run_for(350)
    expect(code).to_have_text("050471")
    secret.fill("A0")
    secret.blur()
    expect(secret).to_have_attribute("aria-invalid", "true")

    paste_secret(page, "234 567")
    expect(copy).to_be_enabled()
    assert not secret.get_attribute("aria-invalid")
    for name in THEMES:
        page.select_option("#theme", name)
        expect(notice).to_contain_text("验证码")
        expect(notice).to_be_visible()
        expect(error).to_be_empty()
        expect(code).to_be_visible()
        copy.click()
        expect(page.locator("#feedback")).to_have_text("已复制")
        expect(notice).to_be_visible()
    paste_secret(page, "123456")
    expect(notice).to_be_empty()
    expect(error).to_contain_text("绑定密钥")
    expect(secret).to_have_attribute("aria-invalid", "true")
    expect(copy).to_be_disabled()
    secret.fill("234567")
    page.clock.run_for(350)
    expect(notice).to_contain_text("绑定密钥")
    secret.fill("A0")
    expect(notice).to_be_empty()
    paste_secret(page, KEY)
    page.clock.run_for(350)
    expect(notice).to_be_empty()
    expect(error).to_be_empty()
    expect(code).to_have_text("050471")

    for action in ["clear", "pagehide"]:
        secret.fill(OTHER_KEY)
        if action == "clear":
            page.locator("#clear").click()
        else:
            page.evaluate("window.dispatchEvent(new Event('pagehide'))")
        page.clock.run_for(500)
        expect(secret).to_have_value("")
        expect(code).to_be_empty()
        expect(copy).to_be_disabled()
        expect(error).to_be_empty()
        expect(notice).to_be_empty()
    page.close()


def check_copy_retry(page, url):
    open_with_clock(page, url)
    code = page.locator("#code")
    copy = page.locator("#copy")
    feedback = page.locator("#feedback")
    retry = page.locator("#feedback:not(.visually-hidden)", has_text="本次未复制，请再点一次。")
    paste_secret(page, KEY)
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


def check_pending_copy(page, url):
    open_with_clock(page, url)
    page.evaluate("""() => {
      navigator.clipboard.writeText = text => new Promise((resolve, reject) => {
        window.finishWrite = () => { window.writes.push(text); resolve(); };
        window.failWrite = reject;
      });
    }""")
    code = page.locator("#code")
    copy = page.locator("#copy")
    feedback = page.locator("#feedback")
    paste_secret(page, KEY)
    expect(code).to_have_text("081804")
    # The write returns after the boundary but before the next timer tick.
    copy.click()
    page.clock.set_system_time(1111111110)
    page.evaluate("finishWrite()")
    expect(code).to_have_text("050471")
    expect(feedback).to_contain_text("重新复制")
    expect(copy).to_have_accessible_name("复制验证码")
    assert page.evaluate("window.writes") == ["081804"]

    # The shared timer can also refresh the display before the write returns.
    copy.click()
    page.clock.set_system_time(1234567890)
    page.clock.run_for(200)
    expect(code).to_have_text("005924")
    page.evaluate("finishWrite()")
    expect(feedback).to_contain_text("重新复制")
    assert page.evaluate("window.writes") == ["081804", "050471"]

    copy.click()
    page.clock.set_system_time(1234567920)
    page.evaluate("failWrite()")
    expect(feedback).to_contain_text("复制失败")
    expect(copy).to_be_enabled()
    copy.click()
    page.evaluate("() => { window.rejectFirst = window.failWrite; }")
    copy.click()
    page.evaluate("finishWrite()")
    expect(feedback).to_have_text("已复制")
    page.evaluate("rejectFirst()")
    expect(feedback).to_have_text("已复制")
    copy.click()
    paste_secret(page, OTHER_KEY)
    expect(copy).to_be_enabled()
    page.evaluate("finishWrite()")
    expect(feedback).to_have_text("验证码已生成，可复制。")
    copy.click()
    page.locator("#clear").click()
    page.evaluate("failWrite()")
    expect(feedback).to_have_text("密钥已清空。")
    page.close()


def check_initial_theme(page, url):
    # Local midnight on 2027-01-01 in Shanghai falls on the station theme.
    page.add_init_script("Date.now = () => 1798732800000;")
    pending = []
    page.route("**/app.js", lambda route: pending.append(route))

    def check(selection, theme, color):
        page.goto(url, wait_until="commit")
        # Give the browser a chance to paint while the application is still downloading.
        expect(page.locator("h1")).to_be_visible()
        expect(page.locator("#secret")).to_be_disabled()
        root = page.locator("html")
        initial = root.get_attribute("data-theme")
        initial_color = page.locator("meta[name=theme-color]").get_attribute("content")
        pending.pop().continue_()
        page.wait_for_load_state()
        assert (initial, initial_color) == (theme, color), (selection, initial, initial_color)
        expect(root).to_have_attribute("data-theme", theme)
        expect(page.locator("#theme")).to_have_value(selection)
        expect(page.locator("#secret")).to_be_enabled()

    check("daily", "station", "#29194d")
    assert page.evaluate("localStorage.length") == 0
    page.select_option("#theme", "instrument")
    check("instrument", "instrument", "#d6d5d4")
    page.select_option("#theme", "daily")
    check("daily", "station", "#29194d")
    page.route("**/station/theme.css", lambda route: route.abort())
    check("daily", "spectrum", "#020410")
    page.close()


def check_daily_rotation(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(error))
    page.on("request", lambda request: check_request(request, url, errors))
    mock_clipboard(page)
    # Asia/Shanghai: start a second before local midnight on New Year's Eve.
    midnight = 1798732800
    day = 86400
    page.clock.install(time=midnight - 10)
    page.goto(url)
    # Let the spectrum theme's two animation frames run before freezing time.
    expect(page.locator("canvas")).to_have_count(2)
    page.clock.pause_at(midnight - 1)
    root = page.locator("html")
    picker = page.locator("#theme")
    code = page.locator("#code")
    expect(picker).to_have_value("daily")
    expect(root).to_have_attribute("data-theme", "spectrum")
    expect(picker.locator("option:checked")).to_contain_text("光谱圆环")
    paste_secret(page, KEY)
    expect(code).to_have_text("085668")
    page.clock.run_for(1200)
    expect(root).to_have_attribute("data-theme", "station")
    expect(picker.locator("option:checked")).to_contain_text("像素车站")
    expect(page.locator("canvas")).to_have_count(0)
    expect(page.locator("#secret")).to_have_value(KEY)
    expect(code).to_have_text("421795")
    page.locator("#copy").click()
    assert page.evaluate("window.writes") == ["421795"]
    assert page.evaluate("localStorage.length") == 0

    # The shared clock must also rotate an idle page, without a setup key.
    page.locator("#clear").click()
    for offset, name in enumerate(["original", "instrument", "spectrum", "station"], 1):
        page.clock.set_system_time(midnight + offset * day)
        page.clock.run_for(200)
        expect(root).to_have_attribute("data-theme", name)
        expect(picker).to_have_value("daily")
        expect(code).to_be_empty()

    # Lock today's theme, skip several days, then opt back into rotation.
    picker.select_option("station")
    page.clock.set_system_time(midnight + 7 * day)
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(root).to_have_attribute("data-theme", "station")
    expect(picker).to_have_value("station")
    picker.select_option("daily")
    expect(root).to_have_attribute("data-theme", "spectrum")
    page.reload()
    expect(picker).to_have_value("daily")
    expect(root).to_have_attribute("data-theme", "spectrum")
    page.clock.set_system_time(midnight + 10 * day)
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(root).to_have_attribute("data-theme", "instrument")
    page.clock.set_system_time(midnight + 11 * day)
    page.evaluate("window.dispatchEvent(new Event('pageshow'))")
    expect(root).to_have_attribute("data-theme", "spectrum")
    assert page.evaluate("({ ...localStorage })") == {PREFERENCE: "daily"}
    assert page.evaluate("sessionStorage.length") == 0

    page.route("**/instrument/theme.css", lambda route: route.abort())
    page.reload()
    expect(picker).to_have_value("daily")
    expect(picker.locator("option[value=instrument]")).to_have_js_property("disabled", True)
    # With one stylesheet unavailable the other three still form a full cycle.
    for offset, name in enumerate(["spectrum", "station", "original", "spectrum"], 11):
        page.clock.set_system_time(midnight + offset * day)
        page.clock.run_for(200)
        expect(root).to_have_attribute("data-theme", name)
    assert not errors, errors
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
    expect(theme).to_have_value("daily")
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
    paste_secret(page, OTHER_KEY)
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
    paste_secret(page, KEY)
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
    expect(secret).to_have_attribute("type", "password")
    expect(theme.locator("option[value=instrument]")).to_have_js_property("disabled", True)
    page.evaluate("key => localStorage.setItem(key, 'unknown')", PREFERENCE)
    page.reload()
    expect(root).to_have_attribute("data-theme", "original")
    page.add_init_script("""Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage unavailable', 'SecurityError'); }
    });""")
    page.reload()
    expect(theme).to_have_value("daily")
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
            if width > height:
                page.evaluate("""() => {
                  window.write = navigator.clipboard.writeText;
                  navigator.clipboard.writeText = async () => { throw Error('Denied'); };
                  window.scrollTo(0, 0);
                }""")
                page.locator("#copy").tap()
                message = page.locator(".copy-failure" if name == "station" else "#feedback")
                expect(message).to_contain_text("复制失败")
                for target in [message, page.locator("#code"), page.locator("#copy")]:
                    expect(target).to_be_in_viewport(ratio=0.95)
                if width == 568 and name == "original":
                    # The compact layout fits without scrolling. A shorter viewport needs it.
                    assert page.evaluate("scrollY") == 0
                    page.set_viewport_size({"width": width, "height": 275})
                    page.locator("#copy").tap()
                    expect(message).to_be_in_viewport(ratio=0.95)
                    expect(page.locator("#code")).to_be_in_viewport(ratio=0.95)
                page.evaluate("() => { navigator.clipboard.writeText = window.write; }")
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
                check_native_mask(browser.new_page(), url)
                check_secret_input(browser.new_page(), url)
                check_copy_retry(browser.new_page(), url)
                check_pending_copy(browser.new_page(), url)
                check_initial_theme(browser.new_page(timezone_id="Asia/Shanghai"), url)
                check_daily_rotation(browser.new_page(timezone_id="Asia/Shanghai"), url)
                check_themes(browser.new_page(), url)
                check_mobile(browser, url)
        finally:
            server.shutdown()
    print("Four themes passed on desktop and emulated mobile.")
