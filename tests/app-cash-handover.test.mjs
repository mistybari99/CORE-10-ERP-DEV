// Card W4 (lane L2, C10-PURCHASE; H-21.39 (2), K-155 (1), (2)): cash handed over at a shop, for the drawer page (S13). Throwaway synthetic database only; the
// restricted application login. Everything a person does goes through the production route.
//   * the three steps are listed only when the drawer read is deployed too, and nothing but their own fields is taken;
//   * the read names the safes of this shop and no other place; a handover is told to the person whose drawer it is, never as the cash of a running drawer of another;
//   * drawer to safe, safe to drawer, drawer to drawer: one custody row each, no journal, and the count at the end of the day agrees;
//   * a step sent again replays; another fact than the paper says, a paper used twice, too much, another shop, a stranger as the recorder: refused, nothing written;
//   * a safe is no place for goods: a shop with one store and a safe still sells from its store;
//   * who may: the exact grant at the shop, nobody else; HELD without the live synthetic marker.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {salesFixtures,sleep} from './b05-sales-fixtures.mjs';

const STEPS=['open_handover_sheet','register_handover_sheet','b04_record_cash_handover'];
if (process.argv.length===2) {
  test('Each step is listed only when the drawer read is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...STEPS,...(live?['cash_drawers']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of STEPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.cash_drawers?.ops??[],live?STEPS:[]);
    }
  });
  test('Cash goes from a drawer to the safe, back, and to another drawer, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-handover-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_handover')
        psql(run_pg.migration_sql(Path('migrations')),db='app_handover')
        subprocess.run(['node','tests/app-cash-handover.test.mjs',str(sock),'app_handover'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.handover,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','boss','kash','kash2','far','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('ho',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await moneyFixtures(H,A).routeMoney(['RecordCashTender']);
    const F=salesFixtures({...H,seedEvidence:makeFixtures(admin,P.maker).seedEvidence},'app-handover');
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;for(const X of [A,B])await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.owner} WHERE id=${X.T}`;});
    const now=(ms=0)=>new Date(Date.now()+ms).toISOString();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={},X=A)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:X.T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k=key(op))=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));
      const again=await send(who,op,input,scope,k);assert.equal(again.body.status,'REPLAYED',op+' again '+JSON.stringify(again.body));return r.body.receipt;};
    const refused=async(r,status,reason,say='')=>{const x=await r;assert.deepEqual([x.status,x.body.reason],[status,reason],say+' '+JSON.stringify(x.body));};
    const quiet=async fn=>{const c=await H.census();await fn();const d=H.delta(c,await H.census());for(const t of ['pay.cash_custody','fin.journal','pay.tender','ops.command_receipt'])assert.equal(d[t],undefined,t);};

    // ---- one business of two shops; the first has a store room and a safe, the second a safe of its own
    await F.profileVersion();await F.profilesOn();for(const a of ['CreateSite','CreateLocation','ConfigureLocation'])await A.grant('owner',a);
    const E=await F.entity(A);await F.period(A,E,[-1,0,1]);const shop=await F.business(A,E.E,'Synthetic sweets'),S1=await F.site(A,'owner',shop),S2=await F.site(A,'owner',shop),L1=await F.location(A,'owner',S1);
    const safeOf=async(site,code)=>(await admin`SELECT id FROM org.location WHERE tenant_id=${A.T} AND site_id=${site.id} AND location_code=${code}`)[0].id;
    for(const [s,code] of [[S1,'SAFE-1'],[S2,'SAFE-9']])await done('owner','configure_location',{site_id:s.id,location_code:code,location_kind:'SAFE',effective_from:now()},A.R);
    const safe=await safeOf(S1,'SAFE-1'),farSafe=await safeOf(S2,'SAFE-9');
    const cash=await F.account(A,E,'100','ASSET');await F.grantAt(A,'boss','SetAccountRole',E.L);
    const DRAWER=['OpenEvidenceIntent','RegisterCashCountEvidence','ManageCashShift'];
    for(const [k,s] of [['kash',S1],['kash2',S1],['far',S2]])for(const a of DRAWER)await F.grantAt(A,k,a,s.scope);
    for(const [k,s] of [['kash',S1],['far',S2],['boss',S1]])await F.grantAt(A,k,'RecordCashHandover',s.scope);for(const p of ['boss','rev1'])for(const a of DRAWER)await F.grantAt(A,p,a,S1.scope);
    await sleep(400);await done('boss','set_account_role',{entity_id:E.E,role_key:'CASH_ON_HAND',account_id:cash,expected_revision:0,effective_from:now(-200)},E.L);await sleep(300);
    const drawers=async(who='kash',site=S1)=>{const r=await call(who,'cash_drawers',{business_id:shop.id,site_id:site.id},site.scope);assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
    const step=async(who,site,action,counted_amount,more={})=>{const facts={site_id:site.id,custodian_id:P[who],action,actual_at:now(-5),...(counted_amount===undefined?{}:{counted_amount}),currency:'XTS',...more};
      const {intent_id}=await done(who,'open_cash_sheet',{...facts,expires_at:now(3600000)},site.scope),{artifact_id}=await done(who,'register_cash_sheet',{...facts,intent_id,captured_at:now(-1)},site.scope);
      return (await done(who,'b04_manage_cash_shift',{...facts,sheet_id:artifact_id},site.scope)).result_id;};

    // ---- the read: the safe of this shop, not its store room and not the safe of the other shop
    let d=await drawers();assert.deepEqual([d.safes,d.drawers,d.missing],[[{id:safe,location_code:'SAFE-1'}],[],[]]);assert.notEqual(L1,safe);
    const mine=await step('kash',S1,'OPEN','100'),other=await step('kash2',S1,'OPEN','10'),far=await step('far',S2,'OPEN','50');assert.ok(mine&&other&&far);
    // ---- one store beside a safe is still the one to sell from (goods: tests/app-sales.test.mjs)
    const asDefiner=f=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;return f(tx);});
    assert.equal((await asDefiner(tx=>tx`SELECT api._sell_from(${A.T}::uuid,NULL,${S1.id}::uuid) l`))[0].l,L1);
    const give=(from,to,amount,more={})=>({from_custodian_id:from,to_custodian_id:to,amount,currency:'XTS',actual_at:now(-2),...more});
    const paper=async(who,facts,scope=S1.scope)=>{const {intent_id}=await done(who,'open_handover_sheet',{...facts,expires_at:now(3600000)},scope);
      return (await done(who,'register_handover_sheet',{...facts,intent_id,captured_at:now(-1)},scope)).artifact_id;};
    const hand=async(who,facts,scope)=>done(who,'b04_record_cash_handover',{...facts,sheet_id:await paper(who,facts,scope)},S1.scope);
    const day=async id=>(await drawers('kash')).drawers.find(x=>x.cash_shift_id===id);

    // ---- drawer to safe, safe to drawer, drawer to drawer: custody only, no journal
    const before=await H.census();
    const a=give(P.kash,safe,'60.50'),aPaper=await paper('kash',a),got=await done('kash','b04_record_cash_handover',{...a,sheet_id:aPaper},S1.scope);assert.ok(got.result_id);
    await hand('kash',give(safe,P.kash,'5'));await hand('kash',give(P.kash,P.kash2,'20'));
    const delta=H.delta(before,await H.census());assert.equal(delta['pay.cash_custody'],3);assert.equal(delta['fin.journal'],undefined);assert.equal(delta['pay.tender'],undefined);
    const told=x=>x.handovers.map(h=>[h.out,h.amount,h.currency,h.safe,h.drawer_mine]);
    assert.deepEqual(told(await day(mine)),[[true,'20','XTS',null,false],[false,'5','XTS','SAFE-1',null],[true,'60.5','XTS','SAFE-1',null]]);
    assert.equal((await day(other)).handovers,null,'what another running drawer took in is not told');
    const his=(await drawers('kash2')).drawers.find(x=>x.cash_shift_id===other);assert.deepEqual(told(his),[[false,'20','XTS',null,false]]);assert.equal(new Date(his.handovers[0].drawer_opened_at).getTime(),new Date((await day(mine)).opened_at).getTime());
    assert.equal((await day(mine)).expected,undefined,'a running drawer does not tell its cash');

    // ---- refusals write nothing
    await quiet(async()=>{
      await refused(send('kash','b04_record_cash_handover',{...a,sheet_id:aPaper},S1.scope),409,'cash_sheet_used','the same paper again');});
    await F.grantAt(A,'kash2','RecordCashHandover',S1.scope);const store=give(P.kash,L1,'1'),storePaper=await paper('kash',store),back=give(L1,P.kash,'1'),backPaper=await paper('kash',back),taken=give(P.kash,P.kash2,'1'),takenPaper=await paper('kash2',taken),guess=give(P.kash,P.kash2,'9999'),guessPaper=await paper('kash2',guess);
    const b=give(P.kash,safe,'1'),bPaper=await paper('kash',b),much=give(P.kash,safe,'999'),muchPaper=await paper('kash',much),away=give(P.kash,farSafe,'1'),awayPaper=await paper('kash',away),
      gone=give(P.kash,P.far,'1'),gonePaper=await paper('kash',gone),byBoss=give(P.kash,safe,'2'),bossPaper=await paper('boss',byBoss);
    await quiet(async()=>{const now1=(who,x,sheet_id)=>send(who,'b04_record_cash_handover',{...x,sheet_id},S1.scope);
      await refused(now1('kash',{...b,amount:'2'},bPaper),422,'cash_sheet_mismatch','another amount than the paper');
      await refused(now1('kash',{...b,to_custodian_id:P.kash2},bPaper),422,'cash_sheet_mismatch','another holder than the paper');
      await refused(now1('kash',much,muchPaper),422,'cash_shift_not_enough_cash','more than the drawer holds');
      await refused(now1('kash',away,awayPaper),422,'cash_handover_party_not_here','the safe of another shop');
      await refused(now1('kash',gone,gonePaper),422,'cash_handover_party_not_here','a drawer of another shop');
      await refused(now1('boss',byBoss,bossPaper),422,'cash_handover_not_a_party','neither of the two holders');
      await refused(now1('kash',store,storePaper),422,'cash_handover_party_not_here','into a store room, which is no safe');
      await refused(now1('kash',back,backPaper),422,'cash_handover_party_not_here','out of a store room');
      await refused(now1('kash2',taken,takenPaper),422,'cash_handover_giver_records','out of the drawer of somebody else');
      await refused(now1('kash2',guess,guessPaper),422,'cash_handover_giver_records','and what that drawer holds is not to be found out so');
      for(const [who,scope] of [['nobody',S1.scope],['far',S2.scope]])assert.equal((await send(who,'b04_record_cash_handover',{...b,sheet_id:bPaper},scope)).status,403,who);
      for(const who of ['nobody'])for(const [op,more] of [['open_handover_sheet',{expires_at:now(60000)}],['register_handover_sheet',{intent_id:bPaper,captured_at:now(-1)}]])assert.equal((await send(who,op,{...b,...more},S1.scope)).status,403,op);
      assert.equal((await call('outsider','b04_record_cash_handover',{...b,sheet_id:bPaper},A.R,{idempotency_key:key('x')})).status,403);
      for(const bad of [{...b},{...b,sheet_id:bPaper,site_id:S1.id},{...b,sheet_id:bPaper,case_id:bPaper},{...b,sheet_id:bPaper,amount:1},{...b,sheet_id:bPaper,evidence_ids:[bPaper]}])assert.equal((await send('kash','b04_record_cash_handover',bad,S1.scope)).status,400,JSON.stringify(bad));
    });
    // ---- a drawer on hold: neither side
    const late=give(P.kash,P.kash2,'1'),latePaper=await paper('kash',late),lateBack=give(P.kash2,P.kash,'1'),lateBackPaper=await paper('kash2',lateBack);
    await step('boss',S1,'HOLD',undefined,{custodian_id:P.kash2});
    await quiet(async()=>{await refused(send('kash','b04_record_cash_handover',{...late,sheet_id:latePaper},S1.scope),422,'cash_shift_state','to a drawer on hold');await refused(send('kash2','b04_record_cash_handover',{...lateBack,sheet_id:lateBackPaper},S1.scope),422,'cash_shift_state','from a drawer on hold');});
    await step('rev1',S1,'RELEASE',undefined,{custodian_id:P.kash2,cash_shift_id:other});
    const third=async id=>(await drawers('boss')).drawers.find(x=>x.cash_shift_id===id);assert.equal((await third(other)).handovers,null,'released and running: not told to a third person');
    // ---- the end of the day: 100 - 60.5 + 5 - 20 = 24.5; 10 + 20 = 30. What was handed over is told of a closed drawer to who reads the page
    await step('kash2',S1,'CLOSE','30');let c=await day(other);assert.deepEqual([c.state,c.expected,c.difference,told(c)],['CLOSED','30','0',[[false,'20','XTS',null,true]]]);
    c=await third(other);assert.deepEqual([c.state,told(c)],['CLOSED',[[false,null,'XTS',null,false]]],'counted: a third person sees it too, but no amount that a running drawer has part in');assert.equal((await third(mine)).handovers,null);
    {const x=give(P.kash,P.kash2,'1'),p=await paper('kash',x);await quiet(()=>refused(send('kash','b04_record_cash_handover',{...x,sheet_id:p},S1.scope),422,'cash_handover_party_not_here','to a drawer that is closed'));}
    await step('kash',S1,'CLOSE','24.5');c=await day(mine);assert.deepEqual([c.state,c.expected,c.difference,c.handovers.length],['CLOSED','24.5','0',3]);
    assert.deepEqual(told(await third(other)),[[false,'20','XTS',null,false]],'both counted: the amount too');

    // ---- without the live synthetic marker
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(send('kash','b04_record_cash_handover',{...b,sheet_id:bPaper},S1.scope),409,'ENVIRONMENT_NOT_DEMO');
      await refused(call('kash','cash_drawers',{business_id:shop.id,site_id:S1.id},S1.scope),409,'SYNTHETIC_CONTEXT_REQUIRED');}finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({handover:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
