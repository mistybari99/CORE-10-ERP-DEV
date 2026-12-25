import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {APP_LEDGER_SCREENS,ledgerPage} from '../web/app-main.js';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';
import {composeRuntime} from '../src/runtime.ts';
import {createApp} from '../src/server.ts';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures,ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';

if (process.argv[2]==='ledger-fixture') {
  await serve(process.argv[3],process.argv[4]);
} else {
  test('B42/B46 only move between pages of the same report',()=>{
    assert.deepEqual(APP_LEDGER_SCREENS.map(s=>[s.id,s.read]),[['B42','journals'],['B46','trial_balance']]);
    const input={business_id:'a',site_id:'b',page:1,as_of:'2026-12-23T02:01:00.000001Z',snapshot:'f'.repeat(64)};
    const ok={...input,rows:[{}],next_page:null,complete:false};
    assert.equal(ledgerPage(ok,input).page,1);
    const legacy={rows:[{}],complete:true,as_of:'2026-12-23T00:00:00Z'};
    const scope={business_id:'a',site_id:'b'};
    const from_at='2026-10-01T00:00:00.000Z';
    assert.equal(ledgerPage(legacy,scope),null);
    assert.equal(ledgerPage(legacy,{...scope,from_at}),false);
    assert.equal(ledgerPage(legacy,{...scope,as_of:from_at}),false);
    const first={...legacy,...scope,page:0,next_page:null,snapshot:input.snapshot};
    assert.equal(ledgerPage(first,{...scope,from_at}),false);
    assert.equal(ledgerPage({...first,from_at:'2026-10-01T00:00:00.000001Z'},{...scope,from_at}),false);
    assert.equal(ledgerPage({...first,from_at:'2026-10-01T06:00:00+06:00'},{...scope,from_at}).page,0);
    for (const change of [{as_of:'2026-12-23T02:01:00.000002Z'},{business_id:'z'},{site_id:null},
      {snapshot:'e'.repeat(64)},{complete:true},{rows:[]},{page:0},{next_page:1},{next_page:3}])
      assert.equal(ledgerPage({...ok,...change},input),false);
  });
  if (CONSOLE_OPS.journals || CONSOLE_OPS.trial_balance) test('R2 signed scoped report, clock, reversal, continuation and stale restart',()=>{
    execFileSync('python3',['-c',String.raw`
from pathlib import Path
from datetime import date, timedelta
import json, os, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright, expect


def exercise(browser,p):
    info=json.loads(p.stdout.readline())
    origin=info['origin']
    def shot(page,name):
        if os.getenv('APP_SHOTS'):
            page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/(name+'.png')))
    page=browser.new_page(viewport=dict(width=390,height=844))
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    session=dict(access_token=info['token'],token_type='bearer',expires_in=3600,expires_at=4102444800,
        refresh_token='synthetic-not-used',user=dict(id=info['subject'],aud='authenticated',app_metadata={},user_metadata={},is_anonymous=False))
    page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");localStorage.setItem('core10.language','EN')")
    base=origin+'/#/b/'+info['business']+'/s/'+info['site']+'/'
    endpoint=origin+'/api/v1/workspace/'
    scope={'business_id':info['business'],'site_id':info['site']}
    page.goto(origin+'/#/o')
    page.wait_for_selector('.ap-tiles')
    report=page.locator('.ap-report')
    rows=report.locator('.ap-report-row')
    for route,op,count in [('reports/B46','trial_balance',2),('money/B42','journals',25)]:
        with page.expect_response(endpoint+op) as company:
            page.goto(origin+'/#/b/'+info['business']+'/'+route)
        assert company.value.status==200 and company.value.request.post_data_json['input']==dict(business_id=info['business'])
        report.locator('.ap-ledger-sites summary').click()
        with page.expect_response(endpoint+op) as reply:
            report.locator('.ap-ledger-sites a').click()
        expect(page).to_have_url(base+route)
        assert reply.value.status==200 and reply.value.request.post_data_json['input']==scope
        expect(rows).to_have_count(count)
        if op=='journals':
            expect(report).to_contain_text('Ledger date (may differ in Dhaka)')
            expect(report).to_contain_text('Reverses')
            expect(report).to_contain_text('Reversed by')
        for lang in ('BN','ENG_BNG','EN'):
            if page.input_value('#language')!=lang:
                with page.expect_response(endpoint+op):
                    page.select_option('#language',lang)
                expect(rows).to_have_count(count)
            for w in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=w,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                assert report.evaluate("e=>[...e.querySelectorAll('button,summary,input')].every(b=>!b.offsetHeight || b.offsetHeight>=44)")
                assert all(v not in report.inner_text() for v in (info['business'],info['site'],'UTC',reply.value.json()['snapshot']))
                if w in (390,1280):
                    screen=route.split('/')[1]
                    shot(page,f'{screen}-{lang}-{w}')
    with page.expect_response(endpoint+'journals') as first:
        report.locator('.ap-again').click()
    snapshot=first.value.json()
    assert snapshot['next_page']==1 and len(snapshot['rows'])==500
    with page.expect_response(endpoint+'journals') as tail:
        report.get_by_role('button',name='Next page').click()
    assert tail.value.request.post_data_json['input']==dict(scope,page=1,snapshot=snapshot['snapshot'],as_of=snapshot['as_of'])
    expect(rows).to_have_count(2)
    with page.expect_response(endpoint+'journals') as back:
        report.get_by_role('button',name='Previous page').click()
    assert back.value.json()['snapshot']==snapshot['snapshot']
    expect(rows).to_have_count(25)
    p.stdin.write('late\n')
    p.stdin.flush()
    assert p.stdout.readline().strip()=='posted'
    with page.expect_response(endpoint+'journals') as stale:
        report.get_by_role('button',name='Next page').click()
    assert stale.value.status==409 and stale.value.json()['reason']=='REPORT_CHANGED'
    expect(report).to_contain_text('report changed')
    expect(rows).to_have_count(0)
    with page.expect_response(endpoint+'journals') as fresh:
        report.locator('[role=alert] button').click()
    assert fresh.value.request.post_data_json['input']==scope
    assert fresh.value.json()['snapshot']!=snapshot['snapshot']
    report.locator('summary').click()
    report.locator('#ap-from').fill('2020-01-02T06:00')
    report.locator('#ap-until').fill('2020-01-01T06:00')
    report.locator('[type=submit]').click()
    expect(report).to_contain_text('Check the start')
    report.locator('#ap-from').fill('2020-01-01T06:00')
    with page.expect_response(endpoint+'journals') as period:
        report.locator('[type=submit]').click()
    assert period.value.request.post_data_json['input']==dict(scope,from_at='2020-01-01T00:00:00.000Z',as_of='2020-01-01T00:00:00.000Z')
    assert period.value.status==200
    expect(rows).to_have_count(0)
    # One journal posted at 00:30 Dhaka has the previous ledger date. Both
    # reports must use the selected instant, including across locale redraws.
    ledger_day=info['boundary'][:10]
    local_day=str(date.fromisoformat(ledger_day)+timedelta(days=1))
    start=local_day+'T00:00'
    cutoff=local_day+'T00:30'
    for route,op in [('money/B42','journals'),('reports/B46','trial_balance')]:
        if op=='trial_balance':
            with page.expect_response(endpoint+op) as other:
                page.goto(base+route)
            assert other.value.request.post_data_json['input']==scope
            report.locator('summary').click()
            expect(report.locator('#ap-from')).to_have_value('')
        report.locator('#ap-from').fill(start)
        report.locator('#ap-until').fill(local_day+'T00:29:59')
        with page.expect_response(endpoint+op) as early:
            report.locator('[type=submit]').click()
        assert early.value.status==200 and early.value.json()['rows']==[]
        report.locator('#ap-until').fill(cutoff)
        with page.expect_response(endpoint+op) as window:
            report.locator('[type=submit]').click()
        filtered=dict(scope,from_at=ledger_day+'T18:00:00.000Z',as_of=ledger_day+'T18:30:00.000Z')
        assert window.value.request.post_data_json['input']==filtered
        expect(rows).to_have_count(2)
        if op=='journals':
            assert {x['posted_on'] for x in window.value.json()['rows']}=={ledger_day}
            expect(rows.first).to_contain_text('Ledger date (may differ in Dhaka)')
        # Editing a date does not apply it. Changing language cannot expand
        # the report to all dates or erase the unsubmitted time.
        report.locator('#ap-until').fill(local_day+'T00:31')
        for lang in ('BN','ENG_BNG','EN'):
            with page.expect_response(endpoint+op) as relocalized:
                page.select_option('#language',lang)
            assert relocalized.value.request.post_data_json['input']==filtered
            expect(rows).to_have_count(2)
            expect(report.locator('#ap-from')).to_have_value(start)
            expect(report.locator('#ap-until')).to_have_value(local_day+'T00:31')
            expect(report.locator('#ap-until')).to_be_visible()
            clock=report.locator('.ap-applied-period').inner_text()
            assert ('০০:৩০:০০' if lang=='BN' else '00:30:00') in clock, clock
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert not errors,errors
    page.close()


def run(sock,db):
    with subprocess.Popen(['node','tests/app-ledger-browser.test.mjs','ledger-fixture',str(sock),db],
      text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as p:
        try:
            with sync_playwright() as engine:
                browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
                exercise(browser,p)
                browser.close()
        finally:
            p.stdin.close()
    assert p.returncode==0


sys.path.insert(0, 'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='app-report-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE ui_app_ledger')
        psql(run_pg.migration_sql(Path('migrations')),db='ui_app_ledger')
        run(sock,"ui_app_ledger")
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{stdio:['ignore','pipe','inherit']});
  });
}

async function serve(socketDir,database) {
  const members=['maker','owner','staff',...ROUTE_MEMBERS];
  const H=await uiHarness('r2ui',[...members,'outsider'],{socketDir,database});
  const {admin,w,trust}=H;
  let server;
  try {
    const {A}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();
    const fixture=moneyFixtures(H,A);
    const {PublishBudget:policy}=await fixture.routeMoney(['PublishBudget']);
    const {business}=await H.profileCatalog(A,'ledger');
    const [{entity_id:entity}]=await admin`SELECT entity_id FROM org.business_entity WHERE tenant_id=${A.T} AND business_id=${business}`;
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const [{dr,cr}]=await admin`SELECT api._publish_synthetic_account(${A.T},${entity},'T01','ASSET',null) AS dr,
      api._publish_synthetic_account(${A.T},${entity},'WH-123','INCOME',null) AS cr`;
    const [{id:occurrence}]=await admin`SELECT id FROM ops.occurrence WHERE tenant_id=${A.T} ORDER BY created_at DESC LIMIT 1`;
    const {createWorkspaceConsoleRoute}=await import('../src/workspace-console-route.ts');
    const {createWorkspaceConsole}=await import('../src/workspace-console-postgres.ts');
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,H.verify));
    await A.grant('owner','CreateSite');
    const result=await route({method:'POST',path:'/api/v1/workspace/create_site',authorization:await H.bearer('owner'),
      body:{tenant_id:A.T,scope_id:A.R,idempotency_key:H.key('site'),input:{business_id:business,
        site_name:'Synthetic shop',site_kind:'SHOP',site_code:'ONE',effective_from:new Date().toISOString()}}});
    assert.equal(result.status,200);
    const site=result.body.receipt.site_id;
    // Midnight boundary inside the synthetic business association.
    const boundary=new Date(A.vf);
    boundary.setUTCDate(boundary.getUTCDate()+1);
    boundary.setUTCHours(18,30,0,0);
    const lines=admin.json([['DEBIT',dr],['CREDIT',cr]].map(([side,account_id])=>({side,account_id,business_id:business,site_id:site,
      transaction_amount:'15.25',currency:'USD',fx_rate:'2'})));
    await admin`SELECT api._post_native_journal(${A.T},${entity},${occurrence},'Synthetic','entry.'||n,
      ${policy},CASE WHEN n=1 THEN ${boundary}::timestamptz ELSE now() END,${lines})
      FROM generate_series(1,249) n`;
    const [{original}]=await admin`SELECT api._post_native_journal(${A.T},${entity},${occurrence},'Synthetic','original',${policy},now(),${lines}) AS original`;
    await admin`SELECT api._post_native_journal(${A.T},${entity},${occurrence},'Synthetic','reverse',${policy},now(),NULL,${original})`;
    const token=await H.token('maker'),subject=H.S('maker');
    const auth={getUser:async jwt=>({data:{user:jwt===token?{id:subject,is_anonymous:false}:null},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,
      authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,business,site,token,subject,boundary}));
    for await (const line of createInterface({input:process.stdin})) {
      assert.equal(line,'late');
      await admin`SELECT api._post_native_journal(${A.T},${entity},${occurrence},'Synthetic','late',${policy},now()-interval '1 minute',${lines})`;
      console.log('posted');
    }
  } finally {await server?.close();await Promise.all([admin.end(),w.end()]);}
}
