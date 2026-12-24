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
//          target matching the kind, HR / ASSET refused, hashes and kinds. A malformed row fails its own CHECK; a well-formed row passes
//          every structural CHECK and stops only at <table>_unadmitted (CHECK (false)); with <table>_unadmitted dropped in the same
//          rolled-back transaction a well-formed row of each table is accepted, and a bad version or an updated_at before created_at
//          fails its own CHECK (CHECKs fire in name order, so some sort after <table>_unadmitted); target_id is generated.
//   O5-08  registry: K-1 StageOpening and RegisterIdentityCrosswalk (NONMONETARY) HELD (064) without a K-5 row, ApproveOpening (MONETARY)
//          SUPPORTED since 119 (K-130, promoted from 064) with K-5 MANDATORY; no other 064 row;
//          handlers definer-owned with a pinned search_path; no SECURITY DEFINER outside api; no committed effect slot anywhere.
//   O5-09  (lessons 058-063) exact catalog: the constraint set of each table (both sides in code-unit order), CHECK (false)
//          <table>_unadmitted on all five tables (no producer in B03), exact triggers and policies, every foreign key led by an index; the
//          trigger function has no EXECUTE grant; the invoker validator only for the definer (search_path pinned); no reader or PUBLIC
//          privilege; each table's ACL is exactly the owner and c10_definer SELECT, with no column-level ACL (review round 2).
//   O5-10  writer census over every schema (source text incl. quoted names and MERGE, or a SQL-body dependency): no function writes any S5
//          table; the three handlers definer-owned, pinned, executable by the app role only; no new SECURITY DEFINER outside api.
//   O5-11  exact refusal texts with KEY and re-entry: the per-table producer guards (owner insert), CHECK (false) with triggers bypassed,
//          and the three holds, for an actor with and without the grant.
//   O5-12  the holds read nothing: an actor of another tenant naming this tenant, an actor naming an unknown tenant and an actor naming
//          a tenant that is not ACTIVE get the same exact holds, nothing written.
//   O5-13  (review round 1) read committed (C1E03 first) for the three handlers; the subject is bound before the request is validated
//          (an unbound subject with an invalid request 42501); request validation: bad source_timezone, source_column, target_key,
//          a duplicate target_key, a bad idempotency key and a NULL tenant 23514.
// [106 B03-S5-R1, SA-029] StageOpening r1 (Control CORE10_Q_BATON_CONTROL_3 C3-08 D2/D3, synthetic-only) is the producer of mdm.opening_batch
//   and mdm.import_row: O5-01 / O5-09 pin the definer INSERT (no UPDATE / DELETE / TRUNCATE), the insert policy and the r1 state CHECK
//   (VALIDATED / QUARANTINED) that replaces their CHECK (false); O5-06 / O5-11 pin the OPENING_PRODUCER_ONLY guard text for an owner insert
//   and, with triggers bypassed, the r1 state CHECK refusing a non-r1 state; O5-07 proves the r1 state CHECK; O5-10 names api.stage_opening
//   as their only writer; O5-02 / O5-11 / O5-12 pin the exact r1 SYNTHETIC_CONTEXT_REQUIRED hold (this suite never arms a synthetic marker)
//   and O5-02 the r1 conversion hold; O5-13: D3 refuses one source column to two targets 23514 with nothing written. Every assertion on the
//   three crosswalk / manifest tables, ApproveOpening and RegisterIdentityCrosswalk is unchanged by 106.
// Usage: node tests/b03-s5-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,UNBOUND} from './lib-b03.mjs';

