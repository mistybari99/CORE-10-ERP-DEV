// M047 (migration 047, DRAFT) on real PostgreSQL through an ACTUAL restricted LOGIN role (member of c10_app_writer): the platform-owner
// branch of GrantSupport / RevokeSupport under SYNTHETIC platform root trust only. One fixture per branch:
//   unarmed      a fresh database without the M039 marker (Protected DEV / production shape): an operational root ceremony and an operational
//                tenant-scoped platform grant confer nothing; a forged platform-branch row is refused
//   authority    uniform refusal: PLATFORM-wide grant (not tenant-specific), another tenant's grant, unknown tenant, expired grant, tenant
//                administrator, root, unknown subject -> the identical 42501, judged before anything about the tenant is read
//   not_configured D1 SUPPORT_LIFECYCLE has no default: the platform branch is refused like the tenant branch
//   grant        the 042 floors on the platform branch (72 h, self-grant, principal, scope of THIS tenant, site ACTIVE, own consent evidence),
//                D1 binding, idempotency per tenant key + payload, access audited
//   revoke       platform RevokeSupport: explicit, immediate, final, idempotent; mutual revocation with the tenant branch
//   use_time     the platform grant ends (expiry) -> GRANTER_AUTHORITY_ENDED, never revived by a re-grant; dead marker -> no answer
//   site         PAUSE (REVERSIBLE) withholds, RESUME restores, CLOSE revokes platform-branch grants (SITE_CLOSED)
//   db_guard     every writer: branch exclusivity, same-tenant platform grant (FK), current capability holder (trigger), tenant floor kept
//   roles        application roles execute the public writers only; no table privilege; SECURITY DEFINER census
// SYNTHETIC principals, tenants and evidence in a throwaway DB that this suite arms itself (requires a FRESH, UNARMED database).
// Usage: node tests/b02-platform-support-postgres.mjs local <unix-socket-dir> <database>
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {seedPlan,world} from './lib-settings-flow.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';
import {provisionIsolation,syntheticRoot,ceremonyRoot,PROVISIONER} from './lib-synthetic-root.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const NAMES=['maker','owner','req','sign','publisher','adopter','rev1','rev2','support','support2','support3','support4','staff',
  'plat','platwide','platother','platexp','platshort','nobody','inactive'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const {seedEvidence}=makeFixtures(admin,P.maker);
const run=uuid().slice(0,8),W='c10_ps_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k,S=k=>'synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const code=async f=>(await refusal(f)).split(':')[0];
const live=()=>new Date(Date.now()-20);
const settle=()=>sleep(80);
const HOUR=3_600_000,DAYMS=86_400_000;
const results={};

try {
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
if(pre)throw new Error('this suite needs a fresh, unarmed database');
await seedPlan(admin,P,PLAN);
await admin`UPDATE iam.principal SET state='SUSPENDED' WHERE id=${P.inactive}`;
const A=await world(admin,P,PLAN,'ps',['owner','req','sign','publisher','adopter','rev1','rev2','staff']);
const B=await world(admin,P,PLAN,'other',['owner']);
const H=supportHarness({admin,rt,service,seedEvidence,tok,P,A});
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),'synthetic-ps',
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
    parameters:{profile_key:'synthetic-ps',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
async function business(Wd,tag){
  const E=uuid(),ES=uuid(),Bz=uuid(),BS=uuid(),since=new Date(Wd.vf.getTime());
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${E},${Wd.T},1,now(),now(),'Synthetic legal name',NULL,'BDT','ACTIVE',${'legal-'+tag},'BD',${since})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${ES},${Wd.T},'ENTITY',${E},${since})`;
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${Bz},${Wd.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-'+tag})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${Wd.T},1,now(),now(),${Bz},${E},${since},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from) VALUES (${BS},${Wd.T},'BUSINESS',${E},${Bz},${since})`;
  });
  return {E,ES,B:Bz,BS};
}
const BA=await business(A,'ps-a');
for(const a of ['CreateSite','PauseSite','ResumeSite','CloseSite','GrantSupport','RevokeSupport'])await H.grant('owner',a);
const old=new Date(Date.now()-HOUR);
const ev={plan:await seedEvidence(A.T,A.R,old,{key:'ps-plan'}),review:await seedEvidence(A.T,A.R,old,{key:'ps-review',body:'{"review":true}'}),
  recon:await seedEvidence(A.T,A.R,old,{key:'ps-recon',body:'{"recon":true}'}),consent:await seedEvidence(A.T,A.R,old,{key:'ps-consent',body:'{"consent":true}'}),
  foreign:await seedEvidence(B.T,B.R,old,{key:'other-consent'})};
