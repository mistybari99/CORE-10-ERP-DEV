// B03 held work HW1 (migration 065, K-3 slice HW1; receipt key b03_hw1_postgres): the E-2 family delta MC04 accepted conditionally in its Q1/Q2
// ruling (Drive 1RD7w8piDh-rrr5JO5PpPiGJCQ3gz9zgS4KfuJ4TkiFU, s2.1-2.4), bounded by the combined ruling MC04-COMBINED-B03EXIT-B04-20261211
// (Drive 1SQycHZexcv0cUsH-LhPlMSm2laTR65WLMJYz2FfQtTY) s5.2: "Do not register all by default"; each family only after its schema / version /
// handler / consumer proof; B04 admission needs only the TR-qualified subset. 065 therefore admits NO family: the exact schemas, validators,
// handler and native chain C/301 OpenEvidenceIntent -> C/299 evidence pair (K-1 HELD: synthetic fixture, as the 053 suite) -> POL independent
// review -> C/278 RegisterRuleDefinition are built and pinned, and pol.typed_definition_admission (the single admission point) holds all five.
// Foundation-style re-entry record: governance/B03-PRE-B04-E2-TR.json.
// [069 HW5, MC04 final ruling TR-03] formula_ref is admitted as the labelled METRIC_COVERAGE correction (synthetic only); the assertions that
// changed are marked [069]; the four other families stay HELD exactly as below.
// PRODUCT STATE (065 as shipped):
//   HW1-00  outside a live synthetic isolation context: the five families HELD at C/301 and at C/278 (55000), nothing written.
//   HW1-01  source pins: pol.definition_family_source(family) returns the exact Master member, its sha256, the JSON pointer and the schema whose
//           canonical sha256 is pinned here; formula_ref returns HELD; pol.valid_definition_family admits exactly the two CP0021 UNIT pairs.
//   HW1-02  exact schema validators (pol.typed_definition_violation, pure): one valid document per family, then every schema and rule violation.
//   HW1-03  under the live marker: every family still HELD at C/301, request and register with its own due trigger; nothing written.
//   HW1-03T under the live marker, without the api producers: the owner's fully typed request insert and the native writer's (c10_definer)
//           definition insert of each family are refused 55000 RULE_DEFINITION_FAMILY_NOT_ADMITTED by the POL guards themselves; nothing written.
// RE-ENTRY REHEARSAL (HW1-R*: NOT admission, NOT product acceptance). In this disposable database only, the database owner replaces
// pol.typed_definition_admission to admit the four sourced families, exactly as the later forward migration of each family would, to prove
// the prepared handler and chain end to end; HW1-13 restores the shipped function and proves the holds again.
//   HW1-R00 the rehearsal admission (owner-only CREATE OR REPLACE; formula_ref and unlisted families stay HELD).
//   HW1-R03 C/301 under the marker: the four families open an intent (RECORDED, no effect); formula_ref and an unlisted family stay HELD.
//   HW1-R04..R07  the full chain for each family (R07 also: unregistered package edge, AMBIGUOUS_UNIT_ALIAS across units): intent -> pair ->
//           typed request (ordinary route, policy quorum) -> two independent reviews -> register -> exactly one immutable T/315
//           pol.registered_definition row, its command row and audit; nothing else written.
//   HW1-R07R AMBIGUOUS_UNIT_ALIAS under concurrency: two approved UNIT_AND_ALIASES registrations of different units sharing one alias key race;
//           the second waits for the first (per tenant and family lock) and is refused alias_ambiguous; exactly one is registered.
//   HW1-R08 request negatives: unlisted family, formula_ref, wrong schema, intent of another family / version / digest, artifact bytes altered,
//           body invalid, definition key or scope mismatch, unknown native parent, variant / supersession HELD, no grant, other tenant, replay.
//   HW1-R09 register negatives: before approval, self-review, not the requester, wrong family, approval reused, overlap, TRADE interval not the
//           reviewed valid_from / valid_to, replay.
//   HW1-R10 bypass: owner inserts of a typed definition or a typed request without the native writer are refused.
//   HW1-R11 no consumer, no effect: no grant, effect slot, barcode scheme binding or capability is created by the chain.
// PRODUCT STATE again:
//   HW1-12  registry: K-1 / K-5 rows unchanged (RegisterRuleDefinition SUPPORTED, handlers request/register_method_definition); C/299 still K-1
//           (HW4: the RULE_DEFINITION pair is the synthetic-only r1 schema behind the successor key RegisterRuleDefinitionEvidence)
//           HELD with its 058 text; every api function that calls resource admission is a K-5 handler.
//   HW1-13  the shipped admission function restored: every family HELD again at every write point; the admission function is immutable,
//           definer-only and returns a due trigger for every family.
// Usage: node tests/b03-hw1-postgres.mjs local <unix-socket-dir> <database>
import {createHash,generateKeyPairSync} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {SignJWT,importJWK} from 'jose';
import {harness,uuid,one,refusal,DAY} from './lib-b03.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';

const ROLES=['owner','req','sign','publisher','adopter','op','nob','bown'];
const H=await harness('hw1',ROLES);
const {admin,w,P,S,key,as,nw,test,setup,finish}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const canon=x=>Array.isArray(x)?'['+x.map(canon).join(',')+']':x&&typeof x==='object'?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canon(x[k])).join(',')+'}':JSON.stringify(x);
const iso=d=>new Date(d).toISOString().replace(/\.\d+Z$/,'Z');
const future=(ms=3_600_000)=>iso(Math.ceil((Date.now()+ms)/1000)*1000);
const HELD_KEY=(m,k)=>typeof m==='string'&&m.startsWith('55000:HELD: '+k+':');
const empty=c=>Object.keys(c).length===0;
const FAMILIES=['TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE'];
const SCHEMA={TRADE_SCAN_SCHEME:'0.1-cp0024-r2-design-trade_scan_scheme',TRADE_MEASUREMENT_METHOD:'0.1-cp0024-r2-design-trade_measurement_method',
  UNIT_AND_ALIASES:'0.1-cp0021-selected-design',UNIT_ROLE_AND_PACKAGE:'0.1-cp0021-selected-design'};
// the source pins (R02 a5fc3760..., CP0025 c9539f0b...; computed from the unpacked members, canonical JSON = sorted keys, no spaces)
const PINS={
  TRADE_SCAN_SCHEME:{member:'master/effective/work/integration/18_EFFECTIVE_STORAGE_AND_DEFINITIONS.json',member_sha256:'ab3907796ab175da3826d801ac4c0bd0ba46b6b7dcf4d3340b99da542fd85b49',
    pointer:'/typed_definitions/2/parameters_schema',schema_sha256:'8e1ee3a6962e5ba735e426f257266e833535fe0987899bbc2ec9969378baa80a'},
  TRADE_MEASUREMENT_METHOD:{member:'master/effective/work/integration/18_EFFECTIVE_STORAGE_AND_DEFINITIONS.json',member_sha256:'ab3907796ab175da3826d801ac4c0bd0ba46b6b7dcf4d3340b99da542fd85b49',
    pointer:'/typed_definitions/3/parameters_schema',schema_sha256:'5e0c48fe36d3d83b33d0da449b962935d64c75bb90c931b8b778c95c3cc2f46b'},
  UNIT_AND_ALIASES:{member:'cp0025/master/integration/BLC02F/CP0021/02_NATIVE_CONTRACTS.json',member_sha256:'7711d895e5341354ca7ab6ac80c2656fed5fd42cb725ab356e8f56c380192064',
    pointer:'/contracts/UNIT_PUBLISH/request_schema/oneOf/0',schema_sha256:'81d66634fbfcf93cf66b8c38917f0941bd965343560c9d5f15b15ccb3495c859'},
  UNIT_ROLE_AND_PACKAGE:{member:'cp0025/master/integration/BLC02F/CP0021/02_NATIVE_CONTRACTS.json',member_sha256:'7711d895e5341354ca7ab6ac80c2656fed5fd42cb725ab356e8f56c380192064',
    pointer:'/contracts/UNIT_PUBLISH/request_schema/oneOf/1',schema_sha256:'b1061e26f1ee03d2d0794c05dfd7dbaab6559c9682e1f3b622f08e4e0454ed41'}};
