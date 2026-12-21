// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validReport} from '../web/app-main.js';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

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
    const [{dr,cr}]=await admin`SELECT api._publish_synthetic_account(${A.T},${entity},'1000','ASSET',null) AS dr,
      api._publish_synthetic_account(${A.T},${entity},'WH-123','INCOME',null) AS cr`;
    const [{id:occurrence}]=await admin`SELECT id FROM ops.occurrence WHERE tenant_id=${A.T} ORDER BY created_at DESC LIMIT 1`;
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
    console.log(JSON.stringify({ledger:'pass',journalLines:6,siteLines:4,siteAccounts:2}));
  } finally { await w.end(); await admin.end(); }
}
