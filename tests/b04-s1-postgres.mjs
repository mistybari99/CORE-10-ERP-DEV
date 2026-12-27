// B04 pre-build slice S1 (migration 067, provisional): FIN ledger core storage (receipt key b04_s1_postgres). Real PostgreSQL, SYNTHETIC data
// only, a throwaway database. NOT admitted: B04 is a pre-build on b04/workspace (b04/README.md). Sources: R02 table design fin.fiscal_period,
// fin.account_plan, fin.account, fin.fx_rate_version, fin.journal, fin.journal_line; commands C/46 PostJournal, C/47 ReverseJournal, C/231
// PublishChartOfAccounts, C/154 PublishFXRate; b04/reports/SLICE_PLAN.md S1; b04/DECISIONS.md D-03, D-06..D-10, D-25; MC04 combined ruling 2026-12-11 §3 Q-1..Q-3.
// 113 (card #169 E1, the private SUBLEDGER journal engine): journal and journal_line lose their CHECK (false) holds (only fx_rate_version keeps
// one); MANUAL stays held by journal_manual_route_held; lines carry business_id and site_id NOT NULL; both tables are written only by
// api._post_native_journal as c10_definer under the live marker (an owner insert is 55000 JOURNAL_ENGINE_ONLY). F-01/F-02/F-03/F-07 pin that
// shape; F-08's preview now lifts only journal_manual_route_held and writes as the engine, every 084 expectation unchanged (zero_sides carries a
// zero amount, so the one-side CHECK and not the 113 exact-conversion CHECK is what refuses it). The engine's own proof is
// tests/b04-eng-journal-postgres.mjs (receipt key b04_ej_postgres).
//   F-01  structure: schema fin, six tables, FORCE RLS, append-only history trigger, no client privilege, every foreign key led by an index;
//         the Master invariants as exact constraints (one positive side, FX > 0, base >= 0, period start <= end, no period overlap by exclusion,
//         distinct FX currencies, effect slot unique, one reversal per journal, no self-reversal); the HELD table (since 113 only
//         fin.fx_rate_version) carries its physical `<table>_unadmitted CHECK (false)`; journal.review_id NULL-only (no Master target, D-10). Q-2 shape: posting_route SUBLEDGER | MANUAL,
//         posting_basis_request_id -> pol.action_request (MANUAL only, indexed), basis digest required. Q-3: journal_line.dimension_ref uuid,
//         NULL-only (journal_line_dimension_ref_closed), no FK (CLOSED_OPTIONAL_LINK, C037); fin.journal has no dimension_ref.
//   F-02  fiscal_period and account: bound to the live synthetic marker (NOT NULL + FK + both RLS predicates, the 061 precedent), producer guard.
//   F-03  the writers of every fin table are exactly the pinned list: the two private synthetic publishers, the two private engines (113 journal,
//         116 stock: cost layers) and the two commands DefineFiscalPeriod and PublishChartOfAccounts; both publishers are definer-only; no K-1 / K-5 row for them; no SECURITY DEFINER outside api.
//   F-04  the four public commands are HELD 55000 before authority, with the exact re-entry; unbound 42501; K-1 rows HELD (067); no K-5 row.
//   F-05  unarmed database: both publishers refuse 55000 *_GENESIS_NOT_ADMITTED, nothing written.
//   F-06  armed: periods and accounts are published under the marker; overlap 23P01, inverted dates / bad code / bad currency 23514, duplicate
//         code 23505, unknown tenant / entity / another tenant's entity 23503, tenant or entity not ACTIVE 55000, REPEATABLE READ C1E03; each
//         refusal writes nothing; the caller's c10.aud_tenant is restored.
//   F-07  history and direct writes: owner insert into period / account 55000 (producer guard); UPDATE / DELETE / TRUNCATE refused on every fin
//         table; the app role cannot insert into any fin table (42501); a HELD table refuses even the owner (23514 *_unadmitted); since 113 an
//         owner insert into the journal is 55000 JOURNAL_ENGINE_ONLY.
//   F-08  hold_lifted_preview (acceptance:false, the B02 effect-basis precedent): inside ONE transaction that is always rolled back, ONLY the
//         113 journal_manual_route_held CHECK is dropped and journals and lines are written as the engine (before 113: the two *_unadmitted CHECKs); the journal names the REAL PostJournal policy version (B02
//         restricted pipeline, published and adopted) and a real occurrence. G1 balanced journal at commit time (SET CONSTRAINTS ALL IMMEDIATE),
//         unbalanced / one line / no line refused, one positive side, FX <= 0, account of another entity, inactive account, period of another
//         entity, closed period, posted_at outside the period, duplicate effect slot (G5), lines appended in a later transaction, reversal link
//         rules, immutability, cross-tenant account (23503). Nothing survives the rollback (census).
//         Q-2/Q-3 shape in the preview: MANUAL without its request, SUBLEDGER naming a request, unknown route, no basis digest, a request of
//         another tenant or none (23503), a non-NULL dimension_ref: each refused by its named constraint; a MANUAL journal naming a real
//         same-tenant action request is accepted by storage (the approval and digest checks belong to the HELD writer).
//   F-09  NOT_RUN with re-entry: committed posting, G4 injected failure in a writer, replay / conflict, C024 negatives and pg_dump restore
//         equivalence of posted facts need a journal producer (Q-2 routes, at B04 admission).
//   F-11  DefineFiscalPeriod (MC04 final verification 2026-12-11 s6 S1, native support action, DEMO only): a typed C/5 request with
//         requested_payload {entity_id, starts_on, ends_on}, C/7 reviews to the quorum (rev1, rev2), the requester (synthetic accountant) adopts
//         it inside the writer: OPEN period under the marker, COMMITTED receipt, consumption, request ADOPTED, audit; replay; changed payload
//         23505; digest mismatch, unapproved, another adopter, another action's approval, reused approval, overlap, unknown entity / review, no
//         grant, unbound, malformed: each refused with nothing written.
//   F-12  the CHART_OF_ACCOUNTS definition family (account_definition_ref, schema b04.chart_of_accounts.r1): C/301 native intent, C/299 pair
//         (fixture: B03 S1-E1C/TR-A owns it), C/278 request (chart overload), independent cast_review x2, C/278 register; replay; invalid
//         document, self-review, unapproved registration, consumed approval and the owner's direct insert refused.
//   F-13  PublishChartOfAccounts (C/231): approved publication of a registered chart into an entity: one account_plan row and the accounts
//         (ACTIVE, marker-bound) with COMMITTED receipt and audit; replay; next revision adds only new codes; a revision that changes an account,
//         a stale revision, an unknown / non-chart definition, a digest mismatch and a malformed request are refused with nothing written.
//   F-14  registry: K-1 SUPPORTED + K-5 MANDATORY rows for DefineFiscalPeriod and PublishChartOfAccounts (067); the writers and the two C/278
//         overloads are app-executable definer functions; the document check is definer-only.
//   F-10  Q-1(a) fixture terms (the 061 terms): marker death (provisioner role changes shape) -> both publishers refuse 55000 and the
//         definer sees no synthetic period or account, live again -> visible again; a copied / restored database (the marker attested for
//         another database oid, simulated in a rolled-back transaction) -> the same refusal and invisibility; a publish writes only its own
//         fin row (no receipt, audit, occurrence or effect row); the publishers have no K-1 / K-5 row and no client EXECUTE.
// Usage: node tests/b04-s1-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,one,refusal,UNBOUND,AUTH,ROUTE_MEMBERS,DAY} from './lib-b04.mjs';
import {createHash} from 'node:crypto';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const H=await harness('b04s1',['poster','other','nogrant','accountant','acct2']);
const {admin,w,P,S,key,as,unbound,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
// A replay re-checks authority, and the authority check logs its decision (iam.scope_decision); nothing else may change.
const onlyDecisions=c=>Object.keys(c).every(k=>k==='iam.scope_decision');
const TABLES=['fin.fiscal_period','fin.account_plan','fin.account','fin.fx_rate_version','fin.journal','fin.journal_line'];
// 113 (card #169 E1): the journal and its lines lose their physical CHECK (false) holds for the private SUBLEDGER engine only; FX stays HELD
const HELD_TABLES=['fin.fx_rate_version'];
const ENGINE_TABLES=['fin.journal','fin.journal_line'];
const R={
  post:'55000:HELD: POSTING_NOT_ADMITTED: PostJournal is the manual route only (MC04 combined ruling 2026-12-11 Q-2(ii)): posting_basis_id must be an approved pol.action_request whose effect digest binds the server-recomputed canonical lines, checked by api._enforce_native_effect, over an admitted fiscal period and chart version with independent accountant review; none is admitted; re-entry B04 admission with C024, C025 and C037 dimension applicability',
  reverse:'55000:HELD: POSTING_NOT_ADMITTED: ReverseJournal reverses only an original posted journal, exactly once, with its original dimensions, amounts and rate provenance under current approval (MC04 combined ruling 2026-12-11 Q-2), and no journal producer is admitted; re-entry B04 admission with PostJournal',
  coa:'55000:HELD: ACCOUNT_DEFINITION_FAMILY_NOT_ADMITTED: PublishChartOfAccounts publishes one approved registered CHART_OF_ACCOUNTS definition, a separate B04 FIN successor and not an E-2 family (C/301 -> C/299 -> POL review -> C/278 -> C/231, MC04 combined ruling 2026-12-11 Q-1(b)), and it is not admitted; re-entry B04 admission S1 native producers',
  fx:'55000:HELD: FX_SOURCE_EVIDENCE_NOT_ADMITTED: PublishFXRate needs an exact qualified FX evidence pair, source and version and its producer C/299 RegisterEvidenceArtifact is HELD (058, D-14); no rate is fabricated (MC04 combined ruling 2026-12-11 Q-1); re-entry an admitted FX evidence pair',
  period_unarmed:'55000:HELD: FISCAL_PERIOD_GENESIS_NOT_ADMITTED: fin.fiscal_period genesis outside a live synthetic isolation context; its native producer DefineFiscalPeriod is DEMO-only too (MC04 final verification 2026-12-11 s6 S1, s8); a real fiscal calendar is Operational Activation (R1, R7)',
  account_unarmed:'55000:HELD: ACCOUNT_GENESIS_NOT_ADMITTED: fin.account genesis outside a live synthetic isolation context; its native producer PublishChartOfAccounts is DEMO-only too (MC04 final verification 2026-12-11 s6 S1, s8); real accounts are Operational Activation (R1, R5)',
  period_guard:'55000:HELD: FISCAL_PERIOD_PRODUCER_ONLY: fin.fiscal_period is produced only by the native DefineFiscalPeriod writer (api.define_fiscal_period) and the private synthetic fixture api._publish_synthetic_fiscal_period, both under the live synthetic marker (MC04 final verification 2026-12-11 s6 S1)',
  account_guard:'55000:HELD: ACCOUNT_PRODUCER_ONLY: fin.account is produced only by the native PublishChartOfAccounts writer (api.publish_chart_of_accounts) and the private synthetic fixture api._publish_synthetic_account, both under the live synthetic marker (MC04 final verification 2026-12-11 s6 S1)',
  plan_guard:'55000:HELD: ACCOUNT_PLAN_PRODUCER_ONLY: fin.account_plan is produced only by the native PublishChartOfAccounts writer (api.publish_chart_of_accounts; MC04 final verification 2026-12-11 s6 S1)',
  dfp_unarmed:'55000:HELD: FISCAL_PERIOD_SYNTHETIC_ONLY: DefineFiscalPeriod writes fin.fiscal_period only under a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8 DEMO-ENV-r1); a real fiscal calendar is Operational Activation (R1, R7)',
  coa_unarmed:'55000:HELD: CHART_OF_ACCOUNTS_SYNTHETIC_ONLY: PublishChartOfAccounts writes fin.account only under a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8 DEMO-ENV-r1); real accounts and a qualified accountant are Operational Activation (R1, R5)',
  chart_unarmed:'55000:HELD: CHART_DEFINITION_SYNTHETIC_ONLY: the CHART_OF_ACCOUNTS family has no admitted producer outside a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8)',
};
const CMDS=[['post_journal','PostJournal','post'],['reverse_journal','ReverseJournal','reverse'],['publish_fx_rate','PublishFXRate','fx']];

// worlds: A (posting tenant), B (another tenant); the PostJournal approval route is published and adopted at A's root BEFORE the key pin
// (and at B's root, so that B owns a real pol.action_request for the Q-2 cross-tenant case)
const worlds=await setup({a:[...ROUTE_MEMBERS,'poster','nogrant','accountant','acct2'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({postJournal:await H.routePolicy(o.a,'PostJournal'),postJournalB:await H.routePolicy(o.b,'PostJournal')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.postJournal.policyVersionId;
await A.grant('poster','PostJournal');await A.grant('poster','ReverseJournal');await A.grant('poster','PublishFXRate');
// the synthetic accountant role (MC04 final verification s6 S1): requests and adopts; rev1 / rev2 review independently (C025, C045)
for(const a of ['DefineFiscalPeriod','PublishChartOfAccounts','OpenEvidenceIntent','RegisterRuleDefinition'])await A.grant('accountant',a);
for(const a of ['DefineFiscalPeriod','PublishChartOfAccounts'])await A.grant('acct2',a);
const REG={};for(const a of ['DefineFiscalPeriod','PublishChartOfAccounts'])REG[a]=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,${a}::text,'NONMONETARY'::text)`));
const entity=async(T,{state='ACTIVE',currency='XTS'}={})=>{const E=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,${currency},${state},${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;return E;};
const EA=await entity(A.T),EA2=await entity(A.T),EB=await entity(B.T),EX=await entity(A.T,{state:'SUSPENDED'});
const period=(T,E,s,e,tx=admin)=>tx`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
const account=(T,E,code,kind='ASSET',cur=null,tx=admin)=>tx`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},${cur}::text) AS id`.then(r=>r[0].id);
// 113 (E1): every journal line carries business and site (H-21.2a); a business linked to EA from 2025-01-01 (covers every posted_at below) and
// one of its sites (direct synthetic rows as in b02-exit, all guards on; no scope row is needed by a journal line)
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04s1-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04s1-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');
const bizSite=async(X,E,tag)=>{const B=uuid(),SI=uuid(),since=new Date('2025-01-01T00:00:00Z');
  const d=await decideFor(admin,X,P)('owner','CreateSite');
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${B},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04s1-'+tag+'-'+B.slice(0,6)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (${uuid()},${X.T},1,now(),now(),${B},${E},${since},NULL)`;
    await tx`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
      VALUES (${SI},${X.T},1,now(),now(),${B},${'s1-'+tag+'-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now(),${P.owner},${d},${'k-s1-'+tag+'-'+SI.slice(0,8)},${'0'.repeat(64)})`;
  });
  return {B,S:SI};};
const {B:BA,S:SA}=await bizSite(A,EA,'a');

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
  // 113 (E1): the physical holds of the journal and its lines are gone; the MANUAL route stays held by journal_manual_route_held
  o.engine_unadmitted=(await admin`SELECT count(*)::int n FROM pg_constraint WHERE conname IN ('journal_unadmitted','journal_line_unadmitted')`)[0].n;
  ok(o.engine_unadmitted===0,'113: journal and journal_line have no physical CHECK (false) hold');
  const jl=await cons('fin.journal_line');o.journal_line=jl;
  ok(jl.includes('CHECK ((GREATEST(debit_base, credit_base) = round((transaction_amount * fx_rate), 8)))'),'113 line: exact conversion of the base side');
  ok(jl.includes('FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT')
     &&jl.includes('FOREIGN KEY (tenant_id, business_id, site_id) REFERENCES org.site(tenant_id, business_id, id) ON DELETE RESTRICT'),'113 line: business and the site of that business');
  o.line_dimension_nn=(await admin`SELECT array_agg(attname::text||':'||attnotnull ORDER BY attname) a FROM pg_attribute
    WHERE attrelid='fin.journal_line'::regclass AND attname IN ('business_id','site_id') AND NOT attisdropped`)[0].a;
  ok(JSON.stringify(o.line_dimension_nn)==='["business_id:true","site_id:true"]','113 line: business_id and site_id NOT NULL');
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
  ok(j.includes("CHECK ((posting_route = 'SUBLEDGER'::text))"),'113 journal: journal_manual_route_held, SUBLEDGER only (the MANUAL route stays HELD)');
  ok(j.includes('FOREIGN KEY (synthetic_marker_id) REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT'),'113 journal: synthetic marker FK');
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
  const once=bind.replace('sas.live_synthetic_marker()','( SELECT sas.live_synthetic_marker() AS live_synthetic_marker)');   // the select policy asks for the marker once per statement (K-203); the same rows
  for(const [t,g] of [['fiscal_period','guard_b04_fiscal_period_producer:7:fin.guard_b04_fiscal_period_insert'],['account','guard_b04_account_producer:7:fin.guard_b04_account_insert']]){
    o[t+'_policies']=(await admin`SELECT policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'') AS p FROM pg_policies WHERE schemaname='fin' AND tablename=${t} ORDER BY 1`).map(r=>r.p);
    ok(JSON.stringify(o[t+'_policies'])===JSON.stringify(['c10_definer_insert:INSERT:{c10_definer}::'+bind,'c10_definer_select:SELECT:{c10_definer}:'+once+':']),t+': exact policies bound to the live marker');
    const cons=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${'fin.'+t})`).map(r=>r.d);
    ok(cons.includes('FOREIGN KEY (synthetic_marker_id) REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT'),t+': marker FK');
    const [n]=await admin`SELECT attnotnull FROM pg_attribute WHERE attrelid=to_regclass(${'fin.'+t}) AND attname='synthetic_marker_id'`;ok(n?.attnotnull===true,t+': marker NOT NULL');
    o[t+'_triggers']=(await admin`SELECT tgname||':'||tgtype||':'||tgfoid::regproc AS t FROM pg_trigger WHERE tgrelid=to_regclass(${'fin.'+t}) AND NOT tgisinternal AND tgname LIKE 'guard_%' ORDER BY 1`).map(r=>r.t);
    ok(JSON.stringify(o[t+'_triggers'])===JSON.stringify([g]),t+': BEFORE INSERT ROW producer guard');}
  o.account_plan_policies=(await admin`SELECT policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'') AS p FROM pg_policies WHERE schemaname='fin' AND tablename='account_plan' ORDER BY 1`).map(r=>r.p);
  ok(JSON.stringify(o.account_plan_policies)===JSON.stringify(['c10_definer_insert:INSERT:{c10_definer}::(tenant_id = aud.rls_tenant())','c10_definer_select:SELECT:{c10_definer}:(tenant_id = aud.rls_tenant()):']),'account_plan: tenant-scoped insert and select policies');
  o.account_plan_triggers=(await admin`SELECT tgname||':'||tgtype||':'||tgfoid::regproc AS t FROM pg_trigger WHERE tgrelid='fin.account_plan'::regclass AND NOT tgisinternal AND tgname LIKE 'guard_%' ORDER BY 1`).map(r=>r.t);
  ok(JSON.stringify(o.account_plan_triggers)===JSON.stringify(['guard_b04_account_plan_producer:7:fin.guard_b04_account_plan_insert']),'account_plan: BEFORE INSERT ROW producer guard');
  o.account_plan_unadmitted=(await admin`SELECT count(*)::int n FROM pg_constraint WHERE conrelid='fin.account_plan'::regclass AND conname='account_plan_unadmitted'`)[0].n;
  ok(o.account_plan_unadmitted===0,'account_plan: the physical hold is lifted (native PublishChartOfAccounts)');
  // 113 (E1): the engine tables are written by the definer only, under the live marker the journal carries, and read the same way
  const jbind='((tenant_id = aud.rls_tenant()) AND (synthetic_marker_id = sas.live_synthetic_marker()))';
  const jread='((tenant_id = aud.rls_tenant()) AND (synthetic_marker_id = ( SELECT sas.live_synthetic_marker() AS live_synthetic_marker)))';   // 122 (K-143 (b)): the same rows, the marker read once per statement
  const lbind='((tenant_id = aud.rls_tenant()) AND (EXISTS ( SELECT\n   FROM fin.journal j\n  WHERE ((j.tenant_id = journal_line.tenant_id) AND (j.id = journal_line.journal_id)))))';
  for(const [t,b,rd,g] of [['journal',jbind,jread,['a_guard_e1_journal_engine:7:fin.guard_e1_native_journal_insert','check_b04_journal:7:fin.check_b04_journal_insert']],
                        ['journal_line',lbind,lbind,['a_guard_e1_journal_line_engine:7:fin.guard_e1_native_journal_insert','check_b04_journal_line:7:fin.check_b04_journal_line_insert','check_e1_journal_line_dimension:7:fin.check_e1_journal_line_dimension']]]){
    o[t+'_policies']=(await admin`SELECT policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'') AS p FROM pg_policies WHERE schemaname='fin' AND tablename=${t} ORDER BY 1`).map(r=>r.p);
    ok(JSON.stringify(o[t+'_policies'])===JSON.stringify(['c10_definer_insert:INSERT:{c10_definer}::'+b,'c10_definer_select:SELECT:{c10_definer}:'+rd+':']),t+': exact definer policies (113 and 122, live marker)');
    o[t+'_triggers']=(await admin`SELECT tgname||':'||tgtype||':'||tgfoid::regproc AS t FROM pg_trigger WHERE tgrelid=to_regclass(${'fin.'+t}) AND NOT tgisinternal AND tgtype=7 ORDER BY 1`).map(r=>r.t);
    ok(JSON.stringify(o[t+'_triggers'])===JSON.stringify(g),t+': BEFORE INSERT ROW: the engine-only guard first (a_*), then the checks');
    const [x]=await admin`SELECT has_table_privilege('c10_definer',${'fin.'+t},'INSERT') AS ins, has_table_privilege('c10_definer',${'fin.'+t},'UPDATE,DELETE,TRUNCATE') AS other`;
    ok(x.ins&&!x.other,t+': definer INSERT only');}
  // HELD tables: no policy and no INSERT grant at all (the physical CHECK is the hold; a producer adds both with its own K-3 handover)
  for(const t of HELD_TABLES){const [x]=await admin`SELECT (SELECT count(*)::int FROM pg_policies WHERE schemaname='fin' AND tablename=${t.split('.')[1]} AND cmd<>'SELECT') AS write_policies,
      has_table_privilege('c10_definer',${t},'INSERT') AS definer_insert`;o[t]=x;ok(x.write_policies===0&&!x.definer_insert,t+': no write policy, no definer INSERT');}
});

await test('F-03',async(o,ok)=>{
  o.writers=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND (p.prosrc ~* '(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+"?fin"?\\s*\\.'
      OR EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.refclassid='pg_class'::regclass
        AND d.refobjid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace m ON m.oid=c.relnamespace WHERE m.nspname='fin'))) ORDER BY 1`).map(r=>r.f);
  ok(JSON.stringify(o.writers)===JSON.stringify(['api._post_advance_use','api._post_native_journal','api._post_payment_effects','api._post_stock_movement','api._post_supplier_invoice_match','api._publish_synthetic_account','api._publish_synthetic_fiscal_period','api._reverse_supplier_payment_allocation','api._use_customer_advance','api._w3_advance_item','api.commit_order','api.define_fiscal_period','api.publish_chart_of_accounts','api.reclassify_operating_expense','api.recognize_supplier_credit_note','api.record_cash_tender','api.record_operating_expense','api.record_verified_refund','api.reverse_operating_expense','api.reverse_supplier_credit_note','api.set_account_name','api.set_account_role']),
    'only the two private publishers, the two native S1 writers, the private 113 journal engine, the private 116 stock engine (fin.cost_layer), the 124 account roles (fin.account_role_assignment), the 217 account names (fin.account_name), the private 143 writer of a supplier\'s bill (fin.open_item) and the private 144 writers of its payment (fin.open_item_allocation, and fin.open_item for an advance) and the private 149 writer of an advance\'s use (fin.open_item_allocation), the 167 command for a shop\'s running cost (fin.expense_voucher, and fin.open_item for one still owed), the 172 command that takes it back (fin.expense_reversal), the counter sale (177), cash from a customer (178), cash given back (181) and the use of a customer\'s advance (190), a supplier\'s credit note and its way back (264, 265: fin.open_item_allocation) and the 210 command that moves a running cost to another account (fin.expense_reclassification) write fin');
  o.acl=(await admin`SELECT p.proname, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub, p.prosecdef def, pg_get_userbyid(p.proowner) owner,
      p.proconfig::text cfg FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_publish_synthetic_account','_publish_synthetic_fiscal_period') ORDER BY 1`);
  ok(o.acl.length===2&&o.acl.every(x=>!x.app&&!x.reader&&!x.pub&&x.def&&x.owner==='c10_definer'&&x.cfg==='{"search_path=pg_catalog, pg_temp"}'),'publishers: definer-owned SECURITY DEFINER, pinned search_path, no app / reader / PUBLIC EXECUTE');
  o.registry=(await admin`SELECT action_key FROM iam.grantable_action WHERE handler IN ('_publish_synthetic_account','_publish_synthetic_fiscal_period','publish_synthetic_account','publish_synthetic_fiscal_period')`).length;
  ok(o.registry===0,'no K-1 row for the private publishers');
  o.definer_outside_api=(await admin`SELECT count(*)::int n FROM pg_proc p WHERE p.pronamespace='fin'::regnamespace AND p.prosecdef`)[0].n;
  ok(o.definer_outside_api===0,'no SECURITY DEFINER function in fin (B01 restricted-runtime invariant)');
  // Q06 (Lead): on canonical the TR lane's EnableTracking K-5 row (079, TR lane label '067', K-3 lane_number_map) shares this label, so the
  // FIN rows are the '067' rows other than the TR lane's; the assertion below is unchanged.
  o.k5=(await admin`SELECT array_agg(action_key ORDER BY action_key) a FROM sas.action_work_class WHERE handler_migration='067' AND action_key<>'EnableTracking'`)[0].a;
  ok(JSON.stringify(o.k5)===JSON.stringify(['DefineFiscalPeriod','PublishChartOfAccounts']),'K-5 rows from 067: exactly the two native S1 writers');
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
  const c=await nw(()=>as('accountant',tx=>tx`SELECT * FROM api.define_fiscal_period(${S('accountant')},${A.T}::uuid,${tx.json({entity_id:EA,starts_on:'2027-01-01',ends_on:'2027-01-31',review_id:uuid()})},${key('dfp')})`));
  o.define=c.out;ok(c.out===R.dfp_unarmed&&empty(c.changed),'DefineFiscalPeriod: HELD unarmed (DEMO only), nothing written');
  const d=await nw(()=>as('accountant',tx=>tx`SELECT * FROM api.publish_chart_of_accounts(${S('accountant')},${A.T}::uuid,${tx.json({entity_id:EA,revision:0,account_definition_ref:uuid(),effective_from:'2027-01-01',review_id:uuid()})},${key('coa')})`));
  o.publish=d.out;ok(d.out===R.coa_unarmed&&empty(d.changed),'PublishChartOfAccounts: HELD unarmed (DEMO only), nothing written');
  const e=await nw(()=>as('accountant',tx=>tx`SELECT * FROM api.request_method_definition(${S('accountant')}::text,${A.T}::uuid,${A.R}::uuid,'account_definition_ref'::text,'demo-chart'::text,'demo-chart/1'::text,'b04.chart_of_accounts.r1'::text,${uuid()}::uuid,${'0'.repeat(64)}::text,${uuid()}::uuid,${new Date(Date.now()+DAY)}::timestamptz,${key('cd')}::text)`));
  o.chart=e.out;ok(e.out===R.chart_unarmed&&empty(e.changed),'chart definition request: HELD unarmed (DEMO only), nothing written');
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
  const ip=await nw(()=>admin`INSERT INTO fin.account_plan (id,tenant_id,occurrence_id,version,created_at,state,entity_id,revision,account_definition_ref,effective_from,review_id)
    VALUES (${uuid()},${A.T},NULL,1,now(),'PUBLISHED',${EA},0,${uuid()},'2027-01-01',${uuid()})`);o.plan_owner_insert=ip.out;
  ok(ip.out===R.plan_guard&&empty(ip.changed),'account_plan: owner insert refused by the producer guard');
  // HELD tables refuse even the owner (the physical hold)
  const jx=await nw(()=>admin`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,posted_at,posting_route,posting_basis_digest)
    VALUES (${uuid()},${A.T},1,now(),now(),${EA},${PJAN},${uuid()},'FIN_JOURNAL','s1',${POLICY},'2026-01-10T10:00:00Z','SUBLEDGER',${'a'.repeat(64)})`);o.journal_owner=jx.out;
  ok(jx.out==='55000:HELD: JOURNAL_ENGINE_ONLY: fin.journal is written only by the private native engine api._post_native_journal'&&empty(jx.changed),
    'journal: owner insert refused by the 113 engine-only guard');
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
  // 113 (E1): the journal holds are lifted for the private SUBLEDGER engine; this preview lifts ONLY the remaining MANUAL-route hold
  // (journal_manual_route_held), and writes journals and lines AS the engine (c10_definer with its transaction-local flag and tenant context),
  // so every 084 shape check below keeps its exact expectation
  const preview=async(f)=>{try{await admin.begin(async tx=>{
      await tx`ALTER TABLE fin.journal DROP CONSTRAINT journal_manual_route_held`;
      await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SELECT set_config('c10.e1_native_journal','1',true)`;
      await f(tx);throw ROLL;});}catch(e){if(e!==ROLL)throw e;}};
  // one write as the engine role; an error leaves the role to the probe's ROLLBACK TO SAVEPOINT (SET LOCAL ROLE is undone with it)
  const eng=async(tx,f)=>{await tx`SET LOCAL ROLE c10_definer`;const r=await f();await tx`RESET ROLE`;return r;};
  // a probe: its own savepoint, so one refusal does not end the preview transaction; IMMEDIATE fires the deferred balance check
  const probe=async(tx,f)=>{await tx`SAVEPOINT p`;try{await f();await tx`SET CONSTRAINTS ALL IMMEDIATE`;await tx`SET CONSTRAINTS ALL DEFERRED`;await tx`RELEASE SAVEPOINT p`;return 'OK';}
    catch(e){await tx`ROLLBACK TO SAVEPOINT p`;await tx`SET CONSTRAINTS ALL DEFERRED`;return e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
  const occ=async tx=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
    VALUES (${id},${A.T},1,now(),now(),'fin.journal',${id},${'0'.repeat(64)},${P.poster},now(),now(),'RECORDED')`;return id;};
  const journal=(tx,o2={})=>{const id=o2.id??uuid();return eng(tx,()=>tx`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,original_journal_id,posted_at,posting_basis_digest,review_id,posting_route,posting_basis_request_id,synthetic_marker_id)
    VALUES (${id},${o2.tenant??A.T},1,now(),now(),${o2.entity??EA},${o2.period??PJAN},${o2.occ},'FIN_JOURNAL',${o2.slot??'s1'},${POLICY},${o2.original??null},${o2.at??'2026-01-10T10:00:00Z'},
      ${o2.digest===undefined?'b'.repeat(64):o2.digest},${o2.review??null},${o2.route??'SUBLEDGER'},${o2.request??null},${MK})`).then(()=>id);};
  const line=(tx,j,n,acc,dr,cr,o2={})=>eng(tx,()=>tx`INSERT INTO fin.journal_line (id,tenant_id,version,created_at,updated_at,journal_id,line_no,account_id,debit_base,credit_base,transaction_amount,currency,fx_rate,dimension_ref,business_id,site_id)
    VALUES (${uuid()},${o2.tenant??A.T},1,now(),now(),${j},${n},${acc},${dr},${cr},${o2.amt??(Number(dr)||Number(cr)||1)},'XTS',${o2.fx??1},${o2.dim??null},${BA},${SA})`);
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
    // 113: the transaction amount follows the zero base (exact conversion), so the one-positive-side CHECK is what refuses it
    r.zero_sides=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ACASH,'0','0',{amt:0});});
    // 113: a zero base and a zero amount keep journal_line_exact_conversion true, so the rate CHECK is what refuses these two
    r.fx_zero=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ACASH,'0','0',{fx:0,amt:0});});
    r.fx_negative=await probe(tx,async()=>{const j=await journal(tx,{occ:await occ(tx)});await line(tx,j,1,ACASH,'0','0',{fx:-1,amt:0});});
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
    r.review_id=await probe(tx,async()=>{await journal(tx,{occ:await occ(tx),slot:'rv',at:'2026-01-10T00:00:00Z',review:uuid(),digest:'c'.repeat(64)});});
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
  ok(['fx_zero','fx_negative'].every(k=>r[k]?.includes('"journal_line_fx_rate_check"')),'FX <= 0 refused by journal_line_fx_rate_check');
  // a negative amount can never equal a non-negative base at a positive rate, so 113's exact conversion refuses it first (transaction_amount > 0
  // stays pinned by F-01)
  ok(r.amount_negative?.includes('"journal_line_exact_conversion"'),'negative amount refused (113 exact conversion)');
  ok(['manual_without_request','subledger_with_request'].every(k=>r[k]?.includes('"journal_manual_names_request"')),'Q-2: route and request agree (journal_manual_names_request)');
  ok(r.unknown_route?.includes('"journal_posting_route_known"'),'Q-2: unknown route refused (journal_posting_route_known)');
  ok(r.no_digest?.includes('"journal_basis_digest_present"'),'Q-2: no basis digest refused (journal_basis_digest_present)');
  ok(['manual_foreign_request','manual_unknown_request'].every(k=>r[k]?.includes('journal_tenant_id_posting_basis_request_id_fkey')),'Q-2: a request of another tenant or none refused by the composite FK');
  ok(r.dimension_ref?.includes('"journal_line_dimension_ref_closed"'),'Q-3: a non-NULL dimension_ref refused (journal_line_dimension_ref_closed)');
  const after=await census();o.changed=delta(before,after);ok(empty(o.changed),'nothing survives the preview');
  const [c]=await admin`SELECT count(*)::int n FROM pg_constraint WHERE conrelid='fin.journal'::regclass AND conname='journal_manual_route_held' AND contype='c'`;
  ok(c.n===1,'the MANUAL-route hold is back after the rollback');
  // outside the preview the MANUAL route is refused even to the engine (113 journal_manual_route_held), nothing written
  const m=await nw(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SELECT set_config('c10.e1_native_journal','1',true)`;
    const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (${id},${A.T},1,now(),now(),'fin.journal',${id},${'0'.repeat(64)},${P.poster},now(),now(),'RECORDED')`;
    await tx`SET LOCAL ROLE c10_definer`;
    await tx`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,posted_at,posting_route,posting_basis_request_id,posting_basis_digest,synthetic_marker_id)
      VALUES (${uuid()},${A.T},1,now(),now(),${EA},${PJAN},${id},'FIN_JOURNAL','mh',${POLICY},'2026-01-10T00:00:00Z','MANUAL',${reqA?.id??uuid()},${'d'.repeat(64)},${MK})`;}));
  o.manual_held=m.out;ok(m.out.startsWith('23514:')&&m.out.includes('"journal_manual_route_held"')&&empty(m.changed),'MANUAL route held by journal_manual_route_held, nothing written');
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

