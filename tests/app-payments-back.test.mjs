// A whole payment to a supplier is taken back (C-329 ReverseSupplierPayment, C10-PURCHASE's #539; Center K-213, H-21.38), through the production route, as the restricted application login, in a
// throwaway synthetic database. Checked here:
//   * one read names every payment that stands, what keeps it from being taken back, and for one that is free the whole request of each way there is but for the reason; nobody types a number;
//   * the bank's paper of money that came back, a running drawer of the shop, or "written wrong": each from the payment to the books;
//   * another person agrees and reads whose payment it is; who took part in it is told that their vote will not count: who recorded it, who registered its paper or the bank's, whose drawer paid or gets it;
//   * what stands against an approval is said before somebody tries, and the read keeps no lock of the plan;
//   * after "written wrong" the right payment bears the same bank reference; every other list says that the first one was taken back, and none of its money waits for a bill;
//   * every drawer says whether it is the reader's and what its keeper does here (268), so two opened in the same minute can be told apart;
//   * who may see and do what, at which scope; refusals write nothing; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['request_payment_back_approval','reverse_supplier_payment'];
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['payments_back']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.payments_back?.ops??[],live?OPS:[]);
    }
  });
  test('A whole payment to a supplier is taken back with another person, in each way there is, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-payback-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_payback')
        psql(run_pg.migration_sql(Path('migrations')),db='app_payback')
        subprocess.run(['node','tests/app-payments-back.test.mjs',str(sock),'app_payback'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.back,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','boss','payer','buyer','till','till2','filer','rooted','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('pb',[...members,'outsider'],{socketDir,database});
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
      for(const t of ['fin.expense_voucher','pay.tender','fin.open_item','fin.open_item_allocation','pay.supplier_payment_reversal','ops.evidence_artifact','fin.journal','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
        assert.equal(d[t],undefined,t);};

    // ---- one entity, a business with two shops; who is paid, accounts, an open period
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID(),business=randomUUID(),businessScope=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-payback',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-payback',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-payback')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${businessScope},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z',NULL)`;});
    for(const action of ['CreateSite','ConfigureLocation','RegisterParty'])await A.grant('owner',action);
    const newSite=async code=>{const {site_id:id}=await done('owner','create_site',{business_id:business,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      await done('owner','configure_location',{site_id:id,location_code:'STORE-'+code,location_kind:'STORE',effective_from:now()});
      const [{scope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${id}`,[{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${id}`;
      return {id,scope,place};};
    const one=await newSite('ONE'),two=await newSite('TWO');
    const landlord=(await done('owner','register_party',{party_name:'Synthetic landlord',role_key:'supplier'})).party_id;
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1000','ASSET'],['1010','ASSET'],['2000','LIABILITY'],['1500','ASSET'],['5100','EXPENSE']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await grantAt('owner','SetAccountRole',leaf);
    const role=(role_key,code,expected_revision=0,effective_from=now(-2000))=>done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision,effective_from},leaf);
    await role('CASH_ON_HAND','1010');await role('SUPPLIER_PAYABLE','2000');
    for(const s of [one,two])for(const action of ['OpenEvidenceIntent','RegisterExpenseEvidence','RecordOperatingExpense','PaySupplierInCash'])await grantAt('buyer',action,s.scope);
    for(const who of ['payer','filer'])for(const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence'])await grantAt(who,action,leaf);
    for(const action of ['RecordManualBankTender','AllocateOpenItem']){await grantAt('payer',action,leaf);await A.grant('payer',action);}
    for(const who of ['till','till2'])for(const action of ['OpenEvidenceIntent','ManageCashShift','RegisterCashCountEvidence'])await grantAt(who,action,one.scope);
    // boss holds the right at both places, rooted only where the approval stands; buyer only at the legal entity
    await grantAt('boss','ReverseSupplierPayment',leaf);await A.grant('boss','ReverseSupplierPayment');await A.grant('rooted','ReverseSupplierPayment');await grantAt('buyer','ReverseSupplierPayment',leaf);
    await grantAt('boss','ReverseTenderAllocation',leaf);await A.grant('boss','ReverseTenderAllocation');await A.grant('buyer','PaySupplierInCash');
    for(const who of ['rev1','rev2','till','till2','payer','filer','buyer','boss'])await A.grant(who,'ReviewAction');
    await A.grant('buyer','RecordOperatingExpense');await B.grant('outsider','ReverseSupplierPayment');await grantAt('nobody','RegisterItem',one.scope);
    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const books=async()=>Promise.all(['1000','1010','2000','1500'].map(balance));
    const page=(input={},who='boss',scope=leaf)=>read(who,'payments_back',{entity_id:entity,...input},scope);
    const desk=()=>read('payer','supplier_payment_desk',{entity_id:entity,supplier_id:landlord},leaf);

    // ---- what is owed: three bills of the landlord, one of them at the other shop, and one of somebody else
    const other=(await done('owner','register_party',{party_name:'Synthetic mills',role_key:'supplier'})).party_id;
    const bill=async(s,amount,description,due_date,party_id=landlord)=>{const cost={site_id:s.id,expense_account_id:account['5100'],amount,currency:'XTS',actual_at:now(-60),paid_from:'PAYABLE',description,party_id,due_date};
      const {intent_id}=await done('buyer','open_expense_voucher',{...cost,expires_at:until()},s.scope),voucher_id=(await done('buyer','register_expense_voucher',{...cost,intent_id,captured_at:now(-10)},s.scope)).artifact_id,whole={...cost,voucher_id};
      await reviewBy('rev1',(await done('buyer','request_operating_expense_approval',{...whole,valid_until:until()},A.R)).approval_request_id);
      await done('buyer','b04_record_operating_expense',whole,A.R);return (await admin`SELECT x.open_item_id id FROM fin.expense_voucher x WHERE x.evidence_id=${voucher_id}`)[0].id;};
    await wait(600);   // a drawer cannot be opened before its shop, and a shop cannot be opened in the past
    const rent=await bill(one,'300','Synthetic rent','2035-01-31'),water=await bill(one,'120','Synthetic water','2035-02-28'),far=await bill(two,'90','Synthetic rent of TWO','2035-01-15'),flour=await bill(one,'75','Synthetic flour','2035-03-31',other);

    await role('SUPPLIER_ADVANCE','1500');
    // ---- payments out of the bank: the paper is filed by one person, the payment recorded by another. Without a bill it is on account of shop ONE
    const bank=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;       // its producer (147) is tested in app-supplier-payment
      await tx`INSERT INTO pay.bank_account (id,tenant_id,entity_id,account_alias,currency,masked_reference,state,ledger_account_id) VALUES (${bank},${A.T},${entity},'synthetic-bank','XTS','****0001','ACTIVE',${account['1000']})`;});
    const paidByBank=async(external_ref,amount,lines=[])=>{const facts={bank_account_id:bank,external_ref,amount,currency:'XTS',actual_at:now(-100)};
      const {intent_id}=await done('filer','open_bank_advice',{...facts,expires_at:until()},leaf),evidence_id=(await done('filer','register_bank_advice',{...facts,intent_id,captured_at:now(-10)},leaf)).artifact_id;
      const payment={...facts,party_id:landlord,evidence_id,allocations:lines.map(([open_item_id,x])=>({open_item_id,amount:x})),...(lines.length?{}:{site_id:one.id})};
      await reviewBy('rev1',(await done('payer','request_supplier_payment_approval',{...payment,valid_until:until()},A.R)).approval_request_id);
      return {tender:(await done('payer','b04_record_manual_bank_tender',payment,leaf)).result_id,evidence_id,at:facts.actual_at};};
    // ---- drawers of shop ONE, and a bill paid out of one
    const step=async(who,over)=>{const count={site_id:one.id,custodian_id:P[who],currency:'XTS',...over},{intent_id}=await done(who,'open_cash_sheet',{...count,expires_at:until()},one.scope);
      return done(who,'b04_manage_cash_shift',{...count,sheet_id:(await done(who,'register_cash_sheet',{...count,intent_id,captured_at:now()},one.scope)).artifact_id},one.scope);};
    const paidInCash=async(open_item_id,amount)=>{const facts={site_id:one.id,custodian_id:P.till,party_id:landlord,amount,currency:'XTS',actual_at:now(-5),allocations:[{open_item_id,amount}]};
      const {intent_id}=await done('buyer','open_supplier_voucher',{...facts,expires_at:until()},one.scope),voucher_id=(await done('buyer','register_supplier_voucher',{...facts,intent_id,captured_at:now(-1)},one.scope)).artifact_id;
      await reviewBy('rev1',(await done('buyer','request_supplier_cash_approval',{...facts,voucher_id,valid_until:until()},A.R)).approval_request_id);
      return {tender:(await done('buyer','pay_supplier_in_cash',{...facts,voucher_id},one.scope)).result_id,voucher_id};};
    // every bill comes off a payment first (C-263, its own page)
    const off=async tender=>{for(const r of (await read('boss','paid_bills',{entity_id:entity},leaf)).rows.filter(x=>x.tender_id===tender)){const q={...r.request,reason:'Synthetic: before it is taken back'};
      await reviewBy('rev2',(await done('boss','request_payment_off_bill_approval',{...q,valid_until:until()},A.R)).approval_request_id);await done('boss','b04_reverse_tender_allocation',q,leaf);}};
    const rowOf=async tender=>{const p=await page({tender_id:tender}),{bank_paper,money_back,written_wrong,...rest}=p.payment;assert.deepEqual(rest,p.rows.find(x=>x.tender_id===tender),'the one that is named is the row of the list');return p.payment;};
    const ask=(q,who='boss',scope=A.R)=>send(who,'request_payment_back_approval',{...q,valid_until:until()},scope),asked=async(q,who)=>{const r=await ask(q,who);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.receipt.approval_request_id;};
    const back=(q,who='boss',k)=>send(who,'reverse_supplier_payment',q,leaf,k);
    const mine=async who=>Object.fromEntries((await page({},who)).requests.map(r=>[r.request_id,[r.state,r.can_finish,r.vote_not_counted,r.why_not]]));

    const empty=await page();
    assert.deepEqual([empty.entity_id,empty.supplier_id,empty.may,empty.payment,empty.rows,empty.requests,empty.taken_back,empty.more_rows,empty.more_taken_back],[entity,null,{ask:true,take_back:true},null,[],[],[],false,false]);

    // ======================================================================== a payment on bills: they come off first
    const P1=await paidByBank('TXN-1','250',[[rent,'200'],[water,'20.5']]),r0=await rowOf(P1.tender);
    const {paid_at,recorded_at,...told}=r0;
    assert.deepEqual(told,{tender_id:P1.tender,supplier_id:landlord,supplier_label:'Synthetic landlord',paid_from:'BANK',bank_reference:'TXN-1',account_alias:'synthetic-bank',drawer:null,amount:'250',currency:'XTS',free:'29.5',on_bills:'220.5',used_later:'0',
      why_not:'NOT_FREE',bank_paper:{scope_id:leaf,bank_account_id:bank,amount:'250',currency:'XTS'},money_back:null,written_wrong:null});
    assert.deepEqual([new Date(paid_at).getTime(),Date.parse(recorded_at)>Date.parse(paid_at)],[new Date(P1.at).getTime(),true]);
    const wrong1={tender_id:P1.tender,case:'WRITTEN_WRONG',evidence_id:P1.evidence_id,reason:'Synthetic: never paid like that'};
    await quiet(async()=>refused(ask(wrong1),422,'supplier_payment_reversal_not_free'));
    await admin.unsafe('ANALYZE');       // a database a minute old has no statistics yet; a running one always has
    await off(P1.tender);const r1=await rowOf(P1.tender);
    assert.deepEqual([r1.free,r1.on_bills,r1.used_later,r1.why_not,r1.money_back,r1.written_wrong],['250','0','0',null,{why_not:'BANK_DOCUMENT',choices:[]},{why_not:null,request:{tender_id:P1.tender,case:'WRITTEN_WRONG',evidence_id:P1.evidence_id}}]);
    assert.deepEqual([(await page({supplier_id:other})).rows,await books()],[[],['-250','0','-585','250']]);

    // ======================================================================== the bank sent it back: its paper says when and under which number; the rest of the paper the page knows
    const paper=async(external_ref,over={})=>{const {scope_id,...known}=r1.bank_paper,facts={...known,external_ref,actual_at:now(-20),...over},{intent_id}=await done('filer','open_bank_return_advice',{...facts,expires_at:until()},scope_id);
      return (await done('filer','register_bank_return_advice',{...facts,intent_id,captured_at:now(-1)},scope_id)).artifact_id;};
    await paper('BACK-0',{amount:'249'});await paper('BACK-00',{actual_at:new Date(Date.parse(P1.at)-1000).toISOString()});await paper('TXN-1');
    assert.deepEqual((await rowOf(P1.tender)).money_back,{why_not:'BANK_DOCUMENT',choices:[]},'another amount, before the payment, a number that is used: none of them is this money');
    const B1=await paper('BACK-1'),{money_back}=await rowOf(P1.tender),[way]=money_back.choices;
    assert.deepEqual([money_back.why_not,money_back.choices.length,way.bank_reference,way.why_not,way.request],[null,1,'BACK-1',null,{tender_id:P1.tender,case:'MONEY_BACK',bank_evidence_id:B1}]);
    const wish={...way.request,reason:'Synthetic: the account was closed'};
    await quiet(async()=>{
      for(const bad of [{reason:undefined},{reason:''},{case:'OTHER'},{case:undefined},{tender_id:'x'},{bank_evidence_id:5},{review_id:randomUUID()},{amount:'250'}])assert.equal((await ask({...wish,...bad})).status,400,JSON.stringify(bad));
      await refused(ask({...wish,evidence_id:P1.evidence_id}),422,'supplier_payment_reversal_request_invalid');await refused(ask({...wish,bank_evidence_id:undefined}),422,'supplier_payment_reversal_request_invalid');
      for(const tender_id of [randomUUID(),wish.bank_evidence_id])assert.equal((await ask({...wish,tender_id})).status,403,'no payment to a supplier: in the words of a missing right');
      for(const who of ['payer','buyer','till','nobody','outsider'])assert.equal((await ask(wish,who)).status,403,who);
      assert.equal((await ask(wish,'boss',leaf)).status,403,'the approval of money sits at the root');
      assert.notEqual((await back(wish)).status,200,'nobody has agreed yet');
    });
    const a1=await asked(wish),[wait1]=(await page()).requests;
    assert.deepEqual([wait1.request_id,wait1.mine,wait1.supplier_label,wait1.bank_reference,wait1.in_cash,wait1.amount,wait1.currency,wait1.came_back.bank_reference,wait1.request],[a1,true,'Synthetic landlord','TXN-1',false,'250','XTS','BACK-1',wish],'the request is there whole');
    assert.deepEqual([await mine(),(await page({supplier_id:other})).requests],[{[a1]:['SUBMITTED',false,false,null]},[]]);
    const subject=await read('rev2','review_subject',{request_id:a1}),named=subject.names.find(n=>n.kind==='PAYMENT'),doc=subject.names.find(n=>n.id===B1);
    assert.deepEqual([subject.amount,subject.currency,subject.involved,subject.document.reason,subject.document.case],['250','XTS',false,wish.reason,'MONEY_BACK']);
    assert.deepEqual([named.id,named.label,named.supplier_label,named.amount,doc.document_kind,doc.external_ref,doc.amount],[P1.tender,'TXN-1','Synthetic landlord','250','BANK_RETURN_ADVICE','BACK-1','250']);
    for(const [who,took] of [['payer',true],['filer',true],['buyer',false],['rev1',false]])assert.equal((await read(who,'review_subject',{request_id:a1})).involved,took,who);

    // ---- a vote that does not count, then one that does
    for(const who of ['payer','filer']){const q={...wish,reason:'Synthetic: asked for '+who},id=await asked(q);await reviewBy(who,id);assert.deepEqual((await mine())[id],['APPROVED',false,true,null],who);
      await quiet(async()=>refused(back(q),422,'payment_same_person'));}
    await reviewBy('rev2',a1);assert.deepEqual((await mine())[a1],['APPROVED',true,false,null]);
    for(const scope of [leaf,A.R])assert.deepEqual((await page({},'maker',scope)).requests.map(r=>r.can_finish),[false,false,false],'the Owner reads it and does not finish it without the right');
    const ready=async(who,scope)=>(await page({},who,scope)).requests.filter(r=>r.request_id===a1).map(r=>r.can_finish);
    await A.grant('rooted','ReviewAction');assert.deepEqual([await ready('boss',leaf),await ready('boss',A.R),await ready('buyer',leaf),await ready('rooted',A.R)],[[true],[true],[false],[false]],'the right at both places');
    // the read is one transaction: when it is over inside a longer one, it holds none of the locks of the plan
    await H.as('boss',async tx=>{const [{r}]=await tx`SELECT api.ui_payments_back(${S('boss')},${A.T}::uuid,${leaf}::uuid,${entity}::uuid,NULL::uuid,${P1.tender}::uuid) r`;assert.deepEqual([r.requests.length,r.payment.written_wrong.why_not],[3,null]);
      const [{n}]=await admin`SELECT count(*)::int n FROM pg_locks l WHERE l.locktype='advisory' AND l.mode='ExclusiveLock' AND l.pid=ANY(SELECT a.pid FROM pg_stat_activity a WHERE a.state='idle in transaction')`;assert.equal(n,0,'locks kept by a read');});
    await quiet(async()=>{for(const who of ['payer','buyer','rooted','till','nobody','outsider'])assert.equal((await back(wish,who)).status,403,who);await refused(back({...wish,reason:'another reason'}),409,'APPROVAL_INVALID');});

    // ---- taken back
    const k=key('back'),t1=await back(wish,'boss',k);assert.equal(t1.status,200,JSON.stringify(t1.body));
    assert.deepEqual([(await back(wish,'boss',k)).body.status,await books()],['REPLAYED',['0','0','-585','0']],'the bank has it again and nothing waits with the supplier');
    const after=await page(),[gone]=after.taken_back;
    assert.deepEqual([after.rows,after.requests,after.taken_back.length],[[],[],1],'the payment and every request for it are gone');
    assert.deepEqual([gone.tender_id,gone.reversal_id,gone.case,gone.reason,gone.amount,gone.back_reference,gone.back_drawer,gone.bank_reference],[P1.tender,t1.body.receipt.result_id,'MONEY_BACK',wish.reason,'250','BACK-1',null,'TXN-1']);
    await quiet(async()=>refused(ask(wish),409,'supplier_payment_reversal_already'));assert.equal((await page({tender_id:P1.tender})).payment,null);
    // ---- every other list of this money says so
    const report=async()=>(await read('payer','supplier_payments',{business_id:business},leaf)).rows,bills=async()=>(await read('boss','paid_bills',{entity_id:entity},leaf)).taken_back;
    assert.deepEqual([(await report()).length,(await report()).every(x=>x.taken_back.case==='MONEY_BACK'&&x.taken_back.reason===wish.reason)],[5,true]);
    assert.deepEqual((await bills()).map(x=>[x.still_ahead,x.payment_taken_back.case]),[[null,'MONEY_BACK'],[null,'MONEY_BACK']]);
    assert.deepEqual((await desk()).advances,[]);

    // ======================================================================== written wrong at the bank: 90 went out and 900 was written. The right one bears the same number
    const P2=await paidByBank('TXN-2','900'),r2=await rowOf(P2.tender),wish2={...r2.written_wrong.request,reason:'Synthetic: it was 90, not 900'};
    assert.deepEqual((await bills()).map(x=>x.payment_taken_back.case),['MONEY_BACK','MONEY_BACK']);
    assert.deepEqual((await report()).filter(x=>x.tender_id===P2.tender).map(x=>x.taken_back),[null]);
    await reviewBy('rev2',await asked(wish2));assert.equal((await back(wish2)).status,200);
    assert.deepEqual([(await page()).taken_back.map(x=>[x.case,x.back_reference]),await books()],[[['WRITTEN_WRONG',null],['MONEY_BACK','BACK-1']],['0','0','-585','0']]);
    const P3=await paidByBank('TXN-2','90');assert.deepEqual([(await rowOf(P3.tender)).amount,(await rowOf(P3.tender)).bank_reference,await books()],['90','TXN-2',['-90','0','-585','90']]);
    // ---- a part of it pays a later bill: there is no way back of that, and the page does not send anybody there
    const use={open_item_id:water,tender_id:P3.tender,amount:'30',currency:'XTS'};await reviewBy('rev2',(await done('payer','request_advance_use_approval',{...use,valid_until:until()},A.R)).approval_request_id);await done('payer','b04_allocate_open_item',use,leaf);
    const r3=await rowOf(P3.tender);assert.deepEqual([r3.why_not,r3.free,r3.on_bills,r3.used_later,r3.money_back,r3.written_wrong],['USED_LATER','60','0','30',null,null]);

    // ======================================================================== out of a drawer: the money goes into a drawer that runs now, of the same shop
    await step('till',{action:'OPEN',actual_at:now(-300),counted_amount:'500'});await wait(60);
    const C1=await paidInCash(rent,'40'),c0=await rowOf(C1.tender);
    assert.deepEqual([c0.paid_from,c0.bank_reference,c0.bank_paper,c0.why_not,c0.drawer.custodian_id,c0.drawer.site_label],['CASH',null,null,'NOT_FREE',P.till,'Synthetic ONE']);
    await off(C1.tender);await step('till2',{action:'OPEN',actual_at:now(-1),counted_amount:'10'});
    const c1=await rowOf(C1.tender);
    assert.deepEqual([c1.money_back.why_not,c1.money_back.choices.map(x=>[x.drawer.custodian_id,x.drawer.site_label,x.why_not,x.request]),c1.written_wrong.why_not],[null,[P.till,P.till2].map(custodian_id=>[custodian_id,'Synthetic ONE',null,{tender_id:C1.tender,case:'MONEY_BACK',custodian_id}]),null]);
    // ---- whose drawer it is: till2 has the option 'demo members' part of the clerk, till has none, and the Owner stays the Owner
    const demo=result=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const id=randomUUID();       // the option itself is tested in b04-eng-demo-members
      const plain=(await tx`SELECT attname n FROM pg_attribute WHERE attrelid='ops.command_receipt'::regclass AND attnum>0 AND NOT attisdropped AND attgenerated=''`).map(x=>x.n);
      await tx`INSERT INTO ops.command_receipt ${tx(plain)} SELECT ${tx(plain.map(n=>'n.'+n))} FROM (SELECT x FROM ops.command_receipt x WHERE x.tenant_id=${A.T} ORDER BY x.created_at LIMIT 1) c
        CROSS JOIN LATERAL jsonb_populate_record(c.x,jsonb_build_object('id',${id}::text,'occurrence_id',${id}::text,'action_key','SetDemoMembers','idempotency_key',${id}::text,'request_ref',NULL,'result_projection',${tx.json(result)}::jsonb)) n`;});
    const whose=async (who,input={tender_id:C1.tender})=>(await page(input,who)).payment.money_back.choices.map(x=>[x.drawer.custodian_id===P.till2,x.drawer.mine,x.drawer.part]);
    assert.deepEqual(await whose('boss'),[[false,false,'MEMBER'],[true,false,'MEMBER']],'without the option everybody else is a member');
    await demo({revision:'1',state:'ON',approver_id:P.maker,clerk_id:P.till,registrar_id:null,checker_id:P.boss});await demo({revision:'2',state:'ON',approver_id:P.maker,clerk_id:P.till2,registrar_id:null,checker_id:P.boss});
    await grantAt('till2','ReverseSupplierPayment',leaf);
    assert.deepEqual([await whose('boss'),await whose('till2')],[[[false,false,'MEMBER'],[true,false,'CLERK']],[[false,false,'MEMBER'],[true,true,'CLERK']]],'the newest revision counts; the reader knows the own drawer');
    assert.deepEqual([(await rowOf(C1.tender)).drawer.part,(await admin`SELECT api._ui_member_parts(${A.T}::uuid) m, api._ui_parts(${A.T}::uuid,${[P.maker,P.till2,P.boss,P.till]}::uuid[]) p, api._ui_parts(${A.T}::uuid,'{}'::uuid[]) none`)[0]],
      ['MEMBER',{m:{[P.maker]:'OWNER',[P.till2]:'CLERK',[P.boss]:'CHECKER'},p:['CHECKER','CLERK','MEMBER','OWNER'],none:[]}]);
    const choose=(await read('buyer','supplier_cash',{site_id:one.id},one.scope)),spend=(await read('maker','operating_expenses',{},one.scope)).choices;
    for(const drawers of [choose.drawers,...(spend?[spend.drawers]:[])])assert.deepEqual(drawers.map(d=>[d.custodian_id===P.till2,d.mine,d.part]),[[false,false,'MEMBER'],[true,false,'CLERK']],'where money is given out of a drawer too');
    assert.ok(!/"(expected|counted|balance|opening_amount|holds)"/.test(JSON.stringify(await page())),'no answer says what a drawer holds');
    const wish4={...c1.money_back.choices[1].request,reason:'Synthetic: the landlord brought it back'},a4=await asked(wish4),view=await read('rev2','review_subject',{request_id:a4});
    assert.deepEqual([view.names.find(n=>n.kind==='PAYMENT').in_cash,view.names.find(n=>n.kind==='DRAWER').id,view.names.find(n=>n.kind==='DRAWER').label],[true,P.till2,'Synthetic ONE']);
    for(const [who,took] of [['till',true],['till2',true],['buyer',true],['payer',false]])assert.equal((await read(who,'review_subject',{request_id:a4})).involved,took,who);
    // ---- agreed to, and then that drawer is closed, and another one opened by the same person
    await reviewBy('rev2',a4);assert.deepEqual((await mine())[a4],['APPROVED',true,false,null]);
    await step('till2',{action:'CLOSE',actual_at:now(-1),counted_amount:'10'});
    assert.deepEqual([(await mine())[a4],(await rowOf(C1.tender)).money_back.choices.length],[['APPROVED',false,false,'supplier_payment_reversal_no_shift'],1]);
    await step('till2',{action:'OPEN',actual_at:now(-1),counted_amount:'10'});
    assert.deepEqual((await mine())[a4],['APPROVED',false,false,'DRAWER_CHANGED']);await quiet(async()=>assert.notEqual((await back(wish4)).status,200));
    const again={...wish4,reason:'Synthetic: the landlord brought it back, asked again'};await reviewBy('rev2',await asked(again));assert.equal((await back(again)).status,200);
    const [came]=(await page()).taken_back;assert.deepEqual([came.tender_id,came.case,came.back_reference,came.back_drawer.custodian_id,came.back_drawer.site_label,came.back_drawer.mine,came.back_drawer.part,await books()],[C1.tender,'MONEY_BACK',null,P.till2,'Synthetic ONE',false,'CLERK',['-90','0','-555','60']]);
    assert.deepEqual((await read('buyer','supplier_cash',{site_id:one.id},one.scope)).payments.map(x=>[x.tender_id,x.taken_back?.case]),[[C1.tender,'MONEY_BACK']]);

    // ---- written wrong: only while the drawer that "paid" still runs
    const C2=await paidInCash(rent,'50'),C3=await paidInCash(rent,'60');for(const c of [C2,C3])await off(c.tender);
    const wish5={...(await rowOf(C2.tender)).written_wrong.request,reason:'Synthetic: nobody was paid'};await reviewBy('rev2',await asked(wish5));assert.equal((await back(wish5)).status,200);
    assert.deepEqual([(await page()).taken_back[0].back_drawer.custodian_id,(await books())[1]],[P.till,'-60'],'the cash is on record again in the same drawer');
    await wait(20);await step('till',{action:'CLOSE',actual_at:now(-1),counted_amount:'400'});
    const late=await rowOf(C3.tender);assert.deepEqual([late.written_wrong,late.money_back.choices.map(x=>x.drawer.custodian_id)],[{why_not:'SUPPLIER_PAYMENT_DRAWER_CLOSED',request:null},[P.till2]]);
    await step('till2',{action:'CLOSE',actual_at:now(-1),counted_amount:'50'});
    assert.deepEqual((await rowOf(C3.tender)).money_back,{why_not:'NO_DRAWER',choices:[]});
    await demo({revision:'10',state:'OFF',approver_id:P.maker,clerk_id:P.till2,registrar_id:null,checker_id:P.boss});       // 10 is newer than 2
    assert.deepEqual([(await page({},'till2')).taken_back.filter(x=>x.back_drawer).map(x=>[x.back_drawer.custodian_id===P.till2,x.back_drawer.mine,x.back_drawer.part]),(await admin`SELECT api._ui_member_parts(${A.T}::uuid) m`)[0].m],
      [[[false,false,'MEMBER'],[true,true,'MEMBER']],{[P.maker]:'OWNER'}],'switched off: a member again');

    // ======================================================================== the Owner at the root; who may read; the live marker
    const top=await page({},'maker',A.R),none=await read('maker','payments_back',{},A.R),deep=await page({},'rooted',A.R);
    assert.deepEqual([top.rows.length,top.taken_back.length,top.may,none,deep.may],[2,4,{ask:false,take_back:false},{rows:[]},{ask:true,take_back:false}]);
    assert.deepEqual((await page({},'buyer')).may,{ask:false,take_back:false});
    await closed(['payer','till','filer','nobody','outsider','rev1','rooted'],'payments_back',{entity_id:entity},leaf);await closed(['payer','buyer','nobody','outsider'],'payments_back',{entity_id:entity},A.R);
    await closed(['boss','maker'],'payments_back',{entity_id:randomUUID()},A.R);await closed(['boss','maker'],'payments_back',{entity_id:entity},businessScope);
    for(const tender_id of [randomUUID(),business])await closed(['boss','maker'],'payments_back',{entity_id:entity,tender_id},A.R);
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('boss','payments_back',{entity_id:entity},leaf),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'payments_back',{entity_id:entity},leaf);
      await assert.rejects(()=>H.as('boss',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('boss')},${A.T}::uuid,${A.R}::uuid,'ReverseSupplierPayment',${tx.json(wrong1)}::jsonb)`),/SYNTHETIC_CONTEXT_REQUIRED/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({back:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
