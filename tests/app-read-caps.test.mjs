// Test lane (CLAUDE-DUET-mst, Center M-549; review N-105 SHOULD on merged PRs #225/#227).
// web/app-main.js possiblyLimited() says "there may be more" when a read comes back full. Its caps (listLimits, kindLimits) are a hand
// copy of the SQL LIMITs in the api.ui_* reads. This test finds every cap the app uses (by probing possiblyLimited, so no cap number is copied
// here by hand) and checks it against the NEWEST migration that defines the api.* function serving that op (OP_FUNCTIONS):
//   RC-01 every whole-list cap equals the driving (largest) LIMIT of that function body, so a later migration that changes it fails here;
//   RC-02 every per-kind cap is a LIMIT in that function body;
//   RC-03 the reverse: a read op whose newest function has a LIMIT above 1 has an app cap, or is listed below as known-uncapped with its
//         reason. RC-03 covers the read ops of d61aafd (RC03_OPS); per-kind caps are probed for the row kinds in KINDS only.
// New test file only; it reads migrations/ and the app module, and starts no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {possiblyLimited} from '../web/app-main.js';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';
import {OP_FUNCTIONS} from '../src/workspace-console-postgres.ts';

const DIR=new URL('../migrations/',import.meta.url);
const FILES=readdirSync(DIR).filter(f=>/^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort();
const SQL=new Map(FILES.map(f=>[f,readFileSync(new URL(f,DIR),'utf8')]));
const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

// The body of the newest CREATE [OR REPLACE] FUNCTION <name>( ... ) AS $tag$ ... $tag$ in the chain, with the file it came from.
function newestBody(name){
  let found=null;
  for(const f of FILES){
    const text=SQL.get(f),head=new RegExp('CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+'+esc(name)+'\\s*\\(','gi');
    let m;
    while((m=head.exec(text))){
      const open=/AS\s+(\$[A-Za-z0-9_]*\$)/g;open.lastIndex=m.index;
      const o=open.exec(text);assert.ok(o,`${f}: ${name} has a dollar-quoted body`);
      // the body must belong to this head: no statement end and no BEGIN ATOMIC body in between (review SHOULD 1)
      const between=text.slice(m.index,o.index);
      assert.ok(!between.includes(';')&&!/BEGIN\s+ATOMIC/i.test(between),`${f}: ${name} body is not a dollar-quoted body of its own; extend newestBody`);
      const start=o.index+o[0].length,end=text.indexOf(o[1],start);
      assert.ok(end>start,`${f}: ${name} body is closed`);
      found={file:f,body:text.slice(start,end)};
    }
  }
  return found;
}
// LIMIT values written as plain numbers, comments removed (a LIMIT in a comment is not a limit).
const limits=body=>[...body.replace(/--[^\n]*/g,'').matchAll(/\bLIMIT\s+(\d+)\b/gi)].map(x=>Number(x[1]));

const rows=(n,kind)=>Array.from({length:n},()=>kind?{kind}:{});
// The smallest n at which possiblyLimited says "full", up to 100000; null when it never does.
function capOf(op,kind){
  const hi0=100000;if(!possiblyLimited(op,rows(hi0,kind)))return null;
  let lo=0,hi=hi0;
  while(hi-lo>1){const mid=(lo+hi)>>1;if(possiblyLimited(op,rows(mid,kind)))hi=mid;else lo=mid;}
  return hi;
}
const READ_OPS=Object.keys(CONSOLE_OPS).filter(op=>CONSOLE_OPS[op].kind==='read'&&Array.isArray(OP_FUNCTIONS[op]));
// Row kinds the api.ui_* reads return in mixed lists (070, 071, 074, 101, 102 and 067). Probed for every read op.
const KINDS=['MEMBER','GRANT','CAPTURE','APPROVAL','EVIDENCE','BUSINESS','ENTITY','SITE','ITEM','CREDIT','FORM','REQUEST','PARTY','UNIT','BARCODE'];
// Reads whose function has a LIMIT but which the app does not cap, each with its reason. Add here, never silently; remove a line when the
// app gains the cap (RC-01/RC-02 then check it; a stale line here is not detected).
const KNOWN_UNCAPPED=new Map([
  // Finding RC-F1 (this test, 21 Dec): 109 api.ui_grant_places returns at most 500 PLACE rows; app-main.js lists grant_places in LIST_READS
  // and app-actions.js uses it as the place picker, but possiblyLimited() has no cap for it, so a tenant with more than 500 places gets a
  // silently short picker. Fix belongs to the app lane (add grant_places: 500 to listLimits), not to this test.
  ['grant_places','RC-F1: SQL LIMIT 500 (109), no app cap yet'],
]);

const listCaps=new Map(READ_OPS.map(op=>[op,capOf(op,null)]).filter(([,c])=>c!==null));
const kindCaps=new Map(READ_OPS.map(op=>[op,Object.fromEntries(KINDS.map(k=>[k,listCaps.has(op)?null:capOf(op,k)]).filter(([,c])=>c!==null))])
  .filter(([,c])=>Object.keys(c).length));

test('RC-00 the probe finds the caps the app uses (sanity: both kinds of cap exist)',()=>{
  assert.ok(listCaps.size>=5,'whole-list caps found: '+[...listCaps.keys()]);
  assert.ok(kindCaps.size>=3,'per-kind caps found: '+[...kindCaps.keys()]);
  for(const op of [...listCaps.keys(),...kindCaps.keys()])assert.ok(OP_FUNCTIONS[op].length>=1,op);
});

// The driving LIMIT: the largest one above 1 (LIMIT 1 is a per-row look-up, not a list cap).
const driving=body=>Math.max(0,...limits(body).filter(n=>n>1));

test('RC-01 every whole-list cap of the app equals the driving LIMIT of the newest SQL read that serves the op',()=>{
  for(const [op,cap] of listCaps){
    for(const fn of OP_FUNCTIONS[op]){
      const d=newestBody(fn);assert.ok(d,`${op}: ${fn} is defined in migrations/`);
      assert.equal(driving(d.body),cap,`${op}: app cap ${cap} but the largest LIMIT of ${fn} in ${d.file} is ${driving(d.body)}`);
      assert.ok(possiblyLimited(op,rows(cap))&&!possiblyLimited(op,rows(cap-1)),op);
    }
  }
});

test('RC-02 every per-kind cap of the app is a LIMIT of the newest SQL read that serves the op',()=>{
  for(const [op,caps] of kindCaps){
    for(const fn of OP_FUNCTIONS[op]){
      const d=newestBody(fn);assert.ok(d,`${op}: ${fn} is defined in migrations/`);
      const l=new Set(limits(d.body));
      for(const [kind,cap] of Object.entries(caps))
        assert.ok(l.has(cap),`${op} ${kind}: app cap ${cap} is not a LIMIT of ${fn} in ${d.file} (LIMITs: ${[...l]})`);
    }
  }
});

// RC-03 covers the read ops on the default branch when this test was written (d61aafd, 21 Dec). A read added later by its own PR is not
// held to it here, so this test blocks no running work; the PR that adds the read's app cap can add the op to this list.
const RC03_OPS=['status','my_authority','staff','grant_places','support','lifecycle','resource','configuration','resolve_effective_configuration','profile','parties','items',
  'units','barcodes','forms','duplicates','openings','reviews','roles','devices','work_context','my_requests','hierarchy','treasury','b04_books'];

test('RC-03 a read whose newest SQL has a LIMIT above 1 is capped in the app, or named as known-uncapped with its reason',()=>{
  const missing=[];
  for(const op of RC03_OPS.filter(op=>READ_OPS.includes(op))){
    if(listCaps.has(op)||kindCaps.has(op)||KNOWN_UNCAPPED.has(op))continue;
    for(const fn of OP_FUNCTIONS[op]){
      const d=newestBody(fn);if(!d)continue;
      if(driving(d.body)>1)missing.push(`${op}: ${fn} in ${d.file} has LIMIT ${driving(d.body)}`);
    }
  }
  assert.deepEqual(missing,[],'a capped read the app never warns about');
});
