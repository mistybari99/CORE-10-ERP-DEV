// The recipes of a business (C-211, Center K-150, K-176 (7)): what one batch is made of, asked for, approved by others, and started by the person who asked (PB1).
// The browser part runs the real app against a scripted server. The server behind it is proven by tests/app-recipes.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {refusalText} from '../web/app-buying.js';
import {deskOps,deskReady,placeOps,stepOps} from '../web/app-actions.js';
import {MENU,screenOps,taskOps} from '../web/app-main.js';

test('The recipes are one task of the recipe page of a producing business, and the steps are inside it',()=>{
  const ops=Object.fromEntries(Object.keys(deskOps).map(op=>[op,{kind:'command',outcome:'SUPPORTED',action:'X'}])), row=MENU.find(x=>x.id==='PB1');
  assert.ok(taskOps({ops},row).includes('recipes'));
  for (const op of ['request_recipe','publish_recipe']) assert.ok(stepOps.includes(op) && screenOps({ops},row).includes(op) && !taskOps({ops},row).includes(op),op);
  assert.ok(placeOps.includes('publish_recipe') && !placeOps.includes('request_recipe'));
  assert.equal(deskReady({ops:{}},'recipes'),false);
  assert.equal(deskReady({ops:{recipes:{kind:'read',outcome:'SUPPORTED'}}},'recipes'),true);
});
test('A recipe that is refused says why in its own words',()=>{
  for (const [reason,word] of [['recipe_made_of_itself','recipeSelf'],['recipe_too_deep','recipeSelf'],['recipe_input_not_stocked','recipeGoods'],['RECIPE_UNIT_CHANGED','recipeGoods'],['PRODUCTION_CAPABILITY_HELD','recipeOff'],
    ['RECIPE_METHOD_NOT_REGISTERED','recipeMethod'],['RECIPE_METHOD_AMBIGUOUS','recipeMethod'],['recipe_revision_conflict','changed'],['recipe_review_unknown','changed'],['recipe_not_after_previous','time']])
    assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('The recipes of a business in a real browser',{skip:process.env.UI_SKIP_BROWSER==='1'},()=>{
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
SCRIPT=r"""async()=>{
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12), id=x=>'a'+String(x).repeat(7)+'-0000-4000-8000-000000000000';
  const [T,E,B,B2,BS,REQ,REV,REC,OTHER]=[1,2,3,4,5,6,7,8,9].map(u), [BREAD,DOUGH,FLOUR,GHEE,KG,G,PC,V1,V2,V3]=[0,1,2,3,4,5,6,7,8,9].map(id), at='2026-12-24T10:00:00Z', later='2036-01-01T04:00:00Z';
  Object.assign(window,{ids:{T,E,B,B2,BS,REQ,REV,REC,OTHER,BREAD,DOUGH,FLOUR,GHEE,KG,G,PC,V1,V2,V3},sent:[],world:{makes:true,method:true,ask:true,publish:true,root:true,drop:null,refuse:null,asks:[],subject:null,
    made:[{recipe_version_id:V1,output_item_id:DOUGH,output_label:'Synthetic dough',revision:1,effective_from:at,effective_to:null,in_force:true,yield:'14.5',uom_id:KG,unit:'kg',lines:[
      {line_no:1,line_key:'1',item_id:FLOUR,item_label:'Synthetic flour',qty:'10',uom_id:KG,unit:'kg',base_qty:'10',base_unit:'kg'},{line_no:2,line_key:'2',item_id:GHEE,item_label:'Synthetic ghee',qty:'500',uom_id:G,unit:'g',base_qty:'0.5',base_unit:'kg'}]}]}});
  const ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REC,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const flat=x=>JSON.stringify(Object.entries(x).sort()), kg={uom_id:KG,unit:'kg',precision:3}, g={uom_id:G,unit:'g',precision:0}, pc={uom_id:PC,unit:'pc',precision:0};
  const last=i=>world.made.filter(x=>x.output_item_id===i).sort((a,b)=>b.revision-a.revision)[0];
  const goods=()=>[[BREAD,'bread',[pc],true],[DOUGH,'dough',[kg,g],true],[FLOUR,'flour',[kg,g],false],[GHEE,'ghee',[kg,g],false]].map(([item_id,name,units,made_here])=>({item_id,item_label:'Synthetic '+name,base_uom_id:units[0].uom_id,made_here:made_here&&!world.noneMade,units,
    next_revision:(last(item_id)?.revision??0)+1,starts_after:last(item_id)?.effective_from??null}));
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:BS,scope_kind:'BUSINESS',label:'Bakery',entity_id:E,business_id:B}]}),
    my_requests:()=>({rows:[]}),
    // As in 179: at the root with the business named, or in the business itself.
    recipes:({business_id,item_id},scope)=>scope===T?(!world.root||business_id!==B?no(403,'forbidden'):answers.page(item_id)):scope!==BS||business_id&&business_id!==B?no(403,'forbidden'):answers.page(item_id),
    page:item=>({as_of:new Date().toISOString(),can_ask:world.ask,businesses:[{business_id:B,business_label:'Bakery',makes_goods:world.makes,can_publish:world.publish}],business:{business_id:world.elsewhere?BS:B,item_id:item??null,method_ready:world.method,
      recipes:world.made.filter(x=>item?x.output_item_id===item:!x.over).sort((a,b)=>b.revision-a.revision),more_recipes:false,items:goods(),more_items:false,
      requests:world.asks.map(x=>({valid_until:'2036-01-01T00:00:00Z',asked_at:at,stale:null,...x,can_finish:x.can_finish??(x.state==='APPROVED'&&x.mine&&!x.stale)}))}}),
    request_recipe:({valid_until,reason,...asked},scope)=>scope!==T||!world.ask?no(403,'forbidden'):world.refuse?no(422,'invalid',world.refuse):(world.asks=[{request_id:REQ,state:'SUBMITTED',mine:true,valid_until,review_id:null,
      output_label:goods().find(x=>x.item_id===asked.output_item_id).item_label,asked},...world.asks.filter(x=>x.request_id!==REQ)],ok({request_id:REQ})),
    publish_recipe:({review_id,...q},scope)=>{
      const ask=world.asks.find(x=>x.review_id===review_id);
      if (scope!==BS||!world.publish) return no(403,'forbidden');
      if (world.refuse) return no(409,'held',world.refuse);
      if (!ask) return world.done===review_id?ok():no(422,'invalid','recipe_review_unknown');
      if (flat(ask.asked)!==flat(q)) return no(422,'invalid','recipe_review_unknown');
      world.asks=world.asks.filter(x=>x!==ask); world.done=review_id;
      const good=goods().find(x=>x.item_id===q.output_item_id), name=i=>goods().find(x=>x.item_id===i);
      world.made.unshift({recipe_version_id:V2,output_item_id:q.output_item_id,output_label:good.item_label,revision:q.revision,effective_from:q.effective_from,effective_to:null,in_force:false,yield:q.planned_yield,uom_id:good.base_uom_id,unit:good.units[0].unit,
        lines:q.input_lines.map((x,i)=>({line_no:i+1,line_key:x.line_key,item_id:x.item_id,item_label:name(x.item_id).item_label,qty:x.qty,uom_id:x.uom_id,unit:name(x.item_id).units.find(u=>u.uom_id===x.uom_id).unit,base_qty:x.qty,base_unit:name(x.item_id).units[0].unit}))});
      return ok();
    },
    review_subject:()=>({request_id:REQ,action_key:'PublishRecipeBOM',state:'SUBMITTED',mine:false,involved:false,asked_at:at,valid_until:'2036-01-01T00:00:00Z',names:[{id:B,kind:'BUSINESS',label:'Bakery'},
      {id:DOUGH,kind:'ITEM',label:'Synthetic dough',...(world.noUnit?{}:{unit:'kg'})},{id:FLOUR,kind:'ITEM',label:'Synthetic flour'},{id:GHEE,kind:'ITEM',label:'Synthetic ghee'},{id:KG,kind:'UNIT',label:'kg'},{id:G,kind:'UNIT',label:'g'}],document:world.subject})};
  const reads=['hierarchy','status','my_authority','recipes','grant_places','my_requests','review_subject','reviews','business_options'];
  const commands={request_recipe:'PublishRecipeBOM',publish_recipe:'PublishRecipeBOM',review_approve:'ReviewAction',review_reject:'ReviewAction',review_return:'ReviewAction'};
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:{recipes:{ops:['request_recipe','publish_recipe'],authority:['PublishRecipeBOM']},reviews:{read:'reviews',ops:['review_approve','review_reject','review_return'],authority:['ReviewAction']}},explore:{ops:{}}}};
    if (commands[op]) sent.push({op,input,scope_id,key:idempotency_key});
    if (world.drop===op) { world.drop=null; answers[op](input,scope_id); throw Error('connection lost'); }
    const answer=answers[op]?.(input??{},scope_id) ?? {rows:[]};
    return structuredClone(answer.status ? answer : {status:200,body:answer});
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
    button=lambda key:page.get_by_role('button',name=w(key),exact=True)
    tap=lambda key:button(key).click()
    says=lambda key:expect(app).to_contain_text(w(key))
    warns=lambda key:expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w(key))
    sent=lambda op:[x for x in page.evaluate('sent') if x['op']==op]
    main=lambda *keys:expect(page.locator('.ap-desk .ap-buy-send')).to_have_text([w(x) for x in keys])    # one main button at a time
    pick=lambda field,value:page.locator('#'+field).select_option(value)
    row=lambda text:page.locator('.ap-cards li',has_text=text)
    # The browser forgets everything; what the server knows, and what was sent, stay.
    def fresh():
        page.goto(root+'/packs/PB1')
        world,done=page.evaluate('[world,sent]')
        page.reload()
        page.evaluate(SCRIPT)
        page.evaluate('([w,s])=>{ Object.assign(world,w); sent.push(...s); }',[world,done])
        page.locator('#app a[href$="/f/recipes"]').first.click()
        expect(page.locator('.ap-desk .ap-lead').first).to_have_text(w('ap.recipe.lead'))
    def set(js):
        page.evaluate(js)
        fresh()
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
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','[object','START_PASSED','REVISION_TAKEN','PublishRecipe'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'recipe-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))


    # The list, and what one recipe is made of.
    fresh()
    expect(row('Synthetic dough')).to_contain_text('১৪.৫ কেজি')
    expect(row('Synthetic dough')).to_contain_text(w('ws.field.in_effect'))
    look('list')
    row('Synthetic dough').get_by_role('button').click()
    for text in ('Synthetic flour','১০ কেজি','৫০০ গ্রাম','= ০.৫ কেজি'): expect(page.locator('.ap-desk .ap-rows')).to_contain_text(text)
    expect(button('ap.recipe.older')).to_have_count(0)
    look('one')

    # The next version starts from the last one. Nothing is sent until it is whole.
    tap('ap.recipe.next')
    says('ap.recipe.nextWhy')
    assert page.locator('#good').input_value()==ids['DOUGH'] and page.locator('#yields').input_value()=='১৪.৫' and page.locator('#line-1-qty').input_value()=='৫০০'
    expect(page.locator('#line-0-item option')).to_have_text([w('ap.choose'),'Synthetic bread','Synthetic flour','Synthetic ghee'])      # never the good itself
    main('ap.desk.ask')
    tap('ap.desk.ask')
    warns('ap.recipe.reason')
    page.locator('#reason').fill(' Synthetic: more ghee ')
    page.locator('#line-1-qty').fill('৫০০.৫')
    tap('ap.desk.ask')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w('ap.unitScale').replace('{n}','০'))       # grams are whole here
    page.locator('#line-1-qty').fill('০')
    tap('ap.desk.ask')
    warns('ap.qtyRule')
    page.locator('#line-1-qty').fill('৬০০')
    page.locator('#from').fill('2020-01-01T10:00')
    tap('ap.desk.ask')
    warns('ap.desk.fromRule')
    page.locator('#from').fill('2035-06-01T10:00')
    look('form')
    assert not sent('request_recipe')
    # The answer gets lost; the same thing goes again with the same key.
    page.evaluate("world.drop='request_recipe'")
    tap('ap.desk.ask')
    warns('ap.desk.unknown')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    a,b=sent('request_recipe')
    assert a==b and a['scope_id']==ids['T'] and a['input'].pop('valid_until')<'2035',a
    asked=dict(business_id=ids['B'],output_item_id=ids['DOUGH'],revision=2,planned_yield='14.5',effective_from='2035-06-01T04:00:00.000Z',
        input_lines=[dict(line_key='1',item_id=ids['FLOUR'],qty='10',uom_id=ids['KG']),dict(line_key='2',item_id=ids['GHEE'],qty='600',uom_id=ids['G'])])
    assert a['input']=={**asked,'reason':'Synthetic: more ghee'},a
    expect(button('ap.recipe.publish')).to_have_count(0)
    look('waiting')
    # Approved. Somebody else reads who finishes; the person who asked starts exactly what was approved, in the business.
    set("Object.assign(world.asks[0],{state:'APPROVED',review_id:ids.REV,mine:false})")
    expect(page.locator('.ap-desk-asked .ap-order')).to_have_count(0)
    says('ap.desk.askerFinishes')
    set("world.asks[0].mine=true")
    page.locator('.ap-desk-asked .ap-order').click()
    main('ap.recipe.publish')
    look('ready')
    page.evaluate("world.refuse='RECIPE_UNIT_CHANGED'")
    tap('ap.recipe.publish')
    warns('ap.no.recipeGoods')
    page.evaluate('world.refuse=null')
    tap('ap.recipe.publish')
    says('ap.recipe.saved')
    last=sent('publish_recipe')[-1]
    assert (last['scope_id'],last['input'])==(ids['BS'],{**asked,'review_id':ids['REV']}),last
    tap('ap.read.recipes')
    expect(row('Synthetic dough')).to_have_count(2)
    expect(page.locator('.ap-cards li').first).to_contain_text(w('ap.recipe.ahead'))
    # Older versions of that good, also those that are over.
    page.evaluate("Object.assign(world.made.find(x=>x.recipe_version_id===ids.V1),{over:true,in_force:false,effective_from:'2020-01-01T00:00:00Z'}); Object.assign(world.made[0],{in_force:true,effective_from:'2026-12-01T04:00:00Z'})")
    fresh()
    expect(row('Synthetic dough')).to_have_count(1)
    row('Synthetic dough').get_by_role('button').click()
    tap('ap.recipe.older')
    expect(page.locator('.ap-cards li')).to_have_count(2)
    expect(page.locator('.ap-cards li').nth(1)).to_contain_text(w('ap.recipe.over'))
    look('older')

    # The first recipe of a good. A line can be added and taken away.
    fresh()
    tap('ap.recipe.new')
    pick('good',ids['BREAD'])
    assert w('ap.recipe.nextWhy') not in page.inner_text('#app')
    page.locator('#yields').fill('20')
    pick('line-0-item',ids['DOUGH'])
    page.locator('#line-0-qty').fill('8')
    tap('ap.addItem')
    page.locator('#reason').fill('Synthetic: first')
    tap('ap.desk.ask')
    warns('ap.choose')
    button('ap.removeItem').nth(1).click()
    # A start before the last version of the same good is refused here, with its time.
    pick('good',ids['DOUGH'])
    expect(page.locator('#line-0-item')).to_have_value('')          # not made of itself
    tap('ap.desk.ask')
    warns('ap.choose')
    # Bread is counted in whole pieces.
    pick('good',ids['BREAD'])
    page.locator('#yields').fill('20.5')
    tap('ap.desk.ask')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w('ap.unitScale').replace('{n}','০'))
    assert len(sent('request_recipe'))==2
    page.evaluate("world.made[0].effective_from='2036-01-01T04:00:00Z'")
    fresh()
    tap('ap.recipe.new')
    pick('good',ids['DOUGH'])
    page.locator('#yields').fill('20')
    pick('line-0-item',ids['FLOUR'])
    page.locator('#line-0-qty').fill('8')
    page.locator('#reason').fill('Synthetic: early')
    tap('ap.desk.ask')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text('২০৩৬')
    assert len(sent('request_recipe'))==2

    # What can never start any more says why, and is asked for again from what was there.
    for stale,word in (('START_PASSED','ap.recipe.late'),('REVISION_TAKEN','ap.recipe.taken')):
        set("world.asks=[{request_id:ids.REQ,state:'APPROVED',mine:true,review_id:ids.REV,stale:'"+stale+"',output_label:'Synthetic dough',asked:"+json.dumps(asked)+"}]")
        expect(page.locator('.ap-desk-asked')).to_contain_text(w(word))
        page.locator('.ap-desk-asked .ap-order').click()
        says(word)
        expect(button('ap.recipe.publish')).to_have_count(0)
        main('ap.desk.askNew')
    look('stale')
    # Only who asked asks again.
    set("world.asks[0].mine=false")
    expect(page.locator('.ap-desk-asked .ap-order')).to_have_count(0)
    set("world.asks[0].mine=true")
    page.locator('.ap-desk-asked .ap-order').click()
    tap('ap.desk.askNew')
    assert page.locator('#line-1-qty').input_value()=='৬০০' and page.locator('#yields').input_value()=='১৪.৫'
    # Fields that nobody could have typed here break nothing.
    set("world.asks=[{request_id:ids.REQ,state:'SUBMITTED',mine:true,output_label:null,asked:{business_id:ids.B}},{request_id:ids.OTHER,state:'SUBMITTED',mine:true,output_label:'Synthetic cake',asked:{business_id:ids.B,revision:1}}]")
    expect(page.locator('.ap-desk-asked')).to_have_count(0)

    # Who may only read, a business that makes nothing, no way to reckon yet, and no good marked as made here: said, and no button.
    for change,word in (("ask:false,publish:false",None),("publish:false",None),("makes:false",'ap.no.recipeOff'),("method:false",'ap.no.recipeMethod'),("noneMade:true",'ap.recipe.noGoods')):
        set("Object.assign(world,{makes:true,method:true,ask:true,publish:true,noneMade:false,asks:[],"+change+"})")
        if word: says(word)
        expect(button('ap.recipe.new')).to_have_count(0)
        row('Synthetic dough').first.get_by_role('button').click()
        expect(button('ap.recipe.next')).to_have_count(0)
    set("Object.assign(world,{noneMade:false,makes:false})")
    expect(page.locator('.ap-desk a[href*="business_options"]')).to_have_count(1)
    look('off')
    # Who has the right in this business only reads it there.
    set("Object.assign(world,{makes:true,root:false,ask:false})")
    expect(row('Synthetic dough').first).to_be_visible()

    # Who decides reads every line with its unit.
    page.evaluate("d=>{ world.subject=d; }",asked)
    subject=lambda n:(page.evaluate("h=>{ location.hash=h; }",'/o'),page.evaluate("h=>{ location.hash=h; }",'/o/approvals/O06/'+ids['T']+'/f/review_subject/'+n))
    subject(ids['REQ'])
    paper=page.locator('.ap-subject')
    for text in ('Synthetic dough','Bakery','১৪.৫ কেজি','Synthetic flour',w('ap.recipe.takes')+' ১০ কেজি','৬০০ গ্রাম'): expect(paper).to_contain_text(text)
    expect(paper).not_to_contain_text(w('ap.desk.unnamed'))
    # It is a recipe, not goods that became other goods without one.
    for key in ('ap.change.in','ap.change.askedWhy'): expect(paper).not_to_contain_text(w(key))
    look('subject')
    # An answer about another business is not shown as this one.
    page.evaluate("()=>{ world.elsewhere=true; location.hash='/o'; }")
    page.evaluate("h=>{ location.hash=h; }",'/b/'+ids['B']+'/packs/PB1/f/recipes')
    says('ws.err.unavailable')
    expect(row('Synthetic dough')).to_have_count(0)
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',timeout:300000});
});
