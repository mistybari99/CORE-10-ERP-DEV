// B02 slice D: evidence, independent verification and the audit chain (migration 049; drafted as 051 and renumbered).
// Owner decision C10-DEC-0013; MC04 rulings 2026-12-07 09:17. Run on real PostgreSQL through an ACTUAL restricted
// LOGIN role (a member of c10_app_writer) and the real api.* functions. Acceptance IDs this suite pins:
//   F1/NE-21  a typed evidence-subject registry (aud.evidence_subject_kind). RecordEvidence (/commands/111) records PASS/FAIL only when the
//             subject is a registered aud.release_identity (exact commit, build manifest and environment). OPEN/NOT_RUN for the other
//             admitted kinds. HELD kinds and a verdict on a non-release subject are refused 55000. The documentary B01 path is unchanged.
//   F2        WF-VERIFY: AssignIndependentCheck (/commands/112) and ResolveDiscrepancy (/commands/113). A correction happens only through
//             owning-domain receipts, the reconciliation is verified (independent PASS evidence recorded after the discrepancy), and
//             nothing is overwritten (state OPEN->RESOLVED is a guarded projection).
//   R-10      option খ: a per-work-kind independence setting (ConfigureVerificationIndependence). The DEFAULT is ANOTHER_PERSON (the
//             observer is not the worker whose work is checked) in every tenant and for every work kind. A mandatory legal/safety
//             separation (aud.verification_work_kind) is a floor that the setting never lowers. Q-2 is out of scope and not touched.
//   F3/X7     a per-tenant hash-chained aud.audit_record. It is append-only (no UPDATE/DELETE/TRUNCATE). Each row carries previous_hash and
//             a record_hash over canonical content, checked by a CHECK constraint. aud.verify_audit_chain verifies the chain. Two
//             sessions appending in one tenant are serialised (one waits on the per-tenant advisory lock) and the chain never forks;
//             another tenant does not wait.
//   H2        every new table has tenant-scoped definer RLS. The two global registries hold no tenant data and are read-only to the
//             definer. Proven by negatives: cross-tenant ids through every writer, a caller-preset context, and direct definer probes
//             (no context = no rows, context A sees only A, writing a B row under A is refused, B rows cannot be updated under A).
// Sections: roles (census), registry, evidence (F1), assign (F2), independence (R-10), discrepancy (F2), audit (F3/X7),
//           concurrency (F3/X7), h2 (H2), read_committed, verified_subject (compatibility stage; see subject-binding suite).
// FIXTURES. Native wherever a writer exists. NON-NATIVE rows, each disclosed where it is written:
//   N-1 aud.release_identity rows: deployment-owned, no command writes them (HELD); inserted by the database owner.
//   N-2 aud.discrepancy rows: no command creates a discrepancy (producer HELD). Inserted by the database owner and checked by the
//       integrity trigger (created OPEN, refs resolve in the tenant, HELD expected kinds refused).
//   N-3 owning-domain correction receipts: one RECORDED command receipt of a non-AUD action (lib-pg-fixtures recordedReceipt), the
//       shape any owning-domain writer leaves.
//   N-4 one synthetic mandatory-separation work kind (aud.verification_work_kind). Which work kinds are legal/safety mandatory is HELD
//       (not in the source); the row exists only to prove that the floor cannot be lowered.
//   N-5 documentary evidence artifacts written through the legitimate B01 path (lib-pg-fixtures seedEvidence, every trigger on).
// RESTORE SAFETY (see the migration header): record_hash depends only on stored columns (uuid text, epoch microseconds and hex), never on
// TimeZone or search_path, so a pg_dump/restore keeps verify_audit_chain true. The chain self-FK and the CHECK are restored by pg_dump
// after the data. The RLS context is a transaction-local setting that a restore never needs.
// SYNTHETIC principals, tenants and evidence in a throwaway database. Usage:
//   node tests/b02-evidence-verification-postgres.mjs local <unix-socket-dir> <database>
import {createHash, randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {seedPlan,world} from './lib-settings-flow.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const NAMES=['maker','maker2','owner','rec','rec2','asg','res','obs','cfg','outsider','bowner','bobs','bmaker'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const run=uuid().slice(0,8),W='c10_ev_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const w2=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const w3=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const S=k=>'synthetic-'+k;
// SQLSTATE plus the exact refusal text, so a different refusal with the same SQLSTATE cannot pass for the one under test.
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const results={};
const section=async(name,f)=>{const r={};results[name]=r;try{await f(r);}catch(e){r.error=e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
const sha=s=>createHash('sha256').update(s).digest('hex');
let nk=0;const key=t=>`ev-${t}-${++nk}`;
const ACTIONS=['RecordEvidence','AssignIndependentCheck','ResolveDiscrepancy','ConfigureVerificationIndependence'];
const ROLLBACK=new Error('rollback');
const rolledBack=async f=>{let out;try{await admin.begin(async tx=>{out=await f(tx);throw ROLLBACK;});}catch(e){if(e!==ROLLBACK)return e?.code?`${e.code}:${e.message}`:String(e?.message);}return out;};

// ---- API wrappers (restricted LOGIN role)
const recordEvidence=(who,X,o,db=w)=>db`SELECT * FROM api.record_evidence(${S(who)},${X.T}::uuid,${o.scope??X.R}::uuid,${o.kind??'aud.release_identity'},
  ${o.subject}::uuid,${o.env??'SYNTH-STAGING'},${o.hash},${o.test??'suite.smoke'},${o.result??'PASS'},${o.artifact}::uuid,${'key' in o?o.key:key('rec')})`.then(r=>r[0]);
const setIndependence=(who,X,o,db=w)=>db`SELECT * FROM api.set_verification_independence(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.work??'RULE_DEFINITION_DOCUMENT'},
  ${o.mode},${o.seq}::bigint,${'reason' in o?o.reason:'synthetic reason'},${'key' in o?o.key:key('cfg')})`.then(r=>r[0]);
const assign=(who,X,o,db=w)=>db`SELECT * FROM api.assign_independent_check(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.population}::uuid,${o.cutoff}::timestamptz,
  ${'rule' in o?o.rule:'every-10th'},${o.observer}::uuid,${'key' in o?o.key:key('asg')})`.then(r=>r[0]);
const resolve=(who,X,o,db=w)=>db`SELECT * FROM api.resolve_discrepancy(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.discrepancy}::uuid,${o.kind??'CORRECTED'},
  ${o.corrections??[]}::uuid[],${o.evidence??[]}::uuid[],${'key' in o?o.key:key('res')})`.then(r=>r[0]);

const pick=(r,ks)=>r&&Object.fromEntries(ks.map(k=>[k,r[k]]));
let A,B,fx={},rel={},ev={},cases={},disc={},corr={};
try {
// ================================================================= world =================================================================
await seedPlan(admin,P,PLAN);
A=await world(admin,P,PLAN,'ev-a',['owner','rec','rec2','asg','res','obs','cfg','maker','maker2','outsider']);
B=await world(admin,P,PLAN,'ev-b',['bowner','bobs','bmaker']);
for(const a of ACTIONS){await A.grant('owner',a);await B.grant('bowner',a);}
await A.grant('rec','RecordEvidence');await A.grant('rec2','RecordEvidence');await A.grant('res','RecordEvidence');await A.grant('res','ResolveDiscrepancy');
await A.grant('maker','RecordEvidence');await A.grant('maker','ResolveDiscrepancy');
await A.grant('asg','AssignIndependentCheck');await A.grant('cfg','ConfigureVerificationIndependence');
// N-5: documentary artifacts (B01 path). The worker of an artifact is its registering actor (maker / maker2 / bmaker).
const old=new Date(Date.now()-3600_000);
const fA=makeFixtures(admin,P.maker),fA2=makeFixtures(admin,P.maker2),fB=makeFixtures(admin,P.bmaker);
const art=(f,X,tag)=>f.seedEvidence(X.T,X.R,old,{key:'ev-'+tag+'-'+run,body:JSON.stringify({ev:tag,run})});
for(const t of ['out1','out2','out3','out4','out5','out6','out7','out8','out9','pop1','pop2','exp1'])fx[t]=await art(fA,A,t);
fx.pop3=await art(fA2,A,'pop3');
for(const t of ['bout1','bpop1','bexp1'])fx[t]=await art(fB,B,t);
// N-1: release identities (deployment-owned; no writer).
const release=async(X,k,env)=>{const id=uuid(),at=new Date(Date.now()-1800_000);
  await admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
    VALUES (${id},${X.T},1,${at},${at},${k},${sha('repo-'+k)},${sha('commit-'+k).slice(0,40)},${sha('build-'+k)},${env})`;return id;};
results.fixture={};
try{
  rel.a1=await release(A,'r-2026.12.07-1','SYNTH-STAGING');rel.a2=await release(A,'r-2026.12.07-1','SYNTH-PROD');rel.b1=await release(B,'r-2026.12.07-1','SYNTH-STAGING');
  results.fixture.releases=3;
}catch(e){results.fixture.releases=`${e.code}:${e.message}`;}
results.fixture.artifacts=Object.keys(fx).length;

// ================================================================= roles =================================================================
await section('roles',async ro=>{
  const FNS=['api.record_evidence(text,uuid,uuid,text,uuid,text,text,text,text,uuid,text)',
    'api.set_verification_independence(text,uuid,uuid,text,text,bigint,text,text)',
    'api.assign_independent_check(text,uuid,uuid,uuid,timestamptz,text,uuid,text)',
    'api.resolve_discrepancy(text,uuid,uuid,uuid,text,uuid[],uuid[],text)'];
  const INTERNAL=['api._aud_context(uuid)','api._append_audit(uuid,uuid,uuid,uuid,text,text,uuid,character)'];
  const AUDFNS=['aud.rls_tenant()','aud.verify_audit_chain(uuid)','aud.effective_independence(uuid,text)'];
  const TABLES=['aud.evidence_subject_kind','aud.release_identity','aud.verification_work_kind','aud.verification_independence_setting','aud.verification_case',
    'aud.discrepancy','aud.discrepancy_resolution','aud.discrepancy_correction','aud.audit_record'];
  const exists=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,...INTERNAL,...AUDFNS]}::text[]) f WHERE to_regprocedure(f) IS NOT NULL`)[0].n;
  ro.functions_present=exists;
  ro.tables_present=(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t WHERE to_regclass(t) IS NOT NULL`)[0].n;
  if(exists<FNS.length+INTERNAL.length+AUDFNS.length||ro.tables_present<TABLES.length)throw new Error('slice-D objects absent');
  for(const r of ['c10_app_writer','c10_app_reader']){
    ro[r]={public_functions:(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
      internal:(await admin`SELECT count(*)::int n FROM unnest(${[...INTERNAL,...AUDFNS]}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
      tables:(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p WHERE has_table_privilege(${r},t,p)`)[0].n};
  }
  ro.public_execute=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,...INTERNAL,...AUDFNS]}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE p.proacl IS NULL OR EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee=0)`)[0].n;
  ro.writers_definer_owned_pinned=(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE pg_get_userbyid(p.proowner)='c10_definer' AND p.prosecdef AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
  ro.internal_definer_owned_pinned_invoker=(await admin`SELECT count(*)::int n FROM unnest(${INTERNAL}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE pg_get_userbyid(p.proowner)='c10_definer' AND NOT p.prosecdef AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
  ro.aud_functions_invoker_pinned=(await admin`SELECT count(*)::int n FROM unnest(${AUDFNS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE NOT p.prosecdef AND EXISTS (SELECT FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=pg_catalog%')`)[0].n;
  ro.security_definer_outside_api=(await admin`SELECT array_agg(n.nspname||'.'||p.proname ORDER BY n.nspname||'.'||p.proname) f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname<>'api'`)[0].f;
  ro.forced_rls=(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t JOIN pg_class c ON c.oid=t::regclass WHERE c.relrowsecurity AND c.relforcerowsecurity`)[0].n;
  ro.tenant_scoped_policies=(await admin`SELECT count(DISTINCT schemaname||'.'||tablename)::int n FROM pg_policies WHERE schemaname='aud' AND tablename = ANY(${TABLES.map(t=>t.split('.')[1])}::text[])
    AND roles=ARRAY['c10_definer']::name[] AND coalesce(qual,with_check) LIKE '%rls_tenant()%'`)[0].n;
  ro.global_registry_policies=(await admin`SELECT array_agg(tablename||':'||cmd||':'||qual ORDER BY tablename) a FROM pg_policies WHERE schemaname='aud' AND tablename IN ('evidence_subject_kind','verification_work_kind')`)[0].a;
  ro.unscoped_new_policies=(await admin`SELECT count(*)::int n FROM pg_policies WHERE schemaname='aud' AND tablename = ANY(${TABLES.map(t=>t.split('.')[1])}::text[])
    AND tablename NOT IN ('evidence_subject_kind','verification_work_kind') AND coalesce(qual,'')||coalesce(with_check,'') NOT LIKE '%rls_tenant()%'`)[0].n;
  // H2/R10: each public writer saves the caller's context, clears it on entry and restores it on every return (no SET clause: the hosted
  // non-superuser migration owner may not set a custom parameter in a function SET clause)
  ro.writer_context_reset=(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE NOT coalesce(array_to_string(p.proconfig,',') LIKE '%c10.aud_tenant%',false)
      AND p.prosrc LIKE '%ctx0 text := current_setting(''c10.aud_tenant'', true)%' AND p.prosrc LIKE '%PERFORM set_config(''c10.aud_tenant'', '''', true)%'
      AND (length(p.prosrc)-length(replace(p.prosrc,'RETURN;','')))/7 + 1
          = (length(p.prosrc)-length(replace(p.prosrc,'set_config(''c10.aud_tenant'', coalesce(ctx0, ''''), true)','')))/length('set_config(''c10.aud_tenant'', coalesce(ctx0, ''''), true)')`)[0].n;
  ro.receipt_insert_policy=(await admin`SELECT with_check FROM pg_policies WHERE schemaname='aud' AND tablename='evidence_receipt' AND cmd='INSERT'`)[0]?.with_check??null;
  ro.writer_reads_table=await refusal(()=>w`SELECT count(*) FROM aud.audit_record`);
  ro.writer_calls_internal=await refusal(()=>w`SELECT api._aud_context(${A.T}::uuid)`);
  ro.writer_calls_verify=await refusal(()=>w`SELECT * FROM aud.verify_audit_chain(${A.T}::uuid)`);
});

// ================================================================= registry ================================================================
await section('registry',async r=>{
  r.kinds=(await admin`SELECT array_agg(kind||':'||state||':'||verdict_admitted ORDER BY kind) a FROM aud.evidence_subject_kind`)[0].a;
  r.update=await refusal(()=>admin`UPDATE aud.evidence_subject_kind SET verdict_admitted=true WHERE kind='ops.evidence_artifact'`);
  r.delete=await refusal(()=>admin`DELETE FROM aud.evidence_subject_kind WHERE kind='hr.worker'`);
  r.admit_missing_table=await refusal(()=>admin`INSERT INTO aud.evidence_subject_kind (kind,state,verdict_admitted,basis) VALUES ('zz.absent','ADMITTED',false,'synthetic probe')`);
  r.verdict_on_held=await refusal(()=>admin`INSERT INTO aud.evidence_subject_kind (kind,state,verdict_admitted,basis) VALUES ('zz.held','HELD',true,'synthetic probe')`);
  r.release_update=await refusal(()=>admin`UPDATE aud.release_identity SET commit_ref=${sha('x').slice(0,40)} WHERE id=${rel.a1}`);
  r.release_delete=await refusal(()=>admin`DELETE FROM aud.release_identity WHERE id=${rel.a1}`);
  r.release_future=await refusal(()=>admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
    VALUES (${uuid()},${A.T},1,now()+interval '1 hour',now()+interval '1 hour','r-future',${sha('a')},${sha('b').slice(0,40)},${sha('c')},'SYNTH-STAGING')`);
  r.release_bad_commit=await refusal(()=>admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
    VALUES (${uuid()},${A.T},1,now(),now(),'r-bad',${sha('a')},'HEAD',${sha('c')},'SYNTH-STAGING')`);
  r.release_duplicate=await refusal(()=>admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
    VALUES (${uuid()},${A.T},1,now(),now(),'r-2026.12.07-1',${sha('a')},${sha('b').slice(0,40)},${sha('c')},'SYNTH-STAGING')`);
  r.app_writer_release=await refusal(()=>w`INSERT INTO aud.release_identity (id) VALUES (${uuid()})`);
});

// ================================================================= evidence (F1/NE-21) =====================================================
await section('evidence',async e=>{
  const label=id=>id==null?null:id===rel.a1?'a1':id===rel.a2?'a2':id===rel.b1?'b1':'other';
  const ok=r=>r&&{...pick(r,['result','replayed']),release:label(r.release_identity_id)};
  const pass=await recordEvidence('rec',A,{subject:rel.a1,hash:fx.out1.hash,artifact:fx.out1.artifact,key:'ev-pass-1'});
  ev.pass1=pass.evidence_receipt_id;
  e.pass=ok(pass);e.pass_release_is_a1=pass.release_identity_id===rel.a1;e.pass_audit_seq=Number(pass.audit_seq);
  e.replay=ok(await recordEvidence('rec',A,{subject:rel.a1,hash:fx.out1.hash,artifact:fx.out1.artifact,key:'ev-pass-1'}));
  e.replay_same_receipt=(await recordEvidence('rec',A,{subject:rel.a1,hash:fx.out1.hash,artifact:fx.out1.artifact,key:'ev-pass-1'})).evidence_receipt_id===ev.pass1;
  e.same_key_other_payload=await refusal(()=>recordEvidence('rec',A,{subject:rel.a1,hash:fx.out1.hash,artifact:fx.out1.artifact,result:'FAIL',key:'ev-pass-1'}));
  e.same_key_other_actor=await refusal(()=>recordEvidence('rec2',A,{subject:rel.a1,hash:fx.out1.hash,artifact:fx.out1.artifact,key:'ev-pass-1'}));
  const fail=await recordEvidence('rec2',A,{subject:rel.a1,hash:fx.out2.hash,artifact:fx.out2.artifact,test:'suite.regression',result:'FAIL'});
  ev.fail1=fail.evidence_receipt_id;e.fail=ok(fail);
  const prod=await recordEvidence('rec',A,{subject:rel.a2,env:'SYNTH-PROD',hash:fx.out3.hash,artifact:fx.out3.artifact});
  e.prod_pass=ok(prod);
  e.environment_not_release_environment=await refusal(()=>recordEvidence('rec',A,{subject:rel.a1,env:'SYNTH-PROD',hash:fx.out4.hash,artifact:fx.out4.artifact}));
  e.verdict_on_documentary_subject=await refusal(()=>recordEvidence('rec',A,{kind:'ops.evidence_artifact',subject:fx.pop1.artifact,hash:fx.out4.hash,artifact:fx.out4.artifact}));
  const open=await recordEvidence('rec',A,{kind:'ops.evidence_artifact',subject:fx.pop1.artifact,hash:fx.out4.hash,artifact:fx.out4.artifact,result:'OPEN',test:'review.open'});
  ev.open1=open.evidence_receipt_id;e.open_on_artifact=ok(open);
  e.held_kind=await refusal(()=>recordEvidence('rec',A,{kind:'hr.worker',subject:uuid(),hash:fx.out4.hash,artifact:fx.out4.artifact,result:'NOT_RUN'}));
  e.unknown_kind=await refusal(()=>recordEvidence('rec',A,{kind:'zz.unknown',subject:uuid(),hash:fx.out4.hash,artifact:fx.out4.artifact,result:'NOT_RUN'}));
  e.invalid_result=await refusal(()=>recordEvidence('rec',A,{subject:rel.a1,hash:fx.out4.hash,artifact:fx.out4.artifact,result:'MAYBE'}));
  e.invalid_environment=await refusal(()=>recordEvidence('rec',A,{subject:rel.a1,env:'bad env',hash:fx.out4.hash,artifact:fx.out4.artifact}));
  e.null_subject=await refusal(()=>recordEvidence('rec',A,{subject:null,hash:fx.out4.hash,artifact:fx.out4.artifact}));
  e.artifact_hash_mismatch=await refusal(()=>recordEvidence('rec',A,{subject:rel.a1,hash:fx.out5.hash,artifact:fx.out4.artifact}));
  e.unknown_release=await refusal(()=>recordEvidence('rec',A,{subject:uuid(),hash:fx.out4.hash,artifact:fx.out4.artifact}));
  e.unknown_artifact=await refusal(()=>recordEvidence('rec',A,{subject:rel.a1,hash:fx.out4.hash,artifact:uuid()}));
  e.duplicate_tuple=await refusal(()=>recordEvidence('rec2',A,{subject:rel.a1,hash:fx.out1.hash,artifact:fx.out1.artifact}));
  e.no_grant=await refusal(()=>recordEvidence('outsider',A,{subject:rel.a1,hash:fx.out4.hash,artifact:fx.out4.artifact}));
  e.foreign_scope=await refusal(()=>recordEvidence('rec',A,{scope:B.R,subject:rel.a1,hash:fx.out4.hash,artifact:fx.out4.artifact}));
  // the stored row and its native source: decision, receipt, occurrence, payload
  const [s]=await admin`SELECT e.result, e.subject_ref_kind, e.release_identity_id=${rel.a1} rel, e.origin_actor_id=${P.rec} actor, d.action_key d_action, d.principal_id=${P.rec} d_actor,
      c.action_key, c.contract_version, c.state, c.native_evidence_result IS NOT NULL native, c.effect_refs::text effects, e.source_payload->>'result' payload_result,
      e.recorded_at=c.created_at recorded, e.environment
    FROM aud.evidence_receipt e JOIN iam.scope_decision d ON (d.tenant_id,d.id)=(e.tenant_id,e.authority_decision_id)
    JOIN ops.command_receipt c ON (c.tenant_id,c.id)=(e.tenant_id,e.source_receipt_id) WHERE e.id=${ev.pass1}`;
  e.stored=s;
  e.decision_used_once=(await admin`SELECT count(*)::int n FROM aud.evidence_receipt WHERE authority_decision_id=(SELECT authority_decision_id FROM aud.evidence_receipt WHERE id=${ev.pass1})`)[0].n;
  e.documentary_rows_unchanged=(await admin`SELECT count(*)::int n FROM aud.evidence_receipt WHERE tenant_id=${A.T} AND authority_decision_id IS NULL AND result='NOT_RUN' AND subject_ref=artifact_ref`)[0].n;
  e.native_counts=(await admin`SELECT string_agg(result||'='||n,',' ORDER BY result) s FROM (SELECT result,count(*) n FROM aud.evidence_receipt WHERE tenant_id=${A.T} AND authority_decision_id IS NOT NULL GROUP BY 1) x`)[0].s;
  // the database owner cannot fabricate a verdict outside the native path
  e.owner_documentary_pass=await refusal(()=>admin`UPDATE aud.evidence_receipt SET result='PASS' WHERE id=${fx.out1.receipt}`);
  e.owner_flip_native=await refusal(()=>admin`UPDATE aud.evidence_receipt SET result='PASS' WHERE id=${ev.fail1}`);
  e.owner_delete_native=await refusal(()=>admin`DELETE FROM aud.evidence_receipt WHERE id=${ev.fail1}`);
  // a verdict row without its decision, every trigger off (the CHECK alone refuses it)
  const COLS='tenant_id,version,created_at,updated_at,subject_ref,environment,test_id,artifact_hash,artifact_ref,subject_ref_kind,scope_id,source_receipt_id,occurrence_id,origin_actor_id,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at,recorded_at,source_payload,source_result';
  e.owner_verdict_without_decision=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx.unsafe(`INSERT INTO aud.evidence_receipt (id,result,authority_decision_id,${COLS}) SELECT gen_random_uuid(),'PASS',NULL,${COLS} FROM aud.evidence_receipt WHERE id=$1`,[ev.fail1]);}));
  // same-tenant PASS receipts; since 049 section 9b ActivateProfile and every pack proof accept only a PASS of the exact activation release (B-15)
  e.pass_receipts_visible_to_043=(await admin`SELECT count(*)::int n FROM aud.evidence_receipt WHERE tenant_id=${A.T} AND result='PASS'`)[0].n;
});

// ================================================================= assign (F2) ===========================================================
await section('assign',async a=>{
  const cutoff=new Date(Date.now()-60_000);
  a.invalid=await refusal(()=>assign('asg',A,{population:fx.pop1.artifact,cutoff,observer:null}));
  a.empty_rule=await refusal(()=>assign('asg',A,{population:fx.pop1.artifact,cutoff,observer:P.obs,rule:''}));
  a.no_grant=await refusal(()=>assign('outsider',A,{population:fx.pop1.artifact,cutoff,observer:P.obs}));
  a.unknown_population=await refusal(()=>assign('asg',A,{population:uuid(),cutoff,observer:P.obs}));
  a.cutoff_before_capture=await refusal(()=>assign('asg',A,{population:fx.pop1.artifact,cutoff:new Date(old.getTime()-86400_000),observer:P.obs}));
  a.cutoff_in_future=await refusal(()=>assign('asg',A,{population:fx.pop1.artifact,cutoff:new Date(Date.now()+3600_000),observer:P.obs}));
  a.observer_not_member=await refusal(()=>assign('asg',A,{population:fx.pop1.artifact,cutoff,observer:P.bobs}));
  a.observer_unknown=await refusal(()=>assign('asg',A,{population:fx.pop1.artifact,cutoff,observer:uuid()}));
  a.default_self_check=await refusal(()=>assign('asg',A,{population:fx.pop1.artifact,cutoff,observer:P.maker}));
  const c1=await assign('asg',A,{population:fx.pop1.artifact,cutoff,observer:P.obs,key:'ev-case-1'});
  cases.c1=c1.verification_case_id;
  a.assigned=pick(c1,['state','work_kind','independence','mode_source','replayed']);
  a.sample_digest=c1.sample_digest===sha(`c10.aud.sample.v1|${fx.pop1.hash}|${cutoff.getTime()*1000}|every-10th`);
  a.replay=pick(await assign('asg',A,{population:fx.pop1.artifact,cutoff,observer:P.obs,key:'ev-case-1'}),['state','replayed']);
  a.same_key_other_payload=await refusal(()=>assign('asg',A,{population:fx.pop1.artifact,cutoff,observer:P.res,key:'ev-case-1'}));
  a.same_key_other_actor=await refusal(()=>assign('owner',A,{population:fx.pop1.artifact,cutoff,observer:P.obs,key:'ev-case-1'}));
  const [row]=await admin`SELECT worker_id=${P.maker} worker, observer_id=${P.obs} observer, actor_id=${P.asg} actor, population_ref_kind, mode, setting_id, population_hash=${fx.pop1.hash} hash,
      (SELECT action_key FROM iam.scope_decision d WHERE (d.tenant_id,d.id)=(c.tenant_id,c.authority_decision_id)) decision
    FROM aud.verification_case c WHERE id=${cases.c1}`;
  a.stored=row;
  // a second population by another worker: the observer may be the first worker
  const c2=await assign('asg',A,{population:fx.pop3.artifact,cutoff,observer:P.maker});
  cases.c2=c2.verification_case_id;a.other_worker_observes=pick(c2,['independence','mode_source']);
  // the assigner may observe (R-10 constrains observer vs worker only)
  const c3=await assign('asg',A,{population:fx.pop2.artifact,cutoff,observer:P.asg});
  cases.c3=c3.verification_case_id;a.assigner_observes=pick(c3,['independence','mode_source']);
  a.owner_forged_case=await refusal(()=>admin`INSERT INTO aud.verification_case (id,tenant_id,version,created_at,updated_at,scope_id,population_ref,population_ref_kind,population_cutoff,
      sample_rule,observer_id,state,population_hash,work_kind,worker_id,independence,mode,mode_source,setting_id,sample_digest,actor_id,authority_decision_id,idempotency_key,payload_hash)
    SELECT ${uuid()},tenant_id,1,now(),now(),scope_id,population_ref,population_ref_kind,population_cutoff,sample_rule,worker_id,'ASSIGNED',population_hash,work_kind,worker_id,
      'INDEPENDENT',mode,mode_source,setting_id,sample_digest,actor_id,authority_decision_id,'ev-forged-case',payload_hash FROM aud.verification_case WHERE id=${cases.c1}`);
  a.owner_self_check_case=await refusal(()=>admin`INSERT INTO aud.verification_case (id,tenant_id,version,created_at,updated_at,scope_id,population_ref,population_ref_kind,population_cutoff,
      sample_rule,observer_id,state,population_hash,work_kind,worker_id,independence,mode,mode_source,setting_id,sample_digest,actor_id,authority_decision_id,idempotency_key,payload_hash)
    SELECT ${uuid()},tenant_id,1,now(),now(),scope_id,population_ref,population_ref_kind,population_cutoff,sample_rule,worker_id,'ASSIGNED',population_hash,work_kind,worker_id,
      'SELF_CHECK','SELF_CHECK_ALLOWED','SETTING',setting_id,sample_digest,actor_id,authority_decision_id,'ev-forged-case2',payload_hash FROM aud.verification_case WHERE id=${cases.c1}`);
  a.case_update=await refusal(()=>admin`UPDATE aud.verification_case SET observer_id=${P.maker} WHERE id=${cases.c1}`);
});

// ================================================================= independence (R-10) ===================================================
await section('independence',async d=>{
  const cutoff=new Date(Date.now()-60_000);
  d.default_everywhere=(await admin`SELECT array_agg(t||':'||mode||':'||mode_source ORDER BY t) a FROM (VALUES (${A.T}::uuid,'A'),(${B.T}::uuid,'B')) v(id,t),
      LATERAL aud.effective_independence(v.id,'RULE_DEFINITION_DOCUMENT')`)[0].a;
  d.default_any_kind=(await admin`SELECT mode||':'||mode_source s FROM aud.effective_independence(${A.T}::uuid,'SOME_OTHER_WORK')`)[0].s;
  d.invalid_mode=await refusal(()=>setIndependence('cfg',A,{mode:'NOBODY',seq:0}));
  d.invalid_work_kind=await refusal(()=>setIndependence('cfg',A,{work:'bad kind',mode:'SELF_CHECK_ALLOWED',seq:0}));
  d.missing_reason=await refusal(()=>setIndependence('cfg',A,{mode:'SELF_CHECK_ALLOWED',seq:0,reason:''}));
  d.no_grant=await refusal(()=>setIndependence('outsider',A,{mode:'SELF_CHECK_ALLOWED',seq:0}));
  d.stale=await refusal(()=>setIndependence('cfg',A,{mode:'SELF_CHECK_ALLOWED',seq:3}));
  d.set=pick(await setIndependence('cfg',A,{mode:'SELF_CHECK_ALLOWED',seq:0,key:'ev-set-1'}),['seq','mode','replayed']);
  d.replay=pick(await setIndependence('cfg',A,{mode:'SELF_CHECK_ALLOWED',seq:0,key:'ev-set-1'}),['seq','mode','replayed']);
  d.same_key_other_payload=await refusal(()=>setIndependence('cfg',A,{mode:'SELF_CHECK_ALLOWED',seq:0,reason:'other',key:'ev-set-1'}));
  d.same_key_other_actor=await refusal(()=>setIndependence('owner',A,{mode:'SELF_CHECK_ALLOWED',seq:0,key:'ev-set-1'}));
  d.stale_after_set=await refusal(()=>setIndependence('cfg',A,{mode:'ANOTHER_PERSON',seq:0}));
  d.unchanged=await refusal(()=>setIndependence('cfg',A,{mode:'SELF_CHECK_ALLOWED',seq:1}));
  d.self_check_under_setting=pick(await assign('asg',A,{population:fx.pop1.artifact,cutoff,observer:P.maker}),['independence','mode_source']);
  d.other_kind_still_default=(await admin`SELECT mode||':'||mode_source s FROM aud.effective_independence(${A.T}::uuid,'SOME_OTHER_WORK')`)[0].s;
  d.tenant_b_still_default=await refusal(()=>assign('bowner',B,{population:fx.bpop1.artifact,cutoff,observer:P.bmaker}));
  d.setting_update=await refusal(()=>admin`UPDATE aud.verification_independence_setting SET mode='ANOTHER_PERSON' WHERE tenant_id=${A.T}`);
  d.setting_gap=await refusal(()=>admin`INSERT INTO aud.verification_independence_setting (id,tenant_id,work_kind,seq,mode,scope_id,actor_id,authority_decision_id,reason,idempotency_key,payload_hash,created_at)
    SELECT ${uuid()},tenant_id,work_kind,seq+5,'ANOTHER_PERSON',scope_id,actor_id,authority_decision_id,reason,'ev-gap',payload_hash,now() FROM aud.verification_independence_setting WHERE tenant_id=${A.T} AND seq=1`);
  // N-4: a mandatory legal/safety separation for this work kind (synthetic; which kinds are mandatory is HELD)
  await admin`INSERT INTO aud.verification_work_kind (work_kind,mandatory_separation,basis) VALUES ('RULE_DEFINITION_DOCUMENT',true,'SYNTHETIC fixture N-4: separation floor probe')`;
  d.floor=(await admin`SELECT array_agg(t||':'||mode||':'||mode_source ORDER BY t) a FROM (VALUES (${A.T}::uuid,'A'),(${B.T}::uuid,'B')) v(id,t),
      LATERAL aud.effective_independence(v.id,'RULE_DEFINITION_DOCUMENT')`)[0].a;
  d.floor_self_check=await refusal(()=>assign('asg',A,{population:fx.pop1.artifact,cutoff,observer:P.maker}));
  d.floor_independent=pick(await assign('asg',A,{population:fx.pop1.artifact,cutoff,observer:P.res}),['independence','mode_source']);
  d.lowering_setting_refused=await refusal(()=>setIndependence('cfg',A,{mode:'SELF_CHECK_ALLOWED',seq:1}));
  d.raising_setting=pick(await setIndependence('cfg',A,{mode:'ANOTHER_PERSON',seq:1}),['seq','mode','replayed']);
  d.lowering_after_raise=await refusal(()=>setIndependence('cfg',A,{mode:'SELF_CHECK_ALLOWED',seq:2}));
  d.owner_lowers_floor=await refusal(()=>admin`UPDATE aud.verification_work_kind SET mandatory_separation=false WHERE work_kind='RULE_DEFINITION_DOCUMENT'`);
  d.owner_deletes_floor=await refusal(()=>admin`DELETE FROM aud.verification_work_kind WHERE work_kind='RULE_DEFINITION_DOCUMENT'`);
  d.owner_truncates_floor=await refusal(()=>admin`TRUNCATE aud.verification_work_kind`);
  d.owner_self_check_setting=await refusal(()=>admin`INSERT INTO aud.verification_independence_setting (id,tenant_id,work_kind,seq,mode,scope_id,actor_id,authority_decision_id,reason,idempotency_key,payload_hash,created_at)
    SELECT ${uuid()},tenant_id,work_kind,seq+1,'SELF_CHECK_ALLOWED',scope_id,actor_id,authority_decision_id,reason,'ev-lower',payload_hash,now() FROM aud.verification_independence_setting WHERE tenant_id=${A.T} AND seq=2`);
  // raising a non-mandatory kind to mandatory is allowed
  await admin`INSERT INTO aud.verification_work_kind (work_kind,mandatory_separation,basis) VALUES ('SOME_OTHER_WORK',false,'SYNTHETIC fixture N-4: raise probe')`;
  d.owner_raises_floor=await refusal(()=>admin`UPDATE aud.verification_work_kind SET mandatory_separation=true WHERE work_kind='SOME_OTHER_WORK'`);
  d.history=(await admin`SELECT string_agg(seq||'='||mode,',' ORDER BY seq) s FROM aud.verification_independence_setting WHERE tenant_id=${A.T} AND work_kind='RULE_DEFINITION_DOCUMENT'`)[0].s;
});

// ================================================================= discrepancy (F2) =======================================================
await section('discrepancy',async d=>{
  // N-2: discrepancies (producer HELD) written by the database owner, checked by the integrity trigger
  const mk=(X,c,obs,exp,o={})=>admin`INSERT INTO aud.discrepancy (id,tenant_id,version,created_at,updated_at,verification_case_id,observed_ref,observed_ref_kind,expected_ref,expected_ref_kind,correction_receipt_ref,state)
    VALUES (${o.id??uuid()},${X.T},1,now(),now(),${c},${obs},${o.obsKind??'ops.evidence_artifact'},${exp},${o.expKind??'ops.evidence_artifact'},${o.corr??null},${o.state??'OPEN'}) RETURNING id`.then(r=>r[0].id);
  // a correction receipt older than every discrepancy (N-3)
  const preCorr=(await admin.begin(tx=>fA.recordedReceipt(tx,A.T,A.R,P.owner,'AdjustStockCount',{note:'early'},new Date(Date.now()-600_000)))).receipt;
  d.held_expected_kind=await refusal(()=>mk(A,cases.c1,fx.pop1.artifact,fx.exp1.artifact,{expKind:'aud.acceptance_case'}));
  d.unknown_expected_kind=await refusal(()=>mk(A,cases.c1,fx.pop1.artifact,fx.exp1.artifact,{expKind:'zz.unknown'}));
  d.created_resolved=await refusal(()=>mk(A,cases.c1,fx.pop1.artifact,fx.exp1.artifact,{state:'RESOLVED'}));
  d.correction_ref_column=await refusal(()=>mk(A,cases.c1,fx.pop1.artifact,fx.exp1.artifact,{corr:preCorr}));
  d.foreign_observed=await refusal(()=>mk(A,cases.c1,fx.bpop1.artifact,fx.exp1.artifact));
  d.foreign_case=await refusal(()=>mk(B,cases.c1,fx.bpop1.artifact,fx.bexp1.artifact));
  await sleep(20);
  disc.d1=await mk(A,cases.c1,fx.pop1.artifact,fx.exp1.artifact);
  disc.d2=await mk(A,cases.c3,fx.pop2.artifact,fx.exp1.artifact);
  disc.d3=await mk(A,cases.c2,fx.pop3.artifact,fx.exp1.artifact);
  disc.d4=await mk(A,cases.c1,ev.pass1,fx.exp1.artifact,{obsKind:'aud.evidence_receipt'});
  const [bc]=await w`SELECT * FROM api.assign_independent_check(${S('bowner')},${B.T}::uuid,${B.R}::uuid,${fx.bpop1.artifact}::uuid,${new Date(Date.now()-60_000)},'all',${P.bobs}::uuid,'ev-b-case')`;
  disc.b1=await mk(B,bc.verification_case_id,fx.bpop1.artifact,fx.bexp1.artifact);
  d.duplicate_observed=await refusal(()=>mk(A,cases.c1,fx.pop1.artifact,fx.exp1.artifact));
  await sleep(20);
  // reconciliation evidence recorded AFTER the discrepancies (rec), one by the resolver (res), one FAIL, plus tenant B's
  const recon=await recordEvidence('rec',A,{subject:rel.a1,hash:fx.out5.hash,artifact:fx.out5.artifact,test:'recon.d1'});ev.recon=recon.evidence_receipt_id;
  ev.reconByRes=(await recordEvidence('res',A,{subject:rel.a1,hash:fx.out6.hash,artifact:fx.out6.artifact,test:'recon.self'})).evidence_receipt_id;
  ev.reconFail=(await recordEvidence('rec',A,{subject:rel.a1,hash:fx.out7.hash,artifact:fx.out7.artifact,test:'recon.fail',result:'FAIL'})).evidence_receipt_id;
  // the WORKER of the checked population (maker registered pop1) records a PASS after the discrepancy
  ev.reconByWorker=(await recordEvidence('maker',A,{subject:rel.a1,hash:fx.out9.hash,artifact:fx.out9.artifact,test:'recon.worker'})).evidence_receipt_id;
  const [bbr]=await admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
    VALUES (${uuid()},${B.T},1,now(),now(),'rb-2',${sha('rb')},${sha('rbc').slice(0,40)},${sha('rbb')},'SYNTH-STAGING') RETURNING id`;
  ev.bpass=(await recordEvidence('bowner',B,{subject:bbr.id,hash:fx.bout1.hash,artifact:fx.bout1.artifact,test:'recon.b'})).evidence_receipt_id;
  // N-3: owning-domain correction receipts after the discrepancy; an AUD-action receipt; tenant B's receipt
  const rr=(X,f,actor,action,tag)=>admin.begin(tx=>f.recordedReceipt(tx,X.T,X.R,actor,action,{note:tag},new Date())).then(r=>r.receipt);
  corr.c1=await rr(A,fA,P.owner,'AdjustStockCount','c1');corr.c2=await rr(A,fA,P.owner,'AdjustStockCount','c2');
  corr.aud=await rr(A,fA,P.owner,'RecordEvidence','aud');corr.b=await rr(B,fB,P.bowner,'AdjustStockCount','b');
  d.invalid_kind=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,kind:'OVERWRITE',corrections:[corr.c1],evidence:[ev.recon]}));
  d.corrected_without_correction=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,kind:'CORRECTED',corrections:[],evidence:[ev.recon]}));
  d.no_correction_with_correction=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,kind:'NO_CORRECTION_REQUIRED',corrections:[corr.c1],evidence:[ev.recon]}));
  d.duplicate_ids=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1,corr.c1],evidence:[ev.recon]}));
  d.evidence_1001=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:Array.from({length:1001},()=>uuid())}));
  d.no_evidence=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[]}));
  d.no_grant=await refusal(()=>resolve('outsider',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[ev.recon]}));
  d.unknown_discrepancy=await refusal(()=>resolve('res',A,{discrepancy:uuid(),corrections:[corr.c1],evidence:[ev.recon]}));
  d.evidence_documentary_not_run=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[fx.out1.receipt]}));
  d.evidence_open=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[ev.open1]}));
  d.evidence_fail=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[ev.reconFail]}));
  d.evidence_before_discrepancy=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[ev.pass1]}));
  d.evidence_by_resolver=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[ev.reconByRes]}));
  // ANOTHER_PERSON: neither the reconciling evidence nor the resolution may come from the worker whose work is checked
  d.evidence_by_worker=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[ev.reconByWorker]}));
  d.resolver_is_worker=await refusal(()=>resolve('maker',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[ev.recon]}));
  d.resolver_is_worker_other_case=await refusal(()=>resolve('maker',A,{discrepancy:disc.d2,kind:'NO_CORRECTION_REQUIRED',corrections:[],evidence:[ev.recon]}));
  d.evidence_unknown=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[uuid()]}));
  d.correction_aud_action=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.aud],evidence:[ev.recon]}));
  d.correction_before_discrepancy=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[preCorr],evidence:[ev.recon]}));
  d.correction_unknown=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[uuid()],evidence:[ev.recon]}));
  d.nothing_written=(await admin`SELECT (SELECT count(*) FROM aud.discrepancy_resolution)::int+(SELECT count(*) FROM aud.discrepancy_correction)::int n`)[0].n;
  const r1=await resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[ev.recon],key:'ev-resolve-1'});
  d.resolved=pick(r1,['state','replayed']);d.resolved_id=r1.discrepancy_id===disc.d1;
  d.replay=pick(await resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[ev.recon],key:'ev-resolve-1'}),['state','replayed']);
  d.same_key_other_payload=await refusal(()=>resolve('res',A,{discrepancy:disc.d1,corrections:[corr.c1,corr.c2],evidence:[ev.recon],key:'ev-resolve-1'}));
  d.same_key_other_actor=await refusal(()=>resolve('owner',A,{discrepancy:disc.d1,corrections:[corr.c1],evidence:[ev.recon],key:'ev-resolve-1'}));
  d.resolve_again=await refusal(()=>resolve('owner',A,{discrepancy:disc.d1,corrections:[corr.c2],evidence:[ev.recon]}));
  d.correction_reused=await refusal(()=>resolve('res',A,{discrepancy:disc.d2,corrections:[corr.c1],evidence:[ev.recon]}));
  d.no_correction_required=pick(await resolve('res',A,{discrepancy:disc.d2,kind:'NO_CORRECTION_REQUIRED',corrections:[],evidence:[ev.recon]}),['state','replayed']);
  d.observed_evidence_receipt=pick(await resolve('owner',A,{discrepancy:disc.d4,corrections:[corr.c2],evidence:[ev.recon,ev.reconByRes]}),['state','replayed']);
  // no overwrite: the discrepancy keeps its refs; the owning-domain receipt is untouched; one resolution, its corrections in the child table
  const [s]=await admin`SELECT x.observed_ref=${fx.pop1.artifact} obs, x.expected_ref=${fx.exp1.artifact} exp, x.correction_receipt_ref, x.state, x.version,
      r.resolution_kind, r.actor_id=${P.res} resolver, array_length(r.evidence_ids,1) evidence, (SELECT count(*)::int FROM aud.discrepancy_correction c WHERE c.resolution_id=r.id) corrections,
      (SELECT action_key||':'||state FROM ops.command_receipt c WHERE c.id=${corr.c1}) correction_receipt
    FROM aud.discrepancy x JOIN aud.discrepancy_resolution r ON (r.tenant_id,r.discrepancy_id)=(x.tenant_id,x.id) WHERE x.id=${disc.d1}`;
  d.stored=s;
  // a correction added after the projection, and to a NO_CORRECTION_REQUIRED resolution (owner, every trigger on)
  const late=(disc_,c)=>admin`INSERT INTO aud.discrepancy_correction (id,tenant_id,resolution_id,discrepancy_id,correction_receipt_id)
    SELECT ${uuid()},tenant_id,id,discrepancy_id,${c} FROM aud.discrepancy_resolution WHERE discrepancy_id=${disc_}`;
  const late1=await admin.begin(tx=>fA.recordedReceipt(tx,A.T,A.R,P.owner,'AdjustStockCount',{note:'late'},new Date())).then(r=>r.receipt);
  d.owner_late_correction=await refusal(()=>late(disc.d1,late1));
  d.owner_correction_on_no_correction=await refusal(()=>late(disc.d2,late1));
  // an owner-written resolution that is incomplete (CORRECTED without a correction) cannot drive the projection
  d.owner_incomplete_resolution=await rolledBack(async tx=>{const [dc]=await tx`SELECT authority_decision_id d FROM aud.discrepancy_resolution WHERE discrepancy_id=${disc.d1}`;
    const [nd]=await tx`SELECT api._mint(${S('res')},${A.T}::uuid,${A.R}::uuid,'ResolveDiscrepancy') m`;
    const dec=nd.m.match(/[0-9a-f-]{36}/g)[1];
    await tx`INSERT INTO aud.discrepancy_resolution (id,tenant_id,discrepancy_id,scope_id,resolution_kind,evidence_ids,actor_id,authority_decision_id,idempotency_key,payload_hash,resolved_at)
      VALUES (${uuid()},${A.T},${disc.d3},${A.R},'CORRECTED',ARRAY[${ev.recon}]::uuid[],${P.res},${dec},'ev-incomplete',${sha('i')},clock_timestamp())`;
    return refusal(()=>tx.savepoint(sp=>sp`UPDATE aud.discrepancy SET state='RESOLVED', version=version+1 WHERE id=${disc.d3}`));});
  d.owner_reopen=await refusal(()=>admin`UPDATE aud.discrepancy SET state='OPEN', version=version+1 WHERE id=${disc.d1}`);
  d.owner_resolve_without_resolution=await refusal(()=>admin`UPDATE aud.discrepancy SET state='RESOLVED', version=version+1 WHERE id=${disc.d3}`);
  d.owner_overwrite_ref=await refusal(()=>admin`UPDATE aud.discrepancy SET expected_ref=${fx.out8.artifact} WHERE id=${disc.d3}`);
  d.owner_delete=await refusal(()=>admin`DELETE FROM aud.discrepancy WHERE id=${disc.d3}`);
  d.resolution_update=await refusal(()=>admin`UPDATE aud.discrepancy_resolution SET resolution_kind='NO_CORRECTION_REQUIRED' WHERE discrepancy_id=${disc.d1}`);
  d.correction_delete=await refusal(()=>admin`DELETE FROM aud.discrepancy_correction`);
  d.definer_resolve_without_resolution=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;
    await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`UPDATE aud.discrepancy SET state='RESOLVED', version=version+1 WHERE id=${disc.d3}`;}));
  d.owner_resolution_direct=await refusal(()=>admin`INSERT INTO aud.discrepancy_resolution (id,tenant_id,discrepancy_id,scope_id,resolution_kind,evidence_ids,actor_id,authority_decision_id,idempotency_key,payload_hash,resolved_at)
    SELECT ${uuid()},tenant_id,${disc.d3},scope_id,'NO_CORRECTION_REQUIRED',ARRAY[${fx.out1.receipt}]::uuid[],actor_id,authority_decision_id,'ev-forged-res',payload_hash,now() FROM aud.discrepancy_resolution WHERE discrepancy_id=${disc.d1}`);
  d.states=(await admin`SELECT string_agg(state,',' ORDER BY created_at, id) s FROM aud.discrepancy WHERE tenant_id=${A.T}`)[0].s;
});

