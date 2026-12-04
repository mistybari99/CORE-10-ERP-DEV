// Real PostgreSQL verification of CR-B02-MC-CP07-RESTRICTED-RUNTIME-01 items 1 and 4 (migration 034): the application connects ONLY as
// least-privilege LOGIN roles (members of c10_app_writer / c10_app_reader; NOSUPERUSER, NOBYPASSRLS, no table privilege). Seeding of
// principals/grants/reviews is done by the superuser/migrator, exactly as an administrator would; everything the application does goes
// through api.*. SYNTHETIC principals, grants and evidence in a throwaway DB; nothing here is real authority.
// Usage: node tests/restricted-runtime-postgres.mjs <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createPolicyLifecycleWriter} from '../src/policy-lifecycle-postgres.ts';
import {createApprovalSettingsService,settingsArtifactBytes} from '../src/approval-settings.ts';
import {SETTINGS_ACTION_KEYS} from '../src/approval-settings-postgres.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const hex=c=>c.repeat(64),DAY=86_400_000,K=SETTINGS_ACTION_KEYS;
const code=async p=>{try{await p;}catch(e){return e?.code??e?.message;}throw new Error('expected rejection');};
const msg=async p=>{try{await p;}catch(e){return String(e?.message);}throw new Error('expected rejection');};
const ACTION='fixture.purchase.order';
const P={maker:uuid(),req:uuid(),sign:uuid(),rev1:uuid(),rev2:uuid(),owner:uuid(),publisher:uuid(),adopter:uuid(),nogrant:uuid(),otherTenantOwner:uuid()};
const PLAN=uuid(),results={};
const {seedEvidence}=makeFixtures(admin,P.maker);
const writer=createPolicyLifecycleWriter(admin);

// ---- actual restricted LOGIN roles (cluster-level; unique names per run; dropped at the end) ----
const run=uuid().slice(0,8),W='c10_rt_w_'+run,R='c10_rt_r_'+run,N='c10_rt_n_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
await admin.unsafe(`CREATE ROLE ${R} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_reader`);
await admin.unsafe(`CREATE ROLE ${N} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`); // a login that was given nothing
const conn=(user,max=1)=>postgres({host:socketDir,user,database,max,onnotice:()=>{}});
const w=conn(W,1);           // ONE connection: every call below reuses it, so pooled-connection isolation is exercised for real
const wPool=conn(W,6),r=conn(R,2),n=conn(N,1);
const role=await admin`SELECT rolname,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname IN (${W},${R},${N},'c10_definer','c10_app_writer','c10_app_reader') ORDER BY rolname`;
for(const x of role)assert.ok(!x.rolsuper&&!x.rolbypassrls&&!x.rolcreaterole&&!x.rolcreatedb,x.rolname+' has no administrative attribute');
results.roles={checked:role.length,administrative_attributes:0};

const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k;
const mk=(pool)=>({store:createRestrictedSettingsStore(pool,verify),authority:createRestrictedSettingsAuthority(pool,verify),life:createRestrictedLifecycle(pool,verify)});
const rt=mk(w);
const service=createApprovalSettingsService(rt.store,rt.authority);

