// Private read component for one pre-tenant ProvisionTenant review. The future
// bootstrap writer must also check effective lane policy, portfolio and IAM facts.
import { verify, type KeyObject } from 'node:crypto';
import type postgres from 'postgres';
import { decodeJwt } from 'jose';
import { createSubjectVerifier, type SubjectTrust, type ProviderSessionClient } from './verified-subject.ts';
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
  qualificationTestType: string; sourceTimeoutMs?: number;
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
  readCurrentAuthority(signal: AbortSignal): Promise<PlatformAuthorityCheckpoint | null>;
  readCurrentReview(reviewId: string, signal: AbortSignal): Promise<OwnedReviewProof | null>;
}
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const digest = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
function verifySignature(key: KeyObject | undefined, message: string, signature: string): boolean {
  if (!key || typeof signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(signature)) return false;
  const bytes = Buffer.from(signature, 'base64url');
  return bytes.toString('base64url') === signature && verify(null,Buffer.from(message,'hex'),key,bytes);
}

export function createOwnedBootstrapReviewVerifier(
  trust: ProvisioningTrust, pin: OwnedReviewPin, sources: OwnedReviewSources,
  subjectTrust: SubjectTrust, currentProvider: ProviderSessionClient,
) {
  const crypto = createPlatformProofVerifier(trust);
  if (!currentProvider || typeof currentProvider.getUser !== 'function') {
    throw new TypeError('missing_current_provider');
  }
  const verifySubject = createSubjectVerifier(subjectTrust,currentProvider);
  const {domain, ownerPrincipalId, capabilityKey, scopeRegistrarCapabilityKey, independentReviewerCapabilityKey} = trust;
  const {scopeId, scopeKey, releaseHash, migrationVersion, producerId, qualificationTestType, sourceTimeoutMs=3000} = pin;
  if (!scopeRegistrarCapabilityKey || !independentReviewerCapabilityKey || !isUuid(scopeId)
      || !qualificationTestType?.trim() || !Number.isSafeInteger(sourceTimeoutMs) || sourceTimeoutMs < 1 || sourceTimeoutMs > 2147483647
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

  // The callback may be an unavailable detached source. It never holds a DB
  // session. Give cooperative readers cancellation and return on the deadline
  // even if a reader ignores its signal.
  async function readEvidence(reviewId: string) {
    const controller = new AbortController();
    let timer: NodeJS.Timeout;
    const timeout = new Promise<null>(resolve=>{
      timer=setTimeout(()=>{controller.abort();resolve(null);},sourceTimeoutMs);
    });
    try {
      return await Promise.race([timeout, Promise.all([
        sources.readCurrentAuthority(controller.signal),sources.readCurrentReview(reviewId,controller.signal),
      ])]);
    } finally {
      clearTimeout(timer!);
      controller.abort();
    }
  }

  return async (sql: postgres.Sql, authorization: string | undefined, wire: unknown) => {
    try {
      const {payload,reviewRequestDigest} = parseProvisionTenant(wire);
      if (payload.tenant_class !== 'OWNED_EMPIRE') return null;
      const actor = await verifySubject(authorization);
      if (!actor || !authorization) return null;
      // The exact token was verified by the pinned local issuer above. Carry its
      // signed expiry into the DB observation in case pool/SQL acquisition waits.
      const expiresAt = decodeJwt(authorization.replace(/^Bearer +/i,'')).exp;
      if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
      const evidence = await readEvidence(payload.activation_review_id);
      if (!evidence) return null;
      const [checkpoint,proof] = structuredClone(evidence);
      if (!checkpoint || !proof || proof.qualification?.kind !== 'OWNED_OPERATION' ||
          proof.qualification.result !== 'PASS' || !object(proof.qualification.evidence) ||
          proof.qualification.evidence.test_type !== qualificationTestType ||
          !object(proof.setupManifest) || !Object.keys(proof.setupManifest).length) return null;

      // This component observes a single MVCC snapshot and writes no facts.
      // Finish its own short read-only transaction before any signature work.
      const readBasis = () => sql.begin('read only isolation level read committed', async tx=>{
        await tx`SET LOCAL statement_timeout='3s'`;
        return await tx<{basis: Basis | null}[]>`SELECT sas.owned_review_basis(
          ${payload.activation_review_id}::uuid,${scopeId}::uuid,${scopeKey},${actor},${scopeRegistrarCapabilityKey},
          ${independentReviewerCapabilityKey},${capabilityKey},${payload.owner_principal_id}::uuid,
          ${ownerPrincipalId}::uuid,${producerId}::uuid) AS basis
          WHERE extract(epoch FROM statement_timestamp()) < ${String(expiresAt)}::numeric`;
      });
      const basis = (await readBasis())[0]?.basis;
      if (!basis?.registrar || !basis.reviewer || !basis.executor) return null;
      const {scope,review,registrar,reviewer,executor} = basis;
      if (registrar.actor_id === ownerPrincipalId.toLowerCase() || review.request_digest !== reviewRequestDigest || review.release_manifest_hash !== releaseHash ||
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
      if (await verifySubject(authorization) !== actor) return null;
      // The current provider check is outside both transactions. Re-read the
      // native rows after it returns. Expiry, revocation or a new lineage head
      // can remove a row or grant. Matching only stable IDs would miss this.
      const current = (await readBasis())[0]?.basis;
      if (!current?.registrar || !current.reviewer || !current.executor) return null;
      const projection = (b: Basis) => ({
        scope:b.scope,review:b.review,root_history:b.executor.history,
        authorities:[b.registrar,b.reviewer,b.executor].map(({actor_id,grants})=>({actor_id,grants})),
      });
      if (semanticHash(projection(current)) !== semanticHash(projection(basis))) return null;
      const end = BigInt(current.executor.observed_at) > BigInt(Date.now())*1000n
        ? BigInt(current.executor.observed_at) : BigInt(Date.now())*1000n;
      const validity = [review.expires_at,checkpoint.validUntil,head.record.valid_until,
        ...[registrar,reviewer,executor].map(s=>s.grants[0].record.valid_to)];
      if (validity.some(until=>until !== null && end >= BigInt(until)) || Date.now()/1000 >= expiresAt) return null;
      return {review_id:review.id,scope_id:scope.id,root_record_id:head.record.id,actor_id:executor.actor_id,
        grant_id:executorGrant,request_digest:reviewRequestDigest,setup_manifest_digest:binding.setup_digest,
        proof_manifest_digest:manifest,observed_at:current.executor.observed_at};
    } catch {
      return null;
    }
  };
}
