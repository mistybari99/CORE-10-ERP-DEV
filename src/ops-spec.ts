export type Outcome='SUPPORTED'|'HELD'|'REAL_ONLY';
export type Rule='uuid'|'uuid?'|'key'|'key?'|'text'|'text?'|'date'|'instant'|'instant?'|'decimal'|'decimal?'|'int'|'int?'|'bool'|'uuid[]'|'key[]'|'text[]?'|'values'|'hash'|'selectors'|'purchase_reason'|'purchase_time'|'purchase_lines'|'ledger_lines'|'intent_text'|'expiry'|'source_description'|'evidence_bytes'|'as_of'|'as_of?'|'hash?'|readonly string[];
export type Rule='uuid'|'uuid?'|'key'|'key?'|'text'|'text?'|'date'|'instant'|'instant?'|'decimal'|'decimal?'|'int'|'int?'|'bool'|'uuid[]'|'key[]'|'text[]?'|'values'|'hash'|'selectors'|'purchase_reason'|'purchase_time'|'purchase_lines'|'ledger_lines'|'model_input'|'intent_text'|'expiry'|'opening_mappings'|'source_description'|'evidence_bytes'|'as_of'|'as_of?'|'hash?'|readonly string[];
export interface OpSpec{readonly kind:'read'|'command';readonly outcome:Outcome;readonly action?:string;readonly reason?:string;readonly requiresReads?:readonly string[];readonly fields:Readonly<Record<string,Rule>>}
export const R=(fields:Record<string,Rule>={},action?:string):OpSpec=>({kind:'read',outcome:'SUPPORTED',fields,...(action?{action}:{})});
export const C=(action:string,fields:Record<string,Rule>):OpSpec=>({kind:'command',outcome:'SUPPORTED',action,fields});
// A HELD command is listed so the screen can show it (disabled, with the plain reason); its key is the writer's own hold key.
export const H=(action:string,reason:string):OpSpec=>({kind:'command',outcome:'HELD',action,reason,fields:{}});
