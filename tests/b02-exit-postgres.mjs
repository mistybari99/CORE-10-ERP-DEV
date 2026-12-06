// CR-B02-LEAD-01-EXIT-BATCH-01 (migration 038) on real PostgreSQL through an ACTUAL restricted runtime role:
//   * no implicit IMG inheritance: a new tenant sees no scope, authority, site, support access or data of a synthetic IMG tenant;
//   * activation lanes (IMG_BRIDGE, PAID_INFRA, PROVIDER, COMMERCIAL_BILLING, ...) cannot be created in any state (held defaults);
//   * site lifecycle: CreateSite (site + same-tenant SITE scope atomically), PauseSite, ResumeSite with authority, evidence,
//     idempotency, version and state-machine negatives, append-only history;
//   * GrantSupport (consented tenant-administrator branch): least privilege, expiry, and an audit row for every access attempt.
// SYNTHETIC principals, tenants and evidence in a throwaway database. Usage: node tests/b02-exit-postgres.mjs <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {hex,DAY,seedPlan,world} from './lib-settings-flow.mjs';

const [socketDir,database]=process.argv.slice(2);
const admin=postgres({host:socketDir,user:'postgres',database,max:2,onnotice:()=>{}});
const P={maker:uuid(),owner:uuid(),staff:uuid(),support:uuid(),imgOwner:uuid(),newOwner:uuid(),outsider:uuid()};
const PLAN=uuid(),results={};
const {seedEvidence}=makeFixtures(admin,P.maker);
const run=uuid().slice(0,8),W='c10_ex_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const S=k=>'synthetic-'+k;
const code=async p=>{try{await p;return 'OK';}catch(e){return e.code??String(e.message);}};

await seedPlan(admin,P,PLAN);
const A=await world(admin,P,PLAN,'a',['owner','staff','support']);       // the tenant under test
const IMG=await world(admin,P,PLAN,'img',['imgOwner']);                  // a synthetic "IMG" tenant
const N=await world(admin,P,PLAN,'new',['newOwner']);                    // a newly provisioned tenant

// Legal entity, business and BUSINESS scope through the same fixture shape as tests/business_scope.sql (synthetic, all guards on).
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),'synthetic',
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
    parameters:{profile_key:'synthetic',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
async function business(Wd,tag){
  const E=uuid(),ES=uuid(),B=uuid(),BE=uuid(),BS=uuid(),since=new Date(Wd.vf.getTime());
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${E},${Wd.T},1,now(),now(),'Synthetic legal name',NULL,'BDT','ACTIVE',${'legal-'+tag},'BD',${since})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${ES},${Wd.T},'ENTITY',${E},${since})`;
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${B},${Wd.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-'+tag})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (${BE},${Wd.T},1,now(),now(),${B},${E},${since},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from) VALUES (${BS},${Wd.T},'BUSINESS',${E},${B},${since})`;
  });
  return {E,B,BS};
}
const BA=await business(A,'a'),BI=await business(IMG,'img');
for(const a of ['CreateSite','PauseSite','ResumeSite','GrantSupport'])await A.grant('owner',a);
for(const a of ['CreateSite','PauseSite','ResumeSite','GrantSupport'])await IMG.grant('imgOwner',a);
for(const a of ['CreateSite','GrantSupport'])await N.grant('newOwner',a);
const evA=await seedEvidence(A.T,A.R,new Date(Date.now()-3600_000),{key:'site-plan'});
const evA2=await seedEvidence(A.T,A.R,new Date(Date.now()-3600_000),{key:'site-review',body:'{"review":true}'});
const evA3=await seedEvidence(A.T,A.R,new Date(Date.now()-3600_000),{key:'site-recon',body:'{"recon":true}'});
const evI=await seedEvidence(IMG.T,IMG.R,new Date(Date.now()-3600_000),{key:'img-consent'});
const now=()=>new Date(Date.now()-1000);
const T0=new Date(Date.now()-60_000),T1=new Date(Date.now()-50_000),T2=new Date(Date.now()-40_000);

// ---- 1. Held activation lanes: no lane row can be created in any state (includes IMG_BRIDGE, PAID_INFRA, PROVIDER) ----
const lanes={};
for(const lane of ['OWNED_OPERATION','INDEPENDENT_ONBOARDING','COMMERCIAL_BILLING','PUBLIC_CHANNEL','PROVIDER','PAID_INFRA','IMG_BRIDGE'])
  for(const state of ['DISABLED','DRY_CERTIFIED','AUTHORIZED','ACTIVE','SUSPENDED']){
    const c=await code(admin`INSERT INTO sas.activation_policy_version(id,policy_key,revision,lane_key,state,effective_from,review_id,release_manifest_hash)
      VALUES(${uuid()},${'fixture.'+lane},1,${lane},${state},now(),${uuid()},${'a'.repeat(64)})`);
    assert.equal(c,'55000',`${lane}/${state}`);lanes[lane]=c;
  }
