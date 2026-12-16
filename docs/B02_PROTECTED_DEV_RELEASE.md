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

## 5. Language System (CR-MC04-OWNER-LANGUAGE-CONFORMANCE-01, CR-MC04-LANGUAGE-SHARED-FOUNDATION-01)

Source of truth: CP0025 `master/language/` (all 14 files checked against the CP0025 manifest by sha256, 14 of 14 matched), notably
`OWNER_LANGUAGE_SYSTEM_ORIGINAL.md` ac10d989d9c80ebab7773939b7c1cdad16c76f74e8e67ff556401e520df78374,
`01_LANGUAGE_ARCHITECTURE.md` ff40b707aaee1c62281979abd3d7619fe0a57c3f2bdb13ecb44ce844da809e5e,
`06_TERMINOLOGY_AND_MESSAGE_EXAMPLES.json` 900e2343b3e99f1e67118ff2ace6b3b861a30759a589f54514596ba081e81c16,
`07_LANGUAGE_ACCEPTANCE_AND_DOD.json` bf8784230701fa90abcd434fd78dacb7ed6064ded35cdc8cf9a172e49b66b6e9 and
`08_LANGUAGE_SELECTION_AND_AUTHORITY.md` 09fc0f81eb09002bdcc70980d4514286d86c70e357e20da0a9050a8b90cddfb7.

One shared mechanism, reused by every current and future screen: `web/language.js` (resolver, validator, templates) and `web/locales.json`
(one bundle: three profiles, a central terminology dictionary and every message with its type, terms and typed parameters). Profiles are
`BN` (বাংলা), `ENG_BNG` (Eng-Bng) and `EN` (English), in that order with invariant names. `ENG_BNG` is Bengali grammar in Bengali script
with familiar English terms in English spelling; its BCP 47 tag is `bn` and its formatter `bn-BD`, never `bn-Latn` or `en-bn`. A new route
registers its keys in this bundle before release; the release check (`validateBundle`, run in `npm test` and again when the shell loads)
fails on any missing key/profile, parameter mismatch, malformed template, Romanized Bengali, Bengali in English, a discouraged Bengali term,
or a term used inconsistently. Release default: `system_default` = `EN`, explicit in the bundle and unchanged from the accepted behaviour;
changing it is an Owner configuration decision. The choice on a device is kept on that device; persistent per-user assignment through
`locale.display` stays held until that existing API is admitted. Linguistic approval is a separate native/domain review (pending); the
automated checks are not linguistic approval.

Formatting choices recorded for this release: digits are a per-profile setting (`numbering`), independent of language (OLS ch. 19);
all three profiles show English digits, matching the canonical amounts, versions and UTC timestamps on the same screen, and Bengali digits
(`beng`) are a supported setting for the Owner to choose. Dates and times are shown as canonical UTC values in this release (no localized
date formatting). The language choice is kept on this device only and is not a stored account preference. Review status: an independent
AI engineering review of the code and a separate AI language-conformance review were applied (meaning fixes: approval is needed *at or above*
the threshold, matching enforcement; a resumption is reported as effective again); native and domain approval by the Owner remains pending.

Requirement → code → visible result → test (anti-drift map for this correction):

| Requirement (source) | Code | Visible result | Test |
|---|---|---|---|
| Three independent modes, invariant names (OLS ch. 2; OLS-T02) | `language.js` PROFILE_IDS/NAMES, `index.html` selector | বাংলা / Eng-Bng / English in every mode | owner-preview OLS-T02; tests/shell.py |
| No Romanized Bengali; Bengali-script sentences (ch. 3–6; OLS-T04) | `locales.json`, validator ROMANIZED/script rules | e.g. "এই Session-এ কোনো Workspace বা Business Action নেই।" | owner-preview OLS-T04; shell.py script check |
| One central glossary, consistent terms (ch. 8, 16; OLS-T08/T16) | `locales.json` terms (TERM-xxx from source, LT-xxx engineering draft) | অ্যাপ্রুভাল, সেটিংস, ওয়ার্কস্পেস everywhere | owner-preview OLS-T08/T16 |
| Every rendered text registered (ch. 11, 28; OLS-T11/T32) | `data-key`, `t()` calls only | no hard-coded UI text | owner-preview OLS-T11/T32 |
| Explicit fallback and safe failure (ch. 18; OLS-T18) | `resolve()` fallback + `data-fallback`, `SAFE_FAILURE` | dashed marker on fallback text; safe message if bundle fails | owner-preview OLS-T18; shell.py locales abort |
| Typed templates, no grammar by concatenation (ch. 14, 17) | `parseTemplate` (placeholders, plural, select) | e.g. "২টি ওয়ার্কস্পেস", "1 workspace is" | owner-preview templates |
| Canonical values and user text unchanged (ch. 19–20; OLS-T19/T20/PARITY-01) | text parameters passed through | amounts/currency/version/reasons identical in all modes | owner-preview T19/T20; e2e lifecycle reasons |
| Switch keeps state, no effect (ch. 10; OLS-T10) | `selector` change swaps context only | typed values kept, no request sent | tests/shell.py (`sent == []`, values kept) |
| Personal choice ≠ organisation default (ch. 9, 27; OLS-T27) | device-only choice; `system_default` in bundle | — | owner-preview preference test (persistent assignment held) |

Not in this correction (held by contract, map to later packages): document/PDF/font rendering, notifications, customer/tenant preference
publication (`PublishLocalePolicy`, `PublishConfigurationAssignment`), search aliases, AI text. No schema, authority or business value changed.

## 6. B02 exit batch: site lifecycle and consented support access (migration 038, CR-B02-LEAD-01-EXIT-BATCH-01)

Selected CP0025 contracts (master/current/02_COMMAND_DESIGN_CANDIDATE.json, 01_TABLE_DESIGN_CANDIDATE.json, sha256-matched to the CP0025
manifest): CreateSite, PauseSite, ResumeSite (actor: owner / organization administrator) and GrantSupport for its consented
tenant-administrator branch only. Writers: `api.create_site`, `api.pause_site`, `api.resume_site`, `api.grant_support`,
`api.support_access` (EXECUTE to `c10_app_writer` only). Each re-proves the verified subject's current tenant-root grant for the exact
action through `api._mint` and records the decision; references to a business, scope or evidence must resolve in the same tenant.

* `org.site` (immutable) and a same-tenant `SITE` scope are created in one transaction; site codes are unique per tenant. The parent
  business must be ACTIVE with a BUSINESS scope (and its entity and tenant root) current now; the SITE scope ends no later than that
  BUSINESS scope and is bound to the same business-entity association period, and a BUSINESS scope with an open SITE scope cannot
  be closed or deleted first (triggers `org.site_scope_within_business`, on insert, interval update and delete). BUSINESS and SITE
  scope writes of one business serialise on one per-business transaction lock (`org.lock_business_scopes`, READ COMMITTED only),
  which `api.create_site` takes before it reads the business scope, so a concurrent close and CreateSite cannot both commit.
* `org.site_lifecycle` is append-only: odd events pause, even events resume, contiguous by trigger; the current state is derived
  (`org.site_state`). Resume needs the expected version (a missing or stale version is `23514`, never a retryable `40001`), a review
  and at least one reconciliation reference.
* Live time: every effective instant is the database clock within a 5 second tolerance (the existing live-write rule of
  `docs/B02_RUNTIME_ROLES.md`), never in the future and never before the site's creation or an event already recorded, so history
  is never backdated.
