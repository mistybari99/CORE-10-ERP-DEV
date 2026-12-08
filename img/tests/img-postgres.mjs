// IMG protected boundary — PostgreSQL acceptance suite (img/ workstream; SYNTHETIC data only; no network; local socket only).
// Run through img/tests/run.py (pinned image of tests/postgres.py, migrations 001-055, then img/sql/*.sql unless --without-img).
// Usage: node img/tests/img-postgres.mjs local <socketDir> <database>
// Prints ONE JSON document: {summary:{total,pass,fail}, setup, tests:{ID:{title, ok, failed[], observed}}}. Exit 1 when any test fails.
//
// What it proves (img/README.md; B09 exit "protected neutral data isolation, no protected data copying"):
//   IMG-00 structure: the 7 Master tables keep every Master column; FORCE RLS; no PUBLIC/app privilege; definer-owned writers; registry rows
//   IMG-H1 provider-signed subject binding: HELD before a key is pinned; an unbound or other subject is refused after
//   IMG-01 baseline manifest (RegisterBaselineEvidence): exact BUSINESS scope, truthful artifact, replay, key reuse, rebaseline setting both ways
//   IMG-02 scope binding: propose -> certify by ANOTHER person (mandatory) -> append-only chain; one live chain per scope
//   IMG-03 parity case: OPEN only under a certified binding; RecordParityEvidence only with a truthful RecordEvidence receipt; FAIL retained;
//          recorder separation setting both ways; RECORDED immutable
//   IMG-04 bridge proposal: only after independent review (POL quorum 2, requester never reviews, adopter = requester); exact approved payload;
//          whole parity set; parity gate setting both ways; replay; one adoption
//   IMG-05 minimized protected read: exact grant + certified binding; root/other-scope/plain refused; no source_ref; lane HELD
//   IMG-06 tenant isolation + no copy (B09 exit)
//   IMG-07 revocation: everything protected HELD again; correction chain continues
//   IMG-08 immutability: UPDATE/DELETE/TRUNCATE/direct INSERT refused for everyone, including the database owner
//   IMG-09 receipts, source members and audit: every write is receipted, member-complete and hash-chain audited
//   IMG-10 IMG_BRIDGE stays HELD: no activation producer; the 020/044 lane producer refuses IMG_BRIDGE; lane not active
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
const results={};let pass=0,fail=0;const setup={ok:true,steps:{}};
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
const NAMES=['maker','owner','req','sign','rev1','rev2','publisher','adopter','cust','cert','tester','setter','reader2','plain','owner2','intruder'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));const PLAN=uuid(),PROFILE=uuid();
const ENV='SYNTH-PARITY';const ctx={};
let A,X,B1s,B2s,BXs,POLV,REL1,REL2,RELX,EV={};

await step('principals',()=>seedPlan(admin,P,PLAN));
await step('tenant_a',async()=>{A=await world(admin,P,PLAN,'img-a',NAMES.filter(n=>!['maker','owner2','intruder'].includes(n)));});
await step('tenant_x',async()=>{X=await world(admin,P,PLAN,'img-x',['owner2','intruder']);});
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
// native review route at the tenant root (quorum 2; the Owner configures it: here a SYNTHETIC fixture policy)
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;const tok=k=>'sub:synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
const {seedEvidence}=makeFixtures(admin,P.maker);
await step('route_policy',async()=>{const HH=supportHarness({admin,rt,service,seedEvidence,tok,P,A});POLV=(await HH.routePolicy({quorum:2})).policyVersionId;
  await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:'ProposeBridge',subjectKind:'NONMONETARY'});});
