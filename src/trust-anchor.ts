// Trust-anchor enrollment / independent verification / activation / rotation / revocation (LOCAL CANDIDATE, unreviewed).
// Works under the IAM contract of migration 016 (offline ceremony records with an independent witness) and 030 (public keys
// and an append-only hash-linked lifecycle). SECURITY RULES enforced here and again by SQL:
//  * Only PUBLIC Ed25519 keys are accepted. Any private-key, PEM-private, passphrase or non-SPKI input is refused before storage and
//    is never logged. The Owner never pastes secrets: they submit a public key (or its holder proves possession by signature).
//  * Enrollment needs proof of possession (the key signs the enrollment digest). Verification needs the ceremony's independent
//    witness (not the enroller, not the key holder) to confirm the key fingerprint they observed out of band.
//  * Actor identities (enroller, witness) come from the authenticated server session, never from wire fields.
//  * Operational verification refuses SYNTHETIC_TEST keys. Synthetic keys exist only for isolated tests and carry that label forever.
import {createHash,createPublicKey,verify as edVerify} from 'node:crypto';
import {isUuid,semanticHash} from './contract.ts';

export type Provenance='OPERATIONAL'|'SYNTHETIC_TEST';
export type KeyEvent='ENROLLED'|'VERIFIED'|'ACTIVATED'|'ROTATED'|'REVOKED';
export interface TrustKey {readonly id:string;readonly principalId:string;readonly keyId:string;readonly spki:Buffer;readonly provenance:Provenance;
  readonly rootRecordId:string;readonly enrolledBy:string;readonly createdAt:Date}
export interface TrustEvent {readonly id:string;readonly keyRef:string;readonly seq:number;readonly kind:KeyEvent;readonly actorId:string;readonly witnessId:string|null;
  readonly successorKeyRef:string|null;readonly evidenceDigest:string;readonly at:Date;readonly priorChain:string|null;readonly chain:string}
export interface RootRecord {readonly id:string;readonly rootPrincipalId:string;readonly witnessPrincipalId:string;readonly kind:string;readonly policyVersionKey:string}
export interface TrustTx {
  lock(keyId:string):Promise<void>;
  key(keyId:string):Promise<TrustKey|null>;
  keyByRef(ref:string):Promise<TrustKey|null>;
  root(id:string):Promise<RootRecord|null>;
  events(keyRef:string):Promise<readonly TrustEvent[]>;
  insertKey(key:TrustKey,first:TrustEvent):Promise<void>;
  insertEvent(e:TrustEvent):Promise<void>;
  isActive(keyId:string,at:Date):Promise<boolean>;
  newId():string;
}
export interface TrustStore {transaction<T>(work:(tx:TrustTx)=>Promise<T>):Promise<T>}
const fail=():never=>{throw new TypeError('trust_anchor_held');};
const SPKI_PREFIX=Buffer.from('302a300506032b6570032100','hex');
const b64u=(s:string)=>{const b=Buffer.from(s,'base64url');return b.toString('base64url')===s?b:null;};
// Accepts only a base64url Ed25519 SPKI public key. Anything that looks like secret material is rejected without echoing it.
export function parsePublicKey(spkiB64u:unknown):{spki:Buffer;keyId:string}{
  if(typeof spkiB64u!=='string'||spkiB64u.length!==59||/PRIVATE|BEGIN|PASSWORD|SECRET/i.test(spkiB64u))return fail();
  const spki=b64u(spkiB64u);
  if(!spki||spki.length!==44||!spki.subarray(0,12).equals(SPKI_PREFIX))return fail();
  try{const k=createPublicKey({key:spki,format:'der',type:'spki'});if(k.type!=='public'||k.asymmetricKeyType!=='ed25519')return fail();}catch{return fail();}
  return {spki,keyId:createHash('sha256').update(spki).digest('hex')};
}
export const checkSignature=(spki:Buffer,digestHex:string,signatureB64u:unknown):boolean=>{
  if(typeof signatureB64u!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(signatureB64u)||!/^[a-f0-9]{64}$/.test(digestHex))return false;
  const raw=b64u(signatureB64u);if(!raw||raw.length!==64)return false;
  try{return edVerify(null,Buffer.from(digestHex,'hex'),createPublicKey({key:spki,format:'der',type:'spki'}),raw);}catch{return false;}
};
export const enrollmentDigest=(f:{keyId:string;principalId:string;rootRecordId:string;enrolledBy:string})=>semanticHash({protocol:'core10.trust-enroll.v1',...f});
const chainOf=(prior:string|null,e:Pick<TrustEvent,'kind'|'actorId'|'witnessId'|'successorKeyRef'|'evidenceDigest'|'at'|'keyRef'|'seq'>)=>
  semanticHash({prior,kind:e.kind,actor:e.actorId,witness:e.witnessId,successor:e.successorKeyRef,evidence:e.evidenceDigest,at:e.at.getTime(),key:e.keyRef,seq:e.seq});
