import {H} from './ops-spec.ts';

export const COSTING_OPS = {
  // UI-B04-S10 (076): every command HELD by its writer; the key is the writer's own hold key
  b04_allocate_cost:H('AllocateCost','POSTING_NOT_ADMITTED'),
  b04_allocate_landed_cost:H('AllocateLandedCost','FORWARD_LINK_HELD'),
  b04_execute_period_allocation_slot:H('ExecutePeriodAllocationSlot','POSTING_NOT_ADMITTED'),
  b04_publish_period_allocation_schedule:H('PublishPeriodAllocationSchedule','POSTING_NOT_ADMITTED'),
};
