"""UI slice B02-D in a real browser (B02 catch-up, canonical): the Reviews screen. Chromium drives the shipped shell + workspace screens
against the REAL app, route, adapter, UI-08 read and the merged api.review_action (052) over a throwaway PostgreSQL database
(ui/tests/ui-live-server.mjs, which opens one SYNTHETIC money approval request of 400 XTS as the owner). SYNTHETIC data only.
  UR-04 reviews in all three languages: a reviewer sees the waiting request (400 XTS, 0 of 2, until when) with approve and reject (reject
        asks for the confirm tick); the requester does not see their own request; a member without ReviewAction is told so.
  UR-05 approve through the screen: a reason is needed; the request leaves the list and the receipt stays in view (UI-F15); a language
        switch sends nothing.
  UR-06 phone layout: no sideways scrolling at 320, 360 and 390 px in all three languages, every card open.
Usage: python3 ui/tests/ui_b02d_browser.py <unix-socket-dir> <database>"""
import json, os, subprocess, sys, pathlib
from playwright.sync_api import sync_playwright, expect

sock, db = sys.argv[1], sys.argv[2]
root = pathlib.Path(__file__).resolve().parents[2]
shots = pathlib.Path(os.environ['UI_SHOT_DIR']) if os.environ.get('UI_SHOT_DIR') else None
if shots: shots.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', str(root / 'ui/tests/ui-live-server.mjs'), sock, db], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=root)
OUT, LANGS = {}, ('BN', 'ENG_BNG', 'EN')
WORDS = {'EN': {'screen': 'Reviews', 'approve': 'Approve', 'reject': 'Turn down', 'tick': 'I understand this cannot be undone'},
         'BN': {'screen': 'রিভিউ', 'approve': 'অ্যাপ্রুভ করুন', 'reject': 'ফিরিয়ে দিন', 'tick': None},
         'ENG_BNG': {'screen': 'Reviews · রিভিউ', 'approve': 'Approve করুন', 'reject': 'Reject করুন', 'tick': None}}


def test(name, fn):
    obs = {}
    try:
        fn(obs); OUT[name] = {'status': 'PASS', 'observed': obs}
    except Exception as e:  # noqa: BLE001 - the receipt records the failure
        OUT[name] = {'status': 'FAIL', 'observed': obs, 'failed': [f'{type(e).__name__}: {str(e)[:600]}']}


try:
    info = json.loads(server.stdout.readline())
    origin, users, waiting = info['origin'], info['users'], info['review']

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

        def row_of(page):
            return page.locator('#workspace .ws-row:not(.ws-done)', has_text=waiting['title'])

        def ur04(o):
            for lang in LANGS:
                w = WORDS[lang]
                page = open_page('rev1', lang, scale=2)
                screen(page, 'reviews')
                row = row_of(page)
                expect(row).to_have_count(1)
                expect(row).to_contain_text('400 XTS')
                expect(row.locator('details.ws-action[data-op=review_approve] summary')).to_contain_text(w['approve'])
                expect(row.locator('details.ws-action[data-op=review_reject] summary')).to_contain_text(w['reject'])
                expect(row.locator('details.ws-action[data-op=review_reject] input[id$="-confirm"]')).to_have_count(1)
                o[lang] = row.inner_text()
                shot(page, f'{lang}-46-reviews')
                page.close()
            own = open_page('owner')
            screen(own, 'reviews')
            expect(row_of(own)).to_have_count(0)
            own.close()
            viewer = open_page('viewer')
            screen(viewer, 'reviews')
            expect(viewer.locator('#workspace .ws-bad[role=alert]')).to_have_count(1)
            o['viewer'] = viewer.locator('#workspace .ws-bad[role=alert]').inner_text()
            viewer.close()
        test('UR-04', ur04)

        def ur05(o):
            page = open_page('rev1', 'EN', scale=2)
            screen(page, 'reviews')
            card = row_of(page).locator('details.ws-action[data-op=review_approve]')
            card.locator('summary').click()
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-bad')).to_contain_text('Reason')
            assert 'review_approve' not in page.posts, 'nothing sent without a reason'
            card.locator('textarea[id$="-reason"], input[id$="-reason"]').first.fill('Checked the figures: agreed')
            before = list(page.posts)
            page.select_option('#language', 'BN')
            assert 'review_approve' not in page.posts[len(before):], 'a language switch sends nothing'
            page.select_option('#language', 'EN')
            card = row_of(page).locator('details.ws-action[data-op=review_approve]')
            if not card.evaluate('d => d.open'): card.locator('summary').click()
            card.locator('button[type=submit]').click()
            expect(row_of(page)).to_have_count(0)
            done = page.locator('#workspace .ws-row.ws-done', has_text='Approve')
            expect(done).to_contain_text('Done')
            expect(done).to_contain_text('Waiting')
            o['receipt'] = done.inner_text()
            shot(page, 'EN-47-review-done', done)
            page.close()
        test('UR-05', ur05)

        def ur06(o):
            for lang in LANGS:
                for width in (320, 360, 390):
                    page = open_page('rev2', lang, width=width)
                    screen(page, 'reviews')
                    page.evaluate("document.querySelectorAll('#workspace details').forEach(d=>d.open=true)")
                    over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                    o[f'{lang}-{width}'] = over
                    assert over <= 0, f'{lang} {width}: {over}px sideways'
                    page.close()
        test('UR-06', ur06)
        browser.close()
finally:
    try: server.stdin.close(); server.wait(timeout=20)
    except Exception: server.kill()

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b02d_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
sys.exit(1 if failed else 0)
