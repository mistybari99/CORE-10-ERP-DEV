// PostgreSQL adapter for the workspace console route (UI thread, ui/workspace; LOCAL CANDIDATE, unreviewed).
// Every call runs in its OWN transaction as the restricted application role, first binds the caller's provider token to that transaction
// (api.bind_subject, migration 040: the database itself verifies the subject), then calls exactly one reviewed api.* function with the
// verified subject. The adapter maps typed console fields to the writer's request; it adds only values the writer accepts as its sole
// supported option (e.g. the tenant-root scope of the workspace, SCOPE_ALL). It decides nothing: authority, holds, validity, replay and
// effects are the writer's. Reads come from the provisional UI-xx read functions (ui/migrations), which re-prove authority the same way.
import type postgres from 'postgres';
import {bindSubject} from './subject-assertion.ts';
import {isUuid} from './contract.ts';
import type {WorkspaceConsoleDeps} from './workspace-console-route.ts';

type Verify=(authorization:string)=>Promise<string|null>;
type Q=postgres.TransactionSql;
type In=Readonly<Record<string,unknown>>;
interface Ctx{readonly q:Q;readonly s:string;readonly t:string;readonly sc:string;readonly i:In;readonly k:string}
const unavailable=():never=>{throw new Error('unavailable');};
const one=<T>(rows:readonly T[]):T=>rows[0]??unavailable();
const json=(q:Q,v:unknown)=>q.json(v as never);
const strings=(v:unknown):string[]=>Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'):[];

// B04 is PROVISIONAL: its writers and the UI-07 helpers exist only where the B04 chain (067-078, not on canonical) is applied. A database
// without them answers HELD B04_NOT_ON_CANONICAL (42883 undefined function), never a generic failure.
const b04=<T>(f:(c:Ctx)=>Promise<T>)=>async(c:Ctx):Promise<T>=>{
  try{return await f(c);}catch(e){
    if((e as {code?:unknown})?.code==='42883')throw Object.assign(new Error('HELD: B04_NOT_ON_CANONICAL: the B04 writers are not merged into this database'),{code:'55000'});
    throw e;}
};
// The writer's own effect basis for exactly this request (UI-07): amount, currency, digest and the request as the writer reads it.
interface Basis{amount:string;currency:string;effect_digest:string;request:Record<string,unknown>}
const basis=async(q:Q,s:string,t:string,sc:string,action:string,req:Record<string,unknown>):Promise<Basis>=>
  one(await q<Basis[]>`SELECT * FROM api.ui_b04_effect_basis(${s},${t}::uuid,${sc}::uuid,${action},${json(q,req)}::jsonb)`);
// An effect-approval request (041) for that basis; two independent reviewers then decide on the Reviews screen. 041 takes no idempotency
// key (UI-F13): the screen sends one attempt at a time and shows the request it opened.
const askApproval=(action:string,pick:(i:In)=>Record<string,unknown>)=>b04(async({q,s,t,sc,i}:Ctx)=>{
  const b=await basis(q,s,t,sc,action,pick(i));
  const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.request_effect_approval(${s},${t}::uuid,${sc}::uuid,${action},${b.amount},${b.currency},
    ${b.effect_digest},${i.valid_until as string}::timestamptz,NULL)`);
  return {approval_request_id:r.request_id,action_key:action,amount:b.amount,currency:b.currency,state:'SUBMITTED'};});
const writer=(fn:string,action:string,pick:(i:In)=>Record<string,unknown>,extra:(i:In)=>Record<string,unknown>=()=>({}))=>b04(async({q,s,t,sc,i,k}:Ctx)=>{
  const b=await basis(q,s,t,sc,action,pick(i));
  return one(await q.unsafe<Record<string,unknown>[]>(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[s,t,{...b.request,...extra(i)} as never,k]));});
// The S1 writers (067) take (subject, tenant, request jsonb, key). Their absence (canonical today) reads as undefined function -> HELD.
const S1_SIG:Record<string,string>={define_fiscal_period:'api.define_fiscal_period(text,uuid,jsonb,text)',publish_chart_of_accounts:'api.publish_chart_of_accounts(text,uuid,jsonb,text)'};
const present=async(q:Q,fn:string)=>{const [r]=await q<{f:boolean}[]>`SELECT to_regprocedure(${S1_SIG[fn]}) IS NOT NULL AS f`;
  if(!r?.f)throw Object.assign(new Error('undefined function'),{code:'42883'});};
const native=(fn:string,pick:(i:In)=>Record<string,unknown>)=>b04(async({q,s,t,i,k}:Ctx)=>{await present(q,fn);
  return one(await q.unsafe<Record<string,unknown>[]>(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[s,t,pick(i) as never,k]));});
const askRequest=(action:string,fn:string,pick:(i:In)=>Record<string,unknown>)=>b04(async({q,s,t,sc,i,k}:Ctx)=>{await present(q,fn);
  const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.request_action(${s},${t}::uuid,${sc}::uuid,${action},${json(q,pick(i))}::jsonb,${i.reason as string},
    ${[] as string[]}::uuid[],NULL::bigint,${i.valid_until as string}::timestamptz,${k})`);
  return {request_id:r.request_id,action_key:action,state:r.state,required_reviewers:r.required_reviewers,audit_seq:r.audit_seq,replayed:r.replayed};});
