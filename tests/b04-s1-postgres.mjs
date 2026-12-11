// B04 pre-build slice S1 (migration 067; provisional 065 on b04/workspace, final number assigned by the Lead): FIN ledger core storage (receipt key b04_s1_postgres). Real PostgreSQL, SYNTHETIC data
// only, a throwaway database. NOT admitted: B04 is a pre-build on b04/workspace (b04/README.md). Sources: R02 table design fin.fiscal_period,
// fin.account_plan, fin.account, fin.fx_rate_version, fin.journal, fin.journal_line; commands C/46 PostJournal, C/47 ReverseJournal, C/231
// PublishChartOfAccounts, C/154 PublishFXRate; b04/reports/SLICE_PLAN.md S1; b04/DECISIONS.md D-03, D-06..D-10, D-25; MC04 combined ruling 2026-12-11 §3 Q-1..Q-3.
//   F-01  structure: schema fin, six tables, FORCE RLS, append-only history trigger, no client privilege, every foreign key led by an index;
//         the Master invariants as exact constraints (one positive side, FX > 0, base >= 0, period start <= end, no period overlap by exclusion,
//         distinct FX currencies, effect slot unique, one reversal per journal, no self-reversal); the four HELD tables carry their physical
//         `<table>_unadmitted CHECK (false)`; journal.review_id NULL-only (no Master target, D-10). Q-2 shape: posting_route SUBLEDGER | MANUAL,
//         posting_basis_request_id -> pol.action_request (MANUAL only, indexed), basis digest required. Q-3: journal_line.dimension_ref uuid,
//         NULL-only (journal_line_dimension_ref_closed), no FK (CLOSED_OPTIONAL_LINK, C037); fin.journal has no dimension_ref.
//   F-02  fiscal_period and account: bound to the live synthetic marker (NOT NULL + FK + both RLS predicates, the 061 precedent), producer guard.
//   F-03  no public writer: the only functions that write any fin table are the two private synthetic publishers; nothing writes the journal,
//         its lines, the account plan or FX rates; both publishers are definer-only; no K-1 / K-5 row for them; no SECURITY DEFINER outside api.
//   F-04  the four public commands are HELD 55000 before authority, with the exact re-entry; unbound 42501; K-1 rows HELD (067); no K-5 row.
//   F-05  unarmed database: both publishers refuse 55000 *_GENESIS_NOT_ADMITTED, nothing written.
//   F-06  armed: periods and accounts are published under the marker; overlap 23P01, inverted dates / bad code / bad currency 23514, duplicate
//         code 23505, unknown tenant / entity / another tenant's entity 23503, tenant or entity not ACTIVE 55000, REPEATABLE READ C1E03; each
//         refusal writes nothing; the caller's c10.aud_tenant is restored.
//   F-07  history and direct writes: owner insert into period / account 55000 (producer guard); UPDATE / DELETE / TRUNCATE refused on every fin
//         table; the app role cannot insert into any fin table (42501); a HELD table refuses even the owner (23514 *_unadmitted).
//   F-08  hold_lifted_preview (acceptance:false, the B02 effect-basis precedent): inside ONE transaction that is always rolled back, ONLY the
//         journal_unadmitted and journal_line_unadmitted CHECKs are dropped; the journal names the REAL PostJournal policy version (B02
//         restricted pipeline, published and adopted) and a real occurrence. G1 balanced journal at commit time (SET CONSTRAINTS ALL IMMEDIATE),
//         unbalanced / one line / no line refused, one positive side, FX <= 0, account of another entity, inactive account, period of another
//         entity, closed period, posted_at outside the period, duplicate effect slot (G5), lines appended in a later transaction, reversal link
//         rules, immutability, cross-tenant account (23503). Nothing survives the rollback (census).
//         Q-2/Q-3 shape in the preview: MANUAL without its request, SUBLEDGER naming a request, unknown route, no basis digest, a request of
//         another tenant or none (23503), a non-NULL dimension_ref: each refused by its named constraint; a MANUAL journal naming a real
//         same-tenant action request is accepted by storage (the approval and digest checks belong to the HELD writer).
//   F-09  NOT_RUN with re-entry: committed posting, G4 injected failure in a writer, replay / conflict, C024 negatives and pg_dump restore
//         equivalence of posted facts need a journal producer (Q-2 routes, at B04 admission).
//   F-10  Q-1(a) fixture terms (the 061 terms): marker death (provisioner role changes shape) -> both publishers refuse 55000 and the
//         definer sees no synthetic period or account, live again -> visible again; a copied / restored database (the marker attested for
//         another database oid, simulated in a rolled-back transaction) -> the same refusal and invisibility; a publish writes only its own
//         fin row (no receipt, audit, occurrence or effect row); the publishers have no K-1 / K-5 row and no client EXECUTE.
// Usage: node tests/b04-s1-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,one,refusal,UNBOUND,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const H=await harness('b04s1',['poster','other','nogrant']);
const {admin,w,P,S,key,as,unbound,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const TABLES=['fin.fiscal_period','fin.account_plan','fin.account','fin.fx_rate_version','fin.journal','fin.journal_line'];
const HELD_TABLES=['fin.account_plan','fin.fx_rate_version','fin.journal','fin.journal_line'];
const R={
  post:'55000:HELD: POSTING_NOT_ADMITTED: PostJournal is the manual route only (MC04 combined ruling 2026-12-11 Q-2(ii)): posting_basis_id must be an approved pol.action_request whose effect digest binds the server-recomputed canonical lines, checked by api._enforce_native_effect, over an admitted fiscal period and chart version with independent accountant review; none is admitted; re-entry B04 admission with C024, C025 and C037 dimension applicability',
  reverse:'55000:HELD: POSTING_NOT_ADMITTED: ReverseJournal reverses only an original posted journal, exactly once, with its original dimensions, amounts and rate provenance under current approval (MC04 combined ruling 2026-12-11 Q-2), and no journal producer is admitted; re-entry B04 admission with PostJournal',
  coa:'55000:HELD: ACCOUNT_DEFINITION_FAMILY_NOT_ADMITTED: PublishChartOfAccounts publishes one approved registered CHART_OF_ACCOUNTS definition, a separate B04 FIN successor and not an E-2 family (C/301 -> C/299 -> POL review -> C/278 -> C/231, MC04 combined ruling 2026-12-11 Q-1(b)), and it is not admitted; re-entry B04 admission S1 native producers',
  fx:'55000:HELD: FX_SOURCE_EVIDENCE_NOT_ADMITTED: PublishFXRate needs an exact qualified FX evidence pair, source and version and its producer C/299 RegisterEvidenceArtifact is HELD (058, D-14); no rate is fabricated (MC04 combined ruling 2026-12-11 Q-1); re-entry an admitted FX evidence pair',
  period_unarmed:'55000:HELD: FISCAL_PERIOD_GENESIS_NOT_ADMITTED: fin.fiscal_period genesis outside a live synthetic isolation context; its native producer is the versioned support action DefineFiscalPeriod (provisional identifier, MC04 combined ruling 2026-12-11 Q-1(b)), not admitted; re-entry B04 admission S1',
  account_unarmed:'55000:HELD: ACCOUNT_GENESIS_NOT_ADMITTED: fin.account genesis outside a live synthetic isolation context; its native producer is PublishChartOfAccounts from an approved CHART_OF_ACCOUNTS definition (MC04 combined ruling 2026-12-11 Q-1(b)), not admitted; re-entry B04 admission S1',
  period_guard:'55000:HELD: FISCAL_PERIOD_PRODUCER_ONLY: fin.fiscal_period is produced only by the private synthetic fixture api._publish_synthetic_fiscal_period (MC04 combined ruling 2026-12-11 Q-1(a)); re-entry the native DefineFiscalPeriod support action at B04 admission (Q-1(b))',
  account_guard:'55000:HELD: ACCOUNT_PRODUCER_ONLY: fin.account is produced only by the private synthetic fixture api._publish_synthetic_account (MC04 combined ruling 2026-12-11 Q-1(a)); re-entry the native PublishChartOfAccounts at B04 admission (Q-1(b))',
};
const CMDS=[['post_journal','PostJournal','post'],['reverse_journal','ReverseJournal','reverse'],['publish_chart_of_accounts','PublishChartOfAccounts','coa'],
  ['publish_fx_rate','PublishFXRate','fx']];

// worlds: A (posting tenant), B (another tenant); the PostJournal approval route is published and adopted at A's root BEFORE the key pin
// (and at B's root, so that B owns a real pol.action_request for the Q-2 cross-tenant case)
const worlds=await setup({a:[...ROUTE_MEMBERS,'poster','nogrant'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({postJournal:await H.routePolicy(o.a,'PostJournal'),postJournalB:await H.routePolicy(o.b,'PostJournal')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.postJournal.policyVersionId;
await A.grant('poster','PostJournal');await A.grant('poster','ReverseJournal');await A.grant('poster','PublishChartOfAccounts');await A.grant('poster','PublishFXRate');
const entity=async(T,{state='ACTIVE',currency='XTS'}={})=>{const E=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,${currency},${state},${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;return E;};
const EA=await entity(A.T),EA2=await entity(A.T),EB=await entity(B.T),EX=await entity(A.T,{state:'SUSPENDED'});
const period=(T,E,s,e,tx=admin)=>tx`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
const account=(T,E,code,kind='ASSET',cur=null,tx=admin)=>tx`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},${cur}::text) AS id`.then(r=>r[0].id);

// ======================================================================== structure
await test('F-01',async(o,ok)=>{
  o.schema=(await admin`SELECT to_regnamespace('fin') IS NOT NULL AS s, has_schema_privilege('c10_app_writer','fin','USAGE') AS app`)[0];
  ok(o.schema.s&&!o.schema.app,'schema fin exists; the app role has no USAGE');
  o.tables={};
  for(const t of TABLES){const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56 AND g.tgfoid='iam.reject_identity_retarget'::regproc) AS append_only,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') AS client,
      EXISTS(SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee=0) AS public_acl
    FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o.tables[t]=x;ok(x&&x.rls&&x.append_only&&!x.client&&!x.public_acl,`${t}: FORCE RLS, append-only, no client or PUBLIC privilege`);}
  const cons=async t=>(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) ORDER BY 1`).map(r=>r.d);
  for(const t of HELD_TABLES){const n=t.split('.')[1];const [x]=await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) AND conname=${n+'_unadmitted'}`;
    ok(x?.d==='CHECK (false)',`${t}: ${n}_unadmitted CHECK (false)`);}
  const jl=await cons('fin.journal_line');o.journal_line=jl;
  ok(jl.includes('CHECK (((debit_base > (0)::numeric) <> (credit_base > (0)::numeric)))'),'line: exactly one positive side');
  ok(jl.includes('CHECK ((fx_rate > (0)::numeric))'),'line: FX > 0');
  ok(jl.includes('CHECK ((debit_base >= (0)::numeric))')&&jl.includes('CHECK ((credit_base >= (0)::numeric))'),'line: base amounts >= 0');
  ok(jl.includes('CHECK ((transaction_amount > (0)::numeric))'),'line: transaction amount > 0 (D-09)');
  ok(jl.includes('UNIQUE (tenant_id, journal_id, line_no)'),'line: line number unique per journal');
  ok(jl.includes('FOREIGN KEY (tenant_id, account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT')
     &&jl.includes('FOREIGN KEY (tenant_id, journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT'),'line: tenant-composite FKs');
  const j=await cons('fin.journal');o.journal=j;
  ok(j.includes('UNIQUE (tenant_id, entity_id, occurrence_id, effect_kind, effect_slot)'),'journal: one journal per entity/occurrence/effect slot (G5)');
  ok(j.includes('UNIQUE (tenant_id, original_journal_id)'),'journal: one reversal per journal');
  ok(j.includes('CHECK ((original_journal_id <> id))'),'journal: no self-reversal');
  ok(j.includes('CHECK ((review_id IS NULL))'),'journal: review_id NULL-only (D-10)');
  for(const fk of ['FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT',
    'FOREIGN KEY (tenant_id, period_id) REFERENCES fin.fiscal_period(tenant_id, id) ON DELETE RESTRICT',
    'FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT',
    'FOREIGN KEY (tenant_id, policy_version_id) REFERENCES pol.policy_version(tenant_id, id) ON DELETE RESTRICT',
    'FOREIGN KEY (tenant_id, original_journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT'])ok(j.includes(fk),'journal FK: '+fk);
  const p=await cons('fin.fiscal_period');o.fiscal_period=p;
  ok(p.includes('CHECK ((starts_on <= ends_on))'),'period: starts_on <= ends_on');
  ok(p.includes("CHECK ((state = ANY (ARRAY['OPEN'::text, 'CLOSED'::text])))"),'period: OPEN or CLOSED');
  ok(p.includes('UNIQUE (tenant_id, entity_id, starts_on)'),'period: unique start per entity');
  ok(p.some(d=>d.startsWith('EXCLUDE USING gist (iam.tenant_identity_range(tenant_id, tenant_id, \'[]\'::text) WITH &&, iam.tenant_identity_range(entity_id, entity_id, \'[]\'::text) WITH &&, daterange(starts_on, ends_on, \'[]\'::text) WITH &&)')),'period: no overlap per entity (exclusion, inclusive ends_on)');
  const fx=await cons('fin.fx_rate_version');o.fx=fx;
  ok(fx.includes('CHECK ((rate > (0)::numeric))')&&fx.includes('CHECK ((base_currency <> quote_currency))'),'FX: positive rate, distinct currencies');
  ok(fx.includes('FOREIGN KEY (tenant_id, source_evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT'),'FX: source evidence FK');
  const ap=await cons('fin.account_plan');o.account_plan=ap;
  ok(ap.includes('FOREIGN KEY (tenant_id, account_definition_ref) REFERENCES pol.registered_definition(tenant_id, id) ON DELETE RESTRICT')
     &&ap.includes('FOREIGN KEY (tenant_id, review_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT'),'account plan: definition and review FKs');
  const ac=await cons('fin.account');o.account=ac;
  ok(ac.includes('UNIQUE (tenant_id, entity_id, account_code)'),'account: code unique per entity');
  o.dimension=(await admin`SELECT attrelid::regclass::text t, format_type(atttypid,atttypmod) ty, attnotnull nn FROM pg_attribute
    WHERE attrelid IN (to_regclass('fin.journal'),to_regclass('fin.journal_line')) AND attname='dimension_ref' AND NOT attisdropped`);
  ok(o.dimension.length===1&&o.dimension[0].t==='fin.journal_line'&&o.dimension[0].ty==='uuid'&&!o.dimension[0].nn,'Q-3: journal_line.dimension_ref uuid, nullable; none on fin.journal');
  const [dc]=await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='fin.journal_line'::regclass AND conname='journal_line_dimension_ref_closed'`;
  ok(dc?.d==='CHECK ((dimension_ref IS NULL))','Q-3: journal_line_dimension_ref_closed CHECK (dimension_ref IS NULL)');
  o.dimension_fk=(await admin`SELECT count(*)::int n FROM pg_constraint WHERE conrelid='fin.journal_line'::regclass AND contype='f'
    AND (SELECT attnum FROM pg_attribute WHERE attrelid='fin.journal_line'::regclass AND attname='dimension_ref')=ANY(conkey)`)[0].n;
  ok(o.dimension_fk===0,'Q-3: no FK on dimension_ref (CLOSED_OPTIONAL_LINK)');
  const named=async(t,n)=>(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) AND conname=${n}`)[0]?.d;
  o.q2={route:await named('fin.journal','journal_posting_route_known'),manual:await named('fin.journal','journal_manual_names_request'),digest:await named('fin.journal','journal_basis_digest_present')};
  ok(o.q2.route==="CHECK ((posting_route = ANY (ARRAY['SUBLEDGER'::text, 'MANUAL'::text])))",'Q-2: posting route SUBLEDGER | MANUAL');
  ok(o.q2.manual==="CHECK (((posting_route = 'MANUAL'::text) = (posting_basis_request_id IS NOT NULL)))",'Q-2: a MANUAL journal and only it names its request');
  ok(o.q2.digest==='CHECK ((posting_basis_digest IS NOT NULL))','Q-2: the canonical basis digest is required on both routes');
  ok(j.includes('FOREIGN KEY (tenant_id, posting_basis_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT'),'Q-2: typed same-tenant FK to the approved action request');
  const [rn]=await admin`SELECT attnotnull nn FROM pg_attribute WHERE attrelid='fin.journal'::regclass AND attname='posting_route'`;ok(rn?.nn===true,'Q-2: posting_route NOT NULL');
  // every foreign key led by an index on exactly its columns (leading)
  o.unindexed_fks=(await admin`SELECT c.conrelid::regclass::text||':'||c.conname AS fk FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
    WHERE n.nspname='fin' AND c.contype='f' AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid
      AND (i.indkey::int2[])[0:array_length(c.conkey,1)-1]=c.conkey) ORDER BY 1`).map(r=>r.fk);
  ok(o.unindexed_fks.length===0,'every fin FK is led by an index');
  o.fk_validated=(await admin`SELECT bool_and(convalidated) v, count(*)::int n FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='fin' AND c.contype='f'`)[0];
  ok(o.fk_validated.v===true,'every fin FK validated');
});

await test('F-02',async(o,ok)=>{
  const bind='((tenant_id = aud.rls_tenant()) AND (synthetic_marker_id = sas.live_synthetic_marker()))';
  for(const [t,g] of [['fiscal_period','guard_b04_fiscal_period_producer:7:fin.guard_b04_fiscal_period_insert'],['account','guard_b04_account_producer:7:fin.guard_b04_account_insert']]){
    o[t+'_policies']=(await admin`SELECT policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'') AS p FROM pg_policies WHERE schemaname='fin' AND tablename=${t} ORDER BY 1`).map(r=>r.p);
    ok(JSON.stringify(o[t+'_policies'])===JSON.stringify(['c10_definer_insert:INSERT:{c10_definer}::'+bind,'c10_definer_select:SELECT:{c10_definer}:'+bind+':']),t+': exact policies bound to the live marker');
    const cons=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${'fin.'+t})`).map(r=>r.d);
    ok(cons.includes('FOREIGN KEY (synthetic_marker_id) REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT'),t+': marker FK');
    const [n]=await admin`SELECT attnotnull FROM pg_attribute WHERE attrelid=to_regclass(${'fin.'+t}) AND attname='synthetic_marker_id'`;ok(n?.attnotnull===true,t+': marker NOT NULL');
    o[t+'_triggers']=(await admin`SELECT tgname||':'||tgtype||':'||tgfoid::regproc AS t FROM pg_trigger WHERE tgrelid=to_regclass(${'fin.'+t}) AND NOT tgisinternal AND tgname LIKE 'guard_%' ORDER BY 1`).map(r=>r.t);
    ok(JSON.stringify(o[t+'_triggers'])===JSON.stringify([g]),t+': BEFORE INSERT ROW producer guard');}
  // HELD tables: no policy and no INSERT grant at all (the physical CHECK is the hold; a producer adds both with its own K-3 handover)
  for(const t of HELD_TABLES){const [x]=await admin`SELECT (SELECT count(*)::int FROM pg_policies WHERE schemaname='fin' AND tablename=${t.split('.')[1]} AND cmd<>'SELECT') AS write_policies,
      has_table_privilege('c10_definer',${t},'INSERT') AS definer_insert`;o[t]=x;ok(x.write_policies===0&&!x.definer_insert,t+': no write policy, no definer INSERT');}
});