// ======================================================================== S1 native producers (MC04 final verification 2026-12-11 s6 S1)
const sha=s=>createHash('sha256').update(s).digest('hex');
const iso=d=>new Date(d).toISOString().replace(/\.\d+Z$/,'Z');
const future=(ms=3_600_000)=>iso(Math.ceil((Date.now()+ms)/1000)*1000);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const until=()=>new Date(Date.now()+DAY);
const reqAction=(who,action,payload,scope=A.R)=>as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${A.T}::uuid,${scope}::uuid,${action}::text,${tx.json(payload)}::jsonb,
  'synthetic request'::text,'{}'::uuid[],NULL::bigint,${until()}::timestamptz,${key('ra')}::text)`.then(one));
const info=async id=>(await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route
    FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${id} ORDER BY s.stage_order LIMIT 1`)[0];
const reviewT=async(who,id)=>{const i=await info(id);return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${id}::uuid,'APPROVE','synthetic review',
  '{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));};
const approveT=async id=>{await reviewT('rev1',id);return reviewT('rev2',id);};
const approved=async(action,payload,who='accountant')=>{const r=await reqAction(who,action,payload);const v=await approveT(r.request_id);return {request:r.request_id,review:v.review_id};};
const define=(who,req,k=key('dfp'))=>as(who,tx=>tx`SELECT * FROM api.define_fiscal_period(${S(who)},${A.T}::uuid,${tx.json(req)},${k})`.then(one));
const publish=(who,req,k=key('coa'))=>as(who,tx=>tx`SELECT * FROM api.publish_chart_of_accounts(${S(who)},${A.T}::uuid,${tx.json(req)},${k})`.then(one));
const counted=async f=>{const a=await census();const r=await f();return {r,changed:delta(a,await census())};};

// Real ENTITY leaves and fixture grants, as in B03 S2. 052 approval is at the root.
// The 051 resolver must also find the action on the current target itself (R-08 OFF).
const entityScope=async entityId=>{
  const id=uuid();
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from)
    VALUES (${id},${A.T},'ENTITY',${entityId},now()-interval '1 day')`;
  return id;
};
const grantPeriod=async(who,scope,expires=false)=>{
  const id=uuid();
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
    valid_from,valid_to,effect) VALUES (${id},${A.T},1,now(),now(),${A.m[who]},'DefineFiscalPeriod',${scope},now(),
    CASE WHEN ${expires}::boolean THEN clock_timestamp()+interval '2 seconds' END,'ALLOW')`;
  return id;
};
const leaf=await entityScope(EA2);
for(const who of ['accountant','acct2'])await grantPeriod(who,leaf);