// ReviewAction (052): the row's request exactly as read; no evidence ids; the writer compares version, stage, payload hash and route again.
const review=(decision:'APPROVE'|'REJECT'|'RETURN'|'ACKNOWLEDGE')=>async({q,s,t,i,k}:Ctx)=>{
  const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.review_action(${s},${t}::uuid,${i.request_id as string}::uuid,${decision},${i.reason as string},
    ${[] as string[]}::uuid[],${i.expected_request_version as number}::bigint,${i.review_stage_key as string},${i.request_payload_hash as string},
    ${i.route_version_id as string}::uuid,${i.stage_assignment_id as string}::uuid,${k})`);
  return {review_id:r.review_id,decision,request_status:r.request_status,stage_state:r.stage_state,replayed:r.replayed};};

const transition=(to:'WITHDRAW'|'EXPIRE')=>async({q,s,t,i,k}:Ctx)=>{
  const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.transition_request(${s},${t}::uuid,${i.request_id as string}::uuid,${to},${i.reason as string},
    ${i.expected_version as number}::bigint,${k})`);
  return {request_id:r.subject_ref,transition:to,state:r.state,version:r.version,transition_id:r.transition_id,audit_seq:r.audit_seq,replayed:r.replayed};};

// C190 is a single response, never an arbitrary list. A shape change is unavailable until reviewed.
function exact(value:unknown,fields:string[]):value is In{
  return !!value&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype&&
    Object.keys(value).length===fields.length&&fields.every(k=>Object.hasOwn(value,k));
}
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
// C74 joins api._instant(finite cutoff) and a nonnegative bigint. Compare the
// canonical decimal strings by length and digits to retain every microsecond.
function validWatermark(value:unknown):value is string{
  if(typeof value!=='string'||value.length>39)return false;
  const parts=/^(-?)(0|[1-9][0-9]{0,18})#(0|[1-9][0-9]{0,18})$/.exec(value);
  if(!parts)return false;
  const [,sign,micros,sequence]=parts;
  const within=(digits:string,max:string)=>digits.length<max.length||(digits.length===max.length&&digits<=max);
  // At the latest PG17 timestamp extract(epoch) rounds up before truncation.
  return (sign ? micros!=='0'&&within(micros,'210866803200000000') : within(micros,'9224318016000000000'))&&
    within(sequence,'9223372036854775807');
}
export function projectScopedResult(raw:unknown,scope:string,key:string){
  const fields=['scope_id','projection_key','coverage_state','reason_key','rows','next_cursor'];
  const hasSnapshot=exact(raw,[...fields,'snapshot_id']);
  if(!hasSnapshot&&!exact(raw,fields))return unavailable();
  const {scope_id,projection_key,coverage_state,reason_key,rows,next_cursor}=raw;
  if(scope_id!==scope||projection_key!==key||next_cursor!==null||!Array.isArray(rows))return unavailable();
  const base={scope_id,projection_key,coverage_state,reason_key,next_cursor};
  if(!hasSnapshot){
    if(rows.length!==0||!((coverage_state==='UNKNOWN'&&(reason_key==='NO_METRIC_DEFINITION'||reason_key==='NO_SNAPSHOT'))||
      (coverage_state==='HELD'&&reason_key==='PROJECTION_READ_NOT_BUILT')))return unavailable();
    return {...base,rows:[]};
  }
  // 069 / HW5 boundary only. Positive producer acceptance needs the combined tree.
  const {snapshot_id}=raw;
  if(!isUuid(snapshot_id)||rows.length!==1||!exact(rows[0],['eligible_count','covered_count','unknown_count',
    'coverage_state','coverage_ratio','source_watermark','manifest_digest']))return unavailable();
  const row=rows[0];
  const {eligible_count,covered_count,unknown_count,coverage_ratio,source_watermark,manifest_digest}=row;
  if(row.coverage_state!==coverage_state||!validWatermark(source_watermark)||
    typeof manifest_digest!=='string'||!/^[0-9a-f]{64}$/.test(manifest_digest))return unavailable();
  if(coverage_state==='UNKNOWN'){
    // A missing source has no counts. An evaluated empty set has three actual zero counts.
    const absent=reason_key==='TRACKING_MANDATORY_SOURCE_ABSENT'&&
      eligible_count===null&&covered_count===null&&unknown_count===null;
    const empty=reason_key==='NO_ELIGIBLE_SET'&&eligible_count===0&&covered_count===0&&unknown_count===0;
    if(coverage_ratio!==null||!(absent||empty))return unavailable();
  }else{
    if(!count(eligible_count)||eligible_count===0||!count(covered_count)||!count(unknown_count)||
      covered_count>eligible_count||unknown_count!==eligible_count-covered_count)return unavailable();
    if(unknown_count===0){
      if(coverage_state!=='COMPLETE'||reason_key!==null)return unavailable();
    }else if(coverage_state!=='PARTIAL'||reason_key!=='REQUIRED_SOURCE_NOT_COVERED')return unavailable();
    if(!exact(coverage_ratio,['numerator','denominator'])||
      coverage_ratio.numerator!==covered_count||coverage_ratio.denominator!==eligible_count)return unavailable();
  }
  return {...base,snapshot_id,rows:[{eligible_count,covered_count,unknown_count,coverage_state,source_watermark,manifest_digest,
    coverage_ratio:coverage_ratio===null?null:{numerator:coverage_ratio.numerator,denominator:coverage_ratio.denominator}}]};
}

