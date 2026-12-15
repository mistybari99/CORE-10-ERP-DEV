"""MC04-UI003-03/04. Real C301 command from a selected site, including a lost response."""
from datetime import datetime, timedelta, timezone
from functools import partial
import json
import subprocess
import sys
from ui_goal_browser import run, screen, settled, layout, shot, LANGS, WIDTHS, expect

OP = 'open_evidence_intent'
URL = '**/workspace/' + OP


def form(page, name, expiry=None):
    screen(page, 'evidence')
    card = page.locator('details[data-op=open_evidence_intent]')
    card.evaluate('d=>d.open=true')
    card.locator('input[type=radio]').first.check()
    for field, val in [('intent_key', name), ('target_key', 'APPROVAL'), ('version_key', 'v1'), ('target_digest', 'a'*64),
                       ('expires_at', expiry or (datetime.now()+timedelta(days=4)).strftime('%Y-%m-%dT%H:%M'))]:
        card.locator(f'input[id$="-{field}"]').fill(val)
    return card, card.locator('button[type=submit]')


def live(open_page, info, obs):
    for lang in LANGS:
        p = open_page('manager', lang)
        c, send = form(p, 'demo-'+lang)
        for op in ('register_evidence_artifact','open_opening_intent','open_other_rule_intent'):
            expect(p.locator(f'[data-op={op}] button')).to_be_disabled()
        expect(p.locator('#workspace input[type=file]')).to_have_count(0)
        send.click()
        expect(c.locator('.ws-bad')).to_be_visible()
        c.locator('input[type=checkbox]').check()
        p.context.set_offline(True)
        expect(send).to_be_disabled()
        expect(c.locator('.ws-good')).to_have_count(0)
        p.context.set_offline(False)
        expect(send).to_be_enabled()
        assert OP not in p.posts
        pending = []
        p.route(URL, lambda route: pending.append(route), times=1)
        with p.expect_response(URL) as response:
            send.click()
            expect(send).to_be_disabled()
            c.locator('form').evaluate('f=>f.requestSubmit()')
            expect(c.locator('.ws-good')).to_have_count(0)
            assert len(pending)==1
            pending[0].continue_()
        r = response.value
        body = r.request.post_data_json
        assert body['scope_id']==info['workplace']['site_scope'] != info['scope']
        assert set(body['input'])=={'intent_kind','intent_key','target_key','version_key','target_digest','expires_at'}
        assert body['input']['intent_kind']=='RULE_DEFINITION' and body['input']['target_key']=='APPROVAL'
        assert r.status==200 and r.json()['status']=='COMMITTED', r.json()
        receipt = r.json()['receipt']
        result = c.locator('.ws-result.ws-good')
        expect(result).to_be_visible()
        settled(p)
        expect(result).to_contain_text({'EN':'Intent recorded','BN':'প্রমাণের অনুরোধ রেকর্ড হয়েছে','ENG_BNG':'Intent রেকর্ড হয়েছে'}[lang])
        for field in ('intent_id','command_receipt_id','audit_seq'):
            expect(result).to_contain_text(receipt[field][:8])
        assert receipt['state']=='RECORDED' and 'a'*64 not in result.inner_text()
        obs[lang]=dict(receipt=receipt,display=result.inner_text())
        for width in WIDTHS:
            p.set_viewport_size(dict(width=width,height=860))
            layout(p)
            c.evaluate('d=>d.open=true')
            expect(result).to_be_visible()
            shot(p,f'{lang}-intent-recorded-{width}')
            obs[f'{lang}-{width}']='RECORDED, fits, targets >=44'
        p.select_option('#language','EN')
        expect(result).to_contain_text('Intent recorded')
        assert p.posts.count(OP)==1
        p.close()


def boundaries(open_page, info, obs):
    p=open_page('viewer')
    screen(p,'evidence')
    expect(p.locator('[data-op=open_evidence_intent] button')).to_be_disabled()
    assert OP not in p.posts
    p.close()
    for url in ('my_authority','status'):
        p=open_page('manager')
        def missing(route):
            response=route.fetch()
            body=response.json()
            if url=='my_authority':
                body['rows']=[]
            else:
                del body['rows'][0]['synthetic_scope']
            route.fulfill(response=response,json=body)
        p.route('**/workspace/'+url,missing)
        screen(p,'evidence')
        expect(p.locator('[data-op=open_evidence_intent] button')).to_be_disabled()
        assert OP not in p.posts
        p.close()
    p=open_page('manager')
    c,send=form(p,'lost-response')
    c.locator('input[type=checkbox]').check()
    first=[]
    def lose(route):
        actual=route.fetch()
        first.append((route.request.post_data_json,actual.json()))
        route.abort()
    p.route(URL,lose,times=1)
    send.click()
    expect(c.locator('.ws-bad')).to_be_visible()
    expect(c.locator('.ws-good')).to_have_count(0)
    assert first[0][1]['status']=='COMMITTED'
    with p.expect_response(URL) as retry:
        send.click()
    r=retry.value
    assert r.request.post_data_json==first[0][0] and r.json()['status']=='REPLAYED'
    assert first[0][1]['receipt']==r.json()['receipt']
    expect(c.locator('.ws-good')).to_contain_text('Already recorded')
    settled(p)
    assert p.posts.count(OP)==2
    obs['retry']=r.json()
    p.close()


