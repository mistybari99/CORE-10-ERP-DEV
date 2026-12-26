import {R,C} from './ops-spec.ts';

// The lines of a price list and of a sale, and where each shop sells from, checked before any database call. Amounts stay decimal strings with the
// digits of the writers (175, 176, 177). What a line may name but the writers hold (services, lots, serials, reservations) is not offered here.
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const objects=(value:unknown,most:number,keys:readonly string[]):value is Record<string,unknown>[]=>Array.isArray(value)&&value.length<=most&&
  value.every(l=>plain(l)&&Object.keys(l).sort().join()===[...keys,...(Object.hasOwn(l,'requested_price')&&keys.includes('line_key')?['requested_price']:[])].sort().join());
const shaped=(v:unknown,shape:RegExp)=>typeof v==='string'&&shape.test(v);
const above=(v:unknown,shape:RegExp)=>shaped(v,shape)&&/[1-9]/.test(v as string);
const QTY=/^(0|[1-9]\d{0,25})(\.\d{1,12})?$/,PRICE=/^(0|[1-9]\d{0,19})(\.\d{1,8})?$/;
export function validPriceLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  return objects(value,1000,['item_id','uom_id','unit_price'])&&value.length>=1&&value.every(l=>uuid(l.item_id)&&uuid(l.uom_id)&&above(l.unit_price,PRICE))&&
    new Set(value.map(l=>(l.item_id+' '+l.uom_id).toLowerCase())).size===value.length;
}
// A lower price a customer is given is named on the line; a price of nothing is allowed there, and the business's own ceiling decides.
export function validSaleLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  return objects(value,1000,['line_key','item_id','uom_id','qty'])&&value.length>=1&&value.every(l=>shaped(l.line_key,/^[A-Za-z0-9_.:/-]{1,160}$/)&&uuid(l.item_id)&&uuid(l.uom_id)&&
    above(l.qty,QTY)&&(!Object.hasOwn(l,'requested_price')||shaped(l.requested_price,PRICE)))&&new Set(value.map(l=>l.line_key)).size===value.length;
}
// What comes back: how much of which line of the sale, and whether it goes to stock or is thrown away. What is spoiled never goes back to stock.
export function validReturnLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  return objects(value,1000,['original_line_id','qty','uom_id','condition','disposition'])&&value.length>=1&&value.every(l=>uuid(l.original_line_id)&&uuid(l.uom_id)&&above(l.qty,QTY)&&
    (l.condition==='GOOD'||l.condition==='DAMAGED')&&(l.disposition==='DISCARD'||l.disposition==='RESTOCK'&&l.condition==='GOOD'));
}
export function validSellFrom(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  return objects(value,500,['site_id','location_id'])&&value.every(l=>uuid(l.site_id)&&uuid(l.location_id))&&new Set(value.map(l=>String(l.site_id).toLowerCase())).size===value.length;
}

const slip={order_id:'uuid',reason:'text',return_lines:'return_lines?',paper_no:'text'} as const;
export const SALES_OPS = {
  // B32 (175, 176, 179): the price lists and the sales options of one business, with everything their two screens choose from.
  sales_setup:R({business_id:'uuid',price_rule_id:'uuid?',find:'text?'}),
  // An option that is not sent keeps its value; the revision is the one the read gave, 0 when nobody has set anything yet.
  set_sales_settings:{...C('SetSalesSettings',{business_id:'uuid',expected_revision:'int',walk_in_customer_id:'uuid?',price_needs_second_person:'bool?',max_discount_percent:'decimal?',
    customer_credit_allowed:'bool?',walk_in_unpaid_stops_next_sale:'bool?',cash_only_into_own_drawer:'bool?',sale_below_cost_stops:'bool?',return_paper_required:'bool?',customer_advance_allowed:'bool?',return_days_limit:'day_limit?',sell_from:'sell_from?'}),requiresReads:['sales_setup']},
  // replaces_waiting: this list takes the place of one that was published and has not started yet.
  // A list is prepared first and published after: by the same person, or by another one where the business has chosen so.
  prepare_price_list:{...C('PreparePriceList',{scope_id:'uuid',expected_revision:'int',lines:'price_lines',note:'text?',replaces_waiting:'bool?'}),requiresReads:['sales_setup']},
  approve_price:{...C('ApprovePrice',{scope_id:'uuid',price_rule_id:'uuid',effective_from:'instant',proof_id:'uuid'}),requiresReads:['sales_setup']},
  // S12 (177, 179): a sale at the counter: goods, cost, income and what the customer owes in one transaction. The price is the published one.
  sales_counter:R({business_id:'uuid',site_id:'uuid',find:'text?'}),
  sale:R({order_id:'uuid'}),
  // S13, B43 (209): one shop and one business day: drawers, sales, cash, stock and what is still open. Closing a day is this read and the count of each drawer.
  shop_day:R({business_id:'uuid',site_id:'uuid',day:'date?'}),
  commit_order:{...C('CommitOrder',{customer_id:'uuid',price_version_id:'uuid',cash_shift_id:'uuid',currency:'key',channel:['COUNTER'],delivery_method:['HAND_OVER'],order_lines:'sale_lines'}),
    requiresReads:['sales_counter']},
  // B31 (187, 188): the slip the customer signed, where the business asks for one: opened and registered before the approval is asked for. It names the whole
  // return, so its fields are those of the request; with return_lines it is some of the goods, without them the whole sale.
  open_return_slip:{...C('OpenEvidenceIntent',{...slip,expires_at:'instant'}),requiresReads:['sale']},
  register_return_slip:{...C('RegisterSaleReturnEvidence',{...slip,intent_id:'uuid',captured_at:'instant'}),requiresReads:['sale']},
  // B31 (180): a whole sale taken back. The approval is asked for exactly this sale and this reason; the same request is then carried out.
  request_sale_return_approval:{...C('CancelOrder',{order_id:'uuid',reason:'text',evidence_id:'uuid?',valid_until:'instant'}),requiresReads:['sale']},
  cancel_order:{...C('CancelOrder',{order_id:'uuid',reason:'text',evidence_id:'uuid?',review_id:'uuid?'}),requiresReads:['sale']},
  // B31 (184, 185): some of the goods come back. Asked for and carried out in the same way; each return needs its own approval.
  request_part_return_approval:{...C('AcceptReturn',{order_id:'uuid',reason:'text',return_lines:'return_lines',evidence_ids:'uuid[]?',valid_until:'instant'}),requiresReads:['sale']},
  accept_return:{...C('AcceptReturn',{order_id:'uuid',reason:'text',return_lines:'return_lines',evidence_ids:'uuid[]?',review_id:'uuid?'}),requiresReads:['sale']},
};
