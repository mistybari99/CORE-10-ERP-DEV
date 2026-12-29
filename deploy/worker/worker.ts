// CORE 10 B02 Cloudflare Worker adapter (Protected DEV). It hosts the SAME request handler as `node src/server.ts` (src/server.ts createHandler)
// composed by the SAME runtime (src/runtime.ts composeRuntime); it adds no route, no authority and no data path of its own.
// - Configuration comes only from Worker secrets/variables (C10_*), read per request through readRuntimeConfig. Incomplete -> default-deny.
// - Workers may not reuse a socket across requests, so each request composes the runtime with its own short-lived restricted connection,
//   closed after the response. The connection comes ONLY from the Hyperdrive binding C10_HYPERDRIVE (origin user = restricted LOGIN role
//   c10_runtime, member of c10_app_writer only; sslmode verify-full against the provider's root CA). Workers sockets trust public CAs only,
//   so a direct TLS connection to the provider's Postgres endpoints cannot be verified; a plain C10_DATABASE_URL value is ignored here.
// - Static shell files are the build-time copies in assets.generated.js (web/ and the lock-installed provider bundle).
import { Buffer } from 'node:buffer';
import postgres from 'postgres';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHandler, type AppExtras } from '../../src/server.ts';
import { readRuntimeConfig, composeRuntime } from '../../src/runtime.ts';
import { ASSETS, GZIP } from './assets.generated.js';

interface Hyperdrive { readonly connectionString: string }
type Env = Readonly<Record<string, unknown>> & { readonly C10_HYPERDRIVE?: Hyperdrive };
interface Ctx { waitUntil(p: Promise<unknown>): void }

const readResource: NonNullable<AppExtras['readResource']> = async name => {
  const value = (ASSETS as Record<string, string>)[name];
  if (typeof value !== 'string') throw new Error('missing asset');
  return value;
};

function toNodeRequest(request: Request): IncomingMessage {
  const url = new URL(request.url);
  const headers: Record<string, string> = {};
  request.headers.forEach((v, k) => { headers[k] = v; });
  const body = request.body;
  return {
    method: request.method, url: url.pathname + url.search, headers,
    async *[Symbol.asyncIterator]() {
      if (!body) return;
      const reader = body.getReader();
      try { for (;;) { const { done, value } = await reader.read(); if (done) return; yield Buffer.from(value); } }
      finally { reader.releaseLock(); }
    },
  } as unknown as IncomingMessage;
}

function responseSink(request: Request): { res: ServerResponse; done: Promise<Response> } {
  const headers = new Headers(); let status = 200; let sent = false; let resolve!: (r: Response) => void;
  const done = new Promise<Response>(r => { resolve = r; });
  // Workers may normalize Accept-Encoding. Use the original client offer only
  // for static representation selection, never an untrusted forwarding header.
  const cf = (request as Request & { cf?: { clientAcceptEncoding?: unknown } }).cf;
  const res = {
    clientEncoding: typeof cf?.clientAcceptEncoding === 'string' ? cf.clientAcceptEncoding : undefined,
    get headersSent() { return sent; },
    staticGzip(path: string) { return Buffer.from(GZIP[path], 'base64'); },
    getHeader(name: string) { return headers.get(name) ?? undefined; },
    setHeader(name: string, value: string | number) { headers.set(name, String(value)); return res; },
    writeHead(code: number, extra?: Record<string, string>) { status = code; for (const [k, v] of Object.entries(extra ?? {})) headers.set(k, v); sent = true; return res; },
    end(content?: Uint8Array | string) {
      sent = true;
      // workerd otherwise treats the already encoded bytes as a second gzip input.
      const init: ResponseInit & { encodeBody?: 'manual' } = { status, headers };
      if (headers.get('Content-Encoding') === 'gzip') init.encodeBody = 'manual';
      resolve(new Response(status === 204 || status === 304 ? null : (content ?? null) as BodyInit | null, init));
      return res;
    },
  };
  return { res: res as unknown as ServerResponse, done };
}

export default {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    // The Owner ceremony connection is never available on the Worker, whatever the environment holds.
    // Only string settings are configuration; the database URL is taken from the Hyperdrive binding alone.
    const settings: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(env)) if (typeof v === 'string') settings[k] = v;
    const binding = env.C10_HYPERDRIVE?.connectionString;
    const config = readRuntimeConfig({ ...settings, C10_DATABASE_URL: typeof binding === 'string' ? binding : undefined,
                                       C10_CEREMONY_DATABASE_URL: undefined });
    let handler = createHandler(undefined, { readResource });
    let close: (() => Promise<void>) | undefined;
    if (config) {
      try {
        const sql = postgres(config.databaseUrl, { max: 2, idle_timeout: 5, connect_timeout: 10, onnotice: () => {} });
        const runtime = composeRuntime(config, { sql, createApp: ((authority: never, extras: AppExtras) =>
          createHandler(authority, { ...extras, readResource })) as never });
        handler = runtime.app as unknown as typeof handler; close = runtime.close;
      } catch {
        return new Response(JSON.stringify({ code: 'unavailable' }), { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      }
    }
    const { res, done } = responseSink(request);
    try { await handler(toNodeRequest(request), res); }
    catch { if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"code":"unavailable"}'); }
    const response = await done;
    if (close) ctx.waitUntil(close().catch(() => {}));
    return response;
  },
};
