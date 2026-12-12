"""MC04-UI003-03/04. Real C301 command from a selected site, including a lost response."""
from datetime import datetime, timedelta
from ui_goal_browser import run, screen, settled, layout, shot, LANGS, WIDTHS, expect

OP = 'open_evidence_intent'
URL = '**/workspace/' + OP


def form(page, name):
    screen(page, 'evidence')
    card = page.locator('details[data-op=open_evidence_intent]')
    card.evaluate('d=>d.open=true')
    card.locator('input[type=radio]').first.check()
    for field, val in [('intent_key', name), ('target_key', 'APPROVAL'), ('version_key', 'v1'), ('target_digest', 'a'*64),
                       ('expires_at', (datetime.now()+timedelta(days=4)).strftime('%Y-%m-%dT%H:%M'))]:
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


run('ui_003_browser',{'MC04-UI003-03':live,'MC04-UI003-04':boundaries})
