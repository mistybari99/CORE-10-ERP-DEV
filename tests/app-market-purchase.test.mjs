// Goods bought at the market (Center K-138): the seller's slip, what was bought, the approval of another person, and the purchase (B17, S07).
// The browser part runs the real app against a scripted server. The server behind it is proven by tests/app-direct-purchase.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {refusalText} from '../web/app-buying.js';
import {deskOps,deskReady,stepOps} from '../web/app-actions.js';
import {MENU,screenOps,taskOps} from '../web/app-main.js';

const STEPS=['open_purchase_slip','register_purchase_slip','request_direct_purchase_approval','b04_record_direct_purchase'];
test('Buying at the market is one task of the order page and of the site, and its steps are inside it',()=>{
  const ops=Object.fromEntries(Object.keys(deskOps).map(op=>[op,{kind:'command',outcome:'SUPPORTED',action:'X'}]));
  for (const id of ['B17','S07']) {
    const row=MENU.find(x=>x.id===id);
    assert.ok(taskOps({ops},row).includes('direct_purchases'),id);
    for (const op of STEPS) assert.ok(stepOps.includes(op) && screenOps({ops},row).includes(op) && !taskOps({ops},row).includes(op),id+' '+op);
  }
  assert.equal(deskReady({ops:{}},'direct_purchases'),false);
  assert.equal(deskReady({ops:{direct_purchases:{kind:'read',outcome:'SUPPORTED'}}},'direct_purchases'),true);
});
test('A purchase at the market that is refused says why in its own words',()=>{
  for (const [reason,word] of [['DIRECT_PURCHASE_NEEDS_APPROVAL','approval'],['direct_purchase_total_differs_from_note','slipTotal'],['direct_purchase_note_already_used','done'],
    ['direct_purchase_note_no_already_recorded','slipTwice'],['direct_purchase_note_names_another_supplier','slipOther'],['direct_purchase_note_is_a_delivery_note','slipOther'],
    ['direct_purchase_date_in_future','future'],['direct_purchase_site_without_entity','place'],
    ['purchase_slip_made_a_purchase','slipUsed'],['purchase_slip_already_withdrawn','slipGone'],['direct_purchase_note_withdrawn','slipGone']]) assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('A slip is saved at the site, the goods come to its total, another person approves, and exactly that purchase is recorded once',()=>{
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
  const [T,E,B,S,S2,SS,SS2,SUP,KG]=[1,2,3,4,5,6,7,8,9].map(u), id=x=>'a'+String(x).repeat(7)+'-0000-4000-8000-000000000000';
  const [FLOUR,SUGAR,SACK,SHELF,ROOM,FAR,SLIP,OLD,REQ,PO]=[0,1,2,3,4,5,6,7,8,9].map(id), INTENT='b5000000-0000-4000-8000-000000000000';
  Object.assign(window,{ids:{T,E,B,S,S2,SS,SS2,SUP,KG,FLOUR,SUGAR,SACK,SHELF,ROOM,FAR,SLIP,OLD,REQ,PO,INTENT},sent:[],
    world:{slips:[],ask:null,state:'SUBMITTED',bought:false,siteOnly:false,noList:false,drop:null,refuse:null,twoStores:true,readFails:0}});
  const at='2026-12-24T10:00:00Z',ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REQ,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const place=(location_id,location_code,site_id,site_label)=>({location_id,location_code,location_kind:'STORE',site_id,site_label});
  const reads=['hierarchy','status','my_authority','items','units','parties','purchase_orders','direct_purchases','grant_places','my_requests','receipts'];
  const commands={open_purchase_slip:'OpenEvidenceIntent',register_purchase_slip:'RegisterGoodsReceiptEvidence',request_direct_purchase_approval:'RecordDirectPurchase',b04_record_direct_purchase:'RecordDirectPurchase',withdraw_purchase_slip:'WithdrawPurchaseSlip'};
  const order=()=>({po_id:PO,order_code:'PO-000009',state:'RECEIVED',ordered_at:at,supplier_id:SUP,supplier_label:'Synthetic trader',entity_id:E,entity_label:'Synthetic company',direct:true,currency:'BDT',total:'1025.5',approved_limit:'1025.5'});
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:S,parent_id:B,label:'North WH-1',state:'ACTIVE'},{kind:'SITE',id:S2,parent_id:B,label:'South WH-2',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    items:()=>({rows:[{kind:'UNIT',id:KG,code:'kg',label:'kg',unit_precision:3},{kind:'ITEM',id:FLOUR,label:'T20 flour',item_kind:'GOODS',state:'ACTIVE',base_uom_id:KG,base_unit:'kg'},{kind:'ITEM',id:SUGAR,label:'Sugar',item_kind:'GOODS',state:'ACTIVE',base_uom_id:KG,base_unit:'kg'}]}),
    parties:()=>world.noList?no(403,'forbidden'):({rows:[{id:SUP,name:'Synthetic trader',state:'ACTIVE',roles:['supplier']}]}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:SS,scope_kind:'SITE',label:'North WH-1',entity_id:E,business_id:B,site_id:S},{kind:'PLACE',scope_id:SS2,scope_kind:'SITE',label:'South WH-2',entity_id:E,business_id:B,site_id:S2}]}),
    my_requests:()=>({rows:world.ask?[{kind:'MINE',id:REQ,state:world.state}]:[]}),
    direct_purchases:(input,scope)=>{
      if (world.readFails && scope===T) return no(world.readFails,'unavailable');
      if (scope===T && world.siteOnly) return no(403,'forbidden');
      const site={[SS]:S,[SS2]:S2}[scope], root=scope===T, mine=x=>root||x.site_id===site;
      if (!root && !site) return no(403,'forbidden');
      return {slips:world.bought?[]:world.slips.filter(mine).map(({total,currency,...x})=>({...x,...(root?{total,currency}:{}),can_withdraw:!!world.mayOut?.includes(x.site_id)})),
        withdrawn:(world.gone??[]).filter(mine).map(({total,currency,...x})=>root?{...x,total,currency}:x),
        places:[{...place('99999999-0000-4000-8000-00000000009f','SAFE-1',S,'North WH-1'),location_kind:'SAFE'},place(SHELF,'SHELF-1',S,'North WH-1'),...(world.twoStores?[place(ROOM,'ROOM-2',S,'North WH-1')]:[]),place(FAR,'FAR-1',S2,'South WH-2')].filter(mine).map(x=>({...x,can_receive:!world.noStoreRight})),
        more_slips:!!world.many,...(world.kept ? {lot_goods:world.kept} : {}),suppliers:root||world.noSellers?[]:[{supplier_id:SUP,supplier_label:'Synthetic trader'}],
        requests:root&&world.ask&&!world.bought&&['SUBMITTED','APPROVED','ASK_AGAIN'].includes(world.state)?[{...world.ask,state:world.state}]:[]};
    },
    open_purchase_slip:({expires_at,...said},scope)=>scope!==SS&&scope!==SS2?no(403,'forbidden'):(world.intent=said,ok({intent_id:INTENT})),
    withdraw_purchase_slip:({slip_id,reason},scope)=>{
      const x=world.slips.find(s=>s.slip_id===slip_id);
      if (world.refuse) return no(422,'invalid',world.refuse);
      if (!x) return world.gone?.some(s=>s.slip_id===slip_id&&s.reason===reason)?ok():no(409,'held','purchase_slip_already_withdrawn');
      if (!world.mayOut?.includes(x.site_id)||scope!==(x.site_id===S?SS:SS2)) return no(403,'forbidden');
      world.slips=world.slips.filter(s=>s!==x); if (world.ask?.purchase.slip_id===slip_id) world.ask=null;
      world.gone=[{...x,withdrawn_at:at,reason},...(world.gone??[])];
      return ok();
    },
    register_purchase_slip:({intent_id,captured_at,...said},scope)=>scope!==SS&&scope!==SS2?no(403,'forbidden'):!same(said,world.intent)?no(422,'invalid','evidence_intent_digest_mismatch'):(
      world.slips.some(x=>x.slip_id===SLIP)||world.slips.unshift({slip_id:SLIP,site_id:scope===SS?S:S2,site_label:scope===SS?'North WH-1':'South WH-2',supplier_label:'Synthetic trader',registered_at:at,currency:'BDT',...said}),ok({artifact_id:SLIP})),
    request_direct_purchase_approval:({valid_until,...purchase},scope)=>scope!==T?no(403,'forbidden'):world.refuse?no(409,'conflict',world.refuse):(world.ask={request_id:REQ,mine:true,asked_at:at,valid_until,can_finish:false,
      slip_no:'M-17',site_id:S,site_label:'North WH-1',supplier_label:'Synthetic trader',total:'1025.5',currency:'BDT',purchase},ok({approval_request_id:REQ})),
    b04_record_direct_purchase:(input,scope)=>scope!==T||world.noStoreRight?no(403,'forbidden'):world.state==='APPROVED'&&same(input,world.ask.purchase)?(world.bought=true,ok({result_id:PO})):no(409,'held','DIRECT_PURCHASE_NEEDS_APPROVAL'),
    purchase_orders:input=>input.po_id?{...order(),rows:[{po_line_id:SACK,line_no:1,item_id:FLOUR,item_label:'T20 flour',uom_id:KG,unit:'kg',base_uom_id:KG,base_unit:'kg',ordered:'20',received:'20',remaining:'0',unit_price:'50'}],requests:[],notes:[],places:[]}
      :{rows:world.bought?[order(),{...order(),po_id:OLD,order_code:'PO-000008',direct:false}]:[],requests:[],next_after:null}};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }      // what a reload keeps, before the page asks for anything
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).filter(([x])=>x!==world.closed).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:{b04_purchase:{ops:Object.keys(commands),authority:Object.values(commands)}},explore:{ops:{}}}};
    if (commands[op]) sent.push({op,input,scope_id,key:idempotency_key});
    if (world.drop===op) { world.drop=null; answers[op](input,scope_id); throw Error('connection lost'); }
    const answer=answers[op]?.(input??{},scope_id) ?? {rows:[]};
    return answer.status ? answer : {status:200,body:answer};
  }});
}"""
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
    says=lambda key:expect(app).to_contain_text(w(key))
    warns=lambda key:expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w(key))
    sent=lambda op:[x for x in page.evaluate('sent') if x['op']==op]
    # The browser forgets everything; what the server knows, and what was sent, stay.
    def reopen():
        world,done=page.evaluate('[world,sent]')
        page.reload()
        page.evaluate(SCRIPT,[world,done])
    def fresh():
        page.goto(root+'/buying/B17')
        reopen()
        page.locator('#app a[href*="direct_purchases"]').first.click()
    def look(name):
        for lang in ('EN','ENG_BNG','BN'):
            page.evaluate('l=>front.setProfile(l)',lang)
            page.wait_for_timeout(60)
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(name,lang,width)
                small=page.evaluate("[...document.querySelectorAll('.ap-desk :is(button:not([hidden]),a,select,input)')].filter(e=>e.offsetParent).map(e=>[e.textContent.slice(0,30),e.getBoundingClientRect().width,e.getBoundingClientRect().height]).filter(x=>x[1]<44||x[2]<44)")
                assert not small,(name,lang,width,small)
                text=page.inner_text('#app')
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','STORE','RECEIVED'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'market-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))

    # The slip: nothing is sent until the site, the supplier, the number and the sum are there.
    page.goto(root+'/buying/B17')
    page.locator('#app a[href*="direct_purchases"]').first.click()
    says('ap.desk.noSlip')
    look('empty')
    tap('ap.desk.newSlip')
    tap('ap.desk.saveSlip')
    warns('ap.choose')
    page.locator('#site').select_option(ids['S'])
    tap('ap.desk.saveSlip')
    warns('ap.desk.supplierRule')
    page.locator('#supplier').select_option(ids['SUP'])
    page.locator('#slipNo').fill('two words')
    tap('ap.desk.saveSlip')
    warns('ap.desk.slipRule')
    page.locator('#slipNo').fill('M-১৭')
    tap('ap.desk.saveSlip')
    warns('ap.desk.amountRule')
    page.locator('#slipTotal').fill('১০২৫.৫')
    look('slip')
    assert not page.evaluate('sent')
    # The answer to the second step is lost: pressing again sends the same document with the same key, and opens no second place for it.
    page.evaluate("world.drop='register_purchase_slip'")
    tap('ap.desk.saveSlip')
    warns('ap.desk.unknown')
    tap('ap.desk.saveSlip')
    expect(page.locator('#line-0-item')).to_be_visible()
    said=dict(supplier_id=ids['SUP'],slip_no='M-17',total='1025.5')
    opened,saved=sent('open_purchase_slip'),sent('register_purchase_slip')
    assert len(opened)==1 and opened[0]['scope_id']==ids['SS'] and opened[0]['input'].pop('expires_at') and opened[0]['input']==said,opened
    assert len(saved)==2 and saved[0]==saved[1] and saved[0]['scope_id']==ids['SS'],saved
    assert {k:v for k,v in saved[0]['input'].items() if k!='captured_at'}=={**said,'intent_id':ids['INTENT']},saved

    # The goods: what is typed has to come to the sum on the paper.
    page.locator('#line-0-item').select_option(ids['FLOUR'])
    page.locator('#line-0-qty').fill('২০')
    tap('ap.desk.ask')
    warns('ap.desk.priceRule')
    page.locator('#line-0-price').fill('50')
    expect(page.locator('.ap-desk-total')).to_contain_text('৳১,০০০')
    expect(page.locator('.ap-desk-total')).to_contain_text('৳২৫.৫')
    expect(page.locator('#line-0-place option')).to_have_count(3)      # the two stores of that site, and nothing chosen: never a store of another site
    assert ids['FAR'] not in page.locator('#line-0-place').inner_html()
    tap('ap.desk.ask')
    warns('ap.desk.storeRule')
    page.locator('#line-0-place').select_option(ids['SHELF'])
    tap('ap.desk.ask')
    warns('ap.no.slipTotal')
    tap('ap.addItem')
    page.locator('#line-1-item').select_option(ids['SUGAR'])
    page.locator('#line-1-qty').fill('0.5')
    page.locator('#line-1-price').fill('52')
    expect(page.locator('.ap-desk-total')).to_contain_text(w('ap.desk.slipOver').replace('{amount}','৳০.৫'))
    page.locator('#line-1-price').fill('51')
    expect(page.locator('.ap-desk-total')).to_have_text(w('ap.desk.total')+' ৳১,০২৫.৫')
    page.locator('#line-1-place').select_option(ids['ROOM'])
    look('goods')
    page.locator('#bought').fill('2031-01-01T10:00')
    tap('ap.desk.ask')
    warns('ap.no.future')
    page.locator('#bought').fill('2026-12-24T09:30')
    assert not sent('request_direct_purchase_approval')
    # A refusal is said in words, and what was typed stays.
    page.evaluate("world.refuse='direct_purchase_note_no_already_recorded'")
    tap('ap.desk.ask')
    warns('ap.no.slipTwice')
    expect(page.locator('#line-1-price')).to_have_value('৫১')
    page.evaluate('world.refuse=null')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    asked=sent('request_direct_purchase_approval')[-1]
    line=dict(line_key='1',item_id=ids['FLOUR'],uom_id=ids['KG'],qty='20',unit_price='50',location_id=ids['SHELF'])
    purchase=dict(supplier_id=ids['SUP'],slip_id=ids['SLIP'],bought_at='2026-12-24T03:30:00.000Z',lines=[line,dict(line,line_key='2',item_id=ids['SUGAR'],qty='0.5',unit_price='51',location_id=ids['ROOM'])])
    assert asked['scope_id']==ids['T'] and asked['input'].pop('valid_until') and asked['input']==purchase,asked
    look('waiting')
    tap('ap.desk.savePurchase')
    warns('ap.no.approval')

    # Closed and opened again: the server gives the request back, and its slip is not offered a second time. Until it is approved only who asked may open it.
    fresh()
    says('ap.desk.askedMarket')
    says('ap.desk.noSlip')
    look('asked')
    page.evaluate('world.ask.mine=false;world.ask.can_finish=true')
    fresh()
    says('ap.desk.askerFinishes')
    expect(page.locator('.ap-desk-asked button')).to_have_count(0)
    # Approved: who also has the right, and did not approve it, may finish it. It is not theirs to change.
    page.evaluate("world.state='APPROVED'")
    fresh()
    says('ap.desk.youFinish')
    page.locator('.ap-desk-asked button').click()
    expect(page.get_by_role('button',name=w('ap.desk.savePurchase'),exact=True)).to_be_visible()
    for word in ('ap.buy.change','ap.desk.checkApproval'): expect(page.get_by_role('button',name=w(word),exact=True)).to_have_count(0)
    tap('ap.back')
    page.evaluate("world.ask.can_finish=false")
    fresh()
    says('ap.desk.askerFinishes')
    expect(page.locator('.ap-desk-asked button')).to_have_count(0)
    page.evaluate("world.state='SUBMITTED';world.ask.mine=true")
    # A change starts from what was asked.
    fresh()
    page.locator('.ap-desk-asked button').click()
    tap('ap.buy.change')
    expect(page.locator('#line-1-qty')).to_have_value('০.৫')
    expect(page.locator('#line-1-place')).to_have_value(ids['ROOM'])
    expect(page.locator('#bought')).to_have_value('2026-12-24T09:30')
    tap('ap.back')
    # Approved by somebody who may no longer approve (K-195 (5)): it says so, cannot be finished, and the slip can be asked for again.
    page.evaluate("world.state='ASK_AGAIN'")
    fresh()
    expect(page.locator('.ap-desk-asked .ap-chip')).to_have_text(w('ap.desk.asked.ASK_AGAIN'))
    expect(page.locator('.ap-desk-asked')).to_contain_text(w('ap.desk.askAgain'))
    expect(page.locator('.ap-order')).to_have_count(2)      # the request, and the slip that is free again
    page.locator('.ap-desk-asked button').click()
    says('ap.desk.askAgain')
    expect(page.get_by_role('button',name=w('ap.desk.savePurchase'),exact=True)).to_have_count(0)
    tap('ap.buy.change')
    expect(page.locator('#line-1-qty')).to_have_value('০.৫')
    tap('ap.back')
    # Refused by the other person: nothing waits any more, and the slip can be used again.
    page.evaluate("world.state='REJECTED'")
    fresh()
    expect(page.locator('.ap-order')).to_contain_text('M-১৭')
    expect(page.locator('.ap-desk-asked')).to_have_count(0)
    page.evaluate("world.state='SUBMITTED'")
    fresh()
    page.locator('.ap-desk-asked button').click()
    main=lambda *words:expect(page.locator('.ap-desk .ap-buy-send')).to_have_text([w(x) for x in words])    # one main button at a time
    main('ap.desk.checkApproval')
    page.evaluate("world.state='APPROVED'")
    tap('ap.desk.checkApproval')
    says('ap.desk.approved')
    main('ap.desk.savePurchase')
    # The goods go into the store of that site, so the right to receive goods there is needed too. The approval is not lost.
    page.evaluate('world.noStoreRight=true')
    tap('ap.desk.savePurchase')
    warns('ap.desk.marketWho')
    page.evaluate('world.noStoreRight=false')
    # The answer is lost after the server did the work: the same press again carries the same key and the same purchase.
    page.evaluate("world.drop='b04_record_direct_purchase'")
    tap('ap.desk.savePurchase')
    warns('ap.desk.unknown')
    tap('ap.desk.savePurchase')
    says('ap.desk.purchaseSaved')
    look('done')
    made=sent('b04_record_direct_purchase')
    assert all(x['input']==purchase and x['scope_id']==ids['T'] for x in made) and made[-1]['key']==made[-2]['key'],made
    page.goto(root+'/buying/B17')
    page.locator('#app a[href*="purchase_orders"]').first.click()
    expect(page.locator('.ap-order').nth(0)).to_contain_text(w('ap.read.direct_purchases'))
    expect(page.locator('.ap-order').nth(1)).not_to_contain_text(w('ap.read.direct_purchases'))
    page.locator('.ap-order').nth(0).click()
    expect(page.locator('.ap-desk .ap-lead')).to_have_text(w('ap.read.direct_purchases'))
    look('order')

    # Who only takes the paper in at one site: no sum of a slip is shown there, and the goods are entered by the person who buys.
    page.evaluate("Object.assign(world,{bought:false,ask:null,siteOnly:true,sum:world.slips[0].total})")
    page.goto(root+'/s/'+ids['S']+'/stock/S07')
    reopen()
    page.locator('#app a[href*="direct_purchases"]').first.click()
    expect(page.locator('.ap-cards')).to_contain_text('M-১৭')
    expect(page.locator('.ap-order')).to_have_count(0)
    assert '৳' not in page.inner_text('.ap-desk')
    look('site')
    # The company's list of suppliers is not his. The site's own list says who may be named.
    page.evaluate('Object.assign(world,{slips:[],noList:true})')
    tap('ap.desk.newSlip')
    page.locator('#supplier').select_option(ids['SUP'])
    page.locator('#slipNo').fill('M-18')
    page.locator('#slipTotal').fill('90')
    tap('ap.desk.saveSlip')
    says('ap.desk.slipSaved')
    assert sent('register_purchase_slip')[-1]['scope_id']==ids['SS']
    # Who buys, without the company's list of suppliers: the site is chosen first, and its list is used.
    page.evaluate("Object.assign(world,{siteOnly:false,slips:[],noList:true,noStoreRight:true})")
    page.goto(root+'/buying/B17')
    reopen()
    page.locator('#app a[href*="direct_purchases"]').first.click()
    tap('ap.desk.newSlip')
    expect(page.locator('#supplier')).to_have_count(0)
    assert w('ap.desk.noSellers') not in page.inner_text('#app')
    # The supplier belongs to the list of one site. Another site starts without one.
    page.locator('#site').select_option(ids['S2'])
    page.locator('#supplier').select_option(ids['SUP'])
    page.locator('#site').select_option(ids['S'])
    expect(page.locator('#supplier')).to_have_value('')
    page.locator('#supplier').select_option(ids['SUP'])
    page.locator('#slipNo').fill('M-19')
    page.locator('#slipTotal').fill('90')
    tap('ap.desk.saveSlip')
    # The right to receive goods at that site is missing. That is said before anybody is asked to agree.
    says('ap.desk.marketWho')
    expect(page.get_by_role('button',name=w('ap.desk.ask'),exact=True)).to_be_visible()
    page.evaluate('Object.assign(world,{noList:false,noStoreRight:false})')
    # A slip typed wrongly is taken out with a reason by whoever may at that shop. Nobody else is offered it, and nothing is sent without a reason.
    slip=lambda no,site,i:f"{{slip_id:ids.{i},site_id:ids.{site},site_label:'Synthetic {site}',supplier_label:'Synthetic trader',supplier_id:ids.SUP,slip_no:'{no}',total:'90',currency:'BDT',registered_at:'2026-12-24T09:00:00Z'}}"
    page.evaluate("Object.assign(world,{mayOut:[ids.S],gone:[],bought:false,state:'SUBMITTED',slips:["+slip('M-30','S','SLIP')+','+slip('M-31','S2','OLD')+"]})")
    page.goto(root+'/buying/B17')
    reopen()
    page.locator('#app a[href*="direct_purchases"]').first.click()
    out=page.get_by_role('button',name=w('ap.slip.out')+' · ')
    # A server that cannot take a slip out gets no button for it.
    page.evaluate("world.closed='withdraw_purchase_slip'")
    fresh()
    expect(page.get_by_role('button',name=w('ap.desk.newSlip'),exact=True)).to_be_visible()
    expect(out).to_have_count(0)
    page.evaluate('world.closed=null')
    fresh()
    expect(out).to_have_count(1)
    assert out.evaluate('b=>b.getBoundingClientRect().top-b.previousElementSibling.getBoundingClientRect().bottom')>=8      # the button stands apart from the card
    expect(out).to_have_attribute('aria-label',w('ap.slip.out')+' · Synthetic trader · M-৩০')
    assert w('ap.slip.gone') not in page.inner_text('#app')
    look('slips')
    out.click()
    expect(page.locator('.ap-desk .ap-lead')).to_have_text(w('ap.slip.why'))
    tap('ap.slip.do')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w('ap.desk.reasonRule'))
    assert not sent('withdraw_purchase_slip')
    page.locator('#reason').fill('Synthetic: typed twice ')
    assert w('ap.slip.asked') not in page.inner_text('#app')
    look('slipout')
    page.evaluate("world.refuse='purchase_slip_made_a_purchase'")
    tap('ap.slip.do')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w('ap.no.slipUsed'))
    page.evaluate("Object.assign(world,{refuse:null,drop:'withdraw_purchase_slip'})")
    tap('ap.slip.do')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w('ap.desk.unknown'))
    last=sent('withdraw_purchase_slip')[-1]
    assert (last['scope_id'],last['input'])==(ids['SS'],dict(slip_id=ids['SLIP'],reason='Synthetic: typed twice')),last
    # After the lost answer the slip is gone, and the list says so with its reason and its sum struck out.
    page.goto(root+'/buying/B17')
    reopen()
    page.locator('#app a[href*="direct_purchases"]').first.click()
    expect(page.locator('.ap-cards')).not_to_contain_text('M-৩০')
    page.locator('.ap-more summary').click()
    for text in ('M-৩০','Synthetic: typed twice','৳৯০'): expect(page.locator('.ap-more')).to_contain_text(text)
    expect(page.locator('.ap-more s')).to_have_count(1)
    look('slipsgone')
    # One that is asked for already can still be taken out, and it is not opened twice.
    page.evaluate("Object.assign(world,{mayOut:[ids.S2],ask:{request_id:ids.REQ,mine:true,asked_at:'2026-12-24T09:30:00Z',valid_until:'2036-01-01T00:00:00Z',site_id:ids.S2,site_label:'Synthetic S2',supplier_label:'Synthetic trader',slip_no:'M-31',total:'90',currency:'BDT',purchase:{supplier_id:ids.SUP,slip_id:ids.OLD,bought_at:'2026-12-24T09:00:00Z',lines:[]}}})")
    tap('ap.again')
    expect(page.locator('.ap-order')).to_have_count(1)
    # Another slip of that shop, for which nothing was asked, says nothing of a request.
    page.evaluate("world.slips.push({...world.slips.find(x=>x.slip_id===ids.OLD),slip_id:ids.REQ,slip_no:'M-33'})")
    tap('ap.again')
    expect(out).to_have_count(2)
    page.get_by_role('button',name='M-৩৩').last.click()
    expect(page.locator('#reason')).to_be_visible()
    assert w('ap.slip.asked') not in page.inner_text('#app')
    page.evaluate("world.slips.pop()")
    tap('ap.back')
    tap('ap.again')
    out.click()
    says('ap.slip.asked')
    page.locator('#reason').fill('Synthetic: wrong shop')
    look('slipasked')
    tap('ap.slip.do')
    says('ap.slip.done')
    expect(page.locator('.ap-order')).to_have_count(0)
    # Who only takes slips out at one shop sees no sum there.
    page.evaluate("Object.assign(world,{siteOnly:true,mayOut:[ids.S],slips:["+slip('M-32','S','SLIP')+"]})")
    page.goto(root+'/s/'+ids['S']+'/stock/S07')
    reopen()
    page.locator('#app a[href*="direct_purchases"]').first.click()
    expect(out).to_have_count(1)
    page.locator('.ap-more summary').click()
    assert '৳' not in page.inner_text('.ap-desk')
    page.evaluate("Object.assign(world,{siteOnly:false,mayOut:[],gone:[],ask:null})")
    page.goto(root+'/buying/B17')
    reopen()
    # On the page of one shop a buyer sees the slips of that shop only, and those taken out there only.
    page.evaluate("world.gone=[['M-18',ids.S],['M-19',ids.S2]].map(([slip_no,site_id])=>({slip_id:site_id,site_id,site_label:'Synthetic',supplier_label:'Synthetic trader',slip_no,total:'90',currency:'BDT',withdrawn_at:'2026-12-24T09:30:00Z',reason:'Synthetic'}))")
    page.evaluate("world.slips=[['M-20',ids.S],['M-21',ids.S2]].map(([slip_no,site_id],i)=>({slip_id:i?ids.SLIP:ids.REQ,site_id,site_label:'Synthetic',supplier_label:'Synthetic trader',supplier_id:ids.SUP,slip_no,total:'90',currency:'BDT',registered_at:'2026-12-24T09:00:00Z'}))")
    page.goto(root+'/s/'+ids['S']+'/stock/S07')
    reopen()
    page.locator('#app a[href*="direct_purchases"]').first.click()
    expect(page.locator('.ap-cards')).to_contain_text(d('M-20') if 'd' in globals() else 'M-')
    expect(page.locator('.ap-desk .ap-cards li')).to_have_count(1)
    page.locator('.ap-more summary').click()
    expect(page.locator('.ap-more li')).to_have_count(1)
    expect(page.locator('.ap-more li')).to_contain_text('M-১৮')
    assert w('ap.desk.newestOnly') not in page.inner_text('#app')
    # Goods kept by lot are bought with the number on the pack, and with its date where the item asks for one. That is part of what the others agree to.
    page.evaluate("Object.assign(world,{ask:null,bought:false,state:'SUBMITTED',refuse:null,twoStores:false,kept:[{business_id:ids.S2,item_id:ids.FLOUR,expiry_required:true},{business_id:ids.B,item_id:ids.SUGAR,expiry_required:true}],slips:[{..."+slip('M-40','S','SLIP')+",business_id:ids.B}]})")
    page.goto(root+'/buying/B17')
    reopen()
    page.locator('#app a[href*="direct_purchases"]').first.click()
    page.locator('.ap-order').click()
    page.locator('#line-0-item').select_option(ids['FLOUR'])
    expect(page.locator('#line-0-lot')).to_have_count(0)
    page.locator('#line-0-item').select_option(ids['SUGAR'])
    page.locator('#line-0-qty').fill('2')
    page.locator('#line-0-price').fill('30')
    asked=len(sent('request_direct_purchase_approval'))
    tap('ap.desk.ask')
    warns('ap.make.lotRule')
    page.locator('#line-0-lot').fill('S-৭')
    assert w('ap.lot.mayBlank') not in page.inner_text('#app')
    tap('ap.desk.ask')
    warns('ap.make.expiryRule')
    page.locator('#line-0-expiry').fill('2027-03-31')
    # Another pack of the same goods is another line. One that needs no date may go without.
    tap('ap.addItem')
    page.locator('#line-1-item').select_option(ids['SUGAR'])
    page.locator('#line-1-qty').fill('1')
    page.locator('#line-1-price').fill('30')
    page.locator('#line-1-lot').fill('S-8')
    tap('ap.desk.ask')
    warns('ap.make.expiryRule')
    assert len(sent('request_direct_purchase_approval'))==asked
    page.evaluate('world.kept[1].expiry_required=false')
    page.locator('#line-1-expiry').fill('2027-04-30')
    tap('ap.addItem'); page.locator('#line-2-item').select_option(ids['SUGAR']); says('ap.lot.mayBlank')
    page.get_by_role('button',name=w('ap.removeItem'),exact=True).last.click()
    look('lots')
    # Another item takes the number of the pack with it.
    page.locator('#line-1-item').select_option(ids['FLOUR'])
    page.locator('#line-1-item').select_option(ids['SUGAR'])
    expect(page.locator('#line-1-lot')).to_have_value('')
    expect(page.locator('#line-1-expiry')).to_have_value('')
    page.locator('#line-1-lot').fill('S-8')
    page.evaluate("world.refuse='receipt_lot_expired'")
    page.locator('#line-1-expiry').fill('2020-01-01')
    tap('ap.desk.ask')
    warns('ap.no.lotExpired')
    page.evaluate('world.refuse=null')
    page.locator('#line-1-expiry').fill('2027-04-30')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    line=dict(item_id=ids['SUGAR'],uom_id=ids['KG'],unit_price='30',location_id=ids['SHELF'])
    lots=[dict(line,line_key='1',qty='2',lot_code='S-7',expiry_date='2027-03-31'),dict(line,line_key='2',qty='1',lot_code='S-8',expiry_date='2027-04-30')]
    assert sent('request_direct_purchase_approval')[-1]['input']['lines']==lots,sent('request_direct_purchase_approval')[-1]
    for text in ('S-৭','৩১ মার্চ, ২০২৭','S-৮'): expect(page.locator('.ap-desk')).to_contain_text(text)
    look('lotsasked')
    assert page.evaluate("[...document.querySelectorAll('.ap-buy-summary strong')].every(e=>e.getClientRects().length===1)")      # the name of the goods stays on one line on a phone
    tap('ap.buy.change')
    expect(page.locator('#line-0-lot')).to_have_value('S-7')
    expect(page.locator('#line-1-expiry')).to_have_value('2027-04-30')
    page.locator('#line-1-expiry').fill('')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    del lots[1]['expiry_date']
    assert sent('request_direct_purchase_approval')[-1]['input']['lines']==lots,sent('request_direct_purchase_approval')[-1]
    page.evaluate("Object.assign(world,{ask:null,kept:null,twoStores:true})")
    page.goto(root+'/s/'+ids['S']+'/stock/S07')
    reopen()
    page.locator('#app a[href*="direct_purchases"]').first.click()
    # The server lists the newest slips only: the page says that there are more.
    page.evaluate('world.many=true')
    reopen()
    says('ap.desk.newestOnly')
    # The list of the company cannot be read just now: that is said. The shorter list of one site is not put in its place.
    page.evaluate('world.readFails=500')
    reopen()
    warns('ws.err.unavailable')
    assert w('ap.desk.noSlip') not in page.inner_text('#app')
    assert not errors,errors
    browser.close()
`],{stdio:['ignore','inherit','inherit']});
});
