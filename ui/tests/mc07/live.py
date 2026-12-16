"""MC07 on the real UI server and PostgreSQL. Fault only the named reads, never fabricate a successful command."""
from pathlib import Path
import json
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ui_goal_browser import run, screen, settled, shot, LANGS, expect

CAT = json.loads((Path(__file__).resolve().parents[3] / 'web/workspace-locales.json').read_text())['messages']
KEYS = [
    ('items', 'register_item', 'item_name', 'item_kind'),
    ('units', 'publish_conversion', 'numerator', 'from_uom_id'),
    ('barcodes', 'register_barcode', 'code', 'item_id'),
    ('parties', 'register_party', 'party_name', 'role_key'),
]


def action(root, op):
    card = root.locator(f'details[data-op="{op}"]')
    expect(card).to_have_count(1)
    card.evaluate('c => c.open = true')
    return card


def field(card, suffix):
    return card.locator(f'[id$="-{suffix}"]')


def linked(card, target):
    expect(target).to_be_focused()
    expect(target).to_have_attribute('aria-invalid', 'true')
    alert = card.locator('[role=alert]')
    expect(alert).to_be_visible()
    assert target.get_attribute('aria-describedby') == alert.get_attribute('id') != ''


def keyboard(open_page, info, obs):
    for lang in LANGS:
        p = open_page('owner', lang, 768, timezone_id='America/New_York')
        for sid, op, initial, first in KEYS:
            p.select_option('#language', lang)
            screen(p, sid)
            card = action(p, op)
            start = field(card, initial)
            start.fill('1000')
            submit = card.locator('button[type=submit]')
            for _ in range(18):
                p.keyboard.press('Tab')
                if submit.evaluate('b=>b===document.activeElement'):
                    break
            expect(submit).to_be_focused()
            p.keyboard.press('Enter')
            target = field(card, first)
            linked(card, target)
            new = 'BN' if lang == 'EN' else 'EN'
            for current in (lang, new):
                if current == new:
                    p.select_option('#language', new)
                expect(card.locator('[role=alert]')).to_contain_text(CAT['ws.field.' + first][current])
                expect(start).to_have_value('1000')
                assert target.get_attribute('aria-describedby') == card.locator('[role=alert]').get_attribute('id')
            if sid == 'units':
                target.select_option(info['units']['box'])
            elif sid == 'barcodes':
                target.select_option(info['items']['rice'])
            else:
                target.fill('GOODS' if sid == 'items' else 'customer')
            expect(card.locator('[aria-invalid], [aria-describedby], [role=alert]')).to_have_count(0)
            if sid != 'parties':
                submit.click()
                linked(card, field(card, {'items':'base_uom_id', 'units':'to_uom_id', 'barcodes':'scheme'}[sid]))
            else:
                field(card, 'valid_to').fill('2027-03-14T02:15')
                submit.click()
                linked(card, field(card, 'valid_to'))
            if sid == 'units':
                field(card, 'to_uom_id').select_option(info['units']['kg'])
                field(card, 'denominator').fill('1')
                field(card, 'rounding').fill('HALF_EVEN')
                submit.click()
                radios = card.locator('input[type=radio]')
                linked(card, radios.first)
                radios.last.check()
                submit.click()
                linked(card, field(card, 'effective_from'))
                field(card, 'effective_from').fill('2027-11-07T01:30')
                submit.click()
                linked(card, field(card, 'effective_from'))
            assert op not in p.posts, (lang, op)
            obs[lang+'-'+op] = 'linked, retained, relabeled, advanced, no command'
        # The list itself answers successfully but contains no units in this fault case.
        p.route('**/workspace/items', lambda route: route.fulfill(status=200, json={'rows':[]}), times=1)
        screen(p, 'items')
        card = action(p, 'register_item')
        select = field(card, 'base_uom_id')
        expect(select.locator('option')).to_have_count(1)
        card.locator('button[type=submit]').click()
        linked(card, select)
        assert 'register_item' not in p.posts
        screen(p, 'parties')
        card = action(p, 'register_party')
        field(card, 'party_name').fill('Synthetic keyboard ' + lang)
        field(card, 'valid_to').fill('')
        button = card.locator('button[type=submit]')
        p.context.set_offline(True)
        expect(button).to_be_disabled()
        p.context.set_offline(False)
        expect(button).to_be_enabled()
        with p.expect_response('**/workspace/register_party') as command:
            button.press('Enter')
        assert command.value.json()['status'] == 'COMMITTED'
        expect(card.locator('.ws-good')).to_be_visible()
        assert p.posts.count('register_party') == 1
        obs[lang+'-valid'] = 'empty list blocked, offline blocked, one committed party'
        p.close()


