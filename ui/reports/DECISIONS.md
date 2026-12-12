# UI lane decisions

## G-UI-01 · UI-001 · 2026-12-12

FROM_MASTER — started from ui/workspace `17161eae824c0273b01d528bd07642b549f3d08a`, ancestor `34d89a3ba5454e1f9df72db039c57f5d76183e92`. The prior UI lane recorded decisions in STATUS. This file indexes the MC04 decisions alongside that history. [Exact spec](../design/mc04/UI-001.md). [Commands and evidence](G-UI-01/).

MC04_CORRECTION — current root and server window govern visible rows. Require an affirmative authority fact, current DEMO and confirmation before offering destructive actions. UI-14 exposes the typed reason only to its requester. Keep one receipt per action and row after refresh. UI-08 excludes expired and out-of-sequence reviews. 052 remains authoritative. Additional reviewer-role narrowing is HELD for the backend owner because 052 explicitly discloses the keys without enforcing them. No fabricated rule in the client. No shared writes at integration except via the [handoff](../handoff/B02-I/README.md).

CODEX_LOCAL — see [STATUS](STATUS.md) for the suite results and retest. Next released step is UI-002 only. Docker/provider integration and exact-head CI remain Lead gates.
