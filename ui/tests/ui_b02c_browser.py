"""UI slice B02-C in a real browser (ui/workspace; LOCAL CANDIDATE). Chromium drives the shipped shell + workspace screens against the REAL
app, route, adapter and api.* writers over a throwaway PostgreSQL database (ui/tests/ui-live-server.mjs). SYNTHETIC data only.
  UC-05 configuration list: the field in effect, its kind and allowed values in plain words, in all three languages; held kinds shown
        disabled with the plain reason.
  UC-06 add a field through the screen: a decimal field with list values is refused by the server with the rule named in plain words;
        a valid one shows the receipt and joins the list; nothing is sent by a language switch.
  UC-07 profile plans: the checked plan and the non-fitting plan with its reasons in plain words, in all three languages; activation held.
  UC-08 put together and check a plan through the screen: choices come from the server catalog; one compose and one check, each with
        its receipt.
  UC-09 phone layout: no sideways scrolling at 320, 360 and 390 px in all three languages on both screens.
Usage: python3 ui/tests/ui_b02c_browser.py <unix-socket-dir> <database>"""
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

        def uc05(o):
            for lang, effect, kind, held in (('EN', 'Yes', 'Pick from a list', 'Not open yet'), ('BN', 'হ্যাঁ', 'তালিকা থেকে বাছাই', 'এখনো চালু হয়নি'),
                                             ('ENG_BNG', 'হ্যাঁ', 'Pick from List', 'এখনো চালু হয়নি')):
                page = open_page('owner', lang, scale=2)
                screen(page, 'configuration')
                ws = page.locator('#workspace')
                row = ws.locator('.ws-row', has_text='customer_grade')
                expect(row).to_have_count(1)
                expect(row).to_contain_text(kind)
                expect(row).to_contain_text('A, B, C')
                o[lang] = row.inner_text()
                for op in ('define_attribute_reference', 'define_attribute_units', 'enable_tracking', 'publish_configuration_assignment', 'reset_configuration_assignment'):
                    card = ws.locator(f'details.ws-action[data-op={op}]')
                    expect(card.locator('summary')).to_contain_text(held)
                card = ws.locator('details.ws-action[data-op=enable_tracking]')
                card.locator('summary').click()
                expect(card.locator('button')).to_be_disabled()
                shot(page, f'{lang}-10-configuration')
                page.close()
        test('UC-05', uc05)

        def uc06(o):
            page = open_page('owner', 'EN', scale=2)
            screen(page, 'configuration')
            card = page.locator('#workspace details.ws-action[data-op=define_attribute]')
            card.locator('summary').click()
            card.locator('input[name="ws-define-attribute-entity_kind"]').nth(1).check()
            card.locator('#ws-define-attribute-attribute_key').fill('shelf_life_days')
            card.locator('input[name="ws-define-attribute-value_type"]').nth(1).check()  # decimal
            card.locator('#ws-define-attribute-sensitivity').fill('internal')
            card.locator('#ws-define-attribute-allowed_values').fill('10\n20')
            card.locator('input[name="ws-define-attribute-effective_from-mode"]').nth(0).check()
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-bad .ws-hold')).to_contain_text('Allowed values are only for the list kind')
            o['refused'] = card.locator('.ws-result').inner_text()
            shot(page, 'EN-11-configuration-refused')
            before = list(page.posts)
            page.select_option('#language', 'BN')
            assert [p for p in page.posts[len(before):] if p == 'define_attribute'] == [], 'language switch sent no command'
            card = page.locator('#workspace details.ws-action[data-op=define_attribute]')
            card.locator('#ws-define-attribute-allowed_values').fill('')
            card.locator('#ws-define-attribute-precision').fill('1')
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-good')).to_contain_text('হয়ে গেছে')
            o['receipt'] = card.locator('.ws-result.ws-good').inner_text()
            assert page.posts.count('define_attribute') == 2, 'one refused and one stored command'
            shot(page, 'BN-11-configuration-receipt')
            expect(page.locator('#workspace .ws-row', has_text='shelf_life_days')).to_have_count(1)
            page.close()
        test('UC-06', uc06)

        def uc07(o):
            for lang, checked, why, held in (('EN', 'Checked', 'has no passed proof yet', 'Not open yet'), ('BN', 'যাচাই হয়েছে', 'পাস করা প্রমাণ নেই', 'এখনো চালু হয়নি'),
                                             ('ENG_BNG', 'Previewed', 'Pass করা Proof নেই', 'এখনো চালু হয়নি')):
                page = open_page('owner', lang, scale=2)
                screen(page, 'profile')
                ws = page.locator('#workspace')
                expect(ws.locator('.ws-row[data-state=PREVIEWED]')).to_have_count(1)
                expect(ws.locator('.ws-row[data-state=PREVIEWED]')).to_contain_text(checked)
                expect(ws.locator('.ws-row[data-state=REJECTED]')).to_contain_text(why)
                body = ws.inner_text()
                assert 'pack_proof_not_pass' not in body, 'no raw reason token'
                card = ws.locator('details.ws-action[data-op=activate_profile]')
                expect(card.locator('summary')).to_contain_text(held)
                card.locator('summary').click()
                expect(card.locator('button')).to_be_disabled()
                o[lang] = ws.locator('.ws-row[data-state=REJECTED]').inner_text()
                shot(page, f'{lang}-12-profile')
                page.close()
        test('UC-07', uc07)

        def uc08(o):
            page = open_page('owner', 'EN', scale=2)
            screen(page, 'profile')
            ws = page.locator('#workspace')
            card = ws.locator('details.ws-action[data-op=compose_profile]')
            card.locator('summary').click()
            card.locator('#ws-compose-profile-business_id').select_option(info['catalog']['business'])
            card.locator('#ws-compose-profile-profile_version_id').select_option(info['catalog']['PROFILE']['basic'])
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-good')).to_contain_text('Done')
            o['compose'] = card.locator('.ws-result.ws-good').inner_text()
            expect(ws.locator('.ws-row[data-state=COMPATIBLE]')).to_have_count(1)
            row = ws.locator('.ws-row[data-state=COMPATIBLE]')
            pv = row.locator('details.ws-action[data-op=preview_activation]')
            pv.locator('summary').click()
            pv.locator('button[type=submit]').click()
            expect(page.locator('#workspace .ws-result.ws-good', has_text='Open work items')).to_have_count(1)
            o['preview'] = page.locator('#workspace .ws-result.ws-good', has_text='Open work items').inner_text()
            assert page.posts.count('compose_profile') == 1 and page.posts.count('preview_activation') == 1, 'one compose, one check'
            shot(page, 'EN-13-profile-preview-receipt')
            expect(ws.locator('.ws-row[data-state=PREVIEWED]')).to_have_count(2)
            page.close()
        test('UC-08', uc08)

        def uc09(o):
            for width in (320, 360, 390):
                for lang in LANGS:
                    page = open_page('owner', lang, width)
                    for sid in ('configuration', 'profile'):
                        screen(page, sid)
                        page.locator('#workspace details').evaluate_all('els => els.forEach(e => e.open = true)')
                        over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                        o[f'{width}-{lang}-{sid}'] = over
                        assert over <= 0, f'sideways scroll {over}px at {width} {lang} {sid}'
                    page.close()
        test('UC-09', uc09)
        browser.close()
finally:
    server.stdin.close()
    server.wait(timeout=20)

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b02c_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
raise SystemExit(1 if failed else 0)
