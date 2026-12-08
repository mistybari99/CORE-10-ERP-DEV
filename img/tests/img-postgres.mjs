// IMG protected boundary — PostgreSQL acceptance suite, R2 (img/ workstream; SYNTHETIC data only; no network; local socket only).
// Run through img/tests/run.py (pinned image of tests/postgres.py, migrations 001-056, then img/sql/*.sql unless --without-img).
// Usage: node img/tests/img-postgres.mjs local <socketDir> <database>
// Prints ONE JSON document: {summary:{total,pass,fail}, setup, tests:{ID:{title, ok, failed[], observed}}}. Exit 1 when any test fails.
//
// R2 applies MC04 Part B (2026-12-08 16:08; img/sources/mc04/MC04_2026-12-08_PART_B.md). What it proves:
//   IMG-H1 provider-signed subject binding: HELD before a key is pinned; an unbound or other subject is refused after
//   IMG-00 structure: Master columns kept; FORCE RLS on every img table; no PUBLIC/app privilege; definer-owned writers; registry rows
//   IMG-01 baseline (MC-IMG-01/02/03): exact BUSINESS scope; canonical custodian source manifest; ONE uniform refusal for every source
//          outcome; rebaseline setting both directions (relaxation only after independent review, tightening by a second person)
//   IMG-02 scope binding (MC-IMG-04): propose -> certify by ANOTHER person -> append-only chain; one live chain per scope
//   IMG-03 parity (MC-IMG-05/06): OPEN under a certified binding; truthful RecordParityEvidence; FAIL retained; exact release environment;
//          recorder separation both directions; a mandatory 049 separation floor is never relaxed by SELF_ALLOWED
//   IMG-04 ProposeBridge (MC-IMG-07/08/09): registry HELD, so the writer is HELD for every caller before any protected read (no scoped
//          protected request lifecycle and no versioned release parity manifest are admitted); its preconditions (whole opened set, gate;
//          ALL_RECORDED = diagnostic only) are proven on the private helper; nothing is written; no root request path
//   IMG-05 minimized protected read (MC-IMG-11 single protected adapter): exact grant + certified binding; HELD markers
//   IMG-11 protected settings (MC-IMG-13, Part B3): four versioned settings, proposal/apply, CAS, reason, receipts, audit; any relaxation
//          only through an independent POL review of the exact old/new value, scope, digest and version; no unreviewed relaxation path
//   IMG-06 tenant isolation, no copy, uniform refusal across tenants, probe rate guard (B09 exit; R-IMG-2)
//   IMG-07 revocation: everything protected HELD again; the correction chain continues
//   IMG-08 immutability, including a direct INSERT/UPDATE by a session that SET ROLE c10_definer (R-IMG-1)
//   IMG-09 receipts (MC-IMG-10): closed dispatch, one configuration receipt per writer call, dispatch = action, server-assigned snapshot
//          ids, closed member schemas, minimized generic receipts, hash-chained audit
//   IMG-10 IMG_BRIDGE stays HELD (MC-IMG-12)
//   IMG-12 no generic surface reaches img (MC-IMG-11): resolver, support, snapshots, views, publications, helpers
//   IMG-13 typed, versioned command schemas and reconciled counts (MC-IMG-15)
import {createHash,generateKeyPairSync,randomUUID as uuid} from 'node:crypto';
import postgres from 'postgres';
import {SignJWT,importJWK} from 'jose';
import {seedPlan,world,DAY} from '../../tests/lib-settings-flow.mjs';
import {makeFixtures} from '../../tests/lib-pg-fixtures.mjs';
import {supportHarness} from '../../tests/b02-synthetic-harness.mjs';
import {createApprovalSettingsService} from '../../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../../src/restricted-runtime-postgres.ts';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database){console.error('usage: node img/tests/img-postgres.mjs local <socketDir> <database>');process.exit(2);}
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const run=uuid().slice(0,8),W='c10_img_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});

const S=k=>'synthetic-'+k;const one=r=>r[0];const live=()=>new Date(Date.now()-20);
const sha=s=>createHash('sha256').update(s).digest('hex');
const fmt=e=>e?.code?`${e.code}:${e.message}`:String(e?.message??e);
const refusal=async f=>{try{await f();return 'ACCEPTED';}catch(e){return fmt(e);}};
const starts=(v,p)=>typeof v==='string'&&v.startsWith(p);
let nk=0;const key=t=>`img-${t}-${++nk}`;

// ---------------------------------------------------------------- results
const results={};let pass=0,fail=0;const setup={ok:true,steps:{},notes:[]};
async function test(id,title,f){
  const o={},checks=[];const ok=(c,m)=>checks.push([!!c,m]);
  try{if(!setup.ok)throw new Error('setup failed: '+setup.error);await f(o,ok);}catch(e){checks.push([false,'threw '+fmt(e)]);}
  const good=checks.length>0&&checks.every(c=>c[0]);good?pass++:fail++;
  results[id]={title,ok:good,checks:checks.length,failed:checks.filter(c=>!c[0]).map(c=>c[1]),observed:o};
}
const step=async(n,f)=>{if(!setup.ok)return;try{const v=await f();setup.steps[n]='ok';return v;}catch(e){setup.ok=false;setup.error=`${n}: ${fmt(e)}`;setup.steps[n]='ERR '+fmt(e);}};

// ---------------------------------------------------------------- H1 binding (none until a SYNTHETIC ES256 key is pinned)
let signKey=null;const ISS='https://synthetic-idp.invalid/auth/v1',AUD='authenticated',KID='img-'+run;
const token=async k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience(AUD).setSubject(S(k))
  .setIssuedAt().setExpirationTime('5m').sign(signKey);
const as=(k,f,conn=w)=>conn.begin(async tx=>{if(signKey)await tx`SELECT * FROM api.bind_subject(${await token(k)})`;return f(tx);});

// ---------------------------------------------------------------- world (SYNTHETIC)
const NAMES=['maker','owner','req','sign','rev1','rev2','publisher','adopter','cust','cert','tester','setter','setter2','reader2','plain','owner2','intruder','prober'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));const PLAN=uuid(),PROFILE=uuid();
const ENV='SYNTH-PARITY';const ctx={};
let A,X,B1s,B2s,BXs,POLV,REL1,REL2,RELX,EV={};

await step('principals',()=>seedPlan(admin,P,PLAN));
await step('tenant_a',async()=>{A=await world(admin,P,PLAN,'img-a',NAMES.filter(n=>!['maker','owner2','intruder','prober'].includes(n)));});
await step('tenant_x',async()=>{X=await world(admin,P,PLAN,'img-x',['owner2','intruder','prober']);});
await step('profile',async()=>{
  for(const a of ['ProvisionLegalEntity','ProvisionBusiness'])await A.grant('owner',a);
  for(const a of ['ProvisionLegalEntity','ProvisionBusiness'])await X.grant('owner2',a);
  await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'synthetic-img-'+run},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'c'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{profile_key:'synthetic-img-'+run,required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
});
const provision=async(who,Z,tag,name)=>{
  const e=one(await w`SELECT * FROM api.provision_legal_entity(${S(who)},${Z.T}::uuid,${Z.R}::uuid,'Synthetic Legal Name','XTS','XJ-SYNTH',NULL,${'img-e-'+tag},${live()}::timestamptz,NULL)`);
  const b=one(await w`SELECT * FROM api.provision_business(${S(who)},${Z.T}::uuid,${Z.R}::uuid,${e.entity_id}::uuid,${name},${PROFILE}::uuid,'EN','XTS','UTC',${'img-b-'+tag},${live()}::timestamptz)`);
  return b;};
await step('businesses',async()=>{
  const b1=await provision('owner',A,'b1','Synthetic Sweets One');B1s=b1.business_scope_id;ctx.B1=b1.business_id;
  const b2=one(await w`SELECT * FROM api.provision_business(${S('owner')},${A.T}::uuid,${A.R}::uuid,
     ${(await admin`SELECT entity_id FROM iam.scope_registry WHERE id=${B1s}`)[0].entity_id}::uuid,'Synthetic Sweets Two',${PROFILE}::uuid,'EN','XTS','UTC','img-b-b2',${live()}::timestamptz)`);
  B2s=b2.business_scope_id;
  const bx=await provision('owner2',X,'bx','Synthetic Other Tenant Shop');BXs=bx.business_scope_id;
});
// native review route at the tenant root (quorum 2; the Owner configures it: here a SYNTHETIC fixture policy). It reviews the RELAXATION of a
// protected setting (Part B3). ProposeBridge is NOT registered at the root: its root request path is closed (MC-IMG-07).
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;const tok=k=>'sub:synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
const {seedEvidence}=makeFixtures(admin,P.maker);
await step('route_policy',async()=>{const HH=supportHarness({admin,rt,service,seedEvidence,tok,P,A});POLV=(await HH.routePolicy({quorum:2})).policyVersionId;
  await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:'ConfigureImgProtectedSetting',subjectKind:'NONMONETARY'});});
const IMG_ACTIONS=['RegisterBaselineEvidence','ProposeProtectedScopeBinding','CertifyProtectedScopeBinding','RevokeProtectedScopeBinding','OpenParityCase',
  'RecordParityEvidence','ProposeBridge','ProposeImgProtectedSetting','ConfigureImgProtectedSetting','ReadProtectedImg'];
const known=async a=>(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE action_key=${a}`)[0].n===1;
const grantAt=async(Z,who,action,scope)=>{if(IMG_ACTIONS.includes(action)&&!(await known(action))){setup.notes.push('no registry row: '+action);return;}
  return admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${Z.T},1,${Z.vf},${Z.vf},${Z.m[who]},${action},${scope},NULL,NULL,${Z.vf},NULL,NULL,'ALLOW')`;};