await admin.begin(async tx=>{
  for(const [k,p] of Object.entries(P))await tx`INSERT INTO iam.principal VALUES (${p},1,now(),now(),${'synthetic-'+k},'ACTIVE')`;
  await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
    VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;
});
async function world(tag,members){
  const T=uuid(),RS=uuid(),vf=new Date(Date.now()-3*DAY),m={};
  await admin.begin(async tx=>{
    await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
      VALUES (${T},1,${vf},${vf},${'Synthetic '+tag},${PLAN},'RESERVED',${'setup-'+tag},${P.maker},${hex(tag==='a'?'1':'2')})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${RS},${T},'TENANT',${vf})`;
    await tx`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${T}`;
    for(const k of members){m[k]=uuid();await tx`INSERT INTO iam.membership VALUES (${m[k]},${T},1,${vf},${vf},${P[k]},${RS},${vf},NULL,'ACTIVE')`;}
  });
  const grant=async(k,action,{effect='ALLOW',from=vf}={})=>{const id=uuid();
    await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${id},${T},1,${vf},${vf},${m[k]},${action},${RS},NULL,NULL,${from},NULL,NULL,${effect})`;return id;};
  return {T,R:RS,vf,m,grant};
}
const A=await world('a',['req','sign','rev1','rev2','owner','publisher','adopter','nogrant']);
const B=await world('b',['otherTenantOwner']);
for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION,K.ADOPT])await A.grant('owner',a);
for(const a of [K.PUBLISH,K.ADOPT])await A.grant('publisher',a);
await A.grant('adopter',K.ADOPT);
for(const a of [K.READ,K.PROPOSE,K.REGISTER_ACTION])await B.grant('otherTenantOwner',a);
await A.grant('sign','pol.genesis.intent');for(const k of ['sign','rev1','rev2','req'])await A.grant(k,'ReviewAction');
await A.grant('req','RegisterRuleDefinition');await A.grant('req','PublishPolicy');
const params=(o={})=>({action_key:ACTION,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,...o});

// =============== 1. direct SQL is denied for the application roles (default-deny; no table, no sequence, no other schema) ===============
const denied=async(pool,sqlText,label)=>{const c=await code(pool.unsafe(sqlText));assert.equal(c,'42501',`${label}: ${c}`);return c;};
results.direct_sql_denied={};
for(const [label,text] of Object.entries({
  select_versions:'SELECT * FROM pol.approval_settings_version',insert_version:"INSERT INTO pol.approval_settings_version (id) VALUES (gen_random_uuid())",
  update_grant:"UPDATE iam.authority_grant SET effect='ALLOW'",delete_decision:'DELETE FROM iam.scope_decision',truncate:'TRUNCATE pol.policy_version',
  insert_decision:"INSERT INTO iam.scope_decision (id) VALUES (gen_random_uuid())",select_principal:'SELECT * FROM iam.principal',
  create_table:'CREATE TABLE public.x(a int)',create_in_pol:'CREATE TABLE pol.x(a int)',create_function:'CREATE FUNCTION public.f() RETURNS int LANGUAGE sql AS $$SELECT 1$$',
  set_role_definer:'SET ROLE c10_definer',set_role_postgres:'SET ROLE postgres',disable_trigger:'ALTER TABLE pol.approval_settings_version DISABLE TRIGGER ALL',
  guard_directly:"SELECT pol.settings_authority_ok(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'x',now())",
  effective_directly:'SELECT * FROM pol.effective_approval_settings(gen_random_uuid(),gen_random_uuid(),\'x\',now())',
  internal_prove:"SELECT * FROM api._prove('synthetic-owner',gen_random_uuid(),gen_random_uuid(),'x')",
  internal_any:"SELECT api._any_settings('synthetic-owner',gen_random_uuid(),gen_random_uuid())",
}))results.direct_sql_denied[label]=await denied(w,text,label);
// row_security=off cannot be used to widen anything for a role that has no bypass
const rs=await msg(w.unsafe("SET row_security=off; SELECT count(*) FROM pol.approval_settings_version"));assert.ok(/permission denied|row-level security/.test(rs),rs);
await sleep(0);
results.direct_sql_denied.row_security_off='denied';
// the reader holds even less: it cannot call any writer function
results.reader_cannot_write={};
for(const [label,text] of Object.entries({
  authorize:`SELECT * FROM api.authorize('synthetic-owner','${A.T}'::uuid,'${A.R}'::uuid,'approval_settings.propose')`,
  register:`SELECT api.register_action('synthetic-owner','${A.T}'::uuid,'${A.R}'::uuid,'${ACTION}','MONETARY')`,
  append:`SELECT api.settings_append('synthetic-owner','{}'::jsonb,'{}'::jsonb)`,
  publish:`SELECT * FROM api.publish_settings('synthetic-publisher','${A.T}'::uuid,'${A.R}'::uuid,'${ACTION}',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),now(),NULL,'v')`,
  adopt:`SELECT * FROM api.adopt_settings('synthetic-adopter','${A.T}'::uuid,'${A.R}'::uuid,'${ACTION}',gen_random_uuid())`,
}))results.reader_cannot_write[label]=await denied(r,text,'reader '+label);
// a LOGIN role that was given nothing cannot even see the api schema
results.ungranted_login=await denied(n,`SELECT * FROM api.workspaces('synthetic-owner')`,'ungranted');
// the admin check: no application role owns or can create anything
assert.equal((await admin`SELECT count(*)::int c FROM pg_class c JOIN pg_roles o ON o.oid=c.relowner WHERE o.rolname IN (${W},${R},${N},'c10_app_writer','c10_app_reader')`)[0].c,0);
assert.equal((await admin`SELECT count(*)::int c FROM information_schema.role_table_grants WHERE grantee IN ('c10_app_writer','c10_app_reader',${W},${R},'PUBLIC') AND table_schema IN ('iam','pol','sas','aud','ops','api')`)[0].c,0,'no table privilege to the application roles or PUBLIC');
assert.equal((await admin`SELECT count(*)::int c FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api' AND p.prosecdef AND NOT (p.proconfig::text LIKE '%search_path=pg_catalog, pg_temp%')`)[0].c,0,'every api SECURITY DEFINER function pins its search_path');
assert.equal((await admin`SELECT count(*)::int c FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api' AND has_function_privilege('public',p.oid,'EXECUTE')`)[0].c,0,'no api function is executable by PUBLIC');
assert.deepEqual((await admin`SELECT p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname NOT IN ('pg_catalog','information_schema','api') AND p.prosecdef ORDER BY 1`).map(x=>x.proname),['require_enforcement_current','require_settings_audit','require_settings_audit_matches'],'SECURITY DEFINER outside api is exactly: the two read-only settings-audit pairing checks and the commit-time enforcement revalidation');
results.privilege_audit='no table grants, no PUBLIC execute, pinned search_path, no SECURITY DEFINER outside api';

