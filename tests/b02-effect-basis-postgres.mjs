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
//   subscription Q-E2 Part B (MC04 ruling 2026-12-08 12:06, ACCEPT conditional): TransitionPlatformSubscription is the (c) native writer. It
//                derives amount trim_scale(plan_version.price)::text and the plan currency from the exact, digest-bound, published plan version
//                and consumes the approval through the PRIVATE api._consume_native_effect_approval. Native tests N1-N13 of design qe2_delta.md
//                §4.4 on two synthetic INDEPENDENT tenants (I, J): understated / overstated amount, request and plan currency, forged, foreign,
//                other-digest and unknown reviews, other tenant's scope and subscription, changed term end / plan / version, 0 / threshold /
//                above threshold with mandatory approval, 6 / 7 / 8 fractional digits and trailing zeros (12.50000000 -> 12.5), same-key replay
//                (no second consumption) and changed payload, injected rollback (the approval stays unconsumed), first-subscription no-row
//                concurrency (same id: stale; two ids: overlap), C1E02 authority / settings in the writer's transaction, the shared authority
//                barrier, C1E03 and revocation / settings suspension between approval and execution.
//                MC04 B02 exit ruling 2026-12-08 16:08, BEFORE exit_receipt: 056(b) one approved digest with DISTINCT valid idempotency keys
//                (sequential, concurrent, holder rollback; the public writer's version/digest precondition refuses first) and the one-use
//                invariant at the native boundary (the real private consumer twice with one real approval: 23505, no fabricated producer);
//                056(c) a capped grant never ALLOWs (UNRESOLVED_CURRENCY: above / exactly at / below the cap, other currency, FREE 0) and
//                a new governing policy version invalidates the prior approval, also when adopted inside the writer's transaction (C1E02)
//   profile      hold_lifted_preview (acceptance:false; the SAME lift as tests/b02-profile-activation-postgres.mjs: ONLY the B-2 and B-15 CHECKs
//                dropped and the rows no writer can produce today seeded with triggers off, at the END of this run): a first activation is
//                unaffected (ACTIVE, 2 assignments); ActivateProfile SUPERSEDE and TransitionCapabilityAssignment PAUSE HELD with nothing written
//   census       no PERMITTED_BELOW_THRESHOLD row; every enforcement row is PERMITTED_WITH_APPROVAL, mandatory, of the native subscription writer
// SYNTHETIC principals, tenants and evidence in a throwaway database. Usage (armed database: tests/lib-synthetic-root.mjs first):
//   node tests/b02-effect-basis-postgres.mjs local <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import util from 'node:util';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createPolicyLifecycleWriter} from '../src/policy-lifecycle-postgres.ts';
import {createApprovalSettingsService,settingsArtifactBytes} from '../src/approval-settings.ts';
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
const NAMES=['maker','capped','req','sign','rev1','rev2','owner','publisher','adopter','buyer','revoker','nogrant','other','stale_rr','stale_ser','rc','op',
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
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname IN ('enforce_effect','_consume_effect_approval','_enforce_native_effect','_consume_native_effect_approval') ORDER BY p.proname`;
  r.functions=Object.fromEntries(rows.map(x=>[x.proname,`owner=${x.owner} definer=${x.prosecdef} config=${x.cfg} app_writer=${x.w} app_reader=${x.rd} public=${x.pub}`]));
  r.native_arguments=rows.find(x=>x.proname==='_enforce_native_effect')?.args??null;
  r.native_mandatory_parameter=rows.some(x=>x.proname==='_enforce_native_effect'&&/mandatory/.test(x.args));
  r.direct_native_call=await refusal(()=>w`SELECT * FROM api._enforce_native_effect(${S('buyer')},${A.T}::uuid,${A.R}::uuid,${ACTION},'10','XTS',${sha('x')},NULL::uuid)`);
  r.direct_consume_call=await refusal(()=>w`SELECT * FROM api._consume_effect_approval(${S('buyer')},${A.T}::uuid,${A.R}::uuid,${ACTION},${uuid()}::uuid,${uuid()}::uuid,${sha('x')})`);
  // Part B (S8/S8b/S8c): the private native consumer has no app, reader or PUBLIC EXECUTE and no mandatory-flag parameter
  r.consume_native_arguments=rows.find(x=>x.proname==='_consume_native_effect_approval')?.args??null;
  r.direct_consume_native_call=await refusal(()=>w`SELECT * FROM api._consume_native_effect_approval(${S('buyer')},${A.T}::uuid,${A.R}::uuid,${TPS},${uuid()}::uuid,${uuid()}::uuid,${sha('x')},'0','XTS')`);
  r.tps_app_execute=(await admin`SELECT has_function_privilege('c10_app_writer','api.transition_platform_subscription(text,uuid,uuid,uuid,text,uuid,timestamptz,timestamptz,uuid,uuid,bigint,uuid,timestamptz,text)','EXECUTE') e`)[0].e;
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
  // O-8: canonical decimal, at most 18 integer and 6 fractional digits; no rounding, truncation or widening
  r.integer_digits_19=await rolledBack(admin,tx=>engine(tx,{amount:'1234567890123456789',approval:apU.requestId,digest:dU}));
  r.fraction_digits_7=await rolledBack(admin,tx=>engine(tx,{amount:'0.1234567',approval:apU.requestId,digest:dU}));
  r.fraction_digits_8=await rolledBack(admin,tx=>engine(tx,{amount:'0.12345678',approval:apU.requestId,digest:dU}));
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

// ================= subscription: Q-E2 Part B, TransitionPlatformSubscription as the (c) native writer (MC04 Part B ruling) =================
// The writer derives amount = trim_scale(plan_version.price)::text and currency = plan_version.currency of the exact, digest-bound, published,
// immutable plan version and passes them with its own digest to the PRIVATE api._consume_native_effect_approval; the approved request is only an
// independently matching basis. N = native path (real writer, synthetic INDEPENDENT tenants I and J), design qe2_delta.md §4.4.
await section('subscription',async r=>{
  r.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);
  const root=await syntheticRoot(admin);
  for(const [k,c] of [['laneOp','TransitionActivationLane'],['laneRev','ReviewActivationLane'],['prov','ProvisionTenant'],['provRev','ReviewTenantProvisioning'],
    ['planPub','PublishPlatformPlan'],['planRev','ReviewPlatformPlan']])await platformGrant(admin,root,{principal:P[k],capability:c});
  const I=await world(admin,P,PLAN,'eb-i',['req','sign','rev1','rev2','owner','publisher','adopter','buyer','op','revoker','capped']);
  const J=await world(admin,P,PLAN,'eb-j',['req','sign','rev1','rev2','owner','publisher','adopter','buyer']);
  const review=async(action,digest,who)=>(await w`SELECT review_id FROM api.review_platform_command(${S(who)},${action},${digest},'APPROVE','synthetic review',${rvUntil()})`)[0].review_id;
  const laneDigest=(await admin`SELECT api._lane_request_digest('INDEPENDENT_ONBOARDING','ACTIVE',0::bigint)::text d`)[0].d;
  await w`SELECT * FROM api.transition_activation_lane(${S('laneOp')},'INDEPENDENT_ONBOARDING','ACTIVE',0::bigint,${await review('TransitionActivationLane',laneDigest,'laneRev')}::uuid,'eb-lane-on')`;
  const provision=async(X,k)=>{const consent=await seedEvidence(X.T,X.R,new Date(Date.now()-3600_000),{key:'eb-consent-'+k,body:`{"consent":"${k}"}`});
    const d=(await admin`SELECT api._independent_provisioning_digest(${X.T}::uuid,${consent.artifact}::uuid)::text d`)[0].d;
    return (await w`SELECT * FROM api.provision_independent_tenant(${S('prov')},${X.T}::uuid,${await review('ProvisionTenant',d,'provRev')}::uuid,${consent.artifact}::uuid,${'eb-prov-'+k})`)[0].tenant_class;};
  r.tenant_class=await provision(I,'i');r.tenant_class_j=await provision(J,'j');
  for(const X of [I,J]){await supportHarness({admin,rt,service,seedEvidence,tok,P,A:X}).routePolicy({action:TPS});await X.grant('buyer',TPS);}
  await I.grant('op',TPS);for(const a of [K.REVOKE,K.RESUME,K.READ])await I.grant('revoker',a);
  await sleep(300);
  const publish=async(key,kind,price,interval,currency='XTS')=>{const from=live();
    const d=(await admin`SELECT api._plan_request_digest(${key},'1',ARRAY['cap.alpha']::text[],${kind},${price},${currency},${from}::timestamptz,${interval},'FIXED_TERM',${kind==='FREE'?'NO_PAYABLE':null}::text)::text d`)[0].d;
    return (await w`SELECT * FROM api.publish_platform_plan(${S('planPub')},${key},'1',ARRAY['cap.alpha']::text[],${kind},${price},${currency},${from},
      ${await review('PublishPlatformPlan',d,'planRev')}::uuid,${interval},'FIXED_TERM',${kind==='FREE'?'NO_PAYABLE':null}::text,${'eb-pub-'+key})`)[0].subject_ref;};
  const FREE=await publish('eb-free','FREE','0','NONE');
  const PL={};
  for(const [k,price,cur] of [['p100','100','XTS'],['p1000','1000','XTS'],['p5000','5000','XTS'],['p12','12.50000000','XTS'],['p6','0.123456','XTS'],
    ['p7','0.1234567','XTS'],['p8','0.12345678','XTS'],['pxtt','100','XTT']])PL[k]=await publish('eb-'+k,'PAID_CANDIDATE',price,'MONTH',cur);
  r.plan_prices={};
  for(const [k,id] of Object.entries(PL)){const [x]=await admin`SELECT p.price::text price, trim_scale(p.price)::text canonical, p.currency::text cur FROM sas.plan_version p WHERE p.id=${id}`;
    r.plan_prices[k]=`${x.price}|${x.canonical}|${x.cur}`;}
  const digest=async(X,o)=>(await admin`SELECT api._subscription_transition_digest(${X.T}::uuid,${o.sub}::uuid,${o.tr},${o.plan}::uuid,${o.start??null}::timestamptz,${o.end}::timestamptz,${o.ver}::bigint,NULL::uuid,NULL::timestamptz)::text d`)[0].d;
  const approve=async(X,dg,amount,{currency='XTS'}={})=>{
    const rq=await rt.life.requestEffectApproval({authorization:tok('buyer'),tenantId:X.T,scopeId:X.R,actionKey:TPS,amount,currency,effectDigest:dg,reviewUntil:until()});
    let last;for(const k of ['rev1','rev2'])last=await rt.life.castReview({authorization:tok(k),tenantId:X.T,requestId:rq.requestId,decision:'APPROVE',reason:'synthetic review'});
    const [{policy}]=await admin`SELECT policy_version_id AS policy FROM pol.approval_stage_assignment WHERE request_id=${rq.requestId}`;
    return {review:last.decisionId,policy,state:last.requestState,request:rq.requestId};};
  const tps=(X,o,ap,key,{who='buyer',db=w,scope=X.R}={})=>db`SELECT * FROM api.transition_platform_subscription(${S(who)},${X.T}::uuid,${scope}::uuid,${o.sub}::uuid,${o.tr},${o.plan}::uuid,${o.start}::timestamptz,
    ${o.end}::timestamptz,${ap.review}::uuid,${ap.policy}::uuid,${o.ver}::bigint,NULL::uuid,NULL::timestamptz,${key})`;
  const err=e=>e?.code?`${e.code}:${e.message}`:String(e?.message??e);
  // a committed transition: its shape and the enforcement row its subscription_transition names (one transaction: effect, enforcement, receipt)
  const ok=async(X,o,ap,key,opt)=>{try{const [x]=await tps(X,o,ap,key,opt);
      const [e]=await admin`SELECT e.amount,e.currency,e.outcome,e.mandatory_review,e.approval_request_id FROM sas.subscription_transition t
        JOIN pol.effect_enforcement e ON (e.tenant_id,e.id)=(t.tenant_id,t.enforcement_id) WHERE t.tenant_id=${X.T} AND t.idempotency_key=${key}`;
      return {state:x.state,effects:x.effect_refs.length,replayed:x.replayed,amount:e?.amount??null,currency:e?.currency??null,outcome:e?.outcome??null,
        mandatory:e?.mandatory_review??null,approval_matches:e?.approval_request_id===ap.request};}catch(e){return err(e);}};
  const consumed=async ap=>(await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE approval_request_id=${ap.request}`)[0].n;
  const eligible=async X=>(await admin`SELECT sas.entitlement_eligible(${X.T}::uuid,${X.R}::uuid,'cap.alpha',clock_timestamp()) e`)[0].e;
  const denyIn=async(X,who,db=admin)=>{const vf=new Date(Date.now()-3*DAY);
    await db`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${uuid()},${X.T},1,${vf},${vf},${X.m[who]},${TPS},${X.R},NULL,NULL,${new Date(Date.now()-50)},NULL,NULL,'DENY')`;};
  const END=new Date(Date.now()+30*DAY);

  // ---- FREE branches: actual amount 0 (the plan price), mandatory approval of exactly '0' XTS ----
  const S1=uuid(),a1={sub:S1,tr:'ACTIVATE_FREE',plan:FREE,end:END,ver:0},dA1=await digest(I,a1);
  const ap0=await approve(I,dA1,'0');r.approval_state=ap0.state;
  const apOne=await approve(I,dA1,'1'),apUsd=await approve(I,dA1,'0',{currency:'USD'}),apZeroScale=await approve(I,dA1,'0.0');
  await sleep(300);
  r.free_no_valid_review=await held('free_no_valid_review',()=>tps(I,{...a1,start:live()},{review:uuid(),policy:ap0.policy},'f-0'));      // N4
  r.free_amount_not_actual=await held('free_amount_not_actual',()=>tps(I,{...a1,start:live()},apOne,'f-0'));
  r.free_wrong_currency=await held('free_wrong_currency',()=>tps(I,{...a1,start:live()},apUsd,'f-0'));
  r.free_non_canonical_zero=await held('free_non_canonical_zero',()=>tps(I,{...a1,start:live()},apZeroScale,'f-0'));
  r.free_policy_mismatch=await held('free_policy_mismatch',()=>tps(I,{...a1,start:live()},{...ap0,policy:uuid()},'f-0'));
  r.free_repeatable_read=await held('free_repeatable_read',()=>w.begin('isolation level repeatable read',async q=>{await q`SELECT 1`;return tps(I,{...a1,start:live()},ap0,'f-0',{db:q});}));   // N13
  r.free_serializable=await held('free_serializable',()=>w.begin('isolation level serializable',async q=>{await q`SELECT 1`;return tps(I,{...a1,start:live()},ap0,'f-0',{db:q});}));
  r.free_injected_rollback=await held('free_injected_rollback',()=>w.begin(async q=>{await tps(I,{...a1,start:live()},ap0,'f-1',{db:q});await q`SELECT 1/0`;}));   // N10
  r.free_consumed_after_rollback=await consumed(ap0);
  const st1=live();
  r.free_activate=await ok(I,{...a1,start:st1},ap0,'f-1');                       // the same approval in a fresh transaction (nothing was consumed)
  r.free_replay=await ok(I,{...a1,start:st1},ap0,'f-1');                         // N9
  r.free_consumed_after_replay=await consumed(ap0);
  r.free_key_other_payload=await held('free_key_other_payload',async()=>{await sleep(5);return tps(I,{...a1,start:live()},ap0,'f-1');});   // N9b
  r.free_stale_version=await held('free_stale_version',()=>tps(I,{...a1,start:live()},ap0,'f-2'));                            // N7 (version)
  r.free_eligible=await eligible(I);
  const step=async(o,key)=>{const ap=await approve(I,await digest(I,o),'0');await sleep(150);return ok(I,{...o,start:live()},ap,key);};
  r.free_suspend=await step({sub:S1,tr:'SUSPEND',plan:FREE,end:END,ver:1},'f-s');
  r.free_eligible_suspended=await eligible(I);
  r.free_resume=await step({sub:S1,tr:'RESUME_FREE',plan:FREE,end:END,ver:2},'f-r');
  r.free_cancel=await step({sub:S1,tr:'CANCEL',plan:FREE,end:END,ver:3},'f-c');
  r.free_eligible_cancelled=await eligible(I);

  // ---- first-subscription no-row concurrency: both transactions see no row; the tenant-wide lock serializes them ----
  const race=async(oA,oB,kA,kB)=>{
    const apA=await approve(I,await digest(I,oA),'0'),apB=await approve(I,await digest(I,oB),'0');
    let release;const gate=new Promise(res=>release=res);
    const first=w.begin(async q=>{const [x]=await tps(I,{...oA,start:live()},apA,kA,{db:q});await gate;return x.state;}).catch(err);
    await sleep(400);
    let doneB=false;
    const second=w.begin(async q=>(await tps(I,{...oB,start:live()},apB,kB,{db:q}))[0].state).catch(err).finally(()=>{doneB=true;});
    await sleep(700);const waited=!doneB;release();
    return {first:await first,second:await second,second_waited:waited,consumed:(await consumed(apA))+(await consumed(apB))};};
  const S2=uuid(),E2=new Date(Date.now()+20*DAY),o2={sub:S2,tr:'ACTIVATE_FREE',plan:FREE,end:E2,ver:0};
  r.race_same_new_subscription=await race(o2,o2,'race-1a','race-1b');
  r.race_cancel=await step({sub:S2,tr:'CANCEL',plan:FREE,end:E2,ver:1},'race-1c');
  r.race_two_new_subscriptions=await race({sub:uuid(),tr:'ACTIVATE_FREE',plan:FREE,end:E2,ver:0},{sub:uuid(),tr:'ACTIVATE_FREE',plan:FREE,end:E2,ver:0},'race-2a','race-2b');

  // ---- PROPOSE_PAID: actual amount = the PAID_CANDIDATE plan price (canonical text), currency = the plan currency ----
  const pp=plan=>({sub:uuid(),tr:'PROPOSE_PAID',plan,start:new Date(END.getTime()),end:new Date(END.getTime()+30*DAY),ver:0});
  const paid=async(plan,amount,opt)=>{const o=pp(plan);return {o,ap:await approve(I,await digest(I,o),amount,opt)};};
  // N1 understated: real 100, approved 10; then the exact 100
  {const {o,ap}=await paid(PL.p100,'10');r.paid_understated=await held('paid_understated',()=>tps(I,o,ap,'p-1'));
   r.paid_understated_consumed=await consumed(ap);
   const ap100=await approve(I,await digest(I,o),'100');r.paid_true_price=await ok(I,o,ap100,'p-1');
   {const x=await paid(PL.p100,'1000');r.paid_overstated=await held('paid_overstated',()=>tps(I,x.o,x.ap,'p-1o'));}
   // cross-tenant subscription: tenant J (INDEPENDENT, own route and approval) addresses I's subscription id as a new subscription of J
   const oJ={...o,ver:0},apJ=await approve(J,await digest(J,oJ),'100');
   r.cross_tenant_subscription=await held('cross_tenant_subscription',()=>tps(J,oJ,apJ,'pj-1'));
   r.cross_tenant_subscription_consumed=await consumed(apJ);}
  // N2a request currency USD for an XTS plan; N2b plan currency XTT against settings XTS (request XTT)
  {const {o,ap}=await paid(PL.p100,'100',{currency:'USD'});r.paid_request_currency=await held('paid_request_currency',()=>tps(I,o,ap,'p-2'));}
  {const {o,ap}=await paid(PL.pxtt,'100',{currency:'XTT'});r.paid_plan_currency=await held('paid_plan_currency',()=>tps(I,o,ap,'p-3'));}
  // N3 forged / missing approval: unknown review, approval of another digest, another tenant's review, a superuser payload rewrite
  {const {o,ap}=await paid(PL.p100,'100');
   r.paid_unknown_review=await held('paid_unknown_review',()=>tps(I,o,{review:uuid(),policy:ap.policy},'p-4'));
   const other=pp(PL.p100);
   r.paid_review_of_other_digest=await held('paid_review_of_other_digest',()=>tps(I,other,ap,'p-4'));
   const [{rid}]=await admin`SELECT id AS rid FROM pol.review_decision WHERE tenant_id=${J.T} AND decision='APPROVE' ORDER BY reviewed_at DESC LIMIT 1`;
   r.paid_other_tenants_review=await held('paid_other_tenants_review',()=>tps(I,o,{review:rid,policy:ap.policy},'p-4'));
   r.paid_other_tenants_scope=await held('paid_other_tenants_scope',()=>tps(I,o,ap,'p-4',{scope:J.R}));
   r.paid_superuser_payload_rewrite=await refusal(()=>admin`UPDATE pol.action_request SET payload=jsonb_set(payload,'{amount}','"10"') WHERE id=${ap.request}`);
   // N7 changed payload between approval and commit: term end, plan, expected version
   r.paid_changed_term_end=await held('paid_changed_term_end',()=>tps(I,{...o,end:new Date(o.end.getTime()+DAY)},ap,'p-5'));
   r.paid_changed_plan=await held('paid_changed_plan',()=>tps(I,{...o,plan:PL.p1000},ap,'p-5'));
   r.paid_changed_version=await held('paid_changed_version',()=>tps(I,{...o,ver:1},ap,'p-5'));
   r.paid_unchanged=await ok(I,o,ap,'p-5');}
  // threshold 1000 with mandatory approval: exactly at, just below the approved basis, above
  {const {o,ap}=await paid(PL.p1000,'999.99');r.paid_threshold_understated=await held('paid_threshold_understated',()=>tps(I,o,ap,'p-6'));
   r.paid_at_threshold=await ok(I,o,await approve(I,await digest(I,o),'1000'),'p-6');}
  {const {o,ap}=await paid(PL.p5000,'5000');r.paid_above_threshold=await ok(I,o,ap,'p-7');}
  // O-8 canonical decimal: 12.50000000 -> 12.5 (trailing zeros only); 6 fractional digits eligible; 7 and 8 refused before any approval check
  {const {o,ap}=await paid(PL.p12,'12.50');r.dec_trailing_zero_text_mismatch=await held('dec_trailing_zero_text_mismatch',()=>tps(I,o,ap,'d-1'));
   r.dec_full_scale_request=await refusal(()=>approve(I,sha('scale'),'12.50000000'));
   r.dec_canonical=await ok(I,o,await approve(I,await digest(I,o),'12.5'),'d-1');}
  {const {o,ap}=await paid(PL.p6,'0.123456');r.dec_six=await ok(I,o,ap,'d-2');}
  {const {o,ap}=await paid(PL.p7,'0.123457');r.dec_seven=await held('dec_seven',()=>tps(I,o,ap,'d-3'));}
  {const {o,ap}=await paid(PL.p8,'0.123457');r.dec_eight=await held('dec_eight',()=>tps(I,o,ap,'d-4'));}
  // N11 commit-time revalidation (C1E02) in the writer's own transaction: everything rolls back together
  {const {o,ap}=await paid(PL.p100,'100');
   r.c1e02_authority=await held('c1e02_authority',()=>admin.begin(async tx=>{await tps(I,o,ap,'n11-a',{db:tx});await denyIn(I,'buyer',tx);}));
   r.c1e02_settings=await held('c1e02_settings',()=>admin.begin(async tx=>{await tps(I,o,ap,'n11-b',{db:tx});
     await tx`SELECT * FROM api.end_settings(${S('revoker')},${I.T}::uuid,${I.R}::uuid,${TPS},'SUSPEND','same-transaction suspension')`;}));
   r.c1e02_consumed=await consumed(ap);
   r.c1e02_then_commits=await ok(I,o,ap,'n11-c');}
  // N12 barrier: an in-flight native transition holds the shared authority barrier; a DENY waits for its commit. N6a: the approval given
  // before the DENY no longer lets the denied executor act.
  {const {o:oOp,ap:apOp}=await paid(PL.p100,'100');
   const {o,ap}=await paid(PL.p100,'100');
   let release;const gate=new Promise(res=>release=res);
   const inflight=w.begin(async q=>{const [x]=await tps(I,o,ap,'n12',{db:q});await gate;return x.state;}).catch(err);
   await sleep(400);
   let denyDone=false;const revoking=denyIn(I,'op').then(()=>{denyDone=true;});
   await sleep(700);const waited=!denyDone;release();
   r.barrier={inflight:await inflight,revocation_waited:waited};await revoking;
   r.revoked_executor=await held('revoked_executor',()=>tps(I,oOp,apOp,'n6a',{who:'op'}));}
  // N6b the Owner settings suspended between approval and execution: SOURCE_MISSING; resumed afterwards
  {const {o,ap}=await paid(PL.p100,'100');
   const end=kind=>rt.life.endSettings({authorization:tok('revoker'),tenantId:I.T,scopeId:I.R,actionKey:TPS,kind,reason:'synthetic'});
   await end('SUSPEND');
   r.settings_suspended=await held('settings_suspended',()=>tps(I,o,ap,'n6b'));
   await end('RESUME');}
  // ---- MC04 B02 exit ruling 056(b): the SAME approved digest with a DISTINCT valid idempotency key (not same-key replay) ----
  // On the public path every distinct-key refusal comes from the writer's version/digest precondition (40001 stale_expected_version, or
  // 42501 for the next version's other digest), not from approval consumption: that path shows no second consumption (consumed/transitions/
  // terms stay 1), it does not by itself prove one-use. The one-use invariant is proved at the native boundary: the real private consumer,
  // called twice with one real approval (no fabricated producer), is refused by UNIQUE (tenant, scope, action, digest); and an owner probe
  // reusing the approval with ANOTHER digest is refused by UNIQUE (tenant_id, approval_request_id) on its own.
  {const keyed=(k)=>admin`SELECT count(*)::int n FROM sas.subscription_transition WHERE tenant_id=${I.T} AND idempotency_key=${k}`.then(x=>x[0].n);
   const facts=async(o,ap)=>({consumed:await consumed(ap),transitions:(await admin`SELECT count(*)::int n FROM sas.subscription_transition WHERE tenant_id=${I.T} AND subscription_id=${o.sub}`)[0].n,
     terms:(await admin`SELECT count(*)::int n FROM sas.subscription_term_history WHERE tenant_id=${I.T} AND subscription_id=${o.sub}`)[0].n});
   // sequential: K1 commits; K2 (same approval, same digest, distinct valid key) is refused; K2 with the advanced version is another digest
   {const {o,ap}=await paid(PL.p100,'100');
    r.reuse_first=await ok(I,o,ap,'rk-1');
    r.reuse_distinct_key=await held('reuse_distinct_key',()=>tps(I,o,ap,'rk-2'));
    r.reuse_distinct_key_next_version=await held('reuse_distinct_key_next_version',()=>tps(I,{...o,ver:1},ap,'rk-3'));
    r.reuse_same_key_replay=await ok(I,o,ap,'rk-1');
    r.reuse_facts=await facts(o,ap);r.reuse_refused_keys=(await keyed('rk-2'))+(await keyed('rk-3'));}
   // concurrent: two distinct keys, ONE approval, one digest; the tenant-wide lock serializes them, the second sees the committed version
   {const {o,ap}=await paid(PL.p100,'100');
    let release;const gate=new Promise(res=>release=res);
    const first=w.begin(async q=>{const [x]=await tps(I,o,ap,'rc-1',{db:q});await gate;return x.state;}).catch(err);
    await sleep(400);let doneB=false;
    const second=w.begin(async q=>(await tps(I,o,ap,'rc-2',{db:q}))[0].state).catch(err).finally(()=>{doneB=true;});
    await sleep(700);const waited=!doneB;release();
    r.reuse_concurrent={first:await first,second:await second,second_waited:waited,...await facts(o,ap)};}
   // concurrent with rollback: the holder of the lock rolls back; the waiting distinct key then commits ONCE; a third distinct key is refused
   {const {o,ap}=await paid(PL.p100,'100');
    let release;const gate=new Promise(res=>release=res);
    const first=w.begin(async q=>{await tps(I,o,ap,'rr-1',{db:q});await gate;await q`SELECT 1/0`;}).catch(err);
    await sleep(400);let doneB=false;
    const second=w.begin(async q=>(await tps(I,o,ap,'rr-2',{db:q}))[0].state).catch(err).finally(()=>{doneB=true;});
    await sleep(700);const waited=!doneB;release();
    r.reuse_rollback_race={first:await first,second:await second,second_waited:waited};
    r.reuse_after_rollback_third=await held('reuse_after_rollback_third',()=>tps(I,o,ap,'rr-3'));
    r.reuse_rollback_facts=await facts(o,ap);}
   // native boundary: the private consumer itself, owner probe, rolled back. Twice in one transaction with one unconsumed approval; once
   // with an approval a committed transition already consumed.
   {const {o,ap}=await paid(PL.p100,'100');const dg=await digest(I,o);
    const native=(tx,a)=>tx`SELECT * FROM api._consume_native_effect_approval(${S('buyer')},${I.T}::uuid,${I.R}::uuid,${TPS},${a.review}::uuid,${a.policy}::uuid,${dg},'100','XTS')`;
    r.native_one_use_same_transaction=await rolledBack(admin,async tx=>{await native(tx,ap);await native(tx,ap);});
    r.native_one_use_single=await rolledBack(admin,tx=>native(tx,ap));
    r.native_unconsumed_after_probes=await consumed(ap);
    r.native_writer_commits=await ok(I,o,ap,'nb-1');
    r.native_after_commit=await rolledBack(admin,tx=>native(tx,ap));
    r.native_consumed=await consumed(ap);
    // the approval key alone: an owner probe re-inserts the committed row with ANOTHER digest (so the digest key cannot fire) and the same
    // approval_request_id; UNIQUE (tenant_id, approval_request_id) refuses it. Rolled back; the constraint set is read from pg_constraint.
    r.native_approval_key_other_digest=await rolledBack(admin,tx=>tx`INSERT INTO pol.effect_enforcement (id,tenant_id,scope_id,action_key,actor_id,
      authority_decision_id,amount,currency,effect_digest,mandatory_review,outcome,settings_version_id,policy_version_id,assignment_digest,proposal_digest,
      approval_request_id,observed_at) SELECT gen_random_uuid(),tenant_id,scope_id,action_key,actor_id,authority_decision_id,amount,currency,
      repeat('0',64),mandatory_review,outcome,settings_version_id,policy_version_id,assignment_digest,proposal_digest,approval_request_id,observed_at
      FROM pol.effect_enforcement WHERE approval_request_id=${ap.request}`);
    r.native_approval_consumed_after_probe=await consumed(ap);
    r.native_unique_constraints=(await admin`SELECT conname||' '||pg_get_constraintdef(oid) d FROM pg_constraint
      WHERE conrelid='pol.effect_enforcement'::regclass AND contype='u' ORDER BY conname`).map(x=>x.d);}}

  // ---- MC04 B02 exit ruling 056(c): a CAPPED grant cannot ALLOW (no qualified native cap semantics in B02) ----
  // The executor's only TransitionPlatformSubscription grant carries amount_cap: iam.root_grant_fact resolves UNRESOLVED_CURRENCY and the
  // writer refuses (42501) before any approval is consumed: cap above, exactly at and below the real amount, and against a plan in another
  // currency. All four take the same path (the fact is UNRESOLVED_CURRENCY whatever the cap value): this proves a capped grant never
  // ALLOWs in B02, not that a cap is compared to the amount. Nothing is activated; full cap semantics carry to B04 before the first money writer.
  {const capGrant=async cap=>{const vf=new Date(Date.now()-3*DAY);const id=uuid();
     await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
       VALUES (${id},${I.T},1,${vf},${vf},${I.m.capped},${TPS},${I.R},NULL,${cap}::numeric,${vf},NULL,NULL,'ALLOW')`;return id;};
   const revokeCap=id=>admin`UPDATE iam.authority_grant SET revoked_at=now() WHERE tenant_id=${I.T} AND id=${id}`;
   r.cap={};
   for(const [k,cap,plan,cur] of [['above','1000',PL.p100,'XTS'],['exact','100',PL.p100,'XTS'],['over','10',PL.p100,'XTS'],['currency_mismatch','1000',PL.pxtt,'XTT']]){
     const g=await capGrant(cap);const {o,ap}=await paid(plan,'100',{currency:cur});
     r.cap[k]=await held('cap_'+k,()=>tps(I,o,ap,'cap-'+k,{who:'capped'}));
     r.cap[k+'_consumed']=await consumed(ap);
     r.cap[k+'_fact']=(await admin`SELECT iam.root_grant_fact(${S('capped')},${I.T}::uuid,${I.R}::uuid,${TPS}) f`)[0].f;
     await revokeCap(g);}
   r.cap_free_zero=await (async()=>{const g=await capGrant('0');const o={sub:uuid(),tr:'ACTIVATE_FREE',plan:FREE,end:END,ver:0};const ap=await approve(I,await digest(I,o),'0');await sleep(150);
     const x=await held('cap_free_zero',()=>tps(I,{...o,start:live()},ap,'cap-free',{who:'capped'}));await revokeCap(g);return x;})();}

  // ---- MC04 B02 exit ruling 056(c): a NEW governing policy version invalidates the prior approval, also at the commit-time guard ----
  {const republish=async(threshold,{adopt=true}={})=>{
     const p={action_key:TPS,threshold_amount:threshold,currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,required_reviewer_count:2};
     const v=await service.propose(tok('owner'),I.T,I.R,TPS,false,p);
     const ev=await seedEvidence(I.T,I.R,I.vf,{key:'eb-rp-'+uuid().slice(0,8),body:settingsArtifactBytes(v.parameters).toString('utf8')});
     const base={tenantId:I.T,scopeId:I.R,actionKey:TPS,settingsVersionId:v.id,authorization:tok('req')};
     const vote=async id=>{let last;for(const k of ['rev1','rev2'])last=await rt.life.castReview({authorization:tok(k),tenantId:I.T,requestId:id,decision:'APPROVE',reason:'synthetic review'});return last;};
     const reg=await rt.life.requestDefinitionRegistration({...base,reviewUntil:until()});
     const def=await rt.life.registerDefinition({authorization:tok('req'),tenantId:I.T,scopeId:I.R,approvalId:(await vote(reg.requestId)).decisionId,versionKey:'eb-rp-'+uuid().slice(0,6),
       schemaVersion:'fixture.v1',artifactId:ev.artifact});
     const effFrom=new Date(Math.ceil((Date.now()+3000)/1000)*1000);
     const prq=await rt.life.requestPolicyPublication({...base,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,reviewUntil:until()});
     const pub=await rt.life.publishSettings({authorization:tok('publisher'),tenantId:I.T,scopeId:I.R,actionKey:TPS,settingsVersionId:v.id,approvalId:(await vote(prq.requestId)).decisionId,
       ruleDefinitionId:def.definitionId,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,schemaVersion:'fixture.v1'});
     await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));
     if(adopt)await rt.life.adopt({authorization:tok('adopter'),tenantId:I.T,scopeId:I.R,actionKey:TPS,publicationId:pub.publicationId});
     return pub;};
   const {o,ap}=await paid(PL.p100,'100');
   const v2=await republish('1000');
   r.policy_new_version_differs=v2.policyVersionId!==ap.policy;
   r.policy_prior_approval=await held('policy_prior_approval',()=>tps(I,o,ap,'pv-1'));
   r.policy_prior_approval_claims_new=await held('policy_prior_approval_claims_new',()=>tps(I,o,{...ap,policy:v2.policyVersionId},'pv-2'));
   r.policy_prior_consumed=await consumed(ap);
   // commit-time: an approval under v2, the writer's transaction records the effect, a v3 publication is adopted in that same transaction
   const {o:o2,ap:ap2}=await paid(PL.p100,'100');
   const v3=await republish('1000',{adopt:false});
   r.policy_commit_time=await held('policy_commit_time',()=>admin.begin(async tx=>{await tps(I,o2,ap2,'pv-3',{db:tx});
     await tx`SELECT * FROM api.adopt_settings(${S('adopter')},${I.T}::uuid,${I.R}::uuid,${TPS}::text,${v3.publicationId}::uuid)`;}));
   r.policy_commit_time_consumed=await consumed(ap2);
   r.policy_current_approval_commits=await ok(I,o2,ap2,'pv-4');
   // v3 adopted for real: an approval given under v2 is no longer valid; a fresh approval under v3 commits
   const {o:o3,ap:ap3}=await paid(PL.p100,'100');
   await rt.life.adopt({authorization:tok('adopter'),tenantId:I.T,scopeId:I.R,actionKey:TPS,publicationId:v3.publicationId});
   r.policy_v2_approval_after_v3=await held('policy_v2_approval_after_v3',()=>tps(I,o3,ap3,'pv-5'));
   const ap4=await approve(I,await digest(I,o3),'100');
   r.policy_fresh_approval_commits=await ok(I,o3,ap4,'pv-6');
   r.policy_versions_distinct=new Set([ap.policy,v2.policyVersionId,v3.policyVersionId,ap4.policy]).size;}
  r.below_threshold_rows=(await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE outcome='PERMITTED_BELOW_THRESHOLD'`)[0].n;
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
  below_threshold_rows:(await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE outcome='PERMITTED_BELOW_THRESHOLD'`)[0].n,
  native_rows:(await admin`SELECT count(*)::int n FROM pol.effect_enforcement`)[0].n,
  rows_not_from_native_writer:(await admin`SELECT count(*)::int n FROM pol.effect_enforcement e WHERE e.action_key<>${TPS}
     OR NOT EXISTS (SELECT FROM sas.subscription_transition t WHERE (t.tenant_id,t.enforcement_id)=(e.tenant_id,e.id))`)[0].n,
  rows_without_mandatory_approval:(await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE NOT mandatory_review OR approval_request_id IS NULL OR outcome<>'PERMITTED_WITH_APPROVAL'`)[0].n,
  fixture_effects:(await admin`SELECT count(*)::int n FROM fixture.purchase_effect`)[0].n};
