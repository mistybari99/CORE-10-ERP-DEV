// B32: drive the real sales view, cache and sendAttempt, with isolated synthetic replies.
import test from 'node:test';
import assert from 'node:assert/strict';
import {salesPage} from '../web/app-sales.js';

const op='prepare_price_list';
const save='ap.sale.saveList', retry='ap.sale.sendAgain';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const item=item_id=>({item_id,item_label:item_id,units:[{uom_id:'pcs',usual:true,unit:'pcs'}]});
const line=(item_id,unit_price)=>({item_id,uom_id:'pcs',unit_price});
function fixture() {
  const setup={complete:true,business_id:'shop',price_scope_id:'scope',currency:'BDT',
    as_of:'2026-12-28T02:00:00Z',shown:'list',items:['A','B','C'].map(item),items_more:0,
    lists:[{price_rule_id:'list',state:'IN_FORCE',revision:1,line_count:3}],lines:[line('A','10'),line('B','20'),line('C','30')].map(x=>({...x,unit:'pcs',item_label:x.item_id}))};
  const sent=[], effects=new Map();
  let tree,signal=new AbortController(),lose=false;
  function el(tag,props,...children) {
    return {tag,...props,children,replaceChildren(...nodes){ this.children=nodes; },append(node){ this.children.push(node); }};
  }
  const id=x=>x;
  const ctx={el,cache:new Map(),attempts:new Map(),options:{},ws:{tenant_id:'T',scope_id:'scope'},
    r:{op,business:'shop'},catalog:{ops:{[op]:{kind:'command',outcome:'SUPPORTED'}},screens:{sales_setup:{ops:[op]}}},
    t:id,has:()=>true,num:String,displayName:id,unitName:id,code:id,latinDigits:id,money:id,stamp:id,
    current:()=>!signal.signal.aborted,draw:()=>{ tree=salesPage({...ctx,signal:signal.signal}); },
    asOfRow:(_,onclick)=>el('button',{text:'ap.again',onclick}),
    read:async(_,name)=>{ assert.equal(name,'sales_setup');return structuredClone(setup); },
    post:async(name,body)=>{
      assert.equal(name,op);
      sent.push(structuredClone(body));
      const replay=effects.has(body.idempotency_key);
      effects.set(body.idempotency_key,body.input);
      if (lose) { lose=false; throw Error('response dropped'); }
      return {status:200,body:{status:replay?'REPLAYED':'COMMITTED',receipt:{price_rule_id:'saved'}}};
    }};
  function find(key,nodes=tree) {
    for (const node of nodes.flat(Infinity)) {
      if (node===key) return {text:key};
      if (!node || typeof node!=='object') continue;
      if (node.id===key || node.text===key) return node;
      const child=find(key,node.children ?? []);
      if (child) return child;
    }
  }
  async function visit(site) {
    signal.abort();
    signal=new AbortController();
    ctx.r={...ctx.r,site};
    ctx.draw();
    await tick();
  }
  async function tap(word) {
    const button=find(word);
    assert.ok(button?.onclick,word);
    button.onclick();
    await tick();
  }
  function fill(value) {
    find('price-A-pcs').oninput({target:{value,selectionStart:value.length,setSelectionRange(){}}});
  }
  async function edit() { await visit(); await tap('ap.sale.newList'); fill('12'); }
  return {visit,edit,tap,find,fill,setup,sent,effects,drop:()=>{lose=true;}};
}

test('complete replacement keeps the other prices and ignores repeated submit',async()=>{
  const f=fixture();
  await f.edit();
  await f.visit();
  assert.equal(f.find('price-A-pcs').value,'12');
  const click=f.find(save).onclick;
  click(); click(); await tick(); click(); await tick();
  assert.equal(f.sent.length,1);
  assert.deepEqual(f.sent[0].input,{scope_id:'scope',expected_revision:1,lines:[line('A','12'),line('B','20'),line('C','30')]});
  assert.ok(f.find('ap.sale.prepared'));
});

for (const [name,change] of Object.entries({
  'second editor changed revision':s=>{s.lists[0].revision=2;},
  'different list at same revision':s=>{s.shown=s.lists[0].price_rule_id='other';},
  'price changed at same revision':s=>{s.lines[1].unit_price='25';},
  'different business':s=>{s.business_id='other';},
  'different price scope':s=>{s.price_scope_id='other';},
  'priced item moved beyond picker':s=>{s.items[2]=item('D');s.items_more=1;},
  'missing priced unit':s=>{s.items[2].units=[];},
  'incomplete source lines':s=>{s.lines.pop();},
  'duplicate source pair':s=>{s.lines[2]=s.lines[0];},
  'untrusted list count':s=>{delete s.lists[0].line_count;},
  'missing scope':s=>{delete s.price_scope_id;},
  'partial read':s=>{s.complete=false;}
})) test('fresh read blocks '+name+' without a write',async()=>{
  const f=fixture();
  await f.edit();
  change(f.setup);
  const before=structuredClone(f.setup);
  await f.tap(save);
  assert.equal(f.sent.length,0);
  assert.deepEqual(f.setup,before);
  assert.ok(!f.find(save));
});

