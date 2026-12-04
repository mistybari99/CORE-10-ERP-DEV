// Real PostgreSQL + real HTTP: authenticated trust setup (enroll -> independent verify -> activate -> rotate/revoke). SYNTHETIC ceremony rows and
// keys in a throwaway DB; the local JWT stands in for provider sign-in only. Usage: node tests/trust-setup-postgres.mjs <sock> <db>
import assert from 'node:assert/strict';
import {randomUUID as uuid,generateKeyPairSync,sign} from 'node:crypto';
import {exportJWK,generateKeyPair,SignJWT} from 'jose';
import postgres from 'postgres';
import {createApp} from '../src/server.ts';
import {createRootScopeBackend} from '../src/root-scope-backend.ts';
import {createTrustAnchorService,enrollmentDigest,parsePublicKey} from '../src/trust-anchor.ts';
import {createPostgresTrustStore} from '../src/trust-anchor-postgres.ts';
import {createPrincipalResolver} from '../src/trust-setup-route.ts';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const hex=c=>c.repeat(64),DAY=86_400_000;
const P={owner:uuid(),witness:uuid(),holder:uuid(),outsider:uuid()},SUB=Object.fromEntries(Object.keys(P).map(k=>[k,uuid()]));
for(const k of Object.keys(P))await sql`INSERT INTO iam.principal VALUES (${P[k]},1,now(),now(),${SUB[k]},'ACTIVE')`;
const root=uuid();await sql`INSERT INTO sas.platform_root_trust_record (id,root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,policy_version_key,event_kind,previous_root_record_id,effective_at,valid_until)
  VALUES (${root},${P.owner},${hex('a')},${P.witness},${hex('b')},'ts1','ESTABLISH',NULL,${new Date(Date.now()-5*DAY)},NULL)`;

