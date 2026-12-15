# FIN03-A · M003 · supplier contracts

**DESIGN_CHECK_ONLY · both writers HELD.** Start at
[the pack](FIN03-A.json). It pairs real 073 function signatures, K-1
classifications and reviewed blob IDs with the proposed facts and
acceptance cases. Run `python3 -B b04/design/mc04/check_fin03.py`.
The synthetic projections compare selected facts. They confer no
identity, evidence, review or production eligibility.

## FROM_MASTER and effective source

At workspace receipt `804449655ef90c8b250fe6ceb6cecf401760f53c`,
073 lines 880–945 have both tables, same-tenant FKs, forced RLS,
append-only protection and unconditional refusal. State and qualification
are bounded tokens. The schema supplies no eligibility enum. The result
columns for all four stubs are result_id, command_receipt_id, audit_seq
and replayed. The business paths fail with 55000 before any write.

* **C134 /134** uses the six keys in the pack. The original ACTIVE and
  RESTRICTED semantics come from [FWD-0002](https://docs.google.com/document/d/1CiTCDsjQ-dkaFnpFV1c_9NRmjyV0RfhybfK7E8HL_UI/edit).
  Target /35 binds the five intent fields before a review ID exists.
  Apply must bind the exact authorized independent procurement decision
  and original version. 060 party_role carries party, scope, role_key
  and interval. Neither party identity nor the role proves qualification.
  The actual policy source, allowed qualification keys, review route and
  exact original result mapping still need confirmation.
* **C133 /133** requires an existing published RFQ and one currently
  qualified invited supplier. Preserve original lines, currency, terms,
  valid_to and delivery_at. RECORDED creates no order. Native K-1 is
  MONETARY even though this wire lacks review_id. An independently
  approved exact 041/056 basis, source digest and one-use binding are
  missing. Do not infer a reviewer or downgrade the classification.
* **C299 /299** in 058 accepts subject, tenant, JSON request and key.
  Its request validation checks scope_id, kind, subject_kind, subject_id
  and expected_content_hash. It returns no artifact on these routes.
  C301 intent, including 065 family extensions, cannot substitute for
  verified evidence. 011 binds provenance to existing intent subjects
  and quarantined artifacts. 049 audit registration is separate. 055
  target columns alone supply no procurement review. No exact supplier
  pair was found in these sources or FWD-0002's inspected E34/E36,
  D09 and publication sets. Other supplements remain unverified.

## MC04_CORRECTION · MC04_REVIEW_REQUIRED

Use only the two proposals in [FWD-0003](https://docs.google.com/document/d/1h-mEf3Homs6xms3W3qRkhP8eMaQtS5oH3GXUz_mhv4k/edit)
if an approved existing pair cannot be recovered. Each needs a typed
same-tenant FK and exclusive target, one qualified C299 owner, verified
issuer and canonical signed facts. Preserve the original document bytes,
digest, issuer authority at actual_at, artifact version, provenance,
scope, occurrence and source receipt. Compute the content hash from the
approved versioned envelope server-side. The precise codec, issuer
registry and revocation source remain HELD. No generic registrar.

1. **SUPPLIER_QUALIFICATION_DOCUMENT/PARTY** would name the existing
   mdm.party. Compare the signed qualification to the registered key,
   actual supplier role, scope and exact validity. Select the applicable
   append-only revision under lock. Proposed interval is
   `valid_from <= current_time < valid_to` intersected with role and
   evidence validity. Deny an expired, conflicting, revoked or absent
   fact. A restriction overrides inherited eligibility. Recheck 051
   scope and authority after waits and before the write. Link the
   independent /35 decision to precisely this reviewed source.
2. **SUPPLIER_QUOTE_DOCUMENT/RFQ** would name the actual pur.rfq with
   new typed rfq_id. Preserve supplier membership, request identity,
   signed offer version and immutable per-line lineage. Propose storing
   one stable source_line_key per original request line in RFQ data.
   Require exact one-to-one line_key lookup to request_line_id, item,
   UOM and remaining quantity. Never resolve by item or array position.
   Reject duplicate origins, stale or changed content, late delivery,
   closed RFQs and expired offers. Recheck qualification and approval
   at the final lock. Preserve foreign prices. Comparison and order
   authority remain held without exact FX and review policy.

Both candidates require recorded no-effect receipts, audit and immutable
provenance. No spend, commitment, inventory, outbound contact or journal.
The pack's test clock uses synthetic ticks and a single same-currency
item. The amount example exercises the RFQ cap comparison only. It
cannot settle the missing quote approval rule.

## Approved D35-5 boundaries · queued writers HELD

[MC04 ruling](https://docs.google.com/document/d/10zevVNZGeNqEAr7tXNlIW9NdGh-IyUGgaCZKAL-BdnE/edit)
permits 082 manual demand as already delivered. C132 successor requires
1–100 distinct qualified suppliers, lines from the same immutable request
and a finite future close no later than needed_at. Use exact positive
quantities within unallocated demand, positive price caps at most six
decimals, base currency, exact representable sum and independent approval.
Only that successor is PUBLISHED. The older OPEN route remains held.

C23 derives entity/site and copies line descriptions from source. Require
a qualified quote by default or an explicitly authorized typed manual
source, exact gross without rounding, remaining quantity under request
lock and sufficient same-purpose, entity and currency S11 headroom under
budget lock. No double reservation or consumption. The classified branch
also needs acquisition_class, acceptance_method_ref, approved_line_revision
and approval_receipt_id absent from 073. Preserve FIN-M1B-TRE-01.

**PR80 R1 · MC04_CORRECTION.** The checker compares the 12 qualification
and 15 quote fields with fixed lists, including order and multiplicity.
This pins the proposal only. The signing codec is still open. The offer
must still be live, and its end tick must equal the signed end tick
even when a changed time would still qualify.

**Re-entry.** The pack retains the original reference pins. The subsequent
[R02 source checks](https://github.com/mistybari99/CORE-10-ERP-DEV/blob/615457866e7e8bcfb8fc1f89dc98567bfda040a4/b04/design/mc04/M003/source.log)
identify the selected 06 and UX rows, S05C-0210/0211 and remaining
applicability decisions. UX and runtime acceptance remain open. Require
independent review of the two pair/subject versions, issuer and monetary
approval contracts, real C299 and qualified parents, R2/R3, L3 and
applicable lot/valuation gates. Run the separate native matrix in the
pack before admission. Existing S7 checks prove refusal only.
