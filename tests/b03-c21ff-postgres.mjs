// C21 StageOpening FAIL-FIRST acceptance (builder CLAUDE-DUET-mb; CONTROL_3 C3-03). Real PostgreSQL, SYNTHETIC data only, a throwaway
// database. As delivered by PR #97 (history): not yet registered, and on canonical f602b670 C21-FF-01..03 failed by design, describing the
// prerequisites the Lead asked Control to decide (baton LEAD_5, 17 Dec 21:45 UTC, D1 and D2). Now registered in the B03 loop of
// tests/postgres.py with 105 / 106, which admit, synthetic-only:
//   C21-FF-01  C/301 OpenEvidenceIntent intent_kind OPENING_IMPORT (today 55000 OPENING_INTENT_KIND_NOT_ADMITTED, 058/065/084);
//   C21-FF-02  C/299 RegisterEvidenceArtifact OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT, the RD-082 opening pair only, bound to the
//              FF-01 intent, QUARANTINED, one artifact per intent, digest bound (today 55000 EVIDENCE_PAIR_NOT_ADMITTED, 080);
//   C21-FF-03  C/21 StageOpening r1 on the FF-02 artifact: state VALIDATED or QUARANTINED only, a batch row, replay returns the original,
//              the content delta stays inside the staging / receipt / audit set, no fin / inv row, no committed effect slot (no economic
//              effect) (today 55000 OPENING_EVIDENCE_PAIR_NOT_ADMITTED, 064).
// Guards that PASS today and must keep passing after the successor:
//   C21-FF-04  C/22 ApproveOpening (r1 since 119): a batch that does not exist is refused 23503 opening_batch_unknown, nothing written.
//   C21-FF-05  the other RD-082 pair (PARTY_CONSENT_EVIDENCE / PARTY) and an unknown OPENING_* intent kind stay refused 55000.
//   C21-FF-06  OD-A3 INDEPENDENT_REVIEWER_REQUIRED (runs since 119 admitted C22): the stager, holding the ApproveOpening grant, is refused
//              23514 opening_stager_cannot_approve on its own batch; another granted actor passes that step on the same batch.
// Lead 5 extension (C3-08 order step 3; written and shown failing on 105 before 106), each with nothing written on refusal:
//   C21-FF-07  D3 one source column to two targets (both orders) 23514; header_row other than 1 23514; a conversion_version_id 55000
//              OPENING_CONVERSION_NOT_ADMITTED -- all before authority (an ungranted actor gets the same answer).
//   C21-FF-08  Q6: INTEGER beyond 18 digits or not an integer text, DECIMAL beyond 12 fraction digits, DATETIME beyond 6 fraction digits:
//              the value is refused, its row QUARANTINED with coverage VALUE_REFUSED:<key>, the batch QUARANTINED; nothing rounded/truncated.
//   C21-FF-09  replay returns the original (only the authority decision is written); changed request / another actor 23505; another key
//              for the same (entity, source, as_of) 23505 opening_batch_exists.
//   C21-FF-10  cross-tenant: another tenant's actor 42501; this tenant's artifact staged in another tenant 23503 opening_artifact_unknown.
//   C21-FF-11  a tenant that is not ACTIVE: 55000 HELD: tenant not ACTIVE.
//   C21-FF-12  REPEATABLE READ refused C1E03 first.
//   C21-FF-13  no economic effect on row CONTENT (fingerprint of every table): only the allowed tables change; RECORDED no-effect receipt.
//   C21-FF-14  C22 ApproveOpening on a REAL staged batch without a registered valuation method: OPENING_METHOD_NOT_REGISTERED, nothing
//              written; PARTY_CONSENT_EVIDENCE / PARTY with a complete request inside the synthetic context stays refused; K-1: only the
//              successor keys and ApproveOpening (119) are SUPPORTED.
//   C21-FF-15  REJECT_REQUIRED_BLANK quarantines the row naming the required key; a blank optional cell stays unknown (absent, not zero).
//   C21-FF-16  after authority: unknown artifact 23503 (authority at the tenant root: a leaf-only actor gets 42501); source_hash
//              mismatch, as_of in the future, a mapped column missing from the header (both orders) 23514.
//   C21-FF-17  UNKNOWN_NOT_ZERO on the FF-03 batch: a blank required cell stays unknown (row VALIDATED, coverage UNKNOWN); a real 0 is kept.
//   C21-FF-18  the r1 synthetic-only hold text is in the installed body (b03-c21ne NE-02 proves it at every call site without a marker).
// Lead 5 H-5.5 extension (written and shown failing on 105 and on the unreviewed 106 draft before 106 was completed):
//   C21-FF-19  300 mappings admitted; at most 200 stored values per row counted as populated targets after conversion: 200 kept, a row of
//              201 / 300 populated QUARANTINED whole as VALUE_COUNT_EXCEEDED:<n> with no value stored (never truncated or split); a real 0
//              kept; a blank required K0 under both blank policies; both mapping orders.
//   C21-FF-20  UUID and header cases 23514 before authority (artifact / template / conversion id not a lowercase UUID, header_row 0, "1",
//              1.5, 301 mappings, a 146-character target key), the same for another tenant's actor; the header match is exact; a
//              145-character key is admitted and named in full by REQUIRED_BLANK / VALUE_REFUSED.
// Lead 5 review round (independent review of 105 / 106, SHOULD 1 and SHOULD 2; written and shown failing before the fix):
//   C21-FF-20  also: a source_timezone the server does not know (pg_timezone_names) 23514 before authority.
//   C21-FF-21  concurrency, waits observed in pg_locks (never inferred from time): two keys for the same (entity, source, as_of) at once:
//              one batch, the other 23505 opening_batch_exists; the same key twice at once: one batch, the second call is its replay.
//   C21-FF-22  a replay re-proves authority at the live clock (the 104 lesson, 106 step 4): a grant window that ends while the replay
//              waits on its key lock (seen in pg_locks) makes the replay 42501 with nothing written (it fails if step 4 is removed); and
//              after a DENY at the leaf the replay is 42501 already at step 3.
// Lead 5 second review round (exact-head review of 714cf01): FF-22 above replaces the DENY-only case, which step 3 refused first and so
// did not prove step 4; FF-20 adds the pseudo-zones localtime / posixrules / Factory; FF-21 / FF-22 count waiters in this database only;
// FF-22 compares the clock with the grant row's valid_to in the database (a JS Date keeps milliseconds only).
// The opening source document body used here (a JSON object {header,rows}) is a PROVISIONAL contract assumption of this builder, recorded
// as an open question (no C299 opening source format is selected); change it with the reviewed contract.
// Lead 5 integration (Control CORE10_Q_BATON_CONTROL_3 C3-08): PR #97's tests/c21-opening-acceptance-postgres.mjs, renamed to this B03
// suite (key c21ff, receipt key b03_c21ff_postgres) and run in the B03 loop of tests/postgres.py; the notes above describe the PR as delivered.
// Lead 5 contract adaptation (C3-08: Q4 / Q5 are the Lead's choice, recorded in the 105 / 106 migration headers), each a change of the
// PR's provisional assumptions only, no assertion weakened:
//   (a) the opening source document is the selected r1 format c21.opening-source.synthetic.r1 (Q4): {schema, label, header, rows} with a
//       TYPED header ({column, kind}); the PR's untyped header ['A','B'] and schema id '...provisional' were the builder's placeholder;
//   (b) the intent, the artifact and the batch live at an ENTITY leaf scope of a current legal entity (mdm.opening_batch.entity_id is NOT
//       NULL and the batch takes its entity from the evidence scope); the grants are exact-scope ALLOW grants at that leaf (R-05), so the
//       PR's tenant-root scope becomes the leaf;
//   (c) StageOpening r1 is authorised by the NEW successor K-1 key StageOpeningR1 (Q5; K-1 rows are immutable, the 064 StageOpening row
//       stays HELD, the 080 RegisterRuleDefinitionEvidence pattern); the C/299 opening pair key RegisterOpeningSourceEvidence is kept.
// Usage: node tests/b03-c21ff-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import {harness,uuid,one,refusal} from './lib-b03.mjs';

