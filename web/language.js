// Shared CORE 10 language resolver (Owner Language System, CP0025 master/language/01_LANGUAGE_ARCHITECTURE.md and
// 08_LANGUAGE_SELECTION_AND_AUTHORITY.md). One catalog (/locales.json), three independently maintained profiles, a central
// terminology dictionary and typed message templates. Every screen, now and in later packages, renders text only through
// createLanguage(...).t(key, params); nothing here touches the DOM, the network, business values or authority.
//
// Profile IDs (BN, ENG_BNG, EN) are application profiles, separate from the BCP 47 tag used for document language and
// number formatting. ENG_BNG is natural Bengali grammar in Bengali script with familiar English terms kept in English
// spelling; it is never Romanized Bengali.

export const PROFILE_IDS = Object.freeze(['BN', 'ENG_BNG', 'EN']);
// The selector shows exactly these invariant names, in this order, whatever profile is active.
export const PROFILE_NAMES = Object.freeze({ BN: 'বাংলা', ENG_BNG: 'Eng-Bng', EN: 'English' });
export const SCHEMA = 'core10.language-bundle/1';
export const STORAGE_KEY = 'core10.language';
// Earlier releases stored 'bn' / 'en-bn' / 'en' on this device. The choice is kept, mapped to the stable profile ID.
const LEGACY = Object.freeze({ bn: 'BN', 'en-bn': 'ENG_BNG', en: 'EN' });
const PARAM_TYPES = new Set(['count', 'text', 'select']);
const MESSAGE_TYPES = new Set(['label', 'heading', 'status', 'message', 'error', 'guidance', 'accessibility', 'template']);
const BENGALI = /[ঀ-৿]/;
// Common Romanized-Bengali words. A heuristic guard only: it catches the defect this correction removes and is no
// substitute for native and domain review (Owner Language System ch. 29).
const ROMANIZED = /\b(korun|kora|korte|korechhen|hoyeche|hoyni|hocche|nei|ache|jonno|theke|ekhono|shudhu|abar|thakbe|thakle|cholchhe|apnar|apni|lagbe|kono|ebong|othoba|niche|porjonto|dorkar|chalu|bortoman|onumodon|onumodito|prostab|prostabito|karjokor|sthogito|batil|likhun|kormokhetro|bhasha|jayni|cheshta|khola|shadhin|nijer|bachun|beche|nin)\b/i;

// Built-in safe failure text for the one case the catalog cannot supply its own: the catalog is missing or corrupt.
// It never shows a raw key, a stack trace or a fabricated success (ch. 18, 28).
export const SAFE_FAILURE = Object.freeze({
  BN: Object.freeze({ status: 'ভাষার রিসোর্স লোড করা যায়নি', detail: 'ওয়ার্কস্পেস লোড করতে আবার চেষ্টা করুন।', retry: 'আবার চেষ্টা করুন', choose: 'ভাষা বেছে নিন', missing: 'এই লেখাটি এখন দেখানো যাচ্ছে না।' }),
  ENG_BNG: Object.freeze({ status: 'Language Resource লোড করা যায়নি', detail: 'Workspace লোড করতে আবার চেষ্টা করুন।', retry: 'Try again', choose: 'Language বেছে নিন', missing: 'এই Text এখন দেখানো যাচ্ছে না।' }),
  EN: Object.freeze({ status: 'Language resources unavailable', detail: 'Try again to load the workspace.', retry: 'Try again', choose: 'Choose a language', missing: 'This text is unavailable right now.' }),
});

export const isProfileId = value => typeof value === 'string' && PROFILE_IDS.includes(value);
export const normalizeProfileId = value => isProfileId(value) ? value : (typeof value === 'string' && Object.hasOwn(LEGACY, value) ? LEGACY[value] : null);

