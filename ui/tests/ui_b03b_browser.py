"""UI slice B03-B in a real browser (ui/workspace; LOCAL CANDIDATE). Chromium drives the shipped shell + workspace screens against the REAL
app, route, adapter and api.* writers over a throwaway PostgreSQL database (ui/tests/ui-live-server.mjs). SYNTHETIC data only.
  UE-04 paper forms in all three languages: the form with its fields in plain words (the private field marked), the entries made from it with
        their facts and result; set-up of a new form, photo or scan, and offline entry shown disabled with the plain reason.
  UE-05 enter a paper form through the screen: the private field is shown disabled with its reason and is never sent; too many decimal
        places is refused by the server in plain words; the corrected entry shows its receipt and joins the list; a language switch sends
        nothing.
  UE-06 duplicate review in all three languages: the open case with both entries and what they share, the decided case with its reason;
        "two different events" shown disabled with the plain reason; one command resolves the case and its receipt survives refresh; a capture-only
        member sees the cases but is offered no decision.
  UE-07 opening import in all three languages: nothing imported, said plainly; bringing in, posting and matching old numbers shown disabled
        with the plain reason.
  UE-08 phone layout: no sideways scrolling at 320, 360 and 390 px in all three languages on the three screens, every card open.
Usage: python3 ui/tests/ui_b03b_browser.py <unix-socket-dir> <database>"""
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

        def ue04(o):
            for lang, lot, qty, private, dup, held in (('EN', 'Lot number', 'Quantity', 'Private field', 'may be a duplicate', 'Not open yet'),
                                                       ('BN', 'লট নম্বর', 'পরিমাণ', 'ব্যক্তিগত ঘর', 'ডুপ্লিকেট হতে পারে', 'এখনো চালু হয়নি'),
                                                       ('ENG_BNG', 'Lot Number', 'Quantity', 'Private Field', 'Duplicate হতে পারে', 'এখনো চালু হয়নি')):
                page = open_page('owner', lang, scale=2)
                screen(page, 'forms')
                ws = page.locator('#workspace')
                form = ws.locator('.ws-row', has_text='synthetic-goods-received-v1 · r1').first
                expect(form).to_contain_text(lot)
                expect(form).to_contain_text(qty)
                expect(form).to_contain_text(private)
                expect(form.locator('details.ws-action[data-op=capture_occurrence]')).to_have_count(1)
                entry = ws.locator('.ws-row', has_text='paper-0001')
                expect(entry).to_contain_text(f'{lot}: LOT-A')
                expect(entry).to_contain_text(f'{qty}: 25.5')
                expect(ws.locator('.ws-row', has_text='online-0007')).to_contain_text(dup)
                for op in ('publish_form_version', 'capture_with_evidence', 'offline_replay'):
                    expect(ws.locator(f'details.ws-action[data-op={op}] summary')).to_contain_text(held)
                assert 'note' not in entry.inner_text().lower(), 'no private fact shown'
                assert 'true' not in entry.inner_text(), 'a yes/no fact is shown in words'
                o[lang] = form.inner_text()
                shot(page, f'{lang}-20-forms')
                page.close()
        test('UE-04', ue04)

        def ue05(o):
            import time
            while datetime.now().replace(second=0, microsecond=0).timestamp() * 1000 < info['form_from']:
                time.sleep(1)  # the entry time is typed to the minute; the synthetic form starts when the server starts
            at = datetime.now().strftime('%Y-%m-%dT%H:%M')
            page = open_page('owner', 'EN', scale=2)
            screen(page, 'forms')
            card = page.locator('#workspace .ws-row', has_text='synthetic-goods-received-v1 · r1').locator('details.ws-action[data-op=capture_occurrence]')
            card.locator('summary').click()
            note = card.locator('input[id$="-fact:note"]')
            expect(note).to_be_disabled()
            expect(card).to_contain_text('cannot be entered until a privacy rule is decided')
            card.locator('input[id$="-origin_id"]').fill('paper-0009')
            card.locator('input[id$="-occurred_at"]').fill(at)
            card.locator('input[id$="-fact:lot"]').fill('LOT-C')
            card.locator('input[id$="-fact:qty"]').fill('3.1255')
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-bad .ws-hold')).to_contain_text('too many decimal places')
            o['refused'] = card.locator('.ws-result').inner_text()
            shot(page, 'EN-21-capture-refused')
            before = list(page.posts)
            page.select_option('#language', 'BN')
            assert [p for p in page.posts[len(before):] if p == 'capture_occurrence'] == [], 'language switch sent no command'
            card = page.locator('#workspace .ws-row', has_text='synthetic-goods-received-v1 · r1').locator('details.ws-action[data-op=capture_occurrence]')
            card.locator('input[id$="-fact:qty"]').fill('3.125')
            card.locator('fieldset', has_text='হ্যাঁ').locator('input[type=radio]').first.check()
            card.locator('button[type=submit]').click()
            expect(card.locator('.ws-result.ws-good')).to_contain_text('হয়ে গেছে')
            o['receipt'] = card.locator('.ws-result.ws-good').inner_text()
            assert page.posts.count('capture_occurrence') == 2, 'one refused and one stored command'
            shot(page, 'BN-21-capture-receipt')
            entry = page.locator('#workspace .ws-row', has_text='paper-0009')
            expect(entry).to_contain_text('LOT-C')
            expect(entry).to_contain_text('3.125')
            page.close()
        test('UE-05', ue05)

        def ue06(o):
            for lang, lot, one, held in (('EN', 'Lot number', 'One event', 'Not open yet'), ('BN', 'লট নম্বর', 'একটি ঘটনা', 'এখনো চালু হয়নি'),
                                         ('ENG_BNG', 'Lot Number', 'একটি ঘটনা', 'এখনো চালু হয়নি')):
                page = open_page('owner', lang, scale=2)
                screen(page, 'duplicates')
                ws = page.locator('#workspace')
                open_case = ws.locator('.ws-row', has_text='online-0007')
                expect(open_case).to_contain_text('paper-0001')
                expect(open_case).to_contain_text(f'{lot}: LOT-A')
                expect(open_case.locator('details.ws-action[data-op=resolve_duplicate]')).to_have_count(1)
                done = ws.locator('.ws-row', has_text='paper-0003')
                expect(done).to_contain_text('the same delivery note was entered twice')
                expect(done).to_contain_text(one)
                expect(done.locator('details.ws-action')).to_have_count(0)
                expect(ws.locator('details.ws-action[data-op=resolve_duplicate_distinct] summary')).to_contain_text(held)
                o[lang] = open_case.inner_text()
                shot(page, f'{lang}-22-duplicates')
                page.close()
            page = open_page('staff', 'EN', scale=2)
            screen(page, 'duplicates')
            expect(page.locator('#workspace .ws-row', has_text='online-0007')).to_have_count(1)
            expect(page.locator('#workspace details.ws-action[data-op=resolve_duplicate]')).to_have_count(0)
            page.close()
            page = open_page('owner', 'EN', scale=2)
            screen(page, 'duplicates')
            row = page.locator('#workspace article.ws-row', has_text='online-0007').filter(has_text='paper-0001')
            expect(row).to_have_attribute('data-state', 'OPEN')
            card = row.locator('details.ws-action[data-op=resolve_duplicate]')
            reason = 'Demo: the phone entry repeats paper 0001'
            card.locator('summary').click()
            card.locator('input[id$="-reason"]').fill(reason)
            card.locator('input[id$="-confirm"]').check()   # MC04 §7: a step that cannot be undone needs the tick
            with page.expect_response('**/workspace/resolve_duplicate') as command, page.expect_response('**/workspace/duplicates') as refresh:
                card.locator('button[type=submit]').click()
            assert command.value.status == refresh.value.status == 200
            result = command.value.json()
            assert result['status'] == 'COMMITTED', result
            native = result['receipt']
            case_id = native['dedup_case_id']
            assert command.value.request.post_data_json['input'] == dict(dedup_case_id=case_id, decision='SAME_OCCURRENCE', reason=reason)
            case, = (r for r in refresh.value.json()['rows'] if r['id'] == case_id)
            assert {case['first_origin'], case['second_origin']} == {'paper-0001', 'online-0007'}
            assert native['occurrence_ids'] == [case['first_occurrence_id'], case['second_occurrence_id']]
            assert native['state'] == case['state'] == 'RESOLVED'
            assert native['version'] == '2'  # 063 permits only OPEN v1 -> RESOLVED v2
            assert native['decision'] == case['decision'] == 'SAME_OCCURRENCE'
            assert case['reason'] == reason and case['can_resolve'] is False
            o['native'] = result

            # The refreshed row keeps the receipt after the OPEN-only action disappears.
            expect(row).to_have_attribute('data-state', 'RESOLVED')
            expect(card).to_have_count(0)
            expect(row.locator(':scope > dl dd')).to_contain_text(['Decided', 'One event', reason])
            receipt = row.locator('.ws-result.ws-good')
            expect(receipt).to_be_visible()
            expect(receipt).to_have_attribute('data-form', f'resolve_duplicate:{case_id}')
            expect(receipt).to_contain_text('Done')
            expect(receipt.locator('dt:text-is("Duplicate case") + dd')).to_have_text(case_id[:8])
            expect(receipt.locator('dt:text-is("Version") + dd')).to_have_text(native['version'])
            expect(receipt.locator('dt:text-is("Receipt number") + dd')).to_have_text(native['receipt_id'][:8])
            expect(receipt.locator('dt:text-is("Audit number") + dd')).to_have_text(native['audit_seq'])
            o['receipt'] = receipt.inner_text()
            shot(page, 'EN-23-duplicate-resolved')
            screen(page, 'overview')
            screen(page, 'duplicates')
            expect(row).to_have_attribute('data-state', 'RESOLVED')
            expect(receipt).to_have_text(o['receipt'], use_inner_text=True)
            o['commands'] = page.posts.count('resolve_duplicate')
            assert o['commands'] == 1, 'one command including the return visit'
            page.close()
        test('UE-06', ue06)

        def ue07(o):
            for lang, nothing, held in (('EN', 'Nothing here yet', 'Not open yet'), ('BN', 'এখানে এখনো কিছু নেই', 'এখনো চালু হয়নি'),
                                        ('ENG_BNG', 'এখানে এখনো কিছু নেই', 'এখনো চালু হয়নি')):
                page = open_page('staff', lang, scale=2)
                screen(page, 'openings')
                ws = page.locator('#workspace')
                expect(ws.locator('.ws-list .ws-empty')).to_have_count(1)
                o[lang + '-empty'] = ws.locator('.ws-list .ws-empty').inner_text()
                for op in ('stage_opening', 'register_identity_crosswalk'):
                    expect(ws.locator(f'details.ws-action[data-op={op}] summary')).to_contain_text(held)
                # ApproveOpening is open (C-22, 122): this member holds no such action, so it is not his, and it is no longer called held
                approve = ws.locator('details.ws-action[data-op=approve_opening] summary')
                expect(approve).to_have_count(1)
                expect(approve).not_to_contain_text(held)
                o[lang + '-approve'] = approve.inner_text()
                card = ws.locator('details.ws-action[data-op=stage_opening]')
                card.locator('summary').click()
                expect(card.locator('button')).to_be_disabled()
                shot(page, f'{lang}-24-openings')
                page.close()
        test('UE-07', ue07)

        def ue08(o):
            for width in (320, 360, 390):
                for lang in LANGS:
                    page = open_page('owner', lang, width)
                    for sid in ('forms', 'duplicates', 'openings'):
                        screen(page, sid)
                        page.locator('#workspace details').evaluate_all('els => els.forEach(e => e.open = true)')
                        over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                        o[f'{width}-{lang}-{sid}'] = over
                        assert over <= 0, f'sideways scroll {over}px at {width} {lang} {sid}'
                    page.close()
        test('UE-08', ue08)
        browser.close()
finally:
    server.stdin.close()
    server.wait(timeout=20)

failed = [k for k, v in OUT.items() if v['status'] != 'PASS']
print(json.dumps({'ui_b03b_browser': 'fail' if failed else 'pass', 'failed': failed, 'tests': OUT}, ensure_ascii=False, indent=1))
raise SystemExit(1 if failed else 0)
