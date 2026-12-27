// A supplier's credit note that was written wrong is taken back (K-223 ReverseSupplierCreditNote, C10-ENGINE's #546), through the production route, as the restricted application login, in a throwaway synthetic
// database. Checked here:
//   * one read names the credit notes that stand, what each took off its bill and what the supplier owed by it, and says before anybody is asked which cannot be taken back; of a named one the goods and what the
//     bill asks for afterwards;
//   * a reason that a person writes, and another person who agrees and reads the credit note, its bill and its goods by name. Who recorded it, filed its paper or entered the bill does not count;
//   * afterwards nothing counts it any more: the goods wait for a credit note again, the return can be taken back, its number and its paper are free, and what the supplier owed is gone. The account of the
//     supplier keeps both sides and says why;
//   * the right credit note with the same number takes its place, and the approver is told whose;
//   * who may see and do what, at which scope; refusals write nothing; a read keeps no lock; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'},OPS=['request_supplier_credit_back_approval','reverse_supplier_credit_note'];
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['supplier_credits_back']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.supplier_credits_back?.ops??[],live?OPS:[]);
    }
  });
  test('A credit note written wrong is taken back with another person, and the right one takes its place, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-creditback-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_creditback')
        psql(run_pg.migration_sql(Path('migrations')),db='app_creditback')
        subprocess.run(['node','tests/app-supplier-credit-back.test.mjs',str(sock),'app_creditback'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.credit_back,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','buyer','shop','head','clerk','clerk2','filer','payer','boss','rooted','leafy','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('cb',[...members,'outsider'],{socketDir,database});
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
      for(const t of ['pur.purchase_order','pur.receipt_evidence','inv.movement','fin.journal','fin.cost_layer','ops.command_receipt','pol.effect_enforcement','pol.action_request','pur.supplier_return','pur.supplier_credit_note','pur.supplier_credit_reversal','fin.open_item_allocation','ops.evidence_artifact'])
        assert.equal(d[t],undefined,t);};

    // ---- fixtures: one entity with a business of two sites, a second business and a second entity; items, supplier, accounts, open period, method
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-creditback',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-creditback',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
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
    // boss takes credit notes back; rooted and leafy hold that right at one of its two places
    for(const action of ['ReverseSupplierCreditNote'])for(const [who,places] of [['boss',[leaf,A.R]],['rooted',[A.R]],['leafy',[leaf]]])for(const place of places)await grantAt(who,action,place);
    for(const who of ['payer','filer','clerk','clerk2'])await A.grant(who,'ReviewAction');
    await grantAt('nobody','RegisterItem',one.scope);await B.grant('outsider','ReverseSupplierCreditNote');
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
    const books=async()=>Promise.all(['1000','1300','1500','2000','2100'].map(balance)),deskOf=async()=>read('payer','supplier_payment_desk',{entity_id:entity,supplier_id:mill},leaf);
    const report=async(name='supplier_payments')=>(await read('payer',name,{business_id:bakery.id},leaf)).rows,figures=async()=>(await read('maker','business_home',{business_id:bakery.id},A.R)).figures.owed;
    const backs=(input={},who='boss',scope=leaf)=>read(who,'supplier_credits_back',{entity_id:entity,...input},scope);
    const wish=(q,who='boss',scope=A.R)=>send(who,'request_supplier_credit_back_approval',{...q,valid_until:until()},scope),wished=async(q,who)=>{const r=await wish(q,who);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.receipt.approval_request_id;};
    const take=(q,who='boss',k)=>send(who,'reverse_supplier_credit_note',q,leaf,k),open=async(id,who,scope)=>(await backs({},who,scope)).requests.find(r=>r.request_id===id);
    const waits=async()=>(await page()).rows.map(r=>[r.sheet_no,...r.bills.map(b=>[b.bill_number,b.open,b.amount,b.lines.map(l=>[l.item_label,l.most])])]);

    // ======================================================================== nothing yet
    assert.deepEqual(await read('boss','supplier_credits_back',{},leaf),{rows:[]},'a probe reads nothing');
    const empty=await backs();assert.deepEqual([empty.rows,empty.credit,empty.requests,empty.taken_back,empty.more_rows,empty.more_taken_back,empty.may],[[],null,[],[],false,false,{ask:true,take_back:true}]);

    // ======================================================================== the wrong goods were credited: the eggs in place of the sugar
    const D1=await delivered([['flour',4,1000,bag],['sugar',30,100],['eggs',10,200,kg,{lot_code:'E-1'}]]),B1=await billed(D1),R1=await sentBack(D1,[[1,'5.5'],[2,'4']]);
    const lines=(await credit(R1,B1)).lines,[sugar,eggs]=lines.map(l=>qty=>({return_line_id:l.return_line_id,original_invoice_line_id:l.original_invoice_line_id,qty}));
    const wrong=await credited(R1,B1,'CN-1',[eggs('4')]),kept=await credited(R1,B1,'CN-0',[sugar('1')]);
    const [paper1]=await admin`SELECT evidence_id id FROM pur.supplier_credit_note WHERE id=${wrong}`;
    const full=await backs(),row=full.rows.find(r=>r.supplier_credit_id===wrong);
    assert.deepEqual(full.rows.map(r=>[r.credit_number,r.amount,r.bill_took,r.supplier_owed,r.used,r.why_not,r.request]),[['CN-0','100','100','0','0',null,{supplier_credit_note_id:kept}],['CN-1','800','800','0','0',null,{supplier_credit_note_id:wrong}]]);
    assert.deepEqual([row.supplier_label,row.supplier_id,row.currency,row.bill_id,row.bill_number,row.supplier_return_id,row.sheet_no,row.site_id,row.site_label],['Synthetic mill',mill,'XTS',B1.id,B1.no,R1.id,R1.sheet_no,one.id,'Synthetic ONE']);
    const {credit:named}=await backs({supplier_credit_note_id:wrong});
    assert.deepEqual([named.credit_number,named.bill_open_after,named.lines.map(l=>[l.item_label,l.lot_code,l.qty,l.unit,l.amount])],['CN-1','8900',[['Synthetic eggs','E-1','4','kg','800']]],'9000 less the other credit note');
    assert.deepEqual([(await backs({supplier_id:trader})).rows,(await backs({supplier_id:trader,supplier_credit_note_id:wrong})).credit.credit_number],[[],'CN-1']);

    // ======================================================================== what is refused before anybody is asked
    const q1={supplier_credit_note_id:wrong,reason:'Synthetic: the sugar was meant, not the eggs'};
    await quiet(async()=>{
      for(const bad of [{reason:undefined},{reason:''},{supplier_credit_note_id:'x'},{supplier_credit_note_id:undefined},{amount:'800'}]){assert.equal((await wish({...q1,...bad})).status,400,JSON.stringify(bad));assert.equal((await take({...q1,...bad})).status,400,JSON.stringify(bad));}
      assert.equal((await wish({...q1,reason:' Synthetic'})).status,400);await refused(wish({...q1,reason:'x'.repeat(201)}),422,'reverse_supplier_credit_note_request_invalid');
      for(const who of ['maker','payer','filer','clerk','leafy','rev1','nobody','outsider'])assert.equal((await wish(q1,who)).status,403,who);
      assert.equal((await wish(q1,'boss',leaf)).status,403,'the approval stands at the root');assert.equal((await wish({...q1,supplier_credit_note_id:randomUUID()})).status,403);await refused(take(q1),409,'APPROVAL_INVALID');
    });

    // ======================================================================== another person agrees, and reads it all by name
    const a1=await wished(q1),spare=await wished({...q1,reason:'Synthetic: asked twice'}),w1=await open(a1);
    assert.deepEqual([w1.state,w1.mine,w1.can_finish,w1.vote_not_counted,w1.why_not,w1.bill_open_after,w1.credit_number,w1.amount,w1.bill_number,w1.supplier_label,w1.reason,w1.request],['SUBMITTED',true,false,false,null,'8900','CN-1','800',B1.no,'Synthetic mill',q1.reason,q1]);
    const subject=await read('rev1','review_subject',{request_id:a1});
    assert.deepEqual([subject.action_key,subject.amount,subject.currency,subject.document],['ReverseSupplierCreditNote','800','XTS',q1]);
    assert.deepEqual(subject.names.filter(x=>x.kind==='CREDIT_NOTE').map(x=>[x.id,x.label,x.supplier_label,x.bill_number,x.return_sheet_no,x.amount,x.bill_took,x.supplier_owed,x.currency]),[[wrong,'CN-1','Synthetic mill',B1.no,R1.sheet_no,'800','800','0','XTS']]);
    for(const [who,took] of [['payer',true],['filer',true],['clerk',true],['clerk2',false],['rev1',false]])assert.equal((await read(who,'review_subject',{request_id:a1})).involved,took,who);
    // a vote of who recorded it, filed its paper or entered the bill does not count, and the page says so
    for(const who of ['payer','filer','clerk']){const q={...q1,reason:'Synthetic: '+who},id=await wished(q);await reviewBy(who,id);
      const x=await open(id);assert.deepEqual([x.state,x.vote_not_counted,x.can_finish],['APPROVED',true,false],who);await quiet(async()=>refused(take(q),422,'payment_same_person'));}
    await reviewBy('clerk2',a1);assert.deepEqual([(await open(a1)).can_finish,(await open(a1,'boss',A.R)).can_finish,(await open(a1,'maker',A.R)).can_finish],[true,true,false]);
    await A.grant('rooted','ReviewAction');await A.grant('leafy','ReviewAction');assert.deepEqual([(await open(a1,'rooted',A.R)).can_finish,(await open(a1,'leafy')).can_finish],[false,false],'the right at both places');
    // the read is over inside a longer transaction: it holds none of the locks of the plan
    await H.as('boss',async tx=>{const [{r}]=await tx`SELECT api.ui_supplier_credits_back(${S('boss')},${A.T}::uuid,${leaf}::uuid,${entity}::uuid,NULL::uuid,${wrong}::uuid) r`;assert.equal(r.requests.length,5);
      const [{n}]=await admin`SELECT count(*)::int n FROM pg_locks l WHERE l.locktype='advisory' AND l.mode='ExclusiveLock' AND l.pid=ANY(SELECT a.pid FROM pg_stat_activity a WHERE a.state='idle in transaction')`;assert.equal(n,0,'locks kept by a read');});
    await quiet(async()=>{for(const who of ['maker','payer','rooted','leafy','nobody','outsider'])assert.equal((await take(q1,who)).status,403,who);await refused(take({...q1,reason:'Synthetic: another reason'}),409,'APPROVAL_INVALID');});

    // ======================================================================== taken back: nothing counts it any more
    const outs=async()=>(await read('head','stock_movements',{business_id:bakery.id})).rows.filter(m=>m.source==='SUPPLIER_RETURN'&&m.sheet_no===R1.sheet_no).map(m=>[m.item_label,m.credited,m.can_reverse]).sort();
    const sent=async()=>(await read('head','supplier_returns',{business_id:bakery.id})).returned.map(r=>[r.sheet_no,r.supplier_owes,r.credited]);
    assert.deepEqual([await books(),await waits(),await outs(),await sent(),(await figures())[0].owed],[['0','7650','0','-8100','450'],[[R1.sheet_no,[B1.no,'8100','450',[['Synthetic sugar','4.5']]]]],[['Synthetic eggs',true,false],['Synthetic sugar',true,false]],[[R1.sheet_no,'1350','900']],'8100']);
    const k1=key('back'),t1=await take(q1,'boss',k1);assert.equal(t1.status,200,JSON.stringify(t1.body));assert.equal((await take(q1,'boss',k1)).body.status,'REPLAYED');
    assert.deepEqual([await books(),await waits(),await outs(),await sent(),(await figures())[0].owed],[['0','7650','0','-8900','1250'],[[R1.sheet_no,[B1.no,'8900','1250',[['Synthetic sugar','4.5'],['Synthetic eggs','4']]]]],[['Synthetic eggs',false,true],['Synthetic sugar',true,false]],[[R1.sheet_no,'1350','100']],'8900'],'as if the credit note had not been');
    const after=await backs({supplier_credit_note_id:wrong});
    assert.deepEqual([after.rows.map(r=>r.credit_number),after.credit,after.requests,after.taken_back.map(t=>[t.supplier_credit_id,t.credit_number,t.amount,t.reason,t.bill_number,t.sheet_no,t.replaced_by])],[['CN-0'],null,[],[[wrong,'CN-1','800',q1.reason,B1.no,R1.sheet_no,null]]],'the other requests for it lead nowhere');
    assert.ok(Math.abs(Date.parse(after.taken_back[0].taken_back_at)-Date.now())<60000);await quiet(async()=>refused(wish(q1),409,'supplier_credit_already_reversed'));
    const past=(await page()).credited.map(c=>[c.credit_number,c.taken_back?.reason??null,c.still_owed,c.takes_place_of]);assert.deepEqual(past,[['CN-0',null,'0',null],['CN-1',q1.reason,'0',null]]);
    // the account of the supplier keeps both sides, and says why
    const told=async()=>(await report()).map(r=>[r.kind,r.credit_number,String(Number(r.amount)),r.taken_back?.case??null,r.taken_back?.reason??null]).sort((a,b)=>a.join()<b.join()?-1:1);
    assert.deepEqual(await told(),[['CREDIT_NOTE','CN-0','100',null,null],['CREDIT_NOTE','CN-1','800','WRITTEN_WRONG',q1.reason],['REVERSAL','CN-1','800','WRITTEN_WRONG',q1.reason]]);

    // ======================================================================== its paper and its number are free; the right one takes its place, and the approver reads whose
    const papers=async()=>(await page()).papers.map(p=>[p.credit_number,p.amount,p.why_not,p.similar.map(s=>s.credit_number),p.takes_place_of?.supplier_credit_id??null]);
    assert.deepEqual(await papers(),[['CN-1','800',null,[],wrong]]);
    const right=(await credit(R1,B1,[sugar('4.5')])).request,P2=await paper('cn-1',right.amount),q2={...right,...P2};assert.equal(right.amount,'450');
    const [fresh]=(await page()).papers;assert.deepEqual([fresh.paper_id,fresh.takes_place_of.credit_number,fresh.takes_place_of.amount,fresh.takes_place_of.currency,fresh.takes_place_of.reason],[P2.evidence_id,'CN-1','800','XTS',q1.reason]);
    const a2=await asked(q2);assert.equal((await waiting(a2)).takes_place_of.supplier_credit_id,wrong);
    const paperOf=async who=>(await read(who,'review_subject',{request_id:a2})).names.find(x=>x.kind==='DOCUMENT').takes_place_of;
    assert.deepEqual([(await paperOf('rev1')).supplier_credit_id,(await paperOf('rev1')).amount,(await paperOf('rev1')).reason],[wrong,'800',q1.reason]);
    await reviewBy('rev1',a2);const c2=await book(q2);assert.equal(c2.status,200,JSON.stringify(c2.body));const second=c2.body.receipt.result_id;
    assert.deepEqual([await books(),await waits()],[['0','7650','0','-8450','800'],[[R1.sheet_no,[B1.no,'8450','800',[['Synthetic eggs','4']]]]]]);
    assert.deepEqual((await backs()).taken_back[0].replaced_by&&[(await backs()).taken_back[0].replaced_by.supplier_credit_id,(await backs()).taken_back[0].replaced_by.amount],[second,'450']);
    assert.deepEqual((await page()).credited.map(c=>[c.credit_number,c.takes_place_of]),[['cn-1',wrong],['CN-0',null],['CN-1',null]]);assert.equal((await paperOf('rev1')).supplier_credit_id,wrong,'still said after it is written down');
    assert.deepEqual(await papers(),[['CN-1','800','supplier_credit_duplicate',['cn-1'],null]],'the first paper has no place left');
    // written wrong once more: the next one takes the place of the last, not of the first, and the first paper serves for the goods it names
    const q3={supplier_credit_note_id:second,reason:'Synthetic: the eggs after all'};await reviewBy('rev1',await wished(q3));assert.equal((await take(q3)).status,200);
    assert.deepEqual((await papers()).map(p=>[p[0],p[2],p[4]]),[['cn-1',null,second],['CN-1',null,second]]);
    const old=(await page()).papers.find(p=>p.paper_id===paper1.id),q4={...(await credit(R1,B1,[eggs('4')])).request,supplier_credit_number:old.credit_number,actual_at:old.actual_at,evidence_id:old.paper_id};
    await reviewBy('rev1',await asked(q4));assert.equal((await book(q4)).status,200);assert.deepEqual((await backs()).taken_back.map(t=>[t.credit_number,t.replaced_by?.credit_number]),[['cn-1','CN-1'],['CN-1','cn-1']]);
    // and a third time: always the place of the last one
    const fourth=(await backs()).rows[0].supplier_credit_id,q7={supplier_credit_note_id:fourth,reason:'Synthetic: once more'};await reviewBy('rev1',await wished(q7));assert.equal((await take(q7)).status,200);
    assert.deepEqual((await papers()).map(p=>[p[0],p[4]]),[['cn-1',fourth],['CN-1',fourth]]);

    // ======================================================================== most of a bill is paid, so the supplier owes the rest; that is gone too when the credit note is taken back
    await done('owner','set_account_role',{entity_id:entity,role_key:'SUPPLIER_ADVANCE',account_id:account['1500'],expected_revision:0,effective_from:now(-500)},leaf);
    const bank=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;       // its producer (147) is tested in app-supplier-payment
      await tx`INSERT INTO pay.bank_account (id,tenant_id,entity_id,account_alias,currency,masked_reference,state,ledger_account_id) VALUES (${bank},${A.T},${entity},'synthetic-bank','XTS','****0001','ACTIVE',${account['1000']})`;});
    const D5=await delivered([['sugar',10,100]]),B5=await billed(D5);await new Promise(resolve=>setTimeout(resolve,1200));     // paid after the bill
    const advice={bank_account_id:bank,external_ref:'TXN-1',amount:'900',currency:'XTS',actual_at:step()},opened=await done('filer','open_bank_advice',{...advice,expires_at:until()},leaf);
    const pay={...advice,party_id:mill,evidence_id:(await done('filer','register_bank_advice',{...advice,intent_id:opened.intent_id,captured_at:now(-1)},leaf)).artifact_id,allocations:[{open_item_id:B5.item,amount:'900'}]};
    await reviewBy('rev1',(await done('payer','request_supplier_payment_approval',{...pay,valid_until:until()},A.R)).approval_request_id);await done('payer','b04_record_manual_bank_tender',pay,leaf);
    const R5=await sentBack(D5,[[0,'7']]),part5=(await credit(R5,B5)).request.credit_lines[0],before=await books(),owedBefore=await figures();
    const five=await credited(R5,B5,'CN-5',[{...part5,qty:'3'}]);const r5=async()=>(await backs()).rows.find(r=>r.supplier_credit_id===five);
    assert.deepEqual([(await r5()).bill_took,(await r5()).supplier_owed,(await deskOf()).advances.map(a=>[a.credit_number,a.amount??a.left??null]).length,(await figures())[0].paid_ahead],['100','200',1,'200']);
    const q5={supplier_credit_note_id:five,reason:'Synthetic: counted wrong'};await reviewBy('rev1',await wished(q5));assert.equal((await take(q5)).status,200);
    assert.deepEqual([await books(),await figures(),(await deskOf()).advances,(await report('supplier_payables')).filter(r=>r.kind==='ADVANCE')],[before,owedBefore,[],[]],'what the supplier owed is gone');
    assert.deepEqual((await page()).credited.find(c=>c.supplier_credit_id===five).still_owed,'0');
    assert.deepEqual((await told()).filter(r=>r[1]==='CN-5'),[['ADVANCE','CN-5','200','WRITTEN_WRONG',q5.reason],['CREDIT_NOTE','CN-5','100','WRITTEN_WRONG',q5.reason],['REVERSAL','CN-5','100','WRITTEN_WRONG',q5.reason]]);

    await paper('CN-55','1');assert.equal((await page()).papers[0].takes_place_of,null,'another number takes no place');

    // ======================================================================== a later bill was paid with it: it stays, and the page says so before anybody is asked, or after
    const six=await credited(R5,B5,'CN-6',[{...part5,qty:'3'}]),q6={supplier_credit_note_id:six,reason:'Synthetic: too late'},a6=await wished(q6);await reviewBy('rev1',a6);assert.equal((await open(a6)).can_finish,true);
    const D6=await delivered([['sugar',1,100]]),B6=await billed(D6),use={open_item_id:B6.item,supplier_credit_id:six,amount:'60',currency:'XTS'};
    await reviewBy('rev2',(await done('payer','request_advance_use_approval',{...use,valid_until:until()},A.R)).approval_request_id);await done('payer','b04_allocate_open_item',use,leaf);
    const late=await open(a6),r6=(await backs({supplier_credit_note_id:six}));
    assert.deepEqual([late.why_not,late.can_finish,r6.credit.used,r6.credit.why_not,r6.credit.request,r6.credit.bill_open_after],['SUPPLIER_CREDIT_USED_HELD',false,'60','SUPPLIER_CREDIT_USED_HELD',null,null]);
    await quiet(async()=>{await refused(take(q6),409,'SUPPLIER_CREDIT_USED_HELD');await refused(wish({...q6,reason:'Synthetic: again'}),409,'SUPPLIER_CREDIT_USED_HELD');});

    // ======================================================================== the longest lists; another supplier; who sees it, and where
    const elsewhere=await fixture.entity('Synthetic Other Ltd');
    const [{def}]=await admin`SELECT pg_get_functiondef('api.ui_supplier_credits_back(text,uuid,uuid,uuid,uuid,uuid)'::regprocedure) def`,all=await backs();assert.ok(all.rows.length===2&&all.taken_back.length===4);
    assert.deepEqual([all.rows.map(r=>r.credit_number),all.taken_back.map(t=>t.credit_number)],[['CN-6','CN-0'],['CN-5','CN-1','cn-1','CN-1']],'the newest first');
    await admin.unsafe(def.replace('THEN 200 ELSE 100 END','THEN 1 ELSE 1 END').replace('t.n<=200','t.n<=1').replace('t.n<=100','t.n<=1').replace('count(*)>200','count(*)>1').replace('count(*)>100','count(*)>1'));
    try{const x=await backs();assert.deepEqual([x.rows,x.more_rows,x.taken_back,x.more_taken_back,x.requests.length],[all.rows.slice(0,1),true,all.taken_back.slice(0,1),true,1]);
      const far=await backs({supplier_credit_note_id:kept});assert.deepEqual([far.credit.credit_number,far.rows.length],['CN-0',1],'the one that is named comes from beyond the list');}finally{await admin.unsafe(def);}
    const his=await backs({supplier_id:trader}),hers=await backs({supplier_id:mill});assert.deepEqual([his.rows,his.taken_back,his.requests,hers.rows.length,hers.taken_back.length],[[],[],[],2,4]);
    for(const [who,scope,may] of [['maker',A.R,[false,false]],['maker',leaf,[false,false]],['rooted',A.R,[true,false]],['leafy',leaf,[false,false]],['boss',A.R,[true,true]]]){const x=await backs({},who,scope);assert.deepEqual([x.rows.length,x.may],[2,{ask:may[0],take_back:may[1]}],who);}
    await closed(['payer','head','clerk','rev1','rooted','nobody','outsider'],'supplier_credits_back',{entity_id:entity},leaf);await closed(['payer','leafy','nobody','outsider'],'supplier_credits_back',{entity_id:entity},A.R);
    await closed(['boss','maker'],'supplier_credits_back',{entity_id:entity},bakery.scope);await closed(['boss','maker'],'supplier_credits_back',{entity_id:randomUUID()},A.R);await closed(['boss','maker'],'supplier_credits_back',{entity_id:elsewhere},leaf);
    const bare=await backs({entity_id:elsewhere},'boss',A.R);assert.deepEqual([bare.rows,bare.taken_back,bare.requests,bare.more_rows],[[],[],[],false]);
    await closed(['boss'],'supplier_credits_back',{entity_id:elsewhere,supplier_credit_note_id:six},A.R);await closed(['boss'],'supplier_credits_back',{entity_id:entity,supplier_credit_note_id:randomUUID()},leaf);
    const [{unbalanced}]=await admin`SELECT count(*)::int unbalanced FROM (SELECT journal_id FROM fin.journal_line WHERE tenant_id=${A.T} GROUP BY 1 HAVING sum(debit_base)<>sum(credit_base)) x`;assert.equal(unbalanced,0);
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('boss','supplier_credits_back',{entity_id:entity},leaf),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'supplier_credits_back',{entity_id:entity},leaf);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({credit_back:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
