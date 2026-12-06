// CR-B02-LEAD-01-EXIT-BATCH-01 (migration 038) on real PostgreSQL through an ACTUAL restricted runtime role:
//   * activation lanes (IMG_BRIDGE, PAID_INFRA, PROVIDER, COMMERCIAL_BILLING, ...) cannot be created in any state (held defaults);
//   * site lifecycle: CreateSite (site + same-tenant SITE scope atomically, bound to the business scope and association period),
//     PauseSite, ResumeSite with authority, scope, evidence, live-time, idempotency (same actor, any session time zone, NFC text,
//     concurrent callers), version and state-machine negatives, and append-only history that cannot be backdated;
//   * GrantSupport (consented tenant-administrator branch): least privilege, bounded expiry, access ends with the tenant, the scope or
//     the granter's authority, every attempt by a support principal audited, uniform refusal (no audit, no disclosure) for others;
//   * no implicit IMG inheritance: a new tenant sees no scope, authority, site, support access or data of a synthetic IMG tenant that
//     really has a site and a support grant;
//   * every write is bound to a recorded decision of the same actor, action and tenant root.
// Since migration 042 GrantSupport needs a configured support lifecycle mode (D1, no default): each tenant that grants support first gets an
// approval-settings route policy and a REVERSIBLE configuration through the real reviewed pipeline (tests/b02-synthetic-harness.mjs).
// SYNTHETIC principals, tenants and evidence in a throwaway database. Usage: node tests/b02-exit-postgres.mjs <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {DAY,seedPlan,world} from './lib-settings-flow.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {ROUTE_ROLES,supportHarness} from './b02-synthetic-harness.mjs';

const [socketDir,database]=process.argv.slice(2);
const admin=postgres({host:socketDir,user:'postgres',database,max:2,onnotice:()=>{}});
const P={maker:uuid(),owner:uuid(),staff:uuid(),admin2:uuid(),support:uuid(),support2:uuid(),imgOwner:uuid(),newOwner:uuid(),outsider:uuid(),
  req:uuid(),sign:uuid(),rev1:uuid(),rev2:uuid(),publisher:uuid(),adopter:uuid()};
const ROUTE=['req','sign','rev1','rev2','publisher','adopter'];
const PLAN=uuid(),results={};
const {seedEvidence}=makeFixtures(admin,P.maker);
const run=uuid().slice(0,8),W='c10_ex_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const conn=(o={})=>postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{},...o});
const w=conn(),w2=conn({max:2}),wDhaka=conn({connection:{TimeZone:'Asia/Dhaka'}}),wSettings=conn({max:2});
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null,tok=k=>'sub:synthetic-'+k;
const rt={store:createRestrictedSettingsStore(wSettings,verify),authority:createRestrictedSettingsAuthority(wSettings,verify),life:createRestrictedLifecycle(wSettings,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
// D1 (042): a route policy at the tenant root, then REVERSIBLE configured through request -> independent review -> apply (the 038 behaviour).
const reversible=async(Wd,owner='owner')=>{const H=supportHarness({admin,rt,service,seedEvidence,tok,P,A:Wd,who:{...ROUTE_ROLES,owner}});
  await H.routePolicy();return (await H.configure('REVERSIBLE')).mode;};
const S=k=>'synthetic-'+k;
const err=async p=>{try{await p;return 'OK';}catch(e){return e.code??String(e.message);}};
const errMsg=async p=>{try{await p;return 'OK';}catch(e){return `${e.code}:${e.message}`;}};
const live=()=>new Date(Date.now()-50);                           // the database clock within the 5 s live tolerance (same host)
const dbNow=async()=>(await admin`SELECT clock_timestamp() AS t`)[0].t;
let writes=0,replays=0;                                           // successful writer calls; each records exactly one decision
const tally=rows=>{rows[0].replayed?replays++:writes++;return rows;};
const expectCodes=(got,want,what)=>{assert.deepEqual(got,want,what);return got;};

await seedPlan(admin,P,PLAN);
const A=await world(admin,P,PLAN,'a',['owner','staff','admin2','support','support2',...ROUTE]);  // the tenant under test
const IMG=await world(admin,P,PLAN,'img',['imgOwner',...ROUTE]);                                // a synthetic "IMG" tenant
const N=await world(admin,P,PLAN,'new',['newOwner']);                                   // a new tenant (administrator fixture)

// Legal entity, business and BUSINESS scope through the same fixture shape as tests/business_scope.sql (synthetic, all guards on).
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),'synthetic',
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
    parameters:{profile_key:'synthetic',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
async function business(Wd,tag,{closedAt=null}={}){
  const E=uuid(),ES=uuid(),B=uuid(),BE=uuid(),BS=uuid(),since=new Date(Wd.vf.getTime());
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${E},${Wd.T},1,now(),now(),'Synthetic legal name',NULL,'BDT','ACTIVE',${'legal-'+tag},'BD',${since})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${ES},${Wd.T},'ENTITY',${E},${since})`;
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${B},${Wd.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-'+tag})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (${BE},${Wd.T},1,now(),now(),${B},${E},${since},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${BS},${Wd.T},'BUSINESS',${E},${B},${since},${closedAt})`;
  });
  return {E,ES,B,BS};
}
const BA=await business(A,'a'),BI=await business(IMG,'img'),BC=await business(A,'closed',{closedAt:new Date(Date.now()-3600_000)});
for(const a of ['CreateSite','PauseSite','ResumeSite','GrantSupport'])await A.grant('owner',a);
for(const a of ['CreateSite','PauseSite'])await A.grant('admin2',a);
const admin2Support=await A.grant('admin2','GrantSupport');
for(const a of ['CreateSite','PauseSite','GrantSupport'])await IMG.grant('imgOwner',a);
for(const a of ['CreateSite','PauseSite','GrantSupport'])await N.grant('newOwner',a);
const evA=await seedEvidence(A.T,A.R,new Date(Date.now()-3600_000),{key:'site-plan'});
const evA2=await seedEvidence(A.T,A.R,new Date(Date.now()-3600_000),{key:'site-review',body:'{"review":true}'});
const evA3=await seedEvidence(A.T,A.R,new Date(Date.now()-3600_000),{key:'site-recon',body:'{"recon":true}'});
const evI=await seedEvidence(IMG.T,IMG.R,new Date(Date.now()-3600_000),{key:'img-consent'});
results.support_lifecycle={A:await reversible(A),IMG:await reversible(IMG,'imgOwner')};

