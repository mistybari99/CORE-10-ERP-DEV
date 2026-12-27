// Slice 1 (Center H-21.32, K-144, K-145): the supplier's bill (B19), the bank account and the bank payment (B41), the use of an advance (B21).
// The browser part runs the real app against a scripted server; tests/app-slice1-live.test.mjs runs the same pages against PostgreSQL.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {billAllocations,decimalLess,decimalSum,leftToBill,refusalText,validMoney} from '../web/app-buying.js';
import {deskOps,stepOps} from '../web/app-actions.js';
import {CONSOLE_SCREENS} from '../src/workspace-console-route.ts';
import {MENU,screenOps,taskOps,validReport} from '../web/app-main.js';

test('A bill line takes the received goods oldest first, in the unit of the order, and never more than is left',()=>{
  const kg={po_line_id:'l',uom_id:'kg'},got=(receipt_line_id,received,left,base_uom_id='kg',po_line_id='l')=>({receipt_line_id,received,left,base_uom_id,po_line_id});
  const plain=(row,list,qty)=>billAllocations(row,list,qty).map(x=>[x.receipt_line_id,x.quantity,x.uom_id]);
  assert.deepEqual(plain(kg,[got('a','10','10'),got('b','5','5')],'12'),[['a','10','kg'],['b','2','kg']]);
  assert.deepEqual(plain(kg,[got('a','10','2.5'),got('b','5','5')],'3'),[['a','2.5','kg'],['b','0.5','kg']]);
  assert.deepEqual(plain(kg,[got('a','10','10'),got('x','9','9','kg','other')],'10'),[['a','10','kg']],'another line of the order keeps its goods');
  // More than came: all of it is named, and the server keeps the bill because the quantities differ.
  assert.deepEqual(plain(kg,[got('a','10','8')],'12'),[['a','8','kg']]);
  // Ordered in sacks of 50 kg: what is left is known in kg, the bill speaks of sacks.
  const sack={po_line_id:'l',uom_id:'sack'};
  assert.deepEqual(plain(sack,[got('a','4','200'),got('b','2','100')],'5'),[['a','4','sack'],['b','1','sack']]);
  assert.deepEqual(plain(sack,[got('a','4','50'),got('b','2','100')],'2'),[['a','1','sack'],['b','1','sack']],'three sacks of the first receipt were billed before');
});
test('What is left to bill is said in the unit the bill is asked in, with the unit of the stock beside it',()=>{
  const line={uom_id:'dozen',unit:'dozen'}, say=(n,unit)=>n+' '+unit, got=(left,left_in_order_unit,more)=>({po_line_id:'l',receipt_line_id:'a',received:left,left,left_in_order_unit,base_uom_id:'pc',base_unit:'pc',...more});
  assert.equal(leftToBill(line,[got('60','5')],say),'5 dozen (60 pc)');
  assert.equal(leftToBill(line,[got('60','5'),got('6','0.5')],say),'5.5 dozen (66 pc)');
  assert.equal(leftToBill({uom_id:'pc',unit:'pc'},[got('60','60')],say),'60 pc');
  assert.equal(leftToBill(line,[got('60','5'),got('55',null)],say),null,'55 pieces are no number of dozens: it is not guessed');
  // Goods that came counted in pieces, on an order in dozens: the bill takes the dozens the server says are left, not one dozen for each piece.
  const row={po_line_id:'l',uom_id:'dozen'};
  assert.deepEqual(billAllocations(row,[got('24','2'),got('36','3',{receipt_line_id:'b'})],'4').map(x=>[x.receipt_line_id,x.quantity,x.uom_id]),[['a','2','dozen'],['b','2','dozen']]);
});
test('Money is added and taken away exactly',()=>{
  assert.equal(decimalSum(['0.1','0.2','600']),'600.3');
  assert.equal(decimalSum([]),'0');
  assert.equal(decimalLess('700.5','600'),'100.5');
  assert.equal(decimalLess('600','600'),'0');
  assert.equal(decimalLess('600','600.000001'),null);
  for (const [value,ok] of [['1',true],['0.000001',true],['0',false],['1.1234567',false],['01',false],['-1',false],['',false],[undefined,false]]) assert.equal(validMoney(value),ok,value);
});
test('A bill, payment or advance that is refused or kept says why in its own words',()=>{
  for (const [reason,word] of [['supplier_invoice_price_mismatch','billPrice'],['supplier_invoice_allocation_mismatch','billQty'],['supplier_invoice_over_limit','billLimit'],['supplier_invoice_number_similar','billLike'],
    ['supplier_invoice_duplicate','billTwice'],['INVOICE_RELEASE_HELD','billFix'],['BANK_ACCOUNT_NEEDS_REVIEW','approval'],['bank_account_ledger_account_taken','kind'],['supplier_payment_duplicate_reference','payTwice'],
    ['PAYMENT_BEFORE_BILL_HELD','payEarly'],['PAYMENT_ADVANCE_SITE_HELD','payShop'],['ADVANCE_OTHER_SHOP_HELD','payShop'],['allocate_open_item_above_advance','payAbove'],['supplier_payment_evidence_mismatch','payPaper']])
    assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('Each page has one place in the menu, and an advance to a supplier is not listed among what customers owe',()=>{
  const ops=Object.fromEntries(Object.keys(deskOps).map(op=>[op,{kind:'command',outcome:'SUPPORTED',action:'X'}])), at=id=>MENU.find(x=>x.id===id);
  for (const [op,id] of [['b04_match_supplier_invoice','B19'],['supplier_invoices','B19'],['b04_record_manual_bank_tender','B41'],['bank_accounts','B41'],['b04_allocate_open_item','B21']])
    assert.ok(taskOps({ops},at(id)).includes(op),op);
  assert.ok(!screenOps({ops},at('B37')).includes('b04_allocate_open_item'));
  for (const [op,id] of [['b04_resolve_invoice_match','B19'],['register_bank_advice','B41'],['request_advance_use_approval','B21']])
    assert.ok(stepOps.includes(op) && screenOps({ops},at(id)).includes(op) && !taskOps({ops},at(id)).includes(op),op);
});
test('The use of an advance is a line of its own in the payments report',()=>{
  const business='11111111-1111-4111-8111-111111111111';
  const row={business_id:business,site_id:null,supplier_label:'Mill',currency:'BDT',amount:'10',kind:'ADVANCE_USED'};
  assert.ok(validReport({as_of:'2026-12-24T10:00:00Z',complete:true,rows:[row]},{level:'b',business},'t','supplier_payments'));
});
test('A bill, its answer, a bank account, a payment and an advance run from the screen, each step once and at its own place',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os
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
  const [T,E,ES,B,S,S2,SUP,KG]=[1,2,3,4,5,6,7,8].map(u), id=x=>'a'+String(x).repeat(7)+'-0000-4000-8000-000000000000';
  const [PO,LINE,REC,GOT,BILL,ALIKE,REQ,REVIEW,BANK]=[1,2,3,4,5,6,7,8,9].map(id), LEDGER='b0000000-0000-4000-8000-000000000000',DOC='b1000000-0000-4000-8000-000000000000',ITEM1='b2000000-0000-4000-8000-000000000000',
    ITEM2='b3000000-0000-4000-8000-000000000000',TENDER='b4000000-0000-4000-8000-000000000000',INTENT='b5000000-0000-4000-8000-000000000000';
  Object.assign(window,{ids:{T,E,ES,B,S,S2,SUP,PO,LINE,REC,GOT,BILL,ALIKE,REQ,REVIEW,BANK,LEDGER,DOC,ITEM1,ITEM2,TENDER,INTENT},sent:[],
    world:{held:null,posted:false,answered:[],banks:false,bankAsk:null,doc:null,approved:false,paid:false,used:false,keep:false,ask:null,drop:null}});
  const at='2026-12-24T10:00:00Z',ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REQ,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const list=(input,rows)=>({as_of:at,snapshot:'f'.repeat(64),page:0,next_page:null,complete:true,business_id:input.business_id,site_id:input.site_id??null,rows});
  const reads=['hierarchy','status','my_authority','grant_places','my_requests','supplier_invoices','bank_accounts','supplier_payment_desk','supplier_bills','supplier_payables','supplier_payments'];
  const commands={b04_match_supplier_invoice:'MatchSupplierInvoice',b04_resolve_invoice_match:'ResolveInvoiceMatch',request_bank_account:'RegisterBankAccount',register_bank_account:'RegisterBankAccount',
    open_bank_advice:'OpenEvidenceIntent',register_bank_advice:'RegisterBankPaymentEvidence',request_supplier_payment_approval:'RecordManualBankTender',b04_record_manual_bank_tender:'RecordManualBankTender',
    request_advance_use_approval:'AllocateOpenItem',b04_allocate_open_item:'AllocateOpenItem'};
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const bill=(open_item_id,bill_number,site_id,site_label,open)=>({open_item_id,bill_number,bill_date:'2026-12-20',due_date:'2026-12-20',posted_at:at,business_id:B,business_label:'Bakery',site_id,site_label,currency:'BDT',amount:'600',open});
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},{kind:'SITE',id:S,parent_id:B,label:'North WH-1',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:ES,scope_kind:'ENTITY',label:'Synthetic company',entity_id:E}]}),
    my_requests:()=>({rows:[{kind:'MINE',id:REQ,state:world.approved?'APPROVED':'SUBMITTED'}]}),
    supplier_invoices:(input,scope)=>scope!==ES?no(403,'forbidden'):input.po_id?{entity_id:E,po_id:PO,order_code:'PO-000001',state:'RECEIVED',supplier_id:SUP,supplier_label:'Synthetic mill',currency:'BDT',approved_limit:'601',
        rows:[{po_line_id:LINE,line_no:1,item_label:'T20 flour',uom_id:world.pack?PO:KG,unit:world.pack?'dozen':'kg',unit_price:'60',ordered:'10',billed:'0'}],
        receipt_lines:world.posted?[]:[{receipt_id:REC,receipt_line_id:GOT,po_line_id:LINE,received_at:at,received_on:'2026-12-24',business_label:'Bakery',site_label:'North WH-1',received:'10',unit:'kg',left:'10',base_uom_id:KG,base_unit:'kg',...world.pack}]}
      // The first page is full of older bills. The new one is on the next page.
      :input.after_match_id?{entity_id:E,rows:world.held&&world.late?[world.held]:[],next_after:null,orders:[],answered:[]}
      :{entity_id:E,rows:world.held&&!world.late?[world.held]:[],next_after:world.late?ALIKE:null,more_orders:world.many,answered:world.answered,orders:world.posted?[]:[{po_id:PO,order_code:'PO-000001',supplier_id:SUP,supplier_label:'Synthetic mill',currency:'BDT',ordered_at:at}]},
    b04_match_supplier_invoice:input=>{
      const line=input.invoice_lines[0], reason=line.unit_price!=='60'?'supplier_invoice_price_mismatch':input.invoice_number==='INV 1'?'supplier_invoice_number_similar':null;
      if (reason) world.held={match_id:BILL,invoice_number:input.invoice_number,invoice_date:input.invoice_date,currency:'BDT',supplier_id:SUP,supplier_label:'Synthetic mill',entered_at:at,mine:true,hold_reason:reason,can_release:false,can_withdraw:false,
        po_id:PO,order_code:'PO-000001',total:String(line.qty*line.unit_price),lines:[{item_label:'T20 flour',unit:'kg',qty:line.qty,unit_price:line.unit_price,ordered:'10',order_price:'60'}],
        similar:reason.endsWith('similar')?[{match_id:ALIKE,invoice_number:'INV-1',invoice_date:'2026-12-20',other_entity:false,total:'90'}]:[]};
      else world.posted=true;
      return ok({result_id:BILL});
    },
    b04_resolve_invoice_match:input=>(world.answered=[{match_id:BILL,invoice_number:world.held.invoice_number,supplier_label:'Synthetic mill',decision:input.decision,reason:input.reason,answered_at:at,released_match_id:null}],world.held=null,ok({result_id:REQ})),
    bank_accounts:(input,scope)=>scope!==ES?no(403,'forbidden'):{entity_id:E,currency:'BDT',rows:world.banks?[{bank_account_id:BANK,account_alias:'main-bank',masked_reference:'**** 0001',currency:'BDT',state:'ACTIVE',ledger_account_id:LEDGER,account_code:'1000'}]:[],
      requests:world.bankAsk?[world.bankAsk]:[],accounts:world.banks?[]:[{account_id:LEDGER,account_code:'1000'}]},
    request_bank_account:({entity_id,reason,...input},scope)=>scope!==T?no(403,'forbidden'):(world.bankAsk={request_id:REQ,state:'SUBMITTED',mine:true,asked_at:at,review_id:null,account_code:'1000',...input},ok({request_id:REQ})),
    register_bank_account:(input,scope)=>scope!==ES||input.review_id!==REVIEW?no(409,'held','BANK_ACCOUNT_NEEDS_REVIEW'):(world.banks=true,world.bankAsk=null,ok({result_id:BANK})),
    supplier_payment_desk:(input,scope)=>scope!==ES?no(403,'forbidden'):{entity_id:E,supplier_id:input.supplier_id??null,rows:[{supplier_id:SUP,supplier_label:'Synthetic mill',currency:'BDT',owed:world.paid?'400':'1000',bills:2,first_due:'2026-12-20',paid_ahead:world.paid?world.used?'0.25':'100.5':'0'}],
      bills:!input.supplier_id?[]:[...(world.paid?[]:[bill(ITEM1,'INV-1',S,'North WH-1','600')]),bill(ITEM2,'INV-2',S,'North WH-1',world.small?'50':'400'),bill(LINE,'INV-3',S2,'South WH-2','50'),{...bill(LINE,'INV-9',S,'North WH-1','50'),currency:'USD'}],more_bills:!!world.more,
      advances:input.supplier_id&&world.paid?[{tender_id:TENDER,bank_reference:'TXN-1',paid_at:at,business_id:B,business_label:'Bakery',site_id:S,site_label:'North WH-1',currency:'BDT',open:'100.5'}]:[],
      bank_accounts:world.banks?[{bank_account_id:BANK,account_alias:'main-bank',masked_reference:'**** 0001',currency:'BDT'}]:[],
      documents:world.doc&&!world.paid?[{evidence_id:DOC,registered_at:at,...world.doc}]:[],...(world.keep&&world.ask?{requests:[world.ask]}:{})},
    open_bank_advice:({expires_at,...facts},scope)=>scope!==ES?no(403,'forbidden'):(world.intent=facts,ok({intent_id:INTENT})),
    register_bank_advice:({intent_id,captured_at,...facts},scope)=>scope!==ES?no(403,'forbidden'):!same(facts,world.intent)?no(422,'invalid','evidence_intent_digest_mismatch'):(world.doc=facts,ok({artifact_id:DOC})),
    request_supplier_payment_approval:({valid_until,...payment},scope)=>scope!==T?no(403,'forbidden'):(world.ask={request_id:REQ,state:'SUBMITTED',mine:true,asked_at:at,supplier_label:'Synthetic mill',payment},ok({approval_request_id:REQ})),
    b04_record_manual_bank_tender:(input,scope)=>scope!==ES?no(403,'forbidden'):world.approved&&same(input,world.ask.payment)?(world.paid=true,world.ask=null,ok({result_id:TENDER})):no(409,'not_approved','APPROVAL_INVALID'),
    request_advance_use_approval:({valid_until,...use},scope)=>scope!==T?no(403,'forbidden'):(world.ask={request_id:REQ,state:'SUBMITTED',mine:true,asked_at:at,supplier_id:SUP,supplier_label:'Synthetic mill',use},ok({approval_request_id:REQ})),
    b04_allocate_open_item:(input,scope)=>scope!==ES?no(403,'forbidden'):world.approved&&same(input,world.ask.use)?(world.used=true,world.ask=null,ok({result_id:REQ})):no(409,'not_approved','APPROVAL_INVALID'),
    supplier_bills:input=>list(input,[]),supplier_payables:input=>list(input,[]),
    supplier_payments:input=>list(input,[{business_id:B,site_id:S,site_label:'North WH-1',supplier_label:'Synthetic mill',currency:'BDT',amount:'100.25',kind:'ADVANCE_USED',paid_at:at,bank_reference:'TXN-1',bill_number:'INV-2'}])};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }      // what a reload keeps, before the page asks for anything
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:groups,explore:{ops:{}}}};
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
    page.add_init_script('window.groups='+os.environ['GROUPS'])    # each work in the group the server gives it, never all of them in one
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
    note=page.locator('.ap-desk [role=alert]')
    sent=lambda op:[x for x in page.evaluate('sent') if x['op']==op]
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
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','SUBMITTED','APPROVED','RELEASE'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))
    def enter_bill(number,price):
        page.goto(root+'/buying/B19')
        page.locator('#app a[href*="b04_match_supplier_invoice"]').first.click()
        # A bill that was begun is still open; otherwise the order is chosen first.
        expect(page.locator('#billNo').or_(page.get_by_role('button',name='PO-'))).to_be_visible()
        if not page.locator('#billNo').count(): page.get_by_role('button',name='PO-').click()
        tap('ap.desk.reviewReceipt')
        expect(note).to_contain_text(w('ap.desk.billNoRule'))
        page.locator('#billNo').fill(number)
        page.locator('#billDate').fill('2026-12-24')
        tap('ap.desk.reviewReceipt')
        expect(note).to_contain_text(w('ap.desk.qtyNone'))
        page.locator('#bill-0-qty').fill('১০')
        page.locator('#bill-0-price').fill(price)

    # B19: the bill is typed from the paper. The page shows what came and the price of the order, and fills in neither.
    page.goto(root+'/buying/B19')
    page.locator('#app a[href*="b04_match_supplier_invoice"]').first.click()
    expect(app).to_contain_text(w('ap.desk.pickBillOrder'))
    expect(app).not_to_contain_text(w('ap.list.bound'))
    page.evaluate('world.many=true')
    tap('ap.again')
    expect(app).to_contain_text(w('ap.list.bound'))
    page.get_by_role('button',name='PO-').click()
    expect(app).to_contain_text(w('ap.desk.notBilled')+' ১০ কেজি · ')
    # Ordered in dozens, kept in pieces: what is left and the price are said in dozens, as the bill is asked. Pieces that make no dozen: said, never guessed.
    per=w('ap.desk.per').replace('{unit}','ডজন')
    for left,exact,text in (('60','5','৫ ডজন (৬০ পিস)'),('55',None,'৫৫ পিস')):
        page.evaluate("pack=>{ world.pack=pack; }",dict(received='5',unit='dozen',left=left,base_unit='pc',left_in_order_unit=exact))
        tap('ap.back'); page.get_by_role('button',name='PO-').click()
        expect(app).to_contain_text(w('ap.desk.notBilled')+' '+text+' · '+w('ap.desk.orderPrice')+' ৳৬০ '+per)
        expect(page.locator('label[for=bill-0-qty]')).to_contain_text('ডজন'); expect(page.locator('label[for=bill-0-price]')).to_contain_text(per)
        expect(app.get_by_text(w('ap.desk.billUnit').replace('{unit}','ডজন'),exact=True)).to_have_count(0 if exact else 1)
        look('bill-dozen' if exact else 'bill-odd')
    page.evaluate('delete world.pack'); tap('ap.back'); page.get_by_role('button',name='PO-').click()
    expect(page.locator('#bill-0-qty')).to_have_value('')
    expect(page.locator('#bill-0-price')).to_have_value('')
    # Another price: the bill is kept, and the page finds it among the waiting ones, on whichever page of the list.
    page.evaluate('world.late=true')
    enter_bill('INV-200','61')
    expect(page.locator('.ap-desk-total')).to_contain_text('৳৬১০')
    look('bill-form')
    tap('ap.desk.reviewReceipt')
    look('bill-check')
    # The answer is lost on the way: sending again uses the same key, so there is one bill.
    page.evaluate("world.drop='b04_match_supplier_invoice'")
    tap('ap.desk.saveBill')
    expect(note).to_contain_text(w('ap.desk.unknown'))
    tap('ap.desk.saveBill')
    expect(app).to_contain_text(w('ap.desk.billHeld'))
    expect(app).to_contain_text(w('ap.no.billPrice'))
    look('bill-kept')
    first,second=sent('b04_match_supplier_invoice')
    assert first==second and first['scope_id']==ids['ES'],(first,second)
    assert first['input']==dict(po_id=ids['PO'],supplier_id=ids['SUP'],invoice_number='INV-200',invoice_date='2026-12-24',currency='BDT',receipt_ids=[ids['REC']],
        invoice_lines=[dict(po_line_id=ids['LINE'],qty='10',unit_price='61',tax_amount='0',receipt_allocations=[dict(receipt_line_id=ids['GOT'],quantity='10',uom_id=page.evaluate("'8'.repeat(8)+'-8888-4888-8888-'+'8'.repeat(12)"))])]),first
    # Who entered a bill does not answer it.
    page.evaluate('world.late=false')
    page.goto(root+'/buying/B19')
    page.locator('#app a[href*="supplier_invoices"]').first.click()
    look('bills-waiting')
    page.get_by_role('button',name='INV-').click()
    expect(app).to_contain_text(w('ap.desk.billMine'))
    expect(page.get_by_role('button',name=w('ap.desk.billDrop'))).to_have_count(0)
    tap('ap.back')
    # Another person sees both prices. A price that differs can only be set aside.
    page.evaluate('Object.assign(world.held,{mine:false,can_withdraw:true})')
    tap('ap.again')
    page.get_by_role('button',name='INV-').click()
    for text in ('৳৬১','৳৬০'): expect(app).to_contain_text(text)
    expect(page.get_by_role('button',name=w('ap.desk.billOther'))).to_have_count(0)
    tap('ap.desk.billDrop')
    expect(note).to_contain_text(w('ap.desk.billReason'))
    assert not sent('b04_resolve_invoice_match')
    page.locator('#reason').fill('Synthetic: the price is wrong')
    tap('ap.desk.billDrop')
    expect(app).to_contain_text(w('ap.desk.noBillWaits'))
    expect(app).to_contain_text(w('ap.desk.billDropped'))
    assert [(x['scope_id'],x['input']) for x in sent('b04_resolve_invoice_match')]==[(ids['ES'],dict(match_id=ids['BILL'],decision='WITHDRAW',reason='Synthetic: the price is wrong'))]
    # A number like another bill's: the person names the bills it resembles.
    enter_bill('INV 1','60')
    tap('ap.desk.reviewReceipt')
    tap('ap.desk.saveBill')
    expect(app).to_contain_text(w('ap.no.billLike'))
    page.evaluate('Object.assign(world.held,{mine:false,can_withdraw:true,can_release:true})')
    page.locator('.ap-desk a[href*="supplier_invoices"]').click()
    page.get_by_role('button',name='INV ').click()
    expect(app).to_contain_text(w('ap.desk.billAlike'))
    look('bill-alike')
    page.locator('#reason').fill('Synthetic: another delivery')
    tap('ap.desk.billOther')
    expect(app).to_contain_text(w('ap.desk.billReleased'))
    look('bills-answered')
    assert sent('b04_resolve_invoice_match')[-1]['input']==dict(match_id=ids['BILL'],decision='RELEASE',reason='Synthetic: another delivery',other_bill_ids=[ids['ALIKE']])
    # A bill that agrees is in the books at once.
    enter_bill('INV-300','60')
    tap('ap.desk.reviewReceipt')
    tap('ap.desk.saveBill')
    expect(app).to_contain_text(w('ap.desk.billPosted'))
    # The list cannot be read after the bill was stored: the page says that much and no more, and does not send again.
    page.evaluate('world.posted=false')
    tap('ap.desk.newBill')
    page.get_by_role('button',name='PO-').click()
    page.locator('#billNo').fill('INV-301')
    page.locator('#billDate').fill('2026-12-24')
    page.locator('#bill-0-qty').fill('10')
    page.locator('#bill-0-price').fill('60')
    tap('ap.desk.reviewReceipt')
    before=len(sent('b04_match_supplier_invoice'))
    page.evaluate("world.late=true; Object.defineProperty(world,'held',{get(){throw Error('no list')},set(){}})")
    tap('ap.desk.saveBill')
    expect(app).to_contain_text(w('ap.desk.billSaved'))
    assert len(sent('b04_match_supplier_invoice'))==before+1
    page.reload()
    page.evaluate(SCRIPT)

    # B41: no payment without a bank account. A new one is asked for, approved by others and added by the person who asked.
    page.goto(root+'/money/B41')
    page.locator('#app a[href*="b04_record_manual_bank_tender"]').first.click()
    expect(app).to_contain_text('৳১,০০০')
    look('pay-whom')
    page.get_by_role('button',name='Synthetic mill').click()
    page.locator('.ap-desk a[href*="bank_accounts"]').click()
    expect(app).to_contain_text(w('ap.desk.noBank'))
    tap('ap.desk.bankNew')
    page.locator('#bankName').fill('acc-1234567')
    tap('ap.desk.ask')
    expect(note).to_contain_text(w('ap.desk.bankNameRule'))
    page.locator('#bankName').fill('main-bank')
    page.locator('#bankLast').fill('০০')
    tap('ap.desk.ask')
    expect(note).to_contain_text(w('ap.desk.bankLastRule'))
    page.locator('#bankLast').fill('০০০১')
    page.locator('#account').select_option(ids['LEDGER'])
    page.locator('#reason').fill('Synthetic: the bank we pay from')
    look('bank-new')
    assert not sent('request_bank_account')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.waitingWhy'))
    expect(page.get_by_role('button',name=w('ap.desk.bankAdd'))).to_have_count(0)
    asked=sent('request_bank_account')[0]
    assert asked['scope_id']==ids['T'] and asked['input'].pop('valid_until')
    fields=dict(entity_id=ids['E'],account_alias='main-bank',currency='BDT',masked_reference='**** 0001',ledger_account_id=ids['LEDGER'])
    assert asked['input']=={**fields,'reason':'Synthetic: the bank we pay from'}
    page.evaluate("Object.assign(world.bankAsk,{state:'APPROVED',review_id:ids.REVIEW,mine:false})")
    tap('ap.again')
    expect(app).to_contain_text(w('ap.desk.askerFinishes'))
    expect(page.get_by_role('button',name=w('ap.desk.bankAdd'))).to_have_count(0)
    # An approval whose time has passed is not offered, whoever asked.
    page.evaluate("Object.assign(world.bankAsk,{mine:true,until:world.bankAsk.valid_until,valid_until:'2026-01-01T00:00:00Z'})")
    tap('ap.again')
    expect(app).to_contain_text(w('ap.desk.closed'))
    expect(page.get_by_role('button',name=w('ap.desk.bankAdd'))).to_have_count(0)
    page.evaluate('world.bankAsk.valid_until=world.bankAsk.until')
    tap('ap.again')
    look('bank-approved')
    tap('ap.desk.bankAdd')
    expect(page.locator('.ap-report-row')).to_contain_text('main-bank')
    assert [(x['scope_id'],x['input']) for x in sent('register_bank_account')]==[(ids['ES'],{**fields,'review_id':ids['REVIEW']})]

    # B41: the bank's document, the bills it pays, and the rest as an advance.
    page.goto(root+'/money/B41')
    # The supplier chosen before is still chosen, and the new bank account is there.
    page.locator('#app a[href*="b04_record_manual_bank_tender"]').first.click()
    tap('ap.desk.reviewReceipt')
    expect(note).to_contain_text(w('ap.choose'))
    page.locator('#bank').select_option(ids['BANK'])
    expect(page.locator('.ap-desk')).not_to_contain_text(w('ap.desk.hasAhead').split('{amount}')[0].strip())    # nothing is held yet
    page.locator('#bankRef').fill('TXN-১')
    page.locator('#amount').fill('৭০০.৫')
    page.locator('#paidAt').fill('2099-01-01T10:00')
    tap('ap.desk.reviewReceipt')
    expect(note).to_contain_text(w('ap.no.future'))
    page.locator('#paidAt').fill('2026-12-24T18:30')
    tap('ap.desk.reviewReceipt')
    expect(note).to_contain_text(w('ap.desk.payNone'))
    page.locator('#pay-0').fill('600.01')
    tap('ap.desk.reviewReceipt')
    expect(note).to_contain_text(w('ap.no.payAbove'))
    page.get_by_role('button',name=w('ap.desk.payAll')).first.click()
    expect(page.locator('#pay-0')).to_have_value('৬০০')
    expect(page.locator('.ap-desk-total')).to_contain_text('৳১০০.৫')
    look('pay-form')
    tap('ap.desk.reviewReceipt')
    look('pay-check')
    # What the bills do not take is said before anyone is asked.
    expect(page.locator('.ap-desk')).to_contain_text(w('ap.desk.willStay').replace('{amount}','৳১০০.৫'))
    assert not sent('open_bank_advice')
    # The connection breaks while the document is registered. The next try opens no second document.
    page.evaluate("world.drop='register_bank_advice'")
    tap('ap.desk.ask')
    expect(note).to_contain_text(w('ap.desk.unknown'))
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.sameRequest'))
    known=dict(bank_account_id=ids['BANK'],external_ref='TXN-1',amount='700.5',currency='BDT',actual_at='2026-12-24T12:30:00.000Z')
    assert len(sent('open_bank_advice'))==1 and len({x['key'] for x in sent('register_bank_advice')})==1
    assert {x['scope_id'] for x in sent('open_bank_advice')+sent('register_bank_advice')}=={ids['ES']}
    payment={**known,'party_id':ids['SUP'],'evidence_id':ids['DOC'],'allocations':[dict(open_item_id=ids['ITEM1'],amount='600')]}
    asked=sent('request_supplier_payment_approval')
    assert len(asked)==1 and asked[0]['scope_id']==ids['T'] and asked[0]['input'].pop('valid_until') and asked[0]['input']==payment,asked
    tap('ap.desk.payNow')
    expect(note).to_contain_text(w('ap.no.approval'))
    look('pay-wait')
    # The page is closed before the approval: the registered document is still there to choose, so nothing is typed twice.
    reopen()
    page.get_by_role('button',name='Synthetic mill').click()
    page.locator('#doc').select_option(ids['DOC'])
    expect(page.locator('#bankRef')).to_have_count(0)
    expect(page.locator('.ap-desk-facts')).to_contain_text('৳৭০০.৫')
    look('pay-paper')
    # A cut list says so. A bill in another currency than the paper is not offered. The bills never take more than the bank paid.
    expect(app).not_to_contain_text(w('ap.list.bound'))
    expect(app).to_contain_text('INV-২')
    expect(app).not_to_contain_text('INV-৯')
    page.locator('#pay-0').fill('600')
    page.locator('#pay-1').fill('100.51')
    tap('ap.desk.reviewReceipt')
    expect(note).to_contain_text(w('ap.no.payAbove'))
    page.locator('#pay-1').fill('100.5')
    kept=page.evaluate('[world.doc,world.ask]')
    tap('ap.desk.reviewReceipt')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.sameRequest'))
    assert sent('request_supplier_payment_approval')[-1]['input']['evidence_id']==ids['DOC']
    assert len(sent('open_bank_advice'))==1 and len(sent('register_bank_advice'))==2,'the paper is registered once'
    # Another paper: the connection breaks, and the person comes back after the hour that the server keeps its place.
    page.evaluate('world.more=true; world.doc=null; world.drop="register_bank_advice"')
    reopen()
    page.get_by_role('button',name='Synthetic mill').click()
    expect(app).to_contain_text(w('ap.list.bound'))
    page.locator('#bank').select_option(ids['BANK'])
    page.locator('#bankRef').fill('TXN-2')
    page.locator('#amount').fill('50')
    page.locator('#paidAt').fill('2026-12-24T18:30')
    page.locator('#pay-0').fill('50')
    tap('ap.desk.reviewReceipt')
    tap('ap.desk.ask')
    expect(note).to_contain_text(w('ap.desk.unknown'))
    page.evaluate('(now=>{ Date.now=()=>now()+3700000; })(Date.now.bind(Date))')
    page.locator('#until').fill('2027-06-01T10:00')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.sameRequest'))
    first,again=sent('open_bank_advice')[1:]
    assert first['key']!=again['key'] and first['input']['expires_at']<again['input']['expires_at'],'a new place after the hour'
    page.evaluate('([doc,ask])=>{ Object.assign(world,{doc,ask,more:false}); }',kept)
    registered=len(sent('register_bank_advice'))
    # When the server keeps the content of a request (K-156), the request itself comes back.
    page.evaluate('world.keep=true; world.approved=true')
    reopen()
    expect(app).to_contain_text(w('ap.desk.askedPayments'))
    look('pay-asked')
    # Another person's approved payment: the reader opens it only when the server says the reader can finish it, and cannot change it.
    page.evaluate("world.whole={...world.ask};Object.assign(world.ask,{mine:false,state:'APPROVED',can_finish:false})")
    reopen()
    expect(app).to_contain_text(w('ap.desk.askerFinishes'))
    expect(page.locator('.ap-desk-asked button')).to_have_count(0)
    page.evaluate('world.ask.can_finish=true')
    reopen()
    expect(app).to_contain_text(w('ap.desk.youFinish'))
    page.locator('.ap-desk-asked button').click()
    expect(page.get_by_role('button',name=w('ap.desk.payNow'),exact=True)).to_be_visible()
    for word in ('ap.desk.askNew','ap.desk.checkApproval'): expect(page.get_by_role('button',name=w(word),exact=True)).to_have_count(0)
    page.evaluate('world.ask=world.whole')
    reopen()
    page.locator('.ap-desk-asked button').click()
    expect(app).to_contain_text(w('ap.desk.sameRequest'))
    tap('ap.desk.payNow')
    expect(app).to_contain_text(w('ap.desk.paid'))
    assert sent('b04_record_manual_bank_tender')[-1]['input']==payment and sent('b04_record_manual_bank_tender')[-1]['scope_id']==ids['ES']
    assert len(sent('register_bank_advice'))==registered

    # B21: the advance pays a later bill of the same site, once others approve it.
    page.evaluate('world.approved=false; world.keep=false')
    # Before new money goes out the page says what the supplier holds already, and leads to its use.
    page.goto(root+'/money/B41')
    page.locator('#app a[href*="b04_record_manual_bank_tender"]').first.click()
    page.get_by_role('button',name='Synthetic mill').click()
    ahead=page.locator('.ap-desk .ap-note',has_text=w('ap.desk.hasAhead').split('{amount}')[0].strip())
    expect(ahead).to_have_count(1); expect(ahead).to_contain_text('১০০.৫')
    expect(page.locator('.ap-desk label[for=amount]')).to_contain_text('৳'); expect(page.locator('.ap-desk')).not_to_contain_text('· BDT')
    look('pay-ahead')
    ahead.get_by_role('link',name=w('ap.read.b04_allocate_open_item'),exact=True).click()
    page.wait_for_function("/buying.B21.*b04_allocate_open_item$/.test(location.hash)")
    page.goto(root+'/buying/B21')
    page.locator('#app a[href*="b04_allocate_open_item"]').first.click()
    page.get_by_role('button',name='Synthetic mill').click()
    page.locator('#from').select_option(index=1)
    options=page.locator('#bill option').all_inner_texts()
    assert len(options)==2 and 'INV-২' in options[1],options
    page.locator('#bill').select_option(ids['ITEM2'])
    page.locator('#amount').fill('100.51')
    tap('ap.desk.ask')
    expect(note).to_contain_text(w('ap.no.payAbove'))
    # Nor more than the bill is open for, when the advance is the larger of the two.
    page.evaluate('world.small=true')
    tap('ap.back')
    page.get_by_role('button',name='Synthetic mill').click()
    page.locator('#from').select_option(index=1)
    page.locator('#bill').select_option(ids['ITEM2'])
    page.locator('#amount').fill('50.01')
    tap('ap.desk.ask')
    expect(note).to_contain_text(w('ap.no.payAbove'))
    assert not sent('request_advance_use_approval')
    page.evaluate('world.small=false')
    tap('ap.back')
    page.get_by_role('button',name='Synthetic mill').click()
    page.locator('#from').select_option(index=1)
    page.locator('#bill').select_option(ids['ITEM2'])
    page.locator('#amount').fill('100.25')
    look('advance-form')
    tap('ap.desk.ask')
    expect(app).to_contain_text(w('ap.desk.sameRequest'))
    use=dict(open_item_id=ids['ITEM2'],tender_id=ids['TENDER'],amount='100.25',currency='BDT')
    asked=sent('request_advance_use_approval')[0]
    assert asked['scope_id']==ids['T'] and asked['input'].pop('valid_until') and asked['input']==use
    main=lambda *words:expect(page.locator('.ap-desk .ap-buy-send')).to_have_text([w(x) for x in words])    # one main button at a time
    main('ap.desk.checkApproval')
    page.evaluate('world.approved=true')
    tap('ap.desk.checkApproval')
    expect(app).to_contain_text(w('ap.desk.approved'))
    main('ap.desk.useNow')
    look('advance-approved')
    tap('ap.desk.useNow')
    expect(app).to_contain_text(w('ap.desk.used'))
    assert [(x['scope_id'],x['input']) for x in sent('b04_allocate_open_item')]==[(ids['ES'],use)]
    page.goto(root+'/money/B41')
    expect(page.locator('.ap-report-row')).to_contain_text(w('ap.desk.kind.ADVANCE_USED'))
    look('payments-advance')
    assert not errors,errors
    browser.close()
`],{env:{...process.env,GROUPS:JSON.stringify(Object.fromEntries(['b04_purchase','b04_tenders','b04_open_items'].map(x=>[x,{ops:Object.keys(CONSOLE_SCREENS[x].ops),authority:CONSOLE_SCREENS[x].authority}])))},stdio:['ignore','inherit','inherit']});
});
