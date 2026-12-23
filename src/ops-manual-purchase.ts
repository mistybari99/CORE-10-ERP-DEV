import type {OpSpec} from './ops-spec.ts';
import {isUuid} from './contract.ts';

// Migration 103 is a distinct synthetic action. It never accepts the 091 demand_ref.
export const MANUAL_PURCHASE_OPS = {
  manual_purchase_options:{kind:'read', outcome:'SUPPORTED', fields:{business_id:'uuid?',page:'int?'}},
  purchase_requests:{kind:'read', outcome:'SUPPORTED', fields:{business_id:'uuid?',site_id:'uuid',page:'int?',purchase_request_id:'uuid?',after_request_id:'uuid?'}},
  record_purchase_request_synthetic:{
    kind:'command',requiresReads:['manual_purchase_options','purchase_requests'], outcome:'SUPPORTED', action:'RecordPurchaseRequestSynthetic',
    fields:{business_id:'uuid?',entity_id:'uuid',site_id:'uuid',needed_at:'purchase_time',reason:'purchase_reason',lines:'purchase_lines'}
  }
} satisfies Record<string,OpSpec>;

export function validPurchaseLines(value:unknown):boolean {
  if(!Array.isArray(value)||value.length<1||value.length>1000)return false;
  for(const [i,line] of value.entries()){
    if(!line||typeof line!=='object'||Object.getPrototypeOf(line)!==Object.prototype||
       Object.keys(line).length!==5||line.line_no!==i+1||!isUuid(line.item_id)||!isUuid(line.uom_id)||
       typeof line.description!=='string'||!line.description||line.description.length>1000||
       line.description.trim()!==line.description||typeof line.qty!=='string'||line.qty==='0'||
       !/^(0|[1-9][0-9]{0,25})(\.[0-9]{0,11}[1-9])?$/.test(line.qty))return false;
  }
  return true;
}
