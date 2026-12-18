// B03 exit suite (receipt key b03_exit_postgres): the exit-gate cases that the merged slice suites s1..s5 do not already assert
// (Owner instruction 2026-12-11 step 1; MC04 ruling CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11 section 1). Real PostgreSQL, an
// ACTUAL restricted LOGIN role, SYNTHETIC data only, a throwaway database migrated through 064. No migration is changed; the suite only
// proves what is there. The restore half of EG-05 (pg_dump of this database, restore, census and FK equality) runs in tests/postgres.py
// right after this suite, on this database (b03_exit -> b03_exit_restore).
//   X-01  EG-01 Unknown vs measured zero vs not applicable. (a) contract fixture of the selected source row (Item X-07.01, Missing Data
//         Intelligence: "Represent KNOWN_ZERO, UNKNOWN, NOT_PROVIDED and NOT_APPLICABLE distinctly." / "N/A requires a supported reason and
//         cannot enter a denominator as zero."): the four value states are distinct and N/A is never a zero; a pure reference, not a
//         runtime claim. (b) runtime: the only admitted B03 coverage states are COMPLETE / PARTIAL / UNKNOWN; KNOWN_ZERO, MEASURED_ZERO,
//         NOT_APPLICABLE and NOT_PROVIDED are refused by the T/366 coverage CHECK and the T/364 cursor-state CHECK (owner, triggers
//         bypassed, rolled back); RefreshProjection refuses a caller-claimed coverage or value 23514; ReadScopedProjection answers
//         UNKNOWN with no value for several keys; StageOpening refuses a blank policy that would turn a blank into zero or N/A 23514 and
//         holds the UNKNOWN_NOT_ZERO request before any write. The measured-zero / N/A producer stays HELD (E-2 formula_ref / METRIC_COVERAGE,
//         C036); recorded in X-01N. [106 B03-S5-R1, SA-030] StageOpening r1 (synthetic-only) replaces the 064 hold: the validated
//         UNKNOWN_NOT_ZERO request is refused before any write at authority (42501 without StageOpeningR1) and at the unknown artifact (23503).
//   X-02  EG-02 collision rejection under real concurrency: two live sessions race one shared unique key; the second blocks on the writer's
//         advisory lock (observed in pg_locks) and, once the first commits, is refused 23505 with nothing written (RegisterBarcode: same
//         scheme / code / scope for two items; PublishConversion: the same unit pair and start). The same barcode key in another tenant is not
//         a collision (it commits). Two parties with the same name are two parties (a name is not an identity; no merge).
//   X-03  EG-03 paper/online dedup: the admitted origin is (form version, origin_id) (ops.occurrence has no channel column, the C/81 request has
//         exactly five keys); a paper-labelled and an online-labelled origin of one identity: CONFLICT and one OPEN case; SAME_OCCURRENCE
//         resolves it while both occurrence rows and both origins stay; the retry of the second origin returns it without a second case; no
//         committed receipt, no effect slot. The PAPER / ONLINE channel pair itself is not modelled: X-03N.
//   X-04  EG-04 stale offline authorization: a stale and a fresh fixture envelope (and a dependency) are refused for the owner with triggers
//         bypassed (CHECK false), for the owner through the guard (OFFLINE_ACTIONS_OFF), for the definer and for the app role; no function in
//         any schema that reads or writes the offline tables is executable by a runtime role; OD-A6 OFF holds (no ReplayEnvelope K-1 / K-5);
//         a writer grant revoked between two RegisterItem calls refuses the second, nothing written.
//   X-05  EG-05 no false committed receipt under an injected failure: a test-only fault raised on the audit insert (the last write of every B03
//         writer, after its occurrence, receipt and domain rows: the fault counts this transaction's uncommitted rows of each and reports them) makes each
//         of RegisterParty, RegisterItem, PublishConversion, RegisterBarcode, CaptureOccurrence and ResolveDuplicate fail with nothing left
//         (census unchanged, the case still OPEN); the same calls then succeed without the fault; every receipt of the run is uncommitted
//         and no effect slot or binding exists. The fault is removed before the restore check.
// Usage: node tests/b03-exit-postgres.mjs local <unix-socket-dir> <database>
import {isDeepStrictEqual} from 'node:util';
import {harness,uuid,one,refusal,AUTH} from './lib-b03.mjs';