// The synthetic IMG tenant really has a site and a support grant for the same support principal (so the inheritance proof can fail).
const [imgSite]=tally(await w`SELECT * FROM api.create_site(${S('imgOwner')},${IMG.T},${IMG.R},${BI.B},'IMG shop','SHOP',${live()},'IMG-1','k-img-site')`);
tally(await w`SELECT * FROM api.grant_support(${S('imgOwner')},${IMG.T},${IMG.R},${P.support},${IMG.R},${new Date(Date.now()+3600_000)},${evI.artifact},'k-img-support')`);

// ---- 1. Held activation lanes: no lane row can be created in any state (includes IMG_BRIDGE, PAID_INFRA, PROVIDER) ----
const lanes={};
for(const lane of ['OWNED_OPERATION','INDEPENDENT_ONBOARDING','COMMERCIAL_BILLING','PUBLIC_CHANNEL','PROVIDER','PAID_INFRA','IMG_BRIDGE'])
  for(const state of ['DISABLED','DRY_CERTIFIED','AUTHORIZED','ACTIVE','SUSPENDED']){
    const c=await err(admin`INSERT INTO sas.activation_policy_version(id,policy_key,revision,lane_key,state,effective_from,review_id,release_manifest_hash)
      VALUES(${uuid()},${'fixture.'+lane},1,${lane},${state},now(),${uuid()},${'a'.repeat(64)})`);
    assert.equal(c,'55000',`${lane}/${state}`);lanes[lane]=c;
  }
assert.equal((await admin`SELECT count(*)::int AS c FROM sas.activation_policy_version`)[0].c,0);
results.activation_lanes_held=lanes;

// ---- 2. Site lifecycle ----
const create=(who,o={},c=w)=>c`SELECT * FROM api.create_site(${S(who)},${o.T??A.T},${o.R??A.R},${o.b??BA.B},${o.name??'Synthetic site'},${o.kind??'SHOP'},${o.from??live()},${o.code??'S-1'},${o.key??'k-create-1'})`;
const createNeg={
  no_grant:await err(create('staff')),
  not_member:await err(create('outsider')),
  non_root_scope:await err(create('owner',{R:BA.BS})),
  cross_tenant_business:await err(create('owner',{b:BI.B,key:'k-cross'})),
  closed_business:await err(create('owner',{b:BC.B,key:'k-closed',code:'S-X'})),
  future_time:await err(create('owner',{from:new Date(Date.now()+DAY),key:'k-future'})),
  backdated:await err(create('owner',{from:new Date(Date.now()-60_000),key:'k-back'}))};
expectCodes(createNeg,{no_grant:'42501',not_member:'42501',non_root_scope:'42501',cross_tenant_business:'23503',closed_business:'23503',future_time:'23514',backdated:'23514'},'CreateSite negatives');
const T0=live();
const [site]=tally(await create('owner',{from:T0}));
assert.equal(site.replayed,false);
const [scope]=await admin`SELECT * FROM iam.scope_registry WHERE tenant_id=${A.T} AND id=${site.site_scope_id}`;
assert.deepEqual([scope.scope_kind,scope.site_id,scope.business_id,scope.entity_id,scope.valid_to],['SITE',site.site_id,BA.B,BA.E,null],'site and same-tenant SITE scope created atomically');
assert.ok(scope.business_association_period,'SITE scope bound to the business-entity association period');
const replay={};
const [again]=tally(await create('owner',{from:T0}));
replay.same_actor=again.replayed&&again.site_id===site.site_id&&again.site_scope_id===site.site_scope_id;
const [tz]=tally(await create('owner',{from:T0},wDhaka));
replay.other_session_time_zone=tz.replayed&&tz.site_id===site.site_id;
const conflicts={
  payload:await err(create('owner',{from:T0,name:'Changed'})),
  other_actor:await errMsg(create('admin2',{from:T0})),
  site_code:await err(create('owner',{key:'k-create-2'}))};
