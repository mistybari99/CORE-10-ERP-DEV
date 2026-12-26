export type Outcome='SUPPORTED'|'HELD'|'REAL_ONLY';
export type Rule='uuid'|'uuid?'|'key'|'key?'|'text'|'text?'|'date'|'date?'|'instant'|'instant?'|'decimal'|'decimal?'|'int'|'int?'|'bool'|'uuid[]'|'uuid[]?'|'invoice_lines'|'payment_lines'|'key[]'|'text[]?'|'values'|'hash'|'selectors'|'purchase_reason'|'purchase_time'|'purchase_lines'|'ledger_lines'|'order_lines'|'receipt_lines'|'bought_lines'|'issue_lines'|'count_lines'|'price_lines'|'sale_lines'|'return_lines'|'return_lines?'|'day_limit?'|'sell_from?'|'bool?'|'uuid_list'|'uuid_or_null'|'intent_text'|'expiry'|'opening_mappings'|'source_description'|'evidence_bytes'|'as_of'|'as_of?'|'hash?'|readonly string[];
export interface OpSpec{readonly kind:'read'|'command';readonly outcome:Outcome;readonly action?:string;readonly reason?:string;readonly requiresReads?:readonly string[];readonly fields:Readonly<Record<string,Rule>>}
export const R=(fields:Record<string,Rule>={},action?:string):OpSpec=>({kind:'read',outcome:'SUPPORTED',fields,...(action?{action}:{})});
export const C=(action:string,fields:Record<string,Rule>):OpSpec=>({kind:'command',outcome:'SUPPORTED',action,fields});
// A HELD command is listed so the screen can show it (disabled, with the plain reason); its key is the writer's own hold key.
export const H=(action:string,reason:string):OpSpec=>({kind:'command',outcome:'HELD',action,reason,fields:{}});
