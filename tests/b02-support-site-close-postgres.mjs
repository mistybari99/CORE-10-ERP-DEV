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
// Platform mode (M047, migration 047 DRAFT; see platformSuite at the end): node tests/b02-support-site-close-postgres.mjs platform <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {seedPlan,world,DAY,decideFor} from './lib-settings-flow.mjs';
import {supportHarness,fixtureSubscription} from './b02-synthetic-harness.mjs';
import {provisionIsolation,syntheticRoot,ceremonyRoot,platformGrant,PROVISIONER} from './lib-synthetic-root.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(!['local','platform'].includes(mode)||!socketDir||!database)throw new Error('usage: local|platform <socket-dir> <database>');
if(mode==='platform'){await platformSuite(socketDir,database);await new Promise(r=>process.stdout.write('',r));process.exit(process.exitCode??0);}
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
  // 038 minted a decision of its own for every grant (047: one support grant per decision): the same owner's GrantSupport decision, made now
  const d=(await tx`SELECT * FROM iam.scope_decision WHERE id=${g.authority_decision_id}`)[0],at=new Date();
  const [{id:legacyDecision}]=await tx`INSERT INTO iam.scope_decision ${tx({...d,id:uuid(),created_at:at,updated_at:at,decided_at:at})} RETURNING id`;
  await tx`ALTER TABLE sas.support_grant DISABLE TRIGGER support_grant_lifecycle`;
  await tx`INSERT INTO sas.support_grant ${tx({...g,id:legacyId,authority_decision_id:legacyDecision,scope_id:S3.site_scope_id,support_principal_id:P.support3,idempotency_key:'k-legacy',lifecycle_setting_id:null,suspension_mode:null,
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

// ===================================================================================================================================
// M047 (migration 047, DRAFT) platform mode: node tests/b02-support-site-close-postgres.mjs platform <unix-socket-dir> <database>
// On real PostgreSQL through an ACTUAL restricted LOGIN role (member of c10_app_writer): the platform-owner branch of GrantSupport /
// RevokeSupport under SYNTHETIC platform root trust only, consented by the tenant. Requires a FRESH, UNARMED database with 001-047.
//   unarmed       no M039 marker (Protected DEV / production shape): operational root trust and an operational tenant-scoped platform grant
//                 confer nothing; a forged platform-branch row is refused
//   authority     uniform refusal: PLATFORM-wide grant, another tenant's grant, unknown tenant, expired grant, tenant administrator, root,
//                 unknown subject -> the identical 42501, judged before anything about the tenant is read
//   not_configured D1 SUPPORT_LIFECYCLE has no default: the platform branch is refused like the tenant branch
//   consent       the tenant's consent (GrantSupport at the tenant root is the consenting authority): ceiling <= 72 h, idempotent, withdrawable
//                 while unused, nothing for anyone else
//   grant         the 042 floors on the platform branch; the grant cites a consent of THIS tenant for exactly this principal and scope,
//                 expires within its ceiling, consumes it once; a plan artifact, a withdrawn, used, expired or self-issued consent is refused
//   revoke        platform RevokeSupport (cause PLATFORM_REVOKED): explicit, immediate, final, idempotent; mutual revocation with the tenant branch
//   reader        api.support_grants: a GrantSupport / RevokeSupport holder at the tenant root lists both branches and the consents
//   issuer        a consent stands only while its issuer's exact GrantSupport authority grant is current: no grant on it afterwards, a grant
//                 made on it stops answering (CONSENT_AUTHORITY_ENDED), the reader shows ISSUER_AUTHORITY_ENDED; the tenant consents again
//   use_time      the platform grant ends (expiry) -> GRANTER_AUTHORITY_ENDED, never revived by a re-grant; dead marker -> no answer
//   site          PAUSE (REVERSIBLE) withholds, RESUME restores, CLOSE revokes platform-branch grants (SITE_CLOSED)
//   db_guard      every writer: branch exclusivity, same-tenant platform grant (FK), current capability holder, consent match and single use,
//                 the amended revocation causes (SITE_PAUSED rule kept); a consent or withdrawal needs its own decision made within 5 seconds
//                 before it (stale or reused decisions refused, shown through c10_definer); one record per decision across a tenant-branch
//                 grant, a consent and a withdrawal (the decision-use claim), also between two concurrent sessions; append-only
//   platform_suspension  045 platform SuspendTenant (COMMERCIAL) of an INDEPENDENT tenant (made natively: 044 lane, platform review,
//                 ProvisionTenant) over platform-branch grants in both D1 modes: TERMINAL revoked (TENANT_SUSPENDED), REVERSIBLE withheld
//                 (TENANT_NOT_ACTIVE); a platform GrantSupport on the suspended tenant is refused by name (tenant_not_active)
//   suspension    045 tenant-administrator SuspendTenant over both support branches (last: the tenant stays SUSPENDED); tenant A is made
//                 INDEPENDENT natively first, as 045 holds a tenant-administrator suspension of a class-unresolved tenant
//   roles         application roles execute the public functions only; no table privilege; SECURITY DEFINER census
async function platformSuite(socketDir,database){
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const NAMES=['maker','owner','req','sign','publisher','adopter','rev1','rev2','support','support2','support3','support4','support5','support6','support7','support8','support9','support10','staff','issuer',
  'plat','psusp','laneOp','laneRev','prov','provRev','platwide','platother','platexp','platshort','nobody','inactive','planPub','planRev','presC','buyer'];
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
const A=await world(admin,P,PLAN,'ps',['owner','req','sign','publisher','adopter','rev1','rev2','staff','issuer']);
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
await H.grant('staff','GrantSupport');      // a second consenting tenant administrator (also given a platform grant below: self-issued case)
await H.grant('publisher','RevokeSupport'); // RevokeSupport only: may read the tenant's support grants
await B.grant('owner','GrantSupport');      // tenant B's own consenting authority
const issuerGrant=await A.grant('issuer','GrantSupport');   // a consenting administrator whose authority ends later (issuer section)
// a GrantSupport decision of the owner at the root, minted now and never used: stale by the time db_guard uses it
const mint=async()=>{const [r]=await admin`SELECT authority_decision_id d FROM api._mint(${'synthetic-owner'},${A.T},${A.R},'GrantSupport')`;await sleep(5);return r.d;};
const staleDecision=await mint();
const old=new Date(Date.now()-HOUR);
const ev={plan:await seedEvidence(A.T,A.R,old,{key:'ps-plan'}),review:await seedEvidence(A.T,A.R,old,{key:'ps-review',body:'{"review":true}'}),
  recon:await seedEvidence(A.T,A.R,old,{key:'ps-recon',body:'{"recon":true}'}),consent:await seedEvidence(A.T,A.R,old,{key:'ps-consent',body:'{"consent":true}'}),
  consent2:await seedEvidence(A.T,A.R,old,{key:'ps-consent-2',body:'{"consent":2}'}),foreign:await seedEvidence(B.T,B.R,old,{key:'other-consent'})};
let nk=0;const key=t=>`k-${t}-${++nk}`;
const site=async(tag,b=BA.B)=>(await w`SELECT * FROM api.create_site(${S('owner')},${A.T},${A.R},${b},${'Synthetic '+tag},'SHOP',${live()},${'S-'+tag},${key('site-'+tag)})`)[0];
const version=async s=>Number((await admin`SELECT coalesce(max(seq),0) v FROM org.site_lifecycle WHERE tenant_id=${A.T} AND site_id=${s}`)[0].v);
const pause=async s=>{await settle();return w`SELECT * FROM api.pause_site(${S('owner')},${A.T},${A.R},${s},'Stock count',${live()},${ev.plan.artifact},${key('pause')})`;};
const resume=async s=>{await settle();return w`SELECT * FROM api.resume_site(${S('owner')},${A.T},${A.R},${s},${live()},${[ev.recon.artifact]},${ev.review.artifact},${await version(s)},${key('resume')})`;};
const close=async s=>{await settle();return w`SELECT * FROM api.close_site(${S('owner')},${A.T},${A.R},${s},${live()},'Lease ended',${ev.review.artifact},${[ev.recon.artifact]},${await version(s)},${key('close')})`;};
// tenant consent (restricted role; the tenant administrator at the tenant root)
const consent=(o={})=>w`SELECT * FROM api.consent_platform_support(${S(o.who??'owner')},${'T' in o?o.T:A.T},${'root' in o?o.root:A.R},${o.principal??P.support},${o.scope??A.R},
  ${o.max??new Date(Date.now()+3*HOUR)},${o.evidence??ev.consent.artifact},${'key' in o?o.key:key('consent')})`.then(r=>r[0]);
const withdraw=(c,o={})=>w`SELECT * FROM api.withdraw_platform_support_consent(${S(o.who??'owner')},${A.T},${o.root??A.R},${c},${'reason' in o?o.reason:'tenant changed its mind'})`.then(r=>r[0]);
// platform branch (restricted role). pgrant cites the given consent (default: a random id); cgrant first has the tenant issue a matching consent.
const pgrant=(who,scope,o={})=>w`SELECT * FROM api.platform_grant_support(${S(who)},${'T' in o?o.T:A.T},${o.principal??P.support},${scope},${o.exp??new Date(Date.now()+HOUR)},
  ${o.consent??uuid()},${'key' in o?o.key:key('pgrant')})`.then(r=>r[0]);
const cgrant=async(who,scope,o={})=>{const c=await consent({principal:o.principal??P.support,scope,max:o.max});return {...await pgrant(who,scope,{...o,consent:c.consent_id}),consent_id:c.consent_id};};
const prevoke=(who,g,o={})=>w`SELECT * FROM api.platform_revoke_support(${S(who)},${'T' in o?o.T:A.T},${g},${'reason' in o?o.reason:'support finished'},${'key' in o?o.key:key('prevoke')})`.then(r=>r[0]);
// tenant branch (042)
const tgrant=(scope,o={})=>w`SELECT * FROM api.grant_support(${S(o.who??'owner')},${A.T},${A.R},${o.principal??P.support},${scope},${o.exp??new Date(Date.now()+HOUR)},${ev.consent.artifact},${o.key??key('tgrant')})`.then(r=>r[0]);
const trevoke=(g,o={})=>w`SELECT * FROM api.revoke_support(${S('owner')},${A.T},${A.R},${g},'tenant withdraws consent',${o.key??key('trevoke')})`.then(r=>r[0]);
const access=async(who,scope,T=A.T)=>(await w`SELECT * FROM api.support_access(${S(who)},${T},${scope},'diagnose a sync issue')`)[0];
const lastAudit=async()=>(await admin`SELECT reason_code FROM sas.support_access_audit WHERE tenant_id=${A.T} ORDER BY observed_at DESC LIMIT 1`)[0].reason_code;
const accessCode=async(who,scope)=>{const r=await access(who,scope);return r.allowed?'ACTIVE_GRANT':await lastAudit();};
const grants=(who,o={})=>w`SELECT * FROM api.support_grants(${S(who)},${o.T??A.T},${o.root??A.R})`;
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
const unConsent=await consent({key:'un-consent'});      // the tenant branch works without the marker: a consent can be issued
un.consent_issued=unConsent.replayed===false;
un.platform_grant=await refusal(()=>pgrant('plat',A.R,{consent:unConsent.consent_id}));
un.platform_revoke=await refusal(()=>prevoke('plat',uuid()));
un.forged_platform_row=await refusal(()=>admin`INSERT INTO sas.support_grant (id,tenant_id,version,created_at,updated_at,support_principal_id,scope_id,consent_evidence_ref,expires_at,state,granted_by,
  granter_authority_grant_id,authority_decision_id,platform_grant_id,platform_consent_id,idempotency_key,payload_hash,lifecycle_setting_id,suspension_mode)
  VALUES (${uuid()},${A.T},1,statement_timestamp(),statement_timestamp(),${P.support},${A.R},${ev.consent.artifact},clock_timestamp()+interval '1 hour','ACTIVE',${P.plat},NULL,NULL,${opGrant},
    ${unConsent.consent_id},'k-forged-op',${'0'.repeat(64)},NULL,NULL)`);   // D1 (not configured yet) refuses first; the branch trigger is shown under use_time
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
await tenantGrant(root,'staff','GrantSupport',A.T);  // staff is also a consenting tenant administrator: self-issued consent case
const rootSub=(await admin`SELECT auth_subject s FROM iam.principal WHERE id=${root.rootPrincipal}`)[0].s.slice('synthetic-'.length);
await admin`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
  VALUES (${uuid()},${root.rootPrincipal},'GrantSupport','TENANT',${A.T},${new Date(Date.now()-HOUR)},${new Date(Date.now()+DAYMS)},'ACTIVE',${'c'.repeat(64)},${root.id})`;
results.armed={marker_live:(await admin`SELECT foundation.live_synthetic_marker()=${marker} AS ok`)[0].ok,root_class:root.marker===marker?'SYNTHETIC':String(root.marker)};

// ================= not_configured (D1 has no default) =================
const nc={};
nc.platform_grant=await refusal(()=>pgrant('plat',A.R,{consent:unConsent.consent_id}));
nc.tenant_grant=await refusal(()=>tgrant(A.R));
results.not_configured=nc;
const routePolicyVersion=(await H.routePolicy({quorum:2})).policyVersionId;
await H.configure('REVERSIBLE');

// ================= authority: uniform refusal =================
const au={};
au.platform_wide_grant=await refusal(()=>pgrant('platwide',A.R,{consent:unConsent.consent_id}));
au.other_tenant_grant=await refusal(()=>pgrant('platother',A.R,{consent:unConsent.consent_id}));
au.target_other_tenant=await refusal(()=>pgrant('plat',B.R,{T:B.T}));
au.target_unknown_tenant=await refusal(()=>pgrant('plat',uuid(),{T:uuid()}));
au.target_null_tenant=await refusal(()=>pgrant('plat',A.R,{T:null}));
au.expired_grant=await refusal(()=>pgrant('platexp',A.R,{consent:unConsent.consent_id}));
au.tenant_administrator=await refusal(()=>pgrant('owner',A.R,{consent:unConsent.consent_id}));
au.root_principal=await refusal(()=>pgrant(rootSub,A.R,{consent:unConsent.consent_id}));
au.no_grant=await refusal(()=>pgrant('nobody',A.R));
au.unknown_subject=await refusal(()=>pgrant('ghost',A.R));
au.revoke_wrong_capability=await refusal(()=>prevoke('platother',uuid()));
au.revoke_platform_wide=await refusal(()=>prevoke('platwide',uuid()));
au.revoke_unknown_tenant=await refusal(()=>prevoke('plat',uuid(),{T:uuid()}));
au.uniform=[...new Set(Object.values(au))];
au.serializable=await refusal(()=>w.begin('isolation level serializable',tx=>tx`SELECT * FROM api.platform_grant_support(${S('plat')},${A.T},${P.support},${A.R},${new Date(Date.now()+HOUR)},${unConsent.consent_id},'k-ser')`));
au.writer_calls_internal=await code(()=>w`SELECT * FROM api._synthetic_platform_actor(${S('plat')},'GrantSupport',${A.T})`);
results.authority=au;

// ================= consent: the tenant's consent record =================
const cs={};
cs.platform_holder_cannot_consent=await refusal(()=>consent({who:'plat'}));
cs.no_authority=await refusal(()=>consent({who:'adopter'}));
cs.revoke_holder_cannot_consent=await refusal(()=>consent({who:'publisher'}));
cs.not_at_root=await refusal(()=>consent({root:BA.BS}));
cs.other_tenant_root=await refusal(()=>consent({root:B.R}));
cs.unknown_subject=await refusal(()=>consent({who:'ghost'}));
cs.ceiling_over_72h=await refusal(()=>consent({max:new Date(Date.now()+73*HOUR)}));
cs.ceiling_past=await refusal(()=>consent({max:new Date(Date.now()-1000)}));
cs.self_consent=await refusal(()=>consent({principal:P.owner}));
cs.principal_inactive=await refusal(()=>consent({principal:P.inactive}));
cs.scope_of_other_tenant=await refusal(()=>consent({scope:B.R}));
cs.evidence_of_other_tenant=await refusal(()=>consent({evidence:ev.foreign.artifact}));
cs.no_key=await refusal(()=>consent({key:null}));
const CMAX=new Date(Date.now()+3*HOUR);
const c1=await consent({max:CMAX,key:'cs-1'});
cs.first_replayed=c1.replayed;
cs.replay=(await consent({max:CMAX,key:'cs-1'})).replayed;
cs.replay_same_id=(await consent({max:CMAX,key:'cs-1'})).consent_id===c1.consent_id;
cs.replay_other_payload=await refusal(()=>consent({max:CMAX,key:'cs-1',principal:P.support2}));
cs.replay_other_actor=await refusal(()=>consent({who:'staff',max:CMAX,key:'cs-1'}));
cs.serializable=await refusal(()=>w.begin('isolation level serializable',tx=>tx`SELECT * FROM api.consent_platform_support(${S('owner')},${A.T},${A.R},${P.support},${A.R},${CMAX},${ev.consent.artifact},'k-cs-ser')`));
cs.row=(await admin`SELECT c.issued_by=${P.owner} AS by_owner, c.root_scope_id=${A.R} AS at_root, d.action_key, d.allowed, d.principal_id=${P.owner} AS decided_for_owner
  FROM sas.platform_support_consent c JOIN iam.scope_decision d ON d.tenant_id=c.tenant_id AND d.id=c.authority_decision_id WHERE c.id=${c1.consent_id}`)[0];
// withdrawal of an unused consent: final; refusals
const cw=await consent({key:'cs-w'});
cs.withdraw_reason_missing=await refusal(()=>withdraw(cw.consent_id,{reason:''}));
cs.withdraw_no_authority=await refusal(()=>withdraw(cw.consent_id,{who:'adopter'}));
cs.withdraw_platform_holder=await refusal(()=>withdraw(cw.consent_id,{who:'plat'}));
cs.withdraw_unknown=await refusal(()=>withdraw(uuid()));
cs.withdraw_ev_plan_as_consent=await refusal(()=>withdraw(ev.plan.artifact));
const wd=await withdraw(cw.consent_id);
cs.withdrawn_replayed=wd.replayed;
cs.withdraw_replay=(await withdraw(cw.consent_id)).replayed;
cs.withdraw_again_other_reason=await refusal(()=>withdraw(cw.consent_id,{reason:'other'}));
cs.withdraw_by_other_admin=(await withdraw((await consent({key:'cs-w2'})).consent_id,{who:'staff'})).replayed;   // any GrantSupport holder at the root
results.consent=cs;

// ================= grant: the 042 floors on the platform branch; the consent it consumes =================
const gr={};
gr.expiry_over_72h=await refusal(()=>pgrant('plat',A.R,{exp:new Date(Date.now()+73*HOUR),consent:c1.consent_id}));
gr.expiry_past=await refusal(()=>pgrant('plat',A.R,{exp:new Date(Date.now()-1000),consent:c1.consent_id}));
gr.self_grant=await refusal(()=>pgrant('plat',A.R,{principal:P.plat,consent:c1.consent_id}));
gr.principal_inactive=await refusal(()=>pgrant('plat',A.R,{principal:P.inactive,consent:c1.consent_id}));
gr.principal_unknown=await refusal(()=>pgrant('plat',A.R,{principal:uuid(),consent:c1.consent_id}));
gr.scope_of_other_tenant=await refusal(()=>pgrant('plat',B.R,{consent:c1.consent_id}));
gr.no_key=await refusal(()=>pgrant('plat',A.R,{key:null,consent:c1.consent_id}));
// the consent: a tenant consent record, not any artifact (reviewer probe ps_probe: a plan artifact was accepted as consent)
gr.plan_artifact_as_consent=await refusal(()=>pgrant('plat',A.R,{consent:ev.plan.artifact}));
gr.consent_evidence_as_consent=await refusal(()=>pgrant('plat',A.R,{consent:ev.consent.artifact}));
gr.no_consent=await refusal(()=>pgrant('plat',A.R,{consent:null}));
const cB=await consent({who:'owner',T:B.T,root:B.R,scope:B.R,evidence:ev.foreign.artifact,key:'cs-b'});
gr.consent_of_other_tenant=await refusal(()=>pgrant('plat',A.R,{consent:cB.consent_id}));
gr.consent_principal_mismatch=await refusal(()=>pgrant('plat',A.R,{principal:P.support2,consent:c1.consent_id}));
gr.consent_scope_mismatch=await refusal(()=>pgrant('plat',BA.BS,{consent:c1.consent_id}));
gr.expiry_beyond_consent=await refusal(()=>pgrant('plat',A.R,{exp:new Date(CMAX.getTime()+60_000),consent:c1.consent_id}));
gr.consent_withdrawn=await refusal(()=>pgrant('plat',A.R,{consent:cw.consent_id}));
const cSelf=await consent({who:'staff',principal:P.support2,key:'cs-self'});
gr.consent_self_issued=await refusal(()=>pgrant('staff',A.R,{principal:P.support2,consent:cSelf.consent_id}));
const cShort=await consent({principal:P.support2,max:new Date(Date.now()+3000),key:'cs-short'});
await sleep(3500);
gr.consent_expired=await refusal(()=>pgrant('plat',A.R,{principal:P.support2,consent:cShort.consent_id}));
const EXP=new Date(Date.now()+2*HOUR);
const g1=await pgrant('plat',A.R,{exp:EXP,key:'pg-1',consent:c1.consent_id});
gr.first_replayed=g1.replayed;
gr.replay=(await pgrant('plat',A.R,{exp:EXP,key:'pg-1',consent:c1.consent_id})).replayed;
gr.replay_other_payload=await refusal(()=>pgrant('plat',A.R,{exp:EXP,key:'pg-1',principal:P.support2,consent:c1.consent_id}));
gr.consent_used=await refusal(()=>pgrant('plat',A.R,{exp:EXP,consent:c1.consent_id}));
gr.withdraw_used_consent=await refusal(()=>withdraw(c1.consent_id));
gr.tenant_branch_reuses_key=await refusal(()=>tgrant(A.R,{key:'pg-1',exp:EXP}));
const tg=await tgrant(A.R,{principal:P.support4,key:'tg-1'});
gr.platform_reuses_tenant_key=await refusal(()=>pgrant('plat',A.R,{principal:P.support4,key:'tg-1'}));
gr.row=(await admin`SELECT g.granted_by=${P.plat} AS by_plat, g.platform_grant_id=${G.plat} AS grant_named, g.platform_consent_id=${c1.consent_id} AS consent_named,
  g.consent_evidence_ref=${ev.consent.artifact} AS consent_evidence, g.granter_authority_grant_id IS NULL AS no_tenant_grant,
  g.authority_decision_id IS NULL AS no_decision, g.suspension_mode, (SELECT version_no FROM sas.support_lifecycle_setting s WHERE s.tenant_id=g.tenant_id AND s.id=g.lifecycle_setting_id) v
  FROM sas.support_grant g WHERE g.id=${g1.support_grant_id}`)[0];
gr.access=await accessCode('support',A.R);
gr.access_other_tenant=(await access('support',B.R,B.T)).allowed;
gr.access_other_scope=await accessCode('support',BA.BS);
gr.audited=(await admin`SELECT count(*)::int n FROM sas.support_access_audit WHERE tenant_id=${A.T} AND support_grant_id=${g1.support_grant_id} AND reason_code='ACTIVE_GRANT'`)[0].n;
gr.tenant_branch_still_works=await accessCode('support4',A.R);
results.grant=gr;

// ================= revoke: platform RevokeSupport (PLATFORM_REVOKED); mutual revocation =================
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
rv.platform_revocation_of_tenant_grant_cause=(await admin`SELECT cause FROM sas.support_revocation WHERE support_grant_id=${tg.support_grant_id}`)[0].cause;
rv.tenant_access_after=await accessCode('support4',A.R);
const g2=await cgrant('plat',A.R,{principal:P.support2});
rv.tenant_revokes_platform_grant=await refusal(()=>trevoke(g2.support_grant_id));
rv.platform_access_after_tenant_revoke=await accessCode('support2',A.R);
rv.tenant_revocation_row=(await admin`SELECT cause, platform_grant_id IS NULL AS tenant_branch, authority_decision_id IS NOT NULL AS decided FROM sas.support_revocation WHERE support_grant_id=${g2.support_grant_id}`)[0];
results.revoke=rv;

// ================= reader: api.support_grants (both branches and the consents) =================
const rd={};
const listing=rows=>rows.map(r=>[r.kind,r.branch,r.state,r.end_cause??null]).map(x=>x.join('/')).sort();
const byOwner=await grants('owner');
rd.owner=listing(byOwner);
rd.platform_grant_listed=byOwner.some(r=>r.kind==='GRANT'&&r.id===g1.support_grant_id&&r.branch==='PLATFORM'&&r.consent_id===c1.consent_id&&r.actor_id===P.plat);
rd.revoke_holder=listing(await grants('publisher'));
rd.same_for_both=JSON.stringify(rd.owner)===JSON.stringify(rd.revoke_holder);
rd.no_authority=await refusal(()=>grants('adopter'));
rd.not_at_root=await refusal(()=>grants('owner',{root:BA.BS}));
rd.platform_holder=await refusal(()=>grants('plat'));
rd.other_tenant=await refusal(()=>grants('owner',{T:B.T,root:A.R}));
rd.unknown_subject=await refusal(()=>grants('ghost'));
rd.tenant_b=listing(await grants('owner',{T:B.T,root:B.R}));
results.reader=rd;

// ================= issuer: a consent stands only while its issuer's exact GrantSupport authority is current =================
const isr={};
const cI=await consent({who:'issuer',principal:P.support5,key:'cs-issuer'});
const cI2=await consent({who:'issuer',principal:P.support6,key:'cs-issuer-2'});
isr.consent_names_issuer_grant=(await admin`SELECT issuer_authority_grant_id=${issuerGrant} ok FROM sas.platform_support_consent WHERE id=${cI.consent_id}`)[0].ok;
const gI=await pgrant('plat',A.R,{principal:P.support6,consent:cI2.consent_id});
isr.access_before=await accessCode('support6',A.R);
isr.reader_state_before=(await grants('owner')).find(r=>r.kind==='CONSENT'&&r.id===cI.consent_id)?.state;
await admin`UPDATE iam.authority_grant SET revoked_at=now(), version=version+1, updated_at=now() WHERE id=${issuerGrant}`;   // the issuer's authority ends
isr.issuer_consents_after=await refusal(()=>consent({who:'issuer',principal:P.support5}));
isr.grant_on_consent_after=await refusal(()=>pgrant('plat',A.R,{principal:P.support5,consent:cI.consent_id}));
isr.access_after=await accessCode('support6',A.R);
isr.reader_state_after=(await grants('owner')).find(r=>r.kind==='CONSENT'&&r.id===cI.consent_id)?.state;
const gIrow=(await admin`SELECT * FROM sas.support_grant WHERE id=${gI.support_grant_id}`)[0];
isr.forged_grant_on_consent=await refusal(()=>admin`INSERT INTO sas.support_grant ${admin({...gIrow,id:uuid(),idempotency_key:'k-forge-issuer',created_at:new Date(),updated_at:new Date(),
  expires_at:new Date(Date.now()+HOUR),support_principal_id:P.support5,platform_consent_id:cI.consent_id})}`);
// control: the tenant consents again through an administrator whose authority is current; the old grant stays ended
const gO=await cgrant('plat',A.R,{principal:P.support5});
isr.reconsent_by_current_admin=await accessCode('support5',A.R);
isr.old_grant_still_ended=await accessCode('support6',A.R);
isr.withdraw_orphan_consent_by_current_admin=(await withdraw(cI.consent_id)).replayed;
results.issuer=isr;

// ================= use_time: the platform grant ends; dead marker =================
const ut={};
const short=await tenantGrant(root,'platshort','GrantSupport',A.T,{validTo:new Date(Date.now()+6000)});
const g3=await cgrant('platshort',A.R,{principal:P.support3});
ut.before_expiry=await accessCode('support3',A.R);
await sleep(7000);
ut.after_platform_grant_expiry=await accessCode('support3',A.R);
await tenantGrant(root,'platshort','GrantSupport',A.T);   // a fresh grant to the same holder does not revive the old support grant
ut.regrant_does_not_revive=await accessCode('support3',A.R);
ut.short_grant_named=(await admin`SELECT platform_grant_id=${short} ok FROM sas.support_grant WHERE id=${g3.support_grant_id}`)[0].ok;
const g4=await cgrant('plat',A.R,{principal:P.support3});
ut.new_grant_answers=await accessCode('support3',A.R);
const cDead=await consent({principal:P.support2,key:'cs-dead'});
await admin.unsafe(`ALTER ROLE ${PROVISIONER} LOGIN`);
try {
  ut.dead_marker=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m;
  ut.dead_access=await accessCode('support3',A.R);
  ut.dead_grant=await refusal(()=>pgrant('plat',A.R,{principal:P.support2,consent:cDead.consent_id}));
  ut.dead_revoke=await refusal(()=>prevoke('plat',g4.support_grant_id));
  ut.dead_forged_row=await refusal(()=>admin`INSERT INTO sas.support_grant (id,tenant_id,version,created_at,updated_at,support_principal_id,scope_id,consent_evidence_ref,expires_at,state,granted_by,
    granter_authority_grant_id,authority_decision_id,platform_grant_id,platform_consent_id,idempotency_key,payload_hash,lifecycle_setting_id,suspension_mode)
    SELECT ${uuid()},tenant_id,1,statement_timestamp(),statement_timestamp(),${P.support2},scope_id,consent_evidence_ref,clock_timestamp()+interval '1 hour','ACTIVE',granted_by,NULL,NULL,platform_grant_id,
      ${cDead.consent_id},'k-forged-dead',payload_hash,lifecycle_setting_id,suspension_mode FROM sas.support_grant WHERE id=${g4.support_grant_id}`);
} finally { await admin.unsafe(`ALTER ROLE ${PROVISIONER} NOLOGIN`); }
ut.marker_restored_access=await accessCode('support3',A.R);
results.use_time=ut;

// ================= site: pause / resume / close =================
const si={};
const S1=await site('one');
const gs=await cgrant('plat',S1.site_scope_id,{principal:P.support2});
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
const open=async(principal=base.support_principal_id)=>(await consent({principal,key:key('cs-forge')})).consent_id;
const forge=o=>refusal(()=>admin.begin(async tx=>{await tx`INSERT INTO sas.support_grant ${tx({...base,id:uuid(),idempotency_key:'k-forge-'+uuid().slice(0,8),created_at:new Date(),updated_at:new Date(),
  expires_at:new Date(Date.now()+HOUR),...o})}`;}));
dg.consistent_row=await forge({platform_consent_id:await open()});              // control: accepted (consumes a fresh, matching consent)
dg.consent_reused=await forge({});                                              // g4's consent again: single use
dg.consent_missing=await forge({platform_consent_id:null});
dg.consent_unknown=await forge({platform_consent_id:uuid()});
dg.consent_principal_mismatch=await forge({platform_consent_id:await open(P.support4)});
dg.consent_withdrawn=await forge({platform_consent_id:cw.consent_id});
dg.consent_self_issued=await forge({platform_consent_id:await open(),granted_by:P.owner});
dg.consent_evidence_mismatch=await forge({platform_consent_id:await open(),consent_evidence_ref:ev.consent2.artifact});
dg.expiry_beyond_consent=await forge({platform_consent_id:(await consent({principal:base.support_principal_id,max:new Date(Date.now()+HOUR/2),key:key('cs-forge')})).consent_id});
dg.other_tenant_platform_grant=await forge({platform_consent_id:await open(),platform_grant_id:G.other});
dg.platform_wide_grant=await forge({platform_consent_id:await open(),platform_grant_id:G.wide});
dg.holder_mismatch=await forge({platform_consent_id:await open(),granted_by:P.platwide});
dg.revoke_capability_as_grant=await forge({platform_consent_id:await open(),platform_grant_id:G.platRevoke});
const tbase=(await admin`SELECT * FROM sas.support_grant WHERE id=${tg.support_grant_id}`)[0];
dg.both_branches=await forge({platform_consent_id:await open(),granter_authority_grant_id:tbase.granter_authority_grant_id,authority_decision_id:tbase.authority_decision_id});
dg.tenant_row_with_consent=await refusal(()=>admin`INSERT INTO sas.support_grant ${admin({...tbase,id:uuid(),idempotency_key:'k-forge-tc',created_at:new Date(),updated_at:new Date(),
  expires_at:new Date(Date.now()+HOUR),platform_consent_id:c1.consent_id})}`);
dg.tenant_row_without_decision=await refusal(()=>admin`INSERT INTO sas.support_grant ${admin({...tbase,id:uuid(),idempotency_key:'k-forge-t',created_at:new Date(),updated_at:new Date(),
  expires_at:new Date(Date.now()+HOUR),authority_decision_id:null})}`);
dg.tenant_row_without_grant=await refusal(()=>admin`INSERT INTO sas.support_grant ${admin({...tbase,id:uuid(),idempotency_key:'k-forge-t2',created_at:new Date(),updated_at:new Date(),
  expires_at:new Date(Date.now()+HOUR),granter_authority_grant_id:null})}`);
// consent and withdrawal tables
const cbase=(await admin`SELECT * FROM sas.platform_support_consent WHERE id=${c1.consent_id}`)[0];
const forgeConsent=o=>refusal(()=>admin`INSERT INTO sas.platform_support_consent ${admin({...cbase,id:uuid(),idempotency_key:'k-fc-'+uuid().slice(0,8),created_at:new Date(),
  max_expires_at:new Date(Date.now()+HOUR),...o})}`);
dg.consent_consistent_row=await forgeConsent({authority_decision_id:await mint()});   // control: accepted (a fresh decision of its own)
dg.consent_over_72h=await forgeConsent({authority_decision_id:await mint(),max_expires_at:new Date(Date.now()+73*HOUR)});
dg.consent_issuer_is_principal=await forgeConsent({authority_decision_id:await mint(),support_principal_id:P.owner});
dg.consent_issuer_grant_not_current=await forgeConsent({authority_decision_id:await mint(),issuer_authority_grant_id:issuerGrant});   // the issuer's revoked grant
dg.consent_without_root_decision=await forgeConsent({issued_by:P.staff});        // the owner's decision, another issuer
dg.consent_not_at_root=await forgeConsent({root_scope_id:BA.BS});
dg.consent_backdated=await forgeConsent({created_at:new Date(Date.now()-HOUR)});
const wbase=(await admin`SELECT * FROM sas.platform_support_consent_withdrawal WHERE consent_id=${cw.consent_id}`)[0];
dg.withdraw_used_consent=await refusal(()=>admin`INSERT INTO sas.platform_support_consent_withdrawal ${admin({...wbase,id:uuid(),consent_id:c1.consent_id,withdrawn_at:new Date()})}`);
dg.withdraw_twice=await refusal(async()=>admin`INSERT INTO sas.platform_support_consent_withdrawal ${admin({...wbase,id:uuid(),authority_decision_id:await mint(),withdrawn_at:new Date()})}`);
// decisions (S3 of review 2): a record needs its OWN decision, made within 5 seconds before it; shown through the writers' role c10_definer
const asDefiner=(f,rollback=false)=>refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await f(tx);if(rollback)throw new Error('rolled back');}));
const consentRow=o=>({...cbase,id:uuid(),idempotency_key:'k-dc-'+uuid().slice(0,8),created_at:new Date(),max_expires_at:new Date(Date.now()+HOUR),...o});
const insConsent=o=>tx=>tx`INSERT INTO sas.platform_support_consent ${tx(consentRow(o))}`;
const insWithdrawal=o=>tx=>tx`INSERT INTO sas.platform_support_consent_withdrawal ${tx({...wbase,id:uuid(),withdrawn_at:new Date(),...o})}`;
const openConsent=async()=>(await consent({principal:P.support4,key:key('cs-dw')})).consent_id;
dg.definer_consent_fresh_control=await asDefiner(insConsent({authority_decision_id:await mint()}),true);
dg.definer_consent_stale_decision=await asDefiner(insConsent({authority_decision_id:staleDecision}));
const d1=await mint();
dg.definer_consent_first_use=await asDefiner(insConsent({authority_decision_id:d1}));
dg.definer_consent_reused_decision=await asDefiner(insConsent({authority_decision_id:d1}));
const cX=await openConsent();await withdraw(cX);
const wxDecision=(await admin`SELECT authority_decision_id d FROM sas.platform_support_consent_withdrawal WHERE consent_id=${cX}`)[0].d;
dg.definer_consent_decision_of_withdrawal=await asDefiner(insConsent({authority_decision_id:wxDecision}));
const cY=await openConsent(),cZ=await openConsent();
dg.definer_withdrawal_fresh_control=await asDefiner(insWithdrawal({consent_id:cY,authority_decision_id:await mint()}),true);
dg.definer_withdrawal_stale_decision=await asDefiner(insWithdrawal({consent_id:cY,authority_decision_id:staleDecision}));
const d3=await mint();
dg.definer_withdrawal_first_use=await asDefiner(insWithdrawal({consent_id:cY,authority_decision_id:d3}));
dg.definer_withdrawal_reused_decision=await asDefiner(insWithdrawal({consent_id:cZ,authority_decision_id:d3}));
const cV=await consent({principal:P.support4,key:key('cs-dv')});
const cvDecision=(await admin`SELECT authority_decision_id d FROM sas.platform_support_consent WHERE id=${cV.consent_id}`)[0].d;
dg.definer_withdrawal_decision_of_consent=await asDefiner(insWithdrawal({consent_id:cZ,authority_decision_id:cvDecision}));
dg.update_consent=await code(()=>admin`UPDATE sas.platform_support_consent SET max_expires_at=max_expires_at WHERE id=${c1.consent_id}`);
dg.delete_withdrawal=await code(()=>admin`DELETE FROM sas.platform_support_consent_withdrawal WHERE consent_id=${cw.consent_id}`);
// revocation causes (C1): PLATFORM_REVOKED is the platform branch's own cause; the SITE_PAUSED rule of 042 is kept
const rvBase={id:uuid(),tenant_id:A.T,support_grant_id:g4.support_grant_id,cause:'PLATFORM_REVOKED',reason:'forged',cause_event_id:null,lifecycle_setting_id:null,actor_id:P.plat,
  authority_decision_id:null,platform_grant_id:G.platRevoke,revoked_at:new Date(),idempotency_key:'k-forge-r',payload_hash:'0'.repeat(64)};
dg.revocation_wrong_capability=await refusal(()=>admin`INSERT INTO sas.support_revocation ${admin({...rvBase,id:uuid(),platform_grant_id:G.plat,revoked_at:new Date()})}`);
dg.revocation_platform_as_consent_withdrawn=await refusal(()=>admin`INSERT INTO sas.support_revocation ${admin({...rvBase,id:uuid(),cause:'CONSENT_WITHDRAWN',revoked_at:new Date()})}`);
dg.revocation_platform_without_reason=await refusal(()=>admin`INSERT INTO sas.support_revocation ${admin({...rvBase,id:uuid(),reason:null,revoked_at:new Date()})}`);
dg.revocation_platform_with_event=await refusal(()=>admin`INSERT INTO sas.support_revocation ${admin({...rvBase,id:uuid(),cause_event_id:uuid(),revoked_at:new Date()})}`);
dg.revocation_site_cause=await refusal(()=>admin`INSERT INTO sas.support_revocation ${admin({...rvBase,id:uuid(),cause:'SITE_CLOSED',reason:null,idempotency_key:null,payload_hash:null,cause_event_id:uuid(),revoked_at:new Date()})}`);
dg.revocation_neither_branch=await refusal(()=>admin`INSERT INTO sas.support_revocation ${admin({...rvBase,id:uuid(),platform_grant_id:null,revoked_at:new Date()})}`);
const cdefs=Object.fromEntries((await admin`SELECT conname, pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='sas.support_revocation'::regclass AND contype='c'`).map(r=>[r.conname,r.d]));
dg.revocation_checks=Object.keys(cdefs).sort();
dg.cause_set=cdefs.support_revocation_cause_check;
dg.mode_setting_rule_kept=cdefs.support_revocation_mode_setting;   // 045 (042's check2 renamed and extended)
dg.authority_rule=cdefs.support_revocation_authority;
// The composed CHECKs alone (a constraint-only copy of the table, no triggers or keys), on the four revocation shapes:
const shapes=await admin.begin(async tx=>{
  await tx`CREATE TEMP TABLE rv_shape (LIKE sas.support_revocation INCLUDING CONSTRAINTS) ON COMMIT DROP`;
  const base={id:uuid(),tenant_id:A.T,support_grant_id:uuid(),reason:null,cause_event_id:uuid(),lifecycle_setting_id:null,actor_id:P.plat,authority_decision_id:null,
    platform_grant_id:null,revoked_at:new Date(),idempotency_key:null,payload_hash:null};
  const tryShape=async o=>{try{await tx.savepoint(sp=>sp`INSERT INTO rv_shape ${sp({...base,id:uuid(),...o})}`);return 'OK';}catch(e){return e.code+':'+(e.constraint_name??e.message);}};
  const explicit={reason:'r',idempotency_key:'k-shape',payload_hash:'0'.repeat(64),cause_event_id:null};
  return {
    tenant_suspended_platform_branch_suspension:await tryShape({cause:'TENANT_SUSPENDED',lifecycle_setting_id:uuid()}),           // 045 platform SUSPEND: no decision
    tenant_suspended_tenant_branch_suspension:await tryShape({cause:'TENANT_SUSPENDED',lifecycle_setting_id:uuid(),authority_decision_id:uuid()}),
    tenant_suspended_with_platform_grant:await tryShape({cause:'TENANT_SUSPENDED',lifecycle_setting_id:uuid(),platform_grant_id:uuid()}),
    platform_revoked:await tryShape({cause:'PLATFORM_REVOKED',platform_grant_id:uuid(),...explicit}),
    platform_revoked_with_decision:await tryShape({cause:'PLATFORM_REVOKED',platform_grant_id:uuid(),authority_decision_id:uuid(),...explicit}),
    consent_withdrawn_without_decision:await tryShape({cause:'CONSENT_WITHDRAWN',...explicit}),
    site_closed_without_decision:await tryShape({cause:'SITE_CLOSED'}),
    site_closed_with_reason_only:await tryShape({cause:'SITE_CLOSED',authority_decision_id:uuid(),reason:'r'}),                     // never a partial set
    platform_revoked_without_hash:await tryShape({cause:'PLATFORM_REVOKED',platform_grant_id:uuid(),...explicit,payload_hash:null})};
});
dg.composed_shapes=shapes;
// D-M047-01: a tenant-branch support grant never rests on a decision already backing a consent or a withdrawal (definer direct insert)
const tgRow=(await admin`SELECT * FROM sas.support_grant WHERE id=${tg.support_grant_id}`)[0];
const insTenantGrant=d=>tx=>tx`INSERT INTO sas.support_grant ${tx({...tgRow,id:uuid(),idempotency_key:'k-dtg-'+uuid().slice(0,8),created_at:new Date(),updated_at:new Date(),
  expires_at:new Date(Date.now()+HOUR),authority_decision_id:d})}`;
dg.definer_tenant_grant_decision_of_consent=await asDefiner(insTenantGrant(cvDecision));
dg.definer_tenant_grant_decision_of_withdrawal=await asDefiner(insTenantGrant(wxDecision));
// D-M047-01 under concurrency (two sessions, c10_definer): the first claims decision D for its record and holds its transaction open; the
// second, claiming D for another record, waits on the claim and is refused by name once the first commits. Both directions.
const lockWaiter=async()=>{for(let i=0;i<100;i++){if((await admin`SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'`)[0].n>0)return true;await sleep(50);}return false;};
async function race(first,second){
  let release,inserted;const held=new Promise(r=>{release=r;}),ready=new Promise(r=>{inserted=r;});
  const s1=refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;try{await first(tx);}finally{inserted();}await held;}));
  await ready;
  const s2=asDefiner(second);
  const second_waited=await lockWaiter();
  release();
  return {first:await s1,second_waited,second:await s2};
}
const useOf=async d=>(await admin`SELECT (SELECT count(*)::int FROM sas.platform_support_consent WHERE authority_decision_id=${d}) c,
  (SELECT count(*)::int FROM sas.support_grant WHERE authority_decision_id=${d}) g, (SELECT used_by FROM sas.grant_support_decision_use WHERE decision_id=${d}) claim`)[0];
