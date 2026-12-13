// UI-F1 proof (from ui/workspace d71277a ui/handoff/UI-F1, plan Q02a; SYNTHETIC data, throwaway database). The ACTUAL composed runtime (src/runtime.ts composeRuntime) over an
// ACTUAL restricted LOGIN role, AFTER a provider key is pinned in iam.subject_trust_key (040: from then on every api.* call needs a bound
// subject). Red on the tree without the UI-F1 runtime bind (ui/handoff/UI-F1/runtime-bind.patch) (/api/v1/session answers 503, no workspace); green with it.
//   F1-01 pinned key: the owner's session is authenticated and lists exactly its workspace, and the owner's settings history read is
//         allowed (200): the settings authority and store bind (review round 1 F1). The catalog of an unregistered action is held (403);
//         that route answers held for every failure, so it alone shows nothing about binding (review round 2 R2-SEC-4).
//   F1-02 pinned key: a member without grants still sees the workspace (membership is not authority) and is refused the same settings read
//         the owner is allowed (403).
//   F1-03 pinned key: a token signed by an UNPINNED key (same subject, same issuer) is answered as not signed in (200, not 503), no workspace.
//   F1-04 pinned key: an outsider (a member of another tenant only) is authenticated and sees only its own workspace, not the fixture's.
//   F1-05 pinned key: ResolveScope (POST /api/v1/commands/ResolveScope) binds its membership and denial reads: the owner, the outsider and a
//         token of an unpinned key are each answered REJECTED (403), never RETRYABLE_FAILURE (503) (review round 1 F2, F4). The owner holds a
//         direct DENY on ResolveScope at the root, so only a bound membership read followed by a bound denial read gives the owner the
//         direct-denial answer ('Choose another action in this workspace.'); the outsider and the unpinned token get 'Select an authorized
//         workspace.' (review round 2 R2-T1 / R2-SEC-1).
// Usage: node tests/runtime-bound-session.mjs <unix-socket-dir> <database>
import {randomUUID as uuid} from 'node:crypto';
import {exportJWK,generateKeyPair,SignJWT} from 'jose';
import postgres from 'postgres';
import {createApp} from '../src/server.ts';
import {readRuntimeConfig,composeRuntime} from '../src/runtime.ts';
import {SETTINGS_ACTION_KEYS} from '../src/approval-settings-postgres.ts';
import {semanticHash} from '../src/contract.ts';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:6,onnotice:()=>{}});
const hex=c=>c.repeat(64),DAY=86_400_000,vf=new Date(Date.now()-3*DAY);
const P={owner:uuid(),member:uuid(),outsider:uuid(),maker:uuid()},SUB=Object.fromEntries(Object.keys(P).map(k=>[k,uuid()])),PLAN=uuid(),T=uuid(),R=uuid(),T2=uuid(),R2=uuid();
await sql.begin(async tx=>{
  for(const k of Object.keys(P))await tx`INSERT INTO iam.principal VALUES (${P[k]},1,now(),now(),${SUB[k]},'ACTIVE')`;
  await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
    VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;
  for(const [t,r,name,key] of [[T,R,'Synthetic','setup-f1'],[T2,R2,'Synthetic other','setup-f1b']]){
    await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint) VALUES (${t},1,${vf},${vf},${name},${PLAN},'RESERVED',${key},${P.maker},${hex('c')})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${r},${t},'TENANT',${vf})`;
    await tx`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${t}`;}
});
const member=async(p,t,r)=>{const id=uuid();await sql`INSERT INTO iam.membership VALUES (${id},${t},1,${vf},${vf},${p},${r},${vf},NULL,'ACTIVE')`;return id;};
const mid=await member(P.owner,T,R);await member(P.member,T,R);await member(P.outsider,T2,R2);
for(const a of Object.values(SETTINGS_ACTION_KEYS))await sql`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${T},1,${vf},${vf},${mid},${a},${R},NULL,NULL,${vf},NULL,NULL,'ALLOW')`;
// review round 2 R2-T1: a direct root DENY on ResolveScope for the owner (parent_grant_id NULL), read only after a matched membership.
await sql`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${T},1,${vf},${vf},${mid},'ResolveScope',${R},NULL,NULL,${vf},NULL,NULL,'DENY')`;
const issuer='https://synthetic-idp.invalid/auth/v1';
const keyPair=async kid=>{const {publicKey,privateKey}=await generateKeyPair('ES256');return {kid,privateKey,jwk:{...await exportJWK(publicKey),kid,alg:'ES256',use:'sig'}};};
const pinned=await keyPair('f1-pinned'),stray=await keyPair('f1-stray');
const bearer=async(sub,k=pinned)=>'Bearer '+await new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:k.kid}).setIssuer(issuer).setAudience('authenticated')
  .setSubject(sub).setIssuedAt().setExpirationTime('5m').sign(k.privateKey);
// the provider session lookup is the only stub (the app's own verification still checks the signature against the configured public keys)
const stubAuth={getUser:async jwt=>{const p=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url'));return {data:{user:{id:p.sub,is_anonymous:false}},error:null};}};
await sql`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
  VALUES (${issuer},'authenticated',${pinned.kid},'ES256',${Buffer.from(pinned.jwk.x,'base64url')},${Buffer.from(pinned.jwk.y,'base64url')})`;
const cfg=readRuntimeConfig({C10_DATABASE_URL:'postgres://unused',C10_AUTH_ISSUER:issuer,C10_AUTH_AUDIENCE:'authenticated',C10_AUTH_ALGORITHM:'ES256',
  C10_AUTH_PUBLIC_KEYS:JSON.stringify({keys:[pinned.jwk,stray.jwk]}),C10_AUTH_API_URL:'http://127.0.0.1:9/auth/v1'});
const RT='c10_f1_'+uuid().slice(0,8);
await sql.unsafe(`CREATE ROLE ${RT} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const appSql=postgres({host:socketDir,user:RT,database,max:6,onnotice:()=>{}});
const rt=composeRuntime(cfg,{createApp,sql:appSql,auth:stubAuth});
const app=await new Promise(r=>{rt.app.listen(0,'127.0.0.1',()=>r(rt.app));});
const url=p=>'http://127.0.0.1:'+app.address().port+p;
const session=async auth=>{const r=await fetch(url('/api/v1/session'),{headers:{Authorization:auth}});return {status:r.status,body:await r.json().catch(()=>null)};};
const post=async(p,auth,body)=>{const r=await fetch(url(p),{method:'POST',headers:{'Content-Type':'application/json',Authorization:auth},body:JSON.stringify(body)});return r.status;};
const OUT={};
const test=async(id,f)=>{const obs={},fails=[];const ok=(c,l)=>{if(!c)fails.push(l);};
  try{await f(obs,ok);}catch(e){fails.push('exception: '+(e?.message??e));}
  OUT[id]={status:fails.length?'FAIL':'PASS',observed:obs,...(fails.length?{failed:fails}:{})};};
