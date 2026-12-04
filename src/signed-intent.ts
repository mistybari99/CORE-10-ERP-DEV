// Signed exact definition intent for the G2 genesis route (LOCAL CANDIDATE, unreviewed).
// The intent names the exact tenant, scope, rule family, definition hash, route version, actor, issue time and expiry. The signature
// is Ed25519 over the canonical digest, verified against a trust key that is ACTIVE at the verification instant (enrolled, independently
// verified, unrevoked, inside its ceremony window) and bound to the SAME principal as the intent actor. Operational verification never
// accepts a SYNTHETIC_TEST key. Replay is prevented by the database (one route per scope/family, single use) and by the nonce, which is
// part of the signed digest and of the persisted intent digest.
import {isUuid,semanticHash} from './contract.ts';
import {checkSignature} from './trust-anchor.ts';
import type {Provenance} from './trust-anchor.ts';

export const GENESIS_ROUTE_VERSION='CR-B02-GENESIS-028/G2/v1' as const;
export interface GenesisIntent {
  readonly tenantId:string;readonly scopeId:string;readonly familyKey:'APPROVAL';readonly schemaVersion:string;readonly definitionHash:string;
  readonly routeVersion:typeof GENESIS_ROUTE_VERSION;readonly actorId:string;readonly issuedAt:string;readonly expiresAt:string;readonly nonce:string;
}
export interface SignedIntent {readonly intent:GenesisIntent;readonly keyId:string;readonly signature:string}
export interface KeyResolver {resolve(keyId:string,at:Date):Promise<{principalId:string;spki:Buffer;provenance:Provenance}|null>}
const micros=(s:string)=>{if(!/^(0|[1-9][0-9]{0,19})$/.test(s))throw new TypeError('intent_invalid');return BigInt(s);};
export const intentDigest=(i:GenesisIntent)=>semanticHash({protocol:'core10.genesis-intent.v1',tenant:i.tenantId,scope:i.scopeId,family:i.familyKey,schema:i.schemaVersion,
  definition:i.definitionHash,route:i.routeVersion,actor:i.actorId,issued:i.issuedAt,expires:i.expiresAt,nonce:i.nonce});
export function validIntentShape(i:GenesisIntent):boolean{
  try{return isUuid(i.tenantId)&&isUuid(i.scopeId)&&isUuid(i.actorId)&&i.familyKey==='APPROVAL'&&i.routeVersion===GENESIS_ROUTE_VERSION&&/^[a-f0-9]{64}$/.test(i.definitionHash)
    &&/^[A-Za-z0-9_.:/-]{1,160}$/.test(i.schemaVersion)&&/^[A-Za-z0-9_-]{22,64}$/.test(i.nonce)&&micros(i.issuedAt)<micros(i.expiresAt);}catch{return false;}
}
// Returns the verified digest and key, or null. `nowMicros` is the verification instant (trusted server clock).
export async function verifyGenesisIntent(resolver:KeyResolver,signed:SignedIntent,nowMicros:string,opts:{allowSynthetic?:boolean}={}):
  Promise<{digest:string;keyId:string;actorId:string;provenance:Provenance}|null>{
  try{
    const {intent}=signed;if(!validIntentShape(intent))return null;
    const now=micros(nowMicros);if(now<micros(intent.issuedAt)||now>=micros(intent.expiresAt))return null;
    const key=await resolver.resolve(signed.keyId,new Date(Number(now/1000n)));
    if(!key||key.principalId!==intent.actorId||(key.provenance==='SYNTHETIC_TEST'&&!opts.allowSynthetic))return null;
    const digest=intentDigest(intent);
    return checkSignature(key.spki,digest,signed.signature)?{digest,keyId:signed.keyId,actorId:intent.actorId,provenance:key.provenance}:null;
  }catch{return null;}
}
