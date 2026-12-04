# B02 — Restricted database runtime (CP07, migrations 034 + 035) (LOCAL CANDIDATE, unreviewed)

Status: STRUCTURE_IMPLEMENTED and RUNTIME_VERIFIED on the local pinned stack only (PostgreSQL 17.12, real GoTrue 2.199.0, Chromium). **Not independently accepted. Not hosted.**
Supersedes the earlier "open least-privilege finding": the application no longer needs a superuser or BYPASSRLS connection.

## Roles
| Role | Kind | Purpose |
|---|---|---|
| `c10_definer` | NOLOGIN, owns `api.*` | Internal owner of the application API. Holds only the SELECT / policy / INSERT privileges the API needs. Never used by a connection. |
| `c10_app_writer` | NOLOGIN group | EXECUTE on `api.*` only. Operator creates the LOGIN role(s) as members: `CREATE ROLE <name> LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`. |
| `c10_app_reader` | NOLOGIN group | EXECUTE on the read-only subset of `api.*`. |
| migrator (operator-held, separate) | existing owner | Applies migrations (`tools/migrate.py`). Never the application role. No credential is stored in this repository. |

`C10_DATABASE_URL` must name a LOGIN member of `c10_app_writer` (or `c10_app_reader` for read-only deployments). `composeRuntime` always uses the restricted adapters (`src/restricted-runtime-postgres.ts`).

## Design rules (all tested with actual restricted roles, `tests/restricted-runtime-postgres.mjs`)
* No table privilege for the application; every table stays `ENABLE` + `FORCE` row level security. `c10_definer` has explicit permissive policies only on the tables the API reads.
* Every `api.*` function is `SECURITY DEFINER`, owned by `c10_definer`, `SET search_path = pg_catalog, pg_temp`, `REVOKE ... FROM PUBLIC`, `EXECUTE` granted explicitly. The only other SECURITY DEFINER functions are three named audit/enforcement checks (`require_settings_audit`, `require_settings_audit_matches`, `require_enforcement_current`); the test asserts that exact list.
* **No tenant session variable authorizes anything.** Each call carries the application-verified provider subject; the function re-proves identity → current membership → current grant for the exact tenant, scope and action, with deny-overrides-allow. A pooled connection carries no identity (checked on one connection, and 60 interleaved calls).
* Default deny: unregistered action, unregistered subject, other tenant, revoked grant or membership, revoked EXECUTE, and a revoked role membership each fail (`42501` / held).
* Authority barrier: live checks take a shared per-tenant advisory lock; grant, membership, publication, adoption and termination writes take the exclusive lock. A revocation therefore waits for an in-flight effect commit and the next check sees it (`tests/enforcement-postgres.mjs`, `barrier`).

## Live writes vs. historical verification (backdating)
`pol.settings_authority_ok` treats `current_user = 'c10_definer'` (i.e. a call through `api.*`) as **live**: the instant must be the database clock (not in the future and not older than 5 s; the authority decision must also be no older than 5 s), and authority is re-proved at `clock_timestamp()` under the barrier. A past or future observation time is refused (`42501`). Only a non-definer role (migrator restore / verification) re-proves at the recorded instant. Evidence: `backdating` and `historical_*` scenarios.

## Restore
A restore is a validated dump **with owners** (the `c10_*` roles pre-exist in the cluster). `tests/postgres.py` compares, between source and restored database, a census of function owner / SECURITY DEFINER flag / `proconfig` / ACL, RLS policies, table owner / RLS flags / ACL, and the row census; foreign keys must be validated (`0/N`); then it re-checks, as the restricted roles, that table access and `api.settings_append` are still denied. Note: `pg_dump` never carries ACLs of implicit range/multirange constructor functions; they are excluded from the ACL census and remain bounded by schema USAGE, which PUBLIC does not hold.

## Residual risks and limits (disclosed, not hidden)
1. **Identity trust.** The application role passes the *verified* subject. A compromised application role could therefore act as any subject **within that subject's real grants** (never beyond them, never across tenants, never as an unregistered subject). Mitigations belong to deployment (network, secret handling, provider-token verification in the application); a signed-subject proof to the database is a possible later design, not implemented.
2. **Review workflow not behind `api.*`.** Requests, stages, votes and rule-definition registration still run on the administrator connection (`createPolicyLifecycleWriter`). The real-provider E2E performs review there; only proposal, publication, adoption, effective lookup and suspend/resume/revoke go through the restricted role.
3. Reviewer role keys are not enforced at the database (there is no role registry). Review independence (reviewer ≠ requester ≠ actor) is enforced.
4. The mandatory-review flag and the effect digest come from module code that calls `api.enforce_effect`; the registry (MONETARY) is authoritative for settings, not for a module's own digest.
5. The barrier covers grants and memberships, not principal state (disabling a principal is not serialized by it).
6. The Owner trust ceremony route needs a **separate privileged connection** (`C10_CEREMONY_DATABASE_URL`). Without it the route is not mounted. That connection is not the application role and must be held by the ceremony operator.
7. No real Purchase / Sales / Stock / Accounts module exists. The enforcement fixtures are test objects, not business modules.
