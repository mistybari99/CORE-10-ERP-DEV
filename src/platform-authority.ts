// OD-04. A private component for one registered capability. No tenant route,
// key generation, command execution, implicit grant or fallback trust source.
import { createHash, verify, type KeyObject } from 'node:crypto';
import type postgres from 'postgres';
import { decodeJwt } from 'jose';
import { isUuid, semanticHash } from './contract.ts';

interface Attestation { principalId: string; keyId: string; signature: string }
export const heldActivationRead = 'NAV-39/AVAILABILITY/TransitionActivationLane@0.15-e15-design' as const;
export type OwnedPurpose = 'sas.owned_portfolio.registrar' | 'sas.owned_portfolio.reviewer'
  | 'sas.owned_portfolio_membership.registrar' | 'sas.owned_portfolio_membership.reviewer';
export type PlatformPurpose = 'ProvisionTenant' | 'sas.activation_scope_registry' | 'sas.platform_activation_review'
  | OwnedPurpose | typeof heldActivationRead;
interface Ceremony { purposes: PlatformPurpose[]; rootKeyId: string; ownerSignature: Attestation; witnessSignature: Attestation }
export interface PlatformAuthorityCheckpoint {
  validFrom: string;
  validUntil: string;
  headId: string;
  headDigest: string;
  ceremonies: Record<string, Ceremony>;
  grants: Record<string, { issuedAt: string; signature: Attestation }>;
}
export interface ProvisioningTrust {
  domain: string;
  capabilityKey: string;
  scopeRegistrarCapabilityKey?: string;
  independentReviewerCapabilityKey?: string;
  ownedCapabilities?: Partial<Record<OwnedPurpose,string>>;
  heldActivationStatus?: {capabilityKey: string; registeredScopeId: string};
  ownerPrincipalId: string;
  policyVersions: readonly string[];
  keys: readonly { principalId: string; publicKey: KeyObject }[];
}
interface RootRecord {
  id: string;
  root_principal_id: string;
  independent_witness_principal_id: string;
  policy_version_key: string;
  event_kind: 'ESTABLISH' | 'ROTATE' | 'REVOKE' | 'RECOVER';
  previous_root_record_id: string | null;
  effective_at: string;
  valid_until: string | null;
}
export interface RootEvidence {
  record: RootRecord;
  owner_authorization_digest: string;
  ceremony_evidence_digest: string;
  root_active: boolean;
  witness_active: boolean;
}
export interface GrantRecord {
  id: string;
  principal_id: string;
  capability_key: string;
  scope_kind: string;
  tenant_id: string | null;
  valid_from: string;
  valid_to: string;
  state: string;
  root_trust_record_id: string;
}
export interface GrantEvidence {record: GrantRecord; authority_evidence_digest: string}
interface Snapshot {
  actor_id: string;
  observed_at: string;
  history: RootEvidence[];
  grants: GrantEvidence[];
}
export interface ProvisioningAuthorityFact {
  actor_id: string;
  root_record_id: string;
  grant_id: string;
  /** The database observation instant, in integer microseconds since the Unix epoch. */
  observed_at: string;
}

function micros(value: string): bigint {
  if (typeof value !== 'string' || !/^-?(0|[1-9][0-9]{0,20})$/.test(value)) throw new TypeError('invalid_platform_instant');
  return BigInt(value);
}