await test('F-11',async(o,ok)=>{
  o.registered=REG;ok(REG.DefineFiscalPeriod==='OK'&&REG.PublishChartOfAccounts==='OK','both actions registered NONMONETARY at the tenant root');
  const pl={entity_id:EA2,starts_on:'2027-03-01',ends_on:'2027-03-31'};
  const ap=await approved('DefineFiscalPeriod',pl);const k=key('dfp');
  const x=await counted(()=>define('accountant',{...pl,review_id:ap.review},k));o.first=x.r;o.changed=x.changed;
  ok(x.r.state==='OPEN'&&x.r.replayed===false&&x.r.request_id===ap.request,'OPEN period written, not a replay');
  ok(x.changed['fin.fiscal_period']===1&&x.changed['ops.command_receipt']===1&&x.changed['pol.review_intent_consumption']===1&&x.changed['aud.audit_record']===2,
    'one period, one receipt, one consumption, two audit rows (adoption, period)');
  const [p]=await admin`SELECT entity_id,starts_on::text s,ends_on::text e,state,synthetic_marker_id m FROM fin.fiscal_period WHERE id=${x.r.fiscal_period_id}`;o.period=p;
  ok(p&&p.entity_id===EA2&&p.s==='2027-03-01'&&p.e==='2027-03-31'&&p.state==='OPEN'&&p.m===MK,'period row: entity, dates, OPEN, live marker');
  const [rc]=await admin`SELECT action_key,state,request_ref,effect_refs FROM ops.command_receipt WHERE id=${x.r.command_receipt_id}`;o.receipt=rc;
  ok(rc&&rc.action_key==='DefineFiscalPeriod'&&rc.state==='COMMITTED'&&rc.request_ref===ap.request&&JSON.stringify(rc.effect_refs)===JSON.stringify([x.r.fiscal_period_id]),'COMMITTED receipt bound to the request and the period');
  o.request_state=(await admin`SELECT state FROM pol.action_request WHERE id=${ap.request}`)[0].state;ok(o.request_state==='ADOPTED','request ADOPTED');
  const [au]=await admin`SELECT count(*)::int n FROM aud.audit_record WHERE subject_table='fin.fiscal_period' AND subject_id=${x.r.fiscal_period_id} AND action_key='DefineFiscalPeriod'`;ok(au.n===1,'audit row for the period');
  const y=await counted(()=>define('accountant',{...pl,review_id:ap.review},k));o.replay=y.r;o.replay_changed=y.changed;
  ok(y.r.fiscal_period_id===x.r.fiscal_period_id&&y.r.replayed===true&&onlyDecisions(y.changed),'same key: replay, nothing written');
  const z=await nw(()=>define('accountant',{...pl,ends_on:'2027-03-30',review_id:ap.review},k));o.changed_payload=z.out;
  ok(z.out==='23505:idempotency_key_reused_with_different_payload'&&empty(z.changed),'same key, changed payload: 23505');
  const reuse=await nw(()=>define('accountant',{...pl,review_id:ap.review}));o.reused_approval=reuse.out;
  ok(reuse.out==='23505:request_already_adopted'&&empty(reuse.changed),'an adopted approval is never used again');
  // digest mismatch: the writer's period differs from the approved one
  const a2=await approved('DefineFiscalPeriod',{entity_id:EA2,starts_on:'2027-04-01',ends_on:'2027-04-30'});
  const dm=await nw(()=>define('accountant',{entity_id:EA2,starts_on:'2027-04-01',ends_on:'2027-04-29',review_id:a2.review}));o.digest_mismatch=dm.out;
  ok(dm.out==='23514:adopt_effect_digest_mismatch'&&empty(dm.changed),'not the approved payload: 23514, nothing written');
  const other=await nw(()=>define('acct2',{entity_id:EA2,starts_on:'2027-04-01',ends_on:'2027-04-30',review_id:a2.review}));o.other_adopter=other.out;
  ok(other.out==='42501:adopter_not_requester'&&empty(other.changed),'another accountant cannot adopt the request');
  const ng=await nw(()=>define('nogrant',{entity_id:EA2,starts_on:'2027-04-01',ends_on:'2027-04-30',review_id:a2.review}));o.no_grant=ng.out;
  ok(ng.out===AUTH&&empty(ng.changed),'no DefineFiscalPeriod grant: 42501');
  // one review only (quorum 2): not approved
  const half=await reqAction('accountant','DefineFiscalPeriod',{entity_id:EA2,starts_on:'2027-05-01',ends_on:'2027-05-31'});const hv=await reviewT('rev1',half.request_id);
  const na=await nw(()=>define('accountant',{entity_id:EA2,starts_on:'2027-05-01',ends_on:'2027-05-31',review_id:hv.review_id}));o.not_approved=na.out;
  ok(na.out==='23514:request_not_approved'&&empty(na.changed),'incomplete quorum: 23514');
  // another action's approval
  const pc=await approved('PublishChartOfAccounts',{entity_id:EA2,starts_on:'2027-06-01',ends_on:'2027-06-30'});
  const am=await nw(()=>define('accountant',{entity_id:EA2,starts_on:'2027-06-01',ends_on:'2027-06-30',review_id:pc.review}));o.action_mismatch=am.out;
  ok(am.out==='42501:adopt_action_mismatch'&&empty(am.changed),'an approval of another action is refused');
  // overlap and unknown entity
  const ov=await approved('DefineFiscalPeriod',{entity_id:EA2,starts_on:'2027-03-15',ends_on:'2027-04-15'});
  const ovx=await nw(()=>define('accountant',{entity_id:EA2,starts_on:'2027-03-15',ends_on:'2027-04-15',review_id:ov.review}));o.overlap=ovx.out;
  ok(ovx.out==='23P01:fiscal_period_overlap'&&empty(ovx.changed),'overlap: 23P01');
  const E0=uuid();const ue=await approved('DefineFiscalPeriod',{entity_id:E0,starts_on:'2027-03-01',ends_on:'2027-03-31'});
  const uex=await nw(()=>define('accountant',{entity_id:E0,starts_on:'2027-03-01',ends_on:'2027-03-31',review_id:ue.review}));o.entity_unknown=uex.out;
  ok(uex.out==='23503:fiscal_period_entity_unknown'&&empty(uex.changed),'unknown entity: 23503');
  const ur=await nw(()=>define('accountant',{...pl,review_id:uuid()}));o.unknown_review=ur.out;ok(ur.out===AUTH&&empty(ur.changed),'unknown review: 42501');
  for(const [n,req] of [['inverted',{entity_id:EA2,starts_on:'2027-09-30',ends_on:'2027-09-01',review_id:ap.review}],['extra_key',{...pl,review_id:ap.review,revision:'1'}],
      ['bad_date',{entity_id:EA2,starts_on:'2027-02-30',ends_on:'2027-03-01',review_id:ap.review}],['missing',{entity_id:EA2,starts_on:'2027-03-01',review_id:ap.review}]]){
    const r=await nw(()=>define('accountant',req));o['invalid_'+n]=r.out;ok(r.out==='23514:define_fiscal_period_request_invalid'&&empty(r.changed),'malformed ('+n+'): 23514');}
  const ub=await nw(()=>unbound(tx=>tx`SELECT * FROM api.define_fiscal_period(${S('accountant')},${A.T}::uuid,${tx.json({...pl,review_id:ap.review})},${key('dfp')})`));
  o.unbound=ub.out;ok(ub.out===UNBOUND&&empty(ub.changed),'unbound: 42501');
  // Q06 review r1 SHOULD 1 (tripwire, kept in Q07): every action request is minted at the tenant root: api.request_action (052) proves
  // through api._mint -> api._prove (040) -> iam.current_root_membership (008: scope_kind TENANT). From Q07, 097 (MC04-CL-R03) also binds
  // DefineFiscalPeriod adoption to a grant at the payload entity's current ENTITY scope (next test); PublishChartOfAccounts adoption still
  // relies on the root-only request. This pins that precondition on a fresh entity: even with leaf grants for the requester and both reviewers
  // at its current ENTITY scope, a request there is refused and nothing is written. Re-entry: the change that admits non-root action requests
  // must bind the payload entity to the request scope chain in api.publish_chart_of_accounts (and flip this case) in the same PR.
  const EZ=await entity(A.T),SEZ=uuid();
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${SEZ},${A.T},'ENTITY',${EZ},now()-interval '1 day')`;
  for(const [k,act] of [['accountant','DefineFiscalPeriod'],['accountant','PublishChartOfAccounts'],['rev1','ReviewAction'],['rev2','ReviewAction']])
    await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${uuid()},${A.T},1,now(),now(),${A.m[k]},${act},${SEZ},NULL,NULL,now()-interval '1 minute',NULL,NULL,'ALLOW')`;
  for(const [act,pay] of [['DefineFiscalPeriod',{entity_id:EA2,starts_on:'2029-01-01',ends_on:'2029-01-31'}],
      ['PublishChartOfAccounts',{entity_id:EA2,revision:0,account_definition_ref:uuid(),effective_from:'2029-01-01'}]]){
    const x=await nw(()=>reqAction('accountant',act,pay,SEZ));o['entity_scope_request_'+act]=x.out;
    ok(x.out===AUTH&&empty(x.changed),act+': a request at an ENTITY scope is refused (requests are tenant-root only), nothing written');}
});

