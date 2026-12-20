// CORE 10 app (card S1, Center H-21.1..H-21.6, Owner E-117): the Owner's own app, built fresh, separate from the old
// workspace console (web/workspace.js), which now opens only in the hidden test mode (/?console).
//
// Levels and addresses (H-21.1): #/o owner board -> #/b/{business} business board -> #/b/{business}/s/{site} site board;
// below either board: /{module} (a task hub of 07E38R) and /{module}/f/{op} (one task's form).
// Rules kept here: every list and state comes from the server (the session's workspaces, the 'hierarchy' read and the
// 'catalog' answer); no number is made up; a task that is not live opens and says so in plain words, never sends anything
// (H-21.6 b); technical names appear only behind the ⓘ button. Engine, permission, review and audit rules are unchanged
// (H-21.6 c): this file only reads, through the same /api/v1/workspace/<op> route the console uses.
import { createLanguage, validateBundle, isProfileId, SAFE_FAILURE } from './language.js';

// The task hubs of the experience layer (07E38R 01_TASK_HUB_REGISTRY, EXTERNAL left out: it opens only with its own purpose
// and authority). Each lists the existing console screens whose tasks belong to it; a hub with none is DESIGN only.
export const HUBS = Object.freeze([
  { id: 'BUSINESS', screens: ['business', 'profile', 'configuration', 'parties', 'items', 'units', 'barcodes', 'forms', 'duplicates', 'openings'] },
  { id: 'SALES', screens: [] },
  { id: 'PURCHASE', screens: ['b04_purchase'] },
  { id: 'STOCK', screens: ['b04_stock', 'b04_transfer', 'b04_quality'] },
  { id: 'OPERATIONS', screens: [] },
  { id: 'MONEY', screens: ['b04_treasury', 'b04_ledger', 'b04_close', 'b04_open_items', 'b04_tenders', 'b04_bank', 'b04_costing', 'b04_group'] },
  { id: 'PEOPLE', screens: ['staff', 'roles', 'devices', 'workplace', 'support'] },
  { id: 'INSIGHTS', screens: [] },
  { id: 'CONTROL', screens: ['overview', 'approval', 'reviews', 'requests', 'suspension', 'resource'] },
].map(h => Object.freeze({ ...h, screens: Object.freeze(h.screens) })));
const HUB_IDS = new Set(HUBS.map(h => h.id));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OP = /^[a-z][a-z0-9_]{0,63}$/;

