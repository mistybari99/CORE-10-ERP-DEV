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

Semantics to review: a saved or published proposal is never effective; withdrawal affects only the open proposal and never an adopted version. **Ending a policy is separate:**

| Event | Mechanism | Effect |
|---|---|---|
| Withdraw pending proposal | `/withdraw` (approval_settings.withdraw) | only the open proposal; history kept |
| Replace | new proposal → review → publish → adopt | the newest adopted version governs; the older is superseded, never revived |
| Expire | policy window end (`effective_to`) | nothing governs after it; older versions are not revived |
| Suspend / Resume | `/end` kind SUSPEND / RESUME (approval_settings.revoke / .resume), reason required | reversible, audited, versioned (`pol.settings_termination`) |
| Revoke | `/end` kind REVOKE (approval_settings.revoke), reason required | final for that version; a revoked version cannot be resumed |
| Authority lost | loss of publisher/adopter grant | nothing governs while authority is not current |

No lifecycle event deletes history (publication, adoption and termination rows are immutable). UI: the lifecycle panel (`#lifecycle-form`) in en / bn / en-bn; every decision remains server-side.

CP07 additions: the application path is `composeRuntime` over a restricted LOGIN role (`B02_RUNTIME_ROLES.md`); actual enforcement at the transaction boundary is `B02_ENFORCEMENT_CONTRACT.md`; live writes use the trusted database clock and current authority, historical verification/restore re-proves at the recorded instant.

**Proof of the browser workflow:** `tests/settings-e2e-provider.mjs` + `tests/settings_e2e_browser.py` (real GoTrue sign-in of five people, composed runtime, restricted role, Chromium; propose → independent review → publish → adopt → effective → suspend → resume → revoke; outsider, publisher-adopt and adopter-publish held). `tests/settings_live.py` remains as a supplementary UI/layout test with a stub token.

**Open risks:** the independent review (requests/stages/votes) is performed on the administrator connection, not through `api.*`; the application role is trusted to pass the verified subject (see residual risks in `B02_RUNTIME_ROLES.md`); no real Owner ceremony and no operational grants exist; no business module calls the enforcement contract yet.
