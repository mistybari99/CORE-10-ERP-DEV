// B02 slice E: request lifecycle and typed non-monetary requests (migration 052). Owner decision C10-DEC-0013, thread contracts C10-DEC-0016,
// MC04 rulings 2026-12-07. Real PostgreSQL through an ACTUAL restricted LOGIN role (a member of c10_app_writer) and the real api.* functions.
// Acceptance this suite pins:
//   FND-B02-17 (POL FG-04)  TransitionRequest (/commands/189) WITHDRAW / EXPIRE with expected version, ReviewAction (/commands/7) ACKNOWLEDGE
//                           and the full C/7 contract (expected request version, stage assignment, stage key, payload hash, route version).
//   FND-B02-18 (POL FG-05)  typed non-monetary RequestAction (/commands/5) with NO amount (the MONETARY "0" workaround is not used and is
//                           refused for a typed request), AdoptRequest (/commands/6) and the first pol.review_intent_consumption writer (T/460).
//   MC04                    the M041 reviewer floor (quorum from the policy, never stated, never zero; the requester never reviews), one
//                           decision per reviewer and stage, no approval reused, D-N-02 whitespace-only reasons refused.
//   MC04 binding            an approval is never reused for another action or payload: the owning writer passes its own action key and
//                           the digest of the effect it writes; another action's writer, or the same action with another effect digest,
//                           is refused under the request lock, and both values are in the consumption's normalized apply digest.
//                           The legacy 5-argument cast_review refuses a typed request (a typed request is reviewed only through ReviewAction,
//                           with its receipt, audit record, expected version and payload hash).
//   K-4                     one concurrency test per writer: RequestAction same key, ReviewAction ACKNOWLEDGE vs WITHDRAW (both orders),
//                           legacy cast_review vs WITHDRAW on a monetary request (the replaced cast_review takes the request lock after the
//                           authority graph),
//                           double consumption of one review intent (two keys) and the same key twice.
//   H2                      the new tenant table pol.request_transition is FORCE RLS with tenant-scoped definer policies; cross-tenant ids
//                           are refused; a caller-preset tenant context is ignored inside and restored on return.
// Sections: roles, request, review, transition, adopt, concurrency, audit, h2, read_committed, held.
// FIXTURES. Native wherever a writer exists. NON-NATIVE rows, each disclosed where it is written:
//   N-1 e_fixture.adopt_note: a synthetic OWNING-DOMAIN writer for action fixture.note.publish (SECURITY DEFINER, owner c10_definer) created
//       by the database owner in this throwaway database only. No domain writer adopts a typed request yet (the public AdoptRequest is HELD);
//       this fixture shows the T/460 contract: it calls the private api._adopt_request with ITS OWN action key and the digest of the effect it
//       writes, then writes that effect row in the same transaction (p_fail proves atomicity).
//   N-2 the route policy (tests/b02-synthetic-harness.mjs routePolicy, quorum 2) and evidence artifacts (lib-pg-fixtures seedEvidence) go
//       through their legitimate writers with every trigger on; grants are inserted by the database owner as in every B02 suite.
//   N-3 the DB-guard probes insert or update rows directly as the database owner (rolled back) to show that each guard holds for every writer.
// SYNTHETIC principals, tenants and evidence in a throwaway database. Usage:
//   node tests/b02-request-lifecycle-postgres.mjs local <unix-socket-dir> <database>
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {seedPlan,world,DAY} from './lib-settings-flow.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const NAMES=['maker','owner','req','req2','sign','rev1','rev2','rev3','publisher','adopter','other','outsider','bowner','breq'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const run=uuid().slice(0,8),W='c10_rl_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const w2=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const w3=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k,S=k=>'synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
// SQLSTATE plus the exact refusal text, so a different refusal with the same SQLSTATE cannot pass for the one under test.
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const results={};
const section=async(name,f)=>{const r={};results[name]=r;try{await f(r);}catch(e){r.error=e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
let nk=0;const key=t=>`rl-${t}-${++nk}`;
const ROLLBACK=new Error('rollback');
const rolledBack=async f=>{let out;try{await admin.begin(async tx=>{out=await f(tx);throw ROLLBACK;});}catch(e){if(e!==ROLLBACK)return e?.code?`${e.code}:${e.message}`:String(e?.message);}return out;};
const NOTE='fixture.note.publish',NOTE2='fixture.note.other',MONEY='fixture.route.policy',H0='0'.repeat(64);
const NOTE_PAYLOAD={note:'synthetic note',n:1};
const HELD_TR='55000:HELD: a TransitionRequest RETURN is not decided; a reviewer returns a request with ReviewAction RETURN';
const HELD_AD=`55000:HELD: no owning-domain handler adopts action ${NOTE}; an adoption happens only inside the owning writer`;

let A,B,ev={};
// ---- API wrappers (restricted LOGIN role)
const reqAction=(who,o={},db=w)=>db`SELECT * FROM api.request_action(${S(who)},${o.T??A.T}::uuid,${o.R??A.R}::uuid,${o.action??NOTE},
  ${'payload' in o?o.payload:NOTE_PAYLOAD}::jsonb,${'reason' in o?o.reason:'synthetic request'},${o.evidence??[]}::uuid[],
  ${o.sev??null}::bigint,${o.until??new Date(Date.now()+DAY)}::timestamptz,${'key' in o?o.key:key('ra')})`.then(r=>r[0]);
const info=async id=>(await admin`SELECT r.version::int v, r.payload_hash::text h, r.state, s.id stage, s.stage_key sk,
    coalesce(s.genesis_route_id,s.policy_version_id) route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id)
    WHERE r.id=${id} ORDER BY s.stage_order LIMIT 1`)[0];
const review=async(who,id,o={},db=w)=>{const i=await info(id);return db`SELECT * FROM api.review_action(${S(who)},${o.T??A.T}::uuid,${id}::uuid,${o.decision??'APPROVE'},
  ${'reason' in o?o.reason:'synthetic review'},${o.evidence??[]}::uuid[],${'v' in o?o.v:i.v}::bigint,${o.sk??i.sk},${o.h??i.h},${o.route??i.route}::uuid,
  ${o.stage??i.stage}::uuid,${'key' in o?o.key:key('rv')})`.then(r=>r[0]);};
const transition=async(who,id,o={},db=w)=>{const v='v' in o?o.v:(await info(id)).v;return db`SELECT * FROM api.transition_request(${S(who)},${o.T??A.T}::uuid,${id}::uuid,
  ${o.t??'WITHDRAW'},${'reason' in o?o.reason:'synthetic transition'},${v}::bigint,${'key' in o?o.key:key('tr')})`.then(r=>r[0]);};
const adoptPublic=async(who,id,o={},db=w)=>{const i=await info(id);return db`SELECT * FROM api.adopt_request(${S(who)},${o.T??A.T}::uuid,${id}::uuid,${'v' in o?o.v:i.v}::bigint,
  ${o.h??i.h},${o.evidence??[]}::uuid[],${o.occ??null}::uuid,${o.exc??null}::uuid,${'key' in o?o.key:key('ap')})`.then(r=>r[0]);};
// the fixture writer writes the effect it is given (default: exactly the approved NOTE payload)
const adoptOwner=async(who,id,o={},db=w)=>{const i=await info(id);return db`SELECT * FROM e_fixture.adopt_note(${S(who)},${o.T??A.T}::uuid,${id}::uuid,${'v' in o?o.v:i.v}::bigint,
  ${o.h??i.h},${o.effect??NOTE_PAYLOAD}::jsonb,${'key' in o?o.key:key('ad')},${o.fail??false})`.then(r=>r[0]);};
const money=async(digest='b'.repeat(64))=>(await w`SELECT * FROM api.request_effect_approval(${S('req')},${A.T}::uuid,${A.R}::uuid,${MONEY},'1500','XTS',${digest},
  ${new Date(Date.now()+DAY)}::timestamptz,NULL)`)[0].request_id;
const castReview=(who,id,db=w)=>db`SELECT * FROM api.cast_review(${S(who)},${A.T}::uuid,${id}::uuid,'APPROVE','synthetic legacy review')`.then(r=>r[0]);
const approve=async id=>{await review('rev1',id);return review('rev2',id);};
const state=async id=>(await admin`SELECT state||':'||version AS s FROM pol.action_request WHERE id=${id}`)[0].s;
const pick=(r,ks)=>r&&Object.fromEntries(ks.map(k=>[k,typeof r[k]==='bigint'||(typeof r[k]==='string'&&/^[0-9]+$/.test(r[k])&&['version','request_version','required_reviewers'].includes(k))?Number(r[k]):r[k]]));
const shape=r=>pick(r,['state','version','request_status','stage_state','request_version','required_reviewers','replayed','effects']);

try {
// ================================================================= world =================================================================
await seedPlan(admin,P,PLAN);
A=await world(admin,P,PLAN,'rl-a',NAMES.filter(n=>!['maker','outsider','bowner','breq'].includes(n)));
B=await world(admin,P,PLAN,'rl-b',['bowner','breq']);
const {seedEvidence}=makeFixtures(admin,P.maker);
const H=supportHarness({admin,rt,service,seedEvidence,tok,P,A});
const route=await H.routePolicy({quorum:2});
await H.grant('owner','approval_settings.register_action');
await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:NOTE,subjectKind:'NONMONETARY'});
for(const k of ['req','req2'])await H.grant(k,NOTE);
await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:NOTE2,subjectKind:'NONMONETARY'});
await H.grant('req',NOTE2);
for(const k of ['req','rev3','owner'])await H.grant(k,'TransitionRequest');
for(const k of ['rev3','owner','req'])await H.grant(k,'ReviewAction');
await H.grant('req',MONEY);await H.grant('req','fixture.unregistered');
const old=new Date(Date.now()-3600_000);
ev.a1=await seedEvidence(A.T,A.R,old,{key:'rl-a1',body:'{"rl":"a1"}'});
ev.a2=await seedEvidence(A.T,A.R,old,{key:'rl-a2',body:'{"rl":"a2"}'});
ev.b1=await seedEvidence(B.T,B.R,old,{key:'rl-b1',body:'{"rl":"b1"}'});
// N-1: the synthetic owning-domain writer (see the header).
await admin.unsafe(`CREATE SCHEMA e_fixture;
CREATE TABLE e_fixture.effect (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, request_id uuid NOT NULL, effect jsonb NOT NULL);
GRANT USAGE ON SCHEMA e_fixture TO c10_app_writer, c10_definer; GRANT SELECT, INSERT ON e_fixture.effect TO c10_definer;
CREATE FUNCTION e_fixture.adopt_note(p_subject text, p_tenant uuid, p_request uuid, p_version bigint, p_hash text, p_effect jsonb, p_key text, p_fail boolean)
RETURNS TABLE (state text, version bigint, replayed boolean, effects integer, receipt_id uuid, consumption_id uuid, approved_payload jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $f$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); eid uuid := gen_random_uuid(); a record;
BEGIN
    -- this writer owns ONE action and binds the exact effect it writes
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, p_request, 'fixture.note.publish', p_version, p_hash, api._payload_hash(p_effect),
        ARRAY[eid], jsonb_build_object('note_id', eid::text), p_key);
    IF NOT a.replayed THEN INSERT INTO e_fixture.effect VALUES (eid, p_tenant, p_request, p_effect); END IF;
    IF p_fail THEN RAISE EXCEPTION 'fixture effect failed' USING ERRCODE='P0001'; END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN QUERY SELECT a.state, a.request_version, a.replayed, (SELECT count(*)::int FROM e_fixture.effect e WHERE e.request_id=p_request), a.target_receipt_id, a.consumption_id,
        a.approved_payload;
END $f$;
ALTER FUNCTION e_fixture.adopt_note(text,uuid,uuid,bigint,text,jsonb,text,boolean) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION e_fixture.adopt_note(text,uuid,uuid,bigint,text,jsonb,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION e_fixture.adopt_note(text,uuid,uuid,bigint,text,jsonb,text,boolean) TO c10_app_writer;`);
results.fixture={route_quorum:route.quorum,evidence:Object.keys(ev).length};

