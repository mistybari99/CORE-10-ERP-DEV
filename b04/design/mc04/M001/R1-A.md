# M001 · R1-A · exact contract for independent review

**CODEX_LOCAL · private PostgreSQL candidate. Native C46/C47 writers HELD.** Base
`02eb24c291632ae66c70564883e0e4d9251cc92f`, B04. The [MC06 ruling](https://docs.google.com/document/d/1iGYXCOF0vpUVEEZgSmyLAVmb4-O35uCuKnyRlpvsDGA/edit)
selects 041 plus 056. The following version labels and fixture projections
are proposals. No new registry, identity, eligibility grant or permission.
The correction continues reviewed commit `05f11ccb548a57184604b5f8f3c0bedb02a45f7f`.
Live B04 `6e17799c21d8f666de0a49dcbb9551e436e1e3ae` changed only the lane GOAL since this base.

## Closed C46 proposal

| Boundary | Exact accepted fields |
| --- | --- |
| First creation intent | entity_id, period_id, lines, evidence_ids |
| Each line | line_key, account_id, debit_base, credit_base, transaction_amount, currency, fx_rate |
| Proposed create result | request_id, stage_id, posting_basis_digest |
| Apply PostJournal 0.15-e14-design | create target plus posting_basis_id equal to request_id and posting_basis_digest |
| Original domain result | journal_id, line_ids only. POSTED is journal state. A committed outer receipt requires actual effects. |

The original optional review_id and dimension_ref branches are closed.
Never drop supplied fields. Bind subject and actor from the session.
Require 2–1000 ordered lines with distinct keys matching `^[A-Za-z0-9_.:/-]{1,160}$`, real
account IDs, same-entity open period and explicit manual eligibility
at each account version. Keep numeric(38,8) base and numeric(38,12)
transaction/rate. One strictly positive side, entity currency at 1,
transaction amount equal to that side. Total debit equals total credit.
Compare 041/056 canonical debit text with at most 18 whole and six
fractional digits after exact summation. No leading zeroes, rounding, exponent or sign.
Require UUID references and at most 1000 unique evidence IDs. The narrow
source resolver requires one exact document. XTS is a test fixture only.

[Golden projection](target.json) preserves the 1339-byte proposal-1 fixture.
Use 038 api._payload_hash on jsonb, UTF-8 PostgreSQL text without the
file's closing LF. The [digest](target.sha256) covers the server's
immutable tenant/scope/actor/action/version, creation key, source revision,
entity, period, chart, book, policy, settings, assignment, evidence IDs
and provenance digests, normalized ordered lines with account versions
and ordinals, route, currency and amount. The fixture's source, policy,
eligibility and digest inputs are symbols. Real source links must resolve
all applicable definition, book, policy and evidence revisions. Missing
or unsupported dependencies deny. Never hash the future request ID,
review outcome, client digest or apply key into the creation target.
Historical /73 includes the future basis ID and digest and remains unchanged.
The distinct `M001-proposal-2` server projection in [candidate.sql](candidate.sql)
binds the actual origin, source receipt, scope, settings, account versions
and rule revisions. Only the server constructs this projection.

## Ownership and transaction

* POL owns approval, FIN owns the immutable intent summary and journal.
  Bind the summary to the actual same-tenant request and single-use
  economic origin. Keep the source, exact projection, digest and initial
  receipt immutable. Under existing scope and key serialization, replay
  the same origin/key/target only under fresh read authority. Conflict on
  changed target or another key for that origin. Distinct qualified origins
  can carry identical amounts.
* [041](../../../../migrations/041_policy_derived_quorum.sql) takes
  amount, currency and effect_digest from its caller. It does not prove
  a typed FIN source. The narrow ingress must derive them and call
  [036](../../../../migrations/036_authority_isolation_withdrawal_and_review_writers.sql)
  api._open_request with the current policy, qualified independent quorum,
  expiry, route and exact payload. Commit request, stage, receipt,
  authority/audit and immutable link together.
* Apply under current authority. After idempotency and origin resolution,
  lock fiscal entity/period, chart and accounts in stable order, evidence,
  source and approval. Re-prove scope, actor, cap, reviewer authority,
  current policy, expiry, posting eligibility and digest after waits and
  immediately before effects. Missing reviewer revalidation and cap support
  block admission. [035](../../../../migrations/035_policy_lifecycle_and_enforcement.sql)
  requires APPROVED and textual equality. [056](../../../../migrations/056_effect_basis_hold.sql)
  inserts one enforcement under UNIQUE (tenant_id, approval_request_id).
  [052](../../../../migrations/052_request_lifecycle.sql) would consume
  the intent, set ADOPTED and emit a second receipt. It cannot precede 056.
* In one atomic apply transaction write the one-use enforcement, original
  occurrence, actual 067 journal and lines, reciprocal 058 slot and
  binding, exact result, audit and one COMMITTED receipt. Any failed
  final check rolls everything back. Lead owns G2A across all insert
  paths and historical TRE proofs. Preserve prior hashes, grants and K-3.

## Ordinary C47 proposal

ReverseJournal 0.15-e14-design takes only journal_id, reason (1–4000),
correction_period_id, evidence_ids. Result reversal_journal_id. Use
M001-reverse-1, branch ordinary. Resolve exactly one independent approved
target under current authority by original journal, version, receipt,
slot, immutable lines, reason, evidence and current open correction
period. Bind a fresh request. Zero or multiple candidates deny. No reuse
of the posting approval or FC11 /81. Require an unreversed original with
no dependent effects. Swap the two base sides, retain historical account,
positive amount, currency and rate, and bind one inverse to the original
slot and journal. Reject reversal of a reversal and races. 067 exposes
journal_id without the full C46 line_ids or C47-specific result. The
mapping needs review before activation.

## Evidence and re-entry

The [source readback](source.log) records all 17 verified hashes, exact
06, UX and 07E36R identities, acceptance rows and DoD applicability.
Run the commands at the start of each log from the repository root.

| Check | Fail first | Local result |
| --- | --- | --- |
| Original and corrected intent, approval and reversal | [grammar](correction-red.log), [review](review-red.log) | [14 tests and unchanged digest](correction.log) |
| Private SQL on 001–082 | [create](postgres-red.log), [inverse](reversal-red.log), [lookup](review-pg-red.log) | [25 C46 and 13 C47 denials, exact inverse, ACL, holds and restore](postgres.log) |
| Existing S1 and B02 basis | | [Passed, F-09 NOT_RUN](regression.log) |
| Typecheck and Node | | [101 passed](node.log) |

The PostgreSQL test installs a private schema extension in a disposable
database. All four new tables have forced RLS and no client writer.
011 only admits quarantined artifacts. 049 grants no artifact verdict.
No eligible account producer or qualified origin is installed. No positive
041 request, 056 enforcement, journal or reversal ran. Current reviewer
checks reject unresolved caps. The inverse calculation and guarded original
lookup supply inputs for a distinct C47 review. The Python scenarios supply
review facts and a clock. Real policy and linked dependency races remain open.

[FWD-0001](https://docs.google.com/document/d/1sR5ZmWHbEIPlsU7eYXHe0dNYLpzVCvazq_-plogbIEA/edit)
traces 06 SHA-256 `3b2ed933eaba2538ca01ea05d1fbbd48b653e13fc4f48ba2981d71c1ee928290`
and CP0025 `e2870d327e21eb36c239ed6eddb948ea5ccb1ff844522f4bda01b765cd4c5897`.
C46 /46 and /73 use P03-REQ-R004/008/044/052/054, S05C-0008/0308/0319/0322/0323/0333/0352/0359,
CFG-04/24/25/61. C47 /47 uses P03-REQ-R044/045/056/057/060/117/127,
S05C-0024/0219/0329/0337/0344/0362, CFG-24/61.

[FWD-0008 §§4–5](https://docs.google.com/document/d/1NSvHEAItrzZ_QSpUc_6k0fem2bl9HoEZEj0imNhfYP4/edit)
M01–04 map to target, golden, replay and strict lines. M05–07 map to
the review, expiry, reuse and digest cases, with real waits, concurrency
and 056 conflicts still required. M08/M10/M11 use M002's separate
detached final-set and actual TRE regressions. M09 maps to the inverse.
M12 remains open. Independent review must confirm exact source and book
eligibility, scoped capped grants, current reviewer roles, the reversal
issuer, dependent effects and the immutable result and line mapping.
Q06 merged separately in #81. L1–L3, Q07, G2A and Lead integration remain
required. Nothing here changes historical migrations or public routes.
