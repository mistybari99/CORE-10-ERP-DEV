// TR-001 / G-TR-01. Disposable native PG17 only. Use local <socket> <db>.
// The HW6 registration setup is retained here so the suite can run on its own.
// Tenant-root commits exercise compatibility and staleness only, never INV readiness.
import {readFileSync,readdirSync} from 'node:fs';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {SignJWT,importJWK} from 'jose';
import {harness,uuid,one,refusal} from './lib-b03.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';

const ROLES=['owner','req','sign','publisher','adopter','op','nob'];
const H=await harness('tr001',ROLES);
const {admin,w,P,S,key,as,nw,test,setup,finish}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const iso=d=>new Date(d).toISOString().replace(/\.\d+Z$/,'Z');
const future=(ms=3_600_000)=>iso(Math.ceil((Date.now()+ms)/1000)*1000);
const past=(ms=1000)=>iso(Math.floor((Date.now()-ms)/1000)*1000);
const HELD_KEY=(m,k)=>typeof m==='string'&&m.startsWith('55000:HELD: '+k+':');
const empty=c=>Object.keys(c).length===0;
const only=(c,keys)=>JSON.stringify(Object.keys(c).sort())===JSON.stringify([...keys].sort());
const FAMILY='formula_version_ref',SCHEMA='1.0-cp0023-model-manifest',MODEL='RuleProfileDifference.TrackingCoverageOutcome';
const CHAIN=['fixture_evidence_id','independent_review_id','effective_scope','effective_interval'];
const ACCEPT='SYNTHETIC_ACCEPTANCE: NOT QUALIFIED / NOT OPERATIONAL synthetic role-holder (R1 stand-in, OA-R1 real reviewer pending)';
// a second SYNTHETIC ES256 key pinned for the settings pipeline (as tests/b03-hw4-postgres.mjs)
const ISS='https://synthetic-idp.invalid/auth/v1',KID='tr001-route-'+H.run;
const kp=generateKeyPairSync('ec',{namedCurve:'P-256'}),jpub=kp.publicKey.export({format:'jwk'});
const signKey=await importJWK({...kp.privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
const TOK={};
const mint=k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience('authenticated')
  .setSubject(S(k)).setIssuedAt().setExpirationTime('30m').sign(signKey);
const tok=k=>TOK[k];
const verify=async a=>Object.keys(TOK).find(k=>TOK[k]===a)?S(Object.keys(TOK).find(k=>TOK[k]===a)):null;

const open=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const c299=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const treq=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.request_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${FAMILY},${MODEL},${o.version},
  ${SCHEMA},${o.artifact}::uuid,${o.hash},${o.intent}::uuid,${new Date(Date.now()+86_400_000)}::timestamptz,${o.key})`.then(one));
const treg=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.register_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${FAMILY},${o.approval}::uuid,
  ${o.from}::timestamptz,${null}::timestamptz,${o.key})`.then(one));
