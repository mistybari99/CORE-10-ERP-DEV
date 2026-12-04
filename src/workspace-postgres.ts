// Server-resolved authenticated workspaces. The caller supplies only the provider authorization header; the verified
// subject is derived by the trusted verifier, never from the request body. A workspace is a CURRENT, UNAMBIGUOUS root
// membership (iam.current_root_membership) of an ACTIVE principal in an ACTIVE tenant's TENANT scope. A listed workspace
// grants NO action: every operation still needs its own current authority decision (see SettingsAuthority).
import type postgres from 'postgres';

export interface Workspace { readonly tenant_id: string; readonly scope_id: string }
export type WorkspaceResolver = (authorization: string) => Promise<readonly Workspace[] | null>;

export function createWorkspaceResolver(
  sql: postgres.Sql,
  verifySubject: (authorization: string) => Promise<string | null>,
): WorkspaceResolver {
  return async function workspaces(authorization: string): Promise<readonly Workspace[] | null> {
    if (typeof authorization !== 'string' || !authorization.length) return null;
    const subject = await verifySubject(authorization);
    if (!subject) return null;
    const rows = await sql<{ tenant_id: string; scope_id: string }[]>`
      SELECT DISTINCT m.tenant_id, m.scope_id
      FROM iam.principal AS p
      JOIN iam.membership AS m ON m.principal_id = p.id
      CROSS JOIN LATERAL iam.current_root_membership(p.auth_subject, m.tenant_id, m.scope_id) AS current
      WHERE p.auth_subject = ${subject} AND p.state = 'ACTIVE'
      ORDER BY m.tenant_id, m.scope_id
    `;
    return Object.freeze(rows.map(r => Object.freeze({ tenant_id: r.tenant_id, scope_id: r.scope_id })));
  };
}