let nk=0;const key=t=>`k-${t}-${++nk}`;
const site=async(tag,b=BA.B)=>(await w`SELECT * FROM api.create_site(${S('owner')},${A.T},${A.R},${b},${'Synthetic '+tag},'SHOP',${live()},${'S-'+tag},${key('site-'+tag)})`)[0];
const version=async s=>Number((await admin`SELECT coalesce(max(seq),0) v FROM org.site_lifecycle WHERE tenant_id=${A.T} AND site_id=${s}`)[0].v);
const pause=async s=>{await settle();return w`SELECT * FROM api.pause_site(${S('owner')},${A.T},${A.R},${s},'Stock count',${live()},${ev.plan.artifact},${key('pause')})`;};
const resume=async s=>{await settle();return w`SELECT * FROM api.resume_site(${S('owner')},${A.T},${A.R},${s},${live()},${[ev.recon.artifact]},${ev.review.artifact},${await version(s)},${key('resume')})`;};
const close=async s=>{await settle();return w`SELECT * FROM api.close_site(${S('owner')},${A.T},${A.R},${s},${live()},'Lease ended',${ev.review.artifact},${[ev.recon.artifact]},${await version(s)},${key('close')})`;};
// platform branch (restricted role)
const pgrant=(who,scope,o={})=>w`SELECT * FROM api.platform_grant_support(${S(who)},${'T' in o?o.T:A.T},${o.principal??P.support},${scope},${o.exp??new Date(Date.now()+HOUR)},
  ${o.consent??ev.consent.artifact},${'key' in o?o.key:key('pgrant')})`.then(r=>r[0]);
const prevoke=(who,g,o={})=>w`SELECT * FROM api.platform_revoke_support(${S(who)},${'T' in o?o.T:A.T},${g},${'reason' in o?o.reason:'consent withdrawn'},${'key' in o?o.key:key('prevoke')})`.then(r=>r[0]);
// tenant branch (042)
const tgrant=(scope,o={})=>w`SELECT * FROM api.grant_support(${S(o.who??'owner')},${A.T},${A.R},${o.principal??P.support},${scope},${o.exp??new Date(Date.now()+HOUR)},${ev.consent.artifact},${o.key??key('tgrant')})`.then(r=>r[0]);
const trevoke=(g,o={})=>w`SELECT * FROM api.revoke_support(${S('owner')},${A.T},${A.R},${g},'tenant withdraws consent',${o.key??key('trevoke')})`.then(r=>r[0]);
const access=async(who,scope,T=A.T)=>(await w`SELECT * FROM api.support_access(${S(who)},${T},${scope},'diagnose a sync issue')`)[0];
const lastAudit=async()=>(await admin`SELECT reason_code FROM sas.support_access_audit WHERE tenant_id=${A.T} ORDER BY observed_at DESC LIMIT 1`)[0].reason_code;
const accessCode=async(who,scope)=>{const r=await access(who,scope);return r.allowed?'ACTIVE_GRANT':await lastAudit();};
// tenant-scoped platform authority grant (synthetic once armed; operational before)
const tenantGrant=async(root,who,cap,T,{validFrom=new Date(Date.now()-HOUR),validTo=new Date(Date.now()+DAYMS)}={})=>{const id=uuid();
  await admin`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
    VALUES (${id},${P[who]},${cap},'TENANT',${T},${validFrom},${validTo},'ACTIVE',${'c'.repeat(64)},${root.id})`;return id;};

