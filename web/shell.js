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
}
let workspaceMount = null, workspaceSession = null;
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
  if (workspaceSession) workspaceMount.connect(workspaceSession);
};
(consoleMode ? import('./workspace.js') : import('./app-main.js')).then(mountFrontEnd)
  .catch(() => { /* screens unavailable: the section stays hidden */ });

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
    const inApp = stage==='signedIn' && workspaceCount > 0;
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
  const current = auth ? await auth.getSession() : null;
  const token = current?.data?.session?.access_token;
  if (!token) return { status: 401, body: null };
  const response = await fetch('/api/v1/approval-settings/' + op, { method: 'POST', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  let parsed = null;
  try { parsed = await response.json(); } catch { /* held */ }
  return { status: response.status, body: parsed };
}
// Same bearer rule for the workspace screens: read at call time, sent only to the same-origin workspace route.
async function postWorkspace(op, body, signal) {
  const current = auth ? await auth.getSession() : null;
  const token = current?.data?.session?.access_token;
  if (!token) return { status: 401, body: { code: 'unauthenticated' } };
  const response = await fetch('/api/v1/workspace/' + op, { signal, method: 'POST', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  let parsed = null;
  try { parsed = await response.json(); } catch { /* unavailable */ }
  return { status: response.status, body: parsed, date: response.headers.get('date') }; // the server clock, for 'start now'
}
async function checkAccess() {
  if (!lang) return; // neutral chooser: nothing is checked until a language is chosen
  const version = ++checkVersion;
  accessCheckPending = true;
  showAvailability = false;
  stage='loading'; render();
  try {
    const provider = document.querySelector('meta[name="core10-auth"]');
    if (provider && !auth) {
      const url = new URL(decodeURIComponent(provider.content), location.origin).href;
      auth = new globalThis.supabase.AuthClient({
        url, fetch: createProviderFetch(url), storageKey: 'core10.auth.' + url, persistSession: true,
        autoRefreshToken: false, detectSessionInUrl: false, flowType: 'pkce',
        headers: provider.dataset.key ? { apikey: provider.dataset.key } : {},
      });
      auth.onAuthStateChange(event => {
        if (event === 'SIGNED_OUT' && authActionPending) signOutDuringAction = true;
        if (event === 'SIGNED_OUT' && !authActionPending) {
          ++checkVersion;
          accessCheckPending = false;
          showAvailability = false;
          providerSignedIn = false;
          approvalSettings.connect(null); workspaceScreens.connect(null);
          stage = 'closed';
          render();
        }
      });
    }
    const current = auth ? await auth.getSession() : null;
    if (version !== checkVersion) return;
    if (current?.error) throw new Error('provider_unavailable');
    const token = current?.data.session?.access_token;
    providerSignedIn = Boolean(token);
    // This bearer belongs to the official client and is sent only to the local
    // session endpoint. A response without current server verification stays closed.
    const response=await fetch('/api/v1/session',{signal:deadline(),cache:'no-store',redirect:'error',
      headers: token ? { Authorization: 'Bearer ' + token } : {} });
    const session=await response.json();
    if (version !== checkVersion) return;
    if (!response.ok || typeof session?.authenticated !== 'boolean' || session.workspace !== null ||
        !Array.isArray(session.admitted_actions) || session.admitted_actions.length) throw new Error('unrecognized_session');
    showAvailability = session.authenticated && isHeldActivationStatus(session.availability);
    // Workspaces are listed by the server for this verified session and admit no action by themselves. The settings
    // route re-checks current authority on every call; a malformed list keeps the panel in local-check mode.
    const listed = session.authenticated && !showAvailability && isWorkspaceList(session.workspaces) && session.workspaces.length > 0;
    workspaceCount = listed && auth ? session.workspaces.length : 0;
    // In app mode the settings panel is hidden and must not read anything (review of #196, SHOULD 1); it stays in the console.
    approvalSettings.connect(consoleMode && listed && auth ? { workspaces: session.workspaces, post: postSettings } : null);
    workspaceScreens.connect(listed && auth ? { subject:current?.data?.session?.user?.id, workspaces: session.workspaces, post: postWorkspace } : null);
    stage=session.authenticated ? 'signedIn' : 'closed';
  } catch { if (version !== checkVersion) return; workspaceCount = 0; approvalSettings.connect(null); workspaceScreens.connect(null); stage='error'; }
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
retry.addEventListener('click',()=>catalogs ? checkAccess() : initialize());
// Navigation or a restored browser page must obtain a current disclosure.
window.addEventListener('pagehide',()=>{
  ++checkVersion;
  showAvailability = false;
  if (catalogs) render();
});
window.addEventListener('pageshow',event=>{ if (event.persisted && catalogs) void checkAccess(); });
// The app navigates by hash; a hash change fires popstate and must not re-run the access check (review of #196, MUST 1).
window.addEventListener('popstate',()=>{ if (catalogs && consoleMode) void checkAccess(); });
let refreshWhenVisible = false;
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) {
    // An unsigned initial request can also be invalidated by hiding the tab.
    // Recheck it on return even before a provider session exists.
    refreshWhenVisible = accessCheckPending || providerSignedIn || showAvailability;
    ++checkVersion;
    showAvailability = false;
    if (catalogs) render();
  } else if (refreshWhenVisible && catalogs) {
    refreshWhenVisible = false;
    void checkAccess();
  }
});
await initialize();