await test('MC04-CL-R03',async(o,ok)=>{
  const noWrite=async(label,req,expected=AUTH,k=key('dfp'))=>{
    const result=await nw(()=>define('accountant',req,k));
    o[label]=result;
    ok(result.out===expected&&empty(result.changed),label+': '+expected+' and no writes');
  };
  const ready=async(entity_id,starts_on='2028-01-01',ends_on='2028-01-31')=>{
    const pl={entity_id,starts_on,ends_on};
    const ap=await approved('DefineFiscalPeriod',pl);
    return {...pl,review_id:ap.review};
  };
  const sibling=await entity(A.T),sc=await entityScope(sibling);
  // A real approved request for this sibling. Only EA2 has the grant.
  await noWrite('sibling',await ready(sibling,'2027-12-01','2027-12-31'));
  await noWrite('foreign',await ready(EB),'23503:fiscal_period_entity_unknown');
  const missing=await entity(A.T);
  await noWrite('no_scope',await ready(missing));
  const grant=await grantPeriod('accountant',sc);
  const req=await ready(sibling,'2028-01-02'),k=key('dfp');
  const x=await define('accountant',req,k);
  ok(x.state==='OPEN'&&!x.replayed,'current exact ENTITY opens a period');
  const edge={entity_id:sibling,starts_on:'2028-01-31',ends_on:'2028-02-01'};
  const ap=await approved('DefineFiscalPeriod',edge);
  await noWrite('inclusive_overlap',{...edge,review_id:ap.review},'23P01:fiscal_period_overlap');
  const pending=await ready(sibling,'2028-02-01','2028-02-28');
  await admin`UPDATE iam.authority_grant SET revoked_at=now() WHERE id=${grant}`;
  await noWrite('revoked_replay',req,AUTH,k);
  await noWrite('revoked_before_apply',pending);
  const expired=await entity(A.T),oldScope=await entityScope(expired);
  await grantPeriod('accountant',oldScope);
  const old=await ready(expired);
  await admin`UPDATE iam.scope_registry SET valid_to=now() WHERE id=${oldScope}`;
  await noWrite('expired_scope',old);
});

