// PB2 (Center H-21.39): goods made from other goods, through the production route (read 234, commands of C10-ENGINE in 213, 214 and 203). Throwaway synthetic database only.
//   * an order is released from the recipe in force; its materials leave the shelf and may come back; what came out is written down: nobody types a line number, a lot choice or an amount;
//   * the page says what this person may do at this shop, what is missing, what the recipe asks for and what is in the pot;
//   * where the recipe was not followed or goods were spoiled, another person agrees first, and not one who handled the materials; the amount comes from the books;
//   * a yield is taken back and an order is cancelled only with another person; other shops, other businesses, other workspaces and refusals.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validUseLines,validMadeLines,validSpoiledLines} from '../src/ops-production.ts';
import {isUuid} from '../src/contract.ts';

const OPS=['release_work_order','consume_inputs','return_inputs','record_yield','request_yield_approval','request_work_order_cancellation','cancel_work_order','request_yield_reversal_approval','reverse_yield'];
if (process.argv.length===2) {
  test('The steps of production are listed only with the read that feeds them',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const [live,want] of [[[],[]],[['work_orders'],OPS]]){
      const {body}=await createWorkspaceConsoleRoute({visibility:'BUILT',built:async()=>new Set(['status',...OPS,...live])})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      assert.deepEqual([...(body.screens.production?.ops??[])].sort(),[...want].sort());assert.deepEqual(OPS.filter(op=>body.ops[op]!==undefined),want);
    }
  });
  test('What is taken, made and spoiled is whole and exact, and nobody has to know a number the system makes',()=>{
    const id=randomUUID(),bad={item_id:id,uom_id:id,qty:'1.5'},use={...bad,location_id:id},lot={...use,lot_code:'A-1',expiry_date:'2028-02-29'};
    assert.ok(validUseLines([use,use],isUuid)&&validMadeLines([use,{...use,lot_code:'A-1'},lot],isUuid)&&validMadeLines([],isUuid)&&validSpoiledLines([],isUuid)&&validSpoiledLines([bad],isUuid));
    assert.equal(validUseLines([],isUuid),false);
    for(const [check,line] of [[validUseLines,use],[validMadeLines,use],[validSpoiledLines,bad]])
      for(const x of [null,{},[null],Array(1001).fill(line),[{...line,line_key:'1'}],[{...line,qty:1}],[{...line,qty:'0'}],[{...line,qty:'-1'}],[{...line,qty:'01'}],[{...line,item_id:'x'}],[{...line,uom_id:null}],[{...line,lot_id:id}],[{...line,location_id:'x'}]])
        assert.equal(check(x,isUuid),false,JSON.stringify(x)?.slice(0,90));
    for(const x of [{...use,expiry_date:'2028-01-01'},{...lot,expiry_date:'2027-02-29'},{...lot,expiry_date:'soon'},{...lot,lot_code:'a b'},{...lot,lot_code:''}])assert.equal(validMadeLines([x],isUuid),false,JSON.stringify(x));
    assert.equal(validUseLines([lot],isUuid),false);
  });
  test('An order is released, cooked, finished, taken back and cancelled, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-make-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_make')
        psql(run_pg.migration_sql(Path('migrations')),db='app_make')
        subprocess.run(['node','tests/app-work-orders.test.mjs',str(sock),'app_make'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.production,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','head','cook','baker','lead','lead2','clerk','nobody','stranger',...ROUTE_MEMBERS];
  const H=await uiHarness('mk',[...members,'outsider'],{socketDir,database});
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
      for(const t of ['mfg.work_order','mfg.wip_record','mfg.input_return','mfg.yield','mfg.yield_reversal','mfg.work_order_cancellation','inv.movement','fin.journal','fin.cost_layer','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
        assert.equal(d[t],undefined,t);};

    // ---- fixtures: one entity with a business of two sites and a second business; units, goods, accounts, open period, methods, recipes
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-receipt',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-receipt',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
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
    const one=await newSite(bakery,'ONE'),two=await newSite(bakery,'TWO'),shop3=await newSite(cafe,'CAF');
    const publish=async(code,kind,precision)=>(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${code},${kind},${precision}::integer) AS id`)[0].id;
    const kg=await publish('kg','MASS',3),pc=await publish('pc','COUNT',0),bag=await publish('bag','COUNT',0);
    const items={};for(const [name,unit] of [['flour',kg],['salt',kg],['milk',kg],['bread',pc],['curd',kg],['cake',pc]])items[name]=(await done('owner','register_item',{item_name:'Synthetic '+name,item_kind:'GOODS',base_uom_id:unit})).item_id;
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if(state==='HELD')await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'134')`;
    // the bakery makes goods, the cafe does not
    await A.grant('owner','SetBusinessOption');await grantAt('owner','SetBusinessOption',leaf);
    await H.as('owner',tx=>tx`SELECT * FROM api.set_business_option(${S('owner')},${A.T}::uuid,${tx.json({entity_id:entity,business_id:bakery.id,option_key:'pack.production',mode:'VALUE',value:'true',reason:'synthetic option',expected_revision:0})},${key('op')})`);
    for(const b of [bakery,cafe]){await grantAt('owner','SetBusinessItemProfile',b.scope);
      for(const [name,id] of Object.entries(items))
        await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:b.id,item_id:id,expected_revision:0,effective_from:now(300),roles:['RAW_MATERIAL','SELLABLE'],can_buy:true,can_sell:true,can_stock:true,
          can_manufacture:b===bakery&&['bread','curd'].includes(name),can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:name==='curd'?'LOT':'BULK',expiry_required:name==='curd',valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,
          stock_uom_id:unitOf(name),purchase_uom_id:unitOf(name),sales_uom_id:unitOf(name)})},${key('p')})`);}
    function unitOf(name){return ['bread','cake'].includes(name)?pc:kg;}
    await fixture.period(entity,'2020-01-01','2035-12-31');
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,numerator,denominator,rounding,effective_from,item_id)
        VALUES (${randomUUID()},${A.T},1,now(),now(),${bag},${kg},25,1,'HALF_EVEN','2025-01-01T00:00:00Z',${items.flour})`;
      // FIXTURE: the shops' clock (a lot has a day), and the two registered methods
      for(const b of [bakery,cafe])await tx`INSERT INTO org.locale_policy (id,tenant_id,occurrence_id,version,created_at,state,scope_id,business_id,entity_id,locale,timezone,currency,jurisdiction,effective_from,review_id,language_profile_key,language_resource_manifest_digest,
          terminology_bundle_digest,fallback_profile_keys,change_mode,prior_id,actor_id,authority_decision_id)
        SELECT ${randomUUID()},${A.T},${randomUUID()},1,now(),'EFFECTIVE',${b.scope},${b.id},${entity},p.formatter,'UTC','XTS','XX','2025-01-01T00:00:00Z',NULL,p.profile_key,p.manifest_digest,p.terminology_bundle_digest,p.fallback_profile_keys,'BOOTSTRAP',NULL,${P.owner},${randomUUID()}
          FROM org.language_profile p ORDER BY p.profile_key LIMIT 1`;});
    const register=async(version,schema)=>{const id=randomUUID();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${id},${A.T},'method_version_ref',${version},${A.R},${schema},${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});return id;};
    const method=await register('ApproveOpening/1','c10.stock-valuation-method.r1');await register('PublishRecipeBOM/1','c10.recipe-method/1');
    const account={};
    for(const [code,kind] of [['1300','ASSET'],['2100','LIABILITY'],['5200','EXPENSE'],['1360','ASSET']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await A.grant('owner','SetAccountRole');await grantAt('owner','SetAccountRole',leaf);
    const role=(role_key,code)=>done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    await role('INVENTORY','1300');await role('STOCK_WASTE','5200');
    // head releases and cancels, cook takes and brings back, baker writes down what came out, lead may do that too and ask for an approval; lead2 only at the root; clerk writes papers
    for(const s of [one,two])for(const [who,...actions] of [['head','ReleaseWorkOrder'],['cook','ConsumeInputs','ReturnInputs'],['baker','RecordYield'],['lead','RecordYield','ReverseYield'],['clerk','OpenEvidenceIntent','RegisterStockSheetEvidence']])
      for(const a of actions)await grantAt(who,a,s.scope);
    for(const [who,...actions] of [['head','CancelWorkOrder'],['lead','RecordYield','ReverseYield','CancelWorkOrder'],['lead2','RecordYield','ReverseYield'],['baker','ReviewAction'],['cook','ReviewAction'],['owner','PublishRecipeBOM']])for(const a of actions)await A.grant(who,a);
    for(const a of ['ReleaseWorkOrder','ConsumeInputs','ReturnInputs','RecordYield','ReverseYield'])await grantAt('stranger',a,shop3.scope);
    await grantAt('nobody','RegisterItem',one.scope);await B.grant('outsider','RecordYield');await grantAt('owner','PublishRecipeBOM',bakery.scope);
    for(const a of ['PublishRecipeBOM','CancelWorkOrder'])await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,${a}::text,'NONMONETARY'::text)`);
    await new Promise(r=>setTimeout(r,1200));     // the item profiles are in force
    const policy=(await admin`SELECT x.policy_version_id p FROM pol.effective_approval_settings(${A.T}::uuid,${A.R}::uuid,'IssueStock',clock_timestamp()) x`)[0].p;
    const bring=async(site,item,qty,value,b=bakery)=>{const occ=randomUUID();
      await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES (${occ},${A.T},1,now(),now(),'inv.synthetic',${occ},${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED')`;
      await admin`SELECT api._post_stock_movement(${A.T}::uuid,${occ}::uuid,'inv.synthetic:1',${policy}::uuid,clock_timestamp(),${admin.json({direction:'RECEIPT',entity_id:entity,business_id:b.id,
        location_id:site.place,item_id:items[item],qty,uom_id:kg,inventory_account_id:account['1300'],offset_account_id:account['2100'],method_version_ref:method,value})}::jsonb,NULL::uuid)`;};
    await bring(one,'flour','100','5000');await bring(one,'salt','10','200');await bring(one,'milk','30','100');

    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return send(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const agree=async(who,id)=>{const r=await reviewBy(who,id);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.receipt;};
    const list=(who,s=one,input={})=>read(who,'work_orders',input,s.scope??s),row=async(id,who='maker',s=one)=>(await list(who,s)).orders.find(r=>r.work_order_id===id);
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const books=async()=>[await balance('1300'),await balance('1360'),await balance('5200')];
    const sheet=async(sheet_kind,sheet_no,s=one)=>{const {intent_id}=await done('clerk','open_stock_sheet',{sheet_kind,sheet_no,expires_at:until()},s.scope);
      return (await done('clerk','register_stock_sheet',{intent_id,sheet_kind,sheet_no,captured_at:now(-1000)},s.scope)).artifact_id;};
    const line=(item,qty,uom_id=unitOf(item),place=one.place)=>({item_id:items[item],uom_id,qty,location_id:place}),loss=(item,qty)=>({item_id:items[item],uom_id:unitOf(item),qty});

    // ======================================================================== before anything is made: the recipe, the switch, the accounts
    const empty=await list('head');
    assert.deepEqual([empty.site_id,empty.business_id,empty.switch_on,empty.recipes,empty.orders,empty.next_after,empty.sheets,empty.more_sheets,empty.requests,empty.missing_roles],
      [one.id,bakery.id,true,[],[],null,[],false,[],[{business_id:bakery.id,business_label:'Synthetic bakery',role_key:'WORK_IN_PROGRESS'}]]);
    // published by the engine's own commands (196); the page of recipes is another one
    const cook=async(item,batch,lines,revision=1,from=1200)=>{const q={business_id:bakery.id,output_item_id:items[item],revision,input_lines:lines.map(([i,qty],n)=>({line_key:'R'+n,item_id:items[i],qty,uom_id:unitOf(i)})),planned_yield:batch,routing_ref:null,effective_from:now(from)};
      const [r]=await H.as('owner',tx=>tx`SELECT * FROM api.request_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'PublishRecipeBOM'::text,${tx.json(q)}::jsonb,'synthetic recipe'::text,'{}'::uuid[],NULL::bigint,${until()}::timestamptz,${key('ra')}::text)`);
      let review_id;for(const who of ['rev1','rev2'].slice(0,r.required_reviewers))review_id=(await agree(who,r.request_id)).review_id;
      await H.as('owner',tx=>tx`SELECT * FROM api.publish_recipe_bom(${S('owner')},${A.T}::uuid,${tx.json({...q,review_id})},${key('rb')})`);};
    // salt twice, in two steps of the same recipe: it is one material
    await cook('bread','10',[['flour','5'],['salt','0.06'],['salt','0.04']]);await cook('curd','3',[['milk','1']]);await new Promise(r=>setTimeout(r,1400));await cook('bread','10',[['flour','6'],['salt','0.1']],2,3600000);
    const ready=await list('head');
    assert.deepEqual([ready.switch_on,(await list('maker',A.R)).switch_on,(await list('stranger',shop3)).switch_on,(await list('stranger',shop3)).recipes],[true,null,false,[]]);
    assert.deepEqual(ready.recipes.map(({bom_version_id,...x})=>x),[
      {business_id:bakery.id,output_item_id:items.bread,item_label:'Synthetic bread',base_uom_id:pc,unit:'pc',precision:0,base_output_qty:'10',can_make:true,lines:[{item_id:items.flour,item_label:'Synthetic flour',base_qty:'5',unit:'kg'},{item_id:items.salt,item_label:'Synthetic salt',base_qty:'0.1',unit:'kg'}]},
      {business_id:bakery.id,output_item_id:items.curd,item_label:'Synthetic curd',base_uom_id:kg,unit:'kg',precision:3,base_output_qty:'3',can_make:true,lines:[{item_id:items.milk,item_label:'Synthetic milk',base_qty:'1',unit:'kg'}]}],'the one in force, not the one that comes');
    const [bread,curd]=ready.recipes;
    assert.deepEqual([ready.places,(await list('maker',A.R)).places.map(p=>p.site_label),(await list('maker',bakery)).places.length],[[{location_id:one.place,location_code:'STORE-ONE',site_id:one.id,site_label:'Synthetic ONE'}],['Synthetic CAF','Synthetic ONE','Synthetic TWO'],2]);
    const MAY=['release','take','give_back','finish','ask_finish','cancel','undo'],may=async(who,s=one,input={})=>(await list(who,s,input)).may;
    for(const [who,s,...want] of [['head',one,1,0,0,0,0,1,0],['cook',one,0,1,1,0,0,0,0],['baker',one,0,0,0,1,0,0,0],['lead',one,0,0,0,1,1,1,1],['clerk',one,0,0,0,0,0,0,0],['stranger',shop3,1,1,1,1,0,0,0]])
      assert.deepEqual(await may(who,s),Object.fromEntries(MAY.map((k,n)=>[k,want[n]===1])),who);
    assert.deepEqual([await may('lead',A.R),(await may('lead',A.R,{site_id:one.id})).undo,(await may('lead2',A.R,{site_id:one.id})).undo],[null,true,false],'one shop of the workspace; the right at the root alone is not enough');
    // ---- who reads
    for(const who of ['head','cook','baker','lead','clerk','maker'])await list(who,two);for(const who of ['lead','lead2','maker'])await list(who,A.R);
    await closed(['nobody','stranger','outsider','lead2'],'work_orders',{},one.scope);await closed(['cook','clerk','nobody','outsider'],'work_orders',{},A.R);await closed(['head','lead'],'work_orders',{},bakery.scope);await closed(['maker'],'work_orders',{},leaf);
    await refused(call('head','work_orders',{site_id:two.id},one.scope),422,'site_unknown');await refused(call('lead','work_orders',{site_id:randomUUID()},A.R),422,'site_unknown');assert.equal((await call('head','work_orders',{show:'CLOSED'},one.scope)).status,422);

    // ======================================================================== released
    const plan=(q,over={})=>({bom_version_id:q.bom_version_id,output_item_id:q.output_item_id,planned_qty:'20',planned_start:now(),site_id:one.id,...over});
    const late=plan(bread);
    await quiet(async()=>refused(send('head','release_work_order',late,one.scope),409,'ACCOUNT_ROLE_UNASSIGNED'));await role('WORK_IN_PROGRESS','1360');assert.deepEqual((await list('head')).missing_roles,[]);
    await quiet(async()=>{for(const who of ['cook','baker','lead','clerk','nobody','stranger','outsider'])assert.equal((await send(who,'release_work_order',late,one.scope)).status,403,who);
      await refused(send('head','release_work_order',{...late,output_item_id:items.curd},one.scope),422,'work_order_recipe_of_another_item');await refused(send('head','release_work_order',{...late,planned_qty:'0.5'},one.scope),422,'stock_qty_precision');
      assert.equal((await send('head','release_work_order',{...late,business_id:bakery.id},one.scope)).status,400);});
    const k=key('wo'),id=(await done('head','release_work_order',late,one.scope,k)).result_id,again=await send('head','release_work_order',late,one.scope,k);
    assert.deepEqual([again.body.status,again.body.receipt.result_id,(await list('maker',A.R)).orders.length],['REPLAYED',id,1]);
    const mat=(item,planned_qty,used_qty,units=[{uom_id:kg,unit:'kg'}])=>({item_id:items[item],item_label:'Synthetic '+item,base_uom_id:kg,unit:'kg',precision:3,units,planned_qty,used_qty}),bags=[{uom_id:kg,unit:'kg'},{uom_id:bag,unit:'bag'}];
    const fresh=await row(id,'cook');
    assert.deepEqual((({planned_start,open_from,...x})=>x)(fresh),{work_order_id:id,work_order_no:1,state:'RELEASED',site_id:one.id,site_label:'Synthetic ONE',output_item_id:items.bread,item_label:'Synthetic bread',base_uom_id:pc,unit:'pc',precision:0,units:[{uom_id:pc,unit:'pc'}],
      planned_qty:'20',by_lot:false,expiry_required:false,materials:[mat('flour','10','0',bags),mat('salt','0.2','0')],taken:[],made:null});
    assert.deepEqual([Date.parse(fresh.planned_start),Date.parse(fresh.open_from)],[Date.parse(late.planned_start),Date.parse(late.planned_start)]);
    assert.equal(/"(amount|value|average_cost|currency)"/.test(JSON.stringify(await list('maker'))),false);

    // ======================================================================== its materials: taken, and a part of them back
    const u1=await sheet('INPUT_USE','USE-1'),use={work_order_id:id,lines:[line('flour','11'),line('salt','0.2')],actual_at:now(),sheet_id:u1};
    assert.deepEqual((await list('cook')).sheets.map(({registered_at,...x})=>x),[{sheet_id:u1,sheet_no:'USE-1',sheet_kind:'INPUT_USE',site_id:one.id,site_label:'Synthetic ONE'}]);assert.deepEqual((await list('cook',two)).sheets,[]);
    assert.deepEqual((await read('maker','stock_places',{},A.R)).sheets,[],'its paper is not among those of waste, use and counts');
    await quiet(async()=>{for(const who of ['head','baker','lead','clerk','stranger','outsider'])assert.equal((await send(who,'consume_inputs',use,one.scope)).status,403,who);
      await refused(send('cook','consume_inputs',{...use,lines:[line('milk','1')]},one.scope),409,'INPUT_NOT_IN_RECIPE_HELD');await refused(send('cook','consume_inputs',{...use,lines:[line('flour','101')]},one.scope),422,'stock_negative_not_allowed');});
    const taken=await done('cook','consume_inputs',use,one.scope);assert.deepEqual(await books(),['4746','554','0'],'eleven of flour at 50, a fifth of salt at 20');
    let now1=await row(id,'cook');const [flour,salt]=now1.taken;
    assert.deepEqual([now1.state,now1.materials.map(m=>m.used_qty),(await list('cook')).sheets],['IN_PROGRESS',['11','0.2'],[]]);
    assert.deepEqual((({source_line_id,actual_at,...x})=>x)(flour),{issue_ref:taken.result_id,item_id:items.flour,item_label:'Synthetic flour',base_uom_id:kg,lot_code:null,location_code:'STORE-ONE',base_qty:'11',returned_qty:'0',sheet_no:'USE-1'});assert.equal(Date.parse(flour.actual_at),Date.parse(use.actual_at));
    const giveBack=async(l,qty,no)=>({work_order_id:id,issue_ref:l.issue_ref,lines:[{source_line_id:l.source_line_id,item_id:l.item_id,uom_id:kg,qty}],actual_at:now(),sheet_id:await sheet('INPUT_RETURN',no)}),b1=await giveBack(flour,'1','BACK-1');
    await quiet(async()=>{for(const who of ['head','baker','clerk','outsider'])assert.equal((await send(who,'return_inputs',b1,one.scope)).status,403,who);assert.notEqual((await send('cook','return_inputs',{...b1,lines:[{...b1.lines[0],qty:'12'}]},one.scope)).status,200);});
    await done('cook','return_inputs',b1,one.scope);now1=await row(id);assert.deepEqual([now1.taken.map(t=>[t.base_qty,t.returned_qty]),now1.materials.map(m=>m.used_qty),await books()],[[['11','1'],['0.2','0']],['10','0.2'],['4796','504','0']]);

    // ======================================================================== what came out, by the recipe: nobody else is asked
    const y1=await sheet('YIELD','OUT-1'),came={work_order_id:id,output_lines:[line('bread','20')],waste_lines:[],actual_at:now(),sheet_id:y1};
    const ask=(q,who='lead')=>send(who,'request_yield_approval',{...q,valid_until:until()},A.R),finish=(q,who='lead')=>send(who,'record_yield',q,one.scope);
    await quiet(async()=>{for(const who of ['head','cook','clerk','lead2','outsider'])assert.equal((await finish(came,who)).status,403,who);await refused(ask(came),422,'yield_needs_no_approval');
      await refused(finish({...came,output_lines:[line('curd','20')]},'baker'),409,'YIELD_OTHER_GOODS_HELD');await refused(finish({...came,output_lines:[{...line('bread','20'),lot_code:'B-1'}]},'baker'),422,'made_lot_not_tracked');});
    const first=(await done('baker','record_yield',came,one.scope)).result_id,over=await row(id);
    assert.deepEqual([over.state,(({made_at,...x})=>x)(over.made),Date.parse(over.made.made_at),await books()],['COMPLETED',{yield_id:first,output_qty:'20',waste_qty:'0',sheet_no:'OUT-1',lots:[]},Date.parse(came.actual_at),['5300','0','0']]);
    const y1b=await sheet('YIELD','OUT-1b');await quiet(async()=>refused(finish({...came,sheet_id:y1b},'baker'),422,'work_order_completed'));

    // ======================================================================== taken back: two people, and not the one who wrote it
    const wrong=await sheet('YIELD','UNDO-1'),undo={yield_id:first,reason:'Synthetic: eighteen, not twenty',sheet_id:wrong};
    const askUndo=(q,who='lead')=>send(who,'request_yield_reversal_approval',{...q,valid_until:until()},A.R),undone=(q,who='lead')=>send(who,'reverse_yield',q,one.scope);
    await quiet(async()=>{for(const who of ['baker','cook','head','outsider'])assert.equal((await askUndo(undo,who)).status,403,who);for(const who of ['baker','lead2','outsider'])assert.equal((await undone(undo,who)).status,403,who);
      await refused(undone(undo),409,'YIELD_REVERSAL_APPROVAL_HELD');});
    const requested=async r=>{const x=await r;assert.equal(x.status,200,JSON.stringify(x.body));return x.body.receipt.approval_request_id??x.body.receipt.request_id;};
    const wait=async(who='lead',s=A.R)=>(await list(who,s)).requests,marks=async(...a)=>(await wait(...a)).map(r=>[r.request_id,r.state,r.can_finish,r.vote_not_counted,r.stale]);
    const r1=await requested(askUndo(undo)),[w1]=await wait();
    assert.deepEqual((({asked_at,valid_until,...x})=>x)(w1),{request_id:r1,action_key:'ReverseYield',state:'SUBMITTED',mine:true,can_finish:false,vote_not_counted:false,stale:null,work_order_id:id,work_order_no:1,site_id:one.id,site_label:'Synthetic ONE',reversal:undo});
    const subject=await read('rev1','review_subject',{request_id:r1});
    assert.deepEqual([subject.action_key,subject.amount,subject.involved,subject.names.filter(n=>n.kind==='YIELD').map(({id,made_at,...n})=>n)],['ReverseYield','504',false,[{kind:'YIELD',label:'1',site_label:'Synthetic ONE',item_label:'Synthetic bread',made:'20',spoiled:'0',unit:'pc',sheet_no:'OUT-1'}]]);
    for(const [who,want] of [['baker',true],['cook',false]])assert.equal((await read(who,'review_subject',{request_id:r1})).involved,want,who);
    await agree('baker',r1);assert.deepEqual(await marks(),[[r1,'APPROVED',false,true,null]],'approved by the one who wrote it down: of no use');await quiet(async()=>refused(undone(undo),422,'yield_reversal_approved_by_its_writer'));
    const undo2={...undo,reason:'Synthetic: eighteen'},r2=await requested(askUndo(undo2));await agree('rev1',r2);assert.deepEqual((await marks()).find(m=>m[0]===r2),[r2,'APPROVED',true,false,null]);
    assert.deepEqual([(await marks('lead',one)).length,(await marks('lead',two)),(await marks('lead2')),(await marks('clerk',one)),(await marks('maker',bakery)).length],[2,[],[],[],2],'at the shop of the order; who asked, who approves and the Owner');
    assert.equal((await undone(undo2)).status,200);const open=await row(id);assert.deepEqual([open.state,open.made,await books(),(await list('clerk')).sheets.map(s=>s.sheet_no)],['IN_PROGRESS',null,['4796','504','0'],['OUT-1b']]);
    assert.ok(Date.parse(open.open_from)>Date.parse(came.actual_at),'nothing is entered before it was taken back');assert.deepEqual((await marks()).map(m=>m.slice(1)),[['APPROVED',false,true,'yield_already_reversed']]);

    // ======================================================================== the recipe was not followed: another person agrees to exactly this, and not one who cooked
    const y2=await sheet('YIELD','OUT-2'),less={work_order_id:id,output_lines:[line('bread','18')],waste_lines:[loss('bread','2')],actual_at:now(),sheet_id:y2};
    await quiet(async()=>{for(const who of ['baker','cook','head','outsider'])assert.equal((await ask(less,who)).status,403,who);await refused(finish(less),409,'YIELD_APPROVAL_HELD');await refused(ask({...less,sheet_id:y1}),409,'stock_sheet_already_used');});
    const r3=await requested(ask(less)),w3=(await wait()).find(r=>r.request_id===r3);assert.deepEqual([w3.action_key,w3.yield,w3.stale],['RecordYield',less,null],'the whole document, to finish later');
    const pot=await read('rev1','review_subject',{request_id:r3}),order=pot.names.find(n=>n.kind==='WORK_ORDER');
    assert.deepEqual([pot.amount,order.label,order.item_label,order.planned,order.unit,order.state,order.materials.map(m=>[m.item_label,m.planned_qty,m.used_qty,m.unit])],['504','1','Synthetic bread','20','pc','IN_PROGRESS',[['Synthetic flour','10','10','kg'],['Synthetic salt','0.2','0.2','kg']]]);
    assert.deepEqual([(await read('cook','review_subject',{request_id:r3})).involved,(await read('baker','review_subject',{request_id:r3})).involved],[true,false]);
    await agree('cook',r3);assert.deepEqual((await marks()).find(m=>m[0]===r3),[r3,'APPROVED',false,true,null]);await quiet(async()=>refused(finish(less),422,'yield_approved_by_a_handler'));
    const r4=await requested(ask({...less,actual_at:less.actual_at.replace('Z','+00:00'),output_lines:[line('bread','17')],waste_lines:[loss('bread','3')]}));await agree('rev1',r4);
    const less2={...less,output_lines:[line('bread','17')],waste_lines:[loss('bread','3')]};assert.deepEqual((await marks()).find(m=>m[0]===r4),[r4,'APPROVED',true,false,null]);
    // one more kilo of flour after the approval: it was for exactly what was in the pot then
    const more={...use,lines:[line('flour','1')],actual_at:now(-1),sheet_id:await sheet('INPUT_USE','USE-2')};
    await done('cook','consume_inputs',{...more,actual_at:less.actual_at},one.scope);assert.deepEqual((await marks()).find(m=>m[0]===r4),[r4,'APPROVED',false,false,'YIELD_APPROVAL_HELD']);await quiet(async()=>refused(finish(less2),409,'YIELD_APPROVAL_HELD'));
    const r5=await requested(ask(less2));await agree('rev1',r5);await quiet(async()=>assert.equal((await finish(less2,'lead2')).status,403));assert.equal((await finish(less2)).status,200);
    const end=await row(id);assert.deepEqual([end.state,end.made.output_qty,end.made.waste_qty,await books()],['COMPLETED','17','3',['5300','0','0']],'the good ones carry the whole cost');
    assert.deepEqual((await marks()).filter(m=>m[0]!==r1).map(m=>[m[0],m[4]]).sort(),[[r3,'work_order_completed'],[r4,'work_order_completed']].sort());

    // ======================================================================== goods by lot, a worth with more places than an approval can carry, and nothing good at all
    const oc=(await done('head','release_work_order',plan(curd,{planned_qty:'1'}),one.scope)).result_id,c0=await row(oc);assert.deepEqual([c0.work_order_no,c0.by_lot,c0.expiry_required,c0.materials.map(m=>m.planned_qty)],[2,true,true,['0.333']]);
    await done('cook','consume_inputs',{work_order_id:oc,lines:[line('milk','1')],actual_at:now(),sheet_id:await sheet('INPUT_USE','USE-3')},one.scope);assert.equal((await balance('1360')).slice(0,5),'3.333');
    const jar={work_order_id:oc,output_lines:[{...line('curd','2.5'),lot_code:'C-1',expiry_date:'2035-01-31'}],waste_lines:[],actual_at:now(),sheet_id:await sheet('YIELD','OUT-3')};
    await quiet(async()=>refused(ask({...jar,output_lines:[line('curd','2.5')]}),422,'made_lot_required'));
    const r6=await requested(ask(jar));assert.equal((await read('rev1','review_subject',{request_id:r6})).amount,'3.333334');await agree('rev1',r6);assert.deepEqual((await wait()).find(r=>r.request_id===r6).yield,jar);assert.equal((await finish(jar)).status,200);
    assert.deepEqual((await row(oc)).made.lots,[{lot_code:'C-1',expiry_date:'2035-01-31'}]);
    const ob=(await done('head','release_work_order',plan(bread,{planned_qty:'10'}),one.scope)).result_id;
    // somebody who only took the materials, and brought nothing back, is no second person either
    await grantAt('baker','ConsumeInputs',one.scope);await done('baker','consume_inputs',{work_order_id:ob,lines:[line('flour','5'),line('salt','0.1')],actual_at:now(),sheet_id:await sheet('INPUT_USE','USE-4')},one.scope);
    const burnt={work_order_id:ob,output_lines:[],waste_lines:[loss('bread','10')],actual_at:now(),sheet_id:await sheet('YIELD','OUT-4')},before=await books();
    const r8=await requested(ask(burnt)),last=async()=>(await marks()).find(m=>m[0]===r8).slice(1);
    assert.deepEqual([(await read('baker','review_subject',{request_id:r8})).involved,(await read('cook','review_subject',{request_id:r8})).involved],[true,false]);
    await agree('rev1',r8);assert.deepEqual(await last(),['APPROVED',true,false,null]);
    // the right at the root is taken back after the approval: the shop's own right is not enough, and the page does not offer it
    const root=v=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;assert.equal((await tx`UPDATE iam.authority_grant SET revoked_at=${v} WHERE tenant_id=${A.T} AND scope_id=${A.R} AND action_key='RecordYield' AND membership_id IN (SELECT id FROM iam.membership WHERE tenant_id=${A.T} AND principal_id=${P.lead})`).count,1);});
    await root(now());assert.deepEqual((await list('lead')).requests.filter(m=>m.request_id===r8).map(m=>[m.state,m.can_finish]),[['APPROVED',false]]);await quiet(async()=>assert.equal((await finish(burnt)).status,403));await root(null);
    assert.equal((await finish(burnt)).status,200);assert.deepEqual([(await books())[2],before[2],(await row(ob)).made.output_qty],['252','0','0'],'five of flour and a tenth of salt went to waste');

    // ======================================================================== cancelled: asked, approved and applied by who asked, only with an empty pot
    const ox=(await done('head','release_work_order',plan(curd),one.scope)).result_id,drop={work_order_id:ox,reason:'Synthetic: not wanted any more'};
    const askDrop=(q,who='head')=>send(who,'request_work_order_cancellation',{...q,valid_until:until()},A.R);
    await quiet(async()=>{for(const who of ['cook','baker','lead2','outsider'])assert.equal((await askDrop(drop,who)).status,403,who);});
    const r7=await requested(askDrop(drop)),view=async(who,s=one)=>(await wait(who,s)).find(r=>r.request_id===r7),w7=await view('head');
    assert.deepEqual([w7.action_key,w7.state,w7.mine,w7.can_finish,w7.review_id,w7.cancellation,w7.work_order_no,w7.vote_not_counted],['CancelWorkOrder','SUBMITTED',true,false,null,drop,4,false]);
    assert.deepEqual((await read('rev1','review_subject',{request_id:r7})).names.map(n=>[n.kind,n.label]),[['WORK_ORDER','4']]);
    await agree('rev1',r7);assert.equal((await view('head')).can_finish,false,'two people review a cancellation');const review_id=(await agree('rev2',r7)).review_id,w8=await view('head');assert.deepEqual([w8.state,w8.can_finish,w8.review_id,w8.stale],['APPROVED',true,review_id,null]);
    // its time is over: the command would refuse it, so it is not offered any more
    const window=v=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;return (await tx`UPDATE pol.review_intent_binding b SET valid_until=${v} FROM (SELECT valid_until FROM pol.review_intent_binding WHERE request_id=${r7}) o WHERE b.request_id=${r7} RETURNING o.valid_until AS was`)[0].was;});
    const was=await window(now(-1000));assert.equal(await view('head'),undefined);await quiet(async()=>refused(send('head','cancel_work_order',{...drop,review_id},A.R),422,'review_window_closed'));await window(was);
    await A.grant('maker','CancelWorkOrder');
    // K-195 (5): somebody who agreed may not approve now, so the command would refuse it: ask again
    const votes=yes=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE iam.authority_grant SET revoked_at=${yes?null:new Date()} WHERE tenant_id=${A.T} AND membership_id=${A.m.rev2} AND action_key='ReviewAction'`;});
    await votes(false);const w9=await view('head');assert.deepEqual([w9.state,w9.can_finish,w9.review_id],['ASK_AGAIN',false,null]);
    await quiet(async()=>refused(send('head','cancel_work_order',{...drop,review_id},A.R),422,'approval_reviewer_no_longer_authorized'));await votes(true);assert.deepEqual((await view('head')).review_id,review_id);
    assert.deepEqual([(await view('lead',A.R)),(await view('maker')).can_finish,(await view('cook')).can_finish],[undefined,false,false],'only who asked applies it, also where somebody else holds the right');
    const usex=await sheet('INPUT_USE','USE-5');await done('cook','consume_inputs',{work_order_id:ox,lines:[line('milk','2')],actual_at:now(),sheet_id:usex},one.scope);
    assert.deepEqual([(await view('head')).can_finish,(await view('head')).stale],[false,'work_order_has_materials']);await quiet(async()=>refused(send('head','cancel_work_order',{...drop,review_id},A.R),422,'work_order_has_materials'));
    const [m]=(await row(ox)).taken;await done('cook','return_inputs',{work_order_id:ox,issue_ref:m.issue_ref,lines:[{source_line_id:m.source_line_id,item_id:m.item_id,uom_id:kg,qty:'2'}],actual_at:now(),sheet_id:await sheet('INPUT_RETURN','BACK-2')},one.scope);
    await quiet(async()=>{assert.equal((await send('cook','cancel_work_order',{...drop,review_id},A.R)).status,403);assert.notEqual((await send('head','cancel_work_order',{...drop,reason:'Synthetic: another reason',review_id},A.R)).status,200);});
    const twin=await requested(askDrop({...drop,reason:'Synthetic: asked twice'}));assert.equal((await send('head','cancel_work_order',{...drop,review_id},A.R)).status,200);
    assert.deepEqual([(await row(ox)).state,await view('head'),(await wait('head',one)).find(r=>r.request_id===twin).stale],['CANCELLED',undefined,'work_order_cancelled']);

    // ======================================================================== what is open, a hundred at a time, a safe is no place, a good that is set aside
    const oo=(await done('head','release_work_order',plan(curd,{site_id:two.id}),two.scope)).result_id;
    assert.deepEqual([(await list('maker',A.R,{show:'OPEN'})).orders.map(o=>o.work_order_id),(await list('maker',A.R)).orders.map(o=>o.work_order_id),(await list('maker',A.R,{site_id:two.id})).orders.map(o=>o.work_order_no),(await list('stranger',shop3)).orders],[[oo],[oo,ox,ob,oc,id],[1],[]]);
    await refused(call('head','work_orders',{after_work_order_id:oo},one.scope),422,'work_order_unknown');
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const cols=(await tx`SELECT attname FROM pg_attribute WHERE attrelid='mfg.work_order'::regclass AND attnum>0 AND NOT attisdropped`).map(c=>c.attname);
      const own={id:"md5(x.id::text||g)::uuid",occurrence_id:"md5('o'||g)::uuid",work_order_no:'100+g',created_at:"x.created_at-make_interval(secs=>g)"};
      await tx.unsafe(`INSERT INTO mfg.work_order (${cols}) SELECT ${cols.map(c=>own[c]??'x.'+c)} FROM mfg.work_order x, generate_series(1,96) g WHERE x.id=$1`,[oo]);
      await tx`INSERT INTO org.location SELECT (jsonb_populate_record(l,jsonb_build_object('id',${randomUUID()}::text,'location_code','SAFE-1','kind','SAFE'))).* FROM org.location l WHERE l.id=${one.place}`;
      await tx`UPDATE mdm.business_item_profile SET state='SUSPENDED' WHERE item_id=${items.curd} AND business_id=${bakery.id}`;});
    const p1=await list('maker',A.R),p2=await list('maker',A.R,{after_work_order_id:p1.next_after});
    assert.deepEqual([p1.orders.length,p1.next_after,p2.orders.length,p2.next_after,new Set([...p1.orders,...p2.orders].map(o=>o.work_order_id)).size],[100,p1.orders[99].work_order_id,1,null,101]);
    assert.deepEqual([p1.places.length,p1.recipes.map(r=>r.can_make)],[3,[true,false]]);

    // ======================================================================== made before a count and written down after it (255): the goods are in the books, the shelf stays as counted, and the list calls that line a count
    await done('owner','set_account_role',{entity_id:entity,role_key:'STOCK_COUNT_DIFFERENCE',account_id:account['5200'],expected_revision:0,effective_from:now(-2000)},leaf);await grantAt('head','RecordCount',one.scope);
    const ol=(await done('head','release_work_order',plan(bread,{planned_qty:'10'}),one.scope)).result_id;
    await done('cook','consume_inputs',{work_order_id:ol,lines:[line('flour','5'),line('salt','0.1')],actual_at:now(),sheet_id:await sheet('INPUT_USE','USE-9')},one.scope);
    const made=now(),seen=await sheet('COUNT','CT-9'),[{shelf}]=await admin`SELECT k.id shelf FROM inv.stock_account k WHERE k.tenant_id=${A.T} AND k.location_id=${one.place} AND k.item_id=${items.bread}`;
    await done('head','b04_record_count',{location_id:one.place,snapshot_at:now(),observations:[{account_id:shelf,observed_qty:'17',uom_id:pc}],sheet_id:seen},one.scope);
    const late9={work_order_id:ol,output_lines:[line('bread','10')],waste_lines:[],actual_at:made,sheet_id:await sheet('YIELD','OUT-9')};
    await quiet(async()=>refused(finish(late9),409,'YIELD_APPROVAL_HELD'));const r9=await requested(ask(late9));await agree('rev1',r9);assert.equal((await finish(late9)).status,200);
    const breads=(await read('rev1','stock_movements',{business_id:bakery.id,site_id:one.id},A.R)).rows.filter(r=>r.item_label==='Synthetic bread');
    assert.deepEqual(breads.slice(0,2).map(r=>[r.direction,r.quantity,r.source,r.can_reverse,r.counted_at,r.reverses_id]).sort(),[['IN','10','MADE',false,null,null],['OUT','10','COUNT',false,null,null]]);
    assert.equal((await read('maker','stock_on_hand',{business_id:bakery.id,site_id:one.id},A.R)).rows.find(r=>r.item_label==='Synthetic bread').quantity,'17');

    // ---- without the live synthetic marker
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('maker','work_orders',{},A.R),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'work_orders',{},A.R);
      for(const a of ['RecordYield','ReverseYield'])await assert.rejects(()=>H.as('lead',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('lead')},${A.T}::uuid,${A.R}::uuid,${a},${tx.json({})})`),/SYNTHETIC_CONTEXT_REQUIRED/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({production:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
