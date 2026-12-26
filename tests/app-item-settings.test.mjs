// What a business does with its goods (C-311, K-133, K-148) through the production route, as the restricted application login, in a throwaway synthetic database.
// Where the action is still HELD, that is checked first and it is opened here only. Checked:
//   * one read gives the page all it needs: units, the settings now and from a later day, the revision to name, what can no longer be changed;
//   * the page reads back exactly what was sent; goods are set aside and taken back into use, every version stays;
//   * who may see and do it, in which business; refusals write nothing; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['set_item_settings','set_item_aside'];
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['item_settings']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.item_settings?.ops??[],live?OPS:[]);
    }
  });
  test('What a business does with its goods is set, changed and set aside through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-items-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_item_settings')
        psql(run_pg.migration_sql(Path('migrations')),db='app_item_settings')
        subprocess.run(['node','tests/app-item-settings.test.mjs',str(sock),'app_item_settings'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.receipt,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','keeper','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('is',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    const {AuthorizePurchase:policy}=await fixture.routeMoney(['AuthorizePurchase']);
    const entity=await fixture.entity(),entity2=await fixture.entity('Synthetic Second Ltd');
    const now=(ms=0)=>new Date(Date.now()+ms).toISOString();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k)=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const refused=async(r,status,reason)=>{const x=await r;assert.deepEqual([x.status,x.body.reason],[status,reason],JSON.stringify(x.body));};
    const read=async(who,op,input,scope)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body;};
    const closed=async(whos,op,input,scope)=>{for(const who of whos)assert.equal((await call(who,op,input,scope)).status,403,who+' '+op);};
    const quiet=async fn=>{const c=await H.census();await fn();const d=H.delta(c,await H.census());
      for(const t of ['mdm.business_item_profile','ops.command_receipt'])
        assert.equal(d[t],undefined,t);};
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),leaf2=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-items',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-items',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    for(const [scope,e] of [[leaf,entity],[leaf2,entity2]])
      await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${scope},${A.T},'ENTITY',${e},now()-interval '1 day')`;
    const newBusiness=async(name,e)=>{const id=randomUUID(),scope=randomUUID();
      await admin.begin(async tx=>{
        await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${id},${A.T},1,now(),now(),${name},${profile},'ACTIVE',${'setup-'+id.slice(0,8)})`;
        await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${id},${e},'2025-01-01T00:00:00Z',NULL)`;
        await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${scope},${A.T},'BUSINESS',${e},${id},'2025-01-01T00:00:00Z',NULL)`;});
      return {id,scope};};
    const bakery=await newBusiness('Synthetic bakery',entity),cafe=await newBusiness('Synthetic cafe',entity),far=await newBusiness('Synthetic far',entity2);
    // C-311 is HELD: opened in this throwaway database only. keeper sets the goods of the bakery and of the far one, never of the cafe
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    const unit=async(code,kind,precision)=>(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${code},${kind},${precision}::integer) AS id`)[0].id;
    const kg=await unit('kg','MASS',3),g=await unit('g','MASS',0),pc=await unit('pc','COUNT',0),bag=await unit('bag','COUNT',0),box=await unit('box','COUNT',0);
    await A.grant('owner','RegisterItem');
    const items={};for(const [name,base,kind] of [['bread',pc,'GOODS'],['delivery',pc,'SERVICE'],['flour',kg,'GOODS'],['oven',pc,'GOODS']])
      items[name]=(await done('owner','register_item',{item_name:'Synthetic '+name,item_kind:kind,base_uom_id:base})).item_id;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      for(const [from,to,num,den,item,starts] of [[g,kg,1,1000,null,'2025-01-01T00:00:00Z'],[bag,kg,50,1,items.flour,'2025-01-01T00:00:00Z'],[pc,box,1,12,items.bread,'2025-01-01T00:00:00Z'],[box,kg,20,1,null,now(86400000)]])
        await tx`INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,numerator,denominator,rounding,effective_from,item_id)
          VALUES (${randomUUID()},${A.T},1,now(),now(),${from},${to},${num},${den},'HALF_EVEN',${starts},${item})`;});
    const goods=(name,over={})=>({business_id:bakery.id,item_id:items[name],expected_revision:0,effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,
      can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,stock_cost_per_site:true,stock_uom_id:name==='flour'?kg:pc,purchase_uom_id:name==='flour'?kg:pc,sales_uom_id:name==='flour'?kg:pc,...over});
    const set=(who,q,scope=bakery.scope,k)=>send(who,'set_item_settings',q,scope,k),aside=(who,q,scope=bakery.scope,k)=>send(who,'set_item_aside',q,scope,k);
    const page=(who='keeper',scope=bakery.scope,input={})=>read(who,'item_settings',input,scope),of=async(name,who,scope,input)=>(await page(who,scope,input)).business.items.find(i=>i.item_id===items[name]);
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

    // ======================================================================== without the right, or while C-311 is HELD, nobody but the Owner reads, and nobody sets
    await quiet(async()=>{assert.notEqual((await set('keeper',goods('flour'))).status,200);await closed(['keeper'],'item_settings',{},bakery.scope);});
    if(state==='HELD')await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'999')`;
    for(const b of [bakery,far])await grantAt('keeper','SetBusinessItemProfile',b.scope);
    await A.grant('keeper','SetBusinessItemProfile');await B.grant('outsider','SetBusinessItemProfile');await grantAt('nobody','RegisterItem',bakery.scope);

    // ======================================================================== what the page starts from
    const start=await page();
    assert.deepEqual([start.businesses.map(b=>[b.business_id,b.business_label,b.makes_goods]),start.business.business_id,start.business.item_id,start.business.can_set,start.business.more_items,start.business.versions],
      [[[bakery.id,'Synthetic bakery',false]],bakery.id,null,true,false,null]);
    assert.deepEqual(start.business.items.map(i=>[i.item_label,i.item_kind,i.units.map(u=>[u.unit,u.precision]),i.base_uom_id===i.units[0].uom_id,i.revision,i.starts_after,i.now,i.next,i.fixed]),[
      ['Synthetic bread','GOODS',[['pc',0],['box',0]],true,0,null,null,null,[]],['Synthetic delivery','SERVICE',[['pc',0]],true,0,null,null,null,[]],
      ['Synthetic flour','GOODS',[['kg',3],['bag',0],['g',0]],true,0,null,null,null,[]],['Synthetic oven','GOODS',[['pc',0]],true,0,null,null,null,[]]],'every item, with every unit it can be bought in today');

    // ======================================================================== shape and refusals: nothing is written
    await quiet(async()=>{
      const flour=goods('flour');
      for(const bad of [{expected_revision:'0'},{expected_revision:-1},{effective_from:'soon'},{roles:[]},{roles:'SELLABLE'},{roles:['SELLABLE','SELLABLE']},{can_buy:'yes'},{can_buy:null},{stock_cost_per_site:null},{accounting_class:7},
        {stock_uom_id:'kg'},{negative_stock_allowed:true},{valuation_method:'FIFO'},{state:'SUSPENDED'},{variant_id:randomUUID()},{account_override_id:randomUUID()}])assert.equal((await set('keeper',{...flour,...bad})).status,400,JSON.stringify(bad));
      for(const f of Object.keys(flour)){const q={...flour};delete q[f];assert.equal((await set('keeper',q)).status,400,f);}
      assert.equal((await aside('keeper',flour)).status,400,'setting aside names no settings');
      for(const [over,reason] of [[{accounting_class:'EXPENSE'},'item_profile_stock_needs_inventory'],[{can_sell:true},'item_profile_sell_needs_sellable'],[{expiry_required:true},'item_profile_expiry_needs_lot'],[{stock_uom_id:g},'item_profile_stock_unit_not_base_unit'],
        [{purchase_uom_id:pc},'item_profile_unit_without_conversion'],[{purchase_uom_id:box},'item_profile_unit_without_conversion'],[{expected_revision:1},'item_profile_revision_conflict'],[{effective_from:now(-60000)},'effective_time_not_live'],[{roles:['TOY']},'item_profile_request_invalid']])
        await refused(set('keeper',{...flour,...over}),422,reason);
      await refused(set('keeper',goods('bread',{can_manufacture:true})),409,'MANUFACTURE_CAPABILITY_HELD');await refused(set('keeper',goods('flour',{tracking_mode:'SERIAL'})),409,'TRACKING_MODE_HELD');
      await refused(aside('keeper',{business_id:bakery.id,item_id:items.flour,expected_revision:0,effective_from:now(300)}),422,'item_profile_nothing_to_suspend');
      for(const who of ['owner','maker','nobody'])assert.equal((await set(who,flour)).status,403,who);
      assert.equal((await set('keeper',{...flour,business_id:cafe.id},cafe.scope)).status,403,'not in the cafe');
    });

    // ======================================================================== set, sent again, changed for a later day
    const k=key('set'),first=goods('flour',{purchase_uom_id:bag,tracking_mode:'LOT',expiry_required:true}),out=await set('keeper',first,bakery.scope,k);assert.equal(out.status,200,JSON.stringify(out.body));
    assert.deepEqual([out.body.receipt.revision,out.body.receipt.state].map(String),['1','ACTIVE']);
    assert.equal((await set('keeper',first,bakery.scope,k)).body.status,'REPLAYED');
    await wait(500);
    const settings=({effective_from,business_id,item_id,expected_revision,...q})=>q,said=({revision,state,effective_from,valuation_method,negative_stock_allowed,...s})=>s;
    let flour=await of('flour');
    assert.deepEqual([flour.revision,flour.next,flour.fixed,said(flour.now),flour.now.state,flour.now.valuation_method,flour.now.negative_stock_allowed,Date.parse(flour.starts_after)],
      [1,null,['accounting_class','can_stock'],settings(first),'ACTIVE','MOVING_AVERAGE',false,Date.parse(first.effective_from)],'the page reads back exactly what was sent');
    assert.deepEqual([(await of('flour','maker',A.R,{business_id:far.id})).revision,(await of('bread')).revision],[0,0],'neither another business nor another item');
    const later=goods('flour',{expected_revision:1,effective_from:now(5000),roles:['RAW_MATERIAL','SELLABLE'],can_sell:true,stock_cost_per_site:false});
    assert.equal((await set('keeper',later)).status,200);flour=await of('flour');
    assert.deepEqual([flour.revision,said(flour.now),said(flour.next),Date.parse(flour.starts_after)],[2,settings(first),settings(later),Date.parse(later.effective_from)],'today and from the day it starts');
    await quiet(async()=>{
      await refused(set('keeper',goods('flour',{expected_revision:2,effective_from:now(2000)})),422,'effective_time_not_after_previous_revision');
      await refused(set('keeper',goods('flour',{expected_revision:2,effective_from:now(9000),can_stock:false,stock_cost_per_site:false,accounting_class:'EXPENSE'})),409,'CLASS_CHANGE_HELD');
    });
    await wait(Math.max(0,Date.parse(later.effective_from)-Date.now()+300));flour=await of('flour');
    assert.deepEqual([said(flour.now),flour.next],[settings(later),null]);

    assert.equal((await set('keeper',goods('oven',{effective_from:now(86400000)}))).status,200);
    const soon=(await page()).business.items.filter(i=>i.item_id===items.oven);assert.deepEqual(soon.map(i=>[i.revision,i.now,i.next.revision]),[[1,null,1]],'what starts tomorrow is not in force today');
    // ======================================================================== set aside, and back into use
    const off={business_id:bakery.id,item_id:items.flour,expected_revision:2,effective_from:now(300)};
    assert.equal((await aside('keeper',off)).status,200);await wait(500);flour=await of('flour');
    assert.deepEqual([flour.revision,flour.now.state,said(flour.now)],[3,'SUSPENDED',settings(later)],'the settings stay with it');
    await refused(aside('keeper',{...off,expected_revision:3,effective_from:now(300)}),422,'item_profile_already_suspended');
    assert.equal((await set('keeper',{...later,expected_revision:3,effective_from:now(300)})).status,200);await wait(500);
    const one=await page('keeper',bakery.scope,{item_id:items.flour});
    assert.deepEqual([one.business.item_id,one.business.items.length,one.business.versions.map(v=>[v.revision,v.state])],[items.flour,1,[[4,'ACTIVE'],[3,'SUSPENDED'],[2,'ACTIVE'],[1,'ACTIVE']]]);

    // ======================================================================== once goods have moved, how they are counted and valued stays
    for(const action of ['CreateSite','ConfigureLocation'])await A.grant('owner',action);
    for(const b of [bakery,far])assert.equal((await set('keeper',goods('bread',{business_id:b.id}),b.scope)).status,200);
    const store=async(b,code)=>{const {site_id}=await done('owner','create_site',{business_id:b.id,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      return (await done('owner','configure_location',{site_id,location_code:code,location_kind:'STORE',effective_from:now()})).location_id;};
    const here=await store(bakery,'ONE');
    // bread comes in through the stock engine itself; for flour there is only an empty place beside it
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account=async(code,kind)=>(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    const inventory=await account('1300','ASSET'),received=await account('2100','LIABILITY'),method=randomUUID(),occurrence=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${method},${A.T},'method_version_ref','moving-average/1',${A.R},'v1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO inv.stock_account (id,tenant_id,version,created_at,updated_at,location_id,title_entity_id,item_id,status,custodian_ref,custodian_ref_kind)
        VALUES (${randomUUID()},${A.T},1,now(),now(),${here},${entity},${items.flour},'AVAILABLE',${here},'org.location')`;});
    await wait(500);                              // the settings of bread are in force
    await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (${occurrence},${A.T},1,now(),now(),'inv.movement',${occurrence},${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED')`;
    await admin`SELECT api._post_stock_movement(${A.T}::uuid,${occurrence}::uuid,'m1',${policy}::uuid,clock_timestamp(),${admin.json({direction:'RECEIPT',entity_id:entity,business_id:bakery.id,location_id:here,item_id:items.bread,
      qty:'5',uom_id:pc,inventory_account_id:inventory,offset_account_id:received,method_version_ref:method,value:'100'})}::jsonb,NULL::uuid)`;
    const fixed=async(name,b=bakery)=>(await of(name,'keeper',b.scope)).fixed;
    assert.deepEqual([await fixed('bread'),await fixed('flour'),await fixed('bread',far)],[['accounting_class','can_stock','tracking_mode','stock_cost_per_site'],['accounting_class','can_stock'],['accounting_class','can_stock']]);
    await wait(400);await quiet(async()=>{
      await refused(set('keeper',goods('bread',{expected_revision:1,tracking_mode:'LOT'})),409,'TRACKING_CHANGE_HELD');
      await refused(set('keeper',goods('bread',{expected_revision:1,stock_cost_per_site:false})),409,'COST_SCOPE_CHANGE_HELD');});

    // ======================================================================== what is made here, once the business makes goods
    await grantAt('owner','SetBusinessOption',leaf);
    await done('owner','set_business_option',{entity_id:entity,business_id:bakery.id,option_key:'pack.production',mode:'VALUE',value:'true',reason:'Synthetic: it bakes',expected_revision:0},leaf);
    assert.deepEqual((await page()).businesses.map(b=>b.makes_goods),[true]);
    assert.equal((await set('keeper',goods('bread',{expected_revision:1,can_manufacture:true}))).status,200);

    // ======================================================================== who may look
    const all=await page('maker',A.R);
    assert.deepEqual([all.business,all.businesses.map(b=>[b.business_label,b.makes_goods])],[null,[['Synthetic bakery',true],['Synthetic cafe',false],['Synthetic far',false]]]);
    assert.deepEqual([(await page('maker',A.R,{business_id:bakery.id})).business.can_set,(await page('maker',cafe.scope)).business.items.length],[false,4],'the Owner reads and gets no right from it');
    await closed(['keeper','nobody','owner','outsider'],'item_settings',{},A.R);await closed(['keeper','nobody','owner','outsider'],'item_settings',{},cafe.scope);await closed(['nobody','owner','outsider'],'item_settings',{},bakery.scope);
    await closed(['keeper','maker'],'item_settings',{business_id:far.id},bakery.scope);await closed(['maker'],'item_settings',{business_id:randomUUID()},A.R);await closed(['maker'],'item_settings',{item_id:items.flour},A.R);await closed(['keeper','maker'],'item_settings',{},leaf);
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('keeper','item_settings',{},bakery.scope),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'item_settings',{},bakery.scope);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({receipt:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
