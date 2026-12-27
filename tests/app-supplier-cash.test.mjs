// A supplier's bills paid in cash out of a drawer (PaySupplierInCash, C-328; Center K-212, K-145 (4), K-155 (8), K-162 (3), K-168 (4)). From the voucher to the books through
// the production route, as the restricted application login, in a throwaway synthetic database. Checked here:
//   * one read gives a shop its suppliers, bills and running drawers, and never what a drawer holds; a bill of another shop is not among them;
//   * the voucher, the approval and the payment say the same thing; what stands against an approval is said before somebody tries;
//   * who took part is told that their vote will not count: the cashier, who registered the voucher, who entered a bill; and the cashier again when the money left over is used;
//   * the payment is on the page, on the report and on the page of bank payments, marked as cash; the accounts agree;
//   * who may see and do what, at which scope; refusals write nothing; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['open_supplier_voucher','register_supplier_voucher','request_supplier_cash_approval','pay_supplier_in_cash'];
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['supplier_cash']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.supplier_cash?.ops??[],live?OPS:[]);
    }
  });
  test('The bills of a supplier are paid out of a drawer, with a voucher and another person, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-supcash-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_supcash')
        psql(run_pg.migration_sql(Path('migrations')),db='app_supcash')
        subprocess.run(['node','tests/app-supplier-cash.test.mjs',str(sock),'app_supcash'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.cash,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','manager','manager2','buyer','till','clerk','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('sc',[...members,'outsider'],{socketDir,database});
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
      for(const t of ['fin.expense_voucher','pay.tender','fin.open_item','ops.evidence_artifact','fin.journal','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
        assert.equal(d[t],undefined,t);};

    // ---- one entity, a business with two shops; who is paid, accounts, an open period
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID(),business=randomUUID(),businessScope=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-supcash',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-supcash',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-supcash')`;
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
    for(const [code,kind] of [['1010','ASSET'],['1020','ASSET'],['2000','LIABILITY'],['2300','LIABILITY'],['1500','ASSET'],['5000','EXPENSE'],['5100','EXPENSE']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await grantAt('owner','SetAccountRole',leaf);
    const role=(role_key,code)=>done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    await role('COST_OF_GOODS','5000');await role('CASH_ON_HAND','1010');await role('SUPPLIER_PAYABLE','2000');
    for(const [who,s] of [['manager',one],['manager2',two]])await grantAt(who,'PaySupplierInCash',s.scope);
    for(const s of [one,two])for(const action of ['OpenEvidenceIntent','RegisterExpenseEvidence','RecordOperatingExpense'])await grantAt('buyer',action,s.scope);
    for(const who of ['manager','clerk'])for(const action of ['OpenEvidenceIntent','RegisterExpenseEvidence'])await grantAt(who,action,one.scope);
    for(const action of ['OpenEvidenceIntent','ManageCashShift','RegisterCashCountEvidence'])await grantAt('till',action,one.scope);
    for(const who of ['rev1','rev2','till','clerk','buyer'])await A.grant(who,'ReviewAction');
    await A.grant('manager','PaySupplierInCash');await A.grant('buyer','RecordOperatingExpense');await B.grant('outsider','PaySupplierInCash');await grantAt('nobody','RegisterItem',one.scope);
    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const page=(who='manager',input={},scope=one.scope)=>read(who,'supplier_cash',input,scope);

    // ---- what is owed: three bills of the landlord, one of them at the other shop; the buyer wrote them down (C-318, still owed)
    let no=0;const bill=async(s,amount,description,due_date)=>{const cost={site_id:s.id,expense_account_id:account['5100'],amount,currency:'XTS',actual_at:now(-60),paid_from:'PAYABLE',description,party_id:landlord,due_date};
      const {intent_id}=await done('buyer','open_expense_voucher',{...cost,expires_at:until()},s.scope),voucher_id=(await done('buyer','register_expense_voucher',{...cost,intent_id,captured_at:now(-10)},s.scope)).artifact_id,whole={...cost,voucher_id};
      await reviewBy('rev1',(await done('buyer','request_operating_expense_approval',{...whole,valid_until:until()},A.R)).approval_request_id);
      await done('buyer','b04_record_operating_expense',whole,A.R);return (await admin`SELECT x.open_item_id id FROM fin.expense_voucher x WHERE x.evidence_id=${voucher_id}`)[0].id;};
    // A drawer cannot be opened before its shop, and a shop cannot be opened in the past.
    await wait(600);
    const rent=await bill(one,'300','Synthetic rent','2035-01-31'),water=await bill(one,'120','Synthetic water','2035-02-28'),far=await bill(two,'90','Synthetic rent of TWO','2035-01-15');
    const none=await page('manager',{supplier_id:landlord});
    assert.deepEqual([none.site_id,none.site_label,none.currency,none.may,none.advance_ready,none.drawers,none.shops],[one.id,'Synthetic ONE','XTS',{register:true,ask:true,pay:true},false,[],[]]);
    assert.deepEqual([none.vouchers,none.requests,none.payments,none.more_bills,none.more_vouchers,none.more_payments],[[],[],[],false,false,false]);
    assert.deepEqual(none.rows,[{supplier_id:landlord,supplier_label:'Synthetic landlord',owed:'420',bills:2,first_due:'2035-01-31'}],'what the other shop owes is not here');
    assert.deepEqual(none.bills.map(b=>[b.open_item_id,b.bill_number,b.description,b.due_date,b.amount,b.open]),[[rent,null,'Synthetic rent','2035-01-31','300','300'],[water,null,'Synthetic water','2035-02-28','120','120']]);
    // the moment from which a payment can be for that bill: the page says it before the voucher is registered (C10-FLOW, 8117814842)
    const posted=Object.fromEntries((await admin`SELECT i.id, j.posted_at AS at FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id JOIN fin.journal j ON j.id=l.journal_id WHERE i.id=ANY(${[rent,water]}::uuid[])`).map(x=>[x.id,new Date(x.at).getTime()]));
    assert.deepEqual(none.bills.map(b=>new Date(b.posted_at).getTime()),[posted[rent],posted[water]]);
    assert.deepEqual((await page()).bills,[],'the bills of a supplier who is named');
    assert.deepEqual((await page('manager2',{supplier_id:landlord},two.scope)).bills.map(b=>[b.open_item_id,b.open]),[[far,'90']]);

    // ---- a drawer is opened and counted: 500 in it. The page names the drawer and never what it holds
    const step=async over=>{const count={site_id:one.id,custodian_id:P.till,currency:'XTS',...over},{intent_id}=await done('till','open_cash_sheet',{...count,expires_at:until()},one.scope);
      return (await done('till','b04_manage_cash_shift',{...count,sheet_id:(await done('till','register_cash_sheet',{...count,intent_id,captured_at:now()},one.scope)).artifact_id},one.scope)).result_id;};
    await step({action:'OPEN',actual_at:now(-300),counted_amount:'500'});
    const {drawers}=await page();assert.deepEqual([drawers.map(d=>[d.custodian_id,d.mine]),Object.keys(drawers[0]).sort()],[[[P.till,false]],['custodian_id','mine','opened_at','part']]);
    assert.deepEqual((await page('manager2',{},two.scope)).drawers,[],'the drawers of the own shop');const drawer={site_label:'Synthetic ONE',opened_at:drawers[0].opened_at,mine:false,part:'MEMBER'};

    // ======================================================================== the voucher
    const pay=(amount,lines,over={})=>({site_id:one.id,custodian_id:P.till,party_id:landlord,amount,currency:'XTS',actual_at:now(-100),allocations:lines.map(([open_item_id,amount])=>({open_item_id,amount})),...over});
    const file=async(who,q)=>{const {intent_id}=await done(who,'open_supplier_voucher',{...q,expires_at:until()},one.scope);
      return {...q,voucher_id:(await done(who,'register_supplier_voucher',{...q,intent_id,captured_at:now(-10)},one.scope)).artifact_id};};
    const ask=(q,who='manager')=>send(who,'request_supplier_cash_approval',{...q,valid_until:until()},A.R),asked=async q=>{const r=await ask(q);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.receipt.approval_request_id;};
    const give=(q,who='manager',k)=>send(who,'pay_supplier_in_cash',q,one.scope,k);
    const first=pay('350',[[rent,'300'],[water,'50']]);
    await quiet(async()=>{
      for(const bad of [{allocations:[]},{allocations:[{open_item_id:rent,amount:'0'}]},{allocations:[{open_item_id:rent}]},{amount:350},{x:1}])for(const op of ['open_supplier_voucher'])
        assert.equal((await send('clerk',op,{...first,expires_at:until(),...bad},one.scope)).status,400,op+JSON.stringify(bad));
      for(const who of ['till','nobody','outsider'])assert.equal((await send(who,'register_supplier_voucher',{...first,intent_id:randomUUID(),captured_at:now(-10)},one.scope)).status,403,who);
    });
    const A1=await file('clerk',first),[paper]=(await page()).vouchers;
    assert.equal(paper.why_not,null,'nothing stands against it');
    assert.deepEqual([paper.voucher_id,paper.mine,paper.site_label,paper.supplier_label,paper.drawer,paper.payment],[A1.voucher_id,false,'Synthetic ONE','Synthetic landlord',{...drawer,state:'OPEN'},A1],'the paper is the whole payment');
    await quiet(async()=>{
      for(const [over,why] of [[{amount:'351'},'cash_payment_evidence_mismatch'],[{voucher_id:randomUUID()},'cash_payment_evidence_unknown']])await refused(ask({...A1,...over}),422,why);
      for(const who of ['clerk','till','nobody','outsider','manager2'])assert.equal((await ask(A1,who)).status,403,who);
      assert.notEqual((await give(A1)).status,200,'nobody has agreed yet');
    });
    // a bill of the other shop is unknown here; more than the drawer holds
    for(const [q,why] of [[pay('10',[[far,'10']]),'supplier_payment_open_item_unknown'],[pay('501',[[rent,'300']]),'cash_payment_not_enough_cash']]){const v=await file('manager',q);await quiet(async()=>refused(ask(v),422,why));
      const all=(await page()).vouchers;assert.deepEqual([all.find(x=>x.voucher_id===v.voucher_id).why_not,all.find(x=>x.voucher_id===A1.voucher_id).why_not],[why,null],'the paper says it before anybody is asked');}

    // ======================================================================== another person agrees
    const a1=await asked(A1),mine=()=>page().then(p=>Object.fromEntries(p.requests.map(r=>[r.request_id,[r.state,r.can_finish,r.vote_not_counted,r.why_not]])));
    const [wait1]=(await page()).requests;
    assert.deepEqual([wait1.request_id,wait1.mine,wait1.site_label,wait1.supplier_label,wait1.drawer,wait1.payment],[a1,true,'Synthetic ONE','Synthetic landlord',{...drawer,state:'OPEN'},A1]);
    assert.deepEqual(await mine(),{[a1]:['SUBMITTED',false,false,null]});
    const subject=await read('rev1','review_subject',{request_id:a1});
    assert.deepEqual([subject.amount,subject.currency,subject.involved],['350','XTS',false]);
    assert.deepEqual(subject.names.filter(n=>['BILL','PARTY','SITE','DRAWER'].includes(n.kind)).map(n=>[n.kind,n.label]),[['BILL','Synthetic rent'],['BILL','Synthetic water'],['DRAWER','Synthetic ONE'],['PARTY','Synthetic landlord'],['SITE','Synthetic ONE']]);
    for(const who of ['till','clerk','buyer'])assert.equal((await read(who,'review_subject',{request_id:a1})).involved,true,who+' took part');
    await reviewBy('till',a1);assert.deepEqual(await mine(),{[a1]:['APPROVED',false,true,null]},'the vote of the cashier');
    await quiet(async()=>refused(give(A1),422,'payment_same_person'));
    const a2=await asked(A1);await reviewBy('rev1',a2);assert.deepEqual((await mine())[a2],['APPROVED',true,false,null]);
    // a second payment, agreed to as well: it wants 100 of the water bill, of which only 70 will be open
    const B1=await file('manager',pay('100',[[water,'100']],{actual_at:now(-80)})),b1=await asked(B1);await reviewBy('rev2',b1);assert.deepEqual((await mine())[b1],['APPROVED',true,false,null]);

    // the read is one transaction: when it is over inside a longer one, it holds none of the locks of the plan
    await H.as('manager',async tx=>{const [{r}]=await tx`SELECT api.ui_supplier_cash(${S('manager')},${A.T}::uuid,${one.scope}::uuid,${one.id}::uuid,NULL::uuid) r`;assert.equal(r.requests.length,3);
      const [{n}]=await admin`SELECT count(*)::int n FROM pg_locks l WHERE l.locktype='advisory' AND l.mode='ExclusiveLock' AND l.pid=ANY(SELECT a.pid FROM pg_stat_activity a WHERE a.state='idle in transaction')`;assert.equal(n,0,'locks kept by a read');});

    // ======================================================================== the payment
    await quiet(async()=>{for(const who of ['till','clerk','buyer','nobody','outsider','manager2'])assert.equal((await give(A1,who)).status,403,who);});
    const k=key('give'),r1=await give(A1,'manager',k);assert.equal(r1.status,200,JSON.stringify(r1.body));
    assert.deepEqual([(await give(A1,'manager',k)).body.status,await balance('2000'),await balance('1010')],['REPLAYED','-160','-350']);
    const after=await page('manager',{supplier_id:landlord}),[row]=after.payments;
    assert.deepEqual([after.bills.map(b=>[b.open_item_id,b.open]),after.rows.map(r=>r.owed),after.vouchers.some(v=>v.voucher_id===A1.voucher_id)],[[[water,'70']],['70'],false]);
    assert.deepEqual([after.payments.length,row.tender_id,row.supplier_label,row.amount,row.custodian_id,row.drawer,row.left_over,row.bills],[1,r1.body.receipt.result_id,'Synthetic landlord','350',P.till,drawer,'0',
      [{open_item_id:rent,bill_number:null,description:'Synthetic rent',amount:'300'},{open_item_id:water,bill_number:null,description:'Synthetic water',amount:'50'}]]);
    assert.deepEqual(await mine(),{[b1]:['APPROVED',false,false,'supplier_payment_over_allocated']},'what was agreed to cannot be done any more, and the page says why');
    await quiet(async()=>refused(give(B1),422,'supplier_payment_over_allocated'));
    const report=(await read('maker','supplier_payments',{business_id:business},A.R)).rows;
    assert.deepEqual(report.map(r=>[r.kind,r.amount.replace(/[.]0+$/,''),r.bank_reference,r.in_cash]).sort(),[['PAYMENT','300',null,true],['PAYMENT','50',null,true]]);

    // the page of payments on a wrong bill (C-263) has it too, and says it came out of a drawer
    assert.deepEqual((await read('maker','paid_bills',{entity_id:entity},leaf)).rows.map(r=>[r.label??r.description,r.amount,r.bank_reference,r.in_cash]).sort(),[['Synthetic rent','300',null,true],['Synthetic water','50',null,true]]);

    // ======================================================================== more than the bills: it stays with the supplier
    const more=await file('manager',pay('100',[[water,'70']],{actual_at:now(-50)}));
    await quiet(async()=>assert.equal((await ask(more)).status,409,'no account for money paid ahead'));
    const said=async()=>(await page()).vouchers.find(x=>x.voucher_id===more.voucher_id).why_not;assert.equal(await said(),'ACCOUNT_ROLE_UNASSIGNED');
    await role('SUPPLIER_ADVANCE','1500');assert.deepEqual([(await page()).advance_ready,await said()],[true,null]);
    await reviewBy('rev1',await asked(more));const r2=await give(more);assert.equal(r2.status,200,JSON.stringify(r2.body));
    assert.deepEqual([(await page()).payments.map(p=>[p.amount,p.left_over]),await balance('2000'),await balance('1500'),await balance('1010')],[[['100','30'],['350','0']],'-90','30','-450']);
    // the page of bank payments has it as money paid ahead: no bank has a reference for it. The cashier's vote does not count for its use either
    const gas=await bill(one,'45','Synthetic gas','2035-03-31');for(const action of ['AllocateOpenItem']){await grantAt('manager',action,leaf);await A.grant('manager',action);}
    const desk=()=>read('manager','supplier_payment_desk',{entity_id:entity,supplier_id:landlord},leaf),[ahead]=(await desk()).advances;
    assert.deepEqual([ahead.tender_id,ahead.bank_reference,ahead.in_cash,ahead.open],[r2.body.receipt.result_id,null,true,'30']);
    const use={open_item_id:gas,tender_id:ahead.tender_id,amount:'30',currency:'XTS'},u1=(await done('manager','request_advance_use_approval',{...use,valid_until:until()},A.R)).approval_request_id;
    const named=(await read('rev2','review_subject',{request_id:u1})).names.find(n=>n.kind==='PAYMENT');assert.deepEqual([named.label,named.supplier_label,named.in_cash],[null,'Synthetic landlord',true]);
    assert.equal((await read('till','review_subject',{request_id:u1})).involved,true);await reviewBy('till',u1);
    assert.deepEqual((await desk()).requests.map(r=>[r.state,r.can_finish,r.vote_not_counted]),[['APPROVED',false,true]]);
    await quiet(async()=>refused(send('manager','b04_allocate_open_item',use,leaf),422,'payment_same_person'));

    // ---- agreed to, and then the drawer is counted and closed; the same person opens another one: the approval was for the drawer that was running
    await wait(200);const at=Date.now(),when=ms=>new Date(at+ms).toISOString(),last=await file('manager',pay('10',[[gas,'10']],{actual_at:when(-10)})),l1=await asked(last);await reviewBy('rev1',l1);
    assert.deepEqual((await mine())[l1],['APPROVED',true,false,null]);
    await step({action:'CLOSE',actual_at:when(-60),counted_amount:'50'});
    assert.deepEqual([(await mine())[l1],(await page()).drawers],[['APPROVED',false,false,'cash_payment_no_shift'],[]]);
    await step({action:'OPEN',actual_at:when(-40),counted_amount:'50'});
    assert.deepEqual([(await mine())[l1],(await page()).drawers.length],[['APPROVED',false,false,'DRAWER_CHANGED'],1]);
    // the paper names the cashier, not the drawer, and is dated after the new one was opened: it can be asked about anew
    assert.equal((await page()).vouchers.find(x=>x.voucher_id===last.voucher_id).why_not,null);
    await quiet(async()=>assert.notEqual((await give(last)).status,200));

    // ======================================================================== the Owner at the root; who may read; the live marker
    const all=await page('maker',{},A.R),there=await page('maker',{site_id:one.id,supplier_id:landlord},A.R);
    assert.deepEqual([all.shops.map(s=>[s.site_id,s.scope_id]),all.site_id,all.may,all.bills,all.rows,all.drawers,all.payments.length,all.requests.length],[[[one.id,one.scope],[two.id,two.scope]],null,null,[],[],[],2,2]);
    assert.deepEqual([there.bills.map(b=>b.open_item_id),there.may,there.drawers.length],[[gas],{register:false,ask:false,pay:false},1]);
    await closed(['manager2','clerk','till','buyer','nobody','outsider','rev1'],'supplier_cash',{},one.scope);await closed(['manager2','clerk','till','nobody','outsider'],'supplier_cash',{},A.R);
    await closed(['manager'],'supplier_cash',{site_id:two.id},one.scope);await closed(['maker'],'supplier_cash',{site_id:randomUUID()},A.R);await closed(['maker','manager'],'supplier_cash',{},businessScope);
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('manager','supplier_cash',{},one.scope),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'supplier_cash',{},one.scope);
      await assert.rejects(()=>H.as('manager',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('manager')},${A.T}::uuid,${A.R}::uuid,'PaySupplierInCash',${tx.json({...first,evidence_id:A1.voucher_id})}::jsonb)`),/SYNTHETIC_CONTEXT_REQUIRED/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({cash:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