const CHAIN_BOUND=['policy_version_id','policy_digest','review_binding_id','definition_artifact_id','definition_digest','effective_from','effective_to'];

// a second SYNTHETIC ES256 key pinned for the settings pipeline (bindSubject: the database verifies every call)
const ISS='https://synthetic-idp.invalid/auth/v1',KID='hw1-route-'+H.run;
const kp=generateKeyPairSync('ec',{namedCurve:'P-256'}),jpub=kp.publicKey.export({format:'jwk'});
const signKey=await importJWK({...kp.privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
const TOK={};
const mint=k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience('authenticated')
  .setSubject(S(k)).setIssuedAt().setExpirationTime('30m').sign(signKey);
const tok=k=>TOK[k];
const verify=async a=>Object.keys(TOK).find(k=>TOK[k]===a)?S(Object.keys(TOK).find(k=>TOK[k]===a)):null;

// api calls (restricted role, bound subject)
const open=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const treq=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.request_method_definition(${S(who)},${X.T}::uuid,${(o.scope??X.R)}::uuid,${o.family},${o.dkey},${o.version},
  ${o.schema??SCHEMA[o.family]},${o.artifact}::uuid,${o.hash},${o.intent}::uuid,${o.until??new Date(Date.now()+DAY)}::timestamptz,${o.key})`.then(one));
const treg=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.register_method_definition(${S(who)},${X.T}::uuid,${(o.scope??X.R)}::uuid,${o.family},${o.approval}::uuid,
  ${o.from}::timestamptz,${o.to??null}::timestamptz,${o.key})`.then(one));
const review=(who,X,id)=>as(who,tx=>tx`SELECT * FROM api.cast_review(${S(who)},${X.T}::uuid,${id}::uuid,'APPROVE','synthetic HW1 review')`.then(one));
const violation=(f,doc)=>admin`SELECT pol.typed_definition_violation(${f},${admin.json(doc)}::jsonb) AS v`.then(r=>r[0].v,e=>`${e.code}:${e.message}`);

// C/299 is K-1 HELD (058): the evidence pair is a synthetic fixture written by the database owner, as tests/b02-capability-method-postgres.mjs
async function seedPair(X,intent,body){
  // the receipt follows the native intent (011: intent.recorded_at <= receipt.created_at), on a whole second (captured_at has no fraction)
  const b=Buffer.from(body),h=sha(b),at=new Date(Math.ceil((Date.now()+1)/1000)*1000);
  await sleep(Math.max(0,at.getTime()-Date.now()+20));
  const artifact=uuid(),prov=uuid(),ref=`${X.T}/${artifact}`;
  await admin.begin(async tx=>{
    const occ=uuid(),rcp=uuid();
    const p={scope_id:X.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:intent,quarantined_object_ref:ref,expected_content_hash:h,captured_at:iso(at),source_description:'Synthetic HW1 definition'};
    const [{ph}]=await tx`SELECT ops.flat_evidence_hash(${tx.json(p)}::jsonb) AS ph`;
    await tx`INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES(${occ},${X.T},1,${at},${at},'evidence-test',${rcp},${ph},${P.maker},${new Date(at.getTime()-7200000)},${new Date(at.getTime()-3600000)},'CAPTURED')`;
    await tx`INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
      VALUES(${rcp},${X.T},1,${at},${at},${occ},'RegisterEvidenceArtifact',${rcp},${ph},'RECORDED',${P.maker},${X.R},'0.24r-evidence-pair-design',${uuid()},${tx.json({artifact_id:artifact,content_hash:h,status:'QUARANTINED'})},'[]','{}')`;
    await tx`INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES(${artifact},${X.T},1,${at},${at},${ref},${h},'application/json',${at},'QUARANTINED',${b})`;
    await tx`INSERT INTO ops.artifact_provenance(id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES(${prov},${X.T},${artifact},${X.R},${rcp},'RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT',${intent},${h},'QUARANTINED',${tx.json(p)})`;
    await tx`INSERT INTO ops.artifact_typed_subject(id,tenant_id,provenance_id,rule_definition_intent_id) VALUES(${uuid()},${X.T},${prov},${intent})`;
  });
  return {artifact,hash:h};
}
// C/301 (native) + C/299 (fixture) for one typed definition document
async function evidence(X,family,version,doc,{who='req',target=family,digest=null}={}){
  const body=JSON.stringify(doc),h=sha(Buffer.from(body));
  const it=await open(who,X,{scope_id:X.R,intent_kind:'RULE_DEFINITION',intent_key:'hw1-'+uuid().slice(0,8),target_key:target,version_key:version,
    target_digest:digest??h,expires_at:future()},key('intent'));
  const pr=await seedPair(X,it.intent_id,body);
  return {intent:it.intent_id,artifact:pr.artifact,hash:h};
}

// ------------------------------------------------------------------ documents (synthetic)
let A,B,U={},ITEM,UB,route;
const tradeMethod=(o={})=>({scope_id:A.R,method_key:'synthetic-scale-'+uuid().slice(0,6),method_kind:'VERIFIED_DEVICE',unit_id:U.kg,max_age_seconds:3600,
  calibration_required:true,independent_verifier_required:false,valid_from:future(300_000),...o});
const tradeScan=(o={})=>({mode:'FIXED_PACKAGE',scheme_key:'synthetic-ean-'+uuid().slice(0,6),issuer_namespace:'synthetic.gs1',scope_id:A.R,token_length:13,
  character_set:'ASCII_DIGITS',check_algorithm:'GTIN_MOD10',prefix:'20',identity_start:2,identity_length:10,canonicalizer_key:'synthetic.digits',
  valid_from:future(300_000),...o});
const encodedMeasure=(o={})=>tradeScan({mode:'ENCODED_MEASURE',prefix:'2',identity_start:1,identity_length:6,value_start:7,value_length:5,value_scale:3,measure_uom_id:U.kg,...o});
const unitDoc=(unit,code,o={})=>({definition_kind:'UNIT_AND_ALIASES',entity_id:unit,scope_id:A.R,expected_subject_version:0,unit_id:unit,
  definition:{unit_id:unit,definition_version_id:uuid(),unit_code:code,dimension:{mass:1,length:0,time:0,count:0,quantity_kind:'mass'},precision:3,labels_manifest_digest:sha('labels-'+code)},
  aliases:[{namespace:'synthetic',normalized_key:code+'-alias',source_alias:code.toUpperCase(),locale_profile:'EN'}],...o});
const roleDoc=(o={})=>({definition_kind:'UNIT_ROLE_AND_PACKAGE',entity_id:ITEM,scope_id:A.R,expected_subject_version:0,item_id:ITEM,unit_id:U.kg,role:'PURCHASE',edges:[],...o});
// the full UNIT_PUBLISH request a UNIT document becomes once the chain binds its envelope (for the pure validator)
const envelope=d=>({...d,policy_version_id:uuid(),policy_digest:sha('p'),review_binding_id:uuid(),definition_artifact_id:uuid(),definition_digest:sha('d'),effective_from:future()});
const dkeyOf=(f,d)=>f==='TRADE_SCAN_SCHEME'?d.scheme_key:f==='TRADE_MEASUREMENT_METHOD'?d.method_key:f==='UNIT_AND_ALIASES'?d.unit_id:d.item_id+':'+d.role;

// one full chain; returns {request, approval, definition, row}
async function chain(family,doc,{who='req',n=1,from=null,to=null}={}){
  const dk=dkeyOf(family,doc),version=dk+'/'+n;
  const ev=await evidence(A,family,version,doc,{who});
  const q=await treq(who,A,{family,dkey:dk,version,...ev,key:key('treq')});
  await review('rev1',A,q.request_id);const d=await review('rev2',A,q.request_id);
  const f=from??(family.startsWith('TRADE')?doc.valid_from:future(5000)),t=to??(family.startsWith('TRADE')?(doc.valid_to??null):null);
  const g=await treg(who,A,{family,approval:d.decision_id,from:f,to:t,key:key('treg')});
  const [row]=await admin`SELECT * FROM pol.registered_definition WHERE id=${g.definition_id}`;
  return {ev,q,d,g,row,version,dk};
}

try{
({A,B}=await setup({A:['owner','req','sign','publisher','adopter','rev1','rev2','op','nob'],B:['bown']}));
await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
  VALUES (${ISS},'authenticated',${KID},'ES256',${Buffer.from(jpub.x,'base64url')},${Buffer.from(jpub.y,'base64url')})`;
for(const k of ['owner','req','sign','publisher','adopter','rev1','rev2'])TOK[k]='Bearer '+await mint(k);
for(const k of ['req','op'])await A.grant(k,'OpenEvidenceIntent');await B.grant('bown','OpenEvidenceIntent');await B.grant('bown','RegisterRuleDefinition');

// HW1-00: before the live synthetic isolation marker exists
await test('HW1-00',async(o,ok)=>{
  o.no_marker=(await admin`SELECT sas.live_synthetic_marker() IS NULL AS n`)[0].n;ok(o.no_marker===true,'no live marker yet');
  for(const f of FAMILIES){const r=await nw(()=>open('req',A,{scope_id:A.R,intent_kind:'RULE_DEFINITION',intent_key:'nm-'+f,target_key:f,version_key:'x/1',target_digest:sha(f),expires_at:future()},key('nm')));
    o[f]=r.out;ok(HELD_KEY(r.out,'RULE_DEFINITION_FAMILY_NOT_ADMITTED')&&r.out.includes('TYPED_FAMILY_CONSUMER_NOT_PROVEN'),`${f}: C/301 held (no consumer proven)`);ok(empty(r.changed),`${f}: nothing written`);
    const q=await nw(()=>treq('req',A,{family:f,dkey:'x',version:'x/1',artifact:uuid(),hash:sha('x'),intent:uuid(),key:key('nmq')}));
    o[f+'_request']=q.out;ok(HELD_KEY(q.out,'RULE_DEFINITION_FAMILY_NOT_ADMITTED')&&q.out.includes('TYPED_FAMILY_CONSUMER_NOT_PROVEN'),`${f}: C/278 held`);ok(empty(q.changed),`${f}: request wrote nothing`);}
  const fr=await nw(()=>open('req',A,{scope_id:A.R,intent_kind:'RULE_DEFINITION',intent_key:'nm-formula',target_key:'formula_ref',version_key:'x/1',target_digest:sha('f'),expires_at:future()},key('nm')));
  o.formula_ref=fr.out;ok(HELD_KEY(fr.out,'SYNTHETIC_CONTEXT_REQUIRED'),'[069] formula_ref admitted (MC04 correction) but synthetic-only: held outside the isolation context');ok(empty(fr.changed),'formula_ref: nothing written');
});

const mode=await H.normalMode();H.OUT.setup_mode={status:mode.optional==='ADMIT'?'PASS':'FAIL',observed:mode};
for(const [c,d,p] of [['kg','MASS',3],['g','MASS',0],['pc','COUNT',0]])U[c]=(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${c},${d},${p}::integer) AS id`)[0].id;
UB=(await admin`SELECT api._publish_synthetic_unit(${B.T}::uuid,'kg','MASS',3) AS id`)[0].id;
await A.grant('op','RegisterItem');
ITEM=(await as('op',tx=>tx.unsafe(`SELECT * FROM api.register_item($1,$2::uuid,$3::jsonb,$4)`,[S('op'),A.T,{item_name:'Synthetic HW1 Item',item_kind:'GOODS',base_uom_id:U.pc},key('item')]).then(one))).item_id;
// the ordinary policy review route of A's root (quorum 2), through the real reviewed settings pipeline (bound subjects)
{const rt={store:createRestrictedSettingsStore(w,verify,{bindSubject:true}),authority:createRestrictedSettingsAuthority(w,verify,{bindSubject:true}),
    life:createRestrictedLifecycle(w,verify,undefined,{bindSubject:true})};
  const fx=makeFixtures(admin,P.maker);
  try{route=await supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),seedEvidence:fx.seedEvidence,tok,P,A}).routePolicy({quorum:2});
    H.OUT.setup_route={status:route?.quorum===2?'PASS':'FAIL',observed:route};}
  catch(e){H.OUT.setup_route={status:'FAIL',observed:{error:`${e.code}:${e.message}`}};}}

