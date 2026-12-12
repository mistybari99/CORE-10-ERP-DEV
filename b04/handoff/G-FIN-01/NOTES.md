# G-FIN-01 lane handoff

Base `084f5b28b7df44ced1f56ea8618dd3f3acb0d8c2`. CODEX_LOCAL, synthetic only.
[Stage A](../../design/mc04/B04-000R.md) and [Stage B](../../design/mc04/B04-D33-TRE.md)
are the two released sections of the immutable [goal](../../design/mc04/GOAL.md).

Apply the existing S1 through S12 handoff patches in numeric order, each in
filename order. Then apply `b02-fixture.patch` and `governance-k3.patch`
here. The [runner](../../codex-local/README.md) applies all of these to
private copies. The fixture is an input to the existing gate tests. Actual
local results are in [G-FIN-01 evidence](../../reports/G-FIN-01/).

| Provisional migration | K-3 slice | Only replacement | Existing contract |
| --- | --- | --- | --- |
| 079 | B04-000R | `api.define_fiscal_period` | 067 reviewed D-36 request, 052 adoption, 050/051 current entity scope |
| 080 | B04-D33-TRE | `api.release_commitment` | 077 event and hash, RELEASE slot ordinal corrected to n |
| 081 | B04-000R-R1 | `api.define_fiscal_period` | PR #65 review of 079, same D-36 wire and 052 adoption |

081 transfers K-3 replacement ownership for `api.define_fiscal_period` from
B04-000R to B04-000R-R1. The two earlier replacements stay in place.
There is no change to the 058 guard handover,
the 077 immediate receipt trigger, receipt CHECK branches, K-1 or K-5.
No new table or FK. The Lead assigns final numbers.

## MC04_CORRECTION

- 079 requires the reviewed scope on the current entity chain and a current
  explicit grant at that leaf on apply and replay. A root approval without
  that grant will fail. Only synthetic fixture grants were added.
- 080 keeps native receipts append-only. A partial unique index enforces
  one native receipt per tenant and occurrence. Three initially deferred
  triggers serialize validation for the occurrence, restore the tenant
  context for forced RLS and verify the final slot set, reciprocal bindings,
  origin, approved ISSUE basis, event and hashes. No client EXECUTE.
- ISSUE uses the approved decimal text and zero before. RELEASE uses the
  stored eight-place remaining amount and zero after. Existing RELEASE
  records retain slot ordinal 1 even where the native event ordinal is 2.
  The forward writer aligns future slots. The migration never rewrites
  previous data or hashes. See `upgrade.log` for the populated replay proof.
- 081 checks the reviewed scope, exact ENTITY and membership against the live
  clock after the idempotency wait, after acquiring both period locks and
  after 052 adoption. It takes the INSERT table lock before checking for
  overlap. A failed final proof aborts the entire statement. The new
  `fin._prove_fiscal_period_authority` is a private invoker helper.
  `MC04-CL-R03-expiry` must pass in S1. See `expiry-locks-red.log`,
  `expiry.log` and `expiry-repeat.log`. The populated 079 → 080 → 081
  upgrade and replay check is in `expiry-upgrade.log`.
- The S11 suite uses disposable fault-injection triggers with the ordinary
  restricted writer. Existing checks stay enabled, and the probes are
  removed before dump and restore. The late-pair case exercises real COMMIT.
  Cross-check W-08–W-15 with MC04-D33-01–05 and the B01/B02 regressions.

Existing F-09, T-06, FIN_JOURNAL, other effect kinds and actual-spend
consumption remain held. S1-W2 requires a new release. Draft PR #65 targets
`b04/workspace`. MC04 checks the exact revision. Lead retains
canonical integration, full Docker/provider checks and CI.
