# UI lane decisions

## MC07 · 0010 / W4 · 16 December 2026 Dhaka

[MC07-REVIEW-INTAKE-20261216-02](https://docs.google.com/document/d/1iGYXCOF0vpUVEEZgSmyLAVmb4-O35uCuKnyRlpvsDGA/edit) assigned six UI findings within the existing combined work. The [source ledger](../handoff/MC07/README.md) preserves #67, #86, the integer companion, Keyboard08, C18, C83 and Books once. Unknown membership on the limited unit page is distinct from retirement. Require an explicit available choice. Match each approval against exactly one company and, for publication, one current chart from the same response. Preserve the authorized payload.

A confirmed command and a failed list read have separate outcomes. Retry the read only. Freeze the submitted form while its response is pending. Retain other drafts. The [evidence](MC07/README.md) distinguishes author reruns of independently written tests from pending nonauthor sign-off. Existing gates and Lead 4 custody continue.

## Q08_BOOKS_C231 · 2026-12-15

FROM_MASTER — [C231 and the read contract](../design/mc04/Q08-Books.md) apply at the tenant root. The integrated 084 writer preserves the approved day and 102 returns it unchanged. The chart count is nullable on read. A valid new registration requires an array of 1–500 accounts.

MC04_CORRECTION — on UI base `240a588cf4b9e3258be822daf6a3756a7ec92feb`, display an ISO calendar day exactly as approved. Only date-only effective_from bypasses timezone conversion. Translate unknown counts with the existing catalog in the row and picker. Valid measured counts retain their value. Never inject invalid charts into native storage to simulate a positive read.

CODEX_LOCAL — [evidence and holds](STATUS.md) cover independent fresh reads, refusal paths, the actual receipt and restored database. Keep the integrated manifest separate from the lane manifest. Submit the frozen candidate for nonauthor review and retain all producer and release conditions.

## G-UI-01 · UI-001 · 2026-12-12

FROM_MASTER — started from ui/workspace `17161eae824c0273b01d528bd07642b549f3d08a`, ancestor `34d89a3ba5454e1f9df72db039c57f5d76183e92`. The prior UI lane recorded decisions in STATUS. This file indexes the MC04 decisions alongside that history. [Exact spec](../design/mc04/UI-001.md). [Commands and evidence](G-UI-01/).

MC04_CORRECTION — current root and server window govern visible rows. Require an affirmative authority fact, current DEMO and confirmation before offering destructive actions. UI-14 exposes the typed reason only to its requester. Keep one receipt per action and row after refresh. UI-08 excludes expired and out-of-sequence reviews. 052 remains authoritative. Additional reviewer-role narrowing is HELD for the backend owner because 052 explicitly discloses the keys without enforcing them. No fabricated rule in the client. No shared writes at integration except via the [handoff](../handoff/B02-I/README.md).

CODEX_LOCAL — see [STATUS](STATUS.md) for the suite results and retest. Next released step is UI-002 only. Docker/provider integration and exact-head CI remain Lead gates.

## G-UI-01 · UI-002 · 2026-12-12

FROM_MASTER — [UI-002](../design/mc04/UI-002.md), lane base `17161eae824c0273b01d528bd07642b549f3d08a`, local prerequisite `f8979efb0eb083f292dad881848f8cc22b800f31`. UI-03 already lists scoped attribute versions, UI-12 returns the selected work context, UI-01 returns scoped facts, and the public resolver in migration 055 already accepts the exact read. No additional migration, grant, private helper, writer or idempotency contract is needed.

MC04_CORRECTION — the route checks the exact 055 key list, selector shape and pairing and explicit calendar instant. The form uses the selected context, or the session workspace when no place is selected. It requires a server time, scoped grant and verified DEMO. UI-06 runs inside the bound read transaction. The adapter fixes CURRENT and a null occurrence and allowlists only the resolver's state, public metadata, reason keys and references. The server supplies every result. The configuration view offers no historical dispatch. BLOCKED with HELD is 055's current tracking result. UNKNOWN has words and a neutral presentation, with no invented data to force a result.

[Combined handoff](../handoff/UI-002/README.md) and [test outcomes](STATUS.md). No change to B04. CODEX_LOCAL. Next is MC04 review, then a fresh release for the queued catch-up.

## PR #64 · MC04-UI-R01 · UE-06 · 2026-12-12

MC04_CORRECTION — At `2c59490`, the refreshed case already showed its native receipt after the resolve action disappeared. Waiting for that refresh reproduced the [old locator failure](G-UI-01/ue-06.log). Keep the application unchanged. Identify the row by both origins in either order, since 063 orders the pair by occurrence UUID. Check the committed receipt against the refreshed case and its visible receipt number and audit number. Return to Duplicate review in the same session and require the same receipt with one command in total.

UI-05 returns the state, decision and reason. Migration 063 restricts an open case to version 1 and a resolved case to version 2. Assert version 2 in both the native response and the rendered receipt. Verify the stored version and receipt link separately in the disposable database. The API and grants stay unchanged.

## G-UI-02 · UI-003 · 2026-12-12

FROM_MASTER — [UI-003](../design/mc04/UI-003.md), released in `464408cd75b28519d9a420dd66f8802063372e0b`. Migration 058 takes the seven 011 fields, computes its own flat hash and checks the grant, expiry, idempotency and admission. COMMITTED means the command was accepted. Its native receipt is RECORDED with empty effects and a null financial commit time. The adapter selects only identifiers, audit sequence and replay flag, and labels the recorded intent.

MC04_CORRECTION — use UI-12 CURRENT for the place. Missing or ambiguous selection disables the form. Use the exact selected grant fact and the UI-06 DEMO gate in addition to the writer's own proof. Keep each draft and attempt key bound to that place. Preserve typed text, including literal `@now`, by substituting the clock marker only for start fields. C299 needs an approved pair and separate admission. Opening and other families keep their 058 holds. [Author results](STATUS.md) · [handoff](../handoff/UI-003/README.md).

## G-UI-02 · UI-004 · 2026-12-12

FROM_MASTER — [Stage B](../design/mc04/UI-004.md) on `ui/workspace` at `464408cd75b28519d9a420dd66f8802063372e0b` after UI-003 `91c907b`. Native 059 C190 rechecks the subject and scope. Its only successful read here is UNKNOWN / NO_METRIC_DEFINITION with no rows or next cursor. Native R-00 through R-08 passed. The five scenarios in R-NOT-RUN need actual producers.

MC04_CORRECTION — use the current UI-12 place and its ReadScopedProjection fact. Bind the subject, check UI-06 and call C190 in one transaction. Only the projection key and bounded page size enter the read. The route supplies 50 when size is omitted. No cursor, idempotency key, direct table read, effect or refresh. Discard results on edits or navigation. Show the translated reason and omit missing counts. A missing C190 function gets a specific integration hold. Unexpected results fail unavailable.

MC04_CORRECTION — permit only a single exact snapshot aggregate with matching identity and state. For this parsing boundary use nonnegative safe integers for counts and source watermark (059 uses a nonnegative cursor sequence), a UUID snapshot, lowercase hex64 digest and an exact covered / eligible ratio when supplied. Require counts to reconcile. PARTIAL has both covered and unknown records. COMPLETE has positive eligibility and none unknown. These conservative checks are unit-tested. Positive producer acceptance remains HELD until Lead supplies 069 and TR-002A together and verifies the actual wire, counts, watermark, reasons and native UI results. No simulated producer.

CODEX_LOCAL — [commands and exits](G-UI-02/) · [acceptance and holds](STATUS.md) · [combined handoff](../handoff/UI-004/README.md). Typecheck, 137/137 units, coverage, build, restricted native, restore, real Chromium and leak scan passed. Next is MC04 CHECK. Full container, provider and CI gates remain with Lead.

## G-UI-02 · MC04-UI02-R01 · 2026-12-13

MC04_CORRECTION — [PR #67 review](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/67#pullrequestreview-6316517540) on `add23f3b2ca6e7d0b17f4d09a6d35a6417f998fb` supersedes the UI-004 assumptions above about positive coverage, ratios and unknown counts. The review pins the C190 facts from TR freeze `47400cdc2efbb03c326014ff2f7f437392358d7e`, migration 069 lines 706–717 and 844–858. No other lane was fetched. The existing 059 NO_METRIC_DEFINITION response and held read behavior stay intact.

| Native state and reason | Accepted data and display |
|---|---|
| UNKNOWN / NO_SNAPSHOT | No snapshot and no rows. Show the reason alone. |
| UNKNOWN / TRACKING_MANDATORY_SOURCE_ABSENT | Three null counts and a null ratio. Omit counts. Reuse the existing tracking translation. |
| UNKNOWN / NO_ELIGIBLE_SET | Three zero counts and a null ratio. Show the actual eligible count of zero. |
| PARTIAL / REQUIRED_SOURCE_NOT_COVERED | Positive eligible and unknown counts. Zero covered is valid. Show the exact covered / eligible fraction. |
| COMPLETE / null | Positive eligible count, all covered, zero unknown and the exact covered / eligible fraction. |

The single snapshot row must agree with the top-level state and pass the existing identity, watermark, digest and field checks. Numeric counts must reconcile. Reject all other combinations as unavailable. The browser displays the watermark for each snapshot. [Local verification](STATUS.md) exercises these 069 shapes only in unit tests. Combined 069 / TR-002A native acceptance stays HELD for Lead.

## M007 · MC04-UI02-R02 · 2026-12-14

The [review](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/67#pullrequestreview-6321688469) corrects the numeric watermark assumption above. C74 builds a text value from the cutoff in epoch microseconds, a single `#` and the nonnegative event sequence, defaulting to zero. C190 passes that text through to the one snapshot row. [Producer and read](https://github.com/mistybari99/CORE-10-ERP-DEV/blob/47400cdc2efbb03c326014ff2f7f437392358d7e/migrations/069_b03_hw5_tr_b_rpt.sql#L762-L769) · [integrity check](https://github.com/mistybari99/CORE-10-ERP-DEV/blob/1744d7c6a098c2c15f0a56567e1f685e793f25dd/migrations/072_b03_tr002a_snapshot_integrity.sql#L97-L104) · [original MC04-TR002A-01 outputs](https://github.com/mistybari99/CORE-10-ERP-DEV/blob/1744d7c6a098c2c15f0a56567e1f685e793f25dd/b03/held-work/reports/evidence/TR-002A/ordinary.log).

The lane's 038 `api._instant` truncates epoch seconds times one million. 059 requires a finite cutoff and 001 a nonnegative bigint sequence. The [PG17.12 boundary test](G-UI-02/r02-pg.log) measured formatter output from `-210866803200000000` to `9224318016000000000`, including `-1` just before the epoch. The upper extreme rounds during epoch extraction. Sequence ends at `9223372036854775807`. Compare canonical decimal lengths and digits. No numeric conversion, leading zeroes, negative zero, whitespace, suffix or second separator. Leave snapshot existence, event membership and digest provenance to the native verifier.

R02 source cross-check for C190 / C74 (B07, AP06 tracking subset) uses M007 P03-REQ-R051/070/127/128, `tools/package_gate.py` checked Master extract, `governance/B03.json` read matrix and UI-004. Archive metadata SHA256 `a5fc3760e48daab7a69b7c4b2188243049e110455884518d989f2f5536fc7244`, selected root `8f0e3d24c3e3dc5ad2e861f62dc806a12f127ae40e4d1033f252fe88a7f7012c` and 06 assignment pin `3b2ed933eaba2538ca01ea05d1fbbd48b653e13fc4f48ba2981d71c1ee928290`. Raw archive transfer returned `Transport closed` twice. Direct reinspection of the nested assignment and UX files remains blocked. No new wire authority or full package credit.

For this display correction, DoD 1–2, 5–7, 9–13, 15, 17, 19–23 cover exact parser/display behavior, authority, absence of new effects, localization, safe failure, consistency, regression and limitations. DoD 3–4, 8, 14, 16 and 18 introduce no new configuration, inheritance, preview, override or audit path here. DoD 24–25 remain open for integrated acceptance and release. No screen release, gallery promotion or hosted action.

## G-UI-02 · MC06-UI02-R03-20261215-01 · 2026-12-15 Asia/Dhaka

FROM_MASTER — [MC06 R03](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/67#issuecomment-7712284391) on `c17a55ab3e4ccfea93198515ff0bf156779fe60c` concerns [UI-003](../design/mc04/UI-003.md) C301 expiry. The [R02 source check](G-UI-02/r03-source.log) verifies the smaller UI_TR packet, C301 /301, UX /298, P03-ENG-17, version `0.11-part02-e10-design-candidate` and the C190/C74 pins. UX joins use command, version and package. The six input fields, selected scope, 011 flat hash, 058 future check and receipt, and explicit offset route validation remain unchanged. R01/R02 retain their narrow acceptance.

MC04_CORRECTION — A device time picker supplies no offset choice. Reject a date or minute if construction changes any local component. During a backward transition the device chooses the earlier instant. Try the offset one day later and refuse only if the shifted candidate also matches the chosen minute. Check the serialized instant against the original. This handles non-hour changes without assuming a particular device zone. The user can pick a different minute. Localized validation runs before minting an attempt key. The same check applies to typed DATETIME facts and scheduled starts. Blank optional values and the server-clock start-now path remain unchanged.

UI-C03 now rejects February 30. Explicit 2027 vectors cover the New York clock changes and Dhaka controls. Live valid writes use 2094, with the same transition Sundays, to keep the native future check independent of the 2027 boundary. A private read-only observer compares the actual source offset, UTC expiry, scope, receipt, occurrence and audit after a lost response and retry. No new product read or grant.

C301 applicability for this delta covers validation, authorization and refusal, native idempotency, concurrency, restore, guidance and recovery (P03-T01–03, T09, T11–16, T18, T22–28, T30, UX-T01–06 and T08–09). Configuration, customization, overrides, financial effects and automation rules are unchanged. Source mapping includes all 32 test types, UX-T01–10 and DoD 1–25. No new performance, usability target, UAT, readiness or release claim. [Status and limits](STATUS.md).
