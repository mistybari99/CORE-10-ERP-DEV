// M042 (migration 042; Owner record CR-B02-LEAD-01-OWNER-APPROVAL-M042-M047-RECORD-01, 2026-12-06) on real PostgreSQL through an ACTUAL restricted
// LOGIN role. One fixture per branch and per switch of D1 SUPPORT_LIFECYCLE.suspension_mode, and the RevokeSupport / CloseSite contract:
//   not_configured  no mode configured: GrantSupport refused; a configuration request needs the review route of a policy in force
//   configure       request -> independent review (quorum from the route policy) -> apply by the requester; every refusal branch
//   db_guard        every writer: a version only from its own approved, unused, non-stale request; a grant binds the version in force; append-only
//   reversible      REVERSIBLE: a pause withholds access (SITE_PAUSED), no revocation, no new grant on the paused site; resume restores access
//   switch          REVERSIBLE -> TERMINAL: new grants bind TERMINAL, the open grant keeps REVERSIBLE; a pause revokes only the TERMINAL grant
//                   (SITE_PAUSED, version recorded) and resume revives nothing for it
//   legacy          a grant made before 042 (no bound mode) follows REVERSIBLE under a TERMINAL configuration
//   revoke          RevokeSupport: explicit, immediate (waits for no in-flight reader, blocks later ones until commit), final, idempotent, audited
//   close           CloseSite from ACTIVE and from PAUSED: terminal, SITE scope ended and final, grants revoked (SITE_CLOSED), business scope closable
//   roles           application roles: execute only the public writers; no table privilege; SECURITY DEFINER census
// SYNTHETIC principals, tenants and evidence in a throwaway DB. Usage: node tests/b02-support-site-close-postgres.mjs local <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {seedPlan,world,DAY,decideFor} from './lib-settings-flow.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const NAMES=['maker','owner','req','sign','rev1','rev2','rev3','publisher','adopter','admin2','support','support2','support3','staff','outsider'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const {seedEvidence}=makeFixtures(admin,P.maker);
const run=uuid().slice(0,8),W='c10_sc_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k,S=k=>'synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
// SQLSTATE plus the exact refusal text, so a different 23514 cannot pass for the one under test.
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const code=async f=>(await refusal(f)).split(':')[0];
const live=()=>new Date(Date.now()-20);
const settle=()=>sleep(80);   // an event never takes effect before the previous one was observed
const results={};

