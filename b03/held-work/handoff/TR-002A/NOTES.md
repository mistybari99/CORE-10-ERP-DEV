# G-TR-02A · TR-002A · local review handoff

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
