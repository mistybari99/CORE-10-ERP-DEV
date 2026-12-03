// Private read component for one pre-tenant ProvisionTenant review. The future
// bootstrap writer must also check effective lane policy, portfolio and IAM facts.
import { verify, type KeyObject } from 'node:crypto';
import type postgres from 'postgres';
import { isUuid, semanticHash } from './contract.ts';
import { parseProvisionTenant, provisionTenantVersion } from './provision-tenant.ts';
import { createPlatformProofVerifier, type GrantEvidence, type PlatformAuthorityCheckpoint,
  type PlatformPurpose, type ProvisioningTrust, type RootEvidence } from './platform-authority.ts';

interface Scope {
  id: string; scope_key: string; scope_kind: 'PLATFORM'; tenant_id: null;
  adapter_version_id: null; authority_grant_id: string; state: 'ACTIVE';
}
interface Review {
  id: string; scope_ref: string; lane_key: 'OWNED_OPERATION'; transition: 'AUTHORIZE'; decision: 'APPROVED';
  request_digest: string; release_manifest_hash: string; migration_version: string; reviewer_principal_id: string;
  authority_grant_id: string; proof_manifest_digest: string; decided_at: string; expires_at: string;
}
interface Snapshot {
  actor_id: string; observed_at: string; history: RootEvidence[]; grants: GrantEvidence[];
}
interface Basis {
  scope: Scope; review: Review; registrar: Snapshot; reviewer: Snapshot; executor: Snapshot;
}
export interface OwnedReviewPin {
  scopeId: string; scopeKey: string; releaseHash: string; migrationVersion: string; producerId: string;
}
export interface OwnedReviewProof {
  // A restricted, current source returns only an approved, unrevoked bundle.
  // Indexed signatures bind the actual proof bytes and the exact business request.
  setupManifest: Record<string, unknown>;
  qualification: {kind: 'OWNED_OPERATION'; result: 'PASS'; evidence: Record<string, unknown>};
  registrarSignature: string; ownerConsent: string; laneMandate: string;
  producerSignature: string; reviewerSignature: string;
}
export interface OwnedReviewSources {
  readCurrentAuthority(): Promise<PlatformAuthorityCheckpoint | null>;
  readCurrentReview(reviewId: string): Promise<OwnedReviewProof | null>;
}
const digest = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
function verifySignature(key: KeyObject | undefined, message: string, signature: string): boolean {
  if (!key || typeof signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(signature)) return false;
  const bytes = Buffer.from(signature, 'base64url');
  return bytes.toString('base64url') === signature && verify(null,Buffer.from(message,'hex'),key,bytes);
}

