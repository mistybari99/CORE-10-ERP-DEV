# Master corrections proposed by the IMG workstream

Each file gives the exact old excerpt (with the source file SHA-256 and a SHA-256 of the canonical excerpt), the new text, the reason and
where the candidate SQL implements and the suite tests it. The Master itself is not edited. Excerpts were extracted by script from the
pinned sources (`img/sources/SHA256SUMS`); to re-check one, load the file, follow the JSON pointer and hash
`json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',',':'))`.

| ID | Kind | Title |
|---|---|---|
| [MC-IMG-01](MC-IMG-01.md) | gap | img.protected_baseline_manifest has no protected scope, no stored-artifact link and no receipt |
| [MC-IMG-02](MC-IMG-02.md) | contradiction | B09 exit "no protected data copying": the Master unique key lets another tenant register the same protected source |
| [MC-IMG-03](MC-IMG-03.md) | contradiction | RegisterBaselineEvidence request field `legacy_id` vs column `legacy_key`; open state keys; no re-baseline rule |
| [MC-IMG-04](MC-IMG-04.md) | gap | img.protected_scope_binding: "Immutable append; correction linked" but no link, actor or receipt, and a unique key that blocks the append |
| [MC-IMG-05](MC-IMG-05.md) | gap | img.parity_case: no producer of the OPEN case, no release/environment, open result and state keys |
| [MC-IMG-06](MC-IMG-06.md) | contradiction | img.parity_case unique key (tenant_id, manifest_id, test_key) prevents re-testing a new candidate release |
| [MC-IMG-07](MC-IMG-07.md) | gap | img.bridge_proposal: approval_ref optional although the proposal needs independent review |
| [MC-IMG-08](MC-IMG-08.md) | contradiction | img.bridge_proposal ref kinds name targets that do not exist or have no FK |
| [MC-IMG-09](MC-IMG-09.md) | contradiction | img.bridge_parity_binding: "include failed, OPEN, NOT_RUN" vs test_receipt_id / result_artifact_digest required |
| [MC-IMG-10](MC-IMG-10.md) | gap | img.protected_configuration_receipt / source_member: no member count, open dispatch key, unbounded refs |
| [MC-IMG-11](MC-IMG-11.md) | gap | setting key `img.bridge` (family of the three CFG-50 dispatches) is absent from the implemented configuration key list |
| [MC-IMG-12](MC-IMG-12.md) | gap | 07E35R 03_PROTECTED_ACTIVATION_ATTESTATION has no IMG_BRIDGE binding |
| [MC-IMG-13](MC-IMG-13.md) | gap | business choices without a value in the Master become protected settings with both directions |
| [MC-IMG-14](MC-IMG-14.md) | contradiction | CFG-50 dispatches bind img.bridge_proposal as the basis of RegisterBaselineEvidence and RecordParityEvidence |
| [MC-IMG-15](MC-IMG-15.md) | gap | command request schemas lack scope, idempotency, expected versions and the review reference |

## R2 rulings (MC04, 2026-12-08 16:08)

ADOPT: MC-IMG-01, 03, 04, 05, 06 (note: exact environment identity), 12, 14. AMEND: MC-IMG-02, 07, 08, 09, 10, 11, 13 (with Part B3), 15.
Each file ends with an `R2` section: what changed on `img/workspace-r2` and what stays HELD. Summary: img/reports/MC04_NOTE_R2.md.