expectCodes(conflicts,{payload:'23505',other_actor:'23505:idempotency_key_reused_by_another_actor',site_code:'23505'},'CreateSite conflicts');
// A second site: concurrent identical calls create once; an NFD spelling of the same name replays.
const T2=live(),cafe='Café';
const both=await Promise.all([0,1].map(()=>create('owner',{from:T2,name:cafe,code:'S-2',key:'k-create-s2'},w2)));
both.forEach(tally);
assert.deepEqual(both.map(r=>r[0].replayed).sort(),[false,true],'concurrent same-key creation: one create, one replay');
assert.equal(both[0][0].site_id,both[1][0].site_id);
const site2=both[0][0];
const [nfd]=tally(await create('owner',{from:T2,name:cafe.normalize('NFD'),code:'S-2',key:'k-create-s2'}));
replay.concurrent=true;replay.nfd_text=nfd.replayed&&nfd.site_id===site2.site_id;
assert.deepEqual(replay,{same_actor:true,other_session_time_zone:true,concurrent:true,nfd_text:true});
// Scope writes: the runtime can add no scope; the definer can add SITE scopes only.
const asDefiner=q=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await q(tx);});
const scopeWrites={
  runtime_tenant_scope:await err(w`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${uuid()},${A.T},'TENANT',now())`),
  definer_tenant_scope:await err(asDefiner(tx=>tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${uuid()},${A.T},'TENANT',now())`)),
  definer_business_scope:await err(asDefiner(tx=>tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from) VALUES (${uuid()},${A.T},'BUSINESS',${BC.E},${BC.B},now())`)),
  close_business_with_open_site:await errMsg(admin`UPDATE iam.scope_registry SET valid_to=now() WHERE id=${BA.BS}`)};
expectCodes(scopeWrites,{runtime_tenant_scope:'42501',definer_tenant_scope:'42501',definer_business_scope:'42501',
  close_business_with_open_site:'23514:site_scope_outside_business_scope'},'scope writes');
// Concurrent pauses of one site with different keys: exactly one succeeds, the other meets the state machine.
await sleep(150);                                                 // after site 2's creation was recorded
const T3=live();
const cp=await Promise.allSettled([1,2].map(i=>w2`SELECT * FROM api.pause_site(${S('owner')},${A.T},${A.R},${site2.site_id},'Inventory count',${T3},${evA.artifact},${'k-cp-'+i})`));
const cpOut=cp.map(r=>r.status==='fulfilled'?(tally(r.value),r.value[0].state):r.reason.code).sort();
assert.deepEqual(cpOut,['23514','PAUSED'],'concurrent pause');

const pause=(who,o={})=>w`SELECT * FROM api.pause_site(${S(who)},${A.T},${o.R??A.R},${o.site??site.site_id},${o.reason??'Renovation'},${o.at??live()},${o.plan??evA.artifact},${o.key??'k-pause-1'})`;
const resume=(who,o={})=>w`SELECT * FROM api.resume_site(${S(who)},${A.T},${A.R},${o.site??site.site_id},${o.at??live()},${o.recon??[evA3.artifact]},${o.review??evA2.artifact},${'v' in o?o.v:1},${o.key??'k-resume-1'})`;
const pauseNeg={
  no_grant:await err(pause('staff')),
  non_root_scope:await err(pause('owner',{R:site.site_scope_id})),
  foreign_evidence:await err(pause('owner',{plan:evI.artifact})),
  foreign_site:await err(pause('owner',{site:imgSite.site_id})),
  backdated:await err(pause('owner',{at:new Date(Date.now()-60_000)})),
  future:await err(pause('owner',{at:new Date(Date.now()+60_000)})),
  resume_active_site:await err(resume('owner',{v:0}))};
expectCodes(pauseNeg,{no_grant:'42501',non_root_scope:'42501',foreign_evidence:'23503',foreign_site:'23503',backdated:'23514',future:'23514',resume_active_site:'23514'},'PauseSite negatives');
await sleep(150);
const TP=live();
const [p1]=tally(await pause('owner',{at:TP}));
assert.deepEqual([p1.state,p1.version,p1.replayed],['PAUSED',1,false]);
assert.equal(tally(await pause('owner',{at:TP}))[0].replayed,true,'pause replay');
const lifecycleNeg={
  other_actor_replay:await errMsg(pause('admin2',{at:TP})),
  key_reused_for_other_site:await errMsg(pause('owner',{at:TP,site:site2.site_id})),
  pause_paused_site:await err(pause('owner',{key:'k-pause-2'})),
  resume_without_version:await errMsg(resume('owner',{v:null})),
  stale_version:await errMsg(resume('owner',{v:0})),
  reconciliation_required:await err(resume('owner',{recon:[]})),
  foreign_review:await err(resume('owner',{review:evI.artifact})),
  resume_no_grant:await err(resume('staff'))};