// ================================================================= roles =================================================================
await section('roles',async ro=>{
  const FNS=['api.request_action(text,uuid,uuid,text,jsonb,text,uuid[],bigint,timestamptz,text)',
    'api.review_action(text,uuid,uuid,text,text,uuid[],bigint,text,text,uuid,uuid,text)',
    'api.transition_request(text,uuid,uuid,text,text,bigint,text)',
    'api.adopt_request(text,uuid,uuid,bigint,text,uuid[],uuid,uuid,text)'];
  const INTERNAL=['api._adopt_request(text,uuid,uuid,text,bigint,text,text,uuid[],jsonb,text)'];
  const TABLE='pol.request_transition';
  ro.functions_present=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,...INTERNAL]}::text[]) f WHERE to_regprocedure(f) IS NOT NULL`)[0].n;
  ro.table_present=(await admin`SELECT to_regclass(${TABLE}) IS NOT NULL AS t`)[0].t;
  if(ro.functions_present<5||!ro.table_present)throw new Error('slice-E objects absent');
  for(const r of ['c10_app_writer','c10_app_reader']){
    ro[r]={public_functions:(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
      internal:(await admin`SELECT count(*)::int n FROM unnest(${INTERNAL}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
      tables:(await admin`SELECT count(*)::int n FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p WHERE has_table_privilege(${r},${TABLE},p)`)[0].n};
  }
  ro.public_execute=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,...INTERNAL]}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE p.proacl IS NULL OR EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee=0)`)[0].n;
  ro.writers_definer_owned_pinned=(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE pg_get_userbyid(p.proowner)='c10_definer' AND p.prosecdef AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
  ro.internal_definer_owned_invoker=(await admin`SELECT count(*)::int n FROM unnest(${INTERNAL}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE pg_get_userbyid(p.proowner)='c10_definer' AND NOT p.prosecdef AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
  ro.no_custom_parameter_set=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,...INTERNAL]}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE NOT coalesce(array_to_string(p.proconfig,',') LIKE '%c10.%',false)`)[0].n;
  ro.cast_review_kept=(await admin`SELECT pg_get_userbyid(p.proowner)||':'||p.prosecdef||':'||has_function_privilege('c10_app_writer',p.oid,'EXECUTE') s FROM pg_proc p
    WHERE p.oid='api.cast_review(text,uuid,uuid,text,text)'::regprocedure`)[0].s;
  ro.enforce_effect_app_execute=(await admin`SELECT has_function_privilege('c10_app_writer','api.enforce_effect(text,uuid,uuid,text,text,text,boolean,text,uuid)','EXECUTE') e`)[0].e;
  ro.forced_rls=(await admin`SELECT relrowsecurity AND relforcerowsecurity AS f FROM pg_class WHERE oid=${TABLE}::regclass`)[0].f;
  ro.policies=(await admin`SELECT array_agg(policyname||':'||cmd||':'||coalesce(qual,with_check) ORDER BY policyname) a FROM pg_policies WHERE schemaname='pol' AND tablename='request_transition'`)[0].a;
  ro.consumption_insert=(await admin`SELECT has_table_privilege('c10_definer','pol.review_intent_consumption','INSERT') AS i,
    (SELECT array_agg(policyname||':'||cmd ORDER BY policyname) FROM pg_policies WHERE schemaname='pol' AND tablename='review_intent_consumption') AS p`)[0];
  ro.security_definer_outside_api=(await admin`SELECT array_agg(n.nspname||'.'||p.proname ORDER BY n.nspname||'.'||p.proname) f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE p.prosecdef AND n.nspname NOT IN ('api','e_fixture')`)[0].f;
  ro.registry=(await admin`SELECT action_key||':'||subject_kind||':'||handler||':'||handler_migration||':'||state||':'||first_owner_default r FROM iam.grantable_action WHERE action_key IN ('TransitionRequest','AdoptRequest','RequestAction')`).map(x=>x.r);
  ro.writer_reads_table=await refusal(()=>w`SELECT 1 FROM pol.request_transition`);
  ro.writer_calls_internal=await refusal(()=>w`SELECT * FROM api._adopt_request('x',${A.T}::uuid,${uuid()}::uuid,${NOTE},1,${H0},${H0},NULL,NULL,'k')`);
  ro.receipt_constraints=(await admin`SELECT array_agg(conname ORDER BY conname) c FROM pg_constraint WHERE conrelid='ops.command_receipt'::regclass
    AND conname IN ('b01_receipt_evidence','command_receipt_request_ref_check','command_receipt_intent_ref_check','command_receipt_request_fk')`)[0].c;
});

// ================================================================= request (C/5) =================================================================
let R1,R2;
await section('request',async rq=>{
  const k1=key('ra'),until=new Date(Date.now()+DAY);
  const r=await reqAction('req',{key:k1,evidence:[ev.a1.artifact],sev:7,until});R1=r.request_id;
  rq.created={...shape(r),route_is_policy:r.route_version_id===route.policyVersionId,audit:Number(r.audit_seq)>0};
  rq.stored=(await admin`SELECT r.state, r.version::int, r.action_key, (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(r.payload) k) AS keys,
      r.payload->>'family_key' AS family, r.payload ? 'amount' AS has_amount, r.payload->>'source_expected_version' AS sev, jsonb_array_length(r.payload->'evidence_ids') AS evidence,
      r.payload_hash=api._payload_hash(r.payload) AS hash_ok, b.mode, b.intent_version, b.target_direct_version, b.valid_until>now() AS window_open,
      (SELECT count(*)::int FROM pol.approval_stage_assignment s WHERE s.request_id=r.id) AS stages,
      (SELECT s.stage_key||':'||s.required_reviewer_count||':'||s.state FROM pol.approval_stage_assignment s WHERE s.request_id=r.id) AS stage,
      c.action_key||':'||c.state||':'||c.contract_version AS receipt, c.actor_id=r.requested_by AS receipt_actor
    FROM pol.action_request r JOIN pol.review_intent_binding b ON (b.tenant_id,b.request_id)=(r.tenant_id,r.id) JOIN ops.command_receipt c ON c.id=b.creation_receipt_id
    WHERE r.id=${R1}`)[0];
  const rp=await reqAction('req',{key:k1,evidence:[ev.a1.artifact],sev:7,until});
  rq.same_key_other_window=await refusal(()=>reqAction('req',{key:k1,evidence:[ev.a1.artifact],sev:7}));
  rq.replay={replayed:rp.replayed,same:rp.request_id===R1,version:Number(rp.version)};
  rq.same_key_other_payload=await refusal(()=>reqAction('req',{key:k1,payload:{note:'other'},until}));
  rq.same_key_other_actor=await refusal(()=>reqAction('req2',{key:k1,evidence:[ev.a1.artifact],sev:7,until}));
  rq.whitespace_reason=await refusal(()=>reqAction('req',{reason:'   \t '}));
  rq.empty_reason=await refusal(()=>reqAction('req',{reason:''}));
  rq.payload_not_object=await refusal(()=>reqAction('req',{payload:[1,2]}));
  rq.bad_action_key=await refusal(()=>reqAction('req',{action:'bad key'}));
  rq.window_in_past=await refusal(()=>reqAction('req',{until:new Date(Date.now()-1000)}));
  rq.negative_source_version=await refusal(()=>reqAction('req',{sev:-1}));
  rq.duplicate_evidence=await refusal(()=>reqAction('req',{evidence:[ev.a1.artifact,ev.a1.artifact]}));
  rq.reserved_review=await refusal(()=>reqAction('req',{action:'ReviewAction'}));
  rq.reserved_settings=await refusal(()=>reqAction('req',{action:'approval_settings.read'}));
  rq.no_authority=await refusal(()=>reqAction('other'));
  rq.outsider=await refusal(()=>reqAction('outsider'));
  rq.unregistered_action=await refusal(()=>reqAction('req',{action:'fixture.unregistered'}));
  rq.monetary_action=await refusal(()=>reqAction('req',{action:MONEY}));
  rq.foreign_evidence=await refusal(()=>reqAction('req',{evidence:[ev.b1.artifact]}));
  rq.unknown_evidence=await refusal(()=>reqAction('req',{evidence:[uuid()]}));
  // the MONETARY "0" workaround: TransitionCapabilityAssignment is registered MONETARY in iam.grantable_action (048). A tenant that registers it
  // NONMONETARY cannot use the typed path for it (registry drift), and no typed request ever carries an amount.
  await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:'TransitionCapabilityAssignment',subjectKind:'NONMONETARY'})
    .then(()=>rq.drift_registered='OK',e=>rq.drift_registered=e?.code?`${e.code}:${e.message}`:String(e?.message));
  await H.grant('req','TransitionCapabilityAssignment');
  rq.registry_drift=await refusal(()=>reqAction('req',{action:'TransitionCapabilityAssignment'}));
  // tenant B has no policy in force: no review route, no default
  await B.grant('bowner','approval_settings.register_action');await B.grant('breq',NOTE);
  await rt.life.registerActionSubject({authorization:tok('bowner'),tenantId:B.T,scopeId:B.R,actionKey:NOTE,subjectKind:'NONMONETARY'});
  rq.no_route_policy=await refusal(()=>reqAction('breq',{T:B.T,R:B.R}));
  rq.nothing_written_by_refusals=(await admin`SELECT count(*)::int n FROM pol.action_request WHERE tenant_id=${A.T} AND action_key<>${NOTE} AND payload->>'family_key'='NONMONETARY_REQUEST'`)[0].n;
  // DB guard (every writer): the typed family is exact; an amount, a blank reason or an untyped NONMONETARY payload is refused.
  const direct=(payload,tx)=>tx`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
    VALUES (${uuid()},${A.T},1,statement_timestamp(),statement_timestamp(),${A.R},${NOTE},${H0},${tx.json(payload)},${P.req},NULL,'SUBMITTED')`.then(()=>'OK');
  const base={family_key:'NONMONETARY_REQUEST',action_key:NOTE,requested_payload:{},reason:'synthetic',evidence_ids:[]};
  rq.owner_typed_ok=await rolledBack(tx=>direct(base,tx));
  rq.owner_typed_with_amount=await rolledBack(tx=>direct({...base,amount:'0'},tx));
  rq.owner_typed_blank_reason=await rolledBack(tx=>direct({...base,reason:'  '},tx));
  rq.owner_untyped_nonmonetary=await rolledBack(tx=>direct({amount:'0',currency:'XTS',effect_digest:H0},tx));
  rq.owner_typed_other_action=await rolledBack(tx=>direct({...base,action_key:'fixture.other'},tx));
});

// ================================================================= review (C/7) =================================================================
await section('review',async rv=>{
  const kA=key('rv');
  const ack=await review('rev3',R1,{decision:'ACKNOWLEDGE',key:kA,evidence:[ev.a2.artifact]});
  rv.acknowledge=shape(ack);
  const ackR=await review('rev3',R1,{decision:'ACKNOWLEDGE',key:kA,evidence:[ev.a2.artifact],v:1});
  rv.acknowledge_replay={replayed:ackR.replayed,same:ackR.review_id===ack.review_id};
  rv.same_key_other_payload=await refusal(()=>review('rev3',R1,{decision:'APPROVE',key:kA}));
  rv.same_key_other_actor=await refusal(()=>review('rev1',R1,{decision:'ACKNOWLEDGE',key:kA,evidence:[ev.a2.artifact]}));
  rv.second_vote_after_acknowledge=await refusal(()=>review('rev3',R1,{decision:'APPROVE'}));
  rv.requester_self_review=await refusal(()=>review('req',R1));
  rv.stale_version=await refusal(()=>review('rev1',R1,{v:5}));
  rv.payload_hash_mismatch=await refusal(()=>review('rev1',R1,{h:H0}));
  rv.wrong_stage_key=await refusal(()=>review('rev1',R1,{sk:'review.2'}));
  rv.unknown_stage=await refusal(()=>review('rev1',R1,{stage:uuid()}));
  rv.wrong_route_version=await refusal(()=>review('rev1',R1,{route:uuid()}));
  rv.whitespace_reason=await refusal(()=>review('rev1',R1,{reason:'    '}));
  rv.invalid_decision=await refusal(()=>review('rev1',R1,{decision:'MAYBE'}));
  rv.no_grant=await refusal(()=>review('other',R1));
  rv.unknown_request=await refusal(()=>w`SELECT * FROM api.review_action(${S('rev1')},${A.T}::uuid,${uuid()}::uuid,'APPROVE','x','{}'::uuid[],1,'review.1',${H0},${uuid()}::uuid,${uuid()}::uuid,'k-unknown')`);
  rv.foreign_evidence=await refusal(()=>review('rev1',R1,{evidence:[ev.b1.artifact]}));
  rv.approve_1=shape(await review('rev1',R1));
  rv.acknowledge_not_counted=(await admin`SELECT count(*) FILTER (WHERE decision='APPROVE')::int AS approvals, count(*) FILTER (WHERE decision='ACKNOWLEDGE')::int AS acknowledgements,
      (SELECT state FROM pol.approval_stage_assignment WHERE request_id=${R1}) AS stage FROM pol.review_decision WHERE request_id=${R1}`)[0];
  rv.approve_2=shape(await review('rev2',R1));
  rv.after_approval=await refusal(()=>review('owner',R1));
  rv.after_approval_current_version=await refusal(()=>review('owner',R1,{v:2}));
  rv.decisions=(await admin`SELECT string_agg(decision,',' ORDER BY version) d FROM pol.review_decision WHERE request_id=${R1}`)[0].d;
  rv.receipts=(await admin`SELECT count(*)::int n FROM ops.command_receipt c WHERE c.tenant_id=${A.T} AND c.action_key='ReviewAction' AND c.result_projection->>'review_id' IN
      (SELECT id::text FROM pol.review_decision WHERE request_id=${R1})`)[0].n;
  rv.ack_evidence=(await admin`SELECT jsonb_array_length(result_projection->'evidence_ids') n FROM ops.command_receipt WHERE action_key='ReviewAction' AND result_projection->>'review_id'=${ack.review_id}`)[0].n;
  // S1: the 5-argument cast_review refuses a typed request (no ReviewAction receipt, audit, expected version or payload hash on that path);
  // nothing is written. It still reviews the requests it was built for (here a monetary effect approval).
  const r2=await reqAction('req');R2=r2.request_id;
  const counts=async()=>(await admin`SELECT (SELECT count(*)::int FROM pol.review_decision WHERE request_id=${R2}) AS decisions,
      (SELECT count(*)::int FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='ReviewAction') AS receipts,
      (SELECT count(*)::int FROM aud.audit_record WHERE tenant_id=${A.T}) AS audits`)[0];
  const c0=await counts();
  rv.legacy_cast_review_typed=await refusal(async()=>JSON.stringify(await castReview('rev1',R2)));
  rv.legacy_cast_review_typed_second=await refusal(async()=>JSON.stringify(await castReview('rev2',R2)));
  const c1=await counts();
  rv.legacy_cast_review_typed_wrote={state:await state(R2),decisions:c1.decisions-c0.decisions,receipts:c1.receipts-c0.receipts,audits:c1.audits-c0.audits};
  await approve(R2);
  const mr=await money('d'.repeat(64));
  rv.legacy_cast_review=[(await castReview('rev1',mr)).request_state,(await castReview('rev2',mr)).request_state];
  rv.legacy_self_review=await refusal(async()=>castReview('req',await money('e'.repeat(64))));
  // DB guard (every writer): the requester's own ACKNOWLEDGE on a typed request is refused by the review trigger
  const r3=(await reqAction('req')).request_id,i3=await info(r3);
  rv.owner_self_acknowledge=await rolledBack(async tx=>{const [d]=await tx`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
      VALUES (${uuid()},${A.T},1,now(),now(),${P.req},${A.m.req},${A.R},'ReviewAction',true,'SYNTHETIC',NULL,now()-interval '1 second') RETURNING id`;
    await tx`INSERT INTO pol.review_decision (id,tenant_id,version,created_at,updated_at,request_id,reviewer_id,decision,reason,policy_version_id,genesis_route_id,stage_assignment_id,
        review_authority_decision_id,request_payload_digest,route_policy_digest,reviewed_at)
      VALUES (${uuid()},${A.T},1,statement_timestamp(),statement_timestamp(),${r3},${P.req},'ACKNOWLEDGE','synthetic',${i3.route},NULL,${i3.stage},${d.id},${i3.h},pol.ordinary_route_digest(),clock_timestamp())`;return 'OK';});
});

// ================================================================= transition (C/189) =================================================================
let RW,RX,RAW;
await section('transition',async tr=>{
  RW=(await reqAction('req')).request_id;
  tr.withdraw_by_other=await refusal(()=>transition('rev3',RW));
  tr.stale_version=await refusal(()=>transition('req',RW,{v:9}));
  tr.expire_too_early=await refusal(()=>transition('rev3',RW,{t:'EXPIRE'}));
  tr.return_held=await refusal(()=>transition('req',RW,{t:'RETURN'}));
  tr.whitespace_reason=await refusal(()=>transition('req',RW,{reason:' \n '}));
  tr.invalid_transition=await refusal(()=>transition('req',RW,{t:'CANCEL'}));
  tr.no_grant=await refusal(()=>transition('other',RW));
  tr.unknown_request=await refusal(()=>transition('req',uuid(),{v:1}));
  const kW=key('tr');
  const wd=await transition('req',RW,{key:kW});
  tr.withdraw={...shape(wd),evidence_ids:wd.evidence_ids,effect_refs:wd.effect_refs};
  const wr=await transition('req',RW,{key:kW,v:1});
  tr.withdraw_replay={replayed:wr.replayed,same:wr.transition_id===wd.transition_id,state:wr.state};
  tr.same_key_other_payload=await refusal(()=>transition('req',RW,{key:kW,v:1,reason:'another reason'}));
  tr.stored=(await admin`SELECT r.state||':'||r.version AS request, (SELECT string_agg(s.state,',') FROM pol.approval_stage_assignment s WHERE s.request_id=r.id) AS stages,
      t.transition||':'||t.from_state||':'||t.from_version||'->'||t.to_state||':'||t.to_version AS row, t.actor_id=r.requested_by AS actor_is_requester,
      c.action_key||':'||c.state||':'||c.contract_version AS receipt
    FROM pol.action_request r JOIN pol.request_transition t ON t.request_id=r.id JOIN ops.command_receipt c ON c.id=t.receipt_id WHERE r.id=${RW}`)[0];
  tr.review_after_withdraw=await refusal(()=>review('rev1',RW,{v:2}));
  tr.review_after_withdraw_old_version=await refusal(()=>review('rev1',RW,{v:1}));
  tr.cast_review_after_withdraw=await refusal(()=>castReview('rev1',RW));
  tr.withdraw_again=await refusal(()=>transition('req',RW,{v:2}));
  tr.adopt_after_withdraw=await refusal(()=>adoptOwner('req',RW));
  // EXPIRE: only after the review window, by any holder of TransitionRequest, rechecked at commit
  RX=(await reqAction('req',{until:new Date(Date.now()+1500)})).request_id;
  await sleep(1800);
  tr.review_after_window=await refusal(()=>review('rev1',RX));
  tr.expire=shape(await transition('rev3',RX,{t:'EXPIRE',reason:'review window passed'}));
  tr.expired_stages=(await admin`SELECT string_agg(state,',') s FROM pol.approval_stage_assignment WHERE request_id=${RX}`)[0].s;
  tr.adopt_after_expire=await refusal(()=>adoptOwner('req',RX));
  // an APPROVED typed request may still be withdrawn before adoption; afterwards it can never be adopted
  RAW=(await reqAction('req')).request_id;await approve(RAW);
  tr.withdraw_approved_typed=shape(await transition('req',RAW));
  tr.adopt_withdrawn_approved=await refusal(()=>adoptOwner('req',RAW));
  // a non-typed request: WITHDRAW while pending is allowed; an APPROVED monetary approval is resolved (its consumer does not read the state)
  const m1=await money();
  tr.withdraw_pending_monetary=shape(await transition('req',m1));
  const m2=await money();await castReview('rev1',m2);await castReview('rev2',m2);
  tr.withdraw_approved_monetary=await refusal(()=>transition('req',m2));
  // DB guards (every writer)
  const r4=(await reqAction('req')).request_id;
  tr.owner_withdraw_without_row=await rolledBack(tx=>tx`UPDATE pol.action_request SET state='WITHDRAWN',version=version+1 WHERE id=${r4}`.then(()=>'OK'));
  tr.owner_withdraw_approved_monetary=await rolledBack(tx=>tx`UPDATE pol.action_request SET state='WITHDRAWN',version=version+1 WHERE id=${m2}`.then(()=>'OK'));
  tr.owner_row_wrong_actor=await rolledBack(async tx=>{const [d]=await tx`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
      VALUES (${uuid()},${A.T},1,now(),now(),${P.rev3},${A.m.rev3},${A.R},'TransitionRequest',true,'SYNTHETIC',NULL,now()) RETURNING id`;
    const [c]=await tx`SELECT id FROM ops.command_receipt WHERE action_key='TransitionRequest' AND tenant_id=${A.T} AND actor_id=${P.rev3} LIMIT 1`;
    await tx`INSERT INTO pol.request_transition (id,tenant_id,request_id,scope_id,transition,from_state,to_state,from_version,to_version,reason,actor_id,authority_decision_id,receipt_id,occurred_at)
      VALUES (${uuid()},${A.T},${r4},${A.R},'WITHDRAW','SUBMITTED','WITHDRAWN',1,2,'synthetic',${P.rev3},${d.id},${c.id},clock_timestamp())`;return 'OK';});
  tr.owner_row_update=await rolledBack(tx=>tx`UPDATE pol.request_transition SET reason='changed' WHERE request_id=${RW}`.then(()=>'OK'));
  tr.owner_row_delete=await rolledBack(tx=>tx`DELETE FROM pol.request_transition WHERE request_id=${RW}`.then(()=>'OK'));
  tr.owner_row_truncate=await rolledBack(tx=>tx`TRUNCATE pol.request_transition`.then(()=>'OK'));
  tr.owner_withdrawn_back=await rolledBack(tx=>tx`UPDATE pol.action_request SET state='SUBMITTED',version=version+1 WHERE id=${RW}`.then(()=>'OK'));
});

// ================================================================= adopt (C/6, T/460) =================================================================
let RA;
await section('adopt',async ad=>{
  RA=(await reqAction('req',{evidence:[ev.a1.artifact]})).request_id;
  ad.not_approved=await refusal(()=>adoptPublic('req',RA));
  await approve(RA);
  ad.public_held=await refusal(()=>adoptPublic('req',RA));
  ad.public_exception_held=await refusal(()=>adoptPublic('req',RA,{exc:uuid()}));
  ad.not_requester=await refusal(()=>adoptOwner('req2',RA));
  ad.no_authority=await refusal(()=>adoptOwner('other',RA));
  ad.stale_version=await refusal(()=>adoptOwner('req',RA,{v:1}));
  ad.payload_mismatch=await refusal(()=>adoptOwner('req',RA,{h:H0}));
  ad.invalid_key=await refusal(()=>adoptOwner('req',RA,{key:'bad key'}));
  // M1: an approval binds ONE action and ONE payload. The NOTE writer cannot consume an approval given for NOTE2, even with NOTE2's exact
  // approved payload digest; the NOTE writer cannot write an effect other than the approved payload. Nothing is written by either refusal.
  const RO=(await reqAction('req',{action:NOTE2,payload:{grant:'something else entirely'}})).request_id;await approve(RO);
  ad.other_action_writer=await refusal(async()=>JSON.stringify(shape(await adoptOwner('req',RO,{effect:{grant:'something else entirely'}}))));
  ad.other_action_writer_other_effect=await refusal(async()=>JSON.stringify(shape(await adoptOwner('req',RO,{effect:{note:'arbitrary note not in the approved payload'}}))));
  const RD=(await reqAction('req')).request_id;await approve(RD);
  ad.other_effect_digest=await refusal(async()=>JSON.stringify(shape(await adoptOwner('req',RD,{effect:{note:'arbitrary note not in the approved payload'}}))));
  ad.other_effect_digest_extra_key=await refusal(async()=>JSON.stringify(shape(await adoptOwner('req',RD,{effect:{...NOTE_PAYLOAD,extra:true}}))));
  ad.binding_refusals_wrote=(await admin`SELECT (SELECT string_agg(state||':'||version,',' ORDER BY id) FROM pol.action_request WHERE id IN (${RO},${RD})) AS requests,
      (SELECT count(*)::int FROM ops.command_receipt WHERE request_ref IN (${RO},${RD})) AS receipts,
      (SELECT count(*)::int FROM pol.review_intent_consumption c JOIN pol.review_intent_binding b ON b.id=c.binding_id WHERE b.request_id IN (${RO},${RD})) AS consumptions,
      (SELECT count(*)::int FROM e_fixture.effect WHERE request_id IN (${RO},${RD})) AS effects`)[0];
  ad.atomic_failure=await refusal(()=>adoptOwner('req',RA,{fail:true}));
  ad.after_failure=(await admin`SELECT (SELECT state||':'||version FROM pol.action_request WHERE id=${RA}) AS request,
      (SELECT count(*)::int FROM pol.review_intent_consumption c JOIN pol.review_intent_binding b ON b.id=c.binding_id WHERE b.request_id=${RA}) AS consumptions,
      (SELECT count(*)::int FROM ops.command_receipt WHERE request_ref=${RA}) AS receipts, (SELECT count(*)::int FROM e_fixture.effect WHERE request_id=${RA}) AS effects`)[0];
  const kA=key('ad');
  const a=await adoptOwner('req',RA,{key:kA});
  ad.adopted={...shape(a),approved_payload:a.approved_payload};
  ad.stored=(await admin`SELECT r.state||':'||r.version AS request, c.state AS receipt_state, c.action_key=r.action_key AS receipt_is_target_action, c.contract_version,
      c.request_ref=r.id AS request_ref, c.committed_at IS NOT NULL AS committed, c.occurrence_id IS NOT NULL AS occurrence, c.actor_id=r.requested_by AS actor_is_requester,
      c.effect_refs=jsonb_build_array((SELECT e.id::text FROM e_fixture.effect e WHERE e.request_id=r.id)) AS effect_refs_exact,
      x.binding_id=b.id AS binding, x.apply_receipt_id=c.id AS receipt, d.decision||':'||(d.request_id=r.id) AS final_decision,
      x.normalized_apply_digest=c.payload_hash AS apply_digest, length(x.approved_stage_set_digest) AS stage_digest_length,
      x.normalized_apply_digest=api._payload_hash(jsonb_build_object('action','AdoptRequest','request_id',r.id,'action_key',${NOTE}::text,'expected_request_version',2,
        'request_payload_hash',r.payload_hash,'effect_digest',api._payload_hash(r.payload->'requested_payload'))) AS apply_digest_binds_action_and_effect,
      (SELECT e.effect FROM e_fixture.effect e WHERE e.request_id=r.id)=r.payload->'requested_payload' AS effect_is_approved_payload
    FROM pol.action_request r JOIN pol.review_intent_binding b ON b.request_id=r.id JOIN pol.review_intent_consumption x ON x.binding_id=b.id
    JOIN ops.command_receipt c ON c.id=x.apply_receipt_id JOIN pol.review_decision d ON d.id=x.final_review_decision_id WHERE r.id=${RA}`)[0];
  const rp=await adoptOwner('req',RA,{key:kA,v:2});
  ad.replay={...shape(rp),same_receipt:rp.receipt_id===a.receipt_id,same_consumption:rp.consumption_id===a.consumption_id};
  const pr=await adoptPublic('req',RA,{key:kA,v:2});
  ad.public_replay={replayed:pr.replayed,state:pr.state,same_receipt:pr.target_receipt_id===a.receipt_id};
  ad.same_key_other_payload=await refusal(()=>adoptOwner('req',RA,{key:kA,v:3}));
  ad.second_key=await refusal(()=>adoptOwner('req',RA,{v:3}));
  ad.withdraw_adopted=await refusal(()=>transition('req',RA,{v:3}));
  ad.expire_adopted=await refusal(()=>transition('rev3',RA,{v:3,t:'EXPIRE'}));
  ad.review_adopted=await refusal(()=>review('owner',RA,{v:3}));
  const m=(await w`SELECT * FROM api.request_effect_approval(${S('req')},${A.T}::uuid,${A.R}::uuid,${MONEY},'1700','XTS',${'c'.repeat(64)},${new Date(Date.now()+DAY)}::timestamptz,NULL)`)[0].request_id;
  await castReview('rev1',m);await castReview('rev2',m);
  ad.monetary_not_adoptable=await refusal(()=>adoptOwner('req',m));
  const RT=(await reqAction('req',{until:new Date(Date.now()+2500)})).request_id;await approve(RT);
  await sleep(Math.max(0,2700-0));
  ad.window_closed=await refusal(()=>adoptOwner('req',RT));
  // DB guards (every writer)
  const R8=(await reqAction('req')).request_id;await approve(R8);
  const receipt=(tx,o)=>tx`INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
      contract_version,correlation_id,committed_at,result_hash,result_projection,request_ref,effect_refs,aggregate_versions)
    VALUES (${uuid()},${A.T},1,statement_timestamp(),statement_timestamp(),${o.occ},${o.action??NOTE},${uuid()},${H0},'COMMITTED',${o.actor},${A.R},${o.contract??'CR-B02-REQUEST-LIFECYCLE-E/adopt.v1'},
      ${uuid()},clock_timestamp(),${H0},'{}',${o.ref},${tx.json([uuid()])},'{}') RETURNING id`.then(r=>r[0].id);
  const occ=async tx=>(await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (${uuid()},${A.T},1,now(),now(),'synthetic','x',${H0},${P.req},now(),now(),'RECORDED') RETURNING id`)[0].id;
  ad.owner_committed_without_request=await rolledBack(async tx=>{await receipt(tx,{occ:await occ(tx),actor:P.req,ref:null});return 'OK';});
  ad.owner_adoption_receipt_wrong_actor=await rolledBack(async tx=>{await receipt(tx,{occ:await occ(tx),actor:P.rev1,ref:R8});return 'OK';});
  ad.owner_adoption_receipt_other_action=await rolledBack(async tx=>{await receipt(tx,{occ:await occ(tx),actor:P.req,ref:R8,action:'fixture.other'});return 'OK';});
  ad.owner_adoption_receipt_ok_shape=await rolledBack(async tx=>{await receipt(tx,{occ:await occ(tx),actor:P.req,ref:R8});return 'OK';});
  ad.owner_second_adoption_receipt=await rolledBack(async tx=>{await receipt(tx,{occ:await occ(tx),actor:P.req,ref:RA});return 'OK';});
  ad.owner_consumption_without_commit=await rolledBack(async tx=>{const [b]=await tx`SELECT id FROM pol.review_intent_binding WHERE request_id=${R8}`;
    const [d]=await tx`SELECT id FROM pol.review_decision WHERE request_id=${R8} AND decision='APPROVE' LIMIT 1`;
    const [c]=await tx`SELECT id FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='RequestAction' LIMIT 1`;
    await tx`INSERT INTO pol.review_intent_consumption VALUES (${uuid()},${A.T},${b.id},${d.id},${c.id},${H0},${H0})`;return 'OK';});
  ad.owner_adopted_without_consumption=await rolledBack(tx=>tx`UPDATE pol.action_request SET state='ADOPTED',version=version+1 WHERE id=${R8}`.then(()=>'OK'));
  ad.owner_receipt_update=await rolledBack(tx=>tx`UPDATE ops.command_receipt SET result_projection='{}' WHERE request_ref=${RA}`.then(()=>'OK'));
  ad.owner_receipt_delete=await rolledBack(tx=>tx`DELETE FROM ops.command_receipt WHERE request_ref=${RA}`.then(()=>'OK'));
  ad.owner_consumption_update=await rolledBack(tx=>tx`UPDATE pol.review_intent_consumption SET normalized_apply_digest=${'f'.repeat(64)} WHERE apply_receipt_id=(SELECT id FROM ops.command_receipt WHERE request_ref=${RA})`.then(()=>'OK'));
  ad.owner_consumption_delete=await rolledBack(tx=>tx`DELETE FROM pol.review_intent_consumption WHERE apply_receipt_id=(SELECT id FROM ops.command_receipt WHERE request_ref=${RA})`.then(()=>'OK'));
  ad.owner_adopted_back=await rolledBack(tx=>tx`UPDATE pol.action_request SET state='APPROVED',version=version+1 WHERE id=${RA}`.then(()=>'OK'));
});

