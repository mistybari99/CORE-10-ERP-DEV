// What a payment paid of a supplier's bill is taken off that bill again (C-263 ReverseTenderAllocation, C10-PURCHASE's 248, #511; Center K-145 (1), H-21.38). From the wrong bill to the right
// one through the production route, as the restricted application login, in a throwaway synthetic database. Checked here:
//   * one read names every payment that stands on a bill, with the whole request but for the reason; nobody types a number;
//   * another person agrees; who took part in the payment or the bill is told that their vote will not count: who recorded it, who registered its paper, who entered the bill, the cashier who paid;
//   * what stands against an approval is said before somebody tries, and the read keeps no lock of the plan;
//   * the bill is open again, no money moves, the money waits for another bill and then pays it; the accounts agree;
//   * who may see and do what, at which scope; refusals write nothing; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['request_payment_off_bill_approval','b04_reverse_tender_allocation'];
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['paid_bills']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.b04_open_items?.ops??[],live?OPS:[]);
    }
  });
  test('A payment on the wrong bill is taken off it with another person, and pays the right one, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-offbill-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_offbill')
        psql(run_pg.migration_sql(Path('migrations')),db='app_offbill')
        subprocess.run(['node','tests/app-payment-off-a-bill.test.mjs',str(sock),'app_offbill'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.off,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','boss','payer','buyer','till','filer','rooted','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('ob',[...members,'outsider'],{socketDir,database});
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
      for(const t of ['fin.expense_voucher','pay.tender','fin.open_item','fin.open_item_allocation','ops.evidence_artifact','fin.journal','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
        assert.equal(d[t],undefined,t);};

    // ---- one entity, a business with two shops; who is paid, accounts, an open period
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID(),business=randomUUID(),businessScope=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-offbill',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-offbill',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-offbill')`;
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
    for(const s of [one,two])for(const action of ['OpenEvidenceIntent','RegisterExpenseEvidence','RecordOperatingExpense'])await grantAt('buyer',action,s.scope);
    for(const who of ['payer','filer'])for(const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence'])await grantAt(who,action,leaf);
    for(const action of ['RecordManualBankTender','AllocateOpenItem']){await grantAt('payer',action,leaf);await A.grant('payer',action);}
    for(const action of ['OpenEvidenceIntent','ManageCashShift','RegisterCashCountEvidence'])await grantAt('till',action,one.scope);
    // boss holds the right at both places, rooted only where the approval stands; buyer only at the legal entity
    await grantAt('boss','ReverseTenderAllocation',leaf);await A.grant('boss','ReverseTenderAllocation');await A.grant('rooted','ReverseTenderAllocation');await grantAt('buyer','ReverseTenderAllocation',leaf);
    for(const who of ['rev1','rev2','till','payer','filer','buyer','boss'])await A.grant(who,'ReviewAction');
    await A.grant('buyer','RecordOperatingExpense');await B.grant('outsider','ReverseTenderAllocation');await grantAt('nobody','RegisterItem',one.scope);
    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const books=async()=>Promise.all(['1000','1010','2000','1500'].map(balance));
    const page=(input={},who='boss',scope=leaf)=>read(who,'paid_bills',{entity_id:entity,...input},scope);
    const desk=()=>read('payer','supplier_payment_desk',{entity_id:entity,supplier_id:landlord},leaf);

    // ---- what is owed: three bills of the landlord, one of them at the other shop, and one of somebody else
    const other=(await done('owner','register_party',{party_name:'Synthetic mills',role_key:'supplier'})).party_id;
    const bill=async(s,amount,description,due_date,party_id=landlord)=>{const cost={site_id:s.id,expense_account_id:account['5100'],amount,currency:'XTS',actual_at:now(-60),paid_from:'PAYABLE',description,party_id,due_date};
      const {intent_id}=await done('buyer','open_expense_voucher',{...cost,expires_at:until()},s.scope),voucher_id=(await done('buyer','register_expense_voucher',{...cost,intent_id,captured_at:now(-10)},s.scope)).artifact_id,whole={...cost,voucher_id};
      await reviewBy('rev1',(await done('buyer','request_operating_expense_approval',{...whole,valid_until:until()},A.R)).approval_request_id);
      await done('buyer','b04_record_operating_expense',whole,A.R);return (await admin`SELECT x.open_item_id id FROM fin.expense_voucher x WHERE x.evidence_id=${voucher_id}`)[0].id;};
    await wait(600);   // a drawer cannot be opened before its shop, and a shop cannot be opened in the past
    const rent=await bill(one,'300','Synthetic rent','2035-01-31'),water=await bill(one,'120','Synthetic water','2035-02-28'),far=await bill(two,'90','Synthetic rent of TWO','2035-01-15'),flour=await bill(one,'75','Synthetic flour','2035-03-31',other);

    // ---- payments out of the bank: the paper is filed by one person, the payment recorded by another
    const bank=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;       // its producer (147) is tested in app-supplier-payment
      await tx`INSERT INTO pay.bank_account (id,tenant_id,entity_id,account_alias,currency,masked_reference,state,ledger_account_id) VALUES (${bank},${A.T},${entity},'synthetic-bank','XTS','****0001','ACTIVE',${account['1000']})`;});
    const paidByBank=async(external_ref,lines,party_id=landlord)=>{const amount=String(lines.reduce((n,[,x])=>n+Number(x),0)),facts={bank_account_id:bank,external_ref,amount,currency:'XTS',actual_at:now(-100)};
      const {intent_id}=await done('filer','open_bank_advice',{...facts,expires_at:until()},leaf),evidence_id=(await done('filer','register_bank_advice',{...facts,intent_id,captured_at:now(-10)},leaf)).artifact_id;
      const payment={...facts,party_id,evidence_id,allocations:lines.map(([open_item_id,x])=>({open_item_id,amount:x}))};
      await reviewBy('rev1',(await done('payer','request_supplier_payment_approval',{...payment,valid_until:until()},A.R)).approval_request_id);
      return {tender:(await done('payer','b04_record_manual_bank_tender',payment,leaf)).result_id,evidence_id,at:facts.actual_at};};
    const empty=await page();
    assert.deepEqual([empty.entity_id,empty.supplier_id,empty.may,empty.rows,empty.requests,empty.taken_back,empty.more_rows,empty.more_taken_back],[entity,null,{ask:true,take_back:true},[],[],[],false,false]);
    const P1=await paidByBank('TXN-1',[[rent,'200'],[water,'20.5']]),P2=await paidByBank('TXN-2',[[flour,'75']],other);
    assert.deepEqual(await books(),['-295.5','0','-289.5','0']);

    // ======================================================================== what stands on a bill
    const early=await page();
    assert.deepEqual(early.rows.map(x=>[x.why_not,x.request]),Array(3).fill(['ACCOUNT_ROLE_UNASSIGNED',null]),'there is no account for money paid ahead yet');
    await role('SUPPLIER_ADVANCE','1500');
    const all=await page(),only=(await page({supplier_id:landlord})).rows,row=only.find(x=>x.description==='Synthetic rent');
    assert.deepEqual([all.rows[0].description,all.rows.length,only.length,all.rows.every(x=>x.why_not===null)],['Synthetic flour',3,2,true],'the newest payment first; one supplier or all');
    const {allocation_id,...told}=row;
    assert.deepEqual(told,{supplier_id:landlord,supplier_label:'Synthetic landlord',bill_number:null,description:'Synthetic rent',bill_date:null,due_date:'2035-01-31',bill_amount:'300',business_id:business,business_label:'Synthetic bakery',
      site_id:one.id,site_label:'Synthetic ONE',tender_id:P1.tender,paid_at:row.paid_at,bank_reference:'TXN-1',in_cash:false,amount:'200',currency:'XTS',why_not:null,
      request:{allocation_id,reversal_amount:'200',currency:'XTS',evidence_id:P1.evidence_id}});
    assert.equal(new Date(row.paid_at).getTime(),new Date(P1.at).getTime());

    // ======================================================================== asked for
    const wish={...row.request,reason:'Synthetic: it was the water bill'};
    const ask=(q,who='boss',scope=A.R)=>send(who,'request_payment_off_bill_approval',{...q,valid_until:until()},scope),asked=async(q,who)=>{const r=await ask(q,who);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.receipt.approval_request_id;};
    const back=(q,who='boss',k)=>send(who,'b04_reverse_tender_allocation',q,leaf,k);
    const mine=async(who)=>Object.fromEntries((await page({},who)).requests.map(r=>[r.request_id,[r.state,r.can_finish,r.vote_not_counted,r.why_not]]));
    await quiet(async()=>{
      for(const bad of [{reason:undefined},{reason:''},{reversal_amount:200},{allocation_id:'x'},{review_id:randomUUID()},{allocation_kind:'PAY_TENDER_LINE'}])assert.equal((await ask({...wish,...bad})).status,400,JSON.stringify(bad));
      await refused(ask({...wish,reversal_amount:'0'}),422,'allocation_reversal_request_invalid');
      await refused(ask({...wish,evidence_id:P2.evidence_id}),422,'allocation_reversal_evidence_not_of_payment');await refused(ask({...wish,reversal_amount:'201'}),422,'allocation_reversal_above_original');
      await refused(ask({...wish,reversal_amount:'199'}),409,'PAYMENT_PARTIAL_REVERSAL_HELD');
      assert.equal((await ask({...wish,allocation_id:randomUUID()})).status,403,'one that does not exist, in the words of a missing right');
      for(const who of ['payer','buyer','till','nobody','outsider'])assert.equal((await ask(wish,who)).status,403,who);
      assert.equal((await ask(wish,'boss',leaf)).status,403,'the approval of money sits at the root');
      assert.notEqual((await back(wish)).status,200,'nobody has agreed yet');
    });
    const a1=await asked(wish),[wait1]=(await page()).requests;
    assert.deepEqual([wait1.request_id,wait1.mine,wait1.supplier_id,wait1.supplier_label,wait1.bill_number,wait1.description,wait1.bank_reference,wait1.in_cash,wait1.request],[a1,true,landlord,'Synthetic landlord',null,'Synthetic rent','TXN-1',false,wish],'the request is there whole');
    assert.deepEqual([await mine(),(await page({supplier_id:other})).requests],[{[a1]:['SUBMITTED',false,false,null]},[]]);
    const subject=await read('rev2','review_subject',{request_id:a1}),named=subject.names.find(n=>n.kind==='BILL_PAYMENT');
    assert.deepEqual([subject.amount,subject.currency,subject.involved,subject.document.reason],['200','XTS',false,wish.reason]);
    assert.deepEqual([named.id,named.label,named.supplier_label,named.bank_reference,named.in_cash,named.amount,named.currency],[allocation_id,'Synthetic rent','Synthetic landlord','TXN-1',false,'200','XTS']);
    for(const who of ['payer','filer','buyer'])assert.equal((await read(who,'review_subject',{request_id:a1})).involved,true,who+' took part');
    assert.equal((await read('rev1','review_subject',{request_id:a1})).involved,false,'who agreed to the payment may agree to this too');

    // ---- a vote that does not count, then one that does
    for(const who of ['payer','filer','buyer']){const id=await asked({...wish,reason:'Synthetic: asked for '+who});await reviewBy(who,id);assert.deepEqual((await mine())[id],['APPROVED',false,true,null],who);
      await quiet(async()=>refused(back({...wish,reason:'Synthetic: asked for '+who}),422,'payment_same_person'));}
    await reviewBy('rev2',a1);assert.deepEqual((await mine())[a1],['APPROVED',true,false,null]);
    for(const scope of [leaf,A.R])assert.deepEqual((await page({},'maker',scope)).requests.map(r=>r.can_finish),[false,false,false,false],'the Owner reads it and does not finish it without the right');
    // the read is one transaction: when it is over inside a longer one, it holds none of the locks of the plan
    await H.as('boss',async tx=>{const [{r}]=await tx`SELECT api.ui_paid_bills(${S('boss')},${A.T}::uuid,${leaf}::uuid,${entity}::uuid,NULL::uuid) r`;assert.equal(r.requests.length,4);
      const [{n}]=await admin`SELECT count(*)::int n FROM pg_locks l WHERE l.locktype='advisory' AND l.mode='ExclusiveLock' AND l.pid=ANY(SELECT a.pid FROM pg_stat_activity a WHERE a.state='idle in transaction')`;assert.equal(n,0,'locks kept by a read');});

    // ======================================================================== taken off
    await quiet(async()=>{for(const who of ['payer','buyer','rooted','till','nobody','outsider'])assert.equal((await back(wish,who)).status,403,who);await refused(back({...wish,reason:'another reason'}),409,'APPROVAL_INVALID');});
    const k=key('back'),r1=await back(wish,'boss',k);assert.equal(r1.status,200,JSON.stringify(r1.body));
    assert.deepEqual([(await back(wish,'boss',k)).body.status,await books()],['REPLAYED',['-295.5','0','-489.5','200']],'the bank does not move');
    const after=await page(),[gone]=after.taken_back;
    assert.deepEqual([after.rows.map(x=>x.description),after.requests,after.taken_back.length],[['Synthetic flour','Synthetic water'],[],1],'the row and every request for it are gone');
    assert.deepEqual([gone.allocation_id,gone.description,gone.amount,gone.reason,gone.still_ahead,gone.bank_reference],[allocation_id,'Synthetic rent','200',wish.reason,'200','TXN-1']);
    await quiet(async()=>refused(ask(wish),409,'allocation_reversal_already_reversed'));
    // ---- the money waits for another bill, and pays it
    const [ahead]=(await desk()).advances;assert.deepEqual([(await desk()).advances.length,ahead.tender_id,ahead.open,ahead.site_id],[1,P1.tender,'200',one.id]);
    const use={open_item_id:water,tender_id:P1.tender,amount:'99.5',currency:'XTS'};await reviewBy('rev2',(await done('payer','request_advance_use_approval',{...use,valid_until:until()},A.R)).approval_request_id);await done('payer','b04_allocate_open_item',use,leaf);
    const used=await page();assert.deepEqual([used.taken_back[0].still_ahead,used.rows.length,await books()],['100.5',2,['-295.5','0','-390','100.5']],'the use of the money is no payment that can be taken off here');
    assert.deepEqual((await desk()).bills.map(b=>[b.open_item_id,b.open]).sort(),[[far,'90'],[rent,'300']].sort());

    // ======================================================================== agreed to, and then the account for money paid ahead changes
    const w2=used.rows.find(x=>x.description==='Synthetic water'),wish2={...w2.request,reason:'Synthetic: twice'},a2=await asked(wish2);await reviewBy('rev2',a2);assert.deepEqual((await mine())[a2],['APPROVED',true,false,null]);
    const spare=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,'1510','ASSET',NULL::text) AS id`)[0].id;account['1510']=spare;
    const put=(id,on)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account_role_assignment SET account_id=${id} WHERE entity_id=${entity} AND role_key='SUPPLIER_ADVANCE'`;});
    await put(spare);assert.deepEqual((await mine())[a2],['APPROVED',false,false,'ADVANCE_ACCOUNT_CHANGED']);await quiet(async()=>assert.notEqual((await back(wish2)).status,200));await put(account['1500']);
    assert.deepEqual((await mine())[a2],['APPROVED',true,false,null]);

    // ======================================================================== paid out of a drawer: the cashier's vote does not count either
    const step=async over=>{const count={site_id:one.id,custodian_id:P.till,currency:'XTS',...over},{intent_id}=await done('till','open_cash_sheet',{...count,expires_at:until()},one.scope);
      return done('till','b04_manage_cash_shift',{...count,sheet_id:(await done('till','register_cash_sheet',{...count,intent_id,captured_at:now()},one.scope)).artifact_id},one.scope);};
    await step({action:'OPEN',actual_at:now(-300),counted_amount:'500'});await wait(60);
    const [{policy}]=await admin`SELECT coalesce(j.policy_version_id,j.default_route_id) policy FROM fin.journal j WHERE j.tenant_id=${A.T} ORDER BY j.created_at LIMIT 1`;
    const {seedEvidence}=makeFixtures(admin,P.maker),paper=(await seedEvidence(A.T,A.R,A.vf,{key:key('ev'),body:JSON.stringify({synthetic:randomUUID()})})).artifact,occ=randomUUID();
    await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${occ},${A.T},1,now(),now(),'synthetic.direct',${occ},${'0'.repeat(64)},${P.payer},now(),now(),'RECORDED')`;
    await admin`SELECT api._post_supplier_cash_payment(${A.T}::uuid,${occ}::uuid,${P.payer}::uuid,${P.rev1}::uuid,${policy}::uuid,${admin.json({site_id:one.id,custodian_id:P.till,party_id:landlord,amount:'40',currency:'XTS',actual_at:now(-5),evidence_id:paper})}::jsonb,
      ${admin.json([{open_item_id:rent,amount:'40'}])}::jsonb,'{}'::jsonb)`;
    const [cash]=(await page()).rows;assert.deepEqual([cash.description,cash.in_cash,cash.bank_reference,cash.amount],['Synthetic rent',true,null,'40']);
    const wish3={...cash.request,reason:'Synthetic: not this one'},a3=await asked(wish3),view=await read('till','review_subject',{request_id:a3});
    assert.deepEqual([view.involved,view.names.find(n=>n.kind==='BILL_PAYMENT').in_cash,(await read('filer','review_subject',{request_id:a3})).involved],[true,true,false]);
    await reviewBy('till',a3);assert.deepEqual((await mine())[a3],['APPROVED',false,true,null]);

    // ======================================================================== the Owner at the root; who may read; the live marker
    const top=await page({},'maker',A.R),none=await read('maker','paid_bills',{},A.R),deep=await page({},'rooted',A.R);
    assert.deepEqual([top.rows.length,top.may,top.requests.length,none,deep.may],[3,{ask:false,take_back:false},2,{rows:[]},{ask:true,take_back:false}]);
    assert.deepEqual((await page({},'buyer')).may,{ask:false,take_back:false});
    // agreed to and ready: for whoever has the right at both places, not at one of them (rooted may not vote, so nobody else's requests are shown there)
    const ready=async(who,scope)=>(await page({},who,scope)).requests.filter(r=>r.request_id===a2).map(r=>r.can_finish);
    await A.grant('rooted','ReviewAction');assert.deepEqual([await ready('boss',leaf),await ready('boss',A.R),await ready('buyer',leaf),await ready('rooted',A.R)],[[true],[true],[false],[false]]);
    await closed(['payer','till','filer','nobody','outsider','rev1','rooted'],'paid_bills',{entity_id:entity},leaf);await closed(['payer','buyer','nobody','outsider'],'paid_bills',{entity_id:entity},A.R);
    await closed(['boss','maker'],'paid_bills',{entity_id:randomUUID()},A.R);await closed(['boss','maker'],'paid_bills',{entity_id:entity},businessScope);
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('boss','paid_bills',{entity_id:entity},leaf),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'paid_bills',{entity_id:entity},leaf);
      await assert.rejects(()=>H.as('boss',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('boss')},${A.T}::uuid,${A.R}::uuid,'ReverseTenderAllocation',${tx.json({...wish2,allocation_kind:'FIN_OPEN_ITEM'})}::jsonb)`),/SYNTHETIC_CONTEXT_REQUIRED/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({off:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