const review=(who,X,id)=>as(who,tx=>tx`SELECT * FROM api.cast_review(${S(who)},${X.T}::uuid,${id}::uuid,'APPROVE',${ACCEPT})`.then(one));
const runS=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.run_scenario(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const prev=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.create_impact_preview(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const enable=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.enable_tracking(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb,${ik})`.then(one));

let A,B,PAIR,DEF,PV,site,business,entity;
const suite='b03_tr001_postgres';
const stamp='MC04-TR-AUTH-SCOPE-r1';
const stale='40001:tracking_preview_stale';
const denied='42501:authority held';
const live=()=>new Date(Date.now()-50);
const config=(dimension,mode='REQUIRED',scope=A.R)=>({
  scope_id:scope,dimension,mode,policy_version_id:PV.id,effective_from:future(300_000)
});
const scenario=async(q,base='UNTRACKED')=>{
  const dimension=q.dimension;
  const model_input=JSON.stringify({dimension,base:{dimension,mode:base},trial:{dimension,mode:q.mode},
    cases:[{case_id:'TR',dimension,mandatory:true,complete_evidence:true}]});
  return runS('req',A,{scope_id:q.scope_id,formula_version_id:DEF,scenario_key:key('scenario'),model_input},key('run'));
};
const request=(q,r)=>({scope_id:q.scope_id,run_id:r.run_id,target_action_key:'EnableTracking',target_payload:q});
const preview=async(q,base)=>prev('req',A,request(q,await scenario(q,base)),key('preview'));
async function negative(o,ok,label,call,expected){
  const result=await nw(call);
  o[label]=result;
  ok(empty(result.changed)&&(typeof expected==='function'?expected(result.out):result.out===expected),label+' must refuse without writes');
}
const grant=async(scope,who,action,effect='ALLOW',duration=86400000)=>{
  const q={subject_id:P[who],action_key:action,scope_id:scope,effect,delegable:false,
    valid_from:live().toISOString(),valid_to:new Date(Date.now()+duration).toISOString(),
    record_selector_kind:'SCOPE_ALL',field_mode:'REGISTERED_ACTION_DEFAULT'};
  const g=await as('owner',tx=>tx`SELECT * FROM api.grant_authority(${S('owner')},${A.T},${tx.json(q)},${key('grant')})`.then(one));
  if(g.state!=='COMMITTED')throw new Error(g.state);
  return g.grant_id;
};
const revoke=id=>as('owner',tx=>tx`SELECT * FROM api.revoke_authority(${S('owner')},${A.T},${id},'synthetic revocation',${key('revoke')})`.then(one));

// Private calls run inside an actual bound/minted c10_definer context. Only the fixture
// connection can SET ROLE. Roll back that mint as well as measuring helper writes.
async function inside(scope,fn,action='EnableTracking'){
  const rollback=new Error('end probe');
  let value;
  try{
    await as('req',async tx=>{
      await tx`SET LOCAL ROLE c10_definer`;
      if(action)await tx`SELECT * FROM api._mint_scoped(${S('req')},${A.T},${scope},${action})`;
      await tx`SELECT api._aud_context(${A.T})`;
      value=await fn(tx);
      throw rollback;
    },admin);
  }catch(e){if(e!==rollback)throw e;}
  return value;
}
const fingerprint=(scope,zone='UTC')=>inside(scope,async tx=>{
  await tx`SELECT set_config('TimeZone',${zone},true)`;
  return (await tx`SELECT pol.tracking_scope_fingerprint(${A.T},${scope}) f`)[0].f;
},'RunScenario');
const read=(tx,tenant,scope,dimension,at)=>tx`SELECT pol.read_tracking_requirement(${tenant},${scope},${dimension},${at}) r`.then(r=>r[0].r);
const unknown=r=>r?.state==='UNKNOWN'&&r.mode===null&&r.tracking_version_id===null&&r.policy_version_id===null&&
    typeof r.reason_key==='string'&&only(r,['state','mode','tracking_version_id','policy_version_id','reason_key']);

try{
await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
  VALUES (${ISS},'authenticated',${KID},'ES256',${Buffer.from(jpub.x,'base64url')},${Buffer.from(jpub.y,'base64url')})`;

if(process.argv[5]==='--restored'){
  await test('MC04-TR001-05-copy',async(o,ok)=>{
    const [v]=await admin`SELECT * FROM pol.tracking_version WHERE dimension_key='LOT'`;
    A={T:v.tenant_id,R:v.scope_id};
    PV={id:v.policy_version_id};
    // Bind a fresh synthetic subject to the copied tenant, using the fixture issuer above.
    const q=config('LOT');
    o.marker=one(await admin`SELECT count(*)::int n,sas.live_synthetic_marker() live FROM foundation.synthetic_isolation_marker`);
    ok(o.marker.n===1&&o.marker.live===null,'copied marker is dead');
    const [siteScope]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE'`;
    const undo=new Error('undo copied context');
    try{await admin.begin(async tx=>{
      await tx`SELECT * FROM api.bind_subject(${await mint('req')})`;
      await tx`SET LOCAL ROLE c10_definer`;
      await tx`SELECT * FROM api._mint_scoped(${S('req')},${A.T},${siteScope.id},'EnableTracking')`;
      await tx`SELECT api._aud_context(${A.T})`;
      o.reader=await read(tx,A.T,siteScope.id,'LOT',future());
      ok(unknown(o.reader)&&o.reader.reason_key==='TRACKING_SYNTHETIC_ONLY','dead marker never exposes configuration');
      throw undo;
    });}catch(e){if(e!==undo)throw e;}
    const call=f=>w.begin(async tx=>{await tx`SELECT * FROM api.bind_subject(${await mint('req')})`;return f(tx);});
    await negative(o,ok,'copy_commit',()=>call(tx=>tx`SELECT * FROM api.enable_tracking(${S('req')},${A.T},${tx.json(q)},${key('copy')})`),m=>HELD_KEY(m,'TRACKING_SYNTHETIC_ONLY'));
    await negative(o,ok,'copy_preview',()=>call(tx=>tx`SELECT * FROM api.create_impact_preview(${S('req')},${A.T},${tx.json(request(q,{run_id:uuid()}))},${key('copy')})`),m=>HELD_KEY(m,'SYNTHETIC_CONTEXT_REQUIRED'));
  });
  await finish(suite);
}
({A,B}=await setup({A:[...ROLES,'rev1','rev2'],B:['nob']}));
for(const k of ['owner','req','sign','publisher','adopter','rev1','rev2'])TOK[k]='Bearer '+await mint(k);

await test('MC04-TR001-05-absent',async(o,ok)=>{
  PV={id:uuid()};
  await negative(o,ok,'no_marker',()=>enable('req',A,config('LOT'),key('absent')),m=>HELD_KEY(m,'TRACKING_SYNTHETIC_ONLY'));
});
const mode=await H.normalMode();H.OUT.setup_mode={status:mode.optional==='ADMIT'?'PASS':'FAIL',observed:mode};
{const rt={store:createRestrictedSettingsStore(w,verify,{bindSubject:true}),authority:createRestrictedSettingsAuthority(w,verify,{bindSubject:true}),
    life:createRestrictedLifecycle(w,verify,undefined,{bindSubject:true})};
  const fx=makeFixtures(admin,P.maker);
  try{const route=await supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),seedEvidence:fx.seedEvidence,tok,P,A}).routePolicy({quorum:2});
    H.OUT.setup_route={status:route?.quorum===2?'PASS':'FAIL',observed:route};}
  catch(e){H.OUT.setup_route={status:'FAIL',observed:{error:`${e.code}:${e.message}`}};}
  const proof=await fx.seedEvidence(A.T,A.R,A.vf,{key:'tr001-pack-proof',body:'{"proof":"SYNTHETIC TR-001 pack (NOT OPERATIONAL)"}'});
  PAIR={profile_version_id:uuid(),pack_version_id:uuid()};
  await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PAIR.profile_version_id},1,now(),now(),${'synthetic-tr001-profile-'+H.run},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{profile_key:'synthetic-tr001-profile-'+H.run,required_methods:[],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  await admin`INSERT INTO pro.pack_version (id,tenant_id,version,created_at,updated_at,pack_key,revision,definition,proof_ref,state,proof_ref_kind)
    VALUES (${PAIR.pack_version_id},${A.T},1,now(),now(),'synthetic-tr001-pack',1,${admin.json({family:'PACK',schema_version:'pack.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{pack_key:'synthetic-tr001-pack',action_keys:['EnableTracking'],required_pack_ids:[],exclusive_pack_ids:[],proof_id:proof.receipt}})},${proof.receipt},'PUBLISHED','aud.evidence_receipt')`;
  await admin`INSERT INTO pro.compatibility_rule (id,tenant_id,version,created_at,updated_at,profile_version_id,pack_version_id,rule_kind,definition,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${PAIR.profile_version_id},${PAIR.pack_version_id},'COMPATIBLE',${admin.json({family:'COMPATIBILITY_RULE',schema_version:'rule.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},'ACTIVE')`;
}
for(const k of ['req','op'])await A.grant(k,'OpenEvidenceIntent');
await A.grant('req','RegisterRuleDefinitionEvidence');
for(const a of ['RunScenario','CreateImpactPreview'])await A.grant('req',a);
await A.grant('op','RunScenario');
const RM=(await admin`SELECT pol.tracking_manifest_resolved() AS r`)[0].r;
{ // TR-02 (HW4): one registered formula_version_ref version, reviewed by two synthetic role-holders (SYNTHETIC_ACCEPTANCE)
  const doc={scope_id:A.R};for(const f of RM.order){if(CHAIN.includes(f))continue;doc[f]=f==='supported_profile_pack_versions'?[PAIR]:RM.fields[f].value;}
  const body=JSON.stringify(doc),h=sha(Buffer.from(body)),version=MODEL+'/1';
  const it=await open('req',A,{scope_id:A.R,intent_kind:'RULE_DEFINITION',intent_key:'tr001-'+H.run,target_key:FAMILY,version_key:version,target_digest:h,expires_at:future()},key('intent'));
  const a=await c299('req',A,{scope_id:A.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:it.intent_id,
    quarantined_object_ref:`${A.T}/${uuid()}`,expected_content_hash:h,captured_at:past(),source_description:'SYNTHETIC HW6 model registration document (NOT OPERATIONAL)',
    content_base64:Buffer.from(body).toString('base64')},key('art'));
  const q=await treq('req',A,{version,artifact:a.artifact_id,hash:h,intent:it.intent_id,key:key('q')});
  await review('rev1',A,q.request_id);const d=await review('rev2',A,q.request_id);
  const g=await treg('req',A,{approval:d.decision_id,from:future(2500),key:key('g')});DEF=g.definition_id;
  H.OUT.setup_definition={status:DEF?'PASS':'FAIL',observed:{definition_id:DEF,acceptance:'SYNTHETIC_ACCEPTANCE (NOT QUALIFIED / NOT OPERATIONAL), reviewers '+[S('rev1'),S('rev2')].join(', '),oa:'OA-R1'}};
}
PV=(await admin`SELECT id, definition_hash FROM pol.policy_version WHERE tenant_id=${A.T} AND scope_id=${A.R} AND effective_from<=now() AND (effective_to IS NULL OR effective_to>now()) ORDER BY effective_from DESC LIMIT 1`)[0];

