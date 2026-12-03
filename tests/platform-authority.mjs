// Disposable offline signatures only. The restore file contains public keys, digests,
// and detached signatures; the issuer and every signing private key stay in memory.
import assert from 'node:assert/strict';
import {createHash, createPublicKey, generateKeyPairSync, sign} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {generateKeyPair, exportJWK, SignJWT} from 'jose';
import postgres from 'postgres';
import {semanticHash} from '../src/contract.ts';
import {createSubjectVerifier} from '../src/verified-subject.ts';
import {createPlatformAuthorityVerifier} from '../src/platform-authority.ts';

const [, , socket, database, mode, publicFile] = process.argv;
const sql=postgres({path:join(socket,'.s.PGSQL.5432'),database,username:'postgres',password:'',ssl:false,max:1,onnotice:()=>{}});
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=uid(600), root=uid(601), rotated=uid(602), witness=uid(603), executor=uid(604);
const domain='isolated.synthetic.core10', capability='fixture.platform.provision', policy='approved.fixture.v1';
const protocol='core10.platform-authority.v1', action='ProvisionTenant', action_version='0.4-semantic-audit-candidate';
const digest=(purpose,facts)=>semanticHash({protocol,domain,capability_key:capability,action,action_version,purpose,facts});
const pubId=key=>createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex');
const issuer=await generateKeyPair('ES256');
const trust={issuer:'urn:fixture:local:identity',audience:'urn:fixture:erp',algorithm:'ES256',publicKeys:{keys:[await exportJWK(issuer.publicKey)]}};
const subjectVerifier=createSubjectVerifier(trust);
async function bearer(subject) {
 const token=await new SignJWT({sub:subject,role:'Owner'}).setIssuer(trust.issuer).setAudience(trust.audience)
   .setExpirationTime('2m').setProtectedHeader({alg:'ES256'}).sign(issuer.privateKey);
 return 'Bearer '+token;
}
const auth=await bearer('test-platform-604'), outsider=await bearer('synthetic-b01');
const now=BigInt(Date.now())*1000n, day=86400000000n;
const at=offset=>(now+BigInt(offset)*day).toString();
const timestamp=micros=>micros===null?null:new Date(Number(BigInt(micros)/1000n)).toISOString();
let proof, keys;
const signers=new Map();
if(mode==='restore') {
 ({proof,keys}=JSON.parse(await readFile(publicFile,'utf8')));
} else {
 for (const n of [600,601,602,603,604]) signers.set(uid(n),generateKeyPairSync('ed25519'));
 keys=[...signers].map(([principalId,{publicKey}])=>({principalId,pem:publicKey.export({type:'spki',format:'pem'})}));
 proof={validFrom:at(-9),validUntil:at(2),headId:null,headDigest:null,ceremonies:{},grants:{}};
}
const pin={domain,capabilityKey:capability,ownerPrincipalId:owner,policyVersions:[policy],keys:keys.map(k=>({principalId:k.principalId,publicKey:createPublicKey(k.pem)}))};
const resolve=createPlatformAuthorityVerifier(sql,subjectVerifier,pin,async()=>proof);
function signed(principalId,message) {
 const key=signers.get(principalId);
 return {principalId,keyId:pubId(key.publicKey),signature:sign(null,Buffer.from(message,'hex'),key.privateKey).toString('base64url')};
}
function signedDigest(message,attestation){return semanticHash({message,attestation});}
async function insertRoot(n,who,event,prior,when,until=7) {
 const row={id:uid(n),root_principal_id:who,independent_witness_principal_id:witness,policy_version_key:policy,event_kind:event,
  previous_root_record_id:prior?.id??null,effective_at:at(when),valid_until:until===null?null:at(until)};
 const rootKeyId=pubId(signers.get(who).publicKey);
 const facts={record:row,rootKeyId,priorCeremonyDigest:prior?.ceremony_evidence_digest??null};
 const mandate=digest('owner-mandate',facts);
 const ownerSignature=signed(owner,mandate);
 const owner_authorization_digest=signedDigest(mandate,ownerSignature);
 const ceremony=digest('independent-ceremony',{...facts,owner_authorization_digest});
 const witnessSignature=signed(witness,ceremony);
 const ceremony_evidence_digest=signedDigest(ceremony,witnessSignature);
 await sql`INSERT INTO sas.platform_root_trust_record ${sql({...row,effective_at:timestamp(row.effective_at),valid_until:timestamp(row.valid_until),owner_authorization_digest,ceremony_evidence_digest})}`;
 proof.ceremonies[row.id]={rootKeyId,ownerSignature,witnessSignature};proof.headId=row.id;proof.headDigest=ceremony_evidence_digest;
 return {...row,ceremony_evidence_digest};
}
async function insertGrant(n,event,when,until,opts={}) {
 const row={id:uid(n),principal_id:executor,capability_key:capability,scope_kind:'PLATFORM',tenant_id:null,valid_from:at(when),valid_to:at(until),
    state:'ACTIVE',root_trust_record_id:event.id,...opts};
 const msg=digest('restricted-grant',{record:row,ceremony_evidence_digest:event.ceremony_evidence_digest});
 const signature=signed(event.root_principal_id,msg);
 const authority_evidence_digest=signedDigest(msg,signature);
 await sql`INSERT INTO sas.platform_authority_grant ${sql({...row,valid_from:timestamp(row.valid_from),valid_to:timestamp(row.valid_to),authority_evidence_digest})}`;
 proof.grants[row.id]=signature;
 return row;
}
try {
 assert.equal(await resolve(outsider),null);
 assert.equal(await resolve(undefined),null);
 if(mode==='restore') {
   const restored=await resolve(auth); assert.equal(restored?.root_record_id,proof.headId); assert.equal(restored?.grant_id,uid(652));
   const current=structuredClone(proof); proof.headDigest='f'.repeat(64); assert.equal(await resolve(auth),null);
   proof=current;console.log('RESTORE original signed history and current checkpoint recognized; mismatched external checkpoint held');
 } else {
   assert.equal(await resolve(auth),null);
   for(const n of [600,601,602,603,604])await sql`INSERT INTO iam.principal VALUES(${uid(n)},1,now(),now(),${'test-platform-'+n},'ACTIVE')`;
   const genesis=await insertRoot(640,root,'ESTABLISH',null,-8);
   const g1=await insertGrant(650,genesis,-7,5);
   let fact=await resolve(auth); assert.equal(fact?.actor_id,executor);assert.equal(fact?.grant_id,g1.id);assert.equal(fact?.root_record_id,genesis.id);
   assert.equal((await resolve(auth))?.grant_id,g1.id);
   const current=structuredClone(proof);
   for(const damage of [
    p=>{p.ceremonies[genesis.id].witnessSignature=p.ceremonies[genesis.id].ownerSignature;},
    p=>{p.ceremonies[genesis.id].ownerSignature.signature='A'.repeat(86);},
    p=>{p.ceremonies[genesis.id].rootKeyId=pubId(signers.get(witness).publicKey);},
    p=>{delete p.grants[g1.id];},p=>{p.headDigest='0'.repeat(64);},p=>{p.validUntil=at(-1);}
   ]){proof=structuredClone(current);damage(proof);assert.equal(await resolve(auth),null);}
   proof=structuredClone(current);
   assert.equal(await createPlatformAuthorityVerifier(sql,subjectVerifier,{...pin,domain:'other.deployment'},async()=>proof)(auth),null);
   assert.throws(()=>createPlatformAuthorityVerifier(sql,subjectVerifier,{...pin,keys:[...pin.keys,{principalId:uid(699),publicKey:pin.keys[0].publicKey}]},async()=>proof));
   await insertGrant(660,genesis,-6,-1);
   await insertGrant(661,genesis,-5,5,{scope_kind:'TENANT',tenant_id:uid(3)});
   await insertGrant(662,genesis,-4,5,{capability_key:'fixture.other'});
   assert.equal((await resolve(auth))?.grant_id,g1.id);
   await insertGrant(663,genesis,-3,5);assert.equal(await resolve(auth),null);
   await sql`UPDATE sas.platform_authority_grant SET state='REVOKED' WHERE id=${uid(663)}`;
   assert.equal((await resolve(auth))?.grant_id,g1.id);
   await assert.rejects(sql`UPDATE sas.platform_authority_grant SET state='ACTIVE' WHERE id=${uid(663)}`, {code:'23514'});
   const revoke=await insertRoot(641,root,'REVOKE',genesis,-4,null);
   assert.equal(await resolve(auth),null);
   const successor=await insertRoot(642,rotated,'ROTATE',revoke,-3);
   assert.equal(await resolve(auth),null);
   await insertGrant(651,successor,-2,4); assert.equal((await resolve(auth))?.grant_id,uid(651));
   const revoked=await insertRoot(643,rotated,'REVOKE',successor,-1,null);assert.equal(await resolve(auth),null);
   const recovered=await insertRoot(644,root,'RECOVER',revoked,0);
   await insertGrant(652,recovered,0,3);assert.equal((await resolve(auth))?.grant_id,uid(652));
   const after=structuredClone(proof);
   proof=current;assert.equal(await resolve(auth),null);proof=after;
   await sql`UPDATE iam.principal SET state='SUSPENDED' WHERE id=${witness}`;assert.equal(await resolve(auth),null);
   await sql`UPDATE iam.principal SET state='ACTIVE' WHERE id=${witness}`;
   assert.equal((await resolve(auth))?.grant_id,uid(652));assert.equal(await resolve(outsider),null);
   await writeFile(publicFile,JSON.stringify({proof,keys}),{mode:0o600});
   console.log('PASS distinct actor JWT, offline Owner and witness, signed grant, ordinary tenant denial, ambiguity, expiry, scoped grant, revocation, rotate/recover, stale checkpoint and replay');
 }
} finally {await sql.end();}