// ---- Message templates: {name}, {name, plural, one {...} other {...}} with #, {name, select, a {...} other {...}} ----
const cache = new Map();
export function parseTemplate(source) {
  if (cache.has(source)) return cache.get(source);
  let i = 0;
  const fail = () => { throw new Error('template_syntax'); };
  // inPlural: '#' is the formatted count only inside a plural branch; elsewhere it is literal text (ICU behaviour).
  const seq = (nested, inPlural = false) => {
    const out = []; let buf = '';
    while (i < source.length) {
      const c = source[i];
      if (c === '{') { if (buf) { out.push(buf); buf = ''; } i += 1; out.push(arg()); }
      else if (c === '}') { if (!nested) fail(); if (buf) out.push(buf); return out; }
      else if (c === '#' && inPlural) { if (buf) { out.push(buf); buf = ''; } out.push({ hash: true }); i += 1; }
      else { buf += c; i += 1; }
    }
    if (nested) fail();
    if (buf) out.push(buf);
    return out;
  };
  const arg = () => {
    const close = source.indexOf('}', i), comma = source.indexOf(',', i);
    if (close < 0) fail();
    if (comma < 0 || comma > close) {
      const name = source.slice(i, close).trim(); if (!/^[a-z][A-Za-z0-9]*$/.test(name)) fail();
      i = close + 1; return { arg: name };
    }
    const name = source.slice(i, comma).trim(); if (!/^[a-z][A-Za-z0-9]*$/.test(name)) fail();
    i = comma + 1;
    const comma2 = source.indexOf(',', i); if (comma2 < 0) fail();
    const kind = source.slice(i, comma2).trim(); if (kind !== 'plural' && kind !== 'select') fail();
    i = comma2 + 1;
    const options = Object.create(null);
    for (;;) {
      while (/\s/.test(source[i] ?? '')) i += 1;
      if (source[i] === '}') { i += 1; break; }
      const open = source.indexOf('{', i); if (open < 0) fail();
      const selector = source.slice(i, open).trim(); if (!/^(=?[0-9]+|[A-Za-z_][A-Za-z0-9_]*)$/.test(selector) || Object.hasOwn(options, selector)) fail();
      i = open + 1; options[selector] = seq(true, kind === 'plural'); i += 1;
    }
    if (!options.other) fail();
    return { arg: name, kind, options };
  };
  const nodes = Object.freeze(seq(false));
  cache.set(source, nodes);
  return nodes;
}
// All literal text of a template, including every plural/select branch (placeholders removed): what a reader can see.
export function templateLiterals(source) {
  const parts = [];
  const walk = nodes => { for (const n of nodes) { if (typeof n === 'string') parts.push(n); else if (n.options) for (const o of Object.values(n.options)) walk(o); } };
  walk(parseTemplate(source));
  return parts.join(' ');
}
export function templateParams(source) {
  const names = new Set();
  const walk = nodes => { for (const n of nodes) if (typeof n === 'object' && n.arg) { names.add(n.arg); if (n.options) for (const o of Object.values(n.options)) walk(o); } };
  walk(parseTemplate(source));
  return names;
}