await test('HW1-01',async(o,ok)=>{
  for(const f of FAMILIES){
    const r=await admin`SELECT pol.definition_family_source(${f}) AS s`.then(x=>x[0].s,e=>`${e.code}:${e.message}`);
    o[f]=typeof r==='string'?r:{...r,schema:undefined};
    ok(r&&r.status==='SOURCE_PINNED'&&r.schema_version===SCHEMA[f]&&r.member===PINS[f].member&&r.member_sha256===PINS[f].member_sha256&&r.pointer===PINS[f].pointer,`${f}: member, hash and pointer pinned`);
    ok(r&&r.schema&&sha(canon(r.schema))===PINS[f].schema_sha256&&r.schema_sha256===PINS[f].schema_sha256,`${f}: the stored schema is exactly the pinned Master schema`);
    o[f+'_family']=(await admin`SELECT pol.valid_definition_family(${f},${SCHEMA[f]}) AS v, pol.valid_definition_family(${f},'0.2-other') AS x`)[0];
    ok(o[f+'_family'].v===true&&o[f+'_family'].x===false,`${f}: exactly its schema version is a valid definition family`);
  }
  const fr=await admin`SELECT pol.definition_family_source('formula_ref') AS s`.then(x=>x[0].s,e=>`${e.code}:${e.message}`);o.formula_ref=fr;
  ok(fr&&fr.status==='MC04_CORRECTION'&&fr.correction==='MC04-METRIC-COVERAGE-SYN-20261211-r1'&&fr.label.includes('not a CP0025 source schema')
    &&fr.member==='cp0025/master/configuration/02_CONFIGURATION_FAMILY_VERSION_CONTRACTS.json'&&fr.pointer==='/records/37',
    '[069] formula_ref: the labelled MC04 correction (the Master report.metric record keeps parameter_schema null)');
  o.unknown=await admin`SELECT pol.definition_family_source('rate_rule_id') AS s`.then(x=>x[0].s,e=>`${e.code}:${e.message}`);ok(o.unknown===null,'an unlisted family has no source');
  o.immutable=(await admin`SELECT provolatile v FROM pg_proc WHERE oid='pol.definition_family_source(text)'::regprocedure`)[0].v;ok(o.immutable==='i','pins are immutable code, not data');
});

