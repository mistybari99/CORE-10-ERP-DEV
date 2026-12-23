"""Signed synthetic Chromium test. Run from repo root on a disposable socket only."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone

from playwright.sync_api import sync_playwright, expect




def supplier_journey(open_page,info,server):
    def control(message):
        server.stdin.write(message+'\n')
        server.stdin.flush()
        return json.loads(server.stdout.readline())
    origin=info['origin']
    endpoint=origin+'/api/v1/workspace/'
    write=endpoint+'record_purchase_request_synthetic'
    results=endpoint+'purchase_requests'
    options=endpoint+'manual_purchase_options'
    assert control('supplier')=='ready'
    before=control('counts')
    def prepare():
        page=open_page('buyer')
        page.goto(origin+'/#/o/parties/B11/'+info['tenant']+'/f/parties')
        page.locator('.ap-party a',has_text='Synthetic Wholesale Ltd').click()
        with page.expect_response(options) as choices:
            page.locator('.ap-supplier-demand a').click()
        assert choices.value.status==200
        assert [x['site_id'] for x in choices.value.json()['rows'] if x['kind']=='SITE']==[info['site']]
        page.select_option('#site_id',value=info['site'])
        page.select_option('#ap-form-language','EN')
        form=page.locator('.ap-purchase form')
        page.fill('#reason','Synthetic branch demand')
        need=datetime.now(timezone.utc)+timedelta(days=3,hours=6)
        page.fill('#needed_at',need.strftime('%Y-%m-%dT%H:%M'))
        for i,qty in enumerate(['৩.২৫','১.৭৫']):
            if i:
                form.locator('button[type=button].ap-button').last.click()
            page.select_option(f'#line-{i}-item',index=1)
            page.fill(f'#line-{i}-qty',qty)
            page.fill(f'#line-{i}-description',f'Synthetic delivery {i+1}')
        form.locator('[type=submit]').click()
        expect(page.locator('.ap-demand-review')).to_contain_text('Synthetic delivery 2')
        return page

    def shot(page,name):
        if os.getenv('APP_SHOTS'):
            page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/(name+'.png')))
    page=prepare()
    attempts=[]
    page.on('request',lambda req:attempts.append(req.post_data_json) if req.url==write else None)
    saved=[]
    def lose_reply(route):
        reply=route.fetch()
        assert reply.status==200 and reply.json()['status']=='COMMITTED'
        saved.append(reply.json()['receipt'])
        route.abort()
    page.route(write,lose_reply,times=1)
    send=page.locator('.ap-buy-send')
    send.click()
    expect(page.locator('.ap-purchase form [role=alert]')).not_to_be_empty()
    assert len(attempts)==len(saved)==1
    assert all(k not in attempts[0]['input'] for k in ('supplier_id','party_id','demand_ref'))
    expect(page.locator('#line-1-qty')).to_have_value('1.75')
    page.locator('.ap-purchase form [type=submit]').click()
    with page.expect_response(write) as replay,page.expect_response(results) as read:
        send.evaluate('b=>{b.click();b.click()}')
    assert len(attempts)==2 and attempts[0]==attempts[1] and attempts[0]['idempotency_key']
    assert replay.value.status==200 and replay.value.json()['status']=='REPLAYED'
    assert replay.value.json()['receipt']==saved[0]
    rid=saved[0]['purchase_request_id']
    assert read.value.status==200 and read.value.request.post_data_json['input']==dict(site_id=info['site'],purchase_request_id=rid)
    row,=read.value.json()['rows']
    assert row['purchase_request_id']==rid and row['business_id']==info['business'] and row['site_id']==info['site']
    assert [x['quantity'] for x in row['lines']]==['3.250000000000','1.750000000000']
    expect(page.locator('.ap-buy-result')).to_contain_text('1.75')
    for lang in ('BN','ENG_BNG','EN'):
        page.select_option('#ap-form-language',lang)
        expect(page.locator('.ap-buy-result')).to_contain_text('Synthetic flour')
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=850))
            sheet=page.locator('.ap-sheet')
            assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
            assert all(v not in sheet.inner_text() for v in [rid,info['site'],info['other'],'Synthetic TWO','RecordPurchaseRequestSynthetic','UTC'])
            if width in (390,1280):
                shot(page,f'replay-{lang}-{width}')
    assert len(attempts)==2
    after=control('counts')
    assert after==dict(requests=before['requests']+1,audit=before['audit']+1)
    page.close()

    page=prepare()
    assert control('arm')=='armed'
    with page.expect_response(options) as preflight,page.expect_response(write) as denied:
        page.locator('.ap-buy-send').click()
    assert preflight.value.status==200
    assert denied.value.status==403 and denied.value.json()['code']=='not_authorized'
    assert not denied.value.json().get('receipt') and denied.value.json()['effect_refs']==[]
    expect(page.locator('.ap-purchase [role=alert]')).to_have_text('This action is unavailable here.')
    expect(page.locator('.ap-buy-send,.ap-buy-result,.ap-purchase form')).to_have_count(0)
    assert control('denied')==after
    page.close()

def separate_drafts(open_page,info):
    # A second principal has explicit leaf grants on both sites. The original
    # buyer stays restricted. Saving TWO must not overwrite a draft on ONE.
    page=open_page('dual')
    endpoint=info['origin']+'/api/v1/workspace/'
    form=info['origin']+'/#/o/buying/B15/'+info['tenant']+'/f/record_purchase_request_synthetic'
    writes=[]
    page.on('request',lambda r:writes.append(r.post_data_json) if r.url==endpoint+'record_purchase_request_synthetic' else None)
    page.goto(form)
    expect(page.locator('#site_id option')).to_have_count(3)
    page.select_option('#ap-form-language','EN')
    for site,reason,qty,days in [('site','Keep at ONE','7.25',4),('other','Save at TWO','2.75',5)]:
        page.select_option('#site_id',value=info[site])
        expect(page.locator('#reason')).to_have_value('')
        expect(page.locator('#line-0-qty')).to_have_value('')
        page.select_option('#line-0-item',index=1)
        page.fill('#reason',reason)
        page.fill('#line-0-qty',qty)
        when=(datetime.now(timezone.utc)+timedelta(days=days,hours=6)).strftime('%Y-%m-%dT%H:%M')
        page.fill('#needed_at',when)
        if site=='site':
            first=when
    page.select_option('#site_id',value=info['site'])
    expect(page.locator('#reason')).to_have_value('Keep at ONE')
    expect(page.locator('#needed_at')).to_have_value(first)
    page.select_option('#site_id',value=info['other'])
    expect(page.locator('#line-0-qty')).to_have_value('2.75')
    page.locator('.ap-purchase form [type=submit]').click()
    expect(page.locator('.ap-demand-review')).not_to_contain_text('Keep at ONE')
    with page.expect_response(endpoint+'purchase_requests') as saved:
        page.locator('.ap-buy-send').click()
    assert saved.value.status==200 and saved.value.request.post_data_json['input']['site_id']==info['other']
    assert len(writes)==1 and writes[0]['input']['site_id']==info['other']
    expect(page.locator('.ap-buy-result')).to_contain_text('Synthetic TWO')
    with page.expect_response(endpoint+'manual_purchase_options'):
        page.locator('.ap-purchase').get_by_role('button',name='Request a purchase').click()
    page.select_option('#site_id',value=info['other'])
    expect(page.locator('#reason')).to_have_value('')
    expect(page.locator('#line-0-qty')).to_have_value('')
    page.select_option('#site_id',value=info['site'])
    page.goto(info['origin']+'/#/o')
    with page.expect_response(endpoint+'manual_purchase_options'):
        page.goto(form)
    expect(page.locator('#site_id')).to_have_value(info['site'])
    expect(page.locator('#reason')).to_have_value('Keep at ONE')
    expect(page.locator('#needed_at')).to_have_value(first)
    for lang,qty in [('BN','৭.২৫'),('ENG_BNG','7.25'),('EN','7.25')]:
        page.select_option('#ap-form-language',lang)
        expect(page.locator('#line-0-qty')).to_have_value(qty)
        expect(page.locator('.ap-buy-result')).to_have_count(0)
    assert len(writes)==1
    page.close()


def exercise(browser, info, server):
    origin = info['origin']

    def open_page(role):
        user = info['users'][role]
        session = json.dumps(dict(access_token=user['token'], token_type='bearer', expires_in=3600,
                                  expires_at=4102444800, refresh_token='synthetic-not-used',
                                  user=dict(id=user['subject'], aud='authenticated', app_metadata={},
                                            user_metadata={}, is_anonymous=False)))
        page = browser.new_page(locale='en-US')
        page.set_default_timeout(30000)
        page.add_init_script(f"localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session)})")
        page.add_init_script("localStorage.setItem('core10.language', 'BN')")
        page.goto(origin + '/#/o/settings/O16')
        return page

    endpoint=origin+'/api/v1/workspace/'
    base=origin+'/#/o/system/O19/'+info['tenant']+'/f/'
    page=open_page('buyer')
    page.goto(base+'record_purchase_request_synthetic')
    form=page.locator('.ap-purchase form')
    expect(form).to_be_visible(timeout=10000)
    expect(page.locator('#site_id option')).to_have_count(2)
    page.select_option('#site_id',index=1)
    finder=form.locator('.ap-product-find')
    finder.locator('summary').click()
    finder.locator('input').fill('flour')
    finder.locator('input').press('Enter')
    expect(page.locator('#line-0-item')).to_have_value('')
    finder.locator('button').click()
    expect(page.locator('#line-0-qty')).to_be_focused()
    expect(page.locator('#line-0-description')).to_have_value('Synthetic flour')
    page.select_option('#line-0-item',index=1)
    expect(page.locator('#line-0-description')).to_have_value('Synthetic flour')
    page.fill('#line-0-qty','১২.১২৫')
    page.fill('#reason','Synthetic purchase')
    need=datetime.now(timezone.utc)+timedelta(days=2)
    page.fill('#needed_at',(need+timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M'))
    def check(prefix):
        for lang in ['BN','ENG_BNG','EN']:
            page.select_option('#ap-form-language',lang)
            for width in [320,360,390,768,1280]:
                page.set_viewport_size(dict(width=width,height=850))
                sheet=page.locator('.ap-sheet')
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                assert all(x not in sheet.inner_text() for x in [info['tenant'],info['site'],info['other'],'RecordPurchaseRequestSynthetic','Synthetic TWO','UTC'])
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
    form.locator('button[type=button].ap-button').last.click()
    page.select_option('#line-1-item',index=1)
    page.fill('#line-1-qty','০.৫')
    page.fill('#line-1-description','Second delivery')
    check('buy')
    writes=[]
    page.on('request',lambda req:writes.append(req.url) if req.url.endswith('/record_purchase_request_synthetic') else None)
    page.fill('#line-0-qty','12.1234')
    form.locator('[type=submit]').click()
    expect(form.locator('[role=alert]')).not_to_be_empty()
    assert not writes
    page.fill('#line-0-qty','12.125')
    form.locator('[type=submit]').click()
    review=page.locator('.ap-demand-review')
    expect(review).to_be_visible()
    expect(review).to_contain_text('Synthetic ONE')
    expect(review).to_contain_text('12.125')
    expect(review).to_contain_text('Second delivery')
    assert not writes
    check('confirm')
    review.locator('button').first.click()
    expect(page.locator('#line-1-qty')).to_have_value('0.5')
    page.goto(base+'purchase_requests')
    page.wait_for_selector('#site_id')
    page.go_back()
    expect(page.locator('#line-0-qty')).to_have_value('12.125')
    expect(page.locator('#line-1-description')).to_have_value('Second delivery')
    expect(page.locator('#reason')).to_have_value('Synthetic purchase')
    form.locator('[type=submit]').click()
    submit=review.locator('.ap-buy-send')
    page.context.set_offline(True)
    expect(submit).to_be_disabled()
    page.context.set_offline(False)
    expect(submit).to_be_enabled()
    assert not writes
    # Isolated negative fault on the final options read. No command may follow.
    page.route(endpoint+'manual_purchase_options',lambda route:route.fulfill(status=403,json={}),times=1)
    submit.click()
    expect(page.locator('.ap-purchase [role=alert]')).to_be_visible()
    assert not writes
    page.locator('.ap-purchase button.ap-button').click()
    expect(page.locator('#line-1-description')).to_have_value('Second delivery')
    form.locator('[type=submit]').click()
    # Lose only the first readback. The retry must not resubmit a committed request.
    page.route(endpoint+'purchase_requests',lambda route:route.fulfill(status=503,json={}),times=1)
    with page.expect_response(endpoint+'record_purchase_request_synthetic') as sent, page.expect_response(endpoint+'purchase_requests') as read:
        submit.evaluate('b=>{b.click();b.click()}')
    assert sent.value.status==200
    body=sent.value.request.post_data_json
    assert body['idempotency_key'] and body['input']['site_id']==info['site']
    assert body['input']['business_id']==info['business']
    assert body['input']['needed_at']==need.strftime('%Y-%m-%dT%H:%M:00.000Z')
    assert body['input']['lines'][0]['qty']=='12.125'
    assert read.value.status==503
    expect(page.locator('.ap-purchase [role=alert]')).to_be_visible()
    expect(page.locator('.ap-purchase form')).to_have_count(0)
    page.route(endpoint+'purchase_requests',lambda route:route.fulfill(status=200,json={
        'rows':[],'complete':True,'as_of':need.isoformat()}),times=1)
    page.locator('.ap-purchase button.ap-button').click()
    expect(page.locator('.ap-purchase')).to_contain_text('Request saved')
    expect(page.locator('.ap-purchase form')).to_have_count(0)
    with page.expect_response(endpoint+'purchase_requests') as read:
        page.locator('.ap-purchase .ap-again').click()
    assert len(writes)==1 and read.value.status==200
    assert read.value.request.post_data_json['input']=={'site_id':info['site'],
        'purchase_request_id':sent.value.json()['receipt']['purchase_request_id']}
    row,=read.value.json()['rows']
    assert [x['quantity'] for x in row['lines']]==['12.125000000000','0.500000000000']
    assert row['purchase_request_id']==sent.value.json()['receipt']['purchase_request_id']
    result=page.locator('.ap-buy-result')
    for text in ['Synthetic flour','12.125','0.5','Synthetic ONE','Purchase requested']:
        expect(result).to_contain_text(text)
    check('bought')
    page.goto(base+'purchase_requests')
    with page.expect_response(endpoint+'purchase_requests') as read:
        page.select_option('#site_id',index=1)
    assert read.value.request.post_data_json['input']=={'site_id':info['site']}
    expect(result.first).to_contain_text('Synthetic flour')
    if info['oldest']:
        expect(result).to_have_count(20)
        assert read.value.json()['next_after_request_id']
        for _ in range(9):
            page.get_by_role('button',name='Older requests').click()
            expect(result).to_have_count(20)
        assert page.locator('.ap-buy-pager').evaluate('e=>e.getBoundingClientRect().bottom<innerHeight')
        with page.expect_response(endpoint+'purchase_requests') as older:
            page.get_by_role('button',name='Older requests').click()
        assert older.value.request.post_data_json['input']==dict(site_id=info['site'],
            after_request_id=read.value.json()['next_after_request_id'])
        expect(result).to_have_count(1)
        assert older.value.json()['rows'][0]['purchase_request_id']==info['oldest']
        check('history')
        with page.expect_response(endpoint+'purchase_requests') as previous:
            page.get_by_role('button',name='Newer requests').click()
        assert previous.value.request.post_data_json['input']=={'site_id':info['site']}
        expect(result).to_have_count(20)
        with page.expect_response(endpoint+'purchase_requests') as latest:
            page.get_by_role('button',name='Back to latest requests').click()
        assert latest.value.request.post_data_json['input']=={'site_id':info['site']}
        expect(result).to_have_count(20)
        assert len(writes)==1
        page.route(endpoint+'purchase_requests',lambda route:route.fulfill(status=403,json={}),times=1)
        page.locator('.ap-purchase .ap-again').click()
        expect(page.locator('.ap-purchase [role=alert]')).to_be_visible()
        expect(result).to_have_count(0)
        expect(page.locator('.ap-buy-pager')).to_have_count(0)
    # A single-site return must reload authorized history once. A failed
    # permission refresh on the following return must not replay older rows.
    page.goto(base+'record_purchase_request_synthetic')
    expect(page.locator('.ap-buy-result')).to_have_count(1)
    calls=[]
    page.on('request',lambda req:calls.append(req.url) if req.url.endswith('/purchase_requests') else None)
    with page.expect_response(endpoint+'manual_purchase_options'):
        page.goto(base+'purchase_requests')
    expect(result.first).to_contain_text('Synthetic flour')
    assert len(calls)==1
    page.goto(base+'record_purchase_request_synthetic')
    expect(page.locator('.ap-buy-result')).to_have_count(1)
    calls.clear()
    page.route(endpoint+'manual_purchase_options',lambda route:route.fulfill(status=403,json={}),times=1)
    page.goto(base+'purchase_requests')
    expect(page.locator('.ap-purchase [role=alert]')).to_be_visible()
    expect(result).to_have_count(0)
    assert not calls and len(writes)==1
    page.close()
    owner=open_page('maker')
    business=origin+'/#/b/'+info['business']+'/buying/B15/f/'
    with owner.expect_response(endpoint+'manual_purchase_options') as scoped:
        owner.goto(business+'purchase_requests')
    assert scoped.value.request.post_data_json['input']==dict(business_id=info['business'])
    with owner.expect_response(endpoint+'purchase_requests') as listed:
        owner.select_option('#site_id',value=info['site'])
    assert listed.value.request.post_data_json['input']==dict(site_id=info['site'],business_id=info['business'])
    expect(owner.locator('.ap-buy-result').first).to_contain_text('Synthetic flour')
    owner.goto(business+'record_purchase_request_synthetic')
    owner.select_option('#site_id',value=info['site'])
    expect(owner.locator('.ap-purchase [role=alert]')).to_be_visible()
    expect(owner.locator('.ap-purchase [type=submit], .ap-buy-send')).to_have_count(0)
    owner.close()
    staff=open_page('staff')
    staff.goto(base+'record_purchase_request_synthetic')
    expect(staff.locator('.ap-purchase [role=alert], .ap-purchase .ap-chip')).to_be_visible()
    expect(staff.locator('.ap-purchase form')).to_have_count(0)
    staff.close()
    supplier_journey(open_page,info,server)
    separate_drafts(open_page,info)


def run(sock,db):
    with subprocess.Popen(['node', 'tests/app-purchase-screen.test.mjs', str(sock),db],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
        try:
            info = json.loads(server.stdout.readline())
            with sync_playwright() as engine:
                browser = engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'))
                exercise(browser, info, server)
                browser.close()
        finally:
            server.stdin.close()
    assert server.returncode == 0


if __name__ == '__main__':
    if len(sys.argv)==3:
        socket, database = sys.argv[1:]
        assert Path(socket).is_dir() and database=="ui_app_purchase"
        run(socket,database)
    else:
        assert len(sys.argv)==1
        import run_pg
        with tempfile.TemporaryDirectory(prefix='core10-buyer-') as tmp:
            sock = Path(tmp) / 'socket'
            sock.mkdir()
            cid, psql = run_pg.start(sock)
            try:
                psql('CREATE DATABASE ui_app_purchase')
                psql(run_pg.migration_sql(Path('migrations')), db='ui_app_purchase')
                run(sock,"ui_app_purchase")
            finally:
                subprocess.run([*run_pg.docker, 'stop', cid], check=True, stdout=subprocess.DEVNULL, env=run_pg.env)
    print(json.dumps({"ui_app_purchase":"pass","tests":{"purchase":{"status":"PASS"}}}))
