# TR-001 · G-TR-01 · scope and authority freshness

**CODEX_LOCAL** on `b03/held-work` base `06e9542542a645bdc1424b4f6d65d95d1707e412`. [Release](../../design/mc04/TR-001.md) · [decisions and held parent](../../reports/DECISIONS.md) · [status](../../reports/STATUS.md). Synthetic data only. One local change for stages A and B. Provisional migration 071 follows HW6.

## Review and integration

Use a disposable copy of this lane head with prepared dependencies. Apply HW3, HW4, HW5 and HW6 in the [prior handover order](../../reports/STATUS.md). The [stack transcript](../../reports/evidence/TR-001/stack.log) lists every invocation from the clean base and the SHA-256 of each TR-001 patch and resulting file. After HW6, run from the copy's root with a shell that stops on error.

```sh
set -eu
for name in governance-k3 tests-postgres b02-gates ci-allowlist b02-fixture b02-configuration-engine b03-hw3 b03-hw6
do
  file="b03/held-work/handoff/TR-001/$name.patch"
  git apply --check "$file"
  patch --batch --fuzz=0 -p1 < "$file"
done
```

| Handoff | Delta for Lead review |
| --- | --- |
| `governance-k3` | Add 071 TR-001. Hand over exactly `api.create_impact_preview` and `api.enable_tracking` from HW6. Keep the preceding HW3 → HW6 history for C/8. |
| `tests-postgres` | Add the native Node suite, owner-preserving restricted restore, row census and `--restored` case. Retain provider checks. |
| `b02-gates` and `b02-fixture` | Add `b03_tr001_postgres`, exact case map and one documented re-entry, plus K-3. Preserve 0/686 foreign keys. The fixture is a test input. |
| `ci-allowlist` | Add only the new migration and Node suite to the existing list. |
| `b02-configuration-engine` | H09 flagged the new T317 reader. Pin its exact signature, source MD5, search path, volatility, invoker status and privileges. |
| `b03-hw3` | HW3-R04 used a definition artifact as a placeholder. 071 rejected it with `40001`. Use real C/78 and C/300 for eligible COMPLETE cases. Preserve the negative fixtures. |
| `b03-hw6` | Both HW6-05 writers received `55000` for unknown SERIAL_CONC. Use 069 SERIAL for the same race and mismatch assertions. TR-001-05 explicitly refuses SERIAL_CONC with REQUIRED. G03_39 is unchanged. |

## Commands and actual outcomes

[Rootless preflight](../../reports/evidence/TR-001/preflight.log) ran once before edits, exit 0. The prepared binary directory came from `$HOME/.core10/pg17-bin`. [native.py](native.py) runs targeted tests with a clean environment, private sockets and separate non-root clusters. It imports `tools/migrate.py` and the existing K-3 check, applies numbered migrations and invokes the named Node suites as `local <socket> <db>`. A TR-001 run repeats migration application, dumps WITH owners, restores and probes the copy. The logged psql failures during restricted-role probes are expected denials.

Commands below ran at the roots of disposable copies. `../native.py` was the early scratch version before final case-map and version checks. Stage A used the tested mirror. Stage B and dependent PG runs used another archive rebuilt with the complete ordered patch stack. The npm commands used prepared modules, `npm_config_offline=true`, a temporary npm cache and `PYTHONDONTWRITEBYTECODE=1`. No dependencies were installed.

