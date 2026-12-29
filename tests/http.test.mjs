import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.ts';
test('public shell, closed server routes and private cache policy',async t=>{
  const server=createApp(); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const session=await fetch(base+'/api/v1/session');
  assert.equal(session.headers.get('Cache-Control'),'no-store');
  assert.deepEqual(await session.json(),{authenticated:false,workspace:null,admitted_actions:[]});
  for(const path of ['/api/v1/commands','/api/v1/receipts/123','/central','/business','/staff']){
    const res=await fetch(base+path,{method:path.endsWith('commands')?'POST':'GET',headers:{'x-tenant-id':'fixture','x-role':'owner'}});
    assert.equal(res.status,403,path);assert.deepEqual((await res.json()).effect_refs,[]);
  }
  assert.equal((await fetch(base+'/not-a-route')).status,404);
  const home=await fetch(base+'/');assert.match(await home.text(),/<html/);
  assert.match(home.headers.get('Content-Security-Policy'),/default-src 'self'/);
});

test('scope test adapters and forwarded identity headers cannot create an ERP session', async t => {
  const scopeBackend = {
    verifySubject: async () => 'synthetic-subject',
    resolveRootMembership: async () => null,
    hasRegisteredSession: async () => true,
  };
  const server = createApp(scopeBackend);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/session', {
    headers: { Authorization: 'Bearer synthetic-test', 'X-Authenticated-User': 'synthetic-subject', 'X-Role': 'Owner' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { authenticated: false, workspace: null, admitted_actions: [] });
});

import {request} from 'node:http';
import {gunzipSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync} from 'node:crypto';

const assets = ['styles.css','app.css','shell.js','provider-fetch.js','availability.js','language.js',
  'approval-settings.js','auth-client.js','locales.json','app-text.js','app-main.js','app-actions.js'];

async function staticClient(t, extras, setup) {
  const key = generateKeyPairSync('ec',{namedCurve:'P-256'}).publicKey.export({format:'jwk'});
  const server = createApp({trust:{issuer:'http://127.0.0.1/auth/v1',audience:'authenticated',
    algorithm:'ES256',publicKeys:{keys:[key]}},auth:{},browserAuth:{url:'/auth/v1'}},extras);
  if (setup) server.prependListener('request',setup);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return (path, coding, method='GET', headers={})=>new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port:server.address().port,path,method,
      headers:{...(coding===undefined?{}:{'Accept-Encoding':coding}),...headers}},res=>{
      const chunks=[];
      res.on('data',b=>chunks.push(b)).on('error',reject).on('end',()=>resolve({
        status:res.statusCode,h:res.headers,body:Buffer.concat(chunks)}));
    });
    req.on('error',reject).end();
  });
}

test('K228 fixed public representations round trip twice, including HEAD',async t=>{
  const get=await staticClient(t);
  let total=0;
  for (const name of assets) {
    const file=name==='auth-client.js'?'node_modules/@supabase/supabase-js/dist/umd/supabase.js':'web/'+name;
    const raw=readFileSync(new URL('../'+file,import.meta.url));
    total+=raw.length;
    const path='/'+name;
    const base=await get(path,'identity');
    assert.deepEqual(base.body,raw);
    for (const coding of ['gzip','identity','gzip','identity']) {
      const {status,h,body}=await get(path,coding);
      assert.equal(status,200);
      assert.equal(h['content-encoding'],coding==='gzip'?'gzip':undefined);
      assert.equal(h.vary,'Accept-Encoding');
      assert.equal(h['cache-control'],'no-store');
      assert.equal(h['x-content-type-options'],'nosniff');
      assert.match(h['content-security-policy'],/frame-ancestors 'none'/);
      assert.equal(h['content-type'],base.h['content-type']);
      assert.equal(+h['content-length'],body.length);
      assert.deepEqual(coding==='gzip'?gunzipSync(body):body,raw);
      const head=await get(path,coding,'HEAD');
      assert.equal(head.status,200);assert.equal(head.body.length,0);
      for(const k of ['content-encoding','content-length','content-type','vary','cache-control','content-security-policy'])
        assert.equal(head.h[k],h[k],path+' '+k);
    }
  }
  assert.equal(total,1004399);
});