await test('F-03',async(o,ok)=>{
  o.writers=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND (p.prosrc ~* '(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+"?fin"?\\s*\\.'
      OR EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.refclassid='pg_class'::regclass
        AND d.refobjid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace m ON m.oid=c.relnamespace WHERE m.nspname='fin'))) ORDER BY 1`).map(r=>r.f);
  ok(JSON.stringify(o.writers)===JSON.stringify(['api._publish_synthetic_account','api._publish_synthetic_fiscal_period']),'only the two private publishers write fin');
  o.acl=(await admin`SELECT p.proname, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub, p.prosecdef def, pg_get_userbyid(p.proowner) owner,
      p.proconfig::text cfg FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_publish_synthetic_account','_publish_synthetic_fiscal_period') ORDER BY 1`);
  ok(o.acl.length===2&&o.acl.every(x=>!x.app&&!x.reader&&!x.pub&&x.def&&x.owner==='c10_definer'&&x.cfg==='{"search_path=pg_catalog, pg_temp"}'),'publishers: definer-owned SECURITY DEFINER, pinned search_path, no app / reader / PUBLIC EXECUTE');
  o.registry=(await admin`SELECT action_key FROM iam.grantable_action WHERE handler IN ('_publish_synthetic_account','_publish_synthetic_fiscal_period','publish_synthetic_account','publish_synthetic_fiscal_period')`).length;
  ok(o.registry===0,'no K-1 row for the private publishers');
  o.definer_outside_api=(await admin`SELECT count(*)::int n FROM pg_proc p WHERE p.pronamespace='fin'::regnamespace AND p.prosecdef`)[0].n;
  ok(o.definer_outside_api===0,'no SECURITY DEFINER function in fin (B01 restricted-runtime invariant)');
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE handler_migration='067'`)[0].n;ok(o.k5===0,'no K-5 row from 067');
});

// ======================================================================== HELD public commands
await test('F-04',async(o,ok)=>{
  for(const [fn,action,r] of CMDS){
    const req={entity_id:EA,period_id:uuid(),lines:[]};
    const x=await nw(()=>as('poster',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('poster')},${A.T}::uuid,${tx.json(req)},${key(fn)})`));
    o[action]=x.out;ok(x.out===R[r],action+': HELD, exact re-entry');ok(empty(x.changed),action+': nothing written');
    const y=await nw(()=>as('nogrant',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('nogrant')},${A.T}::uuid,${tx.json(req)},${key(fn)})`));
    ok(y.out===R[r]&&empty(y.changed),action+': HELD before authority (no grant gets the same refusal)');
    const z=await nw(()=>unbound(tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('poster')},${A.T}::uuid,${tx.json(req)},${key(fn)})`));
    o[action+'_unbound']=z.out;ok(z.out===UNBOUND&&empty(z.changed),action+': unbound subject 42501 first');
    const [g]=await admin`SELECT subject_kind,handler,handler_migration,state,first_owner_default FROM iam.grantable_action WHERE action_key=${action}`;
    o[action+'_k1']=g;ok(g&&g.handler===fn&&g.handler_migration==='067'&&g.state==='HELD'&&g.first_owner_default===false,action+': K-1 row HELD at 067');
    ok(g?.subject_kind===(['PostJournal','ReverseJournal'].includes(action)?'MONETARY':'NONMONETARY'),action+': subject kind');
    const [k5]=await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key=${action}`;ok(k5.n===0,action+': no K-5 row');
    const [acl]=await admin`SELECT has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, pg_get_userbyid(p.proowner) owner, p.prosecdef def
      FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname=${fn}`;ok(acl?.app&&acl.owner==='c10_definer'&&acl.def,action+': app-executable definer stub');
  }
  const bad=await nw(()=>as('poster',tx=>tx`SELECT * FROM api.post_journal(${S('poster')},${A.T}::uuid,${tx.json([1])},'bad key!')`));
  o.malformed=bad.out;ok(bad.out==='23514:post_journal_request_invalid'&&empty(bad.changed),'malformed request 23514 before the hold');
});

// ======================================================================== synthetic publishers
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
await test('F-05',async(o,ok)=>{
  o.armed_before=Boolean(pre);ok(!pre,'the database is not armed yet');
  const a=await nw(()=>period(A.T,EA,'2026-01-01','2026-01-31'));o.period=a.out;ok(a.out===R.period_unarmed&&empty(a.changed),'period: HELD unarmed, nothing written');
  const b=await nw(()=>account(A.T,EA,'1000'));o.account=b.out;ok(b.out===R.account_unarmed&&empty(b.changed),'account: HELD unarmed, nothing written');
});
const MK=pre??await provisionIsolation(admin,process.argv[4]);
let PJAN,PFEB,PEA2,PBX,ACASH,AREV,AEA2,ABX;
await test('F-06',async(o,ok)=>{
  PJAN=await period(A.T,EA,'2026-01-01','2026-01-31');PFEB=await period(A.T,EA,'2026-02-01','2026-02-28');PEA2=await period(A.T,EA2,'2026-01-01','2026-01-31');
  PBX=await period(B.T,EB,'2026-01-01','2026-01-31');
  ACASH=await account(A.T,EA,'1000','ASSET','XTS');AREV=await account(A.T,EA,'4000','INCOME');AEA2=await account(A.T,EA2,'1000');ABX=await account(B.T,EB,'1000');
  const [x]=await admin`SELECT state,synthetic_marker_id=${MK} AS marked,version FROM fin.fiscal_period WHERE id=${PJAN}`;o.period=x;ok(x?.state==='OPEN'&&x.marked&&x.version==='1','period OPEN under the live marker');
  const [y]=await admin`SELECT state,synthetic_marker_id=${MK} AS marked,currency FROM fin.account WHERE id=${ACASH}`;o.account=y;ok(y?.state==='ACTIVE'&&y.marked&&y.currency==='XTS','account ACTIVE under the live marker');
  const cases={
    overlap:[()=>period(A.T,EA,'2026-01-15','2026-02-15'),'23P01:fiscal_period_overlap'],
    touching_end:[()=>period(A.T,EA,'2026-01-31','2026-01-31'),'23P01:fiscal_period_overlap'],
    inverted:[()=>period(A.T,EA,'2026-03-31','2026-03-01'),'23514:fiscal_period_request_invalid'],
    period_tenant_unknown:[()=>period(uuid(),EA,'2026-03-01','2026-03-31'),'23503:fiscal_period_tenant_unknown'],
    period_entity_unknown:[()=>period(A.T,uuid(),'2026-03-01','2026-03-31'),'23503:fiscal_period_entity_unknown'],
    period_foreign_entity:[()=>period(A.T,EB,'2026-03-01','2026-03-31'),'23503:fiscal_period_entity_unknown'],
    period_entity_inactive:[()=>period(A.T,EX,'2026-03-01','2026-03-31'),'55000:HELD: legal entity not ACTIVE'],
    duplicate_code:[()=>account(A.T,EA,'1000'),'23505:account_code_exists'],
    bad_code:[()=>account(A.T,EA,'bad code!'),'23514:account_request_invalid'],
    bad_kind:[()=>account(A.T,EA,'1001',''),'23514:account_request_invalid'],
    bad_currency:[()=>account(A.T,EA,'1002','ASSET','xts'),'23514:account_request_invalid'],
    account_tenant_unknown:[()=>account(uuid(),EA,'1003'),'23503:account_tenant_unknown'],
    account_foreign_entity:[()=>account(A.T,EB,'1004'),'23503:account_entity_unknown'],
    account_entity_inactive:[()=>account(A.T,EX,'1005'),'55000:HELD: legal entity not ACTIVE'],
  };
  for(const [k,[f,want]] of Object.entries(cases)){const r=await nw(f);o[k]=r.out;ok(r.out===want,k+': '+want);ok(empty(r.changed),k+': nothing written');}
  // the same code in another entity of the same tenant and in another tenant is allowed (code unique per entity)
  ok(Boolean(AEA2)&&Boolean(ABX),'same account code in another entity and another tenant');
  const rr=await nw(()=>admin.begin('isolation level repeatable read',tx=>period(A.T,EA,'2026-04-01','2026-04-30',tx)));o.repeatable_read=rr.out;
  ok(rr.out.startsWith('C1E03:')&&empty(rr.changed),'REPEATABLE READ refused before any write');
  // a tenant that is not ACTIVE (RESERVED, the state lib-settings-flow world() creates before activation; B02 allows no direct suspension)
  const RT=uuid();await admin`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
    VALUES (${RT},1,now(),now(),'Synthetic reserved',${H.PLAN},'RESERVED',${'setup-b04s1-r-'+RT.slice(0,6)},${P.maker},${'3'.repeat(64)})`;
  for(const [k,f] of [['period_tenant_reserved',()=>period(RT,EA,'2026-03-01','2026-03-31')],['account_tenant_reserved',()=>account(RT,EA,'1006')]]){
    const r=await nw(f);o[k]=r.out;ok(r.out==='55000:HELD: tenant not ACTIVE'&&empty(r.changed),k+': HELD, nothing written');}
  const ctx=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-context',true)`;await period(A.T,EA,'2026-05-01','2026-05-31',tx);
    return (await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c;});
  o.context=ctx;ok(ctx==='caller-context','caller context restored after a publish');
  o.isolation=(await admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    return (await tx`SELECT count(*)::int n FROM fin.account WHERE tenant_id=${A.T}`)[0].n;}));
  ok(o.isolation===0,'the definer under tenant B context sees none of tenant A accounts');
});

