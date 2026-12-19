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
        page.goto(sys.argv[1] + "/?console")
        selector = page.get_by_role("combobox")
        expect(selector).to_be_visible()
        # Three independent profiles (Owner Language System ch. 2): Bengali script for বাংলা and for Eng-Bng sentences.
        for option, lang, heading in [("BN","bn","ওয়ার্কস্পেস"),("ENG_BNG","bn","Workspace"),("EN","en","Workspace")]:
            selector.select_option(option)
            expect(page.locator("html")).to_have_attribute("lang",lang)
            expect(page.get_by_role("heading",level=1)).to_have_text(heading)
            expect(page.get_by_role("status")).to_be_visible()
            if option != "EN":
                assert page.evaluate("/[\\u0980-\\u09FF]/.test(document.querySelector('#state').textContent)"), option
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.reload()
            expect(selector).to_have_value(option)
        panel = page.locator('#approval-settings')
        expect(panel).to_be_visible()
        for option, title, setup in [("BN","অ্যাপ্রুভাল সেটিংস","সেটআপ প্রয়োজন"),("ENG_BNG","Approval Settings","Setup প্রয়োজন"),("EN","Approval settings","Setup required")]:
            selector.select_option(option)
            expect(panel.get_by_role("heading",level=2)).to_have_text(title)
            expect(panel.locator('#settings-state')).to_contain_text(setup)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        # Fail-closed preview: nothing selected or prefilled, the alternative is disabled, a check sends no request.
        assert panel.locator('input[name=independent]:checked').count() == 0
        expect(panel.locator('input[value="independent.not_required"]')).to_be_disabled()
        for name in ('threshold_amount','currency','reviewer_role_keys','required_reviewer_count','expiry_minutes','qualification_age_minutes','action_key'):
            expect(panel.locator(f'input[name={name}]')).to_have_value('')
        sent = []
        page.on('request', lambda r: sent.append(r.url) if r.method != 'GET' else None)
        panel.get_by_role('button',name='Check values').click()
        expect(panel.locator('#settings-errors li')).to_have_count(7)
        for live in ('#settings-workspace','#settings-load','#settings-submit','#settings-withdraw'): expect(panel.locator(live)).to_be_hidden()
        panel.locator('input[name=independent][value="independent.required"]').check()
        panel.locator('input[name=threshold_amount]').fill('42'); panel.locator('input[name=currency]').fill('XTS')
        panel.locator('input[name=reviewer_role_keys]').fill('fixture.review'); panel.locator('input[name=expiry_minutes]').fill('11')
        panel.locator('input[name=qualification_age_minutes]').fill('7'); panel.locator('input[name=required_reviewer_count]').fill('2')
        panel.get_by_role('button',name='Check values').click()
        expect(panel.locator('#settings-result')).to_contain_text('nothing has been saved')
        expect(panel.locator('#settings-errors li')).to_have_count(0)
        panel.locator('input[name=expiry_minutes]').press('Enter')
        selector.select_option('BN')
        # Switching keeps every typed value and sends nothing (OLS-T10): only the presentation changes.
        assert panel.locator('input[name=threshold_amount]').input_value() == '42'
        assert panel.locator('input[name=reviewer_role_keys]').input_value() == 'fixture.review'
        panel.get_by_role('button',name='মান যাচাই করুন').click()
        expect(panel.locator('#settings-result')).to_contain_text('কিছুই সেভ হয়নি')
        selector.select_option('ENG_BNG')
        expect(panel.locator('#settings-result')).to_contain_text('কিছুই Save হয়নি')
        assert panel.locator('input[name=currency]').input_value() == 'XTS'
        assert sent == [], sent
        page.reload()
        assert panel.locator('input[name=threshold_amount]').input_value() == ''
        selector.select_option('EN')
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
print("Chromium: three widths, three language profiles (BN, ENG_BNG, EN) with reload, keyboard focus, protected route and fail-closed approval-settings preview")
