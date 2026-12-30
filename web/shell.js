import { createProviderFetch } from './provider-fetch.js';
import { isHeldActivationStatus } from './availability.js';
import { mountApprovalSettings, isWorkspaceList } from './approval-settings.js';
import { createLanguage, validateBundle, initialProfile, normalizeProfileId, isProfileId, PROFILE_IDS, SAFE_FAILURE, STORAGE_KEY } from './language.js';

const approvalSettings = mountApprovalSettings(document.querySelector('#approval-settings'));
// Two front ends behind one sign-in (card S1, Center H-21.1, Owner E-117): the Owner's app (web/app-main.js, the default) and the
// old workspace console (web/workspace.js), which opens only in the hidden test mode /?console that the browser suites use.
// Without a page address (a test double of this module) the console mode is kept, as before. Each loads on its own: if the
// module cannot load, the access check and sign-in work exactly as before.
const consoleMode = !globalThis.location || new URLSearchParams(globalThis.location.search).has('console');
if (!consoleMode) {
  let theme;
  try { theme=localStorage.getItem('core10.theme'); } catch {}
  document.documentElement.dataset.theme=['light','dark'].includes(theme)?theme:'system';
  const night=globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  const sync=()=>document.documentElement.classList.toggle('ap-night',Boolean(night?.matches));
  sync();
  night?.addEventListener?.('change',sync);
  if (typeof ResizeObserver === 'function' && typeof MutationObserver === 'function') {
    trackPageBars(document.querySelector('body > header'), document.querySelector('#app'));
  }
}

// Keep Back below the actual (possibly wrapped) header. Long business and
// site names must scroll away if the two bars would occupy over half a screen.
function trackPageBars(header, app) {
  if (!header || !app) return;
  let bar, headerHeight = 0, barHeight = 0;
  const fit = () => bar?.classList.toggle('ap-scroll-title', headerHeight + barHeight > innerHeight / 2);
  const sizes = new ResizeObserver(entries => {
    for (const entry of entries) {
      const height = Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
      if (entry.target === header) {
        headerHeight = height;
        app.style.setProperty('--ap-header-height', height + 'px');
        header.classList.add('ap-measured');
      } else if (entry.target === bar) barHeight = height;
    }
    fit();
  });
  sizes.observe(header);
  // Only page replacements. List edits and the independent sheet bars are out of scope.
  new MutationObserver(() => {
    const next = app.querySelector(':scope > .ap-page > .ap-bar');
    if (bar === next) return;
    if (bar) sizes.unobserve(bar);
    bar = next;
    if (bar) sizes.observe(bar);
  }).observe(app, {childList:true});
  globalThis.addEventListener('resize',fit);
}
let workspaceMount = null, workspaceSession = null;
let appImportFailed = false;
// Start only public static resources once the server confirms a workspace.
// The app takes these promises on mount. Neither permissions nor API results are prefetched.
let earlyAssets;
const workspaceScreens = {
  connect(next) {
    workspaceSession = next;
    if (next && !consoleMode && !workspaceMount) {
      earlyAssets ??= staticAssets().catch(()=>null);
    }
    workspaceMount?.connect(next);
  },
  suspend() {
    workspaceSession=null;
    workspaceMount?.suspend();
  },
  setProfile(id) { return workspaceMount?.setProfile(id); },
};
// Public language assets only. Keep the JSON path for older browsers.
// A stalled bundle must leave the retry control reachable.
function deadline() {
  if (AbortSignal.timeout) return AbortSignal.timeout(20000);
  const controller=new AbortController();
  setTimeout(()=>controller.abort(),20000);
  return controller.signal;
}
async function unpack(payload) {
  const bytes=Uint8Array.from(atob(payload),c=>c.charCodeAt(0));
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).json();
}
async function staticAssets() {
  const signal=deadline();
  try {
    if (typeof DecompressionStream==='function') {
      const packed=await fetch('/app-text.js',{signal});
      if (packed.ok) {
        const text=await packed.text();
        const labels=text.match(/export default '([A-Za-z0-9+/=]+)';/);
        const layout=text.match(/export const layout='([A-Za-z0-9+/=]+)';/);
        if (labels && layout) return await Promise.all([unpack(labels[1]),unpack(layout[1])]);
      }
    }
  } catch (error) {
    if (signal.aborted) throw error;
  }
  // One fallback within the same deadline. Missing layouts leave lists readable.
  const get=async url=>{
    const res=await fetch(url,{signal,cache:'no-store'});
    if (!res.ok) throw Error('locale');
    return res.json();
  };
  return Promise.all([Promise.all([get('/app-locales.json'),get('/workspace-locales.json')]),
    get('/preview-registry.json').catch(()=>null)]);
}
const mountFrontEnd = m => {
  workspaceMount = consoleMode ? m.mountWorkspace(document.querySelector('#workspace'))
    : m.mountApp(document.querySelector('#app'), {
      staticAssets() {
        const pending=earlyAssets;
        earlyAssets=null;
        return pending ?? staticAssets();
      },
      recheck() {
        returning=true;
        previousSubject=workspaceSession?.subject;
        workspaceScreens.suspend();
        void checkAccess();
      },
      loadingText:()=>lang.t('loading'),
      languagePicker() {
        const picker = selector.cloneNode(true);
        picker.id = 'ap-form-language';
        picker.value = selector.value;
        picker.addEventListener('change',()=>{
          selector.value = picker.value;
          selector.dispatchEvent(new Event('change'));
        });
        return picker;
      },
      offline: () => globalThis.navigator?.onLine === false,
      support: ({tenant_id,scope_id},op,fields) => ['support-lifecycle','support-lifecycle-request','support-lifecycle-apply','vote'].includes(op)
        ? postSettings(op,{...fields,tenant_id,scope_id}) : Promise.resolve({status:0}),
      overview: ({tenant_id, scope_id}) => postSettings('overview', {tenant_id, scope_id}),
      signOut: () => document.querySelector('#sign-out')?.click() });
  if (profile) void workspaceMount.setProfile(profile);
  if (workspaceSession) {
    workspaceMount.connect(workspaceSession);
    if (!consoleMode) render();
  }
};
(consoleMode ? import('./workspace.js') : import('./app-main.js')).then(mountFrontEnd)
  .catch(() => {
    if (consoleMode || workspaceMount) return;
    appImportFailed = true;
    if (workspaceSession) render();
  });

