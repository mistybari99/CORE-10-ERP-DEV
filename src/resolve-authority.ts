// CFG-06-ResolveScope row 16. This is a private projection of the actor's own
// direct root deny for the two selected IAM reads. It never yields an ALLOW.
import type postgres from 'postgres';
import {semanticHash} from './contract.ts';
import type {ResolveScopeRequest} from './resolve-scope.ts';

export interface DenySource {
  dispatch_id:'CFG-06-ResolveScope';
  action_version:'0.4-semantic-audit-candidate';
  grant_schema_sha256:string;
  tenant_id:string;
  principal_id:string;
  membership_id:string;
  grant:{id:string;version:string;scope_id:string;action_key:string;effect:'DENY';
    parent_grant_id:null;valid_from:string;valid_to:string|null};
}
export interface DirectScopeDenial {
  allowed:false;
  source:DenySource;
  projection_digest:string;
}
export async function readDirectScopeDenial(sql:postgres.ISql,subject:string,actor:string,request:ResolveScopeRequest,
  basisOf:(subject:string,tenantId:string,scopeId:string,action:string)=>Promise<DenySource|null> = async (s,t,sc,a)=>(await sql<{basis:DenySource|null}[]>`
    SELECT iam.direct_root_deny_basis(${s}::text,${t}::uuid,${sc}::uuid,${a}::text) AS basis`)[0]?.basis ?? null)
  :Promise<DirectScopeDenial|null> {
  const {envelope,payload}=request;
  // A distinct record, field, policy, amount or dimension needs its own
  // resolution. Observing a grant row cannot classify such a request.
  if (!['SwitchContext','ResolveScope'].includes(payload.action_key)
      || Object.keys(payload).some(key=>key!=='scope_id' && key!=='action_key')
      || [envelope.entity_id,envelope.business_id,envelope.site_id,envelope.location_id,envelope.aggregate_id,
          envelope.expected_version,envelope.policy_version_id,envelope.evidence_ids,envelope.occurrence_id,envelope.origin_id]
          .some(v=>v!==undefined)) return null;
  const source=await basisOf(subject,envelope.tenant_id,envelope.scope_id,payload.action_key);
  if (!source || source.principal_id!==actor.toLowerCase() || source.tenant_id!==envelope.tenant_id.toLowerCase()
      || source.grant.scope_id!==payload.scope_id.toLowerCase() || source.grant.action_key!==payload.action_key
      || source.grant.effect!=='DENY' || source.grant.parent_grant_id!==null) return null;
  if (source.grant.valid_to!==null && BigInt(Date.now())*1000n>=BigInt(source.grant.valid_to)) return null;
  return {allowed:false,source,projection_digest:semanticHash(source)};
}