const dRace1=await mint();
dg.race_consent_holds_tenant_grant_waits={...await race(insConsent({authority_decision_id:dRace1}),insTenantGrant(dRace1)),rows:await useOf(dRace1)};
const dRace2=await mint();
dg.race_tenant_grant_holds_consent_waits={...await race(insTenantGrant(dRace2),insConsent({authority_decision_id:dRace2})),rows:await useOf(dRace2)};
dg.decision_use_update=await code(()=>admin`UPDATE sas.grant_support_decision_use SET used_by=used_by`);
dg.decision_use_delete=await code(()=>admin`DELETE FROM sas.grant_support_decision_use`);
dg.update_grant=await code(()=>admin`UPDATE sas.support_grant SET platform_grant_id=NULL WHERE id=${g4.support_grant_id}`);
dg.delete_revocation=await code(()=>admin`DELETE FROM sas.support_revocation WHERE support_grant_id=${g1.support_grant_id}`);
results.db_guard=dg;

// ================= platform_suspension: 045 platform SuspendTenant over platform-branch grants in both D1 modes =================
// Tenant C becomes INDEPENDENT through the native 044 writers (synthetic activation lane, independent platform review, ProvisionTenant), as in
// the M045 suite; the platform SuspendTenant grant is PLATFORM-scoped (045 commercial branch), GrantSupport is TENANT-scoped to C.
const ps={};
const C=await world(admin,P,PLAN,'pc',['owner','req','sign','publisher','adopter','rev1','rev2','staff','buyer']);
const HC=supportHarness({admin,rt,service,seedEvidence,tok,P,A:C});
await HC.grant('owner','GrantSupport');
const SUB_ACTION='TransitionPlatformSubscription';                           // C's route policy also approves its subscription (E-M047-01)
const cPolicy=(await HC.routePolicy({quorum:2,action:SUB_ACTION})).policyVersionId;
const evC=await seedEvidence(C.T,C.R,old,{key:'pc-consent',body:'{"consent":"c"}'});
await tenantGrant(root,'plat','GrantSupport',C.T);
for(const [k,c,t] of [['psusp','SuspendTenant'],['laneOp','TransitionActivationLane'],['laneRev','ReviewActivationLane'],['prov','ProvisionTenant'],['provRev','ReviewTenantProvisioning'],
  ['planPub','PublishPlatformPlan'],['planRev','ReviewPlatformPlan'],['presC','ResumeTenant',C.T]])
  await platformGrant(admin,root,{principal:P[k],capability:c,tenant:t??null});
