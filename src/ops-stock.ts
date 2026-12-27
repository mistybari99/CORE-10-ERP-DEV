import {R, C, H} from './ops-spec.ts';

// The lines of an issue and of a count, checked before any database call; quantities stay decimal strings with the writer's own digits (159, 160).
// What a line may name but the writers hold (lots, serials, another source or place) is not offered here. A counted quantity may be zero.
const QTY=/^(0|[1-9]\d{0,25})(\.\d{1,12})?$/;
const rows=(value:unknown,keys:string)=>Array.isArray(value)&&value.length>=1&&value.length<=1000&&
  value.every(l=>!!l&&typeof l==='object'&&!Array.isArray(l)&&Object.keys(l).sort().join()===keys);
export function validIssueLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  if(!rows(value,'item_id,line_key,qty,uom_id'))return false;
  const lines=value as Record<string,unknown>[];
  return lines.every(l=>typeof l.line_key==='string'&&/^[A-Za-z0-9_.:/-]{1,160}$/.test(l.line_key)&&uuid(l.item_id)&&uuid(l.uom_id)&&
    typeof l.qty==='string'&&QTY.test(l.qty)&&/[1-9]/.test(l.qty))&&new Set(lines.map(l=>l.line_key)).size===lines.length;
}
export function validCountLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  if(!rows(value,'account_id,observed_qty,uom_id'))return false;
  const lines=value as Record<string,unknown>[];
  return lines.every(l=>uuid(l.account_id)&&uuid(l.uom_id)&&typeof l.observed_qty==='string'&&QTY.test(l.observed_qty))&&
    new Set(lines.map(l=>String(l.account_id).toLowerCase())).size===lines.length;
}

// Goods sent to another place: what and how much. What arrived, came back or is lost: which part of the shipment and how much of it, each part once.
const lineRows=(value:unknown,keys:string,uuid:(v:unknown)=>boolean)=>rows(value,keys)&&(value as Record<string,unknown>[]).every(l=>uuid(l.item_id)&&uuid(l.uom_id)&&
  typeof l.qty==='string'&&QTY.test(l.qty)&&/[1-9]/.test(l.qty));
export const validTransferLines=(value:unknown,uuid:(v:unknown)=>boolean):boolean=>lineRows(value,'item_id,qty,uom_id',uuid);
export function validArrivalLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  if(!lineRows(value,'item_id,qty,source_line_id,uom_id',uuid))return false;
  const lines=value as Record<string,unknown>[];
  return lines.every(l=>uuid(l.source_line_id))&&new Set(lines.map(l=>String(l.source_line_id).toLowerCase())).size===lines.length;
}

const SHEET=['ISSUE','WASTE','COUNT','TRANSFER_OUT','TRANSFER_IN','TRANSFER_SETTLE','INPUT_USE','INPUT_RETURN','YIELD','LOT_DATE','TRANSFORM','SUPPLIER_RETURN'] as const;
const rest={transfer_id:'uuid',settlement_kind:['RECEIVED_LATER','RETURNED','LOST'],lines:'arrival_lines',reason:'text',actual_at:'instant',sheet_id:'uuid'} as const;
const waste={item_id:'uuid',lot_id:'uuid?',uom_id:'uuid',location_id:'uuid',qty:'decimal',disposition_kind:['DAMAGED','EXPIRED','SPOILED'],reason:'text',sheet_id:'uuid'} as const;
// A date that is not there: the lot has none. current_expiry_date is what the read showed, so a date changed meanwhile is refused.
const lotDate={lot_id:'uuid',current_expiry_date:'date?',expiry_date:'date?',reason:'text',sheet_id:'uuid'} as const;
const difference={count_id:'uuid',discrepancy_ids:'uuid_list',reason:'text'} as const;