const IMG_WRITE_ACTIONS=IMG_ACTIONS.filter(a=>!['ProposeBridge','ReadProtectedImg'].includes(a));
await step('grants',async()=>{
  for(const a of ['RegisterBaselineEvidence','ProposeProtectedScopeBinding','CertifyProtectedScopeBinding','OpenParityCase','ProposeBridge','ReadProtectedImg'])await grantAt(A,'cust',a,B1s);
  for(const a of ['CertifyProtectedScopeBinding','RevokeProtectedScopeBinding','RecordParityEvidence','ReadProtectedImg'])await grantAt(A,'cert',a,B1s);
  await grantAt(A,'tester','RecordEvidence',A.R);await grantAt(A,'tester','RecordParityEvidence',B1s);await grantAt(A,'tester','ReadProtectedImg',B1s);
  for(const a of ['ProposeImgProtectedSetting','ConfigureImgProtectedSetting'])for(const k of ['setter','setter2'])await grantAt(A,k,a,B1s);
  await grantAt(A,'setter','ConfigureImgProtectedSetting',A.R);await grantAt(A,'setter','ReviewAction',A.R);   // request + adopt at the root; self-review attempt
  await grantAt(A,'setter2','ConfigureImgProtectedSetting',A.R);
  await grantAt(A,'reader2','ReadProtectedImg',B2s);
  for(const a of IMG_ACTIONS)await grantAt(A,'owner',a,A.R);                                          // root grants never reach a protected scope
  for(const a of IMG_ACTIONS)await grantAt(X,'intruder',a,BXs);
  await grantAt(X,'intruder','RecordEvidence',X.R);await grantAt(X,'prober','RegisterBaselineEvidence',BXs);
});
// canonical custodian source manifest (MC-IMG-02): the stored baseline artifact IS this text; its bytes are hashed by ops.evidence_artifact
const SRC=(legacy,ref,sh)=>`img.source_manifest.v1\nlegacy_key=${legacy}\nsource_ref=${ref}\nsource_sha=${sh}\n`;
const SHA1=sha('synthetic legacy source one '+run),SHA2=sha('synthetic legacy source two '+run),SHA3=sha('synthetic legacy source three '+run);
const SHAX=sha('synthetic other tenant source '+run),SHAP=sha('synthetic prober source '+run);
const LEGACY='legacy:img-shop-01',SOURCE_REF='custodian:img-vault/legacy-01',SOURCE_REF2='custodian:img-vault/legacy-01-r2',SOURCE_REF3='custodian:img-vault/legacy-01-r3';
await step('evidence',async()=>{
  const at=new Date(Date.now()-3600_000);const seed=async(Z,k,body)=>seedEvidence(Z.T,Z.R,at,{key:'img-'+k+'-'+run,body});
  EV.base1=await seed(A,'base1',SRC(LEGACY,SOURCE_REF,SHA1));
  EV.base2=await seed(A,'base2',SRC(LEGACY,SOURCE_REF2,SHA2));
  EV.base3=await seed(A,'base3',SRC(LEGACY,SOURCE_REF3,SHA3));
  EV.notCanonical=await seed(A,'not-canonical','{"synthetic":"not a source manifest"}');
  EV.ownerApproval=await seed(A,'owner-approval','{"synthetic":"owner approval of protected scope"}');
  EV.mapping=await seed(A,'mapping','{"synthetic":"legacy to core10 mapping"}');
  EV.rollback=await seed(A,'rollback','{"synthetic":"rollback plan"}');
  EV.rep1=await seed(A,'rep1','{"synthetic":"parity report sales ledger PASS"}');
  EV.rep2=await seed(A,'rep2','{"synthetic":"parity report stock ledger FAIL"}');
  EV.rep3=await seed(A,'rep3','{"synthetic":"parity report cash ledger PASS"}');
  EV.rep4=await seed(A,'rep4','{"synthetic":"parity report floor case PASS"}');
  EV.baseX=await seed(X,'basex',SRC(LEGACY,'custodian:x-vault/own-01',SHAX));
  EV.copyX=await seed(X,'copyx',SRC(LEGACY,SOURCE_REF,SHA1));                              // the same bytes as tenant A's baseline
  EV.probeX=await seed(X,'probex',SRC('legacy:probe','custodian:x-vault/probe',SHA1));     // claims tenant A's source digest
  EV.junkX=await seed(X,'junkx','{"synthetic":"prober junk"}');
  EV.proberOk=await seed(X,'prober-ok',SRC('legacy:prober','custodian:x-vault/prober',SHAP));
});
await step('releases',async()=>{
  const at=new Date(Date.now()-1800_000);REL1=uuid();REL2=uuid();RELX=uuid();
  for(const [id,T,k] of [[REL1,A.T,'cand-1'],[REL2,A.T,'cand-2'],[RELX,X.T,'cand-x']])
    await admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
      VALUES (${id},${T},1,${at},${at},${k},${sha('repo-'+k)},${sha('commit-'+k).slice(0,40)},${sha('build-'+k)},${ENV})`;
});

// ---------------------------------------------------------------- API wrappers (restricted LOGIN role; every call binds its subject)
const regIn=(tx,who,o)=>tx`SELECT * FROM api.img_register_baseline_evidence(${S(who)},${o.T??A.T}::uuid,${o.scope??B1s}::uuid,${o.legacy??LEGACY},
  ${o.ref??SOURCE_REF},${o.sha??SHA1},${(o.ev??EV.base1).artifact}::uuid,${o.hash??(o.ev??EV.base1).hash},${o.key??key('rb')})`.then(one);
const reg=(who,o={})=>as(who,tx=>regIn(tx,who,o));
const proposeBinding=(who,o={})=>as(who,tx=>tx`SELECT * FROM api.img_propose_scope_binding(${S(who)},${o.T??A.T}::uuid,${o.scope??B1s}::uuid,${o.manifest}::uuid,
  ${(o.ev??EV.ownerApproval).artifact}::uuid,${o.digest??(o.ev??EV.ownerApproval).hash},${o.pol??POLV}::uuid,${o.from??live()}::timestamptz,${o.to??null}::timestamptz,
  ${o.key??key('pb')})`.then(one));
const certify=(who,binding,o={})=>as(who,tx=>tx`SELECT * FROM api.img_certify_scope_binding(${S(who)},${o.T??A.T}::uuid,${binding}::uuid,${o.reason??'synthetic certification'},${o.key??key('cb')})`.then(one));
const revoke=(who,binding,o={})=>as(who,tx=>tx`SELECT * FROM api.img_revoke_scope_binding(${S(who)},${o.T??A.T}::uuid,${binding}::uuid,${o.reason??'synthetic revocation'},${o.key??key('rv')})`.then(one));
const openCase=(who,o)=>as(who,tx=>tx`SELECT * FROM api.img_open_parity_case(${S(who)},${o.T??A.T}::uuid,${o.scope??B1s}::uuid,${o.manifest}::uuid,${o.release??REL1}::uuid,
  ${o.test},${o.key??key('oc')})`.then(one));
const recordEvidence=(who,o)=>as(who,tx=>tx`SELECT * FROM api.record_evidence(${S(who)},${o.T??A.T}::uuid,${o.R??A.R}::uuid,'aud.release_identity',${o.release??REL1}::uuid,
  ${ENV},${o.ev.hash},${o.test},${o.result},${o.ev.artifact}::uuid,${key('re')})`.then(one));
const recordParity=(who,o)=>as(who,tx=>tx`SELECT * FROM api.img_record_parity_evidence(${S(who)},${o.T??A.T}::uuid,${o.case}::uuid,${o.v??1}::bigint,${o.receipt}::uuid,
  ${o.hash},${o.result},${o.key??key('rp')})`.then(one));
const readStatus=(who,o={})=>as(who,tx=>tx`SELECT api.img_read_protected_status(${S(who)},${o.T??A.T}::uuid,${o.scope??B1s}::uuid) AS s`.then(r=>r[0].s));
const proposeBridge=(who,o)=>as(who,tx=>tx`SELECT * FROM api.img_propose_bridge(${S(who)},${o.T??A.T}::uuid,${o.scope??B1s}::uuid,${o.manifest}::uuid,
  ${o.mapping??EV.mapping.artifact}::uuid,${o.rollback??EV.rollback.artifact}::uuid,${o.release??REL1}::uuid,${o.cases}::uuid[],${o.key??key('br')})`.then(one));
// protected settings (Part B3): proposal, then apply. A relaxation is applied only by adopting an independently reviewed root request whose
// requested payload is exactly the proposal's change payload; a tightening is applied directly (by a second person while second_reviewer=REQUIRED).
const proposeSetting=(who,o)=>as(who,tx=>tx`SELECT * FROM api.img_propose_protected_setting(${S(who)},${A.T}::uuid,${o.scope??B1s}::uuid,${o.k},${o.v},${o.seq}::bigint,
  ${o.reason??'synthetic owner setting change'},${o.key??key('ps')})`.then(one));
const reqInfo=async id=>(await admin`SELECT r.version::int v, r.payload_hash::text h, r.state, s.id stage, s.stage_key sk,
    coalesce(s.genesis_route_id,s.policy_version_id) route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id)
    WHERE r.id=${id} ORDER BY s.stage_order LIMIT 1`)[0];
const applySetting=async(who,o)=>{const i=o.request?await reqInfo(o.request):null;
  return as(who,tx=>tx`SELECT * FROM api.img_configure_protected_setting(${S(who)},${A.T}::uuid,${o.proposal}::uuid,${o.seq}::bigint,${o.request??null}::uuid,
    ${o.v??i?.v??null}::bigint,${o.h??i?.h??null},${o.key??key('as')})`.then(one));};
const requestAction=(who,action,payload,o={})=>as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${A.T}::uuid,${A.R}::uuid,${action},${payload}::jsonb,
  'synthetic independent review of a protected setting relaxation',${[]}::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${o.key??key('ra')})`.then(one));
