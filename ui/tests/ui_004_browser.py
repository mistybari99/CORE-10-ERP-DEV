"""MC04-UI004-04. The live projection read on 059 has no metric definition."""
from ui_goal_browser import run, screen, settled, layout, shot, LANGS, WIDTHS, expect

OP = 'read_scoped_projection'
URL = '**/workspace/' + OP


def live(open_page, info, obs):
    for lang in LANGS:
        p = open_page('manager', lang)
        screen(p, 'projections')
        card = p.locator('[data-op=read_scoped_projection]')
        field = card.locator('#ws-projection-key')
        send = card.locator('button[type=submit]')
        result = card.locator('#ws-projection-result')
        expect(send).to_be_enabled()
        expect(card.locator('#ws-page-size')).to_have_value('50')
        expect(result).to_have_count(0)
        field.fill('sales.daily')
        assert OP not in p.posts
        p.context.set_offline(True)
        expect(send).to_be_disabled()
        p.context.set_offline(False)
        expect(send).to_be_enabled()
        held = []
        p.route(URL, lambda route: held.append(route), times=1)
        with p.expect_response(URL) as received:
            send.click()
            expect(send).to_be_disabled()
            expect(result).to_have_count(0)
            card.locator('form').evaluate('f=>f.requestSubmit()')
            assert len(held)==1
            held[0].continue_()
        response = received.value
        scope = info['workplace']['site_scope']
        assert scope != info['scope']
        assert response.request.post_data_json == dict(tenant_id=info['tenant'],scope_id=scope,
            input=dict(projection_key='sales.daily',page_size=50))
        assert response.status==200 and response.json()==dict(scope_id=scope,projection_key='sales.daily',
            coverage_state='UNKNOWN',reason_key='NO_METRIC_DEFINITION',rows=[],next_cursor=None)
        expect(result).to_have_attribute('data-state','UNKNOWN')
        expect(result).to_contain_text(dict(EN='Data not available',BN='তথ্য পাওয়া যাচ্ছে না',ENG_BNG='Data পাওয়া যাচ্ছে না')[lang])
        expect(result).to_contain_text(dict(EN='No metric',BN='মাপার নিয়ম',ENG_BNG='Metric')[lang])
        expect(card.locator('.ws-good, .ws-result')).to_have_count(0)
        assert not any(ch.isdigit() for ch in result.inner_text()), 'unknown cannot be a zero or count'
        obs[lang]=dict(native=response.json(),display=result.inner_text())
        for width in WIDTHS:
            p.set_viewport_size(dict(width=width,height=860))
            layout(p)
            card.evaluate('d=>d.open=true')
            expect(result).to_be_visible()
            shot(p,f'{lang}-projection-unknown-{width}')
            obs[f'{lang}-{width}']='UNKNOWN, fits, targets >=44'
        p.select_option('#language','EN')
        expect(result).to_contain_text('Data not available')
        assert p.posts.count(OP)==1
        field.fill('next.key')
        expect(result).to_have_count(0)
        p.close()


def boundaries(open_page, info, obs):
    for missing in ('selection','grant','demo'):
        p=open_page('viewer' if missing=='selection' else 'manager')
        if missing!='selection':
            def strip(route):
                response=route.fetch()
                body=response.json()
                if missing=='grant':
                    body['rows']=[]
                else:
                    del body['rows'][0]['synthetic_scope']
                route.fulfill(response=response,json=body)
            p.route('**/workspace/'+('my_authority' if missing=='grant' else 'status'),strip)
        screen(p,'projections')
        expect(p.locator('[data-op=read_scoped_projection] button')).to_be_disabled()
        assert OP not in p.posts
        obs[missing]='disabled, no request'
        p.close()
    p=open_page('manager')
    screen(p,'projections')
    p.locator('#ws-projection-key').fill('bad key')
    p.locator('[data-op=read_scoped_projection] button').click()
    expect(p.locator('#workspace .ws-bad')).to_be_visible()
    expect(p.locator('#ws-projection-result')).to_have_count(0)
    settled(p)
    assert p.posts.count(OP)==1
    obs['malformed']='refusal only'
    p.close()


run('ui_004_browser',{'MC04-UI004-04':live,'MC04-UI004-02':boundaries})
