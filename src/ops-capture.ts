import {R, C, H} from './ops-spec.ts';

export const CAPTURE_OPS = {
  // ---- B03 paper forms and capture, duplicate review, opening import (slice B03-B; reads UI-05). Capture sends no evidence ids (non-empty
  // evidence is HELD by the writer); a duplicate is resolved as the same event only (DISTINCT needs proof the writer cannot take yet).
  forms:R(),
  capture_occurrence:C('CaptureOccurrence',{form_version_id:'uuid',form_hash:'hash',origin_id:'key',occurred_at:'instant',values:'values'}),
  publish_form_version:H('PublishFormVersion','FORM_PRINT_MAPPING_HELD'),
  capture_with_evidence:H('CaptureOccurrence','CAPTURE_EVIDENCE_PAIR_NOT_ADMITTED'),
  offline_replay:H('ReplayEnvelope','OFFLINE_ACTIONS_OFF'),
  duplicates:R(),
  resolve_duplicate:C('ResolveDuplicate',{dedup_case_id:'uuid',decision:['SAME_OCCURRENCE'],reason:'text'}),
  resolve_duplicate_distinct:H('ResolveDuplicate','DEDUP_DECISION_NOT_PROVEN'),
  openings:R(),
  stage_opening:H('StageOpening','OPENING_EVIDENCE_PAIR_NOT_ADMITTED'),
  // C-22 ApproveOpening (129): the plan is the writer's own; the approval is asked for the amount and digest the server computes from the batch.
  opening_plan:R({batch_id:'uuid'}),
  request_opening_approval:{...C('ApproveOpening',{batch_id:'uuid',valid_until:'instant'}),requiresReads:['openings','opening_plan']},
  approve_opening:{...C('ApproveOpening',{batch_id:'uuid',review_receipt_id:'uuid'}),requiresReads:['openings','opening_plan']},
  register_identity_crosswalk:H('RegisterIdentityCrosswalk','CROSSWALK_HELD'),
};
