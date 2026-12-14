// G-TR-02A / TR-002A. Ordinary reporting integrity cases on a fresh, local synthetic DB.
// Reuse the HW5 positive fixture path, including its native publication and restricted API calls.
// No mutation of existing evidence or bypass of database guards. Inconsistent stored history remains a separate review item.
import {isDeepStrictEqual as same} from 'node:util';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {SignJWT,importJWK} from 'jose';
import {harness,uuid,one,refusal} from './lib-b03.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';

const ROLES=['owner','req','sign','publisher','adopter','op','adm'];
const H=await harness('tr002a',ROLES);
const {admin,w,P,S,key,as,test,setup,finish}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const iso=d=>new Date(d).toISOString().replace(/\.\d+Z$/,'Z');
const future=(ms=3_600_000)=>iso(Math.ceil((Date.now()+ms)/1000)*1000);
const past=(ms=1000)=>iso(Math.floor((Date.now()-ms)/1000)*1000);
const FVR='formula_version_ref',FVR_SCHEMA='1.0-cp0023-model-manifest',MODEL='RuleProfileDifference.TrackingCoverageOutcome';
const FREF='formula_ref',MC_SCHEMA='mc04.metric-coverage.synthetic.r1';
const CHAIN=['fixture_evidence_id','independent_review_id','effective_scope','effective_interval'];
const ACCEPT='SYNTHETIC_ACCEPTANCE: NOT QUALIFIED / NOT OPERATIONAL synthetic role-holder (R1 stand-in, OA-R1 real reviewer pending)';


const ISS='https://synthetic-idp.invalid/auth/v1',KID='tr002a-route-'+H.run;
const kp=generateKeyPairSync('ec',{namedCurve:'P-256'}),jpub=kp.publicKey.export({format:'jwk'});
const signKey=await importJWK({...kp.privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
const TOK={};
const mint=k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience('authenticated')
  .setSubject(S(k)).setIssuedAt().setExpirationTime('30m').sign(signKey);
const tok=k=>TOK[k];
const verify=async a=>Object.keys(TOK).find(k=>TOK[k]===a)?S(Object.keys(TOK).find(k=>TOK[k]===a)):null;

const open=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const c299=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const treq=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.request_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.family},${o.dkey},${o.version},
  ${o.schema},${o.artifact}::uuid,${o.hash},${o.intent}::uuid,${new Date(Date.now()+86_400_000)}::timestamptz,${o.key})`.then(one));
const treg=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.register_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.family},${o.approval}::uuid,
  ${o.from}::timestamptz,${o.to??null}::timestamptz,${o.key})`.then(one));
const review=(who,X,id)=>as(who,tx=>tx`SELECT * FROM api.cast_review(${S(who)},${X.T}::uuid,${id}::uuid,'APPROVE',${ACCEPT})`.then(one));
const pubMetric=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.publish_metric_definition(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb,${ik})`.then(one));
const pubReport=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.publish_report(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb,${ik})`.then(one));
const refresh=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.refresh_scoped_projection(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb,${ik})`.then(one));
const read=(who,X,q)=>as(who,tx=>tx`SELECT api.read_scoped_projection(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb) AS r`.then(r=>r[0].r));

const artReq=(X,intent,body)=>({scope_id:X.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:intent,
  quarantined_object_ref:`${X.T}/${uuid()}`,expected_content_hash:sha(Buffer.from(body)),captured_at:past(),
  source_description:'SYNTHETIC TR-002A rule definition document (NOT OPERATIONAL)',content_base64:Buffer.from(body).toString('base64')});
// C/301 -> C/299 (native, 068)
async function evidence(X,family,version,doc){
  const body=JSON.stringify(doc),h=sha(Buffer.from(body));
  const it=await open('req',X,{scope_id:X.R,intent_kind:'RULE_DEFINITION',intent_key:'tr002a-'+uuid().slice(0,8),target_key:family,version_key:version,target_digest:h,expires_at:future()},key('intent'));
  const a=await c299('req',X,artReq(X,it.intent_id,body),key('art'));
  return {intent:it.intent_id,artifact:a.artifact_id,hash:h};
}
// the whole typed chain, two synthetic reviewers
async function register(X,family,dkey,version,schema,doc,from,to){
  const ev=await evidence(X,family,version,doc);
  const q=await treq('req',X,{family,dkey,version,schema,...ev,key:key('q')});
  await review('rev1',X,q.request_id);const d=await review('rev2',X,q.request_id);
  const g=await treg('req',X,{family,approval:d.decision_id,from,to,key:key('g')});
  return {id:g.definition_id,request:q.request_id,decision:d.decision_id,...ev};
}

let A,B,R,PAIR,BIZ,V1,V2;
const mdoc=(o={})=>({scope_id:A.R,metric_key:'METRIC_COVERAGE',schema_version:MC_SCHEMA,source_key:'TRACKING_NATIVE_SOURCE',dimension_key:'LOT',scope_kind:'BUSINESS',
  coverage_basis:'EXACT_ELIGIBLE_CASE_SET',unit:'CASE',value_kind:'EXACT_RATIO',missing_policy:'UNKNOWN',required_source_version_ids:[V1.id],
  required_evidence_kinds:['RULE_DEFINITION_DOCUMENT'],window_basis:'PINNED_WATERMARK',allow_partial:false,...o});
try{
await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
  VALUES (${ISS},'authenticated',${KID},'ES256',${Buffer.from(jpub.x,'base64url')},${Buffer.from(jpub.y,'base64url')})`;
