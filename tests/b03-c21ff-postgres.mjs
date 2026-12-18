// C21 StageOpening FAIL-FIRST acceptance (builder CLAUDE-DUET-mb; CONTROL_3 C3-03). Real PostgreSQL, SYNTHETIC data only, a throwaway
// database. NOT registered in tools/b02_gates.py or tests/postgres.py (registration is for Lead 5, with the forward migration that requires
// it). On canonical f602b670 C21-FF-01..03 FAIL BY DESIGN: they describe the prerequisites the Lead asked Control to decide (baton LEAD_5,
// 17 Dec 21:45 UTC, D1 and D2). They turn green only when a reviewed forward migration admits, synthetic-only:
//   C21-FF-01  C/301 OpenEvidenceIntent intent_kind OPENING_IMPORT (today 55000 OPENING_INTENT_KIND_NOT_ADMITTED, 058/065/084);
//   C21-FF-02  C/299 RegisterEvidenceArtifact OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT, the RD-082 opening pair only, bound to the
//              FF-01 intent, QUARANTINED, one artifact per intent, digest bound (today 55000 EVIDENCE_PAIR_NOT_ADMITTED, 080);
//   C21-FF-03  C/21 StageOpening r1 on the FF-02 artifact: state VALIDATED or QUARANTINED only, a batch row, replay returns the original,
//              the content delta stays inside the staging / receipt / audit set, no fin / inv row, no committed effect slot (no economic
//              effect) (today 55000 OPENING_EVIDENCE_PAIR_NOT_ADMITTED, 064).
// Guards that PASS today and must keep passing after the successor:
//   C21-FF-04  C/22 ApproveOpening keeps its exact OPENING_POSTING_HELD hold (C22 stays HELD; no posting from staging).
//   C21-FF-05  the other RD-082 pair (PARTY_CONSENT_EVIDENCE / PARTY) and an unknown OPENING_* intent kind stay refused 55000.
//   C21-FF-06  OD-A3 INDEPENDENT_REVIEWER_REQUIRED for the approval of a staged batch: NOT_RUN, re-entry C22 admission.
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
import {harness,uuid,one} from './lib-b03.mjs';

const H=await harness('c21ff',['adm','req','rev','bown']);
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
const DOC={schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening import (NOT OPERATIONAL)',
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

let A,B,INTENT,ARTIFACT;
try{
({A,B}=await setup({A:['adm','req','rev'],B:['bown']}));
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
  ok(HELD_KEY(r.out,'OPENING_POSTING_HELD')&&empty(r.changed),'C22 ApproveOpening stays HELD, nothing written');
});

await test('C21-FF-05',async(o,ok)=>{
  const p=await nw(()=>c299('req',A,artReq(A,uuid(),{kind:'PARTY_CONSENT_EVIDENCE',subject_kind:'PARTY'}),key('party')));o.party=p.out;
  ok(p.out.startsWith('55000:')&&empty(p.changed),'PARTY_CONSENT_EVIDENCE / PARTY stays refused 55000');
  const u=await nw(()=>open('req',A,intentReq(A,{kind:'OPENING_BALANCE'}),key('ob')));o.other_opening_kind=u.out;
  ok(u.out.startsWith('55000:')&&empty(u.changed),'another OPENING_* intent kind stays refused 55000');
});

OUT['C21-FF-06']={status:'NOT_RUN',observed:{not_run_reentry:['C22 ApproveOpening admission (OD-A3 INDEPENDENT_REVIEWER_REQUIRED: the stager may not approve its own batch)']}};
}catch(e){OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_c21ff_postgres');