expectCodes(lifecycleNeg,{other_actor_replay:'23505:idempotency_key_reused_by_another_actor',key_reused_for_other_site:'23505:idempotency_key_reused_with_different_payload',
  pause_paused_site:'23514',resume_without_version:'23514:site_expected_version_required',stale_version:'23514:site_version_conflict',
  reconciliation_required:'23514',foreign_review:'23503',resume_no_grant:'42501'},'lifecycle negatives');
await sleep(150);
const [r1]=tally(await resume('owner'));
assert.deepEqual([r1.state,r1.version],['ACTIVE',2]);
// Never before something already recorded: a pause effective before the resume was observed is refused.
const [{obs}]=await admin`SELECT observed_at AS obs FROM org.site_lifecycle WHERE tenant_id=${A.T} AND site_id=${site.site_id} AND seq=2`;
lifecycleNeg.before_recorded_event=await errMsg(pause('owner',{at:new Date(obs.getTime()-1),key:'k-pause-ooo'}));
assert.equal(lifecycleNeg.before_recorded_event,'23514:site_lifecycle_out_of_order');
const [{s_now,s_paused}]=await admin`SELECT org.site_state(${A.T},${site.site_id},now()) AS s_now, org.site_state(${A.T},${site.site_id},${TP}) AS s_paused`;
assert.deepEqual([s_now,s_paused],['ACTIVE','PAUSED'],'state derived from history');
const immut={
  update_lifecycle:await err(admin`UPDATE org.site_lifecycle SET reason='x'`),
  delete_site:await err(admin`DELETE FROM org.site`),
  truncate_lifecycle:await err(admin`TRUNCATE org.site_lifecycle`),
  gap:await err(admin`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
    SELECT gen_random_uuid(),tenant_id,site_id,5,'PAUSE',now(),'gap',disposition_plan_id,actor_id,authority_decision_id,now(),'k-gap',payload_hash FROM org.site_lifecycle LIMIT 1`)};
expectCodes(immut,{update_lifecycle:'23514',delete_site:'23514',truncate_lifecycle:'23514',gap:'23514'},'site history append-only');
results.site_lifecycle={create_negatives:createNeg,site_scope:{kind:scope.scope_kind,within_business_scope:true,association_period_bound:true},replay,conflicts,
  scope_writes:scopeWrites,concurrent_pause:cpOut,pause_negatives:pauseNeg,lifecycle_negatives:lifecycleNeg,pause_resume:[p1.state,p1.version,r1.state,r1.version],history_append_only:immut};

// ---- 3. GrantSupport (consented tenant administrator) and audited, expiring access ----
const grant=(who,o={},c=w)=>c`SELECT * FROM api.grant_support(${S(who)},${A.T},${A.R},${o.principal??P.support},${o.scope??A.R},${o.exp??new Date(Date.now()+3600_000)},${o.consent??evA.artifact},${o.key??'k-support-1'})`;
const access=(who,scope=A.R,T=A.T,purpose='diagnose sync issue')=>w`SELECT * FROM api.support_access(${S(who)},${T},${scope},${purpose})`;
const auditCount=async()=>Number((await admin`SELECT count(*) AS c FROM sas.support_access_audit WHERE tenant_id=${A.T}`)[0].c);
const grantNeg={
  no_grant:await err(grant('staff')),
  foreign_consent:await err(grant('owner',{consent:evI.artifact})),
  past_expiry:await err(grant('owner',{exp:new Date(Date.now()-1000)})),
  over_72_hours:await err(grant('owner',{exp:new Date(Date.now()+73*3600_000)})),
  self_grant:await err(grant('owner',{principal:P.owner,key:'k-self'})),
  foreign_scope:await err(grant('owner',{scope:IMG.R,key:'k-foreign-scope'}))};
expectCodes(grantNeg,{no_grant:'42501',foreign_consent:'23503',past_expiry:'23514',over_72_hours:'23514',self_grant:'23514',foreign_scope:'23503'},'GrantSupport negatives');
// Callers that hold no support grant in the tenant get one uniform refusal and write nothing into the tenant.
const uniform=[];
for(const [who,sc] of [['support',A.R],['nobody-at-all',A.R],['outsider',A.R],['staff',A.R],['support',IMG.R],['support',uuid()]])
  uniform.push(Object.values((await access(who,sc))[0]));