const grantAt=async(Z,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${Z.T},1,${Z.vf},${Z.vf},${Z.m[who]},${action},${scope},NULL,NULL,${Z.vf},NULL,NULL,'ALLOW')`;
const IMG_ACTIONS=['RegisterBaselineEvidence','ProposeProtectedScopeBinding','CertifyProtectedScopeBinding','RevokeProtectedScopeBinding','OpenParityCase',
  'RecordParityEvidence','ProposeBridge','ConfigureImgProtectedSetting','ReadProtectedImg'];
await step('grants',async()=>{
  for(const a of ['RegisterBaselineEvidence','ProposeProtectedScopeBinding','CertifyProtectedScopeBinding','OpenParityCase','ProposeBridge','ReadProtectedImg'])await grantAt(A,'cust',a,B1s);
  for(const a of ['ProposeBridge','ReviewAction'])await grantAt(A,'cust',a,A.R);                      // request + adopt at the root; self-review attempt
  for(const a of ['CertifyProtectedScopeBinding','RevokeProtectedScopeBinding','RecordParityEvidence','ReadProtectedImg','ProposeBridge'])await grantAt(A,'cert',a,B1s);
  await grantAt(A,'cert','ProposeBridge',A.R);
  await grantAt(A,'tester','RecordEvidence',A.R);await grantAt(A,'tester','RecordParityEvidence',B1s);
  await grantAt(A,'setter','ConfigureImgProtectedSetting',B1s);
  await grantAt(A,'reader2','ReadProtectedImg',B2s);
  for(const a of IMG_ACTIONS)await grantAt(A,'owner',a,A.R);                                          // root grants never reach a protected scope
  for(const a of IMG_ACTIONS)await grantAt(X,'intruder',a,BXs);
  await grantAt(X,'intruder','RecordEvidence',X.R);
});
await step('evidence',async()=>{
  const at=new Date(Date.now()-3600_000);const seed=async(Z,k,body)=>seedEvidence(Z.T,Z.R,at,{key:'img-'+k+'-'+run,body});
  EV.base1=await seed(A,'base1','{"synthetic":"img legacy baseline export one"}');
  EV.base2=await seed(A,'base2','{"synthetic":"img legacy baseline export two"}');
  EV.base3=await seed(A,'base3','{"synthetic":"img legacy baseline export three"}');
  EV.ownerApproval=await seed(A,'owner-approval','{"synthetic":"owner approval of protected scope"}');
  EV.mapping=await seed(A,'mapping','{"synthetic":"legacy to core10 mapping"}');
  EV.rollback=await seed(A,'rollback','{"synthetic":"rollback plan"}');
  EV.rep1=await seed(A,'rep1','{"synthetic":"parity report sales ledger PASS"}');
  EV.rep2=await seed(A,'rep2','{"synthetic":"parity report stock ledger FAIL"}');
  EV.rep3=await seed(A,'rep3','{"synthetic":"parity report cash ledger PASS"}');
  EV.baseX=await seed(X,'basex','{"synthetic":"other tenant baseline"}');
  EV.copyX=await seed(X,'copyx','{"synthetic":"img legacy baseline export one"}');   // the same bytes as tenant A's baseline
});
await step('releases',async()=>{
  const at=new Date(Date.now()-1800_000);REL1=uuid();REL2=uuid();RELX=uuid();
  for(const [id,T,k] of [[REL1,A.T,'cand-1'],[REL2,A.T,'cand-2'],[RELX,X.T,'cand-x']])
    await admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
      VALUES (${id},${T},1,${at},${at},${k},${sha('repo-'+k)},${sha('commit-'+k).slice(0,40)},${sha('build-'+k)},${ENV})`;
});

// ---------------------------------------------------------------- API wrappers (restricted LOGIN role; every call binds its subject)
const SHA1=sha('synthetic legacy source one '+run),SHA2=sha('synthetic legacy source two '+run),SHA3=sha('synthetic legacy source three '+run);
const SHAX=sha('synthetic other tenant source '+run);const LEGACY='legacy:img-shop-01';const SOURCE_REF='custodian:vault/img-legacy-01';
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
const configure=(who,o)=>as(who,tx=>tx`SELECT * FROM api.img_configure_protected_setting(${S(who)},${o.T??A.T}::uuid,${o.scope??B1s}::uuid,${o.k},${o.v},${o.seq}::bigint,
  ${o.reason??'synthetic owner setting'},${o.key??key('cs')})`.then(one));
const readStatus=(who,o={})=>as(who,tx=>tx`SELECT api.img_read_protected_status(${S(who)},${o.T??A.T}::uuid,${o.scope??B1s}::uuid) AS s`.then(r=>r[0].s));
const bridgePayload=async(o)=>(await admin`SELECT img.bridge_payload(${o.scope??B1s}::uuid,${o.manifest}::uuid,${o.mapping??EV.mapping.artifact}::uuid,
  ${o.rollback??EV.rollback.artifact}::uuid,${o.release??REL1}::uuid,${o.cases}::uuid[]) AS p`)[0].p;
const requestAction=(who,payload,o={})=>as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${A.T}::uuid,${A.R}::uuid,'ProposeBridge',${payload}::jsonb,
  'synthetic bridge proposal review',${[]}::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${o.key??key('ra')})`.then(one));
const reqInfo=async id=>(await admin`SELECT r.version::int v, r.payload_hash::text h, r.state, s.id stage, s.stage_key sk,
    coalesce(s.genesis_route_id,s.policy_version_id) route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id)
    WHERE r.id=${id} ORDER BY s.stage_order LIMIT 1`)[0];
const review=async(who,id,decision='APPROVE')=>{const i=await reqInfo(id);return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${id}::uuid,${decision},
  'synthetic independent review',${[]}::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rw')})`.then(one));};
const proposeBridge=async(who,o)=>{const i=await reqInfo(o.request);return as(who,tx=>tx`SELECT * FROM api.img_propose_bridge(${S(who)},${o.T??A.T}::uuid,${o.scope??B1s}::uuid,
  ${o.request}::uuid,${o.v??i.v}::bigint,${o.h??i.h},${o.manifest}::uuid,${o.mapping??EV.mapping.artifact}::uuid,${o.rollback??EV.rollback.artifact}::uuid,
  ${o.release??REL1}::uuid,${o.cases}::uuid[],${o.key??key('br')})`.then(one));};
const TABLES=['img.protected_baseline_manifest','img.protected_scope_binding','img.parity_case','img.bridge_proposal','img.bridge_parity_binding',
  'img.protected_configuration_receipt','img.protected_configuration_source_member','img.protected_setting'];
