// B03 pre-build slice S1R (migration 059, provisional): limited AP06 read core under the E-2 safe hold (receipt key b03_s1r_postgres).
// Bundle AP06-D1 / Safe HOLD: the four rpt tables exist with ZERO definitions; RefreshProjection (C/74, private job) and ReadScopedProjection
// (C/190) run and return UNKNOWN for every key, never zero; PublishMetricDefinition (C/192) and PublishReport (C/75) stay HELD (MC04 Q-2).
//   R-01  T/363..T/366 exist: FORCE RLS, append-only, producer guard, no client privilege; the FKs of the design (T/363 formula_ref ->
//         pol.registered_definition of family formula_ref only; T/365 -> T/363; T/366 -> T/363 and ops.evidence_artifact; T/364 -> scope and
//         int.canonical_event).
//   R-02  no definition can be written: T/363 and T/365 55000 METRIC_DEFINITION_FAMILY_NOT_ADMITTED (E-2), T/366 55000
//         EVIDENCE_PAIR_NOT_ADMITTED (RPT_SOURCE_MANIFEST, E-1), T/364 55000 PROJECTION_DEFINITION_ABSENT; even for the table owner. The
//         hold is also physical: with triggers bypassed (replica role) a valid row violates the CHECK <table>_unadmitted (23514).
//   R-03  constraint probes (owner, replica, rolled back), each by its exact constraint name: coverage_rule family other than METRIC_COVERAGE;
//         coverage_state other than COMPLETE/PARTIAL/UNKNOWN; COMPLETE without a manifest is impossible (NOT NULL); negative sequence; cursor state.
//   R-04  negative test 13: a formula_ref registered definition is refused 55000 by the 053 guard (an actual insert as the table owner).
//   R-00  outside a live synthetic isolation context ReadScopedProjection is HELD before authority (SYNTHETIC_CONTEXT_REQUIRED; MC04 A5:
//         an action whose only answer is UNKNOWN is not opened to real tenants), with or without a grant; nothing written.
//   R-05  ReadScopedProjection: in scope, any key: coverage UNKNOWN, rows [], reason NO_METRIC_DEFINITION, never 0 and never COMPLETE;
//         writes nothing at all (no command receipt, no audit, no decision row).
//   R-06  ReadScopedProjection refusals: page_size 0 / 501, bad key, a cursor of another scope or of another tenant's scope, a cursor with
//         extra keys or a negative or fractional sequence, unbound, no grant (DETAIL NO_CURRENT_GRANT), DENY grant at the scope (DETAIL
//         DENY_FACT), a grant revoked between two calls (live recheck), another tenant: refused, nothing written.
//   R-07  RefreshProjection (private job): not executable by the runtime roles; the producer-guard trigger function has no EXECUTE grant; a caller-supplied manifest or hash 23514; a negative or
//         fractional target_cursor 23514; otherwise UNKNOWN (NO_METRIC_DEFINITION), no cursor, nothing written. Run as c10_definer (its only
//         intended caller, no tenant context) it still sees a report definition and is HELD (the hold does not depend on the caller's RLS context).
//   R-08  registry: K-1 ReadScopedProjection SUPPORTED (059), K-5 MANDATORY; no K-1 row for RefreshProjection, PublishMetricDefinition,
//         PublishReport; every K-1 / K-5 row with handler_migration 059 pinned exactly (no stray row).
//   NOT RUN (re-entry Q-2: a formula_ref definition must exist first): contiguous events -> CURRENT; gap -> LAGGING with lag; same snapshot
//         same drilldown; grant revoked between pages on real rows; stale cursor recovery on real rows.
//   [069 HW5, MC04 final ruling TR-03] the producers exist now (synthetic only): R-01 the cursor updates in place (monotonic guard);
//         R-02 owner inserts 55000 <TABLE>_NATIVE_ONLY and the _unadmitted CHECKs are retired; R-04 formula_ref is a native typed family
//         (42501 outside C/278); R-07 the private job is a status job (UNKNOWN NO_SNAPSHOT); R-08 K-1 adds the three 069 producers,
//         K-5 RefreshProjection MANDATORY. The NOT RUN rows below are proven on real synthetic rows by b03-hw5 (HW5-05, HW5-06).
// Usage: node tests/b03-s1r-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import {harness,uuid,one,refusal,UNBOUND,AUTH} from './lib-b03.mjs';