const review=async(who,id,decision='APPROVE')=>{const i=await reqInfo(id);return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${id}::uuid,${decision},
  'synthetic independent review',${[]}::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rw')})`.then(one));};
const relax=async o=>{const p=await proposeSetting('setter',o);const rq=await requestAction('setter','ConfigureImgProtectedSetting',p.change_payload);
  await review('rev1',rq.request_id);await review('rev2',rq.request_id);
  return {p,rq,a:await applySetting('setter',{proposal:p.proposal_id,seq:o.seq,request:rq.request_id})};};
const tighten=async o=>{const p=await proposeSetting('setter',o);return {p,a:await applySetting(o.applier??'setter2',{proposal:p.proposal_id,seq:o.seq})};};

const TABLES=['img.protected_baseline_manifest','img.protected_scope_binding','img.parity_case','img.bridge_proposal','img.bridge_parity_binding',
  'img.protected_configuration_receipt','img.protected_configuration_source_member','img.protected_setting','img.protected_setting_proposal',
  'img.protected_source_refusal'];
const census=async(T)=>{const o={};if(!setup.ok)return o;
  for(const t of [...TABLES,'ops.command_receipt','aud.audit_record','iam.scope_decision']){
    if(!(await admin`SELECT to_regclass(${t}) IS NOT NULL e`)[0].e)continue;
    o[t]=(await admin.unsafe(`SELECT count(*)::int n FROM ${t}`+(T?` WHERE tenant_id='${T}'`:'')))[0].n;}return o;};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const diff=(a,b)=>Object.fromEntries(Object.keys(b).filter(k=>a[k]!==b[k]).map(k=>[k,b[k]-(a[k]??0)]));
const uniform=r=>r&&r.outcome==='REFUSED'&&r.refusal_code==='PROTECTED_SOURCE_NOT_ADMITTED'&&r.manifest_id===null&&r.command_receipt_id===null
  &&r.configuration_receipt_id===null&&r.audit_seq===null&&r.replayed===false;
const shape=r=>JSON.stringify(r);

// ================================================================= IMG-H1 (before a provider key is pinned) ================================
await test('IMG-H1a','IMG writers are HELD until provider-signed subject binding is configured (H1)',async(o,ok)=>{
  const a=await census();
  o.register=await refusal(()=>regIn(w,'cust',{key:'h1-reg'}));
  o.read=await refusal(()=>w`SELECT api.img_read_protected_status(${S('cust')},${A.T}::uuid,${B1s}::uuid)`);
  o.changed=!same(a,await census());
  ok(o.register==='55000:HELD: provider-signed subject binding is not configured','register HELD');
  ok(o.read==='55000:HELD: provider-signed subject binding is not configured','read HELD');ok(!o.changed,'nothing written');
});
await step('pin_key',async()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});const j=publicKey.export({format:'jwk'});
  await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y) VALUES (${ISS},${AUD},${KID},'ES256',${Buffer.from(j.x,'base64url')},${Buffer.from(j.y,'base64url')})`;
  signKey=await importJWK({...privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
});
await test('IMG-H1b','after the key is pinned: an unbound call and a call bound to another subject are refused',async(o,ok)=>{
  const a=await census();
  o.unbound=await refusal(()=>w.begin(tx=>regIn(tx,'cust',{key:'h1-unbound'})));
  o.other_subject=await refusal(()=>w.begin(async tx=>{await tx`SELECT * FROM api.bind_subject(${await token('plain')})`;return regIn(tx,'cust',{key:'h1-other'});}));
  o.changed=!same(a,await census());
  ok(o.unbound==='42501:subject is not verified in this transaction','unbound refused');
  ok(o.other_subject==='42501:subject is not verified in this transaction','other subject refused');ok(!o.changed,'nothing written');
});

// ================================================================= IMG-00 structure ========================================================
const MASTER_COLUMNS={'img.bridge_proposal':['id','tenant_id','version','created_at','updated_at','manifest_id','mapping_artifact_id','rollback_ref','approval_ref','state','rollback_ref_kind','approval_ref_kind'],
  'img.parity_case':['id','tenant_id','version','created_at','updated_at','manifest_id','test_key','artifact_hash','result','state'],
  'img.protected_baseline_manifest':['id','tenant_id','version','created_at','updated_at','source_ref','source_sha','artifact_hash','legacy_key','state'],
  'img.protected_scope_binding':['id','tenant_id','scope_id','business_id','baseline_manifest_id','owner_approval_digest','restricted_policy_version_id','valid_from','valid_to','binding_state'],
  'img.bridge_parity_binding':['id','tenant_id','bridge_proposal_id','parity_case_id','baseline_manifest_id','test_receipt_id','result_artifact_digest','mapping_digest','rollback_digest'],
  'img.protected_configuration_receipt':['id','tenant_id','scope_id','command_receipt_id','protected_binding_id','baseline_manifest_id','custodian_decision_id','dispatch_key','decision_ordinal','source_manifest_digest','postcondition_digest'],
  'img.protected_configuration_source_member':['id','tenant_id','receipt_id','member_ordinal','source_kind','role','observed_version_digest','projection_digest','projection_schema_key','observed_at','effective_at','source_snapshot_ref','snapshot_provenance_id','img_protected_baseline_manifest_id','img_parity_case_id','img_bridge_proposal_id','img_bridge_parity_binding_id','img_protected_scope_binding_id']};
const API={'api.img_register_baseline_evidence(text,uuid,uuid,text,text,text,uuid,text,text)':'WRITER',
  'api.img_propose_scope_binding(text,uuid,uuid,uuid,uuid,text,uuid,timestamptz,timestamptz,text)':'WRITER',
  'api.img_certify_scope_binding(text,uuid,uuid,text,text)':'WRITER','api.img_revoke_scope_binding(text,uuid,uuid,text,text)':'WRITER',
  'api.img_open_parity_case(text,uuid,uuid,uuid,uuid,text,text)':'WRITER','api.img_record_parity_evidence(text,uuid,uuid,bigint,uuid,text,text,text)':'WRITER',
  'api.img_propose_protected_setting(text,uuid,uuid,text,text,bigint,text,text)':'WRITER',
  'api.img_configure_protected_setting(text,uuid,uuid,bigint,uuid,bigint,text,text)':'WRITER',
  'api.img_propose_bridge(text,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],text)':'WRITER_HELD',
  'api.img_read_protected_status(text,uuid,uuid)':'READ','api.img_request_bridge_activation(text,uuid,uuid,text)':'STUB_HELD'};
await test('IMG-00','structure: Master columns kept, FORCE RLS, no application privilege, definer-owned writers, registry rows',async(o,ok)=>{
  o.missing_master_columns={};
  for(const [t,cols] of Object.entries(MASTER_COLUMNS)){const [s,n]=t.split('.');
    const have=(await admin`SELECT array_agg(column_name::text) c FROM information_schema.columns WHERE table_schema=${s} AND table_name=${n}`)[0].c??[];
    const miss=cols.filter(c=>!have.includes(c));if(miss.length)o.missing_master_columns[t]=miss;}
  o.rls=(await admin`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='img' AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity`)[0].n;
  o.tables=(await admin`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='img' AND c.relkind='r'`)[0].n;
  o.app_privileges=(await admin`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace, unnest(ARRAY['c10_app_writer','c10_app_reader']) r,
    unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE s.nspname='img' AND c.relkind='r' AND has_table_privilege(r,c.oid,p)`)[0].n;
  o.public_privileges=(await admin`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace, aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
    WHERE s.nspname='img' AND a.grantee=0`)[0].n;
  o.writers=(await admin`SELECT count(*)::int n FROM unnest(${Object.keys(API)}::text[]) f JOIN pg_proc p ON p.oid=to_regprocedure(f)
    WHERE p.prosecdef AND p.proowner='c10_definer'::regrole AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
      AND has_function_privilege('c10_app_writer',p.oid,'EXECUTE') AND NOT has_function_privilege('public',p.oid,'EXECUTE')`)[0].n;
  o.api_img_functions=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api' AND p.proname LIKE 'img\\_%'`)[0].n;
  o.old_unreviewed_setting_writer=(await admin`SELECT to_regprocedure('api.img_configure_protected_setting(text,uuid,uuid,text,text,bigint,text,text)') IS NOT NULL e`)[0].e;
  o.registry=(await admin`SELECT action_key||':'||state r FROM iam.grantable_action WHERE action_key=ANY(${IMG_ACTIONS}) AND subject_kind='NONMONETARY' AND NOT first_owner_default
    ORDER BY action_key`).map(x=>x.r);
  o.work_class=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key=ANY(${IMG_ACTIONS}) AND work_class='MANDATORY'`)[0].n;
  ok(Object.keys(o.missing_master_columns).length===0,'every Master column kept');ok(o.tables===11&&o.rls===11,'11 img tables, all FORCE RLS');
  ok(o.app_privileges===0,'no app table privilege');ok(o.public_privileges===0,'no PUBLIC privilege');
  ok(o.writers===Object.keys(API).length&&o.api_img_functions===Object.keys(API).length,'exactly the 11 api.img_* functions: definer-owned, pinned, app-executable only');
  ok(o.old_unreviewed_setting_writer===false,'R1 unreviewed setting writer removed');
  ok(o.registry.length===10&&o.registry.filter(r=>r.endsWith(':SUPPORTED')).length===9&&o.registry.includes('ProposeBridge:HELD'),'10 registry rows: 9 SUPPORTED + ProposeBridge HELD');
  ok(o.work_class===10,'10 work-class rows');
});

// ================================================================= IMG-01 baseline manifest ================================================
await test('IMG-01','RegisterBaselineEvidence: exact BUSINESS scope, canonical custodian source, uniform refusal, rebaseline setting both directions',async(o,ok)=>{
  const a=await census();
  o.root_grant_at_business=await refusal(()=>reg('owner',{key:'r1'}));
  o.root_scope=await refusal(()=>reg('owner',{scope:A.R,key:'r2'}));
  o.other_business_scope=await refusal(()=>reg('cust',{scope:B2s,key:'r3'}));
  o.no_grant=await refusal(()=>reg('plain',{key:'r4'}));
  o.bad_sha=await refusal(()=>reg('cust',{sha:'XYZ',key:'r5'}));
  o.credential_ref=await refusal(()=>reg('cust',{ref:'https://user:pw@legacy.invalid/export',key:'r6'}));
  o.exceptions_wrote=!same(a,await census());
  // every source outcome is ONE uniform refusal (MC-IMG-02): nothing tells a caller why, or whether the source exists anywhere
  const b=await census();
  const u1=await reg('cust',{ref:'vault/legacy-01',key:'u1'});                       // not a canonical custodian source identity
  const u2=await reg('cust',{hash:sha('not the artifact'),key:'u2'});                 // no stored artifact with this hash
  const u3=await reg('cust',{ev:EV.notCanonical,key:'u3'});                           // artifact is not the canonical source manifest
  const u4=await reg('cust',{sha:SHA2,key:'u4'});                                     // declared digest is not the one the manifest states
  o.uniform=[u1,u2,u3,u4].map(uniform);o.same_shape=new Set([u1,u2,u3,u4].map(shape)).size===1;o.refusal_shape=u1;
  o.refusal_writes=diff(b,await census());
  const r=await reg('cust',{key:'base-1'});ctx.M1=r.manifest_id;o.created=r;
  const row=(await admin`SELECT state,version::int,scope_id,registered_by,artifact_id,command_receipt_id,source_sha::text,source_ref FROM img.protected_baseline_manifest WHERE id=${r.manifest_id}`)[0];
  o.row=row;
  const rp=await reg('cust',{key:'base-1'});o.replay={same:rp.manifest_id===r.manifest_id,replayed:rp.replayed};
  o.key_reuse=await refusal(()=>reg('cust',{key:'base-1',legacy:'legacy:other'}));
  o.rebaseline_default=await refusal(()=>reg('cust',{sha:SHA2,ref:SOURCE_REF2,ev:EV.base2,key:'base-2a'}));
  o.cust_proposes_setting=await refusal(()=>proposeSetting('cust',{k:'baseline.rebaseline',v:'ALLOWED',seq:0}));
  // relaxation without independent review is refused; with it, applied
  const pr=await proposeSetting('setter',{k:'baseline.rebaseline',v:'ALLOWED',seq:0});o.proposal={direction:pr.direction,old:pr.change_payload?.old_value,new:pr.change_payload?.new_value};
  o.unreviewed_relaxation=await refusal(()=>applySetting('setter',{proposal:pr.proposal_id,seq:0}));
  const rq=await requestAction('setter','ConfigureImgProtectedSetting',pr.change_payload);await review('rev1',rq.request_id);await review('rev2',rq.request_id);
  o.allow=await applySetting('setter',{proposal:pr.proposal_id,seq:0,request:rq.request_id});
  o.stale_seq=await refusal(()=>proposeSetting('setter',{k:'baseline.rebaseline',v:'BLOCKED',seq:0}));
  const r2=await reg('cust',{sha:SHA2,ref:SOURCE_REF2,ev:EV.base2,key:'base-2b'});ctx.M2=r2.manifest_id;o.rebaseline_allowed=r2.outcome;
  // tightening: second person required by default (protected_setting.second_reviewer = REQUIRED)
  const pt=await proposeSetting('setter',{k:'baseline.rebaseline',v:'BLOCKED',seq:1});o.tighten_direction=pt.direction;
  o.tighten_self=await refusal(()=>applySetting('setter',{proposal:pt.proposal_id,seq:1}));
  o.block=await applySetting('setter2',{proposal:pt.proposal_id,seq:1});
  o.rebaseline_blocked_again=await refusal(()=>reg('cust',{sha:SHA3,ref:SOURCE_REF3,ev:EV.base3,key:'base-3'}));
  ok(o.root_grant_at_business==='42501:authority held','root grant does not reach the protected scope');
  ok(o.root_scope==='23514:protected_scope_must_be_business','tenant root is not a protected scope');
  ok(o.other_business_scope==='42501:authority held','grant is exact-scope');ok(o.no_grant==='42501:authority held','no grant refused');
  ok(o.bad_sha==='23514:baseline_request_invalid'&&o.credential_ref==='23514:baseline_request_invalid','malformed input refused');ok(!o.exceptions_wrote,'exceptions wrote nothing');
  ok(o.uniform.every(Boolean)&&o.same_shape,'four different source outcomes, one identical uniform refusal');
  ok(same(o.refusal_writes,{'img.protected_source_refusal':4,'aud.audit_record':4,'iam.scope_decision':4}),'a refusal records only the attempt (for the probe guard) and its audit');
  ok(r.outcome==='BASELINED'&&row&&row.state==='BASELINED'&&row.version===1&&row.scope_id===B1s&&row.registered_by===P.cust&&row.artifact_id===EV.base1.artifact
     &&row.source_sha===SHA1&&row.source_ref===SOURCE_REF,'manifest row truthful');
  ok(r.replayed===false&&o.replay.same&&o.replay.replayed===true,'replay returns the same manifest');
  ok(o.key_reuse==='23505:idempotency_key_reused_with_different_payload','key reuse refused');
  ok(starts(o.rebaseline_default,'23514:rebaseline_blocked_by_setting'),'rebaseline BLOCKED by default');
  ok(o.cust_proposes_setting==='42501:authority held','custodian cannot propose settings');
  ok(o.proposal.direction==='RELAX'&&o.proposal.old==='BLOCKED'&&o.proposal.new==='ALLOWED','proposal names the exact old and new value');
  ok(o.unreviewed_relaxation==='42501:relaxation_requires_independent_review','no relaxation without independent review');
  ok(o.allow?.value==='ALLOWED'&&Number(o.allow?.seq)===1,'reviewed relaxation applied');ok(o.stale_seq==='40001:stale_expected_version','stale setting seq refused');
  ok(o.rebaseline_allowed==='BASELINED','rebaseline when ALLOWED: a new immutable manifest');
  ok(o.tighten_direction==='TIGHTEN'&&o.tighten_self==='42501:second_reviewer_required','tightening needs a second person by default');
  ok(o.block?.value==='BLOCKED'&&Number(o.block?.seq)===2,'setting -> BLOCKED by another person (other direction)');
  ok(starts(o.rebaseline_blocked_again,'23514:rebaseline_blocked_by_setting'),'BLOCKED again');
});

// ================================================================= IMG-02 protected scope binding ==========================================
await test('IMG-02','scope binding: propose, certify only by another person, append-only chain, one live chain per scope',async(o,ok)=>{
  const a=await census();
  o.policy_not_in_force=await refusal(()=>proposeBinding('cust',{manifest:ctx.M1,pol:uuid()}));
  o.digest_not_artifact=await refusal(()=>proposeBinding('cust',{manifest:ctx.M1,digest:sha('x')}));
  o.manifest_other_scope=await refusal(()=>proposeBinding('cust',{manifest:uuid()}));
  o.past_valid_from=await refusal(()=>proposeBinding('cust',{manifest:ctx.M1,from:new Date(Date.now()-3600_000)}));
  o.refusals_wrote=!same(a,await census());
  const pb=await proposeBinding('cust',{manifest:ctx.M1});ctx.PB1=pb.binding_id;o.proposed=pb;
  o.business=(await admin`SELECT business_id FROM img.protected_scope_binding WHERE id=${pb.binding_id}`)[0].business_id===ctx.B1;
  o.read_before_certified=await refusal(()=>readStatus('cust'));
  o.open_before_certified=await refusal(()=>openCase('cust',{manifest:ctx.M1,test:'parity.early'}));
  o.second_live=await refusal(()=>proposeBinding('cust',{manifest:ctx.M2}));
  o.self_certify=await refusal(()=>certify('cust',pb.binding_id));
  o.no_grant_certify=await refusal(()=>certify('plain',pb.binding_id));
  o.unknown_binding=await refusal(()=>certify('cert',uuid()));
  const c=await certify('cert',pb.binding_id);ctx.CB1=c.binding_id;o.certified=c;
  o.certify_not_head=await refusal(()=>certify('cert',pb.binding_id));
  o.chain=(await admin`SELECT binding_state,previous_binding_id,actor_id FROM img.protected_scope_binding WHERE scope_id=${B1s} ORDER BY created_at`);
  ok(o.policy_not_in_force==='23514:restricted_policy_version_not_in_force','policy version must be in force');
  ok(o.digest_not_artifact==='23503:owner_approval_artifact_not_found','owner approval digest must be a stored artifact');
  ok(o.manifest_other_scope==='23503:baseline_manifest_not_found_in_scope','manifest must be of this scope');
  ok(o.past_valid_from==='23514:effective_time_not_live','no backdated binding');ok(!o.refusals_wrote,'refusals wrote nothing');
  ok(pb.binding_state==='PROPOSED'&&o.business,'PROPOSED bound to the scope business');
  ok(starts(o.read_before_certified,'55000:HELD: PROTECTED_SCOPE_NOT_CERTIFIED')&&starts(o.open_before_certified,'55000:HELD: PROTECTED_SCOPE_NOT_CERTIFIED'),'HELD until certified');
  ok(starts(o.second_live,'23505:protected_scope_binding_already_live'),'one live chain per scope');
  ok(o.self_certify==='42501:certifier_must_be_another_person','proposer cannot certify');ok(o.no_grant_certify==='42501:authority held','certify needs the grant');
  ok(o.unknown_binding==='42501:authority held','unknown binding discloses nothing');
  ok(c.binding_state==='CERTIFIED','certified by another person');ok(starts(o.certify_not_head,'40001:scope_binding_not_head'),'only the chain head moves');
  ok(o.chain.length===2&&o.chain[0].binding_state==='PROPOSED'&&o.chain[1].binding_state==='CERTIFIED'&&o.chain[1].previous_binding_id===ctx.PB1
     &&o.chain[0].actor_id===P.cust&&o.chain[1].actor_id===P.cert,'append-only chain, proposal row unchanged');
});

// ================================================================= IMG-03 parity cases ====================================================
await test('IMG-03','parity: OPEN under a certified binding, truthful RecordParityEvidence, FAIL retained, separation both ways, mandatory floor',async(o,ok)=>{
  const c1=await openCase('cust',{manifest:ctx.M1,test:'parity.sales-ledger'});ctx.C1=c1.parity_case_id;
  const c2=await openCase('cust',{manifest:ctx.M1,test:'parity.stock-ledger'});ctx.C2=c2.parity_case_id;
  const c3=await openCase('cust',{manifest:ctx.M1,test:'parity.cash-ledger'});ctx.C3=c3.parity_case_id;
  o.opened=[c1,c2,c3].map(c=>`${c.state}:${c.version}`);
  o.duplicate=await refusal(()=>openCase('cust',{manifest:ctx.M1,test:'parity.sales-ledger'}));
  o.unknown_release=await refusal(()=>openCase('cust',{manifest:ctx.M1,release:uuid(),test:'parity.x'}));
  o.other_manifest=await refusal(()=>openCase('cust',{manifest:ctx.M2,test:'parity.y'}));
  o.env=(await admin`SELECT environment FROM img.parity_case WHERE id=${ctx.C1}`)[0].environment;
  const t1=await recordEvidence('tester',{ev:EV.rep1,test:'parity.sales-ledger',result:'PASS'});
  const t1wrongRel=await recordEvidence('tester',{ev:EV.rep1,test:'parity.sales-ledger',result:'PASS',release:REL2});
  const t2=await recordEvidence('tester',{ev:EV.rep2,test:'parity.stock-ledger',result:'FAIL'});
  const a=await census();
  o.lie_result=await refusal(()=>recordParity('cert',{case:ctx.C1,receipt:t1.command_receipt_id,hash:EV.rep1.hash,result:'FAIL'}));
  o.lie_hash=await refusal(()=>recordParity('cert',{case:ctx.C1,receipt:t1.command_receipt_id,hash:EV.rep2.hash,result:'PASS'}));
  o.other_test=await refusal(()=>recordParity('cert',{case:ctx.C1,receipt:t2.command_receipt_id,hash:EV.rep2.hash,result:'FAIL'}));
  o.other_release=await refusal(()=>recordParity('cert',{case:ctx.C1,receipt:t1wrongRel.command_receipt_id,hash:EV.rep1.hash,result:'PASS'}));
  o.no_receipt=await refusal(()=>recordParity('cert',{case:ctx.C1,receipt:uuid(),hash:EV.rep1.hash,result:'PASS'}));
  o.not_run=await refusal(()=>recordParity('cert',{case:ctx.C1,receipt:t1.command_receipt_id,hash:EV.rep1.hash,result:'NOT_RUN'}));
  o.self_record=await refusal(()=>recordParity('tester',{case:ctx.C1,receipt:t1.command_receipt_id,hash:EV.rep1.hash,result:'PASS'}));
  o.stale=await refusal(()=>recordParity('cert',{case:ctx.C1,v:2,receipt:t1.command_receipt_id,hash:EV.rep1.hash,result:'PASS'}));
  o.refusals_wrote=!same(a,await census());
  const r1=await recordParity('cert',{case:ctx.C1,receipt:t1.command_receipt_id,hash:EV.rep1.hash,result:'PASS',key:'rp-c1'});o.recorded_c1=r1;
  o.replay=(await recordParity('cert',{case:ctx.C1,receipt:t1.command_receipt_id,hash:EV.rep1.hash,result:'PASS',key:'rp-c1'})).replayed;
  o.again=await refusal(()=>recordParity('cert',{case:ctx.C1,v:2,receipt:t1.command_receipt_id,hash:EV.rep1.hash,result:'PASS'}));
  const r2=await recordParity('cert',{case:ctx.C2,receipt:t2.command_receipt_id,hash:EV.rep2.hash,result:'FAIL'});o.recorded_c2=r2;
  o.self_allowed=(await relax({k:'parity.recorder_separation',v:'SELF_ALLOWED',seq:0})).a;
  const t3=await recordEvidence('tester',{ev:EV.rep3,test:'parity.cash-ledger',result:'PASS'});
  const r3=await recordParity('tester',{case:ctx.C3,receipt:t3.command_receipt_id,hash:EV.rep3.hash,result:'PASS'});o.recorded_c3_by_self=r3;
  // a deployment-owned 049 separation floor for IMG parity recording overrides SELF_ALLOWED (a mandatory rule is never a setting)
  const c4=await openCase('cust',{manifest:ctx.M1,release:REL2,test:'parity.floor'});ctx.C4=c4.parity_case_id;
  await admin`INSERT INTO aud.verification_work_kind (work_kind,mandatory_separation,basis) VALUES ('IMG_PARITY_RECORDING',true,'synthetic deployment floor (fixture)')`;
  const t4=await recordEvidence('tester',{ev:EV.rep4,test:'parity.floor',result:'PASS',release:REL2});
  o.self_under_floor=await refusal(()=>recordParity('tester',{case:ctx.C4,receipt:t4.command_receipt_id,hash:EV.rep4.hash,result:'PASS'}));
  o.back_to_another=(await tighten({k:'parity.recorder_separation',v:'ANOTHER_PERSON',seq:1})).a;
  o.row_c1=(await admin`SELECT state,result,version::int,test_receipt_id,evidence_receipt_id IS NOT NULL ev,recorded_by,artifact_hash FROM img.parity_case WHERE id=${ctx.C1}`)[0];
  o.owner_update=await refusal(()=>admin`UPDATE img.parity_case SET result='PASS' WHERE id=${ctx.C2}`);
  o.app_update=await refusal(()=>w`UPDATE img.parity_case SET result='PASS' WHERE id=${ctx.C2}`);
  o.c2_after=(await admin`SELECT result FROM img.parity_case WHERE id=${ctx.C2}`)[0].result;
  o.unique_with_env=(await admin`SELECT count(*)::int n FROM pg_constraint WHERE conrelid='img.parity_case'::regclass AND contype='u'
    AND pg_get_constraintdef(oid)='UNIQUE (tenant_id, manifest_id, candidate_release_id, environment, test_key)'`)[0].n;
  ok(o.opened.every(s=>s==='OPEN:1'),'three OPEN cases at version 1');ok(starts(o.duplicate,'23505:parity_case_already_open'),'one case per test');
  ok(o.unknown_release==='23503:candidate_release_not_found','release must exist in the tenant');
  ok(starts(o.other_manifest,'55000:HELD: PROTECTED_SCOPE_NOT_CERTIFIED'),'only the certified manifest');
  ok(o.env===ENV&&o.unique_with_env===1,'exact canonical environment identity is part of the case key (MC-IMG-06)');
  for(const k of ['lie_result','lie_hash','other_test','other_release'])ok(starts(o[k],'23514:parity_evidence_not_truthful'),k+' refused (truthful only)');
  ok(o.no_receipt==='23503:test_receipt_not_found','receipt must exist');ok(starts(o.not_run,'55000:HELD: PARITY_RESULT_WITHOUT_EVIDENCE'),'NOT_RUN has no evidence: HELD');
  ok(starts(o.self_record,'42501:parity_recorder_must_be_another_person'),'separation by default');ok(o.stale==='40001:stale_expected_version','stale version refused');
  ok(!o.refusals_wrote,'refusals wrote nothing');
  ok(r1.state==='RECORDED'&&r1.result==='PASS'&&Number(r1.version)===2&&o.replay===true,'C1 RECORDED PASS, replay');
  ok(o.again==='23514:parity_case_already_recorded','RECORDED is final');ok(r2.result==='FAIL'&&r2.state==='RECORDED','FAIL is retained, not hidden');
  ok(o.self_allowed?.value==='SELF_ALLOWED'&&r3.state==='RECORDED','reviewed SELF_ALLOWED lets the tester record a native test receipt');
  ok(starts(o.self_under_floor,'42501:parity_recorder_must_be_another_person'),'mandatory separation floor wins over SELF_ALLOWED');
  ok(o.back_to_another?.value==='ANOTHER_PERSON','setting back (other direction)');
  ok(o.row_c1.state==='RECORDED'&&o.row_c1.test_receipt_id===t1.command_receipt_id&&o.row_c1.ev&&o.row_c1.recorded_by===P.cert&&o.row_c1.artifact_hash===EV.rep1.hash,'C1 row bound to its receipt');
  ok(starts(o.owner_update,'23514:img.parity_case is protected immutable evidence'),'owner cannot edit');ok(starts(o.app_update,'42501:permission denied'),'app role cannot edit');
  ok(o.c2_after==='FAIL','FAIL still FAIL');
});

// ================================================================= IMG-04 ProposeBridge ===================================================
await test('IMG-04','ProposeBridge HELD before any protected read (registry HELD; MC-IMG-07/09); preconditions proven; ALL_RECORDED diagnostic only',async(o,ok)=>{
  // the HELD registry row makes the action unresolvable for everyone (048/051: a HELD action is never granted nor resolved), so the writer
  // reads nothing protected: it validates its typed input, then HELD. A direct grant row (inserted by the fixture) does not help.
  const ALL=[ctx.C1,ctx.C2,ctx.C3];const a=await census();
  o.cust=await refusal(()=>proposeBridge('cust',{manifest:ctx.M1,cases:ALL}));
  o.plain=await refusal(()=>proposeBridge('plain',{manifest:ctx.M1,cases:ALL}));
  o.intruder=await refusal(()=>proposeBridge('intruder',{T:X.T,scope:BXs,manifest:ctx.M1,cases:ALL}));
  o.same_mapping_rollback=await refusal(()=>proposeBridge('cust',{manifest:ctx.M1,cases:ALL,rollback:EV.mapping.artifact}));
  o.held_wrote=diff(a,await census());
  // the preconditions the writer will run at re-entry are a private definer helper, proven here (no application surface)
  const pre=async(o2)=>{try{return JSON.stringify(await admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    return (await tx`SELECT img._bridge_preconditions(${A.T}::uuid,${B1s}::uuid,${ctx.M1}::uuid,${EV.mapping.artifact}::uuid,${EV.rollback.artifact}::uuid,
      ${REL1}::uuid,${o2.cases}::uuid[]) r`)[0].r;}));}catch(e){return fmt(e);}};
  o.cherry_pick=await pre({cases:[ctx.C1,ctx.C3]});
  o.other_release_case=await pre({cases:[...ALL,ctx.C4]});
  o.gate_default=await pre({cases:ALL});
  o.gate_all_recorded=(await relax({k:'bridge.parity_gate',v:'ALL_RECORDED',seq:0})).a;
  o.diagnostic=JSON.parse(await pre({cases:ALL}));
  o.held_after_relax=await refusal(()=>proposeBridge('cust',{manifest:ctx.M1,cases:ALL}));
  o.app_helper=await refusal(()=>w`SELECT img._bridge_preconditions(${A.T}::uuid,${B1s}::uuid,${ctx.M1}::uuid,${EV.mapping.artifact}::uuid,${EV.rollback.artifact}::uuid,${REL1}::uuid,${ALL}::uuid[])`);
  o.bridge_rows=(await admin`SELECT (SELECT count(*) FROM img.bridge_proposal)::int+(SELECT count(*) FROM img.bridge_parity_binding)::int n`)[0].n;
  o.root_bridge_requests=(await admin`SELECT count(*)::int n FROM pol.action_request WHERE action_key='ProposeBridge'`)[0].n;
  o.root_subject_registered=(await admin`SELECT count(*)::int n FROM pol.action_subject_kind WHERE action_key='ProposeBridge'`)[0].n;
  o.gate_back=(await tighten({k:'bridge.parity_gate',v:'ALL_PASS',seq:1})).a;
  o.checks=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='img.bridge_proposal'::regclass AND contype='c'`).map(x=>x.d).join(' | ');
  const held=v=>starts(v,'55000:HELD: PROPOSE_BRIDGE_HELD')&&v.includes('MC-IMG-07')&&v.includes('MC-IMG-09');
  ok(held(o.cust)&&held(o.plain)&&held(o.intruder),'every caller HELD (granted, ungranted, other tenant): one answer, nothing protected read');
  ok(o.same_mapping_rollback==='23514:bridge_request_invalid','typed input validated first (discloses nothing)');
  ok(same(o.held_wrote,{}),'HELD wrote nothing (not even an authority decision)');
  ok(starts(o.cherry_pick,'23514:parity_case_set_incomplete'),'precondition: no cherry-picked parity set');
  ok(o.other_release_case==='23503:parity_case_not_in_manifest_release','precondition: every case of this manifest and release');
  ok(starts(o.gate_default,'23514:parity_gate_not_met'),'precondition: ALL_PASS gate by default (C2 is FAIL)');
  ok(o.gate_all_recorded?.value==='ALL_RECORDED','gate relaxed to ALL_RECORDED only after independent review');
  ok(o.diagnostic?.parity_gate==='ALL_RECORDED'&&o.diagnostic?.diagnostic===true&&o.diagnostic?.activation_eligible===false&&o.diagnostic?.state==='PROPOSED','ALL_RECORDED: a diagnostic PROPOSED record only, never activation eligible');
  ok(held(o.held_after_relax),'still HELD after the relaxation');ok(starts(o.app_helper,'42501:permission denied'),'helper not callable by the application');
  ok(o.bridge_rows===0,'no bridge proposal exists');
  ok(o.root_bridge_requests===0&&o.root_subject_registered===0,'no root ProposeBridge request path (no protected ids at the root)');
  ok(o.gate_back?.value==='ALL_PASS','gate back to ALL_PASS (other direction, second person)');
  ok(o.checks.includes("approval_ref_kind = 'pol.review_decision'")&&o.checks.includes("rollback_evidence_status = 'CANDIDATE_ONLY'")
     &&o.checks.includes('diagnostic = (parity_gate = \'ALL_RECORDED\'::text)')&&o.checks.includes('NOT activation_eligible'),'structure: review decision only, rollback candidate only, ALL_RECORDED diagnostic, never eligible');
});

