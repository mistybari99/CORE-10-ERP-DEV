// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {balancedLines} from '../src/ops-ledger.ts';

if(process.argv.length===2)test('E1 validates both sides after per-line conversion without float rounding',()=>{
  const line={account_id:'a',business_id:'b',site_id:'s',currency:'BDT',fx_rate:'1',transaction_amount:'9007199254740993.00000001'};
  const debit={...line,side:'DEBIT'},credit={...line,side:'CREDIT'};
  const valid=x=>balancedLines([debit,{...credit,...x}],v=>typeof v==='string');
  assert.ok(valid({}));
  for(const transaction_amount of ['9007199254740993','0','1e8',1,'-1'])assert.equal(valid({transaction_amount}),false);
  assert.equal(valid({side:'DEBIT'}),false);
  const large={transaction_amount:'9'.repeat(26),fx_rate:'9'.repeat(26)};
  assert.equal(balancedLines([{...debit,...large},{...credit,...large}],()=>true),false);
});
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('E1 application permissions, atomic rollback and deferred journal balance',()=>{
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
        subprocess.run(['node','tests/app-journal-admission.test.mjs',str(sock),'app_ledger'],check=True)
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
    const first=await site('ONE');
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
    // The route refuses both by their own hold key before any database call: nothing is counted as changed below.
    for(const op of ['b04_post_journal','b04_reverse_journal']){
      const refusal=await call('maker',op,body,{idempotency_key:key('held')});
      assert.equal(refusal.status,403);
      assert.equal(refusal.body.code,'held');
      assert.equal(refusal.body.reason,'POSTING_NOT_ADMITTED');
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
    console.log(JSON.stringify({ledger:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
