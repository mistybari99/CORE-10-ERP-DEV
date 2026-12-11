// Workspace console route (UI thread, ui/workspace; LOCAL CANDIDATE, unreviewed): POST /api/v1/workspace/<op>.
// It exists only when a server wires in trusted dependencies (createApp(..., {workspaceConsole})); the default server keeps every /api/v1
// path denied. The route decides NOTHING about business or authority: it checks the request SHAPE, refuses commands whose server outcome is
// HELD or REAL_ONLY before any database call (so a disabled control in the browser is also refused here), forwards a supported request to
// the injected adapter (every adapter call is an api.* function that re-proves the verified subject's authority), and turns a refusal into a
// plain code. The body carries only tenant_id, scope_id, input (the op's typed fields) and, for commands, the caller's idempotency_key.
// Responses: read -> {rows|...}; command -> {status: COMMITTED | REPLAYED, receipt}; refusal -> {code, reason?}. No database text leaks.
import {isUuid} from './contract.ts';

export type Outcome='SUPPORTED'|'HELD'|'REAL_ONLY';
type Rule='uuid'|'uuid?'|'key'|'key?'|'text'|'text?'|'instant'|'instant?'|'decimal'|'decimal?'|'int'|'int?'|'bool'|'uuid[]'|'key[]'|'text[]?'|'values'|'hash'|readonly string[];
export interface OpSpec{readonly kind:'read'|'command';readonly outcome:Outcome;readonly action?:string;readonly reason?:string;readonly fields:Readonly<Record<string,Rule>>}
const R=(fields:Record<string,Rule>={},action?:string):OpSpec=>({kind:'read',outcome:'SUPPORTED',fields,...(action?{action}:{})});
const C=(action:string,fields:Record<string,Rule>):OpSpec=>({kind:'command',outcome:'SUPPORTED',action,fields});
// A HELD command is listed so the screen can show it (disabled, with the plain reason); its key is the writer's own hold key.
const H=(action:string,reason:string):OpSpec=>({kind:'command',outcome:'HELD',action,reason,fields:{}});

