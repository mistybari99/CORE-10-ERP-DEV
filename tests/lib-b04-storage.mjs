// B04 storage-slice suite (D-19, D-24): checks a real PostgreSQL database against the generated slice spec b04/design/<slice>.json, which
// gen_storage.py derives from the locked Master table / command designs. SYNTHETIC data only, a throwaway database.
//   T-01  structure, per table: FORCE RLS, append-only, no client / PUBLIC / definer write, no write policy; <t>_unadmitted CHECK (false);
//         exact Master columns in order and NOT NULL set; every unique key; every FK by name, validated, to its exact target, led by an index;
//         closed links CHECK (col IS NULL): forward optional with no FK, C029 lot / C032 variant with the Master FK kept; required forward
//         columns NOT NULL with no FK;
//         new schemas give the app role no USAGE.
//   T-02  no writer: no function inserts, updates or deletes any table of the slice; no slice function's text matches the B02 K-3
//         G-object pattern (configuration engine 055, H09), not even in a HELD message (D-29).
//   T-03  every command of the slice HELD 55000 before authority with its exact reason and re-entry; unbound 42501; malformed 23514;
//         K-1 row (kind, handler, migration, HELD); no K-5 row. A Master held contract under 07E35R DENY_NO_BUILD (MC04 combined
//         ruling 2026-12-11 A5) has no route at all: no function of its name in any schema, no K-1 row, no K-5 row.
//   T-04  direct writes: app role 42501; owner UPDATE / DELETE / TRUNCATE refused; owner INSERT of a valid row refused by the physical hold.
//   T-05  check preview (acceptance:false, D-14): in ONE rolled-back transaction, with ONLY the *_unadmitted CHECKs of the slice dropped and
//         session_replication_role = replica (FK and history triggers off; every CHECK, key and NOT NULL still on), the Master sample row of
//         every table is accepted, and each named invariant CHECK refuses its own violating row. Nothing survives; every hold is back.
// D-30 (Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211): a command listed in spec.built has a real writer. Its produced tables have no
// <t>_unadmitted CHECK; instead the producer guard trigger guard_b04_producer refuses every insert not made by c10_definer (T-04: the table
// owner's insert is 55000), c10_definer has INSERT only and the one c10_definer_insert policy (T-01); T-02 allows exactly the built writers;
// T-03 checks K-1 SUPPORTED and the K-5 work class of a built command (its behaviour is the slice suite's own W-cases).
// A private engine (spec.engines, card #170 E2 migration 116) produces slice tables the same way (produced_by names it, guard_b04_producer, the
// one insert policy) but is no command: T-02 allows it and pins it definer-only with no K-1 row; its behaviour is its own engine suite.
// A table whose state moves on (state_progress, card #172 E4 migration 136: the state of a purchase order follows its receipts) is still produced
// the same way, and only that state moves: T-01 checks that c10_definer may update exactly the named columns and delete nothing, that the history
// trigger refuses everybody else and that the named guard sees every update. Every other table's history trigger refuses everybody.
import {readFileSync} from 'node:fs';
import {harness,uuid,refusal,UNBOUND} from './lib-b04.mjs';

