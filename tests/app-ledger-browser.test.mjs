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
    execFileSync('python3',['ui/tests/app_ledger.py'],{stdio:['ignore','pipe','inherit']});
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
