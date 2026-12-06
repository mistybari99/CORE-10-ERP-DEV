// Real PostgreSQL + real HTTP: authenticated workspace -> settings route -> native authority decision -> PG store (proposal/history/audit).
// SYNTHETIC principals/keys in a throwaway DB; the local JWT stands in for the provider sign-in only. Usage: node tests/settings-authority-postgres.mjs <sock> <db>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {exportJWK,generateKeyPair,SignJWT} from 'jose';
import postgres from 'postgres';
import {createApp} from '../src/server.ts';
import {createRootScopeBackend} from '../src/root-scope-backend.ts';
import {createWorkspaceResolver} from '../src/workspace-postgres.ts';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createPostgresSettingsAuthority,createPostgresSettingsStore,SETTINGS_ACTION_KEYS} from '../src/approval-settings-postgres.ts';
import {maxQualificationAgeMicros} from '../src/approval-policy.ts';
import {createSettingsLifecycle} from '../src/settings-lifecycle-postgres.ts';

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
// 032: settings apply only to an action registered MONETARY by an authorized principal (register_action grant); registered through the native writer.
const settingsAuthority=createPostgresSettingsAuthority(sql,native.verifySubject);
const lifecycle=createSettingsLifecycle(sql,settingsAuthority,null);
for(const action of [MAND,OPT])await lifecycle.registerActionSubject({authorization:await bearer(SUB.owner),tenantId:A.T,scopeId:A.R,actionKey:action,subjectKind:'MONETARY'});
let mandatoryNull=false;
const mandatoryReview=async(a,t,s,action)=>mandatoryNull?null:action===MAND;
const app=await new Promise(r=>{const a=createApp({sql,trust,auth},{workspaces:createWorkspaceResolver(sql,native.verifySubject),approvalSettings:{service,mandatoryReview}});a.listen(0,'127.0.0.1',()=>r(a));});
const base='http://127.0.0.1:'+app.address().port;
const call=async(who,op,body,extra={})=>{const r=await fetch(base+'/api/v1/approval-settings/'+op,{method:'POST',headers:{'Content-Type':'application/json',...(who?{Authorization:typeof who==='string'&&who.startsWith('Bearer')?who:await bearer(SUB[who])}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
const ctx=(X,action)=>({tenant_id:X.T,scope_id:X.R,action_key:action});
const params=(action,o={})=>({action_key:action,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,required_reviewer_count:2,...o});
const out={};

// 1. session lists server-resolved workspaces for the owner (A and B), none for a principal with no membership
const sess=async who=>(await (await fetch(base+'/api/v1/session',{headers:{Authorization:await bearer(SUB[who])}})).json());
const so=await sess('owner');assert.equal(so.authenticated,true);assert.deepEqual(so.workspaces.map(w=>w.tenant_id).sort(),[A.T,B.T].sort());
assert.deepEqual((await sess('nomem')).workspaces,[]);
// 2. catalog carries qualification age as a value-free custom field; independence is the only recommended option
const cat=await call('owner','catalog',ctx(A,MAND));assert.equal(cat.status,200);assert.equal(cat.body.mandatory_review,true);
const qf=cat.body.fields.find(f=>f.field==='qualification_age_minutes');assert.deepEqual([qf.custom,qf.options.length],[true,0]);
const ind=cat.body.fields.find(f=>f.field==='independent');assert.deepEqual(ind.options.map(o=>o.id),['independent.required']);
assert.deepEqual((await call('owner','catalog',ctx(A,OPT))).body.fields.find(f=>f.field==='independent').options.map(o=>o.id),['independent.required','independent.not_required']);
// 3. unconfigured -> SETUP_REQUIRED; empty history
assert.equal((await call('owner','status',ctx(A,MAND))).body.status,'SETUP_REQUIRED');assert.deepEqual((await call('owner','history',ctx(A,MAND))).body.versions,[]);
// 4. proposal by the authorized owner -> recorded, PROPOSED, never EFFECTIVE; history shows the validated qualification age
const p1=await call('owner','propose',{...ctx(A,MAND),parameters:params(MAND)});assert.equal(p1.status,201);assert.equal(p1.body.version.version_no,1);
assert.equal(p1.body.version.parameters.qualification_age_minutes,5);assert.equal(maxQualificationAgeMicros(p1.body.version.parameters),'300000000');
assert.equal((await call('owner','status',ctx(A,MAND))).body.status,'PROPOSED');
// 5. validation + mandatory review + duplicate + unknown fields
const refused={};
refused.mandatory_waived=(await call('owner','propose',{...ctx(A,MAND),parameters:params(MAND,{independent:false,threshold_amount:'1001'})})).status;
refused.no_qual_age=(await call('owner','propose',{...ctx(A,MAND),parameters:(({qualification_age_minutes,...r})=>r)(params(MAND,{threshold_amount:'1002'}))})).status;
refused.zero_qual_age=(await call('owner','propose',{...ctx(A,MAND),parameters:params(MAND,{qualification_age_minutes:0,threshold_amount:'1003'})})).status;
// M041: the reviewer count is Owner-entered, never defaulted; a missing or out-of-range count is refused before anything is stored.
refused.no_quorum=(await call('owner','propose',{...ctx(A,MAND),parameters:(({required_reviewer_count,...r})=>r)(params(MAND,{threshold_amount:'1006'}))})).status;
refused.zero_quorum=(await call('owner','propose',{...ctx(A,MAND),parameters:params(MAND,{required_reviewer_count:0,threshold_amount:'1007'})})).status;
refused.quorum_over_max=(await call('owner','propose',{...ctx(A,MAND),parameters:params(MAND,{required_reviewer_count:21,threshold_amount:'1008'})})).status;
refused.duplicate=(await call('owner','propose',{...ctx(A,MAND),parameters:params(MAND)})).status;
refused.wrong_action=(await call('owner','propose',{...ctx(A,MAND),parameters:params(OPT,{threshold_amount:'1004'})})).status;
refused.client_mandatory_review=(await call('owner','propose',{...ctx(A,MAND),parameters:params(MAND,{threshold_amount:'1005'}),mandatory_review:false})).status;
for(const [k,v] of Object.entries(refused))assert.ok([400,403].includes(v),k+':'+v);
assert.equal(refused.client_mandatory_review,400);
// 6. authority negatives: read-only, no grant, DENY, no membership, unknown token, no token, other tenant, cross-tenant scope
const neg={};
neg.reader_propose=(await call('reader','propose',{...ctx(A,MAND),parameters:params(MAND,{threshold_amount:'2001'})})).status;
neg.reader_read=(await call('reader','history',ctx(A,MAND))).status;
neg.nogrant_read=(await call('nogrant','history',ctx(A,MAND))).status;
neg.denied_propose=(await call('denied','propose',{...ctx(A,MAND),parameters:params(MAND,{threshold_amount:'2002'})})).status;
neg.denied_read=(await call('denied','history',ctx(A,MAND))).status;
neg.nomem_read=(await call('nomem','history',ctx(A,MAND))).status;
neg.bad_token=(await call('Bearer garbage','history',ctx(A,MAND))).status;
neg.no_token=(await call(null,'history',ctx(A,MAND))).status;
neg.other_tenant=(await call('owner','history',ctx(B,MAND))).status;
neg.cross_scope=(await call('owner','history',{tenant_id:A.T,scope_id:B.R,action_key:MAND})).status;
neg.reader_withdraw=(await call('reader','withdraw',ctx(A,MAND))).status;
assert.deepEqual(neg,{reader_propose:403,reader_read:200,nogrant_read:403,denied_propose:403,denied_read:200,nomem_read:403,bad_token:403,no_token:401,other_tenant:403,cross_scope:403,reader_withdraw:403});
mandatoryNull=true;assert.equal((await call('owner','catalog',ctx(A,MAND))).status,403);mandatoryNull=false; // unresolvable mandatory-review basis holds
// 7. configurable maker-checker where review is NOT mandatory: alternative accepted; where mandatory it was refused above
const alt=await call('owner','propose',{...ctx(A,OPT),parameters:params(OPT,{independent:false,qualification_age_minutes:90})});assert.equal(alt.status,201);assert.equal(alt.body.version.parameters.independent,false);
// 8. new version supersedes (versioned), withdraw, full history/audit chain
const p2=await call('owner','propose',{...ctx(A,MAND),parameters:params(MAND,{threshold_amount:'1500',qualification_age_minutes:10})});assert.equal(p2.status,201);
assert.equal(p2.body.version.supersedes_id,p1.body.version.id);assert.equal(p2.body.version.version_no,2);
const wd=await call('owner','withdraw',ctx(A,MAND));assert.equal(wd.status,200);assert.equal(wd.body.version.state,'WITHDRAWN');
const hist=(await call('owner','history',ctx(A,MAND))).body.versions;assert.deepEqual(hist.map(v=>[v.version_no,v.state]),[[1,'PROPOSED'],[2,'PROPOSED'],[3,'WITHDRAWN']]);
assert.equal((await call('owner','status',ctx(A,MAND))).body.status,'SETUP_REQUIRED');
// 9. every recorded version is backed by a real, native, same-tenant ALLOW decision for the owner; audit rows exist for each
const bound=await sql`SELECT count(*) AS n FROM pol.approval_settings_version v JOIN iam.scope_decision d ON d.id=v.authority_decision_id
  WHERE v.tenant_id=${A.T} AND d.tenant_id=v.tenant_id AND d.principal_id=v.actor_id AND d.allowed AND d.reason_code='NATIVE_PRODUCER' AND d.scope_id=v.scope_id`;
const total=await sql`SELECT count(*) AS n FROM pol.approval_settings_version WHERE tenant_id=${A.T}`;
const audits=await sql`SELECT count(*) AS n FROM pol.approval_settings_audit WHERE tenant_id=${A.T}`;
assert.equal(Number(bound[0].n),Number(total[0].n));assert.equal(Number(audits[0].n),Number(total[0].n));assert.equal(Number(total[0].n),4);
// 10. nothing leaked into other tenants; no effective policy, publication or adoption was created by settings
const [x]=await sql`SELECT (SELECT count(*) FROM pol.approval_settings_version WHERE tenant_id=${B.T}) b,(SELECT count(*) FROM pol.policy_version) pv,(SELECT count(*) FROM pol.action_request) ra`;
assert.deepEqual([Number(x.b),Number(x.pv),Number(x.ra)],[0,0,0]);
out.refused=refused;out.authority=neg;out.versions=hist.length+1;out.decisions_bound=Number(bound[0].n);
app.close();await sql.end();
console.log(JSON.stringify({settings_authority:'pass',...out}));