// ================================================================= concurrency (K-4) =================================================================
const waiting=async()=>(await admin`SELECT count(*)::int n FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE NOT l.granted AND a.usename=${W}`)[0].n;
const race=async(first,second,hold=900)=>{
  const p1=w2.begin(async tx=>{const r=await first(tx);await sleep(hold);return r;});p1.catch(()=>{});   // handled below; no unhandled rejection if it fails fast
  await sleep(250);const p2=refusal(()=>w3.begin(tx=>second(tx)));await sleep(300);
  const waited=await waiting();
  const [a,b]=await Promise.all([p1.then(r=>r,e=>({error:e?.code?`${e.code}:${e.message}`:String(e?.message)})),p2]);
  return {waited,a,b};
};
await section('concurrency',async cc=>{
  // RequestAction: the same key twice in parallel creates one request
  const k=key('ra');
  const until=new Date(Date.now()+DAY);
  const [x,y]=await Promise.all([reqAction('req',{key:k,until},w2),reqAction('req',{key:k,until},w3)]);
  cc.request_same_key={replayed:[x.replayed,y.replayed].sort(),same:x.request_id===y.request_id};
  // ReviewAction ACKNOWLEDGE first, WITHDRAW waits on the request lock, then succeeds (ACKNOWLEDGE does not change the version)
  const r1=(await reqAction('req')).request_id;
  let o=await race(tx=>review('rev3',r1,{decision:'ACKNOWLEDGE'},tx),tx=>transition('req',r1,{v:1},tx).then(r=>r.state));
  cc.acknowledge_then_withdraw={waited:o.waited>=1,acknowledge:o.a.request_status,withdraw:o.b,final:await state(r1)};
  // WITHDRAW first, ACKNOWLEDGE waits, then refused as stale (the version moved)
  const r2=(await reqAction('req')).request_id;
  o=await race(tx=>transition('req',r2,{v:1},tx),tx=>review('rev3',r2,{decision:'ACKNOWLEDGE',v:1},tx).then(r=>r.request_status));
  cc.withdraw_then_acknowledge={waited:o.waited>=1,withdraw:o.a.state,acknowledge:o.b,final:await state(r2),
    decisions:(await admin`SELECT count(*)::int n FROM pol.review_decision WHERE request_id=${r2}`)[0].n};
  // legacy cast_review (final approval of a monetary request) first: WITHDRAW waits on the same request lock, then refused as stale
  const r3=await money('f'.repeat(64));await castReview('rev1',r3);
  o=await race(tx=>castReview('rev2',r3,tx),tx=>transition('req',r3,{v:1},tx).then(r=>r.state));
  cc.cast_review_then_withdraw={waited:o.waited>=1,cast_review:o.a.request_state,withdraw:o.b,final:await state(r3)};
  // double consumption of one review intent: two keys, one adoption
  const r4=(await reqAction('req')).request_id;await approve(r4);
  o=await race(tx=>adoptOwner('req',r4,{v:2},tx),tx=>adoptOwner('req',r4,{v:2},tx).then(r=>r.state));
  cc.double_consumption={waited:o.waited>=1,first:o.a.state,second:o.b,final:await state(r4),
    consumptions:(await admin`SELECT count(*)::int n FROM pol.review_intent_consumption c JOIN pol.review_intent_binding b ON b.id=c.binding_id WHERE b.request_id=${r4}`)[0].n,
    effects:(await admin`SELECT count(*)::int n FROM e_fixture.effect WHERE request_id=${r4}`)[0].n};
  // the same key twice: the second replays the original receipt
  const r5=(await reqAction('req')).request_id;await approve(r5);const kk=key('ad');
  o=await race(tx=>adoptOwner('req',r5,{v:2,key:kk},tx),tx=>adoptOwner('req',r5,{v:2,key:kk},tx).then(r=>JSON.stringify({replayed:r.replayed,effects:r.effects})));
  cc.same_key_consumption={waited:o.waited>=1,first_replayed:o.a.replayed,second:o.b,final:await state(r5)};
});

