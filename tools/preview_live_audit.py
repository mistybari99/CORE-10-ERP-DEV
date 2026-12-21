#!/usr/bin/env python3
"""Center H-21.14 (Owner yes E-124, G-8.2 named yes): read-only audit of the live Protected DEV preview.

  live       Sign in on the preview as the synthetic audit Owner (PREVIEW_AUDIT_EMAIL / PREVIEW_AUDIT_PASSWORD from the environment
             only) and walk every S_Screen_map screen (MENU of the served web/app-main.js; 135 asserted) at 390 and 1280 px in the
             three language modes BN, ENG_BNG and EN. Exits 0 once a result is written, whatever the verdict (the workflow uploads
             and reports it, then runs `verdict`); 2 when the secrets are missing.
  self-test  The same walk, offline, against the local web/ files with routed fake responses (no network, no secret).
             Exits 0 only on PASS. --fault write|commit|access proves that a write attempt, a served file of another commit
             and the Cloudflare Access login each fail it.
  verdict    Exits 0 only when result.json says PASS.

Read-only by network interception (Guard): GET/HEAD only to the app's own origin (and /auth/v1/* of the provider it names);
POST only to the provider's password sign-in (/auth/v1/token?grant_type=password), to /api/v1/workspace/catalog and the
/api/v1/workspace/<op> ops that src/workspace-console-route.ts declares kind 'read' (read from that file at run time), and to
/api/v1/approval-settings/overview and support-lifecycle (reads in src/approval-settings-route.ts). Every other non-GET request is
aborted and recorded as a FAIL ("write attempted"). Navigation is by hash only; no form or command button is ever clicked; the one
submitted form is the sign-in form, through requestSubmit().
Secrets: the password and email are typed into the page and never printed, logged or written; every printed or written text is
redacted; no HAR, trace, video or browser state is recorded; screenshots are taken only after sign-in with the password field empty;
no token or header is kept. Standard library plus Playwright; `node` reads the two exported tables (MENU is read in the page).
"""
import argparse, base64, hashlib, json, os, re, secrets, subprocess, sys, time
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
TARGET = 'https://core10-erp-dev-owner-preview.mistybari99.workers.dev'
OUT_DIR = 'out/preview-audit'
ISSUE_TITLE = '[preview-live-audit] results'
LANGS = ('BN', 'ENG_BNG', 'EN')
WIDTHS = (390, 1280)
SCREEN_MAP_COUNT = 135   # Center S_Screen_map rows; MENU must have exactly this many
SETTINGS_READS = ('overview', 'support-lifecycle')
CHECKS = ('screen_opens', 'badge_matches_server', 'owner_has_permission', 'no_internal_text', 'no_data_not_zero',
          'no_sideways_scroll', 'tap_targets_44px')
MISSING = 'preview-audit environment secrets missing'
REFUSAL_CODES = ('not_authorized', 'unauthenticated', 'scope_denied')
SCREENSHOT_CAP = 600
SELF_ORIGIN = 'https://preview.invalid'


# ---------------------------------------------------------------- helpers
def redact(text, hidden):
    text = str(text)
    for value in hidden:
        if value:
            text = text.replace(value, '[redacted]')
    return text


def redact_tree(value, hidden):
    if isinstance(value, dict):
        return {redact_tree(k, hidden): redact_tree(v, hidden) for k, v in value.items()}
    if isinstance(value, list):
        return [redact_tree(v, hidden) for v in value]
    return redact(value, hidden) if isinstance(value, str) else value