const H=await harness('exit',['adm','adm2','nob','bown']);
const {admin,w,S,key,as,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const onlyDecisions=c=>Object.keys(c).every(k=>k==='iam.scope_decision');
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const sql=fn=>`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`;
const call=fn=>(who,X,req,ik,pre)=>as(who,async tx=>{if(pre)await pre(tx);return tx.unsafe(sql(fn),[S(who),X.T,req,ik]).then(one);});
const regParty=call('register_party'),regItem=call('register_item'),pubConv=call('publish_conversion'),regBarcode=call('register_barcode'),
  capture=call('capture_occurrence'),resolve=call('resolve_duplicate');
const synthForm=(T,req)=>admin`SELECT * FROM api._publish_synthetic_form_version(${T}::uuid,${admin.json(req)}::jsonb)`.then(one);
const hash=async j=>one(await admin`SELECT api._payload_hash(${admin.json(j)}::jsonb) h`).h;
const probe=f=>refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);throw new Error('rollback');}));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const soon=(ms=60_000)=>new Date(Date.now()+ms).toISOString();

let A,B;
try{
({A,B}=await setup({A:['adm','adm2','nob'],B:['bown']}));
const m=await H.normalMode();if(m.optional!=='ADMIT')throw new Error('NORMAL mode not armed');
const U={};
for(const [c,d,p] of [['kg','MASS',3],['g','MASS',0],['pc','COUNT',0],['box','COUNT',0]])
  U[c]=(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${c},${d},${p}::integer) AS id`)[0].id;
const UB=(await admin`SELECT api._publish_synthetic_unit(${B.T}::uuid,'pc','COUNT',0) AS id`)[0].id;
for(const k of ['adm','adm2'])for(const a of ['RegisterParty','RegisterItem','PublishConversion','RegisterBarcode','CaptureOccurrence','ResolveDuplicate'])await A.grant(k,a);
for(const a of ['RegisterItem','RegisterBarcode'])await B.grant('bown',a);
await A.grant('adm','ReadScopedProjection');
const item=(o={})=>({item_name:'Synthetic Item '+uuid().slice(0,6),item_kind:'GOODS',base_uom_id:U.pc,...o});
const party=(o={})=>({party_name:'Synthetic Party '+uuid().slice(0,6),party_kind:'ORGANIZATION',roles:[{scope_id:A.R,role_key:'customer'}],...o});

// ---------------------------------------------------------------- EG-01
await test('X-01',async(o,ok)=>{
  // (a) contract fixture of the selected source row; a pure reference of the four value states, not a runtime claim
  const STATES=['KNOWN_ZERO','UNKNOWN','NOT_PROVIDED','NOT_APPLICABLE'];
  const valid=v=>STATES.includes(v.state)&&(v.state==='KNOWN_ZERO'?v.value==='0':!('value' in v))&&(v.state!=='NOT_APPLICABLE'||(typeof v.reason==='string'&&v.reason.length>0));
  const denominator=vs=>vs.filter(v=>v.state==='KNOWN_ZERO').length;  // only a measured value enters a denominator; N/A, UNKNOWN, NOT_PROVIDED never as 0
  const sample=[{state:'KNOWN_ZERO',value:'0'},{state:'UNKNOWN'},{state:'NOT_PROVIDED'},{state:'NOT_APPLICABLE',reason:'service item: no stock'}];
  o.contract={distinct:new Set(sample.map(v=>v.state)).size,all_valid:sample.every(valid),na_without_reason:valid({state:'NOT_APPLICABLE'}),
    unknown_with_zero:valid({state:'UNKNOWN',value:'0'}),denominator:denominator(sample)};
  ok(o.contract.distinct===4&&o.contract.all_valid&&!o.contract.na_without_reason&&!o.contract.unknown_with_zero&&o.contract.denominator===1,
    'contract: four distinct states; N/A needs a reason; UNKNOWN carries no zero; only the measured zero enters the denominator');
  // (b) runtime: no B03 path can store or answer a claimed measured zero or N/A
  const at=new Date(),sha=c=>c.repeat(64);
  o.coverage={};
  for(const s of ['KNOWN_ZERO','MEASURED_ZERO','NOT_APPLICABLE','NOT_PROVIDED']){
    o.coverage[s]=await probe(tx=>tx`INSERT INTO rpt.source_snapshot (id,tenant_id,scope_id,projection_key,metric_version_id,source_cutoff,filter_digest,source_manifest_ref,snapshot_hash,coverage_state)
      VALUES (${uuid()},${A.T},${A.R},'p1',${uuid()},${at},${sha('f')},${uuid()},${sha('s')},${s})`);
    ok(o.coverage[s].startsWith('23514:')&&o.coverage[s].includes('"source_snapshot_coverage_state_check"'),`T/366 coverage_state ${s} refused by its CHECK`);}
  o.cursor={};
  for(const s of ['KNOWN_ZERO','NOT_APPLICABLE']){
    o.cursor[s]=await probe(tx=>tx`INSERT INTO rpt.projection_cursor (id,tenant_id,version,created_at,updated_at,scope_id,projection_key,last_event_id,last_sequence,updated_through,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${A.R},'p1',NULL,0,NULL,${s})`);
    ok(o.cursor[s].startsWith('23514:')&&o.cursor[s].includes('"projection_cursor_state_check"'),`T/364 cursor state ${s} refused by its CHECK`);}
  o.admitted_states=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conname='source_snapshot_coverage_state_check'`)[0]?.d;
  ok(o.admitted_states===`CHECK ((coverage_state = ANY (ARRAY['COMPLETE'::text, 'PARTIAL'::text, 'UNKNOWN'::text])))`,'admitted coverage states exactly COMPLETE / PARTIAL / UNKNOWN');
  const job=q=>admin`SELECT rpt.refresh_projection(${A.T}::uuid,${admin.json(q)}::jsonb) AS r`.then(r=>r[0].r);
  for(const [n,extra] of Object.entries({coverage_complete:{coverage_state:'COMPLETE'},value_zero:{value:0},not_applicable:{coverage_state:'NOT_APPLICABLE'}})){
    const r=await nw(()=>job({scope_id:A.R,projection_key:'stock.on_hand',...extra}));o['refresh_'+n]=r.out;
    ok(r.out==='23514:projection_refresh_request_invalid'&&empty(r.changed),`RefreshProjection: caller ${n} refused 23514, nothing written`);}
  const read=(k,q)=>as(k,tx=>tx`SELECT api.read_scoped_projection(${S(k)},${A.T}::uuid,${tx.json(q)}::jsonb) AS r`.then(r=>r[0].r));
  o.read={};
  for(const pk of ['stock.on_hand','sales.daily','cash.counted']){
    const r=await nw(async()=>{o.read[pk]=await read('adm',{scope_id:A.R,projection_key:pk,page_size:10});return 'OK';});
    const x=o.read[pk];
    ok(r.out==='OK'&&x.coverage_state==='UNKNOWN'&&x.reason_key==='NO_METRIC_DEFINITION'&&Array.isArray(x.rows)&&x.rows.length===0
      &&!['value','total','zero','not_applicable'].some(k=>k in x)&&empty(r.changed),`${pk}: UNKNOWN [] with its reason, no value, nothing written`);}
  const MAPPING={template_version_id:uuid(),header_row:1,source_timezone:'UTC',mappings:[{source_column:'qty',target_key:'qty',required:true}],blank_policy:'UNKNOWN_NOT_ZERO'};
  const STAGE={as_of:new Date(Date.now()-3_600_000).toISOString(),artifact_id:uuid(),source_hash:'a'.repeat(64),row_mapping:MAPPING};
  const stage=q=>as('adm',tx=>tx`SELECT * FROM api.stage_opening(${S('adm')},${A.T}::uuid,${tx.json(q)},${key('stage')})`);
  for(const bp of ['KNOWN_ZERO','NOT_APPLICABLE','BLANK_AS_ZERO','MEASURED_ZERO']){
    const r=await nw(()=>stage({...STAGE,row_mapping:{...MAPPING,blank_policy:bp}}));o['blank_'+bp]=r.out;
    ok(r.out.startsWith('23514:')&&empty(r.changed),`StageOpening blank_policy ${bp} refused 23514, nothing written`);}
  const held=await nw(()=>stage(STAGE));o.blank_unknown_not_zero=held.out;
  // [106 B03-S5-R1, SA-030] StageOpening r1 replaces the 064 hold: inside this suite's live synthetic context the validated UNKNOWN_NOT_ZERO
  // request meets authority (no StageOpeningR1 grant: 42501) and, granted, the unknown artifact (23503); nothing written either way
  ok(held.out==='42501:authority held'&&empty(held.changed),'UNKNOWN_NOT_ZERO validated, then refused before any write (no StageOpeningR1 grant)');
  await A.grant('adm','StageOpeningR1');
  const unknown=await nw(()=>stage(STAGE));o.blank_unknown_not_zero_granted=unknown.out;
  ok(unknown.out==='23503:opening_artifact_unknown'&&empty(unknown.changed),'UNKNOWN_NOT_ZERO validated, granted: the unknown artifact refused before any write');
  o.rows=one(await admin`SELECT (SELECT count(*) FROM rpt.source_snapshot)+(SELECT count(*) FROM rpt.projection_cursor)+(SELECT count(*) FROM mdm.import_row)+(SELECT count(*) FROM mdm.opening_batch) AS n`).n;
  ok(Number(o.rows)===0,'no snapshot, cursor, import row or opening batch exists');
});
H.OUT['X-01N']={status:'NOT_RUN',observed:{not_run_reentry:[
  'measured zero and NOT_APPLICABLE positives: no admitted B03 producer; re-entry the E-2 formula_ref / METRIC_COVERAGE family and a qualified native producer (MC04 combined ruling 2026-12-11 sections 5.2-5.3; C036 before B04/B05 report acceptance)',
  'tracking NOT_APPLICABLE / untracked item: tracking choice HELD (D-09, OD-A1); re-entry TR-01..TR-08 (C029)']}};

