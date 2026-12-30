// Slice 1 (Center H-21.32): opening stock (B12), account roles (O23), purchase order (B17), goods receipt (B18, S07), stock movements and
// their reversal (B30), supplier bills, payables and payments (B19, B21, B41). The browser part runs the real app against a scripted server.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {approvalLimit,orderTotal,refusalText,roleAccounts,validNoteNumber,validPrice} from '../web/app-buying.js';
import {deskOps,deskReady,placeOps,placeScope,stepOps} from '../web/app-actions.js';
import {APP_REPORTS,MENU,moveSource,operationCapability,screenOps,taskOps,validReport} from '../web/app-main.js';

test('The total a person approves is exact, and the asked limit is never below it',()=>{
  const line=(qty,unit_price)=>({qty,unit_price});
  assert.equal(orderTotal([line('1.5','10.25'),line('2','3')]),'21.375');
  assert.equal(orderTotal([line('0.1','0.2'),line('0.1','0.1')]),'0.03');
  assert.equal(orderTotal([line('99999999999999999999','99999999999999999999')]),'9999999999999999999800000000000000000001');
  assert.equal(orderTotal([line('0.000000000001','0.00000001')]),null,'finer than can be reckoned exactly');
  for (const bad of [[],[line('','1')],[line('0','1')],[line('1','0')],[line('1e3','1')]]) assert.equal(orderTotal(bad),null);
  assert.equal(approvalLimit('21.375'),'21.375');
  assert.equal(approvalLimit('21.3750001'),'21.375001');
  for (const [value,ok] of [['1',true],['0.00000001',true],['0',false],['0.0',false],['01',false],['1.123456789',false],['-1',false],['',false]]) assert.equal(validPrice(value),ok,value);
  for (const [value,ok] of [['DN-1',true],['A/2026:7',true],['two words',false],['',false],['চালান',false]]) assert.equal(validNoteNumber(value),ok,value);
});
test('Every refusal a page can meet has its own words, and an unknown one is still explained',()=>{
  assert.equal(refusalText('RECEIPT_ABOVE_ORDER_HELD'),'ap.no.above');
  for (const [reason,word] of [['RECEIPT_BEFORE_COUNT_HELD','counted'],['STOCK_BEFORE_COUNT_HELD','beforeCount'],['STOCK_BACKDATED_HELD','earlierMonth'],['approval_reviewer_no_longer_authorized','voterLeft'],
    ['receipt_lot_required','lotNeeded'],['receipt_lot_other_expiry','lotDate'],['receipt_lot_expired','lotExpired']]) assert.equal(refusalText(reason),'ap.no.'+word);
  assert.equal(refusalText('OPENING_METHOD_NOT_REGISTERED'),'ap.no.method');
  assert.equal(refusalText('something_new'),'ap.no.other');
  assert.equal(refusalText('something_new',key=>key==='ws.reason.something_new'),'ws.reason.something_new');
});
test('A role offers accounts of its own kind only, and never one that serves another balance',()=>{
  const accounts=[['a','ASSET'],['b','ASSET'],['c','EXPENSE'],['d','INCOME'],['e','LIABILITY']].map(([account_id,account_kind])=>({account_id,account_kind}));
  const ids=(role,rows=[])=>roleAccounts(role,accounts,rows).map(x=>x.account_id);
  assert.deepEqual(ids('INVENTORY'),['a','b']);
  assert.deepEqual(ids('CASH_OVER_SHORT'),['c','d']);
  assert.deepEqual(ids('SUPPLIER_ADVANCE',[{role_key:'INVENTORY',account_id:'a',next:{account_id:'b'}}]),[]);
  assert.deepEqual(ids('INVENTORY',[{role_key:'INVENTORY',account_id:'a'}]),['a','b']);
  assert.deepEqual(ids('STOCK_WASTE',[{role_key:'COST_OF_GOODS',account_id:'c'}]),['c'],'expense roles may share');
});
test('A place is used only when the server lists it, and a scoped command says that the page has to be opened',()=>{
  const rows=[{kind:'PLACE',scope_kind:'BUSINESS',scope_id:'1',site_id:null},{kind:'PLACE',scope_kind:'SITE',scope_id:'2',site_id:'s'},{kind:'PLACE',scope_kind:'LOCATION',scope_id:'3',site_id:'s'}];
  assert.equal(placeScope(rows,'SITE','s'),'2');
  assert.equal(placeScope(rows,'SITE','other'),null);
  const ws={tenant_id:'t',scope_id:'r'},marker={tenant_id:'t',scope_id:'r',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false};
  const op='b04_record_receipt_evidence',action='RecordReceiptEvidence';
  const catalog={ops:{[op]:{kind:'command',outcome:'SUPPORTED',action}},screens:{x:{ops:[op]}}};
  const ctx={ws,marker,registry:{operations:{[op]:{action,fields:[]}}},authority:{rows:[{action_key:action,allowed:false}],now:()=>0}};
  assert.ok(placeOps.includes(op));
  assert.equal(operationCapability(catalog,op,ctx),'OPEN');
  assert.equal(operationCapability(catalog,op,{...ctx,offline:true}),'BUILT_HELD');
  assert.equal(operationCapability(catalog,op,{...ctx,marker:{...marker,production_allowed:true}}),'BUILT_HELD');
});
test('A step inside a page is not a task of its own, and a page opens only with the lists it reads',()=>{
  const ops=Object.fromEntries(Object.keys(deskOps).map(op=>[op,{kind:'command',outcome:'SUPPORTED',action:'AuthorizePurchase'}]));
  const b17=MENU.find(x=>x.id==='B17');
  for (const op of stepOps) assert.ok(!taskOps({ops},b17).includes(op),op);
  assert.ok(screenOps({ops},b17).includes('request_purchase_approval'),'the screen still reaches the step');
  assert.ok(taskOps({ops},b17).includes('b04_authorize_purchase'));
  const read={kind:'read',outcome:'SUPPORTED'};
  assert.equal(deskReady({ops:{}},'b04_authorize_purchase'),false);
  assert.equal(deskReady({ops:{purchase_orders:read}},'b04_authorize_purchase'),true);
  assert.equal(deskReady({ops:{opening_plan:read}},'approve_opening'),false);
  assert.equal(deskReady({ops:{opening_plan:read,openings:read}},'approve_opening'),true);
});
test('Movements and supplier accounts are shown only when every row is whole',()=>{
  const business='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222';
  const route={level:'b',business},envelope=rows=>({as_of:'2026-12-24T10:00:00Z',complete:true,rows});
  const move={business_id:business,site_id:site,site_label:'North',item_label:'Rice',unit:'kg',quantity:'5',direction:'IN',can_reverse:true,movement_id:site};
  const bill={business_id:business,site_id:null,supplier_label:'Mill',currency:'BDT',amount:'10',paid:'0',open:'10',kind:'BILL',state:'OPEN'};
  const paid={business_id:business,site_id:site,supplier_label:'Mill',currency:'BDT',amount:'10',kind:'REVERSAL'};
  const check=(op,row)=>validReport(envelope([row]),route,'t',op);
  assert.deepEqual([APP_REPORTS.B30,APP_REPORTS.B19,APP_REPORTS.B21,APP_REPORTS.B41],['stock_movements','supplier_bills','supplier_payables','supplier_payments']);
  assert.ok(check('stock_movements',move) && check('supplier_bills',bill) && check('supplier_payables',{...bill,kind:'ADVANCE'}) && check('supplier_payments',paid));
  for (const change of [{direction:'UP'},{movement_id:'x'},{can_reverse:undefined},{quantity:5}]) assert.equal(check('stock_movements',{...move,...change}),false);
  for (const change of [{state:'NEW'},{open:undefined},{amount:10},{currency:'taka'},{supplier_label:null},{kind:'OTHER'}]) assert.equal(check('supplier_payables',{...bill,...change}),false);
  assert.equal(check('supplier_payments',{...paid,kind:'BILL'}),false);
  // One product or site with an underscore or a number in its name must not close the whole report.
  const hand={business_id:business,site_id:site,site_label:'WH-1',item_label:'Oil_5L',unit:'kg',quantity:'5'};
  const paged=row=>({...envelope([row]),page:0,next_page:null,snapshot:'a'.repeat(64),business_id:business,site_id:null});
  assert.ok(validReport(paged(hand),route,'t','stock_on_hand') && check('stock_movements',{...move,item_label:'T20 biscuit',site_label:'FAC-2'}) && check('supplier_bills',{...bill,supplier_label:'ACI_2'}));
  assert.equal(validReport(paged({...hand,item_label:' '}),route,'t','stock_on_hand'),false);
});
test('Every movement of goods says why it happened, also one that this app does not know yet',()=>{
  const words=JSON.parse(readFileSync(new URL('../web/app-locales.json',import.meta.url))).messages, said=(source,direction)=>words['ap.desk.source.'+moveSource({source,direction})]?.EN;
  for (const source of ['OPENING','RECEIPT','REVERSAL','ISSUE','WASTE','COUNT','SALE','SALE_BACK']) assert.ok(said(source,'IN') && said(source,'IN')===said(source,'OUT') && said(source,'IN')!==said('OTHER'),source);
  assert.deepEqual(['TRANSFER','MAKING','MADE'].map(x=>[said(x,'OUT'),said(x,'IN')]),[['Sent to another shop','Came from another shop'],['Taken for making goods','Left over from making, put back'],['Making taken back','Made here']]);
  for (const source of ['OTHER','SOMETHING_NEW','__proto__',undefined]) assert.equal(said(source,'IN'),'Another kind of entry');
});
test('Order, receipt, reversal, account role and opening run from the screen, each step once and at its own place',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
w=lambda key:words[key]['BN']
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"','').replace('<html ','<html data-theme="system" '))   # the shell always sets a theme
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
SCRIPT=r'''async(before)=>{
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,E,ES,B,S,SS,SUP,ITEM,KG]=[1,2,3,4,5,6,7,8,9].map(u);
  const PO='a1111111-1111-4111-8111-111111111111',LINE='a2222222-2222-4222-8222-222222222222',NOTE='a3333333-3333-4333-8333-333333333333',PLACE='a4444444-4444-4444-8444-444444444444',
    MOVE='a5555555-5555-4555-8555-555555555555',REVIEW='a6666666-6666-4666-8666-666666666666',REQ='a7777777-7777-4777-8777-777777777777',ACC='a8888888-8888-4888-8888-888888888888',BATCH='a9999999-9999-4999-8999-999999999999';
  Object.assign(window,{ids:{T,E,ES,B,S,SS,SUP,ITEM,KG,PO,LINE,NOTE,PLACE,MOVE,REVIEW,REQ,ACC,BATCH},sent:[],world:{approved:false,given:false,over:false,overOk:false,movement:null,undone:false,role:null,opening:null,posted:false,drop:null}});
  const at='2026-12-24T10:00:00Z',hash='f'.repeat(64),ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REQ,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const list=(input,rows)=>({as_of:at,snapshot:hash,page:0,next_page:null,complete:true,business_id:input.business_id,site_id:input.site_id??null,rows});
  const reads=['hierarchy','status','my_authority','items','units','parties','openings','opening_plan','account_roles','purchase_orders','receipts','stock_movements','supplier_bills','supplier_payables','supplier_payments','grant_places','my_requests','method_definitions'];
  const commands={request_opening_approval:'ApproveOpening',approve_opening:'ApproveOpening',set_account_role:'SetAccountRole',request_account_role_change:'SetAccountRole',request_purchase_approval:'AuthorizePurchase',b04_authorize_purchase:'AuthorizePurchase',
    open_delivery_note:'OpenEvidenceIntent',register_delivery_note:'RegisterGoodsReceiptEvidence',request_receipt_approval:'RecordReceiptEvidence',b04_record_receipt_evidence:'RecordReceiptEvidence',
    request_stock_reversal:'ReverseStockMovement',b04_reverse_stock_movement:'ReverseStockMovement'};
  const order=()=>({po_id:PO,order_code:'PO-000001',state:'ORDERED',ordered_at:at,supplier_id:SUP,supplier_label:'Synthetic mill',entity_id:E,entity_label:'Synthetic company'});
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},{kind:'SITE',id:S,parent_id:B,label:'North WH-1',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    items:()=>({rows:[{kind:'UNIT',id:KG,code:'kg',label:'kg',unit_precision:3},{kind:'ITEM',id:ITEM,label:'T20 flour',item_kind:'GOODS',state:'ACTIVE',base_uom_id:KG,base_unit:'kg'}]}),
    parties:()=>({rows:[{id:SUP,name:'Synthetic mill',state:'ACTIVE',roles:['supplier']}]}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:ES,scope_kind:'ENTITY',label:'Synthetic company',entity_id:E},{kind:'PLACE',scope_id:SS,scope_kind:'SITE',label:'North WH-1',entity_id:E,business_id:B,site_id:S}]}),
    my_requests:()=>({rows:[{kind:'MINE',id:REQ,state:world.approved?'APPROVED':'SUBMITTED'}]}),
    method_definitions:()=>({rows:[{kind:'SCHEMA',action_key:'ApproveOpening',handler_key:'c21.approve-opening',schema_version:'c10.stock-valuation-method.r1',version_key:'ApproveOpening/1',state:world.noRule ?? 'NONE'}]}),
    openings:()=>({rows:[{kind:'BATCH',id:BATCH,as_of:at,state:'VALIDATED',row_count:1,total:null,currency:null,posted_at:null,...world.listed}]}),
    opening_plan:()=>({batch_id:BATCH,as_of:at,entity_label:'Synthetic company',staged_by_me:!!world.mine,...(world.posted?{state:'POSTED',posted_at:at,rows:[]}:world.noRule?{state:'NOT_READY',reason:'OPENING_METHOD_NOT_REGISTERED',rows:[]}:{state:'READY',total:'1250.50',currency:'BDT',approval:world.opening,
      rows:[{row_key:'1',business_label:'Bakery',site_label:'North WH-1',location_code:'SHELF-1',item_label:'T20 flour',unit:'kg',quantity:'25',value:'1250.50'}]})}),
    account_roles:()=>({as_of:at,entity_id:E,accounts:[{account_id:ACC,account_code:'1300',account_kind:'ASSET'},{account_id:PLACE,account_code:'1310',account_kind:'ASSET'}],requests:world.change?[world.change]:[],businesses:[{business_id:B,business_label:'Bakery'}],
      rows:world.role?[{business_id:null,role_key:'INVENTORY',revision:3,account_id:null,account_code:null,effective_from:null,next:{account_id:ACC,account_code:'1300',effective_from:'2026-12-25T10:00:00Z'}}]:[]}),
    purchase_orders:(input,scope)=>world.ordersFail?no(world.ordersFail,'forbidden'):input.po_id?{...order(),rows:[{po_line_id:LINE,line_no:1,item_id:ITEM,item_label:'T20 flour',uom_id:KG,unit:'kg',base_uom_id:KG,base_unit:'kg',ordered:'10',received:'0',remaining:'10',...(scope===T?{unit_price:'50.25'}:{})}],
      requests:world.above?[world.above]:[],notes:[],places:scope===SS?[{location_id:PLACE,location_code:'SHELF-1',location_kind:'STORE'},{location_id:'99999999-0000-4000-8000-00000000009f',location_code:'SAFE-1',location_kind:'SAFE'}]:[],...(scope===T?{currency:'BDT',total:'502.5',approved_limit:'502.5'}:{})}
      :{requests:world.asked&&!world.given?[{...world.asked,state:world.approved?'APPROVED':'SUBMITTED'}]:[],rows:world.given?[{...order(),...(scope===T?{currency:'BDT',total:'502.5',approved_limit:'502.5'}:{})}]:[],next_after:null},
    receipts:input=>list(input,[{business_id:B,site_id:S,site_label:'North WH-1',location_code:'SHELF-1',item_label:'T20 flour',unit:'kg',quantity:'12',document_label:'PO-000001 / 1',note_no:'DN-7',received_on:'2026-12-25',received_at:'2026-12-24T23:30:00Z',supplier_label:'Synthetic mill'}]
      .flatMap(x=>[{condition:'ACCEPTED',quantity:'10'},{condition:'REJECTED',quantity:'20'},{condition:'DAMAGED',quantity:'30'},{condition:'ACCEPTED',quantity:'40',reversed_at:at},{condition:'NEW_WORD',quantity:'50'}].map(y=>({...x,...y})))),
    stock_movements:input=>list(input,[{business_id:B,site_id:S,site_label:'North WH-1',location_code:'SHELF-1',item_label:'T20 flour',unit:'kg',quantity:'12',direction:'IN',source:'RECEIPT',movement_id:MOVE,occurred_at:at,evidence_id:NOTE,can_reverse:!world.undone&&!world.counted,...(world.counted===undefined?{}:{counted_after:!!world.counted,counted_at:world.undone?null:world.counted}),reversed_at:world.undone?at:null,request:world.movement},
      {business_id:B,site_id:S,site_label:'North WH-1',location_code:'SHELF-1',item_label:'T20 flour',unit:'kg',quantity:'3',direction:'OUT',source:'ISSUE',movement_id:BATCH,occurred_at:at,evidence_id:NOTE,can_reverse:false,counted_after:true,reversed_at:null,request:null}]),
    supplier_bills:input=>list(input,[{business_id:B,site_id:S,site_label:'North WH-1',supplier_label:'Synthetic mill',currency:'BDT',amount:'502.50000000',paid:'100.00000000',open:'402.50000000',kind:'BILL',state:'PARTIAL',bill_number:'INV-9',bill_date:'2026-12-20',due_date:'2026-12-30'}]),
    supplier_payables:input=>list(input,[{business_id:B,site_id:null,supplier_label:'Synthetic mill',currency:'BDT',amount:'300',paid:'0',open:'300',kind:'ADVANCE',state:'OPEN'}]),
    supplier_payments:input=>list(input,[{business_id:B,site_id:S,site_label:'North WH-1',supplier_label:'Synthetic mill',currency:'BDT',amount:'100',kind:'PAYMENT',paid_at:at,bank_reference:'TRX-55',bill_number:'INV-9'}]),
    request_purchase_approval:({valid_until,...order})=>(world.asked={request_id:REQ,mine:true,asked_at:at,valid_until,supplier_label:'Synthetic mill',entity_label:'Synthetic company',order},ok({approval_request_id:REQ,state:'SUBMITTED'})),
    b04_authorize_purchase:()=>world.approved?(world.given=true,ok({result_id:PO})):no(409,'not_approved','APPROVAL_INVALID'),
    open_delivery_note:()=>ok({intent_id:REQ}),register_delivery_note:()=>ok({artifact_id:NOTE}),
    b04_record_receipt_evidence:()=>world.heldFor?no(world.heldFor==='RECEIPT_BEFORE_COUNT_HELD'?409:422,'held',world.heldFor):world.overOk?(world.above=null,ok)({result_id:MOVE}):no(409,'held','RECEIPT_ABOVE_ORDER_HELD'),request_receipt_approval:({valid_until,...receipt})=>world.siteOnly?no(403,'forbidden'):(world.overOk=true,world.above={request_id:REQ,mine:true,asked_at:at,valid_until,state:'APPROVED',receipt},ok({approval_request_id:REQ})),
    request_stock_reversal:input=>world.counted&&input.counted_at!==world.counted?no(409,'held','STOCK_BEFORE_COUNT_HELD'):(world.movement={request_id:REQ,state:'SUBMITTED',mine:true,asked_at:at,reason:input.reason,evidence_id:input.evidence_id,review_id:null,...(world.counted===undefined?{}:{counted_at:input.counted_at??null})},ok({request_id:REQ})),
    b04_reverse_stock_movement:input=>world.counted&&input.counted_at!==world.counted?no(409,'held','STOCK_BEFORE_COUNT_HELD'):(world.undone=true,ok({result_id:MOVE})),
    set_account_role:()=>(world.role=true,world.change=null,ok()),
    request_account_role_change:({reason,valid_until,...input})=>(world.change={business_id:null,...input,account_code:'1310',request_id:REQ,state:'SUBMITTED',mine:true,asked_at:at,review_id:null},ok({request_id:REQ})),
    request_opening_approval:()=>(world.opening={request_id:REQ,state:'SUBMITTED',mine:true,asked_at:at,review_id:null},ok({approval_request_id:REQ})),
    approve_opening:()=>(world.posted=true,ok())};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }      // what a reload keeps, before the page asks for anything
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:Object.fromEntries(['openings','account_roles','b04_purchase','b04_stock'].map(x=>[x,{ops:Object.keys(commands),authority:Object.values(commands)}])),explore:{ops:{}}}};
    if (commands[op]) sent.push({op,input,scope_id,key:idempotency_key});
    if (world.drop===op) { world.drop=null; answers[op](input,scope_id); throw Error('connection lost'); }
    const answer=answers[op]?.(input??{},scope_id) ?? {rows:[]};
    return answer.status ? answer : {status:200,body:answer};
  }});
}'''
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')    # a colour is measured when it has settled
    page.set_default_timeout(10000)
    # Text that cannot be told from what is behind it: less than 4.5 to 1, read as the browser paints it.
    FAINT=r'''()=>{
      const pen=Object.assign(document.createElement('canvas'),{width:1,height:1}).getContext('2d',{willReadFrequently:true});
      const over=layers=>{ pen.clearRect(0,0,1,1); for (const c of ['#fff',...layers]) { pen.fillStyle=c; pen.fillRect(0,0,1,1); } return [...pen.getImageData(0,0,1,1).data].slice(0,3); };
      const light=rgb=>rgb.map(v=>(v/=255)<=.03928?v/12.92:((v+.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
      return [...document.querySelectorAll('#app *')].filter(e=>e.offsetParent && !e.closest(':disabled,svg') && [...e.childNodes].some(n=>n.nodeType===3 && n.data.trim())).map(e=>{
        const back=[]; for (let x=e;x;x=x.parentElement) back.unshift(getComputedStyle(x).backgroundColor);
        const [a,b]=[light(over(back)),light(over([...back,getComputedStyle(e).color]))].sort((x,y)=>y-x);
        return [e.textContent.trim().slice(0,30),e.className,+((a+.05)/(b+.05)).toFixed(2)];
      }).filter(x=>x[2]<4.5);
    }'''
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    page.evaluate(SCRIPT)
    ids=page.evaluate('ids')
    app=page.locator('#app')
    root='https://screen.invalid/#/b/'+ids['B']
    tap=lambda key:page.get_by_role('button',name=w(key),exact=True).click()
    sent=lambda op:[x for x in page.evaluate('sent') if x['op']==op]
    # The browser forgets everything; what the server knows, and what was sent, stay.
    def reopen():
        world,done=page.evaluate('[world,sent]')
        page.reload()
        page.evaluate(SCRIPT,[world,done])
    def look(name):
        for lang in ('EN','ENG_BNG','BN'):
            page.evaluate('l=>front.setProfile(l)',lang)
            page.wait_for_timeout(60)
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(name,lang,width)
                small=page.evaluate("[...document.querySelectorAll('.ap-desk button:not([hidden]),.ap-desk a,.ap-desk select,.ap-desk input,.ap-report button,.ap-report a')].filter(e=>e.offsetParent).map(e=>[e.textContent.slice(0,30),e.getBoundingClientRect().width,e.getBoundingClientRect().height]).filter(x=>x[1]<44||x[2]<43.5)")
                assert not small,(name,lang,width,small)
                text=page.inner_text('#app')
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','INVENTORY','ORDERED'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))

    # B17: an order is approved for exactly what is on the screen, then given with the very same facts.
    page.goto(root+'/buying/B17')
    page.locator('#app a[href*="b04_authorize_purchase"]').first.click()
    page.locator('#supplier').select_option(ids['SUP'])
    page.locator('#line-0-item').select_option(ids['ITEM'])
    page.locator('#line-0-qty').fill('১০')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.priceRule'))
    assert not sent('request_purchase_approval')
    page.locator('#line-0-price').fill('50.25')
    expect(page.locator('.ap-desk-total')).to_contain_text('৳৫০২.৫')
    look('order-form')
    # A limit below the total is stopped here; nobody approves an order that cannot be given.
    page.locator('#limit').fill('502.4')
    tap('ap.desk.ask')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w('ap.no.limit'))
    assert not sent('request_purchase_approval')
    page.locator('#limit').fill('')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.waitingWhy'))
    asked=sent('request_purchase_approval')[0]
    assert asked['scope_id']==ids['T'] and asked['input'].pop('valid_until')
    assert asked['input']==dict(entity_id=ids['E'],supplier_id=ids['SUP'],currency='BDT',approved_limit='502.5',lines=[dict(line_key='1',item_id=ids['ITEM'],uom_id=ids['KG'],qty='10',unit_price='50.25')]),asked
    tap('ap.desk.giveOrder')
    expect(app).to_contain_text(w('ap.no.approval'))
    look('order-wait')
    # The page is closed and opened again: the server gives the request back. Someone else's request is shown, not offered.
    page.evaluate('world.asked.mine=false')
    reopen()
    expect(app).to_contain_text(w('ap.desk.askedOrders'))
    expect(page.locator('.ap-desk-asked')).to_contain_text(w('ap.desk.askerFinishes'))
    expect(page.locator('.ap-desk-asked button')).to_have_count(0)
    # Approved, and the server says this reader holds the right too: the same order can be given by this reader, but not changed.
    page.evaluate("world.approved=true;world.asked.can_finish=true")
    reopen()
    expect(page.locator('.ap-desk-asked')).to_contain_text(w('ap.desk.youFinish'))
    page.locator('.ap-desk-asked button').click()
    expect(page.get_by_role('button',name=w('ap.desk.giveOrder'),exact=True)).to_be_visible()
    expect(page.get_by_role('button',name=w('ap.buy.change'),exact=True)).to_have_count(0)
    tap('ap.back')
    page.evaluate("world.approved=false;world.asked.can_finish=false")
    reopen()
    expect(page.locator('.ap-desk-asked button')).to_have_count(0)
    # An approval that has ended is not offered. The server may still call it approved.
    page.evaluate("Object.assign(world.asked,{mine:true,until:world.asked.valid_until,valid_until:'2026-01-01T00:00:00Z'})")
    reopen()
    expect(page.locator('#supplier')).to_be_visible()
    expect(page.locator('.ap-desk-asked')).to_have_count(0)
    page.evaluate('world.asked.valid_until=world.asked.until')
    # The list of orders fails: an approval could be behind it, so the page says so. Who may not read it still gets the form.
    page.evaluate("world.ordersFail=500")
    reopen()
    expect(page.locator('.ap-desk [role=alert]')).not_to_be_empty()
    expect(page.locator('#supplier')).to_have_count(0)
    page.evaluate("world.ordersFail=403")
    reopen()
    expect(page.locator('#supplier')).to_be_visible()
    page.evaluate("world.ordersFail=null")
    reopen()
    expect(page.locator('.ap-desk-asked')).to_contain_text('৳৫০২.৫')
    look('order-asked')
    page.locator('.ap-desk-asked button').click()
    expect(page.locator('.ap-desk a[href$="/approvals/O07"]')).to_be_visible()      # where a wrong request is taken back
    # Changing it starts from what was asked, not from an empty form.
    tap('ap.buy.change')
    expect(page.locator('#line-0-qty')).to_have_value('১০')
    expect(page.locator('#supplier')).to_have_value(ids['SUP'])
    page.locator('.ap-desk-asked button').click()
    main=lambda *words:expect(page.locator('.ap-desk .ap-buy-send')).to_have_text([w(x) for x in words])    # one main button at a time
    main('ap.desk.checkApproval')
    page.evaluate('world.approved=true')
    tap('ap.desk.checkApproval')
    expect(app).to_contain_text(w('ap.desk.approved'))
    main('ap.desk.giveOrder')
    # The answer is lost after the server did the work: the same press again carries the same key.
    page.evaluate("world.drop='b04_authorize_purchase'")
    tap('ap.desk.giveOrder')
    expect(app).to_contain_text(w('ap.desk.unknown'))
    tap('ap.desk.giveOrder')
    expect(app).to_contain_text(w('ap.desk.orderGiven'))
    given=sent('b04_authorize_purchase')
    assert all(x['input']==asked['input'] for x in given) and given[-1]['key']==given[-2]['key'],given
    page.goto(root+'/buying/B17')
    page.locator('#app a[href*="purchase_orders"]').first.click()
    page.locator('.ap-order').click()
    expect(app).to_contain_text('৳৫০.২৫')
    look('order-detail')

    # S07: the note and the receipt go to the site's own place; more than ordered waits for an approval at the company.
    page.goto(root+'/s/'+ids['S']+'/stock/S07')
    rows=page.locator('.ap-report-row')
    expect(rows).to_have_count(5)
    expect(rows.first).to_contain_text('DN-৭')
    expect(rows.first).to_contain_text('২৫ ডিসে')   # the day of the business, as the server gives it
    expect(page.locator('.ap-report-row strong.ap-stock-balance')).to_have_text('১০ কেজি')   # only what was accepted and stayed stands as stock
    for n,kind in enumerate(['REJECTED','DAMAGED',None,None]):
        row=rows.nth(n+1)
        expect(row.locator('s')).to_have_text('২৩৪৫'[n]+'০ কেজি')
        expect(row.locator('.ap-chip')).to_have_text(w('ap.desk.condition.'+kind) if kind else w('ap.desk.undone' if n==2 else 'ap.desk.conditionUnknown'))
        expect(row).to_contain_text(w('ap.desk.notInStock'))
    look('receipts')
    page.locator('#app a[href*="b04_record_receipt_evidence"]').first.click()
    page.locator('.ap-order').click()
    assert '৳' not in page.inner_text('.ap-desk'),'who receives goods sees no price'
    page.locator('#noteNo').fill('two words')
    page.locator('#got-0-qty').fill('12')
    tap('ap.desk.reviewReceipt')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w('ap.desk.noteRule'))
    page.locator('#noteNo').fill('DN-7')
    look('receipt-form')
    tap('ap.desk.reviewReceipt')
    look('receipt-review')
    tap('ap.desk.saveReceipt')
    expect(app).to_contain_text(w('ap.desk.aboveTitle'))
    main('ap.desk.ask')
    look('receipt-above')
    # A grant for this site only: the page says who can ask.
    page.evaluate('world.siteOnly=true')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.aboveWho'))
    page.evaluate('world.siteOnly=false')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.waitingWhy'))
    # Goods asked for another order are not shown with this one.
    page.evaluate("world.above.receipt.po_id=ids.ITEM")
    reopen()
    page.locator('.ap-order').click()
    expect(page.locator('#got-0-qty')).to_be_visible()
    expect(page.locator('.ap-desk-asked')).to_have_count(0)
    page.evaluate("world.above.receipt.po_id=ids.PO")
    # Opened again after the approval: the same goods, the same second of arrival.
    reopen()
    page.locator('.ap-order').click()
    expect(page.locator('.ap-desk-asked')).to_contain_text('১২ কেজি')
    look('receipt-asked')
    page.locator('.ap-desk-asked button').click()
    expect(app).to_contain_text(w('ap.desk.approved'))
    tap('ap.desk.saveReceipt')
    expect(app).to_contain_text(w('ap.desk.receiptSaved'))
    assert [len(sent(x)) for x in ('open_delivery_note','register_delivery_note','request_receipt_approval','b04_record_receipt_evidence')]==[1,1,2,2]
    assert {x['scope_id'] for op in ('open_delivery_note','register_delivery_note','b04_record_receipt_evidence') for x in sent(op)}=={ids['SS']}
    first,last=sent('b04_record_receipt_evidence')
    assert first['input']==last['input'] and last['input']['receipt_lines']==[dict(po_line_id=ids['LINE'],uom_id=ids['KG'],location_id=ids['PLACE'],qty_received='12',condition='ACCEPTED')],last
    above=sent('request_receipt_approval')[-1]
    assert above['scope_id']==ids['T'] and above['input'].pop('valid_until') and above['input']==last['input']
    assert sent('register_delivery_note')[0]['input']['note_no']=='DN-7'

    # The last sentence follows the goods: nothing good means nothing in stock.
    for first,second,word in (('REJECTED',None,'receiptNone'),('ACCEPTED','DAMAGED','receiptPart')):
        tap('ap.desk.another')
        page.locator('.ap-order').click()
        page.locator('#noteNo').fill('DN-8')
        page.locator('#got-0-qty').fill('4')
        page.locator('#got-0-condition').select_option(first)
        if second:
            page.get_by_role('button',name=w('ap.desk.split')).first.click()
            page.locator('#got-1-qty').fill('1')
            expect(page.locator('#got-1-condition')).to_have_value(second)
        tap('ap.desk.reviewReceipt')
        tap('ap.desk.saveReceipt')
        expect(app).to_contain_text(w('ap.desk.'+word))
        if not second: expect(app).not_to_contain_text(w('ap.desk.receiptSaved'))
        look(word)

    # K-204: counted after they came. The page says why, asks another person, and asks once more when the approval of before is of no use.
    before=len(sent('request_receipt_approval'))
    tap('ap.desk.another')
    page.locator('.ap-order').click()
    page.locator('#noteNo').fill('DN-9')
    page.locator('#got-0-qty').fill('4')
    tap('ap.desk.reviewReceipt')
    page.evaluate("world.heldFor='RECEIPT_BEFORE_COUNT_HELD'")
    tap('ap.desk.saveReceipt')
    for word in ('ap.no.counted','ap.desk.countedTitle','ap.desk.countedWhy'): expect(app).to_contain_text(w(word))
    expect(app).not_to_contain_text(w('ap.desk.aboveTitle'))
    main('ap.desk.ask')
    look('receipt-counted')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.waitingWhy'))
    page.evaluate("world.heldFor='approval_reviewer_no_longer_authorized'")
    tap('ap.desk.saveReceipt')
    expect(app).to_contain_text(w('ap.no.voterLeft'))
    tap('ap.desk.ask')
    asks=sent('request_receipt_approval')[before:]
    assert len(asks)==2 and asks[0]['key']!=asks[1]['key'],asks
    assert [{k:v for k,v in x['input'].items() if k!='valid_until'} for x in asks]==[{k:v for k,v in sent('b04_record_receipt_evidence')[-1]['input'].items()}]*2,asks
    expect(app).to_contain_text(w('ap.desk.waitingWhy'))
    page.evaluate("world.heldFor=null")
    tap('ap.desk.saveReceipt')
    expect(app).to_contain_text(w('ap.desk.receiptSaved'))

    # B30: the movement goes back once, with the reason the reviewers saw.
    page.goto(root+'/stock/B30')
    expect(page.locator('.ap-report-row').first).to_contain_text('+১২')
    expect(page.locator('.ap-report-row').last).to_contain_text('−৩')
    # What a count already saw says so, has no button, and its page says why.
    expect(page.locator('.ap-report-row').last).to_contain_text(w('ap.desk.source.ISSUE'))
    expect(page.locator('.ap-report-row').last).to_contain_text(w('ap.desk.countedSince'))
    expect(page.locator('.ap-report-row').first).not_to_contain_text(w('ap.desk.countedSince'))
    expect(page.locator('.ap-undo')).to_have_count(1)
    look('movements')
    page.goto(root+'/stock/B30/f/b04_reverse_stock_movement/'+ids['BATCH'])
    expect(app).to_contain_text(w('ap.no.beforeCount'))
    expect(page.locator('#reason')).to_have_count(0)
    look('movement-counted')
    page.goto(root+'/stock/B30')
    page.locator('.ap-undo').click()
    page.locator('#reason').fill('Wrong count')
    look('undo-form')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.waitingWhy'))
    page.evaluate("Object.assign(world.movement,{state:'APPROVED',review_id:ids.REVIEW,reason:'As approved'})")
    tap('ap.again')
    tap('ap.desk.undoNow')
    expect(app).to_contain_text(w('ap.desk.undone'))
    assert len(sent('request_stock_reversal'))==1
    assert [x['input'] for x in sent('b04_reverse_stock_movement')]==[dict(movement_id=ids['MOVE'],reason='As approved',evidence_id=ids['NOTE'],review_id=ids['REVIEW'])]
    # K-215: a delivery that a settled count already saw. It goes back with the moment of that count, exactly as the server said it, and the page says what happens to the counted goods.
    first,later='2026-12-25T09:15:00.123456Z','2026-12-25T11:40:00.654321Z'
    page.evaluate("x=>Object.assign(world,{undone:false,movement:null,counted:x})",first)
    page.goto(root+'/stock/B22'); page.goto(root+'/stock/B30')
    expect(page.locator('.ap-undo')).to_have_count(1)
    expect(page.locator('.ap-report-row').first).to_contain_text(w('ap.desk.countedSince'))
    page.locator('.ap-undo').click()
    for text in (w('ap.desk.countedTitle'),w('ap.desk.countedBack'),w('ap.desk.countedAt'),'২৫'): expect(app).to_contain_text(text)
    expect(app).not_to_contain_text(w('ap.no.beforeCount'))
    page.locator('#reason').fill('Wrong price')
    look('counted-form')
    # An earlier count was settled while the form stood open: nothing is asked for, and the page goes on with the new moment.
    page.evaluate("x=>{world.counted=x}",later)
    tap('ap.desk.ask')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w('ap.desk.countedAnew'))
    assert page.evaluate('world.movement') is None and page.locator('#reason').input_value()=='Wrong price'
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.waitingWhy'))
    assert [x['input'].get('counted_at') for x in sent('request_stock_reversal')]==[None,first,later]
    # Approved, and then the count that stands is another one: that approval is not used, it is asked for again.
    page.evaluate("x=>{Object.assign(world.movement,{state:'APPROVED',review_id:ids.REVIEW}); world.counted=x}",first)
    tap('ap.again')
    expect(app).to_contain_text(w('ap.desk.countedAnew'))
    expect(page.get_by_role('button',name=w('ap.desk.undoNow'),exact=True)).to_have_count(0)
    expect(page.locator('#reason')).to_be_visible()
    look('counted-anew')
    tap('ap.desk.ask')
    page.evaluate("Object.assign(world.movement,{state:'APPROVED',review_id:ids.REVIEW});0")
    tap('ap.again')
    look('counted-ready')
    tap('ap.desk.undoNow')
    expect(app).to_contain_text(w('ap.desk.undone'))
    expect(app).not_to_contain_text(w('ap.desk.countedBack'))
    assert sent('b04_reverse_stock_movement')[1]['input']==dict(movement_id=ids['MOVE'],reason='Wrong price',evidence_id=ids['NOTE'],review_id=ids['REVIEW'],counted_at=first)
    page.evaluate("delete world.counted;0")

    # O23: an account for a use, at the company's own place, with the revision the server showed.
    page.goto('https://screen.invalid/#/o/money/O23')
    page.locator('#app a[href*="set_account_role"], #app a[href*="account_roles"]').first.click()
    expect(app).to_contain_text(w('ap.role.INVENTORY'))
    look('roles')
    page.locator('.ap-report-row button').first.click()
    page.locator('#account').select_option(ids['ACC'])
    look('role-form')
    tap('ap.desk.save')
    expect(app).to_contain_text('১৩০০')
    [role]=sent('set_account_role')
    assert role['scope_id']==ids['ES'] and role['input'].pop('effective_from')
    assert role['input']==dict(entity_id=ids['E'],role_key='INVENTORY',account_id=ids['ACC'],expected_revision=0),role

    # Changing it needs two other people. The person who asked carries out exactly what was approved.
    page.locator('.ap-report-row button').first.click()
    expect(app).to_contain_text(w('ap.desk.changeWhy'))
    page.locator('#account').select_option(ids['PLACE'])
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.changeReason'))
    assert not sent('request_account_role_change')
    page.locator('#reason').fill('New store account')
    look('role-change')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.waitingWhy'))
    expect(app).to_contain_text('১৩১০')
    expect(page.get_by_role('button',name=w('ap.desk.changeNow'))).to_have_count(0)
    [asked]=sent('request_account_role_change')
    body=asked['input']
    assert body['expected_revision']==3,'the revision the server showed'
    assert asked['scope_id']==ids['T'] and body['valid_until']<=body['effective_from'] and body['reason']=='New store account',asked
    page.evaluate("Object.assign(world.change,{state:'APPROVED',review_id:ids.REVIEW,mine:false})")
    tap('ap.again')
    expect(app).to_contain_text(w('ap.desk.askerFinishes'))
    expect(page.get_by_role('button',name=w('ap.desk.changeNow'))).to_have_count(0)
    # The request of the company is not that of one business, and an account of its own beside the company's needs others too.
    page.evaluate("world.change.mine=true")
    page.locator('#forBusiness').select_option(ids['B'])
    expect(page.get_by_role('button',name=w('ap.desk.changeNow'))).to_have_count(0)
    page.locator('#account').select_option(ids['PLACE'])
    page.locator('#reason').fill('An account of its own')
    before=len(sent('set_account_role'))
    company=page.evaluate('world.change')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.waitingWhy'))
    assert len(sent('set_account_role'))==before and sent('request_account_role_change')[-1]['input']['business_id']==ids['B']
    page.locator('#forBusiness').select_option('')
    expect(page.get_by_role('button',name=w('ap.desk.ask'))).to_be_visible()
    # The approval ends before the change starts: it cannot be used any more, and the page asks again.
    page.evaluate("c=>{ world.change={...c,valid_until:'2026-01-01T00:00:00Z'}; }",company)
    tap('ap.again')
    expect(app).to_contain_text(w('ap.desk.closed'))
    expect(page.get_by_role('button',name=w('ap.desk.changeNow'))).to_have_count(0)
    expect(page.get_by_role('button',name=w('ap.desk.ask'))).to_be_visible()
    # Who approved may not approve any more (K-195 (5)): the page says so and asks again.
    page.evaluate("Object.assign(world.change,{valid_until:null,state:'ASK_AGAIN'})")
    tap('ap.again')
    expect(app).to_contain_text(w('ap.desk.askAgain'))
    expect(page.get_by_role('button',name=w('ap.desk.changeNow'))).to_have_count(0)
    expect(page.get_by_role('button',name=w('ap.desk.ask'))).to_be_visible()
    tap('ap.back')
    expect(app).to_contain_text(w('ap.desk.asked.ASK_AGAIN'))
    page.locator('.ap-report-row button').first.click()
    page.evaluate("world.change.state='APPROVED'")
    tap('ap.again')
    look('role-approved')
    tap('ap.desk.changeNow')
    expect(app).to_contain_text(w('ap.desk.rolesLead'))
    assert sent('set_account_role')[-1]['input']==dict(entity_id=ids['E'],role_key='INVENTORY',account_id=ids['PLACE'],expected_revision=3,effective_from=body['effective_from'],review_id=ids['REVIEW'])
    # An approval whose start has passed cannot be carried out: the page says so and lets the person ask again.
    page.evaluate("world.change={request_id:ids.REQ,state:'APPROVED',review_id:ids.REVIEW,mine:true,business_id:null,role_key:'INVENTORY',account_id:ids.PLACE,expected_revision:1,effective_from:'2026-01-01T00:00:00Z'}")
    page.locator('.ap-desk .ap-asof button').first.click()
    page.locator('.ap-report-row button').first.click()
    expect(app).to_contain_text(w('ap.desk.changeLate'))
    expect(page.get_by_role('button',name=w('ap.desk.ask'))).to_be_visible()

    # B12: the whole opening is on the screen before anyone asks, and it is posted only after the review.
    page.goto(root+'/opening/B12')
    # While no rule says how stock gets its price, the page leads to the place where that is done.
    page.evaluate("world.noRule='DRIFT'")
    page.locator('#app a[href*="opening_plan"], #app a[href*="approve_opening"]').first.click()
    expect(app).to_contain_text(w('ap.no.method'))
    page.get_by_role('link',name=re.compile(re.escape(w('ap.read.method_definitions')))).click()
    expect(app).to_contain_text(w('ap.method.average'))
    # The software's own list differs from the rule: no step can mend that from here, so none is offered.
    expect(app).to_contain_text(w('ap.method.drift'))
    expect(page.locator('.ap-desk ol')).to_have_count(0)
    look('rule-drift')
    page.evaluate("world.noRule='NONE'")
    tap('ap.again')
    expect(page.locator('.ap-desk li[aria-current=step]')).to_contain_text(w('ap.method.paper'))
    page.evaluate('delete world.noRule')
    # Every opening list has the same name. Its day and its size tell it from the others.
    page.goto(root+'/opening/B12/f/openings')
    expect(app).to_contain_text(w('ap.desk.rows').replace('{n}','১'))
    # Without a total nothing stands there, and never a zero; without a day it is not in the books.
    assert '৳' not in page.inner_text('#app') and w('ap.desk.billReleased') not in page.inner_text('#app')
    page.evaluate("world.listed={total:'1250.5',currency:'BDT',posted_at:'2026-12-24T10:00:00Z'}")
    tap('ap.again')
    expect(app).to_contain_text('৳১,২৫০.৫')
    expect(app.locator('.ap-chip')).to_have_text(w('ap.desk.billReleased'))
    page.evaluate('delete world.listed')
    page.goto(root+'/opening/B12')
    page.locator('#app a[href*="opening_plan"], #app a[href*="approve_opening"]').first.click()
    expect(app).to_contain_text('৳১,২৫০.৫')
    expect(page.get_by_role('button',name=w('ap.desk.postOpening'))).to_have_count(0)
    look('opening')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.waitingWhy'))
    assert sent('request_opening_approval')[0]['input']['batch_id']==ids['BATCH']
    page.evaluate("Object.assign(world.opening,{state:'APPROVED',review_id:ids.REVIEW})")
    # Who staged the opening never posts it, not even after the approval.
    page.evaluate('world.mine=true')
    tap('ap.again')
    expect(app).to_contain_text(w('ap.desk.openingSelf'))
    expect(page.get_by_role('button',name=w('ap.desk.postOpening'))).to_have_count(0)
    page.evaluate('world.mine=false')
    tap('ap.again')
    look('opening-approved')
    tap('ap.desk.postOpening')
    expect(app).to_contain_text(w('ap.desk.openingPosted').split(':')[0])
    assert [x['input'] for x in sent('approve_opening')]==[dict(batch_id=ids['BATCH'],review_receipt_id=ids['REVIEW'])]

    # B19, B21, B41: what is owed and what was paid, never one total.
    for path,name,texts in [('buying/B19','bills',['৳৫০২.৫','৳৪০২.৫','INV-৯',w('ap.desk.state.PARTIAL')]),('buying/B21','payables',[w('ap.desk.kind.ADVANCE'),'৳৩০০']),('money/B41','payments',['৳১০০','TRX-৫৫'])]:
        page.goto(root+'/'+path)
        for text in texts: expect(page.locator('.ap-report-row')).to_contain_text(text)
        look(name)
    assert not errors,errors
    browser.close()