def observe(name):
    return json.loads(subprocess.check_output(
        ['node', 'ui/tests/ui-003-observe.mjs', *sys.argv[1:], name], text=True))


def invalid_expiry(local, open_page, info, obs):
    guidance = {'EN': 'Choose a valid local date and time that occurs only once.',
                'BN': 'এমন স্থানীয় তারিখ ও সময় বাছুন যা একবারই আসে।',
                'ENG_BNG': 'এমন Local Date ও Time বাছুন যা একবারই আসে।'}
    for lang in LANGS:
        p = open_page('manager', lang, width=320, timezone_id='America/New_York')
        name = 'invalid-time-' + local[:10] + '-' + lang
        c, send = form(p, name, '2027-03-14T01:59')
        c.locator('input[type=checkbox]').check()
        before = observe(name)
        field = c.locator('input[id$="-expires_at"]')
        if '02-30' in local:
            # Native datetime-local sanitizes an impossible calendar date to an empty value.
            field.evaluate('(e,v)=>{e.value=v; e.dispatchEvent(new Event("input"))}', local)
            expect(field).to_have_value('')
        else:
            field.fill(local)
            expect(field).to_have_value(local)
        expect(send).to_be_enabled()
        send.click()
        expect(c.locator('.ws-result')).to_be_visible()
        settled(p)
        obs[lang + ' ' + local] = dict(commands=p.posts.count(OP), receipts=c.locator('.ws-good').count())
        assert OP not in p.posts, local
        expect(c.locator('.ws-good')).to_have_count(0)
        expect(c.locator('[role=alert]')).to_contain_text(guidance[lang])
        assert observe(name) == before, 'client refusal must not persist a receipt, occurrence or audit'
        layout(p)
        p.close()


def valid_expiry(open_page, info, obs):
    # Fixed future dates with the same March/November transition Sundays as 2027.
    for n, (zone, local, offset) in enumerate([
        ('America/New_York', '2094-03-14T01:59', '-05:00'),
        ('America/New_York', '2094-03-14T03:00', '-04:00'),
        ('Asia/Dhaka', '2094-03-14T02:30', '+06:00'),
        ('Asia/Dhaka', '2094-11-07T01:30', '+06:00'),
    ]):
        name = 'valid-time-' + str(n)
        p = open_page('manager', timezone_id=zone)
        c, send = form(p, name, local)
        c.locator('input[type=checkbox]').check()
        before = observe(name)
        assert not before['rows']
        lost = []

        def lose(route):
            # Drop only the response, after the real restricted writer has committed.
            response = route.fetch()
            lost.append((route.request.post_data_json, response.json()))
            route.abort()

        p.route(URL, lose, times=1)
        send.click()
        expect(c.locator('.ws-bad')).to_be_visible()
        expect(c.locator('.ws-good')).to_have_count(0)
        (request, reply), = lost
        wire = local + ':00' + offset
        assert request['input']['expires_at'] == wire and reply['status'] == 'COMMITTED'
        stored = observe(name)
        assert stored['counts'] == {k: v + (k != 'effects') for k, v in before['counts'].items()}
        utc = datetime.fromisoformat(wire).astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%fZ')
        assert stored['rows'] == [dict(reply['receipt'], scope_id=info['workplace']['site_scope'],
                                       idempotency_key=request['idempotency_key'], wire=wire, utc=utc)]
        with p.expect_response(URL) as retry:
            send.click()
        r = retry.value
        assert r.request.post_data_json == request and r.json()['status'] == 'REPLAYED'
        assert r.json()['receipt'] == reply['receipt']
        expect(c.locator('.ws-good')).to_contain_text('Already recorded')
        settled(p)
        assert p.posts.count(OP) == 2 and observe(name) == stored
        obs[zone + ' ' + local] = dict(wire=wire, stored_utc=utc, receipt=reply['receipt'], replay='unchanged')
        p.close()


run('ui_003_browser', {'MC04-UI003-03': live, 'MC04-UI003-04': boundaries,
                       'MC06-UI02-R03-gap': partial(invalid_expiry, '2027-03-14T02:30'),
                       'MC06-UI02-R03-overlap': partial(invalid_expiry, '2027-11-07T01:30'),
                       'MC06-UI02-R03-calendar': partial(invalid_expiry, '2027-02-30T10:00'),
                       'MC06-UI02-R03-valid': valid_expiry})