def node_json(root, script):
    out = subprocess.run(['node', '--input-type=module', '-e', script], cwd=root, capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def console_ops(root):
    return node_json(root, "import('./src/workspace-console-route.ts').then(m=>console.log(JSON.stringify(Object.fromEntries("
                           "Object.entries(m.CONSOLE_OPS).map(([k,o])=>[k,{kind:o.kind,outcome:o.outcome,action:o.action??null,reason:o.reason??null}])))))")


def read_ops(root):
    """The ops that the server's workspace route answers through deps.read (kind 'read'), from the checked-out source."""
    return {op for op, spec in console_ops(root).items() if spec['kind'] == 'read'}


def static_paths(root):
    """Static files the server serves byte for byte (src/server.ts `resources`), except '/', which carries the injected provider tag."""
    source = (Path(root) / 'src/server.ts').read_text()
    table = source.split('const resources = new Map([', 1)[1].split(']);', 1)[0]
    found = dict(re.findall(r"\['(/[^']*)',\s*\['([^']+)'", table))
    found.pop('/', None)
    return found


def git_head(root):
    try:
        return subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=root, capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return None


def launch(pw):
    return pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'))


# ---------------------------------------------------------------- network guard
class Guard:
    def __init__(self, origin, reads, forward, auth_origins=()):
        self.origin = origin
        self.reads = set(reads) | {'catalog'}
        self.forward = forward
        self.auth_origins = set(auth_origins)
        self.writes, self.blocked = [], []
        self.access_login = False

    def kind(self, method, url):
        parts = urlsplit(url)
        origin, path = parts.scheme + '://' + parts.netloc, parts.path
        own = origin == self.origin
        auth = own or origin in self.auth_origins
        if method in ('GET', 'HEAD'):
            return 'read' if own or (auth and path.startswith('/auth/v1/')) else 'blocked'
        if method == 'POST':
            if auth and path.endswith('/auth/v1/token') and parts.query == 'grant_type=password':
                return 'signin'
            if own and re.fullmatch(r'/api/v1/workspace/[a-z][a-z0-9_]*', path) and path.rsplit('/', 1)[1] in self.reads:
                return 'read'
            if own and path in {'/api/v1/approval-settings/' + op for op in SETTINGS_READS}:
                return 'read'
        return 'write'

    def watch(self, page):
        """Also notice the Access login when the browser follows a redirect to it without a new routed request."""
        access = lambda url: (urlsplit(url).hostname or '').endswith('.cloudflareaccess.com')
        def response(r):
            if 300 <= r.status < 400 and access(r.headers.get('location') or ''):
                self.access_login = True
        page.on('response', response)
        page.on('request', lambda r: setattr(self, 'access_login', True) if access(r.url) else None)

    def handle(self, route):
        request = route.request
        parts = urlsplit(request.url)
        if (parts.hostname or '').endswith('.cloudflareaccess.com'):
            self.access_login = True
            return route.abort()
        kind = self.kind(request.method, request.url)
        shown = (parts.path if parts.scheme + '://' + parts.netloc == self.origin else parts.scheme + '://' + parts.netloc + parts.path)
        if kind == 'write':
            self.writes.append({'check': 'read_only', 'detail': request.method + ' ' + shown})
            return route.abort()
        if kind == 'blocked':
            self.blocked.append(request.method + ' ' + shown)
            return route.abort()
        return self.forward(route)


class Wire:
    """What the server answered to the app's own reads, kept for the expected states (bodies only; never a header or token)."""
    def __init__(self):
        self.workspaces, self.catalog, self.hierarchy, self.status = None, None, None, None
        self.overview, self.support = None, None
        self.refusals = []

    def record(self, path, status, body):
        try:
            data = json.loads(body) if isinstance(body, (bytes, str)) and body else None
        except ValueError:
            data = None
        if path == '/api/v1/session':
            if status == 200 and isinstance(data, dict) and isinstance(data.get('workspaces'), list):
                self.workspaces = [{k: w.get(k) for k in ('tenant_id', 'scope_id', 'scope_kind')} for w in data['workspaces'] if isinstance(w, dict)]
            return
        op = path.rsplit('/', 1)[1]
        if status in (401, 403) and isinstance(data, dict) and data.get('code') in REFUSAL_CODES:
            self.refusals.append(f'{op}: HTTP {status} {data.get("code")}')
        if status != 200 or not isinstance(data, dict):
            return
        if path.startswith('/api/v1/approval-settings/'):
            if op == 'overview' and isinstance(data.get('actions'), list):
                self.overview = data['actions']
            if op == 'support-lifecycle' and isinstance(data.get('versions'), list) and isinstance(data.get('requests'), list):
                self.support = {'current': data.get('current'), 'versions': data['versions'], 'requests': data['requests']}
            return
        if op == 'catalog':
            self.catalog = data
        elif op == 'hierarchy' and isinstance(data.get('rows'), list):
            self.hierarchy = data['rows']
        elif op == 'status' and isinstance(data.get('rows'), list):
            self.status = data['rows']

    def state_catalog(self):
        catalog = dict(self.catalog or {})
        if self.overview is not None:
            catalog['approvalOverview'] = self.overview
        if self.support is not None:
            catalog['support'] = self.support
        return catalog


def make_forward(wire, backend=None):
    watched = lambda path: path == '/api/v1/session' or path.startswith(('/api/v1/workspace/', '/api/v1/approval-settings/'))
    def forward(route):
        request = route.request
        path = urlsplit(request.url).path
        if backend is not None:
            status, ctype, body, *headers = backend(request)
            if watched(path):
                wire.record(path, status, body)
            return route.fulfill(status=status, content_type=ctype, body=body, headers=headers[0] if headers else None)
        if not watched(path):
            return route.continue_()
        response = route.fetch()
        wire.record(path, response.status, response.body())
        return route.fulfill(response=response)
    return forward


# ---------------------------------------------------------------- page checks
MEASURE_JS = r'''cfg => {
  const root = document.querySelector(cfg.root || '#app') || document.body, out = [];
  const visible = root.innerText;   // rendered text only: the closed info box (.ap-infotext, hidden) is not part of it
  const refused = (cfg.no_permission || []).find(t => t && visible.includes(t)) ||
    (visible.match(/no permission|অনুমতি নেই|অনুমতি এখনো আপনার নেই|permission এখনো আপনার নেই/i) || [])[0];
  if (refused) out.push(['owner_has_permission', refused]);
  const commands = (cfg.commands || []).filter(c => /^[A-Za-z][A-Za-z0-9]*$/.test(c));
  const internal = new RegExp((commands.length ? '\\b(?:' + commands.join('|') + ')\\b|' : '') +
    '[a-f0-9]{8}-[a-f0-9]{4}-|\\bUTC\\b|\\w+_\\w+|\\d{4}-\\d{2}-\\d{2}T');
  const leak = visible.match(internal);
  if (leak) out.push(['no_internal_text', leak[0]]);
  const zero = /^[৳$€£]?\s*[0০]+(?:[.,][0০]+)?$/;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || !el.getClientRects().length || !zero.test(n.data.trim())) continue;
    if (zero.test(el.innerText.trim())) { out.push(['no_data_not_zero', el.tagName.toLowerCase() + '.' + el.className + ' ' + el.innerText.trim()]); break; }
  }
  const sw = document.documentElement.scrollWidth;
  if (sw > innerWidth) out.push(['no_sideways_scroll', sw + 'px > ' + innerWidth + 'px']);
  for (const el of root.querySelectorAll('a,button,input,select,textarea,summary')) {
    const r = el.getBoundingClientRect();
    if ((r.width || r.height) && (r.width < 44 || r.height < 44)) {
      out.push(['tap_targets_44px', el.tagName.toLowerCase() + '.' + el.className + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)]);
      break;
    }
  }
  return out;
}'''


def measure(page, cfg):
    return [tuple(x) for x in page.evaluate(MEASURE_JS, cfg)]


HASH_JS = r'''async paths => {
  const out = {};
  for (const p of paths) {
    try {
      const r = await fetch(p, {cache: 'no-store'});
      const d = await crypto.subtle.digest('SHA-256', await r.arrayBuffer());
      out[p] = r.ok ? [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('') : 'HTTP ' + r.status;
    } catch { out[p] = 'unreadable'; }
  }
  return out;
}'''


def asset_mismatches(page, expected):
    served = page.evaluate(HASH_JS, sorted(expected))
    return [p for p in sorted(expected) if served.get(p) != expected[p]]


HELPERS_JS = r'''async () => {
  const m = await import('/app-main.js');
  window.__c10 = {
    menu: m.MENU.map(r => [r.id, String(r.group).toLowerCase()]),
    state: (catalog, id) => m.screenState(catalog, m.MENU.find(r => r.id === id)),
    readable: v => m.readableName(v),
    open: async hash => { history.replaceState(null, '', hash); dispatchEvent(new HashChangeEvent('hashchange'));
                          await new Promise(r => setTimeout(r, 0)); },
    links: () => Object.fromEntries([...document.querySelectorAll('#app .ap-directory a')].map(a => [a.hash, a.querySelector('.ap-chip')?.innerText ?? null])),
    page: () => ({ title: document.querySelector('#app h2')?.innerText ?? null, text: document.querySelector('#app').innerText,
      badges: [...document.querySelectorAll('#app .ap-company>.ap-chip:is(.ap-chip-live,.ap-chip-built,.ap-chip-design),#app .ap-plan>.ap-chip')].map(e => e.innerText),
      stock: document.querySelector('#app .ap-stock-balance')?.innerText ?? null }),
    passwordClear: () => [...document.querySelectorAll('input[type=password]')].every(i => i.value === ''),
  };
  return window.__c10.menu;
}'''


# ---------------------------------------------------------------- the walk
class Audit:
    def __init__(self, page, guard, wire, hidden, out, only=None, inject=None, calm=(4, 50)):
        self.page, self.guard, self.wire, self.hidden, self.out = page, guard, wire, hidden, Path(out)
        self.only, self.inject = only, inject
        self.calm = calm   # (checks, ms) with no request in flight before a screen counts as settled; shorter offline
        self.inflight = 0
        page.on('request', lambda r: self._count(1))
        page.on('requestfinished', lambda r: self._count(-1))
        page.on('requestfailed', lambda r: self._count(-1))
        self.results = {c: {} for c in CHECKS}
        self.states = None
        self.shots = 0
        self.globals = {}

    def _count(self, d):
        self.inflight = max(0, self.inflight + d)

    def quiet(self, limit=15.0):
        end, calm = time.time() + limit, 0
        while time.time() < end:
            self.page.wait_for_timeout(self.calm[1])
            calm = calm + 1 if self.inflight == 0 else 0
            if calm >= self.calm[0]:
                return True
        return False

    def note(self, check, code, combo, ok, detail=''):
        slot = self.results[check].setdefault(code, {})
        prior = slot.get(combo)
        if prior not in (None, 'ok'):
            return
        slot[combo] = 'ok' if ok else redact(str(detail)[:200], self.hidden) or 'failed'

    def screenshot(self, name):
        if self.shots >= SCREENSHOT_CAP:
            return
        if not self.page.evaluate('__c10.passwordClear()'):
            raise RuntimeError('a password field is not empty; no screenshot is taken')
        (self.out / 'screenshots').mkdir(parents=True, exist_ok=True)
        self.page.screenshot(path=str(self.out / 'screenshots' / (re.sub(r'[^A-Za-z0-9_-]', '-', name) + '.png')))
        self.shots += 1

    def sign_in(self, base, email, password):
        page = self.page
        try:
            page.goto(base + '/', wait_until='domcontentloaded')
        except Exception:
            if not self.guard.access_login:
                raise
        if self.guard.access_login:
            raise SystemExit('ACCESS')
        for _ in range(300):   # up to 30 s for the sign-in form, unless the Access login answers first
            if self.guard.access_login:
                raise SystemExit('ACCESS')
            if page.locator('#sign-in:not([hidden])').count():
                break
            page.wait_for_timeout(100)
        page.wait_for_selector('#sign-in:not([hidden])', timeout=1000)
        meta = page.evaluate("document.querySelector('meta[name=\"core10-auth\"]')?.content ?? null")
        if meta:
            provider = urlsplit(page.evaluate('u => new URL(decodeURIComponent(u), location.origin).href', meta))
            if provider.hostname and (provider.hostname.endswith('.supabase.co') or provider.scheme + '://' + provider.netloc == self.guard.origin):
                self.guard.auth_origins.add(provider.scheme + '://' + provider.netloc)
        page.fill('#sign-in input[name=email]', email)
        page.fill('#sign-in input[name=password]', password)
        page.evaluate("document.querySelector('#sign-in').requestSubmit()")   # the sign-in form only; never another form or command
        try:
            page.wait_for_selector('#app .ap-asof', timeout=60000)
        except Exception:
            raise SystemExit('SIGNIN')
        page.evaluate("document.querySelectorAll('input[type=password]').forEach(i => { i.value = ''; })")
        self.quiet()

    def run(self, root, cfg_base, expected_hashes):
        page, wire = self.page, self.wire
        menu = page.evaluate(HELPERS_JS)
        self.globals['screen_count'] = {'result': 'PASS' if len(menu) == SCREEN_MAP_COUNT and len({c for c, _ in menu}) == SCREEN_MAP_COUNT else 'FAIL',
                                        'detail': f'{len(menu)} screens in MENU, {SCREEN_MAP_COUNT} in S_Screen_map'}
        roots = [w for w in (wire.workspaces or []) if w.get('scope_kind') == 'TENANT']
        synthetic = None if wire.status is None else bool(wire.status) and all(r.get('synthetic') is True for r in wire.status if isinstance(r, dict))
        self.globals['one_synthetic_tenant'] = {'result': 'PASS' if len(roots) == 1 and synthetic else 'FAIL',
            'detail': f'{len(roots)} tenant workspace(s); synthetic marker ' + ('read' if synthetic else 'not shown' if synthetic is None else 'NOT synthetic')}
        if len(roots) != 1 or synthetic is False:
            raise SystemExit('TENANT')
        labels = page.evaluate("fetch('/app-locales.json',{cache:'no-store'}).then(r=>r.json()).then(j=>j.messages)")
        commands = page.evaluate("fetch('/preview-registry.json',{cache:'no-store'}).then(r=>r.ok?r.json():{commands:{}}).then(j=>Object.keys(j.commands||{}))")
        rows = [r for r in (wire.hierarchy or []) if isinstance(r, dict)]
        business = next((r for r in rows if r.get('kind') == 'BUSINESS'), None)
        site = business and next((r for r in rows if r.get('kind') == 'SITE' and r.get('parent_id') == business.get('id')), None)
        b = '#/b/' + business['id'] if business else None
        bases = {'O': '#/o', 'B': b, 'S': b + '/s/' + site['id'] if site else None, 'P': b}
        names = {'B01': business and business.get('label'), 'S01': site and site.get('label')}
        combos = [(l, w) for l in LANGS for w in WIDTHS if not self.only or f'{l}/{w}' == self.only]
        for lang, width in combos:
            combo = f'{lang}/{width}'
            page.evaluate("l => { const s = document.querySelector('#language'); s.value = l; s.dispatchEvent(new Event('change')); }", lang)
            page.set_viewport_size({'width': width, 'height': 844})
            page.evaluate('h => __c10.open(h)', '#/o')
            self.quiet()
            try:
                page.wait_for_function('t => document.querySelector("#app h2")?.innerText === t', arg=labels['ap.board.title'][lang], timeout=15000)
            except Exception:
                pass
            if self.inject:
                page.evaluate(self.inject)
                self.quiet()
            cfg = dict(cfg_base, commands=commands, no_permission=[labels[k][lang] for k in ('ap.err.noAccess', 'ap.why.403') if k in labels])
            states = {}
            for level in 'OBSP':
                base = bases[level]
                codes = [(c, g) for c, g in menu if c.startswith(level)]
                if base is None:
                    for code, _ in codes:
                        self.note('screen_opens', code, combo, False, 'the demo tenant has no ' + ('site' if level == 'S' else 'business') + ' to open')
                    continue
                page.evaluate('h => __c10.open(h)', base + ('/packs' if level == 'P' else '/more'))
                self.quiet()
                links = page.evaluate('__c10.links()')
                for code, group in codes:
                    path = base if code in ('O01', 'S01', 'B01') else base + '/s' if code == 'B03' else base + '/' + ('packs' if level == 'P' else group) + '/' + code
                    state = page.evaluate('([c, id]) => __c10.state(c, id)', [wire.state_catalog(), code])
                    want = labels['ap.mstate.' + state][lang]
                    badge_ok = links.get(path) == want
                    badge_detail = f'menu shows {links.get(path)!r}, server state {state}'
                    page.evaluate('h => __c10.open(h)', path)
                    loaded = self.quiet()
                    try:
                        page.wait_for_function('t => !document.querySelector("#app").innerText.includes(t)', arg=labels['ap.loading'][lang], timeout=10000)
                    except Exception:
                        loaded = False
                    view = page.evaluate('__c10.page()')
                    state = page.evaluate('([c, id]) => __c10.state(c, id)', [wire.state_catalog(), code])   # O14 answers on opening
                    states[code] = state
                    want = labels['ap.mstate.' + state][lang]
                    if any(x != want for x in view['badges']):
                        badge_ok, badge_detail = False, f'page shows {view["badges"]}, server state {state}'
                    if code in ('B22', 'S06') and state == 'DESIGN' and view['stock'] != labels['ap.empty'][lang]:
                        self.note('no_data_not_zero', code, combo, False, f'stock shows {view["stock"]!r}')
                    self.note('badge_matches_server', code, combo, badge_ok, badge_detail)
                    title = view['title']
                    if code in names:
                        label = names[code]
                        expected = label if label and page.evaluate('v => __c10.readable(v)', label) and not re.search(r'\d', label) else None
                        opened = bool(title) and (expected is None or title == expected)
                    else:
                        expected = {'O01': labels['ap.board.title'][lang], 'B03': labels['ap.sites'][lang]}.get(code) or labels['ap.screen.' + code][lang]
                        opened = title == expected
                    not_found = labels['ap.err.notFound'][lang] in view['text']
                    self.note('screen_opens', code, combo, opened and not not_found and loaded,
                              'not found' if not_found else 'still loading' if not loaded else f'heading {title!r}')
                    found = measure(page, cfg)
                    for check in ('owner_has_permission', 'no_internal_text', 'no_data_not_zero', 'no_sideways_scroll', 'tap_targets_44px'):
                        hits = [d for c, d in found if c == check]
                        self.note(check, code, combo, not hits, hits[0] if hits else '')
                    failing = any(self.results[c].get(code, {}).get(combo) not in (None, 'ok') for c in CHECKS)
                    if lang == 'BN' or failing:
                        self.screenshot(f'{lang}-{width}-{code}')
            if self.states is None:
                self.states = states
        self.globals['commit'] = None   # filled by the caller
        self.combos = [f'{l}/{w}' for l, w in combos]
        return asset_mismatches(page, expected_hashes)


# ---------------------------------------------------------------- result
def summarize(audit, fatal, commit, mode, target, hidden):
    checks = audit.results if audit else {c: {} for c in CHECKS}
    failed = {c: sorted(code for code, combos in checks[c].items() if any(v != 'ok' for v in combos.values())) for c in CHECKS}
    writes = audit.guard.writes if audit else []
    globals_ = dict(audit.globals if audit else {})
    globals_['read_only'] = {'result': 'PASS' if not writes else 'FAIL', 'detail': [w['detail'] for w in writes][:50]}
    refusals = audit.wire.refusals if audit else []
    globals_['owner_reads_not_refused'] = {'result': 'PASS' if not refusals else 'FAIL', 'detail': refusals[:50]}
    globals_['commit'] = commit
    states = {'LIVE': 0, 'BUILT': 0, 'DESIGN': 0}
    for s in (audit.states or {}).values() if audit else []:
        states[s] = states.get(s, 0) + 1
    ok = (not fatal and audit is not None and all(not v for v in failed.values()) and
          all(g and g.get('result') == 'PASS' for g in globals_.values()) and len(checks['screen_opens']) == SCREEN_MAP_COUNT)
    summary = {'verdict': 'PASS' if ok else 'ERROR' if fatal else 'FAIL', 'mode': mode, 'target': target,
               'screens': len(checks['screen_opens']), 'passes': len(audit.combos) if audit and hasattr(audit, 'combos') else 0,
               'combos': getattr(audit, 'combos', []), 'states': states, 'writes_attempted': len(writes), 'commit': commit,
               'failed_screens': {c: len(v) for c, v in failed.items()},
               'global': {k: v['result'] if v else 'FAIL' for k, v in globals_.items()}, 'fatal': fatal,
               'blocked_gets': (audit.guard.blocked[:20] if audit else []), 'screenshots': audit.shots if audit else 0}
    result = {'schema': 'core10.preview-live-audit/1', 'summary': summary, 'global': globals_, 'checks': checks}
    return redact_tree(result, hidden)


def summary_markdown(result):
    s = result['summary']
    run = ''
    if os.environ.get('GITHUB_RUN_ID') and os.environ.get('GITHUB_REPOSITORY'):
        run = f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
    lines = [f"**Preview live audit: {s['verdict']}** ({s['mode']}, {s['passes']} of 6 language/width passes, {s['screens']} screens)", '',
             '| Check | Result | Screens failing |', '|---|---|---|']
    for c in CHECKS:
        n = s['failed_screens'][c]
        lines.append(f"| {c} | {'PASS' if not n and s['screens'] else 'FAIL'} | {n} |")
    for k, v in s['global'].items():
        lines.append(f'| {k} | {v} | - |')
    c = s['commit'] or {}
    lines += ['', f"Commit: checked out `{c.get('expected')}`, deploy log `{c.get('deployed')}`, served files match: {c.get('served_files_match')}; "
                  f"the Worker reports no commit (no endpoint).",
              f"States: live {s['states']['LIVE']}, built-not-live {s['states']['BUILT']}, design-only {s['states']['DESIGN']}. "
              f"Write attempts aborted: {s['writes_attempted']}."]
    if s['fatal']:
        lines.append(f"Stopped: {s['fatal']}")
    lines.append('A failed audit does not roll anything back; it reports to Codex and the Owner.')
    if run:
        lines.append(f'Run: {run}')
    return '\n'.join(lines) + '\n'


FATAL = {'ACCESS': 'the preview answered with the Cloudflare Access login; the audit holds no Access credential',
         'SIGNIN': 'sign-in as the audit Owner did not reach the app',
         'TENANT': 'the audit Owner is not the root member of exactly one synthetic tenant; stopped before any screen'}


def write_outputs(out, result, hidden):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    texts = {'result.json': json.dumps(result, ensure_ascii=False, indent=1), 'summary.md': summary_markdown(result)}
    for name, text in texts.items():
        if any(v and (v in text or json.dumps(v, ensure_ascii=False)[1:-1] in text) for v in hidden) or re.search(r'eyJ[A-Za-z0-9_-]{8,}|access_token|refresh_token|Bearer ', text):
            raise SystemExit('a secret or token reached an output file; nothing written')
    for name, text in texts.items():
        (out / name).write_text(text)
    for p in out.rglob('*'):
        if p.is_file() and not (p.name in texts and p.parent == out) and not (p.parent == out / 'screenshots' and p.suffix == '.png'):
            p.unlink()


def audit_once(base, email, password, root, out, mode, backend=None, inject=None, only=None, expected=None, deployed=None, calm=(4, 50)):
    from playwright.sync_api import sync_playwright
    hidden = [password, email]
    wire = Wire()
    guard = Guard(base, read_ops(root), make_forward(wire, backend))
    expected_hashes = {p: hashlib.sha256((Path(root) / 'web' / f).read_bytes()).hexdigest() for p, f in static_paths(root).items()}
    audit, fatal, mismatches = None, None, None
    with sync_playwright() as pw:
        browser = launch(pw)
        try:
            context = browser.new_context(viewport={'width': 1280, 'height': 844}, service_workers='block', accept_downloads=False)
            page = context.new_page()
            page.set_default_timeout(20000)
            page.route('**/*', guard.handle)
            guard.watch(page)
            audit = Audit(page, guard, wire, hidden, out, only=only, inject=inject, calm=calm)
            try:
                audit.sign_in(base, email, password)
                mismatches = audit.run(root, {'root': '#app'}, expected_hashes)
            except SystemExit as stop:
                fatal = FATAL.get(str(stop), redact(stop, hidden))
            except Exception as error:   # never echo a call log: one redacted line
                fatal = redact(type(error).__name__ + ': ' + (str(error).splitlines() or [''])[0][:300], hidden)
            context.close()
        finally:
            browser.close()
    commit = {'expected': expected, 'deployed': deployed, 'worker_reported_commit': None,
              'served_files_match': mismatches == [] if mismatches is not None else None, 'mismatched_files': mismatches or [],
              'result': 'PASS' if expected and deployed == expected and mismatches == [] else 'FAIL'}
    return summarize(audit, fatal, commit, mode, base, hidden), hidden


# ---------------------------------------------------------------- self-test backend (synthetic only)
def self_test_backend(root, email, password, fault):
    web = Path(root) / 'web'
    tenant, site = '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'
    b64 = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip('=')
    token = '.'.join([b64({'alg': 'HS256', 'typ': 'JWT'}), b64({'sub': '33333333-3333-4333-8333-333333333333', 'exp': 4102444800,
                      'aud': 'authenticated', 'role': 'authenticated'}), 'c2VsZi10ZXN0'])
    ops = console_ops(root)
    catalog = {'visibility': 'BUILT', 'ops': {k: v for k, v in ops.items() if v['outcome'] == 'SUPPORTED'},
               'explore': {'ops': {k: v for k, v in ops.items() if v['outcome'] != 'SUPPORTED'}}}
    statics = static_paths(root)
    types = {'.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json'}
    J = lambda status, body: (status, 'application/json', json.dumps(body))
    def backend(request):
        parts = urlsplit(request.url)
        path, method = parts.path, request.method
        bearer = request.headers.get('authorization') == 'Bearer ' + token
        if method == 'GET' and path == '/' and fault == 'access':
            login = 'https://example.cloudflareaccess.com/cdn-cgi/access/login/preview.invalid'
            return 302, 'text/html', '', {'Location': login}
        if method == 'GET' and path == '/':
            html = (web / 'index.html').read_text()
            tag = '<meta name="core10-auth" content="%2Fauth%2Fv1" data-key="sb_publishable_selftest"><script src="/auth-client.js" defer></script>'
            return 200, 'text/html; charset=utf-8', html.replace('<script type="module"', tag + '<script type="module"')
        if method == 'GET' and path == '/auth-client.js':
            return 200, types['.js'], (Path(root) / 'node_modules/@supabase/supabase-js/dist/umd/supabase.js').read_text()
        if method == 'GET' and path in statics:
            body = (web / statics[path]).read_text()
            if fault == 'commit' and path == '/app.css':
                body += '\n/* another commit */\n'
            return 200, types[Path(statics[path]).suffix], body
        if method == 'GET' and path == '/api/v1/session':
            return J(200, {'authenticated': bearer, 'workspace': None, 'admitted_actions': [],
                           **({'workspaces': [{'tenant_id': tenant, 'scope_id': tenant, 'scope_kind': 'TENANT', 'name': 'Demo'}]} if bearer else {})})
        if method == 'POST' and path == '/auth/v1/token':
            sent = json.loads(request.post_data or '{}')
            if sent.get('email') != email or sent.get('password') != password:
                return J(400, {'error': 'invalid_grant'})
            return J(200, {'access_token': token, 'token_type': 'bearer', 'expires_in': 1800, 'expires_at': 4102444800,
                           'refresh_token': 'synthetic-not-used', 'user': {'id': '33333333-3333-4333-8333-333333333333', 'aud': 'authenticated',
                           'app_metadata': {}, 'user_metadata': {}, 'created_at': '2026-01-01T00:00:00Z', 'is_anonymous': False}})
        if method == 'POST' and path.startswith(('/api/v1/workspace/', '/api/v1/approval-settings/')):
            if not bearer:
                return J(401, {'code': 'unauthenticated'})
            op = path.rsplit('/', 1)[1]
            if op == 'catalog':
                return J(200, catalog)
            if op == 'hierarchy':
                return J(200, {'rows': [{'kind': 'BUSINESS', 'id': tenant, 'label': 'Bakery', 'state': 'ACTIVE', 'subkind': 'T01'},
                                        {'kind': 'SITE', 'id': site, 'parent_id': tenant, 'label': 'Shop', 'state': 'ACTIVE'}]})
            if op == 'status':
                return J(200, {'rows': [{'tenant_name': 'Demo', 'tenant_state': 'ACTIVE', 'synthetic': True}]})
            if op == 'overview':
                return J(200, {'actions': [], 'capabilities': [], 'effect_refs': []})
            if op == 'support-lifecycle':
                return J(200, {'current': None, 'versions': [], 'requests': [], 'effect_refs': []})
            return J(200, {'rows': []})
        return J(404, {'code': 'not_found'})
    return backend


# ---------------------------------------------------------------- commands
def say(text, hidden):
    print(redact(text, hidden), flush=True)


def print_summary(result, hidden):
    s = result['summary']
    say(f"Preview live audit: {s['verdict']} ({s['mode']}); screens {s['screens']}, passes {s['passes']}, states {s['states']}, "
        f"writes attempted {s['writes_attempted']}, commit {s['commit']['result']}", hidden)
    for c, n in s['failed_screens'].items():
        if n:
            say(f'  FAIL {c}: {n} screen(s)', hidden)
    for k, v in s['global'].items():
        if v != 'PASS':
            say(f'  FAIL {k}', hidden)
    if s['fatal']:
        say('  stopped: ' + s['fatal'], hidden)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    sub = parser.add_subparsers(dest='command', required=True)
    live = sub.add_parser('live')
    live.add_argument('--expected-commit', required=True)
    live.add_argument('--deployed-commit', required=True)
    live.add_argument('--out', default=OUT_DIR)
    selftest = sub.add_parser('self-test')
    selftest.add_argument('--out', default=OUT_DIR)
    selftest.add_argument('--fault', choices=('write', 'commit', 'access'))
    selftest.add_argument('--only', help='one LANG/WIDTH pass, e.g. EN/390')
    verdict = sub.add_parser('verdict')
    verdict.add_argument('result')
    args = parser.parse_args(argv)

    if args.command == 'verdict':
        s = json.loads(Path(args.result).read_text())['summary']
        print('Preview live audit verdict: ' + str(s.get('verdict')), flush=True)
        return 0 if s.get('verdict') == 'PASS' else 1

    os.environ.pop('DEBUG', None)   # no Playwright protocol log, which would carry typed values
    if args.command == 'live':
        email, password = os.environ.get('PREVIEW_AUDIT_EMAIL', ''), os.environ.get('PREVIEW_AUDIT_PASSWORD', '')
        if not email or not password:
            print(MISSING, flush=True)
            return 2
        head = git_head(ROOT)
        deployed = args.deployed_commit if re.fullmatch(r'[0-9a-f]{40}', args.deployed_commit) else 'unknown'
        if head != args.expected_commit:
            result, hidden = summarize(None, 'the checkout is not the expected commit', {'expected': args.expected_commit, 'deployed': deployed,
                                       'worker_reported_commit': None, 'served_files_match': None, 'mismatched_files': [], 'result': 'FAIL'},
                                       'live', TARGET, [password, email]), [password, email]
        else:
            result, hidden = audit_once(TARGET, email, password, ROOT, args.out, 'live', expected=args.expected_commit, deployed=deployed)
        write_outputs(args.out, result, hidden)
        print_summary(result, hidden)
        return 0

    email, password = 'audit-owner@example.invalid', 'synthetic-audit-password-' + secrets.token_hex(8)
    head = git_head(ROOT) or '0' * 40
    inject = ("fetch('/api/v1/workspace/create_site',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).catch(()=>null)"
              if args.fault == 'write' else None)
    result, hidden = audit_once(SELF_ORIGIN, email, password, ROOT, args.out, 'self-test', self_test_backend(ROOT, email, password, args.fault),
                                inject=inject, only=args.only, expected=head, deployed=head, calm=(2, 25))
    write_outputs(args.out, result, hidden)
    print_summary(result, hidden)
    return 0 if result['summary']['verdict'] == 'PASS' else 1


if __name__ == '__main__':
    sys.exit(main())
