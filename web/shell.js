const selector = document.querySelector('#language');
const retry = document.querySelector('#retry');
const status = document.querySelector('#state');
let stage = 'loading';
const catalogs = await fetch('/locales.json').then(r => {
  if (!r.ok) throw new Error('locale_unavailable');
  return r.json();
});
let mode = 'en';
try {
  const saved = localStorage.getItem('core10.language');
  if (Object.hasOwn(catalogs,saved)) mode=saved;
} catch { /* A private browser can disable local storage. */ }
function render() {
  const strings=catalogs[mode];
  document.documentElement.lang=strings.lang;
  document.title='CORE 10 · '+strings.heading;
  selector.value=mode;
  for (const node of document.querySelectorAll('[data-key]')) node.textContent=strings[node.dataset.key];
  status.textContent=strings[stage];
  document.querySelector('#explanation').textContent=strings[stage+'Detail'];
  retry.hidden=stage!=='error';
  retry.textContent=strings.retry;
}
async function checkAccess() {
  stage='loading'; render();
  try {
    const response=await fetch('/api/v1/session',{cache:'no-store'});
    const session=await response.json();
    if (!response.ok || session.authenticated !== false || session.workspace !== null ||
        !Array.isArray(session.admitted_actions) || session.admitted_actions.length) throw new Error('unrecognized_session');
    stage='closed';
  } catch { stage='error'; }
  render();
}
selector.addEventListener('change',()=>{
  mode=selector.value;
  try { localStorage.setItem('core10.language',mode); } catch { /* Keep the current document usable. */ }
  render();
});
retry.addEventListener('click',checkAccess);
await checkAccess();