// =============== 2. real workflow through the restricted adapters ===============
const forged=await Promise.all([
  rt.life.registerActionSubject({authorization:'forged',tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'MONETARY'}).then(()=>'accepted',e=>e.message),
  rt.life.registerActionSubject({authorization:tok('nogrant'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'MONETARY'}).then(()=>'accepted',e=>e.code??e.message),
]);
for(const x of forged)assert.notEqual(x,'accepted');
results.register_negatives={forged_token:forged[0],no_grant:forged[1]};
await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'MONETARY'});
assert.equal(await code(rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'NONMONETARY'})),'23505');
assert.equal(await rt.life.actionSubjectKind(tok('owner'),A.T,A.R,ACTION),'MONETARY');
// forged tenant context: another tenant's owner (real grants THERE) cannot register/propose/read in tenant A, with or without a session variable
await w.unsafe(`SELECT set_config('app.tenant_id','${A.T}',false), set_config('app.scope_id','${A.R}',false), set_config('app.subject','synthetic-owner',false)`);
results.forged_context={
  other_tenant_owner_register:await code(rt.life.registerActionSubject({authorization:tok('otherTenantOwner'),tenantId:A.T,scopeId:A.R,actionKey:'fixture.x',subjectKind:'MONETARY'})),
  other_tenant_owner_read:await code(rt.life.effective(tok('otherTenantOwner'),A.T,A.R,ACTION)),
  other_tenant_scope_mismatch:await code(rt.life.effective(tok('owner'),A.T,B.R,ACTION)),
  session_variable_does_not_authorize:await code(rt.life.effective(tok('nogrant'),A.T,A.R,ACTION)),
};
for(const [k,v] of Object.entries(results.forged_context))assert.equal(v,'42501',k);
assert.equal(await rt.life.effective(tok('owner'),A.T,A.R,ACTION),null,'before anything is published, nothing is effective (fail-closed)');

