// B03 pre-build slice S3a (migration 061, provisional): private unit genesis (receipt key b03_s3a_postgres). Real PostgreSQL, SYNTHETIC
// data only, a throwaway database. AP07-D1: no new public unit writer; AP07-D2 / MC04 Q-2: the UNIT families have no C/278 producer, so
// unit genesis is a private publisher limited to the live synthetic isolation marker (D-10, the 053 precedent).
//   U-01  T/248 mdm.unit: FORCE RLS, append-only, producer guard, no client privilege; precision 0..12; synthetic_marker_id NOT NULL with a
//         CHECK and an FK to foundation.synthetic_isolation_marker; (tenant_id, unit_code) unique. The guard trigger function has no EXECUTE
//         grant (as 058-060: it runs through its trigger); no reader or PUBLIC privilege on the table.
//   U-02  no public writer: the only api function over mdm.unit is the internal api._publish_synthetic_unit, no K-1 / K-5 row for a unit
//         action; the app role and PUBLIC cannot execute it; no SECURITY DEFINER outside api (the B01 restricted-runtime invariant).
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
const pub=(T,code,dim,prec)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid,${code},${dim},${prec}::integer) AS id`.then(r=>r[0].id);
const asDefiner=f=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;return f(tx);});

let A;
try{
({A}=await setup({A:['adm']}));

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
  o.api=(await admin`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.prosrc ~* '(insert[[:space:]]+into|update|delete[[:space:]]+from)[[:space:]]+mdm\\.unit\\M'`).map(r=>r.proname);
  ok(JSON.stringify(o.api)===JSON.stringify(['_publish_synthetic_unit']),'the only api writer of mdm.unit is the private publisher (later slices may read it)');
  o.definer_outside_api=(await admin`SELECT p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname NOT IN ('pg_catalog','information_schema','api') AND p.prosecdef ORDER BY 1`).map(r=>r.proname);
  ok(JSON.stringify(o.definer_outside_api)===JSON.stringify(['require_enforcement_current','require_settings_audit','require_settings_audit_matches']),'no SECURITY DEFINER outside api (B01 restricted-runtime invariant)');
  o.pinned=(await admin`SELECT p.prosecdef AND p.proconfig::text LIKE '%search_path=pg_catalog, pg_temp%' AND pg_get_userbyid(p.proowner)='c10_definer' ok FROM pg_proc p WHERE p.oid='api._publish_synthetic_unit(uuid,text,text,integer)'::regprocedure`)[0].ok;
  ok(o.pinned===true,'publisher: definer-owned, pinned search_path');
  o.k1=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE handler_migration='061' OR action_key ILIKE '%unit%'`)[0].n;
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE handler_migration='061' OR action_key ILIKE '%unit%'`)[0].n;
  ok(o.k1===0&&o.k5===0,'no K-1 / K-5 row');
  o.app_execute=(await admin`SELECT has_function_privilege('c10_app_writer','api._publish_synthetic_unit(uuid,text,text,integer)','EXECUTE') e`)[0].e;
  o.public_execute=(await admin`SELECT has_function_privilege('public','api._publish_synthetic_unit(uuid,text,text,integer)','EXECUTE') e`)[0].e;
  ok(o.app_execute===false&&o.public_execute===false,'publisher private');
  o.app_call=await refusal(()=>as('adm',tx=>tx`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3)`));ok(o.app_call.startsWith('42501:'),'app call refused');
});

await test('U-03',async(o,ok)=>{
  const [{m}]=await admin`SELECT foundation.live_synthetic_marker() m`;o.marker=m;ok(m===null,'database unarmed');
  const r=await nw(()=>pub(A.T,'kg','MASS',3));o.out=r.out;o.changed=r.changed;
  ok(HELD_KEY(r.out,'UNIT_GENESIS_FAMILY_NOT_ADMITTED')&&r.out.includes('Q-2'),'55000 UNIT_GENESIS_FAMILY_NOT_ADMITTED');ok(empty(r.changed),'nothing written');
});

let U1,MK;
await test('U-04',async(o,ok)=>{
  MK=await provisionIsolation(admin,process.argv[4]);o.armed=!!MK;
  const r=await nw(async()=>{U1=await pub(A.T,'kg','MASS',3);return 'OK';});o.out=r.out;o.changed=r.changed;
  ok(r.out==='OK'&&r.changed['mdm.unit']===1&&Object.keys(r.changed).length===1,'one unit');
  const [u]=await admin`SELECT unit_code,dimension,precision,synthetic_marker_id FROM mdm.unit WHERE id=${U1}`;o.unit=u;
  ok(u.unit_code==='kg'&&u.dimension==='MASS'&&Number(u.precision)===3&&u.synthetic_marker_id===MK,'row under the live marker');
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
  ok(r.out.startsWith('55000:HELD: mdm.unit'),'direct insert refused');ok(empty(r.changed),'nothing written');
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
    const r=await nw(()=>pub(A.T,'l','VOLUME',3));o.publish=r.out;ok(HELD_KEY(r.out,'UNIT_GENESIS_FAMILY_NOT_ADMITTED'),'publisher fails closed');ok(empty(r.changed),'nothing written');
    o.dead_seen=await seen();ok(o.dead_seen===0,'unit invisible under a dead marker');
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  o.again_seen=await seen();ok(o.again_seen===1,'visible again');
});

await test('U-07',async(o,ok)=>{
  await A.grant('adm','DefineAttribute');
  o.define_with_units=await refusal(()=>as('adm',tx=>tx`SELECT * FROM api.define_attribute(${S('adm')},${A.T}::uuid,${A.R}::uuid,'mdm.party','weight','DECIMAL','internal',NULL,'kg',3,NULL,
    ${new Date()}::timestamptz,NULL,${key('def')})`));
  ok(o.define_with_units.startsWith('55000:HELD: ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED:'),'055 units hold unchanged');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s3a_postgres');