const selector = document.querySelector('#language');
const retry = document.querySelector('#retry');
const status = document.querySelector('#state');
const signIn = document.querySelector('#sign-in');
const signOut = document.querySelector('#sign-out');
const availability = document.querySelector('#availability');
let showAvailability = false;
let checkVersion = 0;
// True while a user-initiated sign-in or sign-out is still running (including its own access check). Provider events from that
// action must not re-open the form or cancel its check midway; the action renders its own final state.
let authActionPending = false;
let signOutDuringAction = false; // a SIGNED_OUT seen during an action is re-checked when the action ends
let accessCheckPending = false;
let auth = null;
let providerSignedIn = false;
let workspaceCount = 0;
let stage = 'loading';
// Shared language context (web/language.js): one validated bundle, one active profile, one resolver for every component.
let catalogs = null;
let profile = null;
let lang = null;
// Diagnostics carry only resource key, profile and bundle version: never parameters or user data.
const diagnostic = event => { try { console.warn('core10.language', JSON.stringify(event)); } catch { /* diagnostics never block rendering */ } };
const readSaved = () => { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } };
const useProfile = id => { profile = id; lang = createLanguage(catalogs, id, { onDiagnostic: diagnostic }); };
async function initialize() {
  try {
    const response = await fetch('/locales.json',{signal:deadline()});
    if (!response.ok) throw new Error('locale_unavailable');
    const data = await response.json();
    // Release qualification also runs at load: a bundle missing any key/profile/parameter contract is not used.
    if (validateBundle(data, { structuralOnly: true }).length) throw new Error('locale_unavailable');
    catalogs = data;
    const first = initialProfile(catalogs, readSaved());
    selector.disabled=false;
    if (!first) {
      // No valid release default and no choice on this device: a language-neutral chooser, no assumed language.
      profile = null; lang = null; selector.selectedIndex = -1; retry.hidden = true;
      status.textContent = PROFILE_IDS.map(id => SAFE_FAILURE[id].choose).join(' · ');
      document.querySelector('#explanation').textContent = '';
      return;
    }
    useProfile(first);
    await checkAccess();
  } catch {
    catalogs=null; profile=null; lang=null;
    selector.disabled=true;
    // The bundle itself failed, so the built-in safe text is shown: in the choice on this device, else in all three.
    const saved = normalizeProfileId(readSaved());
    const pick = field => saved ? SAFE_FAILURE[saved][field] : PROFILE_IDS.map(id => SAFE_FAILURE[id][field]).join(' · ');
    status.textContent=pick('status');
    document.querySelector('#explanation').textContent=pick('detail');
    retry.textContent=pick('retry');
    retry.hidden=false;
  }
}
function render() {
  if (!lang) return;
  const t=lang.t;
  document.documentElement.lang=lang.lang;
  document.title='CORE 10 · '+t('heading');
  selector.value=profile;
  // Only page content: the provider <meta name="core10-auth"> in <head> also carries a data-key attribute (the public
  // publishable key), which is configuration, not a language resource key.
  for (const node of document.querySelectorAll('body [data-key]')) {
    const shown=lang.resolve(node.dataset.key);
    node.textContent=shown.text;
    // A fallback is visible and named, never silent (Owner Language System ch. 18).
    if (shown.fallback) { node.dataset.fallback=shown.profile; node.title=shown.missing ? shown.text : t('missingResource'); }
    else if (node.dataset && 'fallback' in node.dataset) { delete node.dataset.fallback; node.removeAttribute?.('title'); }
  }
  status.textContent=t(stage);
  // The summary agrees with what the server listed: workspaces below when there are any, otherwise the earlier no-workspace text.
  document.querySelector('#explanation').textContent = stage==='signedIn' && workspaceCount > 0
    ? t('signedInWorkspaces', { n: workspaceCount }) : t(stage+'Detail');
  signIn.hidden=!auth || providerSignedIn || stage==='loading' || authActionPending;
  signOut.hidden=!auth || !providerSignedIn || stage==='loading' || authActionPending;
  retry.hidden=stage!=='error' && stage!=='signedIn';
  retry.textContent=stage==='signedIn' ? t('recheck') : t('retry');
  // shown only once a language is resolved: no assumed-language placeholders. The app has its own pages: the console's settings
  // panel stays hidden there, and the access panel steps aside once the app has the signed-in session's workspaces.
  document.querySelector('#approval-settings').hidden=!consoleMode;
  if (!consoleMode) {
    // A verified workspace can arrive before the app. Keep recovery and
    // sign-out in the access panel until the mounted app takes over.
    const ready = stage==='signedIn' && workspaceCount > 0;
    const inApp = ready && workspaceMount !== null;
    if (ready && !inApp) {
      status.textContent = t(appImportFailed ? 'signedIn' : 'lcLoading');
      document.querySelector('#explanation').textContent = appImportFailed ? SAFE_FAILURE[profile].detail : '';
      retry.hidden = !appImportFailed;
      retry.textContent = t('retry');
    }
    for (const node of [document.querySelector('main > h1'), document.querySelector('section[aria-labelledby="access"]')]) if (node) node.hidden = inApp;
  }
  approvalSettings.render(lang);
  void workspaceScreens.setProfile(profile);
  availability.hidden = !showAvailability;
  document.querySelector('#availability-title').textContent = showAvailability ? t('activationHeld') : '';
  document.querySelector('#availability-reason').textContent = showAvailability ? t('activationReason') : '';
}
// The bearer is read at call time from the official client and sent only to the same-origin settings route.
async function postSettings(op, body) {
  const epoch=checkVersion;
  const current = auth ? await providerSession() : null;
  if (epoch!==checkVersion || (!consoleMode && !samePrincipal(current))) return {status:401,body:null};
  const token = current?.data?.session?.access_token;
  if (!token) return { status: 401, body: null };
  const response = await fetch('/api/v1/approval-settings/' + op, { method: 'POST', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  let parsed = null;
  try { parsed = await response.json(); } catch { /* held */ }
  if (epoch!==checkVersion) return {status:0,body:null};
  return { status: response.status, body: parsed };
}
// Same bearer rule for the workspace screens: read at call time, sent only to the same-origin workspace route.
async function postWorkspace(op, body, signal) {
  const epoch=checkVersion;
  const current = auth ? await providerSession() : null;
  if (epoch!==checkVersion || (!consoleMode && !samePrincipal(current))) return {status:401,body:null};
  const token = current?.data?.session?.access_token;
  if (!token) return { status: 401, body: { code: 'unauthenticated' } };
  const response = await fetch('/api/v1/workspace/' + op, { signal, method: 'POST', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  let parsed = null;
  try { parsed = await response.json(); } catch { /* unavailable */ }
  if (epoch===checkVersion && !consoleMode && workspaceSession?.renewed) {
    const last=await providerSession();
    if (epoch===checkVersion && (!samePrincipal(last) || last?.data?.session?.access_token!==token)) {
      ++checkVersion;
      workspaceScreens.connect(null);
      returning=true;
      stage='error';
      render();
    }
  }
  if (epoch!==checkVersion) return {status:0,body:null};
  return { status: response.status, body: parsed, date: response.headers.get('date') }; // the server clock, for 'start now'
}
// Bind every operation to the session actually checked, including the gap
// between awaiting the provider and sending a request.
// Back may recreate the document instead of restoring it from the page cache.
let refreshWhenVisible=false, previousSubject;
let returning=!consoleMode && globalThis.performance?.getEntriesByType?.('navigation')[0]?.type==='back_forward';
async function providerSession() {
  if (!auth) return null;
  let timer;
  try {
    return await Promise.race([auth.getSession(),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('provider timeout')),20000);
    })]);
  } finally { clearTimeout(timer); }
}
function samePrincipal(current) {
  return workspaceSession && !current?.error && workspaceSession.subject===current?.data?.session?.user?.id;
}
async function checkAccess() {
  if (!lang || refreshWhenVisible) return; // neutral chooser: nothing is checked until a language is chosen
  if (!consoleMode && document.hidden) {
    refreshWhenVisible=returning=true;
    previousSubject ??= workspaceSession?.subject;
    workspaceScreens.suspend();
    return;
  }
  const version = ++checkVersion;
  accessCheckPending = true;
  showAvailability = false;
  stage='loading'; render();
  try {
    if (returning && globalThis.navigator?.onLine===false) throw Error('offline');
    const provider = document.querySelector('meta[name="core10-auth"]');
    if (provider && !auth) {
      const url = new URL(decodeURIComponent(provider.content), location.origin).href;
      auth = new globalThis.supabase.AuthClient({
        url, fetch: createProviderFetch(url), storageKey: 'core10.auth.' + url, persistSession: true,
        autoRefreshToken: false, detectSessionInUrl: false, flowType: 'pkce',
        headers: provider.dataset.key ? { apikey: provider.dataset.key } : {},
      });
      auth.onAuthStateChange((event,next) => {
        if (!consoleMode && event==='SIGNED_IN' && workspaceSession && next?.user?.id!==workspaceSession.subject) {
          workspaceScreens.connect(null);
          returning=true;
          void checkAccess();
        }
        if (event === 'SIGNED_OUT' && authActionPending) signOutDuringAction = true;
        if (event === 'SIGNED_OUT' && !authActionPending) {
          ++checkVersion;
          accessCheckPending = false;
          showAvailability = false;
          providerSignedIn = false;
          returning=false;
          previousSubject=undefined;
          refreshWhenVisible=false;
          approvalSettings.connect(null); workspaceScreens.connect(null);
          stage = 'closed';
          render();
        }
      });
    }
    const current = auth ? await providerSession() : null;
    if (version !== checkVersion) return;
    if (current?.error) throw new Error('provider_unavailable');
    const token = current?.data.session?.access_token;
    providerSignedIn = Boolean(token);
    // This bearer belongs to the official client and is sent only to the local
    // session endpoint. A response without current server verification stays closed.
    const response=await fetch('/api/v1/session',{signal:deadline(),cache:'no-store',redirect:'error',
      headers: token ? { Authorization: 'Bearer ' + token } : {} });
    if (version !== checkVersion) return;
    if (returning && (response.status===401 || response.status===403)) workspaceScreens.connect(null);
    const session=await response.json();
    if (version !== checkVersion) return;
    if (returning && auth && session?.authenticated===true) {
      const latest=await providerSession();
      if (version!==checkVersion) return;
      if (latest?.error || !token || typeof current?.data?.session?.user?.id!=='string' || !current.data.session.user.id.trim() ||
          latest.data?.session?.user?.id!==current.data.session.user.id ||
          latest.data.session.access_token!==token ||
          (previousSubject && previousSubject!==current.data.session.user.id)) {
        workspaceScreens.connect(null);
        previousSubject=undefined;
        throw Error('changed session');
      }
    }
    if (version !== checkVersion) return;
    if (!response.ok || typeof session?.authenticated !== 'boolean' || session.workspace !== null ||
        !Array.isArray(session.admitted_actions) || session.admitted_actions.length) throw new Error('unrecognized_session');
    showAvailability = session.authenticated && isHeldActivationStatus(session.availability);
    // Workspaces are listed by the server for this verified session and admit no action by themselves. The settings
    // route re-checks current authority on every call; a malformed list keeps the panel in local-check mode.
    const listed = session.authenticated && !showAvailability && isWorkspaceList(session.workspaces) && session.workspaces.length > 0;
    if (returning && session.authenticated && !showAvailability && !isWorkspaceList(session.workspaces))
      throw Error('unrecognized membership');
    workspaceCount = listed && auth && token ? session.workspaces.length : 0;
    // In app mode the settings panel is hidden and must not read anything (review of #196, SHOULD 1); it stays in the console.
    approvalSettings.connect(consoleMode && listed && auth ? { workspaces: session.workspaces, post: postSettings } : null);
    workspaceScreens.connect(listed && auth && token ? {
      subject:current.data.session.user?.id, workspaces:session.workspaces, renewed:returning,
      post:(...args)=>version===checkVersion ? postWorkspace(...args) : Promise.resolve({status:401,body:null})
    } : null);
    returning=false;
    previousSubject=undefined;
    stage=session.authenticated ? 'signedIn' : 'closed';
  } catch {
    if (version !== checkVersion) return;
    workspaceCount=0;
    approvalSettings.connect(null);
    if (!returning) workspaceScreens.connect(null);
    stage='error';
  }
  finally { if (version === checkVersion) accessCheckPending = false; }
  render();
}
// Switching swaps only the resource/formatter context: no submit, retry, replay or new request for an effect. Field
// values, the chosen workspace and action, and any in-flight read stay as they are. The choice is kept on this device;
// persistent per-user assignment (locale.display) is held until that existing API is admitted.
selector.addEventListener('change',()=>{
  if (!catalogs || !isProfileId(selector.value)) return;
  const first = lang === null;
  useProfile(selector.value);
  try { localStorage.setItem(STORAGE_KEY,profile); } catch { /* Keep the current document usable. */ }
  // Translation never re-runs the access check (CR-MC04-LANGUAGE-MOBILE-STATE-EVIDENCE-01), not even on the held view:
  // the held disclosure and the panel are re-rendered in place. Only the very first choice (neutral chooser) starts it.
  if (first) void checkAccess();
  else render();
});
signIn.addEventListener('submit',async event=>{
  event.preventDefault();
  if (!auth || stage==='loading' || authActionPending) return;
  authActionPending = true;
  const email=signIn.elements.email.value;
  const password=signIn.elements.password.value;
  signIn.elements.password.value='';
  stage='loading'; render();
  try {
    const result=await auth.signInWithPassword({email,password});
    if (result.error) throw new Error('signin_failed');
    signIn.elements.email.value='';
    await checkAccess();
  } catch { stage='signinError'; }
  finally { authActionPending = false; if (signOutDuringAction) { signOutDuringAction = false; void checkAccess(); } else render(); }
});
signOut.addEventListener('click',async ()=>{
  if (!auth || stage==='loading' || authActionPending) return;
  authActionPending = true;
  workspaceScreens.connect(null);
  ++checkVersion;
  showAvailability=false;
  stage='loading'; render();
  try {
    const result=await auth.signOut({scope:'local'});
    if (result.error) throw new Error('signout_failed');
    providerSignedIn = false; approvalSettings.connect(null); workspaceScreens.connect(null);
    await checkAccess();
  } catch { stage='error'; }
  finally { authActionPending = false; if (signOutDuringAction) { signOutDuringAction = false; void checkAccess(); } else render(); }
});
retry.addEventListener('click',()=>{
  // A failed module import can stay rejected for this document. Only an
  // explicit retry starts a fresh document and its normal access check.
  if (appImportFailed && workspaceSession && stage==='signedIn' && !document.hidden) {
    retry.disabled = true;
    location.reload();
    return;
  }
  return catalogs ? checkAccess() : initialize();
});
// Both events can describe the same departure. Retire the view synchronously,
// then consume that departure once regardless of visibility/pageshow ordering.
function conceal() {
  if (refreshWhenVisible) return;
  refreshWhenVisible=accessCheckPending || providerSignedIn || showAvailability || !!workspaceSession;
  ++checkVersion;
  showAvailability=false;
  if (!consoleMode && refreshWhenVisible) {
    returning=true;
    previousSubject ??= workspaceSession?.subject;
    workspaceScreens.suspend();
    workspaceCount=0;
    stage='loading';
  }
  if (catalogs) render();
}
function returnToPage() {
  if (!refreshWhenVisible || document.hidden || !catalogs) return;
  refreshWhenVisible=false;
  void checkAccess();
}
window.addEventListener('pagehide',conceal);
window.addEventListener('pageshow',event=>{ if (event.persisted) returnToPage(); });
// A normal hash navigation never re-runs the session check.
window.addEventListener('popstate',()=>{ if (catalogs && consoleMode) void checkAccess(); });
document.addEventListener('visibilitychange',()=>document.hidden ? conceal() : returnToPage());
await initialize();
