// The first unit of a company (Center C-330, K-201 and K-214): a new company has none, and without one no item can be written. The browser part runs the real app against a scripted
// server that decides as the engine does: one code once whatever its capitals, one of six kinds, nothing changed later. The engine itself is proven by tests/b04-eng-unit-postgres.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {refusalText,UNITS} from '../web/app-buying.js';
import {deskOps,deskReady} from '../web/app-actions.js';
import {MENU,taskOps} from '../web/app-main.js';

test('A unit is added where the units stand, and the usual ones are what the engine takes',()=>{
  assert.equal(deskOps.publish_unit,'unit');
  assert.ok(taskOps({ops:{publish_unit:{kind:'command',outcome:'SUPPORTED',action:'PublishUnit'}}},MENU.find(x=>x.id==='B08')).includes('publish_unit'));
  assert.equal(deskReady({ops:{}},'publish_unit'),false,'without the list there is no page');
  const names=Object.keys(UNITS), words=JSON.parse(readFileSync(new URL('../web/app-locales.json',import.meta.url))).messages;
  assert.equal(new Set(names.map(x=>x.toLowerCase())).size,names.length);
  for (const [name,[kind,parts]] of Object.entries(UNITS)) {
    assert.match(name,/^[A-Za-z][A-Za-z0-9_./-]{0,23}$/);
    assert.ok(['COUNT','MASS','VOLUME','LENGTH','AREA','TIME'].includes(kind) && Number.isInteger(parts) && parts>=0 && parts<=3,name);
    assert.match(words['ap.unit.'+name].BN,/^[\u0980-\u09ff ]+$/,name+' has its name in Bangla');
  }
  for (const [reason,word] of [['unit_code_exists','unitTwice'],['publish_unit_request_invalid','unitRule'],['unit_dimension_unknown','unitRule']]) assert.equal(refusalText(reason),'ap.no.'+word);
});
test('A company without a single unit gets its first ones, and goes on to its first item',()=>{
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
  const [T,E,B,S,R]=[1,2,3,4,5].map(u), n=i=>'a'+String(i).padStart(7,'0')+'-0000-4000-8000-000000000000';
  Object.assign(window,{ids:{T,E,B,S,R},sent:[],world:{units:[],may:true,held:false,drop:null}});
  const at='2026-12-27T04:00:00Z',ok=receipt=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:R,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const reads=['hierarchy','status','my_authority','items','units','parties','barcodes'], commands={publish_unit:'PublishUnit',publish_conversion:'PublishConversion',register_item:'RegisterItem'};
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Paint shop',state:'ACTIVE',subkind:'T01'},{kind:'SITE',id:S,parent_id:B,label:'Main shop',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:action_key!=='PublishUnit'||world.may,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    units:()=>({rows:world.units}),
    publish_unit:(input,scope)=>{
      if (scope!==T||!world.may) return no(403,'forbidden');
      if (Object.keys(input).sort().join()!=='dimension,precision,unit_code'||!/^[A-Za-z][A-Za-z0-9_.\/-]{0,23}$/.test(input.unit_code)||!Number.isInteger(input.precision)||input.precision<0||input.precision>12) return no(422,'invalid','publish_unit_request_invalid');
      if (!['COUNT','MASS','VOLUME','LENGTH','AREA','TIME'].includes(input.dimension)) return no(422,'invalid','unit_dimension_unknown');
      if (world.units.some(x=>x.code.toLowerCase()===input.unit_code.toLowerCase())) return no(409,'conflict','unit_code_exists');
      const id=n(world.units.length+1);
      world.units.push({kind:'UNIT',id,code:input.unit_code,label:input.unit_code,created_at:at,dimension:input.dimension,unit_precision:input.precision});
      return ok({unit_id:id});
    }};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }
  if (world.goods) {
    commands.register_barcode='RegisterBarcode';
    answers.barcodes=()=>({rows:structuredClone(world.goods)});
    answers.items=()=>({rows:structuredClone(world.units)});
    answers.units=()=>({rows:structuredClone([...world.units,...world.goods])});
  }
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}])),
      ...(world.held?{publish_unit:{kind:'command',outcome:'HELD',action:'PublishUnit',reason:'UNIT_REGISTRY_NOT_ADMITTED'}}:{})},
      screens:{units:{ops:['publish_conversion','publish_unit'],authority:['PublishConversion','PublishUnit']},items:{ops:['register_item'],authority:['RegisterItem']},
        ...(world.goods?{barcodes:{ops:['register_barcode'],authority:['RegisterBarcode']}}:{})},explore:{ops:{}}}};
    if (commands[op]) sent.push({op,input,scope_id,key:idempotency_key});
    const known=commands[op] && (world.kept??={})[idempotency_key];
    const answer=known ? {status:200,body:{...known.body,status:'REPLAYED'}} : answers[op]?.(input??{},scope_id) ?? {rows:[]};
    if (commands[op] && answer.status===200) world.kept[idempotency_key]=answer;
    if (world.drop===op) { world.drop=null; throw Error('connection lost'); }
    return answer.status ? answer : {status:200,body:answer};
  }});
}"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce',device_scale_factor=2 if os.getenv('APP_SHOTS') else 1)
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
    link=lambda key:page.get_by_role('link',name=w(key),exact=True)
    to_factor=lambda:page.locator('.ap-desk a[href*="publish_conversion"]')
    pick=lambda name,value:page.locator('#'+name).select_option(value)
    offered=lambda:page.locator('#unit option').all_inner_texts()[1:]
    have=lambda:page.locator('.ap-desk .ap-report-row strong').all_inner_texts()
    sent=lambda:[x for x in page.evaluate('sent') if x['op']=='publish_unit']
    settled=lambda:expect(page.locator('#app [role=status]',has_text=w('ap.loading'))).to_have_count(0)
    def go(where,**change):
        page.evaluate('x=>Object.assign(world,x)',change)
        world,done=page.evaluate('[world,sent]')
        page.goto(root+where)
        page.reload()
        page.evaluate(SCRIPT,[world,done])
        settled()
    def look(name):
        for lang in ('EN','ENG_BNG','BN'):
            page.evaluate('l=>front.setProfile(l)',lang)
            page.wait_for_timeout(60)
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(name,lang,width)
                small=page.evaluate("[...document.querySelectorAll('#app :is(button:not([hidden]),a,select,input)')].filter(e=>e.offsetParent && !e.matches('.ap-info')).map(e=>[e.textContent.slice(0,30),e.getBoundingClientRect().width,e.getBoundingClientRect().height]).filter(x=>x[1]<44||x[2]<44)")
                assert not small,(name,lang,width,small)
                text=page.inner_text('#app')
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','[object','COUNT','MASS','VOLUME'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'unit-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))

    # ------------------------------------------------ where the server has not opened it, the page stays the closed form of before
    go('/items/B08/f/publish_unit',held=True)
    expect(page.locator('.ap-held-control').first).to_be_disabled()
    expect(page.locator('#unit')).to_have_count(0)

    # ------------------------------------------------ a new company: the form of an item leads to the first unit
    go('/items/B06/f/register_item',held=False)
    expect(link('ws.op.publish_unit')).to_be_visible()
    link('ws.op.publish_unit').click()
    says('ap.newUnit.none')
    expect(page.locator('.ap-buy-send')).to_have_count(0)                # nothing chosen, nothing to add
    assert offered()[:4]==['পিস','ডজন','প্যাকেট','বাক্স'] and offered()[-1]==w('ap.newUnit.other') and len(offered())==19,offered()
    look('first')
    pick('unit','kg')
    says('ap.newUnit.MASS'); expect(app).to_contain_text(w('ap.newUnit.yes').replace('{n}','১.১২৫')); says('ap.newUnit.forGood')
    look('kilogram')

    # ------------------------------------------------ the answer is lost on the way: pressed again, it is one unit
    page.evaluate("world.drop='publish_unit';0")
    tap('ap.newUnit.add')
    warns('ap.desk.unknown')
    assert page.locator('#unit').input_value()=='kg'
    tap('ap.newUnit.add')
    expect(page.locator('.ap-desk-done')).to_have_text(w('ap.newUnit.saved').replace('{name}','কেজি'))
    assert len(sent())==2 and sent()[0]==sent()[1] and page.evaluate('world.units.length')==1,sent()
    assert sent()[0]['input']=={'unit_code':'kg','dimension':'MASS','precision':3} and sent()[0]['scope_id']==ids['T']
    expect(page.locator('.ap-desk .ap-report-row small')).to_have_text(w('ap.newUnit.MASS')+' · '+w('ap.newUnit.partly').replace('{n}','১.১২৫'))
    assert have()==['কেজি'] and 'কেজি' not in offered()
    expect(to_factor()).to_have_count(0)
    expect(link('ap.newUnit.item')).to_be_visible()

    # ------------------------------------------------ a second one: the page that asks "how many are in one" can be opened from here (tests/app-pack-size.test.mjs)
    pick('unit','g')
    tap('ap.newUnit.add')
    expect(page.locator('.ap-desk-done')).to_have_text(w('ap.newUnit.saved').replace('{name}','গ্রাম'))
    expect(to_factor()).to_have_count(1)
    expect(link('ap.newUnit.item')).to_be_visible()
    look('saved')

    # ------------------------------------------------ one of their own: asked in words, checked before it is sent
    pick('unit','*')
    tap('ap.newUnit.add')
    warns('ap.newUnit.nameRule')
    page.locator('#name').fill('ট্রে')
    tap('ap.newUnit.add')
    warns('ap.newUnit.nameRule')
    page.locator('#name').fill('  Big  tray ')
    tap('ap.newUnit.add')
    warns('ap.goods.pickAll')
    look('own')
    pick('kind','COUNT'); pick('parts','1')
    tap('ap.newUnit.add')
    expect(page.locator('.ap-desk-done')).to_have_text(w('ap.newUnit.saved').replace('{name}','Big-tray'))
    assert sent()[-1]['input']=={'unit_code':'Big-tray','dimension':'COUNT','precision':1},sent()[-1]
    expect(to_factor()).to_have_count(1)
    pick('unit','*')
    page.locator('#name').fill('KG')
    pick('kind','MASS'); pick('parts','0')
    before=len(sent())
    tap('ap.newUnit.add')
    warns('ap.no.unitTwice')
    assert len(sent())==before
    # Somebody else made it a moment ago: the server says so, in words.
    page.locator('#name').fill('crate')
    page.evaluate("world.units.push({kind:'UNIT',id:'b0000001-0000-4000-8000-000000000000',code:'Crate',label:'Crate',dimension:'COUNT',unit_precision:0});0")
    tap('ap.newUnit.add')
    warns('ap.no.unitTwice')

    # ------------------------------------------------ the list of units shows them, and says which button does what
    go('/items/B08')
    for name in ('কেজি','গ্রাম','Big-tray'): expect(page.locator('#app')).to_contain_text(name)
    expect(link('ws.op.publish_unit')).to_be_visible()
    expect(link('ap.read.publish_conversion')).to_be_visible()
    expect(page.locator('.ap-tools .ap-add')).to_have_count(0)
    look('list')
    link('ws.op.publish_unit').click()
    expect(page.locator('#unit')).to_be_visible()

    # ------------------------------------------------ without the right: what is there, and who can add
    go('/items/B08/f/publish_unit',may=False)
    says('ap.newUnit.readOnly')
    expect(page.locator('#unit')).to_have_count(0)
    assert have()[0]=='কেজি'
    look('reader')
    assert not errors,errors
    # Scripted picker responses exercise the real form, not database writes.
    a,b=ids['R'],ids['E']
    goods=[dict(kind='ITEM',id=i,label='Sample oil',state='ACTIVE',code=c,base_unit='kg',scope_id=None)
           for i,c in [(a,'OIL_A'),(b,'OIL_B')]]
    units=[dict(kind='UNIT',id=i,label=c,code=c,dimension='MASS',scope_id=None) for i,c in [(a,'kg'),(b,'g')]]
    url='/items/B09/f/register_barcode'
    go(url,goods=goods+[{**goods[0],'id':ids['S'],'business_id':ids['T']},
                        {**goods[0],'id':ids['T'],'scope_id':ids['S']},
                        {**goods[1],'id':ids['B'],'state':'RETIRED'}],units=units,may=True)
    selector=page.locator('#ap-input-item_id')
    expect(selector).to_be_visible(timeout=3000)
    assert selector.locator('option').evaluate_all('xs=>xs.map(x=>x.value)')==['',a,b]
    for i,code in [(a,'OIL_A'),(b,'OIL_B')]:
        choice=selector.locator('option[value="'+i+'"]').inner_text()
        assert code in choice and 'Sample oil' in choice and i not in choice,choice
    pick('ap-input-item_id',b)
    page.fill('#ap-input-code','4006381333931')
    pick('ap-input-scheme','EAN13')
    before=page.evaluate('sent.length')
    def revisit(path):
        page.goto(root)
        expect(page.locator('.ap-sheet form')).to_have_count(0)
        page.goto(root+path)
    page.evaluate('world.goods.reverse();0')
    revisit(url)
    for lang in ['EN','ENG_BNG','BN']:
        page.evaluate('l=>front.setProfile(l)',lang)
        expect(selector).to_have_value(b)
    page.evaluate('world.goods=world.goods.filter(x=>x.id!==ids.E);0')
    revisit(url)
    expect(selector).to_have_value('')
    says('ap.none.gone')
    page.locator('.ap-sheet button[type=submit]').click()
    assert page.evaluate('sent.length')==before
    # Reappearing in a later read cannot revive a selection already rejected.
    page.evaluate('x=>world.goods.push(x)',goods[1])
    revisit(url)
    expect(selector).to_have_value('')
    says('ap.none.gone')
    pick('ap-input-item_id',a)
    page.locator('.ap-sheet button[type=submit]').click()
    page.wait_for_function('n=>sent.length===n+1',arg=before,timeout=2000)
    assert page.evaluate('sent.at(-1).input.item_id')==a
    path='/items/B06/f/register_item'
    go(path,units=units)
    pick('ap-input-base_uom_id',b)
    page.evaluate('world.units.push({...world.units[1]});0')
    revisit(path)
    expect(page.locator('#ap-input-base_uom_id')).to_have_value('')
    says('ap.none.gone')
    expect(page.locator('#ap-input-base_uom_id option[value="'+b+'"]')).to_have_count(0)
    assert page.evaluate('sent.length')==before+1 and not errors,errors
    # A missing optional product must never widen a pack rule to every item.
    pack='/items/B08/f/publish_conversion'
    products=[{**x,'base_uom_id':b} for x in goods]
    packs=[dict(kind='UNIT',id=i,label=c,code=c,dimension='COUNT',scope_id=None) for i,c in [(a,'box'),(b,'pc')]]
    go(pack,units=packs,goods=products)
    pick('big',a)
    pick('small',b)
    pick('who',a)
    page.fill('#count','8')
    before=page.evaluate('sent.length')
    page.evaluate('world.goods.reverse();0')
    revisit(pack)
    expect(page.locator('#who')).to_have_value(a)
    page.evaluate('world.goods=world.goods.filter(x=>x.id!==ids.R);0')
    revisit(pack)
    expect(page.locator('#who')).to_have_value('')
    warns('ap.none.gone')
    tap('ap.pack.save')
    warns('ap.pack.pickWho')
    assert page.evaluate('sent.length')==before
    pick('who',b)
    tap('ap.pack.save')
    page.wait_for_function('n=>sent.length===n+1',arg=before,timeout=2000)
    assert page.evaluate('sent.at(-1).input.item_id')==b
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',env:{...process.env,PYTHONUTF8:'1'},timeout:300000});
});
