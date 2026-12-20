"""UI slice B02-F in a real browser (B02 catch-up, canonical): the Reviewer roles screen and "Add a member" on the Staff screen. Chromium
drives the shipped shell + workspace screens against the REAL app, route, adapter, UI-10 read and the merged 048 AddMember and 051
RegisterRoleKey / AssignRoleKey writers over a throwaway PostgreSQL database (ui/tests/ui-live-server.mjs: the synthetic manager created
two reviewer roles and gave one to staff through the console route). SYNTHETIC data only.
  UF-05 the screen in all three languages: staff's role (has it now, with take-back), the free role (with give); a member without either
        role action is told once.
  UF-06 through the screen: give the free role to a member picked from the server's list (version 0 filled by the row), take staff's role
        back (a reason and the confirm tick are needed), then add the newcomer as a member on the Staff screen; each receipt stays in view.
  UF-07 phone layout: no sideways scrolling at 320, 360 and 390 px in all three languages, every card open.
Usage: python3 ui/tests/ui_b02f_browser.py <unix-socket-dir> <database>"""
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

        def uf05(o):
            for lang in LANGS:
                page = open_page('manager', lang, scale=2)
                screen(page, 'roles')
                expect(page.locator('#workspace h3')).to_have_text(W('ws.screen.roles', lang))
                given = row(page, 'stock_checker · ' + users['staff']['principal'][:8])
                expect(given).to_have_count(1)
                expect(given).to_contain_text(W('ws.value.ASSIGN', lang))
                expect(given.locator('details.ws-action[data-op=revoke_role] summary')).to_contain_text(W('ws.op.revoke_role', lang))
                free = page.locator('#workspace .ws-row:not(.ws-done)').filter(has=page.locator('h4', has_text='cash_checker'))
                expect(free.locator('details.ws-action[data-op=assign_role] summary')).to_contain_text(W('ws.op.assign_role', lang))
                o[lang] = given.inner_text()
                shot(page, f'{lang}-52-roles')
                page.close()
            viewer = open_page('viewer')
            screen(viewer, 'roles')
            expect(viewer.locator('#workspace .ws-bad[role=alert]')).to_have_count(1)
            o['viewer'] = viewer.locator('#workspace .ws-bad[role=alert]').inner_text()
            viewer.close()
        test('UF-05', uf05)

        def uf06(o):
            page = open_page('manager', 'EN', scale=2)
            screen(page, 'roles')
            free = page.locator('#workspace .ws-row:not(.ws-done)').filter(has=page.locator('h4', has_text='cash_checker'))
            card = free.locator('details.ws-action[data-op=assign_role]')
            card.locator('summary').click()
            card.locator('select[id$="-principal_id"]').select_option(users['rev1']['principal'])
            card.locator('button[type=submit]').click()
            mine = row(page, 'cash_checker · ' + users['rev1']['principal'][:8])
            expect(mine).to_contain_text('Given')
            expect(page.locator('#workspace .ws-result', has_text='Done').first).to_be_visible()
            shot(page, 'EN-53-role-given')
            given = row(page, 'stock_checker · ' + users['staff']['principal'][:8])
            card = given.locator('details.ws-action[data-op=revoke_role]')
            card.locator('summary').click()
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-bad')).to_be_visible()
            assert 'revoke_role' not in page.posts, 'nothing sent without a reason and the tick'
            card.locator('textarea[id$="-reason"], input[id$="-reason"]').first.fill('Moved to another shop')
            card.locator('input[id$="-confirm"]').check()
            card.locator('button[type=submit]').click()
            expect(row(page, 'stock_checker · ' + users['staff']['principal'][:8])).to_contain_text('Taken back')
            o['taken_back'] = row(page, 'stock_checker · ' + users['staff']['principal'][:8]).inner_text()
            shot(page, 'EN-54-role-taken-back')
            screen(page, 'staff')
            card = page.locator('details.ws-action[data-op=add_member]')
            card.locator('summary').click()
            card.locator('input[id$="-principal_id"]').fill(users['newcomer']['principal'])
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result')).to_contain_text('Done')
            expect(page.locator('#workspace [aria-live]', has_text='…')).to_have_count(0)  # the list is read again after the receipt: shoot once it settles
            o['member'] = card.locator('.ws-result').inner_text()
            shot(page, 'EN-55-member-added', page.locator('details.ws-action[data-op=add_member]'))
            page.close()
        test('UF-06', uf06)

        def uf07(o):
            for lang in LANGS:
                for width in (320, 360, 390):
                    page = open_page('manager', lang, width=width)
                    screen(page, 'roles')
                    page.evaluate("document.querySelectorAll('#workspace details').forEach(d=>d.open=true)")
                    over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                    o[f'{lang}-{width}'] = over
                    assert over <= 0, f'{lang} {width}: {over}px sideways'
                    page.close()
        test('UF-07', uf07)
        browser.close()
finally:
    try: server.stdin.close(); server.wait(timeout=20)
    except Exception: server.kill()

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b02f_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
sys.exit(1 if failed else 0)