const ws=b=>(b?.workspaces??[]).map(w=>w.tenant_id);
await test('F1-01',async(o,ok)=>{
  const s=await session(await bearer(SUB.owner));o.session={status:s.status,authenticated:s.body?.authenticated,workspaces:ws(s.body)};
  ok(s.status===200&&s.body?.authenticated===true,'owner session authenticated (not 503)');ok(JSON.stringify(ws(s.body))===JSON.stringify([T]),'exactly the owner workspace');
  o.catalog=await post('/api/v1/approval-settings/catalog',await bearer(SUB.owner),{tenant_id:T,scope_id:R,action_key:'fixture.f1.unregistered'});
  ok(o.catalog===403,'the catalog of an unregistered action is held (403); this route answers held for every failure, so binding is shown by history below');
  o.history=await post('/api/v1/approval-settings/history',await bearer(SUB.owner),{tenant_id:T,scope_id:R,action_key:'fixture.f1.unregistered'});
  ok(o.history===200,'the owner (all settings grants) is allowed the settings history read: authority and store are bound');
});
await test('F1-02',async(o,ok)=>{
  const s=await session(await bearer(SUB.member));o.session={status:s.status,authenticated:s.body?.authenticated,workspaces:ws(s.body)};
  ok(s.status===200&&s.body?.authenticated===true&&JSON.stringify(ws(s.body))===JSON.stringify([T]),'member sees its workspace');
  o.settings=await post('/api/v1/approval-settings/history',await bearer(SUB.member),{tenant_id:T,scope_id:R,action_key:'fixture.f1.unregistered'});ok(o.settings===403,'member without grants refused the read the owner is allowed (F1-01)');
});
await test('F1-03',async(o,ok)=>{
  const s=await session(await bearer(SUB.owner,stray));o.session={status:s.status,authenticated:s.body?.authenticated,workspaces:ws(s.body)};
  ok(s.status===200&&s.body?.authenticated===false&&ws(s.body).length===0,'a token of an unpinned key is answered as not signed in (200, not 503) and lists nothing');
});
await test('F1-04',async(o,ok)=>{
  const s=await session(await bearer(SUB.outsider));o.session={status:s.status,authenticated:s.body?.authenticated,workspaces:ws(s.body)};
  ok(s.status===200&&s.body?.authenticated===true&&JSON.stringify(ws(s.body))===JSON.stringify([T2]),'the outsider is authenticated and sees only its own workspace');
});
const resolveScope=async(auth,t,r)=>{const payload={action_key:'ResolveScope',scope_id:r};
  const envelope={command_id:uuid(),tenant_id:t,action:'ResolveScope',contract_version:'0.3-audit-candidate',idempotency_key:'f1-'+uuid(),scope_id:r,
    occurred_at:new Date().toISOString(),correlation_id:uuid(),payload_hash:semanticHash(payload),channel:'WEB'};
  const res=await fetch(url('/api/v1/commands/ResolveScope'),{method:'POST',headers:{'Content-Type':'application/json',Authorization:auth},body:JSON.stringify({envelope,payload})});
  const b=await res.json().catch(()=>null);return {status:res.status,envelope_status:b?.envelope?.status,error_code:b?.envelope?.error_code,next:b?.envelope?.safe_next_action};};
await test('F1-05',async(o,ok)=>{
  o.owner=await resolveScope(await bearer(SUB.owner),T,R);o.outsider=await resolveScope(await bearer(SUB.outsider),T,R);o.unpinned=await resolveScope(await bearer(SUB.owner,stray),T,R);
  for(const k of ['owner','outsider','unpinned'])ok(o[k].status===403&&o[k].envelope_status==='REJECTED','ResolveScope '+k+': REJECTED (403), not RETRYABLE_FAILURE');
  ok(o.owner.next==='Choose another action in this workspace.','owner: the bound membership read matched and the bound denial read found the direct DENY');
  for(const k of ['outsider','unpinned'])ok(o[k].next==='Select an authorized workspace.','ResolveScope '+k+': no membership, so no denial read');
});
app.close();await rt.close();await sql.end();
const failed=Object.entries(OUT).filter(([,v])=>v.status!=='PASS').map(([k])=>k);
console.log(JSON.stringify({ui_f1_runtime_bound_session:failed.length?'fail':'pass',failed,tests:OUT},null,1));
process.exit(failed.length?1:0);
