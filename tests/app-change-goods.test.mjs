// Goods that become other goods, or the same goods in another lot, without a recipe (Center H-21.39, C-038): PB3. The browser part runs the real app against a scripted server that
// decides as the engine does: both sides balance, a new lot is not fresher than the old one, and nothing is written before a second person agreed to exactly this entry.
// The engine itself is proven by tests/b05-transform-postgres.mjs, the read and the route by tests/app-transform.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {refusalText} from '../web/app-buying.js';
import {deskOps,deskReady,placeOps,stepOps} from '../web/app-actions.js';
import {MENU,moveSource,taskOps} from '../web/app-main.js';

test('Changing goods is a task of the production place, asking for it is a step inside',()=>{
  const ops=Object.fromEntries(Object.keys(deskOps).map(op=>[op,{kind:'command',outcome:'SUPPORTED',action:'X'}])), tasks=taskOps({ops},MENU.find(x=>x.id==='PB3'));
  for (const op of ['transformations','transform_lot']) assert.ok(tasks.includes(op),op);
  assert.ok(stepOps.includes('request_transform_approval') && !tasks.includes('request_transform_approval'));
  assert.ok(placeOps.includes('transform_lot') && !placeOps.includes('request_transform_approval'),'asked for the company, written at the shop');
  assert.equal(deskReady({ops:{}},'transform_lot'),false,'without the list there is no page');
  assert.deepEqual(['IN','OUT'].map(direction=>moveSource({source:'CHANGED',direction})),['CHANGED.IN','CHANGED.OUT']);
});
test('Every refusal of these commands is said in its own words',()=>{
  for (const [reason,word] of [['transform_quantities_do_not_balance','changeSum'],['transform_output_not_made_here','changeGoods'],['transform_loss_of_other_goods','changeGoods'],['transform_changes_nothing','changeSame'],
    ['transform_makes_goods_younger','changeYoung'],['transform_date_in_future','future'],['transform_method_unknown','changeRule'],['transform_method_not_in_force','changeRule'],['transformation_unknown','changed'],['TRANSFORM_UNITS_HELD','changeUnits'],
    ['TRANSFORM_APPROVAL_HELD','approval'],['TRANSFORM_ABOVE_APPROVAL_HELD','worthNow'],['TRANSFORM_VALUATION_HELD','method'],['TRANSFORM_VALUATION_AMBIGUOUS','method'],['TRANSFORM_TRACE_TOO_LARGE_HELD','changeBig'],['TRANSFORM_ZERO_VALUE_HELD','rounding'],
    ['transform_business_not_of_entity','place'],['made_lot_of_itself','makeLotSelf'],['made_lot_required','lotNeeded'],['stock_only_expired_left','expiredLeft'],['stock_negative_not_allowed','short'],['PRODUCTION_CAPABILITY_HELD','recipeOff']])
    assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('Milk becomes curd, a lot is divided, and nothing is written before a second person agreed',()=>{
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
  const [T,E,B,S,SS,KG,PCS,RULE]=[1,2,3,4,5,6,7,8].map(u), id=x=>'a'+String(x).repeat(7)+'-0000-4000-8000-000000000000', n=(p,i)=>p+String(i).padStart(7,'0')+'-0000-4000-8000-000000000000';
  const [MILK,CURD,MIX,FLOUR,TIN,SHELF,COOL,INTENT]=[0,1,2,3,4,5,6,7].map(id);
  Object.assign(window,{ids:{T,E,B,S,SS,KG,PCS,RULE,MILK,CURD,MIX,FLOUR,TIN,SHELF,COOL,INTENT},sent:[],asked:[],
    world:{me:'owner',sheets:[],used:[],changes:[],asks:[],made:0,drop:null,refuse:null,on:true,rule:true,lacks:[],full:true,places:2,old:null}});
  const at='2026-12-24T04:00:00Z',ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:INTENT,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const flat=x=>JSON.stringify(x,(k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort()):v), same=(a,b)=>flat(a)===flat(b);
  const good=(item_id,item_label,more={},unit='kg')=>({item_id,item_label,base_uom_id:unit==='kg'?KG:PCS,unit,precision:3,units:[{uom_id:unit==='kg'?KG:PCS,unit}],can_make:false,by_lot:false,expiry_required:false,...more}), lot={by_lot:true,expiry_required:true};
  const goods=[good(CURD,'Plain curd',{...lot,can_make:true}),good(MIX,'Semolina mix',{can_make:true}),good(FLOUR,'Wheat flour'),good(MILK,'Whole milk',lot),good(TIN,'Empty tin',{},'pcs')], of=x=>goods.find(g=>g.item_id===x);
  // Two kilograms of the milk are over since the 20th, and stay where they are.
  const shelves=()=>world.full?[{location_id:SHELF,item_id:MILK,quantity:'12',lots:[{lot_code:'MC-1',expiry_date:'2026-12-20',quantity:'2'},{lot_code:'MC-2',expiry_date:'2026-12-24',quantity:'6'},{lot_code:'MC-3',expiry_date:'2026-12-30',quantity:'4'}]},
    {location_id:SHELF,item_id:FLOUR,quantity:'40',lots:[]},{location_id:SHELF,item_id:TIN,quantity:'8',lots:[]},{location_id:COOL,item_id:FLOUR,quantity:'5',lots:[]}]:[{location_id:SHELF,item_id:MILK,quantity:'2',lots:[{lot_code:'MC-1',expiry_date:'2026-12-20',quantity:'2'}]}];
  const boss=()=>world.me==='owner', clerk=()=>world.me==='clerk', reads=['method_definitions','hierarchy','status','my_authority','items','units','parties','transformations','item_settings','grant_places','my_requests','reviews'];
  const commands={open_stock_sheet:'OpenEvidenceIntent',register_stock_sheet:'RegisterStockSheetEvidence',request_transform_approval:'TransformLot',transform_lot:'TransformLot'};
  const sum=list=>list.reduce((a,l)=>a+Math.round(Number(l.qty)*1000),0);
  // What the engine refuses, in its order: a line that is not whole, goods this business does not make, sides that do not match, goods made fresher.
  const refusal=x=>{
    const line=(l,...more)=>Object.keys(l).sort().join()===['item_id','qty','uom_id',...more].sort().join()&&typeof l.qty==='string'&&Number(l.qty)>0&&l.uom_id===of(l.item_id).base_uom_id, went=x.input_lines.map(l=>l.item_id);
    if (Object.keys(x).sort().join()!=='actual_at,input_lines,loss_lines,method_version_id,output_lines,sheet_id'||x.method_version_id!==RULE||!x.input_lines.every(l=>line(l,'location_id'))||!x.loss_lines.every(l=>line(l))
      ||!x.output_lines.every(l=>line(l,'location_id',...(of(l.item_id).by_lot?['lot_code','expiry_date']:[])))) return no(400,'invalid_request');
    if (x.output_lines.some(l=>went.includes(l.item_id)&&!of(l.item_id).by_lot)) return no(409,'conflict','transform_changes_nothing');
    if (x.output_lines.some(l=>!went.includes(l.item_id)&&!of(l.item_id).can_make)) return no(409,'conflict','transform_output_not_made_here');
    if (sum(x.input_lines)!==sum(x.output_lines)+sum(x.loss_lines)) return no(409,'conflict','transform_quantities_do_not_balance');
    if (x.output_lines.some(l=>l.item_id===MILK&&went.includes(MILK)&&l.expiry_date>'2026-12-24')) return no(409,'conflict','transform_makes_goods_younger');
    return null;
  };
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},{kind:'SITE',id:S,parent_id:B,label:'Factory WH-1',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:SS,scope_kind:'SITE',label:'Factory WH-1',entity_id:E,business_id:B,site_id:S}]}),
    transformations:(input,scope)=>scope===T&&clerk()?no(403,'forbidden'):input.site_id!==S||![T,SS].includes(scope)?no(422,'invalid','site_unknown'):input.after_transformation_id?{changes:world.old,next_after:null}:{as_of:at,business_id:B,site_id:S,
      may:{ask:boss(),change:boss()},switch_on:world.on,missing_roles:world.lacks,method:world.rule?{method_version_id:RULE,version_key:'TransformLot/1'}:null,
      places:[{location_id:SHELF,location_code:'SHELF-1',site_id:S,site_label:'Factory WH-1'},{location_id:COOL,location_code:'COOL-1',site_id:S,site_label:'Factory WH-1'}].slice(0,world.places),goods,more_goods:false,shelves:scope===T?shelves():null,
      changes:world.changes,next_after:world.old?n('c',1):null,sheets:world.sheets.filter(x=>!world.used.includes(x.sheet_id)),more_sheets:false,
      requests:world.asks.filter(x=>['SUBMITTED','APPROVED'].includes(x.state)).map(x=>({request_id:x.request_id,action_key:'TransformLot',state:x.state,mine:boss(),asked_at:at,valid_until:x.valid_until,can_finish:boss()&&x.state==='APPROVED'&&!x.stale,stale:x.stale??null,
        site_id:S,site_label:'Factory WH-1',change:x.said}))},
    method_definitions:input=>input.action_key!=='TransformLot'||!world.starts?no(403,'forbidden'):{rows:[{kind:'SCHEMA',state:'RECONCILED',version_key:'TransformLot/1',schema_version:'c10.transform-method/1'},
      {kind:'DEFINITION',state:world.starts,valid_from:'2026-12-24T04:01:00Z',valid_to:null}]},
    open_stock_sheet:({expires_at,...said},scope)=>scope===SS?(world.intent=said,ok({intent_id:INTENT})):no(403,'forbidden'),
    register_stock_sheet:({intent_id,captured_at,...said},scope)=>scope!==SS?no(403,'forbidden'):!same(said,world.intent)?no(422,'invalid','evidence_intent_digest_mismatch'):(
      world.sheets.unshift({sheet_id:n('e',++world.made),site_id:S,site_label:'Factory WH-1',registered_at:at,...said}),ok({artifact_id:n('e',world.made)})),
    request_transform_approval:({valid_until,...said},scope)=>{
      if (scope!==T||!boss()) return no(403,'forbidden');
      if (world.refuse) return no(409,'conflict',world.refuse);
      const bad=refusal(said);
      if (bad) return bad;
      world.asks.push({request_id:n('b',world.asks.length+1),said,valid_until,state:'SUBMITTED'});
      return ok({approval_request_id:world.asks.at(-1).request_id});
    },
    transform_lot:(input,scope)=>{
      if (scope!==SS||!boss()) return no(403,'forbidden');
      const bad=refusal(input), asked=world.asks.find(x=>x.state==='APPROVED'&&same(x.said,input));
      if (bad) return bad;
      if (!asked) return no(409,'held','TRANSFORM_APPROVAL_HELD');
      asked.state='USED'; world.used.push(input.sheet_id);
      const line=l=>({item_id:l.item_id,item_label:of(l.item_id).item_label,location_code:l.location_id===COOL?'COOL-1':'SHELF-1',lot_code:l.lot_code??null,expiry_date:l.expiry_date??null,base_qty:l.qty});
      world.changes.unshift({transformation_id:n('c',world.changes.length+1),sheet_no:world.sheets.find(x=>x.sheet_id===input.sheet_id).sheet_no,actual_at:input.actual_at,recorded_at:at,site_id:S,site_label:'Factory WH-1',unit:'kg',
        input_qty:String(sum(input.input_lines)/1000),output_qty:String(sum(input.output_lines)/1000),loss_qty:String(sum(input.loss_lines)/1000),inputs:input.input_lines.map(line).map(l=>l.item_id===MILK?{...l,lot_code:'MC-2'}:l),outputs:input.output_lines.map(line),losses:input.loss_lines.map(line)});
      return ok({result_id:n('c',world.changes.length)});
    }};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:{transformations:{ops:['request_transform_approval','transform_lot'],authority:['TransformLot']}},explore:{ops:{}}}};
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
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','[object','SUBMITTED','APPROVED','TRANSFORM','CHANGED'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'change-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))



    place='/production/PB3'
    def approve(): page.evaluate("world.asks.at(-1).state='APPROVED'")
    alert=page.locator('.ap-desk [role=alert]')
    told=page.locator('.ap-desk-total')
    review=lambda:tap('ap.desk.reviewReceipt')
    pick=lambda name,value:page.locator('#'+name).select_option(value)
    fill=lambda name,value:page.locator('#'+name).fill(value)
    names=lambda name:page.locator('#'+name+' option').all_inner_texts()[1:]

    # ------------------------------------------------ what is missing is said before anything is typed
    for change,word in [(dict(on=False),'ap.make.off'),(dict(on=True,lacks=['WORK_IN_PROGRESS']),'ap.make.noAccount'),(dict(lacks=['INVENTORY']),'ap.no.account'),(dict(lacks=[],rule=False),'ap.change.noRule'),(dict(rule=True,full=False),'ap.change.empty')]:
        go(place,'transform_lot',**change)
        says(word)
        expect(page.locator('.ap-desk input')).to_have_count(0)
        offers('ap.change.new',0)
    # Started, and not in force for another minute: nobody has to do anything, and nobody is sent back to the steps.
    go(place,'transformations',rule=False,starts='FUTURE')
    says('ap.home.startsSelf'); expect(page.locator('.ap-desk')).to_contain_text('১০:০১')
    expect(page.locator('.ap-desk')).not_to_contain_text(w('ap.change.noRule')); offers('ap.change.new',0)
    expect(page.locator('.ap-desk a[href*="method_definitions"]')).to_have_count(0)
    look('starts')
    go(place,'transformations',starts=None)
    says('ap.change.noRule'); expect(page.locator('.ap-desk a[href*="method_definitions"]')).to_have_count(1)
    go(place,'transformations',rule=True,full=True)
    says('ap.change.none')
    look('empty')

    # ------------------------------------------------ ten kilograms of milk: nine of curd, one lost
    tap('ap.change.new')
    assert names('in-0-item')==['Whole milk · SHELF-১','Wheat flour · SHELF-১','Empty tin · SHELF-১','Wheat flour · COOL-১'],names('in-0-item')
    expect(page.locator('#out-0-item')).to_have_count(0)               # nothing comes out of nothing
    pick('in-0-item',ids['SHELF']+'/'+ids['MILK'])
    expect(app).to_contain_text(w('ap.change.left').replace('{n}','১০ কেজি'))          # the two kilograms that are over are not counted
    assert names('out-0-item')==['Plain curd','Semolina mix','Whole milk'],names('out-0-item')
    review()
    warns('ap.choose')
    pick('out-0-item',ids['CURD'])
    pick('out-0-place',ids['COOL'])
    review()
    warns('ap.qtyRule')
    fill('in-0-qty','১১')
    fill('out-0-qty','9')
    expect(told).to_have_text(w('ap.change.missing').replace('{n}','২ কেজি'))
    review()
    expect(alert).to_contain_text(w('ap.change.notThere').replace('{item}','Whole milk').replace('{n}','১০ কেজি'))
    fill('in-0-qty','8')
    expect(told).to_have_text(w('ap.change.tooMuch').replace('{n}','১ কেজি'))
    review()
    expect(alert).to_contain_text(w('ap.change.tooMuch').replace('{n}','১ কেজি'))
    fill('in-0-qty','১০')
    review()
    expect(alert).to_contain_text(w('ap.change.missing').replace('{n}','১ কেজি'))
    fill('lost-0','1')
    expect(told).to_have_text(w('ap.change.even'))
    review()
    warns('ap.make.lotRule')
    fill('out-0-lot','CU-১')
    review()
    warns('ap.make.expiryRule')
    fill('out-0-expiry','2027-01-05')
    review()
    warns('ap.desk.sheetRule')
    fill('sheetNo','CH-১')
    fill('changed','2031-12-24T08:00')
    review()
    warns('ap.no.future')
    fill('changed','2026-12-24T09:00')
    look('write')
    review()
    for text in ('Whole milk','১০ কেজি','Plain curd','৯ কেজি','১ কেজি','CU-১','COOL-১','CH-১'): expect(app).to_contain_text(text)
    says('ap.change.needsWhy')
    offers('ap.change.save',0)
    fill('until','2026-12-25T10:00')
    look('review')
    # A lost answer: the same request goes out again, and the paper is kept once.
    page.evaluate("world.drop='request_transform_approval'")
    tap('ap.desk.ask')
    warns('ap.desk.unknown')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    offers('ap.change.save',0)
    first,second=sent('request_transform_approval')
    assert first==second and first['scope_id']==ids['T'] and len(page.evaluate('world.asks'))==1 and len(page.evaluate('world.sheets'))==1,(first,second)
    kg=lambda item,qty,**more:dict(item_id=ids[item],uom_id=ids['KG'],qty=qty,**more)
    entry=dict(method_version_id=ids['RULE'],input_lines=[kg('MILK','10',location_id=ids['SHELF'])],output_lines=[kg('CURD','9',location_id=ids['COOL'],lot_code='CU-1',expiry_date='2027-01-05')],loss_lines=[kg('MILK','1')],
        actual_at='2026-12-24T03:00:00.000Z',sheet_id=page.evaluate('world.sheets[0].sheet_id'))
    assert first['input']=={**entry,'valid_until':'2026-12-25T04:00:00.000Z'},first
    assert page.evaluate('world.sheets[0]')['sheet_kind']=='TRANSFORM' and page.evaluate('world.sheets[0]')['sheet_no']=='CH-1'
    look('asked')
    # Opened again by its own name: what was asked is seen first, and no empty form that would ask for it twice.
    go(place,'transform_lot')
    expect(page.locator('.ap-desk-asked .ap-order')).to_have_count(1)
    expect(page.locator('#in-0-item')).to_have_count(0)
    offers('ap.change.new',1)

    # ------------------------------------------------ another person agreed: exactly this is written, once, at the shop
    approve()
    go(place,'transformations')
    page.locator('.ap-desk-asked .ap-order').click()
    offers('ap.change.save',1)
    assert page.locator('.ap-desk .ap-buy-send').count()==1
    page.evaluate("world.drop='transform_lot'")
    tap('ap.change.save')
    warns('ap.desk.unknown')
    tap('ap.change.save')
    says('ap.change.saved')
    first,second=sent('transform_lot')
    assert first==second and first['scope_id']==ids['SS'] and first['input']==entry and len(page.evaluate('world.changes'))==1,(first,second)
    tap('ap.change.toList')
    expect(app).to_contain_text('Whole milk → Plain curd')
    page.locator('.ap-more summary').click()
    for text in ('MC-২','CU-১'): expect(app).to_contain_text(text)
    look('list')

    # ------------------------------------------------ one lot becomes two: never fresher than it was. A second kind of goods goes in, and what is kept in another unit is not offered
    tap('ap.change.new')
    pick('in-0-item',ids['SHELF']+'/'+ids['MILK'])
    fill('in-0-qty','4')
    pick('out-0-item',ids['MILK'])
    expect(page.locator('#out-0-expiry')).to_have_value('2026-12-24')     # the day of the oldest milk that can leave: today is its last, so it still can
    fill('out-0-qty','2.5')
    tap('ap.change.moreOut')
    pick('out-1-item',ids['MILK'])
    fill('out-1-qty','1.5')
    for i in '01':
        pick('out-'+i+'-place',ids['SHELF'])
        fill('out-'+i+'-lot','MD-'+i)
    fill('out-1-expiry','2026-12-25')
    fill('sheetNo','CH-2')
    review()
    expect(alert).to_contain_text(re.sub(r'\{day\}','২৪ ডিসেম্বর, ২০২৬',w('ap.change.notLater')))
    fill('out-1-expiry','2026-12-24')
    tap('ap.change.moreIn')
    assert names('in-1-item')==['Wheat flour · SHELF-১','Wheat flour · COOL-১'],names('in-1-item')
    pick('in-1-item',ids['COOL']+'/'+ids['FLOUR'])
    assert names('out-0-item')==['Plain curd','Semolina mix','Whole milk'],names('out-0-item')     # flour is not kept by lot: it cannot come out as flour
    expect(page.locator('#lost-1')).to_have_count(1)
    look('two')
    page.get_by_role('button',name=w('ap.removeItem')+' · '+w('ap.change.in')+' ২').click()
    review()
    page.evaluate("world.refuse='stock_only_expired_left'")
    tap('ap.desk.ask')
    warns('ap.no.expiredLeft')
    page.evaluate("world.refuse=null")
    fill('until','2020-01-01T10:00')
    tap('ap.desk.ask')
    warns('ap.desk.untilRule')
    fill('until','2026-12-25T10:00')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    last=sent('request_transform_approval')[-1]['input']
    assert [(l['qty'],l['lot_code'],l['expiry_date']) for l in last['output_lines']]==[('2.5','MD-0','2026-12-24'),('1.5','MD-1','2026-12-24')] and last['loss_lines']==[] and len(last['input_lines'])==1,last

    # ------------------------------------------------ approved, and of no use any more: the page says why, and offers nothing to press
    approve()
    for stale,word in [('TRANSFORM_APPROVAL_HELD','ap.change.worthChanged'),('stock_negative_not_allowed','ap.no.short'),('TRANSFORM_ABOVE_APPROVAL_HELD','ap.no.worthNow')]:
        page.evaluate("x=>{world.asks.at(-1).stale=x}",stale)
        go(place,'transformations')
        expect(page.locator('.ap-desk-asked')).to_contain_text(w('ap.change.newLot').replace('{item}','Whole milk'))
        page.locator('.ap-desk-asked .ap-order').click()
        says(word)
        offers('ap.change.save',0)
    look('stale')

    # ------------------------------------------------ goods of which nothing here may come: said, with no form for it
    go(place,'transform_lot',places=1)
    tap('ap.change.new')      # an older request is still in the list
    pick('in-0-item',ids['SHELF']+'/'+ids['TIN'])
    expect(app).to_contain_text(w('ap.change.nothingFits').split('{unit}')[1])
    expect(page.locator('.ap-desk a[href*="/items/B07/f/item_settings"]')).to_have_count(1)     # the page where it is allowed
    expect(page.locator('#sheetNo')).to_have_count(0)
    pick('in-0-item',ids['SHELF']+'/'+ids['FLOUR'])
    expect(page.locator('#out-0-place')).to_have_count(0)                # one place: nothing to choose
    pick('out-0-item',ids['MIX'])
    expect(page.locator('#out-0-lot')).to_have_count(0)

    # ------------------------------------------------ who may only see it, and who hands in the paper
    go(place,'transformations',me='cook',places=2)
    says('ap.change.notYours')
    offers('ap.change.new',0)
    go(place,'transformations',me='clerk')
    offers('ap.change.new',0)
    expect(app).not_to_contain_text('Wheat flour')                       # the shelves are not told
    tap('ap.desk.saveSheet')
    warns('ap.desk.sheetRule')
    fill('sheetNo','CH-৯')
    tap('ap.desk.saveSheet')
    says('ap.change.paperSaved')
    assert page.evaluate('world.sheets[0]')['sheet_no']=='CH-9' and all(x['scope_id']==ids['SS'] for x in sent('register_stock_sheet'))
    look('clerk')
    go(place,'transform_lot',me='owner')
    tap('ap.change.new')
    pick('in-0-item',ids['SHELF']+'/'+ids['FLOUR'])
    page.locator('#sheet').select_option(index=1)                        # it waits for whoever writes the entry
    expect(page.locator('#sheet')).to_contain_text('CH-৯')
    expect(page.locator('#sheet')).not_to_contain_text('CH-২')           # that one is asked with

    # ------------------------------------------------ a long list comes in parts
    go(place,'transformations',old=[{**page.evaluate('world.changes[0]'),'transformation_id':'c0000099-0000-4000-8000-000000000000','sheet_no':'CH-77'}])
    tap('ap.desk.more')
    expect(app).to_contain_text('CH-৭৭')
    offers('ap.desk.more',0)
    # ------------------------------------------------ where colours are mixed the same task opens the same page
    go('/packs/PP1','transform_lot')
    tap('ap.change.new')
    expect(page.locator('#in-0-item')).to_be_visible()
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',env:{...process.env,PYTHONUTF8:'1'},timeout:300000});
});