const pReview=async(action,digest,who)=>(await w`SELECT review_id FROM api.review_platform_command(${S(who)},${action},${digest},'APPROVE','synthetic review',${new Date(Date.now()+HOUR)})`)[0].review_id;
const laneDigest=(await admin`SELECT api._lane_request_digest('INDEPENDENT_ONBOARDING','ACTIVE',0::bigint)::text d`)[0].d;
await w`SELECT * FROM api.transition_activation_lane(${S('laneOp')},'INDEPENDENT_ONBOARDING','ACTIVE',0::bigint,${await pReview('TransitionActivationLane',laneDigest,'laneRev')}::uuid,${key('lane')})`;
const provDigest=(await admin`SELECT api._independent_provisioning_digest(${C.T}::uuid,${evC.artifact}::uuid)::text d`)[0].d;
ps.tenant_class=(await w`SELECT * FROM api.provision_independent_tenant(${S('prov')},${C.T}::uuid,${await pReview('ProvisionTenant',provDigest,'provRev')}::uuid,${evC.artifact}::uuid,${key('prov')})`)[0].tenant_class;
// Tenant A too: 045 (review fix S3) holds a tenant-administrator SuspendTenant of a class-unresolved tenant, and the suspension section below uses one.
const provDigestA=(await admin`SELECT api._independent_provisioning_digest(${A.T}::uuid,${ev.consent.artifact}::uuid)::text d`)[0].d;
ps.tenant_a_class=(await w`SELECT * FROM api.provision_independent_tenant(${S('prov')},${A.T}::uuid,${await pReview('ProvisionTenant',provDigestA,'provRev')}::uuid,${ev.consent.artifact}::uuid,${key('prov')})`)[0].tenant_class;
// E-M047-01: C holds an ACTIVE FREE term, so the 045 ResumeTenant below re-proves a current PLAN entitlement, as in the M045 suite. The plan is
// native (PublishPlatformPlan) and the subscription transition is approved on C's own route policy; since M056 (MC04 Q-E2) the transition is
// HELD 55000 at its approval consumer, so the HELD refusal is recorded and the subscription, term and PLAN entitlement are a DISCLOSED NON-NATIVE
// fixture (fixtureSubscription, tests/b02-synthetic-harness.mjs: superuser, triggers off, the rows the writer would have written, no
// subscription_transition, citing that approval's APPROVE decision).
await sleep(300);                                                               // the plan starts after the provisioning it follows
const planFrom=live();
const planDigest=(await admin`SELECT api._plan_request_digest('ps-free','1',ARRAY['cap.alpha']::text[],'FREE','0','XTS',${planFrom}::timestamptz,'NONE','FIXED_TERM','NO_PAYABLE')::text d`)[0].d;
const FREE=(await w`SELECT * FROM api.publish_platform_plan(${S('planPub')},'ps-free','1',ARRAY['cap.alpha']::text[],'FREE','0','XTS',${planFrom},
  ${await pReview('PublishPlatformPlan',planDigest,'planRev')}::uuid,'NONE','FIXED_TERM','NO_PAYABLE',${key('pub-free')})`)[0].subject_ref;
