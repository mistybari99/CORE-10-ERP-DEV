// B04 pre-build slice S2 (migration 068, provisional): FIN period close and reopen storage (receipt key b04_s2_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Sources: R02 fin.close_snapshot, fin.period_reopen; C/50 ClosePeriod,
// C/235 ReopenPeriod; C10-DETAIL-FIN-001-period-close-locks-and-reopen; b04/reports/SLICE_PLAN.md S2; b04/DECISIONS.md D-15, D-16.
//   P-01  structure: FORCE RLS, append-only, no client or PUBLIC privilege, FKs indexed and validated; close_snapshot_unadmitted and
//         period_reopen_unadmitted CHECK (false); the reconciliation kind equals what its FK holds (D-15); one snapshot per (tenant, entity,
//         period, version); one reopen per snapshot (D-16); no write policy and no definer INSERT on either table.
//   P-02  no writer: no function writes close_snapshot or period_reopen; fin.fiscal_period's 067 history trigger is unchanged.
//   P-03  ClosePeriod / ReopenPeriod HELD 55000 before authority with the exact re-entry; unbound 42501; K-1 rows HELD (068); no K-5 row.
//   P-04  history and direct writes refused (owner hits the physical hold; app role 42501; UPDATE / DELETE / TRUNCATE refused).
//   P-05  hold_lifted_preview (acceptance:false; D-14): in ONE rolled-back transaction with ONLY the two *_unadmitted CHECKs dropped, a
//         snapshot names a REAL evidence receipt (the B02 evidence fixture chain) and a reopen names a REAL review decision (the B02 policy
//         pipeline). Snapshot of a period of another entity, another reconciliation kind, a non-hex hash, a duplicate version, a reopen naming a
//         snapshot of another period, a second reopen of one snapshot, an empty or padded reason, a cross-tenant snapshot: all refused.
//         Close lock (067): a CLOSED period refuses a journal. Nothing survives the rollback.
//   P-06  NOT_RUN with re-entry: the close and reopen writers (trial-balance hash recomputation, concurrent close vs post, reopen by an
//         independent reviewer C045, the period state transition) need ClosePeriod's reconciliation evidence and a journal producer.
// Usage: node tests/b04-s2-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,UNBOUND,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const H=await harness('b04s2',['closer','other']);
const {admin,w,P,S,key,as,unbound,census,delta,nw,test,notRun,setup,finish,seedEvidence}=H;
const empty=c=>Object.keys(c).length===0;
const TABLES=['fin.close_snapshot','fin.period_reopen'];
const R={
  close:'55000:HELD: RECONCILIATION_EVIDENCE_NOT_ADMITTED: ClosePeriod needs certified reconciliation receipts for the exact period, entity and cutoff (no arbitrary PASS) and a trial balance over posted journals; no reconciliation producer is admitted and no journal producer is admitted (MC04 combined ruling 2026-12-11 Q-2); re-entry B04 admission with the Q-2 journal routes and an admitted reconciliation receipt producer (B04 S9 bank reconciliation)',
  reopen:'55000:HELD: PERIOD_NOT_CLOSABLE: ReopenPeriod reopens only a closed snapshot and ClosePeriod is HELD; re-entry with ClosePeriod (independent review C045 and the period state transition are designed with it)',
};
const worlds=await setup({a:[...ROUTE_MEMBERS,'closer'],b:['other']},{beforePin:async o=>({route:await H.routePolicy(o.a,'ReopenPeriod')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.route.policyVersionId;
await A.grant('closer','ClosePeriod');await A.grant('closer','ReopenPeriod');
const entity=async T=>{const E=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;return E;};
const EA=await entity(A.T),EA2=await entity(A.T),EB=await entity(B.T);

await test('P-01',async(o,ok)=>{
  for(const t of TABLES){const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56 AND g.tgfoid='iam.reject_identity_retarget'::regproc) AS append_only,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') AS client,
      EXISTS(SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee=0) AS public_acl,
      has_table_privilege('c10_definer',c.oid,'INSERT') AS definer_insert,
      (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname='fin' AND p.tablename=c.relname AND p.cmd<>'SELECT') AS write_policies
    FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o[t]=x;ok(x&&x.rls&&x.append_only&&!x.client&&!x.public_acl&&!x.definer_insert&&x.write_policies===0,t+': FORCE RLS, append-only, no client / PUBLIC / definer write');
    const n=t.split('.')[1];const [u]=await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) AND conname=${n+'_unadmitted'}`;
    ok(u?.d==='CHECK (false)',t+': '+n+'_unadmitted CHECK (false)');}
  const cons=async t=>(await admin`SELECT conname||' '||pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) ORDER BY 1`).map(r=>r.d);
  const cs=await cons('fin.close_snapshot');o.close_snapshot=cs;
  for(const c of ["close_snapshot_reconciliation_kind CHECK ((reconciliation_ref_kind = 'aud.evidence_receipt'::text))",
    'close_snapshot_version_unique UNIQUE (tenant_id, entity_id, period_id, version)',
    'close_snapshot_tenant_id_reconciliation_ref_fkey FOREIGN KEY (tenant_id, reconciliation_ref) REFERENCES aud.evidence_receipt(tenant_id, id) ON DELETE RESTRICT',
    'close_snapshot_tenant_id_period_id_fkey FOREIGN KEY (tenant_id, period_id) REFERENCES fin.fiscal_period(tenant_id, id) ON DELETE RESTRICT',
    'close_snapshot_tenant_id_entity_id_fkey FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT'])ok(cs.includes(c),'close_snapshot: '+c);
  const pr=await cons('fin.period_reopen');o.period_reopen=pr;
  for(const c of ['period_reopen_once UNIQUE (tenant_id, close_snapshot_id)',
    'period_reopen_tenant_id_review_id_fkey FOREIGN KEY (tenant_id, review_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT',
    'period_reopen_tenant_id_close_snapshot_id_fkey FOREIGN KEY (tenant_id, close_snapshot_id) REFERENCES fin.close_snapshot(tenant_id, id) ON DELETE RESTRICT',
    'period_reopen_tenant_id_period_id_fkey FOREIGN KEY (tenant_id, period_id) REFERENCES fin.fiscal_period(tenant_id, id) ON DELETE RESTRICT',
    'period_reopen_tenant_id_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT'])ok(pr.includes(c),'period_reopen: '+c);
  o.unindexed_fks=(await admin`SELECT c.conrelid::regclass::text||':'||c.conname AS fk FROM pg_constraint c
    WHERE c.conrelid IN (to_regclass('fin.close_snapshot'),to_regclass('fin.period_reopen')) AND c.contype='f' AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid
      AND (i.indkey::int2[])[0:array_length(c.conkey,1)-1]=c.conkey) ORDER BY 1`).map(r=>r.fk);
  ok(o.unindexed_fks.length===0,'every S2 FK is led by an index');
});

await test('P-02',async(o,ok)=>{
  o.writers=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prosrc ~* '(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+"?fin"?\\s*\\.\\s*"?(close_snapshot|period_reopen|fiscal_period)\\M' ORDER BY 1`).map(r=>r.f);
  // 067 (S1-W1, D-36): the synthetic fixture and the native DefineFiscalPeriod writer, both under the live synthetic marker
  ok(JSON.stringify(o.writers)===JSON.stringify(['api._publish_synthetic_fiscal_period','api.define_fiscal_period']),'nothing writes the S2 tables; fiscal_period keeps its two 067 producers');
  o.period_triggers=(await admin`SELECT tgname||':'||tgfoid::regproc AS t FROM pg_trigger WHERE tgrelid='fin.fiscal_period'::regclass AND NOT tgisinternal ORDER BY 1`).map(r=>r.t);
  ok(JSON.stringify(o.period_triggers)===JSON.stringify(['guard_b04_fiscal_period_producer:fin.guard_b04_fiscal_period_insert','preserve_b04_fiscal_period_history:iam.reject_identity_retarget']),'fiscal_period triggers unchanged by 068');
});