try {
await seedPlan(admin,P,PLAN);
const A=await world(admin,P,PLAN,'sc',NAMES.filter(n=>n!=='maker'&&n!=='outsider'));
const B=await world(admin,P,PLAN,'other',['owner']);                       // another tenant (cross-tenant refusals)
const H=supportHarness({admin,rt,service,seedEvidence,tok,P,A});
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),'synthetic-sc',
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
    parameters:{profile_key:'synthetic-sc',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
// Legal entity, business and BUSINESS scope (same fixture shape as tests/b02-exit-postgres.mjs; all guards on).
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
const BA=await business(A,'sc-a'),BZ=await business(A,'sc-z');
for(const a of ['CreateSite','PauseSite','ResumeSite','CloseSite','GrantSupport','RevokeSupport'])await H.grant('owner',a);
await H.grant('admin2','GrantSupport');await H.grant('admin2','ConfigureSupportLifecycle');
for(const a of ['GrantSupport','ConfigureSupportLifecycle','RevokeSupport'])await B.grant('owner',a);
const old=new Date(Date.now()-3600_000);
const ev={plan:await seedEvidence(A.T,A.R,old,{key:'sc-plan'}),review:await seedEvidence(A.T,A.R,old,{key:'sc-review',body:'{"review":true}'}),
  recon:await seedEvidence(A.T,A.R,old,{key:'sc-recon',body:'{"recon":true}'}),consent:await seedEvidence(A.T,A.R,old,{key:'sc-consent',body:'{"consent":true}'}),
  foreign:await seedEvidence(B.T,B.R,old,{key:'other-consent'})};
let nk=0;const key=t=>`k-${t}-${++nk}`;
const site=async(tag,b=BA.B)=>(await w`SELECT * FROM api.create_site(${S('owner')},${A.T},${A.R},${b},${'Synthetic '+tag},'SHOP',${live()},${'S-'+tag},${key('site-'+tag)})`)[0];
const version=async s=>Number((await admin`SELECT coalesce(max(seq),0) v FROM org.site_lifecycle WHERE tenant_id=${A.T} AND site_id=${s}`)[0].v);
const pause=async(s,o={})=>{await settle();return w`SELECT * FROM api.pause_site(${S(o.who??'owner')},${A.T},${A.R},${s},'Stock count',${live()},${ev.plan.artifact},${o.key??key('pause')})`;};
const resume=async(s,o={})=>{await settle();return w`SELECT * FROM api.resume_site(${S(o.who??'owner')},${A.T},${A.R},${s},${live()},${[ev.recon.artifact]},${ev.review.artifact},${o.v??await version(s)},${o.key??key('resume')})`;};
const close=async(s,o={})=>{if(!o.at)await settle();return w`SELECT * FROM api.close_site(${S(o.who??'owner')},${A.T},${A.R},${s},${o.at??live()},${'reason' in o?o.reason:'Lease ended'},${'review' in o?o.review:ev.review.artifact},
  ${'recon' in o?o.recon:[ev.recon.artifact]},${'v' in o?o.v:await version(s)},${o.key??key('close')})`;};
const grant=(scope,o={})=>w`SELECT * FROM api.grant_support(${S(o.who??'owner')},${o.T??A.T},${o.R??A.R},${o.principal??P.support},${scope},${o.exp??new Date(Date.now()+3600_000)},
  ${o.consent??ev.consent.artifact},${o.key??key('grant')})`;
const access=async(who,scope,T=A.T)=>(await w`SELECT * FROM api.support_access(${S(who)},${T},${scope},'diagnose a sync issue')`)[0];
const lastAudit=async()=>(await admin`SELECT reason_code FROM sas.support_access_audit WHERE tenant_id=${A.T} ORDER BY observed_at DESC LIMIT 1`)[0].reason_code;
const accessCode=async(who,scope)=>{const r=await access(who,scope);return r.allowed?'ACTIVE_GRANT':await lastAudit();};
const bound=async g=>(await admin`SELECT suspension_mode m, (SELECT version_no FROM sas.support_lifecycle_setting s WHERE s.tenant_id=g.tenant_id AND s.id=g.lifecycle_setting_id) v
  FROM sas.support_grant g WHERE g.id=${g}`)[0];
const revocation=async g=>(await admin`SELECT r.cause, (SELECT version_no FROM sas.support_lifecycle_setting s WHERE s.tenant_id=r.tenant_id AND s.id=r.lifecycle_setting_id) v,
  (SELECT kind FROM org.site_lifecycle l WHERE l.tenant_id=r.tenant_id AND l.id=r.cause_event_id) event FROM sas.support_revocation r WHERE r.support_grant_id=${g}`)[0]??null;
const lifecycleRead=async(k='owner')=>rt.life.supportLifecycle(tok(k),A.T,A.R);
const request=(mode,o={})=>rt.life.requestSupportLifecycle({authorization:tok(o.who??'owner'),tenantId:o.T??A.T,scopeId:o.R??A.R,mode,reviewUntil:new Date(Date.now()+DAY),...(o.quorum?{quorum:o.quorum}:{})});
const apply=(requestId,o={})=>rt.life.applySupportLifecycle({authorization:tok(o.who??'owner'),tenantId:A.T,scopeId:A.R,requestId});

// ================= not_configured: no default =================
const S1=await site('one');
const nc={};
await H.grant('owner','ConfigureSupportLifecycle');
nc.read_current=(await lifecycleRead()).current;
nc.grant_tenant_root=await refusal(()=>grant(A.R));
nc.grant_site=await refusal(()=>grant(S1.site_scope_id));
nc.request_without_route_policy=await refusal(()=>request('REVERSIBLE'));
nc.other_tenant_grant=await refusal(()=>grant(B.R,{T:B.T,R:B.R,consent:ev.foreign.artifact}));
results.not_configured=nc;

// ================= configure: request -> independent review -> apply =================
const route=await H.routePolicy({quorum:2});
await H.grant('owner','ReviewAction');await H.grant('admin2','ReviewAction');   // the requesters may review others' requests, never their own
const cf={route_quorum:route.quorum};
cf.mode_invalid=await refusal(()=>w`SELECT * FROM api.request_support_lifecycle(${S('owner')},${A.T},${A.R},'SOMETIMES',${new Date(Date.now()+DAY)},NULL)`);
cf.mode_null=await refusal(()=>w`SELECT * FROM api.request_support_lifecycle(${S('owner')},${A.T},${A.R},NULL,${new Date(Date.now()+DAY)},NULL)`);
cf.business_scope=await refusal(()=>w`SELECT * FROM api.request_support_lifecycle(${S('owner')},${A.T},${BA.BS},'REVERSIBLE',${new Date(Date.now()+DAY)},NULL)`);
cf.no_authority=await refusal(()=>request('REVERSIBLE',{who:'staff'}));
cf.unknown_subject=await refusal(()=>w`SELECT * FROM api.request_support_lifecycle('synthetic-nobody',${A.T},${A.R},'REVERSIBLE',${new Date(Date.now()+DAY)},NULL)`);
cf.stated_quorum_other=await refusal(()=>request('REVERSIBLE',{quorum:1}));
cf.stated_quorum_equal=await code(()=>request('TERMINAL',{quorum:2}));
const pendingTerminal=(await lifecycleRead()).requests.find(r=>r.mode==='TERMINAL');   // left open: approved later, then stale
const rq=await request('REVERSIBLE');
cf.required=(await admin`SELECT required_reviewer_count::int n FROM pol.approval_stage_assignment WHERE request_id=${rq.requestId}`)[0].n;
cf.payload_keys=Object.keys((await admin`SELECT payload FROM pol.action_request WHERE id=${rq.requestId}`)[0].payload).sort();
cf.requester_votes=await refusal(()=>H.vote('owner',rq.requestId));
cf.apply_before_approval=await refusal(()=>apply(rq.requestId));
cf.one_vote=(await H.vote('rev1',rq.requestId)).requestState;
cf.same_reviewer_twice=await code(()=>H.vote('rev1',rq.requestId));
cf.two_votes=(await H.vote('rev2',rq.requestId)).requestState;
cf.apply_by_other_configurer=await refusal(()=>apply(rq.requestId,{who:'admin2'}));
cf.apply_without_authority=await refusal(()=>apply(rq.requestId,{who:'staff'}));
cf.apply_other_tenant=await refusal(()=>rt.life.applySupportLifecycle({authorization:tok('owner'),tenantId:B.T,scopeId:B.R,requestId:rq.requestId}));
const v1=await apply(rq.requestId);
cf.applied={version_no:v1.versionNo,mode:v1.mode};
cf.apply_again=await refusal(()=>apply(rq.requestId));
cf.request_unchanged=await refusal(()=>request('REVERSIBLE'));
const r1=await lifecycleRead();
cf.read={current:{version_no:r1.current.versionNo,mode:r1.current.mode},versions:r1.versions.length,open_requests:r1.requests.map(r=>[r.mode,r.state])};
cf.read_by_reviewer=(await lifecycleRead('rev1')).current.mode;
cf.read_without_authority=await code(()=>lifecycleRead('support'));
results.configure=cf;

// ================= db_guard: every writer =================
const dg={};
const setting1=(await admin`SELECT * FROM sas.support_lifecycle_setting WHERE tenant_id=${A.T} AND version_no=1`)[0];
// A direct row that the trigger ACCEPTS (proved by inserting it and rolling back), then one condition changed per case, so each refusal
// is that condition's own. gq: approved TERMINAL request extending v1; gq2: same payload with one vote only; gw: approved, window closed.
const gq=await request('TERMINAL');await H.vote('rev1',gq.requestId);await H.vote('rev2',gq.requestId);
const gq2=await request('TERMINAL');await H.vote('rev1',gq2.requestId);
const gwUntil=new Date(Date.now()+4000);
const gw=await rt.life.requestSupportLifecycle({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,mode:'TERMINAL',reviewUntil:gwUntil});
await H.vote('rev1',gw.requestId);await H.vote('rev2',gw.requestId);
const approvalOf=async id=>(await admin`SELECT id FROM pol.review_decision WHERE request_id=${id} AND decision='APPROVE' ORDER BY reviewed_at DESC, version DESC LIMIT 1`)[0].id;
const decide=decideFor(admin,A,P);
const ROLLBACK=new Error('rollback');
const directRow=over=>refusal(()=>admin.begin(async tx=>{
  const [{t}]=await tx`SELECT clock_timestamp() t`;
  await tx`INSERT INTO sas.support_lifecycle_setting ${tx({id:uuid(),tenant_id:A.T,scope_id:A.R,version_no:2,suspension_mode:'TERMINAL',supersedes_id:setting1.id,
    request_id:gq.requestId,approval_id:await approvalOf(gq.requestId),actor_id:P.owner,authority_decision_id:setting1.authority_decision_id,effective_from:t,...over})}`;
  throw ROLLBACK;}).catch(e=>{if(e===ROLLBACK)return 'ACCEPTED_THEN_ROLLED_BACK';throw e;}));
dg.direct_row_baseline=await directRow({});
dg.direct_insert_unapproved_request=await directRow({request_id:gq2.requestId,approval_id:await approvalOf(gq2.requestId)});
dg.direct_insert_approval_of_other_request=await directRow({approval_id:setting1.approval_id});
// a used request names the version it extended, so it can never extend a newer one (UNIQUE (tenant_id, request_id) also holds)
dg.direct_insert_reused_request=await directRow({request_id:setting1.request_id,approval_id:setting1.approval_id});
dg.direct_insert_other_actor=await directRow({actor_id:P.admin2,authority_decision_id:await decide('admin2','ConfigureSupportLifecycle')});
dg.direct_insert_other_action_decision=await directRow({authority_decision_id:await decide('owner','ReviewAction')});
dg.direct_insert_payload_mismatch=await directRow({suspension_mode:'REVERSIBLE'});
dg.direct_insert_version_gap=await directRow({version_no:3});
while(Date.now()<gwUntil.getTime()+300)await sleep(100);
dg.apply_after_review_window=await refusal(()=>apply(gw.requestId));
dg.direct_insert_after_review_window=await directRow({request_id:gw.requestId,approval_id:await approvalOf(gw.requestId)});
dg.update=await code(()=>admin`UPDATE sas.support_lifecycle_setting SET suspension_mode='TERMINAL'`);
dg.delete=await code(()=>admin`DELETE FROM sas.support_lifecycle_setting`);
dg.truncate=await code(()=>admin`TRUNCATE sas.support_lifecycle_setting`);
dg.request_payload_extra_key=await refusal(()=>admin.begin(async tx=>{
  const r=(await tx`SELECT * FROM pol.action_request WHERE id=${rq.requestId}`)[0];
  const at=new Date();   // one instant for both columns (a new request must have updated_at = created_at)
  await tx`INSERT INTO pol.action_request ${tx({...r,id:uuid(),payload:{...r.payload,extra:true},state:'SUBMITTED',created_at:at,updated_at:at,version:1})}`;}));
const gV1=(await grant(A.R,{key:'k-root-v1'}))[0];
dg.grant_bound=await bound(gV1.support_grant_id);
dg.direct_grant_unbound=await refusal(()=>admin.begin(async tx=>{const g=(await tx`SELECT * FROM sas.support_grant WHERE id=${gV1.support_grant_id}`)[0];
  const at=new Date();await tx`INSERT INTO sas.support_grant ${tx({...g,id:uuid(),idempotency_key:'k-forged',lifecycle_setting_id:null,suspension_mode:null,created_at:at,updated_at:at,expires_at:new Date(Date.now()+3600_000)})}`;}));
dg.direct_grant_wrong_mode=await refusal(()=>admin.begin(async tx=>{const g=(await tx`SELECT * FROM sas.support_grant WHERE id=${gV1.support_grant_id}`)[0];
  const at=new Date();await tx`INSERT INTO sas.support_grant ${tx({...g,id:uuid(),idempotency_key:'k-forged2',suspension_mode:'TERMINAL',created_at:at,updated_at:at,expires_at:new Date(Date.now()+3600_000)})}`;}));
results.db_guard=dg;

// ================= reversible: pause withholds, resume restores =================
const rv={};
const gS1=(await grant(S1.site_scope_id))[0];
rv.bound=await bound(gS1.support_grant_id);
rv.before=await accessCode('support',S1.site_scope_id);
rv.pause=(await pause(S1.site_id))[0].state;
rv.revoked_by_pause=await revocation(gS1.support_grant_id);
rv.while_paused=await accessCode('support',S1.site_scope_id);
rv.grant_on_paused_site=await refusal(()=>grant(S1.site_scope_id,{principal:P.support2}));
rv.resume=(await resume(S1.site_id))[0].state;
rv.after_resume=await accessCode('support',S1.site_scope_id);
results.reversible=rv;

// ================= switch: REVERSIBLE -> TERMINAL =================
const sw={};
const S2=await site('two');
const gR=(await grant(S2.site_scope_id))[0];                                  // open grant made under REVERSIBLE (v1)
// The TERMINAL request opened before v1 was applied names no prior version: approved now, it is stale and can never be applied.
await H.vote('rev1',pendingTerminal.requestId);await H.vote('rev2',pendingTerminal.requestId);
sw.stale_request=await refusal(()=>apply(pendingTerminal.requestId));
const rqT=await request('TERMINAL',{who:'admin2'});
sw.requester_cannot_review=await code(()=>H.vote('admin2',rqT.requestId));
sw.reviewer_without_authority=await code(()=>H.vote('rev3',rqT.requestId));
await H.vote('rev1',rqT.requestId);await H.vote('rev2',rqT.requestId);
const v2=await apply(rqT.requestId,{who:'admin2'});
sw.applied={version_no:v2.versionNo,mode:v2.mode};
const gT=(await grant(S2.site_scope_id,{principal:P.support2}))[0];
sw.open_grant_keeps=await bound(gR.support_grant_id);
sw.new_grant_binds=await bound(gT.support_grant_id);
sw.before_pause={reversible:await accessCode('support',S2.site_scope_id),terminal:await accessCode('support2',S2.site_scope_id)};
await pause(S2.site_id);
sw.revocations={reversible:await revocation(gR.support_grant_id),terminal:await revocation(gT.support_grant_id)};
sw.while_paused={reversible:await accessCode('support',S2.site_scope_id),terminal:await accessCode('support2',S2.site_scope_id)};
await resume(S2.site_id);
sw.after_resume={reversible:await accessCode('support',S2.site_scope_id),terminal:await accessCode('support2',S2.site_scope_id)};
sw.regrant_after_terminal=(await bound((await grant(S2.site_scope_id,{principal:P.support2}))[0].support_grant_id));
sw.regrant_access=await accessCode('support2',S2.site_scope_id);
results.switch=sw;

// ================= legacy: a grant made before 042 carries no mode and follows REVERSIBLE =================
const lg={};
const S3=await site('three');
const legacyId=uuid();
await admin.begin(async tx=>{   // a pre-042 row exactly as 038 wrote it (no mode columns): only the 042 binding trigger is lifted for this one insert
  const g=(await tx`SELECT * FROM sas.support_grant WHERE id=${gR.support_grant_id}`)[0];
  await tx`ALTER TABLE sas.support_grant DISABLE TRIGGER support_grant_lifecycle`;
  await tx`INSERT INTO sas.support_grant ${tx({...g,id:legacyId,scope_id:S3.site_scope_id,support_principal_id:P.support3,idempotency_key:'k-legacy',lifecycle_setting_id:null,suspension_mode:null,
    created_at:new Date(),updated_at:new Date(),expires_at:new Date(Date.now()+3600_000)})}`;
  await tx`ALTER TABLE sas.support_grant ENABLE TRIGGER support_grant_lifecycle`;
});
lg.configured_mode=(await lifecycleRead()).current.mode;
lg.bound=await bound(legacyId);
lg.before=await accessCode('support3',S3.site_scope_id);
await pause(S3.site_id);
lg.revoked_by_pause=await revocation(legacyId);
lg.while_paused=await accessCode('support3',S3.site_scope_id);
await resume(S3.site_id);
lg.after_resume=await accessCode('support3',S3.site_scope_id);
results.legacy=lg;

// ================= revoke: explicit, immediate, final =================
const rk={};
const revoke=(g,o={})=>w`SELECT * FROM api.revoke_support(${S(o.who??'owner')},${o.T??A.T},${o.R??A.R},${g},${'reason' in o?o.reason:'Consent withdrawn'},${o.key??'k-revoke-1'})`;
rk.no_authority=await refusal(()=>revoke(gS1.support_grant_id,{who:'staff'}));
rk.reason_required=await refusal(()=>revoke(gS1.support_grant_id,{reason:'',key:'k-revoke-empty'}));
rk.other_tenant_grant=await refusal(()=>revoke(gS1.support_grant_id,{who:'owner',T:B.T,R:B.R,key:'k-revoke-b'}));
rk.unknown_grant=await refusal(()=>revoke(uuid(),{key:'k-revoke-unknown'}));
// Immediate: an open revocation holds the exclusive barrier; a support access started meanwhile waits and then sees it.
const holder=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
let reader;
await holder.begin(async tx=>{
  await tx`SELECT * FROM api.revoke_support(${S('owner')},${A.T},${A.R},${gS1.support_grant_id},'Consent withdrawn','k-revoke-1')`;
  let done=false;reader=access('support',S1.site_scope_id).then(r=>{done=true;return r;});
  await sleep(400);rk.reader_waited_for_commit=!done;
});
await holder.end();
rk.reader_after_commit=(await reader).allowed===false?await lastAudit():'ACTIVE_GRANT';
rk.replay=(await revoke(gS1.support_grant_id))[0].replayed;
await H.grant('admin2','RevokeSupport');
rk.replay_other_actor=await refusal(()=>revoke(gS1.support_grant_id,{who:'admin2'}));
rk.replay_other_payload=await refusal(()=>revoke(gS1.support_grant_id,{reason:'Something else'}));
rk.already_revoked=await refusal(()=>revoke(gS1.support_grant_id,{key:'k-revoke-2'}));
rk.cause=(await revocation(gS1.support_grant_id)).cause;
await pause(S1.site_id);await resume(S1.site_id);
rk.after_pause_resume=await accessCode('support',S1.site_scope_id);
rk.history_append_only={update:await code(()=>admin`UPDATE sas.support_revocation SET reason='x'`),delete:await code(()=>admin`DELETE FROM sas.support_revocation`),
  truncate:await code(()=>admin`TRUNCATE sas.support_revocation`)};
results.revoke=rk;

// ================= close: terminal; scope ended and final; grants revoked =================
const cl={};
// Switch back TERMINAL -> REVERSIBLE: grants made from now on bind REVERSIBLE again; the TERMINAL grants made under v2 keep TERMINAL.
const v3=await H.configure('REVERSIBLE');
cl.switch_back={version_no:v3.versionNo,mode:v3.mode};
const S4=await site('four'),S5=await site('five',BZ.B);
const g4=(await grant(S4.site_scope_id))[0],g5=(await grant(S5.site_scope_id,{principal:P.support2}))[0];
cl.no_authority=await refusal(()=>close(S4.site_id,{who:'staff'}));
cl.version_required=await refusal(()=>close(S4.site_id,{v:null}));
cl.version_conflict=await refusal(()=>close(S4.site_id,{v:5}));
cl.reason_required=await refusal(()=>close(S4.site_id,{reason:null}));
cl.review_required=await refusal(()=>close(S4.site_id,{review:null}));
cl.reconciliation_required=await refusal(()=>close(S4.site_id,{recon:[]}));
cl.foreign_review=await refusal(()=>close(S4.site_id,{review:ev.foreign.artifact}));
cl.not_live=await refusal(()=>close(S4.site_id,{at:new Date(Date.now()-60_000)}));
const at4=live();
cl.from_active=(await close(S4.site_id,{key:'k-close-4',at:at4,v:0}))[0].state;
cl.replay=(await close(S4.site_id,{key:'k-close-4',at:at4,v:0}))[0].replayed;
cl.state=(await admin`SELECT org.site_state(${A.T},${S4.site_id},clock_timestamp()) s`)[0].s;
cl.scope_ended=(await admin`SELECT valid_to IS NOT NULL AND valid_to<=clock_timestamp() e FROM iam.scope_registry WHERE id=${S4.site_scope_id}`)[0].e;
cl.grant_revoked=await revocation(g4.support_grant_id);
cl.access_after_close=await accessCode('support',S4.site_scope_id);
cl.pause_after_close=await refusal(()=>pause(S4.site_id));
cl.resume_after_close=await refusal(()=>resume(S4.site_id));
cl.close_again=await refusal(()=>close(S4.site_id));
cl.grant_on_closed_site=await refusal(()=>grant(S4.site_scope_id,{principal:P.support3}));
cl.reextend_scope=await refusal(()=>admin`UPDATE iam.scope_registry SET valid_to=NULL WHERE id=${S4.site_scope_id}`);
cl.delete_scope=await refusal(()=>admin`DELETE FROM iam.scope_registry WHERE id=${S4.site_scope_id}`);
cl.new_scope_for_closed_site=await refusal(()=>admin.begin(async tx=>{const r=(await tx`SELECT * FROM iam.scope_registry WHERE id=${S4.site_scope_id}`)[0];
  await tx`INSERT INTO iam.scope_registry ${tx({...r,id:uuid(),valid_from:new Date(),valid_to:null})}`;}));
cl.definer_ends_business_scope_rows=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;
  return String((await tx`UPDATE iam.scope_registry SET valid_to=now() WHERE id=${BA.BS} RETURNING id`).length);}));