// ================================================================= audit =================================================================
await section('audit',async au=>{
  const v=(await admin`SELECT * FROM aud.verify_audit_chain(${A.T})`)[0];
  au.chain_ok=v.ok;au.chain_broken=v.first_broken_seq;
  const c=(await admin`SELECT
      (SELECT count(*)::int FROM pol.action_request r JOIN pol.review_intent_binding b ON b.request_id=r.id WHERE r.tenant_id=${A.T} AND b.intent_version='CR-B02-REQUEST-LIFECYCLE-E/v1') AS requests,
      (SELECT count(*)::int FROM aud.audit_record WHERE tenant_id=${A.T} AND subject_table='pol.action_request' AND action_key='RequestAction') AS request_audits,
      (SELECT count(*)::int FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='ReviewAction') AS reviews,
      (SELECT count(*)::int FROM aud.audit_record WHERE tenant_id=${A.T} AND subject_table='pol.review_decision') AS review_audits,
      (SELECT count(*)::int FROM pol.request_transition WHERE tenant_id=${A.T}) AS transitions,
      (SELECT count(*)::int FROM aud.audit_record WHERE tenant_id=${A.T} AND subject_table='pol.request_transition') AS transition_audits,
      (SELECT count(*)::int FROM pol.review_intent_consumption WHERE tenant_id=${A.T}) AS consumptions,
      (SELECT count(*)::int FROM aud.audit_record WHERE tenant_id=${A.T} AND subject_table='pol.review_intent_consumption') AS consumption_audits`)[0];
  au.every_write_audited=c.requests===c.request_audits&&c.reviews===c.review_audits&&c.transitions===c.transition_audits&&c.consumptions===c.consumption_audits;
  au.positive=c.requests>0&&c.reviews>0&&c.transitions>0&&c.consumptions>0;
  au.subjects_resolve=(await admin`SELECT bool_and(CASE a.subject_table WHEN 'pol.action_request' THEN EXISTS (SELECT FROM pol.action_request x WHERE x.id=a.subject_id)
      WHEN 'pol.review_decision' THEN EXISTS (SELECT FROM pol.review_decision x WHERE x.id=a.subject_id)
      WHEN 'pol.request_transition' THEN EXISTS (SELECT FROM pol.request_transition x WHERE x.id=a.subject_id)
      WHEN 'pol.review_intent_consumption' THEN EXISTS (SELECT FROM pol.review_intent_consumption x WHERE x.id=a.subject_id) END) b
    FROM aud.audit_record a WHERE a.tenant_id=${A.T} AND a.subject_table LIKE 'pol.%'`)[0].b;
});

