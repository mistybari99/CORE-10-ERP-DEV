// K-195 (5) (Center): an approval that no longer counts, because who gave it may not approve now (K-185 (8), engine 205), is shown as "ask again" and never as ready (213).
// Throwaway synthetic database only; everything a person does goes through the production route. Checked here, with the same approver losing the right and getting it back:
//   * a running cost and its taking back (requests with an amount, the shared reader of ten lists), an account role, a bank account, an option, a budget, a period;
//   * the list, 'my requests' and the approver's own page say the same; nothing can be finished; the command refuses, as before;
//   * an approval without an amount whose time is over, by its own last moment and by the time of the default route, is 'ask again' too: the command refuses it;
//   * asked again, the old one is gone; a request that was used keeps its state; one that ran out does not come back.
// The home of a business, the rule of a method and the opening stock: tests/app-business-home.test.mjs. A movement taken back: tests/app-stock-sheet.test.mjs.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {PAYMENTS_OPS} from '../src/ops-payments.ts';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_SCREENS, createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

if (process.argv.length===2) {
  test('An approval that no longer counts says ask again, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-again-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_again')
        psql(run_pg.migration_sql(Path('migrations')),db='app_again')
        subprocess.run(['node','tests/app-ask-again.test.mjs',str(sock),'app_again'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.again,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','manager','boss','boss2','till','till2','clerk','bank','namer','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('aa',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,S,P}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);      // a setting for budgets only, two reviewers; everything else goes by the default route (132), one other person
    await fixture.routeMoney(['PublishBudget']);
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
      for(const t of ['fin.expense_reversal','fin.expense_voucher','pay.tender','fin.open_item','ops.evidence_artifact','fin.journal','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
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
    for(const [code,kind] of [['1010','ASSET'],['1020','ASSET'],['2000','LIABILITY'],['2300','LIABILITY'],['5000','EXPENSE'],['5100','EXPENSE'],['5200','EXPENSE']])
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
    for(const who of ['till','till2','clerk','manager','boss'])await A.grant(who,'ReviewAction');
    await A.grant('manager','RecordOperatingExpense');await B.grant('outsider','RecordOperatingExpense');await B.grant('outsider','ReverseOperatingExpense');await grantAt('nobody','RegisterItem',one.scope);
    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const page=(who='boss',scope=A.R,input={})=>read(who,'operating_expenses',input,scope),row=async(id,who)=>(await page(who)).rows.find(x=>x.expense_id===id);
    await role('SUPPLIER_PAYABLE','2000');await role('OWNER_SUSPENSE','2300');

    // ---- four costs, one per source
    const spent=(over={})=>({site_id:one.id,expense_account_id:account['5100'],amount:'120.5',currency:'XTS',actual_at:now(-100),paid_from:'CASH',description:'Synthetic rickshaw fare',custodian_id:P.till,...over});
    const record=async(q,writer='clerk')=>{
      const {intent_id}=await done(writer,'open_expense_voucher',{...q,expires_at:until()},one.scope),{artifact_id}=await done(writer,'register_expense_voucher',{intent_id,...q,captured_at:now(-20)},one.scope),cost={...q,voucher_id:artifact_id};
      await reviewBy('rev1',(await done('manager','request_operating_expense_approval',{...cost,valid_until:until()},A.R)).approval_request_id);
      return (await done('manager','b04_record_operating_expense',cost,A.R)).result_id;};
    const without=({custodian_id:_,...q})=>q;
    const tea=await record(without(spent({paid_from:'OWNER',amount:'30',description:'Synthetic tea'})));
    const rent=await record(without(spent({paid_from:'PAYABLE',amount:'1000',description:'Synthetic rent',party_id:landlord,due_date:'2035-01-31'})));
    const bankId=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      const own={id:bankId,tenant_id:A.T,entity_id:entity,account_alias:'MAIN-BANK',currency:'XTS',masked_reference:'***1234',state:'ACTIVE',ledger_account_id:account['1020']};
      const need=(await tx`SELECT attname n, format_type(atttypid,atttypmod) t FROM pg_attribute WHERE attrelid='pay.bank_account'::regclass AND attnum>0 AND NOT attisdropped AND attnotnull AND attgenerated='' AND NOT atthasdef`);
      for(const {n,t} of need)if(own[n]===undefined)own[n]=t==='uuid'?randomUUID():t.startsWith('timestamp')?now(-5000):t==='bigint'?1:'a'.repeat(64);
      await tx`INSERT INTO pay.bank_account ${tx(own)}`;});
    const advised=async(external_ref,amount)=>{const f={bank_account_id:bankId,external_ref,amount,currency:'XTS',actual_at:now(-15)},{intent_id}=await done('bank','open_bank_advice',{...f,expires_at:until()},leaf);
      return {...f,document:(await done('bank','register_bank_advice',{...f,intent_id,captured_at:now(-12)},leaf)).artifact_id};};


    // FIXTURE: the right to approve is ended by hand, and put back
    const may=(who,yes)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`UPDATE iam.authority_grant SET revoked_at=${yes?null:new Date()} WHERE tenant_id=${A.T} AND membership_id=${A.m[who]} AND action_key='ReviewAction'`;});
    const mine=async(who,id)=>(await read(who,'my_requests',{},A.R)).rows.find(r=>r.request_id===id||r.id===id)?.state,subject=async(who,id)=>(await read(who,'review_subject',{request_id:id},A.R)).state;

    // ======================================================================== with an amount: a running cost
    const q=without(spent({paid_from:'OWNER',amount:'7',description:'Synthetic bus'})),{intent_id}=await done('clerk','open_expense_voucher',{...q,expires_at:until()},one.scope);
    const cost={...q,voucher_id:(await done('clerk','register_expense_voucher',{intent_id,...q,captured_at:now(-20)},one.scope)).artifact_id},askCost=async()=>(await done('manager','request_operating_expense_approval',{...cost,valid_until:until()},A.R)).approval_request_id;
    let other;const costs=async who=>(await page(who)).requests.filter(r=>r.request_id!==other).map(r=>[r.request_id,r.state,r.can_finish]);
    const c1=await askCost();
    await may('rev1',false);assert.deepEqual(await costs('manager'),[[c1,'SUBMITTED',false]],'nobody voted yet: it waits');await may('rev1',true);
    await reviewBy('rev1',c1);assert.deepEqual([await costs('manager'),await mine('manager',c1)],[[[c1,'APPROVED',true]],'APPROVED']);
    await may('rev1',false);
    for(const who of ['manager','maker'])assert.deepEqual(await costs(who),[[c1,'ASK_AGAIN',false]],who);
    assert.deepEqual([await mine('manager',c1),await subject('manager',c1)],['ASK_AGAIN','ASK_AGAIN']);
    await quiet(async()=>refused(send('manager','b04_record_operating_expense',cost,A.R),409,'APPROVAL_INVALID'));
    await may('rev1',true);assert.deepEqual([await costs('manager'),await subject('manager',c1)],[[[c1,'APPROVED',true]],'APPROVED'],'a right that comes back counts again');
    await may('rev1',false);
    // FIXTURE: the vote is old; an approval that ran out is not offered, also when the right is gone
    const voted=ms=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pol.review_decision SET reviewed_at=reviewed_at+${ms}::int*interval '1 millisecond' WHERE tenant_id=${A.T} AND request_id=${c1}`;});
    await voted(-90*86400000/10);await voted(-90*86400000/10);assert.deepEqual(await costs('manager'),[]);await voted(90*86400000/10);await voted(90*86400000/10);assert.equal((await costs('manager')).length,1);
    // a later request for something else does not hide it
    {const o=without(spent({paid_from:'OWNER',amount:'8',description:'Synthetic van'})),v=(await done('clerk','open_expense_voucher',{...o,expires_at:until()},one.scope)).intent_id;
      const voucher_id=(await done('clerk','register_expense_voucher',{intent_id:v,...o,captured_at:now(-20)},one.scope)).artifact_id;
      other=(await done('manager','request_operating_expense_approval',{...o,voucher_id,valid_until:until()},A.R)).approval_request_id;}
    assert.deepEqual(await costs('manager'),[[c1,'ASK_AGAIN',false]]);
    const c2=await askCost();assert.deepEqual(await costs('manager'),[[c2,'SUBMITTED',false]],'asked again: the old one is gone');
    await reviewBy('rev2',c2);assert.deepEqual(await costs('manager'),[[c2,'APPROVED',true]]);
    await done('manager','b04_record_operating_expense',cost,A.R);await may('rev2',false);
    assert.deepEqual([await costs('manager'),await mine('manager',c2),await subject('manager',c2)],[[],'APPROVED','APPROVED'],'used: it stays what it was');
    await may('rev1',true);await may('rev2',true);
    // its taking back stands in another list of the same page
    const t1=(await done('boss','request_expense_reversal_approval',{expense_id:tea,reason:'Synthetic: typed twice',valid_until:until()},A.R)).approval_request_id,backs=async()=>(await page()).take_backs.map(r=>[r.request_id,r.state,r.can_finish,r.vote_not_counted]);
    await reviewBy('rev1',t1);assert.deepEqual(await backs(),[[t1,'APPROVED',true,false]]);await may('rev1',false);assert.deepEqual(await backs(),[[t1,'ASK_AGAIN',false,false]]);await may('rev1',true);

    // ======================================================================== without an amount: the review of the request is what the command takes
    // each: [who asked, the request, its row in the list, what the command takes]
    const lost=async(who,id,row,finish)=>{
      // the setting of the workspace asks for two reviewers here; one lost right is enough
      for(const x of ['rev1','rev2'])await reviewBy(x,id);const ok=await row();assert.deepEqual([ok.state,typeof ok.review_id],['APPROVED','string']);
      await may('rev1',false);const gone=await row();assert.deepEqual([gone.state,gone.review_id,await mine(who,id),await subject(who,id)],['ASK_AGAIN',null,'ASK_AGAIN','ASK_AGAIN']);
      await quiet(async()=>refused(finish(ok.review_id),422,'approval_reviewer_no_longer_authorized'));
      await may('rev1',true);assert.equal((await row()).review_id,ok.review_id);
      // FIXTURE: its last moment is moved into the past, and back
      const until0=(await admin`SELECT valid_until::text u FROM pol.review_intent_binding WHERE tenant_id=${A.T} AND request_id=${id}`)[0].u,last=u=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
        await tx`UPDATE pol.review_intent_binding SET valid_until=${u}::text::timestamptz WHERE tenant_id=${A.T} AND request_id=${id}`;});
      await last(now(-1000));const late=await row();assert.deepEqual([late.state,late.review_id,await mine(who,id),await subject(who,id)],['ASK_AGAIN',null,'ASK_AGAIN','ASK_AGAIN'],'its time is over');
      await quiet(async()=>refused(finish(ok.review_id),422,'review_window_closed'));await last(until0);assert.equal((await row()).review_id,ok.review_id);return ok.review_id;};
    await A.grant('owner','SetAccountRole');
    const role2={entity_id:entity,role_key:'SUPPLIER_PAYABLE',account_id:(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,'2010','LIABILITY',NULL::text) AS id`)[0].id,expected_revision:1,effective_from:now(86400000)};
    const change=(await done('owner','request_account_role_change',{...role2,reason:'Synthetic: another account',valid_until:until()},A.R)).request_id;
    await lost('owner',change,async()=>(await read('owner','account_roles',{entity_id:entity},leaf)).requests.find(r=>r.request_id===change),review_id=>send('owner','set_account_role',{...role2,review_id},leaf));

    await grantAt('owner','RegisterBankAccount',leaf);await A.grant('owner','RegisterBankAccount');
    const bank2={entity_id:entity,account_alias:'second-bank',currency:'XTS',masked_reference:'**** 0002',ledger_account_id:(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,'1030','ASSET',NULL::text) AS id`)[0].id};
    const newBank=(await done('owner','request_bank_account',{...bank2,reason:'Synthetic: a second bank',valid_until:until()},A.R)).request_id,register=review_id=>send('owner','register_bank_account',{...bank2,review_id},leaf);
    const bankRow=async()=>(await read('owner','bank_accounts',{entity_id:entity},leaf)).requests.find(r=>r.request_id===newBank),kept=await lost('owner',newBank,async()=>(await read('owner','bank_accounts',{entity_id:entity},leaf)).requests.find(r=>r.request_id===newBank),register);
    // FIXTURE: approved on the default route instead, now and longer ago than such an approval stands
    {const [{p}]=await admin`SELECT DISTINCT policy_version_id p FROM pol.approval_stage_assignment WHERE tenant_id=${A.T} AND request_id=${newBank}`;
      const [{id:route,mins}]=await admin`SELECT id, (parameters->>'expiry_minutes')::int mins FROM api._default_approval_route(${A.T}::uuid)`;
      const as=(policy_version_id,default_route_id,later)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
        await tx`UPDATE pol.approval_stage_assignment SET policy_version_id=${policy_version_id}, default_route_id=${default_route_id} WHERE tenant_id=${A.T} AND request_id=${newBank}`;
        await tx`UPDATE pol.review_decision SET reviewed_at=reviewed_at+${later}::int*interval '1 minute' WHERE tenant_id=${A.T} AND request_id=${newBank}`;});
      await as(null,route,0);assert.equal((await bankRow()).state,'APPROVED');
      await as(null,route,-mins);const late=await bankRow();assert.deepEqual([late.state,late.review_id],['ASK_AGAIN',null]);await quiet(async()=>assert.notEqual((await register(kept)).status,200));
      await as(p,null,mins);assert.equal((await bankRow()).review_id,kept);}
    assert.equal((await register(kept)).status,200);await may('rev1',false);assert.equal(await subject('owner',newBank),'ADOPTED');await may('rev1',true);

    // a period, in the page of the books; its command needs the right at the legal entity too
    await grantAt('owner','DefineFiscalPeriod',leaf);await A.grant('owner','DefineFiscalPeriod');
    const year={entity_id:entity,starts_on:'2036-01-01',ends_on:'2036-12-31'},asked=(await done('owner','b04_request_period_approval',{...year,reason:'Synthetic: a new year',valid_until:until()},A.R)).request_id;
    await lost('owner',asked,async()=>(await read('owner','b04_books',{},A.R)).rows.find(r=>r.id===asked),review_id=>send('owner','b04_define_fiscal_period',{...year,review_id},leaf));

    // an option; its request has no operation on the console yet
    await admin`INSERT INTO pol.option_definition (option_key,value_kind,default_value,none_allowed,loosens,place,handler_migration,purpose) VALUES ('test.allow_more','BOOL','false',false,'TRUE','BOTH','165','a synthetic option')`;
    await grantAt('owner','SetBusinessOption',leaf);await A.grant('owner','SetBusinessOption');
    const looser={entity_id:entity,option_key:'test.allow_more',mode:'VALUE',value:'true',reason:'Synthetic: more',expected_revision:0};
    const [opt]=await H.as('owner',tx=>tx`SELECT * FROM api.request_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'SetBusinessOption',${tx.json(looser)},'Synthetic: more',${[]}::uuid[],NULL::bigint,${until()}::timestamptz,${key('opt')})`);
    const options=()=>H.as('owner',tx=>tx`SELECT api.ui_business_options(${S('owner')},${A.T}::uuid,${leaf}::uuid,${entity}::uuid) r`).then(r=>r[0].r);
    await lost('owner',opt.request_id,async()=>(await options()).requests.find(r=>r.request_id===opt.request_id),review_id=>H.as('owner',tx=>tx`SELECT * FROM api.set_business_option(${S('owner')},${A.T}::uuid,${tx.json({...looser,review_id})},${key('so')})`)
      .then(()=>({status:200,body:{}}),e=>({status:e.code==='23514'?422:500,body:{reason:e.message}})));

    // a budget: with an amount, and the page gives the review that the command takes
    await A.grant('owner','PublishBudget');
    const period=(await admin`SELECT id FROM fin.fiscal_period WHERE tenant_id=${A.T} AND entity_id=${entity} LIMIT 1`)[0].id,plan={entity_id:entity,period_id:period,purpose_key:'ops.repairs',approved_amount:'300'};
    const wants=(await done('owner','request_budget_approval',{...plan,valid_until:until()},A.R)).approval_request_id,wanted=async()=>(await read('owner','treasury',{},A.R)).rows.find(r=>r.kind==='APPROVAL'&&r.id===wants);
    for(const who of ['rev1','rev2'])await reviewBy(who,wants);const good=await wanted();assert.deepEqual([good.state,typeof good.review_id],['APPROVED','string']);
    await may('rev1',false);assert.deepEqual([(await wanted()).state,(await wanted()).review_id],['ASK_AGAIN',null]);
    await quiet(async()=>assert.equal((await send('owner','publish_budget',{...plan,review_id:good.review_id},A.R)).status,409));
    await may('rev1',true);await done('owner','publish_budget',{...plan,review_id:good.review_id},A.R);await may('rev1',false);assert.equal((await wanted()).state,'APPROVED','used');
    console.log(JSON.stringify({again:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