// ================= unarmed =================
const un={};
un.marker=(await admin`SELECT foundation.live_synthetic_marker() AS m`)[0].m;
const opRoot=await ceremonyRoot(admin,{effectiveAt:new Date(Date.now()-2*DAYMS)});
un.operational_root_class=opRoot.marker===null?'OPERATIONAL':String(opRoot.marker);
const opGrant=await tenantGrant(opRoot,'plat','GrantSupport',A.T);
un.operational_grant_class=(await admin`SELECT isolation_marker_id IS NULL AS op FROM sas.trust_isolation_class WHERE record_id=${opGrant}`)[0]?.op?'OPERATIONAL':'OTHER';
un.platform_grant=await refusal(()=>pgrant('plat',A.R));
un.platform_revoke=await refusal(()=>prevoke('plat',uuid()));
const forgedOp=async()=>admin`INSERT INTO sas.support_grant (id,tenant_id,version,created_at,updated_at,support_principal_id,scope_id,consent_evidence_ref,expires_at,state,granted_by,
  granter_authority_grant_id,authority_decision_id,platform_grant_id,idempotency_key,payload_hash,lifecycle_setting_id,suspension_mode)
  VALUES (${uuid()},${A.T},1,clock_timestamp(),clock_timestamp(),${P.support},${A.R},${ev.consent.artifact},clock_timestamp()+interval '1 hour','ACTIVE',${P.plat},NULL,NULL,${opGrant},'k-forged-op',${'0'.repeat(64)},NULL,NULL)`;
un.forged_platform_row=await refusal(forgedOp);   // D1 (not configured yet) refuses first; the branch trigger is shown under use_time.dead_forged_row
results.unarmed=un;

// ================= arm; synthetic platform authority =================
const marker=await provisionIsolation(admin,database);
const root=await syntheticRoot(admin);
const G={};
G.plat=await tenantGrant(root,'plat','GrantSupport',A.T);
G.platRevoke=await tenantGrant(root,'plat','RevokeSupport',A.T);
G.wide=(await admin`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
  VALUES (${uuid()},${P.platwide},'GrantSupport','PLATFORM',NULL,${new Date(Date.now()-HOUR)},${new Date(Date.now()+DAYMS)},'ACTIVE',${'c'.repeat(64)},${root.id}) RETURNING id`)[0].id;
await admin`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
  VALUES (${uuid()},${P.platwide},'RevokeSupport','PLATFORM',NULL,${new Date(Date.now()-HOUR)},${new Date(Date.now()+DAYMS)},'ACTIVE',${'c'.repeat(64)},${root.id})`;
G.other=await tenantGrant(root,'platother','GrantSupport',B.T);
await tenantGrant(root,'platother','RevokeSupport',B.T);
await tenantGrant(root,'platexp','GrantSupport',A.T,{validFrom:new Date(Date.now()-2*HOUR),validTo:new Date(Date.now()-HOUR)});
await tenantGrant(root,'plat','ReviewAction',A.T);   // an unrelated capability on the right tenant
const rootSub=(await admin`SELECT auth_subject s FROM iam.principal WHERE id=${root.rootPrincipal}`)[0].s.slice('synthetic-'.length);
await admin`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
  VALUES (${uuid()},${root.rootPrincipal},'GrantSupport','TENANT',${A.T},${new Date(Date.now()-HOUR)},${new Date(Date.now()+DAYMS)},'ACTIVE',${'c'.repeat(64)},${root.id})`;
results.armed={marker_live:(await admin`SELECT foundation.live_synthetic_marker()=${marker} AS ok`)[0].ok,root_class:root.marker===marker?'SYNTHETIC':String(root.marker)};

// ================= not_configured (D1 has no default) =================
const nc={};
nc.platform_grant=await refusal(()=>pgrant('plat',A.R));
nc.tenant_grant=await refusal(()=>tgrant(A.R));
results.not_configured=nc;
await H.routePolicy({quorum:2});
await H.configure('REVERSIBLE');

// ================= authority: uniform refusal =================
const au={};
au.platform_wide_grant=await refusal(()=>pgrant('platwide',A.R));
au.other_tenant_grant=await refusal(()=>pgrant('platother',A.R));
au.target_other_tenant=await refusal(()=>pgrant('plat',B.R,{T:B.T,consent:ev.foreign.artifact}));
au.target_unknown_tenant=await refusal(()=>pgrant('plat',uuid(),{T:uuid()}));
au.target_null_tenant=await refusal(()=>pgrant('plat',A.R,{T:null}));
au.expired_grant=await refusal(()=>pgrant('platexp',A.R));
au.tenant_administrator=await refusal(()=>pgrant('owner',A.R));
au.root_principal=await refusal(()=>pgrant(rootSub,A.R));
au.no_grant=await refusal(()=>pgrant('nobody',A.R));
au.unknown_subject=await refusal(()=>pgrant('ghost',A.R));
au.revoke_wrong_capability=await refusal(()=>prevoke('platother',uuid()));
au.revoke_platform_wide=await refusal(()=>prevoke('platwide',uuid()));
au.revoke_unknown_tenant=await refusal(()=>prevoke('plat',uuid(),{T:uuid()}));
au.uniform=[...new Set(Object.values(au))];
au.serializable=await refusal(()=>w.begin('isolation level serializable',tx=>tx`SELECT * FROM api.platform_grant_support(${S('plat')},${A.T},${P.support},${A.R},${new Date(Date.now()+HOUR)},${ev.consent.artifact},'k-ser')`));
au.writer_calls_internal=await code(()=>w`SELECT * FROM api._synthetic_platform_actor(${S('plat')},'GrantSupport',${A.T})`);
results.authority=au;