// ================================================================= h2 =================================================================
await section('h2',async h2=>{
  const r=(await reqAction('req')).request_id;
  h2.review_other_tenant=await refusal(()=>review('rev1',r,{T:B.T}));
  h2.transition_other_tenant=await refusal(()=>transition('req',r,{T:B.T}));
  h2.adopt_other_tenant=await refusal(()=>adoptPublic('req',r,{T:B.T}));
  h2.foreign_member_review=await refusal(()=>review('bowner',r));
  h2.foreign_member_request=await refusal(()=>reqAction('breq'));
  // a caller-preset context is ignored inside and restored on return
  h2.preset_context=await w.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    const t=await transition('req',r,{},tx);const [c]=await tx`SELECT current_setting('c10.aud_tenant',true) v`;return {state:t.state,restored:c.v===B.T};});
  h2.context_after_commit=(await w`SELECT coalesce(current_setting('c10.aud_tenant',true),'') v`)[0].v;
  const probe=ctx=>rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;if(ctx)await tx`SELECT set_config('c10.aud_tenant',${ctx},true)`;
    return (await tx`SELECT count(*)::int n, count(*) FILTER (WHERE tenant_id<>${A.T})::int foreign FROM pol.request_transition`)[0];});
  h2.definer_no_context=await probe(null);
  const own=await probe(A.T);h2.definer_context_A={positive:own.n>0,foreign:own.foreign};
  h2.definer_context_B=await probe(B.T);
  h2.definer_insert_other_tenant=await rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    await tx`INSERT INTO pol.request_transition SELECT gen_random_uuid(),tenant_id,request_id,scope_id,transition,from_state,to_state,from_version,to_version,reason,actor_id,authority_decision_id,receipt_id,occurred_at FROM (SELECT * FROM pol.request_transition LIMIT 0) x`;
    await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    const [t]=await tx`SELECT * FROM pol.request_transition LIMIT 1`;
    await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    await tx`INSERT INTO pol.request_transition VALUES (${uuid()},${t.tenant_id},${t.request_id},${t.scope_id},${t.transition},${t.from_state},${t.to_state},${t.from_version},${t.to_version},${t.reason},
      ${t.actor_id},${t.authority_decision_id},${t.receipt_id},${t.occurred_at})`;return 'OK';});
});

