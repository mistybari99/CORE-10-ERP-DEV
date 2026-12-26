// B03 pre-build slice S3a (migration 061, provisional): private unit genesis (receipt key b03_s3a_postgres). Real PostgreSQL, SYNTHETIC
// data only, a throwaway database. AP07-D1: no new public unit writer; AP07-D2 / MC04 Q-2: the UNIT families have no C/278 producer, so
// unit genesis is a private publisher limited to the live synthetic isolation marker (D-10, the 053 precedent).
//   U-01  T/248 mdm.unit: FORCE RLS, append-only, producer guard, no client privilege; precision 0..12; synthetic_marker_id NOT NULL with an
//         FK to foundation.synthetic_isolation_marker (the binding is NOT NULL + FK + both RLS predicates; there is no marker CHECK);
//         (tenant_id, unit_code) unique; the exact constraint set, both triggers (timing and function) and both policies (roles and exact
//         predicates) pinned. The guard trigger function has no EXECUTE grant (as 058-060); no reader or PUBLIC privilege.
//   U-08  (review 061 round 1) marker binding, context, lock, isolation, tenant state and tenant isolation:
//         a c10_definer insert under a non-live marker is refused by RLS (42501), nothing written; the caller's c10.aud_tenant is restored
//         after a publish and after a refused duplicate; the publisher takes the per-(tenant, code) advisory lock; a REPEATABLE READ
//         caller is refused C1E03 before any write; a tenant that is not ACTIVE is refused 55000 HELD: tenant not ACTIVE; a second tenant
//         sees none of the first tenant's units and may publish the same code.
//   U-02  no public writer: the only function in any schema that writes mdm.unit (source text incl. quoted names and MERGE, or a SQL-body
//         dependency) is the internal api._publish_synthetic_unit; no K-1 / K-5 row from 061 or for the publisher; the app role and PUBLIC cannot execute it; no SECURITY DEFINER outside api (the B01 restricted-runtime invariant).
//   U-03  unarmed database: the private publisher refuses 55000 UNIT_GENESIS_FAMILY_NOT_ADMITTED (re-entry MC04 Q-2), nothing written.
//   U-04  armed (synthetic isolation marker live): a unit is published under the marker; duplicate code 23505; precision 13 / -1, bad code,
//         bad dimension 23514; unknown tenant 23503; each refusal writes nothing.
//   U-05  producer guard and history: a direct owner insert is 55000; update / delete / truncate 23514.
//   U-06  marker death (the provisioner role changes shape): the publisher refuses again and the definer no longer sees the unit; marker
//         live again: visible again.
//   U-07  the 055 DefineAttribute units hold is unchanged (55000 ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED): synthetic units are no admitted
//         unit registry (re-entry Q-2 + the 055 owner's K-3 handover).
// Usage: node tests/b03-s3a-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,one,refusal} from './lib-b03.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const H=await harness('s3a',['adm']);
const {admin,S,key,as,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const HELD_TEXT="HELD: UNIT_GENESIS_FAMILY_NOT_ADMITTED: mdm.unit genesis outside a live synthetic isolation context; re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED: UNIT_AND_ALIASES (CP0021 UNIT_PUBLISH oneOf/0) and UNIT_ROLE_AND_PACKAGE (oneOf/1) are proposed private family keys, each admitted only with its source-certified schema, handler and review through C/301 -> C/299 -> POL review -> C/278";
const pub=(T,code,dim,prec)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid,${code},${dim},${prec}::integer) AS id`.then(r=>r[0].id);
const asDefiner=f=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;return f(tx);});

let A,B;
try{
({A,B}=await setup({A:['adm'],B:['adm']}));

await test('U-01',async(o,ok)=>{
  const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56) AS append_only,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname LIKE 'guard_b03_%') AS guard,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS client
    FROM pg_class c WHERE c.oid=to_regclass('mdm.unit')`;
  o.table=x;ok(x&&x.rls&&x.append_only&&x.guard&&!x.client,'RLS, append-only, guard, no client privilege');
  const cons=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass('mdm.unit') ORDER BY 1`).map(r=>r.d);o.constraints=cons;
  ok(cons.includes('CHECK ((("precision" >= 0) AND ("precision" <= 12)))'),'precision 0..12');
  ok(cons.includes('FOREIGN KEY (synthetic_marker_id) REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT'),'marker FK');
  ok(cons.includes('UNIQUE (tenant_id, unit_code)')&&cons.includes('UNIQUE (tenant_id, id)'),'unique keys');
  ok(JSON.stringify([...cons].sort())===JSON.stringify([
    'CHECK ((("precision" >= 0) AND ("precision" <= 12)))',
    'CHECK (((dimension COLLATE "C") ~ \'^[A-Z][A-Z_]{0,63}$\'::text))',
    'CHECK (((unit_code COLLATE "C") ~ \'^[A-Za-z0-9_.:/-]{1,160}$\'::text))',
    'CHECK (isfinite(created_at))',
    'CHECK ((isfinite(updated_at) AND (updated_at >= created_at)))',
    'CHECK ((version >= 0))',
    'FOREIGN KEY (synthetic_marker_id) REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT',
    'FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT',
    'PRIMARY KEY (id)','UNIQUE (tenant_id, id)','UNIQUE (tenant_id, unit_code)'].sort()),'exact constraint set (no marker CHECK; both sides in code-unit order)');
  o.triggers=(await admin`SELECT tgname||':'||tgtype||':'||tgfoid::regproc AS t FROM pg_trigger WHERE tgrelid=to_regclass('mdm.unit') AND NOT tgisinternal ORDER BY 1`).map(r=>r.t);
  ok(JSON.stringify(o.triggers)===JSON.stringify(['guard_b03_unit_producer:7:mdm.guard_b03_unit_insert','preserve_b03_unit_history:58:iam.reject_identity_retarget']),'exact triggers: BEFORE INSERT ROW guard, BEFORE UPDATE/DELETE/TRUNCATE STATEMENT history');
  o.policies=(await admin`SELECT policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'') AS p FROM pg_policies WHERE schemaname='mdm' AND tablename='unit' ORDER BY 1`).map(r=>r.p);
  const bind='((tenant_id = aud.rls_tenant()) AND (synthetic_marker_id = sas.live_synthetic_marker()))';
  const once=bind.replace('sas.live_synthetic_marker()','( SELECT sas.live_synthetic_marker() AS live_synthetic_marker)');   // the select policy asks for the marker once per statement since 224; the same rows
  ok(JSON.stringify(o.policies)===JSON.stringify(['c10_definer_insert:INSERT:{c10_definer}::'+bind,'c10_definer_select:SELECT:{c10_definer}:'+once+':']),'exact policies: both bound to the live marker');
  o.marker_index=(await admin`SELECT count(*)::int n FROM pg_index i WHERE i.indrelid=to_regclass('mdm.unit') AND i.indkey[0]=(SELECT attnum FROM pg_attribute WHERE attrelid=to_regclass('mdm.unit') AND attname='synthetic_marker_id')`)[0].n;
  ok(o.marker_index>=1,'the marker FK column is indexed');
  const [n]=await admin`SELECT attnotnull FROM pg_attribute WHERE attrelid=to_regclass('mdm.unit') AND attname='synthetic_marker_id'`;ok(n?.attnotnull===true,'marker NOT NULL');
  const [g]=await admin`SELECT p.proacl IS NULL OR NOT EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee<>p.proowner) AS owner_only,
      has_function_privilege('c10_definer',p.oid,'EXECUTE') AS definer, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') AS app
    FROM pg_proc p WHERE p.oid='mdm.guard_b03_unit_insert()'::regprocedure`;
  o.guard_fn=g;ok(g?.owner_only===true,'guard function ACL holds no grantee but its owner');
  ok(g&&g.definer===false&&g.app===false,'guard trigger function: no EXECUTE grant');
  const [t]=await admin`SELECT has_table_privilege('c10_app_reader','mdm.unit','SELECT') r, has_table_privilege('public','mdm.unit','SELECT,INSERT') p`;
  o.reader=t;ok(t.r===false&&t.p===false,'no reader or PUBLIC privilege');
});

await test('U-02',async(o,ok)=>{
  o.api=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema')
        AND (p.prosrc ~* '(insert[[:space:]]+into|update|delete[[:space:]]+from|merge[[:space:]]+into)[[:space:]]+"?mdm"?[[:space:]]*\\.[[:space:]]*"?unit"?([^a-z0-9_]|$)'
             OR EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.refclassid='pg_class'::regclass AND d.refobjid=to_regclass('mdm.unit')))
      ORDER BY 1`).map(r=>r.f);
  ok(JSON.stringify(o.api)===JSON.stringify(['api._publish_synthetic_unit']),'the only writer of mdm.unit in any schema is the private publisher (incl. quoted names, MERGE, SQL bodies)');
  o.definer_outside_api=(await admin`SELECT p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname NOT IN ('pg_catalog','information_schema','api') AND p.prosecdef ORDER BY 1`).map(r=>r.proname);
  ok(JSON.stringify(o.definer_outside_api)===JSON.stringify(['require_enforcement_current','require_settings_audit','require_settings_audit_matches']),'no SECURITY DEFINER outside api (B01 restricted-runtime invariant)');
  o.pinned=(await admin`SELECT p.prosecdef AND p.proconfig::text LIKE '%search_path=pg_catalog, pg_temp%' AND pg_get_userbyid(p.proowner)='c10_definer' ok FROM pg_proc p WHERE p.oid='api._publish_synthetic_unit(uuid,text,text,integer)'::regprocedure`)[0].ok;
  ok(o.pinned===true,'publisher: definer-owned, pinned search_path');
  o.k1=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE handler_migration='061' OR handler='_publish_synthetic_unit'`)[0].n;
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE handler_migration='061' OR '_publish_synthetic_unit'=ANY(handlers)`)[0].n;
  ok(o.k1===0&&o.k5===0,'no K-1 / K-5 row');
  o.app_execute=(await admin`SELECT has_function_privilege('c10_app_writer','api._publish_synthetic_unit(uuid,text,text,integer)','EXECUTE') e`)[0].e;
  o.public_execute=(await admin`SELECT has_function_privilege('public','api._publish_synthetic_unit(uuid,text,text,integer)','EXECUTE') e`)[0].e;
  ok(o.app_execute===false&&o.public_execute===false,'publisher private');
  o.app_call=await refusal(()=>as('adm',tx=>tx`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3)`));ok(o.app_call==='42501:permission denied for function _publish_synthetic_unit','app call refused, exact');
});

