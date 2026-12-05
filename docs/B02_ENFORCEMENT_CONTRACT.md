# B02 — Reusable enforcement contract for future modules (CP07) (LOCAL CANDIDATE, unreviewed)

Applies to any module writer that creates a business effect with an amount. Nothing here starts B03 or a module; it is the contract a module must call.

## Call
`api.enforce_effect(subject, tenant, scope, action, amount, currency, mandatory, effect_digest, approval_request)` — inside the SAME transaction as the business write. TypeScript: `createEnforcementContract(verify)` → `enforce(q, input)` or `withEnforcement(sql, input, effectFn)` (`src/enforcement-contract-postgres.ts`). `effectDigest(...)` builds the canonical digest of the effect.

## What the database proves before returning an enforcement id
1. Verified identity and **current** membership + grant for the exact tenant / scope / action (barrier-protected).
2. The effective settings version for the scope/action (newest adopted version; if it is terminated, expired or its authority was lost, nothing governs — older versions are never revived), with its policy version, scope and assignment.
3. Currency equals the policy currency (no conversion); the action is registered MONETARY; the amount is well-formed.
4. Below the Owner threshold and not mandatory → `PERMITTED_BELOW_THRESHOLD`. At/above the threshold, or mandatory → a native approval request is required: APPROVED, payload (amount, currency, effect digest) equal, stages under the **effective** policy version, fresh by the Owner's `expiry_minutes`, reviewers independent of requester and actor. → `PERMITTED_WITH_APPROVAL`.
5. Immutable `pol.effect_enforcement` row; unique per effect digest and per approval request (an approval is consumed once).

**Isolation (migration 036):** the call must run under READ COMMITTED. Under REPEATABLE READ or SERIALIZABLE it is refused with SQLSTATE `C1E03` before the barrier is taken, because a fixed snapshot could predate a concurrent revocation; under READ COMMITTED the authority is read again after the barrier is held and revalidated at commit (`C1E02`).

Refusals raise SQLSTATE `C1E01 enforcement_held:<REASON>`: `SOURCE_MISSING`, `APPROVAL_REQUIRED`, `APPROVAL_INVALID`, `CURRENCY_MISMATCH`, `ACTION_NOT_MONETARY`, `INPUT_INVALID`; authority failures are `42501`. Fail-closed: no configured policy → held; an unconfigured Owner decision is never defaulted.

## Revalidation before commit
A deferred constraint trigger re-checks, at commit, that authority, policy version and scope are still current. If anything changed in between (revocation, suspension, revocation of settings) the whole transaction fails with `C1E02 enforcement_revalidation_failed:*`. Rows from other transactions are skipped. A module that is handed an enforcement id calls `api.assert_enforced(enforcement_id, tenant, action, effect_digest)` in its own writer to bind the effect to it.

## Module obligations (review points)
* Call `enforce_effect` in the effect transaction, with the true `mandatory` flag and a digest covering every effect field.
* Never accept an enforcement id from the client without `assert_enforced`.
* Do not convert currencies; do not default missing Owner values; do not use a session variable for tenant or identity.
* Evidence: `tests/enforcement-postgres.mjs` (permitted and denied matrix, replay, approval reuse, foreign id, other tenant, revoked/suspended/expired, replacement, commit-time revalidation, barrier, immutability).