await test('HW1-02',async(o,ok)=>{
  const V={TRADE_MEASUREMENT_METHOD:[tradeMethod(),{
      extra:[tradeMethod({x:1}),'unknown_property:x'],missing:[(({unit_id,...d})=>d)(tradeMethod()),'missing:unit_id'],
      kind:[tradeMethod({method_kind:'GUESSED'}),'enum:method_kind'],age:[tradeMethod({max_age_seconds:-1}),'range:max_age_seconds'],
      age_type:[tradeMethod({max_age_seconds:'60'}),'type:max_age_seconds'],bool:[tradeMethod({calibration_required:'yes'}),'type:calibration_required'],
      uuid:[tradeMethod({unit_id:'u-1'}),'format:unit_id'],time:[tradeMethod({valid_from:'tomorrow'}),'format:valid_from'],
      key_len:[tradeMethod({method_key:''}),'length:method_key'],interval:[tradeMethod({valid_to:'2020-01-01T00:00:00Z'}),'interval_rule']}],
    TRADE_SCAN_SCHEME:[tradeScan(),{
      measure_ok:[encodedMeasure(),null],
      price_ok:[tradeScan({mode:'ENCODED_PRICE',prefix:'2',identity_start:1,identity_length:6,value_start:7,value_length:5,value_scale:2,currency:'XTS',measurement_method_ref:uuid()}),null],
      fixed_value:[tradeScan({value_start:7}),'mode_rule:FIXED_PACKAGE'],fixed_currency:[tradeScan({currency:'XTS'}),'mode_rule:FIXED_PACKAGE'],
      measure_missing:[(({measure_uom_id,...d})=>d)(encodedMeasure()),'mode_rule:ENCODED_MEASURE'],measure_currency:[encodedMeasure({currency:'XTS'}),'mode_rule:ENCODED_MEASURE'],
      price_missing:[tradeScan({mode:'ENCODED_PRICE',prefix:'2',identity_start:1,identity_length:6,value_start:7,value_length:5,value_scale:2,currency:'XTS'}),'mode_rule:ENCODED_PRICE'],
      mode:[tradeScan({mode:'PARSE_EXPRESSION'}),'enum:mode'],currency:[encodedMeasure({mode:'ENCODED_PRICE',currency:'xts',measurement_method_ref:uuid()}),'pattern:currency'],
      scale:[encodedMeasure({value_scale:13}),'range:value_scale'],token:[tradeScan({token_length:161}),'range:token_length'],
      overlap:[encodedMeasure({value_start:5}),'slice_rule'],outside:[tradeScan({identity_length:11}),'slice_rule'],prefix_overlap:[tradeScan({identity_start:1,identity_length:10}),'slice_rule'],
      check_digit:[tradeScan({identity_length:11,check_algorithm:'REGISTERED_EXACT_NONE'}),null],
      charset_prefix:[tradeScan({prefix:'2A'}),'charset_rule'],charset_mode:[encodedMeasure({character_set:'EXACT_ASCII',check_algorithm:'REGISTERED_EXACT_NONE'}),'charset_rule'],
      check_charset:[tradeScan({character_set:'EXACT_ASCII'}),'charset_rule'],extra:[tradeScan({expression:'x'}),'unknown_property:expression'],
      interval:[tradeScan({valid_to:'2020-01-01T00:00:00Z'}),'interval_rule']}],
    UNIT_AND_ALIASES:[envelope(unitDoc(uuid(),'kg')),{
      kind:[envelope(unitDoc(uuid(),'kg',{definition_kind:'UNIT_ROLE_AND_PACKAGE'})),'const:definition_kind'],
      precision:[(()=>{const d=envelope(unitDoc(uuid(),'kg'));d.definition.precision=13;return d;})(),'range:definition.precision'],
      dim:[(()=>{const d=envelope(unitDoc(uuid(),'kg'));d.definition.dimension.mass=9;return d;})(),'range:definition.dimension.mass'],
      dim_missing:[(()=>{const d=envelope(unitDoc(uuid(),'kg'));delete d.definition.dimension.time;return d;})(),'missing:definition.dimension.time'],
      def_extra:[(()=>{const d=envelope(unitDoc(uuid(),'kg'));d.definition.factor=1;return d;})(),'unknown_property:definition.factor'],
      def_unit:[(()=>{const d=envelope(unitDoc(uuid(),'kg'));d.definition.unit_id=uuid();return d;})(),'unit_identity_rule'],
      entity:[envelope(unitDoc(uuid(),'kg',{entity_id:uuid()})),'unit_identity_rule'],
      locale:[envelope(unitDoc(uuid(),'kg',{aliases:[{namespace:'s',normalized_key:'k',source_alias:'K',locale_profile:'FR'}]})),'enum:aliases.locale_profile'],
      alias_dup:[envelope(unitDoc(uuid(),'kg',{aliases:[{namespace:'s',normalized_key:'k',source_alias:'K',locale_profile:'EN'},{namespace:'s',normalized_key:'k',source_alias:'KG',locale_profile:'BN'}]})),'alias_ambiguous'],
      aliases_max:[envelope(unitDoc(uuid(),'kg',{aliases:Array.from({length:501},(_,i)=>({namespace:'s',normalized_key:'k'+i,source_alias:'K',locale_profile:'EN'}))})),'length:aliases'],
      digest:[envelope(unitDoc(uuid(),'kg',{})),null],missing_envelope:[unitDoc(uuid(),'kg'),'missing:policy_version_id']}],
    UNIT_ROLE_AND_PACKAGE:[envelope(roleDoc()),{
      role:[envelope(roleDoc({role:'STORAGE'})),'enum:role'],edges_ok:[envelope(roleDoc({edges:[{parent_version_id:uuid(),child_version_id:uuid(),factor:12}]})),null],
      factor:[envelope(roleDoc({edges:[{parent_version_id:uuid(),child_version_id:uuid(),factor:0}]})),'range:edges.factor'],
      self:[(()=>{const v=uuid();return envelope(roleDoc({edges:[{parent_version_id:v,child_version_id:v,factor:2}]}));})(),'edge_rule'],
      cycle:[(()=>{const a=uuid(),b=uuid();return envelope(roleDoc({edges:[{parent_version_id:a,child_version_id:b,factor:2},{parent_version_id:b,child_version_id:a,factor:2}]}));})(),'edge_rule'],
      barcode_half:[envelope(roleDoc({barcode_scheme:'synthetic-ean'})),'barcode_pair_rule'],barcode_both:[envelope(roleDoc({barcode_scheme:'synthetic-ean',barcode_normalized_key:'2000001'})),null],
      entity:[envelope(roleDoc({entity_id:uuid()})),'item_identity_rule'],version:[envelope(roleDoc({expected_subject_version:-1})),'range:expected_subject_version']}]};
  for(const [f,[good,cases]] of Object.entries(V)){
    o[f]={valid:await violation(f,good)};ok(o[f].valid===null,`${f}: the valid document passes`);
    for(const [n,[doc,want]] of Object.entries(cases)){o[f][n]=await violation(f,doc);ok(o[f][n]===want,`${f}.${n}: ${want} (got ${o[f][n]})`);}
  }
  o.unknown_family=await violation('rate_rule_id',{});ok(o.unknown_family==='family_not_admitted','an unlisted family is never validated');
  o.formula=await violation('formula_ref',{});ok(o.formula!=='family_not_admitted'&&o.formula?.startsWith('required:'),'[069] formula_ref is validated by the METRIC_COVERAGE validator (b03-hw5 HW5-01 pins it)');
});

