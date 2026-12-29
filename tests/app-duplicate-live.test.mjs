import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed duplicate cases retain the exact resolution and prevent repeat decisions in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, re, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    def audits():
        return int(psql("SELECT count(*) FROM aud.audit_record WHERE subject_table='ops.dedup_case' AND action_key='ResolveDuplicate'",db=db))
    prior_audits=audits()
    origin=info['origin']
    base=origin+'/#/o/capture/B14/'+info['tenant']+'/f/'
    endpoint=origin+'/api/v1/workspace/'
    words=json.loads(Path('web/workspace-locales.json').read_text())['messages']

    def open_page(actor,lang):
        user=info['users'][actor]
        session=dict(access_token=user['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,
                     refresh_token='synthetic-not-used',user=dict(id=user['subject'],aud='authenticated',
                     app_metadata={},user_metadata={},is_anonymous=False))
        p=browser.new_page(viewport={'width':390,'height':860},device_scale_factor=2,locale='en-US',timezone_id='America/New_York')
        p.set_default_timeout(12000)
        p.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");"+
                          "localStorage.setItem('core10.language',"+json.dumps(lang)+");")
        p.posts=[]
        p.writes=[]
        p.allow=None
        def guard(route):
            req=route.request
            if req.url.startswith(origin+'/') and req.method=='GET': return route.continue_()
            if req.url.startswith(endpoint) and req.method=='POST':
                op=req.url[len(endpoint):]
                p.posts.append(op)
                if op=='my_authority':
                    # The Owner directory reads current action facts after navigation.
                    # Permit only this read at this exact root, never a command envelope.
                    body=req.post_data_json
                    actions=body['input']['actions']
                    assert body==dict(tenant_id=info['tenant'],scope_id=info['scope'],input=dict(actions=actions))
                    assert isinstance(actions,list) and 1<=len(actions)<=64 and len(set(actions))==len(actions)
                    assert all(isinstance(k,str) and re.fullmatch('[A-Za-z0-9_.:/-]{1,160}',k) for k in actions)
                    return route.continue_()
                if op in ['catalog','status','hierarchy','reviews','my_requests','forms','duplicates','openings','owner_board'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
                if actor=='owner' and op=='resolve_duplicate' and p.allow:
                    p.allow=None
                    return route.continue_()
            route.abort()
        p.route('**/*',guard)
        p.goto(base+'duplicates')
        return p

    def layout(p,lang,shot=None):
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert not any(token in p.locator('#app').inner_text() for token in ('ResolveDuplicate','resolve_duplicate',info['users']['staff']['principal'][:8]))
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    for lang,lot,one in [('EN','Lot number','One event'),('BN','লট নম্বর','একটি ঘটনা'),('ENG_BNG','Lot Number','একটি ঘটনা')]:
        p=open_page('owner',lang)
        opened=p.locator('.ap-case',has_text='online-0007')
        expect(opened).to_contain_text('paper-0001')
        expect(opened).to_contain_text(lot+': LOT-A',use_inner_text=True)
        expect(opened.locator('a[href*="/resolve_duplicate/"]')).to_have_count(1)
        done=p.locator('.ap-case',has_text='paper-0003')
        expect(done).to_contain_text('the same delivery note was entered twice',use_inner_text=True)
        expect(done).to_contain_text(one,use_inner_text=True)
        expect(done.locator('a')).to_have_count(0)
        layout(p,lang,'duplicates')
        opened.locator('a').click()
        expect(p.locator('.ap-sheet form select')).to_be_disabled()
        layout(p,lang)
        p.goto(base+'resolve_duplicate_distinct')
        held=p.locator('.ap-held-control')
        expect(held).to_be_disabled()
        expect(held).to_contain_text('Not open yet' if lang=='EN' else 'এখনো চালু হয়নি')
        layout(p,lang)
        assert not p.writes
        p.close()
    p=open_page('staff','EN')
    expect(p.locator('.ap-case',has_text='online-0007')).to_have_count(1)
    expect(p.locator('.ap-case a')).to_have_count(0)
    p.close()
    assert count()==before
    p=open_page('owner','EN')
    stale=open_page('owner','EN')
    stale.locator('.ap-case',has_text='online-0007').locator('a[href*="/resolve_duplicate/"]').click()
    stale.fill('#ap-input-reason','Another synthetic decision')
    stale.check('#ap-input-confirm')
    old_link=stale.url
    row=p.locator('.ap-case',has_text='online-0007').filter(has_text='paper-0001')
    expect(row).to_have_attribute('data-state','OPEN')
    card=row.locator('a[href*="/resolve_duplicate/"]')
    card.click()
    reason='Demo: the phone entry repeats paper 0001'
    p.fill('#ap-input-reason',reason)
    p.check('#ap-input-confirm')
    p.allow=True
    with p.expect_response(endpoint+'resolve_duplicate') as command,p.expect_response(endpoint+'duplicates') as refresh:
        p.locator('.ap-sheet button[type=submit]').click()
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
    committed=count()
    assert committed==before+1
    assert audits()==prior_audits+1
    reads=stale.posts.count('duplicates')
    stale.allow=True
    with stale.expect_response(endpoint+'resolve_duplicate') as refused:
        stale.locator('.ap-sheet button[type=submit]').click()
    assert refused.value.status==422,refused.value.status
    denial=refused.value.json()
    assert denial['reason']=='dedup_case_not_open' and denial['code']=='refused_invalid',denial
    decided=stale.locator('.ap-case',has_text='online-0007')
    expect(decided).to_have_attribute('data-state','RESOLVED',timeout=3000)
    expect(decided).to_contain_text(reason)
    expect(stale.locator('#app')).to_contain_text(words['ws.reason.dedup_case_not_open']['EN'])
    expect(stale.locator('.ap-resolution,.ap-case a')).to_have_count(0)
    assert stale.posts.count('duplicates')==reads+1
    stale.goto(old_link)
    expect(stale.locator('#app')).to_contain_text(words['ws.reason.dedup_case_not_open']['EN'])
    expect(stale.locator('.ap-sheet button[type=submit]')).to_have_count(0)
    assert stale.writes==['resolve_duplicate'] and count()==committed
    assert audits()==prior_audits+1
    assert re.fullmatch('[0-9a-f-]{36}',case_id)
    assert psql("SELECT resolution_receipt_id FROM ops.dedup_case WHERE state='RESOLVED' AND version=2 AND id='"+case_id+"'",db=db)==native['receipt_id']
    stale.close()

    expect(row).to_have_attribute('data-state','RESOLVED')
    expect(card).to_have_count(0)
    expect(row.locator(':scope > dl dd')).to_contain_text(['Decided','One event',reason])
    receipt=row.locator('.ap-resolution')
    expect(receipt).to_be_visible()
    expect(receipt).to_have_attribute('data-form','resolve_duplicate:'+case_id)
    expect(receipt).to_contain_text('Done')
    expect(receipt.locator('dt:text-is("Version") + dd')).to_have_text(native['version'])
    expect(receipt.locator('dt:text-is("Audit number") + dd')).to_have_text(native['audit_seq'])
    assert case_id not in receipt.inner_text() and native['receipt_id'] not in receipt.inner_text()
    receipt.locator('.ap-info').click()
    for label,value in [('Duplicate case',case_id),('Receipt number',native['receipt_id'])]:
        expect(receipt).to_contain_text(label+' · '+value,use_inner_text=True)
    receipt.locator('.ap-info').click()
    previous=receipt.inner_text()
    p.goto(origin+'/#/o')
    expect(row).to_have_count(0)
    p.goto(base+'duplicates')
    expect(row).to_have_attribute('data-state','RESOLVED')
    expect(receipt).to_have_text(previous,use_inner_text=True)
    expect(p.locator('.ap-resolution')).to_have_count(1)
    search=p.locator('#app input[type=search]').last
    search.fill('no-matching-case')
    expect(row).to_have_count(0)
    expect(p.locator('.ap-resolution')).to_have_text(previous,use_inner_text=True)
    search.fill('')
    expect(receipt).to_have_text(previous,use_inner_text=True)
    p.route(endpoint+'duplicates',lambda route: route.abort())
    with p.expect_event('requestfailed',predicate=lambda req:req.url==endpoint+'duplicates'):
        p.locator('#app .ap-asof button').first.click(timeout=2500)
    expect(row).to_have_count(0)
    expect(p.locator('.ap-resolution')).to_have_text(previous,use_inner_text=True)
    assert p.posts.count('resolve_duplicate')==1 and p.writes==['resolve_duplicate']
    p.close()

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_duplicate'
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