const H=await harness('s5',['adm','none','bown','cown']);
const {admin,S,key,as,unbound,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const HEX=c=>c.repeat(64);
const defs=async t=>(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) ORDER BY 1`).map(r=>r.d);
const TABLES=['mdm.opening_batch','mdm.import_row','mdm.legacy_identity_source_manifest','mdm.identity_crosswalk','mdm.identity_crosswalk_typed_target'];
const R1=new Set(['mdm.opening_batch','mdm.import_row']);   // [106] the two tables StageOpening r1 produces
const R1TX={stage:'HELD: SYNTHETIC_CONTEXT_REQUIRED: StageOpening r1 (c21.stage-opening.synthetic.r1) stages only a synthetic opening source document (C/299 OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT, 105) inside a live synthetic isolation context (B-2); real opening data stays HELD (Control CORE10_Q_BATON_CONTROL_3 C3-08 D1/D2; RD-082 opening pair synthetic-only)',
  conversion:'HELD: OPENING_CONVERSION_NOT_ADMITTED: StageOpening r1 converts a source cell only by its header kind; a mapping conversion_version_id (a C/31 unit conversion) is not admitted in r1; re-entry a reviewed conversion consumer for opening rows'};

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

let A,B,C;
try{
({A,B,C}=await setup({A:['adm','none'],B:['bown'],C:['cown']}));

await test('O5-01',async(o,ok)=>{
  o.tables={};
  for(const t of TABLES){
    const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
        EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56) AS append_only,
        EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname LIKE 'guard_b03_%') AS guard,
        has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS client,
        has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') AS definer_write, has_table_privilege('c10_definer',c.oid,'INSERT') AS definer_insert
      FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o.tables[t]=x??null;ok(x&&x.rls&&x.append_only&&x.guard&&!x.client&&!x.definer_write&&x.definer_insert===R1.has(t),
      `${t}: FORCE RLS, append-only, guard, no client write, ${R1.has(t)?'definer INSERT only (the r1 producer, 106)':'no definer write'}`);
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
  ok(r1.out==='55000:'+R1TX.stage,'held before authority (no grant): the exact r1 synthetic-only hold');ok(empty(r1.changed),'nothing written');
  await A.grant('adm','StageOpening');await A.grant('adm','StageOpeningR1');
  const opt={...STAGE,row_mapping:{...MAPPING,mappings:[{source_column:'qty',target_key:'qty',required:true,conversion_version_id:uuid()}],blank_policy:'REJECT_REQUIRED_BLANK'}};
  const r2=await nw(()=>stage('adm',A.T,opt));o.granted=r2.out;
  ok(r2.out==='55000:'+R1TX.conversion,'held with a grant: a conversion_version_id meets the exact r1 conversion hold');ok(empty(r2.changed),'nothing written');
  const r3=await nw(()=>stage('adm',A.T,STAGE));o.granted_plain=r3.out;
  ok(r3.out==='55000:'+R1TX.stage,'held with a grant: the exact r1 synthetic-only hold');ok(empty(r3.changed),'nothing written');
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
      VALUES (${id()},${A.T},1,${now},${now},${id()},${now},${id()},${HEX('c')},'VALIDATED')`,'OPENING_PRODUCER_ONLY'],
    'mdm.import_row':[()=>admin`INSERT INTO mdm.import_row (id,tenant_id,version,created_at,updated_at,batch_id,row_key,row_hash,typed_facts,coverage,state)
      VALUES (${id()},${A.T},1,${now},${now},${id()},'r1',${HEX('d')},${admin.json({template_version_id:id(),source_row_hash:HEX('d'),values:[]})},'UNKNOWN','VALIDATED')`,'OPENING_PRODUCER_ONLY'],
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
    res.target_hr_kind=await tries(tx,()=>tt({crosswalk_id:uuid(),kind:'hr.worker',hr_worker_id:uuid()}));
    res.target_asset_column=await tries(tx,()=>tt({crosswalk_id:uuid(),kind:'mdm.item',mdm_item_id:uuid(),ast_asset_id:uuid()}));
    res.target_two=await tries(tx,()=>tt({crosswalk_id:uuid(),kind:'mdm.item',mdm_item_id:uuid(),mdm_party_id:uuid()}));
    res.target_mismatch=await tries(tx,()=>tt({crosswalk_id:uuid(),kind:'mdm.party',mdm_item_id:uuid()}));
    res.target_none=await tries(tx,()=>tt({crosswalk_id:uuid(),kind:'mdm.unit'}));
    // [106] the r1 state CHECK of the two produced tables refuses every state but VALIDATED / QUARANTINED
    res.batch_r1_state=await tries(tx,()=>tx`INSERT INTO mdm.opening_batch (id,tenant_id,version,created_at,updated_at,entity_id,as_of,artifact_id,source_hash,state)
      VALUES (${uuid()},${A.T},1,${now},${now},${uuid()},${now},${uuid()},${HEX('a')},'POSTED')`);
    res.row_r1_state=await tries(tx,()=>tx`INSERT INTO mdm.import_row (id,tenant_id,version,created_at,updated_at,batch_id,row_key,row_hash,typed_facts,coverage,state)
      VALUES (${uuid()},${A.T},1,${now},${now},${B},'s1',${HEX('3')},${tx.json(facts())},'UNKNOWN','POSTED')`);
    // CHECKs fire in name order: drop <table>_unadmitted (rolled back below) to prove that a well-formed row passes every other CHECK
    for(const t of TABLES.filter(t=>!R1.has(t)))await tx.unsafe(`ALTER TABLE ${t} DROP CONSTRAINT ${t.split('.')[1]}_unadmitted`);
    const ok_rows={
      opening_batch:()=>tx`INSERT INTO mdm.opening_batch (id,tenant_id,version,created_at,updated_at,entity_id,as_of,artifact_id,source_hash,state)
        VALUES (${uuid()},${A.T},1,${now},${now},${uuid()},${now},${uuid()},${HEX('5')},'VALIDATED')`,
      import_row:()=>row(facts(),'w1'),
      legacy_identity_source_manifest:()=>tx`INSERT INTO mdm.legacy_identity_source_manifest (id,tenant_id,scope_id,namespace,source_provenance_id,source_digest,record_membership_digest,captured_at,producer_receipt_id)
        VALUES (${uuid()},${A.T},${A.R},'legacy.synthetic',${uuid()},${HEX('6')},${HEX('7')},${now},${uuid()})`,
      identity_crosswalk:()=>xw('mdm.item'),
      identity_crosswalk_typed_target:()=>tt({crosswalk_id:uuid(),kind:'mdm.item',mdm_item_id:uuid()})};
    res.admitted={};for(const [t,f] of Object.entries(ok_rows))res.admitted[t]=await tries(tx,f);
    res.version_bad={
      opening_batch:await tries(tx,()=>tx`INSERT INTO mdm.opening_batch (id,tenant_id,version,created_at,updated_at,entity_id,as_of,artifact_id,source_hash,state)
        VALUES (${uuid()},${A.T},-1,${now},${now},${uuid()},${now},${uuid()},${HEX('8')},'VALIDATED')`),
      import_row:await tries(tx,()=>tx`INSERT INTO mdm.import_row (id,tenant_id,version,created_at,updated_at,batch_id,row_key,row_hash,typed_facts,coverage,state)
        VALUES (${uuid()},${A.T},-1,${now},${now},${B},'w2',${HEX('3')},${tx.json(facts())},'UNKNOWN','VALIDATED')`),
      identity_crosswalk:await tries(tx,()=>tx`INSERT INTO mdm.identity_crosswalk (id,tenant_id,occurrence_id,version,created_at,state,legacy_namespace,legacy_key,canonical_ref,subject_kind,source_hash,review_id,canonical_ref_kind,source_snapshot_id,canonical_scope_id)
        VALUES (${uuid()},${A.T},NULL,-1,${now},'VERIFIED','legacy.synthetic','L-v0',${ref},'mdm.item',${HEX('4')},${uuid()},'mdm.item',NULL,NULL)`)};
    const early=new Date(now.getTime()-60_000);
    res.updated_bad={
      opening_batch:await tries(tx,()=>tx`INSERT INTO mdm.opening_batch (id,tenant_id,version,created_at,updated_at,entity_id,as_of,artifact_id,source_hash,state)
        VALUES (${uuid()},${A.T},1,${now},${early},${uuid()},${now},${uuid()},${HEX('9')},'VALIDATED')`),
      import_row:await tries(tx,()=>tx`INSERT INTO mdm.import_row (id,tenant_id,version,created_at,updated_at,batch_id,row_key,row_hash,typed_facts,coverage,state)
        VALUES (${uuid()},${A.T},1,${now},${early},${B},'w3',${HEX('3')},${tx.json(facts())},'UNKNOWN','VALIDATED')`)};
    throw new Error(ROLLBACK);
  }).catch(e=>{if(e.message!==ROLLBACK)throw e;});
  o.results=res;
  const UN=t=>`23514:new row for relation "${t}" violates check constraint "${t}_unadmitted"`;
  ok(res.facts_valid==='OK'&&res.target_valid===UN('identity_crosswalk_typed_target'),'well-formed rows pass every structural CHECK: the crosswalk target stops only at <table>_unadmitted, the import row (r1 state VALIDATED, 106) is accepted');
  const R1C=t=>`23514:new row for relation "${t}" violates check constraint "${t}_r1_state"`;
  ok(res.batch_r1_state===R1C('opening_batch')&&res.row_r1_state===R1C('import_row'),'[106] a state other than VALIDATED / QUARANTINED fails the r1 state CHECK');
  o.target_generated=(await admin`SELECT a.attgenerated::text g, pg_get_expr(d.adbin,d.adrelid) e FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid='mdm.identity_crosswalk_typed_target'::regclass AND a.attname='target_id'`)[0];
  ok(o.target_generated?.g==='s'&&o.target_generated.e==='COALESCE(org_business_id, org_site_id, mdm_item_id, mdm_party_id, org_location_id, org_legal_entity_id, mdm_item_variant_id, mdm_unit_id)','target_id is the stored typed target');
  ok(Object.values(res.admitted??{}).length===5&&Object.values(res.admitted).every(v=>v==='OK'),'with <table>_unadmitted dropped (rolled back; the r1 tables have none) a well-formed row of each table is accepted');
  ok(Object.values(res.version_bad??{}).length===3&&Object.values(res.version_bad).every(v=>v.startsWith('23514:')&&v.includes('version')),'a bad version fails its own CHECK (sorts after _unadmitted)');
  ok(Object.values(res.updated_bad??{}).length===2&&Object.values(res.updated_bad).every(v=>v.startsWith('23514:')&&!v.includes('_unadmitted')),'updated_at before created_at fails its own CHECK');
  o.unadmitted_restored=(await admin`SELECT count(*)::int n FROM pg_constraint WHERE conname LIKE '%\_unadmitted' AND conrelid=ANY(${TABLES}::regclass[])`)[0].n;
  o.r1_state=(await admin`SELECT count(*)::int n FROM pg_constraint WHERE conname LIKE '%\_r1\_state' AND conrelid=ANY(${[...R1]}::regclass[])`)[0].n;
  ok(o.unadmitted_restored===3&&o.r1_state===2,'CHECK (false) restored by the rollback on the three tables without a producer; the r1 state CHECK on the two r1 tables');
  for(const n of ['facts_extra','facts_missing','facts_bad_kind','facts_bad_decimal','facts_duplicate_key','facts_too_many','batch_bad_hash','crosswalk_bad_kind',
    'crosswalk_bad_hash','target_hr_kind','target_asset_column','target_two','target_mismatch','target_none'])ok(res[n]?.startsWith('23514:')&&!res[n].includes('_unadmitted'),`${n}: its own CHECK 23514`);
  o.left=(await admin`SELECT (SELECT count(*) FROM mdm.import_row)+(SELECT count(*) FROM mdm.identity_crosswalk_typed_target)+(SELECT count(*) FROM mdm.opening_batch)
    +(SELECT count(*) FROM mdm.identity_crosswalk) AS n`)[0].n;ok(Number(o.left)===0,'rolled back: nothing left');
});

