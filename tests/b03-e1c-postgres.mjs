// B03 E-1 CANDIDATE suite (receipt key b03_e1c_postgres). MC04 ruling 2026-12-08 19:53 Q-1 ACCEPT-MODIFIED, a design ruling only.
// The candidate b03/candidate/e1_evidence_pairs.sql is NOT a migration and NOT admitted. This suite applies it to its own throwaway
// database after the whole chain. Real PostgreSQL, an ACTUAL restricted LOGIN role, SYNTHETIC data only.
//   C-01  fail-first on the baseline chain: OPENING_IMPORT intent kind and both new pairs refused by the 011 constraints; T422 has no
//         opening_import_intent_id / party_id; no candidate writer; the 058 writer refuses OPENING_IMPORT (55000); applying the candidate
//         to an UNARMED database refuses 55000 and changes nothing.
//   C-02  armed + candidate applied: exact delta (five pairs, four-column XOR, conditional intent FK, two typed FKs, all FKs validated),
//         FORCE RLS on the five evidence tables and the seam, no client privilege; the original B02 receipt keeps its stored witness and the
//         original 011 binder still takes the original B02 fixture.
//   C-03  holds before any write (nothing written): OPENING_IMPORT without admission; B02 pairs not reopened; consent pair HELD
//         (FE-081/B05); retirement, occurrence/dedup and legacy-manifest subjects HELD with the ruling's re-entry; opening pair without
//         admission; invalid request 23514; a seam row under another marker counts for nothing.
//   C-04  SIMULATED admission seam (test-only, never an admission): OpenEvidenceIntent OPENING_IMPORT writes one intent bound to the
//         server digest b03.opening_import.v1 and a RECORDED no-effect receipt on the candidate wire; same key + same digest -> original;
//         changed digest 23505; cutoff after expiry / past expiry 23514; another tenant's scope and no grant refused; nothing written.
//   C-05  even with the seam, RegisterEvidenceArtifact stays K-1 HELD (immutable registration): 42501 authority held, nothing written.
//   C-06  table level (the owner, the B02 fixture-producer pattern): both pairs accepted only exactly; wrong kind x subject, zero / two typed
//         columns, forged hash, bytes not the intent's source hash, other scope, PARTY without a role at the scope, another tenant's party,
//         bad consent assertion, payload / receipt mismatch refused; an incomplete pair cannot commit; PARTY has no evidence_intent row.
//   C-07  SIMULATED K-1 (test-only, this throwaway database only): the writer path for the opening pair: QUARANTINED, retention NULL,
//         typed subject = the intent; replay; changed payload 23505; bytes not the intent's hash, a RULE_DEFINITION intent, unknown intent
//         refused with nothing written; the app role cannot write the tables directly; no effect, no committed receipt.
// Usage: node tests/b03-e1c-postgres.mjs local <unix-socket-dir> <database>
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {harness,uuid,one,refusal} from './lib-b03.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';

const H=await harness('e1c',['adm','nob']);
const {admin,w,S,key,as,nw,test,setup,finish,normalMode,census,delta}=H;
const CAND=new URL('../b03/candidate/e1_evidence_pairs.sql',import.meta.url);
const sha=b=>createHash('sha256').update(b).digest('hex');
const iso=d=>d.toISOString().replace(/\.\d+Z$/,'Z');
const HELD=(m,k)=>typeof m==='string'&&m.startsWith('55000:HELD: '+k+':');
const empty=c=>Object.keys(c).length===0;
const openI=(who,X,req,ik)=>as(who,tx=>tx.unsafe('SELECT * FROM api._e1c_open_opening_import_intent($1,$2::uuid,$3::jsonb,$4)',[S(who),X.T,req,ik]).then(one));
const regA=(who,X,req,bytes,ik)=>as(who,tx=>tx.unsafe('SELECT * FROM api._e1c_register_evidence_artifact($1,$2::uuid,$3::jsonb,$4::bytea,$5)',[S(who),X.T,req,bytes,ik]).then(one));
const open057=(who,X,req,ik)=>as(who,tx=>tx.unsafe('SELECT * FROM api.open_evidence_intent($1,$2::uuid,$3::jsonb,$4)',[S(who),X.T,req,ik]).then(one));
const SRC=Buffer.from('synthetic opening source file: item,qty\nSYN-1,UNKNOWN\n');
const MAP=sha('synthetic-mapping-template-v1');
const openReq=(X,o={})=>({scope_id:X.R,intent_kind:'OPENING_IMPORT',intent_key:'open-'+uuid().slice(0,8),source_identity:'synthetic-source-'+uuid().slice(0,6),
  source_content_hash:sha(SRC),mapping_version_key:'synthetic-mapping-v1',mapping_digest:MAP,
  as_of_cutoff:iso(new Date(Date.now()-3_600_000)),expires_at:iso(new Date(Date.now()+86_400_000)),...o});