// 050/051 actual hierarchy. Only tenant-root memberships, no synthetic parent or grant inheritance.
for(const action of ['ProvisionLegalEntity','ProvisionBusiness','CreateSite','GrantAuthority','RevokeAuthority'])
  await A.grant('owner',action);
const rootGrant=await grant(A.R,'req','EnableTracking');
entity=await as('owner',tx=>tx`SELECT * FROM api.provision_legal_entity(${S('owner')},${A.T},${A.R},
    'Synthetic Legal Name','XTS','XJ-SYNTH',NULL,${key('entity')},${live()},NULL)`.then(one));
business=await as('owner',tx=>tx`SELECT * FROM api.provision_business(${S('owner')},${A.T},${A.R},
    ${entity.entity_id},'Synthetic Business',${PAIR.profile_version_id},'EN','XTS','UTC',${key('business')},${live()})`.then(one));
site=await as('owner',tx=>tx`SELECT * FROM api.command_create_site(${S('owner')},${A.T},${A.R},
    ${business.business_id},'Synthetic Site','SHOP',${live()},${key('shop')},${key('site')})`.then(one));
const bus=business.business_scope_id,leaf=site.site_scope_id;
await test('MC04-TR001-03-inheritance',async(o,ok)=>{
  o.chain=await admin`SELECT * FROM iam.scope_chain(${A.T},${leaf}) ORDER BY depth`;
  ok(JSON.stringify(o.chain.map(r=>r.scope_id))===JSON.stringify([leaf,bus,entity.entity_scope_id,A.R]),'exact site → business → entity → tenant');
  ok(o.chain.map(r=>r.scope_kind).join('/')==='SITE/BUSINESS/ENTITY/TENANT','current 051 kinds');
  const q=config('LOT','REQUIRED',leaf);
  await negative(o,ok,'root_only',()=>enable('req',A,q,key('ancestor')),denied);
  o.fact=one(await admin`SELECT fact,iam.scope_inheritance_mode() AS inheritance FROM iam.resolve_scope_fact(${S('req')},${A.T},${leaf},'EnableTracking')`);
  ok(o.fact.fact==='ANCESTOR_GRANT_NOT_INHERITED'&&o.fact.inheritance==='OFF','ancestor ALLOW stays off');
});
for(const sc of [bus,leaf])for(const action of ['RunScenario','CreateImpactPreview','EnableTracking','RegisterRuleDefinition','ReviewAction'])
  await grant(sc,'req',action);
