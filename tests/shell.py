"""Exercise the real Chromium shell at small and desktop viewports."""
import os
import sys
from playwright.sync_api import sync_playwright, expect
from visibility_check import check_initial_visibility

with sync_playwright() as engine:
    browser = engine.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"))
    visibility_page = browser.new_page(viewport={"width":390,"height":740}, locale="en-US")
    check_initial_visibility(visibility_page, sys.argv[1])
    visibility_page.close()
    for width in (320, 390, 1280):
        page = browser.new_page(viewport={"width":width,"height":740}, locale="en-US")
        page.goto(sys.argv[1])
        selector = page.get_by_role("combobox")
        expect(selector).to_be_visible()
        for option, lang, heading in [("bn","bn","কর্মক্ষেত্র"),("en-bn","bn-Latn","Kormokhetro"),("en","en","Workspace")]:
            selector.select_option(option)
            expect(page.locator("html")).to_have_attribute("lang",lang)
            expect(page.get_by_role("heading",level=1)).to_have_text(heading)
            expect(page.get_by_role("status")).to_be_visible()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.reload()
            expect(selector).to_have_value(option)
        selector.focus()
        expect(selector).to_be_focused()
        expect(page.get_by_role("main")).to_have_count(1)
        assert page.request.get(sys.argv[1]+"/central").status == 403
        page.route('**/api/v1/session',lambda route:route.abort())
        page.reload()
        expect(page.get_by_role('status')).to_contain_text('Access check unavailable')
        page.unroute('**/api/v1/session')
        page.get_by_role('button',name='Try again').click()
        expect(page.get_by_role('status')).to_contain_text('No workspace available')
        if os.environ.get('B01_SCREENSHOTS') and width in (390,1280):
            page.screenshot(path=os.path.join(os.environ['B01_SCREENSHOTS'],f'shell-{width}.png'))
        page.route('**/locales.json',lambda route:route.abort())
        page.reload()
        expect(page.get_by_role('status')).to_contain_text('Language resources unavailable',timeout=3000)
        page.unroute('**/locales.json')
        page.get_by_role('button',name='Try again').click()
        expect(page.get_by_role('status')).to_contain_text('No workspace available')
        page.close()
    browser.close()
print("Chromium: three widths, three locales with reload, keyboard focus and protected route")