const H=await harness('c21ff',['adm','req','rev','lap','bown','cown']);
const {admin,S,key,as,nw,test,setup,finish,OUT}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const iso=ms=>new Date(ms).toISOString().replace('.000Z','Z');
const future=(ms=3_600_000)=>iso(Math.ceil((Date.now()+ms)/1000)*1000);
const past=(ms=1000)=>iso(Math.floor((Date.now()-ms)/1000)*1000);
const HELD_KEY=(m,k)=>typeof m==='string'&&m.startsWith('55000:HELD: '+k+':');
const empty=c=>Object.keys(c).length===0;
const ALLOWED=new Set(['mdm.opening_batch','mdm.import_row','ops.command_receipt','ops.occurrence','aud.audit_record','iam.scope_decision']);

const open=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const c299=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const stage=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.stage_opening(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one));
const approve=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.approve_opening(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one));

// SYNTHETIC opening source document, the selected r1 format (adaptation (a))
const DOC={schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening source document (NOT OPERATIONAL)',
  header:[{column:'A',kind:'INTEGER'},{column:'B',kind:'TEXT'}],rows:[['10','item-1'],['0','item-2'],['','item-3']]};
const BODY=JSON.stringify(DOC),HASH=sha(Buffer.from(BODY));
const intentReq=(X,o={})=>({scope_id:X.L,intent_kind:o.kind??'OPENING_IMPORT',intent_key:'c21-'+uuid().slice(0,8),target_key:'opening_batch',
  version_key:'c21-r1',target_digest:o.digest??HASH,expires_at:future()});
const artReq=(X,intent,o={})=>({scope_id:X.L,kind:o.kind??'OPENING_SOURCE_DOCUMENT',subject_kind:o.subject_kind??'OPENING_IMPORT_INTENT',subject_id:intent,
  quarantined_object_ref:`${X.T}/${uuid()}`,expected_content_hash:HASH,captured_at:past(),
  source_description:'SYNTHETIC C21 opening source document (NOT OPERATIONAL)',content_base64:Buffer.from(BODY).toString('base64')});
const MAPPING={template_version_id:uuid(),header_row:1,source_timezone:'Asia/Dhaka',
  mappings:[{source_column:'A',target_key:'qty',required:true},{source_column:'B',target_key:'item_ref',required:false}],blank_policy:'UNKNOWN_NOT_ZERO'};
const FINV=async()=>(await admin`SELECT n.nspname||'.'||c.relname t,
    (xpath('/row/c/text()',query_to_xml(format('SELECT count(*) AS c FROM %I.%I',n.nspname,c.relname),false,true,'')))[1]::text::bigint n
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname IN ('fin','inv')`).filter(r=>Number(r.n)>0).map(r=>r.t);

// adaptation (b): an ENTITY leaf of a current legal entity (the b03-s4w / B04 S1 pattern) and exact-scope ALLOW grants at it
const entityLeaf=async X=>{const E=uuid(),id=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${id},${X.T},'ENTITY',${E},now()-interval '1 day')`;
  return {L:id,E};};
const grantAt=async(X,who,action,scope=X.L)=>{const id=uuid();
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${id},${X.T},1,now(),now(),${X.m[who]},${action},${scope},NULL,NULL,now()-interval '1 minute',NULL,NULL,'ALLOW')`;return id;};

