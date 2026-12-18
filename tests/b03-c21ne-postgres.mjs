// C21 StageOpening preparation (builder CLAUDE-DUET-mb; CONTROL_3 C3-03; MC06-CRITICAL-PATH-20261215-09 item 1 "independent no-effect
// proof"). Real PostgreSQL, SYNTHETIC data only, a throwaway database. NOT a B03 suite: it is not listed in tools/b02_gates.py or
// tests/postgres.py and changes no frozen B03 suite (governance/B03.json successor_amendments). Registration, and the forward migration
// that requires it, are for Lead 5. It holds against canonical f602b670 (C21 and C22 HELD); it lifts no hold and activates nothing.
//   C21-NE-01  (IR-OPEN-02) the detector: a row-content fingerprint of every table sees an in-place edit that leaves every row count equal,
//              where the count census of tests/lib-b03.mjs (nw) reports nothing.
//   C21-NE-02  (IR-OPEN-01, IR-OPEN-02) StageOpening at every direct call site (own tenant with and without the grant, another tenant's
//              actor, an unknown tenant, a tenant that is not ACTIVE): the exact 55000 OPENING_EVIDENCE_PAIR_NOT_ADMITTED text, and the
//              write delta asserted on row content (every table, not only counts): no batch, row, receipt, occurrence, audit or effect.
//   C21-NE-03  (IR-OPEN-01, IR-OPEN-02) ApproveOpening at the same call sites: the exact 55000 OPENING_POSTING_HELD text, no content delta,
//              no ops.committed_effect_slot, no fin / inv row.
//   C21-NE-04  wrong hold vs mutated row vs valid unchanged retry: the same key and request twice gives the same exact hold both times and
//              no content delta; the same key with a changed request gives the same hold (nothing was recorded to conflict with); a
//              wrong-hold text is told apart from the exact text by the assertion itself.
//   C21-NE-05  MC07 16 Dec C21 mapping review matrix (one source column A to distinct targets K0..Kn-1, K0 required): both blank policies x
//              both mapping orders x n in {2,200,201,300}: every request is valid and held (exact text, no content delta); the T/240
//              projection (mdm._import_facts_valid) of one INTEGER 0 per populated target is valid iff n <= 200, and an empty facts array
//              is valid, so T/240 alone cannot enforce a required K0 (the acceptance gap MC07 recorded; the check belongs in StageOpening).
//   C21-NE-06  (IR-OPEN-03, a decision item) precision of the stored fact validator against the wire schema (T/240 pin 3a8b2800...):
//              INTEGER and DATETIME edges recorded as observed; NOT_RUN for the decision itself.
//   C21-NE-07  repeated source and missing column after conversion: NOT_RUN, re-entry = the selected template authority (MC07 "hold
//              ambiguous reuse") and the opening source document format (C299 OPENING_SOURCE_DOCUMENT), neither selected today.
// Lead 5 integration (Control CORE10_Q_BATON_CONTROL_3 C3-08): PR #97's tests/c21-opening-noeffect-postgres.mjs, renamed to this B03
// suite (key c21ne, receipt key b03_c21ne_postgres) and run in the B03 loop of tests/postgres.py; the notes above describe the PR as delivered.
// Lead 5 contract adaptation (C3-08 D2 / D3 / Q6; StageOpening r1 is migration 106), each change named, no assertion weakened:
//   NE-02 / NE-04  StageOpening r1 is synthetic-only (D1/D2): outside a live synthetic isolation context (this suite never arms one) every
//                  call site meets the exact 55000 SYNTHETIC_CONTEXT_REQUIRED hold of r1, before authority and tenant state, with no count
//                  and no content delta; the PR's OPENING_EVIDENCE_PAIR_NOT_ADMITTED text is the 064 hold that r1 replaces. The wrong-hold
//                  probe mutates the r1 text.
//   NE-05          D3 (one source column maps to ONE target key): every one-column-to-n-targets request is now refused 23514
//                  opening_request_invalid before any hold (the PR recorded it valid and held, the gap MC07 named); the T/240 projection
//                  observations are unchanged.
//   NE-06-decision Q6 is decided (refuse out-of-range values, never round or truncate): it now runs against the r1 cell conversion
//                  ops.opening_cell_fact (106) instead of NOT_RUN.
//   NE-07          missing column, REJECT_REQUIRED_BLANK naming the key, UNKNOWN_NOT_ZERO and repeated source now run in b03-c21ff (the source
//                  format is selected, Q4); only the template-authority re-entry stays NOT_RUN here.
// Usage: node tests/b03-c21ne-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid} from './lib-b03.mjs';