await C.grant('buyer',SUB_ACTION);
const SUBC=uuid(),ENDC=new Date(Date.now()+30*DAYMS);
const subDigestC=(await admin`SELECT api._subscription_transition_digest(${C.T}::uuid,${SUBC}::uuid,'ACTIVATE_FREE',${FREE}::uuid,NULL::timestamptz,${ENDC}::timestamptz,0::bigint,NULL::uuid,NULL::timestamptz)::text d`)[0].d;
const subRq=await rt.life.requestEffectApproval({authorization:tok('buyer'),tenantId:C.T,scopeId:C.R,actionKey:SUB_ACTION,amount:'0',currency:'XTS',effectDigest:subDigestC,
  reviewUntil:new Date(Date.now()+DAYMS)});
let subReview;for(const k of ['rev1','rev2'])subReview=(await rt.life.castReview({authorization:tok(k),tenantId:C.T,requestId:subRq.requestId,decision:'APPROVE',reason:'synthetic review'})).decisionId;
await sleep(300);                                                               // the term starts after the plan and the class it follows
const subStart=live();
ps.subscription=await refusal(()=>w`SELECT * FROM api.transition_platform_subscription(${S('buyer')},${C.T}::uuid,${C.R}::uuid,${SUBC}::uuid,'ACTIVATE_FREE',${FREE}::uuid,${subStart}::timestamptz,
  ${ENDC}::timestamptz,${subReview}::uuid,${cPolicy}::uuid,0::bigint,NULL::uuid,NULL::timestamptz,${key('sub-c')})`);
