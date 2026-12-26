// K-206 (5), H-21.39 (Center): what was counted too much or too little in a drawer reaches the books from the console (230, on C-201 of 152 and 169). Throwaway synthetic database only.
// Everything a person does goes through the production route. Checked here:
//   * a closing count that is 20 short and an opening count that is 5 over: the page says how much, why it cannot be posted yet, and gives every field of the request;
//   * one person asks, another approves, the asker posts; the books get exactly the difference, once; a vote of the keeper or of who counted is told as not counted;
//   * who may read, ask and post, at the shop and at the root; what a running drawer began with is not told; refusals leave nothing.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {OP_FUNCTIONS, createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['request_cash_difference_approval','b04_post_cash_difference'];
if (process.argv.length===2) {
  test('A difference is posted only where the page of the drawers is there too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const live of [false,true]){
      const {body}=await createWorkspaceConsoleRoute({visibility:'BUILT',built:async()=>new Set(['status',...OPS,...(live?['cash_drawers']:[])])})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      assert.deepEqual([Object.keys(body.ops).filter(o=>OPS.includes(o)).sort(),(body.screens.cash_drawers?.ops??[]).filter(o=>OPS.includes(o))],live?[[...OPS].sort(),OPS]:[[],[]]);}
    assert.deepEqual(OPS.map(o=>OP_FUNCTIONS[o]?.at(-1)),['api.manage_cash_shift','api.manage_cash_shift']);
  });
  test('The difference of a count is asked for, approved and posted, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-diff-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_diff')
        psql(run_pg.migration_sql(Path('migrations')),db='app_diff')
        subprocess.run(['node','tests/app-cash-difference.test.mjs',str(sock),'app_diff'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.difference,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','manager','boss','boss2','till','till2','clerk','bank','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('cd',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,S,P}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);      // no approval setting is made: an expense goes by the default route (132), one other person
    const entity=await fixture.entity();
    const now=(ms=0)=>new Date(Date.now()+ms).toISOString(),until=()=>now(3600000),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k)=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const refused=async(r,status,reason)=>{const x=await r;assert.deepEqual([x.status,x.body.reason],[status,reason],JSON.stringify(x.body));};
    const read=async(who,op,input,scope)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body;};
    const closed=async(whos,op,input,scope)=>{for(const who of whos)assert.equal((await call(who,op,input,scope)).status,403,who+' '+op);};
    const quiet=async fn=>{const c=await H.census();await fn();const d=H.delta(c,await H.census());
      for(const t of ['pay.cash_shift_event','fin.expense_reversal','fin.expense_voucher','pay.tender','fin.open_item','ops.evidence_artifact','fin.journal','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
        assert.equal(d[t],undefined,t);};

    // ---- one entity, a business with two shops; who is paid, accounts, an open period
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID(),business=randomUUID(),businessScope=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-expense',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-expense',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-expense')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${businessScope},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z',NULL)`;});
    for(const action of ['CreateSite','ConfigureLocation','RegisterParty'])await A.grant('owner',action);
    const newSite=async code=>{const {site_id:id}=await done('owner','create_site',{business_id:business,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      await done('owner','configure_location',{site_id:id,location_code:'STORE-'+code,location_kind:'STORE',effective_from:now()});
      const [{scope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${id}`,[{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${id}`;
      return {id,scope,place};};
    const one=await newSite('ONE'),two=await newSite('TWO');
    const landlord=(await done('owner','register_party',{party_name:'Synthetic landlord',role_key:'supplier'})).party_id;
    const guest=(await done('owner','register_party',{party_name:'Synthetic guest',role_key:'customer'})).party_id;
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1010','ASSET'],['1020','ASSET'],['2000','LIABILITY'],['2300','LIABILITY'],['5000','EXPENSE'],['5100','EXPENSE'],['5200','EXPENSE'],['5900','EXPENSE']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await grantAt('owner','SetAccountRole',leaf);
    const role=(role_key,code)=>done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    await role('COST_OF_GOODS','5000');await role('CASH_ON_HAND','1010');
    await grantAt('manager','RecordOperatingExpense',one.scope);
    // boss takes back and records nothing; boss2 may do so at the other shop only
    await grantAt('boss','ReverseOperatingExpense',one.scope);await A.grant('boss','ReverseOperatingExpense');await grantAt('boss2','ReverseOperatingExpense',two.scope);
    for(const who of ['manager','till','clerk','rev2'])for(const action of ['OpenEvidenceIntent','RegisterExpenseEvidence'])await grantAt(who,action,one.scope);
    for(const who of ['till','till2'])for(const action of ['OpenEvidenceIntent','ManageCashShift','RegisterCashCountEvidence'])if(who!=='till'||action!=='OpenEvidenceIntent')await grantAt(who,action,one.scope);
    for(const who of ['bank','rev2'])for(const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence'])await grantAt(who,action,leaf);
    for(const who of ['rev1','rev2','till','till2','clerk','manager','boss'])await A.grant(who,'ReviewAction');
    await A.grant('manager','RecordOperatingExpense');await B.grant('outsider','RecordOperatingExpense');await B.grant('outsider','ReverseOperatingExpense');await grantAt('nobody','RegisterItem',one.scope);
    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const page=(who='boss',scope=A.R,input={})=>read(who,'operating_expenses',input,scope),row=async(id,who)=>(await page(who)).rows.find(x=>x.expense_id===id);
    await role('SUPPLIER_PAYABLE','2000');await role('OWNER_SUSPENSE','2300');


    // ---- the drawers through the console: a sheet, then the step it says
    await B.grant('outsider','ManageCashShift');for(const who of ['clerk','boss2'])await grantAt(who,'ManageCashShift',who==='clerk'?one.scope:two.scope);
    await grantAt('clerk','RegisterCashCountEvidence',one.scope);
    const act=async(who,action,counted_amount,over={})=>{await wait(20);const step={site_id:one.id,custodian_id:P[over.of??who],action,actual_at:now(),currency:'XTS',...(counted_amount===undefined?{}:{counted_amount}),...(over.shift?{cash_shift_id:over.shift}:{})};
      const {intent_id}=await done(who,'open_cash_sheet',{...step,expires_at:until()},one.scope),{artifact_id}=await done(who,'register_cash_sheet',{...step,intent_id,captured_at:now(-5)},one.scope);
      return (await done(who,'b04_manage_cash_shift',{...step,sheet_id:artifact_id},one.scope)).result_id;};
    const drawers=(who='till',scope=one.scope)=>read(who,'cash_drawers',{business_id:business,site_id:one.id},scope),drawer=async(id,who,scope)=>(await drawers(who,scope)).drawers.find(d=>d.cash_shift_id===id);
    await role('CASH_OVER_SHORT','5900').then(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account_role_assignment SET effective_from=now()+interval '1 hour' WHERE tenant_id=${A.T} AND role_key='CASH_OVER_SHORT'`;}));   // FIXTURE: not yet
    const first=await act('till','OPEN','500'),same=await act('till2','OPEN','300');
    assert.deepEqual([(await drawer(first)).differences,(await drawer(same)).differences],[[],[]],'counted, and nothing to compare with');
    await act('till','CLOSE','480');
    const seen=await drawer(first),[short]=seen.differences;
    assert.deepEqual([seen.differences.length,seen.state,short.count,short.difference,short.posted,short.why_not,short.can_ask,short.requests],[1,'CLOSED','CLOSE','-20',false,'ACCOUNT_ROLE_UNASSIGNED:CASH_OVER_SHORT',false,[]]);
    assert.deepEqual({...short.posting,actual_at:0,sheet_id:0},{site_id:one.id,custodian_id:P.till,cash_shift_id:first,currency:'XTS',actual_at:0,sheet_id:0});
    assert.deepEqual([new Date(short.posting.actual_at).getTime(),short.posting.actual_at],[new Date(seen.closed_at).getTime(),short.counted_at]);
    const ask=(q,who='till',scope=A.R)=>send(who,'request_cash_difference_approval',{...q,valid_until:until()},scope),post=(q,who='till',scope=one.scope,k)=>send(who,'b04_post_cash_difference',q,scope,k);
    await quiet(async()=>assert.equal((await ask(short.posting)).status,403,'the right at the shop does not ask'));
    for(const who of ['till','clerk','maker'])await A.grant(who,'ManageCashShift');
    await quiet(async()=>refused(ask(short.posting),409,'ACCOUNT_ROLE_UNASSIGNED'));
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account_role_assignment SET effective_from=now()-interval '1 hour' WHERE tenant_id=${A.T} AND role_key='CASH_OVER_SHORT'`;});
    const list=async(who,scope)=>(await drawers(who,scope)).can_post_difference;
    assert.deepEqual([await list('till'),await list('till2'),await list('maker',A.R),(await drawer(first)).differences[0].can_ask,(await drawer(first,'till2')).differences[0].can_ask],[true,false,false,true,false]);

    // ======================================================================== ask, approve, post
    await quiet(async()=>{
      for(const over of [{sheet_id:randomUUID()},{actual_at:now(-600)},{currency:'BDT'}])await refused(ask({...short.posting,...over}),422,'cash_difference_other_count');
      await refused(ask({...short.posting,cash_shift_id:same}),422,'cash_shift_none');
      for(const who of ['nobody','manager','boss2','outsider'])assert.equal((await ask(short.posting,who)).status,403,who);
      await refused(post(short.posting),409,'APPROVAL_INVALID');
      for(const who of ['nobody','manager','boss2','outsider'])assert.equal((await post(short.posting,who)).status,403,who);
    });
    let d;const waits=async(id=first,who='till',scope)=>(await drawer(id,who,scope)).differences.flatMap(x=>x.requests.map(r=>[r.request_id,r.state,r.mine,r.can_finish,r.vote_not_counted]));
    const wants=async(q,who='till')=>{const r=await ask(q,who);assert.equal(r.status,200,JSON.stringify(r.body));assert.deepEqual([r.body.receipt.amount,r.body.receipt.currency],[String(q===short.posting?20:q.sheet_id===d?.differences[0].posting?.sheet_id?5:1),'XTS']);return r.body.receipt.approval_request_id;};
    // three people stand too near to the count to approve it, each by himself. FIXTURE: here one person was all three, so the rows are changed in a transaction that is given up
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const doc={site_id:one.id,custodian_id:P.till2,cash_shift_id:first,evidence_id:short.posting.sheet_id};
      await tx`UPDATE pay.cash_shift_event SET actor_id=${P.clerk} WHERE shift_id=${first} AND kind='CLOSE'`;await tx`UPDATE ops.artifact_provenance SET origin_actor_id=${P.rev2} WHERE artifact_id=${short.posting.sheet_id}`;
      const [{who}]=await tx`SELECT api._ui_involved(${A.T}::uuid,'ManageCashShift',${tx.json(doc)}) AS who`;assert.deepEqual([...who].sort(),[P.till2,P.clerk,P.rev2].sort());throw new Error('given up');}).catch(e=>{if(e.message!=='given up')throw e;});
    // of the steps of a drawer only this one has an amount to approve
    await quiet(async()=>assert.rejects(H.as('till',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('till')},${A.T}::uuid,${A.R}::uuid,'ManageCashShift',${tx.json({site_id:one.id,custodian_id:P.till,action:'RELEASE',actual_at:short.posting.actual_at,currency:'XTS',evidence_id:short.posting.sheet_id,cash_shift_id:first})})`),e=>e.message==='effect_basis_request_invalid'));
    // the keeper's own vote does not count: another one asks, the keeper approves
    const bad=await wants(short.posting,'clerk');assert.equal((await drawer(first)).differences[0].can_ask,false,'one request at a time');
    await reviewBy('till',bad);assert.deepEqual([await waits(first,'clerk'),(await drawer(first,'clerk')).differences[0].can_ask],[[[bad,'APPROVED',true,false,true]],true],'told as not counted, and to be asked again');
    await quiet(async()=>assert.notEqual((await post(short.posting,'clerk')).status,200));
    const good=await wants(short.posting);
    const paper=await read('rev1','review_subject',{request_id:good},A.R);
    assert.deepEqual([paper.document.count,paper.document.counted,paper.document.expected,paper.document.difference,paper.amount],['CLOSE','480','500','-20','20']);
    assert.deepEqual(paper.names.filter(n=>n.kind==='CASH_SHIFT').map(n=>[n.id,n.label,new Date(n.closed_at).getTime()]),[[first,'Synthetic ONE',new Date(seen.closed_at).getTime()]]);
    await reviewBy('rev1',good);
    assert.deepEqual((await waits()).find(r=>r[0]===good),[good,'APPROVED',true,true,false]);assert.deepEqual((await waits(first,'maker',A.R)).find(r=>r[0]===good),[good,'APPROVED',false,false,false],'the Owner reads it and has no right from that');
    await quiet(async()=>assert.equal((await post(short.posting,'till2')).status,403,'the right at the shop alone does not post'));
    const k=key('post');assert.equal((await post(short.posting,'till',one.scope,k)).status,200);assert.equal((await post(short.posting,'till',one.scope,k)).body.status,'REPLAYED');
    assert.deepEqual([await balance('5900'),await balance('1010')],['20','-20']);
    const [done1]=(await drawer(first)).differences;assert.deepEqual([done1.posted,done1.posting,done1.can_ask,done1.why_not,done1.requests.filter(r=>r.can_finish)],[true,null,false,null,[]]);
    await quiet(async()=>refused(ask(short.posting),409,'cash_difference_already_posted'));

    // ======================================================================== the count at the opening
    const second=await act('till','OPEN','485');d=await drawer(second);
    assert.deepEqual([d.state,d.held_for,d.differences.map(x=>[x.count,x.difference,x.why_not,x.can_ask])],['HELD','OPEN_COUNT',[['OPENING','5','cash_shift_state',false]]],'another person lets it go first');
    await quiet(async()=>refused(ask(d.differences[0].posting),422,'cash_shift_state'));
    await act('clerk','RELEASE',undefined,{of:'till',shift:second});d=await drawer(second);
    assert.deepEqual([d.state,'counted' in d,'expected' in d,d.differences.map(x=>[x.count,x.difference,x.why_not,x.can_ask])],['OPEN',false,false,[['OPENING','5',null,true]]],'a running drawer: only how much the count differed');
    const over=await wants(d.differences[0].posting,'maker'),doc=(await read('rev1','review_subject',{request_id:over},A.R)).document;assert.deepEqual([doc.count,doc.difference,'counted' in doc,'expected' in doc],['OPENING','5',false,false]);
    assert.deepEqual([await waits(second),await waits(first).then(x=>x.some(q=>q[0]===over)),(await drawer(second)).differences[0].can_ask],[[[over,'SUBMITTED',false,false,false]],false,false]);
    await reviewBy('rev1',over);assert.deepEqual([await waits(second,'maker',A.R),(await drawers('maker',A.R)).can_post_difference],[[[over,'APPROVED',true,false,false]],false],'the right at the root does not post at the shop');
    const mine=await wants(d.differences[0].posting);await reviewBy('rev1',mine);const line=async()=>(await waits(second)).find(q=>q[0]===mine);assert.deepEqual(await line(),[mine,'APPROVED',true,true,false]);
    const has=async(action,scope,yes)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE iam.authority_grant SET revoked_at=${yes?null:new Date()} WHERE tenant_id=${A.T} AND membership_id=${A.m.till} AND action_key=${action} AND scope_id=${scope}`;});
    await has('ManageCashShift',A.R,false);assert.deepEqual([(await line())?.[3]??false,await list('till')],[false,false],'the right at the shop alone finishes nothing');await has('ManageCashShift',A.R,true);
    const over5=async yes=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account_role_assignment SET effective_from=now()+${yes?-1:1}*interval '1 hour' WHERE tenant_id=${A.T} AND role_key='CASH_OVER_SHORT'`;});
    await over5(false);assert.deepEqual(await line(),[mine,'APPROVED',true,false,false],'approved, and no account to book it in');await over5(true);
    // the opening is approved and waits; the closing differs too: each has its own place and its own request
    await act('till','CLOSE','484');assert.deepEqual((await drawer(second)).differences.map(x=>[x.count,x.difference,x.posted,x.can_ask]),[['OPENING','5',false,false],['CLOSE','-1',false,true]]);
    assert.equal((await post(d.differences[0].posting)).status,200);
    assert.deepEqual([await balance('5900'),(await drawer(second)).differences.map(x=>[x.count,x.posted])],['15',[['OPENING',true],['CLOSE',false]]]);
    const last=(await drawer(second)).differences[1],asked=await wants(last.posting);d=await drawer(second);assert.deepEqual(d.differences.map(x=>x.requests.some(q=>q.request_id===asked)),[false,true]);
    await act('till2','CLOSE','298');const theirs=(await drawer(same)).differences;assert.deepEqual(theirs.map(x=>[x.count,x.difference,x.can_ask,x.requests]),[['CLOSE','-2',true,[]]],'the request of one drawer is not told of another');
    await reviewBy('rev1',asked);assert.equal((await post(last.posting)).status,200);assert.equal(await balance('5900'),'16');
    const third=await act('till','OPEN','490');await act('clerk','RELEASE',undefined,{of:'till',shift:third});await act('till','CLOSE','490');
    assert.deepEqual((await drawer(third)).differences.map(x=>[x.count,x.difference,x.posted]),[['OPENING','6',false]]);

    // ---- an old difference stays on the page until it is in the books, behind thirty newer drawers. FIXTURE: the newer ones are copies
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      for(let n=0;n<31;n++){const id=randomUUID();
        await tx`INSERT INTO pay.cash_shift SELECT (jsonb_populate_record(s,jsonb_build_object('id',${id}::text,'previous_count',s.opening_amount,'opened_at',now()+${n}*interval '1 second','occurrence_id',${randomUUID()}::text,'evidence_id',${randomUUID()}::text))).* FROM pay.cash_shift s WHERE s.id=${same}`;
        await tx`INSERT INTO pay.cash_shift_event SELECT (jsonb_populate_record(e,jsonb_build_object('id',${randomUUID()}::text,'shift_id',${id}::text,'counted_amount',1,'expected_amount',1,'occurrence_id',${randomUUID()}::text,'evidence_id',${randomUUID()}::text))).* FROM pay.cash_shift_event e WHERE e.shift_id=${second} AND e.kind='CLOSE'`;}});
    const old=(await drawers()).drawers.map(x=>x.cash_shift_id);assert.deepEqual([first,second,same,third].map(x=>old.includes(x)),[false,false,true,true],'what is settled goes, what waits stays');
    await closed(['nobody','outsider','boss2'],'cash_drawers',{business_id:business,site_id:one.id},one.scope);
    await closed(['till'],'cash_drawers',{business_id:business,site_id:two.id},one.scope);
    console.log(JSON.stringify({difference:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