`],{stdio:['ignore','inherit','inherit']});
});

// #584: the real receipt form with controlled, changing scoped reads. The signed journey runs separately.
for (const scenario of ['removed store','site switch','removed line','changed during review','order changed','note opened','note registered','approval','read denied','approval snapshot','approval replaced','lost reply','lost approval reply']) test('B18 receipt binding: '+scenario,()=>{
  execFileSync('python3',['-c',String.raw`
import json,os,sys,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
case=sys.argv[1]
words=json.loads(Path('web/app-locales.json').read_text())['messages']
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as engine:
    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')
    page.set_default_timeout(6000)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.route('**/*',serve)
    page.goto('https://receipt.invalid/#/o')
    ids=page.evaluate(r'''async()=>{
      const {mountApp}=await import('/app-main.js');
      const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
      const [T,E,B,S,U,SS,UU,PO,LINE,KG,ITEM,A,Z,SAFE,NOTE,INTENT,OTHER]=Array.from({length:17},(_,i)=>id(i+1));
      const sites=[[S,SS,'North'],[U,UU,'South']],at='2026-12-24T10:00:00Z';
      const store=(location_id,location_code)=>({location_id,location_code,location_kind:'STORE'});
      const a=store(A,'ROOM'),z=store(Z,'SHELF'),safe={...store(SAFE,'SAFE'),location_kind:'SAFE'};
      const line={po_line_id:LINE,line_no:1,item_id:ITEM,item_label:'Flour',unit:'kg',uom_id:KG,ordered:'10',remaining:'10',received:'0',by_lot:true,expiry_required:true};
      const po={po_id:PO,order_code:'PO-1',state:'ORDERED',ordered_at:at,supplier_label:'Mill'};
      const data=window.data={stores:[a,z,safe],a,z,safe,line,sent:[],drop:false,denied:false};
      const reads=['hierarchy','status','my_authority','grant_places','purchase_orders','receipts'];
      const writes={open_delivery_note:'OpenEvidenceIntent',register_delivery_note:'RegisterGoodsReceiptEvidence',
        b04_record_receipt_evidence:'RecordReceiptEvidence',request_receipt_approval:'RecordReceiptEvidence'};
      const app=window.front=mountApp(document.querySelector('#app'));
      await app.setProfile('EN');
      await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,body)=>{
        const {scope_id,input}=body,ok=body=>({status:200,body});
        if (op==='catalog') return ok({ops:Object.fromEntries([...reads,...Object.keys(writes)].map(x=>[x,{kind:writes[x]?'command':'read',outcome:'SUPPORTED',action:writes[x]}])),
          screens:{b04_purchase:{ops:Object.keys(writes),authority:Object.values(writes)}},explore:{ops:{}}});
        if (op==='hierarchy') return ok({rows:[{kind:'ENTITY',id:E,label:'Company',state:'ACTIVE',currency:'BDT'},
          {kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},...sites.map(([id,,label])=>({kind:'SITE',id,parent_id:B,label,state:'ACTIVE'}))]});
        if (op==='grant_places') return ok({rows:sites.map(([site_id,scope_id,label])=>({kind:'PLACE',scope_kind:'SITE',site_id,scope_id,label,business_id:B,entity_id:E}))});
        if (op==='status') return ok({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]});
        if (op==='my_authority') return ok({rows:input.actions.map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT'}))});
        if (op==='purchase_orders') {
          if (data.denied) return {status:403,body:{code:'not_authorized'}};
          if (!input.po_id) return ok({rows:[po],next_after:null,requests:[]});
          return ok(structuredClone({...po,po_id:data.wrongOrder?OTHER:PO,rows:[data.line],places:scope_id===SS?data.stores:[store(OTHER,'ROOM')],
            notes:data.notes??[],requests:data.requests??[]}));
        }
        if (writes[op]) {
          data.sent.push(structuredClone({op,...body}));
          if (op===data.removeAfter) data.stores=[data.z];
          if (op==='b04_record_receipt_evidence' && data.over) return {status:409,body:{code:'held',reason:'RECEIPT_ABOVE_ORDER_HELD'}};
          if (data.drop===op) { data.drop=false; throw Error('lost reply'); }
          const result=op==='open_delivery_note'?{intent_id:INTENT}:op==='register_delivery_note'?{artifact_id:NOTE}:{result_id:id(20)};
          return ok({status:data.sent.filter(x=>x.idempotency_key===body.idempotency_key).length>1?'REPLAYED':'COMMITTED',receipt:{command_receipt_id:id(21),...result}});
        }
        return ok({rows:[]});
      }});
      return {T,B,S,U,SS,UU,PO,LINE,KG,A,Z,SAFE,OTHER,NOTE};
    }''')
    lang='EN'
    loc=page.locator
    def tap(key): page.get_by_role('button',name=words[key][lang],exact=True).click()
    def sent(): return page.evaluate('data.sent')
    def check_form(action):
        for profile in ('BN','ENG_BNG','EN'):
            page.evaluate('l=>front.setProfile(l)',profile)
            expect(page.get_by_role('button',name=words[action][profile],exact=True)).to_be_visible()
            for width in (320,360,390,411,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(profile,width)
                sizes=page.locator('.ap-desk :is(button,a,select,input):visible').evaluate_all(
                    'els=>els.map(el=>{const r=el.getBoundingClientRect();return [r.width,r.height]})')
                assert sizes and min(min(pair) for pair in sizes)>=44,(profile,width,sizes)
                assert not re.search(r'[a-f0-9]{8}-[a-f0-9]{4}-|undefined|NaN|ap\.',page.inner_text('#app')),(profile,width)
        page.set_viewport_size(dict(width=390,height=844))
    def visit():
        page.goto(url)
        expect(loc('#got-0-qty')).to_be_visible()
    def leave():
        page.goto('https://receipt.invalid/#/o')
        expect(loc('.ap-desk')).to_have_count(0)
    root='https://receipt.invalid/#/b/'+ids['B']
    url=root+('/buying/B18' if case=='site switch' else '/s/'+ids['S']+'/stock/S07')+'/f/b04_record_receipt_evidence'
    page.goto(url)
    if case=='site switch': loc('#site').select_option(ids['S'])
    loc('.ap-order').click()
    loc('#noteNo').fill('DN-6')
    loc('#got-0-qty').fill('4')
    loc('#got-0-place').select_option(ids['A'])
    loc('#got-0-lot').fill('BATCH-7')
    loc('#got-0-expiry').fill('2030-01-01')
    review='ap.desk.reviewReceipt'
    save='ap.desk.saveReceipt'
    if case=='site switch':
        tap(review)
        expect(loc('.ap-buy-summary')).to_contain_text('ROOM')
        loc('#site').select_option(ids['U'])
        loc('.ap-order').click()
        expect(loc('.ap-desk')).to_be_visible()
        assert not loc('.ap-buy-summary').count(), 'review from North survived choosing South'
        expect(loc('#got-0-qty')).to_have_value('')
        expect(loc('#got-0-place')).to_have_value(ids['OTHER'])
        assert not sent()
    elif case=='removed line':
        leave()
        page.evaluate("id=>data.line={...data.line,po_line_id:id,item_label:'Rice'}",ids['OTHER'])
        visit()
        expect(loc('#got-0-qty')).to_have_value('')
        expect(loc('.ap-buy-line legend')).to_have_text('Rice')
        tap(review)
        assert not loc('.ap-buy-summary').count() and not sent()
    elif case=='lost reply':
        tap(review)
        page.evaluate("data.drop='b04_record_receipt_evidence'")
        tap(save)
        expect(loc('.ap-desk')).to_contain_text(words['ap.desk.unknown'][lang])
        leave()
        page.goto(url)
        expect(loc('.ap-buy-summary')).to_contain_text('ROOM')
        tap(save)
        expect(loc('.ap-desk-done')).to_contain_text(words['ap.desk.receiptSaved'][lang])
        calls=sent()
        assert [x['op'] for x in calls]==['open_delivery_note','register_delivery_note','b04_record_receipt_evidence','b04_record_receipt_evidence']
        assert calls[-1]==calls[-2] and calls[-1]['idempotency_key']
    elif case=='lost approval reply':
        tap(review)
        page.evaluate("data.over=true; data.drop='request_receipt_approval'")
        tap(save)
        tap('ap.desk.ask')
        expect(loc('.ap-desk')).to_contain_text(words['ap.desk.unknown'][lang])
        leave()
        page.goto(url)
        expect(loc('.ap-buy-summary')).to_contain_text('ROOM')
        expect(page.get_by_role('button',name=words[save][lang],exact=True)).to_have_count(0)
        tap('ap.desk.ask')
        expect(loc('.ap-desk')).to_contain_text(words['ap.desk.waitingWhy'][lang])
        calls=sent()
        assert [x['op'] for x in calls]==['open_delivery_note','register_delivery_note','b04_record_receipt_evidence','request_receipt_approval','request_receipt_approval']
        assert calls[-1]==calls[-2] and calls[-1]['idempotency_key'] and calls[-1]['scope_id']==ids['T']
    elif case in ('approval snapshot','approval replaced'):
        leave()
        if case=='approval snapshot': page.evaluate('data.stores=[data.z]')
        page.evaluate('''ids=>{data.requests=[{request_id:ids.OTHER,mine:true,state:'APPROVED',site_id:ids.S,
          asked_at:'2026-12-24T10:00:00Z',valid_until:'2032-12-24T10:00:00Z',receipt:{po_id:ids.PO,note_id:ids.NOTE,actual_at:'2026-12-24T10:00:00Z',
          receipt_lines:[{po_line_id:ids.LINE,uom_id:ids.KG,qty_received:'4',condition:'ACCEPTED',location_id:ids.A,lot_code:'BATCH-7',expiry_date:'2030-01-01'}]}}]}''',ids)
        visit()
        if case=='approval snapshot':
            assert not loc('.ap-desk-asked button:enabled').count(), 'cannot finish an approval for a removed store'
        else:
            loc('.ap-desk-asked button').click()
            expect(loc('.ap-buy-summary')).to_contain_text('ROOM')
            page.evaluate('id=>data.requests[0].request_id=id',ids['SAFE'])
            tap(save)
            expect(loc('#got-0-qty')).to_be_visible()
            assert not loc('.ap-buy-summary').count()
        assert not sent()
    elif case in ('changed during review','order changed','note opened','note registered','approval','read denied'):
        tap(review)
        page.evaluate({'changed during review':'data.stores=[data.z]','order changed':'data.wrongOrder=true',
                       'note opened':"data.removeAfter='open_delivery_note'",'note registered':"data.removeAfter='register_delivery_note'",
                       'approval':'data.over=true','read denied':'data.denied=true'}[case])
        tap(save)
        if case=='approval':
            expect(loc('.ap-desk')).to_contain_text(words['ap.desk.aboveTitle'][lang])
            page.evaluate('data.stores=[data.z]')
            tap('ap.desk.ask')
        expect(loc('.ap-desk [role=status]:not(.ap-desk-done)')).to_have_count(0)
        allowed={'note opened':1,'note registered':2,'approval':3}.get(case,0)
        actual=[x['op'] for x in sent()]
        assert actual==['open_delivery_note','register_delivery_note','b04_record_receipt_evidence'][:allowed],actual
        if case not in ('read denied','order changed'): expect(loc('#got-0-place')).to_have_value('')
        assert not loc('.ap-buy-summary').count()
    else:
        tap('ap.lot.another')
        loc('#got-1-condition').select_option('DAMAGED')
        loc('#got-1-qty').fill('1')
        loc('#got-1-place').select_option(ids['Z'])
        leave()
        page.evaluate('data.stores=[data.z,data.safe,data.a]')
        visit()
        expect(loc('#got-0-place')).to_have_value(ids['A'])
        leave()
        page.evaluate('ids=>data.stores=[{...data.z,location_code:"ROOM"},data.safe,{...data.a,site_id:ids.U}]',ids)
        visit()
        expect(loc('#got-0-place')).to_have_value('')
        expect(loc('#got-1-place')).to_have_value(ids['Z'])
        expect(loc('#got-0-qty')).to_have_value('4')
        expect(loc('#got-0-lot')).to_have_value('BATCH-7')
        expect(loc('#got-0-expiry')).to_have_value('2030-01-01')
        expect(loc('#got-1-condition')).to_have_value('DAMAGED')
        expect(loc('#got-1-qty')).to_have_value('1')
        tap(review)
        assert not loc('.ap-buy-summary').count(), 'removed store still reached review'
        expect(loc('.ap-desk [role=alert]')).to_contain_text(words['ap.desk.storeRule'][lang])
        leave()
        visit()
        check_form(review)
        expect(loc('#got-0-place')).to_have_value('')
        assert loc('#got-0-place option').evaluate_all('els=>els.map(x=>x.value)')==['',ids['Z']]
        loc('#got-0-place').select_option(ids['Z'])
        tap(review)
        check_form(save)
        tap('ap.buy.change')
        expect(loc('#got-0-place')).to_have_value(ids['Z'])
        assert not sent()
        tap(review)
        tap(save)
        expect(loc('.ap-desk-done')).to_contain_text(words['ap.desk.receiptPart'][lang])
        calls=sent()
        assert [x['op'] for x in calls]==['open_delivery_note','register_delivery_note','b04_record_receipt_evidence']
        assert all(x['tenant_id']==ids['T'] and x['scope_id']==ids['SS'] and x['input']['po_id']==ids['PO'] for x in calls)
        line=dict(po_line_id=ids['LINE'],uom_id=ids['KG'],location_id=ids['Z'])
        assert calls[-1]['input']['note_id']==ids['NOTE'] and calls[-1]['input']['receipt_lines']==[
            dict(line,condition='ACCEPTED',qty_received='4',lot_code='BATCH-7',expiry_date='2030-01-01'),
            dict(line,condition='DAMAGED',qty_received='1')]
    assert not errors,errors
    browser.close()
`,scenario],{stdio:['ignore','inherit','inherit']});
});

// R1: after an approved receipt commits, the scoped read no longer lists that request.
// Dropping its final reply must not turn the approved contents into an editable delivery.
test('B18 consumed approval: retain the sent receipt until explicit reconciliation',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
words=json.loads(Path('web/app-locales.json').read_text())['messages']
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as engine:
    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')
    page.set_default_timeout(6000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    home='https://receipt.invalid/#/o'
    page.goto(home)
    ids=page.evaluate(r'''async()=>{
      const {mountApp}=await import('/app-main.js');
      const id=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
      const [T,E,B,S,U,SS,UU,PO,LINE,KG,ITEM,A,Z,REQ,NOTE,USER,B2,S2,SS2]=Array.from({length:19},(_,i)=>id(i+1));
      const at='2026-12-24T10:00:00Z', line={po_line_id:LINE,uom_id:KG};
      const receipt={po_id:PO,note_id:NOTE,actual_at:at,receipt_lines:[
        {...line,location_id:A,qty_received:'11',condition:'ACCEPTED',lot_code:'FLOUR-23',expiry_date:'2030-01-01'},
        {...line,location_id:Z,qty_received:'1',condition:'DAMAGED'}]};
      const approval={request_id:REQ,state:'APPROVED',mine:true,site_id:S,asked_at:at,valid_until:'2032-01-01T00:00:00Z',receipt};
      const order={po_id:PO,order_code:'PO-2',state:'ORDERED',ordered_at:at,supplier_label:'Mill'};
      const op='b04_record_receipt_evidence',writes={[op]:'RecordReceiptEvidence',request_receipt_approval:'RecordReceiptEvidence',
        open_delivery_note:'OpenEvidenceIntent',register_delivery_note:'RegisterGoodsReceiptEvidence'};
      const reads=['hierarchy','status','my_authority','grant_places','purchase_orders','receipts'];
      const app=window.front=mountApp(document.querySelector('#app'));
      const data=window.data={requests:[approval],sent:[],effects:[],losses:1,allowed:true,scope:SS};
      const sites=()=>[[S,data.scope,'North'],[U,UU,'South']];
      const connect=window.signIn=async(subject=USER,tenant_id=T)=>app.connect({subject,
        workspaces:[{tenant_id,scope_id:tenant_id,scope_kind:'TENANT',name:'Demo'}],post:async(name,body)=>{
          const {input,scope_id}=body,ok=body=>({status:200,body:structuredClone(body)});
          if (name==='catalog') return ok({ops:Object.fromEntries([...reads,...Object.keys(writes)].map(x=>
            [x,{kind:writes[x]?'command':'read',outcome:'SUPPORTED',action:writes[x]}])),
            screens:{b04_purchase:{ops:Object.keys(writes),authority:Object.values(writes)}},explore:{ops:{}}});
          if (name==='hierarchy') return ok({rows:[{kind:'ENTITY',id:E,label:'Company',state:'ACTIVE',currency:'BDT'},
            ...[B,B2].map(id=>({kind:'BUSINESS',id,parent_id:E,label:id===B?'Bakery':'Other',state:'ACTIVE',subkind:'T01'})),
            ...sites().map(([id,,label])=>({kind:'SITE',id,parent_id:B,label,state:'ACTIVE'})),
            {kind:'SITE',id:S2,parent_id:B2,label:'North',state:'ACTIVE'}]});
          if (name==='grant_places') return ok({rows:[...sites(),[S2,SS2,'North']].map(([site_id,scope_id,label])=>
            ({kind:'PLACE',scope_kind:'SITE',site_id,scope_id,label,business_id:site_id===S2?B2:B,entity_id:E}))});
          if (name==='status') return ok({rows:[{tenant_id,scope_id:tenant_id,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]});
          if (name==='my_authority') {
            if (scope_id===SS) data.checked=structuredClone(input.actions);
            return ok({rows:input.actions.map(action_key=>({action_key,allowed:data.allowed,scope_id,tenant_id,fact:'SCOPED_ALLOW_FACT'}))});
          }
          if (name==='purchase_orders') {
            if (data.denied) return {status:403,body:{code:'not_authorized'}};
            if (!input.po_id) return ok({rows:[order],next_after:null,requests:[]});
            return ok({...order,rows:[{...line,line_no:1,item_id:ITEM,item_label:'Flour',unit:'kg',ordered:'10',remaining:'10',received:'0',by_lot:true,expiry_required:true}],
              places:[{location_id:A,location_kind:'STORE',location_code:'ROOM'},{location_id:Z,location_kind:'STORE',location_code:'SHELF'}],
              notes:[],requests:scope_id===SS?data.requests:[]});
          }
          if (!writes[name]) return ok({rows:[]});
          data.sent.push(structuredClone({name,...body}));
          if (name!==op) throw Error('unexpected write');
          const prior=data.effects.find(x=>x.key===body.idempotency_key);
          const result=prior??{key:body.idempotency_key,receipt:{command_receipt_id:id(50),result_id:id(51)}};
          if (!prior) data.effects.push(result);
          data.requests=[];
          if (data.losses>0) { data.losses--; throw Error('reply lost after commit'); }
          if (data.incomplete) return ok({status:'REPLAYED',receipt:{}});
          return ok({status:prior?'REPLAYED':'COMMITTED',receipt:result.receipt});
        }});
      await app.setProfile('EN');
      await connect();
      return {T,B,S,U,SS,UU,PO,REQ,NOTE,USER,receipt,op,approval,B2,S2};
    }''')
    loc=page.locator
    btn=lambda word: page.get_by_role('button',name=words[word]['EN'],exact=True)
    sent=lambda:page.evaluate('data.sent')
    url=home[:-1]+'b/'+ids['B']+'/s/'+ids['S']+'/stock/S07/f/'+ids['op']
    page.goto(url)
    loc('.ap-order').click()
    loc('.ap-desk-asked button').click()
    expect(loc('.ap-buy-summary')).to_have_count(2)
    btn('ap.desk.saveReceipt').click()
    expect(loc('.ap-desk')).to_contain_text(words['ap.desk.unknown']['EN'])
    assert len(sent())==1 and page.evaluate('!data.requests.length && data.effects.length===1')
    page.goto(home)
    expect(loc('.ap-desk')).to_have_count(0)
    page.goto(url)
    expect(loc('.ap-buy-summary,#got-0-qty').first).to_be_visible()
    actual=(len(sent()),loc('.ap-buy-summary').count(),btn('ap.retry').count(),loc('#got-0-qty:enabled').count())
    assert actual==(1,2,1,0),('sends, review lines, retry, editable qty',actual)
    original=sent()[0]
    assert original['idempotency_key'] and original==dict(name=ids['op'],input=ids['receipt'],tenant_id=ids['T'],
        scope_id=ids['SS'],idempotency_key=original['idempotency_key'])
    def leave():
        page.goto(home)
        expect(loc('.ap-desk')).to_have_count(0)
    def locked():
        expect(loc('.ap-buy-summary')).to_have_count(2)
        expect(loc('.ap-buy-summary').first).to_contain_text('FLOUR-23')
        expect(btn('ap.retry')).to_be_visible()
        assert not loc('.ap-desk :is(input,select)').count() and not btn('ap.desk.saveReceipt').count()
        assert not btn('ap.buy.change').count() and not btn('ap.desk.ask').count()
    def closed():
        expect(loc('.ap-desk [role=alert]').first).not_to_be_empty()
        assert not loc('.ap-buy-summary,#got-0-qty').count()
        assert 'FLOUR-23' not in loc('#app').inner_text()
    locked()
    for profile in ('BN','ENG_BNG','EN'):
        page.evaluate('l=>front.setProfile(l)',profile)
        expect(page.get_by_role('button',name=words['ap.retry'][profile],exact=True)).to_be_visible()
        for width in (320,360,390,411,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(profile,width)
            rects=loc('.ap-desk :is(button,a,select,input):visible').evaluate_all(
                'els=>els.map(el=>{const r=el.getBoundingClientRect();return [r.width,r.height]})')
            assert rects and min(min(pair) for pair in rects)>=44,(profile,width,rects)
            assert not re.search(r'[a-f0-9]{8}-[a-f0-9]{4}-|undefined|NaN|ap\.',loc('#app').inner_text())
    page.set_viewport_size(dict(width=390,height=844))
    # Changes between display and explicit retry must stop before the command.
    page.evaluate('data.allowed=false')
    btn('ap.retry').click()
    closed()
    assert sent()==[original]
    page.evaluate('data.allowed=true')
    btn('ap.retry').click()  # reread only
    locked()
    for change in ['data.denied=true','data.allowed=false','data.allowed=null','data.scope=ids.UU',
                   'data.requests=[{...ids.approval,request_id:ids.NOTE}]']:
        leave()
        page.evaluate('ids=>{'+change+'}',ids)
        page.goto(url)
        closed()
        assert sent()==[original]
        page.evaluate('ids=>{data.scope=ids.SS;data.denied=false;data.allowed=true;data.requests=[]}',ids)
    for other in (url.replace(ids['S'],ids['U']),url.replace(ids['B'],ids['B2']).replace(ids['S'],ids['S2'])):
        leave()
        page.goto(other)
        loc('.ap-order').click()
        expect(loc('#got-0-qty')).to_have_value('')
        assert 'FLOUR-23' not in loc('#app').inner_text() and not btn('ap.retry').count()
    # The business and site links to the original PO must share its lock.
    leave()
    page.goto(home[:-1]+'b/'+ids['B']+'/buying/B18/f/'+ids['op'])
    loc('#site').select_option(ids['S'])
    loc('.ap-order').click()
    expect(loc('.ap-buy-summary')).to_have_count(2)
    assert not loc('#got-0-qty').count() and not btn('ap.desk.saveReceipt').count()
    leave()
    page.goto(url)
    locked()
    assert sent()==[original]
    page.evaluate('data.losses=1;data.checked=null')
    btn('ap.retry').evaluate('b=>{b.click();b.click()}')
    locked()
    assert sent()==[original]*2 and page.evaluate('data.checked')==['RecordReceiptEvidence']
    leave()
    page.goto(url)
    locked()
    assert sent()==[original]*2
    btn('ap.retry').click()
    expect(loc('.ap-desk-done')).to_contain_text(words['ap.desk.receiptPart']['EN'])
    assert sent()==[original]*3 and page.evaluate('data.effects.length')==1
    # An approval that goes missing BEFORE the send is never eligible for recovery.
    def reopen():
        leave()
        page.evaluate('''async ids=>{
          await front.connect(null);
          Object.assign(data,{requests:[ids.approval],sent:[],effects:[],losses:1,allowed:true,incomplete:false});
          await signIn();
        }''',ids)
        page.goto(url)
        loc('.ap-order').first.click()
        loc('.ap-desk-asked button').click()
        expect(loc('.ap-buy-summary')).to_have_count(2)
    reopen()
    page.evaluate('data.requests=[]')
    btn('ap.desk.saveReceipt').click()
    expect(loc('#got-0-qty')).to_be_visible()
    assert not sent() and not btn('ap.retry').count()
    reopen()
    page.evaluate('data.allowed=false')
    btn('ap.desk.saveReceipt').click()
    closed()
    assert not sent()
    # A malformed 200 can retire sendAttempt's key without proving a receipt.
    # No later click may manufacture a replacement.
    reopen()
    btn('ap.desk.saveReceipt').click()
    locked()
    page.evaluate('data.incomplete=true')
    btn('ap.retry').click()
    closed()
    leave()
    page.goto(url)
    closed()
    btn('ap.retry').click()
    closed()
    assert len(sent())==2 and sent()[0]==sent()[1]
    # A different sign-in cannot inherit the review, even with the same route IDs.
    for switch in ['signIn(ids.REQ)','signIn(ids.USER,ids.REQ)','(front.connect(null),signIn())']:
        reopen()
        btn('ap.desk.saveReceipt').click()
        locked()
        leave()
        page.evaluate('async ids=>'+switch,ids)
        page.goto(url)
        loc('.ap-order').first.click()
        expect(loc('#got-0-qty')).to_have_value('')
        assert len(sent())==1 and 'FLOUR-23' not in loc('#app').inner_text() and not btn('ap.retry').count()
    assert not errors,errors
    browser.close()
`],{stdio:['ignore','inherit','inherit']});
});

