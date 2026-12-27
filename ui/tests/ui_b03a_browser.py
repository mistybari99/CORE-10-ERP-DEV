"""UI slice B03-A in a real browser (ui/workspace; LOCAL CANDIDATE). Chromium drives the shipped shell + workspace screens against the REAL
app, route, adapter and api.* writers over a throwaway PostgreSQL database (ui/tests/ui-live-server.mjs). SYNTHETIC data only.
  UD-05 parties: both organisations with their roles in plain words, in all three languages; person, other name, contact and extra field
        shown disabled with the plain reason.
  UD-06 add an organisation through the screen: a role in capital letters is refused by the server with the rule named in plain words;
        the corrected one shows the receipt and joins the list; a language switch sends nothing.
  UD-07 items, units and barcodes in all three languages: each item with the unit it is counted in; the conversions with exact factors and
        whether each is in effect now; the barcode with its item; variant, unit and barcode branches shown disabled with the plain reason.
  UD-08 add a conversion and a barcode through the screens: the unit and item choices come from the server; the conversion shows its
        receipt; the same barcode for another item is refused as already used, in plain words.
  UD-09 phone layout: no sideways scrolling at 320, 360 and 390 px in all three languages on the four screens.
Usage: python3 ui/tests/ui_b03a_browser.py <unix-socket-dir> <database>"""
import json, os, subprocess, sys, pathlib
from datetime import datetime, timedelta
from playwright.sync_api import sync_playwright, expect

sock, db = sys.argv[1], sys.argv[2]
root = pathlib.Path(__file__).resolve().parents[2]
shots = pathlib.Path(os.environ['UI_SHOT_DIR']) if os.environ.get('UI_SHOT_DIR') else None
if shots: shots.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', str(root / 'ui/tests/ui-live-server.mjs'), sock, db], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=root)
OUT, LANGS = {}, ('BN', 'ENG_BNG', 'EN')


def test(name, fn):
    obs = {}
    try:
        fn(obs); OUT[name] = {'status': 'PASS', 'observed': obs}
    except Exception as e:  # noqa: BLE001 - the receipt records the failure
        OUT[name] = {'status': 'FAIL', 'observed': obs, 'failed': [f'{type(e).__name__}: {str(e)[:600]}']}