// The outcome of every command follows the merged matrices: governance/B03.json#package_gate.exit.outcome_matrix (B03) and the B02 writers
// with their iam.grantable_action registry state (B02). Changing an outcome here never admits anything: the api.* writer decides again.
export const CONSOLE_OPS:Readonly<Record<string,OpSpec>>=Object.freeze({
  // ---- B02 workspace and authority (slice B02-A; reads UI-01)
  status:R(),
  my_authority:R({actions:'key[]'}),
  staff:R(),
  grant_authority:C('GrantAuthority',{subject_id:'uuid',action_key:'key',valid_from:'instant',valid_to:'instant',effect:['ALLOW','DENY'],delegable:'bool'}),
  revoke_authority:C('RevokeAuthority',{grant_id:'uuid',reason:'text'}),
  grant_authority_below_root:H('GrantAuthority','SCOPE_BELOW_TENANT_ROOT_UNSUPPORTED'),
  // ---- B02 support access, tenant suspension and resume, resource mode, configuration, profile (slices B02-B, B02-C)
  support:R(),
  grant_support:C('GrantSupport',{support_principal_id:'uuid',expires_at:'instant',consent_evidence_id:'uuid'}),
  revoke_support:C('RevokeSupport',{support_grant_id:'uuid',reason:'text'}),
  // SuspendTenant is HELD in the 048 grantable-action registry (no workspace member can be given it); ResumeTenant is a platform-side
  // writer (045 _platform_tenant_actor). Both are shown, disabled, with the plain reason; the platform branch is not a workspace screen.
  suspend_tenant:H('SuspendTenant','TENANT_SUSPEND_ACTION_HELD'),
  resume_tenant:H('ResumeTenant','RESUME_IS_PLATFORM_ACTION'),
  lifecycle:R(),
  resource:R(),
  // ---- B02 configuration settings (055) and profile activation preview (043/053) (slice B02-C; reads UI-03)
  configuration:R(),
  define_attribute:C('DefineAttribute',{entity_kind:['mdm.party','mdm.item_variant'],attribute_key:'key',value_type:['TEXT','DECIMAL','INTEGER','BOOLEAN','DATE','ENUM'],
    sensitivity:'key',allowed_values:'text[]?',precision:'int?',effective_from:'instant',expected_version:'int?'}),
  define_attribute_reference:H('DefineAttribute','ATTRIBUTE_REFERENCE_TARGET_NOT_APPROVED'),
  define_attribute_units:H('DefineAttribute','ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED'),
  enable_tracking:H('EnableTracking','PREVIEW_CHAIN_HELD'),
  publish_configuration_assignment:H('PublishConfigurationAssignment','PUBLISH_SET_SOURCE_MEMBER_HELD'),
  reset_configuration_assignment:H('ResetConfigurationAssignment','PREVIEW_CHAIN_HELD'),
  profile:R(),
  compose_profile:C('ComposeProfile',{business_id:'uuid',profile_version_id:'uuid',pack_version_ids:'uuid[]',method_version_ids:'uuid[]'}),
  // PreviewActivation records the preview on the plan (state PREVIEWED, preview hash): a command; repeating it recomputes the same preview.
  preview_activation:C('PreviewActivation',{activation_plan_id:'uuid'}),
  // 043 kept hold B-15: no evidence receipt can PASS, so ActivateProfile cannot complete; the key is the console's name for that hold.
  activate_profile:H('ActivateProfile','PROFILE_ACTIVATION_PROOF_HELD'),
  // ---- B03 master data (slice B03-A; reads UI-04). The adapter adds only the writers' sole admitted options: an ORGANIZATION party with
  // one role at the workspace root, a barcode at the workspace root on the plain (unselected-scheme) branch.
  parties:R(),
  register_party:C('RegisterParty',{party_name:'text',role_key:'key',valid_to:'instant?'}),
  register_party_person:H('RegisterParty','PARTY_KIND_HELD'),
  register_party_alias:H('RegisterParty','PARTY_ALIAS_HELD'),
  register_party_contact:H('RegisterPartyContact','CONTACT_CONSENT_HELD'),
  publish_master_attribute:H('PublishMasterAttribute','ATTRIBUTE_PUBLICATION_HELD'),
  items:R(),
  register_item:C('RegisterItem',{item_name:'text',item_kind:'key',base_uom_id:'uuid'}),
  register_item_variant:H('RegisterItem','VARIANT_BRANCH_HELD'),
  register_item_alias:H('RegisterItem','ITEM_ALIAS_HELD'),
  retire_master_identity:H('RetireMasterIdentity','RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED'),
  units:R(),
  publish_conversion:C('PublishConversion',{from_uom_id:'uuid',to_uom_id:'uuid',numerator:'decimal',denominator:'decimal',rounding:'key',effective_from:'instant',item_id:'uuid?'}),
  // Units have no workspace writer: 061 publishes them only in a synthetic database (private genesis); the screen says so.
  publish_unit:H('PublishUnit','UNIT_REGISTRY_NOT_ADMITTED'),
  barcodes:R(),
  register_barcode:C('RegisterBarcode',{item_id:'uuid',code:'key',scheme:'key'}),
  register_barcode_variant:H('RegisterBarcode','BARCODE_VARIANT_BRANCH_HELD'),
  register_barcode_scheme:H('RegisterBarcode','BARCODE_SCHEME_BRANCH_HELD'),
  register_barcode_pack:H('RegisterBarcode','BARCODE_PACK_BRANCH_HELD'),
  // ---- B03 paper forms and capture, duplicate review, opening import (slice B03-B; reads UI-05). Capture sends no evidence ids (non-empty
  // evidence is HELD by the writer); a duplicate is resolved as the same event only (DISTINCT needs proof the writer cannot take yet).
  forms:R(),
  capture_occurrence:C('CaptureOccurrence',{form_version_id:'uuid',form_hash:'hash',origin_id:'key',occurred_at:'instant',values:'values'}),
  publish_form_version:H('PublishFormVersion','FORM_PRINT_MAPPING_HELD'),
  capture_with_evidence:H('CaptureOccurrence','CAPTURE_EVIDENCE_PAIR_NOT_ADMITTED'),
  offline_replay:H('ReplayEnvelope','OFFLINE_ACTIONS_OFF'),
  duplicates:R(),
  resolve_duplicate:C('ResolveDuplicate',{dedup_case_id:'uuid',decision:['SAME_OCCURRENCE'],reason:'text'}),
  resolve_duplicate_distinct:H('ResolveDuplicate','DEDUP_DECISION_NOT_PROVEN'),
  openings:R(),
  stage_opening:H('StageOpening','OPENING_EVIDENCE_PAIR_NOT_ADMITTED'),
  approve_opening:H('ApproveOpening','OPENING_POSTING_HELD'),
  register_identity_crosswalk:H('RegisterIdentityCrosswalk','CROSSWALK_HELD'),
});