assert.ok(uniform.every(u=>u[0]===false&&u[1]===null&&u[2]===null),'uniform refusal');
assert.equal(await auditCount(),0,'no tenant audit for unrelated callers');
const EXP=new Date((await dbNow()).getTime()+10_000);
const [g]=tally(await grant('owner',{exp:EXP}));
const [gTz]=tally(await grant('owner',{exp:EXP},wDhaka));
assert.deepEqual([gTz.support_grant_id,gTz.replayed],[g.support_grant_id,true],'grant replay from another session time zone');
const grantConflicts={other_actor:await errMsg(grant('admin2',{exp:EXP})),payload:await err(grant('owner',{exp:new Date(EXP.getTime()+1000)}))};
expectCodes(grantConflicts,{other_actor:'23505:idempotency_key_reused_by_another_actor',payload:'23505'},'GrantSupport conflicts');
const seen=[];
const check=async(label,who,sc,T)=>{const [r]=await access(who,sc,T);seen.push(label);return r;};
const ok=await check('ACTIVE_GRANT','support');
assert.deepEqual([ok.allowed,ok.support_grant_id],[true,g.support_grant_id]);
// A tenant that is not ACTIVE: since M045, SUSPENDED is a projection of sas.tenant_lifecycle (the guard refuses a direct write, for the
// database owner too) and this unclassified tenant has no admitted ResumeTenant (55000 HELD), so this precondition uses OFFBOARD_PENDING,
// which 045 does not guard (all triggers on). Suspension itself is covered through the real writers in b02-tenant-suspension-postgres.mjs.
await admin`UPDATE sas.tenant SET state='OFFBOARD_PENDING' WHERE id=${A.T}`;
assert.equal((await check('TENANT_NOT_ACTIVE','support')).allowed,false,'tenant not ACTIVE: no access');
await admin`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${A.T}`;
assert.equal((await check('OUT_OF_SCOPE','support',site.site_scope_id)).allowed,false,'other scope of the tenant');
assert.equal((await check('OUT_OF_SCOPE','support',IMG.R)).allowed,false,'scope of another tenant');
assert.equal(await err(access('support',A.R,A.T,'x'.repeat(1001))),'23514','purpose bounded');
// Access ends when the granter loses the GrantSupport authority.
tally(await grant('admin2',{principal:P.support2,key:'k-support-2'}));
assert.equal((await check('ACTIVE_GRANT','support2')).allowed,true);
await admin`UPDATE iam.authority_grant SET revoked_at=now() WHERE id=${admin2Support}`;
assert.equal((await check('GRANTER_AUTHORITY_ENDED','support2')).allowed,false,'granter authority revoked');
// Access ends when the granted scope stops being current. site2 is PAUSED (concurrent pause above): since 042 no grant is made on a paused site.
const pausedSiteGrant=await errMsg(grant('owner',{scope:site2.site_scope_id,key:'k-support-3'}));
assert.equal(pausedSiteGrant,'23514:support_site_not_active','no support grant on a paused site');
tally(await resume('owner',{site:site2.site_id,key:'k-resume-site2'}));
tally(await grant('owner',{scope:site2.site_scope_id,key:'k-support-3'}));
assert.equal((await check('ACTIVE_GRANT','support',site2.site_scope_id)).allowed,true);
await admin`UPDATE iam.scope_registry SET valid_to=clock_timestamp() WHERE id=${site2.site_scope_id}`;
assert.equal((await check('SCOPE_NOT_CURRENT','support',site2.site_scope_id)).allowed,false,'closed scope');
// Expiry against the database clock.
while((await dbNow())<=EXP)await sleep(250);
assert.equal((await check('EXPIRED','support')).allowed,false,'expired grant gives no access');
const audit=await admin`SELECT a.reason_code,a.allowed,a.scope_id,a.support_principal_id FROM sas.support_access_audit a WHERE a.tenant_id=${A.T} ORDER BY a.observed_at`;
assert.deepEqual(audit.map(a=>a.reason_code),seen,'every attempt by a support principal of the tenant audited, in order');
assert.equal(audit.filter(a=>a.scope_id===null).length,1,'foreign scope recorded without disclosing it');
assert.ok(audit.every(a=>[P.support,P.support2].includes(a.support_principal_id)));
const grantImmut={
  delete_audit:await err(admin`DELETE FROM sas.support_access_audit`),
  truncate_audit:await err(admin`TRUNCATE sas.support_access_audit`),
  update_grant:await err(admin`UPDATE sas.support_grant SET expires_at=expires_at+interval '1 day'`),
  delete_grant:await err(admin`DELETE FROM sas.support_grant`)};
expectCodes(grantImmut,{delete_audit:'23514',truncate_audit:'23514',update_grant:'23514',delete_grant:'23514'},'support history append-only');
results.support={grant_negatives:grantNeg,conflicts:grantConflicts,paused_site_grant:pausedSiteGrant,replay_other_session_time_zone:true,uniform_refusal_unaudited:uniform.length,
  audit:audit.map(a=>a.reason_code),history_append_only:grantImmut};