// ================= grant: the 042 floors on the platform branch =================
const gr={};
gr.expiry_over_72h=await refusal(()=>pgrant('plat',A.R,{exp:new Date(Date.now()+73*HOUR)}));
gr.expiry_past=await refusal(()=>pgrant('plat',A.R,{exp:new Date(Date.now()-1000)}));
gr.self_grant=await refusal(()=>pgrant('plat',A.R,{principal:P.plat}));
gr.principal_inactive=await refusal(()=>pgrant('plat',A.R,{principal:P.inactive}));
gr.principal_unknown=await refusal(()=>pgrant('plat',A.R,{principal:uuid()}));
gr.scope_of_other_tenant=await refusal(()=>pgrant('plat',B.R));
gr.consent_of_other_tenant=await refusal(()=>pgrant('plat',A.R,{consent:ev.foreign.artifact}));
gr.no_key=await refusal(()=>pgrant('plat',A.R,{key:null}));
const EXP=new Date(Date.now()+2*HOUR);
const g1=await pgrant('plat',A.R,{exp:EXP,key:'pg-1'});
gr.first_replayed=g1.replayed;
gr.replay=(await pgrant('plat',A.R,{exp:EXP,key:'pg-1'})).replayed;
gr.replay_other_payload=await refusal(()=>pgrant('plat',A.R,{exp:EXP,key:'pg-1',principal:P.support2}));
gr.tenant_branch_reuses_key=await refusal(()=>tgrant(A.R,{key:'pg-1',exp:EXP}));
const tg=await tgrant(A.R,{principal:P.support4,key:'tg-1'});
gr.platform_reuses_tenant_key=await refusal(()=>pgrant('plat',A.R,{principal:P.support4,key:'tg-1'}));
const row=(await admin`SELECT g.granted_by=${P.plat} AS by_plat, g.platform_grant_id=${G.plat} AS grant_named, g.granter_authority_grant_id IS NULL AS no_tenant_grant,
  g.authority_decision_id IS NULL AS no_decision, g.suspension_mode, (SELECT version_no FROM sas.support_lifecycle_setting s WHERE s.tenant_id=g.tenant_id AND s.id=g.lifecycle_setting_id) v
  FROM sas.support_grant g WHERE g.id=${g1.support_grant_id}`)[0];
gr.row=row;
gr.access=await accessCode('support',A.R);
gr.access_other_tenant=(await access('support',B.R,B.T)).allowed;
gr.access_other_scope=await accessCode('support',BA.BS);
gr.audited=(await admin`SELECT count(*)::int n FROM sas.support_access_audit WHERE tenant_id=${A.T} AND support_grant_id=${g1.support_grant_id} AND reason_code='ACTIVE_GRANT'`)[0].n;
gr.tenant_branch_still_works=await accessCode('support4',A.R);
results.grant=gr;

// ================= revoke: platform RevokeSupport; mutual revocation =================
const rv={};
rv.reason_missing=await refusal(()=>prevoke('plat',g1.support_grant_id,{reason:''}));
rv.not_in_tenant=await refusal(()=>prevoke('plat',uuid()));
rv.grant_capability_only=await refusal(()=>prevoke('platexp',g1.support_grant_id));
const r1=await prevoke('plat',g1.support_grant_id,{key:'pr-1'});
rv.first_replayed=r1.replayed;
rv.access_after=await accessCode('support',A.R);
rv.replay=(await prevoke('plat',g1.support_grant_id,{key:'pr-1'})).replayed;
rv.replay_other_payload=await refusal(()=>prevoke('plat',g1.support_grant_id,{key:'pr-1',reason:'other'}));
rv.again_new_key=await refusal(()=>prevoke('plat',g1.support_grant_id));
rv.tenant_again=await refusal(()=>trevoke(g1.support_grant_id));
rv.row=(await admin`SELECT cause, platform_grant_id=${G.platRevoke} AS grant_named, authority_decision_id IS NULL AS no_decision, actor_id=${P.plat} AS by_plat
  FROM sas.support_revocation WHERE support_grant_id=${g1.support_grant_id}`)[0];