results.written=written;

// ---- exact expectations (Q-E2 Parts A and B) ----
const NOT_RC='C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority';
const INPUT_INVALID='C1E01:enforcement_held:INPUT_INVALID',APPROVAL_INVALID='C1E01:enforcement_held:APPROVAL_INVALID',
  NOT_APPROVAL='42501:review_not_an_approval_of_this_effect',STALE='40001:stale_expected_version';
// a committed native transition: PERMITTED_WITH_APPROVAL, mandatory review, the writer-derived amount and XTS, the approval it named
const OK=(state,effects,amount)=>({state,effects,replayed:false,amount,currency:'XTS',outcome:'PERMITTED_WITH_APPROVAL',mandatory:true,approval_matches:true});
const EXPECTED={
  roles:{functions:{
      _consume_effect_approval:'owner=c10_definer definer=true config={"search_path=pg_catalog, pg_temp"} app_writer=false app_reader=false public=false',
      _enforce_native_effect:'owner=c10_definer definer=true config={"search_path=pg_catalog, pg_temp"} app_writer=false app_reader=false public=false',
      _consume_native_effect_approval:'owner=c10_definer definer=true config={"search_path=pg_catalog, pg_temp"} app_writer=false app_reader=false public=false',
      enforce_effect:'owner=c10_definer definer=true config={"search_path=pg_catalog, pg_temp"} app_writer=true app_reader=false public=false'},
    native_arguments:'p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_amount text, p_currency text, p_effect_digest text, p_approval_request uuid',
    native_mandatory_parameter:false,
    direct_native_call:'42501:permission denied for function _enforce_native_effect',
    direct_consume_call:'42501:permission denied for function _consume_effect_approval',
    consume_native_arguments:'p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_review uuid, p_policy uuid, p_digest text, p_amount text, p_currency text',
    direct_consume_native_call:'42501:permission denied for function _consume_native_effect_approval',tps_app_execute:true,
    security_definer_outside_api:3},
  engine:{source_missing:'C1E01:enforcement_held:SOURCE_MISSING',no_approval:HELD,input_invalid:'C1E01:enforcement_held:INPUT_INVALID',no_authority:'42501:authority held',
    currency_mismatch:'C1E01:enforcement_held:CURRENCY_MISMATCH',understated_against_approval:'C1E01:enforcement_held:APPROVAL_INVALID',
    unknown_approval:'C1E01:enforcement_held:APPROVAL_INVALID',other_digest:'C1E01:enforcement_held:APPROVAL_INVALID',repeatable_read:NOT_RC,
    integer_digits_19:INPUT_INVALID,fraction_digits_7:INPUT_INVALID,fraction_digits_8:INPUT_INVALID},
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
  subscription:{armed:true,tenant_class:'INDEPENDENT',tenant_class_j:'INDEPENDENT',
    plan_prices:{p100:'100.00000000|100|XTS',p1000:'1000.00000000|1000|XTS',p5000:'5000.00000000|5000|XTS',p12:'12.50000000|12.5|XTS',p6:'0.12345600|0.123456|XTS',
      p7:'0.12345670|0.1234567|XTS',p8:'0.12345678|0.12345678|XTS',pxtt:'100.00000000|100|XTT'},
    approval_state:'APPROVED',free_no_valid_review:NOT_APPROVAL,free_amount_not_actual:APPROVAL_INVALID,free_wrong_currency:APPROVAL_INVALID,
    free_non_canonical_zero:APPROVAL_INVALID,free_policy_mismatch:'23514:review_policy_version_mismatch',free_repeatable_read:NOT_RC,free_serializable:NOT_RC,
    free_injected_rollback:'22012:division by zero',free_consumed_after_rollback:0,
    free_activate:OK('ACTIVE',2,'0'),free_replay:{...OK('ACTIVE',2,'0'),replayed:true},free_consumed_after_replay:1,
    free_key_other_payload:'23505:idempotency_key_reused_with_different_payload',free_stale_version:STALE,free_eligible:true,
    free_suspend:OK('SUSPENDED',1,'0'),free_eligible_suspended:false,free_resume:OK('ACTIVE',2,'0'),free_cancel:OK('CANCELLED',1,'0'),free_eligible_cancelled:false,
    race_same_new_subscription:{first:'ACTIVE',second:STALE,second_waited:true,consumed:1},race_cancel:OK('CANCELLED',1,'0'),
    race_two_new_subscriptions:{first:'ACTIVE',second:'23514:tenant_has_an_overlapping_subscription_term',second_waited:true,consumed:1},
    paid_understated:APPROVAL_INVALID,paid_understated_consumed:0,paid_true_price:OK('PROPOSED',1,'100'),paid_overstated:APPROVAL_INVALID,
    cross_tenant_subscription:'42501:subscription_not_in_tenant',cross_tenant_subscription_consumed:0,
    paid_request_currency:APPROVAL_INVALID,paid_plan_currency:'C1E01:enforcement_held:CURRENCY_MISMATCH',
    paid_unknown_review:NOT_APPROVAL,paid_review_of_other_digest:NOT_APPROVAL,paid_other_tenants_review:NOT_APPROVAL,paid_other_tenants_scope:'42501:authority held',
    paid_superuser_payload_rewrite:'23514:action request basis or version changed outside compare-and-set',
    paid_changed_term_end:NOT_APPROVAL,paid_changed_plan:NOT_APPROVAL,paid_changed_version:STALE,paid_unchanged:OK('PROPOSED',1,'100'),
    paid_threshold_understated:APPROVAL_INVALID,paid_at_threshold:OK('PROPOSED',1,'1000'),paid_above_threshold:OK('PROPOSED',1,'5000'),
    dec_trailing_zero_text_mismatch:APPROVAL_INVALID,dec_full_scale_request:'23514:review_request_invalid',dec_canonical:OK('PROPOSED',1,'12.5'),dec_six:OK('PROPOSED',1,'0.123456'),
    dec_seven:INPUT_INVALID,dec_eight:INPUT_INVALID,
    c1e02_authority:'C1E02:enforcement_revalidation_failed:ACTOR_AUTHORITY',c1e02_settings:'C1E02:enforcement_revalidation_failed:SETTINGS_CHANGED',c1e02_consumed:0,
    c1e02_then_commits:OK('PROPOSED',1,'100'),barrier:{inflight:'PROPOSED',revocation_waited:true},revoked_executor:'42501:authority held',
    settings_suspended:'C1E01:enforcement_held:SOURCE_MISSING',below_threshold_rows:0,
    // MC04 B02 exit ruling 056(b): one approval, distinct valid keys -> exactly one consumption / effect / enforcement / receipt
    reuse_first:OK('PROPOSED',1,'100'),reuse_distinct_key:'40001:stale_expected_version',reuse_distinct_key_next_version:'42501:review_not_an_approval_of_this_effect',
    reuse_same_key_replay:{...OK('PROPOSED',1,'100'),replayed:true},reuse_facts:{consumed:1,transitions:1,terms:1},reuse_refused_keys:0,
    reuse_concurrent:{first:'PROPOSED',second:'40001:stale_expected_version',second_waited:true,consumed:1,transitions:1,terms:1},
    reuse_rollback_race:{first:'22012:division by zero',second:'PROPOSED',second_waited:true},reuse_after_rollback_third:'40001:stale_expected_version',
    reuse_rollback_facts:{consumed:1,transitions:1,terms:1},
    native_one_use_same_transaction:'23505:duplicate key value violates unique constraint "effect_enforcement_tenant_id_scope_id_action_key_effect_dig_key"',
    native_one_use_single:'ALLOWED (rolled back)',native_unconsumed_after_probes:0,native_writer_commits:OK('PROPOSED',1,'100'),
    native_after_commit:'23505:duplicate key value violates unique constraint "effect_enforcement_tenant_id_scope_id_action_key_effect_dig_key"',native_consumed:1,
    native_approval_key_other_digest:'23505:duplicate key value violates unique constraint "effect_enforcement_tenant_id_approval_request_id_key"',
    native_approval_consumed_after_probe:1,
    native_unique_constraints:['effect_enforcement_tenant_id_approval_request_id_key UNIQUE (tenant_id, approval_request_id)',
      'effect_enforcement_tenant_id_id_key UNIQUE (tenant_id, id)',
      'effect_enforcement_tenant_id_scope_id_action_key_effect_dig_key UNIQUE (tenant_id, scope_id, action_key, effect_digest)'],
    // 056(c): a capped grant never ALLOWs (UNRESOLVED_CURRENCY); a new governing policy version invalidates the prior approval, also at commit
    cap:{above:'42501:authority held',above_consumed:0,above_fact:'UNRESOLVED_CURRENCY',exact:'42501:authority held',exact_consumed:0,exact_fact:'UNRESOLVED_CURRENCY',
      over:'42501:authority held',over_consumed:0,over_fact:'UNRESOLVED_CURRENCY',currency_mismatch:'42501:authority held',currency_mismatch_consumed:0,
      currency_mismatch_fact:'UNRESOLVED_CURRENCY'},cap_free_zero:'42501:authority held',
    policy_new_version_differs:true,policy_prior_approval:APPROVAL_INVALID,policy_prior_approval_claims_new:'23514:review_policy_version_mismatch',policy_prior_consumed:0,
    policy_commit_time:'C1E02:enforcement_revalidation_failed:SETTINGS_CHANGED',policy_commit_time_consumed:0,policy_current_approval_commits:OK('PROPOSED',1,'100'),
    policy_v2_approval_after_v3:APPROVAL_INVALID,policy_fresh_approval_commits:OK('PROPOSED',1,'100'),policy_versions_distinct:3},
  profile:{acceptance:false,lifted_holds:['B-2 pol.capability CHECK','B-15 aud.evidence_receipt result CHECK'],
    first_activation:{compose:'COMPATIBLE',state:'ACTIVE',assignments:2,superseded:false,replayed:false},
    supersede:HELD,supersede_retry:HELD,plans_after:'eb-l-1=ACTIVE,eb-l-2=PREVIEWED',capability_pause:HELD,capability_pause_retry:HELD,assignment_state:'ACTIVE'},
  census:{below_threshold_rows:0,native_rows:21,rows_not_from_native_writer:0,rows_without_mandatory_approval:0,fixture_effects:0},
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
