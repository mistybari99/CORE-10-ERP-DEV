// Slice 1 on the demo bakery, end to end through the public route (Center H-21.32 (3), H-21.33 (7)); run after every release:
//   opening stock -> purchase order -> goods receipt -> supplier bill -> bank account and payment -> use of what was paid ahead -> stock, ledger,
//   trial balance, what is owed -> a running cost of the shop, paid out of the Owner's pocket and still owed (C10-REVIEW-2, #470)
//   -> a wrong cost taken back by the Owner with the approver's yes (K-197).
// Everything a person does goes through createWorkspaceConsoleRoute with a signed token, on the demo workspace as Protected DEV has it
// (ui/tests/lib-ui-money.mjs: hosted-shaped owner, bootstrap-owner.sql, the demo files through the protected batch), and only by the five people
// the 'demo members' option gives it (E-133, E-135, E-138): the Owner, the approver, the store clerk, the registrar and the checker. Nobody is
// added, so what stops here stops on Protected DEV too (K-187). The only rights the test gives are the three the Owner gives the clerk on screen.
// The clerk stages the opening and asks for the valuation method; the Owner orders, receives, enters the bills and pays; the approver reviews.
// The valuation method definition is not in the seed (K-159 (1)): the test first proves that without it the opening is HELD, then registers it by the
// native route with a real review by another member (ui/tests/lib-ui-money.mjs registerMethod: every step is a console operation).
// The platform root, the release record and the two platform grants come from the demo members file in the same batch (E-135).
// No approval setting is made: every review takes the default route, one independent reviewer (K-158, K-165). No resource mode is set up, as on
// Protected DEV (K-177). FIXTURE, not product: the four synthetic sign-ins, and the paper of the valuation method.
// The console at 390 px is opened after every step, in Bangla, and must show the screen asked for and the figures of that step;
// UI_SHOT_DIR=<dir> keeps the pictures. SYNTHETIC data only.
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {createRestrictedLifecycle,createRestrictedRootQueries} from '../src/restricted-runtime-postgres.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {DEMO_KEY,VALUATION,demoWorkspace,registerMethod,withPostgres} from '../ui/tests/lib-ui-money.mjs';

const WORDS=JSON.parse(readFileSync(new URL('../web/app-locales.json',import.meta.url),'utf8')).messages;
const STEPS=Object.fromEntries(['method','opening','order','receipt','bill','payment','advance','stock','ledger','trial_balance','owed','running_cost','cost_taken_back'].map(k=>[k,'DONE']));
if (process.argv.length===2) {
  test('Slice 1 on the demo bakery: opening, order, receipt, bill, payment, stock, ledger and what is owed agree',()=>{
    assert.deepEqual(withPostgres('tests/app-demo-slice1.test.mjs',[]),{opening_without_method:'HELD',...STEPS});
  });
} else await exercise(process.argv[2]);