* Idempotency: same key, same actor and same payload replays; another actor or a changed payload is `23505`. Payload hashes use
  epoch-microsecond instants and NFC-normalized text, so a retry from a session in another time zone, or with a decomposed spelling,
  replays instead of conflicting.
* `sas.support_grant` (immutable, never self-granted, expiry at most 72 hours). `api.support_access` allows access only through an
  unexpired grant for the exact tenant and scope while the tenant is ACTIVE, the scope and its whole parent chain are current
  (TENANT root; ENTITY scope with an ACTIVE entity; BUSINESS scope with an ACTIVE business; `api._support_scope_current`) and the
  granter still holds the exact GrantSupport authority grant recorded on the support grant (`granter_authority_grant_id`): once that
  authority grant is revoked or ends, the support grant stays ended even if the same authority is granted again. A grant also ends
  for good at expiry or when the granted scope's own interval ends. (A revocation or interval end is final through every api writer;
  only a direct administrator rewrite of it in place, outside the runtime, could reopen access before expiry.) Access is only suspended (allowed again before expiry once the
  condition clears) while the tenant is not ACTIVE, a scope or state above the granted scope is not current, or the granter's
  membership or root grant fact is not in force, because those states are rewritten in place. Every unexpired grant for the scope
  is evaluated; access is allowed if any one passes. Every attempt by a principal that holds or held a support grant in the tenant is written to
  `sas.support_access_audit`; any other caller (unknown subject, no grant in the tenant, wrong tenant/scope pair) gets the same
  uniform refusal and writes nothing, so the call neither reveals a tenant's scopes nor lets unrelated callers fill its audit.
* The definer may insert `SITE` scopes only (RLS policy); tenant, entity and business scopes keep their earlier shape rules.

Disclosed limits: the stock, custody, order and obligation guards of PauseSite/ResumeSite have no subject until B04+ modules exist, so
the disposition plan, reconciliations and review are required to be existing same-tenant evidence artifacts and are recorded, not
interpreted (there is no evidence-kind registry yet); at 038 there was no RevokeSupport command and no way to close a SITE scope (once a
site existed its BUSINESS scope could not be closed or shortened); both are added by migration 042 (section 7); a deactivated support principal's attempts are refused without an audit row; a client clock ahead of the database by more
than the request's travel time is refused as not live; CreateSite re-reads the clock after the per-business lock, but ENTITY, TENANT
and authority currency inside one call are judged at the call's statement time, so a change committed while the call waits is seen by
the next call; a business-lock wait longer than the 5 second live window is refused as not live (23514) and must be retried with a
fresh effective time; a role other than the definer (or a superuser) writing BUSINESS scopes needs EXECUTE on
`org.lock_business_scopes`; if the granter holds several current GrantSupport grants, the most recent one is recorded; idempotency uses per-table keys rather than `ops.command_receipt`; nothing in the Worker
calls the new functions yet. Platform-owner branches (GrantSupport for the platform, SuspendTenant/ResumeTenant, SetResourceMode) and
profile composition/activation stay held on Platform root trust.

Evidence: `tests/b02-exit-postgres.mjs` (receipt gate `b02_exit_postgres`, exact values): all seven activation lanes (including
IMG_BRIDGE, PAID_INFRA, PROVIDER) refuse creation in every state; CreateSite/PauseSite/ResumeSite with authority, scope, cross-tenant,
closed-business, live-time, backdating, version, state-machine, actor-replay, time-zone and NFC replay, concurrent creation and
concurrent pause cases; definer scope writes limited to SITE; support grant negatives, uniform refusal, and the audited outcomes
ACTIVE_GRANT, TENANT_NOT_ACTIVE, OUT_OF_SCOPE, GRANTER_AUTHORITY_ENDED, SCOPE_NOT_CURRENT and EXPIRED; a new tenant inherits no scope,
authority, site, support access or row of a synthetic IMG tenant that has a site and a support grant; every write bound to a decision of
the same actor, action and tenant root; restricted dump/restore preserved (the restore census now also covers the `org` and `pro`
schemas). An independent security review of the first draft found two must-fix and eight should-fix defects; all are addressed above.
Release: `python3 deploy/supabase/render_increment.py 38 <out.sql>` onto the verified 001-037 ledger, rehearsed by
`deploy/release-check.py`; no Worker change is needed.

## 7. RevokeSupport, CloseSite and the support lifecycle mode (migration 042, CR-B02-LEAD-01-OWNER-APPROVAL-M042-M047-RECORD-01)

Local and synthetic only: 042 is not applied to Protected DEV and needs its own release approval.

* **RevokeSupport** (`api.revoke_support`, tenant administrator with RevokeSupport authority): explicit, immediate and final. A revocation
  takes the exclusive authority barrier, so a support access check in flight finishes first and later checks wait for the commit; nothing
  revives it on any resume; reason required; idempotent per actor and payload; history append-only; access then audits `REVOKED`.
* **CloseSite** (`api.close_site`): ACTIVE or PAUSED to CLOSED with reason, review, reconciliations and the expected version. The SITE
  scope ends and can never be re-extended or deleted; every open support grant on it is revoked (`SITE_CLOSED`); the BUSINESS scope can then
  be closed. No stock or finance effect; history is never deleted.
* **Paused sites**: support access to a PAUSED site is withheld (`SITE_PAUSED`) and no new grant is made on it (`support_site_not_active`).
* **D1 `SUPPORT_LIFECYCLE.suspension_mode`** (Owner-configurable, no default): REVERSIBLE (a pause withholds access; it returns on resume while
  the grant is valid) or TERMINAL (a pause revokes the grants on that site for good, cause `SITE_PAUSED`; new consent needed). Until a mode
  is configured GrantSupport is refused (`support_lifecycle_not_configured`). A change is a `ConfigureSupportLifecycle` request at the tenant
  root, approved by the independent reviewers the review route policy's quorum requires, then applied by the requester
  (`api.request_support_lifecycle`, `api.apply_support_lifecycle`, read `api.support_lifecycle`; HTTP ops `support-lifecycle`,
  `support-lifecycle-request`, `support-lifecycle-apply`, votes through `vote`; settings UI panel in BN, ENG_BNG and EN). Each grant binds the
  version in force when it is made; a later change never alters an open grant. Grants made before 042 follow REVERSIBLE (disclosed).
  Floors, not switches: consent evidence, the 72 hour expiry ceiling, granter authority, scope chain, CLOSE always revokes, revocation is final.
  An approved request must be applied before its review window closes (`support_lifecycle_review_window_closed`); the database guard binds
  every version row to its own approved request, an approval of that request, the requester's own ConfigureSupportLifecycle decision and the
  open window. A closed site can never get a new SITE scope.
  Deferred (cosmetic, D-M042-01): PauseSite/CloseSite, RevokeSupport and the D1 apply take the tenant's exclusive authority barrier before
  the authority check (the 036 publish pattern), so a caller with no authority there can hold it until its transaction ends.

Evidence: `tests/b02-support-site-close-postgres.mjs` (receipt gate `support_site_close_postgres`, exact values; one fixture per branch and
per switch), `tests/b02-exit-postgres.mjs` (each granting tenant configured REVERSIBLE through the reviewed pipeline; grant on a paused site
refused), the subject-binding census (41 subject functions, all five new ones refused at the verified-subject guard), and the route and UI
unit tests.

## 8. Pack catalog, profile activation and the platform commercial lifecycle (migrations 043 and 044, CR-B02-LEAD-01-OWNER-APPROVAL-M042-M047-RECORD-01)

