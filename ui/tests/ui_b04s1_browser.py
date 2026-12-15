"""UI slice UI-B04-S1 in a real browser (PROVISIONAL: the S1 writers are on b04/workspace, merged only into a local test branch). The Books
screen against the REAL app, route, adapter, UI-13 read, the native S1 writers DefineFiscalPeriod / PublishChartOfAccounts (067) and the
merged 052 request and review writers over a throwaway PostgreSQL database (ui/tests/ui-live-server.mjs: the synthetic accountant asked
for, had approved and opened a February period; a chart approval is approved and not used yet; a March period waits for the reviewers;
the chart itself is FIXTURE setup, lib-ui-chart.mjs). SYNTHETIC data only.
  UB1-06 the screen in all three languages: PROVISIONAL; the open February period; the chart approval with "use this approval"; the March
         request waiting; the company with its next change number and "ask approval to use a list"; the registered list with its 4
         accounts; "add a new list of accounts" and the journal steps disabled with their plain reasons. A member without either S1 action
         is told once.
  UB1-07 through the screen: use the chart approval (nothing to type; the receipt; the 4 accounts and the list in use appear; the company's
         next change number is 1); ask approval for an April period (the receipt names the request, waiting for reviewers); a reviewer sees
         it on the Reviews screen as "Accounting period".
  UB1-08 fresh reads of that plan preserve its approved calendar day across time zones. No sideways scrolling at
         320, 360, 390, 411, 768 and 1280 px in all three languages, every card open.
Usage: python3 ui/tests/ui_b04s1_browser.py <unix-socket-dir> <database>"""
import json, os, subprocess, sys, pathlib
from playwright.sync_api import sync_playwright, expect

