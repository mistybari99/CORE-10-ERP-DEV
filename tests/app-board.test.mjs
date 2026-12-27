// Card S2 (#153): Owner Board -> Businesses -> Sites (S_Screen_map O01, O02, B01, B03, S01) inside the S1 app (web/app-main.js).
// Board cards come only from real reads the server already serves (catalog, status, hierarchy, reviews, my_requests); a card with no
// read says 'shown once live'; a refused or failed read says 'could not read' with the reason, never a zero (#150, U7); the as-of time
// is human (never UTC/ISO); no internal code, command name or UUID is on screen. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as app from '../web/app-main.js';

const WEB = name => readFileSync(new URL('../web/' + name, import.meta.url), 'utf8');
const T = 'aaaaaaaa-0000-4000-8000-000000000001', R = 'aaaaaaaa-0000-4000-8000-000000000002';
const E = 'bbbbbbbb-0000-4000-8000-000000000001';
const B1 = 'cccccccc-0000-4000-8000-000000000001', B2 = 'cccccccc-0000-4000-8000-000000000002';
const S1 = 'dddddddd-0000-4000-8000-000000000001', S2 = 'dddddddd-0000-4000-8000-000000000002', S3 = 'dddddddd-0000-4000-8000-000000000003';
const L1 = 'eeeeeeee-0000-4000-8000-000000000001', L2 = 'eeeeeeee-0000-4000-8000-000000000002';
const WS = { tenant_id: T, scope_id: R, scope_kind: 'TENANT', name: 'Synthetic Co' };
const ROWS = [
  { kind: 'ENTITY', id: E, label: 'Synthetic Holdings Ltd', state: 'ACTIVE', code: 'BD' },
  { kind: 'BUSINESS', id: B1, parent_id: E, label: 'Test Bakery A', subkind: 'T01', state: 'ACTIVE', effective_from: '2026-12-01T04:00:00Z' },
  { kind: 'BUSINESS', id: B2, parent_id: E, label: 'Test Paint B', subkind: null, state: 'PAUSED', effective_from: null },
  { kind: 'SITE', id: S1, parent_id: B1, label: 'Factory One', code: 'FAC-01', subkind: 'FACTORY', state: 'ACTIVE', effective_from: '2026-12-02T04:00:00Z' },
  { kind: 'SITE', id: S2, parent_id: B1, label: 'Showroom Two', code: 'SHW-02', subkind: 'SHOP', state: 'PAUSED', effective_from: '2026-12-03T04:00:00Z' },
  { kind: 'SITE', id: S3, parent_id: B2, label: 'Depot Three', code: 'DEP-03', subkind: 'STORE', state: 'CLOSED', effective_from: null },
  { kind: 'LOCATION', id: L1, parent_id: S1, label: 'RACK-A', subkind: 'SHELF', state: 'ACTIVE' },
  { kind: 'LOCATION', id: L2, parent_id: S1, label: 'RACK-B', subkind: 'SHELF', state: 'ACTIVE' },
];
const LIVE = { outcome: 'SUPPORTED', kind: 'read', reason: null };
const CATALOG = {
  visibility: 'BUILT',
  ops: { hierarchy: LIVE, status: LIVE, reviews: LIVE, my_requests: LIVE },
  screens: { business: { ops: [] } },
  explore: { ops: { create_site: { kind: 'command', outcome: 'HELD', reason: 'SITE_KIND_HELD' }, pause_site: { kind: 'command', outcome: 'SUPPORTED', reason: null } },
    screens: { business: { ops: ['create_site', 'pause_site'] } } },
};

test('S2-01 routes: the Sites tab has its own address #/b/{id}/s (B03), separate from the business board', () => {
  assert.deepEqual(app.parseRoute('#/b/' + B1 + '/s'), { level: 'b', business: B1, view: 'sites' });
  assert.equal(app.routeHash(app.parseRoute('#/b/' + B1 + '/s')), '#/b/' + B1 + '/s');
  assert.deepEqual(app.parseRoute('#/b/' + B1 + '/s/' + S1), { level: 's', business: B1, site: S1 });
  assert.deepEqual(app.parseRoute('#/b/' + B1), { level: 'b', business: B1 });
});

