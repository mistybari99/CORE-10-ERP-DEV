// Application adapters for the RESTRICTED runtime (migration 034, LOCAL CANDIDATE, unreviewed). Everything here talks to PostgreSQL only through
// the reviewed api.* functions as a role that has no table privileges, is not SUPERUSER and has no BYPASSRLS. The application passes the
// VERIFIED provider subject; every function re-proves the subject's current membership and grant for the exact tenant/scope/action, and the
// database (never the caller) supplies every observation time. There is no tenant/scope/user session variable involved in authorization.
import {randomUUID} from 'node:crypto';
import type postgres from 'postgres';
import type {SettingsAuthority,SettingsOperation,SettingsStore,SettingsTx,SettingsVersion,SettingsAudit} from './approval-settings.ts';
import {SETTINGS_ACTION_KEYS} from './approval-settings-postgres.ts';
import {isUuid} from './contract.ts';
import {bindSubject,bindSubjectIfRequired} from './subject-assertion.ts';
import {key} from './native-wire.ts';
import {readDirectScopeDenial,type DenySource} from './resolve-authority.ts';
import type {RootQueries,RootRow} from './root-scope-backend.ts';

type Verify=(authorization:string)=>Promise<string|null>;
const fail=(c:string):never=>{throw new TypeError(c);};
type Row={id:string;tenant_id:string;scope_id:string;action_key:string;version_no:number;state:'PROPOSED'|'WITHDRAWN';supersedes_id:string|null;prior_chain:string|null;chain:string;
  proposal_digest:string;artifact_hash:string;parameters:SettingsVersion['parameters'];base_policy_version_id:string|null;actor_id:string;authority_decision_id:string;observed_at:string};
const toVersion=(r:Row):SettingsVersion=>Object.freeze({id:r.id,tenantId:r.tenant_id,scopeId:r.scope_id,actionKey:r.action_key,versionNo:r.version_no,state:r.state,supersedesId:r.supersedes_id,
  priorChain:r.prior_chain,chain:r.chain,proposalDigest:r.proposal_digest,artifactHash:r.artifact_hash,parameters:r.parameters,basePolicyVersionId:r.base_policy_version_id,
  actorId:r.actor_id,authorityDecisionId:r.authority_decision_id,at:r.observed_at});
// A pooled connection carries NO identity: the subject is an argument of every call, never connection state.
// bindSubject (migration 040): when set, every call first binds the caller's provider token to its own transaction (api.bind_subject), so the
// database itself verifies the subject; required once the database has a pinned identity-provider key. Off = the pre-040 behaviour.
// 'when_required' (UI-F1, the composed runtime): bind wherever the database has a pinned key, and go on unbound where it has none.
export interface RestrictedOptions {readonly bindSubject?:boolean|'when_required'}
const bind=(opts:RestrictedOptions,q:postgres.TransactionSql,authorization:string,subject:string):Promise<void>=>
  opts.bindSubject==='when_required'?bindSubjectIfRequired(q,authorization,subject).then(()=>{}):opts.bindSubject?bindSubject(q,authorization,subject):Promise.resolve();
const subjectOf=async(verify:Verify,authorization:string|undefined)=>{const s=typeof authorization==='string'&&authorization.length?await verify(authorization):null;return s??fail('restricted_unauthenticated');};

