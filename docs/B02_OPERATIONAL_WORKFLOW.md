# B02 — One operational workflow (CP06) and its exact semantics (LOCAL CANDIDATE, unreviewed)

Verified Owner login → Workspace → Trust setup → Qualified authority → Settings proposal → Independent review → Policy publication → Qualified adoption + business assignment → Effective settings → Enforcement → History/audit.

| Stage | Implementation | Proof |
|---|---|---|
| Action subject kind | `pol.action_subject_kind` (migration 032), `registerActionSubject` | `tests/settings-workflow-postgres.mjs` |
| Proposal | `/api/v1/approval-settings/propose`; authority decision bound to exact tenant/scope/action/actor by `pol.settings_authority_ok`; base policy + MONETARY derived from server state | same + `tests/runtime-compose.mjs` |
| Independent review | native request/stage/review writers (genesis route first, ordinary stages afterwards); reviewer ≠ proposer ≠ publisher | `tests/policy-lifecycle-postgres.mjs`, workflow test |
| Publication | `publishSettings`: policy_version kind `approval_settings:<id>`, definition hash = proposal artifact hash, `pol.settings_publication` binds proposal digest + artifact + request payload | workflow test |
| Adoption + assignment | `adopt`: distinct adopter, `assignment_digest = sha256(policy|scope|action|proposal)` in `pol.settings_adoption` | workflow test |
| Effective | `pol.effective_approval_settings`: highest adopted, non-withdrawn version, live policy window, **current** publisher and adopter authority at the instant | workflow test (revocation) |
| Enforcement | `createApprovalEnforcer.evaluate`: HELD / REVIEW_REQUIRED / NO_REVIEW_BELOW_THRESHOLD; mandatory review forces review; no currency conversion; stale evaluation held | workflow test |

Semantics to review: a saved or published proposal is never effective; a later pending proposal does not disable adopted settings; withdrawing the open proposal never removes adopted settings (the only ways to end adopted
settings are a new adopted version, policy window end, or loss of publisher/adopter authority). **Open risks:** the 10-minute freshness window in `settings_authority_ok` (restore re-proves authority at the observation instant only; backdating risk);
enforcement is exposed as an evaluator, native business actions do not call it yet; no real Owner ceremony and no operational grants exist; least-privilege DB roles are not implemented (see `B02_RUNTIME_ROLES.md`);
the browser E2E still uses a locally minted session (real GoTrue is exercised only by the separate provider-session suite).