export interface WorkspaceConsoleDeps{
  read(op:string,authorization:string,tenantId:string,scopeId:string,input:Readonly<Record<string,unknown>>):Promise<unknown>;
  command(op:string,authorization:string,tenantId:string,scopeId:string,input:Readonly<Record<string,unknown>>,idempotencyKey:string):Promise<Record<string,unknown>>;
}
export interface RouteRequest{readonly method:string;readonly path:string;readonly authorization:string|undefined;readonly body:unknown}
export interface RouteResponse{readonly status:number;readonly body:unknown}

const PREFIX='/api/v1/workspace/';
const KEY=/^[A-Za-z0-9_.:/-]{1,160}$/;
const INSTANT=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;
const DECIMAL=/^(0|[1-9][0-9]{0,23})(\.[0-9]{1,12})?$/;
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const refuse=(status:number,code:string,extra:Record<string,unknown>={}):RouteResponse=>({status,body:{code,...extra,effect_refs:[]}});
const invalid=refuse(400,'invalid_request');
const text=(v:unknown)=>typeof v==='string'&&v.length>=1&&v.length<=2000&&v===v.trim();
const value=(v:unknown)=>{
  if(!plain(v)||Object.keys(v).sort().join()!=='key,kind,value'||typeof v.key!=='string'||!KEY.test(v.key))return false;
  const x=v.value;
  switch(v.kind){
    case 'TEXT':return typeof x==='string'&&x.length>=1&&x.length<=4000;
    case 'KEY':case 'ENUM':return typeof x==='string'&&KEY.test(x);
    case 'ID':return isUuid(x);
    case 'DECIMAL':return typeof x==='string'&&x.length<=40&&/^-?(0|[1-9][0-9]*)(\.[0-9]{1,12})?$/.test(x);
    case 'INTEGER':return Number.isSafeInteger(x);
    case 'BOOLEAN':return typeof x==='boolean';
    case 'DATE':return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
    case 'DATETIME':return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(x)&&!Number.isNaN(Date.parse(x));
    default:return false; // REFERENCE and unknown kinds: the writer holds REFERENCE; the console does not offer it
  }
};
function check(rule:Rule,v:unknown):boolean{
  if(Array.isArray(rule))return typeof v==='string'&&rule.includes(v);
  const optional=typeof rule==='string'&&rule.endsWith('?');
  if(optional&&v===undefined)return true;
  switch((rule as string).replace('?','')){
    case 'uuid':return isUuid(v);
    case 'hash':return typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
    case 'key':return typeof v==='string'&&KEY.test(v);
    case 'text':return text(v);
    case 'instant':return typeof v==='string'&&INSTANT.test(v)&&!Number.isNaN(Date.parse(v));
    case 'decimal':return typeof v==='string'&&DECIMAL.test(v);
    case 'int':return Number.isSafeInteger(v)&&(v as number)>=0;
    case 'bool':return typeof v==='boolean';
    case 'uuid[]':return Array.isArray(v)&&v.length<=200&&v.every(isUuid)&&new Set(v).size===v.length;
    case 'text[]':return Array.isArray(v)&&v.length>=1&&v.length<=1000&&v.every(text)&&new Set(v).size===v.length;
    case 'key[]':return Array.isArray(v)&&v.length>=1&&v.length<=64&&v.every(x=>typeof x==='string'&&KEY.test(x))&&new Set(v).size===v.length;
    case 'values':return Array.isArray(v)&&v.length>=1&&v.length<=200&&v.every(value)&&new Set(v.map(x=>(x as {key:string}).key)).size===v.length;
    default:return false;
  }
}
function validInput(spec:OpSpec,input:unknown):input is Record<string,unknown>{
  if(!plain(input))return false;
  if(!Object.keys(input).every(k=>Object.hasOwn(spec.fields,k)))return false;
  return Object.entries(spec.fields).every(([k,rule])=>check(rule,input[k]));
}
// JSON-safe receipt: primitives, ISO instants and arrays of them only; `replayed` becomes the response status.
function receiptOf(r:Record<string,unknown>):Record<string,unknown>{
  const out:Record<string,unknown>={};
  const prim=(v:unknown):unknown=>v instanceof Date?v.toISOString():typeof v==='bigint'?String(v):
    (v===null||typeof v==='string'||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))?v:undefined;
  for(const [k,v] of Object.entries(r)){
    if(k==='replayed'||!/^[a-z][a-z0-9_]{0,63}$/.test(k))continue;
    if(Array.isArray(v)){const a=v.map(prim);if(a.every(x=>x!==undefined))out[k]=a;continue;}
    const p=prim(v);if(p!==undefined)out[k]=p;
  }
  return out;
}
// Database refusal -> plain code. Only the writer's own hold key (HELD: <KEY>: ...) is passed on, so the screen can name the hold.
export function classifyRefusal(e:unknown):RouteResponse{
  const code=(e as {code?:unknown})?.code,message=String((e as {message?:unknown})?.message??'');
  if(e instanceof TypeError&&message==='restricted_unauthenticated')return refuse(401,'unauthenticated');
  if(code==='42501')return refuse(403,'not_authorized');
  if(code==='55000'){const m=/^HELD: ([A-Z][A-Z0-9_]{2,80}):/.exec(message);return refuse(409,'held',{reason:m?m[1]:null});}
  // A writer's own refusal token (lower-case words joined by '_', e.g. support_expiry_outside_policy) is passed on so the screen can say WHICH
  // rule refused, in plain words; any other database text (constraint names, values, detail) is never passed on.
  const token=/^[a-z][a-z0-9_]{2,80}$/.test(message)?{reason:message}:{};
  if(code==='23505')return refuse(409,'conflict',token);
  if(typeof code==='string'&&(code.startsWith('22')||code==='23514'||code==='23503'||code==='23502'))return refuse(422,'refused_invalid',code.startsWith('22')?{}:token);
  if(code==='40001'||code==='40P01')return refuse(503,'retry',token);
  return refuse(503,'unavailable');
}