await test('P-03',async(o,ok)=>{
  for(const [fn,action,r] of [['close_period','ClosePeriod','close'],['reopen_period','ReopenPeriod','reopen']]){
    const req={period_id:uuid()};
    const x=await nw(()=>as('closer',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('closer')},${A.T}::uuid,${tx.json(req)},${key(fn)})`));
    o[action]=x.out;ok(x.out===R[r]&&empty(x.changed),action+': HELD, exact, nothing written');
    const y=await nw(()=>as('other',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('other')},${A.T}::uuid,${tx.json(req)},${key(fn)})`));
    ok(y.out===R[r]&&empty(y.changed),action+': HELD before authority');
    const z=await nw(()=>unbound(tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('closer')},${A.T}::uuid,${tx.json(req)},${key(fn)})`));
    ok(z.out===UNBOUND&&empty(z.changed),action+': unbound 42501');
    const bad=await nw(()=>as('closer',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('closer')},${A.T}::uuid,${tx.json('x')},${key(fn)})`));
    ok(bad.out===`23514:${fn}_request_invalid`&&empty(bad.changed),action+': malformed request 23514');
    const [g]=await admin`SELECT subject_kind,handler,handler_migration,state,first_owner_default FROM iam.grantable_action WHERE action_key=${action}`;
    o[action+'_k1']=g;ok(g&&g.subject_kind==='NONMONETARY'&&g.handler===fn&&g.handler_migration==='068'&&g.state==='HELD'&&!g.first_owner_default,action+': K-1 HELD at 068');
    const [k5]=await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key=${action}`;ok(k5.n===0,action+': no K-5 row');}
});

await test('P-04',async(o,ok)=>{
  for(const t of TABLES){
    const r=await refusal(()=>w`INSERT INTO ${w.unsafe(t)} (id) VALUES (${uuid()})`);o['app_'+t]=r;ok(r.startsWith('42501:'),t+': app role 42501');
    const tr=await refusal(()=>admin`TRUNCATE ${admin.unsafe(t)}`);o['truncate_'+t]=tr;
    ok(tr===`23514:${t.split('.')[1]} identity is immutable`||tr==='0A000:cannot truncate a table referenced in a foreign key constraint',t+': truncate refused');
    const u=await refusal(()=>admin`UPDATE ${admin.unsafe(t)} SET version=2`),d=await refusal(()=>admin`DELETE FROM ${admin.unsafe(t)}`);
    ok(u===`23514:${t.split('.')[1]} identity is immutable`&&d===u,t+': update / delete refused');}
  const x=await nw(()=>admin`INSERT INTO fin.close_snapshot (id,tenant_id,version,created_at,updated_at,entity_id,period_id,cutoff,trial_balance_hash,reconciliation_ref,state,reconciliation_ref_kind)
    VALUES (${uuid()},${A.T},1,now(),now(),${EA},${uuid()},now(),${'a'.repeat(64)},${uuid()},'CLOSED','aud.evidence_receipt')`);o.owner_insert=x.out;
  ok(x.out.startsWith('23514:')&&x.out.includes('close_snapshot_unadmitted')&&empty(x.changed),'owner insert refused by the physical hold');
});

// armed: fiscal periods (067 publisher), a real evidence receipt and a real review decision
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
const MK=pre??await provisionIsolation(admin,process.argv[4]);
const period=(T,E,s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
const PJAN=await period(A.T,EA,'2026-01-01','2026-01-31'),PFEB=await period(A.T,EA,'2026-02-01','2026-02-28'),PEA2=await period(A.T,EA2,'2026-01-01','2026-01-31'),PB=await period(B.T,EB,'2026-01-01','2026-01-31');
const EVA=await seedEvidence(A.T,A.R,new Date(Date.now()-3600_000),{key:'b04s2-recon',body:'{"reconciliation":"synthetic"}'});
const EVB=await seedEvidence(B.T,B.R,new Date(Date.now()-3600_000),{key:'b04s2-recon-b',body:'{"reconciliation":"synthetic-b"}'});
const [{id:REVIEW}]=await admin`SELECT id FROM pol.review_decision WHERE tenant_id=${A.T} ORDER BY id LIMIT 1`;

await test('P-05',async(o,ok)=>{
  o.acceptance=false;o.evidence_receipt=EVA.receipt;o.review_decision=REVIEW;
  const before=await census();const ROLL=new Error('rollback');
  const probe=async(tx,f)=>{await tx`SAVEPOINT p`;try{await f();await tx`SET CONSTRAINTS ALL IMMEDIATE`;await tx`SET CONSTRAINTS ALL DEFERRED`;await tx`RELEASE SAVEPOINT p`;return 'OK';}
    catch(e){await tx`ROLLBACK TO SAVEPOINT p`;await tx`SET CONSTRAINTS ALL DEFERRED`;return e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
  const snap=(tx,s={})=>{const id=s.id??uuid();return tx`INSERT INTO fin.close_snapshot (id,tenant_id,version,created_at,updated_at,entity_id,period_id,cutoff,trial_balance_hash,reconciliation_ref,state,reconciliation_ref_kind)
    VALUES (${id},${s.tenant??A.T},${s.version??1},now(),now(),${s.entity??EA},${s.period??PJAN},'2026-01-31T23:59:59Z',${s.hash??'b'.repeat(64)},${s.ref??EVA.receipt},'CLOSED',${s.kind??'aud.evidence_receipt'})`.then(()=>id);};
  const reopen=(tx,s)=>tx`INSERT INTO fin.period_reopen (id,tenant_id,occurrence_id,version,created_at,state,period_id,reason,review_id,close_snapshot_id)
    VALUES (${uuid()},${s.tenant??A.T},NULL,1,now(),'REOPENED',${s.period??PJAN},${s.reason??'synthetic correction window'},${s.review??REVIEW},${s.snapshot})`;
  const r={};
  try{await admin.begin(async tx=>{
    await tx`ALTER TABLE fin.close_snapshot DROP CONSTRAINT close_snapshot_unadmitted`;await tx`ALTER TABLE fin.period_reopen DROP CONSTRAINT period_reopen_unadmitted`;
    await tx`SET CONSTRAINTS ALL DEFERRED`;
    let S1;r.snapshot=await probe(tx,async()=>{S1=await snap(tx);});
    r.snapshot_other_entity_period=await probe(tx,()=>snap(tx,{period:PEA2}));
    r.snapshot_other_kind=await probe(tx,()=>snap(tx,{version:2,kind:'ops.evidence_artifact'}));
    r.snapshot_bad_hash=await probe(tx,()=>snap(tx,{version:3,hash:'B'.repeat(64)}));
    r.snapshot_duplicate_version=await probe(tx,()=>snap(tx));
    r.snapshot_next_version=await probe(tx,()=>snap(tx,{version:2}));
    r.snapshot_foreign_receipt=await probe(tx,()=>snap(tx,{version:4,ref:EVB.receipt}));
    r.snapshot_unknown_receipt=await probe(tx,()=>snap(tx,{version:5,ref:uuid()}));
    r.reopen=await probe(tx,()=>reopen(tx,{snapshot:S1}));
    r.reopen_twice=await probe(tx,()=>reopen(tx,{snapshot:S1}));
    let S2;await probe(tx,async()=>{S2=await snap(tx,{period:PFEB});});
    r.reopen_other_period=await probe(tx,()=>reopen(tx,{snapshot:S2,period:PJAN}));
    r.reopen_empty_reason=await probe(tx,()=>reopen(tx,{snapshot:S2,period:PFEB,reason:''}));
    r.reopen_padded_reason=await probe(tx,()=>reopen(tx,{snapshot:S2,period:PFEB,reason:' padded '}));
    r.reopen_unknown_review=await probe(tx,()=>reopen(tx,{snapshot:S2,period:PFEB,review:uuid()}));
    r.reopen_cross_tenant_snapshot=await probe(tx,()=>reopen(tx,{snapshot:S1,tenant:B.T,period:PB}));
    r.update_snapshot=await probe(tx,()=>tx`UPDATE fin.close_snapshot SET state='X' WHERE id=${S1}`);
    // close lock (067 storage): a CLOSED period refuses a journal, whatever S2 holds
    const closed=uuid();
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    await tx`INSERT INTO fin.fiscal_period (id,tenant_id,version,created_at,updated_at,entity_id,starts_on,ends_on,state,synthetic_marker_id) VALUES (${closed},${A.T},1,now(),now(),${EA},'2025-12-01','2025-12-31','CLOSED',${MK})`;
    await tx`RESET ROLE`;   // 113: no physical journal hold left to drop; the journal is written as the engine (definer + its flag), below
    const occ=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (${occ},${A.T},1,now(),now(),'fin.journal',${occ},${'0'.repeat(64)},${P.closer},now(),now(),'RECORDED')`;
    r.post_to_closed_period=await probe(tx,async()=>{await tx`SELECT set_config('c10.e1_native_journal','1',true)`;await tx`SET LOCAL ROLE c10_definer`;
      await tx`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,posted_at,posting_route,posting_basis_digest,synthetic_marker_id)
      VALUES (${uuid()},${A.T},1,now(),now(),${EA},${closed},${occ},'FIN_JOURNAL','s',${POLICY},'2025-12-10T00:00:00Z','SUBLEDGER',${'d'.repeat(64)},${MK})`;});
    throw ROLL;});}catch(e){if(e!==ROLL)throw e;}
  o.r=r;
  const want={snapshot:'OK',snapshot_other_entity_period:'23514:close_snapshot_period_not_in_entity',snapshot_other_kind:'23514:',snapshot_bad_hash:'23514:',
    snapshot_duplicate_version:'23505:',snapshot_next_version:'OK',snapshot_foreign_receipt:'23503:',snapshot_unknown_receipt:'23503:',reopen:'OK',reopen_twice:'23505:',
    reopen_other_period:'23514:period_reopen_snapshot_of_another_period',reopen_empty_reason:'23514:',reopen_padded_reason:'23514:',reopen_unknown_review:'23503:',
    reopen_cross_tenant_snapshot:'23503:',update_snapshot:'23514:close_snapshot identity is immutable',post_to_closed_period:'23514:journal_period_not_open'};
  for(const [k,v] of Object.entries(want))ok(typeof r[k]==='string'&&(v.endsWith(':')?r[k].startsWith(v):r[k]===v),`${k}: ${v} (got ${r[k]})`);
  ok(r.snapshot_other_kind?.includes('"close_snapshot_reconciliation_kind"'),'another kind refused by close_snapshot_reconciliation_kind');
  ok(r.snapshot_duplicate_version?.includes('"close_snapshot_version_unique"'),'duplicate version refused by close_snapshot_version_unique');
  ok(r.reopen_twice?.includes('"period_reopen_once"'),'second reopen refused by period_reopen_once');
  const after=await census();o.changed=delta(before,after);ok(empty(o.changed),'nothing survives the preview');
  const [c]=await admin`SELECT count(*)::int n FROM pg_constraint WHERE conname IN ('close_snapshot_unadmitted','period_reopen_unadmitted','journal_manual_route_held') AND contype='c'`;
  ok(c.n===3,'every hold is back after the rollback (the journal keeps its 113 MANUAL-route hold)');
});

notRun('P-06','ClosePeriod and ReopenPeriod are HELD: a committed close (trial-balance hash recomputed from posted lines and compared), close vs concurrent posting (one wins, no half state), the period state transition, reopen by an independent reviewer (self-review refused, C045) and the superseded-report marking need certified reconciliation evidence and a journal producer.',
  ['B04 admission: the Q-2 journal routes (MC04 combined ruling 2026-12-11)','an admitted certified-reconciliation receipt producer (B04 S9 or an MC04 ruling)','the ClosePeriod writer with its K-3 handover of the 067 fiscal_period history trigger']);

await finish('b04_s2_postgres');