// ================================================================= IMG-05 minimized protected read ========================================
await test('IMG-05','protected read: exact grant + certified binding; minimized; root, other scope and plain members refused; HELD markers',async(o,ok)=>{
  const s=await readStatus('cust');
  o.status={manifest:s.manifest?.id,cases:s.parity_cases?.length,bridges:s.bridge_proposals?.length,lane:s.img_bridge_lane,eligible:s.activation_eligible,
    propose_bridge:s.propose_bridge,required_set:s.parity_required_set,rollback:s.rollback_evidence,rec:s.rec_backup_restore,settings:s.settings};
  o.no_source_ref=!JSON.stringify(s).includes(SOURCE_REF)&&!('source_ref' in (s.manifest??{}));
  o.root_owner=await refusal(()=>readStatus('owner'));
  o.root_scope=await refusal(()=>readStatus('owner',{scope:A.R}));
  o.other_scope_reader=await refusal(()=>readStatus('reader2'));
  o.other_scope_own=await refusal(()=>readStatus('reader2',{scope:B2s}));
  o.plain=await refusal(()=>readStatus('plain'));
  o.read_is_attributed=(await admin`SELECT count(*)::int n FROM iam.scope_decision WHERE scope_id=${B1s} AND action_key='ReadProtectedImg' AND principal_id=${P.cust}`)[0].n;
  const st=o.status.settings??{};
  ok(o.status.manifest===ctx.M1&&o.status.cases===4&&o.status.bridges===0,'status of the certified manifest');
  ok(o.status.lane==='HELD'&&o.status.eligible===false&&o.status.propose_bridge==='HELD'&&o.status.required_set==='HELD'
     &&o.status.rollback==='CANDIDATE_ONLY'&&o.status.rec==='HELD','HELD markers: lane, ProposeBridge, required set, REC; rollback candidate only');
  ok(st['baseline.rebaseline']?.value==='BLOCKED'&&st['parity.recorder_separation']?.value==='ANOTHER_PERSON'&&st['bridge.parity_gate']?.value==='ALL_PASS'
     &&st['protected_setting.second_reviewer']?.value==='REQUIRED'&&Number(st['baseline.rebaseline']?.seq)===2&&Number(st['protected_setting.second_reviewer']?.seq)===0,'four versioned settings');
  ok(o.no_source_ref,'no source_ref exposed');
  ok(o.root_owner==='42501:authority held','root grants do not read protected data');ok(starts(o.root_scope,'55000:HELD: PROTECTED_SCOPE_NOT_CERTIFIED'),'root scope has no protected binding');
  ok(o.other_scope_reader==='42501:authority held','other-scope grant refused');ok(starts(o.other_scope_own,'55000:HELD: PROTECTED_SCOPE_NOT_CERTIFIED'),'uncertified scope HELD');
  ok(o.plain==='42501:authority held','plain member refused');ok(o.read_is_attributed>=1,'every read is an authority decision');
});

