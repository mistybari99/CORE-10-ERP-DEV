"""UI-00 in a real browser (ui/workspace; LOCAL CANDIDATE; MC04 2026-12-11 §7/§8). Chromium drives the shipped shell and EVERY workspace screen
against the REAL app, route, adapter and api.* writers over a throwaway PostgreSQL database (ui/tests/ui-live-server.mjs). SYNTHETIC data only.
  U0B-01 DEMO banner from the server's DEMO-ENV-r1 fields on every screen, in all three languages (data-environment=DEMO, exact mark words).
  U0B-02 phone and desktop layout: no sideways scrolling on every screen, every card open, at 320, 360, 390, 411 and 1280 px, three languages.
  U0B-03 touch targets: every visible button, select, summary, link and text field, and the row of every radio/checkbox, is at least 44 px high.
  U0B-04 offline: the banner says nothing is sent; the action button is disabled and nothing is posted; back online, the button works again.
  U0B-05 an action that cannot be undone: without the tick nothing is sent and the screen names the tick; with it the server commits.
Screenshots (390 px and 1280 px, deviceScaleFactor 2) go to UI_SHOT_DIR when it is set.
Usage: python3 ui/tests/ui_00_browser.py <unix-socket-dir> <database>"""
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

        SCREEN_IDS = json.loads(subprocess.run(['node', '-e', "import('./web/workspace.js').then(m=>console.log(JSON.stringify(m.SCREENS.filter(s=>!s.link).map(s=>s.id))))"],
                                               capture_output=True, text=True, cwd=root, check=True).stdout)
        MARK = {'EN': 'DEMO · SYNTHETIC · NOT OPERATIONAL', 'BN': 'DEMO · SYNTHETIC · বাস্তব কাজে চালু নয়', 'ENG_BNG': 'DEMO · SYNTHETIC · Real কাজে চালু নয়'}
        TARGETS = """() => { const bad = [], vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
          for (const e of document.querySelectorAll('#workspace button, #workspace select, #workspace summary, #workspace a, #workspace textarea, #workspace input:not([type=radio]):not([type=checkbox])')) {
            if (!vis(e)) continue; const h = e.getBoundingClientRect().height; if (h < 43.5) bad.push(e.tagName + ':' + (e.textContent || e.id || '').trim().slice(0, 40) + ':' + Math.round(h)); }
          for (const e of document.querySelectorAll('#workspace input[type=radio], #workspace input[type=checkbox]')) {
            if (!vis(e)) continue; const h = (e.closest('label') ?? e).getBoundingClientRect().height; if (h < 43.5) bad.push('choice:' + Math.round(h)); }
          return bad; }"""

        def open_all(page):
            page.locator('#workspace details').evaluate_all('els => els.forEach(e => e.open = true)')

        def u0b01(o):
            for lang in LANGS:
                page = open_page('owner', lang, scale=2)
                for sid in SCREEN_IDS:
                    screen(page, sid)
                    banner = page.locator('#workspace .ws-demo')
                    expect(banner).to_have_attribute('data-environment', 'DEMO')
                    expect(banner.locator('.ws-mark')).to_have_text(MARK[lang])
                o[lang] = page.locator('#workspace .ws-demo').inner_text()
                screen(page, 'overview'); shot(page, f'{lang}-30-demo-banner')
                page.close()
        test('U0B-01', u0b01)

        def u0b02_03(o):
            small = {}
            for width in (320, 360, 390, 411, 1280):
                for lang in LANGS:
                    page = open_page('owner', lang, width)
                    for sid in SCREEN_IDS:
                        screen(page, sid); open_all(page)
                        over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                        assert over <= 0, f'sideways scroll {over}px at {width} {lang} {sid}'
                        bad = page.evaluate(TARGETS)
                        if bad: small[f'{width}-{lang}-{sid}'] = bad[:5]
                    o[f'{width}-{lang}'] = 'no sideways scroll'
                    page.close()
            o['small_targets'] = small
            assert not small, f'targets under 44 px: {list(small.items())[:3]}'
        test('U0B-02/03', u0b02_03)

        def u0b04(o):
            page = open_page('owner', 'EN')
            screen(page, 'parties')
            card = page.locator('#workspace details.ws-action[data-op=register_party]'); card.locator('summary').click()
            card.locator('input[type=text]').first.fill('Synthetic offline supplier')
            page.context.set_offline(True)
            expect(page.locator('#workspace .ws-offline')).to_contain_text('You are offline')
            before = list(page.posts)
            btn = page.locator('#workspace details.ws-action[data-op=register_party] button[type=submit]')
            expect(btn).to_be_disabled()
            o['posted_while_offline'] = [p for p in page.posts if p not in before]
            assert not o['posted_while_offline'], 'nothing is posted while offline'
            expect(card.locator('input[type=text]').first).to_have_value('Synthetic offline supplier')
            shot(page, 'EN-31-offline')
            page.context.set_offline(False)
            expect(page.locator('#workspace .ws-offline')).to_have_count(0)
            expect(btn).to_be_enabled()
            page.close()
        test('U0B-04', u0b04)

        def u0b05(o):
            page = open_page('owner', 'EN', scale=2)
            screen(page, 'staff')
            row = page.locator('#workspace article.ws-row', has_text='ReviewAction').filter(has=page.locator('details[data-op=revoke_authority]')).first
            card = row.locator('details[data-op=revoke_authority]'); card.locator('summary').click()
            card.locator('input[type=text]').fill('Demo: the review block is no longer needed')
            before = len(page.posts)
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result')).to_contain_text('I understand this cannot be undone')
            o['posted_without_tick'] = page.posts[before:]
            assert 'revoke_authority' not in page.posts[before:], 'nothing sent without the tick'
            card.locator('.ws-confirm input').check()
            expect(card.locator('.ws-result')).to_have_count(0)   # ticking answers the warning: it leaves the screen
            if shots:  # the one grant's row: the whole staff list is too long to read on a phone
                page.evaluate("document.querySelector('header').style.setProperty('position', 'static')")
                row.screenshot(path=str(shots / 'EN-32-confirm.png'))
            card.locator('button[type=submit]').click()
            done = page.locator('#workspace .ws-result.ws-good', has_text='Done').first
            expect(done).to_be_visible()   # the receipt; the list then reloads and the ended grant loses its end button
            o['receipt'] = done.inner_text()
            o['posted_with_tick'] = [p for p in page.posts[before:] if p == 'revoke_authority']
            assert o['posted_with_tick'] == ['revoke_authority']
            page.close()
            desk = open_page('owner', 'EN', 1280, scale=2); screen(desk, 'forms'); shot(desk, 'EN-33-desktop-forms'); desk.close()
        test('U0B-05', u0b05)
        browser.close()
finally:
    server.stdin.close()
    server.wait(timeout=20)

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_00_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
raise SystemExit(1 if failed else 0)