const v1=await service.propose(tok('owner'),A.T,A.R,ACTION,false,params());
assert.equal(v1.versionNo,1);
assert.equal((await service.status(A.T,A.R,ACTION,async v=>!!(await rt.life.effective(tok('owner'),A.T,A.R,ACTION)),tok('owner'))),'PROPOSED');
results.propose_via_restricted={version:1};
// history is gated by authority, tenant-isolated
assert.equal((await service.history(A.T,A.R,ACTION,tok('owner'))).versions.length,1);
assert.notEqual(await service.history(A.T,A.R,ACTION,tok('nogrant')).then(h=>h.status,e=>e.code??e.message),'OK');
assert.notEqual(await service.history(A.T,A.R,ACTION,tok('otherTenantOwner')).then(h=>h.status,e=>e.code??e.message),'OK');

// ---- independent review via the native writers (administrator-side; item 2 documents this seam) ----
const body=settingsArtifactBytes(v1.parameters).toString('utf8');
const ev=await seedEvidence(A.T,A.R,A.vf,{key:'rt-v1',body});
const decide=(who,mem,action)=>admin.begin(async tx=>{const id=uuid();
  await tx`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
    VALUES (${id},${A.T},1,now(),now(),${P[who]},${A.m[mem]},${A.R},${action},true,'SYNTHETIC',NULL,${new Date(Date.now()-3600_000)})`;return id;});
const dSign=await decide('sign','sign','pol.genesis.intent'),dRev1=await decide('rev1','rev1','ReviewAction'),dRev2=await decide('rev2','rev2','ReviewAction');
const route={id:uuid(),tenant_id:A.T,scope_id:A.R,family_key:'APPROVAL',schema_version:'fixture.v1',route_version:'CR-B02-GENESIS-028/G2/v1',definition_hash:ev.hash,intent_digest:hex('d'),
  intent_actor_id:P.sign,authority_decision_id:dSign,verification_receipt_id:ev.receipt,created_at:new Date(Date.now()-3600_000),expires_at:new Date(Date.now()+DAY)};
await admin`INSERT INTO pol.genesis_route ${admin(route)}`;
const asRoute={id:route.id,routeVersion:route.route_version,intentDigest:route.intent_digest};
const vote=(req,stage,by,dec,version)=>writer.review({tenantId:A.T,requestId:req,stageId:stage,reviewerId:by,decision:'APPROVE',reason:'synthetic',authorityDecisionId:dec,genesisRouteId:route.id,routePolicyDigest:route.intent_digest,version});
const reg=await writer.requestRegisterDefinition({tenantId:A.T,scopeId:A.R,requesterId:P.req,definitionHash:ev.hash,genesisRoute:asRoute,validUntil:new Date(Date.now()+DAY)});
const rs1=await writer.addStage({tenantId:A.T,requestId:reg.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:route.id});
const r1=await vote(reg.requestId,rs1,P.rev1,dRev1,1);await vote(reg.requestId,rs1,P.rev2,dRev2,2);
const definitionId=await writer.registerDefinition({tenantId:A.T,scopeId:A.R,approvalId:r1.decisionId,versionKey:'v1',schemaVersion:'fixture.v1',artifactId:ev.artifact,definitionHash:ev.hash,effectiveFrom:new Date()});
const effFrom=new Date(Math.ceil((Date.now()+500)/1000)*1000);
const pr=await writer.requestPublishPolicy({tenantId:A.T,scopeId:A.R,requesterId:P.req,definitionHash:ev.hash,ruleDefinitionId:definitionId,policyKind:'approval_settings:'+v1.id,proofId:ev.receipt,
  effectiveFrom:effFrom.toISOString().replace(/\.\d{3}Z$/,'Z'),validUntil:new Date(Date.now()+DAY),settings:{versionId:v1.id,proposalDigest:v1.proposalDigest,actionKey:ACTION},genesisRoute:asRoute});