await test('O5-08',async(o,ok)=>{
  // E3 (card #171, K-130): ApproveOpening was moved HELD -> SUPPORTED by its B04 posting migration; the other two 064 rows stay HELD
  o.k1=(await admin`SELECT g.action_key||':'||g.state||':'||g.subject_kind||':'||g.handler||':'||g.handler_migration||coalesce(':from '||h.from_migration,'') k FROM iam.grantable_action g
      LEFT JOIN iam.grantable_action_history h ON h.action_key=g.action_key WHERE g.handler_migration='064' OR g.action_key IN ('StageOpening','ApproveOpening','RegisterIdentityCrosswalk') ORDER BY 1`).map(r=>r.k);
  ok(JSON.stringify(o.k1)===JSON.stringify(['ApproveOpening:SUPPORTED:MONETARY:approve_opening:119:from 064','RegisterIdentityCrosswalk:HELD:NONMONETARY:register_identity_crosswalk:064',
    'StageOpening:HELD:NONMONETARY:stage_opening:064']),'K-1: ApproveOpening promoted from 064 through K-130, two HELD rows');
  o.k5=(await admin`SELECT action_key||':'||work_class k FROM sas.action_work_class WHERE handler_migration='064' OR action_key IN ('StageOpening','ApproveOpening','RegisterIdentityCrosswalk') ORDER BY 1`).map(r=>r.k);
  ok(JSON.stringify(o.k5)===JSON.stringify(['ApproveOpening:MANDATORY']),'K-5: ApproveOpening only (the two held rows have none)');
  o.handlers=(await admin`SELECT p.proname, p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND pg_get_userbyid(p.proowner)='c10_definer'
      AND has_function_privilege('c10_app_writer',p.oid,'EXECUTE') AND NOT has_function_privilege('public',p.oid,'EXECUTE') AS ok
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname IN ('stage_opening','approve_opening','register_identity_crosswalk') ORDER BY 1`);
  ok(o.handlers.length===3&&o.handlers.every(h=>h.ok),'handlers: definer-owned, pinned, app-executable, not PUBLIC');
  o.definer_outside_api=(await admin`SELECT p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname NOT IN ('pg_catalog','information_schema','api') AND p.prosecdef ORDER BY 1`).map(r=>r.proname);
  ok(JSON.stringify(o.definer_outside_api)===JSON.stringify(['require_enforcement_current','require_settings_audit','require_settings_audit_matches']),'no SECURITY DEFINER outside api');
  o.slots=(await admin`SELECT count(*)::int n FROM ops.committed_effect_slot`)[0].n;
  o.committed=(await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE committed_at IS NOT NULL`)[0].n;
  ok(o.slots===0&&o.committed===0,'no false committed receipt');
});
const TX={"mdm.opening_batch": "HELD: OPENING_PRODUCER_ONLY: mdm.opening_batch is written only by StageOpening r1 (api.stage_opening, 106, synthetic-only, StageOpeningR1); no other producer is admitted (Control CORE10_Q_BATON_CONTROL_3 C3-08 D2)", "mdm.import_row": "HELD: OPENING_PRODUCER_ONLY: mdm.import_row is written only by StageOpening r1 (api.stage_opening, 106, synthetic-only, StageOpeningR1); no other producer is admitted (Control CORE10_Q_BATON_CONTROL_3 C3-08 D2)", "mdm.legacy_identity_source_manifest": "HELD: LEGACY_MANIFEST_HELD: mdm.legacy_identity_source_manifest has no producer in B03 (PrepareLegacyIdentitySourceManifest held 0.26r); re-entry MC04 19:53 Q-1 S5 or later (HELD): exact private producer, legitimate source access authorization, immutable namespace/source/record-membership digest and cutoff, typed pre-existing source provenance, independent review and exact 0.26r admission; no real legacy/IMG read", "mdm.identity_crosswalk": "HELD: CROSSWALK_HELD: mdm.identity_crosswalk has no producer in B03 (RegisterIdentityCrosswalk held 0.26r); re-entry a complete legacy source manifest, the typed target kinds whose tables exist (HR / ASSET wait for B06), collision HOLD and an independent review", "mdm.identity_crosswalk_typed_target": "HELD: CROSSWALK_HELD: mdm.identity_crosswalk_typed_target has no producer in B03 (RegisterIdentityCrosswalk held 0.26r); re-entry a complete legacy source manifest, the typed target kinds whose tables exist (HR / ASSET wait for B06), collision HOLD and an independent review", "stage": "HELD: SYNTHETIC_CONTEXT_REQUIRED: StageOpening r1 (c21.stage-opening.synthetic.r1) stages only a synthetic opening source document (C/299 OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT, 105) inside a live synthetic isolation context (B-2); real opening data stays HELD (Control CORE10_Q_BATON_CONTROL_3 C3-08 D1/D2; RD-082 opening pair synthetic-only)", "approve": "HELD: OPENING_POSTING_HELD: ApproveOpening (native INV/FIN opening posting is B04; no committed effect slot in B03); re-entry B04 admitted, the INV/FIN effect kinds admitted in T412, C035 closed and the C006 B04 part", "crosswalk": "HELD: CROSSWALK_HELD: RegisterIdentityCrosswalk (write held 0.26r; PrepareLegacyIdentitySourceManifest held 0.26r, no source manifest exists); re-entry a complete legacy source manifest (explicit source access authorization), the typed target kinds whose tables exist (HR / ASSET wait for B06), collision HOLD and an independent review"};
await test('O5-09',async(o,ok)=>{
  const CONS={"mdm.identity_crosswalk": ["CHECK ((canonical_ref_kind = ANY (ARRAY['org.business'::text, 'org.site'::text, 'mdm.item'::text, 'mdm.party'::text, 'hr.worker'::text, 'ast.asset'::text, 'org.location'::text, 'org.legal_entity'::text, 'mdm.item_variant'::text, 'mdm.unit'::text])))", "CHECK (false)", "CHECK (isfinite(created_at))", "CHECK (((legacy_key COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK (((legacy_namespace COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK (((source_hash COLLATE \"C\") ~ '^[0-9a-f]{64}$'::text))", "CHECK (((state COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK (((subject_kind COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK ((version >= 0))", "FOREIGN KEY (tenant_id, canonical_scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, review_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, source_snapshot_id) REFERENCES mdm.legacy_identity_source_manifest(tenant_id, id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, id)", "UNIQUE (tenant_id, id, canonical_ref_kind, canonical_ref)"], "mdm.identity_crosswalk_typed_target": ["CHECK ((ast_asset_id IS NULL))", "CHECK (false)", "CHECK ((hr_worker_id IS NULL))", "CHECK ((kind = ANY (ARRAY['org.business'::text, 'org.site'::text, 'mdm.item'::text, 'mdm.party'::text, 'org.location'::text, 'org.legal_entity'::text, 'mdm.item_variant'::text, 'mdm.unit'::text])))", "CHECK ((((kind = 'org.business'::text) = (org_business_id IS NOT NULL)) AND ((kind = 'org.site'::text) = (org_site_id IS NOT NULL)) AND ((kind = 'mdm.item'::text) = (mdm_item_id IS NOT NULL)) AND ((kind = 'mdm.party'::text) = (mdm_party_id IS NOT NULL)) AND ((kind = 'org.location'::text) = (org_location_id IS NOT NULL)) AND ((kind = 'org.legal_entity'::text) = (org_legal_entity_id IS NOT NULL)) AND ((kind = 'mdm.item_variant'::text) = (mdm_item_variant_id IS NOT NULL)) AND ((kind = 'mdm.unit'::text) = (mdm_unit_id IS NOT NULL))))", "CHECK ((num_nonnulls(org_business_id, org_site_id, mdm_item_id, mdm_party_id, hr_worker_id, ast_asset_id, org_location_id, org_legal_entity_id, mdm_item_variant_id, mdm_unit_id) = 1))", "FOREIGN KEY (tenant_id, crosswalk_id, kind, target_id) REFERENCES mdm.identity_crosswalk(tenant_id, id, canonical_ref_kind, canonical_ref) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, crosswalk_id) REFERENCES mdm.identity_crosswalk(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, mdm_item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, mdm_item_variant_id) REFERENCES mdm.item_variant(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, mdm_party_id) REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, mdm_unit_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, org_business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, org_legal_entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, org_location_id) REFERENCES org.location(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, org_site_id) REFERENCES org.site(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, crosswalk_id)", "UNIQUE (tenant_id, id)"], "mdm.import_row": ["CHECK (((coverage COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK ((state = ANY (ARRAY['VALIDATED'::text, 'QUARANTINED'::text])))", "CHECK (isfinite(created_at))", "CHECK ((isfinite(updated_at) AND (updated_at >= created_at)))", "CHECK (mdm._import_facts_valid(typed_facts))", "CHECK (((row_hash COLLATE \"C\") ~ '^[0-9a-f]{64}$'::text))", "CHECK (((row_key COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK (((state COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK ((version >= 0))", "FOREIGN KEY (tenant_id, batch_id) REFERENCES mdm.opening_batch(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, batch_id, row_key)", "UNIQUE (tenant_id, id)"], "mdm.legacy_identity_source_manifest": ["CHECK (false)", "CHECK (isfinite(captured_at))", "CHECK (((namespace COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK (((record_membership_digest COLLATE \"C\") ~ '^[0-9a-f]{64}$'::text))", "CHECK (((source_digest COLLATE \"C\") ~ '^[0-9a-f]{64}$'::text))", "FOREIGN KEY (tenant_id, producer_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, source_provenance_id) REFERENCES ops.artifact_provenance(tenant_id, id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, id)", "UNIQUE (tenant_id, scope_id, namespace, source_digest, record_membership_digest)"], "mdm.opening_batch": ["CHECK ((state = ANY (ARRAY['VALIDATED'::text, 'QUARANTINED'::text])))", "CHECK (isfinite(as_of))", "CHECK (isfinite(created_at))", "CHECK ((isfinite(updated_at) AND (updated_at >= created_at)))", "CHECK (((source_hash COLLATE \"C\") ~ '^[0-9a-f]{64}$'::text))", "CHECK (((state COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK ((version >= 0))", "FOREIGN KEY (tenant_id, artifact_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, entity_id, source_hash, as_of)", "UNIQUE (tenant_id, id)"]},TRIG={"mdm.identity_crosswalk": ["guard_b03_s5_producer:7:mdm.guard_b03_s5_insert", "preserve_b03_s5_history:58:iam.reject_identity_retarget"], "mdm.identity_crosswalk_typed_target": ["guard_b03_s5_producer:7:mdm.guard_b03_s5_insert", "preserve_b03_s5_history:58:iam.reject_identity_retarget"], "mdm.import_row": ["guard_b03_s5_producer:7:mdm.guard_b03_s5_insert", "preserve_b03_s5_history:58:iam.reject_identity_retarget"], "mdm.legacy_identity_source_manifest": ["guard_b03_s5_producer:7:mdm.guard_b03_s5_insert", "preserve_b03_s5_history:58:iam.reject_identity_retarget"], "mdm.opening_batch": ["guard_b03_s5_producer:7:mdm.guard_b03_s5_insert", "preserve_b03_s5_history:58:iam.reject_identity_retarget"]},POL={"mdm.identity_crosswalk": ["c10_definer_select:SELECT:{c10_definer}:(tenant_id = aud.rls_tenant()):"], "mdm.identity_crosswalk_typed_target": ["c10_definer_select:SELECT:{c10_definer}:(tenant_id = aud.rls_tenant()):"], "mdm.import_row": ["c10_definer_insert:INSERT:{c10_definer}::(tenant_id = aud.rls_tenant())", "c10_definer_select:SELECT:{c10_definer}:(tenant_id = aud.rls_tenant()):"], "mdm.legacy_identity_source_manifest": ["c10_definer_select:SELECT:{c10_definer}:(tenant_id = aud.rls_tenant()):"], "mdm.opening_batch": ["c10_definer_insert:INSERT:{c10_definer}::(tenant_id = aud.rls_tenant())", "c10_definer_select:SELECT:{c10_definer}:(tenant_id = aud.rls_tenant()):"]};
  for(const t of TABLES){
    const got=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t})`).map(r=>r.d).sort();
    o['constraints:'+t]=got;ok(JSON.stringify(got)===JSON.stringify([...CONS[t]].sort()),`${t}: exact constraint set`);
    const tr=(await admin`SELECT tgname||':'||tgtype||':'||tgfoid::regproc AS t FROM pg_trigger WHERE tgrelid=to_regclass(${t}) AND NOT tgisinternal`).map(r=>r.t).sort();
    o['triggers:'+t]=tr;ok(JSON.stringify(tr)===JSON.stringify([...TRIG[t]].sort()),`${t}: exact triggers`);
    const pr=(await admin`SELECT policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'') AS p FROM pg_policies WHERE schemaname='mdm' AND tablename=${t.split('.')[1]}`).map(r=>r.p).sort();
    o['policies:'+t]=pr;ok(JSON.stringify(pr)===JSON.stringify([...POL[t]].sort()),`${t}: exact policies`);
    const [p]=await admin`SELECT has_table_privilege('c10_app_reader',${t},'SELECT') r, has_table_privilege('public',${t},'SELECT,INSERT') p, has_table_privilege('c10_definer',${t},'UPDATE,DELETE,TRUNCATE') dw,
        has_table_privilege('c10_definer',${t},'INSERT') di`;
    o['privileges:'+t]=p;ok(p.r===false&&p.p===false&&p.dw===false&&p.di===R1.has(t),`${t}: no reader or PUBLIC privilege, no definer UPDATE / DELETE / TRUNCATE, definer INSERT ${R1.has(t)?'(r1, 106)':'none'}`);
    const [acl]=await admin`SELECT (SELECT array_agg(pg_get_userbyid(a.grantee)||':'||a.privilege_type ORDER BY 1) FROM aclexplode(c.relacl) a WHERE a.grantee<>c.relowner) AS g,
        (SELECT count(*)::int FROM pg_attribute x WHERE x.attrelid=c.oid AND x.attacl IS NOT NULL) AS cols FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    const want=R1.has(t)?['c10_definer:INSERT','c10_definer:SELECT']:['c10_definer:SELECT'];
    o['acl:'+t]=acl;ok(JSON.stringify(acl.g)===JSON.stringify(want)&&acl.cols===0,`${t}: exact table ACL (owner + ${want.join(' + ')}), no column ACL`);}
  o.unadmitted=(await admin`SELECT conrelid::regclass::text||':'||conname AS c FROM pg_constraint WHERE pg_get_constraintdef(oid)='CHECK (false)' AND conrelid=ANY(${TABLES}::regclass[])`).map(r=>r.c).sort();
  ok(JSON.stringify(o.unadmitted)===JSON.stringify(TABLES.filter(t=>!R1.has(t)).map(t=>t+':'+t.split('.')[1]+'_unadmitted').sort()),'CHECK (false) on the three tables without a producer (the r1 tables: their state CHECK, 106)');
  o.unindexed_fk=(await admin`SELECT c.conrelid::regclass::text||':'||c.conname AS f FROM pg_constraint c WHERE c.contype='f' AND c.conrelid=ANY(${TABLES}::regclass[])
      AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid AND cardinality(i.indkey::int2[])>=cardinality(c.conkey)
        AND (SELECT array_agg(k ORDER BY k) FROM unnest((i.indkey::int2[])[0:cardinality(c.conkey)-1]) k)=(SELECT array_agg(k ORDER BY k) FROM unnest(c.conkey) k))`).map(r=>r.f).sort();
  ok(o.unindexed_fk.length===0,'every foreign key is led by an index');
  const [g]=await admin`SELECT p.proacl IS NULL OR NOT EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee<>p.proowner) AS owner_only,
      has_function_privilege('c10_definer',p.oid,'EXECUTE') AS definer, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') AS app FROM pg_proc p WHERE p.oid='mdm.guard_b03_s5_insert()'::regprocedure`;
  o.guard=g;ok(g?.owner_only===true&&g.definer===false&&g.app===false,'mdm.guard_b03_s5_insert(): no EXECUTE grant');
  const [v]=await admin`SELECT p.prosecdef s, p.provolatile::text v, p.proconfig=ARRAY['search_path=pg_catalog'] AS sp, has_function_privilege('c10_definer',p.oid,'EXECUTE') d, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') a,
      has_function_privilege('public',p.oid,'EXECUTE') pub FROM pg_proc p WHERE p.oid='mdm._import_facts_valid(jsonb)'::regprocedure`;
  o.validator=v;ok(v?.s===false&&v.v==='s'&&v.sp===true&&v.d===true&&v.a===false&&v.pub===false,'mdm._import_facts_valid: invoker, STABLE, for the definer only');
});