// ======================================================================== history and direct writes
await test('F-07',async(o,ok)=>{
  const ins=await nw(()=>admin`INSERT INTO fin.fiscal_period (id,tenant_id,version,created_at,updated_at,entity_id,starts_on,ends_on,state,synthetic_marker_id)
    VALUES (${uuid()},${A.T},1,now(),now(),${EA},'2027-01-01','2027-01-31','OPEN',${MK})`);o.period_owner_insert=ins.out;
  ok(ins.out===R.period_guard&&empty(ins.changed),'period: owner insert refused by the producer guard');
  const ia=await nw(()=>admin`INSERT INTO fin.account (id,tenant_id,version,created_at,updated_at,entity_id,account_code,account_kind,currency,state,synthetic_marker_id)
    VALUES (${uuid()},${A.T},1,now(),now(),${EA},'9999','ASSET',NULL,'ACTIVE',${MK})`);o.account_owner_insert=ia.out;
  ok(ia.out===R.account_guard&&empty(ia.changed),'account: owner insert refused by the producer guard');
  for(const [t,id] of [['fin.fiscal_period',PJAN],['fin.account',ACASH]]){
    const u=await refusal(()=>admin`UPDATE ${admin.unsafe(t)} SET version=2 WHERE id=${id}`),d=await refusal(()=>admin`DELETE FROM ${admin.unsafe(t)} WHERE id=${id}`);
    const n=t.split('.')[1];o[t]={u,d};ok(u===`23514:${n} identity is immutable`&&d===`23514:${n} identity is immutable`,t+': update / delete refused');}
  for(const t of TABLES){const r=await refusal(()=>admin`TRUNCATE ${admin.unsafe(t)}`);o['truncate_'+t]=r;
    ok(r===`23514:${t.split('.')[1]} identity is immutable`||r==='0A000:cannot truncate a table referenced in a foreign key constraint',t+': truncate refused');}
  // HELD tables refuse even the owner (the physical hold)
  const jx=await nw(()=>admin`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,posted_at,posting_route,posting_basis_digest)
    VALUES (${uuid()},${A.T},1,now(),now(),${EA},${PJAN},${uuid()},'FIN_JOURNAL','s1',${POLICY},'2026-01-10T10:00:00Z','SUBLEDGER',${'a'.repeat(64)})`);o.journal_owner=jx.out;
  ok(jx.out.startsWith('23514:')&&jx.out.includes('journal_unadmitted')&&empty(jx.changed),'journal: owner insert refused by journal_unadmitted');
  const fx=await nw(()=>admin`INSERT INTO fin.fx_rate_version (id,tenant_id,occurrence_id,version,created_at,state,base_currency,quote_currency,rate,rate_kind,effective_at,source_evidence_id)
    VALUES (${uuid()},${A.T},NULL,1,now(),'PUBLISHED','XTS','XTT',1.5,'SPOT',now(),${uuid()})`);o.fx_owner=fx.out;
  ok(fx.out.startsWith('23514:')&&fx.out.includes('fx_rate_version_unadmitted')&&empty(fx.changed),'fx: owner insert refused by fx_rate_version_unadmitted');
  // the app role cannot write any fin table directly (no schema USAGE, no privilege)
  for(const t of TABLES){const r=await refusal(()=>w`INSERT INTO ${w.unsafe(t)} (id) VALUES (${uuid()})`);o['app_'+t]=r;ok(r.startsWith('42501:'),t+': app role direct insert 42501');}
});