await sleep(3500);

await test('MC04-TR001-01',async(o,ok)=>{
  const fp=()=>fingerprint(leaf);
  const f=await fp();
  ok(/^[a-f0-9]{64}$/.test(f)&&f===await fingerprint(leaf,'Asia/Dhaka'),'stable across time and timezone');
  ok(f!==await fingerprint(bus),'exact scope');
  const foreign=await B.grant('nob','RunScenario');
  ok(foreign&&await fp()===f,'other tenant excluded');
  const id=await grant(bus,'op','SwitchContext');
  const added=await fp();
  await revoke(id);
  const revoked=await fp();
  const before=await admin`SELECT pol.tracking_authority_epoch(${A.T},${leaf}) e`;
  const deny=await grant(entity.entity_scope_id,'req','EnableTracking','DENY');
  const blocked=await fp();
  await negative(o,ok,'deny',()=>enable('req',A,config('LOT','REQUIRED',leaf),key('deny')),denied);
  o.deny_fact=one(await admin`SELECT fact FROM iam.resolve_scope_fact(${S('req')},${A.T},${leaf},'EnableTracking')`).fact;
  ok(o.deny_fact==='DENY_FACT','ancestor DENY wins');
  await revoke(deny);
  const lifted=await fp();
  const until=Date.now()+1600;
  await grant(bus,'op','ReviewAction','ALLOW',1400);
  const active=await fp();
  await sleep(Math.max(0,until-Date.now()));
  const expired=await fp();
  await admin`UPDATE iam.membership SET version=version+1,updated_at=clock_timestamp() WHERE id=${A.m.op}`;
  const changed=await fp();
  o.fingerprints={f,added,revoked,blocked,lifted,active,expired,changed};
  ok(new Set(Object.values(o.fingerprints)).size===8,'ancestor grant, revocation, DENY, expiry and membership revision all invalidate');
  ok(before[0].e===one(await admin`SELECT pol.tracking_authority_epoch(${A.T},${leaf}) e`).e,'leaf epoch did not move');
  ok(one(await admin`SELECT pol.tracking_scope_fingerprint(${B.T},${leaf}) f`).f===null,'no cross-tenant chain');
});

