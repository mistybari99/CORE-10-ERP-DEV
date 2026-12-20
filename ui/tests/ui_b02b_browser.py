"""UI slice B02-B in a real browser (ui/workspace; LOCAL CANDIDATE). Chromium drives the shipped shell + workspace screens against the REAL
app, route, adapter and api.* writers over a throwaway PostgreSQL database (ui/tests/ui-live-server.mjs). SYNTHETIC data only; only provider
sign-in is replaced by a locally signed SYNTHETIC session placed in the official client's storage.
  UB2-06 support access list: the current access and the ended one (with who ended it), in all three languages.
  UB2-07 give and end support access through the screen: more than 72 hours is refused by the server in plain words and nothing is listed;
         a valid request shows the receipt and the list grows; ending one from its row shows the receipt and the row ends.
  UB2-08 suspension: the history (none yet, said plainly); suspend and resume are visible, disabled, with the plain reason.
  UB2-09 resource mode: the mode in force and what each kind of work gets now, in plain words.
  UB2-10 phone layout: no sideways scrolling at 320, 360 and 390 px in all three languages on the three screens.
Screenshots (390 px, deviceScaleFactor 2) go to UI_SHOT_DIR when it is set.
Usage: python3 ui/tests/ui_b02b_browser.py <unix-socket-dir> <database>"""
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

        def ub06(o):
            for lang, active, ended in (('EN', 'Active', 'Ended by this workspace'), ('BN', 'চালু', 'এই ওয়ার্কস্পেস বন্ধ করেছে'),
                                        ('ENG_BNG', 'Active', 'Ended by Workspace')):
                page = open_page('owner', lang, scale=2)
                screen(page, 'support')
                ws = page.locator('#workspace')
                expect(ws.locator('.ws-row[data-state=ACTIVE]')).to_have_count(1)
                expect(ws.locator('.ws-row[data-state=REVOKED]')).to_have_count(1)
                expect(ws.locator('.ws-row[data-state=REVOKED]')).to_contain_text(ended)
                o[lang] = ws.locator('.ws-row[data-state=ACTIVE] dl').inner_text()
                assert active in o[lang], f'state shown as {active}'
                shot(page, f'{lang}-06-support')
                page.close()
        test('UB2-06', ub06)

        def ub07(o):
            page = open_page('owner', 'EN', scale=2)
            screen(page, 'support')
            ws = page.locator('#workspace')
            card = ws.locator('details.ws-action[data-op=grant_support]')
            card.locator('summary').click()
            card.locator('#ws-grant-support-support_principal_id').fill(users['support']['principal'])
            card.locator('#ws-grant-support-consent_evidence_id').fill(info['consent'])
            card.locator('#ws-grant-support-expires_at').fill((datetime.now() + timedelta(hours=80)).strftime('%Y-%m-%dT%H:%M'))
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-bad')).to_be_visible()
            o['too_long'] = card.locator('.ws-result').inner_text()
            assert 'SQLSTATE' not in o['too_long'] and 'api.' not in o['too_long'], 'no raw server text'
            expect(card.locator('.ws-result .ws-hold')).to_contain_text('at most 72 hours from now')
            shot(page, 'EN-07-support-refused')
            expect(ws.locator('.ws-row[data-state=ACTIVE]')).to_have_count(1)
            card.locator('#ws-grant-support-expires_at').fill((datetime.now() + timedelta(hours=12)).strftime('%Y-%m-%dT%H:%M'))
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-good')).to_contain_text('Done')
            o['receipt'] = card.locator('.ws-result.ws-good').inner_text()
            o['grant_posts'] = page.posts.count('grant_support')
            assert o['grant_posts'] == 2, 'one refused and one committed command, nothing else'
            expect(ws.locator('.ws-row[data-state=ACTIVE]')).to_have_count(2)
            page.select_option('#language', 'BN')
            row = page.locator('#workspace .ws-row[data-state=ACTIVE]').first
            end = row.locator('details.ws-action[data-op=revoke_support]')
            end.locator('summary').click()
            end.locator('input[id$="-reason"]').fill('সাপোর্টের কাজ শেষ')
            end.locator('input[id$="-confirm"]').check()   # MC04 §7: a step that cannot be undone needs the tick
            end.locator('button[type=submit]').click()
            # the end receipt itself (the earlier grant receipt may still be in view after the language switch)
            ended = page.locator('#workspace .ws-result.ws-good[data-form^="revoke_support:"]')
            expect(ended).to_contain_text('হয়ে গেছে')
            o['end_receipt'] = ended.inner_text()
            shot(page, 'BN-07-support-ended-receipt')
            expect(page.locator('#workspace .ws-row[data-state=REVOKED]')).to_have_count(2)
            assert page.posts.count('revoke_support') == 1, 'exactly one end command'
            page.close()
        test('UB2-07', ub07)

        def ub08(o):
            for lang, held in (('EN', 'Not open yet'), ('BN', 'এখনো চালু হয়নি'), ('ENG_BNG', 'এখনো চালু হয়নি')):
                page = open_page('staff', lang, scale=2)
                screen(page, 'suspension')
                ws = page.locator('#workspace')
                expect(ws.locator('.ws-list .ws-empty')).to_have_count(1)
                for op, reason in (('suspend_tenant', 'TENANT_SUSPEND_ACTION_HELD'), ('resume_tenant', 'RESUME_IS_PLATFORM_ACTION')):
                    card = ws.locator(f'details.ws-action[data-op={op}]')
                    card.locator('summary').click()
                    expect(card.locator('button')).to_be_disabled()
                    expect(card.locator('small')).to_contain_text(reason)
                    o[f'{lang}-{op}'] = card.locator('.ws-hold').inner_text()
                assert page.posts.count('suspend_tenant') == 0 and page.posts.count('resume_tenant') == 0, 'nothing sent'
                shot(page, f'{lang}-08-suspension')
                page.close()
        test('UB2-08', ub08)

        def ub09(o):
            for lang, mode, admit in (('EN', 'Normal', 'Goes through'), ('BN', 'স্বাভাবিক', 'চলবে'), ('ENG_BNG', 'Normal', 'Goes Through')):
                page = open_page('staff', lang, scale=2)
                screen(page, 'resource')
                ws = page.locator('#workspace')
                row = ws.locator('.ws-row')
                expect(row).to_have_count(1)
                expect(row.locator('h4')).to_contain_text(mode)
                expect(row.locator('dl')).to_contain_text(admit)
                o[lang] = row.inner_text()
                assert 'proj-' not in o[lang], 'no project reference'
                shot(page, f'{lang}-09-resource')
                page.close()
        test('UB2-09', ub09)

        def ub10(o):
            for width in (320, 360, 390):
                for lang in LANGS:
                    page = open_page('owner', lang, width)
                    for sid in ('support', 'suspension', 'resource'):
                        screen(page, sid)
                        page.locator('#workspace details').evaluate_all('els => els.forEach(e => e.open = true)')
                        over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                        o[f'{width}-{lang}-{sid}'] = over
                        assert over <= 0, f'sideways scroll {over}px at {width} {lang} {sid}'
                    page.close()
        test('UB2-10', ub10)
        browser.close()
finally:
    server.stdin.close()
    server.wait(timeout=20)

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b02b_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
raise SystemExit(1 if failed else 0)
