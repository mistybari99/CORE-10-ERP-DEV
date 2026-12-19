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
  if (s[i] === 's') { if (!UUID.test(s[i + 1] ?? '')) return r; r.level = 's'; r.site = s[i + 1]; i += 2; }
  const hub = (s[i] ?? '').toUpperCase();
  if (!HUB_IDS.has(hub)) return r;
  r.hub = hub; i += 1;
  if (s[i] === 'f' && OP.test(s[i + 1] ?? '')) r.op = s[i + 1];
  return r;
}
export function routeHash(r) {
  if (!r || r.level === 'o' || !r.business) return '#/o';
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
// Businesses and their sites from the 'hierarchy' read rows (kind BUSINESS / SITE), with the workspace each came from.
export function businessesOf(results) {
  const list = [];
  for (const { workspace, rows } of results) {
    const all = Array.isArray(rows) ? rows : [];
    for (const b of all.filter(r => r?.kind === 'BUSINESS' && UUID.test(r.id ?? '')))
      list.push({ id: b.id, name: String(b.label ?? ''), state: String(b.state ?? ''), workspace,
        sites: all.filter(r => r?.kind === 'SITE' && r.parent_id === b.id && UUID.test(r.id ?? ''))
          .map(s => ({ id: s.id, name: String(s.label ?? ''), state: String(s.state ?? '') })) });
  }
  return list;
}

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
  async function read(ws, op) {
    const r = await session.post(op, { tenant_id: ws.tenant_id, scope_id: ws.scope_id, ...(op === 'catalog' ? {} : { input: {} }) });
    if (r.status === 200 && r.body && typeof r.body === 'object') return r.body;
    const e = new Error(r.status === 401 || r.status === 403 ? 'noAccess' : 'read'); throw e;
  }
  async function load() {
    const mine = ++version;
    loading = true; failed = null; draw();
    try {
      const roots = session.workspaces.filter(w => w.scope_kind === 'TENANT');
      const results = [], catalogs = new Map();
      let denied = 0;
      for (const ws of roots) {
        // A failed catalog read is shown as a read error with Retry, never as invented states (review of #196, SHOULD 3).
        try { catalogs.set(ws.tenant_id, await read(ws, 'catalog')); }
        catch (e) { if (e.message === 'noAccess') { denied += 1; continue; } throw e; }
        try { results.push({ workspace: ws, rows: (await read(ws, 'hierarchy')).rows }); }
        catch (e) { if (e.message === 'noAccess') denied += 1; else throw e; }
      }
      if (mine !== version) return;
      // No company-level workspace, or none readable: say there is no access, not 'no business yet' (review of #196, NIT 5).
      data = { businesses: businessesOf(results), catalogs, denied: denied === roots.length };
    } catch { if (mine === version) failed = 'read'; }
    finally { if (mine === version) { loading = false; draw(); } }
  }

  // ---- drawing ----
  const chip = state => el('span', { className: 'ap-chip ap-chip-' + state.toLowerCase(), text: t('ap.mstate.' + state) });
  const bchip = state => el('span', { className: 'ap-chip ap-chip-' + (['ACTIVE', 'PAUSED', 'CLOSED'].includes(state) ? state.toLowerCase() : 'other'),
    text: t('ap.bstate.' + (['ACTIVE', 'PAUSED', 'CLOSED'].includes(state) ? state : 'other')) });
  const link = (r, cls, ...kids) => el('a', { className: cls, href: routeHash(r) }, ...kids);
  const info = ref => {
    const box = el('p', { className: 'ap-infotext', hidden: true }, el('small', { text: t('ap.infoRef', { ref }) }));
    const b = el('button', { type: 'button', className: 'ap-info', 'aria-label': t('ap.info'), title: t('ap.info'), 'aria-expanded': 'false', text: 'ⓘ',
      onclick: () => { box.hidden = !box.hidden; b.setAttribute('aria-expanded', String(!box.hidden)); } });
    return el('span', { className: 'ap-infobox' }, b, box);
  };
  const label = (key, fallback) => lang?.has(key) ? t(key) : fallback;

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
      ['business', { level: 'b', business: b }, r.level === 'b' && !r.hub],
      ['sites', { level: 'b', business: b }, r.level === 's' && !r.hub],
      ['menu', { level: r.site ? 's' : 'b', business: b, site: r.site, hub: r.hub ?? 'BUSINESS' }, !!r.hub],
    ] : [['home', { level: 'o' }, true]];
    return el('nav', { className: 'ap-tabs', 'aria-label': t('ap.nav.label') },
      tabs.map(([k, to, on]) => el('a', { className: 'ap-tab', 'data-tab': k, href: routeHash(to), 'aria-current': on ? 'page' : null, text: t('ap.nav.' + k) })));
  }
  function stateBlock() {
    if (loading && !data) return el('p', { className: 'ap-note', role: 'status', text: t('ap.loading') });
    if (failed) return el('div', { className: 'ap-note', role: 'alert' }, el('p', { text: t('ap.err.read') }),
      el('button', { type: 'button', className: 'ap-button', text: t('ap.retry'), onclick: () => void load() }));
    return null;
  }
  function ownerBoard(r) {
    const page = [appBar(r, t('ap.board.title')), el('p', { className: 'ap-lead', text: t('ap.board.lead') })];
    const s = stateBlock(); if (s) return [...page, s];
    const list = data.businesses;
    page.push(el('h3', { className: 'ap-h', text: t('ap.board.businesses') }));
    if (data.denied) page.push(el('p', { className: 'ap-note', text: t('ap.err.noAccess') }));
    else if (!list.length) page.push(el('p', { className: 'ap-note', text: t('ap.board.none') }));
    page.push(el('ul', { className: 'ap-cards' }, list.map(b => el('li', {},
      link({ level: 'b', business: b.id }, 'ap-card',
        el('span', { className: 'ap-card-name', text: b.name }),
        el('span', { className: 'ap-card-meta' }, bchip(b.state), el('span', { text: t('ap.count.sites', { n: b.sites.length }) })),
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
  function findBusiness(r) { return data?.businesses.find(b => b.id === r.business) ?? null; }
  function businessBoard(r, b) {
    const catalog = data.catalogs.get(b.workspace.tenant_id);
    return [appBar(r, b.name, { level: 'o' }), el('p', { className: 'ap-lead' }, bchip(b.state)),
      el('h3', { className: 'ap-h', id: 'ap-sites', text: t('ap.sites') }),
      b.sites.length ? el('ul', { className: 'ap-cards' }, b.sites.map(s => el('li', {}, link({ level: 's', business: b.id, site: s.id }, 'ap-card',
        el('span', { className: 'ap-card-name', text: s.name }), el('span', { className: 'ap-card-meta' }, bchip(s.state))))))
        : el('p', { className: 'ap-note', text: t('ap.sitesNone') }),
      el('h3', { className: 'ap-h', text: t('ap.menu') }), hubTiles({ level: 'b', business: b.id }, catalog)];
  }
  function siteBoard(r, b, s) {
    const catalog = data.catalogs.get(b.workspace.tenant_id);
    return [appBar(r, s.name, { level: 'b', business: b.id }), el('p', { className: 'ap-lead' }, el('span', { text: b.name + ' · ' + t('ap.site') }), ' ', bchip(s.state)),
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
    if (r.level === 'o' || !data) page = ownerBoard(r);
    else {
      const b = findBusiness(r), s = b && r.site ? b.sites.find(x => x.id === r.site) : null;
      if (!b || (r.site && !s)) page = [appBar(r, t('ap.board.title'), { level: 'o' }), el('p', { className: 'ap-note', text: t('ap.err.notFound') })];
      else {
        const place = s ? b.name + ' · ' + s.name : b.name;
        page = r.op ? formPage(r, b, place) : r.hub ? hubPage(r, b, place) : s ? siteBoard(r, b, s) : businessBoard(r, b);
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