def mobile(open_page, info, obs):
    for lang in LANGS:
        p = open_page('owner', lang, 320, mobile=True)
        assert p.evaluate('navigator.maxTouchPoints > 0 && innerWidth === 320')
        with p.expect_response('**/workspace/barcodes') as catalog:
            screen(p, 'barcodes')
        card = action(p, 'register_barcode')
        item = info['items']['rice']
        row, = (r for r in catalog.value.json()['rows'] if r['id'] == item)
        field(card, 'item_id').select_option(item)
        description = card.locator('.ws-item-selection')
        for key in ('code', 'item_kind', 'label'):
            expect(description).to_contain_text(row[key])
        assert description.evaluate('e=>e.scrollWidth<=e.clientWidth')
        shot(p, lang+'-MC07-C18-320')
        # Limit a real read to a page without the selected unit. Do not change the stored unit.
        screen(p, 'items')
        card = action(p, 'register_item')
        chosen = info['units']['pc']
        field(card, 'base_uom_id').select_option(chosen)
        # Text equal to the scheduled-start sentinel must survive reselection literally.
        field(card, 'item_name').fill('@now')
        field(card, 'item_kind').fill('GOODS')
        screen(p, 'units')
        def omit_unit(route):
            original = route.fetch()
            assert original.status == 200
            body = original.json()
            body['rows'] = [r for r in body['rows'] if r['id'] != chosen]
            route.fulfill(response=original, json=body)
        p.route('**/workspace/items', omit_unit, times=1)
        screen(p, 'items')
        card = action(p, 'register_item')
        card.locator('button[type=submit]').tap()
        select = field(card, 'base_uom_id')
        linked(card, select)
        expect(select.locator('option:checked:disabled')).to_contain_text(chosen)
        expect(select).to_have_value('')
        expect(select.locator(f'option[value="{chosen}"]')).to_have_count(0)
        expect(card.locator('[role=alert]')).to_contain_text(CAT['ws.reselect'][lang])
        expect(field(card, 'item_name')).to_have_value('@now')
        assert 'register_item' not in p.posts
        select.select_option(info['units']['kg'])
        with p.expect_response('**/workspace/register_item') as command, p.expect_response('**/workspace/items') as items:
            card.locator('button[type=submit]').tap()
        sent = command.value.request.post_data_json['input']
        assert sent['base_uom_id'] == info['units']['kg'] and sent['item_name'] == '@now'
        assert command.value.json()['status'] == 'COMMITTED'
        created = command.value.json()['receipt']['item_id']
        item, = (r for r in items.value.json()['rows'] if r['kind'] == 'ITEM' and r['id'] == created)
        assert item['label'] == '@now' and item['base_uom_id'] == sent['base_uom_id']
        expect(card.locator('.ws-good')).to_be_visible()
        assert p.posts.count('register_item') == 1
        obs[lang] = 'touch, item code/kind/name, missing unit blocked, replacement committed once, literal @now read back'
        p.close()