// Address -> place. Anything that does not parse is the owner board (never an error page for a typed address).
export function parseRoute(hash) {
  const s = String(hash ?? '').replace(/^#\/?/, '').split('/').filter(Boolean);
  const home = { level: 'o' };
  if (s[0] !== 'b' || !UUID.test(s[1] ?? '')) return home;
  const r = { level: 'b', business: s[1] };
  let i = 2;
  // #/b/{id}/s alone is the Sites tab (B03): the business's own site list, not a copy of the business board (S1 NIT).
  if (s[i] === 's' && s.length === i + 1) return { ...r, view: 'sites' };
  if (s[i] === 's') { if (!UUID.test(s[i + 1] ?? '')) return r; r.level = 's'; r.site = s[i + 1]; i += 2; }
  const hub = (s[i] ?? '').toUpperCase();
  if (!HUB_IDS.has(hub)) return r;
  r.hub = hub; i += 1;
  if (s[i] === 'f' && OP.test(s[i + 1] ?? '')) r.op = s[i + 1];
  return r;
}
export function routeHash(r) {
  if (!r || r.level === 'o' || !r.business) return '#/o';
  if (r.view === 'sites' && r.level === 'b' && !r.hub) return '#/b/' + r.business + '/s';
  let h = '#/b/' + r.business + (r.site ? '/s/' + r.site : '');
  if (r.hub) h += '/' + r.hub.toLowerCase() + (r.op ? '/f/' + r.op : '');
  return h;
}

// State of one task from the catalog answer: LIVE when the server lists it as runnable here, BUILT when it is only in the
// explore list (it exists but is held, real-data only or not deployed here). Nothing else is claimed.
export function opState(catalog, op) {
  // LIVE only when the server says the task is SUPPORTED here; a listed task with any other outcome is held (review of #196, SHOULD 2).
  if (catalog?.ops && Object.hasOwn(catalog.ops, op)) return catalog.ops[op]?.outcome === 'SUPPORTED' ? 'LIVE' : 'BUILT';
  if (catalog?.explore?.ops && Object.hasOwn(catalog.explore.ops, op)) return 'BUILT';
  return null;
}
// The tasks of a hub, from the screens the server describes (all screens in the explore list, else the live ones).
export function hubOps(catalog, hub) {
  const screens = catalog?.explore?.screens ?? catalog?.screens ?? {};
  const out = [];
  for (const id of HUBS.find(h => h.id === hub)?.screens ?? []) {
    const ops = Array.isArray(screens[id]?.ops) ? screens[id].ops.filter(op => opState(catalog, op)) : [];
    if (ops.length) out.push({ screen: id, ops });
  }
  return out;
}
export function hubState(catalog, hub) {
  const groups = hubOps(catalog, hub);
  if (!groups.length) return 'DESIGN';
  return groups.some(g => g.ops.some(op => opState(catalog, op) === 'LIVE')) ? 'LIVE' : 'BUILT';
}
// Businesses and their sites from the 'hierarchy' read rows (api.ui_business_hierarchy: kind ENTITY / BUSINESS / SITE / LOCATION), with
// the workspace each came from. Card S2 adds what the same rows already carry: the business type key (subkind = profile key), the legal
// entity's name, the start date, and per site its kind and code (shown only behind the info button), start date and number of locations.
const str = v => typeof v === 'string' && v.length ? v : null;
export function businessesOf(results) {
  const list = [];
  for (const { workspace, rows } of results) {
    const all = Array.isArray(rows) ? rows : [];
    const entities = new Map(all.filter(r => r?.kind === 'ENTITY').map(e => [e.id, String(e.label ?? '')]));
    const locations = new Map();
    for (const l of all.filter(r => r?.kind === 'LOCATION')) locations.set(l.parent_id, (locations.get(l.parent_id) ?? 0) + 1);
    for (const b of all.filter(r => r?.kind === 'BUSINESS' && UUID.test(r.id ?? '')))
      list.push({ id: b.id, name: String(b.label ?? ''), state: String(b.state ?? ''), workspace, type: str(b.subkind),
        entity: entities.get(b.parent_id) || null, since: str(b.effective_from),
        sites: all.filter(r => r?.kind === 'SITE' && r.parent_id === b.id && UUID.test(r.id ?? ''))
          .map(s => ({ id: s.id, name: String(s.label ?? ''), state: String(s.state ?? ''), kind: str(s.subkind), code: str(s.code),
            since: str(s.effective_from), locations: locations.get(s.id) ?? 0 })) });
  }
  return list;
}
const SITE_STATES = ['ACTIVE', 'PAUSED', 'CLOSED'];
export function siteCounts(b) {
  const c = { total: b.sites.length, ACTIVE: 0, PAUSED: 0, CLOSED: 0, other: 0 };
  for (const s of b.sites) c[SITE_STATES.includes(s.state) ? s.state : 'other'] += 1;
  return c;
}

// The reads the boards use (card S2). Each is a read on the server (kind 'read' in CONSOLE_OPS) and is called only when the catalog
// lists it as live here. There is no owner, business or site board read yet (api.ui_owner_board, ui_business_board, ui_site_board):
// the figures those would carry say 'shown once live', never a number.
export const READS = Object.freeze(['hierarchy', 'status', 'reviews', 'my_requests']);
// One board figure from the parts read for each company workspace: 'off' (the read is not live here), { rows } (answered), or
// { failed: status, code?, reason? } (refused or failed). A count is shown only when every live part answered: a refused part is never
// read as zero (#150, U7). 'none' is a real, answered zero; the card then says so in words.
// A zero where some part is not live is not a real zero: 'unknown' (review of #202, SHOULD 2). A read the server caps (ui_review_queue and
// ui_my_requests return at most 200 rows) that comes back full gives a floor, shown as 'n+', never an exact number (SHOULD 4).
export const ROW_CAP = 200;
export function countFigure(parts, keep = () => true, cap = Infinity) {
  if (!parts.length || parts.every(p => p === 'off')) return { kind: 'off' };
  const bad = parts.find(p => p && typeof p === 'object' && 'failed' in p);
  if (bad) return { kind: 'error', status: bad.failed, ...(bad.code ? { code: bad.code } : {}), ...(bad.reason ? { reason: bad.reason } : {}) };
  const read = parts.filter(p => p && Array.isArray(p.rows));
  const n = read.reduce((a, p) => a + p.rows.filter(keep).length, 0);
  const partial = parts.some(p => p === 'off'), capped = read.some(p => p.rows.length >= cap);
  if (!n && partial) return { kind: 'unknown', partial: true };
  return { kind: n ? 'count' : 'none', n, partial, ...(capped ? { capped: true } : {}) };
}
// Times on screen: Dhaka time, the profile's own digits, never UTC or an ISO stamp.
const ZONE = 'Asia/Dhaka';
export function formatAsOf(at, profile) {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) return '';
  // Bangla profiles use the 24-hour clock: no Latin 'AM'/'PM' in Bangla text (review of #202, NIT 5).
  const bn = /^bn\b/i.test(profile.formatter);
  return new Intl.DateTimeFormat(profile.formatter, { numberingSystem: profile.numbering, timeZone: ZONE, day: 'numeric', month: 'short',
    hour: bn ? '2-digit' : 'numeric', minute: '2-digit', ...(bn ? { hourCycle: 'h23' } : {}) }).format(at);
}
export function formatDay(value, profile) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(profile.formatter, { numberingSystem: profile.numbering, timeZone: ZONE, day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}
// The business type from its profile key (the Master profiles T01-T10 and DAIRY); any other key is 'other type', its key behind the info button.
const TYPE = /^(T0[1-9]|T10|DAIRY)(?![A-Za-z0-9])/;
export const typeOf = key => key ? (TYPE.exec(key)?.[1] ?? 'other') : 'none';

const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') n.textContent = v; else if (k === 'className') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k);
  return n;
};

