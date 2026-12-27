// The rules a business sets for itself (Center K-161 (5), K-162 (1), K-176; C-321): what counts today and why, a change, and the approval of other people (B58).
// The browser part runs the real app against a scripted server. The server behind it is proven by tests/app-business-options.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {optionName,optionText,refusalText,validOption} from '../web/app-buying.js';
import {deskOps,deskReady,placeOps,stepOps} from '../web/app-actions.js';
import {MENU,screenOps,taskOps} from '../web/app-main.js';

test('The rules are one task of the settings of a business, and the changes are inside it',()=>{
  const ops=Object.fromEntries(Object.keys(deskOps).map(op=>[op,{kind:'command',outcome:'SUPPORTED',action:'X'}])), row=MENU.find(x=>x.id==='B58');
  assert.ok(taskOps({ops},row).includes('business_options'));
  for (const op of ['set_business_option','request_business_option']) assert.ok(stepOps.includes(op) && screenOps({ops},row).includes(op) && !taskOps({ops},row).includes(op),op);
  assert.ok(placeOps.includes('set_business_option') && !placeOps.includes('request_business_option'));
  assert.equal(deskReady({ops:{}},'business_options'),false);
});
test('A value is said in words, and only the forms the server keeps are sent',()=>{
  const words={t:key=>key,money:(a,c)=>c+' '+a,code:x=>x};
  assert.deepEqual([['BOOL','true'],['BOOL','false'],['BOOL','x'],['AMOUNT','20'],['WHOLE','3'],['PERCENT','2.5'],['AMOUNT',null]].map(([kind,v])=>optionText(words,kind,v,'BDT')),['ws.yes','ws.no','','BDT 20','3','2.5%','ap.opt.none']);
  for (const [kind,good,bad] of [['BOOL',['true','false'],['yes','']],['WHOLE',['0','12'],['01','1.5','-1','1234567890']],['AMOUNT',['0','10.5','12345678901234.123456'],['.5','1.','1.1234567','01','-1','123456789012345','']],
    ['PERCENT',['0','100','100.00','99.9999','7'],['101','100.1','1.23456','07']]]) {
    for (const v of good) assert.ok(validOption(kind,v),kind+' '+v);
    for (const v of [...bad,undefined]) assert.equal(validOption(kind,v),false,kind+' '+v);
  }
  assert.equal(validOption('OTHER','1'),false);
  for (const [reason,word] of [['option_value_invalid','optionValue'],['option_needs_a_value','optionValue'],['option_nothing_to_change','optionSame'],['OPTION_CHANGE_NEEDS_REVIEW','optionLoose'],['option_revision_conflict','changed'],['option_review_unknown','changed']])
    assert.equal(refusalText(reason),'ap.no.'+word,reason);
  // Every rule that a migration here registers has a name; one without a name stays without a button.
  const app=JSON.parse(readFileSync(new URL('../web/app-locales.json',import.meta.url))).messages, has=key=>key in app;
  assert.equal(optionName('pay.bank_account_second_person',has),'ap.option.pay.bank_account_second_person');
  for (const key of ['new.rule','','pay','pay.<b>',undefined]) assert.equal(optionName(key,has),null);
});
test('The rules of a business in a real browser',{skip:process.env.UI_SKIP_BROWSER==='1'},()=>{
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
  const [T,E,B,B2,ES,REQ,REV,REC]=[1,2,3,4,5,6,7,8].map(u), at='2026-12-24T10:00:00Z', PAY='pay.';
  Object.assign(window,{ids:{T,E,B,B2,ES,REQ,REV,REC},sent:[],world:{own:{},asks:[],drop:null,refuse:null,closed:false,subject:null,
    options:[['pack.production','BOOL','false',false,'NEVER','BUSINESS'],[PAY+'bank_account_second_person','BOOL','true',false,'FALSE','ENTITY'],[PAY+'cash_closing_difference_limit','AMOUNT',null,true,'HIGHER','BOTH'],
      [PAY+'cash_opening_difference_limit','AMOUNT','0',false,'HIGHER','BOTH'],[PAY+'expense_of_paused_shop','BOOL','true',false,'TRUE','BOTH'],['production.yield_tolerance_percent','PERCENT','0',false,'HIGHER','BOTH'],['test.brand_new','WHOLE','3',false,'NEVER','BOTH']]
      .map(([option_key,value_kind,default_value,none_allowed,loosens,place])=>({option_key,value_kind,default_value,none_allowed,loosens,place,purpose:'Synthetic purpose (K-000)'}))}});
  const ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REC,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const flat=x=>JSON.stringify(Object.entries(x).sort()), def=key=>world.options.find(x=>x.option_key===key), kept=(key,b)=>world.own[key+'/'+(b??'')];
  // As in 165: this business's own value, else the company's, else the value of the start.
  const live=x=>x&&x.mode!=='INHERIT'?x:null, force=(key,b)=>{ const own=b&&live(kept(key,b)),all=live(kept(key)); const x=own||all; return {value:x?x.value:def(key).default_value,source:own?'BUSINESS':all?'ENTITY':'DEFAULT'}; };
  const loose=(d,from,to)=>d.loosens==='NEVER'||from===to?false:d.loosens==='TRUE'?to==='true':d.loosens==='FALSE'?to==='false':from===null?false:to===null?true:d.loosens==='HIGHER'?+to>+from:+to<+from;
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},{kind:'BUSINESS',id:B2,parent_id:E,label:'Cafe',state:'ACTIVE',subkind:'T02'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:ES,scope_kind:'ENTITY',label:'Synthetic company',entity_id:E}]}),
    my_requests:()=>({rows:[]}),
    business_options:({entity_id},scope)=>scope!==ES||world.closed?no(403,'forbidden'):entity_id!==E?no(403,'forbidden'):({entity_id:E,as_of:new Date().toISOString(),currency:'BDT',options:world.options,
      rows:world.options.flatMap(d=>[null,B,B2].filter(b=>d.place==='BOTH'||(d.place==='BUSINESS')===!!b).map(b=>({option_key:d.option_key,business_id:b,business_label:b===B?'Bakery':b?'Cafe':null,...force(d.option_key,b),
        revision:kept(d.option_key,b)?.revision??0,waiting:world.waiting?.key===d.option_key&&b===B?[world.waiting.row]:[]}))),requests:world.asks}),
    set_business_option:({review_id,...q},scope)=>{
      const d=def(q.option_key), b=q.business_id, was=kept(q.option_key,b), before=force(q.option_key,b).value, row={mode:q.mode,value:q.mode==='VALUE'?q.value:null,revision:(was?.revision??0)+1};
      if (scope!==ES) return no(403,'forbidden');
      if (world.refuse) return no(422,'invalid',world.refuse);
      if (review_id&&world.done===review_id) return ok({result_id:REC});
      if (q.expected_revision!==(was?.revision??0)) return no(422,'invalid','option_revision_conflict');
      if (q.mode==='INHERIT'?!live(was):live(was)&&was.value===row.value) return no(422,'invalid','option_nothing_to_change');
      const after=q.mode==='INHERIT'?(b&&live(kept(q.option_key))?kept(q.option_key).value:d.default_value):row.value, ask=world.asks.find(x=>x.review_id===review_id);
      if (loose(d,before,after)&&!(review_id&&ask?.state==='APPROVED'&&flat(ask.asked)===flat(q))) return no(409,'held','OPTION_CHANGE_NEEDS_REVIEW');
      world.own[q.option_key+'/'+(b??'')]=row; world.asks=world.asks.filter(x=>x!==ask); world.done=review_id;
      return ok({result_id:REC});
    },
    request_business_option:({valid_until,...asked},scope)=>scope!==T||world.noAsk?no(403,'forbidden'):(world.asks=[{request_id:REQ,state:'SUBMITTED',mine:true,asked_at:at,valid_until,review_id:null,asked}],ok({request_id:REQ})),
    review_subject:()=>({request_id:REQ,action_key:'SetBusinessOption',state:'SUBMITTED',mine:false,involved:false,asked_at:at,valid_until:'2036-01-01T00:00:00Z',currency:'BDT',
      names:[{id:E,kind:'ENTITY',label:'Synthetic company'},{id:B,kind:'BUSINESS',label:'Bakery'}],...world.subject})};
  const reads=['hierarchy','status','my_authority','business_options','grant_places','my_requests','review_subject','reviews'];
  const commands={set_business_option:'SetBusinessOption',request_business_option:'SetBusinessOption',review_approve:'ReviewAction',review_reject:'ReviewAction',review_return:'ReviewAction'};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }      // what a reload keeps, before the page asks for anything
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    const shown=Object.entries(commands).filter(([x])=>!world.readOnly||x.startsWith('review'));
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(shown.map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:{business_options:{ops:shown.map(([x])=>x).filter(x=>x.endsWith('option')),authority:['SetBusinessOption']},reviews:{read:'reviews',ops:['review_approve','review_reject','review_return'],authority:['ReviewAction']}},explore:{ops:{}}}};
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
    OPEN,CLOSE,BANK,PAUSED,MAKE=['pay.cash_opening_difference_limit','pay.cash_closing_difference_limit','pay.bank_account_second_person','pay.expense_of_paused_shop','pack.production']
    row=lambda key:page.locator('.ap-rows li',has_text=w('ap.option.'+key))
    # The browser forgets everything; what the server knows, and what was sent, stay.
    def fresh():
        page.goto(root+'/settings/B58')
        world,done=page.evaluate('[world,sent]')
        page.reload()
        page.evaluate(SCRIPT,[world,done])
        page.locator('#app a[href*="business_options"]').first.click()
        expect(page.locator('.ap-rows li')).to_have_count(7)
    def change(key): row(key).get_by_role('button').click()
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
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','[object','pay.','pack.','K-000','INHERIT','DEFAULT'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'rules-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))

    # What counts today, and where it comes from. A rule this page has no words for is shown and cannot be changed.
    page.evaluate("world.own['pay.cash_closing_difference_limit/']={mode:'VALUE',value:'50',revision:1}; world.waiting={key:'pack.production',row:{mode:'VALUE',value:'true',effective_from:'2030-01-01T04:00:00Z',reason:'x'}}")
    fresh()
    for key,value,source in ((OPEN,'৳০','fromStart'),(CLOSE,'৳৫০','fromCompany'),(BANK,w('ws.yes'),'fromStart'),(MAKE,w('ws.no'),'fromStart')):
        expect(row(key)).to_contain_text(value+' · '+w('ap.opt.'+source))
    expect(row(MAKE)).to_contain_text('২০৩০')             # a change that waits for its day
    # How far a batch may differ from its recipe is told in percent and can be changed here.
    expect(row('production.yield_tolerance_percent')).to_contain_text('০%')
    expect(row('production.yield_tolerance_percent').get_by_role('button',name=w('ap.desk.change'))).to_have_count(1)
    new=page.locator('.ap-rows li',has_text=w('ap.opt.unnamed'))
    expect(new.get_by_role('button',name=w('ap.desk.change'))).to_have_count(0)
    look('list')

    # Nothing is sent until the change is whole.
    change(CLOSE)
    expect(page.locator('#value')).to_have_count(0)
    main('ap.desk.save')
    tap('ap.desk.save')
    warns('ap.choose')
    expect(page.locator('#mode option')).to_have_text([w('ap.choose'),w('ap.opt.limit'),w('ap.opt.none')])        # the company's value is not this business's to take back
    pick('mode','VALUE')
    tap('ap.desk.save')
    warns('ap.no.optionValue')
    page.locator('#value').fill('২০.৫০')
    tap('ap.desk.save')
    warns('ap.desk.changeReason')
    page.locator('#reason').fill('  Synthetic: agreed ')
    page.locator('#from').fill('2020-01-01T10:00')
    tap('ap.desk.save')
    warns('ap.desk.fromRule')
    page.locator('#from').fill('')
    look('form')
    assert not sent('set_business_option')
    # Tighter: carried out at once. The answer gets lost, and the same thing goes again with the same key.
    page.evaluate("world.drop='set_business_option'")
    tap('ap.desk.save')
    warns('ap.desk.unknown')
    page.evaluate("world.refuse=null")
    first=sent('set_business_option')[-1]
    assert (first['scope_id'],first['input'])==(ids['ES'],dict(entity_id=ids['E'],business_id=ids['B'],option_key=CLOSE,mode='VALUE',value='20.50',reason='Synthetic: agreed',expected_revision=0)),first
    fresh()
    expect(row(CLOSE)).to_contain_text('৳২০.৫০ · '+w('ap.opt.fromBusiness'))

    # Looser: the server says that others have to agree, and the same form asks them.
    change(CLOSE)
    pick('mode','INHERIT')
    page.locator('#reason').fill('Synthetic: back')
    tap('ap.desk.save')
    says('ap.no.optionLoose')
    main('ap.desk.ask')
    assert page.locator('#reason').input_value()=='Synthetic: back' and page.locator('#mode').input_value()=='INHERIT'
    look('loose')
    assert not sent('request_business_option')
    # Another choice is a new question to the server.
    pick('mode','NONE')
    main('ap.desk.save')
    tap('ap.desk.save')
    main('ap.desk.ask')
    page.evaluate('world.noAsk=true')
    tap('ap.desk.ask')
    warns('ap.desk.noRight')
    page.evaluate('world.noAsk=false')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    asked=sent('request_business_option')[-1]
    assert asked['scope_id']==ids['T'] and asked['input'].pop('valid_until') and asked['input']==dict(entity_id=ids['E'],business_id=ids['B'],option_key=CLOSE,mode='NONE',reason='Synthetic: back',expected_revision=1),asked
    expect(button('ap.desk.changeNow')).to_have_count(0)
    main()
    look('waiting')
    fresh()
    expect(row(CLOSE)).to_contain_text(w('ap.desk.changeAsked'))
    # Approved: the person who asked finishes it with exactly what was asked. Somebody else reads who does.
    page.evaluate("Object.assign(world.asks[0],{state:'APPROVED',review_id:ids.REV,mine:false})")
    fresh()
    change(CLOSE)
    says('ap.desk.askerFinishes')
    expect(button('ap.desk.changeNow')).to_have_count(0)
    page.evaluate("world.asks[0].mine=true")
    fresh()
    change(CLOSE)
    look('ready')
    tap('ap.desk.changeNow')
    says('ap.opt.saved')
    assert sent('set_business_option')[-1]['input']=={**asked['input'],'review_id':ids['REV']}
    tap('ap.screen.B58')
    expect(row(CLOSE)).to_contain_text(w('ap.opt.none')+' · '+w('ap.opt.fromBusiness'))

    # The rule changed after it was asked for: that approval fits no more, and a new change can be made at once.
    page.evaluate("world.asks=[{request_id:ids.REQ,state:'APPROVED',mine:true,asked_at:'2026-12-24T10:00:00Z',valid_until:'2036-01-01T00:00:00Z',review_id:ids.REV,asked:{entity_id:ids.E,business_id:ids.B,option_key:'pay.cash_closing_difference_limit',mode:'NONE',reason:'old',expected_revision:1}}]")
    fresh()
    change(CLOSE)
    says('ap.no.changed')
    expect(button('ap.desk.changeNow')).to_have_count(0)
    main('ap.desk.save')

    # Nobody changed the rule, but the day it was to start on has passed: that approval is of no use either.
    page.evaluate("Object.assign(world.asks[0].asked,{expected_revision:world.own['pay.cash_closing_difference_limit/'+ids.B].revision,effective_from:'2030-01-01T04:00:00Z'})")
    fresh()
    change(CLOSE)
    expect(button('ap.desk.changeNow')).to_have_count(1)
    # Who approved may not approve any more (K-195 (5)): the page says so and asks again.
    page.evaluate("world.asks[0].state='ASK_AGAIN'")
    fresh()
    expect(row(CLOSE)).to_contain_text(w('ap.desk.asked.ASK_AGAIN'))
    change(CLOSE)
    says('ap.desk.askAgain')
    expect(button('ap.desk.changeNow')).to_have_count(0)
    main('ap.desk.save')
    page.evaluate("world.asks[0].state='APPROVED'")
    page.evaluate("world.asks[0].asked.effective_from='2026-12-24T11:00:00Z'")
    fresh()
    change(CLOSE)
    says('ap.no.changed')
    expect(button('ap.desk.changeNow')).to_have_count(0)
    main('ap.desk.save')

    # For the whole company, yes or no, from a later day.
    page.evaluate('world.asks=[]')
    fresh()
    change(PAUSED)
    pick('whole','all')
    pick('mode','false')
    page.locator('#from').fill('2035-06-01T10:00')
    page.locator('#reason').fill('Synthetic: no costs')
    tap('ap.desk.save')
    says('ap.opt.saved')
    whole=sent('set_business_option')[-1]['input']
    assert whole==dict(entity_id=ids['E'],option_key=PAUSED,mode='VALUE',value='false',reason='Synthetic: no costs',expected_revision=0,effective_from='2035-06-01T04:00:00.000Z'),whole
    # Looser from a near day: the approval that is asked for ends when the change starts, not a week from now.
    fresh()
    change(PAUSED)
    pick('mode','true')
    near=page.evaluate("new Date(Date.now()+2*86400000+6*3600000).toISOString().slice(0,16)")      # the clock of Dhaka
    page.locator('#from').fill(near)
    page.locator('#reason').fill('Synthetic: one shop')
    tap('ap.desk.save')
    main('ap.desk.ask')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    soon=sent('request_business_option')[-1]['input']
    assert soon['business_id']==ids['B'] and soon['effective_from']==soon['valid_until'],soon
    page.evaluate('world.asks=[]')
    # Only the company has this one.
    fresh()
    change(BANK)
    expect(page.locator('#whole')).to_have_count(0)
    says('ap.desk.roleAll')
    pick('mode','true')
    page.locator('#reason').fill('Synthetic')
    page.evaluate("world.refuse='option_nothing_to_change'")
    tap('ap.desk.save')
    warns('ap.no.optionSame')
    page.evaluate('world.refuse=null')
    assert 'business_id' not in sent('set_business_option')[-1]['input']
    # Who may only look has no button to change anything.
    page.evaluate('world.readOnly=true')
    page.goto(root+'/settings/B58')
    kept=page.evaluate('world')
    page.reload()
    page.evaluate(SCRIPT.replace("options:[[","readOnly:true,options:[[",1))
    page.locator('#app a[href*="business_options"]').first.click()
    expect(page.locator('.ap-rows li')).to_have_count(7)
    expect(page.locator('.ap-rows').get_by_role('button',name=w('ap.desk.change'))).to_have_count(0)

    # Who decides reads the rule, what counts today and what is asked instead.
    page.evaluate("""()=>{ world.subject={document:{entity_id:ids.E,business_id:ids.B,option_key:'pay.cash_opening_difference_limit',mode:'VALUE',value:'25',reason:'Synthetic: small change',expected_revision:0},
      option:{option_key:'pay.cash_opening_difference_limit',purpose:'Synthetic (K-000)',value_kind:'AMOUNT',default_value:'0',loosens:'HIGHER',currency:'BDT',value:'5',source:'BUSINESS',as_of:'2026-12-24T10:00:00Z'}}; }""")
    subject=lambda n:(page.evaluate("h=>{ location.hash=h; }",'/o'),page.evaluate("h=>{ location.hash=h; }",'/o/approvals/O06/'+ids['T']+'/f/review_subject/'+n))
    subject(ids['REQ'])
    paper=page.locator('.ap-subject')
    for text in (w('ap.option.'+OPEN),'Bakery','৳৫ · '+w('ap.opt.fromBusiness'),'৳২৫','Synthetic: small change'): expect(paper).to_contain_text(text)
    expect(paper).not_to_contain_text(w('ap.desk.unnamed'))
    look('subject')
    # A rule without a name is not passed over in silence.
    page.evaluate("world.subject.request_id=ids.REV; world.subject.document.option_key='test.brand_new'; world.subject.option.option_key='test.brand_new'")
    subject(ids['REV'])
    expect(paper).to_contain_text(w('ap.desk.unnamed'))
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',timeout:300000});
});