await test('U-03',async(o,ok)=>{
  const [{m}]=await admin`SELECT foundation.live_synthetic_marker() m`;o.marker=m;ok(m===null,'database unarmed');
  const r=await nw(()=>pub(A.T,'kg','MASS',3));o.out=r.out;o.changed=r.changed;
  ok(r.out==='55000:'+HELD_TEXT,'55000 UNIT_GENESIS_FAMILY_NOT_ADMITTED, exact text');ok(empty(r.changed),'nothing written');
});

let U1,MK;
await test('U-04',async(o,ok)=>{
  MK=await provisionIsolation(admin,process.argv[4]);o.armed=!!MK;
  const r=await nw(async()=>{U1=await pub(A.T,'kg','MASS',3);return 'OK';});o.out=r.out;o.changed=r.changed;
  ok(r.out==='OK'&&r.changed['mdm.unit']===1&&Object.keys(r.changed).length===1,'one unit');
  const [u]=await admin`SELECT unit_code,dimension,precision,synthetic_marker_id,tenant_id,version,created_at=updated_at AS same_ts FROM mdm.unit WHERE id=${U1}`;o.unit=u;
  ok(u.unit_code==='kg'&&u.dimension==='MASS'&&Number(u.precision)===3&&u.synthetic_marker_id===MK,'row under the live marker');
  ok(u.tenant_id===A.T&&Number(u.version)===1&&u.same_ts===true,'tenant, version 1, created_at = updated_at');
  const cases={duplicate:[A.T,'kg','MASS',3],precision_13:[A.T,'g13','MASS',13],precision_neg:[A.T,'gneg','MASS',-1],bad_code:[A.T,'k g','MASS',0],
    bad_dimension:[A.T,'m','length',0],unknown_tenant:[uuid(),'kg','MASS',0]};
  for(const [n,a] of Object.entries(cases)){const x=await nw(()=>pub(...a));o[n]=x.out;ok(empty(x.changed),`${n}: nothing written`);}
  ok(o.duplicate==='23505:unit_code_exists','duplicate 23505');
  ok(['precision_13','precision_neg','bad_code','bad_dimension'].every(n=>o[n]==='23514:unit_request_invalid'),'invalid 23514');
  ok(o.unknown_tenant==='23503:unit_tenant_unknown','unknown tenant 23503');
});

