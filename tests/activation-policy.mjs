// FT09's two selected descriptors share a single scope-bound, non-executable
// availability record. Run with a disposable native DB; provider mode uses GoTrue.
import assert from 'node:assert/strict';
import {generateKeyPairSync,createPublicKey,createHash,sign,randomUUID,randomBytes} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {generateKeyPair,exportJWK,SignJWT,decodeJwt} from 'jose';
import {GoTrueClient} from '@supabase/auth-js';
import postgres from 'postgres';
import {semanticHash} from '../src/contract.ts';
import {heldActivationRead} from '../src/platform-authority.ts';
import {createHeldActivationAvailability} from '../src/activation-policy.ts';

const [, , socket, database, mode, file]=process.argv;
const sql=postgres({path:join(socket,'.s.PGSQL.5432'),database,username:'postgres',password:'',ssl:false,max:2,onnotice:()=>{}});
const uid=n=>'30000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [owner,root,witness,reader,registrar,scope]=[1,2,3,4,5,6].map(uid);
const action='TransitionActivationLane',wire_version='0.15-e15-design',domain='isolated.ft09.fixture';
const selectors=[`CURRENT/${action}@${wire_version}`,`HELD/${action}@${wire_version}`,heldActivationRead];
const expected={action,wire_version,authorized_scope_id:scope,state:'HELD',reason_key:'platform.activation_lane.producer_held',
                evidence_links:[],executable:false,route:null,apply_action:null};
const bindings={
  [heldActivationRead]:{action:heldActivationRead,action_version:wire_version,scope_kind:'PLATFORM',capability_key:'fixture.restricted-held-read',registered_scope_id:scope},
  'sas.activation_scope_registry':{action:'sas.activation_scope_registry',action_version:'07E15',scope_kind:'PLATFORM',capability_key:'fixture.registrar'},
};
const now=BigInt(Date.now())*1000n;
const when=hours=>String(now+BigInt(hours)*3600000000n);
const date=us=>new Date(Number(BigInt(us)/1000n)).toISOString();
const message=(purpose,facts)=>semanticHash({protocol:'core10.platform-authority.v1',domain,purpose,facts});
let proof, keys, auth, subject, identity, provider, signOut;
const signer=new Map();
const stored=['restore','late-grant','late-scope','supplied-snapshot'].includes(mode)?JSON.parse(await readFile(file,'utf8')):null;
if (mode==='provider') {
 const url='http://127.0.0.1:9999';
 const jwks=await (await fetch(url+'/.well-known/jwks.json')).json();
 const client=new GoTrueClient({url,autoRefreshToken:false,persistSession:false,detectSessionInUrl:false});
 const creds={email:'ft09-'+randomBytes(12).toString('hex')+'@example.test',password:randomBytes(32).toString('hex')};
 assert.equal((await client.signUp(creds)).error,null);const result=await client.signInWithPassword(creds);
 assert.equal(result.error,null);subject=result.data.user.id;auth='Bearer '+result.data.session.access_token;
 identity={issuer:url,audience:'authenticated',algorithm:'ES256',publicKeys:jwks};
 provider=client;signOut=()=>client.signOut();
} else {
 subject=mode==='provider-seed'?process.argv[6]:stored?.subject??randomUUID();
 if(mode==='provider-seed')assert.match(subject??'',/^[0-9a-fA-F-]{36}$/);
 const issuer=await generateKeyPair('ES256'), sid=randomUUID();
 identity={issuer:'urn:fixture:ft09',audience:'urn:fixture:erp',algorithm:'ES256',publicKeys:{keys:[await exportJWK(issuer.publicKey)]}};
 auth='Bearer '+await new SignJWT({sub:subject,session_id:sid}).setIssuer(identity.issuer).setAudience(identity.audience)
   .setExpirationTime('2m').setProtectedHeader({alg:'ES256'}).sign(issuer.privateKey);
 let live=true;
 provider={async getUser(token){const claims=decodeJwt(token);return live && claims.session_id===sid && claims.sub===subject
   ?{data:{user:{id:subject,is_anonymous:false}},error:null}:{data:{user:null},error:{status:401,code:'session_not_found'}};}};
 signOut=async()=>{live=false;};
}
if(stored)({proof,keys}=stored);
else{
 for(const id of [owner,root,witness])signer.set(id,generateKeyPairSync('ed25519'));
 keys=[...signer].map(([principalId,k])=>({principalId,pem:k.publicKey.export({type:'spki',format:'pem'})}));
}
const trust={domain,capabilityKey:'fixture.provision',ownerPrincipalId:owner,policyVersions:['v1'],scopeRegistrarCapabilityKey:'fixture.registrar',
  heldActivationStatus:{capabilityKey:'fixture.restricted-held-read',registeredScopeId:scope},
  keys:keys.map(({principalId,pem})=>({principalId,publicKey:createPublicKey(pem)}))};