// ---- 4. No implicit IMG inheritance for a new tenant ----
const [ws]=await w`SELECT count(*)::int AS c FROM api.workspaces(${S('newOwner')}) x WHERE x.tenant_id<>${N.T}`;
assert.equal(ws.c,0,'new tenant owner sees no other workspace');
const img={
  create_in_img:await err(w`SELECT * FROM api.create_site(${S('newOwner')},${IMG.T},${IMG.R},${BI.B},'Inherited','SHOP',${live()},'IMG-X','k-img')`),
  img_business_as_parent:await err(w`SELECT * FROM api.create_site(${S('newOwner')},${N.T},${N.R},${BI.B},'Inherited','SHOP',${live()},'IMG-X','k-img')`),
  pause_img_site_via_new_root:await err(w`SELECT * FROM api.pause_site(${S('newOwner')},${N.T},${N.R},${imgSite.site_id},'x',${live()},${evI.artifact},'k-img-p')`),
  pause_img_site_via_img_root:await err(w`SELECT * FROM api.pause_site(${S('newOwner')},${IMG.T},${IMG.R},${imgSite.site_id},'x',${live()},${evI.artifact},'k-img-p')`),
  grant_img_scope:await err(w`SELECT * FROM api.grant_support(${S('newOwner')},${N.T},${N.R},${P.support},${IMG.R},${new Date(Date.now()+3600_000)},${evI.artifact},'k-img-sup')`)};
expectCodes(img,{create_in_img:'42501',img_business_as_parent:'23503',pause_img_site_via_new_root:'23503',pause_img_site_via_img_root:'42501',grant_img_scope:'23503'},'no IMG inheritance');
// The IMG support grant gives the same support principal nothing in the new tenant (uniform refusal, nothing written there).
const viaN=[...(await w`SELECT * FROM api.support_access(${S('support')},${N.T},${N.R},'diagnose')`),...(await w`SELECT * FROM api.support_access(${S('support')},${N.T},${IMG.R},'diagnose')`)];
assert.ok(viaN.every(r=>r.allowed===false&&r.audit_id===null));
const [leak]=await admin`SELECT
  (SELECT count(*) FROM iam.scope_registry WHERE tenant_id=${N.T} AND (business_id=${BI.B} OR entity_id=${BI.E} OR site_id=${imgSite.site_id}))
 +(SELECT count(*) FROM iam.membership WHERE tenant_id=${N.T} AND principal_id=${P.imgOwner})
 +(SELECT count(*) FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id WHERE g.tenant_id=${N.T} AND m.principal_id=${P.imgOwner})
 +(SELECT count(*) FROM org.site WHERE tenant_id=${N.T})
 +(SELECT count(*) FROM org.business WHERE tenant_id=${N.T})
 +(SELECT count(*) FROM sas.support_grant WHERE tenant_id=${N.T})
 +(SELECT count(*) FROM sas.support_access_audit WHERE tenant_id=${N.T}) AS c`;
assert.equal(Number(leak.c),0,'nothing of IMG appears in the new tenant');
results.no_img_inheritance={workspaces_other_tenants:ws.c,refusals:img,support_in_new_tenant:viaN.length+' uniform refusals',inherited_rows:Number(leak.c)};

// ---- 4b. Independent re-review of 703406a: the five should-fix items, each in its own synthetic tenant state ----
// A separate synthetic tenant keeps the pinned audit sequence of section 3 unchanged.
const RR=await world(admin,P,PLAN,'rr',['owner','admin2','support','support2',...ROUTE]);
results.support_lifecycle.RR=await reversible(RR);
for(const a of ['CreateSite','GrantSupport'])await RR.grant('owner',a);
const rrAdminSup1=await RR.grant('admin2','GrantSupport');
const evR=await seedEvidence(RR.T,RR.R,new Date(Date.now()-3600_000),{key:'rr-consent'});
const rrGrant=(who,principal,scope,key,exp=new Date(Date.now()+3600_000))=>
  w`SELECT * FROM api.grant_support(${S(who)},${RR.T},${RR.R},${P[principal]},${scope},${exp},${evR.artifact},${key})`;
const rrAccess=async(who,scope=RR.R)=>(await w`SELECT * FROM api.support_access(${S(who)},${RR.T},${scope},'diagnose')`)[0];
const rrCode=async(who,scope=RR.R)=>{const r=await rrAccess(who,scope);
  const [a]=await admin`SELECT reason_code FROM sas.support_access_audit WHERE tenant_id=${RR.T} AND id=${r.audit_id}`;return a.reason_code;};
const rrSite=(B,key,code,c=w)=>c`SELECT * FROM api.create_site(${S('owner')},${RR.T},${RR.R},${B},'Synthetic site','SHOP',${live()},${code},${key})`;
const siteOutside=async()=>Number((await admin`SELECT count(*) AS c FROM iam.scope_registry s WHERE s.tenant_id=${RR.T} AND s.scope_kind='SITE'
  AND NOT EXISTS (SELECT FROM iam.scope_registry b WHERE b.tenant_id=s.tenant_id AND b.scope_kind='BUSINESS' AND b.business_id=s.business_id
    AND b.entity_id=s.entity_id AND tstzrange(s.valid_from,s.valid_to,'[)') <@ tstzrange(b.valid_from,b.valid_to,'[)'))`)[0].c);
const review2={};

