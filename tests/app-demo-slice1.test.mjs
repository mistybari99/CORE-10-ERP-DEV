// Slice 1 on the demo bakery, end to end through the public route (Center H-21.32 (3), H-21.33 (7)); run after every release:
//   opening stock -> purchase order -> goods receipt -> supplier bill -> payment -> stock, ledger, trial balance, what is owed.
// Everything a person does goes through createWorkspaceConsoleRoute with a signed token, on the demo workspace as Protected DEV has it
// (tests/app-demo-lib.mjs: hosted-shaped owner, bootstrap-owner.sql, the demo seed through the protected batch). Six different people:
// the Owner gives the grants; one stages the opening, another posts it; a buyer; a shop keeper of site 1; two reviewers.
// A step the product does not do yet is asserted HELD, never skipped and never called passed. When it is wired this test fails there: then the
// step is written for real and the checklist on #112 changes with it.
// The valuation method definition is not in the seed (K-159 (1)): the test first proves that without it the opening is HELD, then registers it by the
// native route with real reviews by other members (tests/app-demo-lib.mjs registerMethod says which part has no console op yet).
// The bill and the payment: their public commands come with C10-PURCHASE's migrations (#423), their console ops later. Without those migrations both are
// asserted HELD. With them each is walked as the database's public function by its own signed-in person (the reviews go through the console), and the
// result says NO_SCREEN, not DONE: a person cannot do it in the app yet. The console op is asserted HELD either way.
// FIXTURE setup, not product: the approval policies' first genesis route, NORMAL resource mode, the platform root, the release row, and the paper of
// the valuation method (the console refuses that family, asserted).
// The console at 390 px is opened after every step, in Bangla, and must show the screen asked for and the figures of that step;
// UI_SHOT_DIR=<dir> keeps the pictures. SYNTHETIC data only.
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {createRestrictedLifecycle,createRestrictedRootQueries} from '../src/restricted-runtime-postgres.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {DEMO_KEY,demoWorkspace,moneyPolicies,registerMethod,withPostgres} from './app-demo-lib.mjs';

const WORDS=JSON.parse(readFileSync(new URL('../web/app-locales.json',import.meta.url),'utf8')).messages;
const COMMANDS=['match_supplier_invoice','bank_account','record_manual_bank_tender'].every(n=>readdirSync(new URL('../migrations/',import.meta.url)).some(f=>/^\d{3}_b04_(pur|pay)_/.test(f)&&f.endsWith('_'+n+'.sql')));
const STEPS={opening_without_method:'HELD',method:'DONE',opening:'DONE',order:'DONE',receipt:'DONE',...(COMMANDS?{bill:'NO_SCREEN',payment:'NO_SCREEN'}:{bill:'HELD',payment:'HELD'}),
  stock:'DONE',ledger:'DONE',trial_balance:'DONE',owed:COMMANDS?'DONE':'EMPTY'};
if (process.argv.length===2) {
  test('Slice 1 on the demo bakery: opening, order, receipt, stock and ledger agree; bill and payment '+(COMMANDS?'work in the database and have no screen yet':'are still HELD'),()=>{
    assert.deepEqual(withPostgres('tests/app-demo-slice1.test.mjs',[]),STEPS);
  });
} else await exercise(process.argv[2]);

