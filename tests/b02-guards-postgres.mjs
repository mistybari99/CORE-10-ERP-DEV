// Slice H (migration 054, guards): F4 quota guard (per-action work class registry + sas.resource_admission in every writer of the K-3 list,
// K-5, lock order K-4 step 4) and AP-02 EnrollDevice / RevokeDevice (approved P-3; MC04 RT-4) on the selected T/154 iam.enrolled_device, on real
// PostgreSQL through an ACTUAL restricted LOGIN role (member of c10_app_writer).
//   roles        census: the three device functions definer-owned with a pinned search path and app EXECUTE; the admission overload, the
//                replay predicate and the registry are never app-reachable; FORCE RLS on the four new tables; no app table privilege; no new
//                SECURITY DEFINER outside api; every replaced writer still definer-owned, pinned and app-executable
//   registry     the per-action work class rows (insert-only), each K-3 writer calls the admission exactly once with its own key, the two new
//                iam.grantable_action rows (NONMONETARY, tenant-grantable, not first-owner defaults)
//   unarmed      no live marker (production shape): no project binding can exist, MANDATORY work is admitted (no explicit budget, 046),
//                an unregistered action is HELD, the app role cannot call the admission
//   admission    bound synthetic project: NORMAL admits, CRITICAL admits MANDATORY with a warning, UNAVAILABLE (usage at the quota) holds
//                MANDATORY work, CONTROL work is never throttled; the 046 five-argument reader is unchanged
//   writers      under UNAVAILABLE every K-3 writer: an unauthorized caller gets its own authority refusal FIRST (authority before admission),
//                an authorized MANDATORY call is HELD before any effect, CONTROL calls proceed to their own checks
//   race         one two-session race per writer added or changed: an evaluation that brings usage to the quota is in flight; a MANDATORY
//                writer waits on the project lock and is then HELD; CONTROL writers are not throttled
//   h1           EnrollDevice / RevokeDevice / revalidation before a provider key is pinned: HELD (H1); after: unbound calls refused
//   device       RT-4: verified signed actor, current membership and tenant-root scope, own principal only, qualified 64-hex public-key
//                fingerprint (no private key accepted), unique device key and fingerprint, valid interval, explicit revision and receipt,
//                replay of the original receipt, wrong device / tenant / principal, revoked and expired keys, stale replay epoch, online
//                revalidation, lost-device queue preserved for review with no remote-wipe claim, recovery by a new key, no offline permission
//   device_race  two enrollments of one device key; revoke vs online revalidation (the revalidation waits, then sees the revocation)
//   held         Q-1 / Q-2 / Q-3 and F5 stay as they are (registry HELD, resume independence guard, no review on SetResourceMode, owned hold)
// SYNTHETIC principals, measurements, keys and fingerprints only (no private device key exists anywhere) in a throwaway database that this suite
// arms itself (requires a FRESH, UNARMED database). Usage: node tests/b02-guards-postgres.mjs local <unix-socket-dir> <database>
import {createHash,generateKeyPairSync,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {SignJWT,importJWK} from 'jose';
import {seedPlan,world} from './lib-settings-flow.mjs';
import {provisionIsolation,syntheticRoot,platformGrant} from './lib-synthetic-root.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const NAMES=['maker','owner','nobody','sec','devA','devB','devC','outsider','planPub','inv','settle','renew','laneOp','planRev','prov','psusp','pres',
  'plat','cfg','rev1','rev2','setter','evaluator'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const run=uuid().slice(0,8),W='c10_gd_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const notices=[];
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:n=>notices.push(`${n.severity}:${n.message}`)});
const w2=postgres({host:socketDir,user:W,database,max:2,onnotice:()=>{}});
const S=k=>'synthetic-'+k;
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const results={};
const MIN=60_000,HOUR=3_600_000,DAY=86_400_000;
const ago=ms=>new Date(Date.now()-ms);
const fp=t=>createHash('sha256').update('synthetic-device-public-key|'+t+'|'+run).digest('hex');   // a synthetic public-key fingerprint only
const ENV='synthetic-dev',PROV='synthetic-provider',PROJ='proj-guard';
// The pinned receipt (observed on a throwaway PostgreSQL container, 001-054 on the slice-H branch). A mismatch prints the differing sections and fails.
const EXPECTED={"roles": {"definer_outside_api": 3, "functions": 22, "api_definer_owned_pinned": 22, "app_writer_executable": 22, "public_execute": 0, "custom_parameter_set": 0, "forced_rls": true, "app_table_privileges": 0, "definer_table_writes": "iam.device_revision:INSERT,iam.enrolled_device:INSERT", "definer_internal": "iam.device_replay_admissible(uuid,text,text,bigint,timestamp with time zone),sas.resource_admission(text),sas.resource_admission(text,text,text,text,timestamp with time zone)", "internal_app_or_public": 0, "device_tables": "iam.device_revision,iam.enrolled_device", "writer_calls_admission": "42501:permission denied for schema sas", "writer_reads_registry": "42501:permission denied for schema sas", "writer_reads_devices": "42501:permission denied for schema iam"}, "registry": {"rows": ["AdoptRequest:MANDATORY:_adopt_request:052", "AssignRoleKey:MANDATORY:assign_role_key:051", "CloseSite:MANDATORY:command_close_site:051", "ConfigureLocation:MANDATORY:configure_location:050", "ConfigureResourcePolicy:CONTROL:request_resource_policy+review_resource_policy+apply_resource_policy:054", "ConsentPlatformSupport:MANDATORY:consent_platform_support:054", "CreateSite:MANDATORY:command_create_site:051", "DefineAttribute:MANDATORY:define_attribute:055", "EnrollDevice:MANDATORY:enroll_device:054", "GrantSupport:MANDATORY:platform_grant_support:054", "IssuePlatformInvoice:MANDATORY:issue_platform_invoice:054", "PauseSite:MANDATORY:command_pause_site:051", "PreviewActivation:MANDATORY:preview_activation:053", "ProvisionBusiness:MANDATORY:provision_business:050", "ProvisionBusinessHierarchy:MANDATORY:provision_business_hierarchy:050", "ProvisionLegalEntity:MANDATORY:provision_legal_entity:050", "ProvisionTenant:MANDATORY:provision_independent_tenant+review_platform_command:054", "PublishLocalePolicy:MANDATORY:publish_locale_policy:050", "PublishPlatformPlan:MANDATORY:publish_platform_plan+review_platform_command:054", "RecordPlatformSettlement:MANDATORY:record_platform_settlement:054", "RegisterCapability:MANDATORY:register_capability:053", "RegisterRoleKey:MANDATORY:register_role_key:051", "RegisterRuleDefinition:MANDATORY:request_method_definition+register_method_definition:053", "RenewPlatformSubscription:MANDATORY:renew_platform_subscription+review_platform_command:054", "RequestAction:MANDATORY:request_action:052", "ResolveEffectiveConfiguration:MANDATORY:resolve_effective_configuration:055", "ResolveScope:MANDATORY:resolve_scope:051", "ResumeSite:MANDATORY:command_resume_site:051", "ResumeTenant:MANDATORY:resume_tenant:054", "ReviewAction:MANDATORY:review_action:052", "ReviewCapabilityRegistration:MANDATORY:review_capability_registration:053", "RevokeDevice:CONTROL:revoke_device:054", "RevokeSupport:CONTROL:platform_revoke_support:054", "SetResourceMode:CONTROL:set_resource_mode:054", "SuspendTenant:CONTROL:suspend_tenant+platform_suspend_tenant:054", "SwitchContext:MANDATORY:switch_context:051", "TransitionActivationLane:MANDATORY:transition_activation_lane+review_platform_command:054", "TransitionBusinessLifecycle:MANDATORY:transition_business_lifecycle:050", "TransitionPlatformSubscription:MANDATORY:transition_platform_subscription:054", "TransitionRequest:MANDATORY:transition_request:052", "WithdrawPlatformSupportConsent:CONTROL:withdraw_platform_support_consent:054"], "calls": {"suspend_tenant": "'SuspendTenant'", "resume_tenant": "'ResumeTenant'", "platform_suspend_tenant": "'SuspendTenant'", "set_resource_mode": "'SetResourceMode'", "request_resource_policy": "'ConfigureResourcePolicy'", "review_resource_policy": "'ConfigureResourcePolicy'", "apply_resource_policy": "'ConfigureResourcePolicy'", "provision_independent_tenant": "'ProvisionTenant'", "publish_platform_plan": "'PublishPlatformPlan'", "issue_platform_invoice": "'IssuePlatformInvoice'", "record_platform_settlement": "'RecordPlatformSettlement'", "renew_platform_subscription": "'RenewPlatformSubscription'", "transition_platform_subscription": "'TransitionPlatformSubscription'", "transition_activation_lane": "'TransitionActivationLane'", "review_platform_command": "p_action", "platform_grant_support": "'GrantSupport'", "platform_revoke_support": "'RevokeSupport'", "consent_platform_support": "'ConsentPlatformSupport'", "withdraw_platform_support_consent": "'WithdrawPlatformSupportConsent'", "enroll_device": "'EnrollDevice'", "revoke_device": "'RevokeDevice'"}, "handlers_consistent": true, "every_writer_listed": true, "unregistered_admitting_writers": [], "status_read_writes_nothing": true, "missing_handlers": [], "update": "23514:action_work_class identity is immutable", "delete": "23514:action_work_class identity is immutable", "bad_class": "23514:new row for relation \"action_work_class\" violates check constraint \"action_work_class_work_class_check\"", "grantable": ["EnrollDevice:NONMONETARY:enroll_device:054:SUPPORTED:false", "RevokeDevice:NONMONETARY:revoke_device:054:SUPPORTED:false"], "grantable_check": {"e": "NONMONETARY", "r": "NONMONETARY"}}, "unarmed": {"binding_fixture": "55000:HELD: platform resource records exist only under synthetic platform trust in an armed database (operational root trust and provider measurement are held)", "mandatory": "ADMIT", "control": "ADMIT", "unregistered": "55000:HELD: resource admission: this action has no registered work class", "null_action": "55000:HELD: resource admission: this action has no registered work class"}, "admission": {"receipt_unbound": "UNAVAILABLE", "unbound_mandatory": "ADMIT", "binding": "OK", "binding_stamped": {"stamped": true, "clock": true}, "second_binding": "23505:duplicate key value violates unique constraint \"resource_project_binding_isolation_marker_id_key\"", "binding_update": "23514:resource_project_binding identity is immutable", "bound_unavailable": "55000:HELD: resource admission: ResumeTenant is MANDATORY work and the resource mode of this deployment holds it", "normal": "NORMAL", "normal_mandatory": "ADMIT", "critical": "CRITICAL", "critical_mandatory": "WARN", "critical_writer": {"outcome": "OK", "warning": "WARNING:resource admission: PublishPlatformPlan proceeds under a resource warning"}, "unavailable": "UNAVAILABLE", "unavailable_mandatory": "55000:HELD: resource admission: ResumeTenant is MANDATORY work and the resource mode of this deployment holds it", "unavailable_control": "ADMIT", "five_argument_reader": {"m": "HELD", "e": "ADMIT", "o": "HELD"}}, "writers": {"suspend_tenant": {"unauthorized": "42501:authority held", "authorized": "23503:tenant_suspension_policy_not_in_force"}, "resume_tenant": {"unauthorized": "42501:platform_authority_not_current", "authorized": "55000:HELD: resource admission: ResumeTenant is MANDATORY work and the resource mode of this deployment holds it"}, "platform_suspend_tenant": {"unauthorized": "42501:platform_authority_not_current", "authorized": "23503:tenant_suspension_policy_not_in_force"}, "set_resource_mode": {"unauthorized": "42501:authority held", "authorized": "23503:resource_budget_receipt_unknown"}, "request_resource_policy": {"unauthorized": "42501:authority held", "authorized": "23514:resource_policy_invalid"}, "review_resource_policy": {"unauthorized": "42501:authority held", "authorized": "23514:review_request_unknown"}, "apply_resource_policy": {"unauthorized": "42501:authority held", "authorized": "23514:review_request_unknown"}, "provision_independent_tenant": {"unauthorized": "42501:platform_authority_not_current", "authorized": "55000:HELD: resource admission: ProvisionTenant is MANDATORY work and the resource mode of this deployment holds it"}, "publish_platform_plan": {"unauthorized": "42501:platform_authority_not_current", "authorized": "55000:HELD: resource admission: PublishPlatformPlan is MANDATORY work and the resource mode of this deployment holds it"}, "issue_platform_invoice": {"unauthorized": "42501:platform_authority_not_current", "authorized": "55000:HELD: resource admission: IssuePlatformInvoice is MANDATORY work and the resource mode of this deployment holds it"}, "record_platform_settlement": {"unauthorized": "42501:platform_authority_not_current", "authorized": "55000:HELD: resource admission: RecordPlatformSettlement is MANDATORY work and the resource mode of this deployment holds it"}, "renew_platform_subscription": {"unauthorized": "42501:platform_authority_not_current", "authorized": "55000:HELD: resource admission: RenewPlatformSubscription is MANDATORY work and the resource mode of this deployment holds it"}, "transition_platform_subscription": {"unauthorized": "42501:authority held", "authorized": "55000:HELD: resource admission: TransitionPlatformSubscription is MANDATORY work and the resource mode of this deployment holds it"}, "transition_activation_lane": {"unauthorized": "42501:platform_authority_not_current", "authorized": "55000:HELD: resource admission: TransitionActivationLane is MANDATORY work and the resource mode of this deployment holds it"}, "review_platform_command": {"unauthorized": "42501:platform_authority_not_current", "authorized": "55000:HELD: resource admission: PublishPlatformPlan is MANDATORY work and the resource mode of this deployment holds it"}, "platform_grant_support": {"unauthorized": "42501:authority held", "authorized": "55000:HELD: resource admission: GrantSupport is MANDATORY work and the resource mode of this deployment holds it"}, "platform_revoke_support": {"unauthorized": "42501:authority held", "authorized": "23503:support_grant_not_in_tenant"}, "consent_platform_support": {"unauthorized": "42501:authority held", "authorized": "55000:HELD: resource admission: ConsentPlatformSupport is MANDATORY work and the resource mode of this deployment holds it"}, "withdraw_platform_support_consent": {"unauthorized": "42501:authority held", "authorized": "23503:platform_support_consent_unknown"}, "nothing_written": 0, "no_review_recorded": 0}, "race": {"suspend_tenant": {"recommendation": "UNAVAILABLE", "waited": false, "outcome": "23503:tenant_suspension_policy_not_in_force"}, "resume_tenant": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: ResumeTenant is MANDATORY work and the resource mode of this deployment holds it"}, "platform_suspend_tenant": {"recommendation": "UNAVAILABLE", "waited": false, "outcome": "23503:tenant_suspension_policy_not_in_force"}, "set_resource_mode": {"recommendation": "UNAVAILABLE", "waited": false, "outcome": "23503:resource_budget_receipt_unknown"}, "request_resource_policy": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "23514:resource_policy_invalid"}, "review_resource_policy": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "23514:review_request_unknown"}, "apply_resource_policy": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "23514:review_request_unknown"}, "provision_independent_tenant": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: ProvisionTenant is MANDATORY work and the resource mode of this deployment holds it"}, "publish_platform_plan": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: PublishPlatformPlan is MANDATORY work and the resource mode of this deployment holds it"}, "issue_platform_invoice": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: IssuePlatformInvoice is MANDATORY work and the resource mode of this deployment holds it"}, "record_platform_settlement": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: RecordPlatformSettlement is MANDATORY work and the resource mode of this deployment holds it"}, "renew_platform_subscription": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: RenewPlatformSubscription is MANDATORY work and the resource mode of this deployment holds it"}, "transition_platform_subscription": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: TransitionPlatformSubscription is MANDATORY work and the resource mode of this deployment holds it"}, "transition_activation_lane": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: TransitionActivationLane is MANDATORY work and the resource mode of this deployment holds it"}, "review_platform_command": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: PublishPlatformPlan is MANDATORY work and the resource mode of this deployment holds it"}, "platform_grant_support": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: GrantSupport is MANDATORY work and the resource mode of this deployment holds it"}, "platform_revoke_support": {"recommendation": "UNAVAILABLE", "waited": false, "outcome": "23503:support_grant_not_in_tenant"}, "consent_platform_support": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: ConsentPlatformSupport is MANDATORY work and the resource mode of this deployment holds it"}, "withdraw_platform_support_consent": {"recommendation": "UNAVAILABLE", "waited": false, "outcome": "23503:platform_support_consent_unknown"}}, "h1": {"enroll": "55000:HELD: provider-signed subject binding is not configured", "revoke": "55000:HELD: provider-signed subject binding is not configured", "revalidate": "55000:HELD: provider-signed subject binding is not configured", "unbound_enroll": "42501:subject is not verified in this transaction", "other_subject": "42501:subject is not verified in this transaction", "nothing_written": 0}, "device": {"enroll": {"state": "ACTIVE", "epoch": 0, "seq": 1, "replayed": false}, "original_receipt": {"replayed": true, "same_device": true, "same_receipt": true, "same_audit": true}, "replay_other_payload": "23505:idempotency_key_reused_with_different_payload", "replay_other_actor": "23505:idempotency_key_reused_by_another_actor", "duplicate_device_key": "23505:device_key_already_enrolled", "duplicate_fingerprint": "23505:device_fingerprint_already_enrolled", "other_principal": "42501:device_enrollment_principal_mismatch", "no_enroll_grant": "42501:authority held", "not_a_member": "42501:authority held", "private_key_material": "23514:device_request_invalid", "uppercase_fingerprint": "23514:device_request_invalid", "bad_device_key": "23514:device_request_invalid", "empty_interval": "23514:device_request_invalid", "backdated": "23514:effective_time_not_live", "future_start": "23514:effective_time_not_live", "no_key": "23514:device_request_invalid", "other_tenant_scope": "42501:authority held", "nothing_written": 1, "enroll_record": {"kind": "ENROLL", "seq": 1, "replay_epoch": 0, "device_version": 1, "contract_version": "CR-B02-054/device/v1", "queue_disposition": null, "remote_wipe": null, "receipt_state": "RECORDED", "action_key": "EnrollDevice", "receipt_bound": true, "audit_action": "EnrollDevice", "subject_table": "iam.enrolled_device"}, "enroll_row": {"state": "ACTIVE", "version": 1, "own": true, "member": true, "root": true, "revoked_at": null}, "revalidate": {"epoch": 0, "refreshed": false, "receipt": true, "offline": "NONE"}, "wrong_fingerprint": "42501:device_not_current", "wrong_principal": "42501:device_not_current", "wrong_tenant": "42501:device_not_current", "unknown_device": "42501:device_not_current", "future_epoch": "23514:device_replay_epoch_unknown", "other_tenant_same_key": {"state": "ACTIVE", "epoch": 0, "seq": 1, "replayed": false}, "cross_tenant_fingerprint": "42501:device_not_current", "second_device": {"state": "ACTIVE", "epoch": 0, "seq": 2, "replayed": false}, "short_lived": {"state": "ACTIVE", "epoch": 0, "seq": 1, "replayed": false}, "no_offline_permission": {"grants_unchanged": true, "member_still_denied": "42501:authority held"}, "revoke_no_grant": "42501:authority held", "revoke_other_tenant_actor": "23503:device_not_in_tenant", "revoke_unknown": "23503:device_not_in_tenant", "revoke_no_reason": "23514:device_revocation_reason_required", "revoke_backdated": "23514:effective_time_not_live", "revoke": {"state": "REVOKED", "epoch": 1, "queue": "PRESERVED_FOR_REVIEW", "remote_wipe": "NOT_CLAIMED", "replayed": false, "subject": true}, "revoke_replay": {"replayed": true, "same_receipt": true}, "revoke_again": "23514:device_already_revoked", "revoked_row": {"state": "REVOKED", "version": 2, "revoked": true}, "revoked_revalidate": "42501:device_not_current", "online_refresh": {"epoch": 1, "refreshed": true, "offline": "NONE"}, "replay_predicate": {"revoked_key": false, "stale_epoch": false, "current_epoch": true, "wrong_fingerprint": false, "other_tenant": false}, "expired": {"revalidate": "42501:device_not_current", "predicate": false}, "reenroll_revoked_key": "23505:device_key_already_enrolled", "reenroll_revoked_fingerprint": "23505:device_fingerprint_already_enrolled", "recovery": {"state": "ACTIVE", "epoch": 1, "seq": 4, "replayed": false}, "direct_device_insert": "55000:HELD: an enrolled device is produced and revoked only by api.enroll_device and api.revoke_device", "direct_revoke": "55000:HELD: an enrolled device is produced and revoked only by api.enroll_device and api.revoke_device", "retarget": "55000:HELD: an enrolled device is produced and revoked only by api.enroll_device and api.revoke_device", "delete_device": "23514:enrolled_device identity is immutable", "revision_update": "23514:device_revision identity is immutable", "revision_insert": "55000:HELD: a device revision is produced only by api.enroll_device and api.revoke_device", "definer_cannot_retarget": "42501:permission denied for table enrolled_device", "revisions": ["ENROLL:1:0", "ENROLL:2:0", "REVOKE:3:1", "ENROLL:4:1"], "audit_chain": {"ok": true, "length": 5}, "receipts": ["EnrollDevice:RECORDED:4", "RevokeDevice:RECORDED:1"], "b03_replay_envelope": 0, "unavailable": {"enroll_unauthorized": "42501:authority held", "enroll": "55000:HELD: resource admission: EnrollDevice is MANDATORY work and the resource mode of this deployment holds it", "revoke": {"state": "REVOKED", "epoch": 2, "replayed": false}}}, "device_race": {"enroll_admission": {"recommendation": "UNAVAILABLE", "waited": true, "outcome": "55000:HELD: resource admission: EnrollDevice is MANDATORY work and the resource mode of this deployment holds it"}, "revoke_admission": {"recommendation": "UNAVAILABLE", "waited": false, "outcome": "23503:device_not_in_tenant"}, "same_key": {"outcomes": ["23505:device_key_already_enrolled", "ACTIVE"], "rows": 1}, "revoke_vs_revalidate": {"revalidation_waited": true, "revalidation": "42501:device_not_current", "revoke": "REVOKED"}}, "held": {"q1_tenant_admin_suspension_not_grantable": "23514:action_not_grantable: held", "q2_resume_review_independence_guard": true, "q3_set_resource_mode_has_no_review": 6, "f5_owned_tenant_hold": true, "f5_lifecycle_basis": "CHECK ((basis = ANY (ARRAY['COMMERCIAL'::text, 'TENANT_ADMINISTRATOR'::text])))"}};

