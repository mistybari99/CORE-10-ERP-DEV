// Final selected FT09 exposes one restricted availability record, even through
// the historical CURRENT selector. There is no action route or apply operation.
import type postgres from 'postgres';
import {decodeJwt} from 'jose';
import {isUuid} from './contract.ts';
import {createSubjectVerifier,type SubjectTrust,type ProviderSessionClient} from './verified-subject.ts';
import {createPlatformProofVerifier,heldActivationRead,type GrantEvidence,type RootEvidence,
        type PlatformAuthorityCheckpoint,type ProvisioningTrust} from './platform-authority.ts';

const action = 'TransitionActivationLane';
const version = '0.15-e15-design';
const aliases = new Set([`CURRENT/${action}@${version}`,`HELD/${action}@${version}`,heldActivationRead]);
interface AuthoritySnapshot {
  actor_id: string; observed_at: string; history: RootEvidence[]; grants: GrantEvidence[];
}
interface Basis {scope_id: string; registrar_grant_id: string; reader: AuthoritySnapshot; registrar: AuthoritySnapshot}
export interface HeldActivationAvailability {
  action: 'TransitionActivationLane'; wire_version: '0.15-e15-design';
  authorized_scope_id: string; state: 'HELD'; reason_key: string; evidence_links: [];
  executable: false; route: null; apply_action: null;
}

export function createHeldActivationAvailability(
  sql: postgres.ISql, trust: ProvisioningTrust, identity: SubjectTrust,
  provider: ProviderSessionClient, currentProof: (signal: AbortSignal) => Promise<PlatformAuthorityCheckpoint | null>,
) {
  if (!trust.heldActivationStatus?.capabilityKey || !isUuid(trust.heldActivationStatus.registeredScopeId)
      || !trust.scopeRegistrarCapabilityKey || typeof provider?.getUser !== 'function') {
    throw new TypeError('incomplete_held_activation_read');
  }
  const {capabilityKey,registeredScopeId} = trust.heldActivationStatus;
  const scopeId = registeredScopeId.toLowerCase(), registrarKey = trust.scopeRegistrarCapabilityKey;
  const crypto = createPlatformProofVerifier(trust);
  const authenticate = createSubjectVerifier(identity,provider);
  return async (selector: string, scope: string, authorization: string | undefined): Promise<HeldActivationAvailability|null> => {
    if (!aliases.has(selector) || !isUuid(scope) || scope.toLowerCase() !== scopeId || !authorization) return null;
    const controller = new AbortController();
    const end = performance.now()+5000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(new Error('held_status_timeout'));},5000);
    });
    const bounded = <T>(task: PromiseLike<T>) => Promise.race([task,deadline]);
    try {
      const subject = await bounded(authenticate(authorization));
      if (!subject) return null;
      const checkpoint = structuredClone(await bounded(currentProof(controller.signal)));
      if (!checkpoint) return null;
      const readBasis = async () => {
        const query = sql<{basis: Basis|null}[]>`SELECT sas.held_lane_read_basis(
          ${subject}::text,${scopeId}::uuid,${capabilityKey}::text,${registrarKey}::text) AS basis`;
        return (await bounded(query.signal(controller.signal)))[0]?.basis;
      };
      // Authenticate on both sides of a single native snapshot. A logout while
      // the checkpoint or the database is pending must suppress the status.
      if (await bounded(authenticate(authorization)) !== subject) return null;
      const basis = await readBasis();
      if (!basis?.reader || !basis.registrar || basis.scope_id !== scopeId) return null;
      const {reader,registrar} = basis;
      if (reader.observed_at !== registrar.observed_at || reader.grants.length !== 1 || registrar.grants.length !== 1) return null;
      const observed = BigInt(reader.observed_at);
      const head = crypto.verifyHead(reader.history,checkpoint,reader.observed_at);
      if (!head || registrar.grants[0].record.id !== basis.registrar_grant_id) return null;
      const pairs = [[heldActivationRead,reader],['sas.activation_scope_registry',registrar]] as const;
      for (const [purpose,source] of pairs) {
        const candidate=source.grants[0], g=candidate.record;
        if (g.principal_id !== source.actor_id || g.state !== 'ACTIVE' || !g.valid_to
            || BigInt(g.valid_from)<BigInt(head.record.effective_at) || BigInt(g.valid_from)>observed
            || BigInt(g.valid_to)<=observed
            || !crypto.verifyGrantSignature(purpose,head,candidate,checkpoint,source.observed_at)) return null;
      }
      if (await bounded(authenticate(authorization)) !== subject) return null;
      const now=BigInt(Date.now())*1000n;
      if (pairs.some(([,source])=>now>=BigInt(source.grants[0].record.valid_to))) return null;
      const expiry=decodeJwt(authorization.replace(/^Bearer +/i,'')).exp;
      if (!expiry || Date.now()>=expiry*1000 || performance.now()>=end || now>=BigInt(checkpoint.validUntil)
          || (head.record.valid_until!==null && now>=BigInt(head.record.valid_until))) return null;
      return {action,wire_version:version,authorized_scope_id:scopeId,state:'HELD',
        reason_key:'platform.activation_lane.producer_held',evidence_links:[],executable:false,route:null,apply_action:null};
    } catch { return null; }
    finally { clearTimeout(timer); }
  };
}
