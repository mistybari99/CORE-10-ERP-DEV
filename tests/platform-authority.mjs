// Disposable offline signatures only. The restore file contains public keys, digests,
// and detached signatures; the issuer and every signing private key stay in memory.
import assert from 'node:assert/strict';
import {createHash, createPublicKey, generateKeyPairSync, sign} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {generateKeyPair, exportJWK, SignJWT} from 'jose';
import postgres from 'postgres';
import {semanticHash} from '../src/contract.ts';
import {checkAuthorityFreshness} from './platform-authority-freshness.mjs';
import {createSubjectVerifier} from '../src/verified-subject.ts';
import {createPlatformAuthorityVerifier,createPlatformProofVerifier} from '../src/platform-authority.ts';

const [, , socket, database, mode, publicFile] = process.argv;
const sql=postgres({path:join(socket,'.s.PGSQL.5432'),database,username:'postgres',password:'',ssl:false,max:1,onnotice:()=>{}});
// A distinct committed fixture lets the production verifier use its own pool
// without weakening its rejection of caller-owned PostgreSQL snapshots.
let variantNumber=0;
async function withVariant(run) {
  const name='authority_variant_'+process.pid+'_'+(++variantNumber);
  await sql`CREATE DATABASE ${sql(name)} TEMPLATE ${sql(database)}`;
  const variant=postgres({path:join(socket,'.s.PGSQL.5432'),database:name,username:'postgres',password:'',ssl:false,max:1,onnotice:()=>{}});
  try {return await run(variant);}
  finally {await variant.end();await sql`DROP DATABASE ${sql(name)}`;}
}
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=uid(600), root=uid(601), rotated=uid(602), witness=uid(603), executor=uid(604);
const domain='isolated.synthetic.core10', capability='fixture.platform.provision', policy='approved.fixture.v1';
const protocol='core10.platform-authority.v1', action='ProvisionTenant', action_version='0.4-semantic-audit-candidate';
const bindings={
  ProvisionTenant:{action,action_version,scope_kind:'PLATFORM',capability_key:capability},
  'sas.activation_scope_registry':{action:'sas.activation_scope_registry',action_version:'07E15',scope_kind:'PLATFORM',capability_key:'fixture.platform.scope_register'},
  'sas.platform_activation_review':{action:'sas.platform_activation_review',action_version:'07E15',scope_kind:'PLATFORM',capability_key:'fixture.platform.review'}
};
const digest=(purpose,facts)=>semanticHash({protocol,domain,purpose,facts});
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
if(mode!=='seed') {
 ({proof,keys}=JSON.parse(await readFile(publicFile,'utf8')));
} else {
 for (const n of [600,601,602,603,604]) signers.set(uid(n),generateKeyPairSync('ed25519'));
 keys=[...signers].map(([principalId,{publicKey}])=>({principalId,pem:publicKey.export({type:'spki',format:'pem'})}));
 proof={validFrom:at(-9),validUntil:at(2),headId:null,headDigest:null,ceremonies:{},grants:{}};
}
const pin={domain,capabilityKey:capability,scopeRegistrarCapabilityKey:bindings['sas.activation_scope_registry'].capability_key,independentReviewerCapabilityKey:bindings['sas.platform_activation_review'].capability_key,ownerPrincipalId:owner,policyVersions:[policy],keys:keys.map(k=>({principalId:k.principalId,publicKey:createPublicKey(k.pem)}))};
const resolve=createPlatformAuthorityVerifier(sql,subjectVerifier,pin,async()=>proof);
function signed(principalId,message,key=signers.get(principalId)) {
 return {principalId,keyId:pubId(key.publicKey),signature:sign(null,Buffer.from(message,'hex'),key.privateKey).toString('base64url')};
}
function signedDigest(message,attestation){return semanticHash({message,attestation});}
async function insertRoot(n,who,event,prior,when,until=7,db=sql,rootKey=signers.get(who),mandateSigner=owner) {
 const row={id:uid(n),root_principal_id:who,independent_witness_principal_id:witness,policy_version_key:policy,event_kind:event,
  previous_root_record_id:prior?.id??null,effective_at:at(when),valid_until:until===null?null:at(until)};
 const rootKeyId=pubId(rootKey.publicKey);
 const purposes=Object.keys(bindings);
 const facts={record:row,rootKeyId,priorCeremonyDigest:prior?.ceremony_evidence_digest??null,capabilitySet:purposes.map(p=>bindings[p])};
 const mandate=digest('owner-mandate',facts);
 const ownerSignature=signed(mandateSigner,mandate,signers.get(owner));
 const owner_authorization_digest=signedDigest(mandate,ownerSignature);
 const ceremony=digest('independent-ceremony',{...facts,owner_authorization_digest});
 const witnessSignature=signed(witness,ceremony);
 const ceremony_evidence_digest=signedDigest(ceremony,witnessSignature);
 await db`INSERT INTO sas.platform_root_trust_record ${db({...row,effective_at:timestamp(row.effective_at),valid_until:timestamp(row.valid_until),owner_authorization_digest,ceremony_evidence_digest})}`;
 proof.ceremonies[row.id]={purposes,rootKeyId,ownerSignature,witnessSignature};proof.headId=row.id;proof.headDigest=ceremony_evidence_digest;
 return {...row,ceremony_evidence_digest};
}
async function insertGrant(n,event,when,until,opts={},purpose='ProvisionTenant',db=sql,issuedAt=at(when),signingKey=signers.get(event.root_principal_id)) {
 const row={id:uid(n),principal_id:executor,capability_key:capability,scope_kind:'PLATFORM',tenant_id:null,valid_from:at(when),valid_to:at(until),
    state:'ACTIVE',root_trust_record_id:event.id,...opts};
 const msg=digest('restricted-grant',{record:row,issuedAt,ceremony_evidence_digest:event.ceremony_evidence_digest,binding:bindings[purpose]});
 const signature=signed(event.root_principal_id,msg,signingKey);
 const authority_evidence_digest=signedDigest(msg,signature);
 await db`INSERT INTO sas.platform_authority_grant ${db({...row,valid_from:timestamp(row.valid_from),valid_to:timestamp(row.valid_to),authority_evidence_digest})}`;
 proof.grants[row.id]={issuedAt,signature};
 return row;
}
try {
 assert.equal(await resolve(outsider),null);
 assert.equal(await resolve(undefined),null);
 if(mode==='withdraw-on-recheck'||mode==='supplied-snapshot') {
   const secondary=postgres({path:join(socket,'.s.PGSQL.5432'),database,username:'postgres',password:'',ssl:false,max:1,onnotice:()=>{}});
   let returned;
   try {
     assert.equal((await resolve(auth))?.grant_id,uid(652));
     const withdraw=()=>secondary`UPDATE sas.platform_authority_grant SET state='REVOKED' WHERE id=${uid(652)}`;
     if(mode==='withdraw-on-recheck'){
       let calls=0;
       const provider=async bearer=>{const sub=await subjectVerifier(bearer);if(++calls===2)await withdraw();return sub;};
       returned=await createPlatformAuthorityVerifier(sql,provider,pin,async()=>proof)(auth);
       assert.equal(calls,2);
     }else{
       await sql.begin('isolation level repeatable read',async tx=>{
         assert.equal((await tx`SELECT state FROM sas.platform_authority_grant WHERE id=${uid(652)}`)[0].state,'ACTIVE');
         await withdraw();
         returned=await createPlatformAuthorityVerifier(tx,subjectVerifier,pin,async()=>proof)(auth);
       });
     }
     assert.equal((await secondary`SELECT state FROM sas.platform_authority_grant WHERE id=${uid(652)}`)[0].state,'REVOKED');
     assert.equal(await resolve(auth),null);assert.equal(returned,null,mode);
     console.log(mode,'committed native revocation suppressed outstanding authority observation');
   }finally{await secondary.end();}
 } else if(mode==='stale') {
   const old=JSON.parse(await readFile(publicFile+'.earlier','utf8'));
   for(const n of [600,601,602,603,604])await sql`INSERT INTO iam.principal VALUES(${uid(n)},1,now(),now(),${'test-platform-'+n},'ACTIVE')`;
   await sql`INSERT INTO sas.platform_root_trust_record SELECT * FROM jsonb_populate_recordset(NULL::sas.platform_root_trust_record,${JSON.stringify(old.roots)}::text::jsonb)`;
   await sql`INSERT INTO sas.platform_authority_grant SELECT * FROM jsonb_populate_recordset(NULL::sas.platform_authority_grant,${JSON.stringify(old.grants)}::text::jsonb)`;
   const current=proof;proof=old.proof;assert.equal((await resolve(auth))?.grant_id,uid(650));
   proof=current;assert.equal(await resolve(auth),null);
   console.log('STALE genuine earlier native rows and prior signatures match historical checkpoint only; current independent checkpoint denied');
 } else if(mode==='restore') {
   const restored=await resolve(auth); assert.equal(restored?.root_record_id,proof.headId); assert.equal(restored?.grant_id,uid(652));
   const current=structuredClone(proof); proof.headDigest='f'.repeat(64); assert.equal(await resolve(auth),null);
   proof=current;console.log('RESTORE original signed history and current checkpoint recognized; mismatched external checkpoint held');
 } else {
   assert.equal(await resolve(auth),null);
   for(const n of [600,601,602,603,604])await sql`INSERT INTO iam.principal VALUES(${uid(n)},1,now(),now(),${'test-platform-'+n},'ACTIVE')`;
   // 461's non-self-issuance applies to principals across the entire signed
   // lineage, including independent public keys pinned to one Owner principal.
   const otherOwnerKey=generateKeyPairSync('ed25519');
   assert.notEqual(pubId(otherOwnerKey.publicKey),pubId(signers.get(owner).publicKey));
   const collisionPin={...pin,keys:[...pin.keys,{principalId:owner,publicKey:otherOwnerKey.publicKey}]};
   const initial=structuredClone(proof);
   const alternateSpelling='00000000-0000-4000-8000-00000000ac00';
   const collisions={};
   for(const variant of ['same key','different keys','prior event','UUID casing']){
     await withVariant(async tx=>{
       const rootKey=variant==='same key'?signers.get(owner):otherOwnerKey;
       let who=owner, mandateSigner=owner, configuredPin=collisionPin;
       if(variant==='UUID casing'){
         who=alternateSpelling;mandateSigner=who.toUpperCase();
         await tx`INSERT INTO iam.principal VALUES(${who},1,now(),now(),'test-case-alias','ACTIVE')`;
         configuredPin={...pin,ownerPrincipalId:mandateSigner,keys:[...pin.keys.filter(k=>k.principalId!==owner),
           {principalId:mandateSigner,publicKey:signers.get(owner).publicKey},{principalId:who,publicKey:rootKey.publicKey}]};
       }
       const bad=await insertRoot(690,who,'ESTABLISH',null,-8,variant==='prior event'?-5:7,tx,rootKey,mandateSigner);
       const target=variant==='prior event'?await insertRoot(691,root,'ROTATE',bad,-4,7,tx):bad;
       const grantKey=variant==='prior event'?signers.get(root):rootKey;
       await insertGrant(692,target,-3,4,{},'ProvisionTenant',tx,at(-3),grantKey);
       const lookup=createPlatformAuthorityVerifier(tx,subjectVerifier,configuredPin,async()=>proof);
       collisions[variant]=(await lookup(auth))?.grant_id??null;
     });
     proof=structuredClone(initial);
   }
   assert.deepEqual(collisions,{'same key':null,'different keys':null,'prior event':null,'UUID casing':null});
   console.log('RV-14 same principal rejected with one or two pinned keys and in a prior ceremony');
   const genesis=await insertRoot(640,root,'ESTABLISH',null,-8);
   const g1=await insertGrant(650,genesis,-7,5);
   await checkAuthorityFreshness({sql,pin,proof,auth,issuer,trust,subjectVerifier,expectedId:g1.id});
   let fact=await resolve(auth); assert.equal(fact?.actor_id,executor);assert.equal(fact?.grant_id,g1.id);assert.equal(fact?.root_record_id,genesis.id);
   assert.equal((await resolve(auth))?.grant_id,g1.id);
   const crypto=createPlatformProofVerifier(pin);
   for(const [index,purpose] of ['sas.activation_scope_registry','sas.platform_activation_review'].entries()){
     const cap=bindings[purpose].capability_key;
     await insertGrant(670+index,genesis,-6,4,{capability_key:cap},purpose);
     const [{facts}]=await sql`SELECT sas.provisioning_authority_evidence('test-platform-604',${cap}) AS facts`;
     const head=crypto.verifyHead(facts.history,proof,facts.observed_at);assert.ok(head);
     assert.equal(crypto.verifyGrantSignature(purpose,head,facts.grants[0],proof,facts.observed_at),true);
     assert.equal(crypto.verifyGrantSignature('ProvisionTenant',head,facts.grants[0],proof,facts.observed_at),false);
     assert.equal(crypto.verifyGrantSignature(purpose,{...head},facts.grants[0],proof,facts.observed_at),false);
   }
   const current=structuredClone(proof);
   const [earlier]=await sql`SELECT (SELECT jsonb_agg(r) FROM sas.platform_root_trust_record r) AS roots,
      (SELECT jsonb_agg(g) FROM sas.platform_authority_grant g) AS grants`;
   await writeFile(publicFile+'.earlier',JSON.stringify({...earlier,proof:current}),{mode:0o600});
   for(const damage of [
    p=>{p.ceremonies[genesis.id].witnessSignature=p.ceremonies[genesis.id].ownerSignature;},
    p=>{p.ceremonies[genesis.id].purposes=['ProvisionTenant'];},
    p=>{p.ceremonies[genesis.id].ownerSignature.signature='A'.repeat(86);},
    p=>{p.ceremonies[genesis.id].rootKeyId=pubId(signers.get(witness).publicKey);},
    p=>{delete p.grants[g1.id];},p=>{p.headDigest='0'.repeat(64);},p=>{p.validUntil=at(-1);}
   ]){proof=structuredClone(current);damage(proof);assert.equal(await resolve(auth),null);}
   proof=structuredClone(current);
   for(const scenario of ['overlap','second genesis','expired head','self-issued grant','grant before trust']){
     await withVariant(async tx=>{
       const txRead=createPlatformAuthorityVerifier(tx,subjectVerifier,pin,async()=>proof);
       let target=genesis, subject=auth, start=-3;
       if(scenario==='overlap')target=await insertRoot(680,rotated,'ROTATE',genesis,-4,7,tx);
       if(scenario==='second genesis')target=await insertRoot(680,rotated,'ESTABLISH',null,-4,7,tx);
       if(scenario==='expired head'||scenario==='grant before trust'){
         const rev=await insertRoot(679,root,'REVOKE',genesis,-6,null,tx);
         target=await insertRoot(680,rotated,'RECOVER',rev,-5,scenario==='expired head'?-2:7,tx);
       }
       let opts={};
       if(scenario==='self-issued grant'){opts={principal_id:root};subject=await bearer('test-platform-601');}
       await insertGrant(681,target,start,5,opts,'ProvisionTenant',tx,scenario==='grant before trust'?at(-7):at(start));
       assert.equal(await txRead(subject),null,scenario);
     });
     proof=structuredClone(current);
   }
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
   delete proof.ceremonies[genesis.id];assert.equal(await resolve(auth),null);
   proof=current;assert.equal(await resolve(auth),null);proof=after;
   await sql`UPDATE iam.principal SET state='SUSPENDED' WHERE id=${witness}`;assert.equal(await resolve(auth),null);
   await sql`UPDATE iam.principal SET state='ACTIVE' WHERE id=${witness}`;
   assert.equal((await resolve(auth))?.grant_id,uid(652));assert.equal(await resolve(outsider),null);
   await writeFile(publicFile,JSON.stringify({proof,keys}),{mode:0o600});
   console.log('PASS distinct actor JWT, offline Owner and witness, signed grant, ordinary tenant denial, ambiguity, expiry, scoped grant, revocation, rotate/recover, stale checkpoint and replay');
 }
} finally {await sql.end();}
