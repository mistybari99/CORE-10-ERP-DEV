// K-138 (goods bought at the market without an order), with K-156 and K-158. From a purchase slip to the supplier's bill through the production route, as
// the restricted application login, in a throwaway synthetic database. Checked here:
//   * a slip is opened and registered at the site with the same three facts; the root sees what it says was paid, the site does not;
//   * nothing is bought before another person agreed to exactly this purchase; the reviewer reads what was bought, from whom and for how much;
//   * the purchase can be finished from the open request alone, once; it is an order and a receipt, and the bill clerk finds it;
//   * who may see and do what, at which scope; refusals write nothing; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {salesFixtures} from './b05-sales-fixtures.mjs';
import {validBoughtLines} from '../src/ops-purchasing.ts';
import {isUuid} from '../src/contract.ts';

const OPS=['open_purchase_slip','register_purchase_slip','request_direct_purchase_approval','b04_record_direct_purchase'];
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['direct_purchases']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.b04_purchase?.ops??[],live?OPS:[]);
    }
  });
  test('The lines of a purchase are whole, exact and nothing else',()=>{
    const id=randomUUID(),line={line_key:'1',item_id:id,uom_id:id,qty:'1.5',unit_price:'10.25',location_id:id},{location_id:_,...without}=line;
    assert.ok(validBoughtLines([line,{...line,line_key:'2'}],isUuid));
    // goods kept by lot name their lot, as a receipt does, and nothing half
    assert.ok(validBoughtLines([{...line,lot_code:'M-1'},{...line,line_key:'2',lot_code:'M-1',expiry_date:'2027-01-31'},{...line,line_key:'3'}],isUuid));
    for(const bad of [[],null,{},[null],Array(1001).fill(line),[line,line],[without],[{...line,location_id:'x'}],[{...line,location_id:null}],[{...line,note:'x'}],[{...line,qty:'0'}],[{...line,qty:1}],
      [{...line,unit_price:'0'}],[{...line,unit_price:'-1'}],[{...line,item_id:'x'}],[{...line,line_key:'a b'}],
      ...[{expiry_date:'2027-01-31'},{lot_code:''},{lot_code:'two words'},{lot_code:null},{lot_code:7},{lot_code:'L',expiry_date:'2027-02-29'},{lot_code:'L',expiry_date:'soon'},{lot_code:'L',expiry_date:null}].map(x=>[{...line,...x}])])assert.equal(validBoughtLines(bad,isUuid),false,JSON.stringify(bad)?.slice(0,90));
  });
  test('Goods are bought at the market, agreed to by another person, received and billed, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-direct-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_direct')
        psql(run_pg.migration_sql(Path('migrations')),db='app_direct')
        subprocess.run(['node','tests/app-direct-purchase.test.mjs',str(sock),'app_direct'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.direct,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','market','shop','shop2','clerk','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('dp',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,S,P}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);      // no approval setting is made: a purchase goes by the default route (132), one other person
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
      for(const t of ['pur.purchase_order','pur.receipt_evidence','ops.evidence_artifact','inv.movement','fin.journal','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
        assert.equal(d[t],undefined,t);};

    // ---- one entity, a business with two shops; an item, two sellers, accounts, an open period, the method
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID(),business=randomUUID(),businessScope=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-direct',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-direct',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-direct')`;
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
    await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'150') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
    await grantAt('owner','SetBusinessItemProfile',businessScope);
    await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:business,item_id:flour,expected_revision:0,
      effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
      accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg})},${key('p')})`);
    const party=async party_name=>(await done('owner','register_party',{party_name,role_key:'supplier'})).party_id;
    const mill=await party('Synthetic mill'),trader=await party('Synthetic trader');
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1300','ASSET'],['2000','LIABILITY'],['2100','LIABILITY']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${randomUUID()},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    await grantAt('owner','SetAccountRole',leaf);
    for(const [role_key,code] of [['INVENTORY','1300'],['GOODS_RECEIVED_NOT_INVOICED','2100'],['SUPPLIER_PAYABLE','2000']])
      await done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    for(const action of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence'])for(const [who,s] of [['market',one],['shop',one],['shop2',two]])await grantAt(who,action,s.scope);
    await A.grant('rev1','ReviewAction');await A.grant('market','RecordDirectPurchase');await B.grant('outsider','RecordDirectPurchase');await grantAt('clerk','MatchSupplierInvoice',leaf);
    await grantAt('nobody','RegisterItem',one.scope);
    await wait(1200);     // the item profile is in force
    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const page=(who='market',scope=A.R)=>read(who,'direct_purchases',{},scope);

    // ======================================================================== the slip
    const empty=await page('shop',one.scope);
    assert.deepEqual([empty.slips,empty.requests,empty.places.map(p=>[p.location_id,p.site_id])],[[],[],[[one.place,one.id]]]);
    // the shop can fill in the slip from this one answer; the root names no supplier, because a slip is written at a site
    const mine=async scope=>(await page('shop',scope)).suppliers.map(x=>[x.supplier_id,x.supplier_label]);
    assert.deepEqual([await mine(one.scope),(await page()).suppliers],[[[mill,'Synthetic mill'],[trader,'Synthetic trader']],[]]);
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE mdm.party_role SET scope_id=${leaf} WHERE party_id=${mill}`;});
    assert.equal((await mine(one.scope)).length,2,'a supplier of this company only');
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE mdm.party_role SET scope_id=${businessScope} WHERE party_id=${mill}`;});
    assert.deepEqual(await mine(one.scope),[[trader,'Synthetic trader']],'a role the order does not accept is not offered');
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE mdm.party_role SET scope_id=${A.R},valid_to=now() WHERE party_id=${mill}`;});
    assert.deepEqual(await mine(one.scope),[[trader,'Synthetic trader']],'an ended role');
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE mdm.party_role SET valid_to=NULL WHERE party_id=${mill}`;});
    const facts={supplier_id:trader,slip_no:'M-17',total:'1025.5'},ik=key('slip');
    const opened=await done('market','open_purchase_slip',{...facts,expires_at:until()},one.scope,ik);
    const document={intent_id:opened.intent_id,...facts,captured_at:now(-200)},dk=key('doc');
    await quiet(async()=>{
      for(const over of [{total:'1025.6'},{slip_no:'M-18'},{supplier_id:mill}])await refused(send('market','register_purchase_slip',{...document,...over},one.scope),422,'evidence_intent_digest_mismatch');
      for(const who of ['shop2','clerk','nobody','outsider'])assert.equal((await send(who,'register_purchase_slip',document,one.scope)).status,403,who);
      for(const bad of [{...facts,total:'-5'},{...facts,slip_no:'two words'},{...facts,supplier_id:'x'},{slip_no:'M-17',total:'5'}])
        assert.equal((await send('market','open_purchase_slip',{...bad,expires_at:until()},one.scope)).status,400);
    });
    const slip=(await done('market','register_purchase_slip',document,one.scope,dk)).artifact_id;
    const again=await send('market','register_purchase_slip',document,one.scope,dk);
    assert.deepEqual([again.body.status,again.body.receipt.artifact_id],['REPLAYED',slip]);
    const row={slip_id:slip,slip_no:'M-17',supplier_id:trader,supplier_label:'Synthetic trader',site_id:one.id,site_label:'Synthetic ONE'},paid={business_id:business,total:'1025.5',currency:'XTS'},shown=async(...a)=>(await page(...a)).slips.map(({registered_at,can_withdraw,...x})=>x);
    assert.deepEqual(await shown(),[{...row,...paid}]);
    assert.deepEqual(await shown('maker'),[{...row,...paid}],'the Owner');
    assert.deepEqual(await shown('maker',businessScope),[{...row,...paid}],'the Owner, one business');
    assert.deepEqual(await shown('shop',one.scope),[row],'a site is not told what was paid');
    assert.deepEqual([await shown('shop2',two.scope),await shown('maker',two.scope)],[[],[]],'only the slips of the own site');
    assert.deepEqual((await page()).places.map(p=>[p.location_code,p.can_receive]),[['STORE-ONE',true],['STORE-TWO',false]],'where he may receive goods is said before others are asked');

    // ======================================================================== the approval
    const line={line_key:'a',item_id:flour,uom_id:kg,qty:'20',unit_price:'50',location_id:one.place};
    const bought={supplier_id:trader,slip_id:slip,bought_at:now(-100),lines:[line,{...line,line_key:'b',qty:'0.5',unit_price:'51'}]};
    const ask=(who,q,k)=>send(who,'request_direct_purchase_approval',{...q,valid_until:until()},A.R,k);
    await quiet(async()=>{
      await refused(send('market','b04_record_direct_purchase',bought),409,'DIRECT_PURCHASE_NEEDS_APPROVAL');
      for(const [over,why] of [[{lines:[line]},'direct_purchase_total_differs_from_note'],[{supplier_id:mill},'direct_purchase_note_names_another_supplier'],[{bought_at:now(600000)},'direct_purchase_date_in_future']])
        await refused(ask('market',{...bought,...over}),422,why);
      for(const who of ['shop','clerk','nobody','outsider']){assert.equal((await ask(who,bought)).status,403,who);assert.equal((await send(who,'b04_record_direct_purchase',bought)).status,403,who);}
      assert.equal((await ask('market',{...bought,lines:[]})).status,400);
    });
    const {approval_request_id:asked}=await done('market','request_direct_purchase_approval',{...bought,valid_until:until()});
    const waiting=async(...a)=>(await page(...a)).requests.map(r=>[r.request_id,r.state,r.mine,r.can_finish,r.slip_no,r.site_label,r.supplier_label,r.total,r.currency]);
    const listed=(mine,state,finish)=>[[asked,state,mine,finish,'M-17','Synthetic ONE','Synthetic trader','1025.5','XTS']];
    assert.deepEqual(await waiting(),listed(true,'SUBMITTED',false));
    assert.deepEqual(await waiting('shop',one.scope),[],'a purchase asked for is all prices');
    // the reviewer reads what was bought, from whom, where it was put and for how much
    const subject=await read('rev1','review_subject',{request_id:asked});
    assert.deepEqual([subject.action_key,subject.amount,subject.currency,subject.document],['RecordDirectPurchase','1025.5','XTS',{supplier_id:trader,evidence_id:slip,bought_at:bought.bought_at,lines:bought.lines}]);
    assert.deepEqual(subject.names.map(n=>[n.kind,n.label]).sort(),[['DOCUMENT',null],['ITEM','Synthetic flour'],['LOCATION','Synthetic ONE / STORE-ONE'],['PARTY','Synthetic trader'],['UNIT','kg']]);
    await quiet(async()=>refused(send('market','b04_record_direct_purchase',bought),409,'DIRECT_PURCHASE_NEEDS_APPROVAL'));
    await reviewBy('rev1',asked);
    assert.deepEqual(await waiting(),listed(true,'APPROVED',true));
    // the Owner reads the request too (K-169), also when he may vote, and still cannot record the purchase himself
    assert.deepEqual(await waiting('maker'),listed(false,'APPROVED',false));await A.grant('maker','ReviewAction');assert.deepEqual(await waiting('maker'),listed(false,'APPROVED',false));

    // ======================================================================== the purchase, from the open request alone
    const {purchase}=(await page()).requests[0];
    await quiet(async()=>{for(const over of [{lines:[{...line,qty:'20.51'}]},{lines:purchase.lines.map(l=>({...l,location_id:two.place}))},{bought_at:now(-90)}])
      assert.notEqual((await send('market','b04_record_direct_purchase',{...purchase,...over})).status,200,JSON.stringify(over).slice(0,60));});
    const pk=key('buy'),made=await done('market','b04_record_direct_purchase',purchase,A.R,pk),same=await send('market','b04_record_direct_purchase',purchase,A.R,pk);
    assert.deepEqual([same.body.status,same.body.receipt.result_id],['REPLAYED',made.result_id]);
    assert.deepEqual([await balance('1300'),await balance('2100')],['1025.5','-1025.5']);
    const left=await page();assert.deepEqual([left.slips,left.requests],[[],[]],'one slip, one purchase');
    await quiet(async()=>{await refused(ask('market',bought),409,'direct_purchase_note_already_used');
      assert.notEqual((await send('market','b04_record_direct_purchase',purchase)).status,200);});
    const [order]=(await read('maker','purchase_orders',{},A.R)).rows;
    assert.deepEqual([order.po_id,order.state,order.direct,order.total,order.supplier_label],[made.result_id,'RECEIVED',true,'1025.5','Synthetic trader']);
    const detail=await read('maker','purchase_orders',{po_id:made.result_id},A.R);
    assert.deepEqual([detail.direct,detail.rows.map(l=>[l.ordered,l.received,l.remaining])],[true,[['20','20','0'],['0.5','0.5','0']]]);
    const goods=(await read('shop','receipts',{business_id:business,site_id:one.id},one.scope)).rows;
    assert.deepEqual(goods.map(g=>[g.note_no,g.supplier_label]),[['M-17','Synthetic trader'],['M-17','Synthetic trader']]);

    // ---- the bill clerk finds it like any order, and its bill stands on the purchase's own approval (145): the goods are billed, the seller is owed
    const open=async()=>(await read('clerk','supplier_invoices',{entity_id:entity},leaf)).orders.map(o=>[o.po_id,o.supplier_label]);
    assert.deepEqual(await open(),[[made.result_id,'Synthetic trader']]);
    const d=await read('clerk','supplier_invoices',{entity_id:entity,po_id:made.result_id},leaf);
    const billed=await done('clerk','b04_match_supplier_invoice',{po_id:made.result_id,supplier_id:trader,invoice_number:'INV-17',invoice_date:now().slice(0,10),currency:'XTS',receipt_ids:[...new Set(d.receipt_lines.map(r=>r.receipt_id))],
      invoice_lines:d.rows.map(l=>({po_line_id:l.po_line_id,qty:l.ordered,unit_price:l.unit_price,tax_amount:'0',
        receipt_allocations:d.receipt_lines.filter(r=>r.po_line_id===l.po_line_id).map(r=>({receipt_line_id:r.receipt_line_id,quantity:r.left,uom_id:r.base_uom_id}))}))},leaf);
    assert.deepEqual([await balance('1300'),await balance('2100'),await balance('2000')],['1025.5','0','-1025.5']);
    assert.ok(billed.result_id);assert.deepEqual(await open(),[],'nothing of it is left to bill');

    // ---- the seller's number a second time: the slip can be registered, the purchase is refused while the first one stands
    const copy={supplier_id:trader,slip_no:'M-17',total:'1000'},{intent_id}=await done('market','open_purchase_slip',{...copy,expires_at:until()},one.scope);
    const slip2=(await done('market','register_purchase_slip',{intent_id,...copy,captured_at:now(-100)},one.scope)).artifact_id;
    await refused(ask('market',{...bought,slip_id:slip2,lines:[line]}),409,'direct_purchase_note_no_already_recorded');

    // ======================================================================== C-320: it was typed wrongly, so it is taken out with a reason
    const wrong={slip_id:slip2,reason:'Synthetic: the number belongs to another slip'},out=(who,q=wrong,scope=one.scope,k)=>send(who,'withdraw_purchase_slip',q,scope,k);
    const taken=async(...a)=>(await page(...a)).withdrawn.map(({registered_at,withdrawn_at,...x})=>{assert.ok(new Date(withdrawn_at)>=new Date(registered_at));return x;});
    const may=async(...a)=>(await page(...a)).slips.map(x=>[x.slip_id,x.can_withdraw]);
    await grantAt('clerk','WithdrawPurchaseSlip',one.scope);
    assert.deepEqual([await may('clerk',one.scope),await may('shop',one.scope),await may(),await may('maker')],[[[slip2,true]],[[slip2,false]],[[slip2,false]],[[slip2,false]]],'the right at the site of the slip');
    assert.deepEqual(await shown('clerk',one.scope),[{...row,slip_id:slip2}],'whoever only withdraws is not told what was paid');
    await quiet(async()=>{
      for(const who of ['market','shop','shop2','maker','nobody','outsider'])assert.equal((await out(who)).status,403,who);
      assert.equal((await out('clerk',{...wrong,slip_id:randomUUID()})).status,403,'an unknown slip says no more than a missing right');
      await refused(out('clerk',{...wrong,slip_id:slip}),422,'purchase_slip_made_a_purchase');
      for(const bad of [{slip_id:slip2},{...wrong,reason:''},{...wrong,reason:5},{...wrong,slip_id:'x'},{...wrong,more:1}])assert.equal((await out('clerk',bad)).status,400,JSON.stringify(bad));
    });
    // an approval that was asked for, or already given, for the wrong slip leaves the list with it and buys nothing
    const other={supplier_id:mill,slip_no:'M-99',total:'1000'},oi=(await done('market','open_purchase_slip',{...other,expires_at:until()},one.scope)).intent_id;
    const slip3=(await done('market','register_purchase_slip',{intent_id:oi,...other,captured_at:now(-100)},one.scope)).artifact_id;
    const buy3={supplier_id:mill,slip_id:slip3,bought_at:now(-100),lines:[line]},{approval_request_id:asked3}=await done('market','request_direct_purchase_approval',{...buy3,valid_until:until()});
    await reviewBy('rev1',asked3);assert.deepEqual((await page()).requests.map(r=>[r.request_id,r.can_finish]),[[asked3,true]]);
    const wk=key('out');await done('clerk','withdraw_purchase_slip',{...wrong,slip_id:slip3},one.scope,wk);
    assert.equal((await out('clerk',{...wrong,slip_id:slip3},one.scope,wk)).body.status,'REPLAYED');
    await quiet(async()=>{await refused(out('clerk',{...wrong,slip_id:slip3}),409,'purchase_slip_already_withdrawn');await refused(send('market','b04_record_direct_purchase',buy3),422,'direct_purchase_note_withdrawn');});
    const after=await page();assert.deepEqual([after.slips.map(x=>x.slip_id),after.requests],[[slip2],[]]);
    const gone={slip_id:slip3,slip_no:'M-99',supplier_label:'Synthetic mill',site_id:one.id,site_label:'Synthetic ONE',reason:wrong.reason};
    assert.deepEqual([await taken(),await taken('maker'),await taken('clerk',one.scope),await taken('shop',one.scope),await taken('shop2',two.scope)],
      [[{...gone,total:'1000',currency:'XTS'}],[{...gone,total:'1000',currency:'XTS'}],[gone],[gone],[]]);
    // a right at the root is not a right at the shop, so it opens nothing
    await A.grant('nobody','WithdrawPurchaseSlip');await closed(['nobody'],'direct_purchases',{},A.R);assert.equal((await out('nobody',wrong,A.R)).status,403);
    // whoever has both rights is told so in the whole list too
    await grantAt('market','WithdrawPurchaseSlip',one.scope);assert.deepEqual([await may(),await may('maker')],[[[slip2,true]],[[slip2,false]]]);
    // the newest withdrawal first; the right number is free again
    const twin={...copy,total:'999'},ti=(await done('market','open_purchase_slip',{...twin,expires_at:until()},one.scope)).intent_id;
    const slip4=(await done('market','register_purchase_slip',{intent_id:ti,...twin,captured_at:now(-100)},one.scope)).artifact_id;
    await done('market','withdraw_purchase_slip',{...wrong,slip_id:slip4,reason:'Synthetic: typed twice'},A.R);
    assert.deepEqual((await taken()).map(x=>[x.slip_id,x.reason]),[[slip4,'Synthetic: typed twice'],[slip3,wrong.reason]]);
    const later=at=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pur.direct_note_withdrawal SET created_at=${at} WHERE evidence_id=${slip3}`;});
    const [{was}]=await admin`SELECT created_at was FROM pur.direct_note_withdrawal WHERE evidence_id=${slip3}`;
    await later(now(60000));assert.deepEqual((await taken()).map(x=>x.slip_id),[slip3,slip4],'by when it was withdrawn, not by when it was typed');await later(was);

    // ======================================================================== milk is kept by lot: the page is told so, and the lot is part of what is agreed to
    const milk=(await done('owner','register_item',{item_name:'Synthetic milk',item_kind:'GOODS',base_uom_id:kg})).item_id;
    const keep=(expected_revision,tracking_mode,expiry_required)=>done('owner','set_item_settings',{business_id:business,item_id:milk,expected_revision,effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,
      can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode,expiry_required,stock_cost_per_site:true,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg},businessScope);
    await keep(0,'BULK',false);assert.deepEqual((await page()).lot_goods,[]);await wait(400);await keep(1,'LOT',true);await wait(600);
    await salesFixtures({...H,seedEvidence:makeFixtures(admin,P.maker).seedEvidence},'app-direct').timezone(A,'owner',{id:business,scope:businessScope,E:entity});
    const kept=[{business_id:business,item_id:milk,expiry_required:true}],day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
    // FIXTURE: another business keeps the same milk by lot and has no slip waiting: its goods are not in the list
    await admin.begin(async tx=>{const b=randomUUID();await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO org.business SELECT (jsonb_populate_record(x,jsonb_build_object('id',${b}::text,'name','Synthetic other business','setup_key','synthetic-other'))).* FROM org.business x WHERE x.id=${business}`;
      const r=await tx`INSERT INTO mdm.business_item_profile SELECT (jsonb_populate_record(x,jsonb_build_object('id',gen_random_uuid(),'command_receipt_id',gen_random_uuid(),'business_id',${b}::text))).* FROM mdm.business_item_profile x WHERE x.business_id=${business} AND x.item_id=${milk} RETURNING 1`;
      assert.equal(r.length,2);assert.equal((await tx`SELECT tracking_mode m FROM api._stock_tracking(${A.T}::uuid,${b}::uuid,${milk}::uuid)`)[0].m,'LOT');});
    assert.deepEqual([(await page()).lot_goods,(await page('maker')).lot_goods,(await page('maker',businessScope)).lot_goods],[kept,kept,kept]);
    assert.deepEqual([(await page('shop',one.scope)).lot_goods,(await page('shop',one.scope)).slips.map(x=>[x.business_id,x.total])],[[],[[undefined,undefined]]],'a site asks for no purchase');
    const newSlip=async(slip_no,total)=>{const f={supplier_id:trader,slip_no,total},{intent_id}=await done('market','open_purchase_slip',{...f,expires_at:until()},one.scope);
      return (await done('market','register_purchase_slip',{intent_id,...f,captured_at:now(-100)},one.scope)).artifact_id;};
    const churn={line_key:'m1',item_id:milk,uom_id:kg,qty:'10',unit_price:'8',location_id:one.place},lotted={supplier_id:trader,slip_id:await newSlip('M-20','130'),bought_at:now(-50),
      lines:[{...churn,lot_code:'MK-1',expiry_date:day(5)},{...churn,line_key:'m2',qty:'5',lot_code:'MK-2',expiry_date:day(9)},{...line,line_key:'f',qty:'0.2'}]};
    const [first,second,plain]=lotted.lines,{lot_code:_,...undated}=first,{expiry_date:__,...dateless}=first;
    await quiet(async()=>{
      for(const [lines,why] of [[[churn,second,plain],'receipt_lot_required'],[[dateless,second,plain],'receipt_expiry_required'],[[first,second,{...plain,lot_code:'F-1'}],'receipt_lot_not_tracked'],
        [[{...first,expiry_date:day(-3)},second,plain],'receipt_lot_expired'],[[first,{...second,lot_code:'MK-1'},plain],'receipt_lot_other_expiry']])await refused(ask('market',{...lotted,lines}),422,why);
      assert.equal((await ask('market',{...lotted,lines:[undated,second,plain]})).status,400);
    });
    const asked2=(await done('market','request_direct_purchase_approval',{...lotted,valid_until:until()})).approval_request_id;
    assert.deepEqual((await read('rev1','review_subject',{request_id:asked2})).document.lines,lotted.lines,'who agrees reads the lot and its date');
    await reviewBy('rev1',asked2);
    const again2=(await page()).requests.find(r=>r.request_id===asked2).purchase;assert.deepEqual(again2.lines,lotted.lines,'and it is finished from the open request');
    await quiet(async()=>assert.notEqual((await send('market','b04_record_direct_purchase',{...again2,lines:[{...first,expiry_date:day(6)},second,plain]})).status,200,'another date was not agreed to'));
    await done('market','b04_record_direct_purchase',again2);
    await A.grant('owner','CorrectLotExpiry');
    assert.deepEqual((await read('owner','lots',{},A.R)).rows.map(l=>[l.lot_code,l.item_label,l.expiry_date,l.quantity]).sort(),[['MK-1','Synthetic milk',day(5),'10'],['MK-2','Synthetic milk',day(9),'5']]);

    // ---- a delivery note is of the same kind of document and never a slip
    const dn={po_id:made.result_id,note_no:'DN-1'},seen=(await page()).slips.map(x=>x.slip_id),of=(await done('market','open_delivery_note',{...dn,expires_at:until()},one.scope)).intent_id;
    await done('market','register_delivery_note',{intent_id:of,...dn,captured_at:now(-100)},one.scope);
    assert.deepEqual([(await page()).slips.map(x=>x.slip_id),seen],[seen,[slip2]]);

    // ---- the newest 200 are listed, and the page is told when there are more
    const fill=async(id,n)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      const plain=async(table,own)=>(await tx`SELECT attname FROM pg_attribute WHERE attrelid=${table}::regclass AND attnum>0 AND NOT attisdropped AND attgenerated=''`).map(c=>c.attname)
        .reduce((a,c)=>({into:[...a.into,c],from:[...a.from,own[c]??'x.'+c]}),{into:[],from:[]});
      const file=await plain('ops.evidence_artifact',{id:'i.id',object_ref:"x.tenant_id||'/'||i.id"}),proof=await plain('ops.artifact_provenance',{id:'i.id',artifact_id:'i.id',producer_receipt_id:'i.id',occurrence_id:'i.id',origin_id:'i.id::text'});
      await tx.unsafe(`CREATE TEMP TABLE copies ON COMMIT DROP AS SELECT gen_random_uuid() AS id FROM generate_series(1,${Number(n)})`);
      await tx.unsafe(`INSERT INTO ops.evidence_artifact (${file.into}) SELECT ${file.from} FROM ops.evidence_artifact x, copies i WHERE x.id='${id}'`);
      await tx.unsafe(`INSERT INTO ops.artifact_provenance (${proof.into}) SELECT ${proof.from} FROM ops.artifact_provenance x, copies i WHERE x.artifact_id='${id}'`);});
    await fill(slip2,199);let many=await page();assert.deepEqual([many.slips.length,many.more_slips],[200,false]);
    await fill(slip2,1);many=await page();assert.deepEqual([many.slips.length,many.more_slips],[200,true]);
    // the withdrawn ones leave that count, and the newest 50 of them are listed
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pur.direct_note_withdrawal (id,tenant_id,version,created_at,evidence_id,reason,command_receipt_id)
        SELECT gen_random_uuid(),tenant_id,1,now()-interval '1 hour',artifact_id,'Synthetic: a copy',gen_random_uuid() FROM ops.artifact_provenance WHERE origin_id=producer_receipt_id::text AND producer_receipt_id=artifact_id LIMIT 49`;});
    many=await page();assert.deepEqual([many.slips.length,many.more_slips,many.withdrawn.length,many.withdrawn[0].slip_id],[152,false,50,slip4]);

    // ---- who may read, and the live marker
    await closed(['shop','clerk','nobody','outsider','rev1'],'direct_purchases',{},A.R);await closed(['shop2','nobody','outsider'],'direct_purchases',{},one.scope);await closed(['clerk'],'direct_purchases',{},two.scope);
    await closed(['market','shop'],'direct_purchases',{},businessScope);await closed(['maker','market'],'direct_purchases',{},leaf);
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{for(const [who,scope] of [['market',A.R],['maker',A.R],['shop',one.scope]])await refused(call(who,'direct_purchases',{},scope),409,'SYNTHETIC_CONTEXT_REQUIRED');
      await closed(['nobody'],'direct_purchases',{},A.R);
      await assert.rejects(()=>H.as('market',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('market')},${A.T}::uuid,${A.R}::uuid,'RecordDirectPurchase',${tx.json({supplier_id:trader,evidence_id:slip2,bought_at:bought.bought_at,lines:[line]})}::jsonb)`),/SYNTHETIC_CONTEXT_REQUIRED/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({direct:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
