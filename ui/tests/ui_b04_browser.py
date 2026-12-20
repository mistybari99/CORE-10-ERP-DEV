"""UI slice B04 in a real browser (PROVISIONAL: the B04 writers are on b04/workspace, not canonical). Chromium drives the shipped shell +
workspace screens against the REAL app, route, adapter, UI-07/UI-08 reads and the B04 S11 writers over a throwaway PostgreSQL database
(ui/tests/ui-live-server.mjs, which seeds B04 content through the console route only where the B04 writers exist). SYNTHETIC data only (XTS).
  UB4-01 budgets and credit in all three languages: the PROVISIONAL mark with its plain reason; the budget with what is still free after the
         money set aside (800 - 250 = 550); the money set aside, the credit limit with its party, the approval requests; spending set-aside
         money shown disabled with the plain reason.
  UB4-02 reviews in all three languages: a reviewer sees the waiting request (budget, 400 XTS, 0 of 2) with approve and reject; the
         requester (no ReviewAction) is told so and sees nothing to decide; the reviewer approves it and gets a receipt.
  UB4-03 use an approval: with other values than were approved the server refuses in plain words and nothing is set; with the approved
         values the budget is set and listed; the approval is then no longer offered.
  UB4-04 not-built B04 steps in all three languages (on the books screen, for a member without the S1 actions): PROVISIONAL mark, every
        held step shown disabled with its plain reason, nothing can be sent.
  UB4-05 phone layout: no sideways scrolling at 320, 360 and 390 px in all three languages on budgets and credit, reviews and the ledger.
Usage: python3 ui/tests/ui_b04_browser.py <unix-socket-dir> <database>"""
import json, os, subprocess, sys, pathlib
from playwright.sync_api import sync_playwright, expect

sock, db = sys.argv[1], sys.argv[2]
root = pathlib.Path(__file__).resolve().parents[2]
shots = pathlib.Path(os.environ['UI_SHOT_DIR']) if os.environ.get('UI_SHOT_DIR') else None
if shots: shots.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', str(root / 'ui/tests/ui-live-server.mjs'), sock, db], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=root)
OUT, LANGS = {}, ('BN', 'ENG_BNG', 'EN')
WORDS = {
    'EN': {'budget': 'Budget', 'mark': 'PROVISIONAL', 'screen': 'Budgets and credit', 'free': 'Still free', 'aside': 'Money set aside', 'credit': 'Credit limits',
           'asks': 'Approval requests', 'spend': 'Using set-aside money needs a checked record', 'held': 'Not open yet', 'approve': 'Approve',
           'ledger': 'Recording into the accounts is not switched on yet.'},
    'BN': {'budget': 'বাজেট', 'mark': 'অস্থায়ী', 'screen': 'বাজেট ও ক্রেডিট', 'free': 'এখনো খালি', 'aside': 'আলাদা রাখা টাকা', 'credit': 'ক্রেডিট লিমিট',
           'asks': 'অ্যাপ্রুভালের অনুরোধ', 'spend': 'আলাদা রাখা টাকা ব্যবহার করতে', 'held': 'এখনো চালু হয়নি', 'approve': 'অ্যাপ্রুভ করুন',
           'ledger': 'হিসাবের খাতায় তোলা এখনো চালু হয়নি।'},
    'ENG_BNG': {'budget': 'Budget · বাজেট', 'mark': 'PROVISIONAL · অস্থায়ী', 'screen': 'Budget ও Credit', 'free': 'এখনো খালি', 'aside': 'আলাদা রাখা টাকা (Commitment)',
                'credit': 'Credit Limit · ক্রেডিট লিমিট', 'asks': 'Approval Request', 'spend': 'আলাদা রাখা টাকা Use করতে', 'held': 'এখনো চালু হয়নি',
                'approve': 'Approve করুন', 'ledger': 'হিসাবের খাতায় Post করা এখনো চালু হয়নি।'},
}


