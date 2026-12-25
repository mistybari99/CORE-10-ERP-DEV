// M053 capability registration, registry reconciliation, method-family producer status and PreviewActivation diff (slice F; MC04 R-11,
// R-03 part F, R-12; FND-B02-19, FND-19 / R-03, FND-B02-20, FND-B02-21) on real PostgreSQL through an ACTUAL restricted LOGIN role and
// the real api.* functions. Sections:
//   plain       an UNARMED (operational-shaped) database: RegisterCapability fails closed (B-2), operational rows keep the 013 refusal
//   boundary    B-2 stays for every non-synthetic pol.capability row; only the native writer under the live marker and the exact
//               disposable environment identity can add a SYNTHETIC row; triggers off (replica) do not open it
//   register    C/9 RegisterCapability: shape, platform authority, held / provider / paid / unknown / unselected-schema refusals, exact
//               current-release PASS proof (D 049), tenant leak, independent synthetic review (bounded, single use), replay, conflicts
//   dag         dependency DAG: current dependencies only; a forged cycle (rolled back) is drift
//   reconcile   FND-19 / R-03: iam.action_registration_state resolves registered keys to their exact synthetic capability; forged
//               handler, cycle and dead marker are REGISTRY_DRIFT; interim keys without a capability row are unchanged
//   concurrency two registrations of one action at once: exactly one wins
//   method_family  FND-B02-20 (K-3 amended, 57b9944): the method_version_ref family producer. RegisterRuleDefinition (C/278) request
//               api.request_method_definition (typed payload, reconciled synthetic capability, exact evidence intent and artifact, policy
//               review route and quorum), independent review (api.cast_review), api.register_method_definition (approved request only,
//               non-overlapping window); the replaced 031 / 052 guards admit the family only from the native writer under the live marker
//               and keep every other family exactly as before
//   preview     C/105 diff against the ACTIVE plan, deterministic hash (ActivateProfile still accepts it), redaction, no effect
//   stale_release  a PASS of an older release no longer registers; existing registrations are not re-read (registration-time currency)
//   marker_death   the provisioner role shape changes: registered keys drift, interim keys stay, the writer fails closed
// SYNTHETIC principals, tenants and evidence in throwaway databases. Usage:
//   node tests/b02-capability-method-postgres.mjs local <unix-socket-dir> <armed-database> <plain-database>
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import util from 'node:util';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {seedPlan,world,DAY} from './lib-settings-flow.mjs';
import {syntheticRoot,platformGrant,ceremonyRoot} from './lib-synthetic-root.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {supportHarness} from './b02-synthetic-harness.mjs';