// ======================================================================== hold_lifted_preview (acceptance:false; rolled back)
await test('F-08',async(o,ok)=>{
  o.acceptance=false;o.policy_version=POLICY;
  const before=await census();
  const ROLL=new Error('rollback');
  const preview=async(f)=>{try{await admin.begin(async tx=>{
      await tx`ALTER TABLE fin.journal DROP CONSTRAINT journal_unadmitted`;await tx`ALTER TABLE fin.journal_line DROP CONSTRAINT journal_line_unadmitted`;
      await f(tx);throw ROLL;});}catch(e){if(e!==ROLL)throw e;}};
  // a probe: its own savepoint, so one refusal does not end the preview transaction; IMMEDIATE fires the deferred balance check
  const probe=async(tx,f)=>{await tx`SAVEPOINT p`;try{await f();await tx`SET CONSTRAINTS ALL IMMEDIATE`;await tx`SET CONSTRAINTS ALL DEFERRED`;await tx`RELEASE SAVEPOINT p`;return 'OK';}
    catch(e){await tx`ROLLBACK TO SAVEPOINT p`;await tx`SET CONSTRAINTS ALL DEFERRED`;return e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
  const occ=async tx=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
    VALUES (${id},${A.T},1,now(),now(),'fin.journal',${id},${'0'.repeat(64)},${P.poster},now(),now(),'RECORDED')`;return id;};
  const journal=(tx,o2={})=>{const id=o2.id??uuid();return tx`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,original_journal_id,posted_at,posting_basis_digest,review_id,posting_route,posting_basis_request_id)
    VALUES (${id},${o2.tenant??A.T},1,now(),now(),${o2.entity??EA},${o2.period??PJAN},${o2.occ},'FIN_JOURNAL',${o2.slot??'s1'},${POLICY},${o2.original??null},${o2.at??'2026-01-10T10:00:00Z'},
      ${o2.digest===undefined?'b'.repeat(64):o2.digest},NULL,${o2.route??'SUBLEDGER'},${o2.request??null})`.then(()=>id);};
  const line=(tx,j,n,acc,dr,cr,o2={})=>tx`INSERT INTO fin.journal_line (id,tenant_id,version,created_at,updated_at,journal_id,line_no,account_id,debit_base,credit_base,transaction_amount,currency,fx_rate,dimension_ref)
    VALUES (${uuid()},${o2.tenant??A.T},1,now(),now(),${j},${n},${acc},${dr},${cr},${o2.amt??(Number(dr)||Number(cr)||1)},'XTS',${o2.fx??1},${o2.dim??null})`;
  const [reqA]=await admin`SELECT id FROM pol.action_request WHERE tenant_id=${A.T} ORDER BY created_at LIMIT 1`;
  const [reqB]=await admin`SELECT id FROM pol.action_request WHERE tenant_id=${B.T} ORDER BY created_at LIMIT 1`;
  o.request_fixtures={a:Boolean(reqA),b:Boolean(reqB)};ok(Boolean(reqA)&&Boolean(reqB),'a real action request exists in tenant A and in tenant B (the route publication)');
  await preview(async tx=>{
    await tx`SET CONSTRAINTS ALL DEFERRED`;
    const r={};
    r.balanced=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ACASH,'100.5','0');await line(tx,j,2,AREV,'0','100.5');});
    r.unbalanced=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ACASH,'100','0');await line(tx,j,2,AREV,'0','99.99999999');});
    r.one_line=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ACASH,'0.00000001','0');});
    r.no_line=await probe(tx,async()=>{await journal(tx,{occ:await occ(tx)});});
    r.both_sides=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ACASH,'5','5');});
    r.zero_sides=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ACASH,'0','0');});
    r.fx_zero=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ACASH,'5','0',{fx:0});});
    r.fx_negative=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ACASH,'5','0',{fx:-1});});
    r.amount_negative=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ACASH,'5','0',{amt:-5});});
    r.other_entity_account=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,AEA2,'5','0');});
    r.cross_tenant_account=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ABX,'5','0');});
    r.other_entity_period=await probe(tx,async()=>{await journal(tx,{occ:await occ(tx),period:PEA2});});
    r.outside_period=await probe(tx,async()=>{await journal(tx,{occ:await occ(tx),at:'2026-02-01T00:00:00Z'});});
    r.period_last_instant=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx),at:'2026-01-31T23:59:59.999999Z'});await line(tx,j,1,ACASH,'1','0');await line(tx,j,2,AREV,'0','1');});
    // a CLOSED period and an inactive account: written by the definer under the live marker (their insert policies), only inside this preview
    const closed=uuid(),inactive=uuid();
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    await tx`INSERT INTO fin.fiscal_period (id,tenant_id,version,created_at,updated_at,entity_id,starts_on,ends_on,state,synthetic_marker_id) VALUES (${closed},${A.T},1,now(),now(),${EA},'2025-12-01','2025-12-31','CLOSED',${MK})`;
    await tx`INSERT INTO fin.account (id,tenant_id,version,created_at,updated_at,entity_id,account_code,account_kind,currency,state,synthetic_marker_id) VALUES (${inactive},${A.T},1,now(),now(),${EA},'1999','ASSET',NULL,'INACTIVE',${MK})`;
    await tx`RESET ROLE`;
    r.closed_period=await probe(tx,async()=>{await journal(tx,{occ:await occ(tx),period:closed,at:'2025-12-10T00:00:00Z'});});
    r.inactive_account=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,inactive,'5','0');});
    // G5: one journal per (tenant, entity, occurrence, effect kind, effect slot)
    const o1=await occ(tx);
    r.slot_first=await probe(tx,async()=>{const j=await journal(tx,{occ:o1,slot:'g5'});await line(tx,j,1,ACASH,'7','0');await line(tx,j,2,AREV,'0','7');});
    r.slot_duplicate=await probe(tx,async()=>{const j=await journal(tx,{occ:o1,slot:'g5'});await line(tx,j,1,ACASH,'7','0');await line(tx,j,2,AREV,'0','7');});
    // an earlier journal (committed in this preview's outer transaction before a later "transaction" is not possible here: lines appended
    // after the posting transaction are modelled by a journal whose posting registration is absent)
    const posted=uuid();
    r.posted=await probe(tx,async()=>{await journal(tx,{id:posted,occ:await occ(tx),slot:'posted'});await line(tx,posted,1,ACASH,'3','0');await line(tx,posted,2,AREV,'0','3');});
    await tx`SELECT set_config('c10.b04_journal_xact','',true)`;
    r.append_after_posting=await probe(tx,async()=>{await line(tx,posted,3,ACASH,'1','0');await line(tx,posted,4,AREV,'0','1');});
    // reversal by link only
    r.reversal=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx),slot:'rev1',original:posted});await line(tx,j,1,AREV,'3','0');await line(tx,j,2,ACASH,'0','3');});
    r.second_reversal=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx),slot:'rev2',original:posted});await line(tx,j,1,AREV,'3','0');await line(tx,j,2,ACASH,'0','3');});
    r.self_reversal=await probe(tx,async()=>{const id=uuid();await journal(tx,{id,occ:await occ(tx),slot:'self',original:id});});
    r.reversal_other_entity=await probe(tx,async()=>{await journal(tx,{occ:await occ(tx),slot:'rev3',entity:EA2,period:PEA2,original:posted});});
    r.update=await probe(tx,async()=>{await tx`UPDATE fin.journal SET effect_slot='x' WHERE id=${posted}`;});
    r.delete_line=await probe(tx,async()=>{await tx`DELETE FROM fin.journal_line WHERE journal_id=${posted}`;});
    r.review_id=await probe(tx,async()=>{await tx`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,posted_at,review_id,posting_route,posting_basis_digest)
      VALUES (${uuid()},${A.T},1,now(),now(),${EA},${PJAN},${await occ(tx)},'FIN_JOURNAL','rv',${POLICY},'2026-01-10T00:00:00Z',${uuid()},'SUBLEDGER',${'c'.repeat(64)})`;});
    // Q-2 / Q-3 shape (MC04 combined ruling 2026-12-11)
    const bal=async(o3)=>{const j=await journal(tx,{occ:await occ(tx),...o3});await line(tx,j,1,ACASH,'2','0');await line(tx,j,2,AREV,'0','2');};
    r.manual_with_request=await probe(tx,()=>bal({slot:'m1',route:'MANUAL',request:reqA?.id??uuid()}));
    r.manual_without_request=await probe(tx,()=>bal({slot:'m2',route:'MANUAL'}));
    r.subledger_with_request=await probe(tx,()=>bal({slot:'m3',request:reqA?.id??uuid()}));
    r.unknown_route=await probe(tx,()=>bal({slot:'m4',route:'GENERIC'}));
    r.no_digest=await probe(tx,()=>bal({slot:'m5',digest:null}));
    r.manual_foreign_request=await probe(tx,()=>bal({slot:'m6',route:'MANUAL',request:reqB?.id??uuid()}));
    r.manual_unknown_request=await probe(tx,()=>bal({slot:'m7',route:'MANUAL',request:uuid()}));
    r.dimension_ref=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx),slot:'m8'});await line(tx,j,1,ACASH,'2','0',{dim:uuid()});await line(tx,j,2,AREV,'0','2');});
    o.r=r;
  });
  const r=o.r;
  const want={
    balanced:'OK',
    unbalanced:'23514:journal_unbalanced',one_line:'23514:journal_needs_two_lines',no_line:'23514:journal_needs_two_lines',
    other_entity_account:'23514:journal_line_account_not_in_journal_entity',inactive_account:'23514:journal_line_account_not_active',
    cross_tenant_account:'23503:',other_entity_period:'23514:journal_period_not_in_entity',outside_period:'23514:journal_posted_at_outside_period',
    period_last_instant:'OK',closed_period:'23514:journal_period_not_open',slot_first:'OK',slot_duplicate:'23505:',posted:'OK',
    append_after_posting:'23514:journal_line_outside_posting_transaction',reversal:'OK',second_reversal:'23505:',self_reversal:'23514:',
    reversal_other_entity:'23514:journal_reversal_entity_mismatch',update:'23514:journal identity is immutable',delete_line:'23514:journal_line identity is immutable',
    review_id:'23514:',manual_with_request:'OK',manual_without_request:'23514:',subledger_with_request:'23514:',unknown_route:'23514:',no_digest:'23514:',
    manual_foreign_request:'23503:',manual_unknown_request:'23503:',dimension_ref:'23514:',both_sides:'23514:',zero_sides:'23514:',fx_zero:'23514:',fx_negative:'23514:',amount_negative:'23514:'};
  for(const [k,v] of Object.entries(want))ok(typeof r[k]==='string'&&(v.endsWith(':')?r[k].startsWith(v):r[k]===v),`${k}: ${v} (got ${r[k]})`);
  ok(r.slot_duplicate?.includes('"journal_effect_slot_unique"'),'G5 duplicate refused by journal_effect_slot_unique');
  ok(r.second_reversal?.includes('"journal_one_reversal"'),'second reversal refused by journal_one_reversal');
  ok(r.self_reversal?.includes('"journal_no_self_reversal"'),'self-reversal refused by journal_no_self_reversal');
  ok(r.review_id?.includes('"journal_review_unadmitted"'),'review_id refused by journal_review_unadmitted');
  ok(['both_sides','zero_sides'].every(k=>r[k]?.includes('"journal_line_one_side"')),'one positive side: journal_line_one_side');
  ok(['manual_without_request','subledger_with_request'].every(k=>r[k]?.includes('"journal_manual_names_request"')),'Q-2: route and request agree (journal_manual_names_request)');
  ok(r.unknown_route?.includes('"journal_posting_route_known"'),'Q-2: unknown route refused (journal_posting_route_known)');
  ok(r.no_digest?.includes('"journal_basis_digest_present"'),'Q-2: no basis digest refused (journal_basis_digest_present)');
  ok(['manual_foreign_request','manual_unknown_request'].every(k=>r[k]?.includes('journal_tenant_id_posting_basis_request_id_fkey')),'Q-2: a request of another tenant or none refused by the composite FK');
  ok(r.dimension_ref?.includes('"journal_line_dimension_ref_closed"'),'Q-3: a non-NULL dimension_ref refused (journal_line_dimension_ref_closed)');
  const after=await census();o.changed=delta(before,after);ok(empty(o.changed),'nothing survives the preview');
  const [c]=await admin`SELECT count(*)::int n FROM pg_constraint WHERE conname IN ('journal_unadmitted','journal_line_unadmitted') AND contype='c'`;
  ok(c.n===2,'both holds are back after the rollback');
});

// ======================================================================== Q-1(a) synthetic fixture terms (MC04 combined ruling 2026-12-11)
await test('F-10',async(o,ok)=>{
  const seen=()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    return (await tx`SELECT (SELECT count(*)::int FROM fin.fiscal_period) p,(SELECT count(*)::int FROM fin.account) a`)[0];});
  o.live=await seen();ok(o.live.p>0&&o.live.a>0,'definer sees the synthetic periods and accounts under the live marker');
  // a publish writes only its own fin row: no receipt, audit, occurrence or effect row
  const one1=await nw(()=>period(A.T,EA,'2026-06-01','2026-06-30'));o.publish_changed=one1.changed;
  ok(JSON.stringify(Object.keys(one1.changed))==='["fin.fiscal_period"]','period publish changes fin.fiscal_period only');
  const one2=await nw(()=>account(A.T,EA,'1100'));ok(JSON.stringify(Object.keys(one2.changed))==='["fin.account"]','account publish changes fin.account only');
  o.registry=(await admin`SELECT (SELECT count(*)::int FROM iam.grantable_action WHERE handler IN ('_publish_synthetic_fiscal_period','_publish_synthetic_account')) k1,
    (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname IN ('_publish_synthetic_fiscal_period','_publish_synthetic_account')
      AND (has_function_privilege('c10_app_writer',p.oid,'EXECUTE') OR has_function_privilege('c10_app_reader',p.oid,'EXECUTE')
        OR EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x WHERE x.grantee=0))) client`)[0];
  ok(o.registry.k1===0&&o.registry.client===0,'no K-1 row and no client or PUBLIC EXECUTE for the fixtures');
  // marker death: the provisioner role changes shape (the 061 U-06 precedent)
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{
    o.dead=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null;ok(o.dead,'marker dead');
    const a=await nw(()=>period(A.T,EA,'2026-07-01','2026-07-31'));o.dead_period=a.out;ok(a.out===R.period_unarmed&&empty(a.changed),'dead marker: period publisher refuses, nothing written');
    const b=await nw(()=>account(A.T,EA,'1200'));o.dead_account=b.out;ok(b.out===R.account_unarmed&&empty(b.changed),'dead marker: account publisher refuses, nothing written');
    o.dead_seen=await seen();ok(o.dead_seen.p===0&&o.dead_seen.a===0,'dead marker: no synthetic period or account visible to the definer');
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  o.again=await seen();ok(o.again.p===o.live.p+1&&o.again.a===o.live.a+1,'marker live again: visible again');
  // copied / restored database: the marker row is attested for another database oid (simulated; rolled back)
  const ROLL=new Error('rollback');
  try{await admin.begin(async tx=>{
    await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;
    await tx`SET LOCAL session_replication_role=origin`;
    o.copied_live=(await tx`SELECT foundation.live_synthetic_marker() m`)[0].m;
    await tx`SAVEPOINT c`;
    try{await tx`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${EA}::uuid,'2026-08-01'::date,'2026-08-31'::date)`;o.copied_publish='OK';}
    catch(e){o.copied_publish=`${e.code}:${e.message}`;await tx`ROLLBACK TO SAVEPOINT c`;}
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    o.copied_seen=(await tx`SELECT (SELECT count(*)::int FROM fin.fiscal_period) p,(SELECT count(*)::int FROM fin.account) a`)[0];
    throw ROLL;});}catch(e){if(e!==ROLL)throw e;}
  ok(o.copied_live===null,'copied database: no live marker');
  ok(o.copied_publish===R.period_unarmed,'copied database: the publisher refuses 55000');
  ok(o.copied_seen.p===0&&o.copied_seen.a===0,'copied database: no synthetic row visible');
  o.after=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===MK;ok(o.after,'the marker is live again after the rollback');
});

notRun('F-09','PostJournal and ReverseJournal are HELD (Q-2 routes ruled 2026-12-11, not admitted): no journal producer exists, so no posted fact can be committed. A committed balanced posting, G4 injected failure inside a writer, same-key replay, changed-payload conflict, wrong tenant, no grant at the writer, the C024 negatives (understated / overstated amount, wrong currency, forged / foreign / reused approval) and pg_dump restore equivalence of posted journals (C006) are proven with the first journal producer.',
  ['B04 admission: the Q-2 journal routes (private api._post_native_journal for subledger writers; manual PostJournal bound to an approved pol.action_request) over a native fiscal period and chart version (Q-1(b))','first owning journal writer (SLICE_PLAN S3 RecognizeReceivable or S7 invoice posting) with its K-3 handover opening FIN_JOURNAL on 058']);

await finish('b04_s1_postgres');