Local and synthetic only: neither 043 nor 044 is applied to Protected DEV. Each needs its own release approval.

* **043** (ComposeProfile, PreviewActivation, ActivateProfile, RetirePack, TransitionCapabilityAssignment C-293)
  * Eligibility (B-16) counts a PLAN entitlement only while its term is ACTIVE, covers the instant and has a live-synthetic plan publication.
  * **D-06** (Owner-configurable per business, no default) decides ActivateProfile while a plan is already active:
    * unset: refused (`business_reactivation_not_configured`);
    * REFUSE: refused (`business_has_an_active_plan`);
    * SUPERSEDE: one reviewed withdrawal batch closes the old plan's assignments, locked in id order; the old plan becomes RETIRED.
  * The preview hash covers the setting.
  * RetirePack is audited.
  * Floors: B-2 capability CHECK(false); B-15 no PASS proof; B-3 the catalog is deployment-owned; D-09 CONDITIONAL methods HELD.
* **044** (platform plans, subscriptions, FREE documents, ZERO settlement, activation lanes, INDEPENDENT ProvisionTenant)
  * Platform authority: every platform writer and reviewer needs a grant classified under this database's live synthetic marker. Operational trust and a dead marker are refused (`platform_authority_not_current`).
  * Platform reviews: single use, bound to the exact digest, valid for at most 24 h, and re-checked when used. Lane reviews also bind the lane's current revision.
  * Cancel and suspend: SUSPEND/CANCEL void every renewal already made. RESUME_FREE restores the exact span.
  * Subscription state: a cancelled or suspended subscription keeps that state after its span ends. EXPIRED means only that an ACTIVE term ran out.
  * Terms: one live term per tenant (C-275).
  * Platform renewal (`api.renew_platform_subscription`) serves only a SUSPENDED tenant whose ACTIVE term lapsed; it leaves the tenant state unchanged. This removes the M045 resume deadlock.
  * **D-04** (per plan version, no default) chooses the FREE-plan document: unset is refused; NO_PAYABLE means none; ZERO_INFORMATIONAL is HELD for lack of an issuer binding (B-8).
  * Floors: B-8/B-9 paid, manual and provider settlement refused; B-14 renewal onto another plan HELD; owned tenants never subscribe.
* Residual (disclosed):
  * PROPOSED paid rows are not voided by a cancel, and they never grant access.
  * The RetirePack multi-assignment lock is not demonstrated by a test.
* Deferred:
  * D-M044-01 (cosmetic): a lane reviewer can approve the next revision's step in advance. It is a deliberate approval of that exact step, not a replay.
  * D-M044-02 (future): a platform-imposed subscription sanction, if one is ever added, must also gate a tenant ACTIVATE_FREE.

Evidence:
* `tests/b02-profile-activation-postgres.mjs` (gate `profile_activation_postgres`) and `tests/b02-commercial-lifecycle-postgres.mjs` (gate `commercial_lifecycle_postgres`): exact values, one fixture per branch and per switch.
* Subject-binding census: 57 subject functions, 54 refused at the guard, 3 refused on input first.

## 9. Tenant suspension: SuspendTenant and ResumeTenant (migration 045, CR-B02-LEAD-01-OWNER-APPROVAL-M042-M047-RECORD-01)

Local and synthetic only: 045 is not applied to Protected DEV or any hosted database and needs its own release approval. Database only: no
HTTP route, runtime adapter or UI is added.

* **History, not a flag**: `sas.tenant_lifecycle` is append-only (SUSPEND / RESUME, contiguous, never backdated). `sas.tenant.state` stays
  the single read surface but becomes a projection: entering or leaving SUSPENDED is refused for every writer, the database owner and the
  definer included, unless the tenant's LATEST lifecycle event is of the matching kind at exactly the next tenant version
  (`tenant_suspension_changes_only_through_its_lifecycle`); every version change of `sas.tenant` is exactly +1
  (`tenant_version_must_advance_by_one`), so an old event cannot be matched again by rewinding the version, also on a restored copy; no
  tenant row is created SUSPENDED. RESERVED to ACTIVE provisioning, OFFBOARD_PENDING and CLOSED are unchanged (B09).
* **SuspendTenant, tenant administrator** (`api.suspend_tenant`): the verified subject's tenant-root SuspendTenant grant, reason, a
  tenant-root policy version in force, live effective time; expected version optional (Lead decision, as PauseSite). A class-unresolved
  tenant is refused 55000 HELD (it could never be resumed); a tenant-administrator decision backs one lifecycle event (unique).
* **SuspendTenant, platform owner** (`api.platform_suspend_tenant`): COMMERCIAL suspension of a tenant whose current class is INDEPENDENT,
  authorised by 044's `api._platform_actor` (a PLATFORM-scoped grant classified under this database's live synthetic marker). OWNED and
  class-unresolved tenants are refused 55000 HELD.
* **ResumeTenant** (`api.resume_tenant`): an explicit TENANT-scoped platform grant for exactly this tenant (same live synthetic proof,
  `api._platform_tenant_actor`), a review artifact and 1-1000 reconciliation artifacts of the tenant, the expected version (mandatory), and a
  re-check of the current class. The review is registered after the suspension it lifts was observed (artifact and provenance times:
  `tenant_resume_review_not_fresh`), used by one resume only (`tenant_resume_review_already_used`), and is not one of the reconciliations;
  the reconciliation set is order-independent (sorted before the payload hash). The resume takes 044's `sas.platform_subscription:<tenant>`
  lock before it reads the tenant (order: authority barrier, tenant lifecycle lock, subscription lock, tenant row), so a platform renewal racing
  a resume either completes first (the resume re-checks the renewed state) or waits and finds the tenant ACTIVE (55000 HELD). Class re-check: INDEPENDENT needs a current ACTIVE term with a current PLAN entitlement, OWNED needs its current CERTIFIED
  portfolio membership. Nothing is revived (revoked support grants, authority grants and ended memberships stay so).
* **Support access**: D1 `SUPPORT_LIFECYCLE` is reused (no new switch). A suspension revokes every open TERMINAL-bound support grant of the
  tenant (cause `TENANT_SUSPENDED`); REVERSIBLE and pre-042 grants are withheld (`TENANT_NOT_ACTIVE`) and answer again after the resume while
  still valid. 042's revocation CHECKs and `sas.support_revocation_in_order()` are amended; the pinned 042 CHECK definitions are asserted first.
* House style: verified subject first, READ COMMITTED, exclusive authority barrier before any shared reader, per-actor idempotency key plus
  payload hash, forced RLS, SECURITY DEFINER only in `api`, app EXECUTE only on the three public writers.

Open Owner questions: **Q-1** whether the tenant-administrator SuspendTenant branch ships before any hosted apply (a self-suspension locks
the tenant until a platform ResumeTenant, which only a live synthetic marker admits today). **Q-2** resume reviewer independence beyond the
recorded registrant of the review artifact (`ops.artifact_provenance.origin_actor_id` must be neither the resuming actor nor the suspending
actor: 42501 `tenant_resume_review_not_independent`); a signed reviewer identity does not exist and is not invented. Likewise the review's
freshness rests on the recorded artifact and provenance times, which the registering writer supplies; no signed registration time exists.