async function exercise(host) {
  const H=await uiHarness('flow',['registrar','checker','demo_approver','demo_clerk'],{socketDir:host,database:'flow'}),{admin,w,verify,bearer,key,P,S}=H,result={};
  const D=await demoWorkspace(host,'flow',S('owner'));let app,pictures;
  try {
    // ======================================================================== the workspace and its people
    await H.setup({});await D.arm();await D.signIn();await D.bootstrap();
    // the four synthetic sign-ins that Protected DEV has: the demo members option gives two of them the platform part of the method route
    await admin`INSERT INTO auth.users (id,email) VALUES (${S('demo_approver')},'demo-reviewer-a@core10-demo.test'),(${S('demo_clerk')},'demo-staff@core10-demo.test'),
      (${S('registrar')},'demo-supervisor@core10-demo.test'),(${S('checker')},'demo-reviewer-b@core10-demo.test')`;
    const said=await D.apply(D.batch());
    // Protected DEV measures nothing; the first step of every paper is mandatory work since 163 (K-177 (1)), so it is not held there
    assert.equal((await admin`SELECT count(*)::int n FROM sas.resource_mode_history`)[0].n,0);
    assert.ok(said.some(n=>n.includes('one bakery, two sites, ten items, one supplier written'))&&said.some(n=>n.endsWith('grants written, platform access ON')),said.join(' | '));
    const [{t:T,r:R,p:owner}]=await admin`SELECT t.id t,s.id r,t.bootstrap_principal_id p FROM sas.tenant t JOIN iam.scope_registry s ON s.tenant_id=t.id AND s.scope_kind='TENANT' WHERE t.setup_key=${DEMO_KEY}`;
    P.owner=owner;
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify)),now=(ms=0)=>new Date(Date.now()+ms).toISOString(),until=()=>now(3600000);
    const call=async(who,op,input,scope=R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k)=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const read=async(who,op,input={},scope=R)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body;};
    const refused=async(r,status,reason)=>{const x=await r;assert.deepEqual([x.status,x.body.reason],[status,reason],JSON.stringify(x.body));};
    const quiet=async fn=>{const c=await H.census();await fn();const d=H.delta(c,await H.census());
      for(const t of ['inv.movement','fin.journal','fin.cost_layer','pur.purchase_order','pur.receipt_evidence','ops.command_receipt','pol.effect_enforcement'])assert.equal(d[t],undefined,t);};

    // what the seed wrote, found by its own keys
    const [{entity,leaf,business}]=await admin`SELECT e.id entity,s.id leaf,b.id business FROM org.legal_entity e JOIN iam.scope_registry s ON s.entity_id=e.id AND s.scope_kind='ENTITY'
      JOIN org.business b ON b.tenant_id=e.tenant_id AND b.setup_key=e.setup_key WHERE e.tenant_id=${T} AND e.setup_key='demo-seed/bakery'`;
    const sites=Object.fromEntries((await admin`SELECT s.site_code code,s.id,c.id scope,l.id place,l.location_code store FROM org.site s JOIN iam.scope_registry c ON c.site_id=s.id AND c.scope_kind='SITE'
      JOIN org.location l ON l.site_id=s.id WHERE s.tenant_id=${T}`).map(r=>[r.code,r])),one=sites['DEMO-1'],two=sites['DEMO-2'];
    const items=Object.fromEntries((await admin`SELECT i.name,i.id,i.item_code code,i.base_uom_id uom,u.unit_code unit FROM mdm.item i JOIN mdm.unit u ON u.id=i.base_uom_id WHERE i.tenant_id=${T}`).map(r=>[r.name,r]));
    const [{supplier}]=await admin`SELECT id supplier FROM mdm.party WHERE tenant_id=${T}`;
    const flour=items['ডেমো ময়দা'.normalize('NFC')],sugar=items['ডেমো চিনি'.normalize('NFC')],egg=items['ডেমো ডিম'.normalize('NFC')],
      [cake,bread,biscuit]=['ডেমো কেক','ডেমো পাউরুটি','ডেমো বিস্কুট'].map(n=>items[n.normalize('NFC')]);

    // The Owner gives the clerk, on screen, the three rights the method needs; everything else the option gave (162 and what follows it).
    // (The demo files also write as principals of their own, 'synthetic-seed/...', which nobody can sign in as.)
    const people=async()=>(await admin`SELECT p.id FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id WHERE m.tenant_id=${T} AND p.auth_subject NOT LIKE 'synthetic-seed/%'`).map(r=>r.id).sort();
    const five=['owner','demo_approver','demo_clerk','registrar','checker'].map(k=>P[k]).sort();assert.deepEqual(await people(),five);
    for(const action_key of ['RegisterRuleDefinitionEvidence','RegisterRuleDefinition','RecordEvidence'])
      await done('owner','grant_authority',{subject_id:P.demo_clerk,action_key,valid_from:now(-25),valid_to:now(7200000),effect:'ALLOW',delegable:false});
    const review=async request=>{const r=(await read('demo_approver','reviews')).rows.find(x=>x.id===request||x.request_id===request);assert.ok(r,'the approver sees the request');
      await done('demo_approver','review_approve',{request_id:request,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'কাল্পনিক: মিলিয়ে দেখা হয়েছে'});};

    // ======================================================================== the console on a phone
    ({app,pictures}=await phone(H,{T,R,business,site:one.id,people:['owner','demo_clerk','demo_approver','registrar','checker']}));
    // `shown`: what a person must be able to read on that page after this step (Bangla digits, as the page writes them).
    // The path on the home of the business calls the person whose step it is. Signed in as themselves they press 'do it' there and reach the page of
    // that step, with every read behind it answered and nothing on it that failed.
    const turn=async(name,who,form)=>{const v=await pictures.look({name,path:'b/{business}',who,title:null,turn:true});
      assert.deepEqual([v.at.split('/').at(-1),v.refused],[form,[]],name+': the page of '+who);assert.ok(!v.text.includes('আবার চেষ্টা করুন'),name+' could not be read\n'+v.text);};
    const look=async(name,path,shown=[],who='owner')=>{const {text}=await pictures.look({name,path,who,title:WORDS['ap.screen.'+path.split('/').pop()]?.BN??null});for(const x of shown)assert.ok(text.includes(x.normalize('NFC')),name+' does not show '+x+'\n'+text);};
    await look('00-board','o',['ডেমো বেকারি']);await look('01-items','b/{business}/items/B06',['ডেমো ময়দা','ডেমো পাউরুটি']);

    // ======================================================================== 1. the opening stock
    const COLS=[['site','KEY','stock.site_code'],['loc','KEY','stock.location_code'],['item','KEY','stock.item_code'],['uom','KEY','stock.uom_code'],['qty','DECIMAL','stock.qty'],
      ['value','DECIMAL','stock.value'],['inv','KEY','stock.inventory_account_code'],['off','KEY','stock.offset_account_code']];
    // cake, bread and biscuit are opening stock here, not produced (K-192 (3)): they let a sale be tried and prove nothing about production (W-06)
    const made=[cake,bread,biscuit],row=(site,item,qty,value)=>[site.code,site.store,item.code,item.unit,qty,value,'1300','3100'];
    const body=JSON.stringify({schema:'c21.opening-source.synthetic.r1',label:'কাল্পনিক শুরুর মজুত, উৎপাদিত নয় (SYNTHETIC, NOT OPERATIONAL)',header:COLS.map(([column,kind])=>({column,kind})),
      rows:[row(one,flour,'100','6000'),row(one,sugar,'40','4400'),row(two,flour,'30','1860'),
        row(one,cake,'20','600'),row(one,bread,'60','900'),row(one,biscuit,'10','1800')]}),hash=createHash('sha256').update(body).digest('hex'),second=t=>t.replace(/\.\d+Z$/,'Z');
    const {intent_id}=await done('demo_clerk','open_evidence_intent',{intent_kind:'OPENING_IMPORT',intent_key:key('sheet'),target_key:'opening_batch',version_key:'c21-r1',target_digest:hash,expires_at:second(until())},leaf);
    const {artifact_id}=await done('demo_clerk','register_opening_source_evidence',{intent_id,quarantine_id:uuid(),expected_content_hash:hash,captured_at:second(now(-1000)),
      source_description:'কাল্পনিক শুরুর মজুতের তালিকা; কেক, রুটি, বিস্কুট শুরুর মজুত, উৎপাদিত নয়',content_base64:Buffer.from(body).toString('base64')},leaf);
    const sheet=()=>({artifact_id,source_hash:hash,as_of:now(-200),template_version_id:uuid(),source_timezone:'Asia/Dhaka',blank_policy:'REJECT_REQUIRED_BLANK',
      mappings:COLS.map(([source_column,,target_key])=>({source_column,target_key,required:true}))});
    await turn('t1-method','demo_clerk','record_release_evidence');
    const early=await done('demo_clerk','stage_opening_r1',sheet(),leaf);
    // without a valuation method nothing can be opened
    const blocked=await call('owner','opening_plan',{batch_id:early.batch_id});
    assert.match(JSON.stringify(blocked.body),/OPENING_METHOD_NOT_REGISTERED/);
    await quiet(async()=>assert.notEqual((await send('owner','request_opening_approval',{batch_id:early.batch_id,valid_until:until()})).status,200));
    result.opening_without_method='HELD';
    // the method, by the native route: the clerk asks, the approver reviews, the clerk registers what was approved
    const method=await registerMethod(H,{T,R,who:'demo_clerk',registrar:'registrar',checker:'checker',done,send,read,review});
    assert.deepEqual(await admin`SELECT family_key,(approval_id IS NOT NULL) approved FROM pol.registered_definition WHERE id=${method.definition_id}`.then(r=>r.map(x=>({...x}))),[{family_key:'method_version_ref',approved:true}]);
    assert.deepEqual([new Set(method.reviewers).size,method.reviewers.includes(method.requester)],[1,false]);
    // the choice, not only the route (K-160 (2))
    assert.deepEqual(method.refused_method,[409,'VALUATION_METHOD_HELD'],'only the moving average can be chosen');
    const [chosen]=await admin`SELECT d.schema_version,convert_from(a.object_bytes,'UTF8')::jsonb->>'method' AS method,pol.stock_valuation_method(${T}::uuid,now()) in_force FROM pol.registered_definition d
      JOIN ops.evidence_artifact a ON a.id=d.definition_artifact_id WHERE d.id=${method.definition_id}`;
    assert.deepEqual({...chosen},{schema_version:VALUATION.schema,method:VALUATION.method,in_force:[method.definition_id]});
    result.method='DONE';
    await turn('t2-opening-list','demo_clerk','opening_sheet');
    const batch_id=(await done('demo_clerk','stage_opening_r1',sheet(),leaf)).batch_id,plan=()=>read('owner','opening_plan',{batch_id});
    const ready=await plan();
    assert.deepEqual([ready.state,ready.total,ready.currency,ready.rows.length],['READY','15560','BDT',6]);
    await turn('t3-opening-ask','owner','request_opening_approval');
    const asked=await done('owner','request_opening_approval',{batch_id,valid_until:until()});
    await quiet(async()=>assert.notEqual((await send('owner','approve_opening',{batch_id,review_receipt_id:uuid()})).status,200,'not without a review'));
    await turn('t4-opening-review','demo_approver','O06');
    await review(asked.approval_request_id);
    const approve={batch_id,review_receipt_id:(await plan()).approval.review_id},ak=key('open');
    await quiet(async()=>assert.notEqual((await send('demo_clerk','approve_opening',approve)).status,200,'who staged it does not post it'));
    await turn('t5-opening-post','owner','approve_opening');
    const opened=await done('owner','approve_opening',approve,R,ak);
    assert.deepEqual([opened.state,opened.movement_ids.length,opened.journal_ids.length],['POSTED',6,6]);
    assert.equal((await send('owner','approve_opening',approve,R,ak)).body.status,'REPLAYED');
    result.opening='DONE';
    await turn('t6-order','owner','request_purchase_approval');await look('02-opening','b/{business}/opening/B12');await look('03-stock-after-opening','b/{business}/stock/B22',['১০০ কেজি','৪০ কেজি','৩০ কেজি','২০ পিস','৬০ পিস','১০ কেজি']);

    // ======================================================================== 2. the order
    const line=(line_key,item,qty,unit_price)=>({line_key,item_id:item.id,uom_id:item.uom,qty,unit_price});
    const wanted={entity_id:entity,supplier_id:supplier,currency:'BDT',approved_limit:'7000',lines:[line('a',flour,'50','66'),line('b',egg,'300','12')]};
    await quiet(async()=>refused(send('owner','b04_authorize_purchase',wanted),409,'APPROVAL_INVALID'));
    await review((await done('owner','request_purchase_approval',{...wanted,valid_until:until()})).approval_request_id);
    const ok=key('order'),po_id=(await done('owner','b04_authorize_purchase',wanted,R,ok)).result_id;
    assert.equal((await send('owner','b04_authorize_purchase',wanted,R,ok)).body.receipt.result_id,po_id);
    const order=(await read('owner','purchase_orders')).rows;
    assert.deepEqual(order.map(r=>[r.po_id,r.state,r.total,r.currency]),[[po_id,'ORDERED','6900','BDT']]);
    result.order='DONE';
    await turn('t7-receipt','owner','open_delivery_note');await look('04-order','b/{business}/buying/B17');

    // ======================================================================== 3. the goods arrive at site 1: all the flour, 280 of 300 eggs
    const open=(await read('owner','purchase_orders',{po_id},one.scope)).rows,ofItem=item=>open.find(r=>r.item_label===item.name).po_line_id;
    const note={po_id,note_no:'DEMO-DN-1'},paper=await done('owner','open_delivery_note',{...note,expires_at:until()},one.scope);
    const note_id=(await done('owner','register_delivery_note',{...note,intent_id:paper.intent_id,captured_at:now(-200)},one.scope)).artifact_id;
    const got=(item,qty_received)=>({po_line_id:ofItem(item),qty_received,uom_id:item.uom,location_id:one.place,condition:'ACCEPTED'});
    const arrival={po_id,note_id,actual_at:now(-100),receipt_lines:[got(flour,'50'),got(egg,'280')]},gk=key('receipt');
    await quiet(async()=>assert.equal((await send('demo_clerk','b04_record_receipt_evidence',arrival,one.scope)).status,403));
    await done('owner','b04_record_receipt_evidence',arrival,one.scope,gk);
    assert.equal((await send('owner','b04_record_receipt_evidence',arrival,one.scope,gk)).body.status,'REPLAYED');
    assert.deepEqual((await read('owner','purchase_orders',{po_id},one.scope)).rows.map(r=>[r.received,r.remaining]),[['50','0'],['280','20']]);
    // the day on the receipt is the day at the shop, also at dawn when UTC still says yesterday (C10-REVIEW-2, #421)
    const dhaka=t=>new Date(t).toLocaleDateString('sv-SE',{timeZone:'Asia/Dhaka'}),days=(await read('owner','receipts',{business_id:business})).rows.map(r=>r.received_on);
    assert.ok(days.length>0);assert.deepEqual([...new Set(days)],[dhaka(arrival.actual_at)]);
    result.receipt='DONE';
    await turn('t8-bill','owner','b04_match_supplier_invoice');await look('05-receipt','b/{business}/buying/B18',['৫০ কেজি','২৮০ পিস']);

    const here={business_id:business},number=t=>Number(t);
    const bills=async()=>(await read('owner','supplier_bills',here)).rows.map(r=>[r.bill_number,r.state,number(r.amount),number(r.open)]).sort();
    const owed=async()=>(await read('owner','supplier_payables',here)).rows.map(r=>[r.kind,r.bill_number,r.site_id===one.id,number(r.open)]).sort();
    // ======================================================================== 4. the supplier's bill for the flour; the bill for the eggs comes later
    assert.deepEqual([await bills(),await owed()],[[],[]]);
    // the bill as the page builds it from the read: what arrived and no bill took yet, at the order's price
    const billOf=async(item,invoice_number)=>{const d=await read('owner','supplier_invoices',{entity_id:entity,po_id},leaf),l=d.rows.find(r=>r.item_label===item.name),
        parts=d.receipt_lines.filter(r=>r.po_line_id===l.po_line_id);
      return {po_id,supplier_id:d.supplier_id,invoice_number,invoice_date:now().slice(0,10),currency:d.currency,receipt_ids:[...new Set(parts.map(r=>r.receipt_id))],invoice_lines:[{po_line_id:l.po_line_id,
        qty:String(parts.reduce((n,r)=>n+number(r.left),0)),unit_price:l.unit_price,tax_amount:'0',receipt_allocations:parts.map(r=>({receipt_line_id:r.receipt_line_id,quantity:r.left,uom_id:r.base_uom_id}))}]};};
    const flourBill=await billOf(flour,'DEMO-INV-1'),bk=key('bill');
    await quiet(async()=>assert.equal((await send('demo_clerk','b04_match_supplier_invoice',flourBill,leaf)).status,403));
    await done('owner','b04_match_supplier_invoice',flourBill,leaf,bk);
    assert.equal((await send('owner','b04_match_supplier_invoice',flourBill,leaf,bk)).body.status,'REPLAYED');
    await quiet(async()=>refused(send('owner','b04_match_supplier_invoice',flourBill,leaf),409,'supplier_invoice_duplicate'));
    assert.deepEqual([await bills(),await owed()],[[['DEMO-INV-1','OPEN',3300,3300]],[['BILL','DEMO-INV-1',true,3300]]]);
    result.bill='DONE';
    await turn('t9-payment','owner','request_bank_account');await look('06-bill','b/{business}/buying/B19',['DEMO-INV-১','৩,৩০০']);

    // ======================================================================== 5. the bank account (K-161 (5): others review it), then the payment
    const banks=()=>read('owner','bank_accounts',{entity_id:entity},leaf),offered=(await banks()).accounts;
    assert.ok(offered.some(a=>a.account_code==='1200'),'the seed\'s bank account is free');
    const account={entity_id:entity,account_alias:'demo-bank',currency:'BDT',masked_reference:'**** 0001',ledger_account_id:offered.find(a=>a.account_code==='1200').account_id};
    await quiet(async()=>refused(send('owner','register_bank_account',account,leaf),409,'BANK_ACCOUNT_NEEDS_REVIEW'));
    await review((await done('owner','request_bank_account',{...account,reason:'কাল্পনিক ব্যাংক হিসাব',valid_until:until()})).request_id);
    const bank_account_id=(await done('owner','register_bank_account',{...account,review_id:(await banks()).requests[0].review_id},leaf)).result_id;
    const desk=()=>read('owner','supplier_payment_desk',{entity_id:entity,supplier_id:supplier},leaf);
    const facts={bank_account_id,external_ref:'DEMO-TXN-1',amount:'3500',currency:'BDT',actual_at:now(-20)};      // 200 more than the bill
    const advice=await done('owner','open_bank_advice',{...facts,expires_at:until()},leaf);
    const evidence_id=(await done('owner','register_bank_advice',{...facts,intent_id:advice.intent_id,captured_at:now(-10)},leaf)).artifact_id;
    const payment={...facts,party_id:supplier,evidence_id,allocations:[{open_item_id:(await desk()).bills[0].open_item_id,amount:'3300'}]},pk=key('pay');
    await quiet(async()=>refused(send('owner','b04_record_manual_bank_tender',payment,leaf),409,'APPROVAL_INVALID'));
    const wish=(await done('owner','request_supplier_payment_approval',{...payment,valid_until:until()})).approval_request_id;
    // who reviews reads what is asked, not only an amount (K-156); who has no part in it does not
    const told=await read('demo_approver','review_subject',{request_id:wish});
    assert.deepEqual([told.amount,told.currency,told.document.external_ref,told.names.filter(n=>['PARTY','BANK_ACCOUNT'].includes(n.kind)).map(n=>n.kind)],['3500','BDT','DEMO-TXN-1',['BANK_ACCOUNT','PARTY']]);
    assert.equal((await call('demo_clerk','review_subject',{request_id:wish})).status,403);
    await review(wish);
    const tender_id=(await done('owner','b04_record_manual_bank_tender',payment,leaf,pk)).result_id;
    assert.equal((await send('owner','b04_record_manual_bank_tender',payment,leaf,pk)).body.status,'REPLAYED');
    assert.deepEqual([await bills(),await owed()],[[['DEMO-INV-1','CLEARED',3300,0]],[['ADVANCE',null,true,200]]]);
    result.payment='DONE';
    await look('07-payment','b/{business}/money/B41',['DEMO-TXN-১','৩,৩০০']);
    // the eggs are billed; the 200 paid ahead goes to that bill, no new money moves
    await done('owner','b04_match_supplier_invoice',await billOf(egg,'DEMO-INV-2'),leaf);
    const use={open_item_id:(await desk()).bills[0].open_item_id,tender_id,amount:'200',currency:'BDT'};
    await quiet(async()=>refused(send('owner','b04_allocate_open_item',use,leaf),409,'APPROVAL_INVALID'));
    await review((await done('owner','request_advance_use_approval',{...use,valid_until:until()})).approval_request_id);
    await done('owner','b04_allocate_open_item',use,leaf);
    assert.deepEqual([await bills(),await owed()],[[['DEMO-INV-1','CLEARED',3300,0],['DEMO-INV-2','PARTIAL',3360,3160]],[['BILL','DEMO-INV-2',true,3160]]]);
    result.advance='DONE';
    await look('07b-owed','b/{business}/buying/B19',['DEMO-INV-২','৩,১৬০']);

    // ======================================================================== 6. the stock, the ledger, the trial balance and what is owed agree
    const stock=(await read('owner','stock_on_hand',here)).rows.map(r=>[r.site_label,r.item_label,r.quantity]).sort();
    const name=s=>s===one?'ডেমো শাখা ১':'ডেমো শাখা ২',sorted=rows=>rows.map(([s,i,...v])=>[name(s).normalize('NFC'),i.name,...v]).sort();
    assert.deepEqual(stock,sorted([[one,flour,'150'],[one,sugar,'40'],[one,egg,'280'],[two,flour,'30'],[one,cake,'20'],[one,bread,'60'],[one,biscuit,'10']]));
    // what the three goods the bakery sells have behind them is the opening alone: nothing in this walk was produced
    assert.deepEqual((await admin`SELECT DISTINCT o.origin_namespace FROM inv.movement m JOIN ops.occurrence o ON o.tenant_id=m.tenant_id AND o.id=m.occurrence_id JOIN inv.stock_account a ON a.id=m.to_account_id
      WHERE m.tenant_id=${T} AND a.item_id=ANY(${made.map(i=>i.id)})`).map(r=>r.origin_namespace),['mdm.opening_posting']);
    result.stock='DONE';
    // one average cost per site (K-148): 6000 + 50 x 66 at site 1; site 2 is untouched
    const value=(await read('owner','stock_valuation',here)).rows,total=value.reduce((n,r)=>n+number(r.value),0);
    assert.deepEqual(value.map(r=>[r.site_label,r.item_label,number(r.value)]).sort(),sorted([[one,flour,9300],[one,sugar,4400],[one,egg,3360],[two,flour,1860],[one,cake,600],[one,bread,900],[one,biscuit,1800]]));
    const journals=(await read('owner','journals',here)).rows;
    assert.ok(journals.length>0);result.ledger='DONE';
    const trial=(await read('owner','trial_balance',here)).rows,balance=code=>{const r=trial.filter(x=>x.account_label===code);assert.ok(r.length,code+' '+JSON.stringify(trial[0]));
      return r.reduce((n,x)=>n+number(x.debit)-number(x.credit),0);};
    // all goods received are billed (2100 is settled); the bank (1200, no opening balance in the demo) paid 3,500; nothing is left paid ahead (1400)
    assert.deepEqual(['1200','1300','1400','2100','2200','3100'].map(balance),[-3500,total,0,0,-3160,-15560]);
    assert.equal(total,22220);
    const [{d,c}]=await admin`SELECT sum(debit_base)::text d,sum(credit_base)::text c FROM fin.journal_line WHERE tenant_id=${T}`;
    assert.equal(d,c);result.trial_balance='DONE';
    assert.equal((await owed()).reduce((n,r)=>n+r[3],0),-balance('2200'));       // the list of what is owed says what the ledger says
    result.owed='DONE';
    await look('08-stock-site-1','b/{business}/s/{site}/stock/S06',['১৫০ কেজি','২৮০ পিস']);await look('09-stock','b/{business}/stock/B22',['১৫০ কেজি','২৮০ পিস','৩০ কেজি']);
    await look('10-journals','b/{business}/money/B42',['৬,০০০','৩,৩০০']);await look('11-trial-balance','b/{business}/reports/B46',['২২,২২০','১৫,৫৬০','৬,৬৬০','৩,৫০০']);

    // ======================================================================== 7. two running costs of site 1: the rent out of the Owner's own pocket, the electricity still owed
    const costs=()=>read('owner','operating_expenses',{},one.scope),free=(await costs()).choices.accounts;
    const before=(await read('owner','trial_balance',here)).rows,dues=await owed(),sum=(rows,code)=>rows.filter(x=>x.account_label===code).reduce((n,x)=>n+number(x.debit)-number(x.credit),0);
    const spend=async(code,over)=>{const facts={site_id:one.id,expense_account_id:free.find(a=>a.account_code===code).expense_account_id,currency:'BDT',actual_at:now(-60),...over};
      const {intent_id}=await done('owner','open_expense_voucher',{...facts,expires_at:until()},one.scope);
      const cost={...facts,voucher_id:(await done('owner','register_expense_voucher',{intent_id,...facts,captured_at:now(-10)},one.scope)).artifact_id},ck=key('cost');
      await quiet(async()=>{assert.equal((await send('demo_clerk','b04_record_operating_expense',cost,one.scope)).status,403);await refused(send('owner','b04_record_operating_expense',cost,one.scope),409,'APPROVAL_INVALID');});
      await review((await done('owner','request_operating_expense_approval',{...cost,valid_until:until()})).approval_request_id);
      await done('owner','b04_record_operating_expense',cost,one.scope,ck);
      assert.equal((await send('owner','b04_record_operating_expense',cost,one.scope,ck)).body.status,'REPLAYED');};
    await spend('5500',{amount:'120.5',paid_from:'OWNER',description:'কাল্পনিক দোকান ভাড়া'});
    await spend('5600',{amount:'80',paid_from:'PAYABLE',party_id:supplier,due_date:now(7*86400000).slice(0,10),description:'কাল্পনিক বিদ্যুৎ বিল'});
    const after=(await read('owner','trial_balance',here)).rows;
    assert.deepEqual(['5500','5600','2300','2200','1200','1300'].map(c=>sum(after,c)-sum(before,c)),[120.5,80,-120.5,-80,0,0]);
    assert.equal((await owed()).reduce((n,r)=>n+r[3],0)-dues.reduce((n,r)=>n+r[3],0),80);
    assert.deepEqual((await costs()).rows.map(r=>[r.paid_from,r.account_code,number(r.amount)]),[['PAYABLE','5600',80],['OWNER','5500',120.5]]);
    result.running_cost='DONE';
    await look('12-running-cost','b/{business}/s/{site}/money/S13/f/operating_expenses',['কাল্পনিক দোকান ভাড়া','১২০.৫','কাল্পনিক বিদ্যুৎ বিল','৮০']);

    // ======================================================================== 8. the rent was wrong: the Owner takes it back, and only with the approver's yes
    const rent=(await costs()).rows.find(r=>r.account_code==='5500'),back={expense_id:rent.expense_id,reason:'কাল্পনিক: ভাড়া দুইবার লেখা'};
    assert.deepEqual([rent.taken_back,rent.take_back.why_not??null],[null,null]);
    await quiet(async()=>{assert.equal((await send('demo_clerk','b04_reverse_operating_expense',back,one.scope)).status,403);await refused(send('owner','b04_reverse_operating_expense',back,one.scope),409,'APPROVAL_INVALID');});
    await review((await done('owner','request_expense_reversal_approval',{...back,valid_until:until()})).approval_request_id);
    await done('owner','b04_reverse_operating_expense',back,one.scope);
    const undone=(await read('owner','trial_balance',here)).rows;
    assert.deepEqual(['5500','5600','2300','2200','1200','1300'].map(c=>sum(undone,c)-sum(before,c)),[0,80,0,-80,0,0]);
    assert.deepEqual((await costs()).rows.map(r=>[r.account_code,r.taken_back?.reason??null]),[['5600',null],['5500',back.reason]],'it stays in the list, marked');
    result.cost_taken_back='DONE';
    assert.deepEqual(await people(),five);
    await pictures.end();
    process.stdout.write(JSON.stringify(result));
  } finally {pictures?.stop();await new Promise(r=>app?app.close(r):r());await D.end();await w.end();await admin.end();}
}