// The trusted caller supplies a current, separately controlled checkpoint.
// It must outlive a DB restore and remove revoked grants. Expiry alone cannot
// identify a replayed database plus a replayed checkpoint. There is no default.
export function createPlatformProofVerifier(trust: ProvisioningTrust) {
  const {domain, capabilityKey, ownerPrincipalId} = trust;
  if (!domain?.trim() || !capabilityKey?.trim() || !isUuid(ownerPrincipalId)
      || !trust.policyVersions.length || trust.policyVersions.some(v => !v?.trim())) {
    throw new TypeError('incomplete_platform_trust');
  }
  const bindings = new Map<PlatformPurpose, {
    action: PlatformPurpose; action_version: string; scope_kind: 'PLATFORM'|'TENANT'; capability_key: string;
    registered_scope_id?: string
  }>();
  function register(action: PlatformPurpose, action_version: string, key: string | undefined,
                    scopeKind: 'PLATFORM'|'TENANT' = 'PLATFORM', registeredScopeId?: string) {
    if (key === undefined) return;
    if (!key.trim() || [...bindings.values()].some(b => b.capability_key === key)) {
      throw new TypeError('ambiguous_platform_capability');
    }
    const binding = {action,action_version,scope_kind:scopeKind,capability_key:key};
    if (registeredScopeId === undefined) bindings.set(action,binding);
    else {
      if (!isUuid(registeredScopeId)) throw new TypeError('invalid_registered_scope');
      bindings.set(action,{...binding,registered_scope_id:registeredScopeId.toLowerCase()});
    }
  }
  register('ProvisionTenant','0.4-semantic-audit-candidate',capabilityKey);
  register('sas.activation_scope_registry','07E15',trust.scopeRegistrarCapabilityKey);
  register('sas.platform_activation_review','07E15',trust.independentReviewerCapabilityKey);
  for (const purpose of ['sas.owned_portfolio.registrar','sas.owned_portfolio.reviewer'] as const) {
    register(purpose,'07E15',trust.ownedCapabilities?.[purpose]);
  }
  for (const purpose of ['sas.owned_portfolio_membership.registrar','sas.owned_portfolio_membership.reviewer'] as const) {
    register(purpose,'07E15',trust.ownedCapabilities?.[purpose],'TENANT');
  }
  if (trust.heldActivationStatus) {
    if (!isUuid(trust.heldActivationStatus.registeredScopeId)) throw new TypeError('invalid_registered_scope');
    register(heldActivationRead,'0.15-e15-design',trust.heldActivationStatus.capabilityKey,
             'PLATFORM',trust.heldActivationStatus.registeredScopeId);
  }
  const policyVersions = new Set(trust.policyVersions);
  const keys = new Map<string, { principalId: string; publicKey: KeyObject }>();
  for (const {principalId, publicKey} of trust.keys) {
    if (!isUuid(principalId) || publicKey.type !== 'public' || publicKey.asymmetricKeyType !== 'ed25519') {
      throw new TypeError('invalid_platform_public_key');
    }
    const keyId = createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
    if (keys.has(keyId)) throw new TypeError('reused_platform_public_key');
    keys.set(keyId, {principalId, publicKey});
  }
  if (![...keys.values()].some(key => key.principalId === ownerPrincipalId)) throw new TypeError('missing_owner_key');
  const message = (purpose: string, facts: object) => semanticHash({
    protocol: 'core10.platform-authority.v1', domain, purpose, facts,
  });
  function signed(principalId: string, attestation: Attestation, digest: string, expected: string): boolean {
    if (attestation.principalId !== principalId || !/^[A-Za-z0-9_-]{86}$/.test(attestation.signature)) return false;
    const key = keys.get(attestation.keyId);
    if (key?.principalId !== principalId) return false;
    const raw = Buffer.from(attestation.signature, 'base64url');
    return raw.toString('base64url') === attestation.signature
      && semanticHash({message: digest, attestation}) === expected
      && verify(null, Buffer.from(digest, 'hex'), key.publicKey, raw);
  }
  const verifiedHeads = new WeakMap<RootEvidence, {
    checkpoint: PlatformAuthorityCheckpoint; observedAt: string; rootKeyId: string; purposes: ReadonlySet<PlatformPurpose>
  }>();
  function verifyHead(history: RootEvidence[], proof: PlatformAuthorityCheckpoint, observedAt: string): RootEvidence | null {
    if (micros(observedAt) < micros(proof.validFrom) || micros(observedAt) >= micros(proof.validUntil)) return null;
    let prior: RootEvidence | null = null;
    for (const event of history) {
      const r = event.record;
      const ceremony = proof.ceremonies[r.id];
      if (!ceremony || !Array.isArray(ceremony.purposes) || !ceremony.purposes.length
          || new Set(ceremony.purposes).size !== ceremony.purposes.length || ceremony.purposes.some(p => !bindings.has(p))
          || micros(r.effective_at) > micros(observedAt) || !policyVersions.has(r.policy_version_key)
          // PostgreSQL UUID identity is case-insensitive. Separate pinned keys
          // for a single principal cannot supply independent ceremony roles.
          || new Set([ownerPrincipalId,r.root_principal_id,r.independent_witness_principal_id]
               .map(id => id.toLowerCase())).size !== 3
          || keys.get(ceremony.rootKeyId)?.principalId !== r.root_principal_id
          || r.previous_root_record_id !== (prior?.record.id ?? null)
          || (r.event_kind === 'ESTABLISH') !== (prior === null)) return null;
      if (prior) {
        const parent = prior.record;
        if (micros(parent.effective_at) >= micros(r.effective_at)) return null;
        if (r.event_kind === 'REVOKE') {
          if (parent.event_kind === 'REVOKE' || r.root_principal_id !== parent.root_principal_id
              || ceremony.rootKeyId !== proof.ceremonies[parent.id].rootKeyId) return null;
        } else if (parent.event_kind !== 'REVOKE'
                 && (parent.valid_until === null || micros(parent.valid_until) > micros(r.effective_at))) {
          return null;
        }
      }
      const capabilitySet = ceremony.purposes.map(p => bindings.get(p)!);
      const facts = {record:r,rootKeyId:ceremony.rootKeyId,priorCeremonyDigest:prior?.ceremony_evidence_digest ?? null,capabilitySet};
      if (!signed(ownerPrincipalId, ceremony.ownerSignature, message('owner-mandate', facts), event.owner_authorization_digest)
          || !signed(r.independent_witness_principal_id, ceremony.witnessSignature,
             message('independent-ceremony', {...facts,owner_authorization_digest:event.owner_authorization_digest}),
             event.ceremony_evidence_digest)) return null;
      prior = event;
    }
    if (!prior || prior.record.id !== proof.headId || prior.ceremony_evidence_digest !== proof.headDigest
        || prior.record.event_kind === 'REVOKE' || !prior.root_active || !prior.witness_active
        || (prior.record.valid_until !== null && micros(observedAt) >= micros(prior.record.valid_until))) return null;
    const head = Object.freeze({...prior,record:Object.freeze({...prior.record})});
    const ceremony = proof.ceremonies[head.record.id];
    verifiedHeads.set(head,{checkpoint:proof,observedAt,rootKeyId:ceremony.rootKeyId,purposes:new Set(ceremony.purposes)});
    return head;
  }
  // This checks an offline signature from the bound root for a named source
  // process. It grants no admission or independent review. Writers must lock
  // and revalidate current identity, grants, lane, proof and review at commit.
  function verifyGrantSignature(purpose: PlatformPurpose, head: RootEvidence, grantEvidence: GrantEvidence,
                                proof: PlatformAuthorityCheckpoint, observedAt: string, tenantId?: string): boolean {
    const {record,authority_evidence_digest} = grantEvidence;
    const binding = bindings.get(purpose);
    const certified = verifiedHeads.get(head);
    const grant = proof.grants[record.id];
    if (!binding || certified?.checkpoint !== proof || certified.observedAt !== observedAt || !certified.purposes.has(purpose) || !grant || record.capability_key !== binding.capability_key
        || record.scope_kind !== binding.scope_kind || record.root_trust_record_id !== head.record.id
        || (binding.scope_kind === 'PLATFORM' ? record.tenant_id !== null || tenantId !== undefined
             : typeof tenantId !== 'string' || !isUuid(tenantId) || record.tenant_id !== tenantId.toLowerCase())
        || record.principal_id === head.record.root_principal_id || grant.signature.keyId !== certified.rootKeyId
        || micros(grant.issuedAt) < micros(head.record.effective_at) || micros(grant.issuedAt) > micros(observedAt)
        || (head.record.valid_until !== null && micros(grant.issuedAt) >= micros(head.record.valid_until))) return false;
    return signed(head.record.root_principal_id, grant.signature, message('restricted-grant',{
      record,issuedAt:grant.issuedAt,ceremony_evidence_digest:head.ceremony_evidence_digest,binding,
    }),authority_evidence_digest);
  }
  return {verifyHead,verifyGrantSignature};
}

