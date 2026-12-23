import {H} from './ops-spec.ts';

export const PURCHASING_OPS = {
  // UI-B04-S7 (073): every command HELD by its writer; the key is the writer's own hold key
  b04_approve_supplier_qualification:H('ApproveSupplierQualification','EVIDENCE_PRODUCER_HELD'),
  b04_authorize_purchase:H('AuthorizePurchase','MASTER_CONTRACT_GAP'),
  b04_certify_grower_delivery:H('CertifyGrowerDelivery','FORWARD_LINK_HELD'),
  b04_close_purchase_order:H('ClosePurchaseOrder','POSTING_NOT_ADMITTED'),
  b04_match_supplier_invoice:H('MatchSupplierInvoice','POSTING_NOT_ADMITTED'),
  b04_publish_rfq:H('PublishRFQ','PURCHASE_REQUEST_SOURCE_HELD'),
  b04_record_receipt_evidence:H('RecordReceiptEvidence','EVIDENCE_PRODUCER_HELD'),
  b04_record_supplier_quote:H('RecordSupplierQuote','EVIDENCE_PRODUCER_HELD'),
  b04_record_trade_document:H('RecordTradeDocument','FORWARD_LINK_HELD'),
  b04_register_trade_shipment:H('RegisterTradeShipment','FORWARD_LINK_HELD'),
  b04_resolve_advance:H('ResolveAdvance','FORWARD_LINK_HELD'),
  b04_return_supplier_goods:H('ReturnSupplierGoods','STOCK_SOURCE_NOT_ADMITTED'),
  b04_record_purchase_request:H('RecordPurchaseRequest','DEMAND_SOURCE_HELD'),
  b04_register_non_invoice_supplier_credit_basis:H('RegisterNonInvoiceSupplierCreditBasis','EVIDENCE_PRODUCER_HELD'),
};