const DUE={TRADE_SCAN_SCHEME:'C81/C84/C169',TRADE_MEASUREMENT_METHOD:'C81/C84/C169',UNIT_AND_ALIASES:'C032',UNIT_ROLE_AND_PACKAGE:'C032'};
// every write point of every family under the live marker: C/301, request, register; nothing written
async function productHolds(o,ok,tag){
  o.marker=(await admin`SELECT sas.live_synthetic_marker() IS NOT NULL AS m`)[0].m;ok(o.marker===true,`${tag}: the live synthetic marker exists`);
  for(const f of FAMILIES){
    const r=await nw(()=>open('req',A,{scope_id:A.R,intent_kind:'RULE_DEFINITION',intent_key:tag+'-'+f,target_key:f,version_key:'x/1',target_digest:sha(tag+f),expires_at:future()},key(tag)));
    const q=await nw(()=>treq('req',A,{family:f,dkey:'x',version:'x/1',schema:SCHEMA[f]??'x.v1',artifact:uuid(),hash:sha('x'),intent:uuid(),key:key(tag+'q')}));
    const g=await nw(()=>treg('req',A,{family:f,approval:uuid(),from:future(),key:key(tag+'g')}));
    o[f]={open:r.out,request:q.out,register:g.out};
    const want='TYPED_FAMILY_CONSUMER_NOT_PROVEN';
    for(const [n,x] of [['C/301',r],['request',q],['register',g]]){
      ok(HELD_KEY(x.out,'RULE_DEFINITION_FAMILY_NOT_ADMITTED')&&x.out.includes(want)&&x.out.includes('s5.2'),`${tag} ${f}: ${n} held (${want})`);
      ok(empty(x.changed),`${tag} ${f}: ${n} wrote nothing`);}
    if(DUE[f])ok(r.out.includes(DUE[f]),`${tag} ${f}: names its due consumer ${DUE[f]}`);
  }
  // [069] formula_ref is admitted (MC04 final ruling TR-03): C/301 opens; a document outside its schema and an unknown approval are refused, nothing written
  {const f='formula_ref';
   const r=await nw(()=>open('req',A,{scope_id:A.R,intent_kind:'RULE_DEFINITION',intent_key:tag+'-'+f,target_key:f,version_key:'x/1',target_digest:sha(tag+f),expires_at:future()},key(tag)));
   const q=await nw(()=>treq('req',A,{family:f,dkey:'x',version:'x/1',schema:'x.v1',artifact:uuid(),hash:sha('x'),intent:uuid(),key:key(tag+'q')}));
   const g=await nw(()=>treg('req',A,{family:f,approval:uuid(),from:future(),key:key(tag+'g')}));
   o[f]={open:r.out,request:q.out,register:g.out};
   ok(r.out==='OK'&&r.changed['ops.evidence_intent']===1,`${tag} ${f}: [069] C/301 opens (RECORDED, no effect)`);
   ok(q.out==='23514:typed_definition_schema_not_selected'&&empty(q.changed),`${tag} ${f}: [069] a request outside its schema refused, nothing written`);
   ok(g.out.startsWith('23514:')&&empty(g.changed),`${tag} ${f}: [069] register without its reviewed request refused, nothing written`);}
  const u=await nw(()=>open('req',A,{scope_id:A.R,intent_kind:'RULE_DEFINITION',intent_key:tag+'-acct',target_key:'account_definition_ref',version_key:'x/1',target_digest:sha('a'),expires_at:future()},key(tag)));
  o.unlisted=u.out;ok(HELD_KEY(u.out,'RULE_DEFINITION_FAMILY_NOT_ADMITTED')&&u.out.includes('known here')&&empty(u.changed),`${tag}: an unlisted family is unknown`);
  o.registered=(await admin`SELECT count(*)::int n FROM pol.registered_definition WHERE family_key=ANY(${[...FAMILIES,'formula_ref']})`)[0].n;
  return o;
}
await test('HW1-03',async(o,ok)=>{await productHolds(o,ok,'ship');ok(o.registered===0,'no typed definition exists');});
// HW1-03T (review round 1, S2): the admission check inside each POL guard, reached without the api producers. Under the live marker the database
// owner inserts a fully typed RegisterRuleDefinition request (pol.require_native_request), and the native writer role c10_definer inserts a
// typed definition row (pol.require_native_definition), for each of the four families: each guard itself refuses 55000
// RULE_DEFINITION_FAMILY_NOT_ADMITTED before its payload / approval checks; nothing written (each attempt also rolls back).
await test('HW1-03T',async(o,ok)=>{
  o.marker=(await admin`SELECT sas.live_synthetic_marker() IS NOT NULL AS m`)[0].m;ok(o.marker===true,'the live synthetic marker exists');
  const guard=f=>`55000:HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: the ${f} family is not admitted (MC04 combined ruling 2026-12-11 s5.2)`;
  for(const f of FAMILIES){
    const payload={family_key:f,definition_key:'guard-'+f.toLowerCase(),version_key:'guard-'+f.toLowerCase()+'/1',schema_version:SCHEMA[f],
      definition_artifact_id:uuid(),definition_hash:sha('guard'+f),evidence_intent_id:uuid()};
    const q=await nw(()=>admin.begin(async tx=>{await tx`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
      VALUES (${uuid()},${A.T},1,now(),now(),${A.R},'RegisterRuleDefinition',${sha(canon(payload))},${tx.json(payload)},${P.req},NULL,'SUBMITTED')`;throw new Error('rollback: request accepted');}));
    o[f]={request:q.out};ok(q.out===guard(f),`${f}: pol.require_native_request refuses the typed request (got ${q.out})`);ok(empty(q.changed),`${f}: request guard wrote nothing`);
    const d=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from)
        VALUES (${uuid()},${A.T},${f},${payload.version_key},${A.R},${SCHEMA[f]},${payload.definition_artifact_id},${payload.definition_hash},${uuid()},now()+interval '1 day')`;
      throw new Error('rollback: definition accepted');}));
    o[f].definition=d.out;ok(d.out===guard(f),`${f}: pol.require_native_definition refuses the native writer (got ${d.out})`);ok(empty(d.changed),`${f}: definition guard wrote nothing`);
  }
});

// ---------------------------------------------------------------- RE-ENTRY REHEARSAL (disposable database; not admission)
let SHIPPED;
await test('HW1-R00',async(o,ok)=>{
  SHIPPED=(await admin`SELECT pg_get_functiondef('pol.typed_definition_admission(text)'::regprocedure) AS d`)[0].d;
  o.shipped_sha256=sha(SHIPPED);
  await admin.unsafe(`CREATE OR REPLACE FUNCTION pol.typed_definition_admission(p_family text) RETURNS text
    LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
      SELECT CASE WHEN p_family IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE') THEN NULL
        WHEN p_family='formula_ref' THEN 'FORMULA_REF_SCHEMA_ABSENT: HW1 rehearsal keeps formula_ref HELD; not formula_version_ref'
        ELSE 'RULE_DEFINITION_FAMILY_NOT_ADMITTED: no typed-definition re-entry for this family' END $$`);
  o.admitted=(await admin`SELECT f, pol.typed_definition_admission(f) IS NULL AS a FROM unnest(${[...FAMILIES,'formula_ref','rate_rule_id']}::text[]) f`).map(r=>[r.f,r.a]);
  ok(o.admitted.filter(r=>r[1]).length===4&&!o.admitted.find(r=>r[0]==='formula_ref')[1],'rehearsal admits exactly the four sourced families');
  o.acl=(await admin`SELECT pg_get_userbyid(proowner) o, proacl::text a FROM pg_proc WHERE oid='pol.typed_definition_admission(text)'::regprocedure`)[0];
  ok(!/(^|[{,])=X\//.test(String(o.acl.a))&&!String(o.acl.a).includes('c10_app_writer'),'the replaced function keeps its definer-only ACL (no PUBLIC, no app role)');
});

await test('HW1-R03',async(o,ok)=>{
  for(const f of FAMILIES){const r=await nw(()=>open('req',A,{scope_id:A.R,intent_kind:'RULE_DEFINITION',intent_key:'open-'+f,target_key:f,version_key:'x/1',target_digest:sha('o'+f),expires_at:future()},key('open')));
    o[f]={out:r.out,changed:r.changed};ok(r.out==='OK'&&r.changed['ops.evidence_intent']===1&&r.changed['ops.command_receipt']===1,`${f}: C/301 opens the intent`);}
  const [c]=await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='OpenEvidenceIntent' AND (effect_refs<>'[]' OR committed_at IS NOT NULL)`;
  ok(c.n===0,'no committed or effect-bearing receipt');
  for(const t of ['formula_ref','account_definition_ref']){const r=await nw(()=>open('req',A,{scope_id:A.R,intent_kind:'RULE_DEFINITION',intent_key:'held-'+t,target_key:t,version_key:'x/1',target_digest:sha(t),expires_at:future()},key('held')));
    o[t]=r.out;ok(HELD_KEY(r.out,'RULE_DEFINITION_FAMILY_NOT_ADMITTED')&&empty(r.changed),`${t}: still held`);}
  ok(o.formula_ref.includes('FORMULA_REF_SCHEMA_ABSENT'),'formula_ref names its blocker');
});