const workspaceKey = s => JSON.stringify(s.workspaces.map(w => [w.tenant_id, w.scope_id, w.scope_kind]));
export function mountApp(root, options = {}) {
  let session = null, lang = null, bundles = null, bundlesLoading = null, profile = null;
  let data = null; // { businesses, catalogs: Map(tenant -> catalog) } once loaded for this session
  let loading = null, failed = null, version = 0;
  const t = (k, p) => lang ? lang.t(k, p) : '';
  const go = r => { const h = routeHash(r); if (location.hash !== h) location.hash = h; else draw(); };

  async function loadBundles() {
    if (bundles) return bundles;
    if (bundlesLoading) return bundlesLoading; // one download even when asked twice at start (review of #196, NIT 3)
    bundlesLoading = fetchBundles().finally(() => { bundlesLoading = null; });
    return bundlesLoading;
  }
  async function fetchBundles() {
    const get = async path => { const r = await fetch(path, { cache: 'no-store' }); if (!r.ok) throw new Error('locale'); return r.json(); };
    const [app, ws] = await Promise.all([get('/app-locales.json'), get('/workspace-locales.json')]);
    if (validateBundle(app, { structuralOnly: true }).length || validateBundle(ws, { structuralOnly: true }).length) throw new Error('locale');
    // One bundle: the app's own texts and profiles, plus the reviewed screen and task names of the workspace bundle.
    bundles = { ...app, terms: { ...ws.terms, ...app.terms }, messages: { ...ws.messages, ...app.messages } };
    return bundles;
  }
  // Reads only (H-21.6 c): the catalog and the READS above, through the session's read route. Any answer but 200 is a refusal that
  // keeps its status and code (shown behind the info button), never an empty list (#150, U7).
  async function read(ws, op) {
    let r;
    try { r = await session.post(op, { tenant_id: ws.tenant_id, scope_id: ws.scope_id, ...(op === 'catalog' ? {} : { input: {} }) }); }
    catch { r = { status: 0, body: null }; }
    if (r?.status === 200 && r.body && typeof r.body === 'object') return r.body;
    const b = r?.body && typeof r.body === 'object' ? r.body : {};
    throw Object.assign(new Error('read'), { failure: { failed: Number(r?.status) || 0, ...(str(b.code) ? { code: b.code } : {}), ...(str(b.reason) ? { reason: b.reason } : {}) } });
  }
  const failureOf = e => e?.failure ?? { failed: 0 };
  async function readPart(ws, op) {
    try { const body = await read(ws, op); return Array.isArray(body.rows) ? { rows: body.rows } : { failed: 200, code: 'shape' }; }
    catch (e) { return failureOf(e); }
  }
  async function load() {
    const mine = ++version;
    // 'Check again' starts from nothing: what was read before is dropped first, so a failed re-read never shows old figures (S1 NIT).
    loading = true; failed = null; data = null; draw();
    try {
      const roots = session.workspaces.filter(w => w.scope_kind === 'TENANT');
      const per = [];
      for (const ws of roots) {
        let catalog = null, catFail = null;
        try { catalog = await read(ws, 'catalog'); } catch (e) { catFail = failureOf(e); }
        const parts = {};
        for (const op of READS) parts[op] = catFail ? catFail : opState(catalog, op) === 'LIVE' ? await readPart(ws, op) : 'off';
        per.push({ ws, catalog, catFail, parts });
      }
      if (mine !== version) return;
      // No company-level workspace: there is no access (review of #196, NIT 5). No catalog readable: the whole page could not be read.
      if (!roots.length) failed = { failed: 403 };
      else if (per.every(p => p.catFail)) failed = per[0].catFail;
      else {
        const read = per.filter(p => Array.isArray(p.parts.hierarchy?.rows));
        const hier = per.map(p => p.parts.hierarchy);
        data = { asOf: new Date(), businesses: businessesOf(read.map(p => ({ workspace: p.ws, rows: p.parts.hierarchy.rows }))),
          catalogs: new Map(per.filter(p => p.catalog).map(p => [p.ws.tenant_id, p.catalog])),
          companies: per.flatMap(p => Array.isArray(p.parts.status?.rows) ? p.parts.status.rows : [])
            .map(c => ({ name: String(c?.tenant_name ?? ''), state: String(c?.tenant_state ?? ''), demo: c?.synthetic === true })).filter(c => c.name),
          figures: {
            hierarchy: countFigure(hier),
            businesses: countFigure(hier, r => r?.kind === 'BUSINESS'),
            sites: countFigure(hier, r => r?.kind === 'SITE'),
            company: countFigure(per.map(p => p.parts.status)),
            reviews: countFigure(per.map(p => p.parts.reviews), undefined, ROW_CAP),
            // Only the person's own requests (kind MINE); LAPSED rows are other people's expired requests shown for expiry (review of #202, MUST 1).
            requests: countFigure(per.map(p => p.parts.my_requests), r => r?.kind === 'MINE' && (r.state === 'SUBMITTED' || r.state === 'PENDING'), ROW_CAP),
          } };
      }
    } catch (e) { if (mine === version) failed = failureOf(e); }
    finally { if (mine === version) { loading = false; draw(); } }
  }
  const refresh = () => { if (session) void load(); };

  // ---- drawing ----
  const chip = state => el('span', { className: 'ap-chip ap-chip-' + state.toLowerCase(), text: t('ap.mstate.' + state) });
  const bchip = state => el('span', { className: 'ap-chip ap-chip-' + (SITE_STATES.includes(state) ? state.toLowerCase() : 'other'),
    text: t('ap.bstate.' + (SITE_STATES.includes(state) ? state : 'other')) });
  const link = (r, cls, ...kids) => el('a', { className: cls, href: routeHash(r) }, ...kids);
  const info = ref => {
    const box = el('p', { className: 'ap-infotext', hidden: true }, el('small', { text: t('ap.infoRef', { ref }) }));
    const b = el('button', { type: 'button', className: 'ap-info', 'aria-label': t('ap.info'), title: t('ap.info'), 'aria-expanded': 'false', text: 'ⓘ',
      onclick: () => { box.hidden = !box.hidden; b.setAttribute('aria-expanded', String(!box.hidden)); } });
    return el('span', { className: 'ap-infobox' }, b, box);
  };
  const label = (key, fallback) => lang?.has(key) ? t(key) : fallback;
  const prof = () => bundles?.profiles?.find(p => p.id === profile) ?? { formatter: 'en', numbering: 'latn' };
  const num = n => lang.formatCount(n);
  // A refused or failed read: 'could not read', the plain reason, and its status and code behind the info button (#150, U7).
  const why = f => t('ap.why.' + ([401, 403, 409].includes(f.status ?? f.failed) ? (f.status ?? f.failed) : 'other'));
  const failRef = f => ['HTTP ' + (f.status ?? f.failed), f.code, f.reason].filter(Boolean).join(' · ');
  const failNote = (f, retry) => el('div', { className: 'ap-note', role: 'alert' },
    el('p', {}, el('b', { text: t('ap.fig.error') }), ' — ' + why(f)), info(failRef(f)),
    retry ? el('button', { type: 'button', className: 'ap-button', text: t('ap.retry'), onclick: refresh }) : null);

  function appBar(r, title, back) {
    return el('div', { className: 'ap-bar' },
      back ? link(back, 'ap-back', el('span', { 'aria-hidden': 'true', text: '‹' }), el('span', { className: 'ap-sr', text: t('ap.back') })) : null,
      el('h2', { className: 'ap-title', text: title }),
      el('button', { type: 'button', className: 'ap-signout', text: t('ap.signOut'), onclick: () => options.signOut?.() }));
  }
  function bottomBar(r) {
    const b = r.business;
    const tabs = b ? [
      ['home', { level: 'o' }, r.level === 'o'],
      ['business', { level: 'b', business: b }, r.level === 'b' && !r.hub && r.view !== 'sites'],
      ['sites', { level: 'b', business: b, view: 'sites' }, (r.view === 'sites' || r.level === 's') && !r.hub],
      ['menu', { level: r.site ? 's' : 'b', business: b, site: r.site, hub: r.hub ?? 'BUSINESS' }, !!r.hub],
    ] : [['home', { level: 'o' }, true]];
    return el('nav', { className: 'ap-tabs', 'aria-label': t('ap.nav.label') },
      tabs.map(([k, to, on]) => el('a', { className: 'ap-tab', 'data-tab': k, href: routeHash(to), 'aria-current': on ? 'page' : null, text: t('ap.nav.' + k) })));
  }
  function stateBlock() {
    if (failed) return failNote(failed, true);
    return el('p', { className: 'ap-note', role: 'status', text: t('ap.loading') });
  }
  // When the figures were read (the time the reads answered on this device; no board read returns its own as-of yet) and 'Check again'.
  const asOfRow = () => el('div', { className: 'ap-asof' }, el('span', { role: 'status', text: t('ap.asOf', { time: formatAsOf(data.asOf, prof()) }) }),
    el('button', { type: 'button', className: 'ap-button ap-again', text: t('ap.again'), onclick: refresh }));
  // One board card. count: the number (a real zero only as words, noneKey); off: shown once live; error: could not read + reason.
  function kpi(labelKey, fig, { to, noneKey, sub, offKey = 'ap.fig.off', ref } = {}) {
    const name = el('span', { className: 'ap-kpi-label', text: t(labelKey) });
    if (fig.kind === 'error') return el('div', { className: 'ap-kpi ap-kpi-error' }, name,
      el('span', { className: 'ap-kpi-note' }, el('b', { text: t('ap.fig.error') }), ' — ' + why(fig)), info(failRef(fig)));
    if (fig.kind === 'unknown') return el('div', { className: 'ap-kpi' }, name, el('span', { className: 'ap-kpi-note', text: t('ap.fig.partialNone') }));
    const value = fig.kind === 'count' ? [el('span', { className: 'ap-kpi-n', text: num(fig.n) + (fig.capped ? '+' : '') }), sub ? el('span', { className: 'ap-kpi-note', text: sub }) : null,
      fig.partial ? el('span', { className: 'ap-kpi-note', text: t('ap.fig.partial') }) : null]
      : [el('span', { className: 'ap-kpi-note', text: t(fig.kind === 'none' ? noneKey : offKey) })];
    if (to && fig.kind !== 'off') return link(to, 'ap-kpi', name, value);
    return el('div', { className: 'ap-kpi' }, name, value, ref ? info(ref) : null);
  }
  const typeText = b => t('ap.btype.' + typeOf(b.type));
  const stateLine = counts => SITE_STATES.filter(k => counts[k]).map(k => t('ap.sub.' + k, { n: counts[k] })).join(' · ');
  function ownerBoard(r) {
    const page = [appBar(r, t('ap.board.title')), el('p', { className: 'ap-lead', text: t('ap.board.lead') })];
    if (!data) return [...page, stateBlock()];
    // The status read (company name, state, test-data mark) failed: say so with the reason, like every figure (review of #202, SHOULD 3).
    if (data.figures.company.kind === 'error') { const cf = data.figures.company;
      page.push(el('p', { className: 'ap-company' }, el('b', { text: t('ap.companyInfo') }), ' ', el('span', { text: t('ap.fig.error') + ' — ' + why(cf) }), info(failRef(cf)))); }
    for (const c of data.companies) page.push(el('p', { className: 'ap-company' }, el('b', { text: c.name }), ' ',
      el('span', { className: 'ap-chip ap-chip-' + (c.state === 'ACTIVE' ? 'active' : 'paused'), text: t('ap.tstate.' + (c.state === 'ACTIVE' ? 'ACTIVE' : 'other')) }),
      c.demo ? el('span', { className: 'ap-chip ap-demo', text: t('ap.demo') }) : null));
    page.push(asOfRow());
    const f = data.figures;
    page.push(el('div', { className: 'ap-kpis' },
      kpi('ap.kpi.businesses', f.businesses, { noneKey: 'ap.board.none' }),
      kpi('ap.kpi.sites', f.sites, { noneKey: 'ap.fig.none.sites' }),
      kpi('ap.kpi.reviews', f.reviews, { noneKey: 'ap.fig.none.reviews' }),
      kpi('ap.kpi.requests', f.requests, { noneKey: 'ap.fig.none.requests' }),
      kpi('ap.kpi.money', { kind: 'off' }, { offKey: 'ap.fig.moneyOff', ref: 'api.ui_owner_board' })));
    page.push(el('h3', { className: 'ap-h', text: t('ap.board.businesses') }));
    if (f.hierarchy.kind === 'error') return [...page, failNote(f.hierarchy)];
    if (f.hierarchy.kind === 'off') return [...page, el('p', { className: 'ap-note', text: t('ap.fig.off') })];
    const list = data.businesses;
    if (!list.length) page.push(el('p', { className: 'ap-note', text: t('ap.board.none') }));
    page.push(el('ul', { className: 'ap-cards' }, list.map(b => el('li', {},
      link({ level: 'b', business: b.id }, 'ap-card',
        el('span', { className: 'ap-card-name', text: b.name }),
        el('span', { className: 'ap-card-meta' }, bchip(b.state), el('span', { text: typeText(b) }),
          el('span', { text: b.sites.length ? t('ap.count.sites', { n: b.sites.length }) : t('ap.fig.none.sites') })),
        b.entity ? el('span', { className: 'ap-card-note', text: t('ap.entity', { name: b.entity }) }) : null,
        el('span', { className: 'ap-card-note', text: t('ap.board.figures') }))))));
    return page;
  }
  function hubTiles(r, catalog) {
    return el('ul', { className: 'ap-tiles' }, HUBS.map(h => {
      const state = hubState(catalog, h.id);
      const n = hubOps(catalog, h.id).reduce((a, g) => a + g.ops.length, 0);
      return el('li', {}, link({ ...r, hub: h.id, op: undefined }, 'ap-tile', el('span', { className: 'ap-tile-name', text: t('ap.hub.' + h.id) }),
        el('span', { className: 'ap-card-meta' }, chip(state), n ? el('span', { text: t('ap.count.tasks', { n }) }) : null)));
    }));
  }
  // Site tasks (B03, S04) open their own form; the server's catalog decides each one's state (live, built but held, or not listed).
  function taskRows(catalog, base, ops) {
    const shown = ops.filter(op => opState(catalog, op));
    if (!shown.length) return null;
    return el('ul', { className: 'ap-rows' }, shown.map(op => el('li', {}, link({ ...base, hub: 'BUSINESS', op }, 'ap-row',
      el('span', { className: 'ap-row-name', text: label('ws.op.' + op, t('ap.task')) }), chip(opState(catalog, op))))));
  }
  function findBusiness(r) { return data?.businesses.find(b => b.id === r.business) ?? null; }
  function businessBoard(r, b) {
    const catalog = data.catalogs.get(b.workspace.tenant_id);
    const counts = siteCounts(b), places = b.sites.reduce((a, s) => a + s.locations, 0);
    return [appBar(r, b.name, { level: 'o' }),
      el('p', { className: 'ap-lead' }, bchip(b.state), ' ', el('span', { text: typeText(b) }), b.type ? info(b.type) : null),
      b.entity ? el('p', { className: 'ap-lead', text: t('ap.entity', { name: b.entity }) }) : null,
      b.since ? el('p', { className: 'ap-lead', text: t('ap.since', { date: formatDay(b.since, prof()) }) }) : null,
      asOfRow(),
      el('div', { className: 'ap-kpis' },
        kpi('ap.kpi.sites', { kind: counts.total ? 'count' : 'none', n: counts.total }, { to: { level: 'b', business: b.id, view: 'sites' }, noneKey: 'ap.fig.none.sites', sub: stateLine(counts) }),
        kpi('ap.kpi.locations', { kind: places ? 'count' : 'none', n: places }, { noneKey: 'ap.fig.none.places' }),
        kpi('ap.kpi.money', { kind: 'off' }, { offKey: 'ap.fig.moneyOff', ref: 'api.ui_business_board' })),
      el('h3', { className: 'ap-h', text: t('ap.menu') }), hubTiles({ level: 'b', business: b.id }, catalog)];
  }
  function sitesPage(r, b) {
    const catalog = data.catalogs.get(b.workspace.tenant_id);
    const page = [appBar(r, t('ap.sites'), { level: 'b', business: b.id }), el('p', { className: 'ap-lead', text: b.name }), asOfRow()];
    if (!b.sites.length) page.push(el('p', { className: 'ap-note', text: t('ap.sitesNone') }));
    for (const st of [...SITE_STATES, 'other']) {
      const group = b.sites.filter(s => (SITE_STATES.includes(s.state) ? s.state : 'other') === st);
      if (!group.length) continue;
      page.push(el('section', { className: 'ap-group' }, el('h3', { className: 'ap-h', text: t('ap.bstate.' + st) + ' · ' + num(group.length) }),
        el('ul', { className: 'ap-cards' }, group.map(s => el('li', {}, link({ level: 's', business: b.id, site: s.id }, 'ap-card',
          el('span', { className: 'ap-card-name', text: s.name }),
          el('span', { className: 'ap-card-meta' }, bchip(s.state), el('span', { text: s.locations ? t('ap.count.places', { n: s.locations }) : t('ap.fig.none.places') })),
          s.since ? el('span', { className: 'ap-card-note', text: t('ap.since', { date: formatDay(s.since, prof()) }) }) : null))))));
    }
    const tasks = taskRows(catalog, { level: 'b', business: b.id }, ['create_site']);
    if (tasks) page.push(el('h3', { className: 'ap-h', text: t('ap.siteTasks') }), tasks);
    return page;
  }
  function siteBoard(r, b, s) {
    const catalog = data.catalogs.get(b.workspace.tenant_id);
    const ref = [s.kind, s.code].filter(Boolean).join(' · ');
    const ops = s.state === 'ACTIVE' ? ['pause_site', 'close_site'] : s.state === 'PAUSED' ? ['resume_site', 'close_site'] : [];
    const tasks = taskRows(catalog, { level: 's', business: b.id, site: s.id }, ops);
    return [appBar(r, s.name, { level: 'b', business: b.id, view: 'sites' }),
      el('p', { className: 'ap-lead' }, el('span', { text: b.name + ' · ' + t('ap.site') }), ' ', bchip(s.state), ref ? info(ref) : null),
      s.since ? el('p', { className: 'ap-lead', text: t('ap.since', { date: formatDay(s.since, prof()) }) }) : null,
      asOfRow(),
      el('div', { className: 'ap-kpis' },
        kpi('ap.kpi.today', { kind: 'off' }, { offKey: 'ap.fig.moneyOff', ref: 'api.ui_site_board' }),
        kpi('ap.kpi.places', { kind: s.locations ? 'count' : 'none', n: s.locations }, { noneKey: 'ap.fig.none.places' })),
      tasks ? el('h3', { className: 'ap-h', text: t('ap.siteTasks') }) : null, tasks,
      el('h3', { className: 'ap-h', text: t('ap.menu') }), hubTiles({ level: 's', business: b.id, site: s.id }, catalog)];
  }
  function hubPage(r, b, place) {
    const catalog = data.catalogs.get(b.workspace.tenant_id);
    const groups = hubOps(catalog, r.hub);
    const back = { level: r.site ? 's' : 'b', business: b.id, site: r.site };
    const page = [appBar(r, t('ap.hub.' + r.hub), back), el('p', { className: 'ap-lead', text: place })];
    if (!groups.length) return [...page, el('p', { className: 'ap-note' }, chip('DESIGN'), ' ', t('ap.hubEmpty'))];
    for (const g of groups) page.push(el('section', { className: 'ap-group' }, el('h3', { className: 'ap-h', text: label('ws.screen.' + g.screen, g.screen) }),
      el('ul', { className: 'ap-rows' }, g.ops.map(op => el('li', {}, link({ ...r, op }, 'ap-row',
        el('span', { className: 'ap-row-name', text: label('ws.op.' + op, op) }), chip(opState(catalog, op))))))));
    return page;
  }
  function formPage(r, b, place) {
    const catalog = data.catalogs.get(b.workspace.tenant_id);
    const state = opState(catalog, r.op);
    const back = { level: r.site ? 's' : 'b', business: b.id, site: r.site, hub: r.hub };
    const page = [appBar(r, label('ws.op.' + r.op, r.op), back), el('p', { className: 'ap-lead', text: place })];
    if (!state) return [...page, el('p', { className: 'ap-note', text: t('ap.err.notFound') })];
    const box = el('div', { className: 'ap-form' }, el('p', {}, chip(state)));
    if (state === 'LIVE') box.append(el('p', { text: t('ap.form.live') }));
    else {
      // H-21.6(b): not live -> say so, why, and what unlocks it, in plain words; the code stays behind ⓘ.
      const meta = catalog.ops?.[r.op] ?? catalog.explore?.ops?.[r.op] ?? {};
      const why = meta.outcome === 'HELD' ? label('ws.hold.' + meta.reason, t('ws.holdUnnamed'))
        : meta.outcome === 'REAL_ONLY' ? t('ws.explore.realOnly') : t('ws.explore.notDeployed');
      const unlock = 'ws.explore.unlock.' + (meta.outcome === 'HELD' ? 'HELD' : meta.outcome === 'REAL_ONLY' ? 'REAL_ONLY' : 'NOT_DEPLOYED');
      box.append(el('p', { text: t('ap.form.notLive') }), el('p', {}, el('b', { text: t('ws.explore.why') + ' ' }), why),
        el('p', {}, el('b', { text: t('ws.explore.when') + ' ' }), t(unlock)));
    }
    const reason = (catalog.ops?.[r.op] ?? catalog.explore?.ops?.[r.op])?.reason;
    box.append(info(r.op + (reason ? ' · ' + reason : '')));
    return [...page, box];
  }
  function draw() {
    if (!root) return;
    if (!session) { root.hidden = true; root.replaceChildren(); return; }
    root.hidden = false;
    if (!lang) {
      // The app's texts could not load: the built-in safe text, never a blank page or a raw key.
      const safe = SAFE_FAILURE[profile] ?? SAFE_FAILURE.EN;
      root.replaceChildren(el('div', { className: 'ap-page' }, el('p', { className: 'ap-note', role: 'alert', text: safe.status }),
        el('button', { type: 'button', className: 'ap-button', text: safe.retry, onclick: () => { bundles = null; void this_.setProfile(profile); } })));
      return;
    }
    root.hidden = false;
    const r = parseRoute(location.hash);
    let page;
    if (r.level === 'o') page = ownerBoard(r);
    else if (!data) page = [appBar(r, t('ap.board.title'), { level: 'o' }), stateBlock()];
    else if (data.figures.hierarchy.kind !== 'count') {
      // The business list could not be read (or is not live): say so with the reason, never 'not found' and never an empty board.
      const f = data.figures.hierarchy;
      page = [appBar(r, t('ap.board.title'), { level: 'o' }), f.kind === 'error' ? failNote(f, true) : el('p', { className: 'ap-note', text: t(f.kind === 'off' ? 'ap.fig.off' : 'ap.err.notFound') })];
    } else {
      const b = findBusiness(r), s = b && r.site ? b.sites.find(x => x.id === r.site) : null;
      if (!b || (r.site && !s)) page = [appBar(r, t('ap.board.title'), { level: 'o' }), el('p', { className: 'ap-note', text: t('ap.err.notFound') })];
      else {
        const place = s ? b.name + ' · ' + s.name : b.name;
        page = r.op ? formPage(r, b, place) : r.hub ? hubPage(r, b, place) : s ? siteBoard(r, b, s) : r.view === 'sites' ? sitesPage(r, b) : businessBoard(r, b);
      }
    }
    root.replaceChildren(el('div', { className: 'ap-page' }, page), bottomBar(r));
    root.lang = lang.lang;
  }
  globalThis.addEventListener?.('hashchange', () => { draw(); globalThis.scrollTo?.(0, 0); });

  const this_ = {
    connect(next) {
      const was = session;
      session = next && Array.isArray(next.workspaces) && next.workspaces.length && typeof next.post === 'function' ? next : null;
      // The same signed-in workspaces again (a page refresh check): keep what was read, redraw only (review of #196, MUST 1).
      if (session && was && data && workspaceKey(was) === workspaceKey(session)) { draw(); return; }
      data = null; failed = null; ++version;
      if (session && !lang && profile) void this_.setProfile(profile);
      else if (session && lang) void load(); else draw();
    },
    async setProfile(id) {
      if (!isProfileId(id)) return;
      profile = id;
      // Texts are fetched only for a signed-in session with workspaces: a visitor who is not signed in loads nothing extra.
      if (!session) { if (lang && lang.profile !== id) lang = null; return; }
      try { const b = await loadBundles(); if (profile !== id) return; lang = createLanguage(b, id); }
      catch { lang = null; }
      if (session && lang && !data && !loading && !failed) void load(); else draw();
    },
    go,
  };
  return this_;
}
