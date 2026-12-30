import test from 'node:test';
import {execFileSync} from 'node:child_process';

// Center H-21.38 (1): what was approved is not asked a second time, dates included, and the server takes it as it was asked. The clock of the
// phone is in another country on purpose: a time in the app is a time in Dhaka. Where nothing can be done, no form stands there.
test('an approved credit limit and an approved reservation are carried out without typing them again, on the real server',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, re, subprocess, sys, tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg
messages={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
said=lambda key:messages[key]['BN']
dhaka=timezone(timedelta(hours=6))

def exercise(info,browser):
    origin=info['origin']
    errors=[]
    def person(actor):
        user=info['users'][actor]
        session=dict(access_token=user['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,refresh_token='synthetic-not-used',
                     user=dict(id=user['subject'],aud='authenticated',app_metadata={},user_metadata={},is_anonymous=False))
        page=browser.new_page(viewport=dict(width=390,height=844),timezone_id='America/New_York')
        page.set_default_timeout(15000)
        page.add_init_script("if(location.protocol!=='about:'){localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");localStorage.setItem('core10.language','BN')}")
        page.on('pageerror',lambda e:errors.append(str(e)))
        return page
    def api(actor,op,body):
        reply=browser.contexts[0].request.post(origin+'/api/v1/workspace/'+op,data=json.dumps(dict(tenant_id=info['tenant'],scope_id=info['scope'],**body)),
            headers={'authorization':'Bearer '+info['users'][actor]['token'],'content-type':'application/json'})
        assert reply.status==200,(op,reply.status,reply.text())
        return reply.json()
    def approve(request):
        for reviewer in ('rev1','rev2'):
            r=next(x for x in api(reviewer,'reviews',{})['rows'] if x['id']==request)
            api(reviewer,'review_approve',dict(idempotency_key='ready-'+reviewer+request,input=dict(request_id=request,expected_request_version=int(r['request_version']),
                review_stage_key=r['stage_key'],request_payload_hash=r['request_payload_hash'],route_version_id=r['route_version_id'],stage_assignment_id=r['stage_assignment_id'],reason='Synthetic check'))) 
    def send(page,op):
        with page.expect_response(origin+'/api/v1/workspace/'+op) as sent: page.locator('.ap-sheet form [type=submit]').click()
        assert sent.value.status==200,sent.value.text()
        return sent.value.json()['receipt']
    def shape(page,shot):
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),(shot,width)
            if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{width}.png'),full_page=width==390)
        page.set_viewport_size(dict(width=390,height=844))
    page=person('treasurer')
    money=lambda op,record='':origin+'/#/o/money/O22/'+info['tenant']+'/f/'+op+record
    f=lambda name:page.locator('#ap-input-'+name)
    tomorrow=lambda text:timedelta(hours=23)<datetime.fromisoformat(text).replace(tzinfo=dhaka)-datetime.now(timezone.utc)<timedelta(hours=25)

    # Money put aside: the line of the budget follows the budget, the wait for a yes is a day, both can be changed.
    page.goto(money('request_reserve_approval'))
    f('budget_envelope_id').wait_for()
    f('budget_envelope_id').select_option(info['b04']['budget'])
    assert f('purpose_ref').input_value()==info['b04']['budget']
    assert tomorrow(f('valid_until').input_value()),f('valid_until').input_value()
    expect(page.locator('label[for=ap-input-valid_until]')).to_have_text(said('ap.askUntil')+' · '+said('ap.dhaka'))
    expect(page.locator('.ap-sheet fieldset:visible')).to_have_count(2)          # no empty part of the form
    f('amount').fill('৫০')
    last=(datetime.now(dhaka)+timedelta(days=20)).strftime('%Y-%m-%dT18:30')
    f('commitment_until').fill(last)
    shape(page,'ask-reserve')
    asked=send(page,'request_reserve_approval')['approval_request_id']
    approve(asked)
    page.goto('about:blank'); page.goto(money('reserve_headroom','/'+asked))
    facts=page.locator('.ap-sheet .ap-desk-facts')
    expect(facts).to_contain_text(said('ws.field.commitment_until'))
    # The hour that was written is the hour that was approved: in Dhaka, whatever the phone's clock says.
    expect(facts).to_contain_text('১৮:৩০')
    for name in ('budget_envelope_id','commitment_until','amount'): expect(f(name)).to_have_count(0)
    assert f('purpose_ref').input_value()==info['b04']['budget']
    shape(page,'do-reserve')
    send(page,'reserve_headroom')
    # Done once: the same address says so and offers nothing to send.
    page.goto('about:blank'); page.goto(money('reserve_headroom','/'+asked))
    expect(page.locator('.ap-nothing')).to_contain_text(said('ap.none.gone'))
    expect(page.locator('.ap-sheet form')).to_have_count(0)

    # A limit for a customer, once without and once with a last day.
    for n,end in enumerate((None,(datetime.now(dhaka)+timedelta(days=90)).strftime('%Y-%m-%dT09:00'))):
        page.goto('about:blank'); page.goto(money('request_credit_approval'))
        f('party_id').wait_for()
        f('party_id').select_option(info['b04']['party'])
        # A customer is known by the name. That they are active and when they were added is not said in the list.
        assert re.fullmatch('[০-৯]+ · Synthetic Wholesale Ltd',f('party_id').locator('option:checked').inner_text()),f('party_id').locator('option:checked').inner_text()
        f('credit_limit').fill(str(2000+n))
        f('currency').select_option('*'); page.locator('#ap-other-currency').fill('XTS')
        f('valid_from').fill((datetime.now(dhaka)+timedelta(days=30+n)).strftime('%Y-%m-%dT10:00'))
        if end: f('valid_to').fill(end)
        asked=send(page,'request_credit_approval')['approval_request_id']
        approve(asked)
        page.goto('about:blank'); page.goto(money('publish_credit_policy','/'+asked))
        expect(facts).to_contain_text('Synthetic Wholesale Ltd')
        expect(facts).to_contain_text(said('ws.field.valid_from'))
        expect(facts.locator('dt',has_text=re.compile('^'+re.escape(said('ws.field.valid_to'))+'$'))).to_have_count(1 if end else 0)
        expect(page.locator('.ap-sheet form input:visible, .ap-sheet form select:enabled')).to_have_count(0)
        if end: shape(page,'do-credit')
        send(page,'publish_credit_policy')
    page.close()
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-ready-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_ready')
        psql(run_pg.migration_sql(Path('migrations')),db='app_ready')
        server=subprocess.Popen(['node','ui/tests/ui-live-server.mjs',str(sock),'app_ready'],env=dict(PATH=os.environ['PATH'],HOME=tmp,PGPASSFILE=os.devnull),
                                stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            info=json.loads(server.stdout.readline())
            with sync_playwright() as engine:
                browser=engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'))
                exercise(info,browser)
                browser.close()
        finally:
            server.stdin.close()
            server.wait(timeout=20)
    finally:
        subprocess.run([*run_pg.docker,'stop','--time','20',cid],env=run_pg.env,capture_output=True,check=True)
`],{stdio:['ignore','inherit','inherit']});
});
