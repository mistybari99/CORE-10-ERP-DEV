# B04 pre-build status

## G-FIN-03 · PR80 R1 · CODEX_LOCAL · 15 Dec 2026

The independent review of `107a2a62ff0c188abd17cc13928286cbc8ccba8c`
found three defects. [Correction](https://github.com/mistybari99/CORE-10-ERP-DEV/commit/ce880e4c43b99cdc0b701cd276779e51ae5c9817)
on `codex/g-fin-03` addresses all three. The lane tip
`6e17799c21d8f666de0a49dcbb9551e436e1e3ae` differs from the PR base only
in GOAL.md. [D-42](../DECISIONS.md) preserves the original holds.

* [Rootless preflight](G-FIN-03/r1-preflight.log) passed before editing.
  [Before](G-FIN-03/r1-red.log), the review scripts reproduced ten misses
  in 19 cases. Further probes found that an oversized balanced set could
  commit, as could orphan items, item changes and a later receipt reorder.
  The probe printing unexpected commits reports observations, not passes.
* [After](G-FIN-03/r1-checks.log), the same 19 cases passed. Reproduction
  uses the unchanged scripts from the private PR80 review archive
  (SHA-256 `9b17712e09b6cc6e5beee4a280c0b0fc7d633f9d6ddb6ec469203db34100322d`)
  beside the checkout as shown in the logs. The two in-tree Python suites
  also run without that archive.
* [A](../design/mc04/FIN03-A.md) checked 24 pins, 36 projections and
  loss of each signed field. Both shortened and extended unexpired
  offers now fail against the signed version. [P](../handoff/G-FIN-03/NOTES.md)
  committed 2, 4 and 1,000 lines, rejected 41 bad transactions at COMMIT
  with all seven tables empty, and rejected later changes before and
  after restore. The 64 accepted patches and reconstruction are unchanged.
* [Ordinary checks](G-FIN-03/r1-node.log) passed typecheck, all 101 Node
  tests and four runner checks.
* [Native regressions](G-FIN-03/r1-native.log) passed 63 cases across
  S7, S7MD, S1, S11 and B03 S2, including FIN02-R01 and D33. S7 T-06,
  S1 F-09 and S11 T-06 remain NOT_RUN. Three restores matched with
  1,394 validated FKs each and restricted writes denied. B02 scoped
  authority passed 238 outcomes. Effect basis, 132 patched K-3 tests
  and 178 isolated request lifecycle outcomes passed.

Preserve all 15 named NOT_RUN results in the original record below.
The historical combined B02 race remains unresolved. The unpatched 067
K-3 failure remains recorded. Neither supplier pair has native admission.
R1, G2A, R2/R3, TR-D and all applicable storage and valuation gates remain.
Writer `CODEX-label-unknown-0008-g-fin-03` hands this correction back
for independent review of the frozen PR head. Shared queue write
ACCESS_HELD. Full Docker, provider, CI and integration remain with Lead.

## G-FIN-03 · P / M002 and A / M003 · CODEX_LOCAL · 14 Dec 2026

Started at clean `02eb24c291632ae66c70564883e0e4d9251cc92f`.
[Fresh non-root PG 17.12](G-FIN-03/preflight.log) passed before edits.
Only GOAL.md had changed since PR66. No change to migrations 001–082,
the historical patches, shared files, runner or tests. [D-41](../DECISIONS.md).

* [P](../handoff/G-FIN-03/NOTES.md) at `6a66e14967db1ea9be89f0a9c4ad62cd2601cc94`.
  Run `python3 -B b04/handoff/G-FIN-03/test_manifest.py` and
  `python3 -B b04/handoff/G-FIN-03/test_final_set.py`. Both exited 0.
  Two exports matched, 64 patches changed 11 targets. 31 detached
  invalid transactions rolled back. [Manifest](G-FIN-03/manifest.log)
  and [vectors](G-FIN-03/vectors.log) retain their red runs alongside.
* [A](../design/mc04/FIN03-A.md). Run
  `python3 -B b04/design/mc04/check_fin03.py`. [First run](G-FIN-03/contract-red.log)
  exited 1 with 39 failures. The last line about projections in that
  run was unconditional. [Final](G-FIN-03/contract.log) exited 0 for
  the 24 pins, 31 synthetic cases and rejection checks. DESIGN_CHECK_ONLY.
* The following logs start with exact command lines. [Native](G-FIN-03/native.log)
  covers S7 holds, S7MD, S1, S11, B03 S1/HW1/exit, B01 and B02.
  S11 D33-01..05, W-08..15, expiry and FIN02-R01 passed. All four
  restored databases matched, 0/1394 unvalidated, ACL checks passed.
  B02 request lifecycle then exited 1. In withdraw_then_acknowledge
  there was no observed wait and one decision instead of zero.
  The existing test starts the contender after a 250 ms sleep.
  [Unchanged isolated replay](G-FIN-03/isolated.log) passed all 178
  outcomes. Cause unresolved. Preserve the first result for Lead.
  [Related suites](G-FIN-03/related.log) exited 0. Fifteen named NOT_RUN
  cases retain their own re-entry across these logs.
* [Effect basis and K-3](G-FIN-03/gates.log) exited 0. No ownership
  violations and all 132 gate tests passed on the patched copy.
  [Ordinary checks](G-FIN-03/ordinary.log) passed typecheck, npm 101/101
  and four runner tests. The additional unpatched gate run exited 1
  on test_valid_receipt_passes. [Clean base reproduction](G-FIN-03/base-probe.log)
  has the same missing 067 K-3 slice. The private patch union is required.

Next is independent exact-head review. The selected R02 06 and UX files,
25 DoD checks, supplier pairs, G2A dispatcher, FIN-M1B-TRE-01 and
FIN03-B..E remain open or HELD. Docker/provider and candidate CI are
DEFERRED_TO_LEAD. No hosted work or new business writer.

## G-FIN-02 · MC04-FIN02-R01 · CODEX_LOCAL · 2026-12-13 Asia/Dhaka

**Review and pre-check.** Verified [PR #66 and its single required correction](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/66#pullrequestreview-6316208124)
on `codex/g-fin-02` at `515f2a50a912763715defb6e8f6fe488701db9f7`.
The parent and `b04/workspace` base are `d30288c571bee39fe4e697f3767b333371462ce9`.
[Clean checkout and fresh rootless PG17.12](G-FIN-02/r01-preflight.log)
passed before edits. MC04 identified a coverage gap. The original S11
positive used a budget as its purpose. The S7MD tests stopped at a
RECORDED request. 077 lines 980–987 also admit a visible purchase request
for the same tenant and entity. D-33, 056, 080 and 082 provide the
approval, effect and marker checks for this path.

**Correction.** The [combined regression](../../tests/b04-s7md-postgres.mjs)
uses the original MC04-S7MD-01 request. Its creation and both replays leave
the request without economic effects. A separate synthetic Treasury actor
publishes an approved budget and requests an exact, independently reviewed
reservation. Missing approval, one review, a changed amount or purpose,
wrong currency, insufficient headroom, buyer-only authority, foreign
tenant, another entity with its own budget, a demand ID and an inactive
marker all refuse without writes. With the marker restored, the same
approved call reserves 125.25 XTS once. The test joins the exact policy,
reviewers, enforcement, distinct receipt, slot, binding and ISSUE digest.
A retry adds no effect. A second key, changed payload and replay after
revocation fail. PublishRFQ and AuthorizePurchase retain their 073 holds.

**Consumer observation for MC04/Lead.** A [separate private-copy probe](G-FIN-02/r01-marker-history.log)
exited 0. After ISSUE with the marker then inactive, a new reservation key
and the purchase replay were held. 077 lines 958–971 returned the original
Treasury result for the authorized actor with the same key and payload
before reaching purpose resolution. Only an authority decision was added.
Open commitments stayed 125.25 XTS. MC04/Lead own any decision to change
historical receipt visibility. No migration or production grant changed.

**Author evidence.** The logs contain the exact commands and exit codes.
Native suite names follow `python3 -B b04/codex-local/run_pg.py`.

| Check | Outcome |
| --- | --- |
| [Runner fail-first](G-FIN-02/r01-runner-red.log) and [missing case](G-FIN-02/r01-missing-red.log) | Both exited 1. The old runner accepted an omitted case. Once pinned, all five original cases passed and the runner rejected the missing MC04-FIN02-R01. This demonstrates the coverage gap. |
| [Runner](G-FIN-02/r01-runner.log) | `python3 -B b04/codex-local/test_run_pg.py` exited 0. Four tests passed including omission and deferral of any required case. |
| [b04-s7md first](G-FIN-02/r01-boundary.log) and [final](G-FIN-02/r01-native.log) | Both exited 0. Six passes on each fresh cluster. The first used S11 fixture grants. The final run issued the Treasury grants through GrantAuthority and revoked ReserveHeadroom through RevokeAuthority. The restore includes both PUR and Treasury approval data. |
| [b04-s7](G-FIN-02/r01-s7.log) and [b04-s11](G-FIN-02/r01-s11.log) | Both exited 0 with five and 25 passes respectively, including W-08–15 and MC04-D33-01–05. Both T-06 deferrals retain their re-entry conditions. S7MD and S11 restores matched, with all 1,394 FKs validated, restricted writes refused and restored markers inert. |
| [Typecheck](G-FIN-02/r01-typecheck.log) and [npm test](G-FIN-02/r01-npm.log) | Both exited 0 offline. All 101 tests passed. |
| [k3](G-FIN-02/r01-k3.log) | Exited 0. Static and runtime ownership, fixture equality and 132 governance tests passed on private handoff copies. |
| [Post-check](G-FIN-02/r01-postcheck.log) | Checked the scoped diff, migration bytes, handoff patch, previous evidence and 36 passes with two existing T-06 deferrals. |

**HELD / next.** See [handoff](../handoff/G-FIN-02/NOTES.md) and D-40.
The prior fail-first and populated history evidence below remains intact.
No new monetary writer, purchase authorization, stock, actual spend,
journal, S1-W2 or operational release. R1–R7 stand. Next is MC04 CHECK
on the updated PR #66 head. Workspace merge remains blocked pending review.
Full pinned Docker/provider and exact-head CI are DEFERRED_TO_LEAD.

## G-FIN-02 · B04-S7-MD1 · CODEX_LOCAL · 2026-12-12

**Pre-check.** Clean `b04/workspace` HEAD was exactly
`d30288c571bee39fe4e697f3767b333371462ce9`, including the reviewed
`03898ece17676377dca306969c91e65ef51cb6a2` checkpoint. STATUS and the
active goal matched. The [rootless preflight](G-FIN-02/preflight.log)
exited 0 before edits. UID 1000 ran a private PostgreSQL 17.12 cluster
with no TCP listener, queried as postgres, returned 21 and removed it.
The only released [stage A](../design/mc04/B04-S7-MD1.md) covers
MC04-S7MD-01 through 05. G-FIN-01's reviewed 079–081 and D33 stand.

**FROM_MASTER.** Checked 073's empty physical hold and C203, the
038/042 site lifecycle, 050/051 hierarchy and grants, 058 receipt,
061/062 unit and item registration, and S7's original T-01–06 suite.
The next free migration was 082. The separate read-only checker reviewed
the plan, lifecycle, lock order, receipt proofs and handoff boundaries.
There was one writer. Runtime results below are author checks.

**MC04_CORRECTION.** See D-40 and the [handoff](../handoff/G-FIN-02/NOTES.md).
The only new public command writes a synthetic manual GOODS request
under exact SITE authority. It produces one RECORDED receipt with empty
effect references and no commitment. The delivery branch is `codex/g-fin-02`.
Shared integration changes are patches only.

**Fail-first and fixes.** Each linked log includes the command and exit code.

- [Runner](G-FIN-02/runner-red.log) exited 1 because a missing required case
  was accepted. The [first native run](G-FIN-02/md-red.log) exited 1 on
  081 before the writer existed. All five cases failed. The [first 082
  run](G-FIN-02/md-first.log) exposed a suppressed header reaching line
  RLS. Explicitly rejecting the missing header returned 23514 and
  [the same suite](G-FIN-02/md-second.log) exited 0.
- [Original S7](G-FIN-02/s7-red.log) and [ownership](G-FIN-02/ownership-red.log)
  exited 1 against the old source and K-3 register. The private handoff
  adds the producer and table metadata, keeping all previous checks.
- A separate read-only post-check raised duplicate receipts, a late-line
  test that could fail on timestamp alone, and runner documentation.
  [Fault injection](G-FIN-02/duplicate-red.log) exited 1 with two receipts.
  An action-specific unique index now rejects the second receipt. The late
  append uses the exact original timestamp. The runner README now describes
  the disposable Git snapshot. [Recheck](G-FIN-02/md-recheck.log) exited 0
  with native grants, delegation and revocation. The checker ran no suites.

**Final author checks.** All commands below exited 0. The exact arguments
and observations are in [G-FIN-02](G-FIN-02/). Native suite names are
arguments to `python3 -B b04/codex-local/run_pg.py`.

| Check | Outcome |
| --- | --- |
| [b04-s7md b04-s7](G-FIN-02/md-final.log) | MC04-S7MD-01–05 and T-01–05 passed. Matched ordered lines and receipt hashes. Invalid inputs, foreign or paused parents, false provenance, copied markers, missing authority and direct SQL refused. Key, site and audit waits observed before and after grant expiry returned 42501 with no writes. Commit-time expiry also rolled back. Replay after the original deadline, concurrent retry, conflicts, fault rollback and 1,000 lines passed. |
| [FIN/TRE](G-FIN-02/fin-final.log) and [remaining storage](G-FIN-02/storage-final.log) | B04 S1–12 plus S7MD total 95 passes and 12 prior NOT_RUN. The fiscal authority expiry checks and MC04-D33-01–05 passed. |
| [Catalog and exit](G-FIN-02/catalog-final.log) and [other B03](G-FIN-02/other-final.log) | Ten B03 suites including S3A/S3B passed 120 cases with three prior NOT_RUN. |
| [B01/B02](G-FIN-02/legacy-final.log) | B01 fixtures, database, retry and outbox passed. Business hierarchy, scoped authority and request lifecycle passed 212, 238 and 178 pinned outcomes. Effect basis passed. |
| [Upgrade](G-FIN-02/upgrade.log) and restore | Populated 081 → 082 → replay preserved the SHA-256 over 68 joined rows and all six ISSUE and two RELEASE digests. S7MD, S1, S11 and B03 exit restores matched rows, owners, ACLs, RLS, policies and triggers. All 1,394 FKs validated. Restored marker inert and restricted writes denied. |
| [k3](G-FIN-02/ownership-final.log) and [test_run_pg.py](G-FIN-02/runner-final.log) | Static and runtime ownership and fixture equality passed. All 132 gate tests and four runner tests passed. |
| [npm run typecheck](G-FIN-02/typecheck-final.log) and [npm test](G-FIN-02/npm-final.log) | Typecheck passed. All 101 tests passed offline. |
| [Post-check](G-FIN-02/postcheck.log) | Scope, ancestry, unchanged history, patch targets, case totals and spec checked against the starting SHA. |

**HELD / next.** All 15 existing deferrals retain their named re-entry
conditions. These are F-09, P-06, O-06, T-06 in S4–12, R-NOT-RUN,
X-01N and X-03N. C203, all four forward sources, unqualified kinds,
variants, conversions, lots, stock and downstream purchasing remain
held as detailed in the handoff. S1-W2 awaits FWD-0001 G2/G3 resolution.
R1–R7 stand. Next is MC04 CHECK on the exact lane PR. Full pinned Docker,
GoTrue/provider and exact-head CI are DEFERRED_TO_LEAD. The rootless
runtime covers local PostgreSQL only. B04 admission stays with Lead.

## G-FIN-01 · MC04 review of PR #65 · B04-000R-R1 · CODEX_LOCAL · 2026-12-12

**Author pre-check.** Clean `codex/g-fin-01` at the reviewed head
`a9de6936d515a17f53c9e8251cbf4443299889c2`. Draft PR #65 targets
`b04/workspace` at `084f5b28b7df44ced1f56ea8618dd3f3acb0d8c2`.
Ancestry and STATUS checks passed. The goal's rootless PG17.12 preflight
remains in [preflight.log](G-FIN-01/preflight.log). The 079 leaf proof
preceded both the period lock and 052 adoption. Scope lookups in 010/051
use the statement start time, which stays fixed while the writer waits.

**MC04-CL-R03 and R04.** Provisional 081 rechecks the current entity chain,
membership and authority after waits, including immediately after adoption
before INSERT. See [handoff](../handoff/G-FIN-01/NOTES.md) and D-39.
All commands, exit codes and observed outcomes are in [G-FIN-01](G-FIN-01/).

| Author check | Outcome |
| --- | --- |
| S1 on 080 | `expiry-red.log`, `expiry-overlap-red.log` and [expiry-locks-red.log](G-FIN-01/expiry-locks-red.log) exited 1. PostgreSQL observed the restricted writer blocked before and after expiry. Four cases committed an unauthorized period. An overlapping request disclosed the conflict. |
| S1 on 081 | [expiry.log](G-FIN-01/expiry.log) and [expiry-repeat.log](G-FIN-01/expiry-repeat.log) exited 0 on separate clusters. All five cases returned 42501, with zero row-count deltas and the entire APPROVED request unchanged. Renewing each expired grant allowed one apply and one replay using the original approval and key. F-11–14 and the existing entity denials passed. |
| Runner and ownership | `expiry-runner-red.log` exited 1 for an omitted case. `expiry-runner.log` exited 0 for three tests. The first private K-3 patch check failed (`expiry-patch-check.log`). Restoring full trailing context allowed exact application. `expiry-k3.log` exited 0 for static and runtime ownership, fixture equality and 132 tests. |
| Affected native suites | `expiry-period-close.log`, `expiry-d33.log`, `expiry-authority.log` and `expiry-legacy.log` exited 0. B04 S1/S2/S11 and B03 S1/S1R/S2/HW1/exit total 108 passes, counting S1 once. B01 SQL and B02 request lifecycle, scoped authority, business hierarchy and effect basis passed. |
| D33 and restore | W-08–15 and MC04-D33-01–05 passed. [expiry-upgrade.log](G-FIN-01/expiry-upgrade.log) exited 0. Historical receipt, slot, binding and event SHA-256 stayed identical across 079 → 080 → 081 → replay. All five ISSUE hashes and the RELEASE hash matched. S1, S11 and B03 exit restores matched, with 1,379 validated FKs and restricted writes denied. |
| Other checks | `expiry-typecheck.log` and `expiry-npm.log` exited 0 for typecheck and 101 tests. `expiry-postcheck.log` records the scope and history checks. |

**HELD / next.** Six existing deferrals in these suites retain their re-entry
conditions (F-09, P-06, T-06, R-NOT-RUN, X-01N and X-03N). All holds remain,
including R1–R7, S1-W2, FIN_JOURNAL, PostJournal and CONSUME. MC04 reviews
the updated draft. Full Docker/provider and exact-head CI remain with Lead.

## G-FIN-01 · B04-D33-TRE · CODEX_LOCAL · 2026-12-12

The two released stages are complete locally. Starting lane SHA
`084f5b28b7df44ced1f56ea8618dd3f3acb0d8c2`. Stage A checkpoint
`822c548ecd737bd7c700fe917680e1922f0d175e`. See the
[handoff and K-3 order](../handoff/G-FIN-01/NOTES.md), [stage B spec](../design/mc04/B04-D33-TRE.md)
and [command transcripts](G-FIN-01/). No change to 001–078, shared sources,
canonical, credentials, hosted services or CI.

**MC04_CORRECTION 080, provisional.** Receipt, slot and binding inserts now
check the final occurrence under forced tenant isolation. The existing receipt
branches and immediate trigger remain intact. New RELEASE slots use event
ordinal n. No migration of historical ordinals or hashes. Both 077 digest
representations verified, no HELD digest check. The G-FIN-01 patches follow
S12. Only the fiscal-period and RELEASE functions were replaced at 079 and
080 respectively.

| Acceptance | Actual evidence in G-FIN-01/ |
| --- | --- |
| MC04-D33-01 | `d33-red.log` exit 1 on 079, `d33.log` exit 0 on 080. W-08/W-11 and fractional 12.340001 ISSUE and RELEASE match refs, ordinals and hashes. |
| -02 | Duplicate, foreign, extra, missing, repeated, unexpected key/kind, orphan and late refs, wrong scope and tenant denied with empty write deltas. |
| -03 | Wrong target, occurrence, action, domain, line, ordinal, digest, amount and currency refused. Read-only checker flagged origin and result/enforcement linkage. Author reproduced six additional failures (`target-red.log` exit 1), then verified all six denied in `d33.log`. |
| -04 | Three deferred triggers, definer-only access. W-11, W-13 and W-15 keep CONSUME, unbound, unauthorized and other effects closed. |
| -05 | Actual late-pair COMMIT rejected. Two restricted retries returned one commit and one replay. Native receipt UPDATE/DELETE denied. `upgrade.log` exit 0 on populated 079 → 080 → replay with five ISSUE and one RELEASE hashes reproduced and unchanged history. `d33.log` and `upgrade.log` show restricted restores with FK 0/1379. |
| -06 | W-08–15 all PASS. `legacy.log` exit 0 for original B01 SQL and B02 lifecycle, scope, hierarchy and effect basis. The initial effect-basis run missed the marker. The runner now calls tests/lib-synthetic-root.mjs and verifies the live marker before that suite. `restricted.log` exit 0 for restricted runtime through 080 and CP07 enforcement through 055, with restores. |

Author post-checks used `python3 -B b04/codex-local/run_pg.py` with exact
suite lists and exit codes at the top and bottom of each log. `b03.log`,
`b04.log` and `d33.log` exit 0, all 10 B03 and 12 B04 suites. 209 cases PASS,
15 pre-existing NOT_RUN with re-entry, no required case missing. The
read-only checker flagged handling of absent/deferred mandatory cases.
`cases-red.log` exit 1 then `runner-final.log` exit 0 for all three helper tests.
`k3.log` exit 0 for static checks, runtime snapshot, handoff fixture and 132
gate tests. `typecheck.log` and `npm.log` exit 0 for typecheck and 101/101
Node tests. `postcheck.log` records chain and scope checks. The post-check
of review fixes is by the author, pending MC04 verification of the exact PR.

**HELD / next.** All original holds remain, including R1–R7, F-09 and T-06.
No FIN_JOURNAL, PostJournal or CONSUME admission. Owner creates one PR to
`b04/workspace` for MC04 CHECK. Lead alone runs full pinned Docker/provider
and exact-head CI (DEFERRED_TO_LEAD). S1-W2 needs a separate release.

## G-FIN-01 · B04-000R · CODEX_LOCAL · 2026-12-12

Starting HEAD `084f5b28b7df44ced1f56ea8618dd3f3acb0d8c2` on b04/workspace.
Clean worktree before and after the single branch fetch/checkout, pinned HEAD exact,
`git merge-base --is-ancestor 1c3fdc34e9ef6524c6801c3c371356eff1a9f39f HEAD`
and `test -f b04/reports/STATUS.md` both exit 0. One writer. Separate read-only
checker reviewed the D36 and D33 contracts, planned negatives, digest formats,
ordinal discrepancy and K-3 constraints against the pinned source. Author
verified the tests and implementation. Previous S1W1E and S11W2 results below
are historical. No previous G-FIN-01 checkpoint was present.

FROM_MASTER and MC04_CORRECTION scope per [B04-000R](../design/mc04/B04-000R.md)
and [B04-D33-TRE](../design/mc04/B04-D33-TRE.md). Pre-check found 078 last,
067 checks only review scope, 052 requires root approval, 051 forbids inherited
ALLOW. 058 has reciprocal FKs, 077 validates the receipt on insert only. The
RELEASE slot uses 1 while the event uses the next ordinal. Write set limited to
B04 runner, suites, provisional forward SQL, lane handoff, task and evidence.
S1–S12 temporary copies only. Docker/provider and exact-head CI DEFERRED_TO_LEAD.

[Evidence](G-FIN-01/) contains the commands, actual outputs and exits.
- MC04-CL-R01. `preflight.log` exit 0, rootless PG17.12, UID 1000, socket only,
  query 21 and clean shutdown. `runner-red.log` exit 1 before helper existed.
  `python3 -B b04/codex-local/test_run_pg.py` exit 0, two tests.
- R02–R04. `python3 -B b04/codex-local/run_pg.py b04-s1` exit 1 through 078
  (`d36-red.log`, five real unauthorized outcomes). Through 079 exit 0
  (`d36.log`), all seven denial probes show zero changes. Same command with
  `b04-s11` exit 0 (`stage-a-regression.log`). Both restore with owners and
  FK 0/1379. Initial restore diagnostics in `restore-check.log` identified
  internal range ACLs. Used the repository function census and pretty-printed
  trigger definitions for the affected schemas to avoid grouping differences
  after pg_dump. K-3 uses Git HEAD for the support register.
- `authority-a.log` exit 0 for b03-s1, s1r, s2, hw1, exit, B02 scoped authority
  and request lifecycle. `k3-a.log` exit 0, only the fiscal writer replaced
  at 079, 132 gate tests OK. `npm run typecheck` and `npm test` exit 0
  (`typecheck-a.log`, `npm-a.log`, 101/101).
- Next released stage is B04-D33-TRE. F-09, T-06, the journal path, CONSUME,
  R1–R7 and all other original holds remain. No admission or hosted action.


## HANDOVER (2026-12-12 01:15 Dhaka, Owner instruction: Claude stops; MC04 / Codex continue)

Branch `b04/workspace` (this thread's only branch; never push elsewhere). Last commit: `af3476a` "B04 S1-W1: native DefineFiscalPeriod
and PublishChartOfAccounts (DEMO, D-36)". Base: canonical `565850d` merged in one direction (D-32). Working tree clean, nothing WIP, no PR,
no CI run started by this thread. Hard limits unchanged: no PR / merge / CI dispatch / hosted action / credentials / real data; the Lead
alone writes canonical and assigns final migration numbers (067-078 here are provisional); shared files only as handoff patches.

**Done (all tested, last full suite S1W1E green, see "Full suite" below):**
- S1-S12 storage (migrations 067-078, 136 tables) with every command HELD under its exact reason and re-entry, except:
- 6 synthetic (DEMO) writers: S1 DefineFiscalPeriod, PublishChartOfAccounts (+ CHART_OF_ACCOUNTS definition chain; D-36);
  S11 PublishBudget, PublishCreditPolicy, ReserveHeadroom, ReleaseCommitment RELEASE (D-30, D-31, D-33).
- MC04 final verification (`CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11`, Drive id
  1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI) crosswalked against report-4 questions: b04/DECISIONS.md D-35.

**In progress / WIP:** none. S1-W2 (posting route) was NOT started.

**Exact next step (ruling order, MC04 final §6, BUILD-NOW, synthetic only; failing test first, then migration, then the full suite):**
1. S1-W2 in 067: the private `api._post_native_journal` (subledger route) and public PostJournal (manual route) bound to an approved
   effect-approval `pol.action_request` (041 `api.request_effect_approval` + 056 `api._enforce_native_effect`, the S11 PublishBudget
   pattern: digest of the server-recomputed canonical lines, amount = total debit, currency = entity base); `fin.journal.posting_basis_request_id`
   = that request, `policy_version_id` from the enforcement; drop `journal_unadmitted` / `journal_line_unadmitted`; FIN_JOURNAL slot +
   effect_binding with the 058 guard taken over at 067 (K-3 handover chain 058-slice -> B04-S1 -> B04-S11, and 077's guard body must keep
   the FIN_JOURNAL branch); ReverseJournal once per original. Then PublishFXRate with a narrow FX typed evidence pair and an explicit
   synthetic rate (MC04 final §6 / E-3). Un-NOT_RUN S1 F-09.
2. Then S2, S3, S7 (evidence/receipt producers + writers; D-34 corrected contracts), S4/S5 stock (after the first producer), S8-S12,
   held-contract synthetic successors. Lot / expiry writers wait for TR-D. REAL-ONLY R1-R7 and the 20 required B05-B07 edges stay HELD.
3. At the end: one simple-Bangla report to the Owner with ONE bundled MC04 prompt (open questions below).

**How to run the tests (local, synthetic, throwaway PostgreSQL 17, pinned image; needs Docker):**
1. Start Docker if needed (`dockerd` in the background; wait for `docker info`).
2. Apply the shared-file patches (below) to the working tree. They are NOT committed here.
3. Full suite: `CHROMIUM_PATH=<chromium binary> python3 tests/postgres.py > full.json 2> full.err` (about 16 minutes). Check: exit 0;
   `python3 -c "import json,sys;sys.path.insert(0,'.');from tools import b02_gates as g;print(g.validate(json.load(open('full.json'))))"`
   prints True; `python3 -m unittest tests.test_b02_gates` OK; `b04_slices_postgres.b04_s1..s12_postgres = pass`.
4. One B04 suite: migrations applied to a fresh database, then `node tests/b04-s<N>-postgres.mjs local <socket dir> <database>`
   (tests/postgres.py shows the setup it uses).
5. Restore the shared files before committing:
   `git checkout -- governance/B02.json tools/b02_gates.py tests/fixtures/b02_receipt_valid.json tests/postgres.py tests/b02-profile-activation-postgres.mjs tests/b03-s1-postgres.mjs tests/b03-hw1-postgres.mjs`

**Handoff patches to apply** (on the shared files of canonical `565850d`, slice order S1, S2, ... S12; inside a slice in file-name order;
each slice's patches are generated against the result of the slices before it; verified: the chain reproduces the tested files exactly):
`for n in 1 2 3 4 5 6 7 8 9 10 11 12; do for p in b04/handoff/S$n/*.patch; do patch -p1 < $p; done; done`
Files touched: governance/B02.json (K-3 map, may_replace, handovers), tools/b02_gates.py (FK pins), tests/fixtures/b02_receipt_valid.json,
tests/postgres.py (B04 slice loop), tests/b02-profile-activation-postgres.mjs (ledger_schemas), tests/b03-s1-postgres.mjs (S1 and S11),
tests/b03-hw1-postgres.mjs (S1). Each slice's NOTES.md explains its patches.

**Open questions (for the one bundled MC04 prompt):**
- DefineFiscalPeriod exact selected contract (MC04 final §1 leaves it to the build thread to propose; proposal in D-36).
- D-33: the typed native-effect receipt branch CR-B04-NATIVE-EFFECT/v1 and the 058 guard K-3 (not named by the ruling).
- D-29: B07 `forecast_version` in schema `sim` vs the B02 G-object rule.
- S7 (D-34): the exact corrected fields for RecordPurchaseRequest, PublishRFQ, AuthorizePurchase.

PASS below means the named suite was run here, on a throwaway local PostgreSQL 17 (the pinned image) with synthetic data, and exited
0. Nothing here is admitted, merged or CI-verified. "READY" means READY_FOR_INTEGRATION as storage plus HELD commands: no B04 command
writes anything yet: B04 is not admitted (MC04 combined ruling 2026-12-11, CONDITIONAL GO), and each command also names its own
blocker and re-entry (see each handoff's NOT_RUN and HELD lists).

| Slice | Migration | Suite | Built | Tests | HELD | Next |
|---|---|---|---|---|---|---|
| Step 0 | — | — | README, READINESS_CHECK, SLICE_PLAN, MC04_QUESTIONS, DECISIONS | — | Q-1..Q-4 ruled 2026-12-11 (D-25) | S1 |
| S1 FIN ledger core | 067 (provisional) | tests/b04-s1-postgres.mjs | 6 tables (Q-2 journal shape, Q-3 dimension_ref closed), 2 synthetic publishers, 2 native writers (DefineFiscalPeriod, PublishChartOfAccounts; DEMO, D-36), CHART_OF_ACCOUNTS definition chain, 3 HELD stubs | F-01..F-08, F-10..F-14 PASS, F-09 NOT_RUN (re-entry named) | PostJournal, ReverseJournal (posting route: next, S1-W2), PublishFXRate (no FX evidence pair yet) | READY; handoff/S1 |
| S2 FIN period close / reopen | 068 (provisional) | tests/b04-s2-postgres.mjs | 2 tables, 2 HELD stubs | P-01..P-05 PASS, P-06 NOT_RUN (re-entry named) | ClosePeriod (reconciliation evidence), ReopenPeriod | READY; handoff/S2 |
| S3 FIN open items | 069 (provisional) | tests/b04-s3-postgres.mjs | 2 tables, 3 HELD stubs | O-01..O-05 PASS, O-06 NOT_RUN (re-entry named) | RecognizeReceivable, AllocateOpenItem, ReverseTenderAllocation | READY; handoff/S3 |
| S4 INV stock core | 070 (provisional) | tests/b04-s4-postgres.mjs | 7 tables, 4 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | ReserveStock (STOCK_SOURCE_NOT_ADMITTED), ReleaseReservation (STOCK_SOURCE_NOT_ADMITTED), ReverseStockMovement (STOCK_SOURCE_NOT_ADMITTED), RecordDisposition (LOT_BRANCH_HELD) | READY; handoff/S4 |
| S5 INV transfer / count | 071 (provisional) | tests/b04-s5-postgres.mjs | 7 tables, 6 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | ApproveCountAdjustment (STOCK_SOURCE_NOT_ADMITTED), ConfirmReceipt (STOCK_SOURCE_NOT_ADMITTED), DispatchStock (STOCK_SOURCE_NOT_ADMITTED), IssueStock (STOCK_SOURCE_NOT_ADMITTED), MoveStockWithinSite (STOCK_SOURCE_NOT_ADMITTED), RecordCount (EVIDENCE_PRODUCER_HELD) | READY; handoff/S5 |
| S6 INV serial / quality / recall | 072 (provisional) | tests/b04-s6-postgres.mjs | 27 tables, 9 HELD stubs, 3 held contracts with no route | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | ApproveFEFOException (FORWARD_LINK_HELD), OpenRecall (LOT_BRANCH_HELD), PackStock (LOT_BRANCH_HELD), PlaceQualityHold (LOT_BRANCH_HELD), RecordInspection (LOT_BRANCH_HELD), ReleaseQuality (LOT_BRANCH_HELD), PrepareRecallTraceSnapshot (LOT_BRANCH_HELD), TraceLotGenealogy (LOT_BRANCH_HELD), ValidateMaterialCompatibility (LOT_BRANCH_HELD); no route (A5): RecordRecallDisposition, CloseRecall, ExtendRecallScope | READY; handoff/S6 |
| S7 PUR procure-to-pay | 073 (provisional) | tests/b04-s7-postgres.mjs | 29 tables, 14 HELD stubs, 1 held contracts with no route | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | ApproveSupplierQualification (EVIDENCE_PRODUCER_HELD), AuthorizePurchase (MASTER_CONTRACT_GAP, D-34), CertifyGrowerDelivery (FORWARD_LINK_HELD), ClosePurchaseOrder (POSTING_NOT_ADMITTED), MatchSupplierInvoice (POSTING_NOT_ADMITTED), PublishRFQ (PURCHASE_REQUEST_SOURCE_HELD, D-34), RecordReceiptEvidence (EVIDENCE_PRODUCER_HELD), RecordSupplierQuote (EVIDENCE_PRODUCER_HELD), RecordTradeDocument (FORWARD_LINK_HELD), RegisterTradeShipment (FORWARD_LINK_HELD), ResolveAdvance (FORWARD_LINK_HELD), ReturnSupplierGoods (STOCK_SOURCE_NOT_ADMITTED), RecordPurchaseRequest (DEMAND_SOURCE_HELD, D-34), RegisterNonInvoiceSupplierCreditBasis (EVIDENCE_PRODUCER_HELD); no route (A5): RecognizeSupplierCreditNote | READY; handoff/S7 |
| S8 PAY tenders | 074 (provisional) | tests/b04-s8-postgres.mjs | 6 tables, 6 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | RecordCashHandover (CASH_CUSTODY_NOT_ADMITTED), RecordCashTender (POSTING_NOT_ADMITTED), RecordManualBankTender (POSTING_NOT_ADMITTED), RecordVerifiedCapture (PROVIDER_BRANCH_HELD), ResolveDiversion (CASH_CUSTODY_NOT_ADMITTED), ManageCashShift (CASH_CUSTODY_NOT_ADMITTED) | READY; handoff/S8 |
| S9 PAY bank / settlement / refund | 075 (provisional) | tests/b04-s9-postgres.mjs | 13 tables, 8 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | AuthorizeRefund (FORWARD_LINK_HELD), ImportBankStatement (EVIDENCE_PRODUCER_HELD), MatchSettlement (TENDER_NOT_ADMITTED), RecordPayrollPayment (FORWARD_LINK_HELD), RecordVerifiedRefund (FORWARD_LINK_HELD), ReversePayrollPayment (FORWARD_LINK_HELD), SplitTender (FORWARD_LINK_HELD), MatchBankStatement (TENDER_NOT_ADMITTED) | READY; handoff/S9 |
| S10 FIN costing | 076 (provisional) | tests/b04-s10-postgres.mjs | 7 tables, 4 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | AllocateCost (POSTING_NOT_ADMITTED), AllocateLandedCost (FORWARD_LINK_HELD), ExecutePeriodAllocationSlot (POSTING_NOT_ADMITTED), PublishPeriodAllocationSchedule (POSTING_NOT_ADMITTED) | READY; handoff/S10 |
| S11 TRE budget / commitments | 077 (provisional) | tests/b04-s11-postgres.mjs | 15 tables, 5 HELD stubs, 4 writers (D-30, D-33) | T-01..T-05 PASS, W-01..W-15 PASS, T-06 NOT_RUN (re-entry named) | ApproveFundingPlan (FORWARD_LINK_HELD), AssignRestrictedFund (FORWARD_LINK_HELD), CloseRestrictedFund (FORWARD_LINK_HELD), PublishCreditPolicy (BUILT, synthetic), RegisterBankInstrument (EVIDENCE_PRODUCER_HELD), ReleaseCommitment (BUILT RELEASE, synthetic; CONSUME HELD Q-2), ReserveHeadroom (BUILT, synthetic; TRE_COMMITMENT effect), PublishBudget (BUILT, synthetic), ValidateRestrictedSpend (FORWARD_LINK_HELD) | READY; handoff/S11 |
| S12 FIN consolidation / assets / tax; opening posting | 078 (provisional) | tests/b04-s12-postgres.mjs | 15 tables, 6 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | DefineConsolidationPerimeter (HELD_CONTRACT), GenerateConsolidatedClose (POSTING_NOT_ADMITTED), MatchIntercompany (POSTING_NOT_ADMITTED), RecognizeAssetEffect (FORWARD_LINK_HELD), PrepareAssetEffectBasis (FORWARD_LINK_HELD), PublishAssetBookVersion (FORWARD_LINK_HELD) | READY; handoff/S12 |

## Full suite (`tests/postgres.py`)

- Baseline on `1108f7c` (before any B04 file): PASS, exit 0, 12m59s.
- With S1 (065 and the S1 handoff patches applied locally): first run FAILED in `tests/b02-profile-activation-postgres.mjs`. Its
  no-ledger census lists `fin` among the ledger schemas "so a later one is counted", and pins the list as empty. The fix is
  `handoff/S1/b02-profile-ledger-schema.patch`, with the same value in the gate pin and the receipt fixture: `ledger_schemas: "fin"`,
  `ledger_rows` still 0. Rerun: PASS, exit 0, 13m02s; `b04_slices_postgres.b04_s1_postgres = pass`; `tools/b02_gates.validate` True;
  `function_ownership.changed` empty for 065; FK total 0/702; `python3 -m unittest tests.test_b02_gates` OK (132).
- With S1+S2 (066 and the S2 patches on top): PASS, exit 0, 13m20s; `b04_s2_postgres = pass`; `validate` True;
  `function_ownership.changed` empty for 065-066; FK total 0/711.
- With S1+S2+S3 (067 and the S3 patches on top): PASS, exit 0, 13m13s; `b04_s1/s2/s3_postgres = pass`; `validate` True;
  `function_ownership.changed` empty for 065-067; FK total 0/719; `python3 -m unittest tests.test_b02_gates` OK (132).
- 2026-12-11, after merging canonical `6927d0f` (B03 058-064 merged; canonical wins for every B03 file) into this branch, one
  direction: the S1-S3 patches apply cleanly on `6927d0f` (unchanged in content; NOTES now name `6927d0f` as the base). Full suite with
  065-067 and the S1-S3 patches on top of `6927d0f`: PASS, exit 0; `b04_s1/s2/s3_postgres = pass`; `validate` True;
  `function_ownership.changed` empty for 065-067; FK total 0/719; gate unit tests OK (132).
- With S1-S4 (068 and the S4 patches on top): PASS, exit 0, 13m18s; `b04_s1..s4_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-068; FK total 0/752 (+32 at 068); `ledger_schemas` "fin,inv"; gate unit tests OK (132)
- With S1-S5 (069 and the S5 patches on top): PASS, exit 0, 13m23s; `b04_s1..s5_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-069; FK total 0/783 (+31 at 069); gate unit tests OK (132)
- With S1-S6 (070 and the S6 patches on top): PASS, exit 0, 13m50s; `b04_s1..s6_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-070; FK total 0/931 (+148 at 070); gate unit tests OK (132)
- With S1-S7 (071 and the S7 patches on top): PASS, exit 0, 13m54s; `b04_s1..s7_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-071; FK total 0/1076 (+145 at 071); gate unit tests OK (132)
- With S1-S8 (072 and the S8 patches on top): PASS, exit 0, 13m25s; `b04_s1..s8_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-072; FK total 0/1091 (+15 at 072); `ledger_schemas` "fin,inv,pay"; gate unit tests OK (132)
- With S1-S9 (073 and the S9 patches on top): PASS, exit 0, 14m16s; `b04_s1..s9_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-073; FK total 0/1149 (+58 at 073); gate unit tests OK (132)
- With S1-S10 (074 and the S10 patches on top): PASS, exit 0, 14m15s; `b04_s1..s10_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-074; FK total 0/1175 (+26 at 074); gate unit tests OK (132)
- S11, first full run (075 as first generated): FAILED, exit 1. The B04 suites were not reached: the B02 configuration-engine
  suite failed H09 (P 52 pass / 1 fail), because the ApproveFundingPlan HELD message named `sim.forecast_version`, and H09's K-3 text scan
  treats `sim.` as a 055 G object. Fixed in B04 only (D-29): the message now says "forecast_version in schema sim", and lib T-02 runs
  the same scan over every slice stub (red on the old 075, green on the new one). H09 is green again (P 53 / 0). B02's test is unchanged.
- With S1-S11 (075 and the S11 patches on top): PASS, exit 0, 14m21s; `b04_s1..s11_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-075; FK total 0/1261 (+86 at 075); gate unit tests OK (132)
- With S1-S12 (076 and the S12 patches on top): PASS, exit 0, 14m38s; `b04_s1..s12_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-076; FK total 0/1373 (+112 at 076); gate unit tests OK (132)
- 2026-12-11, Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211 step 1 (D-32): merged canonical `565850d` (the merge of PR #58; its tree equals
  reviewed head `a5ca4b8`, whose run 48690976456 "B02 Protected DEV release verification" succeeded) into this branch, one direction. It
  brings the B03 held work `065_b03_e2_family_delta` (HW1, +5 FKs) and `066_b03_tracking_prerequisites` (HW2). B04 is renumbered
  067-078 (S1 067 ... S12 078, as the Lead's request names); S4-S12 are regenerated with the new numbers and are otherwise byte-identical;
  S1-S3 changed only in their numbers. The S1-S12 shared-file patches are regenerated on `565850d`, and applied in order they reproduce
  the tested shared files exactly. Full suite (SYNC3): PASS, exit 0, 16m02s; `b04_s1..s12_postgres = pass`; `validate` True;
  `function_ownership.changed` empty for 067-078; FK total 0/1378; gate unit tests OK. (The first sync run, SYNC2, exited 0 but `validate`
  failed: the B04 loop had been inserted inside the B03 loop of tests/postgres.py, before its `_cases` lines. Fixed in the S1 patch.)
- S11 writers, part 1 (Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211, D-30, D-31): PublishBudget and PublishCreditPolicy built on
  SYNTHETIC data. Red first (W-01..W-07 FAIL: no writer), then green. Full suite (S11W): PASS, exit 0, 16m06s;
  `b04_s1..s12_postgres = pass`; `validate` True; `function_ownership.changed` empty for 067-078; FK total 0/1378; gate unit tests OK.
- S11 writers, part 2 (D-33): ReserveHeadroom and ReleaseCommitment (RELEASE) with the E16 TRE_COMMITMENT effect; 058 guard K-3,
  commitment_event FK (+1, 0/1379), typed native-effect receipt branch. Red first (W-08..W-15 FAIL), then green; B03 S1 green with its
  patch. Full suite S11W2: EXIT 0 (16m11s), migrations unchanged during the run, validate True, all 12 B04 and 10 B03 suites pass, FK 0/1379 everywhere (enforcement 0/585), function_ownership 077 changed = ops.guard_b03_effect_insert() only (K-3 B04-S11, may_replace), violations [], gate unit tests 132 OK.
- S7 reclassification (D-34): the three S7 commands left as B04_NOT_ADMITTED have no synthetic writer without an invented value, so they
  carry their exact blocker: RecordPurchaseRequest DEMAND_SOURCE_HELD, PublishRFQ PURCHASE_REQUEST_SOURCE_HELD, AuthorizePurchase
  MASTER_CONTRACT_GAP. 073 regenerated (messages and HELD comments only). S7 suite green. Full suite S7R: EXIT 0 (16m51s), inputs unchanged during the run, validate True, all 12 B04 and 10 B03 suites pass, FK 0/1379 everywhere (enforcement 0/585), function_ownership for 067-078 only ops.guard_b03_effect_insert() at 077, violations [], gate unit tests 132 OK.
- S1-W1 (MC04 final verification 2026-12-11 §6 S1, D-36): native DefineFiscalPeriod and PublishChartOfAccounts with the
  CHART_OF_ACCOUNTS definition chain, DEMO only. Red first (F-11..F-14 FAIL on the old 067), then green. Four full runs failed before
  the green one, each on a check outside S1, all fixed in B04 or by a handoff patch: (1) the B02 capability suite pins the number of
  C/278 handler functions -> no new overload, the 065 overloads delegate to private fin producers; (2) B03 S1 S1-07 and (3) B03 HW1 used
  `account_definition_ref` as their "unadmitted family" example -> `b03-s1-test.patch` / `b03-hw1-test.patch` move it to
  `rate_rule_id`; (4) B04 S2 P-02 writer census -> now names DefineFiscalPeriod; (5) the receipt check (B02 isolation guard: no api
  body may match ILIKE `%synthetic_isolation_marker%`) -> two HELD texts reworded, and S1 F-14 now runs the same check. Full suite
  S1W1E: EXIT 0 (16m10s), inputs unchanged during the run, validate True, all 12 B04 and 10 B03 suites pass, FK 0/1379 (enforcement
  0/585), function_ownership 067 changed = api.open_evidence_intent, the two 065 C/278 overloads, pol.require_native_definition,
  pol.require_native_request (K-3 B04-S1 with HW1 -> B04-S1 handovers); 077 = ops.guard_b03_effect_insert(); violations [], gate unit
  tests OK. The S1-S12 patch chain was regenerated (S1 changed; S2-S5 fixture context and S11 K-3 context only) and reproduces the
  tested shared files.
- The shared files (governance, gates, fixture, tests/postgres.py, the B02 suite) are NOT committed on this branch. They are delivered only
  as the patches under `b04/handoff/<slice>/`, so the committed branch alone does not run the B04 suites.

## Summary (2026-12-11)

- **Working (2026-12-11, MC04 final verification adopted: CR-OWNER-SYNTHETIC-COMPLETE).** 6 of 79 commands have synthetic writers
  (S1: DefineFiscalPeriod, PublishChartOfAccounts; S11: PublishBudget, PublishCreditPolicy, ReserveHeadroom, ReleaseCommitment).
  Next in ruling order: the posting route (S1-W2), then S2, S3, S7, S4/S5, S8-S12. REAL-ONLY R1-R7 parts and the 20 required
  B05-B07 edges stay HELD.

- All slices S1-S12 are READY (READY_FOR_INTEGRATION as storage plus HELD commands): migrations 067-078 (provisional; 065-076 before the
  sync on `565850d`), 136 tables,
  70 HELD stubs, 6 synthetic writers (S1: DefineFiscalPeriod, PublishChartOfAccounts, D-36; S11: PublishBudget, PublishCreditPolicy, ReserveHeadroom, ReleaseCommitment; D-30, D-33), 4 held
  contracts with no route (79 commands; the ruling's B04 counts). Every other command is HELD with its exact reason and re-entry.
- Last full suite with S1-S12 (S1W1E, on `565850d` + S11 writers + S7 reclassification + S1-W1): PASS, exit 0; all 12 B04 and 10 B03
  suites pass; `validate` True; `function_ownership.changed`: 067 the five K-3 B04-S1 functions, 077 `ops.guard_b03_effect_insert()`;
  FK total 0/1379; gate unit tests OK.
- The handoff patch chain S1 -> S12, applied in order to the shared files of `565850d`, reproduces the tested shared files exactly.
- Nothing is admitted. Next: the Lead's one combined final MC04 verification (B03 exit + TR-01..TR-08 + B04 admission, ruling §7).
  Items for that packet: D-25, D-27, D-29 and D-33 in b04/DECISIONS.md.

## MC04 rulings

- 2026-12-11: `CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11` found on Drive at the S4 boundary. Verdict: CONDITIONAL GO; B04 is not
  admitted; one combined final MC04 verification for B03 exit and B04 admission, assembled by the Lead. Q-1, Q-2 and Q-3 are
  ACCEPT-MODIFIED and Q-4 is ACCEPT. Applied to S1-S3 and to every later slice as D-25 (Q-1..Q-4), D-26 (held contracts get no route,
  §4 A5) and D-28 (writers wait for admission, §0/§6). D-27 records the forward edges beyond the ruling's 16. Details: b04/DECISIONS.md and
  b04/design/Q1_FIN_GENESIS.md.
- Applying the ruling to S1-S3 (2026-12-11):
  - 065: `fin.journal.posting_route` (SUBLEDGER | MANUAL); `posting_basis_request_id` → `pol.action_request` (MANUAL only); basis
    digest required; `fin.journal_line.dimension_ref` NULL-only with no FK; HELD texts name the ruled routes.
  - 066 and 067: re-entry texts only.
  - S1 suite: Q-2/Q-3 preview cases and F-10 (Q-1(a) marker death, copied database, no-effect publish). Tenant B now has its own
    published route, so the cross-tenant request case is real.
  - Red first: the updated S1-S3 suites failed on the old 065-067 (exit 1). Then green: exit 0.
  - Full suite: PASS, exit 0, 13m12s; `b04_s1/s2/s3_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-067;
    FK total 0/720 (+1 at 065); gate unit tests OK (132). The S1-S3 handoff patches were regenerated: only the FK pins changed.
