// The options of a business (C-321, C10-ENGINE; Center K-162 (1), K-176) through the production route, as the restricted application login, in a
// throwaway synthetic database. The options here are the test's own, named test.*. Checked:
//   * one read says what may be chosen, what is in force and from where, which revision to name, and what waits for its day;
//   * a change that keeps or tightens a control is made at once; one that loosens it is asked for, approved by others and carried out as asked;
//   * the reviewer reads the whole request; what was not approved is refused; a second try gives the same answer;
//   * who may see and do it, at which scope; refusals write nothing; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['set_business_option','request_business_option'];
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['business_options']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.business_options?.ops??[],live?OPS:[]);
    }
  });
  test('A business chooses, a looser choice waits for other people, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-options-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_options')
        psql(run_pg.migration_sql(Path('migrations')),db='app_options')
        subprocess.run(['node','tests/app-business-options.test.mjs',str(sock),'app_options'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.receipt,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','accountant','atroot','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('bo',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['AuthorizePurchase']);
    await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'SetBusinessOption','NONMONETARY'::text)`);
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
      for(const t of ['pol.option_value','ops.command_receipt','pol.action_request'])
        assert.equal(d[t],undefined,t);};


    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),leaf2=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-options',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-options',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    for(const [scope,e] of [[leaf,entity],[leaf2,entity2]])
      await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${scope},${A.T},'ENTITY',${e},now()-interval '1 day')`;
    const newBusiness=async(name,e)=>{const id=randomUUID(),scope=randomUUID();
      await admin.begin(async tx=>{
        await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${id},${A.T},1,now(),now(),${name},${profile},'ACTIVE',${'setup-'+id.slice(0,8)})`;
        await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${id},${e},'2025-01-01T00:00:00Z',NULL)`;
        await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${scope},${A.T},'BUSINESS',${e},${id},'2025-01-01T00:00:00Z',NULL)`;});
      return {id,scope};};
    const bakery=await newBusiness('Synthetic bakery',entity),cafe=await newBusiness('Synthetic cafe',entity),far=await newBusiness('Synthetic far',entity2);
    await grantAt('accountant','SetBusinessOption',leaf);await A.grant('atroot','SetBusinessOption');await B.grant('outsider','SetBusinessOption');await grantAt('nobody','RegisterItem',leaf);
    const [{n}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessOption'`;
    for(const [option_key,kind,def,none,loosens,where] of [['test.must_ask','BOOL','true',false,'FALSE','BOTH'],['test.limit','AMOUNT','1000',true,'HIGHER','BOTH'],['test.pack','BOOL','false',false,'NEVER','BUSINESS']])
      await admin`INSERT INTO pol.option_definition (option_key,value_kind,default_value,none_allowed,loosens,place,handler_migration,purpose) VALUES (${option_key},${kind},${def},${none},${loosens},${where},${n},'a synthetic option of this test')`;

    const reviewBy=async(who,request_id,seenBy=who)=>{const r=(await read(seenBy,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return send(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    // ======================================================================== what there is to choose
    // options that ship with the product come and go with their own cards; this test speaks of its own
    const page=async(who='accountant',scope=leaf,input={entity_id:entity})=>{const p=await read(who,'business_options',input,scope),own=x=>x.option_key.startsWith('test.');
      return {...p,options:p.options.filter(own),rows:p.rows.filter(own)};};
    const row=(p,option_key,business_id=null)=>p.rows.find(r=>r.option_key===option_key&&r.business_id===business_id);
    const first=await page();
    assert.deepEqual(first.options.map(o=>[o.option_key,o.value_kind,o.default_value,o.none_allowed,o.loosens,o.place]),
      [['test.limit','AMOUNT','1000',true,'HIGHER','BOTH'],['test.must_ask','BOOL','true',false,'FALSE','BOTH'],['test.pack','BOOL','false',false,'NEVER','BUSINESS']]);
    assert.deepEqual(first.rows.map(r=>[r.option_key,r.business_label,r.value,r.source,r.revision]),[['test.limit',null],['test.limit','Synthetic bakery'],['test.limit','Synthetic cafe'],['test.must_ask',null],
      ['test.must_ask','Synthetic bakery'],['test.must_ask','Synthetic cafe'],['test.pack','Synthetic bakery'],['test.pack','Synthetic cafe']].map(([k,b])=>[k,b,{'test.limit':'1000','test.must_ask':'true','test.pack':'false'}[k],'DEFAULT',0]));
    assert.deepEqual([first.currency,first.requests],['XTS',[]]);
    const choice=(option_key,value,expected_revision=0,over={})=>({entity_id:entity,option_key,...(value===null?{mode:'NONE'}:value===undefined?{mode:'INHERIT'}:{mode:'VALUE',value}),
      reason:'Synthetic: agreed with the shop',expected_revision,...over});
    await quiet(async()=>{
      for(const bad of [{value:true},{value:5},{mode:'ANY'},{option_key:'a b'},{expected_revision:'0'},{expected_revision:-1},{effective_from:'2027-02-30'},{reason:''},{business_id:'x'},{review_id:'x'},{extra:1}])
        assert.equal((await send('accountant','set_business_option',{...choice('test.limit','900'),...bad},leaf)).status,400,JSON.stringify(bad));
      for(const f of ['entity_id','option_key','mode','reason','expected_revision']){const q=choice('test.limit','900');delete q[f];
        assert.equal((await send('accountant','set_business_option',q,leaf)).status,400,f);}
      for(const [q,why] of [[choice('test.limit','ten'),'option_value_invalid'],[choice('test.other','1'),'option_unknown'],[choice('test.must_ask',null),'option_needs_a_value'],[choice('test.pack','true'),'option_is_of_a_business'],
        [choice('test.limit','900',1),'option_revision_conflict'],[choice('test.limit',undefined),'option_nothing_to_change'],[choice('test.limit','900',0,{effective_from:now(-5000)}),'effective_time_not_live'],
        [choice('test.limit','900',0,{business_id:far.id}),'option_business_not_of_entity']])await refused(send('accountant','set_business_option',q,leaf),422,why);
      for(const who of ['nobody','owner'])assert.equal((await send(who,'set_business_option',choice('test.limit','900'),leaf)).status,403,who);
      assert.equal((await send('accountant','set_business_option',{...choice('test.limit','900'),entity_id:entity2},leaf)).status,403,'another entity');
    });

    // ======================================================================== a choice that loosens nothing is made at once
    const sk=key('set'),tight=choice('test.limit','900');
    assert.equal((await done('accountant','set_business_option',tight,leaf,sk)).revision,'1');
    assert.equal((await send('accountant','set_business_option',tight,leaf,sk)).body.status,'REPLAYED');
    await done('accountant','set_business_option',choice('test.pack','true',0,{business_id:bakery.id}),leaf);
    const day=now(86400000);
    await done('accountant','set_business_option',choice('test.limit','700',0,{business_id:cafe.id,effective_from:day}),leaf);
    const second=await page();
    assert.deepEqual(['test.limit','test.pack'].flatMap(k=>[null,bakery.id,cafe.id].map(b=>row(second,k,b)).filter(Boolean).map(r=>[r.value,r.source,r.revision])),
      [['900','ENTITY',1],['900','ENTITY',0],['900','ENTITY',1],['true','BUSINESS',1],['false','DEFAULT',0]]);
    assert.deepEqual(row(second,'test.limit',cafe.id).waiting.map(x=>[x.mode,x.value,Date.parse(x.effective_from),x.reason]),[['VALUE','700',Date.parse(day),'Synthetic: agreed with the shop']]);

    // ======================================================================== a looser choice: asked for at the root, approved by two, carried out as asked
    const loose=choice('test.limit',null,0,{business_id:bakery.id});
    await quiet(async()=>{
      await refused(send('accountant','set_business_option',loose,leaf),409,'OPTION_CHANGE_NEEDS_REVIEW');
      assert.equal((await send('accountant','request_business_option',{...loose,valid_until:until()},A.R)).status,403,'the grant at the entity does not ask');
      for(const bad of [{valid_until:undefined},{review_id:randomUUID()}]){const q={...loose,valid_until:until(),...bad};if(!q.valid_until)delete q.valid_until;
        assert.equal((await send('accountant','request_business_option',q,A.R)).status,400,JSON.stringify(bad));}
    });
    await A.grant('accountant','SetBusinessOption');
    const {request_id}=await done('accountant','request_business_option',{...loose,valid_until:until()},A.R);
    const open=async(who='accountant',scope=leaf)=>(await page(who,scope)).requests.map(r=>[r.request_id,r.state,r.mine,typeof r.review_id]);
    assert.deepEqual([await open(),await open('atroot',A.R)],[[[request_id,'SUBMITTED',true,'object']],[[request_id,'SUBMITTED',false,'object']]]);
    const subject=await read('rev1','review_subject',{request_id},A.R);
    assert.deepEqual(subject.document,loose);
    assert.deepEqual([bakery.id,entity].map(id=>subject.names.find(n=>n.id===id)?.label),['Synthetic bakery','Synthetic Trading Ltd']);
    assert.deepEqual({...subject.option,as_of:null},{option_key:'test.limit',purpose:'a synthetic option of this test',value_kind:'AMOUNT',default_value:'1000',loosens:'HIGHER',currency:'XTS',value:'900',source:'ENTITY',as_of:null},
      'what counts today, beside what is asked');
    assert.equal((await reviewBy('rev1',request_id)).status,200);assert.deepEqual(await open(),[[request_id,'SUBMITTED',true,'object']],'one of two is not an approval');
    assert.equal((await reviewBy('rev2',request_id)).status,200);
    const [ready]=(await page()).requests;
    assert.deepEqual([ready.state,ready.asked],['APPROVED',loose],'the read gives back exactly what was asked');
    const agreed={...ready.asked,review_id:ready.review_id};
    await quiet(async()=>{
      assert.notEqual((await send('accountant','set_business_option',{...agreed,mode:'VALUE',value:'5000'},leaf)).status,200,'another value was not approved');
      assert.notEqual((await send('atroot','set_business_option',agreed,A.R)).status,200,'only who asked carries it out');
      await refused(send('accountant','set_business_option',{...agreed,review_id:randomUUID()},leaf),422,'option_review_unknown');
    });
    const ak=key('agreed');
    assert.equal((await done('accountant','set_business_option',agreed,leaf,ak)).revision,'1');
    assert.equal((await send('accountant','set_business_option',agreed,leaf,ak)).body.status,'REPLAYED');
    const third=await page();
    assert.deepEqual([row(third,'test.limit',bakery.id).value,row(third,'test.limit',bakery.id).source,third.requests],[null,'BUSINESS',[]]);
    // the reviewer of a later request reads the business's own value
    const odd=async(fields,action='SetBusinessOption')=>{const [x]=await H.as('accountant',tx=>tx`SELECT * FROM api.request_action(${S('accountant')},${A.T}::uuid,${A.R}::uuid,${action},${tx.json(fields)}::jsonb,'Synthetic: odd','{}'::uuid[],NULL::bigint,${until()}::timestamptz,${key('odd')})`);
      return (await read('rev1','review_subject',{request_id:x.request_id},A.R)).option;};
    const own=await odd(choice('test.limit','800',1,{business_id:bakery.id}));assert.deepEqual([own.value,own.source],[null,'BUSINESS']);
    await done('accountant','set_business_option',choice('test.limit',undefined,1,{business_id:bakery.id}),leaf);
    assert.deepEqual([row(await page(),'test.limit',bakery.id)].map(r=>[r.value,r.source,r.revision]),[['900','ENTITY',2]],'back to what the company chose');

    // the request writer takes any fields; the reviewer's page still opens, and says nothing it does not know
    assert.deepEqual([await odd({...loose,entity_id:'x'}),await odd({...loose,business_id:'x'}),await odd({...loose,option_key:'test.none'}),(await odd({...loose,business_id:null})).source],[null,null,null,'ENTITY']);
    await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'SetAccountRole','NONMONETARY'::text)`);await A.grant('accountant','SetAccountRole');
    assert.equal(await odd(loose,'SetAccountRole'),null,'a request of another command never speaks of an option');

    // ======================================================================== who may look
    assert.equal((await page('maker',A.R)).rows.length,8);              // the Owner, at the root
    await closed(['nobody','owner','outsider'],'business_options',{entity_id:entity},leaf);
    await closed(['accountant','maker'],'business_options',{entity_id:entity2},leaf);
    await closed(['maker'],'business_options',{entity_id:randomUUID()},A.R);
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{assert.equal((await read('rev1','review_subject',{request_id},A.R)).option,null);
      await refused(call('accountant','business_options',{entity_id:entity},leaf),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'business_options',{entity_id:entity},leaf);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({receipt:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