export function createRestrictedSettingsStore(sql:postgres.Sql,verify:Verify,opts:RestrictedOptions={}):SettingsStore{
  return {async transaction<T>(work:(tx:SettingsTx)=>Promise<T>,access?:{readonly authorization:string}){
    const subject=await subjectOf(verify,access?.authorization);
    return sql.begin(async q=>{await bind(opts,q,access!.authorization,subject);return work({
      async lock(){/* the advisory lock is taken inside api.settings_versions(...,true) */},
      async versions(t,s,a){const rows=await q<Row[]>`SELECT * FROM api.settings_versions(${subject},${t}::uuid,${s}::uuid,${a}::text,true)`;return rows.map(toVersion);},
      async append(v:SettingsVersion,a:SettingsAudit){
        const version={id:v.id,tenant_id:v.tenantId,scope_id:v.scopeId,action_key:v.actionKey,version_no:v.versionNo,state:v.state,supersedes_id:v.supersedesId,prior_chain:v.priorChain,chain:v.chain,
          proposal_digest:v.proposalDigest,artifact_hash:v.artifactHash,parameters:v.parameters,base_policy_version_id:v.basePolicyVersionId,actor_id:v.actorId,authority_decision_id:v.authorityDecisionId,observed_at:v.at};
        const audit={id:a.id,tenant_id:v.tenantId,version_id:a.versionId,event:a.event,actor_id:a.actorId,observed_at:a.at,chain:a.chain};
        await q`SELECT api.settings_append(${subject},${q.json(version as never)}::jsonb,${q.json(audit as never)}::jsonb)`;
      },
      async derive(t,s,a,at){const [r]=await q<{subject_kind:'MONETARY'|'NONMONETARY'|null;base_policy_version_id:string|null}[]>`SELECT * FROM api.settings_derive(${subject},${t}::uuid,${s}::uuid,${a}::text,${at}::text)`;
        return {subjectKind:r?.subject_kind??null,baseId:r?.base_policy_version_id??null};},
      async published(t,sc,a){const rows=await q<{settings_version_id:string}[]>`SELECT * FROM api.settings_published(${subject},${t}::uuid,${sc}::uuid,${a}::text)`;return rows.map(r=>r.settings_version_id);},
      q,newId:()=>randomUUID()});});
  }};
}

// Produces the decision for the verified subject at DATABASE time (api.authorize), inside the caller's transaction when given.
export function createRestrictedSettingsAuthority(sql:postgres.Sql,verify:Verify,opts:RestrictedOptions={}):SettingsAuthority{
  return {async authorize(authorization:string,tenantId:string,scopeId:string,operation:SettingsOperation,q?:unknown){
    const action=SETTINGS_ACTION_KEYS[operation];if(!action||typeof authorization!=='string'||!authorization.length)return null;
    const subject=await verify(authorization);if(!subject)return null;
    const run=async(tx:postgres.Sql|postgres.TransactionSql)=>{await bind(opts,tx as postgres.TransactionSql,authorization,subject);const [r]=await tx<{actor_id:string;authority_decision_id:string;observed_at:string}[]>`SELECT * FROM api.authorize(${subject},${tenantId}::uuid,${scopeId}::uuid,${action}::text)`;
      return r?{actorId:r.actor_id,authorityDecisionId:r.authority_decision_id,observedAt:r.observed_at}:null;};
    try{return q?await run(q as postgres.TransactionSql):await sql.begin(run);}catch{return null;}
  }} as SettingsAuthority;
}

export interface EffectiveSettings {readonly settingsVersionId:string;readonly versionNo:number;readonly policyVersionId:string;readonly parameters:Readonly<Record<string,unknown>>;readonly proposalDigest:string;
  readonly assignmentDigest:string;readonly adoptionId:string;readonly ruleDefinitionId:string;readonly proofId:string;readonly artifactDigest:string;readonly effectiveFrom:Date;readonly effectiveTo:Date|null}

