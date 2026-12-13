import type postgres from 'postgres';
import {readDirectScopeDenial} from './resolve-authority.ts';
import type {ResolveScopeRequest} from './resolve-scope.ts';
import type { VerifiedSession } from './contract.ts';
import { createSubjectVerifier, type SubjectTrust, type ProviderSessionClient } from './verified-subject.ts';

type RootIdentity = VerifiedSession & { scope_id: string };
interface RootRow {
  principal_id: string;
  tenant_id: string;
  scope_id: string;
}

// Trust and connection are supplied by the server. No input selects a host,
// credential or database role. A matched membership authorizes no action.
// The three database reads the B01 session routes need. Default: direct SQL as the connected role. The restricted runtime injects api.* reads instead
// (see restricted-runtime-postgres.ts) so the application role needs no table privilege at all.
export interface RootQueries {
  // authorization (UI-F1): the caller's own bearer, so a query that binds the subject (040) can bind it; direct queries ignore it.
  registered(subject: string, authorization?: string): Promise<boolean>;
  membership(subject: string, tenantId: string, scopeId: string, authorization?: string): Promise<RootRow[]>;
  denialBasis(subject: string, actor: string, request: ResolveScopeRequest, authorization?: string): ReturnType<typeof readDirectScopeDenial>;
}
export type {RootRow};
function directQueries(sql: postgres.ISql): RootQueries {
  return {
    async registered(subject) {
      const [row] = await sql<{ registered: boolean }[]>`
        SELECT count(*) = 1 AS registered FROM iam.principal
        WHERE auth_subject = ${subject} AND state = 'ACTIVE'
      `;
      return row?.registered === true;
    },
    membership: (subject, tenantId, scopeId) => sql<RootRow[]>`
          WITH target(tenant_id, scope_id) AS (VALUES (${tenantId}::uuid, ${scopeId}::uuid))
          SELECT membership.principal_id, target.tenant_id, target.scope_id
          FROM target
          CROSS JOIN LATERAL iam.current_root_membership(
            ${subject}::text, target.tenant_id, target.scope_id
          ) AS membership
        ` as unknown as Promise<RootRow[]>,
    denialBasis: (subject, actor, request) => readDirectScopeDenial(sql, subject, actor, request),
  };
}
export function createRootScopeBackend(trust: SubjectTrust, sql: postgres.ISql, auth?: ProviderSessionClient, queries: RootQueries = directQueries(sql)) {
  const verifySubject = createSubjectVerifier(trust, auth);
  return {
    verifySubject,
    async resolveDirectDenial(authorization:string,subject:string,actor:string,request:ResolveScopeRequest) {
      // Request parsing/body delivery may outlive its original provider session.
      if (!auth || await verifySubject(authorization)!==subject) return null;
      return queries.denialBasis(subject,actor,request,authorization);
    },
    async hasRegisteredSession(authorization: string): Promise<boolean> {
      if (!auth) return false;
      const subject = await verifySubject(authorization);
      if (!subject) return false;
      // UI-F1: a token the database refuses to bind (e.g. signed by a key it has not pinned) is simply not a session, not an outage.
      try { return await queries.registered(subject, authorization); }
      catch (e) { if (e instanceof TypeError && e.message === 'restricted_unauthenticated') return false; throw e; }
    },
    async resolveRootMembership(subject: string, tenantId: string, scopeId: string, authorization?: string): Promise<RootIdentity | null> {
      try {
        const rows = await queries.membership(subject, tenantId, scopeId, authorization);
        if (rows.length !== 1) return null;
        const [row] = rows;
        return {
          actor_id: row.principal_id,
          scope_id: row.scope_id,
          scope: {
            tenant_id: row.tenant_id, legal_entity_id: null,
            business_id: null, site_id: null, location_id: null,
          },
        };
      } catch (e) {
        // UI-F1 review round 1 F4: a token the database refuses to bind is no membership (REJECTED), as on /session; any other fault stays retryable.
        if (e instanceof TypeError && e.message === 'restricted_unauthenticated') return null;
        throw new Error('membership_lookup_unavailable');
      }
    },
  };
}