await test('O5-10',async(o,ok)=>{
  const writers=async rel=>(await admin`SELECT DISTINCT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema')
        AND (p.prosrc ~* ${'(insert[[:space:]]+into|update|delete[[:space:]]+from|merge[[:space:]]+into)[[:space:]]+"?mdm"?[[:space:]]*[.][[:space:]]*"?'+rel+'"?([^a-z0-9_]|$)'}
             OR EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.refclassid='pg_class'::regclass AND d.refobjid=to_regclass(${'mdm.'+rel})))`).map(r=>r.f).sort();
  for(const t of TABLES){const rel=t.split('.')[1];o['writers:'+rel]=await writers(rel);
    ok(JSON.stringify(o['writers:'+rel])===JSON.stringify(R1.has(t)?['api.stage_opening']:[]),`${t}: ${R1.has(t)?'api.stage_opening (r1, 106) is the only writer':'no writer'}`);}
  for(const f of ['api.stage_opening(text,uuid,jsonb,text)','api.approve_opening(text,uuid,jsonb,text)','api.register_identity_crosswalk(text,uuid,jsonb,text)']){
    const [x]=await admin`SELECT p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND pg_get_userbyid(p.proowner)='c10_definer' AS pinned,
        has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, has_function_privilege('public',p.oid,'EXECUTE') pub
      FROM pg_proc p WHERE p.oid=${f}::regprocedure`;
    o[f]=x;ok(x.pinned===true&&x.app===true&&x.reader===false&&x.pub===false,`${f}: definer-owned, pinned, app role only`);}
});