// ---------------------------------------------------------------- EG-02
// One racer opens its transaction, runs the writer and holds the transaction open; the second runs the same key in another session and must
// wait on the writer's advisory lock (seen in pg_locks); then the first commits and the second is decided against the committed row.
const race=async(first,second)=>{
  let release,ran=false;const gate=new Promise(r=>{release=r;});
  const p1=first(async()=>{ran=true;await gate;}).then(x=>({out:'OK',x}),e=>({out:`${e.code}:${e.message}`}));
  for(let i=0;!ran&&i<1200;i++)await sleep(25);  // up to 30 s (review round 2 NIT)
  const before=await H.census();
  let waited=false;
  const p2=second().then(x=>({out:'OK',x}),e=>({out:`${e.code}:${e.message}`}));
  for(let i=0;i<1200;i++){
    const [x]=await admin`SELECT count(*)::int n FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND NOT l.granted AND a.datname=current_database()`;
    if(x.n>0){waited=true;break;}await sleep(25);}
  release();const r1=await p1,r2=await p2;const after=await H.census();
  return {ran,waited,first:r1,second:r2,changed:H.delta(before,after)};
};
const holding=(who,fn,X,req,ik)=>hold=>as(who,async tx=>{const r=await tx.unsafe(sql(fn),[S(who),X.T,req,ik]).then(one);await hold();return r;});
const plain=(who,fn,X,req,ik)=>()=>as(who,tx=>tx.unsafe(sql(fn),[S(who),X.T,req,ik]).then(one));

