"""Local acceptance for the Worker adapter: the same request matrix against `node src/server.ts` and the Worker under workerd (wrangler dev),
both composed from the same C10_* configuration (restricted LOGIN role, real GoTrue). Every response must be identical (status + JSON body /
static bytes). Usage: python3 deploy/worker/local-acceptance.py <config.json>   (config: the C10_* values; local test values only)."""
import json, os, signal, subprocess, sys, time, urllib.request, urllib.error, concurrent.futures as cf
from pathlib import Path
root = Path(__file__).resolve().parents[2]; wdir = root/'deploy/worker'
cfg = json.loads(Path(sys.argv[1]).read_text())
noproxy = urllib.request.build_opener(urllib.request.ProxyHandler({}))
def call(base, method, path, token=None, body=None, raw=False):
    h = {'Authorization': 'Bearer '+token} if token else {}
    data = None
    if body is not None: data = json.dumps(body).encode(); h['Content-Type'] = 'application/json'
    req = urllib.request.Request(base+path, data=data, method=method, headers=h)
    try: r = noproxy.open(req, timeout=60); code, b, hd = r.status, r.read(), r.headers
    except urllib.error.HTTPError as e: code, b, hd = e.code, e.read(), e.headers
    sec = {k: hd.get(k) for k in ('Cache-Control','X-Content-Type-Options','Content-Security-Policy','Content-Type')}
    return code, (b if raw else (json.loads(b) if b and b[:1] in b'{[' else b.decode('utf-8','replace'))), sec
def wait(base):
    for _ in range(120):
        try: noproxy.open(base+'/locales.json', timeout=2); return
        except Exception: time.sleep(1)
    raise SystemExit('host did not start: '+base)
def start(configured):
    env = {k: v for k, v in os.environ.items() if not k.startswith('C10_')}
    procs = []
    vars_file = wdir/'.dev.vars'
    if configured:
        env.update(cfg); assert all("'" not in v and '\n' not in v for v in cfg.values())  # dotenv single quotes are literal
        vars_file.write_text(''.join(f"{k}='{v}'\n" for k, v in cfg.items()))
    elif vars_file.exists(): vars_file.unlink()
    procs.append(subprocess.Popen(['node', 'src/server.ts'], cwd=root, env={**env, 'PORT': '3100'}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True))
    procs.append(subprocess.Popen(['npx', 'wrangler', 'dev', '--local', '--ip', '127.0.0.1', '--port', '8787', '--show-interactive-dev-session=false'],
                                  cwd=wdir, env={**{k: v for k, v in env.items() if not k.startswith('C10_')},
                                  # the Worker's database comes only from its Hyperdrive binding; locally wrangler points it at the same restricted role
                                  'CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_C10_HYPERDRIVE': cfg['C10_DATABASE_URL']}, stdout=open(wdir/'.wrangler-dev.log','w'), stderr=subprocess.STDOUT, start_new_session=True))
    wait('http://127.0.0.1:3100'); wait('http://127.0.0.1:8787')
    return procs
def stop(procs):
    for p in procs:  # stop each host's whole process group (npx -> wrangler -> workerd), so the next run never reaches a stale host
        try: os.killpg(p.pid, signal.SIGTERM)
        except ProcessLookupError: pass
    for p in procs:
        try: p.wait(10)
        except Exception: os.killpg(p.pid, signal.SIGKILL)
    for port in (3100, 8787):
        for _ in range(30):
            try: noproxy.open(f'http://127.0.0.1:{port}/', timeout=1); time.sleep(1)
            except Exception: break
        else: raise SystemExit(f'port {port} still served after stop')
    (wdir/'.dev.vars').unlink(missing_ok=True)
def signup(email):
    req = urllib.request.Request(cfg['C10_AUTH_API_URL']+'/signup', data=json.dumps({'email': email, 'password': 'Local-Rehearsal-'+email[:6]+'!9'}).encode(),
                                 headers={'Content-Type': 'application/json'}, method='POST')
    return json.loads(noproxy.open(req, timeout=30).read())['access_token']
def matrix(token):
    T, R = '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'
    TS = {'tenant_id':T,'scope_id':R}
    # PDP-2 (Q03): the workspace screens' static files and their console route (/api/v1/workspace/<op>): unauthenticated, the catalog,
    # a database read as a caller with no workspace, a command refused by the DEMO environment gate (migration 072: this database carries no
    # synthetic marker, so the writer is not reached; review F5), a wrong method, a held op and an unknown op.
    workspace = [('GET','/workspace.js',None,None,True),('GET','/workspace-locales.json',None,None,True),
                 ('POST','/api/v1/workspace/catalog',None,TS,False),('POST','/api/v1/workspace/catalog',token,TS,False),
                 ('POST','/api/v1/workspace/status',token,TS,False),('GET','/api/v1/workspace/status',token,None,False),
                 ('POST','/api/v1/workspace/revoke_authority',token,{**TS,'input':{'grant_id':T,'reason':'local acceptance'},'idempotency_key':'local-acceptance-1'},False),
                 ('POST','/api/v1/workspace/grant_authority_below_root',token,TS,False),('POST','/api/v1/workspace/no_such_op',token,TS,False)]
    return workspace + [('GET','/',None,None,True),('HEAD','/',None,None,True),('GET','/auth-client.js',None,None,True),('GET','/locales.json',None,None,True),('GET','/language.js',None,None,True),
            ('GET','/styles.css',None,None,True),('POST','/',None,None,False),('GET','/missing',None,None,False),
            ('GET','/api/v1/session',None,None,False),('GET','/api/v1/session','forged.bearer.value',None,False),('GET','/api/v1/session',token,None,False),
            ('POST','/api/v1/commands',token,{},False),('GET','/central/x',token,None,False),
            ('POST','/api/v1/commands/ResolveScope',token,{'tenant_id':T,'scope_id':R},False),
            ('GET',f'/api/v1/approval-settings/effective?tenant_id={T}&scope_id={R}&action_key=purchase.order.approve',token,None,False),
            ('POST','/api/v1/approval-settings/propose',token,{'tenant_id':T},False),
            ('POST','/api/v1/approval-settings/propose',token,None,False),
            ('GET','/api/v1/trust-setup/status',token,None,False)]
out = {}
for configured in (False, True):
    procs = start(configured)
    try:
        token = signup(f'adapter{int(time.time()*1000)}@local.invalid') if configured else None
        rows = []
        for m, p, tok, body, raw in matrix(token):
            a = call('http://127.0.0.1:3100', m, p, tok, body, raw); b = call('http://127.0.0.1:8787', m, p, tok, body, raw)
            rows.append({'request': f'{m} {p.split("?")[0]}' + (' (bearer)' if tok else ''), 'status': a[0], 'equal': a == b})
            if a != b: rows[-1]['node'] = repr(a)[:300]; rows[-1]['worker'] = repr(b)[:300]
        if configured:
            with cf.ThreadPoolExecutor(20) as ex:
                res = list(ex.map(lambda i: call('http://127.0.0.1:8787','GET','/api/v1/session', token if i % 2 else 'forged.bearer.value'), range(40)))
            out['worker_concurrent_sessions'] = {'requests': 40, 'statuses': sorted({r[0] for r in res}),
                                                 'consistent': all(r[1] == res[i % 2][1] for i, r in enumerate(res))}
        out['configured' if configured else 'unconfigured'] = rows
    finally: stop(procs)
out['all_equal'] = all(r['equal'] for k in ('configured','unconfigured') for r in out[k])
print(json.dumps(out, indent=1)); sys.exit(0 if out['all_equal'] and out['worker_concurrent_sessions']['consistent'] else 1)
