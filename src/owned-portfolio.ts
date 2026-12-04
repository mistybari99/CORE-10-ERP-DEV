// Private, post-issuance lookup for native 416/417. A successful result proves
// legal custody only. Applying a tenant class still requires its own 316 review.
import {createHash,verify} from 'node:crypto';
import type postgres from 'postgres';
import {isUuid,semanticHash} from './contract.ts';
import {createPlatformProofVerifier,type GrantEvidence,type OwnedPurpose,type PlatformAuthorityCheckpoint,
  type ProvisioningTrust,type RootEvidence} from './platform-authority.ts';

export interface OwnedMembershipPin {
  tenant_id: string; portfolio_id: string; membership_id: string;
}
interface Signature {principalId:string;keyId:string;signature:string}
interface LegalProof {
  /** Standard base64 of the original reviewed documentary bytes. */
  document:string; reviewedAt:string; reviewerGrantId:string;
  registrarSignature:Signature; reviewerSignature:Signature;
}
export interface OwnedCustodySources {
  readCurrentAuthority(signal?:AbortSignal):Promise<PlatformAuthorityCheckpoint|null>;
  readCurrentOwnership(pin:Readonly<OwnedMembershipPin>,signal?:AbortSignal):Promise<{portfolio:LegalProof; membership:LegalProof}|null>;
}
interface Portfolio {id:string;portfolio_key:string}
interface Membership {
  id:string;tenant_id:string;portfolio_id:string;bootstrap_fingerprint:string;portfolio_evidence_digest:string;
  effective_from:string;effective_to:string|null;
}
interface Basis {
  observed_at:string;history:RootEvidence[];portfolio:Portfolio;membership:Membership;
  portfolio_digest:string;membership_digest:string;
  portfolio_registrar:GrantEvidence|null;portfolio_reviewer:GrantEvidence|null;
  membership_registrar:GrantEvidence|null;membership_reviewer:GrantEvidence|null;
}
export interface VerifiedOwnedMembership extends OwnedMembershipPin {
  root_record_id:string; portfolio_evidence_digest:string; membership_evidence_digest:string; observed_at:string;
}

const purposes:ReadonlyArray<OwnedPurpose>=['sas.owned_portfolio.registrar','sas.owned_portfolio.reviewer',
  'sas.owned_portfolio_membership.registrar','sas.owned_portfolio_membership.reviewer'];

