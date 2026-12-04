# B02 — Database role contract and the open least-privilege finding (LOCAL CANDIDATE, unreviewed)

## Finding (root cause, reproduced on PostgreSQL 17.12)
The application currently requires a **superuser/BYPASSRLS** connection. Evidence:
* `pg_policies` holds **0** policies in `pol`, `iam`, `sas`; every protected table is `ENABLE` + `FORCE ROW LEVEL SECURITY` with `REVOKE ... FROM PUBLIC`.
* A probe role (`LOGIN NOSUPERUSER NOBYPASSRLS`) with table SELECT/INSERT and schema USAGE reads **0 rows** from `pol.action_subject_kind`, and receives
  `permission denied for function root_grant_fact` / `effective_approval_settings`.
* The 022–032 guard functions are `SECURITY INVOKER` with `SET row_security=off`; for a non-bypass role PostgreSQL raises an error when a policy applies, so even with
  grants every guarded write would fail for a restricted role.

## What is therefore NOT done
No least-privilege application role, no RLS policies, no SECURITY DEFINER writer API. `src/runtime.ts` connects with whatever role the operator provides and uses no superuser-only feature itself,
but the schema does not yet work for a restricted role. Do not claim the least-privilege requirement is met.

## Smallest reviewed design (proposed, not implemented)
1. `core10_owner` (NOLOGIN, owns functions only), `core10_app_writer` and `core10_app_reader` (LOGIN created by the operator; no BYPASSRLS, no CREATEROLE).
2. Convert each native writer/guard to `SECURITY DEFINER SET search_path=pg_catalog` owned by a narrowly scoped definer role; grant EXECUTE only to `core10_app_writer`; keep tables closed to direct DML.
3. Tenant RLS policies keyed on a server-set `core10.tenant_id` GUC for the reader role; no policy for direct writes.
4. Tests with the actual restricted roles: direct SQL denied, cross-tenant isolation, revoked authority, unauthorized action rejected.