// Native lifecycle writers + effective read for the restricted runtime. Each call carries the caller's authorization.
export function createRestrictedLifecycle(sql:postgres.Sql,verify:Verify,clock:()=>Date=()=>new Date(),opts:RestrictedOptions={}){
  const ids=(...v:string[])=>v.every(isUuid);
  // One transaction per call; with bindSubject the provider token is bound to it first. Reads keep the pooled connection when not binding.
  const tx=<T>(authorization:string,subject:string,work:(q:postgres.TransactionSql)=>Promise<T>)=>
    sql.begin(async q=>{await bind(opts,q,authorization,subject);return work(q);}) as Promise<T>;
  const read=<T>(authorization:string,subject:string,work:(q:postgres.Sql|postgres.TransactionSql)=>Promise<T>)=>opts.bindSubject?tx(authorization,subject,work):work(sql);
  return {
    async registerActionSubject(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;subjectKind:'MONETARY'|'NONMONETARY'}){
      if(!ids(i.tenantId,i.scopeId)||!key(i.actionKey)||!['MONETARY','NONMONETARY'].includes(i.subjectKind))return fail('settings_input_invalid');
      const s=await subjectOf(verify,i.authorization);
      await tx(i.authorization,s,q=>q`SELECT api.register_action(${s},${i.tenantId}::uuid,${i.scopeId}::uuid,${i.actionKey}::text,${i.subjectKind}::text)`);
      return {actionKey:i.actionKey,subjectKind:i.subjectKind};
    },
    async publishSettings(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;settingsVersionId:string;approvalId:string;ruleDefinitionId:string;proofId:string;effectiveFrom:Date;effectiveTo?:Date|null;schemaVersion:string}){
      if(!ids(i.tenantId,i.scopeId,i.settingsVersionId,i.approvalId,i.ruleDefinitionId,i.proofId)||!key(i.actionKey))return fail('settings_input_invalid');
      const s=await subjectOf(verify,i.authorization);
      const [r]=await tx(i.authorization,s,q=>q<{publication_id:string;policy_version_id:string}[]>`SELECT * FROM api.publish_settings(${s},${i.tenantId}::uuid,${i.scopeId}::uuid,${i.actionKey}::text,${i.settingsVersionId}::uuid,${i.approvalId}::uuid,
        ${i.ruleDefinitionId}::uuid,${i.proofId}::uuid,${i.effectiveFrom}::timestamptz,${i.effectiveTo??null}::timestamptz,${i.schemaVersion}::text)`);
      return {publicationId:r.publication_id,policyVersionId:r.policy_version_id};
    },
    async adopt(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;publicationId:string}){
      if(!ids(i.tenantId,i.scopeId,i.publicationId)||!key(i.actionKey))return fail('settings_input_invalid');
      const s=await subjectOf(verify,i.authorization);
      const [r]=await tx(i.authorization,s,q=>q<{adoption_id:string;assignment_digest:string}[]>`SELECT * FROM api.adopt_settings(${s},${i.tenantId}::uuid,${i.scopeId}::uuid,${i.actionKey}::text,${i.publicationId}::uuid)`);
      return {adoptionId:r.adoption_id,assignmentDigest:r.assignment_digest};
    },
    // ---- native approval workflow (migration 036). The actor is ALWAYS the verified subject; tenant/scope/route/digests are derived by the database. ----
    // Request (with its receipt, binding and review stage) for registering the reviewed definition of the NEWEST open proposal.
    async requestDefinitionRegistration(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;settingsVersionId:string;reviewUntil:Date;quorum?:number}){
      if(!ids(i.tenantId,i.scopeId,i.settingsVersionId)||!key(i.actionKey)||(i.quorum!==undefined&&!Number.isInteger(i.quorum))||!(i.reviewUntil instanceof Date))return fail('settings_input_invalid');
      const s=await subjectOf(verify,i.authorization);
      const [r]=await tx(i.authorization,s,q=>q<{request_id:string;stage_id:string}[]>`SELECT * FROM api.request_definition_registration(${s},${i.tenantId}::uuid,${i.scopeId}::uuid,${i.actionKey}::text,${i.settingsVersionId}::uuid,${i.reviewUntil}::timestamptz,${i.quorum??null}::integer)`);
      return {requestId:r.request_id,stageId:r.stage_id};
    },
    // Request for publishing the policy. The reviewed payload carries the start AND the expiry (null = none); publication must match them exactly.
    async requestPolicyPublication(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;settingsVersionId:string;proofId:string;effectiveFrom:Date;effectiveTo:Date|null;reviewUntil:Date;quorum?:number}){
      if(!ids(i.tenantId,i.scopeId,i.settingsVersionId,i.proofId)||!key(i.actionKey)||(i.quorum!==undefined&&!Number.isInteger(i.quorum))||!(i.reviewUntil instanceof Date)||!(i.effectiveFrom instanceof Date)||(i.effectiveTo!==null&&!(i.effectiveTo instanceof Date)))return fail('settings_input_invalid');
      const s=await subjectOf(verify,i.authorization);
      const [r]=await tx(i.authorization,s,q=>q<{request_id:string;stage_id:string}[]>`SELECT * FROM api.request_policy_publication(${s},${i.tenantId}::uuid,${i.scopeId}::uuid,${i.actionKey}::text,${i.settingsVersionId}::uuid,${i.proofId}::uuid,
        ${i.effectiveFrom}::timestamptz,${i.effectiveTo}::timestamptz,${i.reviewUntil}::timestamptz,${i.quorum??null}::integer)`);
      return {requestId:r.request_id,stageId:r.stage_id};
    },
    // Request for ONE monetary effect: the exact amount, currency and effect digest reviewers approve, routed through the policy effective for exactly this action.
    async requestEffectApproval(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;amount:string;currency:string;effectDigest:string;reviewUntil:Date;quorum?:number}){
      if(!ids(i.tenantId,i.scopeId)||!key(i.actionKey)||(i.quorum!==undefined&&!Number.isInteger(i.quorum))||!(i.reviewUntil instanceof Date))return fail('settings_input_invalid');
      const s=await subjectOf(verify,i.authorization);
      const [r]=await tx(i.authorization,s,q=>q<{request_id:string;stage_id:string}[]>`SELECT * FROM api.request_effect_approval(${s},${i.tenantId}::uuid,${i.scopeId}::uuid,${i.actionKey}::text,${i.amount}::text,${i.currency}::text,${i.effectDigest}::text,${i.reviewUntil}::timestamptz,${i.quorum??null}::integer)`);
      return {requestId:r.request_id,stageId:r.stage_id};
    },
    // One vote by the verified subject on the request's pending stage. Quorum and request state are computed by the database from the stored votes.
    async castReview(i:{authorization:string;tenantId:string;requestId:string;decision:'APPROVE'|'REJECT'|'RETURN';reason:string}){
      if(!ids(i.tenantId,i.requestId)||!['APPROVE','REJECT','RETURN'].includes(i.decision)||typeof i.reason!=='string'||i.reason.length<1||i.reason.length>4000)return fail('settings_input_invalid');
      const s=await subjectOf(verify,i.authorization);
      const [r]=await tx(i.authorization,s,q=>q<{decision_id:string;stage_state:string;request_state:string}[]>`SELECT * FROM api.cast_review(${s},${i.tenantId}::uuid,${i.requestId}::uuid,${i.decision}::text,${i.reason}::text)`);
      return {decisionId:r.decision_id,stageState:r.stage_state,requestState:r.request_state};
    },
    // Registers the reviewed definition (only the request's own requester; the hash comes from the approved request).
    async registerDefinition(i:{authorization:string;tenantId:string;scopeId:string;approvalId:string;versionKey:string;schemaVersion:string;artifactId:string}){
      if(!ids(i.tenantId,i.scopeId,i.approvalId,i.artifactId)||!key(i.versionKey)||!key(i.schemaVersion))return fail('settings_input_invalid');
      const s=await subjectOf(verify,i.authorization);
      const [r]=await tx(i.authorization,s,q=>q<{definition_id:string}[]>`SELECT * FROM api.register_definition(${s},${i.tenantId}::uuid,${i.scopeId}::uuid,${i.approvalId}::uuid,${i.versionKey}::text,${i.schemaVersion}::text,${i.artifactId}::uuid)`);
      return {definitionId:r.definition_id};
    },
    // ---- support lifecycle configuration (migration 042, D1 SUPPORT_LIFECYCLE; no default). The mode, the prior version, the review route and quorum are
    // the database's; the request is independently reviewed (castReview) and then applied by its own requester. ----
    async requestSupportLifecycle(i:{authorization:string;tenantId:string;scopeId:string;mode:'REVERSIBLE'|'TERMINAL';reviewUntil:Date;quorum?:number}){
      if(!ids(i.tenantId,i.scopeId)||!['REVERSIBLE','TERMINAL'].includes(i.mode)||(i.quorum!==undefined&&!Number.isInteger(i.quorum))||!(i.reviewUntil instanceof Date))return fail('settings_input_invalid');
      const s=await subjectOf(verify,i.authorization);
      const [r]=await tx(i.authorization,s,q=>q<{request_id:string;stage_id:string}[]>`SELECT * FROM api.request_support_lifecycle(${s},${i.tenantId}::uuid,${i.scopeId}::uuid,${i.mode}::text,${i.reviewUntil}::timestamptz,${i.quorum??null}::integer)`);
      return {requestId:r.request_id,stageId:r.stage_id};
    },
    async applySupportLifecycle(i:{authorization:string;tenantId:string;scopeId:string;requestId:string}){
      if(!ids(i.tenantId,i.scopeId,i.requestId))return fail('settings_input_invalid');
      const s=await subjectOf(verify,i.authorization);
      const [r]=await tx(i.authorization,s,q=>q<{setting_id:string;version_no:number;suspension_mode:'REVERSIBLE'|'TERMINAL';effective_from:Date}[]>`SELECT * FROM api.apply_support_lifecycle(${s},${i.tenantId}::uuid,${i.scopeId}::uuid,${i.requestId}::uuid)`);
      return {settingId:r.setting_id,versionNo:r.version_no,mode:r.suspension_mode,effectiveFrom:r.effective_from};
    },
    // Configured versions (newest last) and the configuration requests not yet applied. No version = not configured: support grants are refused.
    async supportLifecycle(authorization:string,tenantId:string,scopeId:string){
      if(!ids(tenantId,scopeId))return fail('settings_input_invalid');
      const s=await subjectOf(verify,authorization);
      const rows=await read(authorization,s,q=>q<{kind:'SETTING'|'REQUEST';id:string;version_no:number|null;suspension_mode:string;state:string;at:Date;requested_by:string}[]>`SELECT * FROM api.support_lifecycle(${s},${tenantId}::uuid,${scopeId}::uuid)`);
      const versions=rows.filter(r=>r.kind==='SETTING').map(r=>Object.freeze({settingId:r.id,versionNo:r.version_no as number,mode:r.suspension_mode,effectiveFrom:r.at,actorId:r.requested_by}));
      const requests=rows.filter(r=>r.kind==='REQUEST').map(r=>Object.freeze({requestId:r.id,mode:r.suspension_mode,state:r.state,at:r.at,requestedBy:r.requested_by}));
      return Object.freeze({current:versions.at(-1)??null,versions:Object.freeze(versions),requests:Object.freeze(requests)});
    },
    // The ONLY effectiveness source. Reads at the DATABASE's current time unless a historical instant is asked for (verification only).
    async effective(authorization:string,tenantId:string,scopeId:string,actionKey:string,at:Date|null=null):Promise<EffectiveSettings|null>{
      if(!ids(tenantId,scopeId)||!key(actionKey))return null;
      const s=await subjectOf(verify,authorization);
      const [r]=await read(authorization,s,q=>q<{settings_version_id:string;version_no:number;policy_version_id:string;parameters:Record<string,unknown>;proposal_digest:string;assignment_digest:string;adoption_id:string;
        rule_definition_id:string;proof_ref:string;definition_hash:string;effective_from:Date;effective_to:Date|null}[]>`
        SELECT * FROM api.effective_settings(${s},${tenantId}::uuid,${scopeId}::uuid,${actionKey}::text,coalesce(${at}::timestamptz,clock_timestamp()))`);
      return r?Object.freeze({settingsVersionId:r.settings_version_id,versionNo:r.version_no,policyVersionId:r.policy_version_id,parameters:Object.freeze(r.parameters),proposalDigest:r.proposal_digest,
        assignmentDigest:r.assignment_digest,adoptionId:r.adoption_id,ruleDefinitionId:r.rule_definition_id,proofId:r.proof_ref,artifactDigest:r.definition_hash,effectiveFrom:r.effective_from,effectiveTo:r.effective_to}):null;
    },
    // Controlled lifecycle: REVOKE (final) / SUSPEND / RESUME of the CURRENT adopted settings. Append-only, versioned, authority-bound, database-clock; never deletes history.
    async endSettings(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;kind:'REVOKE'|'SUSPEND'|'RESUME';reason:string}){
      if(!ids(i.tenantId,i.scopeId)||!key(i.actionKey)||!['REVOKE','SUSPEND','RESUME'].includes(i.kind)||typeof i.reason!=='string'||i.reason.length<1||i.reason.length>2000)return fail('settings_input_invalid');
      const s=await subjectOf(verify,i.authorization);
      const [r]=await tx(i.authorization,s,q=>q<{termination_id:string;seq:number;settings_version_id:string}[]>`SELECT * FROM api.end_settings(${s},${i.tenantId}::uuid,${i.scopeId}::uuid,${i.actionKey}::text,${i.kind}::text,${i.reason}::text)`);
      return {terminationId:r.termination_id,seq:r.seq,settingsVersionId:r.settings_version_id};
    },
    async terminationHistory(authorization:string,tenantId:string,scopeId:string,actionKey:string){
      if(!ids(tenantId,scopeId)||!key(actionKey))return fail('settings_input_invalid');
      const s=await subjectOf(verify,authorization);
      const rows=await read(authorization,s,q=>q<{id:string;settings_version_id:string;seq:number;kind:string;reason:string;actor_id:string;observed_at:string}[]>`SELECT * FROM api.termination_history(${s},${tenantId}::uuid,${scopeId}::uuid,${actionKey}::text)`);
      return Object.freeze(rows.map(r=>Object.freeze({id:r.id,settingsVersionId:r.settings_version_id,seq:r.seq,kind:r.kind,reason:r.reason,actorId:r.actor_id,at:r.observed_at})));
    },
    async actionSubjectKind(authorization:string,tenantId:string,scopeId:string,actionKey:string){
      const s=await subjectOf(verify,authorization);
      const [r]=await read(authorization,s,q=>q<{k:string|null}[]>`SELECT api.action_subject_kind(${s},${tenantId}::uuid,${scopeId}::uuid,${actionKey}::text) AS k`);return r?.k??null;
    },
    async workspaces(authorization:string){
      const s=await subjectOf(verify,authorization);
      // Display labels come from the subject's own current memberships (migration 037); they authorize nothing.
      const rows=await read(authorization,s,q=>q<{tenant_id:string;scope_id:string;tenant_name:string;scope_kind:string}[]>`SELECT * FROM api.workspace_overview(${s})`);
      return Object.freeze(rows.map(r=>Object.freeze({tenant_id:r.tenant_id,scope_id:r.scope_id,name:(r.tenant_name||'').slice(0,200)||undefined,scope_kind:(r.scope_kind||'').slice(0,40)||undefined})));
    },
    async overview(authorization:string,tenantId:string,scopeId:string){
      const s=await subjectOf(verify,authorization);
      const [actions,caps]=await read(authorization,s,async q=>[await q<{action_key:string;subject_kind:string}[]>`SELECT * FROM api.settings_actions(${s},${tenantId}::uuid,${scopeId}::uuid)`,
        await q<{action_key:string}[]>`SELECT * FROM api.settings_capabilities(${s},${tenantId}::uuid,${scopeId}::uuid)`] as const);
      return Object.freeze({actions:Object.freeze(actions.map(a=>Object.freeze({actionKey:a.action_key,subjectKind:a.subject_kind}))),
        capabilities:Object.freeze(caps.map(c=>c.action_key))});
    },
  };
}