await fixtureSubscription(admin,{tenant:C.T,scope:C.R,sub:SUBC,plan:FREE,start:subStart,end:ENDC,review:subReview});
ps.subscription_fixture=(await admin`SELECT state FROM sas.platform_subscription WHERE tenant_id=${C.T} AND id=${SUBC}`)[0].state;
const cConsent=(principal,o={})=>consent({T:C.T,root:C.R,scope:C.R,principal,evidence:evC.artifact,...o});
const cGrant=async principal=>pgrant('plat',C.R,{T:C.T,principal,consent:(await cConsent(principal)).consent_id});
const cAccess=async who=>{const r=await access(who,C.R,C.T);return r.allowed?'ACTIVE_GRANT':(await admin`SELECT reason_code FROM sas.support_access_audit WHERE tenant_id=${C.T} ORDER BY observed_at DESC LIMIT 1`)[0].reason_code;};
await HC.configure('REVERSIBLE');
const gCR=await cGrant(P.support8);                                           // binds REVERSIBLE
await HC.configure('TERMINAL');
const gCT=await cGrant(P.support9);                                           // binds TERMINAL
const cOpen=await cConsent(P.support10);                                      // open and unused when the tenant is suspended
ps.modes=(await admin`SELECT string_agg(suspension_mode,',' ORDER BY suspension_mode) m FROM sas.support_grant WHERE id IN (${gCR.support_grant_id},${gCT.support_grant_id}) AND platform_grant_id IS NOT NULL`)[0].m;
ps.before={reversible:await cAccess('support8'),terminal:await cAccess('support9')};
await settle();
const pSusp=(await w`SELECT * FROM api.platform_suspend_tenant(${S('psusp')},${C.T}::uuid,'arrears',${live()},${cPolicy}::uuid,NULL::bigint,${key('psuspend')})`)[0];
ps.suspend={state:pSusp.state,effects:pSusp.effect_refs.length};
ps.event=(await admin`SELECT basis, branch, tenant_class, authority_decision_id IS NULL AS no_decision FROM sas.tenant_lifecycle WHERE id=${pSusp.event_id}`)[0];
ps.terminal_revocation=(await admin`SELECT cause, platform_grant_id, authority_decision_id, lifecycle_setting_id IS NOT NULL AS mode_bound, cause_event_id=${pSusp.event_id} AS this_event
  FROM sas.support_revocation WHERE support_grant_id=${gCT.support_grant_id}`);
