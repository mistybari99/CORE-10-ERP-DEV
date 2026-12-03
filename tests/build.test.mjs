import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('clean independent build outputs have identical manifests and executable JS imports',async t=>{
  const base=await mkdtemp(join(tmpdir(),'core10-build-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  for(const dir of ['first','second']) execFileSync('node',['tools/build.mjs',join(base,dir)],{stdio:'pipe'});
  const m=async dir=>JSON.parse(await readFile(join(base,dir,'manifest.json'),'utf8'));
  assert.deepEqual(await m('first'),await m('second'));
  const {createApp}=await import(join(base,'first','src','server.js'));
  const server=createApp();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/');
  assert.equal(response.status,200);
  assert.match(await response.text(),/Workspace/);
});