// Real native grants and a C/78 run exercise each leaf. Probe the exact policy dependency
// before attempting a positive result. 031 and 051 disagree about membership scope.
await test('MC04-TR001-04-parent',async(o,ok)=>{
  for(const [label,scope] of [['business',bus],['site',leaf]]){
    const q=config('LOT','REQUIRED',scope),r=await scenario(q);
    const facts=one(await admin`SELECT
      (SELECT fact FROM iam.resolve_scope_fact(${S('req')},${A.T},${scope},'RegisterRuleDefinition')) scoped,
      pol.authorized_at(${A.T},${P.req},${scope},'RegisterRuleDefinition',clock_timestamp()) policy_writer,
      (SELECT count(*)::int FROM pol.policy_version WHERE tenant_id=${A.T} AND scope_id=${scope}) policies`);
    o[label]={...facts,run:r.run_id};
    ok(facts.scoped==='SCOPED_ALLOW_FACT'&&!facts.policy_writer&&facts.policies===0,'031 writer cannot use 051 membership');
    await negative(o,ok,label+'_genesis',()=>grant(scope,'sign','pol.genesis.intent'),'23514:action_not_grantable: unknown');
    const [settings]=await admin`SELECT id,action_key FROM pol.approval_settings_version WHERE tenant_id=${A.T} LIMIT 1`;
    // 041 proves authority before any proposal lookup, even with the real settings reference.
    await negative(o,ok,label+'_registration',()=>as('req',tx=>tx`SELECT * FROM api.request_definition_registration(
        ${S('req')},${A.T},${scope},${settings.action_key},${settings.id},${future()},2)`),denied);
    await negative(o,ok,label+'_preview',()=>prev('req',A,request(q,r),key('wrong')),'23514:impact_preview_policy_not_current');
    await negative(o,ok,label+'_commit',()=>enable('req',A,q,key('wrong')),'23514:tracking_policy_not_current');
  }
});
H.OUT['MC04-TR001-04-positive']={status:'NOT_RUN',observed:{not_run_reentry:[
  'HELD: supply a qualified BUSINESS/SITE pol.policy_version via an approved 031/051 scoped publication path. Then test T317 current, historical, successor, future, policy bounds and conflict. No tenant-root substitution.'
]}};

await test('MC04-TR001-04',async(o,ok)=>{
  const start=await H.census();
  for(const scope of [bus,leaf,A.R]){
    const rows=await inside(scope,async tx=>{
      const res=[];
      for(const [dim,at] of [['LOT',past()],['LOT',new Date()],['SERIAL',future()],['EXPIRY',future()],['BATCH',future()],['LOT','infinity'],['LOT',null]])
        res.push(await read(tx,A.T,scope,dim,at));
      return res;
    });
    ok(rows.every(unknown),'no policy/version, root, unsupported or invalid event remains UNKNOWN');
    o[scope]=rows.map(r=>r.reason_key);
  }
  for(const [label,tenant,scope,action] of [['unminted',A.T,leaf,null],['other_tenant',B.T,leaf,'EnableTracking'],['other_scope',A.T,bus,'EnableTracking']]){
    o[label]=await refusal(()=>inside(leaf,tx=>read(tx,tenant,scope,'LOT',future()),action));
    ok(o[label]===denied,'authority context required: '+label);
  }
  o.changed=H.delta(start,await H.census());
  ok(empty(o.changed),'reader leaves no writes');
});
// Historical rows from the exact two 070 producers, never edited. Restore the current
// definitions before any assertion. No trigger, ACL, RLS or constraint is disabled.
const legacy=config('BATCH'),legacyKey=key('legacy'),unspent=config('EXPIRY');
let legacyId;
await test('MC04-TR001-02-legacy',async(o,ok)=>{
  const dir=new URL('../migrations/',import.meta.url);
  const original=readFileSync(new URL(readdirSync(dir).find(n=>n.endsWith('_b03_hw6_tr_c_preview_commit.sql')),dir),'utf8');
  const signatures=['api.create_impact_preview','api.enable_tracking'];
  const definition=async n=>one(await admin`SELECT pg_get_functiondef(${n+'(text,uuid,jsonb,text)'}::regprocedure) AS body`).body;
  const current=await Promise.all(signatures.map(definition));
  let old;
  try{
    for(const name of signatures){
      const start=original.indexOf('CREATE OR REPLACE FUNCTION '+name+'(');
      if(start<0)throw new Error('missing HW6 definition');
      await admin.unsafe(original.slice(start,original.indexOf('END $$;',start)+7));
    }
    old=await preview(unspent);
    await preview(legacy);
    legacyId=(await enable('req',A,legacy,legacyKey)).tracking_version_id;
  }finally{
    for(const ddl of current)await admin.unsafe(ddl);
  }
  ok(JSON.stringify(current)===JSON.stringify(await Promise.all(signatures.map(definition))),'both functions restored exactly');
  const [ev]=await admin`SELECT convert_from(a.object_bytes,'UTF8')::jsonb AS doc FROM sim.impact_preview p
    JOIN ops.evidence_artifact a ON a.id=p.preview_evidence_id WHERE p.id=${old.preview_id}`;
  ok(!('authority_scope_digest' in ev.doc),'genuine 070 preview');
  await negative(o,ok,'missing_digest',()=>enable('req',A,unspent,key('old')),stale);
  const oldReceipt=()=>admin`SELECT row_to_json(c)::text r FROM ops.command_receipt c WHERE idempotency_key=${legacyKey}`.then(one);
  const before=await oldReceipt();
  let replay;
  o.replay=await nw(async()=>{replay=await enable('req',A,legacy,legacyKey);});
  ok(replay?.tracking_version_id===legacyId&&only(o.replay.changed,['iam.scope_decision'])&&(await oldReceipt()).r===before.r,'authorized historical replay without receipt edits');
});

