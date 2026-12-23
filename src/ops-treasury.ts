import {R, C, H} from './ops-spec.ts';

export const TREASURY_OPS = {
  // ---- B04 (PROVISIONAL: the writers are on b04/workspace, migrations 067-078, not on canonical; read and basis helper UI-07). Without the
  // B04 chain in the database every B04 op answers HELD B04_NOT_ON_CANONICAL from the adapter. Money commands are MONETARY (056): the
  // effect basis (amount, currency, digest) is computed by the writer's own digest function on the server (api.ui_b04_effect_basis), never
  // by the browser; an approval needs two independent reviewers, then the writer checks it again (one use only).
  treasury:R(),
  request_budget_approval:C('PublishBudget',{entity_id:'uuid',period_id:'uuid',purpose_key:'key',approved_amount:'decimal',valid_until:'instant'}),
  publish_budget:C('PublishBudget',{entity_id:'uuid',period_id:'uuid',purpose_key:'key',approved_amount:'decimal',review_id:'uuid'}),
  request_reserve_approval:C('ReserveHeadroom',{budget_envelope_id:'uuid',amount:'decimal',purpose_ref:'uuid',commitment_until:'instant',valid_until:'instant'}),
  reserve_headroom:C('ReserveHeadroom',{budget_envelope_id:'uuid',amount:'decimal',purpose_ref:'uuid',commitment_until:'instant'}),
  release_commitment:C('ReleaseCommitment',{commitment_id:'uuid',reason:'text'}),
  request_credit_approval:C('PublishCreditPolicy',{party_id:'uuid',credit_limit:'decimal',currency:'key',valid_from:'instant',valid_to:'instant?',valid_until:'instant'}),
  publish_credit_policy:C('PublishCreditPolicy',{party_id:'uuid',credit_limit:'decimal',currency:'key',valid_from:'instant',valid_to:'instant?',review_id:'uuid'}),
  // ReleaseCommitment CONSUME (actual spend) is held by the same writer; EXPIRE has no command (a live schedule, Operational Activation R6).
  b04_consume_commitment:H('ReleaseCommitment','ACTUAL_SPEND_NOT_ADMITTED'),
};
