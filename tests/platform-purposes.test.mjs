// Each additional purpose is an opt-in, native process binding. Signatures are
// real synthetic Ed25519 signatures; no private material leaves this test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, sign} from 'node:crypto';
import {semanticHash} from '../src/contract.ts';
import {createPlatformProofVerifier} from '../src/platform-authority.ts';

const nav='NAV-39/AVAILABILITY/TransitionActivationLane@0.15-e15-design';
const ids=n=>'00112233-4455-4677-8899-'+String(n).padStart(12,'0');
const owner=ids(1), root=ids(2), witness=ids(3), actor=ids(4), scope=ids(5), tenant=ids(6);
const named=['sas.owned_portfolio.registrar','sas.owned_portfolio.reviewer',
             'sas.owned_portfolio_membership.registrar','sas.owned_portfolio_membership.reviewer',nav];
const keys=new Map([owner,root,witness].map(id=>[id,generateKeyPairSync('ed25519')]));
const pin={domain:'isolated.additional.purposes',capabilityKey:'fixture.provision',ownerPrincipalId:owner,
  policyVersions:['v1'],keys:[...keys].map(([principalId,key])=>({principalId,publicKey:key.publicKey})),
  ownedCapabilities:Object.fromEntries(named.slice(0,4).map(p=>[p,'fixture.'+p])),
  heldActivationStatus:{capabilityKey:'fixture.activation.read',registeredScopeId:scope}};
const keyId=id=>createHash('sha256').update(keys.get(id).publicKey.export({format:'der',type:'spki'})).digest('hex');
const msg=(purpose,facts)=>semanticHash({protocol:'core10.platform-authority.v1',domain:pin.domain,purpose,facts});
function signBy(principalId,message) {
  return {principalId,keyId:keyId(principalId),signature:sign(null,Buffer.from(message,'hex'),keys.get(principalId).privateKey).toString('base64url')};
}
const rootRecord={id:ids(7),root_principal_id:root,independent_witness_principal_id:witness,policy_version_key:'v1',
  event_kind:'ESTABLISH',previous_root_record_id:null,effective_at:'10',valid_until:'200'};
const baseBinding={action:'ProvisionTenant',action_version:'0.4-semantic-audit-candidate',scope_kind:'PLATFORM',capability_key:pin.capabilityKey};
const binding=purpose=>purpose===nav
  ? {action:purpose,action_version:'0.15-e15-design',scope_kind:'PLATFORM',capability_key:pin.heldActivationStatus.capabilityKey,registered_scope_id:scope}
  : {action:purpose,action_version:'07E15',scope_kind:purpose.includes('membership')?'TENANT':'PLATFORM',capability_key:pin.ownedCapabilities[purpose]};
function ceremony(purposes) {
 const fact={record:rootRecord,rootKeyId:keyId(root),priorCeremonyDigest:null,
   capabilitySet:purposes.map(k=>k==='ProvisionTenant'?baseBinding:binding(k))};
 const mandate=msg('owner-mandate',fact), ownerSignature=signBy(owner,mandate);
 const owner_authorization_digest=semanticHash({message:mandate,attestation:ownerSignature});
 const signed=msg('independent-ceremony',{...fact,owner_authorization_digest}),witnessSignature=signBy(witness,signed);
 const ceremony_evidence_digest=semanticHash({message:signed,attestation:witnessSignature});
 const history=[{record:rootRecord,owner_authorization_digest,ceremony_evidence_digest,root_active:true,witness_active:true}];
 const checkpoint={validFrom:'0',validUntil:'100',headId:rootRecord.id,headDigest:ceremony_evidence_digest,
   ceremonies:{[rootRecord.id]:{rootKeyId:keyId(root),ownerSignature,witnessSignature,purposes}},grants:{}};
 return {history,checkpoint};
}
test('additional native signatures bind exact role, lane scope or tenant and independently certified ceremony',()=>{
 const verifier=createPlatformProofVerifier(pin);
 const {history,checkpoint}=ceremony(['ProvisionTenant',...named]);
 const head=verifier.verifyHead(history,checkpoint,'50');assert.ok(head);
 for(const purpose of named){
   const b=binding(purpose), tenantId=b.scope_kind==='TENANT'?tenant:null;
   const record={id:ids(9),principal_id:actor,capability_key:b.capability_key,scope_kind:b.scope_kind,tenant_id:tenantId,
     valid_from:'20',valid_to:'100',state:'ACTIVE',root_trust_record_id:rootRecord.id};
   const message=msg('restricted-grant',{record,issuedAt:'20',ceremony_evidence_digest:head.ceremony_evidence_digest,binding:b});
   const signature=signBy(root,message);checkpoint.grants[record.id]={issuedAt:'20',signature};
   const evidence={record,authority_evidence_digest:semanticHash({message,attestation:signature})};
   assert.equal(verifier.verifyGrantSignature(purpose,head,evidence,checkpoint,'50',tenantId??undefined),true,purpose);
   assert.equal(verifier.verifyGrantSignature('ProvisionTenant',head,evidence,checkpoint,'50'),false);
   if(tenantId){
     assert.equal(verifier.verifyGrantSignature(purpose,head,evidence,checkpoint,'50'),false);
     assert.equal(verifier.verifyGrantSignature(purpose,head,evidence,checkpoint,'50',ids(66)),false);
   }else assert.equal(verifier.verifyGrantSignature(purpose,head,evidence,checkpoint,'50',tenant),false);
 }
 const legacy=ceremony(['ProvisionTenant']);
 const old=verifier.verifyHead(legacy.history,legacy.checkpoint,'50');assert.ok(old);
 const noNew=createPlatformProofVerifier({...pin,ownedCapabilities:undefined,heldActivationStatus:undefined});
 assert.equal(noNew.verifyHead(history,checkpoint,'50'),null);
 const changedScope=createPlatformProofVerifier({...pin,heldActivationStatus:{...pin.heldActivationStatus,registeredScopeId:ids(77)}});
 assert.equal(changedScope.verifyHead(history,checkpoint,'50'),null);
 assert.throws(()=>createPlatformProofVerifier({...pin,heldActivationStatus:{...pin.heldActivationStatus,capabilityKey:pin.capabilityKey}}));
});