const artReq=(X,subject,o={})=>({scope_id:X.R,kind:'OPENING_SOURCE_DOCUMENT',subject_kind:'OPENING_IMPORT_INTENT',subject_id:subject,
  media_type:'text/csv',captured_at:iso(new Date(Date.now()-60_000)),source_description:'Synthetic opening source file',...o});

// The owner writes one pair the way the B02 fixture producer does (lib-pg-fixtures seedEvidence): receipt + occurrence, artifact,
// provenance, typed subject, in one transaction. x overrides any part to make it wrong.
async function ownerPair(X,{kind,subject_kind,subject,bytes=SRC,typed,payloadExtra={},x={}}){
  const at=new Date(Math.floor(Date.now()/1000)*1000),art=uuid(),prov=uuid(),ref=`${X.T}/${art}`,h=x.hash??sha(bytes);
  return admin.begin(async tx=>{
    const p={scope_id:x.scope??X.R,kind,subject_kind,subject_id:subject,quarantined_object_ref:ref,expected_content_hash:h,captured_at:iso(at),
      source_description:'Synthetic evidence',...payloadExtra};
    const occ=uuid(),rcp=uuid(),[{ph}]=await tx`SELECT ops.flat_evidence_hash(${tx.json(x.receiptPayload??p)}::jsonb) AS ph`;
    await tx`INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES(${occ},${X.T},1,${at},${at},'evidence-test',${rcp},${ph},${H.P.maker},${new Date(at.getTime()-7200000)},${new Date(at.getTime()-3600000)},'CAPTURED')`;
    await tx`INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
      VALUES(${rcp},${X.T},1,${at},${at},${occ},'RegisterEvidenceArtifact',${rcp},${ph},'RECORDED',${H.P.maker},${x.scope??X.R},${x.contract??'0.24r-b03-e1-addendum-candidate'},${uuid()},
        ${tx.json({artifact_id:art,content_hash:h,status:'QUARANTINED'})},'[]','{}')`;
    await tx`INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES(${art},${X.T},1,${at},${at},${ref},${sha(bytes)},'text/plain',${at},'QUARANTINED',${bytes})`;
    await tx`INSERT INTO ops.artifact_provenance(id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES(${prov},${X.T},${art},${x.scope??X.R},${rcp},${kind},${subject_kind},${subject},${h},'QUARANTINED',${tx.json(p)})`;
    if(!x.noTyped){const t={capability_blueprint_id:null,rule_definition_intent_id:null,opening_import_intent_id:null,party_id:null,...typed};
      await tx`INSERT INTO ops.artifact_typed_subject(id,tenant_id,provenance_id,capability_blueprint_id,rule_definition_intent_id,opening_import_intent_id,party_id)
        VALUES(${uuid()},${X.T},${prov},${t.capability_blueprint_id},${t.rule_definition_intent_id},${t.opening_import_intent_id},${t.party_id})`;}
    return {art,prov};
  });
}

