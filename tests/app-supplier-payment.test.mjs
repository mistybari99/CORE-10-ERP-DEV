// R3 (#183, #178, #179; Center H-21.32, H-21.33 (4), K-144, K-145, K-154, K-161; D-05). From an order to a paid bill through the production route,
// as the restricted application login, in a throwaway synthetic database. Checked here:
//   * the bill clerk finds the orders with goods no bill took, bills exactly what stands, and the books and the reads agree;
//   * a bill that does not agree is stored HELD with its reason; who entered it cannot answer it; another person withdraws or releases it, and a release
//     names the bills it resembles;
//   * a bank account needs other people; what the read gives back is exactly what was approved;
//   * the bank's document, the approval of exactly this payment, the payment; what is left over is an advance with its payment;
//   * a part of the advance pays a later bill of the same shop: no new money; the desk, the reports and the accounts agree;
//   * who may see and do what, at which scope; refusals write nothing; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validInvoiceLines} from '../src/ops-purchasing.ts';
import {paysOneThing,validPaymentLines} from '../src/ops-payments.ts';
import {isUuid} from '../src/contract.ts';

const GROUPS={supplier_invoices:['b04_purchase',['b04_match_supplier_invoice','b04_resolve_invoice_match']],
  bank_accounts:['b04_tenders',['request_bank_account','register_bank_account']],
  supplier_payment_desk:['b04_tenders',['open_bank_advice','register_bank_advice','request_supplier_payment_approval','b04_record_manual_bank_tender']]};
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const [read,[screen,ops]] of Object.entries(GROUPS))for(const live of [false,true]){
      const probe=async()=>new Set(['status',...ops,...(live?[read]:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of ops)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens[screen]?.ops??[],live?ops:[]);
    }
  });
  test('The lines of a bill and of a payment are whole, exact and nothing else',()=>{
    const id=randomUUID(),part={receipt_line_id:id,quantity:'1',uom_id:id},line={po_line_id:id,qty:'1.5',unit_price:'10.25',tax_amount:'0',receipt_allocations:[part]},pay={open_item_id:id,amount:'5.5'};
    assert.ok(validInvoiceLines([line,line],isUuid)&&validPaymentLines([pay,{...pay,open_item_id:randomUUID()}],isUuid));
    for(const bad of [[],null,{},[null],Array(1001).fill(line),[{...line,note:'x'}],[{...line,qty:1}],[{...line,qty:'0'}],[{...line,unit_price:'-1'}],[{...line,tax_amount:'-1'}],[{...line,tax_amount:0}],
      [{...line,receipt_allocations:[]}],[{...line,receipt_allocations:null}],[{...line,receipt_allocations:[{...part,quantity:'0'}]}],[{...line,receipt_allocations:[{...part,receipt_line_id:'x'}]}],[{...line,receipt_allocations:[{...part,x:1}]}]])
      assert.equal(validInvoiceLines(bad,isUuid),false,JSON.stringify(bad)?.slice(0,90));
    // a payment names its bills, or one shop and no bill (168)
    assert.ok(validPaymentLines([],isUuid)&&paysOneThing({allocations:[pay]})&&paysOneThing({allocations:[],site_id:id})&&!paysOneThing({allocations:[]})&&!paysOneThing({allocations:[pay],site_id:id}));
    for(const bad of [null,[null],[pay,pay],[pay,{...pay,open_item_id:id.toUpperCase()}],[{...pay,amount:'0'}],[{...pay,amount:5}],[{...pay,amount:'-5'}],[{...pay,amount:'1.1234567'}],[{...pay,open_item_id:'x'}],[{...pay,x:1}]])
      assert.equal(validPaymentLines(bad,isUuid),false,JSON.stringify(bad));
  });
  test('A bill, a held bill, a bank account, a payment and the use of an advance, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-payment-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_payment')
        psql(run_pg.migration_sql(Path('migrations')),db='app_payment')
        subprocess.run(['node','tests/app-supplier-payment.test.mjs',str(sock),'app_payment'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.payment,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','buyer','shop','clerk','checker','payer','payer2','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('sp',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['AuthorizePurchase','RecordManualBankTender','AllocateOpenItem']);
    for(const action of ['RegisterBankAccount','SetAccountRole','ReverseStockMovement'])      // the kind of an action in a workspace: K-158 (2)
      await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,${action}::text,'NONMONETARY'::text)`);
    const entity=await fixture.entity(),entity2=await fixture.entity('Synthetic Second Ltd');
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
      for(const t of ['pur.invoice_match','pur.invoice_match_resolution','pay.bank_account','pay.tender','fin.open_item','fin.open_item_allocation','fin.journal','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
        assert.equal(d[t],undefined,t);};

    // ---- one entity, a business with two shops, a second entity; an item, two suppliers, accounts, an open period, the method
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),leaf2=randomUUID(),profile=randomUUID(),business=randomUUID(),businessScope=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-payment',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-payment',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    for(const [scope,e] of [[leaf,entity],[leaf2,entity2]])
      await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${scope},${A.T},'ENTITY',${e},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-payment')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${businessScope},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z',NULL)`;});
    for(const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty'])await A.grant('owner',action);
    const newSite=async code=>{const {site_id:id}=await done('owner','create_site',{business_id:business,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      await done('owner','configure_location',{site_id:id,location_code:'STORE-'+code,location_kind:'STORE',effective_from:now()});
      const [{scope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${id}`,[{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${id}`;
      return {id,scope,place};};
    const one=await newSite('ONE'),two=await newSite('TWO');
    const [{id:kg}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`;
    const flour=(await done('owner','register_item',{item_name:'Synthetic flour',item_kind:'GOODS',base_uom_id:kg})).item_id;
    const [{n}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'148') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
    await grantAt('owner','SetBusinessItemProfile',businessScope);
    await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:business,item_id:flour,expected_revision:0,
      effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
      accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg})},${key('p')})`);
    const party=async party_name=>(await done('owner','register_party',{party_name,role_key:'supplier'})).party_id;
    const mill=await party('Synthetic mill'),trader=await party('Synthetic trader');
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1000','ASSET'],['1300','ASSET'],['1500','ASSET'],['2000','LIABILITY'],['2100','LIABILITY'],['2200','LIABILITY']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${randomUUID()},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    await grantAt('owner','SetAccountRole',leaf);
    for(const [role_key,code] of [['INVENTORY','1300'],['GOODS_RECEIVED_NOT_INVOICED','2100'],['SUPPLIER_PAYABLE','2000'],['SUPPLIER_ADVANCE','1500']])
      await done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    await A.grant('buyer','AuthorizePurchase');await A.grant('owner','ReverseStockMovement');
    for(const action of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence'])for(const s of [one,two])await grantAt('shop',action,s.scope);
    await grantAt('clerk','MatchSupplierInvoice',leaf);await grantAt('clerk','ResolveInvoiceMatch',leaf);await grantAt('checker','ResolveInvoiceMatch',leaf);
    for(const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence'])await grantAt('payer',action,leaf);
    for(const action of ['RegisterBankAccount','RecordManualBankTender','AllocateOpenItem']){await grantAt('payer',action,leaf);await A.grant('payer',action);await B.grant('outsider',action);}
    await grantAt('nobody','RegisterItem',one.scope);
    await wait(1200);     // the item profile is in force
    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const approve=async id=>{for(const who of ['rev1','rev2'])await reviewBy(who,id);};
    // an order received in part or whole at one shop, through the screens of E4
    let note=0;
    const delivered=async(qty,price,{s=one,supplier_id=mill,ordered=qty,damaged=0,po=null,uom=kg}={})=>{
      const q={entity_id:entity,supplier_id,currency:'XTS',approved_limit:String(ordered*price+1),lines:[{line_key:'a',item_id:flour,uom_id:uom,qty:String(ordered),unit_price:String(price)}]};
      if(!po)await approve((await done('buyer','request_purchase_approval',{...q,valid_until:until()})).approval_request_id);
      const po_id=po??(await done('buyer','b04_authorize_purchase',q)).result_id,note_no='DN-'+(++note);
      const {intent_id}=await done('shop','open_delivery_note',{po_id,note_no,expires_at:until()},s.scope);
      const note_id=(await done('shop','register_delivery_note',{intent_id,po_id,note_no,captured_at:now(-100)},s.scope)).artifact_id;
      const [{po_line_id}]=(await read('buyer','purchase_orders',{po_id})).rows;
      await done('shop','b04_record_receipt_evidence',{po_id,note_id,actual_at:now(-20),receipt_lines:[['ACCEPTED',qty],...(damaged?[['DAMAGED',damaged]]:[])].map(([condition,q])=>({po_line_id,qty_received:String(q),uom_id:uom,location_id:s.place,condition}))},s.scope);
      return po_id;};
    // the newest receipt of an order is taken back, as an E4 reversal
    const takeBack=async po=>{
      const [m]=await admin`SELECT mv.id,re.evidence_ref FROM inv.movement mv JOIN pur.receipt_evidence re ON re.tenant_id=mv.tenant_id AND re.occurrence_id=mv.occurrence_id WHERE re.po_id=${po} ORDER BY re.created_at DESC LIMIT 1`;
      const undo={movement_id:m.id,reason:'Synthetic: counted twice',evidence_id:m.evidence_ref};
      await approve((await done('owner','request_stock_reversal',{...undo,valid_until:until()})).request_id);
      const {request}=(await read('owner','stock_movements',{business_id:business},A.R)).rows.find(r=>r.movement_id===m.id);
      await done('owner','b04_reverse_stock_movement',{...undo,review_id:request.review_id});};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;

    // ======================================================================== the bill
    const bills=(who='clerk',input={},scope=leaf)=>read(who,'supplier_invoices',{entity_id:entity,...input},scope);
    assert.deepEqual(await read('clerk','supplier_invoices',{},leaf),{rows:[]},'a probe reads nothing');
    assert.deepEqual([(await bills()).orders,(await bills()).rows],[[],[]]);
    const po1=await delivered(10,60),po2=await delivered(5,80,{ordered:8,damaged:1});
    assert.deepEqual((await bills()).orders.map(o=>[o.po_id,o.order_code,o.supplier_label,o.currency]),[[po1,'PO-000001','Synthetic mill','XTS'],[po2,'PO-000002','Synthetic mill','XTS']]);
    // the list of orders ends somewhere, and says so: the read of this database with room for one order instead of 200
    const [{whole}]=await admin`SELECT pg_get_functiondef('api.ui_supplier_invoices(text,uuid,uuid,uuid,uuid,uuid)'::regprocedure) whole`;
    const short=whole.replace('LIMIT 201)','LIMIT 2)').replace('d.n<=200','d.n<=1').replace('count(*)>200','count(*)>1');assert.equal(whole.length-short.length,6);
    assert.equal((await bills()).more_orders,false);
    await admin.unsafe(short);try{const cut=await bills();assert.deepEqual([cut.orders.map(o=>o.po_id),cut.more_orders],[[po1],true]);}finally{await admin.unsafe(whole);}
    const goodsOf=async()=>(await read('owner','stock_movements',{business_id:business},A.R)).rows.map(r=>[r.quantity,r.billed,r.can_reverse]).sort();
    assert.deepEqual(await goodsOf(),[['10',false,true],['5',false,true]],'no bill took them yet');
    const open1=await bills('clerk',{po_id:po1});
    assert.deepEqual([open1.supplier_id,open1.approved_limit,open1.rows.map(r=>[r.item_label,r.unit,r.unit_price,r.ordered,r.billed]),
        open1.receipt_lines.map(r=>[r.po_line_id===open1.rows[0].po_line_id,r.business_label,r.site_label,r.received,r.unit,r.left,r.base_unit,/^\d{4}-\d\d-\d\d$/.test(r.received_on)])],
      [mill,'601',[['Synthetic flour','kg','60','10','0']],[[true,'Synthetic bakery','Synthetic ONE','10','kg','10','kg',true]]]);
    // the bill as the screen builds it from the read: everything that stands, at the order's price unless said otherwise
    const billOf=async(po_id,invoice_number,over={},line={})=>{const d=await bills('clerk',{po_id}),[l]=d.rows,qty=line.qty??String(d.receipt_lines.reduce((sum,r)=>sum+Number(r.left),0));
      return {po_id,supplier_id:d.supplier_id,invoice_number,invoice_date:now().slice(0,10),currency:d.currency,receipt_ids:[...new Set(d.receipt_lines.map(r=>r.receipt_id))],
        invoice_lines:[{po_line_id:l.po_line_id,qty,unit_price:l.unit_price,tax_amount:'0',receipt_allocations:d.receipt_lines.map(r=>({receipt_line_id:r.receipt_line_id,quantity:line.qty??r.left,uom_id:r.base_uom_id})),...line}],...over};};
    const bill1=await billOf(po1,'INV-100');
    await quiet(async()=>{
      for(const who of ['checker','buyer','payer','nobody','outsider'])assert.equal((await send(who,'b04_match_supplier_invoice',bill1,leaf)).status,403,who);
      for(const bad of [{invoice_lines:[]},{invoice_lines:[{...bill1.invoice_lines[0],qty:'0'}]},{invoice_lines:[{...bill1.invoice_lines[0],receipt_allocations:[]}]},{invoice_date:'2026-02-30'},{evidence:'x'}])
        assert.equal((await send('clerk','b04_match_supplier_invoice',{...bill1,...bad},leaf)).status,400,JSON.stringify(bad));
      await refused(send('clerk','b04_match_supplier_invoice',{...bill1,supplier_id:trader},leaf),422,'supplier_invoice_supplier_mismatch');
      await closed(['buyer','payer','nobody','outsider','shop'],'supplier_invoices',{entity_id:entity},leaf);
      await closed(['clerk','maker'],'supplier_invoices',{entity_id:entity2},leaf);await closed(['clerk'],'supplier_invoices',{entity_id:entity},A.R);
      await closed(['maker'],'supplier_invoices',{entity_id:randomUUID()},A.R);
      await refused(call('maker','supplier_invoices',{entity_id:entity2,po_id:po1},A.R),422,'purchase_order_unknown');
      assert.equal((await call('clerk','supplier_invoices',{entity_id:entity,po_id:po1,after_match_id:randomUUID()},leaf)).status,422);
    });
    const bk=key('bill'),posted=await done('clerk','b04_match_supplier_invoice',bill1,leaf,bk);
    assert.deepEqual([(await send('clerk','b04_match_supplier_invoice',bill1,leaf,bk)).body.status,await balance('2000')],['REPLAYED','-600']);
    await quiet(async()=>refused(send('clerk','b04_match_supplier_invoice',bill1,leaf),409,'supplier_invoice_duplicate'));
    const after=await bills('clerk',{po_id:po1});
    assert.deepEqual([after.rows[0].billed,after.receipt_lines,(await bills()).orders.map(o=>o.po_id)],['10',[],[po2]]);
    assert.deepEqual(await bills('maker',{po_id:po1},A.R),after,'the Owner, at the root');

    // goods a bill took go back through a return, never as a wrong entry: the list says so before anybody is asked, and the command holds to it
    assert.deepEqual(await goodsOf(),[['10',true,false],['5',false,true]]);
    const [m1]=await admin`SELECT mv.id,re.evidence_ref FROM inv.movement mv JOIN pur.receipt_evidence re ON re.tenant_id=mv.tenant_id AND re.occurrence_id=mv.occurrence_id WHERE re.po_id=${po1}`;
    const vain={movement_id:m1.id,reason:'Synthetic: too late',evidence_id:m1.evidence_ref};await approve((await done('owner','request_stock_reversal',{...vain,valid_until:until()})).request_id);
    const {review_id:vote}=(await read('owner','stock_movements',{business_id:business},A.R)).rows.find(r=>r.movement_id===m1.id).request;
    await quiet(async()=>refused(send('owner','b04_reverse_stock_movement',{...vain,review_id:vote}),409,'INVOICED_RECEIPT_REVERSAL_HELD'));

    // counted since: a delivery without a bill can still go back by the name of the count (255), one with a bill cannot, and no page is told that it could
    for(const action of ['RecordCount','RegisterStockSheetEvidence'])await grantAt('shop',action,one.scope);
    const [{shelf}]=await admin`SELECT k.id shelf FROM inv.stock_account k WHERE k.tenant_id=${A.T} AND k.location_id=${one.place} AND k.item_id=${flour} AND k.status='AVAILABLE'`,sheet={sheet_kind:'COUNT',sheet_no:'CT-1'};
    const drawn=await done('shop','open_stock_sheet',{...sheet,expires_at:until()},one.scope),sheet_id=(await done('shop','register_stock_sheet',{...sheet,intent_id:drawn.intent_id,captured_at:now(-10)},one.scope)).artifact_id;
    await done('shop','b04_record_count',{location_id:one.place,snapshot_at:now(),observations:[{account_id:shelf,observed_qty:'15',uom_id:kg}],sheet_id},one.scope);
    assert.deepEqual((await read('owner','stock_movements',{business_id:business},A.R)).rows.map(r=>[r.quantity,r.billed,r.can_reverse,r.counted_at!==null]).sort(),[['10',true,false,false],['5',false,false,true]]);

    // what was damaged is not billed, and what was taken back is not offered: the order leaves the list
    assert.deepEqual((await bills('clerk',{po_id:po2})).receipt_lines.map(r=>[r.received,r.left]),[['5','5']]);
    const po0=await delivered(3,20);
    assert.deepEqual((await bills()).orders.map(o=>o.po_id),[po2,po0]);
    await takeBack(po0);
    assert.deepEqual([(await bills()).orders.map(o=>o.po_id),(await bills('clerk',{po_id:po0})).receipt_lines],[[po2],[]]);

    // ---- the price is not the order's: stored, nothing posted, another person withdraws it
    const dear=await done('clerk','b04_match_supplier_invoice',await billOf(po2,'INV-200',{},{unit_price:'81'}),leaf);
    const held=await bills('checker');
    assert.deepEqual(held.rows.map(r=>[r.match_id,r.invoice_number,r.supplier_label,r.order_code,r.hold_reason,r.mine,r.can_release,r.can_withdraw,r.total,r.similar]),
      [[dear.result_id,'INV-200','Synthetic mill','PO-000002','supplier_invoice_price_mismatch',false,false,true,'405',[]]]);
    assert.deepEqual(held.rows[0].lines,[{item_label:'Synthetic flour',unit:'kg',qty:'5',unit_price:'81',ordered:'8',order_price:'80'}]);
    assert.deepEqual((await bills()).rows.map(r=>[r.mine,r.can_release,r.can_withdraw]),[[true,false,false]]);
    assert.equal(await balance('2000'),'-600');
    const answer=(match_id,decision,over={})=>({match_id,decision,reason:'Synthetic: looked at the paper',...over});
    await quiet(async()=>{
      assert.equal((await send('clerk','b04_resolve_invoice_match',answer(dear.result_id,'WITHDRAW'),leaf)).status,403,'who entered it cannot answer it');
      await refused(send('checker','b04_resolve_invoice_match',answer(dear.result_id,'RELEASE',{other_bill_ids:[posted.result_id]}),leaf),409,'INVOICE_RELEASE_HELD');
      assert.equal((await send('checker','b04_resolve_invoice_match',answer(dear.result_id,'PAY'),leaf)).status,400);
    });
    await done('checker','b04_resolve_invoice_match',answer(dear.result_id,'WITHDRAW'),leaf);
    const answered=await bills();
    assert.deepEqual([answered.rows,answered.answered.map(r=>[r.match_id,r.decision,r.reason,r.released_match_id])],[[],[[dear.result_id,'WITHDRAW','Synthetic: looked at the paper',null]]]);

    // ---- the number resembles a posted bill: another person says it is another bill, and names the one it resembles
    const alike=await done('clerk','b04_match_supplier_invoice',await billOf(po2,'INV 1-00'),leaf);
    // the same supplier's bill at another legal entity, written directly: its number is shown, its amount is not
    const theirs=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pur.invoice_match SELECT (jsonb_populate_record(m, ${tx.json({id:theirs,entity_id:entity2,invoice_number:'INV.100',occurrence_id:randomUUID()})}::jsonb)).* FROM pur.invoice_match m WHERE m.id=${posted.result_id}`;
      await tx`INSERT INTO pur.invoice_match_line SELECT (jsonb_populate_record(l, jsonb_build_object('id',gen_random_uuid(),'parent_id',${theirs}::uuid))).* FROM pur.invoice_match_line l WHERE l.parent_id=${posted.result_id}`;});
    assert.deepEqual((await bills('checker')).rows[0].similar.map(s=>[s.match_id,s.invoice_number,s.other_entity,s.total,'total' in s]).sort((a,b)=>a[2]-b[2]),
      [[posted.result_id,'INV-100',false,'600',true],[theirs,'INV.100',true,undefined,false]]);
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM pur.invoice_match_line WHERE parent_id=${theirs}`;await tx`DELETE FROM pur.invoice_match WHERE id=${theirs}`;});
    const [look]=(await bills('checker')).rows;
    assert.deepEqual([look.match_id,look.hold_reason,look.can_release,look.total,look.similar.map(s=>[s.match_id,s.invoice_number,s.other_entity,s.total])],
      [alike.result_id,'supplier_invoice_number_similar',true,'400',[[posted.result_id,'INV-100',false,'600']]]);
    assert.deepEqual((await bills()).rows.map(r=>[r.mine,r.can_release]),[[true,false]],'not who entered it');
    await quiet(async()=>assert.notEqual((await send('checker','b04_resolve_invoice_match',answer(alike.result_id,'RELEASE',{other_bill_ids:[dear.result_id]}),leaf)).status,200,'a bill it does not resemble'));
    await done('checker','b04_resolve_invoice_match',answer(alike.result_id,'RELEASE',{other_bill_ids:look.similar.map(s=>s.match_id)}),leaf);
    assert.deepEqual([await balance('2000'),(await bills()).rows,(await bills()).answered[0].decision,typeof (await bills()).answered[0].released_match_id,(await bills()).orders],['-1000',[],'RELEASE','string',[]]);

    // ======================================================================== the bank account
    const banks=(who='payer',scope=leaf)=>read(who,'bank_accounts',{entity_id:entity},scope);
    assert.deepEqual([(await banks()).rows,(await banks()).currency,(await banks()).accounts.map(a=>a.account_code)],[[],'XTS',['1000']],'only an account nothing else uses');
    const fields={entity_id:entity,account_alias:'main-bank',currency:'XTS',masked_reference:'**** 0001',ledger_account_id:account['1000']};
    await quiet(async()=>{
      await refused(send('payer','register_bank_account',fields,leaf),409,'BANK_ACCOUNT_NEEDS_REVIEW');
      for(const who of ['clerk','nobody'])assert.equal((await send(who,'request_bank_account',{...fields,reason:'Synthetic',valid_until:until()},A.R)).status,403,who);
      await closed(['clerk','nobody','outsider'],'bank_accounts',{entity_id:entity},leaf);await closed(['payer'],'bank_accounts',{entity_id:entity2},leaf);
    });
    const bankUntil=until(),{request_id}=await done('payer','request_bank_account',{...fields,reason:'Synthetic: the bank we pay from',valid_until:bankUntil},A.R);
    await reviewBy('rev1',request_id);
    assert.deepEqual((await banks()).requests.map(r=>[r.request_id,r.mine,r.review_id,new Date(r.valid_until).toISOString()]),[[request_id,true,null,bankUntil]],'one of two is not an approval');
    await reviewBy('rev2',request_id);
    const [agreed]=(await banks()).requests;
    assert.deepEqual([agreed.state,agreed.account_code,(await banks('maker',A.R)).requests[0].mine],['APPROVED','1000',false]);
    const back=Object.fromEntries(['account_alias','currency','masked_reference','ledger_account_id','review_id'].map(k=>[k,agreed[k]]));
    assert.deepEqual({...back,entity_id:entity,review_id:undefined},{...fields,review_id:undefined},'the read gives back exactly what was asked');
    const bank=(await done('payer','register_bank_account',{entity_id:entity,...back},leaf)).result_id;
    const known=await banks();
    assert.deepEqual([known.rows.map(b=>[b.bank_account_id,b.account_alias,b.masked_reference,b.currency,b.state,b.account_code]),known.requests,known.accounts],[[[bank,'main-bank','**** 0001','XTS','ACTIVE','1000']],[],[]]);

    // ======================================================================== the payment
    const desk=(supplier_id,who='payer',scope=leaf)=>read(who,'supplier_payment_desk',{entity_id:entity,...(supplier_id?{supplier_id}:{})},scope);
    const owed=await desk();
    assert.deepEqual([owed.rows.map(r=>[r.supplier_id,r.supplier_label,r.owed,r.bills,r.paid_ahead,r.currency]),owed.bills,owed.advances,owed.documents],[[[mill,'Synthetic mill','1000',2,'0','XTS']],[],[],[]]);
    const [first,second]=(await desk(mill)).bills;
    assert.deepEqual([first,second].map(b=>[b.bill_number,b.site_label,b.business_label,b.amount,b.open]),[['INV-100','Synthetic ONE','Synthetic bakery','600','600'],['INV 1-00','Synthetic ONE','Synthetic bakery','400','400']]);
    await closed(['clerk','nobody','outsider','shop'],'supplier_payment_desk',{entity_id:entity},leaf);await closed(['payer','maker'],'supplier_payment_desk',{entity_id:entity2},leaf);
    const facts={bank_account_id:bank,external_ref:'TXN-1',amount:'700.5',currency:'XTS',actual_at:now(-10)};
    const {intent_id}=await done('payer','open_bank_advice',{...facts,expires_at:until()},leaf);
    const document={...facts,intent_id,captured_at:now(-5)};
    await quiet(async()=>{
      await refused(send('payer','register_bank_advice',{...document,amount:'700'},leaf),422,'evidence_intent_digest_mismatch');
      for(const who of ['clerk','nobody'])assert.equal((await send(who,'register_bank_advice',document,leaf)).status,403,who);
    });
    const evidence_id=(await done('payer','register_bank_advice',document,leaf)).artifact_id;
    assert.deepEqual((await desk()).documents.map(({registered_at,...d})=>d),[{evidence_id,...facts}],'the document says what was typed');
    const payment={...facts,party_id:mill,evidence_id,allocations:[{open_item_id:first.open_item_id,amount:'600'}]};
    await quiet(async()=>{
      await refused(send('payer','b04_record_manual_bank_tender',payment,leaf),409,'APPROVAL_INVALID');
      for(const bad of [{allocations:[]},{allocations:[payment.allocations[0],payment.allocations[0]]},{allocations:[{open_item_id:first.open_item_id,amount:'0'}]},{direction:'INFLOW'}])
        assert.equal((await send('payer','b04_record_manual_bank_tender',{...payment,...bad},leaf)).status,400,JSON.stringify(bad));
      await refused(send('payer','request_supplier_payment_approval',{...payment,external_ref:'TXN-2',valid_until:until()},A.R),422,'supplier_payment_evidence_mismatch');
      assert.equal((await send('payer','request_supplier_payment_approval',{...payment,valid_until:until()},leaf)).status,403,'the approval of money sits at the root');
      for(const who of ['clerk','rev1'])assert.equal((await send(who,'request_supplier_payment_approval',{...payment,valid_until:until()},A.R)).status,403,who);
    });
    const ask=await done('payer','request_supplier_payment_approval',{...payment,valid_until:until()},A.R);
    assert.deepEqual([ask.amount,ask.currency,ask.action_key],['700.5','XTS','RecordManualBankTender']);
    // ---- what was asked is kept and read back by who asked and who may vote (K-156), and by nobody else
    const waits=async(supplier_id,who='payer',scope=leaf)=>(await desk(supplier_id,who,scope)).requests;
    const brief=r=>[r.request_id,r.action_key,r.state,r.mine,r.can_finish,r.supplier_label,r.payment??r.use];
    for(const [supplier_id,scope] of [[null,leaf],[mill,leaf],[mill,A.R]])
      assert.deepEqual((await waits(supplier_id,'payer',scope)).map(brief),[[ask.approval_request_id,'RecordManualBankTender','SUBMITTED',true,false,'Synthetic mill',payment]]);
    assert.deepEqual(await waits(trader),[],'another supplier');
    await grantAt('payer2','RecordManualBankTender',leaf);assert.deepEqual(await waits(mill,'payer2'),[],'another payer who neither asked nor may vote');
    await grantAt('payer','RecordManualBankTender',leaf2);
    assert.deepEqual((await read('payer','supplier_payment_desk',{entity_id:entity2},leaf2)).requests,[],'another legal entity');
    const subject=async(who,request_id)=>read(who,'review_subject',{request_id},A.R);
    const paper=await subject('rev1',ask.approval_request_id),named=x=>x.names.map(n=>[n.kind,n.label,n.amount]);
    assert.deepEqual([paper.document,paper.amount,named(paper)],[{...payment,direction:'OUTFLOW'},'700.5',[['BANK_ACCOUNT','main-bank',undefined],['BILL','INV-100','600'],['DOCUMENT',null,undefined],['PARTY','Synthetic mill',undefined]]]);
    assert.ok(named(await subject('payer',ask.approval_request_id)).every(n=>n[2]===undefined));
    await closed(['clerk','payer2','outsider'],'review_subject',{request_id:ask.approval_request_id},A.R);
    await approve(ask.approval_request_id);
    await quiet(async()=>refused(send('payer','b04_record_manual_bank_tender',{...payment,allocations:[{open_item_id:first.open_item_id,amount:'599'}]},leaf),409,'APPROVAL_INVALID'));
    // can_finish: only for who holds this very action at this company, not for everybody who may see the request
    await A.grant('checker','ReviewAction');await A.grant('payer2','ReviewAction');await grantAt('checker','AllocateOpenItem',leaf);
    const finish=async()=>Promise.all(['payer','payer2','checker'].map(async who=>(await waits(mill,who)).map(r=>[r.state,r.can_finish])));
    assert.deepEqual(await finish(),[[['APPROVED',true]],[['APPROVED',true]],[['APPROVED',false]]]);
    // a second wish for the same bank document leads nowhere once the first is carried out
    await done('payer','request_supplier_payment_approval',{...payment,allocations:[{open_item_id:first.open_item_id,amount:'599'}],valid_until:until()},A.R);
    // the page was opened again: the payment is finished with what the read gives
    const waiting=await waits(mill),ready=waiting.find(x=>x.request_id===ask.approval_request_id);assert.equal(waiting.length,2);assert.deepEqual([ready.state,ready.can_finish],['APPROVED',true]);
    const pk=key('pay'),paid=await done('payer','b04_record_manual_bank_tender',ready.payment,leaf,pk);
    assert.deepEqual(await waits(mill),[],'carried out');
    assert.equal((await send('payer','b04_record_manual_bank_tender',payment,leaf,pk)).body.status,'REPLAYED');
    const left=await desk(mill);
    assert.deepEqual([left.rows.map(r=>[r.owed,r.bills,r.paid_ahead]),left.bills.map(b=>[b.bill_number,b.open]),left.documents,left.more_bills,
        left.advances.map(a=>[a.tender_id,a.bank_reference,a.site_label,a.open])],
      [[['400',1,'100.5']],[['INV 1-00','400']],[],false,[[paid.result_id,'TXN-1','Synthetic ONE','100.5']]]);
    assert.deepEqual([await balance('1000'),await balance('1500'),await balance('2000')],['-700.5','100.5','-400']);

    // ======================================================================== the advance pays a later bill
    const spend={open_item_id:second.open_item_id,tender_id:paid.result_id,amount:'100.25',currency:'XTS'};
    await quiet(async()=>{
      await refused(send('payer','b04_allocate_open_item',spend,leaf),409,'APPROVAL_INVALID');
      assert.notEqual((await send('payer','request_advance_use_approval',{...spend,amount:'100.75',valid_until:until()},A.R)).status,200,'more than is left');
      for(const who of ['clerk','rev1'])assert.equal((await send(who,'request_advance_use_approval',{...spend,valid_until:until()},A.R)).status,403,who);
    });
    const use=(await done('payer','request_advance_use_approval',{...spend,valid_until:until()},A.R)).approval_request_id;
    assert.deepEqual((await waits(null)).map(brief),[[use,'AllocateOpenItem','SUBMITTED',true,false,'Synthetic mill',spend]]);
    assert.deepEqual((await read('payer','supplier_payment_desk',{entity_id:entity2},leaf2)).requests,[]);
    assert.deepEqual(named(await subject('rev2',use)),[['BILL','INV 1-00','400'],['PAYMENT','TXN-1','700.5']]);
    await approve(use);
    assert.deepEqual(await finish(),[[['APPROVED',true]],[['APPROVED',false]],[['APPROVED',true]]]);
    const [later]=await waits(mill);assert.ok(later.can_finish&&Date.parse(later.valid_until)>Date.now());
    await done('payer','b04_allocate_open_item',later.use,leaf);
    assert.deepEqual(await waits(mill),[]);
    const end=await desk(mill);
    assert.deepEqual([end.bills.map(b=>[b.bill_number,b.open]),end.advances.map(a=>a.open),end.rows.map(r=>[r.owed,r.paid_ahead])],[[['INV 1-00','299.75']],['0.25'],[['299.75','0.25']]]);
    assert.deepEqual([await balance('1000'),await balance('1500'),await balance('2000')],['-700.5','0.25','-299.75'],'no new money');
    // another shop's bill and another supplier's: not from this advance
    const po3=await delivered(2,50,{s:two}),po4=await delivered(1,30,{supplier_id:trader,ordered:2});
    for(const [po,number] of [[po3,'INV-300'],[po4,'T-1']])await done('clerk','b04_match_supplier_invoice',await billOf(po,number),leaf);
    await delivered(1,30,{supplier_id:trader,po:po4});assert.deepEqual((await bills()).orders.map(o=>o.po_id),[po4]);
    await takeBack(po4);assert.deepEqual((await bills()).orders,[],'billed or taken back: nothing is left to bill');
    const other=(await desk(mill)).bills.find(b=>b.bill_number==='INV-300');
    assert.deepEqual([other.site_label,other.open,(await desk()).rows.map(r=>[r.supplier_label,r.owed]).sort()],['Synthetic TWO','100',[['Synthetic mill','399.75'],['Synthetic trader','30']]]);
    await quiet(async()=>{const r=await send('payer','request_advance_use_approval',{...spend,open_item_id:other.open_item_id,amount:'0.25',valid_until:until()},A.R);assert.notEqual(r.status,200,'an advance stays in its shop');});

    // ---- the reports of the business say the same
    const report=async op=>{const r=await read('maker',op,{business_id:business});assert.ok(r.complete);return r.rows;};
    const cents=x=>Math.round(Number(x)*100);
    assert.deepEqual((await report('supplier_payments')).map(r=>[r.kind,cents(r.amount),r.bill_number,r.bank_reference,r.tender_id===paid.result_id]).sort(),
      [['ADVANCE',10050,null,'TXN-1',true],['ADVANCE_USED',10025,'INV 1-00','TXN-1',true],['PAYMENT',60000,'INV-100','TXN-1',true]]);
    const payables=await report('supplier_payables');
    assert.deepEqual(payables.map(r=>[r.kind,r.bill_number,cents(r.open),r.tender_id===paid.result_id]).sort(),
      [['ADVANCE',null,25,true],['BILL','INV 1-00',29975,false],['BILL','INV-300',10000,false],['BILL','T-1',3000,false]]);
    assert.equal(payables.filter(r=>r.kind==='BILL').reduce((sum,r)=>sum+cents(r.open),0),-cents(await balance('2000')));

    // ======================================================================== paid before the bill came: on account, for one shop (168, K-162 (2) and (3))
    // a shop of another company of the same owner is never offered
    const far=randomUUID();
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${far},${A.T},1,now(),now(),'Synthetic far',${profile},'ACTIVE','setup-far')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${far},${entity2},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},'BUSINESS',${entity2},${far},'2025-01-01T00:00:00Z',NULL)`;});
    await done('owner','create_site',{business_id:far,site_name:'Synthetic FAR',site_kind:'SHOP',site_code:'FAR',effective_from:now()});
    const start=await desk();
    assert.deepEqual([start.shops.map(x=>[x.site_label,x.business_label]),start.suppliers.map(x=>x.supplier_label)],[[['Synthetic ONE','Synthetic bakery'],['Synthetic TWO','Synthetic bakery']],['Synthetic mill','Synthetic trader']]);
    for(const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence'])await grantAt('rev2',action,leaf);await grantAt('rev1','MatchSupplierInvoice',leaf);
    const advised=async(who,external_ref,amount)=>{const f={bank_account_id:bank,external_ref,amount,currency:'XTS',actual_at:now(-10)};
      const {intent_id}=await done(who,'open_bank_advice',{...f,expires_at:until()},leaf);return {...f,party_id:trader,evidence_id:(await done(who,'register_bank_advice',{...f,intent_id,captured_at:now(-5)},leaf)).artifact_id};};
    const early={...await advised('payer','TXN-7','50'),allocations:[],site_id:two.id},asked=q=>done('payer','request_supplier_payment_approval',{...q,valid_until:until()},A.R).then(r=>r.approval_request_id);
    const [openBill]=(await desk(trader)).bills;
    await quiet(async()=>{
      for(const bad of [{site_id:undefined},{allocations:[{open_item_id:openBill.open_item_id,amount:'30'}]},{site_id:'x'},{allocations:undefined}])
        assert.equal((await send('payer','b04_record_manual_bank_tender',{...early,...bad},leaf)).status,400,JSON.stringify(bad));
      await refused(send('payer','request_supplier_payment_approval',{...early,site_id:randomUUID(),valid_until:until()},A.R),422,'supplier_payment_site_unknown');});
    const wanted=await asked(early),seen=await subject('rev1',wanted);
    assert.deepEqual([seen.involved,(await subject('rev2',wanted)).involved,named(seen).filter(n=>n[0]==='SITE'),seen.document],[false,false,[['SITE','Synthetic TWO',undefined]],{...early,direction:'OUTFLOW'}]);
    await approve(wanted);
    const [firm]=await waits(trader);assert.deepEqual([firm.can_finish,firm.vote_not_counted,firm.payment],[true,false,early]);
    const ahead=await done('payer','b04_record_manual_bank_tender',firm.payment,leaf);
    const held50=await desk(trader);
    assert.deepEqual([held50.rows.filter(r=>r.supplier_id===trader).map(r=>[r.owed,r.paid_ahead]),held50.advances.map(a=>[a.tender_id,a.site_label,a.open,a.not_for])],[[['30','50']],[[ahead.result_id,'Synthetic TWO','50',[]]]]);
    // who registered the bank's document agreed to the payment: the vote is given, and does not count
    const own={...await advised('rev2','TXN-8','20'),allocations:[],site_id:two.id},spoiled=await asked(own);
    assert.deepEqual([(await subject('rev2',spoiled)).involved,(await subject('rev1',spoiled)).involved],[true,false]);
    await approve(spoiled);
    assert.deepEqual((await waits(trader)).map(r=>[r.request_id,r.state,r.can_finish,r.vote_not_counted]),[[spoiled,'APPROVED',false,true]]);
    await quiet(async()=>refused(send('payer','b04_record_manual_bank_tender',own,leaf),422,'payment_same_person'));
    // the bill comes. One entered by somebody who agreed to the payment is never paid with it; the clerk's own is
    const late=async(who,price,number)=>{const po=await delivered(1,price,{supplier_id:trader,s:two});await done(who,'b04_match_supplier_invoice',await billOf(po,number),leaf);return (await desk(trader)).bills.find(b=>b.bill_number===number).open_item_id;};
    const barred=await late('rev1',12,'T-2'),good=await late('clerk',15,'T-3');
    const about=(await desk(trader)).advances[0];assert.deepEqual([about.tender_id,about.not_for],[ahead.result_id,[barred]]);
    const take=(open_item_id,amount)=>({open_item_id,tender_id:ahead.result_id,amount,currency:'XTS'}),askUse=async q=>{const id=(await done('payer','request_advance_use_approval',{...q,valid_until:until()},A.R)).approval_request_id;await approve(id);return id;};
    const no=await askUse(take(barred,'12')),yes=await askUse(take(good,'15'));
    const both2=(await waits(trader)).filter(r=>r.use);
    assert.deepEqual(new Map(both2.map(r=>[r.request_id,[r.can_finish,r.payment_not_for_bill,r.vote_not_counted]])),new Map([[no,[false,true,true]],[yes,[true,false,false]]]));
    await quiet(async()=>refused(send('payer','b04_allocate_open_item',take(barred,'12'),leaf),422,'payment_same_person'));
    await done('payer','b04_allocate_open_item',take(good,'15'),leaf);
    const after50=await desk(trader);assert.deepEqual([after50.advances.map(a=>a.open),after50.bills.some(b=>b.open_item_id===good)],[['35'],false]);

    // #578: a bill can disagree with a receipt, but cannot take more than was accepted.
    {
      const match='b04_match_supplier_invoice',resolve='b04_resolve_invoice_match';
      const po_id=await delivered(80,10,{ordered:100}),order=()=>bills('clerk',{po_id});
      const initial=await order(),[item]=initial.rows,[lot]=initial.receipt_lines;
      assert.deepEqual(initial.rows.map(r=>[r.ordered,r.unit,r.unit_price,r.billed]),[['100','kg','10','0']]);
      assert.deepEqual(initial.receipt_lines.map(r=>[r.po_line_id,r.received,r.left,r.base_uom_id]),[[item.po_line_id,'80','80',kg]]);
      const received=await admin`SELECT l.condition, trim_scale(l.qty_received)::text qty, trim_scale(m.qty)::text stock
        FROM pur.receipt_evidence e JOIN pur.receipt_line l ON (l.tenant_id,l.parent_id)=(e.tenant_id,e.id)
        JOIN inv.movement m ON (m.tenant_id,m.occurrence_id)=(e.tenant_id,e.occurrence_id) AND m.movement_slot='pur.receipt_line:'||l.line_no
        WHERE e.tenant_id=${A.T} AND e.po_id=${po_id} AND e.id=${lot.receipt_id} AND l.id=${lot.receipt_line_id}
          AND l.po_line_id=${item.po_line_id} AND l.location_id=${one.place} AND l.uom_id=${kg} AND m.to_account_id=${shelf}`;
      assert.deepEqual([...received],[{condition:'ACCEPTED',qty:'80',stock:'80'}]);

      // Keep full rows as database text for exact decimals and instants. Compare all old rows
      // and allow only the named inserts, even if a stray effect uses another receipt or key.
      const tables=['pur.purchase_order','pur.purchase_line','pur.receipt_evidence','pur.receipt_line',
        'pur.invoice_match','pur.invoice_match_line','pur.invoice_match_resolution','pur.invoice_receipt_allocation',
        'inv.stock_account','inv.movement','inv.movement_reversal','fin.cost_layer','fin.journal','fin.journal_line',
        'fin.open_item','fin.open_item_allocation','ops.occurrence','ops.command_receipt','aud.audit_record','pol.effect_enforcement'];
      const snapshot=async()=>Object.fromEntries(await Promise.all(tables.map(async table=>{
        const rows=await admin`SELECT t.id,to_jsonb(t)::text AS contents FROM ${admin(table)} t
          WHERE t.tenant_id IN (${A.T},${B.T}) ORDER BY t.tenant_id,t.id`;
        return [table,new Map(rows.map(r=>[r.id,r.contents]))];
      })));
      let before=await snapshot();
      const effects=async(label,expected={})=>{
        const after=await snapshot(),added={};
        for(const table of tables){
          const old=before[table],current=[...after[table]];
          assert.deepEqual(current.filter(([id])=>old.has(id)),[...old],label+' changed existing '+table);
          const fresh=current.filter(([id])=>!old.has(id)).map(([,row])=>JSON.parse(row));
          assert.equal(fresh.length,expected[table]??0,label+' inserts into '+table);
          for(const row of fresh)assert.equal(row.tenant_id,A.T,table);
          added[table]=fresh;
        }
        before=after;
        return added;
      };
      const commit=async(who,op,input,k,state,inserts)=>{
        const {status,body}=await send(who,op,input,leaf,k);
        assert.deepEqual([status,body.status],[200,'COMMITTED'],JSON.stringify(body));
        const rows=await effects(state,{'ops.occurrence':1,'ops.command_receipt':1,'aud.audit_record':1,...inserts});
        const [occ]=rows['ops.occurrence'],[cmd]=rows['ops.command_receipt'],[audit]=rows['aud.audit_record'];
        const actor=H.P[who],action=op===match?'MatchSupplierInvoice':'ResolveInvoiceMatch';
        const table=op===match?'pur.invoice_match':'pur.invoice_match_resolution',[subject]=rows[table];
        assert.deepEqual([occ.actor_id,occ.origin_namespace,occ.state,subject.occurrence_id],[actor,table,'RECORDED',occ.id]);
        assert.deepEqual([cmd.actor_id,cmd.scope_id,cmd.action_key,cmd.idempotency_key,cmd.occurrence_id,cmd.payload_hash,cmd.state],
          [actor,leaf,action,k,occ.id,occ.payload_hash,'RECORDED']);
        assert.deepEqual([audit.actor_id,audit.scope_id,audit.action_key,audit.subject_table,audit.subject_id,audit.occurrence_id],
          [actor,leaf,action,table,subject.id,occ.id]);
        const result=cmd.result_projection;
        assert.deepEqual([result.state,result[op===match?'match_id':'resolution_id']],[state,subject.id]);
        assert.deepEqual([body.receipt.result_id,body.receipt.command_receipt_id,String(body.receipt.audit_seq)],[subject.id,cmd.id,String(audit.seq)]);
        const replay=await send(who,op,input,leaf,k);
        assert.deepEqual([replay.status,replay.body.status,replay.body.receipt],[200,'REPLAYED',body.receipt]);
        await effects(state+' replay');
        return {rows,subject,result};
      };
      const deny=async(who,op,input,k,status,code,reason)=>{
        const response=await send(who,op,input,leaf,k);
        assert.deepEqual([response.status,response.body.code,response.body.reason,response.body.effect_refs],[status,code,reason,[]]);
        await effects(who+' '+(reason??code));
      };
      const allocation={receipt_line_id:lot.receipt_line_id,quantity:'80',uom_id:kg};
      const checkBill=({rows,subject,result},number,qty,state,reason)=>{
        const [line]=rows['pur.invoice_match_line'];
        assert.deepEqual([subject.entity_id,subject.supplier_id,subject.invoice_number,subject.state,subject.hold_reason],
          [entity,mill,number,state,reason]);
        assert.deepEqual([result.po_id,result.invoice_number,result.hold_reason,result.totals.gross],[po_id,number,reason,String(qty*10)]);
        assert.deepEqual([line.parent_id,line.po_line_id,line.qty,line.unit_price,line.receipt_line_ids],[subject.id,item.po_line_id,qty,10,[lot.receipt_line_id]]);
      };
      const billRows={'pur.invoice_match':1,'pur.invoice_match_line':1};
      const mismatch=await billOf(po_id,'BOUNDARY-HOLD',{},{qty:'100',receipt_allocations:[allocation]}),hk=key('hold');
      const pending=await commit('clerk',match,mismatch,hk,'HELD',billRows),mid=pending.subject.id;
      checkBill(pending,mismatch.invoice_number,100,'HELD','supplier_invoice_allocation_mismatch: invoice_lines[1]');
      const saved=pending.result.request;
      assert.deepEqual([saved.receipt_ids,saved.invoice_lines[0].receipt_allocations,pending.result.journal_ids,pending.result.open_item_ids],
        [[lot.receipt_id],[allocation],[],[]]);
      const queue=await bills('checker');
      assert.deepEqual(queue.rows.filter(r=>r.match_id===mid).map(r=>[r.hold_reason,r.mine,r.can_release,r.can_withdraw]),
        [['supplier_invoice_allocation_mismatch',false,false,true]]);
      await deny('rev1',match,mismatch,hk,409,'conflict','idempotency_key_reused_by_another_actor');
      const excessive=await billOf(po_id,'BOUNDARY-OVER',{},{qty:'100'}),badKey=key('over');
      assert.deepEqual(excessive.invoice_lines[0].receipt_allocations,[{...allocation,quantity:'100'}]);
      for(let retry=0;retry<2;retry++)await deny('clerk',match,excessive,badKey,422,'refused_invalid','supplier_invoice_over_allocated');
      const withdraw=answer(mid,'WITHDRAW');
      await deny('clerk',resolve,withdraw,key('self'),403,'not_authorized',undefined);
      await deny('checker',resolve,answer(mid,'RELEASE',{other_bill_ids:[posted.result_id]}),key('release'),409,'held','INVOICE_RELEASE_HELD');
      const withdrawn=await commit('checker',resolve,withdraw,key('withdraw'),'WITHDRAWN',{'pur.invoice_match_resolution':1});
      const resolution=withdrawn.subject;
      assert.deepEqual([resolution.match_id,resolution.entered_by,resolution.resolved_by,resolution.decision,resolution.released_match_id],
        [mid,H.P.clerk,H.P.checker,'WITHDRAW',null]);
      const reviewed=await bills('checker');
      assert.ok(!reviewed.rows.some(r=>r.match_id===mid));
      assert.deepEqual(reviewed.answered.filter(r=>r.match_id===mid).map(r=>[r.decision,r.released_match_id]),[['WITHDRAW',null]]);
      assert.deepEqual(await order(),initial);

      const correct=await billOf(po_id,'BOUNDARY-CORRECT'),ck=key('correct');
      const final=await commit('clerk',match,correct,ck,'MATCHED',{...billRows,'pur.invoice_receipt_allocation':1,
        'fin.journal':1,'fin.journal_line':2,'fin.open_item':1});
      checkBill(final,correct.invoice_number,80,'MATCHED',null);
      const [part]=final.rows['pur.invoice_receipt_allocation'],[journal]=final.rows['fin.journal'],[due]=final.rows['fin.open_item'];
      assert.deepEqual([part.invoice_line_id,part.receipt_line_id,part.base_qty,part.base_uom_id,part.occurrence_id],
        [final.rows['pur.invoice_match_line'][0].id,lot.receipt_line_id,80,kg,final.subject.occurrence_id]);
      assert.deepEqual([journal.entity_id,journal.occurrence_id,final.result.journal_ids,final.result.open_item_ids],
        [entity,final.subject.occurrence_id,[journal.id],[due.id]]);
      const lines=final.rows['fin.journal_line'].sort((a,b)=>b.debit_base-a.debit_base);
      assert.deepEqual(lines.map(l=>[l.journal_id,l.business_id,l.site_id,l.account_id,l.debit_base,l.credit_base]),
        [[journal.id,business,one.id,account['2100'],800,0],[journal.id,business,one.id,account['2000'],0,800]]);
      assert.deepEqual([due.journal_line_id,due.entity_id,due.party_id,due.original_amount,due.currency,due.state],
        [lines[1].id,entity,mill,800,'XTS','OPEN']);
      await deny('rev1',match,correct,ck,409,'conflict','idempotency_key_reused_by_another_actor');
      await deny('clerk',match,correct,key('duplicate'),409,'conflict','supplier_invoice_duplicate');
      const billed=await order();
      assert.deepEqual([billed.rows.map(r=>[r.po_line_id,r.billed]),billed.receipt_lines],[[[item.po_line_id,'80']],[]]);
      assert.deepEqual((await desk(mill)).bills.filter(b=>b.bill_number===correct.invoice_number).map(b=>[b.open_item_id,b.open]),[[due.id,'800']]);
      await effects('signed readback');
    }

    // ---- more than a hundred bills wait: a page at a time, oldest first, each once
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`CREATE TEMP TABLE more ON COMMIT DROP AS SELECT gen_random_uuid() AS id,gen_random_uuid() AS occ,n FROM generate_series(1,130) n`;
      await tx`INSERT INTO ops.occurrence SELECT (jsonb_populate_record(o,jsonb_build_object('id',more.occ,'origin_id',more.id))).* FROM more,ops.occurrence o JOIN pur.invoice_match m ON m.tenant_id=o.tenant_id AND m.occurrence_id=o.id WHERE m.id=${dear.result_id}`;
      await tx`INSERT INTO pur.invoice_match SELECT (jsonb_populate_record(m,jsonb_build_object('id',more.id,'occurrence_id',more.occ,'invoice_number','MORE-'||more.n,'created_at',m.created_at-(more.n/2)*interval '1 minute'))).* FROM more,pur.invoice_match m WHERE m.id=${dear.result_id}`;});
    const page1=await bills('checker'),page2=await bills('checker',{after_match_id:page1.next_after}),both=[...page1.rows,...page2.rows];
    assert.deepEqual([page1.rows.length,page1.next_after,page2.rows.length,page2.next_after,new Set(both.map(r=>r.match_id)).size],[100,page1.rows[99].match_id,30,null,130]);
    assert.deepEqual(both.map(r=>r.entered_at),both.map(r=>r.entered_at).sort());
    await refused(call('checker','supplier_invoices',{entity_id:entity,after_match_id:randomUUID()},leaf),422,'invoice_match_unknown');

    // ---- ordered by the pack of three, in stock by the kilo: what is left is said in both, in packs only when it comes out exactly
    const [{id:pack}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'pack','MASS',3) AS id`;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,item_id,numerator,denominator,rounding,effective_from,occurrence_id)
        VALUES (${randomUUID()},${A.T},1,now(),now(),${pack},${kg},${flour},3,1,'NONE','2025-01-01T00:00:00Z',NULL)`;});
    const packs=await delivered(4,30,{ordered:9,uom:pack}),remains=async()=>(await bills('clerk',{po_id:packs})).receipt_lines.map(r=>[r.received,r.unit,r.left,r.base_unit,r.left_in_order_unit,r.order_unit,r.order_uom_id===pack]).sort();
    assert.deepEqual(await remains(),[['4','pack','12','kg','4','pack',true]]);
    const part=await billOf(packs,'INV-P1',{},{qty:'1'});part.invoice_lines[0].receipt_allocations[0]={...part.invoice_lines[0].receipt_allocations[0],quantity:'3'};
    await done('clerk','b04_match_supplier_invoice',part,leaf);
    assert.deepEqual(await remains(),[['4','pack','9','kg','3','pack',true]]);
    await delivered(1,30,{po:packs,uom:kg});
    assert.deepEqual(await remains(),[['1','kg','1','kg',null,'pack',true],['4','pack','9','kg','3','pack',true]]);

    // ---- which of these ops a person is offered, and HELD without the live marker
    const offered=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:'RELEASED_ONLY'}));
    const catalog=async(who,scope)=>Object.keys((await offered({method:'POST',path:'/api/v1/workspace/catalog',authorization:await bearer(who),body:{tenant_id:A.T,scope_id:scope}})).body.ops);
    const mine=['b04_record_manual_bank_tender','request_supplier_payment_approval','b04_allocate_open_item','register_bank_account'];
    for(const scope of [leaf,A.R]){const ops=await catalog('payer',scope);assert.ok(mine.every(op=>ops.includes(op)),'the payer, '+scope);assert.ok(!ops.includes('b04_match_supplier_invoice'));}
    const clerk=await catalog('clerk',leaf);assert.ok(clerk.includes('b04_match_supplier_invoice')&&mine.every(op=>!clerk.includes(op)));
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{
      for(const [op,who] of [['supplier_invoices','clerk'],['bank_accounts','payer'],['supplier_payment_desk','payer']]){
        await refused(call(who,op,{entity_id:entity},leaf),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],op,{entity_id:entity},leaf);}
      for(const [action,q] of [['RecordManualBankTender',{...payment,direction:'OUTFLOW'}],['AllocateOpenItem',spend]])
        await assert.rejects(()=>H.as('payer',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('payer')},${A.T}::uuid,${A.R}::uuid,${action},${tx.json(q)})`),/SYNTHETIC_CONTEXT_REQUIRED/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({payment:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