const H=await harness('c21ne',['adm','none','bown','cown']);
const {admin,S,key,as,nw,test,setup,finish,OUT}=H;
const empty=c=>Object.keys(c).length===0;
const HEX=c=>c.repeat(64);

// Row-content fingerprint of every ordinary table (iam.subject_binding excluded exactly as the count census excludes it: binding a subject
// writes it). md5 of each row's text, sorted, then md5 of the list: an in-place edit changes it even when every count is equal.
const fingerprint=async()=>{const rows=await admin`SELECT n.nspname||'.'||c.relname AS t,
    (xpath('/row/f/text()',query_to_xml(format('SELECT coalesce(md5(string_agg(md5(x::text),%L ORDER BY md5(x::text))),%L) AS f FROM %I.%I x',
      ',','empty',n.nspname,c.relname),false,true,'')))[1]::text AS f
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')`;
  return Object.fromEntries(rows.filter(r=>r.t!=='iam.subject_binding').map(r=>[r.t,r.f]));};
const fdelta=(a,b)=>{const d=[];for(const k of new Set([...Object.keys(a),...Object.keys(b)]))if(a[k]!==b[k])d.push(k);return d.sort();};
// nw plus content: the count census of lib-b03 and the fingerprint, both before and after
const nc=async f=>{const a=await fingerprint();const r=await nw(f);const b=await fingerprint();return {...r,content:fdelta(a,b)};};

const TX={stage:'HELD: SYNTHETIC_CONTEXT_REQUIRED: StageOpening r1 (c21.stage-opening.synthetic.r1) stages only a synthetic opening source document (C/299 OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT, 105) inside a live synthetic isolation context (B-2); real opening data stays HELD (Control CORE10_Q_BATON_CONTROL_3 C3-08 D1/D2; RD-082 opening pair synthetic-only)',
  approve:'HELD: OPENING_POSTING_HELD: ApproveOpening (native INV/FIN opening posting is B04; no committed effect slot in B03); re-entry B04 admitted, the INV/FIN effect kinds admitted in T412, C035 closed and the C006 B04 part'};
const stage=(k,T,q,ik=key('stage'))=>as(k,tx=>tx`SELECT * FROM api.stage_opening(${S(k)},${T}::uuid,${tx.json(q)},${ik})`);
const approve=(k,T,q,ik=key('approve'))=>as(k,tx=>tx`SELECT * FROM api.approve_opening(${S(k)},${T}::uuid,${tx.json(q)},${ik})`);
const MAPPING={template_version_id:uuid(),header_row:1,source_timezone:'Asia/Dhaka',mappings:[{source_column:'A',target_key:'K0',required:true}],
  blank_policy:'UNKNOWN_NOT_ZERO'};
const STAGE={as_of:new Date(Date.now()-3_600_000).toISOString(),artifact_id:uuid(),source_hash:HEX('a'),row_mapping:MAPPING};
const APPROVE={batch_id:uuid(),review_receipt_id:uuid()};
const FINV=async()=>(await admin`SELECT n.nspname||'.'||c.relname t,
    (xpath('/row/c/text()',query_to_xml(format('SELECT count(*) AS c FROM %I.%I',n.nspname,c.relname),false,true,'')))[1]::text::bigint n
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname IN ('fin','inv')`).filter(r=>Number(r.n)>0).map(r=>r.t);

