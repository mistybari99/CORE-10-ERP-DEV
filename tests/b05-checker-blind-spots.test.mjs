// Test lane (CLAUDE-DUET-mst, Center M-549; review N-118 SHOULD + NIT on merged PR #259, card B5-0 / issue #185).
// tests/b05-contracts.test.mjs reads migrations with regexes (its DESIGN guard and BUILT checker). N-118 asked for negative fixtures for
// forms it does not read, so a miss is visible instead of silently passing, and for a pin of the integrity case ids ("never renumber").
//   BS-01 more creation forms the DESIGN guard does see (LIKE, AS SELECT, PARTITION OF, INHERITS, a dollar-quoted EXECUTE body).
//   BS-02 the forms it does NOT see today, named exactly: EXECUTE of a variable or of format() over a variable that no ARRAY[...] feeds.
//         If the guard learns one, move it to BS-01; if a new blind spot is found, add it here.
//   BS-03 backstop for BS-02 on the real repo: no DO block runs such an unreadable EXECUTE while naming a B05 card's schema or table, so
//         the blind spot cannot hide an early B05 build.
//   BS-04 integrity case ids are stable: every id below (contracts.json at d61aafd, 21 Dec) still exists with the same H-21.5 item, and
//         every id says its item (<card>-INT-NN covers I-NN). New ids may be added; none is renumbered or removed.
// The checker is loaded in a child process run with --test-only, so its own 21 tests are not run a second time here (N-133 pattern).
// New test file only; no database; synthetic SQL only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';

const CHECKER=fileURLToPath(new URL('./b05-contracts.test.mjs',import.meta.url));
// Runs probe code against the checker's exports (bound as m) in a child process; returns the JSON the probe prints.
function probe(body){
  const code=`const m=await import(${JSON.stringify(pathToFileURL(CHECKER).href)});const out=await (async()=>{${body}})();`+
    `process.stdout.write('\\nPROBE:'+JSON.stringify(out)+'\\n');`;
  const text=execFileSync(process.execPath,['--test-only','--input-type=module','-e',code],{encoding:'utf8',timeout:60000,cwd:fileURLToPath(new URL('..',import.meta.url)),
    env:Object.fromEntries(Object.entries(process.env).filter(([k])=>k!=='NODE_TEST_CONTEXT'))});
  const line=text.split('\n').find(l=>l.startsWith('PROBE:'));
  assert.ok(line,'probe printed a result:\n'+text.slice(0,2000));
  return JSON.parse(line.slice(6));
}
// Shared probe prelude: the first DESIGN card that owns a table and a function, and a seen(sql) helper over one synthetic migration.
const PRELUDE=`
  const {designViolations,migrationStatements,memoryReader,loadContracts,diskReader}=m;
  const cards=loadContracts(diskReader).cards;
  const card=cards.find(c=>Object.keys(c.tables).length&&c.functions.length);
  const [t]=Object.keys(card.tables);const [s,b]=t.split('.');
  const seen=sql=>designViolations(card,migrationStatements(memoryReader({'migrations/900_x.sql':sql}))).length>0;`;

test('BS-01 the DESIGN guard sees LIKE, AS SELECT, PARTITION OF, INHERITS and a dollar-quoted EXECUTE body',()=>{
  const r=probe(PRELUDE+`
  const forms={
    like:\`CREATE TABLE \${t} (LIKE public.other INCLUDING ALL);\`,
    as_select:\`CREATE TABLE \${t} AS SELECT 1 AS id;\`,
    partition_of:\`CREATE TABLE \${t} PARTITION OF public.parent FOR VALUES IN (1);\`,
    inherits:\`CREATE TABLE \${t} () INHERITS (public.parent);\`,
    dollar_execute:\`DO $$ BEGIN EXECUTE $q$CREATE TABLE \${t} (id uuid)$q$; END $$;\`,
    quoted_in_execute:\`DO $body$ BEGIN EXECUTE 'create table "\${s}"."\${b}" (id uuid)'; END $body$;\`,
    array_fed_format:\`DO $$ DECLARE v text; BEGIN FOREACH v IN ARRAY ARRAY['\${b}'] LOOP EXECUTE format('CREATE TABLE \${s}.%I (id uuid)', v); END LOOP; END $$;\`,
  };
  return Object.fromEntries(Object.entries(forms).map(([k,v])=>[k,seen(v)]));`);
  const missed=Object.entries(r).filter(([,v])=>!v).map(([k])=>k);
  assert.deepEqual(missed,[],'creation forms the DESIGN guard did not see');
});