test('S2-02 businesses carry type, legal entity, sites with locations and dates only from the hierarchy rows (O02, B03)', () => {
  const [a, b] = app.businessesOf([{ workspace: WS, rows: ROWS }]);
  assert.equal(a.type, 'T01');
  assert.equal(a.entity, 'Synthetic Holdings Ltd');
  assert.equal(a.since, '2026-12-01T04:00:00Z');
  assert.deepEqual(a.sites.map(s => [s.name, s.state, s.locations, s.kind, s.code]), [['Factory One', 'ACTIVE', 2, 'FACTORY', 'FAC-01'], ['Showroom Two', 'PAUSED', 0, 'SHOP', 'SHW-02']]);
  assert.equal(b.type, null);
  assert.deepEqual(app.siteCounts(a), { total: 2, ACTIVE: 1, PAUSED: 1, CLOSED: 0, other: 0 });
});

test('S2-03 a board figure is a count only when its read is live and answered; otherwise it says why, never a made-up zero (O01, H-21.6b)', () => {
  assert.deepEqual(app.countFigure([{ rows: [{}, {}] }, { rows: [{}] }]), { kind: 'count', n: 3, partial: false });
  assert.deepEqual(app.countFigure([{ rows: [] }]), { kind: 'none', n: 0, partial: false });
  assert.deepEqual(app.countFigure(['off', 'off']), { kind: 'off' });
  assert.deepEqual(app.countFigure([{ failed: 403, code: 'held' }]), { kind: 'error', status: 403, code: 'held' });
  assert.deepEqual(app.countFigure([{ failed: 409, code: 'held' }]), { kind: 'error', status: 409, code: 'held' });
  assert.deepEqual(app.countFigure([{ rows: [{}] }, { failed: 409, code: 'held' }]), { kind: 'error', status: 409, code: 'held' }); // a part unread is never a total
  assert.deepEqual(app.countFigure([]), { kind: 'off' });
  const waiting = app.countFigure([{ rows: [{ state: 'PENDING' }, { state: 'SUBMITTED' }, { state: 'APPROVED' }, { state: 'ADOPTED' }] }], r => ['SUBMITTED', 'PENDING'].includes(r.state));
  assert.deepEqual(waiting, { kind: 'count', n: 2, partial: false });
});

test('S2-04 the as-of time is human, in Dhaka time and the profile digits; never UTC or ISO', () => {
  const at = new Date('2026-12-20T09:05:00Z'); // 15:05 in Dhaka
  const bn = app.formatAsOf(at, { formatter: 'bn-BD', numbering: 'beng' });
  const en = app.formatAsOf(at, { formatter: 'en', numbering: 'latn' });
  for (const s of [bn, en]) { assert.doesNotMatch(s, /UTC|GMT|Z\b|\d{4}-\d{2}-\d{2}|T\d{2}:/); assert.ok(s.length > 4); }
  assert.match(bn, /[০-৯]/);
  assert.doesNotMatch(bn, /AM|PM|[A-Za-z]/); // no Latin day-period in Bangla (review of #202, NIT 5): 24-hour clock
  assert.match(bn, /১৫:০৫/);
  assert.doesNotMatch(app.formatAsOf(at, { formatter: 'bn-BD', numbering: 'latn' }), /AM|PM/); // Eng-Bng uses the bn-BD formatter too
  assert.match(en, /3:05/);
  assert.match(en, /Dec/);
  assert.equal(app.formatAsOf(null, { formatter: 'en', numbering: 'latn' }), '');
  assert.match(app.formatDay('2026-12-01T04:00:00Z', { formatter: 'en', numbering: 'latn' }), /1 Dec(ember)? 2026|Dec(ember)? 1, 2026/);
});

