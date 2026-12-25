// Shared SYNTHETIC harness for the B04 pre-build slice suites (tests/b04-<slice>-postgres.mjs). It is the B03 harness (tests/lib-b03.mjs,
// unchanged and not imported for its harness so that B03 files stay B03-owned) with two additions B04 needs:
//   * setup(worlds, {beforePin}): `beforePin` runs after the tenant worlds exist and BEFORE the synthetic ES256 provider key is pinned in
//     iam.subject_trust_key. The B02 restricted policy pipeline (tests/b02-synthetic-harness.mjs routePolicy: Owner genesis route ->
//     independent review -> register -> publish -> adopt) runs there through the unbound restricted adapters, exactly as the B02 suites run
//     it, so a B04 table that names pol.policy_version gets a REAL published and adopted policy version, never a fabricated parent.
//   * routePolicy(A, action): that pipeline for one MONETARY action at a world's tenant root; returns {policyVersionId}. Several
//     actions may be routed in one world (one support harness per world).
// Everything else (ACTUAL restricted LOGIN role, bind_subject per transaction, census, nothing-written, test runner, NORMAL resource mode,
// finish) is the B03 behaviour. Synthetic principals, tenants, keys and data only, in a throwaway database.
import {createHash,generateKeyPairSync,randomUUID as uuid} from 'node:crypto';
import postgres from 'postgres';
import {SignJWT,importJWK} from 'jose';
import {seedPlan,world} from './lib-settings-flow.mjs';
import {provisionIsolation,syntheticRoot,platformGrant} from './lib-synthetic-root.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {settingsArtifactBytes} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';

export {uuid};
export const fmt=e=>e?.code?`${e.code}:${e.message}`:String(e?.message??e);
export const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return fmt(e);}};
export const one=r=>r[0];
export const DAY=86_400_000;
export const UNBOUND='42501:subject is not verified in this transaction',AUTH='42501:authority held';
// the members tests/b02-synthetic-harness.mjs routePolicy needs in a world (ROUTE_ROLES)
export const ROUTE_MEMBERS=['owner','req','sign','publisher','adopter','rev1','rev2'];