// The real app with a locally signed session, opened at 390 px in Bangla. Every page must fit the width and show a heading; none may write.
async function phone(H,{T,R,business,site,people}) {
  const {w,verify,trust}=H,sessions=[];for(const who of people)sessions.push({who,subject:H.S(who),token:await H.token(who)});
  const of=f=>sessions.find(f);
  const auth={getUser:async jwt=>{const s=of(x=>x.token===jwt);return {data:{user:s?{id:s.subject,is_anonymous:false}:null},error:null};}};
  const queries={...createRestrictedRootQueries(w),registered:async id=>{const s=of(x=>x.subject===id);return !!s&&w.begin(async tx=>{await tx`SELECT api.bind_subject(${s.token})`;return (await tx`SELECT api.session_registered(${id}) AS ok`)[0].ok;});}};
  const lifecycle=createRestrictedLifecycle(w,verify,undefined,{bindSubject:true});
  const app=createApp({sql:w,trust,auth,queries,browserAuth:{url:'/auth/v1'}},{workspaces:a=>lifecycle.workspaces(a),workspaceConsole:createWorkspaceConsole(w,verify)});
  await new Promise((resolve,reject)=>app.once('error',reject).listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+app.address().port;
  const child=spawn('python3',['-c',String.raw`
import json, os, sys
from playwright.sync_api import sync_playwright, expect
info=json.loads(sys.stdin.readline()); origin=info['origin']; shots=os.getenv('UI_SHOT_DIR')
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    pages={}; refused=[]
    for one in info['sessions']:
        page=browser.new_page(viewport={'width':390,'height':844},device_scale_factor=2); page.set_default_timeout(15000)
        page.route('**/*',lambda route: route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
        page.on('response',lambda r: refused.append([r.status,r.url.split('/')[-1],(r.request.post_data or '')[:160]]) if r.status>=400 else None)
        user=dict(id=one['subject'],aud='authenticated',app_metadata={},user_metadata={},created_at='2026-01-01T00:00:00Z')
        session=dict(access_token=one['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,refresh_token='synthetic-not-used',user=user)
        page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");localStorage.setItem('core10.language','BN');")
        pages[one['who']]=page
    for line in sys.stdin:
        ask=json.loads(line); page=pages[ask['who']]; refused.clear()
        path=ask['path'].replace('{business}',info['business']).replace('{site}',info['site'])
        page.goto('about:blank'); page.goto(origin+'/#/'+path)
        expect(page.locator('#app h1, #app h2').first).to_be_visible()
        page.wait_for_load_state('networkidle')
        assert page.evaluate('location.hash')=='#/'+path,(ask['name'],page.evaluate('location.hash'))
        if ask['title']: expect(page.locator('#app').get_by_role('heading',name=ask['title'],exact=True).first).to_be_visible()
        if ask.get('turn'):
            page.locator('#app').get_by_role('link',name='কাজটা করুন').first.click(); expect(page.locator('#app h1, #app h2').first).to_be_visible(); page.wait_for_load_state('networkidle'); page.wait_for_timeout(400)
            ask['at']=page.evaluate('location.hash')
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),ask['name']+' is wider than the phone'
        if shots: page.screenshot(path=os.path.join(shots,ask['name']+'.png'),full_page=True)
        print(json.dumps(dict(name=ask['name'],text=page.inner_text('#app'),refused=refused,at=ask.get('at'))),flush=True)
    browser.close()
`],{stdio:['pipe','pipe','inherit']});
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator](),gone=new Promise((resolve,reject)=>child.once('exit',c=>c===0?resolve():reject(new Error('Browser failed: '+c))));gone.catch(()=>{});
  const put=x=>child.stdin.write(JSON.stringify(x)+'\n');put({origin,sessions,business,site});
  return {app,pictures:{look:async ask=>{put(ask);const {value,done}=await lines.next();if(done)await gone;return JSON.parse(value);},
    end:async()=>{child.stdin.end();await gone;},stop:()=>child.kill()}};
}
