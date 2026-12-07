// Slice A (migration 048, staff authority core) on real PostgreSQL through an ACTUAL restricted LOGIN role and the real api.* functions.
// Owner decision C10-DEC-0013 (A–H with conditions; R-01 গ with খ as a setting; H1 closed inside A/C) and the MC04 rulings of 2026-12-07 09:17
// (R-02 / R-03 / R-04 / R-05 ACCEPT[-MODIFIED]). Acceptance IDs proven here: FG-01 tenant-owner bootstrap, FG-02 native authority-revision epoch
// producer, FG-03 GrantAuthority root + bounded delegation, FG-04 RevokeAuthority with descendant cascade, R-05 AddMember, H1 (provider-signed
// subject binding on every slice-A path; no compatibility-stage bypass).
//   roles        census: definer-owned writers with a pinned search path, app EXECUTE only on the four public writers, no PUBLIC EXECUTE,
//                FORCE RLS, no app table privilege, no new SECURITY DEFINER outside api
//   h1_compat    before any provider key is pinned every slice-A writer and the bootstrap leg of ProvisionTenant are HELD (nothing written)
//   h1_bound     after a SYNTHETIC key is pinned: unbound and wrong-subject calls refused at the binding guard
//   bootstrap    R-05/R-01: first owner's membership + bounded first grants + GRANT revisions committed atomically inside ProvisionTenant;
//                fixed B02 administrative set (গ) by default, the Owner-chosen list (খ) when the bootstrap principal recorded one; duplicate
//                setup key, ineligible principal (whole provisioning rolled back), replay, two-writer race, empty membership has no permission
//   add_member   R-05 typed AddMember: a membership is not an action authorization
//   grant        R-02 reduced first slice + R-03 interim registry: effect, exact action/scope, interval, cap with typed currency, delegable,
//                immutable receipt, unknown/held/platform/drifted actions denied, unsupported narrowing HELD with the request preserved,
//                a missing selector never defaults to all records, DENY wins
//   delegation   bounded delegation: amplification (cap, null cap, interval, currency, delegable), deny-only parent, non-holder, action
//   revoke       FG-04: descendant cascade, one REVOKE revision per grant with the same instant, reason and actual revoker, replay
//   epoch        FG-02: the 014 hold stays for every other writer; epochs are gap-free per (tenant, scope)
//   graph_lock   R-04: 009 is never removed: every writer but the restricted definer keeps the SERIALIZABLE requirement word for word; the
//                definer (only the bound native writers) runs the same cycle and bound checks in READ COMMITTED under the tenant graph lock;
//                REPEATABLE READ refused for both; the definer cannot edit grant bounds or lineage at all (column privileges)
//   concurrency  R-04 multi-session: revoke vs delegation (the delegation waits, then sees the revoked parent; no partial receipt),
//                live reader vs revoke, two concurrent delegations, idempotent retry on another pooled connection
// SYNTHETIC principals, tenants, keys and evidence in a throwaway database. Usage:
//   node tests/b02-staff-authority-postgres.mjs local <unix-socket-dir> <armed-database>
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {SignJWT,importJWK} from 'jose';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {seedPlan,DAY} from './lib-settings-flow.mjs';
import {syntheticRoot,platformGrant} from './lib-synthetic-root.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <armed-database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const mon=postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const NAMES=['maker','maker2','ghost','staff','staff2','staff3','outsider','legacy','prov','provRev','laneOp','laneRev','proot','pwit'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const {seedEvidence}=makeFixtures(admin,P.maker);
const run=uuid().slice(0,8),W='c10_sa_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const w2=postgres({host:socketDir,user:W,database,max:2,onnotice:()=>{}});
const S=k=>'synthetic-'+k;
const refusal=async f=>{try{await f();return 'OK';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const results={};
// The pinned receipt (observed on a throwaway PostgreSQL container, 001-048 on the slice-A branch): every branch and refusal with its exact SQLSTATE
// and text. A mismatch prints the differing sections and fails the run.
const EXPECTED={"roles": {"definer_outside_api": 3, "api_definer_owned_pinned": 4, "app_writer_executable": "add_member,choose_first_owner_actions,grant_authority,revoke_authority", "app_reader_executable": 0, "public_execute": 0, "forced_rls": true, "app_table_privileges": 0, "definer_registry_writes": 0, "writer_calls_bootstrap": "42501:permission denied for schema iam", "writer_reads_registry": "42501:permission denied for schema iam", "writer_registers_action": "42501:permission denied for schema iam"}, "h1_compat": {"grant": "55000:HELD: provider-signed subject binding is not configured", "revoke": "55000:HELD: provider-signed subject binding is not configured", "add_member": "55000:HELD: provider-signed subject binding is not configured", "choose": "55000:HELD: provider-signed subject binding is not configured", "provision_bootstrap_leg": "55000:HELD: provider-signed subject binding is not configured", "nothing_written": 0}, "h1_bound": {"unbound_grant": "42501:subject is not verified in this transaction", "other_subject": "42501:subject is not verified in this transaction", "unbound_choose": "42501:subject is not verified in this transaction"}, "bootstrap": {"choose_refusals": {"not_bootstrap_principal": "42501:first_owner_choice_requires_bootstrap_principal", "unknown_action": "23514:action_not_grantable: unknown", "held_action": "23514:action_not_grantable: held", "platform_action": "23514:action_not_grantable: unknown", "empty": "23514:first_owner_choice_invalid", "duplicate": "23514:first_owner_choice_invalid"}, "choose": {"state": "RECORDED", "epoch": null, "hold": null, "replayed": false}, "choose_replay": {"state": "RECORDED", "epoch": null, "hold": null, "replayed": true}, "choose_again_other_list": "23505:first_owner_choice_already_recorded", "provision_a": {"class": "INDEPENDENT", "replayed": false}, "a": {"src": "FIXED_B02_ADMIN", "actions": "AddMember,approval_settings.propose,approval_settings.read,approval_settings.withdraw,GrantAuthority,RevokeAuthority", "memberships": 1, "shape": true, "revisions": "GRANT:1,GRANT:2,GRANT:3,GRANT:4,GRANT:5,GRANT:6", "owner_is_bootstrap_principal": true}, "provision_a_replay": true, "a_after_replay_memberships": 1, "provision_a_again_other_key": "23505:provisioning_review_already_consumed", "race": {"outcomes": ["23505:provisioning_review_already_consumed", "OK"], "bootstraps": 1}, "c": {"src": "OWNER_CHOICE", "actions": "AddMember,approval_settings.read,CreateSite,GrantAuthority,RevokeAuthority", "memberships": 1, "shape": true, "revisions": "GRANT:1,GRANT:2,GRANT:3,GRANT:4,GRANT:5", "owner_is_bootstrap_principal": true}, "choose_after_bootstrap": "23514:first_owner_already_bootstrapped", "ineligible": "23514:first_owner_ineligible", "ineligible_rolled_back": 0, "legacy": {"class": "INDEPENDENT", "bootstrap": null}, "owner_reads": "OK", "owner_cannot_publish": "42501:authority held"}, "add_member": {"outsider": "42501:authority held", "inactive_principal": "23514:principal_not_active", "past_valid_to": "23514:membership_interval_invalid", "staff": {"state": "COMMITTED", "epoch": null, "hold": null, "replayed": false}, "staff2": {"state": "COMMITTED", "epoch": null, "hold": null, "replayed": false}, "staff3": {"state": "COMMITTED", "epoch": null, "hold": null, "replayed": false}, "replay": {"state": "COMMITTED", "epoch": null, "hold": null, "replayed": true}, "duplicate": "23505:member_already_current", "same_key_other_payload": "23505:idempotency_key_reused_with_different_payload", "empty_membership_has_no_permission": "42501:authority held", "member_cannot_add": "42501:authority held"}, "grant": {"root": {"state": "COMMITTED", "epoch": 7, "hold": null, "replayed": false}, "staff_reads": "OK", "replay": {"state": "COMMITTED", "epoch": 7, "hold": null, "replayed": true}, "same_key_other_payload": "23505:idempotency_key_reused_with_different_payload", "receipt": {"update": "23514:authority_command identity is immutable", "delete": "23514:authority_command identity is immutable", "terms_update": "23514:grant_terms identity is immutable"}, "refusals": {"unknown_action": "23514:action_not_grantable: unknown", "held_action": "23514:action_not_grantable: held", "platform_action": "23514:action_not_grantable: unknown", "self_grant": "42501:self_grant_forbidden", "not_member": "23514:grantee_not_current_member", "member_without_grant_authority": "42501:authority held", "other_tenant_scope": "23503:grant_scope_not_in_tenant", "missing_selector": "23514:grant_request_invalid", "missing_field_mode": "23514:grant_request_invalid", "unknown_property": "23514:grant_request_invalid", "cap_without_currency": "23514:grant_amount_currency_pair_required", "currency_without_cap": "23514:grant_amount_currency_pair_required", "cap_on_nonmonetary": "23514:grant_amount_on_nonmonetary_action", "deny_with_cap": "23514:grant_deny_carries_no_amount", "bad_currency": "23514:grant_request_invalid", "backdated": "23514:grant_interval_not_live", "empty_interval": "23514:grant_interval_invalid", "delegable_deny": "23514:grant_deny_not_delegable", "bad_key": "23514:grant_request_invalid", "nothing_written": 0}, "registry_drift": "23514:action_not_grantable: registry_drift", "registry_unrelated_key_ok": {"state": "COMMITTED", "epoch": 9, "hold": null, "replayed": false}, "held": {"exact_record": {"state": "HELD", "epoch": null, "hold": "RECORD_SELECTOR_NARROWING_UNSUPPORTED", "replayed": false, "stored": "HELD", "reason": "RECORD_SELECTOR_NARROWING_UNSUPPORTED", "version": "CR-B02-048/authority/v1", "no_grant": true, "revisions": 0, "kept": true}, "predicate": {"state": "HELD", "epoch": null, "hold": "RECORD_SELECTOR_NARROWING_UNSUPPORTED", "replayed": false, "stored": "HELD", "reason": "RECORD_SELECTOR_NARROWING_UNSUPPORTED", "version": "CR-B02-048/authority/v1", "no_grant": true, "revisions": 0, "kept": true}, "field_allowlist": {"state": "HELD", "epoch": null, "hold": "FIELD_NARROWING_UNSUPPORTED", "replayed": false, "stored": "HELD", "reason": "FIELD_NARROWING_UNSUPPORTED", "version": "CR-B02-048/authority/v1", "no_grant": true, "revisions": 0, "kept": true}, "denied_fields": {"state": "HELD", "epoch": null, "hold": "FIELD_NARROWING_UNSUPPORTED", "replayed": false, "stored": "HELD", "reason": "FIELD_NARROWING_UNSUPPORTED", "version": "CR-B02-048/authority/v1", "no_grant": true, "revisions": 0, "kept": true}, "competency": {"state": "HELD", "epoch": null, "hold": "COMPETENCY_UNSUPPORTED", "replayed": false, "stored": "HELD", "reason": "COMPETENCY_UNSUPPORTED", "version": "CR-B02-048/authority/v1", "no_grant": true, "revisions": 0, "kept": true}, "context_rule": {"state": "HELD", "epoch": null, "hold": "CONTEXT_RULE_UNSUPPORTED", "replayed": false, "stored": "HELD", "reason": "CONTEXT_RULE_UNSUPPORTED", "version": "CR-B02-048/authority/v1", "no_grant": true, "revisions": 0, "kept": true}, "request_preserved": true, "exact_record_missing_ref": "23514:grant_request_invalid"}, "deny": {"grant": {"state": "COMMITTED", "epoch": 10, "hold": null, "replayed": false}, "staff_reads": "42501:authority held"}, "zero_cap": {"c": "0.00000000", "currency": "XTS"}}, "delegation": {"refusals": {"cap_amplified": "23514:delegation_exceeds_parent", "null_cap_under_capped_parent": "23514:delegation_exceeds_parent", "wrong_currency": "23514:delegation_currency_mismatch", "interval_beyond_parent": "23514:delegation_exceeds_parent", "other_action": "23514:delegation_action_or_scope_mismatch", "non_holder": "42501:delegation_requires_parent_holder", "self": "42501:self_grant_forbidden", "delegated_deny": "23514:delegated_deny_unsupported", "unknown_parent": "23503:parent_grant_not_in_tenant", "non_delegable_parent": "23514:parent_grant_not_delegable", "deny_only_parent": "23514:parent_grant_not_allow"}, "child": {"state": "COMMITTED", "epoch": 13, "hold": null, "replayed": false}, "grandchild": {"state": "COMMITTED", "epoch": 14, "hold": null, "replayed": false}, "grandchild_delegable_amplified": "23514:parent_grant_not_delegable", "delegated_leaf_fact": "UNRESOLVED_DELEGATION"}, "revoke": {"reason_required": "23514:revocation_reason_required", "unknown_grant": "23503:grant_not_in_tenant", "member_without_authority": "42501:authority held", "other_tenant": "23503:grant_not_in_tenant", "delegator_revokes_own": {"state": "COMMITTED", "epoch": null, "hold": null, "replayed": false}, "cascade": {"state": "COMMITTED", "count": 3, "replayed": false, "ids": true}, "cascade_rows": {"instants": 1, "matched": true, "revisions": 3, "actor": true, "reason": "  cascade test  "}, "replay": true, "already_revoked": "23514:grant_already_revoked", "revoked_parent_cannot_delegate": "23514:parent_grant_not_current", "read_revoke": {"revoke": "COMMITTED", "staff_reads": "42501:authority held"}}, "review_fixes": {"selector": {"scope_all_with_record_ref": "23514:grant_request_invalid", "scope_all_with_predicate": "23514:grant_request_invalid", "exact_with_predicate": "23514:grant_request_invalid", "predicate_with_record_ref": "23514:grant_request_invalid", "nothing_written": 0}, "owner": {"deny_owner": "42501:owner_protected", "revoke_owner_bootstrap": "42501:owner_bootstrap_grant_protected", "owner_revokes_own_bootstrap": "42501:owner_bootstrap_grant_protected", "owner_still_reads": "OK", "owner_still_grants": "COMMITTED"}, "poison": {"delegate_to_owner": "23514:grantee_holds_root_grant", "owner_fact": "ROOT_ALLOW_FACT", "owner_still_grants": "COMMITTED", "scheduled_delegation": "COMMITTED", "root_after_delegation": "23514:grantee_holds_delegation"}, "self_deny": {"revoke_own_deny": "42501:self_deny_revocation_forbidden", "still_denied": "DENY_FACT", "owner_may_revoke": "COMMITTED"}, "denied_delegator": "42501:delegator_denied", "scope_below_root": {"state": "HELD", "epoch": null, "hold": "SCOPE_BELOW_TENANT_ROOT_UNSUPPORTED", "replayed": false, "hold_reason": "SCOPE_BELOW_TENANT_ROOT_UNSUPPORTED", "kept": true, "no_grant": true}}, "epoch": {"gapless": true, "superuser_insert": "55000:verified native authority transition unavailable", "definer_wrong_epoch": "23514:authority revision epoch must be the next epoch of its scope", "writer_insert": "42501:permission denied for schema iam", "update": "23514:authority_revision identity is immutable"}, "graph_lock": {"owner_rc_edit_keeps_009": "25000:grant graph edits require a serializable transaction", "owner_repeatable_read_edit": "25000:grant graph edits require a serializable transaction", "owner_serializable_bound": "23514:grant exceeds parent bounds", "owner_serializable_cycle": "23514:cyclic parent grant", "definer_rc_child_over_cap": "23514:grant exceeds parent bounds", "definer_rc_child_within_cap": "OK:rolled back", "definer_repeatable_read_child": "25000:grant graph edits require a serializable transaction", "definer_cannot_retarget": "42501:permission denied for table authority_grant", "writer_repeatable_read": "C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority"}, "concurrency": {"revoke_vs_delegation": {"delegation_waited": true, "delegation": "23514:parent_grant_not_current", "no_partial_receipt": 0, "no_child": 0}, "reader_vs_revoke": {"reader": "OK", "revoke_waited": true, "revoke": "COMMITTED", "after": "42501:authority held"}, "two_delegations": {"outcomes": ["COMMITTED", "COMMITTED"], "gapless": true}, "retry_other_connection": true}};

try {
// ================================================================= world =================================================================
await seedPlan(admin,P,PLAN);
assert.ok((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m,'the armed database must carry a live marker');
await admin`UPDATE iam.principal SET state='INACTIVE' WHERE id=${P.ghost}`;
// A reserved-then-active tenant with a TENANT root and NO membership (the shape ProvisionTenant receives); `members` only for the legacy tenant.
const tenant=async(tag,bootstrap,members=[])=>{
  const T=uuid(),R=uuid(),vf=new Date(Date.now()-3*DAY),m={};
  await admin.begin(async tx=>{
    await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
      VALUES (${T},1,${vf},${vf},${'Synthetic '+tag},${PLAN},'RESERVED',${'setup-'+tag},${P[bootstrap]},${'e'.repeat(64)})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${R},${T},'TENANT',${vf})`;
    await tx`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${T}`;
    for(const k of members){m[k]=uuid();await tx`INSERT INTO iam.membership VALUES (${m[k]},${T},1,${vf},${vf},${P[k]},${R},${vf},NULL,'ACTIVE')`;}
  });
  const consent=(await seedEvidence(T,R,new Date(Date.now()-3600_000),{key:'sa-'+tag,body:JSON.stringify({consent:tag})})).artifact;
  return {T,R,vf,m,consent};
};
const A=await tenant('sa-a','maker');            // fixed B02 administrative set (R-01 গ)
const C=await tenant('sa-c','maker2');           // Owner-chosen list (R-01 খ)
const D=await tenant('sa-d','ghost');            // ineligible bootstrap principal
const E=await tenant('sa-e','maker');            // provisioned in the compatibility stage: HELD
const L=await tenant('sa-l','maker',['legacy']); // pre-048 administrator-seeded membership (fixture shape of earlier suites)
const root=await syntheticRoot(admin,{rootPrincipal:P.proot,witnessPrincipal:P.pwit});
for(const [k,c] of [['prov','ProvisionTenant'],['provRev','ReviewTenantProvisioning'],['laneOp','TransitionActivationLane'],['laneRev','ReviewActivationLane']])
  await platformGrant(admin,root,{principal:P[k],capability:c});

// ---- binding: compatibility stage first (no key), then a SYNTHETIC ES256 key pinned by the database owner ----
let signKey=null;const ISS='https://synthetic-idp.invalid/auth/v1',AUD='authenticated',KID='sa-'+run;
const token=async k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience(AUD).setSubject(S(k)).setIssuedAt().setExpirationTime('5m').sign(signKey);
const as=(k,f,conn=w)=>conn.begin(async tx=>{if(signKey)await tx`SELECT * FROM api.bind_subject(${await token(k)})`;return f(tx);});
const rvUntil=()=>new Date(Date.now()+3600_000);
const reviews=new Map();   // one platform review per (action, digest, reviewer); reused by replays and races
const review=async(action,digest,who)=>{const k=action+'|'+digest+'|'+who;
  if(!reviews.has(k))reviews.set(k,await as(who,async tx=>(await tx`SELECT review_id FROM api.review_platform_command(${S(who)},${action},${digest},'APPROVE','synthetic review',${rvUntil()})`)[0].review_id));
  return reviews.get(k);};
const provision=async(X,key,who='prov')=>{
  const d=(await admin`SELECT api._independent_provisioning_digest(${X.T}::uuid,${X.consent}::uuid)::text d`)[0].d;
  const rv=await review('ProvisionTenant',d,'provRev');
  return as(who,async tx=>(await tx`SELECT * FROM api.provision_independent_tenant(${S(who)},${X.T}::uuid,${rv}::uuid,${X.consent}::uuid,${key})`)[0]);
};
const grant=(k,X,req,key,conn)=>as(k,async tx=>(await tx`SELECT * FROM api.grant_authority(${S(k)},${X.T}::uuid,${tx.json(req)},${key})`)[0],conn);
const revoke=(k,X,id,reason,key,conn)=>as(k,async tx=>(await tx`SELECT * FROM api.revoke_authority(${S(k)},${X.T}::uuid,${id}::uuid,${reason},${key})`)[0],conn);
const addMember=(k,X,who,validTo,key)=>as(k,async tx=>(await tx`SELECT * FROM api.add_member(${S(k)},${X.T}::uuid,${P[who]}::uuid,${validTo},${key})`)[0]);
const choose=(k,X,actions,key)=>as(k,async tx=>(await tx`SELECT * FROM api.choose_first_owner_actions(${S(k)},${X.T}::uuid,${actions}::text[],${key})`)[0]);
const canRead=async(k,X,action='approval_settings.read')=>refusal(()=>as(k,tx=>tx`SELECT * FROM api.authorize(${S(k)},${X.T}::uuid,${X.R}::uuid,${action})`));
const live=(ms=1000)=>new Date(Date.now()+ms).toISOString();
const req=(o={})=>({subject_id:P[o.to??'staff'],action_key:o.action??'approval_settings.read',scope_id:o.scope??o.X?.R,valid_from:o.from??live(),
  valid_to:o.until??new Date(Date.now()+DAY).toISOString(),effect:o.effect??'ALLOW',delegable:o.delegable??false,record_selector_kind:'SCOPE_ALL',
  field_mode:'REGISTERED_ACTION_DEFAULT',...(o.extra??{})});
const strip=r=>r&&{state:r.state,epoch:r.revision_epoch===null||r.revision_epoch===undefined?null:Number(r.revision_epoch),hold:r.hold_reason??null,replayed:r.replayed};

// lane ON (synthetic platform lane, independent review) -- compatibility stage
const laneDigest=(await admin`SELECT api._lane_request_digest('INDEPENDENT_ONBOARDING','ACTIVE',0::bigint)::text d`)[0].d;
await as('laneOp',async tx=>tx`SELECT * FROM api.transition_activation_lane(${S('laneOp')},'INDEPENDENT_ONBOARDING','ACTIVE',0::bigint,${await review('TransitionActivationLane',laneDigest,'laneRev')}::uuid,'sa-lane-on')`);

// ================================================================= roles =================================================================
{
  const [r]=await admin`WITH f AS (SELECT p.oid,p.proname,p.prosecdef,p.proconfig,p.proacl,pg_get_userbyid(p.proowner) owner,n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname IN ('api','iam') AND p.proname IN ('grant_authority','revoke_authority','add_member','choose_first_owner_actions','_require_bound_subject',
        '_bootstrap_first_owner','_record_revision','_tenant_actor','grant_chain_current','grantable_action_check','check_grant_terms','_ts','_grant_request_invalid',
        'check_grant_edges','hold_authority_revision_insert'))
    SELECT (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname<>'api') AS definer_outside_api,
      (SELECT count(*)::int FROM f WHERE nspname='api' AND prosecdef AND owner='c10_definer' AND proconfig::text LIKE '%search_path=pg_catalog, pg_temp%') AS api_definer_owned_pinned,
      (SELECT string_agg(proname,',' ORDER BY proname) FROM f WHERE has_function_privilege('c10_app_writer',oid,'EXECUTE')) AS app_writer_executable,
      (SELECT count(*)::int FROM f WHERE has_function_privilege('c10_app_reader',oid,'EXECUTE')) AS app_reader_executable,
      (SELECT count(*)::int FROM f WHERE proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee=0)) AS public_execute,
      (SELECT bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class WHERE oid IN ('iam.grantable_action'::regclass,'iam.grant_terms'::regclass,
        'iam.authority_command'::regclass,'iam.first_owner_choice'::regclass,'iam.owner_bootstrap'::regclass)) AS forced_rls,
      (SELECT count(*)::int FROM unnest(ARRAY['iam.grantable_action','iam.grant_terms','iam.authority_command','iam.first_owner_choice','iam.owner_bootstrap',
        'iam.authority_grant','iam.membership','iam.authority_revision']) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) k
        WHERE has_table_privilege('c10_app_writer',t,k) OR has_table_privilege('c10_app_reader',t,k)) AS app_table_privileges,
      (SELECT count(*)::int FROM unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) k WHERE has_table_privilege('c10_definer','iam.grantable_action',k)) AS definer_registry_writes`;
  results.roles={...r,
    writer_calls_bootstrap:await refusal(()=>w`SELECT iam._bootstrap_first_owner(${A.T}::uuid,${A.R}::uuid,now(),${P.prov}::uuid)`),
    writer_reads_registry:await refusal(()=>w`SELECT 1 FROM iam.grantable_action`),
    writer_registers_action:await refusal(()=>w`INSERT INTO iam.grantable_action VALUES ('x','NONMONETARY','authorize','034','SUPPORTED',false)`)};
}

// ================================================================= h1_compat ==============================================================
results.h1_compat={
  grant:await refusal(()=>grant('maker',A,req({X:A}),'sa-h1-g')),
  revoke:await refusal(()=>revoke('maker',A,uuid(),'x','sa-h1-r')),
  add_member:await refusal(()=>addMember('maker',A,'staff',null,'sa-h1-m')),
  choose:await refusal(()=>choose('maker',A,['GrantAuthority'],'sa-h1-c')),
  provision_bootstrap_leg:await refusal(()=>provision(E,'sa-prov-e')),
};
results.h1_compat.nothing_written=(await admin`SELECT (SELECT count(*)::int FROM sas.tenant_class_history WHERE tenant_id=${E.T})+(SELECT count(*)::int FROM iam.membership WHERE tenant_id=${E.T})
  +(SELECT count(*)::int FROM iam.authority_command)+(SELECT count(*)::int FROM iam.first_owner_choice) AS n`)[0].n;

// ---- pin the SYNTHETIC key (database owner; one-way) ----
{
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});const j=publicKey.export({format:'jwk'});
  await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y) VALUES (${ISS},${AUD},${KID},'ES256',${Buffer.from(j.x,'base64url')},${Buffer.from(j.y,'base64url')})`;
  signKey=await importJWK({...privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
}
results.h1_bound={
  unbound_grant:await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.grant_authority(${S('maker')},${A.T}::uuid,${tx.json(req({X:A}))},'sa-h1-u')`)),
  other_subject:await refusal(()=>as('staff',tx=>tx`SELECT * FROM api.revoke_authority(${S('maker')},${A.T}::uuid,${uuid()}::uuid,'x','sa-h1-o')`)),
  unbound_choose:await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.choose_first_owner_actions(${S('maker')},${A.T}::uuid,ARRAY['GrantAuthority'],'sa-h1-uc')`)),
};

// ================================================================= bootstrap ==============================================================
const bootstrapFacts=async X=>(await admin`SELECT b.action_set_source src,
    (SELECT string_agg(g.action_key,',' ORDER BY g.action_key) FROM iam.authority_grant g WHERE g.tenant_id=${X.T}) actions,
    (SELECT count(*)::int FROM iam.membership m WHERE m.tenant_id=${X.T}) memberships,
    (SELECT bool_and(g.effect='ALLOW' AND g.parent_grant_id IS NULL AND g.scope_id=${X.R} AND g.amount_cap IS NULL AND g.membership_id=b.membership_id AND t.delegable AND t.currency IS NULL)
       FROM iam.authority_grant g JOIN iam.grant_terms t ON (t.tenant_id,t.grant_id)=(g.tenant_id,g.id) WHERE g.tenant_id=${X.T}) shape,
    (SELECT string_agg(r.change_kind||':'||r.epoch,',' ORDER BY r.epoch) FROM iam.authority_revision r WHERE r.tenant_id=${X.T}) revisions,
    (SELECT m.principal_id=t.bootstrap_principal_id FROM iam.membership m JOIN sas.tenant t ON t.id=m.tenant_id WHERE m.id=b.membership_id) owner_is_bootstrap_principal
  FROM iam.owner_bootstrap b WHERE b.tenant_id=${X.T}`)[0]??null;
results.bootstrap={};
results.bootstrap.choose_refusals={
  not_bootstrap_principal:await refusal(()=>choose('staff',C,['GrantAuthority'],'sa-ch-x')),
  unknown_action:await refusal(()=>choose('maker2',C,['GrantAuthority','NoSuchAction'],'sa-ch-u')),
  held_action:await refusal(()=>choose('maker2',C,['GrantAuthority','SuspendTenant'],'sa-ch-h')),
  platform_action:await refusal(()=>choose('maker2',C,['ProvisionTenant'],'sa-ch-p')),
  empty:await refusal(()=>choose('maker2',C,[],'sa-ch-e')),
  duplicate:await refusal(()=>choose('maker2',C,['GrantAuthority','GrantAuthority'],'sa-ch-d')),
};
results.bootstrap.choose=strip(await choose('maker2',C,['GrantAuthority','RevokeAuthority','AddMember','approval_settings.read','CreateSite'],'sa-ch-1'));
results.bootstrap.choose_replay=strip(await choose('maker2',C,['GrantAuthority','RevokeAuthority','AddMember','approval_settings.read','CreateSite'],'sa-ch-1'));
results.bootstrap.choose_again_other_list=await refusal(()=>choose('maker2',C,['GrantAuthority'],'sa-ch-2'));
const pA=await provision(A,'sa-prov-a');
results.bootstrap.provision_a={class:pA.tenant_class,replayed:pA.replayed};
results.bootstrap.a=await bootstrapFacts(A);
results.bootstrap.provision_a_replay=(await provision(A,'sa-prov-a')).replayed;
results.bootstrap.a_after_replay_memberships=(await bootstrapFacts(A)).memberships;
results.bootstrap.provision_a_again_other_key=await refusal(()=>provision(A,'sa-prov-a2'));
// two-writer race on one tenant (C): two sessions, two keys, one review; the loser is stopped by the 044 provisioning lock and review use,
// so this proves exactly one provisioning and one bootstrap, not a barrier contention inside the bootstrap leg (that leg runs inside the same transaction)
{
  const dC=(await admin`SELECT api._independent_provisioning_digest(${C.T}::uuid,${C.consent}::uuid)::text d`)[0].d;
  const r1=await review('ProvisionTenant',dC,'provRev'),r2=r1;
  const go=(conn,rv,key)=>refusal(()=>as('prov',tx=>tx`SELECT * FROM api.provision_independent_tenant(${S('prov')},${C.T}::uuid,${rv}::uuid,${C.consent}::uuid,${key})`,conn));
  const out=await Promise.all([go(w,r1,'sa-prov-c1'),go(w2,r2,'sa-prov-c2')]);
  results.bootstrap.race={outcomes:out.sort(),bootstraps:(await admin`SELECT count(*)::int n FROM iam.owner_bootstrap WHERE tenant_id=${C.T}`)[0].n};
}
results.bootstrap.c=await bootstrapFacts(C);
results.bootstrap.choose_after_bootstrap=await refusal(()=>choose('maker',A,['GrantAuthority'],'sa-ch-a'));
results.bootstrap.ineligible=await refusal(()=>provision(D,'sa-prov-d'));
results.bootstrap.ineligible_rolled_back=(await admin`SELECT (SELECT count(*)::int FROM sas.tenant_class_history WHERE tenant_id=${D.T})+(SELECT count(*)::int FROM sas.independent_provisioning WHERE tenant_id=${D.T})
  +(SELECT count(*)::int FROM iam.membership WHERE tenant_id=${D.T})+(SELECT count(*)::int FROM iam.authority_grant WHERE tenant_id=${D.T}) AS n`)[0].n;
results.bootstrap.legacy=await provision(L,'sa-prov-l').then(r=>({class:r.tenant_class,bootstrap:null}));
results.bootstrap.legacy.bootstrap=await bootstrapFacts(L);
results.bootstrap.owner_reads=await canRead('maker',A);
results.bootstrap.owner_cannot_publish=await canRead('maker',A,'approval_settings.publish');

// ================================================================= add_member =============================================================
results.add_member={
  outsider:await refusal(()=>addMember('outsider',A,'staff',null,'sa-am-x')),
  inactive_principal:await refusal(()=>addMember('maker',A,'ghost',null,'sa-am-g')),
  past_valid_to:await refusal(()=>addMember('maker',A,'staff',new Date(Date.now()-1000),'sa-am-p')),
};
for(const [k,key] of [['staff','sa-am-1'],['staff2','sa-am-2'],['staff3','sa-am-3']])results.add_member[k]=strip(await addMember('maker',A,k,null,key));
results.add_member.replay=strip(await addMember('maker',A,'staff',null,'sa-am-1'));
results.add_member.duplicate=await refusal(()=>addMember('maker',A,'staff',null,'sa-am-1b'));
results.add_member.same_key_other_payload=await refusal(()=>addMember('maker',A,'staff2',null,'sa-am-1'));
results.add_member.empty_membership_has_no_permission=await canRead('staff',A);
results.add_member.member_cannot_add=await refusal(()=>addMember('staff',A,'outsider',null,'sa-am-s'));

// ================================================================= grant ==================================================================
results.grant={};
const g1req=req({X:A,to:'staff'});
const g1=await grant('maker',A,g1req,'sa-g-1');
results.grant.root=strip(g1);
await sleep(1100);
results.grant.staff_reads=await canRead('staff',A);
results.grant.replay=strip(await grant('maker',A,g1req,'sa-g-1'));
results.grant.same_key_other_payload=await refusal(()=>grant('maker',A,req({X:A,to:'staff2'}),'sa-g-1'));
results.grant.receipt={update:await refusal(()=>admin`UPDATE iam.authority_command SET state='HELD' WHERE id=${g1.command_id}`),
  delete:await refusal(()=>admin`DELETE FROM iam.authority_command WHERE id=${g1.command_id}`),
  terms_update:await refusal(()=>admin`UPDATE iam.grant_terms SET delegable=true WHERE grant_id=${g1.grant_id}`)};
results.grant.refusals={
  unknown_action:await refusal(()=>grant('maker',A,req({X:A,action:'NoSuchAction'}),'sa-g-r1')),
  held_action:await refusal(()=>grant('maker',A,req({X:A,action:'SuspendTenant'}),'sa-g-r2')),
  platform_action:await refusal(()=>grant('maker',A,req({X:A,action:'ProvisionTenant'}),'sa-g-r3')),
  self_grant:await refusal(()=>grant('maker',A,req({X:A,to:'maker'}),'sa-g-r4')),
  not_member:await refusal(()=>grant('maker',A,req({X:A,to:'outsider'}),'sa-g-r5')),
  member_without_grant_authority:await refusal(()=>grant('staff',A,req({X:A,to:'staff2'}),'sa-g-r6')),
  other_tenant_scope:await refusal(()=>grant('maker',A,req({X:A,scope:C.R}),'sa-g-r7')),
  missing_selector:await refusal(()=>{const r=req({X:A});delete r.record_selector_kind;return grant('maker',A,r,'sa-g-r8');}),
  missing_field_mode:await refusal(()=>{const r=req({X:A});delete r.field_mode;return grant('maker',A,r,'sa-g-r9');}),
  unknown_property:await refusal(()=>grant('maker',A,req({X:A,extra:{role:'admin'}}),'sa-g-r10')),
  cap_without_currency:await refusal(()=>grant('maker',A,req({X:A,action:'TransitionCapabilityAssignment',extra:{amount_cap:'10'}}),'sa-g-r11')),
  currency_without_cap:await refusal(()=>grant('maker',A,req({X:A,action:'TransitionCapabilityAssignment',extra:{currency:'XTS'}}),'sa-g-r12')),
  cap_on_nonmonetary:await refusal(()=>grant('maker',A,req({X:A,extra:{amount_cap:'10',currency:'XTS'}}),'sa-g-r13')),
  deny_with_cap:await refusal(()=>grant('maker',A,req({X:A,action:'TransitionCapabilityAssignment',effect:'DENY',extra:{amount_cap:'1',currency:'XTS'}}),'sa-g-r14')),
  bad_currency:await refusal(()=>grant('maker',A,req({X:A,action:'TransitionCapabilityAssignment',extra:{amount_cap:'1',currency:'xts'}}),'sa-g-r15')),
  backdated:await refusal(()=>grant('maker',A,req({X:A,from:new Date(Date.now()-60_000).toISOString()}),'sa-g-r16')),
  empty_interval:await refusal(()=>{const t=live(5000);return grant('maker',A,req({X:A,from:t,until:t}),'sa-g-r17');}),
  delegable_deny:await refusal(()=>grant('maker',A,req({X:A,effect:'DENY',delegable:true}),'sa-g-r18')),
  bad_key:await refusal(()=>grant('maker',A,req({X:A}),'bad key')),
  nothing_written:null,
};
results.grant.refusals.nothing_written=(await admin`SELECT count(*)::int n FROM iam.authority_command WHERE idempotency_key LIKE 'sa-g-r%'`)[0].n;
// R-03 registry drift: the tenant registry classifies CreateSite MONETARY while the server allowlist says NONMONETARY
{
  const gr=await grant('maker',A,req({X:A,to:'staff2',action:'approval_settings.register_action'}),'sa-g-reg');
  assert.equal(gr.state,'COMMITTED');await sleep(1100);
  await as('staff2',tx=>tx`SELECT api.register_action(${S('staff2')},${A.T}::uuid,${A.R}::uuid,'CreateSite','MONETARY')`);
  results.grant.registry_drift=await refusal(()=>grant('maker',A,req({X:A,action:'CreateSite'}),'sa-g-drift'));
  results.grant.registry_unrelated_key_ok=strip(await grant('maker',A,req({X:A,to:'staff2',action:'PauseSite'}),'sa-g-pause'));
}
// R-02 unsupported narrowing: HELD with the full request preserved (no grant row, no revision); a re-entry needs a new key
results.grant.held={};
for(const [n,extra] of [['exact_record',{record_selector_kind:'EXACT_RECORD',record_ref:uuid()}],['predicate',{record_selector_kind:'REGISTERED_PREDICATE',predicate_version_ref:uuid()}],
  ['field_allowlist',{field_mode:'EXPLICIT_ALLOWLIST',allowed_field_paths:['amount']}],['denied_fields',{denied_field_paths:['salary']}],['competency',{competency_id:uuid()}],
  ['context_rule',{context_rule_ref:uuid()}]]){
  const sent=req({X:A,extra}),r=await grant('maker',A,sent,'sa-g-h-'+n);
  const [s]=await admin`SELECT c.state,c.hold_reason,c.request=${admin.json(sent)}::jsonb AS kept,c.change_scope_version,c.grant_id IS NULL AS no_grant,
      (SELECT count(*)::int FROM iam.authority_revision v WHERE v.occurrence_id=c.occurrence_id) revisions FROM iam.authority_command c WHERE c.id=${r.command_id}`;
  results.grant.held[n]={...strip(r),stored:s.state,reason:s.hold_reason,version:s.change_scope_version,no_grant:s.no_grant,revisions:s.revisions,kept:s.kept};
}
{
  const [k]=await admin`SELECT request->>'record_ref' IS NOT NULL AS r FROM iam.authority_command WHERE idempotency_key='sa-g-h-exact_record'`;
  results.grant.held.request_preserved=k.r;
  results.grant.held.exact_record_missing_ref=await refusal(()=>grant('maker',A,req({X:A,extra:{record_selector_kind:'EXACT_RECORD'}}),'sa-g-h-x'));
}
// DENY wins: a root DENY on staff's read
const gDeny=await grant('maker',A,req({X:A,to:'staff',effect:'DENY'}),'sa-g-deny');
await sleep(1100);
results.grant.deny={grant:strip(gDeny),staff_reads:await canRead('staff',A)};
// zero vs null caps on a MONETARY action
const gZero=await grant('maker',A,req({X:A,to:'staff3',action:'TransitionCapabilityAssignment',extra:{amount_cap:'0',currency:'XTS'}}),'sa-g-zero');
results.grant.zero_cap=(await admin`SELECT amount_cap::text c,t.currency FROM iam.authority_grant g JOIN iam.grant_terms t ON t.grant_id=g.id WHERE g.id=${gZero.grant_id}`)[0];

// ================================================================= delegation =============================================================
results.delegation={};
const pCap=await grant('maker',A,req({X:A,to:'staff',action:'TransitionCapabilityAssignment',delegable:true,extra:{amount_cap:'100',currency:'XTS'}}),'sa-d-parent');
const parentRow=(await admin`SELECT valid_from,valid_to FROM iam.authority_grant WHERE id=${pCap.grant_id}`)[0];
await sleep(1100);
const dreq=(o={})=>req({X:A,to:o.to??'staff2',action:o.action??'TransitionCapabilityAssignment',delegable:o.delegable??false,from:o.from??live(),
  until:o.until??new Date(parentRow.valid_to.getTime()-1000).toISOString(),effect:o.effect,extra:{parent_grant_id:o.parent??pCap.grant_id,...(o.cap===null?{}:{amount_cap:o.cap??'50',currency:o.cur??'XTS'})}});
results.delegation.refusals={
  cap_amplified:await refusal(()=>grant('staff',A,dreq({cap:'150'}),'sa-d-r1')),
  null_cap_under_capped_parent:await refusal(()=>grant('staff',A,dreq({cap:null}),'sa-d-r2')),
  wrong_currency:await refusal(()=>grant('staff',A,dreq({cur:'BDT'}),'sa-d-r3')),
  interval_beyond_parent:await refusal(()=>grant('staff',A,dreq({until:new Date(parentRow.valid_to.getTime()+DAY).toISOString()}),'sa-d-r4')),
  other_action:await refusal(()=>grant('staff',A,dreq({action:'approval_settings.read',cap:null}),'sa-d-r5')),
  non_holder:await refusal(()=>grant('staff2',A,dreq({to:'staff3'}),'sa-d-r6')),
  self:await refusal(()=>grant('staff',A,dreq({to:'staff'}),'sa-d-r7')),
  delegated_deny:await refusal(()=>grant('staff',A,dreq({effect:'DENY',cap:null}),'sa-d-r8')),
  unknown_parent:await refusal(()=>grant('staff',A,dreq({parent:uuid()}),'sa-d-r9')),
  non_delegable_parent:await refusal(()=>grant('staff3',A,dreq({parent:gZero.grant_id,to:'staff2',cap:'0'}),'sa-d-r10')),
  deny_only_parent:await refusal(()=>grant('staff',A,req({X:A,to:'staff3',effect:'ALLOW',extra:{parent_grant_id:gDeny.grant_id}}),'sa-d-r11')),
};
const child=await grant('staff',A,dreq({delegable:true}),'sa-d-child');
results.delegation.child=strip(child);
await sleep(1100);
const grand=await grant('staff2',A,dreq({to:'maker',parent:child.grant_id,cap:'50'}),'sa-d-grand');   // staff3 holds a root grant for it
results.delegation.grandchild=strip(grand);
await sleep(1100);
results.delegation.grandchild_delegable_amplified=await refusal(()=>grant('maker',A,dreq({to:'staff',parent:grand.grant_id,cap:'1'}),'sa-d-r12'));
results.delegation.delegated_leaf_fact=(await admin`SELECT iam.root_grant_fact(${S('staff2')},${A.T}::uuid,${A.R}::uuid,'TransitionCapabilityAssignment') f`)[0].f;

// ================================================================= revoke =================================================================
results.revoke={
  reason_required:await refusal(()=>revoke('maker',A,pCap.grant_id,'','sa-r-x1')),
  unknown_grant:await refusal(()=>revoke('maker',A,uuid(),'x','sa-r-x2')),
  member_without_authority:await refusal(()=>revoke('staff3',A,g1.grant_id,'x','sa-r-x3')),
  other_tenant:await refusal(()=>revoke('maker2',C,pCap.grant_id,'x','sa-r-x4')),
};
// the delegator (holder of the parent) may revoke its own delegation without RevokeAuthority
const ownDeleg=await grant('staff',A,dreq({to:'maker',cap:'10'}),'sa-d-own');
await sleep(300);
results.revoke.delegator_revokes_own=strip(await revoke('staff',A,ownDeleg.grant_id,'delegator ends own delegation','sa-r-own'));
const rv=await revoke('maker',A,pCap.grant_id,'  cascade test  ','sa-r-1');
results.revoke.cascade={state:rv.state,count:rv.revoked_grant_ids.length,replayed:rv.replayed,
  ids:[pCap.grant_id,child.grant_id,grand.grant_id].every(id=>rv.revoked_grant_ids.includes(id))};
{
  const [f]=await admin`SELECT count(DISTINCT g.revoked_at)::int instants, bool_and(r.grant_revoked_at=g.revoked_at) matched, count(r.id)::int revisions,
      bool_and(r.actor_id=${P.maker}) actor, (SELECT reason FROM iam.authority_command WHERE id=${rv.command_id}) reason
    FROM iam.authority_grant g JOIN iam.authority_revision r ON r.revoked_grant_id=g.id AND r.change_kind='REVOKE'
    WHERE g.id IN (${pCap.grant_id},${child.grant_id},${grand.grant_id})`;
  results.revoke.cascade_rows=f;
}
results.revoke.replay=(await revoke('maker',A,pCap.grant_id,'  cascade test  ','sa-r-1')).replayed;
results.revoke.already_revoked=await refusal(()=>revoke('maker',A,child.grant_id,'again','sa-r-2'));
results.revoke.revoked_parent_cannot_delegate=await refusal(()=>grant('staff',A,dreq({to:'staff3'}),'sa-d-after'));
results.revoke.read_revoke={revoke:(await revoke('maker',A,g1.grant_id,'read ends','sa-r-read')).state};
await sleep(300);
results.revoke.read_revoke.staff_reads=await canRead('staff',A);

// ================================================================= review_fixes (independent review of 048) ===============================
results.review_fixes={};
// M-1 (R-02 never widened): a selector reference that does not match its selector kind is invalid, never silently dropped to SCOPE_ALL
results.review_fixes.selector={
  scope_all_with_record_ref:await refusal(()=>grant('maker',A,req({X:A,to:'staff3',extra:{record_ref:uuid()}}),'sa-f-m1a')),
  scope_all_with_predicate:await refusal(()=>grant('maker',A,req({X:A,to:'staff3',extra:{predicate_version_ref:uuid()}}),'sa-f-m1b')),
  exact_with_predicate:await refusal(()=>grant('maker',A,req({X:A,to:'staff3',extra:{record_selector_kind:'EXACT_RECORD',record_ref:uuid(),predicate_version_ref:uuid()}}),'sa-f-m1c')),
  predicate_with_record_ref:await refusal(()=>grant('maker',A,req({X:A,to:'staff3',extra:{record_selector_kind:'REGISTERED_PREDICATE',predicate_version_ref:uuid(),record_ref:uuid()}}),'sa-f-m1d')),
};
results.review_fixes.selector.nothing_written=(await admin`SELECT count(*)::int n FROM iam.authority_command WHERE idempotency_key LIKE 'sa-f-m1%'`)[0].n;
// S-2 (no owner lock-out): a delegated administrator cannot DENY the bootstrap owner or revoke the owner's bootstrap grants
{
  for(const [a,k] of [['GrantAuthority','sa-f-s2g'],['RevokeAuthority','sa-f-s2r']])assert.equal((await grant('maker',A,req({X:A,to:'staff2',action:a}),k)).state,'COMMITTED');
  await sleep(1100);
  const [ob]=await admin`SELECT g.id FROM iam.owner_bootstrap b JOIN iam.grant_terms t ON (t.tenant_id,t.command_id)=(b.tenant_id,b.command_id)
      JOIN iam.authority_grant g ON (g.tenant_id,g.id)=(t.tenant_id,t.grant_id) WHERE b.tenant_id=${A.T} AND g.action_key='GrantAuthority'`;
  results.review_fixes.owner={
    deny_owner:await refusal(()=>grant('staff2',A,req({X:A,to:'maker',action:'GrantAuthority',effect:'DENY'}),'sa-f-s2d')),
    revoke_owner_bootstrap:await refusal(()=>revoke('staff2',A,ob.id,'lock the owner out','sa-f-s2x')),
    owner_revokes_own_bootstrap:await refusal(()=>revoke('maker',A,ob.id,'owner drops own power','sa-f-s2o')),
  };
  results.review_fixes.owner.owner_still_reads=await canRead('maker',A);
  results.review_fixes.owner.owner_still_grants=(await grant('maker',A,req({X:A,to:'staff3',action:'PauseSite'}),'sa-f-s2ok')).state;
}
// S-2b (re-review): a delegation never shrinks a member's existing root authority (009 answers UNRESOLVED_DELEGATION for a member who holds
// a delegated grant), so delegating an action to a member who already holds a current root grant for it is refused
{
  const p=await grant('staff2',A,req({X:A,to:'staff',action:'GrantAuthority',delegable:true}),'sa-f-p1');
  const [{vt}]=await admin`SELECT valid_to vt FROM iam.authority_grant WHERE id=${p.grant_id}`;
  await sleep(1100);
  results.review_fixes.poison={
    delegate_to_owner:await refusal(()=>grant('staff',A,req({X:A,to:'maker',action:'GrantAuthority',until:new Date(vt.getTime()-1000).toISOString(),extra:{parent_grant_id:p.grant_id}}),'sa-f-p2')),
    owner_fact:(await admin`SELECT iam.root_grant_fact(${S('maker')},${A.T}::uuid,${A.R}::uuid,'GrantAuthority') f`)[0].f,
    owner_still_grants:(await grant('maker',A,req({X:A,to:'staff3',action:'approval_settings.propose'}),'sa-f-p3')).state,
  };
  // the symmetric route: a root grant to a member that holds a current or scheduled delegation of the action would be shadowed by it
  const q=await grant('maker',A,req({X:A,to:'staff',action:'ConfigureBusinessReactivation',delegable:true}),'sa-f-q1');
  const [{qt}]=await admin`SELECT valid_to qt FROM iam.authority_grant WHERE id=${q.grant_id}`;
  await sleep(1100);
  const qd=await grant('staff',A,req({X:A,to:'staff2',action:'ConfigureBusinessReactivation',from:live(30_000),until:new Date(qt.getTime()-1000).toISOString(),extra:{parent_grant_id:q.grant_id}}),'sa-f-q2');
  results.review_fixes.poison.scheduled_delegation=qd.state;
  results.review_fixes.poison.root_after_delegation=await refusal(()=>grant('maker',A,req({X:A,to:'staff2',action:'ConfigureBusinessReactivation'}),'sa-f-q3'));
}
// S-3 (no self-release): a RevokeAuthority holder cannot revoke a DENY aimed at itself
{
  const d=await grant('maker',A,req({X:A,to:'staff2',action:'PauseSite',effect:'DENY'}),'sa-f-s3d');
  await sleep(1100);
  results.review_fixes.self_deny={revoke_own_deny:await refusal(()=>revoke('staff2',A,d.grant_id,'release myself','sa-f-s3x')),
    still_denied:(await admin`SELECT iam.root_grant_fact(${S('staff2')},${A.T}::uuid,${A.R}::uuid,'PauseSite') f`)[0].f,
    owner_may_revoke:(await revoke('maker',A,d.grant_id,'owner lifts the deny','sa-f-s3o')).state};
}
// S-4 (DENY wins in delegation): a delegator denied the action cannot delegate it
{
  const p=await grant('maker',A,req({X:A,to:'staff3',action:'ResumeSite',delegable:true}),'sa-f-s4p');
  await grant('maker',A,req({X:A,to:'staff3',action:'ResumeSite',effect:'DENY'}),'sa-f-s4d');
  await sleep(1100);
  results.review_fixes.denied_delegator=await refusal(()=>grant('staff3',A,req({X:A,to:'staff',action:'ResumeSite',extra:{parent_grant_id:p.grant_id}}),'sa-f-s4x'));
}
// S-5 (D-2 proven): a grant at a scope below the tenant root is HELD with the full request preserved
{
  const E=uuid(),ES=uuid(),[{vf}]=await admin`SELECT valid_from vf FROM iam.scope_registry WHERE id=${A.R}`;
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${A.T},1,now(),now(),'Synthetic legal name',NULL,'BDT','ACTIVE','legal-sa','BD',${vf})`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${ES},${A.T},'ENTITY',${E},${vf})`;
  const sent=req({X:A,to:'staff3',scope:ES});
  const r=await grant('maker',A,sent,'sa-f-s5');
  const [s]=await admin`SELECT c.state,c.hold_reason,c.request=${admin.json(sent)}::jsonb AS kept,c.grant_id IS NULL AS no_grant FROM iam.authority_command c WHERE c.id=${r.command_id}`;
  results.review_fixes.scope_below_root={...strip(r),...s};
}

// ================================================================= epoch ==================================================================
{
  const [e]=await admin`SELECT bool_and(n=mx) gapless, sum(n)::int revisions FROM (SELECT scope_id,count(*) n,max(epoch) mx FROM iam.authority_revision GROUP BY tenant_id,scope_id) q`;
  const [o]=await admin`SELECT id,occurrence_id,actor_id,occurred_at,occurrence_hash,origin_namespace,origin_id FROM iam.authority_revision WHERE tenant_id=${A.T} ORDER BY epoch DESC LIMIT 1`;
  const [mx]=await admin`SELECT max(epoch)::int m FROM iam.authority_revision WHERE tenant_id=${A.T} AND scope_id=${A.R}`;
  const ins=(sql,epoch)=>sql`INSERT INTO iam.authority_revision (id,tenant_id,scope_id,epoch,revoked_grant_id,occurred_at,occurrence_id,change_kind,actor_id,occurrence_hash,origin_namespace,origin_id,grant_revoked_at)
    VALUES (${uuid()},${A.T},${A.R},${epoch},NULL,${o.occurred_at},${o.occurrence_id},'RESTRICT',${o.actor_id},${o.occurrence_hash},${o.origin_namespace},${o.origin_id},NULL)`;
  results.epoch={gapless:e.gapless,superuser_insert:await refusal(()=>ins(admin,mx.m+1)),
    definer_wrong_epoch:await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await ins(tx,mx.m+5);})),
    writer_insert:await refusal(()=>ins(w,mx.m+1)),
    update:await refusal(()=>admin`UPDATE iam.authority_revision SET epoch=epoch WHERE tenant_id=${A.T}`)};
}