export const STOCK_OPS = {
  // UI-B04-S4 (070): every command HELD by its writer; the key is the writer's own hold key
  b04_reserve_stock:H('ReserveStock','STOCK_SOURCE_NOT_ADMITTED'),
  b04_release_reservation:H('ReleaseReservation','STOCK_SOURCE_NOT_ADMITTED'),
  // E4 (123): a movement of an opening or a goods receipt goes back whole, once, after the review of exactly this request.
  // counted_at (K-215 (7)): of a delivery that a settled count saw, the moment of that count, as the list of movements gives it.
  request_stock_reversal:{...C('ReverseStockMovement',{movement_id:'uuid',reason:'text',evidence_id:'uuid',counted_at:'instant?',valid_until:'instant'}),requiresReads:['stock_movements']},
  b04_reverse_stock_movement:{...C('ReverseStockMovement',{movement_id:'uuid',reason:'text',evidence_id:'uuid',counted_at:'instant?',review_id:'uuid'}),requiresReads:['stock_movements']},
  // E5, E6 (158 to 160): the paper of an issue, a waste or a count is opened, then registered with the same two facts, at the site it belongs to.
  stock_places:R({location_id:'uuid?',after_account_id:'uuid?'}),
  // C-319 (194): goods kept by lot, and a wrong expiry date put right with a paper of kind LOT_DATE and another person's approval of exactly this.
  lots:R({after_lot_id:'uuid?'}),
  request_lot_expiry:{...C('CorrectLotExpiry',{...lotDate,valid_until:'instant'}),requiresReads:['lots']},
  correct_lot_expiry:{...C('CorrectLotExpiry',{...lotDate,review_id:'uuid'}),requiresReads:['lots']},
  open_stock_sheet:{...C('OpenEvidenceIntent',{sheet_kind:SHEET,sheet_no:'key',expires_at:'instant'}),requiresReads:['stock_places']},
  register_stock_sheet:{...C('RegisterStockSheetEvidence',{intent_id:'uuid',sheet_kind:SHEET,sheet_no:'key',captured_at:'instant'}),requiresReads:['stock_places']},
  // Waste: two reviews of exactly these goods; approved_limit is the highest value the approval covers, the value itself is the moment's.
  request_waste_approval:{...C('RecordDisposition',{...waste,approved_limit:'decimal',valid_until:'instant'}),requiresReads:['stock_places']},
  b04_record_disposition:{...C('RecordDisposition',waste),requiresReads:['stock_places']},
  // UI-B04-S5 (071): what is still held is HELD by its writer; the key is the writer's own hold key
  // C-209: the server finds the review of exactly these differences and this reason; the writer checks it again.
  stock_counts:R({count_id:'uuid?',after_count_id:'uuid?'}),
  request_count_approval:{...C('ApproveCountAdjustment',{...difference,approved_limit:'decimal',valid_until:'instant'}),requiresReads:['stock_counts']},
  b04_approve_count_adjustment:{...C('ApproveCountAdjustment',difference),requiresReads:['stock_counts']},
  // W-03 (224, 225): goods go from one place of a business to another. Who sends names the places and the goods, who receives says what arrived, and the rest is settled
  // by two people. The number of the shipment and of its lines is made here, and the amount of the approval is worked out from the books: nobody types them.
  stock_transfers:R({after_transfer_id:'uuid?',show:'key?'}),
  b04_dispatch_stock:{...C('DispatchStock',{from_location_id:'uuid',to_location_id:'uuid',lines:'transfer_lines',dispatched_at:'instant',sheet_id:'uuid'}),requiresReads:['stock_transfers','stock_places']},
  b04_confirm_receipt:{...C('ConfirmReceipt',{transfer_id:'uuid',lines:'arrival_lines',received_at:'instant',sheet_id:'uuid'}),requiresReads:['stock_transfers']},
  request_transfer_settlement_approval:{...C('SettleTransfer',{...rest,valid_until:'instant'}),requiresReads:['stock_transfers']},
  b04_settle_transfer:{...C('SettleTransfer',rest),requiresReads:['stock_transfers']},
  // Goods used up at the site they leave: purpose_ref is that site (K-152 (1)); any other purpose is held by the writer.
  b04_issue_stock:{...C('IssueStock',{location_id:'uuid',purpose_ref:'uuid',lines:'issue_lines',actual_at:'instant',sheet_id:'uuid'}),requiresReads:['stock_places']},
  b04_move_stock_within_site:H('MoveStockWithinSite','STOCK_SOURCE_NOT_ADMITTED'),
  b04_record_count:{...C('RecordCount',{location_id:'uuid',snapshot_at:'instant',observations:'count_lines',sheet_id:'uuid'}),requiresReads:['stock_places']},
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