const lot=config('LOT'),lotKey=key('lot');
let lotId;
await test('MC04-TR001-02',async(o,ok)=>{
  const first=await preview(lot);
  const [p]=await admin`SELECT a.object_bytes,a.content_hash,g.content_hash AS provenance,t.simulation_run_id,
      p.run_id,p.policy_digest,p.target_payload_hash,p.authority_epoch,c.result_projection,c.contract_version
    FROM sim.impact_preview p JOIN ops.evidence_artifact a ON a.id=p.preview_evidence_id
    JOIN ops.artifact_provenance g ON g.artifact_id=a.id JOIN ops.artifact_typed_subject t ON t.provenance_id=g.id
    JOIN ops.command_receipt c ON c.id=g.producer_receipt_id WHERE p.id=${first.preview_id}`;
  const doc=JSON.parse(p.object_bytes.toString());
  o.pin={version:doc.fingerprint_version,digest:doc.authority_scope_digest,hash:sha(p.object_bytes)};
  ok(p.content_hash===o.pin.hash&&p.provenance===o.pin.hash&&p.result_projection.content_hash===o.pin.hash&&
    p.contract_version==='mc04.impact-preview.synthetic.r1','same actual bytes on the original receipt and provenance');
  ok(doc.scope_id===A.R&&doc.tenant_id===A.T&&p.run_id===p.simulation_run_id&&doc.run_id===p.run_id&&
    doc.target_payload_hash===p.target_payload_hash&&doc.policy_digest===PV.definition_hash&&doc.fingerprint_version===stamp&&
    String(doc.authority_epoch)===p.authority_epoch&&doc.authority_scope_digest===await fingerprint(A.R),'scope/run/target/policy/epoch/fingerprint');
  await admin`UPDATE iam.membership SET version=version+1,updated_at=clock_timestamp() WHERE id=${A.m.op}`;
  await negative(o,ok,'changed_membership',()=>enable('req',A,lot,lotKey),stale);
  // The membership clock transition itself moves no epoch or version.
  await admin`UPDATE iam.membership SET valid_to=clock_timestamp()+interval '3 seconds' WHERE id=${A.m.adopter}`;
  const beforeExpiry=await fingerprint(A.R);
  await preview(lot);
  ok(beforeExpiry===await fingerprint(A.R),'membership live during preview');
  await sleep(3100);
  ok(beforeExpiry!==await fingerprint(A.R),'membership-active bit changed');
  await negative(o,ok,'membership_expired',()=>enable('req',A,lot,lotKey),stale);
  const fresh=await preview(lot);
  const r=await enable('req',A,lot,lotKey);
  lotId=r.tracking_version_id;
  const [t]=await admin`SELECT * FROM pol.tracking_version WHERE id=${lotId}`;
  ok(t.preview_id===fresh.preview_id&&Number(t.version)===1,'fresh commit uses current preview once');
  await negative(o,ok,'reuse',()=>enable('req',A,{...lot,expected_version:1},key('again')),'23514:tracking_version_effective_from_not_later');
  await negative(o,ok,'client_digest',()=>enable('req',A,{...lot,authority_scope_digest:o.pin.digest},key('wire')),'23514:tracking_request_invalid');
  const redone=await inside(A.R,tx=>read(tx,A.T,A.R,'LOT',future(700000)));
  ok(unknown(redone),'even an effective root version gives no readiness');
});

await test('MC04-TR001-03',async(o,ok)=>{
  const replay=async()=>enable('req',A,lot,lotKey);
  await negative(o,ok,'no_grant',()=>enable('nob',A,lot,lotKey),denied);
  await negative(o,ok,'wrong_tenant',()=>enable('req',B,lot,lotKey),denied);
  await negative(o,ok,'unknown_target',()=>enable('nob',A,config('OTHER'),key('other')),denied);
  await grant(A.R,'op','EnableTracking');
  await negative(o,ok,'actor',()=>enable('op',A,lot,lotKey),'23505:idempotency_key_reused_by_another_actor');
  await negative(o,ok,'payload',()=>enable('req',A,{...lot,mode:'OPTIONAL'},lotKey),'23505:idempotency_key_reused_with_different_payload');
  ok((await replay()).tracking_version_id===lotId,'authorized exact replay after epoch change');
  // Start the replay behind the actual uncommitted revocation. Observe the
  // advisory lock wait before releasing the writer. A stale snapshot would leak the result.
  let waiting;
  await as('owner',async tx=>{
    const [actor]=await tx`SELECT pg_backend_pid() pid`;
    await tx`SELECT * FROM api.revoke_authority(${S('owner')},${A.T},${rootGrant},'synthetic revoke race',${key('race')})`;
    waiting=refusal(replay);
    for(let i=0;i<150;i++){
      const [r]=await admin`SELECT EXISTS(SELECT FROM pg_locks WHERE locktype='advisory' AND NOT granted
          AND ${actor.pid} = ANY(pg_blocking_pids(pid))) blocked`;
      if(r.blocked){o.waited=true;break;}
      await sleep(20);
    }
  });
  o.racing_replay=await waiting;
  ok(o.waited&&o.racing_replay===denied,'the waiting replay sees revocation after the barrier');
  await negative(o,ok,'revoked',replay,denied);
  await negative(o,ok,'legacy_revoked',()=>enable('req',A,legacy,legacyKey),denied);
  await grant(A.R,'req','EnableTracking');
  ok((await replay()).tracking_version_id===lotId,'new current authority restores replay only');
});

