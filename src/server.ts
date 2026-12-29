import { gzipSync } from 'node:zlib';
import { Buffer } from 'node:buffer';
import type postgres from 'postgres';
import type { ProviderSessionClient, SubjectTrust } from './verified-subject.ts';
import { createRootScopeBackend, type RootQueries } from './root-scope-backend.ts';
import { createHeldActivationAvailability, type HeldActivationAvailability } from './activation-policy.ts';
import { heldActivationRead, type ProvisioningTrust, type PlatformAuthorityCheckpoint } from './platform-authority.ts';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createApprovalSettingsRoute, type ApprovalSettingsRouteDeps } from './approval-settings-route.ts';
import type { WorkspaceResolver } from './workspace-postgres.ts';
import { createTrustSetupRoute, type TrustSetupRouteDeps } from './trust-setup-route.ts';
import { createWorkspaceConsoleRoute, type WorkspaceConsoleDeps } from './workspace-console-route.ts';
import { matchesResolveScopeRoot, parseResolveScope, ScopeMismatch, type ResolveScopeBackend } from './resolve-scope.ts';

const resources = new Map([
  ['/availability.js', ['availability.js','text/javascript; charset=utf-8']],
  ['/approval-settings.js', ['approval-settings.js','text/javascript; charset=utf-8']],
  ['/language.js', ['language.js','text/javascript; charset=utf-8']],
  ['/provider-fetch.js', ['provider-fetch.js','text/javascript; charset=utf-8']],
  ['/workspace.js', ['workspace.js','text/javascript; charset=utf-8']],
  ['/workspace-locales.json', ['workspace-locales.json','application/json']],
  ['/app-text.js', ['app-text.js','text/javascript; charset=utf-8']],
  ['/app-main.js', ['app-main.js','text/javascript; charset=utf-8']], ['/app-locales.json', ['app-locales.json','application/json']],
  ['/preview-registry.json', ['preview-registry.json','application/json']],
  ['/app-reactivation.js', ['app-reactivation.js','text/javascript; charset=utf-8']],
  ['/app-scenarios.js', ['app-scenarios.js','text/javascript; charset=utf-8']],
  ['/app-projections.js', ['app-projections.js','text/javascript; charset=utf-8']],
  ['/app-subjects.js', ['app-subjects.js','text/javascript; charset=utf-8']],
  ['/app-activation.js', ['app-activation.js','text/javascript; charset=utf-8']],
  ['/app-evidence.js', ['app-evidence.js','text/javascript; charset=utf-8']],
  ['/app-sales.js', ['app-sales.js','text/javascript; charset=utf-8']],
  ['/app-sales-text.js', ['app-sales-text.js','text/javascript; charset=utf-8']],
  ['/app-buying.js', ['app-buying.js','text/javascript; charset=utf-8']],
  ['/app-actions.js', ['app-actions.js','text/javascript; charset=utf-8']],
  ['/app.css', ['app.css','text/css']],
  ['/', ['index.html','text/html; charset=utf-8']], ['/styles.css',['styles.css','text/css']],
  ['/shell.js',['shell.js','text/javascript']], ['/locales.json',['locales.json','application/json']]
]);
// H-21.99 signed cold trace. Never infer eligibility from a suffix, MIME or directory.
// The provider script is the fixed package asset, only after its existing route gate.
export const staticGzipPaths = Object.freeze([
  '/styles.css', '/app.css', '/shell.js', '/provider-fetch.js', '/availability.js', '/language.js',
  '/approval-settings.js', '/auth-client.js', '/locales.json', '/app-text.js', '/app-main.js', '/app-actions.js',
]);

const publicVariants = new Set<string>(staticGzipPaths);