// ================================================================= audit chain (F3/X7) ====================================================
await section('audit',async a=>{
  const v=async X=>(await admin`SELECT ok, length::int, head_hash=(SELECT record_hash FROM aud.audit_record WHERE tenant_id=${X.T} ORDER BY seq DESC LIMIT 1) head, first_broken_seq FROM aud.verify_audit_chain(${X.T}::uuid)`)[0];
  a.verify_A=await v(A);a.verify_B=await v(B);
  a.actions_A=(await admin`SELECT string_agg(action_key||'='||n,',' ORDER BY action_key) s FROM (SELECT action_key,count(*) n FROM aud.audit_record WHERE tenant_id=${A.T} GROUP BY 1) x`)[0].s;
  a.native_writes_A=(await admin`SELECT (SELECT count(*) FROM aud.evidence_receipt WHERE tenant_id=${A.T} AND authority_decision_id IS NOT NULL)
      +(SELECT count(*) FROM aud.verification_case WHERE tenant_id=${A.T})+(SELECT count(*) FROM aud.verification_independence_setting WHERE tenant_id=${A.T})
      +(SELECT count(*) FROM aud.discrepancy_resolution WHERE tenant_id=${A.T}) AS n`)[0].n;
  a.every_write_audited=Number(a.native_writes_A)===a.verify_A.length;
  a.links=(await admin`SELECT bool_and((seq=1 AND previous_hash IS NULL) OR previous_hash=(SELECT record_hash FROM aud.audit_record p WHERE (p.tenant_id,p.seq)=(r.tenant_id,r.seq-1))) ok FROM aud.audit_record r WHERE tenant_id=${A.T}`)[0].ok;
  a.subjects_resolve=(await admin`SELECT bool_and(CASE subject_table WHEN 'aud.evidence_receipt' THEN EXISTS (SELECT FROM aud.evidence_receipt x WHERE (x.tenant_id,x.id)=(r.tenant_id,r.subject_id))
      WHEN 'aud.verification_case' THEN EXISTS (SELECT FROM aud.verification_case x WHERE (x.tenant_id,x.id)=(r.tenant_id,r.subject_id))
      WHEN 'aud.verification_independence_setting' THEN EXISTS (SELECT FROM aud.verification_independence_setting x WHERE (x.tenant_id,x.id)=(r.tenant_id,r.subject_id))
      WHEN 'aud.discrepancy_resolution' THEN EXISTS (SELECT FROM aud.discrepancy_resolution x WHERE (x.tenant_id,x.id)=(r.tenant_id,r.subject_id)) ELSE false END) ok FROM aud.audit_record r`)[0].ok;
  const [h]=await admin`SELECT * FROM aud.audit_record WHERE tenant_id=${A.T} ORDER BY seq DESC LIMIT 1`;
  a.update=await refusal(()=>admin`UPDATE aud.audit_record SET action_key='Forged' WHERE id=${h.id}`);
  a.delete=await refusal(()=>admin`DELETE FROM aud.audit_record WHERE id=${h.id}`);
  a.truncate=await refusal(()=>admin`TRUNCATE aud.audit_record`);
  const forge=(tx,o)=>tx`INSERT INTO aud.audit_record (id,tenant_id,version,created_at,updated_at,seq,actor_id,occurrence_id,action_key,scope_id,occurred_at,subject_table,subject_id,payload_hash,previous_hash,record_hash)
    SELECT x.id,${A.T},1,x.at,x.at,${o.seq},${P.owner},NULL,'Forged',${A.R},x.at,'aud.verification_case',${cases.c1},${sha('forged')},${o.prev},
      ${o.badHash?sha('bad'):null}::char(64) FROM (SELECT gen_random_uuid() id, now() at) x`;
  // the same forgery with the canonical hash (aud.audit_record_hash), so only the chain linkage is under test
  const forgeCanon=(tx,o)=>tx`INSERT INTO aud.audit_record (id,tenant_id,version,created_at,updated_at,seq,actor_id,occurrence_id,action_key,scope_id,occurred_at,subject_table,subject_id,payload_hash,previous_hash,record_hash)
    SELECT x.id,${A.T},1,x.at,x.at,${o.seq},${P.owner},NULL,'Forged',${A.R},x.at,'aud.verification_case',${cases.c1},${sha('forged')},${o.prev}::char(64),
      aud.audit_record_hash(${A.T}::uuid,${o.seq}::bigint,x.id,${P.owner}::uuid,NULL::uuid,'Forged',${A.R}::uuid,x.at,'aud.verification_case',${cases.c1}::uuid,${sha('forged')}::char(64),${o.prev}::char(64))
    FROM (SELECT gen_random_uuid() id, now() at) x`;
  a.forge_wrong_hash=await refusal(()=>admin.begin(tx=>forge(tx,{seq:Number(h.seq)+1,prev:h.record_hash,badHash:true})));
  a.forge_wrong_previous=await refusal(()=>admin.begin(tx=>forgeCanon(tx,{seq:Number(h.seq)+1,prev:sha('not-the-head')})));
  a.forge_fork=await refusal(()=>admin.begin(async tx=>{const [p]=await tx`SELECT record_hash FROM aud.audit_record WHERE tenant_id=${A.T} AND seq=1`;await forgeCanon(tx,{seq:2,prev:p.record_hash});}));
  a.fork_with_triggers_off=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    const [p]=await tx`SELECT record_hash FROM aud.audit_record WHERE tenant_id=${A.T} AND seq=1`;await forgeCanon(tx,{seq:2,prev:p.record_hash});}));
  a.second_genesis_with_triggers_off=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await forgeCanon(tx,{seq:1,prev:null});}));
  a.tamper_without_rehash=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE aud.audit_record SET payload_hash=${sha('tampered')} WHERE tenant_id=${A.T} AND seq=2`;}));
  // an owner rewrite with triggers off and the row's hash recomputed: verify_audit_chain detects the broken link (rolled back)
  a.tamper_rehashed=await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE aud.audit_record r SET payload_hash=${sha('tampered')}, record_hash=aud.audit_record_hash(r.tenant_id,r.seq,r.id,r.actor_id,r.occurrence_id,r.action_key,r.scope_id,
      r.occurred_at,r.subject_table,r.subject_id,${sha('tampered')}::char(64),r.previous_hash) WHERE tenant_id=${A.T} AND seq=2`;
    return (await tx`SELECT ok, first_broken_seq FROM aud.verify_audit_chain(${A.T}::uuid)`)[0];});
  a.verify_after_rollback=(await v(A)).ok;
  a.hash_ignores_timezone=(await admin.begin(async tx=>{await tx`SET LOCAL TimeZone='Asia/Dhaka'`;const [x]=await tx`SELECT ok FROM aud.verify_audit_chain(${A.T}::uuid)`;
    await tx`SET LOCAL TimeZone='America/Los_Angeles'`;const [y]=await tx`SELECT ok FROM aud.verify_audit_chain(${A.T}::uuid)`;return x.ok&&y.ok;}));
  a.verify_unknown_tenant=(await admin`SELECT ok, length::int FROM aud.verify_audit_chain(${uuid()}::uuid)`)[0];
});

