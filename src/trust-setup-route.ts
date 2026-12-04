// Authenticated Owner trust-setup route (LOCAL CANDIDATE, unreviewed): POST /api/v1/trust-setup/{enroll|verify|activate|rotate|revoke|history}.
// It exists ONLY when a server wires trusted dependencies (createApp(..., {trustSetup})). Properties:
//  * The acting principal is derived from the VERIFIED provider session (never from the body). The body carries PUBLIC key material only;
//    private keys, passwords and secrets are never accepted (exact key sets) and provenance is always OPERATIONAL (never wire-selectable).
//  * Who may enroll / verify / activate / rotate / revoke is decided by the database ceremony contract (migrations 016 + 030): the enroller,
//    the root principal and the independent witness have distinct roles; the witness cannot be the enroller or key holder.
//  * Refusals are uniform ({code:'held'}); no reason, digest or principal detail leaves the server. Nothing here creates authority.
import {isUuid} from './contract.ts';
import type {createTrustAnchorService} from './trust-anchor.ts';

export interface TrustSetupRouteDeps {
  readonly service: ReturnType<typeof createTrustAnchorService>;
  // Verified provider session -> ACTIVE registered principal id; null when unauthenticated or unregistered.
  readonly principalOf: (authorization: string) => Promise<string | null>;
}
export interface RouteRequest { readonly method: string; readonly path: string; readonly authorization: string | undefined; readonly body: unknown }
export interface RouteResponse { readonly status: number; readonly body: unknown }
const PREFIX = '/api/v1/trust-setup/';
const SHAPES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  enroll: ['principal_id', 'root_record_id', 'public_key', 'proof_signature'],
  verify: ['key_id', 'observed_fingerprint'],
  activate: ['key_id'],
  rotate: ['key_id', 'successor_key_id'],
  revoke: ['key_id', 'reason_digest'],
  history: ['key_id'],
});
const held: RouteResponse = Object.freeze({ status: 403, body: Object.freeze({ code: 'held', effect_refs: Object.freeze([]) }) });
const invalid: RouteResponse = Object.freeze({ status: 400, body: Object.freeze({ code: 'invalid_request', effect_refs: Object.freeze([]) }) });
const noAuth: RouteResponse = Object.freeze({ status: 401, body: Object.freeze({ code: 'unauthenticated', effect_refs: Object.freeze([]) }) });
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const hex64 = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const b64u = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && /^[A-Za-z0-9_-]+$/.test(v);
const eventView = (e: { seq: number; kind: string; at: Date; chain: string }) => ({ seq: e.seq, kind: e.kind, at: e.at.toISOString(), chain: e.chain });

export function createTrustSetupRoute(deps: TrustSetupRouteDeps) {
  return async function handle(req: RouteRequest): Promise<RouteResponse | null> {
    if (!req.path.startsWith(PREFIX)) return null;
    const op = req.path.slice(PREFIX.length);
    if (!Object.hasOwn(SHAPES, op) || req.method !== 'POST') return held;
    if (typeof req.authorization !== 'string' || !req.authorization.length) return noAuth;
    if (!plain(req.body)) return invalid;
    const body = req.body, shape = SHAPES[op];
    // Exact key set: unknown fields (provenance, private keys, actor ids, passwords) are rejected outright.
    if (!Object.keys(body).every(k => shape.includes(k)) || !shape.every(k => k in body)) return invalid;
    try {
      const actor = await deps.principalOf(req.authorization);
      if (!actor || !isUuid(actor)) return held;
      switch (op) {
        case 'enroll': {
          if (!isUuid(body.principal_id) || !isUuid(body.root_record_id) || !b64u(body.public_key, 200) || !b64u(body.proof_signature, 200)) return invalid;
          const r = await deps.service.enroll({ enrollerId: actor, principalId: body.principal_id, rootRecordId: body.root_record_id,
            publicKey: body.public_key, proofSignature: body.proof_signature, provenance: 'OPERATIONAL' });
          return { status: 201, body: { key_id: r.keyId, provenance: r.provenance, effect_refs: [] } };
        }
        case 'verify': {
          if (!hex64(body.key_id) || !hex64(body.observed_fingerprint)) return invalid;
          const e = await deps.service.verify({ witnessId: actor, keyId: body.key_id, observedFingerprint: body.observed_fingerprint });
          return { status: 200, body: { event: eventView(e), effect_refs: [] } };
        }
        case 'activate': {
          if (!hex64(body.key_id)) return invalid;
          return { status: 200, body: { event: eventView(await deps.service.activate({ actorId: actor, keyId: body.key_id })), effect_refs: [] } };
        }
        case 'rotate': {
          if (!hex64(body.key_id) || !hex64(body.successor_key_id)) return invalid;
          return { status: 200, body: { event: eventView(await deps.service.rotate({ actorId: actor, keyId: body.key_id, successorKeyId: body.successor_key_id })), effect_refs: [] } };
        }
        case 'revoke': {
          if (!hex64(body.key_id) || !hex64(body.reason_digest)) return invalid;
          return { status: 200, body: { event: eventView(await deps.service.revoke({ actorId: actor, keyId: body.key_id, reasonDigest: body.reason_digest })), effect_refs: [] } };
        }
        default: { // history
          if (!hex64(body.key_id)) return invalid;
          const h = await deps.service.historyFor(body.key_id, actor); // participant-only (key holder, enroller, ceremony actors/witnesses, root principal)
          return h.ok ? { status: 200, body: { events: h.events.map(eventView), effect_refs: [] } } : held;
        }
      }
    } catch { return held; }
  };
}

// Verified-session principal lookup (Postgres): exactly one ACTIVE iam.principal for the verified subject.
import type postgres from 'postgres';
export function createPrincipalResolver(sql: postgres.Sql, verifySubject: (authorization: string) => Promise<string | null>) {
  return async (authorization: string): Promise<string | null> => {
    const subject = await verifySubject(authorization);
    if (!subject) return null;
    const rows = await sql<{ id: string }[]>`SELECT id FROM iam.principal WHERE auth_subject = ${subject} AND state = 'ACTIVE'`;
    return rows.length === 1 ? rows[0].id : null;
  };
}