export async function harness(tag,names){
  const [mode,socketDir,database]=process.argv.slice(2);
  if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
  const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
  const run=uuid().slice(0,8),W=`c10_${tag}_w_${run}`;
  await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
  const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
  const base=['maker','cfg','rev1','rev2','evaluator','setter','owner','req','sign','publisher','adopter'];
  const P=Object.fromEntries([...new Set([...base,...names])].map(n=>[n,uuid()]));const PLAN=uuid();
  const S=k=>'synthetic-'+k;
  let nk=0;const key=t=>`${tag}-${t}-${run}-${++nk}`;
  // H1 binding with a SYNTHETIC ES256 key
  const ISS='https://synthetic-idp.invalid/auth/v1',AUD='authenticated',KID=`${tag}-${run}`;
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});const j=publicKey.export({format:'jwk'});
  const signKey=await importJWK({...privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
  const token=async k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience(AUD)
    .setSubject(S(k)).setIssuedAt().setExpirationTime('5m').sign(signKey);
  const as=(k,f,conn=w)=>conn.begin(async tx=>{await tx`SELECT * FROM api.bind_subject(${await token(k)})`;return f(tx);});
  const unbound=(f,conn=w)=>conn.begin(tx=>f(tx));
  const census=async()=>{const rows=await admin`SELECT n.nspname||'.'||c.relname AS t,
      (xpath('/row/c/text()',query_to_xml(format('SELECT count(*) AS c FROM %I.%I',n.nspname,c.relname),false,true,'')))[1]::text::bigint AS n
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')`;
    return Object.fromEntries(rows.map(r=>[r.t,Number(r.n)]));};
  const delta=(a,b)=>{const d={};for(const k of new Set([...Object.keys(a),...Object.keys(b)])){if(k==='iam.subject_binding')continue;
    const x=(b[k]??0)-(a[k]??0);if(x)d[k]=x;}return d;};
  const nw=async f=>{const a=await census();const out=await refusal(f);const b=await census();return {out,changed:delta(a,b)};};
  const OUT={};
  const test=async(id,f)=>{const obs={},fails=[];const ok=(c,l)=>{if(!c)fails.push(l);};
    try{await f(obs,ok);}catch(e){fails.push('exception: '+fmt(e));}
    OUT[id]={status:fails.length?'FAIL':'PASS',observed:obs,...(fails.length?{failed:fails}:{})};};
  // A recorded re-entry item: never a pass, never dropped (tests/postgres.py requires a non-empty not_run_reentry list).
  const notRun=(id,why,reentry)=>{OUT[id]={status:'NOT_RUN',observed:{why,not_run_reentry:reentry}};};
  // the B02 restricted pipeline, unbound (only valid before the key is pinned: afterwards every api call must be bound)
  const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
  const tok=k=>'sub:synthetic-'+k;
  const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
  const service=createApprovalSettingsService(rt.store,rt.authority);
  const {seedEvidence}=makeFixtures(admin,P.maker);
  let pinned=false;
  // one support harness per world, so a second routed action in the same world reuses its grants (its own de-duplication)
  const harnesses=new Map();
  const routePolicy=async(A,action)=>{if(pinned)throw new Error('routePolicy runs only before the provider key is pinned (beforePin)');
    if(!harnesses.has(A.T)){harnesses.set(A.T,supportHarness({admin,rt,service,seedEvidence,tok,P,A}));return harnesses.get(A.T).routePolicy({action});}
    return routeNext(A,action);};
  // a further MONETARY action in a world that already has its first (genesis) policy: the ordinary route of the same pipeline, without the
  // Owner genesis ceremony (once per scope and family): register the action subject, propose, independently reviewed definition
  // registration and publication (quorum 2, rev1 + rev2), publish, adopt. The grants are the first route's.
  const routeNext=async(A,action)=>{
    const vote=(k,requestId)=>rt.life.castReview({authorization:tok(k),tenantId:A.T,requestId,decision:'APPROVE',reason:'synthetic review'});
    const approve=async id=>{let last;for(const k of ['rev1','rev2'])last=await vote(k,id);return last;};
    await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:action,subjectKind:'MONETARY'});
    const params={action_key:action,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,
      qualification_age_minutes:5,required_reviewer_count:2};
    const v=await service.propose(tok('owner'),A.T,A.R,action,false,params);
    const ev=await seedEvidence(A.T,A.R,A.vf,{key:'route-'+uuid().slice(0,8),body:settingsArtifactBytes(v.parameters).toString('utf8')});
    if(ev.hash!==v.artifactHash)throw new Error('artifact hash mismatch');
    const base={tenantId:A.T,scopeId:A.R,actionKey:action,settingsVersionId:v.id,authorization:tok('req')};
    const reg=await rt.life.requestDefinitionRegistration({...base,reviewUntil:new Date(Date.now()+DAY)});
    const r=await approve(reg.requestId);
    const def=await rt.life.registerDefinition({authorization:tok('req'),tenantId:A.T,scopeId:A.R,approvalId:r.decisionId,versionKey:'route-'+uuid().slice(0,6),
      schemaVersion:'fixture.v1',artifactId:ev.artifact});
    const effFrom=new Date(Math.ceil((Date.now()+3000)/1000)*1000);
    const prq=await rt.life.requestPolicyPublication({...base,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,reviewUntil:new Date(Date.now()+DAY)});
    const p=await approve(prq.requestId);
    const pub=await rt.life.publishSettings({authorization:tok('publisher'),tenantId:A.T,scopeId:A.R,actionKey:action,settingsVersionId:v.id,approvalId:p.decisionId,
      ruleDefinitionId:def.definitionId,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,schemaVersion:'fixture.v1'});
    await new Promise(res=>setTimeout(res,Math.max(0,effFrom.getTime()-Date.now()+300)));
    await rt.life.adopt({authorization:tok('adopter'),tenantId:A.T,scopeId:A.R,actionKey:action,publicationId:pub.publicationId});
    return {policyVersionId:pub.policyVersionId,quorum:2};};
  const setup=async(worlds,{beforePin}={})=>{
    await seedPlan(admin,P,PLAN);
    const out={};for(const [wname,members] of Object.entries(worlds))out[wname]=await world(admin,P,PLAN,`${tag}-${wname}`,members);
    const extra=beforePin?await beforePin(out):undefined;
    await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
      VALUES (${ISS},${AUD},${KID},'ES256',${Buffer.from(j.x,'base64url')},${Buffer.from(j.y,'base64url')})`;
    pinned=true;
    return {...out,extra};};
  // NORMAL resource mode (OPTIONAL work admitted): the B03 harness flow, unchanged.
  const ENV='synthetic-dev',PROV='synthetic-provider',PROJ='proj-'+tag;
  const normalMode=async()=>{
    const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
    const marker=pre??await provisionIsolation(admin,database);const root=await syntheticRoot(admin);
    for(const [k,c] of [['cfg','ConfigureResourcePolicy'],['rev1','ReviewAction'],['rev2','ReviewAction'],['evaluator','EvaluateResourceBudget'],['setter','SetResourceMode']])
      await platformGrant(admin,root,{principal:P[k],capability:c,tenant:null});
    const rq=one(await as('cfg',tx=>tx`SELECT * FROM api.request_resource_policy(${S('cfg')},60,80,90,60,2,${new Date(Date.now()+3_600_000)},${key('req')})`));
    for(const rv of ['rev1','rev2'])await as(rv,tx=>tx`SELECT * FROM api.review_resource_policy(${S(rv)},${rq.request_id},'APPROVE','reviewed')`);
    await as('cfg',tx=>tx`SELECT * FROM api.apply_resource_policy(${S('cfg')},${rq.request_id})`);
    await admin`INSERT INTO sas.resource_project_binding (id,environment,provider,project_ref,isolation_marker_id,recorded_at) VALUES (${uuid()},${ENV},${PROV},${PROJ},NULL,now())`;
    const ev=await as('evaluator',async tx=>{const at=new Date(Date.now()-1000),id=uuid(),b=Buffer.from(JSON.stringify({project:PROJ,fixture:uuid()}));
      await admin`INSERT INTO sas.resource_measurement_evidence (id,environment,provider,project_ref,content_hash,media_type,object_bytes,isolation_marker_id,recorded_at)
        VALUES (${id},${ENV},${PROV},${PROJ},${createHash('sha256').update(b).digest('hex')},'application/json',${b},NULL,now())`;
      const mx=[{metric_key:'storage',measurement_status:'MEASURED',unit:'bytes',window_start:new Date(at.getTime()-1_800_000).toISOString(),
        window_end:new Date(at.getTime()-500).toISOString(),evidence_ref:id,usage:'10',quota:'100'}];
      return tx`SELECT * FROM api.evaluate_resource_budget(${S('evaluator')},${ENV},${PROV},${PROJ},${at},${tx.json(mx)},${key('eval')})`.then(one);});
    const [b]=await admin`SELECT id FROM sas.resource_budget WHERE project_ref=${PROJ} ORDER BY created_at DESC LIMIT 1`;
    const set=one(await as('setter',tx=>tx`SELECT * FROM api.set_resource_mode(${S('setter')},${b.id},'NORMAL','synthetic B04 suite: optional work admitted',0,${key('mode')})`));
    const [adm]=await admin`SELECT sas.resource_admission(${ENV},${PROV},${PROJ},'OPTIONAL',clock_timestamp()) AS o`;
    return {marker,evaluated:ev.resource_mode,mode:set.resource_mode,optional:adm.o};};
  const finish=async(receiptKey)=>{await w.end();await admin.end();
    const failed=Object.entries(OUT).filter(([,v])=>v.status!=='PASS'&&v.status!=='NOT_RUN').map(([k])=>k);  // NOT_RUN: recorded re-entry items, never a pass
    console.log(JSON.stringify({[receiptKey]:failed.length?'fail':'pass',failed,tests:OUT},null,1));
    process.exit(failed.length?1:0);};
  return {admin,w,P,PLAN,S,key,as,unbound,census,delta,nw,test,notRun,setup,finish,normalMode,routePolicy,seedEvidence,OUT,run,K};
}

// SetAccountRole (migration 124, C-312) as the engine suites use it. Giving a role its first account needs nobody else; a change of what is
// already there is reviewed by other people through the 052 route: the request without review_id at the tenant's scope, two APPROVE votes
// (rev1, rev2 of ROUTE_MEMBERS), then the same request with review_id by the person who asked. SYNTHETIC data only. The world needs one
// routePolicy (above), which gives it its reviewers.
export function accountRoles(H){
  const {admin,w,S,key,as}=H;
  // once per world: SetAccountRole is a NONMONETARY action of the tenant, and these people may ask for a change
  const open=async(X,people)=>{await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${X.T}::uuid,${X.R}::uuid,'SetAccountRole'::text,'NONMONETARY'::text)`);
    for(const k of people)await X.grant(k,'SetAccountRole');};
  const set=(who,X,q,ik=key('ar'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
  const ask=(who,X,q,action='SetAccountRole')=>as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${X.T}::uuid,${X.R}::uuid,${action}::text,${tx.json(q)}::jsonb,'synthetic change of an account role'::text,
    '{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ar-ask')}::text)`.then(one));
  const vote=async(who,X,id,decision='APPROVE')=>{const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route FROM pol.action_request r
      JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${id}`;
    return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${X.T}::uuid,${id}::uuid,${decision},'synthetic review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('ar-rv')})`.then(one));};
  // the same request with the review of two other people
  const approved=async(who,X,q)=>{const r=await ask(who,X,q);await vote('rev1',X,r.request_id);return {...q,review_id:(await vote('rev2',X,r.request_id)).review_id};};
  const change=async(who,X,q,ik)=>set(who,X,await approved(who,X,q),ik);
  return {open,set,ask,vote,approved,change};
}
