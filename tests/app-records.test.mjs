import test from 'node:test';
import assert from 'node:assert/strict';
import { partyRoleName, roleStatus, activeSuppliers, itemBarcodes, possiblyLimited, humanLabel, listRows, amountText, parseRoute, routeHash } from '../web/app-main.js';

test('S6 records stay in the selected collection and site', () => {
  const rows = [{ id: 'a', kind: 'SITE' }, { id: 'b', kind: 'LOCATION', parent_id: 'a' },
    { id: 'c', kind: 'LOCATION', parent_id: 'x' }, { kind: 'UNIT' }, { kind: 'CONVERSION' }];
  assert.deepEqual(listRows(rows, { op: 'hierarchy', site: 'a' }), rows.slice(0,2));
  assert.deepEqual(listRows(rows, { op: 'units' }), rows.slice(3));
  assert.deepEqual(listRows(rows, { op: 'items' }), []);
  const url = '#/b/11111111-1111-4111-8111-111111111111/items/B06/f/items/44444444-4444-4444-8444-444444444444';
  assert.equal(routeHash(parseRoute(url)), url);
});
test('S6 exact currency strings preserve lakh grouping and precision', () => {
  assert.equal(amountText('1200000.0045', 'BDT', true), '৳১২,০০,০০০.০০৪৫');
  assert.equal(amountText('1234567890123456.78', 'BDT', false), '৳1,23,45,67,89,01,23,456.78');
  assert.equal(amountText(null, 'BDT', true), null);
  assert.equal(amountText('35', null, true), null);
  assert.equal(amountText('0.00', 'BDT', false), '৳0.00');
});
test('S6 machine labels stay behind info even when they look like words', () => {
  for (const [op, kind, label] of [['hierarchy','LOCATION','WH-01'],['grant_places','SITE','Shop · S-1'],
    ['work_context','SITE','Shop · S-1'],['treasury','BUDGET','purpose.test'],['b04_books','CHART','chart.v1'],
    ['b04_books','ACCOUNT','Company · acc-1']]) assert.equal(humanLabel(op, { kind, label }), null);
  assert.equal(humanLabel('items', { kind:'ITEM', label:'Bread' }), 'Bread');
});

test('only warn at documented raw read bounds, before category filtering', () => {
  for (const [op, limit] of Object.entries({ lifecycle:200, configuration:500, profile:1000,
    duplicates:200, openings:200, parties:500, items:2000, units:2000, barcodes:2000, reviews:200, my_requests:200, grant_places:500 })) {
    assert.equal(possiblyLimited(op, Array(limit-1)), false);
    assert.equal(possiblyLimited(op, Array(limit)), true);
  }
  assert.equal(possiblyLimited('hierarchy', Array(2000)), false);
});

test('mixed lists apply each SQL bound only to the applicable row kind', () => {
  for (const [op, kind, cap] of [['staff','MEMBER',500], ['staff','GRANT',500],
    ['forms','CAPTURE',200], ['treasury','APPROVAL',200], ['b04_books','APPROVAL',200], ['hierarchy','EVIDENCE',200]]) {
    const rows = Array(cap-1).fill({ kind });
    rows.push({ kind: kind === 'MEMBER' ? 'GRANT' : 'MEMBER' });
    assert.equal(possiblyLimited(op, rows), false);
    rows.push({ kind });
    assert.equal(possiblyLimited(op, rows), true);
    if (op === 'hierarchy') assert.equal(possiblyLimited(op, rows, { business:'shop' }), false);
    assert.equal(possiblyLimited(op, rows, {}, kind), true);
    assert.equal(possiblyLimited(op, rows, {}, 'ANOTHER'), false);
  }
});

test('item lookup preserves leading zeroes and accepts only active numeric aliases for the same item', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const alias = { kind:'BARCODE', state:'ACTIVE', item_id:id, code:'001234567890123456789' };
  const codes = itemBarcodes([alias, alias, {...alias, code:'123', state:'INACTIVE'},
    {...alias, code:'internal_key'}, {...alias, code:123}, {...alias, item_id:null},
    {...alias, kind:'ITEM', code:'777'}, {...alias, code:'002'}]);
  assert.deepEqual([...codes.keys()], [id]);
  assert.deepEqual([...codes.get(id)], [alias.code, '002']);
});