def recovery(open_page, info, obs):
    for op, read, actor, sid in [('resolve_duplicate','duplicates','owner','duplicates'),
                                 ('b04_publish_chart_of_accounts','b04_books','accountant','b04_ledger')]:
        p = open_page(actor, 'BN', 390, mobile=True)
        with p.expect_response('**/workspace/'+read) as first:
            screen(p, sid)
        assert first.value.status == 200
        previous = first.value.json()
        card = action(p, op)
        if op == 'resolve_duplicate':
            stale = open_page(actor, 'EN', 390)
            screen(stale, sid)
            other = action(stale, op)
            field(other, 'reason').fill('Earlier tab')
            other.locator('input[type=checkbox]').check()
            field(card, 'reason').fill('@now')
            card.locator('button[type=submit]').click()
            linked(card, card.locator('input[type=checkbox]'))
            card.locator('input[type=checkbox]').check()
        else:
            row = card.locator('xpath=ancestor::article')
            expect(row).to_contain_text('Synthetic Trading Ltd')
            expect(row).to_contain_text('synthetic-shop-chart/1')
        assert op not in p.posts
        # Fail the automatic refresh only. Chromium sends the original POST to the real server.
        def fail_read(route):
            if op == 'resolve_duplicate':
                route.fulfill(status=503, json={'code':'unavailable'})
            else:
                route.abort('timedout')
        p.route('**/workspace/'+read, fail_read, times=1)
        with p.expect_response('**/workspace/'+op) as response:
            card.locator('button[type=submit]').click()
        r = response.value
        assert r.status == 200 and r.json()['status'] == 'COMMITTED'
        native = r.json()['receipt']
        sent = r.request.post_data_json['input']
        if op == 'resolve_duplicate':
            assert native['dedup_case_id'] == sent['dedup_case_id']
            assert native['state'] == 'RESOLVED'
            identity = native['dedup_case_id']
        else:
            assert sent['entity_id'] == info['b04']['entity'] and sent['account_definition_ref'] == info['b04books']['chart']
            assert sent['effective_from'] == '2027-01-01'
            identity = native['account_plan_id']
        number = native['receipt_id' if op == 'resolve_duplicate' else 'command_receipt_id']
        result = p.locator(f'#workspace .ws-good[data-form^="{op}:"]')
        retry = p.locator('#workspace .ws-retry-read')
        expect(retry).to_be_visible()
        for lang in LANGS:
            p.select_option('#language', lang)
            expect(retry).to_have_text(CAT['ws.retryRead'][lang])
            expect(result).to_have_count(1)
            expect(result).to_be_visible()
            expect(result).to_contain_text(identity[:8])
            expect(result).to_contain_text(number[:8])
            expect(result).to_contain_text(str(native['audit_seq']))
            if op == 'resolve_duplicate':
                expect(result).to_have_attribute('data-form', op+':'+identity)
                expect(result.locator('xpath=ancestor::article')).to_contain_text(identity)
            expect(p.locator('#workspace [role=alert]')).to_have_text(CAT['ws.staleList'][lang])
            assert p.posts.count(op) == 1
            shot(p, f'{lang}-MC07-{op}-390')
        assert p.posts.count(read) == 2
        # A retry can return an older, successful page. Keep the native receipt
        # and do not let that page re-enable the same one-use command.
        p.route('**/workspace/'+read, lambda route: route.fulfill(json=previous), times=1)
        with p.expect_response('**/workspace/'+read) as older:
            retry.tap()
        assert older.value.status == 200
        settled(p)
        expect(card).to_have_count(0)
        expect(result).to_have_count(1)
        expect(result).to_contain_text(number[:8])
        old_row = result.locator('xpath=ancestor::article')
        expect(old_row).to_have_attribute('data-state', '')
        if op == 'b04_publish_chart_of_accounts':
            expect(old_row).to_contain_text('Synthetic Trading Ltd')
            expect(old_row).to_contain_text('synthetic-shop-chart/1')
        for lang in LANGS:
            p.select_option('#language', lang)
            expect(old_row.locator(':scope > dl dt', has_text=CAT['ws.field.state'][lang])).to_have_count(0)
            expect(retry).to_have_text(CAT['ws.retryRead'][lang])
            expect(p.locator('#workspace [role=alert]')).to_have_text(CAT['ws.staleRow'][lang])
            expect(card).to_have_count(0)
            shot(p, f'{lang}-MC07-{op}-old-page-390')
        assert p.posts.count(read) == 3 and p.posts.count(op) == 1
        with p.expect_response('**/workspace/'+read) as response:
            retry.tap()
        row, = (r for r in response.value.json()['rows'] if r['id'] == identity)
        assert row['state'] == ('RESOLVED' if op == 'resolve_duplicate' else 'PUBLISHED')
        if op == 'resolve_duplicate':
            assert sent['reason'] == row['reason'] == '@now'
            assert native['occurrence_ids'] == [row['first_occurrence_id'], row['second_occurrence_id']]
        settled(p)
        expect(result).to_have_count(1)
        expect(result).to_contain_text(identity[:8])
        expect(result).to_contain_text(number[:8])
        expect(retry).to_have_count(0)
        assert p.posts.count(read) == 4 and p.posts.count(op) == 1
        obs[op] = dict(receipt=native, state=row['state'], reads=4, commands=1, stale_action=False)
        p.close()
        if op == 'resolve_duplicate':
            # A second tab's stale view must retain a refusal for this very case.
            with stale.expect_response('**/workspace/'+op) as refused, stale.expect_response('**/workspace/'+read):
                other.locator('button[type=submit]').click()
            assert refused.value.status == 422 and refused.value.json()['reason'] == 'dedup_case_not_open'
            settled(stale)
            expect(other).to_have_count(0)
            expect(stale.locator('#workspace .ws-result.ws-bad')).to_contain_text(identity)
            expect(stale.locator('#workspace .ws-good')).to_have_count(0)
            assert stale.posts.count(op) == 1 and stale.posts.count(read) == 2
            obs['earlier_tab'] = 'dedup_case_not_open, same case, one refused command, one refresh'
            stale.close()