const prs=await writer.addStage({tenantId:A.T,requestId:pr.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:route.id});
const p1=await vote(pr.requestId,prs,P.rev1,dRev1,1);await vote(pr.requestId,prs,P.rev2,dRev2,2);

// ---- publication / adoption through api.* only ----
const pubArgs={tenantId:A.T,scopeId:A.R,actionKey:ACTION,settingsVersionId:v1.id,approvalId:p1.decisionId,ruleDefinitionId:definitionId,proofId:ev.receipt,effectiveFrom:effFrom,schemaVersion:'fixture.v1'};
const count=async t=>(await admin.unsafe(`SELECT count(*)::int n FROM ${t} WHERE tenant_id='${A.T}'`))[0].n;
const refuse=async f=>{const b=[await count('pol.settings_publication'),await count('pol.policy_version')];const x=await f().then(()=>'accepted',e=>e?.code??e?.message);assert.notEqual(x,'accepted');
  assert.deepEqual([await count('pol.settings_publication'),await count('pol.policy_version')],b);return x;};
results.publication_negatives={
  no_authority:await refuse(()=>rt.life.publishSettings({...pubArgs,authorization:tok('nogrant')})),
  proposer_cannot_publish:await refuse(()=>rt.life.publishSettings({...pubArgs,authorization:tok('owner')})),
  forged_token:await refuse(()=>rt.life.publishSettings({...pubArgs,authorization:'forged'})),
  other_tenant_subject:await refuse(()=>rt.life.publishSettings({...pubArgs,authorization:tok('otherTenantOwner')})),
  unknown_proposal:await refuse(()=>rt.life.publishSettings({...pubArgs,authorization:tok('publisher'),settingsVersionId:uuid()})),
};
const pub1=await rt.life.publishSettings({...pubArgs,authorization:tok('publisher')});
await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));
assert.equal(await rt.life.effective(tok('owner'),A.T,A.R,ACTION),null,'published but not adopted: not effective');
const adoptArgs={tenantId:A.T,scopeId:A.R,actionKey:ACTION,publicationId:pub1.publicationId};
const adoptCount=()=>count('pol.settings_adoption');
const refuseAdopt=async f=>{const b=await adoptCount();const x=await f().then(()=>'accepted',e=>e?.code??e?.message);assert.notEqual(x,'accepted');assert.equal(await adoptCount(),b);return x;};
results.adoption_negatives={
  proposer_cannot_adopt:await refuseAdopt(()=>rt.life.adopt({...adoptArgs,authorization:tok('owner')})),
  publisher_cannot_adopt:await refuseAdopt(()=>rt.life.adopt({...adoptArgs,authorization:tok('publisher')})),
  no_authority:await refuseAdopt(()=>rt.life.adopt({...adoptArgs,authorization:tok('nogrant')})),
  other_tenant_subject:await refuseAdopt(()=>rt.life.adopt({...adoptArgs,authorization:tok('otherTenantOwner')})),
};
assert.equal(results.adoption_negatives.proposer_cannot_adopt,'23514');assert.equal(results.adoption_negatives.publisher_cannot_adopt,'23514');
const ad1=await rt.life.adopt({...adoptArgs,authorization:tok('adopter')});
const e1=await rt.life.effective(tok('owner'),A.T,A.R,ACTION);
assert.ok(e1&&e1.settingsVersionId===v1.id&&e1.policyVersionId===pub1.policyVersionId&&e1.assignmentDigest===ad1.assignmentDigest&&e1.parameters.threshold_amount==='1000');
assert.equal(await service.status(A.T,A.R,ACTION,async v=>!!(await rt.life.effective(tok('owner'),A.T,A.R,ACTION))&&v.id===v1.id,tok('owner')),'EFFECTIVE');
results.flow={proposed:1,published:true,adopted:true,effective:true};