// ================================================================= IMG-11 protected settings (Part B3) ====================================
await test('IMG-11','protected settings: four versioned keys, proposal/apply, CAS, independent review of every relaxation, second reviewer both ways',async(o,ok)=>{
  o.defaults=(await admin`SELECT k||'='||img.setting_default(k) d FROM unnest(ARRAY['baseline.rebaseline','parity.recorder_separation','bridge.parity_gate',
    'protected_setting.second_reviewer']) k`).map(x=>x.d);
  o.unknown_key=await refusal(()=>proposeSetting('setter',{k:'img.bridge',v:'ON',seq:0}));
  o.bad_value=await refusal(()=>proposeSetting('setter',{k:'protected_setting.second_reviewer',v:'NEVER',seq:0}));
  o.unchanged=await refusal(()=>proposeSetting('setter',{k:'protected_setting.second_reviewer',v:'REQUIRED',seq:0}));
  o.stale=await refusal(()=>proposeSetting('setter',{k:'protected_setting.second_reviewer',v:'NOT_REQUIRED_FOR_NON_SAFETY_CHANGE',seq:5}));
  o.no_reason=await refusal(()=>proposeSetting('setter',{k:'protected_setting.second_reviewer',v:'NOT_REQUIRED_FOR_NON_SAFETY_CHANGE',seq:0,reason:' '}));
  const p=await proposeSetting('setter',{k:'protected_setting.second_reviewer',v:'NOT_REQUIRED_FOR_NON_SAFETY_CHANGE',seq:0});
  o.payload_keys=Object.keys(p.change_payload??{}).sort();o.digest_ok=p.change_digest===(await admin`SELECT api._payload_hash(${p.change_payload}::jsonb) h`)[0].h;
  o.direction=p.direction;
  o.unreviewed=await refusal(()=>applySetting('setter',{proposal:p.proposal_id,seq:0}));
  o.unreviewed_by_other=await refusal(()=>applySetting('setter2',{proposal:p.proposal_id,seq:0}));
  // a request whose payload is not exactly the proposal's change payload is never adopted
  const bad=await requestAction('setter','ConfigureImgProtectedSetting',{...p.change_payload,new_value:'REQUIRED'});
  await review('rev1',bad.request_id);await review('rev2',bad.request_id);
  o.payload_mismatch=await refusal(()=>applySetting('setter',{proposal:p.proposal_id,seq:0,request:bad.request_id}));
  const rq=await requestAction('setter','ConfigureImgProtectedSetting',p.change_payload);
  o.self_review=await refusal(()=>review('setter',rq.request_id));
  o.before_review=await refusal(()=>applySetting('setter',{proposal:p.proposal_id,seq:0,request:rq.request_id}));
  o.first=(await review('rev1',rq.request_id)).request_status;
  o.one_of_two=await refusal(()=>applySetting('setter',{proposal:p.proposal_id,seq:0,request:rq.request_id}));
  o.second=(await review('rev2',rq.request_id)).request_status;
  o.generic_adopt=await refusal(()=>as('setter',async tx=>{const i=await reqInfo(rq.request_id);return tx`SELECT * FROM api.adopt_request(${S('setter')},${A.T}::uuid,
    ${rq.request_id}::uuid,${i.v}::bigint,${i.h},${[]}::uuid[],NULL::uuid,NULL::uuid,${key('ga')})`;}));
  o.not_requester=await refusal(()=>applySetting('setter2',{proposal:p.proposal_id,seq:0,request:rq.request_id}));
  const ap=await applySetting('setter',{proposal:p.proposal_id,seq:0,request:rq.request_id,key:'apply-sr'});o.applied=ap;
  o.replay=(await applySetting('setter',{proposal:p.proposal_id,seq:0,request:rq.request_id,key:'apply-sr',v:(await reqInfo(rq.request_id)).v-1})).replayed;
  o.second_apply=await refusal(()=>applySetting('setter',{proposal:p.proposal_id,seq:1,request:rq.request_id}));
  o.row=(await admin`SELECT s.value,s.seq::int,s.direction,s.previous_value,s.review_request_id=${rq.request_id} req,d.decision,d.reviewer_id<>${P.setter} indep,
      s.proposal_id=${p.proposal_id} prop FROM img.protected_setting s JOIN pol.review_decision d ON (d.tenant_id,d.id)=(s.tenant_id,s.approval_ref) WHERE s.id=${ap.setting_id}`)[0];
  // under NOT_REQUIRED_FOR_NON_SAFETY_CHANGE a tightening may be applied by its proposer; going back to REQUIRED is itself a tightening
  const t=await tighten({k:'protected_setting.second_reviewer',v:'REQUIRED',seq:1,applier:'setter'});o.tighten_self=t.a;
  o.tight_row=(await admin`SELECT review_request_id IS NULL nr, approval_ref IS NULL na, direction FROM img.protected_setting WHERE id=${t.a.setting_id}`)[0];
  o.history=(await admin`SELECT setting_key||':'||seq||':'||value h FROM img.protected_setting WHERE scope_id=${B1s} ORDER BY setting_key,seq`).map(x=>x.h);
  o.audited=(await admin`SELECT count(*)::int n FROM img.protected_setting s WHERE NOT EXISTS (SELECT FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(s.tenant_id,'img.protected_setting',s.id))`)[0].n;
  o.direct_update=await refusal(()=>admin`UPDATE img.protected_setting SET value='ALLOWED'`);
  ok(same(o.defaults,['baseline.rebaseline=BLOCKED','parity.recorder_separation=ANOTHER_PERSON','bridge.parity_gate=ALL_PASS','protected_setting.second_reviewer=REQUIRED']),'safest defaults');
  ok(o.unknown_key==='23514:img_setting_request_invalid'&&o.bad_value==='23514:img_setting_request_invalid'&&o.no_reason==='23514:img_setting_request_invalid','closed keys, values and a reason');
  ok(o.unchanged==='23514:setting_unchanged'&&o.stale==='40001:stale_expected_version','no empty change; CAS on the version');
  ok(same(o.payload_keys,['expected_seq','kind','new_value','old_value','proposal_id','schema_version','scope_id','setting_key'])&&o.digest_ok,'change payload = exact old/new value, scope, version; digest');
  ok(o.direction==='RELAX'&&o.unreviewed==='42501:relaxation_requires_independent_review'&&o.unreviewed_by_other==='42501:relaxation_requires_independent_review','no unreviewed relaxation, by anyone');
  ok(o.payload_mismatch==='23514:adopt_effect_digest_mismatch','only the exactly reviewed change is applied');
  ok(o.self_review==='42501:reviewer_not_independent','proposer cannot review');ok(o.before_review==='23514:request_not_approved'&&o.first==='SUBMITTED'&&o.one_of_two==='23514:request_not_approved','quorum 2');
  ok(o.second==='APPROVED','approved by two independent reviewers');ok(starts(o.generic_adopt,'55000:HELD'),'the generic adopter cannot consume the approval');
  ok(o.not_requester==='42501:adopter_not_requester','only the proposer adopts');
  ok(ap.value==='NOT_REQUIRED_FOR_NON_SAFETY_CHANGE'&&Number(ap.seq)===1&&o.replay===true,'applied; replay');ok(starts(o.second_apply,'23505:'),'one apply per proposal');
  ok(o.row&&o.row.direction==='RELAX'&&o.row.previous_value==='REQUIRED'&&o.row.req&&o.row.decision==='APPROVE'&&o.row.indep&&o.row.prop,'row names its proposal, request and independent APPROVE');
  ok(o.tighten_self?.value==='REQUIRED'&&o.tight_row.nr&&o.tight_row.na&&o.tight_row.direction==='TIGHTEN','tightening back by the proposer when NOT_REQUIRED was in effect');
  ok(same(o.history,['baseline.rebaseline:1:ALLOWED','baseline.rebaseline:2:BLOCKED','bridge.parity_gate:1:ALL_RECORDED','bridge.parity_gate:2:ALL_PASS',
     'parity.recorder_separation:1:SELF_ALLOWED','parity.recorder_separation:2:ANOTHER_PERSON','protected_setting.second_reviewer:1:NOT_REQUIRED_FOR_NON_SAFETY_CHANGE',
     'protected_setting.second_reviewer:2:REQUIRED']),'append-only, versioned history of all four settings');
  ok(o.audited===0,'every setting row audited');ok(starts(o.direct_update,'23514:'),'no direct change');
});