// (1) No revival: once the granter's exact GrantSupport authority is revoked, re-granting that authority does not revive the old grant.
const [rv]=tally(await rrGrant('admin2','support2',RR.R,'k-rr-rev'));
const [{ag}]=await admin`SELECT granter_authority_grant_id AS ag FROM sas.support_grant WHERE tenant_id=${RR.T} AND id=${rv.support_grant_id}`;
assert.equal(ag,rrAdminSup1,'support grant records the exact authority grant it was made under');
const revival={before:await rrCode('support2')};
await admin`UPDATE iam.authority_grant SET revoked_at=now() WHERE id=${rrAdminSup1}`;
revival.revoked=await rrCode('support2');
const rrAdminSup2=await RR.grant('admin2','GrantSupport',{from:new Date(Date.now()-60_000)});
revival.authority_granted_again=await rrCode('support2');
const [rv2]=tally(await rrGrant('admin2','support2',RR.R,'k-rr-rev2'));
const fresh=await rrAccess('support2');
revival.new_grant_under_new_authority=fresh.allowed&&fresh.support_grant_id===rv2.support_grant_id;
expectCodes(revival,{before:'ACTIVE_GRANT',revoked:'GRANTER_AUTHORITY_ENDED',authority_granted_again:'GRANTER_AUTHORITY_ENDED',new_grant_under_new_authority:true},'no support grant revival');
review2.no_revival=revival;

// (5) Several unexpired grants: a valid grant is honoured even when the latest-expiring one has lost its granter's authority.
const [mOwner]=tally(await rrGrant('owner','support',RR.R,'k-rr-m1',new Date(Date.now()+3600_000)));
tally(await rrGrant('admin2','support',RR.R,'k-rr-m2',new Date(Date.now()+7200_000)));
const multi={both_valid:await rrCode('support')};
await admin`UPDATE iam.authority_grant SET revoked_at=now() WHERE id=${rrAdminSup2}`;
const viaOwner=await rrAccess('support');
multi.latest_granter_revoked=viaOwner.allowed&&viaOwner.support_grant_id===mOwner.support_grant_id?'ACTIVE_GRANT_VIA_OTHER_GRANT':'REFUSED';
multi.only_revoked_granter=await rrCode('support2');
expectCodes(multi,{both_valid:'ACTIVE_GRANT',latest_granter_revoked:'ACTIVE_GRANT_VIA_OTHER_GRANT',only_revoked_granter:'GRANTER_AUTHORITY_ENDED'},'every unexpired grant evaluated');
review2.multiple_grants=multi;

// (2) The scope's parent chain: business state, ENTITY scope and BUSINESS scope all end support access to scopes below them.
const BR=await business(RR,'rr');
const [rs]=tally(await rrSite(BR.B,'k-rr-site','RR-1'));
for(const [sc,k] of [[BR.ES,'k-rr-e'],[BR.BS,'k-rr-b'],[rs.site_scope_id,'k-rr-s']])tally(await rrGrant('owner','support',sc,k));
const chain={current:[await rrCode('support',BR.ES),await rrCode('support',BR.BS),await rrCode('support',rs.site_scope_id)]};
await admin`UPDATE org.business SET state='SUSPENDED' WHERE tenant_id=${RR.T} AND id=${BR.B}`;
chain.business_suspended=[await rrCode('support',BR.ES),await rrCode('support',BR.BS),await rrCode('support',rs.site_scope_id)];
chain.grant_under_suspended_business=await errMsg(rrGrant('owner','support2',BR.BS,'k-rr-b2'));
await admin`UPDATE org.business SET state='ACTIVE' WHERE tenant_id=${RR.T} AND id=${BR.B}`;
chain.business_resumed=await rrCode('support',BR.BS);
await admin`UPDATE iam.scope_registry SET valid_to=clock_timestamp() WHERE tenant_id=${RR.T} AND id=${BR.ES}`;
chain.entity_scope_closed=[await rrCode('support',BR.ES),await rrCode('support',BR.BS),await rrCode('support',rs.site_scope_id)];
expectCodes(chain,{current:['ACTIVE_GRANT','ACTIVE_GRANT','ACTIVE_GRANT'],
  business_suspended:['ACTIVE_GRANT','SCOPE_NOT_CURRENT','SCOPE_NOT_CURRENT'],
  grant_under_suspended_business:'23503:support_scope_not_current_in_tenant',
  business_resumed:'ACTIVE_GRANT',
  entity_scope_closed:['SCOPE_NOT_CURRENT','SCOPE_NOT_CURRENT','SCOPE_NOT_CURRENT']},'support access follows the scope parent chain');
review2.parent_chain=chain;

// (3) Concurrent BUSINESS scope close vs. CreateSite, both orders: the SITE scope never ends up outside its BUSINESS scope.
const race={};
// No fixed sleeps: each step waits until the other session is really blocked on an advisory lock (own monitoring connection).
const mon=postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const signal=()=>{let set;const p=new Promise(r=>{set=r;});return [p,set];};
const waitBlocked=async()=>{for(let i=0;i<600;i++){
  const [{c}]=await mon`SELECT count(*)::int AS c FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND wait_event='advisory'`;
  if(c>0)return;await sleep(25);} throw new Error('no session ever waited on the advisory lock');};