// ---- a tiny DOM, enough for mountApp, so the real screens can be read back as text ----
class Node {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.kids = []; this.attrs = new Map(); this.on = new Map(); this.className = ''; }
  append(...k) { for (const x of k) this.kids.push(x); }
  replaceChildren(...k) { this.kids = []; this.append(...k); }
  set textContent(v) { this.kids = [String(v)]; }
  get textContent() { return this.kids.map(k => typeof k === 'string' ? k : k.textContent).join(''); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  get hidden() { return this.attrs.has('hidden'); }
  set hidden(v) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); }
  addEventListener(t, f) { this.on.set(t, f); }
  all() { return this.kids.flatMap(k => typeof k === 'string' ? [] : [k, ...k.all()]); }
}
const visible = n => n.hidden ? '' : n.kids.map(k => typeof k === 'string' ? k : visible(k)).join(' ');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };

function harness(answer) {
  const calls = [], fetches = [];
  const hashListeners = [];
  let hash = '';
  const prior = { document: globalThis.document, location: globalThis.location, fetch: globalThis.fetch, add: globalThis.addEventListener };
  globalThis.document = { createElement: tag => new Node(tag) };
  globalThis.location = { get hash() { return hash; }, set hash(v) { hash = v; for (const f of hashListeners) f(); } };
  globalThis.addEventListener = (t, f) => { if (t === 'hashchange') hashListeners.push(f); };
  globalThis.fetch = async (path, init = {}) => {
    fetches.push({ path, method: init.method ?? 'GET' });
    return { ok: true, json: async () => JSON.parse(WEB(String(path).replace(/^\//, ''))) };
  };
  const root = new Node('section');
  const session = { workspaces: [WS], post: async (op, body) => { calls.push({ op, body }); return answer(op, body); } };
  const restore = () => { Object.assign(globalThis, { document: prior.document, location: prior.location, fetch: prior.fetch }); globalThis.addEventListener = prior.add; };
  return { root, session, calls, fetches, restore, nav: h => { globalThis.location.hash = h; } };
}
const ok = body => ({ status: 200, body });
const held409 = { status: 409, body: { code: 'held', reason: 'AUTHORITY_HELD' } };
const standard = (over = {}) => (op) => {
  if (Object.hasOwn(over, op)) return over[op];
  if (op === 'catalog') return ok(CATALOG);
  if (op === 'hierarchy') return ok({ rows: ROWS });
  if (op === 'status') return ok({ rows: [{ tenant_id: T, scope_id: R, tenant_name: 'Synthetic Co', tenant_state: 'ACTIVE', synthetic: true }] });
  if (op === 'reviews') return ok({ rows: [{ kind: 'REQUEST', id: T, state: 'PENDING' }, { kind: 'REQUEST', id: R, state: 'PENDING' }] });
  // ui_my_requests also returns other people's lapsed requests (kind LAPSED) for expiry; only MINE count as 'my requests' (review of #202, MUST 1).
  if (op === 'my_requests') return ok({ rows: [{ kind: 'MINE', id: T, state: 'SUBMITTED' }, { kind: 'MINE', id: R, state: 'REJECTED' },
    { kind: 'LAPSED', id: E, state: 'PENDING' }, { kind: 'LAPSED', id: B1, state: 'SUBMITTED' }] });
  return { status: 403, body: { code: 'held' } };
};
const FORBIDDEN_ON_SCREEN = [/[0-9a-f]{8}-[0-9a-f]{4}-/i, /\bUTC\b|GMT|\d{4}-\d{2}-\d{2}/, /\b(hierarchy|my_requests|ui_[a-z_]+|api\.[a-z_]+|create_site|pause_site|SITE_KIND_HELD|AUTHORITY_HELD|FACTORY|FAC-01|T01|SUPPORTED|HELD)\b/,
  /\bap\.[a-z]/, /\bws\.[a-z]/];
const clean = (text, where) => { for (const re of FORBIDDEN_ON_SCREEN) assert.doesNotMatch(text, re, where); };

test('S2-05 the real screens: owner board (O01, O02), business board (B01), sites tab (B03), site board (S01) in three languages', async () => {
  const h = harness(standard());
  try {
    const a = app.mountApp(h.root, {});
    a.connect(h.session); await a.setProfile('EN'); await settle();
    let text = visible(h.root);
    clean(text, 'owner EN');
    assert.match(text, /Synthetic Co/); assert.match(text, /Test data/);
    assert.match(text, /Businesses\s+2\b/); assert.match(text, /Sites\s+3\b/);
    assert.match(text, /Waiting for your approval\s+2\b/); assert.match(text, /My requests in review\s+1\b/);
    assert.match(text, /Sales, money and stock/); assert.match(text, /will show here once (it is|they are) live/);
    assert.match(text, /As of \S/); assert.match(text, /Check again/);
    assert.match(text, /Test Bakery A/); assert.match(text, /Bakery/); assert.match(text, /Synthetic Holdings Ltd/);
    assert.match(text, /Type not chosen yet/);
    assert.match(text, /Factory One/); assert.match(text, /Showroom Two/);
    h.nav('#/o/business/O02');
    assert.match(visible(h.root), /Factory One/); assert.match(visible(h.root), /Showroom Two/);
    // B01: the business board.
    h.nav('#/b/' + B1); text = visible(h.root); clean(text, 'business EN');
    assert.match(text, /Test Bakery A/); assert.match(text, /Since 1 Dec(ember)? 2026|Since Dec(ember)? 1, 2026/);
    assert.match(text, /Sites\s+2\b/); assert.match(text, /1 active/); assert.match(text, /1 paused/);
    assert.match(text, /Places in sites\s+2\b/);
    assert.match(text, /Business & Setup/); // the hub menu
    assert.doesNotMatch(text, /Factory One|Showroom Two/); // the site list lives on the Sites tab, not here
    // B03: the Sites tab is its own page with every site, grouped by state, plus the site actions.
    h.nav('#/b/' + B1 + '/s'); const sitesText = visible(h.root); clean(sitesText, 'sites EN');
    assert.match(sitesText, /Factory One/); assert.match(sitesText, /Showroom Two/); assert.match(sitesText, /2 places/);
    assert.match(sitesText, /Open a site/);
    assert.doesNotMatch(sitesText, /Business & Setup/);
    assert.notEqual(sitesText, text);
    const tabs = h.root.all().filter(n => n.className === 'ap-tab');
    assert.equal(tabs.find(n => n.getAttribute('data-tab') === 'sites').getAttribute('href'), '#/b/' + B1 + '/s');
    assert.equal(tabs.find(n => n.getAttribute('data-tab') === 'sites').getAttribute('aria-current'), 'page');
    assert.equal(tabs.find(n => n.getAttribute('data-tab') === 'business').getAttribute('href'), '#/b/' + B1);
    // S01: the site board.
    h.nav('#/b/' + B1 + '/s/' + S1); text = visible(h.root); clean(text, 'site EN');
    assert.match(text, /Factory One/); assert.match(text, /Test Bakery A/); assert.match(text, /Today at this site/);
    assert.match(text, /will show here once (it is|they are) live/); assert.match(text, /Places\s+2\b/);
    assert.match(text, /Pause this site/);
    // Codes stay behind the info button (hidden until tapped).
    const infos = h.root.all().filter(n => n.className === 'ap-infotext');
    assert.ok(infos.some(n => /FACTORY/.test(n.textContent) && /FAC-01/.test(n.textContent)));
    assert.ok(infos.every(n => n.hidden));
    for (const id of ['BN', 'ENG_BNG']) {
      await a.setProfile(id); await settle();
      for (const route of ['#/o', '#/b/' + B1, '#/b/' + B1 + '/s', '#/b/' + B1 + '/s/' + S1]) {
        h.nav(route); const t = visible(h.root); clean(t, id + route);
        assert.match(t, /[ঀ-৿]/, id + route);
        assert.doesNotMatch(t, /এই লেখাটি এখন দেখানো যাচ্ছে না|\[English\]|\[বাংলা\]/, id + route); // no missing key, no fallback marker
      }
    }
  } finally { h.restore(); }
});

test('S2-06 a read that is not live is never called and says it will show once live', async () => {
  const cat = { ...CATALOG, ops: { hierarchy: LIVE, status: LIVE, my_requests: LIVE }, explore: { ...CATALOG.explore, ops: { ...CATALOG.explore.ops, reviews: { kind: 'read', outcome: 'HELD', reason: 'X' } } } };
  const h = harness(standard({ catalog: ok(cat) }));
  try {
    const a = app.mountApp(h.root, {});
    a.connect(h.session); await a.setProfile('EN'); await settle();
    const text = visible(h.root);
    assert.ok(!h.calls.some(c => c.op === 'reviews'), 'a read that is not live is not called');
    assert.match(text, /Waiting for your approval\s+Will show here once it is live/);
  } finally { h.restore(); }
});

test('S2-07 (#150 U7) a refused read (409 held, 403) shows "could not read" with the reason, never a zero count; the code stays behind ⓘ', async () => {
  const h = harness(standard({ reviews: held409, my_requests: { status: 403, body: { code: 'held' } }, hierarchy: held409 }));
  try {
    const a = app.mountApp(h.root, {});
    for (const id of ['EN', 'BN', 'ENG_BNG']) {
      if (id === 'EN') { a.connect(h.session); await a.setProfile('EN'); } else await a.setProfile(id);
      await settle();
      const text = visible(h.root);
      clean(text, id);
      assert.doesNotMatch(text, /(^|\s)[0০](\s|টি|টা|$)/, id + ': no zero count after a refused read');
      assert.doesNotMatch(text, /No business has been added yet|এখনো কোনো ব্যবসা যোগ হয়নি|Nothing is waiting|কিছু অপেক্ষায় নেই/, id);
      if (id === 'EN') {
        assert.match(text, /Businesses\s+Could not read/);
        assert.match(text, /Waiting for your approval\s+Could not read/);
        assert.match(text, /My requests in review\s+Could not read/);
        assert.match(text, /not open for you yet/); // the plain reason for 409 held
        assert.match(text, /Waiting for the latest records/);
        assert.doesNotMatch(text, /no permission/i);
      }
      if (id === 'BN') assert.match(text, /পড়া যায়নি/);
      const infos = h.root.all().filter(n => n.className === 'ap-infotext').map(n => n.textContent).join(' ');
      assert.match(infos, /409/); assert.match(infos, /AUTHORITY_HELD/);
    }
  } finally { h.restore(); }
});

test('S2-08 a refused catalog read is "could not read" with its reason and Try again, never an empty menu', async () => {
  const h = harness(standard({ catalog: held409 }));
  try {
    const a = app.mountApp(h.root, {});
    a.connect(h.session); await a.setProfile('EN'); await settle();
    const text = visible(h.root);
    assert.match(text, /Could not read/); assert.match(text, /not open for you yet/); assert.match(text, /Try again/);
    assert.doesNotMatch(text, /(^|\s)0(\s|$)|No business has been added yet/);
  } finally { h.restore(); }
});

test('S2-09 "Check again" drops what was read before: a failed re-read shows the error, never the old figures', async () => {
  let fail = false;
  const h = harness(op => fail && op !== 'catalog' ? { status: 500, body: {} } : standard()(op));
  try {
    const a = app.mountApp(h.root, {});
    a.connect(h.session); await a.setProfile('EN'); await settle();
    h.nav('#/b/' + B1);
    assert.match(visible(h.root), /Test Bakery A/);
    fail = true;
    const again = h.root.all().find(n => n.tagName === 'BUTTON' && n.className.includes('ap-again'));
    assert.ok(again, 'the business board has a Check again button');
    again.on.get('click')(); await settle();
    const text = visible(h.root);
    assert.doesNotMatch(text, /Test Bakery A|Sites\s+2/);
    assert.match(text, /Could not read/);
  } finally { h.restore(); }
});

test('S2-10 the app never writes: every request is a GET for its own texts or a read the server marks as a read', async () => {
  const h = harness(standard());
  try {
    const a = app.mountApp(h.root, {});
    a.connect(h.session); await a.setProfile('BN'); await settle();
    for (const r of ['#/b/' + B1, '#/b/' + B1 + '/s', '#/b/' + B1 + '/s/' + S1, '#/b/' + B1 + '/s/' + S1 + '/business/f/pause_site', '#/b/' + B1 + '/business/f/create_site']) {
      h.nav(r);
      // Tap every button on the boards and on the held and live forms (except sign out and Check again): nothing may be sent.
      for (const n of h.root.all()) if (n.tagName === 'BUTTON' && !/ap-signout|ap-again/.test(n.className)) n.on.get('click')?.();
    }
    await settle();
    const route = readFileSync(new URL('../src/workspace-console-route.ts', import.meta.url), 'utf8');
    const ops = new Set(h.calls.map(c => c.op));
    assert.deepEqual([...ops].sort(), ['catalog', 'hierarchy', 'my_requests', 'reviews', 'status']);
    for (const op of ops) if (op !== 'catalog') assert.match(route, new RegExp('\\n\\s*' + op + ':R\\('), op + ' is a read on the server');
    for (const c of h.calls) assert.deepEqual(Object.keys(c.body).sort(), c.op === 'catalog' ? ['reads', 'scope_id', 'tenant_id'] : ['input', 'scope_id', 'tenant_id']);
    assert.ok(h.fetches.length > 0 && h.fetches.every(f => f.method === 'GET' && /^\/[a-z-]+\.json$/.test(f.path)));
  } finally { h.restore(); }
  const src = WEB('app-main.js');
  assert.doesNotMatch(src, /method\s*:|'(POST|PUT|PATCH|DELETE)'|idempotency_key|XMLHttpRequest|sendBeacon|navigator\./);
  assert.deepEqual([...app.READS].sort(), ['hierarchy', 'my_requests', 'reviews', 'status']);
});

test('S2-11 the brand link and every app control are 44 px targets; nothing forces a sideways scroll at 320 px', () => {
  const css = WEB('app.css');
  assert.match(css, /\.brand\{[^}]*min-height:44px[^}]*\}/);
  assert.match(css, /\.ap-kpi\{[^}]*min-height:44px/);
  assert.match(css, /\.ap-again/);
  assert.match(css, /overflow-wrap:anywhere/);
  assert.doesNotMatch(css, /[{;]\s*min-width:\s*(3[3-9]\d|[4-9]\d\d|\d{4,})px/); // a fixed width over the phone's 320 px (media queries aside)
  assert.doesNotMatch(css, /[{;]\s*width:\s*(3[3-9]\d|[4-9]\d\d|\d{4,})px/); // nor a fixed width: (review of #202, NIT 6)
});

test('S2-12 the shared browser relay entry for /?console carries its note', () => {
  const py = readFileSync(new URL('./session_browser.py', import.meta.url), 'utf8');
  assert.match(py, /#[^\n]*"\/\?console"[^\n]*\n(\s*#[^\n]*\n)*\s*app_reads = \{"\/", "\/\?console"/);
});

test('S2-13 (review of #202) a "none" with a part not live is not a real zero; a 200-row capped read is shown as "200+", never an exact 200', () => {
  assert.deepEqual(app.countFigure([{ rows: [] }, 'off']), { kind: 'unknown', partial: true });
  assert.deepEqual(app.countFigure([{ rows: [] }, { rows: [] }]), { kind: 'none', n: 0, partial: false });
  const full = Array.from({ length: 200 }, () => ({ kind: 'MINE', state: 'PENDING' }));
  assert.deepEqual(app.countFigure([{ rows: full }], () => true, 200), { kind: 'count', n: 200, partial: false, capped: true });
  assert.deepEqual(app.countFigure([{ rows: full.slice(1) }], () => true, 200), { kind: 'count', n: 199, partial: false });
  // A capped read with a filter: the filtered count is a floor too.
  assert.equal(app.countFigure([{ rows: [...full.slice(0, 150), ...full.slice(0, 50).map(r => ({ ...r, kind: 'LAPSED' }))] }], r => r.kind === 'MINE', 200).capped, true);
});

test('S2-14 (review of #202) the board: only MINE requests count; capped reads say 200+; a partial none and a failed status read say so', async () => {
  const many = Array.from({ length: 200 }, (_, i) => ({ kind: 'REQUEST', state: 'PENDING', id: T }));
  const h = harness(standard({ reviews: ok({ rows: many }) }));
  try {
    const a = app.mountApp(h.root, {});
    a.connect(h.session); await a.setProfile('EN'); await settle();
    let text = visible(h.root);
    assert.match(text, /My requests in review\s+1\b/); // 1 MINE SUBMITTED; the 2 LAPSED rows of other people are not counted
    assert.match(text, /Waiting for your approval\s+200\+/);
    await a.setProfile('BN'); await settle();
    assert.match(visible(h.root), /আপনার অনুমোদনের অপেক্ষায়\s+২০০\+/);
  } finally { h.restore(); }
  const WS2 = { tenant_id: B2, scope_id: S2, scope_kind: 'TENANT' };
  const cat2 = { ...CATALOG, ops: { hierarchy: LIVE, status: LIVE, my_requests: LIVE } }; // reviews not live in the second company
  const h2 = harness((op, body) => body.tenant_id === B2 ? (op === 'catalog' ? ok(cat2) : op === 'hierarchy' ? ok({ rows: [] }) : standard()(op))
    : op === 'reviews' ? ok({ rows: [] }) : op === 'status' ? held409 : standard()(op));
  h2.session.workspaces.push(WS2);
  try {
    const a = app.mountApp(h2.root, {});
    a.connect(h2.session); await a.setProfile('EN'); await settle();
    const text = visible(h2.root);
    assert.doesNotMatch(text, /Nothing is waiting for you now/); // one company was never read: not a real zero
    assert.match(text, /Waiting for your approval\s+Nothing in the parts that are live/);
    // The failed status read (company name) says it could not be read, with the reason; the code is behind the info button.
    assert.match(text, /Company details\s+Could not read — This is not open for you yet/);
    await a.setProfile('BN'); await settle();
    assert.match(visible(h2.root), /প্রতিষ্ঠানের তথ্য\s+পড়া যায়নি/);
  } finally { h2.restore(); }
});

test('P0 critical reads overlap only after catalog. Approval latency never blocks businesses',async()=>{
  const hierarchy=Promise.withResolvers(), reviews=Promise.withResolvers();
  const h=harness(standard({hierarchy:hierarchy.promise,reviews:reviews.promise}));
  try {
    const a=app.mountApp(h.root);
    a.connect(h.session);
    const loading=a.setProfile('EN');
    await settle();
    assert.deepEqual(h.calls.map(x=>x.op),['catalog','hierarchy','status']);
    hierarchy.resolve(ok({rows:ROWS}));
    await loading;
    await settle();
    assert.match(visible(h.root),/Test Bakery A/);
    assert.equal(h.calls.filter(c=>c.op==='catalog').length,1);
    assert.ok(h.calls.some(c=>c.op==='my_requests'));
    reviews.resolve(held409);
    await settle();
    assert.match(visible(h.root),/Could not read/);
  } finally { h.restore(); }
});

test('P0 aborts stale reads on principal change, drops late replies, defers counts on deep links',async()=>{
  const h=harness(standard()), previous=Promise.withResolvers();
  let signal;
  try {
    const a=app.mountApp(h.root);
    await a.setProfile('EN');
    h.nav('#/b/'+B1);
    a.connect({...h.session,subject:'first',post:(op,b,s)=>{
      if (op==='catalog') {signal=s; return previous.promise;}
      assert.fail('obsolete session was probed');
    }});
    a.connect({...h.session,subject:'second'});
    assert.ok(signal.aborted);
    await settle();
    assert.match(visible(h.root),/Test Bakery A/);
    assert.deepEqual(h.calls.map(c=>c.op),['catalog','hierarchy','status']);
    a.connect({...h.session,subject:'revoked',post:async()=>({status:403})});
    previous.resolve(ok(CATALOG));
    await settle();
    assert.doesNotMatch(visible(h.root),/Test Bakery A/);
  } finally { h.restore(); }
});

test('P0 startup also works on mobile without AbortSignal.any',async()=>{
  const h=harness(standard()), any=AbortSignal.any;
  try {
    AbortSignal.any=undefined;
    const a=app.mountApp(h.root);
    a.connect(h.session);
    await a.setProfile('BN');
    await settle();
    assert.match(visible(h.root),/Test Bakery A/);
  } finally { AbortSignal.any=any; h.restore(); }
});
