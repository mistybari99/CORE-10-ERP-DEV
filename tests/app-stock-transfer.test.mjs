// W-03 (Center H-21.39 (1)): goods from one place of a business to another, through the production route (read 225, commands of C10-ENGINE in 224). Throwaway synthetic database only.
//   * who sends names the places and the goods and nothing else; the same request again is the same shipment;
//   * who receives says what arrived; what did not is on the way until two people settle it: it came later, it came back, it is lost;
//   * the list says for each shipment what this person can do at this shop, and why not; the papers, the places and what the books still need;
//   * the amount of a settlement comes from the books; no other money is shown; other businesses, other workspaces and refusals.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validTransferLines,validArrivalLines} from '../src/ops-stock.ts';
import {ACCOUNT_ROLES} from '../src/ops-ledger.ts';
import {isUuid} from '../src/contract.ts';

const OPS=['b04_dispatch_stock','b04_confirm_receipt','request_transfer_settlement_approval','b04_settle_transfer'];
if (process.argv.length===2) {
  test('Sending, receiving and settling are listed only with the reads that feed them',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const [live,want] of [[[],[]],[['stock_transfers'],OPS.slice(1)],[['stock_transfers','stock_places'],OPS]]){
      const {body}=await createWorkspaceConsoleRoute({visibility:'BUILT',built:async()=>new Set(['status',...OPS,...live])})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      assert.deepEqual([...(body.screens.b04_transfer?.ops??[])].sort(),[...want].sort());assert.deepEqual(OPS.filter(op=>body.ops[op]!==undefined),want);
    }
  });
  test('What is sent and what arrived are whole and exact, and nobody has to know a number the system makes',()=>{
    const id=randomUUID(),sent={item_id:id,uom_id:id,qty:'1.5'},came={...sent,source_line_id:id};
    assert.ok(validTransferLines([sent,sent],isUuid)&&validArrivalLines([came,{...came,source_line_id:randomUUID()}],isUuid));
    for(const [check,line] of [[validTransferLines,sent],[validArrivalLines,came]])
      for(const bad of [[],null,{},[null],Array(1001).fill(line),[{...line,line_key:'1'}],[{...line,qty:1}],[{...line,qty:'0'}],[{...line,qty:'-1'}],[{...line,qty:'01'}],[{...line,item_id:'x'}],[{...line,uom_id:null}],[{...line,lot_id:id}]])
        assert.equal(check(bad,isUuid),false,JSON.stringify(bad)?.slice(0,90));
    for(const bad of [[came,{...came,source_line_id:id.toUpperCase()}],[{...came,source_line_id:'1'}],[sent]])assert.equal(validArrivalLines(bad,isUuid),false);
  });
  test('Goods are sent, received and settled, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-way-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_way')
        psql(run_pg.migration_sql(Path('migrations')),db='app_way')
        subprocess.run(['node','tests/app-stock-transfer.test.mjs',str(sock),'app_way'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.transfer,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','sender','courier','taker','both','lead','lead2','clerk','nobody','stranger',...ROUTE_MEMBERS];
  const H=await uiHarness('sx',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['IssueStock']);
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
      for(const t of ['inv.transfer','inv.transfer_line','inv.transfer_event','inv.movement','fin.journal','fin.cost_layer','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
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
    const one=await newSite(bakery,'ONE'),two=await newSite(bakery,'TWO'),afar=await newSite(far,'FAR'),shop3=await newSite(cafe,'CAF'),three=await newSite(bakery,'XTR');
    const [{id:kg}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`;
    const items={};
    for(const name of ['Synthetic flour','Synthetic salt','Synthetic sugar'])items[name]=(await done('owner','register_item',{item_name:name,item_kind:'GOODS',base_uom_id:kg})).item_id;
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if(state==='HELD')await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'134')`;
    for(const b of [bakery,far,cafe]){await grantAt('owner','SetBusinessItemProfile',b.scope);
      for(const id of Object.values(items))
        await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:b.id,item_id:id,expected_revision:0,
          effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
          accounting_class:'INVENTORY',tracking_mode:'BULK',stock_cost_per_site:id!==items['Synthetic salt'],expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg})},${key('p')})`);}
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const [{id:bag}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'bag','COUNT',0) AS id`,[{id:sack}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'sack','COUNT',0) AS id`;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      for(const [unit,n,item] of [[bag,25,null],[sack,50,items['Synthetic salt']]])
        await tx`INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,numerator,denominator,rounding,effective_from,item_id)
          VALUES (${randomUUID()},${A.T},1,now(),now(),${unit},${kg},${n},1,'HALF_EVEN','2025-01-01T00:00:00Z',${item})`;});
    const account={};
    for(const [code,kind] of [['1300','ASSET'],['2100','LIABILITY'],['5100','EXPENSE'],['5200','EXPENSE'],['5300','EXPENSE'],['1350','ASSET']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    const method=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${method},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    await A.grant('owner','SetAccountRole');await grantAt('owner','SetAccountRole',leaf);
    for(const [role_key,code] of [['INVENTORY','1300'],['COST_OF_GOODS','5100'],['STOCK_WASTE','5200']])
      await done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    // sender sends from ONE, taker receives at TWO, both may do either, lead settles what did not arrive; courier may only send and writes no paper
    for(const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence'])for(const [who,s] of [['sender',one],['taker',two],['both',one],['both',two],['lead',one],['lead',two],['clerk',one],['clerk',three],['stranger',shop3]])await grantAt(who,action,s.scope);
    for(const who of ['sender','courier','both'])await grantAt(who,'DispatchStock',one.scope);for(const who of ['taker','both'])await grantAt(who,'ConfirmReceipt',two.scope);
    // lead2 may settle at TWO and at the root, sender at ONE but not at the root: neither can finish what is lost at ONE
    for(const s of [one,two])await grantAt('lead','SettleTransfer',s.scope);await grantAt('lead2','SettleTransfer',two.scope);await grantAt('sender','SettleTransfer',one.scope);await grantAt('sender','DispatchStock',three.scope);await A.grant('lead','SettleTransfer');await A.grant('lead2','SettleTransfer');
    for(const who of ['sender','taker','lead'])await A.grant(who,'ReviewAction');
    for(const action of ['DispatchStock','ConfirmReceipt','SettleTransfer'])await grantAt('stranger',action,shop3.scope);
    await grantAt('nobody','RegisterItem',one.scope);await B.grant('outsider','SettleTransfer');
    await new Promise(resolve=>setTimeout(resolve,1200));     // the item profiles are in force
    // goods come in through the engine itself (116, 118); how goods are received is tested in app-goods-receipt
    const policy=(await admin`SELECT x.policy_version_id p FROM pol.effective_approval_settings(${A.T}::uuid,${A.R}::uuid,'IssueStock',clock_timestamp()) x`)[0].p;
    const bring=async(site,item,qty,value,b=bakery)=>{const occ=randomUUID();
      await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES (${occ},${A.T},1,now(),now(),'inv.synthetic',${occ},${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED')`;
      await admin`SELECT api._post_stock_movement(${A.T}::uuid,${occ}::uuid,'inv.synthetic:1',${policy}::uuid,clock_timestamp(),${admin.json({direction:'RECEIPT',entity_id:entity,business_id:b.id,
        location_id:site.place,item_id:items[item],qty,uom_id:kg,inventory_account_id:account['1300'],offset_account_id:account['2100'],method_version_ref:method,value})}::jsonb,NULL::uuid)`;};
    await bring(one,'Synthetic flour','100','5000');await bring(one,'Synthetic sugar','10','900');await bring(one,'Synthetic salt','4','80');await bring(two,'Synthetic flour','30','1800');
    await bring(shop3,'Synthetic salt','7','700',cafe);

    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return send(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const approve=async id=>{for(const who of ['rev1','rev2'])assert.equal((await reviewBy(who,id)).status,200,who);};
    const list=(who,s=one,input={})=>read(who,'stock_transfers',input,s.scope??s),row=async(id,who='maker',s=A.R)=>(await list(who,s)).transfers.find(r=>r.transfer_id===id);
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const money=o=>/"(amount|value|average_cost|currency)"/.test(JSON.stringify(o));
    const sheet=async(who,sheet_kind,sheet_no,s)=>{const {intent_id}=await done(who,'open_stock_sheet',{sheet_kind,sheet_no,expires_at:until()},s.scope);
      return (await done(who,'register_stock_sheet',{intent_id,sheet_kind,sheet_no,captured_at:now(-1000)},s.scope)).artifact_id;};
    const F=items['Synthetic flour'],G=items['Synthetic sugar'],goods=(item_id,qty,uom_id=kg)=>({item_id,uom_id,qty}),arrived=(l,qty,uom_id=kg)=>({source_line_id:l.source_line_id,item_id:l.item_id,uom_id,qty});

    // ======================================================================== before anything was sent: places, papers and what the books need
    // a safe is a place for cash: no goods go in or out of it (K-205 (2)). FIXTURE: a copy of the store under another name and kind
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO org.location SELECT (jsonb_populate_record(l,jsonb_build_object('id',${randomUUID()}::text,'location_code','SAFE-1','kind','SAFE'))).* FROM org.location l WHERE l.id=${one.place}`;});
    const empty=await list('sender');
    assert.deepEqual([empty.transfers,empty.next_after,empty.sheets,empty.more_sheets,empty.requests,empty.missing_roles],[[],null,[],false,[],[{business_id:bakery.id,business_label:'Synthetic bakery',role_key:'GOODS_IN_TRANSIT'}]]);
    const spot=(s,code)=>({location_id:s.place,location_code:'STORE-'+code,location_kind:'STORE',site_id:s.id,site_label:'Synthetic '+code,business_id:bakery.id});
    assert.deepEqual([empty.business_id,empty.places,empty.targets],[bakery.id,[{...spot(one,'ONE'),scope_id:one.scope,can_send:true}],[spot(one,'ONE'),spot(two,'TWO'),spot(three,'XTR')]],
      'my own places, and every open place of the business: the open ones');
    assert.ok(Math.abs(Date.parse(empty.as_of)-Date.now())<60000);
    assert.deepEqual([(await list('taker',two)).places.map(p=>p.can_send),(await list('maker',A.R)).places.map(p=>[p.site_label,p.can_send]).length],[[false],5]);
    const may=async(who,s)=>(await list(who,s)).may;                       // send, receive, settle: a page offers no form that would only be refused
    for(const [who,s,...want] of [['sender',one,1,0,0],['courier',one,1,0,0],['taker',two,0,1,0],['both',one,1,0,0],['both',two,0,1,0],['lead',one,0,0,1],['clerk',one,0,0,0],['lead2',two,0,0,1],['stranger',shop3,1,1,0],['maker',one,0,0,0]])
      assert.deepEqual(await may(who,s),Object.fromEntries(['send','receive','settle'].map((k,n)=>[k,want[n]===1])),who);
    assert.deepEqual([await may('lead2',A.R),await may('maker',bakery)],[null,null]);
    const s1=await sheet('sender','TRANSFER_OUT','OUT-1',one),load={from_location_id:one.place,to_location_id:two.place,lines:[goods(F,'10'),goods(G,'3')],dispatched_at:now(-500),sheet_id:s1};
    await quiet(async()=>refused(send('sender','b04_dispatch_stock',load,one.scope),409,'ACCOUNT_ROLE_UNASSIGNED'));
    const [{rule}]=await admin`SELECT pg_get_constraintdef(oid) rule FROM pg_constraint WHERE conname='ara_role_known'`;
    assert.deepEqual([...ACCOUNT_ROLES].sort(),[...rule.matchAll(/'([A-Z_]+)'/g)].map(m=>m[1]).sort(),'every role the books know can be set on a screen');
    await done('owner','set_account_role',{entity_id:entity,role_key:'GOODS_IN_TRANSIT',account_id:account['1350'],expected_revision:0,effective_from:now(-4000)},leaf);
    const ready=await list('sender');assert.deepEqual([ready.missing_roles,ready.sheets.map(({registered_at,...x})=>x)],[[],[{sheet_id:s1,sheet_no:'OUT-1',sheet_kind:'TRANSFER_OUT',site_id:one.id,site_label:'Synthetic ONE'}]]);
    assert.deepEqual((await list('maker',A.R)).missing_roles.map(m=>[m.business_label,m.role_key]).filter(m=>m[0]!=='Synthetic far'),[],'the other business of the company uses the same accounts');
    assert.deepEqual((await read('sender','stock_places',{},one.scope)).sheets,[],'its paper is not among those of waste, use and counts');
    // the goods to choose from: also for who may only send; never how much the books hold
    const choose=await read('courier','stock_places',{location_id:one.place},one.scope);
    assert.ok(choose.rows.some(r=>r.item_id===F&&r.units.some(u=>u.unit==='bag')));assert.equal(/"quantity"/.test(JSON.stringify(choose)),false);
    // ---- who reads
    for(const who of ['sender','courier','both','lead','clerk'])await list(who);for(const who of ['taker','both','lead'])await list(who,two);await list('lead2',A.R);await list('maker',bakery);
    await closed(['taker','nobody','stranger','outsider','lead2'],'stock_transfers',{},one.scope);await closed(['sender','taker','nobody','outsider'],'stock_transfers',{},A.R);await closed(['sender','lead'],'stock_transfers',{},bakery.scope);await closed(['maker'],'stock_transfers',{},leaf);
    assert.deepEqual((await list('stranger',shop3)).targets.map(p=>p.site_id),[shop3.id],'another business sees its own places');

    // ======================================================================== sent
    await quiet(async()=>{for(const who of ['taker','clerk','lead','nobody','outsider','maker'])assert.equal((await send(who,'b04_dispatch_stock',load,one.scope)).status,403,who);
      await refused(send('sender','b04_dispatch_stock',{...load,to_location_id:shop3.place},one.scope),409,'TRANSFER_BETWEEN_BUSINESSES_HELD');await refused(send('sender','b04_dispatch_stock',{...load,lines:[goods(F,'100.5')]},one.scope),422,'stock_negative_not_allowed');
      assert.equal((await send('sender','b04_dispatch_stock',{...load,transfer_id:randomUUID()},one.scope)).status,400);});
    const k=key('way'),sent=await done('sender','b04_dispatch_stock',load,one.scope,k),again=await send('sender','b04_dispatch_stock',load,one.scope,k),id=sent.result_id;
    assert.deepEqual([again.body.status,again.body.receipt.result_id],['REPLAYED',id]);assert.equal((await list('maker',A.R)).transfers.length,1);
    assert.deepEqual([await balance('1300'),await balance('1350')],['7710','770'],'ten of flour at 50 and three of sugar at 90 left the shelf');
    const out=(await list('sender')).transfers[0],[flour,sugar]=out.lines;
    const end1=(s,code)=>({site_id:s.id,site_label:'Synthetic '+code,location_id:s.place,location_code:'STORE-'+code,scope_id:s.scope});
    assert.deepEqual((({dispatched_at,lines,...x})=>x)(out),{transfer_id:id,sheet_no:'OUT-1',state:'DISPATCHED',business_id:bakery.id,direction:'OUT',from:end1(one,'ONE'),to:end1(two,'TWO'),sent_by_me:true,received_by_me:false,
      can_receive:false,can_settle:[],why_not:null,events:[]});
    assert.deepEqual((({source_line_id,...x})=>x)(flour),{item_id:F,item_label:'Synthetic flour',lot_code:null,expiry_date:null,base_uom_id:kg,base_unit:'kg',precision:3,units:[{uom_id:kg,unit:'kg'},{uom_id:bag,unit:'bag'}],sent:'10',received:'0',returned:'0',lost:'0',on_the_way:'10'});
    const view=async(who,s,x=id)=>{const r=await row(x,who,s);return [r.direction,r.can_receive,r.can_settle,r.why_not];};
    assert.deepEqual([await view('taker',two),await view('courier',one),await view('lead',one),await view('lead',two),await view('lead',A.R),await view('maker',A.R),await view('lead2',A.R)],
      [['IN',true,[],null],['OUT',false,[],null],['OUT',false,['RETURNED','LOST'],null],['IN',false,[],'transfer_not_received_yet'],[null,false,['RETURNED','LOST'],'transfer_not_received_yet'],[null,false,[],null],[null,false,[],'transfer_not_received_yet']],
      'each sees the step that is theirs, and why it is not open yet');
    for(const [who,s] of [['sender',one],['taker',two],['lead',one]])assert.equal(money(await list(who,s)),false,who);
    assert.deepEqual([(await list('stranger',shop3)).transfers,(await list('maker',cafe)).transfers,(await list('clerk',three)).transfers],[[],[],[]]);for(const [who,s] of [['stranger',shop3],['clerk',three]])await refused(call(who,'stock_transfers',{after_transfer_id:id},s.scope),422,'transfer_unknown');

    // ======================================================================== received: less than was sent
    const s2=await sheet('taker','TRANSFER_IN','IN-1',two),came={transfer_id:id,lines:[arrived(flour,'8'),arrived(sugar,'3')],received_at:now(-200),sheet_id:s2};
    await quiet(async()=>{for(const who of ['sender','lead','clerk','stranger','outsider','maker'])assert.equal((await send(who,'b04_confirm_receipt',came,two.scope)).status,403,who);
      await refused(send('taker','b04_confirm_receipt',{...came,lines:[arrived(flour,'10.5')]},two.scope),422,'transfer_more_than_on_the_way');await refused(send('taker','b04_confirm_receipt',{...came,sheet_id:s1},two.scope),422,'stock_sheet_of_another_kind');});
    await done('taker','b04_confirm_receipt',came,two.scope);
    assert.deepEqual([await balance('1300'),await balance('1350')],['8380','100']);
    const part=await row(id,'taker',two);
    assert.deepEqual([part.state,part.received_by_me,part.why_not,part.lines.map(l=>[l.received,l.on_the_way])],['PART_RECEIVED',true,'transfer_already_received',[['8','2'],['3','0']]]);
    assert.deepEqual(part.events.map(({actual_at,...e})=>e),[{kind:'RECEIVED',sheet_no:'IN-1',reason:null,lines:[{source_line_id:flour.source_line_id,qty:'8'},{source_line_id:sugar.source_line_id,qty:'3'}]}]);
    assert.deepEqual([await view('lead',A.R),await view('lead',two),await view('lead2',two),await view('both',two)],[[null,false,['RECEIVED_LATER','RETURNED','LOST'],null],['IN',false,['RECEIVED_LATER'],null],['IN',false,['RECEIVED_LATER'],null],['IN',false,[],'transfer_already_received']]);

    // ======================================================================== the rest: two people
    const s3=await sheet('lead','TRANSFER_SETTLE','ST-1',one),lost={transfer_id:id,settlement_kind:'LOST',lines:[arrived(flour,'2')],reason:'Synthetic: fell off the van',actual_at:now(-100),sheet_id:s3};
    const ask=(q,who='lead')=>send(who,'request_transfer_settlement_approval',{...q,valid_until:until()},A.R),settle=(q,who='lead',s=one)=>send(who,'b04_settle_transfer',q,s.scope);
    const asked=async(q,...by)=>{const r=await ask(q);assert.equal(r.status,200,JSON.stringify(r.body));const x=r.body.receipt.approval_request_id;for(const who of by)assert.equal((await reviewBy(who,x)).status,200,who);return x;};
    const wait=async(who='lead',s=A.R)=>(await list(who,s)).requests,marks=async(who,s)=>(await wait(who,s)).map(r=>[r.request_id,r.state,r.can_finish,r.vote_not_counted,r.stale]);
    await quiet(async()=>{for(const who of ['sender','taker','clerk','nobody','outsider'])assert.equal((await ask(lost,who)).status,403,who);
      for(const who of ['taker','lead2','outsider'])assert.equal((await settle(lost,who)).status,403,who);
      await refused(settle(lost),409,'TRANSFER_SETTLEMENT_APPROVAL_HELD');await refused(ask({...lost,lines:[arrived(flour,'3')]}),422,'transfer_more_than_on_the_way');await refused(ask({...lost,sheet_id:s2}),422,'stock_sheet_of_another_kind');});
    const first=await asked(lost),[r1]=await wait();
    assert.deepEqual((({request_id,asked_at,valid_until,settlement,...x})=>x)(r1),{state:'SUBMITTED',mine:true,can_finish:false,vote_not_counted:false,stale:null,transfer_id:id,transfer_sheet_no:'OUT-1',from_site_label:'Synthetic ONE',to_site_label:'Synthetic TWO',
      sheet_no:'ST-1',amount:'100',currency:'XTS'},'two of flour at 50: nobody typed it');
    assert.deepEqual(r1.settlement,{...lost,lines:[{...lost.lines[0],item_label:'Synthetic flour',unit:'kg'}]},'the whole document, to finish later');
    const atShop=(await wait('lead',one))[0];assert.deepEqual([atShop.request_id,money(atShop)],[first,false]);assert.deepEqual(await wait('rev1',A.R).catch(()=>'closed'),'closed');assert.deepEqual([(await wait('clerk',one)),(await wait('sender',one)).map(r=>[r.mine,r.can_finish,money(r)])],[[],[[false,false,false]]],'only who asked and who may approve');
    assert.deepEqual([(await wait('sender',two).catch(()=>'closed')),(await wait('sender',three))],['closed',[]],'who approves reads it at the two shops of the shipment, not at a third');
    const subject=await read('rev1','review_subject',{request_id:first});
    assert.deepEqual([subject.action_key,subject.amount,subject.names.filter(n=>n.kind.startsWith('TRANSFER')).map(n=>[n.kind,n.label,n.from_label??n.sent,n.to_label??n.on_the_way])],
      ['SettleTransfer','100',[['TRANSFER','OUT-1','Synthetic ONE / STORE-ONE','Synthetic TWO / STORE-TWO'],['TRANSFER_LINE','Synthetic flour','10','2']]]);
    for(const [who,want] of [['rev1',false],['sender',true],['taker',true]])assert.equal((await read(who,'review_subject',{request_id:first})).involved,want,who);
    const worth=async amount=>(await admin.begin(async tx=>{await tx`SELECT api._aud_context(${A.T}::uuid)`;return tx`SELECT api._ui_settlement_refusal(${A.T}::uuid,${tx.json(await tx`SELECT document FROM pol.effect_subject WHERE request_id=${first}`.then(r=>r[0].document))},${amount}) why`;}))[0].why;
    assert.deepEqual([await worth('100'),await worth('99.99')],[null,'TRANSFER_ABOVE_APPROVAL_HELD']);
    assert.equal((await reviewBy('taker',first)).status,200);assert.deepEqual(await marks(),[[first,'APPROVED',false,true,null]],'approved by the one who received: of no use');
    await quiet(async()=>refused(settle(lost),422,'transfer_settled_by_a_handler'));
    // the same goods came back after all: the first question no longer fits once this one is settled
    const s4=await sheet('lead','TRANSFER_SETTLE','ST-2',one),returned={...lost,settlement_kind:'RETURNED',lines:[arrived(flour,'1')],reason:'Synthetic: still on the van',sheet_id:s4},second=await asked(returned,'rev1');
    assert.deepEqual((await marks()).find(r=>r[0]===second),[second,'APPROVED',true,false,null]);assert.deepEqual((await wait('lead2')).map(r=>r.request_id),[],'who asked nothing and reviews nothing sees none');
    assert.equal((await wait('sender',one)).find(r=>r.request_id===second).can_finish,false,'the right at the shop alone is not enough');
    await quiet(async()=>assert.equal((await settle(returned,'sender')).status,403));
    const sk=key('st');assert.equal((await send('lead','b04_settle_transfer',returned,one.scope,sk)).status,200);assert.equal((await send('lead','b04_settle_transfer',returned,one.scope,sk)).body.status,'REPLAYED');
    assert.deepEqual([await balance('1300'),await balance('1350'),await balance('5200')],['8430','50','0']);
    assert.deepEqual(await marks(),[[first,'APPROVED',false,true,'transfer_more_than_on_the_way']],'the engine\'s own word, before anybody tries');
    // it turned up at the other shop: that shop's paper, and the right there
    const s5=await sheet('lead','TRANSFER_SETTLE','ST-3',two),later={...lost,settlement_kind:'RECEIVED_LATER',lines:[arrived(flour,'0.5')],reason:'Synthetic: behind the door',sheet_id:s5};
    await asked(later,'rev1');const twin=await asked({...later,reason:'Synthetic: said twice'},'rev1');assert.equal((await settle(later,'lead',two)).status,200);
    assert.deepEqual((await marks()).find(r=>r[0]===twin),[twin,'APPROVED',false,false,'stock_sheet_already_used'],'approved, and still of no use');
    await quiet(async()=>refused(ask({...lost,lines:[arrived(flour,'0.5')],sheet_id:s4}),409,'stock_sheet_already_used'));
    const s6=await sheet('lead','TRANSFER_SETTLE','ST-4',one),gone={...lost,lines:[arrived(flour,'0.5')],sheet_id:s6};
    // lead2 may settle at TWO and at the root, but these goods left ONE
    const other=(await ask({...gone,reason:'Synthetic: asked by another'},'lead2')).body.receipt.approval_request_id;assert.equal((await reviewBy('rev1',other)).status,200);
    assert.deepEqual((await marks('lead2')).find(r=>r[0]===other),[other,'APPROVED',false,false,null]);assert.equal((await settle(gone,'lead2')).status,403);await asked(gone,'rev1');assert.equal((await settle(gone)).status,200);
    const end=await row(id);assert.deepEqual([end.state,end.can_settle,end.why_not,end.lines.map(l=>[l.sent,l.received,l.returned,l.lost,l.on_the_way]),end.events.map(e=>[e.kind,e.sheet_no,e.reason])],['SETTLED',[],null,[['10','8.5','1','0.5','0'],['3','3','0','0','0']],
      [['RECEIVED','IN-1',null],['RETURNED','ST-2','Synthetic: still on the van'],['RECEIVED_LATER','ST-3','Synthetic: behind the door'],['LOST','ST-4','Synthetic: fell off the van']]]);
    assert.deepEqual([await balance('1350'),await balance('5200')],['0','25']);assert.deepEqual([await view('lead',A.R),await view('lead',two)],[[null,false,[],null],['IN',false,[],null]],'nothing is left to say');
    assert.deepEqual((await list('lead',A.R)).sheets.map(s=>s.sheet_no),['ST-1'],'a paper that was used is gone');
    assert.deepEqual([(await list('clerk',one)).sheets.length,(await list('clerk',three)).sheets,(await list('clerk',three)).requests],[1,[],[]],'another shop of the same business has nothing of it');

    // M597: retry the original partial receipt after return, late arrival and loss closed the transfer.
    {
      const {isDeepStrictEqual}=await import('node:util');
      const events=await admin`SELECT id, occurrence_id FROM inv.transfer_event
        WHERE tenant_id=${A.T} AND transfer_id=${id} AND kind='RECEIVED' AND site_id=${two.id}
          AND evidence_id=${s2} AND sheet_no='IN-1'`;
      assert.equal(events.length,1);
      const event=events[0];
      assert.ok(isDeepStrictEqual(end.events[0],part.events[0]),'settlement retains the original IN-1 read');
      const receipts=await admin`SELECT c.id, c.idempotency_key, c.result_projection->>'transfer_event_id' AS result_id
        FROM ops.command_receipt c JOIN ops.occurrence o ON o.tenant_id=c.tenant_id AND o.id=c.occurrence_id
        WHERE c.tenant_id=${A.T} AND c.actor_id=${P.taker} AND c.scope_id=${two.scope}
          AND c.action_key='ConfirmReceipt' AND c.state='RECORDED' AND c.occurrence_id=${event.occurrence_id}
          AND o.actor_id=c.actor_id AND o.origin_namespace='inv.transfer_event' AND o.origin_id=${event.id}::text`;
      assert.equal(receipts.length,1);
      const original=receipts[0];
      assert.ok(original.idempotency_key && original.result_id===event.id,'original receipt binds this event');
      const audits=await admin`SELECT seq FROM aud.audit_record WHERE tenant_id=${A.T}
        AND subject_table='inv.transfer_event' AND subject_id=${event.id} AND occurrence_id=${event.occurrence_id}
        AND action_key='ConfirmReceipt' AND actor_id=${P.taker} AND scope_id=${two.scope}`;
      assert.equal(audits.length,1);

      // Compare full ordered rows in both fixture tenants. Keep keys and row contents out of diagnostics.
      const tables=['inv.transfer','inv.transfer_line','inv.transfer_event','inv.transfer_event_line',
        'ops.evidence_intent','ops.evidence_artifact','aud.evidence_receipt','inv.stock_lot','inv.stock_account',
        'inv.movement','inv.movement_reversal','fin.cost_layer','fin.cost_allocation_line','fin.cost_allocation_source_line',
        'fin.journal','fin.journal_line','pol.action_request','pol.review_decision','pol.review_intent_binding',
        'pol.review_intent_consumption','pol.effect_enforcement','ops.command_receipt','ops.occurrence','aud.audit_record'];
      const snapshot=async()=>Promise.all(tables.map(async table=>{
        const [schema,name]=table.split('.');
        const [r]=await admin`SELECT jsonb_agg(to_jsonb(t) ORDER BY t.tenant_id,t.id)::text AS contents
          FROM ${admin(schema)}.${admin(name)} t WHERE t.tenant_id IN (${A.T},${B.T})`;
        return r.contents;
      }));
      const changed={...came,lines:[arrived(flour,'7'),arrived(sugar,'3')]};
      assert.notEqual(P.both,P.taker);
      for(const [label,who,input,status,body] of [
        ['late replay','taker',came,200,{status:'REPLAYED',receipt:{result_id:event.id,command_receipt_id:original.id,
          audit_seq:audits[0].seq},effect_refs:[]}],
        ['changed quantity','taker',changed,409,{code:'conflict',reason:'idempotency_key_reused_with_different_payload',effect_refs:[]}],
        ['other receiver','both',came,409,{code:'conflict',reason:'idempotency_key_reused_by_another_actor',effect_refs:[]}],
        ['outside tenant','outsider',came,403,{code:'not_authorized',effect_refs:[]}]
      ]){
        const before=await snapshot();
        const reply=await send(who,'b04_confirm_receipt',input,two.scope,original.idempotency_key);
        const after=await snapshot();
        const touched=tables.filter((_,i)=>before[i]!==after[i]);
        const settled=await row(id);
        const balances=[await balance('1350'),await balance('5200')];
        assert.deepEqual(touched,[],label+' changed stored rows');
        assert.ok(isDeepStrictEqual(settled,end),label+' changed the settled read');
        assert.deepEqual(balances,['0','25'],label);
        assert.equal(reply.status,status,label);
        assert.ok(isDeepStrictEqual(reply.body,body),label+' unexpected response body');
      }
    }

    // ======================================================================== the sender does not receive; nothing came at all; a unit of twenty-five
    const s7=await sheet('both','TRANSFER_OUT','OUT-2',one),own=(await done('both','b04_dispatch_stock',{...load,lines:[goods(F,'1',bag)],sheet_id:s7,dispatched_at:now(-50)},one.scope)).result_id,bags=(await row(own)).lines[0];
    assert.deepEqual([bags.sent,await view('both',two,own),await view('taker',two,own)],['25',['IN',false,[],'transfer_received_by_its_sender'],['IN',true,[],null]]);
    const s8=await sheet('both','TRANSFER_IN','IN-2',two);await quiet(async()=>refused(send('both','b04_confirm_receipt',{transfer_id:own,lines:[arrived(bags,'1',bag)],received_at:now(),sheet_id:s8},two.scope),422,'transfer_received_by_its_sender'));
    const s9=await sheet('lead','TRANSFER_SETTLE','ST-5',one),whole={...lost,transfer_id:own,settlement_kind:'RETURNED',lines:[arrived(bags,'1',bag)],actual_at:now(),sheet_id:s9};await asked(whole,'rev1');assert.equal((await settle(whole)).status,200);
    assert.deepEqual([await view('taker',two,own),(await row(own)).state],[['IN',false,[],null],'SETTLED']);

    // ======================================================================== what is still on the way, and a hundred at a time
    const s10=await sheet('sender','TRANSFER_OUT','OUT-3',one),open=(await done('sender','b04_dispatch_stock',{...load,lines:[goods(F,'1')],sheet_id:s10,dispatched_at:now(-50)},one.scope)).result_id;
    assert.deepEqual([(await list('maker',A.R,{show:'OPEN'})).transfers.map(r=>r.transfer_id),(await list('maker',A.R)).transfers.map(r=>r.transfer_id)],[[open],[open,own,id]]);assert.equal((await call('maker','stock_transfers',{show:'CLOSED'},A.R)).status,422);
    const copies=n=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      for(const [table,own] of [['ops.occurrence',{id:"md5(x.id::text||g)::uuid",origin_id:"md5(x.id::text||g)::uuid"}],['inv.transfer',{id:"md5(x.id::text||g)::uuid",occurrence_id:"md5(x.occurrence_id::text||g)::uuid",sheet_no:"'C-'||g",evidence_id:"md5('e'||g)::uuid",created_at:"x.created_at-make_interval(secs=>g)"}],['inv.transfer_line',{id:"md5(x.id::text||g)::uuid",parent_id:"md5(x.parent_id::text||g)::uuid",movement_id:"md5('m'||g)::uuid"}]]){
        const cols=(await tx`SELECT attname FROM pg_attribute WHERE attrelid=${table}::regclass AND attnum>0 AND NOT attisdropped AND attgenerated=''`).map(c=>c.attname);
        await tx.unsafe(`INSERT INTO ${table} (${cols}) SELECT ${cols.map(c=>own[c]??'x.'+c)} FROM ${table} x, generate_series(1,${n}) g WHERE ${{'ops.occurrence':'x.id=(SELECT t.occurrence_id FROM inv.transfer t WHERE t.id=$1)','inv.transfer':'x.id=$1','inv.transfer_line':'x.parent_id=$1'}[table]}`,[open]);}});
    await copies(98);const p1=await list('maker',A.R),p2=await list('maker',A.R,{after_transfer_id:p1.next_after});
    assert.deepEqual([p1.transfers.length,p1.next_after,p2.transfers.length,p2.next_after,new Set([...p1.transfers,...p2.transfers].map(r=>r.transfer_id)).size],[100,p1.transfers[99].transfer_id,1,null,101]);
    assert.equal((await list('maker',A.R,{show:'OPEN'})).transfers.length,99);

    // ---- a shop that has paused is not offered any more
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO org.site_lifecycle SELECT * FROM jsonb_populate_record(NULL::org.site_lifecycle,${tx.json({id:randomUUID(),tenant_id:A.T,version:1,created_at:now(-900),updated_at:now(-900),site_id:three.id,kind:'PAUSE',seq:1,effective_at:now(-1000),reason:'Synthetic: paused',disposition_plan_id:randomUUID(),actor_id:P.owner,authority_decision_id:randomUUID(),observed_at:now(-900),
        idempotency_key:key('pz'),payload_hash:'0'.repeat(64)})})`;});
    const left=await list('maker',A.R);assert.deepEqual([left.places,left.targets].map(l=>l.map(p=>p.site_label)),[['CAF','FAR','ONE','TWO'],['CAF','FAR','ONE','TWO']].map(l=>l.map(x=>'Synthetic '+x)));

    // ---- a worth with more places than an approval can carry: the ceiling is the next amount it can
    await bring(one,'Synthetic salt','3','10');
    const s11=await sheet('sender','TRANSFER_OUT','OUT-5',one),odd=(await done('sender','b04_dispatch_stock',{...load,lines:[goods(items['Synthetic salt'],'1')],sheet_id:s11,dispatched_at:now(-50)},one.scope)).result_id;
    const s12=await sheet('lead','TRANSFER_SETTLE','ST-6',one),thirds={...lost,transfer_id:odd,lines:[arrived((await row(odd)).lines[0],'1')],actual_at:now(),sheet_id:s12};await asked(thirds,'rev1');
    assert.deepEqual([(await wait()).find(r=>r.transfer_id===odd).amount,(await balance('1350')).slice(-6)],['12.857143','714286'],'90 for seven, and one of them is lost');assert.equal((await settle(thirds)).status,200);

    // ---- without the live synthetic marker
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('maker','stock_transfers',{},A.R),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'stock_transfers',{},A.R);
      await assert.rejects(()=>H.as('lead',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('lead')},${A.T}::uuid,${A.R}::uuid,'SettleTransfer',${tx.json({})})`),/SYNTHETIC_CONTEXT_REQUIRED/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({transfer:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
