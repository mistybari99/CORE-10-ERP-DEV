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
export function createRootScopeBackend(trust: SubjectTrust, sql: postgres.ISql, auth?: ProviderSessionClient) {
  const verifySubject = createSubjectVerifier(trust, auth);
  return {
    verifySubject,
    async resolveDirectDenial(authorization:string,subject:string,actor:string,request:ResolveScopeRequest) {
      // Request parsing/body delivery may outlive its original provider session.
      if (!auth || await verifySubject(authorization)!==subject) return null;
      return readDirectScopeDenial(sql,subject,actor,request);
    },
    async hasRegisteredSession(authorization: string): Promise<boolean> {
      if (!auth) return false;
      const subject = await verifySubject(authorization);
      if (!subject) return false;
      const [row] = await sql<{ registered: boolean }[]>`
        SELECT count(*) = 1 AS registered FROM iam.principal
        WHERE auth_subject = ${subject} AND state = 'ACTIVE'
      `;
      return row?.registered === true;
    },
    async resolveRootMembership(subject: string, tenantId: string, scopeId: string): Promise<RootIdentity | null> {
      try {
        const rows = await sql<RootRow[]>`
          WITH target(tenant_id, scope_id) AS (VALUES (${tenantId}::uuid, ${scopeId}::uuid))
          SELECT membership.principal_id, target.tenant_id, target.scope_id
          FROM target
          CROSS JOIN LATERAL iam.current_root_membership(
            ${subject}::text, target.tenant_id, target.scope_id
          ) AS membership
        `;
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
      } catch {
        throw new Error('membership_lookup_unavailable');
      }
    },
  };
}
