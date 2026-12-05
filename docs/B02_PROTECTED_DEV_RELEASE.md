# B02 Protected DEV release runbook

Scope: Supabase project `oveezwznpqmdehufupbf` and Worker `core10-erp-dev-owner-preview` only. No production, no new projects, domains or paid resources.

## 1. Database: backup, verification and restore

* Pre-release state (read-only, 2026-12-05): ledger `foundation.migration` holds exactly 001-007 with checksums equal to `migrations/001..007`;
  schemas `foundation, iam, ops, sas`; every table except the ledger has 0 rows; no `c10_*` roles; migration owner `postgres`
  (not superuser; CREATEROLE, BYPASSRLS; `createrole_self_grant` empty).
* Backup: the schema is fully reproduced by migrations 001-007 (checksum-equal) and there is no business data. Proof: applying 001-007 to the
  real Supabase image `supabase/postgres:17.12.0.006` yields a catalog fingerprint (`deploy/supabase/fingerprint.sql`: columns, constraints,
  indexes, functions, triggers, policies, RLS, ACLs, owners) identical to the live project's. The fingerprint and ledger readback are archived.
* Restore: recreate 001-007 with `tools/migrate.py` output on an empty database of the same project; no data to reload.
* The release unit is atomic: any failure rolls the whole unit back (observed in rehearsal: ledger stayed at 7 after a failure).

## 2. Release unit (migrations 008-036)

`python3 deploy/supabase/render_release.py <out.sql>` renders one plain-SQL unit. It asserts the exact 001-007 ledger, creates the three NOLOGIN
`c10_*` roles exactly as migration 034 does, applies 008-036 with ledger rows and checks the ledger is exactly 36.

Supabase-specific finding (rehearsed): on PostgreSQL 17 with `createrole_self_grant` empty, the role that creates `c10_definer` receives only
ADMIN on it, so `ALTER ... OWNER TO c10_definer` ("must be able to SET ROLE") and creating functions in schema `api` (owned by `c10_definer`)
fail. The unit grants `c10_definer` (INHERIT, SET) to the migration owner for the unit only and revokes it before the ledger check. The
migration files themselves are unchanged.

Rehearsal on `supabase/postgres:17.12.0.006` as the non-superuser `postgres` role: unit applied; ledger 36; `c10_*` roles have no SUPERUSER,
BYPASSRLS or LOGIN; RLS enabled and forced on every CORE 10 table; no grants to `anon`, `authenticated` or `service_role` and no schema USAGE
for them; the restricted-runtime, enforcement, B1-B3 remediation and settings-workflow PostgreSQL suites produce results identical to the
accepted receipt. Administrative drills that alter objects owned by `c10_definer` (e.g. revoking EXECUTE on an `api.*` function) need the
same temporary grant: `GRANT c10_definer TO postgres WITH INHERIT TRUE, SET TRUE;` ... `REVOKE c10_definer FROM postgres;`.

Range-type constructor functions in CORE 10 schemas are owned by `supabase_admin` on Supabase (platform behaviour). The schemas grant no USAGE
to `anon`/`authenticated`/`PUBLIC`, so they are unreachable from the Data API.

Live apply (exactly one transaction): Supabase `apply_migration` with the rendered file as its single query (one implicit transaction),
or `psql -1 -v ON_ERROR_STOP=1 -f`; never a plain `psql -f`. The unit refuses pre-existing `c10_*` roles with any of SUPERUSER, BYPASSRLS,
LOGIN, CREATEROLE, CREATEDB or REPLICATION. After apply, read back: ledger 36; the `postgres` memberships in `c10_*` are ADMIN only
(no INHERIT, no SET); `deploy/supabase/fingerprint.sql` equals the rehearsal fingerprint.

## 3. Restricted runtime login role

Created by the operator, never by the application: `CREATE ROLE c10_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer;`
The Owner sets its password in the Supabase dashboard; the password is entered only into the Cloudflare Hyperdrive configuration
(below), never into chat, source or logs.

Hosted connection (finding 2026-12-05): every Supabase Postgres endpoint (Supavisor session/transaction pooler and the direct host) presents a
certificate issued by the private "Supabase Root 2021 CA". Workers TCP sockets trust public CAs only, so a direct `sslmode=require` connection
fails with `TLS_HANDSHAKE_FAILED` (reproduced from the Cloudflare edge). The Worker therefore connects only through the Hyperdrive binding
`C10_HYPERDRIVE` (Workers Free plan): origin = Supavisor session pooler, user `c10_runtime.<project-ref>`, database `postgres`, TLS
`verify-full` against the uploaded CA certificate `supabase-root-2021-ca` (sha256 fingerprint 80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:
82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA, public download prod-ca-2021.crt), query caching disabled. The Hyperdrive config is `core10-erp-dev-db`
(id `3ae642acea9148fca1295c88ac02b73d`, not a secret, recorded in `deploy/worker/wrangler.jsonc`; CA id `41629970-d362-4e99-9a17-ace3258c0dd3`). A `C10_DATABASE_URL` Worker secret is ignored by the Worker and should be deleted.

## 4. Worker adapter

`deploy/worker/worker.ts` hosts the same request handler as `node src/server.ts` (`createHandler`) composed by the same `composeRuntime`.
Per request it opens its own restricted connection (Workers cannot share sockets across requests) and closes it after the response.
Configuration is the Worker's C10_* secrets plus the `C10_HYPERDRIVE` binding (the only database source); incomplete configuration keeps the default-deny shell. Static files are build-time copies
(`deploy/worker/build-assets.mjs`). `deploy/worker/local-acceptance.py` runs one request matrix against Node and the Worker under workerd with
the same configuration (restricted login role, real GoTrue) and requires identical responses.

`C10_CEREMONY_DATABASE_URL` must NOT be set on the Worker: the Owner trust ceremony runs only through its separately reviewed arrangement.
Each request uses at most 2 pooler connections; pool exhaustion fails closed (503). Access: the workers.dev hostname is protected by the
existing Cloudflare Access application (Owner only); the application additionally authenticates every protected route.

Deploy (Protected DEV): `npm ci` (root), then `cd deploy/worker && npm ci && node build-assets.mjs && npx wrangler deploy`, or the same bundle
uploaded through the Cloudflare API; record the asset hashes printed by build-assets.mjs and the bundle sha256 and compare after deploy.
Configuration is held only as Worker secrets (secrets persist across deploys). Rollback: `npx wrangler rollback
f3779108-2450-44af-9486-ad8de67df724` (the preserved B01 version) or the dashboard's Deployments > Rollback.