let I1,I2;
await test('X-02',async(o,ok)=>{
  I1=await regItem('adm',A,item(),key('i1'));I2=await regItem('adm',A,item(),key('i2'));
  const bc=(it,x={})=>({item_id:it,code:'2000000000093',scheme:'EAN13',scope_id:A.R,...x});
  const b=await race(holding('adm','register_barcode',A,bc(I1.item_id),key('rb1')),plain('adm2','register_barcode',A,bc(I2.item_id),key('rb2')));
  o.barcode={ran:b.ran,waited:b.waited,first:b.first.out,second:b.second.out};
  ok(b.ran&&b.waited,'barcode: the second session waited on the advisory lock while the first held it (a real race)');
  ok(b.first.out==='OK'&&b.second.out==='23505:barcode_collision','barcode: exactly one commit, the other 23505 barcode_collision (no silent merge)');
  const [n]=await admin`SELECT count(*)::int n,min(item_id::text) it FROM mdm.barcode_alias WHERE tenant_id=${A.T} AND code='2000000000093'`;
  o.barcode_rows=n;ok(n.n===1&&n.it===I1.item_id,'one alias row, bound to the first item');
  o.barcode_delta=b.changed;ok(b.changed['ops.command_receipt']===1&&b.changed['mdm.barcode_alias']===1,'the race left exactly the winner\'s receipt and alias: the loser wrote nothing');
  const cv=x=>({from_uom_id:U.box,to_uom_id:U.pc,numerator:x,denominator:'1',rounding:'HALF_EVEN',effective_from:soon(5*3_600_000)});
  const req1=cv('12'),req2={...cv('10'),effective_from:req1.effective_from};
  const c=await race(holding('adm','publish_conversion',A,req1,key('pc1')),plain('adm2','publish_conversion',A,req2,key('pc2')));
  o.conversion={ran:c.ran,waited:c.waited,first:c.first.out,second:c.second.out};
  ok(c.ran&&c.waited,'conversion: the second session waited on the pair lock');
  ok(c.first.out==='OK'&&c.second.out==='23505:conversion_exists','conversion: exactly one commit, the other 23505 conversion_exists');
  const [cn]=await admin`SELECT count(*)::int n,min(numerator)::text num FROM mdm.conversion WHERE tenant_id=${A.T} AND from_uom_id=${U.box} AND to_uom_id=${U.pc}`;
  o.conversion_rows=cn;ok(cn.n===1&&cn.num==='12.000000000000','one conversion row, the first factors');
  o.conversion_delta=c.changed;ok(c.changed['ops.command_receipt']===1&&c.changed['mdm.conversion']===1,'the race left exactly the winner\'s receipt and conversion: the loser wrote nothing');
  // the same barcode key in another tenant is not a collision
  const IB=await regItem('bown',B,{item_name:'Synthetic Item B',item_kind:'GOODS',base_uom_id:UB},key('ib'));
  const ob=await nw(async()=>{o.other_tenant=await regBarcode('bown',B,{item_id:IB.item_id,code:'2000000000093',scheme:'EAN13',scope_id:B.R},key('rbb'));return 'OK';});
  ok(ob.out==='OK'&&o.other_tenant.state==='ACTIVE'&&ob.changed['mdm.barcode_alias']===1,'same scheme / code in another tenant: committed, not a collision');
  // a name is not an identity: two parties with one name are two parties, nothing merged
  const nm='Synthetic Same Name '+H.run;
  const p1=await regParty('adm',A,party({party_name:nm}),key('pa'));const r2=await nw(async()=>{o.p2=await regParty('adm2',A,party({party_name:nm}),key('pb'));return 'OK';});
  o.parties=[p1.party_id,o.p2?.party_id];
  ok(r2.out==='OK'&&p1.party_id&&o.p2.party_id&&p1.party_id!==o.p2.party_id&&r2.changed['mdm.party']===1,'same name: a second, distinct party');
  const [pn]=await admin`SELECT count(*)::int n FROM mdm.party WHERE tenant_id=${A.T} AND name=${nm}`;o.same_name_rows=pn.n;ok(pn.n===2,'two rows, no merge');
});

