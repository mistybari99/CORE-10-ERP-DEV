"""MC04-UI002-04. Live restricted 055 reads, server clock and exact native states."""
from ui_goal_browser import run, screen, settled, layout, shot, LANGS, WIDTHS, expect
from uuid import uuid4

OP = 'resolve_effective_configuration'


def lookup(page, state):
    result = page.locator('#ws-resolution')
    before = page.posts.count(OP)
    with page.expect_response('**/workspace/'+OP) as received:
        page.locator('#ws-resolve').click()
    response = received.value
    assert response.status == 200, response.json()
    row = response.json()['rows'][0]
    assert row['state']==state and page.posts.count(OP)==before+1
    body = response.request.post_data_json
    assert set(body)=={'tenant_id','scope_id','input'}
    assert set(body['input'])=={'setting_key','selectors','as_of'}
    expect(result).to_have_attribute('data-state',state)
    expect(result).to_contain_text(row['definition_version'])
    expect(result.locator('..').locator('.ws-good')).to_have_count(0)
    assert result.evaluate('el=>el.querySelector("h4").getBoundingClientRect().bottom <= el.querySelector("dl").getBoundingClientRect().top')
    return body,row


def live(open_page, info, obs):
    for lang in LANGS:
        p = open_page('owner',lang)
        screen(p,'configuration')
        p.select_option('#ws-setting','attribute.schema')
        option = p.locator('#ws-attribute option',has_text='customer_grade').first
        ref = option.get_attribute('value')
        p.select_option('#ws-attribute',ref)
        clock = p.locator('#ws-as-of').input_value()
        assert clock.endswith('Z')
        body,row = lookup(p,'ACTIVE')
        assert row['effective_value_ref']==ref and body['input']['selectors']==[dict(kind='attribute_key',record_ref=ref)]
        assert body['input']['as_of']==clock and body['scope_id']==info['scope']
        for width in WIDTHS:
            p.set_viewport_size(dict(width=width,height=860))
            layout(p)
            p.locator('[data-op=resolve_effective_configuration]').evaluate('d=>d.open=true')
            expect(p.locator('#ws-resolution')).to_be_visible()
            if width < 1280:
                shot(p,f'{lang}-effective-configuration-{width}')
            obs[f'{lang}-{width}']='ACTIVE, fits, targets >=44'
        p.locator('[data-op=resolve_effective_configuration] input[type=checkbox]').check()
        p.locator('#ws-as-of').fill('2001-01-01T00:00:00Z')
        before,_ = lookup(p,'NO_CURRENT_EFFECT')
        assert before['input']['selectors']==[dict(kind=k,record_ref=ref) for k in ['attribute_key','entity_kind']]
        p.select_option('#ws-setting','sales.price')
        lookup(p,'UNSUPPORTED')
        expect(p.locator('#ws-resolution')).not_to_contain_text('SETTING_FAMILY_NOT_BUILT_IN_G')
        assert p.posts.count(OP)==3
        p.close()


def boundaries(open_page, info, obs):
    p = open_page('manager')
    screen(p,'configuration')
    p.select_option('#ws-setting','tracking.dimension')
    ref = str(uuid4())
    p.locator('#ws-record-ref').fill(ref)
    body,row = lookup(p,'BLOCKED')
    assert body['scope_id']==info['workplace']['site_scope']
    assert body['input']['selectors']==[dict(kind='dimension',record_ref=ref)]
    assert row['reason_keys']==['HELD','TRACKING_MANDATORY_SOURCE_ABSENT']
    obs['tracking']=p.locator('#ws-resolution').inner_text()
    expect(p.locator('#ws-resolution')).to_contain_text('Blocked')
    p.context.set_offline(True)
    expect(p.locator('#ws-resolve')).to_be_disabled()
    p.context.set_offline(False)
    p.select_option('#language','BN')
    expect(p.locator('#ws-resolution')).to_have_attribute('data-state','BLOCKED')
    assert p.posts.count(OP)==1
    p.close()
    p = open_page('viewer')
    screen(p,'configuration')
    expect(p.locator('#ws-resolve')).to_be_disabled()
    expect(p.locator('#ws-resolution')).to_have_count(0)
    assert OP not in p.posts
    obs['no_grant']='disabled, no result'


run('ui_002_browser',{'MC04-UI002-04':live,'MC04-UI002-03':boundaries})