// Hold only the target lock. Observe the actual restricted writer on
// both sides of expiry using the server clock, then let its statement finish.
await test('MC04-CL-R03-expiry',async(o,ok)=>{
  for(const kind of ['period_grant','period_overlap','table_grant','adoption_grant','adoption_scope']){
    const entity_id=await entity(A.T),scope=await entityScope(entity_id);
    const pl={entity_id,starts_on:'2028-03-01',ends_on:'2028-03-31'};
    const ap=await approved('DefineFiscalPeriod',pl),req={...pl,review_id:ap.review},k=key('dfp');
    // An expired caller must be denied before even learning of an overlap.
    if(kind==='period_overlap')await period(A.T,entity_id,pl.starts_on,pl.ends_on);
    const lock=kind.startsWith('period_')?`fin.fiscal_period:${A.T}:${entity_id}`:`pol.action_request:${A.T}:${ap.request}`;
    const request=async()=>(await admin`SELECT state,row_to_json(r)::text snapshot
      FROM pol.action_request r WHERE id=${ap.request}`)[0];
    const before=await request(),probe=o[kind]={};
    const grant=await grantPeriod('accountant',scope,kind!=='adoption_scope');
    if(kind==='adoption_scope')await admin`UPDATE iam.scope_registry SET valid_to=clock_timestamp()+interval '2 seconds' WHERE id=${scope}`;
    const result=await nw(async()=>{
      let pending;
      await admin.begin(async tx=>{
        if(kind==='table_grant')await tx`LOCK TABLE fin.fiscal_period IN SHARE MODE`;
        else await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lock}::text,0))`;
        pending=refusal(()=>define('accountant',req,k));
        for(let i=0;i<200;i++){
          const [sample]=await tx`SELECT EXISTS (SELECT FROM pg_locks l
              WHERE l.locktype=${kind==='table_grant'?'relation':'advisory'} AND NOT l.granted AND pg_backend_pid()=ANY(pg_blocking_pids(l.pid))) blocked,
              clock_timestamp()<coalesce(g.valid_to,s.valid_to) live
            FROM iam.authority_grant g JOIN iam.scope_registry s ON (s.tenant_id,s.id)=(g.tenant_id,g.scope_id)
            WHERE g.id=${grant}`;
          if(sample.blocked){
            if(!sample.live){probe.blocked_expired=true;break;}
            probe.blocked_live=true;
          }
          await sleep(25);
        }
      });
      return pending;
    });
    const after=await request();
    Object.assign(probe,result,{state:after.state,unchanged:after.snapshot===before.snapshot});
    ok(probe.blocked_live&&probe.blocked_expired,kind+' waited across expiry');
    ok(result.out===AUTH&&empty(result.changed),kind+' denied with no lasting writes');
    ok(probe.unchanged&&after.state==='APPROVED',kind+' retained the complete approved request');
    if(result.out===AUTH&&kind.endsWith('_grant')){
      await grantPeriod('accountant',scope);
      const retry=await define('accountant',req,k),replay=await define('accountant',req,k);
      probe.retry=retry.state==='OPEN'&&!retry.replayed&&replay.replayed&&retry.fiscal_period_id===replay.fiscal_period_id
        &&retry.command_receipt_id===replay.command_receipt_id;
      ok(probe.retry,kind+' original approval and key usable once after renewed authority');
    }
  }
});

// the chart documents: a base chart and a second one that changes account 1100 (its currency)
const CHART_A={schema_version:'b04.chart_of_accounts.r1',chart_key:'demo-chart',scope_id:A.R,accounts:[
  {account_code:'1000',account_kind:'ASSET',currency:null,parent_code:null},{account_code:'1100',account_kind:'ASSET',currency:'XTS',parent_code:'1000'},
  {account_code:'2000',account_kind:'LIABILITY',currency:null,parent_code:null},{account_code:'4000',account_kind:'INCOME',currency:null,parent_code:null}]};
const CHART_B={...CHART_A,chart_key:'demo-chart-b',accounts:[...CHART_A.accounts.map(a=>a.account_code==='1100'?{...a,currency:'XTT'}:a)]};
const CHART_C={...CHART_A,chart_key:'demo-chart-c',accounts:[...CHART_A.accounts,{account_code:'5000',account_kind:'EXPENSE',currency:null,parent_code:null}]};
// C/299 is K-1 HELD (058; recovery owned by B03 S1-E1C/TR-A): the evidence pair is a synthetic fixture written by the database owner (as HW1)
async function seedPair(intent,body){
  const b=Buffer.from(body),h=sha(b),at=new Date(Math.ceil((Date.now()+1)/1000)*1000);
  await sleep(Math.max(0,at.getTime()-Date.now()+20));
  const artifact=uuid(),prov=uuid(),ref=`${A.T}/${artifact}`;
  await admin.begin(async tx=>{
    const occ=uuid(),rcp=uuid();
    const p={scope_id:A.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:intent,quarantined_object_ref:ref,expected_content_hash:h,captured_at:iso(at),source_description:'Synthetic B04 chart of accounts'};
    const [{ph}]=await tx`SELECT ops.flat_evidence_hash(${tx.json(p)}::jsonb) AS ph`;
    await tx`INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES(${occ},${A.T},1,${at},${at},'evidence-test',${rcp},${ph},${P.maker},${new Date(at.getTime()-7200000)},${new Date(at.getTime()-3600000)},'CAPTURED')`;
    await tx`INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
      VALUES(${rcp},${A.T},1,${at},${at},${occ},'RegisterEvidenceArtifact',${rcp},${ph},'RECORDED',${P.maker},${A.R},'0.24r-evidence-pair-design',${uuid()},${tx.json({artifact_id:artifact,content_hash:h,status:'QUARANTINED'})},'[]','{}')`;
    await tx`INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES(${artifact},${A.T},1,${at},${at},${ref},${h},'application/json',${at},'QUARANTINED',${b})`;
    await tx`INSERT INTO ops.artifact_provenance(id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES(${prov},${A.T},${artifact},${A.R},${rcp},'RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT',${intent},${h},'QUARANTINED',${tx.json(p)})`;
    await tx`INSERT INTO ops.artifact_typed_subject(id,tenant_id,provenance_id,rule_definition_intent_id) VALUES(${uuid()},${A.T},${prov},${intent})`;
  });
  return {artifact,hash:h};
}
const chartEvidence=async(doc,version)=>{const body=JSON.stringify(doc),h=sha(Buffer.from(body));
  const it=await as('accountant',tx=>tx`SELECT * FROM api.open_evidence_intent(${S('accountant')},${A.T}::uuid,${tx.json({scope_id:A.R,intent_kind:'RULE_DEFINITION',
    intent_key:'chart-'+uuid().slice(0,8),target_key:'account_definition_ref',version_key:version,target_digest:h,expires_at:future()})}::jsonb,${key('intent')})`.then(one));
  const pr=await seedPair(it.intent_id,body);return {intent:it.intent_id,artifact:pr.artifact,hash:h};};
const reqDef=(who,dk,vk,ev,k=key('cdr'),u=until())=>as(who,tx=>tx`SELECT * FROM api.request_method_definition(${S(who)}::text,${A.T}::uuid,${A.R}::uuid,'account_definition_ref'::text,
  ${dk}::text,${vk}::text,'b04.chart_of_accounts.r1'::text,${ev.artifact}::uuid,${ev.hash}::text,${ev.intent}::uuid,${u}::timestamptz,${k}::text)`.then(one));
const castR=(who,id)=>as(who,tx=>tx`SELECT * FROM api.cast_review(${S(who)},${A.T}::uuid,${id}::uuid,'APPROVE','synthetic chart review')`.then(one));
const regDef=(who,approval,k=key('cdg'),from=new Date())=>as(who,tx=>tx`SELECT * FROM api.register_method_definition(${S(who)}::text,${A.T}::uuid,${A.R}::uuid,
  'account_definition_ref'::text,${approval}::uuid,${from}::timestamptz,NULL::timestamptz,${k}::text)`.then(one));
const chartDefinition=async(doc)=>{const vk=doc.chart_key+'/1';const ev=await chartEvidence(doc,vk);const rq=await reqDef('accountant',doc.chart_key,vk,ev);
  await castR('rev1',rq.request_id);const d=await castR('rev2',rq.request_id);return (await regDef('accountant',d.decision_id)).definition_id;};
let DEF_A,DEF_B,DEF_C;

// OpenEvidenceIntent is OPTIONAL work: the chart evidence needs NORMAL resource mode (the synthetic marker already exists).
await H.normalMode();
await test('F-12',async(o,ok)=>{
  const vk='demo-chart/1';const ev=await chartEvidence(CHART_A,vk);o.intent=Boolean(ev.intent);ok(o.intent,'C/301 opens a RULE_DEFINITION intent for the chart family (DEMO)');
  const k=key('cdr'),u=until();const x=await counted(()=>reqDef('accountant','demo-chart',vk,ev,k,u));o.request=x.r;
  ok(x.r.replayed===false&&x.r.required_reviewers===2&&x.changed['pol.action_request']===1,'C/278 chart request opened, quorum 2 from the policy');
  const [rq]=await admin`SELECT action_key,payload FROM pol.action_request WHERE id=${x.r.request_id}`;o.payload=rq.payload;
  ok(rq.action_key==='RegisterRuleDefinition'&&rq.payload.family_key==='account_definition_ref'&&rq.payload.schema_version==='b04.chart_of_accounts.r1'&&rq.payload.definition_hash===ev.hash,
    'request payload: chart family, pinned schema, server-derived definition hash');
  const y=await counted(()=>reqDef('accountant','demo-chart',vk,ev,k,u));ok(y.r.request_id===x.r.request_id&&y.r.replayed===true&&onlyDecisions(y.changed),'request replay');
  const self=await refusal(()=>castR('accountant',x.r.request_id));o.self_review=self;ok(self.startsWith('42501:')||self.startsWith('23514:'),'the requester cannot review its own chart');
  const d1=await castR('rev1',x.r.request_id);
  const early=await nw(()=>regDef('accountant',d1.decision_id));o.unapproved=early.out;ok(early.out==='23514:review_request_unknown'&&empty(early.changed),'registration before the quorum: 23514');
  const d2=await castR('rev2',x.r.request_id);
  const bad=await nw(()=>regDef('rev1',d2.decision_id));o.reviewer_registers=bad.out;ok(bad.out.startsWith('42501:')&&empty(bad.changed),'only the requester registers');
  const kg=key('cdg'),gf=new Date();const g=await counted(()=>regDef('accountant',d2.decision_id,kg,gf));o.register=g.r;DEF_A=g.r.definition_id;
  ok(g.r.state==='REGISTERED'&&g.r.replayed===false&&g.changed['pol.registered_definition']===1,'chart definition registered');
  const [rd]=await admin`SELECT family_key,schema_version,version_key,approval_id,definition_hash FROM pol.registered_definition WHERE id=${DEF_A}`;o.definition=rd;
  ok(rd.family_key==='account_definition_ref'&&rd.schema_version==='b04.chart_of_accounts.r1'&&rd.version_key===vk&&rd.approval_id===d2.decision_id&&rd.definition_hash===ev.hash,'definition row: family, schema, version, approval, hash');
  const gr=await counted(()=>regDef('accountant',d2.decision_id,kg,gf));ok(gr.r.definition_id===DEF_A&&gr.r.replayed===true&&onlyDecisions(gr.changed),'register replay');
  const again=await nw(()=>regDef('accountant',d2.decision_id));o.consumed=again.out;ok(again.out==='23505:approval_already_consumed'&&empty(again.changed),'a consumed approval is refused');
  // an invalid document is refused at the request
  const dup={...CHART_A,chart_key:'demo-dup',accounts:[...CHART_A.accounts,{account_code:'1000',account_kind:'ASSET',currency:null,parent_code:null}]};
  const ed=await chartEvidence(dup,'demo-dup/1');const dx=await nw(()=>reqDef('accountant','demo-dup','demo-dup/1',ed));o.duplicate=dx.out;
  ok(dx.out==='23514:chart_definition_invalid: duplicate_code:1000'&&empty(dx.changed),'duplicate account code: 23514');
  const cyc={...CHART_A,chart_key:'demo-cyc',accounts:[{account_code:'1000',account_kind:'ASSET',currency:null,parent_code:'1100'},{account_code:'1100',account_kind:'ASSET',currency:null,parent_code:'1000'}]};
  const ec=await chartEvidence(cyc,'demo-cyc/1');const cx=await nw(()=>reqDef('accountant','demo-cyc','demo-cyc/1',ec));o.cycle=cx.out;
  ok(cx.out==='23514:chart_definition_invalid: parent_unknown:1000'&&empty(cx.changed),'a parent cycle (forward parent) is refused');
  const km=await nw(()=>reqDef('accountant','other-key','other-key/1',ev));o.key_mismatch=km.out;ok(km.out==='23514:chart_definition_evidence_mismatch'&&empty(km.changed),'intent of another version: 23514');
  // the owner's direct insert never passes the native-writer guard
  const own=await nw(()=>admin`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from)
    VALUES (${uuid()},${A.T},'account_definition_ref','demo-chart/9',${A.R},'b04.chart_of_accounts.r1',${ev.artifact},${ev.hash},${d2.decision_id},now())`);o.owner_insert=own.out;
  ok(own.out==='42501:chart_definition_requires_the_native_writer'&&empty(own.changed),'direct SQL path refused');
  DEF_B=await chartDefinition(CHART_B);DEF_C=await chartDefinition(CHART_C);ok(Boolean(DEF_B&&DEF_C),'two more chart definitions registered');
});

await test('F-13',async(o,ok)=>{
  const EC=await entity(A.T);
  const pub={entity_id:EC,revision:0,account_definition_ref:DEF_A,effective_from:'2027-01-01'};
  const ap=await approved('PublishChartOfAccounts',pub);const k=key('coa');
  const x=await counted(()=>publish('accountant',{...pub,review_id:ap.review},k));o.first=x.r;o.changed=x.changed;
  ok(x.r.replayed===false&&x.changed['fin.account_plan']===1&&x.changed['fin.account']===4&&x.changed['ops.command_receipt']===1&&x.changed['pol.review_intent_consumption']===1,
    'one plan, four accounts, one receipt, one consumption');
  const [pl]=await admin`SELECT state,entity_id,revision::int rv,account_definition_ref d,effective_from::text ef,review_id FROM fin.account_plan WHERE id=${x.r.account_plan_id}`;o.plan=pl;
  ok(pl&&pl.state==='PUBLISHED'&&pl.entity_id===EC&&pl.rv===0&&pl.d===DEF_A&&pl.ef==='2027-01-01'&&pl.review_id===ap.review,'plan row: entity, revision 0, definition, review');
  o.accounts=(await admin`SELECT account_code||':'||account_kind||':'||coalesce(currency,'-')||':'||state||':'||(synthetic_marker_id=${MK}) a FROM fin.account WHERE entity_id=${EC} ORDER BY 1`).map(r=>r.a);
  ok(JSON.stringify(o.accounts)===JSON.stringify(['1000:ASSET:-:ACTIVE:true','1100:ASSET:XTS:ACTIVE:true','2000:LIABILITY:-:ACTIVE:true','4000:INCOME:-:ACTIVE:true']),'accounts of the chart, ACTIVE, marker-bound');
  const [rc]=await admin`SELECT action_key,state,request_ref,jsonb_array_length(effect_refs)::int n FROM ops.command_receipt WHERE id=${x.r.command_receipt_id}`;o.receipt=rc;
  ok(rc.action_key==='PublishChartOfAccounts'&&rc.state==='COMMITTED'&&rc.request_ref===ap.request&&rc.n===5,'COMMITTED receipt: the plan and the four accounts');
  const y=await counted(()=>publish('accountant',{...pub,review_id:ap.review},k));ok(y.r.account_plan_id===x.r.account_plan_id&&y.r.replayed===true&&onlyDecisions(y.changed),'replay');
  // revision 1 of another chart that only adds account 5000
  const p1={entity_id:EC,revision:1,account_definition_ref:DEF_C,effective_from:'2027-02-01'};const a1=await approved('PublishChartOfAccounts',p1);
  const r1=await counted(()=>publish('accountant',{...p1,review_id:a1.review}));o.revision1=r1.changed;
  ok(r1.changed['fin.account_plan']===1&&r1.changed['fin.account']===1,'next revision: one plan, only the new account');
  // refusals, each writing nothing
  const p2={entity_id:EC,revision:2,account_definition_ref:DEF_B,effective_from:'2027-03-01'};const a2=await approved('PublishChartOfAccounts',p2);
  const ch=await nw(()=>publish('accountant',{...p2,review_id:a2.review}));o.changes_account=ch.out;
  ok(ch.out==='23514:chart_revision_changes_account: 1100'&&empty(ch.changed),'a revision never changes an existing account');
  const p3={entity_id:EC,revision:0,account_definition_ref:DEF_A,effective_from:'2027-03-01'};const a3=await approved('PublishChartOfAccounts',p3);
  const st=await nw(()=>publish('accountant',{...p3,review_id:a3.review}));o.stale=st.out;ok(st.out==='23514:chart_revision_not_next'&&empty(st.changed),'stale revision: 23514');
  const dm=await nw(()=>publish('accountant',{...p3,revision:2,review_id:a3.review}));o.digest_mismatch=dm.out;
  ok(dm.out==='23514:adopt_effect_digest_mismatch'&&empty(dm.changed),'not the approved publication: 23514');
  const [appr]=await admin`SELECT id FROM pol.registered_definition WHERE tenant_id=${A.T} AND family_key='APPROVAL' LIMIT 1`;
  const p4={entity_id:EC,revision:2,account_definition_ref:appr.id,effective_from:'2027-03-01'};const a4=await approved('PublishChartOfAccounts',p4);
  const nc=await nw(()=>publish('accountant',{...p4,review_id:a4.review}));o.not_a_chart=nc.out;ok(nc.out==='23514:account_definition_not_a_chart'&&empty(nc.changed),'a non-chart definition: 23514');
  const p5={entity_id:EC,revision:2,account_definition_ref:uuid(),effective_from:'2027-03-01'};const a5=await approved('PublishChartOfAccounts',p5);
  const ud=await nw(()=>publish('accountant',{...p5,review_id:a5.review}));o.unknown_definition=ud.out;ok(ud.out==='23503:account_definition_unknown'&&empty(ud.changed),'unknown definition: 23503');
  const other=await nw(()=>publish('acct2',{...p5,review_id:a5.review}));o.other_adopter=other.out;ok(other.out.startsWith('42501:')||other.out.startsWith('23503:'),'another accountant: refused');
  for(const [n,req] of [['string_revision',{...pub,revision:'0',review_id:ap.review}],['extra_key',{...pub,review_id:ap.review,lines:[]}],['bad_date',{...pub,effective_from:'2027-13-01',review_id:ap.review}]]){
    const r=await nw(()=>publish('accountant',req));o['invalid_'+n]=r.out;ok(r.out==='23514:publish_chart_of_accounts_request_invalid'&&empty(r.changed),'malformed ('+n+'): 23514');}
  const ub=await nw(()=>unbound(tx=>tx`SELECT * FROM api.publish_chart_of_accounts(${S('accountant')},${A.T}::uuid,${tx.json({...pub,review_id:ap.review})},${key('coa')})`));
  o.unbound=ub.out;ok(ub.out===UNBOUND&&empty(ub.changed),'unbound: 42501');
});

await test('F-14',async(o,ok)=>{
  o.k1=(await admin`SELECT action_key||':'||subject_kind||':'||handler||':'||handler_migration||':'||state AS r FROM iam.grantable_action WHERE action_key IN ('DefineFiscalPeriod','PublishChartOfAccounts') ORDER BY 1`).map(r=>r.r);
  ok(JSON.stringify(o.k1)===JSON.stringify(['DefineFiscalPeriod:NONMONETARY:define_fiscal_period:067:SUPPORTED','PublishChartOfAccounts:NONMONETARY:publish_chart_of_accounts:067:SUPPORTED']),'K-1 rows SUPPORTED at 067');
  o.k5=(await admin`SELECT action_key||':'||work_class||':'||handlers::text AS r FROM sas.action_work_class WHERE action_key IN ('DefineFiscalPeriod','PublishChartOfAccounts') ORDER BY 1`).map(r=>r.r);
  ok(JSON.stringify(o.k5)===JSON.stringify(['DefineFiscalPeriod:MANDATORY:{define_fiscal_period}','PublishChartOfAccounts:MANDATORY:{publish_chart_of_accounts}']),'K-5 rows MANDATORY');
  o.acl=(await admin`SELECT p.oid::regprocedure::text f, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, p.prosecdef def, pg_get_userbyid(p.proowner) owner,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p
    WHERE p.oid IN ('api.define_fiscal_period(text,uuid,jsonb,text)'::regprocedure,'api.publish_chart_of_accounts(text,uuid,jsonb,text)'::regprocedure,
      'api.request_method_definition(text,uuid,uuid,text,text,text,text,uuid,text,uuid,timestamptz,text)'::regprocedure,
      'api.register_method_definition(text,uuid,uuid,text,uuid,timestamptz,timestamptz,text)'::regprocedure) ORDER BY 1`);
  ok(o.acl.length===4&&o.acl.every(x=>x.app&&x.def&&x.owner==='c10_definer'&&!x.pub),'writers and the 065 typed overloads: app-executable definer functions, no PUBLIC');
  // no further overload of the two K-5 RegisterRuleDefinition handler names (the B02 capability suite pins their count)
  o.handlers=(await admin`SELECT p.proname, count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
    AND p.proname IN ('request_method_definition','register_method_definition') GROUP BY 1 ORDER BY 1`).map(r=>r.proname+':'+r.n);
  ok(JSON.stringify(o.handlers)===JSON.stringify(['register_method_definition:2','request_method_definition:2']),'no new overload of the C/278 handlers');
  o.helpers=(await admin`SELECT p.oid::regprocedure::text f, p.prosecdef def, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_definer',p.oid,'EXECUTE') definer FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='fin' AND p.proname IN ('_request_chart_definition','_register_chart_definition') ORDER BY 1`);
  ok(o.helpers.length===2&&o.helpers.every(x=>!x.def&&!x.app&&x.definer),'the private chart producers: invoker, definer-only');
  const [proof]=await admin`SELECT p.prosecdef def, has_function_privilege('c10_definer',p.oid,'EXECUTE') definer,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader
    FROM pg_proc p WHERE p.oid=to_regprocedure('fin._prove_fiscal_period_authority(text,uuid,uuid,uuid,uuid,uuid)')`;
  ok(proof?.definer&&!proof.def&&!proof.app&&!proof.reader,'private fiscal proof is invoker-only with no client EXECUTE');
  o.check=(await admin`SELECT has_function_privilege('c10_app_writer','fin.chart_definition_violation(jsonb)','EXECUTE') app,
    has_function_privilege('c10_definer','fin.chart_definition_violation(jsonb)','EXECUTE') def`)[0];
  ok(!o.check.app&&o.check.def,'the chart document check: definer-only');
  // the B02 isolation guard pins: no api function body matches ILIKE '%synthetic_isolation_marker%' (the '_' wildcards match spaces too)
  o.marker_text=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='api' AND p.prosrc ILIKE '%synthetic_isolation_marker%'`)[0].n;
  ok(o.marker_text===0,'no api function names the marker table (B02 isolation guard)');
});
notRun('F-09','PostJournal and ReverseJournal are HELD (Q-2 routes ruled 2026-12-11, not admitted). Since 113 the private SUBLEDGER engine api._post_native_journal exists and tests/b04-eng-journal-postgres.mjs (receipt key b04_ej_postgres) proves its committed balanced posting, same-slot replay, changed-basis conflict, reversal by link and dead-marker refusal; it has no command, so through a public writer: G4 injected failure inside a writer, same-key replay, changed-payload conflict, wrong tenant, no grant at the writer, the C024 negatives (understated / overstated amount, wrong currency, forged / foreign / reused approval) and pg_dump restore equivalence of posted journals (C006) are proven with the first journal producer.',
  ['B04 admission: the Q-2 journal routes (the private api._post_native_journal engine is admitted at 113 for subledger writers; manual PostJournal bound to an approved pol.action_request) over a native fiscal period and chart version (Q-1(b))','first owning journal writer (SLICE_PLAN S3 RecognizeReceivable or S7 invoice posting) with its K-3 handover opening FIN_JOURNAL on 058']);

await finish('b04_s1_postgres');
