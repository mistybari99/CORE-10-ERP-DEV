// Rebuild the source fingerprint independently from tracked input families.
// Coverage counts and unchanged dispatch targets cannot detect changed field rules.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';

test('coverage fingerprint includes every split operation source in stable order',()=>{
  const root=new URL('../',import.meta.url);
  const read=file=>readFileSync(new URL(file,root),'utf8');
  const files=dir=>readdirSync(new URL(dir,root)).sort().map(name=>dir+name);
  const modules=files('src/').filter(name=>name.startsWith('src/ops-')&&name.endsWith('.ts'));
  assert.ok(modules.includes('src/ops-spec.ts'));
  for(const [,name] of read('src/workspace-console-route.ts').matchAll(/from ['"]\.\/(ops-[^'"]+\.ts)['"]/g)){
    assert.ok(modules.includes('src/'+name),name);
  }
  const inputs=[...modules,'src/workspace-console-route.ts','src/workspace-console-postgres.ts',
    'web/workspace.js','web/workspace-locales.json',
    ...files('ui/tests/').filter(path=>path.endsWith('.mjs')||path.endsWith('.py')),
    'tests/ui-workspace-client.test.mjs','tests/ui-workspace-route.test.mjs',
    ...files('migrations/').filter(path=>/^migrations\/\d/.test(path)&&path.endsWith('.sql'))];
  const hash=createHash('sha256');
  for(const [index,file] of inputs.entries()){
    if(index)hash.update('\0');
    hash.update(file).update('\0').update(read(file));
  }
  const report=JSON.parse(read('ui/reports/COVERAGE.json'));
  assert.equal(report.inputs,inputs.length);
  assert.equal(report.source_sha256,hash.digest('hex'));
});
