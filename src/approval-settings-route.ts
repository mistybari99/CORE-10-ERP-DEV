// Authorized native route for Owner-configurable approval settings (LOCAL CANDIDATE, unreviewed).
// POST /api/v1/approval-settings/{catalog|propose|withdraw|history|status}. It exists ONLY when a server wires in
// trusted dependencies (createApp(..., {approvalSettings})); the default server keeps every /api/v1 path denied.
//  * Authority is the injected SettingsAuthority (current signed Owner authority, bound to tenant/scope/operation).
//    Nothing client-supplied is trusted: the body may carry only tenant_id, scope_id, action_key and (propose) parameters.
//  * The mandatory-review requirement is derived by the trusted `mandatoryReview` resolver, NEVER from the request.
//    A resolver that cannot answer (null) holds the operation. A body field named mandatory_review is rejected outright.
//  * Responses are minimal and uniform on refusal ({code:'held'}); internal reasons, digests and authority ids are not leaked.
//  * A proposal is never an effective policy: `status` reports EFFECTIVE only through the injected origination check.
import {isUuid} from './contract.ts';
import {key} from './native-wire.ts';
import type {SettingsStatus,SettingsVersion,createApprovalSettingsService} from './approval-settings.ts';

export interface ApprovalSettingsRouteDeps {
  readonly service:ReturnType<typeof createApprovalSettingsService>;
  // Trusted server derivation (e.g. from the published policy/trust configuration for this tenant+action). null = unknown => held.
  readonly mandatoryReview:(authorization:string,tenantId:string,scopeId:string,actionKey:string)=>Promise<boolean|null>;
  // Origination-backed effectiveness (approvalQualifierFor/verifyCurrent). Absent => nothing is ever EFFECTIVE.
  readonly isEffective?:(v:Readonly<SettingsVersion>,authorization:string)=>Promise<boolean>;
}
export interface RouteRequest {readonly method:string;readonly path:string;readonly authorization:string|undefined;readonly body:unknown}
export interface RouteResponse {readonly status:number;readonly body:unknown}
const PREFIX='/api/v1/approval-settings/';
const OPS=new Set(['catalog','propose','withdraw','history','status']);
const held:RouteResponse=Object.freeze({status:403,body:Object.freeze({code:'held',effect_refs:Object.freeze([])})});
const invalid:RouteResponse=Object.freeze({status:400,body:Object.freeze({code:'invalid_request',effect_refs:Object.freeze([])})});
const noAuth:RouteResponse=Object.freeze({status:401,body:Object.freeze({code:'unauthenticated',effect_refs:Object.freeze([])})});
const exact=(o:object,allowed:readonly string[])=>Object.keys(o).every(k=>allowed.includes(k))&&allowed.every(k=>k in o);
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const publicVersion=(v:Readonly<SettingsVersion>)=>({id:v.id,version_no:v.versionNo,state:v.state,supersedes_id:v.supersedesId,parameters:v.parameters,
  base_policy_version_id:v.basePolicyVersionId,actor_id:v.actorId,at:v.at,chain:v.chain});

export function createApprovalSettingsRoute(deps:ApprovalSettingsRouteDeps){
  return async function handle(req:RouteRequest):Promise<RouteResponse|null>{
    if(!req.path.startsWith(PREFIX))return null;
    const op=req.path.slice(PREFIX.length);
    if(!OPS.has(op)||req.method!=='POST')return held; // unknown or wrong method under this prefix: denied, never 404-probe-able
    const authorization=req.authorization;
    if(typeof authorization!=='string'||!authorization.length)return noAuth;
    if(!plain(req.body))return invalid;
    const body=req.body;
    const base=op==='propose'?['tenant_id','scope_id','action_key','parameters']:['tenant_id','scope_id','action_key'];
    // Rejects unknown fields (including any client attempt to supply mandatory_review) and missing fields.
    if(!exact(body,base))return invalid;
    const {tenant_id:tenantId,scope_id:scopeId,action_key:actionKey}=body as Record<string,string>;
    if(!isUuid(tenantId)||!isUuid(scopeId)||typeof actionKey!=='string'||!key(actionKey))return invalid;
    try{
      if(op==='history'||op==='catalog'||op==='status'){
        // Reads are tenant-private and need current authority for READ on this exact tenant/scope before anything is returned.
        if(!(await deps.service.authorizeRead(authorization,tenantId,scopeId,actionKey)))return held;
      }
      if(op==='history'){
        const h=await deps.service.history(tenantId,scopeId,actionKey,authorization);
        if(h.status!=='OK')return held;
        return {status:200,body:{versions:h.versions.map(publicVersion),effect_refs:[]}};
      }
      const mandatory=await deps.mandatoryReview(authorization,tenantId,scopeId,actionKey);
      if(typeof mandatory!=='boolean')return held; // trusted derivation unavailable => closed, never defaulted
      if(op==='catalog')return {status:200,body:{mandatory_review:mandatory,fields:deps.service.catalog(mandatory),effect_refs:[]}};
      if(op==='status'){
        const s:SettingsStatus=await deps.service.status(tenantId,scopeId,actionKey,deps.isEffective?v=>deps.isEffective!(v,authorization):undefined,authorization);
        return {status:200,body:{status:s,effect_refs:[]}};
      }
      if(op==='propose'){
        const v=await deps.service.propose(authorization,tenantId,scopeId,actionKey,mandatory,body.parameters);
        return {status:201,body:{version:publicVersion(v),effect_refs:[]}};
      }
      const v=await deps.service.withdraw(authorization,tenantId,scopeId,actionKey);
      return {status:200,body:{version:publicVersion(v),effect_refs:[]}};
    }catch{return held;} // uniform refusal; no reason, digest or authority detail leaves the server
  };
}
