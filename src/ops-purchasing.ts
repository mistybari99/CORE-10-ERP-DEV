import {R,C,H} from './ops-spec.ts';

// The lines of an order and of a goods receipt, checked before any database call. Amounts stay decimal strings; the digits are the writer's own
// (135, 137). What a line may name but the writers hold (services, serials, inspection) is not offered here.
const objects=(value:unknown,keys:string)=>Array.isArray(value)&&value.length>=1&&value.length<=1000&&
  value.every(l=>!!l&&typeof l==='object'&&!Array.isArray(l)&&Object.keys(l).sort().join()===keys);
const amount=(v:unknown,shape:RegExp)=>typeof v==='string'&&shape.test(v)&&/[1-9]/.test(v);
const LOT=/^[A-Za-z0-9_.:/-]{1,160}$/,day=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().startsWith(v);
const QTY=/^(0|[1-9]\d{0,25})(\.\d{1,12})?$/,PRICE=/^(0|[1-9]\d{0,19})(\.\d{1,8})?$/;
export function validOrderLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  if(!objects(value,'item_id,line_key,qty,unit_price,uom_id'))return false;
  const lines=value as Record<string,unknown>[];
  return lines.every(l=>typeof l.line_key==='string'&&/^[A-Za-z0-9_.:/-]{1,160}$/.test(l.line_key)&&uuid(l.item_id)&&uuid(l.uom_id)&&
    amount(l.qty,QTY)&&amount(l.unit_price,PRICE))&&new Set(lines.map(l=>l.line_key)).size===lines.length;
}
// 166: goods kept by lot also say which lot came, as printed on them, and its expiry date; a date alone names nothing
const lotted=(value:unknown):value is Record<string,unknown>[]=>Array.isArray(value)&&value.every(l=>!!l&&typeof l==='object'&&!Array.isArray(l)&&
  (l.lot_code===undefined?l.expiry_date===undefined:typeof l.lot_code==='string'&&LOT.test(l.lot_code))&&(l.expiry_date===undefined||day(l.expiry_date)));
export function validReceiptLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  return lotted(value)&&objects(value.map(({lot_code:_,expiry_date:__,...l})=>l),'condition,location_id,po_line_id,qty_received,uom_id')&&(value as Record<string,unknown>[]).every(l=>
    uuid(l.po_line_id)&&uuid(l.uom_id)&&uuid(l.location_id)&&amount(l.qty_received,QTY)&&
    typeof l.condition==='string'&&['ACCEPTED','DAMAGED','REJECTED','HOLD'].includes(l.condition));
}

// Goods bought without an order (141): an order's line, where its goods were put, and which lot they are where goods are kept by lot.
export function validBoughtLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  return lotted(value)&&value.every(l=>uuid(l.location_id))&&validOrderLines(value.map(({location_id:_,lot_code:__,expiry_date:___,...l})=>l),uuid);
}

// A supplier's bill (145): per order line the quantity, price and tax as billed, and which received goods it is for.
export function validInvoiceLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  return objects(value,'po_line_id,qty,receipt_allocations,tax_amount,unit_price')&&(value as Record<string,unknown>[]).every(l=>
    uuid(l.po_line_id)&&amount(l.qty,QTY)&&typeof l.unit_price==='string'&&PRICE.test(l.unit_price)&&typeof l.tax_amount==='string'&&PRICE.test(l.tax_amount)&&
    objects(l.receipt_allocations,'quantity,receipt_line_id,uom_id')&&(l.receipt_allocations as Record<string,unknown>[]).every(a=>
      uuid(a.receipt_line_id)&&uuid(a.uom_id)&&amount(a.quantity,QTY)));
}

// Goods that go back to a supplier (C-205): how much of which line of the delivery and in what condition, each line once. Goods kept by lot also name their lot.
export function validSupplierReturnLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  return Array.isArray(value)&&value.every(l=>!!l&&typeof l==='object'&&!Array.isArray(l)&&(!Object.hasOwn(l,'lot_id')||uuid(l.lot_id)))&&
    objects(value.map(({lot_id:_,...l})=>l),'condition,qty,receipt_line_id,uom_id')&&(value as Record<string,unknown>[]).every(l=>
    uuid(l.receipt_line_id)&&uuid(l.uom_id)&&amount(l.qty,QTY)&&typeof l.condition==='string'&&['GOOD','DAMAGED','EXPIRED','SPOILED','WRONG_GOODS'].includes(l.condition))&&
    new Set(value.map(l=>String(l.receipt_line_id).toLowerCase())).size===value.length;
}
// C-298: of which line of a return, on which line of which bill, how much. Each pair once.
export function validCreditLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  return objects(value,'original_invoice_line_id,qty,return_line_id')&&(value as Record<string,unknown>[]).every(l=>uuid(l.return_line_id)&&uuid(l.original_invoice_line_id)&&amount(l.qty,QTY))&&
    new Set((value as Record<string,unknown>[]).map(l=>(String(l.return_line_id)+String(l.original_invoice_line_id)).toLowerCase())).size===(value as unknown[]).length;
}