rv.platform_revokes_tenant_grant=await refusal(()=>prevoke('plat',tg.support_grant_id));
rv.tenant_access_after=await accessCode('support4',A.R);
const g2=await pgrant('plat',A.R,{principal:P.support2});
rv.tenant_revokes_platform_grant=await refusal(()=>trevoke(g2.support_grant_id));
rv.platform_access_after_tenant_revoke=await accessCode('support2',A.R);
rv.tenant_revocation_row=(await admin`SELECT platform_grant_id IS NULL AS tenant_branch, authority_decision_id IS NOT NULL AS decided FROM sas.support_revocation WHERE support_grant_id=${g2.support_grant_id}`)[0];
results.revoke=rv;

// ================= use_time: the platform grant ends; dead marker =================
const ut={};
const short=await tenantGrant(root,'platshort','GrantSupport',A.T,{validTo:new Date(Date.now()+6000)});
const g3=await pgrant('platshort',A.R,{principal:P.support3});
ut.before_expiry=await accessCode('support3',A.R);
await sleep(7000);
ut.after_platform_grant_expiry=await accessCode('support3',A.R);
await tenantGrant(root,'platshort','GrantSupport',A.T);   // a fresh grant to the same holder does not revive the old support grant
ut.regrant_does_not_revive=await accessCode('support3',A.R);
ut.short_grant_named=(await admin`SELECT platform_grant_id=${short} ok FROM sas.support_grant WHERE id=${g3.support_grant_id}`)[0].ok;
const g4=await pgrant('plat',A.R,{principal:P.support3});
ut.new_grant_answers=await accessCode('support3',A.R);
await admin.unsafe(`ALTER ROLE ${PROVISIONER} LOGIN`);
try {
  ut.dead_marker=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m;
  ut.dead_access=await accessCode('support3',A.R);
  ut.dead_grant=await refusal(()=>pgrant('plat',A.R,{principal:P.support2}));
  ut.dead_revoke=await refusal(()=>prevoke('plat',g4.support_grant_id));
  ut.dead_forged_row=await refusal(()=>admin`INSERT INTO sas.support_grant (id,tenant_id,version,created_at,updated_at,support_principal_id,scope_id,consent_evidence_ref,expires_at,state,granted_by,
    granter_authority_grant_id,authority_decision_id,platform_grant_id,idempotency_key,payload_hash,lifecycle_setting_id,suspension_mode)
    SELECT ${uuid()},tenant_id,1,clock_timestamp(),clock_timestamp(),${P.support2},scope_id,consent_evidence_ref,clock_timestamp()+interval '1 hour','ACTIVE',granted_by,NULL,NULL,platform_grant_id,
      'k-forged-dead',payload_hash,lifecycle_setting_id,suspension_mode FROM sas.support_grant WHERE id=${g4.support_grant_id}`);
} finally { await admin.unsafe(`ALTER ROLE ${PROVISIONER} NOLOGIN`); }
ut.marker_restored_access=await accessCode('support3',A.R);
results.use_time=ut;

// ================= site: pause / resume / close =================
const si={};
const S1=await site('one');
const gs=await pgrant('plat',S1.site_scope_id,{principal:P.support2});
si.active=await accessCode('support2',S1.site_scope_id);
await pause(S1.site_id);
si.paused=await accessCode('support2',S1.site_scope_id);
si.grant_on_paused_site=await refusal(()=>pgrant('plat',S1.site_scope_id,{principal:P.support4}));
si.paused_revocations=(await admin`SELECT count(*)::int n FROM sas.support_revocation WHERE support_grant_id=${gs.support_grant_id}`)[0].n;
await resume(S1.site_id);
si.resumed=await accessCode('support2',S1.site_scope_id);
await close(S1.site_id);
si.closed=await accessCode('support2',S1.site_scope_id);
si.close_revocation=(await admin`SELECT cause, platform_grant_id IS NULL AS tenant_decided FROM sas.support_revocation WHERE support_grant_id=${gs.support_grant_id}`)[0];
results.site=si;