// The B01 session/root-scope reads as api.* calls: the connected role needs no table privilege for them either.
// With opts.bindSubject (UI-F1) each read runs in its own transaction with the caller's token bound first; the backend passes the caller's
// authorization. Binding without an authorization is impossible, so such a call is refused (fail closed), never run unbound.
export function createRestrictedRootQueries(sql:postgres.Sql,opts:RestrictedOptions={}):RootQueries{
  const on=<T>(subject:string,authorization:string|undefined,work:(q:postgres.Sql|postgres.TransactionSql)=>Promise<T>):Promise<T>=>{
    if(!opts.bindSubject)return work(sql);
    if(typeof authorization!=='string'||!authorization.length)return Promise.reject(new TypeError('restricted_unauthenticated'));
    return sql.begin(async q=>{await bind(opts,q,authorization,subject);return work(q);}) as Promise<T>;};
  return {
    async registered(subject,authorization){const [r]=await on(subject,authorization,q=>q<{ok:boolean}[]>`SELECT api.session_registered(${subject}::text) AS ok`);return r?.ok===true;},
    membership:(subject,tenantId,scopeId,authorization)=>on(subject,authorization,q=>q<RootRow[]>`SELECT * FROM api.root_membership(${subject}::text,${tenantId}::uuid,${scopeId}::uuid)` as unknown as Promise<RootRow[]>),
    denialBasis:(subject,actor,request,authorization)=>on(subject,authorization,q=>readDirectScopeDenial(q,subject,actor,request,
      async(s,t,sc,a)=>(await q<{basis:DenySource|null}[]>`SELECT api.direct_root_deny_basis(${s}::text,${t}::uuid,${sc}::uuid,${a}::text) AS basis`)[0]?.basis??null)),
  };
}