// From PAUSED (business BZ's only site): afterwards the BUSINESS scope can be closed, which an open site would forbid.
cl.business_close_with_open_site=await code(()=>admin`UPDATE iam.scope_registry SET valid_to=clock_timestamp() WHERE id=${BZ.BS}`);
await pause(S5.site_id);
cl.paused_grant_kept=await revocation(g5.support_grant_id);
cl.paused_access=await accessCode('support2',S5.site_scope_id);
cl.from_paused=(await close(S5.site_id))[0].state;
cl.paused_grant_revoked=await revocation(g5.support_grant_id);
cl.business_close_after_site_closed=await code(()=>admin`UPDATE iam.scope_registry SET valid_to=clock_timestamp() WHERE id=${BZ.BS}`);
cl.history_append_only=await code(()=>admin`UPDATE org.site_lifecycle SET reason='x' WHERE site_id=${S4.site_id}`);
results.close=cl;

// ================= roles =================
const FNS=['api.close_site(text,uuid,uuid,uuid,timestamptz,text,uuid,uuid[],integer,text)','api.revoke_support(text,uuid,uuid,uuid,text,text)',
  'api.request_support_lifecycle(text,uuid,uuid,text,timestamptz,integer)','api.apply_support_lifecycle(text,uuid,uuid,uuid)','api.support_lifecycle(text,uuid,uuid)'];
