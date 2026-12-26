// Shared SYNTHETIC harness for the B04 pre-build slice suites (tests/b04-<slice>-postgres.mjs). It is the B03 harness (tests/lib-b03.mjs,
// unchanged and not imported for its harness so that B03 files stay B03-owned) with two additions B04 needs:
//   * setup(worlds, {beforePin}): `beforePin` runs after the tenant worlds exist and BEFORE the synthetic ES256 provider key is pinned in
//     iam.subject_trust_key. The B02 restricted policy pipeline (tests/b02-synthetic-harness.mjs routePolicy: Owner genesis route ->
//     independent review -> register -> publish -> adopt) runs there through the unbound restricted adapters, exactly as the B02 suites run
//     it, so a B04 table that names pol.policy_version gets a REAL published and adopted policy version, never a fabricated parent.
//   * routePolicy(A, action): that pipeline for one MONETARY action at a world's tenant root; returns {policyVersionId}. Several
//     actions may be routed in one world (one support harness per world).
// Everything else (ACTUAL restricted LOGIN role, bind_subject per transaction, census, nothing-written, test runner, NORMAL resource mode,
// finish) is the B03 behaviour, with one addition (card #200): before a suite ends, the wall between workspaces is tried with the suite's own calls.
// Every api.* call that succeeded is made once more, word for word, by the owner of ANOTHER workspace who holds every right there. It must be
// refused as authority (42501); only a command that is on hold for everybody may answer with its hold, and then the same way for a workspace that
// does not exist. Nothing is kept: each of these transactions is rolled back. Any other answer adds the failed case TENANT-WALL.
// Synthetic principals, tenants, keys and data only, in a throwaway database.
import {createHash,generateKeyPairSync,randomUUID as uuid} from 'node:crypto';
import postgres from 'postgres';
import {SignJWT,importJWK} from 'jose';
import {decideFor,seedPlan,world} from './lib-settings-flow.mjs';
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
  const base=['stranger','maker','cfg','rev1','rev2','evaluator','setter','owner','req','sign','publisher','adopter'];
  const P=Object.fromEntries([...new Set([...base,...names])].map(n=>[n,uuid()]));const PLAN=uuid();
  const S=k=>'synthetic-'+k;
  let nk=0;const key=t=>`${tag}-${t}-${run}-${++nk}`;
  // H1 binding with a SYNTHETIC ES256 key
  const ISS='https://synthetic-idp.invalid/auth/v1',AUD='authenticated',KID=`${tag}-${run}`;
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});const j=publicKey.export({format:'jwk'});
  const signKey=await importJWK({...privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
  const token=async k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience(AUD)
    .setSubject(S(k)).setIssuedAt().setExpirationTime('5m').sign(signKey);
  const bound=(k,f,conn=w)=>conn.begin(async tx=>{await tx`SELECT * FROM api.bind_subject(${await token(k)})`;return f(tx);});
  // the calls of a transaction that committed are remembered for the wall; `parts` are the names a suite puts into its text (tx('api'), tx.unsafe('api.'+fn))
  const calls=[],tenants=[],API=/\bapi\.([a-z0-9_]+)\s*\(/;
  const listen=(tx,k,heard)=>{const parts=new WeakMap(),part=v=>v!==null&&typeof v==='object'?parts.get(v):undefined;
    const name=(v,text,make)=>{if(v!==null&&typeof v==='object')parts.set(v,{text,make});return v;};
    const hear=(text,all,send)=>{const values=(all??[]).filter(v=>!part(v)),fn=text.match(API)?.[1];
      if(fn&&values[0]===S(k))heard.push({fn,values,k,send:(q,swap)=>send(q,all.map(v=>part(v)?part(v).make(q):swap(v)))});};
    return new Proxy(tx,{
      apply:(t,_,[text,...v])=>{if(!Array.isArray(text?.raw))return typeof text==='string'?name(t(text,...v),text,q=>q(text,...v)):t(text,...v);
        hear(text.map((s,i)=>s+(i<v.length?part(v[i])?.text??'?':'')).join(''),v,(q,x)=>q(text,...x));return t(text,...v);},
      get:(t,p)=>p==='unsafe'?(text,v,...o)=>{hear(text,v,(q,x)=>q.unsafe(text,x,...o));return name(t.unsafe(text,v,...o),text,q=>q.unsafe(text,v,...o));}
        :typeof t[p]==='function'?t[p].bind(t):t[p]});};
  const as=async(k,f,conn=w)=>{const heard=[],r=await bound(k,tx=>f(listen(tx,k,heard)),conn);calls.push(...heard);return r;};
  let far;
  const wall=async()=>{const seen={},holes=[];let tried=0;
    for(const {k} of far?await admin`SELECT action_key AS k FROM iam.grantable_action WHERE state='SUPPORTED'`:[])await far.grant('stranger',k);
    for(const c of calls){const {fn}=c,T=c.values.find(v=>tenants.includes(v));
      // a call without a workspace has no wall; any other piece of SQL belongs to the transaction it was made in
      if(!T||c.values.some(v=>typeof v?.then==='function')||(seen[fn]=(seen[fn]??0)+1)>4)continue;
      const say=async at=>{const back=new Error('rolled back');
        try{await bound('stranger',async tx=>{const rows=await c.send(tx,v=>v===S(c.k)?S('stranger'):v===T?at:v);back.answer='OK, '+rows.length+' rows';throw back;});}
        catch(e){return e===back?back.answer:fmt(e);}};
      const out=await say(T);tried++;
      if(!out.startsWith('42501:')&&!(out.startsWith('55000:HELD')&&out===await say(uuid())))holes.push(fn+': '+out.slice(0,200));}
    if(holes.length||(!tried&&calls.some(c=>c.values.some(v=>tenants.includes(v)))))
      OUT['TENANT-WALL']={status:'FAIL',observed:{tried},failed:holes.length?holes:['no call could be tried']};};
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
    tenants.push(...Object.values(out).map(x=>x.T));
    far=await world(admin,P,PLAN,`${tag}-far`,['stranger']);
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
  const finish=async(receiptKey)=>{await wall();await w.end();await admin.end();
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
  const vote=async(who,X,id,decision='APPROVE')=>{const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, coalesce(s.default_route_id,s.policy_version_id) route FROM pol.action_request r
      JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${id}`;
    return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${X.T}::uuid,${id}::uuid,${decision},'synthetic review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('ar-rv')})`.then(one));};
  // the same request with the review of two other people
  const approved=async(who,X,q)=>{const r=await ask(who,X,q);await vote('rev1',X,r.request_id);return {...q,review_id:(await vote('rev2',X,r.request_id)).review_id};};
  const change=async(who,X,q,ik)=>set(who,X,await approved(who,X,q),ik);
  return {open,set,ask,vote,approved,change};
}

// The real purchase chain for the L2 command suites (W2, W3): entities, businesses, shops, items, accounts and their roles, and then an order, a
// delivery note, a receipt and a supplier bill, each through its public command. Synthetic data only, in one throwaway database.
// Written directly, disclosed (no admitted writer exists in a test database): legal entities, businesses, shops, storerooms and their scopes, the
// valuation method, accounts and fiscal periods through their synthetic producers. Nothing of an order, a receipt, a bill or a journal is.
export const sha=s=>createHash('sha256').update(s).digest('hex');
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();
// people: {setter, buyer, shop, clerk} of A act as named; X.owner etc. come from the harness
export const purchaseWorld=async(H,A,B)=>{
  const {admin,w,P,S,key,as}=H;
  const entity=async(X,cur='XTS')=>{const E=uuid(),L=uuid();
    await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,${cur},'ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
  const PROFILE=uuid();
  await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04pf-'+PROFILE.slice(0,8)},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
      parameters:{profile_key:'b04pf-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  for(const a of ['CreateSite','CreateLocation']){await A.grant('owner',a);await B.grant('other',a);}
  const FROM=new Date('2025-01-01T00:00:00Z');
  const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04pf-'+Bz.slice(0,8)})`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
    return {id:Bz,scope:SC,E};};
  const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
    await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
      VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'pf-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-pf-'+SI.slice(0,8)},${'0'.repeat(64)})`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,valid_from,valid_to) VALUES (${SC},${X.T},'SITE',${Bz.E},${Bz.id},${SI},now()-interval '10 minutes',NULL)`;
    const L=uuid(),O=uuid(),d2=await decideFor(admin,X,P)(who,'CreateLocation');
    await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${X.T},1,now(),now(),'org.location',${O},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
    await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
      VALUES (${L},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${SI},${'L-'+L.slice(0,8)},'STORE','ACTIVE',NULL,now()-interval '10 minutes',${P[who]},${d2},${O})`;
    return {id:SI,scope:SC,loc:L,biz:Bz};};
  const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
  // one legal entity with a bakery (two shops) and a sweet shop; a second legal entity with one business; another tenant
  const EA=await entity(A),EA2=await entity(A),EB=await entity(B);
  const BAKERY=await business(A,EA.E),SWEETS=await business(A,EA.E),PAINT=await business(A,EA2.E),BB=await business(B,EB.E);
  const MAIN=await site(A,'owner',BAKERY),BRANCH=await site(A,'owner',BAKERY),SWEET=await site(A,'owner',SWEETS),STORE=await site(A,'owner',PAINT),SB=await site(B,'other',BB);
  const RECEIVE=['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence'];
  for(const s of [MAIN,BRANCH,SWEET,STORE])for(const a of RECEIVE)await grantAt(A,'shop',a,s.scope);for(const a of RECEIVE)await grantAt(B,'other',a,SB.scope);
  await A.grant('buyer','AuthorizePurchase');await A.grant('rev1','AuthorizePurchase');await B.grant('other','AuthorizePurchase');await B.grant('owner','AuthorizePurchase');
  for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',a);for(const a of ['RegisterItem','RegisterParty'])await B.grant('other',a);
  const [{n:NUM}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`.then(r=>r.length?r:[{n:null}]);
  if(NUM)await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM},'999')`;   // in this throwaway database only
  const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
  const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
  const NOW0=new Date(),first=new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth(),1)).toISOString().slice(0,10),last=new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+1,0)).toISOString().slice(0,10);
  const W={EA,EA2,EB,BAKERY,SWEETS,PAINT,BB,MAIN,BRANCH,SWEET,STORE,SB,grantAt,unit,account,entity,business,site};
  // what needs the live isolation context (H.normalMode() first)
  W.open=async()=>{
    const U=W.U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),bag:await unit(A.T,'bag50','MASS',2)},UB=W.UB=await unit(B.T,'kg','MASS',3);
    const item=async(who,X,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${X.T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
    const I=W.I={flour:await item('setter',A,'Synthetic flour',U.kg),sugar:await item('setter',A,'Synthetic sugar',U.kg),ghee:await item('setter',A,'Synthetic ghee',U.kg)};W.IB=await item('other',B,'Synthetic other tenant flour',UB);
    const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
    await conv(U.bag,U.kg,'50','1',{item_id:I.flour});await conv(U.g,U.kg,'1','1000');
    for(const b of [BAKERY,SWEETS,PAINT])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
    const profile=(who,X,b,item_id,uom)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${X.T}::uuid, ${tx.json({business_id:b.id,item_id,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,
      can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom})}, ${key('p')})`);
    for(const b of [BAKERY,SWEETS,PAINT])for(const i of Object.values(I))await profile('setter',A,b,i,U.kg);await profile('other',B,BB,W.IB,UB);
    for(const [X,E] of [[A,EA],[A,EA2],[B,EB]])await admin`SELECT api._publish_synthetic_fiscal_period(${X.T}::uuid,${E.E}::uuid,${first}::date,${last}::date)`;
    for(const e of [EA,EA2])await grantAt(A,'setter','SetAccountRole',e.L);await grantAt(B,'other','SetAccountRole',EB.L);
    const role=W.role=(who,X,E,role_key,account_id,over={})=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json({entity_id:E.E,role_key,account_id,expected_revision:0,effective_from:iso(-1000),...over})},${key('role')})`);
    // since 124 an account of a business that differs from the entity's own needs two reviewers: the request they saw, then the command
    const RO=accountRoles(H);let ready;const roleQ=(E,role_key,account_id,over)=>({entity_id:E.E,role_key,account_id,expected_revision:0,...over});
    W.roleApproved=async(who,E,role_key,account_id,over)=>{await (ready??=RO.open(A,[who]));return RO.approved(who,A,roleQ(E,role_key,account_id,over));};
    W.roleReviewed=async(who,E,role_key,account_id,over)=>RO.set(who,A,await W.roleApproved(who,E,role_key,account_id,over));W.roleSet=RO.set;
    W.ACC={};for(const [k,who,X,E] of [['a','setter',A,EA],['a2','setter',A,EA2],['b','other',B,EB]]){const c=W.ACC[k]={INV:await account(X.T,E.E,'1300'),GRNI:await account(X.T,E.E,'2100','LIABILITY'),AP:await account(X.T,E.E,'2000','LIABILITY'),ADV:await account(X.T,E.E,'1500')};
      await role(who,X,E,'INVENTORY',c.INV);await role(who,X,E,'GOODS_RECEIVED_NOT_INVOICED',c.GRNI);if(k!=='a2')await role(who,X,E,'SUPPLIER_PAYABLE',c.AP);await role(who,X,E,'SUPPLIER_ADVANCE',c.ADV);}
    for(const X of [A,B])await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${uuid()},${X.T},'method_version_ref','moving-average/1',${X.R},'c10.stock-valuation-method.r1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`;});
    const party=(who,X,name='Synthetic mill')=>as(who,tx=>tx`SELECT * FROM api.register_party(${S(who)},${X.T}::uuid,${tx.json({party_name:name,party_kind:'ORGANIZATION',roles:[{scope_id:X.R,role_key:'supplier'}]})},${key('party')})`).then(r=>r[0].party_id);
    W.MILL=await party('setter',A);W.TRADER=await party('setter',A,'Synthetic trader');W.SUPB=await party('other',B);
    await sleep(1200);   // the profiles and conversions are in force from here on
  };
  // ---------------------------------------------------------------- an order, approved by two other people (C-024 on the 056 route)
  W.vote=(r,X,id,d='APPROVE')=>as(r,tx=>tx`SELECT * FROM api.cast_review(${S(r)},${X.T}::uuid,${id}::uuid,${d},'synthetic independent review')`);
  W.approve=async(X,asker,action,{amount,currency='XTS',digest},reviewers=['rev1','rev2'])=>{
    const id=one(await as(asker,tx=>tx`SELECT * FROM api.request_effect_approval(${S(asker)},${X.T}::uuid,${X.R}::uuid,${action},${amount},${currency},${digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
    for(const r of reviewers)if(one(await W.vote(r,X,id)).request_state==='APPROVED')break;return id;};   // the default route (K-158) needs one reviewer only
  // lines: [item, quantity, price, unit]
  W.order=async(lines,{X=A,who='buyer',E=EA,sup,limit}={})=>{let n=0;const ls=lines.map(([item_id,qty,price,u])=>({line_key:'L'+(++n),item_id,uom_id:u??(X===B?W.UB:W.U.kg),qty:String(qty),unit_price:String(price)}));
    const q={entity_id:E.E,supplier_id:sup??(X===B?W.SUPB:W.MILL),currency:'XTS',approved_limit:String(limit??lines.reduce((a,[,q0,p])=>a+Math.ceil(Number(q0)*Number(p)+1),0)),lines:ls};
    const [{p}]=await admin`SELECT api._purchase_order_plan(${X.T}::uuid,api._purchase_order_request(${admin.json(q)}::jsonb)) AS p`;
    await W.approve(X,X===A?'buyer':'owner','AuthorizePurchase',{amount:p.approved_limit,currency:p.currency,digest:p.effect_digest});
    const v=await as(who,tx=>tx`SELECT * FROM api.authorize_purchase(${S(who)},${X.T}::uuid,${tx.json(q)},${key('po')})`.then(one));
    const l=await admin`SELECT id FROM pur.purchase_line WHERE po_id=${v.result_id} ORDER BY line_no`;return {id:v.result_id,lines:l.map(x=>x.id),supplier:q.supplier_id,E,X};};
  // ---------------------------------------------------------------- goods received at a shop: the delivery note, then C-025
  let dn=0;
  W.note=async(po,{who='shop',X=A,s=MAIN,doc}={})=>{const text=JSON.stringify(doc??{schema:'c25.goods-receipt-note.synthetic.r1',label:'SYNTHETIC delivery note (NOT OPERATIONAL)',note_no:'DN-'+(++dn),po_id:po.id});
    const i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'GOODS_RECEIPT',intent_key:'gr-'+uuid().slice(0,12),target_key:'goods_receipt',version_key:'c25-r1',target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('intent')})`.then(one));
    return (await as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind:'GOODS_RECEIPT_NOTE',subject_kind:'GOODS_RECEIPT_INTENT',subject_id:i.intent_id,quarantined_object_ref:`${X.T}/${uuid()}`,
      expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC delivery note (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64')})}::jsonb,${key('art')})`.then(one))).artifact_id;};
  // lines: [order line index, quantity, unit, condition]
  W.receive=async(po,lines,{who,X=po.X,s}={})=>{who??=X===B?'other':'shop';s??=X===B?SB:MAIN;const ev=await W.note(po,{who,X,s});
    const q={po_id:po.id,receipt_lines:lines.map(([i,qty,u,condition='ACCEPTED'])=>({po_line_id:po.lines[i],qty_received:String(qty),uom_id:u??(X===B?W.UB:W.U.kg),location_id:s.loc,condition})),actual_at:iso(-100),evidence_ids:[ev]};
    const v=await as(who,tx=>tx`SELECT * FROM api.record_receipt_evidence(${S(who)},${X.T}::uuid,${tx.json(q)},${key('gr')})`.then(one));
    const l=await admin`SELECT id FROM pur.receipt_line WHERE parent_id=${v.result_id} ORDER BY line_no`;return {id:v.result_id,lines:l.map(x=>x.id),s};};
  // goods bought at the market without an order (K-138): the slip, the approval of exactly that purchase, then the command. lines: [item, quantity, price]
  W.direct=async(lines,{X=A,who='shop',s=MAIN,sup=W.MILL}={})=>{
    const total=String(lines.reduce((a,[,q,p])=>a+Number(q)*Number(p),0)),ev=await W.note({},{who,X,s,doc:{schema:'k138.direct-purchase-note.synthetic.r1',label:'SYNTHETIC market slip (NOT OPERATIONAL)',note_no:'M-'+(++dn),supplier_id:sup,total}});
    const q={supplier_id:sup,evidence_id:ev,bought_at:iso(-100),lines:lines.map(([item_id,qty,price],i)=>({line_key:'d'+i,item_id,uom_id:W.U.kg,qty:String(qty),unit_price:String(price),location_id:s.loc}))};
    const [{p}]=await admin`SELECT api._direct_purchase_plan(${X.T}::uuid,api._direct_purchase_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`;
    await W.approve(X,who,'RecordDirectPurchase',{amount:p.amount??p.total,currency:p.currency,digest:p.effect_digest});
    const v=await as(who,tx=>tx`SELECT * FROM api.record_direct_purchase(${S(who)},${X.T}::uuid,${tx.json(q)},${key('dp')})`.then(one));
    const pl=await admin`SELECT id FROM pur.purchase_line WHERE po_id=${v.result_id} ORDER BY line_no`,rl=await admin`SELECT id FROM pur.receipt_line WHERE parent_id=${v.receipt_id} ORDER BY line_no`;
    return {po:{id:v.result_id,lines:pl.map(x=>x.id),supplier:sup,E:EA,X},r:{id:v.receipt_id,lines:rl.map(x=>x.id),s}};};
  // ---------------------------------------------------------------- the supplier's bill (C-026): lines [{line, qty, price, alloc:[[receipt line, quantity, unit]]}]
  let inv=0;
  W.bill=(po,receipts,lines,over={})=>({po_id:po.id,supplier_id:po.supplier,invoice_number:'INV-PF-'+(++inv)+'X',invoice_date:iso().slice(0,10),currency:'XTS',receipt_ids:receipts.map(r=>r.id),
    invoice_lines:lines.map(l=>({po_line_id:po.lines[l.line??0],qty:String(l.qty),unit_price:String(l.price),tax_amount:l.tax??'0',receipt_allocations:l.alloc.map(([receipt_line_id,quantity,u])=>({receipt_line_id,quantity:String(quantity),uom_id:u??(po.X===B?W.UB:W.U.kg)}))})),...over});
  W.match=(who,X,req,ik=key('bill'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.match_supplier_invoice(${S(who)},${X.T}::uuid,${tx.json(req)},${ik})`.then(one),conn);
  // an order of one line, received whole at one shop; bill(over) is the bill that agrees with it
  W.delivered=async({item=W.I.flour,qty=10,price=60,s=MAIN,E=EA,sup}={})=>{const po=await W.order([[item,qty,price]],{E,sup}),r=await W.receive(po,[[0,qty]],{s});
    return {po,r,bill:(over={},l={})=>W.bill(po,[r],[{qty,price,alloc:[[r.lines[0],l.qty??qty]],...l}],over)};};
  // ---------------------------------------------------------------- a bank account, the bank's document and a payment of bills (RegisterBankAccount, C-261)
  let ba=0,tx0=0;
  W.registerBank=(who,X,req,ik=key('ba'))=>as(who,tx=>tx`SELECT * FROM api.register_bank_account(${S(who)},${X.T}::uuid,${tx.json(req)},${ik})`.then(one));
  // its second person (K-161 (5)): the request at the workspace's root, votes on the 052 route, then the same request with review_id by the person who asked
  const typed=new Set();
  W.bankAsk=async(who,X,req)=>{if(!typed.has(X.T)){typed.add(X.T);await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${X.T}::uuid,${X.R}::uuid,'RegisterBankAccount'::text,'NONMONETARY'::text)`);}
    return as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${X.T}::uuid,${X.R}::uuid,'RegisterBankAccount'::text,${tx.json(req)}::jsonb,'synthetic new bank account'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ba-ask')}::text)`.then(one));};
  W.bankVote=async(who,X,id,decision='APPROVE')=>{const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route FROM pol.action_request r
      JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${id}`;
    return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${X.T}::uuid,${id}::uuid,${decision},'synthetic review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('ba-rv')})`.then(one));};
  W.bankReviewed=async(who,X,req)=>{const r=await W.bankAsk(who,X,req);await W.bankVote('rev1',X,r.request_id);return {...req,review_id:(await W.bankVote('rev2',X,r.request_id)).review_id};};
  W.newBank=async(who,X,req,ik)=>W.registerBank(who,X,await W.bankReviewed(who,X,req),ik);
  W.bankReq=(E,ledger_account_id,over={})=>({entity_id:E.E,account_alias:'bank-'+(++ba),currency:'XTS',masked_reference:'**** 0001',ledger_account_id,...over});
  W.adviceText=(t,over={})=>JSON.stringify({schema:'c261.bank-payment-advice.synthetic.r1',label:'SYNTHETIC bank document (NOT OPERATIONAL)',bank_account_id:t.bank_account_id,external_ref:t.external_ref,amount:t.amount,currency:t.currency,actual_at:t.actual_at,...over});
  W.bankIntent=(who,X,E,text,over={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:E.L,intent_kind:'BANK_PAYMENT',intent_key:'bp-'+uuid().slice(0,12),target_key:'bank_payment',version_key:'c261-r1',target_digest:sha(text),expires_at:iso(3_600_000),...over})}::jsonb,${key('intent')})`.then(one)).then(r=>r.intent_id);
  W.bankArtifact=(who,X,E,intent,text,over={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:E.L,kind:'BANK_PAYMENT_ADVICE',subject_kind:'BANK_PAYMENT_INTENT',subject_id:intent,quarantined_object_ref:`${X.T}/${uuid()}`,
    expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC bank document (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one)).then(r=>r.artifact_id);
  W.advice=async(t,{who='payer',X=A,E=EA,over={}}={})=>{const text=W.adviceText(t,over);return W.bankArtifact(who,X,E,await W.bankIntent(who,X,E,text),text);};
  // pairs: [payable, amount]; the document is registered with the payment's own facts unless evidence_id is given
  W.payment=async(bank_account_id,pairs,{amount,party_id=W.MILL,who='payer',X=A,E=EA,...over}={})=>{await sleep(80);   // the bank pays after the bill is in the books
    const t={bank_account_id,party_id,amount:String(amount??pairs.reduce((n,[,a])=>n+Number(a),0)),currency:'XTS',direction:'OUTFLOW',actual_at:iso(-50),external_ref:'TXN-'+(++tx0),...over};
    return {...t,evidence_id:over.evidence_id??await W.advice(t,{who,X,E}),allocations:pairs.map(([open_item_id,a])=>({open_item_id,amount:String(a)}))};};
  W.payPlan=async(X,req)=>(await admin`SELECT api._manual_bank_tender_plan(${X.T}::uuid,api._manual_bank_tender_request(${admin.json(req)}::jsonb)) p`)[0].p;
  W.payApproved=async(req,{who='payer',X=A,reviewers}={})=>{const p=await W.payPlan(X,req);await W.approve(X,who,'RecordManualBankTender',{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
  W.pay=(who,X,req,ik=key('pay'))=>as(who,tx=>tx`SELECT * FROM api.record_manual_bank_tender(${S(who)},${X.T}::uuid,${tx.json(req)},${ik})`.then(one));
  W.usePlan=async(X,req)=>(await admin`SELECT api._advance_use_plan(${X.T}::uuid,api._open_item_allocation_request(${admin.json(req)}::jsonb)) p`)[0].p;
  W.useApproved=async(req,{who='payer',X=A,reviewers}={})=>{const p=await W.usePlan(X,req);await W.approve(X,who,'AllocateOpenItem',{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
  W.use=(who,X,req,ik=key('use'))=>as(who,tx=>tx`SELECT * FROM api.allocate_open_item(${S(who)},${X.T}::uuid,${tx.json(req)},${ik})`.then(one));
  // ---------------------------------------------------------------- a cashier's drawer: the count sheet, then C-201 or C-052 (requests without their evidence)
  W.sheetText=(command,request,over={})=>JSON.stringify({schema:'c201.cash-count-sheet.synthetic.r1',label:'SYNTHETIC cash count sheet (NOT OPERATIONAL)',command,request,...over});
  W.sheetIntent=(who,X,s,text,over={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'CASH_COUNT',intent_key:'cc-'+uuid().slice(0,12),target_key:'cash_count',version_key:'c201-r1',target_digest:sha(text),expires_at:iso(3_600_000),...over})}::jsonb,${key('intent')})`.then(one)).then(r=>r.intent_id);
  W.sheetArtifact=(who,X,s,intent,text,over={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind:'CASH_COUNT_SHEET',subject_kind:'CASH_COUNT_INTENT',subject_id:intent,quarantined_object_ref:`${X.T}/${uuid()}`,
    expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC cash count sheet (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one)).then(r=>r.artifact_id);
  W.sheet=async(who,command,request,{X=A,s=MAIN,over}={})=>{const text=W.sheetText(command,request,over);return W.sheetArtifact(who,X,s,await W.sheetIntent(who,X,s,text),text);};
  W.shift=(who,X,req,ik=key('shift'))=>as(who,tx=>tx`SELECT * FROM api.manage_cash_shift(${S(who)},${X.T}::uuid,${tx.json(req)},${ik})`.then(one));
  W.handover=(who,X,req,ik=key('hand'))=>as(who,tx=>tx`SELECT * FROM api.record_cash_handover(${S(who)},${X.T}::uuid,${tx.json(req)},${ik})`.then(one));
  W.diffPlan=async(X,req)=>(await admin`SELECT api._cash_difference_plan(${X.T}::uuid,api._manage_cash_shift_request(${admin.json(req)}::jsonb)) p`)[0].p;
  // a posted bill of one order received at one shop: its payable
  W.payable=async(o={},who='clerk')=>{const d=await W.delivered(o),v=await W.match(who,A,d.bill());return (await W.projection(v)).open_item_ids[0];};
  W.position=(X,id)=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${X.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT api._open_item_position(${X.T}::uuid,${id}::uuid) r`)[0].r;});
  W.whileSuspended=async(X,f)=>{const set=s=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state=${s} WHERE id=${X.T}`;});await set('SUSPENDED');try{return await f();}finally{await set('ACTIVE');}};
  W.projection=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
  W.balance=async acc=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${acc}`)[0].b;
  return W;
};
