import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.ts';
test('a request above its size limit is answered 413, and only the evidence and count commands may send more', async t => {
  const {request} = await import('node:http');
  const workspaceConsole = {visibility:'BUILT', built:async()=>new Set(), builtFor:async()=>new Set(), read:async()=>assert.fail('read'), command:async()=>assert.fail('command')};
  const server = createApp(undefined, {workspaceConsole}); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  // size: bytes of the whole body. chunked: no Content-Length, so only the bytes that arrive tell the size.
  const send = (op, size, chunked) => new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify({x: 'a'.repeat(size - 8)})); assert.equal(body.length, size);
    const req = request({port: server.address().port, method: 'POST', path: '/api/v1/' + op, agent: false,
      headers: {'content-type': 'application/json', ...(chunked ? {} : {'content-length': size})}}, res => {
      let text = ''; res.on('data', c => { text += c; }); res.on('end', () => resolve([res.statusCode, JSON.parse(text).code])); });
    req.on('error', reject); for (let i = 0; i < size; i += 16384) req.write(body.subarray(i, i + 16384)); req.end();
  });
  const K = 1024, tooLarge = [413, 'request_too_large'], reached = [401, 'unauthenticated'];   // 401: the body was accepted and the route itself answered
  for (const chunked of [false, true]) {
    for (const [op, limit] of [['workspace/status', 64*K], ['workspace/register_party', 64*K], ['workspace/b04_record_count', 256*K]]) {
      assert.deepEqual(await send(op, limit, chunked), reached, op); assert.deepEqual(await send(op, limit + 1, chunked), tooLarge, op); }
    for (const op of ['register_opening_source_evidence', 'register_rule_definition_evidence']) {
      assert.match(String((await send('workspace/' + op, Math.ceil(K*K / 3) * 4 + 4*K, chunked))[0]), /^40[13]$/, op + ': a document of 1 MB reaches the route');
      assert.deepEqual(await send('workspace/' + op, 1536*K + 1, chunked), tooLarge, op); }
    assert.deepEqual(await send('workspace/status', 3000*K, chunked), tooLarge, 'the answer arrives even when far more is being sent');
  }
});