const INTERNAL=['api._revoke_site_support(uuid,uuid,text,uuid,uuid,uuid,timestamptz)','sas.support_lifecycle_at(uuid,timestamptz)'];
const ro={};
for(const r of ['c10_app_writer','c10_app_reader']){
  ro[r]={public_writers:(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
    internal:(await admin`SELECT count(*)::int n FROM unnest(${INTERNAL}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
    tables:(await admin`SELECT count(*)::int n FROM unnest(ARRAY['sas.support_lifecycle_setting','sas.support_revocation']) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
      WHERE has_table_privilege(${r},t,p)`)[0].n};
}
ro.writer_reads_table=await code(()=>w`SELECT count(*) FROM sas.support_revocation`);
ro.definer_owned=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,INTERNAL[0]]}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure WHERE pg_get_userbyid(p.proowner)='c10_definer' AND p.prosecdef`)[0].n;
ro.security_definer_outside_api=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname<>'api'`)[0].n;
ro.forced_rls=(await admin`SELECT count(*)::int n FROM pg_class WHERE oid IN ('sas.support_lifecycle_setting'::regclass,'sas.support_revocation'::regclass) AND relrowsecurity AND relforcerowsecurity`)[0].n;
results.roles=ro;
results.audit_codes=(await admin`SELECT array_agg(DISTINCT reason_code ORDER BY reason_code) c FROM sas.support_access_audit WHERE tenant_id=${A.T}`)[0].c;
} finally {
  await w.end();await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});await admin.end();
}
console.log(JSON.stringify(results));