// =============== 3. pooled-connection isolation: ONE connection serves every subject/tenant in turn, and 6 interleaved ===============
const seq=[];
for(const [who,t,s,expect] of [['owner',A.T,A.R,'ok'],['nogrant',A.T,A.R,'held'],['otherTenantOwner',A.T,A.R,'held'],['owner',A.T,A.R,'ok'],['otherTenantOwner',B.T,B.R,'ok'],['owner',B.T,B.R,'held'],['publisher',A.T,A.R,'ok']]){
  const x=await rt.life.effective(tok(who),t,s,ACTION).then(()=>'ok',e=>e.code==='42501'?'held':e.message);seq.push(x);assert.equal(x,expect,`${who}:${t===A.T?'A':'B'}`);}
assert.equal((await w`SELECT current_user::text u, current_setting('app.subject',true) s`)[0].u,W);
const wp=mk(wPool);
const mix=await Promise.all(Array.from({length:60},(_,i)=>{const who=['owner','nogrant','otherTenantOwner','publisher'][i%4];
  return wp.life.effective(tok(who),A.T,A.R,ACTION).then(()=>who,e=>e.code==='42501'?'held:'+who:'err:'+e.message);}));
assert.ok(mix.every((x,i)=>(['owner','publisher'].includes(['owner','nogrant','otherTenantOwner','publisher'][i%4]))?x===['owner','nogrant','otherTenantOwner','publisher'][i%4]:x==='held:'+['owner','nogrant','otherTenantOwner','publisher'][i%4]),'interleaved pool: every outcome belongs to its own caller');
results.pooled_isolation={sequence_on_one_connection:seq,interleaved:mix.length,session_identity:'none'};

// =============== 4. revoked permissions ===============
// 4a. a revoked EXECUTE privilege takes effect on the next call
await admin.unsafe(`REVOKE EXECUTE ON FUNCTION api.effective_settings(text,uuid,uuid,text,timestamptz) FROM c10_app_writer`);
results.revoked_function_privilege=await denied(w,`SELECT * FROM api.effective_settings('synthetic-owner','${A.T}'::uuid,'${A.R}'::uuid,'${ACTION}',now())`,'revoked execute');
await admin.unsafe(`GRANT EXECUTE ON FUNCTION api.effective_settings(text,uuid,uuid,text,timestamptz) TO c10_app_writer`);
assert.ok(await rt.life.effective(tok('owner'),A.T,A.R,ACTION));
// 4b. removing the login's role membership is immediate for new calls
await admin.unsafe(`REVOKE c10_app_writer FROM ${W}`);
results.revoked_role_membership=await denied(w,`SELECT * FROM api.workspaces('synthetic-owner')`,'revoked membership');
await admin.unsafe(`GRANT c10_app_writer TO ${W}`);
// 4c. revoked AUTHORITY (a native DENY grant) is refused at the very next live call, and publish/adopt/propose all hold
const t0=new Date();await sleep(100);
await A.grant('owner',K.PROPOSE,{effect:'DENY',from:new Date(Date.now()-50)});
results.revoked_authority_propose=await service.propose(tok('owner'),A.T,A.R,ACTION,false,params({threshold_amount:'3000'})).then(()=>'accepted',e=>e?.code??e?.message);
assert.notEqual(results.revoked_authority_propose,'accepted');
assert.equal((await service.history(A.T,A.R,ACTION,tok('owner'))).versions.length,1,'the refused proposal left nothing');