// ================================================================= read_committed =================================================================
await section('read_committed',async rc=>{
  const r=(await reqAction('req')).request_id;
  const rr=f=>refusal(()=>w.begin('ISOLATION LEVEL REPEATABLE READ',tx=>f(tx)));
  rc.request_action=await rr(tx=>reqAction('req',{},tx));
  rc.review_action=await rr(tx=>review('rev1',r,{},tx));
  rc.transition_request=await rr(tx=>transition('req',r,{},tx));
  rc.adopt_request=await rr(tx=>adoptPublic('req',r,{},tx));
  rc.owning_writer=await rr(tx=>adoptOwner('req',r,{},tx));
});

// ================================================================= held =================================================================
await section('held',async hd=>{
  hd.transition_return=await refusal(()=>transition('req',R2,{t:'RETURN',v:2}));
  hd.adopt_public=await refusal(()=>adoptPublic('req',R2));
  hd.adopt_exception=await refusal(()=>adoptPublic('req',R2,{exc:uuid()}));
});
} catch(e){results.fatal=e?.code?`${e.code}:${e.message}`:String(e?.stack??e);}
finally{await Promise.allSettled([w.end(),w2.end(),w3.end()]);await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});await admin.end();}
console.log(JSON.stringify(results,null,1));

// Fail loudly on the load-bearing outcomes (the JSON above is the receipt).
const get=p=>p.split('.').reduce((o,k)=>o?.[k],results);
const H42='42501:authority held';
const EXPECT=[
  ['fixture',{route_quorum:2,evidence:3}],
  ['roles.functions_present',5],
  ['roles.table_present',true],
  ['roles.c10_app_writer',{"public_functions":4,"internal":0,"tables":0}],
  ['roles.c10_app_reader',{"public_functions":0,"internal":0,"tables":0}],
  ['roles.public_execute',0],
  ['roles.writers_definer_owned_pinned',4],
  ['roles.internal_definer_owned_invoker',1],
  ['roles.no_custom_parameter_set',5],
  ['roles.cast_review_kept',"c10_definer:true:true"],
  ['roles.enforce_effect_app_execute',true],
  ['roles.forced_rls',true],
  ['roles.policies',["c10_definer_insert:INSERT:(tenant_id = aud.rls_tenant())","c10_definer_select:SELECT:(tenant_id = aud.rls_tenant())"]],
  ['roles.consumption_insert',{"i":true,"p":["c10_definer_insert:INSERT","c10_definer_select:SELECT"]}],
  ['roles.registry',["TransitionRequest:NONMONETARY:transition_request:052:SUPPORTED:false"]],
  ['roles.writer_reads_table',"42501:permission denied for schema pol"],
  ['roles.writer_calls_internal',"42501:permission denied for function _adopt_request"],
  ['roles.receipt_constraints',["b01_receipt_evidence","command_receipt_intent_ref_check","command_receipt_request_fk","command_receipt_request_ref_check"]],
  ['request.created',{"state":"SUBMITTED","version":1,"required_reviewers":2,"replayed":false,"route_is_policy":true,"audit":true}],
  ['request.stored',{"state":"SUBMITTED","version":1,"action_key":"fixture.note.publish","keys":["action_key","evidence_ids","family_key","reason","requested_payload","source_expected_version"],"family":"NONMONETARY_REQUEST","has_amount":false,"sev":"7","evidence":1,"hash_ok":true,"mode":"APPLY_AFTER_REVIEW","intent_version":"CR-B02-REQUEST-LIFECYCLE-E/v1","target_direct_version":"CR-B02-REQUEST-LIFECYCLE-E/adopt.v1","window_open":true,"stages":1,"stage":"review.1:2:PENDING","receipt":"RequestAction:RECORDED:CR-B02-REQUEST-LIFECYCLE-E/v1","receipt_actor":true}],
  ['request.same_key_other_window',"23505:idempotency_key_reused_with_different_payload"],
  ['request.replay',{"replayed":true,"same":true,"version":1}],
  ['request.same_key_other_payload',"23505:idempotency_key_reused_with_different_payload"],
  ['request.same_key_other_actor',"23505:idempotency_key_reused_by_another_actor"],
  ['request.whitespace_reason',"23514:request_action_invalid"],
  ['request.empty_reason',"23514:request_action_invalid"],
  ['request.payload_not_object',"23514:request_action_invalid"],
  ['request.bad_action_key',"23514:request_action_invalid"],
  ['request.window_in_past',"23514:request_action_invalid"],
  ['request.negative_source_version',"23514:request_action_invalid"],
  ['request.duplicate_evidence',"23514:request_action_invalid"],
  ['request.reserved_review',"23514:request_action_reserved"],
  ['request.reserved_settings',"23514:request_action_reserved"],
  ['request.no_authority',H42],
  ['request.outsider',H42],
  ['request.unregistered_action',"23514:action_not_registered"],
  ['request.monetary_action',"23514:action_is_monetary"],
  ['request.foreign_evidence',"23503:evidence_reference_not_in_tenant"],
  ['request.unknown_evidence',"23503:evidence_reference_not_in_tenant"],
  ['request.drift_registered',"OK"],
  ['request.registry_drift',"23514:action_subject_kind_drift"],
  ['request.no_route_policy',"23514:review_route_unavailable"],
  ['request.nothing_written_by_refusals',0],
  ['request.owner_typed_ok',"OK"],
  ['request.owner_typed_with_amount',"23514:a typed non-monetary request requires exactly its typed payload (no amount), a reason, unique evidence ids and the requester's current authority"],
  ['request.owner_typed_blank_reason',"23514:a typed non-monetary request requires exactly its typed payload (no amount), a reason, unique evidence ids and the requester's current authority"],
  ['request.owner_untyped_nonmonetary',"55000:qualified native POL writer unavailable for this action"],
  ['request.owner_typed_other_action',"23514:a typed non-monetary request requires exactly its typed payload (no amount), a reason, unique evidence ids and the requester's current authority"],
  ['review.acknowledge',{"request_status":"SUBMITTED","stage_state":"PENDING","request_version":1,"replayed":false}],
  ['review.acknowledge_replay',{"replayed":true,"same":true}],
  ['review.same_key_other_payload',"23505:idempotency_key_reused_with_different_payload"],
  ['review.same_key_other_actor',"23505:idempotency_key_reused_by_another_actor"],
  ['review.second_vote_after_acknowledge',"23505:reviewer_already_decided"],
  ['review.requester_self_review',"42501:reviewer_not_independent"],
  ['review.stale_version',"40001:stale_expected_version"],
  ['review.payload_hash_mismatch',"23514:request_payload_mismatch"],
  ['review.wrong_stage_key',"23514:review_stage_unavailable"],
  ['review.unknown_stage',"23514:review_stage_unavailable"],
  ['review.wrong_route_version',"23514:route_version_mismatch"],
  ['review.whitespace_reason',"23514:review_request_invalid"],
  ['review.invalid_decision',"23514:review_request_invalid"],
  ['review.no_grant',H42],
  ['review.unknown_request',H42],
  ['review.foreign_evidence',"23503:evidence_reference_not_in_tenant"],
  ['review.approve_1',{"request_status":"SUBMITTED","stage_state":"PENDING","request_version":1,"replayed":false}],
  ['review.acknowledge_not_counted',{"approvals":1,"acknowledgements":1,"stage":"PENDING"}],
  ['review.approve_2',{"request_status":"APPROVED","stage_state":"APPROVED","request_version":2,"replayed":false}],
  ['review.after_approval',"23514:request_not_reviewable"],
  ['review.after_approval_current_version',"23514:request_not_reviewable"],
  ['review.decisions',"ACKNOWLEDGE,APPROVE,APPROVE"],
  ['review.receipts',3],
  ['review.ack_evidence',1],
  ['review.legacy_cast_review_typed',"23514:typed_request_requires_review_action"],
  ['review.legacy_cast_review_typed_second',"23514:typed_request_requires_review_action"],
  ['review.legacy_cast_review_typed_wrote',{"state":"SUBMITTED:1","decisions":0,"receipts":0,"audits":0}],
  ['review.legacy_cast_review',["SUBMITTED","APPROVED"]],
  ['review.legacy_self_review',"23514:the requester cannot review their own request"],
  ['review.owner_self_acknowledge',"23514:review requires an independent, currently authorized reviewer, a pending stage and the exact request binding"],
  ['transition.withdraw_by_other',"42501:transition_actor_not_allowed"],
  ['transition.stale_version',"40001:stale_expected_version"],
  ['transition.expire_too_early',"23514:request_not_expired"],
  ['transition.return_held',"55000:HELD: a TransitionRequest RETURN is not decided; a reviewer returns a request with ReviewAction RETURN"],
  ['transition.whitespace_reason',"23514:request_transition_invalid"],
  ['transition.invalid_transition',"23514:request_transition_invalid"],
  ['transition.no_grant',H42],
  ['transition.unknown_request',H42],
  ['transition.withdraw',{"state":"WITHDRAWN","version":2,"replayed":false,"evidence_ids":[],"effect_refs":[]}],
  ['transition.withdraw_replay',{"replayed":true,"same":true,"state":"WITHDRAWN"}],
  ['transition.same_key_other_payload',"23505:idempotency_key_reused_with_different_payload"],
  ['transition.stored',{"request":"WITHDRAWN:2","stages":"EXPIRED","row":"WITHDRAW:SUBMITTED:1->WITHDRAWN:2","actor_is_requester":true,"receipt":"TransitionRequest:RECORDED:CR-B02-REQUEST-LIFECYCLE-E/v1"}],
  ['transition.review_after_withdraw',"23514:request_not_reviewable"],
  ['transition.review_after_withdraw_old_version',"40001:stale_expected_version"],
  ['transition.cast_review_after_withdraw',"23514:typed_request_requires_review_action"],
  ['transition.withdraw_again',"23514:request_transition_not_allowed"],
  ['transition.adopt_after_withdraw',"23514:request_withdrawn"],
  ['transition.review_after_window',"23514:review_window_closed"],
  ['transition.expire',{"state":"EXPIRED","version":2,"replayed":false}],
  ['transition.expired_stages',"EXPIRED"],
  ['transition.adopt_after_expire',"23514:request_expired"],
  ['transition.withdraw_approved_typed',{"state":"WITHDRAWN","version":3,"replayed":false}],
  ['transition.adopt_withdrawn_approved',"23514:request_withdrawn"],
  ['transition.withdraw_pending_monetary',{"state":"WITHDRAWN","version":2,"replayed":false}],
  ['transition.withdraw_approved_monetary',"23514:request_transition_not_allowed"],
  ['transition.owner_withdraw_without_row',"23514:request state transition is not backed by its stages and decisions"],
  ['transition.owner_withdraw_approved_monetary',"23514:a resolved request cannot change state"],
  ['transition.owner_row_wrong_actor',"23514:a request transition requires the request's current state and version, the allowed actor and its own TransitionRequest decision and receipt"],
  ['transition.owner_row_update',"23514:request_transition identity is immutable"],
  ['transition.owner_row_delete',"23514:request_transition identity is immutable"],
  ['transition.owner_row_truncate',"23514:request_transition identity is immutable"],
  ['transition.owner_withdrawn_back',"23514:a resolved request cannot change state"],
  ['adopt.not_approved',"23514:request_not_approved"],
  ['adopt.public_held',"55000:HELD: no owning-domain handler adopts action fixture.note.publish; an adoption happens only inside the owning writer"],
  ['adopt.public_exception_held',"55000:HELD: bounded exceptions (E7) are not built; an adoption that names one is held"],
  ['adopt.not_requester',"42501:adopter_not_requester"],
  ['adopt.no_authority',H42],
  ['adopt.stale_version',"40001:stale_expected_version"],
  ['adopt.payload_mismatch',"23514:request_payload_mismatch"],
  ['adopt.invalid_key',"23514:adopt_request_invalid"],
  ['adopt.other_action_writer',"42501:adopt_action_mismatch"],
  ['adopt.other_action_writer_other_effect',"42501:adopt_action_mismatch"],
  ['adopt.other_effect_digest',"23514:adopt_effect_digest_mismatch"],
  ['adopt.other_effect_digest_extra_key',"23514:adopt_effect_digest_mismatch"],
  ['adopt.binding_refusals_wrote',{"requests":"APPROVED:2,APPROVED:2","receipts":0,"consumptions":0,"effects":0}],
  ['adopt.atomic_failure',"P0001:fixture effect failed"],
  ['adopt.after_failure',{"request":"APPROVED:2","consumptions":0,"receipts":0,"effects":0}],
  ['adopt.adopted',{"state":"ADOPTED","version":3,"replayed":false,"effects":1,"approved_payload":{"n":1,"note":"synthetic note"}}],
  ['adopt.stored',{"request":"ADOPTED:3","receipt_state":"COMMITTED","receipt_is_target_action":true,"contract_version":"CR-B02-REQUEST-LIFECYCLE-E/adopt.v1","request_ref":true,"committed":true,"occurrence":true,"actor_is_requester":true,"effect_refs_exact":true,"binding":true,"receipt":true,"final_decision":"APPROVE:true","apply_digest":true,"stage_digest_length":64,"apply_digest_binds_action_and_effect":true,"effect_is_approved_payload":true}],
  ['adopt.replay',{"state":"ADOPTED","version":3,"replayed":true,"effects":1,"same_receipt":true,"same_consumption":true}],
  ['adopt.public_replay',{"replayed":true,"state":"ADOPTED","same_receipt":true}],
  ['adopt.same_key_other_payload',"23505:idempotency_key_reused_with_different_payload"],
  ['adopt.second_key',"23505:request_already_adopted"],
  ['adopt.withdraw_adopted',"23514:request_already_adopted"],
  ['adopt.expire_adopted',"23514:request_already_adopted"],
  ['adopt.review_adopted',"23514:request_not_reviewable"],
  ['adopt.monetary_not_adoptable',"23514:request_not_adoptable"],
  ['adopt.window_closed',"23514:review_window_closed"],
  ['adopt.owner_committed_without_request',"23514:new row for relation \"command_receipt\" violates check constraint \"b01_receipt_evidence\""],
  ['adopt.owner_adoption_receipt_wrong_actor',"23514:an adoption receipt requires the requester's approved typed request inside its review window"],
  ['adopt.owner_adoption_receipt_other_action',"23514:an adoption receipt requires the requester's approved typed request inside its review window"],
  ['adopt.owner_adoption_receipt_ok_shape',"OK"],
  ['adopt.owner_second_adoption_receipt',"23514:an adoption receipt requires the requester's approved typed request inside its review window"],
  ['adopt.owner_consumption_without_commit',"23514:review consumption requires exact apply-after-review basis"],
  ['adopt.owner_adopted_without_consumption',"23514:request state transition is not backed by its stages and decisions"],
  ['adopt.owner_receipt_update',"23514:command_receipt identity is immutable"],
  ['adopt.owner_receipt_delete',"23514:command_receipt identity is immutable"],
  ['adopt.owner_consumption_update',"23514:review_intent_consumption identity is immutable"],
  ['adopt.owner_consumption_delete',"23514:review_intent_consumption identity is immutable"],
  ['adopt.owner_adopted_back',"23514:a resolved request cannot change state"],
  ['concurrency.request_same_key',{"replayed":[false,true],"same":true}],
  ['concurrency.acknowledge_then_withdraw',{"waited":true,"acknowledge":"SUBMITTED","withdraw":"WITHDRAWN","final":"WITHDRAWN:2"}],
  ['concurrency.withdraw_then_acknowledge',{"waited":true,"withdraw":"WITHDRAWN","acknowledge":"40001:stale_expected_version","final":"WITHDRAWN:2","decisions":0}],
  ['concurrency.cast_review_then_withdraw',{"waited":true,"cast_review":"APPROVED","withdraw":"40001:stale_expected_version","final":"APPROVED:2"}],
  ['concurrency.double_consumption',{"waited":true,"first":"ADOPTED","second":"23505:request_already_adopted","final":"ADOPTED:3","consumptions":1,"effects":1}],
  ['concurrency.same_key_consumption',{"waited":true,"first_replayed":false,"second":"{\"replayed\":true,\"effects\":1}","final":"ADOPTED:3"}],
  ['audit.chain_ok',true],
  ['audit.chain_broken',null],
  ['audit.every_write_audited',true],
  ['audit.positive',true],
  ['audit.subjects_resolve',true],
  ['h2.review_other_tenant',H42],
  ['h2.transition_other_tenant',H42],
  ['h2.adopt_other_tenant',H42],
  ['h2.foreign_member_review',H42],
  ['h2.foreign_member_request',H42],
  ['h2.preset_context',{"state":"WITHDRAWN","restored":true}],
  ['h2.context_after_commit',""],
  ['h2.definer_no_context',{"n":0,"foreign":0}],
  ['h2.definer_context_A',{"positive":true,"foreign":0}],
  ['h2.definer_context_B',{"n":0,"foreign":0}],
  ['h2.definer_insert_other_tenant',"23514:a request transition requires the request's current state and version, the allowed actor and its own TransitionRequest decision and receipt"],
  ['read_committed.request_action',"C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority"],
  ['read_committed.review_action',"C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority"],
  ['read_committed.transition_request',"C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority"],
  ['read_committed.adopt_request',"C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority"],
  ['read_committed.owning_writer',"C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority"],
  ['held.transition_return',"55000:HELD: a TransitionRequest RETURN is not decided; a reviewer returns a request with ReviewAction RETURN"],
  ['held.adopt_public',"55000:HELD: no owning-domain handler adopts action fixture.note.publish; an adoption happens only inside the owning writer"],
  ['held.adopt_exception',"55000:HELD: bounded exceptions (E7) are not built; an adoption that names one is held"],
];
const bad=EXPECT.filter(([p,v])=>typeof v==='function'?!v(get(p)):JSON.stringify(get(p))!==JSON.stringify(v));
const errors=Object.entries(results).filter(([,r])=>r&&typeof r==='object'&&r.error).map(([k,r])=>({section:k,error:r.error}));
if(results.fatal)errors.push({section:'fatal',error:results.fatal});
if(bad.length||errors.length){console.error('UNEXPECTED: '+JSON.stringify({errors,mismatches:bad.map(([p,v])=>({path:p,expected:typeof v==='function'?'predicate':v,got:get(p)}))}));process.exitCode=1;}
else console.error(`OK: ${EXPECT.length} pinned outcomes`);
