import type {OpSpec} from './workspace-console-route.ts';

export const OPENING_R1_OPS={
  opening_staging:{kind:'read',outcome:'SUPPORTED',fields:{artifact_id:'uuid?'}},
  stage_opening_r1:{kind:'command',requiresRead:'opening_staging',action:'StageOpeningR1',outcome:'SUPPORTED',
    fields:{artifact_id:'uuid',source_hash:'hash',as_of:'expiry',template_version_id:'uuid',source_timezone:'key',
      blank_policy:['UNKNOWN_NOT_ZERO','REJECT_REQUIRED_BLANK'],mappings:'opening_mappings'}}
} satisfies Record<string,OpSpec>;

// 106 admits header row 1 and one-to-one mappings only. Conversions remain held.
export function validOpeningMappings(value:unknown):boolean{
  if(!Array.isArray(value)||!value.length||value.length>300)return false;
  const sources=new Set<string>(),targets=new Set<string>();
  for(const m of value){
    if(!m||typeof m!=='object'||Object.getPrototypeOf(m)!==Object.prototype||Object.keys(m).length!==3||
       typeof m.required!=='boolean'||typeof m.source_column!=='string'||typeof m.target_key!=='string'||
       !/^[A-Za-z0-9_.:/-]{1,160}$/.test(m.source_column)||!/^[A-Za-z0-9_.:/-]{1,145}$/.test(m.target_key)||
       sources.has(m.source_column)||targets.has(m.target_key))return false;
    sources.add(m.source_column);targets.add(m.target_key);
  }
  return true;
}