const [mode,socketDir,database,plainDatabase]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database||!plainDatabase)throw new Error('usage: local <socket-dir> <armed-database> <plain-database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const plain=postgres({host:socketDir,user:'postgres',database:plainDatabase,max:2,onnotice:()=>{}});
const NAMES=['maker','req','sign','rev1','rev2','owner','publisher','adopter','op','op2','outsider','reg','reg2','crev','crev2','crev3'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const run=uuid().slice(0,8),W='c10_cm_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const wPlain=postgres({host:socketDir,user:W,database:plainDatabase,max:1,onnotice:()=>{}});
const S=k=>'synthetic-'+k,tok=k=>'sub:synthetic-'+k;
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const sha=s=>createHash('sha256').update(s).digest('hex');
const refusal=async f=>{try{await f();return 'ALLOWED';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const live=()=>new Date(Date.now()-50);
const rvUntil=()=>new Date(Date.now()+3600_000);
const census=async db=>(await db`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE p.prosecdef AND s.nspname<>'api'`)[0].n;
const results={};
const section=async(name,f)=>{const r={};results[name]=r;try{await f(r);}catch(e){r.error=e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
const ROLLBACK=new Error('rollback');
const rolledBack=async(db,f)=>{let out;try{await db.begin(async tx=>{out=await f(tx);throw ROLLBACK;});}catch(e){if(e!==ROLLBACK)return e?.code?`${e.code}:${e.message}`:String(e?.message);}return out;};
const SCHEMA='0.4-semantic-audit-candidate';
const HELD4=['A-01.01','E-10.02','G-02.05','I-06.07'];
const PAID=['PublishPlatformPlan','TransitionPlatformSubscription','IssuePlatformInvoice','RecordPlatformSettlement','TransitionActivationLane','ProvisionTenant','RenewPlatformSubscription'];
const CHECK_DEF="CHECK (((NOT (attestation_class IS DISTINCT FROM 'SYNTHETIC'::text)) AND (state = 'REGISTERED'::text) AND (version = 1) AND (updated_at = created_at) AND (synthetic_marker_id IS NOT NULL) AND (environment_digest IS NOT NULL) AND (release_identity_id IS NOT NULL) AND (release_environment IS NOT NULL) AND (registered_by IS NOT NULL) AND (platform_grant_id IS NOT NULL) AND (review_id IS NOT NULL) AND (idempotency_key IS NOT NULL) AND (payload_hash IS NOT NULL)))";
// N-1 (049): aud.release_identity is deployment-owned (no writer); the database owner registers it, ageMs before now.
const registerRelease=async(db,T,k,ageMs,env='SYNTH-STAGING')=>{const id=uuid(),at=new Date(Date.now()-ageMs);
  await db`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
    VALUES (${id},${T},1,${at},${at},${k},${sha('repo-'+k)},${sha('commit-'+k).slice(0,40)},${sha('build-'+k)},${env})`;return id;};

// The pinned receipt: every branch and refusal, exact SQLSTATE and text.
const EXPECTED={
  "plain":{"no_live_marker":true,"register":"55000:HELD: RegisterCapability has no admitted producer outside a live synthetic isolation context (B-2)","operational_review":"42501:platform_authority_not_current","superuser_operational_insert":"23514:new row for relation \"capability\" violates check constraint \"capability_platform_attestation_dependency\"","superuser_synthetic_claim":"42501:capability_registration_requires_the_native_writer","capability_rows":0,"method_request":"55000:HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)","superuser_method_definition":"42501:method_definition_requires_the_native_writer"},
  "boundary":{"check_def":CHECK_DEF,"rows_before":0,"superuser_operational_insert":"23514:new row for relation \"capability\" violates check constraint \"capability_platform_attestation_dependency\"","replica_operational_insert":"23514:new row for relation \"capability\" violates check constraint \"capability_platform_attestation_dependency\"","superuser_synthetic_claim":"42501:capability_registration_requires_the_native_writer","definer_wrong_environment":"42501:capability_environment_identity_mismatch","definer_other_marker":"42501:capability_synthetic_marker_not_live","app_role_insert":"42501:permission denied for schema pol","grantable_rows":44},
  "register":{"invalid_key":"23514:capability_request_invalid","duplicate_dependency":"23514:capability_request_invalid","dynamic_handler":"23514:capability_request_invalid","no_review":"23514:capability_request_invalid","no_platform_grant":"42501:platform_authority_not_current","reviewer_grant_only":"42501:platform_authority_not_current","unknown_action":"23514:capability_action_not_registered","held_in_registry":"55000:HELD: action SuspendTenant is held in the registry","held_four":{"A-01.01":"55000:HELD: capability A-01.01 is one of the four held capabilities","E-10.02":"55000:HELD: capability E-10.02 is one of the four held capabilities","G-02.05":"55000:HELD: capability G-02.05 is one of the four held capabilities","I-06.07":"55000:HELD: capability I-06.07 is one of the four held capabilities"},"provider_paid":{"PublishPlatformPlan":"55000:HELD: provider or paid capability PublishPlatformPlan is not registrable (B-8/B-9)","TransitionPlatformSubscription":"55000:HELD: provider or paid capability TransitionPlatformSubscription is not registrable (B-8/B-9)","IssuePlatformInvoice":"55000:HELD: provider or paid capability IssuePlatformInvoice is not registrable (B-8/B-9)","RecordPlatformSettlement":"55000:HELD: provider or paid capability RecordPlatformSettlement is not registrable (B-8/B-9)","TransitionActivationLane":"55000:HELD: provider or paid capability TransitionActivationLane is not registrable (B-8/B-9)","ProvisionTenant":"55000:HELD: provider or paid capability ProvisionTenant is not registrable (B-8/B-9)","RenewPlatformSubscription":"55000:HELD: provider or paid capability RenewPlatformSubscription is not registrable (B-8/B-9)"},"no_selected_schema":"55000:HELD: no selected typed schema for action AddMember","wrong_handler":"23514:capability_handler_not_allowlisted","wrong_schema":"23514:capability_schema_not_selected","proof_other_tenant":"23503:capability_proof_not_in_tenant","proof_unknown":"23503:capability_proof_not_in_tenant","proof_not_run":"55000:HELD: capability proof is not a PASS of the exact current release","proof_fail":"55000:HELD: capability proof is not a PASS of the exact current release","proof_old_release":"55000:HELD: capability proof is not a PASS of the exact current release","dependency_unknown":"23514:capability_dependency_not_current","review_of_other_request":"42501:capability_review_not_independent_synthetic_approval","review_reject":"42501:capability_review_not_independent_synthetic_approval","self_review":"42501:capability_review_not_independent_synthetic_approval","reviewer_without_grant":"42501:platform_authority_not_current","review_over_24h":"23514:platform_review_invalid","review_invalid_decision":"23514:platform_review_invalid","review_replay":{"same_id":true,"first":false,"second":true},"review_key_reused_other_payload":"23505:idempotency_key_reused_with_different_payload","review_key_reused_other_actor":"23505:idempotency_key_reused_by_another_actor","expired_review":"42501:platform_review_expired","revoked_reviewer":"42501:platform_review_reviewer_not_current","positive":{"state":"REGISTERED","replayed":false},"row":{"action_key":"SwitchContext","handler_key":"api.switch_context","schema_version":SCHEMA,"state":"REGISTERED","attestation_class":"SYNTHETIC","marker_live":true,"release_is_current":true,"release_environment":"SYNTH-STAGING","proof_tenant":true,"environment_digest_matches":true},"replay":{"same_id":true,"replayed":true},"key_reused_other_payload":"23505:idempotency_key_reused_with_different_payload","other_actor_same_key":"23505:idempotency_key_reused_by_another_actor","already_registered":"23505:capability_already_registered","row_update":"23514:capability identity is immutable","row_delete":"23514:capability identity is immutable","no_tenant_effect":{"grants":0,"entitlements":0,"assignments":0,"definitions":0,"platform_grants":0,"active_capabilities":0}},
  "dag":{"with_dependency":"REGISTERED","dependency_edges":"CreateSite->SwitchContext","dependency_on_unregistered_id":"23514:capability_dependency_not_current","dependency_row_update":"23514:capability_dependency identity is immutable","dependency_app_insert":"42501:permission denied for schema pol","dependency_superuser_insert":"42501:capability_dependency_requires_the_native_writer","forged_cycle":{"SwitchContext":"REGISTRY_DRIFT","CreateSite":"REGISTRY_DRIFT"}},
  "reconcile":{"states":{"SwitchContext":"NONMONETARY","CreateSite":"NONMONETARY","GrantAuthority":"NONMONETARY","SuspendTenant":"HELD","NoSuchAction":"UNKNOWN","AddMember":"NONMONETARY"},"facts":{"SwitchContext":"ROOT_ALLOW_FACT","CreateSite":"ROOT_ALLOW_FACT"},"forged_handler":{"state":"REGISTRY_DRIFT","fact":"ACTION_NOT_REGISTERED"},"forged_operational_marker_row":"REGISTRY_DRIFT","after_rollback":{"SwitchContext":"NONMONETARY","PauseSite":"NONMONETARY"},"no_automatic_grant":0},
  "concurrency":{"outcomes":["23505:capability_already_registered","REGISTERED"],"rows":1},
  "method_family":{"route_quorum":2,"request_invalid_version":"23514:method_definition_request_invalid","request_version_of_other_action":"23514:method_definition_request_invalid","request_no_authority":"42501:authority held","request_unregistered_action":"55000:HELD: action GrantAuthority has no reconciled synthetic capability; a method version needs one","request_wrong_schema":"23514:method_definition_schema_not_selected","request_unknown_intent":"23503:evidence_reference_not_in_tenant","request_unknown_artifact":"23503:evidence_reference_not_in_tenant","request_hash_mismatch":"23514:method_definition_evidence_mismatch","request_intent_of_other_version":"23514:method_definition_evidence_mismatch","request_parameters_invalid":"23514:method_definition_parameters_invalid","request_intent_expired":"23514:method_definition_evidence_mismatch","request":{"required_reviewers":2,"replayed":false,"audit":true},"request_replay":{"same":true,"replayed":true},"request_key_reused_other_payload":"23505:idempotency_key_reused_with_different_payload","request_key_reused_other_actor":"23505:idempotency_key_reused_by_another_actor","request_row":{"state":"SUBMITTED","action_key":"RegisterRuleDefinition","family":"method_version_ref","keys":["action_key","definition_artifact_id","definition_hash","evidence_intent_id","family_key","schema_version","version_key"]},"superuser_request_bad_payload":"23514:a method_version_ref RegisterRuleDefinition request requires exactly its typed payload, a live synthetic isolation context and the requester's current authority","approval_family_request_unchanged":"23514:RegisterRuleDefinition request requires the APPROVAL family, a definition hash and the requester's current authority","register_before_approval":"23514:review_request_unknown","requester_cannot_review":"42501:authority held","request_state_after_review":"APPROVED","register_not_requester":"42501:authority held","register_backdated":"23514:method_definition_effective_window_invalid","register_window_invalid":"23514:method_definition_request_invalid","register":{"state":"REGISTERED","replayed":false,"audit":true},"register_key_reused_other_payload":"23505:idempotency_key_reused_with_different_payload","register_approval_reused":"23505:approval_already_consumed","definition_row":{"family_key":"method_version_ref","version_key":"SwitchContext/1","schema_version":SCHEMA,"hash_ok":true,"artifact":true,"open_ended":true,"approval":true},"register_overlap":"23514:method_version_overlaps_an_applicable_version","request_version_already_registered":"23505:method_version_already_registered","superuser_method_definition":"42501:method_definition_requires_the_native_writer","definer_method_definition_without_approval":"23514:definition registration requires an approved, independently reviewed RegisterRuleDefinition request for exactly this definition","other_family_definition_unchanged":"55000:qualified native definition writer unavailable for this family","definition_row_update":"23514:registered_definition identity is immutable","no_grant_or_activation":{"active":0,"assignments":0}},
  "preview":{"registration_alone_does_not_activate":{"result":"REJECTED","reasons":["capability_not_registered:SwitchContext","method_version_unresolved:SwitchContext"]},"p1_diff":{"against_active_plan":false,"capabilities":{"added":[],"removed":[],"kept":[]},"methods":{"added":[],"removed":[],"changed":[]},"packs":{"added":[],"removed":[],"kept":[]},"obligations":{"outstanding":[],"of_active_plan":[]},"screens":"HELD: no screen registry is bound to an activation plan","roles":"HELD: no role binding is part of an activation plan"},"p1_activate":"ACTIVE","p2_compose":"COMPATIBLE","p2_diff":{"against_active_plan":true,"capabilities":{"added":[],"removed":[],"kept":[]},"methods":{"added":[],"removed":[],"changed":[]},"packs":{"added":["cm-pack/1"],"removed":[],"kept":[]},"obligations":{"outstanding":[],"of_active_plan":[]},"screens":"HELD: no screen registry is bound to an activation plan","roles":"HELD: no role binding is part of an activation plan"},"p2_hash_stable":true,"no_effect":{"plans":0,"plan_states_changed":1,"method_members":0,"pack_members":0,"assignments":0,"entitlements":0,"grants":0,"capabilities":0,"definitions":0},"crafted_manifest_diff":{"capabilities":{"added":["SwitchContext"],"removed":[],"kept":[]},"methods":{"added":["SwitchContext:REQUIRED:ELIGIBLE"],"removed":[],"changed":[]}},"redacted":{"capability_id":false,"entitlement":false},"method_resolved_capability_still_held":{"result":"REJECTED","reasons":["capability_not_registered:SwitchContext"]},"cross_tenant_plan":"23503:activation_plan_not_found","non_member":"42501:authority held"},
  "stale_release":{"register_with_old_pass":"55000:HELD: capability proof is not a PASS of the exact current release","existing_state":"NONMONETARY"},
  "marker_death":{"live_marker":"dead","states":{"SwitchContext":"REGISTRY_DRIFT","CreateSite":"REGISTRY_DRIFT","GrantAuthority":"NONMONETARY"},"fact":"ACTION_NOT_REGISTERED","register":"55000:HELD: RegisterCapability has no admitted producer outside a live synthetic isolation context (B-2)","review":"42501:platform_authority_not_current","method_request":"55000:HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)","live_again":true,"states_again":{"SwitchContext":"NONMONETARY","CreateSite":"NONMONETARY"}},
  "security_definer_outside_api":3,
  "api_functions_owned_by_definer":8,
  "app_writer_executable":"preview_activation,register_capability,register_method_definition,register_method_definition,request_method_definition,request_method_definition,review_capability_registration",
  "forced_rls":4
};

const {seedEvidence}=makeFixtures(admin,P.maker);
// NON-NATIVE fixture N-M: an evidence intent (RULE_DEFINITION, target method_version_ref, the version key) with its artifact, written through
// the same B01 path and triggers as lib-pg-fixtures seedEvidence (which pins target APPROVAL / v1), inserted by the database owner.
async function seedMethodEvidence(T,R,validFrom,{version,body,digest=null,expiresMs=86400000}){
  const bytes=Buffer.from(body),h=createHash('sha256').update(bytes).digest('hex');
  const at=new Date(Math.ceil(validFrom.getTime()/1000)*1000),iso=d=>d.toISOString().replace(/\.\d+Z$/,'Z');
  const intent=uuid(),artifact=uuid(),prov=uuid(),ref=`${T}/${artifact}`;
  await admin.begin(async tx=>{
    const src=async(action,contract,payload,result)=>{
      const occ=uuid(),rcp=uuid(),[{ph}]=await tx`SELECT ops.flat_evidence_hash(${tx.json(payload)}::jsonb) AS ph`;
      await tx`INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES(${occ},${T},1,${at},${at},'evidence-test',${rcp},${ph},${P.maker},${new Date(at.getTime()-7200000)},${new Date(at.getTime()-3600000)},'CAPTURED')`;
      await tx`INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
        VALUES(${rcp},${T},1,${at},${at},${occ},${action},${rcp},${ph},'RECORDED',${P.maker},${R},${contract},${uuid()},${tx.json(result)},'[]','{}')`;
      return rcp;};
    const exp=new Date(Math.ceil((Date.now()+expiresMs)/1000)*1000),td=digest??h;
    let p={scope_id:R,intent_kind:'RULE_DEFINITION',intent_key:'method-'+version,target_key:'method_version_ref',version_key:version,target_digest:td,expires_at:iso(exp)};
    let r=await src('OpenEvidenceIntent','0.11-part02-e10-design-candidate',p,{intent_id:intent});
    await tx`INSERT INTO ops.evidence_intent(id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,source_receipt_id,source_payload)
      VALUES(${intent},${T},${R},'RULE_DEFINITION',${'method-'+version},'method_version_ref',${version},${td},${exp},${r},${tx.json(p)})`;
    await tx`INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES(${artifact},${T},1,${at},${at},${ref},${h},'application/json',${at},'QUARANTINED',${bytes})`;
    p={scope_id:R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:intent,quarantined_object_ref:ref,expected_content_hash:h,captured_at:iso(at),source_description:'Synthetic method definition'};
    r=await src('RegisterEvidenceArtifact','0.24r-evidence-pair-design',p,{artifact_id:artifact,content_hash:h,status:'QUARANTINED'});
    await tx`INSERT INTO ops.artifact_provenance(id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES(${prov},${T},${artifact},${R},${r},'RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT',${intent},${h},'QUARANTINED',${tx.json(p)})`;
    await tx`INSERT INTO ops.artifact_typed_subject(id,tenant_id,provenance_id,rule_definition_intent_id) VALUES(${uuid()},${T},${prov},${intent})`;
  });
  return {intent,artifact,hash:h};
}
const methodDoc=(action,version,handler,schema=SCHEMA)=>JSON.stringify({family_key:'method_version_ref',action_key:action,version_key:version,handler_key:handler,schema_version:schema});
const state=(action,T)=>admin`SELECT iam.action_registration_state(${T}::uuid,${action}) s`.then(r=>r[0].s,e=>`${e.code}:${e.message}`);
const states=async(T,keys,db=admin)=>Object.fromEntries(await Promise.all(keys.map(async k=>[k,await db`SELECT iam.action_registration_state(${T}::uuid,${k}) s`.then(r=>r[0].s,e=>`${e.code}:${e.message}`)])));
const fact=(db,who,X,action)=>db`SELECT fact FROM iam.resolve_scope_fact(${S(who)},${X.T}::uuid,${X.R}::uuid,${action})`.then(r=>r[0]?.fact??null,e=>`${e.code}:${e.message}`);
const dg=o=>admin`SELECT api._capability_request_digest(${o.action},${o.handler},${o.schema},${o.deps}::uuid[],${o.proof}::uuid,${o.proofTenant}::uuid) d`.then(r=>r[0].d);
let nk=0;const rkey=()=>`rv-${++nk}`;
const reviewRow=(d,who='crev',{decision='APPROVE',until=rvUntil(),db=w,key=rkey()}={})=>db`SELECT * FROM api.review_capability_registration(${S(who)},${d},${decision},'synthetic capability review',${until}::timestamptz,${key})`.then(x=>x[0]);
const review=async(d,who,o)=>(await reviewRow(d,who,o)).review_id;
const reg=(o,who='reg',db=w)=>db`SELECT * FROM api.register_capability(${S(who)},${o.action},${o.handler},${o.schema},${o.deps}::uuid[],${o.proof}::uuid,${o.proofTenant}::uuid,${o.review}::uuid,${o.key})`;
const approved=async(o,who='crev')=>({...o,review:await review(await dg(o),who)});
const counts=async()=>(await admin`SELECT (SELECT count(*)::int FROM iam.authority_grant) grants,(SELECT count(*)::int FROM sas.entitlement) entitlements,
  (SELECT count(*)::int FROM pro.capability_assignment) assignments,(SELECT count(*)::int FROM pol.registered_definition) definitions,
  (SELECT count(*)::int FROM sas.platform_authority_grant) platform_grants,(SELECT count(*)::int FROM pol.capability WHERE state='ACTIVE') active_capabilities`)[0];

try {
// ================= plain: an unarmed (operational-shaped) database =================
await section('plain',async r=>{
  r.no_live_marker=(await plain`SELECT foundation.live_synthetic_marker() m`)[0].m===null;
  r.register=await refusal(()=>reg({action:'SwitchContext',handler:'api.switch_context',schema:SCHEMA,deps:[],proof:uuid(),proofTenant:uuid(),review:uuid(),key:'p-1'},'reg',wPlain));
  // an operational root and grant (no marker): the platform reviewer refuses it
  for(const [k,p] of Object.entries(P))await plain`INSERT INTO iam.principal VALUES (${p},1,now(),now(),${S(k)},'ACTIVE') ON CONFLICT (id) DO NOTHING`;
  const root=await ceremonyRoot(plain);
  await plain`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
    VALUES (${uuid()},${P.crev},'ReviewCapabilityRegistration','PLATFORM',NULL,now()-interval '1 hour',now()+interval '1 day','ACTIVE',${'c'.repeat(64)},${root.id})`;
  r.operational_review=await refusal(()=>review('a'.repeat(64),'crev',{db:wPlain}));
  r.superuser_operational_insert=await refusal(()=>plain`INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id)
    VALUES (${uuid()},1,now(),now(),'SwitchContext','api.switch_context',${SCHEMA},${uuid()},'ACTIVE','aud.evidence_receipt',${uuid()})`);
  r.superuser_synthetic_claim=await refusal(()=>plain`INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id,attestation_class,synthetic_marker_id)
    VALUES (${uuid()},1,now(),now(),'SwitchContext','api.switch_context',${SCHEMA},${uuid()},'REGISTERED','aud.evidence_receipt',${uuid()},'SYNTHETIC',${uuid()})`);
  r.capability_rows=(await plain`SELECT count(*)::int n FROM pol.capability`)[0].n;
  r.method_request=await refusal(()=>wPlain`SELECT * FROM api.request_method_definition(${S('req')},${uuid()}::uuid,${uuid()}::uuid,'SwitchContext','SwitchContext/1',${SCHEMA},${uuid()}::uuid,${'d'.repeat(64)},${uuid()}::uuid,${new Date(Date.now()+DAY)}::timestamptz,'pm-1')`);
  r.superuser_method_definition=await refusal(()=>plain`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${uuid()},${uuid()},'method_version_ref','SwitchContext/1',${uuid()},'v1',${uuid()},${'d'.repeat(64)},${uuid()},now(),NULL)`);
});

// ================= armed: one synthetic world =================
await seedPlan(admin,P,PLAN);
const A=await world(admin,P,PLAN,'cm',['req','sign','rev1','rev2','owner','publisher','adopter','op']);
const B=await world(admin,P,PLAN,'cm2',['op2']);
const root=await syntheticRoot(admin);
const pg={};
for(const [k,cap] of [['reg','RegisterCapability'],['reg2','RegisterCapability'],['crev','ReviewCapabilityRegistration'],['crev2','ReviewCapabilityRegistration'],
                      ['crev3','ReviewCapabilityRegistration'],['reg2','ReviewCapabilityRegistration']])pg[k+':'+cap]=await platformGrant(admin,root,{principal:P[k],capability:cap});
await A.grant('op','RecordEvidence');await B.grant('op2','RecordEvidence');
const mreq=(o,who='req',db=w,X=null)=>db`SELECT * FROM api.request_method_definition(${S(who)},${(X??A).T}::uuid,${(X??A).R}::uuid,${o.action},${o.version},${o.schema??SCHEMA},
  ${o.artifact}::uuid,${o.hash},${o.intent}::uuid,${o.until??new Date(Date.now()+DAY)}::timestamptz,${o.key})`.then(x=>x[0]);
const mreg=(o,who='req',db=w)=>db`SELECT * FROM api.register_method_definition(${S(who)},${A.T}::uuid,${A.R}::uuid,${o.approval}::uuid,${o.from??new Date(Date.now()+1000)}::timestamptz,
  ${o.to??null}::timestamptz,${o.key})`.then(x=>x[0]);
const castReview=(who,id)=>w`SELECT * FROM api.cast_review(${S(who)},${A.T}::uuid,${id}::uuid,'APPROVE','synthetic method review')`.then(x=>x[0]);
const relOld=await registerRelease(admin,A.T,'cm-r1',1800_000),relNew=await registerRelease(admin,A.T,'cm-r2',1200_000),relB=await registerRelease(admin,B.T,'cm-b1',1200_000);
const verdict=async(X,who,rel,tag,result='PASS')=>{const a=await seedEvidence(X.T,X.R,X.vf,{key:'cap-proof-'+tag,body:JSON.stringify({capability_proof:tag})});
  return (await w`SELECT * FROM api.record_evidence(${S(who)},${X.T}::uuid,${X.R}::uuid,'aud.release_identity',${rel}::uuid,'SYNTH-STAGING',${a.hash},
    ${'cm.release.'+tag},${result},${a.artifact}::uuid,${'cm-ev-'+tag})`)[0].evidence_receipt_id;};
const passNew=await verdict(A,'op',relNew,'new'),passOld=await verdict(A,'op',relOld,'old'),failNew=await verdict(A,'op',relNew,'fail','FAIL');
const passB=await verdict(B,'op2',relB,'b');
const notRun=(await seedEvidence(A.T,A.R,A.vf,{key:'cap-not-run',body:'{"proof":"not-run"}'})).receipt;
const base={action:'SwitchContext',handler:'api.switch_context',schema:SCHEMA,deps:[],proof:passNew,proofTenant:A.T,review:null,key:'rc-1'};
const cap={};

await section('boundary',async r=>{
  r.check_def=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='pol.capability'::regclass AND conname='capability_platform_attestation_dependency'`)[0]?.d??null;
  r.rows_before=(await admin`SELECT count(*)::int n FROM pol.capability`)[0].n;
  const opRow=tx=>tx`INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id)
    VALUES (${uuid()},1,now(),now(),'SwitchContext','api.switch_context',${SCHEMA},${passNew},'ACTIVE','aud.evidence_receipt',${A.T})`;
  r.superuser_operational_insert=await refusal(()=>opRow(admin));
  r.replica_operational_insert=await rolledBack(admin,async tx=>{await tx`SET LOCAL session_replication_role = replica`;return refusal(()=>opRow(tx));});
  // a row that claims SYNTHETIC with every registration column filled in, but not written by the native writer
  const claim=async(tx,{marker,envDigest})=>{const g=pg['reg:RegisterCapability'],rv=uuid();
    return tx`INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id,
        attestation_class,synthetic_marker_id,environment_digest,release_identity_id,release_environment,registered_by,platform_grant_id,review_id,idempotency_key,payload_hash)
      VALUES (${uuid()},1,now(),now(),'SwitchContext','api.switch_context',${SCHEMA},${passNew},'REGISTERED','aud.evidence_receipt',${A.T},
        'SYNTHETIC',${marker},${envDigest},${relNew},'SYNTH-STAGING',${P.reg},${g},${rv},'forged-1',${'e'.repeat(64)})`;};
  const mk=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m;
  r.superuser_synthetic_claim=await rolledBack(admin,tx=>refusal(()=>claim(tx,{marker:mk,envDigest:'e'.repeat(64)})));
  r.definer_wrong_environment=await rolledBack(admin,async tx=>{await tx`SET LOCAL ROLE c10_definer`;return refusal(()=>claim(tx,{marker:mk,envDigest:'e'.repeat(64)}));});
  r.definer_other_marker=await rolledBack(admin,async tx=>{await tx`SET LOCAL ROLE c10_definer`;return refusal(()=>claim(tx,{marker:uuid(),envDigest:'e'.repeat(64)}));});
  r.app_role_insert=await refusal(()=>w`INSERT INTO pol.capability (id) VALUES (${uuid()})`);
  // census of iam.grantable_action after every migration: 34 through 053, +2 at 054 (EnrollDevice, RevokeDevice), +3 at 055 (DefineAttribute, ResolveEffectiveConfiguration, EnableTracking); a later slice re-pins it
  // 108 (K-3 B04-H135-SETUP-ACTIONS, #104): +4 rows with handler_migration '050' (ProvisionLegalEntity, ProvisionBusiness, ConfigureLocation,
  // TransitionBusinessLifecycle), the 050 setup actions 050 never registered: 43
  r.grantable_rows=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE handler_migration<'058'`)[0].n;
});

await section('register',async r=>{
  const before=await counts();
  r.invalid_key=await refusal(()=>reg({...base,review:uuid(),key:'bad key!'}));
  const d1=uuid();
  r.duplicate_dependency=await refusal(()=>reg({...base,deps:[d1,d1],review:uuid()}));
  r.dynamic_handler=await refusal(()=>reg({...base,handler:'api.switch_context; DROP TABLE x',review:uuid()}));
  r.no_review=await refusal(()=>reg({...base}));
  r.no_platform_grant=await refusal(()=>reg({...base,review:uuid()},'outsider'));
  r.reviewer_grant_only=await refusal(()=>reg({...base,review:uuid()},'crev'));
  r.unknown_action=await refusal(()=>reg({...base,action:'NoSuchAction',review:uuid()}));
  r.held_in_registry=await refusal(()=>reg({...base,action:'SuspendTenant',handler:'api.suspend_tenant',review:uuid()}));
  r.held_four={};for(const k of HELD4)r.held_four[k]=await refusal(()=>reg({...base,action:k,review:uuid()}));
  r.provider_paid={};for(const k of PAID)r.provider_paid[k]=await refusal(()=>reg({...base,action:k,review:uuid()}));
  r.no_selected_schema=await refusal(()=>reg({...base,action:'AddMember',handler:'api.add_member',review:uuid()}));
  r.wrong_handler=await refusal(()=>reg({...base,handler:'api.grant_authority',review:uuid()}));
  r.wrong_schema=await refusal(()=>reg({...base,schema:'0.5-other',review:uuid()}));
  r.proof_other_tenant=await refusal(()=>reg({...base,proof:passB,review:uuid()}));
  r.proof_unknown=await refusal(()=>reg({...base,proof:uuid(),review:uuid()}));
  r.proof_not_run=await refusal(()=>reg({...base,proof:notRun,review:uuid()}));
  r.proof_fail=await refusal(()=>reg({...base,proof:failNew,review:uuid()}));
  r.proof_old_release=await refusal(()=>reg({...base,proof:passOld,review:uuid()}));
  r.dependency_unknown=await refusal(()=>reg({...base,deps:[uuid()],review:uuid()}));
  // the independent synthetic review of exactly this request
  const other=await approved({...base,action:'CreateSite',handler:'api.create_site'});
  r.review_of_other_request=await refusal(()=>reg({...base,review:other.review}));
  r.review_reject=await refusal(async()=>reg({...base,review:await review(await dg(base),'crev',{decision:'REJECT'})}));
  r.self_review=await refusal(async()=>reg({...base,review:await review(await dg(base),'reg2')},'reg2'));
  r.reviewer_without_grant=await refusal(async()=>review(await dg(base),'outsider'));
  r.review_over_24h=await refusal(async()=>review(await dg(base),'crev',{until:new Date(Date.now()+25*3600_000)}));
  r.review_invalid_decision=await refusal(async()=>review(await dg(base),'crev',{decision:'MAYBE'}));
  { const u=rvUntil(),d0=await dg(base),r1=await reviewRow(d0,'crev',{until:u,key:'rv-replay'}),r2=await reviewRow(d0,'crev',{until:u,key:'rv-replay'});
    r.review_replay={same_id:r1.review_id===r2.review_id,first:r1.replayed,second:r2.replayed};
    r.review_key_reused_other_payload=await refusal(()=>reviewRow(d0,'crev',{decision:'REJECT',until:u,key:'rv-replay'}));
    r.review_key_reused_other_actor=await refusal(()=>reviewRow(d0,'crev2',{until:u,key:'rv-replay'})); }
  const short=await review(await dg(base),'crev',{until:new Date(Date.now()+1500)});
  await sleep(2000);
  r.expired_review=await refusal(()=>reg({...base,review:short}));
  const byCrev3=await review(await dg(base),'crev3');
  await admin`UPDATE sas.platform_authority_grant SET state='REVOKED' WHERE id=${pg['crev3:ReviewCapabilityRegistration']}`;
  r.revoked_reviewer=await refusal(()=>reg({...base,review:byCrev3}));
  // positive
  const ok=await approved(base);
  const x=(await reg(ok))[0];cap.SwitchContext=x.capability_id;
  r.positive={state:x.state,replayed:x.replayed};
  const row=(await admin`SELECT c.*,c.synthetic_marker_id=foundation.live_synthetic_marker() AS marker_live,c.release_identity_id=aud.activation_release(c.proof_tenant_id) AS release_is_current,
      c.environment_digest=pol.capability_environment_digest(c.synthetic_marker_id,c.release_environment) AS env_ok FROM pol.capability c WHERE c.id=${x.capability_id}`)[0];
  r.row={action_key:row.action_key,handler_key:row.handler_key,schema_version:row.schema_version,state:row.state,attestation_class:row.attestation_class,
    marker_live:row.marker_live,release_is_current:row.release_is_current,release_environment:row.release_environment,proof_tenant:row.proof_tenant_id===A.T,environment_digest_matches:row.env_ok};
  const y=(await reg(ok))[0];
  r.replay={same_id:y.capability_id===x.capability_id,replayed:y.replayed};
  r.key_reused_other_payload=await refusal(()=>reg({...ok,action:'CreateSite',handler:'api.create_site'}));
  r.other_actor_same_key=await refusal(()=>reg(ok,'reg2'));
  r.already_registered=await refusal(async()=>reg({...(await approved({...base,key:'rc-2'}))}));
  r.row_update=await refusal(()=>admin`UPDATE pol.capability SET handler_key='api.create_site' WHERE id=${x.capability_id}`);
  r.row_delete=await refusal(()=>admin`DELETE FROM pol.capability WHERE id=${x.capability_id}`);
  const after=await counts();
  r.no_tenant_effect=Object.fromEntries(Object.keys(before).map(k=>[k,after[k]-before[k]]));
});

await section('dag',async r=>{
  const o=await approved({...base,action:'CreateSite',handler:'api.create_site',deps:[cap.SwitchContext],key:'rc-dag-1'});
  const x=(await reg(o))[0];cap.CreateSite=x.capability_id;r.with_dependency=x.state;
  r.dependency_edges=(await admin`SELECT string_agg(a.action_key||'->'||b.action_key,',' ORDER BY a.action_key) s FROM pol.capability_dependency d
    JOIN pol.capability a ON a.id=d.capability_id JOIN pol.capability b ON b.id=d.dependency_id`)[0].s;
  r.dependency_on_unregistered_id=await refusal(async()=>reg(await approved({...base,action:'PauseSite',handler:'api.pause_site',deps:[cap.CreateSite,uuid()],key:'rc-dag-2'})));
  r.dependency_row_update=await refusal(()=>admin`UPDATE pol.capability_dependency SET dependency_id=${cap.CreateSite}`);
  r.dependency_app_insert=await refusal(()=>w`INSERT INTO pol.capability_dependency (capability_id,dependency_id) VALUES (${cap.SwitchContext},${cap.CreateSite})`);
  r.dependency_superuser_insert=await refusal(()=>admin`INSERT INTO pol.capability_dependency (capability_id,dependency_id) VALUES (${cap.SwitchContext},${cap.CreateSite})`);
  // a cycle can only be forged with triggers off: it is drift for every member, and nothing commits
  r.forged_cycle=await rolledBack(admin,async tx=>{await tx`SET LOCAL session_replication_role = replica`;
    await tx`INSERT INTO pol.capability_dependency (capability_id,dependency_id) VALUES (${cap.SwitchContext},${cap.CreateSite})`;
    return states(A.T,['SwitchContext','CreateSite'],tx);});
});

await section('reconcile',async r=>{
  for(const k of ['SwitchContext','CreateSite','PauseSite'])await A.grant('op',k);
  r.states=await states(A.T,['SwitchContext','CreateSite','GrantAuthority','SuspendTenant','NoSuchAction','AddMember']);
  r.facts={SwitchContext:await fact(admin,'op',A,'SwitchContext'),CreateSite:await fact(admin,'op',A,'CreateSite')};
  const sc=(await admin`SELECT * FROM pol.capability WHERE id=${cap.SwitchContext}`)[0];
  const forge=(tx,{handler,marker=sc.synthetic_marker_id})=>tx`INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id,
      attestation_class,synthetic_marker_id,environment_digest,release_identity_id,release_environment,registered_by,platform_grant_id,review_id,idempotency_key,payload_hash)
    VALUES (${uuid()},1,now(),now(),'PauseSite',${handler},${SCHEMA},${sc.proof_ref},'REGISTERED','aud.evidence_receipt',${sc.proof_tenant_id},
      'SYNTHETIC',${marker},${sc.environment_digest},${sc.release_identity_id},${sc.release_environment},${sc.registered_by},${sc.platform_grant_id},${uuid()},${'forged-'+uuid().slice(0,8)},${'e'.repeat(64)})`;
  r.forged_handler=await rolledBack(admin,async tx=>{await tx`SET LOCAL session_replication_role = replica`;await forge(tx,{handler:'api.create_site'});
    return {state:(await tx`SELECT iam.action_registration_state(${A.T}::uuid,'PauseSite') s`)[0].s,fact:await fact(tx,'op',A,'PauseSite')};});
  r.forged_operational_marker_row=await rolledBack(admin,async tx=>{await tx`SET LOCAL session_replication_role = replica`;await forge(tx,{handler:'api.pause_site',marker:uuid()});
    return (await tx`SELECT iam.action_registration_state(${A.T}::uuid,'PauseSite') s`)[0].s;});
  r.after_rollback=await states(A.T,['SwitchContext','PauseSite']);
  r.no_automatic_grant=(await admin`SELECT count(*)::int n FROM iam.authority_grant WHERE action_key IN ('RegisterCapability','ReviewCapabilityRegistration')`)[0].n;
});

await section('concurrency',async r=>{
  const o1=await approved({...base,action:'ResumeSite',handler:'api.resume_site',key:'rc-cc-1'});
  const o2=await approved({...base,action:'ResumeSite',handler:'api.resume_site',key:'rc-cc-2'},'crev2');
  const out=await Promise.all([reg(o1,'reg').then(x=>x[0].state,e=>`${e.code}:${e.message}`),reg(o2,'reg2').then(x=>x[0].state,e=>`${e.code}:${e.message}`)]);
  r.outcomes=out.sort();
  r.rows=(await admin`SELECT count(*)::int n FROM pol.capability WHERE action_key='ResumeSite'`)[0].n;
});

let MV=null;
await section('method_family',async r=>{
  // the ordinary policy review route of the tenant root (harness routePolicy, quorum 2): the route a RegisterRuleDefinition request takes
  const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
  const H=supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),seedEvidence,tok,P,A});
  const route=await H.routePolicy({quorum:2});r.route_quorum=route.quorum;
  await A.grant('op','RegisterRuleDefinition');
  const v1='SwitchContext/1',ev1=await seedMethodEvidence(A.T,A.R,A.vf,{version:v1,body:methodDoc('SwitchContext',v1,'api.switch_context')});
  const o1={action:'SwitchContext',version:v1,artifact:ev1.artifact,hash:ev1.hash,intent:ev1.intent,key:'mr-1',until:new Date(Date.now()+DAY)};
  r.request_invalid_version=await refusal(()=>mreq({...o1,version:'SwitchContext/x'}));
  r.request_version_of_other_action=await refusal(()=>mreq({...o1,version:'CreateSite/1'}));
  r.request_no_authority=await refusal(()=>mreq(o1,'outsider'));
  r.request_unregistered_action=await refusal(()=>mreq({...o1,action:'GrantAuthority',version:'GrantAuthority/1'}));
  r.request_wrong_schema=await refusal(()=>mreq({...o1,schema:'0.5-other'}));
  r.request_unknown_intent=await refusal(()=>mreq({...o1,intent:uuid()}));
  r.request_unknown_artifact=await refusal(()=>mreq({...o1,artifact:uuid()}));
  r.request_hash_mismatch=await refusal(()=>mreq({...o1,hash:'e'.repeat(64)}));
  const evOther=await seedMethodEvidence(A.T,A.R,A.vf,{version:'SwitchContext/9',body:methodDoc('SwitchContext','SwitchContext/9','api.switch_context')});
  r.request_intent_of_other_version=await refusal(()=>mreq({...o1,intent:evOther.intent}));
  const evBad=await seedMethodEvidence(A.T,A.R,A.vf,{version:'SwitchContext/3',body:methodDoc('SwitchContext','SwitchContext/3','api.grant_authority')});
  r.request_parameters_invalid=await refusal(()=>mreq({action:'SwitchContext',version:'SwitchContext/3',artifact:evBad.artifact,hash:evBad.hash,intent:evBad.intent,key:'mr-bad'}));
  const evExp=await seedMethodEvidence(A.T,A.R,A.vf,{version:'SwitchContext/4',body:methodDoc('SwitchContext','SwitchContext/4','api.switch_context'),expiresMs:1500});
  await sleep(2000);
  r.request_intent_expired=await refusal(()=>mreq({action:'SwitchContext',version:'SwitchContext/4',artifact:evExp.artifact,hash:evExp.hash,intent:evExp.intent,key:'mr-exp'}));
  const q1=await mreq(o1);
  r.request={required_reviewers:q1.required_reviewers,replayed:q1.replayed,audit:Number(q1.audit_seq)>0};
  const q1b=await mreq(o1);r.request_replay={same:q1b.request_id===q1.request_id,replayed:q1b.replayed};
  r.request_key_reused_other_payload=await refusal(()=>mreq({...o1,version:'SwitchContext/9',artifact:evOther.artifact,hash:evOther.hash,intent:evOther.intent}));
  r.request_key_reused_other_actor=await refusal(()=>mreq(o1,'op'));
  const row=(await admin`SELECT r.state,r.action_key,r.payload FROM pol.action_request r WHERE r.id=${q1.request_id}`)[0];
  r.request_row={state:row.state,action_key:row.action_key,family:row.payload.family_key,keys:Object.keys(row.payload).sort()};
  r.superuser_request_bad_payload=await rolledBack(admin,tx=>refusal(()=>tx`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${A.R},'RegisterRuleDefinition',${'d'.repeat(64)},${tx.json({family_key:'method_version_ref',definition_hash:'d'.repeat(64)})},${P.req},NULL,'SUBMITTED')`));
  r.approval_family_request_unchanged=await rolledBack(admin,tx=>refusal(()=>tx`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${A.R},'RegisterRuleDefinition',${'d'.repeat(64)},${tx.json({family_key:'rate_rule_id',definition_hash:'d'.repeat(64)})},${P.req},NULL,'SUBMITTED')`));
  r.register_before_approval=await refusal(()=>mreg({approval:uuid(),key:'mg-0'}));
  r.requester_cannot_review=await refusal(()=>castReview('req',q1.request_id));
  await castReview('rev1',q1.request_id);const d2=await castReview('rev2',q1.request_id);
  r.request_state_after_review=(await admin`SELECT state FROM pol.action_request WHERE id=${q1.request_id}`)[0].state;
  r.register_not_requester=await refusal(()=>mreg({approval:d2.decision_id,key:'mg-1'},'op'));
  r.register_backdated=await refusal(()=>mreg({approval:d2.decision_id,from:new Date(Date.now()-DAY),key:'mg-1'}));
  r.register_window_invalid=await refusal(()=>mreg({approval:d2.decision_id,from:new Date(Date.now()+DAY),to:new Date(Date.now()+1000),key:'mg-1'}));
  const g1=await mreg({approval:d2.decision_id,key:'mg-1'});MV=g1.definition_id;
  r.register={state:g1.state,replayed:g1.replayed,audit:Number(g1.audit_seq)>0};
  const g1b=await mreg({approval:d2.decision_id,from:new Date(Date.now()+5000),key:'mg-1'}).catch(e=>`${e.code}:${e.message}`);
  r.register_key_reused_other_payload=g1b;
  r.register_approval_reused=await refusal(()=>mreg({approval:d2.decision_id,key:'mg-2'}));
  const dr=(await admin`SELECT d.*,d.definition_hash::text=${ev1.hash} AS hash_ok FROM pol.registered_definition d WHERE d.id=${MV}`)[0];
  r.definition_row={family_key:dr.family_key,version_key:dr.version_key,schema_version:dr.schema_version,hash_ok:dr.hash_ok,artifact:dr.definition_artifact_id===ev1.artifact,
    open_ended:dr.effective_to===null,approval:dr.approval_id===d2.decision_id};
  // a second version of the same action: reviewed, but its open window overlaps the registered one
  const v2='SwitchContext/2',ev2=await seedMethodEvidence(A.T,A.R,A.vf,{version:v2,body:methodDoc('SwitchContext',v2,'api.switch_context')});
  const q2=await mreq({action:'SwitchContext',version:v2,artifact:ev2.artifact,hash:ev2.hash,intent:ev2.intent,key:'mr-2'});
  await castReview('rev1',q2.request_id);const d3=await castReview('rev2',q2.request_id);
  r.register_overlap=await refusal(()=>mreg({approval:d3.decision_id,key:'mg-3'}));
  r.request_version_already_registered=await refusal(()=>mreq({...o1,key:'mr-3'}));
  r.superuser_method_definition=await refusal(()=>admin`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${uuid()},${A.T},'method_version_ref','SwitchContext/7',${A.R},${SCHEMA},${ev2.artifact},${ev2.hash},${d3.decision_id},now(),NULL)`);
  r.definer_method_definition_without_approval=await rolledBack(admin,async tx=>{await tx`SET LOCAL ROLE c10_definer`;return refusal(()=>tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${uuid()},${A.T},'method_version_ref','SwitchContext/7',${A.R},${SCHEMA},${ev2.artifact},${ev2.hash},${uuid()},now(),NULL)`);});
  r.other_family_definition_unchanged=await refusal(()=>admin`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${uuid()},${A.T},'rate_rule_id','vx',${A.R},'v1',${ev2.artifact},${ev2.hash},${uuid()},now(),NULL)`);
  r.definition_row_update=await refusal(()=>admin`UPDATE pol.registered_definition SET effective_to=now() WHERE id=${MV}`);
  r.no_grant_or_activation=(await admin`SELECT (SELECT count(*)::int FROM pol.capability WHERE state='ACTIVE') active,(SELECT count(*)::int FROM pro.capability_assignment) assignments`)[0];
});

await section('preview',async r=>{
  for(const a of ['ComposeProfile','PreviewActivation','ActivateProfile'])await A.grant('op',a);
  await B.grant('op2','PreviewActivation');
  const prof=async(key,req)=>{const id=uuid();await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${id},1,now(),now(),${key},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{profile_key:key,required_methods:req,conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;return id;};
  const empty=await prof('cm-empty',[]),sw=await prof('cm-switch',['SwitchContext']);
  const E=uuid(),since=new Date(A.vf.getTime());
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${A.T},1,now(),now(),'Synthetic legal name',NULL,'BDT','ACTIVE','legal-cm','BD',${since})`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${A.T},'ENTITY',${E},${since})`;
  const business=async(tag,profile)=>{const Bz=uuid();await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${A.T},1,now(),now(),${'Synthetic business '+tag},${profile},'ACTIVE',${'setup-'+tag})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${A.T},1,now(),now(),${Bz},${E},${since},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${uuid()},${A.T},'BUSINESS',${E},${Bz},${since},NULL)`;});return Bz;};
  const B1=await business('cm1',empty),B2=await business('cm2',sw);
  const compose=(Bz,profile,packs,key)=>w`SELECT * FROM api.compose_profile(${S('op')},${A.T}::uuid,${A.R}::uuid,${Bz}::uuid,${profile}::uuid,${packs}::uuid[],${[]}::uuid[],${key})`.then(x=>x[0]);
  const preview=(plan,who='op',X=A)=>w`SELECT * FROM api.preview_activation(${S(who)},${X.T}::uuid,${X.R}::uuid,${plan}::uuid)`.then(x=>x[0]);
  const shape=d=>d&&({against_active_plan:d.against_active_plan_id!==null,capabilities:d.capabilities,methods:d.methods,
    packs:{added:d.packs.added.map(p=>p.pack_key+'/'+p.revision),removed:d.packs.removed.map(p=>p.pack_key+'/'+p.revision),kept:d.packs.kept.map(p=>p.pack_key+'/'+p.revision)},
    obligations:d.obligations,screens:d.screens,roles:d.roles});
  const c2=await compose(B2,sw,[],'cm-c-sw');
  r.registration_alone_does_not_activate={result:c2.result,reasons:c2.reasons};
  if(MV){const [{f}]=await admin`SELECT effective_from f FROM pol.registered_definition WHERE id=${MV}`;await sleep(Math.max(0,f.getTime()-Date.now()+300));}   // the version applies from its start
  const c2m=MV&&await w`SELECT * FROM api.compose_profile(${S('op')},${A.T}::uuid,${A.R}::uuid,${B2}::uuid,${sw}::uuid,${[]}::uuid[],${[MV]}::uuid[],'cm-c-sw-m')`.then(x=>x[0]);
  r.method_resolved_capability_still_held=c2m?{result:c2m.result,reasons:c2m.reasons}:null;
  const c1=await compose(B1,empty,[],'cm-c-1');
  const p1=await preview(c1.activation_plan_id);
  r.p1_diff=shape(p1.diff);
  r.p1_activate=await w`SELECT * FROM api.activate_profile(${S('op')},${A.T}::uuid,${A.R}::uuid,${c1.activation_plan_id}::uuid,${p1.preview_hash},${[passNew]}::uuid[],${live()}::timestamptz,NULL,NULL,NULL)`
    .then(x=>x[0].state,e=>`${e.code}:${e.message}`);
  // a published pack (catalog: deployment-owned, B-3; inserted by the database owner with every trigger on) with no action keys
  const pack=uuid();
  await admin`INSERT INTO pro.pack_version (id,tenant_id,version,created_at,updated_at,pack_key,revision,definition,proof_ref,state,proof_ref_kind)
    VALUES (${pack},${A.T},1,now(),now(),'cm-pack',1,${admin.json({family:'PACK',schema_version:'pack.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{pack_key:'cm-pack',action_keys:[],required_pack_ids:[],exclusive_pack_ids:[],proof_id:passNew}})},${passNew},'PUBLISHED','aud.evidence_receipt')`;
  await admin`INSERT INTO pro.compatibility_rule (id,tenant_id,version,created_at,updated_at,profile_version_id,pack_version_id,rule_kind,definition,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${empty},${pack},'COMPATIBLE',${admin.json({family:'COMPATIBILITY_RULE',schema_version:'rule.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},'ACTIVE')`;
  const c3=await compose(B1,empty,[pack],'cm-c-2');r.p2_compose=c3.result;
  const snap=async()=>(await admin`SELECT (SELECT count(*)::int FROM pro.activation_plan) plans,(SELECT string_agg(id||':'||state||':'||version,',' ORDER BY id) FROM pro.activation_plan) plan_states,
    (SELECT count(*)::int FROM pro.activation_method_member) method_members,(SELECT count(*)::int FROM pro.activation_pack_member) pack_members,
    (SELECT count(*)::int FROM pro.capability_assignment) assignments,(SELECT count(*)::int FROM sas.entitlement) entitlements,(SELECT count(*)::int FROM iam.authority_grant) grants,
    (SELECT count(*)::int FROM pol.capability) capabilities,(SELECT count(*)::int FROM pol.registered_definition) definitions`)[0];
  const s0=await snap();
  const p2=await preview(c3.activation_plan_id);
  const s1=await snap();
  r.p2_diff=shape(p2.diff);
  r.p2_hash_stable=(await preview(c3.activation_plan_id)).preview_hash===p2.preview_hash;
  const ps=x=>new Set(x.plan_states.split(','));const a0=ps(s0),a1=ps(s1);
  r.no_effect=Object.fromEntries(Object.keys(s0).map(k=>k==='plan_states'?['plan_states_changed',[...a1].filter(v=>!a0.has(v)).length]:[k,s1[k]-s0[k]]));
  // the before/after diff of capabilities and methods, through the replaced pro.preview_basis with a crafted manifest (no native ACTIVE
  // capability can exist while B-2 stands, so no native manifest carries a method member)
  const fakeCap=uuid(),fakeMv=uuid();
  const man={packs:[],methods:[{action_key:'SwitchContext',method_class:'REQUIRED',capability_id:fakeCap,method_version_ref:fakeMv,pack_version_id:null,decision:'ELIGIBLE'}]};
  const b=(await admin`SELECT pro.preview_basis(${A.T}::uuid,${B1}::uuid,${A.R}::uuid,${admin.json(man)}::jsonb,now()) b`)[0].b;
  r.crafted_manifest_diff={capabilities:b.diff.capabilities,methods:{added:b.diff.methods.added.map(m=>m.action_key+':'+m.method_class+':'+m.decision),removed:b.diff.methods.removed,changed:b.diff.methods.changed}};
  r.redacted={capability_id:JSON.stringify(b.diff).includes(fakeCap),entitlement:JSON.stringify(b.diff).includes('entitlement')};
  r.cross_tenant_plan=await refusal(()=>preview(c3.activation_plan_id,'op2',B));
  r.non_member=await refusal(()=>preview(c3.activation_plan_id,'op2',A));
});