sock, db = sys.argv[1], sys.argv[2]
root = pathlib.Path(__file__).resolve().parents[2]
shots = pathlib.Path(os.environ['UI_SHOT_DIR']) if os.environ.get('UI_SHOT_DIR') else None
if shots: shots.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', str(root / 'ui/tests/ui-live-server.mjs'), sock, db], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=root)
OUT, LANGS = {}, ('BN', 'ENG_BNG', 'EN')
bundle = json.loads((root / 'web/workspace-locales.json').read_text(encoding='utf-8'))
CAT = bundle['messages']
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

        def open_page(who, lang='EN', width=390, scale=1, *, zone=None):
            page = browser.new_page(viewport={'width': width, 'height': 860}, device_scale_factor=scale, locale='en-US', timezone_id=zone)
            page.set_default_timeout(10000)
            page.add_init_script(f"try{{localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session_for(users[who]))});"
                                 f"localStorage.setItem('core10.language', {json.dumps(lang)})}}catch(e){{}}")
            page.posts = []
            page.on('request', lambda r: page.posts.append(r.url.split('/api/v1/workspace/')[1]) if r.method == 'POST' and '/api/v1/workspace/' in r.url else None)
            page.goto(origin)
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

        def displayed(card, field, lang):
            label = W('ws.field.' + field, lang)
            return card.locator(f'dt:text-is("{label}") + dd').inner_text()

        def ub1_06(o):
            for lang in LANGS:
                page = open_page('accountant', lang, scale=2)
                screen(page, 'b04_ledger')
                ws = page.locator('#workspace')
                expect(ws.locator('h3')).to_have_text(W('ws.screen.b04_ledger', lang))
                expect(ws.locator('p.ws-provisional')).to_be_visible()
                expect(row(page, 'Synthetic Trading Ltd · 2027-02-01 – 2027-02-28')).to_contain_text(W('ws.value.OPEN', lang))
                chart = row(page, W('ws.moneyStep.PublishChartOfAccounts', lang) + ' · r0')
                expect(chart.locator('details.ws-action[data-op=b04_publish_chart_of_accounts] summary')).to_contain_text(W('ws.op.b04_publish_chart_of_accounts', lang))
                expect(row(page, W('ws.moneyStep.DefineFiscalPeriod', lang) + ' · 2027-03-01')).to_contain_text(W('ws.value.SUBMITTED', lang))
                expect(row(page, 'synthetic-shop-chart/1').filter(has_not=page.locator('details.ws-action'))).to_contain_text('4')  # the list itself, not a pick list
                company = row(page, 'Synthetic Trading Ltd').filter(has=page.locator('details.ws-action[data-op=b04_request_chart_approval]'))
                expect(company).to_have_count(1)
                option = company.locator('select[id$="-account_definition_ref"] option', has_text='synthetic-shop-chart/1')
                expect(option).to_have_text('synthetic-shop-chart/1 · 4')
                held = ws.locator('details.ws-action[data-op=b04_register_chart_definition]')
                expect(held).to_contain_text(W('ws.hold.EVIDENCE_PRODUCER_HELD', lang))
                for op in ('b04_register_chart_definition', 'b04_post_journal'):
                    assert ws.locator(f'details.ws-action[data-op={op}] button[type=submit]:enabled').count() == 0, op + ': nothing can be sent'
                o[lang] = ws.inner_text()[:500]
                shot(page, f'{lang}-62-books')
                page.close()
            other = open_page('viewer')
            screen(other, 'b04_ledger')
            expect(other.locator('#workspace .ws-bad[role=alert]')).to_have_count(1)
            o['viewer'] = other.locator('#workspace .ws-bad[role=alert]').inner_text()
            other.close()
        test('UB1-06', ub1_06)

        def ub1_07(o):
            page = open_page('accountant', 'EN', scale=2)
            screen(page, 'b04_ledger')
            card = row(page, 'List of accounts · r0').locator('details.ws-action[data-op=b04_publish_chart_of_accounts]')
            card.locator('summary').click()
            assert card.locator('input, select, textarea').count() == 0, 'nothing to type: every value is the approved one'
            with page.expect_response('**/workspace/b04_publish_chart_of_accounts') as command, page.expect_response('**/workspace/b04_books') as refresh:
                card.locator('button[type=submit]').click()
            assert command.value.status == refresh.value.status == 200
            sent = command.value.request.post_data_json['input']
            result = command.value.json()
            assert result['status'] == 'COMMITTED'
            plan, = (r for r in refresh.value.json()['rows'] if r['kind'] == 'PLAN')
            assert plan['id'] == result['receipt']['account_plan_id']
            assert plan['definition_id'] == sent['account_definition_ref'] == info['b04books']['chart']
            assert plan['entity_id'] == sent['entity_id'] and plan['review_id'] == sent['review_id']
            assert plan['state'] == 'PUBLISHED' and plan['effective_from'] == sent['effective_from'] == '2027-01-01'
            o['plan_id'] = plan['id']
            # the approval is used now: its row keeps the receipt after the step (the use button is gone)
            done = page.locator('#workspace .ws-result[data-form^="b04_publish_chart_of_accounts:"]')
            expect(done).to_contain_text('Done')
            for key in ('account_plan_id', 'command_receipt_id'):
                assert displayed(done, key, 'EN') == result['receipt'][key][:8]
            assert displayed(done, 'audit_seq', 'EN') == str(result['receipt']['audit_seq'])
            o['receipt'] = result['receipt']
            o['published'] = done.inner_text()
            ws = page.locator('#workspace')
            for code in ('1000', '1100', '2000', '4000'):
                expect(ws.locator('.ws-row', has_text='Synthetic Trading Ltd · ' + code)).to_have_count(1)
            expect(ws.locator('.ws-row', has_text='synthetic-shop-chart/1 · r0')).to_have_count(1)
            shot(page, 'EN-63-chart-set')
            ask = page.locator('details.ws-action[data-op=b04_request_period_approval]')
            ask.locator('summary').click()
            ask.locator('select[id$="-entity_id"]').select_option(label='Synthetic Trading Ltd')
            ask.locator('input[id$="-starts_on"]').fill('2027-04-01')
            ask.locator('input[id$="-ends_on"]').fill('2027-04-30')
            ask.locator('input[id$="-reason"], textarea[id$="-reason"]').first.fill('April books')
            ask.locator('input[id$="-valid_until"]').fill(page.evaluate("new Date(Date.now()+2*864e5).toISOString().slice(0,16)"))
            ask.locator('button[type=submit]').click()
            expect(ask.locator('.ws-result')).to_contain_text('Done')
            expect(ask.locator('.ws-result')).to_contain_text('Waiting for reviewers')
            o['asked'] = ask.locator('.ws-result').inner_text()
            expect(row(page, 'Accounting period · 2027-04-01')).to_contain_text('Waiting for reviewers')
            assert page.posts.count('b04_publish_chart_of_accounts') == 1
            page.close()
            rev = open_page('rev1', 'EN', scale=2)
            screen(rev, 'reviews')
            expect(rev.locator('#workspace .ws-row', has_text='Accounting period')).to_have_count(2)
            o['review_queue'] = rev.locator('#workspace .ws-row', has_text='Accounting period').first.inner_text()
            shot(rev, 'EN-64-period-review')
            rev.close()
        test('UB1-07', ub1_07)

        def ub1_08(o):
            for lang in LANGS:
                profile = next(p for p in bundle['profiles'] if p['id'] == lang)
                for width, zone in [(390, 'America/New_York'), (1280, 'Asia/Dhaka'), (320, 'UTC'),
                                    (360, 'Pacific/Honolulu'), (411, 'Pacific/Kiritimati'), (768, 'Asia/Kathmandu')]:
                    page = open_page('accountant', lang, width=width, zone=zone)
                    with page.expect_response('**/workspace/b04_books') as read:
                        screen(page, 'b04_ledger')
                    assert read.value.status == 200
                    plan, = (r for r in read.value.json()['rows'] if r['kind'] == 'PLAN')
                    assert plan['id'] == OUT['UB1-07']['observed']['plan_id'] and plan['state'] == 'PUBLISHED'
                    assert plan['effective_from'] == '2027-01-01'
                    published = row(page, 'synthetic-shop-chart/1 · r0')
                    expect(published).to_have_count(1)
                    day = displayed(published, 'effective_from', lang)
                    created = displayed(published, 'created_at', lang)
                    o[f'{lang}-{zone}'] = dict(day=day, created=created)
                    assert day == plan['effective_from'], (lang, zone, day, plan['effective_from'])
                    assert created == page.evaluate("""([v, p]) => new Intl.DateTimeFormat(p.formatter,
                        {dateStyle: 'medium', timeStyle: 'short', numberingSystem: p.numbering}).format(new Date(v))""",
                                                    [plan['created_at'], profile])
                    assert 'b04_publish_chart_of_accounts' not in page.posts
                    if width in (390, 1280):
                        shot(page, f'{lang}-Q08-books-{width}')
                    page.evaluate("document.querySelectorAll('#workspace details').forEach(d=>d.open=true)")
                    small = page.locator('#workspace').evaluate("""root => [...root.querySelectorAll('button,select,summary,a,textarea,input')]
                        .map(e => e.matches('[type=radio],[type=checkbox]') ? e.closest('label') ?? e : e)
                        .filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 43.5)
                        .map(e => e.id || e.tagName)""")
                    assert not small, (lang, width, small)
                    over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                    o[f'{lang}-{width}'] = over
                    assert over <= 0, f'{lang} {width}: {over}px sideways'
                    page.close()
        test('UB1-08', ub1_08)
        browser.close()
finally:
    try: server.stdin.close(); server.wait(timeout=20)
    except Exception: server.kill()

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b04s1_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
sys.exit(1 if failed else 0)
