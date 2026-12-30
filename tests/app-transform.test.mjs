// C-038 (Center H-21.39): goods that become other goods, or the same goods in another lot, through the production route (read 244, command of C10-ENGINE in 215). Throwaway synthetic database only.
//   * the page says what this person may do at this shop, what is missing, which rule is in force, what may stand on a line and what is on the shelves (only to who asks);
//   * another person always agrees first, to exactly this entry; nobody types the rule, a line number, a lot that leaves or an amount: the amount is what the goods are worth in the books;
//   * nobody is asked to agree to what can only be refused, and an approval that no longer fits says why; other shops, other businesses, other workspaces and refusals.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['request_transform_approval','transform_lot'];
if (process.argv.length===2) {
  test('Changing goods is listed only with the read that feeds it, and an entry is whole before it is sent',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'},id=place.tenant_id;
    const route=live=>createWorkspaceConsoleRoute({visibility:'BUILT',built:async()=>new Set(['status',...OPS,...live])});
    for(const [live,want] of [[[],[]],[['transformations'],OPS]]){
      const {body}=await route(live)({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      assert.deepEqual([...(body.screens.transformations?.ops??[])].sort(),want);assert.deepEqual(OPS.filter(op=>body.ops[op]!==undefined),want);
    }
    const use={item_id:id,uom_id:id,qty:'1.5',location_id:id},whole={method_version_id:id,input_lines:[use],output_lines:[use],loss_lines:[],actual_at:'2026-01-01T00:00:00Z',sheet_id:id};
    for(const bad of [{...whole,input_lines:[]},{...whole,input_lines:[{...use,lot_id:id}]},{...whole,input_lines:[{...use,line_key:'1'}]},{...whole,output_lines:[{...use,expiry_date:'2028-01-01'}]},{...whole,loss_lines:[use]},{...whole,amount:'1'},{...whole,loss_lines:undefined}])
      assert.equal((await route(['transformations'])({method:'POST',path:'/api/v1/workspace/transform_lot',authorization:'synthetic',body:{...place,idempotency_key:'k-1',input:bad}})).status,400,JSON.stringify(bad));
  });
  test('Goods are changed, asked for and refused, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-change-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_change')
        psql(run_pg.migration_sql(Path('migrations')),db='app_change')
        subprocess.run(['node','tests/app-transform.test.mjs',str(sock),'app_change'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.changed,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','head','cook','baker','lead','lead2','clerk','nobody','stranger',...ROUTE_MEMBERS];
  const H=await uiHarness('tl',[...members,'outsider'],{socketDir,database});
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
      for(const t of ['mfg.transformation','mfg.transform_input_line','mfg.transform_output_line','inv.stock_lot','inv.movement','fin.journal','fin.cost_layer','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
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
    const items={};for(const [name,unit] of [['flour',kg],['salt',kg],['milk',kg],['bread',pc],['curd',kg],['mix',kg]])items[name]=(await done('owner','register_item',{item_name:'Synthetic '+name,item_kind:'GOODS',base_uom_id:unit})).item_id;
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if(state==='HELD')await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'134')`;
    // the bakery makes goods, the cafe does not
    await A.grant('owner','SetBusinessOption');await grantAt('owner','SetBusinessOption',leaf);
    await H.as('owner',tx=>tx`SELECT * FROM api.set_business_option(${S('owner')},${A.T}::uuid,${tx.json({entity_id:entity,business_id:bakery.id,option_key:'pack.production',mode:'VALUE',value:'true',reason:'synthetic option',expected_revision:0})},${key('op')})`);
    for(const b of [bakery,cafe]){await grantAt('owner','SetBusinessItemProfile',b.scope);
      for(const [name,id] of Object.entries(items))
        await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:b.id,item_id:id,expected_revision:0,effective_from:now(300),roles:['RAW_MATERIAL','SELLABLE'],can_buy:true,can_sell:true,can_stock:true,
          can_manufacture:b===bakery&&['bread','curd','mix'].includes(name),can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:name==='curd'?'LOT':'BULK',expiry_required:name==='curd',valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,
          stock_uom_id:unitOf(name),purchase_uom_id:unitOf(name),sales_uom_id:unitOf(name)})},${key('p')})`);}
    function unitOf(name){return ['bread'].includes(name)?pc:kg;}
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
    const method=await register('ApproveOpening/1','c10.stock-valuation-method.r1');
    const account={};
    for(const [code,kind] of [['1300','ASSET'],['2100','LIABILITY'],['5200','EXPENSE'],['1360','ASSET']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await A.grant('owner','SetAccountRole');await grantAt('owner','SetAccountRole',leaf);
    const role=(role_key,code)=>done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    await role('INVENTORY','1300');await role('STOCK_WASTE','5200');
    // lead asks and does it; lead2 only at the root, baker only at the shop; clerk writes papers
    for(const s of [one,two])for(const [who,...actions] of [['baker','TransformLot'],['lead','TransformLot'],['clerk','OpenEvidenceIntent','RegisterStockSheetEvidence']])for(const a of actions)await grantAt(who,a,s.scope);
    for(const who of ['lead','lead2'])await A.grant(who,'TransformLot');await A.grant('baker','ReviewAction');
    await grantAt('stranger','TransformLot',shop3.scope);await grantAt('nobody','RegisterItem',one.scope);await B.grant('outsider','TransformLot');
    await new Promise(r=>setTimeout(r,1200));     // the item profiles are in force
    const policy=(await admin`SELECT x.policy_version_id p FROM pol.effective_approval_settings(${A.T}::uuid,${A.R}::uuid,'IssueStock',clock_timestamp()) x`)[0].p;
    const bring=async(site,item,qty,value,b=bakery)=>{const occ=randomUUID();
      await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES (${occ},${A.T},1,now(),now(),'inv.synthetic',${occ},${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED')`;
      await admin`SELECT api._post_stock_movement(${A.T}::uuid,${occ}::uuid,'inv.synthetic:1',${policy}::uuid,clock_timestamp(),${admin.json({direction:'RECEIPT',entity_id:entity,business_id:b.id,
        location_id:site.place,item_id:items[item],qty,uom_id:unitOf(item),inventory_account_id:account['1300'],offset_account_id:account['2100'],method_version_ref:method,value})}::jsonb,NULL::uuid)`;};
    await bring(one,'flour','100','5000');await bring(one,'salt','10','200');await bring(one,'milk','30','100');await bring(one,'bread','5','50');

    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return send(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const agree=async(who,id)=>{const r=await reviewBy(who,id);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.receipt;};
    const list=(who,s=one,input={})=>read(who,'transformations',input,s.scope??s);
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const books=async()=>[await balance('1300'),await balance('1360'),await balance('5200')];
    const sheet=async(sheet_kind,sheet_no,s=one)=>{const {intent_id}=await done('clerk','open_stock_sheet',{sheet_kind,sheet_no,expires_at:until()},s.scope);
      return (await done('clerk','register_stock_sheet',{intent_id,sheet_kind,sheet_no,captured_at:now(-1000)},s.scope)).artifact_id;};
    const line=(item,qty,uom_id=unitOf(item),place=one.place)=>({item_id:items[item],uom_id,qty,location_id:place}),loss=(item,qty)=>({item_id:items[item],uom_id:unitOf(item),qty});

    // ======================================================================== before anything is changed: the rule, the switch, the accounts, the goods and the shelves
    const first=await list('lead',A.R,{site_id:one.id}),good=(item,over={})=>({item_id:items[item],item_label:'Synthetic '+item,base_uom_id:unitOf(item),unit:unitOf(item)===pc?'pc':'kg',precision:unitOf(item)===pc?0:3,units:[{uom_id:unitOf(item),unit:unitOf(item)===pc?'pc':'kg'}],can_make:false,by_lot:false,expiry_required:false,...over});
    assert.deepEqual([first.site_id,first.business_id,first.switch_on,first.method,first.missing_roles,first.changes,first.next_after,first.sheets,first.more_sheets,first.requests,first.more_goods],[one.id,bakery.id,true,null,['WORK_IN_PROGRESS'],[],null,[],false,[],false]);
    assert.deepEqual(first.goods,[good('bread',{can_make:true}),good('curd',{can_make:true,by_lot:true,expiry_required:true}),good('flour',{units:[{uom_id:kg,unit:'kg'},{uom_id:bag,unit:'bag'}]}),good('milk'),good('mix',{can_make:true}),good('salt')]);
    const shelf=(item,quantity,lots=[])=>({location_id:one.place,item_id:items[item],quantity,lots});
    assert.deepEqual(first.shelves,[shelf('bread','5'),shelf('flour','100'),shelf('milk','30'),shelf('salt','10')]);
    for(const who of ['lead','baker','clerk','maker'])assert.equal((await list(who)).shelves,null,who+': at a shop nobody reads what the books hold');
    assert.deepEqual([(await list('lead',A.R)).shelves,(await list('lead',A.R)).may,(await list('lead',A.R)).goods,(await list('lead',A.R,{site_id:two.id})).shelves,(await list('stranger',shop3)).switch_on],[null,null,[],[],false]);
    assert.deepEqual([first.places,(await list('maker',A.R)).places.map(p=>p.site_label),(await list('maker',bakery)).places.length],[[{location_id:one.place,location_code:'STORE-ONE',site_id:one.id,site_label:'Synthetic ONE'}],['Synthetic CAF','Synthetic ONE','Synthetic TWO'],2]);
    for(const [who,s,input,ask,change] of [['lead',one,{},true,true],['lead',A.R,{site_id:one.id},true,true],['lead2',A.R,{site_id:one.id},true,false],['baker',one,{},false,false],['clerk',one,{},false,false],['maker',one,{},false,false]])
      assert.deepEqual((await list(who,s,input)).may,{ask,change},who);
    // ---- who reads
    for(const who of ['baker','lead','clerk','maker'])await list(who,two);for(const who of ['lead','lead2','maker'])await list(who,A.R);
    await closed(['head','cook','nobody','stranger','outsider','lead2'],'transformations',{},one.scope);await closed(['baker','clerk','nobody','outsider'],'transformations',{},A.R);await closed(['lead'],'transformations',{},bakery.scope);await closed(['maker'],'transformations',{},leaf);
    await refused(call('lead','transformations',{site_id:two.id},one.scope),422,'site_unknown');await refused(call('lead','transformations',{site_id:randomUUID()},A.R),422,'site_unknown');await refused(call('lead','transformations',{after_transformation_id:randomUUID()},A.R),422,'transformation_unknown');

    // ======================================================================== asked for: the rule and the amount come from the books, and nobody is asked for what can only be refused
    const lost=(item,qty)=>loss(item,qty),s1=await sheet('TRANSFORM','CH-1'),mixed={method_version_id:randomUUID(),input_lines:[line('flour','10'),line('salt','1')],output_lines:[line('mix','10.5')],loss_lines:[lost('flour','0.5')],actual_at:now(),sheet_id:s1};
    const ask=(q,who='lead')=>send(who,'request_transform_approval',{...q,valid_until:until()},A.R),change=(q,who='lead')=>send(who,'transform_lot',q,one.scope),requested=async r=>{const x=await r;assert.equal(x.status,200,JSON.stringify(x.body));return x.body.receipt.approval_request_id;};
    const wait=async(who='lead',s=A.R)=>(await list(who,s)).requests,mark=async(id,...a)=>{const r=(await wait(...a)).find(x=>x.request_id===id);return r&&[r.state,r.can_finish,r.stale];};
    assert.deepEqual([(await list('clerk')).sheets.map(({registered_at,...x})=>x),(await list('clerk',two)).sheets,(await read('maker','stock_places',{},A.R)).sheets],[[{sheet_id:s1,sheet_no:'CH-1',sheet_kind:'TRANSFORM',site_id:one.id,site_label:'Synthetic ONE'}],[],[]]);
    await quiet(async()=>refused(ask(mixed),422,'transform_method_unknown'));const rule=await register('TransformLot/1','c10.transform-method/1');mixed.method_version_id=rule;
    assert.deepEqual((await list('lead')).method,{method_version_id:rule,version_key:'TransformLot/1'});
    await quiet(async()=>refused(ask(mixed),409,'ACCOUNT_ROLE_UNASSIGNED'));await role('WORK_IN_PROGRESS','1360');assert.deepEqual((await list('lead')).missing_roles,[]);
    await quiet(async()=>{for(const who of ['baker','clerk','head','nobody','outsider'])assert.equal((await ask(mixed,who)).status,403,who);for(const who of ['lead2','clerk','head','outsider'])assert.equal((await change(mixed,who)).status,403,who);
      await refused(change(mixed),409,'TRANSFORM_APPROVAL_HELD');await refused(ask({...mixed,loss_lines:[]}),422,'transform_quantities_do_not_balance');await refused(ask({...mixed,output_lines:[line('milk','10.5')]}),422,'transform_output_not_made_here');
      await refused(ask({...mixed,output_lines:[line('bread','10')]}),409,'TRANSFORM_UNITS_HELD');await refused(ask({...mixed,input_lines:[line('flour','101')],output_lines:[line('mix','101')],loss_lines:[]}),422,'stock_negative_not_allowed');
      await refused(ask({...mixed,input_lines:[line('flour','60'),line('flour','60')],output_lines:[line('mix','120')],loss_lines:[]}),422,'stock_negative_not_allowed');});
    const r1=await requested(ask(mixed)),[w1]=await wait();
    assert.deepEqual((({asked_at,valid_until,...x})=>x)(w1),{request_id:r1,action_key:'TransformLot',state:'SUBMITTED',mine:true,can_finish:false,stale:null,site_id:one.id,site_label:'Synthetic ONE',change:mixed},'the whole entry, to finish later');
    const subject=await read('rev1','review_subject',{request_id:r1});
    assert.deepEqual([subject.action_key,subject.amount,subject.involved,subject.names.filter(n=>['METHOD','ITEM','LOCATION'].includes(n.kind)).map(n=>n.label).sort()],['TransformLot','520',false,['Synthetic ONE / STORE-ONE','Synthetic flour','Synthetic mix','Synthetic salt','TransformLot/1']]);
    assert.deepEqual([await mark(r1,'lead',one),await mark(r1,'lead',two),await mark(r1,'lead2'),await mark(r1,'baker',one),(await mark(r1,'maker'))[1]],[['SUBMITTED',false,null],undefined,undefined,['SUBMITTED',false,null],false],'at its shop; who asked, who approves and the Owner');
    await agree('rev1',r1);assert.deepEqual(await mark(r1),['APPROVED',true,null]);
    // the goods grew dearer: the approval was for no more than what they were worth then; and dearer still is asked for again
    await bring(one,'salt','10','400');assert.deepEqual(await mark(r1),['APPROVED',false,'TRANSFORM_ABOVE_APPROVAL_HELD']);await quiet(async()=>refused(change(mixed),409,'TRANSFORM_ABOVE_APPROVAL_HELD'));
    const more={...mixed,actual_at:now()},r2=await requested(ask(more));assert.equal((await read('rev1','review_subject',{request_id:r2})).amount,'530');await agree('rev1',r2);
    // the right at the root is taken back after the approval: the shop's own right is not enough, and the page does not offer it
    const root=v=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;assert.equal((await tx`UPDATE iam.authority_grant SET revoked_at=${v} WHERE tenant_id=${A.T} AND scope_id=${A.R} AND action_key='TransformLot' AND membership_id=${A.m.lead}`).count,1);});
    await root(now());assert.deepEqual(await mark(r2,'lead',one),['APPROVED',false,null]);await quiet(async()=>assert.equal((await change(more)).status,403));await root(null);assert.deepEqual(await mark(r2),['APPROVED',true,null]);
    await quiet(async()=>refused(change({...more,output_lines:[line('mix','10')],loss_lines:[lost('flour','1')]}),409,'TRANSFORM_APPROVAL_HELD'));
    const k=key('tl'),did=await done('lead','transform_lot',more,one.scope,k),again=await send('lead','transform_lot',more,one.scope,k);assert.deepEqual([again.body.status,again.body.receipt.result_id],['REPLAYED',did.result_id]);
    assert.deepEqual([(await books()).slice(1),(await list('lead')).sheets,await mark(r2),(await mark(r1))[2]],[['0','0'],[],undefined,'stock_sheet_already_used'],'nothing stays between the shelves, and a loss is carried by what came out');
    const [c1]=(await list('baker')).changes;assert.deepEqual((({recorded_at,actual_at,...x})=>x)(c1),{transformation_id:did.result_id,sheet_no:'CH-1',site_id:one.id,site_label:'Synthetic ONE',unit:'kg',input_qty:'11',output_qty:'10.5',loss_qty:'0.5',
      inputs:[['flour','10'],['salt','1']].map(([i,q])=>({item_id:items[i],item_label:'Synthetic '+i,location_code:'STORE-ONE',lot_code:null,base_qty:q})),
      outputs:[{item_id:items.mix,item_label:'Synthetic mix',location_code:'STORE-ONE',lot_code:null,expiry_date:null,base_qty:'10.5'}],losses:[{item_id:items.flour,item_label:'Synthetic flour',base_qty:'0.5'}]});
    assert.equal(Date.parse(c1.actual_at),Date.parse(more.actual_at));assert.equal(/"(amount|value|average_cost|currency)"/.test(JSON.stringify(await list('maker',A.R,{site_id:one.id}))),false);
    assert.deepEqual((await read('maker','stock_movements',{business_id:bakery.id,site_id:one.id},bakery.scope)).rows.filter(r=>r.source==='CHANGED').map(r=>r.item_label.slice(10)+' '+r.direction+' '+r.quantity).sort(),['flour OUT 10','mix IN 10.5','salt OUT 1']);
    const s1b=await sheet('TRANSFORM','CH-1b');await quiet(async()=>refused(ask({...more,sheet_id:s1}),409,'stock_sheet_already_used'));
    // the same number on another paper of the same shop
    const twin=await sheet('TRANSFORM','CH-1',two);await quiet(async()=>assert.notEqual((await ask({...more,sheet_id:twin})).status,200));

    // ======================================================================== goods by lot, a worth with more places than an approval can carry, and the same goods in another lot
    const curd=(qty,lot_code,expiry_date)=>({...line('curd',qty),lot_code,expiry_date}),entry=(input_lines,output_lines,sheet_id,loss_lines=[])=>({method_version_id:rule,input_lines,output_lines,loss_lines,actual_at:now(),sheet_id});
    const jar=entry([line('milk','1')],[curd('0.6','C-1','2035-01-31'),curd('0.4','C-2','2035-03-31')],s1b);await quiet(async()=>refused(ask({...jar,output_lines:[line('curd','1')]}),422,'made_lot_required'));
    const r3=await requested(ask(jar));assert.equal((await read('rev1','review_subject',{request_id:r3})).amount,'3.333334');await agree('rev1',r3);assert.equal((await change(jar)).status,200);
    assert.deepEqual((await list('lead',A.R,{site_id:one.id})).shelves.find(x=>x.item_id===items.curd),shelf('curd','1',[{lot_code:'C-1',expiry_date:'2035-01-31',quantity:'0.6'},{lot_code:'C-2',expiry_date:'2035-03-31',quantity:'0.4'}]));
    const s3=await sheet('TRANSFORM','CH-3'),both=entry([line('curd','0.8')],[curd('0.8','C-3','2035-01-31')],s3);
    await quiet(async()=>{await refused(ask({...both,output_lines:[curd('0.8','C-3','2035-02-28')]}),422,'transform_makes_goods_younger');await refused(ask({...both,output_lines:[curd('0.8','C-1','2035-01-31')]}),422,'made_lot_of_itself');
      await refused(ask(entry([line('flour','1')],[line('flour','1')],s3)),422,'transform_changes_nothing');});
    const r4=await requested(ask(both));await agree('rev1',r4);assert.equal((await change(both)).status,200);const [c4]=(await list('lead')).changes;
    assert.deepEqual([c4.inputs.map(l=>[l.lot_code,l.base_qty]),c4.outputs.map(l=>[l.lot_code,l.expiry_date,l.base_qty])],[[['C-1','0.6'],['C-2','0.2']],[['C-3','2035-01-31','0.8']]],'the first to expire left first');
    // everything of a good goes: the approval covers it to the last digit
    const all=entry([line('milk','20'),line('milk','9')],[curd('29','C-4','2035-06-30')],await sheet('TRANSFORM','CH-4')),r5=await requested(ask(all));assert.equal((await read('rev1','review_subject',{request_id:r5})).amount,'96.666667');
    // before it is done the shelf is emptied by somebody else
    await agree('rev1',r5);const few=entry([line('milk','2')],[curd('2','C-5','2035-06-30')],await sheet('TRANSFORM','CH-5')),r6=await requested(ask(few));await agree('rev1',r6);assert.equal((await change(few)).status,200);
    assert.deepEqual(await mark(r5),['APPROVED',false,'stock_negative_not_allowed']);await quiet(async()=>refused(change(all),422,'stock_negative_not_allowed'));
    const rest=entry([line('milk','20'),line('milk','7')],[curd('27','C-4','2035-06-30')],all.sheet_id),r7=await requested(ask(rest));assert.equal((await read('rev1','review_subject',{request_id:r7})).amount,'90');await agree('rev1',r7);assert.equal((await change(rest)).status,200);
    assert.equal((await list('lead',A.R,{site_id:one.id})).shelves.some(x=>x.item_id===items.milk),false);

    // ======================================================================== somebody who agreed may not approve now: ask again (K-195 (5))
    const s6=await sheet('TRANSFORM','CH-6'),last=entry([line('salt','1')],[line('mix','1')],s6),r8=await requested(ask(last));await agree('rev1',r8);
    const votes=yes=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE iam.authority_grant SET revoked_at=${yes?null:new Date()} WHERE tenant_id=${A.T} AND membership_id=${A.m.rev1} AND action_key='ReviewAction'`;});
    await votes(false);assert.deepEqual(await mark(r8),['ASK_AGAIN',false,null]);await quiet(async()=>assert.notEqual((await change(last)).status,200));await votes(true);assert.deepEqual(await mark(r8),['APPROVED',true,null]);

    // ======================================================================== a hundred at a time, a safe is no place, a good that is set aside, a rule that ended
    // The method interval is [from,to). Bind the cutoff to this approved document,
    // retaining PostgreSQL timestamp precision across the setup and committed readback.
    const r8Boundary=async db=>{
      const rows=await db`SELECT e.at::text AS event_time, d.effective_from < e.at AS started,
          d.effective_to IS NULL AS open, d.effective_to = e.at AS ends_at_event
        FROM pol.action_request r JOIN pol.effect_subject x ON (x.tenant_id,x.request_id)=(r.tenant_id,r.id)
        JOIN pol.registered_definition d ON d.tenant_id=x.tenant_id AND d.id=(x.document->>'method_version_id')::uuid
        CROSS JOIN LATERAL (SELECT (x.document->>'actual_at')::timestamptz AS at) e
        WHERE r.tenant_id=${A.T} AND r.id=${r8} AND r.scope_id=${A.R} AND r.action_key='TransformLot' AND r.state='APPROVED'
          AND (x.document#>>'{cost_evidence_ids,0}')::uuid=${s6} AND e.at=${last.actual_at}::timestamptz
          AND d.id=${rule} AND d.scope_id=${A.R} AND d.family_key='method_version_ref'
          AND d.version_key='TransformLot/1' AND d.schema_version='c10.transform-method/1'`;
      assert.equal(rows.length,1,'one approved r8 event and matching method version');
      assert.equal(rows[0].started,true);
      return rows[0];
    };
    const original=await r8Boundary(admin);
    assert.equal(original.open,true);
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const cols=(await tx`SELECT attname FROM pg_attribute WHERE attrelid='mfg.transformation'::regclass AND attnum>0 AND NOT attisdropped`).map(c=>c.attname);
      const own={id:"md5(x.id::text||g)::uuid",occurrence_id:"md5('o'||g)::uuid",evidence_ref:"md5('e'||g)::uuid",sheet_no:"'OLD-'||g",approval_request_id:"md5('a'||g)::uuid",created_at:"x.created_at-make_interval(secs=>g)"};
      await tx.unsafe(`INSERT INTO mfg.transformation (${cols}) SELECT ${cols.map(c=>own[c]??'x.'+c)} FROM mfg.transformation x, generate_series(1,96) g WHERE x.id=$1`,[did.result_id]);
      await tx`INSERT INTO org.location SELECT (jsonb_populate_record(l,jsonb_build_object('id',${randomUUID()}::text,'location_code','SAFE-1','kind','SAFE'))).* FROM org.location l WHERE l.id=${one.place}`;
      await tx`UPDATE mdm.business_item_profile SET state='SUSPENDED' WHERE item_id=${items.curd} AND business_id=${bakery.id}`;
      const updated=await tx`UPDATE pol.registered_definition SET effective_to=${original.event_time}::timestamptz
        WHERE tenant_id=${A.T} AND id=${rule} AND effective_to IS NULL RETURNING id`;
      assert.deepEqual(updated.map(row=>row.id),[rule]);
    });
    const expired=await r8Boundary(admin);
    assert.equal(expired.event_time,original.event_time);
    assert.equal(expired.ends_at_event,true);
    const p1=await list('maker',A.R),p2=await list('maker',A.R,{after_transformation_id:p1.next_after});
    assert.deepEqual([p1.changes.length,p1.next_after,p2.changes.length,p2.next_after,new Set([...p1.changes,...p2.changes].map(o=>o.transformation_id)).size],[100,p1.changes[99].transformation_id,1,null,101]);
    assert.deepEqual([p1.places.length,(await list('lead')).goods.map(g=>g.item_label.slice(10)),(await list('lead')).method,await mark(r8)],[3,['bread','flour','milk','mix','salt'],null,['APPROVED',false,'transform_method_not_in_force']]);
    // Compare ordered full rows as well as the existing census, including in-place changes.
    const effects=()=>admin.begin('isolation level repeatable read read only',async tx=>{
      const rows={};
      for(const table of ['pol.action_request','pol.effect_subject','pol.review_decision','pol.review_intent_consumption',
        'pol.effect_enforcement','pol.registered_definition','iam.scope_decision','ops.command_receipt','ops.occurrence',
        'aud.audit_record','inv.movement','inv.stock_lot','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line',
        'mfg.transformation','mfg.transform_input_line','mfg.transform_output_line','mfg.transform_loss_line']){
        rows[table]=(await tx`SELECT to_jsonb(t)::text COLLATE "C" AS body FROM ${tx(table)} t ORDER BY body`).map(r=>r.body);
      }
      return rows;
    });
    const beforeExpiryAttempt=await effects();
    await quiet(()=>refused(change(last),422,'transform_method_not_in_force'));
    const afterExpiryAttempt=await effects();
    for(const table of Object.keys(beforeExpiryAttempt))
      assert.deepEqual(afterExpiryAttempt[table],beforeExpiryAttempt[table],`expired r8 changed ${table}`);
    assert.deepEqual([(await list('lead',two)).changes,(await list('stranger',shop3)).changes],[[],[]]);await refused(call('lead','transformations',{after_transformation_id:did.result_id},two.scope),422,'transformation_unknown');

    // ---- without the live synthetic marker
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('maker','transformations',{},A.R),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'transformations',{},A.R);
      await assert.rejects(()=>H.as('lead',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('lead')},${A.T}::uuid,${A.R}::uuid,'TransformLot',${tx.json({})})`),/SYNTHETIC_CONTEXT_REQUIRED/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({changed:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