await test('O5-11',async(o,ok)=>{
  const now=new Date(),id=()=>uuid();
  const rows={
    'mdm.opening_batch':(tx,st='VALIDATED')=>tx`INSERT INTO mdm.opening_batch (id,tenant_id,version,created_at,updated_at,entity_id,as_of,artifact_id,source_hash,state)
      VALUES (${id()},${A.T},1,${now},${now},${id()},${now},${id()},${HEX('c')},${st})`,
    'mdm.import_row':(tx,st='VALIDATED')=>tx`INSERT INTO mdm.import_row (id,tenant_id,version,created_at,updated_at,batch_id,row_key,row_hash,typed_facts,coverage,state)
      VALUES (${id()},${A.T},1,${now},${now},${id()},'r1',${HEX('d')},${tx.json({template_version_id:id(),source_row_hash:HEX('d'),values:[]})},'UNKNOWN',${st})`,
    'mdm.legacy_identity_source_manifest':tx=>tx`INSERT INTO mdm.legacy_identity_source_manifest (id,tenant_id,scope_id,namespace,source_provenance_id,source_digest,record_membership_digest,captured_at,producer_receipt_id)
      VALUES (${id()},${A.T},${A.R},'legacy.synthetic',${id()},${HEX('e')},${HEX('f')},${now},${id()})`,
    'mdm.identity_crosswalk':tx=>tx`INSERT INTO mdm.identity_crosswalk (id,tenant_id,occurrence_id,version,created_at,state,legacy_namespace,legacy_key,canonical_ref,subject_kind,source_hash,review_id,canonical_ref_kind,source_snapshot_id,canonical_scope_id)
      VALUES (${id()},${A.T},NULL,1,${now},'VERIFIED','legacy.synthetic','L-1',${id()},'mdm.item',${HEX('1')},${id()},'mdm.item',${id()},${A.R})`,
    'mdm.identity_crosswalk_typed_target':tx=>tx`INSERT INTO mdm.identity_crosswalk_typed_target (id,tenant_id,crosswalk_id,kind,mdm_item_id) VALUES (${id()},${A.T},${id()},'mdm.item',${id()})`};
  for(const [t,f] of Object.entries(rows)){
    const r=await nw(()=>admin.begin(tx=>f(tx)));o['guard:'+t]=r.out;ok(r.out==='55000:'+TX[t]&&empty(r.changed),`${t}: owner insert refused, exact text with KEY and re-entry`);
    // [106] with triggers bypassed the r1 tables refuse a non-r1 state by their state CHECK; the other three keep CHECK (false)
    const b=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx,'POSTED');}));o['bypass:'+t]=b.out;
    const rel=t.split('.')[1],con=R1.has(t)?rel+'_r1_state':rel+'_unadmitted';
    ok(b.out===`23514:new row for relation "${rel}" violates check constraint "${con}"`&&empty(b.changed),`${t}: ${R1.has(t)?'r1 state CHECK':'CHECK (false)'} with triggers bypassed`);}
  for(const who of ['adm','none']){
    const s=await nw(()=>stage(who,A.T,STAGE));o['stage:'+who]=s.out;ok(s.out==='55000:'+TX.stage&&empty(s.changed),`StageOpening (${who}): exact hold`);
    const a=await nw(()=>approve(who,A.T,APPROVE));o['approve:'+who]=a.out;ok(a.out==='55000:'+TX.approve&&empty(a.changed),`ApproveOpening (${who}): exact hold`);
    const x=await nw(()=>crosswalk(who,A.T,XW));o['crosswalk:'+who]=x.out;ok(x.out==='55000:'+TX.crosswalk&&empty(x.changed),`RegisterIdentityCrosswalk (${who}): exact hold`);}
});