export function createOwnedBootstrapReviewVerifier(
  trust: ProvisioningTrust, pin: OwnedReviewPin, sources: OwnedReviewSources,
  verifySubject: (authorization: string | undefined) => Promise<string | null>,
) {
  const crypto = createPlatformProofVerifier(trust);
  const {domain, ownerPrincipalId, capabilityKey, scopeRegistrarCapabilityKey, independentReviewerCapabilityKey} = trust;
  const {scopeId, scopeKey, releaseHash, migrationVersion, producerId} = pin;
  if (!scopeRegistrarCapabilityKey || !independentReviewerCapabilityKey || !isUuid(scopeId)
      || !isUuid(producerId) || !scopeKey.trim() || !migrationVersion.trim() || !digest(releaseHash)) {
    throw new TypeError('incomplete_owned_review_binding');
  }
  const keys = new Map<string, KeyObject>();
  for (const {principalId,publicKey} of trust.keys) {
    if (keys.has(principalId.toLowerCase())) throw new TypeError('ambiguous_owned_signer');
    keys.set(principalId.toLowerCase(),publicKey);
  }
  if (!keys.has(producerId.toLowerCase())) throw new TypeError('missing_qualification_producer');
  const message = (purpose: string, facts: object) => semanticHash({
    protocol:'core10.owned-review.v1',domain,action:'ProvisionTenant',version:provisionTenantVersion,purpose,facts,
  });

  // Pass an open READ COMMITTED transaction. The table locks include inserts
  // (a new root or a competing grant) and remain held by this transaction.
  return async (tx: postgres.TransactionSql, authorization: string | undefined, wire: unknown) => {
    try {
      const {payload,reviewRequestDigest} = parseProvisionTenant(wire);
      if (payload.tenant_class !== 'OWNED_EMPIRE') return null;
      const actor = await verifySubject(authorization);
      if (!actor) return null;
      await tx`LOCK TABLE sas.platform_root_trust_record,sas.platform_authority_grant,
        sas.activation_scope_registry,sas.platform_activation_review,iam.principal IN SHARE MODE`;
      const [context] = await tx`SELECT current_setting('transaction_isolation') AS isolation`;
      if (context.isolation !== 'read committed') return null;
      const [checkpoint,proof] = await Promise.all([
        sources.readCurrentAuthority(),sources.readCurrentReview(payload.activation_review_id),
      ]);
      // Lock contention or proof retrieval may outlive the credential.
      if (await verifySubject(authorization) !== actor) return null;
      if (!checkpoint || !proof || proof.qualification?.kind !== 'OWNED_OPERATION' ||
          proof.qualification.result !== 'PASS' || !Object.keys(proof.qualification.evidence).length ||
          !Object.keys(proof.setupManifest).length) return null;

      const [{basis}] = await tx<{basis: Basis | null}[]>`SELECT sas.owned_review_basis(
        ${payload.activation_review_id}::uuid,${scopeId}::uuid,${scopeKey},${actor},${scopeRegistrarCapabilityKey},
        ${independentReviewerCapabilityKey},${capabilityKey},${payload.owner_principal_id}::uuid,
        ${ownerPrincipalId}::uuid,${producerId}::uuid) AS basis`;
      if (!basis?.registrar || !basis.reviewer || !basis.executor) return null;
      const {scope,review,registrar,reviewer,executor} = basis;
      if (review.request_digest !== reviewRequestDigest || review.release_manifest_hash !== releaseHash ||
          review.migration_version !== migrationVersion || review.reviewer_principal_id !== reviewer.actor_id ||
          [executor.actor_id,registrar.actor_id,producerId.toLowerCase(),payload.owner_principal_id.toLowerCase(),ownerPrincipalId.toLowerCase()]
            .includes(reviewer.actor_id)) return null;
      const head = crypto.verifyHead(executor.history,checkpoint,executor.observed_at);
      if (!head) return null;
      const currentGrant = (purpose: PlatformPurpose, source: Snapshot, key: string) => {
        if (source.grants.length !== 1 || source.observed_at !== executor.observed_at) return null;
        const grant = source.grants[0], row = grant.record;
        const issued = checkpoint.grants[row.id]?.issuedAt;
        if (!issued || row.principal_id !== source.actor_id || row.capability_key !== key || row.state !== 'ACTIVE'
            || !row.valid_to || BigInt(row.valid_from) < BigInt(head.record.effective_at)
            || BigInt(row.valid_from) > BigInt(review.decided_at) || BigInt(issued) > BigInt(review.decided_at)
            || BigInt(row.valid_to) <= BigInt(source.observed_at)
            || !crypto.verifyGrantSignature(purpose,head,grant,checkpoint,source.observed_at)) return null;
        return row.id;
      };
      const registrarGrant = currentGrant('sas.activation_scope_registry',registrar,scopeRegistrarCapabilityKey);
      const reviewerGrant = currentGrant('sas.platform_activation_review',reviewer,independentReviewerCapabilityKey);
      const executorGrant = currentGrant('ProvisionTenant',executor,capabilityKey);
      if (registrarGrant !== scope.authority_grant_id || reviewerGrant !== review.authority_grant_id || !executorGrant) return null;

      const registration = message('registered-scope',{scope,registrar_id:registrar.actor_id,root_id:head.record.id});
      if (!verifySignature(keys.get(registrar.actor_id),registration,proof.registrarSignature)) return null;
      const binding = {review_id:review.id,scope_id:scope.id,scope_key:scope.scope_key,lane:review.lane_key,
        transition:review.transition,request_digest:reviewRequestDigest,release_hash:releaseHash,migration_version:migrationVersion,
        decided_at:review.decided_at,expires_at:review.expires_at,root_id:head.record.id,registration,
        reviewer_id:reviewer.actor_id,reviewer_grant:reviewerGrant,executor_id:executor.actor_id,executor_grant:executorGrant,
        owner_id:payload.owner_principal_id,setup_digest:semanticHash(proof.setupManifest)};
      const consent = message('tenant-owner-consent',binding), mandate = message('platform-owner-authorization',binding);
      const qualification = message('own-use-qualification',{binding,producer_id:producerId,report:proof.qualification});
      if (!verifySignature(keys.get(payload.owner_principal_id.toLowerCase()),consent,proof.ownerConsent) ||
          !verifySignature(keys.get(ownerPrincipalId.toLowerCase()),mandate,proof.laneMandate) ||
          !verifySignature(keys.get(producerId.toLowerCase()),qualification,proof.producerSignature)) return null;
      const manifest = semanticHash({registration,registrar_signature:proof.registrarSignature,consent,
        owner_consent:proof.ownerConsent,mandate,lane_mandate:proof.laneMandate,qualification,producer_signature:proof.producerSignature});
      if (manifest !== review.proof_manifest_digest || !verifySignature(keys.get(reviewer.actor_id),
          message('independent-review',{review,binding,manifest}),proof.reviewerSignature)) return null;
      return {review_id:review.id,scope_id:scope.id,root_record_id:head.record.id,actor_id:executor.actor_id,
        grant_id:executorGrant,request_digest:reviewRequestDigest,setup_manifest_digest:binding.setup_digest,
        proof_manifest_digest:manifest,observed_at:executor.observed_at};
    } catch {
      return null;
    }
  };
}
