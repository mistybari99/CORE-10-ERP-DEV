# G-TR-02A · TR-002A · local review handoff

## M009 projection integrity · 14 December 2026

Existing draft [#72](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/72), following [MC06 review](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/72#pullrequestreview-6325004182) of `c9dee9702f33ed132cf7e78cca38d7d9098dcdf5`. Lane GOAL at `5d059323a35dbae9452696aeb88e20836ffe0a81`. Writer `CODEX-label-unknown-0011-g-tr-02` after W5 handback. Code tested at `778fd04b030faae7328d750e2df036028d0a4937`, tree `bf653a1f5ebd0d81c449653392d25f787b7c0935`. Provisional 072 SHA-256 `3eaebecf734a1fe2015ddf09dbe251a37acbf39e48e144c327fe1dc54f73bc12`, validator body MD5 `cd074a4d11567e3ec830256b230e815f`. Older fingerprints and transport limits below describe earlier runs.

The R02 UI_TR packet matched SHA-256 `c04be05f3deef5781fb7887bd2382fa9f9e3649ba4dd3ec792b26530e2f9123a`. Matched B07 C74 `0.11-part02-e10-design-candidate` and C190 `0.9-part02-e7-integrated-design-candidate` to UX and 07E36R by command, version and package. Checked 89 distinct source IDs, zero engineering IDs, 32 test types, 25 DoD clauses and 10 UX tests for applicability. C190 /33 `0.2-r2-fmc-readscopedprojection` remains subject to its broader hold. These runs cover only the released native synthetic producer and reader.

[Logs](../../reports/evidence/M009/freshness/) use the disposable copy procedure below. The [first run](../../reports/evidence/M009/freshness/red-final.log) at `ceb0344` exposed stale cursor acceptance and authority expiring during real waits. The [tie case](../../reports/evidence/M009/freshness/red-tie.log) at `76afeee` exposed ambiguous same-tenant event sequences. Both suites exited 1 before the respective fixes. [Consistency and restricted restore](../../reports/evidence/M009/freshness/consistency.log) then passed 19 checks including three setup steps and ten additional M009 cases. The following group statuses remain pinned for independent review.

| Requirement | Result and remaining work |
| --- | --- |
| MC04-TR002A-01 | PASS. Original eight checks retained. [Upgrade and reapplication](../../reports/evidence/M009/freshness/upgrade.log) preserved one COMPLETE, two PARTIAL and one UNKNOWN result and the 11-table digest. |
| -02-history | NOT_RUN as a group. Seven immutable guards rejected changes. An ambiguous latest watermark refused read, replay and new issuance without fallback or new receipt. Earlier valid replay survived. Independent review still needs the full stored artifact, provenance, typed subject, payload, digest, definition and receipt mismatch matrix. |
| -03 | NOT_RUN as a group. Actual waits crossed membership, grant and ancestor expiry. Revocation, tenant, actor, scope, cursor and copied context refusals passed. Review the live proof and copied-marker cases against the original acceptance. |
| -04-integration | NOT_RUN as a group. Visibility and rollback passed. Five snapshots, event and history hashes, private invoker, four forced-RLS tables, 686 validated FKs and zero effects survived restore. With the copied marker inactive, the restricted login received 55000 for read, replay and refresh. Corrupt-history discrimination on restore and independent permissions review remain open. [HW5, HW6, TR001, S1R](../../reports/evidence/M009/freshness/dependent.log) recorded 44 PASS and two existing NOT_RUN. |
| -05-gates | NOT_RUN as a group. [Case map](../../reports/evidence/M009/freshness/map.log) refused 23 invalid changes. [K-3 and configuration](../../reports/evidence/M009/freshness/governance.log) had zero ownership violations, H09 passed, 64 passes and 13 NOT_RUN. Lead retains shared patch integration, full Docker/provider tests and exact-head CI after independent review. |
| TR001-04-positive | HELD. Requires a reviewed BUSINESS/SITE publication path through 031/040/041 and 051. No substitute grant. |

Reproduce from the copy root with the prior commands below. Use `native.py k3 config` for the combined governance run and point `check_cases.py` at the new consistency log. Syntax, typecheck, [101 Node tests](../../reports/evidence/M009/freshness/npm.log) and [132 gate tests](../../reports/evidence/M009/freshness/gates.log) passed. Limit the Git environment override to the gate unittest command. An initial package self-test inherited that override and created a local fixture commit, which was excluded from delivery. Run `python3 -B tools/package_gate.py self-test` with the normal environment so its child repositories stay isolated. [471 cases passed](../../reports/evidence/M009/freshness/package.log).

**CODEX_LOCAL · partial** on `codex/g-tr-02` from `b03/held-work` at `b806c4f966846906dfa45f07263edcfd6077a8e9`. [Pinned acceptance and maintenance scope](../../design/mc04/TR-002A.md) · [decisions](../../reports/DECISIONS.md) · [status](../../reports/STATUS.md). This checkpoint covers ordinary synthetic reporting integrity only. It is local for MC04 review.

## Review surface

- Provisional [072](../../../../migrations/072_b03_tr002a_snapshot_integrity.sql) creates one private invoker, `rpt.qualified_source_snapshot(uuid,uuid,text,uuid,uuid) RETURNS jsonb`. The arguments are tenant, scope, projection key, snapshot and optional producer receipt. C/190 selects the latest row before calling it. C/74 passes the original receipt ID. Only the existing output and reason are returned.
- The helper is STABLE, with `search_path=pg_catalog`. Its initial EXECUTE privilege is confined to the existing definer and migration owner. No existing routine privileges, role assignments, policies or table permissions change. The helper body MD5 is `468f658cbe5f2cf5eb35e6933c046c95`. It references no G objects and needs no broader H09 exception.
- C/74 uses the existing scoped proof again after waiting for the idempotency key. Its new-snapshot writer from the cursor lock onward matches 069 byte for byte. C/190 preserves the request, marker, proof, admission and cursor checks. No historical DML, client evidence fields, new public endpoint, stock operation or simulation change.
- [The ordinary suite](../../../../tests/b03-tr002a-postgres.mjs) uses the HW5 positive setup with the B03 harness and its native synthetic publication path. It runs real C/74 and C/190 calls through the restricted login. Read-only reference checks call the private validator from the isolated fixture connection using actual rows. They do not alter stored evidence. The fixture-only mode in [upgrade.py](upgrade.py) emits a separate `tr002a_history_setup` result on 071.

## Reproduction and results

Run in a disposable copy with prepared dependencies and rootless PG 17.12. The [preflight](../../reports/evidence/TR-002A/preflight.log) ran once before edits. Apply HW3, HW4, HW5, HW6 and TR-001 in the [logged order](../../reports/evidence/TR-002A/prior.log). All 38 patches applied at zero fuzz. The 19 TR-001 checksums matched. Apply the local K-3 handoff in that copy.

```sh
git apply --check b03/held-work/handoff/TR-002A/governance-k3.patch
patch --batch --fuzz=0 -p1 < b03/held-work/handoff/TR-002A/governance-k3.patch
```

Both commands exited 0 on the reconstructed dependency stack and the result matched the tested governance file byte for byte. Only this patch is carried here. The shared governance file remains unchanged in the lane.

| Command from the copy root | Exit and measured result |
| --- | --- |
| `python3 -B b03/held-work/handoff/TR-001/native.py tr002a` on 071 before implementation | 1 [fail-first](../../reports/evidence/TR-002A/red.log). Existing outputs and historical replay passed. The missing helper produced 42883. |
| `python3 -B b03/held-work/handoff/TR-001/native.py tr002a k3` with the first handoff | 1 [K-3 finding](../../reports/evidence/TR-002A/k3-first.log). C/74 was first created in 069. HW5 has no earlier C/74 replacement to hand over. |
| `python3 -B b03/held-work/handoff/TR-001/native.py k3` with the corrected handoff | 0 [static and runtime ownership](../../reports/evidence/TR-002A/k3.log). Zero violations. Only C/190 and C/74 changed in 072. Both are listed for TR-002A. Only C/190 has an earlier HW5 replacement and needs an explicit handover. |
| `python3 -B b03/held-work/handoff/TR-001/native.py tr002a` through 072 | 0 [ordinary results](../../reports/evidence/TR-002A/ordinary.log). Five reporting checks and three setup checks passed. Four remaining groups recorded NOT_RUN. |
| `python3 -B b03/held-work/handoff/TR-002A/upgrade.py` | 0 [historical comparison](../../reports/evidence/TR-002A/history.log). All four stored outputs matched after 072. The SHA-256 over 11 tables was identical on 071, after upgrade and after reapplication. Zero of 686 FKs unvalidated. |
| `node --check tests/b03-tr002a-postgres.mjs`, `npm run typecheck` offline and `node --test --test-name-pattern='exact versioned envelope\|unknown version' tests/contracts.test.mjs` | 0 each [syntax, types and two contract tests](../../reports/evidence/TR-002A/checks.log). |

## Acceptance boundaries

- **MC04-TR002A-01** · COMPLETE, PARTIAL and UNKNOWN matched the native outputs, including null counts, original receipts, filter and snapshot hashes. Missing report and missing snapshot retained their separate UNKNOWN reasons. A revision switched the current report to a different metric. The replay kept its first output and watermark. The key used against a different report returned 23505 with no row changes.
- **-02** · Missing snapshot, mismatched key and missing or different receipt returned `55000 RPT_SOURCE_MANIFEST_UNQUALIFIED` with no row changes. These checks used input references. Altered stored history and refusal to fall back from an invalid newest row still require authorized review.
- **-03** · Ordinary historical replay passed. The full current-authority, post-wait interval, cursor and copied-marker cases remain pending. The fixture watermark used event sequence zero. A nonzero event history still needs coverage.
- **-04** · Four historical outputs, FK census and zero business effects verified. Concurrent operations, restricted restore, ACL/RLS behavior and full dependent suite regressions remain pending. Upgrade consistency alone does not establish restore behavior.
- **-05** · Local K-3 passed. Final runner and receipt gate integration, case map, H09 regression and the full test set remain pending. Do not use this partial result to relax an acceptance gate.

No hosted action, CI or provider verification. The full npm and PostgreSQL suites were outside this test scope. Lead retains the Docker/provider and exact-head CI gates. The prior scoped policy dependency and queued TR-002B/C, INV, TR-07 and TR-08 remain unchanged.

## MC06 M009 · CODEX_LOCAL · 14 December 2026

Original writer `CODEX-label-unknown-0009-g-tr-02`. [M009](https://github.com/mistybari99/CORE-10-ERP-DEV/blob/8f7464c9c57fc169092ad48fae9a4b143248f468/b03/held-work/design/mc04/GOAL.md) is in the live lane at `8f7464c9c57fc169092ad48fae9a4b143248f468`, GOAL blob `04ffd676aad727827200cb6f0fe752d90d5b4133`. This branch preserves the reviewed base `b806c4f966846906dfa45f07263edcfd6077a8e9`, head `1744d7c6a098c2c15f0a56567e1f685e793f25dd` and [review 6321155530](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/72#pullrequestreview-6321155530). Only GOAL changed on the lane. The same local checkout and remote writer matched, no conflicting task or review was found. Lead baton 4 and control baton 1 checked. This update adds test evidence and handoff patches only.

### Remaining acceptance

| Requirement | Evidence and boundary |
| --- | --- |
| MC04-TR002A-01 | PASS for the original examples. All eight original checks passed again. The earlier four-output upgrade and reapplication readback stays pinned above. |
| -02-history | NOT_RUN. The reference checks cover missing IDs, mismatched key and receipt. They do not establish rejection of inconsistent stored artifacts, tenant/scope, source, typed subject, receipt, digests, payload, filter, report, metric or watermark, or refusal of an invalid newest row with an older valid row. Those additional fault cases remain reserved for authorized review. |
| -03 | NOT_RUN. Same-actor replay passed. Outstanding are revoked/expired or different authority, tenant, cursor mismatch, grant/member/chain freshness after waits and copied-marker refusal on these APIs. No new permission or marker probes in this maintenance scope. The existing TR-001 copy test exercises a different path. |
| -04-integration | NOT_RUN as a group. M009-visibility observed an actual wait, the prior C190 result before commit, one new C74 receipt, exact replay, an unchanged previous receipt and the new C190 result after commit. Five snapshots, 11-table SHA-256, owners/ACL/RLS census, 0/686 unvalidated FKs and zero effects matched a fresh restore. Restricted reporting behavior after restore and unqualified-history rejection still need authorized evidence. |
| -05-gates | NOT_RUN as a group. The 072 K-3 result, H09, runner order and exact case and re-entry maps are measured locally. Remaining are completed mandatory cases, Lead integration of handoffs and the actual full Docker/provider run, independent exact-head review and CI. No broad H09 exception or acceptance waiver. |
| MC04-TR001-04-positive | HELD / NOT_RUN. A qualified BUSINESS/SITE policy version through a reviewed 031/040/041 and 051 publication path is needed before exercising the T317 current, historical, future, successor, bounds and conflict cases. No synthetic grant substitution. |

Canonical readback `1d9cd58bf6930016e1ebe02d8f5afa099c9a3992`, `governance/B04.json` C029#B04-part, confirms synthetic admission and the writer-local TR07/08 hold. The accepted producer is canonical 081, provisional 069, C74 `mc04.rpt-source-manifest.synthetic.r1` and C190 read of T366 with T363–365. The validator remains provisional 072 SHA-256 `5587817f3a7aef4b1eef523b9690ab031613b939846f5ac8203827292d11e888`. The R02 archive metadata matches `a5fc3760e48daab7a69b7c4b2188243049e110455884518d989f2f5536fc7244` and the repository pins selection `8f0e3d24c3e3dc5ad2e861f62dc806a12f127ae40e4d1033f252fe88a7f7012c`. Direct selected 06 feature/test, UX, engineering and 25 DoD reconciliation remains open. The 58,141,930-byte archive exceeds the 32 MiB transfer limit and the download returned HTTP 403 twice. No new product contract, UI or release is inferred.

### Reproduction

[Evidence directory](../../reports/evidence/M009). In a disposable copy with prepared dependencies run `python3 -B b03/held-work/reports/evidence/M009/preflight.py` (0) and reconstruct the stack above (38 ordered patches, 19 hashes and the prior TR-002A governance patch). Apply the three additional TR-002A patches `b02-fixture`, `b02-gates` and `tests-postgres` with the same zero-fuzz procedure. Only Lead integrates shared changes.

| Command or comparison | Log and exit |
| --- | --- |
| `python3 -B b03/held-work/handoff/TR-002A/consistency.py` | `missing.log` 1 on the original suite because it lacked the new visibility case. `consistency.log` 0 after adding that case. The first failure demonstrates a test gap. |
| `python3 -B b03/held-work/handoff/TR-001/native.py hw5 hw6 tr001 s1r` | `s1r.log` 0. Respectively 10, 10, 13 plus 1 restore, and 10 passes. TR001 positive and S1R R-NOT-RUN stay pending. Expected denial messages are from unchanged existing suites. |
| `python3 -B b03/held-work/handoff/TR-001/native.py config` | `config.log` 0, including H09. 64 passed, 13 NOT_RUN. |
| `npm run typecheck` and `npm test` offline | `typecheck.log` and `test.log` 0, 101 Node tests passed. |
| `GIT_DIR=<source>/.git GIT_WORK_TREE="$PWD" python3 -B -m unittest tests.test_b02_gates` | `gates.log` 1 before the three patches. The valid fixture omitted 072. `gates-fixed.log` 0 after, 132 passed. |
| `python3 -B b03/held-work/handoff/TR-002A/check_cases.py b03/held-work/reports/evidence/M009/consistency.log` | `map.log` 0. Checked runner, exact outcomes and 12 rejected fixture changes across all four pending groups. |

Acceptance remains held. Preserve the prior ordinary and upgrade logs. The handoff fixture is unit-test input only. The next independent preparation is M010. No TR-002B/C, T207 writer, hosted operation, canonical edit or merge.
