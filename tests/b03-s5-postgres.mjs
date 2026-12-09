// B03 pre-build slice S5 (migration 064, provisional): opening and import, legacy identity crosswalk (receipt key b03_s5_postgres). Real
// PostgreSQL, SYNTHETIC data only, a throwaway database. Every S5 writer is a safe HOLD in B03 (bundle §S5, §3.4, §3.5, §4.1, §4.2):
//   O5-01  the five tables (T/244 mdm.opening_batch, T/240 mdm.import_row, T/478 mdm.legacy_identity_source_manifest, T/239
//          mdm.identity_crosswalk, T/479 mdm.identity_crosswalk_typed_target): FORCE RLS, append-only, producer guard, no client privilege,
//          no INSERT for the definer (no producer in B03); the R02 keys and FKs; T/479 kind enum without HR / ASSET (F-S5-1, B06), its
//          hr_worker_id / ast_asset_id columns without FK, and its target bound to the parent canonical_ref by a composite FK.
//   O5-02  C/21 StageOpening: request shape 23514; a valid request 55000 OPENING_EVIDENCE_PAIR_NOT_ADMITTED before authority (E-1, Q-1),
//          with or without a grant; an unbound subject 42501. Nothing written.
//   O5-03  C/22 ApproveOpening: request shape 23514; a valid request 55000 OPENING_POSTING_HELD (B04); no ops.committed_effect_slot (T273)
//          row (bundle K-7 negative test, C035). Nothing written.
//   O5-04  C/188 RegisterIdentityCrosswalk: request shape 23514; a valid request 55000 CROSSWALK_HELD (held 0.26r). Nothing written.
//   O5-05  PrepareLegacyIdentitySourceManifest: held contract with no route: no api function, no K-1 / K-5 row.
//   O5-06  producer guards: a direct owner insert into each table refuses 55000 with its hold key; update / delete / truncate refused.
//   O5-07  structural CHECKs (triggers and FKs off in a rolled-back transaction, CHECKs on): typed_facts schema, T/479 exactly one
//          target matching the kind, HR / ASSET refused, hashes and kinds.
//   O5-08  registry: K-1 StageOpening, RegisterIdentityCrosswalk (NONMONETARY) and ApproveOpening (MONETARY) HELD (064), no K-5 row;
//          handlers definer-owned with a pinned search_path; no SECURITY DEFINER outside api; no committed effect slot anywhere.
// Usage: node tests/b03-s5-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,UNBOUND} from './lib-b03.mjs';