def pending(open_page, info, obs):
    p = open_page('accountant', 'EN', 390)
    screen(p, 'b04_ledger')
    op = 'b04_request_chart_approval'
    company = p.locator('#workspace article').filter(has=p.get_by_role('heading', name='Synthetic Trading Ltd', exact=True))
    card = action(company, op)
    field(card, 'account_definition_ref').select_option(info['b04books']['chart'])
    field(card, 'reason').fill('first')
    field(card, 'effective_from').fill('2027-05-01')
    field(card, 'valid_until').fill(p.evaluate('new Date(Date.now()+172800000).toISOString().slice(0,16)'))
    waiting = []
    p.route('**/workspace/'+op, lambda route: waiting.append(route), times=1)
    with p.expect_response('**/workspace/'+op) as response:
        with p.expect_request('**/workspace/'+op):
            card.locator('button[type=submit]').click()
        for lang in LANGS:
            p.select_option('#language', lang)
            expect(card.locator('.ws-result[aria-live]')).to_be_visible()
            expect(card.locator('form :enabled')).to_have_count(0)
            expect(field(card,'reason')).to_have_value('first')
        sibling = action(p, 'b04_request_period_approval')
        field(sibling, 'reason').fill('second')
        assert len(waiting)==1
        waiting[0].continue_()
    r = response.value
    assert r.status == 200 and r.json()['status'] == 'COMMITTED', r.json()
    assert r.request.post_data_json['input']['reason'] == 'first'
    expect(card.locator('.ws-good')).to_be_visible()
    expect(field(sibling,'reason')).to_have_value('second')
    expect(field(card,'reason')).to_have_value('')
    assert p.posts.count(op) == 1
    obs['request'] = r.json()['receipt']
    p.close()


run('ui_mc07_browser', {'Keyboard08':keyboard, 'MC07-mobile':mobile, 'MC07-recovery':recovery, 'MC07-pending':pending})
