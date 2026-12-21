// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validReport} from '../web/app-main.js';

import test from 'node:test';
import {balancedLines} from '../src/ops-reports.ts';

if(process.argv.length===2)test('E1 validates both sides after per-line conversion without float rounding',()=>{
  const line={account_id:'a',business_id:'b',site_id:'s',currency:'BDT',fx_rate:'1',transaction_amount:'9007199254740993.00000001'};
  const debit={...line,side:'DEBIT'},credit={...line,side:'CREDIT'};
  const valid=x=>balancedLines([debit,{...credit,...x}],v=>typeof v==='string');
  assert.ok(valid({}));
  for(const transaction_amount of ['9007199254740993','0','1e8',1,'-1'])assert.equal(valid({transaction_amount}),false);
  assert.equal(valid({side:'DEBIT'}),false);
});
import {createRestrictedLifecycle,createRestrictedRootQueries} from '../src/restricted-runtime-postgres.ts';
import {createApp} from '../src/server.ts';
import {execFileSync,spawn} from 'node:child_process';

if (process.argv.length===2) {
  test('R2 signed Owner journal and trial balance agree by site, staff and tenant boundaries hold',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-ledger-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_ledger')
        psql(run_pg.migration_sql(Path('migrations')),db='app_ledger')
        subprocess.run(['node','tests/app-ledger.test.mjs',str(sock),'app_ledger'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.ledger,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','staff',...ROUTE_MEMBERS];
  const H=await uiHarness('r2',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();
    const fixture=moneyFixtures(H,A);
    const {PublishBudget:policy}=await fixture.routeMoney(['PublishBudget']);
    const {business}=await H.profileCatalog(A,'ledger');
    const [{entity_id:entity}]=await admin`SELECT entity_id FROM org.business_entity WHERE tenant_id=${A.T} AND business_id=${business}`;
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    await A.grant('owner','CreateSite');
    async function site(code) {
      const r=await call('owner','create_site',{business_id:business,site_name:'Synthetic '+code,site_kind:'SHOP',
        site_code:code,effective_from:new Date().toISOString()},{idempotency_key:key(code)});
      assert.equal(r.status,200,JSON.stringify(r.body));
      return r.body.receipt.site_id;
    }
    const first=await site('ONE'), second=await site('TWO');
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const [{dr,cr}]=await admin`SELECT api._publish_synthetic_account(${A.T},${entity},'T01','ASSET',null) AS dr,
      api._publish_synthetic_account(${A.T},${entity},'WH-123','INCOME',null) AS cr`;
    const [{id:occurrence}]=await admin`SELECT id FROM ops.occurrence WHERE tenant_id=${A.T} ORDER BY created_at DESC LIMIT 1`;
    const line=(account_id,side,transaction_amount)=>({account_id,side,transaction_amount,
      business_id:business,site_id:first,currency:'USD',fx_rate:'2'});
    const unbalanced=[line(dr,'DEBIT','100'),line(cr,'CREDIT','99.99999999')];
    const body={entity_id:entity,period_id:entity,posting_basis_id:occurrence,posting_basis_digest:'0'.repeat(64),
      lines:unbalanced,evidence_ids:[],review_id:occurrence};
    const counts=async()=>[...(await admin`SELECT (SELECT count(*) FROM fin.journal) j,
      (SELECT count(*) FROM fin.journal_line) l,(SELECT count(*) FROM org.site) sites,
      (SELECT count(*) FROM ops.command_receipt) receipts,(SELECT count(*) FROM aud.audit_record) audit`)];
    const before=await counts();
    // Public writers are still HELD at 113. Never grant the application access to the private engine.
    for(const op of ['b04_post_journal','b04_reverse_journal']){
      const refusal=await call('maker',op,body,{idempotency_key:key('held')});
      assert.equal(refusal.status,403);
      assert.match(refusal.body.reason,/NOT_ADMITTED/);
    }
    const postBad=tx=>tx`SELECT * FROM api.post_journal(${H.S('owner')},${A.T},${tx.json(body)},${key('bad')})`;
    await assert.rejects(H.as('owner',postBad),{code:'55000',message:/POSTING_NOT_ADMITTED/});
    await assert.rejects(H.as('owner',tx=>tx`SELECT api._post_native_journal(${A.T},${entity},${occurrence},
      'Synthetic','private',${policy},now(),${tx.json(unbalanced)})`),{code:'42501'});
    // Verify rollback with a real application write before the failed command.
    let staged;
    await assert.rejects(H.as('owner',async tx=>{
      const [created]=await tx`SELECT * FROM api.command_create_site(${H.S('owner')},${A.T},${A.R},${business},
        'Synthetic rollback','SHOP',clock_timestamp(),'ROLLBACK',${key('site')})`;
      staged=created.site_id;
      return postBad(tx);
    }),{code:'55000',message:/POSTING_NOT_ADMITTED/});
    assert.ok(staged);
    assert.equal((await admin`SELECT id FROM org.site WHERE id=${staged}`).length,0);
    // The engine itself must refuse the imbalanced pair at COMMIT, even when called by its fixture owner.
    await assert.rejects(admin.begin(tx=>tx`SELECT api._post_native_journal(${A.T},${entity},${occurrence},
      'Synthetic','unbalanced',${policy},now(),${tx.json(unbalanced)})`),{code:'23514',message:'journal_unbalanced'});
    assert.deepEqual(await counts(),before);
    async function post(site_id,slot,amount,future=false) {
      const lines=[['DEBIT',dr],['CREDIT',cr]].map(([side,account_id])=>({side,account_id,business_id:business,site_id,
        transaction_amount:amount,currency:'USD',fx_rate:'2'}));
      await admin`SELECT api._post_native_journal(${A.T},${entity},${occurrence},'Synthetic',${slot},${policy},now()+(${future?1:0}::int * interval '1 day'),${admin.json(lines)})`;
    }
    const input={business_id:business,site_id:first};
    assert.deepEqual((await call('maker','journals',input)).body.rows,[]);
    await post(first,'a','9007199254740993.01');
    await post(first,'b','0.02');
    await post(second,'c','5');
    const [{id:leaf}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND site_id=${first} AND scope_kind='SITE'`;
    await post(first,'future','1',true);
    const reports={};
    for(const [op,screen] of [['journals','B42'],['trial_balance','B46']]) {
      const r=await call('maker',op,input);
      assert.equal(r.status,200,JSON.stringify(r.body));
      assert.equal(validReport(r.body,{screen,business,level:'s',site:first},A.T),true);
      assert.equal(r.body.complete,true);
      assert.ok(r.body.rows.every(row=>row.currency==='BDT' && row.site_id===first));
      reports[op]=r.body.rows;
      assert.deepEqual((await call('maker',op,input,{scope_id:leaf})).body.rows,r.body.rows);
      assert.equal((await call('maker',op,{business_id:business,site_id:second},{scope_id:leaf})).status,403);
      assert.equal((await call('staff',op,input)).status,403);
      assert.equal((await call('outsider',op,input)).status,403);
      assert.equal((await call('maker',op,input,{tenant_id:B.T,scope_id:B.R})).status,403);
      assert.equal((await call('maker',op,{...input,business_id:B.T})).status,403);
      assert.equal((await call('maker',op,{})).status,400);
    }
    assert.equal(reports.journals.length,4);
    assert.equal(reports.trial_balance.length,2);
    const all=await call('maker','journals',{business_id:business});
    assert.equal(all.body.rows.length,6);
    const total=(await call('maker','trial_balance',{business_id:business})).body;
    assert.equal(total.rows.length,2);
    assert.ok(total.rows.every(row=>row.site_id===null));
    const sum=(rows,k)=>rows.reduce((total,r)=>total+BigInt(r[k].replace('.','')),0n);
    for(const side of ['debit','credit']) {
      assert.equal(sum(total.rows,side),sum(all.body.rows,side));
      assert.equal(sum(reports.journals,side),1801439850948198606000000n);
      for(const row of reports.trial_balance)
        assert.equal(sum([row],side),sum(reports.journals.filter(l=>l.account_label===row.account_label),side));
    }
    await verifyLedgerScreens(H,business);
    console.log(JSON.stringify({ledger:'pass',journalLines:6,siteLines:4,siteAccounts:2}));
  } finally { await w.end(); await admin.end(); }
}

// Open the shipped app with a synthetic Owner session. Every POST goes to the
// production request handler on loopback, including the RELEASED_ONLY probe.
async function verifyLedgerScreens(H,business) {
  const {w,verify,trust}=H;
  const token=await H.token('maker'),subject=H.S('maker');
  const auth={getUser:async jwt=>({data:{user:jwt===token?{id:subject,is_anonymous:false}:null},error:null})};
  const queries={...createRestrictedRootQueries(w),registered:async id=>id===subject&&w.begin(async tx=>{
    await tx`SELECT api.bind_subject(${token})`;
    const [row]=await tx`SELECT api.session_registered(${id}) AS ok`;
    return row.ok;
  })};
  const lifecycle=createRestrictedLifecycle(w,verify,undefined,{bindSubject:true});
  const app=createApp({sql:w,trust,auth,queries,browserAuth:{url:'/auth/v1'}},{
    workspaces:authorization=>lifecycle.workspaces(authorization),
    workspaceConsole:createWorkspaceConsole(w,verify,{visibility:'RELEASED_ONLY'})
  });
  await new Promise((resolve,reject)=>app.once('error',reject).listen(0,'127.0.0.1',resolve));
  try {
    const child=spawn('python3',['-c',String.raw`
import json, os, sys
from playwright.sync_api import sync_playwright, expect
info=json.load(sys.stdin)
origin=info['origin']
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport={'width':390,'height':844})
    page.set_default_timeout(15000)
    page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    user=dict(id=info['subject'],aud='authenticated',app_metadata={},user_metadata={},created_at='2026-01-01T00:00:00Z')
    session=dict(access_token=info['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,
                 refresh_token='synthetic-not-used',user=user)
    page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");"+
                         "localStorage.setItem('core10.language','BN');")
    page.goto(origin+'/#/o')
    expect(page.locator('.ap-tiles').first).to_be_visible(timeout=15000)
    for path,op,count,amount in [('money/B42','journals',6,'18014398509481986.02000000'),
                                 ('reports/B46','trial_balance',2,'18014398509481996.06000000')]:
        with page.expect_response(origin+'/api/v1/workspace/'+op) as observed:
            page.goto(origin+'/#/b/'+info['business']+'/'+path)
        assert observed.value.status==200
        assert observed.value.request.post_data_json['input']=={'business_id':info['business']}
        assert len(observed.value.json()['rows'])==count
        expect(page.locator('.ap-report-row')).to_have_count(count)
        expect(page.locator('.ap-company')).to_contain_text('চালু')
        numbers=page.locator('.ap-report-row .ap-balances strong').all_inner_texts()
        normalized=[n.translate(str.maketrans('০১২৩৪৫৬৭৮৯','0123456789')).replace(',','').replace('৳','').strip() for n in numbers]
        assert normalized.count(amount)==2, normalized
    browser.close()
`],{stdio:['pipe','inherit','inherit']});
    const done=new Promise((resolve,reject)=>{
      child.once('error',reject);
      child.once('exit',code=>code===0?resolve():reject(new Error('Ledger browser failed: '+code)));
    });
    child.stdin.end(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port,business,
      token,subject}));
    await done;
  } finally { await new Promise(resolve=>app.close(resolve)); }
}
