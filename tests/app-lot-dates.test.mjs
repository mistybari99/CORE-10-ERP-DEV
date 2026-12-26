// Goods kept by lot (Center C-319, K-171): the lot and its date at the receipt, on the count, and a wrong date put right after another person agreed.
// The browser part runs the real app against a scripted server in the shape of the real one, which is proven by tests/app-lots.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {refusalText} from '../web/app-buying.js';
import {deskReady,stepOps} from '../web/app-actions.js';
import {MENU,screenOps} from '../web/app-main.js';

test('The lots stand under expiry and under the goods of a shop, and putting a date right is a step inside them',()=>{
  const ops={lots:{kind:'read',outcome:'SUPPORTED'}};
  for (const id of ['B29','S10']) assert.ok(screenOps({ops},MENU.find(x=>x.id===id)).includes('lots'),id);
  for (const op of ['request_lot_expiry','correct_lot_expiry']) assert.ok(stepOps.includes(op),op);
  assert.equal(deskReady({ops:{}},'lots'),false);
  assert.equal(deskReady({ops},'lots'),true);
  for (const [reason,word] of [['lot_expiry_nothing_to_change','lotSame'],['lot_expiry_required','lotMust'],['receipt_lot_not_tracked','lotNone'],['BUSINESS_TIMEZONE_HELD','zone'],['receipt_lot_required','lotNeeded'],
    ['receipt_expiry_required','lotDate'],['receipt_lot_expired','lotExpired'],['lot_expiry_changed_meanwhile','changed']]) assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('A lot comes in with its date, is counted by its number, and a wrong date is put right by two people',()=>{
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
SCRIPT=r"""async(before)=>{
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,E,B,S1,S2,SS1,SS2,KG,PO]=[1,2,3,4,5,6,7,8,9].map(u), [MILK,SUGAR,EGGS,REQ,PAPER]=['a','b','c','d','e'].map(u);
  const id=n=>'f'+String(n).repeat(7)+'-0000-4000-8000-000000000000', [P1,P2,M1,M2,E1,LM,LS,LE,NOTE,REVIEW]=[0,1,2,3,4,5,6,7,8,9].map(id), OLD='f0000001-0000-4000-8000-000000000000';
  Object.assign(window,{ids:{T,E,B,S1,S2,SS1,SS2,KG,PO,MILK,SUGAR,EGGS,REQ,PAPER,P1,P2,M1,M2,E1,LM,LS,LE,NOTE,REVIEW,OLD},sent:[],asked:[],
    world:{root:true,may:true,refuse:null,ask:null,state:'SUBMITTED',mine:true,changed:false,date:'2027-03-31',dates:[],paged:false,many:false,none:false}});
  const at='2026-12-24T10:00:00Z',ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REQ,...receipt}}}),no=(status,reason)=>({status,body:{code:'refused',reason}}),shut={status:403,body:{code:'forbidden'}};
  const where=(site,q,root)=>({site_id:site,site_label:site===S1?'Mirpur shop':'Uttara shop',location_id:site===S1?P1:P2,location_code:'STORE',...(root?{quantity:q}:{})});
  const lot=(root,lot_id,item_id,item_label,base_unit,lot_code,expiry_date,places,more={})=>({lot_id,item_id,item_label,base_unit,lot_code,expiry_date,expired:false,received_at:at,expiry_required:false,
    places:places.map(([s,q])=>where(s,q,root)),dates:[{expiry_date,recorded_at:at,reason:null}],...(root?{quantity:String(places.reduce((a,[,q])=>a+Number(q),0))}:{}),...more});
  const all=root=>{
    const rows=[lot(root,M2,MILK,'Milk','kg','M-2','2026-12-20',[[S1,'6']],{expired:true,expiry_required:true}),
      lot(root,M1,MILK,'Milk','kg','M-1',world.date,[[S1,'10'],[S2,'4']],{expiry_required:true,dates:[{expiry_date:'2027-03-31',recorded_at:at,reason:null},...world.dates]}),lot(root,E1,EGGS,'Eggs','pc','E-7','2027-01-05',[[S1,'0']])];
    if (world.many) for (let n=10;n<40;n++) rows.push(lot(root,'f0000'+n+'0-0000-4000-8000-000000000000',SUGAR,'Sugar','kg','S-'+n,null,[[S1,'1']]));
    return rows;
  };
  const site=scope=>({[SS1]:S1,[SS2]:S2})[scope];
  const command=(action)=>({kind:'command',outcome:'SUPPORTED',action});
  const reads=['hierarchy','status','my_authority','grant_places','lots','purchase_orders','stock_places','stock_counts'];
  const commands={open_stock_sheet:'OpenEvidenceIntent',register_stock_sheet:'RegisterStockSheetEvidence',request_lot_expiry:'CorrectLotExpiry',correct_lot_expiry:'CorrectLotExpiry',b04_record_receipt_evidence:'RecordReceiptEvidence',
    open_delivery_note:'OpenEvidenceIntent',register_delivery_note:'RegisterGoodsReceiptEvidence',request_receipt_approval:'RecordReceiptEvidence',b04_issue_stock:'IssueStock',b04_record_count:'RecordCount',request_waste_approval:'RecordDisposition',b04_record_disposition:'RecordDisposition'};
  const shelf=(root,item_id,item_label,account_id,more={},q='5')=>({account_id,item_id,item_label,base_uom_id:KG,base_unit:'kg',units:[{uom_id:KG,unit:'kg'}],lot_code:null,expiry_date:null,...more,...(root?{quantity:q,average_cost:'10'}:{})});
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      ...[[S1,'Mirpur shop'],[S2,'Uttara shop']].map(([id,label])=>({kind:'SITE',id,parent_id:B,label,state:'ACTIVE',subkind:'SHOP'}))]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[[SS1,S1],[SS2,S2]].map(([scope_id,site_id])=>({kind:'PLACE',scope_id,scope_kind:'SITE',label:'Shop',entity_id:E,business_id:B,site_id}))}),
    lots:({after_lot_id},scope)=>{
      const root=scope===T; if (root && !world.root) return shut;
      const rows=world.none ? [] : all(root).filter(x=>root || x.places.some(p=>p.site_id===site(scope))).map(x=>root ? x : {...x,places:x.places.filter(p=>p.site_id===site(scope))}), cut=world.paged ? 1 : rows.length;
      return {as_of:new Date().toISOString(),may:{correct:root && world.may},rows:after_lot_id ? rows.slice(cut) : rows.slice(0,cut),next_after:!after_lot_id && world.paged ? rows[cut-1].lot_id : null,
        sheets:[{sheet_id:OLD,sheet_no:'LD-0',site_id:S1,site_label:'Mirpur shop',registered_at:at}],
        requests:root && world.ask ? [{request_id:REQ,state:world.state,mine:world.mine,asked_at:at,valid_until:world.ask.valid_until,review_id:world.state==='APPROVED'?REVIEW:null,lot_id:world.ask.lot_id,item_label:'Milk',lot_code:'M-1',
          current_expiry_date:world.ask.current_expiry_date ?? null,expiry_date:world.ask.expiry_date ?? null,reason:world.ask.reason,sheet_id:world.ask.sheet_id,date_changed:world.changed}] : []};
    },
    open_stock_sheet:()=>ok({intent_id:REQ}),register_stock_sheet:()=>ok({artifact_id:PAPER}),
    request_lot_expiry:q=>world.refuse ? no(422,world.refuse) : (world.ask=q,world.state='SUBMITTED',ok({request_id:REQ})),
    correct_lot_expiry:q=>{
      const {valid_until,...was}=world.ask, {review_id,...now}=q;
      if (review_id!==REVIEW || JSON.stringify(Object.entries(was).sort())!==JSON.stringify(Object.entries(now).sort())) return no(422,'reviewed_request_differs');
      world.dates.push({expiry_date:q.expiry_date ?? null,recorded_at:at,reason:q.reason}); world.date=q.expiry_date ?? null; world.ask=null; return ok();
    },
    purchase_orders:({po_id},scope)=>{
      const line=(po_line_id,item_label,by_lot,expiry_required)=>({po_id:PO,po_line_id,item_label,unit:'kg',uom_id:KG,ordered:'20',received:'0',remaining:'20',by_lot,expiry_required});
      const head={po_id:PO,order_code:'PO-7',supplier_label:'Dairy',entity_label:'Synthetic company',state:'ORDERED',currency:'BDT',ordered_at:at};
      return po_id ? {...head,rows:[line(LM,'Milk',true,true),line(LS,'Sugar',false,false),line(LE,'Eggs',true,false)],notes:[{note_id:NOTE,note_no:'DN-1',registered_at:at}],places:[{location_id:P1,location_code:'STORE',location_kind:'STORE'}],requests:[]}
        : {rows:[head],requests:[],next_after:null};
    },
    b04_record_receipt_evidence:()=>world.refuse ? no(422,world.refuse) : ok(),
    stock_places:({location_id},scope)=>{
      const root=scope===T; if (root && !world.root) return shut;
      const waste=root && world.waste ? [{request_id:REQ,mine:true,asked_at:at,valid_until:'2036-01-01T00:00:00Z',can_finish:world.wasteState==='APPROVED',state:world.wasteState,currency:'BDT',approved_limit:world.waste.approved_limit,sheet_no:'W-1',
        site_id:S1,site_label:'Mirpur shop',location_code:'STORE',item_label:'Milk',lot_code:'M-2',expiry_date:'2026-12-20',unit:'kg',waste:world.waste.goods}] : [];
      return {as_of:at,...(world.byLots ? {waste_by_lot:true} : {}),places:[{location_id:P1,location_code:'STORE',location_kind:'STORE',site_id:S1,site_label:'Mirpur shop'}],sheets:[],requests:waste,next_after:null,
        rows:location_id ? [shelf(root,MILK,'Milk',M1,{lot_id:M1,lot_code:'M-1',expiry_date:'2027-03-31'}),shelf(root,MILK,'Milk',M2,{lot_id:M2,lot_code:'M-2',expiry_date:'2026-12-20'}),...(world.onlyLots?[]:[shelf(root,SUGAR,'Sugar',E1)])] : []};
    },
    b04_record_count:()=>ok(),b04_issue_stock:()=>ok(),
    request_waste_approval:({valid_until,approved_limit,...goods})=>world.refuse ? no(422,world.refuse) : (world.waste={goods,approved_limit},world.wasteState='SUBMITTED',ok({approval_request_id:REQ,currency:'BDT'})),
    b04_record_disposition:input=>JSON.stringify(input)===JSON.stringify(world.waste?.goods) ? (world.waste=null,ok({result_id:REQ})) : no(409,'DISPOSITION_APPROVAL_HELD'),
    stock_counts:({count_id})=>({as_of:at,next_after:null,requests:[],rows:count_id ? [{count_id:PO,discrepancy_id:M2,item_label:'Milk',lot_code:'M-2',expiry_date:'2026-12-20',unit:'kg',base_unit:'kg',counted:'5',books:'6',difference:'-1',differs:true}]
      : [{count_id:PO,sheet_no:'C-1',site_id:S1,site_label:'Mirpur shop',location_code:'STORE',counted_at:at,open:1,differences:1}],...(count_id ? {count_id:PO,sheet_no:'C-1',site_id:S1,site_label:'Mirpur shop',location_code:'STORE',counted_at:at,mine:true} : {})})};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([k,v])=>[k,command(v)]))},
      screens:{lots:{read:'lots',authority:['CorrectLotExpiry'],ops:['request_lot_expiry','correct_lot_expiry']},b04_purchase:{authority:[],ops:['open_delivery_note','register_delivery_note','request_receipt_approval','b04_record_receipt_evidence']},
        b04_transfer:{authority:[],ops:['open_stock_sheet','register_stock_sheet','b04_issue_stock','b04_record_count']},b04_stock:{authority:[],ops:['request_waste_approval','b04_record_disposition']}},explore:{ops:{}}}};
    if (idempotency_key) sent.push({op,input,scope_id}); else asked.push({op,input,scope_id});
    const answer=answers[op]?.(input??{},scope_id) ?? {rows:[]};
    return answer.status ? answer : {status:200,body:answer};
  }});
}"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')
    page.set_default_timeout(10000)
    expect.set_options(timeout=10000)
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
    tap=lambda key:page.get_by_role('button',name=w(key),exact=True).first.click()
    says=lambda key:expect(app).to_contain_text(w(key))
    silent=lambda key:expect(app).not_to_contain_text(w(key))
    warns=lambda key:expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w(key))
    card=lambda text:page.locator('.ap-desk .ap-order',has_text=text)
    main=lambda:[x.inner_text() for x in page.locator('.ap-buy-send:visible').all()]
    def go(op,place='B29',site=False,**world):
        now,done=page.evaluate('[world,sent]')
        page.goto('https://screen.invalid/#/b/'+ids['B']+('/s/'+ids['S1'] if site else '')+'/stock/'+place)
        page.reload()
        page.evaluate(SCRIPT,[{**now,**world},done])
        page.locator('#app a[href*="/f/'+op+'"]').first.click()
        expect(page.locator('.ap-desk')).to_be_visible()
        expect(page.locator('#app [role=status]',has_text=w('ap.loading'))).to_have_count(0)
    def look(name):
        for lang in ('EN','ENG_BNG','BN'):
            page.evaluate('l=>front.setProfile(l)',lang)
            page.wait_for_timeout(60)
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(name,lang,width)
                small=page.evaluate("[...document.querySelectorAll('.ap-desk :is(button:not([hidden]),a,select,input:not([type=checkbox]),summary)')].filter(e=>e.offsetParent).map(e=>[e.textContent.slice(0,30),e.getBoundingClientRect().width,e.getBoundingClientRect().height]).filter(x=>x[1]<44||x[2]<44)")
                assert not small,(name,lang,width,small)
                text=page.inner_text('#app')
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','LOT_DATE','ACCEPTED','[object'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'lots-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))
    sent=lambda op:[x for x in page.evaluate('sent') if x['op']==op]
    bn=lambda text:text.translate(str.maketrans('0123456789','০১২৩৪৫৬৭৮৯'))
    put=lambda name,value:page.locator('#'+name).fill(value)

    # ------------------------------------------------ the receipt asks for the lot where the business keeps goods by lot, and only there
    go('b04_record_receipt_evidence','S07',site=True)
    card('PO-7').click() if card('PO-7').count() else page.locator('.ap-desk .ap-order').first.click()
    expect(page.locator('#got-0-lot')).to_be_visible()
    expect(page.locator('#got-1-lot')).to_have_count(0)
    expect(page.locator('#got-2-lot')).to_be_visible()
    # A date that may be missing says so; a date that is a must does not.
    expect(page.locator('.ap-buy-line').nth(0)).not_to_contain_text(w('ap.lot.mayBlank'))
    expect(page.locator('.ap-buy-line').nth(2)).to_contain_text(w('ap.lot.mayBlank'))
    look('receipt')
    put('got-0-qty','10')
    tap('ap.desk.reviewReceipt')
    warns('ap.make.lotRule')
    put('got-0-lot','M 3')
    tap('ap.desk.reviewReceipt')
    warns('ap.make.lotRule')
    put('got-0-lot','M-৩')
    tap('ap.desk.reviewReceipt')
    warns('ap.make.expiryRule')
    put('got-0-expiry','2027-04-30')
    put('got-1-qty','5')
    put('got-2-qty','2')
    put('got-2-lot','E-8')
    # A second lot of the same goods is a line of its own, with an empty number.
    page.get_by_role('button',name=w('ap.lot.another'),exact=True).first.click()
    expect(page.locator('#got-1-lot')).to_have_value('')
    expect(page.locator('#got-1-condition')).to_have_value('ACCEPTED')
    put('got-1-qty','1')
    page.locator('#got-1-condition').select_option('REJECTED')      # sent back at the door: no lot is needed
    tap('ap.desk.reviewReceipt')
    says('ap.desk.saveReceipt')
    expect(app).to_contain_text(bn('M-3'))
    look('receipt-review')
    assert page.evaluate("[...document.querySelectorAll('.ap-buy-summary strong')].every(e=>e.getClientRects().length===1)")      # the name stays on one line on a phone
    tap('ap.desk.saveReceipt')
    says('ap.desk.receiptPart')
    lines=sent('b04_record_receipt_evidence')[-1]['input']['receipt_lines']
    assert [(x['po_line_id'],x['condition'],x.get('lot_code'),x.get('expiry_date')) for x in lines]==[(ids['LM'],'ACCEPTED','M-3','2027-04-30'),(ids['LM'],'REJECTED',None,None),(ids['LS'],'ACCEPTED',None,None),(ids['LE'],'ACCEPTED','E-8',None)],lines
    assert not [x for x in lines if 'lot_code' not in x and 'expiry_date' in x]

    # ------------------------------------------------ each lot is counted by its number; goods taken out are named once
    go('b04_record_count','S11',site=True)
    expect(page.locator('.ap-buy-line')).to_have_count(3)
    expect(page.locator('.ap-buy-line legend').nth(0)).to_contain_text(bn('M-1'))
    expect(page.locator('.ap-buy-line legend').nth(1)).to_contain_text(bn('M-2'))
    assert w('ap.move.lot') not in page.locator('.ap-buy-line legend').nth(2).inner_text()
    look('count')
    put('sheetNo','C-9')
    put('count-1-qty','5')
    tap('ap.desk.reviewReceipt')
    expect(page.locator('.ap-buy-summary')).to_contain_text(bn('M-2'))
    tap('ap.desk.saveCount')
    says('ap.desk.countSaved')
    assert [x['account_id'] for x in sent('b04_record_count')[-1]['input']['observations']]==[ids['M2']]
    go('stock_counts','S11',site=True)
    page.locator('.ap-desk .ap-order').first.click()
    expect(page.locator('.ap-report-row')).to_contain_text(bn('M-2'))
    go('b04_issue_stock','S10',site=True)
    assert page.locator('#use-0-item option').count()==3,'milk stands once in the choice: the server lets the lot go first that ends first'

    # ------------------------------------------------ waste: the command knows no lot yet, so the page says it instead of being refused
    go('b04_record_disposition','B27')
    page.get_by_role('button',name=w('ap.desk.newWaste'),exact=True).click() if page.get_by_role('button',name=w('ap.desk.newWaste'),exact=True).count() else None
    expect(app).to_contain_text(w('ap.lot.noWaste').replace('{names}','Milk'))
    assert page.locator('#item option').count()==2
    look('waste')
    # A server that takes the lot: each lot stands for itself, and the one that ended can go out. Nothing decides an order here.
    page.evaluate('world.byLots=true')
    go('b04_record_disposition','B27')
    page.get_by_role('button',name=w('ap.desk.newWaste'),exact=True).click()
    assert w('ap.lot.noWaste').split('{')[0] not in app.inner_text()
    says('ap.lot.wasteWhich')
    expect(page.locator('#item option')).to_have_count(4)
    page.locator('#item').select_option(ids['SUGAR'])
    page.locator('#item').select_option(ids['M1'])
    expect(page.locator('#item option:checked')).to_contain_text(bn('M-1'))
    put('qty','5')
    page.locator('#kind').select_option('EXPIRED')
    page.locator('#reason').fill('Synthetic: past its date')
    put('sheetNo','W-1')
    page.evaluate("world.refuse='disposition_lot_not_expired'")
    tap('ap.desk.ask')
    says('ap.no.lotFresh')
    page.evaluate('world.refuse=null')
    page.locator('#item').select_option(ids['M2'])
    look('waste-lot')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    out=page.evaluate("sent.filter(x=>x.op==='request_waste_approval').at(-1).input")
    assert (out['item_id'],out['lot_id'],out['qty'],out['disposition_kind'])==(ids['MILK'],ids['M2'],'5','EXPIRED'),out
    expect(app).to_contain_text(bn('M-2'))
    look('waste-lot-waiting')
    go('b04_record_disposition','B27')
    expect(page.locator('.ap-desk-asked')).to_contain_text(bn('M-2'))
    page.locator('.ap-desk-asked button').click()
    tap('ap.desk.askNew')
    expect(page.locator('#item option:checked')).to_contain_text(bn('M-2'))
    page.evaluate("world.wasteState='APPROVED'")
    go('b04_record_disposition','B27')
    page.locator('.ap-desk-asked button').click()
    tap('ap.desk.saveWaste')
    says('ap.desk.wasteSaved')
    assert page.evaluate("sent.filter(x=>x.op==='b04_record_disposition').at(-1).input.lot_id")==ids['M2']
    # Goods without a lot name none.
    go('b04_record_disposition','B27')
    page.get_by_role('button',name=w('ap.desk.newWaste'),exact=True).click()
    page.locator('#item').select_option(ids['M2'])
    page.locator('#item').select_option(ids['SUGAR'])
    put('qty','1')
    page.locator('#kind').select_option('SPOILED')
    page.locator('#reason').fill('Synthetic: wet bag')
    put('sheetNo','W-2')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    out=page.evaluate("sent.filter(x=>x.op==='request_waste_approval').at(-1).input")
    assert out['item_id']==ids['SUGAR'] and 'lot_id' not in out,out
    page.evaluate('Object.assign(world,{byLots:false,waste:null})')

    # ------------------------------------------------ the lots of the business
    go('lots')
    says('ap.lot.lead')
    expect(card(bn('M-2'))).to_contain_text(w('ap.desk.condition.EXPIRED'))
    expect(card(bn('M-1'))).to_contain_text(w('ap.lot.left')+' '+bn('14'))
    expect(card(bn('E-7'))).to_contain_text(w('ap.lot.gone'))
    look('list')
    card(bn('M-1')).click()
    expect(app).to_contain_text('Uttara shop')
    expect(page.locator('details.ap-more')).to_have_count(0)                # one date only: nothing was there before
    silent('ap.lot.moved')
    look('one')
    tap('ap.lot.fix')
    expect(page.locator('#none')).to_have_count(0)                  # a must cannot be taken away
    tap('ap.desk.ask')
    warns('ap.make.expiryRule')
    put('date','2027-03-31')
    tap('ap.desk.ask')
    warns('ap.no.lotSame')
    put('date','2027-01-31')
    tap('ap.desk.ask')
    warns('ap.desk.reasonRule')
    put('reason','The packet says January')
    tap('ap.desk.ask')
    warns('ap.choose')                                              # two shops hold it, so the paper says which one looked
    expect(page.locator('#sheetNo')).to_have_count(0)
    page.locator('#paperSite').select_option(ids['S2'])
    expect(page.locator('#sheet')).to_have_count(0)                 # the paper that waits is of the other shop
    expect(page.locator('#date')).to_have_value('2027-01-31')
    tap('ap.desk.ask')
    warns('ap.desk.sheetRule')
    put('sheetNo','LD-৫')
    look('form')
    page.evaluate("world.refuse='lot_expiry_changed_meanwhile'")
    tap('ap.desk.ask')
    warns('ap.no.changed')
    page.evaluate('world.refuse=null')
    tap('ap.desk.ask')
    says('ap.desk.waiting')
    papers=[x for x in page.evaluate('sent') if x['op'] in ('open_stock_sheet','register_stock_sheet')][-2:]
    assert [(x['scope_id'],x['input']['sheet_kind'],x['input']['sheet_no']) for x in papers]==[(ids['SS2'],'LOT_DATE','LD-5')]*2
    assert len([x for x in sent('open_stock_sheet') if x['input']['sheet_kind']=='LOT_DATE'])==1,'the paper is written down once, also after a refusal'
    q=sent('request_lot_expiry')[-1]
    assert q['scope_id']==ids['T'] and {k:v for k,v in q['input'].items() if k!='valid_until'}==dict(lot_id=ids['M1'],current_expiry_date='2027-03-31',expiry_date='2027-01-31',reason='The packet says January',sheet_id=ids['PAPER']),q
    expect(page.locator('.ap-buy-send:visible')).to_have_count(1)
    assert main()==[w('ap.desk.checkApproval')]
    look('waiting')
    page.evaluate("Object.assign(world,{state:'APPROVED',mine:false})")
    tap('ap.desk.checkApproval')
    says('ap.desk.askerFinishes')
    silent('ap.lot.now')
    page.evaluate("Object.assign(world,{mine:true,changed:true})")
    go('lots')
    says('ap.lot.asked')
    card(bn('M-1')).last.click()
    says('ap.lot.moved')
    silent('ap.lot.now')                                            # another correction came first: this one would be refused
    says('ap.lot.fix')
    go('lots',changed=False)
    card(bn('M-1')).first.click()
    assert main()==[w('ap.lot.now')]
    look('approved')
    tap('ap.lot.now')
    says('ap.lot.saved')
    done=sent('correct_lot_expiry')
    assert len(done)==1 and done[0]['input']=={**{k:v for k,v in q['input'].items() if k!='valid_until'},'review_id':ids['REVIEW']}
    page.locator('details summary',has_text=w('ap.lot.before')).click()
    says('ap.lot.asCame')
    expect(app).to_contain_text('The packet says January')
    look('saved')

    # Eggs need no date, so "there is none" can be said, and then no date is sent.
    go('lots')
    card(bn('E-7')).click()
    tap('ap.lot.fix')
    page.locator('#none').check()
    expect(page.locator('#date')).to_have_count(0)
    put('reason','Nothing stands on them')
    page.locator('#sheet').select_option(ids['OLD'])                # one shop: its waiting paper is offered at once
    tap('ap.desk.ask')
    says('ap.desk.waiting')
    q=sent('request_lot_expiry')[-1]['input']
    assert 'expiry_date' not in q and q['current_expiry_date']=='2027-01-05' and q['sheet_id']==ids['OLD'],q
    says('ap.lot.noDate')
    # That paper is spoken for: another lot needs its own.
    go('lots')
    card(bn('M-2')).first.click()
    tap('ap.lot.fix')
    expect(page.locator('#sheetNo')).to_have_count(1)
    expect(page.locator('#sheet')).to_have_count(0)

    # A lot on a later page of the list is found again after the page is read anew.
    go('lots',paged=True,ask=None)
    expect(card(bn('M-1'))).to_have_count(0)
    tap('ap.desk.more')
    card(bn('M-1')).click()
    says('ap.lot.fix')
    # Many lots are searched by name or number, in either script.
    go('lots',paged=False,many=True)
    says('ap.moreRows') if False else None
    put('find','s-১২')
    expect(page.locator('.ap-desk .ap-order')).to_have_count(1)
    expect(card(bn('S-12'))).to_contain_text(w('ap.lot.noDate'))
    put('find','zzz')
    says('ap.empty')

    # Who works at a shop sees the lots there, and neither what is left nor a way to change a date.
    go('lots','S10',site=True,root=False,many=False)
    expect(page.locator('.ap-desk .ap-order')).to_have_count(3)
    silent('ap.lot.gone')
    card(bn('M-1')).click()
    silent('ap.lot.fix')
    expect(app).not_to_contain_text(w('ap.lot.left')+' ')
    expect(app).not_to_contain_text('Uttara shop')
    go('lots',root=True,may=False)
    card(bn('M-1')).click()
    silent('ap.lot.fix')
    go('lots',may=True,none=True)
    says('ap.lot.none')
    assert not errors,errors
    browser.close()
`],{stdio:['ignore','inherit','inherit'],timeout:300000});
});
