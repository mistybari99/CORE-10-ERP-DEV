# M006 · ChangeGroup membership history

**W3 · detached contract candidate 1 · independent review required.** The executable model lives entirely in a disposable fixture database. The separate catalog check runs unmodified canonical migrations 001–100. No app handler, migration, registration, grant, live receipt or S12 consumer is published here.

## Contract for review

C15 /15, B02 ORG, `0.4-semantic-audit-candidate`, `P03-ENG-03`, WF-GROUP. The selected route remains DESIGN_ONLY. [Verified source hashes](evidence/verified.log) include the selected command, request, result, workflow, effective contracts, storage and consumer files. The exact command/version/package join has one engineering assignment and zero source-specific IDs.

- The wire has exactly `business_id`, `group_id` (UUIDs), `effective_from` (timestamp with offset) and `operation` (ADD or END). Expected version, scoped key and occurrence belong to the envelope. A recorded outcome contains only `group_membership_id` in its result and empty effect references. The fixture returns the expected shape. It cannot issue an app receipt.
- The server must resolve the current actor, tenant, BUSINESS scope, active business, effective entity link, qualified group and policy before writing or returning a retry. Authorization at one group never grants another. Refuse an expired or revoked grant or an ancestor denial, including after lock waits. The fixture uses explicit test facts for this predicate.
- **Proposed version rule.** Lock the key, occurrence and business owner. Compare the external expected version to the last membership event revision for that tenant and business, starting at zero. Never increment the business lifecycle version. An authorized retry with the same normalized request and identity returns the original ID before the version check. A changed binding conflicts. The model accepts nonnegative safe integers and normalizes time to UTC microseconds.
- **Proposed interval rule.** A trusted owner supplies a conflict partition for each group kind. Only synthetic examples supply these partitions here. Unknown qualification or partition refuses. Within a partition append events in increasing effective time, with adjacent END then ADD allowed. END closes only the matching open ID. Reads use `[ADD, END)` and may pin the revision visible at posting. Unknown revisions refuse. No historical rewrite, ownership change or journal.
- **S12 handoff.** Resolve membership at the posted instant and recorded revision under current authorization. Keep current-period restatement separate. Preserve the original legal entity and site and deduplicate by durable contribution identity on multiple reporting paths. Native hierarchy traversal, group genesis, economic rollup, eliminations, FX and close remain unimplemented here.

## Owner and release boundary

| Observed source | Consequence |
| --- | --- |
| 012 business, business–entity ranges and scope FK. 050 lifecycle and hierarchy. 051 exact scope proof. | Reuse the authoritative association and grant chain in a reviewed successor. A membership is never a grant. |
| B02 DEF-B02-01 names `org.reporting_group` and `org.group_membership`. B03 carries the B02 catch-up as OPEN_BUILD_NOW. | Neither table, a native ChangeGroup handler nor its grantable action exists through 100. The available R02 subset and effective storage do not establish the original table design, genesis producer, partition rules or version owner. Obtain these exact sources and independent approval before native implementation. |
| 096 and B04 WF-GROUP | `DefineConsolidationPerimeter` is HELD and the perimeter table retains its validated false check. Match, close and projection remain gated. No native C15 or workflow acceptance claimed. |

## Reproduction and evidence

Discovery GOAL `57f440a37f1d57f19069d7a57b4f7950aedb5f2f` on b03/workspace. Task base `0f30423eb0bd4c054341623d7db57eac78028a16`. Tested code `ee344688b5c023ea80c99f9a4e569ab6c9615c00`, tree `aadfad96f956c6e073cc1d69035bca8926c9ef69`. Use the pinned Node dependencies and PG 17.12 binaries on PATH, as a non-root user. From the repository root run the following with an authorized private directory containing the six named R02 files.

```sh
d=b03/design/mc04/M006
python3 -B "$d/verify_source.py" "$PRIVATE_R02_DIR"
python3 -B -u "$d/run.py"
npm run typecheck
npm test
python3 -B tools/scan.py --commit HEAD
```

The tests preceded the module at `8e342a6`. The [first implementation run](evidence/first.log) missed two lock waits. The final monitor follows live blocking PIDs. At `26bfb1f` the [unknown revision case](evidence/red-revision.log) reproduced a silent fallback. `a6157ad` fixed it. In a disposable copy changing `effective_at <=` to `<` [broke five cases](evidence/negative.log). Each of those runs used `run.py --vectors` and exited 1.

The [complete local run](evidence/candidate.log) exited 0 with 17 passing tests, 51 events, 19 unchanged book rows, zero journals, matching six-table digests after dump/restore and unchanged state after replay. Both K-3 checks passed across 52 governed migrations. [Syntax, scanner, types and 158 Node tests](evidence/codechecks.log) passed. Logs omit terminal styling and trailing spaces.

**Applicability.** P03-T01/02/08/09/11–16/22–26/28/30 have bounded fixture or catalog evidence. T04–07/17/19/20/27 describe controls absent from this command and require applicability review. T03/10/18/21/29/31/32 and UX-T01–10 require later integration, runtime or independent evidence. DoD 1/5/6/9/10/12/15/17/19–23 have partial evidence only. DoD 2–4/8/16 need configuration applicability review. DoD 7/11/13/14/18/24/25 remain open. No exclusion, waiver, full CI or production approval is implied.