| Check and exact command | Exit and observation | Output |
| --- | --- | --- |
| `bash ../prior.sh`, then `python3 -B ../native.py hw6 hw3` | 0, 0 through 070 | [Patches](../../reports/evidence/TR-001/prior.log), [baseline](../../reports/evidence/TR-001/baseline.log) |
| `python3 -B ../native.py tr001` through 070 before the fix | 1 as expected. Missing helpers, unpinned and membership-stale previews wrote versions, unknown REQUIRED wrote a version. | [Fail-first](../../reports/evidence/TR-001/red.log) |
| `python3 -B ../native.py tr001 hw6 hw3 config` with 071 | 1, HW6-05, HW3-R04 and H09 exposed the three fixture assumptions above. | [Failed-case extract](../../reports/evidence/TR-001/regression-red.log) |
| `python3 -B b03/held-work/handoff/TR-001/native.py tr001` | 0, stage A, 14 PASS and one NOT_RUN including setup and restore | [Stage A](../../reports/evidence/TR-001/stage-A.log) |
| `bash ../prior.sh` and `bash ../verify.sh` | 0, 0. Zero fuzz, eight TR-001 checks and byte comparisons, runner syntax and allow-list probes passed. | [Rebuild](../../reports/evidence/TR-001/stack.log) |
| `python3 -B b03/held-work/handoff/TR-001/native.py hw4 hw5 hw6 tr001` | 0, stage B. HW4 11 PASS, HW5 10 PASS, HW6 10 PASS, TR-001 14 PASS and one NOT_RUN. | [Stage B, separate receipts](../../reports/evidence/TR-001/stage-B.log) |
| `python3 -B b03/held-work/handoff/TR-001/native.py k3 hw3 config` | 0, static and runtime K-3 through 071, zero violations. HW3 12 PASS. Configuration P 53 and H 11 passed, N 13 existing NOT_RUN, zero failures. | [Dependencies](../../reports/evidence/TR-001/dependent.log) |
| `npm run typecheck`, `npm test`, `python3 tools/package_gate.py self-test` | 0 each. 101 npm passes, zero skips or failures. 471 package-gate cases, zero failures. | [Checks](../../reports/evidence/TR-001/checks.log) |
| `GIT_DIR=/workspace/CORE-10-ERP-DEV/.git GIT_WORK_TREE=$PWD python3 -B -m unittest tests.test_b02_gates` | 0, 132 OK in the patched mirror with the unchanged committed support register at the starting base | [Gate tests](../../reports/evidence/TR-001/gates.log) |
| `python3 -B - < ../receipt_check.py` | 0, measured maps match gates and fixture. Five mutated receipts rejected. All eight final test clusters stopped and removed. | [Exact script and output](../../reports/evidence/TR-001/crosscheck.log) |

## Acceptance observed in both stages

- **MC04-TR001-01 and -03** · Native 050/051 SITE → BUSINESS → ENTITY → TENANT. Repeat and time-zone stability, foreign tenant exclusion, ancestor grants, DENY, revocation, expiry and membership revision with unchanged leaf epoch. No inherited ALLOW. A replay observed waiting behind revocation returned `42501`. Actor and payload mismatches refused.
- **-02** · Genuine 070 rows were produced in the disposable DB using the two original function definitions. Both current definitions were restored and checked before assertions. Missing pin, changed membership and time-only expiry returned `40001 tracking_preview_stale` without writes. Authorized legacy replay preserved its receipt. Fresh commit succeeded once. Root commits demonstrate compatibility only.
- **-04** · Native scoped C/78 runs and negative reader probes passed. Same-scope policy publication is HELD as detailed in [DECISIONS](../../reports/DECISIONS.md). `MC04-TR001-04-positive` remains NOT_RUN. No positive T317 read or below-root commit claim.
- **-05 and -06** · Missing and copied markers failed closed. Unsupported selectors stayed held. Mandatory downgrades failed. The rollback left no rows. Two concurrent commits produced one version and control rows only. A paused ancestor closed the chain and yielded a NULL fingerprint. Restore preserved owners, ACLs, policies and tracking, authority and receipt data. Unvalidated/total FKs `0/686`. Committed receipts, slots, bindings and consumption `0/0/0/0`.
- **Stage B** · Original G03_39 stayed PARTIAL with two comparable, one changed, one unknown, changed share 1/2 and zero native effects.

## Review boundary and next dependency

Owner creates one PR from the scoped head to `b03/held-work` only, then requests MC04 CHECK of the exact head, base, evidence and diff. Owner merges only after approval. Lead owns renumbering, integration, pinned Docker and GoTrue provider tests, independent review and exact-head CI. These remain DEFERRED_TO_LEAD. The PG-only run cannot exercise the provider containers used by `tests/provider_session.py`.

HW6 still accepts caller-supplied synthetic `model_input`. The authority digest does not bind that input or coverage to the current native RPT source, manifest, policy and version. TR-002 needs a released binding contract. TR-07 still needs the actual admitted INV T207 consumer. E2 remains queued and Lead TR-08 open. No inventory activation, source-derived readiness, operational release or package exit.
