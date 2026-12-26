// Goods kept by lot through the production route, as the restricted application login, in a throwaway synthetic database (166, 194; C-319, K-171, K-153). Checked:
//   * the receipt page is told that a line needs a lot and a date, and the receipt takes both; without them, or for goods not kept by lot, it is refused and nothing is written;
//   * two lots of one item are two rows a person can tell apart, where goods are counted and in what a count found;
//   * a wrong date is put right with a paper and another person's approval; every date stays readable; who approves reads which goods, which lot and which paper;
//   * waste is of one lot: the page is told so, the approval names the lot and holds for that lot only, and the goods leave that lot;
//   * at a shop no quantity; without the right nothing at all; a request overtaken by another correction says so.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {salesFixtures} from './b05-sales-fixtures.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validReceiptLines} from '../src/ops-purchasing.ts';

const OPS=['request_lot_expiry','correct_lot_expiry'];
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['lots']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.lots?.ops??[],live?OPS:[]);
    }
  });
  test('A receipt line may say which lot came and its date, and nothing half',()=>{
    const id='10000000-0000-4000-8000-000000000001',line={po_line_id:id,uom_id:id,location_id:id,qty_received:'1',condition:'ACCEPTED'},ok=l=>validReceiptLines([l],v=>v===id);
    for(const more of [{},{lot_code:'L-1'},{lot_code:'L/1.a',expiry_date:'2028-02-29'}])assert.equal(ok({...line,...more}),true,JSON.stringify(more));
    for(const more of [{expiry_date:'2028-02-29'},{lot_code:''},{lot_code:'L 1'},{lot_code:null},{lot_code:7},{lot_code:'L',expiry_date:null},{lot_code:'L',expiry_date:'2027-02-29'},{lot_code:'L',expiry_date:'soon'},{serial_codes:[]}])
      assert.equal(ok({...line,...more}),false,JSON.stringify(more));
    assert.equal(validReceiptLines([null],()=>true),false);assert.equal(validReceiptLines([],()=>true),false);
  });
  test('Goods kept by lot are received, counted and their date put right through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-lots-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_lots')
        psql(run_pg.migration_sql(Path('migrations')),db='app_lots')
        subprocess.run(['node','tests/app-lots.test.mjs',str(sock),'app_lots'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.receipt,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','buyer','shop','shop2','head','checker','accountant','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('lt',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['AuthorizePurchase','RecordDisposition']);
    await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'CorrectLotExpiry'::text,'NONMONETARY'::text)`);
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
      for(const t of ['pur.purchase_order','pur.receipt_evidence','inv.movement','fin.journal','fin.cost_layer','ops.command_receipt','pol.effect_enforcement','pol.action_request','fin.account_role_assignment'])
        assert.equal(d[t],undefined,t);};

    // ---- fixtures: one entity with a business of two sites, a second business and a second entity; items, supplier, accounts, open period, method
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-lots',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-lots',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    for(const [scope,e] of [[leaf,entity]])
      await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${scope},${A.T},'ENTITY',${e},now()-interval '1 day')`;
    const newBusiness=async(name,e)=>{const id=randomUUID(),scope=randomUUID();
      await admin.begin(async tx=>{
        await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${id},${A.T},1,now(),now(),${name},${profile},'ACTIVE',${'setup-'+id.slice(0,8)})`;
        await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${id},${e},'2025-01-01T00:00:00Z',NULL)`;
        await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${scope},${A.T},'BUSINESS',${e},${id},'2025-01-01T00:00:00Z',NULL)`;});
      return {id,scope};};
    const bakery=await newBusiness('Synthetic bakery',entity);
    for(const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty'])await A.grant('owner',action);
    const newSite=async(b,code)=>{const {site_id:id}=await done('owner','create_site',{business_id:b.id,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      await done('owner','configure_location',{site_id:id,location_code:'STORE-'+code,location_kind:'STORE',effective_from:now()});
      const [{scope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${id}`,[{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${id}`;
      return {id,scope,place};};
    const one=await newSite(bakery,'ONE'),two=await newSite(bakery,'TWO');
    const [{id:kg}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`;
    const items={};
    for(const name of ['Synthetic milk','Synthetic sugar','Synthetic eggs'])items[name]=(await done('owner','register_item',{item_name:name,item_kind:'GOODS',base_uom_id:kg})).item_id;
    // C-311, where it is still HELD, is opened in this throwaway database only. Milk is kept by lot and always has a date, eggs may have one, sugar is not kept by lot
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if(state==='HELD')await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'999')`;
    await grantAt('owner','SetBusinessItemProfile',bakery.scope);
    for(const [name,id] of Object.entries(items))
      await done('owner','set_item_settings',{business_id:bakery.id,item_id:id,expected_revision:0,effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,
        can_maintain:false,accounting_class:'INVENTORY',tracking_mode:name==='Synthetic sugar'?'BULK':'LOT',expiry_required:name==='Synthetic milk',stock_cost_per_site:true,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg},bakery.scope);
    const supplier=(await done('owner','register_party',{party_name:'Synthetic mill',role_key:'supplier'})).party_id;
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1300','ASSET'],['1310','ASSET'],['2100','LIABILITY'],['5100','EXPENSE']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${randomUUID()},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    await grantAt('accountant','SetAccountRole',leaf);
    await A.grant('buyer','AuthorizePurchase');
    for(const action of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence','RegisterStockSheetEvidence','RecordCount'])
      for(const [who,s] of [['shop',one],['shop2',two]])await grantAt(who,action,s.scope);
    for(const s of [one,two])for(const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence'])await grantAt('head',action,s.scope);
    await A.grant('head','CorrectLotExpiry');await A.grant('head','RecordDisposition');await A.grant('checker','ApproveCountAdjustment');
    await grantAt('nobody','RegisterItem',one.scope);await B.grant('outsider','CorrectLotExpiry');
    for(const [role_key,code] of [['INVENTORY','1300'],['GOODS_RECEIVED_NOT_INVOICED','2100']])await done('accountant','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    await new Promise(resolve=>setTimeout(resolve,1200));     // the item settings are in force

    const reviewBy=async(who,request_id,seenBy=who)=>{const r=(await read(seenBy,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return send(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10),MILK='Synthetic milk';

    // ======================================================================== an order of milk and sugar; the shop is told what the receipt must say
    const order={entity_id:entity,supplier_id:supplier,currency:'XTS',approved_limit:'500',lines:[{line_key:'milk',item_id:items[MILK],qty:'30',uom_id:kg,unit_price:'2'},{line_key:'sugar',item_id:items['Synthetic sugar'],qty:'10',uom_id:kg,unit_price:'3'},
      {line_key:'eggs',item_id:items['Synthetic eggs'],qty:'2',uom_id:kg,unit_price:'5'}]};
    const asked=(await done('buyer','request_purchase_approval',{...order,valid_until:until()},A.R)).approval_request_id;for(const who of ['rev1','rev2'])assert.equal((await reviewBy(who,asked)).status,200);
    const po=(await done('buyer','b04_authorize_purchase',order,A.R)).result_id;
    const lines=async(who,s)=>(await read(who,'purchase_orders',{po_id:po},s)).rows;
    assert.deepEqual((await lines('shop',one.scope)).map(l=>[l.item_label,l.by_lot,l.expiry_required]),[[MILK,true,true],['Synthetic sugar',false,false],['Synthetic eggs',true,false]]);
    assert.deepEqual((await lines('buyer',A.R)).map(l=>[l.by_lot,l.expiry_required]),[[null,null],[null,null],[null,null]],'at the root no shop is named, so nothing is said');
    const [milk,sugar,eggs]=await lines('shop',one.scope);
    const note=async(who,s,no)=>{const q={po_id:po,note_no:no},{intent_id}=await done(who,'open_delivery_note',{...q,expires_at:until()},s.scope);return (await done(who,'register_delivery_note',{intent_id,...q,captured_at:now(-1000)},s.scope)).artifact_id;};
    const come=(l,qty_received,s,more={})=>({po_line_id:l.po_line_id,uom_id:kg,location_id:s.place,qty_received,condition:'ACCEPTED',...more});
    const receive=(who,s,note_id,...receipt_lines)=>send(who,'b04_record_receipt_evidence',{po_id:po,note_id,actual_at:now(-500),receipt_lines},s.scope);
    // a business without a time zone: goods with no date come in and the page opens; with a date the day it expires would be unknown
    assert.equal((await receive('shop',one,await note('shop',one,'DN-0'),come(eggs,'2',one,{lot_code:'E-1'}))).status,200);
    const early=(await read('head','lots',{},A.R)).rows;assert.deepEqual(early.map(l=>[l.lot_code,l.expiry_date,l.expired,l.expiry_required]),[['E-1',null,null,false]]);
    const n1=await note('shop',one,'DN-1');
    await quiet(async()=>refused(receive('shop',one,n1,come(milk,'10',one,{lot_code:'M-1',expiry_date:day(30)})),409,'BUSINESS_TIMEZONE_HELD'));
    await salesFixtures({...H,seedEvidence:makeFixtures(admin,P.maker).seedEvidence},'app-lots').timezone(A,'owner',{...bakery,E:entity});
    await quiet(async()=>{
      await refused(receive('shop',one,n1,come(milk,'10',one)),422,'receipt_lot_required');
      await refused(receive('shop',one,n1,come(milk,'10',one,{lot_code:'M-1'})),422,'receipt_expiry_required');
      await refused(receive('shop',one,n1,come(sugar,'5',one,{lot_code:'S-1'})),422,'receipt_lot_not_tracked');
      await refused(receive('shop',one,n1,come(milk,'10',one,{lot_code:'M-1',expiry_date:day(-3)})),422,'receipt_lot_expired');
      assert.equal((await receive('shop',one,n1,come(milk,'10',one,{expiry_date:day(3)}))).status,400);
    });
    for(const [who,s,id,...l] of [['shop',one,n1,come(milk,'10',one,{lot_code:'M-1',expiry_date:day(30)}),come(sugar,'5',one)],['shop',one,await note('shop',one,'DN-2'),come(milk,'6',one,{lot_code:'M-2',expiry_date:day(5)})],
      ['shop2',two,await note('shop2',two,'DN-3'),come(milk,'4',two,{lot_code:'M-1',expiry_date:day(30)})]]){const r=await receive(who,s,id,...l);assert.equal(r.status,200,JSON.stringify(r.body));}

    // ======================================================================== the lots
    const lots=(who='head',scope=A.R,input={})=>read(who,'lots',input,scope),lot=async(code,who,scope)=>(await lots(who,scope)).rows.find(l=>l.lot_code===code);
    const all=await lots();
    assert.deepEqual([all.may,all.next_after,all.sheets,all.requests],[{correct:true},null,[],[]]);
    assert.deepEqual(all.rows.filter(l=>l.lot_code!=='E-1').map(l=>[l.lot_code,l.item_label,l.base_unit,l.expiry_date,l.expired,l.expiry_required,l.quantity,l.places.map(p=>[p.site_label,p.quantity]),l.dates.map(d=>[d.expiry_date,d.reason])]),
      [['M-2',MILK,'kg',day(5),false,true,'6',[['Synthetic ONE','6']],[[day(5),null]]],['M-1',MILK,'kg',day(30),false,true,'14',[['Synthetic ONE','10'],['Synthetic TWO','4']],[[day(30),null]]]],'newest first; one lot may lie at two shops');
    assert.equal((await lots('maker')).rows.length,3,'the Owner reads');assert.deepEqual((await lots('maker')).may,{correct:false});
    assert.deepEqual((await lots('head',A.R,{after_lot_id:all.rows[0].lot_id})).rows.map(l=>l.lot_code),['M-1','E-1']);
    for(const [who,s,codes] of [['shop',one,['M-2','M-1','E-1']],['shop2',two,['M-1']]]){const page=await lots(who,s.scope);assert.deepEqual([page.may,page.rows.map(l=>l.lot_code)],[{correct:false},codes]);
      assert.ok(page.rows.every(l=>!('quantity' in l)&&l.places.length===1&&!('quantity' in l.places[0])),'who counts there does not read what the books hold');}
    await closed(['shop2'],'lots',{},one.scope);await closed(['shop','buyer','nobody','outsider'],'lots',{},A.R);await closed(['nobody'],'lots',{},one.scope);
    assert.equal((await call('head','lots',{after_lot_id:randomUUID()})).status,422);
    assert.equal((await call('shop2','lots',{after_lot_id:all.rows[0].lot_id},two.scope)).status,422);   // a lot of another shop is no lot here

    // ======================================================================== counted: each lot is a row of its own
    const sheet=async(who,s,sheet_kind,sheet_no)=>{const q={sheet_kind,sheet_no},{intent_id}=await done(who,'open_stock_sheet',{...q,expires_at:until()},s.scope);return (await done(who,'register_stock_sheet',{intent_id,...q,captured_at:now(-1000)},s.scope)).artifact_id;};
    const shelf=(await read('shop','stock_places',{location_id:one.place},one.scope)).rows;
    assert.deepEqual(shelf.map(r=>[r.item_label,r.lot_code,r.expiry_date]).sort((x,y)=>String(x)<String(y)?-1:1),[['Synthetic eggs','E-1',null],[MILK,'M-1',day(30)],[MILK,'M-2',day(5)],['Synthetic sugar',null,null]]);
    const m2=shelf.find(r=>r.lot_code==='M-2');
    const count_id=(await done('shop','b04_record_count',{location_id:one.place,snapshot_at:now(),observations:[{account_id:m2.account_id,uom_id:kg,observed_qty:'5'}],sheet_id:await sheet('shop',one,'COUNT','C-1')},one.scope)).result_id;
    const [found]=(await read('checker','stock_counts',{count_id},A.R)).rows;assert.deepEqual([found.item_label,found.lot_code,found.expiry_date,found.difference],[MILK,'M-2',day(5),'-1']);

    // ======================================================================== the date of M-1 was typed wrongly
    const wrong=await lot('M-1'),paper=await sheet('head',one,'LOT_DATE','LD-1');
    assert.deepEqual((await lots()).sheets.map(x=>[x.sheet_id,x.sheet_no,x.site_label]),[[paper,'LD-1','Synthetic ONE']]);
    assert.deepEqual([(await lots('shop',one.scope)).sheets.map(x=>x.sheet_id),(await lots('shop2',two.scope)).sheets],[[paper],[]],'the paper of one shop waits at that shop only');
    const q={lot_id:wrong.lot_id,current_expiry_date:wrong.expiry_date,expiry_date:day(3),reason:'Synthetic: the label says another month',sheet_id:paper};
    const ask=(who,over={},k)=>send(who,'request_lot_expiry',{...q,valid_until:until(),...over},A.R,k),finish=(who,review_id,over={},k)=>send(who,'correct_lot_expiry',{...q,...over,review_id},A.R,k);
    await quiet(async()=>{
      for(const bad of [{expiry_date:'soon'},{expiry_date:'2027-02-29'},{lot_id:'M-1'},{reason:''},{sheet_id:null}])assert.equal((await ask('head',bad)).status,400,JSON.stringify(bad));
      for(const who of ['shop','buyer','nobody','outsider']){assert.equal((await ask(who)).status,403,who);assert.equal((await finish(who,randomUUID())).status,403,who);}
      assert.notEqual((await finish('head',randomUUID())).status,200,'not without an approval');
    });
    const {request_id}=await done('head','request_lot_expiry',{...q,valid_until:until()},A.R),mine=async id=>(await lots()).requests.find(r=>r.request_id===id);
    const waiting=await mine(request_id);assert.deepEqual([waiting.state,waiting.mine,waiting.review_id,waiting.item_label,waiting.lot_code,waiting.current_expiry_date,waiting.expiry_date,waiting.reason,waiting.sheet_id,waiting.date_changed],
      ['SUBMITTED',true,null,MILK,'M-1',day(30),day(3),q.reason,paper,false]);
    // who approves reads the goods, the lot, both dates and the number on the paper
    const subject=(await read('rev1','review_subject',{request_id},A.R)),named=k=>subject.names.find(x=>x.kind===k);
    assert.deepEqual([subject.document.current_expiry_date,subject.document.expiry_date,named('LOT').label,named('LOT').lot_code,named('LOT').expiry_date,named('DOCUMENT').paper_no],[day(30),day(3),MILK,'M-1',day(30),'LD-1']);
    for(const who of ['rev1','rev2'])assert.equal((await reviewBy(who,request_id)).status,200);
    // K-195 (5): who approved may not approve any more, so it is asked for again. FIXTURE: the right is ended by hand, and put back
    const votes=at=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const r=await tx`UPDATE iam.authority_grant SET revoked_at=${at} WHERE tenant_id=${A.T} AND action_key='ReviewAction' AND membership_id=${A.m.rev2}`;assert.ok(r.count>0);});
    await votes(new Date());const gone=await mine(request_id);assert.deepEqual([gone.state,gone.review_id],['ASK_AGAIN',null]);await votes(null);
    const ready=await mine(request_id);assert.equal(ready.state,'APPROVED');assert.ok(ready.review_id);
    // a second request for the same lot, asked beside the first one
    await quiet(async()=>{assert.notEqual((await finish('head',ready.review_id,{expiry_date:day(4)})).status,200,'exactly what was approved');assert.notEqual((await finish('head',ready.review_id,{reason:'Synthetic: another'})).status,200);});
    const k=key('fix'),out=await finish('head',ready.review_id,{},k);assert.equal(out.status,200,JSON.stringify(out.body));
    assert.equal((await finish('head',ready.review_id,{},k)).body.status,'REPLAYED');
    const right=await lot('M-1');assert.deepEqual([right.expiry_date,right.dates.map(d=>[d.expiry_date,d.reason]),right.quantity],[day(3),[[day(30),null],[day(3),q.reason]],'14'],'both dates stay; no goods moved');
    assert.deepEqual([(await lots()).requests,(await lots()).sheets],[[],[]],'carried out; the paper is used');
    assert.ok(!(await read('head','stock_places',{},A.R)).sheets.some(x=>x.sheet_id===paper),'and it waits nowhere else');
    assert.equal((await read('shop','stock_places',{location_id:one.place},one.scope)).rows.find(r=>r.lot_code==='M-1').expiry_date,day(3));

    // ======================================================================== a date that is a must is not taken away; a request that another correction overtook says so
    const over={current_expiry_date:day(3),expiry_date:day(9),reason:'Synthetic: read again',sheet_id:await sheet('head',two,'LOT_DATE','LD-2')};
    const second=(await done('head','request_lot_expiry',{...q,...over,valid_until:until()},A.R)).request_id;for(const who of ['rev1','rev2'])assert.equal((await reviewBy(who,second)).status,200);
    const {expiry_date:_,...none}={...q,...over,reason:'Synthetic: no date on it',sheet_id:await sheet('head',one,'LOT_DATE','LD-3')};
    assert.equal(right.expiry_required,true);
    const third=(await done('head','request_lot_expiry',{...none,valid_until:until()},A.R)).request_id;for(const who of ['rev1','rev2'])assert.equal((await reviewBy(who,third)).status,200);
    assert.deepEqual((await lots()).requests.map(r=>[r.request_id,r.expiry_date]),[[third,null]],'the newest request of the lot');
    await quiet(async()=>refused(send('head','correct_lot_expiry',{...none,review_id:(await mine(third)).review_id},A.R),422,'lot_expiry_required'));
    const review2=(await admin`SELECT id FROM pol.review_decision WHERE tenant_id=${A.T} AND request_id=${second} AND decision='APPROVE' ORDER BY reviewed_at DESC LIMIT 1`)[0].id;
    await done('head','correct_lot_expiry',{...q,...over,review_id:review2},A.R);
    assert.deepEqual([(await lot('M-1')).expiry_date,(await mine(third)).date_changed],[day(9),true]);

    // ======================================================================== goods are good on their last day (166), by the calendar of the business
    const [{today}]=await admin`SELECT api._business_day(${A.T}::uuid,${bakery.id}::uuid,now())::text today`;
    assert.equal((await receive('shop2',two,await note('shop2',two,'DN-4'),come(milk,'1',two,{lot_code:'M-0',expiry_date:today}))).status,200);
    assert.deepEqual([(await lot('M-0')).expiry_date,(await lot('M-0')).expired],[today,false]);
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE inv.stock_lot SET expiry_date=expiry_date-1 WHERE tenant_id=${A.T} AND lot_code='M-0'`;});
    assert.equal((await lot('M-0')).expired,true,'the day after');

    // ======================================================================== the milk of M-0 is past its date and thrown away: of this lot, and no other
    await done('accountant','set_account_role',{entity_id:entity,role_key:'STOCK_WASTE',account_id:account['5100'],expected_revision:0,effective_from:now(-2000)},leaf);
    const old=await lot('M-0'),m1=await lot('M-1'),bin={item_id:items[MILK],lot_id:old.lot_id,uom_id:kg,location_id:two.place,qty:'1',disposition_kind:'EXPIRED',reason:'Synthetic: past its date',sheet_id:await sheet('head',two,'WASTE','W-1')};
    const throwOut=(over={})=>send('head','request_waste_approval',{...bin,approved_limit:'10',valid_until:until(),...over}),page=()=>read('head','stock_places',{},A.R);
    assert.deepEqual([(await page()).waste_by_lot,(await read('shop','stock_places',{},one.scope)).waste_by_lot],[true,true]);
    await quiet(async()=>{
      const {lot_id:_,...loose}=bin;await refused(send('head','request_waste_approval',{...loose,approved_limit:'10',valid_until:until()}),422,'stock_lot_required');
      await refused(throwOut({lot_id:m1.lot_id}),422,'disposition_lot_not_expired');
      await refused(throwOut({lot_id:randomUUID()}),422,'stock_lot_unknown');
      await refused(throwOut({item_id:items['Synthetic eggs']}),422,'stock_lot_of_another_item');
      for(const lot_id of ['M-0',null,7])assert.equal((await throwOut({lot_id})).status,400,String(lot_id));
      await refused(send('head','b04_record_disposition',bin),409,'DISPOSITION_APPROVAL_HELD');
    });
    const {approval_request_id}=(await throwOut()).body.receipt,shown=async()=>(await page()).requests.map(r=>[r.request_id,r.state,r.can_finish,r.item_label,r.lot_code,r.expiry_date,r.waste]);
    const yesterday=old.expiry_date;
    assert.deepEqual(await shown(),[[approval_request_id,'SUBMITTED',false,MILK,'M-0',yesterday,bin]]);
    const told=(await read('rev1','review_subject',{request_id:approval_request_id},A.R)),which=told.names.find(x=>x.kind==='LOT');
    assert.deepEqual([told.document.lot_id,which.label,which.lot_code,which.expiry_date],[bin.lot_id,MILK,'M-0',yesterday],'who approves reads which lot');
    for(const who of ['rev1','rev2'])assert.equal((await reviewBy(who,approval_request_id)).status,200);
    await quiet(async()=>refused(send('head','b04_record_disposition',{...bin,lot_id:m1.lot_id,disposition_kind:'DAMAGED'}),409,'DISPOSITION_APPROVAL_HELD'));
    const [finishing]=(await page()).requests;assert.equal(finishing.can_finish,true);
    const before=(await lot('M-1')).quantity;await done('head','b04_record_disposition',finishing.waste,A.R);
    assert.deepEqual([(await lot('M-0')).quantity,(await lot('M-1')).quantity,(await page()).requests],['0',before,[]],'the goods left their own lot');
    process.stdout.write(JSON.stringify({receipt:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
