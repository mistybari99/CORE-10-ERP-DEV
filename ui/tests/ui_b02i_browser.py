"""MC04-UI001-02..04. Live My requests and Reviews through UI-14, UI-08 and 052."""
from ui_goal_browser import run, screen, settled, layout, shot, LANGS, WIDTHS, expect


def action(page, op, text):
    return page.locator('#workspace article', has_text=text).locator(f'details[data-op={op}]')


def profiles(open_page, info, obs):
    for lang in LANGS:
        page = open_page('req', lang)
        reviewer = open_page('rev1', lang)
        screen(page, 'requests')
        screen(reviewer, 'reviews')
        assert 'my_requests' in page.posts and 'reviews' in reviewer.posts
        expect(page.locator('#workspace h3')).to_have_text(dict(EN='My requests', BN='আমার অনুরোধ', ENG_BNG='My requests · আমার অনুরোধ')[lang])
        expect(action(page, 'withdraw_request', '400 XTS')).to_have_count(1)
        expect(action(reviewer, 'review_return', 'fixture.note.publish')).to_have_count(1)
        for width in WIDTHS:
            for p in (page, reviewer):
                p.set_viewport_size(dict(width=width,height=860))
                layout(p)
            obs[f'{lang}-{width}'] = 'requests and reviews fit, targets >=44'
            if width < 1280:
                shot(page, f'{lang}-65-my-requests-{width}')
        page.close()
        reviewer.close()


def controls(open_page, info, obs):
    p = open_page('viewer')
    screen(p,'requests')
    expect(p.locator('#workspace article')).to_have_count(0)
    screen(p,'reviews')
    expect(p.locator('#workspace .ws-bad')).to_have_count(1)
    p = open_page('req')
    screen(p,'requests')
    for op in ['return_request','adopt_request']:
        expect(p.locator(f'details[data-op={op}] button')).to_be_disabled()
    c = action(p,'withdraw_request','400 XTS')
    c.locator('summary').click()
    p.context.set_offline(True)
    expect(c.locator('button')).to_be_disabled()
    p.context.set_offline(False)
    expect(c.locator('button')).to_be_enabled()
    # Simulate a missing DEMO field only. The PG suite tests an actual unmarked DB.
    def incomplete(route):
        response = route.fetch()
        body = response.json()
        del body['rows'][0]['synthetic_scope']
        route.fulfill(response=response,json=body)
    p.route('**/workspace/status',incomplete)
    screen(p,'requests')
    expect(p.locator('.ws-unverified')).to_be_visible()
    expect(c.locator('button')).to_be_disabled()
    assert 'withdraw_request' not in p.posts
    expect(p.locator('.ws-good')).to_have_count(0)
    obs['disabled'] = ['offline','unverified','return_request','adopt_request']


def effects(open_page, info, obs):
    def decide(who,sid,op,title,reason,expected):
        p = open_page(who)
        screen(p,sid)
        c = action(p,op,title)
        c.locator('summary').click()
        c.locator('button').click()
        expect(c.locator('.ws-bad')).to_contain_text('Reason')
        c.locator('[id$="-reason"]').fill(reason)
        if op!='review_acknowledge':
            c.locator('button').click()
            expect(c.locator('.ws-bad')).to_contain_text('I understand')
            c.locator('.ws-confirm input').check()
        assert op not in p.posts
        held = []
        p.route('**/workspace/'+op,lambda route: held.append(route),times=1)
        c.locator('button').click()
        expect(c.locator('button')).to_be_disabled()
        p.select_option('#language','BN')
        expect(c.locator('.ws-result[aria-live]')).to_be_visible()
        c.locator('form').evaluate('f=>f.requestSubmit()')
        p.select_option('#language','EN')
        assert len(held)==1
        held[0].continue_()
        receipt = p.locator('#workspace .ws-good')
        expect(receipt).to_have_count(1)
        settled(p)
        screen(p,'overview')
        screen(p,sid)
        expect(receipt).to_contain_text(expected)
        p.select_option('#language','ENG_BNG')
        expect(receipt).to_have_count(1)
        p.select_option('#language','EN')
        assert p.posts.count(op)==1
        obs[op] = receipt.inner_text()
        p.close()
    decide('rev1','reviews','review_acknowledge','fixture.note.publish','Seen','Acknowledged')
    decide('rev2','reviews','review_return','fixture.note.publish','Attach the quote','Returned')
    decide('req','requests','withdraw_request','400 XTS','Duplicate','Withdrawn')
    decide('rev1','requests','expire_request','fixture.note.lapsed','Window ended','Expired')
    p = open_page('req')
    screen(p,'requests')
    for word in ['Returned','Attach the quote','Withdrawn','Expired','Version']:
        expect(p.locator('#workspace')).to_contain_text(word)


run('ui_b02i_browser', {'MC04-UI001-04':profiles,'MC04-UI001-03':controls,'MC04-UI001-02':effects})