ps.terminal_access=await cAccess('support9');
ps.reversible_revocations=(await admin`SELECT count(*)::int n FROM sas.support_revocation WHERE support_grant_id=${gCR.support_grant_id}`)[0].n;
ps.reversible_access=await cAccess('support8');
ps.platform_grant_on_suspended_tenant=await refusal(()=>pgrant('plat',C.R,{T:C.T,principal:P.support10,consent:cOpen.consent_id}));
// E-M047-01: a 045 ResumeTenant of C (platform branch, a tenant-specific ResumeTenant grant, a review registered after the suspension by neither
// actor, one reconciliation) lifts the suspension: the REVERSIBLE platform-branch grant answers again without being re-issued; the TERMINAL one
// stays revoked (revocation is final) and its revocation row is kept.
await sleep(1000-Date.now()%1000+20);
const cReview=(await seedEvidence(C.T,C.R,new Date(Math.floor(Date.now()/1000)*1000),{key:'pc-resume-review',body:'{"review":"pc"}'})).artifact;
const cRecon=(await seedEvidence(C.T,C.R,old,{key:'pc-recon',body:'{"recon":"pc"}'})).artifact;
const cVer=Number((await admin`SELECT version FROM sas.tenant WHERE id=${C.T}`)[0].version);
await settle();
const pRes=(await w`SELECT * FROM api.resume_tenant(${S('presC')},${C.T}::uuid,${live()},${cReview}::uuid,${[cRecon]}::uuid[],${cVer}::bigint,${key('presume')})`)[0];
ps.resume={state:pRes.state,version_next:Number(pRes.version)===cVer+1,effects:pRes.effect_refs.length,replayed:pRes.replayed};
ps.resume_event=(await admin`SELECT kind, branch, resume_basis_kind, platform_grant_id IS NOT NULL AS by_platform_grant FROM sas.tenant_lifecycle WHERE id=${pRes.event_id}`)[0];
ps.resumed_access={reversible:await cAccess('support8'),terminal:await cAccess('support9')};
ps.resumed_revocations={reversible:(await admin`SELECT count(*)::int n FROM sas.support_revocation WHERE support_grant_id=${gCR.support_grant_id}`)[0].n,
  terminal:(await admin`SELECT count(*)::int n FROM sas.support_revocation WHERE support_grant_id=${gCT.support_grant_id}`)[0].n};
