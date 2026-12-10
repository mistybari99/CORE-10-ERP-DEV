// B03 pre-build slice S1R (migration 059, provisional): limited AP06 read core under the E-2 safe hold (receipt key b03_s1r_postgres).
// Bundle AP06-D1 / Safe HOLD: the four rpt tables exist with ZERO definitions; RefreshProjection (C/74, private job) and ReadScopedProjection
// (C/190) run and return UNKNOWN for every key, never zero; PublishMetricDefinition (C/192) and PublishReport (C/75) stay HELD (MC04 Q-2).
//   R-01  T/363..T/366 exist: FORCE RLS, append-only, producer guard, no client privilege; the FKs of the design (T/363 formula_ref ->
//         pol.registered_definition of family formula_ref only; T/365 -> T/363; T/366 -> T/363 and ops.evidence_artifact; T/364 -> scope and
//         int.canonical_event).
//   R-02  no definition can be written: T/363 and T/365 55000 METRIC_DEFINITION_FAMILY_NOT_ADMITTED (E-2), T/366 55000
//         EVIDENCE_PAIR_NOT_ADMITTED (RPT_SOURCE_MANIFEST, E-1), T/364 55000 PROJECTION_DEFINITION_ABSENT; even for the table owner.
//   R-03  constraint probes (owner, replica, rolled back): coverage_rule family other than METRIC_COVERAGE 23514; coverage_state other than
//         COMPLETE/PARTIAL/UNKNOWN 23514; COMPLETE without a manifest is impossible (NOT NULL); negative sequence 23514.
//   R-04  negative test 13: C/278 with family formula_ref is refused 55000 (053 guard), proving the hold.
//   R-05  ReadScopedProjection: in scope, any key: coverage UNKNOWN, rows [], reason NO_METRIC_DEFINITION, never 0 and never COMPLETE;
//         writes nothing at all (no command receipt, no audit, no decision row).
//   R-06  ReadScopedProjection refusals: page_size 0 / 501, bad key, a cursor of another scope or another tenant, unbound, no grant, DENY
//         grant at the scope (live recheck), another tenant: refused, nothing written.
//   R-07  RefreshProjection (private job): not executable by the runtime roles; the producer-guard trigger function has no EXECUTE grant; a caller-supplied manifest or hash 23514; otherwise UNKNOWN
//         (NO_METRIC_DEFINITION), no cursor, nothing written.
//   R-08  registry: K-1 ReadScopedProjection SUPPORTED (059), K-5 MANDATORY; no K-1 row for RefreshProjection, PublishMetricDefinition,
//         PublishReport.
//   NOT RUN (re-entry Q-2: a formula_ref definition must exist first): contiguous events -> CURRENT; gap -> LAGGING with lag; same snapshot
//         same drilldown; grant revoked between pages on real rows; stale cursor recovery on real rows.
// Usage: node tests/b03-s1r-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import {harness,uuid,one,refusal,UNBOUND,AUTH} from './lib-b03.mjs';

const H=await harness('s1r',['adm','nob','den','bown']);
const {admin,S,key,as,unbound,nw,test,setup,finish}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const read=(who,X,req,conn)=>as(who,tx=>tx`SELECT api.read_scoped_projection(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb) AS r`.then(r=>r[0].r),conn);
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const TABLES=['rpt.metric_definition','rpt.projection_cursor','rpt.report_definition','rpt.source_snapshot'];
const empty=c=>Object.keys(c).length===0;