assert.equal((await admin`SELECT count(*)::int AS c FROM sas.activation_policy_version`)[0].c,0);
results.activation_lanes_held=lanes;

// ---- 2. Site lifecycle ----
const create=(who,T,R,b,code_,key,o={})=>w`SELECT * FROM api.create_site(${S(who)},${T},${R},${b},${o.name??'Synthetic site'},${o.kind??'SHOP'},${o.from??T0},${code_},${key})`;
assert.equal(await code(create('staff',A.T,A.R,BA.B,'S-1','k-create-1')),'42501','no CreateSite grant');
assert.equal(await code(create('outsider',A.T,A.R,BA.B,'S-1','k-create-1')),'42501','not a member');
assert.equal(await code(create('owner',A.T,A.R,BI.B,'S-1','k-cross')),'23503','cross-tenant business');
assert.equal(await code(create('owner',A.T,A.R,BA.B,'S-1','k-future',{from:new Date(Date.now()+DAY)})),'23514','future effective time');
const [site]=await create('owner',A.T,A.R,BA.B,'S-1','k-create-1');
assert.equal(site.replayed,false);
const scope=(await admin`SELECT * FROM iam.scope_registry WHERE tenant_id=${A.T} AND id=${site.site_scope_id}`)[0];
assert.deepEqual([scope.scope_kind,scope.site_id,scope.business_id,scope.entity_id],['SITE',site.site_id,BA.B,BA.E],'site and same-tenant SITE scope created atomically');
const [again]=await create('owner',A.T,A.R,BA.B,'S-1','k-create-1');
assert.deepEqual([again.site_id,again.site_scope_id,again.replayed],[site.site_id,site.site_scope_id,true],'replay returns the original');
assert.equal(await code(create('owner',A.T,A.R,BA.B,'S-1','k-create-1',{name:'Changed'})),'23505','same key, changed payload');
assert.equal(await code(create('owner',A.T,A.R,BA.B,'S-1','k-create-2')),'23505','site code unique in tenant');
assert.equal(await code(w`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${uuid()},${A.T},'TENANT',now())`),'42501','runtime cannot add scopes directly');
const pause=(who,o={})=>w`SELECT * FROM api.pause_site(${S(who)},${A.T},${A.R},${o.site??site.site_id},${o.reason??'Renovation'},${o.at??T1},${o.plan??evA.artifact},${o.key??'k-pause-1'})`;
const resume=(who,o={})=>w`SELECT * FROM api.resume_site(${S(who)},${A.T},${A.R},${o.site??site.site_id},${o.at??T2},${o.recon??[evA3.artifact]},${o.review??evA2.artifact},${o.v===undefined?1:o.v},${o.key??'k-resume-1'})`;
assert.equal(await code(pause('staff')),'42501');
assert.equal(await code(pause('owner',{plan:evI.artifact})),'23503','plan evidence from another tenant');
assert.equal(await code(resume('owner',{v:0})),'23514','cannot resume an active site');
const [p1]=await pause('owner');
assert.deepEqual([p1.state,p1.version,p1.replayed],['PAUSED',1,false]);
assert.equal((await pause('owner'))[0].replayed,true,'pause replay');
assert.equal(await code(pause('owner',{key:'k-pause-2'})),'23514','cannot pause a paused site');
assert.equal(await code(resume('owner',{v:0})),'40001','stale expected version');
assert.equal(await code(resume('owner',{recon:[]})),'23514','reconciliation required');
assert.equal(await code(resume('owner',{review:evI.artifact})),'23503','review evidence from another tenant');
assert.equal(await code(resume('staff')),'42501');
const [r1]=await resume('owner');
assert.deepEqual([r1.state,r1.version],['ACTIVE',2]);
const states=await admin`SELECT org.site_state(${A.T},${site.site_id},now()) AS s`;
assert.equal(states[0].s,'ACTIVE');
assert.equal(await code(admin`UPDATE org.site_lifecycle SET reason='x'`),'23514','history immutable');
assert.equal(await code(admin`DELETE FROM org.site`),'23514','sites never deleted');
assert.equal(await code(admin`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
  SELECT gen_random_uuid(),tenant_id,site_id,5,'PAUSE',now(),'gap',disposition_plan_id,actor_id,authority_decision_id,now(),'k-gap',payload_hash FROM org.site_lifecycle LIMIT 1`),'23514','no gaps in history');
results.site_lifecycle={create:'pass',site_scope_atomic:true,replay:true,conflicts:['payload','site_code'],pause_resume:['PAUSED',1,'ACTIVE',2],
  negatives:['no_grant','not_member','cross_tenant_business','future_time','foreign_evidence','state_machine','stale_version','reconciliation_required'],history_append_only:true};

