"""UI slice B02-G in a real browser (B02 catch-up, canonical): the Devices screen. Chromium drives the shipped shell + workspace screens
against the REAL app, route, adapter, UI-11 read and the merged 054 EnrollDevice / RevokeDevice writers over a throwaway PostgreSQL
database (ui/tests/ui-live-server.mjs: the synthetic manager enrolled two synthetic devices of their own through the console route and
ended one of them). SYNTHETIC data only: synthetic device names and fingerprints, no real device or key.
  UG-05 the screen in all three languages: the working device (with "End this device"), the ended one with its reason, "unsent work kept
        for review" and "nothing wiped"; the manager's own card to add a device; a member without either device action is told once.
  UG-06 through the screen: add a device of one's own (person filled by the server's row; a fingerprint that is not 64 small hex
        characters is refused by the route and nothing is written), then end the working device (a reason and the confirm tick are
        needed); each receipt stays in view.
  UG-07 phone layout: no sideways scrolling at 320, 360 and 390 px in all three languages, every card open.
Usage: python3 ui/tests/ui_b02g_browser.py <unix-socket-dir> <database>"""
import json, os, subprocess, sys, pathlib
from playwright.sync_api import sync_playwright, expect

sock, db = sys.argv[1], sys.argv[2]
root = pathlib.Path(__file__).resolve().parents[2]
shots = pathlib.Path(os.environ['UI_SHOT_DIR']) if os.environ.get('UI_SHOT_DIR') else None
if shots: shots.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', str(root / 'ui/tests/ui-live-server.mjs'), sock, db], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=root)
OUT, LANGS = {}, ('BN', 'ENG_BNG', 'EN')
CAT = json.load(open(root / 'web/workspace-locales.json', encoding='utf-8'))['messages']
W = lambda key, lang: CAT[key][lang]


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

        def shot(page, name, target=None):
            if shots:
                page.evaluate("document.querySelector('header').style.setProperty('position', 'static')")
                page.evaluate('window.scrollTo(0, 0)')
                (target or page.locator('#workspace')).screenshot(path=str(shots / f'{name}.png'))

        def row(page, text):
            return page.locator('#workspace .ws-row:not(.ws-done)', has_text=text)

        def ug05(o):
            for lang in LANGS:
                page = open_page('manager', lang, scale=2)
                screen(page, 'devices')
                expect(page.locator('#workspace h3')).to_have_text(W('ws.screen.devices', lang))
                working = row(page, 'synthetic-shop-phone')
                expect(working).to_contain_text(W('ws.value.ACTIVE', lang))
                expect(working.locator('details.ws-action[data-op=revoke_device] summary')).to_contain_text(W('ws.op.revoke_device', lang))
                ended = row(page, 'synthetic-old-tablet')
                expect(ended).to_contain_text(W('ws.value.REVOKED', lang))
                expect(ended).to_contain_text('Screen broken')
                expect(ended).to_contain_text(W('ws.value.PRESERVED_FOR_REVIEW', lang))
                expect(ended).to_contain_text(W('ws.value.NOT_CLAIMED', lang))
                expect(ended.locator('details.ws-action')).to_have_count(0)
                expect(page.locator('details.ws-action[data-op=enroll_device] summary')).to_contain_text(W('ws.op.enroll_device', lang))
                o[lang] = working.inner_text()
                shot(page, f'{lang}-56-devices')
                page.close()
            viewer = open_page('viewer')
            screen(viewer, 'devices')
            expect(viewer.locator('#workspace .ws-bad[role=alert]')).to_have_count(1)
            o['viewer'] = viewer.locator('#workspace .ws-bad[role=alert]').inner_text()
            viewer.close()
        test('UG-05', ug05)

        def ug06(o):
            page = open_page('manager', 'EN', scale=2)
            screen(page, 'devices')
            card = page.locator('details.ws-action[data-op=enroll_device]')
            card.locator('summary').click()
            card.locator('input[id$="-device_key"]').fill('synthetic-counter-phone')
            card.locator('input[id$="-public_key_fingerprint"]').fill('NOT-A-FINGERPRINT')
            card.locator('input[name$="-valid_from-mode"]').nth(0).check()  # start now (server clock)
            card.locator('input[id$="-valid_to"]').fill('2027-06-30T18:00')
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-bad')).to_be_visible()
            o['bad_fingerprint'] = card.locator('.ws-result').inner_text()
            card.locator('input[id$="-public_key_fingerprint"]').fill('5e' * 32)
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result')).to_contain_text('Done')
            expect(row(page, 'synthetic-counter-phone')).to_contain_text('Active')
            o['added'] = card.locator('.ws-result').inner_text()
            shot(page, 'EN-57-device-added')
            working = row(page, 'synthetic-shop-phone')
            card = working.locator('details.ws-action[data-op=revoke_device]')
            card.locator('summary').click()
            n = page.posts.count('revoke_device')
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-bad')).to_be_visible()
            assert page.posts.count('revoke_device') == n, 'nothing sent without a reason and the tick'
            card.locator('textarea[id$="-reason"], input[id$="-reason"]').first.fill('Phone lost on the bus')
            card.locator('input[name$="-effective_at-mode"]').nth(0).check()
            card.locator('input[id$="-confirm"]').check()
            card.locator('button[type=submit]').click()
            ended = page.locator('#workspace .ws-row', has_text='synthetic-shop-phone').filter(has_text='Phone lost on the bus')
            expect(ended).to_contain_text('Revoked')
            expect(ended).to_contain_text('Kept for review')
            o['ended'] = ended.first.inner_text()
            shot(page, 'EN-58-device-ended')
            page.close()
        test('UG-06', ug06)

        def ug07(o):
            for lang in LANGS:
                for width in (320, 360, 390):
                    page = open_page('manager', lang, width=width)
                    screen(page, 'devices')
                    page.evaluate("document.querySelectorAll('#workspace details').forEach(d=>d.open=true)")
                    over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                    o[f'{lang}-{width}'] = over
                    assert over <= 0, f'{lang} {width}: {over}px sideways'
                    page.close()
        test('UG-07', ug07)
        browser.close()
finally:
    try: server.stdin.close(); server.wait(timeout=20)
    except Exception: server.kill()

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b02g_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
sys.exit(1 if failed else 0)
