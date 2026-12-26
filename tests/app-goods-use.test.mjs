// What a business does with an item (Center K-200, C-311): asked in the words of a shop, sent as the settings the engine keeps.
// The browser part runs the real app against a scripted server that answers in the shape of the real read and refuses what the engine refuses.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {refusalText} from '../web/app-buying.js';
import {deskReady,placeOps,stepOps} from '../web/app-actions.js';
import {MENU,screenOps} from '../web/app-main.js';

test('The page stands under the items, and setting one is a step inside it',()=>{
  const ops={item_settings:{kind:'read',outcome:'SUPPORTED'}};
  for (const id of ['B06','B07']) assert.ok(screenOps({ops},MENU.find(x=>x.id===id)).includes('item_settings'),id);
  for (const op of ['set_item_settings','set_item_aside']) assert.ok(stepOps.includes(op) && placeOps.includes(op),op);
  assert.equal(deskReady({ops:{}},'item_settings'),false);
  assert.equal(deskReady({ops},'item_settings'),true);
  for (const [reason,word] of [['MANUFACTURE_CAPABILITY_HELD','recipeOff'],['CLASS_CHANGE_HELD','goodsFixed'],['TRACKING_CHANGE_HELD','goodsFixed'],['item_profile_unit_without_conversion','goodsUnit'],
    ['item_profile_revision_conflict','changed'],['effective_time_not_after_previous_revision','time']]) assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('A shop says what it does with an item, changes it, and stops using it',()=>{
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
  const [T,E,B,BS,FLOUR,BREAD,OVEN,REQ,KG]=[1,2,3,4,5,6,7,8,9].map(u), BAG=u('a'), PC=u('b'), HELP=u('c'), CARTON=u('e'), at=()=>new Date().toISOString();
  Object.assign(window,{ids:{T,E,B,BS,FLOUR,BREAD,OVEN,REQ,KG,BAG,PC,HELP,CARTON},sent:[],asked:[],world:{may:true,makes:false,moved:[],refuse:null,all:{}}});
  const list=[[BREAD,'Bread','GOODS',PC],[CARTON,'Carton','GOODS',PC],[FLOUR,'Flour','GOODS',KG],[HELP,'Home delivery','SERVICE',PC],[OVEN,'Oven','GOODS',PC]], units={[FLOUR]:[{uom_id:KG,unit:'kg',precision:3},{uom_id:BAG,unit:'bag',precision:0}]};
  const row=([item_id,item_label,item_kind,base_uom_id])=>{
    const all=world.all[item_id] ?? [], last=all.at(-1), live=all.filter(x=>Date.parse(x.effective_from)<=Date.now()).at(-1) ?? null;
    return {item_id,item_label,item_kind,base_uom_id,units:units[item_id] ?? [{uom_id:PC,unit:'pc',precision:0}],revision:all.length,starts_after:last?.effective_from ?? null,now:live,next:last && last!==live ? last : null,
      fixed:!last ? [] : ['accounting_class','can_stock',...(world.moved.includes(item_id) ? ['tracking_mode','stock_cost_per_site'] : [])]};
  };
  const no=(status,reason)=>({status,body:{code:status===422?'refused_invalid':'held',reason}});
  const put=(q,scope,state)=>{
    if (scope!==BS || !world.may) return {status:403,body:{code:'forbidden'}};
    const all=world.all[q.item_id] ??= [], last=all.at(-1), {business_id,item_id,expected_revision,effective_from,...rest}=q, starts=Date.parse(effective_from);
    if (world.refuse) return no(409,world.refuse);
    if (business_id!==B || expected_revision!==all.length) return no(422,'item_profile_revision_conflict');
    if (starts<Date.now()-(last ? 0 : 5000)) return no(422,'effective_time_not_live');
    if (last && starts<=Date.parse(last.effective_from)) return no(422,'effective_time_not_after_previous_revision');
    if (state==='ACTIVE') {
      const has=x=>rest.roles.includes(x);
      if (!rest.roles.length || rest.can_stock!==(rest.accounting_class==='INVENTORY') || rest.accounting_class==='ASSET' && !has('EQUIPMENT') || rest.can_sell && !has('SELLABLE') || rest.can_manufacture && !has('SELLABLE') && !has('RAW_MATERIAL')
        || (rest.can_rent || rest.can_maintain) && !has('EQUIPMENT') || rest.tracking_mode==='LOT' && !rest.can_stock || rest.expiry_required && rest.tracking_mode!=='LOT' || rest.stock_cost_per_site && !rest.can_stock) return no(422,'item_profile_request_invalid');
      if (rest.can_manufacture && !world.makes) return no(409,'MANUFACTURE_CAPABILITY_HELD');
      if (last && last.accounting_class!==rest.accounting_class) return no(409,'CLASS_CHANGE_HELD');
    }
    all.push({...(state==='ACTIVE' ? rest : last),revision:all.length+1,state,effective_from,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false});
    return {status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REQ,profile_id:REQ,revision:all.length,state}}};
  };
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:BS,scope_kind:'BUSINESS',label:'Bakery',entity_id:E,business_id:B}]}),
    item_settings:({business_id,item_id},scope)=>scope!==BS||business_id!==B?{status:403,body:{code:'forbidden'}}:{as_of:at(),businesses:[{business_id:B,business_label:'Bakery',makes_goods:world.makes}],
      business:{business_id:B,item_id:item_id ?? null,can_set:world.may,items:list.filter(x=>!item_id || x[0]===item_id).map(row),more_items:false,versions:item_id ? [...(world.all[item_id] ?? [])].reverse() : null}},
    set_item_settings:(q,scope)=>put(q,scope,'ACTIVE'),set_item_aside:(q,scope)=>put(q,scope,'SUSPENDED')};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }
  if (world.many) for (let n=0;n<30;n++) list.push([u('d').slice(0,-2)+String(n+10),'Zz '+n,'GOODS',PC]);
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    const command={kind:'command',outcome:'SUPPORTED',action:'SetBusinessItemProfile'};
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(['hierarchy','status','my_authority','grant_places','item_settings'].map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),set_item_settings:command,set_item_aside:command},
      screens:{item_settings:{ops:['set_item_settings','set_item_aside'],authority:['SetBusinessItemProfile']}},explore:{ops:{}}}};
    if (idempotency_key) sent.push({op,input,scope_id}); else asked.push({op,input,scope_id});
    const answer=answers[op]?.(input??{},scope_id) ?? {rows:[]};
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
    tap=lambda key:page.get_by_role('button',name=w(key),exact=True).click()
    says=lambda key:expect(app).to_contain_text(w(key))
    warns=lambda key:expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w(key))
    row=lambda text:page.locator('.ap-report-row',has_text=text)
    def go(op):
        world,done=page.evaluate('[world,sent]')
        page.goto('https://screen.invalid/#/b/'+page.evaluate('ids.B')+'/items/B07')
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
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','ASSET','EXPENSE','INVENTORY','BULK','SELLABLE','[object'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'goods-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))

    sent=lambda op:[x for x in page.evaluate('sent') if x['op']==op]
    use=lambda name:page.locator('#use-'+name)
    pick=lambda name,value:page.locator('#'+name).select_option(value)
    def open_(name): row(name).get_by_role('button').click()

    # The list says what each item is for, and which nobody has said anything about.
    go('item_settings')
    expect(page.locator('.ap-report-row')).to_have_count(5)
    expect(row('Flour')).to_contain_text(w('ap.goods.unsaid'))
    expect(page.locator('#find')).to_have_count(0)                  # five items need no search
    look('list')

    # Flour: bought by the bag, used in making. Nothing is guessed for the person, and what is missing is asked for.
    open_('Flour')
    expect(page.locator('#bought')).to_have_count(0)
    expect(page.locator('#kept')).to_have_count(0)
    tap('ap.desk.save')
    warns('ap.goods.pickAll')
    pick('what','INVENTORY')
    use('buy').check()
    pick('bought',ids['BAG'])
    tap('ap.desk.save')
    warns('ap.goods.pickAll')
    pick('kept','EXPIRY')
    expect(page.locator('#cost')).to_have_value('costSite')         # the engine's own default, there to be changed
    pick('cost','costAll')
    tap('ap.desk.save')
    warns('ap.goods.pickUse')
    assert not sent('set_item_settings')
    use('used').check()
    # Making is off for this business: the box cannot be ticked, and the page leads to where it is turned on.
    expect(use('make')).to_be_disabled()
    says('ap.goods.makeOff')
    expect(page.locator('#app a[href*="/B58"]')).to_have_count(1)
    look('form')
    expect(use('buy')).to_be_checked()
    page.evaluate("world.refuse='TRACKING_MODE_HELD'")
    tap('ap.desk.save')
    page.evaluate('world.refuse=null')
    expect(page.locator('#bought')).to_have_value(ids['BAG'])       # a refusal keeps every answer
    tap('ap.desk.save')
    expect(app).to_contain_text(w('ap.goods.saved').replace('{name}','Flour'))
    q=sent('set_item_settings')[-1]
    starts=q['input'].pop('effective_from')
    assert q==dict(op='set_item_settings',scope_id=ids['BS'],input=dict(business_id=ids['B'],item_id=ids['FLOUR'],expected_revision=0,roles=['RAW_MATERIAL'],can_buy=True,can_sell=False,can_stock=True,can_manufacture=False,can_rent=False,can_maintain=False,
        accounting_class='INVENTORY',tracking_mode='LOT',expiry_required=True,stock_cost_per_site=False,stock_uom_id=ids['KG'],purchase_uom_id=ids['BAG'],sales_uom_id=ids['KG'])),q
    expect(row('Flour')).to_contain_text(w('ap.goods.buy')+' · '+w('ap.goods.used'))

    # Bread is made here once making is on. It is sold in the only unit it has, so no unit is asked.
    page.evaluate('world.makes=true')
    go('item_settings')
    open_('Bread')
    pick('what','INVENTORY')
    use('sell').check()
    use('make').check()
    expect(page.locator('#sold')).to_have_count(0)
    pick('kept','BULK')
    tap('ap.desk.save')
    expect(row('Bread')).to_contain_text(w('ap.goods.make'))
    q=sent('set_item_settings')[-1]['input']
    assert (q['roles'],q['can_manufacture'],q['can_buy'],q['stock_cost_per_site'],q['tracking_mode'],q['expiry_required'])==(['SELLABLE'],True,False,True,'BULK',False),q

    # An oven is no stock: nothing about lots or averages is asked, and it can be looked after.
    open_('Oven')
    expect(use('maintain')).to_have_count(0)
    pick('what','ASSET')
    expect(page.locator('#kept')).to_have_count(0)
    use('buy').check()
    use('maintain').check()
    tap('ap.desk.save')
    expect(row('Oven')).to_contain_text(w('ap.goods.maintain'))
    q=sent('set_item_settings')[-1]['input']
    assert (q['roles'],q['can_stock'],q['stock_cost_per_site'],q['can_maintain'],q['accounting_class'])==(['EQUIPMENT'],False,False,True,'ASSET'),q
    # A service is never goods: the page does not ask what it is.
    open_('Home delivery')
    says('ap.goods.service')
    expect(page.locator('#what')).to_have_count(0)
    expect(use('make')).to_have_count(0)
    use('sell').check()
    tap('ap.desk.save')
    expect(row('Home delivery')).to_contain_text(w('ap.goods.sell'))
    q=sent('set_item_settings')[-1]['input']
    assert (q['roles'],q['accounting_class'],q['can_stock'])==(['SELLABLE'],'EXPENSE',False),q

    # A carton: somebody first takes it for equipment, then for stock, then says it is used up at once. What was ticked for the first two does not go along.
    open_('Carton')
    pick('what','ASSET')
    use('maintain').check()
    use('rent').check()
    pick('what','INVENTORY')
    pick('kept','EXPIRY')
    pick('what','EXPENSE')
    use('pack').check()
    tap('ap.desk.save')
    expect(row('Carton')).to_contain_text(w('ap.goods.pack'))
    q=sent('set_item_settings')[-1]['input']
    assert (q['roles'],q['can_rent'],q['can_maintain'],q['tracking_mode'],q['expiry_required'],q['stock_cost_per_site'])==(['PACKAGING'],False,False,'BULK',False,False),q
    # Set elsewhere as one that may be sold but is not at the moment: the page has no box for that, and does not drop it.
    page.evaluate("world.all[ids.CARTON][0].roles=['SELLABLE','PACKAGING']")
    page.wait_for_timeout(50)
    open_('Carton')
    use('buy').check()
    tap('ap.desk.save')
    expect(row('Carton')).to_contain_text(w('ap.goods.buy'))
    assert sent('set_item_settings')[-1]['input']['roles']==['SELLABLE','PACKAGING']

    # A change begins with what counts now and starts after it. What cannot be changed any more is told, not asked.
    page.evaluate('world.moved=[ids.FLOUR]')
    go('item_settings')
    open_('Flour')
    for gone in ('#what','#kept','#cost'): expect(page.locator(gone)).to_have_count(0)
    says('ap.goods.EXPIRY')
    says('ap.goods.costAll')
    expect(use('buy')).to_be_checked()
    expect(page.locator('#bought')).to_have_value(ids['BAG'])
    use('sell').check()
    page.locator('#from').fill('2020-01-01T10:00')
    tap('ap.desk.save')
    warns('ap.desk.fromRule')
    page.locator('#from').fill('2035-01-01T10:00')
    look('change')
    tap('ap.desk.save')
    expect(app).to_contain_text(w('ap.goods.saved').replace('{name}','Flour'))
    q=sent('set_item_settings')[-1]['input']
    assert (q['expected_revision'],q['effective_from'],q['tracking_mode'],q['expiry_required'],q['purchase_uom_id'],q['roles'])==(1,'2035-01-01T04:00:00.000Z','LOT',True,ids['BAG'],['RAW_MATERIAL','SELLABLE']),q
    expect(row('Flour')).to_contain_text('২০৩৫')
    # While that waits, nothing can start before it.
    open_('Flour')
    says('ap.goods.nextSet')
    expect(use('sell')).to_be_checked()
    count=len(sent('set_item_settings'))
    for early in ('','2034-01-01T10:00'):
        page.locator('#from').fill(early)
        tap('ap.desk.save')
        warns('ap.goods.nextSet')
    assert len(sent('set_item_settings'))==count
    tap('ap.back')

    # Not used any more: said twice, and the way back keeps every answer. What was set before stays to be read.
    open_('Bread')
    tap('ap.goods.stop')
    says('ap.goods.stopWhy')
    assert not sent('set_item_aside')
    tap('ap.back')
    expect(use('make')).to_be_checked()
    tap('ap.goods.stop')
    look('stop')
    tap('ap.goods.stopNow')
    expect(app).to_contain_text(w('ap.goods.saved').replace('{name}','Bread'))
    q=sent('set_item_aside')[-1]['input']
    assert sorted(q)==['business_id','effective_from','expected_revision','item_id'] and q['expected_revision']==1,q
    page.wait_for_timeout(2100)
    go('item_settings')
    expect(row('Bread')).to_contain_text(w('ap.goods.aside'))
    open_('Bread')
    expect(page.get_by_role('button',name=w('ap.goods.stop'),exact=True)).to_have_count(0)
    says('ap.goods.before')
    look('aside')
    tap('ap.goods.again')
    assert sent('set_item_settings')[-1]['input']['expected_revision']==2

    # Somebody else changed it meanwhile.
    open_('Oven')
    page.evaluate("world.all[ids.OVEN].push({...world.all[ids.OVEN][0],revision:2})")
    use('rent').check()
    tap('ap.desk.save')
    warns('ap.no.changed')
    tap('ap.back')
    open_('Oven')
    expect(use('rent')).not_to_be_checked()
    tap('ap.back')

    # A long list is searched. The cursor stays in the box while typing.
    page.evaluate('world.many=true')
    go('item_settings')
    expect(page.locator('.ap-report-row')).to_have_count(25)
    for typed in ('zz 2','zz ২'):                                   # a number in a name is found in either script
        page.locator('#find').fill('')
        page.locator('#find').press_sequentially(typed)
        expect(page.locator('.ap-report-row')).to_have_count(11)
    expect(page.locator('#find')).to_be_focused()
    page.locator('#find').fill('')
    page.get_by_role('button',name=w('ap.moreRows').replace('{n}','১০'),exact=True).click()
    expect(page.locator('.ap-report-row')).to_have_count(35)

    # Who may only read sees what is set and nothing to press.
    page.evaluate('Object.assign(world,{may:false,many:false})')
    go('item_settings')
    says('ap.goods.readOnly')
    open_('Flour')
    says('ap.goods.readOnly')
    says('ap.goods.used')
    expect(page.locator('.ap-desk :is(input,select)')).to_have_count(0)
    look('read')
    assert not errors,errors
    browser.close()
`],{stdio:['ignore','inherit','inherit']});
});