// ---- 3. GrantSupport (consented tenant administrator) and audited, expiring access ----
const grant=(who,o={})=>w`SELECT * FROM api.grant_support(${S(who)},${A.T},${A.R},${o.principal??P.support},${o.scope??A.R},${o.exp??new Date(Date.now()+3000)},${o.consent??evA.artifact},${o.key??'k-support-1'})`;
const access=(who,scope=A.R)=>w`SELECT * FROM api.support_access(${S(who)},${A.T},${scope},${'diagnose sync issue'})`;
assert.equal(await code(grant('staff')),'42501','no GrantSupport grant');
assert.equal(await code(grant('owner',{consent:evI.artifact})),'23503','consent evidence from another tenant');
assert.equal(await code(grant('owner',{exp:new Date(Date.now()-1000)})),'23514','expiry must be in the future');
assert.equal(await code(grant('owner',{principal:P.owner,key:'k-self'})),'23514','no self-grant');
const before=await access('support');
assert.deepEqual([before[0].allowed,before[0].support_grant_id],[false,null]);
const grantExpires=Date.now()+3000;
const [g]=await grant('owner',{exp:new Date(grantExpires)});
assert.equal((await grant('owner',{exp:new Date(grantExpires)}))[0].support_grant_id,g.support_grant_id,'grant replay');
const ok=await access('support');assert.equal(ok[0].allowed,true);
assert.equal((await access('support',site.site_scope_id))[0].allowed,false,'other scope: no access');
assert.equal((await access('nobody-at-all'))[0].allowed,false,'unknown subject');
await sleep(Math.max(0,grantExpires-Date.now())+300);
const expired=await access('support');assert.equal(expired[0].allowed,false,'expired grant gives no access');
const audit=await admin`SELECT reason_code,allowed FROM sas.support_access_audit WHERE tenant_id=${A.T} ORDER BY observed_at`;
assert.deepEqual(audit.map(a=>a.reason_code),['NO_GRANT','ACTIVE_GRANT','NO_GRANT','UNKNOWN_SUBJECT','EXPIRED'],'every access attempt audited');
assert.equal(await code(admin`DELETE FROM sas.support_access_audit`),'23514','audit immutable');
results.support={grant:'pass',expiry:'EXPIRED denies access',audit:audit.map(a=>a.reason_code),negatives:['no_grant','foreign_consent','past_expiry','self_grant']};

// ---- 4. No implicit IMG inheritance for a new tenant ----
const [ws]=await w`SELECT count(*)::int AS c FROM api.workspaces(${S('newOwner')}) x WHERE x.tenant_id<>${N.T}`;
assert.equal(ws.c,0,'new tenant owner sees no other workspace');
assert.equal(await code(w`SELECT * FROM api.create_site(${S('newOwner')},${IMG.T},${IMG.R},${BI.B},'Inherited','SHOP',${now()},'IMG-X','k-img')`),'42501','no authority in IMG');
assert.equal(await code(w`SELECT * FROM api.create_site(${S('newOwner')},${N.T},${N.R},${BI.B},'Inherited','SHOP',${now()},'IMG-X','k-img')`),'23503','IMG business is not a parent in the new tenant');
assert.equal(await code(w`SELECT * FROM api.grant_support(${S('newOwner')},${N.T},${N.R},${P.support},${IMG.R},${new Date(Date.now()+DAY)},${evI.artifact},'k-img-sup')`),'23503','no IMG scope or consent');
const [leak]=await admin`SELECT
  (SELECT count(*) FROM iam.scope_registry WHERE tenant_id=${N.T} AND (business_id=${BI.B} OR entity_id=${BI.E}))
 +(SELECT count(*) FROM iam.membership WHERE tenant_id=${N.T} AND principal_id=${P.imgOwner})
 +(SELECT count(*) FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id WHERE g.tenant_id=${N.T} AND m.principal_id=${P.imgOwner})
 +(SELECT count(*) FROM org.site WHERE tenant_id=${N.T})
 +(SELECT count(*) FROM org.business WHERE tenant_id=${N.T}) AS c`;
assert.equal(Number(leak.c),0,'nothing of IMG appears in the new tenant');
results.no_img_inheritance={workspaces_other_tenants:0,img_authority:'42501',img_parent:'23503',img_scope_or_consent:'23503',inherited_rows:0};

// ---- 5. Every decision the writers took is recorded under the actor's own tenant ----
const [dec]=await admin`SELECT count(*)::int AS c FROM iam.scope_decision WHERE action_key IN ('CreateSite','PauseSite','ResumeSite','GrantSupport')`;
assert.ok(dec.c>=5);results.decisions_recorded=dec.c;

await w.end();await admin.end();
console.log(JSON.stringify({b02_exit_postgres:'pass',...results}));