test('BS-02 known blind spots, named: EXECUTE of a variable, and format() over a variable no ARRAY[...] feeds',()=>{
  const r=probe(PRELUDE+`
  const forms={
    execute_variable_concat:\`DO $$ DECLARE v text := '\${t}'; BEGIN EXECUTE 'CREATE TABLE ' || v || ' (id uuid)'; END $$;\`,
    execute_format_variable:\`DO $$ DECLARE v text := '\${b}'; BEGIN EXECUTE format('CREATE TABLE \${s}.%I (id uuid)', v); END $$;\`,
  };
  return Object.fromEntries(Object.entries(forms).map(([k,v])=>[k,seen(v)]));`);
  // Each is MISSED today (seen=false). This is documented, not wanted: BS-03 keeps it from hiding a real early build.
  assert.deepEqual(r,{execute_variable_concat:false,execute_format_variable:false},
    'a blind spot changed: if the guard now sees one, move it to BS-01 and update README/N-118');
});

test('BS-03 backstop: no migration DO block runs an unreadable EXECUTE that names a B05 card schema or table',()=>{
  const r=probe(`
  const {migrationStatements,diskReader,loadContracts}=m;
  const cards=loadContracts(diskReader).cards;
  const names=new Set(),schemas=new Set();
  for(const c of cards){for(const t of Object.keys(c.tables)){const [s,b]=t.split('.');schemas.add(s);names.add(b);}
    for(const f of c.functions)names.add(f.split('.')[1]);}
  const hits=[];let checked=0;
  for(const st of migrationStatements(diskReader)){
    if(st.virtual||!/^do\\b/i.test(st.sql))continue;
    const sql=st.sql;
    for(const x of sql.matchAll(/\\bexecute\\s+(?!function\\b|procedure\\b)([\\s\\S]{0,400})/gi)){
      const a=x[1];checked++;
      // a literal, or literals joined by ||, up to the end of the statement: read by the checker
      if(/^'(?:[^']|'')*'(?:\\s*\\|\\|\\s*'(?:[^']|'')*')*\\s*(?:;|$|using\\b|into\\b)/i.test(a))continue;
      if(/^(\\$[A-Za-z_]*\\$)[\\s\\S]*?\\1\\s*(?:;|$|using\\b|into\\b)/i.test(a))continue;
      if(/^format\\s*\\(\\s*'(?:[^']|'')*'\\s*(?:,\\s*'(?:[^']|'')*'\\s*)*\\)/i.test(a))continue; // format over literals only
      if(/^format\\s*\\(/i.test(a)&&/\\barray\\s*\\[/i.test(sql.slice(0,x.index)))continue;     // format fed by an ARRAY[...] loop
      const low=sql.toLowerCase().replace(/--[^\\n]*/g,' ');
      const named=[...schemas].filter(s=>new RegExp('\\\\b'+s+'\\\\s*\\\\.').test(low))
        .concat([...names].filter(n=>new RegExp('\\\\b'+n+'\\\\b').test(low)));
      if(named.length)hits.push(st.file+': EXECUTE '+a.slice(0,60).replace(/\\s+/g,' ')+' names '+named.join(','));
    }
  }
  return {checked,hits};`);
  assert.ok(r.checked>0,'the scan saw EXECUTE statements in DO blocks');
  assert.deepEqual(r.hits,[],'unreadable EXECUTE next to a B05 name: the DESIGN guard cannot see what it creates');
});

// contracts.json integrity case ids at d61aafd (21 Dec), card -> NN of each <card>-INT-NN.
const PINNED={
  'B5-1':[2,3,7,10,11,12,13,15,16,17],
  'B5-2':[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18],
  'B5-3':[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18],
  'B5-4':[1,2,3,4,5,10,11,12,13,15,16,17,18],
};
test('BS-04 integrity case ids are stable: none renumbered or removed, and each id names its H-21.5 item',()=>{
  const cards=probe(`return m.loadContracts(m.diskReader).cards.map(c=>({card:c.card,cases:c.integrity_cases.map(x=>({id:x.id,item:x.item}))}));`);
  const byCard=new Map(cards.map(c=>[c.card,new Map(c.cases.map(x=>[x.id,x.item]))]));
  const nn=n=>String(n).padStart(2,'0');
  for(const [card,list] of Object.entries(PINNED)){
    const cases=byCard.get(card);assert.ok(cases,card+' still exists');
    for(const n of list)assert.equal(cases.get(`${card}-INT-${nn(n)}`),`I-${nn(n)}`,`${card}-INT-${nn(n)} kept with item I-${nn(n)}`);
  }
  for(const c of cards)for(const {id,item} of c.cases){
    const m=new RegExp('^'+c.card.replace(/[-]/g,'\\-')+'-INT-(\\d{2})$').exec(id);
    assert.ok(m,`${id}: id shape <card>-INT-NN`);
    assert.equal(item,'I-'+m[1],`${id}: covers I-${m[1]}`);
  }
});