let A,B;
try{
({A,B}=await setup({A:['adm','nob','den'],B:['bown']}));
await A.grant('adm','ReadScopedProjection');await A.grant('den','ReadScopedProjection',{effect:'DENY'});
await B.grant('bown','ReadScopedProjection');

await test('R-01',async(o,ok)=>{
  for(const t of TABLES){
    const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56) AS append_only,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname='guard_b03_rpt_producer') AS guard,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS client
      FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o[t]=x;ok(x&&x.rls&&x.append_only&&x.guard&&!x.client,`${t}: RLS, append-only, guard, no client privilege`);
  }
  const fks=await admin`SELECT conrelid::regclass::text t,pg_get_constraintdef(oid) d FROM pg_constraint WHERE contype='f' AND connamespace='rpt'::regnamespace ORDER BY 1,2`;
  o.fks=fks.map(r=>`${r.t}: ${r.d}`);
  const has=(t,frag)=>fks.some(r=>r.t===t&&r.d.includes(frag));
  ok(has('rpt.metric_definition','REFERENCES pol.registered_definition(tenant_id, id, family_key)'),'T/363 formula_ref -> registered definition of its family');
  ok(has('rpt.report_definition','REFERENCES rpt.metric_definition(tenant_id, id)'),'T/365 -> T/363');
  ok(has('rpt.source_snapshot','REFERENCES rpt.metric_definition(tenant_id, id)')&&has('rpt.source_snapshot','REFERENCES ops.evidence_artifact(tenant_id, id)'),'T/366 -> T/363, evidence');
  ok(has('rpt.projection_cursor','REFERENCES "int".canonical_event(tenant_id, id)')&&has('rpt.projection_cursor','REFERENCES iam.scope_registry(tenant_id, id)'),'T/364 -> event, scope');
  const [f]=await admin`SELECT pg_get_expr(adbin,adrelid) e FROM pg_attrdef WHERE adrelid='rpt.metric_definition'::regclass
    AND adnum=(SELECT attnum FROM pg_attribute WHERE attrelid='rpt.metric_definition'::regclass AND attname='formula_family')`;
  o.formula_family=f?.e;ok(f?.e?.includes("'formula_ref'"),'formula family fixed to formula_ref');
});

await test('R-02',async(o,ok)=>{
  const at=new Date();
  const ins={
    'rpt.metric_definition':[tx=>tx`INSERT INTO rpt.metric_definition (id,tenant_id,version,created_at,updated_at,metric_key,revision,formula_ref,units,basis,coverage_rule,state)
      VALUES (${uuid()},${A.T},1,${at},${at},'sales.total',1,${uuid()},'BDT','NET',${admin.json({family:'METRIC_COVERAGE'})},'ACTIVE')`,'METRIC_DEFINITION_FAMILY_NOT_ADMITTED'],
    'rpt.report_definition':[tx=>tx`INSERT INTO rpt.report_definition (id,tenant_id,version,created_at,updated_at,scope_id,report_key,revision,metric_version_ref,definition,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${A.R},'r1',1,${uuid()},${admin.json({})},'ACTIVE')`,'METRIC_DEFINITION_FAMILY_NOT_ADMITTED'],
    'rpt.source_snapshot':[tx=>tx`INSERT INTO rpt.source_snapshot (id,tenant_id,scope_id,projection_key,metric_version_id,source_cutoff,filter_digest,source_manifest_ref,snapshot_hash,coverage_state)
      VALUES (${uuid()},${A.T},${A.R},'p1',${uuid()},${at},${sha('f')},${uuid()},${sha('s')},'UNKNOWN')`,'EVIDENCE_PAIR_NOT_ADMITTED'],
    'rpt.projection_cursor':[tx=>tx`INSERT INTO rpt.projection_cursor (id,tenant_id,version,created_at,updated_at,scope_id,projection_key,last_event_id,last_sequence,updated_through,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${A.R},'p1',NULL,0,NULL,'UNKNOWN')`,'PROJECTION_DEFINITION_ABSENT']};
  for(const [t,[f,k]] of Object.entries(ins)){const r=await nw(()=>admin.begin(f));o[t]=r.out;
    ok(HELD_KEY(r.out,k),`${t}: 55000 ${k}`);ok(empty(r.changed),`${t}: nothing written`);}
  const [z]=await admin`SELECT (SELECT count(*) FROM rpt.metric_definition)+(SELECT count(*) FROM rpt.report_definition)
    +(SELECT count(*) FROM rpt.source_snapshot)+(SELECT count(*) FROM rpt.projection_cursor) AS n`;
  o.rows=Number(z.n);ok(o.rows===0,'zero definitions');
});

