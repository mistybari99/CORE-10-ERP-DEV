// The name of an account beside its number (Center K-191, C-325): given in O23, read wherever a person sees or chooses an account.
// The browser part runs the real app against a scripted server. The engine is proven by tests/b04-eng-account-name-postgres.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {refusalText} from '../web/app-buying.js';
import {deskReady,placeOps,stepOps} from '../web/app-actions.js';
import {MENU,screenOps} from '../web/app-main.js';

test('The names have their place under the accounts, and naming is a step inside that page',()=>{
  const ops={account_names:{kind:'read',outcome:'SUPPORTED'},set_account_name:{kind:'command',outcome:'SUPPORTED',action:'SetAccountName'}};
  assert.ok(screenOps({ops},MENU.find(x=>x.id==='O23')).includes('account_names'));
  assert.ok(stepOps.includes('set_account_name') && placeOps.includes('set_account_name'));
  assert.equal(deskReady({ops:{}},'account_names'),false);
  assert.equal(deskReady({ops},'account_names'),true);
  for (const [reason,word] of [['account_name_in_use','nameUsed'],['account_name_not_readable','nameText'],['account_name_unchanged','nameSame'],['account_name_revision_conflict','changed']]) assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('No page of these shows the number of an account without its name',()=>{
  // The one place that writes the number is accountWords, with the name beside it. A new page that writes the number alone fails here.
  const page=readFileSync(new URL('../web/app-buying.js',import.meta.url),'utf8');
  assert.equal(page.match(/code\([^()]*account_code[^()]*\)/g),null);
  assert.equal(page.match(/=>\[code\(number\),publicName\(names/g)?.length,1);
});
test('An account gets its name once, in three languages, and the pages show it beside the number',()=>{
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
  const [T,E,B,ES,POWER,RENT,STOCK,REQ]=[1,2,3,4,5,6,7,8].map(u), at='2026-12-24T10:00:00Z';
  Object.assign(window,{ids:{T,E,B,ES,POWER,RENT,STOCK,REQ},sent:[],asked:[],world:{may:true,refuse:null,names:{[POWER]:[],[RENT]:[{revision:1,BN:'দোকান ভাড়া',EN:'Shop rent',ENG_BNG:'Shop rent',named_at:at}],[STOCK]:[]}}});
  const list=[[POWER,'5100','EXPENSE'],[RENT,'5200','EXPENSE'],[STOCK,'1300','ASSET']], now=id=>{ const [x]=world.names[id]; return x ? {BN:x.BN,EN:x.EN,ENG_BNG:x.ENG_BNG} : null; };
  const row=([account_id,account_code,account_kind])=>({account_id,account_code,account_kind,state:'ACTIVE',account_names:now(account_id),used_as:account_id===STOCK ? ['INVENTORY','STOCK_COUNT_DIFFERENCE'] : [],bank_accounts:account_id===RENT ? ['Main bank'] : []});
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:ES,scope_kind:'ENTITY',label:'Synthetic company',entity_id:E}]}),
    account_names:({entity_id},scope)=>scope!==ES||entity_id!==E?{status:403,body:{code:'forbidden'}}:{as_of:at,rows:list.map(x=>({...row(x),revision:world.names[x[0]].length,history:world.names[x[0]]}))},
    account_roles:()=>({as_of:at,businesses:[],requests:[],accounts:list.map(row),rows:[{role_key:'INVENTORY',business_id:null,revision:1,effective_from:at,account_id:STOCK,account_code:'1300'}]}),
    set_account_name:({account_id,names,expected_revision},scope)=>{
      if (scope!==ES) return {status:403,body:{code:'forbidden'}};
      if (world.refuse) return {status:409,body:{code:'conflict',reason:world.refuse}};
      if (world.names[account_id].length!==expected_revision) return {status:409,body:{code:'conflict',reason:'account_name_revision_conflict'}};
      world.names[account_id].unshift({revision:expected_revision+1,...names,named_at:at});
      return {status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REQ,result_id:REQ,revision:expected_revision+1}}};
    }};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    const command=action=>({kind:'command',outcome:'SUPPORTED',action});
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(['hierarchy','status','my_authority','grant_places','account_names','account_roles'].map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),
      ...(world.may?{set_account_name:command('SetAccountName')}:{}),set_account_role:command('SetAccountRole'),request_account_role_change:command('SetAccountRole')},
      screens:{account_names:{ops:['set_account_name'],authority:['SetAccountName']},account_roles:{ops:['set_account_role','request_account_role_change'],authority:['SetAccountRole']}},explore:{ops:{}}}};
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
        page.goto('https://screen.invalid/#/o/money/O23')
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
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','ASSET','EXPENSE','[object'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'name-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))



    go('account_names')
    expect(row('৫১০০')).to_contain_text(w('ap.name.none'))
    expect(row('৫২০০')).to_contain_text('৫২০০ · দোকান ভাড়া')
    # A bare number says nothing: what the account is for stands beside it.
    expect(row('১৩০০')).to_contain_text(w('ap.name.usedFor').replace('{what}',w('ap.role.INVENTORY')+', '+w('ap.role.STOCK_COUNT_DIFFERENCE')))
    expect(row('৫২০০')).to_contain_text(w('ap.name.bank').replace('{name}','Main bank'))
    expect(row('৫১০০')).to_contain_text(w('ap.name.unused'))
    look('list')
    row('৫১০০').get_by_role('button').click()
    tap('ap.desk.save')
    warns('ap.name.both')
    page.locator('#nameBN').fill(' বিদ্যুৎ বিল ')
    tap('ap.desk.save')
    warns('ap.name.both')
    page.locator('#nameEN').fill('Electricity')
    expect(page.locator('.ap-desk .ap-rows')).to_have_count(0)      # it was never called anything
    look('form')
    page.evaluate("world.refuse='account_name_in_use'")
    tap('ap.desk.save')
    warns('ap.no.nameUsed')
    expect(page.locator('#nameEN')).to_have_value('Electricity')
    page.evaluate('world.refuse=null')
    tap('ap.desk.save')
    says('ap.name.saved')
    expect(row('৫১০০')).to_contain_text('৫১০০ · বিদ্যুৎ বিল')
    last=page.evaluate('sent').pop()
    assert last==dict(op='set_account_name',scope_id=ids['ES'],input=dict(account_id=ids['POWER'],names=dict(BN='বিদ্যুৎ বিল',EN='Electricity',ENG_BNG='Electricity'),expected_revision=0)),last
    # A new name begins with the one in force and counts from it. What it was called before stays readable.
    row('৫১০০').get_by_role('button').click()
    expect(page.locator('#nameBN')).to_have_value('বিদ্যুৎ বিল')
    page.locator('#nameBN').fill('বিদ্যুৎ')
    page.locator('#nameENG_BNG').fill('Current bill')
    tap('ap.desk.save')
    says('ap.name.saved')
    assert page.evaluate('sent').pop()['input']==dict(account_id=ids['POWER'],names=dict(BN='বিদ্যুৎ',EN='Electricity',ENG_BNG='Current bill'),expected_revision=1)
    row('৫১০০').get_by_role('button').click()
    says('ap.name.before')
    expect(page.locator('.ap-desk .ap-rows')).to_contain_text('বিদ্যুৎ বিল')
    expect(page.locator('.ap-desk .ap-rows li')).to_have_count(1)   # the name in force is not one of before
    look('again')
    # Each language has its own name, and the number stays.
    for lang,text in (('EN','5100 · Electricity'),('ENG_BNG','5100 · Current bill'),('BN','৫১০০ · বিদ্যুৎ')):
        page.evaluate('l=>front.setProfile(l)',lang)
        expect(page.locator('.ap-desk .ap-card')).to_contain_text(text)
    # Where an account is chosen for a use, the same name stands beside the number.
    go('account_roles')
    row(w('ap.role.STOCK_WASTE')).get_by_role('button').click()
    expect(page.locator('#account')).to_contain_text('৫১০০ · বিদ্যুৎ')
    expect(page.locator('#account')).to_contain_text('৫২০০ · দোকান ভাড়া')
    # Who may only read sees the names and no button.
    page.evaluate('world.may=false')
    go('account_names')
    expect(row('৫১০০')).to_contain_text('৫১০০ · বিদ্যুৎ')
    expect(page.locator('.ap-report-row button')).to_have_count(0)
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',timeout:600000});
});
