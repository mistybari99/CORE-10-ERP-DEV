// B03 pre-build slice S0 (no migration): readiness proofs on the real migrated database (receipt key b03_s0_postgres).
// S0 builds no table. It proves, on every run of the full suite, that:
//   S0-01  the B02 prerequisites B03 builds on exist (G 055 configuration engine, H 054 guards/device registry, Q 056 effect-basis hold,
//          S 057 C017 single native site writer); 057 is the last canonical migration before the provisional B03 numbers 058-064;
//   S0-02  E-1 is still open in the database: ops.artifact_provenance admits exactly the three B02 (kind, subject_kind) pairs and
//          ops.artifact_typed_subject has exactly two typed-subject columns (no B03 evidence pair exists), so every evidence-bearing B03
//          writer must stay HELD (b03/reports/MC04_QUESTIONS.md Q-1). If an admission adds a pair this check fails on purpose: the held
//          parts have to be re-entered, not left silently held;
//   S0-03  E-2 is still open: pol.require_native_definition admits only the APPROVAL and method_version_ref families (053), so no
//          formula_ref / TRADE_* / UNIT_* rule definition has a producer (Q-2). Same deliberate failure on change;
//   S0-04  b03/design/registry.json is complete and consistent: 16 actions (each with source, version, slice, locale prefix, state),
//          held contracts with a re-entry, settings with both directions and a safe default that is never a measured zero;
//   S0-05  the database matches the registry slice by slice: a slice whose migration is applied has all its tables (FORCE RLS, append-only
//          statement trigger; a registry lifecycle table instead has a no-delete statement trigger and a guarded row transition), a K-1
//          iam.grantable_action row for every action it owns (SUPPORTED or HELD exactly as the registry says; HELD_NO_ROUTE: none) and a K-5
//          sas.action_work_class row (a HELD action, refused before admission, has none); a slice whose migration is not applied has none of
//          its tables and no K-1 row.
//   S0-06  MC04 ruling A5 (2026-12-08 16:08): aud.release_gate, org.presentation_version (CLOSED_OPTIONAL_LINK), sas.franchise_terms and
//          sas.tenant_activation_attestation (HELD) are not created; their four source columns exist, carry no FK and are CHECK (col IS NULL);
//   S0-07  MC04 ruling C1: b03/design/forward_edges.json lists the exact 86 forward edges (HELD = every ops.effect_binding target and FE-081,
//          FE-087, FE-129, FE-130; every other edge CLOSED_OPTIONAL_LINK). For each edge: no FK on the column; the column is absent, or
//          DB-enforced NULL by CHECK (col IS NULL), or (ops.effect_binding, HELD) its table refuses every insert 55000 before any constraint
//          (probe inside a rolled-back transaction); the target table is not created (no pull-forward), except rpt.metric_definition (AP06,
//          S1R 059), which holds zero rows while the FE-124 link stays NULL; an edge on a B03 table whose migration is not applied is skipped.
//   S0-08  C017 (canonical 057, PR #39): api._create_native_site is the only function body that inserts org.site; no function created by a
//          B03 migration inserts org.site or iam.scope_registry (B03 only reads scopes: FKs, existence checks, the TENANT root lookup).
// Read-only: it writes nothing (nothing-written census of every table before and after).
// Usage: node tests/b03-s0-postgres.mjs local <unix-socket-dir> <database>
import {readFileSync,readdirSync} from 'node:fs';
import postgres from 'postgres';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:2,onnotice:()=>{}});
const REG=JSON.parse(readFileSync(new URL('../b03/design/registry.json',import.meta.url),'utf8'));

const OUT={};
const test=async(id,f)=>{const obs={},fails=[];const ok=(c,l)=>{if(!c)fails.push(l);};
  try{await f(obs,ok);}catch(e){fails.push('exception: '+(e?.code?`${e.code}:${e.message}`:String(e?.message??e)));}
  OUT[id]={status:fails.length?'FAIL':'PASS',observed:obs,...(fails.length?{failed:fails}:{})};};
const census=async()=>{const rows=await admin`SELECT n.nspname||'.'||c.relname AS t,
    (xpath('/row/c/text()',query_to_xml(format('SELECT count(*) AS c FROM %I.%I',n.nspname,c.relname),false,true,'')))[1]::text::bigint AS n
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')`;
  return Object.fromEntries(rows.map(r=>[r.t,Number(r.n)]));};
