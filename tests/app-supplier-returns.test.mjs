// Goods go back to a supplier (C-205 ReturnSupplierGoods, C10-ENGINE's #537; Center K-220, H-21.38), through the production route, as the restricted application login, in a throwaway synthetic
// database. Checked here:
//   * one read names every delivery of which something can still go back: what came, what is billed, what lies there; for the one that is named, every line in each unit of the day of the delivery with
//     the most in each. A person says how much, in what condition, why, and names the paper; the amount of the approval nobody types;
//   * a part of a line before its bill, the rest billed; billed goods, and what the supplier owes; a lot; goods bought at the market;
//   * another person agrees and reads the delivery and its lines by name; what stands against an approval is said before somebody tries;
//   * a return written wrong is taken back from the list of movements, and only then the delivery;
//   * who may see and do what, at which scope; refusals write nothing; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validSupplierReturnLines} from '../src/ops-purchasing.ts';
import {isUuid} from '../src/contract.ts';

if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'},OPS=['request_supplier_return_approval','b04_return_supplier_goods'];
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['supplier_returns']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.supplier_returns?.ops??[],live?[OPS[0]]:[]);
    }
  });
  test('A line that goes back names how much of which line, in what condition, once',()=>{
    const id=randomUUID(),line={receipt_line_id:id,qty:'1.5',uom_id:id,condition:'DAMAGED'},ok=v=>validSupplierReturnLines(v,isUuid);
    for(const good of [[line],[{...line,lot_id:id}],[line,{...line,receipt_line_id:randomUUID(),condition:'GOOD'}]])assert.equal(ok(good),true);
    for(const bad of [null,[],{},[null],[[]],[line,line],[line,{...line,receipt_line_id:id.toUpperCase()}],[{...line,qty:'0'}],[{...line,qty:1}],[{...line,qty:'-1'}],[{...line,qty:'01'}],[{...line,condition:'BROKEN'}],[{...line,condition:undefined}],
      [{...line,lot_id:null}],[{...line,lot_id:''}],[{...line,lot_id:undefined}],[{...line,disposition:'DISCARD'}],[{...line,note:'x'}],[{...line,uom_id:'x'}],Array(1001).fill(line)])assert.equal(ok(bad),false,JSON.stringify(bad)?.slice(0,120));
  });
  test('Goods go back to a supplier with another person, billed or not, and a wrong return is taken back, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-sentback-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_sentback')
        psql(run_pg.migration_sql(Path('migrations')),db='app_sentback')
        subprocess.run(['node','tests/app-supplier-returns.test.mjs',str(sock),'app_sentback'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.sent_back,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','buyer','shop','shop2','head','other','clerk','market','sited','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('sb',[...members,'outsider'],{socketDir,database});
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
      for(const t of ['pur.purchase_order','pur.receipt_evidence','inv.movement','fin.journal','fin.cost_layer','ops.command_receipt','pol.effect_enforcement','pol.action_request','pur.supplier_return','ops.evidence_artifact'])
        assert.equal(d[t],undefined,t);};

    // ---- fixtures: one entity with a business of two sites, a second business and a second entity; items, supplier, accounts, open period, method
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-sentback',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-sentback',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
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
    const one=await newSite(bakery,'ONE'),two=await newSite(bakery,'TWO'),away=await newSite(cafe,'CAFE');
    const unit=async(code,digits)=>(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${code},'MASS',${digits}::integer) AS id`)[0].id;
    const kg=await unit('kg',3),g=await unit('g',0),bag=await unit('bag',0),box=await unit('box',0);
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
    for(const [code,kind] of [['1000','ASSET'],['1300','ASSET'],['2000','LIABILITY'],['2100','LIABILITY'],['5100','EXPENSE']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${randomUUID()},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    await grantAt('owner','SetAccountRole',leaf);
    for(const [role_key,code] of [['INVENTORY','1300'],['GOODS_RECEIVED_NOT_INVOICED','2100'],['SUPPLIER_PAYABLE','2000'],['COST_OF_GOODS','5100']])
      await done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    for(const [who,s] of [['shop',one],['shop2',two],['market',one],['shop',away]])for(const action of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence','RegisterStockSheetEvidence','IssueStock'])await grantAt(who,action,s.scope);
    for(const s of [one,two])for(const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence'])await grantAt('head',action,s.scope);
    // head sends goods back; other holds the right too; sited holds it at a shop, where it opens nothing
    for(const who of ['head','other'])await A.grant(who,'ReturnSupplierGoods');await grantAt('sited','ReturnSupplierGoods',one.scope);await A.grant('head','ReverseStockMovement');await A.grant('buyer','AuthorizePurchase');
    await grantAt('clerk','MatchSupplierInvoice',leaf);await A.grant('market','RecordDirectPurchase');await A.grant('other','ReviewAction');
    await grantAt('nobody','RegisterItem',one.scope);await B.grant('outsider','ReturnSupplierGoods');
    await new Promise(resolve=>setTimeout(resolve,1200));     // the item settings are in force

    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    let no=0;
    // ordered, approved, delivered with one paper
    const delivered=async(lines,{s=one,who='shop'}={})=>{
      const order={entity_id:entity,supplier_id:mill,currency:'XTS',approved_limit:String(Math.ceil(lines.reduce((sum,[,q,p])=>sum+q*p,1))),lines:lines.map(([item,q,p,u=kg],i)=>({line_key:'L'+i,item_id:items[item],qty:String(q),uom_id:u,unit_price:String(p)}))};
      const agreed=(await done('buyer','request_purchase_approval',{...order,valid_until:until()})).approval_request_id;for(const v of ['rev1','rev2'])await reviewBy(v,agreed);
      const po_id=(await done('buyer','b04_authorize_purchase',order)).result_id,note_no='DN-'+(++no),{intent_id}=await done(who,'open_delivery_note',{po_id,note_no,expires_at:until()},s.scope);
      const note_id=(await done(who,'register_delivery_note',{intent_id,po_id,note_no,captured_at:now(-200)},s.scope)).artifact_id,rows=(await read('buyer','purchase_orders',{po_id})).rows;
      const receipt_lines=lines.map(([,q,,u=kg,more={}],i)=>({po_line_id:rows[i].po_line_id,uom_id:u,location_id:s.place,qty_received:String(q),condition:'ACCEPTED',...more}));
      return {id:(await done(who,'b04_record_receipt_evidence',{po_id,note_id,actual_at:now(-50),receipt_lines},s.scope)).result_id,po_id,note_no};};
    const sheet=async(who,s,sheet_kind,sheet_no)=>{const q={sheet_kind,sheet_no},{intent_id}=await done(who,'open_stock_sheet',{...q,expires_at:until()},s.scope);return (await done(who,'register_stock_sheet',{intent_id,...q,captured_at:now(-10)},s.scope)).artifact_id;};
    const paper=(sheet_no='SR-'+(++no),s=one)=>sheet('head',s,'SUPPLIER_RETURN',sheet_no);
    const page=(input={},who='head',scope=A.R)=>read(who,'supplier_returns',{business_id:bakery.id,...input},scope),of=async(d,who)=>(await page({receipt_id:d.id},who)).delivery;
    const line=(l,qty,condition='DAMAGED',unit=l.units[0])=>({receipt_line_id:l.receipt_line_id,qty,uom_id:unit.uom_id,condition,...(l.lot_id?{lot_id:l.lot_id}:{})});
    const ask=(q,who='head',scope=A.R)=>send(who,'request_supplier_return_approval',{...q,valid_until:until()},scope),asked=async(q,who)=>{const r=await ask(q,who);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.receipt;};
    const back=(q,who='head',scope=A.R,k)=>send(who,'b04_return_supplier_goods',q,scope,k),sentBack=async(q,voter='rev1')=>{await reviewBy(voter,(await asked(q)).approval_request_id);return done('head','b04_return_supplier_goods',q,A.R);};
    const waiting=async(id,who)=>(await page({},who)).requests.find(r=>r.request_id===id);

    // ======================================================================== what can go back
    assert.deepEqual(await read('head','supplier_returns',{}),{rows:[]},'a probe reads nothing');
    const empty=await page();assert.deepEqual([empty.rows,empty.delivery,empty.sheets,empty.requests,empty.returned,empty.next_after,empty.more_returned,empty.may],[[],null,[],[],[],null,false,{ask:true,send_back:true}]);
    const first=await delivered([['flour',4,1000,bag],['sugar',30,100],['eggs',10,200,kg,{lot_code:'E-1'}]]);
    const listed=await page();
    assert.deepEqual(listed.rows.map(r=>[r.receipt_id,r.note_no,r.from_market,r.order_code,r.document_label,r.supplier_label,r.site_label,r.why_not,/^\d{4}-\d\d-\d\d$/.test(r.received_on)]),
      [[first.id,first.note_no,false,'PO-000001','PO-000001 / 1','Synthetic mill','Synthetic ONE',null,true]]);
    const facts=l=>[l.item_label,l.lot_code,l.unit,l.received,l.returned,l.billed,l.here,l.can_return,l.why_not];
    assert.deepEqual(listed.rows[0].lines.map(facts),[['Synthetic flour',null,'kg','100','0','0','100','100',null],['Synthetic sugar',null,'kg','30','0','0','30','30',null],['Synthetic eggs','E-1','kg','10','0','0','10','10',null]]);
    let d=await of(first);const [flour,sugar,eggs]=d.lines;
    assert.deepEqual([d.currency,d.scope_id,d.lines.map(l=>[l.worth,l.worth_left,l.units.map(u=>[u.unit,u.most])])],
      ['XTS',one.scope,[['4000','4000',[['bag','4'],['kg','100'],['g','100000']]],['3000','3000',[['kg','30'],['g','30000']]],['2000','2000',[['kg','10'],['g','10000']]]]],'the unit it came in first, then the one it is kept in');
    assert.equal(d.lines[1].units.some(u=>u.unit==='box'||u.unit==='bag'),false,'only units of that item');assert.ok(box);

    // ======================================================================== a part goes back before the bill
    const p1=await paper('SR-1');assert.deepEqual((await page()).sheets.map(s=>[s.sheet_id,s.sheet_no,s.site_label]),[[p1,'SR-1','Synthetic ONE']]);
    assert.deepEqual((await read('maker','stock_places',{})).sheets,[],'the paper of a return stands on this page only');
    const q1={receipt_id:first.id,lines:[line(flour,'1','DAMAGED'),line(sugar,'4500','SPOILED',sugar.units[1])],reason:'Synthetic: wet bags',sheet_id:p1};
    await quiet(async()=>{
      await refused(back(q1),409,'SUPPLIER_RETURN_APPROVAL_HELD');
      for(const bad of [{lines:[]},{lines:[{...q1.lines[0],qty:'0'}]},{lines:[{...q1.lines[0],condition:'BAD'}]},{lines:undefined},{reason:''},{amount:'1'},{sheet_id:'x'}])assert.equal((await ask({...q1,...bad})).status,400,JSON.stringify(bad));
      for(const [over,why] of [[{lines:[line(flour,'5')]},'supplier_return_over_received'],[{lines:[line(sugar,'1','GOOD',{uom_id:box})]},'stock_conversion_missing'],[{lines:[line(eggs,'1')].map(({lot_id:_,...l})=>l)},'stock_lot_required'],
          [{lines:[{...line(sugar,'1'),lot_id:eggs.lot_id}]},'stock_lot_not_tracked'],[{sheet_id:randomUUID()},'stock_sheet_unknown'],[{receipt_id:randomUUID()},'supplier_return_receipt_unknown']])await refused(ask({...q1,...over}),422,why);
      for(const who of ['maker','sited','buyer','shop','clerk','rev1','nobody','outsider'])assert.equal((await ask(q1,who)).status,403,who);
    });
    const other=await sheet('head',one,'WASTE','W-1');await refused(ask({...q1,sheet_id:other}),422,'stock_sheet_of_another_kind');
    const a1=await asked(q1);assert.deepEqual([a1.amount,a1.currency,a1.action_key],['1450','XTS','ReturnSupplierGoods'],'one bag at 1000 and 4.5 kg at 100: nobody typed it');
    let w1=await waiting(a1.approval_request_id);
    assert.deepEqual([w1.state,w1.mine,w1.can_finish,w1.why_not,w1.supplier_owes,w1.amount,w1.reason,w1.note_no,w1.supplier_label,w1.lines],['SUBMITTED',true,false,null,'0','1450','Synthetic: wet bags',first.note_no,'Synthetic mill',
      [{item_label:'Synthetic flour',lot_code:null,qty:'1',unit:'bag',condition:'DAMAGED'},{item_label:'Synthetic sugar',lot_code:null,qty:'4500',unit:'g',condition:'SPOILED'}]]);
    // who approves reads the goods, the delivery and the paper by name
    const subject=await read('rev1','review_subject',{request_id:a1.approval_request_id}),named=k=>subject.names.filter(x=>x.kind===k);
    assert.deepEqual([subject.action_key,subject.amount,subject.document.reason,subject.document.return_lines.map(l=>[l.qty,l.condition,l.disposition])],['ReturnSupplierGoods','1450','Synthetic: wet bags',[['1','DAMAGED','RETURN_TO_SUPPLIER'],['4500','SPOILED','RETURN_TO_SUPPLIER']]]);
    assert.deepEqual(named('DELIVERY').map(x=>[x.id,x.label,x.order_code,x.supplier_label]),[[first.id,first.note_no,'PO-000001','Synthetic mill']]);
    assert.deepEqual(named('DELIVERY_LINE').map(x=>[x.id,x.label,x.received,x.unit,x.returned_before,x.billed,x.site_label,x.location_code]).sort(),
      [[flour.receipt_line_id,'Synthetic flour','100','kg','0','0','Synthetic ONE','STORE-ONE'],[sugar.receipt_line_id,'Synthetic sugar','30','kg','0','0','Synthetic ONE','STORE-ONE']].sort());
    assert.deepEqual([named('DOCUMENT').map(x=>x.paper_no),named('UNIT').map(x=>x.label).sort()],[['SR-1'],['bag','g']]);
    await quiet(async()=>assert.notEqual((await call('head','reviews',{})).status,200,'who asks does not vote'));
    await reviewBy('rev1',a1.approval_request_id);w1=await waiting(a1.approval_request_id);
    assert.deepEqual([w1.state,w1.can_finish],['APPROVED',true]);assert.equal((await waiting(a1.approval_request_id,'maker')).can_finish,false,'the Owner reads it, but does not hold the right');
    assert.deepEqual((await page({},'maker')).may,{ask:false,send_back:false});
    await quiet(async()=>{for(const over of [{reason:'Another'},{lines:[q1.lines[0]]},{lines:[{...q1.lines[0],condition:'GOOD'},q1.lines[1]]}])await refused(back({...q1,...over}),409,'SUPPLIER_RETURN_APPROVAL_HELD');
      for(const who of ['maker','sited','rev1','nobody','outsider'])assert.equal((await back(q1,who)).status,403,who);});
    const k1=key('back'),r1=await done('head','b04_return_supplier_goods',q1,A.R,k1);assert.deepEqual([(await back(q1,'head',A.R,k1)).body.status,await balance('2100'),await balance('1300')],['REPLAYED','-7550','7550']);
    const after=await page();
    assert.deepEqual([after.requests,after.sheets,after.rows[0].lines.map(l=>[l.returned,l.here,l.can_return])],[[],[],[['25','75','75'],['4.5','25.5','25.5'],['0','10','10']]]);
    assert.deepEqual(after.returned.map(r=>[r.supplier_return_id,r.state,r.sheet_no,r.evidence_id,r.reason,r.total,r.supplier_owes,r.currency,r.taken_back,r.note_no,r.lines.map(l=>[l.item_label,l.qty,l.unit,l.condition,l.value,l.taken_back_at])]),
      [[r1.result_id,'PARTIAL','SR-1',p1,'Synthetic: wet bags','1450','0','XTS',false,first.note_no,[['Synthetic flour','1','bag','DAMAGED','1000',null],['Synthetic sugar','4500','g','SPOILED','450',null]]]]);
    // the list of deliveries and that of movements say so; the delivery cannot be reversed before its return
    assert.deepEqual((await read('maker','receipts',{business_id:bakery.id})).rows.map(r=>[r.item_label,r.quantity,r.unit,r.returned,r.returned_unit]),[['Synthetic flour','4','bag','25','kg'],['Synthetic sugar','30','kg','4.5','kg'],['Synthetic eggs','10','kg','0','kg']]);
    const moved=async()=>(await read('maker','stock_movements',{business_id:bakery.id})).rows,ups=async()=>(await moved()).map(m=>[m.source,m.direction,m.item_label,m.quantity,m.returned,m.can_reverse]).sort();
    assert.deepEqual(await ups(),[['RECEIPT','IN','Synthetic eggs','10',false,true],['RECEIPT','IN','Synthetic flour','100',true,false],['RECEIPT','IN','Synthetic sugar','30',true,false],
      ['SUPPLIER_RETURN','OUT','Synthetic flour','25',false,true],['SUPPLIER_RETURN','OUT','Synthetic sugar','4.5',false,true]]);
    const out=(await moved()).find(m=>m.source==='SUPPLIER_RETURN'&&m.item_label==='Synthetic flour'),came=(await moved()).find(m=>m.source==='RECEIPT'&&m.item_label==='Synthetic flour');
    assert.deepEqual([out.sheet_no,out.reason,out.evidence_id,out.waste_kind,came.billed],['SR-1','Synthetic: wet bags',p1,null,false]);

    // ======================================================================== only the rest can be billed
    const bills=(input={},who='clerk',scope=leaf)=>read(who,'supplier_invoices',{entity_id:entity,...input},scope);
    const left=async()=>(await bills({po_id:first.po_id})).receipt_lines.map(r=>[r.received,r.unit,r.left,r.base_unit,r.left_in_order_unit,r.order_unit]);
    assert.deepEqual(await left(),[['4','bag','75','kg','3','bag'],['30','kg','25.5','kg','25.5','kg'],['10','kg','10','kg','10','kg']]);
    const billOf=async(only=null,over={})=>{const x=await bills({po_id:first.po_id}),got=x.receipt_lines.filter((_,i)=>!only||only.includes(i));return {po_id:first.po_id,supplier_id:x.supplier_id,invoice_number:'INV-'+(++no),invoice_date:now().slice(0,10),currency:x.currency,receipt_ids:[first.id],
      invoice_lines:got.map(r=>{const l=x.rows.find(z=>z.po_line_id===r.po_line_id);return {po_line_id:r.po_line_id,qty:r.left_in_order_unit,unit_price:l.unit_price,tax_amount:'0',receipt_allocations:[{receipt_line_id:r.receipt_line_id,quantity:r.left,uom_id:r.base_uom_id}],...over};})};};
    const all=await billOf([1]);
    const more={...all,invoice_lines:[{...all.invoice_lines[0],qty:'30',receipt_allocations:[{...all.invoice_lines[0].receipt_allocations[0],quantity:'30'}]}]};
    await quiet(async()=>refused(send('clerk','b04_match_supplier_invoice',more,leaf),422,'supplier_invoice_receipt_returned'));
    await done('clerk','b04_match_supplier_invoice',await billOf([1]),leaf);assert.deepEqual([await balance('2000'),(await left()).map(r=>r[2])],['-2550',['75','10']]);

    // ======================================================================== billed goods go back: the supplier owes for them
    d=await of(first);assert.deepEqual(d.lines.map(l=>[l.billed,l.can_return]),[['0','75'],['25.5','25.5'],['0','10']]);
    const p2=await paper('SR-2'),q2={receipt_id:first.id,lines:[line(d.lines[1],'5.5','EXPIRED')],reason:'Synthetic: too old',sheet_id:p2},a2=await asked(q2);
    assert.deepEqual([(await waiting(a2.approval_request_id)).supplier_owes,a2.amount],['550','550']);
    // a second request for the same goods with its own paper: approved as well, and the first one that is carried out changes nothing of the other
    const p3=await paper('SR-3'),q3={receipt_id:first.id,lines:[line(d.lines[1],'25')],reason:'Synthetic: all of it',sheet_id:p3},a3=await asked(q3);await reviewBy('rev1',a2.approval_request_id);await reviewBy('rev1',a3.approval_request_id);
    assert.deepEqual([(await waiting(a3.approval_request_id)).can_finish,(await waiting(a3.approval_request_id)).why_not],[true,null]);
    const r2=await done('head','b04_return_supplier_goods',q2,A.R);const w3=await waiting(a3.approval_request_id);
    assert.deepEqual([w3.can_finish,w3.why_not],[false,'supplier_return_over_received'],'said before somebody tries');await quiet(async()=>refused(back(q3),422,'supplier_return_over_received'));
    assert.deepEqual((await page()).returned.map(r=>[r.supplier_return_id,r.total,r.supplier_owes]),[[r2.result_id,'550','550'],[r1.result_id,'1450','0']]);
    assert.deepEqual([(await left()).map(r=>r[2]),(await bills()).orders.map(o=>o.po_id)],[['75','10'],[first.po_id]]);
    // goods used since: no more can go back than lies there
    await done('shop','b04_issue_stock',{location_id:one.place,purpose_ref:one.id,lines:[{line_key:'1',item_id:items.sugar,qty:'15',uom_id:kg}],actual_at:now(-5),sheet_id:await sheet('shop',one,'ISSUE','IS-1')},one.scope);
    d=await of(first);assert.deepEqual([facts(d.lines[1]),d.lines[1].units.map(u=>u.most)],[['Synthetic sugar',null,'kg','30','10','25.5','5','5',null],['5','5000']]);
    const q4={receipt_id:first.id,lines:[line(d.lines[1],'6')],reason:'Synthetic: more than lies there',sheet_id:p3},a4=await asked(q4);await reviewBy('rev1',a4.approval_request_id);
    assert.deepEqual([(await waiting(a4.approval_request_id)).why_not,(await waiting(a4.approval_request_id)).can_finish],['stock_negative_not_allowed',false]);await quiet(async()=>refused(back(q4),422,'stock_negative_not_allowed'));

    // ======================================================================== a lot goes back as that lot; the paper serves one return
    const q5={receipt_id:first.id,lines:[line(d.lines[2],'10','WRONG_GOODS')],reason:'Synthetic: not what was ordered',sheet_id:p3},lotSubject=await asked(q5);
    assert.deepEqual((await read('rev1','review_subject',{request_id:lotSubject.approval_request_id})).names.filter(x=>x.kind==='LOT').map(x=>x.lot_code),['E-1']);
    await reviewBy('rev1',lotSubject.approval_request_id);const r5=await done('head','b04_return_supplier_goods',q5,A.R);
    assert.deepEqual([(await waiting(a4.approval_request_id)).why_not,(await page()).sheets],['stock_sheet_already_used',[]]);
    assert.deepEqual((await page()).rows[0].lines.map(facts).slice(2),[['Synthetic eggs','E-1','kg','10','10','0','0','0','ALL_BACK']]);
    assert.deepEqual((await bills({po_id:first.po_id})).receipt_lines.map(r=>r.left),['75'],'what went back whole is not there to be billed');
    const same=await paper('SR-3');d=await of(first);const q6={receipt_id:first.id,lines:[line(d.lines[0],'1')],reason:'Synthetic: again',sheet_id:same},a6=await asked(q6);await reviewBy('rev1',a6.approval_request_id);
    assert.equal((await waiting(a6.approval_request_id)).why_not,'stock_sheet_no_already_recorded');await quiet(async()=>refused(back(q6),409,'stock_sheet_no_already_recorded'));

    // ======================================================================== a return written wrong is taken back, then the delivery
    const undo=async m=>{const q={movement_id:m.movement_id,reason:'Synthetic: written wrong',evidence_id:m.evidence_id},{request_id}=await done('head','request_stock_reversal',{...q,valid_until:until()});
      const seen=(await read('rev1','review_subject',{request_id})).names.find(x=>x.kind==='MOVEMENT');for(const v of ['rev1','rev2'])await reviewBy(v,request_id);const {request}=(await read('head','stock_movements',{business_id:bakery.id})).rows.find(r=>r.movement_id===m.movement_id);await done('head','b04_reverse_stock_movement',{...q,review_id:request.review_id});return seen;};
    const eggsOut=(await moved()).find(m=>m.source==='SUPPLIER_RETURN'&&m.item_label==='Synthetic eggs'),seen=await undo(eggsOut);
    assert.deepEqual([seen.label,seen.direction,seen.order_code,seen.supplier_label,seen.sent_back],['Synthetic eggs','OUT','PO-000001','Synthetic mill',true]);
    const gone=(await page()).returned.find(r=>r.supplier_return_id===r5.result_id);assert.deepEqual([gone.taken_back,gone.supplier_owes,gone.lines.map(l=>typeof l.taken_back_at)],[true,'0',['string']]);
    assert.deepEqual([(await page()).rows[0].lines.map(facts)[2],(await waiting(a6.approval_request_id)).why_not,(await waiting(a6.approval_request_id)).can_finish],[['Synthetic eggs','E-1','kg','10','0','0','10','10',null],null,true],'the number of the paper is free again');
    const eggsIn=(await moved()).find(m=>m.source==='RECEIPT'&&m.item_label==='Synthetic eggs');assert.deepEqual([eggsIn.returned,eggsIn.can_reverse],[false,true]);const inSeen=await undo(eggsIn);assert.equal(inSeen.sent_back,undefined);
    assert.deepEqual((await of(first)).lines.map(l=>l.item_label),['Synthetic flour','Synthetic sugar'],'a line taken back is no delivery any more');
    // one line of a return taken back: what the supplier owes for the rest is not said
    await undo(out);const half=(await page()).returned.find(r=>r.supplier_return_id===r1.result_id);
    assert.deepEqual([half.taken_back,half.supplier_owes,half.lines.map(l=>l.taken_back_at!==null)],[false,null,[true,false]]);
    // the price of what goes back moves when another return of the same line goes before it
    const third=await delivered([['flour',1,1.00000001,bag]]),t=(await of(third)).lines[0],qa={receipt_id:third.id,lines:[line(t,'12','DAMAGED',t.units[1])],reason:'Synthetic: one',sheet_id:await paper()},qb={...qa,reason:'Synthetic: other',sheet_id:await paper()};
    const aa=await asked(qa),ab=await asked(qb);for(const x of [aa,ab])await reviewBy('rev1',x.approval_request_id);await done('head','b04_return_supplier_goods',qa,A.R);
    assert.deepEqual([aa.amount,ab.amount,(await waiting(ab.approval_request_id)).why_not,(await waiting(ab.approval_request_id)).can_finish],['0.48','0.48','RETURN_CHANGED',false]);
    await quiet(async()=>refused(back(qb),409,'SUPPLIER_RETURN_APPROVAL_HELD'));assert.equal((await asked({...qb,sheet_id:await paper()})).amount,'0.480001','asked again: what it is worth now, up to the millionth an approval counts in');

    // ======================================================================== goods bought at the market
    const slip={supplier_id:trader,slip_no:'M-1',total:'120'},{intent_id}=await done('market','open_purchase_slip',{...slip,expires_at:until()},one.scope),slip_id=(await done('market','register_purchase_slip',{intent_id,...slip,captured_at:now(-100)},one.scope)).artifact_id;
    const bought={supplier_id:trader,slip_id,bought_at:now(-50),lines:[{line_key:'a',item_id:items.sugar,qty:'2',uom_id:kg,unit_price:'60',location_id:one.place}]};
    await reviewBy('rev1',(await done('market','request_direct_purchase_approval',{...bought,valid_until:until()})).approval_request_id);await done('market','b04_record_direct_purchase',bought);
    const fromMarket=(await page()).rows.find(r=>r.from_market);assert.deepEqual([fromMarket.note_no,fromMarket.supplier_label,fromMarket.lines.map(l=>[l.received,l.can_return])],['M-1','Synthetic trader',[['2','2']]]);
    const m=await page({receipt_id:fromMarket.receipt_id});await sentBack({receipt_id:fromMarket.receipt_id,lines:[line(m.delivery.lines[0],'2')],reason:'Synthetic: bad smell',sheet_id:await paper()},'other');
    const whole=await page({receipt_id:fromMarket.receipt_id});assert.equal(whole.rows.some(r=>r.from_market),false,'all of it is back');
    assert.deepEqual([whole.delivery.lines.map(l=>[l.why_not,l.units]),whole.returned[0].state],[[['ALL_BACK',[]]],'RETURNED']);

    // an order that went back whole before its bill is no order to bill
    const gonePo=await delivered([['sugar',3,10]]);assert.ok((await bills()).orders.some(o=>o.po_id===gonePo.po_id));
    await sentBack({receipt_id:gonePo.id,lines:[line((await of(gonePo)).lines[0],'3')],reason:'Synthetic: all of it',sheet_id:await paper()});assert.equal((await bills()).orders.some(o=>o.po_id===gonePo.po_id),false);

    // ======================================================================== another shop, another business; a shop that is paused; pages
    const second=await delivered([['sugar',7,10]],{s:two,who:'shop2'}),far=await delivered([['sugar',8,10]],{s:away});
    assert.deepEqual([(await page({site_id:two.id})).rows.map(r=>r.receipt_id),(await page({site_id:one.id})).rows.map(r=>r.receipt_id).includes(second.id),(await page()).rows.some(r=>r.receipt_id===far.id),(await read('head','supplier_returns',{business_id:cafe.id})).rows.map(r=>r.receipt_id)],[[second.id],false,false,[far.id]]);
    const here=(await of(second)).lines[0],paperTwo=await paper('SR-TWO',two);await refused(ask({receipt_id:second.id,lines:[line(here,'1')],reason:'Synthetic: paper of another shop',sheet_id:await paper()}),422,'stock_location_unknown');
    const [{def}]=await admin`SELECT pg_get_functiondef('api.ui_supplier_returns(text,uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure) def`,short=def.replace('e.id DESC LIMIT 101','e.id DESC LIMIT 2').replaceAll('s.n<=100','s.n<=1').replace('s.n=100 AND','s.n=1 AND').replace('x.n>100','x.n>1');
    const everyone=(await page()).rows.map(r=>r.receipt_id);assert.ok(everyone.length===3);
    await admin.unsafe(short);try{const seenIds=[];let after_receipt_id=null;do{const x=await page(after_receipt_id?{after_receipt_id}:{});assert.equal(x.rows.length,1);seenIds.push(x.rows[0].receipt_id);after_receipt_id=x.next_after;}while(after_receipt_id&&seenIds.length<9);
      assert.deepEqual(seenIds,everyone);}finally{await admin.unsafe(def);}
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
        VALUES (${randomUUID()},${A.T},${two.id},1,'PAUSE',now(),'synthetic pause',${randomUUID()},${P.owner},${randomUUID()},now(),${key('pause')},${'0'.repeat(64)})`;});
    const paused=await page({site_id:two.id,receipt_id:second.id});assert.deepEqual([paused.rows[0].why_not,paused.delivery.why_not],['SITE_NOT_ACTIVE','SITE_NOT_ACTIVE']);
    await quiet(async()=>refused(ask({receipt_id:second.id,lines:[line(here,'1')],reason:'Synthetic: a shop that is paused',sheet_id:paperTwo}),422,'stock_site_not_active'));
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM org.site_lifecycle WHERE tenant_id=${A.T}`;});

    // ======================================================================== who sees it, and where
    for(const [who,scope,input] of [['maker',A.R,{}],['maker',bakery.scope,{}],['maker',one.scope,{site_id:one.id}],['other',A.R,{}]])assert.ok((await read(who,'supplier_returns',{business_id:bakery.id,...input},scope)).rows.length>0,who);
    await closed(['buyer','shop','clerk','sited','rev1','nobody','outsider'],'supplier_returns',{business_id:bakery.id},A.R);await closed(['head','sited','shop'],'supplier_returns',{business_id:bakery.id,site_id:one.id},one.scope);
    await closed(['head'],'supplier_returns',{business_id:bakery.id},bakery.scope);await closed(['maker'],'supplier_returns',{business_id:bakery.id},one.scope);await closed(['maker'],'supplier_returns',{business_id:cafe.id},bakery.scope);
    await closed(['maker','head'],'supplier_returns',{business_id:bakery.id},leaf);
    for(const input of [{business_id:randomUUID()},{business_id:bakery.id,site_id:away.id},{business_id:bakery.id,receipt_id:far.id},{business_id:bakery.id,site_id:two.id,receipt_id:first.id},{business_id:bakery.id,receipt_id:randomUUID()},{site_id:one.id}])await closed(['maker','head'],'supplier_returns',input,A.R);
    await refused(call('head','supplier_returns',{business_id:bakery.id,after_receipt_id:randomUUID()}),422,'receipt_unknown');
    const [{unbalanced}]=await admin`SELECT count(*)::int unbalanced FROM (SELECT journal_id FROM fin.journal_line WHERE tenant_id=${A.T} GROUP BY 1 HAVING sum(debit_base)<>sum(credit_base)) x`;assert.equal(unbalanced,0);
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('head','supplier_returns',{business_id:bakery.id}),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'supplier_returns',{business_id:bakery.id},A.R);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({sent_back:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