const H=await harness('s1r',['adm','nob','den','rvk','bown']);
const {admin,S,key,as,unbound,nw,test,setup,finish}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const read=(who,X,req,conn)=>as(who,tx=>tx`SELECT api.read_scoped_projection(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb) AS r`.then(r=>r[0].r),conn);
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const TABLES=['rpt.metric_definition','rpt.projection_cursor','rpt.report_definition','rpt.source_snapshot'];
const empty=c=>Object.keys(c).length===0;
const detail=async f=>{try{await f();return 'OK';}catch(e){return `${e.code}:${e.message}|${e.detail??''}`;}};
const VALID={  // one valid row per table (all other constraints satisfied), for the physical-hold probe
  'rpt.metric_definition':(tx,A,at)=>tx`INSERT INTO rpt.metric_definition (id,tenant_id,version,created_at,updated_at,metric_key,revision,formula_ref,units,basis,coverage_rule,state)
    VALUES (${uuid()},${A.T},1,${at},${at},'m',1,${uuid()},'BDT','NET',${tx.json({family:'METRIC_COVERAGE'})},'ACTIVE')`,
  'rpt.report_definition':(tx,A,at)=>tx`INSERT INTO rpt.report_definition (id,tenant_id,version,created_at,updated_at,scope_id,report_key,revision,metric_version_ref,definition,state)
    VALUES (${uuid()},${A.T},1,${at},${at},${A.R},'sales.daily',1,${uuid()},${tx.json({})},'ACTIVE')`,
  'rpt.source_snapshot':(tx,A,at)=>tx`INSERT INTO rpt.source_snapshot (id,tenant_id,scope_id,projection_key,metric_version_id,source_cutoff,filter_digest,source_manifest_ref,snapshot_hash,coverage_state)
    VALUES (${uuid()},${A.T},${A.R},'p1',${uuid()},${at},${sha('f')},${uuid()},${sha('s')},'UNKNOWN')`,
  'rpt.projection_cursor':(tx,A,at)=>tx`INSERT INTO rpt.projection_cursor (id,tenant_id,version,created_at,updated_at,scope_id,projection_key,last_event_id,last_sequence,updated_through,state)
    VALUES (${uuid()},${A.T},1,${at},${at},${A.R},'p1',NULL,0,NULL,'UNKNOWN')`};

