# M003 · initial supplier qualification and purchase prerequisites

**CODEX_LOCAL · isolated MC06 E candidate. Native writes HELD.**

This continues the A prerequisite from the [PR #80 review](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/80#pullrequestreview-6325003648).
B04 base `6e17799c21d8f666de0a49dcbb9551e436e1e3ae`.
[Source readback](source.log) pins the FIN packet, 16 original files, exact
command, UX and acceptance matches including S05C-0210 and S05C-0211,
and the CP0024-r2 successors. All 25 DoD rows remain subject to runtime acceptance.

## Implemented boundaries

* **C134** — [qualification.sql](qualification.sql) checks the exact /35
  intent `supplier_id, scope_id, qualification, valid_to, evidence_id`.
  Apply adds only `review_id`. The initial nonmonetary decision requires
  current scoped party and role, no conflicting current qualification,
  a linked source receipt, bytes, SHA-256, version, actual time and an
  independent unused decision. The private table binds the tenant, artifact,
  role, source, definition and request. No grants or public route.
* **C132** — [purchase.py](purchase.py) checks the D35-5 proposed RFQ
  variant for one qualified supplier. The approved request line, item,
  unit, quantity, price cap, currency and deadline stay linked. Current
  restrictions deny. A superseded qualification cannot reactivate on expiry.
* **C133** — the published invitation and document must match the reviewed
  source. Each price and quantity maps to its original request line.
  The monetary basis uses exact extension and summation. There is no client
  review ID. Actual 041/056 and current independent review remain required.
* **C23** — only the selected CP0024-r2 stock projection is exercised.
  The method, offer, delivery, document, invitation and commitment are
  bound separately from the wire. A different source with the same amount
  denies. The test checks live remaining headroom without reserving or spending.

These Python checks operate on synthetic server facts. Their comparison
hashes do not issue approvals. The two proposed document pairs
`SUPPLIER_QUALIFICATION_DOCUMENT/PARTY` and `SUPPLIER_QUOTE_DOCUMENT/RFQ`
are absent under those names in the inspected effective members.
011 cannot issue either pair. The SQL lookup fails closed until an
independently approved issuer mandate, typed definition, evidence verdict,
qualification rule and current reviewer resolver exist. No C299 writer,
fixture parent, native qualification, RFQ, quote or order was added.
C24 first receipt belongs to M004 and requires an approved purchase line.

## Reproduction

Run the command at the start of each log from repository root.

| Evidence | Result |
| --- | --- |
| [Missing module](purchase-red.log), [authority](authority-red.log), [drift](drift-red.log), [substitution](substitution-red.log), [restriction](restriction-red.log) | Fail-first purchase cases |
| [Purchase checks](purchase.log) | 12 groups passed |
| [Missing SQL function](qualification-red.log), [PG17 candidate](qualification.log) | 14 invalid wires denied, private access and missing source denied, five holds and restore verified |
| [S7 and S7MD](native.log) | Native regression exit 0, T-06 NOT_RUN, S7MD restore and ACL checks passed |

The earlier #80 evidence remains intact, including 15 NOT_RUN cases,
the unexplained B02 timed race and the unpatched K-3 failure. No integrated
or native business acceptance is claimed. Exact-head nonauthor review
and the applicable source, storage, authority and TR-D gates remain open.