let A,B,C,INTENT,ARTIFACT;
try{
({A,B,C}=await setup({A:['adm','req','rev','lap'],B:['bown'],C:['cown']}));
const mode=await H.normalMode();OUT.setup_mode={status:mode.optional==='ADMIT'?'PASS':'FAIL',observed:mode};
Object.assign(A,await entityLeaf(A));
for(const k of ['req','adm'])await grantAt(A,k,'OpenEvidenceIntent');

await test('C21-FF-01',async(o,ok)=>{
  let v;const r=await nw(async()=>{v=await open('req',A,intentReq(A),key('intent'));});
  o.out=r.out;o.changed=r.changed;o.value=v;
  ok(!HELD_KEY(r.out,'OPENING_INTENT_KIND_NOT_ADMITTED'),'OPENING_IMPORT is no longer refused OPENING_INTENT_KIND_NOT_ADMITTED');
  ok(r.out==='OK'&&v?.intent_id,'an OPENING_IMPORT intent is opened');
  if(v?.intent_id){INTENT=v.intent_id;
    const [row]=await admin`SELECT intent_kind,target_digest FROM ops.evidence_intent WHERE id=${v.intent_id}`;o.row=row;
    ok(row?.intent_kind==='OPENING_IMPORT'&&row?.target_digest===HASH,'stored with its kind and digest');}
});

await test('C21-FF-02',async(o,ok)=>{
  for(const k of ['req'])await grantAt(A,k,'RegisterOpeningSourceEvidence').catch(e=>{o.grant=String(e.message);});
  const req=artReq(A,INTENT??uuid()),ik=key('art');
  let v;const r=await nw(async()=>{v=await c299('req',A,req,ik);});o.out=r.out;o.value=v;
  ok(!HELD_KEY(r.out,'EVIDENCE_PAIR_NOT_ADMITTED'),'OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT is no longer refused EVIDENCE_PAIR_NOT_ADMITTED');
  ok(r.out==='OK'&&v?.artifact_id&&v.replayed===false,'the opening source artifact is registered');
  if(v?.artifact_id){ARTIFACT=v.artifact_id;
    const [row]=await admin`SELECT a.state,a.content_hash,p.kind,p.subject_kind,p.subject_ref FROM ops.evidence_artifact a JOIN ops.artifact_provenance p ON p.artifact_id=a.id WHERE a.id=${v.artifact_id}`;
    o.row=row;ok(row?.state==='QUARANTINED'&&row.content_hash===HASH&&row.kind==='OPENING_SOURCE_DOCUMENT'&&row.subject_kind==='OPENING_IMPORT_INTENT'&&row.subject_ref===INTENT,'QUARANTINED, digest and intent bound');
    const again=await nw(()=>c299('req',A,artReq(A,INTENT),key('art2')));o.second=again.out;
    ok(again.out==='23505:evidence_intent_already_consumed'&&empty(again.changed),'one artifact per intent');}
});

await test('C21-FF-03',async(o,ok)=>{
  await grantAt(A,'adm','StageOpeningR1').catch(e=>{o.grant=String(e.message);});   // adaptation (c)
  const q={as_of:past(3_600_000),artifact_id:ARTIFACT??uuid(),source_hash:HASH,row_mapping:MAPPING},ik=key('stage');
  let v;const r=await nw(async()=>{v=await stage('adm',A,q,ik);});o.out=r.out;o.changed=r.changed;o.value=v;
  ok(!HELD_KEY(r.out,'OPENING_EVIDENCE_PAIR_NOT_ADMITTED'),'StageOpening is no longer held for the evidence pair');
  ok(r.out==='OK'&&v?.batch_id&&['VALIDATED','QUARANTINED'].includes(v?.state)&&v?.replayed===false,'VALIDATED or QUARANTINED batch');
  ok(Object.keys(r.changed).every(t=>ALLOWED.has(t)),'writes only staging, receipt, occurrence, audit and the authority decision');
  o.fin_inv=await FINV();ok(o.fin_inv.length===0,'no fin / inv row (no economic effect)');
  o.slots=(await admin`SELECT count(*)::int n FROM ops.committed_effect_slot`)[0].n;ok(o.slots===0,'no committed effect slot');
  if(v?.batch_id){let w;await nw(async()=>{w=await stage('adm',A,q,ik);});o.replay=w;ok(w?.replayed===true&&w.batch_id===v.batch_id,'same key replays the original');
    const x=await nw(()=>stage('bown',A,q,key('x')));o.other_tenant=x.out;ok(x.out!=='OK'&&empty(x.changed),'another tenant\'s actor cannot stage on this tenant');}
});

await test('C21-FF-04',async(o,ok)=>{
  await A.grant('rev','ApproveOpening');
  const r=await nw(()=>approve('rev',A,{batch_id:uuid(),review_receipt_id:uuid()},key('ap')));o.out=r.out;
  // E3 (card #171): C22 ApproveOpening r1 is live inside the synthetic context; with the grant, a batch that does not exist is 23503
  ok(r.out==='23503:opening_batch_unknown'&&empty(r.changed),'C22 ApproveOpening r1: an unknown batch is refused 23503, nothing written');
});

await test('C21-FF-05',async(o,ok)=>{
  const p=await nw(()=>c299('req',A,artReq(A,uuid(),{kind:'PARTY_CONSENT_EVIDENCE',subject_kind:'PARTY'}),key('party')));o.party=p.out;
  ok(p.out.startsWith('55000:')&&empty(p.changed),'PARTY_CONSENT_EVIDENCE / PARTY stays refused 55000');
  const u=await nw(()=>open('req',A,intentReq(A,{kind:'OPENING_BALANCE'}),key('ob')));o.other_opening_kind=u.out;
  ok(u.out.startsWith('55000:')&&empty(u.changed),'another OPENING_* intent kind stays refused 55000');
});

// ---------------------------------------------------------------- Lead 5 acceptance extension (C3-08 order step 3), fail-first before 106
const TXR={stage_syn:'HELD: SYNTHETIC_CONTEXT_REQUIRED: StageOpening r1 (c21.stage-opening.synthetic.r1) stages only a synthetic opening source document (C/299 OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT, 105) inside a live synthetic isolation context (B-2); real opening data stays HELD (Control CORE10_Q_BATON_CONTROL_3 C3-08 D1/D2; RD-082 opening pair synthetic-only)',
  conversion:'HELD: OPENING_CONVERSION_NOT_ADMITTED: StageOpening r1 converts a source cell only by its header kind; a mapping conversion_version_id (a C/31 unit conversion) is not admitted in r1; re-entry a reviewed conversion consumer for opening rows'};
// row-content fingerprint of every ordinary table (as b03-c21ne NE-01; iam.subject_binding excluded as the census excludes it)
const fingerprint=async()=>{const rows=await admin`SELECT n.nspname||'.'||c.relname AS t,
    (xpath('/row/f/text()',query_to_xml(format('SELECT coalesce(md5(string_agg(md5(x::text),%L ORDER BY md5(x::text))),%L) AS f FROM %I.%I x',
      ',','empty',n.nspname,c.relname),false,true,'')))[1]::text AS f
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')`;
  return Object.fromEntries(rows.filter(r=>r.t!=='iam.subject_binding').map(r=>[r.t,r.f]));};
const fdelta=(a,b)=>{const d=[];for(const k of new Set([...Object.keys(a),...Object.keys(b)]))if(a[k]!==b[k])d.push(k);return d.sort();};
// a fresh OPENING_IMPORT intent and its registered opening source document (one artifact per intent)
const mkArtifact=async(doc)=>{const body=JSON.stringify(doc),hash=sha(Buffer.from(body));
  const i=await open('req',A,{...intentReq(A),target_digest:hash},key('mk-i'));
  const a=await c299('req',A,{...artReq(A,i.intent_id),expected_content_hash:hash,content_base64:Buffer.from(body).toString('base64')},key('mk-a'));
  return {artifact:a.artifact_id,hash};};
const rowsOf=async batch=>(await admin`SELECT row_key,state,coverage,typed_facts->'values' v FROM mdm.import_row WHERE batch_id=${batch} ORDER BY row_key`)
  .map(r=>({row_key:r.row_key,state:r.state,coverage:r.coverage,values:r.v}));
const factText=async(batch,row)=>(await admin`SELECT x->>'key' k,x->>'kind' kind,x->>'value' v,jsonb_typeof(x->'value') t
  FROM mdm.import_row r, jsonb_array_elements(r.typed_facts->'values') x WHERE r.batch_id=${batch} AND r.row_key=${row} ORDER BY 1`).map(r=>`${r.k}:${r.kind}:${r.t}:${r.v}`);
const q0=()=>({as_of:past(3_600_000),artifact_id:ARTIFACT??uuid(),source_hash:HASH,row_mapping:MAPPING});
await grantAt(A,'req','StageOpeningR1').catch(()=>{});

// D3 and the r1 request holds: refused before authority and before any read, nothing written
await test('C21-FF-07',async(o,ok)=>{
  const two={...MAPPING,mappings:[{source_column:'A',target_key:'qty',required:true},{source_column:'A',target_key:'qty_copy',required:false}]};
  for(const [n,q,want] of [
    ['d3_one_column_two_targets',{...q0(),row_mapping:two},'23514:opening_request_invalid'],
    ['d3_reversed',{...q0(),row_mapping:{...two,mappings:[...two.mappings].reverse()}},'23514:opening_request_invalid'],
    ['header_row_2',{...q0(),row_mapping:{...MAPPING,header_row:2}},'23514:opening_header_row_unsupported'],
    ['conversion',{...q0(),row_mapping:{...MAPPING,mappings:[{source_column:'A',target_key:'qty',required:true,conversion_version_id:uuid()}]}},'55000:'+TXR.conversion]]){
    const r=await nw(()=>stage('adm',A,q,key('ff07')));const u=await refusal(()=>stage('rev',A,q,key('ff07u')));
    o[n]={out:r.out,ungranted:u};ok(r.out===want&&u===want&&empty(r.changed),`${n}: ${want.slice(0,40)} before authority, nothing written`);}
});

// Q6: an out-of-range or non-exact value is refused (row QUARANTINED, the key named), never rounded or truncated
await test('C21-FF-08',async(o,ok)=>{
  const doc={schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC Q6 probe',
    header:[{column:'A',kind:'INTEGER'},{column:'B',kind:'DECIMAL'},{column:'C',kind:'DATETIME'}],
    rows:[['1','1.5','2026-12-16T00:00:00Z'],['9223372036854775807','0.1','2026-12-16T00:00:00Z'],['2','1.1234567890123','2026-12-16T00:00:00Z'],
      ['3','2.0','2026-12-16T00:00:00.1234567Z'],['1.0','2.0','2026-12-16T00:00:00Z']]};
  const {artifact,hash}=await mkArtifact(doc);
  const map={...MAPPING,mappings:[{source_column:'A',target_key:'qty',required:true},{source_column:'B',target_key:'price',required:false},
    {source_column:'C',target_key:'counted_at',required:false}]};
  let v;const r=await nw(async()=>{v=await stage('adm',A,{as_of:past(3_600_000),artifact_id:artifact,source_hash:hash,row_mapping:map},key('ff08'));});
  o.out=r.out;o.value=v;ok(r.out==='OK'&&v?.state==='QUARANTINED','the batch is QUARANTINED (not refused whole, not repaired)');
  if(v?.batch_id){o.rows=await rowsOf(v.batch_id);
    ok(JSON.stringify(o.rows.map(x=>[x.row_key,x.state,x.coverage]))===JSON.stringify([['row:1','VALIDATED','COMPLETE'],['row:2','QUARANTINED','VALUE_REFUSED:qty'],
      ['row:3','QUARANTINED','VALUE_REFUSED:price'],['row:4','QUARANTINED','VALUE_REFUSED:counted_at'],['row:5','QUARANTINED','VALUE_REFUSED:qty']]),'each refused value names its key');
    o.row1=await factText(v.batch_id,'row:1');
    ok(JSON.stringify(o.row1)===JSON.stringify(['counted_at:DATETIME:string:2026-12-16T00:00:00Z','price:DECIMAL:string:1.5','qty:INTEGER:number:1']),'a valid row keeps every value exactly');
    o.stored=(await admin`SELECT string_agg(r.typed_facts::text,'|') s FROM mdm.import_row r WHERE r.batch_id=${v.batch_id}`)[0].s;
    ok(!['9223372036854775807','922337203685477','1.123456789012"','.123456Z','2026-12-16T00:00:00.123456'].some(x=>o.stored.includes(x)),'no refused value is stored, rounded or truncated');}
});

// replay, payload / actor conflict and one batch per (entity, source, as_of)
await test('C21-FF-09',async(o,ok)=>{
  const doc={...DOC,label:'SYNTHETIC replay probe'};const {artifact,hash}=await mkArtifact(doc);
  const q={as_of:past(7_200_000),artifact_id:artifact,source_hash:hash,row_mapping:MAPPING},ik=key('ff09');
  const v=await stage('adm',A,q,ik).catch(e=>({err:e.code+':'+e.message}));o.first=v;ok(v?.batch_id&&v.replayed===false,'first call stages');
  let w;const r=await nw(async()=>{w=await stage('adm',A,q,ik);});o.replay={out:r.out,changed:r.changed,value:w};
  ok(w?.replayed===true&&w.batch_id===v?.batch_id&&w.state===v?.state,'same key, same request: the original batch, replayed');
  ok(JSON.stringify(r.changed)===JSON.stringify({'iam.scope_decision':1}),'a replay writes only its authority decision');
  const c=await nw(()=>stage('adm',A,{...q,as_of:past(10_800_000)},ik));o.changed_payload=c.out;
  ok(c.out==='23505:idempotency_key_reused_with_different_payload'&&empty(c.changed),'same key, changed request 23505');
  const x=await nw(()=>stage('req',A,q,ik));o.other_actor=x.out;
  ok(x.out==='23505:idempotency_key_reused_by_another_actor'&&empty(x.changed),'same key, another actor 23505');
  const d=await nw(()=>stage('adm',A,q,key('ff09b')));o.duplicate=d.out;
  ok(d.out==='23505:opening_batch_exists'&&empty(d.changed),'another key, same entity / source / as_of: 23505, one batch');
});

// cross-tenant: another tenant's actor meets authority; this tenant's artifact is unknown in another tenant
await test('C21-FF-10',async(o,ok)=>{
  const q=q0();
  const x=await nw(()=>stage('bown',A,q,key('ff10a')));o.foreign_actor=x.out;ok(x.out==='42501:authority held'&&empty(x.changed),'another tenant\'s actor: 42501, nothing written');
  await B.grant('bown','StageOpeningR1');
  const y=await nw(()=>stage('bown',B,q,key('ff10b')));o.foreign_artifact=y.out;ok(y.out==='23503:opening_artifact_unknown'&&empty(y.changed),'an artifact of another tenant is unknown (23503), nothing written');
});

// a tenant that is not ACTIVE: the exact hold, before authority, nothing written
await test('C21-FF-11',async(o,ok)=>{
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${C.T}`;});
  const r=await nw(()=>stage('cown',C,q0(),key('ff11')));o.out=r.out;ok(r.out==='55000:HELD: tenant not ACTIVE'&&empty(r.changed),'suspended tenant: 55000 HELD: tenant not ACTIVE, nothing written');
});

// REPEATABLE READ is refused first (C1E03), before the subject is read
await test('C21-FF-12',async(o,ok)=>{
  const rr=await nw(()=>H.w.begin('isolation level repeatable read',tx=>tx.unsafe('SELECT * FROM api.stage_opening($1,$2::uuid,$3::jsonb,$4)',[S('adm'),A.T,q0(),key('rr')])));
  o.out=rr.out;ok(rr.out.startsWith('C1E03:')&&empty(rr.changed),'REPEATABLE READ refused C1E03 first, nothing written');
});

// no economic effect, on row CONTENT: only the staging, receipt, occurrence, audit and decision tables change
await test('C21-FF-13',async(o,ok)=>{
  const {artifact,hash}=await mkArtifact({...DOC,label:'SYNTHETIC content probe'});
  const f0=await fingerprint();let v;
  const r=await nw(async()=>{v=await stage('adm',A,{as_of:past(3_600_000),artifact_id:artifact,source_hash:hash,row_mapping:MAPPING},key('ff13'));});
  const f1=await fingerprint();o.out=r.out;o.content=fdelta(f0,f1);
  ok(r.out==='OK'&&v?.batch_id,'staged');ok(o.content.length>0&&o.content.every(t=>ALLOWED.has(t)),'content delta only inside staging / receipt / occurrence / audit / decision');
  o.receipt=(await admin`SELECT action_key,state,contract_version,effect_refs,committed_at FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='StageOpening' AND result_projection->>'batch_id'=${v?.batch_id??''}`)[0];
  ok(o.receipt?.state==='RECORDED'&&o.receipt.contract_version==='c21.stage-opening.synthetic.r1'&&JSON.stringify(o.receipt.effect_refs)==='[]'&&o.receipt.committed_at===null,'a RECORDED no-effect receipt (effect_refs [], not committed)');
  o.fin_inv=await FINV();o.slots=(await admin`SELECT count(*)::int n FROM ops.committed_effect_slot`)[0].n;ok(o.fin_inv.length===0&&o.slots===0,'no fin / inv row, no committed effect slot');
});

// C22 r1 (E3, card #171) posts nothing for a staged batch without its B04 posting basis; the PARTY_CONSENT pair stays refused inside the
// synthetic context with a complete request
await test('C21-FF-14',async(o,ok)=>{
  const [b]=await admin`SELECT id FROM mdm.opening_batch WHERE tenant_id=${A.T} AND state='VALIDATED' LIMIT 1`;o.batch=!!b;ok(!!b,'a staged VALIDATED batch exists');
  const r=await nw(()=>approve('rev',A,{batch_id:b?.id??uuid(),review_receipt_id:uuid()},key('ff14')));o.approve=r.out;
  ok(HELD_KEY(r.out,'OPENING_METHOD_NOT_REGISTERED')&&empty(r.changed),'C22 ApproveOpening r1 on a real batch with no valuation method registered: HELD, nothing written');
  const body=JSON.stringify({consent:true}),h=sha(Buffer.from(body));
  const p=await nw(()=>c299('req',A,{...artReq(A,uuid(),{kind:'PARTY_CONSENT_EVIDENCE',subject_kind:'PARTY'}),expected_content_hash:h,content_base64:Buffer.from(body).toString('base64')},key('ff14p')));
  o.party=p.out;ok(HELD_KEY(p.out,'EVIDENCE_PAIR_NOT_ADMITTED')&&p.out.includes('RD-082')&&empty(p.changed),'PARTY_CONSENT_EVIDENCE / PARTY: the RD-082 hold, nothing written');
  o.k1=(await admin`SELECT action_key||':'||state r FROM iam.grantable_action WHERE action_key IN ('StageOpening','StageOpeningR1','ApproveOpening','RegisterEvidenceArtifact','RegisterOpeningSourceEvidence') ORDER BY 1`).map(x=>x.r);
  ok(JSON.stringify(o.k1)===JSON.stringify(['ApproveOpening:SUPPORTED','RegisterEvidenceArtifact:HELD','RegisterOpeningSourceEvidence:SUPPORTED','StageOpening:HELD','StageOpeningR1:SUPPORTED']),'K-1: the two successor keys and ApproveOpening (E3, K-130) are SUPPORTED');
});

// REJECT_REQUIRED_BLANK quarantines the row and names the required key; a blank optional cell stays unknown
await test('C21-FF-15',async(o,ok)=>{
  const {artifact,hash}=await mkArtifact({...DOC,label:'SYNTHETIC required-blank probe',rows:[['10','item-1'],['','item-2'],['5','']]});
  let v;const r=await nw(async()=>{v=await stage('adm',A,{as_of:past(3_600_000),artifact_id:artifact,source_hash:hash,row_mapping:{...MAPPING,blank_policy:'REJECT_REQUIRED_BLANK'}},key('ff15'));});
  o.out=r.out;o.value=v;ok(r.out==='OK'&&v?.state==='QUARANTINED','the batch is QUARANTINED');
  if(v?.batch_id){o.rows=(await rowsOf(v.batch_id)).map(x=>[x.row_key,x.state,x.coverage]);
    ok(JSON.stringify(o.rows)===JSON.stringify([['row:1','VALIDATED','COMPLETE'],['row:2','QUARANTINED','REQUIRED_BLANK:qty'],['row:3','VALIDATED','UNKNOWN']]),'the required blank names qty; a blank optional cell is unknown');
    o.row3=await factText(v.batch_id,'row:3');ok(JSON.stringify(o.row3)===JSON.stringify(['qty:INTEGER:number:5']),'the unknown cell is absent, never zero');}
});

// refusals after authority on the evidence and the mapping: nothing written
await test('C21-FF-16',async(o,ok)=>{
  for(const [n,q,want] of [
    ['source_hash_mismatch',{...q0(),source_hash:'0'.repeat(64)},'23514:opening_source_hash_mismatch'],
    ['as_of_future',{...q0(),as_of:future()},'23514:opening_as_of_future'],
    ['missing_column',{...q0(),row_mapping:{...MAPPING,mappings:[{source_column:'Z',target_key:'qty',required:true}]}},'23514:opening_mapping_column_unknown'],
    ['missing_column_reversed',{...q0(),row_mapping:{...MAPPING,mappings:[{source_column:'B',target_key:'item_ref',required:false},{source_column:'Z',target_key:'qty',required:true}]}},'23514:opening_mapping_column_unknown']]){
    const r=await nw(()=>stage('adm',A,q,key('ff16')));o[n]=r.out;ok(r.out===want&&empty(r.changed),`${n}: ${want}, nothing written`);}
  // an unknown artifact fixes no scope, so authority is met at the tenant root first (no existence oracle): the leaf-only actor learns
  // nothing (42501); an actor granted at the root learns 23503 (Lead 5 fix of this fail-first case, measured against 106: the case first
  // assumed the leaf grant reached the tenant root)
  const qu={...q0(),artifact_id:uuid()};
  const u0=await nw(()=>stage('adm',A,qu,key('ff16u0')));o.unknown_artifact_leaf_only=u0.out;
  ok(u0.out==='42501:authority held'&&empty(u0.changed),'unknown artifact, leaf-only actor: 42501 (no existence oracle), nothing written');
  await A.grant('rev','StageOpeningR1');
  const u1=await nw(()=>stage('rev',A,qu,key('ff16u1')));o.unknown_artifact=u1.out;
  ok(u1.out==='23503:opening_artifact_unknown'&&empty(u1.changed),'unknown artifact, actor granted at the tenant root: 23503, nothing written');
});

// UNKNOWN_NOT_ZERO (FF-03's batch): a blank required cell is kept unknown, never zero, and the row is VALIDATED with coverage UNKNOWN
await test('C21-FF-17',async(o,ok)=>{
  const [b]=await admin`SELECT id,state,entity_id,artifact_id,source_hash FROM mdm.opening_batch WHERE tenant_id=${A.T} AND artifact_id=${ARTIFACT??uuid()} LIMIT 1`;
  o.batch=b?{state:b.state,entity_is_leaf_entity:b.entity_id===A.E,source_hash:b.source_hash===HASH}:null;
  ok(b&&b.state==='VALIDATED'&&b.entity_id===A.E&&b.source_hash===HASH,'FF-03 batch: VALIDATED, the leaf\'s legal entity, the source digest');
  if(b){o.rows=(await rowsOf(b.id)).map(x=>[x.row_key,x.state,x.coverage]);
    ok(JSON.stringify(o.rows)===JSON.stringify([['row:1','VALIDATED','COMPLETE'],['row:2','VALIDATED','COMPLETE'],['row:3','VALIDATED','UNKNOWN']]),'rows: two complete, one unknown');
    o.row2=await factText(b.id,'row:2');o.row3=await factText(b.id,'row:3');
    ok(JSON.stringify(o.row2)===JSON.stringify(['item_ref:TEXT:string:item-2','qty:INTEGER:number:0'])&&JSON.stringify(o.row3)===JSON.stringify(['item_ref:TEXT:string:item-3']),'a real 0 is kept; a blank is absent (unknown, not zero)');}
});

// StageOpening r1 is synthetic-only: a database without a live synthetic isolation marker is proved in b03-c21ne (NE-02); here the hold text
// is pinned against the function body so the two suites agree
await test('C21-FF-18',async(o,ok)=>{
  const [p]=await admin`SELECT position(${TXR.stage_syn} in prosrc)>0 AS has FROM pg_proc WHERE oid='api.stage_opening(text,uuid,jsonb,text)'::regprocedure`;
  o.hold_in_body=p?.has;ok(p?.has===true,'the r1 SYNTHETIC_CONTEXT_REQUIRED hold is in the installed body');
});

// H-5.5: up to 300 mappings; at most 200 stored values per row, counted as POPULATED targets after conversion (not mapped source columns);
// a row over 200 is QUARANTINED whole (VALUE_COUNT_EXCEEDED:<n>, no value stored: never truncated or split); a real 0 kept; a missing
// (blank) required K0 under both blank policies; both mapping orders give the same rows
await test('C21-FF-19',async(o,ok)=>{
  const N=300,cols=Array.from({length:N},(_,i)=>'C'+i);
  const cells=(k,k0='0')=>cols.map((_,i)=>i===0?k0:(i<k?String(i):''));      // K0 = k0, then C1..C(k-1) populated, the rest blank
  const doc={schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC 200/201 probe',header:cols.map(c=>({column:c,kind:'INTEGER'})),
    rows:[cells(200),cells(201),cells(300),cells(201,''),cells(202,'')]};
  const {artifact,hash}=await mkArtifact(doc);
  const maps=cols.map((c,i)=>({source_column:c,target_key:'K'+i,required:i===0}));
  const keysOf=async(batch,row)=>(await admin`SELECT x->>'key' k FROM mdm.import_row r, jsonb_array_elements(r.typed_facts->'values') x
    WHERE r.batch_id=${batch} AND r.row_key=${row}`).map(r=>r.k).sort();
  const range=(a,b)=>Array.from({length:b-a},(_,i)=>'K'+(a+i)).sort();
  let i=0;
  for(const policy of ['UNKNOWN_NOT_ZERO','REJECT_REQUIRED_BLANK'])for(const rev of [false,true]){
    const c=`${policy}/${rev?'reversed':'forward'}`,m=rev?[...maps].reverse():maps;i++;
    let v;const r=await nw(async()=>{v=await stage('adm',A,{as_of:past(3_600_000*(10+i)),artifact_id:artifact,source_hash:hash,
      row_mapping:{...MAPPING,mappings:m,blank_policy:policy}},key('ff19'));});
    o[c]={out:r.out,state:v?.state};ok(r.out==='OK'&&v?.state==='QUARANTINED',`${c}: 300 mappings admitted, the batch QUARANTINED`);
    if(!v?.batch_id)continue;
    const rows=(await admin`SELECT row_key,state,coverage,jsonb_array_length(typed_facts->'values') n FROM mdm.import_row WHERE batch_id=${v.batch_id} ORDER BY row_key`)
      .map(x=>[x.row_key,x.state,x.coverage,x.n]);o[c].rows=rows;
    const blankK0=policy==='REJECT_REQUIRED_BLANK'?[['row:4','QUARANTINED','REQUIRED_BLANK:K0',0],['row:5','QUARANTINED','REQUIRED_BLANK:K0',0]]
      :[['row:4','VALIDATED','UNKNOWN',200],['row:5','QUARANTINED','VALUE_COUNT_EXCEEDED:201',0]];
    ok(JSON.stringify(rows)===JSON.stringify([['row:1','VALIDATED','UNKNOWN',200],['row:2','QUARANTINED','VALUE_COUNT_EXCEEDED:201',0],
      ['row:3','QUARANTINED','VALUE_COUNT_EXCEEDED:300',0],...blankK0]),`${c}: 200 populated kept, 201 / 300 quarantined whole, blank K0 per policy`);
    const k1=await keysOf(v.batch_id,'row:1');ok(JSON.stringify(k1)===JSON.stringify(range(0,200)),`${c}: row 1 stores exactly K0..K199 (counted after conversion)`);
    const [z]=await admin`SELECT x->>'value' v,jsonb_typeof(x->'value') t FROM mdm.import_row r, jsonb_array_elements(r.typed_facts->'values') x
      WHERE r.batch_id=${v.batch_id} AND r.row_key='row:1' AND x->>'key'='K0'`;o[c].k0=z;ok(z?.v==='0'&&z.t==='number',`${c}: a real 0 is kept as 0`);
    if(policy==='UNKNOWN_NOT_ZERO'){const k4=await keysOf(v.batch_id,'row:4');ok(JSON.stringify(k4)===JSON.stringify(range(1,201)),`${c}: blank K0 absent (unknown, never zero)`);}
  }
});

// H-5.5 UUID and header cases: refused 23514 before authority (another tenant's actor gets the same answer), nothing written; the header
// match is exact; the target-key bound is the longest key a quarantine coverage can name in full (160 - len('REQUIRED_BLANK:') = 145)
await test('C21-FF-20',async(o,ok)=>{
  const mp=x=>({...q0(),row_mapping:{...MAPPING,...x}}),k146='k'.repeat(146);
  for(const [n,q] of [
    ['artifact_uuid_uppercase',{...q0(),artifact_id:(ARTIFACT??uuid()).toUpperCase()}],['artifact_not_uuid',{...q0(),artifact_id:'artifact-1'}],
    ['template_uuid_uppercase',mp({template_version_id:uuid().toUpperCase()})],['template_not_uuid',mp({template_version_id:'tpl-1'})],
    ['conversion_not_uuid',mp({mappings:[{source_column:'A',target_key:'qty',required:true,conversion_version_id:'conv-1'}]})],
    ['header_row_zero',mp({header_row:0})],['header_row_text',mp({header_row:'1'})],['header_row_fraction',mp({header_row:1.5})],
    ['mappings_301',mp({mappings:Array.from({length:301},(_,i)=>({source_column:'c'+i,target_key:'k'+i,required:false}))})],
    ['target_key_146',mp({mappings:[{source_column:'A',target_key:k146,required:true}]})],
    ['source_timezone_unknown',mp({source_timezone:'Mars/Olympus_Mons'})],['source_timezone_word',mp({source_timezone:'banana'})],
    ['source_timezone_localtime',mp({source_timezone:'localtime'})],['source_timezone_posixrules',mp({source_timezone:'posixrules'})],
    ['source_timezone_factory',mp({source_timezone:'Factory'})]]){
    const r=await nw(()=>stage('adm',A,q,key('ff20')));const f=await nw(()=>stage('bown',A,q,key('ff20b')));
    o[n]={out:r.out,foreign:f.out};ok(r.out==='23514:opening_request_invalid'&&f.out===r.out&&empty(r.changed)&&empty(f.changed),`${n}: 23514 before authority, nothing written`);}
  const cs=await nw(()=>stage('adm',A,mp({mappings:[{source_column:'a',target_key:'qty',required:true}]}),key('ff20c')));o.column_case=cs.out;
  ok(cs.out==='23514:opening_mapping_column_unknown'&&empty(cs.changed),'header match is exact (a is not A), nothing written');
  const k145='k'.repeat(145);
  const {artifact,hash}=await mkArtifact({...DOC,label:'SYNTHETIC key-bound probe',rows:[['','item-1'],['x','item-2']]});
  let v;const r=await nw(async()=>{v=await stage('adm',A,{as_of:past(3_600_000),artifact_id:artifact,source_hash:hash,row_mapping:{...MAPPING,
    blank_policy:'REJECT_REQUIRED_BLANK',mappings:[{source_column:'A',target_key:k145,required:true},{source_column:'B',target_key:'item_ref',required:false}]}},key('ff20k'));});
  o.key_145=r.out;ok(r.out==='OK'&&v?.state==='QUARANTINED','a 145-character target key is admitted');
  if(v?.batch_id){const rows=(await rowsOf(v.batch_id)).map(x=>[x.row_key,x.state,x.coverage]);o.key_145_rows=rows.map(x=>[x[0],x[1],x[2].length]);
    ok(JSON.stringify(rows)===JSON.stringify([['row:1','QUARANTINED','REQUIRED_BLANK:'+k145],['row:2','QUARANTINED','VALUE_REFUSED:'+k145]]),'each coverage names the 145-character key in full (160 and 159 characters)');}
});

// concurrency: the waits are observed in pg_locks while this transaction holds the batch lock (never inferred from time)
await test('C21-FF-21',async(o,ok)=>{
  const [{e:ent}]=await admin`SELECT entity_id e FROM iam.scope_registry WHERE id=${A.L}`;
  const race=async(label,calls,waiters)=>{
    const {artifact,hash}=await mkArtifact({...DOC,label:'SYNTHETIC concurrency probe '+label});
    const q={as_of:past(3_600_000),artifact_id:artifact,source_hash:hash,row_mapping:MAPPING};
    const [{k}]=await admin`SELECT 'mdm.opening_batch:'||${A.T}::text||':'||${ent}::text||':'||${hash}::text||':'||api._instant(${q.as_of}::timestamptz) AS k`;
    let pending;
    await admin.begin(async tx=>{
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${k}::text,0))`;
      pending=Promise.all(calls.map(ik=>stage('adm',A,q,ik).then(v=>({batch:v.batch_id,replayed:v.replayed}),e=>({err:e.code+':'+e.message}))));
      for(let i=0;i<300;i++){
        const [{n}]=await tx`SELECT count(*)::int n FROM pg_locks WHERE NOT granted AND locktype='advisory'
          AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`;
        if(n>=waiters){o[label+'_waiters']=n;return;}
        await new Promise(r=>setTimeout(r,20));}
      throw new Error(label+': the waits were not observed');});
    const res=await pending;const [{n}]=await admin`SELECT count(*)::int n FROM mdm.opening_batch WHERE tenant_id=${A.T} AND source_hash=${hash}`;
    return {res,batches:n};};
  const two=await race('two_keys',[key('ff21a'),key('ff21b')],2);o.two_keys=two;
  const okd=two.res.filter(x=>x.batch),errs=two.res.filter(x=>x.err).map(x=>x.err);
  ok(two.batches===1&&okd.length===1&&JSON.stringify(errs)===JSON.stringify(['23505:opening_batch_exists']),'two keys at once: one batch, the other 23505');
  const ik=key('ff21c'),same=await race('same_key',[ik,ik],2);o.same_key=same;
  ok(same.batches===1&&same.res.every(x=>x.batch&&x.batch===same.res[0].batch)&&same.res.filter(x=>x.replayed===true).length===1,
    'the same key twice at once: one batch, the second call is its replay');
});

