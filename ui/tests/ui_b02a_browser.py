"""UI slice B02-A in a real browser (ui/workspace; LOCAL CANDIDATE). Chromium drives the shipped shell + workspace screens against the REAL
app, route, adapter and api.* writers over a throwaway PostgreSQL database (ui/tests/ui-live-server.mjs). SYNTHETIC data only; only provider
sign-in is replaced by a locally signed SYNTHETIC session placed in the official client's storage (as tests/settings_live.py does).
  UB-01 overview: DEMO banner from the server's synthetic fact; workspace name, state, level; the caller's own authority facts.
  UB-02 staff list: grants with state (current / revoked), members; the branch/site control (C-001 below the root) is open, with no hold
        reason and a place picker that names the fixture's places in plain words (site name and level); an incomplete submit sends nothing.
  UB-03 grant through the screen: an incomplete form sends nothing; a language switch keeps the entries and sends nothing; one submit sends
        exactly one command and shows the server receipt; the new grant is listed.
  UB-04 not allowed: a member without GrantAuthority sees the control disabled with the plain fact; a member with neither capability gets
        the plain refusal for the list, no raw server text.
  UB-05 phone layout: no sideways scrolling at 320, 360 and 390 px in all three languages.
Screenshots (390 px, deviceScaleFactor 2) go to UI_SHOT_DIR when it is set.
Usage: python3 ui/tests/ui_b02a_browser.py <unix-socket-dir> <database>"""
import json, os, subprocess, sys, pathlib
from datetime import datetime, timedelta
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

        def shot(page, name):
            if shots:  # the workspace section only, at phone width; the sticky top bar would be painted over a long element shot
                page.evaluate("document.querySelector('header').style.setProperty('position', 'static')")
                page.evaluate('window.scrollTo(0, 0)')
                page.locator('#workspace').screenshot(path=str(shots / f'{name}.png'))

        def ub01(o):
            for lang, demo, authority in (('EN', 'DEMO workspace', 'actions allowed'), ('BN', 'DEMO ওয়ার্কস্পেস', 'অথরিটি'), ('ENG_BNG', 'DEMO Workspace', 'Authority')):
                page = open_page('owner', lang, scale=2)
                ws = page.locator('#workspace')
                expect(ws.locator('.ws-demo')).to_contain_text(demo)
                expect(ws.locator('.ws-context')).to_contain_text('Synthetic')
                expect(ws.locator('.ws-authority summary')).to_contain_text(authority)
                o[lang] = ws.locator('.ws-authority summary').inner_text()
                assert ws.locator('.ws-authority li[data-allowed=true]').count() == 12, 'owner holds exactly GrantAuthority, RevokeAuthority, GrantSupport, RevokeSupport, ComposeProfile, PreviewActivation, RegisterParty, RegisterItem, PublishConversion, RegisterBarcode, CaptureOccurrence, ResolveDuplicate'
                shot(page, f'{lang}-01-overview')
                page.close()
        test('UB-01', ub01)

        def ub02(o):
            for lang, held in (('EN', 'Not open yet'), ('BN', 'এখনো চালু হয়নি'), ('ENG_BNG', 'এখনো চালু হয়নি')):
                page = open_page('owner', lang, scale=2)
                screen(page, 'staff')
                ws = page.locator('#workspace')
                expect(ws.locator('.ws-row[data-state=REVOKED]')).to_have_count(1)
                o[lang + '_current'] = ws.locator('.ws-row[data-state=CURRENT]').count()
                assert o[lang + '_current'] >= 3, 'two owner grants, one staff grant, one DENY grant'
                card = ws.locator('details.ws-action[data-op=grant_authority_below_root]')
                expect(card.locator('summary')).to_contain_text(W('ws.op.grant_authority_below_root', lang))
                expect(card.locator('summary')).not_to_contain_text(held)
                card.locator('summary').click()
                expect(card.locator('.ws-hold')).to_have_count(0)
                picker = card.locator('#ws-grant-authority-below-root-place_id option')
                expect(picker.filter(has_text='Synthetic Main Branch · MAIN · ' + W('ws.value.SITE', lang))).to_have_count(1)
                o[lang + '_places'] = picker.count()
                card.locator('button[type=submit]').click()
                expect(card.locator('.ws-result')).to_contain_text(W('ws.missing', lang).split('{')[0].strip())
                assert 'grant_authority_below_root' not in page.posts, 'an incomplete form sends nothing'
                shot(page, f'{lang}-02-staff')
                page.close()
        test('UB-02', ub02)

        def ub03(o):
            page = open_page('owner', 'EN', scale=2)
            screen(page, 'staff')
            ws = page.locator('#workspace')
            card = ws.locator('details.ws-action[data-op=grant_authority]')
            card.locator('summary').click()
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result')).to_contain_text('Fill in:')
            assert 'grant_authority' not in page.posts, 'incomplete form sent nothing'
            card.locator('#ws-grant-authority-subject_id').select_option(users['viewer']['principal'])
            card.locator('#ws-grant-authority-action_key').select_option('RevokeAuthority')
            card.locator('input[name="ws-grant-authority-effect"]').nth(0).check()
            end = datetime.now() + timedelta(days=10)
            card.locator('input[name="ws-grant-authority-valid_from-mode"]').nth(0).check()  # start now (server clock)
            card.locator('#ws-grant-authority-valid_to').fill(end.strftime('%Y-%m-%dT%H:%M'))
            card.locator('input[name="ws-grant-authority-delegable"]').nth(1).check()
            before = list(page.posts)
            page.select_option('#language', 'BN')
            card = page.locator('#workspace details.ws-action[data-op=grant_authority]')
            expect(card.locator('summary')).to_contain_text('অথরিটি দিন')
            assert card.locator('#ws-grant-authority-action_key').input_value() == 'RevokeAuthority', 'entries kept across language switch'
            assert card.locator('#ws-grant-authority-valid_to').input_value() == end.strftime('%Y-%m-%dT%H:%M')
            assert [p for p in page.posts[len(before):] if p not in ('catalog', 'status', 'staff', 'my_authority')] == [], 'language switch sent no command'
            o['after_switch_posts'] = page.posts[len(before):]
            card.locator('button[type=submit]').click()
            expect(page.locator('#workspace .ws-result.ws-good')).to_contain_text('হয়ে গেছে')
            o['grant_posts'] = page.posts.count('grant_authority')
            assert o['grant_posts'] == 1, 'exactly one command'
            o['receipt'] = page.locator('#workspace .ws-result.ws-good').inner_text()
            shot(page, 'BN-03-grant-receipt')
            rows = page.locator('#workspace .ws-row[data-state=CURRENT]', has_text='RevokeAuthority')
            expect(rows).to_have_count(4)  # owner, staff, the manager (B02-F demo: RevokeAuthority is the staff screen's read gate) and the new viewer grant, once the list is read again
            o['revoke_rows'] = rows.count()
            page.close()
        test('UB-03', ub03)

        def ub04(o):
            page = open_page('staff', 'EN', scale=2)
            screen(page, 'staff')
            card = page.locator('#workspace details.ws-action[data-op=grant_authority]')
            expect(card.locator('summary')).to_contain_text('Not allowed for you')
            card.locator('summary').click()
            expect(card.locator('.ws-hold')).to_contain_text('no current grant')
            expect(card.locator('button[type=submit]')).to_be_disabled()
            shot(page, 'EN-04-not-allowed')
            page.close()
            for lang, text in (('EN', 'You do not have current authority for this'), ('BN', 'এর জন্য আপনার এখন অথরিটি নেই'), ('ENG_BNG', 'এর জন্য আপনার এখন Authority নেই')):
                page = open_page('outsider', lang, scale=2)  # a member of its own workspace with no grants (UB-03 gave the viewer one)
                screen(page, 'staff')
                expect(page.locator('#workspace .ws-list .ws-bad').first).to_contain_text(text)
                body = page.locator('#workspace').inner_text()
                assert 'SQLSTATE' not in body and 'ERROR' not in body and 'api.' not in body, 'no raw server text'
                shot(page, f'{lang}-05-refused')
                page.close()
        test('UB-04', ub04)

        def ub05(o):
            for width in (320, 360, 390):
                for lang in LANGS:
                    page = open_page('owner', lang, width)
                    for sid in ('overview', 'staff'):
                        screen(page, sid)
                        page.locator('#workspace details.ws-action').evaluate_all('els => els.forEach(e => e.open = true)')
                        over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                        o[f'{width}-{lang}-{sid}'] = over
                        assert over <= 0, f'sideways scroll {over}px at {width} {lang} {sid}'
                    page.close()
        test('UB-05', ub05)
        browser.close()
finally:
    server.stdin.close()
    server.wait(timeout=20)

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b02a_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
raise SystemExit(1 if failed else 0)