await test('MC04-TR001-05',async(o,ok)=>{
  for(const [dim,mode,base,version] of [['SERIAL_CONC','REQUIRED','UNTRACKED',0],['LOT','OPTIONAL','REQUIRED',1],['EXPIRY','UNTRACKED','UNTRACKED',0]]){
    const q={...config(dim,mode),effective_from:future(700000)};
    await preview(q,base);
    await negative(o,ok,dim,()=>enable('req',A,{...q,expected_version:version},key('hold')),
        dim==='SERIAL_CONC'?m=>HELD_KEY(m,'TRACKING_MANDATORY_SOURCE_ABSENT'):'23514:tracking_mandatory_cannot_disable');
  }
  for(const [kind,field] of [['ITEM','item_id'],['ITEM_CLASS','item_class_version_ref']]){
    await negative(o,ok,kind,()=>enable('req',A,{...lot,selector:{kind,[field]:uuid()}},key('sel')),m=>HELD_KEY(m,'TRACKING_SELECTOR_'+kind+'_PARENT_NOT_ADMITTED'));
  }
  const q=config('SERIAL','OPTIONAL');
  const run=await scenario(q);
  await negative(o,ok,'spoof',()=>prev('req',A,{...request(q,run),fingerprint_version:stamp},key('client')),'23514:impact_preview_request_invalid');
});