let A,B,FX;
try{
({A,B}=await setup({A:['adm','nob'],B:['adm']}));
for(const a of ['OpenEvidenceIntent','RegisterEvidenceArtifact','RegisterParty'])await A.grant('adm',a);
await B.grant('adm','OpenEvidenceIntent');
FX=makeFixtures(admin,H.P.maker);

await test('C-01',async(o,ok)=>{
  const [c]=await admin`SELECT
    (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='evidence_intent_intent_kind_check') AS kinds,
    (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='artifact_provenance_check') AS pairs,
    (SELECT array_agg(attname::text ORDER BY attname) FROM pg_attribute WHERE attrelid='ops.artifact_typed_subject'::regclass AND attnum>0 AND NOT attisdropped) AS cols,
    to_regprocedure('api._e1c_open_opening_import_intent(text,uuid,jsonb,text)') IS NULL AS no_writer`;
  o.base=c;
  ok(!c.kinds.includes('OPENING_IMPORT')&&!c.pairs.includes('OPENING_SOURCE_DOCUMENT')&&!c.pairs.includes('PARTY_CONSENT_EVIDENCE'),'011 admits neither pair nor the kind');
  ok(!c.cols.includes('opening_import_intent_id')&&!c.cols.includes('party_id')&&c.no_writer,'no typed column, no candidate writer');
  o.v057=await refusal(()=>open057('adm',A,{scope_id:A.R,intent_kind:'OPENING_IMPORT',intent_key:'k1',target_key:'t',version_key:'v',target_digest:MAP,
    expires_at:iso(new Date(Date.now()+86_400_000))},key('o57')));
  ok(HELD(o.v057,'OPENING_INTENT_KIND_NOT_ADMITTED'),'058 writer holds OPENING_IMPORT');
  const a=await census();o.unarmed=await refusal(()=>admin.unsafe(readFileSync(CAND,'utf8')));const b=await census();
  ok(HELD(o.unarmed,'E1_CANDIDATE_NOT_ADMITTED')&&empty(delta(a,b)),'unarmed database refuses the candidate, nothing written');
  const [t]=await admin`SELECT to_regclass('ops.e1c_simulated_admission') IS NULL AS absent`;ok(t.absent,'no candidate object created');
});

o_arm:{
  const nm=await normalMode();
  // an original B02 evidence fixture recorded BEFORE the candidate: its stored witness must survive the forward-only successor
  const seeded=await FX.seedEvidence(A.T,A.R,new Date(Date.now()-60_000),{key:'pre-e1c'});
  const [pre]=await admin`SELECT id,native_evidence_result FROM ops.command_receipt WHERE tenant_id=${A.T} AND contract_version='0.24r-evidence-pair-design'`;
  await admin.unsafe(readFileSync(CAND,'utf8'));
  await test('C-02',async(o,ok)=>{
    o.marker=!!nm.marker;ok(nm.marker&&nm.optional,'armed, OPTIONAL work admitted');
    const [c]=await admin`SELECT
      (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='artifact_provenance_check') AS pairs,
      (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='artifact_typed_subject_check') AS xor,
      (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='artifact_provenance_intent_pairs') AS cond,
      (SELECT count(*)::int FROM pg_constraint WHERE conname IN ('artifact_typed_subject_opening_import_intent_fkey','artifact_typed_subject_party_fkey') AND convalidated) AS typed_fk,
      (SELECT count(*)::int FROM pg_constraint WHERE connamespace='ops'::regnamespace AND contype='f' AND NOT convalidated) AS unvalidated`;
    o.delta=c;
    ok((c.pairs.match(/::text\)/g)||[]).length===10,'exactly five pairs');
    ok(c.xor.includes('opening_import_intent_id')&&c.xor.includes('party_id')&&c.xor.includes('= 1'),'one of four typed columns');
    ok(c.cond&&c.typed_fk===2&&c.unvalidated===0,'conditional intent reference, two typed FKs, every FK validated');
    const tabs=['ops.evidence_intent','ops.evidence_artifact','ops.artifact_provenance','ops.artifact_typed_subject','aud.evidence_receipt','ops.e1c_simulated_admission'];
    const r=await admin`SELECT c.oid::regclass::text AS t,c.relrowsecurity AND c.relforcerowsecurity AS rls,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS client FROM pg_class c WHERE c.oid::regclass::text = ANY(${tabs})`;
    o.rls=r;ok(r.length===6&&r.every(x=>x.rls&&!x.client),'FORCE RLS, no client privilege');
    const [k]=await admin`SELECT native_evidence_result=ops.evidence_result_hash(action_key,contract_version,state,result_projection) AS same,
      native_evidence_result=${pre.native_evidence_result} AS stored FROM ops.command_receipt WHERE id=${pre.id}`;
    o.b02_witness=k;ok(k.same&&k.stored,'original B02 receipt witness unchanged');
    o.b02_after=await refusal(()=>FX.seedEvidence(A.T,A.R,new Date(Date.now()-30_000),{key:'post-e1c'}).then(()=>'OK'));
    ok(o.b02_after==='OK'&&!!seeded.receipt,'the original 011 binder still takes the original B02 fixture');
  });
}

