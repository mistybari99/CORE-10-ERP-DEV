"""UI slice B02-H in a real browser (B02 catch-up, canonical): the "Where I work" screen. Chromium drives the shipped shell + workspace
screens against the REAL app, route, adapter, UI-12 read and the merged 051 SwitchContext / ResolveScope / GrantAuthority (delegation)
writers over a throwaway PostgreSQL database (ui/tests/ui-live-server.mjs: the synthetic owner gave the synthetic manager a passable "work
here" authority through the console; one grant at the main site's own scope is FIXTURE setup; the manager chose the whole workspace).
SYNTHETIC data only.
  UW-05 the screen in all three languages: the current place, the places the manager may work in (the workspace and the main branch, by
        name), "Work here" and "May I do this here?" on each, and the manager's own authority with "Pass this on"; a member without the
        "work here" authority sees 0 allowed and no place to pick.
  UW-06 through the screen: work at the main branch (receipt; the current place changes), ask "May I do this here?" for opening a site
        there (the server's answer: no, the workspace-wide authority does not carry down), then pass the authority on to staff - longer
        than one's own is refused in plain words and nothing is written; within one's own dates it is done.
  UW-07 phone layout: no sideways scrolling at 320, 360 and 390 px in all three languages, every card open.
  UW-08 a card opened (or shut) just before the screen is drawn again keeps that state: the redraw runs before the browser's queued
        'toggle' event reaches the card (Lead integration Q02b; the cause of a UW-06 failure in CI run 49056551405).
Usage: python3 ui/tests/ui_b02h_browser.py <unix-socket-dir> <database>"""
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

        def uw05(o):
            for lang in LANGS:
                page = open_page('manager', lang, scale=2)
                screen(page, 'workplace')
                expect(page.locator('#workspace h3')).to_have_text(W('ws.screen.workplace', lang))
                expect(page.locator('#workspace')).to_contain_text(W('ws.places', lang))
                expect(page.locator('#workspace')).to_contain_text(W('ws.myGrants', lang))
                branch = row(page, 'Synthetic Main Branch · MAIN')
                expect(branch.locator('details.ws-action[data-op=switch_context] summary')).to_contain_text(W('ws.op.switch_context', lang))
                expect(branch.locator('details.ws-action[data-op=check_scope] summary')).to_contain_text(W('ws.op.check_scope', lang))
                mine = row(page, 'SwitchContext ·')
                expect(mine.locator('details.ws-action[data-op=delegate_authority] summary')).to_contain_text(W('ws.op.delegate_authority', lang))
                o[lang] = page.locator('#workspace').inner_text()[:600]
                shot(page, f'{lang}-59-workplace')
                page.close()
            viewer = open_page('viewer')
            screen(viewer, 'workplace')
            # a member may read where they stand; with no "work here" authority there is no place to pick and nothing to pass on
            expect(viewer.locator('#workspace .ws-authority summary')).to_have_text('Your authority here: 0 actions allowed')
            expect(viewer.locator('#workspace details.ws-action')).to_have_count(0)
            o['viewer'] = viewer.locator('#workspace').inner_text()[:400]
            viewer.close()
        test('UW-05', uw05)

        def uw06(o):
            page = open_page('manager', 'EN', scale=2)
            screen(page, 'workplace')
            card = row(page, 'Synthetic Main Branch · MAIN').locator('details.ws-action[data-op=switch_context]')
            card.locator('summary').click()
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result')).to_contain_text('Done')
            o['switched'] = card.locator('.ws-result').inner_text()
            expect(page.locator('#workspace .ws-row', has_text='Synthetic Main Branch · MAIN').first).to_be_visible()
            card = row(page, 'Synthetic Main Branch · MAIN').locator('details.ws-action[data-op=check_scope]')
            card.locator('summary').click()
            card.locator('select[id$="-action_key"]').select_option('CreateSite')
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result')).to_contain_text(W('ws.value.reason_code.ANCESTOR_GRANT_NOT_INHERITED', 'EN'))
            o['checked'] = card.locator('.ws-result').inner_text()
            shot(page, 'EN-60-work-here')
            card = row(page, 'SwitchContext ·').first.locator('details.ws-action[data-op=delegate_authority]')
            card.locator('summary').click()
            card.locator('select[id$="-subject_id"]').select_option(users['staff']['principal'])
            card.locator('input[name$="-valid_from-mode"]').nth(0).check()
            card.locator('input[id$="-valid_to"]').fill('2099-12-31T18:00')
            card.locator('input[name$="-delegable"]').nth(1).check()  # may not pass it on further
            n = page.posts.count('delegate_authority')
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-bad')).to_contain_text(W('ws.reason.delegation_exceeds_parent', 'EN'))
            assert page.posts.count('delegate_authority') == n + 1, 'the server decided'
            o['too_long'] = card.locator('.ws-result').inner_text()
            card.locator('input[id$="-valid_to"]').fill(page.evaluate("new Date(Date.now()+20*864e5).toISOString().slice(0,16)"))
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result')).to_contain_text('Done')
            o['passed_on'] = card.locator('.ws-result').inner_text()
            shot(page, 'EN-61-passed-on')
            page.close()
        test('UW-06', uw06)

        def uw07(o):
            for lang in LANGS:
                for width in (320, 360, 390):
                    page = open_page('manager', lang, width=width)
                    screen(page, 'workplace')
                    page.evaluate("document.querySelectorAll('#workspace details').forEach(d=>d.open=true)")
                    over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                    o[f'{lang}-{width}'] = over
                    assert over <= 0, f'{lang} {width}: {over}px sideways'
                    page.close()
        test('UW-07', uw07)

        def uw08(o):
            # a card opened just before the screen is drawn again stays open: the redraw (here the 'online' event, as after a write's
            # refresh) runs before the browser's queued 'toggle' event reaches the card (PR #70 run 49056551405: UW-06 once found it shut)
            page = open_page('manager', 'EN')
            screen(page, 'workplace')
            o['open_after_redraw'] = page.evaluate("""() => {
                const pick = () => [...document.querySelectorAll('#workspace .ws-row:not(.ws-done)')]
                  .filter(r => r.textContent.includes('Synthetic Main Branch · MAIN')).map(r => r.querySelector('details.ws-action[data-op=check_scope]')).find(Boolean);
                pick().open = true;
                window.dispatchEvent(new Event('online'));
                return pick().open; }""")
            assert o['open_after_redraw'] is True, 'the card the person opened was shut by the redraw'
            card = row(page, 'Synthetic Main Branch · MAIN').locator('details.ws-action[data-op=check_scope]')
            expect(card).to_have_attribute('open', '')
            # closing is kept the same way: shut and redrawn in one turn, before 'toggle' arrives
            o['shut_after_redraw'] = page.evaluate("""() => {
                const pick = () => [...document.querySelectorAll('#workspace .ws-row:not(.ws-done)')]
                  .filter(r => r.textContent.includes('Synthetic Main Branch · MAIN')).map(r => r.querySelector('details.ws-action[data-op=check_scope]')).find(Boolean);
                pick().open = false;
                window.dispatchEvent(new Event('online'));
                return !pick().open; }""")
            assert o['shut_after_redraw'] is True, 'the card the person shut was opened again by the redraw'
            expect(card).not_to_have_attribute('open', '')
            page.close()
        test('UW-08', uw08)
        browser.close()
finally:
    try: server.stdin.close(); server.wait(timeout=20)
    except Exception: server.kill()

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b02h_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
sys.exit(1 if failed else 0)