const DEFS={};
const chainTest=(id,family,doc)=>test(id,async(o,ok)=>{
  const before=await H.census();const c=await chain(family,doc());const after=await H.census();
  const d=H.delta(before,after);DEFS[family]=c;
  o.request={required_reviewers:c.q.required_reviewers,replayed:c.q.replayed};o.register={state:c.g.state,replayed:c.g.replayed};
  ok(c.q.required_reviewers===2&&c.q.replayed===false,'request opened on the ordinary route, policy quorum 2');
  ok(c.g.state==='REGISTERED'&&c.g.replayed===false,'registered');
  o.row={family:c.row.family_key,version:c.row.version_key,schema:c.row.schema_version,hash:c.row.definition_hash===c.ev.hash,artifact:c.row.definition_artifact_id===c.ev.artifact};
  ok(c.row.family_key===family&&c.row.version_key===c.version&&c.row.schema_version===SCHEMA[family]&&o.row.hash&&o.row.artifact&&c.row.scope_id===A.R,'one T/315 row, exactly the reviewed family, version, schema and artifact');
  const [rq]=await admin`SELECT payload FROM pol.action_request WHERE id=${c.q.request_id}`;o.payload_keys=Object.keys(rq.payload).sort();
  ok(JSON.stringify(o.payload_keys)===JSON.stringify(['definition_artifact_id','definition_hash','definition_key','evidence_intent_id','family_key','schema_version','version_key']),'typed request payload');
  o.changed=d;
  const allowed=new Set(['ops.evidence_intent','ops.command_receipt','ops.occurrence','aud.audit_record','ops.evidence_artifact','ops.artifact_provenance','ops.artifact_typed_subject',
    'pol.action_request','pol.approval_stage_assignment','pol.review_decision','pol.review_intent_binding','pol.typed_definition_command','pol.registered_definition',
    'iam.scope_decision']);
  o.unexpected=Object.keys(d).filter(k=>!allowed.has(k));ok(o.unexpected.length===0,'only the chain wrote (no grant, effect, consumer)');
  ok(d['pol.registered_definition']===1&&d['pol.typed_definition_command']===2,'one definition and its two command rows');
  o.immutable=await refusal(()=>admin`UPDATE pol.registered_definition SET effective_to=now()+interval '9 days' WHERE id=${c.row.id}`);ok(o.immutable!=='OK','T/315 is immutable');
});
await chainTest('HW1-R04','TRADE_MEASUREMENT_METHOD',()=>tradeMethod());
await chainTest('HW1-R05','TRADE_SCAN_SCHEME',()=>encodedMeasure());
await chainTest('HW1-R06','UNIT_AND_ALIASES',()=>unitDoc(U.kg,'kg'));
await test('HW1-R07',async(o,ok)=>{
  const g=await chain('UNIT_AND_ALIASES',unitDoc(U.g,'g'));
  const pkg=roleDoc({edges:[{parent_version_id:DEFS.UNIT_AND_ALIASES.row?JSON.parse(await bodyOf(DEFS.UNIT_AND_ALIASES.row)).definition.definition_version_id:uuid(),
    child_version_id:JSON.parse(await bodyOf(g.row)).definition.definition_version_id,factor:1000}],barcode_scheme:'synthetic-ean',barcode_normalized_key:'2000001'});
  const c=await chain('UNIT_ROLE_AND_PACKAGE',pkg);DEFS.UNIT_ROLE_AND_PACKAGE=c;
  o.row={family:c.row.family_key,version:c.row.version_key};ok(c.g.state==='REGISTERED'&&c.row.version_key===ITEM+':PURCHASE/1','package definition registered for item:role');
  const bad=roleDoc({role:'SALE',edges:[{parent_version_id:uuid(),child_version_id:uuid(),factor:2}]});
  const ev=await evidence(A,'UNIT_ROLE_AND_PACKAGE',ITEM+':SALE/1',bad);
  o.unregistered_edge=await refusal(()=>treq('req',A,{family:'UNIT_ROLE_AND_PACKAGE',dkey:ITEM+':SALE',version:ITEM+':SALE/1',...ev,key:key('edge')}));
  ok(o.unregistered_edge==='23503:typed_definition_parent_unknown','an edge must join registered UNIT_AND_ALIASES versions');
  // AMBIGUOUS_UNIT_ALIAS: another unit may not take an alias key an applicable unit of the scope already has
  o.alias_ambiguous=await refusal(()=>chain('UNIT_AND_ALIASES',unitDoc(U.pc,'pc',{aliases:[{namespace:'synthetic',normalized_key:'kg-alias',source_alias:'KILO',locale_profile:'ENG_BNG'}]})));
  ok(o.alias_ambiguous==='23514:typed_definition_alias_ambiguous','an alias key of another applicable unit is ambiguous');
});
// review round 1, S3: the cross-unit alias check is serialised per (tenant, family), not only per definition key
await test('HW1-R07R',async(o,ok)=>{
  const mk=async c=>(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${c},'MASS',3::integer) AS id`)[0].id;
  const units={lb:await mk('lb'),oz:await mk('oz')};
  const aliases=[{namespace:'synthetic',normalized_key:'race-alias',source_alias:'RACE',locale_profile:'EN'}];
  const approve=async c=>{const u=units[c],doc=unitDoc(u,c,{aliases}),version=u+'/1';const ev=await evidence(A,'UNIT_AND_ALIASES',version,doc);
    const q=await treq('req',A,{family:'UNIT_AND_ALIASES',dkey:u,version,...ev,key:key('race-q')});
    await review('rev1',A,q.request_id);return (await review('rev2',A,q.request_id)).decision_id;};
  const d1=await approve('lb'),d2=await approve('oz'),from=future(120_000);
  // T1 registers lb and stays open; T2 registers oz with the same alias key while T1 is uncommitted
  let release,registered;const gate=new Promise(r=>release=r),first=new Promise(r=>registered=r);
  const t1=as('req',async tx=>{const r=await tx`SELECT * FROM api.register_method_definition(${S('req')},${A.T}::uuid,${A.R}::uuid,'UNIT_AND_ALIASES',${d1}::uuid,
    ${from}::timestamptz,${null}::timestamptz,${key('race-1')})`.then(one);registered(r);await gate;return r;});
  try{
    await Promise.race([first,t1]);
    let settled=false;const t2=refusal(()=>treg('req',A,{family:'UNIT_AND_ALIASES',approval:d2,from,key:key('race-2')})).then(x=>{settled=true;return x;});
    o.t2_waited=false;
    for(let i=0;i<100&&!settled&&!o.t2_waited;i++){await sleep(100);
      o.t2_waited=(await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n>0;}
    o.t2_settled_before_t1_commit=settled;
    release();o.t1=(await t1).state;o.t2=await t2;
  }finally{release();}
  ok(o.t1==='REGISTERED','the first registration commits');
  ok(o.t2_waited===true&&o.t2_settled_before_t1_commit===false,'the second registration waits for the first');
  ok(o.t2==='23514:typed_definition_alias_ambiguous','the second registration sees the first alias and is refused');
  o.registered=(await admin`SELECT count(*)::int n FROM pol.registered_definition WHERE tenant_id=${A.T} AND family_key='UNIT_AND_ALIASES' AND version_key=ANY(${[units.lb+'/1',units.oz+'/1']})`)[0].n;
  ok(o.registered===1,'exactly one of the two units holds the alias');
});
async function bodyOf(row){const [a]=await admin`SELECT convert_from(object_bytes,'UTF8') b FROM ops.evidence_artifact WHERE tenant_id=${row.tenant_id} AND id=${row.definition_artifact_id}`;return a.b;}

await test('HW1-R08',async(o,ok)=>{
  const doc=tradeMethod(),dk=doc.method_key,v=dk+'/1';const ev=await evidence(A,'TRADE_MEASUREMENT_METHOD',v,doc);
  const base={family:'TRADE_MEASUREMENT_METHOD',dkey:dk,version:v,...ev};
  const R=async(n,o2,who='req',X=A)=>{const r=await nw(()=>treq(who,X,{...base,key:key('neg-'+n),...o2}));o[n]=r.out;
    const extra=Object.keys(r.changed).filter(k=>k!=='iam.scope_decision');ok(extra.length===0,`${n}: nothing written`);return r.out;};
  ok((await R('unlisted',{family:'rate_rule_id',schema:'x.v1'})).startsWith('55000:HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED:'),'unlisted family held');
  ok(HELD_KEY(await R('formula',{family:'formula_ref',schema:'x.v1'}),'RULE_DEFINITION_FAMILY_NOT_ADMITTED')&&o.formula.includes('FORMULA_REF_SCHEMA_ABSENT'),'formula_ref held');
  ok(await R('schema',{schema:'0.2-other'})==='23514:typed_definition_schema_not_selected','schema not selected');
  ok(await R('version',{version:dk+'/x'})==='23514:typed_definition_request_invalid','version key shape');
  const evK=await evidence(A,'TRADE_MEASUREMENT_METHOD','other-key/1',doc);
  ok(await R('dkey',{dkey:'other-key',version:'other-key/1',intent:evK.intent,artifact:evK.artifact})==='23514:typed_definition_key_mismatch','definition key must be the document key');
  const evScan=await evidence(A,'TRADE_SCAN_SCHEME',v,doc);
  ok(await R('intent_family',{intent:evScan.intent,artifact:evScan.artifact})==='23514:typed_definition_evidence_mismatch','intent of another family');
  const ev2=await evidence(A,'TRADE_MEASUREMENT_METHOD',dk+'/2',doc);
  ok(await R('intent_version',{intent:ev2.intent})==='23514:typed_definition_evidence_mismatch','intent of another version');
  ok(await R('hash',{hash:sha('other')})==='23514:typed_definition_evidence_mismatch','digest mismatch');
  // stored bytes always hash to their content_hash (011 CHECK); other bytes under this digest: an artifact of other bytes
  const evAlt=await evidence(A,'TRADE_MEASUREMENT_METHOD',dk+'/3',{...doc,max_age_seconds:7});
  ok(await R('bytes_altered',{artifact:evAlt.artifact})==='23514:typed_definition_evidence_mismatch','artifact bytes differ from the reviewed digest');
  const badDoc=tradeMethod({method_key:dk,method_kind:'GUESSED'});const evBad=await evidence(A,'TRADE_MEASUREMENT_METHOD',v,badDoc);
  ok(await R('body_invalid',{intent:evBad.intent,artifact:evBad.artifact,hash:evBad.hash})==='23514:typed_definition_parameters_invalid: enum:method_kind','document violates the exact schema');
  const scDoc=tradeMethod({method_key:dk,scope_id:uuid()});const evSc=await evidence(A,'TRADE_MEASUREMENT_METHOD',v,scDoc);
  ok(await R('scope',{intent:evSc.intent,artifact:evSc.artifact,hash:evSc.hash})==='23514:typed_definition_scope_mismatch','document scope is the request scope');
  const unDoc=tradeMethod({method_key:dk,unit_id:UB});const evUn=await evidence(A,'TRADE_MEASUREMENT_METHOD',v,unDoc);
  ok(await R('unit_other_tenant',{intent:evUn.intent,artifact:evUn.artifact,hash:evUn.hash})==='23503:typed_definition_parent_unknown','unit of another tenant is unknown here');
  const vDoc=roleDoc({role:'SALE',variant_id:uuid()}),vk=ITEM+':SALE/1';const evV=await evidence(A,'UNIT_ROLE_AND_PACKAGE',vk,vDoc);
  ok(HELD_KEY(await R('variant',{family:'UNIT_ROLE_AND_PACKAGE',dkey:ITEM+':SALE',version:vk,intent:evV.intent,artifact:evV.artifact,hash:evV.hash}),'VARIANT_BRANCH_HELD'),'variant branch held (no variant producer, C032)');
  const sDoc=unitDoc(U.pc,'pc',{supersedes_version_id:uuid()});const evS=await evidence(A,'UNIT_AND_ALIASES',U.pc+'/1',sDoc);
  ok(HELD_KEY(await R('supersede',{family:'UNIT_AND_ALIASES',dkey:U.pc,version:U.pc+'/1',intent:evS.intent,artifact:evS.artifact,hash:evS.hash}),'SUPERSESSION_HELD'),'prospective supersession held');
  const eDoc=unitDoc(U.pc,'pc',{expected_subject_version:1});const evE=await evidence(A,'UNIT_AND_ALIASES',U.pc+'/2',eDoc);
  ok(await R('expected_version',{family:'UNIT_AND_ALIASES',dkey:U.pc,version:U.pc+'/2',intent:evE.intent,artifact:evE.artifact,hash:evE.hash})==='23514:typed_definition_subject_version_stale','expected_subject_version must be the registered count');
  ok((await R('no_grant',{},'op')).startsWith('42501:'),'no RegisterRuleDefinition grant');
  ok((await R('other_tenant',{},'bown')).startsWith('42501:'),'another tenant member');
  const until=new Date(Math.ceil((Date.now()+DAY)/1000)*1000);
  const first=await treq('req',A,{...base,until,key:'hw1-replay-'+H.run});const again=await treq('req',A,{...base,until,key:'hw1-replay-'+H.run});
  o.replay={same:first.request_id===again.request_id,replayed:again.replayed};ok(o.replay.same&&o.replay.replayed===true,'replay returns the same request');
  o.replay_other=await refusal(()=>treq('req',A,{...base,until:new Date(Date.now()+2*DAY),key:'hw1-replay-'+H.run}));ok(o.replay_other==='23505:idempotency_key_reused_with_different_payload','same key, other payload');
  DEFS.pending={request:first.request_id,base};
});

await test('HW1-R09',async(o,ok)=>{
  const p=DEFS.pending,f='TRADE_MEASUREMENT_METHOD',doc=JSON.parse(await bodyOf({tenant_id:A.T,definition_artifact_id:p.base.artifact}));
  o.before_approval=await refusal(()=>treg('req',A,{family:f,approval:uuid(),from:doc.valid_from,key:key('reg-0')}));ok(o.before_approval==='23514:review_request_unknown','no approval yet');
  o.self_review=await refusal(()=>review('req',A,p.request));ok(o.self_review.startsWith('42501:')||o.self_review.startsWith('23514:'),'the requester cannot review');
  await review('rev1',A,p.request);const d=await review('rev2',A,p.request);
  o.not_requester=await refusal(()=>treg('rev1',A,{family:f,approval:d.decision_id,from:doc.valid_from,key:key('reg-1')}));ok(o.not_requester.startsWith('42501:'),'only the requester registers');
  o.wrong_family=await refusal(()=>treg('req',A,{family:'TRADE_SCAN_SCHEME',approval:d.decision_id,from:doc.valid_from,key:key('reg-2')}));ok(o.wrong_family==='23514:review_request_unknown','approval of another family');
  o.interval=await refusal(()=>treg('req',A,{family:f,approval:d.decision_id,from:future(600_000),key:key('reg-3')}));ok(o.interval==='23514:typed_definition_effective_window_invalid','the interval is the reviewed valid_from / valid_to');
  const g=await treg('req',A,{family:f,approval:d.decision_id,from:doc.valid_from,key:'hw1-reg-replay-'+H.run});ok(g.state==='REGISTERED','registered');
  const g2=await treg('req',A,{family:f,approval:d.decision_id,from:doc.valid_from,key:'hw1-reg-replay-'+H.run});o.replay={same:g2.definition_id===g.definition_id,replayed:g2.replayed};ok(o.replay.same&&g2.replayed===true,'replay');
  o.reused=await refusal(()=>treg('req',A,{family:f,approval:d.decision_id,from:doc.valid_from,key:key('reg-4')}));ok(o.reused==='23505:approval_already_consumed','approval reused');
  // a second version of the same method whose interval overlaps the first
  const doc2={...doc,max_age_seconds:60},v2=doc.method_key+'/2';const ev=await evidence(A,f,v2,doc2);
  const q=await treq('req',A,{family:f,dkey:doc.method_key,version:v2,...ev,key:key('ov')});await review('rev1',A,q.request_id);const d2=await review('rev2',A,q.request_id);
  o.overlap=await refusal(()=>treg('req',A,{family:f,approval:d2.decision_id,from:doc2.valid_from,key:key('reg-5')}));ok(o.overlap==='23514:typed_definition_overlaps_an_applicable_version','overlap refused');
});

await test('HW1-R10',async(o,ok)=>{
  const c=DEFS.TRADE_MEASUREMENT_METHOD;
  o.owner_definition=await refusal(()=>admin.begin(async tx=>{await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from)
    VALUES (${uuid()},${A.T},'TRADE_MEASUREMENT_METHOD','bypass/1',${A.R},${SCHEMA.TRADE_MEASUREMENT_METHOD},${c.row.definition_artifact_id},${c.row.definition_hash},${c.d.decision_id},now()+interval '1 day')`;throw new Error('rollback');}));
  ok(o.owner_definition==='42501:typed_definition_requires_the_native_writer','owner insert of a typed definition refused');
  o.owner_request=await refusal(()=>admin.begin(async tx=>{await tx`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${A.R},'RegisterRuleDefinition',${sha('x')},${tx.json({family_key:'UNIT_AND_ALIASES',definition_hash:sha('x')})},${P.req},NULL,'SUBMITTED')`;throw new Error('rollback');}));
  ok(o.owner_request.startsWith('23514:a typed definition RegisterRuleDefinition request requires exactly its typed payload'),'typed request without its payload refused');
  o.formula_request=await refusal(()=>admin.begin(async tx=>{await tx`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${A.R},'RegisterRuleDefinition',${sha('x')},${tx.json({family_key:'formula_ref',definition_hash:sha('x')})},${P.req},NULL,'SUBMITTED')`;throw new Error('rollback');}));
  ok(HELD_KEY(o.formula_request,'RULE_DEFINITION_FAMILY_NOT_ADMITTED'),'[069] formula_ref is a typed family: the rehearsal admission keeps it HELD at the request guard');
});

