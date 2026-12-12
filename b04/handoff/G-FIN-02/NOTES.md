# G-FIN-02 · B04-S7-MD1 handoff

CODEX_LOCAL on `b04/workspace` base `d30288c571bee39fe4e697f3767b333371462ce9`.
[Stage A](../../design/mc04/B04-S7-MD1.md) is the only release. See
[D-40](../../DECISIONS.md), [status](../../reports/STATUS.md) and
[author checks](../../reports/G-FIN-02/). Lead assigns final migration numbers.

## Integration order

Apply S1 through S12 in numeric order, then G-FIN-01, then this directory.
Apply each directory in filename order with `patch --batch --forward --fuzz=0 -p1`.
The [native runner](../../codex-local/README.md) does this on private copies.
The shared files in the lane stay at the reviewed base.

| Patch | Intended change |
| --- | --- |
| `b02-fixture.patch` | Add 082 to K-3 with no replacements. Pin both restore counts to 0 unvalidated of 1,394. This is test input. |
| `b02-gates-fk-pin.patch` | Keep the exact restore assertion with 15 additional validated FKs. |
| `ci-allowlist.patch` | Add only the provisional migration, new suite, S7 design and shared storage test library paths. Lead reconciles with earlier integration allowlists. |
| `governance-k3.patch` | Register 082 as B04-S7-MD1. Keep previous handovers. |
| `s7-source.patch` | Overlay the 073 S7 design after generation. Update the header, add two tables and map all three to the new writer. Keep the 073 commands and their holds. |
| `storage-sources.patch` | Register the two new support tables, their source lines, decision, writer and checks. Recheck those lines if renumbering. |
| `storage-suite.patch` | Check the successor at its own K-1/K-5 migration. Original entries still use the slice migration. |
| `tests-postgres.patch` | Run `b04-s7md-postgres.mjs` on its own database and require PASS on MC04-S7MD-01 through 05 and MC04-FIN02-R01. Preserve existing suites, provider and re-entry checks. |

## FROM_MASTER

073 refused every request row. C203 and the original wire stay held.
038/042 provide site lifecycle, 050/051 provide hierarchy and scoped proof,
061/062 provide units and registered items, and 058 provides the recorded
receipt. Existing 077 can resolve a visible purchase request as a purpose
only under its own separately authorized command. This writer never calls
that command or creates an approval, commitment, reserve or economic effect.

## MC04-FIN02-R01 · Purchase request as a Treasury purpose

See the [review](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/66#pullrequestreview-6316208124)
and [combined native regression](../../reports/G-FIN-02/r01-native.log).
The S7MD test uses the request from MC04-S7MD-01. It routes the existing
S11 PublishBudget and ReserveHeadroom policies before pinning the test key.
Only a separate synthetic Treasury actor receives these grants. The
requester's SITE permission cannot authorize a reservation. The digest
binds the entity, envelope, amount, currency, purpose and expiry.

077 resolves a new reservation against a marker-visible request in the
same tenant and entity. Its reviewed ISSUE has its own occurrence, receipt,
enforcement and bound slot. The original request stays REQUESTED and its
receipt stays RECORDED with no effect references. The suite checks both
replays and the existing RFQ and purchase order holds. The restore census
now includes the budget, approval requests, review decisions and enforcement.
All changes are confined to tests, the lane runner, handoff and records.

**For MC04/Lead review.** With the marker inactive after an ISSUE,
[a separate probe](../../reports/G-FIN-02/r01-marker-history.log) found
that a new Treasury key and replay of the purchase request both failed.
The authorized Treasury actor could retrieve the existing reservation with
the original key and payload. Only an authority decision was added.
077 lines 958–971 return the prior receipt before purpose resolution on
lines 980–987. Whether that historical result should also require a live
marker is a consumer decision for MC04/Lead. No 077 change or extension
of authority is included here.

## MC04_CORRECTION · MC04-PUR-DEMAND-r1

- Provisional 082 registers `RecordPurchaseRequestSynthetic` in K-1 as
  NONMONETARY, SUPPORTED, without an owner default, and K-5 as MANDATORY.
  Only the bound writer role receives the API entry point. No user grants.
- Resolve SITE from the tenant, entity and site. Take the shared barrier,
  hierarchy, lifecycle, request key and write locks in order. Recheck the
  live marker, admission, membership, intervals, site and association,
  exact grant, ancestor denials and delegation before disclosure, after
  waits, before writing, at return and in the deferred constraint.
- Match the original RegisterItem occurrence, receipt and result for ACTIVE
  GOODS in the exact live base unit. Reject quantities exceeding unit
  precision before casting. Store the original offset spelling for the
  digest. Compare the deadline with the first server request time only.
- A typed demand binds the decision, occurrence and receipt. A header can
  name only that demand. Unique, bounded positions and a deferred ordered
  payload check seal the lines. The same check proves audit, receipt and
  result hashes. A partial unique index limits this action to one receipt
  per tenant and occurrence. No existing receipt version or hash changes.
  The three PUR tables enforce append-only access and forced RLS.

## HELD and re-entry

The original request still needs reviewed native forward-source contracts
for `rpt.demand_proposal`, `com.customer_order`, `mfg.work_order` and
`job.project`. All four are physically rejected here. SERVICE and other
kinds need explicit catalog qualification under a successor contract.
Variants, conversions and lots need their own native lineage, precision
and eligibility proofs. GOODS alone conveys no inventory or tracking
eligibility. Stock waits for actual TR-D/TR08 and its released writers.

S7 T-06 retains its original purchasing, matching, evidence and posting
conditions. Price, supplier, RFQ, PO, receipt into stock and payment stay
outside this command. S1-W2 still needs FWD-0001 G2/G3 approval basis,
lineage, evidence and FX review. All R1–R7 holds continue. Next is MC04
CHECK on the exact lane PR. Canonical admission, full pinned Docker/provider
checks and exact-head CI remain DEFERRED_TO_LEAD.
