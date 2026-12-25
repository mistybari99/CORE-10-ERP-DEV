import {C, H} from './ops-spec.ts';

export const STOCK_OPS = {
  // UI-B04-S4 (070): every command HELD by its writer; the key is the writer's own hold key
  b04_reserve_stock:H('ReserveStock','STOCK_SOURCE_NOT_ADMITTED'),
  b04_release_reservation:H('ReleaseReservation','STOCK_SOURCE_NOT_ADMITTED'),
  // E4 (123): a movement of an opening or a goods receipt goes back whole, once, after the review of exactly this request.
  request_stock_reversal:{...C('ReverseStockMovement',{movement_id:'uuid',reason:'text',evidence_id:'uuid',valid_until:'instant'}),requiresReads:['stock_movements']},
  b04_reverse_stock_movement:{...C('ReverseStockMovement',{movement_id:'uuid',reason:'text',evidence_id:'uuid',review_id:'uuid'}),requiresReads:['stock_movements']},
  b04_record_disposition:H('RecordDisposition','LOT_BRANCH_HELD'),
  // UI-B04-S5 (071): every command HELD by its writer; the key is the writer's own hold key
  b04_approve_count_adjustment:H('ApproveCountAdjustment','STOCK_SOURCE_NOT_ADMITTED'),
  b04_confirm_receipt:H('ConfirmReceipt','STOCK_SOURCE_NOT_ADMITTED'),
  b04_dispatch_stock:H('DispatchStock','STOCK_SOURCE_NOT_ADMITTED'),
  b04_issue_stock:H('IssueStock','STOCK_SOURCE_NOT_ADMITTED'),
  b04_move_stock_within_site:H('MoveStockWithinSite','STOCK_SOURCE_NOT_ADMITTED'),
  b04_record_count:H('RecordCount','EVIDENCE_PRODUCER_HELD'),
  // UI-B04-S6 (072): every command HELD by its writer; the key is the writer's own hold key
  b04_approve_fefo_exception:H('ApproveFEFOException','FORWARD_LINK_HELD'),
  b04_open_recall:H('OpenRecall','LOT_BRANCH_HELD'),
  b04_pack_stock:H('PackStock','LOT_BRANCH_HELD'),
  b04_place_quality_hold:H('PlaceQualityHold','LOT_BRANCH_HELD'),
  b04_record_inspection:H('RecordInspection','LOT_BRANCH_HELD'),
  b04_release_quality:H('ReleaseQuality','LOT_BRANCH_HELD'),
  b04_prepare_recall_trace_snapshot:H('PrepareRecallTraceSnapshot','LOT_BRANCH_HELD'),
  b04_trace_lot_genealogy:H('TraceLotGenealogy','LOT_BRANCH_HELD'),
  b04_validate_material_compatibility:H('ValidateMaterialCompatibility','LOT_BRANCH_HELD'),
};
