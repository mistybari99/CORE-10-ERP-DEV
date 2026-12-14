// M043 pack catalog, profile activation and capability-assignment transitions (migration 043; Owner decisions B-5, B-16, D-06, D-09 of
// 2026-12-06) on real PostgreSQL through an ACTUAL restricted LOGIN role and the real api.* functions. Two throwaway databases:
//   faithful  every migration as shipped. B-2 (pol.capability CHECK false) still stands, so no method member and no capability assignment
//             can exist: ComposeProfile rejects a method profile, the D-06 setting writer and the C-293 refusals work without any assignment,
//             and the hold is proven still in place. B-15 since 049: a native PASS exists only as evidence about a registered release, and
//             ActivateProfile opens (here an empty profile, no assignment) only with a PASS of the activation release (the tenant's newest
//             registered release); another release's PASS of the same tenant, alone or mixed, and a FAIL are HELD (Owner 2026-12-07).
//   lifted    hold_lifted_preview (acceptance:false): the SAME migrations, then ONLY the two B-2/B-15 CHECKs dropped and the rows no writer can
//             produce today (release PASS receipts, capability rows, method-version definitions, OWNED_FULL entitlements) seeded with triggers
//             off. Releases are registered by the database owner (deployment-owned, N-1 of 049). Another release's PASS opens neither the
//             activation nor, as a pack proof, the pack.
//             Everything else (packs/rules inserted by the superuser with triggers ON, every api.* call, approvals, settings) is the real path.
//             It exercises: activation; D-06 not configured / REFUSE / SUPERSEDE and every switch between them (incl. the effect on the open
//             assignments and on a pending preview); C-293 PAUSE / RESUME / WITHDRAW with independent single-use approvals; RetirePack (with its
//             RETIRE_PACK audit batch); D-09; the per-assignment locks of a SUPERSEDE batch (two sessions); the exact-prefix method match.
//             M056 (MC04 Q-E2, Part A): api._consume_effect_approval is HELD 55000 on entry, so the approved SUPERSEDE (after its lock-order
//             proof) and every approved C-293 transition are HELD with nothing written; C-293 then runs on the first plan's assignments, its
//             later version-bound calls stop at stale_expected_version, and the superuser immutability probes use RetirePack's recorded
//             WITHDRAW event (each disclosed where it changed; the hold_lifted_preview pins re-observed on 001-056).
// SYNTHETIC principals, tenants and evidence. Usage:
//   node tests/b02-profile-activation-postgres.mjs local <unix-socket-dir> <faithful-database> <lifted-database>
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createApprovalSettingsService,settingsArtifactBytes} from '../src/approval-settings.ts';
import {SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {seedPlan,world,decideFor,seedGenesisRoute,DAY} from './lib-settings-flow.mjs';

const [mode,socketDir,faithfulDb,liftedDb]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!faithfulDb||!liftedDb)throw new Error('usage: local <socket-dir> <faithful-database> <lifted-database>');
const ACTION='TransitionCapabilityAssignment';
const OPS=['ComposeProfile','PreviewActivation','ActivateProfile','RetirePack',ACTION,'ConfigureBusinessReactivation'];
const NAMES=['maker','req','sign','rev1','rev2','owner','publisher','adopter','op','op2','outsider'];
const run=uuid().slice(0,8),W='c10_pa_w_'+run;
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k,S=k=>'synthetic-'+k;
const refusal=async f=>{try{await f();return 'ALLOWED';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const live=()=>new Date(Date.now()-50);                    // the database clock within the 5 s live tolerance (same host)
const until=()=>new Date(Date.now()+DAY);
const census=async db=>(await db`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE p.prosecdef AND s.nspname<>'api'`)[0].n;
const results={};
const sha=v=>createHash('sha256').update(v).digest('hex');
// N-1 (049): aud.release_identity is deployment-owned (no writer, HELD H-a); the database owner registers it, ageMs before now.
const registerRelease=async(admin,T,k,ageMs,env='SYNTH-STAGING')=>{const id=uuid(),at=new Date(Date.now()-ageMs);
  await admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
    VALUES (${id},${T},1,${at},${at},${k},${sha('repo-'+k)},${sha('commit-'+k).slice(0,40)},${sha('build-'+k)},${env})`;return id;};
// The pinned receipt (observed on c43pg, PostgreSQL image sha256:1eff563f..., then fixed here): every branch and refusal, exact SQLSTATE and text.
// hold_lifted_preview re-pinned for M056 from a run on 001-056 (same image): only its d06 SUPERSEDE and c293 values changed.
const EXPECTED={
  "faithful":{"compose_invalid": "23514:compose_request_invalid", "compose_no_grant": "42501:authority held", "compose_unknown_business": "23503:compose_subject_not_found", "compose_alpha": {"result": "REJECTED", "reasons": ["capability_not_registered:cap.alpha", "method_version_unresolved:cap.alpha"], "replayed": false}, "compose_duplicate_pack": "23514:compose_duplicate_pack_version", "compose_replay": true, "compose_key_reused_other_payload": "23505:idempotency_key_reused_with_different_payload", "compose_key_reused_other_actor": "23505:idempotency_key_reused_by_another_actor", "preview_rejected_plan": "23514:activation_plan_not_previewable", "preview_unknown_plan": "23503:activation_plan_not_found", "compose_empty": {"result": "COMPATIBLE", "reasons": []}, "preview_empty": {"eligibility": [], "open_obligations": [], "reactivation_mode": null}, "activate_invalid": "23514:activation_request_invalid", "activate_wrong_preview": "40001:preview_mismatch", "activate_not_live": "23514:effective_time_not_live", "activate_without_pass_proof": "55000:HELD: activation proof is not a PASS evidence receipt", "activate_no_grant": "42501:authority held", "activate_other_release_pass": "55000:HELD: activation proof is not a PASS of the activation release", "activate_mixed_release_pass": "55000:HELD: activation proof is not a PASS of the activation release", "activate_fail_verdict": "55000:HELD: activation proof is not a PASS evidence receipt", "activate_exact_release_pass": {"state": "ACTIVE", "assignments": 0, "replayed": false}, "activation_release_bound": true, "mode_initially": null, "mode_invalid": "23514:reactivation_setting_invalid", "mode_no_grant": "42501:authority held", "mode_unknown_business": "23503:business_not_found", "mode_stale": "40001:stale_expected_version", "mode_set": {"seq": "1", "mode": "REFUSE", "replayed": false}, "mode_replay": true, "mode_key_reused_other_payload": "23505:idempotency_key_reused_with_different_payload", "mode_key_reused_other_actor": "23505:idempotency_key_reused_by_another_actor", "mode_unchanged": "23514:reactivation_mode_unchanged", "mode_switch": "SUPERSEDE", "mode_history": "1=REFUSE,2=SUPERSEDE", "mode_row_update": "23514:business_reactivation_setting identity is immutable", "mode_row_delete": "23514:business_reactivation_setting identity is immutable", "mode_out_of_order_insert": "23514:reactivation settings are contiguous", "mode_app_role_insert": "42501:permission denied for schema pro", "transition_activate": "23514:activate_is_recorded_by_activate_profile_only", "transition_invalid": "23514:capability_transition_invalid", "transition_without_review": "23514:capability_transition_invalid", "transition_no_grant": "42501:authority held", "transition_unknown_assignment": "23503:assignment_not_found", "retire_unknown_assignment": "23503:assignment_not_found", "retire_no_grant": "42501:authority held", "retire_invalid": "23514:retire_request_invalid", "retire_nothing_written": {"retire_transitions": 0, "assignment_events": 0, "transition_occurrences": 0}, "holds": {"capability_check": 1, "receipt_result_check": "CHECK (((result = ANY (ARRAY['OPEN'::text, 'NOT_RUN'::text])) OR ((result = ANY (ARRAY['PASS'::text, 'FAIL'::text])) AND (authority_decision_id IS NOT NULL) AND (release_identity_id IS NOT NULL))))", "capability_rows": 0, "pass_receipts": 2}, "superuser_capability_insert": "23514:new row for relation \"capability\" violates check constraint \"capability_platform_attestation_dependency\"", "superuser_pass_receipt": "23514:evidence_receipt identity is immutable", "superuser_assignment_insert": "23503:insert or update on table \"capability_assignment\" violates foreign key constraint \"capability_assignment_capability_id_fkey\"", "plans": "f-1=REJECTED,f-2=ACTIVE", "assignments": 0, "security_definer_outside_api": 3},
  "hold_lifted_preview":{"acceptance": false, "lifted_holds": ["B-2 pol.capability CHECK(false)", "B-15 aud.evidence_receipt result CHECK"], "holds_after_lift": {"capability_check": 0, "receipt_result_check": null, "capability_rows": 4, "pass_receipts": 3}, "compose": {"result": "COMPATIBLE", "members": "cap.alpha:REQUIRED:ELIGIBLE,cap.beta:PACK:ELIGIBLE"}, "preview": {"eligibility": [{"eligible": true, "action_key": "cap.alpha"}, {"eligible": true, "action_key": "cap.beta"}], "open_obligations": 0, "reactivation": {"mode": null, "active_plan_id": null}}, "activate_not_pass_proof": "55000:HELD: activation proof is not a PASS evidence receipt", "activate_other_release_pass": "55000:HELD: activation proof is not a PASS of the activation release", "activate_mixed_release_pass": "55000:HELD: activation proof is not a PASS of the activation release", "pack_proof_other_release": {"compose": "COMPATIBLE", "activate": "55000:HELD: pack proof is not a PASS of the activation release"}, "activate": {"state": "ACTIVE", "assignments": 2, "superseded": false, "withdrawn": 0, "replayed": false}, "activate_replay": {"state": "ACTIVE", "assignments": 2, "superseded": false, "withdrawn": 0, "replayed": true}, "activate_again": "23514:activation_requires_PREVIEWED_plan", "d06": {"not_configured": "23514:business_reactivation_not_configured", "preview_after_mode_switch": "40001:preview_stale: eligibility, obligations or reactivation setting changed", "refuse": "23514:business_has_an_active_plan", "open_obligations_before": 2, "supersede_without_review": "23514:supersede_requires_review_policy_and_disposition", "supersede_unknown_disposition": "23503:evidence_reference_not_in_tenant", "supersede_wrong_policy": "55000:HELD: effect_basis_not_native", "supersede_review_of_other_digest": "55000:HELD: effect_basis_not_native", "supersede_self_approved": "55000:HELD: effect_basis_not_native", "supersede_waits_for_every_assignment_lock": true, "supersede": "55000:HELD: effect_basis_not_native", "after_supersede": {"plans": "l-1=ACTIVE,l-2=PREVIEWED", "old_assignments": ["ACTIVE", "ACTIVE"], "withdraw_events": null, "transition_batch": null, "repeat_supersede_same_plan": "55000:HELD: effect_basis_not_native", "approval_reused_directly": "55000:HELD: effect_basis_not_native", "open_assignments": 2, "history_rows": 2}, "switch_back_to_refuse": "23514:business_has_an_active_plan", "switch_back_keeps_active_plan": "ACTIVE", "mode_history": "1=REFUSE,2=SUPERSEDE,3=REFUSE"}, "c293": {"unapproved": "55000:HELD: effect_basis_not_native", "policy_mismatch": "55000:HELD: effect_basis_not_native", "unknown_disposition": "23503:evidence_reference_not_in_tenant", "not_live": "23514:effective_time_not_live", "self_approved": "55000:HELD: effect_basis_not_native", "pause": "55000:HELD: effect_basis_not_native", "replay": "55000:HELD: effect_basis_not_native", "key_reused_other_payload": "55000:HELD: effect_basis_not_native", "stale_version": "55000:HELD: effect_basis_not_native", "pause_from_paused": "40001:stale_expected_version", "eligibility_unchanged": true, "resume": "40001:stale_expected_version", "withdraw": "40001:stale_expected_version", "resume_from_withdrawn": "40001:stale_expected_version", "events": null, "superuser_event_out_of_order": "23514:capability assignment events are contiguous", "superuser_event_illegal_kind": "55000:capability assignment event RESUME not allowed from WITHDRAWN", "superuser_event_update": "23514:capability_assignment_event identity is immutable", "superuser_assignment_reopen": "55000:capability assignment history is immutable except closing an open assignment", "superuser_transition_delete": "23514:capability_transition identity is immutable", "app_role_event_insert": "42501:permission denied for schema pro", "probe_events": 1}, "retire_pack": {"required_member": "23514:assignment_is_not_from_a_pack", "unknown_disposition": "23503:evidence_reference_not_in_tenant", "positive": 1, "replay": true, "already_closed": "23514:assignment_already_closed", "state": "WITHDRAWN", "audit": [{"transition": "RETIRE_PACK", "actor_is_operator": true, "decision_recorded": true, "disposition_plan": true, "effective_at": true, "recorded_after": true, "no_review_by_design": true, "events": "WITHDRAW#1:true", "occurrence": true}], "superuser_event_without_review": "23514:capability assignment event must carry its batch review (none only for RETIRE_PACK)"}, "d09": {"compose": "COMPATIBLE", "members": "cap.alpha:REQUIRED:ELIGIBLE,cap.beta:PACK:ELIGIBLE,cap.cond:CONDITIONAL:HELD", "activate": "55000:HELD: conditional method activation is held (D-09)"}, "catalog_drift": {"activate": "40001:preview_stale: catalog changed", "preview": "40001:catalog_changed_since_compose", "compose": ["pack_incompatible:pack1"]}, "underscore_action_key": {"result": "REJECTED", "reasons": ["method_version_unresolved:cap_x", "method_version_not_applicable"]}, "plan_row_rewrite": "55000:activation plan changes only by its state progression", "ledger_or_grant_side_effects": {"ledger_schemas": "fin,inv,pay", "ledger_rows": 0, "platform_billing_rows": 0, "authority_grants_created": 0}, "security_definer_outside_api": 3},
  "app_writer_executable":"activate_profile,compose_profile,preview_activation,retire_pack,set_business_reactivation,transition_capability_assignment",
  "api_owned_by_definer":8,
  "forced_rls":9
};
const conns=[];
const connect=(database,user,max=4)=>{const c=postgres({host:socketDir,user,database,max,onnotice:()=>{}});conns.push(c);return c;};

// One synthetic tenant with an operator that holds every M043 action in the tenant root scope, two businesses' worth of profile fixtures.
async function setup(admin){
  const P=Object.fromEntries(NAMES.map(n=>[n,uuid()])),PLAN=uuid();
  await seedPlan(admin,P,PLAN);
  const A=await world(admin,P,PLAN,'pa',['req','sign','rev1','rev2','owner','publisher','adopter','op','op2']);
  for(const a of OPS)await A.grant('op',a);
  await A.grant('op2','ConfigureBusinessReactivation');await A.grant('op2','ComposeProfile');
  const PROFILE={empty:uuid(),alpha:uuid(),under:uuid()};
  const prof=(id,key,req,cond)=>admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${id},1,now(),now(),${key},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{profile_key:key,required_methods:req,conditional_methods:cond,excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  await prof(PROFILE.empty,'empty-profile',[],[]);await prof(PROFILE.alpha,'alpha-profile',['cap.alpha'],['cap.cond']);
  await prof(PROFILE.under,'underscore-profile',['cap_x'],[]);   // an action key with '_' (a LIKE wildcard) for the exact-prefix method match
  const E=uuid(),since=new Date(A.vf.getTime());
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${A.T},1,now(),now(),'Synthetic legal name',NULL,'BDT','ACTIVE','legal-pa','BD',${since})`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${A.T},'ENTITY',${E},${since})`;
  const business=async(tag,profile)=>{const B=uuid();await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${B},${A.T},1,now(),now(),${'Synthetic business '+tag},${profile},'ACTIVE',${'setup-'+tag})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${A.T},1,now(),now(),${B},${E},${since},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${uuid()},${A.T},'BUSINESS',${E},${B},${since},NULL)`;});return B;};
  const {seedEvidence}=makeFixtures(admin,P.maker);
  return {P,PLAN,A,PROFILE,business,seedEvidence};
}
function api(w,A){
  const compose=(B,profile,packs,methods,key,who='op')=>w`SELECT * FROM api.compose_profile(${S(who)},${A.T}::uuid,${A.R}::uuid,${B}::uuid,${profile}::uuid,${packs}::uuid[],${methods}::uuid[],${key})`;
  const preview=(plan,who='op')=>w`SELECT * FROM api.preview_activation(${S(who)},${A.T}::uuid,${A.R}::uuid,${plan}::uuid)`;
  const activate=(plan,ph,proofs,eff,{review=null,policy=null,disposition=null}={},who='op')=>w`SELECT * FROM api.activate_profile(${S(who)},${A.T}::uuid,${A.R}::uuid,${plan}::uuid,${ph},${proofs}::uuid[],${eff}::timestamptz,${review}::uuid,${policy}::uuid,${disposition}::uuid)`;
  const setMode=(B,m,seq,key,who='op',reason='synthetic Owner choice')=>w`SELECT * FROM api.set_business_reactivation(${S(who)},${A.T}::uuid,${A.R}::uuid,${B}::uuid,${m},${seq}::bigint,${reason},${key})`;
  const transition=(o,key,who='op')=>w`SELECT * FROM api.transition_capability_assignment(${S(who)},${A.T}::uuid,${A.R}::uuid,${o.assignment}::uuid,${o.tr},${o.ver}::bigint,${o.policy}::uuid,${o.review}::uuid,${o.at}::timestamptz,${o.disposition}::uuid,${key})`;
  const retire=(assignment,eff,disposition,who='op')=>w`SELECT * FROM api.retire_pack(${S(who)},${A.T}::uuid,${A.R}::uuid,${assignment}::uuid,${eff}::timestamptz,${disposition}::uuid)`;
  return {compose,preview,activate,setMode,transition,retire};
}
// B-2 (M053, slice F): the 013 CHECK (false) became the equivalent explicit fail-closed operational restriction: false for every row that is
// not a complete SYNTHETIC registration (the 013 refusal text of an operational row is unchanged).
const B2_CAPABILITY_CHECK="CHECK (((NOT (attestation_class IS DISTINCT FROM 'SYNTHETIC'::text)) AND (state = 'REGISTERED'::text) AND (version = 1) AND (updated_at = created_at) AND (synthetic_marker_id IS NOT NULL) AND (environment_digest IS NOT NULL) AND (release_identity_id IS NOT NULL) AND (release_environment IS NOT NULL) AND (registered_by IS NOT NULL) AND (platform_grant_id IS NOT NULL) AND (review_id IS NOT NULL) AND (idempotency_key IS NOT NULL) AND (payload_hash IS NOT NULL)))";
const holdsStanding=async admin=>({
  capability_check:(await admin`SELECT count(*)::int n FROM pg_constraint WHERE conrelid='pol.capability'::regclass AND conname='capability_platform_attestation_dependency' AND pg_get_constraintdef(oid)=${B2_CAPABILITY_CHECK}`)[0].n,
  receipt_result_check:(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='aud.evidence_receipt'::regclass AND conname='evidence_receipt_result_check'`)[0]?.d??null,
  capability_rows:(await admin`SELECT count(*)::int n FROM pol.capability`)[0].n,
  pass_receipts:(await admin`SELECT count(*)::int n FROM aud.evidence_receipt WHERE result='PASS'`)[0].n});

const faithful=connect(faithfulDb,'postgres'),lifted=connect(liftedDb,'postgres');
await faithful.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
try {
// ================= faithful: the holds stand; every reachable branch =================
{
  const admin=faithful,w=connect(faithfulDb,W);
  const {A,PROFILE,business,seedEvidence}=await setup(admin);
  const x=api(w,A),f={};
  const B0=await business('f0',PROFILE.empty),B1=await business('f1',PROFILE.alpha);
  const notRun=await seedEvidence(A.T,A.R,A.vf,{key:'activation-proof',body:'{"proof":"not-run"}'});
  f.compose_invalid=await refusal(()=>x.compose(B1,PROFILE.alpha,[],[],'bad key!'));
  f.compose_no_grant=await refusal(()=>x.compose(B1,PROFILE.alpha,[],[],'f-1','outsider'));
  f.compose_unknown_business=await refusal(()=>x.compose(uuid(),PROFILE.alpha,[],[],'f-x'));
  const rj=(await x.compose(B1,PROFILE.alpha,[],[],'f-1'))[0];
  f.compose_alpha={result:rj.result,reasons:rj.reasons,replayed:rj.replayed};
  const dupPack=uuid();
  f.compose_duplicate_pack=await refusal(()=>x.compose(B1,PROFILE.alpha,[dupPack,dupPack],[],'f-dup'));
  f.compose_replay=(await x.compose(B1,PROFILE.alpha,[],[],'f-1'))[0].replayed;
  f.compose_key_reused_other_payload=await refusal(()=>x.compose(B0,PROFILE.empty,[],[],'f-1'));
  f.compose_key_reused_other_actor=await refusal(()=>x.compose(B1,PROFILE.alpha,[],[],'f-1','op2'));
  f.preview_rejected_plan=await refusal(()=>x.preview(rj.activation_plan_id));
  f.preview_unknown_plan=await refusal(()=>x.preview(uuid()));
  const ce=(await x.compose(B0,PROFILE.empty,[],[],'f-2'))[0];
  f.compose_empty={result:ce.result,reasons:ce.reasons};
  const pe=(await x.preview(ce.activation_plan_id))[0];
  f.preview_empty={eligibility:pe.eligibility,open_obligations:pe.open_obligations,reactivation_mode:pe.reactivation.mode};
  f.activate_invalid=await refusal(()=>x.activate(ce.activation_plan_id,pe.preview_hash,[],live()));
  f.activate_wrong_preview=await refusal(()=>x.activate(ce.activation_plan_id,'0'.repeat(64),[notRun.receipt],live()));
  f.activate_not_live=await refusal(()=>x.activate(ce.activation_plan_id,pe.preview_hash,[notRun.receipt],new Date(Date.now()-60_000)));
  f.activate_without_pass_proof=await refusal(()=>x.activate(ce.activation_plan_id,pe.preview_hash,[notRun.receipt],live()));
  f.activate_no_grant=await refusal(()=>x.activate(ce.activation_plan_id,pe.preview_hash,[notRun.receipt],live(),{},'outsider'));
  // B-15 (Owner 2026-12-07; MC04 R-11 "D FND-14 PASS/FAIL evidence with exact release"): with 049 a native PASS exists faithfully, but only a
  // PASS of the activation release opens ActivateProfile: the tenant's newest registered release. Another release's PASS of the SAME tenant,
  // alone or mixed with the right one, never opens it.
  await A.grant('op','RecordEvidence');
  const relOld=await registerRelease(admin,A.T,'pa-r1',1800_000),relNew=await registerRelease(admin,A.T,'pa-r2',1200_000);
  const verdict=async(rel,tag,result='PASS')=>{const a=await seedEvidence(A.T,A.R,A.vf,{key:'release-proof-'+tag,body:JSON.stringify({release_proof:tag})});
    return (await w`SELECT * FROM api.record_evidence(${S('op')},${A.T}::uuid,${A.R}::uuid,'aud.release_identity',${rel}::uuid,'SYNTH-STAGING',${a.hash},
      ${'pa.release.'+tag},${result},${a.artifact}::uuid,${'pa-ev-'+tag})`)[0].evidence_receipt_id;};
  const passOld=await verdict(relOld,'old'),passNew=await verdict(relNew,'new'),failNew=await verdict(relNew,'fail','FAIL');
  f.activate_other_release_pass=await refusal(()=>x.activate(ce.activation_plan_id,pe.preview_hash,[passOld],live()));
  f.activate_mixed_release_pass=await refusal(()=>x.activate(ce.activation_plan_id,pe.preview_hash,[passNew,passOld],live()));
  f.activate_fail_verdict=await refusal(()=>x.activate(ce.activation_plan_id,pe.preview_hash,[failNew],live()));
  f.activate_exact_release_pass=await (async()=>{try{const r=(await x.activate(ce.activation_plan_id,pe.preview_hash,[passNew],live()))[0];
    return {state:r.state,assignments:r.assignment_ids.length,replayed:r.replayed};}catch(e){return `${e.code}:${e.message}`;}})();
  f.activation_release_bound=await admin`SELECT release_identity_id=${relNew}::uuid AS b FROM pro.activation_plan WHERE id=${ce.activation_plan_id}`.then(r=>r[0].b,e=>`${e.code}:${e.message}`);
  // D-06 setting writer: authorized, audited, append-only, compare-and-swap, no default
  f.mode_initially=(await admin`SELECT pro.business_reactivation_mode(${A.T}::uuid,${B1}::uuid) m`)[0].m;
  f.mode_invalid=await refusal(()=>x.setMode(B1,'ASK',0,'m-1'));
  f.mode_no_grant=await refusal(()=>x.setMode(B1,'REFUSE',0,'m-1','outsider'));
  f.mode_unknown_business=await refusal(()=>x.setMode(uuid(),'REFUSE',0,'m-1'));
  f.mode_stale=await refusal(()=>x.setMode(B1,'REFUSE',1,'m-1'));
  const m1=(await x.setMode(B1,'REFUSE',0,'m-1'))[0];
  f.mode_set={seq:m1.seq,mode:m1.mode,replayed:m1.replayed};
  f.mode_replay=(await x.setMode(B1,'REFUSE',0,'m-1'))[0].replayed;
  f.mode_key_reused_other_payload=await refusal(()=>x.setMode(B1,'SUPERSEDE',1,'m-1'));
  f.mode_key_reused_other_actor=await refusal(()=>x.setMode(B1,'REFUSE',0,'m-1','op2'));
  f.mode_unchanged=await refusal(()=>x.setMode(B1,'REFUSE',1,'m-2'));
  f.mode_switch=(await x.setMode(B1,'SUPERSEDE',1,'m-3','op2'))[0].mode;
  f.mode_history=(await admin`SELECT string_agg(seq||'='||mode,',' ORDER BY seq) s FROM pro.business_reactivation_setting WHERE business_id=${B1}`)[0].s;
  f.mode_row_update=await refusal(()=>admin`UPDATE pro.business_reactivation_setting SET mode='REFUSE'`);
  f.mode_row_delete=await refusal(()=>admin`DELETE FROM pro.business_reactivation_setting`);
  f.mode_out_of_order_insert=await refusal(()=>admin`INSERT INTO pro.business_reactivation_setting SELECT ${uuid()},tenant_id,business_id,9,mode,actor_id,authority_decision_id,reason,'m-9',payload_hash,recorded_at FROM pro.business_reactivation_setting LIMIT 1`);
  f.mode_app_role_insert=await refusal(()=>w`INSERT INTO pro.business_reactivation_setting (id) VALUES (${uuid()})`);
  // C-293 refusals reachable without any assignment
  const t0={assignment:uuid(),tr:'PAUSE',ver:0,policy:uuid(),review:uuid(),at:live(),disposition:uuid()};
  f.transition_activate=await refusal(()=>x.transition({...t0,tr:'ACTIVATE'},'t-1'));
  f.transition_invalid=await refusal(()=>x.transition({...t0,tr:'EXPIRE'},'t-1'));
  f.transition_without_review=await refusal(()=>x.transition({...t0,review:null},'t-1'));
  f.transition_no_grant=await refusal(()=>x.transition(t0,'t-1','outsider'));
  f.transition_unknown_assignment=await refusal(()=>x.transition(t0,'t-1'));
  f.retire_unknown_assignment=await refusal(()=>x.retire(uuid(),live(),uuid()));
  // MC04 B02 exit readback 2026-12-08 section 3.2: the faithful RetirePack route refuses and writes nothing. No capability assignment can
  // exist while B-2 stands (superuser_assignment_insert below), so none is fabricated: an actor without the grant is refused 42501, an invalid
  // request 23514, an unknown assignment 23503, and no RETIRE_PACK batch, assignment event or occurrence is ever written.
  f.retire_no_grant=await refusal(()=>x.retire(uuid(),live(),uuid(),'outsider'));
  f.retire_invalid=await refusal(()=>x.retire(null,live(),uuid()));
  f.retire_nothing_written=(await admin`SELECT (SELECT count(*)::int FROM pro.capability_transition WHERE transition='RETIRE_PACK') retire_transitions,
    (SELECT count(*)::int FROM pro.capability_assignment_event) assignment_events,
    (SELECT count(*)::int FROM ops.occurrence WHERE origin_namespace='pro.capability_transition') transition_occurrences`)[0];
  // the holds are still standing
  f.holds=await holdsStanding(admin);
  f.superuser_capability_insert=await refusal(()=>admin`INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id)
    VALUES (${uuid()},1,now(),now(),'cap.alpha','handler.cap.alpha','v1',${notRun.receipt},'ACTIVE','aud.evidence_receipt',${A.T})`);
  f.superuser_pass_receipt=await refusal(()=>admin`UPDATE aud.evidence_receipt SET result='PASS' WHERE id=${notRun.receipt}`);
  f.superuser_assignment_insert=await refusal(()=>admin`INSERT INTO pro.capability_assignment (id,tenant_id,version,created_at,updated_at,business_id,capability_id,method_version_ref,valid_from)
    VALUES (${uuid()},${A.T},1,now(),now(),${B1},${uuid()},${uuid()},now())`);
  f.plans=(await admin`SELECT string_agg(idempotency_key||'='||state,',' ORDER BY idempotency_key) s FROM pro.activation_plan`)[0].s;
  f.assignments=(await admin`SELECT count(*)::int n FROM pro.capability_assignment`)[0].n;
  f.security_definer_outside_api=await census(admin);
  results.faithful=f;
}

// ================= lifted: hold_lifted_preview (acceptance:false) =================
{
  const admin=lifted,w=connect(liftedDb,W);
  const {P,A,PROFILE,business,seedEvidence}=await setup(admin);
  const x=api(w,A),L={acceptance:false,lifted_holds:['B-2 pol.capability CHECK(false)','B-15 aud.evidence_receipt result CHECK']};
  const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
  const service=createApprovalSettingsService(rt.store,rt.authority);
  const decide=decideFor(admin,A,P);
  // the approval route for TransitionCapabilityAssignment (two independent reviewers), through the whole restricted lifecycle (genesis)
  for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION])await A.grant('owner',a);
  await A.grant('publisher',K.PUBLISH);await A.grant('adopter',K.ADOPT);await A.grant('sign','pol.genesis.intent');
  for(const k of ['sign','rev1','rev2','req','op'])await A.grant(k,'ReviewAction');
  await A.grant('req','RegisterRuleDefinition');await A.grant('req','PublishPolicy');await A.grant('req',ACTION);
  await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'MONETARY'});
  {
    const p={action_key:ACTION,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,required_reviewer_count:2};
    const v=await service.propose(tok('owner'),A.T,A.R,ACTION,false,p);
    const ev=await seedEvidence(A.T,A.R,A.vf,{key:'pa-settings',body:settingsArtifactBytes(v.parameters).toString('utf8')});
    await seedGenesisRoute({admin,A,P,decide,ev});
    const base={tenantId:A.T,scopeId:A.R,actionKey:ACTION,settingsVersionId:v.id};
    const vote=(who,id)=>rt.life.castReview({authorization:tok(who),tenantId:A.T,requestId:id,decision:'APPROVE',reason:'synthetic review'});
    const reg=await rt.life.requestDefinitionRegistration({...base,authorization:tok('req'),reviewUntil:until()});
    await vote('rev1',reg.requestId);const last=await vote('rev2',reg.requestId);
    const def=await rt.life.registerDefinition({authorization:tok('req'),tenantId:A.T,scopeId:A.R,approvalId:last.decisionId,versionKey:'pa1',schemaVersion:'fixture.v1',artifactId:ev.artifact});
    const effFrom=new Date(Math.ceil((Date.now()+9000)/1000)*1000);
    const prq=await rt.life.requestPolicyPublication({...base,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,reviewUntil:until(),quorum:2,authorization:tok('req')});
    await vote('rev1',prq.requestId);const pv=await vote('rev2',prq.requestId);
    const pub=await rt.life.publishSettings({tenantId:A.T,scopeId:A.R,actionKey:ACTION,settingsVersionId:v.id,approvalId:pv.decisionId,ruleDefinitionId:def.definitionId,
      proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,schemaVersion:'fixture.v1',authorization:tok('publisher')});
    await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));
    await rt.life.adopt({authorization:tok('adopter'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,publicationId:pub.publicationId});
  }
  async function approve(digest,{requester='req',reviewers=['rev1','rev2']}={}){
    const rq=await rt.life.requestEffectApproval({authorization:tok(requester),tenantId:A.T,scopeId:A.R,actionKey:ACTION,amount:'0',currency:'XTS',effectDigest:digest,reviewUntil:until()});
    let last;for(const k of reviewers)last=await rt.life.castReview({authorization:tok(k),tenantId:A.T,requestId:rq.requestId,decision:'APPROVE',reason:'synthetic review'});
    const [{policy}]=await admin`SELECT policy_version_id AS policy FROM pol.approval_stage_assignment WHERE request_id=${rq.requestId}`;
    return {requestId:rq.requestId,review:last.decisionId,policy};
  }
  // ---- the lift: ONLY the two hold CHECKs, then the rows no admitted writer can produce, with triggers off
  const relOld=await registerRelease(admin,A.T,'pa-l1',1800_000),relNew=await registerRelease(admin,A.T,'pa-l2',1200_000);
  const ID={passPack:uuid(),passAct:uuid(),passOld:uuid(),pack2:uuid(),rule2:uuid(),capA:uuid(),capB:uuid(),capC:uuid(),capX:uuid(),mvA:uuid(),mvB:uuid(),mvC:uuid(),mvX:uuid(),pack:uuid(),rule:uuid()};
  await admin.begin(async tx=>{
    await tx`ALTER TABLE aud.evidence_receipt DROP CONSTRAINT evidence_receipt_result_check`;
    await tx`ALTER TABLE pol.capability DROP CONSTRAINT capability_platform_attestation_dependency`;
    await tx`SET LOCAL session_replication_role = replica`;
    // PASS receipts of a release (the 049 verdict shape: subject aud.release_identity, a decision id), written with triggers off
    for(const [id,t,rel] of [[ID.passPack,'pack.proof',relNew],[ID.passAct,'activation.proof',relNew],[ID.passOld,'old.release.proof',relOld]])
      await tx`INSERT INTO aud.evidence_receipt (id,tenant_id,version,created_at,updated_at,subject_ref,environment,test_id,artifact_hash,result,artifact_ref,subject_ref_kind,scope_id,source_receipt_id,
          occurrence_id,origin_actor_id,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at,recorded_at,source_payload,source_result,authority_decision_id)
        VALUES (${id},${A.T},1,now(),now(),${rel},'SYNTH-STAGING',${t},${'a'.repeat(64)},'PASS',${id},'aud.release_identity',${A.R},${uuid()},
          ${uuid()},${P.maker},'hold_lifted_preview',${t},now(),now(),now(),${tx.json({fixture:'hold_lifted_preview'})},'{}',${uuid()})`;
    for(const [id,k] of [[ID.capA,'cap.alpha'],[ID.capB,'cap.beta'],[ID.capC,'cap.cond'],[ID.capX,'cap_x']])
      await tx`INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id)
        VALUES (${id},1,now(),now(),${k},${'handler.'+k},'v1',${ID.passPack},'ACTIVE','aud.evidence_receipt',${A.T})`;
    // capZx/1 matches LIKE 'cap_x/%' but is NOT a version of cap_x: the exact prefix comparison must not resolve it
    for(const [id,k] of [[ID.mvA,'cap.alpha/1'],[ID.mvB,'cap.beta/1'],[ID.mvC,'cap.cond/1'],[ID.mvX,'capZx/1']])
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${id},${A.T},'method_version_ref',${k},${A.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},now()-interval '1 day',NULL)`;
    for(const k of ['cap.alpha','cap.beta','cap.cond'])
      await tx`INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
        VALUES (${uuid()},${A.T},1,now(),now(),NULL,${k},now()-interval '1 day',NULL,'ACTIVE','OWNED_FULL',${A.R},'hold_lifted_preview',${uuid()},NULL,NULL)`;
  });
  // catalog: deployment-owned (no writer, B-3), inserted by the superuser WITH triggers on
  await admin`INSERT INTO pro.pack_version (id,tenant_id,version,created_at,updated_at,pack_key,revision,definition,proof_ref,state,proof_ref_kind)
    VALUES (${ID.pack},${A.T},1,now(),now(),'pack1',1,${admin.json({family:'PACK',schema_version:'pack.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{pack_key:'pack1',action_keys:['cap.beta'],required_pack_ids:[],exclusive_pack_ids:[],proof_id:ID.passPack}})},${ID.passPack},'PUBLISHED','aud.evidence_receipt')`;
  await admin`INSERT INTO pro.compatibility_rule (id,tenant_id,version,created_at,updated_at,profile_version_id,pack_version_id,rule_kind,definition,state)
    VALUES (${ID.rule},${A.T},1,now(),now(),${PROFILE.alpha},${ID.pack},'COMPATIBLE',${admin.json({family:'COMPATIBILITY_RULE',schema_version:'rule.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},'ACTIVE')`;
  // pack2: a published pack whose proof is a PASS of ANOTHER (older) release of the same tenant
  await admin`INSERT INTO pro.pack_version (id,tenant_id,version,created_at,updated_at,pack_key,revision,definition,proof_ref,state,proof_ref_kind)
    VALUES (${ID.pack2},${A.T},1,now(),now(),'pack2',1,${admin.json({family:'PACK',schema_version:'pack.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{pack_key:'pack2',action_keys:['cap.beta'],required_pack_ids:[],exclusive_pack_ids:[],proof_id:ID.passOld}})},${ID.passOld},'PUBLISHED','aud.evidence_receipt')`;
  await admin`INSERT INTO pro.compatibility_rule (id,tenant_id,version,created_at,updated_at,profile_version_id,pack_version_id,rule_kind,definition,state)
    VALUES (${ID.rule2},${A.T},1,now(),now(),${PROFILE.alpha},${ID.pack2},'COMPATIBLE',${admin.json({family:'COMPATIBILITY_RULE',schema_version:'rule.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},'ACTIVE')`;
  const disp=await seedEvidence(A.T,A.R,A.vf,{key:'disposition-plan',body:'{"disposition":"synthetic"}'});
  const notRun=await seedEvidence(A.T,A.R,A.vf,{key:'activation-proof',body:'{"proof":"not-run"}'});
  const B1=await business('l1',PROFILE.alpha),B4=await business('l4',PROFILE.alpha);
  const methods=[ID.mvA,ID.mvB],packs=[ID.pack];
  const planOf=async key=>(await admin`SELECT id FROM pro.activation_plan WHERE idempotency_key=${key}`)[0].id;
  const asgOf=async(plan,action)=>(await admin`SELECT a.id FROM pro.capability_assignment a JOIN pro.activation_method_member m ON m.id=a.activation_method_member_id WHERE m.activation_plan_id=${plan} AND m.action_key=${action}`)[0].id;
  const composePreview=async(B,key,ms=methods)=>{const c=(await x.compose(B,PROFILE.alpha,packs,ms,key))[0];const p=(await x.preview(c.activation_plan_id))[0];return {plan:c.activation_plan_id,result:c.result,ph:p.preview_hash,p};};
  const act=(r,extra={})=>x.activate(r.plan,r.ph,[ID.passAct],live(),extra);
  const shapeA=r=>({state:r.state,assignments:r.assignment_ids.length,superseded:r.superseded_plan_id!==null,withdrawn:r.withdrawn_assignment_ids.length,replayed:r.replayed});
  L.holds_after_lift=await holdsStanding(admin);

  // ---- activation (first plan of B1): REQUIRED cap.alpha + PACK cap.beta
  const p1=await composePreview(B1,'l-1');
  L.compose={result:p1.result,members:(await admin`SELECT string_agg(action_key||':'||method_class||':'||decision,',' ORDER BY action_key) s FROM pro.activation_method_member WHERE activation_plan_id=${p1.plan}`)[0].s};
  L.preview={eligibility:p1.p.eligibility,open_obligations:p1.p.open_obligations.length,reactivation:p1.p.reactivation};
  L.activate_not_pass_proof=await refusal(()=>x.activate(p1.plan,p1.ph,[notRun.receipt],live()));
  // B-15 exact release: another release's PASS (same tenant) opens neither the activation nor, as a pack proof, the pack
  L.activate_other_release_pass=await refusal(()=>x.activate(p1.plan,p1.ph,[ID.passOld],live()));
  L.activate_mixed_release_pass=await refusal(()=>x.activate(p1.plan,p1.ph,[ID.passAct,ID.passOld],live()));
  {const B8=await business('l8',PROFILE.alpha);const c=(await x.compose(B8,PROFILE.alpha,[ID.pack2],methods,'l-8'))[0];const pv=(await x.preview(c.activation_plan_id))[0];
   L.pack_proof_other_release={compose:c.result,activate:await refusal(()=>x.activate(c.activation_plan_id,pv.preview_hash,[ID.passAct],live()))};}
  const eff1=live();
  L.activate=shapeA((await x.activate(p1.plan,p1.ph,[ID.passAct],eff1))[0]);
  L.activate_replay=shapeA((await x.activate(p1.plan,p1.ph,[ID.passAct],eff1))[0]);
  L.activate_again=await refusal(()=>x.activate(p1.plan,p1.ph,[ID.passAct],live()));

  // ---- D-06 option matrix on B1 (which now has an ACTIVE plan)
  const d6={};
  const p2=await composePreview(B1,'l-2');
  d6.not_configured=await refusal(()=>act(p2));
  await x.setMode(B1,'REFUSE',0,'l-m-1');
  d6.preview_after_mode_switch=await refusal(()=>act(p2));                      // the mode is part of the preview: switching makes it stale
  const p2b={...p2,ph:(await x.preview(p2.plan))[0].preview_hash};
  d6.refuse=await refusal(()=>act(p2b));
  await x.setMode(B1,'SUPERSEDE',1,'l-m-2');
  const p2c={...p2,ph:(await x.preview(p2.plan))[0].preview_hash};
  const p1Alpha=await asgOf(p1.plan,'cap.alpha'),p1Beta=await asgOf(p1.plan,'cap.beta');
  d6.open_obligations_before=(await x.preview(p2.plan))[0].open_obligations.length;
  const p2d={...p2,ph:(await admin`SELECT preview_hash FROM pro.activation_plan WHERE id=${p2.plan}`)[0].preview_hash};
  d6.supersede_without_review=await refusal(()=>act(p2d));
  const sdg=(await admin`SELECT pro.supersede_digest(${A.T}::uuid,${p1.plan}::uuid,${p2.plan}::uuid,${disp.artifact}::uuid)::text d`)[0].d;
  const apS=await approve(sdg);
  d6.supersede_unknown_disposition=await refusal(()=>act(p2d,{review:apS.review,policy:apS.policy,disposition:uuid()}));
  d6.supersede_wrong_policy=await refusal(()=>act(p2d,{review:apS.review,policy:uuid(),disposition:disp.artifact}));
  d6.supersede_review_of_other_digest=await refusal(async()=>{const o=await approve('e'.repeat(64));return act(p2d,{review:o.review,policy:o.policy,disposition:disp.artifact});});
  d6.supersede_self_approved=await refusal(async()=>{const o=await approve(sdg,{reviewers:['op','rev2']});return act(p2d,{review:o.review,policy:o.policy,disposition:disp.artifact});});
  // Two sessions: another transaction holds the per-assignment lock of one assignment the supersede will close (the larger id, not the first);
  // the SUPERSEDE batch must wait for it (it locks EVERY assignment it closes, in id order, before reading them), then complete.
  {
    const holder=connect(liftedDb,'postgres',1),lockId=[p1Alpha,p1Beta].sort().at(-1);
    let release,locked;const gate=new Promise(r=>release=r),isLocked=new Promise(r=>locked=r);
    const hold=holder.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'pro.capability_assignment:'+A.T+':'+lockId},0))`;locked();await gate;});
    await isLocked;
    const pending=act(p2d,{review:apS.review,policy:apS.policy,disposition:disp.artifact}).then(r=>({r}),e=>({e}));
    let waited=false;
    for(let i=0;i<200&&!waited;i++){waited=(await admin`SELECT count(*)::int n FROM pg_stat_activity WHERE usename=${W} AND wait_event_type='Lock' AND wait_event='advisory'`)[0].n>0;if(!waited)await sleep(25);}
    d6.supersede_waits_for_every_assignment_lock=waited;
    release();await hold;
    // M056 (MC04 Q-E2): the batch still takes every assignment lock first; it is then HELD 55000 at the approval consumer (the request payload is
    // not an effect basis), so nothing is superseded and nothing is written (was {state:ACTIVE,superseded:true,withdrawn:2})
    const out=await pending;
    d6.supersede=out.e?(out.e.code?`${out.e.code}:${out.e.message}`:String(out.e.message)):shapeA(out.r[0]);
  }
  d6.after_supersede={
    plans:(await admin`SELECT string_agg(idempotency_key||'='||state,',' ORDER BY idempotency_key) s FROM pro.activation_plan WHERE business_id=${B1}`)[0].s,
    old_assignments:[await admin`SELECT pro.assignment_state(${A.T}::uuid,${p1Alpha}::uuid) s`,await admin`SELECT pro.assignment_state(${A.T}::uuid,${p1Beta}::uuid) s`].map(r=>r[0].s),
    withdraw_events:(await admin`SELECT string_agg(e.event_kind||'#'||e.seq,',' ORDER BY e.event_kind) s FROM pro.capability_assignment_event e WHERE e.assignment_id IN (${p1Alpha},${p1Beta})`)[0].s,
    transition_batch:(await admin`SELECT string_agg(transition||':'||(SELECT count(*) FROM pro.capability_assignment_event e WHERE e.transition_id=t.id),',') s FROM pro.capability_transition t WHERE t.idempotency_key=${'activate:'+p2.plan}`)[0].s,
    repeat_supersede_same_plan:await refusal(()=>act(p2d,{review:apS.review,policy:apS.policy,disposition:disp.artifact})),
    approval_reused_directly:await refusal(async()=>w`SELECT * FROM api.enforce_effect(${S('op')},${A.T}::uuid,${A.R}::uuid,${ACTION},'0','XTS',true,${sdg},${apS.requestId}::uuid)`),
    open_assignments:(await admin`SELECT count(*)::int n FROM pro.capability_assignment WHERE business_id=${B1} AND valid_to IS NULL`)[0].n,
    history_rows:(await admin`SELECT count(*)::int n FROM pro.capability_assignment WHERE business_id=${B1}`)[0].n};
  // switch SUPERSEDE -> REFUSE: the next re-activation is refused; nothing that already happened changes
  await x.setMode(B1,'REFUSE',2,'l-m-3');
  const p3=await composePreview(B1,'l-3');
  d6.switch_back_to_refuse=await refusal(()=>act(p3));
  // M056: the ACTIVE plan of B1 is still the first one (p1): the SUPERSEDE of p2 is HELD (was: p2's state after a committed supersede)
  d6.switch_back_keeps_active_plan=(await admin`SELECT state FROM pro.activation_plan WHERE id=${p1.plan}`)[0].state;
  d6.mode_history=(await admin`SELECT string_agg(seq||'='||mode,',' ORDER BY seq) s FROM pro.business_reactivation_setting WHERE business_id=${B1}`)[0].s;
  L.d06=d6;

  // ---- C-293 TransitionCapabilityAssignment on the ACTIVE plan's cap.alpha assignment. M056 (MC04 Q-E2): the SUPERSEDE above is HELD, so the
  // ACTIVE plan is still the first activation p1 and these are its assignments (before 056: the superseding plan p2's). Every approved
  // transition is HELD 55000 at the approval consumer: no PAUSE / RESUME / WITHDRAW is committed, so the later version-bound calls stop at
  // stale_expected_version; the refusals before the consumer (unknown disposition, not live) are unchanged.
  const c={};
  const a2=p1Alpha,b2=p1Beta;
  const tdg=async(assignment,tr,ver)=>(await admin`SELECT pro.capability_transition_digest(${A.T}::uuid,${assignment}::uuid,${tr},${ver}::bigint,${disp.artifact}::uuid)::text d`)[0].d;
  const tShape=r=>({state:r.assignment_state,version:r.version,replayed:r.replayed});
  const apP=await approve(await tdg(a2,'PAUSE',0));
  const tP={assignment:a2,tr:'PAUSE',ver:0,policy:apP.policy,review:apP.review,disposition:disp.artifact};
  c.unapproved=await refusal(async()=>{const o=await approve(await tdg(a2,'WITHDRAW',0));return x.transition({...tP,review:o.review,policy:o.policy,at:live()},'c-1');});
  c.policy_mismatch=await refusal(()=>x.transition({...tP,policy:uuid(),at:live()},'c-1'));
  c.unknown_disposition=await refusal(()=>x.transition({...tP,disposition:uuid(),at:live()},'c-1'));
  c.not_live=await refusal(()=>x.transition({...tP,at:new Date(Date.now()-60_000)},'c-1'));
  c.self_approved=await refusal(async()=>{const o=await approve(await tdg(a2,'PAUSE',0),{reviewers:['op','rev2']});return x.transition({...tP,review:o.review,policy:o.policy,at:live()},'c-1');});
  const atP=live();
  c.pause=await refusal(async()=>tShape((await x.transition({...tP,at:atP},'c-1'))[0]));
  c.replay=await refusal(async()=>tShape((await x.transition({...tP,at:atP},'c-1'))[0]));
  c.key_reused_other_payload=await refusal(()=>x.transition({...tP,at:live()},'c-1'));
  c.stale_version=await refusal(()=>x.transition({...tP,at:live()},'c-2'));
  c.pause_from_paused=await refusal(async()=>{const o=await approve(await tdg(a2,'PAUSE',1));return x.transition({...tP,ver:1,review:o.review,policy:o.policy,at:live()},'c-3');});
  c.eligibility_unchanged=(await admin`SELECT sas.entitlement_eligible(${A.T}::uuid,${A.R}::uuid,'cap.alpha',clock_timestamp()) e`)[0].e;
  const apR=await approve(await tdg(a2,'RESUME',1));
  c.resume=await refusal(async()=>tShape((await x.transition({assignment:a2,tr:'RESUME',ver:1,policy:apR.policy,review:apR.review,disposition:disp.artifact,at:live()},'c-4'))[0]));
  const apW=await approve(await tdg(a2,'WITHDRAW',2));
  c.withdraw=await refusal(async()=>tShape((await x.transition({assignment:a2,tr:'WITHDRAW',ver:2,policy:apW.policy,review:apW.review,disposition:disp.artifact,at:live()},'c-5'))[0]));
  c.resume_from_withdrawn=await refusal(async()=>{const o=await approve(await tdg(a2,'RESUME',3));return x.transition({assignment:a2,tr:'RESUME',ver:3,policy:o.policy,review:o.review,disposition:disp.artifact,at:live()},'c-6');});
  c.events=(await admin`SELECT string_agg(seq||'='||event_kind,',' ORDER BY seq) s FROM pro.capability_assignment_event WHERE assignment_id=${a2}`)[0].s;
  // the superuser immutability probes need recorded events: since M056 they run after RetirePack (below), on its WITHDRAW event of b2
  L.c293=c;

  // ---- RetirePack (/107)
  const r={};
  r.required_member=await refusal(()=>x.retire(a2,live(),disp.artifact));
  r.unknown_disposition=await refusal(()=>x.retire(b2,live(),uuid()));
  const effR=live();
  r.positive=(await x.retire(b2,effR,disp.artifact))[0].closed_assignment_ids.length;
  r.replay=(await x.retire(b2,effR,disp.artifact))[0].replayed;
  r.already_closed=await refusal(()=>x.retire(b2,live(),disp.artifact));
  r.state=(await admin`SELECT pro.assignment_state(${A.T}::uuid,${b2}::uuid) s`)[0].s;
  // the retirement is audited in the C-293/SUPERSEDE structures: one RETIRE_PACK batch (actor, authority decision, disposition plan, time) and
  // one WITHDRAW event per closed assignment
  r.audit=(await admin`SELECT t.transition, t.actor_id=${P.op}::uuid AS actor_is_operator,
      EXISTS (SELECT FROM iam.scope_decision d WHERE (d.tenant_id,d.id)=(t.tenant_id,t.authority_decision_id) AND d.action_key='RetirePack' AND d.principal_id=t.actor_id) AS decision_recorded,
      t.disposition_plan_id=${disp.artifact}::uuid AS disposition_plan, t.effective_at=${effR}::timestamptz AS effective_at, t.recorded_at>=t.effective_at AS recorded_after,
      num_nulls(t.review_id,t.policy_version_id,t.enforcement_id)=3 AS no_review_by_design,
      (SELECT string_agg(e.event_kind||'#'||e.seq||':'||(e.assignment_id=${b2}::uuid),',') FROM pro.capability_assignment_event e WHERE e.transition_id=t.id) AS events,
      EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id,o.id)=(t.tenant_id,t.occurrence_id) AND o.actor_id=t.actor_id) AS occurrence
    FROM pro.capability_transition t WHERE t.tenant_id=${A.T} AND t.transition='RETIRE_PACK'`).map(x=>({...x}));
  // M056: a2 has no event (every C-293 transition is HELD); the probe inserts a2's first event, with no review, citing a non-RETIRE_PACK
  // (unknown) batch, copied from b2's recorded event (before 056: a copy of a2's PAUSE event with the review removed). Same trigger refusal.
  r.superuser_event_without_review=await refusal(()=>admin`INSERT INTO pro.capability_assignment_event SELECT ${uuid()},tenant_id,${a2},1,'PAUSE',effective_at,NULL,NULL,disposition_plan_id,${uuid()},${uuid()} FROM pro.capability_assignment_event WHERE assignment_id=${b2} AND seq=1`);
  L.retire_pack=r;
  // C-293 superuser immutability probes (moved here by M056, see above): sourced from b2's RETIRE_PACK WITHDRAW event, the only recorded event
  c.superuser_event_out_of_order=await refusal(()=>admin`INSERT INTO pro.capability_assignment_event SELECT ${uuid()},tenant_id,assignment_id,9,'RESUME',effective_at,review_id,policy_version_id,disposition_plan_id,occurrence_id,transition_id FROM pro.capability_assignment_event WHERE assignment_id=${b2} AND seq=1`);
  c.superuser_event_illegal_kind=await refusal(()=>admin`INSERT INTO pro.capability_assignment_event SELECT ${uuid()},tenant_id,assignment_id,2,'RESUME',effective_at,review_id,policy_version_id,disposition_plan_id,${uuid()},transition_id FROM pro.capability_assignment_event WHERE assignment_id=${b2} AND seq=1`);
  c.superuser_event_update=await refusal(()=>admin`UPDATE pro.capability_assignment_event SET event_kind='PAUSE'`);
  c.superuser_assignment_reopen=await refusal(()=>admin`UPDATE pro.capability_assignment SET valid_to=NULL WHERE id=${b2}`);
  c.superuser_transition_delete=await refusal(()=>admin`DELETE FROM pro.capability_transition`);
  c.app_role_event_insert=await refusal(()=>w`INSERT INTO pro.capability_assignment_event (id) VALUES (${uuid()})`);
  c.probe_events=(await admin`SELECT count(*)::int n FROM pro.capability_assignment_event WHERE assignment_id IN (${a2},${b2})`)[0].n;

  // ---- D-09: a conditional method selected into a plan is HELD at activation
  const p4=await composePreview(B4,'l-4',[ID.mvA,ID.mvB,ID.mvC]);
  L.d09={compose:p4.result,members:(await admin`SELECT string_agg(action_key||':'||method_class||':'||decision,',' ORDER BY action_key) s FROM pro.activation_method_member WHERE activation_plan_id=${p4.plan}`)[0].s,
    activate:await refusal(()=>act(p4))};
  // ---- catalog drift between preview and activation
  const B5=await business('l5',PROFILE.alpha);
  const p5=await composePreview(B5,'l-5');
  await admin`UPDATE pro.compatibility_rule SET state='RETIRED', version=version+1 WHERE id=${ID.rule}`;
  L.catalog_drift={activate:await refusal(()=>act(p5)),preview:await refusal(()=>x.preview(p5.plan)),
    compose:(await x.compose(B5,PROFILE.alpha,packs,methods,'l-6'))[0].reasons};
  // exact-prefix method match: an action key containing '_' never resolves a version of another key ('capZx/1' for 'cap_x')
  const B6=await business('l6',PROFILE.under);
  const ux=(await x.compose(B6,PROFILE.under,[],[ID.mvX],'l-7'))[0];
  L.underscore_action_key={result:ux.result,reasons:ux.reasons};
  L.plan_row_rewrite=await refusal(()=>admin`UPDATE pro.activation_plan SET manifest='{}'::jsonb, version=version+1`);
  // no ledger, billing or grant side effects: every table of a ledger schema (none exists in 001-044; listed so a later one is counted), the
  // platform billing tables, and authority grants created by this run
  const LEDGER=['fin','inv','pay','gl','ledger','acc'];
  L.ledger_or_grant_side_effects={
    ledger_schemas:(await admin`SELECT coalesce(string_agg(nspname,',' ORDER BY nspname),'') s FROM pg_namespace WHERE nspname=ANY(${LEDGER}::text[])`)[0].s,
    ledger_rows:(await admin`SELECT coalesce(sum((xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %I.%I',n.nspname,c.relname),false,true,'')))[1]::text::bigint),0)::int n
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY(${LEDGER}::text[]) AND c.relkind IN ('r','p')`)[0].n,
    platform_billing_rows:(await admin`SELECT ((SELECT count(*) FROM sas.issuer_binding)+(SELECT count(*) FROM sas.platform_invoice)+(SELECT count(*) FROM sas.platform_invoice_line)
      +(SELECT count(*) FROM sas.platform_settlement)+(SELECT count(*) FROM sas.issuer_posting_receipt))::int n`)[0].n,
    authority_grants_created:(await admin`SELECT count(*)::int n FROM iam.authority_grant WHERE created_at>now()-interval '10 minutes'`)[0].n};
  L.security_definer_outside_api=await census(admin);
  results.hold_lifted_preview=L;
}
results.app_writer_executable=(await faithful`SELECT string_agg(p.proname,',' ORDER BY p.proname) s FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api'
  AND p.proname IN ('_business_scope','_consume_effect_approval','compose_profile','preview_activation','activate_profile','retire_pack','transition_capability_assignment','set_business_reactivation')
  AND has_function_privilege('c10_app_writer',p.oid,'EXECUTE')`)[0].s;
results.api_owned_by_definer=(await faithful`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api'
  AND p.proname IN ('_business_scope','_consume_effect_approval','compose_profile','preview_activation','activate_profile','retire_pack','transition_capability_assignment','set_business_reactivation')
  AND p.prosecdef AND pg_get_userbyid(p.proowner)='c10_definer'`)[0].n;
results.forced_rls=(await faithful`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='pro' AND c.relname IN
  ('pack_version','compatibility_rule','activation_plan','activation_pack_member','activation_method_member','capability_assignment','capability_assignment_event',
   'capability_transition','business_reactivation_setting') AND c.relrowsecurity AND c.relforcerowsecurity`)[0].n;
try{assert.deepEqual(results,EXPECTED);}catch(e){console.error('OBSERVED '+JSON.stringify(results));throw e;}
console.log(JSON.stringify(results));
} finally {
  for(const c of conns.slice(2))await c.end().catch(()=>{});
  for(const db of [faithful,lifted])await db.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});
  await faithful.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});
  await faithful.end();await lifted.end();
}
