# G05 HEADROOM · Treasury expiry after waits

**CODEX_LOCAL · W1 B04 · frozen for independent review**

- Claim `CODEX-label-unknown-0008-g-fin-03` on `codex/g05-headroom`. Writing ceases with this hand-back.
- [GOAL, G05 HEADROOM](../GOAL.md#begin-mc06-full-erp-grouped-backlog--active-owner-0910-14-dec-2026) at B04 base `6e17799c21d8f666de0a49dcbb9551e436e1e3ae`.
- [Code and evidence](https://github.com/mistybari99/CORE-10-ERP-DEV/commit/f5c829f89a0e4a80fc7c920fee0003b7552d3f59) `f5c829f89a0e4a80fc7c920fee0003b7552d3f59`.
- Q07 source `0f30423eb0bd4c054341623d7db57eac78028a16`. Local installation covers B04 001–082 and the exact Q07 migration 100 writer definitions. Full canonical installation remains with Lead.
- [R02 pins and assignments](source.log) cover C56 ReserveHeadroom and C58 ReleaseCommitment, exact 07E36R wires, four original C56 acceptance sources, P03-ENG-09 and applicable UX, test and DoD mappings. The budget producer is reused. Other G05 actions are unchanged.

## Contract and correction

A fresh ISSUE needs a future deadline, current scoped authority, an active synthetic marker and the exact approved request. RELEASE needs current authority and an open balance. An authorized replay returns its original receipt and effect slot, even after the reservation deadline. Elapsed time alone neither renews the reservation nor releases or spends funds.

[Writer changes](forward.patch) use the [private guards](guards.sql) after waits, around enforcement, before return and on newly inserted ISSUE or RELEASE events at deferred constraint time. They reuse 051 authority and check wall-clock root membership. Expiry rolls back the transaction including enforcement, receipt, binding and audit. The commit tests exercise initially deferred constraints. Forcing constraints immediate can move that check earlier and is outside this proof.

## Reproduction

Use the prepared rootless PG 17.12 and Node dependencies at the repository root. Supply a read-only directory `../q07` containing `migrations/100_b04_tre_marker_guard.sql` and `tests/b04-s11-postgres.mjs` from the Q07 commit above. [run.py](run.py) checks their SHA-256 hashes and uses the existing private lane harness. The patch applies only to a disposable copy.

```sh
python3 -B b04/design/mc04/G05-HEADROOM/run.py ../q07 --baseline
python3 -B b04/design/mc04/G05-HEADROOM/run.py ../q07
python3 -B b04/design/mc04/G05-HEADROOM/run.py ../q07 --purchase
python3 -B b04/design/mc04/G05-HEADROOM/run.py ../q07 --emit | sha256sum
```

The baseline should fail. Both green runs use forward SQL SHA-256 `026c3e94afc76b4cbd67c1a46d87993a4173fb6a333e9b26242d8ad5a476a5a3`. The last command renders and hashes SQL without installing it.

## Evidence

| Check | Result |
| --- | --- |
| [Rootless preflight](preflight.log) | 17.12 on a private socket, TCP disabled, query 21, clean shutdown |
| [First failure](red.log) and [delayed commit](commit-red.log) | Eight lock and replay failures, then ten including both delayed commits |
| [S11](verified.log) and [cases](expiry.mjs) | 37 passed including 11 G05 cases, five D33 cases and FIN-M1B-TRE-01. No durable changes on refusal. Fresh approval and authorized retry succeeded. T-06 remains NOT_RUN. |
| [Original S7MD and B02](lane.log) | Six purchase cases and effect basis passed on the unchanged lane |
| [Version difference](purchase-red.log) and [Q07 S7MD](purchase-q07.log) | All six passed with the [Q07 marker assertion](purchase-q07.mjs) in a private copy. Q07 rejects before purpose lookup. The purpose stayed hidden and the refusal wrote nothing. |
| Restore in both candidate runs | Equal owners, ACL, RLS, policies, triggers and rows. All 1,394 foreign keys validated. Client execution of both guards denied. |
| [Node](node.log), [runner](runner.log), [historical K-3](k3.log) | Typecheck and 101 Node tests passed. Four runner and 132 existing K-3 checks passed. |

## Hand-back and retained gates

Independent nonauthor review of this exact delivery comes next. Lead retains the forward migration, K-3 registration and full Docker, provider and CI checks. Review the two existing API writers, invoker `tre._require_current_headroom`, definer `api._check_current_commitment` and initially deferred `final_current_commitment` on `tre.commitment_event`. Both helpers are owned by `c10_definer`. Preserve historical migrations, writer ACLs, D33 and shared tests. No new permission, self-acceptance or release.

T-06 still requires FIN/PAY actual-spend receipts, B07 dependencies, C299 bank evidence and R6 for a live schedule. CONSUME and automatic EXPIRE stay held. P03-T17, T19, T20 and T27 were not exercised here. This change adds no override, recommendation, simulation, automation or UI. Broader UX and package acceptance remain open. No canonical, hosted or real-money action.
