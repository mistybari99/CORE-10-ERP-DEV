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
