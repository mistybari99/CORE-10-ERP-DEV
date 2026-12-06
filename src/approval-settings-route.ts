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
import {validQuorum} from './approval-policy.ts';
import type {SettingsStatus,SettingsVersion,createApprovalSettingsService} from './approval-settings.ts';

export interface ApprovalSettingsRouteDeps {
  readonly service:ReturnType<typeof createApprovalSettingsService>;
  // Trusted server derivation (e.g. from the published policy/trust configuration for this tenant+action). null = unknown => held.
  readonly mandatoryReview:(authorization:string,tenantId:string,scopeId:string,actionKey:string)=>Promise<boolean|null>;
  // Origination-backed effectiveness (approvalQualifierFor/verifyCurrent). Absent => nothing is ever EFFECTIVE.
  readonly isEffective?:(v:Readonly<SettingsVersion>,authorization:string)=>Promise<boolean>;
  // Publication, adoption, effective-policy read and controlled lifecycle (CP07). Absent => those operations are denied.
  readonly lifecycle?:SettingsLifecycleDeps;
}
export interface SettingsLifecycleDeps {
  effective(authorization:string,tenantId:string,scopeId:string,actionKey:string):Promise<{settingsVersionId:string;versionNo:number;policyVersionId:string;adoptionId:string;
    parameters:Readonly<Record<string,unknown>>;effectiveFrom:Date;effectiveTo:Date|null}|null>;
  publishSettings(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;settingsVersionId:string;approvalId:string;ruleDefinitionId:string;proofId:string;
    effectiveFrom:Date;effectiveTo:Date|null;schemaVersion:string}):Promise<{publicationId:string;policyVersionId:string}>;
  adopt(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;publicationId:string}):Promise<{adoptionId:string;assignmentDigest:string}>;
  endSettings(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;kind:'REVOKE'|'SUSPEND'|'RESUME';reason:string}):Promise<{terminationId:string;seq:number;settingsVersionId:string}>;
  terminationHistory(authorization:string,tenantId:string,scopeId:string,actionKey:string):Promise<readonly {id:string;settingsVersionId:string;seq:number;kind:string;reason:string;actorId:string;at:string}[]>;
  // Native approval workflow (migration 036): request, independent review and registration, all as the verified subject. Absent => denied.
  requestDefinitionRegistration?(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;settingsVersionId:string;reviewUntil:Date;quorum?:number}):Promise<{requestId:string;stageId:string}>;
  requestPolicyPublication?(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;settingsVersionId:string;proofId:string;effectiveFrom:Date;effectiveTo:Date|null;reviewUntil:Date;quorum?:number}):Promise<{requestId:string;stageId:string}>;
  castReview?(i:{authorization:string;tenantId:string;requestId:string;decision:'APPROVE'|'REJECT'|'RETURN';reason:string}):Promise<{decisionId:string;stageState:string;requestState:string}>;
  registerDefinition?(i:{authorization:string;tenantId:string;scopeId:string;approvalId:string;versionKey:string;schemaVersion:string;artifactId:string}):Promise<{definitionId:string}>;
  // Support lifecycle configuration (migration 042, D1: REVERSIBLE | TERMINAL, no default). Request -> independent review (castReview) -> apply. Absent => denied.
  supportLifecycle?(authorization:string,tenantId:string,scopeId:string):Promise<{current:{settingId:string;versionNo:number;mode:string;effectiveFrom:Date}|null;
    versions:readonly {settingId:string;versionNo:number;mode:string;effectiveFrom:Date}[];requests:readonly {requestId:string;mode:string;state:string;at:Date}[]}>;
  requestSupportLifecycle?(i:{authorization:string;tenantId:string;scopeId:string;mode:'REVERSIBLE'|'TERMINAL';reviewUntil:Date}):Promise<{requestId:string;stageId:string}>;
  applySupportLifecycle?(i:{authorization:string;tenantId:string;scopeId:string;requestId:string}):Promise<{settingId:string;versionNo:number;mode:string;effectiveFrom:Date}>;
  // Read-only discoverability (migration 037): the workspace's registered actions and the caller's OWN capabilities. Absent => overview denied.
  overview?(authorization:string,tenantId:string,scopeId:string):Promise<{actions:readonly {actionKey:string;subjectKind:string}[];capabilities:readonly string[]}>;
}
export interface RouteRequest {readonly method:string;readonly path:string;readonly authorization:string|undefined;readonly body:unknown}
export interface RouteResponse {readonly status:number;readonly body:unknown}
const PREFIX='/api/v1/approval-settings/';
const OPS=new Set(['support-lifecycle','support-lifecycle-request','support-lifecycle-apply','overview','catalog','propose','withdraw','history','status','effective','lifecycle','publish','adopt','end','request-register','request-publish','vote','register']);
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const when=(v:unknown):Date|null=>typeof v==='string'&&ISO.test(v)&&!Number.isNaN(Date.parse(v))?new Date(v):null;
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
    if(op.startsWith('support-lifecycle')){
      // D1 SUPPORT_LIFECYCLE (migration 042). Tenant root only (the database refuses any other scope). No default: with no version, support grants are refused.
      const extra=op==='support-lifecycle-request'?['suspension_mode','review_until']:op==='support-lifecycle-apply'?['request_id']:[];
      if(!exact(body,['tenant_id','scope_id',...extra]))return invalid;
      const b=body as Record<string,unknown>,t=b.tenant_id,sc=b.scope_id;
      if(!isUuid(t)||!isUuid(sc))return invalid;
      const life=deps.lifecycle;
      try{
        if(op==='support-lifecycle'){
          if(!life?.supportLifecycle)return held;
          const v=await life.supportLifecycle(authorization,t,sc);
          const pub=(x:{settingId:string;versionNo:number;mode:string;effectiveFrom:Date})=>({setting_id:x.settingId,version_no:x.versionNo,suspension_mode:x.mode,effective_from:x.effectiveFrom.toISOString()});
          return {status:200,body:{current:v.current?pub(v.current):null,versions:v.versions.map(pub),
            requests:v.requests.map(r=>({request_id:r.requestId,suspension_mode:r.mode,state:r.state,at:r.at.toISOString()})),effect_refs:[]}};
        }
        if(op==='support-lifecycle-request'){
          const until=when(b.review_until);
          if(!['REVERSIBLE','TERMINAL'].includes(b.suspension_mode as string)||!until)return invalid;
          if(!life?.requestSupportLifecycle)return held;
          const r=await life.requestSupportLifecycle({authorization,tenantId:t,scopeId:sc,mode:b.suspension_mode as 'REVERSIBLE'|'TERMINAL',reviewUntil:until});
          return {status:201,body:{request_id:r.requestId,effect_refs:[]}};
        }
        if(!isUuid(b.request_id))return invalid;
        if(!life?.applySupportLifecycle)return held;
        const r=await life.applySupportLifecycle({authorization,tenantId:t,scopeId:sc,requestId:b.request_id as string});
        return {status:201,body:{setting_id:r.settingId,version_no:r.versionNo,suspension_mode:r.mode,effective_from:r.effectiveFrom.toISOString(),effect_refs:[]}};
      }catch{return held;}
    }
    if(op==='overview'){
      // Browse summary of one server-listed workspace: every registered action with its current state. Each action is summarised only after the
      // same READ authorization the single-action reads require; capabilities only steer which controls the browser shows (writes re-authorize).
      if(!exact(body,['tenant_id','scope_id']))return invalid;
      const {tenant_id:t,scope_id:sc}=body as Record<string,string>;
      if(!isUuid(t)||!isUuid(sc))return invalid;
      if(!deps.lifecycle?.overview)return held;
      try{
        const o=await deps.lifecycle.overview(authorization,t,sc);
        const money=(p:Readonly<Record<string,unknown>>)=>({threshold_amount:p.threshold_amount,currency:p.currency});
        // Actions are summarised concurrently, and within an action the independent reads run together after its READ check. The status is derived
        // from the very versions and effective settings read here, with the same rule as the service's status(): EFFECTIVE iff the effective
        // settings belong to a non-withdrawn proposal; otherwise PROPOSED iff the newest version is an open proposal; otherwise SETUP_REQUIRED.
        const summarise=async(a:{actionKey:string;subjectKind:string})=>{
          if(typeof a.actionKey!=='string'||!key(a.actionKey))return null;
          if(!(await deps.service.authorizeRead(authorization,t,sc,a.actionKey)))return null;
          const [h,e,events]=await Promise.all([deps.service.history(t,sc,a.actionKey,authorization),deps.lifecycle!.effective(authorization,t,sc,a.actionKey),
            deps.lifecycle!.terminationHistory(authorization,t,sc,a.actionKey)]);
          const versions=h.status==='OK'?h.versions:[];
          const withdrawn=new Set(versions.filter(v=>v.state==='WITHDRAWN').map(v=>v.supersedesId));
          // Without an injected effectiveness check nothing is ever EFFECTIVE (the route's contract); the check itself is the effective-settings read above.
          const live=e&&deps.isEffective?versions.find(v=>v.id===e.settingsVersionId&&v.state==='PROPOSED'&&!withdrawn.has(v.id)):undefined;
          const newest=versions.length?versions[versions.length-1]:null;
          const st:SettingsStatus=h.status!=='OK'?'SETUP_REQUIRED':live?'EFFECTIVE':newest&&newest.state==='PROPOSED'?'PROPOSED':'SETUP_REQUIRED';
          const lastEvent=events.length?events[events.length-1]:null;
          return {action_key:a.actionKey,subject_kind:a.subjectKind,status:st,versions:versions.length,
            latest:newest?{version_no:newest.versionNo,state:newest.state,...money(newest.parameters as Record<string,unknown>)}:null,
            effective:e?{version_no:e.versionNo,...money(e.parameters),effective_from:e.effectiveFrom.toISOString(),effective_to:e.effectiveTo?e.effectiveTo.toISOString():null}:null,
            last_event:lastEvent?{kind:lastEvent.kind,reason:lastEvent.reason,at:lastEvent.at}:null};
        };
        const actions=(await Promise.all(o.actions.map(summarise))).filter(x=>x!==null);
        return {status:200,body:{actions,capabilities:[...o.capabilities],effect_refs:[]}};
      }catch{return held;}
    }
    const EXTRA:Record<string,readonly string[]>={propose:['parameters'],publish:['settings_version_id','approval_id','rule_definition_id','proof_id','effective_from','effective_to','schema_version'],
      adopt:['publication_id'],end:['kind','reason'],'request-register':['settings_version_id','review_until'],
      'request-publish':['settings_version_id','proof_id','effective_from','effective_to','review_until'],vote:['request_id','decision','reason'],
      register:['approval_id','version_key','schema_version','artifact_id']};
    const base=['tenant_id','scope_id','action_key',...(EXTRA[op]??[])];
    // Rejects unknown fields (including any client attempt to supply mandatory_review) and missing fields.
    if(!exact(body,base))return invalid;
    const {tenant_id:tenantId,scope_id:scopeId,action_key:actionKey}=body as Record<string,string>;
    if(!isUuid(tenantId)||!isUuid(scopeId)||typeof actionKey!=='string'||!key(actionKey))return invalid;
    try{
      if(['effective','lifecycle','publish','adopt','end','request-register','request-publish','vote','register'].includes(op)&&!deps.lifecycle)return held;
      if(op==='history'||op==='catalog'||op==='status'||op==='effective'||op==='lifecycle'){
        // Reads are tenant-private and need current authority for READ on this exact tenant/scope before anything is returned.
        if(!(await deps.service.authorizeRead(authorization,tenantId,scopeId,actionKey)))return held;
      }
      if(op==='history'){
        const h=await deps.service.history(tenantId,scopeId,actionKey,authorization);
        if(h.status!=='OK')return held;
        return {status:200,body:{versions:h.versions.map(publicVersion),effect_refs:[]}};
      }
      if(op==='effective'){
        const e=await deps.lifecycle!.effective(authorization,tenantId,scopeId,actionKey);
        return {status:200,body:{effective:e?{settings_version_id:e.settingsVersionId,version_no:e.versionNo,policy_version_id:e.policyVersionId,adoption_id:e.adoptionId,parameters:e.parameters,
          effective_from:e.effectiveFrom.toISOString(),effective_to:e.effectiveTo?e.effectiveTo.toISOString():null}:null,effect_refs:[]}};
      }
      if(op==='lifecycle'){
        const t=await deps.lifecycle!.terminationHistory(authorization,tenantId,scopeId,actionKey);
        return {status:200,body:{events:t.map(x=>({id:x.id,settings_version_id:x.settingsVersionId,seq:x.seq,kind:x.kind,reason:x.reason,actor_id:x.actorId,at:x.at})),effect_refs:[]}};
      }
      if(op==='request-register'){
        const b=body as Record<string,unknown>,until=when(b.review_until);
        // M041: the quorum is derived by the database from the policy; the body cannot carry one.
        if(!isUuid(b.settings_version_id)||!until)return invalid;
        if(!deps.lifecycle!.requestDefinitionRegistration)return held;
        const r=await deps.lifecycle!.requestDefinitionRegistration({authorization,tenantId,scopeId,actionKey,settingsVersionId:b.settings_version_id as string,reviewUntil:until});
        return {status:201,body:{request_id:r.requestId,effect_refs:[]}};
      }
      if(op==='request-publish'){
        const b=body as Record<string,unknown>,until=when(b.review_until),from=when(b.effective_from),to=b.effective_to===null?null:when(b.effective_to);
        if(!isUuid(b.settings_version_id)||!isUuid(b.proof_id)||!until||!from||(b.effective_to!==null&&!to))return invalid;
        if(!deps.lifecycle!.requestPolicyPublication)return held;
        const r=await deps.lifecycle!.requestPolicyPublication({authorization,tenantId,scopeId,actionKey,settingsVersionId:b.settings_version_id as string,proofId:b.proof_id as string,
          effectiveFrom:from,effectiveTo:to,reviewUntil:until});
        return {status:201,body:{request_id:r.requestId,effect_refs:[]}};
      }
      if(op==='vote'){
        const b=body as Record<string,unknown>;
        if(!isUuid(b.request_id)||!['APPROVE','REJECT','RETURN'].includes(b.decision as string)||typeof b.reason!=='string'||b.reason.length<1||b.reason.length>4000)return invalid;
        if(!deps.lifecycle!.castReview)return held;
        // The reviewer is the verified subject; the stage, scope and quorum come from the stored request, never from this body.
        const r=await deps.lifecycle!.castReview({authorization,tenantId,requestId:b.request_id as string,decision:b.decision as 'APPROVE'|'REJECT'|'RETURN',reason:b.reason});
        return {status:201,body:{decision_id:r.decisionId,stage_state:r.stageState,request_state:r.requestState,effect_refs:[]}};
      }
      if(op==='register'){
        const b=body as Record<string,unknown>;
        if(!isUuid(b.approval_id)||!isUuid(b.artifact_id)||typeof b.version_key!=='string'||!key(b.version_key)||typeof b.schema_version!=='string'||!key(b.schema_version))return invalid;
        if(!deps.lifecycle!.registerDefinition)return held;
        const r=await deps.lifecycle!.registerDefinition({authorization,tenantId,scopeId,approvalId:b.approval_id as string,versionKey:b.version_key,schemaVersion:b.schema_version,artifactId:b.artifact_id as string});
        return {status:201,body:{rule_definition_id:r.definitionId,effect_refs:[]}};
      }
      if(op==='publish'){
        const b=body as Record<string,unknown>;
        const from=when(b.effective_from),to=b.effective_to===null?null:when(b.effective_to);
        if(![b.settings_version_id,b.approval_id,b.rule_definition_id,b.proof_id].every(isUuid)||!from||(b.effective_to!==null&&!to)||typeof b.schema_version!=='string'||!key(b.schema_version))return invalid;
        const r=await deps.lifecycle!.publishSettings({authorization,tenantId,scopeId,actionKey,settingsVersionId:b.settings_version_id as string,approvalId:b.approval_id as string,
          ruleDefinitionId:b.rule_definition_id as string,proofId:b.proof_id as string,effectiveFrom:from,effectiveTo:to,schemaVersion:b.schema_version});
        return {status:201,body:{publication_id:r.publicationId,policy_version_id:r.policyVersionId,effect_refs:[]}};
      }
      if(op==='adopt'){
        const b=body as Record<string,unknown>;if(!isUuid(b.publication_id))return invalid;
        const r=await deps.lifecycle!.adopt({authorization,tenantId,scopeId,actionKey,publicationId:b.publication_id as string});
        return {status:201,body:{adoption_id:r.adoptionId,effect_refs:[]}};
      }
      if(op==='end'){
        const b=body as Record<string,unknown>;
        if(!['REVOKE','SUSPEND','RESUME'].includes(b.kind as string)||typeof b.reason!=='string'||b.reason.length<1||b.reason.length>2000)return invalid;
        const r=await deps.lifecycle!.endSettings({authorization,tenantId,scopeId,actionKey,kind:b.kind as 'REVOKE'|'SUSPEND'|'RESUME',reason:b.reason});
        return {status:201,body:{termination_id:r.terminationId,seq:r.seq,effect_refs:[]}};
      }
      const mandatory=await deps.mandatoryReview(authorization,tenantId,scopeId,actionKey);
      if(typeof mandatory!=='boolean')return held; // trusted derivation unavailable => closed, never defaulted
      if(op==='catalog')return {status:200,body:{mandatory_review:mandatory,fields:deps.service.catalog(mandatory),effect_refs:[]}};
      if(op==='status'){
        const s:SettingsStatus=await deps.service.status(tenantId,scopeId,actionKey,deps.isEffective?v=>deps.isEffective!(v,authorization):undefined,authorization);
        return {status:200,body:{status:s,effect_refs:[]}};
      }
      if(op==='propose'){
        // M041: every new proposal states its reviewer quorum (versions proposed earlier stay readable but cannot drive new requests).
        // Refused like every other bad parameter (uniform 'held'), so it discloses nothing before or apart from the authority check.
        const params=body.parameters as Record<string,unknown>|null;
        if(!params||typeof params!=='object'||Array.isArray(params)||!validQuorum(params.required_reviewer_count))return held;
        const v=await deps.service.propose(authorization,tenantId,scopeId,actionKey,mandatory,body.parameters);
        return {status:201,body:{version:publicVersion(v),effect_refs:[]}};
      }
      const v=await deps.service.withdraw(authorization,tenantId,scopeId,actionKey);
      return {status:200,body:{version:publicVersion(v),effect_refs:[]}};
    }catch{return held;} // uniform refusal; no reason, digest or authority detail leaves the server
  };
}