def test(name, fn):
    obs = {}
    try:
        fn(obs); OUT[name] = {'status': 'PASS', 'observed': obs}
    except Exception as e:  # noqa: BLE001 - the receipt records the failure
        OUT[name] = {'status': 'FAIL', 'observed': obs, 'failed': [f'{type(e).__name__}: {str(e)[:600]}']}


try:
    info = json.loads(server.stdout.readline())
    origin, users, b04 = info['origin'], info['users'], info['b04']
    assert b04, 'the live server found no B04 writers: run this suite only on a branch with b04/workspace merged'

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
                # UI-F21: a re-read after a step re-renders the screen; wait until it has settled, and take the picture once more if
                # the element was replaced while it was being taken
                expect(page.locator('#workspace [aria-live]', has_text='…')).to_have_count(0)
                for attempt in (1, 2):
                    try:
                        (target or page.locator('#workspace')).screenshot(path=str(shots / f'{name}.png')); break
                    except Exception:
                        if attempt == 2: raise
                        page.wait_for_timeout(300)

        def ub4_01(o):
            for lang in LANGS:
                w = WORDS[lang]
                page = open_page('treasurer', lang, scale=2)
                screen(page, 'b04_treasury')
                ws = page.locator('#workspace')
                expect(ws.locator('p.ws-provisional')).to_contain_text(w['mark'])
                budget = ws.locator('.ws-row', has_text='ops.purchasing').filter(has_text='2026-12-01').first
                expect(budget).to_contain_text(w['free'])
                expect(budget).to_contain_text('550')
                expect(budget).to_contain_text('800')
                expect(ws.locator('h4.ws-subhead', has_text=w['aside'])).to_have_count(1)
                expect(ws.locator('h4.ws-subhead', has_text=w['credit'])).to_have_count(1)
                expect(ws.locator('h4.ws-subhead', has_text=w['asks'])).to_have_count(1)
                expect(ws.locator('.ws-row', has_text='Synthetic Wholesale Ltd')).to_contain_text('1500')
                expect(ws.locator('.ws-row', has_text='ops.repairs · v1')).to_contain_text('250')
                spend = ws.locator('details.ws-action[data-op=b04_consume_commitment]')
                expect(spend.locator('summary')).to_contain_text(w['held'])
                expect(spend).to_contain_text(w['spend'])
                o[lang] = budget.inner_text()
                shot(page, f'{lang}-40-budgets')
                page.close()
        test('UB4-01', ub4_01)

        def ub4_02(o):
            for lang in LANGS:
                page = open_page('rev1', lang, scale=2)
                screen(page, 'reviews')
                row = page.locator('#workspace .ws-row', has_text=WORDS[lang]['budget'] + ' · 400 XTS')
                expect(row).to_have_count(1)
                expect(row.locator('details.ws-action[data-op=review_approve] summary')).to_contain_text(WORDS[lang]['approve'])
                expect(row.locator('details.ws-action[data-op=review_reject]')).to_have_count(1)
                o[lang] = row.inner_text()
                shot(page, f'{lang}-41-reviews')
                page.close()
            own = open_page('treasurer')   # the requester holds no ReviewAction here: told so, and shown nothing to decide
            screen(own, 'reviews')
            expect(own.locator('#workspace .ws-bad[role=alert]')).to_have_count(1)
            expect(own.locator('#workspace .ws-row', has_text='400 XTS')).to_have_count(0)
            own.close()
            page = open_page('rev1', 'EN', scale=2)
            screen(page, 'reviews')
            card = page.locator('#workspace .ws-row', has_text='Budget · 400 XTS').locator('details.ws-action[data-op=review_approve]')
            card.locator('summary').click()
            card.locator('textarea[id$="-reason"], input[id$="-reason"]').first.fill('Checked the plan: agreed')
            card.locator('button[type=submit]').click()
            # the request leaves this reviewer's list once the screen reads again; the receipt stays in view (UI-F15)
            expect(page.locator('#workspace .ws-row:not(.ws-done)', has_text='Budget · 400 XTS')).to_have_count(0)
            result = page.locator('#workspace .ws-row.ws-done', has_text='Approve')
            expect(result).to_have_count(1)
            expect(result).to_contain_text('Done')
            expect(result).to_contain_text('Waiting')
            o['receipt'] = result.inner_text()
            shot(page, 'EN-42-review-done', result)
            page.close()
        test('UB4-02', ub4_02)

        def ub4_03(o):
            page = open_page('treasurer', 'EN', scale=2)
            screen(page, 'b04_treasury')
            ws = page.locator('#workspace')
            row = ws.locator('.ws-row', has_text='Budget · 900 XTS')
            card = row.locator('details.ws-action[data-op=publish_budget]')
            card.locator('summary').click()
            card.locator('select[id$="-entity_id"]').select_option(label='Synthetic Trading Ltd · XTS')
            card.locator('select[id$="-period_id"]').select_option(label='2027-01-01 – 2027-01-31')
            card.locator('input[id$="-purpose_key"]').fill('ops.other')
            card.locator('button[type=submit]').click()
            bad = card.locator('.ws-result.ws-bad')
            expect(bad).to_contain_text('does not match exactly these values')
            o['refused'] = bad.inner_text()
            shot(page, 'EN-43-approval-refused', row)
            card.locator('input[id$="-purpose_key"]').fill('ops.purchasing')
            card.locator('button[type=submit]').click()
            done = ws.locator('.ws-result[data-form*="publish_budget"]').first
            expect(done).to_contain_text('Done')
            o['done'] = done.inner_text()
            shot(page, 'EN-44-budget-set', done)
            page.reload()
            expect(page.locator('#workspace')).to_be_visible()
            screen(page, 'b04_treasury')
            ws = page.locator('#workspace')
            expect(ws.locator('.ws-row', has_text='ops.purchasing').filter(has_text='2027-01-01')).to_contain_text('900')
            expect(ws.locator('.ws-row', has_text='Budget · 900 XTS').locator('details.ws-action[data-op=publish_budget]')).to_have_count(0)
            page.close()
        test('UB4-03', ub4_03)

        def ub4_04(o):
            for lang in LANGS:
                page = open_page('treasurer', lang, scale=2)
                screen(page, 'b04_ledger')
                ws = page.locator('#workspace')
                expect(ws.locator('p.ws-provisional')).to_contain_text(WORDS[lang]['mark'])
                for op in ('b04_post_journal', 'b04_reverse_journal', 'b04_register_chart_definition', 'b04_publish_fx_rate'):  # UI-B04-S1: the chart is set through its approval now
                    expect(ws.locator(f'details.ws-action[data-op={op}] summary')).to_contain_text(WORDS[lang]['held'])
                expect(ws.locator('details.ws-action[data-op=b04_post_journal]')).to_contain_text(WORDS[lang]['ledger'])
                assert ws.locator('details.ws-action button[type=submit]:enabled').count() == 0, 'nothing can be sent'
                o[lang] = ws.locator('p.ws-provisional').inner_text()
                shot(page, f'{lang}-45-ledger-held')
                page.close()
        test('UB4-04', ub4_04)

        def ub4_05(o):
            for lang in LANGS:
                for width in (320, 360, 390):
                    for who, sid in (('treasurer', 'b04_treasury'), ('rev2', 'reviews'), ('treasurer', 'b04_ledger')):
                        page = open_page(who, lang, width=width)
                        screen(page, sid)
                        page.evaluate("document.querySelectorAll('#workspace details').forEach(d=>d.open=true)")
                        over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                        o[f'{lang}-{width}-{sid}'] = over
                        assert over <= 0, f'{lang} {width} {sid}: {over}px sideways'
                        page.close()
        test('UB4-05', ub4_05)
        browser.close()
finally:
    try: server.stdin.close(); server.wait(timeout=20)
    except Exception: server.kill()

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b04_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
sys.exit(1 if failed else 0)