// ================================================================= concurrency (F3/X7) ====================================================
await section('concurrency',async c=>{
  const mon=postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
  try{
    const [{n:before}]=await admin`SELECT count(*)::int n FROM aud.audit_record WHERE tenant_id=${A.T}`;
    let release;const gate=new Promise(r=>{release=r;});let s1;
    let t1done=false;
    const t1=w2.begin(async tx=>{s1=await recordEvidence('rec',A,{subject:rel.a1,hash:fx.out8.hash,artifact:fx.out8.artifact,test:'concurrency.s1'},tx);await gate;}).finally(()=>{t1done=true;});
    while(!s1&&!t1done)await sleep(20);
    if(!s1)await t1;
    const t2=setIndependence('cfg',A,{work:'CONCURRENT_WORK',mode:'SELF_CHECK_ALLOWED',seq:0},w3);
    let waited=null;for(let i=0;i<100&&!waited;i++){await sleep(30);
      const r=await mon`SELECT wait_event_type, wait_event FROM pg_stat_activity WHERE usename=${W} AND state='active' AND wait_event_type='Lock'`;if(r.length)waited=r[0].wait_event;}
    c.second_session_waits=waited;
    // another tenant appends while tenant A's chain is held
    const t0=Date.now();const bset=await setIndependence('bowner',B,{work:'B_WORK',mode:'ANOTHER_PERSON',seq:0});
    c.other_tenant_not_blocked=Date.now()-t0<2000&&Number(bset.seq)===1;
    c.second_still_waiting=(await mon`SELECT count(*)::int n FROM pg_stat_activity WHERE usename=${W} AND wait_event='advisory'`)[0].n;
    release();await t1;const s2=await t2;
    const seqs=(await admin`SELECT subject_id, seq FROM aud.audit_record WHERE tenant_id=${A.T} AND subject_id IN (${s1.evidence_receipt_id},${s2.setting_id})`);
    const m=Object.fromEntries(seqs.map(r=>[r.subject_id,Number(r.seq)]));
    c.first_seq=m[s1.evidence_receipt_id]-before;c.second_seq=m[s2.setting_id]-before;
    c.chain=(await admin`SELECT ok, length::int-${before} added FROM aud.verify_audit_chain(${A.T}::uuid)`)[0];
    // both orders, many writers at once: still one linear chain
    const many=await Promise.all(Array.from({length:6},(_,i)=>setIndependence('cfg',A,{work:'PAR_'+i,mode:'SELF_CHECK_ALLOWED',seq:0})));
    c.parallel_writes=many.length;
    c.chain_after_parallel=(await admin`SELECT ok, first_broken_seq FROM aud.verify_audit_chain(${A.T}::uuid)`)[0];
    c.no_fork=(await admin`SELECT count(*)=count(DISTINCT previous_hash) ok FROM aud.audit_record WHERE tenant_id=${A.T} AND previous_hash IS NOT NULL`)[0].ok;
  } finally { await mon.end(); }
});