function representations(header: string | undefined) {
  const weights = new Map<string, number>();
  let malformed = false;
  for (const part of header?.split(',') ?? []) {
    if (!part.trim()) continue;
    const match = /^([!#$%&'*+.^_`|~a-z0-9-]+)(?:[ \t]*;[ \t]*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(part.trim());
    if (!match) { malformed = true; continue; }
    const token = match[1].toLowerCase();
    // Repeated codings must never undo a refusal.
    weights.set(token, Math.min(weights.get(token) ?? 1, Number(match[2] ?? 1)));
  }
  const wildcard = weights.get('*');
  const gzip = weights.get('gzip') ?? wildcard ?? 0;
  const identity = weights.get('identity') ?? (wildcard === 0 ? 0 : 1);
  return { identity: identity > 0, gzip: !malformed && gzip > 0 && gzip >= identity };
}

// The Worker sink can supply the build-time representation of the same immutable asset.
type StaticSink = ServerResponse & {
  clientEncoding?: string;
  staticGzip?: (path: string) => Uint8Array;
};

function sendStatic(req: IncomingMessage, res: StaticSink, path: string, mime: string, content: Uint8Array | string) {
  const head = req.method === 'HEAD';
  const plain = () => res.writeHead(200, {'Content-Type':mime}).end(head ? undefined : content);
  if (!publicVariants.has(path) || res.getHeader('Content-Encoding') || res.getHeader('Set-Cookie') ||
      res.getHeader('Content-Range')) return plain();

  const vary = String(res.getHeader('Vary') ?? '').split(',').map(v => v.trim()).filter(Boolean);
  if (!vary.some(v => v === '*' || v.toLowerCase() === 'accept-encoding')) {
    res.setHeader('Vary', [...vary, 'Accept-Encoding'].join(', '));
  }
  const choice = representations(res.clientEncoding ?? req.headers['accept-encoding']);
  // These requests may only use identity. A gzip offer cannot override an identity refusal.
  const identityOnly = req.headers.range !== undefined || req.headers.cookie !== undefined ||
    req.headers.authorization !== undefined;
  const bytes = typeof content === 'string' ? Buffer.from(content) : content;
  if (!identityOnly && choice.gzip && bytes.length <= 512 * 1024 && !(bytes[0] === 0x1f && bytes[1] === 0x8b)) {
    let encoded: Uint8Array | undefined;
    try { encoded = res.staticGzip ? res.staticGzip(path) : gzipSync(bytes, {level: 6}); }
    catch { /* No headers committed. Only fall back to an acceptable representation. */ }
    if (encoded) {
      res.writeHead(200, {'Content-Type':mime, 'Content-Encoding':'gzip','Content-Length':encoded.length});
      return res.end(head ? undefined : encoded);
    }
  }
  if (!choice.identity) return res.writeHead(406, {'Content-Length':0}).end();
  res.writeHead(200, {'Content-Type':mime, 'Content-Length':bytes.length});
  return res.end(head ? undefined : bytes);
}

const denied = {code:'scope_denied', effect_refs:[]};
function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify(value));
}
// CFG-06-ResolveScope uses transient read responses. This ID names only the
// response; it is neither a stored command receipt nor a client correlation ID.
function scopeFailure(res: ServerResponse, status: 'REJECTED' | 'RETRYABLE_FAILURE') {
  const retry = status === 'RETRYABLE_FAILURE';
  return json(res, retry ? 503 : 403, {
    envelope: {
      receipt_id: randomUUID(), status,
      error_code: retry ? 'unavailable' : 'scope_denied',
      safe_next_action: retry ? 'Retry the request.' : 'Select an authorized workspace.',
      effect_refs: []
    }
  });
}
async function resolveScope(req: IncomingMessage, res: ServerResponse, backend?: ResolveScopeBackend) {
  const authorization = req.headers.authorization;
  if (!backend || !authorization) return json(res,403,denied);
  let subject;
  try {
    subject = await backend.verifySubject(authorization);
  } catch {
    return scopeFailure(res,'RETRYABLE_FAILURE');
  }
  if (!subject) return json(res,403,denied);
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json(res,415,{code:'invalid_format',effect_refs:[]});
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) return json(res,413,{code:'request_too_large',effect_refs:[]});
    parts.push(chunk);
  }
  let request;
  try {
    const body = new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts));
    request = parseResolveScope(JSON.parse(body));
  } catch (error) {
    if (error instanceof ScopeMismatch) return scopeFailure(res,'REJECTED');
    return json(res,400,{code:'invalid_envelope',effect_refs:[]});
  }
  const {tenant_id,scope_id} = request.envelope;
  let current;
  try {
    current = await backend.resolveRootMembership(subject,tenant_id,scope_id,authorization);
  } catch {
    return scopeFailure(res,'RETRYABLE_FAILURE');
  }
  if (!current || !matchesResolveScopeRoot(request,current)) return scopeFailure(res,'REJECTED');
  try {
    const denial=await backend.resolveDirectDenial?.(authorization,subject,current.actor_id,request);
    if (denial?.allowed===false) {
      // The source version and digest stay private. The envelope names this
      // transient refusal only and carries no actor, grant, record or effect.
      return json(res,403,{envelope:{receipt_id:randomUUID(),status:'REJECTED',error_code:'scope_denied',
        safe_next_action:'Choose another action in this workspace.',effect_refs:[]}});
    }
  } catch {
    return scopeFailure(res,'RETRYABLE_FAILURE');
  }
  return scopeFailure(res,'REJECTED');
}
interface RootSessionOptions {
  queries?: RootQueries;
  trust: SubjectTrust;
  auth?: ProviderSessionClient;
  browserAuth?: { url: string; publishableKey?: string };
}
type LocalRootConnection = RootSessionOptions & (
  { sql: postgres.ISql; platformAvailability?: undefined } |
  { sql: postgres.Sql; auth: ProviderSessionClient; platformAvailability: {
    trust: ProvisioningTrust;
    currentProof: (signal: AbortSignal) => Promise<PlatformAuthorityCheckpoint | null>;
  } }
);

