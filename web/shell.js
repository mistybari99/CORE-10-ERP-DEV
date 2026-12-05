import { createProviderFetch } from './provider-fetch.js';
import { isHeldActivationStatus } from './availability.js';
import { mountApprovalSettings, isWorkspaceList } from './approval-settings.js';

const approvalSettings = mountApprovalSettings(document.querySelector('#approval-settings'));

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
let catalogs = null;
let mode = 'en';
async function initialize() {
  try {
    const response = await fetch('/locales.json');
    if (!response.ok) throw new Error('locale_unavailable');
    const data = await response.json();
    for (const id of ['en','bn','en-bn']) {
      if (!data[id] || typeof data[id].heading !== 'string') throw new Error('locale_unavailable');
    }
    catalogs = data;
    try {
      const saved = localStorage.getItem('core10.language');
      if (Object.hasOwn(catalogs,saved)) mode=saved;
    } catch { /* Language selection still works for this document. */ }
    selector.disabled=false;
    await checkAccess();
  } catch {
    catalogs=null;
    selector.disabled=true;
    status.textContent='Language resources unavailable';
    document.querySelector('#explanation').textContent='Try again to load the workspace.';
    retry.textContent='Try again';
    retry.hidden=false;
  }
}
function render() {
  const strings=catalogs[mode];
  document.documentElement.lang=strings.lang;
  document.title='CORE 10 · '+strings.heading;
  selector.value=mode;
  for (const node of document.querySelectorAll('[data-key]')) node.textContent=strings[node.dataset.key];
  status.textContent=strings[stage];
  // The summary agrees with what the server listed: workspaces below when there are any, otherwise the earlier no-workspace text.
  document.querySelector('#explanation').textContent = stage==='signedIn' && workspaceCount > 0
    ? strings.signedInWorkspaces.replace('{n}', String(workspaceCount)) : strings[stage+'Detail'];
  signIn.hidden=!auth || providerSignedIn || stage==='loading' || authActionPending;
  signOut.hidden=!auth || !providerSignedIn || stage==='loading' || authActionPending;
  retry.hidden=stage!=='error' && stage!=='signedIn';
  retry.textContent=stage==='signedIn' ? strings.recheck : strings.retry;
  approvalSettings.render(strings);
  availability.hidden = !showAvailability;
  document.querySelector('#availability-title').textContent = showAvailability ? strings.activationHeld : '';
  document.querySelector('#availability-reason').textContent = showAvailability ? strings.activationReason : '';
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
async function checkAccess() {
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
          approvalSettings.connect(null);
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
    const response=await fetch('/api/v1/session',{cache:'no-store',redirect:'error',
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
    approvalSettings.connect(listed && auth ? { workspaces: session.workspaces, post: postSettings } : null);
    stage=session.authenticated ? 'signedIn' : 'closed';
  } catch { if (version !== checkVersion) return; workspaceCount = 0; approvalSettings.connect(null); stage='error'; }
  finally { if (version === checkVersion) accessCheckPending = false; }
  render();
}
selector.addEventListener('change',()=>{
  mode=selector.value;
  try { localStorage.setItem('core10.language',mode); } catch { /* Keep the current document usable. */ }
  if (showAvailability) void checkAccess();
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
    providerSignedIn = false; approvalSettings.connect(null);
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
window.addEventListener('popstate',()=>{ if (catalogs) void checkAccess(); });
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
