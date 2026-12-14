# M001 current reviewer checks

**CODEX_LOCAL** on `codex/m001-r1-a` from `dfb6e14b9c384bd4201bdbb11a23b8e6229193ec`.
[Code and evidence](https://github.com/mistybari99/CORE-10-ERP-DEV/commit/36fa192194a46495c5ac7c9aa64cc58420cd30ce) `36fa192194a46495c5ac7c9aa64cc58420cd30ce`.
This continues [R1-A](R1-A.md) and the [source assignments](source.log) under MC06 closure D. The lane GOAL at `6e17799` is the only intervening lane change. Q06 and Q07 are merged. The native journal gates remain in place.

The private C46/C47 predicate now takes the authority barrier and request row lock before checking requester, policy, distinct quorum, live membership, independent decision, current exact-scope role and binding expiry. It accepts only one explicitly configured reviewer role. New assignments cannot validate earlier votes. Unresolved caps and multi-role policies fail closed. The resolver serializes with chart publication and checks the artifact bytes and occurrence against the origin.

[First failures](review-live-red.log) and [role failures](role-live-red.log) exposed acceptance of partial review, a different or missing requester, absent, late or replaced roles and stale review windows. The [PG17.12 run](review-live.log) uses real 041 requests, 051 assignments and independent votes on the existing PublishBudget route to exercise the private predicate. The same request waiter crossed expiry, failed with 42501 and had zero row deltas. Three groups passed, plus 25 C46 and 13 C47 denials, ACL, forced RLS and restore.

[Regression](review-regression.log) passed 14 intent checks, S1, effect basis and 238 scoped authority outcomes. F-09 stays NOT_RUN. [Typecheck, 101 Node and four runner tests](review-node.log) passed. Each log starts with the command. The prepared dependencies and rootless PostgreSQL are required.

`CODEX-label-unknown-0008-g-fin-03` has ceased W1 M001 edits for exact-head independent review. The test route supplies real review facts only. C46/C47 have no native approval or effect. Qualified evidence, origin and eligibility producers, independent schema and role review, reversal dependencies, Lead G2A and integrated CI remain mandatory. No shared permission or historical migration changes.