const H=await harness('s5',['adm','none']);
const {admin,S,key,as,unbound,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const HEX=c=>c.repeat(64);
const defs=async t=>(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) ORDER BY 1`).map(r=>r.d);
const TABLES=['mdm.opening_batch','mdm.import_row','mdm.legacy_identity_source_manifest','mdm.identity_crosswalk','mdm.identity_crosswalk_typed_target'];

const stage=(k,T,q,s=k)=>as(k,tx=>tx`SELECT * FROM api.stage_opening(${S(s)},${T}::uuid,${tx.json(q)},${key('stage')})`);
const approve=(k,T,q)=>as(k,tx=>tx`SELECT * FROM api.approve_opening(${S(k)},${T}::uuid,${tx.json(q)},${key('approve')})`);
const crosswalk=(k,T,q)=>as(k,tx=>tx`SELECT * FROM api.register_identity_crosswalk(${S(k)},${T}::uuid,${tx.json(q)},${key('xw')})`);
const MAPPING={template_version_id:uuid(),header_row:1,source_timezone:'UTC',mappings:[{source_column:'qty',target_key:'qty',required:true}],
  blank_policy:'UNKNOWN_NOT_ZERO'};
const STAGE={as_of:new Date(Date.now()-3_600_000).toISOString(),artifact_id:uuid(),source_hash:HEX('a'),row_mapping:MAPPING};
const APPROVE={batch_id:uuid(),review_receipt_id:uuid()};
const XW={legacy_namespace:'legacy.synthetic',legacy_key:'L-0001',canonical_ref:uuid(),subject_kind:'mdm.item',source_hash:HEX('b'),
  review_id:uuid(),source_snapshot_id:uuid(),canonical_scope_id:uuid()};
const without=(o,k)=>{const x={...o};delete x[k];return x;};

let A;
try{
({A}=await setup({A:['adm','none']}));

await test('O5-01',async(o,ok)=>{
  o.tables={};
  for(const t of TABLES){
    const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
        EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56) AS append_only,
        EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname LIKE 'guard_b03_%') AS guard,
        has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS client,
        has_table_privilege('c10_definer',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') AS definer_write
      FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o.tables[t]=x??null;ok(x&&x.rls&&x.append_only&&x.guard&&!x.client&&!x.definer_write,`${t}: FORCE RLS, append-only, guard, no client or definer write`);
  }
  const ob=await defs('mdm.opening_batch');o.opening_batch=ob;
  ok(ob.includes('UNIQUE (tenant_id, entity_id, source_hash, as_of)'),'T/244 unique (tenant, entity, source_hash, as_of)');
  ok(ob.includes('FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT')
    &&ob.includes('FOREIGN KEY (tenant_id, artifact_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT'),'T/244 FKs');
  const [nn]=await admin`SELECT attnotnull FROM pg_attribute WHERE attrelid='mdm.opening_batch'::regclass AND attname='artifact_id'`;ok(nn?.attnotnull===true,'artifact_id NOT NULL');
  const ir=await defs('mdm.import_row');o.import_row=ir;
  ok(ir.includes('UNIQUE (tenant_id, batch_id, row_key)')&&ir.includes('FOREIGN KEY (tenant_id, batch_id) REFERENCES mdm.opening_batch(tenant_id, id) ON DELETE RESTRICT'),'T/240 key and FK');
  const mf=await defs('mdm.legacy_identity_source_manifest');o.manifest=mf;
  ok(mf.includes('UNIQUE (tenant_id, scope_id, namespace, source_digest, record_membership_digest)'),'T/478 unique');
  ok(['FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT',
      'FOREIGN KEY (tenant_id, source_provenance_id) REFERENCES ops.artifact_provenance(tenant_id, id) ON DELETE RESTRICT',
      'FOREIGN KEY (tenant_id, producer_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT'].every(d=>mf.includes(d)),'T/478 FKs');
  const xw=await defs('mdm.identity_crosswalk');o.crosswalk=xw;
  ok(['FOREIGN KEY (tenant_id, review_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT',
      'FOREIGN KEY (tenant_id, source_snapshot_id) REFERENCES mdm.legacy_identity_source_manifest(tenant_id, id) ON DELETE RESTRICT',
      'FOREIGN KEY (tenant_id, canonical_scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT',
      'FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT'].every(d=>xw.includes(d)),'T/239 FKs');
  o.verified_unique=(await admin`SELECT pg_get_indexdef(i.indexrelid) d FROM pg_index i WHERE i.indrelid='mdm.identity_crosswalk'::regclass AND i.indisunique AND i.indpred IS NOT NULL`).map(r=>r.d);
  ok(o.verified_unique.length===1&&o.verified_unique[0].includes('(tenant_id, legacy_namespace, subject_kind, legacy_key)')
    &&o.verified_unique[0].includes('source_snapshot_id IS NOT NULL')&&o.verified_unique[0].includes('canonical_scope_id IS NOT NULL'),'T/239 one scoped legacy key per verified mapping');
  const tt=await defs('mdm.identity_crosswalk_typed_target');o.typed_target=tt;
  ok(tt.includes('UNIQUE (tenant_id, crosswalk_id)'),'T/479 one typed target per crosswalk');
  ok(tt.includes('FOREIGN KEY (tenant_id, crosswalk_id, kind, target_id) REFERENCES mdm.identity_crosswalk(tenant_id, id, canonical_ref_kind, canonical_ref) ON DELETE RESTRICT'),
    'T/479 target equals the parent canonical_ref and kind');
  const kindCheck=tt.find(d=>d.startsWith('CHECK ((kind = ANY'));o.kind_check=kindCheck;
  ok(kindCheck&&!kindCheck.includes('hr.worker')&&!kindCheck.includes('ast.asset')&&kindCheck.includes('mdm.unit'),'T/479 kind enum without HR / ASSET (B06)');
  ok(!tt.some(d=>d.includes('hr_worker_id) REFERENCES')||d.includes('ast_asset_id) REFERENCES')),'no FK to the absent hr.worker / ast.asset');
  for(const [k,t] of [['mdm_item_id','mdm.item'],['mdm_party_id','mdm.party'],['mdm_unit_id','mdm.unit'],['mdm_item_variant_id','mdm.item_variant'],
    ['org_business_id','org.business'],['org_site_id','org.site'],['org_location_id','org.location'],['org_legal_entity_id','org.legal_entity']])
    ok(tt.includes(`FOREIGN KEY (tenant_id, ${k}) REFERENCES ${t}(tenant_id, id) ON DELETE RESTRICT`),`T/479 FK ${k}`);
});

await test('O5-02',async(o,ok)=>{
  o.unbound=await refusal(()=>unbound(tx=>tx`SELECT * FROM api.stage_opening(${S('adm')},${A.T}::uuid,${tx.json(STAGE)},${key('u')})`));
  ok(o.unbound===UNBOUND,'unbound subject 42501');
  const bad={missing_artifact:without(STAGE,'artifact_id'),bad_hash:{...STAGE,source_hash:'ABC'},extra:{...STAGE,posting:true},bad_as_of:{...STAGE,as_of:'yesterday'},
    bad_artifact:{...STAGE,artifact_id:'x'},no_mapping:without(STAGE,'row_mapping'),empty_mappings:{...STAGE,row_mapping:{...MAPPING,mappings:[]}},
    many_mappings:{...STAGE,row_mapping:{...MAPPING,mappings:Array.from({length:301},(_,i)=>({source_column:'c'+i,target_key:'k'+i,required:false}))}},
    header_zero:{...STAGE,row_mapping:{...MAPPING,header_row:0}},bad_blank:{...STAGE,row_mapping:{...MAPPING,blank_policy:'ZERO'}},
    required_text:{...STAGE,row_mapping:{...MAPPING,mappings:[{source_column:'qty',target_key:'qty',required:'yes'}]}},
    mapping_extra:{...STAGE,row_mapping:{...MAPPING,mappings:[{source_column:'qty',target_key:'qty',required:true,factor:2}]}},
    bad_conversion:{...STAGE,row_mapping:{...MAPPING,mappings:[{source_column:'qty',target_key:'qty',required:true,conversion_version_id:'v1'}]}}};
  o.invalid={};
  for(const [n,q] of Object.entries(bad)){const r=await nw(()=>stage('adm',A.T,q));o.invalid[n]=r.out;ok(r.out==='23514:opening_request_invalid',`${n}: 23514`);ok(empty(r.changed),`${n}: nothing written`);}
  const r1=await nw(()=>stage('none',A.T,STAGE));o.no_grant=r1.out;
  ok(HELD_KEY(r1.out,'OPENING_EVIDENCE_PAIR_NOT_ADMITTED')&&r1.out.includes('Q-1'),'held before authority (no grant)');ok(empty(r1.changed),'nothing written');
  await A.grant('adm','StageOpening');
  const opt={...STAGE,row_mapping:{...MAPPING,mappings:[{source_column:'qty',target_key:'qty',required:true,conversion_version_id:uuid()}],blank_policy:'REJECT_REQUIRED_BLANK'}};
  const r2=await nw(()=>stage('adm',A.T,opt));o.granted=r2.out;
  ok(HELD_KEY(r2.out,'OPENING_EVIDENCE_PAIR_NOT_ADMITTED'),'held with a grant');ok(empty(r2.changed),'nothing written');
});

await test('O5-03',async(o,ok)=>{
  const bad={missing_review:without(APPROVE,'review_receipt_id'),bad_batch:{...APPROVE,batch_id:'b'},extra:{...APPROVE,movement_ids:[]}};
  o.invalid={};
  for(const [n,q] of Object.entries(bad)){const r=await nw(()=>approve('adm',A.T,q));o.invalid[n]=r.out;ok(r.out==='23514:opening_approval_request_invalid',`${n}: 23514`);ok(empty(r.changed),`${n}: nothing written`);}
  await A.grant('adm','ApproveOpening');
  const r=await nw(()=>approve('adm',A.T,APPROVE));o.valid=r.out;o.changed=r.changed;
  ok(HELD_KEY(r.out,'OPENING_POSTING_HELD')&&r.out.includes('B04'),'55000 OPENING_POSTING_HELD (B04)');ok(empty(r.changed),'nothing written');
  o.slots=(await admin`SELECT count(*)::int n FROM ops.committed_effect_slot`)[0].n;ok(o.slots===0,'no T273 committed effect slot');
});

await test('O5-04',async(o,ok)=>{
  const bad={missing_snapshot:without(XW,'source_snapshot_id'),missing_scope:without(XW,'canonical_scope_id'),bad_hash:{...XW,source_hash:HEX('G')},
    bad_kind:{...XW,subject_kind:'mdm item'},bad_ref:{...XW,canonical_ref:'r'},extra:{...XW,canonical_ref_kind:'mdm.item'},long_key:{...XW,legacy_key:'k'.repeat(161)}};
  o.invalid={};
  for(const [n,q] of Object.entries(bad)){const r=await nw(()=>crosswalk('adm',A.T,q));o.invalid[n]=r.out;ok(r.out==='23514:crosswalk_request_invalid',`${n}: 23514`);ok(empty(r.changed),`${n}: nothing written`);}
  await A.grant('adm','RegisterIdentityCrosswalk');
  const r=await nw(()=>crosswalk('adm',A.T,XW));o.valid=r.out;
  ok(HELD_KEY(r.out,'CROSSWALK_HELD')&&r.out.includes('0.26r'),'55000 CROSSWALK_HELD');ok(empty(r.changed),'nothing written');
});

await test('O5-05',async(o,ok)=>{
  o.functions=(await admin`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname ILIKE '%legacy%' ORDER BY 1`).map(r=>r.proname);
  o.k1=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE action_key='PrepareLegacyIdentitySourceManifest'`)[0].n;
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key='PrepareLegacyIdentitySourceManifest'`)[0].n;
  ok(o.functions.length===0&&o.k1===0&&o.k5===0,'no route, no K-1 / K-5 row');
});

await test('O5-06',async(o,ok)=>{
  const now=new Date(),id=()=>uuid();
  const ins={
    'mdm.opening_batch':[()=>admin`INSERT INTO mdm.opening_batch (id,tenant_id,version,created_at,updated_at,entity_id,as_of,artifact_id,source_hash,state)
      VALUES (${id()},${A.T},1,${now},${now},${id()},${now},${id()},${HEX('c')},'VALIDATED')`,'OPENING_EVIDENCE_PAIR_NOT_ADMITTED'],
    'mdm.import_row':[()=>admin`INSERT INTO mdm.import_row (id,tenant_id,version,created_at,updated_at,batch_id,row_key,row_hash,typed_facts,coverage,state)
      VALUES (${id()},${A.T},1,${now},${now},${id()},'r1',${HEX('d')},${admin.json({template_version_id:id(),source_row_hash:HEX('d'),values:[]})},'UNKNOWN','VALIDATED')`,'OPENING_EVIDENCE_PAIR_NOT_ADMITTED'],
    'mdm.legacy_identity_source_manifest':[()=>admin`INSERT INTO mdm.legacy_identity_source_manifest (id,tenant_id,scope_id,namespace,source_provenance_id,source_digest,record_membership_digest,captured_at,producer_receipt_id)
      VALUES (${id()},${A.T},${A.R},'legacy.synthetic',${id()},${HEX('e')},${HEX('f')},${now},${id()})`,'LEGACY_MANIFEST_HELD'],
    'mdm.identity_crosswalk':[()=>admin`INSERT INTO mdm.identity_crosswalk (id,tenant_id,occurrence_id,version,created_at,state,legacy_namespace,legacy_key,canonical_ref,subject_kind,source_hash,review_id,canonical_ref_kind,source_snapshot_id,canonical_scope_id)
      VALUES (${id()},${A.T},NULL,1,${now},'VERIFIED','legacy.synthetic','L-1',${id()},'mdm.item',${HEX('1')},${id()},'mdm.item',${id()},${A.R})`,'CROSSWALK_HELD'],
    'mdm.identity_crosswalk_typed_target':[()=>admin`INSERT INTO mdm.identity_crosswalk_typed_target (id,tenant_id,crosswalk_id,kind,mdm_item_id)
      VALUES (${id()},${A.T},${id()},'mdm.item',${id()})`,'CROSSWALK_HELD']};
  o.insert={};o.history={};
  for(const [t,[f,k]] of Object.entries(ins)){const r=await nw(f);o.insert[t]=r.out;ok(HELD_KEY(r.out,k),`${t}: owner insert HELD ${k}`);ok(empty(r.changed),`${t}: nothing written`);
    const u=await refusal(()=>admin.unsafe(`UPDATE ${t} SET tenant_id=tenant_id`)),d=await refusal(()=>admin.unsafe(`DELETE FROM ${t}`)),x=await refusal(()=>admin.unsafe(`TRUNCATE ${t}`));
    o.history[t]=[u,d,x];
    ok(u.startsWith('23514:')&&d.startsWith('23514:'),`${t}: update / delete refused`);
    ok(x.startsWith('23514:')||x==='0A000:cannot truncate a table referenced in a foreign key constraint',`${t}: truncate refused`);}
});

await test('O5-07',async(o,ok)=>{
  const ROLLBACK='rollback-s5-structural';
  const tries=async(tx,f)=>{await tx`SAVEPOINT s`;try{await f();await tx`RELEASE SAVEPOINT s`;return 'OK';}catch(e){await tx`ROLLBACK TO SAVEPOINT s`;return (e.code??'')+':'+e.message;}};
  const res={};
  await admin.begin(async tx=>{
    await tx`SET LOCAL session_replication_role = replica`;
    const now=new Date(),B=uuid(),X=uuid(),ref=uuid();
    const facts=(x={})=>({template_version_id:uuid(),source_row_hash:HEX('2'),values:[{key:'qty',kind:'DECIMAL',value:'1.5'},{key:'lot',kind:'KEY',value:'LOT-1'}],...x});
    const row=(f,rk)=>tx`INSERT INTO mdm.import_row (id,tenant_id,version,created_at,updated_at,batch_id,row_key,row_hash,typed_facts,coverage,state)
      VALUES (${uuid()},${A.T},1,${now},${now},${B},${rk},${HEX('3')},${tx.json(f)},'UNKNOWN','VALIDATED')`;
    res.facts_valid=await tries(tx,()=>row(facts(),'r1'));
    res.facts_extra=await tries(tx,()=>row(facts({posting:true}),'r2'));
    res.facts_missing=await tries(tx,()=>{const f=facts();delete f.source_row_hash;return row(f,'r3');});
    res.facts_bad_kind=await tries(tx,()=>row(facts({values:[{key:'qty',kind:'MONEY',value:'1'}]}),'r4'));
    res.facts_bad_decimal=await tries(tx,()=>row(facts({values:[{key:'qty',kind:'DECIMAL',value:1.5}]}),'r5'));
    res.facts_duplicate_key=await tries(tx,()=>row(facts({values:[{key:'qty',kind:'TEXT',value:'a'},{key:'qty',kind:'TEXT',value:'b'}]}),'r6'));
    res.facts_too_many=await tries(tx,()=>row(facts({values:Array.from({length:201},(_,i)=>({key:'k'+i,kind:'BOOLEAN',value:true}))}),'r7'));
    res.batch_bad_hash=await tries(tx,()=>tx`INSERT INTO mdm.opening_batch (id,tenant_id,version,created_at,updated_at,entity_id,as_of,artifact_id,source_hash,state)
      VALUES (${uuid()},${A.T},1,${now},${now},${uuid()},${now},${uuid()},'ABC','VALIDATED')`);
    const xw=(k,h=HEX('4'))=>tx`INSERT INTO mdm.identity_crosswalk (id,tenant_id,occurrence_id,version,created_at,state,legacy_namespace,legacy_key,canonical_ref,subject_kind,source_hash,review_id,canonical_ref_kind,source_snapshot_id,canonical_scope_id)
      VALUES (${uuid()},${A.T},NULL,1,${now},'VERIFIED','legacy.synthetic',${'L-'+uuid().slice(0,8)},${ref},'mdm.item',${h},${uuid()},${k},NULL,NULL)`;
    res.crosswalk_bad_kind=await tries(tx,()=>xw('mdm.warehouse'));
    res.crosswalk_bad_hash=await tries(tx,()=>xw('mdm.item','xyz'));
    const tt=(cols)=>{const c={id:uuid(),tenant_id:A.T,crosswalk_id:X,...cols};return tx`INSERT INTO mdm.identity_crosswalk_typed_target ${tx(c)}`;};
    res.target_valid=await tries(tx,()=>tt({kind:'mdm.item',mdm_item_id:ref}));
    res.target_generated=(await tx`SELECT target_id FROM mdm.identity_crosswalk_typed_target WHERE crosswalk_id=${X}`)[0]?.target_id===ref?'OK':'MISSING';
    res.target_hr_kind=await tries(tx,()=>tt({crosswalk_id:uuid(),kind:'hr.worker',hr_worker_id:uuid()}));
    res.target_asset_column=await tries(tx,()=>tt({crosswalk_id:uuid(),kind:'mdm.item',mdm_item_id:uuid(),ast_asset_id:uuid()}));
    res.target_two=await tries(tx,()=>tt({crosswalk_id:uuid(),kind:'mdm.item',mdm_item_id:uuid(),mdm_party_id:uuid()}));
    res.target_mismatch=await tries(tx,()=>tt({crosswalk_id:uuid(),kind:'mdm.party',mdm_item_id:uuid()}));
    res.target_none=await tries(tx,()=>tt({crosswalk_id:uuid(),kind:'mdm.unit'}));
    throw new Error(ROLLBACK);
  }).catch(e=>{if(e.message!==ROLLBACK)throw e;});
  o.results=res;
  ok(res.facts_valid==='OK'&&res.target_valid==='OK'&&res.target_generated==='OK','well-formed rows pass the CHECKs (target_id = the typed target)');
  for(const n of ['facts_extra','facts_missing','facts_bad_kind','facts_bad_decimal','facts_duplicate_key','facts_too_many','batch_bad_hash','crosswalk_bad_kind',
    'crosswalk_bad_hash','target_hr_kind','target_asset_column','target_two','target_mismatch','target_none'])ok(res[n]?.startsWith('23514:'),`${n}: CHECK 23514`);
  o.left=(await admin`SELECT (SELECT count(*) FROM mdm.import_row)+(SELECT count(*) FROM mdm.identity_crosswalk_typed_target)+(SELECT count(*) FROM mdm.opening_batch)
    +(SELECT count(*) FROM mdm.identity_crosswalk) AS n`)[0].n;ok(Number(o.left)===0,'rolled back: nothing left');
});

await test('O5-08',async(o,ok)=>{
  o.k1=(await admin`SELECT action_key||':'||state||':'||subject_kind||':'||handler k FROM iam.grantable_action WHERE handler_migration='064' ORDER BY 1`).map(r=>r.k);
  ok(JSON.stringify(o.k1)===JSON.stringify(['ApproveOpening:HELD:MONETARY:approve_opening','RegisterIdentityCrosswalk:HELD:NONMONETARY:register_identity_crosswalk',
    'StageOpening:HELD:NONMONETARY:stage_opening']),'K-1: three HELD rows');
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE handler_migration='064' OR action_key IN ('StageOpening','ApproveOpening','RegisterIdentityCrosswalk')`)[0].n;
  ok(o.k5===0,'no K-5 row (held before admission)');
  o.handlers=(await admin`SELECT p.proname, p.prosecdef AND p.proconfig::text LIKE '%search_path=pg_catalog, pg_temp%' AND pg_get_userbyid(p.proowner)='c10_definer'
      AND has_function_privilege('c10_app_writer',p.oid,'EXECUTE') AND NOT has_function_privilege('public',p.oid,'EXECUTE') AS ok
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname IN ('stage_opening','approve_opening','register_identity_crosswalk') ORDER BY 1`);
  ok(o.handlers.length===3&&o.handlers.every(h=>h.ok),'handlers: definer-owned, pinned, app-executable, not PUBLIC');
  o.definer_outside_api=(await admin`SELECT p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname NOT IN ('pg_catalog','information_schema','api') AND p.prosecdef ORDER BY 1`).map(r=>r.proname);
  ok(JSON.stringify(o.definer_outside_api)===JSON.stringify(['require_enforcement_current','require_settings_audit','require_settings_audit_matches']),'no SECURITY DEFINER outside api');
  o.slots=(await admin`SELECT count(*)::int n FROM ops.committed_effect_slot`)[0].n;
  o.committed=(await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE committed_at IS NOT NULL`)[0].n;
  ok(o.slots===0&&o.committed===0,'no false committed receipt');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s5_postgres');
