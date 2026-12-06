// Fixture server for tests/settings_live.py: real app + real settings route + real PG store/authority over a throwaway DB.
// The locally minted JWT replaces provider sign-in only. Prints one JSON line {origin,token,...} then serves until stdin closes.
// Usage: node tests/settings-live-server.mjs <sock> <db>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {exportJWK,generateKeyPair,SignJWT} from 'jose';
import postgres from 'postgres';
import {createApp} from '../src/server.ts';
import {createRootScopeBackend} from '../src/root-scope-backend.ts';
import {createWorkspaceResolver} from '../src/workspace-postgres.ts';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createSettingsLifecycle} from '../src/settings-lifecycle-postgres.ts';
import {createPostgresSettingsAuthority,createPostgresSettingsStore,SETTINGS_ACTION_KEYS} from '../src/approval-settings-postgres.ts';
import {maxQualificationAgeMicros} from '../src/approval-policy.ts';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:6,onnotice:()=>{}});
const hex=c=>c.repeat(64),DAY=86_400_000,vf=new Date(Date.now()-3*DAY);
const P={owner:uuid(),reader:uuid(),nogrant:uuid(),denied:uuid(),nomem:uuid(),maker:uuid()},SUB=Object.fromEntries(Object.keys(P).map(k=>[k,uuid()])),PLAN=uuid();
const A={T:uuid(),R:uuid()},B={T:uuid(),R:uuid()},MAND='fixture.mandatory.purchase',OPT='fixture.optional.purchase';
await sql.begin(async tx=>{
  for(const k of Object.keys(P))await tx`INSERT INTO iam.principal VALUES (${P[k]},1,now(),now(),${SUB[k]},'ACTIVE')`;
  await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
    VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;
  for(const X of [A,B]){
    await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint) VALUES (${X.T},1,${vf},${vf},'Synthetic',${PLAN},'RESERVED',${'setup-'+X.T},${P.maker},${hex('c')})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${X.R},${X.T},'TENANT',${vf})`;
    await tx`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${X.T}`;}
});
const mem={};
const member=async(X,k)=>{const id=uuid();mem[k+X.T]=id;await sql`INSERT INTO iam.membership VALUES (${id},${X.T},1,${vf},${vf},${P[k]},${X.R},${vf},NULL,'ACTIVE')`;};
const grant=(X,k,action,effect='ALLOW',from=vf)=>sql`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${vf},${vf},${mem[k+X.T]},${action},${X.R},NULL,NULL,${from},NULL,NULL,${effect})`;
for(const k of ['owner','reader','nogrant','denied'])await member(A,k);
await member(B,'owner'); // member of B with no grants
for(const a of Object.values(SETTINGS_ACTION_KEYS))await grant(A,'owner',a);
await grant(A,'reader',SETTINGS_ACTION_KEYS.READ);
for(const a of Object.values(SETTINGS_ACTION_KEYS))await grant(A,'denied',a);
await grant(A,'denied',SETTINGS_ACTION_KEYS.PROPOSE,'DENY',new Date(vf.getTime()+1000));

const {publicKey,privateKey}=await generateKeyPair('ES256');const jwk={...await exportJWK(publicKey),kid:'k1',alg:'ES256',use:'sig'};
const trust={issuer:'http://127.0.0.1:9999/auth/v1',audience:'authenticated',algorithm:'ES256',publicKeys:{keys:[jwk]}};
const sid=uuid();
const bearer=async sub=>'Bearer '+await new SignJWT({session_id:sid}).setProtectedHeader({alg:'ES256',kid:'k1'}).setIssuer(trust.issuer).setAudience(trust.audience).setSubject(sub).setExpirationTime('5m').sign(privateKey);
const auth={getUser:async jwt=>{const p=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url'));return {data:{user:{id:p.sub,is_anonymous:false}},error:null};}};
const native=createRootScopeBackend(trust,sql,auth);
const service=createApprovalSettingsService(createPostgresSettingsStore(sql),createPostgresSettingsAuthority(sql,native.verifySubject));
// 032: the actions are registered MONETARY through the native writer by the authorized owner (no direct SQL).
const lifecycle=createSettingsLifecycle(sql,createPostgresSettingsAuthority(sql,native.verifySubject),null);
for(const action of [MAND,OPT])await lifecycle.registerActionSubject({authorization:await bearer(SUB.owner),tenantId:A.T,scopeId:A.R,actionKey:action,subjectKind:'MONETARY'});
let mandatoryNull=false;
const mandatoryReview=async(a,t,s,action)=>mandatoryNull?null:action===MAND;
const app=await new Promise(r=>{const a=createApp({sql,trust,auth,browserAuth:{url:'/auth/v1'}},{workspaces:createWorkspaceResolver(sql,native.verifySubject),approvalSettings:{service,mandatoryReview}});a.listen(0,'127.0.0.1',()=>r(a));});
const base='http://127.0.0.1:'+app.address().port;
const call=async(who,op,body,extra={})=>{const r=await fetch(base+'/api/v1/approval-settings/'+op,{method:'POST',headers:{'Content-Type':'application/json',...(who?{Authorization:typeof who==='string'&&who.startsWith('Bearer')?who:await bearer(SUB[who])}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
const ctx=(X,action)=>({tenant_id:X.T,scope_id:X.R,action_key:action});
const params=(action,o={})=>({action_key:action,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,required_reviewer_count:2,...o});
const ownerToken=(await bearer(SUB.owner)).slice(7),readerToken=(await bearer(SUB.reader)).slice(7);
console.log(JSON.stringify({origin:base,owner_token:ownerToken,reader_token:readerToken,owner_subject:SUB.owner,reader_subject:SUB.reader,tenant:A.T,scope:A.R,mandatory_action:MAND,optional_action:OPT}));
process.stdin.resume();process.stdin.on('close',async()=>{app.close();await sql.end();process.exit(0);});
