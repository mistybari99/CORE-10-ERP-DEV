// The recipes of a business (C-211, C10-ENGINE's B5-1; Center K-150, K-176 (7)) through the production route, as the restricted application login, in a
// throwaway synthetic database. Checked:
//   * one read gives the page all it needs: which business makes goods, the goods a recipe may name with their units and the next revision, what is in force;
//   * a recipe is asked for at the root, read by the reviewer, approved by two, and published exactly as asked, once;
//   * what can never be published any more says so: its start has passed, or somebody else took the revision;
//   * who may see and do it, in which business; refusals write nothing; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['request_recipe','publish_recipe'];
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['recipes']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.recipes?.ops??[],live?OPS:[]);
    }
  });
  test('A recipe is asked for, approved and published through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-recipes-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_recipes')
        psql(run_pg.migration_sql(Path('migrations')),db='app_recipes')
        subprocess.run(['node','tests/app-recipes.test.mjs',str(sock),'app_recipes'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.receipt,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','cook','cook2','asker','head','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('rc',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['AuthorizePurchase']);
    await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'PublishRecipeBOM','NONMONETARY'::text)`);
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
      for(const t of ['mfg.recipe_version','mfg.bom','mfg.bom_line','ops.command_receipt','pol.action_request'])
        assert.equal(d[t],undefined,t);};


    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),leaf2=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-recipes',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-recipes',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    for(const [scope,e] of [[leaf,entity],[leaf2,entity2]])
      await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${scope},${A.T},'ENTITY',${e},now()-interval '1 day')`;
    const newBusiness=async(name,e)=>{const id=randomUUID(),scope=randomUUID();
      await admin.begin(async tx=>{
        await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${id},${A.T},1,now(),now(),${name},${profile},'ACTIVE',${'setup-'+id.slice(0,8)})`;
        await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${id},${e},'2025-01-01T00:00:00Z',NULL)`;
        await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${scope},${A.T},'BUSINESS',${e},${id},'2025-01-01T00:00:00Z',NULL)`;});
      return {id,scope};};
    const bakery=await newBusiness('Synthetic bakery',entity),cafe=await newBusiness('Synthetic cafe',entity),far=await newBusiness('Synthetic far',entity2);
    // cook: asks and publishes; cook2: in the bakery only; head: another cook of the bakery; asker: at the root only
    for(const who of ['cook','head','asker'])await A.grant(who,'PublishRecipeBOM');
    for(const [who,b] of [['cook',bakery],['cook',cafe],['cook',far],['cook2',bakery],['head',bakery]])await grantAt(who,'PublishRecipeBOM',b.scope);
    await B.grant('outsider','PublishRecipeBOM');await grantAt('nobody','RegisterItem',bakery.scope);await A.grant('owner','RegisterItem');
    const unit=async(code,kind,precision)=>(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${code},${kind},${precision}::integer) AS id`)[0].id;
    const kg=await unit('kg','MASS',3),g=await unit('g','MASS',0),pc=await unit('pc','COUNT',0),tin=await unit('tin','COUNT',0);
    const items={};for(const [name,base] of [['bread',pc],['cake',pc],['dough',kg],['flour',kg],['ghee',kg],['oven',pc],['old mix',kg]])
      items[name]=(await done('owner','register_item',{item_name:'Synthetic '+name,item_kind:'GOODS',base_uom_id:base})).item_id;
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if(state==='HELD')await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'999')`;
    // the switch of the business (K-176 (7)): the bakery and the far one make goods, the cafe does not
    await grantAt('owner','SetBusinessOption',leaf);await grantAt('owner','SetBusinessOption',leaf2);
    const makes=(b,e,scope,value,expected_revision=0)=>done('owner','set_business_option',{entity_id:e,business_id:b.id,option_key:'pack.production',mode:'VALUE',value,reason:'Synthetic: it bakes',expected_revision},scope);
    await makes(bakery,entity,leaf,'true');await makes(far,entity2,leaf2,'true');
    const profileOf=async(b,name,over={})=>{const base=['bread','cake','oven'].includes(name)?pc:kg;
      return H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:b.id,item_id:items[name],expected_revision:0,effective_from:now(300),roles:['RAW_MATERIAL','SELLABLE'],
        can_buy:true,can_sell:true,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',
        negative_stock_allowed:false,stock_uom_id:base,purchase_uom_id:base,sales_uom_id:base,...over})},${key('p')})`);};
    for(const b of [bakery,cafe,far])await grantAt('owner','SetBusinessItemProfile',b.scope);
    for(const name of ['bread','cake','dough'])for(const b of [bakery,far])await profileOf(b,name,{can_manufacture:true});
    for(const name of ['flour','ghee','old mix'])for(const b of [bakery,far])await profileOf(b,name);
    await profileOf(cafe,'flour');await profileOf(bakery,'oven',{roles:['EQUIPMENT'],can_sell:false,can_stock:false,accounting_class:'ASSET'});
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      for(const [from,num,den,item] of [[g,1,1000,null],[tin,16,1,items.ghee]])
        await tx`INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,numerator,denominator,rounding,effective_from,item_id)
          VALUES (${randomUUID()},${A.T},1,now(),now(),${from},${kg},${num},${den},'HALF_EVEN','2025-01-01T00:00:00Z',${item})`;});
    const method=async version=>{const id=randomUUID();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${id},${A.T},'method_version_ref',${version},${A.R},'c10.recipe-method/1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});return id;};
    await new Promise(resolve=>setTimeout(resolve,1200));     // the settings of the goods are in force
    await profileOf(bakery,'old mix',{expected_revision:1,state:'SUSPENDED',...Object.fromEntries(['roles','can_buy','can_sell','can_stock','can_manufacture','can_rent','can_maintain','accounting_class','tracking_mode',
      'expiry_required','valuation_method','negative_stock_allowed','stock_uom_id','purchase_uom_id','sales_uom_id'].map(f=>[f,null]))});
    await new Promise(resolve=>setTimeout(resolve,500));

    const reviewBy=async(who,request_id,seenBy=who)=>{const r=(await read(seenBy,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return send(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    // ======================================================================== what the page starts from
    const page=(who='cook',scope=bakery.scope,input={})=>read(who,'recipes',input,scope);
    const here=async(who,scope,input)=>(await page(who,scope,input)).business;
    const start=await page();
    assert.deepEqual([start.can_ask,start.businesses.map(b=>[b.business_label,b.makes_goods,b.can_publish])],[true,[['Synthetic bakery',true,true]]]);
    assert.deepEqual([start.business.business_id,start.business.method_ready,start.business.recipes,start.business.more_recipes,start.business.requests],[bakery.id,false,[],false,[]]);
    assert.deepEqual(start.business.items.map(i=>[i.item_label,i.made_here,i.units.map(u=>[u.unit,u.precision]),i.next_revision,i.starts_after]),[['Synthetic bread',true,[['pc',0]],1,null],['Synthetic cake',true,[['pc',0]],1,null],
      ['Synthetic dough',true,[['kg',3],['g',0]],1,null],['Synthetic flour',false,[['kg',3],['g',0]],1,null],['Synthetic ghee',false,[['kg',3],['g',0],['tin',0]],1,null]],'neither what is not kept in stock nor what was set aside');
    assert.deepEqual([(await page('cook',A.R)).business,(await page('cook',A.R)).businesses.map(b=>[b.business_label,b.makes_goods,b.can_publish])],
      [null,[['Synthetic bakery',true,true],['Synthetic cafe',false,true],['Synthetic far',true,true]]],'at the root first the businesses');
    assert.equal((await here('cook',A.R,{business_id:cafe.id})).items.length,1);
    assert.deepEqual([(await page('cook2')).can_ask,(await page('asker',A.R)).businesses],[false,[]],'asking and publishing are two rights');
    await method('PublishRecipeBOM/1');assert.equal((await here()).method_ready,true);

    // ======================================================================== shape and refusals: nothing is written
    let line=0;const L=(name,qty,uom_id)=>({line_key:'L'+(++line),item_id:items[name],qty,uom_id});
    const recipe=(name,input_lines,over={})=>({business_id:bakery.id,output_item_id:items[name],revision:1,input_lines,planned_yield:'20',effective_from:now(9000),...over});
    const why='Synthetic: as we bake it',dough=recipe('dough',[L('flour','10',kg),L('ghee','500',g)],{planned_yield:'14.5'});
    const ask=(who,q,over={})=>send(who,'request_recipe',{...q,reason:why,valid_until:until(),...over},A.R);
    await quiet(async()=>{
      for(const bad of [{planned_yield:20},{planned_yield:'0'},{revision:'1'},{revision:0},{input_lines:[]},{input_lines:[{...dough.input_lines[0],lot_id:randomUUID()}]},{input_lines:[dough.input_lines[0],dough.input_lines[0]]},{effective_from:'soon'},
        {routing_ref:randomUUID()},{review_id:randomUUID()},{reason:''},{valid_until:'later'}])assert.equal((await ask('cook',{...dough,...bad},'reason' in bad||'valid_until' in bad?bad:{})).status,400,JSON.stringify(bad));
      for(const f of Object.keys(dough)){const q={...dough};delete q[f];assert.equal((await ask('cook',q)).status,400,f);assert.equal((await send('cook','publish_recipe',{...q,review_id:randomUUID()},bakery.scope)).status,400,f);}
      assert.equal((await send('cook','publish_recipe',dough,bakery.scope)).status,400,'no approval named');
      assert.equal((await ask('cook2',dough)).status,403,'the right in the bakery alone does not ask');
      await refused(send('cook','publish_recipe',{...dough,review_id:randomUUID()},bakery.scope),422,'recipe_review_unknown');
      for(const who of ['nobody','asker','owner'])assert.equal((await send(who,'publish_recipe',{...dough,review_id:randomUUID()},bakery.scope)).status,403,who);
    });

    // ======================================================================== asked, read, approved by two, published
    const approve=async request_id=>{for(const who of ['rev1','rev2'])assert.equal((await reviewBy(who,request_id)).status,200,who);};
    const asked=async(who,q)=>{const r=await ask(who,q);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.receipt.request_id;};
    const open=async(who='cook',scope=bakery.scope,input)=>(await here(who,scope,input)).requests.map(r=>[r.output_label,r.state,r.mine,r.stale,r.can_finish]);
    const first=recipe('dough',dough.input_lines,{planned_yield:'14.5',effective_from:now(14000)}),request_id=await asked('cook',first);
    assert.deepEqual([await open(),await open('head'),await open('cook2')],[true,false,false].map(mine=>[['Synthetic dough','SUBMITTED',mine,null,false]]));
    assert.deepEqual(await open('cook',A.R,{business_id:far.id}),[],'a request of another business is not there');
    const subject=await read('rev1','review_subject',{request_id},A.R);
    assert.deepEqual([subject.document,[bakery.id,items.dough,items.flour,items.ghee,kg,g].map(id=>subject.names.find(n=>n.id===id)?.label)],
      [first,['Synthetic bakery','Synthetic dough','Synthetic flour','Synthetic ghee','kg','g']],'the reviewer reads the whole recipe by name');
    assert.equal((await reviewBy('rev1',request_id)).status,200);assert.deepEqual(await open(),[['Synthetic dough','SUBMITTED',true,null,false]],'one of two is not an approval');
    assert.equal((await reviewBy('rev2',request_id)).status,200);
    assert.deepEqual([await open(),await open('head')],[[['Synthetic dough','APPROVED',true,null,true]],[['Synthetic dough','APPROVED',false,null,false]]]);
    // K-195 (5): who approved may not approve any more, so it is asked for again. FIXTURE: the right is ended by hand, and put back
    const right=at=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const r=await tx`UPDATE iam.authority_grant SET revoked_at=${at} WHERE tenant_id=${A.T} AND action_key='ReviewAction' AND membership_id=${A.m.rev2}`;assert.ok(r.count>0);});
    await right(new Date());const [gone]=(await here()).requests;assert.deepEqual([gone.state,gone.review_id,gone.can_finish],['ASK_AGAIN',null,false]);await right(null);
    const [ready]=(await here()).requests;assert.deepEqual(ready.asked,first,'the read gives back exactly what was asked');
    const agreed={...ready.asked,review_id:ready.review_id};
    await quiet(async()=>{
      assert.notEqual((await send('cook','publish_recipe',{...agreed,planned_yield:'15'},bakery.scope)).status,200,'another yield was not approved');
      assert.notEqual((await send('head','publish_recipe',agreed,bakery.scope)).status,200,'only who asked publishes');
    });
    const pk=key('publish'),out=await done('cook','publish_recipe',agreed,bakery.scope,pk);
    assert.equal((await send('cook','publish_recipe',agreed,bakery.scope,pk)).body.status,'REPLAYED');
    const after=await here(),[made]=after.recipes;
    assert.deepEqual([made.recipe_version_id,made.output_label,made.revision,made.in_force,made.effective_to,made.yield,made.unit],[out.subject_ref,'Synthetic dough',1,false,null,'14.5','kg']);
    assert.equal(Date.parse(made.effective_from),Date.parse(first.effective_from));
    assert.deepEqual(made.lines.map(l=>[l.line_no,l.item_label,l.qty,l.unit,l.base_qty,l.base_unit]),[[1,'Synthetic flour','10','kg','10','kg'],[2,'Synthetic ghee','500','g','0.5','kg']]);
    assert.deepEqual([after.requests,after.items.find(i=>i.item_id===items.dough).next_revision,Date.parse(after.items.find(i=>i.item_id===items.dough).starts_after)],[[],2,Date.parse(first.effective_from)]);

    // ======================================================================== what can never be published any more says so
    const late=await asked('cook',recipe('bread',[L('dough','8',kg)],{effective_from:now(2500)})),rival=await asked('head',recipe('dough',[L('flour','9',kg)],{effective_from:now(900000)}));
    const second=recipe('dough',[L('flour','11',kg),L('ghee','1',tin)],{revision:2,effective_from:now(600000)}),early=await asked('cook',recipe('dough',[L('flour','9',kg)],{revision:2,effective_from:now(5000)}));
    for(const r of [late,rival,early])await approve(r);
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,3500)));
    assert.deepEqual((await open()).sort(),[['Synthetic bread','APPROVED',true,'START_PASSED',false],['Synthetic dough','APPROVED',false,'REVISION_TAKEN',false],['Synthetic dough','APPROVED',true,'START_PASSED',false]].sort());
    const go=async(who,id)=>{const r=(await here(who)).requests.find(x=>x.request_id===id);return send(who,'publish_recipe',{...r.asked,review_id:r.review_id},bakery.scope);};
    await quiet(async()=>{await refused(go('cook',late),422,'effective_time_not_live');await refused(go('head',rival),422,'recipe_revision_conflict');});

    // a new version waits for its day; the one in force stays until then
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(first.effective_from)-Date.now()+300)));
    const next=await asked('cook',second);await approve(next);assert.equal((await go('cook',next)).status,200);
    // another business makes the same good in its own way, with its own revisions
    const theirs=await asked('cook',{...recipe('dough',[L('flour','7',kg)],{effective_from:now(700000)}),business_id:far.id});await approve(theirs);
    const [f]=(await here('cook',far.scope)).requests;assert.equal((await send('cook','publish_recipe',{...f.asked,review_id:f.review_id},far.scope)).status,200);
    const revisions=async scope=>{const b=await here('cook',scope);return [b.recipes.map(r=>r.revision),b.items.find(i=>i.item_id===items.dough).next_revision];};
    assert.deepEqual([await revisions(far.scope),await revisions(bakery.scope)],[[[1],2],[[2,1],3]]);
    // the request writer takes any fields; the page still opens
    for(const odd of [{business_id:bakery.id},{business_id:bakery.id,revision:1,effective_from:'x',output_item_id:'x'},{business_id:bakery.id,output_item_id:items.cake,revision:1,effective_from:'x'},{business_id:'x'}])
      await H.as('cook',tx=>tx`SELECT * FROM api.request_action(${S('cook')},${A.T}::uuid,${A.R}::uuid,'PublishRecipeBOM',${tx.json(odd)}::jsonb,'Synthetic: odd','{}'::uuid[],NULL::bigint,${until()}::timestamptz,${key('odd')})`);
    const versions=p=>p.recipes.map(r=>[r.output_label,r.revision,r.in_force,r.effective_to===null]);
    const now2=await here();
    assert.deepEqual([versions(now2),now2.requests.filter(r=>r.state==='SUBMITTED').map(r=>[r.output_label,r.stale]).sort()],
      [[['Synthetic dough',2,false,true],['Synthetic dough',1,true,false]],[['Synthetic cake','START_PASSED'],[null,'REVISION_TAKEN'],[null,'START_PASSED']].sort()]);
    // a version that is over is shown only when the good is asked for
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      for(const table of ['mfg.recipe_version','mfg.bom'])await tx.unsafe(`UPDATE ${table} SET effective_from=now()-interval '1 hour' WHERE tenant_id='${A.T}' AND revision=2`);
      await tx`UPDATE mfg.recipe_version SET effective_from=now()-interval '2 hours' WHERE tenant_id=${A.T} AND revision=1`;});
    assert.deepEqual(versions(await here()),[['Synthetic dough',2,true,true]]);
    assert.deepEqual([versions(await here('cook',A.R,{business_id:bakery.id,item_id:items.dough})),versions(await here('cook',bakery.scope,{item_id:items.bread}))],[[['Synthetic dough',2,true,true],['Synthetic dough',1,false,false]],[]]);
    await method('PublishRecipeBOM/2');assert.equal((await here()).method_ready,false,'two methods in force are as bad as none');

    // ======================================================================== who may look
    assert.deepEqual([(await page('maker',A.R)).businesses.length,(await page('maker',A.R)).can_ask,(await page('maker',A.R)).businesses[0].can_publish,versions(await here('maker',A.R,{business_id:bakery.id}))],[3,false,false,[['Synthetic dough',2,true,true]]],'the Owner reads, and that gives no right');
    await closed(['nobody','owner','outsider','asker'],'recipes',{},bakery.scope);await closed(['nobody','owner','outsider','cook2'],'recipes',{},A.R);
    await closed(['asker'],'recipes',{business_id:bakery.id},A.R);await closed(['cook','maker'],'recipes',{business_id:cafe.id},bakery.scope);await closed(['cook2'],'recipes',{},cafe.scope);await closed(['cook2'],'recipes',{business_id:bakery.id},A.R);
    await closed(['cook','maker'],'recipes',{business_id:randomUUID()},A.R);await closed(['cook','maker'],'recipes',{},leaf);
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('cook','recipes',{},bakery.scope),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'recipes',{},bakery.scope);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({receipt:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