const READS:Record<string,(c:Ctx)=>Promise<unknown>>={
  read_scoped_projection:async({q,s,t,sc,i})=>{
    const request={scope_id:sc,projection_key:i.projection_key,page_size:i.page_size};
    const {result}=one(await q<{result:unknown}[]>`SELECT api.read_scoped_projection(${s},${t}::uuid,${json(q,request)}::jsonb) AS result`);
    return projectScopedResult(result,sc,i.projection_key as string);
  },
  status:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_workspace_status(${s},${t}::uuid,${sc}::uuid)`}),
  my_authority:async({q,s,t,sc,i})=>({rows:await q`SELECT * FROM api.ui_my_authority(${s},${t}::uuid,${sc}::uuid,${i.actions as string[]}::text[])`}),
  staff:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_staff_authority(${s},${t}::uuid,${sc}::uuid)`}),
  // 047 reader (GrantSupport or RevokeSupport at the tenant root); UI-02 readers (current root membership).
  support:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.support_grants(${s},${t}::uuid,${sc}::uuid)`}),
  lifecycle:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_tenant_lifecycle(${s},${t}::uuid,${sc}::uuid)`}),
  resource:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_resource_mode(${s},${t}::uuid,${sc}::uuid)`}),
  // UI-03 readers: ResolveEffectiveConfiguration at the scope; ComposeProfile, PreviewActivation or ActivateProfile at the scope.
  // UI-002: project only 055's public CURRENT fields. No nested parameters or arbitrary JSON.
  resolve_effective_configuration:async({q,s,t,sc,i})=>{
    const context={scope_ref:sc,selectors:i.selectors};
    const {result}=one(await q<{result:Record<string,unknown>}[]>`SELECT api.resolve_effective_configuration(
      ${s},${t}::uuid,${i.setting_key as string},${json(q,context)}::jsonb,${i.as_of as string}::timestamptz,'CURRENT',NULL::uuid) AS result`);
    const {state,setting_key,definition_version,policy_epoch,reason_keys}=result;
    if(setting_key!==i.setting_key||typeof state!=='string'||!['ACTIVE','INHERITED','NO_CURRENT_EFFECT','BLOCKED','UNKNOWN','HELD','UNSUPPORTED'].includes(state)||
      typeof definition_version!=='string'||!Number.isSafeInteger(policy_epoch)||!Array.isArray(reason_keys)||
      !reason_keys.every(x=>['HELD','TRACKING_MANDATORY_SOURCE_ABSENT','NO_SOURCE_ROW_AT_AS_OF','SETTING_FAMILY_NOT_BUILT_IN_G'].includes(x)))return unavailable();
    const row:Record<string,unknown>={state,setting_key,definition_version,policy_epoch,reason_keys};
    if(state==='ACTIVE'||state==='INHERITED'){
      for(const key of ['effective_value_ref','origin_scope_ref','valid_until'])if(typeof result[key]==='string')row[key]=result[key];
    }
    return {rows:[row]};
  },
  configuration:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_attribute_schemas(${s},${t}::uuid,${sc}::uuid)`}),
  profile:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_profile_catalog(${s},${t}::uuid,${sc}::uuid)`}),
  // UI-04 readers: RegisterParty; RegisterItem, PublishConversion or RegisterBarcode (one read serves the item, unit and barcode screens).
  parties:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_parties(${s},${t}::uuid,${sc}::uuid)`}),
  items:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_item_master(${s},${t}::uuid,${sc}::uuid)`}),
  units:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_item_master(${s},${t}::uuid,${sc}::uuid)`}),
  barcodes:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_item_master(${s},${t}::uuid,${sc}::uuid)`}),
  // UI-05 readers: CaptureOccurrence; ResolveDuplicate or CaptureOccurrence; current root membership.
  forms:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_paper_forms(${s},${t}::uuid,${sc}::uuid)`}),
  duplicates:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_duplicate_cases(${s},${t}::uuid,${sc}::uuid)`}),
  openings:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_opening_status(${s},${t}::uuid,${sc}::uuid)`}),
  // UI-08 reader: ReviewAction at the scope (the review queue). UI-07 reader (B04, PROVISIONAL): any S11 action at the scope.
  reviews:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_review_queue(${s},${t}::uuid,${sc}::uuid)`}),
  // UI-10 reader (B02-F): RegisterRoleKey or AssignRoleKey at the scope.
  roles:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_reviewer_roles(${s},${t}::uuid,${sc}::uuid)`}),
  devices:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_devices(${s},${t}::uuid,${sc}::uuid)`}),
  work_context:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_work_context(${s},${t}::uuid,${sc}::uuid)`}),
  my_requests:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_my_requests(${s},${t}::uuid,${sc}::uuid)`}),
  // UI-09 reader (B02-E): any hierarchy or site writer's action at the scope.
  hierarchy:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_business_hierarchy(${s},${t}::uuid,${sc}::uuid)`}),
  treasury:b04(async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_b04_treasury(${s},${t}::uuid,${sc}::uuid)`})),
  b04_books:b04(async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_b04_books(${s},${t}::uuid,${sc}::uuid)`})),
};
// The B03 writers take one jsonb request (060-063); the request is built here from the typed console fields exactly as the writer reads it.
const b03=(fn:string)=>async(q:Q,s:string,t:string,req:Record<string,unknown>,k:string)=>
  one(await q.unsafe<Record<string,unknown>[]>(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[s,t,req as never,k]));