await test('HW1-R11',async(o,ok)=>{
  const q=async s=>(await admin.unsafe(s))[0].n;
  o.effects=await q(`SELECT (SELECT count(*) FROM ops.committed_effect_slot)+(SELECT count(*) FROM ops.effect_binding)+(SELECT count(*) FROM ops.configuration_consumption_effect) AS n`);
  ok(Number(o.effects)===0,'no effect slot, binding or consumption effect');
  o.scheme_bound=await q(`SELECT count(*) AS n FROM mdm.barcode_alias WHERE scheme_definition_id IS NOT NULL`);ok(Number(o.scheme_bound)===0,'no barcode bound to a scheme definition (no consumer)');
  o.grants=await q(`SELECT count(*) AS n FROM iam.authority_grant WHERE action_key IN ('RegisterBarcode','CaptureOccurrence','CommitOrder','PublishConversion') AND tenant_id='${A.T}'`);
  ok(Number(o.grants)===0,'no grant for any consumer action');
  o.registered=(await admin`SELECT family_key,count(*)::int n FROM pol.registered_definition WHERE tenant_id=${A.T} AND family_key=ANY(${FAMILIES}) GROUP BY 1 ORDER BY 1`).map(r=>[r.family_key,r.n]);
  ok(JSON.stringify(o.registered)===JSON.stringify([['TRADE_MEASUREMENT_METHOD',2],['TRADE_SCAN_SCHEME',1],['UNIT_AND_ALIASES',3],['UNIT_ROLE_AND_PACKAGE',1]]),'exactly the definitions of this run');
});