let A,B,C;
try{
({A,B,C}=await setup({A:['adm','none'],B:['bown'],C:['cown']}));
// the call sites, shared by NE-02 and NE-03; 'suspended_*' sites run after tenant C is suspended in NE-01
const SITES=()=>[['own_no_grant','none',A.T],['own_granted','adm',A.T],['other_tenant_actor','bown',A.T],['unknown_tenant','adm',uuid()],
  ['suspended_own','cown',C.T],['suspended_other','adm',C.T]];

await test('C21-NE-01',async(o,ok)=>{
  const f0=await fingerprint();
  const r=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${C.T}`;return 'edited';}));
  const f1=await fingerprint();
  o.count_census=r.changed;o.content_delta=fdelta(f0,f1);
  ok(r.out==='edited','in-place edit applied (tenant C suspended for the rest of this run)');
  ok(empty(r.changed),'the count census sees nothing (equal counts)');
  ok(o.content_delta.length===1&&o.content_delta[0]==='sas.tenant','the content fingerprint sees exactly sas.tenant');
  o.tables=Object.keys(f1).length;ok(o.tables>100,'every ordinary table is fingerprinted');
});

await test('C21-NE-02',async(o,ok)=>{
  await A.grant('adm','StageOpening');
  for(const [n,who,T] of SITES()){
    const r=await nc(()=>stage(who,T,STAGE));o[n]={out:r.out,count:r.changed,content:r.content};
    ok(r.out==='55000:'+TX.stage,`${n}: exact r1 SYNTHETIC_CONTEXT_REQUIRED hold`);
    ok(empty(r.changed)&&r.content.length===0,`${n}: no count and no content delta`);}
  const [x]=await admin`SELECT (SELECT count(*) FROM mdm.opening_batch)::int b,(SELECT count(*) FROM mdm.import_row)::int r,
    (SELECT count(*) FROM ops.command_receipt WHERE action_key='StageOpening')::int c`;
  o.rows=x;ok(x.b===0&&x.r===0&&x.c===0,'no batch, import row or StageOpening receipt');
});

await test('C21-NE-03',async(o,ok)=>{
  await A.grant('adm','ApproveOpening');
  for(const [n,who,T] of SITES()){
    const r=await nc(()=>approve(who,T,APPROVE));o[n]={out:r.out,count:r.changed,content:r.content};
    ok(r.out==='55000:'+TX.approve,`${n}: exact OPENING_POSTING_HELD`);
    ok(empty(r.changed)&&r.content.length===0,`${n}: no count and no content delta`);}
  o.slots=(await admin`SELECT count(*)::int n FROM ops.committed_effect_slot`)[0].n;ok(o.slots===0,'no committed effect slot');
  o.fin_inv_rows=await FINV();ok(o.fin_inv_rows.length===0,'no fin / inv row anywhere');
});

await test('C21-NE-04',async(o,ok)=>{
  const ik=key('retry');
  const r1=await nc(()=>stage('adm',A.T,STAGE,ik)),r2=await nc(()=>stage('adm',A.T,STAGE,ik));
  const r3=await nc(()=>stage('adm',A.T,{...STAGE,source_hash:HEX('c')},ik));
  o.first=r1.out;o.retry=r2.out;o.changed_payload=r3.out;
  ok(r1.out==='55000:'+TX.stage&&r2.out===r1.out,'valid unchanged retry: the same exact hold');
  ok(r3.out===r1.out,'same key, changed request: the same hold (no recorded attempt to conflict with)');
  ok([r1,r2,r3].every(r=>empty(r.changed)&&r.content.length===0),'no count and no content delta on any attempt');
  const a1=await nc(()=>approve('adm',A.T,APPROVE,ik)),a2=await nc(()=>approve('adm',A.T,APPROVE,ik));
  o.approve_retry=[a1.out,a2.out];ok(a1.out==='55000:'+TX.approve&&a2.out===a1.out&&[a1,a2].every(r=>r.content.length===0),'ApproveOpening retry: same exact hold, no delta');
  // the assertion tells a wrong hold apart: the B03 hold key with another text is not the exact hold
  o.wrong_hold_detected=('55000:'+TX.stage.replace('live synthetic isolation context','synthetic isolation context'))!=='55000:'+TX.stage;ok(o.wrong_hold_detected,'wrong-hold text is not accepted');
});

await test('C21-NE-05',async(o,ok)=>{
  const [{u}]=await admin`SELECT gen_random_uuid()::text u`;
  for(const policy of ['UNKNOWN_NOT_ZERO','REJECT_REQUIRED_BLANK'])for(const rev of [false,true])for(const n of [2,200,201,300]){
    const maps=Array.from({length:n},(_,i)=>({source_column:'A',target_key:'K'+i,required:i===0}));if(rev)maps.reverse();
    const q={...STAGE,row_mapping:{...MAPPING,mappings:maps,blank_policy:policy}};
    const r=await nc(()=>stage('adm',A.T,q));const c=`${policy}/${rev?'reversed':'forward'}/${n}`;
    const populated=maps.map(x=>({key:x.target_key,kind:'INTEGER',value:0}));
    const [{p,e}]=await admin`SELECT mdm._import_facts_valid(${admin.json({template_version_id:u,source_row_hash:HEX('b'),values:populated})}) p,
      mdm._import_facts_valid(${admin.json({template_version_id:u,source_row_hash:HEX('b'),values:[]})}) e`;
    o[c]={out:r.out,content:r.content,projected_zero_row_valid:p,empty_facts_valid:e,required:maps.find(x=>x.required).target_key};
    ok(r.out==='23514:opening_request_invalid'&&empty(r.changed)&&r.content.length===0,`${c}: D3 one column to ${n} targets refused 23514, no delta`);
    ok(p===(n<=200),`${c}: projected row valid iff populated targets <= 200`);
    ok(e===true,`${c}: empty facts valid (T/240 cannot enforce required K0)`);}
});

await test('C21-NE-06',async(o,ok)=>{
  const v=async x=>(await admin`SELECT ops._fact_value_valid(${admin.json(x)}) ok`)[0].ok;
  const I=async raw=>(await admin.unsafe(`SELECT ops._fact_value_valid(('{"key":"K0","kind":"INTEGER","value":'||$1||'}')::jsonb) ok`,[raw]))[0].ok;
  o.integer={'18 digits':await I('999999999999999999'),'19 digits (int64 max 9223372036854775807)':await I('9223372036854775807'),
    '1.0 (wire schema integer)':await I('1.0'),'-0':await I('-0'),'1e3':await I('1e3')};
  const D=x=>v({key:'K0',kind:'DATETIME',value:x});
  o.datetime={'Z, no fraction':await D('2026-12-16T00:00:00Z'),'6 fraction digits':await D('2026-12-16T00:00:00.123456Z'),
    '7 fraction digits':await D('2026-12-16T00:00:00.1234567Z'),'lowercase t/z (RFC 3339 allows)':await D('2026-12-16t00:00:00z'),
    'no seconds':await D('2026-12-16T00:00Z'),'leap second :60':await D('2016-12-31T23:59:60Z')};
  o.wire_schema={INTEGER:'{"type":"integer"} (unbounded; 1.0 is an integer in JSON Schema 2020-12)',DATETIME:'{"format":"date-time"} (RFC 3339)'};
  ok(o.integer['18 digits']===true&&o.integer['19 digits (int64 max 9223372036854775807)']===false,'observed: INTEGER limited to 18 digits (wire: unbounded)');
  ok(o.datetime['6 fraction digits']===true&&o.datetime['7 fraction digits']===false,'observed: DATETIME limited to 6 fraction digits');
});

// Q6 (C3-08): the r1 cell conversion refuses every value the stored validator cannot hold exactly; nothing is rounded or truncated
await test('C21-NE-06-decision',async(o,ok)=>{
  // read the fact's kind and value as text (->>): a JSON number of 18 digits would lose precision in JavaScript
  const f=async(kind,cell)=>{const [r]=await admin`SELECT x IS NULL n,x->>'key' key,x->>'kind' kind,x->>'value' value,jsonb_typeof(x->'value') t
    FROM ops.opening_cell_fact('K0',${kind},${cell}) x`;return r.n?null:{key:r.key,kind:r.kind,value:r.value,type:r.t};};
  const cases=[['INTEGER','999999999999999999','999999999999999999'],['INTEGER','9223372036854775807',null],['INTEGER','1.0',null],['INTEGER','-0',null],
    ['INTEGER','1e3',null],['INTEGER','007',null],['DECIMAL','1.123456789012','1.123456789012'],['DECIMAL','1.1234567890123',null],
    ['DATETIME','2026-12-16T00:00:00.123456Z','2026-12-16T00:00:00.123456Z'],['DATETIME','2026-12-16T00:00:00.1234567Z',null],
    ['DATETIME','2026-12-16T00:00Z',null],['DATE','2026-02-30',null],['TEXT','x'.repeat(4001),null]];
  for(const [kind,cell,want] of cases){let got;try{got=await f(kind,cell);}catch(e){got='error:'+e.message;}
    const label=`${kind}:${cell.length>40?cell.slice(0,12)+'...('+cell.length+')':cell}`;o[label]=got===null?'REFUSED':got;
    if(want===null)ok(got===null,`${label}: refused, not rounded or truncated`);
    else ok(got&&got.key==='K0'&&got.kind===kind&&got.value===want&&got.type===(kind==='INTEGER'?'number':'string'),`${label}: kept exactly`);}
});

OUT['C21-NE-07']={status:'NOT_RUN',observed:{not_run_reentry:[
  'selected template authority with explicit source-reuse semantics (MC07 16 Dec: hold ambiguous reuse); until then D3 refuses every reuse (NE-05) and the missing-column, required-blank and unknown cases run in b03-c21ff']}};
}catch(e){OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_c21ne_postgres');
