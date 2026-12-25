import type {OpSpec} from './workspace-console-route.ts';

// B42 and B46 use the selected business, optionally narrowed to one site.
const ledgerRead = ():OpSpec => ({
  kind:'read', outcome:'SUPPORTED', fields:{business_id:'uuid',site_id:'uuid?',from_at:'as_of?',as_of:'as_of?',page:'int?',snapshot:'hash?'}
});
// R1 (#181): B22 and S06 read stock on hand for the selected business, optionally one site; the valuation has the same shape.
const stockRead = ():OpSpec => ({
  kind:'read', outcome:'SUPPORTED', fields:{business_id:'uuid',site_id:'uuid?',as_of:'as_of?',page:'int?',snapshot:'hash?'}
});
export const REPORT_OPS = {journals:ledgerRead(), trial_balance:ledgerRead(), stock_on_hand:stockRead(), stock_valuation:stockRead(),
  // E4: goods receipts (B18, S07) and every stock movement with its reversal (B30)
  receipts:stockRead(), stock_movements:stockRead(),
  // R3 (#183): what the business owes its suppliers. Same shape as the stock reads.
  supplier_bills:stockRead(), supplier_payables:stockRead(), supplier_payments:stockRead(),
  // R4: sales (B31), what customers owe and paid (B37, B40), and the day of each shop (B46); same shape
  sales:stockRead(), customer_dues:stockRead(), customer_payments:stockRead(), daily_sales:stockRead(), below_cost:stockRead()};