await section('stale_release',async r=>{
  await registerRelease(admin,A.T,'cm-r3',600_000);
  r.register_with_old_pass=await refusal(async()=>reg(await approved({...base,action:'GrantSupport',handler:'api.grant_support',key:'rc-st-1'})));
  r.existing_state=await state('SwitchContext',A.T);
});

await section('marker_death',async r=>{
  const o=await approved({...base,action:'PauseSite',handler:'api.pause_site',key:'rc-md-1'});
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{
    r.live_marker=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null?'dead':'live';
    r.states=await states(A.T,['SwitchContext','CreateSite','GrantAuthority']);
    r.fact=await fact(admin,'op',A,'SwitchContext');
    r.register=await refusal(()=>reg(o));
    r.review=await refusal(async()=>review('a'.repeat(64)));
    r.method_request=await refusal(()=>mreq({action:'SwitchContext',version:'SwitchContext/5',artifact:uuid(),hash:'d'.repeat(64),intent:uuid(),key:'mr-md'}));
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  r.live_again=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m!==null;
  r.states_again=await states(A.T,['SwitchContext','CreateSite']);
});

const FNS=['register_capability','review_capability_registration','_capability_request_digest','preview_activation','request_method_definition','register_method_definition'];
results.security_definer_outside_api=await census(admin);
results.api_functions_owned_by_definer=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api' AND p.proname = ANY(${FNS})
  AND pg_get_userbyid(p.proowner)='c10_definer'`)[0].n;
results.app_writer_executable=(await admin`SELECT string_agg(p.proname,',' ORDER BY p.proname) s FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api'
  AND p.proname = ANY(${FNS}) AND has_function_privilege('c10_app_writer',p.oid,'EXECUTE')`)[0].s;
results.forced_rls=(await admin`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='pol' AND c.relname IN
  ('capability_registration_review','capability_dependency','capability_handler_schema','method_definition_command') AND c.relrowsecurity AND c.relforcerowsecurity`)[0].n;

{ // on a mismatch, name every differing leaf first
  const diff=(x,y,path,out)=>{
    if(x!==null&&y!==null&&typeof x==='object'&&typeof y==='object'&&Array.isArray(x)===Array.isArray(y)){
      for(const k of new Set([...Object.keys(x),...Object.keys(y)]))diff(x[k],y[k],path+'.'+k,out);
    }else if(!util.isDeepStrictEqual(x,y))out.push(path+': got '+JSON.stringify(x)+' expected '+JSON.stringify(y));
    return out;};
  const d=diff(JSON.parse(JSON.stringify(results)),EXPECTED,'results',[]);
  if(d.length)console.error('capability method mismatch ('+d.length+'):\n'+d.join('\n'));
}
assert.deepEqual(JSON.parse(JSON.stringify(results)),EXPECTED);
console.log(JSON.stringify(results));
} finally {
  await w.end();await wPlain.end();
  await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await plain.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});
  await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});
  await admin.end();await plain.end();
}
