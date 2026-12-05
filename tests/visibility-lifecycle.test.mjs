import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Test the actual shipped module with deterministic DOM and transport doubles.
// The separate Chromium regression exercises this ordering with a real shell.
test('unsigned pending access check restarts on visibility restore and ignores the stale reply', async () => {
  const elements = new Map();
  const element = key => {
    if (!elements.has(key)) elements.set(key, Object.assign(new EventTarget(), {hidden:true, textContent:'', value:''}));
    return elements.get(key);
  };
  const document = Object.assign(new EventTarget(), {
    hidden:false, documentElement:{}, querySelector:key=>key.startsWith('meta[') ? null : element(key),
    querySelectorAll:()=>[], title:'',
  });
  const window = new EventTarget();
  const catalogs = JSON.parse(await readFile(new URL('../web/locales.json', import.meta.url), 'utf8'));
  const requests = [];
  const original = new Map();
  for (const [key, value] of Object.entries({document, window, localStorage:{getItem:()=>null},
    fetch:async (path, options)=> {
      if (path==='/locales.json') return {ok:true,json:async()=>catalogs};
      assert.equal(path,'/api/v1/session');
      assert.deepEqual(options.headers,{});
      return new Promise(resolve=>requests.push(resolve));
    }})) {
    original.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  }
  const failure = {ok:false,json:async()=>({code:'unavailable'})};
  const success = {ok:true,json:async()=>({authenticated:false,workspace:null,admitted_actions:[]})};
  const until=async predicate=>{
    for(let i=0;i<100;i++) { if(predicate()) return; await new Promise(resolve=>setImmediate(resolve)); }
    assert.ok(predicate(),'expected asynchronous state did not arrive');
  };
  const loaded=import('../web/shell.js');
  try {
    await until(()=>requests.length===1);
    assert.equal(element('#state').textContent,'Checking access…');
    document.hidden=true; document.dispatchEvent(new Event('visibilitychange'));
    document.hidden=false; document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(requests.length,2,'visibility restore must issue a fresh check even before sign-in');
    requests[1](success);
    await until(()=>element('#state').textContent==='No workspace available');
    assert.equal(element('#availability').hidden,true);
    requests[0](failure);
    await loaded;
    assert.equal(element('#state').textContent,'No workspace available');
    assert.equal(element('#availability').hidden,true);
    document.hidden=true; document.dispatchEvent(new Event('visibilitychange'));
    document.hidden=false; document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(requests.length,2,'a settled unsigned session needs no extra check');
  } finally {
    for(const resolve of requests) resolve(failure);
    await loaded;
    for(const [key,descriptor] of original) {
      if(descriptor) Object.defineProperty(globalThis,key,descriptor);
      else delete globalThis[key];
    }
  }
});
