// E4 (#172, #176; Center K-144, K-149): account roles, the purchase order, the goods receipt and the reversal of a stock movement on the
// screens B17, B18, S07 and B30 (Center D-05). Throwaway synthetic database only; the restricted application login. Everything a person does
// goes through the production route. Checked here:
//   * SetAccountRole: the read gives the revision the command asks for; a business's own account, back to the default, a change with a later day;
//   * the order: the approval is asked for the server's own digest; two reviewers; the same order is given once, another one is not covered;
//   * who receives goods sees the open orders of his legal entity without any price, the places and the notes of his site only;
//   * the delivery note: opened, registered and used once; each step sent again replays; a receipt above the order needs its own approval;
//   * the receipts and the movements list what the engine wrote; a page stays on its snapshot;
//   * a movement is reversed after two reviews, once; the order is open again, the stock is gone, the ledger balances;
//   * every read: the Owner, the exact grant, and nobody else; another tenant; HELD without the live synthetic marker; refusals write nothing.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validOrderLines,validReceiptLines} from '../src/ops-purchasing.ts';
import {isUuid} from '../src/contract.ts';
import {validReport} from '../web/app-main.js';

const GROUPS={account_roles:['account_roles',['set_account_role','request_account_role_change']],
  purchase_orders:['b04_purchase',['request_purchase_approval','b04_authorize_purchase','open_delivery_note','register_delivery_note','request_receipt_approval','b04_record_receipt_evidence']],
  stock_movements:['b04_stock',['request_stock_reversal','b04_reverse_stock_movement']]};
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
  test('The lines of an order and of a receipt are whole, exact and nothing else',()=>{
    const id=randomUUID(),line={line_key:'1',item_id:id,uom_id:id,qty:'1.5',unit_price:'10.25'};
    const got={po_line_id:id,uom_id:id,location_id:id,qty_received:'1',condition:'ACCEPTED'};
    assert.ok(validOrderLines([line,{...line,line_key:'2'}],isUuid)&&validReceiptLines([got,got],isUuid));
    for(const bad of [[],null,{},[null],[[]],Array(1001).fill(line),[line,line],[{...line,note:'x'}],[{...line,qty:1}],[{...line,qty:'0'}],[{...line,qty:'0.0'}],[{...line,qty:'01'}],[{...line,qty:'-1'}],[{...line,qty:'1e3'}],
      [{...line,qty:'1.1234567890123'}],[{...line,unit_price:'0'}],[{...line,unit_price:'1.123456789'}],[{...line,item_id:'x'}],[{...line,uom_id:'x'}],[{...line,line_key:'a b'}],[{...line,line_key:''}]])
      assert.equal(validOrderLines(bad,isUuid),false,JSON.stringify(bad)?.slice(0,90));
    for(const bad of [[],[{...got,condition:'LOST'}],[{...got,condition:null}],[{...got,qty_received:'0'}],[{...got,qty_received:2}],[{...got,lot_code:null}],[{...got,expiry_date:'2030-01-31'}],[{...got,location_id:null}],[{...got,po_line_id:'x'}],[{...got,uom_id:''}]])
      assert.equal(validReceiptLines(bad,isUuid),false,JSON.stringify(bad));
  });
  test('Goods are ordered, received above and within the order and taken back, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-receipt-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_receipt')
        psql(run_pg.migration_sql(Path('migrations')),db='app_receipt')
        subprocess.run(['node','tests/app-goods-receipt.test.mjs',str(sock),'app_receipt'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.receipt,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','buyer','buyer2','shop','shop2','head','accountant','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('gr',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['AuthorizePurchase']);          // a receipt above the order goes by the default approval (132): one other person
    for(const action of ['ReverseStockMovement','SetAccountRole'])      // the kind of an action in a workspace: K-158 (2)
      await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,${action}::text,'NONMONETARY'::text)`);
    const entity=await fixture.entity(),entity2=await fixture.entity('Synthetic Second Ltd');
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
    const leaf=randomUUID(),leaf2=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-receipt',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-receipt',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    for(const [scope,e] of [[leaf,entity],[leaf2,entity2]])
      await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${scope},${A.T},'ENTITY',${e},now()-interval '1 day')`;
    const newBusiness=async(name,e)=>{const id=randomUUID(),scope=randomUUID();
      await admin.begin(async tx=>{
        await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${id},${A.T},1,now(),now(),${name},${profile},'ACTIVE',${'setup-'+id.slice(0,8)})`;
        await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${id},${e},'2025-01-01T00:00:00Z',NULL)`;
        await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${scope},${A.T},'BUSINESS',${e},${id},'2025-01-01T00:00:00Z',NULL)`;});
      return {id,scope};};
    const bakery=await newBusiness('Synthetic bakery',entity),cafe=await newBusiness('Synthetic cafe',entity),far=await newBusiness('Synthetic far',entity2);
    for(const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty'])await A.grant('owner',action);
    const newSite=async(b,code)=>{const {site_id:id}=await done('owner','create_site',{business_id:b.id,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      await done('owner','configure_location',{site_id:id,location_code:'STORE-'+code,location_kind:'STORE',effective_from:now()});
      const [{scope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${id}`,[{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${id}`;
      return {id,scope,place};};
    const one=await newSite(bakery,'ONE'),two=await newSite(bakery,'TWO'),afar=await newSite(far,'FAR');
    const [{id:kg}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`;
    const items={};
    for(const name of ['Synthetic flour','Synthetic sugar'])items[name]=(await done('owner','register_item',{item_name:name,item_kind:'GOODS',base_uom_id:kg})).item_id;
    const [{n}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'139') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
    for(const b of [bakery,far]){await grantAt('owner','SetBusinessItemProfile',b.scope);
      for(const id of Object.values(items))
        await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:b.id,item_id:id,expected_revision:0,
          effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
          accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg})},${key('p')})`);}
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
    for(const action of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence'])
      for(const [who,s] of [['shop',one],['shop2',two],['head',one]])await grantAt(who,action,s.scope);
    for(const action of ['RecordReceiptEvidence','ReverseStockMovement'])await A.grant('head',action);
    await grantAt('nobody','RegisterItem',one.scope);
    for(const action of ['AuthorizePurchase','RecordReceiptEvidence','ReverseStockMovement','SetAccountRole'])await B.grant('outsider',action);
    await new Promise(resolve=>setTimeout(resolve,1200));     // the item profiles are in force

    const reviewBy=async(who,request_id,seenBy=who)=>{const r=(await read(seenBy,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return send(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    // ======================================================================== account roles
    const roles=(who='accountant',input={entity_id:entity},scope=leaf)=>read(who,'account_roles',input,scope);
    const empty=await roles();
    assert.deepEqual([empty.rows,empty.accounts.map(a=>[a.account_code,a.account_kind]),empty.businesses.map(b=>b.business_label)],
      [[],[['1300','ASSET'],['1310','ASSET'],['2100','LIABILITY'],['5100','EXPENSE']],['Synthetic bakery','Synthetic cafe']]);
    const set=(role_key,account_id,expected_revision,over={})=>({entity_id:entity,role_key,account_id,expected_revision,effective_from:now(),...over});
    await quiet(async()=>{
      for(const bad of [{account_id:undefined},{account_id:''},{role_key:'STOCK'},{expected_revision:'0'}]){const q={...set('INVENTORY',account['1300'],0),...bad};if(q.account_id===undefined)delete q.account_id;
        assert.equal((await send('accountant','set_account_role',q,leaf)).status,400,JSON.stringify(bad));}
      await refused(send('accountant','set_account_role',set('INVENTORY',account['2100'],0),leaf),422,'account_role_account_kind');
      await refused(send('accountant','set_account_role',set('INVENTORY',null,0),leaf),422,'account_role_default_needs_account');
      for(const who of ['buyer','nobody'])assert.equal((await send(who,'set_account_role',set('INVENTORY',account['1300'],0),leaf)).status,403,who);
    });
    // the first default may start a moment ago (124), so goods can be received at once
    const rk=key('role'),firstRole=set('INVENTORY',account['1300'],0,{effective_from:now(-2000)});
    assert.equal((await done('accountant','set_account_role',firstRole,leaf,rk)).revision,'1');
    assert.equal((await send('accountant','set_account_role',firstRole,leaf,rk)).body.status,'REPLAYED');
    await done('accountant','set_account_role',set('GOODS_RECEIVED_NOT_INVOICED',account['2100'],0,{effective_from:now(-2000)}),leaf);
    await closed(['accountant'],'account_roles',{entity_id:entity},A.R);
    // A business's own account beside the entity's, and every later change, needs other people (C-312): asked for at the root, approved by two,
    // carried out by the person who asked, with exactly the fields that were approved.
    const own=set('INVENTORY',account['1310'],0,{business_id:cafe.id,effective_from:now(5000)});
    await quiet(async()=>{
      await refused(send('accountant','set_account_role',own,leaf),409,'ACCOUNT_ROLE_CHANGE_NEEDS_REVIEW');
      assert.equal((await send('accountant','request_account_role_change',{...own,reason:'Synthetic: own store account',valid_until:until()},A.R)).status,403,'the grant at the entity does not ask');
    });
    await A.grant('accountant','SetAccountRole');
    const ownAsked=async()=>(await roles()).requests.find(r=>r.business_id===cafe.id);
    const change=async(q,reason)=>{const {request_id}=await done('accountant','request_account_role_change',{...q,reason,valid_until:until()},A.R);
      assert.deepEqual([(await ownAsked()).request_id,(await ownAsked()).mine,(await ownAsked()).review_id],[request_id,true,null]);
      assert.equal((await reviewBy('rev1',request_id)).status,200);assert.equal((await ownAsked()).review_id,null,'one of two is not an approval');
      assert.equal((await reviewBy('rev2',request_id)).status,200);
      const r=await ownAsked();assert.deepEqual([r.state,typeof r.review_id],['APPROVED','string']);
      const fields={entity_id:entity};for(const k of ['business_id','role_key','account_id','expected_revision','effective_from','review_id'])fields[k]=r[k];
      return fields;};
    const agreed=await change(own,'Synthetic: own store account');
    assert.deepEqual({...agreed,review_id:undefined},{...own,review_id:undefined},'the read gives back exactly what was asked');
    assert.equal((await roles('maker',{entity_id:entity},A.R)).requests[0].mine,false);
    await quiet(async()=>{
      assert.notEqual((await send('accountant','set_account_role',{...agreed,account_id:account['1300']},leaf)).status,200,'another account was not approved');
      await refused(send('accountant','set_account_role',{...agreed,review_id:randomUUID()},leaf),422,'account_role_review_unknown');
    });
    const ak=key('own');
    assert.equal((await done('accountant','set_account_role',agreed,leaf,ak)).revision,'1');
    assert.equal((await send('accountant','set_account_role',agreed,leaf,ak)).body.status,'REPLAYED');
    assert.equal(await ownAsked(),undefined,'what was carried out is no open request');
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(own.effective_from)-Date.now()+100)));
    await refused(send('accountant','set_account_role',set('INVENTORY',account['1310'],0,{business_id:cafe.id,effective_from:now(400)}),leaf),422,'account_role_revision_conflict');
    const later=now(86400000);
    await done('accountant','set_account_role',await change(set('INVENTORY',null,1,{business_id:cafe.id,effective_from:later}),'Synthetic: back to the default'),leaf);
    const shown=(await roles()).rows.map(r=>[r.business_label,r.role_key,r.revision,r.account_code,r.next&&[r.next.account_code,Date.parse(r.next.effective_from)]]);
    assert.deepEqual(shown,[[null,'GOODS_RECEIVED_NOT_INVOICED',1,'2100',null],[null,'INVENTORY',1,'1300',null],['Synthetic cafe','INVENTORY',2,'1310',[null,Date.parse(later)]]]);
    assert.deepEqual((await roles('maker',{entity_id:entity},A.R)).rows.length,3);              // the Owner, at the root
    await closed(['buyer','shop','outsider'],'account_roles',{entity_id:entity},leaf);
    await closed(['accountant'],'account_roles',{entity_id:entity2},leaf);
    await closed(['maker'],'account_roles',{entity_id:entity2},leaf);
    await closed(['maker'],'account_roles',{entity_id:randomUUID()},A.R);

    // ======================================================================== the order
    const line=(line_key,item,qty,unit_price)=>({line_key,item_id:items[item],uom_id:kg,qty,unit_price});
    const wanted={entity_id:entity,supplier_id:supplier,currency:'XTS',approved_limit:'6000',lines:[line('a','Synthetic flour','100','50'),line('b','Synthetic sugar','2.5','90.5')]};
    const approve=async id=>{for(const who of ['rev1','rev2'])assert.equal((await reviewBy(who,id)).status,200,who);};
    await quiet(async()=>{
      await refused(send('buyer','b04_authorize_purchase',wanted),409,'APPROVAL_INVALID');
      await refused(send('buyer','request_purchase_approval',{...wanted,approved_limit:'5226.24',valid_until:until()}),422,'purchase_limit_below_total');
      for(const who of ['shop','rev1'])assert.equal((await send(who,'request_purchase_approval',{...wanted,valid_until:until()})).status,403,who);
      for(const bad of [{amount:'1'},{lines:[]},{currency:undefined}])assert.equal((await send('buyer','request_purchase_approval',{...wanted,valid_until:until(),...bad})).status,400);
    });
    const asking={...wanted,valid_until:until()},onceKey=key('ask'),ask=await done('buyer','request_purchase_approval',asking,A.R,onceKey);
    const open_=async(who='buyer',input={},scope=A.R)=>(await read(who,'purchase_orders',input,scope)).requests;
    await quiet(async()=>{const x=await send('buyer','request_purchase_approval',asking,A.R,onceKey);assert.deepEqual([x.body.status,x.body.receipt.approval_request_id],['REPLAYED',ask.approval_request_id]);
      assert.notEqual((await send('buyer','request_purchase_approval',{...asking,approved_limit:'6001'},A.R,onceKey)).status,200,'one key, one request');});
    // ---- what was asked is kept (134) and read back by who asked and who may vote, by nobody else (138), except the Owner (154; the workspace was set up for maker)
    const subject=(who,request_id,scope=A.R)=>read(who,'review_subject',{request_id},scope);
    assert.deepEqual((await open_()).map(r=>[r.request_id,r.state,r.mine,r.can_finish,r.supplier_label,r.entity_label,r.order,Date.parse(r.valid_until)]),
      [[ask.approval_request_id,'SUBMITTED',true,false,'Synthetic mill','Synthetic Trading Ltd',wanted,Date.parse(asking.valid_until)]]);
    for(const [who,mine] of [['buyer',true],['rev1',false]]){const x=await subject(who,ask.approval_request_id);
      assert.deepEqual([x.document,x.amount,x.currency,x.action_key,x.mine,x.state],[wanted,'6000','XTS','AuthorizePurchase',mine,'SUBMITTED'],who);
      assert.deepEqual(x.names.map(n=>[n.kind,n.label]),[['ENTITY','Synthetic Trading Ltd'],['ITEM','Synthetic flour'],['ITEM','Synthetic sugar'],['PARTY','Synthetic mill'],['UNIT','kg']]);}
    // K-169: the Owner reads the same document and finds the request on the page; that gives neither a vote nor the right to finish
    assert.deepEqual(await subject('maker',ask.approval_request_id),await subject('rev1',ask.approval_request_id));
    const ownersView=async(input={},scope=A.R)=>(await open_('maker',input,scope)).map(r=>[r.request_id,r.state,r.mine,r.can_finish]);
    assert.deepEqual((await open_('maker')).map(r=>[r.request_id,r.state,r.mine,r.can_finish,r.order]),[[ask.approval_request_id,'SUBMITTED',false,false,wanted]]);
    await quiet(async()=>assert.equal((await reviewBy('maker',ask.approval_request_id)).status,403,'reading gives no vote'));
    await closed(['maker'],'review_subject',{request_id:ask.approval_request_id},leaf);await closed(['maker'],'review_subject',{request_id:randomUUID()},A.R);
    await closed(['shop','head','accountant','nobody','outsider'],'review_subject',{request_id:ask.approval_request_id},A.R);
    await closed(['rev1'],'review_subject',{request_id:randomUUID()},A.R);await closed(['rev1'],'review_subject',{request_id:ask.approval_request_id},leaf);
    for(const input of [{},{request_id:null}])assert.equal((await call('rev1','review_subject',input)).status,400);
    await A.grant('buyer2','AuthorizePurchase');
    assert.deepEqual(await open_('buyer2'),[],'another buyer who neither asked nor may vote');
    await closed(['buyer2'],'review_subject',{request_id:ask.approval_request_id},A.R);
    assert.notEqual((await reviewBy('buyer',ask.approval_request_id,'rev1')).status,200,'the requester cannot review');
    assert.equal((await reviewBy('rev1',ask.approval_request_id)).status,200);
    await quiet(async()=>refused(send('buyer','b04_authorize_purchase',wanted),409,'APPROVAL_INVALID'));
    assert.equal((await reviewBy('rev2',ask.approval_request_id)).status,200);
    await quiet(async()=>{
      await refused(send('buyer','b04_authorize_purchase',{...wanted,lines:[wanted.lines[0],line('b','Synthetic sugar','3','90.5')]}),409,'APPROVAL_INVALID');
      await refused(send('rev1','b04_authorize_purchase',wanted),403,undefined);
    });
    // asked twice: both can be approved, one order comes of it
    const twin=await done('buyer','request_purchase_approval',{...wanted,valid_until:until()});
    assert.deepEqual((await open_()).map(r=>r.request_id),[twin.approval_request_id,ask.approval_request_id]);
    await approve(twin.approval_request_id);
    assert.deepEqual((await open_()).map(r=>[r.state,r.can_finish]),[['APPROVED',true],['APPROVED',true]]);
    assert.deepEqual(await ownersView(),[twin,ask].map(x=>[x.approval_request_id,'APPROVED',false,false]),'the Owner holds no AuthorizePurchase');
    await quiet(async()=>assert.equal((await send('maker','b04_authorize_purchase',wanted)).status,403));
    assert.deepEqual([ask.amount,ask.currency,ask.action_key,ask.state],['6000','XTS','AuthorizePurchase','SUBMITTED']);
    // ---- the page was opened again: the approved order is finished with what the read gives, and then it is not open any more
    const finish=(await open_()).find(r=>r.request_id===ask.approval_request_id);
    assert.deepEqual([finish.state,finish.can_finish],['APPROVED',true]);
    const life=Date.parse(finish.valid_until)-Date.now();assert.ok(life>0&&life!==Date.parse(asking.valid_until)-Date.now());
    const ok=key('order'),ordered=await done('buyer','b04_authorize_purchase',finish.order,A.R,ok),po=ordered.result_id;
    assert.deepEqual(await open_(),[],'used, and its twin leads nowhere');
    const again=await send('buyer','b04_authorize_purchase',wanted,A.R,ok);
    assert.deepEqual([again.body.status,again.body.receipt.result_id],['REPLAYED',po]);
    await quiet(async()=>refused(send('buyer','b04_authorize_purchase',wanted),409,'APPROVAL_INVALID'));

    // ---- who sees which order, and who sees money
    const list=(await read('buyer','purchase_orders',{})).rows;
    assert.deepEqual(list.map(r=>[r.po_id,r.order_code,r.state,r.supplier_label,r.entity_label,r.total,r.approved_limit,r.currency]),
      [[po,'PO-000001','ORDERED','Synthetic mill','Synthetic Trading Ltd','5226.25','6000','XTS']]);
    assert.deepEqual((await read('maker','purchase_orders',{})).rows,list);
    const money=/price|total|limit|currency|value|amount/;
    const noMoney=v=>assert.doesNotMatch(JSON.stringify(v),money);
    for(const [who,scope] of [['shop',one.scope],['shop2',two.scope],['head',A.R]]){const x=await read(who,'purchase_orders',{},scope);assert.equal(x.rows.length,1);noMoney(x);noMoney(await read(who,'purchase_orders',{po_id:po},scope));}
    await closed(['nobody','buyer','outsider','rev1'],'purchase_orders',{},one.scope);
    await closed(['shop'],'purchase_orders',{},two.scope);await closed(['shop','nobody','outsider'],'purchase_orders',{},A.R);
    await closed(['head'],'purchase_orders',{},bakery.scope);
    const detail=await read('buyer','purchase_orders',{po_id:po});
    assert.deepEqual(detail.rows.map(r=>[r.line_no,r.item_label,r.unit,r.base_unit,r.ordered,r.received,r.remaining,r.unit_price]),
      [[1,'Synthetic flour','kg','kg','100','0','100','50'],[2,'Synthetic sugar','kg','kg','2.5','0','2.5','90.5']]);
    assert.deepEqual([detail.total,detail.places],['5226.25',[]]);
    assert.deepEqual((await read('shop','purchase_orders',{po_id:po},one.scope)).places.map(p=>[p.location_id,p.location_code]),[[one.place,'STORE-ONE']]);
    assert.deepEqual((await read('maker','purchase_orders',{},afar.scope)).rows,[],'another legal entity');
    await refused(call('maker','purchase_orders',{po_id:po},afar.scope),422,'purchase_order_unknown');
    await refused(call('maker','purchase_orders',{after_po_id:po},afar.scope),422,'purchase_order_unknown');
    assert.equal((await call('buyer','purchase_orders',{po_id:po,after_po_id:po})).status,422);

    // ======================================================================== the delivery note and the receipt
    const [flour,sugar]=detail.rows.map(r=>r.po_line_id);
    const open=(who,s,note_no,k)=>send(who,'open_delivery_note',{po_id:po,note_no,expires_at:until()},s.scope,k);
    const note=async(who,s,note_no)=>{const {intent_id}=(await open(who,s,note_no)).body.receipt;
      return (await done(who,'register_delivery_note',{intent_id,po_id:po,note_no,captured_at:now(-200)},s.scope)).artifact_id;};
    const intent={po_id:po,note_no:'DN-1',expires_at:until()},ik=key('note');
    const opened=await done('shop','open_delivery_note',intent,one.scope,ik);
    assert.equal((await send('shop','open_delivery_note',intent,one.scope,ik)).body.receipt.intent_id,opened.intent_id);
    const document={intent_id:opened.intent_id,po_id:po,note_no:'DN-1',captured_at:now(-200)},dk=key('doc');
    await quiet(async()=>{
      await refused(send('shop','register_delivery_note',{...document,note_no:'DN-2'},one.scope),422,'evidence_intent_digest_mismatch');
      for(const who of ['buyer','shop2'])assert.equal((await send(who,'register_delivery_note',document,one.scope)).status,403,who);
      assert.equal((await send('shop','open_delivery_note',{...intent,note_no:'two words'},one.scope)).status,400);
      assert.equal((await send('nobody','open_delivery_note',intent,one.scope)).status,403);
    });
    const note1=(await done('shop','register_delivery_note',document,one.scope,dk)).artifact_id;
    const twice=await send('shop','register_delivery_note',document,one.scope,dk);
    assert.deepEqual([twice.body.status,twice.body.receipt.artifact_id],['REPLAYED',note1]);
    const waiting=async(who,scope)=>(await read(who,'purchase_orders',{po_id:po},scope)).notes.map(x=>[x.note_id,x.note_no,x.site_label]);
    assert.deepEqual(await waiting('shop',one.scope),[[note1,'DN-1','Synthetic ONE']]);
    assert.deepEqual(await waiting('buyer',A.R),[[note1,'DN-1','Synthetic ONE']]);
    assert.deepEqual(await waiting('shop2',two.scope),[],'only the notes of the own site');
    const got=(po_line_id,qty_received,over={})=>({po_line_id,qty_received,uom_id:kg,location_id:one.place,condition:'ACCEPTED',...over});
    const arrival={po_id:po,note_id:note1,actual_at:now(-100),receipt_lines:[got(flour,'60'),got(flour,'1',{condition:'DAMAGED'}),got(sugar,'2.5')]};
    await quiet(async()=>{
      for(const who of ['buyer','shop2','nobody'])assert.equal((await send(who,'b04_record_receipt_evidence',arrival,one.scope)).status,403,who);
      await refused(send('shop','b04_record_receipt_evidence',{...arrival,receipt_lines:[got(flour,'1',{location_id:two.place})]},one.scope),422,'receipt_location_unknown');
      await refused(send('head','request_receipt_approval',{...arrival,valid_until:until()}),422,'receipt_needs_no_approval');
      assert.equal((await send('shop','b04_record_receipt_evidence',{...arrival,evidence_ids:[note1]},one.scope)).status,400);
    });
    const gk=key('receipt'),first=await done('shop','b04_record_receipt_evidence',arrival,one.scope,gk);
    assert.deepEqual([(await send('shop','b04_record_receipt_evidence',arrival,one.scope,gk)).body.status,await waiting('shop',one.scope)],['REPLAYED',[]]);
    await quiet(async()=>refused(send('shop','b04_record_receipt_evidence',arrival,one.scope),409,'receipt_note_already_used'));
    const progress=async()=>{const d=await read('shop','purchase_orders',{po_id:po},one.scope);return [d.state,...d.rows.map(r=>r.received+'/'+r.remaining)];};
    assert.deepEqual(await progress(),['PART_RECEIVED','60/40','2.5/0']);

    // ---- more than was ordered: held, asked for by who may at the root, approved, received
    const note2=await note('head',one,'DN-2'),above={po_id:po,note_id:note2,actual_at:now(-50),receipt_lines:[got(flour,'41')]};
    await quiet(async()=>{
      await refused(send('head','b04_record_receipt_evidence',above,one.scope),409,'RECEIPT_ABOVE_ORDER_HELD');
      assert.equal((await send('shop','request_receipt_approval',{...above,valid_until:until()})).status,403);
    });
    const more=await done('head','request_receipt_approval',{...above,valid_until:until()});
    assert.deepEqual([more.amount,more.action_key],['2050','RecordReceiptEvidence']);
    for(const scope of [A.R,one.scope])assert.deepEqual((await open_('head',{po_id:po},scope)).map(r=>[r.request_id,r.state,r.mine,r.can_finish,r.site_label,r.note_no,r.receipt]),
      [[more.approval_request_id,'SUBMITTED',true,false,'Synthetic ONE','DN-2',above]]);
    noMoney(await read('head','purchase_orders',{po_id:po},one.scope));
    assert.deepEqual(await open_('shop',{po_id:po},one.scope),[]);assert.deepEqual(await open_('buyer',{po_id:po}),[]);
    await grantAt('head','RecordReceiptEvidence',two.scope);assert.deepEqual(await open_('head',{po_id:po},two.scope),[],'the note of another site');
    const goods=await subject('rev1',more.approval_request_id);
    assert.deepEqual(goods.names.filter(n=>['ORDER','ORDER_LINE','LOCATION','DOCUMENT'].includes(n.kind)).map(n=>[n.kind,n.label,n.ordered??n.supplier_label??n.document_kind??n.kind,n.unit_price]),
      [['DOCUMENT',null,'GOODS_RECEIPT_NOTE',undefined],['LOCATION','Synthetic ONE / STORE-ONE','LOCATION',undefined],['ORDER','PO-000001','Synthetic mill',undefined],['ORDER_LINE','Synthetic flour','100','50']]);
    assert.ok((await subject('head',more.approval_request_id)).names.every(n=>n.unit_price===undefined),'no price for who asked and sees none on the order');
    assert.equal((await reviewBy('rev1',more.approval_request_id)).status,200);
    const {receipt:kept,can_finish}=(await open_('head',{po_id:po},one.scope))[0];assert.equal(can_finish,true);
    // who may vote sees it on the order too, and finishes it only with the right to receive at the site of the note
    await A.grant('buyer2','ReviewAction');
    const sees=async()=>(await open_('buyer2',{po_id:po})).map(r=>[r.state,r.can_finish]);
    assert.deepEqual(await sees(),[['APPROVED',false]]);
    await grantAt('buyer2','RecordReceiptEvidence',two.scope);assert.deepEqual(await sees(),[['APPROVED',false]],'another site');
    await grantAt('buyer2','RecordReceiptEvidence',one.scope);assert.deepEqual(await sees(),[['APPROVED',true]]);
    // the Owner: first without the right, then with it at the other site, then at the site of the note, which is where the command asks
    const finishes=async()=>(await ownersView({po_id:po})).map(r=>r.slice(1));
    assert.deepEqual(await finishes(),[['APPROVED',false,false]]);
    await grantAt('maker','RecordReceiptEvidence',two.scope);assert.deepEqual(await finishes(),[['APPROVED',false,false]]);
    await grantAt('maker','RecordReceiptEvidence',one.scope);assert.deepEqual(await finishes(),[['APPROVED',false,true]]);
    assert.ok((await subject('maker',more.approval_request_id)).names.some(n=>n.unit_price==='50'),'the Owner sees the price');
    await quiet(async()=>refused(send('head','b04_record_receipt_evidence',{...above,receipt_lines:[got(flour,'42')]},one.scope),409,'RECEIPT_ABOVE_ORDER_HELD'));
    const second=await done('head','b04_record_receipt_evidence',kept,one.scope);
    assert.deepEqual(await open_('head',{po_id:po}),[]);
    // ---- an approval whose time is over (the expiry of this workspace's setting) is not open, nor is a request nobody decided in time
    const late={...wanted,approved_limit:'7000'},lateAsk=await done('buyer','request_purchase_approval',{...late,valid_until:until()});
    await approve(lateAsk.approval_request_id);assert.equal((await open_()).length,1);
    // who may vote and may order too sees it; whoever approved it cannot be the one who carries it out
    for(const [who,action] of [['head','ReviewAction'],['rev1','AuthorizePurchase']])await A.grant(who,action);
    assert.deepEqual(await open_('head'),[],'no order with its prices for who sees no amount here');
    assert.deepEqual([(await open_('buyer2')).map(r=>[r.mine,r.can_finish]),(await open_('rev1')).map(r=>[r.mine,r.can_finish])],[[[false,true]],[[false,false]]]);
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`UPDATE pol.review_decision SET reviewed_at=reviewed_at-interval '40 days' WHERE tenant_id=${A.T} AND request_id=${lateAsk.approval_request_id}`;});
    assert.deepEqual(await open_(),[]);
    await done('buyer','request_purchase_approval',{...late,approved_limit:'7001',valid_until:now(2500)});assert.equal((await open_()).length,1);
    await new Promise(resolve=>setTimeout(resolve,2600));assert.deepEqual(await open_(),[]);
    assert.deepEqual(await progress(),['RECEIVED','101/0','2.5/0']);

    // ======================================================================== the receipts (B18, S07)
    const here={business_id:bakery.id,site_id:one.id};
    const receipts=await read('shop','receipts',here,one.scope);
    noMoney(receipts);
    assert.deepEqual(receipts.rows.map(r=>[r.receipt_id,r.document_label,r.note_no,r.line_no,r.item_label,r.quantity,r.unit,r.condition,r.location_code,r.supplier_label,r.movement_id!==null,r.reversed_at]),[
      [second.result_id,'PO-000001 / 2','DN-2',1,'Synthetic flour','41','kg','ACCEPTED','STORE-ONE','Synthetic mill',true,null],
      [first.result_id,'PO-000001 / 1','DN-1',1,'Synthetic flour','60','kg','ACCEPTED','STORE-ONE','Synthetic mill',true,null],
      [first.result_id,'PO-000001 / 1','DN-1',2,'Synthetic flour','1','kg','DAMAGED','STORE-ONE','Synthetic mill',false,null],
      [first.result_id,'PO-000001 / 1','DN-1',3,'Synthetic sugar','2.5','kg','ACCEPTED','STORE-ONE','Synthetic mill',true,null]]);
    assert.ok(receipts.complete&&receipts.rows.every(r=>/^\d{4}-\d\d-\d\d$/.test(r.received_on)&&r.site_id===one.id&&r.business_id===bakery.id));
    // the day a receipt counts for is the day where the business is; UTC while it has no time zone, and a later zone does not move an earlier receipt
    const days=async zone=>{const r=await read('shop','receipts',here,one.scope);
      for(const x of r.rows)assert.equal(x.received_on,new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(x.received_at)),zone);
      return r.rows[0].received_on;};
    const utc=await days('UTC'),east=new Date(receipts.rows[0].received_at).getUTCHours()>=11,[zoneThen,zoneNow]=east?['Pacific/Kiritimati','Pacific/Pago_Pago']:['Pacific/Pago_Pago','Pacific/Kiritimati'];
    const zone=(version,name,from)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO org.locale_policy (id,tenant_id,occurrence_id,version,created_at,state,scope_id,business_id,entity_id,locale,timezone,currency,jurisdiction,effective_from,review_id,
          language_profile_key,language_resource_manifest_digest,terminology_bundle_digest,fallback_profile_keys,change_mode,prior_id,actor_id,authority_decision_id)
        SELECT gen_random_uuid(),${A.T},gen_random_uuid(),${version},now(),'EFFECTIVE',${bakery.scope},${bakery.id},${entity},p.formatter,${name},'XTS','XX',${from},${version===1?null:randomUUID()},
          p.profile_key,p.manifest_digest,p.terminology_bundle_digest,p.fallback_profile_keys,${version===1?'BOOTSTRAP':'BUSINESS_TIMEZONE'},${version===1?null:randomUUID()},(SELECT id FROM iam.principal LIMIT 1),gen_random_uuid()
          FROM org.language_profile p WHERE p.profile_key='EN'`;});
    await zone(1,zoneThen,'2025-01-01T00:00:00Z');assert.notEqual(await days(zoneThen),utc);
    await zone(2,zoneNow,now());assert.notEqual(await days(zoneThen),utc);
    receipts.rows=(await read('shop','receipts',here,one.scope)).rows;
    assert.ok(validReport(receipts,{level:'s',business:bakery.id,site:one.id,screen:'S07'},A.T),'the screen accepts it');
    assert.deepEqual((await read('maker','receipts',{business_id:bakery.id})).rows,receipts.rows);
    assert.deepEqual((await read('head','receipts',{business_id:bakery.id})).rows,receipts.rows);          // the grant at the root
    assert.deepEqual((await read('shop2','receipts',{business_id:bakery.id,site_id:two.id},two.scope)).rows,[]);
    assert.deepEqual((await read('maker','receipts',{business_id:cafe.id})).rows,[]);
    await closed(['shop'],'receipts',{business_id:bakery.id},one.scope);await closed(['shop'],'receipts',{business_id:bakery.id,site_id:two.id},one.scope);
    await closed(['maker'],'receipts',{business_id:far.id},one.scope);await closed(['maker'],'receipts',{business_id:bakery.id,site_id:afar.id},A.R);
    await closed(['nobody','buyer','outsider'],'receipts',here,one.scope);await closed(['shop'],'receipts',here,A.R);

    await grantAt('nobody','RecordReceiptEvidence',bakery.scope);                                          // a grant for the business
    assert.deepEqual((await read('nobody','receipts',{business_id:bakery.id},bakery.scope)).rows,receipts.rows);
    await closed(['nobody'],'receipts',here,bakery.scope);await closed(['nobody'],'receipts',{business_id:cafe.id},bakery.scope);
    await closed(['nobody'],'purchase_orders',{},bakery.scope);                                           // orders are read at a site or the root

    // ======================================================================== the movements and a reversal (B30)
    const moves=(who='head',input={business_id:bakery.id},scope=A.R)=>read(who,'stock_movements',input,scope);
    const before=await moves();noMoney(before);
    assert.deepEqual(before.rows.map(r=>[r.item_label,r.direction,r.quantity,r.source,r.can_reverse,r.reversed_at,r.reverses_id,r.request]),[
      ['Synthetic flour','IN','41','RECEIPT',true,null,null,null],...before.rows.slice(1).map(r=>[r.item_label,'IN',r.quantity,'RECEIPT',true,null,null,null])]);
    assert.deepEqual(before.rows.slice(1).map(r=>r.quantity).sort(),['2.5','60']);
    const target=before.rows[0];
    assert.deepEqual([target.movement_id,target.evidence_id],[receipts.rows[0].movement_id,note2]);
    assert.deepEqual((await moves('rev1')).rows.length,3);assert.deepEqual((await moves('maker',here,one.scope)).rows.length,3);
    await closed(['shop','buyer','nobody','outsider'],'stock_movements',{business_id:bakery.id},A.R);
    await grantAt('nobody','ReverseStockMovement',bakery.scope);
    await closed(['nobody'],'stock_movements',{business_id:bakery.id},bakery.scope);                       // the action lives at the root
    const undo={movement_id:target.movement_id,reason:'Synthetic: counted twice',evidence_id:target.evidence_id};
    await quiet(async()=>assert.equal((await send('shop','request_stock_reversal',{...undo,valid_until:until()})).status,403));
    const asked=await done('head','request_stock_reversal',{...undo,valid_until:until()});
    const requestOf=async who=>(await moves(who)).rows.find(r=>r.movement_id===target.movement_id).request;
    const open1=await requestOf('head');
    assert.ok(Date.parse(open1.valid_until)>Date.now());
    assert.deepEqual([open1.request_id,open1.mine,open1.review_id,open1.reason,open1.evidence_id],[asked.request_id,true,null,undo.reason,undo.evidence_id]);
    assert.equal((await requestOf('rev1')).mine,false);
    assert.equal((await reviewBy('rev1',asked.request_id)).status,200);
    assert.equal((await requestOf('head')).review_id,null,'one of two is not an approval');
    assert.equal((await reviewBy('rev2',asked.request_id)).status,200);
    const {review_id,state}=await requestOf('head');
    assert.equal(state,'APPROVED');
    await quiet(async()=>{
      await refused(send('head','b04_reverse_stock_movement',{...undo,review_id:randomUUID()}),422,'stock_reversal_review_invalid');
      assert.notEqual((await send('head','b04_reverse_stock_movement',{...undo,movement_id:before.rows[1].movement_id,review_id})).status,200,'an approval is for one movement');
      assert.notEqual((await send('head','b04_reverse_stock_movement',{...undo,reason:'Another reason',review_id})).status,200);
      assert.equal((await send('rev1','b04_reverse_stock_movement',{...undo,review_id})).status,403);
    });
    const vk=key('undo');await done('head','b04_reverse_stock_movement',{...undo,review_id},A.R,vk);
    assert.equal((await send('head','b04_reverse_stock_movement',{...undo,review_id},A.R,vk)).body.status,'REPLAYED');
    await quiet(async()=>assert.equal((await send('head','b04_reverse_stock_movement',{...undo,review_id})).status,409));
    const after=await moves();
    const back=after.rows[0],gone=after.rows.find(r=>r.movement_id===target.movement_id);
    assert.deepEqual([after.rows.length,back.direction,back.quantity,back.source,back.can_reverse,back.reverses_id],[4,'OUT','41','REVERSAL',false,target.movement_id]);
    assert.deepEqual([gone.can_reverse,gone.reversed_at===back.recorded_at,gone.request.state],[false,true,'ADOPTED']);
    assert.deepEqual(await progress(),['PART_RECEIVED','60/40','2.5/0']);
    assert.deepEqual((await read('shop','receipts',here,one.scope)).rows.map(r=>r.reversed_at!==null),[true,false,false,false]);
    assert.deepEqual((await read('maker','stock_on_hand',here)).rows.map(r=>[r.item_label,r.quantity]),[['Synthetic flour','60'],['Synthetic sugar','2.5']]);
    const [{d,c}]=await admin`SELECT sum(debit_base)::text d,sum(credit_base)::text c FROM fin.journal_line WHERE tenant_id=${A.T}`;
    assert.equal(d,c);

    // ---- a page stays on its instant: what was reversed later does not change what was read before
    const old=await moves('head',{business_id:bakery.id,as_of:before.as_of,snapshot:before.snapshot});
    assert.deepEqual(old.rows.map(r=>[r.movement_id,r.reversed_at]),before.rows.map(r=>[r.movement_id,null]));
    await refused(call('head','stock_movements',{business_id:bakery.id,as_of:after.as_of,snapshot:before.snapshot}),409,'REPORT_CHANGED');
    await refused(call('shop','receipts',{...here,as_of:receipts.as_of,snapshot:'0'.repeat(64)},one.scope),409,'REPORT_CHANGED');

    // ======================================================================== a delivery of before a count: the approver reads which goods were counted already
    await done('accountant','set_account_role',set('STOCK_COUNT_DIFFERENCE',account['5100'],0,{effective_from:now(-2000)}),leaf);
    for(const a of ['RecordCount','RegisterStockSheetEvidence'])await grantAt('head',a,one.scope);
    const note3=await note('head',one,'DN-3'),counted=now(-30),shelfOf=async item=>(await admin`SELECT k.id FROM inv.stock_account k WHERE k.tenant_id=${A.T} AND k.location_id=${one.place} AND k.item_id=(SELECT item_id FROM pur.purchase_line WHERE id=${item})`)[0].id;
    const ctIntent=await done('head','open_stock_sheet',{sheet_kind:'COUNT',sheet_no:'CT-1',expires_at:until()},one.scope),ct=(await done('head','register_stock_sheet',{intent_id:ctIntent.intent_id,sheet_kind:'COUNT',sheet_no:'CT-1',captured_at:now(-100)},one.scope)).artifact_id;
    await done('head','b04_record_count',{location_id:one.place,snapshot_at:now(),observations:[{account_id:await shelfOf(flour),observed_qty:'60',uom_id:kg}],sheet_id:ct},one.scope);
    const lateOne={po_id:po,note_id:note3,actual_at:counted,receipt_lines:[got(sugar,'0.5'),got(flour,'2',{condition:'DAMAGED'}),got(flour,'5')]};
    await quiet(async()=>assert.equal((await send('head','b04_record_receipt_evidence',lateOne,one.scope)).status,409));
    const lateAsked=await done('head','request_receipt_approval',{...lateOne,valid_until:until()}),paperOf=await subject('rev1',lateAsked.approval_request_id);
    assert.deepEqual(paperOf.counted_before.map(({counted_at,...x})=>[x.line_no,x.item_label,Date.parse(counted_at)>Date.parse(counted)]),[[3,'Synthetic flour',true]],'only the goods the count saw; not the damaged, and not what nobody counted');
    assert.deepEqual([(await subject('rev1',more.approval_request_id)).counted_before,(await subject('rev1',ask.approval_request_id)).counted_before],[null,null],'a paper that was used, and an order');
    assert.equal((await reviewBy('rev1',lateAsked.approval_request_id)).status,200);await done('head','b04_record_receipt_evidence',(await open_('head',{po_id:po},one.scope))[0].receipt,one.scope);
    assert.deepEqual((await moves()).rows.slice(0,3).map(r=>[r.item_label.slice(10),r.direction,r.quantity,r.source,r.can_reverse,r.counted_after,r.counted_at!==null,r.billed]).sort(),
      [['flour','IN','5','RECEIPT',false,true,true,false],['flour','OUT','5','COUNT',false,true,false,false],['sugar','IN','0.5','RECEIPT',true,false,false,false]],'the bill has its goods and the shelf stays as counted');
    const shelf=async()=>(await read('maker','stock_on_hand',here)).rows.map(r=>[r.item_label,r.quantity]);
    assert.deepEqual(await shelf(),[['Synthetic flour','60'],['Synthetic sugar','3']]);

    // ---- that delivery goes back by the name of the count that saw it. The list gives the moment; what was counted stays on the shelf (K-215 (7))
    {const wrong=(await moves()).rows.find(r=>r.quantity==='5'&&r.direction==='IN'),[{seen}]=await admin`SELECT to_char(snapshot_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') seen FROM inv.count_session WHERE tenant_id=${A.T}`;
    assert.equal(wrong.counted_at,seen,'the moment of the count, letter by letter');
    const takeBack={movement_id:wrong.movement_id,reason:'Synthetic: another price',evidence_id:wrong.evidence_id};
    const askBack=async q=>{const {request_id}=await done('head','request_stock_reversal',{...q,valid_until:until()});const paper=await subject('rev1',request_id);
      for(const who of ['rev1','rev2'])assert.equal((await reviewBy(who,request_id)).status,200);
      return {paper,request:(await moves()).rows.find(r=>r.movement_id===wrong.movement_id).request};};
    const takenBack=(q,review_id)=>send('head','b04_reverse_stock_movement',{...q,review_id});
    const blind=await askBack(takeBack);assert.equal(blind.request.counted_at,null);
    await quiet(async()=>refused(takenBack(takeBack,blind.request.review_id),409,'STOCK_BEFORE_COUNT_HELD'));
    const other=now(-90000),guess=await askBack({...takeBack,counted_at:other});await quiet(async()=>refused(takenBack({...takeBack,counted_at:other},guess.request.review_id),409,'STOCK_BEFORE_COUNT_HELD'));
    const named={...takeBack,counted_at:wrong.counted_at},good=await askBack(named);
    assert.deepEqual([good.request.state,good.request.counted_at,good.paper.document.counted_at],['APPROVED',seen,seen],'who agrees reads which count it is');
    const goods=good.paper.names.find(n=>n.id===wrong.movement_id);
    assert.deepEqual([goods.kind,goods.label,goods.quantity,goods.unit,goods.direction,goods.site_label,goods.location_code,goods.order_code,goods.supplier_label,goods.lot_code,Date.parse(goods.occurred_at)],
      ['MOVEMENT','Synthetic flour','5','kg','IN','Synthetic ONE','STORE-ONE','PO-000001','Synthetic mill',null,Date.parse(counted)]);
    await quiet(async()=>{assert.equal((await takenBack({...named,counted_at:'yesterday'},good.request.review_id)).status,400);assert.notEqual((await takenBack(takeBack,good.request.review_id)).status,200,'the approval is for this count');});
    const bk=key('back');assert.equal((await send('head','b04_reverse_stock_movement',{...named,review_id:good.request.review_id},A.R,bk)).status,200);
    assert.equal((await send('head','b04_reverse_stock_movement',{...named,review_id:good.request.review_id},A.R,bk)).body.status,'REPLAYED');
    const undone=await moves(),gone5=undone.rows.find(r=>r.movement_id===wrong.movement_id);
    assert.deepEqual(undone.rows.slice(0,2).map(r=>[r.item_label.slice(10),r.direction,r.quantity,r.source,r.can_reverse,r.counted_at,r.reverses_id]).sort(),
      [['flour','IN','5','COUNT',false,null,null],['flour','OUT','5','REVERSAL',false,null,wrong.movement_id]],'the delivery went back, and the count kept its goods');
    assert.deepEqual([gone5.reversed_at!==null,gone5.can_reverse,gone5.counted_at],[true,false,null]);
    assert.deepEqual(await shelf(),[['Synthetic flour','60'],['Synthetic sugar','3']]);
    // a delivery nobody counted names no count
    const loose=undone.rows.find(r=>r.item_label==='Synthetic sugar'&&r.quantity==='0.5');wrong.movement_id=loose.movement_id;
    const extra={movement_id:loose.movement_id,reason:'Synthetic: not counted',evidence_id:loose.evidence_id,counted_at:seen},none=await askBack(extra);await quiet(async()=>refused(takenBack(extra,none.request.review_id),422,'stock_reversal_not_counted'));}

    // #581: after the two reversals, the remaining flour can arrive at TWO on a corrected DN-2.
    {
      const there={business_id:bakery.id,site_id:two.id},bothSites={business_id:bakery.id};
      const record='b04_record_receipt_evidence',flourId=items['Synthetic flour'];
      const orderAt=async(who,site)=>{
        const d=await read(who,'purchase_orders',{po_id:po},site.scope);
        noMoney(d);
        assert.deepEqual(d.places.map(p=>p.location_id),[site.place]);
        assert.ok(d.notes.every(n=>n.site_id===site.id));
        const row=d.rows.find(r=>r.po_line_id===flour);
        return [d.state,row.ordered,row.received,row.remaining];
      };
      assert.deepEqual(await orderAt('shop',one),['PART_RECEIVED','100','60','40']);
      assert.deepEqual(await shelf(),[['Synthetic flour','60'],['Synthetic sugar','3']]);
      const original=(await read('shop','receipts',here,one.scope)).rows;
      assert.deepEqual(original.filter(r=>r.item_id===flourId&&r.condition==='ACCEPTED').map(r=>[r.note_no,r.quantity,r.reversed_at!==null]),
        [['DN-3','5',true],['DN-2','41',true],['DN-1','60',false]]);
      const links=await admin`SELECT e.evidence_ref,m.id,m.qty::int AS qty,b.original_movement_id,b.qty=m.qty AND b.from_account_id=m.to_account_id AS full
        FROM pur.receipt_evidence e JOIN pur.receipt_line l ON l.tenant_id=e.tenant_id AND l.parent_id=e.id
        JOIN inv.movement m ON m.tenant_id=e.tenant_id AND m.occurrence_id=e.occurrence_id AND m.movement_slot='pur.receipt_line:'||l.line_no
        LEFT JOIN inv.movement b ON b.tenant_id=m.tenant_id AND b.original_movement_id=m.id
        WHERE e.tenant_id=${A.T} AND e.po_id=${po} AND l.po_line_id=${flour} AND l.condition='ACCEPTED' AND l.location_id=${one.place}
        ORDER BY m.qty DESC`;
      assert.deepEqual(links.map(r=>[r.evidence_ref,r.qty,r.original_movement_id,r.full]),
        [[note1,60,null,null],[note2,41,target.movement_id,true],[note3,5,original.find(r=>r.note_no==='DN-3'&&r.quantity==='5').movement_id,true]]);

      // Read the complete ordered rows before the bulk copies. Keep database precision for
      // comparisons, including the unrelated tenant and the approval and count history.
      const tables=['pur.purchase_order','pur.purchase_line','pur.receipt_evidence','pur.receipt_line',
        'inv.stock_account','inv.movement','inv.movement_reversal','inv.count_session','inv.count_observation','inv.count_adjustment',
        'fin.cost_layer','fin.journal','fin.journal_line','fin.open_item','fin.open_item_allocation','pay.tender',
        'pur.invoice_match','pur.invoice_match_line','pur.invoice_receipt_allocation','pur.invoice_match_resolution',
        'pol.action_request','pol.approval_stage_assignment','pol.review_decision','pol.effect_enforcement',
        'ops.evidence_intent','ops.evidence_artifact','ops.artifact_provenance','ops.artifact_typed_subject',
        'ops.command_receipt','ops.occurrence','aud.audit_record'];
      const capture=()=>admin.begin('isolation level repeatable read read only',async tx=>{
        const state={};
        for(const table of tables){
          const rows=await tx`SELECT id,to_jsonb(t)::text AS data FROM ${tx(table)} t
            WHERE tenant_id IN (${A.T},${B.T}) ORDER BY tenant_id,id`;
          state[table]=rows.map(r=>[r.id,r.data]);
        }
        return state;
      });
      const unchanged=async(before,label)=>{
        const after=await capture();
        for(const table of tables)assert.deepEqual(after[table],before[table],label+' changed '+table);
      };
      const reject=async(who,site,input,status,code,reason)=>{
        const before=await capture(),res=await send(who,record,input,site.scope,key('refusal'));
        assert.equal(res.status,status,JSON.stringify(res.body));
        assert.deepEqual(res.body,{code,effect_refs:[],...(reason?{reason}:{})});
        await unchanged(before,who+' '+(reason??code));
      };
      await reject('head',one,kept,409,'conflict','receipt_note_already_used');

      // Registering the two papers is legitimate work. Neither registration receives any goods.
      const prior=await capture();
      const standing=await note('shop2',two,'DN-1'),fresh=await note('shop2',two,'DN-2');
      assert.equal(new Set([note1,note2,note3,standing,fresh]).size,5);
      const papers=await admin`SELECT p.artifact_id,p.scope_id,c.actor_id,convert_from(a.object_bytes,'UTF8')::jsonb AS doc
        FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id=p.tenant_id AND a.id=p.artifact_id
        JOIN ops.command_receipt c ON c.tenant_id=p.tenant_id AND c.id=p.producer_receipt_id AND c.scope_id=p.scope_id
        WHERE p.tenant_id=${A.T} AND p.kind='GOODS_RECEIPT_NOTE' AND p.artifact_id IN (${standing},${fresh})
        ORDER BY convert_from(a.object_bytes,'UTF8')::jsonb->>'note_no'`;
      assert.deepEqual(papers.map(p=>[p.artifact_id,p.scope_id,p.actor_id,p.doc.po_id,p.doc.note_no]),
        [[standing,two.scope,P.shop2,po,'DN-1'],[fresh,two.scope,P.shop2,po,'DN-2']]);
      const ready=await capture();
      for(const table of tables){
        const old=prior[table],ids=new Set(old.map(([id])=>id));
        const expected=table==='aud.audit_record'||table==='ops.occurrence'||table==='ops.command_receipt'?4:table.startsWith('ops.')?2:0;
        assert.equal(ready[table].length-old.length,expected,'note registration '+table);
        assert.deepEqual(ready[table].filter(([id])=>ids.has(id)),old,table);
      }
      const correction={po_id:po,note_id:fresh,actual_at:now(-10),receipt_lines:[got(flour,'40',{location_id:two.place})]};
      await reject('shop2',two,{...correction,note_id:standing},409,'conflict','receipt_note_no_already_recorded');
      await reject('shop',one,correction,403,'not_authorized');
      await reject('outsider',two,correction,403,'not_authorized');
      await reject('shop2',two,{...correction,receipt_lines:[got(flour,'40')]},422,'refused_invalid','receipt_location_unknown');

      const ck=key('two'),accepted=await send('shop2',record,correction,two.scope,ck);
      assert.deepEqual([accepted.status,accepted.body.status],[200,'COMMITTED'],JSON.stringify(accepted.body));
      const committed=await capture(),added={};
      const inserts={'pur.receipt_evidence':1,'pur.receipt_line':1,'inv.stock_account':1,'inv.movement':1,'fin.cost_layer':1,
        'fin.journal':1,'fin.journal_line':2,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1};
      for(const table of tables){
        const old=ready[table],ids=new Set(old.map(([id])=>id)),current=committed[table];
        const existing=current.filter(([id])=>ids.has(id));
        if(table==='pur.purchase_order'){
          const order=rows=>JSON.parse(rows.find(([id])=>id===po)[1]);
          const was=order(old),next=order(existing);
          assert.equal(was.tenant_id,A.T);
          assert.equal(was.state,'PART_RECEIVED');
          assert.deepEqual(next,{...was,state:'RECEIVED',version:was.version+1,updated_at:next.updated_at});
          assert.deepEqual(existing.filter(([id])=>id!==po),old.filter(([id])=>id!==po));
        }else assert.deepEqual(existing,old,'correction changed '+table);
        added[table]=current.filter(([id])=>!ids.has(id)).map(([,data])=>JSON.parse(data));
        assert.equal(added[table].length,inserts[table]??0,table);
        for(const row of added[table])assert.equal(row.tenant_id,A.T,table);
      }
      const [receipt]=added['pur.receipt_evidence'],[line]=added['pur.receipt_line'],[stock]=added['inv.stock_account'];
      const [movement]=added['inv.movement'],[layer]=added['fin.cost_layer'],[journal]=added['fin.journal'];
      const [occ]=added['ops.occurrence'],[cmd]=added['ops.command_receipt'],[audit]=added['aud.audit_record'];
      const result=cmd.result_projection,proof=accepted.body.receipt;
      assert.deepEqual([proof.result_id,proof.command_receipt_id,String(proof.audit_seq)],[receipt.id,cmd.id,String(audit.seq)]);
      assert.deepEqual([receipt.po_id,receipt.evidence_ref,receipt.occurrence_id,receipt.state],[po,fresh,occ.id,'RECORDED']);
      assert.deepEqual([line.parent_id,line.line_no,line.po_line_id,line.location_id,line.condition,line.qty_received,line.base_qty,line.uom_id],
        [receipt.id,1,flour,two.place,'ACCEPTED',40,40,kg]);
      assert.deepEqual([occ.actor_id,occ.origin_namespace,occ.origin_id,occ.state],[P.shop2,'pur.receipt_evidence',receipt.id,'RECORDED']);
      assert.deepEqual([cmd.actor_id,cmd.scope_id,cmd.occurrence_id,cmd.action_key,cmd.idempotency_key,cmd.payload_hash,cmd.state],
        [P.shop2,two.scope,occ.id,'RecordReceiptEvidence',ck,occ.payload_hash,'RECORDED']);
      assert.deepEqual([audit.actor_id,audit.scope_id,audit.occurrence_id,audit.action_key,audit.subject_table,audit.subject_id],
        [P.shop2,two.scope,occ.id,'RecordReceiptEvidence','pur.receipt_evidence',receipt.id]);
      assert.deepEqual([result.po_id,result.site_id,result.receipt_id,result.order_state,result.movement_ids,result.journal_ids,
        result.total,result.currency,result.above_order,result.approval_request_id],[po,two.id,receipt.id,'RECEIVED',[movement.id],[journal.id],'2000','XTS',[],null]);
      assert.deepEqual([stock.location_id,stock.item_id,stock.title_entity_id,stock.status],[two.place,flourId,entity,'AVAILABLE']);
      assert.deepEqual([movement.occurrence_id,movement.movement_slot,movement.from_account_id,movement.to_account_id,movement.qty,movement.uom_id,movement.original_movement_id],
        [occ.id,'pur.receipt_line:1',null,stock.id,40,kg,null]);
      assert.deepEqual([layer.entity_id,layer.movement_id,layer.qty,layer.base_value],[entity,movement.id,40,2000]);
      assert.deepEqual([journal.entity_id,journal.occurrence_id,journal.effect_slot],[entity,occ.id,'inv.movement:'+movement.movement_slot]);
      assert.deepEqual(added['fin.journal_line'].sort((a,b)=>b.debit_base-a.debit_base)
        .map(l=>[l.journal_id,l.business_id,l.site_id,l.account_id,l.currency,l.debit_base,l.credit_base]),
        [[journal.id,bakery.id,two.id,account['1300'],'XTS',2000,0],[journal.id,bakery.id,two.id,account['2100'],'XTS',0,2000]]);

      const replay=await send('shop2',record,correction,two.scope,ck);
      assert.deepEqual([replay.status,replay.body.status,replay.body.receipt],[200,'REPLAYED',proof]);
      await unchanged(committed,'same key');
      await reject('shop2',two,correction,409,'conflict','receipt_note_already_used');
      for(const [who,site] of [['shop',one],['shop2',two]])assert.deepEqual(await orderAt(who,site),['RECEIVED','100','100','0']);
      assert.deepEqual(await waiting('shop',one.scope),[]);
      assert.deepEqual(await waiting('shop2',two.scope),[[standing,'DN-1','Synthetic TWO']]);
      const oneReport=await read('shop','receipts',here,one.scope),twoReport=await read('shop2','receipts',there,two.scope);
      const combined=await read('head','receipts',bothSites);
      for(const report of [oneReport,twoReport,combined]){assert.ok(report.complete);noMoney(report);}
      assert.deepEqual(oneReport.rows,original);
      assert.deepEqual(twoReport.rows.map(r=>[r.receipt_id,r.movement_id,r.site_id,r.note_no,r.item_id,r.quantity,r.unit,r.location_code,r.reversed_at]),
        [[receipt.id,movement.id,two.id,'DN-2',flourId,'40','kg','STORE-TWO',null]]);
      assert.deepEqual(combined.rows,[...twoReport.rows,...original]);
      await closed(['shop'],'receipts',there,one.scope);
      await closed(['shop2'],'receipts',here,two.scope);
      await closed(['outsider'],'receipts',there,two.scope);
      const onHand=async where=>{
        const report=await read('maker','stock_on_hand',where);
        assert.ok(report.complete);noMoney(report);
        return report.rows.map(r=>[r.site_id,r.item_id,r.quantity,r.unit]);
      };
      const atOne=[[one.id,flourId,'60','kg'],[one.id,items['Synthetic sugar'],'3','kg']],atTwo=[[two.id,flourId,'40','kg']];
      assert.deepEqual(await onHand(here),atOne);
      assert.deepEqual(await onHand(there),atTwo);
      assert.deepEqual(await onHand(bothSites),[...atOne,...atTwo]);
      await unchanged(committed,'scoped and combined reads');
    }

    // ---- long lists: 1,100 more movements and receipts of one line, 130 more orders (copies of the real rows)
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      const copy=(table,from,changes)=>tx.unsafe(`INSERT INTO ${table} SELECT (jsonb_populate_record(x, ${changes})).* FROM ${table} x, bulk b WHERE ${from}`);
      await tx`CREATE TEMP TABLE bulk ON COMMIT DROP AS SELECT g AS n, gen_random_uuid() AS receipt, gen_random_uuid() AS line, gen_random_uuid() AS occ, gen_random_uuid() AS move, gen_random_uuid() AS journal,
        gen_random_uuid() AS po, gen_random_uuid() AS note FROM generate_series(1,1100) g`;
      const [{occ,journal}]=await tx`SELECT m.occurrence_id occ,j.id journal FROM inv.movement m JOIN fin.journal j ON j.occurrence_id=m.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot WHERE m.id=${target.movement_id}`;
      const at=`x.created_at+b.n*interval '1 millisecond'`,q=v=>`'${v}'`;
      await copy('ops.occurrence',`x.id=${q(occ)}`,`jsonb_build_object('id',b.occ,'origin_id',b.receipt::text)`);
      await copy('pur.receipt_evidence',`x.id=${q(second.result_id)}`,`jsonb_build_object('id',b.receipt,'occurrence_id',b.occ,'evidence_ref',b.note,'created_at',${at},'updated_at',${at})`);
      await copy('ops.evidence_artifact',`x.id=${q(note2)}`,`jsonb_build_object('id',b.note,'object_ref',x.tenant_id::text||'/'||b.note::text)`);
      await copy('pur.receipt_line',`x.parent_id=${q(second.result_id)}`,`jsonb_build_object('id',b.line,'parent_id',b.receipt)`);
      await copy('inv.movement',`x.id=${q(target.movement_id)}`,`jsonb_build_object('id',b.move,'occurrence_id',b.occ,'created_at',${at},'updated_at',${at})`);
      await copy('fin.journal',`x.id=${q(journal)}`,`jsonb_build_object('id',b.journal,'occurrence_id',b.occ)`);
      await copy('pur.purchase_order',`x.id=${q(po)} AND b.n<=130`,`jsonb_build_object('id',b.po,'order_code','PO-B'||b.n,'created_at',x.created_at,'updated_at',x.created_at)`);
    });
    for(const [op,who,scope] of [['receipts','shop',one.scope],['stock_movements','head',A.R]]){
      const seen=[];let page=await read(who,op,here,scope),t=Date.now();
      for(;;){seen.push(...page.rows.map(r=>r.receipt_id?r.receipt_id+r.line_no:r.movement_id));if(!page.next_page)break;
        page=await read(who,op,{...here,as_of:page.as_of,page:page.next_page,snapshot:page.snapshot},scope);}
      const all=op==='receipts'?1107:1109;assert.deepEqual([seen.length,new Set(seen).size],[all,all],op);assert.ok(Date.now()-t<15000,op+' '+(Date.now()-t));
      assert.equal((await call(who,op,{...here,page:1},scope)).status,400);
    }
    const p1=await read('buyer','purchase_orders',{}),p2=await read('buyer','purchase_orders',{after_po_id:p1.next_after});
    assert.deepEqual([p1.rows.length,p1.next_after,p2.rows.length,p2.next_after,new Set([...p1.rows,...p2.rows].map(r=>r.po_id)).size],[100,p1.rows[99].po_id,31,null,131]);

    // ---- without the live synthetic marker
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{
      for(const [op,input,scope] of [['account_roles',{entity_id:entity},leaf],['purchase_orders',{},A.R],['receipts',here,one.scope],['stock_movements',here,A.R]]){
        await refused(call('maker',op,input,scope),409,'SYNTHETIC_CONTEXT_REQUIRED');
        await closed(['nobody'],op,input,scope===one.scope?two.scope:scope);}
      for(const [action,q] of [['AuthorizePurchase',wanted],['RecordReceiptEvidence',{po_id:po,receipt_lines:above.receipt_lines,actual_at:above.actual_at,evidence_ids:[note2]}]])
        await assert.rejects(()=>H.as(action==='AuthorizePurchase'?'buyer':'head',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S(action==='AuthorizePurchase'?'buyer':'head')},${A.T}::uuid,${A.R}::uuid,${action},${tx.json(q)})`),/SYNTHETIC_CONTEXT_REQUIRED/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({receipt:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