// ================================================================= IMG-06 tenant isolation and no copy (B09 exit) ==========================
await test('IMG-06','B09 exit: no cross-tenant reach, no copy, one uniform refusal across tenants, probe rate guard',async(o,ok)=>{
  const a=await census(A.T);
  o.read_other_tenant=await refusal(()=>readStatus('intruder'));
  o.read_with_own_tenant=await refusal(()=>readStatus('intruder',{T:X.T}));
  const copy=await reg('intruder',{T:X.T,scope:BXs,sha:SHA1,ev:EV.copyX,legacy:LEGACY,key:'x-copy'});
  const probe=await reg('intruder',{T:X.T,scope:BXs,sha:SHA1,ref:'custodian:x-vault/probe',ev:EV.probeX,legacy:'legacy:probe',key:'x-probe'});
  const junk=await reg('intruder',{T:X.T,scope:BXs,sha:SHAX,ref:'custodian:x-vault/own-01',ev:EV.junkX,key:'x-junk'});
  o.copy=copy;o.uniform=[copy,probe,junk].map(uniform);o.same_shape=new Set([copy,probe,junk].map(shape)).size===1;
  o.use_a_manifest=await refusal(()=>proposeBinding('intruder',{T:X.T,scope:BXs,manifest:ctx.M1,ev:EV.baseX}));
  o.record_a_case=await refusal(()=>recordParity('intruder',{T:X.T,case:ctx.C1,receipt:uuid(),hash:EV.rep1.hash,result:'PASS'}));
  o.certify_a_binding=await refusal(()=>certify('intruder',ctx.CB1,{T:X.T}));
  o.revoke_a_binding_in_a=await refusal(()=>revoke('intruder',ctx.CB1));
  const own=await reg('intruder',{T:X.T,scope:BXs,sha:SHAX,ref:'custodian:x-vault/own-01',ev:EV.baseX,legacy:LEGACY,key:'x-own'});o.own=own.outcome;
  // probe rate guard: an actor's refused source claims are limited (5 per rolling 24h per tenant); then even a valid claim is held
  o.prober=[];for(let i=0;i<5;i++)o.prober.push(uniform(await reg('prober',{T:X.T,scope:BXs,sha:SHAP,ref:'custodian:x-vault/prober',ev:EV.junkX,legacy:'legacy:prober',key:'p'+i})));
  o.prober_limited=await refusal(()=>reg('prober',{T:X.T,scope:BXs,sha:SHAP,ref:'custodian:x-vault/prober',ev:EV.proberOk,legacy:'legacy:prober',key:'p-ok'}));
  o.no_grant_prober=await refusal(()=>reg('plain',{key:'p-plain'}));
  o.a_unchanged=same(a,await census(A.T));
  o.refusals=(await admin`SELECT tenant_id=${X.T} x, count(*)::int n FROM img.protected_source_refusal GROUP BY 1 ORDER BY 1`).map(r=>`${r.x?'X':'A'}:${r.n}`);
  o.app_select=await refusal(()=>w`SELECT count(*) FROM img.protected_baseline_manifest`);
  o.app_insert=await refusal(()=>w`INSERT INTO img.protected_setting (id) VALUES (${uuid()})`);
  o.definer_other_context=await admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${X.T},true)`;
    const r={};for(const t of TABLES)r[t]=(await tx.unsafe(`SELECT count(*)::int n FROM ${t} WHERE tenant_id='${A.T}'`))[0].n;return r;});
  o.definer_no_context=await admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant','',true)`;
    return (await tx`SELECT count(*)::int n FROM img.protected_baseline_manifest`)[0].n;});
  o.source_holders=(await admin`SELECT count(*)::int n, count(DISTINCT tenant_id)::int t FROM img.protected_baseline_manifest WHERE source_sha=${SHA1}`)[0];
  o.x_rows_reference_a=(await admin`SELECT count(*)::int n FROM img.protected_scope_binding b JOIN img.protected_baseline_manifest m ON m.id=b.baseline_manifest_id WHERE b.tenant_id<>m.tenant_id`)[0].n;
  ok(o.read_other_tenant==='42501:authority held'&&o.read_with_own_tenant==='42501:authority held','other tenant cannot read');
  ok(o.uniform.every(Boolean)&&o.same_shape,'copy, probe of a held digest and junk: one identical refusal (existence never disclosed)');
  ok(o.use_a_manifest==='23503:baseline_manifest_not_found_in_scope','another tenant manifest is invisible');
  ok(o.record_a_case==='42501:authority held'&&o.certify_a_binding==='42501:authority held'&&o.revoke_a_binding_in_a==='42501:authority held','no cross-tenant writes');
  ok(o.own==='BASELINED','other tenant works on its own data');
  ok(o.prober.length===5&&o.prober.every(Boolean)&&o.prober_limited==='42501:protected_source_claim_rate_limited','probe rate guard');
  ok(o.no_grant_prober==='42501:authority held','authority guard first');ok(o.a_unchanged,'cross-tenant attempts changed nothing in tenant A');
  ok(same(o.refusals,['A:4','X:8']),'refusal attempts are recorded only in the prober\'s own tenant');
  ok(starts(o.app_select,'42501:permission denied')&&starts(o.app_insert,'42501:permission denied'),'app role has no table access');
  ok(Object.values(o.definer_other_context).every(n=>n===0),'definer under another tenant context sees nothing of tenant A');ok(o.definer_no_context===0,'no context, no rows');
  ok(o.source_holders.n===1&&o.source_holders.t===1,'exactly one holder of the protected source');ok(o.x_rows_reference_a===0,'no cross-tenant reference');
});