const keyId=id=>createHash('sha256').update(signer.get(id).publicKey.export({type:'spki',format:'der'})).digest('hex');
const attest=(id,digest)=>({principalId:id,keyId:keyId(id),signature:sign(null,Buffer.from(digest,'hex'),signer.get(id).privateKey).toString('base64url')});
async function seed() {
 for(const id of [owner,root,witness,reader,registrar])await sql`INSERT INTO iam.principal VALUES(${id},1,now(),now(),${id===reader?subject:id},'ACTIVE')`;
 const r={id:uid(11),root_principal_id:root,independent_witness_principal_id:witness,policy_version_key:'v1',event_kind:'ESTABLISH',
   previous_root_record_id:null,effective_at:when(-4),valid_until:when(4)};
 const purposes=Object.keys(bindings), facts={record:r,rootKeyId:keyId(root),priorCeremonyDigest:null,capabilitySet:Object.values(bindings)};
 const mandate=message('owner-mandate',facts),ownerSignature=attest(owner,mandate);
 const owner_authorization_digest=semanticHash({message:mandate,attestation:ownerSignature});
 const ceremony=message('independent-ceremony',{...facts,owner_authorization_digest}),witnessSignature=attest(witness,ceremony);
 const ceremony_evidence_digest=semanticHash({message:ceremony,attestation:witnessSignature});
 await sql`INSERT INTO sas.platform_root_trust_record ${sql({...r,effective_at:date(r.effective_at),valid_until:date(r.valid_until),owner_authorization_digest,ceremony_evidence_digest})}`;
 proof={validFrom:when(-3),validUntil:when(3),headId:r.id,headDigest:ceremony_evidence_digest,
   ceremonies:{[r.id]:{purposes,rootKeyId:keyId(root),ownerSignature,witnessSignature}},grants:{}};
 for(const [purpose,principal_id,id] of [[heldActivationRead,reader,uid(12)],['sas.activation_scope_registry',registrar,uid(13)]]){
   const binding=bindings[purpose], g={id,principal_id,capability_key:binding.capability_key,scope_kind:'PLATFORM',tenant_id:null,
     valid_from:when(-2),valid_to:when(2),state:'ACTIVE',root_trust_record_id:r.id};
   const issuedAt=when(-2), msg=message('restricted-grant',{record:g,issuedAt,ceremony_evidence_digest,binding});
   const signature=attest(root,msg);proof.grants[id]={issuedAt,signature};
   const authority_evidence_digest=semanticHash({message:msg,attestation:signature});
   await sql`INSERT INTO sas.platform_authority_grant ${sql({...g,valid_from:date(g.valid_from),valid_to:date(g.valid_to),authority_evidence_digest})}`;
 }
 await sql`INSERT INTO sas.activation_scope_registry(id,scope_key,scope_kind,tenant_id,adapter_version_id,authority_grant_id,state)
   VALUES(${scope},'fixture.owned','PLATFORM',NULL,NULL,${uid(13)},'ACTIVE')`;
 if(mode!=='provider')await writeFile(file,JSON.stringify({proof,keys,subject,scopeId:scope,selector:heldActivationRead,
   trust:{domain,capabilityKey:trust.capabilityKey,ownerPrincipalId:owner,policyVersions:trust.policyVersions,
          scopeRegistrarCapabilityKey:trust.scopeRegistrarCapabilityKey,heldActivationStatus:trust.heldActivationStatus}}),{mode:0o600});
}
try{
 if(!stored)await seed();
 const source=async()=>proof;
 const read=createHeldActivationAvailability(sql,trust,identity,provider,source);
 if(['late-grant','late-scope','supplied-snapshot'].includes(mode)){
   assert.deepEqual(await read(selectors[0],scope,auth),expected);
   const secondary=postgres({path:join(socket,'.s.PGSQL.5432'),database,username:'postgres',password:'',ssl:false,max:1,onnotice:()=>{}});
   const withdraw=()=>mode==='late-scope'?secondary`UPDATE sas.activation_scope_registry SET state='RETIRED' WHERE id=${scope}`
                    :secondary`UPDATE sas.platform_authority_grant SET state='REVOKED' WHERE id=${uid(12)}`;
   let returned;
   try{
    if(mode==='supplied-snapshot'){
      await sql.begin('isolation level repeatable read',async tx=>{
        await tx`SELECT state FROM sas.platform_authority_grant WHERE id=${uid(12)}`;
        await withdraw();returned=await createHeldActivationAvailability(tx,trust,identity,provider,source)(selectors[0],scope,auth);
      });
    }else{
      let calls=0;
      const change={async getUser(token,signal){const result=await provider.getUser(token,signal);if(++calls===3)await withdraw();return result;}};
      returned=await createHeldActivationAvailability(sql,trust,identity,change,source)(selectors[0],scope,auth);
      assert.equal(calls,3);
    }
    assert.equal(await read(selectors[0],scope,auth),null);assert.equal(returned,null,mode);
    console.log(mode,'durable withdrawal suppressed restricted descriptor');
   }finally{await secondary.end();}
 } else if(mode==='provider-seed') {
   console.log('provider-seed isolated synthetic registry, grants, public trust and checkpoint available');
 } else {
 for(const alias of selectors)assert.deepEqual(await read(alias,scope,auth),expected);
 assert.deepEqual(await read(selectors[0],scope,auth),expected);
 let providerReads=0;
 const revokedAfterSnapshot={async getUser(token,signal){
   if(++providerReads===3)return {data:{user:null},error:{status:401,code:'session_not_found'}};
   return provider.getUser(token,signal);
 }};
 const checked=createHeldActivationAvailability(sql,trust,identity,revokedAfterSnapshot,source);
 assert.equal(await checked(selectors[0],scope,auth),null);assert.equal(providerReads,3);
 assert.equal(await read(selectors[0],uid(99),auth),null);
 assert.equal(await read('POST /api/v1/commands/TransitionActivationLane',scope,auth),null);
 assert.equal(await read(selectors[0],scope,undefined),null);
 const good=structuredClone(proof);
 for(const change of [p=>{delete p.grants[uid(12)];},p=>{delete p.grants[uid(13)];},
    p=>{p.headDigest='a'.repeat(64);},p=>{p.validUntil='1';}]){
   proof=structuredClone(good);change(proof);assert.equal(await read(selectors[0],scope,auth),null);
 }
 proof=good;
 const rollback=new Error('undo synthetic revocation');
 for(const kind of ['retired scope','revoked reader','revoked registrar','ordinary subject']){
   await assert.rejects(sql.begin(async tx=>{
      if(kind==='retired scope')await tx`UPDATE sas.activation_scope_registry SET state='RETIRED' WHERE id=${scope}`;
      if(kind==='revoked reader'||kind==='revoked registrar')await tx`UPDATE sas.platform_authority_grant SET state='REVOKED'
         WHERE id=${kind==='revoked reader'?uid(12):uid(13)}`;
      if(kind==='ordinary subject')await tx`UPDATE iam.principal SET state='SUSPENDED' WHERE id=${reader}`;
      const test=createHeldActivationAvailability(tx,trust,identity,provider,source);
      assert.equal(await test(selectors[0],scope,auth),null,kind);throw rollback;
   }),e=>e===rollback);
 }
 assert.equal((await sql`SELECT count(*) AS c FROM sas.activation_policy_version`)[0].c,'0');
 await signOut();assert.equal(await read(selectors[0],scope,auth),null);
 console.log(mode,'FT09 HELD only; three selector paths, exact scope, live reader/registrar, revoked authority/session and zero policy writes');
 }
} finally {await sql.end();}