const seam=(m)=>admin`INSERT INTO ops.e1c_simulated_admission (pair_key,label,isolation_marker_id) VALUES ('OPENING_IMPORT','SIMULATED_TEST_ONLY_NOT_ADMISSION',${m})`;
const [{m:LIVE}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;

await test('C-03',async(o,ok)=>{
  const fake=uuid(),cases={
    intent:()=>openI('adm',A,openReq(A),key('i')),
    b02:()=>regA('adm',A,artReq(A,fake,{kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT'}),SRC,key('a')),
    consent:()=>regA('adm',A,artReq(A,fake,{kind:'PARTY_CONSENT_EVIDENCE',subject_kind:'PARTY'}),SRC,key('a')),
    retire:()=>regA('adm',A,artReq(A,fake,{kind:'MASTER_RETIREMENT_EVIDENCE',subject_kind:'MASTER_IDENTITY'}),SRC,key('a')),
    dedup:()=>regA('adm',A,artReq(A,fake,{kind:'PHYSICAL_EVIDENCE',subject_kind:'DEDUP_CASE'}),SRC,key('a')),
    legacy:()=>regA('adm',A,artReq(A,fake,{kind:'LEGACY_SOURCE_MANIFEST',subject_kind:'LEGACY_SOURCE'}),SRC,key('a')),
    opening:()=>regA('adm',A,artReq(A,fake),SRC,key('a')),
    invalid:()=>openI('adm',A,{...openReq(A),extra:'x'},key('i')),
  };
  for(const [k,f] of Object.entries(cases)){const r=await nw(f);o[k]=r;ok(empty(r.changed),`${k}: nothing written`);}
  ok(HELD(o.intent.out,'OPENING_IMPORT_INTENT_NOT_ADMITTED')&&o.intent.out.includes('RD-082'),'intent HELD, RD-082 re-entry');
  ok(HELD(o.b02.out,'B02_EVIDENCE_PAIR_NOT_REOPENED'),'B02 pair not reopened');
  ok(HELD(o.consent.out,'CONSENT_EVIDENCE_PAIR_HELD')&&o.consent.out.includes('FE-081')&&o.consent.out.includes('B05'),'consent pair HELD (FE-081, B05)');
  for(const k of ['retire','dedup','legacy'])ok(HELD(o[k].out,'EVIDENCE_PAIR_NOT_ADMITTED')&&['S3b','S4','S5'].every(s=>o[k].out.includes('re-entry '+s)),`${k}: HELD with the three re-entries`);
  ok(HELD(o.opening.out,'OPENING_EVIDENCE_PAIR_NOT_ADMITTED')&&o.opening.out.includes('RD-082'),'opening pair HELD before admission');
  ok(o.invalid.out.startsWith('23514:'),'invalid request 23514');
  await seam(uuid());
  o.dead=await nw(()=>openI('adm',A,openReq(A),key('i')));
  ok(HELD(o.dead.out,'OPENING_IMPORT_INTENT_NOT_ADMITTED')&&empty(o.dead.changed),'a seam row under another marker counts for nothing');
  await admin`DELETE FROM ops.e1c_simulated_admission`;
});

let I1,REQ1,IK1;
await test('C-04',async(o,ok)=>{
  await seam(LIVE);
  REQ1=openReq(A);IK1=key('open');
  const r=await openI('adm',A,REQ1,IK1);I1=r.intent_id;o.first=r;
  const [i]=await admin`SELECT i.*,c.contract_version,c.state,c.effect_refs,c.committed_at,c.native_evidence_result IS NOT NULL AS witness,
      ops.opening_import_digest(i.tenant_id,i.scope_id,${REQ1.source_identity},${REQ1.source_content_hash},${REQ1.mapping_version_key},${REQ1.mapping_digest},
        ${REQ1.as_of_cutoff}::timestamptz,${REQ1.expires_at}::timestamptz) AS recomputed
    FROM ops.evidence_intent i JOIN ops.command_receipt c ON c.id=i.source_receipt_id WHERE i.id=${I1}`;
  o.row={kind:i.intent_kind,contract:i.contract_version,state:i.state,effects:i.effect_refs,witness:i.witness};
  ok(i.intent_kind==='OPENING_IMPORT'&&i.target_digest===r.target_digest&&i.recomputed===r.target_digest,'one intent bound to the server digest');
  ok(i.target_key===REQ1.source_identity&&i.version_key===REQ1.mapping_version_key&&i.opening_source_content_hash===REQ1.source_content_hash
     &&i.opening_mapping_digest===REQ1.mapping_digest,'source identity, mapping version, source hash and mapping digest bound');
  ok(i.contract_version==='0.11-b03-e1-opening-import-candidate'&&i.state==='RECORDED'&&i.witness&&i.committed_at===null
     &&JSON.stringify(i.effect_refs)==='[]','RECORDED no-effect receipt on the candidate wire');
  const rp=await openI('adm',A,REQ1,IK1);o.replay=rp;ok(rp.replayed&&rp.intent_id===I1&&rp.target_digest===r.target_digest,'same key + same digest -> original');
  const bad={
    changed:()=>openI('adm',A,{...REQ1,mapping_digest:sha('other-mapping')},IK1),
    cutoff:()=>openI('adm',A,openReq(A,{as_of_cutoff:iso(new Date(Date.now()+2*86_400_000))}),key('o')),
    expired:()=>openI('adm',A,openReq(A,{as_of_cutoff:iso(new Date(Date.now()-7_200_000)),expires_at:iso(new Date(Date.now()-3_600_000))}),key('o')),
    otherScope:()=>openI('adm',A,openReq(B),key('o')),
    noGrant:()=>openI('nob',A,openReq(A),key('o')),
    sameKeyNewIntent:()=>openI('adm',A,{...openReq(A),intent_key:REQ1.intent_key},key('o')),
  };
  for(const [k,f] of Object.entries(bad)){const x=await nw(f);o[k]=x;ok(empty(x.changed),`${k}: nothing written`);}
  ok(o.changed.out.startsWith('23505:idempotency_key_reused_with_different_payload'),'changed digest conflicts');
  ok(o.cutoff.out.startsWith('23514:')&&o.expired.out.startsWith('23514:'),'cutoff after expiry / past expiry 23514');
  ok(o.otherScope.out.startsWith('42501:')||o.otherScope.out.startsWith('23503:'),'another tenant scope refused');
  ok(o.noGrant.out.startsWith('42501:'),'no grant 42501');
  ok(o.sameKeyNewIntent.out.startsWith('23505:evidence_intent_key_exists'),'one intent per scope and intent key');
});

await test('C-05',async(o,ok)=>{
  const x=await nw(()=>regA('adm',A,artReq(A,I1),SRC,key('a')));o.reg=x;
  ok(x.out==='42501:authority held'&&empty(x.changed),'K-1 RegisterEvidenceArtifact HELD: authority held, nothing written');
  const [k]=await admin`SELECT state FROM iam.grantable_action WHERE action_key='RegisterEvidenceArtifact'`;o.k1=k.state;ok(k.state==='HELD','K-1 still HELD');
});

await test('C-06',async(o,ok)=>{
  await new Promise(r=>setTimeout(r,1100));
  const P=one(await as('adm',tx=>tx.unsafe('SELECT * FROM api.register_party($1,$2::uuid,$3::jsonb,$4)',[S('adm'),A.T,
    {party_name:'Synthetic Party '+uuid().slice(0,6),party_kind:'ORGANIZATION',roles:[{scope_id:A.R,role_key:'customer'}]},key('p')])));
  const consent={consent_purpose_key:'synthetic-purpose',consent_channel_key:'synthetic-channel',consent_assertion:'GRANT',asserted_at:iso(new Date(Date.now()-600_000))};
  await new Promise(r=>setTimeout(r,1100));
  const OP={kind:'OPENING_SOURCE_DOCUMENT',subject_kind:'OPENING_IMPORT_INTENT',subject:I1};
  const [it]=await admin`SELECT target_digest FROM ops.evidence_intent WHERE id=${I1}`;
  const opx={payloadExtra:{intent_target_digest:it.target_digest}};
  const PA={kind:'PARTY_CONSENT_EVIDENCE',subject_kind:'PARTY',subject:P.party_id,payloadExtra:consent};
  o.opening=await refusal(()=>ownerPair(A,{...OP,...opx,typed:{opening_import_intent_id:I1}}).then(()=>'OK'));
  o.party=await refusal(()=>ownerPair(A,{...PA,typed:{party_id:P.party_id}}).then(()=>'OK'));
  ok(o.opening==='OK'&&o.party==='OK','both exact pairs accepted');
  const [pv=null]=await admin`SELECT p.intent_kind,(SELECT count(*)::int FROM ops.evidence_intent i WHERE i.id=${P.party_id}) AS fake
    FROM ops.artifact_provenance p WHERE p.subject_kind='PARTY' AND p.subject_ref=${P.party_id}`;
  ok(pv&&pv.intent_kind===null&&pv.fake===0,'PARTY has no intent and no evidence_intent row');
  const wrong={
    crossPair:()=>ownerPair(A,{kind:'OPENING_SOURCE_DOCUMENT',subject_kind:'PARTY',subject:P.party_id,payloadExtra:consent,typed:{party_id:P.party_id}}),
    zeroTyped:()=>ownerPair(A,{...OP,...opx,typed:{}}),
    twoTyped:()=>ownerPair(A,{...OP,...opx,typed:{opening_import_intent_id:I1,party_id:P.party_id}}),
    typedMismatch:()=>ownerPair(A,{...OP,...opx,typed:{party_id:P.party_id}}),
    forgedHash:()=>ownerPair(A,{...OP,...opx,typed:{opening_import_intent_id:I1},x:{hash:sha('forged')}}),
    notSourceBytes:()=>ownerPair(A,{...OP,...opx,bytes:Buffer.from('other bytes'),typed:{opening_import_intent_id:I1}}),
    otherScope:()=>ownerPair(A,{...OP,...opx,typed:{opening_import_intent_id:I1},x:{scope:B.R}}),
    partyNoRole:()=>ownerPair(B,{...PA,typed:{party_id:P.party_id}}),
    badAssertion:()=>ownerPair(A,{...PA,payloadExtra:{...consent,consent_assertion:'INFERRED'},typed:{party_id:P.party_id}}),
    receiptMismatch:()=>ownerPair(A,{...OP,...opx,typed:{opening_import_intent_id:I1},x:{receiptPayload:{changed:'x'}}}),
    oldWire:()=>ownerPair(A,{...OP,...opx,typed:{opening_import_intent_id:I1},x:{contract:'0.24r-evidence-pair-design'}}),
    incomplete:()=>ownerPair(A,{...OP,...opx,x:{noTyped:true}}),
  };
  for(const [k,f] of Object.entries(wrong)){const x=await nw(f);o[k]=x;ok(x.out!=='OK'&&!x.out.startsWith('{')&&empty(x.changed),`${k}: refused, nothing written`);}
  ok(['23514','23503'].includes(o.incomplete.out.slice(0,5)),'an incomplete pair cannot commit');
});

await test('C-07',async(o,ok)=>{
  // SIMULATED K-1, this throwaway database only: never an admission, never in a migration
  await admin.begin(async tx=>{await tx`ALTER TABLE iam.grantable_action DISABLE TRIGGER preserve_grantable_action`;
    await tx`UPDATE iam.grantable_action SET state='SUPPORTED' WHERE action_key='RegisterEvidenceArtifact'`;
    await tx`ALTER TABLE iam.grantable_action ENABLE TRIGGER preserve_grantable_action`;
    await tx`INSERT INTO sas.action_work_class (action_key,work_class,handlers,handler_migration,rationale)
      VALUES ('RegisterEvidenceArtifact','OPTIONAL','{register_evidence_artifact}','058','SIMULATED in the E-1 candidate suite only (not an admission)')
      ON CONFLICT DO NOTHING`;});
  const ik=key('reg'),rq=artReq(A,I1);
  const r=await regA('adm',A,rq,SRC,ik);o.first=r;
  const [a]=await admin`SELECT x.state,x.retention_policy_id,x.content_hash,t.opening_import_intent_id,t.subject_kind,p.verification_state,
      c.contract_version,c.effect_refs,c.committed_at FROM ops.evidence_artifact x JOIN ops.artifact_provenance p ON p.artifact_id=x.id
      JOIN ops.artifact_typed_subject t ON t.provenance_id=p.id JOIN ops.command_receipt c ON c.id=p.producer_receipt_id WHERE x.id=${r.artifact_id}`;
  o.row=a;
  ok(a.state==='QUARANTINED'&&a.verification_state==='QUARANTINED'&&a.retention_policy_id===null&&a.content_hash===sha(SRC),'QUARANTINED, retention NULL, exact bytes');
  ok(a.opening_import_intent_id===I1&&a.subject_kind==='OPENING_IMPORT_INTENT','typed subject = the opening import intent');
  ok(a.contract_version==='0.24r-b03-e1-addendum-candidate'&&JSON.stringify(a.effect_refs)==='[]'&&a.committed_at===null,'addendum wire, no effect, not committed');
  const rp=await regA('adm',A,rq,SRC,ik);o.replay=rp;ok(rp.replayed&&rp.artifact_id===r.artifact_id,'replay -> original');
  const [ri]=await admin`SELECT id FROM ops.evidence_intent WHERE tenant_id=${A.T} AND intent_kind='RULE_DEFINITION' LIMIT 1`;
  const bad={
    changed:()=>regA('adm',A,{...rq,source_description:'changed'},SRC,ik),
    notSourceBytes:()=>regA('adm',A,rq,Buffer.from('other bytes'),key('r')),
    ruleIntent:()=>regA('adm',A,artReq(A,ri.id),SRC,key('r')),
    unknown:()=>regA('adm',A,artReq(A,uuid()),SRC,key('r')),
    direct:()=>w.begin(tx=>tx`INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES(${uuid()},${A.T},1,now(),now(),'x',${sha(SRC)},'text/csv',now(),'QUARANTINED',${SRC})`),
  };
  for(const [k,f] of Object.entries(bad)){const x=await nw(f);o[k]=x;ok(empty(x.changed),`${k}: nothing written`);}
  ok(o.changed.out.startsWith('23505:')&&o.notSourceBytes.out.startsWith('23514:')&&o.ruleIntent.out.startsWith('23514:')
     &&o.unknown.out.startsWith('23503:')&&o.direct.out.startsWith('42501:'),'refusals');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['setup: '+(e?.code?e.code+':':'')+e?.message]};}
await finish('b03_e1c_postgres');