await test('U-05',async(o,ok)=>{
  const r=await nw(()=>admin`INSERT INTO mdm.unit (id,tenant_id,version,created_at,updated_at,unit_code,dimension,precision,synthetic_marker_id)
    VALUES (${uuid()},${A.T},1,now(),now(),'lb','MASS',2,${MK})`);o.insert=r.out;
  ok(r.out==='55000:HELD: UNIT_PRODUCER_ONLY: mdm.unit is produced only by the private unit publisher api._publish_synthetic_unit (no public unit writer, AP07-D1); re-entry MC04 Q-2: a native private UNIT_PUBLISH through C/278','direct insert refused, exact');ok(empty(r.changed),'nothing written');
  o.update=await refusal(()=>admin`UPDATE mdm.unit SET precision=4 WHERE id=${U1}`);o.delete=await refusal(()=>admin`DELETE FROM mdm.unit WHERE id=${U1}`);
  o.truncate=await refusal(()=>admin`TRUNCATE mdm.unit`);
  ok([o.update,o.delete].every(v=>v==='23514:unit identity is immutable'),'history preserved');
  // TRUNCATE: the statement trigger refuses it; once a later slice (S3b) references mdm.unit, PostgreSQL refuses it earlier (0A000).
  ok(o.truncate==='23514:unit identity is immutable'||o.truncate==='0A000:cannot truncate a table referenced in a foreign key constraint','truncate refused');
});

