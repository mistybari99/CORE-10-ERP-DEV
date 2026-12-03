const selector = document.querySelector('#language');
const retry = document.querySelector('#retry');
const status = document.querySelector('#state');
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
  document.querySelector('#explanation').textContent=strings[stage+'Detail'];
  retry.hidden=stage!=='error' && stage!=='signedIn';
  retry.textContent=stage==='signedIn' ? strings.recheck : strings.retry;
}
async function checkAccess() {
  stage='loading'; render();
  try {
    const response=await fetch('/api/v1/session',{cache:'no-store'});
    const session=await response.json();
    if (!response.ok || typeof session?.authenticated !== 'boolean' || session.workspace !== null ||
        !Array.isArray(session.admitted_actions) || session.admitted_actions.length) throw new Error('unrecognized_session');
    stage=session.authenticated ? 'signedIn' : 'closed';
  } catch { stage='error'; }
  render();
}
selector.addEventListener('change',()=>{
  mode=selector.value;
  try { localStorage.setItem('core10.language',mode); } catch { /* Keep the current document usable. */ }
  render();
});
retry.addEventListener('click',()=>catalogs ? checkAccess() : initialize());
await initialize();
