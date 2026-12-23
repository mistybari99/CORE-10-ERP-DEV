import {H} from './ops-spec.ts';

export const FUNDING_OPS = {
  // UI-B04-S11 (077): every command HELD by its writer; the key is the writer's own hold key
  b04_approve_funding_plan:H('ApproveFundingPlan','FORWARD_LINK_HELD'),
  b04_assign_restricted_fund:H('AssignRestrictedFund','FORWARD_LINK_HELD'),
  b04_close_restricted_fund:H('CloseRestrictedFund','FORWARD_LINK_HELD'),
  b04_register_bank_instrument:H('RegisterBankInstrument','EVIDENCE_PRODUCER_HELD'),
  b04_validate_restricted_spend:H('ValidateRestrictedSpend','FORWARD_LINK_HELD'),
};