// ---- Catalog validation: release qualification for every key/profile/parameter contract (ch. 28) ----
// options.structuralOnly: only what the runtime needs to render safely (schema, profiles, defaults, every key present
// in every profile, template syntax and parameters). The shell uses this at load; a single bad entry is then handled
// by the per-key fallback instead of closing the interface. The full check (language rules too) gates CI release.
export function validateBundle(bundle, options = {}) {
  const structural = options.structuralOnly === true;
  const errors = [];
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) return ['bundle_not_object'];
  if (bundle.schema !== SCHEMA) errors.push('schema');
  if (typeof bundle.bundle_version !== 'string' || !bundle.bundle_version) errors.push('bundle_version');
  const profiles = Array.isArray(bundle.profiles) ? bundle.profiles : [];
  if (profiles.length !== 3 || profiles.some((p, n) => !p || p.id !== PROFILE_IDS[n] || p.name !== PROFILE_NAMES[p.id])) errors.push('profiles');
  for (const p of profiles) {
    // The document language is never Latin-script Bengali; 'en-bn' is not a BCP 47 locale. Digits are a separate setting.
    for (const field of ['lang', 'formatter']) {
      try { if (typeof p?.[field] !== 'string' || Intl.getCanonicalLocales(p[field]).length !== 1 || /en-bn/i.test(p[field]) || (field === 'lang' && /latn/i.test(p[field]))) errors.push('profile_' + field + ':' + p?.id); }
      catch { errors.push('profile_' + field + ':' + p?.id); }
    }
    if (p && !['latn', 'beng'].includes(p.numbering)) errors.push('profile_numbering:' + p?.id);
  }
  if (bundle.system_default !== null && !isProfileId(bundle.system_default)) errors.push('system_default');
  if (!Array.isArray(bundle.fallback) || !bundle.fallback.length || !bundle.fallback.every(isProfileId)) errors.push('fallback');
  const terms = bundle.terms && typeof bundle.terms === 'object' ? bundle.terms : {};
  for (const [id, term] of Object.entries(terms)) {
    if (!PROFILE_IDS.every(p => typeof term?.[p] === 'string' && term[p].length) || !Array.isArray(term.avoid_BN)) errors.push('term:' + id);
  }
  const avoid = Object.values(terms).flatMap(t => Array.isArray(t?.avoid_BN) ? t.avoid_BN : []);
  const messages = bundle.messages && typeof bundle.messages === 'object' ? bundle.messages : {};
  if (!Object.keys(messages).length) errors.push('messages');
  for (const [key, entry] of Object.entries(messages)) {
    if (!/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9_]+)*$/.test(key)) errors.push('key_format:' + key);
    if (!entry || !MESSAGE_TYPES.has(entry.type)) { if (!structural || !entry) errors.push('type:' + key); continue; }
    const declared = entry.params && typeof entry.params === 'object' ? entry.params : {};
    if (!Object.values(declared).every(t => PARAM_TYPES.has(t))) errors.push('param_type:' + key);
    for (const p of PROFILE_IDS) {
      const text = entry[p];
      if (typeof text !== 'string' || (!text.length && entry.empty !== true)) { if (!structural) errors.push('missing:' + p + ':' + key); continue; }
      let names;
      if (structural) continue; // per-key problems: the runtime falls back for that key only, visibly
      try { names = templateParams(text); } catch { errors.push('template:' + p + ':' + key); continue; }
      const want = Object.keys(declared);
      if (names.size !== want.length || !want.every(n => names.has(n))) errors.push('params:' + p + ':' + key);
      const literal = templateLiterals(text);
      if (ROMANIZED.test(literal)) errors.push('romanized:' + p + ':' + key);
      if (p === 'EN' && BENGALI.test(literal)) errors.push('bengali_in_en:' + key);
      if (p !== 'EN' && text.length && entry.script !== 'latin' && !BENGALI.test(literal)) {
        // Bengali and the explanations of Eng-Bng are written in Bengali script. Short Eng-Bng labels may equal English.
        if (p === 'BN' || !['label', 'heading', 'accessibility'].includes(entry.type)) errors.push('script:' + p + ':' + key);
      }
      if (p === 'BN' && avoid.some(word => literal.includes(word))) errors.push('avoided_term:' + key);
    }
    if (structural) continue;
    for (const id of Array.isArray(entry.terms) ? entry.terms : []) {
      const term = terms[id];
      if (!term) { errors.push('unknown_term:' + key + ':' + id); continue; }
      for (const p of PROFILE_IDS) {
        const text = String(entry[p] ?? ''), form = term[p];
        if (!(p === 'BN' ? text.includes(form) : text.toLowerCase().includes(form.toLowerCase()))) errors.push('term_use:' + p + ':' + key + ':' + id);
      }
    }
  }
  return errors;
}