export function verifyEventChain(events:readonly TrustEvent[]):boolean{
  let prior:string|null=null;
  for(let i=0;i<events.length;i++){const e=events[i];if(e.seq!==i+1||e.priorChain!==prior||e.chain!==chainOf(prior,e))return false;prior=e.chain;}
  return true;
}
export interface TrustOptions {readonly allowSynthetic?:boolean;readonly now?:()=>Date}
export function createTrustAnchorService(store:TrustStore,opts:TrustOptions={}){
  const now=opts.now??(()=>new Date());
  async function append(tx:TrustTx,key:TrustKey,kind:KeyEvent,actorId:string,over:{witnessId?:string|null;successorKeyRef?:string|null;evidence:string;at:Date}){
    const evs=await tx.events(key.id);if(!verifyEventChain(evs))return fail();
    const prior=evs.at(-1)?.chain??null,seq=evs.length+1;
    const base={id:tx.newId(),keyRef:key.id,seq,kind,actorId,witnessId:over.witnessId??null,successorKeyRef:over.successorKeyRef??null,evidenceDigest:over.evidence,at:over.at,priorChain:prior};
    const ev:TrustEvent=Object.freeze({...base,chain:chainOf(prior,base)});await tx.insertEvent(ev);return ev;
  }
  const guard=(ok:boolean)=>{if(!ok)fail();};
  return {
    // enrollerId is the AUTHENTICATED session principal. proofSignature: the key signs enrollmentDigest (proof of possession).
    async enroll(input:{enrollerId:string;principalId:string;rootRecordId:string;publicKey:string;proofSignature:string;provenance?:Provenance}){
      const provenance=input.provenance??'OPERATIONAL';
      if(provenance==='SYNTHETIC_TEST'&&!opts.allowSynthetic)return fail();
      if(!isUuid(input.enrollerId)||!isUuid(input.principalId)||!isUuid(input.rootRecordId))return fail();
      const {spki,keyId}=parsePublicKey(input.publicKey);
      const digest=enrollmentDigest({keyId,principalId:input.principalId,rootRecordId:input.rootRecordId,enrolledBy:input.enrollerId});
      guard(checkSignature(spki,digest,input.proofSignature));
      return store.transaction(async tx=>{
        await tx.lock(keyId);guard((await tx.key(keyId))===null);guard((await tx.root(input.rootRecordId))!==null);
        const at=now(),ref=tx.newId();
        const key:TrustKey=Object.freeze({id:ref,principalId:input.principalId,keyId,spki,provenance,rootRecordId:input.rootRecordId,enrolledBy:input.enrollerId,createdAt:at});
        const evidence=semanticHash({digest,signature:input.proofSignature});
        const base={id:tx.newId(),keyRef:ref,seq:1,kind:'ENROLLED' as const,actorId:input.enrollerId,witnessId:null,successorKeyRef:null,evidenceDigest:evidence,at,priorChain:null};
        await tx.insertKey(key,Object.freeze({...base,chain:chainOf(null,base)}));
        return Object.freeze({keyId,keyRef:ref,provenance});
      });
    },
    // Independent verification: the ceremony witness confirms the fingerprint they observed out of band (must equal the stored key id).
    async verify(input:{witnessId:string;keyId:string;observedFingerprint:string}){
      return store.transaction(async tx=>{
        await tx.lock(input.keyId);const key=await tx.key(input.keyId);guard(!!key);const k=key as TrustKey;
        const root=await tx.root(k.rootRecordId);guard(!!root&&(root as RootRecord).witnessPrincipalId===input.witnessId&&input.witnessId!==k.enrolledBy&&input.witnessId!==k.principalId);
        guard(input.observedFingerprint===k.keyId); // the witness must independently supply the matching fingerprint
        return append(tx,k,'VERIFIED',input.witnessId,{witnessId:input.witnessId,evidence:semanticHash({keyId:k.keyId,confirmed:input.observedFingerprint,witness:input.witnessId}),at:now()});
      });
    },
    async activate(input:{actorId:string;keyId:string}){
      return store.transaction(async tx=>{await tx.lock(input.keyId);const k=await tx.key(input.keyId);guard(!!k&&(k as TrustKey).enrolledBy===input.actorId);
        return append(tx,k as TrustKey,'ACTIVATED',input.actorId,{evidence:semanticHash({activate:input.keyId}),at:now()});});
    },
    async rotate(input:{actorId:string;keyId:string;successorKeyId:string}){
      return store.transaction(async tx=>{await tx.lock(input.keyId);const k=await tx.key(input.keyId),s=await tx.key(input.successorKeyId);guard(!!k&&!!s);
        return append(tx,k as TrustKey,'ROTATED',input.actorId,{successorKeyRef:(s as TrustKey).id,evidence:semanticHash({rotate:input.keyId,successor:input.successorKeyId}),at:now()});});
    },
    async revoke(input:{actorId:string;keyId:string;reasonDigest:string}){
      guard(/^[a-f0-9]{64}$/.test(input.reasonDigest));
      return store.transaction(async tx=>{await tx.lock(input.keyId);const k=await tx.key(input.keyId);guard(!!k);
        return append(tx,k as TrustKey,'REVOKED',input.actorId,{evidence:input.reasonDigest,at:now()});});
    },
    // Resolve a key for signature verification at an instant. SYNTHETIC_TEST keys never resolve unless the service was built for tests.
    async resolve(keyId:string,at:Date=now()):Promise<{principalId:string;spki:Buffer;provenance:Provenance}|null>{
      return store.transaction(async tx=>{
        const k=await tx.key(keyId);if(!k||(k.provenance==='SYNTHETIC_TEST'&&!opts.allowSynthetic))return null;
        if(!verifyEventChain(await tx.events(k.id))||!(await tx.isActive(keyId,at)))return null;
        return {principalId:k.principalId,spki:k.spki,provenance:k.provenance};
      });
    },
    // Scoped read: only a participant in THIS key's ceremony may read its history: the key holder, its enroller, any actor/witness recorded on
    // an event, or the root-record principal/witness. Everyone else (including other authenticated users) gets the uniform refusal.
    async historyFor(keyId:string,requesterId:string):Promise<{ok:boolean;events:readonly TrustEvent[]}>{
      if(!isUuid(requesterId))return {ok:false,events:[]};
      return store.transaction(async tx=>{const k=await tx.key(keyId);if(!k)return {ok:false,events:[]};
        const e=await tx.events(k.id),root=await tx.root(k.rootRecordId);
        const who=new Set<string>([k.principalId,k.enrolledBy,...e.flatMap(x=>[x.actorId,...(x.witnessId?[x.witnessId]:[])]),...(root?[root.rootPrincipalId,root.witnessPrincipalId]:[])]);
        if(!who.has(requesterId))return {ok:false,events:[]};
        return {ok:verifyEventChain(e),events:e};});
    },
    async history(keyId:string):Promise<{ok:boolean;events:readonly TrustEvent[]}>{
      return store.transaction(async tx=>{const k=await tx.key(keyId);if(!k)return {ok:false,events:[]};const e=await tx.events(k.id);return {ok:verifyEventChain(e),events:e};});
    }
  };
}
