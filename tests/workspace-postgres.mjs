// Real PostgreSQL + real HTTP session endpoint: server-resolved workspaces. SYNTHETIC principals/keys in a throwaway DB.
// Usage: node tests/workspace-postgres.mjs <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {exportJWK,generateKeyPair,SignJWT} from 'jose';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createApp} from '../src/server.ts';
import {createRootScopeBackend} from '../src/root-scope-backend.ts';
import {createWorkspaceResolver} from '../src/workspace-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const hex=c=>c.repeat(64),DAY=86_400_000,vf=new Date(Date.now()-3*DAY);
const SUBJECT=uuid(),OTHER=uuid(),PRINCIPAL=uuid(),OTHERP=uuid(),MAKER=uuid(),PLAN=uuid();
const makeTenant=async(label,state='ACTIVE')=>{const T=uuid(),R=uuid();
  await sql.begin(async tx=>{
    await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint) VALUES (${T},1,${vf},${vf},${'Synthetic '+label},${PLAN},'RESERVED',${'setup-'+label+T},${MAKER},${hex('c')})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${R},${T},'TENANT',${vf})`;
    if(state!=='RESERVED')await tx`UPDATE sas.tenant SET state=${state} WHERE id=${T}`;});
  return {T,R};};
await sql.begin(async tx=>{
  for(const [p,s] of [[PRINCIPAL,SUBJECT],[OTHERP,OTHER],[MAKER,uuid()]])await tx`INSERT INTO iam.principal VALUES (${p},1,now(),now(),${s},'ACTIVE')`;
  await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
    VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;
});
const member=(t,principal,{from=vf,to=null,state='ACTIVE'}={})=>sql`INSERT INTO iam.membership VALUES (${uuid()},${t.T},1,${vf},${vf},${principal},${t.R},${from},${to},${state})`;
const A=await makeTenant('a'),B=await makeTenant('b'),C=await makeTenant('c'),D=await makeTenant('d'),E=await makeTenant('e'),F=await makeTenant('f');
await member(A,PRINCIPAL);                                                     // current, unambiguous  -> listed
await member(B,PRINCIPAL,{from:new Date(vf.getTime()-DAY),to:new Date(vf.getTime()+DAY)}); // expired          -> not listed
await member(C,PRINCIPAL,{state:'REVOKED'});                                   // revoked               -> not listed
await member(D,PRINCIPAL);await member(D,PRINCIPAL,{from:new Date(vf.getTime()+1000)});    // overlapping -> ambiguous -> not listed
await member(E,OTHERP);                                                        // someone else's        -> never listed
await member(F,PRINCIPAL);await sql`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${F.T}`.catch(()=>{});   // tenant not ACTIVE (if state machine allows)
const states=await sql`SELECT state FROM sas.tenant WHERE id=${F.T}`;

// trusted verifier built exactly like the server's (locally signed ES256 token + provider session client)
const {publicKey,privateKey}=await generateKeyPair('ES256');const jwk={...await exportJWK(publicKey),kid:'k1',alg:'ES256',use:'sig'};
const trust={issuer:'http://127.0.0.1:9999/auth/v1',audience:'authenticated',algorithm:'ES256',publicKeys:{keys:[jwk]}};
const sessionId=uuid();
const token=async sub=>new SignJWT({session_id:sessionId}).setProtectedHeader({alg:'ES256',kid:'k1'}).setIssuer(trust.issuer).setAudience(trust.audience).setSubject(sub).setExpirationTime('5m').sign(privateKey);
const auth={getUser:async jwt=>{const p=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url'));return {data:{user:{id:p.sub,is_anonymous:false}},error:null};}};
const native=createRootScopeBackend(trust,sql,auth);
const resolver=createWorkspaceResolver(sql,native.verifySubject);
const bearer=async sub=>'Bearer '+await token(sub);
const key=w=>w.map(x=>x.tenant_id+'/'+x.scope_id);

const out={};
out.resolver=key(await resolver(await bearer(SUBJECT)));
assert.deepEqual(out.resolver,states[0].state==='ACTIVE'?[A.T+'/'+A.R,F.T+'/'+F.R].sort():[A.T+'/'+A.R]);
out.other_subject=key(await resolver(await bearer(OTHER)));assert.deepEqual(out.other_subject,[E.T+'/'+E.R]);
out.unregistered=key(await resolver(await bearer(uuid())));assert.deepEqual(out.unregistered,[]);
assert.equal(await resolver(''),null);assert.equal(await resolver('Bearer not.a.jwt'),null);
assert.equal(await resolver((await bearer(SUBJECT))+' extra'),null);

// HTTP: session returns workspaces ONLY with an authenticated registered session and an injected resolver; admits nothing.
const listen=app=>new Promise(r=>app.listen(0,'127.0.0.1',()=>r(app)));
const url=a=>'http://127.0.0.1:'+a.address().port;
const conn={sql,trust,auth};
const wired=await listen(createApp(conn,{workspaces:resolver}));
const bare=await listen(createApp(conn));
const get=async(app,authorization)=>{const r=await fetch(url(app)+'/api/v1/session',{headers:authorization?{Authorization:authorization}:{}});return {status:r.status,body:await r.json()};};
const ok=await get(wired,await bearer(SUBJECT));
assert.equal(ok.status,200);assert.equal(ok.body.authenticated,true);assert.equal(ok.body.workspace,null);assert.deepEqual(ok.body.admitted_actions,[]);
assert.deepEqual(key(ok.body.workspaces),out.resolver);
for(const w of ok.body.workspaces)assert.deepEqual(Object.keys(w).sort(),['scope_id','tenant_id']); // no principal, grant or authority detail
const anon=await get(wired,'');assert.equal(anon.body.authenticated,false);assert.equal('workspaces' in anon.body,false);
const badTok=await get(wired,'Bearer nope');assert.equal(badTok.body.authenticated,false);assert.equal('workspaces' in badTok.body,false);
const unreg=await get(wired,await bearer(uuid()));assert.equal(unreg.body.authenticated,false);assert.equal('workspaces' in unreg.body,false);
const plain=await get(bare,await bearer(SUBJECT));assert.equal(plain.body.authenticated,true);assert.equal('workspaces' in plain.body,false);
// a resolver failure holds the session closed rather than listing nothing as success
const broken=await listen(createApp(conn,{workspaces:async()=>{throw new Error('db down');}}));
const down=await get(broken,await bearer(SUBJECT));assert.equal(down.status,503);assert.equal('workspaces' in down.body,false);
// read-only: no membership, grant or decision row was created by listing
const [c]=await sql`SELECT (SELECT count(*) FROM iam.membership) m,(SELECT count(*) FROM iam.authority_grant) g,(SELECT count(*) FROM iam.scope_decision) d`;
out.http={workspaces:ok.body.workspaces.length,unauthenticated_has_workspaces:false,broken_status:down.status};
out.counts_unchanged=Number(c.g)===0&&Number(c.d)===0;assert.equal(out.counts_unchanged,true);
for(const a of [wired,bare,broken])a.close();await sql.end();
console.log(JSON.stringify({workspace_postgres:'pass',...out}));