results.platform_suspension=ps;

// ================= suspension: 045 SuspendTenant (tenant branch) over both support branches; last, the tenant stays SUSPENDED =================
const su={};
await H.configure('TERMINAL');
const gT=await cgrant('plat',A.R,{principal:P.support7});                     // binds TERMINAL
await H.grant('owner','SuspendTenant');
const susp=(await w`SELECT * FROM api.suspend_tenant(${S('owner')},${A.T}::uuid,${A.R}::uuid,'maintenance',${live()},${routePolicyVersion}::uuid,NULL::bigint,${key('suspend')})`)[0];
su.state=susp.state;
su.revoked_terminal_platform_grant=(await admin`SELECT cause, platform_grant_id, authority_decision_id IS NOT NULL AS decided FROM sas.support_revocation
  WHERE support_grant_id=${gT.support_grant_id} AND cause_event_id=${susp.event_id}`)[0];
su.terminal_access=await accessCode('support7',A.R);
su.reversible_access=await accessCode('support5',A.R);                        // gO binds REVERSIBLE: withheld, not revoked
su.reversible_not_revoked=(await admin`SELECT count(*)::int n FROM sas.support_revocation v JOIN sas.support_grant g ON g.tenant_id=v.tenant_id AND g.id=v.support_grant_id
  WHERE g.support_principal_id=${P.support5} AND v.cause='TENANT_SUSPENDED'`)[0].n;
su.reader_after=await refusal(()=>grants('owner'));                          // a suspended tenant's root membership is not current
results.suspension=su;

// ================= roles =================
const FNS=['api.platform_grant_support(text,uuid,uuid,uuid,timestamptz,uuid,text)','api.platform_revoke_support(text,uuid,uuid,text,text)','api.support_access(text,uuid,uuid,text)',
  'api.consent_platform_support(text,uuid,uuid,uuid,uuid,timestamptz,uuid,text)','api.withdraw_platform_support_consent(text,uuid,uuid,uuid,text)','api.support_grants(text,uuid,uuid)'];
const INTERNAL=['api._synthetic_platform_actor(text,text,uuid)','sas.require_platform_support_branch()','sas.synthetic_platform_grant_current(uuid,uuid,text,uuid,timestamptz)',
  'sas.require_platform_support_consent()','sas.require_platform_consent_withdrawal()'];
