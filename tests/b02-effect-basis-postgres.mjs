// M056 slice Q effect-basis hold (MC04 ruling Q-E2 of 2026-12-08, Part A; Owner decision owner_decision_b02_exit_path_2026_12_08 ka) on real
// PostgreSQL through an ACTUAL restricted LOGIN role and the real api.* functions. The ruling: a caller-supplied amount, even capped, is not an
// effect basis; with no real native effect-basis producer, HELD 55000 before any effect or committed receipt. Sections:
//   roles        census of the changed and new functions: api.enforce_effect (public stub, app grant kept), api._consume_effect_approval and
//                api._enforce_native_effect (c10_definer, SECURITY DEFINER, pinned search_path, no app / reader / PUBLIC EXECUTE, no mandatory
//                flag parameter); the app writer's direct helper calls are denied (42501)
//   engine       the private approval-only engine keeps the C1E01 reasons. Refusal probes ONLY, by the database owner, each inside a
//                transaction that is rolled back (no engine call here can produce an ALLOW: B02 has no native effect-basis producer and this
//                suite does not fabricate one, design O-6)
//   ruling       the ruling's negatives that apply to Part A: understated amount (claimed 10, real 100), wrong currency, missing / forged basis,
//                exactly at threshold, same-key retry, injected rollback; every one HELD with nothing written
//   enforcement  every scenario of tests/enforcement-postgres.mjs (the B01 CP07 contract baseline, run on 001-055 only) re-proved on the full
//                ledger: each call that reached ALLOW through api.enforce_effect is now 55000 HELD with nothing written, each refusal still
//                refuses with nothing written (the TS contract's own refusals keep their reason)
//   remediation / quorum  the direct-SQL caller amount (READ COMMITTED control, REPEATABLE READ / SERIALIZABLE) and the restricted approval
//                workflow with a policy-derived quorum: an approved request cannot manufacture an effect
//   subscription TransitionPlatformSubscription (armed database: synthetic lane, ProvisionTenant, PublishPlatformPlan, approval route):
//                ACTIVATE_FREE, its same-key retry and PROPOSE_PAID (understated 10 for a plan priced 100, and the true 100) HELD at the
//                consumer; no subscription, term, entitlement, transition, enforcement or scope decision committed
//   profile      hold_lifted_preview (acceptance:false; the SAME lift as tests/b02-profile-activation-postgres.mjs: ONLY the B-2 and B-15 CHECKs
//                dropped and the rows no writer can produce today seeded with triggers off, at the END of this run): a first activation is
//                unaffected (ACTIVE, 2 assignments); ActivateProfile SUPERSEDE and TransitionCapabilityAssignment PAUSE HELD with nothing written
//   census       no PERMITTED_* enforcement row exists after the run
// SYNTHETIC principals, tenants and evidence in a throwaway database. Usage (armed database: tests/lib-synthetic-root.mjs first):
//   node tests/b02-effect-basis-postgres.mjs local <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import util from 'node:util';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createPolicyLifecycleWriter} from '../src/policy-lifecycle-postgres.ts';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {createEnforcementContract,effectDigest} from '../src/enforcement-contract-postgres.ts';
import {seedPlan,world,makeFlow,DAY} from './lib-settings-flow.mjs';
import {syntheticRoot,platformGrant} from './lib-synthetic-root.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <armed-database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:6,onnotice:()=>{}});
const ACTION='fixture.purchase.order',TPS='TransitionPlatformSubscription',TCA='TransitionCapabilityAssignment';
const HELD='55000:HELD: effect_basis_not_native';
const NAMES=['maker','req','sign','rev1','rev2','owner','publisher','adopter','buyer','revoker','nogrant','other','stale_rr','stale_ser','rc','op',
  'laneOp','laneRev','prov','provRev','planPub','planRev'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const {seedEvidence}=makeFixtures(admin,P.maker);
const writer=createPolicyLifecycleWriter(admin);
const run=uuid().slice(0,8),W='c10_eb_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k,S=k=>'synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
const contract=createEnforcementContract(verify);
const sha=s=>createHash('sha256').update(s).digest('hex');
// SQLSTATE plus the exact refusal text; a TS-layer refusal (EnforcementHeld, no SQLSTATE) by its message.
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'ALLOWED';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
const ROLLBACK=new Error('rollback');
const rolledBack=async(db,f,iso)=>{try{await (iso?db.begin(iso,async tx=>{await f(tx);throw ROLLBACK;}):db.begin(async tx=>{await f(tx);throw ROLLBACK;}));return 'ALLOWED (rolled back)';}
  catch(e){return e===ROLLBACK?'ALLOWED (rolled back)':(e?.code?`${e.code}:${e.message}`:String(e?.message??e));}};
const live=()=>new Date(Date.now()-50);
const until=()=>new Date(Date.now()+DAY);
const rvUntil=()=>new Date(Date.now()+3600_000);
const results={},written=[];
const section=async(name,f)=>{const r={};results[name]=r;try{await f(r);}catch(e){r.error=e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
// Everything an effect path could write. Compared around every HELD call: nothing may be committed (no effect, no enforcement row, no scope
// decision, no receipt, no subscription or capability state). Authority grants are not counted: the stale-authority probes write their own DENY
// inside the refused call (test setup, not an effect).
const snapshot=async()=>(await admin`SELECT
   (SELECT count(*) FROM pol.effect_enforcement)::int AS enforcement,
   (SELECT count(*) FROM iam.scope_decision)::int AS decisions,
   (SELECT count(*) FROM ops.command_receipt)::int AS receipts,
   (SELECT count(*) FROM ops.occurrence)::int AS occurrences,
   (SELECT count(*) FROM sas.platform_subscription)::int AS subscriptions,
   (SELECT count(*) FROM sas.subscription_term_history)::int AS terms,
   (SELECT count(*) FROM sas.entitlement)::int AS entitlements,
   (SELECT count(*) FROM sas.subscription_transition)::int AS subscription_transitions,
   (SELECT count(*) FROM pro.capability_transition)::int AS capability_transitions,
   (SELECT count(*) FROM pro.capability_assignment_event)::int AS assignment_events,
   (SELECT count(*) FROM pro.capability_assignment WHERE valid_to IS NULL)::int AS open_assignments,
   (SELECT coalesce(string_agg(id::text||'='||state,',' ORDER BY id),'') FROM pro.activation_plan) AS plans,
   (SELECT count(*) FROM pol.settings_termination)::int AS terminations,
   (SELECT CASE WHEN to_regclass('fixture.purchase_effect') IS NULL THEN 0 ELSE (xpath('/row/n/text()',query_to_xml('SELECT count(*) AS n FROM fixture.purchase_effect',false,true,'')))[1]::text::int END) AS purchases`)[0];
// A call that must be refused with nothing written: returns the refusal; records the label when anything was committed.
const held=async(label,f)=>{const b=await snapshot();const r=await refusal(f);const a=await snapshot();
  if(!util.isDeepStrictEqual({...a},{...b}))written.push(label);return r;};

try {
// ================= world: tenant A (the fixture purchase action), tenant B (another tenant's subject) =================
await seedPlan(admin,P,PLAN);
const A=await world(admin,P,PLAN,'eb-a',['req','sign','rev1','rev2','owner','publisher','adopter','buyer','revoker','nogrant','stale_rr','stale_ser','rc']);
const B=await world(admin,P,PLAN,'eb-b',['other']);
for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION])await A.grant('owner',a);
await A.grant('publisher',K.PUBLISH);await A.grant('adopter',K.ADOPT);await A.grant('revoker',K.REVOKE);await A.grant('revoker',K.RESUME);await A.grant('revoker',K.READ);
await A.grant('sign','pol.genesis.intent');for(const k of ['sign','rev1','rev2','req','buyer','rc'])await A.grant(k,'ReviewAction');
await A.grant('req','RegisterRuleDefinition');await A.grant('req','PublishPolicy');
for(const k of ['buyer','rev1','stale_rr','stale_ser','rc'])await A.grant(k,ACTION);
await B.grant('other',ACTION);
const params=(o={})=>({action_key:ACTION,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,
  qualification_age_minutes:5,required_reviewer_count:2,...o});
const flow=makeFlow({admin,writer,rt,service,tok,P,A,ACTION,seedEvidence,K,params});
// The test-only module surface of tests/enforcement-postgres.mjs: a definer-owned writer in the shape a future module's native writer must have
// (api.fixture_purchase hands api.enforce_effect a CALLER amount; api.fixture_record proves an enforcement of this transaction).
await admin.unsafe(`
  CREATE SCHEMA fixture;
  CREATE TABLE fixture.purchase_effect (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, scope_id uuid NOT NULL, amount text NOT NULL, currency text NOT NULL, enforcement_id uuid NOT NULL,
    FOREIGN KEY (tenant_id,enforcement_id) REFERENCES pol.effect_enforcement(tenant_id,id));
  GRANT USAGE ON SCHEMA fixture TO c10_definer; GRANT INSERT ON fixture.purchase_effect TO c10_definer;
  CREATE FUNCTION api.fixture_purchase(p_subject text,p_tenant uuid,p_scope uuid,p_amount text,p_currency text,p_digest text,p_approval uuid,p_mandatory boolean) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $f$
  DECLARE e record; id uuid:=gen_random_uuid();
  BEGIN
    SELECT * INTO e FROM api.enforce_effect(p_subject,p_tenant,p_scope,'${ACTION}',p_amount,p_currency,p_mandatory,p_digest,p_approval);
    INSERT INTO fixture.purchase_effect VALUES (id,p_tenant,p_scope,p_amount,p_currency,e.enforcement_id);
    RETURN id;
  END $f$;
  CREATE FUNCTION api.fixture_record(p_enforcement uuid,p_tenant uuid,p_scope uuid,p_amount text,p_currency text,p_digest text) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $f$
  DECLARE id uuid:=gen_random_uuid();
  BEGIN
    PERFORM api.assert_enforced(p_enforcement,p_tenant,'${ACTION}',p_digest);
    INSERT INTO fixture.purchase_effect VALUES (id,p_tenant,p_scope,p_amount,p_currency,p_enforcement);
    RETURN id;
  END $f$;
  REVOKE ALL ON FUNCTION api.fixture_record(uuid,uuid,uuid,text,text,text) FROM PUBLIC;
  ALTER FUNCTION api.fixture_record(uuid,uuid,uuid,text,text,text) OWNER TO c10_definer;
  GRANT EXECUTE ON FUNCTION api.fixture_record(uuid,uuid,uuid,text,text,text) TO c10_app_writer;
  REVOKE ALL ON FUNCTION api.fixture_purchase(text,uuid,uuid,text,text,text,uuid,boolean) FROM PUBLIC;
  ALTER FUNCTION api.fixture_purchase(text,uuid,uuid,text,text,text,uuid,boolean) OWNER TO c10_definer;
  GRANT EXECUTE ON FUNCTION api.fixture_purchase(text,uuid,uuid,text,text,text,uuid,boolean) TO c10_app_writer;`);
const inputs=n=>({purchase:n});
// the TS enforcement contract exactly as tests/enforcement-postgres.mjs uses it (enforce, then the module's effect through api.fixture_record)
const buy=(who,{amount,currency='XTS',effect,approval=null,mandatory=false,tenant=A.T,scope=A.R}={})=>
  contract.withEnforcement(w,{authorization:tok(who),tenantId:tenant,scopeId:scope,actionKey:ACTION,amount,currency,mandatoryReview:mandatory,effectDigest:effectDigest(effect),approvalRequestId:approval},
    async(q,enf)=>{await q`SELECT api.fixture_record(${enf.enforcementId}::uuid,${tenant}::uuid,${scope}::uuid,${amount}::text,${currency}::text,${effectDigest(effect)}::text)`;return enf.outcome;});
// the direct SQL caller (remediation / quorum shape): the app writer hands its own amount, currency, mandatory flag, digest and approval
const direct=(q,{who='buyer',amount='10',currency='XTS',mandatory=false,digest=sha('direct'),approval=null,tenant=A.T,scope=A.R}={})=>
  q`SELECT * FROM api.enforce_effect(${S(who)},${tenant}::uuid,${scope}::uuid,${ACTION}::text,${amount}::text,${currency}::text,${mandatory}::boolean,${digest}::text,${approval}::uuid)`;
const engine=(tx,{who='buyer',amount='10',currency='XTS',digest=sha('engine'),approval=null,action=ACTION}={})=>
  tx`SELECT * FROM api._enforce_native_effect(${S(who)},${A.T}::uuid,${A.R}::uuid,${action}::text,${amount}::text,${currency}::text,${digest}::text,${approval}::uuid)`;
const deny=async(who,action=ACTION,db=admin)=>{const vf=new Date(Date.now()-3*DAY);
  await db`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${A.T},1,${vf},${vf},${A.m[who]},${action},${A.R},NULL,NULL,${new Date(Date.now()-50)},NULL,NULL,'DENY')`;};

// ================= roles: census of the changed and new functions; direct helper calls denied =================
await section('roles',async r=>{
  const rows=await admin`SELECT p.proname, pg_get_function_identity_arguments(p.oid) args, pg_get_userbyid(p.proowner) owner, p.prosecdef, p.proconfig::text cfg,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') w, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd, has_function_privilege('public',p.oid,'EXECUTE') pub
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname IN ('enforce_effect','_consume_effect_approval','_enforce_native_effect') ORDER BY p.proname`;
  r.functions=Object.fromEntries(rows.map(x=>[x.proname,`owner=${x.owner} definer=${x.prosecdef} config=${x.cfg} app_writer=${x.w} app_reader=${x.rd} public=${x.pub}`]));
  r.native_arguments=rows.find(x=>x.proname==='_enforce_native_effect')?.args??null;
  r.native_mandatory_parameter=rows.some(x=>x.proname==='_enforce_native_effect'&&/mandatory/.test(x.args));
  r.direct_native_call=await refusal(()=>w`SELECT * FROM api._enforce_native_effect(${S('buyer')},${A.T}::uuid,${A.R}::uuid,${ACTION},'10','XTS',${sha('x')},NULL::uuid)`);
  r.direct_consume_call=await refusal(()=>w`SELECT * FROM api._consume_effect_approval(${S('buyer')},${A.T}::uuid,${A.R}::uuid,${ACTION},${uuid()}::uuid,${uuid()}::uuid,${sha('x')})`);
  r.security_definer_outside_api=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE p.prosecdef AND s.nspname<>'api'`)[0].n;
});

// ================= before the Owner settings are EFFECTIVE =================
await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'MONETARY'});
const enf={},eng={};
enf.before_settings=await held('before_settings',()=>buy('buyer',{amount:'10',effect:inputs(1)}));
eng.source_missing=await rolledBack(admin,tx=>engine(tx,{approval:uuid()}));
const f1=await flow.propose_review_publish_adopt(params());
assert.equal((await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).settingsVersionId,f1.v.id);

// ================= engine: the private approval-only engine keeps the C1E01 reasons (owner probes, rolled back; never an ALLOW) =================
await section('engine',async r=>{
  Object.assign(r,eng);
  const dU=sha('engine-understated'),apU=await flow.approveEffect({amount:'100',currency:'XTS',effectDigest:dU});
  r.no_approval=await rolledBack(admin,tx=>engine(tx,{approval:null}));
  r.input_invalid=await rolledBack(admin,tx=>engine(tx,{amount:'1e9',approval:uuid()}));
  r.no_authority=await rolledBack(admin,tx=>engine(tx,{who:'nogrant',approval:uuid()}));
  r.currency_mismatch=await rolledBack(admin,tx=>engine(tx,{currency:'USD',approval:apU.requestId,digest:dU}));
  r.understated_against_approval=await rolledBack(admin,tx=>engine(tx,{amount:'10',approval:apU.requestId,digest:dU}));
  r.unknown_approval=await rolledBack(admin,tx=>engine(tx,{amount:'100',approval:uuid(),digest:dU}));
  r.other_digest=await rolledBack(admin,tx=>engine(tx,{amount:'100',approval:apU.requestId,digest:sha('engine-other')}));
  r.repeatable_read=await rolledBack(admin,async tx=>{await tx`SELECT 1`;return engine(tx,{amount:'100',approval:apU.requestId,digest:dU});},'isolation level repeatable read');
});

// ================= ruling: the Q-E2 negatives that apply to Part A =================
await section('ruling',async r=>{
  const eff100=inputs('real-100'),d100=effectDigest(eff100);
  const ap100=await flow.approveEffect({amount:'100',currency:'XTS',effectDigest:d100});
  // understated amount: the real effect is 100; the caller claims 10 (below the threshold, no approval), or 10 against the approval of 100
  r.understated_below_threshold=await held('understated_below_threshold',()=>w.begin(q=>direct(q,{amount:'10',digest:d100})));
  r.understated_against_approval=await held('understated_against_approval',()=>w.begin(q=>direct(q,{amount:'10',digest:d100,approval:ap100.requestId,mandatory:true})));
  r.understated_through_native_writer_shape=await held('understated_through_native_writer_shape',()=>w`SELECT api.fixture_purchase(${S('buyer')},${A.T}::uuid,${A.R}::uuid,'10','XTS',${d100},NULL::uuid,false)`);
  r.true_amount_with_approval=await held('true_amount_with_approval',()=>w.begin(q=>direct(q,{amount:'100',digest:d100,approval:ap100.requestId,mandatory:true})));
  r.wrong_currency=await held('wrong_currency',()=>w.begin(q=>direct(q,{amount:'100',currency:'USD',digest:d100,approval:ap100.requestId,mandatory:true})));
  r.missing_basis=await held('missing_basis',()=>w.begin(q=>q`SELECT * FROM api.enforce_effect(${S('buyer')},${A.T}::uuid,${A.R}::uuid,${ACTION}::text,NULL,NULL,NULL,NULL,NULL)`));
  r.forged_digest=await held('forged_digest',()=>w.begin(q=>direct(q,{digest:'not-a-digest'})));
  r.forged_approval=await held('forged_approval',()=>w.begin(q=>direct(q,{amount:'100',digest:d100,approval:uuid(),mandatory:true})));
  const effT=inputs('threshold'),dT=effectDigest(effT),apT=await flow.approveEffect({amount:'1000',currency:'XTS',effectDigest:dT});
  r.exactly_threshold_with_approval=await held('exactly_threshold_with_approval',()=>w.begin(q=>direct(q,{amount:'1000',digest:dT,approval:apT.requestId})));
  r.exactly_threshold_without_approval=await held('exactly_threshold_without_approval',()=>w.begin(q=>direct(q,{amount:'1000',digest:dT})));
  r.just_below_threshold=await held('just_below_threshold',()=>w.begin(q=>direct(q,{amount:'999.99',digest:sha('below')})));
  const dK=sha('same-key');
  r.same_key_first=await held('same_key_first',()=>w.begin(q=>direct(q,{digest:dK})));
  r.same_key_retry=await held('same_key_retry',()=>w.begin(q=>direct(q,{digest:dK})));
  // injected rollback: the effect and a failing statement in one transaction; nothing of it commits
  r.injected_rollback=await held('injected_rollback',()=>admin.begin(async tx=>{
    await tx`SELECT api.fixture_purchase(${S('buyer')},${A.T}::uuid,${A.R}::uuid,'10','XTS',${sha('rollback')},NULL::uuid,false)`;await tx`SELECT 1/0`;}));
  r.assert_enforced_unchanged=await refusal(()=>w.begin(q=>q`SELECT api.fixture_record(${uuid()}::uuid,${A.T}::uuid,${A.R}::uuid,'10','XTS',${sha('none')}::text)`));
});

// ================= enforcement: the B01 CP07 contract baseline (tests/enforcement-postgres.mjs) re-proved on 001-056 =================
await section('enforcement',async r=>{
  Object.assign(r,enf);
  // 2. formerly permitted / held at the real transaction boundary
  r.permitted_below_threshold=await held('permitted_below_threshold',()=>buy('buyer',{amount:'500',effect:inputs(2)}));
  r.replay_same_effect=await held('replay_same_effect',()=>buy('buyer',{amount:'500',effect:inputs(2)}));
  r.negatives={
    at_threshold_without_approval:await held('at_threshold_without_approval',()=>buy('buyer',{amount:'1000',effect:inputs(3)})),
    above_threshold_without_approval:await held('above_threshold_without_approval',()=>buy('buyer',{amount:'5000',effect:inputs(4)})),
    mandatory_below_threshold:await held('mandatory_below_threshold',()=>buy('buyer',{amount:'1',effect:inputs(5),mandatory:true})),
    other_currency:await held('other_currency',()=>buy('buyer',{amount:'1',currency:'USD',effect:inputs(6)})),
    no_grant_for_action:await held('no_grant_for_action',()=>buy('nogrant',{amount:'1',effect:inputs(7)})),
    other_tenants_subject:await held('other_tenants_subject',()=>buy('other',{amount:'1',effect:inputs(8)})),
    forged_token:await held('forged_token',()=>contract.withEnforcement(w,{authorization:'forged',tenantId:A.T,scopeId:A.R,actionKey:ACTION,amount:'1',currency:'XTS',mandatoryReview:false,effectDigest:effectDigest(inputs(9))},async()=>1)),
    bad_amount:await held('bad_amount',()=>buy('buyer',{amount:'1e9',effect:inputs(10)})),
    unregistered_action:await held('unregistered_action',()=>contract.withEnforcement(w,{authorization:tok('buyer'),tenantId:A.T,scopeId:A.R,actionKey:'fixture.other',amount:'1',currency:'XTS',mandatoryReview:false,effectDigest:effectDigest(inputs(11))},async()=>1)),
  };
  r.boundary_below_threshold=await held('boundary_below_threshold',()=>buy('buyer',{amount:'999.99',effect:inputs(12)}));
  r.foreign_enforcement_id=await held('foreign_enforcement_id',()=>w.begin(async q=>{const e=await contract.enforce(q,{authorization:tok('buyer'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,amount:'1',currency:'XTS',mandatoryReview:false,effectDigest:effectDigest(inputs(13))});
    await q`SELECT api.fixture_record(${e.enforcementId}::uuid,${A.T}::uuid,${A.R}::uuid,'1','XTS',${effectDigest(inputs(14))}::text)`;}));
  r.id_from_other_transaction=await held('id_from_other_transaction',()=>w.begin(q=>q`SELECT api.fixture_record(${uuid()}::uuid,${A.T}::uuid,${A.R}::uuid,'500','XTS',${effectDigest(inputs(2))}::text)`));
  // 3. formerly the approval proof
  const eff20=inputs(20),dg20=effectDigest(eff20);
  const ap20=await flow.approveEffect({amount:'5000',currency:'XTS',effectDigest:dg20});r.approval_state=ap20.state;
  r.permitted_with_approval=await held('permitted_with_approval',()=>buy('buyer',{amount:'5000',effect:eff20,approval:ap20.requestId}));
  r.approval_negatives={
    other_amount:await held('other_amount',()=>buy('buyer',{amount:'5001',effect:eff20,approval:ap20.requestId})),
    other_effect:await held('other_effect',()=>buy('buyer',{amount:'5000',effect:inputs(21),approval:ap20.requestId})),
    approval_consumed:await held('approval_consumed',()=>buy('buyer',{amount:'5000',effect:eff20,approval:ap20.requestId})),
    unknown_request:await held('unknown_request',()=>buy('buyer',{amount:'5000',effect:inputs(22),approval:uuid()})),
  };
  const eff23=inputs(23),ap23=await flow.approveEffect({requester:'buyer',reviewers:['rev1','rev2'],amount:'4000',currency:'XTS',effectDigest:effectDigest(eff23)});
  r.approval_negatives.reviewer_is_actor=await held('reviewer_is_actor',()=>buy('rev1',{amount:'4000',effect:eff23,approval:ap23.requestId}));
  const eff24=inputs(24),ap24=await flow.approveEffect({amount:'10',currency:'XTS',effectDigest:effectDigest(eff24)});
  r.mandatory_with_approval=await held('mandatory_with_approval',()=>buy('buyer',{amount:'10',effect:eff24,approval:ap24.requestId,mandatory:true}));
  // 4. formerly revalidation at commit and the barrier: the effect is HELD before either is reached
  r.revalidation_authority=await held('revalidation_authority',()=>admin.begin(async tx=>{
    await tx`SELECT api.fixture_purchase(${S('buyer')},${A.T}::uuid,${A.R}::uuid,'10','XTS',${effectDigest(inputs(30))},NULL,false)`;await deny('buyer',ACTION,tx);}));
  r.revalidation_settings=await held('revalidation_settings',()=>admin.begin(async tx=>{
    await tx`SELECT api.fixture_purchase(${S('buyer')},${A.T}::uuid,${A.R}::uuid,'10','XTS',${effectDigest(inputs(31))},NULL,false)`;
    await tx`SELECT * FROM api.end_settings(${S('revoker')},${A.T}::uuid,${A.R}::uuid,${ACTION},'SUSPEND','same-transaction suspension')`;}));
  {
    let release;const gate=new Promise(res=>release=res);
    const b=await snapshot();
    const inflight=w.begin(async q=>{const e=await contract.enforce(q,{authorization:tok('buyer'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,amount:'10',currency:'XTS',mandatoryReview:false,effectDigest:effectDigest(inputs(32))});
      await q`SELECT api.fixture_record(${e.enforcementId}::uuid,${A.T}::uuid,${A.R}::uuid,'10','XTS',${effectDigest(inputs(32))}::text)`;await gate;return e;}).then(()=>'ALLOWED',e=>e?.code?`${e.code}:${e.message}`:String(e?.message));
    await sleep(400);
    let denyDone=false;const revoking=deny('buyer').then(()=>{denyDone=true;});
    await sleep(700);const waited=!denyDone;release();
    const out=await inflight;await revoking;
    const a=await snapshot();
    r.barrier={inflight:out,revocation_waited:waited,effect_committed:a.purchases>b.purchases||a.enforcement>b.enforcement};
  }
  r.after_revocation=await held('after_revocation',()=>buy('buyer',{amount:'10',effect:inputs(33)}));
  // 5. formerly permitted under each lifecycle state (rev1 holds the action grant); the lifecycle itself is unchanged
  const end=(who,kind,reason='synthetic')=>rt.life.endSettings({authorization:tok(who),tenantId:A.T,scopeId:A.R,actionKey:ACTION,kind,reason});
  const buy2=o=>buy('rev1',o);
  const lc={};
  lc.v1=await held('lifecycle_v1',()=>buy2({amount:'10',effect:inputs(40)}));
  lc.suspend_seq=(await end('revoker','SUSPEND','audit hold')).seq;
  lc.suspended=await held('lifecycle_suspended',()=>buy2({amount:'10',effect:inputs(41)}));
  lc.resume_seq=(await end('revoker','RESUME','hold lifted')).seq;
  lc.after_resume=await held('lifecycle_after_resume',()=>buy2({amount:'10',effect:inputs(42)}));
  const f2=await flow.propose_review_publish_adopt(params({threshold_amount:'2000'}),{adopt:false});
  await rt.life.adopt({authorization:tok('adopter'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,publicationId:f2.pub.publicationId});
  lc.v2_threshold=(await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).parameters.threshold_amount;
  lc.v2=await held('lifecycle_v2',()=>buy2({amount:'1500',effect:inputs(43)}));
  lc.revoke_seq=(await end('revoker','REVOKE','retired')).seq;
  lc.revoked=await held('lifecycle_revoked',()=>buy2({amount:'1',effect:inputs(44)}));
  const f3=await flow.propose_review_publish_adopt(params({threshold_amount:'3000'}));
  lc.v3_effective=(await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).settingsVersionId===f3.v.id;
  lc.v3=await held('lifecycle_v3',()=>buy2({amount:'2500',effect:inputs(45)}));
  const f5=await flow.propose_review_publish_adopt(params({threshold_amount:'5000'}),{effectiveTo:new Date(Math.ceil((Date.now()+9000)/1000)*1000)});
  lc.v5_effective=(await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).settingsVersionId===f5.v.id;
  await sleep(10_500);
  lc.expired_effective=await rt.life.effective(tok('owner'),A.T,A.R,ACTION);
  lc.expired=await held('lifecycle_expired',()=>buy2({amount:'1',effect:inputs(46)}));
  r.lifecycle=lc;
  r.app_role_direct_table=await refusal(()=>w`SELECT * FROM pol.effect_enforcement`);
});

// ================= remediation and quorum: the direct caller amount and the restricted approval workflow =================
await section('remediation',async r=>{
  // the lifecycle above left ACTION with nothing in force: a fresh effective version for these probes
  await flow.propose_review_publish_adopt(params({threshold_amount:'1000'}));
  r.read_committed_control=await held('read_committed_control',()=>w.begin(q=>direct(q,{who:'rc',digest:sha('effect-1')})));
  r.repeatable_read_stale=await held('repeatable_read_stale',()=>w.begin('isolation level repeatable read',async q=>{await q`SELECT 1`;await deny('stale_rr');return direct(q,{who:'stale_rr',digest:sha('effect-2')});}));
  r.serializable_stale=await held('serializable_stale',()=>w.begin('isolation level serializable',async q=>{await q`SELECT 1`;await deny('stale_ser');return direct(q,{who:'stale_ser',digest:sha('effect-3')});}));
  // the restricted workflow: request -> two independent votes (the policy-derived quorum) -> APPROVED; the approved request is only a basis
  const dg=sha('effect-approval-1');
  const er=await rt.life.requestEffectApproval({authorization:tok('rc'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,amount:'5000',currency:'XTS',effectDigest:dg,reviewUntil:until()});
  r.required_reviewers=(await admin`SELECT required_reviewer_count::int n FROM pol.approval_stage_assignment WHERE request_id=${er.requestId}`)[0].n;
  await rt.life.castReview({authorization:tok('rev1'),tenantId:A.T,requestId:er.requestId,decision:'APPROVE',reason:'synthetic review'});
  r.request_state=(await rt.life.castReview({authorization:tok('rev2'),tenantId:A.T,requestId:er.requestId,decision:'APPROVE',reason:'synthetic review'})).requestState;
  await sleep(200);
  r.effect_approval_enforced=await held('effect_approval_enforced',()=>w.begin(q=>direct(q,{who:'rc',amount:'5000',digest:dg,approval:er.requestId})));
  r.effect_approval_enforced_mandatory=await held('effect_approval_enforced_mandatory',()=>w.begin(q=>direct(q,{who:'rc',amount:'5000',digest:dg,approval:er.requestId,mandatory:true})));
});

// ================= subscription: TransitionPlatformSubscription HELD at the request-payload consumer =================
await section('subscription',async r=>{
  r.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);
  const root=await syntheticRoot(admin);
  for(const [k,c] of [['laneOp','TransitionActivationLane'],['laneRev','ReviewActivationLane'],['prov','ProvisionTenant'],['provRev','ReviewTenantProvisioning'],
    ['planPub','PublishPlatformPlan'],['planRev','ReviewPlatformPlan']])await platformGrant(admin,root,{principal:P[k],capability:c});
  const I=await world(admin,P,PLAN,'eb-i',['req','sign','rev1','rev2','owner','publisher','adopter','buyer']);
  const H=supportHarness({admin,rt,service,seedEvidence,tok,P,A:I});
  await H.routePolicy({action:TPS});
  await I.grant('buyer',TPS);
  const review=async(action,digest,who)=>(await w`SELECT review_id FROM api.review_platform_command(${S(who)},${action},${digest},'APPROVE','synthetic review',${rvUntil()})`)[0].review_id;
  const laneDigest=(await admin`SELECT api._lane_request_digest('INDEPENDENT_ONBOARDING','ACTIVE',0::bigint)::text d`)[0].d;
  await w`SELECT * FROM api.transition_activation_lane(${S('laneOp')},'INDEPENDENT_ONBOARDING','ACTIVE',0::bigint,${await review('TransitionActivationLane',laneDigest,'laneRev')}::uuid,'eb-lane-on')`;
  const consent=await seedEvidence(I.T,I.R,new Date(Date.now()-3600_000),{key:'eb-consent',body:'{"consent":true}'});
  const provDigest=(await admin`SELECT api._independent_provisioning_digest(${I.T}::uuid,${consent.artifact}::uuid)::text d`)[0].d;
  r.tenant_class=(await w`SELECT * FROM api.provision_independent_tenant(${S('prov')},${I.T}::uuid,${await review('ProvisionTenant',provDigest,'provRev')}::uuid,${consent.artifact}::uuid,'eb-prov')`)[0].tenant_class;
  await sleep(300);
  const publish=async(key,kind,price,interval)=>{const from=live();
    const d=(await admin`SELECT api._plan_request_digest(${key},'1',ARRAY['cap.alpha']::text[],${kind},${price},'XTS',${from}::timestamptz,${interval},'FIXED_TERM',${kind==='FREE'?'NO_PAYABLE':null}::text)::text d`)[0].d;
    return (await w`SELECT * FROM api.publish_platform_plan(${S('planPub')},${key},'1',ARRAY['cap.alpha']::text[],${kind},${price},'XTS',${from},
      ${await review('PublishPlatformPlan',d,'planRev')}::uuid,${interval},'FIXED_TERM',${kind==='FREE'?'NO_PAYABLE':null}::text,${'eb-pub-'+key})`)[0].subject_ref;};
  const FREE=await publish('eb-free','FREE','0','NONE'),PAID=await publish('eb-paid','PAID_CANDIDATE','100','MONTH');
  const digest=async o=>(await admin`SELECT api._subscription_transition_digest(${I.T}::uuid,${o.sub}::uuid,${o.tr},${o.plan}::uuid,${o.start??null}::timestamptz,${o.end}::timestamptz,${o.ver}::bigint,NULL::uuid,NULL::timestamptz)::text d`)[0].d;
  const approve=async(dg,amount)=>{
    const rq=await rt.life.requestEffectApproval({authorization:tok('buyer'),tenantId:I.T,scopeId:I.R,actionKey:TPS,amount,currency:'XTS',effectDigest:dg,reviewUntil:until()});
    let last;for(const k of ['rev1','rev2'])last=await rt.life.castReview({authorization:tok(k),tenantId:I.T,requestId:rq.requestId,decision:'APPROVE',reason:'synthetic review'});
    const [{policy}]=await admin`SELECT policy_version_id AS policy FROM pol.approval_stage_assignment WHERE request_id=${rq.requestId}`;
    return {review:last.decisionId,policy,state:last.requestState};};
  const tps=(o,ap,key)=>w`SELECT * FROM api.transition_platform_subscription(${S('buyer')},${I.T}::uuid,${I.R}::uuid,${o.sub}::uuid,${o.tr},${o.plan}::uuid,${o.start}::timestamptz,
    ${o.end}::timestamptz,${ap.review}::uuid,${ap.policy}::uuid,${o.ver}::bigint,NULL::uuid,NULL::timestamptz,${key})`;
  const END=new Date(Date.now()+30*DAY);
  const act={sub:uuid(),tr:'ACTIVATE_FREE',plan:FREE,end:END,ver:0};
  const apAct=await approve(await digest(act),'0');r.approval_state=apAct.state;
  await sleep(300);
  const st=live();
  r.activate_free=await held('subscription_activate_free',()=>tps({...act,start:st},apAct,'eb-s-1'));
  r.activate_free_retry=await held('subscription_activate_free_retry',()=>tps({...act,start:st},apAct,'eb-s-1'));
  const prop={sub:uuid(),tr:'PROPOSE_PAID',plan:PAID,start:new Date(END.getTime()),end:new Date(END.getTime()+30*DAY),ver:0};
  const ap10=await approve(await digest(prop),'10'),ap100=await approve(await digest(prop),'100');
  r.propose_paid_understated=await held('subscription_propose_paid_understated',()=>tps(prop,ap10,'eb-s-2'));
  r.propose_paid_true_price=await held('subscription_propose_paid_true_price',()=>tps(prop,ap100,'eb-s-3'));
  r.subscriptions=(await admin`SELECT count(*)::int n FROM sas.platform_subscription WHERE tenant_id=${I.T}`)[0].n;
  r.eligible=(await admin`SELECT sas.entitlement_eligible(${I.T}::uuid,${I.R}::uuid,'cap.alpha',clock_timestamp()) e`)[0].e;
});

// ================= profile: hold_lifted_preview (acceptance:false); first activation unaffected, SUPERSEDE and C-293 HELD =================
await section('profile',async r=>{
  r.acceptance=false;r.lifted_holds=['B-2 pol.capability CHECK','B-15 aud.evidence_receipt result CHECK'];
  const PA=await world(admin,P,PLAN,'eb-pa',['req','sign','rev1','rev2','owner','publisher','adopter','op']);
  for(const a of ['ComposeProfile','PreviewActivation','ActivateProfile','RetirePack',TCA,'ConfigureBusinessReactivation'])await PA.grant('op',a);
  const H=supportHarness({admin,rt,service,seedEvidence,tok,P,A:PA});
  await H.routePolicy({action:TCA});
  await PA.grant('req',TCA);
  const approve=async dg=>{
    const rq=await rt.life.requestEffectApproval({authorization:tok('req'),tenantId:PA.T,scopeId:PA.R,actionKey:TCA,amount:'0',currency:'XTS',effectDigest:dg,reviewUntil:until()});
    let last;for(const k of ['rev1','rev2'])last=await rt.life.castReview({authorization:tok(k),tenantId:PA.T,requestId:rq.requestId,decision:'APPROVE',reason:'synthetic review'});
    const [{policy}]=await admin`SELECT policy_version_id AS policy FROM pol.approval_stage_assignment WHERE request_id=${rq.requestId}`;
    return {review:last.decisionId,policy};};
  // profiles, legal entity and businesses (as tests/b02-profile-activation-postgres.mjs setup)
  const PROFILE=uuid();
  await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),'eb-alpha-profile',
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{profile_key:'eb-alpha-profile',required_methods:['cap.alpha'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  const E=uuid(),since=new Date(PA.vf.getTime());
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${PA.T},1,now(),now(),'Synthetic legal name',NULL,'BDT','ACTIVE','legal-eb','BD',${since})`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${PA.T},'ENTITY',${E},${since})`;
  const BIZ=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${BIZ},${PA.T},1,now(),now(),'Synthetic business eb',${PROFILE},'ACTIVE','setup-eb')`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${PA.T},1,now(),now(),${BIZ},${E},${since},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${uuid()},${PA.T},'BUSINESS',${E},${BIZ},${since},NULL)`;});
  // the lift: ONLY the two hold CHECKs, then the rows no admitted writer can produce, with triggers off (disclosed, acceptance:false)
  const rel=uuid(),relAt=new Date(Date.now()-1200_000);
  await admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
    VALUES (${rel},${PA.T},1,${relAt},${relAt},'eb-l1',${sha('repo-eb')},${sha('commit-eb').slice(0,40)},${sha('build-eb')},'SYNTH-STAGING')`;
  const ID={pass:uuid(),capA:uuid(),capB:uuid(),mvA:uuid(),mvB:uuid(),pack:uuid(),rule:uuid()};
  await admin.begin(async tx=>{
    await tx`ALTER TABLE aud.evidence_receipt DROP CONSTRAINT evidence_receipt_result_check`;
    await tx`ALTER TABLE pol.capability DROP CONSTRAINT capability_platform_attestation_dependency`;
    await tx`SET LOCAL session_replication_role = replica`;
    await tx`INSERT INTO aud.evidence_receipt (id,tenant_id,version,created_at,updated_at,subject_ref,environment,test_id,artifact_hash,result,artifact_ref,subject_ref_kind,scope_id,source_receipt_id,
        occurrence_id,origin_actor_id,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at,recorded_at,source_payload,source_result,authority_decision_id)
      VALUES (${ID.pass},${PA.T},1,now(),now(),${rel},'SYNTH-STAGING','activation.proof',${'a'.repeat(64)},'PASS',${ID.pass},'aud.release_identity',${PA.R},${uuid()},
        ${uuid()},${P.maker},'hold_lifted_preview','activation.proof',now(),now(),now(),${tx.json({fixture:'hold_lifted_preview'})},'{}',${uuid()})`;
    for(const [id,k] of [[ID.capA,'cap.alpha'],[ID.capB,'cap.beta']])
      await tx`INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id)
        VALUES (${id},1,now(),now(),${k},${'handler.'+k},'v1',${ID.pass},'ACTIVE','aud.evidence_receipt',${PA.T})`;
    for(const [id,k] of [[ID.mvA,'cap.alpha/1'],[ID.mvB,'cap.beta/1']])
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${id},${PA.T},'method_version_ref',${k},${PA.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},now()-interval '1 day',NULL)`;
    for(const k of ['cap.alpha','cap.beta'])
      await tx`INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
        VALUES (${uuid()},${PA.T},1,now(),now(),NULL,${k},now()-interval '1 day',NULL,'ACTIVE','OWNED_FULL',${PA.R},'hold_lifted_preview',${uuid()},NULL,NULL)`;
  });
  await admin`INSERT INTO pro.pack_version (id,tenant_id,version,created_at,updated_at,pack_key,revision,definition,proof_ref,state,proof_ref_kind)
    VALUES (${ID.pack},${PA.T},1,now(),now(),'ebpack',1,${admin.json({family:'PACK',schema_version:'pack.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{pack_key:'ebpack',action_keys:['cap.beta'],required_pack_ids:[],exclusive_pack_ids:[],proof_id:ID.pass}})},${ID.pass},'PUBLISHED','aud.evidence_receipt')`;
  await admin`INSERT INTO pro.compatibility_rule (id,tenant_id,version,created_at,updated_at,profile_version_id,pack_version_id,rule_kind,definition,state)
    VALUES (${ID.rule},${PA.T},1,now(),now(),${PROFILE},${ID.pack},'COMPATIBLE',${admin.json({family:'COMPATIBILITY_RULE',schema_version:'rule.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},'ACTIVE')`;
  const disp=await seedEvidence(PA.T,PA.R,PA.vf,{key:'eb-disposition-plan',body:'{"disposition":"synthetic"}'});
  const compose=key=>w`SELECT * FROM api.compose_profile(${S('op')},${PA.T}::uuid,${PA.R}::uuid,${BIZ}::uuid,${PROFILE}::uuid,${[ID.pack]}::uuid[],${[ID.mvA,ID.mvB]}::uuid[],${key})`;
  const preview=plan=>w`SELECT * FROM api.preview_activation(${S('op')},${PA.T}::uuid,${PA.R}::uuid,${plan}::uuid)`;
  const activate=(plan,ph,{review=null,policy=null,disposition=null}={})=>w`SELECT * FROM api.activate_profile(${S('op')},${PA.T}::uuid,${PA.R}::uuid,${plan}::uuid,${ph},${[ID.pass]}::uuid[],${live()}::timestamptz,${review}::uuid,${policy}::uuid,${disposition}::uuid)`;
  const setMode=(m,seq,key)=>w`SELECT * FROM api.set_business_reactivation(${S('op')},${PA.T}::uuid,${PA.R}::uuid,${BIZ}::uuid,${m},${seq}::bigint,'synthetic Owner choice',${key})`;
  const composePreview=async key=>{const c=(await compose(key))[0];const p=(await preview(c.activation_plan_id))[0];return {plan:c.activation_plan_id,result:c.result,ph:p.preview_hash};};
  // first activation (no ACTIVE plan): never reaches enforcement, unaffected by Q-E2
  const p1=await composePreview('eb-l-1');
  const a1=(await activate(p1.plan,p1.ph))[0];
  r.first_activation={compose:p1.result,state:a1.state,assignments:a1.assignment_ids.length,superseded:a1.superseded_plan_id!==null,replayed:a1.replayed};
  // ActivateProfile SUPERSEDE (D-06): approved by two independent reviewers of the exact server digest, HELD at the consumer
  await setMode('SUPERSEDE',0,'eb-m-1');
  const p2=await composePreview('eb-l-2');
  const sdg=(await admin`SELECT pro.supersede_digest(${PA.T}::uuid,${p1.plan}::uuid,${p2.plan}::uuid,${disp.artifact}::uuid)::text d`)[0].d;
  const apS=await approve(sdg);
  r.supersede=await held('profile_supersede',()=>activate(p2.plan,p2.ph,{review:apS.review,policy:apS.policy,disposition:disp.artifact}));
  r.supersede_retry=await held('profile_supersede_retry',()=>activate(p2.plan,p2.ph,{review:apS.review,policy:apS.policy,disposition:disp.artifact}));
  r.plans_after=(await admin`SELECT string_agg(idempotency_key||'='||state,',' ORDER BY idempotency_key) s FROM pro.activation_plan WHERE business_id=${BIZ}`)[0].s;
  // TransitionCapabilityAssignment (C-293) PAUSE of the first plan's cap.alpha assignment, approved of its exact server digest: HELD
  const asg=(await admin`SELECT a.id FROM pro.capability_assignment a JOIN pro.activation_method_member m ON m.id=a.activation_method_member_id WHERE m.activation_plan_id=${p1.plan} AND m.action_key='cap.alpha'`)[0].id;
  const tdg=(await admin`SELECT pro.capability_transition_digest(${PA.T}::uuid,${asg}::uuid,'PAUSE',0::bigint,${disp.artifact}::uuid)::text d`)[0].d;
  const apP=await approve(tdg);
  const transition=key=>w`SELECT * FROM api.transition_capability_assignment(${S('op')},${PA.T}::uuid,${PA.R}::uuid,${asg}::uuid,'PAUSE',0::bigint,${apP.policy}::uuid,${apP.review}::uuid,${live()}::timestamptz,${disp.artifact}::uuid,${key})`;
  r.capability_pause=await held('capability_pause',()=>transition('eb-c-1'));
  r.capability_pause_retry=await held('capability_pause_retry',()=>transition('eb-c-1'));
  r.assignment_state=(await admin`SELECT pro.assignment_state(${PA.T}::uuid,${asg}::uuid) s`)[0].s;
});

// ================= census =================
results.census={
  permitted_rows:(await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE outcome IN ('PERMITTED_BELOW_THRESHOLD','PERMITTED_WITH_APPROVAL')`)[0].n,
  enforcement_rows:(await admin`SELECT count(*)::int n FROM pol.effect_enforcement`)[0].n,
  fixture_effects:(await admin`SELECT count(*)::int n FROM fixture.purchase_effect`)[0].n};
results.written=written;

// ---- exact expectations (Q-E2 Part A; the gate re-pins this receipt) ----
const NOT_RC='C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority';
const EXPECTED={
  roles:{functions:{
      _consume_effect_approval:'owner=c10_definer definer=true config={"search_path=pg_catalog, pg_temp"} app_writer=false app_reader=false public=false',
      _enforce_native_effect:'owner=c10_definer definer=true config={"search_path=pg_catalog, pg_temp"} app_writer=false app_reader=false public=false',
      enforce_effect:'owner=c10_definer definer=true config={"search_path=pg_catalog, pg_temp"} app_writer=true app_reader=false public=false'},
    native_arguments:'p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_amount text, p_currency text, p_effect_digest text, p_approval_request uuid',
    native_mandatory_parameter:false,
    direct_native_call:'42501:permission denied for function _enforce_native_effect',
    direct_consume_call:'42501:permission denied for function _consume_effect_approval',
    security_definer_outside_api:3},
  engine:{source_missing:'C1E01:enforcement_held:SOURCE_MISSING',no_approval:HELD,input_invalid:'C1E01:enforcement_held:INPUT_INVALID',no_authority:'42501:authority held',
    currency_mismatch:'C1E01:enforcement_held:CURRENCY_MISMATCH',understated_against_approval:'C1E01:enforcement_held:APPROVAL_INVALID',
    unknown_approval:'C1E01:enforcement_held:APPROVAL_INVALID',other_digest:'C1E01:enforcement_held:APPROVAL_INVALID',repeatable_read:NOT_RC},
  ruling:{understated_below_threshold:HELD,understated_against_approval:HELD,understated_through_native_writer_shape:HELD,true_amount_with_approval:HELD,
    wrong_currency:HELD,missing_basis:HELD,forged_digest:HELD,forged_approval:HELD,exactly_threshold_with_approval:HELD,exactly_threshold_without_approval:HELD,
    just_below_threshold:HELD,same_key_first:HELD,same_key_retry:HELD,injected_rollback:HELD,assert_enforced_unchanged:'C1E01:enforcement_held:NOT_ENFORCED'},
  enforcement:{before_settings:HELD,permitted_below_threshold:HELD,replay_same_effect:HELD,
    negatives:{at_threshold_without_approval:HELD,above_threshold_without_approval:HELD,mandatory_below_threshold:HELD,other_currency:HELD,no_grant_for_action:HELD,
      other_tenants_subject:HELD,forged_token:'enforcement_held:UNAUTHENTICATED',bad_amount:HELD,unregistered_action:HELD},
    boundary_below_threshold:HELD,foreign_enforcement_id:HELD,id_from_other_transaction:'C1E01:enforcement_held:NOT_ENFORCED',approval_state:'APPROVED',
    permitted_with_approval:HELD,approval_negatives:{other_amount:HELD,other_effect:HELD,approval_consumed:HELD,unknown_request:HELD,reviewer_is_actor:HELD},
    mandatory_with_approval:HELD,revalidation_authority:HELD,revalidation_settings:HELD,
    barrier:{inflight:HELD,revocation_waited:false,effect_committed:false},after_revocation:HELD,
    lifecycle:{v1:HELD,suspend_seq:1,suspended:HELD,resume_seq:2,after_resume:HELD,v2_threshold:'2000',v2:HELD,revoke_seq:1,revoked:HELD,v3_effective:true,v3:HELD,
      v5_effective:true,expired_effective:null,expired:HELD},
    app_role_direct_table:'42501:permission denied for schema pol'},
  remediation:{read_committed_control:HELD,repeatable_read_stale:HELD,serializable_stale:HELD,required_reviewers:2,request_state:'APPROVED',
    effect_approval_enforced:HELD,effect_approval_enforced_mandatory:HELD},
  subscription:{armed:true,tenant_class:'INDEPENDENT',approval_state:'APPROVED',activate_free:HELD,activate_free_retry:HELD,propose_paid_understated:HELD,
    propose_paid_true_price:HELD,subscriptions:0,eligible:false},
  profile:{acceptance:false,lifted_holds:['B-2 pol.capability CHECK','B-15 aud.evidence_receipt result CHECK'],
    first_activation:{compose:'COMPATIBLE',state:'ACTIVE',assignments:2,superseded:false,replayed:false},
    supersede:HELD,supersede_retry:HELD,plans_after:'eb-l-1=ACTIVE,eb-l-2=PREVIEWED',capability_pause:HELD,capability_pause_retry:HELD,assignment_state:'ACTIVE'},
  census:{permitted_rows:0,enforcement_rows:0,fixture_effects:0},
  written:[]};
const diff=(x,y,path,out)=>{
  if(x!==null&&y!==null&&typeof x==='object'&&typeof y==='object'&&Array.isArray(x)===Array.isArray(y)){
    for(const k of new Set([...Object.keys(x),...Object.keys(y)]))diff(x[k],y[k],path+'.'+k,out);
  }else if(!util.isDeepStrictEqual(x,y))out.push(path+': got '+JSON.stringify(x)+' expected '+JSON.stringify(y));
  return out;};
const d=diff(JSON.parse(JSON.stringify(results)),EXPECTED,'effect_basis_postgres',[]);
console.log(JSON.stringify({effect_basis_postgres:d.length?'fail':'pass',...results}));
if(d.length){console.error('effect basis mismatch ('+d.length+'):\n'+d.join('\n'));process.exitCode=1;}
} finally {
  await w.end().catch(()=>{});
  await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});
  await admin.end();
}