// Only the server chooses this public provider endpoint. The contained bearer
// is always verified against the independent server trust before ERP lookup.
function browserProvider(config: LocalRootConnection['browserAuth'], issuer: string) {
  if (!config) return;
  const localPath = config.url === '/auth/v1';
  const url = localPath ? undefined : new URL(config.url);
  if (url && (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname))))) {
    throw new TypeError('Invalid public authentication endpoint');
  }
  // A first-party /auth/v1 gateway is explicit. A directly contacted provider
  // must match the exact trusted issuer URL, including its API path.
  if (url && url.href !== new URL(issuer).href) throw new TypeError('Browser endpoint must match the trusted issuer');
  if (config.publishableKey !== undefined && !/^sb_publishable_[A-Za-z0-9_-]+$/.test(config.publishableKey)) {
    throw new TypeError('Expected a publishable browser key');
  }
  return { origin: url?.origin, url: url?.href ?? '/auth/v1', key: config.publishableKey ?? '' };
}

// Optional trusted dependencies. Absent => every /api/v1 path other than the existing session/ResolveScope routes stays denied.
// readResource: how static shell files are loaded. Default: the web/ directory and the lock-installed provider bundle on disk (Node).
// A host without a filesystem (the Cloudflare Worker adapter) supplies the same build-time files from memory. It never changes routing.
export type ResourceReader = (name: string) => Promise<Uint8Array | string>;
// workspaceConsole: the workspace screens' read/command route (/api/v1/workspace/<op>, src/workspace-console-route.ts). Absent => denied.
export interface AppExtras { approvalSettings?: ApprovalSettingsRouteDeps; workspaces?: WorkspaceResolver; trustSetup?: TrustSetupRouteDeps; workspaceConsole?: WorkspaceConsoleDeps; readResource?: ResourceReader }
const AUTH_CLIENT = 'auth-client.js';
const readFromDisk: ResourceReader = name => readFile(name === AUTH_CLIENT
  ? new URL('../node_modules/@supabase/supabase-js/dist/umd/supabase.js', import.meta.url) : new URL('../web/'+name, import.meta.url));
