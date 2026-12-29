"""Offline touch and keyboard checks for the built Android phone frontend."""
import argparse
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

ORIGIN = "http://127.0.0.1:1426"
KEYLESS = "target => target.dispatchEvent(new Event('keydown', {bubbles:true, cancelable:true}))"


def serve(route, root):
    # Fulfill requests from disk so the app never contacts a backend or a real account.
    url = route.request.url
    if url.startswith(ORIGIN + "/"):
        path = unquote(urlsplit(url).path).lstrip("/") or "index.html"
        file = (root / path).resolve()
        if file.is_relative_to(root) and file.is_file():
            route.fulfill(path=file)
            return
    route.fulfill(status=404, json={})


def check_account(page):
    page.locator('[data-onboarding="language"] [data-onboarding-footer] [data-tv-initial-focus]').tap()
    sign_in = page.locator("[data-welcome-sign-in]")
    expect(sign_in).to_be_in_viewport(ratio=1)
    sign_in.tap()
    dialog = page.locator("[data-account-dialog]")
    username = dialog.locator('input[autocomplete="username"]')
    username.tap()
    username.evaluate(KEYLESS)
    username.fill("testuser")
    password = dialog.locator('input[type="password"]')
    password.tap()
    password.evaluate(KEYLESS)
    password.fill("test-password")
    submit = dialog.locator('button[type="submit"]')
    # Mimic the keyboard inset and rotation while the password field is active.
    for width, height in [(360, 510), (320, 438), (740, 280), (844, 390)]:
        page.set_viewport_size({"width": width, "height": height})
        fields = dialog.locator("[data-account-fields]")
        if fields.evaluate("el => el.scrollHeight > el.clientHeight + 1"):
            raise AssertionError(f"Nested sign-in scroll region at {width}x{height}")
        submit.scroll_into_view_if_needed()
        expect(submit).to_be_in_viewport(ratio=0.95)
        submit.tap(trial=True)
        username.tap()
        expect(username).to_be_focused()
    print("Onboarding and sign-in passed")


def check_navigation(page):
    page.evaluate("""localStorage.setItem("harbor.onboarding",JSON.stringify({
        onboarded:true,nudges:{"content-advisory":true}
    }))""")
    page.reload(wait_until="domcontentloaded")
    dock = page.locator(".mobile-desktop-dock")
    more = dock.locator('[aria-haspopup="dialog"]')
    menu = page.locator(".mobile-desktop-menu[open]")
    for width, height in [(320, 568), (412, 915), (844, 390), (768, 1024), (1024, 768), (360, 760)]:
        page.set_viewport_size({"width": width, "height": height})
        if width == 1024:
            expect(dock).to_be_hidden()
        else:
            expect(dock).to_be_visible()
            tabs = dock.locator('button.mobile-desktop-tab:not([aria-haspopup])')
            if tabs.count() < 2:
                raise AssertionError("Missing phone tabs")
            for index in [*range(1, tabs.count()), 0]:
                tab = tabs.nth(index)
                tab.tap()
                expect(tab).to_have_attribute("aria-current", "page")
                tab.evaluate(KEYLESS)
            more.tap()
            expect(menu).to_be_visible()
            page.keyboard.press("Escape")
            expect(menu).to_be_hidden()
            page.locator(".mobile-desktop-header-search").tap()
            search = page.locator("input:focus")
            expect(search).to_be_visible()
            search.evaluate(KEYLESS)
            search.fill("sample")
            page.keyboard.press("Escape")
            expect(search).to_have_count(0)
        if page.evaluate("document.documentElement.scrollWidth > innerWidth"):
            raise AssertionError(f"Page overflow at {width}x{height}")
    more.tap()
    items = menu.locator(".mobile-desktop-menu-item[aria-label]")
    items.first.wait_for()
    labels = items.evaluate_all("buttons => buttons.map(b=>b.ariaLabel)")
    for index, label in enumerate(labels):
        if index:
            more.tap()
        items.nth(index).tap()
        expect(menu).to_be_hidden()
        expect(more).to_have_attribute("aria-label", f"More, {label}")
    print(f"Navigation passed on six viewports and {len(labels)} menu destinations")
    page.evaluate("window.dispatchEvent(new Event('harbor:devices'))")
    devices = page.locator("dialog[data-bp-overlay][open]")
    devices.wait_for()
    devices.evaluate(KEYLESS)
    page.keyboard.press("Escape")
    expect(devices).to_be_hidden()
    print("Device dialog passed")


def check_synced_shelf(page):
    page.locator(".mobile-desktop-dock").get_by_role("button", name="eBook", exact=True).tap()
    setup = page.locator('[data-media-start="ebook"]')
    expect(setup).to_be_visible()
    shelf = setup.locator("[data-ebook-shelf]")
    expect(shelf).to_have_count(0)
    page.evaluate("""() => {
        localStorage.setItem("harbor.ebook.library.v1", JSON.stringify([
            {id:"anilist:42",title:"QA Book",authors:[],genres:[],source:"anilist"}
        ]))
        window.dispatchEvent(new Event("harbor:ebook-library"))
    }""")
    expect(shelf).to_be_visible()
    shelf.tap()
    expect(page.locator("[data-ebook-page]")).to_contain_text("QA Book")
    print("Synced shelf without providers passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, default=Path("dist"))
    parser.add_argument("--browser", help="Optional Chromium executable")
    args = parser.parse_args()
    root = args.dist.resolve()
    if not (root / "index.html").is_file():
        parser.error("Build the phone frontend with pnpm run build:phone first")
    with sync_playwright() as api:
        browser = api.chromium.launch(executable_path=args.browser)
        page = browser.new_page(viewport={"width": 360, "height": 760}, is_mobile=True,
                                has_touch=True, locale="en-US", service_workers="block")
        page.set_default_timeout(15000)
        page.route("**/*", lambda route: serve(route, root))
        page.route_web_socket("**/*", lambda socket: socket.close())
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(ORIGIN + "/?mobile=1", wait_until="domcontentloaded")
        check_account(page)
        check_navigation(page)
        check_synced_shelf(page)
        if errors:
            raise AssertionError(errors[:5])
        browser.close()


if __name__ == "__main__":
    main()
