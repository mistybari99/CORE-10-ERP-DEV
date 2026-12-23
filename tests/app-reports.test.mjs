import '../ui/tests/app_ledger.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {MENU,screenState,validReport} from '../web/app-main.js';

const business='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222';
const data = { business_id:business, site_id:site, site_label:'North', item_label:'Rice', unit:'kg',quantity:'20.500',
  account_label:'Cash', debit:'120.30',credit:'0',currency:'BDT',document_label:'Receipt 5',
  received_on:'2026-12-20',posted_on:'2026-12-20' };
const envelope = {as_of:'2026-12-20T16:50:30Z',complete:true,rows:[data]};
for(const [screen,op] of Object.entries({B18:'receipts',S07:'receipts',B22:'stock_on_hand',S06:'stock_on_hand',B42:'journals',B46:'trial_balance'})){
  test(screen+' only opens a supported read for the selected business and site',()=>{
    const route = screen.startsWith('S') ? {level:'s',business,site,screen} : {level:'b',business,screen};
    const row=MENU.find(x=>x.id===screen);
    const ops={[op]:{kind:'read',outcome:'SUPPORTED'}};
    assert.equal(screenState({ops},row),'LIVE');
    assert.equal(screenState({explore:{ops}},row),'BUILT');
    assert.equal(screenState({ops:{[op]:{kind:'command',outcome:'SUPPORTED'}}},row),'BUILT');
    assert.equal(screenState({ops:{[op]:{kind:'read',outcome:'HELD'}}},row),'BUILT');
    assert.ok(validReport(envelope,route,'tenant'));
    assert.ok(validReport({...envelope,rows:[],complete:false},route,'tenant'));
    assert.ok(!validReport({...envelope,as_of:'2026-02-30T16:50:30Z'},route,'tenant'));
    assert.ok(!validReport({...envelope,complete:undefined},route,'tenant'));
    for (const scope of [{tenant_id:'other'},{business_id:site},{site_id:business}])
      for (const rows of [[],[data]]) assert.equal(validReport({...envelope,...scope,rows},route,'tenant'),false);
    for (const change of [{business_id:site},{tenant_id:'other'}, {quantity:4,debit:3}, {quantity:'1e3',credit:'1e3'},
      ...(route.site ? [{site_id:business},{site_id:null}] : [])])
      assert.equal(validReport({...envelope,rows:[data,{...data,...change}]},route,'tenant'),false);
  });
}