// ================================================================= IMG-07 revocation ======================================================
await test('IMG-07','revocation: everything protected HELD again; the correction chain continues',async(o,ok)=>{
  o.no_grant=await refusal(()=>revoke('cust',ctx.CB1));
  const r=await revoke('cert',ctx.CB1);ctx.RB1=r.binding_id;o.revoked=r.binding_state;
  o.read=await refusal(()=>readStatus('cust'));
  o.open=await refusal(()=>openCase('cust',{manifest:ctx.M1,test:'parity.after-revoke'}));
  o.revoke_old=await refusal(()=>revoke('cert',ctx.CB1));
  o.revoke_revoked=await refusal(()=>revoke('cert',ctx.RB1));
  const p2=await proposeBinding('cust',{manifest:ctx.M2});o.new_chain=p2.binding_state;
  o.chain=(await admin`SELECT binding_state FROM img.protected_scope_binding WHERE scope_id=${B1s} ORDER BY created_at`).map(x=>x.binding_state).join('>');
  ok(o.no_grant==='42501:authority held','revoke needs the grant');ok(o.revoked==='REVOKED','revoked');
  ok(starts(o.read,'55000:HELD: PROTECTED_SCOPE_NOT_CERTIFIED')&&starts(o.open,'55000:HELD: PROTECTED_SCOPE_NOT_CERTIFIED'),'HELD after revocation');
  ok(starts(o.revoke_old,'40001:scope_binding_not_head'),'old row cannot move');ok(o.revoke_revoked==='23514:scope_binding_revoked','REVOKED is final');
  ok(o.new_chain==='PROPOSED'&&o.chain==='PROPOSED>CERTIFIED>REVOKED>PROPOSED','new chain after revocation; history kept');
});

// ================================================================= IMG-08 immutability ====================================================
await test('IMG-08','immutability: no UPDATE, DELETE, TRUNCATE or direct INSERT, even by the database owner or a SET ROLE c10_definer session',async(o,ok)=>{
  const a=await census();o.update={};o.delete={};o.truncate={};o.insert={};
  for(const t of TABLES){
    o.update[t]=await refusal(()=>admin.unsafe(`UPDATE ${t} SET tenant_id=tenant_id`));
    o.delete[t]=await refusal(()=>admin.unsafe(`DELETE FROM ${t}`));
    o.truncate[t]=await refusal(()=>admin.unsafe(`TRUNCATE ${t} CASCADE`));
    o.insert[t]=await refusal(()=>admin.unsafe(`INSERT INTO ${t} (id) VALUES (gen_random_uuid())`));
  }
  // R-IMG-1: a session that can SET ROLE c10_definer still cannot write outside an api.img_* writer
  const asDefiner=sql=>refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx.unsafe(sql);}));
  o.definer_insert=await asDefiner(`INSERT INTO img.protected_setting (id,tenant_id) VALUES (gen_random_uuid(),'${A.T}')`);
  o.definer_parity_update=await asDefiner(`UPDATE img.parity_case SET state='RECORDED', version=version+1 WHERE id='${ctx.C4}'`);
  o.changed=!same(a,await census());
  ok(Object.values(o.update).every(v=>starts(v,'23514:')),'UPDATE refused');ok(Object.values(o.delete).every(v=>starts(v,'23514:')),'DELETE refused');
  ok(Object.values(o.truncate).every(v=>starts(v,'23514:')),'TRUNCATE refused');ok(Object.values(o.insert).every(v=>starts(v,'55000:HELD:')),'direct INSERT refused');
  ok(starts(o.definer_insert,'55000:HELD:')&&starts(o.definer_parity_update,'55000:HELD:'),'SET ROLE c10_definer outside a writer is refused (R-IMG-1)');
  ok(!o.changed,'nothing changed');
});

// ================================================================= IMG-09 receipts, members, audit =========================================
await test('IMG-09','closed dispatch, one configuration receipt per writer call, server-assigned snapshot ids, minimized receipts, audit chain',async(o,ok)=>{
  o.cmd_without_cfg=(await admin`SELECT count(*)::int n FROM ops.command_receipt c WHERE c.tenant_id=${A.T} AND c.action_key=ANY(${IMG_WRITE_ACTIONS})
     AND NOT EXISTS (SELECT FROM img.protected_configuration_receipt r WHERE (r.tenant_id,r.command_receipt_id)=(c.tenant_id,c.id))`)[0].n;
  o.cmd_with_many_cfg=(await admin`SELECT count(*)::int n FROM (SELECT command_receipt_id FROM img.protected_configuration_receipt GROUP BY 1 HAVING count(*)>1) x`)[0].n;
  o.dispatch_action_mismatch=(await admin`SELECT count(*)::int n FROM img.protected_configuration_receipt r JOIN ops.command_receipt c ON (c.tenant_id,c.id)=(r.tenant_id,r.command_receipt_id)
     WHERE r.dispatch_key NOT IN ('CFG-50-'||c.action_key,'IMG-CAND-'||c.action_key)`)[0].n;
  o.decision_mismatch=(await admin`SELECT count(*)::int n FROM img.protected_configuration_receipt r JOIN ops.command_receipt c ON (c.tenant_id,c.id)=(r.tenant_id,r.command_receipt_id)
     JOIN iam.scope_decision d ON (d.tenant_id,d.id)=(r.tenant_id,r.custodian_decision_id) WHERE NOT d.allowed OR d.scope_id<>r.scope_id OR d.action_key<>c.action_key`)[0].n;
  o.dispatch=(await admin`SELECT dispatch_key k, count(*)::int n FROM img.protected_configuration_receipt WHERE tenant_id=${A.T} GROUP BY 1 ORDER BY 1`).map(x=>`${x.k}:${x.n}`);
  o.member_count_mismatch=(await admin`SELECT count(*)::int n FROM img.protected_configuration_receipt r
     WHERE r.member_count<>(SELECT count(*) FROM img.protected_configuration_source_member m WHERE (m.tenant_id,m.receipt_id)=(r.tenant_id,r.id))`)[0].n;
  o.ordinal_gaps=(await admin`SELECT count(*)::int n FROM img.protected_configuration_receipt r
     WHERE (SELECT max(member_ordinal) FROM img.protected_configuration_source_member m WHERE m.receipt_id=r.id)<>r.member_count`)[0].n;
  o.snapshot_generated=(await admin`SELECT attgenerated::text g FROM pg_attribute WHERE attrelid='img.protected_configuration_source_member'::regclass AND attname='source_snapshot_ref'`)[0]?.g;
  o.snapshot_mismatch=(await admin`SELECT count(*)::int n FROM img.protected_configuration_source_member WHERE source_snapshot_ref<>'img-snap:'||receipt_id::text||':'||member_ordinal::text`)[0].n;
  o.schema_key_mismatch=(await admin`SELECT count(*)::int n FROM img.protected_configuration_source_member WHERE projection_schema_key<>source_kind||'.projection.v1'`)[0].n;
  o.member_kinds=(await admin`SELECT DISTINCT source_kind k FROM img.protected_configuration_source_member ORDER BY 1`).map(x=>x.k);
  o.dispatch_check=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='img.protected_configuration_receipt'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%dispatch_key%'`)[0]?.d??'';
  o.unique_cmd=(await admin`SELECT count(*)::int n FROM pg_constraint WHERE conrelid='img.protected_configuration_receipt'::regclass AND contype='u'
     AND pg_get_constraintdef(oid) IN ('UNIQUE (tenant_id, command_receipt_id)','UNIQUE (tenant_id, custodian_decision_id)')`)[0].n;
  o.receipt_projection_keys=(await admin`SELECT DISTINCT k FROM ops.command_receipt c, jsonb_object_keys(c.result_projection) k WHERE c.action_key=ANY(${IMG_WRITE_ACTIONS}) ORDER BY 1`).map(x=>x.k);
  o.unaudited={};
  for(const t of ['img.protected_baseline_manifest','img.protected_scope_binding','img.parity_case','img.protected_setting','img.protected_setting_proposal','img.protected_source_refusal'])
    o.unaudited[t]=(await admin.unsafe(`SELECT count(*)::int n FROM ${t} x WHERE NOT EXISTS (SELECT FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(x.tenant_id,'${t}',x.id))`))[0].n;
  o.chain_breaks=(await admin`SELECT count(*)::int n FROM aud.audit_record a JOIN aud.audit_record p ON (p.tenant_id,p.seq)=(a.tenant_id,a.seq-1)
     WHERE a.tenant_id=${A.T} AND a.previous_hash IS DISTINCT FROM p.record_hash`)[0].n;
  o.recomputed_mismatch=(await admin`SELECT count(*)::int n FROM aud.audit_record a WHERE a.tenant_id=${A.T} AND a.subject_table LIKE 'img.%'
     AND a.record_hash<>aud.audit_record_hash(a.tenant_id,a.seq,a.id,a.actor_id,a.occurrence_id,a.action_key,a.scope_id,a.occurred_at,a.subject_table,a.subject_id,a.payload_hash,a.previous_hash)`)[0].n;
  ok(o.cmd_without_cfg===0&&o.cmd_with_many_cfg===0,'exactly one configuration receipt per IMG writer call');
  ok(o.dispatch_action_mismatch===0&&o.decision_mismatch===0,'dispatch = action; the custodian decision is the ALLOW of the same action and scope');
  ok(same(o.dispatch,['CFG-50-RecordParityEvidence:3','CFG-50-RegisterBaselineEvidence:2','IMG-CAND-CertifyProtectedScopeBinding:1','IMG-CAND-ConfigureImgProtectedSetting:8',
     'IMG-CAND-OpenParityCase:4','IMG-CAND-ProposeImgProtectedSetting:8','IMG-CAND-ProposeProtectedScopeBinding:2','IMG-CAND-RevokeProtectedScopeBinding:1']),'receipts by dispatch (no ProposeBridge receipt: HELD)');
  ok(o.member_count_mismatch===0&&o.ordinal_gaps===0,'members complete and ordered');
  ok(o.snapshot_generated==='s'&&o.snapshot_mismatch===0,'snapshot ids are server-generated');ok(o.schema_key_mismatch===0,'closed member projection schemas');
  ok(o.dispatch_check.includes('IMG-CAND-ConfigureImgProtectedSetting')&&o.dispatch_check.includes('IMG-CAND-ProposeImgProtectedSetting'),'closed dispatch includes the setting writers');
  ok(o.unique_cmd===2,'one receipt per command receipt and per authority decision');
  ok(o.receipt_projection_keys.every(k=>['kind','action','request_id','state'].includes(k)),'generic receipts carry no protected ids or hashes');
  ok(Object.values(o.unaudited).every(n=>n===0),'every IMG row audited');ok(o.chain_breaks===0&&o.recomputed_mismatch===0,'audit hash chain intact');
});