await test('O5-12',async(o,ok)=>{
  // an actor of tenant B naming tenant A: the same hold (nothing of A is read)
  const s=await nw(()=>stage('bown',A.T,STAGE)),a=await nw(()=>approve('bown',A.T,APPROVE)),x=await nw(()=>crosswalk('bown',A.T,XW));
  o.other_tenant={stage:s.out,approve:a.out,crosswalk:x.out};
  ok(s.out==='55000:'+TX.stage&&a.out==='55000:'+TX.approve&&x.out==='55000:'+TX.crosswalk&&empty(s.changed)&&empty(a.changed)&&empty(x.changed),'another tenant\'s actor: the same exact holds, nothing written');
  // an unknown tenant, and a tenant that is not ACTIVE (tenant C, suspended for the rest of this run): the same exact holds
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${C.T}`;});
  const unknown=uuid();
  for(const [n,who,T] of [['unknown_tenant','adm',unknown],['suspended_own','cown',C.T],['suspended_other','adm',C.T]]){
    const s2=await nw(()=>stage(who,T,STAGE)),a2=await nw(()=>approve(who,T,APPROVE)),x2=await nw(()=>crosswalk(who,T,XW));
    o[n]={stage:s2.out,approve:a2.out,crosswalk:x2.out};
    ok(s2.out==='55000:'+TX.stage&&a2.out==='55000:'+TX.approve&&x2.out==='55000:'+TX.crosswalk&&empty(s2.changed)&&empty(a2.changed)&&empty(x2.changed),`${n}: the same exact holds, nothing written`);}
});

await test('O5-13',async(o,ok)=>{
  const FN={stage_opening:STAGE,approve_opening:APPROVE,register_identity_crosswalk:XW};
  for(const [fn,q] of Object.entries(FN)){
    const rr=await nw(()=>H.w.begin('isolation level repeatable read',tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,q,key('rr')])));
    o['repeatable_read:'+fn]=rr.out;ok(rr.out.startsWith('C1E03:')&&empty(rr.changed),fn+': REPEATABLE READ refused C1E03 first, nothing written');
    const ub=await nw(()=>unbound(tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,{bad:true},'bad key'])));
    o['unbound_invalid:'+fn]=ub.out;ok(ub.out===UNBOUND&&empty(ub.changed),fn+': unbound subject with an invalid request 42501 (bound before validation)');
    const bk=await nw(()=>as('adm',tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,q,'bad key'])));
    o['bad_key:'+fn]=bk.out;ok(bk.out.startsWith('23514:')&&bk.out.endsWith('_request_invalid')&&empty(bk.changed),fn+': bad idempotency key 23514');
    const nt=await nw(()=>as('adm',tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,NULL::uuid,$2::jsonb,$3)`,[S('adm'),q,key('nt')])));
    o['null_tenant:'+fn]=nt.out;ok(nt.out.startsWith('23514:')&&nt.out.endsWith('_request_invalid')&&empty(nt.changed),fn+': NULL tenant 23514');}
  const map=x=>({...STAGE,row_mapping:{...MAPPING,...x}});
  const bad={bad_timezone:map({source_timezone:'UTC +6'}),timezone_number:map({source_timezone:6}),
    bad_source_column:map({mappings:[{source_column:'qty col',target_key:'qty',required:true}]}),
    bad_target_key:map({mappings:[{source_column:'qty',target_key:'',required:true}]}),
    duplicate_target_key:map({mappings:[{source_column:'qty',target_key:'qty',required:true},{source_column:'qty2',target_key:'qty',required:false}]})};
  for(const [n,q] of Object.entries(bad)){const r=await nw(()=>stage('adm',A.T,q));o[n]=r.out;ok(r.out==='23514:opening_request_invalid'&&empty(r.changed),`${n}: 23514, nothing written`);}
  const two=await nw(()=>stage('adm',A.T,map({mappings:[{source_column:'qty',target_key:'qty',required:true},{source_column:'qty',target_key:'qty_copy',required:false}]})));
  o.one_column_two_targets=two.out;ok(two.out==='23514:opening_request_invalid'&&empty(two.changed),'[106] D3: one source column mapped to two distinct target keys is refused 23514, nothing written');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s5_postgres');