await test('U-06',async(o,ok)=>{
  const seen=()=>asDefiner(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;return (await tx`SELECT count(*)::int n FROM mdm.unit`)[0].n;});
  o.live_seen=await seen();ok(o.live_seen===1,'definer sees the unit under the live marker');
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{
    o.marker=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null?'dead':'live';ok(o.marker==='dead','marker dead');
    const r=await nw(()=>pub(A.T,'l','VOLUME',3));o.publish=r.out;ok(r.out==='55000:'+HELD_TEXT,'publisher fails closed, exact');ok(empty(r.changed),'nothing written');
    o.dead_seen=await seen();ok(o.dead_seen===0,'unit invisible under a dead marker');
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  o.again_seen=await seen();ok(o.again_seen===1,'visible again');
});

await test('U-08',async(o,ok)=>{
  // marker binding: a definer insert under a non-live marker id (the live marker row itself is the only marker row)
  const r=await nw(()=>asDefiner(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    await tx`INSERT INTO mdm.unit (id,tenant_id,version,created_at,updated_at,unit_code,dimension,precision,synthetic_marker_id)
      VALUES (${uuid()},${A.T},1,now(),now(),'dead','MASS',0,${uuid()})`;}));
  o.dead_marker=r.out;ok(r.out==='42501:new row violates row-level security policy for table "unit"','definer insert under a non-live marker: RLS 42501');ok(empty(r.changed),'nothing written');
  // context restore after success and after a refused duplicate (savepoint)
  const X=uuid();
  o.ctx=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${X},true)`;
    await tx`SELECT api._publish_synthetic_unit(${A.T}::uuid,'ctx1','MASS',0)`;const a=(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c;
    let dup;try{await tx.savepoint(sp=>sp`SELECT api._publish_synthetic_unit(${A.T}::uuid,'ctx1','MASS',0)`);}catch(e){dup=e.code;}
    const b=(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c;throw Object.assign(new Error('rollback'),{v:{a,b,dup}});}).catch(e=>e.v);
  ok(o.ctx?.a===X&&o.ctx?.b===X&&o.ctx?.dup==='23505','caller context restored after publish and after a refused duplicate');
  o.lock=(await admin`SELECT strpos(prosrc, ${"pg_advisory_xact_lock(hashtextextended('mdm.unit:'||p_tenant::text||':'||p_unit_code, 0))"})>0 AS l FROM pg_proc WHERE oid='api._publish_synthetic_unit(uuid,text,text,integer)'::regprocedure`)[0].l;
  ok(o.lock===true,'per-(tenant, code) advisory lock');
  // isolation level
  const rr=await nw(()=>admin.begin('isolation level repeatable read',tx=>tx`SELECT api._publish_synthetic_unit(${A.T}::uuid,'rr','MASS',0)`));
  o.repeatable_read=rr.out;ok(rr.out.startsWith('C1E03:'),'REPEATABLE READ refused C1E03');ok(empty(rr.changed),'nothing written');
  // tenant state
  const st=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`;
    await tx`SET LOCAL session_replication_role=origin`;await tx`SELECT api._publish_synthetic_unit(${A.T}::uuid,'susp','MASS',1)`;}));
  o.suspended=st.out;ok(st.out==='55000:HELD: tenant not ACTIVE','tenant not ACTIVE refused');ok(empty(st.changed),'nothing written');
  // tenant isolation
  const seenIn=T=>asDefiner(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;return (await tx`SELECT count(*)::int n FROM mdm.unit WHERE tenant_id=${A.T}`)[0].n;});
  o.b_sees_a=await seenIn(B.T);ok(o.b_sees_a===0,'tenant B context sees none of A\'s units');
  const bk=await nw(()=>pub(B.T,'kg','MASS',3));o.b_kg=bk.out;
  ok(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(bk.out),'tenant B publishes the same code (returns the new unit id)');ok(bk.changed['mdm.unit']===1,'one unit for B');
});

await test('U-07',async(o,ok)=>{
  await A.grant('adm','DefineAttribute');
  o.define_with_units=await refusal(()=>as('adm',tx=>tx`SELECT * FROM api.define_attribute(${S('adm')},${A.T}::uuid,${A.R}::uuid,'mdm.party','weight','DECIMAL','internal',NULL,'kg',3,NULL,
    ${new Date()}::timestamptz,NULL,${key('def')})`));
  ok(o.define_with_units.startsWith('55000:HELD: ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED:'),'055 units hold unchanged');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s3a_postgres');