test('K228 explicit exclusions, priority, malformed inputs and non-variant routes',async t=>{
  const get=await staticClient(t);
  for (const [coding,expected] of [
    [undefined,'identity'],['','identity'],['br','identity'],[' GZip ; Q=1.000 ,br','gzip'],
    ['*','gzip'],['gzip;q=0,*;q=1','identity'],['*;q=0, gzip;q=0.1','gzip'],
    ['gzip;q=0.2, identity;q=0.6','identity'],['gzip;q=0.8,identity;q=0.3','gzip'],
    ['gzip;q=0, gzip','identity'],['gzip;q=1.01, *','identity'],['gzip;q=.7','identity'],
    ['*;q=0',406],['br,identity;q=0',406],['gzip;q=0,*;q=0',406],['identity;q=0,gzip','gzip']
  ]) {
    const r=await get('/styles.css',coding);
    assert.equal(r.status,expected===406?406:200,String(coding));
    if(expected===406)assert.equal(r.body.length,0);
    else assert.equal(r.h['content-encoding']??'identity',expected);
  }
  for(const headers of [{Cookie:'synthetic=1'},{Authorization:'Bearer fixture'},{Range:'bytes=0-5'}])
    assert.equal((await get('/styles.css','gzip','GET',headers)).h['content-encoding'],undefined);
  for(const path of ['/','/workspace.js','/workspace-locales.json','/api/v1/session','/missing','/central/x','/auth/v1']) {
    const a=await get(path,'identity'),b=await get(path,'gzip, identity;q=0');
    assert.equal(b.status,a.status);assert.deepEqual(b.body,a.body);
    assert.equal(b.h['content-encoding'],undefined);assert.equal(b.h.vary,undefined);
  }
  const bad=await get('/app.css','gzip','POST');
  assert.equal(bad.status,405);assert.equal(bad.h['content-encoding'],undefined);
});

test('K228 bounded fallback and Vary merging without double encoding',async t=>{
  const large=Buffer.alloc(512*1024+1);
  const get=await staticClient(t,{readResource:async()=>large},(req,res)=>{
    res.setHeader('Vary',req.url==='/app.css'?'*':'Origin');
  });
  const plain=await get('/styles.css','gzip');
  assert.equal(plain.h.vary,'Origin, Accept-Encoding');assert.deepEqual(plain.body,large);
  assert.equal((await get('/app.css','gzip')).h.vary,'*');
  assert.equal((await get('/styles.css','gzip,identity;q=0')).status,406);
  const encoded=await staticClient(t,undefined,(_,res)=>res.setHeader('Content-Encoding','br'));
  assert.equal((await encoded('/styles.css','gzip')).h['content-encoding'],'br');
});

test('K228 worker representation failure does not leak an unacceptable identity body',async t=>{
  const get=await staticClient(t,undefined,(_,res)=>{
    res.staticGzip=()=>{throw new Error('missing representation');};
    res.setHeader('Vary','Origin, accept-encoding');
  });
  const a=await get('/app.css','gzip');
  assert.equal(a.status,200);
  assert.equal(a.h['content-encoding'],undefined);
  assert.equal(a.h.vary,'Origin, accept-encoding');
  assert.deepEqual(a.body,readFileSync(new URL('../web/app.css',import.meta.url)));
  for (const method of ['GET','HEAD']) {
    const b=await get('/app.css','gzip,identity;q=0',method);
    assert.equal(b.status,406);assert.equal(b.body.length,0);
    assert.equal(b.h['content-encoding'],undefined);
  }
});

test('N603 identity-only requests honor refusals without falling through to gzip',async t=>{
  const get=await staticClient(t);
  for(const headers of [{Cookie:'synthetic=1'},{Authorization:'Bearer fixture'},{Range:'bytes=0-5'}]){
    for(const method of ['GET','HEAD']){
      for(const coding of ['gzip, identity;q=0','*;q=0','gzip, IDENTITY;q=0.000, *;q=1']){
        const r=await get('/styles.css',coding,method,headers);
        assert.equal(r.status,406);
        assert.equal(r.body.length,0);
        assert.equal(r.h['content-length'],'0');
        assert.equal(r.h['content-encoding'],undefined);
        assert.equal(r.h.vary,'Accept-Encoding');
        assert.equal(r.h['cache-control'],'no-store');
        assert.equal(r.h['x-content-type-options'],'nosniff');
        assert.match(r.h['content-security-policy'],/frame-ancestors 'none'/);
      }
      const ok=await get('/styles.css','*;q=0, identity;q=1, gzip',method,headers);
      assert.equal(ok.status,200);
      assert.equal(ok.h['content-encoding'],undefined);
      assert.deepEqual(ok.body,method==='GET'?readFileSync(new URL('../web/styles.css',import.meta.url)):Buffer.alloc(0));
    }
  }
});

test('N603 static representation uses the original client offer ahead of normalized encoding',async t=>{
  for (const offer of ['', 'identity', 'gzip;q=0, *;q=1', 'gzip,identity;q=0', '*;q=0']) {
    const get=await staticClient(t,undefined,(_,res)=>{res.clientEncoding=offer;});
    for(const method of ['GET','HEAD']){
      const r=await get('/app-main.js','br, gzip',method,{'Client-Accept-Encoding':'gzip'});
      const gzip=offer==='gzip,identity;q=0', refused=offer==='*;q=0';
      assert.equal(r.status,refused?406:200);
      assert.equal(r.h['content-encoding'],gzip?'gzip':undefined);
      const raw=readFileSync(new URL('../web/app-main.js',import.meta.url));
      if (!gzip) assert.equal(+r.h['content-length'],refused?0:raw.length);
      if (method==='HEAD'||refused) assert.equal(r.body.length,0);
      else assert.deepEqual(gzip?gunzipSync(r.body):r.body,raw);
    }
  }
});
