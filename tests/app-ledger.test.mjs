// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validReport} from '../web/app-main.js';

import test from 'node:test';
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
    // 4 visible lines plus 247 balanced pairs, then one line in this site
    // per split journal. Equal posting instants exercise deterministic ties.
    const pair=(other)=>[['DEBIT',dr,first],['CREDIT',cr,other]].map(([side,account_id,site_id])=>
      ({side,account_id,business_id:business,site_id,transaction_amount:'1',currency:'USD',fx_rate:'2'}));
    await admin`SELECT api._post_native_journal(${A.T},${entity},${occurrence},'Synthetic','boundary.'||n,
      ${policy},now(),${admin.json(pair(first))}) FROM generate_series(1,247) n`;
    async function split(n,at=null) {
      await admin`SELECT api._post_native_journal(${A.T},${entity},${occurrence},'Synthetic',${'split.'+n},
        ${policy},coalesce(${at}::timestamptz,now()),${admin.json(pair(second))})`;
    }
    let firstPage;
    for(const count of [499,500,501]) {
      await split(count);
      const response=await call('maker','journals',input);
      assert.equal(response.status,200,JSON.stringify(response.body).slice(0,120));
      firstPage=response.body;
      assert.equal(firstPage.rows.length,Math.min(500,count));
      assert.equal(firstPage.complete,count<=500);
      assert.equal(firstPage.next_page,count>500?1:null);
      assert.equal(validReport(firstPage,{screen:'B42',business,level:'s',site:first},A.T),true);
    }
    const {snapshot,as_of}=firstPage;
    const pinned={...input,as_of,snapshot};
    const next={...pinned,page:firstPage.next_page};
    assert.equal((await call('maker','journals',{...input,page:1})).status,400);
    assert.equal((await call('maker','journals',{...input,snapshot})).status,400);
    assert.equal((await call('maker','journals',{...pinned,from_at:'2099-01-01T00:00:00Z'})).status,422);
    assert.equal((await call('staff','journals',next)).status,403);
    assert.equal((await call('maker','journals',next,{tenant_id:B.T,scope_id:B.R})).status,403);
    assert.equal((await call('maker','journals',{...next,site_id:second})).status,409);
    await post(first,'newer','9');
    const tail=await call('maker','journals',next);
    assert.equal(tail.status,200,JSON.stringify(tail.body));
    assert.equal(tail.body.complete,false);
    assert.equal(tail.body.next_page,null);
    assert.equal(tail.body.snapshot,snapshot);
    const joined=[...firstPage.rows,...tail.body.rows];
    assert.equal(joined.length,501);
    assert.equal(new Set(joined.map(row=>row.document_label+'/'+row.account_label)).size,501);
    const trial=await call('maker','trial_balance',pinned);
    assert.equal(trial.status,200);
    assert.equal(trial.body.snapshot,snapshot);
    for(const row of trial.body.rows)for(const side of ['debit','credit'])
      assert.equal(sum([row],side),sum(joined.filter(l=>l.account_label===row.account_label),side));
    const interval=await call('maker','journals',{...input,from_at:as_of});
    assert.equal(interval.body.rows.length,2);
    await split('late',as_of);
    for(const op of ['journals','trial_balance']){
      const stale=await call('maker',op,next);
      assert.equal(stale.status,409);
      assert.equal(stale.body.reason,'REPORT_CHANGED');
      assert.equal(stale.body.rows,undefined);
    }
    assert.equal((await call('maker','journals',{...input,from_at:as_of,as_of})).body.rows.length,1);
    // A legitimate split can repeat the same account and amount. Preserve
    // every visible line, even when the underlying line numbers have gaps.
    const instant=async()=> (await admin`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS stamp`)[0].stamp;
    const start=await instant();
    const splitLines=[...pair(second),...pair(second)];
    const [{original}]=await admin`SELECT api._post_native_journal(${A.T},${entity},${occurrence},
      'Synthetic','split.original',${policy},${start},${admin.json(splitLines)}) AS original`;
    const end=await instant();
    const reverse=async()=> (await admin`SELECT api._post_native_journal(${A.T},${entity},${occurrence},
      'Synthetic','split.reverse',${policy},${end},NULL,${original}) AS reversal`)[0].reversal;
    const reversal=await reverse();
    assert.equal(await reverse(),reversal);
    const window={...input,from_at:start,as_of:end};
    const linked=await call('maker','journals',window);
    assert.equal(linked.status,200,JSON.stringify(linked.body));
    assert.equal(linked.body.rows.length,4);
    assert.equal(linked.body.complete,true);
    assert.equal(validReport(linked.body,{screen:'B42',business,level:'s',site:first},A.T),true);
    const [mirror,again,source,repeat]=linked.body.rows;
    assert.deepEqual(linked.body.rows.map(l=>l.visible_line_no),[1,2,1,2]);
    assert.equal(mirror.document_label,again.document_label);
    assert.equal(source.document_label,repeat.document_label);
    assert.notEqual(mirror.document_label,source.document_label);
    for(const l of [mirror,again]){
      assert.equal(l.is_reversal,true);
      assert.equal(l.reversal_of_label,source.document_label);
      assert.equal(l.reversed_by_label,null);
      assert.equal(l.credit,source.debit);
    }
    for(const l of [source,repeat]){
      assert.equal(l.is_reversal,false);
      assert.equal(l.reversed_by_label,mirror.document_label);
      assert.equal(l.reversal_of_label,null);
    }
    for(const hidden of [original,reversal,second])assert.ok(!JSON.stringify(linked.body).includes(hidden));
    const single=async at=>(await call('maker','journals',{...window,from_at:at,as_of:at})).body.rows;
    const before=await single(start),after=await single(end);
    assert.equal(before.length,2);
    assert.equal(after.length,2);
    assert.ok(before.every(l=>!l.is_reversal&&l.reversed_by_label===null));
    assert.ok(after.every(l=>l.is_reversal&&l.reversal_of_label===null));
    const net=await call('maker','trial_balance',{...window,snapshot:linked.body.snapshot});
    assert.equal(net.body.rows.length,1);
    assert.equal(net.body.rows[0].credit,net.body.rows[0].debit);
    for(const k of ['debit','credit'])assert.equal(sum(net.body.rows,k),sum(linked.body.rows,k));
    assert.ok(!Object.hasOwn(net.body.rows[0],'is_reversal'));
    assert.equal((await call('staff','journals',window)).status,403);
    // BT-R2-01 scale and scope counts, independently generated amounts.
    // The expected book comes from the inputs, never from the returned pages.
    const sites=[first,second,await site('HUB'),await site('TRANSIT')];
    const widths=[8,8,14,3], offsets=[0,8,7,0];
    const accounts=await admin`SELECT n::text AS code,
      api._publish_synthetic_account(${A.T},${entity},n::text,'ASSET',null) AS id
      FROM generate_series(7100,7120) n ORDER BY n`;
    const expected=[];
    const from_at=await instant();
    for(let base=0;base<1946;base+=100){
      const batch=[];
      for(let n=base;n<Math.min(base+100,1946);n++){
        const i=n%4, site_id=sites[i];
        const lines=['DEBIT','CREDIT'].map((side,k)=>{
          const account=accounts[offsets[i]+(Math.floor(n/4)+k)%widths[i]];
          const amount=BigInt(n+1)*200000000n;
          expected.push({site_id,code:account.code,debit:k?0n:amount,credit:k?amount:0n});
          return {side,account_id:account.id,business_id:business,site_id,
            transaction_amount:String(n+1),currency:'USD',fx_rate:'2'};
        });
        batch.push({slot:'period.'+n,lines});
      }
      await admin`SELECT api._post_native_journal(${A.T},${entity},${occurrence},'Synthetic',
        entry->>'slot',${policy},now(),entry->'lines') FROM jsonb_array_elements(${admin.json(batch)}::jsonb) entry`;
    }
    const asOf=await instant();
    const period={business_id:business,from_at,as_of:asOf};
    const observed=[], identities=new Set();
    let pin;
    for(let page=0;page<8;page++){
      const r=await call('maker','journals',{...period,page,...(page?{snapshot:pin}:{})});
      assert.equal(r.status,200);
      if(!page)pin=r.body.snapshot;
      assert.equal(r.body.snapshot,pin);
      assert.equal(r.body.page,page);
      assert.equal(r.body.next_page,page===7?null:page+1);
      assert.equal(r.body.rows.length,page===7?392:500);
      for(const line of r.body.rows){
        identities.add(line.document_label+'/'+line.visible_line_no);
        assert.equal(line.currency,'BDT');
        observed.push({site_id:line.site_id,code:line.account_label,
          debit:sum([line],'debit'),credit:sum([line],'credit')});
      }
    }
    assert.equal(identities.size,3892);
    const order=(a,b)=>Number((a.debit-b.debit)||(a.credit-b.credit));
    assert.deepEqual(observed.sort(order),expected.sort(order));
    for(const [i,site_id] of [undefined,...sites].entries()){
      const scope=site_id?{site_id}:{snapshot:pin};
      const t=await call('maker','trial_balance',{...period,...scope});
      assert.equal(t.status,200);
      assert.equal(t.body.complete,true);
      const scoped=expected.filter(l=>!site_id||l.site_id===site_id);
      const codes=new Set(scoped.map(l=>l.code));
      assert.equal(codes.size,[21,...widths][i]);
      for(const row of t.body.rows){
        assert.ok(codes.delete(row.account_label));
        assert.equal(row.site_id,site_id??null);
        assert.equal(row.currency,'BDT');
        const lines=scoped.filter(l=>l.code===row.account_label);
        for(const side of ['debit','credit'])
          assert.equal(sum([row],side),lines.reduce((v,l)=>v+l[side],0n));
      }
      assert.equal(codes.size,0);
    }
    console.log(JSON.stringify({ledger:'pass',periodLines:identities.size,journalLines:6,siteLines:4,siteAccounts:2}));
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
