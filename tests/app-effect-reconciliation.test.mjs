// Synthetic expectations for a clean single-site fixture, one currency and one stock account.
// Feed these helpers DB text numerics and the actual complete site reads after a form submit.
// They do not implement or enable an engine writer.
import assert from 'node:assert/strict';
import test from 'node:test';

function units(value, scale=8) {
  assert.equal(typeof value,'string');
  assert.match(value,/^\d+(?:\.\d+)?$/);
  const [whole,part='']=value.split('.');
  assert.match(part.slice(scale),/^0*$/,'inexact amount');
  return BigInt(whole+part.slice(0,scale).padEnd(scale,'0'));
}

// Compare each balanced document as a multiset of its two-sided line amounts.
// R2 masks document IDs. Compare trial balances separately by the displayed account label.
export function checkJournal(lines,journals,trial,scope) {
  for(const report of [journals,trial]){
    assert.equal(report.complete,true);
    assert.ok(Number.isFinite(Date.parse(report.as_of)));
    for(const r of [report,...report.rows]){
      assert.equal(r.business_id,scope.business_id);
      assert.equal(r.site_id,scope.site_id);
    }
    for(const r of report.rows)assert.equal(r.currency,scope.currency);
  }
  function documents(rows,key) {
    const docs=new Map();
    for(const r of rows){
      assert.ok(r[key]);
      const dr=units(r.debit),cr=units(r.credit);
      assert.notEqual(dr>0n,cr>0n);
      if(!docs.has(r[key]))docs.set(r[key],[]);
      assert.ok(r.account_label);
      docs.get(r[key]).push({label:r.account_label,net:dr-cr});
    }
    assert.ok(docs.size);
    return [...docs.values()].map(amounts=>{
      assert.ok(amounts.length>=2);
      assert.equal(amounts.reduce((a,b)=>a+b.net,0n),0n);
      return JSON.stringify(amounts.map(x=>JSON.stringify([x.label,String(x.net)])).sort());
    }).sort();
  }
  const seen=new Set();
  for(const line of lines){
    for(const k of ['tenant_id','business_id','site_id'])assert.equal(line[k],scope[k]);
    assert.ok(line.line_no!=null);
    const id=line.journal_id+'/'+line.line_no;
    assert.ok(!seen.has(id),'duplicate line');
    seen.add(id);
    for(const report of [journals,trial])assert.ok(Date.parse(line.posted_at)<=Date.parse(report.as_of));
  }
  assert.deepEqual(documents(journals.rows,'document_label'),documents(lines,'journal_id'));
  const sums=new Map();
  for(const r of lines){
    assert.ok(r.account_label);
    const total=sums.get(r.account_label)??[0n,0n];
    total[0]+=units(r.debit);
    total[1]+=units(r.credit);
    sums.set(r.account_label,total);
  }
  for(const r of trial.rows){
    assert.deepEqual(sums.get(r.account_label),[units(r.debit),units(r.credit)]);
    sums.delete(r.account_label);
  }
  assert.equal(sums.size,0);
}

// Exact cases only. Do not guess the future engine's rounding policy.
export function checkStock(events,quantity,value,expected) {
  assert.ok(expected.count>0 && events.length===expected.count,'missing or extra movement');
  let onHand=0n,cost=0n;
  const seen=new Set();
  for(const event of events){
    for(const k of ['tenant_id','business_id','site_id','item_id','uom_id']){
      assert.ok(expected[k]);
      assert.equal(event[k],expected[k]);
    }
    assert.ok(event.occurrence_id && event.movement_slot);
    const id=JSON.stringify([event.occurrence_id,event.movement_slot]);
    assert.ok(!seen.has(id),'duplicate movement');
    seen.add(id);
    const qty=units(event.qty,12);
    assert.ok(qty>0n);
    if(event.direction==='in'){
      onHand+=qty;
      cost+=units(event.value);
    }else{
      assert.equal(event.direction,'out');
      assert.ok(qty<=onHand,'negative stock');
      assert.equal(cost*qty%onHand,0n,'fixture needs rounding');
      const issued=cost*qty/onHand;
      assert.equal(units(event.value),issued);
      cost-=issued;
      onHand-=qty;
    }
  }
  assert.equal(units(quantity,12),onHand);
  assert.equal(units(value),cost);
}

test('E1 fixture catches line duplication, precision loss, leakage and mismatched trial balances',()=>{
  const scope={tenant_id:'T',business_id:'B',site_id:'S',currency:'BDT'};
  const amount='9007199254740993.00000001';
  const rows=['Assets','Capital'].map((account_label,i)=>({...scope,account_label,document_label:'Journal 1',
    debit:i?'0':amount,credit:i?amount:'0'}));
  const lines=rows.map((r,i)=>({...r,journal_id:'J',line_no:i+1,posted_at:'2026-01-01T00:00:00Z'}));
  const report={...scope,as_of:'2026-01-02T00:00:00Z',complete:true,rows};
  checkJournal(lines,report,report,scope);
  for(const change of [{tenant_id:'other'},{line_no:2},{debit:'9007199254740993.00000002'},{posted_at:'2027-01-01T00:00:00Z'}])
    assert.throws(()=>checkJournal([{...lines[0],...change},lines[1]],report,report,scope),assert.AssertionError);
  const swapped={...report,rows:rows.map((r,i)=>({...r,account_label:rows[1-i].account_label}))};
  assert.throws(()=>checkJournal(lines,swapped,swapped,scope),assert.AssertionError);
  assert.throws(()=>checkJournal(lines,report,{...report,rows:rows.slice(1)},scope),assert.AssertionError);
  assert.throws(()=>checkJournal(lines,{...report,complete:false},report,scope),assert.AssertionError);
});

test('E2 fixture values an issue at moving average and rejects duplicates and overselling',()=>{
  const scope={tenant_id:'T',business_id:'B',site_id:'S',item_id:'I',uom_id:'U'};
  const expected={...scope,count:3};
  const events=[['in','2.5','25'],['in','7.5','105'],['out','4','52']].map(([direction,qty,value],i)=>
    ({...scope,direction,qty,value,occurrence_id:'occ'+i,movement_slot:'stock'}));
  checkStock(events,'6.000000000000','78',expected);
  assert.throws(()=>checkStock([],'0','0',expected),/missing/);
  for(const k of Object.keys(scope))
    assert.throws(()=>checkStock([{...events[0],[k]:'other'},...events.slice(1)],'6','78',expected),assert.AssertionError);
  const four={...expected,count:4};
  assert.throws(()=>checkStock([...events,events[2]],'2','26',four),/duplicate movement/);
  const over={...events[2],occurrence_id:'extra',qty:'6.000000000001'};
  assert.throws(()=>checkStock([...events,over],'0','0',four),/negative stock/);
  assert.throws(()=>checkStock(events,'6','78.00000001',expected),assert.AssertionError);
  assert.throws(()=>checkStock([...events.slice(0,2),{...events[2],value:'56'}],'6','74',expected),assert.AssertionError);
});