try:
    info = json.loads(server.stdout.readline())
    origin, users = info['origin'], info['users']

    def session_for(u):
        return json.dumps({'access_token': u['token'], 'token_type': 'bearer', 'expires_in': 1800, 'expires_at': 4102444800,
                           'refresh_token': 'synthetic-not-used', 'user': {'id': u['subject'], 'aud': 'authenticated', 'app_metadata': {},
                           'user_metadata': {}, 'created_at': '2026-01-01T00:00:00Z', 'is_anonymous': False}})

    with sync_playwright() as engine:
        browser = engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'))

        def open_page(who, lang='EN', width=390, scale=1):
            page = browser.new_page(viewport={'width': width, 'height': 860}, device_scale_factor=scale, locale='en-US')
            page.set_default_timeout(10000)
            page.add_init_script(f"try{{localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session_for(users[who]))});"
                                 f"localStorage.setItem('core10.language', {json.dumps(lang)})}}catch(e){{}}")
            page.posts = []
            page.on('request', lambda r: page.posts.append(r.url.split('/api/v1/workspace/')[1]) if r.method == 'POST' and '/api/v1/workspace/' in r.url else None)
            page.goto(origin + "/?console")
            expect(page.locator('#workspace')).to_be_visible()
            expect(page.locator('#workspace .ws-context')).to_be_visible()
            return page

        def screen(page, sid):
            page.select_option('#ws-screen', sid)
            expect(page.locator('#workspace [aria-live]', has_text='…')).to_have_count(0)

        def shot(page, name):
            if shots:  # the workspace section only, at phone width; the sticky top bar would be painted over a long element shot
                page.evaluate("document.querySelector('header').style.setProperty('position', 'static')")
                page.evaluate('window.scrollTo(0, 0)')
                page.locator('#workspace').screenshot(path=str(shots / f'{name}.png'))

        def ud05(o):
            for lang, kind, role, held in (('EN', 'Organisation', 'supplier', 'Not open yet'), ('BN', 'প্রতিষ্ঠান', 'supplier', 'এখনো চালু হয়নি'),
                                           ('ENG_BNG', 'Organisation', 'supplier', 'এখনো চালু হয়নি')):
                page = open_page('owner', lang, scale=2)
                screen(page, 'parties')
                ws = page.locator('#workspace')
                row = ws.locator('.ws-row', has_text='Synthetic Wholesale Ltd')
                expect(row).to_have_count(1)
                expect(row).to_contain_text(kind)
                expect(row).to_contain_text(role)
                expect(ws.locator('.ws-row', has_text='Synthetic Corner Shop')).to_contain_text('customer')
                for op in ('register_party_person', 'register_party_alias', 'register_party_contact', 'publish_master_attribute'):
                    expect(ws.locator(f'details.ws-action[data-op={op}] summary')).to_contain_text(held)
                card = ws.locator('details.ws-action[data-op=register_party_contact]')
                card.locator('summary').click()
                expect(card.locator('button')).to_be_disabled()
                o[lang] = row.inner_text()
                shot(page, f'{lang}-14-parties')
                page.close()
        test('UD-05', ud05)

        def ud06(o):
            page = open_page('owner', 'EN', scale=2)
            screen(page, 'parties')
            card = page.locator('#workspace details.ws-action[data-op=register_party]')
            card.locator('summary').click()
            card.locator('#ws-register-party-party_name').fill('Synthetic Transport Co')
            card.locator('#ws-register-party-role_key').fill('Carrier')
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-bad .ws-hold')).to_contain_text('A role uses small letters and _ only')
            o['refused'] = card.locator('.ws-result').inner_text()
            shot(page, 'EN-15-party-refused')
            before = list(page.posts)
            page.select_option('#language', 'BN')
            assert [p for p in page.posts[len(before):] if p == 'register_party'] == [], 'language switch sent no command'
            card = page.locator('#workspace details.ws-action[data-op=register_party]')
            card.locator('#ws-register-party-role_key').fill('carrier')
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-good')).to_contain_text('হয়ে গেছে')
            o['receipt'] = card.locator('.ws-result.ws-good').inner_text()
            assert page.posts.count('register_party') == 2, 'one refused and one stored command'
            shot(page, 'BN-15-party-receipt')
            expect(page.locator('#workspace .ws-row', has_text='Synthetic Transport Co')).to_contain_text('carrier')
            page.close()
        test('UD-06', ud06)

        def ud07(o):
            for lang, base, now_yes, later_no, held in (('EN', 'pc', 'Yes', 'No', 'Not open yet'), ('BN', 'pc', 'হ্যাঁ', 'না', 'এখনো চালু হয়নি'),
                                                        ('ENG_BNG', 'pc', 'Yes', 'No', 'এখনো চালু হয়নি')):
                page = open_page('owner', lang, scale=2)
                ws = page.locator('#workspace')
                screen(page, 'items')
                rice = ws.locator('.ws-row', has_text='Synthetic Rice 5kg')
                expect(rice).to_have_count(1)
                expect(rice).to_contain_text(base)
                for op in ('register_item_variant', 'register_item_alias', 'retire_master_identity'):
                    expect(ws.locator(f'details.ws-action[data-op={op}] summary')).to_contain_text(held)
                o[lang + '-item'] = rice.inner_text()
                shot(page, f'{lang}-16-items')
                screen(page, 'units')
                box = ws.locator('.ws-row', has_text='box → pc')
                expect(box).to_contain_text('12')
                expect(box).to_contain_text(now_yes)
                kg = ws.locator('.ws-row', has_text='kg → g')
                expect(kg).to_contain_text('1000')
                expect(kg).to_contain_text(later_no)
                assert '12.000000000000' not in ws.inner_text(), 'factors shown exactly, without padding'
                expect(ws.locator('details.ws-action[data-op=publish_unit] summary')).not_to_contain_text(held)   # open since C-330
                o[lang + '-conversion'] = box.inner_text()
                shot(page, f'{lang}-17-units')
                screen(page, 'barcodes')
                bc = ws.locator('.ws-row', has_text='2000000000017')
                expect(bc).to_contain_text('Synthetic Rice 5kg')
                for op in ('register_barcode_scheme', 'register_barcode_pack', 'register_barcode_variant'):
                    expect(ws.locator(f'details.ws-action[data-op={op}] summary')).to_contain_text(held)
                shot(page, f'{lang}-18-barcodes')
                page.close()
        test('UD-07', ud07)

        def ud08(o):
            page = open_page('owner', 'EN', scale=2)
            ws = page.locator('#workspace')
            screen(page, 'units')
            card = ws.locator('details.ws-action[data-op=publish_conversion]')
            card.locator('summary').click()
            card.locator('#ws-publish-conversion-from_uom_id').select_option(info['units']['box'])
            card.locator('#ws-publish-conversion-to_uom_id').select_option(info['units']['kg'])
            card.locator('#ws-publish-conversion-numerator').fill('2.5')
            card.locator('#ws-publish-conversion-denominator').fill('1')
            card.locator('#ws-publish-conversion-rounding').fill('HALF_EVEN')
            card.locator('input[name="ws-publish-conversion-effective_from-mode"]').nth(0).check()
            card.locator('#ws-publish-conversion-item_id').select_option(info['items']['rice'])
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-good')).to_contain_text('Done')
            o['conversion'] = card.locator('.ws-result.ws-good').inner_text()
            expect(ws.locator('.ws-row', has_text='box → kg')).to_contain_text('2.5')
            screen(page, 'barcodes')
            card = ws.locator('details.ws-action[data-op=register_barcode]')
            card.locator('summary').click()
            card.locator('#ws-register-barcode-item_id').select_option(info['items']['lentil'])
            card.locator('#ws-register-barcode-code').fill('2000000000017')
            card.locator('#ws-register-barcode-scheme').fill('EAN13')
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-bad .ws-hold')).to_contain_text('already belongs to another item')
            o['barcode'] = card.locator('.ws-result').inner_text()
            shot(page, 'EN-19-barcode-refused')
            assert page.posts.count('publish_conversion') == 1 and page.posts.count('register_barcode') == 1, 'one command each'
            expect(ws.locator('.ws-row', has_text='2000000000017')).to_have_count(1)
            page.close()
        test('UD-08', ud08)

        def ud09(o):
            for width in (320, 360, 390):
                for lang in LANGS:
                    page = open_page('owner', lang, width)
                    for sid in ('parties', 'items', 'units', 'barcodes'):
                        screen(page, sid)
                        page.locator('#workspace details').evaluate_all('els => els.forEach(e => e.open = true)')
                        over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                        o[f'{width}-{lang}-{sid}'] = over
                        assert over <= 0, f'sideways scroll {over}px at {width} {lang} {sid}'
                    page.close()
        test('UD-09', ud09)
        browser.close()
finally:
    server.stdin.close()
    server.wait(timeout=20)

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b03a_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
raise SystemExit(1 if failed else 0)
