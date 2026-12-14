# B03 held work decisions

## M009 projection integrity · 14 December 2026

C74 and C190 now check live membership and the entire scope chain after waiting. A new C74 refresh also repeats 051 proof after the cursor wait. C190 compares the cursor with the qualified snapshot's own sequence as exact digits. Preserve the existing no-event `#0` representation. A nonzero pin must identify exactly one event in that tenant. A tied maximum prevents new issuance because the manifest carries only a sequence. No change to wires, stored history, shared gates or privileges. [Tests and scope](../handoff/TR-002A/NOTES.md#m009-projection-integrity--14-december-2026).

## MC06 M009 · CODEX_LOCAL · 2026-12-14

Preserve the exact 072 validator and all pending groups. Exercise ordinary transactional visibility and restored data equality. Carry the measured 072 K-3 fixture correction, case map and runner as handoffs only. No change to production SQL or shared gates. [Scope, results and outstanding review](../handoff/TR-002A/NOTES.md).

## G-TR-01 / TR-001 · CODEX_LOCAL · 2026-12-12

Starting lane `b03/held-work` at `06e9542542a645bdc1424b4f6d65d95d1707e412`. [Pinned release](../design/mc04/TR-001.md) · [stage results](STATUS.md) · [commands, exits and evidence](../handoff/TR-001/NOTES.md). This is the first lane DECISIONS file in this checkout.

### FROM_MASTER · preserved contracts

- 050/051 provide native organization scopes. An exact current leaf grant is required. Inheritance is OFF and a current ancestor DENY wins. Grant holders have tenant-root memberships.
- 055 T317 records prospective tracking configuration. 066 pins the formula. 069 supplies a **synthetic** mandatory default. 070 C/78 still takes synthetic `model_input`. None of those facts proves inventory eligibility.
- Preserve the C/78, C/300 and C/8 request and result wires, the action and target hashes, evidence pair, receipt format, epoch, 15-minute lifetime, COMPLETE-only commit, expected version, monotone effective time and one use. No new grant, selector, registry, table, stock operation or effect.

### MC04_CORRECTION · TR-AUTH-SCOPE-r1

1. **Pin the chain at preview.** Provisional 071 computes SHA-256 over ordered UTF-8 JSON arrays from `iam.scope_chain` under the shared barrier. Include exact identities, scope kinds and intervals, maximum epoch and sorted revision identities, grant and associated membership facts, versions and active flags. Use the 038 epoch-microsecond representation and one post-barrier clock sample for time checks. The sample itself stays outside the digest. An inactive chain gives NULL.
2. **Verify the evidence at commit.** Insert `authority_scope_digest` and `fingerprint_version=MC04-TR-AUTH-SCOPE-r1` before hashing C/300 bytes. C/8 verifies the actual artifact, SHA-256, same-tenant typed run and provenance, receipt, scope, target, input, expiry, policy and current authority. A stale or absent pin on an otherwise eligible preview gives `40001 tracking_preview_stale`. Keep the HW6 uniqueness key. If only the chain or a time boundary changed and the leaf epoch is unchanged, use a new C/78 run to preview the same target again.
3. **Keep replay historical and authority current.** Re-prove after lock waits. Return an exact authorized replay before the new-commit checks. Never backfill a preview or update an old receipt. Unknown mandatory source holds a new commit even for REQUIRED. LOT and EXPIRY cannot be downgraded.
4. **Restrict the reader.** Both helpers are private invokers, `search_path=pg_catalog`, EXECUTE for `c10_definer` only among application roles. The reader checks the audit tenant, subject binding and a matching ALLOW minted in this transaction using the decision's `xmin` and binding transaction ID. It re-proves that action. An unmatched context fails closed. This creates no public read action or inventory grant.
5. **Read the event configuration.** Require a live synthetic marker, current BUSINESS or SITE, finite event and known LOT, SERIAL or EXPIRY source. Filter exact-scope SCOPE rows on `[effective_from, effective_to)` at the event, then select the latest start and version. A tie, inverted version order or mandatory contradiction gives CONFLICT. A missing version or ineffective exact policy gives UNKNOWN. No fallback to an older policy, ancestor or inferred UNTRACKED. The five result fields describe configuration only.

### HELD · MC04-TR001-04-positive

The organization chain and both scoped C/78 runs are real synthetic fixtures. The missing parent is **a qualified, effective `pol.policy_version` for the exact BUSINESS or SITE**. In 031 `pol.authorized_at` and `pol.require_genesis_review` require membership at the policy scope. In 051 `iam.require_scope_audit_producer` requires a tenant-root membership for below-root decisions. The 040 `api._prove` path used by 041 `api.request_definition_registration` also checks root membership at the requested scope.

[Stage B](evidence/TR-001/stage-B.log), case `MC04-TR001-04-parent`, measured `SCOPED_ALLOW_FACT` for RegisterRuleDefinition at each leaf, false for the 031 writer and zero local policies. Granting `pol.genesis.intent` failed with `23514 action_not_grantable: unknown`. Registration failed with `42501`. Reusing a root policy failed with `23514 impact_preview_policy_not_current` and `23514 tracking_policy_not_current`. No writes survived these refusals.

**Re-entry** requires an approved scoped policy publication path compatible with 031/051, followed by genuine same-scope policy, preview and T317 versions. Exercise current, historical, successor, future, boundary and conflicting rows then. The positive path remains NOT_RUN. No fabricated review, scope membership, policy or T317 parent was used to release it.

### Next

The [handoff](../handoff/TR-001/NOTES.md) carries the exact review and regression scope. Native source and coverage binding still require a released TR-002 contract. The INV T207 consumer, E2 and TR-08 remain outside this change. R1–R7 operational holds remain in force.

## G-TR-02A / TR-002A · local maintenance checkpoint

Base `b03/held-work` at `b806c4f966846906dfa45f07263edcfd6077a8e9`. [Scope](../design/mc04/TR-002A.md) · [exact commands, exits, evidence and remaining checks](../handoff/TR-002A/NOTES.md).

**FROM_MASTER** · 069 stores a coverage calculation at a metric version and cutoff, plus the event high-water mark, report subject, filter and snapshot digests. The receipt describes the artifact. A later report revision or cursor position cannot identify a historical result. Existing 011 evidence and 058 receipt/effect constraints, 051 authority, 069 request/result shapes and 071 tracking logic remain in force.

**MC04_CORRECTION** · Provisional 072 resolves the C/74 replay from the original producer receipt and its provenance. C/190 chooses by descending cutoff and ascending ID before checking that single row. A missing definition or snapshot retains the existing UNKNOWN response. Once a snapshot exists, missing or inconsistent evidence raises `55000 RPT_SOURCE_MANIFEST_UNQUALIFIED`. There is no attempt to select a different row.

The private validator checks the actual artifact bytes, typed report, provenance payload, receipt, occurrence, actor, hashes and no-effect shape together. It checks the report and metric against their reviewed formula and registered source IDs. It reconstructs the 069 document with the pinned metric, cutoff and original event sequence and compares the exact UTF-8 bytes. It never substitutes the newest definition, recomputes a watermark from the current cursor, or writes a historical row. Only the new private routine gets its initial permissions. Existing access controls remain unchanged.

**Review status** · The Owner narrowed this delivery to ordinary synthetic maintenance. Eight local checks passed including setup. Four full-goal groups remain NOT_RUN. The 071 upgrade comparison covered four real snapshots and preserved the combined history checksum over 11 tables. K-3 passed after correcting the C/74 ownership entry. Pending checks and the full acceptance criteria remain recorded in the handoff. No hosted delivery or package acceptance.