await test('MC04-TR001-06',async(o,ok)=>{
  const signatures=['pol.tracking_scope_fingerprint(uuid,uuid)','pol.read_tracking_requirement(uuid,uuid,text,timestamptz)'];
  o.acl=await admin`SELECT oid::regprocedure::text sig,prosecdef,proconfig,provolatile,
      has_function_privilege('c10_definer',oid,'EXECUTE') d,has_function_privilege('public',oid,'EXECUTE') pub,
      has_function_privilege('c10_app_writer',oid,'EXECUTE') w,has_function_privilege('c10_app_reader',oid,'EXECUTE') r
    FROM pg_proc WHERE oid=ANY(${signatures}::regprocedure[]) ORDER BY 1`;
  ok(o.acl.length===2&&o.acl.every(p=>p.d&&!p.pub&&!p.r&&!p.w&&!p.prosecdef&&p.provolatile==='v'&&
    p.proconfig.join('')==='search_path=pg_catalog'),'pinned private invokers');
  for(const [name,call] of [['reader',()=>read(w,A.T,leaf,'LOT',future())],['fingerprint',()=>w`SELECT pol.tracking_scope_fingerprint(${A.T},${leaf})`]]){
    o[name]=await refusal(call);ok(o[name].startsWith('42501:'),'no direct app access');
  }
  const q=config('SERIAL','OPTIONAL'),p=await preview(q),k=key('atomic');
  const force=async()=>as('req',async tx=>{
    await tx`SELECT * FROM api.enable_tracking(${S('req')},${A.T},${tx.json(q)},${k})`;
    throw new Error('rollback after C/8');
  });
  await negative(o,ok,'rollback',force,'rollback after C/8');
  const before=await H.census();
  o.race=await Promise.all([k,key('second')].map(id=>refusal(()=>enable('req',A,q,id))));
  o.delta=H.delta(before,await H.census());
  ok(o.race.includes('OK')&&o.race.includes('23514:expected_version_required'),'one winner');
  ok(only(o.delta,['pol.tracking_version','ops.command_receipt','ops.occurrence','iam.scope_decision','aud.audit_record'])&&
     Object.values(o.delta).every(n=>n===1),'only version and control rows, zero business writes');
  const [facts]=await admin`SELECT count(*)::int n,min(mode) mode FROM pol.tracking_version WHERE preview_id=${p.preview_id}`;
  ok(facts.n===1&&facts.mode==='OPTIONAL','one preview, one version');
  const [fk]=await admin`SELECT count(*) FILTER (WHERE NOT convalidated)||'/'||count(*) f FROM pg_constraint WHERE contype='f'`;
  o.fks=fk.f;ok(fk.f==='0/1758','FK pin');   // 1396 at 104; +1 at 105 (ops.artifact_typed_subject.opening_import_intent_id, SA-028); +1 at 107 (foundation.demo_environment_binding.marker_id, SA-036); +2 at 112 (mdm.attribute_version.synthetic_marker_id, iam.grantable_action_history.action_key, SA-045); +3 at 113 (fin.journal.synthetic_marker_id, fin.journal_line business and site of business, SA-045); +9 at 115 (K-133 business item profile, SA-047: mdm.business_item_profile tenant, business, item, three units, predecessor, command receipt, synthetic marker); +7 at 124 (fin.account_role_assignment); +2 at 131 (iam.workspace_owner: its tenant and its Owner's principal, H-21.36 (1)); +6 at 132 (B04-K158-DEFAULT-APPROVAL); +2 at 134 (B04-K156-EFFECT-SUBJECT); +1 at 136 (B04-E4-RECEIPT-NOTE); +1 at 141 (B04-K138-DIRECT-PURCHASE); +2 at 143 (B04-W2-INVOICE-POST); +5 at 144 (B04-W3-SUPPLIER-PAYMENT); +7 at 146 (B04-W2-RESOLVE-MATCH); +3 at 147 (B04-W3-BANK-ACCOUNT); +13 at 150 (B04-W4-CASH-SHIFT); +2 at 151 (B04-W4-CASH-PAYMENT); +1 at 152 (B04-W4-CASH-COMMANDS); +1 at 158 (B04-E5-STOCK-SHEET); +7 at 159 (B04-E5-ISSUE-WASTE); +1 at 160 (B04-E6-COUNT); +7 at 165 (B04-ENG-BUSINESS-OPTION); +2 at 166 (B04-E7-LOTS-FEFO); +16 at 167 (B04-W4-EXPENSE); +8 at 172 (B04-W4-EXPENSE-BACK); +9 at 175 (B05-SALES-SETTINGS); +19 at 176 (B05-5-PRICE-LIST); +21 at 177 (B05-3-COUNTER-SALE); +10 at 180 (B05-7-SALE-TAKEN-BACK); +1 at 181 (B05-CASH-REFUND); +15 at 184 (B05-8-PART-RETURNED, FE-132 among them); +1 at 185 (B05-CASH-BACK-FOR-PART); +1 at 187 (ops.artifact_typed_subject.sale_return_intent_id); +6 at 194 (B04-ENG-LOT-DATE); +3 at 195 (B04-ENG-SLIP-WITHDRAW); +14 at 196 (B05-1-RECIPE); +3 at 202 (B04-TENANT-LINKS); +8 at 210 (B04-W4-EXPENSE-ACCOUNT); +1 at 211 (B04-W4-BANK-RETURN); +25 at 213 (B05-2-ORDER); +19 at 214 (B05-2-YIELD); +33 at 215 (B05-2-TRANSFORM); +12 at 216 (B05-2-UNDO); +4 at 217 (B04-ENG-ACCOUNT-NAME); +22 at 209 (B04-ENG-TRANSFER); +1 at 252 (B04-K212-SUPPLIER-IN-CASH); +7 at 264 (B04-K213-REVERSE-SUPPLIER-PAYMENT); +3 at 268 (B04-ENG-SUPPLIER-RETURN); +5 at 269 (B04-ENG-SUPPLIER-CREDIT); +8 at 270 (B04-ENG-SUPPLIER-CREDIT-BACK)
  // Test loss of a real ancestor inside a rolled-back native 050 transition.
  await A.grant('owner','TransitionBusinessLifecycle');
  const fx=makeFixtures(admin,P.maker),proof=async label=>(await fx.seedEvidence(A.T,A.R,A.vf,
      {key:key(label),body:JSON.stringify({synthetic:label})})).artifact;
  const reviewId=await proof('pause'),reconId=await proof('reconcile');
  const rollback=new Error('undo synthetic pause');
  try{
    await as('owner',async tx=>{
      await tx`SELECT * FROM api.transition_business_lifecycle(${S('owner')},${A.T},${A.R},${business.business_id},
        'PAUSE',${live()},'synthetic ancestor pause',${reviewId},${[reconId]}::uuid[],1,${key('pause')})`;
      await tx`SET LOCAL ROLE c10_definer`;
      await tx`SELECT api._aud_context(${A.T})`;
      o.inactive=one(await tx`SELECT count(*)::int AS n,pol.tracking_scope_fingerprint(${A.T},${leaf}) AS digest
          FROM iam.scope_chain(${A.T},${leaf})`);
      ok(o.inactive.n===0&&o.inactive.digest===null,'inactive ancestor closes the chain');
      throw rollback;
    },admin);
  }catch(e){if(e!==rollback)throw e;}
  ok(/^[a-f0-9]{64}$/.test(await fingerprint(leaf)),'chain restored after rollback');
});
}catch(e){H.OUT.fatal={status:'FAIL',observed:{error:`${e.code}:${e.message}`,stack:String(e.stack).split('\n').slice(0,5)}};}
await finish(suite);
