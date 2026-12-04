// Actual runtime composition (CP06 R1, LOCAL CANDIDATE, unreviewed). `node src/server.ts` builds the app from operator configuration:
// verified provider sessions -> server-resolved workspaces -> native authority -> settings/trust routes over the real database.
// Properties: (1) NOTHING is wired unless the complete configuration is present (otherwise createApp() default-deny is used unchanged);
// (2) the database connection string and provider URLs come from the operator's environment only, never from requests, source or logs;
// (3) mandatory review is DERIVED from the authoritative action registry (pol.action_subject_kind), never from a request field;
// (4) the application connects as whatever role the operator provides: it uses no superuser-only feature itself (see the role contract in
//     docs/B02_RUNTIME_ROLES.md for what a restricted role still lacks today).
import postgres from 'postgres';
import type {createApp as CreateApp,AppExtras} from './server.ts'; // type-only: server.ts's entry point imports this module, so a value import would be circular
import {createRootScopeBackend} from './root-scope-backend.ts';
import {createWorkspaceResolver} from './workspace-postgres.ts';
import {createApprovalSettingsService} from './approval-settings.ts';
import {createPostgresSettingsAuthority,createPostgresSettingsStore} from './approval-settings-postgres.ts';
import {createSettingsLifecycle} from './settings-lifecycle-postgres.ts';
import {createPolicyLifecycleWriter} from './policy-lifecycle-postgres.ts';
import {createTrustAnchorService} from './trust-anchor.ts';
import {createPostgresTrustStore} from './trust-anchor-postgres.ts';
import {createPrincipalResolver} from './trust-setup-route.ts';
import type {ProviderSessionClient,SubjectTrust} from './verified-subject.ts';

// Server-side session lookup against the configured provider (GoTrue /user). The bearer is the caller's, the endpoint is the operator's.
export function createProviderSessionClient(apiUrl:string,publishableKey?:string):ProviderSessionClient{
  const base=apiUrl.replace(/\/+$/,'');
  return {async getUser(jwt,signal){
    try{
      const r=await fetch(base+'/user',{headers:{Authorization:'Bearer '+jwt,...(publishableKey?{apikey:publishableKey}:{})},signal});
      if(!r.ok)return {data:{user:null},error:{status:r.status}};
      const u=await r.json() as {id?:unknown;is_anonymous?:unknown};
      return typeof u.id==='string'?{data:{user:{id:u.id,is_anonymous:u.is_anonymous===true}},error:null}:{data:{user:null},error:{status:502}};
    }catch{return {data:{user:null},error:{status:503}};}
  }};
}

export interface RuntimeConfig {
  readonly databaseUrl:string;           // operator-supplied; never logged
  readonly authIssuer:string;            // exact trusted issuer URL
  readonly authAudience:string;
  readonly authAlgorithm:string;
  readonly authPublicKeys:string;        // JSON Web Key Set containing PUBLIC keys only
  readonly authApiUrl:string;            // provider API used only for server-side session lookup
  readonly browserAuthUrl?:string;       // public provider endpoint for the browser ('/auth/v1' gateway or the exact issuer URL)
  readonly browserPublishableKey?:string;
}
const REQUIRED:ReadonlyArray<readonly [keyof RuntimeConfig,string]>=[['databaseUrl','C10_DATABASE_URL'],['authIssuer','C10_AUTH_ISSUER'],['authAudience','C10_AUTH_AUDIENCE'],
  ['authAlgorithm','C10_AUTH_ALGORITHM'],['authPublicKeys','C10_AUTH_PUBLIC_KEYS'],['authApiUrl','C10_AUTH_API_URL']];
// Returns null unless EVERY required setting is present: a partial configuration never half-wires the app.
export function readRuntimeConfig(env:Readonly<Record<string,string|undefined>>):RuntimeConfig|null{
  const out:Record<string,string>={};
  for(const [field,name] of REQUIRED){const v=env[name];if(typeof v!=='string'||!v.trim())return null;out[field]=v;}
  if(env.C10_BROWSER_AUTH_URL)out.browserAuthUrl=env.C10_BROWSER_AUTH_URL;
  if(env.C10_BROWSER_PUBLISHABLE_KEY)out.browserPublishableKey=env.C10_BROWSER_PUBLISHABLE_KEY;
  return Object.freeze(out) as unknown as RuntimeConfig;
}
export interface RuntimeParts {readonly createApp:typeof CreateApp;readonly sql?:postgres.Sql;readonly auth?:ProviderSessionClient}
export function composeRuntime(config:RuntimeConfig,parts:RuntimeParts){
  const sql=parts.sql??postgres(config.databaseUrl,{max:10,onnotice:()=>{}});
  const publicKeys=JSON.parse(config.authPublicKeys);
  const trust:SubjectTrust={issuer:config.authIssuer,audience:config.authAudience,algorithm:config.authAlgorithm,publicKeys};
  const auth=parts.auth??createProviderSessionClient(config.authApiUrl,config.browserPublishableKey);
  const native=createRootScopeBackend(trust,sql,auth);
  const authority=createPostgresSettingsAuthority(sql,native.verifySubject);
  const settings=createApprovalSettingsService(createPostgresSettingsStore(sql),authority);
  const lifecycle=createSettingsLifecycle(sql,authority,createPolicyLifecycleWriter(sql));
  const extras:AppExtras={
    workspaces:createWorkspaceResolver(sql,native.verifySubject),
    approvalSettings:{service:settings,
      // The registry, not the caller, says whether review is mandatory: every registered MONETARY action requires independent review.
      mandatoryReview:async(_a,tenantId,_s,actionKey)=>{
        const [r]=await sql<{subject_kind:string}[]>`SELECT subject_kind FROM pol.action_subject_kind WHERE tenant_id=${tenantId} AND action_key=${actionKey}`;
        return r?.subject_kind==='MONETARY'?true:null;},
      isEffective:async v=>(await lifecycle.effective(v.tenantId,v.scopeId,v.actionKey))?.settingsVersionId===v.id},
    trustSetup:{service:createTrustAnchorService(createPostgresTrustStore(sql),{}),principalOf:createPrincipalResolver(sql,native.verifySubject)},
  };
  const app=parts.createApp({trust,sql,auth,...(config.browserAuthUrl?{browserAuth:{url:config.browserAuthUrl,publishableKey:config.browserPublishableKey}}:{})},extras);
  return {app,sql,lifecycle,close:()=>sql.end({timeout:5})};
}
