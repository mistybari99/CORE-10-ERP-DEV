import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed review queue binds each sheet to one authorized request in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    origin=info['origin']
    request=info['review']
    budget=info['b04']['pending']
    base=origin+'/#/o/approvals/O06/'+info['tenant']+'/f/'
    endpoint=origin+'/api/v1/workspace/'
    words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}

    def open_page(actor,lang):
        user=info['users'][actor]
        session=dict(access_token=user['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,
                     refresh_token='synthetic-not-used',user=dict(id=user['subject'],aud='authenticated',
                     app_metadata={},user_metadata={},is_anonymous=False))
        p=browser.new_page(viewport={'width':390,'height':860},device_scale_factor=2,locale='en-US')
        p.set_default_timeout(12000)
        p.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");"+
                          "localStorage.setItem('core10.language',"+json.dumps(lang)+");")
        p.posts=[]
        p.allow=False
        def guard(route):
            req=route.request
            if req.url.startswith(origin+'/') and req.method=='GET': return route.continue_()
            if req.url.startswith(endpoint) and req.method=='POST':
                op=req.url[len(endpoint):]
                p.posts.append(op)
                if op=='review_approve' and p.allow and actor=='rev1':
                    body=req.post_data_json
                    data=body['input']
                    assert body['idempotency_key'] and data['reason']==p.allow[1]
                    assert data['request_id']==p.allow[0]
                    assert all(data[k] for k in ['review_stage_key','request_payload_hash','route_version_id','stage_assignment_id'])
                    assert isinstance(data['expected_request_version'],int)
                    p.allow=False
                    return route.continue_()
                if op in ['catalog','status','hierarchy','reviews','my_requests','review_subject'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
            route.abort()
        p.route('**/*',guard)
        p.goto(base+'reviews')
        return p

    def row(p):
        return p.locator('.ap-review').filter(has_text=request['title'])

    def layout(p,lang,shot=None):
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert request['title'] not in p.locator('#app').inner_text()
            assert request['request_id'] not in p.locator('#app').inner_text()
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    for lang,approve,reject in [('EN','Approve','Turn down'),('BN','অ্যাপ্রুভ করুন','নাকচ করুন'),
                                ('ENG_BNG','Approve করুন','Reject করুন')]:
        for reviewer in ('rev1','rev2'):
            p=open_page(reviewer,lang)
            money=p.locator('.ap-review',has_text=budget)
            expect(money).to_have_count(1)
            expect(money.locator('strong').first).to_have_text(words['ws.moneyStep.PublishBudget'][lang])
            expect(money).to_contain_text('400 XTS')
            expect(money).to_contain_text('XTS ৪০০' if lang=='BN' else 'XTS 400',use_inner_text=True)
            expect(money.locator('a[href$="/review_approve/'+budget+'"]')).to_contain_text(approve)
            expect(money.locator('a[href$="/review_reject/'+budget+'"]')).to_contain_text(reject)
            assert budget not in money.inner_text()
            if reviewer=='rev1': layout(p,lang,'budget-review')
            item=row(p)
            expect(item).to_have_count(1)
            expect(item).to_contain_text('400 XTS')
            expect(item).to_contain_text('XTS ৪০০' if lang=='BN' else 'XTS 400',use_inner_text=True)
            for k in ['approvals','required','valid_until']:
                expect(item.locator('dl')).to_contain_text(words['ws.field.'+k][lang])
            expect(item.locator('dl > div').filter(has_text=words['ws.field.approvals'][lang]).locator('dd')).to_have_text('০' if lang=='BN' else '0')
            expect(item.locator('dl > div').filter(has_text=words['ws.field.required'][lang]).locator('dd')).to_have_text('২' if lang=='BN' else '2')
            layout(p,lang,'reviews')
            for op,title in [('review_approve',approve),('review_reject',reject),('review_return',words['ws.op.review_return'][lang]),
                             ('review_acknowledge',words['ws.op.review_acknowledge'][lang])]:
                action=item.locator('a').filter(has_text=title)
                expect(action).to_have_count(1)
                assert action.get_attribute('href').endswith('/'+op+'/'+request['request_id'])
                action.click()
                expect(p.locator('.ap-sheet form select')).to_have_value('0')
                expect(p.locator('.ap-sheet form select')).to_be_disabled()
                if op=='review_reject': expect(p.locator('#ap-input-confirm')).to_have_count(1)
                layout(p,lang)
                p.goto(base+'reviews')
                expect(item).to_have_count(1)
            assert 'review_subject' in p.posts,'the decision reads what was asked'
            assert not any(op.startswith('review_') and op!='review_subject' for op in p.posts)
            p.close()
    for actor in ('owner','req','viewer'):
        p=open_page(actor,'EN')
        p.wait_for_selector('.ap-asof, #app [role=alert], #app .ap-pending',state='attached')
        expect(row(p)).to_have_count(0)
        if actor=='viewer': expect(p.locator('#app [role=alert]')).to_have_count(1)
        p.close()

    assert count()==before
    p=open_page('rev1','EN')
    row(p).locator('a',has_text='Turn down').click()
    confirm=p.locator('#ap-input-confirm')
    confirm.check()
    p.select_option('#ap-form-language','BN')
    expect(confirm).not_to_be_checked()
    assert 'review_reject' not in p.posts
    p.close()
    p=open_page('rev1','EN')
    row(p).locator('a',has_text='Approve').click()
    submit=p.locator('.ap-sheet button[type=submit]')
    reason=p.locator('#ap-input-reason')
    for value in ('','   '):
        reason.fill(value)
        submit.click()
        expect(p.locator('.ap-sheet [role=alert]:visible')).to_contain_text('Reason')
        assert 'review_approve' not in p.posts
    reason.fill('Checked the figures: agreed')
    for lang in ('BN','EN'):
        p.select_option('#ap-form-language',lang)
        expect(reason).to_have_value('Checked the figures: agreed')
        assert 'review_approve' not in p.posts
    p.allow=(request['request_id'],'Checked the figures: agreed')
    submit.click()
    done=p.locator('.ap-decision')
    for value in ('Approve','Done','Waiting'): expect(done).to_contain_text(value)
    for lang in ('EN','BN','ENG_BNG'):
        p.select_option('#ap-form-language',lang)
        for key in ('APPROVE','COMMITTED','PENDING'):
            expect(done).to_contain_text(words['ws.value.'+key][lang])
        # One of two has agreed: nobody can finish the work yet, and the page does not say so.
        expect(p.locator('.ap-sheet')).not_to_contain_text(words['ap.desk.askerFinishes'][lang])
        expect(p.locator('.ap-sheet .ap-review-actions > a[href="#/o/approvals/O06"]')).to_have_count(1)
        layout(p,lang,'decision')
    assert p.posts.count('review_approve')==1
    with p.expect_response(endpoint+'reviews'):
        p.goto(base+'reviews')
    expect(p.locator('.ap-asof')).to_be_visible()
    expect(row(p)).to_have_count(0)
    p.close()
    assert count()==before+1

    # UB4-02 uses a different request with the same amount as the generic approval.
    p=open_page('treasurer','EN')
    expect(p.locator('#app [role=alert]')).to_have_count(1)
    expect(p.locator('.ap-review',has_text='400 XTS')).to_have_count(0)
    p.close()
    p=open_page('rev1','EN')
    money=p.locator('.ap-review',has_text=budget)
    money.locator('a',has_text='Approve').click()
    reason='Checked the plan: agreed'
    p.fill('#ap-input-reason',reason)
    p.allow=(budget,reason)
    p.locator('.ap-sheet button[type=submit]').click()
    done=p.locator('.ap-decision')
    for value in ('Approve','Done','Waiting'): expect(done).to_contain_text(value)
    with p.expect_response(endpoint+'reviews'):
        p.goto(base+'reviews')
    expect(p.locator('.ap-asof')).to_be_visible()
    expect(money).to_have_count(0)
    expect(done).to_have_count(1)
    for value in ('Approve','Done','Waiting'): expect(done).to_contain_text(value)
    assert p.posts.count('review_approve')==1
    p.close()
    assert count()==before+2

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_reviews'
        psql('CREATE DATABASE '+db)
        psql(run_pg.migration_sql(Path('migrations')),db=db)
        server=subprocess.Popen(['node','ui/tests/ui-live-server.mjs',str(sock),db],
                                env=dict(PATH=os.environ['PATH'],HOME=tmp,PGPASSFILE=os.devnull),stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            info=json.loads(server.stdout.readline())
            def count(): return int(psql('SELECT count(*) FROM ops.command_receipt',db=db))
            with sync_playwright() as engine:
                browser=engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'))
                exercise(info,browser,count)
                browser.close()
        finally:
            server.stdin.close()
            server.wait(timeout=20)
    finally:
        subprocess.run([*run_pg.docker,'stop','--time','20',cid],env=run_pg.env,capture_output=True,check=True)
`],{stdio:['ignore','inherit','inherit']});
});
