// Goods used at a site, waste, a count and what differs (Center K-152): S10, B27, S11 and B24.
// The browser part runs the real app against a scripted server. The server behind it is proven by tests/app-stock-sheet.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {refusalText} from '../web/app-buying.js';
import {deskOps,deskReady,stepOps} from '../web/app-actions.js';
import {MENU,screenOps,taskOps} from '../web/app-main.js';

const TASKS={S10:['b04_issue_stock','b04_record_disposition'],S11:['b04_record_count','stock_counts'],B24:['b04_record_count','stock_counts'],B27:['b04_record_disposition']};
const STEPS=['stock_places','open_stock_sheet','register_stock_sheet','request_waste_approval','request_count_approval','b04_approve_count_adjustment'];
test('Using goods, waste and counting are tasks of their own places, and their steps stay inside them',()=>{
  const ops=Object.fromEntries(Object.keys(deskOps).map(op=>[op,{kind:'command',outcome:'SUPPORTED',action:'X'}]));
  for (const [id,want] of Object.entries(TASKS)) {
    const row=MENU.find(x=>x.id===id), tasks=taskOps({ops},row);
    for (const op of want) assert.ok(tasks.includes(op),id+' '+op);
    for (const op of STEPS) assert.ok(stepOps.includes(op) && !tasks.includes(op),id+' '+op);
  }
  assert.ok(screenOps({ops},MENU.find(x=>x.id==='B24')).includes('b04_approve_count_adjustment'));
  for (const [op,read] of [['b04_issue_stock','stock_places'],['b04_record_disposition','stock_places'],['b04_record_count','stock_places'],['b04_approve_count_adjustment','stock_counts']]) {
    assert.equal(deskReady({ops:{}},op),false,op);
    assert.equal(deskReady({ops:{[read]:{kind:'read',outcome:'SUPPORTED'}}},op),true,op);
  }
});
test('Every refusal of these commands is said in its own words',()=>{
  for (const [reason,word] of [['stock_negative_not_allowed','short'],['stock_sheet_already_used','sheet'],['stock_sheet_no_already_recorded','sheet'],['stock_sheet_of_another_kind','sheet'],
    ['DISPOSITION_APPROVAL_HELD','approval'],['COUNT_APPROVAL_HELD','approval'],['DISPOSITION_ABOVE_APPROVAL_HELD','worth'],['COUNT_ABOVE_APPROVAL_HELD','worth'],['COUNT_STOCK_MOVED','moved'],
    ['COUNT_SURPLUS_NO_AVERAGE','surplus'],['count_adjustment_by_the_counter','counter'],['count_adjustment_approved_by_the_counter','counter'],['count_discrepancy_already_adjusted','done'],
    ['count_moment_in_future','future'],['issue_date_in_future','future'],['stock_qty_precision','precision'],['stock_conversion_missing','unit'],['count_account_unknown','changed'],['stock_site_not_active','place']])
    assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('Goods are taken out once, waste and a count difference only after others agree, and who counts is never told the books',()=>{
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
  const [FLOUR,SUGAR,SALT,SHELF,ROOM,FAR,SHEET,REQ,COUNT,OTHER]=[0,1,2,3,4,5,6,7,8,9].map(id), INTENT='b5000000-0000-4000-8000-000000000000';
  const acc=Object.fromEntries([FLOUR,SUGAR,SALT].map((x,i)=>[x,'c'+String(i).repeat(7)+'-0000-4000-8000-000000000000'])), dif=x=>x.replace(/^c/,'d');
  Object.assign(window,{ids:{T,E,B,S,S2,SS,SS2,KG,BAG,FLOUR,SUGAR,SALT,SHELF,ROOM,FAR,SHEET,REQ,COUNT,OTHER,INTENT,AF:acc[FLOUR],AS:acc[SUGAR],AL:acc[SALT],DF:dif(acc[FLOUR]),DL:dif(acc[SALT])},sent:[],asked:[],
    world:{sheets:[],ask:null,state:'SUBMITTED',used:false,siteOnly:false,noPlace:false,drop:null,refuse:null,moved:false,mine:false,adjusted:false,counted:false,readFails:0,oneShelf:false}});
  const at='2026-12-24T10:00:00Z',ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REQ,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const place=(location_id,location_code,site_id,site_label)=>({location_id,location_code,location_kind:'STORE',site_id,site_label});
  const site=scope=>({[SS]:S,[SS2]:S2})[scope];
  const kg=[{uom_id:KG,unit:'kg'}], both=[...kg,{uom_id:BAG,unit:'bag'}];
  // What the books hold is told at the company only.
  const goods=(root,n,item_id,item_label,units,quantity,average_cost)=>({account_id:acc[item_id],item_id,item_label,base_uom_id:KG,base_unit:'kg',units,...(root?{quantity,average_cost}:{})});
  const shelf=root=>[goods(root,0,FLOUR,'T20 flour',both,'775','50'),goods(root,1,SUGAR,'Sugar',kg,'663','90.5'),goods(root,2,SALT,'Salt',kg,'441','20')];
  const reads=['hierarchy','status','my_authority','items','units','parties','stock_places','stock_counts','grant_places','my_requests','stock_on_hand','stock_movements'];
  const commands={open_stock_sheet:'OpenEvidenceIntent',register_stock_sheet:'RegisterStockSheetEvidence',b04_issue_stock:'IssueStock',request_waste_approval:'RecordDisposition',b04_record_disposition:'RecordDisposition',
    b04_record_count:'RecordCount',request_count_approval:'ApproveCountAdjustment',b04_approve_count_adjustment:'ApproveCountAdjustment'};
  const siteAct=(scope,run)=>site(scope)?world.refuse?no(409,'conflict',world.refuse):run():no(403,'forbidden');
  const rootAct=(scope,run)=>scope===T&&!world.siteOnly?world.refuse?no(409,'conflict',world.refuse):run():no(403,'forbidden');
  const use=sheet=>{ world.sheets=world.sheets.filter(x=>x.sheet_id!==sheet); };
  const line=(root,n,item,label,counted,unit,base,books,difference,value_now)=>({line_no:n,account_id:acc[item],item_id:item,item_label:label,counted,uom_id:unit==='bag'?BAG:KG,unit,counted_base:base,base_unit:'kg',differs:!!difference,
    ...(root?{books,discrepancy_id:difference?dif(acc[item]):null,difference,adjusted_at:difference&&world.adjusted?at:null,movement_id:null,moved_since:difference&&!world.adjusted?world.moved&&item===SALT:null,value_now:difference&&!world.adjusted?value_now:null}:{})});
  const heading=()=>({count_id:COUNT,sheet_no:'CT-1',business_id:B,site_id:S,site_label:'North WH-1',location_code:'SHELF-1',counted_at:at,recorded_at:at,mine:world.mine});
  const requests=part=>world.ask?.[part]&&['SUBMITTED','APPROVED'].includes(world.state)?[{...world.ask,state:world.state}]:[];
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:S,parent_id:B,label:'North WH-1',state:'ACTIVE'},{kind:'SITE',id:S2,parent_id:B,label:'South WH-2',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:world.noPlace?[]:[{kind:'PLACE',scope_id:SS,scope_kind:'SITE',label:'North WH-1',entity_id:E,business_id:B,site_id:S},{kind:'PLACE',scope_id:SS2,scope_kind:'SITE',label:'South WH-2',entity_id:E,business_id:B,site_id:S2}]}),
    my_requests:()=>({rows:world.ask?[{kind:'MINE',id:REQ,state:world.state}]:[]}),
    stock_places:(input,scope)=>{
      const root=scope===T;
      if (world.readFails && root) return no(world.readFails,'unavailable');
      if (root ? world.siteOnly : !site(scope)) return no(403,'forbidden');
      if (input.location_id && world.crowd) return {location_id:input.location_id,site_id:S,next_after:null,rows:Array.from({length:1001},(_,i)=>({...shelf(root)[1],account_id:'dddddddd-1111-4111-8111-'+String(i).padStart(12,'0')}))};
      if (input.location_id) return {location_id:input.location_id,site_id:S,next_after:input.after_account_id?null:acc[SUGAR],rows:input.location_id===ROOM?[]:input.after_account_id?shelf(root).slice(2):shelf(root).slice(0,2)};
      const mine=x=>root||x.site_id===site(scope);
      return {rows:[],next_after:null,more_sheets:!!world.many,sheets:world.sheets.filter(mine),requests:root?requests('waste'):[],
        places:[{...place('99999999-0000-4000-8000-00000000009f','SAFE-1',S,'North WH-1'),location_kind:'SAFE'},place(SHELF,'SHELF-1',S,'North WH-1'),...(world.oneShelf?[]:[place(ROOM,'ROOM-2',S,'North WH-1')]),place(FAR,'FAR-1',S2,'South WH-2')].filter(mine)};
    },
    stock_counts:(input,scope)=>{
      const root=scope===T;
      if (root ? world.siteOnly : !site(scope)) return no(403,'forbidden');
      const extra=root?{requests:requests('adjustment')}:{};
      if (input.count_id) return {...heading(),next_after:null,...extra,rows:[line(root,1,SUGAR,'Sugar','663','kg','663','663',null),line(root,2,FLOUR,'T20 flour','30','bag','750','775','-25','1250'),line(root,3,SALT,'Salt','441.25','kg','441.25','441','0.25','5')]};
      return {...extra,next_after:null,rows:world.counted?[{...heading(),lines:3,differences:2,open:world.adjusted?0:2}]:[]};
    },
    open_stock_sheet:({expires_at,...said},scope)=>site(scope)?(world.intent=said,ok({intent_id:INTENT})):no(403,'forbidden'),
    register_stock_sheet:({intent_id,captured_at,...said},scope)=>!site(scope)?no(403,'forbidden'):!same(said,world.intent)?no(422,'invalid','evidence_intent_digest_mismatch'):(
      world.sheets.some(x=>x.sheet_id===SHEET)||world.sheets.unshift({sheet_id:SHEET,site_id:site(scope),site_label:'North WH-1',registered_at:at,...said}),ok({artifact_id:SHEET})),
    b04_issue_stock:(input,scope)=>siteAct(scope,()=>(use(input.sheet_id),ok({result_id:REQ}))),
    b04_record_count:(input,scope)=>siteAct(scope,()=>(use(input.sheet_id),world.counted=true,ok({result_id:COUNT}))),
    request_waste_approval:({valid_until,approved_limit,...waste},scope)=>rootAct(scope,()=>(world.ask={request_id:REQ,mine:true,asked_at:at,valid_until,can_finish:false,approved_limit,currency:'BDT',sheet_no:'WS-1',
      site_id:S,site_label:'North WH-1',location_code:'SHELF-1',item_label:'Sugar',unit:'kg',waste},ok({approval_request_id:REQ,currency:'BDT'}))),
    b04_record_disposition:(input,scope)=>rootAct(scope,()=>world.state==='APPROVED'&&same(input,world.ask?.waste)?(use(input.sheet_id),world.ask=null,ok({result_id:REQ})):no(409,'held','DISPOSITION_APPROVAL_HELD')),
    request_count_approval:({valid_until,approved_limit,...adjustment},scope)=>rootAct(scope,()=>(world.ask={request_id:REQ,mine:true,asked_at:at,valid_until,can_finish:false,approved_limit,currency:'BDT',sheet_no:'CT-1',
      site_id:S,site_label:'North WH-1',location_code:'SHELF-1',adjustment},ok({approval_request_id:REQ,currency:'BDT'}))),
    b04_approve_count_adjustment:(input,scope)=>rootAct(scope,()=>world.state==='APPROVED'&&same(input,world.ask?.adjustment)?(world.adjusted=true,world.ask=null,ok({result_id:REQ})):no(409,'held','COUNT_APPROVAL_HELD'))};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }      // what a reload keeps, before the page asks for anything
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:{b04_transfer:{ops:Object.keys(commands),authority:Object.values(commands)},b04_stock:{ops:Object.keys(commands),authority:Object.values(commands)}},explore:{ops:{}}}};
    if (commands[op]) sent.push({op,input,scope_id,key:idempotency_key}); else asked.push({op,input,scope_id});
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
    def go(where,op):
        page.goto(root+where)
        reopen()
        page.locator('#app a[href*="/f/'+op+'"]').first.click()
    here='/s/'+ids['S']
    BOOKS=('775','663','441','৭৭৫','৬৬৩','৪৪১')      # what the books hold, in either script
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
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','STORE','DAMAGED','ISSUE','WASTE','COUNT'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'sheet-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))


    # ------------------------------------------------ goods used at the site
    go(here+'/stock/S10','b04_issue_stock')
    expect(page.locator('#place option')).to_have_count(3)
    page.locator('#place').select_option(ids['ROOM'])
    says('ap.desk.shelfEmpty')
    page.locator('#place').select_option(ids['SHELF'])
    expect(page.locator('#use-0-item option')).to_have_count(4)      # both pages of the goods, and nothing chosen
    tap('ap.desk.reviewReceipt')
    warns('ap.desk.sheetRule')
    page.locator('#sheetNo').fill('IS-১')
    tap('ap.desk.reviewReceipt')
    warns('ap.choose')
    page.locator('#use-0-item').select_option(ids['FLOUR'])
    page.locator('#use-0-unit').select_option(ids['BAG'])
    tap('ap.desk.reviewReceipt')
    warns('ap.qtyRule')
    page.locator('#use-0-qty').fill('২')
    tap('ap.addItem')
    page.locator('#use-1-item').select_option(ids['SUGAR'])
    page.locator('#use-1-qty').fill('2.5')
    look('use')
    page.locator('#used').fill('2031-01-01T10:00')
    tap('ap.desk.reviewReceipt')
    warns('ap.no.future')
    page.locator('#used').fill('2026-12-24T09:30')
    tap('ap.desk.reviewReceipt')
    expect(page.locator('.ap-desk .ap-card')).to_contain_text('২ ')
    look('use-review')
    assert not page.evaluate('sent')
    # The answer to the last step is lost: the same press again names the same sheet, the same goods and the same key.
    page.evaluate("world.drop='b04_issue_stock'")
    tap('ap.desk.saveUse')
    warns('ap.desk.unknown')
    tap('ap.desk.saveUse')
    says('ap.desk.useSaved')
    look('use-done')
    opened,kept,used=sent('open_stock_sheet'),sent('register_stock_sheet'),sent('b04_issue_stock')
    assert len(opened)==1 and len(kept)==1 and opened[0]['scope_id']==kept[0]['scope_id']==ids['SS'],(opened,kept)
    assert {k:v for k,v in kept[0]['input'].items() if k!='captured_at'}==dict(intent_id=ids['INTENT'],sheet_kind='ISSUE',sheet_no='IS-1'),kept
    assert len(used)==2 and used[0]==used[1] and used[0]['scope_id']==ids['SS'],used
    assert used[0]['input']==dict(location_id=ids['SHELF'],purpose_ref=ids['S'],actual_at='2026-12-24T03:30:00.000Z',sheet_id=ids['SHEET'],
        lines=[dict(line_key='1',item_id=ids['FLOUR'],uom_id=ids['BAG'],qty='2'),dict(line_key='2',item_id=ids['SUGAR'],uom_id=ids['KG'],qty='2.5')]),used
    # Refused: said in words, what was typed stays, and the sheet that is kept already is not made a second time.
    tap('ap.read.b04_issue_stock')
    page.locator('#place').select_option(ids['SHELF'])
    page.locator('#sheetNo').fill('IS-2')
    page.locator('#use-0-item').select_option(ids['SUGAR'])
    page.locator('#use-0-qty').fill('9')
    tap('ap.desk.reviewReceipt')
    page.evaluate("world.refuse='stock_negative_not_allowed'")
    tap('ap.desk.saveUse')
    warns('ap.no.short')
    tap('ap.buy.change')
    expect(page.locator('#use-0-qty')).to_have_value('৯')
    expect(page.locator('#sheet')).to_have_value(ids['SHEET'])
    page.locator('#use-0-qty').fill('1')
    page.evaluate('world.refuse=null')
    tap('ap.desk.reviewReceipt')
    tap('ap.desk.saveUse')
    says('ap.desk.useSaved')
    assert len(sent('register_stock_sheet'))==2 and sent('b04_issue_stock')[-1]['input']['lines'][0]['qty']=='1'
    page.evaluate('world.noPlace=true')
    go(here+'/stock/S10','b04_issue_stock')
    says('ap.desk.noPlace')
    page.evaluate('world.noPlace=false')

    # ------------------------------------------------ the count: blind, also for somebody who may read the books elsewhere
    go(here+'/stock/S11','b04_record_count')
    page.locator('#place').select_option(ids['SHELF'])
    expect(page.locator('.ap-buy-line')).to_have_count(3)
    began=page.evaluate('Date.now()')
    look('count')
    page.locator('#sheetNo').fill('CT-1')
    tap('ap.desk.reviewReceipt')
    warns('ap.desk.qtyNone')
    page.locator('#count-0-qty').fill('01')
    tap('ap.desk.reviewReceipt')
    warns('ap.desk.countRule')
    page.locator('#count-0-unit').select_option(ids['BAG'])
    page.locator('#count-0-qty').fill('30')
    page.locator('#count-1-qty').fill('0')                 # nothing left is a count too
    tap('ap.desk.reviewReceipt')
    expect(page.locator('.ap-desk')).to_contain_text(w('ap.desk.notCounted').replace('{n}','১'))
    look('count-review')
    text=page.inner_text('#app')
    assert not [x for x in BOOKS if x in text],text
    assert not page.evaluate("s=>asked.filter(x=>x.op==='stock_places' && x.scope_id!==s)",ids['SS']),'the page of the counter never asks the company'
    # Goods moved while somebody counted: what was typed no longer holds and is not kept. The new count begins now.
    page.evaluate("world.refuse='COUNT_STOCK_MOVED'")
    tap('ap.desk.saveCount')
    warns('ap.no.moved')
    expect(page.locator('#count-0-qty')).to_have_value('')
    page.evaluate('world.refuse=null')
    page.locator('#count-0-unit').select_option(ids['BAG'])
    page.locator('#count-0-qty').fill('30')
    page.locator('#count-1-qty').fill('0')
    tap('ap.desk.reviewReceipt')
    tap('ap.desk.saveCount')
    says('ap.desk.countSaved')
    first,seen=sent('b04_record_count')
    moment=lambda x:page.evaluate('x=>Date.parse(x)',x['input'].pop('snapshot_at'))
    one,two=moment(first),moment(seen)
    assert began-10000<one<=began<two,(began,one,two)      # the moment the goods were shown, not the moment the count was handed in
    assert seen['scope_id']==ids['SS'],seen
    assert seen['input']==dict(location_id=ids['SHELF'],sheet_id=ids['SHEET'],observations=[dict(account_id=ids['AF'],observed_qty='30',uom_id=ids['BAG']),dict(account_id=ids['AS'],observed_qty='0',uom_id=ids['KG'])]),seen
    # Who counts sees which lines differ, never by how much, and is offered nothing to correct.
    page.evaluate('Object.assign(world,{siteOnly:true,mine:true})')
    go(here+'/stock/S11','stock_counts')
    expect(page.locator('.ap-order .ap-chip')).to_have_text(w('ap.desk.differ').replace('{n}','২'))
    page.locator('.ap-order').click()
    expect(page.locator('.ap-report-row .ap-chip')).to_have_count(3)
    text=page.inner_text('.ap-desk')
    assert not [x for x in ('775','৭৭৫','−','+','৳',w('ap.desk.inBooks')) if x in text],text
    expect(page.locator('.ap-desk input')).to_have_count(0)
    look('count-site')

    # ------------------------------------------------ what differs, put right by somebody else
    page.evaluate('Object.assign(world,{siteOnly:false})')
    go('/stock/B24','stock_counts')
    page.locator('.ap-order').click()
    says('ap.no.counter')                                  # the person who counted
    expect(page.locator('#limit')).to_have_count(0)
    page.evaluate('Object.assign(world,{mine:false,moved:true})')
    go('/stock/B24','stock_counts')
    page.locator('.ap-order').click()
    says('ap.no.moved')                                    # goods moved since: that line has to be counted again
    expect(page.locator('.ap-desk input[type=checkbox]')).to_have_count(1)
    page.evaluate('world.moved=false')
    go('/stock/B24','stock_counts')
    page.locator('.ap-order').click()
    expect(page.locator('.ap-report-row').first).to_contain_text('−২৫')
    expect(page.locator('.ap-report-row').nth(1)).to_contain_text('+০.২৫')
    expect(page.locator('.ap-desk')).to_contain_text(w('ap.desk.worthNow').replace('{amount}','৳১,২৫৫'))
    page.locator('.ap-desk input[type=checkbox]').nth(1).uncheck()
    expect(page.locator('.ap-desk')).to_contain_text(w('ap.desk.worthNow').replace('{amount}','৳১,২৫০'))
    look('count-open')
    tap('ap.desk.ask')
    warns('ap.desk.adjustReason')
    page.locator('#reason').fill('Synthetic: a bag was torn')
    page.locator('.ap-desk input[type=checkbox]').nth(0).uncheck()
    tap('ap.desk.ask')
    warns('ap.choose')
    page.locator('.ap-desk input[type=checkbox]').nth(0).check()
    page.locator('.ap-desk input[type=checkbox]').nth(1).check()
    page.locator('#limit').fill('১৩০০')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    asked=sent('request_count_approval')[-1]
    adjustment=dict(count_id=ids['COUNT'],discrepancy_ids=[ids['DF'],ids['DL']],reason='Synthetic: a bag was torn')
    assert asked['scope_id']==ids['T'] and asked['input'].pop('valid_until') and asked['input']=={**adjustment,'approved_limit':'1300'},asked
    look('count-waiting')
    # Closed and opened again: the request comes back with its lines. Until it is approved only who asked may open it.
    page.evaluate('world.ask.mine=false;world.ask.can_finish=true')
    go('/stock/B24','stock_counts')
    says('ap.desk.askerFinishes')
    expect(page.locator('.ap-desk-asked button')).to_have_count(0)
    # Approved: somebody else with the right may finish exactly this, and cannot change it.
    page.evaluate("world.state='APPROVED'")
    go('/stock/B24','stock_counts')
    says('ap.desk.youFinish')
    page.locator('.ap-desk-asked button').click()
    expect(page.get_by_role('button',name=w('ap.desk.saveAdjust'),exact=True)).to_be_visible()
    for word in ('ap.desk.askNew','ap.desk.checkApproval'): expect(page.get_by_role('button',name=w(word),exact=True)).to_have_count(0)
    page.evaluate("world.ask.mine=true")
    go('/stock/B24','stock_counts')
    page.locator('.ap-desk-asked button').click()
    says('ap.desk.approved')
    expect(page.locator('.ap-desk')).to_contain_text('−২৫')
    page.evaluate("world.refuse='COUNT_ABOVE_APPROVAL_HELD'")
    tap('ap.desk.saveAdjust')
    warns('ap.no.worth')
    # A change starts from what was asked.
    tap('ap.desk.askNew')
    expect(page.locator('#limit')).to_have_value('১৩০০')
    expect(page.locator('#reason')).to_have_value('Synthetic: a bag was torn')
    page.evaluate('world.refuse=null')
    page.locator('.ap-desk-asked button').click()
    tap('ap.desk.saveAdjust')
    says('ap.desk.adjusted')
    made=sent('b04_approve_count_adjustment')[-1]
    assert made['input']==adjustment and made['scope_id']==ids['T'],made
    tap('ap.read.stock_counts')
    expect(page.locator('.ap-order .ap-chip')).to_have_text(w('ap.desk.corrected'))

    # ------------------------------------------------ waste
    page.evaluate("Object.assign(world,{state:'SUBMITTED',sheets:[]})")
    go('/stock/B27','b04_record_disposition')
    tap('ap.desk.newWaste')
    expect(page.locator('#place option')).to_have_count(4)
    page.locator('#place').select_option(ids['SHELF'])
    page.locator('#item').select_option(ids['SUGAR'])
    page.locator('#qty').fill('1.333')
    expect(page.locator('.ap-desk')).to_contain_text(w('ap.desk.worthNow').replace('{amount}','৳১২০.৬৪'))   # 120.6365: a highest sum goes up
    page.locator('#qty').fill('1.5')
    expect(page.locator('.ap-desk')).to_contain_text(w('ap.desk.worthNow').replace('{amount}','৳১৩৫.৭৫'))
    tap('ap.desk.ask')
    warns('ap.choose')
    page.locator('#kind').select_option('SPOILED')
    tap('ap.desk.ask')
    warns('ap.desk.wasteReason')
    page.locator('#reason').fill('Synthetic: wet bag')
    tap('ap.desk.ask')
    warns('ap.desk.sheetRule')
    page.locator('#sheetNo').fill('WS-1')
    look('waste')
    assert not sent('request_waste_approval')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    asked=sent('request_waste_approval')[-1]
    waste=dict(item_id=ids['SUGAR'],uom_id=ids['KG'],location_id=ids['SHELF'],qty='1.5',disposition_kind='SPOILED',reason='Synthetic: wet bag',sheet_id=ids['SHEET'])
    assert asked['scope_id']==ids['T'] and asked['input'].pop('valid_until') and asked['input']=={**waste,'approved_limit':'135.75'},asked
    assert sent('register_stock_sheet')[-1]['scope_id']==ids['SS'] and sent('register_stock_sheet')[-1]['input']['sheet_kind']=='WASTE'
    look('waste-waiting')
    expect(page.locator('.ap-desk .ap-buy-send')).to_have_text(w('ap.desk.checkApproval'))      # one main button at a time
    tap('ap.desk.saveWaste')
    warns('ap.no.approval')
    go('/stock/B27','b04_record_disposition')
    expect(page.locator('.ap-order')).to_have_count(1)     # its sheet is not offered a second time
    look('waste-asked')
    page.locator('.ap-desk-asked button').click()
    tap('ap.desk.askNew')
    expect(page.locator('#qty')).to_have_value('১.৫')
    expect(page.locator('#sheet')).to_have_value(ids['SHEET'])
    expect(page.locator('#kind')).to_have_value('SPOILED')
    page.evaluate("world.state='APPROVED'")
    go('/stock/B27','b04_record_disposition')
    page.locator('.ap-desk-asked button').click()
    page.evaluate("world.drop='b04_record_disposition'")
    tap('ap.desk.saveWaste')
    warns('ap.desk.unknown')
    page.evaluate('w=>{ world.ask={waste:w}; }',waste)      # the server answers a replay the same way
    tap('ap.desk.saveWaste')
    says('ap.desk.wasteSaved')
    made=sent('b04_record_disposition')
    assert made[-1]==made[-2] and made[-1]['input']==waste and made[-1]['scope_id']==ids['T'],made
    # In a unit the average cost is not for, the page does not guess what the goods are worth.
    tap('ap.read.b04_record_disposition')
    tap('ap.desk.newWaste')
    page.locator('#place').select_option(ids['SHELF'])
    page.locator('#item').select_option(ids['FLOUR'])
    page.locator('#unit').select_option(ids['BAG'])
    page.locator('#qty').fill('1')
    page.locator('#kind').select_option('DAMAGED')
    page.locator('#reason').fill('x')
    page.locator('#sheetNo').fill('WS-2')
    assert '৳' not in page.locator('#limit + small').inner_text()
    tap('ap.desk.ask')
    warns('ap.desk.amountRule')

    # At a site the paper can be handed in. No goods, sum or request of the company is shown there.
    page.evaluate("Object.assign(world,{siteOnly:true,sheets:[],ask:{request_id:ids.REQ,mine:true,waste:{}}})")
    go(here+'/stock/S10','b04_record_disposition')
    expect(page.locator('.ap-desk-asked')).to_have_count(0)
    tap('ap.desk.saveSheet')
    warns('ap.desk.sheetRule')
    page.locator('#sheetNo').fill('WS-3')
    # The answer to the second step is lost: the same press again names the same place, and no second sheet is opened.
    before=len(sent('open_stock_sheet'))
    page.evaluate("world.drop='register_stock_sheet'")
    tap('ap.desk.saveSheet')
    warns('ap.desk.unknown')
    tap('ap.desk.saveSheet')
    says('ap.desk.sheetSaved')
    twice=sent('register_stock_sheet')[-2:]
    assert len(sent('open_stock_sheet'))==before+1 and twice[0]==twice[1],twice
    expect(page.locator('.ap-cards')).to_contain_text('WS-৩')
    assert sent('register_stock_sheet')[-1]['input']['sheet_no']=='WS-3'
    look('waste-site')
    assert w('ap.desk.newestOnly') not in page.inner_text('#app')
    # The server lists the newest sheets only: the page says that there are more, in the list and where a sheet is chosen.
    page.evaluate('world.many=true')
    go(here+'/stock/S10','b04_record_disposition')
    says('ap.desk.newestOnly')
    go(here+'/stock/S10','b04_issue_stock')
    page.locator('#place').select_option(ids['SHELF'])
    says('ap.desk.newestOnly')
    page.evaluate('world.many=false')
    # More goods than one count holds: the page says that, and nothing about how a quantity is written.
    page.evaluate('world.crowd=true')
    go(here+'/stock/S11','b04_record_count')
    page.locator('#place').select_option(ids['SHELF'])
    page.locator('#sheetNo').fill('CT-9')
    for _ in range(20): page.locator('.ap-desk button',has_text=w('ap.moreRows').split('{')[0].strip()).first.click()
    expect(page.locator('.ap-desk [id$="-qty"]')).to_have_count(1001)
    page.evaluate('''()=>document.querySelectorAll('.ap-desk [id$="-qty"]').forEach(x=>{ x.value='1'; x.dispatchEvent(new Event('input',{bubbles:true})); })''')
    tap('ap.desk.reviewReceipt')
    warns('ap.desk.countMany')
    page.evaluate('world.crowd=false')
    # The list of the company cannot be read just now: that is said. The shorter list of one site is not put in its place.
    page.evaluate('Object.assign(world,{siteOnly:false,readFails:500})')
    go(here+'/stock/S10','b04_record_disposition')
    warns('ws.err.unavailable')
    assert w('ap.desk.sheetHand') not in page.inner_text('#app')
    look('unread')
    # Trying again on the same page reads again: once more in vain, and then it opens.
    tap('ap.retry')
    warns('ws.err.unavailable')
    page.evaluate('world.readFails=0')
    tap('ap.retry')
    says('ap.desk.newWaste')
    look('read-again')
    assert not errors,errors
    browser.close()
`],{stdio:['ignore','inherit','inherit']});
});
