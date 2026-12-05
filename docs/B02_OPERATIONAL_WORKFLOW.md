# B02 — One operational workflow (CP06) and its exact semantics (LOCAL CANDIDATE, unreviewed)

Verified Owner login → Workspace → Trust setup → Qualified authority → Settings proposal → Independent review → Policy publication → Qualified adoption + business assignment → Effective settings → Enforcement → History/audit.

| Stage | Implementation | Proof |
|---|---|---|
| Action subject kind | `pol.action_subject_kind` (migration 032), `registerActionSubject` | `tests/settings-workflow-postgres.mjs` |
| Proposal | `/api/v1/approval-settings/propose`; authority decision bound to exact tenant/scope/action/actor by `pol.settings_authority_ok`; base policy + MONETARY derived from server state | same + `tests/runtime-compose.mjs` |
| Request + independent review | restricted `api.request_definition_registration` / `request_policy_publication` / `cast_review` / `register_definition` (migration 036): requester holds request authority, reviewers hold ReviewAction, reviewer ≠ requester ≠ route intent actor, stored quorum; genesis route first, ordinary route afterwards | `tests/remediation-postgres.mjs`, `tests/settings-e2e-provider.mjs` (signed-in users) |
| Publication | `publishSettings`: policy_version kind `approval_settings:<id>`, definition hash = proposal artifact hash, `pol.settings_publication` binds proposal digest + artifact + request payload | workflow test |
| Adoption + assignment | `adopt`: distinct adopter, `assignment_digest = sha256(policy|scope|action|proposal)` in `pol.settings_adoption` | workflow test |
| Effective | `pol.effective_approval_settings`: highest adopted, non-withdrawn version, live policy window, **current** publisher and adopter authority at the instant | workflow test (revocation) |
| Enforcement | `createApprovalEnforcer.evaluate`: HELD / REVIEW_REQUIRED / NO_REVIEW_BELOW_THRESHOLD; mandatory review forces review; no currency conversion; stale evaluation held | workflow test |

Semantics to review: a saved or published proposal is never effective; withdrawal affects only an open, **unpublished** proposal. A published proposal can never be withdrawn (service and database both refuse), and an adopted version is only ended by the lifecycle below. **Ending a policy is separate:**

| Event | Mechanism | Effect |
|---|---|---|
| Withdraw pending proposal | `/withdraw` (approval_settings.withdraw) | only an open, unpublished proposal; refused for any published one; history kept |
| Replace | new proposal → review → publish → adopt | the newest adopted version governs; the older is superseded, never revived |
| Expire | policy window end (`effective_to`) | nothing governs after it; older versions are not revived |
| Suspend / Resume | `/end` kind SUSPEND / RESUME (approval_settings.revoke / .resume), reason required | reversible, audited, versioned (`pol.settings_termination`) |
| Revoke | `/end` kind REVOKE (approval_settings.revoke), reason required | final for that version; a revoked version cannot be resumed |
| Authority lost | loss of publisher/adopter grant | nothing governs while authority is not current |

No lifecycle event deletes history (publication, adoption and termination rows are immutable). UI: the lifecycle panel (`#lifecycle-form`) in en / bn / en-bn; every decision remains server-side.

CP07 additions: the application path is `composeRuntime` over a restricted LOGIN role (`B02_RUNTIME_ROLES.md`); actual enforcement at the transaction boundary is `B02_ENFORCEMENT_CONTRACT.md`; live writes use the trusted database clock and current authority, historical verification/restore re-proves at the recorded instant.

**Proof of the browser workflow:** `tests/settings-e2e-provider.mjs` + `tests/settings_e2e_browser.py` (real GoTrue sign-in of eight people, composed runtime, restricted role, Chromium). The proposer proposes; the requester asks for the registration review; **two signed-in reviewers** approve (a single approval does not complete the quorum, and a second vote by the same reviewer or a vote by the requester is held); the requester registers the approved definition and asks for the publication review (start and expiry are part of what is reviewed); the reviewers approve; the publisher publishes (a wrong approval reference and a changed start are refused); the adopter adopts; the revoker suspends, resumes and revokes. The node half then verifies from the stored chain that every request and vote was made through the restricted API by those users and that the administrator created no approval. Only two disclosed preconditions are seeded by the administrator: the evidence receipt and the Owner-ceremony genesis route. `tests/settings_live.py` remains as a supplementary UI/layout test with a stub token.

**Open risks:** the first policy depends on an Owner-ceremony genesis route that no operational ceremony produces yet; the application role is trusted to pass the verified subject (see residual risks in `B02_RUNTIME_ROLES.md`); no real Owner ceremony and no operational grants exist; no business module calls the enforcement contract yet.