// ================================================================= graph_lock (009 replaced, never removed) ===============================
{
  const c2=await grant('maker',A,req({X:A,to:'staff',action:'TransitionCapabilityAssignment',delegable:true,extra:{amount_cap:'40',currency:'XTS'}}),'sa-gl-p');
  await sleep(1100);
  const c3=await grant('staff',A,req({X:A,to:'staff2',action:'TransitionCapabilityAssignment',until:new Date(Date.now()+DAY-60_000).toISOString(),extra:{parent_grant_id:c2.grant_id,amount_cap:'30',currency:'XTS'}}),'sa-gl-c');
  const [c3row]=await admin`SELECT * FROM iam.authority_grant WHERE id=${c3.grant_id}`;
  const definerChild=(iso,cap)=>refusal(()=>admin.begin(iso,async tx=>{await tx`SET LOCAL ROLE c10_definer`;
    await tx`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${uuid()},${A.T},1,now(),now(),${c3row.membership_id},'TransitionCapabilityAssignment',${A.R},${c2.grant_id},${cap},${new Date(c3row.valid_from.getTime()+1)},${c3row.valid_to},NULL,'ALLOW')`;
    throw Object.assign(new Error('rolled back'),{code:'OK'});}));
  results.graph_lock={
    owner_rc_edit_keeps_009:await refusal(()=>admin`UPDATE iam.authority_grant SET amount_cap=20 WHERE id=${c3.grant_id}`),
    owner_repeatable_read_edit:await refusal(()=>admin.begin('isolation level repeatable read',tx=>tx`UPDATE iam.authority_grant SET amount_cap=20 WHERE id=${c3.grant_id}`)),
    owner_serializable_bound:await refusal(()=>admin.begin('isolation level serializable',tx=>tx`UPDATE iam.authority_grant SET amount_cap=41 WHERE id=${c3.grant_id}`)),
    owner_serializable_cycle:await refusal(()=>admin.begin('isolation level serializable',tx=>tx`UPDATE iam.authority_grant SET parent_grant_id=${c3.grant_id} WHERE id=${c2.grant_id}`)),
    definer_rc_child_over_cap:await definerChild('isolation level read committed',41),
    definer_rc_child_within_cap:await definerChild('isolation level read committed',10),
    definer_repeatable_read_child:await definerChild('isolation level repeatable read',10),
    definer_cannot_retarget:await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`UPDATE iam.authority_grant SET amount_cap=1 WHERE id=${c3.grant_id}`;})),
  };
  results.graph_lock.writer_repeatable_read=await refusal(()=>w.begin('isolation level repeatable read',async tx=>{await tx`SELECT * FROM api.bind_subject(${await token('maker')})`;
    return tx`SELECT * FROM api.grant_authority(${S('maker')},${A.T}::uuid,${tx.json(req({X:A,to:'staff3'}))},'sa-gl-rr')`;}));
}

