// Real PostgreSQL + real HTTP: the ACTUAL composition path (src/runtime.ts, the one src/server.ts main uses) wires verified sessions ->
// workspaces -> native authority -> settings/trust routes, stays default-deny when unconfigured, and derives mandatory review from the registry.
// SYNTHETIC principals/keys; the locally minted JWT + stub getUser stand in for the provider sign-in only (real GoTrue is exercised separately).
// Usage: node tests/runtime-compose.mjs <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {createServer} from 'node:http';
import {exportJWK,generateKeyPair,SignJWT} from 'jose';
import postgres from 'postgres';
import {createApp} from '../src/server.ts';
import {readRuntimeConfig,composeRuntime,createProviderSessionClient} from '../src/runtime.ts';
import {SETTINGS_ACTION_KEYS} from '../src/approval-settings-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:6,onnotice:()=>{}});
const hex=c=>c.repeat(64),DAY=86_400_000,vf=new Date(Date.now()-3*DAY);
const P={owner:uuid(),outsider:uuid(),maker:uuid()},SUB=Object.fromEntries(Object.keys(P).map(k=>[k,uuid()])),PLAN=uuid(),T=uuid(),R=uuid(),ACTION='fixture.runtime.purchase';
await sql.begin(async tx=>{
  for(const k of Object.keys(P))await tx`INSERT INTO iam.principal VALUES (${P[k]},1,now(),now(),${SUB[k]},'ACTIVE')`;
  await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
    VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;
  await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint) VALUES (${T},1,${vf},${vf},'Synthetic',${PLAN},'RESERVED','setup-rt',${P.maker},${hex('c')})`;
  await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${R},${T},'TENANT',${vf})`;
  await tx`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${T}`;
});
const mid=uuid();await sql`INSERT INTO iam.membership VALUES (${mid},${T},1,${vf},${vf},${P.owner},${R},${vf},NULL,'ACTIVE')`;
for(const a of Object.values(SETTINGS_ACTION_KEYS))await sql`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${T},1,${vf},${vf},${mid},${a},${R},NULL,NULL,${vf},NULL,NULL,'ALLOW')`;
const mid2=uuid();await sql`INSERT INTO iam.membership VALUES (${mid2},${T},1,${vf},${vf},${P.outsider},${R},${vf},NULL,'ACTIVE')`; // member without any grant
const {publicKey,privateKey}=await generateKeyPair('ES256');const jwk={...await exportJWK(publicKey),kid:'k1',alg:'ES256',use:'sig'};
const issuer='http://127.0.0.1:9999/auth/v1';
const bearer=async sub=>'Bearer '+await new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:'k1'}).setIssuer(issuer).setAudience('authenticated').setSubject(sub).setExpirationTime('5m').sign(privateKey);
const stubAuth={getUser:async jwt=>{const p=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url'));return {data:{user:{id:p.sub,is_anonymous:false}},error:null};}};
const results={};

// 1. configuration: only a COMPLETE configuration composes; a partial one never half-wires the app
const full={C10_DATABASE_URL:'postgres://unused',C10_AUTH_ISSUER:issuer,C10_AUTH_AUDIENCE:'authenticated',C10_AUTH_ALGORITHM:'ES256',C10_AUTH_PUBLIC_KEYS:JSON.stringify({keys:[jwk]}),C10_AUTH_API_URL:'http://127.0.0.1:9999/auth/v1'};
assert.equal(readRuntimeConfig({}),null);
for(const k of Object.keys(full))assert.equal(readRuntimeConfig({...full,[k]:undefined}),null,k);
assert.equal(readRuntimeConfig({...full,C10_AUTH_ISSUER:'  '}),null);
assert.ok(readRuntimeConfig(full));
results.config={complete_only:true};

// 2. unconfigured main path (createApp()) is default-deny for every protected route
const listen=a=>new Promise(r=>{a.listen(0,'127.0.0.1',()=>r(a));});
const url=(srv,p)=>'http://127.0.0.1:'+srv.address().port+p;
const post=async(srv,p,who,body)=>{const r=await fetch(url(srv,p),{method:'POST',headers:{'Content-Type':'application/json',...(who?{Authorization:await bearer(SUB[who])}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json().catch(()=>null)};};
const bare=await listen(createApp());
results.unconfigured={settings:(await post(bare,'/api/v1/approval-settings/catalog','owner',{tenant_id:T,scope_id:R,action_key:ACTION})).status,
  trust:(await post(bare,'/api/v1/trust-setup/history','owner',{key_id:hex('a')})).status,
  session:await (await fetch(url(bare,'/api/v1/session'),{headers:{Authorization:await bearer(SUB.owner)}})).status};
assert.deepEqual([results.unconfigured.settings,results.unconfigured.trust],[403,403]);

// 3. the composed runtime
const cfg=readRuntimeConfig(full);
// The application connects as an ACTUAL restricted role (no table privilege, no bypass); only the trust-ceremony route gets the privileged connection.
const RT='c10_rc_'+uuid().slice(0,8);
await sql.unsafe(`CREATE ROLE ${RT} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const appSql=postgres({host:socketDir,user:RT,database,max:6,onnotice:()=>{}});
assert.equal((await appSql`SELECT current_user::text u`)[0].u,RT);
results.app_role=await appSql`SELECT 1 FROM iam.principal`.then(()=>'READ_ALLOWED',e=>e.code);assert.equal(results.app_role,'42501');
const rt=composeRuntime(cfg,{createApp,sql:appSql,ceremonySql:sql,auth:stubAuth});const app=await listen(rt.app);
const sess=async who=>(await (await fetch(url(app,'/api/v1/session'),{headers:{Authorization:await bearer(SUB[who])}})).json());
const so=await sess('owner');assert.equal(so.authenticated,true);assert.deepEqual(so.workspaces.map(w=>w.tenant_id),[T]);
assert.deepEqual((await sess('outsider')).workspaces.map(w=>w.tenant_id),[T]); // a member sees the workspace; authority is separate
const ctx={tenant_id:T,scope_id:R,action_key:ACTION};
// unregistered action: the registry cannot say whether review is mandatory => held (never defaulted)
assert.equal((await post(app,'/api/v1/approval-settings/catalog','owner',ctx)).status,403);
await rt.lifecycle.registerActionSubject({authorization:await bearer(SUB.owner),tenantId:T,scopeId:R,actionKey:ACTION,subjectKind:'MONETARY'});
const cat=await post(app,'/api/v1/approval-settings/catalog','owner',ctx);assert.equal(cat.status,200);assert.equal(cat.body.mandatory_review,true);
assert.equal((await post(app,'/api/v1/approval-settings/propose','owner',{...ctx,mandatory_review:false,parameters:{}})).status,400,'a client cannot send the mandatory-review flag');
const params={action_key:ACTION,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,required_reviewer_count:2};
assert.equal((await post(app,'/api/v1/approval-settings/propose','owner',{...ctx,parameters:{...params,independent:false}})).status,403,'mandatory independence cannot be waived');
assert.equal((await post(app,'/api/v1/approval-settings/propose','outsider',{...ctx,parameters:params})).status,403,'member without authority');
const prop=await post(app,'/api/v1/approval-settings/propose','owner',{...ctx,parameters:params});assert.equal(prop.status,201);
// saved is never effective: status stays PROPOSED until native publication + adoption exist
assert.equal((await post(app,'/api/v1/approval-settings/status','owner',ctx)).body.status,'PROPOSED');
assert.equal((await post(app,'/api/v1/approval-settings/history','outsider',ctx)).status,403);
// M1b Owner preview rule: the composed runtime (the one the Protected DEV Worker runs) lists only what this database has deployed, decided by
// the server; with no DEMO marker no command is listed or callable, and no B04 screen exists (its reads are not on canonical).
const wsCat=await post(app,'/api/v1/workspace/catalog','owner',{tenant_id:T,scope_id:R});
assert.equal(wsCat.status,200);assert.equal(wsCat.body.visibility,'RELEASED_ONLY');
assert.deepEqual(Object.values(wsCat.body.ops).filter(x=>x.kind==='command'||x.outcome!=='SUPPORTED'),[],'no command and no held step listed');
assert.deepEqual(Object.keys(wsCat.body.screens).filter(id=>id.startsWith('b04_')),[],'no B04 screen');
const hidden=await post(app,'/api/v1/workspace/register_party','owner',{tenant_id:T,scope_id:R,idempotency_key:'rc-hidden',input:{party_name:'DEMO Supplier A',role_key:'SUPPLIER'}});
assert.equal(hidden.status,403);assert.equal(hidden.body.reason,'NOT_RELEASED');
// review round 1 F4: here no subject key is pinned (the Protected DEV condition): every workspace screen needs the status read, which needs a
// bound subject, so exactly the approval-settings link is listed, and every listed read really answers.
// M1b P1 rework (Owner, 2026-12-14 02:00 Asia/Dhaka): the Workspace overview and approval settings stay visible; a read is listed only when
// it actually answers for the signed-in user here. With no subject key pinned, status needs a bound subject (HELD here) and support is
// refused by the database for this owner (no GrantSupport/RevokeSupport), so no read is listed and both are refused before the database.
assert.deepEqual(Object.keys(wsCat.body.screens),['overview','approval']);
const readStatus={};
for(const [op,x] of Object.entries(wsCat.body.ops))if(x.kind==='read'){const r=await post(app,'/api/v1/workspace/'+op,'owner',{tenant_id:T,scope_id:R});
  assert.equal(r.status,200,op+' '+JSON.stringify(r.body));readStatus[op]=r.status;}
assert.deepEqual(readStatus,{},'every listed read answers; here none does');
// status needs a bound subject: not deployed for this caller, refused before the database. support is deployed; called directly (it is not
// in the catalog) it answers for itself: the database's own refusal for this owner, never held and never an outage.
const st=await post(app,'/api/v1/workspace/status','owner',{tenant_id:T,scope_id:R});
assert.deepEqual([st.status,st.body.reason],[403,'NOT_RELEASED'],'status');
const sp=await post(app,'/api/v1/workspace/support','owner',{tenant_id:T,scope_id:R});
assert.deepEqual([sp.status,sp.body.code],[403,'not_authorized'],'support');
results.workspace_console={visibility:wsCat.body.visibility,reads:readStatus,ops:Object.keys(wsCat.body.ops).length,screens:Object.keys(wsCat.body.screens).length,hidden_command:hidden.body.reason};
results.composed={workspaces:'server-resolved',mandatory_from_registry:true,saved_not_effective:true,unauthorized:403};

// 4. trust-setup is mounted by the composition and refuses unrelated authenticated principals
assert.equal((await post(app,'/api/v1/trust-setup/history','outsider',{key_id:hex('a')})).status,403);
assert.equal((await post(app,'/api/v1/trust-setup/history',null,{key_id:hex('a')})).status,401);
results.trust_mounted=true;

// 4b. unconfigured ceremony connection: the trust route is NOT mounted (the restricted application role never carries the ceremony)
const noCeremony=await listen(composeRuntime(cfg,{createApp,sql:appSql,auth:stubAuth}).app);
assert.equal((await post(noCeremony,'/api/v1/trust-setup/history','owner',{key_id:hex('a')})).status,403);
// the new lifecycle operations are denied without authority and never leak a reason
for(const op of ['effective','lifecycle'])assert.equal((await post(app,'/api/v1/approval-settings/'+op,'outsider',ctx)).status,403,op);
assert.equal((await post(app,'/api/v1/approval-settings/end','outsider',{...ctx,kind:'SUSPEND',reason:'x'})).status,403);
assert.equal((await post(app,'/api/v1/approval-settings/end','owner',{...ctx,kind:'DELETE',reason:'x'})).status,400);
assert.equal((await post(app,'/api/v1/approval-settings/publish','owner',{...ctx,settings_version_id:'x'})).status,400);
assert.equal((await post(app,'/api/v1/approval-settings/adopt','owner',{...ctx,publication_id:uuid()})).status,403);
assert.equal((await post(app,'/api/v1/approval-settings/effective','owner',ctx)).body.effective,null,'nothing published: nothing effective');
results.lifecycle_routes={denied_without_authority:true,invalid_rejected:true,nothing_effective:true};
await new Promise(r=>noCeremony.close(r));

// 5. provider session client: success, rejection, malformed provider reply, unreachable provider (all fail closed)
const fake=createServer((req,res)=>{const a=req.headers.authorization;
  if(req.url==='/auth/v1/user'&&a==='Bearer good')return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({id:SUB.owner,is_anonymous:false}));
  if(a==='Bearer weird')return res.writeHead(200,{'Content-Type':'application/json'}).end('{"x":1}');
  res.writeHead(401).end();});
await new Promise(r=>fake.listen(0,'127.0.0.1',r));
const pc=createProviderSessionClient(`http://127.0.0.1:${fake.address().port}/auth/v1`);
assert.equal((await pc.getUser('good')).data.user.id,SUB.owner);assert.equal((await pc.getUser('bad')).data.user,null);assert.equal((await pc.getUser('weird')).data.user,null);
assert.equal((await createProviderSessionClient('http://127.0.0.1:1/auth/v1').getUser('good')).data.user,null);
results.provider_client='fail_closed';
for(const s of [bare,app,fake])await new Promise(r=>s.close(r));
console.log(JSON.stringify({runtime_compose:'pass',...results}));
await appSql.end();await sql.unsafe(`DROP OWNED BY ${RT}`).then(()=>sql.unsafe(`DROP ROLE ${RT}`));await sql.end();