let A,B;
try{
({A,B}=await setup({A:['adm','nob','den','rvk'],B:['bown']}));
await A.grant('adm','ReadScopedProjection');await A.grant('den','ReadScopedProjection',{effect:'DENY'});
await B.grant('bown','ReadScopedProjection');

const req=(o={})=>({scope_id:A.R,projection_key:'sales.daily',page_size:50,...o});
await test('R-00',async(o,ok)=>{
  o.no_marker=(await admin`SELECT sas.live_synthetic_marker() IS NULL AS n`)[0].n;ok(o.no_marker===true,'no live synthetic marker yet');
  for(const who of ['adm','nob']){const r=await nw(()=>read(who,A,req()));o[who]=r.out;
    ok(HELD_KEY(r.out,'SYNTHETIC_CONTEXT_REQUIRED'),`${who}: held outside the synthetic context, before authority`);ok(empty(r.changed),`${who}: nothing written`);}
});
const mode=await H.normalMode();H.OUT.setup_mode={status:mode.marker?'PASS':'FAIL',observed:{marker:!!mode.marker}};

await test('R-01',async(o,ok)=>{
  for(const t of TABLES){
    const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56) AS append_only,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname='guard_b03_rpt_producer') AS guard,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        OR has_table_privilege('public',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS client
      FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    if(t==='rpt.projection_cursor'){  // [069 HW5] the cursor advances in place through the native C/74 writer only: DELETE/TRUNCATE refused, UPDATE guarded (monotonic)
      const [c]=await admin`SELECT EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=${t}::regclass AND NOT g.tgisinternal AND (g.tgtype&40)=40) AS no_delete,
        EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=${t}::regclass AND g.tgname='guard_projection_cursor_update' AND (g.tgtype&16)=16) AS update_guard`;
      o[t]={...x,...c};ok(x&&x.rls&&c.no_delete&&c.update_guard&&x.guard&&!x.client,`${t}: RLS, no delete, guarded monotonic update, guard, no client privilege`);continue;}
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
      VALUES (${uuid()},${A.T},1,${at},${at},'sales.total',1,${uuid()},'BDT','NET',${admin.json({family:'METRIC_COVERAGE'})},'ACTIVE')`,'METRIC_DEFINITION_NATIVE_ONLY'],
    'rpt.report_definition':[tx=>tx`INSERT INTO rpt.report_definition (id,tenant_id,version,created_at,updated_at,scope_id,report_key,revision,metric_version_ref,definition,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${A.R},'r1',1,${uuid()},${admin.json({})},'ACTIVE')`,'REPORT_DEFINITION_NATIVE_ONLY'],
    'rpt.source_snapshot':[tx=>tx`INSERT INTO rpt.source_snapshot (id,tenant_id,scope_id,projection_key,metric_version_id,source_cutoff,filter_digest,source_manifest_ref,snapshot_hash,coverage_state)
      VALUES (${uuid()},${A.T},${A.R},'p1',${uuid()},${at},${sha('f')},${uuid()},${sha('s')},'UNKNOWN')`,'SOURCE_SNAPSHOT_NATIVE_ONLY'],
    'rpt.projection_cursor':[tx=>tx`INSERT INTO rpt.projection_cursor (id,tenant_id,version,created_at,updated_at,scope_id,projection_key,last_event_id,last_sequence,updated_through,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${A.R},'p1',NULL,0,NULL,'UNKNOWN')`,'PROJECTION_CURSOR_NATIVE_ONLY']};
  for(const [t,[f,k]] of Object.entries(ins)){const r=await nw(()=>admin.begin(f));o[t]=r.out;
    ok(HELD_KEY(r.out,k),`${t}: 55000 ${k}`);ok(empty(r.changed),`${t}: nothing written`);}
  // [069 HW5] the E-2 physical holds (CHECK <table>_unadmitted) are retired: the native writers exist (MC04 final ruling TR-03, synthetic only)
  const uc=await admin`SELECT conname FROM pg_constraint WHERE connamespace='rpt'::regnamespace AND conname LIKE '%\_unadmitted' ORDER BY 1`;
  o.unadmitted_checks=uc.map(r=>r.conname);ok(uc.length===0,'[069] no _unadmitted CHECK remains; the guard admits only the native writer');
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
  const by=(x,c)=>x.startsWith('23514:')&&x.includes(`"${c}"`);
  ok(by(o.coverage_family,'metric_coverage_rule_family'),'coverage family METRIC_COVERAGE only');ok(by(o.coverage_state,'source_snapshot_coverage_state_check'),'coverage state enum');
  ok(o.no_manifest.startsWith('23502:')&&o.no_manifest.includes('source_manifest_ref'),'manifest required');
  ok(by(o.negative_sequence,'projection_cursor_last_sequence_check'),'sequence >= 0');ok(by(o.cursor_state,'projection_cursor_state_check'),'cursor state enum');
});

await test('R-04',async(o,ok)=>{
  const [f]=await admin`SELECT prosrc FROM pg_proc WHERE oid='pol.require_native_definition()'::regprocedure`;
  o.guard=(f.prosrc.match(/family_key NOT IN \([^)]*\)/)||[])[0];
  ok(o.guard==="family_key NOT IN ('APPROVAL','method_version_ref')",'C/278 refuses formula_ref (053 guard unchanged)');
  const at=new Date();
  const r=await nw(()=>admin`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from)
    VALUES (${uuid()},${A.T},'formula_ref','f1',${A.R},'formula.v1',${uuid()},${sha('d')},${uuid()},${at})`);
  o.insert=r.out;ok(r.out==='42501:typed_definition_requires_the_native_writer','[069] a formula_ref definition outside the native C/278 writer is refused (actual insert as owner)');
  ok(empty(r.changed),'nothing written');
});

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
    other_tenant_cursor:()=>read('adm',A,req({cursor:{scope_id:B.R,projection_key:'sales.daily',sequence:1}})),
    cursor_extra:()=>read('adm',A,req({cursor:{scope_id:A.R,projection_key:'sales.daily',sequence:1,manifest:'x'}})),
    cursor_negative:()=>read('adm',A,req({cursor:{scope_id:A.R,projection_key:'sales.daily',sequence:-7}})),
    cursor_fraction:()=>read('adm',A,req({cursor:{scope_id:A.R,projection_key:'sales.daily',sequence:1.5}})),
    cursor_bad_key:()=>read('adm',A,req({cursor:{scope_id:A.R,projection_key:'bad key',sequence:1}})),
    other_tenant_scope:()=>read('adm',A,req({scope_id:B.R})),
    unbound:()=>unbound(tx=>tx`SELECT api.read_scoped_projection(${S('adm')},${A.T}::uuid,${tx.json(req())}::jsonb)`),
    no_grant:()=>read('nob',A,req()),deny:()=>read('den',A,req()),other_tenant_actor:()=>read('bown',A,req())};
  for(const [n,f] of Object.entries(cases)){const r=await nw(f);o[n]=r.out;ok(empty(r.changed),`${n}: nothing written`);}
  ok(o.page0.startsWith('23514:')&&o.page501.startsWith('23514:')&&o.bad_key.startsWith('23514:')&&o.extra.startsWith('23514:'),'shape refused 23514');
  ok(o.cross_scope_cursor==='23514:projection_cursor_scope_mismatch'&&o.other_tenant_cursor==='23514:projection_cursor_scope_mismatch','cross-scope and other-tenant cursor refused');
  ok(['cursor_extra','cursor_negative','cursor_fraction','cursor_bad_key'].every(n=>o[n]==='23514:projection_read_request_invalid'),'cursor shape exactly {scope_id, projection_key, sequence >= 0 integer}');
  // K-164 (8) (164): the refusal gives no reason; the reason itself is read from the resolver the refusal follows
  const why=async who=>(await as(who,tx=>tx`SELECT fact FROM iam.resolve_scope_fact(${S(who)},${A.T}::uuid,${A.R}::uuid,'ReadScopedProjection')`,admin)).map(r=>r.fact).join();
  o.why={deny:await why('den'),nogrant:await why('nob')};
  o.deny_detail=await detail(()=>read('den',A,req()));o.nogrant_detail=await detail(()=>read('nob',A,req()));
  ok(o.deny_detail===AUTH+'|'&&o.why.deny==='DENY_FACT','DENY refused for the DENY fact');
  ok(o.nogrant_detail===AUTH+'|'&&o.why.nogrant==='NO_CURRENT_GRANT','no grant refused for want of a grant');
  const g=await A.grant('rvk','ReadScopedProjection');o.before_revoke=await refusal(()=>read('rvk',A,req()));
  await admin`UPDATE iam.authority_grant SET revoked_at=now() WHERE id=${g}`;
  const rv=await nw(()=>read('rvk',A,req()));o.after_revoke=rv.out;
  ok(o.before_revoke==='OK'&&o.after_revoke===AUTH&&empty(rv.changed),'grant revoked between two calls: the next call is refused (live recheck), nothing written');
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
  o.target_negative=await refusal(()=>job({scope_id:A.R,projection_key:'sales.daily',target_cursor:-1}));
  o.target_fraction=await refusal(()=>job({scope_id:A.R,projection_key:'sales.daily',target_cursor:1.5}));
  ok(o.manifest.startsWith('23514:')&&o.hash.startsWith('23514:'),'caller manifest or hash refused');
  ok(o.target_negative.startsWith('23514:')&&o.target_fraction.startsWith('23514:'),'target_cursor a non-negative integer');
  o.reader_execute=(await admin`SELECT has_function_privilege('c10_app_reader','rpt.refresh_projection(uuid,jsonb)','EXECUTE')
    OR has_function_privilege('public','rpt.refresh_projection(uuid,jsonb)','EXECUTE') OR has_schema_privilege('c10_app_writer','rpt','USAGE')
    OR has_schema_privilege('c10_app_reader','rpt','USAGE') e`)[0].e;ok(o.reader_execute===false,'no reader, PUBLIC or client schema access');
  // as c10_definer with no tenant context, a report definition (forced in, hold constraint dropped, all rolled back) must still be seen
  o.definer_hold=await refusal(()=>admin.begin(async tx=>{
    await tx`SET LOCAL session_replication_role=replica`;await VALID['rpt.report_definition'](tx,A,new Date());await tx`SET LOCAL session_replication_role=origin`;
    await tx`SELECT set_config('c10.aud_tenant','',true)`;await tx`SET LOCAL ROLE c10_definer`;
    const [x]=await tx`SELECT rpt.refresh_projection(${A.T}::uuid,${tx.json({scope_id:A.R,projection_key:'sales.daily'})}::jsonb) AS r`;
    throw new Error('rollback: '+JSON.stringify(x.r));}));  // always rolled back, also when the job wrongly returns
  ok(o.definer_hold.includes('rollback: ')&&o.definer_hold.includes('"reason_key":"NO_SNAPSHOT"')&&o.definer_hold.includes('"state":"UNKNOWN"'),
    '[069] as c10_definer the status job sees the definition: UNKNOWN NO_SNAPSHOT (writes nothing; the snapshot comes only from C/74)');
  const r=await nw(()=>job({scope_id:A.R,projection_key:'sales.daily'}).then(x=>{o.result=x;return 'OK';}));
  ok(o.result?.state==='UNKNOWN'&&o.result?.reason_key==='NO_METRIC_DEFINITION','UNKNOWN, no definition');ok(empty(r.changed),'no cursor, nothing written');
  o.other_tenant_scope=await refusal(()=>job({scope_id:B.R,projection_key:'sales.daily'}));ok(o.other_tenant_scope.startsWith('23503:'),'scope of another tenant refused');
});

await test('R-08',async(o,ok)=>{
  o.k1=await admin`SELECT action_key,state,handler,handler_migration FROM iam.grantable_action WHERE action_key IN
    ('ReadScopedProjection','RefreshProjection','PublishMetricDefinition','PublishReport')`;
  o.k5=await admin`SELECT action_key,work_class FROM sas.action_work_class WHERE action_key IN ('ReadScopedProjection','RefreshProjection')`;
  const k1=Object.fromEntries(o.k1.map(r=>[r.action_key,r.state+':'+r.handler_migration])),k5=Object.fromEntries(o.k5.map(r=>[r.action_key,r.work_class]));
  ok(o.k1.length===4&&k1.ReadScopedProjection==='SUPPORTED:059'&&['RefreshProjection','PublishMetricDefinition','PublishReport'].every(a=>k1[a]==='SUPPORTED:069'),
    '[069] K-1 ReadScopedProjection (059); the three native producers (069)');
  ok(o.k5.length===2&&k5.ReadScopedProjection==='MANDATORY'&&k5.RefreshProjection==='MANDATORY','K-5 ReadScopedProjection MANDATORY; [069] RefreshProjection MANDATORY');
  o.k1_059=(await admin`SELECT action_key||':'||state AS r FROM iam.grantable_action WHERE handler_migration='059' ORDER BY 1`).map(r=>r.r);
  o.k5_059=(await admin`SELECT action_key||':'||work_class AS r FROM sas.action_work_class WHERE handler_migration='059' ORDER BY 1`).map(r=>r.r);
  ok(JSON.stringify(o.k1_059)==='["ReadScopedProjection:SUPPORTED"]','K-1 rows from 059: exactly this one');
  ok(JSON.stringify(o.k5_059)==='["ReadScopedProjection:MANDATORY"]','K-5 rows from 059: exactly this one');
});
H.OUT['R-NOT-RUN']={status:'NOT_RUN',observed:{not_run_reentry:['contiguous events -> CURRENT','gap -> LAGGING with lag visible','same snapshot same drilldown',
  'grant revoked between pages on real rows','stale cursor recovery on real rows'],re_entry:'MC04 19:53 Q-2 ACCEPT-MODIFIED: formula_ref (AP06-D2, exact pinned schema/version, handler, review, admission), then the private C/192 and C/75 producers; RPT_SOURCE_MANIFEST is a separate RefreshProjection producer'}};
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s1r_postgres');