// R3 · Real shell and native visibility changes. Only the network is synthetic.
for (const [stage,first] of [['PART_RECEIVED','1'],['PART_RECEIVED','2'],['RECEIVED','1'],['RECEIVED','2'],['ORDERED','1'],['ORDERED','late']]) {
  test('B18 trusted tab recovery · '+stage+(first==='late'?' late reply':' after loss '+first),()=>{
    execFileSync('python3',['-B','-c',String.raw`
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import os,sys,json
# P-119's disposable Chromium profile. Playwright's default focus emulation
# suppresses visibilitychange. Only attach to the browser just launched here.
from contextlib import contextmanager
import subprocess,tempfile,time,re

@contextmanager
def isolated(w):
    with tempfile.TemporaryDirectory(prefix='receipt-tab-') as d:
        args=[os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),'--headless','--user-data-dir='+d,'--no-first-run','--no-default-browser-check',
              '--disable-background-networking','--disable-default-apps','--disable-component-update','--disable-sync',
              '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost','--remote-debugging-address=127.0.0.1',
              '--remote-debugging-port=0','about:blank']
        child=subprocess.Popen(args,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,text=True)
        try:
            for msg in child.stderr:
                match=re.search(r'DevTools listening on ws://127[.]0[.]0[.]1:(\d+)/',msg)
                if match:break
                if 'FATAL' in msg or 'sandbox' in msg: print(msg.strip()[:230],flush=True)
            else:raise RuntimeError('Disposable test browser unavailable')
            b=w.chromium.connect_over_cdp('http://127.0.0.1:'+match[1],no_defaults=True)
            ctx=b.contexts[0]
            assert len(ctx.pages)==1 and ctx.pages[0].url=='about:blank'
            try:yield ctx
            finally:
                b.new_browser_cdp_session().send('Browser.close')
        finally:
            try:child.wait(timeout=3)
            except subprocess.TimeoutExpired:child.terminate();child.wait(timeout=3)
def switch(p):
    c=p.context.browser.new_browser_cdp_session()
    other=c.send('Target.createTarget',dict(url='about:blank',newWindow=False,background=False))
    c.send('Target.activateTarget',other)
    p.wait_for_function('document.hidden',polling=25)
    hidden=p.evaluate('document.hidden')
    p.bring_to_front()
    p.wait_for_function('!document.hidden',polling=25)
    c.send('Target.closeTarget',other)
    return hidden
def listen(p):
    p.evaluate("""()=>{
      window.returnProof=[];
      for(const k of ['pagehide','pageshow','visibilitychange']){
        const at=k==='visibilitychange'?document:window;
        at.addEventListener(k,e=>window.returnProof.push([e.type,e.isTrusted,document.visibilityState,e.persisted??null]))
      }
    }""")

origin='https://screen.invalid/'
key=lambda n:'11111111-1111-4111-8111-'+str(n).zfill(12)
T,E,B,S,SS,PO,LINE,KG,ITEM,A,REQ,NOTE,OTHER=map(key,range(1,14))
at='2026-12-24T10:00:00Z'
op='b04_record_receipt_evidence'
commands={op:'RecordReceiptEvidence','request_receipt_approval':'RecordReceiptEvidence',
          'open_delivery_note':'OpenEvidenceIntent','register_delivery_note':'RegisterGoodsReceiptEvidence'}
reads=['hierarchy','status','my_authority','grant_places','purchase_orders','receipts']
ops={k:dict(kind='command',outcome='SUPPORTED',action=a) for k,a in commands.items()}
ops.update({k:dict(kind='read',outcome='SUPPORTED') for k in reads})
workspace=dict(tenant_id=T,scope_id=T,scope_kind='TENANT',name='Demo')
order=dict(po_id=PO,order_code='PO-2',state='ORDERED',ordered_at=at,supplier_label='Mill')
line=dict(po_line_id=LINE,uom_id=KG)
receipt=dict(po_id=PO,note_id=NOTE,actual_at=at,receipt_lines=[
    dict(line,location_id=A,condition='ACCEPTED',qty_received='12',lot_code='FLOUR-23',expiry_date='2030-01-01')])
approval=dict(request_id=REQ,state='APPROVED',mine=True,site_id=S,asked_at=at,valid_until='2032-01-01T00:00:00Z',receipt=receipt)
words=json.loads(Path('web/app-locales.json').read_text())['messages']
writes=[];details=[];checks=[];errors=[]
stage,first=sys.argv[1:]
blocked=None;late=[]
def serve(r):
    q=r.request
    path=q.url.removeprefix(origin)
    if not q.url.startswith(origin):return r.abort()
    if q.method=='GET':
        if not path:
            html=Path('web/index.html').read_text().replace('<head>','<head><meta name="core10-auth" content="/test-provider">')
            return r.fulfill(content_type='text/html',body=html)
        if path=='api/v1/session':
            return r.fulfill(json=dict(authenticated=True,workspace=None,workspaces=[workspace],admitted_actions=[]))
        if '/' not in path and path.endswith(('.js','.css','.json')):return r.fulfill(path='web/'+path)
        return r.abort()
    name=path.split('/')[-1]
    body=q.post_data_json
    data=body.get('input',{})
    scope=body['scope_id']
    def ok(**values):return r.fulfill(json=values)
    if name=='catalog':return ok(ops=ops,screens=dict(b04_purchase=dict(ops=list(commands),authority=list(commands.values()))),explore=dict(ops={}))
    if name=='hierarchy':return ok(rows=[
        dict(kind='ENTITY',id=E,label='Company',state='ACTIVE',currency='BDT'),
        dict(kind='BUSINESS',id=B,parent_id=E,label='Bakery',state='ACTIVE',subkind='T01'),
        dict(kind='SITE',id=S,parent_id=B,label='North',state='ACTIVE')])
    if name=='status':return ok(rows=[dict(tenant_id=T,scope_id=T,synthetic=True,environment_kind='DEMO',
        synthetic_scope=True,production_allowed=False,outbound_allowed=False,operational_activation=False)])
    if name=='grant_places':return ok(rows=[dict(kind='PLACE',scope_kind='SITE',site_id=S,scope_id=SS,label='North',business_id=B,entity_id=E)])
    if name=='my_authority':
        if scope==SS:checks.append(data['actions'])
        return ok(rows=[dict(action_key=a,allowed=not (scope==SS and blocked=='denied'),fact='SCOPED_ALLOW_FACT',
            valid_to=at if scope==SS and blocked=='expired' else None,tenant_id=T,scope_id=scope) for a in data['actions']])
    if name=='purchase_orders':
        current=dict(order,state=stage) if writes else order
        other=dict(order,po_id=OTHER,order_code='PO-3')
        if not data.get('po_id'):
            return ok(rows=([current] if current['state']!='RECEIVED' else [])+[other],requests=[],next_after=None)
        details.append((scope,data['po_id']))
        target=data['po_id']==PO
        received='12' if target and writes and stage!='ORDERED' else '0'
        requests=[approval] if target and (not writes or stage=='ORDERED') else []
        if blocked=='conflict':requests=[dict(approval,request_id=key(77))]
        if blocked=='scope':current.update(scope_id=key(88))
        total=12 if stage=='RECEIVED' else 20
        return ok(**(current if target else other),rows=[dict(line,line_no=1,item_id=ITEM,item_label='Flour',unit='kg',
            ordered=str(total),received=received,remaining=str(total-int(received)),by_lot=True,expiry_required=True)],
            places=[dict(location_id=A,location_kind='STORE',location_code='ROOM')],notes=[],requests=requests)
    if name in commands or 'idempotency_key' in body:
        writes.append((name,q.post_data))
        if first=='late':return late.append(r)
        if len(writes)<=2:return r.abort()
        # An ORDERED PO still has its approval. Only a deliberate retry can record it.
        return ok(status='COMMITTED' if stage=='ORDERED' else 'REPLAYED',receipt=dict(command_receipt_id=key(50),result_id=key(51)))
    return ok(rows=[])
with sync_playwright() as pw, isolated(pw) as ctx:
    p=ctx.pages[0]
    p.set_default_timeout(5000)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.route('**/*',serve)
    p.add_init_script("""window.actor='invented-A';window.supabase={AuthClient:class {
       onAuthStateChange(callback){window.authEvent=callback}
       async getSession(){return {data:{session:{user:{id:actor},access_token:'isolated-synthetic'}}}}
    }}""")
    p.goto(origin+'#/o')
    p.bring_to_front()
    p.select_option('#language','EN')
    p.goto(origin+'#/b/'+B+'/s/'+S+'/stock/S07/f/'+op)
    btn=lambda k:p.get_by_role('button',name=words[k]['EN'],exact=True)
    p.locator('.ap-order').filter(has_text='PO-2').click()
    p.locator('.ap-desk-asked button').click()
    listen(p)
    def tab():
        with p.expect_response(origin+'api/v1/session') as session:
            assert switch(p)
        assert session.value.status==200
        assert p.evaluate('returnProof.slice(-2)')==[['visibilitychange',True,'hidden',None],['visibilitychange',True,'visible',None]]
    def private():
        assert not p.locator('.ap-buy-summary,#got-0-qty').count()
        assert 'FLOUR-23' not in p.locator('#app').inner_text()
        assert not btn('ap.desk.saveReceipt').count()
    if first=='late':
        # An in-flight command and even its eventual reply must not cross a session change.
        with p.expect_request(origin+'api/v1/workspace/'+op):
            btn('ap.desk.saveReceipt').click()
        tab()
        expect(p.locator('.ap-desk [role=alert]').first).not_to_be_empty()
        private()
        p.evaluate("window.actor='different-user'")
        tab()
        expect(p.locator('#retry')).to_be_visible()
        private()
        p.locator('#retry').click()
        expect(p.locator('.ap-order')).to_have_count(2)
        private()
        assert len(late)==1
        with p.expect_response(origin+'api/v1/workspace/'+op):
            late[0].fulfill(json=dict(status='COMMITTED',receipt=dict(command_receipt_id=key(50),result_id=key(51))))
        p.locator('.ap-order').filter(has_text='PO-3').click()
        expect(p.locator('#got-0-qty')).to_have_value('')
        assert not p.locator('.ap-desk-done,.ap-buy-summary').count() and len(writes)==1 and not errors
        sys.exit(0)
    for n in (1,2):
        btn('ap.desk.saveReceipt' if n==1 else 'ap.retry').click()
        expect(p.locator('.ap-desk')).to_contain_text(words['ap.desk.unknown']['EN'])
        assert len(writes)==n and writes==[writes[0]]*n
        if n<int(first):continue
        before=len(details),len(checks)
        tab()
        expect(p.locator('.ap-buy-summary,.ap-order,#got-0-qty').first).to_be_visible()
        found=(len(writes),p.locator('.ap-buy-summary').count(),btn('ap.retry').count(),p.locator('#got-0-qty').count())
        assert found==(n,1,1,0),(stage,n,'writes, review, retry, edit',found)
        assert (SS,PO) in details[before[0]:] and ['RecordReceiptEvidence'] in checks[before[1]:]
        assert not btn('ap.desk.saveReceipt').count() and not btn('ap.buy.change').count()
        expect(p.locator('.ap-buy-summary')).to_contain_text('FLOUR-23')
    name,body=writes[0]
    sent=json.loads(body)
    assert name==op and sent['idempotency_key'] and sent==dict(tenant_id=T,scope_id=SS,input=receipt,idempotency_key=sent['idempotency_key'])
    assert all(v not in p.evaluate('JSON.stringify([localStorage,sessionStorage,document.cookie,location.href])')
               for v in ['FLOUR-23',NOTE,REQ,sent['idempotency_key']])
    if first=='1':
        # A fulfilled PO is not in the open list, but can still be reached after other work.
        btn('ap.back').click()
        expect(p.locator('.ap-order')).to_have_count(2)
        p.locator('.ap-order').filter(has_text='PO-3').click()
        expect(p.locator('#got-0-qty')).to_have_value('')
        assert 'FLOUR-23' not in p.locator('#app').inner_text()
        btn('ap.back').click()
        p.locator('.ap-order').filter(has_text='PO-2').click()
        expect(p.locator('.ap-buy-summary')).to_contain_text('FLOUR-23')
        assert len(writes)==2
    if stage=='RECEIVED' and first=='2':
        for blocked in ['denied','expired','scope','conflict']:
            tab()
            expect(p.locator('.ap-desk [role=alert]').first).not_to_be_empty()
            private()
            assert len(writes)==2
        blocked=None
        tab()
        expect(p.locator('.ap-buy-summary')).to_have_count(1)
        dev=ctx.new_cdp_session(p)
        for profile in ['BN','ENG_BNG','EN']:
            p.select_option('#ap-form-language',profile)
            expect(p.get_by_role('button',name=words['ap.retry'][profile],exact=True)).to_be_visible()
            for width in (320,360,390,411,1280):
                dev.send('Emulation.setDeviceMetricsOverride',dict(width=width,height=844,deviceScaleFactor=1,mobile=width<768))
                assert p.evaluate('innerWidth')==width and p.evaluate('document.documentElement.scrollWidth<=innerWidth')
                rects=p.locator('.ap-desk :is(button,a,input,select):visible').evaluate_all(
                    'els=>els.map(e=>[e.getBoundingClientRect().width,e.getBoundingClientRect().height])')
                assert rects and min(min(pair) for pair in rects)>=44,(profile,width,rects)
        assert len(writes)==2
    btn('ap.retry').click()
    expect(p.locator('.ap-desk-done')).to_be_visible()
    assert writes==[writes[0]]*3 and not errors,errors
`,stage,first],{stdio:['ignore','inherit','inherit']});
  });
}