const BX=await business(RR,'rr-x');            // close commits while CreateSite waits on the business lock
const [closed,setClosed]=signal();
const closing=admin.begin(async tx=>{await tx`UPDATE iam.scope_registry SET valid_to=clock_timestamp() WHERE id=${BX.BS}`;setClosed();await waitBlocked();});
await closed;
const closeFirst=errMsg(rrSite(BX.B,'k-rr-x','RR-X'));
await closing;race.close_first=await closeFirst;
const BY=await business(RR,'rr-y');            // CreateSite commits while the close waits on the business lock
let created=null;const [made,setMade]=signal();
const creating=admin.begin(async tx=>{created=(await rrSite(BY.B,'k-rr-y','RR-Y',tx))[0];setMade();await waitBlocked();});
await made;
const createFirst=errMsg(admin`UPDATE iam.scope_registry SET valid_to=clock_timestamp() WHERE id=${BY.BS}`);
await creating;tally([created]);race.create_first=await createFirst;
// A close that commits while CreateSite waits BEFORE the business lock (here: on its idempotency-key lock) is judged at the instant
// CreateSite sees it, not at the start of the call: no site is created under a BUSINESS scope that had already closed.
const BV=await business(RR,'rr-v');
const holding=admin.begin(async tx=>{
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'org.site:'+RR.T+':k-rr-v'},0))`;
  const pending=errMsg(rrSite(BV.B,'k-rr-v','RR-V'));
  await waitBlocked();
  await admin`UPDATE iam.scope_registry SET valid_to=clock_timestamp() WHERE id=${BV.BS}`;
  return {pending};});                          // committing releases the key lock; CreateSite then continues
race.close_while_waiting=await (await holding).pending;
await mon.end();
race.site_scopes_outside_business=await siteOutside();
race.sites_under_closed_business=Number((await admin`SELECT count(*) AS c FROM org.site WHERE tenant_id=${RR.T} AND business_id=${BV.B}`)[0].c);
race.repeatable_read_scope_write=await err(admin.begin('isolation level repeatable read',tx=>tx`UPDATE iam.scope_registry SET valid_to=NULL WHERE id=${BX.BS}`));
expectCodes(race,{close_first:'23503:site_business_not_active_in_tenant',create_first:'23514:site_scope_outside_business_scope',
  close_while_waiting:'23503:site_business_not_active_in_tenant',site_scopes_outside_business:0,sites_under_closed_business:0,
  repeatable_read_scope_write:'C1E03'},'business scope close and CreateSite serialise');
review2.concurrent_close=race;

// (4) Deleting a BUSINESS scope that still covers a SITE scope is refused; one without sites is not affected.
const BZ=await business(RR,'rr-z'),BW=await business(RR,'rr-w');
tally(await rrSite(BZ.B,'k-rr-z','RR-Z'));
const del={with_site:await errMsg(admin`DELETE FROM iam.scope_registry WHERE id=${BZ.BS}`),
  without_site:await err(admin`DELETE FROM iam.scope_registry WHERE id=${BW.BS}`),
  site_scopes_outside_business:await siteOutside()};
expectCodes(del,{with_site:'23514:site_scope_outside_business_scope',without_site:'OK',site_scopes_outside_business:0},'BUSINESS scope delete guard');
review2.business_scope_delete=del;
results.review2_should_fix=review2;

// ---- 5. Every write is bound to a recorded decision of the same actor, action and tenant root ----
const [bind]=await admin`SELECT count(*)::int AS rows, count(*) FILTER (WHERE NOT ok)::int AS unbound FROM (
    SELECT d.principal_id=s.actor_id AND d.action_key='CreateSite' AND d.allowed AND r.scope_kind='TENANT' AS ok
      FROM org.site s JOIN iam.scope_decision d ON (d.tenant_id,d.id)=(s.tenant_id,s.authority_decision_id) JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(d.tenant_id,d.scope_id)
    UNION ALL SELECT d.principal_id=l.actor_id AND d.action_key=CASE l.kind WHEN 'PAUSE' THEN 'PauseSite' ELSE 'ResumeSite' END AND d.allowed AND r.scope_kind='TENANT'
      FROM org.site_lifecycle l JOIN iam.scope_decision d ON (d.tenant_id,d.id)=(l.tenant_id,l.authority_decision_id) JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(d.tenant_id,d.scope_id)
    UNION ALL SELECT d.principal_id=g.granted_by AND d.action_key='GrantSupport' AND d.allowed AND r.scope_kind='TENANT'
      FROM sas.support_grant g JOIN iam.scope_decision d ON (d.tenant_id,d.id)=(g.tenant_id,g.authority_decision_id) JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(d.tenant_id,d.scope_id)) q`;
const [dec]=await admin`SELECT count(*)::int AS c FROM iam.scope_decision WHERE action_key IN ('CreateSite','PauseSite','ResumeSite','GrantSupport')`;
assert.deepEqual([bind.rows,bind.unbound,dec.c],[writes,0,writes+replays],'one decision per successful call; every write bound to its own decision');
results.decisions={writes,replays,recorded:dec.c,unbound:bind.unbound};

await Promise.all([w.end(),w2.end(),wDhaka.end(),wSettings.end()]);await admin.end();
console.log(JSON.stringify({b02_exit_postgres:'pass',...results}));