const census=async()=>{const o={};if(!setup.ok)return o;
  for(const t of [...TABLES,'ops.command_receipt','aud.audit_record','iam.scope_decision'])o[t]=(await admin.unsafe(`SELECT count(*)::int n FROM ${t}`))[0].n;return o;};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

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
const API=['api.img_register_baseline_evidence(text,uuid,uuid,text,text,text,uuid,text,text)','api.img_propose_scope_binding(text,uuid,uuid,uuid,uuid,text,uuid,timestamptz,timestamptz,text)',
  'api.img_certify_scope_binding(text,uuid,uuid,text,text)','api.img_revoke_scope_binding(text,uuid,uuid,text,text)','api.img_open_parity_case(text,uuid,uuid,uuid,uuid,text,text)',
  'api.img_record_parity_evidence(text,uuid,uuid,bigint,uuid,text,text,text)','api.img_propose_bridge(text,uuid,uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,uuid[],text)',
  'api.img_configure_protected_setting(text,uuid,uuid,text,text,bigint,text,text)','api.img_read_protected_status(text,uuid,uuid)','api.img_request_bridge_activation(text,uuid,uuid,text)'];
await test('IMG-00','structure: Master columns kept, FORCE RLS, no application privilege, definer-owned writers, registry rows',async(o,ok)=>{
  o.missing_master_columns={};
  for(const [t,cols] of Object.entries(MASTER_COLUMNS)){const [s,n]=t.split('.');
    const have=(await admin`SELECT array_agg(column_name::text) c FROM information_schema.columns WHERE table_schema=${s} AND table_name=${n}`)[0].c??[];
    const miss=cols.filter(c=>!have.includes(c));if(miss.length)o.missing_master_columns[t]=miss;}
  o.rls=(await admin`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='img' AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity`)[0].n;
  o.tables=(await admin`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='img' AND c.relkind='r'`)[0].n;
  o.app_privileges=(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t, unnest(ARRAY['c10_app_writer','c10_app_reader']) r, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p
    WHERE has_table_privilege(r,t::regclass,p)`)[0].n;
  o.public_privileges=(await admin`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace, aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
    WHERE s.nspname='img' AND a.grantee=0`)[0].n;
  o.writers=(await admin`SELECT count(*)::int n FROM unnest(${API}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE p.prosecdef AND p.proowner='c10_definer'::regrole AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
      AND has_function_privilege('c10_app_writer',p.oid,'EXECUTE') AND NOT has_function_privilege('public',p.oid,'EXECUTE')`)[0].n;
  o.private_helpers_app_callable=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace
    WHERE s.nspname='img' AND p.proname LIKE '\\_%' AND has_function_privilege('c10_app_writer',p.oid,'EXECUTE')`)[0].n;
  o.registry=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE action_key=ANY(${IMG_ACTIONS}) AND subject_kind='NONMONETARY' AND NOT first_owner_default`)[0].n;
  o.work_class=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key=ANY(${IMG_ACTIONS}) AND work_class='MANDATORY'`)[0].n;
  ok(Object.keys(o.missing_master_columns).length===0,'every Master column kept');ok(o.tables===8&&o.rls===8,'8 tables, all FORCE RLS');
  ok(o.app_privileges===0,'no app table privilege');ok(o.public_privileges===0,'no PUBLIC privilege');ok(o.writers===API.length,'writers definer-owned, pinned, app-executable only');
  ok(o.private_helpers_app_callable===0,'private helpers not app-callable');ok(o.registry===9&&o.work_class===9,'9 registry + 9 work-class rows');
});

