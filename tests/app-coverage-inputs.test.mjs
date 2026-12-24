// Rebuild the source fingerprint independently from tracked input families.
// Coverage counts and unchanged dispatch targets cannot detect changed field rules.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';

test('coverage fingerprint includes every source the console loads, in stable order',()=>{
  const root=new URL('../',import.meta.url);
  const read=file=>readFileSync(new URL(file,root),'utf8');
  const files=dir=>readdirSync(new URL(dir,root)).sort().map(name=>dir+name);
  const modules=files('src/').filter(name=>name.startsWith('src/ops-')&&name.endsWith('.ts'));
  assert.ok(modules.includes('src/ops-spec.ts'));
  const inputs=[...modules,'src/workspace-console-route.ts','src/workspace-console-postgres.ts','src/contract.ts','src/subject-assertion.ts',
    'web/workspace.js','web/workspace-locales.json',
    ...files('ui/tests/').filter(path=>path.endsWith('.mjs')||path.endsWith('.py')),
    'tests/ui-workspace-client.test.mjs','tests/ui-workspace-route.test.mjs',
    ...files('migrations/').filter(path=>/^migrations\/\d/.test(path)&&path.endsWith('.sql'))];
  // followed from the console's own imports, not from file names: contract.ts decides what every uuid field accepts
  const loaded=new Set(),next=['src/workspace-console-route.ts','src/workspace-console-postgres.ts'];
  for(const file of next){
    if(loaded.has(file))continue;
    loaded.add(file);
    for(const [,name] of read(file).matchAll(/from ['"]\.\/([^'"]+\.ts)['"]/g))next.push('src/'+name);
  }
  assert.ok(loaded.has('src/contract.ts')&&loaded.has('src/ops-master.ts'));
  assert.deepEqual([...loaded].filter(file=>!inputs.includes(file)),[],'loaded by the console but not fingerprinted');
  const hash=createHash('sha256');
  for(const [index,file] of inputs.entries()){
    if(index)hash.update('\0');
    hash.update(file).update('\0').update(read(file));
  }
  const report=JSON.parse(read('ui/reports/COVERAGE.json'));
  assert.equal(report.inputs,inputs.length);
  assert.equal(report.source_sha256,hash.digest('hex'));
});

// While every operation sat in one literal, a repeated key did not compile. Across spread modules the last one would win silently, with its own
// hold reason or field rules. So each operation is defined once, and only in the route itself or in a fingerprinted ops- module.
test('every console operation is defined exactly once, in the route or in one ops module',async()=>{
  const root=new URL('../',import.meta.url);
  const route=readFileSync(new URL('src/workspace-console-route.ts',root),'utf8');
  const literal=/export const CONSOLE_OPS\b[^{]*\{([\s\S]*?)\n\}\);/.exec(route)?.[1];
  assert.ok(literal,'the CONSOLE_OPS literal');
  const owners=new Map(),defined=new Map();
  const own=(op,where)=>owners.set(op,[...(owners.get(op)??[]),where]);
  for(const [,op] of literal.matchAll(/^\s*([a-z][a-z0-9_]*)\s*:/gm))own(op,'route');
  const spread=[...literal.matchAll(/\.\.\.([A-Z][A-Z0-9_]*)/g)].map(match=>match[1]);
  const imported=new Map([...route.matchAll(/import \{([^}]+)\} from '\.\/([^']+)'/g)]
    .flatMap(([,names,file])=>names.split(',').map(name=>[name.trim(),file])));
  for(const name of spread){
    const file=imported.get(name);
    assert.match(file??'',/^ops-[a-z0-9-]+\.ts$/,name+' comes from a fingerprinted ops- module');
    for(const [op,spec] of Object.entries((await import(new URL('src/'+file,root)))[name])){own(op,file);defined.set(op,spec);}
  }
  assert.deepEqual([...owners].filter(([,where])=>where.length!==1),[],'an operation defined more than once');
  const {CONSOLE_OPS}=await import(new URL('src/workspace-console-route.ts',root));
  assert.deepEqual([...owners.keys()].sort(),Object.keys(CONSOLE_OPS).sort());
  // however an override is written, what the console serves is the module's own definition
  assert.deepEqual([...defined].filter(([op,spec])=>CONSOLE_OPS[op]!==spec).map(([op])=>op),[],'an operation overridden outside its module');
});