HELD (fail closed, disclosed): H-45-2 no tenant-lifecycle policy family (the policy version is recorded, not interpreted); H-45-3 no
security/operational hold of an OWNED tenant; H-45-4 no future-dated suspension (live 5 s window); H-45-5 the platform branch outside a live
synthetic marker (Protected DEV, operational root or grant, restored copy) is refused with 044's uniform 42501 `platform_authority_not_current`;
H-45-6 offboarding, closure and legal holds from SUSPENDED (B09), and any suspension without an admitted basis, including a tenant already
SUSPENDED before 045 (no history), have no resolution path (55000 HELD).

Depends on the final 044 (cd6ac99): `sas.current_tenant_class`, `sas.subscription_state_at`, term history and PLAN entitlements,
OWNED class/membership rows, `api._platform_actor` / `sas.grant_is_live_synthetic`, and `api.renew_platform_subscription` (a suspended
INDEPENDENT tenant whose term lapsed, i.e. EXPIRED, is renewed by the platform branch, then resumed; its own administrators cannot act while
SUSPENDED). Residual: 044 refuses to renew a CANCELLED or SUSPENDED subscription, so a suspended INDEPENDENT tenant whose subscription is
CANCELLED or SUSPENDED cannot be resumed today (23514 `tenant_entitlement_not_current`).

Test fixtures: `tests/b02-exit-postgres.mjs`, and (patch outside the allow-list, not applied) the legacy membership / legal_entity /
owned-portfolio reads, use OFFBOARD_PENDING where they only need a tenant that is not ACTIVE; suspension itself is exercised through the
real writers.

Evidence: `tests/b02-tenant-suspension-postgres.mjs` (receipt gate `tenant_suspension_postgres`, exact values; one fixture per branch and
switch, concurrency both orders, dead marker, operational root, restore with owners incl. a version rewind refused; `review_fixes` pins each
item of the independent review of 99b44e3 (M1, S1-S3, C1-C3), including the resume / platform-renewal race in two sessions, both orders), `tests/b02-commercial-lifecycle-postgres.mjs` (its
suspended-tenant renewal fixture now suspends through `api.platform_suspend_tenant` and resumes on a review registered after the suspension), and the subject-binding census (+4 subject functions,
all refused at the verified-subject guard).

Deferred (cosmetic, from the independent re-verification of d0872c7, which found no new must-fix or should-fix items):
- **D-M045-01:** code running as `c10_definer` can still raise an ACTIVE tenant's version by exactly +1 with no lifecycle event, and can set `updated_at` freely. Neither moves a tenant into or out of SUSPENDED, and no definer function does either. Hardening: bind every definer version change to the latest event, and allow `updated_at` only to move forward.
- **D-M045-02:** resume-review freshness relies on the `created_at` and provenance `recorded_at` values recorded by the evidence writer (owner-only). Hardening: also require that the artifact's `created_at` is no later than the resume time. This is disclosed with Owner question Q-2.
- **D-M045-03:** `_tenant_transition` takes `FOR UPDATE` on the tenant row. Now that the advisory lock orders the resume/renewal race, `FOR NO KEY UPDATE` would be enough, and concurrent inserts into tables with a foreign key to the tenant would no longer wait.

## 10. Resource budget and mode, and the platform-owner support branch (migrations 046 and 047, CR-B02-LEAD-01-OWNER-APPROVAL-M042-M047-RECORD-01)

Local and synthetic only: 046 and 047 are not applied to Protected DEV or any hosted database and each needs its own release approval.
Database only: no HTTP route, runtime adapter or UI is added.

**046 resource budget and mode** (EvaluateResourceBudget /115, SetResourceMode /116; `sas.resource_budget`, `sas.resource_mode_history`):
* Platform-owner / resource-steward branch only. Every writer resolves the verified subject's synthetic platform authority
  (`api._synthetic_platform_actor`, shared with 047): an ACTIVE, finite PLATFORM grant for the exact capability under the current head root
  ceremony, classified under this database's live M039 marker. Without a live marker every writer refuses uniformly (42501 authority held).
  A tenant root grant with the same capability name confers nothing (the budget is infrastructure-wide; no tenant_id is invented).
* Provider measurement is HELD (B11): measurement evidence exists only as owner-written synthetic fixtures bound to one project.
* Mandatory floors (not switches): unknown or stale measurements are never zero (UNAVAILABLE); a receipt with no MEASURED metric, or usage
  at or above quota, recommends UNAVAILABLE; a mode is set only on the project's newest receipt and never below its recommendation;
  newer evidence takes effect at once; export is never throttled; no purchase, provider or payment effect; append-only history.
* Effect table (`sas.resource_mode_effect`, read through `sas.resource_admission`; no existing writer calls it yet, disclosed):

  | level | OPTIONAL | MANDATORY | EXPORT |
  |---|---|---|---|
  | NORMAL | ADMIT | ADMIT | ADMIT |
  | WARN | WARN | ADMIT | ADMIT |
  | RESTRICTED | HELD | ADMIT | ADMIT |
  | CRITICAL | HELD | WARN | ADMIT |
  | UNAVAILABLE | HELD | HELD | ADMIT |

**Per-decision artifact R1 RESOURCE_DEGRADATION policy (CR-OWNER-CONFIGURABLE-END-TO-END-20261206-01): per platform, versioned, no default**
* Options: `warn_at_pct < restrict_at_pct < critical_at_pct` (1..99, of the actual measured quota), `max_measurement_age_minutes`
  (1..10080) and `required_reviewer_count` (1..20). The 60/80/90 figures of the source are a proposal, not a default.
* Unset: EvaluateResourceBudget refuses (23514 `resource_policy_not_configured`), so no receipt and no mode exist and optional work is HELD.
* Change path: ConfigureResourcePolicy request (review window at most 30 days) -> independent platform review (never the requester, root or
  witness) by at least GREATEST(proposed, in-force) approvals and no rejection -> apply by the requester before the window closes
  (`resource_policy_review_window_closed`) while the prior version it names is still the newest.
* Effect on existing data: every receipt binds the policy version in force at evaluation and is never re-derived; a switch applies to later
  evaluations only. Side effects: none. No effect on tenants, entitlements, plans or history.
* Fixtures: `resource_mode_postgres` (every branch and switch, the evaluate/switch race in two sessions, the window end, the dead marker).

**047 platform-owner support branch** (GrantSupport /101 and RevokeSupport, platform branch):
* `api.platform_grant_support` / `api.platform_revoke_support` need a TENANT-scoped synthetic platform grant for exactly that tenant
  (a PLATFORM-wide grant is not enough), under the live marker; any failure is the same 42501 'authority held', judged before the tenant is
  read. A non-ACTIVE tenant is refused by name after authority (23514 `tenant_not_active`).
