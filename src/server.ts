import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { decideAdmission, validateEnvelope, type VerifiedSession } from './contract.ts';

const resources = new Map([
  ['/', ['index.html','text/html; charset=utf-8']], ['/styles.css',['styles.css','text/css']],
  ['/shell.js',['shell.js','text/javascript']], ['/locales.json',['locales.json','application/json']]
]);
const denied = {code:'scope_denied', effect_refs:[]};
function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify(value));
}
async function command(req: IncomingMessage, res: ServerResponse, session: VerifiedSession | null) {
  if (!session) return json(res,403,denied);
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return json(res,415,{code:'invalid_format'});
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 65536) return json(res,413,{code:'request_too_large'});
    parts.push(chunk);
  }
  try {
    const result = decideAdmission(validateEnvelope(JSON.parse(Buffer.concat(parts).toString('utf8'))),session);
    json(res,403,result);
  } catch { json(res,400,{code:'invalid_envelope',effect_refs:[]}); }
}
export function createApp() {
  return createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const path = req.url?.split('?')[0] ?? '';
    try {
      if (path === '/api/v1/session' && req.method === 'GET') return json(res,200,{authenticated:false,workspace:null,admitted_actions:[]});
      if (path === '/api/v1/commands' && req.method === 'POST') return await command(req,res,null);
      if (/^\/(api\/v1\/|central(?:\/|$)|business(?:\/|$)|staff(?:\/|$))/.test(path)) return json(res,403,denied);
      const file = resources.get(path);
      if (!file) return json(res,404,{code:'not_found'});
      if (req.method !== 'GET' && req.method !== 'HEAD') {res.setHeader('Allow','GET, HEAD');return json(res,405,{code:'method_not_allowed'});}
      const content=await readFile(new URL('../web/'+file[0],import.meta.url));
      res.writeHead(200,{'Content-Type':file[1]}).end(req.method === 'HEAD' ? undefined : content);
    } catch { if (!res.headersSent) json(res,500,{code:'unavailable'}); else res.end(); }
  });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const server=createApp();
  server.listen(Number(process.env.PORT ?? 3000),'127.0.0.1',()=>{
    const address=server.address();
    if (address && typeof address === 'object') console.log('http://127.0.0.1:'+address.port);
  });
}