const COMMANDS:Record<string,(c:Ctx)=>Promise<Record<string,unknown>>>={
  // 058 only records an intent. COMMITTED/REPLAYED is the transport outcome, never a financial effect.
  open_evidence_intent:async({q,s,t,sc,i,k})=>{
    const {intent_kind,intent_key,target_key,version_key,target_digest,expires_at}=i;
    const request={scope_id:sc,intent_kind,intent_key,target_key,version_key,target_digest,expires_at};
    const {intent_id,command_receipt_id,audit_seq,replayed}=one(await q<Record<string,unknown>[]>`SELECT intent_id,command_receipt_id,audit_seq,replayed
      FROM api.open_evidence_intent(${s},${t}::uuid,${json(q,request)}::jsonb,${k})`);
    if(typeof intent_id!=='string'||typeof command_receipt_id!=='string'||typeof replayed!=='boolean'||!(/^[1-9]\d*$/).test(String(audit_seq)))
      return unavailable();
    return {intent_id,command_receipt_id,audit_seq,replayed,state:'RECORDED'};
  },
  // B02-F: AddMember (048) adds a membership at the workspace's root (the writer finds the root itself); RegisterRoleKey and AssignRoleKey (051)
  // at the workspace's root scope. ASSIGN carries no reason and REVOKE no end time, exactly as the writer requires.
  add_member:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.add_member(${s},${t}::uuid,${i.principal_id as string}::uuid,
    ${(i.valid_to as string|undefined)??null}::timestamptz,${k})`),
  register_role_key:async({q,s,t,k,i})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.register_role_key(${s},${t}::uuid,${i.reviewer_role as string},${i.role_kind as string},${k})`),
  assign_role:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.assign_role_key(${s},${t}::uuid,${sc}::uuid,${i.reviewer_role as string},
    ${i.principal_id as string}::uuid,'ASSIGN',${i.expected_version as number}::integer,${(i.valid_to as string|undefined)??null}::timestamptz,NULL::text,${k})`),
  revoke_role:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.assign_role_key(${s},${t}::uuid,${sc}::uuid,${i.reviewer_role as string},
    ${i.principal_id as string}::uuid,'REVOKE',${i.expected_version as number}::integer,NULL::timestamptz,${i.reason as string},${k})`),
  enroll_device:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.enroll_device(${s},${t}::uuid,${sc}::uuid,${i.principal_id as string}::uuid,
    ${i.device_key as string},${i.public_key_fingerprint as string},${i.valid_from as string}::timestamptz,${i.valid_to as string}::timestamptz,${k})`),
  revoke_device:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.revoke_device(${s},${t}::uuid,${sc}::uuid,${i.device_id as string}::uuid,
    ${i.reason as string},${i.effective_at as string}::timestamptz,${k})`),
  switch_context:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.switch_context(${s},${t}::uuid,${json(q,{tenant_id:t,
    ...Object.fromEntries((['entity_id','business_id','site_id','location_id'] as const).filter(f=>i[f]!==undefined).map(f=>[f,i[f]]))})}::jsonb,${k})`),
  check_scope:async({q,s,t,i})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.resolve_scope(${s},${t}::uuid,${json(q,{action_key:i.action_key,scope_id:i.place_id})}::jsonb)`),
  delegate_authority:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.grant_authority(${s},${t}::uuid,${json(q,{
    subject_id:i.subject_id,action_key:i.action_key,scope_id:i.place_id,valid_from:i.valid_from,valid_to:i.valid_to,effect:'ALLOW',delegable:i.delegable,
    parent_grant_id:i.parent_grant_id,record_selector_kind:'SCOPE_ALL',field_mode:'REGISTERED_ACTION_DEFAULT'})}::jsonb,${k})`),
  // B02-E (050/051): every writer proves its own action at the workspace's root scope and re-checks every value. The command receipt id and
  // audit sequence are the writer's own; nothing is computed here.
  provision_legal_entity:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.provision_legal_entity(${s},${t}::uuid,${sc}::uuid,
    ${i.legal_name as string},${i.base_currency as string},${i.jurisdiction_key as string},NULL::text,${k},${i.effective_from as string}::timestamptz,
    ${(i.evidence_id as string|undefined)??null}::uuid)`),
  provision_business:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.provision_business(${s},${t}::uuid,${sc}::uuid,
    ${i.entity_id as string}::uuid,${i.business_name as string},${i.profile_version_id as string}::uuid,${i.locale as string},${i.base_currency as string},
    ${i.timezone as string},${k},${i.effective_from as string}::timestamptz)`),
  transition_business_lifecycle:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.transition_business_lifecycle(${s},${t}::uuid,${sc}::uuid,
    ${i.business_id as string}::uuid,${i.transition as string},${i.effective_at as string}::timestamptz,${i.reason as string},${i.review_evidence_id as string}::uuid,
    ${i.reconciliation_ids as string[]}::uuid[],${i.expected_version as number}::bigint,${k})`),
  create_site:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.command_create_site(${s},${t}::uuid,${sc}::uuid,
    ${i.business_id as string}::uuid,${i.site_name as string},${i.site_kind as string},${i.effective_from as string}::timestamptz,${i.site_code as string},${k})`),
  configure_location:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.configure_location(${s},${t}::uuid,${sc}::uuid,
    ${i.site_id as string}::uuid,${(i.parent_location_id as string|undefined)??null}::uuid,${i.location_code as string},${i.location_kind as string},
    ${(i.custodian_id as string|undefined)??null}::uuid,${i.effective_from as string}::timestamptz,${k})`),
  pause_site:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.command_pause_site(${s},${t}::uuid,${sc}::uuid,
    ${i.site_id as string}::uuid,${i.reason as string},${i.effective_from as string}::timestamptz,${i.disposition_plan_id as string}::uuid,${k})`),
  resume_site:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.command_resume_site(${s},${t}::uuid,${sc}::uuid,
    ${i.site_id as string}::uuid,${i.effective_at as string}::timestamptz,${i.reconciliation_ids as string[]}::uuid[],${i.review_evidence_id as string}::uuid,
    ${i.expected_version as number}::integer,${k})`),
  close_site:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.command_close_site(${s},${t}::uuid,${sc}::uuid,
    ${i.site_id as string}::uuid,${i.effective_at as string}::timestamptz,${i.reason as string},${i.review_evidence_id as string}::uuid,
    ${i.reconciliation_ids as string[]}::uuid[],${i.expected_version as number}::integer,${k})`),
  // GrantAuthority (048/051): the workspace scope is the grant scope; SCOPE_ALL and the registered field default are the only supported narrowing.
  grant_authority:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.grant_authority(${s},${t}::uuid,${json(q,{
    subject_id:i.subject_id,action_key:i.action_key,scope_id:sc,valid_from:i.valid_from,valid_to:i.valid_to,effect:i.effect,delegable:i.delegable,
    record_selector_kind:'SCOPE_ALL',field_mode:'REGISTERED_ACTION_DEFAULT'})}::jsonb,${k})`),
  // GrantSupport (038/042): support for the workspace's own root scope, at most 72 hours (the writer's policy), with the tenant's consent record.
  grant_support:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.grant_support(${s},${t}::uuid,${sc}::uuid,
    ${i.support_principal_id as string}::uuid,${sc}::uuid,${i.expires_at as string}::timestamptz,${i.consent_evidence_id as string}::uuid,${k})`),
  revoke_support:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.revoke_support(${s},${t}::uuid,${sc}::uuid,
    ${i.support_grant_id as string}::uuid,${i.reason as string},${k})`),
  // DefineAttribute (055): units and rule handler are held by the writer and never sent (the console shows them held).
  define_attribute:async({q,s,t,sc,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.define_attribute(${s},${t}::uuid,${sc}::uuid,
    ${i.entity_kind as string},${i.attribute_key as string},${i.value_type as string},${i.sensitivity as string},${(i.allowed_values as string[]|undefined)??null}::text[],
    NULL::text,${(i.precision as number|undefined)??null}::integer,NULL::text,${i.effective_from as string}::timestamptz,${(i.expected_version as number|undefined)??null}::bigint,${k})`),
  // ComposeProfile (043): the plan for the workspace's root scope; the result and the writer's reasons as plain strings.
  compose_profile:async({q,s,t,sc,i,k})=>{const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.compose_profile(${s},${t}::uuid,${sc}::uuid,
    ${i.business_id as string}::uuid,${i.profile_version_id as string}::uuid,${i.pack_version_ids as string[]}::uuid[],${i.method_version_ids as string[]}::uuid[],${k})`);
    return {activation_plan_id:r.activation_plan_id,result:r.result,reasons:strings(r.reasons),replayed:r.replayed};},
  // PreviewActivation (043/053): the stored preview, summarised to what a person decides on (no hash body beyond the preview hash).
  preview_activation:async({q,s,t,sc,i})=>{const r=one(await q<Record<string,unknown>[]>`SELECT * FROM api.preview_activation(${s},${t}::uuid,${sc}::uuid,${i.activation_plan_id as string}::uuid)`);
    const el=Array.isArray(r.eligibility)?r.eligibility as {action_key?:unknown;eligible?:unknown}[]:[];
    const re=(r.reactivation??{}) as {mode?:unknown;active_plan_id?:unknown},cap=((r.diff??{}) as {capabilities?:{added?:unknown;removed?:unknown}}).capabilities??{};
    return {activation_plan_id:r.activation_plan_id,preview_hash:r.preview_hash,eligible_actions:strings(el.filter(x=>x.eligible===true).map(x=>x.action_key)),
      not_eligible_actions:strings(el.filter(x=>x.eligible!==true).map(x=>x.action_key)),open_obligations:Array.isArray(r.open_obligations)?r.open_obligations.length:0,
      reactivation_mode:typeof re.mode==='string'?re.mode:null,active_plan_id:typeof re.active_plan_id==='string'?re.active_plan_id:null,
      capabilities_added:strings(cap.added),capabilities_removed:strings(cap.removed)};},
  // RegisterParty (060): an ORGANIZATION party (every other kind HELD) with one role at the workspace root, starting now.
  register_party:async({q,s,t,sc,i,k})=>b03('register_party')(q,s,t,{party_name:i.party_name,party_kind:'ORGANIZATION',
    roles:[{scope_id:sc,role_key:i.role_key,...(i.valid_to===undefined?{}:{valid_to:i.valid_to})}]},k),
  // RegisterItem (062): the base item; no variant or alias (both HELD). The result's tracking state is the writer's (UNKNOWN).
  register_item:async({q,s,t,i,k})=>b03('register_item')(q,s,t,{item_name:i.item_name,item_kind:i.item_kind,base_uom_id:i.base_uom_id},k),
  publish_conversion:async({q,s,t,i,k})=>b03('publish_conversion')(q,s,t,{from_uom_id:i.from_uom_id,to_uom_id:i.to_uom_id,numerator:i.numerator,
    denominator:i.denominator,rounding:i.rounding,effective_from:i.effective_from,...(i.item_id===undefined?{}:{item_id:i.item_id})},k),
  // RegisterBarcode (062): the plain branch at the workspace root (selected scheme, pack and variant branches HELD).
  register_barcode:async({q,s,t,sc,i,k})=>b03('register_barcode')(q,s,t,{item_id:i.item_id,code:i.code,scheme:i.scheme,scope_id:sc},k),
  // CaptureOccurrence (063): the facts of one filled paper form; no evidence ids (HELD). form_hash comes from the UI-05 read and the writer
  // checks it against the form again.
  capture_occurrence:async({q,s,t,i,k})=>b03('capture_occurrence')(q,s,t,{form_version_id:i.form_version_id,origin_id:i.origin_id,occurred_at:i.occurred_at,
    actual_facts:{form_schema_version_id:i.form_version_id,values:i.values,form_hash:i.form_hash},evidence_ids:[]},k),
  resolve_duplicate:async({q,s,t,i,k})=>b03('resolve_duplicate')(q,s,t,{dedup_case_id:i.dedup_case_id,decision:i.decision,reason:i.reason,evidence_ids:[]},k),
  revoke_authority:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.revoke_authority(${s},${t}::uuid,${i.grant_id as string}::uuid,${i.reason as string},${k})`),
  review_approve:review('APPROVE'),
  review_reject:review('REJECT'),
  review_return:review('RETURN'),
  review_acknowledge:review('ACKNOWLEDGE'),
  // TransitionRequest (052): WITHDRAW by the requester, EXPIRE once the review window has passed. The request's version is the one the
  // UI-14 read showed (compare-and-set: 40001 stale_expected_version).
  withdraw_request:transition('WITHDRAW'),
  expire_request:transition('EXPIRE'),
  // B04 S11 (077, PROVISIONAL). Budget: the entity's base currency is the writer's only accepted currency, so the basis fills it.
  request_budget_approval:askApproval('PublishBudget',i=>({entity_id:i.entity_id,period_id:i.period_id,purpose_key:i.purpose_key,approved_amount:i.approved_amount})),
  publish_budget:writer('publish_budget','PublishBudget',i=>({entity_id:i.entity_id,period_id:i.period_id,purpose_key:i.purpose_key,approved_amount:i.approved_amount}),
    i=>({review_id:i.review_id})),
  // Reservation: the entity and currency are the budget's (the writer's only accepted values); the writer finds the approval by its digest.
  request_reserve_approval:askApproval('ReserveHeadroom',i=>({budget_envelope_id:i.budget_envelope_id,amount:i.amount,purpose_ref:i.purpose_ref,expires_at:i.commitment_until})),
  reserve_headroom:writer('reserve_headroom','ReserveHeadroom',i=>({budget_envelope_id:i.budget_envelope_id,amount:i.amount,purpose_ref:i.purpose_ref,expires_at:i.commitment_until})),
  // Release (RELEASE branch only; CONSUME HELD): the commitment and the person's reason.
  release_commitment:b04(async({q,s,t,i,k})=>one(await q.unsafe<Record<string,unknown>[]>(`SELECT * FROM api.release_commitment($1,$2::uuid,$3::jsonb,$4)`,
    [s,t,{commitment_id:i.commitment_id,reason:i.reason} as never,k]))),
  // Credit policy: for the workspace's own scope (the console works at the tenant root).
  request_credit_approval:askApproval('PublishCreditPolicy',i=>({party_id:i.party_id,credit_limit:i.credit_limit,currency:i.currency,valid_from:i.valid_from,
    ...(i.valid_to===undefined?{}:{valid_to:i.valid_to})})),
  publish_credit_policy:writer('publish_credit_policy','PublishCreditPolicy',i=>({party_id:i.party_id,credit_limit:i.credit_limit,currency:i.currency,
    valid_from:i.valid_from,...(i.valid_to===undefined?{}:{valid_to:i.valid_to})}),i=>({review_id:i.review_id})),
  // UI-B04-S1 (067, PROVISIONAL). A 052 request for exactly the payload the writer will adopt (the writer compares the digest of its own
  // request without review_id). The request writer is merged on canonical, so the S1 writer's presence is checked first: without it the
  // step is HELD B04_NOT_ON_CANONICAL like every other B04 step.
  b04_request_period_approval:askRequest('DefineFiscalPeriod','define_fiscal_period',i=>({entity_id:i.entity_id,starts_on:i.starts_on,ends_on:i.ends_on})),
  b04_define_fiscal_period:native('define_fiscal_period',i=>({entity_id:i.entity_id,starts_on:i.starts_on,ends_on:i.ends_on,review_id:i.review_id})),
  b04_request_chart_approval:askRequest('PublishChartOfAccounts','publish_chart_of_accounts',i=>({entity_id:i.entity_id,revision:i.revision,
    account_definition_ref:i.account_definition_ref,effective_from:i.effective_from})),
  b04_publish_chart_of_accounts:native('publish_chart_of_accounts',i=>({entity_id:i.entity_id,revision:i.revision,account_definition_ref:i.account_definition_ref,
    effective_from:i.effective_from,review_id:i.review_id})),
};

export function createWorkspaceConsole(sql:postgres.Sql,verify:Verify):WorkspaceConsoleDeps{
  // A command first passes the DEMO gate (UI-06, MC04 DEMO-ENV-r1): without this database's live synthetic marker it is refused HELD
  // ENVIRONMENT_NOT_DEMO in the same transaction. The UI-002 and UI-004 reads require the same marker.
  const run=async<T>(authorization:string,tenantId:string,scopeId:string,input:In,key:string,demoGate:boolean,work:(c:Ctx)=>Promise<T>):Promise<T>=>{
    const s=typeof authorization==='string'&&authorization.length?await verify(authorization):null;
    if(!s)throw new TypeError('restricted_unauthenticated');
    return sql.begin(async q=>{await bindSubject(q,authorization,s);if(demoGate)await q`SELECT api.ui_require_demo_environment()`;
      return work({q,s,t:tenantId,sc:scopeId,i:input,k:key});}) as Promise<T>;
  };
  return {
    read:(op,authorization,tenantId,scopeId,input)=>{const f=READS[op];return f?run(authorization,tenantId,scopeId,input,'',
      op==='resolve_effective_configuration'||op==='read_scoped_projection',f):Promise.reject(new Error('unavailable'));},
    command:(op,authorization,tenantId,scopeId,input,key)=>{const f=COMMANDS[op];return f?run(authorization,tenantId,scopeId,input,key,true,f):Promise.reject(new Error('unavailable'));},
  };
}