export async function storageSuite(slice,receiptKey,{notRun=[],extraTests=null,worlds:worldSpec=null,beforePin=null,members=[]}={}){
  const spec=JSON.parse(readFileSync(new URL(`../b04/design/${slice}.json`,import.meta.url),'utf8'));
  const H=await harness('b04'+slice.toLowerCase(),['clerk','other',...members]);
  const BUILT=spec.built??{};
  const {admin,w,S,key,as,unbound,census,delta,nw,test,setup,finish}=H;
  const empty=c=>Object.keys(c).length===0;
  const TABLES=Object.keys(spec.tables),HELD_TABLES=TABLES.filter(t=>!spec.tables[t].produced_by);
  const worlds=await setup(worldSpec??{a:['clerk'],b:['other']},beforePin?{beforePin:o=>beforePin(H,o)}:{});
  const A=worlds.a;
  for(const c of Object.keys(spec.commands))await A.grant('clerk',c);

  await test('T-01',async(o,ok)=>{
    for(const s of spec.schemas_created){const [x]=await admin`SELECT to_regnamespace(${s}) IS NOT NULL AS e, has_schema_privilege('c10_app_writer',${s},'USAGE') AS app`;
      ok(x.e&&!x.app,`schema ${s}: exists, no app USAGE`);}
    for(const t of TABLES){const ts=spec.tables[t],n=t.split('.')[1];const r={};o[t]=r;
      const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
          EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56 AND g.tgfoid='iam.reject_identity_retarget'::regproc) AS append_only,
          (SELECT string_agg(coalesce(substring(pg_get_triggerdef(g.oid) FROM ' WHEN (.*) EXECUTE FUNCTION '),'ALWAYS'),';') FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal
             AND (g.tgtype&1)=0 AND (g.tgtype&56)=56 AND g.tgfoid='iam.reject_identity_retarget'::regproc) AS history_when,
          (SELECT string_agg(a.attname,',' ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege('c10_definer',c.oid,a.attnum,'UPDATE')) AS definer_update,
          (SELECT string_agg(g.tgfoid::regproc::text,',') FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND g.tgenabled='O' AND g.tgqual IS NULL AND g.tgattr::text='' AND (g.tgtype&19)=19) AS row_update_guards,
          has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') AS client,
          EXISTS(SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee=0) AS public_acl,
          has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE') AS definer_write,has_table_privilege('c10_definer',c.oid,'INSERT') AS definer_insert,
          (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname=split_part(${t},'.',1) AND p.tablename=c.relname AND p.cmd<>'SELECT') AS write_policies,
          (SELECT string_agg(p.policyname||':'||p.cmd,',') FROM pg_policies p WHERE p.schemaname=split_part(${t},'.',1) AND p.tablename=c.relname AND p.cmd<>'SELECT') AS write_policy_names,
          EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname='guard_b04_producer' AND NOT g.tgisinternal) AS producer_guard,
          (SELECT string_agg(attname,',' ORDER BY attnum) FROM pg_attribute WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped) AS cols,
          (SELECT string_agg(attname,',' ORDER BY attname) FROM pg_attribute WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped AND attnotnull) AS nn
        FROM pg_class c WHERE c.oid=to_regclass(${t})`;
      if(!x){ok(false,t+': exists');continue;}
      const sp=ts.state_progress;
      ok(x.definer_update===(sp?[...sp.columns].sort().join(','):null),t+': c10_definer may update '+(sp?'only '+sp.columns.join(', '):'no column'));
      ok(x.history_when===(sp?`((CURRENT_USER <> 'c10_definer'::name))`:'ALWAYS'),t+': the history trigger refuses '+(sp?'everybody but c10_definer':'everybody'));
      if(sp){r.state_progress=sp.columns;
        ok(ts.produced_by&&x.rls&&x.append_only&&!x.client&&!x.public_acl&&!x.definer_write&&x.definer_insert&&x.write_policies===2
          &&x.write_policy_names.split(',').sort().join()==='c10_definer_insert:INSERT,c10_definer_update:UPDATE'&&x.producer_guard&&(x.row_update_guards??'').split(',').includes(sp.guard),
          t+': as a produced table, and its state moves only through '+sp.guard);}
      else if(ts.produced_by){r.produced_by=ts.produced_by;
        ok(x.rls&&x.append_only&&!x.client&&!x.public_acl&&!x.definer_write&&x.definer_insert&&x.write_policy_names==='c10_definer_insert:INSERT'&&x.producer_guard,
          t+': FORCE RLS, append-only, no client / PUBLIC write; c10_definer INSERT only, behind the producer guard (D-30, '+ts.produced_by+')');}
      else ok(x.rls&&x.append_only&&!x.client&&!x.public_acl&&!x.definer_write&&!x.definer_insert&&x.write_policies===0&&!x.producer_guard,t+': FORCE RLS, append-only, no client / PUBLIC / definer write');
      ok(x.cols===ts.columns.join(','),t+': exact Master columns');
      ok(x.nn===[...new Set([...ts.not_null,'id'])].sort().join(','),t+': exact NOT NULL set');
      const defs=Object.fromEntries((await admin`SELECT conname, pg_get_constraintdef(oid) d, convalidated v, contype FROM pg_constraint WHERE conrelid=to_regclass(${t})`).map(r=>[r.conname,r]));
      if(ts.produced_by)ok(!defs[n+'_unadmitted'],t+': no '+n+'_unadmitted (produced by '+ts.produced_by+')');
      else ok(defs[n+'_unadmitted']?.d==='CHECK (false)',t+': '+n+'_unadmitted CHECK (false)');
      const uq=Object.values(defs).filter(d=>d.contype==='u').map(d=>d.d.replace(/^UNIQUE (NULLS NOT DISTINCT )?\(|\)$/g,''));
      for(const k of ts.uniques)ok(uq.includes(k.join(', ')),t+': unique ('+k.join(', ')+')');
      for(const f of ts.fks){const d=defs[f.name];
        ok(d&&d.v&&d.d===`FOREIGN KEY (${f.columns.join(', ')}) REFERENCES ${f.target}(${f.target_columns.join(', ')}) ON DELETE RESTRICT`,t+': FK '+f.name+' validated to '+f.target);}
      const fkn=Object.values(defs).filter(d=>d.contype==='f').length;r.fks=fkn;
      ok(fkn===ts.fks.length+(ts.columns.includes('tenant_id')?1:0),t+': no FK beyond the spec');
      for(const [c,why] of ts.closed_links){const has=Object.values(defs).some(d=>d.d===`CHECK ((${c} IS NULL))`);
        const fk=Object.values(defs).some(d=>d.contype==='f'&&d.d.startsWith(`FOREIGN KEY (tenant_id, ${c})`));
        // a forward link (target in a later package) has no FK; a C029 / C032 hold keeps the Master FK to its existing HELD target
        ok(has&&(why.startsWith('C0')?fk:!fk),t+': '+c+' closed, NULL only ('+why+(why.startsWith('C0')?', Master FK kept':', no FK')+')');}
      for(const [c,tg] of ts.forward_required){const fk=Object.values(defs).some(d=>d.contype==='f'&&d.d.includes(c));
        ok(ts.not_null.includes(c)&&!fk,t+': '+c+' -> '+tg+' required forward link: NOT NULL kept, no FK (table HELD, Q-4)');}
      for(const k of Object.keys(ts.extra?.checks??{})){const d=Object.entries(defs).find(([nm])=>nm.endsWith('_'+k)||nm===n+'_'+k);ok(!!d,t+': invariant CHECK '+k);}
    }
    o.unindexed_fks=(await admin`SELECT c.conrelid::regclass::text||':'||c.conname AS fk FROM pg_constraint c
      WHERE c.conrelid = ANY(${TABLES}::regclass[]) AND c.contype='f' AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid
        AND (i.indkey::int2[])[0:array_length(c.conkey,1)-1]=c.conkey) ORDER BY 1`).map(r=>r.fk);
    ok(o.unindexed_fks.length===0,'every FK of the slice is led by an index');
  });

  await test('T-02',async(o,ok)=>{
    const names=TABLES.map(t=>t.split('.')[1]).join('|');
    o.writers=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prosrc ~* ${'(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+"?(inv|pay|pur|tre|fin)"?\\s*\\.\\s*"?('+names+')\\M'} ORDER BY 1`).map(r=>r.f);
    // a private engine (spec.engines, card #170 E2): a definer-only SECURITY DEFINER function with no K-1 row that produces slice tables
    const allowed=[...Object.values(BUILT).filter(b=>b.produces.length).map(b=>'api.'+b.fn),...Object.entries(spec.engines??{}).filter(([,e])=>e.produces.length).map(([fn])=>'api.'+fn),
      ...TABLES.flatMap(t=>spec.tables[t].state_progress?.writers??[])].sort();o.allowed=allowed;
    ok(JSON.stringify(o.writers)===JSON.stringify(allowed),allowed.length?'only the built writers and private engines write the slice tables (D-30)':'nothing writes the slice tables');
    for(const [fn,e] of Object.entries(spec.engines??{})){
      const [x]=await admin`SELECT bool_and(p.prosecdef) def, bool_and(pg_get_userbyid(p.proowner)='c10_definer') owner,
          bool_or(has_function_privilege('c10_app_writer',p.oid,'EXECUTE') OR has_function_privilege('c10_app_reader',p.oid,'EXECUTE')) client,
          (SELECT count(*)::int FROM iam.grantable_action g WHERE g.handler=${fn}) k1, count(*)::int n FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname=${fn}`;
      o['engine:'+fn]=x;ok(x.n===1&&x.def&&x.owner&&!x.client&&x.k1===0,fn+': private engine (SECURITY DEFINER, owned by c10_definer, no client EXECUTE, no K-1 row), migration '+e.migration);
      for(const t of e.produces)ok(spec.tables[t]?.produced_by?.startsWith('api.'+fn),t+': produced_by names the engine '+fn);}
    // K-3 (B02 configuration engine, 055): no slice function's text matches the B02 G-object pattern that
    // tests/b02-configuration-engine-postgres.mjs H09 scans, not even inside a HELD message (D-29).
    const fns=[...Object.values(spec.commands),...Object.values(BUILT)].map(c=>c.fn);
    o.k3_g_refs=(await admin`SELECT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='api' AND p.proname = ANY(${fns}) AND p.prosrc ~ ${'(pol\\.attribute_schema|pol\\.tracking_version|pol\\.configuration_assignment_event|\\msim\\.|ops\\.configuration_source_member|ops\\.configuration_consumption_receipt|api\\.define_attribute|api\\.resolve_effective_configuration|api\\.enable_tracking|api\\.create_impact_preview|api\\.publish_configuration_assignment|api\\.reset_configuration_assignment)'} ORDER BY 1`).map(r=>r.f);
    ok(o.k3_g_refs.length===0,'no slice function text matches the B02 K-3 G-object pattern (H09)');
  });

  await test('T-03',async(o,ok)=>{
    for(const [cmd,c] of Object.entries(spec.commands)){
      const req={probe:uuid()},call=(who,conn)=>conn(tx=>tx`SELECT * FROM ${tx.unsafe('api.'+c.fn)}(${S(who)},${A.T}::uuid,${tx.json(req)},${key(c.fn)})`);
      const x=await nw(()=>call('clerk',f=>as('clerk',f)));o[cmd]=x.out;ok(x.out===c.message&&empty(x.changed),cmd+': HELD, exact reason, nothing written');
      const y=await nw(()=>call('other',f=>as('other',f)));ok(y.out===c.message&&empty(y.changed),cmd+': HELD before authority');
      const z=await nw(()=>call('clerk',unbound));ok(z.out===UNBOUND&&empty(z.changed),cmd+': unbound 42501');
      const bad=await nw(()=>as('clerk',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+c.fn)}(${S('clerk')},${A.T}::uuid,${tx.json('x')},${key(c.fn)})`));
      ok(bad.out===`23514:${c.fn}_request_invalid`&&empty(bad.changed),cmd+': malformed 23514');
      const [g]=await admin`SELECT subject_kind,handler,handler_migration,state,first_owner_default FROM iam.grantable_action WHERE action_key=${cmd}`;
      ok(g&&g.subject_kind===c.kind&&g.handler===c.fn&&g.handler_migration===spec.migration&&g.state==='HELD'&&!g.first_owner_default,cmd+': K-1 '+c.kind+' HELD at '+spec.migration);
      const [k5]=await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key=${cmd}`;ok(k5.n===0,cmd+': no K-5 row');}
    for(const [cmd,c] of Object.entries(spec.no_route??{})){
      const [x]=await admin`SELECT (SELECT count(*)::int FROM pg_proc WHERE proname=${c.fn}) fns,
        (SELECT count(*)::int FROM iam.grantable_action WHERE action_key=${cmd}) k1,(SELECT count(*)::int FROM sas.action_work_class WHERE action_key=${cmd}) k5`;
      o['no_route:'+cmd]=x;ok(x.fns===0&&x.k1===0&&x.k5===0,cmd+': held contract, no route, no K-1, no K-5 (A5)');}
    for(const [cmd,c] of Object.entries(BUILT)){
      const migration=c.migration??spec.migration;
      const z=await nw(()=>unbound(tx=>tx`SELECT * FROM ${tx.unsafe('api.'+c.fn)}(${S('clerk')},${A.T}::uuid,${tx.json({})},${key(c.fn)})`));
      ok(z.out===UNBOUND&&empty(z.changed),cmd+': unbound 42501');
      const bad=await nw(()=>as('clerk',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+c.fn)}(${S('clerk')},${A.T}::uuid,${tx.json('x')},${key(c.fn)})`));
      ok(bad.out===`23514:${c.fn}_request_invalid`&&empty(bad.changed),cmd+': malformed 23514');
      const [g]=await admin`SELECT subject_kind,handler,handler_migration,state,first_owner_default FROM iam.grantable_action WHERE action_key=${cmd}`;
      ok(g&&g.subject_kind===c.kind&&g.handler===c.fn&&g.handler_migration===migration&&g.state==='SUPPORTED'&&!g.first_owner_default,cmd+': K-1 '+c.kind+' SUPPORTED at '+migration);
      const [k5]=await admin`SELECT work_class,handlers::text h,handler_migration m FROM sas.action_work_class WHERE action_key=${cmd}`;
      o['built:'+cmd]={k1:g,k5};ok(k5&&k5.work_class===c.work_class&&k5.h==='{'+c.fn+'}'&&k5.m===migration,cmd+': K-5 '+c.work_class+' at '+migration);}
  });

  const row=(t,over={})=>{const id=uuid(),s={...spec.tables[t].sample,...(spec.tables[t].extra?.valid??{}),...over};
    const cols=Object.keys(s);return `INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map(c=>String(s[c]).replaceAll('$id',`'${id}'::uuid`)).join(',')})`;};
  await test('T-04',async(o,ok)=>{
    for(const t of TABLES){const n=t.split('.')[1];
      const r=await refusal(()=>w`INSERT INTO ${w.unsafe(t)} (id) VALUES (${uuid()})`);ok(r.startsWith('42501:'),t+': app role 42501');
      const u=await refusal(()=>admin`UPDATE ${admin.unsafe(t)} SET id=id`),d=await refusal(()=>admin`DELETE FROM ${admin.unsafe(t)}`);
      const tr=await refusal(()=>admin`TRUNCATE ${admin.unsafe(t)}`);
      ok(u===`23514:${n} identity is immutable`&&d===u&&(tr===u||tr==='0A000:cannot truncate a table referenced in a foreign key constraint'),t+': update / delete / truncate refused');
      if(spec.tables[t].produced_by){const x=await nw(()=>admin.unsafe(row(t)));
        o[t]=x.out;ok(x.out===`55000:HELD: ${t} is produced only by its B04 ${slice} writer (D-30)`&&empty(x.changed),t+': owner insert refused by the producer guard');continue;}
      const x=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(row(t));}));
      o[t]=x.out;ok(x.out.startsWith('23514:')&&x.out.includes(n+'_unadmitted')&&empty(x.changed),t+': owner insert of a valid row refused by the physical hold');}
  });

  await test('T-05',async(o,ok)=>{
    o.acceptance=false;const before=await census();const ROLL=new Error('rollback');const r={};
    const probe=async(tx,sql)=>{await tx`SAVEPOINT p`;try{await tx.unsafe(sql);await tx`RELEASE SAVEPOINT p`;return 'OK';}
      catch(e){await tx`ROLLBACK TO SAVEPOINT p`;return e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
    try{await admin.begin(async tx=>{
      for(const t of HELD_TABLES)await tx.unsafe(`ALTER TABLE ${t} DROP CONSTRAINT ${t.split('.')[1]}_unadmitted`);
      await tx`SET LOCAL session_replication_role=replica`;
      for(const t of TABLES){r[t+':sample']=await probe(tx,row(t));
        for(const [k,over] of Object.entries(spec.tables[t].extra?.bad??{}))r[t+':'+k]=await probe(tx,row(t,over));}
      throw ROLL;});}catch(e){if(e!==ROLL)throw e;}
    o.r=r;
    for(const t of TABLES){const n=t.split('.')[1];ok(r[t+':sample']==='OK',t+': Master sample row accepted (got '+r[t+':sample']+')');
      for(const k of Object.keys(spec.tables[t].extra?.bad??{}))ok(r[t+':'+k]?.startsWith('23514:')&&r[t+':'+k].includes(`"${n}_${k}"`),t+': '+k+' refuses its violating row (got '+r[t+':'+k]+')');}
    const after=await census();o.changed=delta(before,after);ok(empty(o.changed),'nothing survives the preview');
    const [c]=await admin`SELECT count(*)::int n FROM pg_constraint WHERE conrelid = ANY(${TABLES}::regclass[]) AND conname LIKE '%\_unadmitted'`;
    ok(c.n===HELD_TABLES.length,'every hold is back after the rollback');
  });

  if(extraTests)await extraTests(H,spec,{A,worlds,empty});
  for(const [id,why,reentry] of notRun)H.notRun(id,why,reentry);
  await finish(receiptKey);
}
