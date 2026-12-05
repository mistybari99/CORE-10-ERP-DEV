// Candidate transport/binding slice of the Owner-approved A/v1 amendment.
// This is NOT a signer, authorization decision, policy adoption, or class writer.
// Its inputs must come from the server's actual reserved root and verified
// ownership lookup; never construct either from a client assertion.
import { isUuid, semanticHash } from './contract.ts';
import { closed, nativeEnvelopeRules } from './native-wire.ts';
import type { VerifiedOwnedMembership } from './owned-portfolio.ts';
import { parseProvisionTenant } from './provision-tenant.ts';

export const classificationSubjectKind = 'initial_owned_empire_classification' as const;
export const classificationIntentVersion = 'CR-B02-INITIAL-CLASSIFICATION-DECISION-01/A/v1' as const;

export interface InitialOwnedClassificationSubject {
  readonly tenant_id: string;
  readonly root_scope_id: string;
  readonly tenant_class: 'OWNED_EMPIRE';
  readonly portfolio_id: string;
  readonly membership_id: string;
  readonly portfolio_evidence_digest: string;
  readonly membership_evidence_digest: string;
  readonly provisioning_request_digest: string;
}
export interface ReservedTenantRoot {
  readonly id: string;
  readonly tenant_id: string;
  readonly scope_kind: 'TENANT';
  readonly entity_id: null;
  readonly business_id: null;
  readonly site_id: null;
  readonly location_id: null;
}
const digest = nativeEnvelopeRules.payload_hash;
const sameId = (a: string,b: string) => a.toLowerCase() === b.toLowerCase();
export function validClassificationSubject(value:unknown): value is InitialOwnedClassificationSubject {
  return closed<InitialOwnedClassificationSubject>(value,{
    tenant_id:isUuid,root_scope_id:isUuid,tenant_class:v=>v==='OWNED_EMPIRE',
    portfolio_id:isUuid,membership_id:isUuid,portfolio_evidence_digest:digest,
    membership_evidence_digest:digest,provisioning_request_digest:digest,
  },{});
}

/** Reconstruct the exact review subject from server-side inputs. No decision
 * is produced. Current proof, policy, stage and independent authority must
 * still be independently checked at the later atomic writer. */
export function buildInitialOwnedClassificationSubject(
  provisioningWire: unknown, root: Readonly<ReservedTenantRoot>, custody: Readonly<VerifiedOwnedMembership>,
): Readonly<InitialOwnedClassificationSubject> {
  const request = parseProvisionTenant(provisioningWire);
  if (request.payload.tenant_class !== 'OWNED_EMPIRE' || !root || !custody ||
      !isUuid(root.id) || !isUuid(root.tenant_id) || root.scope_kind !== 'TENANT' ||
      root.entity_id !== null || root.business_id !== null || root.site_id !== null || root.location_id !== null ||
      !isUuid(custody.tenant_id) || !sameId(root.tenant_id,custody.tenant_id)) {
    throw new TypeError('invalid_classification_binding');
  }
  const subject:InitialOwnedClassificationSubject = {
    tenant_id:root.tenant_id.toLowerCase(),root_scope_id:root.id.toLowerCase(),tenant_class:'OWNED_EMPIRE',
    portfolio_id:custody.portfolio_id,membership_id:custody.membership_id,
    portfolio_evidence_digest:custody.portfolio_evidence_digest,membership_evidence_digest:custody.membership_evidence_digest,
    // Bind the complete canonical wire (including platform review identity),
    // not the narrower pre-tenant review digest that omits activation_review_id.
    provisioning_request_digest:semanticHash({envelope:request.envelope,payload:request.payload}),
  };
  if (!validClassificationSubject(subject)) throw new TypeError('invalid_classification_binding');
  return Object.freeze({...subject,portfolio_id:subject.portfolio_id.toLowerCase(),membership_id:subject.membership_id.toLowerCase()});
}

export function classificationSubjectDigest(subject: unknown): string {
  if (!validClassificationSubject(subject)) throw new TypeError('invalid_classification_binding');
  return semanticHash({kind:classificationSubjectKind,version:classificationIntentVersion,subject});
}
