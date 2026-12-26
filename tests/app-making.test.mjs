// Goods made from a recipe (Center H-21.39, C-035 to C-037, C-322, C-323): PB2. An order is opened, materials go in and some come back, and what came out ends it.
// The browser part runs the real app against a scripted server that decides as the engine does: a yield beside the recipe, or with spoiled goods, waits for a second person.
// The engine itself is proven by tests/b05-*-postgres.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {refusalText} from '../web/app-buying.js';
import {JOBS,deskOps,deskReady,jobRights,jobsOf,placeOps,stepOps} from '../web/app-actions.js';
import {MENU,taskOps} from '../web/app-main.js';

test('Opening an order is a task of the production place, everything after it is a step inside the order',()=>{
  const ops=Object.fromEntries(Object.keys(deskOps).map(op=>[op,{kind:'command',outcome:'SUPPORTED',action:'X'}]));
  const tasks=taskOps({ops},MENU.find(x=>x.id==='PB2'));
  for (const op of ['work_orders','release_work_order']) assert.ok(tasks.includes(op),op);
  for (const op of ['consume_inputs','return_inputs','request_yield_approval','record_yield','request_work_order_cancellation','cancel_work_order','request_yield_reversal_approval','reverse_yield'])
    assert.ok(stepOps.includes(op) && !tasks.includes(op),op);
  for (const op of ['release_work_order','consume_inputs','return_inputs','record_yield','reverse_yield']) assert.ok(placeOps.includes(op),op);
  assert.ok(!placeOps.includes('cancel_work_order'),'cancelling is a right of the workspace');
  assert.equal(deskReady({ops:{}},'release_work_order'),false,'without the list of orders there is no page');
});
test('A job is offered once the server can give what it is about, and is given at the shop that was chosen',()=>{
  const data=(...actions)=>({staff:actions.map(action_key=>({kind:'ACTION',action_key,state:'SUPPORTED'})),grant_places:[{scope_kind:'BUSINESS',scope_id:'b',business_id:'B'}]});
  const papers=['SwitchContext','OpenEvidenceIntent','RegisterStockSheetEvidence'], site={scope_id:'s',business_id:'B'};
  assert.deepEqual(jobsOf(data(...papers,'CommitOrder','RecordYield')),['SELLER'],'papers alone make nobody a cook');
  assert.deepEqual(jobsOf({staff:[{kind:'ACTION',action_key:'DispatchStock',state:'HELD'}]}),[]);
  const all=data(...Object.values(JOBS).flatMap(j=>Object.values(j).flatMap(x=>x.split(' '))));
  assert.deepEqual(jobsOf(all),Object.keys(JOBS));
  assert.deepEqual(jobRights('MAKER',site,all,'t').filter(x=>x.kind==='TENANT'),[{action_key:'RecordYield',kind:'TENANT',place_id:'t'}],'who makes asks for the second person');
  assert.ok(jobRights('SENDER',site,all,'t').every(x=>x.place_id==='s') && !jobRights('SENDER',site,all,'t').some(x=>x.action_key==='ConfirmReceipt'),'who sends does not take in');
});
test('Every refusal of these commands is said in its own words',()=>{
  for (const [reason,word] of [['PRODUCTION_CAPABILITY_HELD','recipeOff'],['work_order_completed','makeEnded'],['work_order_cancelled','makeEnded'],['work_order_recipe_not_in_force','makeRecipe'],
    ['work_order_output_not_made_here','makeGoods'],['INPUT_NOT_IN_RECIPE_HELD','makeGoods'],['YIELD_WITHOUT_COST_HELD','makeNothingIn'],['work_order_has_materials','makeStillIn'],['yield_approved_by_a_handler','makeHandled'],
    ['yield_reversal_approved_by_its_writer','makeHandled'],['consume_before_the_order','beforeOrder'],['yield_before_its_materials','beforeOrder'],['input_return_before_its_issue','beforeTaken'],
    ['input_return_more_than_taken','backMuch'],['YIELD_APPROVAL_HELD','approval'],['YIELD_ABOVE_APPROVAL_HELD','worthNow'],['YIELD_REVERSAL_ABOVE_APPROVAL_HELD','worthNow'],['YIELD_METHOD_HELD','method'],['made_lot_required','lotNeeded'],['made_expiry_required','lotDate'],
    ['made_lot_expired','makeLotOld'],['made_lot_of_itself','makeLotSelf'],['yield_date_in_future','future'],['work_order_unknown','changed'],['stock_sheet_of_another_site','sheet'],['work_order_start_out_of_range','makeStart']])
    assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('A cake is made: opened, materials in, some back, finished; and what is not by the recipe ends only with a second person',()=>{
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
SCRIPT=r"""async(before)=>{
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,E,B,S,SS,KG,BAG,G,PCS]=[1,2,3,4,5,6,7,8,9].map(u), id=x=>'a'+String(x).repeat(7)+'-0000-4000-8000-000000000000', n=(p,i)=>p+String(i).padStart(7,'0')+'-0000-4000-8000-000000000000';
  const [CAKE,FLOUR,SUGAR,SHELF,COOL,BOM,INTENT,TIN]=[0,1,2,3,4,5,6,7].map(id);
  Object.assign(window,{ids:{T,E,B,S,SS,KG,BAG,CAKE,FLOUR,SUGAR,SHELF,COOL,BOM,INTENT},sent:[],asked:[],
    world:{me:'owner',orders:[],sheets:[],used:[],made:0,asks:[],drop:null,refuse:null,on:true,able:true,lacks:[],recipe:true,lots:true}});
  const at='2026-12-24T04:00:00Z',ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:INTENT,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const flat=x=>JSON.stringify(x,(k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort()):v), same=(a,b)=>flat(a)===flat(b);
  const goods={[FLOUR]:{item_id:FLOUR,item_label:'Wheat flour',base_uom_id:KG,unit:'kg',precision:3,units:[{uom_id:KG,unit:'kg'},{uom_id:BAG,unit:'bag'}],per:0.5},
    [SUGAR]:{item_id:SUGAR,item_label:'White sugar',base_uom_id:KG,unit:'kg',precision:3,units:[{uom_id:KG,unit:'kg'}],per:0.25}};
  // One kilogram of cake takes half a kilogram of flour and a quarter of sugar. A bag of flour is 25 kg.
  const base=l=>Number(l.qty)*(l.uom_id===BAG?25:1), inPot=(o,item)=>o.taken.filter(l=>l.item_id===item).reduce((a,l)=>a+l.base_qty-l.returned_qty,0);
  const state=o=>o.cancelled?'CANCELLED':o.made?'COMPLETED':o.taken.length?'IN_PROGRESS':'RELEASED';
  const cook=()=>world.me==='cook', reads=['hierarchy','status','my_authority','items','units','parties','work_orders','grant_places','my_requests','reviews'];
  const commands={open_stock_sheet:'OpenEvidenceIntent',register_stock_sheet:'RegisterStockSheetEvidence',release_work_order:'ReleaseWorkOrder',consume_inputs:'ConsumeInputs',return_inputs:'ReturnInputs',
    request_yield_approval:'RecordYield',record_yield:'RecordYield',request_work_order_cancellation:'CancelWorkOrder',cancel_work_order:'CancelWorkOrder',request_yield_reversal_approval:'ReverseYield',reverse_yield:'ReverseYield'};
  const paper=(sheet,kind)=>{ const s=world.sheets.find(z=>z.sheet_id===sheet); return s?.sheet_kind===kind&&!world.used.includes(sheet)?(world.used.push(sheet),s):null; };
  const order=id=>world.orders.find(o=>o.id===id);
  const act=(allowed,run)=>!allowed?no(403,'forbidden'):world.refuse?no(409,'conflict',world.refuse):run();
  const live=o=>o.made||o.cancelled?no(409,'conflict',o.made?'work_order_completed':'work_order_cancelled'):null;
  const line=(l,...more)=>Object.keys(l).sort().join()===['item_id','qty','uom_id',...more].sort().join() && typeof l.qty==='string' && Number(l.qty)>0;
  const request=(kind,o,{valid_until,...said})=>{ const x={request_id:n('b',world.asks.length+1),review_id:n('d',world.asks.length+1),kind,order:o.id,said,valid_until,state:'SUBMITTED'}; world.asks.push(x); return ok({[kind==='cancellation'?'request_id':'approval_request_id']:x.request_id}); };   // a cancellation is a reviewed request of its own
  const approved=(kind,said)=>world.asks.find(x=>x.kind===kind&&x.state==='APPROVED'&&same(x.said,said));
  const label=l=>({...l,item_label:l.item_id===CAKE?'Plain cake':goods[l.item_id].item_label,unit:'kg'});
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},{kind:'SITE',id:S,parent_id:B,label:'Factory WH-1',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:SS,scope_kind:'SITE',label:'Factory WH-1',entity_id:E,business_id:B,site_id:S}]}),
    work_orders:(input,scope)=>scope!==SS?no(403,'forbidden'):input.after_work_order_id?{orders:world.old,next_after:null}:{as_of:at,business_id:B,site_id:S,next_after:world.old?CAKE:null,
      may:{release:!cook(),take:true,give_back:true,finish:true,ask_finish:!cook(),cancel:!cook(),undo:!cook()},switch_on:world.on,missing_roles:world.lacks.map(role_key=>({business_id:B,business_label:'Bakery',role_key})),
      recipes:world.recipe?[{bom_version_id:BOM,output_item_id:CAKE,item_label:'Plain cake',base_uom_id:KG,unit:'kg',precision:3,base_output_qty:'10',can_make:world.able,lines:[{item_id:FLOUR,item_label:'Wheat flour',base_qty:'5',unit:'kg'},{item_id:SUGAR,item_label:'White sugar',base_qty:'2.5',unit:'kg'}]}]:[],
      places:[{location_id:SHELF,location_code:'SHELF-1'},{location_id:COOL,location_code:'COOL-1'}],sheets:world.sheets.filter(x=>!world.used.includes(x.sheet_id)),
      orders:world.orders.map(o=>({work_order_id:o.id,work_order_no:o.no,state:state(o),output_item_id:CAKE,item_label:'Plain cake',base_uom_id:KG,unit:'kg',units:[{uom_id:KG,unit:'kg'}],precision:3,planned_qty:o.planned,planned_start:o.start,open_from:o.start,
        by_lot:world.lots,expiry_required:world.lots,materials:Object.values(goods).map(({per,...g})=>({...g,planned_qty:String(per*Number(o.planned)),used_qty:String(inPot(o,g.item_id))})),
        taken:o.taken.map(l=>({...l,base_qty:String(l.base_qty),returned_qty:String(l.returned_qty)})),made:o.made})),
      requests:world.asks.filter(x=>['SUBMITTED','APPROVED'].includes(x.state)).map(x=>({request_id:x.request_id,review_id:x.review_id,state:x.state,mine:!cook(),can_finish:!cook()&&x.state==='APPROVED'&&!x.lost&&!x.stale,stale:x.stale??null,vote_not_counted:x.lost===true,asked_at:at,valid_until:x.valid_until,work_order_id:x.order,work_order_no:order(x.order).no,item_label:'Plain cake',
        [x.kind]:x.kind==='yield'?{...x.said,output_lines:x.said.output_lines.map(label),waste_lines:x.said.waste_lines.map(label)}:x.said}))},
    open_stock_sheet:({expires_at,...said},scope)=>scope===SS?(world.intent=said,ok({intent_id:INTENT})):no(403,'forbidden'),
    register_stock_sheet:({intent_id,captured_at,...said},scope)=>scope!==SS?no(403,'forbidden'):!same(said,world.intent)?no(422,'invalid','evidence_intent_digest_mismatch'):(
      world.sheets.unshift({sheet_id:n('e',++world.made),site_id:S,registered_at:at,...said}),ok({artifact_id:n('e',world.made)})),
    release_work_order:(input,scope)=>act(scope===SS&&!cook(),()=>{
      if (Object.keys(input).sort().join()!=='bom_version_id,output_item_id,planned_qty,planned_start,site_id'||input.site_id!==S||input.bom_version_id!==BOM||input.output_item_id!==CAKE) return no(400,'invalid_request');
      world.orders.unshift({id:n('c',world.orders.length+1),no:world.orders.length+1,planned:input.planned_qty,start:input.planned_start,taken:[],made:null});
      return ok({result_id:world.orders[0].id});
    }),
    consume_inputs:(input,scope)=>act(scope===SS,()=>{
      const o=order(input.work_order_id), s=live(o)??(input.lines.every(l=>line(l,'location_id'))?null:no(400,'invalid_request'));
      if (s) return s;
      const sheet=paper(input.sheet_id,'INPUT_USE');
      if (!sheet) return no(409,'conflict','stock_sheet_already_used');
      const issue=n('f',world.made);
      for (const [i,l] of input.lines.entries()) o.taken.push({issue_ref:issue,source_line_id:n('9',world.made*10+i),item_id:l.item_id,lot_code:l.item_id===FLOUR?'FL-7':null,location_code:'SHELF-1',base_qty:base(l),returned_qty:0,actual_at:input.actual_at,sheet_no:sheet.sheet_no});
      return ok({result_id:issue});
    }),
    return_inputs:(input,scope)=>act(scope===SS,()=>{
      const o=order(input.work_order_id), s=live(o)??(input.lines.every(l=>line(l,'source_line_id'))?null:no(400,'invalid_request'));
      if (s) return s;
      if (!paper(input.sheet_id,'INPUT_RETURN')) return no(409,'conflict','stock_sheet_already_used');
      for (const l of input.lines) {
        const x=o.taken.find(x=>x.issue_ref===input.issue_ref&&x.source_line_id===l.source_line_id&&x.item_id===l.item_id);
        if (!x) return no(409,'conflict','input_return_line_unknown');
        if (x.returned_qty+Number(l.qty)>x.base_qty) return no(409,'conflict','input_return_more_than_taken');
        x.returned_qty+=Number(l.qty);
      }
      return ok({result_id:INTENT});
    }),
    request_yield_approval:(input,scope)=>act(scope===T,()=>request('yield',order(input.work_order_id),input)),
    record_yield:(input,scope)=>act(scope===SS,()=>{
      const o=order(input.work_order_id), s=live(o)??(input.output_lines.every(l=>line(l,'location_id',...(world.lots?['lot_code','expiry_date']:[])))&&input.waste_lines.every(l=>line(l))?null:no(400,'invalid_request'));
      if (s) return s;
      const good=input.output_lines.reduce((a,l)=>a+base(l),0), bad=input.waste_lines.reduce((a,l)=>a+base(l),0);
      const off=bad>0||Object.values(goods).some(g=>inPot(o,g.item_id)!==g.per*good), asked=approved('yield',input);
      if (off&&!asked) return no(409,'held','YIELD_APPROVAL_HELD');
      const sheet=paper(input.sheet_id,'YIELD');
      if (!sheet) return no(409,'conflict','stock_sheet_already_used');
      if (asked) asked.state='USED';
      o.made={yield_id:n('8',world.made),output_qty:String(good),waste_qty:String(bad),made_at:input.actual_at,sheet_no:sheet.sheet_no,lots:input.output_lines.filter(l=>l.lot_code).map(l=>({lot_code:l.lot_code,expiry_date:l.expiry_date}))};
      return ok({result_id:o.made.yield_id});
    }),
    request_work_order_cancellation:(input,scope)=>act(scope===T&&!cook(),()=>request('cancellation',order(input.work_order_id),input)),
    cancel_work_order:({review_id,...said},scope)=>act(scope===T,()=>{
      const x=approved('cancellation',said);
      if (!x||x.review_id!==review_id) return no(409,'held','WORK_ORDER_CANCELLATION_NEEDS_REVIEW');
      x.state='USED'; order(said.work_order_id).cancelled=true;
      return ok({result_id:INTENT});
    }),
    request_yield_reversal_approval:(input,scope)=>act(scope===T&&!cook(),()=>request('reversal',world.orders.find(o=>o.made?.yield_id===input.yield_id),input)),
    reverse_yield:(input,scope)=>act(scope===SS,()=>{
      const x=approved('reversal',input), o=world.orders.find(o=>o.made?.yield_id===input.yield_id);
      if (!x) return no(409,'held','YIELD_REVERSAL_APPROVAL_HELD');
      x.state='USED'; world.used.push(input.sheet_id); o.made=null;
      return ok({result_id:INTENT});
    })};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:{production:{ops:Object.keys(commands),authority:Object.values(commands)}},explore:{ops:{}}}};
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
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','[object','RELEASED','IN_PROGRESS','COMPLETED','CANCELLED','YIELD','INPUT'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'make-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))



    place='/production/PB2'
    order=lambda:page.evaluate('world.orders[0]')
    ready=lambda when='2026-12-24T12:00':page.locator('#ready').fill(when)
    def approve(): page.evaluate("world.asks.at(-1).state='APPROVED'")
    # ------------------------------------------------ what stops an order is said before anything is typed
    go(place,'release_work_order',on=False)
    says('ap.make.off')
    expect(page.locator('.ap-desk input')).to_have_count(0)
    go(place,'release_work_order',on=True,lacks=['WORK_IN_PROGRESS'])
    says('ap.make.noAccount')
    go(place,'release_work_order',lacks=[],recipe=False)
    says('ap.make.noRecipe')
    go(place,'release_work_order',recipe=True,able=False)            # there is one, for a good this business may not make now
    says('ap.make.notHere')
    go(place,'work_orders',able=True)
    says('ap.make.none')

    # ------------------------------------------------ ten kilograms of cake
    tap('ap.make.new')
    tap('ap.make.open')
    warns('ap.choose')
    page.locator('#recipe').select_option(ids['BOM'])
    says('ap.make.good')
    tap('ap.make.open')
    warns('ap.qtyRule')
    page.locator('#plan').fill('১০')
    page.locator('#begin').fill('2026-12-24T09:00')
    look('start')
    page.evaluate("world.drop='release_work_order'")
    tap('ap.make.open')
    warns('ap.desk.unknown')
    tap('ap.make.open')
    says('ap.make.opened')
    first,second=sent('release_work_order')
    assert first==second and first['scope_id']==ids['SS'] and len(page.evaluate('world.orders'))==1,(first,second)
    assert first['input']==dict(site_id=ids['S'],bom_version_id=ids['BOM'],output_item_id=ids['CAKE'],planned_qty='10',planned_start='2026-12-24T03:00:00.000Z'),first
    tap('ap.make.toOrder')
    offers('ap.make.finish',0)                                       # nothing is in it yet
    offers('ap.make.cancel',1)
    look('open')

    # ------------------------------------------------ the materials
    tap('ap.make.take')
    tap('ap.desk.reviewReceipt')
    warns('ap.make.choosePlace')
    page.locator('#place').select_option(ids['SHELF'])
    tap('ap.desk.reviewReceipt')
    warns('ap.desk.sheetRule')
    page.locator('#sheetNo').fill('IN-১')
    tap('ap.desk.reviewReceipt')
    warns('ap.make.nothing')
    tap('ap.make.fill')
    expect(page.locator('#take-0-qty')).to_have_value('৫')
    expect(page.locator('#take-1-qty')).to_have_value('২.৫')
    look('take')
    page.locator('#take-0-qty').fill('6')
    page.locator('#took').fill('2026-12-24T08:00')
    tap('ap.desk.reviewReceipt')
    warns('ap.no.beforeOrder')
    page.locator('#took').fill('2031-12-24T08:00')
    tap('ap.desk.reviewReceipt')
    warns('ap.no.future')
    page.locator('#took').fill('2026-12-24T10:00')
    tap('ap.desk.reviewReceipt')
    look('take-review')
    page.evaluate("world.refuse='stock_negative_not_allowed'")
    tap('ap.make.saveTake')
    warns('ap.no.short')
    page.evaluate("world.refuse=null;world.drop='consume_inputs'")
    tap('ap.make.saveTake')
    warns('ap.desk.unknown')
    # The answer was lost and the figure was changed: the paper says that it was written already, and nothing goes in twice.
    tap('ap.buy.change')
    page.locator('#take-0-qty').fill('7')
    tap('ap.desk.reviewReceipt')
    tap('ap.make.saveTake')
    warns('ap.make.already')
    assert [x['base_qty'] for x in order()['taken']]==[6,2.5],order()
    took=sent('consume_inputs')[1]
    assert took['scope_id']==ids['SS'] and took['input']==dict(work_order_id=order()['id'],actual_at='2026-12-24T04:00:00.000Z',sheet_id=took['input']['sheet_id'],
        lines=[dict(item_id=ids['FLOUR'],uom_id=ids['KG'],qty='6',location_id=ids['SHELF']),dict(item_id=ids['SUGAR'],uom_id=ids['KG'],qty='2.5',location_id=ids['SHELF'])]),took
    assert page.evaluate('world.sheets[0]')['sheet_kind']=='INPUT_USE' and page.evaluate('world.sheets[0]')['sheet_no']=='IN-1'

    # ------------------------------------------------ one kilogram of flour comes back, to where it came from
    go(place,'work_orders')
    page.locator('.ap-order').click()
    offers('ap.make.cancel',0)                                       # materials are in it
    look('taken')
    tap('ap.make.giveBack')
    page.locator('#sheetNo').fill('BK-1')
    page.locator('#back-0-qty').fill('6.5')
    tap('ap.desk.reviewReceipt')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text('৬ ')
    page.locator('#back-0-qty').fill('1')
    page.locator('#gave').fill('2026-12-24T09:30')
    tap('ap.desk.reviewReceipt')
    warns('ap.no.beforeTaken')
    page.locator('#gave').fill('2026-12-24T11:00')
    look('back')
    tap('ap.desk.reviewReceipt')
    tap('ap.make.saveBack')
    says('ap.make.backSaved')
    back=sent('return_inputs')[-1]
    line=order()['taken'][0]
    assert back['input']==dict(work_order_id=order()['id'],issue_ref=line['issue_ref'],actual_at='2026-12-24T05:00:00.000Z',sheet_id=back['input']['sheet_id'],
        lines=[dict(source_line_id=line['source_line_id'],item_id=ids['FLOUR'],uom_id=ids['KG'],qty='1')]),back
    tap('ap.make.toOrder')

    # ------------------------------------------------ ten kilograms came out: by the recipe, so nobody is asked
    tap('ap.make.finish')
    tap('ap.desk.reviewReceipt')
    warns('ap.make.howMuch')
    page.locator('#good').fill('১০')
    tap('ap.desk.reviewReceipt')
    warns('ap.make.choosePlace')
    page.locator('#place').select_option(ids['COOL'])
    tap('ap.desk.reviewReceipt')
    warns('ap.make.lotRule')
    page.locator('#lot').fill('CK 1')
    tap('ap.desk.reviewReceipt')
    warns('ap.make.lotRule')
    page.locator('#lot').fill('CK-১')
    tap('ap.desk.reviewReceipt')
    warns('ap.make.expiryRule')
    page.locator('#expiry').fill('2027-01-05')
    page.locator('#sheetNo').fill('YL-1')
    ready('2026-12-24T09:59')                                        # the materials went in at ten
    tap('ap.desk.reviewReceipt')
    warns('ap.no.beforeOrder')
    ready()
    look('finish')
    tap('ap.desk.reviewReceipt')
    look('finish-review')
    tap('ap.make.saveMade')
    says('ap.make.madeSaved')
    made=sent('record_yield')[-1]
    assert made['scope_id']==ids['SS'] and made['input']==dict(work_order_id=order()['id'],actual_at='2026-12-24T06:00:00.000Z',sheet_id=made['input']['sheet_id'],waste_lines=[],
        output_lines=[dict(item_id=ids['CAKE'],uom_id=ids['KG'],qty='10',location_id=ids['COOL'],lot_code='CK-1',expiry_date='2027-01-05')]),made
    assert not page.evaluate('world.asks')
    tap('ap.make.toOrder')
    says('ap.make.cameOut')
    for key in ('ap.make.take','ap.make.takeMore','ap.make.finish','ap.make.giveBack','ap.make.cancel'): offers(key,0)
    look('made')

    # ------------------------------------------------ the entry was wrong: two people take it back, and the order is open again
    tap('ap.make.undo')
    tap('ap.desk.ask')
    warns('ap.desk.changeReason')
    page.locator('#reason').fill('Weighed with the tray')
    tap('ap.desk.ask')
    warns('ap.desk.sheetRule')                                       # the paper that says it was wrong
    page.locator('#sheetNo').fill('UN-1')
    look('undo')
    tap('ap.desk.ask')
    says('ap.desk.waiting')
    look('undo-asked')
    # The page is left. The request comes back from the server, and the order shows what it waits for.
    go(place,'work_orders')
    says('ap.make.asked')
    look('list')
    page.locator('.ap-cards .ap-order').last.click()
    offers('ap.make.undo',0)
    tap('ap.make.seeAsked')
    approve()
    tap('ap.desk.checkApproval')
    tap('ap.make.undo')
    says('ap.make.undoSaved')
    undone=sent('reverse_yield')[-1]
    assert undone['scope_id']==ids['SS'] and sorted(undone['input'])==['reason','sheet_id','yield_id'],undone
    assert sent('request_yield_reversal_approval')[-1]['scope_id']==ids['T']
    tap('ap.make.toOrder')

    # ------------------------------------------------ nine good and one spoiled: the server says that a second person is needed
    tap('ap.make.finish')
    page.locator('#good').fill('9')
    page.locator('#bad').fill('1')
    page.locator('#place').select_option(ids['COOL'])
    page.locator('#lot').fill('CK-1')
    page.locator('#expiry').fill('2027-01-05')
    page.locator('#sheetNo').fill('YL-2')
    ready()
    tap('ap.desk.reviewReceipt')
    expect(page.locator('#until')).to_have_count(0)                  # the page does not judge it by itself
    tap('ap.make.saveMade')
    says('ap.make.needsTitle')
    expect(page.locator('.ap-desk [role=alert]',has_text=re.compile(r'.'))).to_have_count(0)   # a second person is the next step, not a failure
    offers('ap.make.saveMade',0)
    look('finish-needs')
    page.locator('#until').fill('2026-12-24T09:00')
    tap('ap.desk.ask')
    warns('ap.desk.untilRule')
    page.locator('#until').fill('2031-01-01T10:00')
    tap('ap.desk.ask')
    says('ap.desk.waiting')
    look('finish-asked')
    tried,asked=sent('record_yield')[-1]['input'],sent('request_yield_approval')[-1]
    assert asked['scope_id']==ids['T'] and asked['input']=={**tried,'valid_until':'2031-01-01T04:00:00.000Z'},asked
    go(place,'work_orders',me='cook')
    page.locator('.ap-cards .ap-order').last.click()
    for key in ('ap.make.takeMore','ap.make.finish','ap.make.giveBack'): offers(key,0)     # what was asked may not change under the approval
    offers('ap.make.seeAsked',0)
    tap('ap.back')
    approve()
    tap('ap.again')
    says('ap.desk.askerFinishes')                                    # somebody else's request: it is seen, not opened
    expect(page.locator('.ap-desk-asked .ap-order')).to_have_count(0)
    # An approval whose vote does not count any more holds nothing.
    go(place,'work_orders',me='owner')
    page.evaluate("world.asks.at(-1).lost=true")
    tap('ap.again')
    page.locator('.ap-desk-asked .ap-order').click()
    says('ap.cost.lost')
    tap('ap.back')
    offers('ap.make.finish',1)
    page.evaluate("Object.assign(world.asks.at(-1),{lost:false,state:'SUBMITTED'})")
    go(place,'work_orders')
    page.locator('.ap-desk-asked .ap-order').click()
    approve()
    tap('ap.desk.checkApproval')
    # The goods are worth more now than what was approved: it is said, and the order lets go of that request.
    page.evaluate("Object.assign(world,{refuse:'YIELD_ABOVE_APPROVAL_HELD'});world.asks.at(-1).stale='YIELD_ABOVE_APPROVAL_HELD'")
    tap('ap.make.saveMade')
    warns('ap.no.worthNow')
    offers('ap.make.saveMade',0)
    tap('ap.back')
    offers('ap.make.finish',1)
    # Materials were taken or brought back after the approval: the same, in the words for it.
    page.evaluate("Object.assign(world,{refuse:null});world.asks.at(-1).stale='YIELD_APPROVAL_HELD'")
    tap('ap.back')
    tap('ap.again')
    page.locator('.ap-desk-asked .ap-order').click()
    says('ap.make.potChanged')
    offers('ap.make.saveMade',0)
    look('finish-stale')
    page.evaluate("world.asks.at(-1).stale=null")
    go(place,'work_orders')
    page.locator('.ap-desk-asked .ap-order').click()
    tap('ap.make.saveMade')
    says('ap.make.madeSaved')
    assert sent('record_yield')[-1]['input']==tried,sent('record_yield')[-1]
    assert order()['made']['output_qty']=='9' and order()['made']['waste_qty']=='1'

    # ------------------------------------------------ an order nothing was made of
    go(place,'release_work_order',lots=False)
    page.locator('#recipe').select_option(ids['BOM'])
    page.locator('#plan').fill('4')
    tap('ap.make.open')
    tap('ap.make.toOrder')
    tap('ap.make.cancel')
    page.locator('#reason').fill('The oven is broken')
    look('cancel')
    tap('ap.desk.ask')
    says('ap.desk.waiting')
    approve()
    tap('ap.desk.checkApproval')
    tap('ap.make.cancel')
    says('ap.make.cancelSaved')
    stop=sent('cancel_work_order')[-1]
    assert stop['scope_id']==ids['T'] and stop['input']==dict(work_order_id=order()['id'],reason='The oven is broken',review_id=page.evaluate('world.asks.at(-1).review_id')),stop
    tap('ap.make.toOrder')
    says('ap.make.state.CANCELLED')

    # ------------------------------------------------ who works at the oven opens and cancels nothing; everything was spoiled; a bag; somebody else was faster
    go(place,'work_orders',me='cook')
    offers('ap.make.new',0)
    page.evaluate("world.orders.unshift({id:'c0000009-0000-4000-8000-000000000000',no:9,planned:'50',start:new Date(Date.now()+700).toISOString().replace('Z','456Z'),taken:[],made:null})")
    opened=order()['start']
    tap('ap.again')
    page.locator('.ap-order').first.click()
    offers('ap.make.cancel',0)
    tap('ap.make.take')
    page.locator('#place').select_option(ids['SHELF'])
    page.locator('#sheetNo').fill('IN-9')
    page.locator('#take-0-unit').select_option(ids['BAG'])
    page.locator('#take-0-qty').fill('1')
    tap('ap.desk.reviewReceipt')
    tap('ap.make.saveTake')
    says('ap.make.takeSaved')
    sack=sent('consume_inputs')[-1]['input']
    assert page.evaluate('([a,b])=>Date.parse(a)-Date.parse(b)',[sack['actual_at'],opened])==1,(sack,opened)     # untouched, and never before the order takes an entry: its time is finer than the page's, and its clock may be ahead
    assert sack['lines']==[dict(item_id=ids['FLOUR'],uom_id=ids['BAG'],qty='1',location_id=ids['SHELF'])],sack
    tap('ap.make.toOrder')
    tap('ap.make.finish')
    expect(page.locator('#lot')).to_have_count(0)
    page.locator('#bad').fill('50')
    page.locator('#sheetNo').fill('YL-9')
    page.evaluate("world.lacks=['STOCK_WASTE']")
    tap('ap.back')
    tap('ap.back')
    page.locator('.ap-order').first.click()
    tap('ap.make.finish')
    page.locator('#bad').fill('50')
    tap('ap.desk.reviewReceipt')
    warns('ap.make.noWaste')
    page.evaluate("world.lacks=[]")
    tap('ap.back')
    tap('ap.back')
    page.locator('.ap-order').first.click()
    tap('ap.make.finish')
    page.locator('#bad').fill('50')
    page.locator('#sheetNo').fill('YL-9')
    tap('ap.desk.reviewReceipt')
    says('ap.make.nothingGood')
    page.evaluate("world.refuse='work_order_cancelled'")
    tap('ap.make.saveMade')
    warns('ap.no.makeEnded')
    assert page.evaluate("([a,b])=>Date.parse(a)-Date.parse(b)",[sent('record_yield')[-1]['input']['actual_at'],page.evaluate("world.orders[0].taken[0].actual_at")])>0
    page.evaluate("world.refuse=null")
    tap('ap.make.saveMade')
    says('ap.make.needsOther')                                       # who bakes here may write it, and may not ask at the company
    offers('ap.desk.ask',0)
    look('finish-other')
    go(place,'work_orders',me='owner')
    page.locator('.ap-cards .ap-order').first.click()
    tap('ap.make.finish')
    page.locator('#bad').fill('50')
    page.locator('#sheet').select_option(index=1)                    # the paper was kept, and nothing is written on it yet
    tap('ap.desk.reviewReceipt')
    tap('ap.make.saveMade')
    page.locator('#until').fill('2031-01-01T10:00')
    page.evaluate("world.refuse='yield_needs_no_approval'")
    tap('ap.desk.ask')
    warns('ap.no.makeNoApproval')
    offers('ap.make.saveMade',1)
    page.evaluate("world.refuse=null")

    # ------------------------------------------------ a long list comes in parts
    go(place,'work_orders',me='owner',old=[dict(work_order_id='c0000008-0000-4000-8000-000000000000',work_order_no=77,state='CANCELLED',output_item_id=ids['CAKE'],item_label='Plain cake',base_uom_id=ids['KG'],unit='kg',units=[],planned_qty='3',planned_start='2026-12-20T03:00:00Z',open_from='2026-12-20T03:00:00Z',materials=[],taken=[],made=None)])
    tap('ap.desk.more')
    expect(app).to_contain_text('৭৭')
    offers('ap.desk.more',0)
    page.evaluate("world.old=null")
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',env:{...process.env,PYTHONUTF8:'1'},timeout:300000});
});