// ================================================================= H2 ======================================================================
await section('h2',async h=>{
  const cutoff=new Date(Date.now()-60_000);
  // through the writers: tenant B's ids under tenant A's authority
  h.evidence_foreign_release=await refusal(()=>recordEvidence('rec',A,{subject:rel.b1,hash:fx.out8.hash,artifact:fx.out8.artifact,test:'h2.release'}));
  h.evidence_foreign_artifact=await refusal(()=>recordEvidence('rec',A,{subject:rel.a1,hash:fx.bout1.hash,artifact:fx.bout1.artifact,test:'h2.artifact'}));
  h.evidence_other_tenant_authority=await refusal(()=>recordEvidence('rec',B,{subject:rel.b1,hash:fx.bout1.hash,artifact:fx.bout1.artifact,test:'h2.authority'}));
  h.assign_foreign_population=await refusal(()=>assign('asg',A,{population:fx.bpop1.artifact,cutoff,observer:P.obs}));
  h.assign_foreign_observer=await refusal(()=>assign('asg',A,{population:fx.pop2.artifact,cutoff,observer:P.bobs}));
  h.resolve_foreign_discrepancy=await refusal(()=>resolve('res',A,{discrepancy:disc.b1,corrections:[corr.c2],evidence:[ev.recon]}));
  h.resolve_foreign_evidence=await refusal(()=>resolve('res',A,{discrepancy:disc.d3,corrections:[corr.c2],evidence:[ev.bpass]}));
  h.resolve_foreign_correction=await refusal(()=>resolve('res',A,{discrepancy:disc.d3,corrections:[corr.b],evidence:[ev.recon]}));
  h.setting_other_tenant_authority=await refusal(()=>setIndependence('cfg',B,{work:'X_WORK',mode:'SELF_CHECK_ALLOWED',seq:0}));
  // a caller-preset context changes nothing and is restored after the call
  h.preset_context=await refusal(()=>w.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    const r=await tx`SELECT * FROM api.record_evidence(${S('rec')},${A.T}::uuid,${A.R}::uuid,'aud.release_identity',${rel.b1}::uuid,'SYNTH-STAGING',${fx.out8.hash},'h2.preset','PASS',${fx.out8.artifact}::uuid,${key('h2')})`;return r;}));
  h.context_after_call=(await w.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-value',true)`;
    await tx`SELECT * FROM api.set_verification_independence(${S('cfg')},${A.T}::uuid,${A.R}::uuid,'CTX_WORK','SELF_CHECK_ALLOWED',0::bigint,'ctx',${key('ctx')})`;
    return (await tx`SELECT current_setting('c10.aud_tenant',true) v`)[0].v;}));
  h.context_after_commit=(await w`SELECT coalesce(current_setting('c10.aud_tenant',true),'') v`)[0].v;
  // direct definer probes: RLS on every tenant table
  const TT=['release_identity','verification_independence_setting','verification_case','discrepancy','discrepancy_resolution','discrepancy_correction','audit_record'];
  const asDefiner=f=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;return f(tx);});
  const counts=async(tx,where)=>{const o={};for(const t of TT)o[t]=(await tx.unsafe(`SELECT count(*)::int n FROM aud.${t} ${where}`))[0].n;return o;};
  h.owner_sees=await counts(admin,`WHERE tenant_id IN ('${A.T}','${B.T}')`);
  h.definer_no_context=await asDefiner(tx=>counts(tx,''));
  h.definer_context_A_foreign=await asDefiner(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;return counts(tx,`WHERE tenant_id<>'${A.T}'`);});
  h.definer_context_A_own=await asDefiner(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;return counts(tx,`WHERE tenant_id='${A.T}'`);});
  // a B row that passes every trigger (B's own ConfigureVerificationIndependence decision; B's rows are invisible under A, so seq 1 looks next)
  const [bset]=await admin`SELECT authority_decision_id d FROM aud.verification_independence_setting WHERE tenant_id=${B.T} LIMIT 1`;
  h.definer_insert_B_under_A=await refusal(()=>asDefiner(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    await tx`INSERT INTO aud.verification_independence_setting (id,tenant_id,work_kind,seq,mode,scope_id,actor_id,authority_decision_id,reason,idempotency_key,payload_hash,created_at)
      VALUES (${uuid()},${B.T},'H2_WORK',1,'ANOTHER_PERSON',${B.R},${P.bowner},${bset.d},'x','h2-x',${sha('x')},clock_timestamp())`;}));
  h.definer_audit_B_under_A=await refusal(()=>asDefiner(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    // the definer cannot see B's chain under A, so a B genesis row looks linked; RLS still refuses it
    await tx`INSERT INTO aud.audit_record (id,tenant_id,version,created_at,updated_at,seq,actor_id,occurrence_id,action_key,scope_id,occurred_at,subject_table,subject_id,payload_hash,previous_hash,record_hash)
      SELECT x.id,${B.T},1,x.at,x.at,1,${P.bowner},NULL,'X',${B.R},x.at,'aud.verification_case',x.id,${sha('x')},NULL,
        aud.audit_record_hash(${B.T}::uuid,1::bigint,x.id,${P.bowner}::uuid,NULL::uuid,'X',${B.R}::uuid,x.at,'aud.verification_case',x.id,${sha('x')}::char(64),NULL::char(64))
      FROM (SELECT gen_random_uuid() id, now() at) x`;}));
  h.definer_update_B_under_A=await asDefiner(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    return (await tx`UPDATE aud.discrepancy SET state='RESOLVED', version=version+1 WHERE id=${disc.b1} RETURNING id`).length;});
  // evidence_receipt: a source receipt that passes every trigger is written by the owner first, then the definer inserts (rolled back)
  const receiptProbe=(X,actor,p,decision)=>refusal(()=>admin.begin(async tx=>{const id=uuid(),occ=uuid(),rcp=uuid(),at=new Date();
    const [{ph}]=await tx`SELECT ops.flat_evidence_hash(${tx.json(p)}::jsonb) ph`;
    await tx`INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES(${occ},${X.T},1,${at},${at},'evidence-test',${rcp},${ph},${actor},${at},${at},'CAPTURED')`;
    await tx`INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
      VALUES(${rcp},${X.T},1,${at},${at},${occ},'RecordEvidence',${rcp},${ph},'RECORDED',${actor},${X.R},'0.4-semantic-audit-candidate',${uuid()},${tx.json({evidence_receipt_id:id})},'[]','{}')`;
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    await tx`INSERT INTO aud.evidence_receipt (id,tenant_id,version,created_at,updated_at,subject_ref,environment,test_id,artifact_hash,result,artifact_ref,subject_ref_kind,scope_id,source_receipt_id,source_payload,authority_decision_id)
      VALUES (${id},${X.T},1,${at},${at},${p.subject_id},${p.environment},${p.test_id},${p.artifact_hash},${p.result},${p.artifact_ref},${p.subject_kind},${X.R},${rcp},${tx.json(p)},${decision})`;}));
  const [bdec]=await admin`SELECT authority_decision_id d FROM aud.evidence_receipt WHERE id=${ev.bpass}`;
  h.definer_native_receipt_B_under_A=await receiptProbe(B,P.bowner,{subject_kind:'ops.evidence_artifact',subject_id:fx.bpop1.artifact,environment:'SYNTH-STAGING',
    test_id:'h2.forge',artifact_hash:fx.bout1.hash,result:'OPEN',artifact_ref:fx.bout1.artifact},bdec.d);
  h.definer_documentary_receipt=await receiptProbe(A,P.maker,{subject_kind:'ops.evidence_artifact',subject_id:fx.out8.artifact,environment:'DESIGN',
    test_id:'h2.doc',artifact_hash:fx.out8.hash,result:'NOT_RUN',artifact_ref:fx.out8.artifact},null);
  h.definer_global_registries=await asDefiner(async tx=>({kinds:(await tx`SELECT count(*)::int n FROM aud.evidence_subject_kind`)[0].n,
    floors:(await tx`SELECT count(*)::int n FROM aud.verification_work_kind`)[0].n,
    write:await refusal(()=>tx.savepoint(s=>s`INSERT INTO aud.verification_work_kind (work_kind,mandatory_separation,basis) VALUES ('H2_KIND',false,'x')`))}));
  // contrast (disclosed residual, pre-existing): the 011 evidence receipt table keeps its USING(true) definer read policy
  h.preexisting_receipt_read_cross_tenant=await asDefiner(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    return (await tx`SELECT count(*)::int n FROM aud.evidence_receipt WHERE tenant_id=${B.T}`)[0].n>0;});
});