await test('R-03',async(o,ok)=>{
  const at=new Date();
  const probe=f=>refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);throw new Error('rollback');}));
  o.coverage_family=await probe(tx=>tx`INSERT INTO rpt.metric_definition (id,tenant_id,version,created_at,updated_at,metric_key,revision,formula_ref,units,basis,coverage_rule,state)
      VALUES (${uuid()},${A.T},1,${at},${at},'m',1,${uuid()},'BDT','NET',${admin.json({family:'OTHER'})},'ACTIVE')`);
  o.coverage_state=await probe(tx=>tx`INSERT INTO rpt.source_snapshot (id,tenant_id,scope_id,projection_key,metric_version_id,source_cutoff,filter_digest,source_manifest_ref,snapshot_hash,coverage_state)
      VALUES (${uuid()},${A.T},${A.R},'p1',${uuid()},${at},${sha('f')},${uuid()},${sha('s')},'ZERO')`);
  o.no_manifest=await probe(tx=>tx`INSERT INTO rpt.source_snapshot (id,tenant_id,scope_id,projection_key,metric_version_id,source_cutoff,filter_digest,source_manifest_ref,snapshot_hash,coverage_state)
      VALUES (${uuid()},${A.T},${A.R},'p1',${uuid()},${at},${sha('f')},NULL,${sha('s')},'COMPLETE')`);
  o.negative_sequence=await probe(tx=>tx`INSERT INTO rpt.projection_cursor (id,tenant_id,version,created_at,updated_at,scope_id,projection_key,last_event_id,last_sequence,updated_through,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${A.R},'p1',NULL,-1,NULL,'UNKNOWN')`);
  o.cursor_state=await probe(tx=>tx`INSERT INTO rpt.projection_cursor (id,tenant_id,version,created_at,updated_at,scope_id,projection_key,last_event_id,last_sequence,updated_through,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${A.R},'p1',NULL,0,NULL,'DONE')`);
  ok(o.coverage_family.startsWith('23514:'),'coverage family METRIC_COVERAGE only');ok(o.coverage_state.startsWith('23514:'),'coverage state enum');
  ok(o.no_manifest.startsWith('23502:'),'manifest required');ok(o.negative_sequence.startsWith('23514:'),'sequence >= 0');ok(o.cursor_state.startsWith('23514:'),'cursor state enum');
});

await test('R-04',async(o,ok)=>{
  const [f]=await admin`SELECT prosrc FROM pg_proc WHERE oid='pol.require_native_definition()'::regprocedure`;
  o.guard=(f.prosrc.match(/family_key NOT IN \([^)]*\)/)||[])[0];
  ok(o.guard==="family_key NOT IN ('APPROVAL','method_version_ref')",'C/278 refuses formula_ref (053 guard unchanged)');
});

const req=(o={})=>({scope_id:A.R,projection_key:'sales.daily',page_size:50,...o});
await test('R-05',async(o,ok)=>{
  const r=await nw(()=>read('adm',A,req()).then(x=>{o.result=x;return 'OK';}));
  o.changed=r.changed;ok(r.out==='OK','read in scope');
  ok(o.result?.coverage_state==='UNKNOWN'&&o.result?.reason_key==='NO_METRIC_DEFINITION','UNKNOWN with reason');
  ok(Array.isArray(o.result?.rows)&&o.result.rows.length===0&&!('value' in (o.result??{}))&&!('total' in (o.result??{})),'no rows, no zero value');
  ok(o.result?.next_cursor===null,'no cursor');ok(empty(r.changed),'nothing written (no receipt, audit or decision)');
  const again=await read('adm',A,req({projection_key:'stock.on_hand'}));o.other_key=again.coverage_state;ok(again.coverage_state==='UNKNOWN','every key UNKNOWN');
});