const {publicKey,privateKey}=await generateKeyPair('ES256');const jwk={...await exportJWK(publicKey),kid:'k1',alg:'ES256',use:'sig'};
const trust={issuer:'http://127.0.0.1:9999/auth/v1',audience:'authenticated',algorithm:'ES256',publicKeys:{keys:[jwk]}};
const sid=uuid();
const bearer=async sub=>'Bearer '+await new SignJWT({session_id:sid}).setProtectedHeader({alg:'ES256',kid:'k1'}).setIssuer(trust.issuer).setAudience(trust.audience).setSubject(sub).setExpirationTime('5m').sign(privateKey);
const auth={getUser:async jwt=>{const p=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url'));return {data:{user:{id:p.sub,is_anonymous:false}},error:null};}};
const native=createRootScopeBackend(trust,sql,auth);
const service=createTrustAnchorService(createPostgresTrustStore(sql),{}); // OPERATIONAL: synthetic keys can never resolve here
const app=await new Promise(r=>{const a=createApp({sql,trust,auth},{trustSetup:{service,principalOf:createPrincipalResolver(sql,native.verifySubject)}});a.listen(0,'127.0.0.1',()=>r(a));});
const base='http://127.0.0.1:'+app.address().port;
const call=async(who,op,body)=>{const r=await fetch(base+'/api/v1/trust-setup/'+op,{method:'POST',headers:{'Content-Type':'application/json',...(who?{Authorization:who.startsWith('Bearer')?who:await bearer(SUB[who])}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
const mk=()=>{const {publicKey:pk,privateKey:sk}=generateKeyPairSync('ed25519');const spki=pk.export({type:'spki',format:'der'});return {pub:spki.toString('base64url'),sign:d=>sign(null,Buffer.from(d,'hex'),sk).toString('base64url')};};
const K=mk(),{keyId}=parsePublicKey(K.pub),K2=mk(),{keyId:key2}=parsePublicKey(K2.pub);
const proof=(k,id,holder,enroller)=>k.sign(enrollmentDigest({keyId:id,principalId:holder,rootRecordId:root,enrolledBy:enroller}));
const out={};

// 1. wire shape: exact keys only; no private key, password, actor id or provenance can ride along; unauthenticated never reaches the service
const enrollBody=(o={})=>({principal_id:P.holder,root_record_id:root,public_key:K.pub,proof_signature:proof(K,keyId,P.holder,P.owner),...o});
const shape={};
shape.provenance_on_wire=(await call('owner','enroll',{...enrollBody(),provenance:'SYNTHETIC_TEST'})).status;
shape.private_key_field=(await call('owner','enroll',{...enrollBody(),private_key:'x'})).status;
shape.actor_override=(await call('owner','enroll',{...enrollBody(),enroller_id:P.outsider})).status;
shape.missing_proof=(await call('owner','enroll',(({proof_signature,...r})=>r)(enrollBody()))).status;
shape.unknown_op=(await call('owner','destroy',{key_id:keyId})).status;
shape.no_token=(await call(null,'enroll',enrollBody())).status;
shape.bad_token=(await call('Bearer garbage','enroll',enrollBody())).status;
assert.deepEqual(shape,{provenance_on_wire:400,private_key_field:400,actor_override:400,missing_proof:400,unknown_op:403,no_token:401,bad_token:403});
// 2. enrollment with a proof signed by a different key, or bound to a different enroller, is held; nothing is stored
const enrolled={};
enrolled.proof_by_other_key=(await call('owner','enroll',enrollBody({proof_signature:proof(K2,key2,P.holder,P.owner)}))).status;
enrolled.proof_for_other_enroller=(await call('owner','enroll',enrollBody({proof_signature:proof(K,keyId,P.holder,P.outsider)}))).status;
enrolled.unknown_root=(await call('owner','enroll',enrollBody({root_record_id:uuid()}))).status;
assert.deepEqual(enrolled,{proof_by_other_key:403,proof_for_other_enroller:403,unknown_root:403});
assert.equal(Number((await sql`SELECT count(*) n FROM sas.platform_trust_key`)[0].n),0);
// 3. owner enrolls (principal from the verified session), operational provenance, key stored PUBLIC only
const en=await call('owner','enroll',enrollBody());assert.equal(en.status,201);assert.equal(en.body.key_id,keyId);assert.equal(en.body.provenance,'OPERATIONAL');
assert.equal((await call('owner','enroll',enrollBody())).status,403); // duplicate enrollment
const cols=(await sql`SELECT column_name FROM information_schema.columns WHERE table_schema='sas' AND table_name='platform_trust_key'`).map(r=>r.column_name);
assert.ok(!cols.some(c=>/priv|secret|password/.test(c)));
// 4. independent verification: not the enroller, not the key holder, not an outsider, not with a different fingerprint, not before verify -> activate
const verify={};
verify.enroller=(await call('owner','verify',{key_id:keyId,observed_fingerprint:keyId})).status;
verify.holder=(await call('holder','verify',{key_id:keyId,observed_fingerprint:keyId})).status;
verify.outsider=(await call('outsider','verify',{key_id:keyId,observed_fingerprint:keyId})).status;
verify.wrong_fingerprint=(await call('witness','verify',{key_id:keyId,observed_fingerprint:hex('f')})).status;
verify.unknown_key=(await call('witness','verify',{key_id:hex('e'),observed_fingerprint:hex('e')})).status;
verify.activate_before_verify=(await call('owner','activate',{key_id:keyId})).status;
assert.deepEqual(verify,{enroller:403,holder:403,outsider:403,wrong_fingerprint:403,unknown_key:403,activate_before_verify:403});
assert.equal(await service.resolve(keyId),null); // enrolled but not active: never resolves
const ok=await call('witness','verify',{key_id:keyId,observed_fingerprint:keyId});assert.equal(ok.status,200);assert.equal(ok.body.event.kind,'VERIFIED');
assert.equal(await service.resolve(keyId),null); // verified but not active
// 5. activation only by the enroller; then the key resolves (operational service)
assert.equal((await call('witness','activate',{key_id:keyId})).status,403);assert.equal((await call('outsider','activate',{key_id:keyId})).status,403);
const act=await call('owner','activate',{key_id:keyId});assert.equal(act.status,200);assert.equal(act.body.event.kind,'ACTIVATED');
const resolved=await service.resolve(keyId);assert.equal(resolved.principalId,P.holder);assert.equal(resolved.provenance,'OPERATIONAL');
// 6. revocation: outsider cannot; the root principal can; a revoked key no longer resolves; history is a verified hash chain
assert.equal((await call('outsider','revoke',{key_id:keyId,reason_digest:hex('9')})).status,403);
assert.equal((await call('holder','revoke',{key_id:keyId,reason_digest:hex('9')})).status,403);
assert.equal((await call('owner','revoke',{key_id:keyId,reason_digest:'nothex'})).status,400);
const rev=await call('owner','revoke',{key_id:keyId,reason_digest:hex('9')});assert.equal(rev.status,200);assert.equal(rev.body.event.kind,'REVOKED');
assert.equal(await service.resolve(keyId),null);
const hist=await call('owner','history',{key_id:keyId});assert.deepEqual(hist.body.events.map(e=>e.kind),['ENROLLED','VERIFIED','ACTIVATED','REVOKED']);assert.deepEqual(hist.body.events.map(e=>e.seq),[1,2,3,4]);
assert.equal((await call('owner','history',{key_id:hex('d')})).status,403);
// R4: history is participant-only. The witness and key holder took part in the ceremony; an unrelated authenticated user did not.
for(const who of ['witness','holder'])assert.equal((await call(who,'history',{key_id:keyId})).status,200,'ceremony participant: '+who);
const outsiderHist=await call('outsider','history',{key_id:keyId});assert.equal(outsiderHist.status,403);assert.deepEqual(outsiderHist.body,{code:'held',effect_refs:[]});
assert.equal((await call(null,'history',{key_id:keyId})).status,401);
// 7. uniform refusal body: no reason, digest, principal or SQLSTATE detail leaks
const leak=await call('outsider','revoke',{key_id:keyId,reason_digest:hex('9')});assert.deepEqual(leak.body,{code:'held',effect_refs:[]});
out.shape=shape;out.enrollment=enrolled;out.verify=verify;out.lifecycle=hist.body.events.map(e=>e.kind);
app.close();await sql.end();
console.log(JSON.stringify({trust_setup:'pass',...out}));