// a replay re-proves authority at the live clock (step 4, the 104 lesson). A grant change cannot commit while a stage call holds its
// authority barrier, so the lapse step 4 can meet is a time window that ends while the replay waits on its key lock: 'lap' holds its only
// StageOpeningR1 grant until valid_to; it stages, its replay passes step 3 inside the window and waits on the key lock (seen in pg_locks),
// the window ends, the lock is released, and the replay is 42501 with nothing written. Without the step-4 re-proof it would return the
// stored batch. Then a DENY at the leaf: the replay is refused already at step 3 (42501), nothing written.
await test('C21-FF-22',async(o,ok)=>{
  const {artifact,hash}=await mkArtifact({...DOC,label:'SYNTHETIC replay-authority probe'});
  const q={as_of:past(3_600_000),artifact_id:artifact,source_hash:hash,row_mapping:MAPPING},ik=key('ff22');
  const gid=uuid();
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${gid},${A.T},1,now(),now(),${A.m.lap},'StageOpeningR1',${A.L},NULL,NULL,now()-interval '1 minute',clock_timestamp()+interval '6 seconds',NULL,'ALLOW')`;
  const v=await stage('lap',A,q,ik).catch(e=>({err:e.code+':'+e.message}));o.first=v;ok(v?.batch_id&&v.replayed===false,'the stager stages inside its window');
  const [{k}]=await admin`SELECT 'mdm.opening_batch.key:'||${A.T}::text||':'||${ik}::text AS k`;
  let pending;
  await admin.begin(async tx=>{
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${k}::text,0))`;
    pending=nw(()=>stage('lap',A,q,ik));
    let seen=false;
    for(let i=0;i<300&&!seen;i++){
      const [{n,inside}]=await tx`SELECT count(*)::int n,bool_and(clock_timestamp()<(SELECT g.valid_to FROM iam.authority_grant g WHERE g.id=${gid})) inside FROM pg_locks
        WHERE NOT granted AND locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`;
      if(n>=1){if(!inside)throw new Error('the replay reached the key lock after the window ended');o.waiters=n;seen=true;}
      else await new Promise(r=>setTimeout(r,20));}
    if(!seen)throw new Error('the replay wait was not observed');
    for(let i=0;i<500;i++){const [{past_}]=await tx`SELECT clock_timestamp()>g.valid_to past_ FROM iam.authority_grant g WHERE g.id=${gid}`;if(past_)break;await new Promise(r=>setTimeout(r,20));}
    const [{gone}]=await tx`SELECT clock_timestamp()>g.valid_to gone FROM iam.authority_grant g WHERE g.id=${gid}`;if(!gone)throw new Error('the window did not end');});
  const r=await pending;o.replay_after_window={out:r.out,changed:r.changed};
  ok(r.out==='42501:authority held'&&empty(r.changed),'the window ends while the replay waits on its key lock: 42501 at step 4, nothing written');
  const ik2=key('ff22d'),q2={...q,as_of:past(7_200_000)};
  const w=await stage('req',A,q2,ik2).catch(e=>({err:e.code+':'+e.message}));o.deny_first=w;
  ok(w?.batch_id&&w.replayed===false,'the granted stager stages');
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${A.T},1,now(),now(),${A.m.req},'StageOpeningR1',${A.L},NULL,NULL,now()-interval '1 second',NULL,NULL,'DENY')`;
  const d=await nw(()=>stage('req',A,q2,ik2));
  o.replay_after_deny={out:d.out,changed:d.changed};
  ok(d.out==='42501:authority held'&&empty(d.changed),'after a DENY at the leaf its replay is 42501 (refused at step 3), nothing written');
});

// OD-A3 (E3, card #171: 119 admits C22): the stager may not approve its own batch, even with the grant. Last, so that no other case sees the
// stager holding ApproveOpening; the same call by another granted actor passes the step and stops at the next hold
await test('C21-FF-06',async(o,ok)=>{
  const {artifact,hash}=await mkArtifact({...DOC,label:'SYNTHETIC stager-approves probe'});
  const b=await stage('adm',A,{as_of:past(5_400_000),artifact_id:artifact,source_hash:hash,row_mapping:MAPPING},key('ff06'));o.state=b.state;
  ok(b.state==='VALIDATED','a VALIDATED batch staged by adm');
  await A.grant('adm','ApproveOpening');
  const own=await nw(()=>approve('adm',A,{batch_id:b.batch_id,review_receipt_id:uuid()},key('ff06a')));o.stager=own.out;
  ok(own.out==='23514:opening_stager_cannot_approve'&&empty(own.changed),'the stager is refused on its own batch, nothing written');
  const other=await nw(()=>approve('rev',A,{batch_id:b.batch_id,review_receipt_id:uuid()},key('ff06b')));o.other=other.out;
  ok(HELD_KEY(other.out,'OPENING_METHOD_NOT_REGISTERED')&&empty(other.changed),'another granted actor passes that step and stops at the valuation method');
});
}catch(e){OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_c21ff_postgres');