await test('HW1-12',async(o,ok)=>{
  o.k1=(await admin`SELECT subject_kind,handler,handler_migration,state FROM iam.grantable_action WHERE action_key='RegisterRuleDefinition'`)[0];
  o.k5=(await admin`SELECT work_class,handlers,handler_migration FROM sas.action_work_class WHERE action_key='RegisterRuleDefinition'`)[0];
  ok(o.k5&&JSON.stringify([...o.k5.handlers].sort())===JSON.stringify(['register_method_definition','request_method_definition']),'K-5 handlers unchanged (the overloads share them)');
  o.c299=(await admin`SELECT state FROM iam.grantable_action WHERE action_key='RegisterEvidenceArtifact'`)[0]?.state;ok(o.c299==='HELD','C/299 stays K-1 HELD');
  o.c299_refusal=await refusal(()=>as('req',tx=>tx`SELECT * FROM api.register_evidence_artifact(${S('req')},${A.T}::uuid,${tx.json({scope_id:A.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:uuid(),expected_content_hash:sha('c')})}::jsonb,${key('c299')})`));
  // HW4 (068, MC04 E-3): the RULE_DEFINITION pair has a separately versioned synthetic-only schema; an incomplete request is invalid. The
  // original pair stays K-1 HELD; the capability pairs keep the 058 hold.
  ok(o.c299_refusal==='23514:evidence_artifact_request_invalid','C/299 RULE_DEFINITION pair: an incomplete request is invalid (HW4 synthetic-only pair)');
  o.c299_capability=await refusal(()=>as('req',tx=>tx`SELECT * FROM api.register_evidence_artifact(${S('req')},${A.T}::uuid,${tx.json({scope_id:A.R,kind:'CAPABILITY_SCHEMA',subject_kind:'CAPABILITY_BLUEPRINT',subject_id:uuid(),expected_content_hash:sha('c')})}::jsonb,${key('c299c')})`));
  ok(HELD_KEY(o.c299_capability,'EVIDENCE_PAIR_NOT_ADMITTED')&&o.c299_capability.includes('0.24r original pair'),'C/299 capability pair refusal unchanged');
  // the canonical K-5 census (tests/b02-configuration-engine-postgres.mjs): every api function that calls resource admission is a handler
  const rows=await admin`SELECT handlers FROM sas.action_work_class`;
  o.unregistered=(await admin`SELECT DISTINCT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='api' AND (p.prosrc ~* 'resource_admission"?[[:space:]]*[(]'
        OR p.oid IN (SELECT d.objid FROM pg_depend d JOIN pg_proc r ON r.oid=d.refobjid JOIN pg_namespace rn ON rn.oid=r.pronamespace
                     WHERE d.classid='pg_proc'::regclass AND rn.nspname='sas' AND r.proname='resource_admission')) ORDER BY 1`)
    .map(r=>r.proname).filter(f=>f!=='resource_mode_status'&&!rows.some(r=>r.handlers.includes(f)));
  ok(o.unregistered.length===0,'every admitting api function is a K-5 handler');
  o.overloads=(await admin`SELECT p.oid::regprocedure::text f, pg_get_userbyid(p.proowner) o, p.prosecdef d FROM pg_proc p WHERE p.proname IN ('request_method_definition','register_method_definition') ORDER BY 1`);
  ok(o.overloads.length===4&&o.overloads.every(r=>r.o==='c10_definer'&&r.d),'four producer signatures, all definer-owned');
});

await test('HW1-13',async(o,ok)=>{
  await admin.unsafe(SHIPPED);
  o.restored=sha((await admin`SELECT pg_get_functiondef('pol.typed_definition_admission(text)'::regprocedure) AS d`)[0].d)===sha(SHIPPED);ok(o.restored,'the shipped admission function is back');
  await productHolds(o,ok,'restored');
  o.fn=(await admin`SELECT provolatile v, prosecdef d, pg_get_userbyid(proowner) o, has_function_privilege('c10_app_writer',oid,'EXECUTE') app, has_function_privilege('c10_definer',oid,'EXECUTE') def
    FROM pg_proc WHERE oid='pol.typed_definition_admission(text)'::regprocedure`)[0];
  ok(o.fn.v==='i'&&o.fn.app===false&&o.fn.def===true,'immutable, executable only by the definer');
  o.due=(await admin`SELECT f, pol.typed_definition_admission(f) AS why FROM unnest(${[...FAMILIES,'formula_ref']}::text[]) f`).map(r=>[r.f,r.why]);
  ok(o.due.every(([f,w])=>f==='formula_ref'?w===null:typeof w==='string'&&w.includes('re-entry')),'every held family carries its re-entry; [069] formula_ref admitted');
});
}catch(e){H.OUT.fatal={status:'FAIL',observed:{error:`${e.code}:${e.message}`,stack:String(e.stack).split('\n').slice(0,4)}};}
await finish('b03_hw1_postgres');