test('unit rules keep current item and shared conversions separate and preserve exact factors', async () => {
  const { itemConversions } = await import('../web/app-main.js');
  const item = { id:'rice', base_uom_id:'pc' };
  const shared = { kind:'CONVERSION', item_id:null, from_uom_id:'box', to_uom_id:'pc',
    in_effect:true, numerator:'12', denominator:'1' };
  const special = {...shared, item_id:'rice', numerator:'123456789012345678.123456789012'};
  const rows = [shared, special, {...shared,item_id:'beans'}, {...shared,in_effect:false},
    {...shared,to_uom_id:'kg'}, {...shared,kind:'ITEM'}, {...shared,item_id:undefined}];
  assert.deepEqual(itemConversions(item, rows), [shared,special]);
  assert.deepEqual(itemConversions(item, [{...special,from_uom_id:'pc',to_uom_id:'pack'}]).length, 1);
});

test('only active current suppliers can be picked for purchasing', () => {
  const s = { id:'11111111-1111-4111-8111-111111111111', state:'ACTIVE', roles:['customer','supplier'] };
  assert.deepEqual(activeSuppliers([s, {...s,roles:['customer'],roles_ended:['supplier']},
    {...s,roles:[],roles_later:['supplier']}, {...s,state:'INACTIVE'}, {...s,id:null}, null]), [s]);
});

test('purchase quantity preserves the exact positive decimal contract in either script', async () => {
  const { validRequestQuantity } = await import('../web/app-main.js');
  for (const q of ['১','0.000000000001','১২.৫','9'.repeat(26)]) assert.equal(validRequestQuantity(q),true);
  for (const q of ['০','1.0','-2','01','১e২','9'.repeat(27),'0.0000000000001','']) assert.equal(validRequestQuantity(q),false);
});

test('purchase previews require goods and respect unit precision, including zero', async () => {
  const { requestGoods, validRequestQuantity } = await import('../web/app-main.js');
  const item = { kind:'ITEM', state:'ACTIVE', item_kind:'GOODS', base_uom_id:'u' };
  const unit = { kind:'UNIT', id:'u', unit_precision:0 };
  assert.deepEqual(requestGoods([item,unit,{...item,item_kind:'SERVICE'},{...item,state:'INACTIVE'}]), [{...item,precision:0}]);
  assert.equal(requestGoods([item])[0].precision,null);
  assert.equal(validRequestQuantity('12.5',0),false);
  assert.equal(validRequestQuantity('12.5',3),true);
  assert.equal(validRequestQuantity('১২.৫',null),false);
});

test('receipt quantities allow zero and respect base precision without floating point', async () => {
  const { validReceiptQuantity: valid } = await import('../web/app-main.js');
  for (const value of ['০', '12', '0.000000000001', '9'.repeat(26)+'.123456789012'])
    assert.equal(valid(value,12),true);
  assert.equal(valid('০.৫',0),false);
  assert.equal(valid('১২.৫০',2),true);
  for (const value of ['-1','1e2','', '9'.repeat(27), '1.1234567890123']) assert.equal(valid(value,12),false);
  assert.equal(valid('1',null),false);
});

test('receipt lot and calendar dates preserve identifiers and validate both digit scripts', async () => {
  const { validReceiptLot, validExpiry } = await import('../web/app-main.js');
  for (const code of ['','০০৭','B-01/03','a'.repeat(160)]) assert.equal(validReceiptLot(code),true);
  for (const code of ['A B','<x>','a'.repeat(161)]) assert.equal(validReceiptLot(code),false);
  for (const date of ['','২৯/০২/২০২৮','28/02/2100','29/02/2000']) assert.equal(validExpiry(date),true);
  for (const date of ['29/02/2100','৩১/০৪/২০২৬','01/13/2027','12/12/0000','2028-02-29','1/2']) assert.equal(validExpiry(date),false);
});

test('a capped evidence picker does not truncate the owner business list', () => {
  const site = {kind:'SITE'};
  const rows = listRows([site, ...Array(200).fill({kind:'EVIDENCE'})],{op:'hierarchy'});
  assert.deepEqual(rows,[site]);
  assert.equal(possiblyLimited('hierarchy',rows),false);
});

test('a past assignment is not current just because the last operation was to assign', () => {
  const expired = {kind:'ASSIGNMENT',operation:'ASSIGN',holds_role:false};
  assert.equal(roleStatus(expired),'ap.notInEffect');
  assert.equal(roleStatus({...expired,holds_role:true}),'ws.field.in_effect');
  assert.equal(roleStatus({...expired,holds_role:null}),null);
});

test('custom organization roles stay readable without showing underscore keys', () => {
  assert.equal(partyRoleName('delivery_partner'),'delivery partner');
  assert.equal(partyRoleName('carrier'),'carrier');
  assert.equal(partyRoleName('carrier_2'),'carrier 2');
  assert.equal(partyRoleName('invalid.42'),null);
});