// A submitted request is a reference, never proof of approval. Stay on the same
// receipt and change only what the next scoped read reports.
test('B18 same-form approval binds the submitted ID, note and ordered splits before delivery',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
words=json.loads(Path('web/app-locales.json').read_text())['messages']
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as engine:
    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')
    page.set_default_timeout(6000)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.route('**/*',serve)
    def begin(mode):
      page.goto('about:blank')
      page.goto('https://receipt.invalid/#/o')
      return page.evaluate(r'''async mode=>{
      const {mountApp}=await import('/app-main.js');
      const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
      const [T,E,B,S,U,SS,UU,PO,LINE,KG,ITEM,A,Z,SAFE,NOTE,INTENT,OTHER]=Array.from({length:17},(_,i)=>id(i+1));
      const sites=[[S,SS,'North'],[U,UU,'South']],at='2026-12-24T10:00:00Z';
      const store=(location_id,location_code)=>({location_id,location_code,location_kind:'STORE'});
      const a=store(A,'ROOM'),z=store(Z,'SHELF'),safe={...store(SAFE,'SAFE'),location_kind:'SAFE'};
      const line={po_line_id:LINE,line_no:1,item_id:ITEM,item_label:'Flour',unit:'kg',uom_id:KG,ordered:'10',remaining:'10',received:'0',by_lot:true,expiry_required:true};
      const po={po_id:PO,order_code:'PO-1',state:'ORDERED',ordered_at:at,supplier_label:'Mill'};
      const data=window.data={sent:[],reads:0,allow:true,requests:[],notes:[],checks:0};
      const record='b04_record_receipt_evidence',req=id(18);
      const reads=['hierarchy','status','my_authority','grant_places','purchase_orders','receipts'];
      const writes={open_delivery_note:'OpenEvidenceIntent',register_delivery_note:'RegisterGoodsReceiptEvidence',
        b04_record_receipt_evidence:'RecordReceiptEvidence',request_receipt_approval:'RecordReceiptEvidence'};
      const app=window.front=mountApp(document.querySelector('#app'));
      await app.setProfile('EN');
      await app.connect({subject:id(19),workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,body)=>{
        const {scope_id,input}=body,ok=body=>({status:200,body});
        if (op==='catalog') return ok({ops:Object.fromEntries([...reads,...Object.keys(writes)].map(x=>[x,{kind:writes[x]?'command':'read',outcome:'SUPPORTED',action:writes[x]}])),
          screens:{b04_purchase:{ops:Object.keys(writes),authority:Object.values(writes)}},explore:{ops:{}}});
        if (op==='hierarchy') return ok({rows:[{kind:'ENTITY',id:E,label:'Company',state:'ACTIVE',currency:'BDT'},
          {kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},...sites.map(([id,,label])=>({kind:'SITE',id,parent_id:B,label,state:'ACTIVE'}))]});
        if (op==='grant_places') return ok({rows:sites.map(([site_id,scope_id,label])=>({kind:'PLACE',scope_kind:'SITE',site_id,scope_id,label,business_id:B,entity_id:E}))});
        if (op==='status') return ok({rows:[{tenant_id:T,scope_id:T,synthetic:true,environment_kind:'DEMO',
          synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]});
        if (op==='my_authority') {
          if (scope_id===SS) data.checks++;
          return ok({rows:input.actions.map(action_key=>({action_key,allowed:data.allow,fact:'SCOPED_ALLOW_FACT',scope_id,tenant_id:T}))});
        }
        if (op==='purchase_orders') {
          if (!input.po_id) return ok({rows:[po],next_after:null,requests:[]});
          data.reads++;
          return ok(structuredClone({...po,scope_id,rows:[line],places:[a,z],notes:data.notes,requests:data.requests,...data.changed}));
        }
        if (!writes[op]) return ok({rows:[]});
        data.sent.push(structuredClone({op,...body}));
        const done=receipt=>ok({status:'COMMITTED',receipt:{command_receipt_id:id(20),result_id:id(21),...receipt}});
        if (op==='open_delivery_note') return done({intent_id:INTENT});
        if (op==='register_delivery_note') return done({artifact_id:NOTE});
        if (op===record && data.sent.length===3) return {status:409,body:{reason:'RECEIPT_ABOVE_ORDER_HELD'}};
        if (op==='request_receipt_approval') {
          const {valid_until,...receipt}=structuredClone(input);
          data.notes=[{note_id:NOTE,note_no:'DN-6',site_id:S}];
          data.requests=[{request_id:req,site_id:S,note_no:'DN-6',mine:true,state:'SUBMITTED',valid_until,receipt}];
          // Even an exact match to a different returned ID must not be used.
          if (mode==='missing ID') data.requests[0].request_id=id(20);
          if (mode==='result ID') data.requests[0].request_id=id(21);
          return done({state:'SUBMITTED',action_key:'RecordReceiptEvidence',
            ...(['missing ID','result ID'].includes(mode)?{}:{approval_request_id:req})});
        }
        if (mode==='loss' && data.sent.length===5) {
          data.requests=[]; data.notes=[];
          throw Error('reply lost');
        }
        return done({});
      }});
      return {B,S,U,SS,UU,PO,NOTE,A,Z,OTHER,KG,record};
    }''',mode)
    loc=page.locator
    btn=lambda k:page.get_by_role('button',name=words[k]['EN'],exact=True)
    def review(mode):
        ids=begin(mode)
        page.goto('https://receipt.invalid/#/b/'+ids['B']+'/s/'+ids['S']+'/stock/S07/f/'+ids['record'])
        loc('.ap-order').click()
        loc('#noteNo').fill('DN-6')
        loc('#got-0-qty').fill('11')
        loc('#got-0-place').select_option(ids['A'])
        loc('#got-0-lot').fill('LOT-6')
        loc('#got-0-expiry').fill('2030-01-01')
        btn('ap.lot.another').click()
        loc('#got-1-condition').select_option('DAMAGED')
        loc('#got-1-place').select_option(ids['Z'])
        loc('#got-1-qty').fill('1')
        btn('ap.desk.reviewReceipt').click()
        btn('ap.desk.saveReceipt').click()
        btn('ap.desk.ask').click()
        expect(loc('.ap-desk')).to_contain_text(words['ap.desk.waitingWhy']['EN'])
        return ids
    def save():
        btn('ap.desk.saveReceipt').click()
        expect(loc('.ap-desk [role=status]:not(.ap-desk-done)')).to_have_count(0)
    conflicts={
        'missing ID':'', 'result ID':'', 'absent':'data.requests=[]', 'pending':"x.state='SUBMITTED'",
        'replaced':'x.request_id=i.OTHER', 'ambiguous':'data.requests.push(structuredClone(x))',
        'same note':'data.requests.push({...x,request_id:i.OTHER})', 'no authority':'data.allow=false',
        'expired':"x.valid_until='2000-01-01T00:00:00Z'", 'wrong receiver':'x.mine=false',
        'scope':'data.changed={scope_id:i.UU}', 'site':'x.site_id=i.U', 'PO':'r.po_id=i.OTHER',
        'note':'r.note_id=i.OTHER', 'note provenance':'data.notes[0].site_id=i.U',
        'note number':"data.notes[0].note_no='DN-7'", 'time':"r.actual_at='2026-01-01T00:00:00Z'",
        'line':'z.po_line_id=i.OTHER','unit':'z.uom_id=i.OTHER', 'store':'z.location_id=i.Z',
        'quantity':"z.qty_received='12'", 'split':'r.receipt_lines.pop()', 'order':'r.receipt_lines.reverse()',
        'condition':"z.condition='DAMAGED'",'lot':"z.lot_code='LOT-7'",'expiry':"z.expiry_date='2031-01-01'"}
    for mode,change in conflicts.items():
        ids=review(mode)
        page.evaluate("i=>{const x=data.requests[0],r=x.receipt,z=r.receipt_lines[0];x.state='APPROVED';"+change+"}",ids)
        before=page.evaluate('data.sent')
        assert [x['op'] for x in before]==['open_delivery_note','register_delivery_note',ids['record'],'request_receipt_approval']
        save()
        assert page.evaluate('data.sent')==before,mode
        assert not loc('.ap-desk-done').count(),mode
    ids=review('loss')
    save()
    assert len(page.evaluate('data.sent'))==4
    expect(loc('.ap-desk')).to_contain_text(words['ap.desk.waitingWhy']['EN'])
    page.evaluate("""()=>{
      const x=data.requests[0], reverse=o=>Object.fromEntries(Object.entries(o).reverse());
      x.state='APPROVED';
      x.receipt=reverse(x.receipt);
      x.receipt.receipt_lines=x.receipt.receipt_lines.map(reverse);
      data.checks=0; data.reads=0;
    }""")
    save()
    expect(btn('ap.retry')).to_be_visible()
    assert page.evaluate('data.checks>0 && data.reads>0 && data.sent.length===5')
    assert not loc('#got-0-qty').count() and not btn('ap.desk.saveReceipt').count()
    btn('ap.retry').click()
    expect(loc('.ap-desk-done')).to_be_visible()
    commands=page.evaluate('data.sent')
    assert len(commands)==6 and commands[4]==commands[5] and commands[4]['idempotency_key']
    assert commands[4]['op']==ids['record'] and commands[4]['scope_id']==ids['SS']
    asked=commands[3]['input']
    assert asked.pop('valid_until') and commands[4]['input']==commands[2]['input']==asked
    assert len(asked['receipt_lines'])==2 and not errors,errors
    browser.close()
`],{stdio:['ignore','inherit','inherit']});
});

// Approval and receiver permission have separate deadlines.
test('B18 approval must outlive the final receiver lookup on Save and recovery',()=>{
  execFileSync('python3',['-B','-c',String.raw`
import os,json
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
words=json.loads(Path('web/app-locales.json').read_text())['messages']
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as engine:
    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    loc=page.locator
    btn=lambda k:page.get_by_role('button',name=words[k]['EN'],exact=True)
    failures=[]
    for mode in ('stay','reopen','retry','redisplay','valid','consumed'):
        page.goto('about:blank')
        page.goto('https://receipt.invalid/#/o')
        url=page.evaluate(r'''async mode=>{
          const {mountApp}=await import('/app-main.js');
          const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
          const [T,E,B,S,SS,PO,NOTE,LINE,A,REQ]=Array.from({length:10},(_,i)=>id(i+1));
          const record='b04_record_receipt_evidence',action='RecordReceiptEvidence';
          const writes={open_delivery_note:'OpenEvidenceIntent',register_delivery_note:'RegisterGoodsReceiptEvidence',
            [record]:action,request_receipt_approval:action};
          const reads=['hierarchy','status','my_authority','grant_places','purchase_orders','receipts'];
          const at='2026-12-24T10:00:00Z';
          const row={po_line_id:LINE,line_no:1,item_id:id(20),item_label:'Flour',unit:'kg',uom_id:id(21),ordered:'10',remaining:'10',received:'0'};
          const po={po_id:PO,order_code:'PO-5',state:'ORDERED',ordered_at:at,supplier_label:'Mill'};
          const approval=receipt=>({request_id:REQ,receipt,site_id:S,note_no:'DN-5',mine:true,
            asked_at:at,state:'APPROVED',valid_until:new Date(Date.now()+60000).toISOString()});
          const d=window.data={writes:[],commands:[],effects:0,events:[],notes:[{note_id:NOTE,note_no:'DN-5',site_id:S,registered_at:at}]};
          if (mode!=='stay') d.approval=approval({po_id:PO,note_id:NOTE,actual_at:at,
            receipt_lines:[{po_line_id:LINE,uom_id:row.uom_id,location_id:A,qty_received:'12',condition:'ACCEPTED'}]});
          const app=mountApp(document.querySelector('#app'));
          await app.setProfile('EN');
          await app.connect({subject:id(19),workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,body)=>{
            const {scope_id,input}=body,ok=body=>({status:200,body});
            if (op==='catalog') return ok({ops:Object.fromEntries([...reads,...Object.keys(writes)].map(x=>[x,{kind:writes[x]?'command':'read',outcome:'SUPPORTED',action:writes[x]}])),
              screens:{b04_purchase:{ops:Object.keys(writes),authority:Object.values(writes)}},explore:{ops:{}}});
            if (op==='hierarchy') return ok({rows:[{kind:'ENTITY',id:E,label:'Company',state:'ACTIVE',currency:'BDT'},
              {kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},
              {kind:'SITE',id:S,parent_id:B,label:'North',state:'ACTIVE'}]});
            if (op==='grant_places') return ok({rows:[{kind:'PLACE',scope_kind:'SITE',site_id:S,scope_id:SS,business_id:B,entity_id:E}]});
            if (op==='status') return ok({rows:[{tenant_id:T,scope_id:T,synthetic:true,environment_kind:'DEMO',
              synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]});
            if (op==='purchase_orders') {
              if (!input.po_id) return ok({rows:[po],next_after:null,requests:[]});
              if (d.arm && input.po_id===PO && scope_id===SS && d.approval?.state==='APPROVED') {
                d.arm=false;
                d.deadline=Date.now()+(mode==='valid'?60000:1500);
                d.approval.valid_until=new Date(d.deadline).toISOString();
                d.events.push('approved PO');
              }
              return ok(structuredClone({...po,scope_id,rows:[row],places:[{location_id:A,location_code:'ROOM',location_kind:'STORE'}],
                notes:d.notes,requests:d.approval?[d.approval]:[]}));
            }
            if (op==='my_authority') {
              if (d.deadline && !d.entered && scope_id===SS && input.actions.length===1 && input.actions[0]===action) {
                d.entered=Date.now();
                d.events.push('authority');
                // Only this reply is held. The page and server use real elapsed time.
                if (mode!=='valid') await new Promise(resolve=>setTimeout(resolve,Math.max(0,d.deadline-Date.now())+30));
                d.released=Date.now();
                d.events.push('allowed');
              }
              return ok({rows:input.actions.map(action_key=>({action_key,allowed:true,fact:'SCOPED_ALLOW_FACT',scope_id,tenant_id:T}))});
            }
            if (!writes[op]) return ok({rows:[]});
            d.writes.push(op);
            const done=extra=>ok({status:'COMMITTED',receipt:{command_receipt_id:id(30),result_id:id(31),...extra}});
            if (op==='request_receipt_approval') {
              const {valid_until,...receipt}=input;
              d.approval=approval(structuredClone(receipt));
              return done({state:'SUBMITTED',action_key:action,approval_request_id:REQ});
            }
            if (op!==record) throw Error('unexpected note write');
            d.commands.push(structuredClone(body));
            if (!d.approval && mode==='stay') return {status:409,body:{reason:'RECEIPT_ABOVE_ORDER_HELD'}};
            if (d.commands.length===1 && ['retry','redisplay','consumed'].includes(mode)) {
              if (mode==='consumed') {d.approval=null;d.notes=[];d.effects++;}
              throw Error('lost response');
            }
            if (mode!=='consumed') d.effects++;
            return done({});
          }});
          return 'https://receipt.invalid/#/b/'+B+'/s/'+S+'/stock/S07/f/'+record;
        }''',mode)
        page.goto(url)
        loc('.ap-order').click()
        if mode=='stay':
            loc('#got-0-qty').fill('12')
            loc('#got-0-place').select_option(label='ROOM')
            btn('ap.desk.reviewReceipt').click()
            btn('ap.desk.saveReceipt').click()
            btn('ap.desk.ask').click()
            expect(loc('.ap-desk')).to_contain_text(words['ap.desk.waitingWhy']['EN'])
        else:
            loc('.ap-desk-asked button').click()
        expect(loc('.ap-buy-summary')).to_have_count(1)
        if mode in ('retry','redisplay','consumed'):
            btn('ap.desk.saveReceipt').click()
            expect(loc('.ap-desk')).to_contain_text(words['ap.desk.unknown']['EN'])
        if mode=='redisplay':
            page.goto('https://receipt.invalid/#/o')
            expect(loc('.ap-desk')).to_have_count(0)
        before=page.evaluate('data.writes')
        assert before.count('b04_record_receipt_evidence')==(0 if mode in ('reopen','valid') else 1)
        page.evaluate("data.arm=true")
        if mode=='redisplay': page.goto(url)
        else: btn('ap.retry' if mode in ('retry','consumed') else 'ap.desk.saveReceipt').click()
        if mode!='consumed':
            page.wait_for_function('!!data.released')
        expect(loc('.ap-desk [role=status]:not(.ap-desk-done)')).to_have_count(0)
        d=page.evaluate('data')
        if mode!='consumed':
            assert d['events']==['approved PO','authority','allowed'] and d['entered']<d['deadline']
            assert (d['released']>=d['deadline'])==(mode!='valid')
            print(mode,'authority ms relative to expiry',d['entered']-d['deadline'],d['released']-d['deadline'],flush=True)
        if mode in ('valid','consumed'):
            expect(loc('.ap-desk-done')).to_be_visible()
            assert d['effects']==1 and d['writes']==before+['b04_record_receipt_evidence']
            if mode=='consumed': assert d['commands'][0]==d['commands'][1] and d['commands'][0]['idempotency_key']
            continue
        leaked=loc('.ap-buy-summary,#got-0-qty,.ap-desk-done').count()
        print(mode,'writes',len(before),len(d['writes']),'receipts',len(d['commands']),'effects',d['effects'],'visible',leaked,flush=True)
        if d['writes']!=before or d['effects'] or leaked or btn('ap.desk.saveReceipt').count():
            failures.append(mode)
            continue
        expect(loc('.ap-desk')).to_contain_text(words['ap.no.changed']['EN'])
        expect(loc('.ap-desk')).not_to_contain_text(words['ap.desk.unknown']['EN'])
        if mode=='retry':
            # A blocked retry must retain the original lock. A later read with no
            # approval can restore the review but must not send or infer success.
            page.evaluate('data.approval=null; data.notes=[]')
            btn('ap.retry').click()
            expect(loc('.ap-desk')).to_contain_text(words['ap.desk.unknown']['EN'])
            assert page.evaluate('data.writes')==before and not loc('#got-0-qty,.ap-desk-done').count()
            btn('ap.retry').click()
            expect(loc('.ap-desk-done')).to_be_visible()
            after=page.evaluate('data')
            assert after['commands']==d['commands']*2 and after['effects']==1
            assert after['writes']==before+['b04_record_receipt_evidence']
    assert not errors,errors
    browser.close()
    assert not failures,failures
`],{stdio:['ignore','inherit','inherit']});
});