const order={entity_id:'uuid',supplier_id:'uuid',currency:'key',approved_limit:'decimal',lines:'order_lines'} as const;
const receipt={po_id:'uuid',note_id:'uuid',actual_at:'instant',receipt_lines:'receipt_lines'} as const;
const slip={supplier_id:'uuid',slip_no:'key',total:'decimal'} as const;
const sentBack={receipt_id:'uuid',lines:'supplier_return_lines',reason:'text',sheet_id:'uuid'} as const;
// the supplier's credit note, as its own paper says it
const creditPaper={supplier_id:'uuid',supplier_credit_number:'text',amount:'decimal',currency:'key',actual_at:'expiry'} as const;
const credit={supplier_return_id:'uuid',original_supplier_document_id:'uuid',supplier_credit_number:'text',amount:'decimal',currency:'key',credit_lines:'credit_lines',actual_at:'expiry',evidence_id:'uuid',other_credit_notes:'uuid[]?'} as const;
// K-223: a credit note that was written wrong, by the note and the reason a person writes
const creditBack={supplier_credit_note_id:'uuid',reason:'text'} as const;
const bought={supplier_id:'uuid',slip_id:'uuid',bought_at:'instant',lines:'bought_lines'} as const;

export const PURCHASING_OPS = {
  // UI-B04-S7 (073): every command HELD by its writer; the key is the writer's own hold key
  b04_approve_supplier_qualification:H('ApproveSupplierQualification','EVIDENCE_PRODUCER_HELD'),
  // E4 (135): an order. The approval is for the highest amount and the digest the server computes; the same request is then sent to the writer.
  purchase_orders:R({po_id:'uuid?',after_po_id:'uuid?'}),
  request_purchase_approval:{...C('AuthorizePurchase',{...order,valid_until:'instant'}),requiresReads:['purchase_orders']},
  b04_authorize_purchase:{...C('AuthorizePurchase',order),requiresReads:['purchase_orders']},
  b04_certify_grower_delivery:H('CertifyGrowerDelivery','FORWARD_LINK_HELD'),
  b04_close_purchase_order:H('ClosePurchaseOrder','POSTING_NOT_ADMITTED'),
  // R3 (145, 146): a supplier's bill for goods received. It posts when it agrees with order and receipt; otherwise it is stored HELD, and
  // supplier_invoices shows it to another person, who releases it (naming the bills it resembles) or withdraws it.
  supplier_invoices:R({entity_id:'uuid?',po_id:'uuid?',after_match_id:'uuid?'}),
  b04_match_supplier_invoice:{...C('MatchSupplierInvoice',{po_id:'uuid',supplier_id:'uuid',invoice_number:'text',invoice_date:'date',currency:'key',receipt_ids:'uuid[]',
    invoice_lines:'invoice_lines'}),requiresReads:['supplier_invoices']},
  b04_resolve_invoice_match:{...C('ResolveInvoiceMatch',{match_id:'uuid',decision:['RELEASE','WITHDRAW'],reason:'text',other_bill_ids:'uuid[]?'}),requiresReads:['supplier_invoices']},
  b04_publish_rfq:H('PublishRFQ','PURCHASE_REQUEST_SOURCE_HELD'),
  // E4 (136, 137): goods arrive at a site. The delivery note is opened, then registered with the same two facts; the receipt names the note.
  // Goods above the order need the approval of exactly this receipt at the tenant root (request_receipt_approval).
  open_delivery_note:{...C('OpenEvidenceIntent',{po_id:'uuid',note_no:'key',expires_at:'instant'}),requiresReads:['purchase_orders']},
  register_delivery_note:{...C('RegisterGoodsReceiptEvidence',{intent_id:'uuid',po_id:'uuid',note_no:'key',captured_at:'instant'}),requiresReads:['purchase_orders']},
  request_receipt_approval:{...C('RecordReceiptEvidence',{...receipt,valid_until:'instant'}),requiresReads:['purchase_orders']},
  b04_record_receipt_evidence:{...C('RecordReceiptEvidence',receipt),requiresReads:['purchase_orders']},
  // K-138 (141): goods bought at the market. The purchase slip is opened, then registered at the site with the same three facts. The purchase names the
  // slip, always needs the approval of another person, and is order and receipt at once; it is sent at the tenant root.
  direct_purchases:R(),
  open_purchase_slip:{...C('OpenEvidenceIntent',{...slip,expires_at:'instant'}),requiresReads:['direct_purchases']},
  register_purchase_slip:{...C('RegisterGoodsReceiptEvidence',{intent_id:'uuid',...slip,captured_at:'instant'}),requiresReads:['direct_purchases']},
  // C-320: a slip typed wrongly that made no purchase. No goods and no money move, so nobody else is asked; the slip stays readable with the reason.
  withdraw_purchase_slip:{...C('WithdrawPurchaseSlip',{slip_id:'uuid',reason:'text'}),requiresReads:['direct_purchases']},
  request_direct_purchase_approval:{...C('RecordDirectPurchase',{...bought,valid_until:'instant'}),requiresReads:['direct_purchases']},
  b04_record_direct_purchase:{...C('RecordDirectPurchase',bought),requiresReads:['direct_purchases']},
  b04_record_supplier_quote:H('RecordSupplierQuote','EVIDENCE_PRODUCER_HELD'),
  b04_record_trade_document:H('RecordTradeDocument','FORWARD_LINK_HELD'),
  b04_register_trade_shipment:H('RegisterTradeShipment','FORWARD_LINK_HELD'),
  b04_resolve_advance:H('ResolveAdvance','FORWARD_LINK_HELD'),
  // C-205 (K-220): goods go back to a supplier. supplier_returns gives the deliveries, of the one that is named every line with its units, and the free papers; the amount of the approval is
  // worked out from the delivery. The paper is a stock sheet of the kind SUPPLIER_RETURN at the site that received the goods.
  supplier_returns:R({business_id:'uuid?',site_id:'uuid?',receipt_id:'uuid?',after_receipt_id:'uuid?'}),
  request_supplier_return_approval:{...C('ReturnSupplierGoods',{...sentBack,valid_until:'instant'}),requiresReads:['supplier_returns']},
  b04_return_supplier_goods:{...C('ReturnSupplierGoods',sentBack),requiresReads:['supplier_returns']},
  // C-298 (K-221): the supplier's credit note for goods that went back and were billed. supplier_credits gives the returns that wait for one, with the bill, the lines and the amount that fits; its `request`
  // is the command's own, and the paper adds its number, its date and itself. The paper is registered at the legal entity; another person always agrees, asked at the tenant root.
  supplier_credits:R({entity_id:'uuid?',supplier_id:'uuid?',supplier_return_id:'uuid?',original_supplier_document_id:'uuid?',credit_lines:'credit_lines?'}),
  open_supplier_credit_paper:{...C('OpenEvidenceIntent',{...creditPaper,expires_at:'instant'}),requiresReads:['supplier_credits']},
  register_supplier_credit_paper:{...C('RegisterBankPaymentEvidence',{...creditPaper,intent_id:'uuid',captured_at:'instant'}),requiresReads:['supplier_credits']},
  request_supplier_credit_approval:{...C('RecognizeSupplierCreditNote',{...credit,valid_until:'instant'}),requiresReads:['supplier_credits']},
  recognize_supplier_credit_note:{...C('RecognizeSupplierCreditNote',credit),requiresReads:['supplier_credits']},
  // K-223: a credit note written wrong is taken back whole, with the reason and another person's approval. The bill asks for the amount again, and the goods wait for the right credit note in supplier_credits.
  supplier_credits_back:R({entity_id:'uuid?',supplier_id:'uuid?',supplier_credit_note_id:'uuid?'}),
  request_supplier_credit_back_approval:{...C('ReverseSupplierCreditNote',{...creditBack,valid_until:'instant'}),requiresReads:['supplier_credits_back']},
  reverse_supplier_credit_note:{...C('ReverseSupplierCreditNote',creditBack),requiresReads:['supplier_credits_back']},
  b04_record_purchase_request:H('RecordPurchaseRequest','DEMAND_SOURCE_HELD'),
  b04_register_non_invoice_supplier_credit_basis:H('RegisterNonInvoiceSupplierCreditBasis','EVIDENCE_PRODUCER_HELD'),
};
