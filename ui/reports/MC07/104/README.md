# MC07 UI · migration 104 · 16 December 2026

[Correction `d09b13b`](https://github.com/mistybari99/CORE-10-ERP-DEV/commit/d09b13b4795b20832e744fd44098007c7579e7be) · [Rebuild](../../../handoff/MC07/README.md) · [Original composition](../README.md) · [Evidence hashes](evidence.sha256)

W4 continued the combined #67 and #86 candidate from `7b4a4d9ee8b6666856356dd40acd77008ebc8e43` on the existing delivery branch. The unchanged workspace is `240a588cf4b9e3258be822daf6a3756a7ec92feb`. The numbered archive now uses #91 at `844a0f6527147cb91866b29ae6ad5da2db7d7c04`. Migration 104 affects the C81/C83 wait and replay behavior. The original PR heads remain unchanged. The prior composition includes their deltas, Keyboard08, C18/C83 and the earlier companion and Books corrections once. Apply the complete UI delta once.

## What changed

A command could succeed, then a read could return HTTP 200 with the earlier OPEN case or unused approval. The receipt was present but the UI also offered the completed operation again. [Before](before.log), this failed 24 of 72 Chromium groups. [After](final-green.log), all 72 passed. The tests used BN, ENG_BNG and EN at 320, 390, 768 and 1280 CSS pixels.

The UI checks the receipt for the exact action and row in the connected workspace. A confirmed duplicate resolution, chart publication or fiscal period approval suppresses the earlier status, decision and submit button if that action reappears. The identifying details and receipt stay visible. Refresh requests another read. Sibling cases, other approvals and repeatable request forms keep their own behavior. Held results and refusals are separate from success.

| Review | Retest and evidence |
| --- | --- |
| IR-UI-01 | A full mixed page can omit a stored unit. [Native limits](s4.log) checked 1,999, 2,000 and 2,001 rows. [Touch test](final-live.log) blocked a missing unit, preserved the draft and committed once after explicit selection. The item name `@now` round-tripped literally. |
| IR-UI-02 | [Removed, ended, future and current charts](final-green.log) and the [expiry controls](final-review.log) passed. No silent substitution, stale submission or calendar shift. |
| IR-UI-03 | [Native resolution](final-live.log) returned the same case and both occurrence IDs. One command, a failed refresh, the old page and a final RESOLVED read. The literal reason survived. The other tab received its own refusal. [Stale case in BN](../../../shots/MC07/104/BN-MC07-resolve_duplicate-old-page-390.png) |
| IR-UI-BOOKS-01 | [Both row orders, equal names and ambiguous targets](final-green.log) exercised chart and period payloads. [Company and version](../../../shots/MC07/104/EN-62-books.png) remained identifiable. |
| IR-UI-BOOKS-02 | [Native publication](final-live.log) made one command. After a read timeout, the first retry returned the original page and the second read back PUBLISHED. One receipt remained visible. [Stale approval in ENG_BNG](../../../shots/MC07/104/ENG_BNG-MC07-b04_publish_chart_of_accounts-old-page-390.png) |
| IR-UI-BOOKS-03 | [Pending request](final-live.log) sent “first” once across language changes and preserved “second” in another form. [Replay and refusal controls](final-green.log) passed. |

## Verification

- [Rootless preflight](preflight.log), [upstream comparison](reconstruct.log) and [clean rebuild](verify.log). All 27 numbered hashes matched. The generated 1,037 messages include all 1,036 previous messages unchanged. The new stale-row notice has all three profiles. The lane and numbered coverage checks both retain 177 operations and 104 holds.
- [Build and unit tests](final-unit.log) passed for both trees, 165/165 in the lane and 192/192 on the numbered composition.
- [Author reruns of independent scripts](final-review.log) passed 137 Keyboard08 and C18/C83 cases, 24 integer controls, the Books row checks and 72 MC07 checks in each of Dhaka and New York. The repository runtime was Node 24.22.3. The external script notes cite 24.24.0.
- [Chromium and PostgreSQL](final-live.log) passed 12 live cases including UE-06, UB1-06–08 and the four combined acceptance groups. [B03-A and B04](final-lists.log) passed 10 more. [Captures](../../../shots/MC07/104) are from synthetic sessions. Mobile checks used Chromium touch emulation. The harness faults only list reads, reuses the server's actual earlier page and delays a pending request. The command results come from PostgreSQL.
- [31 database cases](s4.log) include all 16 S4W authority and replay checks at tenant and entity scope. The native run used the same server, migrations and database tests as the final reconstruction. [Books restore](final-live.log) matched plan, receipt, audit, ACL, RLS and all 1,396 validated foreign keys. Logs omit trailing whitespace. Three synthetic form_key UUID occurrences use two consistent labels.
- The original [evidence](../README.md) covers earlier runs. Counts from those runs are excluded here. [The six findings](https://docs.google.com/document/d/1iGYXCOF0vpUVEEZgSmyLAVmb4-O35uCuKnyRlpvsDGA/edit) remain subject to independent review and applicable exact-head CI. No self-acceptance. Keep reviewer-role, B04, F-09, T-06, 059 producer and other integration or release holds. Full Docker/provider qualification stays with the integrator.

The hand-back remains on #67 and #86 for Lead 4 continuity. The [current baton](https://docs.google.com/document/d/1wu-c6OyTyZgmoMAtBlmZ4eAfTN6JggYwH7RqBru5guo/edit) records the transition to Lead 5. No new writer, release grant, workspace push, canonical change or deployment.