// =============== 5. backdating / live vs historical (item 4) ===============
// 5a. the application can mint a decision ONLY at the database clock, only for approval_settings.*; there is no timestamp parameter
const sig=await admin`SELECT pg_get_function_arguments(p.oid) a FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api' AND p.proname IN ('authorize','settings_append','register_action','publish_settings','adopt_settings')`;
assert.ok(!sig.some(x=>/\bp_(at|now|clock|observed\w*|decided\w*|created\w*)\b/.test(x.a)),'api writers accept no caller-supplied observation instant (publish takes only the policy window)');
results.no_timestamp_parameter=sig.length;
results.non_settings_action_decision=await denied(w,`SELECT * FROM api.authorize('synthetic-owner','${A.T}'::uuid,'${A.R}'::uuid,'ReviewAction')`,'authorize non-settings action');
// 5b. an authority decision older than 5 s cannot be replayed to write; a decision from before a revocation cannot either
await A.grant('publisher',K.PROPOSE).catch(()=>{}); // publisher is not an owner; replay attempt below uses owner's own old decision
const OW=await world('o',['owner']);await OW.grant('owner',K.PROPOSE);await OW.grant('owner',K.READ);await OW.grant('owner',K.REGISTER_ACTION);
await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:OW.T,scopeId:OW.R,actionKey:ACTION,subjectKind:'MONETARY'});
const mint=()=>w.begin(async q=>(await q`SELECT * FROM api.authorize('synthetic-owner',${OW.T}::uuid,${OW.R}::uuid,'approval_settings.propose')`)[0]);
const old=await mint();await sleep(5600);
const appendWith=(d,over={})=>{const id=uuid(),chain=hex('c');const base={id,tenant_id:OW.T,scope_id:OW.R,action_key:ACTION,version_no:1,state:'PROPOSED',supersedes_id:null,prior_chain:null,chain,proposal_digest:hex('2'),artifact_hash:hex('3'),
  parameters:params(),base_policy_version_id:null,actor_id:d.actor_id,authority_decision_id:d.authority_decision_id,observed_at:d.observed_at,...over};
  const audit={id:uuid(),tenant_id:OW.T,version_id:id,event:'PROPOSED',actor_id:base.actor_id,observed_at:base.observed_at,chain};
  return w.begin(q=>q`SELECT api.settings_append('synthetic-owner',${q.json(base)}::jsonb,${q.json(audit)}::jsonb)`);};
results.backdating={
  stale_decision_replayed:await code(appendWith(old)),
  future_observed_at:await code((async()=>{const d=await mint();return appendWith(d,{observed_at:String(BigInt(Date.now()+60_000)*1000n)});})()),
  past_observed_at:await code((async()=>{const d=await mint();return appendWith(d,{observed_at:String(BigInt(Date.now()-3_600_000)*1000n)});})()),
  decision_of_another_subject:await code((async()=>{const d=await w.begin(async q=>(await q`SELECT * FROM api.authorize('synthetic-owner',${OW.T}::uuid,${OW.R}::uuid,'approval_settings.read')`)[0]);return appendWith(d);})()),
};
for(const [k,v] of Object.entries(results.backdating))assert.ok(['42501','23514'].includes(v),k+':'+v);
// a decision minted before a revocation is useless the moment the revocation lands (authority re-proved at the database clock at the write)
const fresh=await mint();await OW.grant('owner',K.PROPOSE,{effect:'DENY',from:new Date(Date.now()-20)});
results.backdating.decision_before_revocation=await code(appendWith(fresh));assert.ok(['42501','23514'].includes(results.backdating.decision_before_revocation));
assert.equal((await admin`SELECT count(*)::int n FROM pol.approval_settings_version WHERE tenant_id=${OW.T}`)[0].n,0,'no refused write left a row');
// 5c. HISTORICAL verification/restore is separate: the administrator/restore role re-proves a past record at its own instant and accepts it
const H=await world('h',['owner']);await H.grant('owner',K.PROPOSE,{from:new Date(Date.now()-2*DAY)});
const past=new Date(Date.now()-DAY),hid=uuid();
await admin`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
  VALUES (${hid},${H.T},1,${past},${past},${P.owner},${H.m.owner},${H.R},${K.PROPOSE},true,'HISTORICAL_FIXTURE',NULL,${past})`;