// ================= db_guard: every writer =================
const dg={};
const base=(await admin`SELECT * FROM sas.support_grant WHERE id=${g4.support_grant_id}`)[0];
const forge=o=>refusal(()=>admin.begin(async tx=>{await tx`INSERT INTO sas.support_grant ${tx({...base,id:uuid(),idempotency_key:'k-forge-'+uuid().slice(0,8),created_at:new Date(),updated_at:new Date(),
  expires_at:new Date(Date.now()+HOUR),...o})}`;}));
dg.consistent_row=await forge({});                                               // control: accepted
dg.other_tenant_platform_grant=await forge({platform_grant_id:G.other});
dg.platform_wide_grant=await forge({platform_grant_id:G.wide});
dg.holder_mismatch=await forge({granted_by:P.platwide});
dg.revoke_capability_as_grant=await forge({platform_grant_id:G.platRevoke});
const tbase=(await admin`SELECT * FROM sas.support_grant WHERE id=${tg.support_grant_id}`)[0];
dg.both_branches=await forge({granter_authority_grant_id:tbase.granter_authority_grant_id,authority_decision_id:tbase.authority_decision_id});
dg.tenant_row_without_decision=await refusal(()=>admin`INSERT INTO sas.support_grant ${admin({...tbase,id:uuid(),idempotency_key:'k-forge-t',created_at:new Date(),updated_at:new Date(),
  expires_at:new Date(Date.now()+HOUR),authority_decision_id:null})}`);
dg.tenant_row_without_grant=await refusal(()=>admin`INSERT INTO sas.support_grant ${admin({...tbase,id:uuid(),idempotency_key:'k-forge-t2',created_at:new Date(),updated_at:new Date(),
  expires_at:new Date(Date.now()+HOUR),granter_authority_grant_id:null})}`);
const rvBase={id:uuid(),tenant_id:A.T,support_grant_id:g4.support_grant_id,cause:'CONSENT_WITHDRAWN',reason:'forged',cause_event_id:null,lifecycle_setting_id:null,actor_id:P.plat,
  authority_decision_id:null,platform_grant_id:G.platRevoke,revoked_at:new Date(),idempotency_key:'k-forge-r',payload_hash:'0'.repeat(64)};
