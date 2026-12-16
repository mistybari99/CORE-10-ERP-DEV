// Actual runtime composition (CP06 R1, LOCAL CANDIDATE, unreviewed). `node src/server.ts` builds the app from operator configuration:
// verified provider sessions -> server-resolved workspaces -> native authority -> settings/trust routes over the real database.
// Properties: (1) NOTHING is wired unless the complete configuration is present (otherwise createApp() default-deny is used unchanged);
// (2) the database connection string and provider URLs come from the operator's environment only, never from requests, source or logs;
// (3) mandatory review is DERIVED from the authoritative action registry (pol.action_subject_kind), never from a request field;
// (4) the application connects as the RESTRICTED role (migration 034): no table privilege, no BYPASSRLS; every read/write is an api.* call that
//     re-proves the verified subject's authority. The only privileged connection is the optional, separate Owner-ceremony one (see docs/B02_RUNTIME_ROLES.md).
import postgres from 'postgres';
import type {createApp as CreateApp,AppExtras} from './server.ts'; // type-only: server.ts's entry point imports this module, so a value import would be circular
import {createRootScopeBackend} from './root-scope-backend.ts';
import {createWorkspaceResolver} from './workspace-postgres.ts';
import {createApprovalSettingsService} from './approval-settings.ts';
import {createRestrictedSettingsAuthority,createRestrictedSettingsStore,createRestrictedLifecycle,createRestrictedRootQueries} from './restricted-runtime-postgres.ts';
import {createTrustAnchorService} from './trust-anchor.ts';
import {createPostgresTrustStore} from './trust-anchor-postgres.ts';
import {createPrincipalResolver} from './trust-setup-route.ts';
import {createWorkspaceConsole} from './workspace-console-postgres.ts';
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
  readonly ceremonyDatabaseUrl?:string; // optional separate privileged connection for the Owner trust ceremony route only
}
const REQUIRED:ReadonlyArray<readonly [keyof RuntimeConfig,string]>=[['databaseUrl','C10_DATABASE_URL'],['authIssuer','C10_AUTH_ISSUER'],['authAudience','C10_AUTH_AUDIENCE'],
  ['authAlgorithm','C10_AUTH_ALGORITHM'],['authPublicKeys','C10_AUTH_PUBLIC_KEYS'],['authApiUrl','C10_AUTH_API_URL']];
// Returns null unless EVERY required setting is present: a partial configuration never half-wires the app.
export function readRuntimeConfig(env:Readonly<Record<string,string|undefined>>):RuntimeConfig|null{
  const out:Record<string,string>={};
  for(const [field,name] of REQUIRED){const v=env[name];if(typeof v!=='string'||!v.trim())return null;out[field]=v;}
  if(env.C10_BROWSER_AUTH_URL)out.browserAuthUrl=env.C10_BROWSER_AUTH_URL;
  if(env.C10_BROWSER_PUBLISHABLE_KEY)out.browserPublishableKey=env.C10_BROWSER_PUBLISHABLE_KEY;
  if(env.C10_CEREMONY_DATABASE_URL)out.ceremonyDatabaseUrl=env.C10_CEREMONY_DATABASE_URL;
  return Object.freeze(out) as unknown as RuntimeConfig;
}
export interface RuntimeParts {readonly createApp:typeof CreateApp;readonly sql?:postgres.Sql;readonly auth?:ProviderSessionClient;
  // Optional SEPARATE privileged connection used ONLY by the Owner trust-setup ceremony route (016 ceremony roles). Never the application role.
  readonly ceremonySql?:postgres.Sql}
export function composeRuntime(config:RuntimeConfig,parts:RuntimeParts){
  // C10_DATABASE_URL is the RESTRICTED application role (member of c10_app_writer; migration 034). It has no table privilege: everything below is api.*.
  const sql=parts.sql??postgres(config.databaseUrl,{max:10,onnotice:()=>{}});
  const ceremonySql=parts.ceremonySql??(config.ceremonyDatabaseUrl?postgres(config.ceremonyDatabaseUrl,{max:2,onnotice:()=>{}}):undefined);
  const publicKeys=JSON.parse(config.authPublicKeys);
  const trust:SubjectTrust={issuer:config.authIssuer,audience:config.authAudience,algorithm:config.authAlgorithm,publicKeys};
  const auth=parts.auth??createProviderSessionClient(config.authApiUrl,config.browserPublishableKey);
  // UI-F1: every session, workspace and settings call binds the caller's provider token to its own transaction (api.bind_subject, 040)
  // wherever the database has a pinned key, so /api/v1/session and the workspace list keep working after the key is pinned.
  const bound={bindSubject:'when_required'} as const;
  const queries=createRestrictedRootQueries(sql,bound);
  const native=createRootScopeBackend(trust,sql,auth,queries);
  const authority=createRestrictedSettingsAuthority(sql,native.verifySubject,bound);
  const settings=createApprovalSettingsService(createRestrictedSettingsStore(sql,native.verifySubject,bound),authority);
  const lifecycle=createRestrictedLifecycle(sql,native.verifySubject,undefined,bound);
  const extras:AppExtras={
    workspaces:async authorization=>lifecycle.workspaces(authorization).catch(()=>null),
    approvalSettings:{service:settings,
      // The registry, not the caller, says whether review is mandatory: every registered MONETARY action requires independent review.
      mandatoryReview:async(authorization,tenantId,scopeId,actionKey)=>(await lifecycle.actionSubjectKind(authorization,tenantId,scopeId,actionKey))==='MONETARY'?true:null,
      isEffective:async(v,authorization)=>(await lifecycle.effective(authorization,v.tenantId,v.scopeId,v.actionKey))?.settingsVersionId===v.id,
      lifecycle},
    // Workspace screens (UI thread): every op is one api.* call bound to the caller's own provider token (040), re-proving authority.
    // Owner 2026-12-16 (supersedes the M1b listing of 2026-12-14): the composed runtime (the Protected DEV preview) shows every screen whose
    // backend THIS database has deployed (BUILT); the server decides, never the browser, and the database still refuses each call as before
    // (the DEMO gate for commands, HELD for a read that needs a bound subject) (src/workspace-console-route.ts visibility).
    workspaceConsole:createWorkspaceConsole(sql,native.verifySubject,{visibility:'BUILT'}),
    ...(ceremonySql?{trustSetup:{service:createTrustAnchorService(createPostgresTrustStore(ceremonySql),{}),principalOf:createPrincipalResolver(ceremonySql,native.verifySubject)}}:{}),
  };
  const app=parts.createApp({trust,sql,auth,queries,...(config.browserAuthUrl?{browserAuth:{url:config.browserAuthUrl,publishableKey:config.browserPublishableKey}}:{})},extras);
  return {app,sql,lifecycle,close:async()=>{await sql.end({timeout:5});if(ceremonySql&&!parts.ceremonySql)await ceremonySql.end({timeout:5});}};
}
