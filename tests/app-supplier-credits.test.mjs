// A supplier's credit note for goods that went back (C-298 RecognizeSupplierCreditNote, C10-ENGINE's #538; Center K-221), through the production route, as the restricted application login, in a
// throwaway synthetic database. Checked here:
//   * one read names the returns that wait for a credit note, each with the bill that asked for the goods, the most of every line and the amount that fits; for quantities a person says, the amount,
//     what of it takes the bill down and what the supplier then owes. Goods that went back before their bill are not among them;
//   * the paper, with a number that resembles an earlier one, or repeats it; another person agrees and reads the return, the goods, the bill and the paper by name;
//   * what the supplier owes pays a later bill, by the name of the credit note, and never through a person who entered that bill;
//   * a credit note is no payment: not in the steps of a business, and with its own name in the account of the supplier; credited goods do not come back by an opposite;
//   * who may see and do what, at which scope; refusals write nothing; a read keeps no lock; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validCreditLines} from '../src/ops-purchasing.ts';
import {usesOneSource} from '../src/ops-payments.ts';
import {isUuid} from '../src/contract.ts';

if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'},OPS=['open_supplier_credit_paper','register_supplier_credit_paper','request_supplier_credit_approval','recognize_supplier_credit_note'];
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['supplier_credits']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.supplier_credits?.ops??[],live?OPS:[]);
    }
  });
  test('A credited line names how much of which returned line on which line of the bill, each pair once; what is left with a supplier has one source',()=>{
    const id=randomUUID(),line={return_line_id:id,original_invoice_line_id:id,qty:'1.5'},ok=v=>validCreditLines(v,isUuid);
    for(const good of [[line],[line,{...line,original_invoice_line_id:randomUUID()}],[line,{...line,return_line_id:randomUUID()}]])assert.equal(ok(good),true);
    for(const bad of [null,[],{},[null],[[]],[line,line],[line,{...line,return_line_id:id.toUpperCase()}],[{...line,qty:'0'}],[{...line,qty:1}],[{...line,qty:'-1'}],[{...line,qty:'01'}],[{...line,return_line_id:'x'}],[{...line,original_invoice_line_id:undefined}],
      [{return_line_id:id,qty:'1'}],[{...line,amount:'1'}],Array(1001).fill(line)])assert.equal(ok(bad),false,JSON.stringify(bad)?.slice(0,120));
    assert.deepEqual([{tender_id:id},{supplier_credit_id:id},{},{tender_id:id,supplier_credit_id:id}].map(usesOneSource),[true,true,false,false]);
  });
  test('A supplier credits goods that went back, the bill goes down, the rest pays a later bill, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-credited-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_credited')
        psql(run_pg.migration_sql(Path('migrations')),db='app_credited')
        subprocess.run(['node','tests/app-supplier-credits.test.mjs',str(sock),'app_credited'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.credited,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','buyer','shop','head','clerk','clerk2','filer','payer','rooted','leafy','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('sc',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['AuthorizePurchase']);      // an order by two people; a return to a supplier by the default route (132), one other person
    await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`);
    const entity=await fixture.entity();
    const now=(ms=0)=>new Date(Date.now()+ms).toISOString(),until=()=>now(3600000);
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k)=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const refused=async(r,status,reason)=>{const x=await r;assert.deepEqual([x.status,x.body.reason],[status,reason],JSON.stringify(x.body));};
    const read=async(who,op,input,scope)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body;};
    const closed=async(whos,op,input,scope)=>{for(const who of whos)assert.equal((await call(who,op,input,scope)).status,403,who+' '+op);};
    const quiet=async fn=>{const c=await H.census();await fn();const d=H.delta(c,await H.census());
      for(const t of ['pur.purchase_order','pur.receipt_evidence','inv.movement','fin.journal','fin.cost_layer','ops.command_receipt','pol.effect_enforcement','pol.action_request','pur.supplier_return','pur.supplier_credit_note','fin.open_item_allocation','ops.evidence_artifact'])
        assert.equal(d[t],undefined,t);};

    // ---- fixtures: one entity with a business of two sites, a second business and a second entity; items, supplier, accounts, open period, method
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-credited',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-credited',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    for(const [scope,e] of [[leaf,entity]])
      await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${scope},${A.T},'ENTITY',${e},now()-interval '1 day')`;
    const newBusiness=async(name,e)=>{const id=randomUUID(),scope=randomUUID();
      await admin.begin(async tx=>{
        await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${id},${A.T},1,now(),now(),${name},${profile},'ACTIVE',${'setup-'+id.slice(0,8)})`;
        await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${id},${e},'2025-01-01T00:00:00Z',NULL)`;
        await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${scope},${A.T},'BUSINESS',${e},${id},'2025-01-01T00:00:00Z',NULL)`;});
      return {id,scope};};
    const bakery=await newBusiness('Synthetic bakery',entity),cafe=await newBusiness('Synthetic cafe',entity);
    for(const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty'])await A.grant('owner',action);
    const newSite=async(b,code)=>{const {site_id:id}=await done('owner','create_site',{business_id:b.id,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      await done('owner','configure_location',{site_id:id,location_code:'STORE-'+code,location_kind:'STORE',effective_from:now()});
      const [{scope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${id}`,[{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${id}`;
      return {id,scope,place};};
    const one=await newSite(bakery,'ONE');
    const unit=async(code,digits)=>(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${code},'MASS',${digits}::integer) AS id`)[0].id;
    const kg=await unit('kg',3),g=await unit('g',0),bag=await unit('bag',0);
    const items={};
    for(const name of ['flour','sugar','eggs'])items[name]=(await done('owner','register_item',{item_name:'Synthetic '+name,item_kind:'GOODS',base_uom_id:kg})).item_id;
    await A.grant('owner','PublishConversion');
    for(const [from,n,d,item_id] of [[g,'1','1000'],[bag,'25','1',items.flour]])
      await H.as('owner',tx=>tx`SELECT * FROM api.publish_conversion(${S('owner')},${A.T}::uuid,${tx.json({from_uom_id:from,to_uom_id:kg,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:now(-1000),...(item_id?{item_id}:{})})},${key('c')})`);
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if(state==='HELD')await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'999')`;
    for(const b of [bakery,cafe]){await grantAt('owner','SetBusinessItemProfile',b.scope);
      for(const [name,id] of Object.entries(items))      // eggs are kept by lot, the others are not
        await done('owner','set_item_settings',{business_id:b.id,item_id:id,expected_revision:0,effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,
          can_maintain:false,accounting_class:'INVENTORY',tracking_mode:name==='eggs'?'LOT':'BULK',expiry_required:false,stock_cost_per_site:true,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg},b.scope);}
    const party=async party_name=>(await done('owner','register_party',{party_name,role_key:'supplier'})).party_id,mill=await party('Synthetic mill'),trader=await party('Synthetic trader');
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1000','ASSET'],['1300','ASSET'],['1500','ASSET'],['2000','LIABILITY'],['2100','LIABILITY'],['5100','EXPENSE']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${randomUUID()},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    await grantAt('owner','SetAccountRole',leaf);
    for(const [role_key,code] of [['INVENTORY','1300'],['GOODS_RECEIVED_NOT_INVOICED','2100'],['SUPPLIER_PAYABLE','2000'],['COST_OF_GOODS','5100']])
      await done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    for(const [who,s] of [['shop',one]])for(const action of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence','RegisterStockSheetEvidence','IssueStock'])await grantAt(who,action,s.scope);
    for(const s of [one])for(const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence'])await grantAt('head',action,s.scope);
    await A.grant('head','ReturnSupplierGoods');await A.grant('head','ReverseStockMovement');await A.grant('buyer','AuthorizePurchase');
    // clerk and clerk2 enter bills; filer files the papers; payer asks for credit notes, writes them down, pays and uses what is owed; rooted and leafy hold the right at one of its two places
    for(const who of ['clerk','clerk2'])await grantAt(who,'MatchSupplierInvoice',leaf);
    for(const who of ['filer','payer'])for(const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence'])await grantAt(who,action,leaf);
    for(const action of ['RecognizeSupplierCreditNote','RecordManualBankTender','AllocateOpenItem']){await grantAt('payer',action,leaf);await A.grant('payer',action);}
    await A.grant('rooted','RecognizeSupplierCreditNote');await grantAt('leafy','RecognizeSupplierCreditNote',leaf);
    for(const who of ['head','filer','clerk','clerk2'])await A.grant(who,'ReviewAction');
    await grantAt('nobody','RegisterItem',one.scope);await B.grant('outsider','RecognizeSupplierCreditNote');
    await new Promise(resolve=>setTimeout(resolve,1200));     // the item settings are in force

    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    let no=0;
    const step=()=>new Date(Date.now()-1000).toISOString();
    // ordered, approved, delivered with one paper
    const delivered=async lines=>{
      const order={entity_id:entity,supplier_id:mill,currency:'XTS',approved_limit:String(Math.ceil(lines.reduce((sum,[,q,p])=>sum+q*p,1))),lines:lines.map(([item,q,p,u=kg],i)=>({line_key:'L'+i,item_id:items[item],qty:String(q),uom_id:u,unit_price:String(p)}))};
      const agreed=(await done('buyer','request_purchase_approval',{...order,valid_until:until()})).approval_request_id;for(const v of ['rev1','rev2'])await reviewBy(v,agreed);
      const po_id=(await done('buyer','b04_authorize_purchase',order)).result_id,note_no='DN-'+(++no),{intent_id}=await done('shop','open_delivery_note',{po_id,note_no,expires_at:until()},one.scope);
      const note_id=(await done('shop','register_delivery_note',{intent_id,po_id,note_no,captured_at:now(-200)},one.scope)).artifact_id,rows=(await read('buyer','purchase_orders',{po_id})).rows;
      const receipt_lines=lines.map(([,q,,u=kg,more={}],i)=>({po_line_id:rows[i].po_line_id,uom_id:u,location_id:one.place,qty_received:String(q),condition:'ACCEPTED',...more}));
      return {id:(await done('shop','b04_record_receipt_evidence',{po_id,note_id,actual_at:now(-50),receipt_lines},one.scope)).result_id,po_id,note_no};};
    // the bill of a delivery: all that is left of it, or the quantities that are said, in the unit of the order
    const billed=async(d,qty=null,who='clerk')=>{const x=await read(who,'supplier_invoices',{entity_id:entity,po_id:d.po_id},leaf),invoice_number='INV-'+(++no);
      const q={po_id:d.po_id,supplier_id:x.supplier_id,invoice_number,invoice_date:now().slice(0,10),currency:x.currency,receipt_ids:[d.id],invoice_lines:x.receipt_lines.map((r,i)=>({po_line_id:r.po_line_id,qty:qty?.[i]??r.left_in_order_unit,
        unit_price:x.rows.find(z=>z.po_line_id===r.po_line_id).unit_price,tax_amount:'0',receipt_allocations:[{receipt_line_id:r.receipt_line_id,quantity:qty?.[i]??r.left,uom_id:r.base_uom_id}]}))};
      await done(who,'b04_match_supplier_invoice',q,leaf);const [{id,item}]=await admin`SELECT m.id, i.id item FROM pur.invoice_match m JOIN fin.journal j ON j.occurrence_id=m.occurrence_id JOIN fin.journal_line l ON l.journal_id=j.id JOIN fin.open_item i ON i.journal_line_id=l.id
        WHERE m.invoice_number=${invoice_number}`;return {id,item,no:invoice_number};};
    // goods go back: [line of the delivery, quantity, unit of the choice]
    const sentBack=async(d,lines)=>{const have=(await read('head','supplier_returns',{business_id:bakery.id,receipt_id:d.id})).delivery.lines,sheet_no='SR-'+(++no),f={sheet_kind:'SUPPLIER_RETURN',sheet_no},{intent_id}=await done('head','open_stock_sheet',{...f,expires_at:until()},one.scope);
      const q={receipt_id:d.id,reason:'Synthetic: '+sheet_no,sheet_id:(await done('head','register_stock_sheet',{intent_id,...f,captured_at:now(-10)},one.scope)).artifact_id,
        lines:lines.map(([i,qty,u=0])=>({receipt_line_id:have[i].receipt_line_id,qty,uom_id:have[i].units[u].uom_id,condition:'DAMAGED',...(have[i].lot_id?{lot_id:have[i].lot_id}:{})}))};
      await reviewBy('rev1',(await done('head','request_supplier_return_approval',{...q,valid_until:until()})).approval_request_id);return {id:(await done('head','b04_return_supplier_goods',q)).result_id,sheet_no};};
    const page=(input={},who='payer',scope=leaf)=>read(who,'supplier_credits',{entity_id:entity,...input},scope);
    const pair=(r,b)=>({supplier_return_id:r.id,original_supplier_document_id:b.id}),credit=async(r,b,credit_lines)=>(await page({...pair(r,b),...(credit_lines?{credit_lines}:{})})).credit;
    const paper=async(supplier_credit_number,amount,over={})=>{const facts={supplier_id:mill,supplier_credit_number,amount,currency:'XTS',actual_at:step(),...over},{intent_id}=await done('filer','open_supplier_credit_paper',{...facts,expires_at:until()},leaf);
      return {supplier_credit_number,actual_at:facts.actual_at,evidence_id:(await done('filer','register_supplier_credit_paper',{...facts,intent_id,captured_at:now(-1)},leaf)).artifact_id};};
    const ask=(q,who='payer',scope=A.R)=>send(who,'request_supplier_credit_approval',{...q,valid_until:until()},scope),asked=async(q,who)=>{const r=await ask(q,who);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.receipt.approval_request_id;};
    const book=(q,who='payer',k)=>send(who,'recognize_supplier_credit_note',q,leaf,k),waiting=async(id,who,scope)=>(await page({},who,scope)).requests.find(r=>r.request_id===id);
    const credited=async(r,b,name,lines,voter='rev1')=>{const {request}=await credit(r,b,lines),q={...request,...await paper(name,request.amount)};await reviewBy(voter,await asked(q));const x=await book(q);assert.equal(x.status,200,JSON.stringify(x.body));return x.body.receipt.result_id;};
    const short=r=>[r.sheet_no,r.bills.map(b=>[b.bill_number,b.open,b.amount,b.bill_takes,b.supplier_owes,b.why_not,b.lines.map(l=>[l.item_label,l.returned,l.most,l.qty,l.unit,l.amount])])],rows=async()=>(await page()).rows.map(short);
    const books=async()=>Promise.all(['1000','1300','1500','2000','2100'].map(balance)),deskOf=async()=>read('payer','supplier_payment_desk',{entity_id:entity,supplier_id:mill},leaf);
    const report=async()=>(await read('payer','supplier_payments',{business_id:bakery.id},leaf)).rows,paidStep=async()=>(await read('maker','business_home',{business_id:bakery.id},A.R)).steps.find(x=>x.key==='payment');

    // ======================================================================== nothing yet; goods that went back before their bill
    assert.deepEqual(await read('payer','supplier_credits',{},leaf),{rows:[]},'a probe reads nothing');
    const empty=await page();assert.deepEqual([empty.rows,empty.credit,empty.papers,empty.requests,empty.credited,empty.more_rows,empty.more_credited,empty.may],[[],null,[],[],[],false,false,{register:true,ask:true,record:true}]);
    const D1=await delivered([['flour',4,1000,bag],['sugar',30,100],['eggs',10,200,kg,{lot_code:'E-1'}]]),B1=await billed(D1);
    assert.deepEqual(await rows(),[],'billed, and nothing went back');
    const D2=await delivered([['sugar',10,100]]),early=await sentBack(D2,[[0,'2']]);assert.deepEqual(await rows(),[],'went back before the bill: the supplier never asked for it');
    const B2=await billed(D2);assert.deepEqual(await rows(),[],'the bill is only for the rest');
    const R2=await sentBack(D2,[[0,'3000',1]]);assert.deepEqual(await rows(),[[R2.sheet_no,[[B2.no,'800','300','300','0',null,[['Synthetic sugar','3000','3000','3000','g','300']]]]]],'what is owed belongs to the later return');
    assert.equal(await credit(early,B2),null);

    // ======================================================================== billed goods went back: what fits, and what a part is worth
    const R1=await sentBack(D1,[[0,'1'],[1,'5.5'],[2,'4']]);
    assert.deepEqual((await rows())[1],[R1.sheet_no,[[B1.no,'9000','2350','2350','0',null,[['Synthetic flour','1','1','1','bag','1000'],['Synthetic sugar','5.5','5.5','5.5','kg','550'],['Synthetic eggs','4','4','4','kg','800']]]]]);
    const row=(await page()).rows[1],[bill]=row.bills,[flour,sugar,eggs]=bill.lines,part=(l,qty)=>({return_line_id:l.return_line_id,original_invoice_line_id:l.original_invoice_line_id,qty});
    assert.deepEqual([row.supplier_label,row.note_no,row.order_code,row.site_label,row.business_label,row.reason,bill.bill_id,bill.currency,eggs.lot_code],['Synthetic mill',D1.note_no,'PO-000001','Synthetic ONE','Synthetic bakery','Synthetic: '+R1.sheet_no,B1.id,'XTS','E-1']);
    assert.deepEqual(bill.request,{...pair(R1,B1),amount:'2350',currency:'XTS',credit_lines:[part(flour,'1'),part(sugar,'5.5'),part(eggs,'4')]},'the request of the command, but for the paper');
    const said=async(...lines)=>{const c=await credit(R1,B1,lines);return c&&[c.amount,c.why_not,c.lines.length];};
    assert.deepEqual([await said(part(sugar,'2.5')),await said(part(sugar,'2.5'),part(flour,'1')),await said(part(sugar,'5.6')),await said(part(sugar,'1'),{...part(sugar,'1'),original_invoice_line_id:flour.original_invoice_line_id}),await said(part(sugar,'0.000000001')),
        await said({...part(sugar,'1'),return_line_id:randomUUID()})],
      [['250',null,1],['1250',null,2],['560','supplier_credit_over_returned',1],['100','supplier_credit_line_unknown',1],['0.0000001',null,1],null]);
    const whole=await credit(R1,B1);assert.deepEqual([whole.sheet_no,whole.amount,whole.request],[R1.sheet_no,'2350',bill.request],'nothing said: all of it');
    for(const input of [{supplier_return_id:R1.id},{original_supplier_document_id:B1.id},{credit_lines:[part(sugar,'1')]},{...pair(R1,B1),credit_lines:[]},{...pair(R1,B1),credit_lines:[part(sugar,'0')]},{bill_id:B1.id}])
      assert.equal((await call('payer','supplier_credits',{entity_id:entity,...input},leaf)).status,400,JSON.stringify(input));

    // ======================================================================== the paper, and what is refused before anybody is asked
    const known=await credit(R1,B1,[part(flour,'1'),part(sugar,'2.5')]),P1=await paper('CN-1','1250'),q1={...known.request,...P1};
    const listed=async()=>(await page()).papers.map(p=>[p.credit_number,p.amount,p.why_not,p.similar.map(s=>s.credit_number)]);
    const [first]=(await page()).papers;assert.deepEqual([first.paper_id,first.supplier_label,first.currency,first.actual_at,await listed()],[P1.evidence_id,'Synthetic mill','XTS',P1.actual_at,[['CN-1','1250',null,[]]]]);
    const less=await paper('CN-LESS','1249');
    await quiet(async()=>{
      for(const bad of [{amount:undefined},{credit_lines:[]},{supplier_credit_number:''},{evidence_id:'x'},{actual_at:'2026-01-01'},{tax_amount:'1'},{basis_kind:'NONINVOICE'},{other_credit_notes:['x']},{original_supplier_document_id:undefined}])assert.equal((await ask({...q1,...bad})).status,400,JSON.stringify(bad));
      await refused(ask({...q1,...less,amount:'1249'}),409,'SUPPLIER_CREDIT_AMOUNT_HELD');await refused(ask({...q1,...less}),422,'supplier_credit_evidence_mismatch');
      await refused(ask({...q1,credit_lines:[part(flour,'2')]}),422,'supplier_credit_over_returned');await refused(ask({...q1,original_supplier_document_id:B2.id}),422,'supplier_credit_line_not_billed');
      await refused(ask({...q1,evidence_id:randomUUID()}),422,'supplier_credit_evidence_unknown');
      for(const who of ['maker','head','clerk','filer','leafy','rev1','nobody','outsider'])assert.equal((await ask(q1,who)).status,403,who);
      assert.equal((await ask(q1,'payer',leaf)).status,403,'the approval stands at the root');await refused(book(q1),409,'APPROVAL_INVALID');
    });

    // ======================================================================== another person agrees, and reads it all by name
    const a1=await asked(q1),w1=await waiting(a1);
    assert.deepEqual([w1.state,w1.mine,w1.can_finish,w1.vote_not_counted,w1.why_not,w1.credit_number,w1.amount,w1.bill_takes,w1.supplier_owes,w1.bill_number,w1.sheet_no,w1.supplier_label,w1.request.credit_lines],
      ['SUBMITTED',true,false,false,null,'CN-1','1250','1250','0',B1.no,R1.sheet_no,'Synthetic mill',q1.credit_lines]);
    const subject=await read('rev1','review_subject',{request_id:a1}),named=k=>subject.names.filter(x=>x.kind===k);
    assert.deepEqual([subject.action_key,subject.amount,subject.currency],['RecognizeSupplierCreditNote','1250','XTS']);
    assert.deepEqual(named('SUPPLIER_RETURN').map(x=>[x.id,x.label,x.note_no,x.order_code,x.supplier_label]),[[R1.id,R1.sheet_no,D1.note_no,'PO-000001','Synthetic mill']]);
    assert.deepEqual(named('SUPPLIER_RETURN_LINE').map(x=>[x.id,x.label,x.returned,x.unit,x.credited_before]).sort(),[[flour.return_line_id,'Synthetic flour','1','bag','0'],[sugar.return_line_id,'Synthetic sugar','5.5','kg','0']].sort());
    assert.deepEqual(named('BILL').map(x=>[x.id,x.label,x.supplier_label,x.amount,x.open,x.currency]),[[B1.id,B1.no,'Synthetic mill','9000','9000','XTS']]);
    assert.deepEqual(named('BILL_LINE').map(x=>[x.label,x.billed,x.unit,x.unit_price]).sort(),[['Synthetic flour','4','bag','1000'],['Synthetic sugar','30','kg','100']]);
    assert.deepEqual(named('DOCUMENT').map(x=>[x.id,x.document_kind,x.paper_no,x.amount,x.currency,x.dated_at]),[[P1.evidence_id,'SUPPLIER_CREDIT_NOTE','CN-1','1250','XTS',P1.actual_at]]);
    for(const [who,took] of [['head',true],['filer',true],['clerk',true],['clerk2',false],['rev1',false]])assert.equal((await read(who,'review_subject',{request_id:a1})).involved,took,who);
    // a vote of who recorded the return, filed the paper or entered the bill does not count, and the page says so
    for(const who of ['head','filer','clerk']){const {request}=await credit(R1,B1,[part(eggs,'1')]),q={...request,...await paper('CN-'+who,'200')},id=await asked(q);await reviewBy(who,id);
      const x=await waiting(id);assert.deepEqual([x.state,x.vote_not_counted,x.can_finish],['APPROVED',true,false],who);await quiet(async()=>refused(book(q),422,'payment_same_person'));}
    await reviewBy('rev1',a1);assert.deepEqual([(await waiting(a1)).can_finish,(await waiting(a1,'payer',A.R)).can_finish,(await waiting(a1,'maker',A.R)).can_finish],[true,true,false]);
    await A.grant('rooted','ReviewAction');await A.grant('leafy','ReviewAction');assert.deepEqual([(await waiting(a1,'rooted',A.R)).can_finish,(await waiting(a1,'leafy')).can_finish],[false,false],'the right at both places');
    // the read is over inside a longer transaction: it holds none of the locks of the plan
    await H.as('payer',async tx=>{const [{r}]=await tx`SELECT api.ui_supplier_credits(${S('payer')},${A.T}::uuid,${leaf}::uuid,${entity}::uuid,NULL::uuid,NULL::uuid,NULL::uuid,NULL::jsonb) r`;assert.equal(r.requests.length,4);
      const [{n}]=await admin`SELECT count(*)::int n FROM pg_locks l WHERE l.locktype='advisory' AND l.mode='ExclusiveLock' AND l.pid=ANY(SELECT a.pid FROM pg_stat_activity a WHERE a.state='idle in transaction')`;assert.equal(n,0,'locks kept by a read');});
    await quiet(async()=>{for(const who of ['maker','head','rooted','leafy','nobody','outsider'])assert.equal((await book(q1,who)).status,403,who);await refused(book({...q1,credit_lines:[...q1.credit_lines].reverse()}),409,'APPROVAL_INVALID');});

    // ======================================================================== written down: the bill goes down. That is no payment
    assert.deepEqual(await books(),['0','7150','0','-9800','2650']);
    const k1=key('credit'),c1=await book(q1,'payer',k1);assert.equal(c1.status,200,JSON.stringify(c1.body));assert.deepEqual([(await book(q1,'payer',k1)).body.status,await books()],['REPLAYED',['0','7150','0','-8550','1400']]);
    const after=await page(),[done1]=after.credited;
    assert.deepEqual([after.requests.length,after.papers.some(p=>p.paper_id===P1.evidence_id),after.credited.length],[3,false,1]);
    assert.deepEqual([done1.supplier_credit_id,done1.credit_number,done1.paper_id,done1.bill_number,done1.sheet_no,done1.amount,done1.bill_took,done1.supplier_owed,done1.still_owed,done1.lines.map(l=>[l.item_label,l.qty,l.unit,l.amount])],
      [c1.body.receipt.result_id,'CN-1',P1.evidence_id,B1.no,R1.sheet_no,'1250','1250','0','0',[['Synthetic flour','1','bag','1000'],['Synthetic sugar','2.5','kg','250']]]);
    assert.deepEqual((await rows())[1],[R1.sheet_no,[[B1.no,'7750','1100','1100','0',null,[['Synthetic sugar','5.5','3','3','kg','300'],['Synthetic eggs','4','4','4','kg','800']]]]]);
    assert.notEqual((await paidStep()).state,'DONE','a credit note is no payment');
    const told=async()=>(await report()).map(r=>[r.kind,r.credit_number,r.supplier_credit_id!==null,r.tender_id!==null,String(Number(r.amount))]).sort((a,b)=>a.join()<b.join()?-1:1);
    assert.deepEqual(await told(),[['CREDIT_NOTE','CN-1',true,false,'1250']]);
    assert.deepEqual((await read('head','supplier_returns',{business_id:bakery.id})).returned.map(r=>[r.sheet_no,r.supplier_owes,r.credited]),[[R1.sheet_no,'2350','1250'],[R2.sheet_no,'300','0'],[early.sheet_no,'0','0']]);
    // goods the supplier credited do not come back by an opposite; those not credited do
    const outs=async()=>(await read('head','stock_movements',{business_id:bakery.id})).rows.filter(m=>m.source==='SUPPLIER_RETURN'&&m.sheet_no===R1.sheet_no);
    assert.deepEqual((await outs()).map(m=>[m.item_label,m.credited,m.can_reverse]).sort(),[['Synthetic eggs',false,true],['Synthetic flour',true,false],['Synthetic sugar',true,false]]);
    const gone=(await outs()).find(m=>m.item_label==='Synthetic flour');const undo={movement_id:gone.movement_id,reason:'Synthetic: again',evidence_id:gone.evidence_id};
    const wanted=(await done('head','request_stock_reversal',{...undo,valid_until:until()})).request_id;for(const v of ['rev1','rev2'])await reviewBy(v,wanted);
    const {review_id}=(await outs()).find(m=>m.movement_id===gone.movement_id).request;await quiet(async()=>refused(send('head','b04_reverse_stock_movement',{...undo,review_id}),409,'CREDITED_RETURN_REVERSAL_HELD'));

    // ======================================================================== a number that was there before, or nearly
    await paper('CN-1','300');await paper('cn 1','300');
    assert.deepEqual((await listed()).filter(p=>p[3].length),[['cn 1','300',null,['CN-1']],['CN-1','300','supplier_credit_duplicate',['CN-1']]]);

    // ======================================================================== most of the bill is paid; the credit note is more than the rest
    const bank=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;       // its producer (147) is tested in app-supplier-payment
      await tx`INSERT INTO pay.bank_account (id,tenant_id,entity_id,account_alias,currency,masked_reference,state,ledger_account_id) VALUES (${bank},${A.T},${entity},'synthetic-bank','XTS','****0001','ACTIVE',${account['1000']})`;});
    const advice={bank_account_id:bank,external_ref:'TXN-1',amount:'7500',currency:'XTS',actual_at:step()},opened=await done('filer','open_bank_advice',{...advice,expires_at:until()},leaf);
    const pay={...advice,party_id:mill,evidence_id:(await done('filer','register_bank_advice',{...advice,intent_id:opened.intent_id,captured_at:now(-1)},leaf)).artifact_id,allocations:[{open_item_id:B1.item,amount:'7500'}]};
    await reviewBy('rev1',(await done('payer','request_supplier_payment_approval',{...pay,valid_until:until()},A.R)).approval_request_id);await done('payer','b04_record_manual_bank_tender',pay,leaf);
    assert.equal((await paidStep()).state,'DONE');
    const three=[part(sugar,'3')],lone=await credit(R1,B1,three);
    assert.deepEqual([lone.open,lone.amount,lone.bill_takes,lone.supplier_owes,lone.why_not],['250','300','250','50','ACCOUNT_ROLE_UNASSIGNED'],'nowhere to write what the supplier owes');
    const similar={...lone.request,...await paper('CN 1.','300')};await quiet(async()=>refused(ask({...similar}),409,'SUPPLIER_CREDIT_NUMBER_SIMILAR_HELD'));
    const other={...similar,other_credit_notes:[(await page()).papers.find(p=>p.credit_number==='CN 1.').similar[0].supplier_credit_id]};await quiet(async()=>refused(ask(other),409,'ACCOUNT_ROLE_UNASSIGNED'));
    await done('owner','set_account_role',{entity_id:entity,role_key:'SUPPLIER_ADVANCE',account_id:account['1500'],expected_revision:0,effective_from:now(-500)},leaf);
    assert.deepEqual([(await credit(R1,B1,three)).why_not,(await rows())[1][1][0].slice(1,6)],[null,['250','1100','250','850',null]]);
    const a2=await asked(other),names2=(await read('rev2','review_subject',{request_id:a2})).names,like=names2.find(x=>x.kind==='CREDIT_NOTE');assert.deepEqual([like.id,like.label,like.amount,like.supplier_label],[c1.body.receipt.result_id,'CN-1','1250','Synthetic mill'],'the other one is named to the approver');
    assert.deepEqual([names2.filter(x=>x.kind==='SUPPLIER_RETURN_LINE').map(x=>[x.returned,x.credited_before]),names2.filter(x=>x.kind==='BILL').map(x=>[x.amount,x.open])],[[['5.5','2.5']],[['9000','250']]],'what is left of the goods and of the bill');
    assert.deepEqual([(await waiting(a2)).bill_takes,(await waiting(a2)).supplier_owes],['250','50']);
    // clerk2 agrees to it, and later enters a bill of this supplier
    await reviewBy('clerk2',a2);const c2=await book(other);assert.equal(c2.status,200,JSON.stringify(c2.body));
    assert.deepEqual(await books(),['-7500','7150','50','-800','1100']);const [done2]=(await page()).credited;assert.deepEqual([done2.credit_number,done2.bill_took,done2.supplier_owed,done2.still_owed],['CN 1.','250','50','50']);
    const c3=await credited(R1,B1,'CN-3',[part(eggs,'4')]);assert.deepEqual((await page()).credited.map(c=>[c.credit_number,c.bill_took,c.supplier_owed]),[['CN-3','0','800'],['CN 1.','250','50'],['CN-1','1250','0']]);
    assert.deepEqual((await rows()).map(r=>r[0]),[R2.sheet_no],'all of the other return is credited');

    // ======================================================================== what the supplier owes pays a later bill
    const D3=await delivered([['sugar',4,100]]),B3=await billed(D3),D4=await delivered([['sugar',1,100]]),B4=await billed(D4,null,'clerk2');
    const seen=(await deskOf()).advances;
    assert.deepEqual(seen.map(a=>[a.tender_id,a.supplier_credit_id,a.credit_number,a.bank_reference,a.in_cash]),[[null,c2.body.receipt.result_id,'CN 1.',null,false],[null,c3,'CN-3',null,false]]);
    assert.deepEqual((await read('maker','business_home',{business_id:bakery.id},A.R)).figures.owed,[{currency:'XTS',owed:'1300',bills:3,paid_ahead:'850'}]);
    const use=(supplier_credit_id,b,amount)=>({open_item_id:b.item,supplier_credit_id,amount,currency:'XTS'}),wish=(q,who='payer')=>send(who,'request_advance_use_approval',{...q,valid_until:until()},A.R);
    await quiet(async()=>{for(const bad of [{...use(c3,B3,'400'),tender_id:randomUUID()},{open_item_id:B3.item,amount:'400',currency:'XTS'}]){assert.equal((await wish(bad)).status,400);assert.equal((await send('payer','b04_allocate_open_item',bad,leaf)).status,400);}});
    const u3=use(c3,B3,'400'),r3=await wish(u3);assert.equal(r3.status,200,JSON.stringify(r3.body));const id3=r3.body.receipt.approval_request_id;
    assert.deepEqual((await read('rev2','review_subject',{request_id:id3})).names.filter(x=>x.kind==='CREDIT_NOTE').map(x=>[x.id,x.label]),[[c3,'CN-3']]);
    for(const [who,took] of [['filer',true],['clerk',true],['clerk2',false]])assert.equal((await read(who,'review_subject',{request_id:id3})).involved,took,who);
    await reviewBy('rev2',id3);const open=(await deskOf()).requests.find(r=>r.request_id===id3);assert.equal(open.can_finish,true);await done('payer','b04_allocate_open_item',u3,leaf);
    assert.deepEqual([(await page()).credited.map(c=>[c.credit_number,c.still_owed]),await books()],[[['CN-3','400'],['CN 1.','50'],['CN-1','0']],['-7500','7650','450','-900','300']]);
    assert.deepEqual(await told(),[['ADVANCE','CN 1.',true,false,'50'],['ADVANCE','CN-3',true,false,'800'],['ADVANCE_USED','CN-3',true,false,'400'],['CREDIT_NOTE','CN 1.',true,false,'250'],['CREDIT_NOTE','CN-1',true,false,'1250'],['PAYMENT',null,false,true,'7500']]);
    // who agreed to the credit note entered the later bill: that pair is no choice, and the command says the same
    const never=(await deskOf()).advances;assert.deepEqual(never.map(a=>[a.credit_number,a.not_for.includes(B4.item)]),[['CN 1.',true],['CN-3',false]]);
    const u4=use(c2.body.receipt.result_id,B4,'50'),r4=await wish(u4);
    assert.equal(r4.status,200,JSON.stringify(r4.body));const id4=r4.body.receipt.approval_request_id;await reviewBy('rev2',id4);const blocked=(await deskOf()).requests.find(r=>r.request_id===id4);assert.deepEqual([blocked.payment_not_for_bill,blocked.vote_not_counted,blocked.can_finish],[true,false,false]);
    await quiet(async()=>refused(send('payer','b04_allocate_open_item',u4,leaf),422,'payment_same_person'));

    // ======================================================================== a return that was itself taken back waits for nothing; and what went back before the bill never takes the place of what is credited
    const D8=await delivered([['sugar',5,100]]),B8=await billed(D8),R8=await sentBack(D8,[[0,'2']]);assert.deepEqual((await rows()).map(r=>r[0]),[R2.sheet_no,R8.sheet_no]);
    const out8=(await read('head','stock_movements',{business_id:bakery.id})).rows.find(m=>m.source==='SUPPLIER_RETURN'&&m.sheet_no===R8.sheet_no),undo8={movement_id:out8.movement_id,reason:'Synthetic: written wrong',evidence_id:out8.evidence_id};
    const id8=(await done('head','request_stock_reversal',{...undo8,valid_until:until()})).request_id;for(const v of ['rev1','rev2'])await reviewBy(v,id8);
    await done('head','b04_reverse_stock_movement',{...undo8,review_id:(await read('head','stock_movements',{business_id:bakery.id})).rows.find(m=>m.movement_id===out8.movement_id).request.review_id});
    assert.deepEqual([(await rows()).map(r=>r[0]),await credit(R8,B8)],[[R2.sheet_no],null]);
    await credited(R2,B2,'CN-R2',[{...(await credit(R2,B2)).request.credit_lines[0],qty:'1000'}]);assert.deepEqual((await rows()).map(r=>[r[0],r[1][0][2]]),[[R2.sheet_no,'200']]);await credited(R2,B2,'CN-R2-b');assert.deepEqual(await rows(),[]);

    // ======================================================================== goods of one delivery on two bills
    const D5=await delivered([['sugar',10,100]]),B5=await billed(D5,['4']),B6=await billed(D5),R5=await sentBack(D5,[[0,'8']]);
    const both=async()=>(await page()).rows.find(r=>r.supplier_return_id===R5.id)?.bills.map(b=>[b.bill_number,b.lines[0].most,b.amount]).sort();
    assert.deepEqual(await both(),[[B5.no,'4','400'],[B6.no,'6','600']].sort());
    await credited(R5,B5,'CN-5');assert.deepEqual(await both(),[[B6.no,'4','400']],'eight went back, and four of them are credited');
    await credited(R5,B6,'CN-6');assert.equal(await both(),undefined);

    // ======================================================================== the last hundred-millionth moves between two lines: the sum fits, the approval was for something else
    const D7=await delivered([['flour',1,1.00000001,bag],['flour',2,1.00000001,bag]]),B7=await billed(D7),R7=await sentBack(D7,[[0,'20',1],[1,'26',1]]),[x,y]=(await credit(R7,B7)).lines;
    const qa=(await credit(R7,B7,[part(x,'12'),part(y,'13')])),qb=(await credit(R7,B7,[part(x,'8'),part(y,'13')]));
    assert.deepEqual([qa.amount,qa.lines.map(l=>l.amount),qb.amount,qb.lines.map(l=>l.amount)],['1.00000001',['0.48','0.52000001'],'0.84000001',['0.32','0.52000001']]);
    const na={...qa.request,...await paper('CN-7','1.00000001')},nb={...qb.request,...await paper('CN-8','0.84000001')},ia=await asked(na),ib=await asked(nb);for(const id of [ia,ib])await reviewBy('rev1',id);
    assert.deepEqual([(await waiting(ib)).can_finish,(await book(na)).status],[true,200]);const moved=await credit(R7,B7);
    assert.deepEqual([moved.amount,moved.lines.map(l=>l.amount)],['0.84000001',['0.32000001','0.52']]);
    assert.deepEqual([(await waiting(ib)).why_not,(await waiting(ib)).can_finish],['CREDIT_CHANGED',false]);await quiet(async()=>refused(book(nb),409,'APPROVAL_INVALID'));

    // ======================================================================== the longest lists; another supplier; who sees it, and where
    const elsewhere=await fixture.entity('Synthetic Other Ltd');await sentBack(D3,[[0,'1']]);
    const [{def}]=await admin`SELECT pg_get_functiondef('api.ui_supplier_credits(text,uuid,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) def`,all=await page();assert.ok(all.rows.length===2&&all.credited.length===8);
    await admin.unsafe(def.replaceAll('l.n<=200','l.n<=1').replace('count(*)>200','count(*)>1').replace('LIMIT 101','LIMIT 3').replace('c.n<=100','c.n<=2').replace('count(*)>100','count(*)>2'));
    try{const x=await page();assert.deepEqual([x.rows,x.more_rows,x.credited,x.more_credited],[all.rows.slice(0,1),true,all.credited.slice(0,2),true]);const e=await page({entity_id:elsewhere},'payer',A.R);assert.deepEqual([e.rows,e.more_rows,e.credited,e.more_credited],[[],false,[],false],'another legal entity has none of these');}finally{await admin.unsafe(def);}
    const his=await page({supplier_id:trader}),hers=await page({supplier_id:mill});assert.deepEqual([his.rows,his.papers,his.credited,hers.rows.length,hers.credited.length],[[],[],[],2,8]);
    for(const [who,scope,may] of [['maker',A.R,[false,false,false]],['maker',leaf,[false,false,false]],['rooted',A.R,[false,true,false]],['leafy',leaf,[false,false,false]],['payer',A.R,[true,true,true]]])assert.deepEqual([(await page({},who,scope)).rows.length,Object.values((({register,ask,record})=>({register,ask,record}))((await page({},who,scope)).may))],[2,may],who);
    await closed(['head','clerk','filer','rev1','rooted','nobody','outsider'],'supplier_credits',{entity_id:entity},leaf);await closed(['head','clerk','leafy','nobody','outsider'],'supplier_credits',{entity_id:entity},A.R);
    await closed(['payer','maker'],'supplier_credits',{entity_id:entity},bakery.scope);await closed(['payer','maker'],'supplier_credits',{entity_id:randomUUID()},A.R);
    await closed(['payer','maker'],'supplier_credits',{entity_id:elsewhere},leaf);assert.deepEqual((await page({entity_id:elsewhere},'payer',A.R)).rows,[]);
    assert.equal((await page({...pair(R7,B7)},'payer',A.R)).credit.amount,'0.84000001');assert.equal((await read('payer','supplier_credits',{entity_id:elsewhere,...pair(R7,B7)},A.R)).credit,null,'a return of another legal entity');
    const [{unbalanced}]=await admin`SELECT count(*)::int unbalanced FROM (SELECT journal_id FROM fin.journal_line WHERE tenant_id=${A.T} GROUP BY 1 HAVING sum(debit_base)<>sum(credit_base)) x`;assert.equal(unbalanced,0);
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('payer','supplier_credits',{entity_id:entity},leaf),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'supplier_credits',{entity_id:entity},leaf);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({credited:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