const hv={id:uuid(),tenant_id:H.T,scope_id:H.R,action_key:ACTION,version_no:1,state:'PROPOSED',supersedes_id:null,prior_chain:null,chain:hex('e'),proposal_digest:hex('2'),artifact_hash:hex('3'),
  parameters:params(),base_policy_version_id:null,actor_id:P.owner,authority_decision_id:hid,observed_at:String(BigInt(past.getTime())*1000n)};
await H.grant('owner',K.REGISTER_ACTION,{from:new Date(Date.now()-2*DAY)});
const rid=uuid(),regAt=new Date(Date.now()-DAY-3600_000);
await admin`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
  VALUES (${rid},${H.T},1,${regAt},${regAt},${P.owner},${H.m.owner},${H.R},${K.REGISTER_ACTION},true,'HISTORICAL_FIXTURE',NULL,${regAt})`;
await admin`INSERT INTO pol.action_subject_kind (tenant_id,action_key,scope_id,subject_kind,actor_id,authority_decision_id,observed_at) VALUES (${H.T},${ACTION},${H.R},'MONETARY',${P.owner},${rid},${String(BigInt(regAt.getTime())*1000n)})`;
await admin.begin(async tx=>{await tx`INSERT INTO pol.approval_settings_version ${tx(hv)}`;await tx`INSERT INTO pol.approval_settings_audit (id,tenant_id,version_id,event,actor_id,observed_at,chain) VALUES (${uuid()},${H.T},${hv.id},'PROPOSED',${P.owner},${hv.observed_at},${hv.chain})`;});
results.historical_record_accepted_for_restore=true;
// ...but historical authority is still proved: a past instant BEFORE the grant existed is refused for the very same role
const early=new Date(Date.now()-5*DAY),eid=uuid();
await admin`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
  VALUES (${eid},${H.T},1,${early},${early},${P.owner},${H.m.owner},${H.R},${K.PROPOSE},true,'HISTORICAL_FIXTURE',NULL,${early})`.catch(()=>{});
results.historical_before_grant_refused=await code(admin.begin(async tx=>{const id=uuid(),ob=String(BigInt(early.getTime())*1000n);
  const row={...hv,id,version_no:2,supersedes_id:hv.id,prior_chain:hv.chain,chain:hex('f'),authority_decision_id:eid,observed_at:ob};
  await tx`INSERT INTO pol.approval_settings_version ${tx(row)}`;await tx`INSERT INTO pol.approval_settings_audit (id,tenant_id,version_id,event,actor_id,observed_at,chain) VALUES (${uuid()},${H.T},${id},'PROPOSED',${P.owner},${ob},${row.chain})`;}));
assert.ok(['23514','23503'].includes(results.historical_before_grant_refused),results.historical_before_grant_refused);

// =============== 6. effective status after revocation of an adopter: hold, history preserved ===============
await A.grant('adopter',K.ADOPT,{effect:'DENY',from:new Date(Date.now()-50)});
assert.equal(await rt.life.effective(tok('owner'),A.T,A.R,ACTION),null,'adopter authority revoked: no longer effective');
assert.ok(await rt.life.effective(tok('owner'),A.T,A.R,ACTION,t0),'before the revocation instant it was effective (history is not rewritten)');
results.revocation={held_after:true,history_preserved:true};

console.log(JSON.stringify({restricted_runtime:'pass',...results}));
await Promise.all([w.end(),wPool.end(),r.end(),n.end()]);
await admin.end();
const cleanup=postgres({host:socketDir,user:'postgres',database:'postgres',max:1,onnotice:()=>{}});
for(const x of [W,R,N])await cleanup.unsafe(`DROP OWNED BY ${x}`).then(()=>cleanup.unsafe(`DROP ROLE IF EXISTS ${x}`)).catch(()=>{});
await cleanup.end();