// ================================================================= concurrency (R-04, multi-session) =====================================
results.concurrency={};
{
  // revoke vs delegation: the revoke holds the graph lock; the delegation (another session) waits, then re-reads and sees the revoked parent
  const par=await grant('maker',A,req({X:A,to:'staff',action:'TransitionCapabilityAssignment',delegable:true,extra:{amount_cap:'20',currency:'XTS'}}),'sa-cc-p');
  await sleep(1100);
  const revoker=w.begin(async tx=>{await tx`SELECT * FROM api.bind_subject(${await token('maker')})`;
    await tx`SELECT * FROM api.revoke_authority(${S('maker')},${A.T}::uuid,${par.grant_id}::uuid,'race',${'sa-cc-r'})`;await sleep(900);});
  await sleep(250);
  const deleg=refusal(()=>grant('staff',A,req({X:A,to:'staff2',action:'TransitionCapabilityAssignment',until:new Date(Date.now()+DAY-60_000).toISOString(),extra:{parent_grant_id:par.grant_id,amount_cap:'5',currency:'XTS'}}),'sa-cc-d',w2));
  await sleep(300);
  const [wt]=await mon`SELECT count(*)::int n FROM pg_stat_activity WHERE usename=${W} AND wait_event_type='Lock' AND wait_event='advisory'`;
  await revoker;
  results.concurrency.revoke_vs_delegation={delegation_waited:wt.n>=1,delegation:await deleg,
    no_partial_receipt:(await admin`SELECT count(*)::int n FROM iam.authority_command WHERE idempotency_key='sa-cc-d'`)[0].n,
    no_child:(await admin`SELECT count(*)::int n FROM iam.authority_grant WHERE parent_grant_id=${par.grant_id}`)[0].n};
}
{
  // a live reader holding the shared barrier delays a revocation; the reader saw ALLOW, the revocation then commits
  const gr=await grant('maker',A,req({X:A,to:'staff3'}),'sa-cc-read');
  await sleep(1100);
  const reader=w.begin(async tx=>{await tx`SELECT * FROM api.bind_subject(${await token('staff3')})`;
    const r=await refusal(()=>tx`SELECT * FROM api.authorize(${S('staff3')},${A.T}::uuid,${A.R}::uuid,'approval_settings.read')`);await sleep(900);return r;});
  await sleep(300);const t0=Date.now();
  const rv2=await revoke('maker',A,gr.grant_id,'reader race','sa-cc-rr',w2);
  results.concurrency.reader_vs_revoke={reader:await reader,revoke_waited:Date.now()-t0>=400,revoke:rv2.state,after:await canRead('staff3',A)};
}
{
  // two concurrent delegations from one parent (two sessions): both serialised, both committed, gap-free epochs
  const par=await grant('maker',A,req({X:A,to:'staff',action:'TransitionCapabilityAssignment',delegable:true,extra:{amount_cap:'20',currency:'XTS'}}),'sa-cc-p2');
  await sleep(1100);
  const d=(to,key,conn)=>grant('staff',A,req({X:A,to,action:'TransitionCapabilityAssignment',until:new Date(Date.now()+DAY-60_000).toISOString(),extra:{parent_grant_id:par.grant_id,amount_cap:'5',currency:'XTS'}}),key,conn).then(r=>r.state);
  const out=await Promise.all([d('staff2','sa-cc-2a',w),d('maker','sa-cc-2b',w2)]);
  const [e]=await admin`SELECT bool_and(n=mx) gapless FROM (SELECT count(*) n,max(epoch) mx FROM iam.authority_revision GROUP BY tenant_id,scope_id) q`;
  results.concurrency.two_delegations={outcomes:out,gapless:e.gapless};
  // retry on another pooled connection: the same key and payload returns the original receipt
  const again=await grant('staff',A,{...req({X:A,to:'staff2',action:'TransitionCapabilityAssignment',extra:{parent_grant_id:par.grant_id,amount_cap:'5',currency:'XTS'}}),
    ...(await admin`SELECT request FROM iam.authority_command WHERE idempotency_key='sa-cc-2a'`)[0].request},'sa-cc-2a',w2);
  results.concurrency.retry_other_connection=again.replayed;
}

process.stdout.write(JSON.stringify(results)+'\n');
const bad=Object.keys({...EXPECTED,...results}).filter(k=>JSON.stringify(results[k])!==JSON.stringify(EXPECTED[k]));
if(bad.length){console.error('UNEXPECTED: '+JSON.stringify(bad.map(k=>({section:k,expected:EXPECTED[k],got:results[k]}))));process.exitCode=1;}
} finally {
  await w.end();await w2.end();await mon.end();
  await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});
  await admin.end();
}
