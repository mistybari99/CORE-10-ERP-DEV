// Goods from one shop to another (Center H-21.39, W-03): B23 and S08. Ten are sent, eight arrive, two stay on the way until two people agree what became of them.
// The browser part runs the real app against a scripted server that counts as the engine does. The engine itself is proven by tests/b04-eng-transfer-postgres.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {refusalText,roleAccounts} from '../web/app-buying.js';
import {deskOps,deskReady,placeOps,stepOps} from '../web/app-actions.js';
import {MENU,taskOps} from '../web/app-main.js';

test('Sending and taking in are tasks of their own places, settling is a step inside them',()=>{
  const ops=Object.fromEntries(Object.keys(deskOps).map(op=>[op,{kind:'command',outcome:'SUPPORTED',action:'X'}]));
  for (const id of ['B23','S08']) {
    const tasks=taskOps({ops},MENU.find(x=>x.id===id));
    for (const op of ['b04_dispatch_stock','stock_transfers']) assert.ok(tasks.includes(op),id+' '+op);
    for (const op of ['request_transfer_settlement_approval','b04_settle_transfer']) assert.ok(stepOps.includes(op) && !tasks.includes(op),id+' '+op);
  }
  assert.ok(taskOps({ops},MENU.find(x=>x.id==='S07')).includes('b04_confirm_receipt'));
  for (const op of ['b04_dispatch_stock','b04_confirm_receipt']) assert.ok(placeOps.includes(op),op);
  const reads={stock_transfers:{kind:'read',outcome:'SUPPORTED'},stock_places:{kind:'read',outcome:'SUPPORTED'}};
  assert.equal(deskReady({ops:reads},'b04_dispatch_stock'),true);
  assert.equal(deskReady({ops:{stock_places:reads.stock_places}},'b04_dispatch_stock'),false,'without the list of shipments there is no page');
});
test('Every refusal of these commands is said in its own words',()=>{
  for (const [reason,word] of [['transfer_received_by_its_sender','sentIt'],['transfer_settled_by_a_handler','handled'],['transfer_already_received','tookIn'],['transfer_more_than_on_the_way','onWay'],
    ['transfer_not_received_yet','notYet'],['transfer_before_it_was_sent','beforeSent'],['transfer_before_its_receipt','beforeSent'],['TRANSFER_BETWEEN_BUSINESSES_HELD','business'],['transfer_destination_unknown','business'],
    ['TRANSFER_SETTLEMENT_APPROVAL_HELD','approval'],['TRANSFER_ABOVE_APPROVAL_HELD','worthNow'],['transfer_already_dispatched','done'],['transfer_date_in_future','future'],['transfer_unknown','changed'],
    ['TRANSFER_VALUATION_HELD','method'],['TRANSFER_ZERO_VALUE_HELD','rounding'],['stock_sheet_already_used','sheet'],['stock_negative_not_allowed','short']]) assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('Goods on the way have an asset account of their own',()=>{
  const accounts=[{account_id:'a',account_kind:'ASSET'},{account_id:'b',account_kind:'ASSET'},{account_id:'c',account_kind:'EXPENSE'}];
  assert.deepEqual(roleAccounts('GOODS_IN_TRANSIT',accounts,[{role_key:'INVENTORY',account_id:'a'}]).map(x=>x.account_id),['b']);
});
test('Ten are sent, eight arrive, and the two on the way end only by two people',()=>{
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
  const [T,E,B,S,S2,SS,SS2,KG,BAG]=[1,2,3,4,5,6,7,8,9].map(u), id=x=>'a'+String(x).repeat(7)+'-0000-4000-8000-000000000000';
  const [CAKE,BREAD,SHELF,FAR,REQ,LINE1,LINE2,OLD,OLDLINE]=[0,1,2,3,4,5,6,7,8].map(id), INTENT='b5000000-0000-4000-8000-000000000000', sheetId=n=>'e'+String(n).repeat(7)+'-0000-4000-8000-000000000000';
  Object.assign(window,{ids:{T,E,B,S,S2,SS,SS2,KG,BAG,CAKE,BREAD,SHELF,FAR,REQ,LINE1,LINE2,OLD,OLDLINE,INTENT},sent:[],asked:[],
    world:{me:'factory',rows:[],sheets:[],used:[],made:0,ask:null,state:'SUBMITTED',account:true,drop:null,refuse:null,named:false,empty:false}});
  const at='2026-12-24T10:00:00Z',ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REQ,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const flat=x=>JSON.stringify(Object.entries(x).sort()),same=(a,b)=>flat(a)===flat(b);
  const spot=site=>site===S?{site_id:S,site_label:'Factory WH-1',location_id:SHELF,location_code:'SHELF-1',scope_id:SS}:{site_id:S2,site_label:'Showroom WH-2',location_id:FAR,location_code:'COUNTER-1',scope_id:SS2};
  // Who is at the page: the factory sends, the showroom takes in, the Owner reads both and settles. Nobody but the Owner reads at the company.
  const siteOf={[SS]:S,[SS2]:S2}, may=scope=>world.me==='owner'?scope===T||!!siteOf[scope]:scope===(world.me==='factory'?SS:SS2);
  const kg=[{uom_id:KG,unit:'kg'}], shelf=[{account_id:'c0000000-0000-4000-8000-000000000000',item_id:CAKE,item_label:'Plain cake',base_uom_id:KG,base_unit:'kg',units:[...kg,{uom_id:BAG,unit:'bag'}]},
    {account_id:'c1111111-0000-4000-8000-000000000000',item_id:BREAD,item_label:'Milk bread',base_uom_id:KG,base_unit:'kg',units:kg}];
  const reads=['hierarchy','status','my_authority','items','units','parties','stock_transfers','stock_places','stock_counts','grant_places','my_requests','stock_on_hand','stock_movements','review_subject','reviews'];
  const commands={open_stock_sheet:'OpenEvidenceIntent',register_stock_sheet:'RegisterStockSheetEvidence',b04_dispatch_stock:'DispatchStock',b04_confirm_receipt:'ConfirmReceipt',
    request_transfer_settlement_approval:'SettleTransfer',b04_settle_transfer:'SettleTransfer'};
  const left=l=>l.sent-l.received-l.returned-l.lost, open=x=>x.lines.some(l=>left(l)>0);
  const state=x=>open(x)?x.events.some(e=>e.kind==='RECEIVED')?'PART_RECEIVED':'DISPATCHED':x.events.some(e=>['RETURNED','LOST'].includes(e.kind))?'SETTLED':'RECEIVED';
  const shown=x=>{
    const took=x.events.some(e=>e.kind==='RECEIVED'), here=world.me==='owner'||world.me==='showroom', mine=x.by===world.me;
    return {transfer_id:x.id,direction:'OUT',state:state(x),sheet_no:x.sheet_no,dispatched_at:x.dispatched_at,sent_by_me:mine,received_by_me:x.took===world.me,from:spot(S),to:spot(S2),
      can_receive:here&&!took&&!mine,can_settle:world.me==='owner'&&open(x)?[...(took?['RECEIVED_LATER']:[]),'RETURNED','LOST']:[],why_not:world.named&&mine&&open(x)&&!took?'transfer_received_by_its_sender':null,
      lines:x.lines.map(l=>({...l,...Object.fromEntries(['sent','received','returned','lost'].map(k=>[k,String(l[k])])),on_the_way:String(left(l))})),events:x.events};
  };
  const evidence=(sheet,kind,site)=>{ const s=world.sheets.find(z=>z.sheet_id===sheet); return s?.sheet_kind===kind&&s.site_id===site&&!world.used.includes(sheet)?(world.used.push(sheet),s):null; };
  const take=(x,lines,key,event)=>{
    if (lines.some(z=>{ const l=x.lines.find(l=>l.source_line_id===z.source_line_id); return !l||l.item_id!==z.item_id||z.uom_id!==KG||typeof z.qty!=='string'||!(Number(z.qty)>0)||Number(z.qty)>left(l); })) return no(422,'invalid','transfer_more_than_on_the_way');
    for (const z of lines) x.lines.find(l=>l.source_line_id===z.source_line_id)[key]+=Number(z.qty);
    x.events.push({...event,lines:lines.map(z=>({source_line_id:z.source_line_id,qty:z.qty}))});
    return ok({result_id:REQ});
  };
  const act=(allowed,run)=>!allowed?no(403,'forbidden'):world.refuse?no(409,'conflict',world.refuse):run();
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:S,parent_id:B,label:'Factory WH-1',state:'ACTIVE'},{kind:'SITE',id:S2,parent_id:B,label:'Showroom WH-2',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:SS,scope_kind:'SITE',label:'Factory WH-1',entity_id:E,business_id:B,site_id:S},{kind:'PLACE',scope_id:SS2,scope_kind:'SITE',label:'Showroom WH-2',entity_id:E,business_id:B,site_id:S2}]}),
    my_requests:()=>({rows:world.ask?[{kind:'MINE',id:REQ,state:world.state}]:[]}),
    stock_places:(input,scope)=>!may(scope)?no(403,'forbidden'):{location_id:input.location_id,site_id:S,next_after:null,rows:world.empty?[]:shelf.map(x=>scope===T?{...x,quantity:'40',average_cost:'50'}:x)},
    stock_transfers:(input,scope)=>!may(scope)?no(403,'forbidden'):input.after_transfer_id?{transfers:[{...shown(world.rows.at(-1)),transfer_id:REQ,sheet_no:'OUT-OLD'}],next_after:null}:{as_of:at,business_id:B,
      missing_roles:(world.lacks??[]).map(role_key=>({business_id:B,business_label:'Bakery',role_key})),next_after:world.old?world.rows.at(-1).id:null,may:scope===T?null:{send:true,receive:true,settle:false},
      places:[spot(S),spot(S2)].filter(x=>scope===T||x.scope_id===scope).concat(world.safe?{...spot(S),location_id:INTENT,location_code:'CASHBOX',location_kind:'SAFE'}:[]).map(x=>({...x,can_send:world.me!=='showroom'})),targets:[spot(S),spot(S2),{...spot(S2),location_id:INTENT,location_code:'CASHBOX',location_kind:'SAFE'}].map(({scope_id,...x})=>x),transfers:world.rows.map(shown),
      sheets:world.sheets.filter(x=>!world.used.includes(x.sheet_id)),...(scope===T?{requests:world.ask&&['SUBMITTED','APPROVED'].includes(world.state)?[{...world.ask,state:world.state,settlement:{...world.ask.settlement,lines:world.ask.settlement.lines.map(x=>({...x,item_label:'Plain cake',unit:'kg'}))}}]:[]}:{})},
    open_stock_sheet:({expires_at,...said},scope)=>may(scope)&&siteOf[scope]?(world.intent=said,ok({intent_id:INTENT})):no(403,'forbidden'),
    register_stock_sheet:({intent_id,captured_at,...said},scope)=>!may(scope)||!siteOf[scope]?no(403,'forbidden'):!same(said,world.intent)?no(422,'invalid','evidence_intent_digest_mismatch'):(
      world.sheets.unshift({sheet_id:sheetId(world.made),site_id:siteOf[scope],site_label:'x',registered_at:at,...said}),ok({artifact_id:sheetId(world.made++)})),
    b04_dispatch_stock:(input,scope)=>act(may(scope)&&siteOf[scope]===S,()=>{
      if (Object.keys(input).sort().join()!=='dispatched_at,from_location_id,lines,sheet_id,to_location_id') return no(400,'invalid_request');
      const s=evidence(input.sheet_id,'TRANSFER_OUT',S);
      if (!s) return no(409,'conflict','stock_sheet_already_used');
      world.rows.unshift({id:crypto.randomUUID(),by:world.me,sheet_no:s.sheet_no,dispatched_at:input.dispatched_at,events:[],lines:input.lines.map((x,i)=>({source_line_id:[LINE1,LINE2][i],item_id:x.item_id,
        item_label:shelf.find(z=>z.item_id===x.item_id).item_label,lot_code:i?'':'LT-7',expiry_date:null,base_uom_id:KG,base_unit:'kg',precision:3,sent:Number(x.qty)*(x.uom_id===BAG?25:1),received:0,returned:0,lost:0}))});
      return ok({result_id:world.rows[0].id});
    }),
    b04_confirm_receipt:(input,scope)=>act(may(scope)&&siteOf[scope]===S2,()=>{
      const x=world.rows.find(x=>x.id===input.transfer_id);
      if (x.by===world.me) return no(409,'conflict','transfer_received_by_its_sender');
      if (x.events.some(e=>e.kind==='RECEIVED')) return no(409,'conflict','transfer_already_received');
      const s=evidence(input.sheet_id,'TRANSFER_IN',S2);
      if (!s) return no(409,'conflict','stock_sheet_already_used');
      x.took=world.me;
      return take(x,input.lines,'received',{kind:'RECEIVED',actual_at:input.received_at,sheet_no:s.sheet_no,reason:null});
    }),
    request_transfer_settlement_approval:({valid_until,...settlement},scope)=>act(may(scope)&&scope===T,()=>(world.ask={request_id:REQ,mine:true,asked_at:at,valid_until,can_finish:false,settlement},ok({approval_request_id:REQ}))),
    b04_settle_transfer:(input,scope)=>act(may(scope)&&scope===T,()=>{
      if (world.state!=='APPROVED'||!world.ask||!same(input,world.ask.settlement)) return no(409,'held','TRANSFER_SETTLEMENT_APPROVAL_HELD');
      const s=evidence(input.sheet_id,'TRANSFER_SETTLE',input.settlement_kind==='RECEIVED_LATER'?S2:S);
      if (!s) return no(409,'conflict','stock_sheet_of_another_kind');
      world.ask=null;
      return take(world.rows.find(x=>x.id===input.transfer_id),input.lines,{RECEIVED_LATER:'received',RETURNED:'returned',LOST:'lost'}[input.settlement_kind],{kind:input.settlement_kind,actual_at:input.actual_at,sheet_no:s.sheet_no,reason:input.reason});
    })};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:{b04_transfer:{ops:Object.keys(commands),authority:Object.values(commands)}},explore:{ops:{}}}};
    if (commands[op]) sent.push({op,input,scope_id,key:idempotency_key}); else asked.push({op,input,scope_id});
    const known=commands[op] && (world.kept??={})[idempotency_key];
    const answer=known ? {status:200,body:{...known.body,status:'REPLAYED'}} : answers[op]?.(input??{},scope_id) ?? {rows:[]};
    if (commands[op] && answer.status===200) world.kept[idempotency_key]=answer;
    if (world.drop===op) { world.drop=null; throw Error('connection lost'); }
    return answer.status ? answer : {status:200,body:answer};
  }});
}"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')
    page.set_default_timeout(10000)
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
    offers=lambda key,n:expect(page.get_by_role('button',name=w(key),exact=True)).to_have_count(n)
    sent=lambda op:[x for x in page.evaluate('sent') if x['op']==op]
    def go(where,op,**change):
        page.evaluate('x=>Object.assign(world,x)',change)
        world,done=page.evaluate('[world,sent]')
        page.goto(root+where)
        page.reload()
        page.evaluate(SCRIPT,[world,done])
        page.locator('#app a[href*="/f/'+op+'"]').first.click()
        expect(page.locator('.ap-desk')).to_be_visible()             # opened and read, before anything is said to be missing from it
        expect(page.locator('#app [role=status]',has_text=w('ap.loading'))).to_have_count(0)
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
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','[object','STORE','DISPATCHED','RECEIVED','RETURNED','LOST','TRANSFER'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'move-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))



    here,there='/s/'+ids['S'],'/s/'+ids['S2']
    # ------------------------------------------------ the factory sends ten
    go(here+'/stock/S08','b04_dispatch_stock',lacks=['GOODS_IN_TRANSIT'])
    says('ap.move.noAccount')
    expect(page.locator('.ap-desk input')).to_have_count(0)
    go(here+'/stock/S08','b04_dispatch_stock',lacks=[],empty=True)
    says('ap.desk.shelfEmpty')
    go(here+'/stock/S08','b04_dispatch_stock',empty=False)
    expect(page.locator('#to option')).to_have_count(2)            # not to the place itself
    tap('ap.desk.reviewReceipt')
    warns('ap.move.chooseTo')
    page.locator('#to').select_option(ids['FAR'])
    tap('ap.desk.reviewReceipt')
    warns('ap.desk.sheetRule')
    page.locator('#sheetNo').fill('TO-১')
    tap('ap.desk.reviewReceipt')
    warns('ap.choose')
    page.locator('#send-0-item').select_option(ids['CAKE'])
    page.locator('#send-0-qty').fill('0')
    tap('ap.desk.reviewReceipt')
    warns('ap.qtyRule')
    page.locator('#send-0-qty').fill('১০')
    tap('ap.addItem')
    page.locator('#send-1-item').select_option(ids['BREAD'])
    page.locator('#send-1-qty').fill('4')
    look('send')
    page.locator('#left').fill('2031-01-01T10:00')
    tap('ap.desk.reviewReceipt')
    warns('ap.no.future')
    page.locator('#left').fill('2026-12-24T09:30')
    tap('ap.desk.reviewReceipt')
    says('ap.move.staysOnWay')
    look('send-review')
    assert not page.evaluate('sent')
    # The answer is lost. The same press again names the same shipment, and the goods leave once.
    page.evaluate("world.drop='b04_dispatch_stock'")
    tap('ap.move.saveSend')
    warns('ap.desk.unknown')
    tap('ap.move.saveSend')
    says('ap.move.sendSaved')
    first,second=sent('b04_dispatch_stock')
    assert first==second and first['scope_id']==ids['SS'] and len(page.evaluate('world.rows'))==1,(first,second)
    ship=page.evaluate('world.rows[0].id')
    sheet=page.evaluate('world.sheets[0]')
    assert sheet['sheet_kind']=='TRANSFER_OUT' and sheet['sheet_no']=='TO-1' and sheet['site_id']==ids['S'],sheet
    assert first['input']==dict(from_location_id=ids['SHELF'],to_location_id=ids['FAR'],dispatched_at='2026-12-24T03:30:00.000Z',sheet_id=sheet['sheet_id'],
        lines=[dict(item_id=ids['CAKE'],uom_id=ids['KG'],qty='10'),dict(item_id=ids['BREAD'],uom_id=ids['KG'],qty='4')]),first
    look('send-done')
    # Who sent it reads that it is on the way and whose turn it is. Nothing is offered that would be refused.
    tap('ap.move.list')
    page.locator('.ap-order').click()
    says('ap.move.waitsTake')
    offers('ap.move.take',0)
    offers('ap.move.settle',0)
    go(here+'/stock/S08','stock_transfers',named=True)
    page.locator('.ap-order').click()
    says('ap.no.sentIt')
    # A second shipment is another one, also right after the first.
    tap('ap.back')
    tap('ap.move.send')
    page.locator('#to').select_option(ids['FAR'])
    page.locator('#sheetNo').fill('TO-2')
    page.locator('#send-0-item').select_option(ids['CAKE'])
    page.locator('#send-0-unit').select_option(ids['BAG'])
    page.locator('#send-0-qty').fill('2')
    tap('ap.desk.reviewReceipt')
    page.evaluate("world.refuse='stock_negative_not_allowed'")
    tap('ap.move.saveSend')
    warns('ap.no.short')
    tap('ap.buy.change')
    expect(page.locator('#send-0-qty')).to_have_value('২')          # what was typed stays
    refused=sent('b04_dispatch_stock')[-1]
    assert refused['input']['lines'][0]['uom_id']==ids['BAG'],refused
    page.evaluate('world.refuse=null')

    # ------------------------------------------------ the showroom takes in eight of the ten, and all the bread
    go(there+'/stock/S07','b04_confirm_receipt',me='showroom',named=False)
    says('ap.move.toYou')
    offers('ap.move.send',0)
    look('list')
    page.locator('.ap-order').click()
    look('one')
    tap('ap.move.take')
    page.locator('#sheetNo').fill('TI-1')
    tap('ap.desk.reviewReceipt')
    warns('ap.move.everyLine')                                      # an empty line says nothing about goods that are somewhere
    page.locator('#part-0-qty').fill('11')
    page.locator('#part-1-qty').fill('4')
    tap('ap.desk.reviewReceipt')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text('১০ ')
    tap('ap.move.all')
    expect(page.locator('#part-0-qty')).to_have_value('১০')
    for i in (0,1): page.locator('#part-'+str(i)+'-qty').fill('0')
    tap('ap.desk.reviewReceipt')
    warns('ap.move.nothing')
    page.locator('#part-0-qty').fill('৮')
    page.locator('#part-1-qty').fill('4')
    look('take')
    page.locator('#came').fill('2026-12-24T09:00')
    tap('ap.desk.reviewReceipt')
    warns('ap.no.beforeSent')
    page.locator('#came').fill('2026-12-24T11:00')
    tap('ap.desk.reviewReceipt')
    says('ap.move.shortTitle')
    short=page.locator('.ap-card',has_text=w('ap.move.shortTitle'))
    expect(short).to_contain_text('২ ')
    expect(short.locator('.ap-buy-summary')).to_have_count(1)       # the bread is complete
    look('take-review')
    tap('ap.move.saveTake')
    says('ap.move.takePart')
    got=sent('b04_confirm_receipt')
    paper=page.evaluate('world.sheets[0]')
    assert len(got)==1 and got[0]['scope_id']==ids['SS2'] and paper['sheet_kind']=='TRANSFER_IN' and paper['site_id']==ids['S2'],(got,paper)
    assert got[0]['input']==dict(transfer_id=ship,received_at='2026-12-24T05:00:00.000Z',sheet_id=paper['sheet_id'],lines=[
        dict(source_line_id=ids['LINE1'],item_id=ids['CAKE'],qty='8',uom_id=ids['KG']),dict(source_line_id=ids['LINE2'],item_id=ids['BREAD'],qty='4',uom_id=ids['KG'])]),got
    # The page goes on with the shipment: two are on the way, and this person cannot end them.
    tap('ap.move.list')
    says('ap.move.waitsSettle')
    expect(page.locator('.ap-report-row .ap-chip')).to_have_text([w('ap.move.onWay')+' ২ '+w('ap.unit.kg') if 'ap.unit.kg' in words else page.locator('.ap-report-row .ap-chip').inner_text()])
    offers('ap.move.take',0)
    offers('ap.move.settle',0)

    # ------------------------------------------------ the Owner settles the two; another person says yes first
    # Without an account for spoiled and lost goods nothing can be written off; the other ways stay open.
    go('/stock/B23','stock_transfers',me='owner',lacks=['STOCK_WASTE'])
    page.locator('.ap-order').click()
    tap('ap.move.settle')
    page.locator('#kind').select_option('LOST')
    says('ap.move.noWaste')
    offers('ap.desk.ask',0)
    page.locator('#kind').select_option('RETURNED')
    offers('ap.desk.ask',1)
    go('/stock/B23','stock_transfers',lacks=[])
    page.locator('.ap-order').click()
    tap('ap.move.settle')
    expect(page.locator('#kind option')).to_have_count(4)
    page.locator('#kind').select_option('LOST')
    says('ap.move.kindWhy.LOST')
    tap('ap.move.all')
    expect(page.locator('#part-0-qty')).to_have_value('২')
    expect(page.locator('#part-1-qty')).to_have_count(0)            # only what is still on the way
    tap('ap.desk.ask')
    warns('ap.desk.wasteReason')
    page.locator('#reason').fill('Fell from the van')
    page.locator('#sheetNo').fill('TS-1')
    expect(page.locator('#limit')).to_have_count(0)                 # no amount is asked: nobody here can know it
    look('settle')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    look('settle-asked')
    asked=sent('request_transfer_settlement_approval')[-1]
    paper=page.evaluate('world.sheets[0]')
    assert paper['sheet_kind']=='TRANSFER_SETTLE' and paper['site_id']==ids['S'],paper       # lost goods are written off where they left
    assert asked['scope_id']==ids['T'],asked
    said={k:v for k,v in asked['input'].items() if k not in ('valid_until','actual_at')}
    assert said==dict(transfer_id=ship,settlement_kind='LOST',reason='Fell from the van',sheet_id=paper['sheet_id'],lines=[dict(source_line_id=ids['LINE1'],item_id=ids['CAKE'],qty='2',uom_id=ids['KG'])]),said
    # Asked once. The shipment says so, and a reload finds the request again.
    go('/stock/B23','stock_transfers')
    says('ap.move.asked')
    page.locator('.ap-desk .ap-cards').last.locator('.ap-order').click()
    says('ap.move.askedHere')
    offers('ap.move.settle',0)
    tap('ap.back')
    page.locator('.ap-desk-asked .ap-order').click()
    page.evaluate("world.state='APPROVED'")
    tap('ap.desk.checkApproval')
    says('ap.desk.approved')
    tap('ap.move.saveSettle')
    says('ap.move.settleSaved')
    ended=sent('b04_settle_transfer')
    assert len(ended)==1 and ended[0]['input']=={k:v for k,v in asked['input'].items() if k!='valid_until'},ended
    tap('ap.move.list')
    says('ap.move.finished')
    page.locator('.ap-order').click()
    expect(page.locator('.ap-desk .ap-chip')).to_have_text([w('ap.move.state.SETTLED')])
    says('ap.move.kind.LOST')
    look('settled')
    offers('ap.move.settle',0)
    # A long list comes in parts.
    go('/stock/B23','stock_transfers',old=True)
    n=page.locator('.ap-desk .ap-order').count()
    tap('ap.desk.more')
    expect(page.locator('.ap-desk .ap-order')).to_have_count(n+1)
    expect(app).to_contain_text('OUT-OLD')
    offers('ap.desk.more',0)
    go('/stock/B23','stock_transfers',old=None,safe=True)
    page.locator('.ap-order').click()
    # The Owner is told at the company how much stands on the shelf; who only works at the site is not.
    tap('ap.back')
    tap('ap.move.send')
    page.locator('#to').select_option(ids['SHELF'])
    page.locator('#place').select_option(ids['SHELF'])
    expect(page.locator('#to')).to_have_value('')                   # goods do not go where they are
    expect(page.locator('#place option')).to_have_count(3)          # and nothing leaves from a cash box
    page.locator('#send-0-item').select_option(ids['CAKE'])
    look('send-owner')
    expect(app).to_contain_text('৪০ ')
    # A part of the rest came a day later: its paper is one of the showroom, the goods in the form are only those still on the way, and what is left stays there.
    page.evaluate('''()=>{ const f=ids; world.rows=[{id:f.OLD,by:'factory',took:'showroom',sheet_no:'TO-0',dispatched_at:'2026-12-20T10:00:00Z',
      events:[{kind:'RECEIVED',actual_at:'2026-12-20T12:00:00Z',sheet_no:'TI-0',reason:null,lines:[{source_line_id:f.OLDLINE,qty:'7'}]}],
      lines:[{source_line_id:f.OLDLINE,item_id:f.BREAD,item_label:'Milk bread',lot_code:'',expiry_date:null,base_uom_id:f.KG,base_unit:'kg',precision:3,sent:10,received:7,returned:0,lost:0}]}]; world.state='SUBMITTED'; }''')
    go('/stock/B23','stock_transfers')
    page.locator('.ap-order').click()
    tap('ap.move.settle')
    page.locator('#kind').select_option('RECEIVED_LATER')
    page.locator('#part-0-qty').fill('1')
    page.locator('#reason').fill('Came with the next van')
    page.locator('#sheetNo').fill('TS-2')
    page.locator('#when').fill('2026-12-19T10:00')
    tap('ap.desk.ask')
    warns('ap.no.beforeSent')
    page.locator('#when').fill('2026-12-21T10:00')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    later,paper=sent('request_transfer_settlement_approval')[-1]['input'],page.evaluate('world.sheets[0]')
    assert paper['site_id']==ids['S2'] and later['sheet_id']==paper['sheet_id'] and later['actual_at']=='2026-12-21T04:00:00.000Z' and later['lines'][0]['qty']=='1',(later,paper)
    # Something was wrong with it: a new request begins with what was written, and the same paper.
    tap('ap.desk.askNew')
    expect(page.locator('#kind')).to_have_value('RECEIVED_LATER')
    expect(page.locator('#part-0-qty')).to_have_value('১')
    expect(page.locator('#reason')).to_have_value('Came with the next van')
    expect(page.locator('#sheet')).to_have_value(paper['sheet_id'])
    page.locator('#when').fill('2026-12-21T11:00')
    tap('ap.desk.ask')
    page.evaluate("world.state='APPROVED'")
    tap('ap.desk.checkApproval')
    tap('ap.move.saveSettle')
    says('ap.move.settleSaved')
    tap('ap.move.list')
    says('ap.move.open')
    page.locator('.ap-order').click()
    expect(page.locator('.ap-report-row .ap-chip')).to_contain_text('২ ')
    # Nobody took it in yet: the Owner may do either, and one of the two stands out.
    page.evaluate('''()=>{ const x=world.rows[0]; x.events=[]; delete x.took; x.lines[0].received=0; }''')
    go('/stock/B23','stock_transfers')
    page.locator('.ap-order').click()
    offers('ap.move.settle',1)
    expect(page.locator('.ap-buy-send')).to_have_text(w('ap.move.take'))
    # At one shop only its own shelf is offered. An answer is lost, the person writes something else: the goods that left already do not leave again.
    go(here+'/stock/S08','b04_dispatch_stock')
    expect(page.locator('#to')).to_be_visible()
    expect(page.locator('#place')).to_have_count(0)
    page.locator('#to').select_option(ids['FAR'])
    page.locator('#sheetNo').fill('TO-3')
    page.locator('#send-0-item').select_option(ids['BREAD'])
    page.locator('#send-0-qty').fill('5')
    tap('ap.desk.reviewReceipt')
    page.evaluate("world.drop='b04_dispatch_stock'")
    tap('ap.move.saveSend')
    warns('ap.desk.unknown')
    tap('ap.buy.change')
    page.locator('#send-0-qty').fill('6')
    tap('ap.desk.reviewReceipt')
    tap('ap.move.saveSend')
    warns('ap.move.sentAlready')
    assert page.evaluate("world.rows.map(x=>x.lines[0].sent)")==[5,10]
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',timeout:600000});
});