// ---------------------------------------------------------------- EG-03
const field=(k,kind,x={})=>({key:k,kind,label_key:'b03.form.'+k,required:false,sensitive:false,...x});
const SCHEMA={schema_version:'synthetic-form-v1',fields:[field('qty','DECIMAL',{required:true,precision:3}),field('lot','KEY',{required:true})],
  print_template_version_id:uuid(),allowed_action_keys:['CaptureOccurrence'],identity_keys:['lot'],...{}};
let F,DC2;
const facts=async values=>({form_schema_version_id:F.form_version_id,values,form_hash:await hash(SCHEMA)});
const V=(lot,qty='5')=>[{key:'qty',kind:'DECIMAL',value:qty},{key:'lot',kind:'KEY',value:lot}];
await test('X-03',async(o,ok)=>{
  F=await synthForm(A.T,{form_id:uuid(),schema_version:'synthetic-form-v1',field_schema:SCHEMA,scope_id:A.R,effective_from:new Date(Date.now()-1000).toISOString()});
  o.occurrence_columns=(await admin`SELECT attname FROM pg_attribute WHERE attrelid='ops.occurrence'::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum`).map(r=>r.attname);
  ok(!o.occurrence_columns.some(c=>/channel|medium|source_kind|paper|online/i.test(c))&&o.occurrence_columns.includes('origin_namespace')&&o.occurrence_columns.includes('origin_id'),
    'origin is (origin_namespace, origin_id); no channel column');
  o.unique=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='ops.occurrence'::regclass AND contype='u' ORDER BY 1`).map(r=>r.d);
  ok(o.unique.includes('UNIQUE (tenant_id, origin_namespace, origin_id)'),'one occurrence per origin');
  const lot='LOT-X3-'+H.run,at=new Date().toISOString(),af=await facts(V(lot));
  const paper={form_version_id:F.form_version_id,origin_id:'paper-'+H.run,occurred_at:at,actual_facts:af,evidence_ids:[]};
  const online={...paper,origin_id:'online-'+H.run};
  const p=await capture('adm',A,paper,key('cp'));
  const ikOnline=key('co');const r=await nw(async()=>{o.online=await capture('adm2',A,online,ikOnline);return 'OK';});
  ok(p.state==='CAPTURED'&&r.out==='OK'&&o.online.state==='CONFLICT'&&o.online.dedup_case_id&&r.changed['ops.dedup_case']===1,'two origins, one identity: CONFLICT and one OPEN case');
  DC2=o.online.dedup_case_id;
  const rt=await nw(async()=>{const x=await capture('adm2',A,online,ikOnline);o.retry=x.replayed===true&&x.occurrence_id===o.online.occurrence_id;return 'OK';});
  ok(o.retry&&onlyDecisions(rt.changed),'retry of the second origin: the original, no second case');
  o.changed_payload=await refusal(async()=>capture('adm2',A,{...online,actual_facts:await facts(V(lot,'6'))},ikOnline));
  ok(o.changed_payload==='23505:idempotency_key_reused_with_different_payload','same key, changed payload 23505');
  o.distinct=await refusal(()=>resolve('adm',A,{dedup_case_id:DC2,decision:'DISTINCT_OCCURRENCE',reason:'synthetic',evidence_ids:[]},key('rdd')));
  ok(HELD_KEY(o.distinct,'DEDUP_DECISION_NOT_PROVEN'),'DISTINCT without proof refused');
  const s=await resolve('adm',A,{dedup_case_id:DC2,decision:'SAME_OCCURRENCE',reason:'synthetic paper and online entry of one event',evidence_ids:[]},key('rds'));
  ok(s.state==='RESOLVED'&&[...s.occurrence_ids].sort().join()===[p.occurrence_id,o.online.occurrence_id].sort().join(),'SAME_OCCURRENCE resolves the pair');
  const occ=await admin`SELECT origin_id,state FROM ops.occurrence WHERE id IN (${p.occurrence_id},${o.online.occurrence_id}) ORDER BY origin_id`;
  o.occurrences=occ.map(x=>`${x.origin_id}:${x.state}`);
  ok(o.occurrences.length===2&&isDeepStrictEqual(occ.map(x=>x.origin_id),['online-'+H.run,'paper-'+H.run]),'both occurrence rows and both origins preserved after resolution');
  const [rc]=await admin`SELECT count(*) FILTER (WHERE committed_at IS NOT NULL OR effect_refs<>'[]'::jsonb)::int bad,count(*)::int n FROM ops.command_receipt
    WHERE occurrence_id IN (${p.occurrence_id},${o.online.occurrence_id}) OR id=${s.receipt_id}`;
  const [sl]=await admin`SELECT (SELECT count(*) FROM ops.committed_effect_slot)::int+(SELECT count(*) FROM ops.effect_binding)::int n`;
  o.receipts=rc;o.effect_rows=sl.n;ok(rc.n>=3&&rc.bad===0&&sl.n===0,'no committed receipt, no effect slot or binding');
});
H.OUT['X-03N']={status:'NOT_RUN',observed:{not_run_reentry:[
  'PAPER / ONLINE channel pair: the admitted C/81 contract has no channel (origin = form version + origin_id); a typed channel and the public paper form need C049 (form, field, line-group, serial and print binding) and PublishFormVersion admission (FORM_PRINT_MAPPING_HELD)',
  'same-envelope replay positive: C/82 ReplayEnvelope not routed (D-35, OD-A6 OFF); re-entry an admitted C82 path']}};

// ---------------------------------------------------------------- EG-04
await test('X-04',async(o,ok)=>{
  const at=new Date(),stale=new Date(Date.now()-30*86_400_000);
  const dev=uuid();
  const env=(occ,id=uuid())=>tx=>tx`INSERT INTO ops.offline_envelope (id,tenant_id,version,created_at,updated_at,device_ref,origin_id,actor_id,payload_hash,payload,occurred_at,state)
    VALUES (${id},${A.T},1,${at},${at},${dev},${'env-'+id.slice(0,8)},${H.P.adm},${'a'.repeat(64)},'{}'::jsonb,${occ},'HELD')`;
  const dep=tx=>tx`INSERT INTO ops.offline_dependency (id,tenant_id,envelope_id,predecessor_receipt_id,predecessor_origin_key,dependency_namespace,dependency_state)
    VALUES (${uuid()},${A.T},${uuid()},NULL,'x','y','WAITING')`;
  o.physical={stale:await probe(env(stale)),fresh:await probe(env(at)),dependency:await probe(dep)};
  ok(o.physical.stale.includes('"offline_envelope_unadmitted"')&&o.physical.fresh.includes('"offline_envelope_unadmitted"')&&o.physical.dependency.includes('"offline_dependency_unadmitted"'),
    'stale and fresh envelopes and a dependency refused by CHECK (false), triggers bypassed');
  for(const [n,f] of Object.entries({stale:env(stale),fresh:env(at),dependency:dep})){
    const r=await nw(()=>admin.begin(f));o['guard_'+n]=r.out;ok(HELD_KEY(r.out,'OFFLINE_ACTIONS_OFF')&&empty(r.changed),`${n}: owner refused OFFLINE_ACTIONS_OFF, nothing written`);}
  o.definer=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await env(at)(tx);}));
  ok(o.definer.startsWith('42501:'),'definer: no insert privilege');
  o.app=await refusal(()=>as('adm',tx=>env(at)(tx)));ok(o.app.startsWith('42501:'),'app role: refused');
  const fns=await admin`SELECT p.oid::regprocedure::text f,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') OR has_function_privilege('c10_app_reader',p.oid,'EXECUTE') OR has_function_privilege('public',p.oid,'EXECUTE') AS runtime
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')
      AND (p.prosrc ~* 'offline_(envelope|dependency)' OR p.proname ~* 'replay|envelope')`;
  o.offline_functions=fns.map(r=>`${r.f}:${r.runtime}`);
  ok(fns.length>0&&fns.every(r=>!r.runtime),'no function touching the offline tables or named replay / envelope is executable by a runtime role');
  o.registry=one(await admin`SELECT (SELECT count(*) FROM iam.grantable_action WHERE action_key='ReplayEnvelope')::int k1,(SELECT count(*) FROM sas.action_work_class WHERE action_key='ReplayEnvelope')::int k5`);
  ok(o.registry.k1===0&&o.registry.k5===0,'OD-A6 OFF: no ReplayEnvelope K-1 / K-5 row');
  // live authority on an admitted writer: a grant revoked between two calls refuses the second, nothing written
  const g=await A.grant('nob','RegisterItem');
  o.before=await refusal(()=>regItem('nob',A,item(),key('lv1')));
  await admin`UPDATE iam.authority_grant SET revoked_at=now() WHERE id=${g}`;
  const r=await nw(()=>regItem('nob',A,item(),key('lv2')));o.after=r.out;
  ok(o.before==='OK'&&o.after===AUTH&&onlyDecisions(r.changed),'grant revoked between two writer calls: the second refused, nothing but the authority decision written');
});

// ---------------------------------------------------------------- EG-05
await test('X-05',async(o,ok)=>{
  try{
  // the fault schema, function and trigger are created inside the try, so a partial setup failure is dropped in finally (review round 2 NIT)
  await admin.unsafe(`CREATE SCHEMA c10test_fault`);
  // SECURITY DEFINER owned by the superuser (reads past RLS); counts the rows this transaction wrote and has not committed (xmin in progress;
  // the suite runs nothing else concurrently here), so the message proves the occurrence, receipt and domain writes came before the fault
  await admin.unsafe(`CREATE FUNCTION c10test_fault.raise() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
    DECLARE t text := current_setting('c10test.fault', true); o bigint; r bigint; d bigint;
    BEGIN
      IF coalesce(t, '') <> '' THEN
        SELECT count(*) INTO o FROM ops.occurrence WHERE pg_xact_status(xmin::text::xid8) = 'in progress';
        SELECT count(*) INTO r FROM ops.command_receipt WHERE pg_xact_status(xmin::text::xid8) = 'in progress';
        EXECUTE format('SELECT count(*) FROM %s WHERE pg_xact_status(xmin::text::xid8) = %L', t::regclass, 'in progress') INTO d;
        RAISE EXCEPTION 'injected fault after native writes: occurrence=% receipt=% target=%', o, r, d USING ERRCODE = 'P0001';
      END IF;
      RETURN NULL;
    END $f$`);
  await admin.unsafe(`GRANT USAGE ON SCHEMA c10test_fault TO PUBLIC`);
  await admin.unsafe(`CREATE TRIGGER zz_c10test_fault AFTER INSERT ON aud.audit_record FOR EACH ROW EXECUTE FUNCTION c10test_fault.raise()`);
    const fault=t=>tx=>tx`SELECT set_config('c10test.fault',${t},true)`;
    const lot='LOT-X5-'+H.run;
    const first=await capture('adm',A,{form_version_id:F.form_version_id,origin_id:'x5-a-'+H.run,occurred_at:new Date().toISOString(),actual_facts:await facts(V(lot)),evidence_ids:[]},key('x5a'));
    const second=await capture('adm2',A,{form_version_id:F.form_version_id,origin_id:'x5-b-'+H.run,occurred_at:new Date().toISOString(),actual_facts:await facts(V(lot)),evidence_ids:[]},key('x5b'));
    const DC5=second.dedup_case_id;ok(first.state==='CAPTURED'&&second.state==='CONFLICT'&&DC5,'an OPEN case to resolve');
    const capReq={form_version_id:F.form_version_id,origin_id:'x5-c-'+H.run,occurred_at:new Date().toISOString(),actual_facts:await facts(V('LOT-X5C-'+H.run)),evidence_ids:[]};
    const cases={
      RegisterParty:[regParty,party(),'mdm.party'],
      RegisterItem:[regItem,item(),'mdm.item'],
      PublishConversion:[pubConv,{from_uom_id:U.kg,to_uom_id:U.g,numerator:'1000',denominator:'1',rounding:'HALF_EVEN',effective_from:soon(9*3_600_000)},'mdm.conversion'],
      RegisterBarcode:[regBarcode,{item_id:I1.item_id,code:'2000000000109',scheme:'EAN13',scope_id:A.R},'mdm.barcode_alias'],
      CaptureOccurrence:[capture,capReq,'ops.occurrence'],
      ResolveDuplicate:[resolve,{dedup_case_id:DC5,decision:'SAME_OCCURRENCE',reason:'synthetic',evidence_ids:[]},'ops.dedup_case']};
    o.faulted={};o.clean={};
    for(const [n,[fn,req,target]] of Object.entries(cases)){
      const ik=key('f-'+n);
      const r=await nw(()=>fn('adm',A,req,ik,fault(target)));o.faulted[n]=r.out;
      const m=r.out.match(/^P0001:injected fault after native writes: occurrence=(\d+) receipt=(\d+) target=(\d+)$/);
      const wrote=m&&Number(m[1])===1&&Number(m[2])===1&&Number(m[3])===1;  // ResolveDuplicate: its own occurrence and receipt, the case row updated
      ok(!!wrote,`${n}: the fault fired after the occurrence, receipt and domain writes (${r.out})`);
      ok(empty(r.changed),`${n}: atomic rollback, nothing left (${JSON.stringify(r.changed)})`);
      const c=await nw(async()=>{const x=await fn('adm',A,req,ik);o.clean[n]=x.replayed===true?'REPLAYED':'OK';return 'OK';});
      ok(c.out==='OK'&&o.clean[n]==='OK'&&c.changed['ops.command_receipt']===1,`${n}: the same key without the fault commits once (no half state was kept)`);
    }
    const [dc]=await admin`SELECT state,version FROM ops.dedup_case WHERE id=${DC5}`;o.case_after=dc;ok(dc.state==='RESOLVED'&&Number(dc.version)===2,'the case went OPEN -> RESOLVED exactly once');
  }finally{
    await admin.unsafe(`DROP SCHEMA IF EXISTS c10test_fault CASCADE`);
  }
  o.fault_removed=one(await admin`SELECT to_regnamespace('c10test_fault') IS NULL AS gone,
    NOT EXISTS (SELECT FROM pg_trigger WHERE tgname='zz_c10test_fault') AS no_trigger`);
  ok(o.fault_removed.gone&&o.fault_removed.no_trigger,'the test fault is removed (not in the dump)');
  const [rc]=await admin`SELECT count(*)::int n,count(*) FILTER (WHERE state NOT IN ('RECORDED','CAPTURED') OR effect_refs<>'[]'::jsonb OR committed_at IS NOT NULL)::int bad FROM ops.command_receipt
    WHERE action_key IN ('RegisterParty','RegisterItem','PublishConversion','RegisterBarcode','CaptureOccurrence','ResolveDuplicate')`;
  const [sl]=await admin`SELECT (SELECT count(*) FROM ops.committed_effect_slot)::int s,(SELECT count(*) FROM ops.effect_binding)::int b`;
  o.receipts=rc;o.effects=sl;ok(rc.n>=15&&rc.bad===0&&sl.s===0&&sl.b===0,'every receipt of the run uncommitted; no effect slot or binding');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_exit_postgres');