// As in TR-001, use a fresh synthetic test issuer for the restricted login on
// the copy. Never initialize a new isolation marker or run normalMode there.
if(process.argv[5]==='--restored'){
  await test('M009-restored',async(o,ok)=>{
    const [saved]=await admin`SELECT r.tenant_id,r.scope_id,r.idempotency_key,
        p.source_payload->>'projection_key' AS projection_key
      FROM ops.command_receipt r JOIN ops.artifact_provenance p
        ON (p.tenant_id,p.producer_receipt_id)=(r.tenant_id,r.id)
      WHERE r.action_key='RefreshProjection' ORDER BY r.created_at DESC,r.id LIMIT 1`;
    const q={scope_id:saved.scope_id,projection_key:saved.projection_key};
    o.marker=one(await admin`SELECT count(*)::int n,sas.live_synthetic_marker() live
      FROM foundation.synthetic_isolation_marker`);
    ok(o.marker.n===1&&o.marker.live===null,'copied isolation marker stays inactive');
    const before=await H.census();
    for(const [name,ik] of [['read',null],['replay',saved.idempotency_key],['refresh',key('copy')]]){
      o[name]=await refusal(()=>w.begin(async tx=>{
        await tx`SELECT * FROM api.bind_subject(${await mint('op')})`;
        if(ik===null)return tx`SELECT api.read_scoped_projection(${S('op')},${saved.tenant_id},${tx.json({...q,page_size:10})})`;
        return tx`SELECT * FROM api.refresh_scoped_projection(${S('op')},${saved.tenant_id},${tx.json(q)},${ik})`;
      }));
      ok(o[name].startsWith('55000:HELD: SYNTHETIC_CONTEXT_REQUIRED:'),name+' refused on copied database');
    }
    o.changed=H.delta(before,await H.census());
    ok(same(o.changed,{}),'no durable reporting changes on copy');
  });
  await finish('tr002a_restore');
}
({A,B}=await setup({A:['owner','req','sign','publisher','adopter','rev1','rev2','op','adm'],B:['owner']}));
for(const k of ['owner','req','sign','publisher','adopter','rev1','rev2'])TOK[k]='Bearer '+await mint(k);
await A.grant('req','OpenEvidenceIntent');
await A.grant('req','RegisterRuleDefinitionEvidence');