// ---- H1 binding: none until a SYNTHETIC ES256 key is pinned (h1 section); every api call goes through as() so it binds once a key exists
let signKey=null;const ISS='https://synthetic-idp.invalid/auth/v1',AUD='authenticated',KID='gd-'+run;
const token=async k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience(AUD).setSubject(S(k)).setIssuedAt().setExpirationTime('5m').sign(signKey);
const as=(k,f,conn=w)=>conn.begin(async tx=>{if(signKey)await tx`SELECT * FROM api.bind_subject(${await token(k)})`;return f(tx);});
const one=r=>r[0];

try {
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
if(pre)throw new Error('this suite needs a fresh, unarmed database');
await seedPlan(admin,P,PLAN);
const A=await world(admin,P,PLAN,'gd-a',['owner','nobody','sec','devA','devB','devC']);
const B=await world(admin,P,PLAN,'gd-b',['devA','outsider']);
for(const a of ['SuspendTenant','TransitionPlatformSubscription','GrantSupport'])await A.grant('owner',a);
for(const k of ['devA','devB','devC'])await A.grant(k,'EnrollDevice');
await A.grant('sec','RevokeDevice');
await B.grant('devA','EnrollDevice');await B.grant('outsider','RevokeDevice');

// ================================================================= roles =================================================================
const WRITERS=['suspend_tenant','resume_tenant','platform_suspend_tenant','set_resource_mode','request_resource_policy','review_resource_policy',
  'apply_resource_policy','provision_independent_tenant','publish_platform_plan','issue_platform_invoice','record_platform_settlement',
  'renew_platform_subscription','transition_platform_subscription','transition_activation_lane','review_platform_command','platform_grant_support',
  'platform_revoke_support','consent_platform_support','withdraw_platform_support_consent'];
const DEVICE_FNS=['enroll_device','revoke_device','revalidate_device'];
const NEW_TABLES=['sas.action_work_class','sas.resource_project_binding','iam.enrolled_device','iam.device_revision'];
{
  const [r]=await admin`WITH f AS (SELECT p.oid,p.proname,p.prosecdef,p.proconfig,p.proacl,pg_get_userbyid(p.proowner) owner FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='api' AND p.proname=ANY(${[...WRITERS,...DEVICE_FNS]}::text[]))
    SELECT (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname<>'api') AS definer_outside_api,
      (SELECT count(*)::int FROM f) AS functions,
      (SELECT count(*)::int FROM f WHERE prosecdef AND owner='c10_definer' AND proconfig::text LIKE '%search_path=pg_catalog, pg_temp%') AS api_definer_owned_pinned,
      (SELECT count(*)::int FROM f WHERE has_function_privilege('c10_app_writer',oid,'EXECUTE')) AS app_writer_executable,
      (SELECT count(*)::int FROM f WHERE proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee=0)) AS public_execute,
      (SELECT count(*)::int FROM f WHERE proconfig::text LIKE '%c10.%') AS custom_parameter_set,
      (SELECT bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class WHERE oid=ANY(${NEW_TABLES}::regclass[])) AS forced_rls,
      (SELECT count(*)::int FROM unnest(${NEW_TABLES}::text[]) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) k
        WHERE has_table_privilege('c10_app_writer',t,k) OR has_table_privilege('c10_app_reader',t,k)) AS app_table_privileges,
      (SELECT string_agg(t||':'||k,',' ORDER BY t,k) FROM unnest(${NEW_TABLES}::text[]) t, unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) k
        WHERE has_table_privilege('c10_definer',t,k)) AS definer_table_writes,
      (SELECT string_agg(p.oid::regprocedure::text,',' ORDER BY p.oid::regprocedure::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname IN ('sas','iam') AND p.proname IN ('resource_admission','device_replay_admissible') AND has_function_privilege('c10_definer',p.oid,'EXECUTE')) AS definer_internal,
      (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('sas','iam') AND p.proname IN ('resource_admission','device_replay_admissible')
        AND (has_function_privilege('c10_app_writer',p.oid,'EXECUTE') OR has_function_privilege('c10_app_reader',p.oid,'EXECUTE')
             OR p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee=0))) AS internal_app_or_public,
      (SELECT string_agg(n.nspname||'.'||c.relname,',' ORDER BY n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind='r' AND (c.relname LIKE '%device%')) AS device_tables`;
  results.roles={...r,
    writer_calls_admission:await refusal(()=>w`SELECT sas.resource_admission('SuspendTenant')`),
    writer_reads_registry:await refusal(()=>w`SELECT 1 FROM sas.action_work_class`),
    writer_reads_devices:await refusal(()=>w`SELECT 1 FROM iam.enrolled_device`)};
}

// ================================================================= registry ==============================================================
{
  const rows=await admin`SELECT action_key,work_class,handlers,handler_migration FROM sas.action_work_class ORDER BY action_key`;
  const STATUS_READS=['resource_mode_status','ui_resource_mode','ui_attribute_schemas'];
  const calls={};
  for(const f of [...WRITERS,'enroll_device','revoke_device']){
    const [{src}]=await admin`SELECT p.prosrc src FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname=${f}`;
    const m=[...src.matchAll(/sas\.resource_admission\(([^)]*)\)/g)].map(x=>x[1]);
    calls[f]=m.join('|');
  }
  // every handler named by the registry calls the admission with that row's key (review_platform_command with the reviewed action)
  // rows of earlier slices (K-5: B 050, E 052) record a class only; their writers call the 046 reader and are checked by their own suites
  const listed=rows.filter(r=>r.handler_migration==='054').flatMap(r=>r.handlers.map(h=>[h,r.action_key]));
  results.registry={
    rows:rows.filter(r=>r.handler_migration<'058').map(r=>`${r.action_key}:${r.work_class}:${r.handlers.join('+')}:${r.handler_migration}`),
    calls,
    handlers_consistent:listed.every(([h,k])=>calls[h]===`'${k}'`||(h==='review_platform_command'&&calls[h]==='p_action')),
    every_writer_listed:[...WRITERS,'enroll_device','revoke_device'].every(f=>listed.some(([h])=>h===f)),
    // H-SF-05 (K-5): every api function in this database that calls the resource admission has a registry row (any slice), and every
    // handler a row names exists; a writer of a later slice that is merged without its row fails here
    // (api.resource_mode_status, 046, is a status read that reports each class's admission and admits nothing; status_read_writes_nothing
    // keeps that exclusion honest). Detection: any spacing or quoting of the call in a plpgsql body, or a recorded dependency (SQL bodies)
    unregistered_admitting_writers:(await admin`SELECT DISTINCT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='api' AND (p.prosrc ~* 'resource_admission"?[[:space:]]*[(]'
          OR p.oid IN (SELECT d.objid FROM pg_depend d JOIN pg_proc r ON r.oid=d.refobjid JOIN pg_namespace rn ON rn.oid=r.pronamespace
                       WHERE d.classid='pg_proc'::regclass AND rn.nspname='sas' AND r.proname='resource_admission')) ORDER BY 1`)
      .map(r=>r.proname).filter(f=>!STATUS_READS.includes(f)&&!rows.some(r=>r.handlers.includes(f))),
    // Lead integration Q02b: the excluded status reads are 046 api.resource_mode_status and the UI reads 068 api.ui_resource_mode (the
    // member view of the same status, 5-argument reader only) and 069 api.ui_attribute_schemas (the read is admitted under the 055
    // resolver's own registered class, ResolveEffectiveConfiguration). The flag holds only if every one of them exists, writes nothing, and
    // calls the admission solely as the 5-argument reader or with a quoted action key that has a registry row.
    status_read_writes_nothing:(await admin`SELECT p.proname, p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='api' AND p.proname=ANY(${STATUS_READS}) AND p.prosrc !~* '[[:<:]](insert|update|delete|truncate|merge)[[:>:]]'`)
      .filter(r=>[...r.prosrc.matchAll(/resource_admission"?\s*\(([^)]*)\)/gi)].every(([,a])=>a.split(',').length===5||
        rows.some(x=>`'${x.action_key}'`===a.trim()))).length===STATUS_READS.length,
    missing_handlers:(await Promise.all(rows.flatMap(r=>r.handlers).map(async h=>(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname=${h}`)[0].n?null:h))).filter(Boolean),
    update:await refusal(()=>admin`UPDATE sas.action_work_class SET work_class='CONTROL' WHERE action_key='ResumeTenant'`),
    delete:await refusal(()=>admin`DELETE FROM sas.action_work_class WHERE action_key='ResumeTenant'`),
    bad_class:await refusal(()=>admin`INSERT INTO sas.action_work_class VALUES ('X','THROTTLE','{x}','054','x')`),
    grantable:(await admin`SELECT action_key||':'||subject_kind||':'||handler||':'||handler_migration||':'||state||':'||first_owner_default AS r FROM iam.grantable_action
      WHERE action_key IN ('EnrollDevice','RevokeDevice') ORDER BY action_key`).map(r=>r.r),
    grantable_check:(await admin`SELECT iam.grantable_action_check(${A.T}::uuid,'EnrollDevice') e, iam.grantable_action_check(${A.T}::uuid,'RevokeDevice') r`)[0]};
}

// ================================================================= unarmed ===============================================================
results.unarmed={
  binding_fixture:await refusal(()=>admin`INSERT INTO sas.resource_project_binding (id,environment,provider,project_ref,isolation_marker_id,recorded_at)
    VALUES (${uuid()},${ENV},${PROV},${PROJ},NULL,now())`),
  mandatory:(await admin`SELECT sas.resource_admission('ResumeTenant') d`)[0].d,
  control:(await admin`SELECT sas.resource_admission('SetResourceMode') d`)[0].d,
  unregistered:await refusal(()=>admin`SELECT sas.resource_admission('NoSuchAction')`),
  null_action:await refusal(()=>admin`SELECT sas.resource_admission(NULL::text)`)};

// ================================================================= arm, synthetic platform authority, policy ============================
const marker=await provisionIsolation(admin,database);
const root=await syntheticRoot(admin);
for(const [k,c,t] of [['planPub','PublishPlatformPlan'],['inv','IssuePlatformInvoice'],['settle','RecordPlatformSettlement'],['renew','RenewPlatformSubscription'],
  ['laneOp','TransitionActivationLane'],['planRev','ReviewPlatformPlan'],['prov','ProvisionTenant'],['psusp','SuspendTenant'],['pres','ResumeTenant',A.T],
  ['plat','GrantSupport',A.T],['plat','RevokeSupport',A.T],['cfg','ConfigureResourcePolicy'],['rev1','ReviewAction'],['rev2','ReviewAction'],
  ['setter','SetResourceMode'],['evaluator','EvaluateResourceBudget']])
  await platformGrant(admin,root,{principal:P[k],capability:c,tenant:t??null});
let nk=0;const key=t=>`gd-${t}-${++nk}`;
const request=(who,o={})=>as(who,tx=>tx`SELECT * FROM api.request_resource_policy(${S(who)},${o.warn??60},${o.restrict??80},${o.critical??90},${o.age??60},${o.reviewers??2},
  ${new Date(Date.now()+HOUR)},${key('req')})`).then(one);
const review=(who,req)=>as(who,tx=>tx`SELECT * FROM api.review_resource_policy(${S(who)},${req},'APPROVE','reviewed')`).then(one);
const apply=(who,req)=>as(who,tx=>tx`SELECT * FROM api.apply_resource_policy(${S(who)},${req})`).then(one);
const evidence=async()=>{const id=uuid(),b=Buffer.from(JSON.stringify({project:PROJ,fixture:uuid()}));
  await admin`INSERT INTO sas.resource_measurement_evidence (id,environment,provider,project_ref,content_hash,media_type,object_bytes,isolation_marker_id,recorded_at)
    VALUES (${id},${ENV},${PROV},${PROJ},${createHash('sha256').update(b).digest('hex')},'application/json',${b},NULL,now())`;return id;};
// one storage metric; usage relative to a quota of 100 (60/80/90 thresholds): 10 NORMAL, 95 CRITICAL, 100 = at the quota UNAVAILABLE
const evaluateIn=async(tx,usage)=>{const at=ago(1000),ref=await evidence();
  const mx=[{metric_key:'storage',measurement_status:'MEASURED',unit:'bytes',window_start:new Date(at.getTime()-30*MIN).toISOString(),
    window_end:new Date(at.getTime()-500).toISOString(),evidence_ref:ref,usage:String(usage),quota:'100'}];
  return tx`SELECT * FROM api.evaluate_resource_budget(${S('evaluator')},${ENV},${PROV},${PROJ},${at},${tx.json(mx)},${key('eval')})`.then(one);};
const evaluate=usage=>as('evaluator',tx=>evaluateIn(tx,usage));
const rq=await request('cfg');await review('rev1',rq.request_id);await review('rev2',rq.request_id);await apply('cfg',rq.request_id);
const adm=async a=>(await admin`SELECT sas.resource_admission(${a}::text) d`)[0].d;

// ================================================================= admission =============================================================
{
  const ad={};
  ad.receipt_unbound=(await evaluate(100)).resource_mode;                 // a receipt exists, but no project is bound to this deployment yet
  ad.unbound_mandatory=await adm('ResumeTenant');
  ad.binding=(await refusal(()=>admin`INSERT INTO sas.resource_project_binding (id,environment,provider,project_ref,isolation_marker_id,recorded_at)
    VALUES (${uuid()},${ENV},${PROV},${PROJ},NULL,'2000-01-01')`));
  const [b]=await admin`SELECT isolation_marker_id=${marker} stamped, recorded_at>now()-interval '1 minute' clock FROM sas.resource_project_binding`;
  ad.binding_stamped=b;
  ad.second_binding=await refusal(()=>admin`INSERT INTO sas.resource_project_binding (id,environment,provider,project_ref,isolation_marker_id,recorded_at)
    VALUES (${uuid()},${ENV},${PROV},'proj-other',NULL,now())`);
  ad.binding_update=await refusal(()=>admin`UPDATE sas.resource_project_binding SET project_ref='proj-other'`);
  ad.bound_unavailable=await refusal(()=>admin`SELECT sas.resource_admission('ResumeTenant')`);
  ad.normal=(await evaluate(10)).resource_mode;
  ad.normal_mandatory=await adm('ResumeTenant');
  ad.critical=(await evaluate(95)).resource_mode;
  ad.critical_mandatory=await adm('ResumeTenant');
  // a MANDATORY writer under CRITICAL proceeds with a warning (review_platform_command records its review)
  notices.length=0;
  const rv=await refusal(()=>as('planRev',tx=>tx`SELECT * FROM api.review_platform_command(${S('planRev')},'PublishPlatformPlan',${'a'.repeat(64)},'APPROVE','synthetic',${new Date(Date.now()+HOUR)})`));
  ad.critical_writer={outcome:rv,warning:notices.filter(n=>n.startsWith('WARNING:')).join('|')};
  ad.unavailable=(await evaluate(100)).resource_mode;
  ad.unavailable_mandatory=await refusal(()=>admin`SELECT sas.resource_admission('ResumeTenant')`);
  ad.unavailable_control=await adm('SetResourceMode');
  ad.five_argument_reader=(await admin`SELECT sas.resource_admission(${ENV},${PROV},${PROJ},'MANDATORY',clock_timestamp()) m,
    sas.resource_admission(${ENV},${PROV},${PROJ},'EXPORT',clock_timestamp()) e, sas.resource_admission(${ENV},${PROV},${PROJ},'OPTIONAL',clock_timestamp()) o`)[0];
  results.admission=ad;
}

// ================================================================= writers (UNAVAILABLE in force) =======================================
const later=()=>new Date(Date.now()+HOUR);
const live=()=>ago(300);
const CALLS={
  publish_platform_plan:(k,c)=>as(k,tx=>tx`SELECT * FROM api.publish_platform_plan(${S(k)},'gd-plan','1',${['cap.alpha']}::text[],'FREE','0','XTS',${live()},${uuid()},'NONE','FIXED_TERM','NO_PAYABLE',${key('plan')})`,c),
  issue_platform_invoice:(k,c)=>as(k,tx=>tx`SELECT * FROM api.issue_platform_invoice(${S(k)},${A.T},${uuid()},${ago(DAY)},${ago(0)},'inv-1',${uuid()},${uuid()},${uuid()})`,c),
  record_platform_settlement:(k,c)=>as(k,tx=>tx`SELECT * FROM api.record_platform_settlement(${S(k)},${A.T},${uuid()},'1','XTS','VERIFIED_RECEIPT',${uuid()},'src-1',${uuid()},${uuid()},'CASH',NULL)`,c),
  renew_platform_subscription:(k,c)=>as(k,tx=>tx`SELECT * FROM api.renew_platform_subscription(${S(k)},${A.T},${uuid()},${uuid()},${new Date(Date.now()+30*DAY)},1,${uuid()},${key('renew')})`,c),
  transition_platform_subscription:(k,c)=>as(k,tx=>tx`SELECT * FROM api.transition_platform_subscription(${S(k)},${A.T},${A.R},${uuid()},'SUSPEND',${uuid()},${live()},${new Date(Date.now()+30*DAY)},${uuid()},${uuid()},1,NULL,NULL,${key('sub')})`,c),
  transition_activation_lane:(k,c)=>as(k,tx=>tx`SELECT * FROM api.transition_activation_lane(${S(k)},'COMMERCIAL_BILLING','ACTIVE',0,${uuid()},${key('lane')})`,c),
  review_platform_command:(k,c)=>as(k,tx=>tx`SELECT * FROM api.review_platform_command(${S(k)},'PublishPlatformPlan',${'b'.repeat(64)},'APPROVE','synthetic',${later()})`,c),
  provision_independent_tenant:(k,c)=>as(k,tx=>tx`SELECT * FROM api.provision_independent_tenant(${S(k)},${B.T},${uuid()},${uuid()},${key('prov')})`,c),
  suspend_tenant:(k,c)=>as(k,tx=>tx`SELECT * FROM api.suspend_tenant(${S(k)},${A.T},${A.R},'synthetic',${live()},${uuid()},NULL,${key('susp')})`,c),
  platform_suspend_tenant:(k,c)=>as(k,tx=>tx`SELECT * FROM api.platform_suspend_tenant(${S(k)},${A.T},'synthetic',${live()},${uuid()},NULL,${key('psusp')})`,c),
  resume_tenant:(k,c)=>as(k,tx=>tx`SELECT * FROM api.resume_tenant(${S(k)},${A.T},${live()},${uuid()},${[uuid()]}::uuid[],1,${key('res')})`,c),
  set_resource_mode:(k,c)=>as(k,tx=>tx`SELECT * FROM api.set_resource_mode(${S(k)},${uuid()},'UNAVAILABLE','synthetic',0,${key('mode')})`,c),
  request_resource_policy:(k,c)=>as(k,tx=>tx`SELECT * FROM api.request_resource_policy(${S(k)},90,80,70,60,2,${later()},${key('req')})`,c),
  review_resource_policy:(k,c)=>as(k,tx=>tx`SELECT * FROM api.review_resource_policy(${S(k)},${uuid()},'APPROVE','synthetic')`,c),
  apply_resource_policy:(k,c)=>as(k,tx=>tx`SELECT * FROM api.apply_resource_policy(${S(k)},${uuid()})`,c),
  platform_grant_support:(k,c)=>as(k,tx=>tx`SELECT * FROM api.platform_grant_support(${S(k)},${A.T},${P.outsider},${A.R},${later()},${uuid()},${key('pgs')})`,c),
  platform_revoke_support:(k,c)=>as(k,tx=>tx`SELECT * FROM api.platform_revoke_support(${S(k)},${A.T},${uuid()},'synthetic',${key('prs')})`,c),
  consent_platform_support:(k,c)=>as(k,tx=>tx`SELECT * FROM api.consent_platform_support(${S(k)},${A.T},${A.R},${P.outsider},${A.R},${later()},${uuid()},${key('cps')})`,c),
  withdraw_platform_support_consent:(k,c)=>as(k,tx=>tx`SELECT * FROM api.withdraw_platform_support_consent(${S(k)},${A.T},${A.R},${uuid()},'synthetic')`,c)};
const WHO={publish_platform_plan:'planPub',issue_platform_invoice:'inv',record_platform_settlement:'settle',renew_platform_subscription:'renew',
  transition_platform_subscription:'owner',transition_activation_lane:'laneOp',review_platform_command:'planRev',provision_independent_tenant:'prov',
  suspend_tenant:'owner',platform_suspend_tenant:'psusp',resume_tenant:'pres',set_resource_mode:'setter',request_resource_policy:'cfg',
  review_resource_policy:'rev1',apply_resource_policy:'cfg',platform_grant_support:'plat',platform_revoke_support:'plat',consent_platform_support:'owner',
  withdraw_platform_support_consent:'owner'};
const effects=async()=>(await admin`SELECT (SELECT count(*) FROM sas.plan_publication)+(SELECT count(*) FROM sas.platform_subscription_renewal)
  +(SELECT count(*) FROM sas.synthetic_lane_transition)+(SELECT count(*) FROM sas.independent_provisioning)+(SELECT count(*) FROM sas.tenant_lifecycle)
  +(SELECT count(*) FROM sas.support_grant)+(SELECT count(*) FROM sas.platform_support_consent)+(SELECT count(*) FROM sas.subscription_transition) n`)[0].n;
{
  const wr={},before=await effects();
  const reviewsBefore=(await admin`SELECT count(*)::int n FROM sas.platform_command_review`)[0].n;
  for(const f of WRITERS)wr[f]={unauthorized:await refusal(()=>CALLS[f]('nobody')),authorized:await refusal(()=>CALLS[f](WHO[f]))};
  results.writers={...wr,nothing_written:Number(await effects())-Number(before),
    no_review_recorded:(await admin`SELECT count(*)::int n FROM sas.platform_command_review`)[0].n-reviewsBefore};
}

// ================================================================= race (one per writer) ================================================
// An evaluation that brings usage to the quota (UNAVAILABLE) is in flight on another session and commits after ~900 ms. The writer starts
// 250 ms in: a MANDATORY writer waits on the project's evaluation lock (K-4 step 4) and is then HELD; CONTROL work is not throttled.
const race=async(call)=>{
  const ev=as('evaluator',async tx=>{const r=await evaluateIn(tx,100);await sleep(900);return r.resource_mode;},w2);
  await sleep(250);const t0=Date.now();
  const outcome=await refusal(call);const waited=Date.now()-t0>=450;
  const rec=await ev;await evaluate(10);           // back to NORMAL for the next race
  return {recommendation:rec,waited,outcome};};
results.race={};
for(const f of WRITERS)results.race[f]=await race(()=>CALLS[f](WHO[f]));

// ================================================================= h1 ====================================================================
const enroll=(k,X,o={},conn)=>as(k,tx=>tx`SELECT * FROM api.enroll_device(${S(k)},${X.T},${o.scope??X.R},${o.principal??P[k]},${o.device},${o.fp},
  ${o.from??live()},${o.to??new Date(Date.now()+DAY)},${o.key})`,conn).then(one);
const revoke=(k,X,id,o={},conn)=>as(k,tx=>tx`SELECT * FROM api.revoke_device(${S(k)},${X.T},${o.scope??X.R},${id},${'reason' in o?o.reason:'lost device'},
  ${o.at??live()},${o.key})`,conn).then(one);
const revalidate=(k,X,device,f,epoch,conn)=>as(k,tx=>tx`SELECT * FROM api.revalidate_device(${S(k)},${X.T},${device},${f},${epoch})`,conn).then(one);
results.h1={
  enroll:await refusal(()=>enroll('devA',A,{device:'dev-h1',fp:fp('h1'),key:'gd-h1-e'})),
  revoke:await refusal(()=>revoke('sec',A,uuid(),{key:'gd-h1-r'})),
  revalidate:await refusal(()=>revalidate('devA',A,'dev-h1',fp('h1'),0))};
{
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});const j=publicKey.export({format:'jwk'});
  await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y) VALUES (${ISS},${AUD},${KID},'ES256',${Buffer.from(j.x,'base64url')},${Buffer.from(j.y,'base64url')})`;
  signKey=await importJWK({...privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
}
results.h1.unbound_enroll=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.enroll_device(${S('devA')},${A.T},${A.R},${P.devA},'dev-h1',${fp('h1')},${live()},${new Date(Date.now()+DAY)},'gd-h1-u')`));
results.h1.other_subject=await refusal(()=>w.begin(async tx=>{await tx`SELECT * FROM api.bind_subject(${await token('devB')})`;
  return tx`SELECT * FROM api.enroll_device(${S('devA')},${A.T},${A.R},${P.devA},'dev-h1',${fp('h1')},${live()},${new Date(Date.now()+DAY)},'gd-h1-o')`;}));
results.h1.nothing_written=(await admin`SELECT count(*)::int n FROM iam.enrolled_device`)[0].n;

// ================================================================= device ================================================================
const shape=r=>r&&{state:r.state,epoch:Number(r.replay_epoch),seq:r.revision_seq===undefined?undefined:Number(r.revision_seq),replayed:r.replayed};
const admissible=async(X,device,f,epoch)=>(await admin`SELECT iam.device_replay_admissible(${X.T}::uuid,${device}::text,${f}::text,${epoch}::bigint,clock_timestamp()) ok`)[0].ok;
const dv={};
{
  const grantsBefore=(await admin`SELECT count(*)::int n FROM iam.authority_grant`)[0].n;
  const E1={device:'dev-a1',fp:fp('a1'),key:'gd-e-a1'};
  const e1=await enroll('devA',A,E1);
  dv.enroll=shape(e1);
  // replay with the SAME payload (the exact request, including valid_from/valid_to) returns the original receipt
  const rows=(await admin`SELECT d.valid_from,d.valid_to FROM iam.enrolled_device d WHERE d.id=${e1.device_id}`)[0];
  const again=await enroll('devA',A,{...E1,from:rows.valid_from,to:rows.valid_to});
  dv.original_receipt={replayed:again.replayed,same_device:again.device_id===e1.device_id,same_receipt:again.command_receipt_id===e1.command_receipt_id,
    same_audit:Number(again.audit_seq)===Number(e1.audit_seq)};
  dv.replay_other_payload=await refusal(()=>enroll('devA',A,{...E1,fp:fp('a1x'),from:rows.valid_from,to:rows.valid_to}));
  dv.replay_other_actor=await refusal(()=>enroll('devB',A,{...E1,device:'dev-b-x',fp:fp('b-x'),principal:P.devB}));
  dv.duplicate_device_key=await refusal(()=>enroll('devB',A,{device:'dev-a1',fp:fp('b1'),key:'gd-e-b1-dup'}));
  dv.duplicate_fingerprint=await refusal(()=>enroll('devB',A,{device:'dev-b1',fp:fp('a1'),key:'gd-e-b1-fp'}));
  dv.other_principal=await refusal(()=>enroll('devA',A,{device:'dev-x1',fp:fp('x1'),principal:P.devB,key:'gd-e-x1'}));
  dv.no_enroll_grant=await refusal(()=>enroll('nobody',A,{device:'dev-n1',fp:fp('n1'),key:'gd-e-n1'}));
  dv.not_a_member=await refusal(()=>enroll('outsider',A,{device:'dev-o1',fp:fp('o1'),key:'gd-e-o1'}));
  dv.private_key_material=await refusal(()=>enroll('devB',A,{device:'dev-pk',fp:'-----BEGIN PRIVATE KEY-----MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg',key:'gd-e-pk'}));
  dv.uppercase_fingerprint=await refusal(()=>enroll('devB',A,{device:'dev-uc',fp:fp('uc').toUpperCase(),key:'gd-e-uc'}));
  dv.bad_device_key=await refusal(()=>enroll('devB',A,{device:'dev key with spaces',fp:fp('sp'),key:'gd-e-sp'}));
  dv.empty_interval=await refusal(()=>{const t=live();return enroll('devB',A,{device:'dev-iv',fp:fp('iv'),from:t,to:t,key:'gd-e-iv'});});
  dv.backdated=await refusal(()=>enroll('devB',A,{device:'dev-bd',fp:fp('bd'),from:ago(HOUR),key:'gd-e-bd'}));
  dv.future_start=await refusal(()=>enroll('devB',A,{device:'dev-fs',fp:fp('fs'),from:new Date(Date.now()+HOUR),key:'gd-e-fs'}));
  dv.no_key=await refusal(()=>enroll('devB',A,{device:'dev-nk',fp:fp('nk'),key:null}));
  dv.other_tenant_scope=await refusal(()=>enroll('devB',A,{device:'dev-sc',fp:fp('sc'),scope:B.R,key:'gd-e-sc'}));
  dv.nothing_written=(await admin`SELECT count(*)::int n FROM iam.enrolled_device`)[0].n;
  // the revision, the receipt and the audit record of the enrollment
  const [rv]=await admin`SELECT r.kind,r.seq,r.replay_epoch,r.device_version,r.contract_version,r.queue_disposition,r.remote_wipe,c.state receipt_state,c.action_key,
      c.result_projection->>'device_id'=${e1.device_id}::text receipt_bound, a.action_key audit_action, a.subject_table
    FROM iam.device_revision r JOIN ops.command_receipt c ON (c.tenant_id,c.id)=(r.tenant_id,r.command_receipt_id)
    JOIN aud.audit_record a ON (a.tenant_id,a.subject_id,a.action_key)=(r.tenant_id,r.device_id,'EnrollDevice') WHERE r.device_id=${e1.device_id}`;
  dv.enroll_record={...rv,seq:Number(rv.seq),replay_epoch:Number(rv.replay_epoch),device_version:Number(rv.device_version)};
  const [d1]=await admin`SELECT state,version,principal_id=${P.devA} own,membership_id=${A.m.devA} member,scope_id=${A.R} root,revoked_at FROM iam.enrolled_device WHERE id=${e1.device_id}`;
  dv.enroll_row={...d1,version:Number(d1.version)};
  // online revalidation (the owner of the key, with the key's fingerprint): current epoch, the original enrollment receipt, no offline permission
  const r1=await revalidate('devA',A,'dev-a1',fp('a1'),0);
  dv.revalidate={epoch:Number(r1.replay_epoch),refreshed:r1.epoch_refreshed,receipt:r1.enrollment_receipt_id===e1.command_receipt_id,offline:r1.offline_permissions};
  dv.wrong_fingerprint=await refusal(()=>revalidate('devA',A,'dev-a1',fp('zz'),0));
  dv.wrong_principal=await refusal(()=>revalidate('devB',A,'dev-a1',fp('a1'),0));
  dv.wrong_tenant=await refusal(()=>revalidate('devA',B,'dev-a1',fp('a1'),0));
  dv.unknown_device=await refusal(()=>revalidate('devA',A,'dev-none',fp('a1'),0));
  dv.future_epoch=await refusal(()=>revalidate('devA',A,'dev-a1',fp('a1'),7));
  // the same device key in another tenant is another device (tenant/principal binding): devA enrolls 'dev-a1' in B with another key
  dv.other_tenant_same_key=shape(await enroll('devA',B,{device:'dev-a1',fp:fp('a1-b'),key:'gd-e-a1b'}));
  dv.cross_tenant_fingerprint=await refusal(()=>revalidate('devA',B,'dev-a1',fp('a1'),0));
  // a second device of the same principal, and an expiring one
  const e2=await enroll('devA',A,{device:'dev-a2',fp:fp('a2'),key:'gd-e-a2'});
  dv.second_device=shape(e2);
  const e3=await enroll('devC',A,{device:'dev-c1',fp:fp('c1'),to:new Date(Date.now()+1500),key:'gd-e-c1'});
  dv.short_lived=shape(e3);
  dv.no_offline_permission={grants_unchanged:(await admin`SELECT count(*)::int n FROM iam.authority_grant`)[0].n===grantsBefore,
    member_still_denied:await refusal(()=>as('devA',tx=>tx`SELECT * FROM api.authorize(${S('devA')},${A.T}::uuid,${A.R}::uuid,'approval_settings.read')`))};
  // revoke (security owner): lost device; queue preserved for review; no remote-wipe claim; replay epoch advances for the principal
  dv.revoke_no_grant=await refusal(()=>revoke('devB',A,e1.device_id,{key:'gd-r-nog'}));
  dv.revoke_other_tenant_actor=await refusal(()=>revoke('outsider',B,e1.device_id,{key:'gd-r-ot'}));
  dv.revoke_unknown=await refusal(()=>revoke('sec',A,uuid(),{key:'gd-r-unk'}));
  dv.revoke_no_reason=await refusal(()=>revoke('sec',A,e1.device_id,{reason:'  ',key:'gd-r-nr'}));
  dv.revoke_backdated=await refusal(()=>revoke('sec',A,e1.device_id,{at:ago(HOUR),key:'gd-r-bd'}));
  const at=live();
  const r=await revoke('sec',A,e1.device_id,{at,key:'gd-r-a1',reason:'lost device'});
  dv.revoke={state:r.state,epoch:Number(r.replay_epoch),queue:r.queue_disposition,remote_wipe:r.remote_wipe,replayed:r.replayed,subject:r.subject_ref===e1.device_id};
  const rr=await revoke('sec',A,e1.device_id,{at,key:'gd-r-a1',reason:'lost device'});
  dv.revoke_replay={replayed:rr.replayed,same_receipt:rr.command_receipt_id===r.command_receipt_id};
  dv.revoke_again=await refusal(()=>revoke('sec',A,e1.device_id,{key:'gd-r-a1-again'}));
  const [d2]=await admin`SELECT state,version,revoked_at IS NOT NULL revoked FROM iam.enrolled_device WHERE id=${e1.device_id}`;
  dv.revoked_row={...d2,version:Number(d2.version)};
  // after the revocation: the revoked key and every older replay epoch are refused; the principal's other device revalidates online
  dv.revoked_revalidate=await refusal(()=>revalidate('devA',A,'dev-a1',fp('a1'),1));
  const r2=await revalidate('devA',A,'dev-a2',fp('a2'),0);
  dv.online_refresh={epoch:Number(r2.replay_epoch),refreshed:r2.epoch_refreshed,offline:r2.offline_permissions};
  dv.replay_predicate={revoked_key:await admissible(A,'dev-a1',fp('a1'),1),stale_epoch:await admissible(A,'dev-a2',fp('a2'),0),
    current_epoch:await admissible(A,'dev-a2',fp('a2'),1),wrong_fingerprint:await admissible(A,'dev-a2',fp('a1'),1),other_tenant:await admissible(B,'dev-a2',fp('a2'),1)};
  await sleep(1600);
  dv.expired={revalidate:await refusal(()=>revalidate('devC',A,'dev-c1',fp('c1'),0)),predicate:await admissible(A,'dev-c1',fp('c1'),0)};
  // re-enrolling a revoked key is refused forever; recovery is a NEW key
  dv.reenroll_revoked_key=await refusal(()=>enroll('devA',A,{device:'dev-a1',fp:fp('a1'),key:'gd-e-a1-again'}));
  dv.reenroll_revoked_fingerprint=await refusal(()=>enroll('devA',A,{device:'dev-a1-new',fp:fp('a1'),key:'gd-e-a1-fp'}));
  dv.recovery=shape(await enroll('devA',A,{device:'dev-a3',fp:fp('a3'),key:'gd-e-a3'}));
  // DB guards: no producer outside the writers, history immutable, the row moves only ACTIVE -> REVOKED with its revision
  dv.direct_device_insert=await refusal(()=>admin`INSERT INTO iam.enrolled_device (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,device_key,
    public_key_fingerprint,valid_from,valid_to,revoked_at,state) VALUES (${uuid()},${A.T},1,now(),now(),${P.devB},${A.m.devB},${A.R},'dev-forged',${fp('forged')},now(),now()+interval '1 day',NULL,'ACTIVE')`);
  dv.direct_revoke=await refusal(()=>admin`UPDATE iam.enrolled_device SET state='REVOKED',revoked_at=now(),version=version+1 WHERE id=${e2.device_id}`);
  dv.retarget=await refusal(()=>admin`UPDATE iam.enrolled_device SET principal_id=${P.devB} WHERE id=${e2.device_id}`);
  dv.delete_device=await refusal(()=>admin`DELETE FROM iam.enrolled_device WHERE id=${e2.device_id}`);
  dv.revision_update=await refusal(()=>admin`UPDATE iam.device_revision SET reason='x'`);
  dv.revision_insert=await refusal(()=>admin`INSERT INTO iam.device_revision SELECT gen_random_uuid(),tenant_id,device_id,principal_id,seq+100,kind,device_version,replay_epoch,
    effective_at,reason,queue_disposition,remote_wipe,actor_id,authority_decision_id,scope_id,occurrence_id,command_receipt_id,idempotency_key||'x',payload_hash,contract_version,recorded_at
    FROM iam.device_revision LIMIT 1`);
  dv.definer_cannot_retarget=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    return tx`UPDATE iam.enrolled_device SET device_key='dev-moved' WHERE id=${e2.device_id}`;}));
  dv.revisions=(await admin`SELECT r.kind||':'||r.seq||':'||r.replay_epoch AS x FROM iam.device_revision r WHERE r.tenant_id=${A.T} AND r.principal_id=${P.devA} ORDER BY r.seq`).map(x=>x.x);
  dv.audit_chain=(await admin`SELECT ok,length::int FROM aud.verify_audit_chain(${A.T}::uuid)`)[0];
  dv.receipts=(await admin`SELECT action_key||':'||state||':'||count(*) AS x FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key IN ('EnrollDevice','RevokeDevice')
    GROUP BY action_key,state ORDER BY 1`).map(x=>x.x);
  dv.b03_replay_envelope=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname ILIKE '%replay%'`)[0].n;
  // under UNAVAILABLE: EnrollDevice (MANDATORY) is HELD after authority, RevokeDevice (CONTROL) is never throttled
  await evaluate(100);
  dv.unavailable={enroll_unauthorized:await refusal(()=>enroll('nobody',A,{device:'dev-u0',fp:fp('u0'),key:'gd-e-u0'})),
    enroll:await refusal(()=>enroll('devB',A,{device:'dev-u1',fp:fp('u1'),key:'gd-e-u1'})),
    revoke:shape(await revoke('sec',A,e2.device_id,{key:'gd-r-a2',reason:'rotated'}))};
  await evaluate(10);
  results.device=dv;
}

// ================================================================= device_race ===========================================================
{
  const dr={};
  // one per writer: the admission race (EnrollDevice HELD after waiting, RevokeDevice not throttled)
  dr.enroll_admission=await race(()=>enroll('devB',A,{device:'dev-race-u',fp:fp('race-u'),key:'gd-e-race-u'}));
  dr.revoke_admission=await race(()=>revoke('sec',A,uuid(),{key:'gd-r-race-u'}));
  // two sessions enroll ONE device key at once: one ACTIVE, the other refused (the tenant device lock serialises them)
  const out=await Promise.all([enroll('devB',A,{device:'dev-race',fp:fp('race-1'),key:'gd-e-race-1'},w),enroll('devC',A,{device:'dev-race',fp:fp('race-2'),key:'gd-e-race-2'},w2)]
    .map(p=>p.then(r=>r.state,e=>`${e.code}:${e.message}`)));
  dr.same_key={outcomes:out.sort(),rows:(await admin`SELECT count(*)::int n FROM iam.enrolled_device WHERE tenant_id=${A.T} AND device_key='dev-race'`)[0].n};
  // revoke vs online revalidation: the revocation holds the tenant device lock; the revalidation waits, then sees the revoked key
  const [d]=await admin`SELECT id FROM iam.enrolled_device WHERE tenant_id=${A.T} AND device_key='dev-race'`;
  const [{principal_id:who}]=await admin`SELECT principal_id FROM iam.enrolled_device WHERE id=${d.id}`;
  const k=who===P.devB?'devB':'devC',f=fp(who===P.devB?'race-1':'race-2');
  const ep=Number((await revalidate(k,A,'dev-race',f,0)).replay_epoch);
  const rvk=w.begin(async tx=>{await tx`SELECT * FROM api.bind_subject(${await token('sec')})`;
    const r=await tx`SELECT * FROM api.revoke_device(${S('sec')},${A.T},${A.R},${d.id},'race',${live()},'gd-r-race')`;await sleep(900);return r[0].state;});
  await sleep(300);const t0=Date.now();
  const seen=await refusal(()=>revalidate(k,A,'dev-race',f,ep,w2));
  dr.revoke_vs_revalidate={revalidation_waited:Date.now()-t0>=400,revalidation:seen,revoke:await rvk};
  results.device_race=dr;
}

// ================================================================= held ==================================================================
{
  const src=async f=>(await admin`SELECT string_agg(p.prosrc,'') s FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname=${f}`)[0].s;
  const tt=await src('_tenant_transition');
  results.held={
    q1_tenant_admin_suspension_not_grantable:await refusal(()=>admin`SELECT iam.grantable_action_check(${A.T}::uuid,'SuspendTenant')`),
    q2_resume_review_independence_guard:tt.includes("'tenant_resume_review_not_independent' USING ERRCODE='42501'"),
    q3_set_resource_mode_has_no_review:(await admin`SELECT pronargs::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname='set_resource_mode'`)[0].n,
    f5_owned_tenant_hold:tt.includes('HELD: an owned tenant has no commercial suspension; its separate explicit security/operational hold has no contract'),
    f5_lifecycle_basis:(await admin`SELECT pg_get_constraintdef(c.oid) d FROM pg_constraint c WHERE c.conrelid='sas.tenant_lifecycle'::regclass AND pg_get_constraintdef(c.oid) LIKE '%basis%' ORDER BY 1 LIMIT 1`)[0]?.d??null};
}

process.stdout.write(JSON.stringify(results)+'\n');
const bad=Object.keys({...EXPECTED,...results}).filter(k=>JSON.stringify(results[k])!==JSON.stringify(EXPECTED[k]));
if(bad.length){console.error('UNEXPECTED: '+JSON.stringify(bad.map(k=>({section:k,expected:EXPECTED[k],got:results[k]}))));process.exitCode=1;}
} finally {
  await w.end();await w2.end();
  await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});
  await admin.end();
}