// ---- Resolution ----
// options.onDiagnostic receives {code, key, profile, bundle_version} only: never parameters or user data.
export function createLanguage(bundle, profileId, options = {}) {
  if (!isProfileId(profileId)) throw new Error('profile');
  const profile = bundle.profiles.find(p => p.id === profileId);
  const report = typeof options.onDiagnostic === 'function' ? options.onDiagnostic : () => {};
  const numbers = new Intl.NumberFormat(profile.formatter, { maximumFractionDigits: 0, useGrouping: true, numberingSystem: profile.numbering });
  const plural = new Intl.PluralRules(profile.formatter);
  const render = (nodes, params, declared, hash) => nodes.map(node => {
    if (typeof node === 'string') return node;
    if (node.hash) return hash ?? '';
    const value = params?.[node.arg];
    const pick = k => Object.hasOwn(node.options, k) ? node.options[k] : undefined;
    if (node.kind === 'select') { const branch = pick(String(value)) ?? node.options.other; return render(branch, params, declared, hash); }
    if (node.kind === 'plural') {
      const n = Number(value); const formatted = Number.isFinite(n) ? numbers.format(n) : '';
      const branch = pick('=' + n) ?? pick(Number.isFinite(n) ? plural.select(n) : 'other') ?? node.options.other;
      return render(branch, params, declared, formatted);
    }
    if (declared[node.arg] === 'count') { const n = Number(value); return Number.isFinite(n) ? numbers.format(n) : ''; }
    // Text parameters are original values (names, identifiers, amounts, user reasons): inserted unchanged, never translated.
    return value === undefined || value === null ? '' : String(value);
  }).join('');
  const resolve = (key, params) => {
    const entry = bundle.messages[key];
    if (!entry) { report({ code: 'missing_key', key, profile: profileId, bundle_version: bundle.bundle_version }); return { text: SAFE_FAILURE[profileId].missing, profile: profileId, fallback: true, missing: true }; }
    const order = [profileId, ...bundle.fallback.filter(p => p !== profileId)];
    for (const p of order) {
      const text = entry[p];
      if (typeof text === 'string' && (text.length || entry.empty === true)) {
        let out;
        try { out = render(parseTemplate(text), params, entry.params ?? {}); }
        catch { report({ code: 'template', key, profile: p, bundle_version: bundle.bundle_version }); continue; }
        if (p !== profileId) report({ code: 'fallback', key, profile: profileId, bundle_version: bundle.bundle_version });
        return { text: out, profile: p, fallback: p !== profileId, missing: false };
      }
    }
    report({ code: 'missing_resource', key, profile: profileId, bundle_version: bundle.bundle_version });
    return { text: SAFE_FAILURE[profileId].missing, profile: profileId, fallback: true, missing: true };
  };
  return Object.freeze({
    profile: profileId, name: PROFILE_NAMES[profileId], lang: profile.lang, formatter: profile.formatter, bundleVersion: bundle.bundle_version,
    has: key => Object.hasOwn(bundle.messages, key),
    resolve,
    // Text from another profile carries a visible marker naming that profile (ch. 18); a missing key shows the safe text.
    t: (key, params) => { const r = resolve(key, params); return r.fallback && !r.missing ? r.text + ' [' + PROFILE_NAMES[r.profile] + ']' : r.text; },
    term: id => bundle.terms?.[id]?.[profileId] ?? null,
    formatCount: n => numbers.format(n),
  });
}

// Interface order for this release: explicit choice on this device (session/anonymous scope), then the signed release
// default. Persistent per-user assignment through locale.display is held until that existing API is admitted; nothing
// here claims a stored account preference. null means no valid default: the shell then shows the neutral chooser.
export function initialProfile(bundle, saved) {
  return normalizeProfileId(saved) ?? (isProfileId(bundle?.system_default) ? bundle.system_default : null);
}