const TABLES=['sas.support_grant','sas.support_revocation','sas.platform_authority_grant','sas.platform_support_consent','sas.platform_support_consent_withdrawal','sas.grant_support_decision_use'];
const ro={};
for(const r of ['c10_app_writer','c10_app_reader']){
  ro[r]={public_functions:(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
    internal:(await admin`SELECT count(*)::int n FROM unnest(${INTERNAL}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
    tables:(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p WHERE has_table_privilege(${r},t,p)`)[0].n};
}
ro.writer_reads_table=await code(()=>w`SELECT count(*) FROM sas.platform_support_consent`);
ro.definer_owned=(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
  WHERE pg_get_userbyid(p.proowner)='c10_definer' AND p.prosecdef AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
ro.security_definer_outside_api=(await admin`SELECT array_agg(n.nspname||'.'||p.proname ORDER BY n.nspname||'.'||p.proname) f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname<>'api'`)[0].f;
ro.forced_rls=(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t JOIN pg_class c ON c.oid=t::regclass WHERE c.relrowsecurity AND c.relforcerowsecurity`)[0].n;
results.roles=ro;
results.audit_codes=(await admin`SELECT array_agg(DISTINCT reason_code ORDER BY reason_code) c FROM sas.support_access_audit WHERE tenant_id=${A.T}`)[0].c;
} finally {
  await w.end();await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});await admin.end();
}
console.log(JSON.stringify(results));
// Fail loudly on the load-bearing outcomes (the full JSON above is the receipt; this only guards a silent regression).
const H42='42501:authority held',get=p=>p.split('.').reduce((o,k)=>o?.[k],results);
const CONSENT_GUARD='23514:a platform-branch support grant needs a matching, open tenant consent issued by someone else whose authority is current';
const CONSENT_ROW_GUARD="23514:a platform support consent needs the issuer's own GrantSupport decision at the tenant root, now";
const WITHDRAWAL_ROW_GUARD="23514:a consent withdrawal needs an unused consent and the actor's own GrantSupport decision at its tenant root, now";
const BRANCH_GUARD=s=>s.startsWith('23514:a platform-branch support record');
const EXPECT=[['unarmed.platform_grant',H42],['unarmed.platform_revoke',H42],['unarmed.consent_issued',true],['authority.uniform',[H42]],
  ['not_configured.platform_grant','23514:support_lifecycle_not_configured'],
  ...['platform_holder_cannot_consent','no_authority','revoke_holder_cannot_consent','not_at_root','other_tenant_root','unknown_subject'].map(k=>['consent.'+k,H42]),
  ['consent.ceiling_over_72h','23514:support_expiry_outside_policy'],['consent.self_consent','23514:support_self_grant'],
  ['consent.evidence_of_other_tenant','23503:evidence_reference_not_in_tenant'],['consent.replay',true],['consent.replay_same_id',true],
  ['consent.replay_other_payload','23505:idempotency_key_reused_with_different_payload'],['consent.replay_other_actor','23505:idempotency_key_reused_by_another_actor'],
  ['consent.row',{by_owner:true,at_root:true,action_key:'GrantSupport',allowed:true,decided_for_owner:true}],
  ['consent.withdraw_no_authority',H42],['consent.withdraw_platform_holder',H42],['consent.withdraw_unknown','23503:platform_support_consent_unknown'],
  ['consent.withdraw_ev_plan_as_consent','23503:platform_support_consent_unknown'],['consent.withdrawn_replayed',false],['consent.withdraw_replay',true],
  ['consent.withdraw_again_other_reason','23514:platform_support_consent_withdrawn'],['consent.withdraw_by_other_admin',false],
  ['grant.plan_artifact_as_consent','23503:platform_support_consent_unknown'],['grant.consent_evidence_as_consent','23503:platform_support_consent_unknown'],
  ['grant.no_consent','23503:platform_support_consent_unknown'],['grant.consent_of_other_tenant','23503:platform_support_consent_unknown'],
  ['grant.consent_principal_mismatch','23514:platform_support_consent_mismatch'],['grant.consent_scope_mismatch','23514:platform_support_consent_mismatch'],
  ['grant.expiry_beyond_consent','23514:support_expiry_beyond_consent'],['grant.consent_withdrawn','23514:platform_support_consent_withdrawn'],
  ['grant.consent_self_issued','23514:platform_support_consent_self_issued'],['grant.consent_expired','23514:platform_support_consent_expired'],
  ['grant.consent_used','23514:platform_support_consent_used'],['grant.withdraw_used_consent','23514:platform_support_consent_used'],
  ['grant.row',{by_plat:true,grant_named:true,consent_named:true,consent_evidence:true,no_tenant_grant:true,no_decision:true,suspension_mode:'REVERSIBLE',v:1}],['grant.access','ACTIVE_GRANT'],
  ['grant.access_other_tenant',false],['grant.self_grant','23514:support_self_grant'],['grant.scope_of_other_tenant','23503:support_scope_not_current_in_tenant'],
  ['grant.tenant_branch_still_works','ACTIVE_GRANT'],
  ['revoke.access_after','REVOKED'],['revoke.row',{cause:'PLATFORM_REVOKED',grant_named:true,no_decision:true,by_plat:true}],
  ['revoke.platform_revokes_tenant_grant','OK'],['revoke.platform_revocation_of_tenant_grant_cause','PLATFORM_REVOKED'],
  ['revoke.tenant_revokes_platform_grant','OK'],['revoke.platform_access_after_tenant_revoke','REVOKED'],
  ['revoke.tenant_revocation_row',{cause:'CONSENT_WITHDRAWN',tenant_branch:true,decided:true}],
  ['reader.owner',['CONSENT/PLATFORM/EXPIRED/','CONSENT/PLATFORM/OPEN/','CONSENT/PLATFORM/OPEN/','CONSENT/PLATFORM/USED/','CONSENT/PLATFORM/USED/',
    'CONSENT/PLATFORM/WITHDRAWN/WITHDRAWN','CONSENT/PLATFORM/WITHDRAWN/WITHDRAWN','GRANT/PLATFORM/REVOKED/CONSENT_WITHDRAWN','GRANT/PLATFORM/REVOKED/PLATFORM_REVOKED',
    'GRANT/TENANT/REVOKED/PLATFORM_REVOKED']],['reader.tenant_b',['CONSENT/PLATFORM/OPEN/']],['reader.platform_grant_listed',true],
  ['issuer.consent_names_issuer_grant',true],['issuer.access_before','ACTIVE_GRANT'],['issuer.reader_state_before','OPEN'],['issuer.issuer_consents_after',H42],
  ['issuer.grant_on_consent_after','23514:platform_support_consent_issuer_authority_ended'],['issuer.access_after','CONSENT_AUTHORITY_ENDED'],
  ['issuer.reader_state_after','ISSUER_AUTHORITY_ENDED'],['issuer.forged_grant_on_consent',CONSENT_GUARD],['issuer.reconsent_by_current_admin','ACTIVE_GRANT'],
  ['issuer.old_grant_still_ended','CONSENT_AUTHORITY_ENDED'],['issuer.withdraw_orphan_consent_by_current_admin',false],
  ['db_guard.consent_issuer_grant_not_current',CONSENT_ROW_GUARD],
  ['db_guard.definer_consent_fresh_control','rolled back'],['db_guard.definer_consent_stale_decision',CONSENT_ROW_GUARD],['db_guard.definer_consent_first_use','OK'],
  ['db_guard.definer_consent_reused_decision','23514:platform_support_consent_decision_already_used'],['db_guard.definer_consent_decision_of_withdrawal','23514:platform_support_consent_decision_already_used'],
  ['db_guard.definer_withdrawal_fresh_control','rolled back'],['db_guard.definer_withdrawal_stale_decision',WITHDRAWAL_ROW_GUARD],['db_guard.definer_withdrawal_first_use','OK'],
  ['db_guard.definer_withdrawal_reused_decision','23514:consent_withdrawal_decision_already_used'],['db_guard.definer_withdrawal_decision_of_consent','23514:consent_withdrawal_decision_already_used'],['reader.same_for_both',true],
  ...['no_authority','not_at_root','platform_holder','other_tenant','unknown_subject'].map(k=>['reader.'+k,H42]),
  ['use_time.before_expiry','ACTIVE_GRANT'],['use_time.after_platform_grant_expiry','GRANTER_AUTHORITY_ENDED'],['use_time.regrant_does_not_revive','GRANTER_AUTHORITY_ENDED'],
  ['use_time.dead_access','GRANTER_AUTHORITY_ENDED'],['use_time.dead_grant',H42],['use_time.dead_revoke',H42],
  ['use_time.dead_forged_row','23514:a platform-branch support record needs the current synthetic platform GrantSupport grant for this tenant'],
  ['site.paused','SITE_PAUSED'],['site.resumed','ACTIVE_GRANT'],['site.closed','REVOKED'],['site.close_revocation',{cause:'SITE_CLOSED',tenant_decided:true}],
  ['db_guard.consistent_row','OK'],['db_guard.consent_reused',s=>s.startsWith('23505:')&&s.includes('support_grant_consent_single_use')],
  ...['consent_missing','consent_unknown','consent_principal_mismatch','consent_withdrawn','consent_self_issued','consent_evidence_mismatch','expiry_beyond_consent']
    .map(k=>['db_guard.'+k,CONSENT_GUARD]),
  ['db_guard.other_tenant_platform_grant',BRANCH_GUARD],['db_guard.platform_wide_grant',BRANCH_GUARD],['db_guard.holder_mismatch',BRANCH_GUARD],
  ['db_guard.revoke_capability_as_grant',BRANCH_GUARD],['db_guard.tenant_row_with_consent',s=>s.includes('support_grant_one_branch')],
  ['db_guard.tenant_row_without_decision',s=>s.includes('support_grant_one_branch')],
  ['db_guard.consent_consistent_row','OK'],['db_guard.consent_over_72h',s=>s.startsWith('23514:')&&s.includes('platform_support_consent')],
  ['db_guard.consent_issuer_is_principal',s=>s.startsWith('23514:')&&s.includes('platform_support_consent')],
  ...['consent_without_root_decision','consent_not_at_root','consent_backdated'].map(k=>['db_guard.'+k,"23514:a platform support consent needs the issuer's own GrantSupport decision at the tenant root, now"]),
  ['db_guard.withdraw_used_consent',"23514:a consent withdrawal needs an unused consent and the actor's own GrantSupport decision at its tenant root, now"],
  ['db_guard.withdraw_twice',s=>s.startsWith('23505:')],['db_guard.update_consent','23514'],['db_guard.delete_withdrawal','23514'],
  ['db_guard.revocation_platform_as_consent_withdrawn',s=>s.includes('support_revocation_authority')],   // 045's check (alphabetically first) refuses before one_branch
  ['db_guard.revocation_platform_without_reason',s=>s.includes('support_revocation_explicit_shape')],
  ['db_guard.revocation_platform_with_event',s=>s.includes('support_revocation_event_shape')],
  ['db_guard.revocation_neither_branch',s=>s.includes('support_revocation_one_branch')],
  ['db_guard.cause_set',s=>['CONSENT_WITHDRAWN','SITE_CLOSED','SITE_PAUSED','TENANT_SUSPENDED','PLATFORM_REVOKED'].every(c=>s.includes(`'${c}'`))],
  ['db_guard.mode_setting_rule_kept',"CHECK (((cause = ANY (ARRAY['SITE_PAUSED'::text, 'TENANT_SUSPENDED'::text])) = (lifecycle_setting_id IS NOT NULL)))"],
  ['db_guard.authority_rule',"CHECK (((authority_decision_id IS NOT NULL) OR (cause = ANY (ARRAY['TENANT_SUSPENDED'::text, 'PLATFORM_REVOKED'::text]))))"],
  ['db_guard.composed_shapes',{tenant_suspended_platform_branch_suspension:'OK',tenant_suspended_tenant_branch_suspension:'OK',
    tenant_suspended_with_platform_grant:'23514:support_revocation_one_branch',platform_revoked:'OK',platform_revoked_with_decision:'23514:support_revocation_one_branch',
    consent_withdrawn_without_decision:'23514:support_revocation_authority',site_closed_without_decision:'23514:support_revocation_authority',
    site_closed_with_reason_only:'23514:support_revocation_explicit_shape',platform_revoked_without_hash:'23514:support_revocation_explicit_shape'}],
  ['db_guard.race_consent_holds_tenant_grant_waits',{first:'OK',second_waited:true,second:'23514:support_grant_decision_already_used',rows:{c:1,g:0,claim:'PLATFORM_CONSENT'}}],
  ['db_guard.race_tenant_grant_holds_consent_waits',{first:'OK',second_waited:true,second:'23514:platform_support_consent_decision_already_used',rows:{c:0,g:1,claim:'SUPPORT_GRANT'}}],
  ['db_guard.decision_use_update','23514'],['db_guard.decision_use_delete','23514'],
  ['platform_suspension.tenant_class','INDEPENDENT'],['platform_suspension.tenant_a_class','INDEPENDENT'],['platform_suspension.modes','REVERSIBLE,TERMINAL'],
  ['platform_suspension.before',{reversible:'ACTIVE_GRANT',terminal:'ACTIVE_GRANT'}],['platform_suspension.suspend',{state:'SUSPENDED',effects:1}],
  ['platform_suspension.event',{basis:'COMMERCIAL',branch:'PLATFORM',tenant_class:'INDEPENDENT',no_decision:true}],
  ['platform_suspension.terminal_revocation',[{cause:'TENANT_SUSPENDED',platform_grant_id:null,authority_decision_id:null,mode_bound:true,this_event:true}]],
  ['platform_suspension.terminal_access','REVOKED'],['platform_suspension.reversible_revocations',0],['platform_suspension.reversible_access','TENANT_NOT_ACTIVE'],
  ['platform_suspension.platform_grant_on_suspended_tenant','23514:tenant_not_active'],
  // E-M047-01: a 045 resume of an INDEPENDENT tenant restores the REVERSIBLE platform-branch grant; the TERMINAL one stays revoked
  ['platform_suspension.subscription','55000:HELD: effect_basis_not_native'],['platform_suspension.subscription_fixture','ACTIVE'],['platform_suspension.resume',{state:'ACTIVE',version_next:true,effects:0,replayed:false}],
  ['platform_suspension.resume_event',{kind:'RESUME',branch:'PLATFORM',resume_basis_kind:'SUBSCRIPTION_TERM',by_platform_grant:true}],
  ['platform_suspension.resumed_access',{reversible:'ACTIVE_GRANT',terminal:'REVOKED'}],['platform_suspension.resumed_revocations',{reversible:0,terminal:1}],
  ['db_guard.definer_tenant_grant_decision_of_consent','23514:support_grant_decision_already_used'],
  ['db_guard.definer_tenant_grant_decision_of_withdrawal','23514:support_grant_decision_already_used'],
  ['suspension.revoked_terminal_platform_grant',{cause:'TENANT_SUSPENDED',platform_grant_id:null,decided:true}],['suspension.terminal_access','REVOKED'],
  ['suspension.reversible_access','TENANT_NOT_ACTIVE'],['suspension.reversible_not_revoked',0],['suspension.reader_after','42501:authority held'],
  ['roles.c10_app_writer',{public_functions:6,internal:0,tables:0}],['roles.c10_app_reader',{public_functions:0,internal:0,tables:0}],['roles.definer_owned',6],['roles.forced_rls',6],
  ['roles.security_definer_outside_api',['pol.require_enforcement_current','pol.require_settings_audit','pol.require_settings_audit_matches']]];
const bad=EXPECT.filter(([p,v])=>typeof v==='function'?!v(String(get(p))):JSON.stringify(get(p))!==JSON.stringify(v));
if(bad.length){console.error('UNEXPECTED: '+JSON.stringify(bad.map(([p,v])=>({path:p,expected:typeof v==='function'?'predicate':v,got:get(p)}))));process.exitCode=1;}
}