// ================================================================= IMG-01 baseline manifest ================================================
await test('IMG-01','RegisterBaselineEvidence: exact BUSINESS scope, truthful artifact, replay, rebaseline setting both directions',async(o,ok)=>{
  const a=await census();
  o.root_grant_at_business=await refusal(()=>reg('owner',{key:'r1'}));
  o.root_scope=await refusal(()=>reg('owner',{scope:A.R,key:'r2'}));
  o.other_business_scope=await refusal(()=>reg('cust',{scope:B2s,key:'r3'}));
  o.no_grant=await refusal(()=>reg('plain',{key:'r4'}));
  o.bad_sha=await refusal(()=>reg('cust',{sha:'XYZ',key:'r5'}));
  o.credential_ref=await refusal(()=>reg('cust',{ref:'https://user:pw@legacy.invalid/export',key:'r6'}));
  o.hash_not_artifact=await refusal(()=>reg('cust',{hash:sha('not the artifact'),key:'r7'}));
  o.refusals_wrote=!same(a,await census());
  const r=await reg('cust',{key:'base-1'});ctx.M1=r.manifest_id;
  o.created=r;
  const row=(await admin`SELECT state,version::int,scope_id,registered_by,artifact_id,command_receipt_id,source_sha::text FROM img.protected_baseline_manifest WHERE id=${r.manifest_id}`)[0];
  o.row=row;
  const rp=await reg('cust',{key:'base-1'});o.replay={same:rp.manifest_id===r.manifest_id,replayed:rp.replayed};
  o.key_reuse=await refusal(()=>reg('cust',{key:'base-1',legacy:'legacy:other'}));
  o.rebaseline_default=await refusal(()=>reg('cust',{sha:SHA2,ev:EV.base2,key:'base-2a'}));
  o.cust_sets_setting=await refusal(()=>configure('cust',{k:'baseline.rebaseline',v:'ALLOWED',seq:0}));
  o.allow=await configure('setter',{k:'baseline.rebaseline',v:'ALLOWED',seq:0});
  o.stale_seq=await refusal(()=>configure('setter',{k:'baseline.rebaseline',v:'BLOCKED',seq:0}));
  const r2=await reg('cust',{sha:SHA2,ev:EV.base2,key:'base-2b'});ctx.M2=r2.manifest_id;o.rebaseline_allowed=!!r2.manifest_id;
  o.block=await configure('setter',{k:'baseline.rebaseline',v:'BLOCKED',seq:1});
  o.rebaseline_blocked_again=await refusal(()=>reg('cust',{sha:SHA3,ev:EV.base3,key:'base-3'}));
  ok(o.root_grant_at_business==='42501:authority held','root grant does not reach the protected scope');
  ok(o.root_scope==='23514:protected_scope_must_be_business','tenant root is not a protected scope');
  ok(o.other_business_scope==='42501:authority held','grant is exact-scope');ok(o.no_grant==='42501:authority held','no grant refused');
  ok(o.bad_sha==='23514:baseline_request_invalid'&&o.credential_ref==='23514:baseline_request_invalid','invalid input refused');
  ok(o.hash_not_artifact==='23503:baseline_artifact_not_found','artifact hash must be the stored artifact');ok(!o.refusals_wrote,'refusals wrote nothing');
  ok(row&&row.state==='BASELINED'&&row.version===1&&row.scope_id===B1s&&row.registered_by===P.cust&&row.artifact_id===EV.base1.artifact&&row.source_sha===SHA1,'manifest row truthful');
  ok(r.replayed===false&&o.replay.same&&o.replay.replayed===true,'replay returns the same manifest');
  ok(o.key_reuse==='23505:idempotency_key_reused_with_different_payload','key reuse refused');
  ok(starts(o.rebaseline_default,'23514:rebaseline_blocked_by_setting'),'rebaseline BLOCKED by default');
  ok(o.cust_sets_setting==='42501:authority held','custodian cannot change settings');
  ok(o.allow?.seq==1&&o.allow?.value==='ALLOWED','setting -> ALLOWED');ok(o.stale_seq==='40001:stale_expected_version','stale setting seq refused');
  ok(o.rebaseline_allowed,'rebaseline when ALLOWED');ok(o.block?.seq==2&&o.block?.value==='BLOCKED','setting -> BLOCKED (other direction)');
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
await test('IMG-03','parity: OPEN under a certified binding, truthful RecordParityEvidence, FAIL retained, separation setting both ways, immutable',async(o,ok)=>{
  const c1=await openCase('cust',{manifest:ctx.M1,test:'parity.sales-ledger'});ctx.C1=c1.parity_case_id;
  const c2=await openCase('cust',{manifest:ctx.M1,test:'parity.stock-ledger'});ctx.C2=c2.parity_case_id;
  const c3=await openCase('cust',{manifest:ctx.M1,test:'parity.cash-ledger'});ctx.C3=c3.parity_case_id;
  o.opened=[c1,c2,c3].map(c=>`${c.state}:${c.version}`);
  o.duplicate=await refusal(()=>openCase('cust',{manifest:ctx.M1,test:'parity.sales-ledger'}));
  o.unknown_release=await refusal(()=>openCase('cust',{manifest:ctx.M1,release:uuid(),test:'parity.x'}));
  o.other_manifest=await refusal(()=>openCase('cust',{manifest:ctx.M2,test:'parity.y'}));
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
  o.self_allowed=await configure('setter',{k:'parity.recorder_separation',v:'SELF_ALLOWED',seq:0});
  const t3=await recordEvidence('tester',{ev:EV.rep3,test:'parity.cash-ledger',result:'PASS'});
  const r3=await recordParity('tester',{case:ctx.C3,receipt:t3.command_receipt_id,hash:EV.rep3.hash,result:'PASS'});o.recorded_c3_by_self=r3;
  o.back_to_another=await configure('setter',{k:'parity.recorder_separation',v:'ANOTHER_PERSON',seq:1});
  o.row_c1=(await admin`SELECT state,result,version::int,test_receipt_id,evidence_receipt_id IS NOT NULL ev,recorded_by,artifact_hash FROM img.parity_case WHERE id=${ctx.C1}`)[0];
  o.owner_update=await refusal(()=>admin`UPDATE img.parity_case SET result='PASS' WHERE id=${ctx.C2}`);
  o.app_update=await refusal(()=>w`UPDATE img.parity_case SET result='PASS' WHERE id=${ctx.C2}`);
  o.c2_after=(await admin`SELECT result FROM img.parity_case WHERE id=${ctx.C2}`)[0].result;
  ok(o.opened.every(s=>s==='OPEN:1'),'three OPEN cases at version 1');ok(starts(o.duplicate,'23505:parity_case_already_open'),'one case per test');
  ok(o.unknown_release==='23503:candidate_release_not_found','release must exist in the tenant');
  ok(starts(o.other_manifest,'55000:HELD: PROTECTED_SCOPE_NOT_CERTIFIED'),'only the certified manifest');
  for(const k of ['lie_result','lie_hash','other_test','other_release'])ok(starts(o[k],'23514:parity_evidence_not_truthful'),k+' refused (truthful only)');
  ok(o.no_receipt==='23503:test_receipt_not_found','receipt must exist');ok(starts(o.not_run,'55000:HELD: PARITY_RESULT_WITHOUT_EVIDENCE'),'NOT_RUN has no evidence: HELD');
  ok(starts(o.self_record,'42501:parity_recorder_must_be_another_person'),'separation by default');ok(o.stale==='40001:stale_expected_version','stale version refused');
  ok(!o.refusals_wrote,'refusals wrote nothing');
  ok(r1.state==='RECORDED'&&r1.result==='PASS'&&Number(r1.version)===2&&o.replay===true,'C1 RECORDED PASS, replay');
  ok(o.again==='23514:parity_case_already_recorded','RECORDED is final');ok(r2.result==='FAIL'&&r2.state==='RECORDED','FAIL is retained, not hidden');
  ok(o.self_allowed?.value==='SELF_ALLOWED'&&r3.state==='RECORDED','SELF_ALLOWED lets the tester record');ok(o.back_to_another?.value==='ANOTHER_PERSON','setting back (other direction)');
  ok(o.row_c1.state==='RECORDED'&&o.row_c1.test_receipt_id===t1.command_receipt_id&&o.row_c1.ev&&o.row_c1.recorded_by===P.cert&&o.row_c1.artifact_hash===EV.rep1.hash,'C1 row bound to its receipt');
  ok(starts(o.owner_update,'23514:img.parity_case is protected immutable evidence'),'owner cannot edit');ok(starts(o.app_update,'42501:permission denied'),'app role cannot edit');
  ok(o.c2_after==='FAIL','FAIL still FAIL');
});

// ================================================================= IMG-04 bridge proposal ==================================================
await test('IMG-04','ProposeBridge: independent review (quorum 2), exact payload, whole parity set, parity gate both ways, one adoption',async(o,ok)=>{
  const ALL=[ctx.C1,ctx.C2,ctx.C3];
  const cherry=await bridgePayload({manifest:ctx.M1,cases:[ctx.C1,ctx.C3]});
  const rqCherry=await requestAction('cust',cherry);
  o.cherry_pick=await refusal(()=>proposeBridge('cust',{request:rqCherry.request_id,manifest:ctx.M1,cases:[ctx.C1,ctx.C3]}));
  const full=await bridgePayload({manifest:ctx.M1,cases:ALL});
  const rq=await requestAction('cust',full);ctx.REQ=rq.request_id;
  o.gate_default=await refusal(()=>proposeBridge('cust',{request:ctx.REQ,manifest:ctx.M1,cases:ALL}));
  o.gate_all_recorded=await configure('setter',{k:'bridge.parity_gate',v:'ALL_RECORDED',seq:0});
  o.not_reviewed=await refusal(()=>proposeBridge('cust',{request:ctx.REQ,manifest:ctx.M1,cases:ALL}));
  o.self_review=await refusal(()=>review('cust',ctx.REQ));
  o.first_review=(await review('rev1',ctx.REQ)).request_status;
  o.one_of_two=await refusal(()=>proposeBridge('cust',{request:ctx.REQ,manifest:ctx.M1,cases:ALL}));
  o.second_review=(await review('rev2',ctx.REQ)).request_status;
  const a=await census();
  o.payload_mismatch=await refusal(()=>proposeBridge('cust',{request:ctx.REQ,manifest:ctx.M1,cases:ALL,mapping:EV.rep3.artifact}));
  o.not_requester=await refusal(()=>proposeBridge('cert',{request:ctx.REQ,manifest:ctx.M1,cases:ALL}));
  o.same_mapping_rollback=await refusal(()=>proposeBridge('cust',{request:ctx.REQ,manifest:ctx.M1,cases:ALL,rollback:EV.mapping.artifact}));
  o.refusals_wrote=!same(a,await census());
  const b=await proposeBridge('cust',{request:ctx.REQ,manifest:ctx.M1,cases:ALL,key:'bridge-1'});ctx.BR=b.bridge_proposal_id;o.proposed=b;
  o.replay=(await proposeBridge('cust',{request:ctx.REQ,manifest:ctx.M1,cases:ALL,key:'bridge-1',v:2})).replayed;
  o.second_adoption=await refusal(()=>proposeBridge('cust',{request:ctx.REQ,manifest:ctx.M1,cases:ALL,v:2}));
  o.row=(await admin`SELECT b.state,b.approval_ref_kind,b.rollback_ref_kind,b.request_id,b.proposed_by,d.decision,d.reviewer_id,r.state request_state,c.state receipt_state,c.request_ref
     FROM img.bridge_proposal b JOIN pol.review_decision d ON (d.tenant_id,d.id)=(b.tenant_id,b.approval_ref)
     JOIN pol.action_request r ON (r.tenant_id,r.id)=(b.tenant_id,b.request_id) JOIN ops.command_receipt c ON (c.tenant_id,c.id)=(b.tenant_id,b.command_receipt_id)
     WHERE b.id=${ctx.BR}`)[0];
  o.bindings=(await admin`SELECT p.test_key,x.parity_result,x.test_receipt_id=p.test_receipt_id same_receipt,x.result_artifact_digest=p.artifact_hash same_digest,
       x.mapping_digest=${EV.mapping.hash} mapd,x.rollback_digest=${EV.rollback.hash} rbd
     FROM img.bridge_parity_binding x JOIN img.parity_case p ON (p.tenant_id,p.id)=(x.tenant_id,x.parity_case_id) WHERE x.bridge_proposal_id=${ctx.BR} ORDER BY p.test_key`);
  o.gate_back=await configure('setter',{k:'bridge.parity_gate',v:'ALL_PASS',seq:1});
  ok(starts(o.cherry_pick,'23514:parity_case_set_incomplete'),'no cherry-picked parity set');
  ok(starts(o.gate_default,'23514:parity_gate_not_met'),'ALL_PASS gate by default (C2 is FAIL)');ok(o.gate_all_recorded?.value==='ALL_RECORDED','gate -> ALL_RECORDED');
  ok(o.not_reviewed==='23514:request_not_approved','no proposal before review');ok(o.self_review==='42501:reviewer_not_independent','requester cannot review');
  ok(o.first_review==='SUBMITTED'&&o.one_of_two==='23514:request_not_approved','quorum 2: one approval is not enough');ok(o.second_review==='APPROVED','approved by two independent reviewers');
  ok(o.payload_mismatch==='23514:adopt_effect_digest_mismatch','only the exact approved payload');ok(o.not_requester==='42501:adopter_not_requester','only the requester adopts');
  ok(o.same_mapping_rollback==='23514:bridge_request_invalid','mapping and rollback distinct');ok(!o.refusals_wrote,'refusals wrote nothing');
  ok(b.state==='PROPOSED'&&o.replay===true,'PROPOSED; replay');ok(o.second_adoption==='23505:request_already_adopted','one adoption per approval');
  ok(o.row&&o.row.state==='PROPOSED'&&o.row.approval_ref_kind==='pol.review_decision'&&o.row.decision==='APPROVE'&&o.row.reviewer_id!==P.cust
     &&o.row.request_state==='ADOPTED'&&o.row.receipt_state==='COMMITTED'&&o.row.request_ref===ctx.REQ&&o.row.proposed_by===P.cust,'approval_ref is an independent APPROVE; request ADOPTED');
  ok(o.bindings.length===3&&o.bindings.every(x=>x.same_receipt&&x.same_digest&&x.mapd&&x.rbd)&&o.bindings.map(x=>x.parity_result).join()==='PASS,PASS,FAIL','parity snapshot truthful incl. FAIL');
  ok(o.gate_back?.value==='ALL_PASS','gate back to ALL_PASS (other direction)');
});

// ================================================================= IMG-05 minimized protected read ========================================
await test('IMG-05','protected read: exact grant + certified binding; minimized; root, other scope and plain members refused; lane HELD',async(o,ok)=>{
  const s=await readStatus('cust');o.status={manifest:s.manifest?.id,cases:s.parity_cases?.length,bridges:s.bridge_proposals?.length,lane:s.img_bridge_lane,eligible:s.activation_eligible};
  o.no_source_ref=!JSON.stringify(s).includes(SOURCE_REF)&&!('source_ref' in (s.manifest??{}));
  o.root_owner=await refusal(()=>readStatus('owner'));
  o.root_scope=await refusal(()=>readStatus('owner',{scope:A.R}));
  o.other_scope_reader=await refusal(()=>readStatus('reader2'));
  o.other_scope_own=await refusal(()=>readStatus('reader2',{scope:B2s}));
  o.plain=await refusal(()=>readStatus('plain'));
  o.read_is_attributed=(await admin`SELECT count(*)::int n FROM iam.scope_decision WHERE scope_id=${B1s} AND action_key='ReadProtectedImg' AND principal_id=${P.cust}`)[0].n;
  ok(o.status.manifest===ctx.M1&&o.status.cases===3&&o.status.bridges===1,'status of the certified manifest');
  ok(o.status.lane==='HELD'&&o.status.eligible===false,'IMG_BRIDGE HELD, not eligible');ok(o.no_source_ref,'no source_ref exposed');
  ok(o.root_owner==='42501:authority held','root grants do not read protected data');ok(starts(o.root_scope,'55000:HELD: PROTECTED_SCOPE_NOT_CERTIFIED'),'root scope has no protected binding');
  ok(o.other_scope_reader==='42501:authority held','other-scope grant refused');ok(starts(o.other_scope_own,'55000:HELD: PROTECTED_SCOPE_NOT_CERTIFIED'),'uncertified scope HELD');
  ok(o.plain==='42501:authority held','plain member refused');ok(o.read_is_attributed>=1,'every read is an authority decision');
});

// ================================================================= IMG-06 tenant isolation and no copy (B09 exit) ==========================
await test('IMG-06','B09 exit: protected data never reaches another tenant and is never copied',async(o,ok)=>{
  const a=await census();
  o.read_other_tenant=await refusal(()=>readStatus('intruder'));
  o.read_with_own_tenant=await refusal(()=>readStatus('intruder',{T:X.T}));
  o.copy_same_source=await refusal(()=>reg('intruder',{T:X.T,scope:BXs,sha:SHA1,ev:EV.copyX,legacy:LEGACY,key:'x-copy'}));
  o.copy_same_source_new_key=await refusal(()=>reg('intruder',{T:X.T,scope:BXs,sha:SHA1,ev:EV.copyX,legacy:'legacy:renamed',key:'x-copy2'}));
  o.use_a_manifest=await refusal(()=>proposeBinding('intruder',{T:X.T,scope:BXs,manifest:ctx.M1,ev:EV.baseX}));
  o.record_a_case=await refusal(()=>recordParity('intruder',{T:X.T,case:ctx.C1,receipt:uuid(),hash:EV.rep1.hash,result:'PASS'}));
  o.certify_a_binding=await refusal(()=>certify('intruder',ctx.CB1,{T:X.T}));
  o.revoke_a_binding_in_a=await refusal(()=>revoke('intruder',ctx.CB1));
  o.cross_tenant_writes=!same(a,await census());
  const own=await reg('intruder',{T:X.T,scope:BXs,sha:SHAX,ev:EV.baseX,legacy:LEGACY,key:'x-own'});o.own_tenant_ok=!!own.manifest_id;
  o.app_select=await refusal(()=>w`SELECT count(*) FROM img.protected_baseline_manifest`);
  o.app_insert=await refusal(()=>w`INSERT INTO img.protected_setting (id) VALUES (${uuid()})`);
  o.definer_other_context=await admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${X.T},true)`;
    const r={};for(const t of TABLES)r[t]=(await tx.unsafe(`SELECT count(*)::int n FROM ${t} WHERE tenant_id='${A.T}'`))[0].n;return r;});
  o.definer_no_context=await admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant','',true)`;
    return (await tx`SELECT count(*)::int n FROM img.protected_baseline_manifest`)[0].n;});
  o.source_holders=(await admin`SELECT count(*)::int n, count(DISTINCT tenant_id)::int t FROM img.protected_baseline_manifest WHERE source_sha=${SHA1}`)[0];
  o.x_rows_reference_a=(await admin`SELECT count(*)::int n FROM img.protected_scope_binding b JOIN img.protected_baseline_manifest m ON m.id=b.baseline_manifest_id WHERE b.tenant_id<>m.tenant_id`)[0].n;
  ok(o.read_other_tenant==='42501:authority held'&&o.read_with_own_tenant==='42501:authority held','other tenant cannot read');
  ok(o.copy_same_source==='23505:protected_source_already_claimed'&&o.copy_same_source_new_key==='23505:protected_source_already_claimed','protected source cannot be copied to another tenant');
  ok(o.use_a_manifest==='23503:baseline_manifest_not_found_in_scope','another tenant manifest is invisible');
  ok(o.record_a_case==='42501:authority held'&&o.certify_a_binding==='42501:authority held'&&o.revoke_a_binding_in_a==='42501:authority held','no cross-tenant writes');
  ok(!o.cross_tenant_writes,'cross-tenant attempts wrote nothing');ok(o.own_tenant_ok,'other tenant works on its own data');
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
await test('IMG-08','immutability: no UPDATE, DELETE, TRUNCATE or direct INSERT, even by the database owner',async(o,ok)=>{
  const a=await census();o.update={};o.delete={};o.truncate={};o.insert={};
  for(const t of TABLES){
    o.update[t]=await refusal(()=>admin.unsafe(`UPDATE ${t} SET tenant_id=tenant_id`));
    o.delete[t]=await refusal(()=>admin.unsafe(`DELETE FROM ${t}`));
    o.truncate[t]=await refusal(()=>admin.unsafe(`TRUNCATE ${t} CASCADE`));
    o.insert[t]=await refusal(()=>admin.unsafe(`INSERT INTO ${t} (id) VALUES (gen_random_uuid())`));
  }
  o.changed=!same(a,await census());
  ok(Object.values(o.update).every(v=>starts(v,'23514:')),'UPDATE refused');ok(Object.values(o.delete).every(v=>starts(v,'23514:')),'DELETE refused');
  ok(Object.values(o.truncate).every(v=>starts(v,'23514:')),'TRUNCATE refused');ok(Object.values(o.insert).every(v=>starts(v,'55000:HELD:')),'direct INSERT refused');
  ok(!o.changed,'nothing changed');
});

// ================================================================= IMG-09 receipts, members, audit =========================================
await test('IMG-09','every IMG write is receipted, member-complete and hash-chain audited',async(o,ok)=>{
  o.dispatch=(await admin`SELECT dispatch_key, count(*)::int n FROM img.protected_configuration_receipt WHERE tenant_id=${A.T} GROUP BY 1 ORDER BY 1`);
  o.member_count_mismatch=(await admin`SELECT count(*)::int n FROM img.protected_configuration_receipt r
     WHERE r.member_count<>(SELECT count(*) FROM img.protected_configuration_source_member m WHERE (m.tenant_id,m.receipt_id)=(r.tenant_id,r.id))`)[0].n;
  o.ordinal_gaps=(await admin`SELECT count(*)::int n FROM img.protected_configuration_receipt r
     WHERE (SELECT max(member_ordinal) FROM img.protected_configuration_source_member m WHERE m.receipt_id=r.id)<>r.member_count`)[0].n;
  o.receipt_without_command=(await admin`SELECT count(*)::int n FROM img.protected_configuration_receipt r LEFT JOIN ops.command_receipt c ON (c.tenant_id,c.id)=(r.tenant_id,r.command_receipt_id) WHERE c.id IS NULL`)[0].n;
  o.decision_is_custodian=(await admin`SELECT count(*)::int n FROM img.protected_configuration_receipt r JOIN iam.scope_decision d ON (d.tenant_id,d.id)=(r.tenant_id,r.custodian_decision_id)
     WHERE NOT d.allowed OR d.scope_id<>r.scope_id`)[0].n;
  o.unaudited={};
  for(const t of ['img.protected_baseline_manifest','img.protected_scope_binding','img.parity_case','img.bridge_proposal','img.protected_setting'])
    o.unaudited[t]=(await admin.unsafe(`SELECT count(*)::int n FROM ${t} x WHERE NOT EXISTS (SELECT FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(x.tenant_id,'${t}',x.id))`))[0].n;
  o.chain_breaks=(await admin`SELECT count(*)::int n FROM aud.audit_record a JOIN aud.audit_record p ON (p.tenant_id,p.seq)=(a.tenant_id,a.seq-1)
     WHERE a.tenant_id=${A.T} AND a.previous_hash IS DISTINCT FROM p.record_hash`)[0].n;
  o.recomputed_mismatch=(await admin`SELECT count(*)::int n FROM aud.audit_record a WHERE a.tenant_id=${A.T} AND a.subject_table LIKE 'img.%'
     AND a.record_hash<>aud.audit_record_hash(a.tenant_id,a.seq,a.id,a.actor_id,a.occurrence_id,a.action_key,a.scope_id,a.occurred_at,a.subject_table,a.subject_id,a.payload_hash,a.previous_hash)`)[0].n;
  const d=Object.fromEntries(o.dispatch.map(x=>[x.dispatch_key,x.n]));
  ok(d['CFG-50-RegisterBaselineEvidence']>=2&&d['CFG-50-RecordParityEvidence']===3&&d['CFG-50-ProposeBridge']===1&&d['IMG-CAND-OpenParityCase']===3
     &&d['IMG-CAND-ProposeProtectedScopeBinding']===2&&d['IMG-CAND-CertifyProtectedScopeBinding']===1&&d['IMG-CAND-RevokeProtectedScopeBinding']===1,'one receipt per write, by dispatch');
  ok(o.member_count_mismatch===0&&o.ordinal_gaps===0,'members complete and ordered');ok(o.receipt_without_command===0,'every receipt names its command receipt');
  ok(o.decision_is_custodian===0,'custodian decision is the ALLOW decision at the same scope');
  ok(Object.values(o.unaudited).every(n=>n===0),'every IMG row audited');ok(o.chain_breaks===0&&o.recomputed_mismatch===0,'audit hash chain intact');
});

// ================================================================= IMG-10 IMG_BRIDGE stays HELD ===========================================
await test('IMG-10','IMG_BRIDGE stays HELD: no activation producer; the lane producer refuses IMG_BRIDGE; the lane is not active',async(o,ok)=>{
  o.activation=await refusal(()=>as('cust',tx=>tx`SELECT api.img_request_bridge_activation(${S('cust')},${A.T}::uuid,${ctx.BR}::uuid,'act-1')`));
  o.lane_producer=await refusal(()=>as('owner',tx=>tx`SELECT * FROM api.transition_activation_lane(${S('owner')},'IMG_BRIDGE','ACTIVE',0,${uuid()}::uuid,'lane-1')`));
  o.lane_active=(await admin`SELECT sas.activation_lane_active('IMG_BRIDGE', now()) a`)[0].a;
  o.lane_rows=(await admin`SELECT count(*)::int n FROM sas.activation_policy_version WHERE lane_key='IMG_BRIDGE'`)[0].n;
  o.bridge_states=(await admin`SELECT pg_get_constraintdef(c.oid) d FROM pg_constraint c WHERE c.conrelid='img.bridge_proposal'::regclass AND c.contype='c' AND pg_get_constraintdef(c.oid) LIKE '%state%PROPOSED%'`).map(x=>x.d);
  o.setting_key_absent=(await admin`SELECT count(*)::int n FROM pg_proc WHERE proname='resolve_effective_configuration' AND prosrc LIKE '%img.bridge%'`)[0].n;
  ok(starts(o.activation,'55000:HELD: IMG_BRIDGE_LANE_HELD'),'activation HELD');ok(o.lane_producer==='55000:TransitionActivationLane has no admitted executable producer','lane producer refuses IMG_BRIDGE');
  ok(o.lane_active===false&&o.lane_rows===0,'lane not active, no lane row');ok(o.bridge_states.some(x=>x.includes("'PROPOSED'")),'bridge_proposal state is PROPOSED only');
  ok(o.setting_key_absent===0,'img.bridge setting key absent (Master gap recorded, not invented)');
});

// ---------------------------------------------------------------- report
const out={summary:{total:pass+fail,pass,fail},setup,tests:results};
console.log(JSON.stringify(out,(k,v)=>typeof v==='bigint'?String(v):v,1));
await w.end();await admin.end();
process.exit(fail?1:0);
