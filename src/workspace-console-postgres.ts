// PostgreSQL adapter for the workspace console route (UI thread, ui/workspace; LOCAL CANDIDATE, unreviewed).
// Every call runs in its OWN transaction as the restricted application role, first binds the caller's provider token to that transaction
// (api.bind_subject, migration 040: the database itself verifies the subject), then calls exactly one reviewed api.* function with the
// verified subject. The adapter maps typed console fields to the writer's request; it adds only values the writer accepts as its sole
// supported option (e.g. the tenant-root scope of the workspace, SCOPE_ALL). It decides nothing: authority, holds, validity, replay and
// effects are the writer's. Reads come from the provisional UI-xx read functions (ui/migrations), which re-prove authority the same way.
import type postgres from 'postgres';
import {bindSubject} from './subject-assertion.ts';
import type {WorkspaceConsoleDeps} from './workspace-console-route.ts';

type Verify=(authorization:string)=>Promise<string|null>;
type Q=postgres.TransactionSql;
type In=Readonly<Record<string,unknown>>;
interface Ctx{readonly q:Q;readonly s:string;readonly t:string;readonly sc:string;readonly i:In;readonly k:string}
const unavailable=():never=>{throw new Error('unavailable');};
const one=<T>(rows:readonly T[]):T=>rows[0]??unavailable();
const json=(q:Q,v:unknown)=>q.json(v as never);
const strings=(v:unknown):string[]=>Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'):[];

const READS:Record<string,(c:Ctx)=>Promise<unknown>>={
  status:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_workspace_status(${s},${t}::uuid,${sc}::uuid)`}),
  my_authority:async({q,s,t,sc,i})=>({rows:await q`SELECT * FROM api.ui_my_authority(${s},${t}::uuid,${sc}::uuid,${i.actions as string[]}::text[])`}),
  staff:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_staff_authority(${s},${t}::uuid,${sc}::uuid)`}),
  // 047 reader (GrantSupport or RevokeSupport at the tenant root); UI-02 readers (current root membership).
  support:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.support_grants(${s},${t}::uuid,${sc}::uuid)`}),
  lifecycle:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_tenant_lifecycle(${s},${t}::uuid,${sc}::uuid)`}),
  resource:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_resource_mode(${s},${t}::uuid,${sc}::uuid)`}),
  // UI-03 readers: ResolveEffectiveConfiguration at the scope; ComposeProfile, PreviewActivation or ActivateProfile at the scope.
  configuration:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_attribute_schemas(${s},${t}::uuid,${sc}::uuid)`}),
  profile:async({q,s,t,sc})=>({rows:await q`SELECT * FROM api.ui_profile_catalog(${s},${t}::uuid,${sc}::uuid)`}),
};
const COMMANDS:Record<string,(c:Ctx)=>Promise<Record<string,unknown>>>={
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
  revoke_authority:async({q,s,t,i,k})=>one(await q<Record<string,unknown>[]>`SELECT * FROM api.revoke_authority(${s},${t}::uuid,${i.grant_id as string}::uuid,${i.reason as string},${k})`),
};

export function createWorkspaceConsole(sql:postgres.Sql,verify:Verify):WorkspaceConsoleDeps{
  const run=async<T>(authorization:string,tenantId:string,scopeId:string,input:In,key:string,work:(c:Ctx)=>Promise<T>):Promise<T>=>{
    const s=typeof authorization==='string'&&authorization.length?await verify(authorization):null;
    if(!s)throw new TypeError('restricted_unauthenticated');
    return sql.begin(async q=>{await bindSubject(q,authorization,s);return work({q,s,t:tenantId,sc:scopeId,i:input,k:key});}) as Promise<T>;
  };
  return {
    read:(op,authorization,tenantId,scopeId,input)=>{const f=READS[op];return f?run(authorization,tenantId,scopeId,input,'',f):Promise.reject(new Error('unavailable'));},
    command:(op,authorization,tenantId,scopeId,input,key)=>{const f=COMMANDS[op];return f?run(authorization,tenantId,scopeId,input,key,f):Promise.reject(new Error('unavailable'));},
  };
}