* Tenant consent: `api.consent_platform_support` (a tenant-root GrantSupport holder; ceiling at most 72 h; the tenant's own evidence
  artifact; records the issuer's exact authority grant) and `api.withdraw_platform_support_consent` for an unused consent. The platform
  grant cites the consent, matches its principal and scope, expires within its ceiling and consumes it once. A grant stops answering
  (CONSENT_AUTHORITY_ENDED) once the consent issuer's authority ends, and is not revived by a re-grant.
* Floors kept from the tenant branch: D1 must be configured (no default) and is bound at grant time; 72 h maximum; no self-grant; ACTIVE
  principal, scope and site; per-tenant idempotency; every access audited; revocation explicit, immediate and final (cause
  `PLATFORM_REVOKED`); site close/pause and a 045 TERMINAL suspension revoke it (TENANT_SUSPENDED); REVERSIBLE grants are withheld while
  the tenant is suspended.
* One record per GrantSupport decision: a tenant-branch grant, a platform consent and a consent withdrawal each claim their decision in
  `sas.grant_support_decision_use` (PK tenant_id, decision_id); a second claim waits and is refused by name once the first commits
  (`support_grant_decision_already_used`, `platform_support_consent_decision_already_used`, `consent_withdrawal_decision_already_used`).
  Existing grants are backfilled; rows written with triggers bypassed are outside the guarantee (disclosed).
* The 042/045 revocation CHECKs are asserted to be their pinned definitions before they are replaced. No new configurable switch is added.

Open Owner question: whether SetResourceMode needs an independent review (046 records a mode change on the SetResourceMode authority
alone, as the source contract states it).

Evidence: `tests/b02-resource-mode-postgres.mjs` (receipt gate `resource_mode_postgres`) and the platform mode of
`tests/b02-support-site-close-postgres.mjs` (receipt gate `support_platform_branch_postgres`), both exact; the subject-binding census
(+13 subject functions, all refused at the verified-subject guard).

Deferred (cosmetic):
- **D-M047-02:** `sas.grant_support_decision_use.record_id`/`used_by` are not checked against an existing record, so code running as
  `c10_definer` could pre-claim a decision (denial of service only; a decision is never used twice). Hardening: a deferred constraint
  trigger that checks the named record exists.
- **E-M047-01 (closed by a test only):** the support suite's platform mode now covers a 045 resume of tenant C. Tenant C holds an ACTIVE FREE term from the native 044 writers. It is resumed with a tenant-specific ResumeTenant grant, a review registered after the suspension by neither actor, and one reconciliation. After the resume, the REVERSIBLE platform-branch grant answers ACTIVE_GRANT again without being re-issued and has no revocation row. The TERMINAL one stays REVOKED and keeps its single revocation row. No product code changed. The strict gate `support_platform_branch_postgres` is re-pinned.

## 11. Staff authority core: owner bootstrap, AddMember, GrantAuthority, RevokeAuthority (migration 048, slice A, Owner decision C10-DEC-0013)

Local and synthetic only: 048 is not applied to Protected DEV or any hosted database and needs its own release approval.
Database only: no HTTP route, runtime adapter or UI is added. MC04 rulings 2026-12-07 09:17 (R-02, R-03, R-04, R-05) are applied.

* **H1 (slice A part):** every slice-A writer and the bootstrap leg refuse the compatibility stage (no provider key pinned) with
  `55000 HELD: provider-signed subject binding is not configured`; once a key is pinned the 040 per-transaction binding is required.
* **Owner bootstrap inside ProvisionTenant (FG-01, R-05, R-01 = গ):** the first owner's membership at the tenant root, its delegable root
  ALLOW grants and one GRANT revision per grant commit in the same transaction as the INDEPENDENT provisioning record, or nothing commits.
  The default set is the fixed B02 administrative set (`iam.grantable_action.first_owner_default`: GrantAuthority, RevokeAuthority,
  AddMember, approval_settings.read/propose/withdraw). খ stays a setting: the tenant's bootstrap principal may record its own list before
  provisioning (`api.choose_first_owner_actions`; monetary actions refused). An inactive principal is refused (`first_owner_ineligible`).
* **AddMember (R-05):** a typed membership writer; a membership is never an action authorization.
* **GrantAuthority (FG-03, R-02 reduced slice):** effect ALLOW/DENY, verified subject and current member grantee, exact registered action,
  tenant-root scope, live interval, cap with typed currency (only on monetary actions), delegable, parent lineage, authority revision,
  immutable receipt. No self-grant. Unsupported narrowing (record selector, field lists, competency, context rule, scope below the tenant
  root) is HELD with the complete request preserved in a versioned change scope (`CR-B02-048/authority/v1`); a selector reference that
  does not belong to its selector kind is invalid, never dropped. A delegation must come from the
  parent's holder, stay within the parent's action, scope, interval, currency and cap, and is always ALLOW; DENY is never delegable.
* **RevokeAuthority (FG-04):** reason required; the whole unrevoked subtree is revoked at one instant with one REVOKE revision per grant.
* **Native revision epoch producer (FG-02):** the 014 insert hold is lifted only for `c10_definer`, only for the next gap-free epoch of the
  (tenant, scope). Every other writer still gets 55000.
* **R-03 interim registry:** `iam.grantable_action` (typed kind + exact allowlisted handler, written only by the migration owner). Unknown,
  HELD (SuspendTenant tenant-administrator branch, Q-1 = ক), handler-missing and drifted actions are refused by name.
* **R-04 graph lock:** every writer takes the tenant authority barrier (exclusive) before it reads any grant, ancestor, scope, membership
  or revision; involved grants are row-locked in id order; live checks hold the shared side. 009's SERIALIZABLE requirement is kept
  unchanged for every writer except the restricted definer, which runs the same cycle and bound checks under the lock in READ COMMITTED.
  The suite proves revoke-vs-delegation, reader-vs-revoke, two concurrent delegations and retry on another connection.

Disclosed, not hidden:
- **D-1:** delegated grants are stored and bounded but still answer UNRESOLVED_DELEGATION until the scoped resolver (slice C); capped grants
  answer UNRESOLVED_CURRENCY until the native amount proof (H3, slices E/H).
- **D-2:** grants are written at the TENANT root scope only; lower scopes are HELD until slice C (R-08).
- **D-3:** a tenant that already has a membership when it is provisioned gets no bootstrap leg; the absence of `iam.owner_bootstrap` records it.
- **D-4:** the initial entitlement is unchanged (044 subscription transition).
- **D-5:** the allowlist covers tenant-side handlers in 034–048; TransitionCapabilityAssignment stays MONETARY until slice E; platform
  capabilities are never tenant-grantable.
- **D-6:** GrantAuthority is an administrative capability (R-01 = গ): its holder may grant any SUPPORTED action without holding it, never
  to itself. Two GrantAuthority holders can grant each other any SUPPORTED action; the independent-review control (R-10 = খ, slices D/E)
  is the mitigation. Every grant has an immutable receipt and revision.
- **D-7:** no owner lock-out: nobody may DENY the bootstrap owner (`owner_protected`); the owner's bootstrap grants cannot be revoked in
  slice A, not even by the owner (`owner_bootstrap_grant_protected`); a member holding a current or scheduled root grant for an action
  cannot receive a delegation of it (`grantee_holds_root_grant`), and a member holding a current or scheduled delegation cannot receive a
  root ALLOW for it (`grantee_holds_delegation`), because 009 answers UNRESOLVED_DELEGATION for a member holding a delegation.
  A DENY is never lifted by the member it denies (`self_deny_revocation_forbidden`); a delegator with a current DENY for the action
  cannot delegate it (`delegator_denied`). A tenant provisioned without a bootstrap leg (D-3) has no protected owner.
- **D-8:** a transaction that runs a live check and then a slice-A writer can deadlock against a twin (PostgreSQL reports 40P01); runtime
  adapters call writers in their own transaction. A HELD request skips the parent checks (nothing is granted); a re-entry re-validates.
- **D-9:** a capped root ALLOW on a monetary action makes that member's 009 fact UNRESOLVED_CURRENCY until H3 (slices E/H), so a
  GrantAuthority holder can withhold the action from another member as surely as with a DENY. The owner's bootstrap grants are never
  MONETARY (the `first_owner_default` CHECK and `first_owner_choice_monetary_unsupported`), so no capped grant can shadow them. D-7
  protects only the bootstrap grants and the owner against a DENY: a monetary action granted to the owner later can be withheld this way
  like any member's: the same outcome a RevokeAuthority holder can already cause, here reachable with GrantAuthority alone (see D-6); the
  owner, if it holds RevokeAuthority, can undo it by revoking the capped grant. The withheld action fails closed (no escalation).

Evidence: `tests/b02-staff-authority-postgres.mjs` (receipt gate `staff_authority_postgres`, exact); the subject-binding census
(+5 subject functions, all refused at the verified-subject guard); the 045 restore FK census is re-pinned to 0/402 (+14 FKs at 048).

## 12. Evidence, independent verification and the audit chain (migration 049, slice D, Owner decision C10-DEC-0013)

Local and synthetic only: 049 is not applied to Protected DEV or any hosted database and needs its own release approval.
Database only: no HTTP route, runtime adapter or UI is added. Drafted as 051 and renumbered 049 at merge order (D before B and C);
B is now 050 and C 051. MC04 ruling R-10 = খ is applied.

* **F1/NE-21 RecordEvidence:** `aud.evidence_subject_kind` is the typed subject registry (the 11 design kinds plus
  `aud.release_identity`, each ADMITTED or HELD). `aud.release_identity` (repository artifact hash, commit, build manifest hash,
  environment) is deployment-owned and immutable. `aud.evidence_receipt` is extended in place, so every 011/043 reader keeps working;
  `api.record_evidence` writes the occurrence, the command receipt and the evidence receipt with the actor's own RecordEvidence decision.
  PASS/FAIL is admitted only for a registered release, only in that release's own environment; other admitted kinds record OPEN/NOT_RUN;
  HELD kinds and any other verdict are refused with 55000. The 011 documentary path is unchanged.
* **F2 AssignIndependentCheck and ResolveDiscrepancy:** a verification case is created ASSIGNED. A discrepancy resolves only through
  owning-domain receipts (one use each, never an audit or evidence action, never older than the discrepancy) and at least one native
  PASS recorded after it by someone other than the resolver when the work kind requires it. Nothing is overwritten.
* **R-10 (খ) verification independence:** append-only per-tenant, per-work-kind settings; with no setting the mode is ANOTHER_PERSON.
  A deployment-owned mandatory floor can only be raised, never lowered by a setting, a direct insert or the owner.
* **F3/X7 audit chain:** each successful native writer appends exactly one hash-chained `aud.audit_record` (a replay appends none);
  the hash text is canonical, versioned and TimeZone-independent and a CHECK enforces it; contiguous sequence, self-FK on the previous
  hash, UNIQUE (tenant, seq) and (tenant, previous_hash), a per-tenant advisory lock, and no UPDATE/DELETE/TRUNCATE.
  `aud.verify_audit_chain(tenant)` re-walks the chain.
* **H2 (slice D part):** every new tenant table is FORCE RLS for `c10_definer`, scoped by `aud.rls_tenant()`; the writers set that
  context only after the actor is proved, and every public writer resets it on entry and exit. The context only narrows; authorization
  is never a session variable.
* **B-15 exact release (Owner 2026-12-07; MC04 R-11 FND-14):** ActivateProfile opens only when every activation proof and every
  included pack's proof is a native PASS, carrying an authority decision, of the activation release: the tenant's newest registered
  `aud.release_identity` (two registered at the same instant stay HELD). A PASS of another release of the same tenant never opens it
  (`55000 HELD: activation proof is not a PASS of the activation release` / `... pack proof ...`). The plan records that release in
  `pro.activation_plan.release_identity_id`, frozen with the activation. The failing-first test (`activate_other_release_pass`,
  `activate_mixed_release_pass`, `pack_proof_other_release`) answered ALLOWED on the 049 draft before the fix.

HELD: release identity, subject-kind and work-kind writers (deployment-owned); which work kinds are legally mandatory; the discrepancy
producer and every verification-case state after ASSIGNED; subject kinds without a table; an external anchor for the chain head.

Disclosed, not hidden:
- **R1:** the newest registered release stands for the deployed one; a registration that is not the deployed build, or a rollback to
  an older build, is a deployment matter (an older build needs a new registration). ComposeProfile and PreviewActivation keep the 043
  any-PASS pack check; they have no effect, and the exact release is enforced where activation opens.
- **R2:** the chain is tamper-evident against every role and tamper-proof against the application roles and the definer; a superuser
  rewrite of the head is detectable only against an external copy of the head hash (HELD).
- **R3:** the 011 evidence table keeps its definer SELECT USING(true) policy; the new definer INSERT policy is tenant-scoped.
- **R4/R10:** the RLS context is a custom GUC that only definer code sets; a session that can become the definer could already do more.
- **R5:** "owning domain" is checked negatively (no registry maps an observed kind to its owning actions).
- **R6:** a floor raised during one AssignIndependentCheck applies from the next call.
- **R8:** the database owner can insert a resolution row it never projects; the discrepancy then stays OPEN.
- **R9:** RecordEvidence idempotency shares the 011 receipt key space.

Evidence: `tests/b02-evidence-verification-postgres.mjs` (receipt gate `evidence_verification_postgres`, exact) and
`tests/b02-profile-activation-postgres.mjs` (receipt gate `profile_activation_postgres`, re-pinned for the 049 hold text and B-15).

## 13. Release record: Protected DEV 039-057 and Worker 3a9e34b6 (2026-12-09/10)

Authority: the Owner approved the release on 2026-12-09 at 19:45 and approved the plan at 22:08 (Asia/Dhaka). The plan: two atomic batches, 039-048 and then 049-057, with a read-back after each; the deploy right after; a smoke test; a Worker rollback on failure. Limits: DEMO data only, no new users, no change to Owner permissions, no production, money, extra credentials, schedules, real root or held branches. Standing Decision C10-OWNER-STANDING-2026-12-08-70361b8e188f. Executed by the sole writer, CLAUDE-B02-LEAD-01. MC04 ruled release closure VERIFIED on 2026-12-10, after two earlier readbacks (see Verification below). Times below with a Z are UTC.

Targets: Supabase `oveezwznpqmdehufupbf`; Worker `core10-erp-dev-owner-preview`. Canonical commit `429974c113bc53d12cad74470d4d34135426f141` (merge of PR #42); exact-head CI run 48417919688, success.

**Database** (`protected-dev-db-apply.yml`)
- Before: ledger 38/38 equal to the repo, DEMO data only, `auth.users` 8.
- Four failed attempts, each stopped before any SQL was sent; the ledger read 38/38 after each:
  - runs 48421150460, 48425416026 and 48428505774: the pooler refused the password;
  - run 48429498307: the secret was empty.
  The Owner then re-entered the GitHub secret (the Owner did not say whether the password was also reset). No password was shared in chat.
  The logs show the refusal (or the empty secret) and no SQL; the ledger 38/38 after each was the Lead's read-only check.
- Disclosed (header of `protected-dev-db-apply.yml`): the batches used TLS with SCRAM, but the pooler's certificate is not verified against the Supabase CA. This differs from the runtime role's `verify-full` in section 3.
- Batch 039-048: run 48430053637, success. Rendered sha256 `19b9b894…2246220` (561989 bytes, equals the pin). The log shows one transaction, "BATCH COMMITTED", and ledger 48.
- Batch 049-057: run 48430281683, success. Rendered sha256 `dcaa3427…89387c3` (700840 bytes, equals the pin). The log shows "BATCH COMMITTED" and ledger 57.
- Read-back after each batch, run read-only by the Lead and recorded in the release checkpoint (not in the Actions logs):
  - the ledger listing sha256 equals `migrations/` at 429974c;
  - no unsafe c10 role attributes, and the temporary definer grant was revoked;
  - `auth.users` is still 8;
  - forced RLS is on every table.
  The catalog fingerprint (`deploy/supabase/fingerprint.sql`, 11 parts) equals the local rehearsal at 057.

**Worker** (`protected-dev-worker-deploy.yml`, action `deploy`)
- Run 48430514278, success. Bundle sha256 `03e03d1f…6b5c`; the dry-run and uploaded bundles are byte-identical (`cmp` in the log).
- Rollback point printed before the deploy: deployment `419b17d3`, version `d8028161-236b-46c0-b76f-0abf5e8caee6`.
- New version `3a9e34b6-84ad-44ca-ae29-0d601f5ec556`. Run 48456130270 later read it as the active deployment `37fa28bf-9732-4c27-aff5-3194d8c2ad8b`, at 100%.

**Version previews** (MC04 verification 2026-12-10 §5, fixed by PR #45)
- Finding: the Worker's subdomain setting had `previews_enabled=true`, although `wrangler.jsonc` sets `preview_urls:false`. An anonymous request to the 3a9e34b6 version preview host reached the app; it returned 200 for `/` and an unauthenticated session JSON. The main host stayed behind Access.
- Cause: not established. The deploy path requested `false`; the value changed outside a deploy, or the request was not honoured. Run 48456130270 also reads `has_preview: true` in the active version's metadata.
- Fix, settings only, with no new version and no rollback: the `preview-off` action of the same workflow. Run 48456130270 (job 148844553802) showed:
  - `{"enabled":true,"previews_enabled":true}` before;
  - `{"enabled":true,"previews_enabled":false}` read back after;
  - active deployment 37fa28bf / version 3a9e34b6 at 100%, unchanged.
- The same guard now runs at the end of every `deploy` (PR #45, merge `db982330`; CI 48453906896 on the reviewed head 05c712e, the same tree). No `deploy` run has executed it yet; `preview-off` has. It sets previews off, reads the setting back, and fails unless the preview host answers 404 and `/`, `/api/approval-settings` and `/assets/` on the main host answer 302 to the Access login.
- Anonymous checks with no credentials:
  - the GitHub runner (run 48456130270);
  - the Lead's container at 02:24Z and again at 02:35:40-43Z: preview hosts `3a9e34b6-` and `d8028161-` returned 404; the three main-host paths returned 302 to Access.
- Residual risk: a dashboard change between deploys is not guarded; the next deploy or `preview-off` resets it.

**Smoke and language modes**
- Access: without a session, `/`, `/api/approval-settings` and `/assets/` all answer 302 to the Access login.
- The Owner checked on a phone, through Access. Two DEMO workspaces showed, with their Approval Settings and held states. No write was attempted on the hosted database.
- Language modes, all checked by the Owner live on a phone (separate from the CI language-profile tests):

  | Mode | Result | When |
  |---|---|---|
  | Eng-Bng | OK | after the deploy |
  | বাংলা | OK | 2026-12-10 |
  | English | OK | 2026-12-10 |

- Observation, not a failure: by the Lead's read-only count of `iam.scope_decision`, one viewing session made about 100 `approval_settings.read` scope decisions, more than the 23 seen on 2026-12-09.

**Verification**
- MC04, 2026-12-10, https://drive.google.com/file/d/1-u9oJyMr0HszYkinmUOweBhrA_zH8jUxho_swwsfW-s/view:
  - database release 001-057: VERIFIED;
  - Worker deploy: VERIFIED;
  - overall: NOT_VERIFIED, because of version previews.
- MC04 readback, 2026-12-10: preview configuration VERIFIED (fixed); runner anonymous evidence VERIFIED; B03 admission VERIFIED. The MC04 retest from its own environment could not resolve DNS. The runner run 48456130270 and the Lead's own retest were offered instead.
- MC04 release closure, 2026-12-10, https://docs.google.com/document/d/1QuD3reZB4nXKKObbREIyYI4G9ia4KLKDtK4WCcGg3yA/edit: **VERIFIED**. MC04's own GET-only Cloudflare readback showed `previews_enabled=false`, deployment 37fa28bf and version 3a9e34b6 at 100%, unchanged. MC04 accepted the runner evidence, the Lead's retest (performed by the author, not a third-party probe) and the Owner's language results as Owner smoke evidence. The unknown cause remains a documented nonblocking carry. B03 slice 058 may start in the admitted isolated synthetic scope. C020 is CLOSED; C012 remains DEFERRED_WITH_REASON.

**Not changed:** users, Owner permissions, Cloudflare Access, Hyperdrive, Worker secrets, production, money, schedules, real root/keys/witness, IMG and held branches. The Lead rotated no credential.

**Records:**
- release checkpoint https://docs.google.com/document/d/1VHd3AYGPsE65KUH1Apu2mi-URa73MeE74RBrIqy7Gdg/edit
- preview fix https://docs.google.com/document/d/1_2r4ezDCnd7JaAnG2PbmT6iNfbUlu6mGhKaSd23_K64/edit
- closure evidence https://docs.google.com/document/d/1caZo9-t6UPLnmoNm20tOOCcyBTDvPeQXsvP95Tux80w/edit
- language result https://docs.google.com/document/d/1a-hZFrc09ntmmj6p7XQha_JICAAvOojIjQxSYz-_rO0/edit
- MC04 release closure https://docs.google.com/document/d/1QuD3reZB4nXKKObbREIyYI4G9ia4KLKDtK4WCcGg3yA/edit

## 14. Release path for 058-078 and verified TLS on the batch path (Q03, CORE10_LEAD_INTEGRATION_PLAN)

This section changes the release tooling only. Nothing was applied or deployed when it was written. The release itself is Phase 2 milestone M1, done under the Owner's standing preview approval with its own checkpoint.

**Batch 058-078.**
- `protected-dev-db-apply.yml` offers a third batch, `058-078`, pinned by sha256 `18a88361254d6b0fb58bdfa8b3c1e9a14231837a8533b4f19b6675ff686e4523` and size 420039 bytes, rendered from canonical `68f739b`.
- The unit refuses to apply unless the ledger is exactly 001-057 with matching checksums.
- `deploy/release-check.py` rehearses it through `apply-simple.mjs`, as for the first two batches:
  - refused on the 048 ledger, with the ledger unchanged;
  - applied onto 057;
  - refused when applied again on 078, with the ledger unchanged;
  - equal to the one-migration path in catalog fingerprint, ledger rows and per-table row counts.
- Later milestone batches (079-083 and 084-101) are not on canonical yet. Each one gets its own pin and rehearsal in its own PR. (As written for Q03; superseded: 079-083 shipped in Q04b, and the B04 batch is 084-102, section 15.)

**Verified TLS.**
- `apply-simple.mjs --remote` verifies the server certificate against one pinned authority: the Supabase Root 2021 CA, `deploy/supabase/supabase-root-2021-ca.crt`.
  - File sha256: `700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7`.
  - Certificate fingerprint: `80:70:25:AD:…:E6:CA:FA`.
  - This is the same CA that section 3's Hyperdrive origin already verifies this project's session pooler against with `verify-full`.
  - The file was taken from the first-party `supabase/cli` source and checked against that fingerprint.
- The host name is checked. There is no require-only mode, no disabled certificate check and no plaintext retry.
- PGSSLMODE, PGSSLROOTCERT, NODE_TLS_REJECT_UNAUTHORIZED and NODE_EXTRA_CA_CERTS do not change it.
- The remote path is `deploy/supabase/remote-apply.mjs` (`applyRemote`). The command line gives it the pinned authority and no other, and has no main-module guard that could skip the work.
- Before the batch, the session reads the ledger. If the session or that read fails (TLS, authentication, network, or a refused read), the outcome is `NOT CONNECTED`: the batch was not sent.
- Once the batch has been sent, a failure is never reported as `NOT CONNECTED`; it is OUTCOME UNKNOWN unless the server confirms or refuses it.
- The other outcomes are unchanged: committed, not committed (server ERROR) and outcome unknown.
- This replaces the disclosure in section 13 ("the pooler's certificate is not verified"). That disclosure stays true for the 039-048 and 049-057 runs, which happened before this change.

**Evidence that the verification works:**
- `deploy/supabase/remote-tls-test.mjs` (11 cases, run by `deploy/release_tooling_test.py` with the TAP reporter named, so Node 22 and the CI's Node 24 read the same summary) uses throwaway authorities and a local protocol endpoint. It shows:
  - the right authority and host name complete the handshake;
  - another authority, the pinned Supabase authority against a server it did not issue, a wrong host name, a server without TLS, and an environment that asks for no verification (PGSSLMODE=disable, NODE_TLS_REJECT_UNAUTHORIZED=0, PGCHANNELBINDING=disable; with both the standard and the direct TLS negotiation) are all refused before any startup message. PGSSLROOTCERT is set to the real issuer too, but postgres.js 4.2.0 reads it only from a connection URL, which the batch path never uses; the command-line case also sets NODE_EXTRA_CA_CERTS to the real issuer, and it is refused;
  - an address instead of a host name is refused before connecting.
- `deploy/release-check.py` runs the same `applyRemote` on a disposable PostgreSQL that accepts only TLS with SCRAM, under a throwaway authority:
  - the command line with the pinned authority reports NOT CONNECTED with a certificate-verification error (checked once TLS is confirmed on), and the ledger is unchanged;
  - the throwaway authority commits 058-078 (ledger before 57, after 78), equal to the batch path;
  - applying it again is NOT COMMITTED;
  - a plaintext connection is refused by the pg_hba rule ("no encryption").

**Residual (disclosed):**
- Whether the live pooler's chain is still issued by the 2021 root is shown by Hyperdrive's verify-full at the time of section 3, not re-checked from here: this container cannot open a TCP connection to the pooler.
- If Supabase moves the pooler to another root, such as its 2025 CA, the batch fails closed as NOT CONNECTED and applies nothing. Adding a second authority would be its own reviewed change.

**Worker equivalence (PDP-2).**
- `deploy/worker/local-acceptance.py` adds the workspace screens to the Node-vs-Worker matrix:
  - `/workspace.js` and `/workspace-locales.json`;
  - the console route `/api/v1/workspace/<op>`: unauthenticated, the catalog, a database read, a command refused by the DEMO environment gate (this database has no synthetic marker, so the writer is not reached), a wrong method, a held op and an unknown op.

## 15. Release path for 084-102, the B04 batch (M3, MC06 PLAN_C_RULINGS)

This section changes the release tooling only. Nothing was applied or deployed when it was written.

**Batch 084-102.**
- MC06 (CRITICAL DEPENDENCY CLOSURE) orders Q07, then Q08, then one contiguous M3 batch after Q06-Q08. G-FIN-02 takes the next number outside 084-102 (103) and ships in its own forward batch, so this batch stays bounded.
- Contents:
  - Q06: 084-087;
  - Q07: 088-100;
  - Q08: 101-102 (the UI-07 and UI-13 B04 read functions).
- `protected-dev-db-apply.yml` offers a fifth batch, `084-102`. It is pinned by sha256 `b0addce86d8d59996b316120e07cba1d8a80905a7600cbc9100291ba27ab11d8` and size 796327 bytes, which is under the connector's 1 MB limit. It was rendered from canonical `7791da3` (the Q08 merge); the 084-102 bytes are unchanged on this branch.
- The unit refuses to apply unless the ledger is exactly 001-083 with matching checksums.
- `deploy/release-check.py` rehearses it through `apply-simple.mjs`, like the other batches:
  - refused on the 078 ledger by its own ledger guard ("expected exactly 83 migrations"), with the ledger unchanged;
  - applied onto 083;
  - refused when applied again on 102, with the ledger unchanged;
  - equal to the one-migration path in catalog fingerprint, ledger rows and per-table row counts.
- There is no new workflow, secret, environment, route or permission. The dispatch gate is unchanged.

## 16. Release path for 103-103, G-FIN-02 as its own forward batch (M4, MC06-FIN02-103-C014-20261215-01)

This section changes the release tooling only. Nothing was applied or deployed when it was written.

**Batch 103-103.**
- MC06 ruling MC06-FIN02-103-C014-20261215-01 item 7: migration 103 ships as its own forward batch after the released 084-102 batch (section 15), not inside it.
- Contents:
  - G-FIN-02: 103 (`103_b04_manual_purchase_demand.sql`, B04-S7-MD1), the synthetic nonmonetary manual purchase demand (provisionally numbered 082 in the FIN lane).
- `protected-dev-db-apply.yml` offers a sixth batch, `103-103`. It is pinned by sha256 `5a9b5169df609db1c4d710e76247e0109bdb853732dbced86a74980f06746d8c` and size 56943 bytes, which is under the connector's 1 MB limit. It was rendered from canonical `8cf13e8` (the G-FIN-02 merge). A one-migration range renders byte-identically to the single increment 103.
- The unit refuses to apply unless the ledger is exactly 001-102 with matching checksums.
- `deploy/release-check.py` rehearses it through `apply-simple.mjs`, like the other batches:
  - refused on the 083 ledger by its own ledger guard ("expected exactly 102 migrations"), with the ledger unchanged;
  - applied onto 102;
  - refused when applied again on 103, with the ledger unchanged;
  - equal to the one-migration path in catalog fingerprint, ledger rows and per-table row counts.
- There is no new workflow, secret, environment, route or permission. The dispatch gate is unchanged.

## 17. Release path for 104-104, the B03 S4 correction as its own forward batch (MC06-INTAKE-0013-20261215)

This section changes the release tooling only. Nothing was applied or deployed when it was written.

**Batch 104-104.**
- MC06-INTAKE-0013-20261215: migration 104 ships as its own forward batch after 103-103 (section 16).
- Contents:
  - B03 S4: 104 (`104_b03_s4_online_wait_replay.sql`, B03-S4-R1), the online wait replay correction of C/81 CaptureOccurrence and C/83 ResolveDuplicate. It is the frozen MC06-S4-0013 `forward.sql`, byte for byte.
- `protected-dev-db-apply.yml` offers a seventh batch, `104-104`. It is pinned by sha256 `d9d0378d7e1e7626a39a47ad00588c660cb2aec847087830a8253ff1337551f9` and size 53479 bytes, which is under the connector's 1 MB limit. A one-migration range renders byte-identically to the single increment 104.
- The unit refuses to apply unless the ledger is exactly 001-103 with matching checksums.
- `deploy/release-check.py` rehearses it through `apply-simple.mjs`, like the other batches:
  - refused on the 102 ledger by its own ledger guard ("expected exactly 103 migrations"), with the ledger unchanged;
  - applied onto 103;
  - refused when applied again on 104, with the ledger unchanged;
  - equal to the one-migration path in catalog fingerprint, ledger rows and per-table row counts.
- There is no new workflow, secret, environment, route or permission. The dispatch gate is unchanged.