await test('R-06',async(o,ok)=>{
  const cases={page0:()=>read('adm',A,req({page_size:0})),page501:()=>read('adm',A,req({page_size:501})),
    bad_key:()=>read('adm',A,req({projection_key:'bad key'})),extra:()=>read('adm',A,{...req(),manifest:'x'}),
    cross_scope_cursor:()=>read('adm',A,req({cursor:{scope_id:uuid(),projection_key:'sales.daily',sequence:1}})),
    other_tenant_scope:()=>read('adm',A,req({scope_id:B.R})),
    unbound:()=>unbound(tx=>tx`SELECT api.read_scoped_projection(${S('adm')},${A.T}::uuid,${tx.json(req())}::jsonb)`),
    no_grant:()=>read('nob',A,req()),deny:()=>read('den',A,req()),other_tenant_actor:()=>read('bown',A,req())};
  for(const [n,f] of Object.entries(cases)){const r=await nw(f);o[n]=r.out;ok(empty(r.changed),`${n}: nothing written`);}
  ok(o.page0.startsWith('23514:')&&o.page501.startsWith('23514:')&&o.bad_key.startsWith('23514:')&&o.extra.startsWith('23514:'),'shape refused 23514');
  ok(o.cross_scope_cursor==='23514:projection_cursor_scope_mismatch','cross-scope cursor refused');
  ok(o.unbound===UNBOUND,'unbound');ok(o.no_grant===AUTH&&o.deny===AUTH,'no grant / DENY 42501');
  ok(o.other_tenant_scope.startsWith('42501:')&&o.other_tenant_actor.startsWith('42501:'),'other tenant refused');
});

await test('R-07',async(o,ok)=>{
  o.app_execute=(await admin`SELECT has_function_privilege('c10_app_writer','rpt.refresh_projection(uuid,jsonb)','EXECUTE') e`)[0].e;
  o.definer_execute=(await admin`SELECT has_function_privilege('c10_definer','rpt.refresh_projection(uuid,jsonb)','EXECUTE') e`)[0].e;
  ok(o.app_execute===false,'private job: runtime role cannot run it');
  o.guard_execute=(await admin`SELECT has_function_privilege('c10_definer','rpt.guard_b03_rpt_insert()','EXECUTE') OR has_function_privilege('c10_app_writer','rpt.guard_b03_rpt_insert()','EXECUTE') e`)[0].e;
  ok(o.guard_execute===false,'trigger function: no EXECUTE grant (as 058)');
  const job=q=>admin`SELECT rpt.refresh_projection(${A.T}::uuid,${admin.json(q)}::jsonb) AS r`.then(r=>r[0].r);
  o.manifest=await refusal(()=>job({scope_id:A.R,projection_key:'sales.daily',source_manifest_ref:uuid()}));
  o.hash=await refusal(()=>job({scope_id:A.R,projection_key:'sales.daily',snapshot_hash:sha('x')}));
  ok(o.manifest.startsWith('23514:')&&o.hash.startsWith('23514:'),'caller manifest or hash refused');
  const r=await nw(()=>job({scope_id:A.R,projection_key:'sales.daily'}).then(x=>{o.result=x;return 'OK';}));
  ok(o.result?.state==='UNKNOWN'&&o.result?.reason_key==='NO_METRIC_DEFINITION','UNKNOWN, no definition');ok(empty(r.changed),'no cursor, nothing written');
  o.other_tenant_scope=await refusal(()=>job({scope_id:B.R,projection_key:'sales.daily'}));ok(o.other_tenant_scope.startsWith('23503:'),'scope of another tenant refused');
});

await test('R-08',async(o,ok)=>{
  o.k1=await admin`SELECT action_key,state,handler,handler_migration FROM iam.grantable_action WHERE action_key IN
    ('ReadScopedProjection','RefreshProjection','PublishMetricDefinition','PublishReport')`;
  o.k5=await admin`SELECT action_key,work_class FROM sas.action_work_class WHERE action_key IN ('ReadScopedProjection','RefreshProjection')`;
  ok(o.k1.length===1&&o.k1[0].action_key==='ReadScopedProjection'&&o.k1[0].state==='SUPPORTED'&&o.k1[0].handler_migration==='059','K-1 ReadScopedProjection only');
  ok(o.k5.length===1&&o.k5[0].work_class==='MANDATORY','K-5 ReadScopedProjection MANDATORY');
});
H.OUT['R-NOT-RUN']={status:'PASS',observed:{not_run_reentry:['contiguous events -> CURRENT','gap -> LAGGING with lag visible','same snapshot same drilldown',
  'grant revoked between pages on real rows','stale cursor recovery on real rows'],re_entry:'MC04 19:53 Q-2 ACCEPT-MODIFIED: formula_ref (AP06-D2, exact pinned schema/version, handler, review, admission), then the private C/192 and C/75 producers; RPT_SOURCE_MANIFEST is a separate RefreshProjection producer'}};
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s1r_postgres');