dg.revocation_wrong_capability=await refusal(()=>admin`INSERT INTO sas.support_revocation ${admin({...rvBase,id:uuid(),platform_grant_id:G.plat,revoked_at:new Date()})}`);
dg.revocation_site_cause=await refusal(()=>admin`INSERT INTO sas.support_revocation ${admin({...rvBase,id:uuid(),cause:'SITE_CLOSED',reason:null,idempotency_key:null,payload_hash:null,cause_event_id:uuid(),revoked_at:new Date()})}`);
dg.revocation_branch_check=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='sas.support_revocation'::regclass AND conname='support_revocation_one_branch'`)[0].d;
dg.revocation_neither_branch=await refusal(()=>admin`INSERT INTO sas.support_revocation ${admin({...rvBase,id:uuid(),platform_grant_id:null,revoked_at:new Date()})}`);
dg.update_grant=await code(()=>admin`UPDATE sas.support_grant SET platform_grant_id=NULL WHERE id=${g4.support_grant_id}`);
dg.delete_revocation=await code(()=>admin`DELETE FROM sas.support_revocation WHERE support_grant_id=${g1.support_grant_id}`);
results.db_guard=dg;

// ================= roles =================
const FNS=['api.platform_grant_support(text,uuid,uuid,uuid,timestamptz,uuid,text)','api.platform_revoke_support(text,uuid,uuid,text,text)','api.support_access(text,uuid,uuid,text)'];
const INTERNAL=['api._synthetic_platform_actor(text,text,uuid)','sas.require_platform_support_branch()','sas.synthetic_platform_grant_current(uuid,uuid,text,uuid,timestamptz)'];
const ro={};
for(const r of ['c10_app_writer','c10_app_reader']){
  ro[r]={public_functions:(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
    internal:(await admin`SELECT count(*)::int n FROM unnest(${INTERNAL}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
    tables:(await admin`SELECT count(*)::int n FROM unnest(ARRAY['sas.support_grant','sas.support_revocation','sas.platform_authority_grant']) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
      WHERE has_table_privilege(${r},t,p)`)[0].n};
}
ro.writer_reads_table=await code(()=>w`SELECT count(*) FROM sas.support_grant`);
ro.definer_owned=(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
  WHERE pg_get_userbyid(p.proowner)='c10_definer' AND p.prosecdef AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
ro.security_definer_outside_api=(await admin`SELECT array_agg(n.nspname||'.'||p.proname ORDER BY n.nspname||'.'||p.proname) f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname<>'api'`)[0].f;
ro.forced_rls=(await admin`SELECT count(*)::int n FROM pg_class WHERE oid IN ('sas.support_grant'::regclass,'sas.support_revocation'::regclass) AND relrowsecurity AND relforcerowsecurity`)[0].n;
results.roles=ro;
results.audit_codes=(await admin`SELECT array_agg(DISTINCT reason_code ORDER BY reason_code) c FROM sas.support_access_audit WHERE tenant_id=${A.T}`)[0].c;
} finally {
  await w.end();await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});await admin.end();
}
console.log(JSON.stringify(results));
// Fail loudly on the load-bearing outcomes (the full JSON above is the receipt; this only guards a silent regression).
const H42='42501:authority held',get=p=>p.split('.').reduce((o,k)=>o?.[k],results);
const EXPECT=[['unarmed.platform_grant',H42],['unarmed.platform_revoke',H42],['authority.uniform',[H42]],
  ['not_configured.platform_grant','23514:support_lifecycle_not_configured'],
  ['grant.row',{by_plat:true,grant_named:true,no_tenant_grant:true,no_decision:true,suspension_mode:'REVERSIBLE',v:1}],['grant.access','ACTIVE_GRANT'],
  ['grant.access_other_tenant',false],['grant.self_grant','23514:support_self_grant'],['grant.scope_of_other_tenant','23503:support_scope_not_current_in_tenant'],
  ['grant.consent_of_other_tenant','23503:evidence_reference_not_in_tenant'],['grant.tenant_branch_still_works','ACTIVE_GRANT'],
  ['revoke.access_after','REVOKED'],['revoke.row',{cause:'CONSENT_WITHDRAWN',grant_named:true,no_decision:true,by_plat:true}],
  ['revoke.platform_revokes_tenant_grant','OK'],['revoke.tenant_revokes_platform_grant','OK'],['revoke.platform_access_after_tenant_revoke','REVOKED'],
  ['use_time.before_expiry','ACTIVE_GRANT'],['use_time.after_platform_grant_expiry','GRANTER_AUTHORITY_ENDED'],['use_time.regrant_does_not_revive','GRANTER_AUTHORITY_ENDED'],
  ['use_time.dead_access','GRANTER_AUTHORITY_ENDED'],['use_time.dead_grant',H42],['use_time.dead_revoke',H42],
  ['use_time.dead_forged_row','23514:a platform-branch support record needs the current synthetic platform GrantSupport grant for this tenant'],
  ['site.paused','SITE_PAUSED'],['site.resumed','ACTIVE_GRANT'],['site.closed','REVOKED'],['site.close_revocation',{cause:'SITE_CLOSED',tenant_decided:true}],
  ['db_guard.consistent_row','OK'],['db_guard.other_tenant_platform_grant',s=>s.startsWith('23514:a platform-branch')],['db_guard.platform_wide_grant',s=>s.startsWith('23514:a platform-branch')],
  ['db_guard.holder_mismatch',s=>s.startsWith('23514:a platform-branch')],['db_guard.tenant_row_without_decision',s=>s.includes('support_grant_one_branch')],
  ['db_guard.revocation_neither_branch',s=>s.includes('support_revocation_one_branch')],
  ['roles.c10_app_writer',{public_functions:3,internal:0,tables:0}],['roles.c10_app_reader',{public_functions:0,internal:0,tables:0}],['roles.definer_owned',3],['roles.forced_rls',2],
  ['roles.security_definer_outside_api',['pol.require_enforcement_current','pol.require_settings_audit','pol.require_settings_audit_matches']]];
const bad=EXPECT.filter(([p,v])=>typeof v==='function'?!v(String(get(p))):JSON.stringify(get(p))!==JSON.stringify(v));
if(bad.length){console.error('UNEXPECTED: '+JSON.stringify(bad.map(([p,v])=>({path:p,expected:typeof v==='function'?'predicate':v,got:get(p)}))));process.exitCode=1;}