const exists=async t=>(await admin`SELECT to_regclass(${t}) IS NOT NULL AS e`)[0].e;
const SLICES=['S0','S1','S1R','S2','S3a','S3b','S4','S5'];
const B02_PAIRS=[['RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'],['CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'],['CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT']];

const before=await census();
try{
await test('S0-01',async(o,ok)=>{
  const need=['pol.attribute_schema','iam.enrolled_device','sas.action_work_class','iam.grantable_action','ops.occurrence','ops.command_receipt',
    'ops.evidence_intent','ops.evidence_artifact','ops.artifact_provenance','ops.artifact_typed_subject','pol.review_decision','org.legal_entity'];
  o.missing=[];for(const t of need)if(!await exists(t))o.missing.push(t);
  const fns=['api.resolve_effective_configuration(text,uuid,text,jsonb,timestamptz,text,uuid)','sas.resource_admission(text)',
    'api._require_bound_subject(text)','api._mint_scoped(text,uuid,uuid,text)','api._append_audit(uuid,uuid,uuid,uuid,text,text,uuid,character)',
    'sas.live_synthetic_marker()','api.enforce_effect(text,uuid,uuid,text,text,text,boolean,text,uuid)',
    'api._create_native_site(uuid,uuid,text,text,text,timestamptz,uuid,uuid,text,character)'];
  o.missing_functions=[];for(const f of fns)if(!(await admin`SELECT to_regprocedure(${f}) IS NOT NULL AS e`)[0].e)o.missing_functions.push(f);
  o.ledger_last=(await admin`SELECT name FROM foundation.migration WHERE name < '058' ORDER BY sequence DESC LIMIT 1`)[0]?.name;
  ok(o.missing.length===0,'B02 tables present');ok(o.missing_functions.length===0,'B02 helper functions present');
  ok(o.ledger_last==='057_single_site_writer.sql','057 (C017 single site writer, PR #39) is the last canonical migration before B03');
});
await test('S0-02',async(o,ok)=>{
  const [c]=await admin`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid='ops.artifact_provenance'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%RULE_DEFINITION_DOCUMENT%'`;
  o.pairs=[...c.d.matchAll(/kind = '([A-Z_]+)'::text\) AND \(subject_kind = '([A-Z_]+)'::text/g)].map(m=>[m[1],m[2]]);
  ok(JSON.stringify(o.pairs)===JSON.stringify(B02_PAIRS),'exactly the three B02 evidence pairs (E-1 open)');
  const cols=await admin`SELECT attname FROM pg_attribute WHERE attrelid='ops.artifact_typed_subject'::regclass AND attnum>0 AND NOT attisdropped
    AND attname LIKE '%\_id' AND attname NOT IN ('tenant_id','provenance_id','id') ORDER BY attname`;
  o.typed_subject_columns=cols.map(r=>r.attname);
  ok(JSON.stringify(o.typed_subject_columns)===JSON.stringify(['capability_blueprint_id','rule_definition_intent_id']),'two typed-subject columns (E-1 open)');
});
await test('S0-03',async(o,ok)=>{
  const [f]=await admin`SELECT prosrc FROM pg_proc WHERE oid='pol.require_native_definition()'::regprocedure`;
  const m=f.prosrc.match(/family_key NOT IN \(([^)]*)\)/);o.families=m?[...m[1].matchAll(/'([^']+)'/g)].map(x=>x[1]):null;
  ok(JSON.stringify(o.families)===JSON.stringify(['APPROVAL','method_version_ref']),'only APPROVAL and method_version_ref (E-2 open)');
  for(const fam of ['formula_ref','TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE'])
    ok(!o.families?.includes(fam),`${fam} has no producer`);
});
await test('S0-04',async(o,ok)=>{
  o.actions=REG.actions.length;ok(o.actions===16,'16 actions');
  ok(JSON.stringify(REG.slice_order)===JSON.stringify(SLICES),'slice order');
  const src=new Set(),keys=new Set();
  for(const a of REG.actions){
    ok(/^C\/[0-9]+$/.test(a.source)&&!src.has(a.source),`${a.action_key}: unique C/n source`);src.add(a.source);
    ok(/^[A-Z][A-Za-z]+$/.test(a.action_key)&&!keys.has(a.action_key),`${a.action_key}: unique key`);keys.add(a.action_key);
    ok(SLICES.includes(a.slice)&&a.slice!=='S0',`${a.action_key}: slice`);ok(typeof a.version==='string'&&a.version.length>0,`${a.action_key}: version`);
    ok(/^b03\.[a-z_]+(\.[a-z_]+)*$/.test(a.locale_prefix),`${a.action_key}: locale prefix`);
    ok(['MANDATORY','OPTIONAL','EXPORT','CONTROL'].includes(a.work_class_candidate),`${a.action_key}: K-5 class`);
    ok(['MONETARY','NONMONETARY'].includes(a.subject_kind),`${a.action_key}: subject kind`);
    ok(Array.isArray(a.held)&&Array.isArray(a.writes),`${a.action_key}: held/writes lists`);
  }
  for(const h of REG.held_contracts)ok(h.state==='HELD'&&h.re_entry?.length>10,`${h.name}: held with re-entry`);
  o.settings=REG.settings.map(s=>s.id);
  for(const s of REG.settings){
    ok(/^b03\.[a-z_.]+$/.test(s.key),`${s.id}: key`);ok(Array.isArray(s.directions)&&s.directions.length>=2,`${s.id}: both directions`);
    ok(typeof s.safe_default==='string'&&s.safe_default.length>0&&!/^0\b|^ZERO/.test(s.safe_default),`${s.id}: safe default, never zero`);
  }
  for(const sl of SLICES)ok(Array.isArray(REG.slice_tables?.[sl]),`slice_tables.${sl}`);
  for(const sl of SLICES.slice(1)){ok(/^0[5-9][0-9]$/.test(REG.migrations_provisional[sl]),`${sl}: migration number`);
    ok(REG.suites[sl]===`tests/b03-${sl.toLowerCase()}-postgres.mjs`,`${sl}: suite name`);}
  ok(REG.migrations_provisional.S0===null&&(REG.slice_tables?.S0??[]).length===0,'S0 has no migration and no table');
  const all=Object.values(REG.slice_tables??{}).flat();ok(new Set(all).size===all.length,'a table belongs to one slice');
  for(const a of REG.actions)for(const t of a.writes)
    ok(all.includes(t)||['ops.command_receipt','ops.occurrence','ops.evidence_artifact','ops.artifact_provenance','ops.artifact_typed_subject','ops.evidence_intent'].includes(t),
      `${a.action_key}: writes ${t} owned by a slice or B01/B02`);
});
await test('S0-05',async(o,ok)=>{
  const applied=new Set((await admin`SELECT name FROM foundation.migration`).map(r=>r.name.slice(0,3)));
  o.slices={};
  for(const sl of SLICES.slice(1)){
    const mig=REG.migrations_provisional[sl],on=applied.has(mig),tables=REG.slice_tables?.[sl]??[],r={migration:mig,applied:on,tables:{},k1:{},k5:{}};
    for(const t of tables){
      const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
          EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype & 1)=0 AND (g.tgtype & 56)=56) AS append_only,
          EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype & 1)=0 AND (g.tgtype & 40)=40) AS no_delete,
          EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype & 1)=1 AND (g.tgtype & 16)=16 AND g.tgname LIKE 'guard_b03_%transition') AS transition
        FROM pg_class c WHERE c.oid=to_regclass(${t})`;
      const life=REG.lifecycle_tables?.[t];
      r.tables[t]=x?{rls:x.rls,append_only:x.append_only,...(life?{no_delete:x.no_delete,transition:x.transition}:{})}:null;
      if(on&&life)ok(x&&x.rls&&x.no_delete&&x.transition,`${sl}: ${t} exists, FORCE RLS, lifecycle (${life.split(';')[0]}), no delete`);
      else if(on)ok(x&&x.rls&&x.append_only,`${sl}: ${t} exists, FORCE RLS, append-only`);else ok(!x,`${sl}: ${t} absent before ${mig}`);
    }
    for(const a of REG.actions.filter(a=>a.slice===sl)){
      const [g]=await admin`SELECT state,handler_migration FROM iam.grantable_action WHERE action_key=${a.action_key}`;
      const [k]=await admin`SELECT work_class FROM sas.action_work_class WHERE action_key=${a.action_key}`;
      r.k1[a.action_key]=g?g.state:null;r.k5[a.action_key]=k?k.work_class:null;
      if(!on){ok(!g||g.handler_migration<'058',`${a.action_key}: no B03 K-1 row before ${mig}`);continue;}
      if(a.state==='HELD_NO_ROUTE'){ok(!g&&!k,`${a.action_key}: not routed, no K-1 / K-5 row`);continue;}
      const held=a.state.startsWith('HELD');
      ok(g&&g.state===(held?'HELD':'SUPPORTED'),`${a.action_key}: K-1 ${held?'HELD':'SUPPORTED'}`);
      if(held)ok(!k,`${a.action_key}: HELD, refused before admission, no K-5 row`);
      else ok(k&&k.work_class===a.work_class_candidate,`${a.action_key}: K-5 ${a.work_class_candidate}`);
    }
    for(const a of (REG.reads_and_jobs??[]).filter(a=>a.slice===sl)){
      const [g]=await admin`SELECT state FROM iam.grantable_action WHERE action_key=${a.action_key}`;
      const [k]=await admin`SELECT work_class FROM sas.action_work_class WHERE action_key=${a.action_key}`;
      r.k1[a.action_key]=g?g.state:null;r.k5[a.action_key]=k?k.work_class:null;
      if(!on||!a.k1){ok(!g&&!k,`${a.action_key}: no K-1/K-5 row (${on?'private job':'before '+mig})`);continue;}
      ok(g?.state==='SUPPORTED'&&k?.work_class===a.work_class_candidate,`${a.action_key}: K-1 SUPPORTED, K-5 ${a.work_class_candidate}`);
    }
    o.slices[sl]=r;
  }
});
const FE=JSON.parse(readFileSync(new URL('../'+REG.forward_edges,import.meta.url),'utf8'));
const nullOnly=async(tbl,col)=>{
  const [x]=await admin`SELECT to_regclass(${tbl}) IS NOT NULL AS tbl,
      EXISTS(SELECT FROM pg_attribute WHERE attrelid=to_regclass(${tbl}) AND attname=${col} AND NOT attisdropped AND attnum>0) AS col,
      (SELECT count(*)::int FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
        WHERE c.conrelid=to_regclass(${tbl}) AND c.contype='f' AND a.attname=${col}) AS fk,
      EXISTS(SELECT FROM pg_constraint c WHERE c.conrelid=to_regclass(${tbl}) AND c.contype='c' AND c.convalidated
        AND pg_get_constraintdef(c.oid)=format('CHECK ((%I IS NULL))',${col}::text)) AS null_check`;
  return x;};
await test('S0-06',async(o,ok)=>{
  ok(FE.a5.length===4,'four A5 tables');
  for(const e of FE.a5){
    const x=await nullOnly(e.table,e.column);const [g]=await admin`SELECT to_regclass(${e.target}) IS NULL AS absent`;
    o[e.target]={disposition:e.disposition,column:`${e.table}.${e.column}`,...x,target_absent:g.absent};
    ok(g.absent,`${e.target}: not created`);ok(x.col&&x.fk===0&&x.null_check,`${e.table}.${e.column}: present, no FK, CHECK IS NULL`);
  }
  ok(JSON.stringify(FE.a5.map(e=>e.disposition))===JSON.stringify(['CLOSED_OPTIONAL_LINK','CLOSED_OPTIONAL_LINK','HELD','HELD']),'A5 dispositions as ruled');
});
await test('S0-07',async(o,ok)=>{
  const E=FE.edges;o.edges=E.length;ok(E.length===86&&new Set(E.map(e=>e.id)).size===86,'exactly 86 unique edges');
  const heldIds=new Set(['FE-081','FE-087','FE-129','FE-130']);
  for(const e of E){const want=(e.table==='ops.effect_binding'||heldIds.has(e.id))?'HELD':'CLOSED_OPTIONAL_LINK';
    ok(e.disposition===want,`${e.id}: disposition ${want} as ruled`);}
  const applied=new Set((await admin`SELECT name FROM foundation.migration`).map(r=>r.name.slice(0,3)));
  const owner=t=>Object.entries(REG.slice_tables).find(([,ts])=>ts.includes(t))?.[0];
  const PRESENT_TARGET={'rpt.metric_definition':'S1R'};
  const tally={absent_column:0,null_check:0,insert_refused:0,skipped_unapplied:0};o.by_edge={};
  for(const e of E){
    const sl=owner(e.table);
    if(sl&&!applied.has(REG.migrations_provisional[sl])){tally.skipped_unapplied++;o.by_edge[e.id]='SKIPPED: '+e.table+' ('+sl+') not applied';continue;}
    const x=await nullOnly(e.table,e.column);ok(x.tbl,`${e.id}: ${e.table} exists`);ok(x.fk===0,`${e.id}: no FK on ${e.column}`);
    const [g]=await admin`SELECT to_regclass(${e.target}) IS NOT NULL AS present`;
    if(PRESENT_TARGET[e.target]){
      const n=(await admin.unsafe(`SELECT count(*)::int n FROM ${e.target}`))[0].n;ok(g.present&&n===0,`${e.id}: ${e.target} (${PRESENT_TARGET[e.target]}) has zero rows`);
    }else ok(!g.present,`${e.id}: target ${e.target} not created (no pull-forward)`);
    let how;
    if(!x.col)how='absent_column';
    else if(x.null_check)how='null_check';
    else if(e.table==='ops.effect_binding'&&e.disposition==='HELD'){
      const r=await admin.begin(async tx=>{let out;try{await tx.savepoint(s=>s`INSERT INTO ops.effect_binding (id) VALUES (gen_random_uuid())`);out='OK';}
        catch(err){out=`${err.code}:${err.message}`;}return out;}).catch(err=>`${err.code}:${err.message}`);
      ok(r.startsWith('55000:HELD: EFFECT_KIND_NOT_ADMITTED'),`${e.id}: ops.effect_binding refuses every insert`);how='insert_refused';
    }else{how='NOT_ENFORCED';ok(false,`${e.id}: ${e.table}.${e.column} is not DB-enforced NULL`);}
    if(how in tally)tally[how]++;o.by_edge[e.id]=how;
  }
  o.tally=tally;
});
await test('S0-08',async(o,ok)=>{
  // C017 (canonical 057): api._create_native_site is the only body that inserts org.site; no B03 function writes a site or a scope.
  const fn=await admin`SELECT n.nspname||'.'||p.proname AS f,
      p.prosrc ~* 'insert[[:space:]]+into[[:space:]]+org[.]site[[:space:](]' AS site, p.prosrc ~* 'insert[[:space:]]+into[[:space:]]+iam[.]scope_registry[[:space:](]' AS scope
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')`;
  o.site_writers=fn.filter(r=>r.site).map(r=>r.f).sort();
  ok(JSON.stringify(o.site_writers)==='["api._create_native_site"]','the single native site writer only');
  const dir=new URL('../migrations/',import.meta.url),files=readdirSync(dir).filter(f=>Object.values(REG.migrations_provisional).some(m=>m&&f.startsWith(m+'_')));
  const b03=new Set(files.flatMap(f=>[...readFileSync(new URL(f,dir),'utf8').matchAll(/CREATE(?: OR REPLACE)? FUNCTION ([a-z_]+\.[a-z_0-9]+)/g)].map(m=>m[1])));
  o.b03_functions=b03.size;o.b03_files=files;
  o.b03_scope_or_site_writers=fn.filter(r=>(r.site||r.scope)&&b03.has(r.f)).map(r=>r.f);
  ok(files.length===Object.values(REG.migrations_provisional).filter(Boolean).length&&b03.size>0,'every B03 migration read');
  ok(o.b03_scope_or_site_writers.length===0,'no B03 function inserts org.site or iam.scope_registry');
  const [c]=await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='api' AND p.proname='_create_native_site' AND p.prosecdef AND NOT has_function_privilege('c10_app_writer',p.oid,'EXECUTE')`;
  ok(c.n===1,'the helper is private (definer, no app EXECUTE)');
});
const after=await census();
const d={};for(const k of new Set([...Object.keys(before),...Object.keys(after)])){const x=(after[k]??0)-(before[k]??0);if(x)d[k]=x;}
await test('S0-NW',async(o,ok)=>{o.changed=d;ok(Object.keys(d).length===0,'nothing written');});
}finally{await admin.end();}
const failed=Object.entries(OUT).filter(([,v])=>v.status!=='PASS').map(([k])=>k);
console.log(JSON.stringify({b03_s0_postgres:failed.length?'fail':'pass',failed,tests:OUT},null,1));
process.exit(failed.length?1:0);
