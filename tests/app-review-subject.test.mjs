// Center K-156 (3): who may vote sees what is asked, in words, before deciding; who asked sees the same. Nothing of it is dropped in silence.
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';

test('The asked document stands above the decision: goods, amounts, prices and names, in three languages', () => {
  const catalog={visibility:'BUILT',ops:Object.fromEntries(Object.entries(CONSOLE_OPS).filter(([,o])=>o.outcome==='SUPPORTED')),
    screens:{reviews:{ops:['review_approve','review_reject','review_return','review_acknowledge'],authority:['ReviewAction']}},explore:{ops:{}}};
  execFileSync('python3',['-c',String.raw`
import json,os,re,sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
catalog=json.loads(sys.argv[1])
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
shots=os.getenv('APP_SHOTS')
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
START=r"""async ([catalog,lang])=>{
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,E,SUP,FLOUR,SUGAR,KG,PO,LINE,PLACE]=[1,2,3,4,5,6,7,8,9].map(u), at='2026-12-24T10:00:00Z', until='2026-12-31T10:00:00Z';
  const REQ=n=>'aaaaaaa'+n.toString(16)+'-1111-4111-8111-111111111111', NOTE='bbbbbbbb-1111-4111-8111-111111111111', MOVE='cccccccc-1111-4111-8111-111111111111', NONE='ffffffff-1111-4111-8111-111111111111', ACC='dddddddd-1111-4111-8111-111111111111',
    [BANK,BILL1,BILL2,PAID,SOLD,SOLD1,SOLD2,COUNT,LESS,MORE,SLIP]=[1,2,3,4,5,6,7,8,9,'a','b'].map(n=>'eeeeeee'+n+'-1111-4111-8111-111111111111');
  document.documentElement.dataset.theme='system';
  const N=(id,kind,label,more={})=>({id,kind,label,...more});
  const names=[N(E,'ENTITY','Synthetic Trading'),N(SUP,'PARTY','Synthetic mill'),N(FLOUR,'ITEM','T20 flour'),N(SUGAR,'ITEM','Sugar'),N(KG,'UNIT','kg'),N(PO,'ORDER','PO-000001',{supplier_label:'Synthetic mill',state:'ORDERED'}),
    N(LINE,'ORDER_LINE','T20 flour',{line_no:1,ordered:'10',unit:'kg',unit_price:'50.25'}),N(PLACE,'LOCATION','North WH-1 / SHELF-1'),N(NOTE,'DOCUMENT',null,{document_kind:'GOODS_RECEIPT_NOTE',registered_at:at}),N(ACC,'ACCOUNT','1310',{names:{BN:'মজুত',EN:'Goods in stock',ENG_BNG:'Stock'}}),
    N(BANK,'BANK_ACCOUNT','main-bank'),N(BILL1,'BILL','INV-1',{supplier_label:'Synthetic mill',due_date:'2026-12-20',amount:'600',currency:'BDT'}),N(BILL2,'BILL',null,{supplier_label:'Older mill',due_date:'2026-12-22',amount:'90',currency:'BDT'}),
    N(PAID,'PAYMENT','TXN-1',{paid_at:at,amount:'700.5',currency:'BDT'}),N(SOLD,'SALE','BK-7',{sold_at:at,site_label:'North',customer_label:'Rahim',amount:'24.5',currency:'BDT'}),
    N(SOLD1,'SALE_LINE','T20 cake',{line_no:1,sold:'5',unit:'kg',unit_price:'4.5'}),N(SOLD2,'SALE_LINE','Bun',{line_no:2,sold:'8',unit:'kg',unit_price:'3'}),
    N(SLIP,'DOCUMENT',null,{document_kind:'SALE_RETURN_SLIP',registered_at:at,paper_no:'R-77'}),
    N(COUNT,'COUNT','North WH-1 / SHELF-1',{sheet_no:'CT-1',counted_at:at}),
    N(LESS,'COUNT_DIFFERENCE','T20 flour',{difference:'-2.5',unit:'kg',counted:'7.5'}),N(MORE,'COUNT_DIFFERENCE','Sugar',{difference:'0.25',unit:'kg',counted:'3.25'})];
  const asked={
    1:['AuthorizePurchase','600','BDT',{entity_id:E,supplier_id:SUP,currency:'BDT',approved_limit:'600',lines:[{line_key:'1',item_id:FLOUR,uom_id:KG,qty:'10',unit_price:'50.25'},{line_key:'2',item_id:SUGAR,uom_id:KG,qty:'0.5',unit_price:'90.5'}]}],
    2:['RecordReceiptEvidence','100.5','BDT',{po_id:PO,receipt_lines:[{po_line_id:LINE,uom_id:KG,location_id:PLACE,qty_received:'12',condition:'ACCEPTED'}],actual_at:at,evidence_ids:[NOTE]}],
    3:['ApproveOpening','1250.5','BDT',null],
    4:['SetAccountRole',null,null,{entity_id:E,business_id:null,role_key:'INVENTORY',account_id:ACC,expected_revision:3,effective_from:until}],
    5:['ReverseStockMovement',null,null,{movement_id:MOVE,reason:'Counted twice',evidence_id:NOTE}],
    6:['RecordManualBankTender','700.5','BDT',{bank_account_id:BANK,external_ref:'1.50',amount:'700.5',currency:'BDT',actual_at:at,party_id:SUP,direction:'OUTFLOW',evidence_id:NOTE,allocations:[{open_item_id:BILL1,amount:'510'},{open_item_id:BILL2,amount:'90'}]}],
    7:['AllocateOpenItem','100.25','BDT',{open_item_id:BILL1,tender_id:PAID,amount:'100.25',currency:'BDT'}],
    8:['RegisterBankAccount',null,null,{entity_id:E,account_alias:'main-bank',currency:'BDT',masked_reference:'**** 0001',ledger_account_id:ACC}],
    9:['RecordDirectPurchase','1025.5','BDT',{supplier_id:SUP,evidence_id:NOTE,bought_at:at,lines:[{line_key:'1',item_id:FLOUR,uom_id:KG,qty:'20',unit_price:'50',location_id:PLACE},{line_key:'2',item_id:SUGAR,uom_id:KG,qty:'0.5',unit_price:'51',location_id:PLACE}]}],
    0:['CancelOrder','24.5','BDT',{order_id:SOLD,reason:'Wrong cake',evidence_id:SLIP}],
    13:['AcceptReturn','15','BDT',{order_id:SOLD,reason:'Two were stale',return_lines:[{original_line_id:SOLD1,qty:'2',uom_id:KG,condition:'GOOD',disposition:'RESTOCK'},{original_line_id:SOLD2,qty:'1.5',uom_id:KG,condition:'DAMAGED',disposition:'DISCARD'}]}],
    10:['RecordDisposition','130','BDT',{item_id:FLOUR,uom_id:KG,location_id:PLACE,qty:'2.5',disposition_kind:'EXPIRED',reason:'Past its date',evidence_id:NOTE}],
    11:['ApproveCountAdjustment','300','BDT',{count_id:COUNT,discrepancy_ids:[LESS,MORE],reason:'Spilled'}],
    12:['ApproveCountAdjustment','300','BDT',{count_id:COUNT,discrepancy_ids:[LESS,BILL1.replace('e','f')],reason:'Spilled'}],
    14:['AuthorizePurchase','600','BDT',{entity_id:E,supplier_id:SUP,currency:'BDT',approved_limit:'600',lines:[{line_key:'1',item_id:FLOUR,uom_id:NONE,qty:'12',unit_price:'50'}]}],
    15:['AllocateOpenItem','100.25','BDT',{open_item_id:BILL1,tender_id:PAID,amount:'99.75',currency:'BDT'}]};
  // a customer's advance that goes back while the customer owes the shop; it takes the place of 15 at the end
  const KEPT='eeeeeeec-1111-4111-8111-111111111111', IN='eeeeeeed-1111-4111-8111-111111111111';
  names.push(N(IN,'PAYMENT',null,{customer_label:'Rahim',paid_at:at}));
  window.goesBack=owes=>{ names.push(N(KEPT,'CUSTOMER_ADVANCE','Rahim',{site_label:'North',taken_at:at,amount:'40',currency:'BDT',owes})); asked[15]=['RecordVerifiedRefund','40','BDT',{refund_id:KEPT,original_tender_id:IN,amount:'40',currency:'BDT'}]; };
  // goods between two shops that did not arrive; it takes the place of 15 once more
  const SHIP='eeeeeeee-1111-4111-8111-111111111111', PART='eeeeeeef-1111-4111-8111-111111111111';
  names.push(N(SHIP,'TRANSFER','TO-1',{from_label:'Factory',to_label:'Showroom',sent_at:at}));
  window.neverCame=()=>{ asked[15]=['SettleTransfer','320','BDT',{transfer_id:SHIP,settlement_kind:'LOST',lines:[{line_key:'1',source_line_id:PART,item_id:FLOUR,uom_id:KG,qty:'2'}],reason:'Fell from the van',actual_at:at,evidence_ids:[NOTE]}]; };
  // goods that were made otherwise than the recipe says, and such an entry taken back
  const WO='eeeeee10-1111-4111-8111-111111111111', MADE='eeeeee11-1111-4111-8111-111111111111', CAKE='eeeeee12-1111-4111-8111-111111111111', SHEET='eeeeee13-1111-4111-8111-111111111111';
  names.push(N(CAKE,'ITEM','Milk cake'),N(SHEET,'DOCUMENT',null,{document_kind:'STOCK_SHEET',registered_at:at}),
    N(WO,'WORK_ORDER','12',{site_label:'Factory',item_label:'Milk cake',planned:'20',unit:'kg',state:'IN_PROGRESS',materials:[{item_id:FLOUR,item_label:'T20 flour',base_uom_id:KG,unit:'kg',precision:3,planned_qty:'12',used_qty:'13.5'},{item_id:SUGAR,item_label:'Sugar',base_uom_id:KG,unit:'kg',precision:3,planned_qty:'3',used_qty:'0'}]}),
    N(MADE,'YIELD','12',{site_label:'Factory',item_label:'Milk cake',made:'18',spoiled:'0',unit:'kg',made_at:at,sheet_no:'Y-1'}));
  window.madeLess=()=>{ asked[15]=['RecordYield','3105','BDT',{work_order_id:WO,waste_lines:[{line_key:'2',item_id:CAKE,uom_id:KG,qty:'1.5'}],output_lines:[{line_key:'1',item_id:CAKE,uom_id:KG,qty:'18',location_id:PLACE,lot_code:'MC-7',expiry_date:'2027-01-05'}],cost_evidence_ids:[SHEET],final:true,actual_at:at}]; };
  // goods that became other goods without a recipe, in the order the database keeps the parts
  const RULE='eeeeee14-1111-4111-8111-111111111111';
  names.push(N(RULE,'METHOD','TransformLot/1'));
  window.becameOther=()=>{ asked[15]=['TransformLot','640','BDT',{actual_at:at,loss_lines:[{line_key:'1',item_id:FLOUR,uom_id:KG,qty:'0.5'}],input_lines:[{line_key:'1',item_id:FLOUR,uom_id:KG,qty:'8',location_id:PLACE}],output_lines:[{line_key:'1',item_id:CAKE,uom_id:KG,qty:'7.5',location_id:PLACE,lot_code:'MC-8',expiry_date:'2027-01-06'}],cost_evidence_ids:[SHEET],method_version_id:RULE}]; };
  window.unnamed=()=>{ names.pop(); };
  window.countedBack=()=>{ names.push(N(MOVE,'MOVEMENT','T20 flour',{quantity:'12.500',unit:'kg',direction:'IN',site_label:'North',supplier_label:'Synthetic mill',occurred_at:at})); asked[15]=['ReverseStockMovement',null,null,{movement_id:MOVE,reason:'Wrong price',evidence_id:NOTE,counted_at:'2026-12-25T10:00:00.123456Z'}]; };
  window.madeWrong=()=>{ asked[15]=['ReverseYield','3105','BDT',{yield_id:MADE,reason:'Written twice',evidence_id:SHEET}]; };
  // what was counted too much or too little in a drawer: which drawer, which count and how much. A drawer that still runs says only how much
  const TILL='eeeeeee0-1111-4111-8111-111111111111', KEEPER='eeeeeeee-2222-4222-8222-222222222222';
  window.countedOff=closed=>{ names.push(N(TILL,'CASH_SHIFT','Corner shop',{opened_at:'2026-12-20T03:00:00Z',closed_at:closed ? at : null}));
    asked[15]=['ManageCashShift',closed ? '20' : '5','BDT',{site_id:PLACE,custodian_id:KEEPER,action:'POST_DIFFERENCE',actual_at:at,currency:'BDT',evidence_id:NOTE,cash_shift_id:TILL,...(closed ? {count:'CLOSE',counted:'480',expected:'500',difference:'-20'} : {count:'OPENING',difference:'5'})}]; };
  window.world={mine:false,fail:null,state:'SUBMITTED'};
  window.sent=[]; window.askedFor=[];
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile(lang);
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,idempotency_key})=>{
    if(op==='catalog') return {status:200,body:catalog};
    if(idempotency_key){ sent.push([op,input]); return {status:200,body:{status:'COMMITTED',receipt:{review_id:REQ(1),decision:'APPROVE',request_status:'SUBMITTED',stage_state:'PENDING'}}}; }
    if(op==='review_subject'){
      askedFor.push(input.request_id);
      if(world.fail) return {status:world.fail,body:{code:'not_authorized'}};
      const [action_key,amount,currency,document]=asked[parseInt(input.request_id[7],16)];
      return {status:200,body:{request_id:world.other ?? input.request_id,action_key,state:world.state,mine:world.mine,asked_at:at,valid_until:until,amount,currency,document,names,...(world.seen?{counted_before:world.seen}:{})}};
    }
    if(op==='my_authority') return {status:200,body:{rows:input.actions.map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}};
    const row=n=>({id:REQ(n),action_key:asked[n][0],amount:asked[n][1],currency:asked[n][2],state:'SUBMITTED',valid_until:until,created_at:at});
    return {status:200,body:{as_of:at,complete:true,rows:op==='status'?[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]
      :op==='reviews'?[1,2,3,4,5].map(n=>({...row(n),kind:'REQUEST',stage_key:'s1',stage_assignment_id:NOTE,route_version_id:MOVE,request_version:1,request_payload_hash:'f'.repeat(64),required:2,approvals:0}))
      :op==='my_requests'?[{...row(1),kind:'MINE',can_withdraw:true,window_passed:false,version:1}]:[]}};
  }});
}"""
T='11111111-1111-4111-8111-111111111111'
REQ=lambda n:'aaaaaaa%x-1111-4111-8111-111111111111'%n
with sync_playwright() as engine:
    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    for lang in ('BN','ENG_BNG','EN'):
        w=lambda key:words[key][lang]
        d=lambda text:text.translate(str.maketrans('0123456789','০১২৩৪৫৬৭৮৯')) if lang=='BN' else text
        page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')
        errors=[]; page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',serve)
        page.goto('https://screen.invalid/#/o/approvals/O06')
        page.evaluate(START,[catalog,lang])
        app=page.locator('#app'); paper=page.locator('.ap-subject')
        def fits(name):
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(name,width)
                small=page.evaluate("[...document.querySelectorAll('#app :is(a,button,input,summary,textarea)')].filter(e=>{const r=e.getBoundingClientRect();return (r.width||r.height)&&(r.width<44||r.height<44)}).map(e=>e.outerHTML.slice(0,90))")
                assert not small,(name,width,small)
                if shots and width in (390,1280): page.screenshot(path=f'{shots}/subject-{name}-{lang}-{width}.png',full_page=True)
            page.set_viewport_size(dict(width=390,height=844))
            seen=page.locator('#app').inner_text()
            for code in (REQ(1),'AuthorizePurchase','RecordReceiptEvidence','po_line_id','expected_revision','UTC','2026-12-24T'): assert code not in seen,(name,code)
        def show(n):
            page.evaluate("hash=>{location.hash=hash}",'#/o/approvals/O06/'+T+'/f/review_subject/'+REQ(n))
            expect(paper).to_be_visible()
        # From the list, one press before any decision.
        card=page.locator('.ap-review').first
        card.locator('a[href*="/review_subject/"]').click()
        for text in ('Synthetic Trading','Synthetic mill',d('T20 flour'),'Sugar',d('50.25'),d('502.5'),d('45.25'),d('547.75'),d('600'),w('ap.desk.limit')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        for op in ('review_approve','review_reject','review_return'): expect(paper.locator('a[href*="/'+op+'/"]')).to_be_visible()
        fits('order')
        # The decision itself has the same paper above it, and the decision names exactly this request.
        paper.locator('a[href*="/review_approve/"]').click()
        expect(page.locator('.ap-sheet form')).to_be_visible()
        expect(paper).to_contain_text(d('547.75'))
        assert page.evaluate("document.querySelector('.ap-subject').compareDocumentPosition(document.querySelector('.ap-sheet form'))&4"),'above the form'
        fits('decide')
        # What came beside what was ordered.
        show(2)
        for text in (d('PO-000001'),'Synthetic mill',w('ap.desk.ordered')+' '+d('10'),w('ap.desk.received')+' '+d('12'),w('ap.desk.condition.ACCEPTED'),'SHELF',w('ap.desk.papers')): expect(paper).to_contain_text(text)
        assert w('ap.sale.slipNo') not in paper.inner_text(),'a note of goods is no slip'
        expect(paper.locator('[role=note]')).to_have_count(0)
        fits('receipt')
        # Counted since (K-204): who agrees reads that the goods stand in the stock already, and when they were counted.
        page.evaluate("world.seen=[{line_no:1,item_id:'44444444-4444-4444-8444-444444444444',counted_at:'2026-12-25T10:00:00Z'}]")
        page.evaluate("location.hash='#/o/approvals/O06'")
        show(1); show(2)
        for text in (w('ap.desk.countedTitle'),w('ap.desk.countedWhy')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note] li')).to_have_count(1)
        expect(paper.locator('[role=note] li')).to_contain_text(d('T20 flour'))
        expect(paper.locator('[role=note] li')).to_contain_text(d('25'))
        fits('receipt-counted')
        page.evaluate("world.seen=null")
        # No document: said, with the amount that is known.
        show(3)
        expect(paper).to_contain_text(w('ap.desk.noPaper'))
        expect(paper).to_contain_text(d('1,250.5'))
        fits('nothing')
        show(4)
        for text in (w('ap.role.INVENTORY'),d('1310')+' · '+dict(BN='মজুত',EN='Goods in stock',ENG_BNG='Stock')[lang],w('ap.desk.roleAll')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        # Money out of the bank: from where, to whom, for which bills, and what stays with the supplier.
        show(6)
        for text in ('main-bank','Synthetic mill',d('1.50'),d('INV-1'),'Older mill',d('510'),d('90'),w('ap.desk.paidAt'),w('ap.desk.willStay').replace('{amount}','').strip(' .।')): expect(paper).to_contain_text(text)
        expect(paper.locator('.ap-note')).to_contain_text(d('100.5'))
        assert paper.inner_text().count(d('700.5'))==1,'the amount is said once'
        expect(paper.locator('[role=note]')).to_have_count(0)
        fits('payment')
        show(7)
        for text in (d('TXN-1'),d('INV-1'),d('100.25'),w('ap.desk.kind.ADVANCE')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        show(8)
        for text in ('main-bank',d('0001'),'BDT',d('1310'),w('ap.desk.bankLast')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        # Bought at the market, without an order: from whom, when, what for how much, and where it was put.
        show(9)
        for text in ('Synthetic mill',w('ap.desk.boughtAt'),'T'+d('20')+' flour',w('ap.desk.bought')+' '+d('20'),d('1,000'),'Sugar',d('25.5'),d('1,025.5'),'SHELF',w('ap.desk.papers')): expect(paper).to_contain_text(text)
        assert w('ap.desk.ordered')+' '+d('20') not in paper.inner_text(),'nothing was ordered'
        expect(paper.locator('[role=note]')).to_have_count(0)
        fits('market')
        # A sale to be taken back: by its number, shop, customer and day, and why.
        show(0)
        for text in (d('BK-7'),'North','Rahim',d('24.5'),'Wrong cake',w('ap.read.sale'),w('ws.field.reason'),w('ap.desk.papers'),w('ap.sale.slipNo')+' '+d('R-77')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        fits('return')
        # Some goods of a sale: how much of what was sold comes back, and what becomes of it.
        show(13)
        for text in (d('BK-7'),'Two were stale',d('15'),'T'+d('20')+' cake',w('ap.sale.wasSold')+' '+d('5'),w('ap.sale.comesBack')+' '+d('2'),w('ap.sale.goes.RESTOCK'),'Bun',w('ap.sale.comesBack')+' '+d('1.5'),w('ap.sale.goes.DISCARD')): expect(paper).to_contain_text(text)
        assert 'RESTOCK' not in paper.inner_text() and w('ap.desk.ordered') not in paper.inner_text()
        expect(paper.locator('[role=note]')).to_have_count(0)
        fits('part-return')
        # Goods thrown away: what, how much, why, and that the amount is only the highest one.
        show(10)
        for text in (d('T20 flour'),d('2.5')+' ',w('ap.desk.condition.EXPIRED'),'Past its date','SHELF',d('130'),w('ap.desk.worthWhy')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        fits('waste')
        # A count to be put right: which count, and by how much each line goes down or up.
        show(11)
        for text in (d('CT-1'),d('T20 flour'),'−'+d('2.5'),d('7.5'),'Sugar','+'+d('0.25'),d('3.25'),'Spilled',w('ap.desk.worthWhy')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        fits('count')
        show(12)
        expect(paper.locator('[role=note]')).to_have_text(w('ap.desk.unnamed'))
        # A unit nobody named: the quantity is not said without it, and the page says that something is left.
        show(14)
        expect(paper.locator('[role=note]')).to_have_text(w('ap.desk.unnamed'))
        assert not re.search(r'(?<!\d)'+d('12')+r'(?!\d)',paper.locator('.ap-rows').inner_text()),paper.inner_text()
        # The paper says another amount than the request: both stand there, neither is dropped.
        show(15)
        for text in (d('100.25'),d('99.75')): expect(paper).to_contain_text(text)
        # Money goes back to a customer who still owes this shop: whoever approves is told how much, and may still approve.
        page.evaluate("goesBack('42.5')")
        show(1); show(15)
        for text in ('Rahim','North',d('40'),w('ap.sale.owesHere').replace('{n}','৳'+d('42.5'))): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        expect(paper.locator('a[href*="/review_approve/"]')).to_be_visible()
        fits('advance-back')
        # Goods that were sent and never came: which shipment, what is said to have become of them, and that the amount is only the highest one.
        page.evaluate("neverCame()")
        show(1); show(15)
        for text in (d('TO-1'),'Factory → Showroom',w('ap.move.kind.LOST')+' '+d('2'),d('T20 flour'),'Fell from the van',w('ap.move.when'),d('320'),w('ap.desk.worthWhy')): expect(paper).to_contain_text(text)
        assert w('ap.desk.ordered') not in paper.inner_text(),'nothing was ordered'
        expect(paper.locator('[role=note]')).to_have_count(0)
        fits('transfer')
        # Goods made otherwise than the recipe says: the good ones and the spoiled ones apart, where they are, and what went in beside what the recipe asks for.
        page.evaluate('madeLess()'); show(1); show(15)
        expect(paper.locator('h3')).to_have_text([w('ap.make.goodQty'),w('ap.make.badQty'),w('ap.make.materials')])
        lists=paper.locator('ul')
        for text in ('Milk cake',d('18'),d('North WH-1'),w('ap.make.lot'),d('MC-7'),w('ap.make.expiry')): expect(lists.nth(0)).to_contain_text(text)
        expect(lists.nth(1)).to_contain_text(d('1.5')); assert d('18') not in lists.nth(1).inner_text()
        for text in (w('ap.make.need')+' '+d('12'),w('ap.make.in')+' '+d('13.5')): expect(lists.nth(2).locator('li').first).to_contain_text(text)
        expect(lists.nth(2).locator('li').nth(1)).to_contain_text(w('ap.make.in')+' '+d('0'))
        for text in (w('ap.make.no').replace('{n}',d('12')),'Factory',w('ap.make.madeAt'),w('ap.make.askedWhy'),d('3,105')): expect(paper).to_contain_text(text)
        for word in (w('ap.desk.ordered')+' '+d('18'),w('ap.desk.arrived'),w('ap.lot.dateRight'),w('ap.desk.unnamed')): assert word not in paper.inner_text(),word
        expect(paper.locator('[role=note]')).to_have_count(0)
        fits('made')
        # The same goods were counted since (K-215): the order is finished and the counted quantity stays. The page does not say that the recipe was not followed, for it does not know.
        page.evaluate("world.seen=[{line_no:1,item_id:'eeeeee12-1111-4111-8111-111111111111',item_label:'Milk cake',counted_at:'2026-12-25T10:00:00Z'}];0"); show(1); show(15)
        for text in (w('ap.desk.countedTitle'),w('ap.make.countedWhy'),w('ap.make.materials')): expect(paper).to_contain_text(text)
        for word in (w('ap.make.askedWhy'),w('ap.desk.countedWhy')): assert word not in paper.inner_text(),word
        expect(paper.locator('[role=note] li')).to_contain_text('Milk cake')
        fits('made-counted')
        page.evaluate('world.seen=null')
        # A delivery that goes back after a count: which count it was, and that the counted goods stay.
        expect(paper).not_to_contain_text(w('ap.desk.countedBack'))
        # The approver reads which goods they are, not only that something goes back.
        page.evaluate("countedBack()"); show(1); show(15)
        for text in ('Wrong price',w('ap.desk.whichGoods'),d('T20 flour')+' · +'+d('12.5'),'Synthetic mill','North',w('ap.desk.countedAt'),d('25'),w('ap.desk.countedTitle'),w('ap.desk.countedBack')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(1)
        fits('counted-back')
        page.evaluate('unnamed()')
        page.evaluate('madeWrong()'); show(1); show(15)
        for text in (w('ap.make.whichMade'),w('ap.make.no').replace('{n}',d('12')),'Milk cake',w('ap.make.goodQty')+' '+d('18'),'Written twice'): expect(paper).to_contain_text(text)
        assert w('ap.make.badQty') not in paper.inner_text(),'nothing was spoiled'
        expect(paper.locator('[role=note]')).to_have_count(0)
        # Goods that became other goods: in, out, lost, in this order. No recipe answers for it, so whoever agrees is told to look.
        page.evaluate('becameOther()'); show(1); show(15)
        expect(paper.locator('h3')).to_have_text([w('ap.change.in'),w('ap.change.out'),w('ap.change.lost')])
        for n,texts in enumerate([(d('T20 flour'),d('8'),d('North WH-1')),('Milk cake',d('7.5'),w('ap.make.lot'),d('MC-8'),w('ap.make.expiry')),(d('T20 flour'),d('0.5'))]):
            for text in texts: expect(paper.locator('ul').nth(n)).to_contain_text(text)
        for text in (w('ap.change.when'),w('ap.method.rule'),w('ap.method.change'),w('ap.change.askedWhy'),d('640')): expect(paper).to_contain_text(text)
        for word in ('TransformLot',w('ap.make.goodQty'),w('ap.make.madeAt'),w('ap.desk.ordered')+' '+d('7.5')): assert word not in paper.inner_text(),word
        expect(paper.locator('[role=note]')).to_have_count(0)
        fits('became')
        # A drawer that was counted differently: the approver reads which one, what was counted, what it should have been and which way it differs.
        page.evaluate("countedOff(true)")
        show(1); show(15)
        for text in ('Corner shop',w('ap.sale.off.CLOSE'),d('480'),d('500'),'−৳'+d('20')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        expect(paper).not_to_contain_text('POST_DIFFERENCE')
        fits('drawer-difference')
        page.evaluate("countedOff(false)")
        show(1); show(15)
        for text in ('Corner shop',w('ap.sale.off.OPENING'),'+৳'+d('5')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        # The entry to be undone has no name here: the page says a part is missing, and shows no id.
        show(5)
        expect(paper).to_contain_text('Counted twice')
        expect(paper.locator('[role=note]')).to_have_text(w('ap.desk.unnamed'))
        assert 'cccccccc' not in paper.inner_text()
        fits('missing')
        # My own request: the same paper, and only the way back.
        page.evaluate("world.mine=true; location.hash='#/o/approvals/O07'")
        page.locator('.ap-request a[href*="/review_subject/"]').click()
        expect(paper.locator('a[href*="/withdraw_request/"]')).to_be_visible()
        expect(paper.locator('a[href*="/review_approve/"]')).to_have_count(0)
        # Already decided: nothing to press.
        page.evaluate("world.mine=false; world.state='APPROVED'")
        show(1)
        expect(paper).to_contain_text(d('547.75'))
        expect(paper.locator('.ap-review-actions')).to_have_count(0)
        # Who neither asked nor decides is told who can open it, not that something is forbidden.
        page.evaluate("world.fail=403; location.hash='#/o/approvals/O06'")
        expect(page.locator('.ap-review').first).to_be_visible()
        page.evaluate("hash=>{location.hash=hash}",'#/o/approvals/O06/'+T+'/f/review_subject/'+REQ(1))
        expect(page.locator('.ap-subject-box [role=note]')).to_contain_text(w('ap.desk.paperVoters'))
        expect(page.locator('.ap-subject-box')).not_to_contain_text(w('ap.denied'))
        expect(paper).to_have_count(0)
        # The read fails: said in words, and read again on a press.
        page.evaluate("world.fail=500; location.hash='#/o/approvals/O06'")
        expect(page.locator('.ap-review').first).to_be_visible()
        page.evaluate("hash=>{location.hash=hash}",'#/o/approvals/O06/'+T+'/f/review_subject/'+REQ(1))
        expect(page.locator('.ap-subject-box [role=alert]')).to_be_visible()
        expect(paper).to_have_count(0)
        page.evaluate("world.fail=null")
        page.locator('.ap-subject-box [role=alert]').get_by_role('button',name=w('ap.retry')).click()
        expect(paper).to_contain_text(d('547.75'))
        # An answer about another request is never shown as this one.
        page.evaluate("world.other='"+REQ(2)+"'")
        page.evaluate("location.hash='#/o/approvals/O06'")
        expect(page.locator('.ap-review').first).to_be_visible()
        page.evaluate("hash=>{location.hash=hash}",'#/o/approvals/O06/'+T+'/f/review_subject/'+REQ(1))
        expect(page.locator('.ap-subject-box [role=alert]')).to_be_visible()
        expect(paper).to_have_count(0)
        page.evaluate('world.other=null')
        # Without a request there is only the way to the list.
        page.evaluate("hash=>{location.hash=hash}",'#/o/approvals/O06/'+T+'/f/review_subject')
        expect(app).to_contain_text(w('ap.desk.pickRequest'))
        assert not page.evaluate('sent') and not errors,errors
        page.close()
    browser.close()
`,JSON.stringify(catalog)],{stdio:['ignore','inherit','inherit']});
});