// ---------------------------------------------------------------- the synthetic isolation context, review route, pack binding, a BUSINESS scope
const mode=await H.normalMode();H.OUT.setup_mode={status:mode.optional==='ADMIT'?'PASS':'FAIL',observed:mode};
const grantAt=async(k,action,scope,until=null)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
  parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect) VALUES (${uuid()},${A.T},1,${A.vf},${A.vf},${A.m[k]},${action},${scope},NULL,NULL,${A.vf},${until},NULL,'ALLOW')`;
{const rt={store:createRestrictedSettingsStore(w,verify,{bindSubject:true}),authority:createRestrictedSettingsAuthority(w,verify,{bindSubject:true}),
    life:createRestrictedLifecycle(w,verify,undefined,{bindSubject:true})};
  const fx=makeFixtures(admin,P.maker);
  try{const route=await supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),seedEvidence:fx.seedEvidence,tok,P,A}).routePolicy({quorum:2});
    H.OUT.setup_route={status:route?.quorum===2?'PASS':'FAIL',observed:route};}
  catch(e){H.OUT.setup_route={status:'FAIL',observed:{error:`${e.code}:${e.message}`}};}
  const proof=await fx.seedEvidence(A.T,A.R,A.vf,{key:'tr002a-pack-proof',body:'{"proof":"SYNTHETIC TR-002A pack (NOT OPERATIONAL)"}'});
  PAIR={profile_version_id:uuid(),pack_version_id:uuid()};
  await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PAIR.profile_version_id},1,now(),now(),${'synthetic-tr002a-profile-'+H.run},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{profile_key:'synthetic-tr002a-profile-'+H.run,required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  await admin`INSERT INTO pro.pack_version (id,tenant_id,version,created_at,updated_at,pack_key,revision,definition,proof_ref,state,proof_ref_kind)
    VALUES (${PAIR.pack_version_id},${A.T},1,now(),now(),'synthetic-tr002a-pack',1,${admin.json({family:'PACK',schema_version:'pack.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{pack_key:'synthetic-tr002a-pack',action_keys:['EnableTracking'],required_pack_ids:[],exclusive_pack_ids:[],proof_id:proof.receipt}})},${proof.receipt},'PUBLISHED','aud.evidence_receipt')`;
  await admin`INSERT INTO pro.compatibility_rule (id,tenant_id,version,created_at,updated_at,profile_version_id,pack_version_id,rule_kind,definition,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${PAIR.profile_version_id},${PAIR.pack_version_id},'COMPATIBLE',${admin.json({family:'COMPATIBILITY_RULE',schema_version:'rule.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},'ACTIVE')`;
  for(const a of ['ProvisionLegalEntity','ProvisionBusiness'])await A.grant('adm',a);
  const e1=one(await as('adm',tx=>tx`SELECT * FROM api.provision_legal_entity(${S('adm')},${A.T}::uuid,${A.R}::uuid,'Synthetic Legal Name TR-002A','XTS','XJ-SYNTH',NULL,${key('e1')},${new Date()}::timestamptz,NULL)`));
  const b1=one(await as('adm',tx=>tx`SELECT * FROM api.provision_business(${S('adm')},${A.T}::uuid,${A.R}::uuid,${e1.entity_id}::uuid,'Synthetic Business TR-002A',${PAIR.profile_version_id}::uuid,'EN','XTS','UTC',${key('b1')},${new Date()}::timestamptz)`));
  BIZ=b1.business_scope_id;
}
R=(await admin`SELECT pol.tracking_manifest_resolved() AS r`)[0].r;
const fvrDoc=()=>{const d={scope_id:A.R};for(const f of R.order){if(CHAIN.includes(f))continue;d[f]=f==='supported_profile_pack_versions'?[PAIR]:R.fields[f].value;}return d;};
// TR-02 sources: V1 effective in 3 s, V2 effective only tomorrow (registered, not yet effective)
const TOMORROW=future(86_400_000);
// one definition key: V1 [now+3 s, tomorrow), V2 [tomorrow, open) (no overlap; V2 registered but not yet effective)
V1=await register(A,FVR,MODEL,MODEL+'/1',FVR_SCHEMA,fvrDoc(),future(3000),TOMORROW);
V2=await register(A,FVR,MODEL,MODEL+'/2',FVR_SCHEMA,fvrDoc(),TOMORROW);
H.OUT.setup_sources={status:V1.id&&V2.id?'PASS':'FAIL',observed:{V1:V1.id,V2:V2.id,biz:BIZ}};

const cases=[
  {dim:'LOT',sources:[V1.id],state:'COMPLETE',ratio:[1,1],why:null},
  {dim:'EXPIRY',sources:[V1.id,V2.id],state:'PARTIAL',ratio:[1,2],why:'REQUIRED_SOURCE_NOT_COVERED'},
  {dim:'SYNTH_DIM',sources:[V1.id],state:'UNKNOWN',ratio:null,why:'TRACKING_MANDATORY_SOURCE_ABSENT'},
];
for(const c of cases){
  const mk='METRIC_COVERAGE:'+c.dim;
  c.def=await register(A,FREF,mk,mk+'/1',MC_SCHEMA,
    mdoc({dimension_key:c.dim,required_source_version_ids:c.sources}),future(2000));
  c.request={scope_id:BIZ,projection_key:'coverage-'+c.dim};
  c.ik=key('refresh');
}
await A.grant('publisher','PublishMetricDefinition');
await grantAt('publisher','PublishReport',BIZ);
for(const action of ['ReadScopedProjection','RefreshProjection'])await grantAt('op',action,BIZ);
const [times]=await admin`SELECT max(effective_from) ready FROM pol.registered_definition
  WHERE id=ANY(${[V1.id,...cases.map(c=>c.def.id)]}::uuid[])`;
await sleep(Math.max(0,times.ready.getTime()-Date.now()+100));
const report=(c,metric,revision)=>pubReport('publisher',A,{
  scope_id:BIZ,report_key:c.request.projection_key,metric_version_id:metric,expected_revision:revision
},key('report'));
for(const c of cases){
  c.metric=(await pubMetric('publisher',A,{
    scope_id:A.R,formula_definition_id:c.def.id,expected_revision:0
  },key('metric'))).metric_version_id;
  c.report=(await report(c,c.metric,0)).report_definition_id;
}
const [lot,expiry]=cases;
const latest=q=>read('op',A,{...q,page_size:10});
const refreshCase=c=>refresh('op',A,c.request,c.ik);
const envelope=(q,r)=>({...q,coverage_state:r.coverage_state,reason_key:r.reason_key,
  snapshot_id:r.snapshot_id,rows:[r.output],next_cursor:null});
const summary=async id=>one(await admin`
  SELECT a.object_bytes,a.content_hash,p.source_payload,r.result_projection,
    r.id AS receipt,rd.id AS report,s.metric_version_id AS metric,t.report_definition_id AS typed,
    s.snapshot_hash,s.filter_digest,api._instant(s.source_cutoff)||'#' AS prefix,
    r.payload_hash=ops.flat_evidence_hash(p.source_payload) AND o.payload_hash=r.payload_hash
      AND o.actor_id=r.actor_id AND o.origin_id=s.id::text AND o.origin_namespace='rpt.source_snapshot'
      AND r.result_hash=ops.flat_evidence_hash(r.result_projection) AND r.effect_refs='[]'
      AND r.state='RECORDED' AND r.action_key='RefreshProjection' AS receipt_ok,
    jsonb_build_object('scope_id',s.scope_id,'projection_key',s.projection_key,'dimension_key',rd.definition->>'dimension_key')::text AS filter_wire,
    ((convert_from(a.object_bytes,'UTF8')::jsonb->'output')||jsonb_build_object('manifest_digest',a.content_hash))::text AS output_wire,
    row_to_json(r)::text AS original_receipt
  FROM rpt.source_snapshot s JOIN ops.evidence_artifact a ON a.id=s.source_manifest_ref
  JOIN ops.artifact_provenance p ON p.artifact_id=a.id JOIN ops.artifact_typed_subject t ON t.provenance_id=p.id
  JOIN ops.command_receipt r ON r.id=p.producer_receipt_id JOIN ops.occurrence o ON o.id=r.occurrence_id
  JOIN rpt.report_definition rd ON rd.id=p.subject_ref AND rd.metric_version_ref=s.metric_version_id
  WHERE s.tenant_id=${A.T} AND s.id=${id}`);

await test('MC04-TR002A-01-empty',async(o,ok)=>{
  const missing={scope_id:BIZ,projection_key:'no-definition'};
  for(const [q,why] of [[missing,'NO_METRIC_DEFINITION'],[lot.request,'NO_SNAPSHOT']]){
    const result=await latest(q);
    ok(same(result,{...q,coverage_state:'UNKNOWN',reason_key:why,rows:[],next_cursor:null}),why);
    o[why]=result;
  }
  o.refresh=await refresh('op',A,missing,key('empty'));
  ok(same(o.refresh,{snapshot_id:null,coverage_state:'UNKNOWN',reason_key:'NO_METRIC_DEFINITION',
    output:null,command_receipt_id:null,replayed:false}),'unpublished report yields no receipt');
});
await test('MC04-TR002A-01',async(o,ok)=>{
  for(const c of cases){
    const r=c.saved=await refreshCase(c),a=c.facts=await summary(r.snapshot_id);
    const manifest=JSON.parse(a.object_bytes.toString('utf8')),wm=r.output.source_watermark;
    const ratio=c.ratio&&{numerator:c.ratio[0],denominator:c.ratio[1]};
    ok(!r.replayed&&r.coverage_state===c.state&&r.reason_key===c.why,c.dim+' status');
    ok(same(r.output,{eligible_count:ratio?.denominator??null,covered_count:ratio?.numerator??null,
      unknown_count:ratio?ratio.denominator-ratio.numerator:null,coverage_ratio:ratio,coverage_state:c.state,
      source_watermark:wm,manifest_digest:a.content_hash}),c.dim+' exact output');
    ok(a.report===c.report&&a.metric===c.metric&&a.typed===c.report&&a.receipt===r.command_receipt_id&&a.receipt_ok,
      c.dim+' typed report, metric and receipt');
    ok(a.content_hash===sha(a.object_bytes)&&a.snapshot_hash===sha(a.output_wire)&&a.filter_digest===sha(a.filter_wire),
      c.dim+' byte and JSON digests');
    ok(manifest.source_watermark===wm&&a.source_payload.source_watermark===wm&&wm.startsWith(a.prefix)&&
      same(manifest.sources.map(x=>x.registered_definition_id).sort(),[...c.sources].sort()),c.dim+' exact source set');
    ok(same(await latest(c.request),envelope(c.request,r)),c.dim+' read wire');
    ok(same(await refreshCase(c),{...r,replayed:true}),c.dim+' replay wire');
    o[c.dim]={id:r.snapshot_id,receipt:a.receipt,output:r.output,reason:r.reason_key,
      filter:a.filter_digest,snapshot:a.snapshot_hash};
  }
});

await test('MC04-TR002A-01-history',async(o,ok)=>{
  // A real successor report binds a different metric. Its cursor must never rebind old receipts.
  const successor=await report(lot,expiry.metric,1);
  ok(same(await latest(lot.request),envelope(lot.request,lot.saved)),'last snapshot before the next refresh');
  const next=await refresh('op',A,lot.request,key('successor'));
  const facts=await summary(next.snapshot_id);
  ok(facts.report===successor.report_definition_id&&facts.metric===expiry.metric&&next.coverage_state==='PARTIAL',
    'successor metric selected by the native writer');
  const before=await H.census();
  const current=await latest(lot.request),old=await refreshCase(lot);
  o.changed=H.delta(before,await H.census());
  ok(same(current,envelope(lot.request,next))&&same(old,{...lot.saved,replayed:true}),'latest read and original replay');
  ok(same(o.changed,{'iam.scope_decision':1}),'only the pre-existing replay decision was minted');
  ok(same(await summary(old.snapshot_id),lot.facts),'original receipt, payload and bytes unchanged');
  o.other_report=await H.nw(()=>refresh('op',A,expiry.request,lot.ik));
  ok(o.other_report.out==='23505:idempotency_key_reused_with_different_payload'&&same(o.other_report.changed,{}),
    'the same key cannot rebind the historical receipt to another report');
  o.previous=old.snapshot_id;o.current=current.snapshot_id;o.replayed=old.replayed;
  o.watermarks=[old.output.source_watermark,next.output.source_watermark];
  ok(o.watermarks[0]!==o.watermarks[1],'historical cutoff stays pinned');
});

// The upgrade runner creates historical rows on 071 first. Its fixture result
// is separate from the 072 suite receipt and cannot satisfy that suite.
if(process.argv[5]==='--prepare-history'){
  const [ledger]=await admin`SELECT max(sequence) AS last FROM foundation.migration`;
  if(process.argv[4]!=='b03_tr002a_history'||ledger.last!==71)throw new Error('expected the isolated 071 fixture database');
  await finish('tr002a_history_setup');
}

// Read-only unit checks over the same real rows. No records are changed to manufacture a mismatch.
await test('MC04-TR002A-02-references',async(o,ok)=>{
  const qualify=(id,pk,receipt)=>admin`SELECT rpt.qualified_source_snapshot(${A.T},${BIZ},${pk},${id},${receipt}) AS q`.then(x=>x[0].q);
  const {snapshot_id:id,command_receipt_id:receipt}=lot.saved,pk=lot.request.projection_key;
  const before=await H.census();
  for(const [name,args] of [
    ['missing',[uuid(),pk,receipt]],['different_key',[id,expiry.request.projection_key,receipt]],
    ['different_receipt',[id,pk,expiry.saved.command_receipt_id]],['missing_receipt',[id,pk,uuid()]]
  ]){
    o[name]=await refusal(()=>qualify(...args));
    ok(o[name].startsWith('55000:HELD: RPT_SOURCE_MANIFEST_UNQUALIFIED:'),name+' fails closed');
  }
  const result=await qualify(id,pk,receipt);
  ok(same(result,{output:lot.saved.output,reason_key:lot.saved.reason_key}),'no private source fields in helper output');
  o.changed=H.delta(before,await H.census());
  ok(same(o.changed,{}),'read-only consistency checks');
});
// Only C/74 creates snapshots. A B01 synthetic event exercises bigint watermarks
// without adding a report, manufacturing a manifest or modifying prior history.
const sequence='9007199254740993';
async function fixtureEvent(tenant,seq){
  const occ=uuid(),hash=sha('tr002a synthetic event');
  await admin.begin(async tx=>{
    await tx`INSERT INTO ops.occurrence
      (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (${occ},${tenant.T},1,now(),now(),'fixture',${key('event')},${hash},${P.maker},now(),now(),'CAPTURED')`;
    await tx`INSERT INTO int.canonical_event
      (id,tenant_id,occurrence_id,event_key,event_type,schema_version,payload_hash,committed_at,sequence)
      VALUES (${uuid()},${tenant.T},${occ},'fixture-1','FixtureCaptured','fixture.v1',${hash},now(),${seq}::bigint)`;
  });
}
await test('M009-event',async(o,ok)=>{
  await fixtureEvent(A,sequence);
  await fixtureEvent(B,sequence);
  const prior=await latest(expiry.request);
  ok(same(prior,envelope(expiry.request,expiry.saved)),'event alone does not change a snapshot');
  o.before=prior.rows[0].source_watermark;
  ok(o.before.endsWith('#0'),'previous cutoff retained');
});

// Hold a real refresh open across a second restricted session's read and
// same-key refresh. Observe a database wait, not a timing assumption.
const visibilityKey=key('visibility');
await test('M009-visibility',async(o,ok)=>{
  const q=expiry.request,ik=visibilityKey;
  const before=await H.census();
  let retry;
  try{
    const written=await as('op',async tx=>{
      const [{pid}]=await tx`SELECT pg_backend_pid() pid`;
      const fresh=one(await tx`SELECT * FROM api.refresh_scoped_projection(
        ${S('op')},${A.T}::uuid,${tx.json(q)}::jsonb,${ik})`);
      retry=Promise.allSettled([refresh('op',A,q,ik)]);
      const deadline=Date.now()+5000;
      do{
        const [row]=await admin`SELECT EXISTS(
          SELECT FROM pg_stat_activity WHERE datname=current_database()
          AND ${pid}::int=ANY(pg_blocking_pids(pid))) waiting`;
        o.waiting=row.waiting;
        if(o.waiting)break;
        await sleep(20);
      }while(Date.now()<deadline);
      ok(o.waiting,'same-key transaction waits for the writer');
      const prior=await latest(q);
      ok(same(prior,envelope(q,expiry.saved)),'uncommitted snapshot is invisible');
      o.before=prior.snapshot_id;
      return fresh;
    });
    const [replay]=await retry;
    if(replay.status==='rejected')throw replay.reason;
    ok(!written.replayed&&written.snapshot_id!==expiry.saved.snapshot_id,'one new refresh');
    ok(same(replay.value,{...written,replayed:true}),'retry reuses the exact committed receipt');
    const current=await latest(q);
    ok(same(current,envelope(q,written)),'committed snapshot becomes the latest');
    ok(same(await refreshCase(expiry),{...expiry.saved,replayed:true}),'older key still resolves its own snapshot');
    ok(same(await summary(expiry.saved.snapshot_id),expiry.facts),'prior receipt and bytes unchanged');
    o.after=current.snapshot_id;
    o.receipt=replay.value.command_receipt_id;
    const changes=H.delta(before,await H.census());
    for(const t of ['rpt.source_snapshot','ops.command_receipt','ops.occurrence','ops.evidence_artifact',
      'ops.artifact_provenance','ops.artifact_typed_subject'])ok(changes[t]===1,t+' grows only once');
    o.changed=changes;
  }finally{await retry;}
});

// Send the sequence as a JSON number without ever rounding it through JS Number.
await test('M009-cursor',async(o,ok)=>{
  const q=expiry.request;
  const fetchAt=(seq,fields=q)=>as('op',tx=>tx`SELECT api.read_scoped_projection(
    ${S('op')},${A.T},${tx.json({...q,page_size:10})}::jsonb ||
      jsonb_build_object('cursor',${tx.json(fields)}::jsonb || jsonb_build_object('sequence',${seq}::bigint))) r`
    .then(rows=>rows[0].r));
  const before=await H.census(),current=await latest(q);
  o.watermark=current.rows[0].source_watermark;
  ok(o.watermark.endsWith('#'+sequence),'exact high watermark from native C/74');
  ok(same(await fetchAt(sequence),current),'matching cursor reads the exact snapshot');
  for(const [name,seq] of [['previous','0'],['adjacent','9007199254740992'],['future','9007199254740994']]){
    o[name]=await refusal(()=>fetchAt(seq));
    ok(o[name]==='23514:projection_cursor_sequence_mismatch',name+' sequence needs a fresh read');
  }
  for(const [name,fields] of [['scope',{...q,scope_id:A.R}],['projection',lot.request]]){
    o[name]=await refusal(()=>fetchAt(sequence,fields));
    ok(o[name]==='23514:projection_cursor_scope_mismatch',name+' mismatch');
  }
  ok(same(await latest(q),current),'a fresh read without a cursor recovers');
  o.changed=H.delta(before,await H.census());
  ok(same(o.changed,{}),'reads leave no decisions, receipts or effects');
});

await test('M009-rollback',async(o,ok)=>{
  const q=lot.request,previous=await latest(q),ik=key('rollback');
  const cursor=()=>admin`SELECT row_to_json(c)::text AS row FROM rpt.projection_cursor c
    WHERE (tenant_id,scope_id,projection_key)=(${A.T},${BIZ},${q.projection_key})`.then(one);
  const original=await cursor();
  const aborted=await H.nw(()=>as('op',async tx=>{
    const fresh=one(await tx`SELECT * FROM api.refresh_scoped_projection(${S('op')},${A.T},${tx.json(q)},${ik})`);
    ok(!fresh.replayed&&fresh.output.source_watermark.endsWith('#'+sequence),'fresh cursor in transaction');
    throw new Error('rollback synthetic C74');
  }));
  o.aborted=aborted;
  ok(aborted.out==='rollback synthetic C74'&&same(aborted.changed,{}),'no partial refresh');
  ok(same(await cursor(),original)&&same(await latest(q),previous),'cursor and latest result unchanged');
  ok(same(await refreshCase(lot),{...lot.saved,replayed:true}),'historical replay unaffected by newer events');
});

// Exercise the actual append-only guards with no-op updates inside transactions
// that must roll back. No guard is disabled, even for negative tests.
await test('M009-history',async(o,ok)=>{
  const current=await latest(expiry.request);
  const [facts]=await admin`SELECT s.id,s.source_manifest_ref artifact,p.id provenance,t.id typed,
      p.producer_receipt_id receipt,t.report_definition_id report,s.metric_version_id metric
    FROM rpt.source_snapshot s JOIN ops.artifact_provenance p ON (p.tenant_id,p.artifact_id)=(s.tenant_id,s.source_manifest_ref)
    JOIN ops.artifact_typed_subject t ON (t.tenant_id,t.provenance_id)=(p.tenant_id,p.id)
    WHERE s.id=${current.snapshot_id}`;
  ok(current.snapshot_id!==expiry.saved.snapshot_id,'two versions of the same report exist');
  const prior=await summary(current.snapshot_id);
  for(const [table,id] of [
    ['rpt.source_snapshot',facts.id],['rpt.metric_definition',facts.metric],['rpt.report_definition',facts.report],
    ['ops.evidence_artifact',facts.artifact],['ops.artifact_provenance',facts.provenance],
    ['ops.artifact_typed_subject',facts.typed],['ops.command_receipt',facts.receipt]
  ]){
    o[table]=await refusal(()=>admin.begin(async tx=>{
      await tx`UPDATE ${tx(table)} SET id=id WHERE tenant_id=${A.T} AND id=${id}`;
      throw new Error('expected an immutable history guard');
    }));
    ok(o[table]==='23514:'+table.split('.')[1]+' identity is immutable',table+' remains immutable');
  }
  ok(same(await summary(current.snapshot_id),prior)&&same(await latest(expiry.request),current),
    'same newest bytes, hashes and receipt after all refusals');
  ok(same(await refreshCase(expiry),{...expiry.saved,replayed:true}),'old replay remains pinned');
});

await test('M009-authority',async(o,ok)=>{
  const q={...lot.request,page_size:10};
  await grantAt('sign','ReadScopedProjection',BIZ);
  await grantAt('sign','RefreshProjection',BIZ);
  await A.grant('owner','RevokeAuthority');
  ok(same(await read('sign',A,q),await latest(lot.request)),'second authorized reader');
  const before=await H.census();
  o.actor=await refusal(()=>refresh('sign',A,lot.request,lot.ik));
  ok(o.actor==='23505:idempotency_key_reused_by_another_actor','a key belongs to its actor');
  o.otherTenant=await refusal(()=>read('op',B,q));
  o.otherReplay=await refusal(()=>refresh('op',B,lot.request,lot.ik));
  o.scope=await refusal(()=>read('op',A,{...q,scope_id:A.R}));
  ok([o.otherTenant,o.otherReplay,o.scope].every(x=>x==='42501:authority held'),'exact scope and tenant');
  ok(same(H.delta(before,await H.census()),{}),'no decision or receipt on refusal');
  const grants=await admin`SELECT id FROM iam.authority_grant WHERE tenant_id=${A.T}
    AND membership_id=${A.m.sign} AND scope_id=${BIZ} AND action_key IN ('ReadScopedProjection','RefreshProjection')`;
  ok(grants.length===2,'both reporting grants present');
  for(const {id} of grants){
    const revoked=await as('owner',tx=>tx`SELECT * FROM api.revoke_authority(
      ${S('owner')},${A.T},${id},'synthetic end of reporting access',${key('revoke')})`.then(one));
    ok(revoked.state==='COMMITTED'&&revoked.grant_id===id,'native revocation');
  }
  const after=await H.census();
  o.revokedRead=await refusal(()=>read('sign',A,q));
  o.revokedRefresh=await refusal(()=>refresh('sign',A,lot.request,key('revoked')));
  ok([o.revokedRead,o.revokedRefresh].every(x=>x==='42501:authority held'),'revoked grants refuse');
  o.changed=H.delta(after,await H.census());
  ok(same(o.changed,{}),'no durable changes after revocation');
  ok(same(await refreshCase(lot),{...lot.saved,replayed:true}),'original actor still has access');
});

async function waitForExpiry(tx,until,count,o,ok){
  const [{pid}]=await tx`SELECT pg_backend_pid() pid`;
  do{
    const [row]=await tx`SELECT count(*)::int AS n,
      clock_timestamp() < ${until}::timestamptz AS live FROM pg_locks
      WHERE locktype='advisory' AND NOT granted AND ${pid}::int=ANY(pg_blocking_pids(pid))`;
    if(row.n===count||!row.live){o.blocked=row.n;o.live=row.live;break;}
    await sleep(20);
  }while(true);
  ok(o.blocked===count&&o.live,'caller(s) waiting before expiry');
  await tx`SELECT pg_sleep_until(${until}::timestamptz + interval '10 milliseconds')`;
}

async function checkWaitingRead(fetch,until,o,ok){
  const before=await H.census();
  let pending;
  try{
    await admin.begin(async tx=>{
      await tx`SELECT pol.take_authority_barrier(${A.T})`;
      pending=refusal(fetch);
      await waitForExpiry(tx,until,1,o,ok);
    });
  }finally{ o.read=await pending; }
  o.changed=H.delta(before,await H.census());
  ok(o.read==='42501:authority held'&&same(o.changed,{}),'no data outside the current membership and scope intervals');
}

// The 051 proof can also wait for a tenant transaction before a C/190 read.
await test('M009-read-wait',async(o,ok)=>{
  await grantAt('adopter','ReadScopedProjection',BIZ);
  const fetch=()=>read('adopter',A,{...expiry.request,page_size:10});
  ok(same(await fetch(),await latest(expiry.request)),'active reader sees the same snapshot');
  const [member]=await admin`UPDATE iam.membership SET valid_to=clock_timestamp()+interval '3 seconds'
    WHERE id=${A.m.adopter} RETURNING valid_to`;
  await checkWaitingRead(fetch,member.valid_to,o,ok);
});

// Two distinct B01 fixture events now name the same nonzero watermark.
// Insert only synthetic inputs. The native C/74 output, occurrence, history
// and all guards remain intact. The previous snapshot has a different pin.
await test('M009-ambiguous',async(o,ok)=>{
  const q=expiry.request,previous=await latest(q);
  const facts=await summary(previous.snapshot_id);
  ok(previous.snapshot_id!==expiry.saved.snapshot_id,'newer snapshot present');
  await fixtureEvent(A,sequence);
  const before=await H.census();
  o.latest=await refusal(()=>latest(q));
  o.replay=await refusal(()=>refresh('op',A,q,visibilityKey));
  o.newRefresh=await refusal(()=>refresh('op',A,q,key('ambiguous')));
  for(const name of ['latest','replay','newRefresh']){
    ok(o[name].startsWith('55000:HELD: RPT_SOURCE_MANIFEST_UNQUALIFIED:'),name+' requires unambiguous evidence');
  }
  o.changed=H.delta(before,await H.census());
  ok(same(o.changed,{}),'no new receipt, snapshot or persistent decision');
  ok(same(await summary(previous.snapshot_id),facts),'the unqualified snapshot was not rewritten');
  ok(same(await refreshCase(expiry),{...expiry.saved,replayed:true}),'original key still replays the older, valid receipt');
  // A later distinct event must not change which evidence the old key names.
  await fixtureEvent(A,(BigInt(sequence)+1n).toString());
  o.afterAdvance=await refusal(()=>refresh('op',A,q,visibilityKey));
  ok(o.afterAdvance===o.replay,'moving high water cannot repair an ambiguous receipt');
  const recovery=await H.nw(()=>as('op',async tx=>{
    const row=one(await tx`SELECT * FROM api.refresh_scoped_projection(
      ${S('op')},${A.T},${tx.json(q)},${key('recovery')})`);
    ok(row.output.source_watermark.endsWith('#9007199254740994'),'new, distinct source sequence');
    throw new Error('rollback synthetic recovery');
  }));
  ok(recovery.out==='rollback synthetic recovery'&&same(recovery.changed,{}),'new snapshot possible at the next unique sequence');
});

// Hold real projection locks until the caller's scheduled membership end.
// All three calls must have reached the wait while still current. No historical
// evidence is changed.
const latestBeforeExpiry=await latest(lot.request);
await test('M009-wait',async(o,ok)=>{
  const q=expiry.request;
  const [member]=await admin`UPDATE iam.membership SET valid_to=clock_timestamp()+interval '3 seconds'
    WHERE id=${A.m.op} RETURNING valid_to`;
  await grantAt('adm','RefreshProjection',BIZ,member.valid_to);
  const before=await H.census();
  let pending;
  try{
    await admin.begin(async tx=>{
      for(const name of ['rpt.projection.key:'+A.T+':'+lot.ik,
                         'rpt.projection.cursor:'+A.T+':'+BIZ+':'+q.projection_key]){
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${name},0))`;
      }
      pending=Promise.all([refusal(()=>refreshCase(lot)),refusal(()=>refresh('op',A,q,key('wait'))),
        refusal(()=>refresh('adm',A,q,key('grant-end')))]);
      await waitForExpiry(tx,member.valid_to,3,o,ok);
    });
  }finally{
    if(pending)[o.replay,o.refresh,o.grant]=await pending;
  }
  o.expiredRead=await refusal(()=>latest(q));
  o.changed=H.delta(before,await H.census());
  ok(o.grant==='42501:authority held','no fresh result after grant end');
  ok(o.replay==='42501:authority held','no historical result after membership end');
  ok(o.refresh==='42501:authority held','no fresh result after membership end');
  ok(o.expiredRead==='42501:authority held'&&same(o.changed,{}),'expired calls left no durable rows');
  ok(same(await summary(lot.saved.snapshot_id),lot.facts),'original receipt and bytes retained');
});

// The business grant and membership stay current as the tenant ancestor ends.
await test('M009-chain',async(o,ok)=>{
  await grantAt('publisher','ReadScopedProjection',BIZ);
  const fetch=()=>read('publisher',A,{...lot.request,page_size:10});
  ok(same(await fetch(),latestBeforeExpiry),'business snapshot visible to the current publisher');
  const [{valid_to}]=await admin`UPDATE iam.scope_registry SET valid_to=clock_timestamp()+interval '3 seconds'
    WHERE tenant_id=${A.T} AND id=${A.R} RETURNING valid_to`;
  await checkWaitingRead(fetch,valid_to,o,ok);
});

const [counts]=await admin`SELECT
  (SELECT count(*) FROM ops.command_receipt WHERE committed_at IS NOT NULL) committed,
  (SELECT count(*) FROM ops.committed_effect_slot) slots,(SELECT count(*) FROM ops.effect_binding) bindings,
  (SELECT count(*) FROM ops.configuration_consumption_effect) consumption`;
await test('MC04-TR002A-04-effects',async(o,ok)=>{
  o.counts=counts;
  ok(Object.values(counts).every(n=>Number(n)===0),'zero committed effects');
});
// Keep the original group-level review holds separate from the measured cases.
for(const [suffix,reason] of [
  ['02-history','Authorized integrity review of inconsistent stored history, including latest-row refusal.'],
  ['03','Authorized review of current authorization, wait boundaries and copied marker handling.'],
  ['04-integration','Read/refresh/retry visibility is separate. Restricted restore, invalid history and permission acceptance remain pending.'],
  ['05-gates','Full case map, runner, H09 and integration gate evidence after remaining tests.']
])H.OUT['MC04-TR002A-'+suffix]={status:'NOT_RUN',observed:{not_run_reentry:[reason]}};
}catch(e){H.OUT.fatal={status:'FAIL',observed:{error:String(e.message),code:e.code,stack:String(e.stack).split('\n').slice(0,4)}};}
await finish('b03_tr002a_postgres');