// A caller-owned transaction can retain a snapshot older than a committed
// withdrawal. Read each observation in its own short, bounded transaction.
export async function readPlatformSnapshot<T>(
  pool: postgres.Sql, signal: AbortSignal, read: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  if (typeof pool.reserve !== 'function' || signal.aborted) throw new Error('fresh_platform_connection_required');
  const observation = await pool.begin('isolation level read committed read only', async tx => {
    signal.throwIfAborted();
    await tx`SET LOCAL statement_timeout = '5s'`.signal(signal);
    return {value:await read(tx)};
  }).signal(signal);
  return observation.value;
}

export function authoritySnapshotBinding({actor_id,history,grants}: Snapshot) {
  return {actor_id,history,grants};
}

export function createPlatformAuthorityVerifier(
  sql: postgres.Sql,
  verifySubject: (authorization: string | undefined) => Promise<string | null>,
  trust: ProvisioningTrust,
  readCurrentProof: (signal?: AbortSignal) => Promise<PlatformAuthorityCheckpoint | null>,
) {
  const capabilityKey = trust.capabilityKey;
  const verifier = createPlatformProofVerifier(trust);
  return async (authorization: string | undefined): Promise<ProvisioningAuthorityFact | null> => {
    // One end-to-end budget, including sources that ignore cancellation. Await
    // each step against it so a late checkpoint never starts a database lookup.
    const timeoutMs = 5000;
    const expires = performance.now() + timeoutMs;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('platform_read_timeout'));
      }, timeoutMs);
    });
    const bounded = <T>(work: PromiseLike<T>) => Promise.race([work,deadline]);
    try {
      const subject = await bounded(verifySubject(authorization));
      if (!subject) return null;
      const checkpoint = structuredClone(await bounded(readCurrentProof(controller.signal)));
      if (!checkpoint) return null;
      const read = () => readPlatformSnapshot(sql,controller.signal,async tx => {
        const rows = await tx<{ facts: Snapshot | null }[]>`
          SELECT sas.provisioning_authority_evidence(${subject}::text,${capabilityKey}::text) AS facts
        `.signal(controller.signal);
        return rows[0]?.facts;
      });
      const first = await bounded(read());
      if (!first || first.grants.length !== 1) return null;
      if (await bounded(verifySubject(authorization)) !== subject || performance.now() >= expires) return null;
      // This bearer has already been authenticated twice. Its signed expiration
      // still bounds the last native observation and the time we return it.
      const expiry = decodeJwt(authorization!.replace(/^Bearer +/i,'')).exp;
      if (typeof expiry !== 'number' || !Number.isSafeInteger(expiry) || Date.now() >= expiry * 1000) return null;
      const facts = await bounded(read());
      if (!facts || micros(facts.observed_at) < micros(first.observed_at)
          || semanticHash(authoritySnapshotBinding(first)) !== semanticHash(authoritySnapshotBinding(facts))) return null;
      const head = verifier.verifyHead(facts.history, checkpoint, facts.observed_at);
      if (!head) return null;
      const grant = facts.grants[0];
      const {record} = grant;
      if (record.state !== 'ACTIVE' || record.principal_id !== facts.actor_id
          || micros(record.valid_from) < micros(head.record.effective_at) || micros(record.valid_from) > micros(facts.observed_at)
          || micros(facts.observed_at) >= micros(record.valid_to)
          || !verifier.verifyGrantSignature('ProvisionTenant',head,grant,checkpoint,facts.observed_at)) return null;
      const clock = BigInt(Date.now()) * 1000n;
      const current = clock > micros(facts.observed_at) ? clock : micros(facts.observed_at);
      if (performance.now() >= expires || current >= BigInt(expiry) * 1000000n || current >= micros(checkpoint.validUntil) || current >= micros(record.valid_to)
          || (head.record.valid_until !== null && current >= micros(head.record.valid_until))) return null;
      return {actor_id:facts.actor_id,root_record_id:head.record.id,grant_id:record.id,observed_at:facts.observed_at};
    } catch {
      // Missing configured evidence, a provider failure or an unreadable snapshot cannot issue a fact.
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
}