// ================================================================= read committed / verified subject =======================================
await section('read_committed',async r=>{
  r.record_repeatable_read=await refusal(()=>w.begin('isolation level repeatable read',tx=>recordEvidence('rec',A,{subject:rel.a1,hash:fx.out8.hash,artifact:fx.out8.artifact,test:'rc.rr'},tx)));
  r.assign_serializable=await refusal(()=>w.begin('isolation level serializable',tx=>assign('asg',A,{population:fx.pop2.artifact,cutoff:new Date(Date.now()-60_000),observer:P.obs},tx)));
  r.resolve_repeatable_read=await refusal(()=>w.begin('isolation level repeatable read',tx=>resolve('res',A,{discrepancy:disc.d3,corrections:[corr.c2],evidence:[ev.recon]},tx)));
  r.set_serializable=await refusal(()=>w.begin('isolation level serializable',tx=>setIndependence('cfg',A,{work:'RC_WORK',mode:'SELF_CHECK_ALLOWED',seq:0},tx)));
});
await section('verified_subject',async v=>{
  v.compatibility_stage=!(await admin`SELECT iam.subject_verification_required() r`)[0].r;
  v.guard_first=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
    AND p.proname IN ('record_evidence','set_verification_independence','assign_independent_check','resolve_discrepancy')
    AND position('PERFORM api._require_verified_subject(p_subject);' IN p.prosrc) BETWEEN 1 AND position('PERFORM pol.require_read_committed();' IN p.prosrc)
    AND position('PERFORM pol.require_read_committed();' IN p.prosrc) < position('api._mint(' IN p.prosrc)`)[0].n;
});
} finally {
  await w.end();await w2.end();await w3.end();
  await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});await admin.end();
}
console.log(JSON.stringify(results));
// Fail loudly on the load-bearing outcomes (the JSON above is the receipt).
const get=p=>p.split('.').reduce((o,k)=>o?.[k],results);
const H42='42501:authority held';
const EXPECT=[
  ['fixture.releases',3],
  ['roles.c10_app_writer',{public_functions:4,internal:0,tables:0}],['roles.c10_app_reader',{public_functions:0,internal:0,tables:0}],['roles.public_execute',0],
  ['roles.writers_definer_owned_pinned',4],['roles.internal_definer_owned_pinned_invoker',2],['roles.aud_functions_invoker_pinned',3],['roles.forced_rls',9],
  ['roles.tenant_scoped_policies',7],['roles.unscoped_new_policies',0],['roles.writer_context_reset',4],
  ['roles.global_registry_policies',['evidence_subject_kind:SELECT:true','verification_work_kind:SELECT:true']],
  ['roles.security_definer_outside_api',['pol.require_enforcement_current','pol.require_settings_audit','pol.require_settings_audit_matches']],
  ['roles.writer_reads_table','42501:permission denied for schema aud'],['roles.writer_calls_internal','42501:permission denied for function _aud_context'],
  ['roles.writer_calls_verify','42501:permission denied for schema aud'],
  ['registry.kinds',['ast.asset:HELD:false','aud.release_identity:ADMITTED:true','hr.worker:HELD:false','int.adapter_version:HELD:false','mdm.item:HELD:false','mdm.party:HELD:false',
    'ops.evidence_artifact:ADMITTED:false','ops.occurrence:ADMITTED:false','org.business:ADMITTED:false','org.site:ADMITTED:false','pol.policy_version:ADMITTED:false','pro.profile_version:HELD:false']],
  ['registry.update','23514:evidence_subject_kind identity is immutable'],['registry.delete','23514:evidence_subject_kind identity is immutable'],
  ['registry.admit_missing_table','23514:evidence_subject_kind_not_a_tenant_table'],['registry.verdict_on_held',s=>s.startsWith('23514:')],
  ['registry.release_update','23514:release_identity identity is immutable'],['registry.release_delete','23514:release_identity identity is immutable'],
  ['registry.release_future','23514:release_identity_not_yet_registered'],['registry.release_bad_commit',s=>s.startsWith('23514:')],
  ['registry.release_duplicate',s=>s.startsWith('23505:')],['registry.app_writer_release','42501:permission denied for schema aud'],
  ['evidence.pass',{result:'PASS',replayed:false,release:'a1'}],['evidence.pass_release_is_a1',true],
  ['evidence.replay.replayed',true],['evidence.replay.release','a1'],['evidence.fail.release','a1'],['evidence.prod_pass.release','a2'],['evidence.replay_same_receipt',true],
  ['evidence.same_key_other_payload','23505:idempotency_key_reused_with_different_payload'],['evidence.same_key_other_actor','23505:idempotency_key_reused_by_another_actor'],
  ['evidence.fail.result','FAIL'],['evidence.prod_pass.result','PASS'],
  ['evidence.environment_not_release_environment','23514:evidence_environment_not_release_environment'],
  ['evidence.verdict_on_documentary_subject','55000:HELD: a PASS/FAIL verdict binds a registered release identity; ops.evidence_artifact records OPEN or NOT_RUN only'],
  ['evidence.open_on_artifact',{result:'OPEN',replayed:false,release:null}],
  ['evidence.held_kind','55000:HELD: evidence subject kind hr.worker has no admitted subject table'],['evidence.unknown_kind','23514:evidence_subject_kind_unknown'],
  ['evidence.invalid_result','23514:evidence_request_invalid'],['evidence.invalid_environment','23514:evidence_request_invalid'],['evidence.null_subject','23514:evidence_request_invalid'],
  ['evidence.artifact_hash_mismatch','23514:evidence_artifact_mismatch'],['evidence.unknown_release','23503:evidence_subject_not_in_tenant'],
  ['evidence.unknown_artifact','23503:evidence_artifact_not_in_tenant'],['evidence.duplicate_tuple','23505:evidence_already_recorded'],
  ['evidence.no_grant',H42],['evidence.foreign_scope',H42],
  ['evidence.stored',{result:'PASS',subject_ref_kind:'aud.release_identity',rel:true,actor:true,d_action:'RecordEvidence',d_actor:true,action_key:'RecordEvidence',
    contract_version:'0.4-semantic-audit-candidate',state:'RECORDED',native:true,effects:'[]',payload_result:'PASS',recorded:true,environment:'SYNTH-STAGING'}],
  ['evidence.decision_used_once',1],['evidence.native_counts','FAIL=1,OPEN=1,PASS=2'],
  ['evidence.owner_documentary_pass','23514:evidence_receipt identity is immutable'],['evidence.owner_flip_native','23514:evidence_receipt identity is immutable'],
  ['evidence.owner_delete_native','23514:evidence_receipt identity is immutable'],
  ['evidence.owner_verdict_without_decision',s=>s.startsWith('23514:new row for relation "evidence_receipt" violates check constraint "evidence_receipt_')],
  ['assign.invalid','23514:verification_request_invalid'],['assign.empty_rule','23514:verification_request_invalid'],['assign.no_grant',H42],
  ['assign.unknown_population','23503:population_not_in_tenant'],['assign.cutoff_before_capture','23514:population_cutoff_before_capture'],
  ['assign.cutoff_in_future','23514:population_cutoff_in_future'],['assign.observer_not_member','23514:observer_not_current_member'],['assign.observer_unknown','23514:observer_not_current_member'],
  ['assign.default_self_check','42501:verification_observer_not_independent'],
  ['assign.assigned',{state:'ASSIGNED',work_kind:'RULE_DEFINITION_DOCUMENT',independence:'INDEPENDENT',mode_source:'DEFAULT',replayed:false}],
  ['assign.sample_digest',true],['assign.replay',{state:'ASSIGNED',replayed:true}],
  ['assign.same_key_other_payload','23505:idempotency_key_reused_with_different_payload'],['assign.same_key_other_actor','23505:idempotency_key_reused_by_another_actor'],
  ['assign.stored',{worker:true,observer:true,actor:true,population_ref_kind:'ops.evidence_artifact',mode:'ANOTHER_PERSON',setting_id:null,hash:true,decision:'AssignIndependentCheck'}],
  ['assign.other_worker_observes',{independence:'INDEPENDENT',mode_source:'DEFAULT'}],['assign.assigner_observes',{independence:'INDEPENDENT',mode_source:'DEFAULT'}],
  ['assign.owner_forged_case','23514:verification_case_independence_mismatch'],['assign.owner_self_check_case','23514:verification_case_mode_mismatch'],
  ['assign.case_update','23514:verification_case identity is immutable'],
  ['independence.default_everywhere',['A:ANOTHER_PERSON:DEFAULT','B:ANOTHER_PERSON:DEFAULT']],['independence.default_any_kind','ANOTHER_PERSON:DEFAULT'],
  ['independence.invalid_mode','23514:verification_independence_invalid'],['independence.invalid_work_kind','23514:verification_independence_invalid'],
  ['independence.missing_reason','23514:verification_independence_invalid'],['independence.no_grant',H42],['independence.stale','40001:stale_expected_version'],
  ['independence.set',{seq:'1',mode:'SELF_CHECK_ALLOWED',replayed:false}],['independence.replay',{seq:'1',mode:'SELF_CHECK_ALLOWED',replayed:true}],
  ['independence.same_key_other_payload','23505:idempotency_key_reused_with_different_payload'],['independence.same_key_other_actor','23505:idempotency_key_reused_by_another_actor'],
  ['independence.stale_after_set','40001:stale_expected_version'],['independence.unchanged','23514:verification_independence_unchanged'],
  ['independence.self_check_under_setting',{independence:'SELF_CHECK',mode_source:'SETTING'}],['independence.other_kind_still_default','ANOTHER_PERSON:DEFAULT'],
  ['independence.tenant_b_still_default','42501:verification_observer_not_independent'],
  ['independence.setting_update','23514:verification_independence_setting identity is immutable'],['independence.setting_gap','23514:verification_independence_setting_not_contiguous'],
  ['independence.floor',['A:ANOTHER_PERSON:MANDATORY_FLOOR','B:ANOTHER_PERSON:MANDATORY_FLOOR']],
  ['independence.floor_self_check','42501:verification_observer_not_independent'],['independence.floor_independent',{independence:'INDEPENDENT',mode_source:'MANDATORY_FLOOR'}],
  ['independence.lowering_setting_refused','23514:mandatory_separation_cannot_be_lowered'],['independence.raising_setting',{seq:'2',mode:'ANOTHER_PERSON',replayed:false}],
  ['independence.lowering_after_raise','23514:mandatory_separation_cannot_be_lowered'],['independence.owner_lowers_floor','23514:mandatory_separation_cannot_be_lowered'],
  ['independence.owner_deletes_floor','23514:mandatory_separation_cannot_be_lowered'],['independence.owner_truncates_floor','23514:mandatory_separation_cannot_be_lowered'],
  ['independence.owner_self_check_setting','23514:mandatory_separation_cannot_be_lowered'],['independence.owner_raises_floor','OK'],
  ['independence.history','1=SELF_CHECK_ALLOWED,2=ANOTHER_PERSON'],
  ['discrepancy.held_expected_kind','55000:HELD: discrepancy expected_ref_kind aud.acceptance_case has no table'],
  ['discrepancy.unknown_expected_kind',s=>s.startsWith('23514:')],['discrepancy.created_resolved','23514:discrepancy_created_open_only'],
  ['discrepancy.correction_ref_column',s=>s.startsWith('23514:')],['discrepancy.foreign_observed','23503:discrepancy_reference_not_in_tenant'],
  ['discrepancy.foreign_case','23503:discrepancy_reference_not_in_tenant'],['discrepancy.duplicate_observed',s=>s.startsWith('23505:')],
  ['discrepancy.invalid_kind','23514:discrepancy_resolution_invalid'],['discrepancy.corrected_without_correction','23514:discrepancy_resolution_invalid'],
  ['discrepancy.no_correction_with_correction','23514:discrepancy_resolution_invalid'],['discrepancy.duplicate_ids','23514:discrepancy_resolution_invalid'],
  ['discrepancy.evidence_1001','23514:discrepancy_resolution_invalid'],['discrepancy.no_evidence','23514:reconciliation_evidence_required'],
  ['discrepancy.no_grant',H42],['discrepancy.unknown_discrepancy','23503:discrepancy_not_found'],
  ['discrepancy.evidence_documentary_not_run','23514:reconciliation_not_verified'],['discrepancy.evidence_open','23514:reconciliation_not_verified'],
  ['discrepancy.evidence_fail','23514:reconciliation_not_verified'],['discrepancy.evidence_before_discrepancy','23514:reconciliation_precedes_discrepancy'],
  ['discrepancy.evidence_by_resolver','42501:reconciliation_not_independent'],['discrepancy.evidence_by_worker','42501:reconciliation_not_independent'],
  ['discrepancy.resolver_is_worker','42501:resolver_not_independent'],['discrepancy.resolver_is_worker_other_case','42501:resolver_not_independent'],['discrepancy.evidence_unknown','23503:evidence_reference_not_in_tenant'],
  ['discrepancy.correction_aud_action','23514:correction_not_owning_domain'],['discrepancy.correction_before_discrepancy','23514:correction_precedes_discrepancy'],
  ['discrepancy.correction_unknown','23503:correction_receipt_not_in_tenant'],['discrepancy.nothing_written',0],
  ['discrepancy.resolved',{state:'RESOLVED',replayed:false}],['discrepancy.resolved_id',true],['discrepancy.replay',{state:'RESOLVED',replayed:true}],
  ['discrepancy.same_key_other_payload','23505:idempotency_key_reused_with_different_payload'],['discrepancy.same_key_other_actor','23505:idempotency_key_reused_by_another_actor'],
  ['discrepancy.resolve_again','23514:discrepancy_not_open'],['discrepancy.correction_reused','23505:correction_receipt_already_used'],
  ['discrepancy.no_correction_required',{state:'RESOLVED',replayed:false}],['discrepancy.observed_evidence_receipt',{state:'RESOLVED',replayed:false}],
  ['discrepancy.stored',{obs:true,exp:true,correction_receipt_ref:null,state:'RESOLVED',version:'2',resolution_kind:'CORRECTED',resolver:true,evidence:1,corrections:1,correction_receipt:'AdjustStockCount:RECORDED'}],
  ['discrepancy.owner_late_correction','23514:discrepancy_not_open'],['discrepancy.owner_correction_on_no_correction','23514:discrepancy_resolution_invalid'],
  ['discrepancy.owner_incomplete_resolution','23514:discrepancy_state_changes_only_through_resolution'],
  ['discrepancy.owner_reopen','23514:discrepancy_state_changes_only_through_resolution'],['discrepancy.owner_resolve_without_resolution','23514:discrepancy_state_changes_only_through_resolution'],
  ['discrepancy.owner_overwrite_ref','23514:discrepancy_state_changes_only_through_resolution'],['discrepancy.owner_delete','23514:discrepancy identity is immutable'],
  ['discrepancy.resolution_update','23514:discrepancy_resolution identity is immutable'],['discrepancy.correction_delete','23514:discrepancy_correction identity is immutable'],
  ['discrepancy.definer_resolve_without_resolution','23514:discrepancy_state_changes_only_through_resolution'],
  ['discrepancy.owner_resolution_direct','23514:reconciliation_not_verified'],['discrepancy.states','RESOLVED,RESOLVED,OPEN,RESOLVED'],
  ['audit.verify_A.ok',true],['audit.verify_A.head',true],['audit.verify_A.first_broken_seq',null],['audit.verify_B.ok',true],['audit.every_write_audited',true],
  ['audit.links',true],['audit.subjects_resolve',true],
  ['audit.update','23514:audit_record identity is immutable'],['audit.delete','23514:audit_record identity is immutable'],['audit.truncate','23514:audit_record identity is immutable'],
  ['audit.forge_wrong_hash','23514:new row for relation "audit_record" violates check constraint "audit_record_hash_matches"'],
  ['audit.forge_wrong_previous','23514:audit_chain_link_mismatch'],['audit.forge_fork','23514:audit_chain_link_mismatch'],
  ['audit.fork_with_triggers_off','23505:duplicate key value violates unique constraint "audit_record_tenant_id_seq_key"'],
  ['audit.second_genesis_with_triggers_off','23505:duplicate key value violates unique constraint "audit_record_tenant_id_seq_key"'],
  ['audit.tamper_without_rehash','23514:new row for relation "audit_record" violates check constraint "audit_record_hash_matches"'],
  ['audit.tamper_rehashed',{ok:false,first_broken_seq:'3'}],['audit.verify_after_rollback',true],['audit.hash_ignores_timezone',true],
  ['audit.verify_unknown_tenant',{ok:true,length:0}],
  ['concurrency.second_session_waits','advisory'],['concurrency.other_tenant_not_blocked',true],['concurrency.second_still_waiting',1],
  ['concurrency.first_seq',1],['concurrency.second_seq',2],['concurrency.chain',{ok:true,added:2}],
  ['concurrency.chain_after_parallel',{ok:true,first_broken_seq:null}],['concurrency.no_fork',true],
  ['h2.evidence_foreign_release','23503:evidence_subject_not_in_tenant'],['h2.evidence_foreign_artifact','23503:evidence_artifact_not_in_tenant'],
  ['h2.evidence_other_tenant_authority',H42],['h2.assign_foreign_population','23503:population_not_in_tenant'],['h2.assign_foreign_observer','23514:observer_not_current_member'],
  ['h2.resolve_foreign_discrepancy','23503:discrepancy_not_found'],['h2.resolve_foreign_evidence','23503:evidence_reference_not_in_tenant'],
  ['h2.resolve_foreign_correction','23503:correction_receipt_not_in_tenant'],['h2.setting_other_tenant_authority',H42],
  ['h2.preset_context','23503:evidence_subject_not_in_tenant'],['h2.context_after_call','caller-value'],['h2.context_after_commit',''],
  ['h2.definer_no_context',{release_identity:0,verification_independence_setting:0,verification_case:0,discrepancy:0,discrepancy_resolution:0,discrepancy_correction:0,audit_record:0}],
  ['h2.definer_context_A_foreign',{release_identity:0,verification_independence_setting:0,verification_case:0,discrepancy:0,discrepancy_resolution:0,discrepancy_correction:0,audit_record:0}],
  ['h2.definer_context_A_own',o=>{try{const x=JSON.parse(o);return Object.values(x).every(n=>n>0);}catch{return false;}}],
  ['h2.definer_insert_B_under_A','42501:new row violates row-level security policy for table "verification_independence_setting"'],
  ['h2.definer_audit_B_under_A','42501:new row violates row-level security policy for table "audit_record"'],
  ['h2.definer_update_B_under_A',0],
  ['h2.definer_native_receipt_B_under_A','42501:new row violates row-level security policy for table "evidence_receipt"'],
  ['h2.definer_documentary_receipt','42501:new row violates row-level security policy for table "evidence_receipt"'],
  ['h2.definer_global_registries',o=>{try{const x=JSON.parse(o);return x.kinds===12&&x.floors>=1&&x.write==='42501:permission denied for table verification_work_kind';}catch{return false;}}],
  ['h2.preexisting_receipt_read_cross_tenant',true],
  ...['record_repeatable_read','assign_serializable','resolve_repeatable_read','set_serializable'].map(k=>['read_committed.'+k,
    'C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority']),
  ['verified_subject.guard_first',4]];
const val=p=>{const v=get(p);return typeof v==='object'&&v!==null?JSON.stringify(v):String(v);};
const bad=EXPECT.filter(([p,v])=>typeof v==='function'?!v(val(p)):JSON.stringify(get(p))!==JSON.stringify(v));
const errors=Object.entries(results).filter(([,r])=>r&&r.error).map(([k,r])=>({section:k,error:r.error}));
if(bad.length||errors.length){console.error('UNEXPECTED: '+JSON.stringify({errors,mismatches:bad.map(([p,v])=>({path:p,expected:typeof v==='function'?'predicate':v,got:get(p)}))}));process.exitCode=1;}
else console.error(`OK: ${EXPECT.length} pinned outcomes`);