async function exercise(host) {
  const members=['opener','approver','buyer','keeper','req','sign','publisher','adopter','rev1','rev2',...(COMMANDS?['clerk','payer','setter']:[])];
  const H=await uiHarness('flow',[...members,'registrar','checker'],{socketDir:host,database:'flow'}),{admin,w,verify,bearer,key,P,S}=H,result={};
  const D=await demoWorkspace(host,'flow',S('owner'));let app,pictures;
  try {
    // ======================================================================== the workspace and its people
    await H.setup({});await H.normalMode();await D.signIn();await D.bootstrap();
    assert.ok((await D.apply(D.batch())).some(n=>n.includes('one bakery, two sites, ten items, one supplier written')));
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
    const flour=items['ডেমো ময়দা'.normalize('NFC')],sugar=items['ডেমো চিনি'.normalize('NFC')],egg=items['ডেমো ডিম'.normalize('NFC')];

    // the Owner adds the people and gives each the grant for his own work, through the route
    for(const who of members)await done('owner','add_member',{principal_id:P[who]});
    const grant=(who,action_key,place_id)=>done('owner',place_id?'grant_authority_below_root':'grant_authority',{subject_id:P[who],action_key,...(place_id?{place_id}:{}),
      valid_from:now(-25),valid_to:now(7200000),effect:'ALLOW',delegable:false});
    for(const a of ['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1'])await grant('opener',a,leaf);
    await grant('approver','ApproveOpening');await grant('buyer','AuthorizePurchase');
    for(const a of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence'])await grant('keeper',a,one.scope);
    if(COMMANDS){await grant('clerk','MatchSupplierInvoice',leaf);
      for(const a of ['OpenEvidenceIntent','RegisterBankPaymentEvidence','RecordManualBankTender'])await grant('payer',a,leaf);
      await grant('setter','RegisterBankAccount',leaf);await grant('setter','RegisterBankAccount');await grant('payer','RecordManualBankTender');}   // who asks for the review needs the right at the root too
    const m=Object.fromEntries((await admin`SELECT principal_id,id FROM iam.membership WHERE tenant_id=${T}`).map(r=>[Object.keys(P).find(k=>P[k]===r.principal_id),r.id])),vf=new Date();
    // The approval policies' own rights, and RecordEvidence, are not in the grant registry, so the console refuses them: given here as setup.
    const setup=(who,action)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${uuid()},${T},1,${vf},${vf},${m[who]},${action},${R},NULL,NULL,${vf},NULL,NULL,'ALLOW')`;
    await moneyPolicies(H,{T,R,m,vf,grant:setup},['ApproveOpening','AuthorizePurchase',...(COMMANDS?['RecordManualBankTender']:[])],'BDT');
    for(const a of ['OpenEvidenceIntent','RegisterRuleDefinitionEvidence'])await grant('req',a);
    await setup('req','RecordEvidence');
    const review=async request=>{for(const who of ['rev1','rev2']){const r=(await read(who,'reviews')).rows.find(x=>x.id===request||x.request_id===request);assert.ok(r,who+' sees the request');
      await done(who,'review_approve',{request_id:request,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'কাল্পনিক: মিলিয়ে দেখা হয়েছে'});}};

    // ======================================================================== the console on a phone
    ({app,pictures}=await phone(H,{T,R,business,site:one.id}));
    // `shown`: what a person must be able to read on that page after this step (Bangla digits, as the page writes them).
    const look=async(name,path,shown=[])=>{const text=await pictures.look({name,path,title:WORDS['ap.screen.'+path.split('/').pop()]?.BN??null});for(const x of shown)assert.ok(text.includes(x.normalize('NFC')),name+' does not show '+x+'\n'+text);};
    await look('00-board','o',['ডেমো বেকারি']);await look('01-items','b/{business}/items/B06',['ডেমো ময়দা','ডেমো পাউরুটি']);

    // ======================================================================== 1. the opening stock
    const COLS=[['site','KEY','stock.site_code'],['loc','KEY','stock.location_code'],['item','KEY','stock.item_code'],['uom','KEY','stock.uom_code'],['qty','DECIMAL','stock.qty'],
      ['value','DECIMAL','stock.value'],['inv','KEY','stock.inventory_account_code'],['off','KEY','stock.offset_account_code']];
    const row=(site,item,qty,value)=>[site.code,site.store,item.code,item.unit,qty,value,'1300','3100'];
    const body=JSON.stringify({schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening stock (NOT OPERATIONAL)',header:COLS.map(([column,kind])=>({column,kind})),
      rows:[row(one,flour,'100','6000'),row(one,sugar,'40','4400'),row(two,flour,'30','1860')]}),hash=createHash('sha256').update(body).digest('hex'),second=t=>t.replace(/\.\d+Z$/,'Z');
    const {intent_id}=await done('opener','open_evidence_intent',{intent_kind:'OPENING_IMPORT',intent_key:key('sheet'),target_key:'opening_batch',version_key:'c21-r1',target_digest:hash,expires_at:second(until())},leaf);
    const {artifact_id}=await done('opener','register_opening_source_evidence',{intent_id,quarantine_id:uuid(),expected_content_hash:hash,captured_at:second(now(-1000)),
      source_description:'কাল্পনিক শুরুর মজুতের তালিকা',content_base64:Buffer.from(body).toString('base64')},leaf);
    const sheet=()=>({artifact_id,source_hash:hash,as_of:now(-200),template_version_id:uuid(),source_timezone:'Asia/Dhaka',blank_policy:'REJECT_REQUIRED_BLANK',
      mappings:COLS.map(([source_column,,target_key])=>({source_column,target_key,required:true}))});
    const early=await done('opener','stage_opening_r1',sheet(),leaf);
    // without a valuation method nothing can be opened
    const blocked=await call('approver','opening_plan',{batch_id:early.batch_id});
    assert.match(JSON.stringify(blocked.body),/OPENING_METHOD_NOT_REGISTERED/);
    await quiet(async()=>assert.notEqual((await send('approver','request_opening_approval',{batch_id:early.batch_id,valid_until:until()})).status,200));
    result.opening_without_method='HELD';
    // the method, by the native route: 'req' asks, 'rev1' and 'rev2' review, 'req' registers what they approved
    const method=await registerMethod(H,{T,R,who:'req',registrar:'registrar',checker:'checker',done,send,review});
    assert.deepEqual(await admin`SELECT family_key,(approval_id IS NOT NULL) approved FROM pol.registered_definition WHERE id=${method.definition_id}`.then(r=>r.map(x=>({...x}))),[{family_key:'method_version_ref',approved:true}]);
    assert.deepEqual([new Set(method.reviewers).size,method.reviewers.includes(method.requester)],[2,false]);
    for(const op of ['request_method_definition','register_method_definition'])assert.equal(CONSOLE_OPS[op],undefined,op+' is in the console now: walk it here instead of the database function');
    result.method='DONE';
    const batch_id=(await done('opener','stage_opening_r1',sheet(),leaf)).batch_id,plan=()=>read('approver','opening_plan',{batch_id});
    const ready=await plan();
    assert.deepEqual([ready.state,ready.total,ready.currency,ready.rows.length],['READY','12260','BDT',3]);
    const asked=await done('approver','request_opening_approval',{batch_id,valid_until:until()});
    await quiet(async()=>assert.notEqual((await send('approver','approve_opening',{batch_id,review_receipt_id:uuid()})).status,200,'not without the two reviewers'));
    await review(asked.approval_request_id);
    const approve={batch_id,review_receipt_id:(await plan()).approval.review_id},ak=key('open');
    await quiet(async()=>assert.notEqual((await send('opener','approve_opening',approve)).status,200,'who staged it does not post it'));
    const opened=await done('approver','approve_opening',approve,R,ak);
    assert.deepEqual([opened.state,opened.movement_ids.length,opened.journal_ids.length],['POSTED',3,3]);
    assert.equal((await send('approver','approve_opening',approve,R,ak)).body.status,'REPLAYED');
    result.opening='DONE';
    await look('02-opening','b/{business}/opening/B12');await look('03-stock-after-opening','b/{business}/stock/B22',['১০০ কেজি','৪০ কেজি','৩০ কেজি']);

    // ======================================================================== 2. the order
    const line=(line_key,item,qty,unit_price)=>({line_key,item_id:item.id,uom_id:item.uom,qty,unit_price});
    const wanted={entity_id:entity,supplier_id:supplier,currency:'BDT',approved_limit:'7000',lines:[line('a',flour,'50','66'),line('b',egg,'300','12')]};
    await quiet(async()=>refused(send('buyer','b04_authorize_purchase',wanted),409,'APPROVAL_INVALID'));
    await review((await done('buyer','request_purchase_approval',{...wanted,valid_until:until()})).approval_request_id);
    const ok=key('order'),po_id=(await done('buyer','b04_authorize_purchase',wanted,R,ok)).result_id;
    assert.equal((await send('buyer','b04_authorize_purchase',wanted,R,ok)).body.receipt.result_id,po_id);
    const order=(await read('owner','purchase_orders')).rows;
    assert.deepEqual(order.map(r=>[r.po_id,r.state,r.total,r.currency]),[[po_id,'ORDERED','6900','BDT']]);
    result.order='DONE';
    await look('04-order','b/{business}/buying/B17');

    // ======================================================================== 3. the goods arrive at site 1: all the flour, 280 of 300 eggs
    const open=(await read('keeper','purchase_orders',{po_id},one.scope)).rows,ofItem=item=>open.find(r=>r.item_label===item.name).po_line_id;
    assert.doesNotMatch(JSON.stringify(open),/price|total|amount/,'who receives sees no price');
    const note={po_id,note_no:'DEMO-DN-1'},paper=await done('keeper','open_delivery_note',{...note,expires_at:until()},one.scope);
    const note_id=(await done('keeper','register_delivery_note',{...note,intent_id:paper.intent_id,captured_at:now(-200)},one.scope)).artifact_id;
    const got=(item,qty_received)=>({po_line_id:ofItem(item),qty_received,uom_id:item.uom,location_id:one.place,condition:'ACCEPTED'});
    const arrival={po_id,note_id,actual_at:now(-100),receipt_lines:[got(flour,'50'),got(egg,'280')]},gk=key('receipt');
    await quiet(async()=>assert.equal((await send('buyer','b04_record_receipt_evidence',arrival,one.scope)).status,403));
    await done('keeper','b04_record_receipt_evidence',arrival,one.scope,gk);
    assert.equal((await send('keeper','b04_record_receipt_evidence',arrival,one.scope,gk)).body.status,'REPLAYED');
    assert.deepEqual((await read('keeper','purchase_orders',{po_id},one.scope)).rows.map(r=>[r.received,r.remaining]),[['50','0'],['280','20']]);
    // the day on the receipt is the day at the shop, also at dawn when UTC still says yesterday (C10-REVIEW-2, #421)
    const dhaka=t=>new Date(t).toLocaleDateString('sv-SE',{timeZone:'Asia/Dhaka'}),days=(await read('owner','receipts',{business_id:business})).rows.map(r=>r.received_on);
    assert.ok(days.length>0);assert.deepEqual([...new Set(days)],[dhaka(arrival.actual_at)]);
    result.receipt='DONE';
    await look('05-receipt','b/{business}/buying/B18',['৫০ কেজি','২৮০ পিস']);

    // ======================================================================== 4 and 5. the bill and the payment: no console op today
    const here={business_id:business},number=t=>Number(t);
    const held=async(...ops)=>{for(const op of ops){assert.equal(CONSOLE_OPS[op]?.outcome,'HELD',op+' is wired now: write this step for real and change the checklist on #112');
      await quiet(async()=>{const r=await send('owner',op,{});assert.deepEqual([r.status,r.body.code],[403,'held'],op+' '+JSON.stringify(r.body));});}return COMMANDS?'NO_SCREEN':'HELD';};
    result.bill=await held('b04_match_supplier_invoice');
    result.payment=await held('b04_record_manual_bank_tender','b04_allocate_open_item');       // C-261 and C-202 (K-145)
    const bills=async()=>(await read('owner','supplier_bills',here)).rows.map(r=>[r.bill_number,r.state,number(r.amount),number(r.paid),number(r.open)]);
    const owed=async()=>(await read('owner','supplier_payables',here)).rows.map(r=>[r.supplier_id,r.site_id,r.currency,number(r.open)]);
    assert.deepEqual([await bills(),await owed()],[[],[]]);
    if(COMMANDS){
      const command=(who,name,input,k=key(name))=>H.as(who,tx=>tx`SELECT * FROM ${tx.unsafe('api.'+name)}(${S(who)},${T}::uuid,${tx.json(input)}::jsonb,${k})`.then(r=>r[0]));
      const stops=(fn,why)=>quiet(()=>assert.rejects(fn,why)),stored=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
      // the supplier's bill for what arrived: 50 kg at 66 and 280 eggs at 12
      const arrived=await admin`SELECT r.id,r.parent_id receipt,r.po_line_id,p.item_id FROM pur.receipt_line r JOIN pur.purchase_line p ON p.id=r.po_line_id WHERE r.tenant_id=${T}`;
      const billed=(item,qty,unit_price)=>{const r=arrived.find(x=>x.item_id===item.id);return {po_line_id:r.po_line_id,qty,unit_price,tax_amount:'0',receipt_allocations:[{receipt_line_id:r.id,quantity:qty,uom_id:item.uom}]};};
      const paperBill={po_id,supplier_id:supplier,invoice_number:'DEMO-INV-1',invoice_date:now().slice(0,10),currency:'BDT',receipt_ids:[arrived[0].receipt],invoice_lines:[billed(flour,'50','66'),billed(egg,'280','12')]},bk=key('bill');
      await stops(()=>command('keeper','match_supplier_invoice',paperBill),{code:'42501'});
      const bill=await stored(await command('clerk','match_supplier_invoice',paperBill,bk));
      assert.deepEqual([bill.state,bill.totals.gross,bill.journal_ids.length,bill.open_item_ids.length],['MATCHED','6660',1,1]);
      assert.equal((await command('clerk','match_supplier_invoice',paperBill,bk)).replayed,true);
      assert.deepEqual(await bills(),[['DEMO-INV-1','OPEN',6660,0,6660]]);assert.deepEqual(await owed(),[[supplier,one.id,'BDT',6660]]);
      await look('06-bill','b/{business}/buying/B19',['DEMO-INV-১','৬,৬৬০']);
      // the bank account (K-161 (5)): one person asks, two others review, then it is registered; its ledger account is the seed's 1200
      const [{id:ledger_account_id}]=await admin`SELECT id FROM fin.account WHERE tenant_id=${T} AND account_code='1200'`;
      const account={entity_id:entity,account_alias:'demo-bank',currency:'BDT',masked_reference:'**** 0001',ledger_account_id};
      await stops(()=>command('setter','register_bank_account',account),/BANK_ACCOUNT_NEEDS_REVIEW/);
      await H.as('sign',tx=>tx`SELECT api.register_action(${S('sign')},${T}::uuid,${R}::uuid,'RegisterBankAccount','NONMONETARY')`);
      const {request_id}=await H.as('setter',tx=>tx`SELECT * FROM api.request_action(${S('setter')},${T}::uuid,${R}::uuid,'RegisterBankAccount',${tx.json(account)}::jsonb,'কাল্পনিক ব্যাংক হিসাব','{}'::uuid[],
        NULL::bigint,${until()}::timestamptz,${key('bank-ask')})`.then(r=>r[0]));
      await review(request_id);
      const [{id:review_id}]=await admin`SELECT id FROM pol.review_decision WHERE tenant_id=${T} AND request_id=${request_id} ORDER BY reviewed_at DESC LIMIT 1`;
      const bank_account_id=(await command('setter','register_bank_account',{...account,review_id})).result_id;
      // the payment: the bank's document, an approval by two others for exactly this payment, then the record
      const facts={bank_account_id,external_ref:'DEMO-TXN-1',amount:'6660',currency:'BDT',actual_at:now(-20)};
      const advice=JSON.stringify({schema:'c261.bank-payment-advice.synthetic.r1',label:'SYNTHETIC bank document (NOT OPERATIONAL)',...facts}),digest=createHash('sha256').update(advice).digest('hex');
      const opened=await command('payer','open_evidence_intent',{scope_id:leaf,intent_kind:'BANK_PAYMENT',intent_key:key('advice'),target_key:'bank_payment',version_key:'c261-r1',target_digest:digest,expires_at:until()});
      const evidence_id=(await command('payer','register_evidence_artifact',{scope_id:leaf,kind:'BANK_PAYMENT_ADVICE',subject_kind:'BANK_PAYMENT_INTENT',subject_id:opened.intent_id,quarantined_object_ref:T+'/'+uuid(),
        expected_content_hash:digest,captured_at:now(-10),source_description:'কাল্পনিক ব্যাংকের কাগজ',content_base64:Buffer.from(advice).toString('base64')})).artifact_id;
      const payment={...facts,party_id:supplier,direction:'OUTFLOW',evidence_id,allocations:[{open_item_id:bill.open_item_ids[0],amount:'6660'}]},pk=key('pay');
      await stops(()=>command('payer','record_manual_bank_tender',payment),/APPROVAL_INVALID/);
      // what is approved: the digest of the command's own plan, which the console op will take from the server as the opening and the order do
      const [{plan:due}]=await admin`SELECT api._manual_bank_tender_plan(${T}::uuid,api._manual_bank_tender_request(${admin.json(payment)}::jsonb)) plan`;
      await review((await H.as('payer',tx=>tx`SELECT * FROM api.request_effect_approval(${S('payer')},${T}::uuid,${R}::uuid,'RecordManualBankTender',${due.amount},${due.currency},${due.effect_digest},${until()},NULL)`.then(r=>r[0]))).request_id);
      const paid=await stored(await command('payer','record_manual_bank_tender',payment,pk));
      assert.deepEqual([paid.state,paid.totals,paid.advance],['RECORDED',{tender:'6660',allocated:'6660',unallocated:'0'},null]);
      assert.equal((await command('payer','record_manual_bank_tender',payment,pk)).replayed,true);
      assert.deepEqual(await bills(),[['DEMO-INV-1','CLEARED',6660,6660,0]]);
      assert.deepEqual((await read('owner','supplier_payments',here)).rows.map(r=>[r.bill_number,r.bank_reference,number(r.amount)]),[['DEMO-INV-1','DEMO-TXN-1',6660]]);
      await look('07-payment','b/{business}/money/B41',['DEMO-TXN-১','৬,৬৬০']);
    } else {await look('06-bill','b/{business}/buying/B19');await look('07-payment','b/{business}/money/B41');}

    // ======================================================================== 6. the stock, the ledger, the trial balance and what is owed agree
    const stock=(await read('owner','stock_on_hand',here)).rows.map(r=>[r.site_label,r.item_label,r.quantity]).sort();
    const name=s=>s===one?'ডেমো শাখা ১':'ডেমো শাখা ২',sorted=rows=>rows.map(([s,i,...v])=>[name(s).normalize('NFC'),i.name,...v]).sort();
    assert.deepEqual(stock,sorted([[one,flour,'150'],[one,sugar,'40'],[one,egg,'280'],[two,flour,'30']]));
    result.stock='DONE';
    // one average cost per site (K-148): 6000 + 50 x 66 at site 1; site 2 is untouched
    const value=(await read('owner','stock_valuation',here)).rows,total=value.reduce((n,r)=>n+number(r.value),0);
    assert.deepEqual(value.map(r=>[r.site_label,r.item_label,number(r.value)]).sort(),sorted([[one,flour,9300],[one,sugar,4400],[one,egg,3360],[two,flour,1860]]));
    const journals=(await read('owner','journals',here)).rows;
    assert.ok(journals.length>0);result.ledger='DONE';
    const trial=(await read('owner','trial_balance',here)).rows,balance=code=>{const r=trial.filter(x=>x.account_label===code);assert.ok(r.length,code+' '+JSON.stringify(trial[0]));
      return r.reduce((n,x)=>n+number(x.debit)-number(x.credit),0);};
    // billed and paid: the goods received (2100) and the supplier (2200) are settled, and the bank (1200, no opening balance in the demo) has paid
    assert.deepEqual([balance('1300'),balance('2100'),balance('3100')],[total,COMMANDS?0:-6660,-12260]);
    if(COMMANDS)assert.deepEqual([balance('2200'),balance('1200')],[0,-6660]);
    assert.equal(total,18920);
    const [{d,c}]=await admin`SELECT sum(debit_base)::text d,sum(credit_base)::text c FROM fin.journal_line WHERE tenant_id=${T}`;
    assert.equal(d,c);result.trial_balance='DONE';
    // nothing is owed on a bill: with the commands because it is paid (6,660 was shown before the payment), without them because there is no bill; then the
    // goods stand in 2100, received and not billed
    assert.deepEqual(await owed(),[]);result.owed=COMMANDS?'DONE':'EMPTY';
    await look('08-stock-site-1','b/{business}/s/{site}/stock/S06',['১৫০ কেজি','২৮০ পিস']);await look('09-stock','b/{business}/stock/B22',['১৫০ কেজি','২৮০ পিস','৩০ কেজি']);
    await look('10-journals','b/{business}/money/B42',['৬,০০০','৩,৩০০']);await look('11-trial-balance','b/{business}/reports/B46',['১৮,৯২০','১২,২৬০','৬,৬৬০']);
    await pictures.end();
    process.stdout.write(JSON.stringify(result));
  } finally {pictures?.stop();await new Promise(r=>app?app.close(r):r());await D.end();await w.end();await admin.end();}
}

// The real app with a locally signed session, opened at 390 px in Bangla. Every page must fit the width and show a heading; none may write.
async function phone(H,{T,R,business,site}) {
  const {w,verify,trust}=H,subject=H.S('owner'),token=await H.token('owner');
  const auth={getUser:async jwt=>({data:{user:jwt===token?{id:subject,is_anonymous:false}:null},error:null})};
  const queries={...createRestrictedRootQueries(w),registered:async id=>id===subject&&w.begin(async tx=>{await tx`SELECT api.bind_subject(${token})`;return (await tx`SELECT api.session_registered(${id}) AS ok`)[0].ok;})};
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
    page=browser.new_page(viewport={'width':390,'height':844},device_scale_factor=2); page.set_default_timeout(15000)
    page.route('**/*',lambda route: route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    user=dict(id=info['subject'],aud='authenticated',app_metadata={},user_metadata={},created_at='2026-01-01T00:00:00Z')
    session=dict(access_token=info['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,refresh_token='synthetic-not-used',user=user)
    page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");localStorage.setItem('core10.language','BN');")
    for line in sys.stdin:
        ask=json.loads(line)
        path=ask['path'].replace('{business}',info['business']).replace('{site}',info['site'])
        page.goto('about:blank'); page.goto(origin+'/#/'+path)
        expect(page.locator('#app h1, #app h2').first).to_be_visible()
        page.wait_for_load_state('networkidle')
        assert page.evaluate('location.hash')=='#/'+path,(ask['name'],page.evaluate('location.hash'))
        if ask['title']: expect(page.locator('#app').get_by_role('heading',name=ask['title'],exact=True).first).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),ask['name']+' is wider than the phone'
        if shots: page.screenshot(path=os.path.join(shots,ask['name']+'.png'),full_page=True)
        print(json.dumps(dict(name=ask['name'],text=page.inner_text('#app'))),flush=True)
    browser.close()
`],{stdio:['pipe','pipe','inherit']});
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator](),gone=new Promise((resolve,reject)=>child.once('exit',c=>c===0?resolve():reject(new Error('Browser failed: '+c))));gone.catch(()=>{});
  const put=x=>child.stdin.write(JSON.stringify(x)+'\n');put({origin,subject,token,business,site});
  return {app,pictures:{look:async ask=>{put(ask);const {value,done}=await lines.next();if(done)await gone;return JSON.parse(value).text;},
    end:async()=>{child.stdin.end();await gone;},stop:()=>child.kill()}};
}