export function createWorkspaceConsoleRoute(deps:WorkspaceConsoleDeps){
  return async function handle(req:RouteRequest):Promise<RouteResponse|null>{
    if(!req.path.startsWith(PREFIX))return null;
    const op=req.path.slice(PREFIX.length);
    const held=refuse(403,'held');
    if(req.method!=='POST'||(op!=='catalog'&&!Object.hasOwn(CONSOLE_OPS,op)))return held;
    if(typeof req.authorization!=='string'||!req.authorization.length)return refuse(401,'unauthenticated');
    const b=req.body;
    if(!plain(b)||!isUuid(b.tenant_id)||!isUuid(b.scope_id))return invalid;
    if(op==='catalog'){
      if(Object.keys(b).length!==2)return invalid;
      return {status:200,body:{ops:Object.fromEntries(Object.entries(CONSOLE_OPS).map(([k,s])=>[k,{kind:s.kind,outcome:s.outcome,action:s.action??null,reason:s.reason??null}]))}};
    }
    const spec=CONSOLE_OPS[op];
    const allowed=spec.kind==='command'?['tenant_id','scope_id','input','idempotency_key']:['tenant_id','scope_id','input'];
    if(!Object.keys(b).every(k=>allowed.includes(k)))return invalid;
    if(spec.kind==='command'&&spec.outcome!=='SUPPORTED')return refuse(403,spec.outcome==='HELD'?'held':'real_only',{reason:spec.reason});
    const input=b.input===undefined?{}:b.input;
    if(!validInput(spec,input))return invalid;
    try{
      if(spec.kind==='read')return {status:200,body:await deps.read(op,req.authorization,b.tenant_id,b.scope_id,input)};
      if(typeof b.idempotency_key!=='string'||!KEY.test(b.idempotency_key))return invalid;
      const r=await deps.command(op,req.authorization,b.tenant_id,b.scope_id,input,b.idempotency_key);
      return {status:200,body:{status:r.replayed===true?'REPLAYED':'COMMITTED',receipt:receiptOf(r),effect_refs:[]}};
    }catch(e){return classifyRefusal(e);}
  };
}
