// A private verification component for an already selected native signed
// artifact format. It does not define a new signing protocol, trust root,
// signer, grant, policy, or database producer. No default decoder or key.
import {createHash,verify,type KeyObject} from 'node:crypto';
import {isUuid,semanticHash} from './contract.ts';
import {key,nativeEnvelopeRules} from './native-wire.ts';

export interface NativeSignedBasis {
  readonly artifactKind:string; readonly tenantId:string; readonly scopeId:string;
  readonly actorId:string; readonly actionKey:string; readonly subjectDigest:string;
  readonly routeDigest:string; readonly authorityRevisionDigest:string;
  readonly validFrom:string; readonly validUntil:string;
}
export interface NativeSignedArtifact {
  readonly bytes:Uint8Array; readonly sha256:string; readonly signerKeyId:string;
  readonly signature:Uint8Array;
}
export interface NativeEvidenceTrust {
  // Only a source-qualified codec for the exact native signed format is valid.
  // It must reject extra/unrecognized fields and return every binding from the
  // actual signed bytes (not a separately supplied assertion).
  decodeExact(bytes:Uint8Array):NativeSignedBasis|null;
  // Current, independently qualified native tenant-key registry. The lookup
  // must reject revoked, expired, foreign, or otherwise ineligible keys.
  currentKey(keyId:string,at:string):Promise<{actorId:string;tenantId:string;publicKey:KeyObject}|null>;
  // Server-side current grant/deny and authority revision check in the same
  // locked transaction. This is not inferred from signature validity.
  currentAuthority(basis:Readonly<NativeSignedBasis>,at:string):Promise<boolean>;
}
const digest=nativeEnvelopeRules.payload_hash;
const micros=(s:unknown):bigint=>{if(typeof s!=='string'||! /^(0|-?[1-9][0-9]{0,19})$/.test(s))throw new TypeError('invalid_instant');return BigInt(s);};
const valid=(b:NativeSignedBasis)=>b&&key(b.artifactKind)&&[b.tenantId,b.scopeId,b.actorId].every(isUuid)&&key(b.actionKey)&&
  [b.subjectDigest,b.routeDigest,b.authorityRevisionDigest].every(digest)&&micros(b.validFrom)<micros(b.validUntil);
// Ed25519 support only where the selected native codec and registry explicitly
// use it. The detached signature covers the exact original bytes; no fallback
// canonicalization. Return an evidence match, NOT an authorization grant.
export async function verifyNativeSignedEvidence(artifact:NativeSignedArtifact, expected:NativeSignedBasis, at:string, trust?:NativeEvidenceTrust):Promise<boolean>{
  try {
    if(!trust||!valid(expected)||!digest(artifact.sha256)||!digest(artifact.signerKeyId)||
       !(artifact.bytes instanceof Uint8Array)||artifact.bytes.length===0||artifact.bytes.length>4*1024*1024||
       !(artifact.signature instanceof Uint8Array)||artifact.signature.length!==64)return false;
    const bytes=Buffer.from(artifact.bytes),signature=Buffer.from(artifact.signature),hash=artifact.sha256,keyId=artifact.signerKeyId;
    const target=structuredClone(expected),observed=micros(at);
    if(createHash('sha256').update(bytes).digest('hex')!==hash)return false;
    const decoded=trust.decodeExact(Buffer.from(bytes));
    if(!decoded||!valid(decoded)||semanticHash(decoded)!==semanticHash(target)||observed<micros(decoded.validFrom)||observed>=micros(decoded.validUntil))return false;
    const identity=await trust.currentKey(keyId,at);
    if(!identity||identity.actorId!==target.actorId||identity.tenantId!==target.tenantId||
       identity.publicKey.type!=='public'||identity.publicKey.asymmetricKeyType!=='ed25519'||
       createHash('sha256').update(identity.publicKey.export({type:'spki',format:'der'})).digest('hex')!==keyId||
       !verify(null,bytes,identity.publicKey,signature))return false;
    return (await trust.currentAuthority(Object.freeze(target),at))===true;
  }catch{return false;}
}