export function createOwnedMembershipLookup(trust:ProvisioningTrust,sources:OwnedCustodySources) {
  if (!purposes.every(purpose=>trust.ownedCapabilities?.[purpose])) throw new TypeError('incomplete_owned_purposes');
  const crypto=createPlatformProofVerifier(trust);
  const domain=trust.domain;
  const keys=new Map(trust.keys.map(({principalId,publicKey})=>[
    createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex'),{principalId,publicKey}
  ]));
  const message=(purpose:string,facts:object)=>semanticHash({protocol:'core10.owned-custody.v1',domain,purpose,facts});
  function signed(principal:string,attestation:Signature,digest:string):boolean {
    const key=keys.get(attestation.keyId);
    if (attestation.principalId!==principal || key?.principalId.toLowerCase()!==principal ||
        !/^[A-Za-z0-9_-]{86}$/.test(attestation.signature)) return false;
    const raw=Buffer.from(attestation.signature,'base64url');
    return raw.toString('base64url')===attestation.signature && verify(null,Buffer.from(digest,'hex'),key.publicKey,raw);
  }
  return async function lookup(pool:postgres.Sql,pin:Readonly<OwnedMembershipPin>):Promise<VerifiedOwnedMembership|null> {
    // A TransactionSql or reserved connection may already carry a snapshot
    // predating a committed suspension. Only a pool can own this read.
    if (typeof pool?.begin!=='function' || typeof pool.reserve!=='function') return null;
    const controller=new AbortController();
    const expires=performance.now()+5000;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const deadline=new Promise<never>((_resolve,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(new Error('owned_custody_timeout'));},5000);
    });
    const bounded=<T>(read:PromiseLike<T>)=>Promise.race([read,deadline]);
    try {
      const {tenant_id,portfolio_id,membership_id}=pin;
      if (![tenant_id,portfolio_id,membership_id].every(isUuid)) return null;
      const ids=Object.freeze({tenant_id:tenant_id.toLowerCase(),portfolio_id:portfolio_id.toLowerCase(),
        membership_id:membership_id.toLowerCase()});
      const proof=structuredClone(await bounded(sources.readCurrentOwnership(ids,controller.signal)));
      if (!proof || !isUuid(proof.portfolio.reviewerGrantId)) return null;
      const checkpoint=structuredClone(await bounded(sources.readCurrentAuthority(controller.signal)));
      if (!checkpoint) return null;
      // Load detached evidence first. Open a short source transaction only
      // once it is ready, explicitly overriding any session-default isolation.
      const [result]=await bounded(pool.begin('isolation level read committed read only', tx=>{
        const query=tx<{basis:Basis|null}[]>`
          SELECT sas.owned_membership_basis(${ids.tenant_id},${ids.portfolio_id},${ids.membership_id},
                                           ${proof.portfolio.reviewerGrantId}) AS basis`;
        return query.signal(controller.signal);
      }));
      const basis=result?.basis;
      if (!basis || basis.membership.tenant_id!==ids.tenant_id || basis.membership.id!==ids.membership_id
          || basis.portfolio.id!==ids.portfolio_id || basis.membership.portfolio_id!==ids.portfolio_id) return null;
      const at=basis.observed_at;
      const head=crypto.verifyHead(basis.history,checkpoint,at);
      if (!head) return null;
      function validGrant(purpose:OwnedPurpose,evidence:GrantEvidence|null,reviewedAt:string,tenant?:string) {
        if (!head || !evidence) return false;
        const row=evidence.record, issue=checkpoint!.grants[row.id];
        if (!issue || !/^-?(0|[1-9][0-9]{0,20})$/.test(reviewedAt) || !row.valid_to) return false;
        const reviewed=BigInt(reviewedAt);
        return BigInt(head.record.effective_at)<=BigInt(row.valid_from) && BigInt(row.valid_from)<=reviewed
          && BigInt(issue.issuedAt)<=reviewed && reviewed<=BigInt(at) && BigInt(at)<BigInt(row.valid_to)
          && crypto.verifyGrantSignature(purpose,head,evidence,checkpoint!,at,tenant);
      }
      function legalDocument(family:'sas.owned_portfolio'|'sas.owned_portfolio_membership',subject:Portfolio|Membership,
                            packet:LegalProof,registrar:GrantEvidence|null,reviewer:GrantEvidence|null,
                            expected:string,tenant?:string) {
        if (!registrar || !reviewer || registrar.record.principal_id===reviewer.record.principal_id
            || packet.reviewerGrantId!==reviewer.record.id
            || !validGrant(`${family}.registrar`,registrar,packet.reviewedAt,tenant)
            || !validGrant(`${family}.reviewer`,reviewer,packet.reviewedAt,tenant)) return false;
        if (typeof packet.document!=='string' || !packet.document.length) return false;
        const bytes=Buffer.from(packet.document,'base64');
        if (!bytes.length || bytes.toString('base64')!==packet.document) return false;
        const facts={root_id:head!.record.id,subject,document_sha256:createHash('sha256').update(bytes).digest('hex'),
          reviewed_at:packet.reviewedAt,registrar:{id:registrar.record.principal_id,grant_id:registrar.record.id},
          reviewer:{id:reviewer.record.principal_id,grant_id:reviewer.record.id}};
        const attested=message(family+'.registration',facts);
        const {registrarSignature,reviewerSignature}=packet;
        if (!signed(registrar.record.principal_id,registrarSignature,attested)) return false;
        const reviewed=message(family+'.review',{attested,registrarSignature});
        return signed(reviewer.record.principal_id,reviewerSignature,reviewed)
          && semanticHash({attested,registrarSignature,reviewed,reviewerSignature})===expected;
      }
      if (!legalDocument('sas.owned_portfolio',basis.portfolio,proof.portfolio,
            basis.portfolio_registrar,basis.portfolio_reviewer,basis.portfolio_digest)
          || !legalDocument('sas.owned_portfolio_membership',basis.membership,proof.membership,
            basis.membership_registrar,basis.membership_reviewer,basis.membership_digest,ids.tenant_id)) return null;
      const now=BigInt(Date.now())*1000n;
      const effectiveEnds=[checkpoint.validUntil,head.record.valid_until,basis.membership.effective_to,
        basis.portfolio_registrar?.record.valid_to,basis.portfolio_reviewer?.record.valid_to,
        basis.membership_registrar?.record.valid_to,basis.membership_reviewer?.record.valid_to];
      if (performance.now()>=expires || effectiveEnds.some(end=>end!=null && now>=BigInt(end))) return null;
      return {...ids,root_record_id:head.record.id,portfolio_evidence_digest:basis.portfolio_digest,
        membership_evidence_digest:basis.membership_digest,observed_at:at};
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
}