// ================================================================= IMG-10 IMG_BRIDGE stays HELD ===========================================
await test('IMG-10','IMG_BRIDGE stays HELD: no activation producer; the lane producer refuses IMG_BRIDGE; the lane is not active',async(o,ok)=>{
  o.activation=await refusal(()=>as('cust',tx=>tx`SELECT api.img_request_bridge_activation(${S('cust')},${A.T}::uuid,${uuid()}::uuid,'act-1')`));
  o.lane_producer=await refusal(()=>as('owner',tx=>tx`SELECT * FROM api.transition_activation_lane(${S('owner')},'IMG_BRIDGE','ACTIVE',0,${uuid()}::uuid,'lane-1')`));
  o.lane_active=(await admin`SELECT sas.activation_lane_active('IMG_BRIDGE', now()) a`)[0].a;
  o.lane_rows=(await admin`SELECT count(*)::int n FROM sas.activation_policy_version WHERE lane_key='IMG_BRIDGE'`)[0].n;
  o.bridge_states=(await admin`SELECT pg_get_constraintdef(c.oid) d FROM pg_constraint c WHERE c.conrelid='img.bridge_proposal'::regclass AND c.contype='c' AND pg_get_constraintdef(c.oid) LIKE '%state%PROPOSED%'`).map(x=>x.d);
  o.registry=(await admin`SELECT state FROM iam.grantable_action WHERE action_key='ProposeBridge'`)[0]?.state;
  ok(starts(o.activation,'55000:HELD: IMG_BRIDGE_LANE_HELD'),'activation HELD');ok(o.lane_producer==='55000:TransitionActivationLane has no admitted executable producer','lane producer refuses IMG_BRIDGE');
  ok(o.lane_active===false&&o.lane_rows===0,'lane not active, no lane row');ok(o.bridge_states.some(x=>x.includes("'PROPOSED'")),'bridge_proposal state is PROPOSED only');
  ok(o.registry==='HELD','ProposeBridge registry row HELD (not grantable through staff authority)');
});

// ================================================================= IMG-12 no generic surface (MC-IMG-11) ==================================
await test('IMG-12','img is never reached by the general resolver, support, snapshots, views, publications or helpers: one protected adapter',async(o,ok)=>{
  o.generic_functions_touching_img=(await admin`SELECT coalesce(array_agg(n.nspname||'.'||p.proname ORDER BY 1),'{}') f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname NOT IN ('pg_catalog','information_schema','img') AND NOT (n.nspname='api' AND p.proname LIKE 'img\\_%')
       AND p.prosrc ~ '\\mimg\\.[a-z_]+' AND (has_function_privilege('c10_app_writer',p.oid,'EXECUTE') OR has_function_privilege('c10_app_reader',p.oid,'EXECUTE'))`)[0].f;
  o.app_img_functions=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='img'
     AND (has_function_privilege('c10_app_writer',p.oid,'EXECUTE') OR has_function_privilege('c10_app_reader',p.oid,'EXECUTE'))`)[0].n;
  o.app_schema_usage=(await admin`SELECT has_schema_privilege('c10_app_writer','img','USAGE') w, has_schema_privilege('c10_app_reader','img','USAGE') r`)[0];
  o.views_on_img=(await admin`SELECT count(*)::int n FROM pg_depend d JOIN pg_rewrite rw ON rw.oid=d.objid JOIN pg_class v ON v.oid=rw.ev_class
     JOIN pg_class t ON t.oid=d.refobjid JOIN pg_namespace s ON s.oid=t.relnamespace WHERE s.nspname='img' AND v.oid<>t.oid`)[0].n;
  o.publications=(await admin`SELECT count(*)::int n FROM pg_publication_tables WHERE schemaname='img'`)[0].n
    +(await admin`SELECT count(*)::int n FROM pg_publication WHERE puballtables`)[0].n;
  o.resolver_keys_img=(await admin`SELECT count(*)::int n FROM pg_proc WHERE proname='resolve_effective_configuration' AND prosrc ~ '''img\\.'`)[0].n;
  o.resolver_call=await refusal(()=>as('owner',tx=>tx`SELECT api.resolve_effective_configuration(${S('owner')},${A.T}::uuid,'img.bridge',${{scope_ref:B1s}}::jsonb,now(),'CURRENT',NULL)`));
  o.snapshot_kinds_img=(await admin`SELECT count(*)::int n FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace s ON s.oid=t.relnamespace
     WHERE s.nspname<>'img' AND c.contype='c' AND pg_get_constraintdef(c.oid) ~ '''img\\.'`)[0].n;
  o.support_touching_img=(await admin`SELECT count(*)::int n FROM pg_proc WHERE proname LIKE '%support%' AND prosrc ~ '\\mimg\\.'`)[0].n;
  ok(o.generic_functions_touching_img.length===0,'no app-callable function outside api.img_* touches img');
  ok(o.app_img_functions===0&&o.app_schema_usage.w===false&&o.app_schema_usage.r===false,'no direct helper grant, no schema usage');
  ok(o.views_on_img===0&&o.publications===0,'no view or publication over img');
  ok(o.resolver_keys_img===0&&starts(o.resolver_call,'23514:configuration_request_invalid'),'the general resolver has no img key and refuses img.bridge');
  ok(o.snapshot_kinds_img===0&&o.support_touching_img===0,'no generic snapshot kind or support path names img');
});

// ================================================================= IMG-13 typed command schemas (MC-IMG-15) ===============================
await test('IMG-13','typed, versioned command schemas; writer / read / HELD stub labelled; counts reconciled; no implicit grants',async(o,ok)=>{
  o.rows=(await admin`SELECT function_signature f, kind, action_key, request_schema_key, dispatch_key FROM img.command_schema ORDER BY function_signature`);
  o.kinds=Object.fromEntries(o.rows.map(r=>[r.f,r.kind]));
  o.unresolved=(await admin`SELECT count(*)::int n FROM img.command_schema WHERE to_regprocedure(function_signature) IS NULL`)[0].n;
  o.schema_keys_bad=o.rows.filter(r=>!/^img\.[a-z_]+\.request\.v2$/.test(r.request_schema_key)).length;
  o.writer_payload_carries_schema=(await admin`SELECT count(*)::int n FROM img.command_schema c JOIN pg_proc p ON p.oid=to_regprocedure(c.function_signature)
     WHERE c.kind IN ('WRITER','WRITER_HELD') AND position(c.request_schema_key IN p.prosrc)=0`)[0].n;
  o.registry_mismatch=(await admin`SELECT count(*)::int n FROM img.command_schema c LEFT JOIN iam.grantable_action g ON g.action_key=c.action_key
     WHERE c.kind<>'STUB_HELD' AND (g.action_key IS NULL OR g.handler<>regexp_replace(c.function_signature,'^api\\.([a-z_]+)\\(.*$','\\1')
       OR g.state<>CASE c.kind WHEN 'WRITER_HELD' THEN 'HELD' ELSE 'SUPPORTED' END)`)[0].n;
  o.counts=(await admin`SELECT kind, count(*)::int n FROM img.command_schema GROUP BY 1 ORDER BY 1`).map(x=>`${x.kind}:${x.n}`);
  o.registry_total=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE handler LIKE 'img\\_%'`)[0].n;
  o.owner_grants_by_default=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE handler LIKE 'img\\_%' AND first_owner_default`)[0].n;
  o.schema_update=await refusal(()=>admin`UPDATE img.command_schema SET kind='READ'`);
  o.schema_insert=await refusal(()=>admin`INSERT INTO img.command_schema (function_signature,kind,action_key,request_schema_key) VALUES ('api.x()','READ','X','img.x.request.v2')`);
  ok(same(Object.entries(o.kinds).sort(),Object.entries(API).sort()),'every api.img_* function labelled exactly: WRITER, WRITER_HELD, READ, STUB_HELD');ok(o.unresolved===0,'every signature resolves');
  ok(o.schema_keys_bad===0&&o.writer_payload_carries_schema===0,'typed, versioned request schema keys, carried in every writer payload hash');
  ok(o.registry_mismatch===0,'registry handler and state match the schema');
  ok(same(o.counts,['READ:1','STUB_HELD:1','WRITER:8','WRITER_HELD:1'])&&o.registry_total===10,'11 functions = 8 writers + 1 HELD writer + 1 read + 1 HELD stub; 10 registry rows');
  ok(o.owner_grants_by_default===0,'no implicit grants');ok(starts(o.schema_update,'23514:')&&starts(o.schema_insert,'23514:'),'schema registry immutable');
});

// ---------------------------------------------------------------- report
const out={summary:{total:pass+fail,pass,fail},setup,tests:results};
console.log(JSON.stringify(out,(k,v)=>typeof v==='bigint'?String(v):v,1));
await w.end();await admin.end();
process.exit(fail?1:0);