test('return to a revised list cannot retag the retained edits',async()=>{
  const f=fixture();
  await f.edit();
  f.setup.lists[0].revision=2;
  await f.visit();
  assert.ok(f.find('ap.sale.no.price'));
  assert.ok(!f.find(save));
  assert.equal(f.sent.length,0);
});
test('site switch isolates the draft and a temporarily hidden price survives refresh',async()=>{
  const f=fixture();
  await f.edit();
  await f.visit('other');
  assert.ok(!f.find('price-A-pcs'));
  f.setup.items.pop(); f.setup.items_more=1;
  await f.visit();
  assert.ok(!f.find(save));
  f.setup.items.push(item('C')); f.setup.items_more=0;
  await f.tap('ap.again');
  assert.equal(f.find('price-A-pcs').value,'12');
  assert.equal(f.find('price-C-pcs').value,'30');
  assert.equal(f.sent.length,0);
});
test('a cleared existing price cannot silently disappear',async()=>{
  const f=fixture();
  await f.edit(); f.fill('');
  await f.tap(save);
  assert.equal(f.sent.length,0);
});
test('lost reply requires an explicit retry with identical payload and key',async()=>{
  const f=fixture();
  await f.edit(); f.drop(); await f.tap(save);
  await f.visit();
  assert.equal(f.sent.length,1);
  assert.ok(!f.find(save));
  await f.tap(retry);
  assert.equal(f.sent.length,2);
  assert.deepEqual(f.sent[1],f.sent[0]);
  assert.equal(f.effects.size,1);
  assert.ok(f.find('ap.sale.prepared'));
});
test('changed prices after lost reply block the retry too',async()=>{
  const f=fixture();
  await f.edit(); f.drop(); await f.tap(save);
  f.setup.lists[0].revision++;
  await f.tap(retry);
  assert.equal(f.sent.length,1);
  assert.ok(f.find('ap.sale.no.price'));
});

test('explicit comparison carries only intentional edits and requires another Save',async()=>{
  const f=fixture();
  await f.edit();
  f.setup.lines[1].unit_price='45';
  f.setup.lists[0].revision=2;
  f.setup.lists[0].price_rule_id=f.setup.shown='new';
  await f.visit();
  assert.ok(!f.find(save));
  await f.tap('ap.sale.newList');
  assert.equal(f.sent.length,0);
  assert.equal(f.find('price-A-pcs').value,'12');
  assert.equal(f.find('price-B-pcs').value,'45');
  await f.tap(save);
  assert.equal(f.sent[0].input.expected_revision,2);
  assert.deepEqual(f.sent[0].input.lines,[line('A','12'),line('B','45'),line('C','30')]);
});

test('a conflicting lost reply permits inspection after navigation, never a new write',async()=>{
  const f=fixture();
  await f.edit(); f.drop(); await f.tap(save);
  f.setup.lists[0].revision=2;
  f.setup.lines[0].unit_price='57';
  await f.tap(retry);
  assert.ok(f.find('57 / pcs'));
  await f.visit();
  await f.tap('ap.again');
  assert.ok(f.find('57 / pcs'));
  for (const key of [retry,save,'ap.sale.publish','ap.sale.newList']) assert.ok(!f.find(key),key);
  assert.equal(f.sent.length,1);
});

test('inspect while an untouched product is missing, then compare without losing edits',async()=>{
  const f=fixture();
  await f.edit();
  f.setup.lists[0].revision=2;
  f.setup.items.pop(); f.setup.items_more=1;
  await f.visit(); await f.tap('ap.back');
  assert.ok(f.find('30 / pcs'));
  assert.ok(!f.find(save));
  f.setup.items.push(item('C')); f.setup.items_more=0;
  await f.tap('ap.again'); await f.tap('ap.sale.newList');
  assert.equal(f.find('price-A-pcs').value,'12');
  assert.equal(f.sent.length,0);
});

test('truncated headers and a first list without authoritative items fail closed', async()=>{
  const f=fixture();
  await f.edit();
  for (let i=1;i<200;i++) f.setup.lists.push({price_rule_id:'draft-'+i,state:'DRAFT',revision:null});
  await f.tap(save);
  assert.equal(f.sent.length,0);
  assert.ok(!f.find(save));
  const empty=fixture();
  Object.assign(empty.setup,{lists:[],shown:null,lines:null,items_more:3});
  await empty.visit(); await empty.tap('ap.sale.firstList');
  assert.ok(empty.find('ap.sale.no.price'));
  assert.ok(!empty.find(save));
  assert.equal(empty.sent.length,0);
});
