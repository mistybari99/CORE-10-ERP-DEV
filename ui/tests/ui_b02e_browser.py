"""UI slice B02-E in a real browser (B02 catch-up, canonical): the Business and sites screen. Chromium drives the shipped shell + workspace
screens against the REAL app, route, adapter, UI-09 read and the merged 050/051 writers over a throwaway PostgreSQL database
(ui/tests/ui-live-server.mjs: the synthetic manager has added one company, one business, two sites (one paused) and one place through the
console route). SYNTHETIC data only.
  UH-05 the screen in all three languages: the open site (Active, with pause, close and add-a-place), the paused site (with reopen, not
        pause), the business (with open-a-site) and the company with its currency; a member without any work is told so, and one who only
        writes down papers reads the business and its sites, no place inside, and may do none of the actions.
  UH-06 open a site through the screen: nothing is sent while a field is missing; with name, code, type and "now" the new site is listed as
        Active and the receipt stays in view; then the paused site is reopened with the check record and one settling record picked from the
        server's list, and it is listed as Active.
  UH-07 phone layout: no sideways scrolling at 320, 360 and 390 px in all three languages, every card open.
Usage: python3 ui/tests/ui_b02e_browser.py <unix-socket-dir> <database>"""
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

        def ue05(o):
            for lang in LANGS:
                page = open_page('manager', lang, scale=2)
                screen(page, 'business')
                expect(page.locator('#workspace h3')).to_have_text(W('ws.screen.business', lang))
                main, lake = row(page, 'Synthetic Main Branch · MAIN'), row(page, 'Synthetic Lake Road Branch · LAKE')
                expect(main).to_have_count(1)
                expect(main).to_contain_text(W('ws.value.ACTIVE', lang))
                for op in ('pause_site', 'close_site', 'configure_location'):
                    expect(main.locator(f'details.ws-action[data-op={op}] summary')).to_contain_text(W('ws.op.' + op, lang))
                expect(lake).to_contain_text(W('ws.value.PAUSED', lang))
                expect(lake.locator('details.ws-action[data-op=resume_site] summary')).to_contain_text(W('ws.op.resume_site', lang))
                expect(lake.locator('details.ws-action[data-op=pause_site]')).to_have_count(0)
                shop = row(page, 'Synthetic Corner Shop')
                expect(shop.locator('details.ws-action[data-op=create_site] summary')).to_contain_text(W('ws.op.create_site', lang))
                expect(row(page, 'Synthetic Traders Ltd')).to_contain_text('BDT')
                expect(page.locator('#workspace .ws-row h4', has_text='SHELF-A')).to_have_count(1)
                o[lang] = main.inner_text()
                shot(page, f'{lang}-48-business')
                page.close()
            nobody = open_page('viewer')     # a member who has no work here
            screen(nobody, 'business')
            expect(nobody.locator('#workspace .ws-bad[role=alert]')).to_have_count(1)
            expect(nobody.locator('#workspace')).not_to_contain_text('Synthetic Main Branch')
            o['nobody'] = nobody.locator('#workspace .ws-bad[role=alert]').inner_text()
            nobody.close()
            # Who writes down papers finds the business they work in and its sites (228), and nothing more: no place inside a site, and every action refused.
            staff = open_page('staff')
            screen(staff, 'business')
            for name in ('Synthetic Corner Shop', 'Synthetic Main Branch · MAIN', 'Synthetic Lake Road Branch · LAKE'):
                expect(row(staff, name)).not_to_have_count(0)
            expect(staff.locator('#workspace')).not_to_contain_text('SHELF-A')
            expect(staff.locator('#workspace')).to_contain_text('Your authority here: 0 actions allowed')
            cards = staff.locator('#workspace details.ws-action')
            assert cards.count() > 0 and cards.filter(has_text=W('ws.outcome.NOT_ALLOWED', 'EN')).count() == cards.count(), cards.all_inner_texts()
            o['staff'] = f'{cards.count()} actions, none allowed'
            staff.close()
        test('UH-05', ue05)

        def ue06(o):
            page = open_page('manager', 'EN', scale=2)
            screen(page, 'business')
            card = row(page, 'Synthetic Corner Shop').locator('details.ws-action[data-op=create_site]')
            card.locator('summary').click()
            card.locator('input[id$="-site_name"], textarea[id$="-site_name"]').first.fill('Synthetic Station Road Branch')
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-bad')).to_be_visible()
            assert 'create_site' not in page.posts, 'nothing sent while a field is missing'
            card.locator('input[id$="-site_code"]').fill('STATION')
            card.locator('input[id$="-site_kind"]').fill('SHOP')
            card.locator('input[name$="-effective_from-mode"]').first.check()
            card.locator('button[type=submit]').click()
            expect(row(page, 'Synthetic Station Road Branch · STATION')).to_contain_text('Active')
            done = page.locator('#workspace .ws-row', has_text=W('ws.op.create_site', 'EN')).filter(has=page.locator('.ws-result'))
            expect(done.first).to_contain_text('Done')
            o['receipt'] = done.first.inner_text()
            shot(page, 'EN-49-site-opened', done.first)
            lake = row(page, 'Synthetic Lake Road Branch · LAKE')
            card = lake.locator('details.ws-action[data-op=resume_site]')
            card.locator('summary').click()
            card.locator('input[name$="-effective_at-mode"]').first.check()
            sel = card.locator('select[id$="-review_evidence_id"]')
            sel.select_option(index=1)
            card.locator('fieldset[id$="-reconciliation_ids"] input[type=checkbox]').first.check()
            shot(page, 'EN-50-site-reopen-form', lake)
            card.locator('button[type=submit]').click()
            expect(row(page, 'Synthetic Lake Road Branch · LAKE')).to_contain_text('Active')
            o['reopened'] = row(page, 'Synthetic Lake Road Branch · LAKE').inner_text()
            shot(page, 'EN-51-site-reopened')
            page.close()
        test('UH-06', ue06)

        def ue07(o):
            for lang in LANGS:
                for width in (320, 360, 390):
                    page = open_page('manager', lang, width=width)
                    screen(page, 'business')
                    page.evaluate("document.querySelectorAll('#workspace details').forEach(d=>d.open=true)")
                    over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                    o[f'{lang}-{width}'] = over
                    assert over <= 0, f'{lang} {width}: {over}px sideways'
                    page.close()
        test('UH-07', ue07)
        browser.close()
finally:
    try: server.stdin.close(); server.wait(timeout=20)
    except Exception: server.kill()

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b02e_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
sys.exit(1 if failed else 0)