// Every request body has a limit. Three workspace commands need more than the usual one: an evidence document of 1 MB travels as base64 text, and
// a stock count may have 1,000 lines. Their own functions check the content; this only decides how much is read.
// Only the workspace routes answer 413; approval settings and trust setup keep their pinned 400 for every unreadable body (tools/b02_gates.py).
const BODY_LIMIT = 64 * 1024;
const LARGER_BODY: ReadonlyMap<string, number> = new Map([['register_opening_source_evidence', 1536 * 1024], ['register_rule_definition_evidence', 1536 * 1024],
  ['b04_record_count', 256 * 1024]].map(([op, limit]) => ['/api/v1/workspace/' + op, limit as number]));
class BodyTooLarge extends Error {}
const bodyRefused = (res: ServerResponse, e: unknown) => e instanceof BodyTooLarge
  ? json(res,413,{code:'request_too_large',effect_refs:[]}) : json(res,400,{code:'invalid_request',effect_refs:[]});
async function readSmallJson(req: IncomingMessage, limit = BODY_LIMIT): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new TypeError('format');
  if (Number(req.headers['content-length']) > limit) throw new BodyTooLarge();
  const parts: Buffer[] = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw new BodyTooLarge(); parts.push(chunk); }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)));
}
export function createApp(authority?: ResolveScopeBackend | LocalRootConnection, extras?: AppExtras) {
  return createServer(createHandler(authority, extras));
}
// The request handler itself, host-neutral: Node's http server (createApp) and the Worker adapter both drive exactly this function.
export function createHandler(authority?: ResolveScopeBackend | LocalRootConnection, extras?: AppExtras) {
  const readResource = extras?.readResource ?? readFromDisk;
  const settingsRoute = extras?.approvalSettings ? createApprovalSettingsRoute(extras.approvalSettings) : undefined;
  const trustRoute = extras?.trustSetup ? createTrustSetupRoute(extras.trustSetup) : undefined;
  const consoleRoute = extras?.workspaceConsole ? createWorkspaceConsoleRoute(extras.workspaceConsole) : undefined;
  const provider = authority && !('verifySubject' in authority) && authority.auth
    ? browserProvider(authority.browserAuth, authority.trust.issuer) : undefined;
  let backend: ResolveScopeBackend | undefined;
  let hasRegisteredSession: ((authorization: string) => Promise<boolean>) | undefined;
  let heldStatus: ((authorization: string) => Promise<HeldActivationAvailability | null>) | undefined;
  if (authority && !('verifySubject' in authority)) {
    const native = createRootScopeBackend(authority.trust, authority.sql, authority.auth, authority.queries);
    backend = native;
    hasRegisteredSession = native.hasRegisteredSession;
    if (authority.platformAvailability) {
      const {trust, currentProof} = authority.platformAvailability;
      const read = createHeldActivationAvailability(authority.sql,trust,authority.trust,authority.auth,currentProof);
      const scope = trust.heldActivationStatus!.registeredScopeId;
      heldStatus = authorization => read(heldActivationRead,scope,authorization);
    }
  } else {
    backend = authority;
  }
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" +
      (provider?.origin ? "; connect-src 'self' " + provider.origin : ''));
    const path = req.url?.split('?')[0] ?? '';
    try {
      if (path === '/api/v1/session' && req.method === 'GET') {
        let authenticated = false;
        const authorization = req.headers.authorization;
        if (hasRegisteredSession && authorization) {
          try {
            authenticated = await hasRegisteredSession(authorization);
            if (authenticated && heldStatus) {
              const availability = await heldStatus(authorization);
              if (availability) return json(res,200,{authenticated:true,workspace:null,admitted_actions:[],availability});
              authenticated = await hasRegisteredSession(authorization);
            }
          }
          catch { return json(res,503,{code:'unavailable'}); }
        }
        // Workspaces are server-resolved memberships only; they admit no action. A resolver failure holds the session closed.
        let workspaces: readonly object[] | undefined;
        if (authenticated && authorization && extras?.workspaces) {
          try { workspaces = (await extras.workspaces(authorization)) ?? []; }
          catch { return json(res,503,{code:'unavailable'}); }
        }
        return json(res,200,workspaces === undefined ? {authenticated,workspace:null,admitted_actions:[]}
          : {authenticated,workspace:null,admitted_actions:[],workspaces});
      }
      if (path === '/api/v1/commands/ResolveScope' && req.method === 'POST') return await resolveScope(req,res,backend);
      if (settingsRoute && path.startsWith('/api/v1/approval-settings/')) {
        let body: unknown = null;
        if (req.method === 'POST') { try { body = await readSmallJson(req); } catch { return json(res,400,{code:'invalid_request',effect_refs:[]}); } }
        const result = await settingsRoute({method:req.method ?? '',path,authorization:req.headers.authorization,body});
        if (result) return json(res,result.status,result.body);
      }
      if (trustRoute && path.startsWith('/api/v1/trust-setup/')) {
        let body: unknown = null;
        if (req.method === 'POST') { try { body = await readSmallJson(req); } catch { return json(res,400,{code:'invalid_request',effect_refs:[]}); } }
        const result = await trustRoute({method:req.method ?? '',path,authorization:req.headers.authorization,body});
        if (result) return json(res,result.status,result.body);
      }
      if (consoleRoute && path.startsWith('/api/v1/workspace/')) {
        let body: unknown = null;
        if (req.method === 'POST') { try { body = await readSmallJson(req, LARGER_BODY.get(path)); } catch (e) { return bodyRefused(res,e); } }
        const result = await consoleRoute({method:req.method ?? '',path,authorization:req.headers.authorization,body});
        if (result) return json(res,result.status,result.body);
      }
      if (path === '/api/v1/commands' && req.method === 'POST') return json(res,403,denied);
      if (/^\/(api\/v1\/|central(?:\/|$)|business(?:\/|$)|staff(?:\/|$))/.test(path)) return json(res,403,denied);
      if (provider && path === '/auth-client.js' && (req.method === 'GET' || req.method === 'HEAD')) {
        return sendStatic(req, res, path, 'text/javascript; charset=utf-8', await readResource(AUTH_CLIENT));
      }
      const file = resources.get(path);
      if (!file) return json(res,404,{code:'not_found'});
      if (req.method !== 'GET' && req.method !== 'HEAD') {res.setHeader('Allow','GET, HEAD');return json(res,405,{code:'method_not_allowed'});}
      let content: Uint8Array | string = await readResource(file[0]);
      if (provider && path === '/') {
        const config = '<meta name="core10-auth" content="' + encodeURIComponent(provider.url) +
          '" data-key="' + provider.key + '"><script src="/auth-client.js" defer></script>';
        content = (typeof content === 'string' ? content : new TextDecoder().decode(content)).replace('<script type="module"', config + '<script type="module"');
      }
      return sendStatic(req, res, path, file[1], content);
    } catch { if (!res.headersSent) json(res,500,{code:'unavailable'}); else res.end(); }
  };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  // R1: the real entry point composes the authorized runtime from operator configuration; with no complete configuration it stays default-deny.
  const {readRuntimeConfig,composeRuntime}=await import('./runtime.ts');
  const config=readRuntimeConfig(process.env);
  const server=config?composeRuntime(config,{createApp}).app:createApp();
  if(!config)console.warn('core10: runtime not configured; every protected route stays denied');
  server.listen(Number(process.env.PORT ?? 3000),'127.0.0.1',()=>{
    const address=server.address();
    if (address && typeof address === 'object') console.log('http://127.0.0.1:'+address.port);
  });
}
