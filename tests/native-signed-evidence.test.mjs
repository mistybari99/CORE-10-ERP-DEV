import test from 'node:test';import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {verifyNativeSignedEvidence} from '../src/native-signed-evidence.ts';
// Explicitly synthetic test keys and serialization, NOT a native format or grant.
const id=n=>`bbbb0000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const hash=b=>createHash('sha256').update(b).digest('hex');
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const basis={artifactKind:'fixture.native.vote',tenantId:id(1),scopeId:id(2),actorId:id(3),actionKey:'ReviewAction',subjectDigest:'a'.repeat(64),routeDigest:'b'.repeat(64),authorityRevisionDigest:'c'.repeat(64),validFrom:'1000000',validUntil:'3000000'};
const bytes=Buffer.from(JSON.stringify(basis));const artifact={bytes,sha256:hash(bytes),signerKeyId:hash(publicKey.export({type:'spki',format:'der'})),signature:sign(null,bytes,privateKey)};
const trust={decodeExact:b=>JSON.parse(b.toString()),currentKey:async()=>({actorId:id(3),tenantId:id(1),publicKey}),currentAuthority:async()=>true};
test('exact signed bytes, key identity, binding and current authority all required',async()=>{
  assert.equal(await verifyNativeSignedEvidence(artifact,basis,'2000000',trust),true);
  assert.equal(await verifyNativeSignedEvidence(artifact,basis,'2000000'),false);
  assert.equal(await verifyNativeSignedEvidence(artifact,basis,'3000000',trust),false);
  assert.equal(await verifyNativeSignedEvidence(artifact,{...basis,tenantId:id(9)},'2000000',trust),false);
  assert.equal(await verifyNativeSignedEvidence(artifact,{...basis,authorityRevisionDigest:'d'.repeat(64)},'2000000',trust),false);
  assert.equal(await verifyNativeSignedEvidence(artifact,basis,'2000000',{...trust,currentKey:async()=>null}),false);
  assert.equal(await verifyNativeSignedEvidence(artifact,basis,'2000000',{...trust,currentAuthority:async()=>false}),false);
  assert.equal(await verifyNativeSignedEvidence(artifact,basis,'2000000',{...trust,currentAuthority:async()=> 'yes'}),false);
  assert.equal(await verifyNativeSignedEvidence({...artifact,signature:Buffer.alloc(64)},basis,'2000000',trust),false);
  assert.equal(await verifyNativeSignedEvidence({...artifact,bytes:Buffer.from('changed')},basis,'2000000',trust),false);
});
