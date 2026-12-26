// Center H-21.35 (2): the Owner's lists show what he can do. What is built but not live is one line with a count. What is only
// designed is left out until he asks for it, and the choice stays on the device. An answer that never came is said in its own words.
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import {MENU,capabilitySummary,screenState} from '../web/app-main.js';
import {placeOps} from '../web/app-actions.js';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';

test('One part refused and another not live: the screen is "not given to you yet"', () => {
  assert.equal(capabilitySummary(['BUILT_HELD','NOT_GIVEN']),'NOT_GIVEN');
  assert.equal(capabilitySummary(['NOT_GIVEN','OPEN']),'OPEN');
  assert.equal(capabilitySummary(['BUILT_HELD']),'BUILT_HELD');
});

test('The task lists: open what can be done, fold what is not live, hide what is planned', () => {
  const ops=Object.entries(CONSOLE_OPS);
  const catalog={visibility:'BUILT',ops:{...Object.fromEntries(ops.filter(([,o])=>o.outcome==='SUPPORTED')),
    // Done at one site, so the company's list of rights cannot tell. Counted as live here, whatever this server has.
    b04_record_receipt_evidence:{...CONSOLE_OPS.b04_record_receipt_evidence,outcome:'SUPPORTED'}},
    screens:{all:{ops:ops.map(([op])=>op),authority:[]}},explore:{ops:Object.fromEntries(ops.filter(([,o])=>o.outcome!=='SUPPORTED'))}};
  const owner=MENU.filter(row=>row.id[0]==='O').map(row=>[row.id,screenState(catalog,row),row.group]);
  const atPlace=placeOps.filter(op=>catalog.ops[op]?.kind==='command');
  execFileSync('python3',['-c',String.raw`
import json,os,re,sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
catalog,owner,at_place=json.loads(sys.argv[1])
words=json.loads(Path('web/app-locales.json').read_text())['messages']
shots=os.getenv('APP_SHOTS')
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
START=r"""async ([catalog,lang])=>{
  const {mountApp}=await import('/app-main.js');
  const T='11111111-1111-4111-8111-111111111111',at='2026-12-24T00:00:00Z';
  document.documentElement.dataset.theme='system';
  window.world ??= {allow:['RegisterItem','RegisterParty','RegisterBarcode'],lost:null};
  const ends={RegisterParty:'2026-12-23T00:00:00Z',RegisterBarcode:'2026-12-25T00:00:00Z'};
  window.asked=[];
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile(lang);
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input})=>{
    if(op==='catalog') return {status:200,body:catalog};
    asked.push(op);
    if(op===world.lost) throw Error('no answer');
    if(op===world.refused) return {status:403,body:{code:'not_authorized'}};
    if(op===world.slow) await new Promise(resolve=>{ const others=window.release; window.release=()=>{ world.slow=null; others?.(); resolve(); }; });  // the menu asks its questions at once
    if(op==='my_authority') return {status:200,date:'Thu, 24 Dec 2026 00:00:00 GMT',body:{rows:input.actions.map(action_key=>({action_key,allowed:world.allow.includes(action_key),fact:world.allow.includes(action_key)?'ROOT_ALLOW_FACT':'DENY_FACT',valid_to:ends[action_key]??null}))}};
    if(catalog.ops[op]?.kind!=='read') throw Error('a list never writes');
    return {status:200,body:{as_of:at,complete:true,rows:op==='status'?[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]
      :op==='hierarchy'?[{kind:'BUSINESS',id:'22222222-2222-4222-8222-222222222222',label:'Bakery',state:'ACTIVE',subkind:'T01'}]:[]}};
  }});
}"""
planned={id for id,state,_ in owner if state=='DESIGN'}
built={id for id,state,_ in owner if state=='BUILT'}
only_planned={group for _,_,group in owner}-{group for _,state,group in owner if state!='DESIGN'}
assert planned and built and at_place
with sync_playwright() as engine:
    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    context=browser.new_context(reduced_motion='reduce',viewport=dict(width=390,height=844))
    menu_of=lambda page:page.locator('.ap-directory')
    index_of=lambda page:page.locator('.ap-work-index')
    def start(lang,hash='#/o/more'):
        page=context.new_page()
        page.errors=[]
        page.on('pageerror',lambda e:page.errors.append(str(e)))
        page.route('**/*',serve)
        page.goto('https://screen.invalid/'+hash)
        page.evaluate(START,[catalog,lang])
        return page
    for lang in ('BN','ENG_BNG','EN'):
        w=lambda key:words[key][lang]
        page=start(lang)
        menu=page.locator('.ap-directory')
        expect(menu.locator('.ap-group').first).to_be_visible()
        ids=lambda: {x.split('/')[-1] for x in menu.locator('a').evaluate_all('all=>all.map(a=>a.hash)')}
        seen=lambda: {x.split('/')[-1] for x in menu.locator('a:visible').evaluate_all('all=>all.map(a=>a.hash)')}
        # Hidden by default: nothing says "designed", and the line at the end says how many there are.
        assert not ids() & planned,ids() & planned
        assert menu.get_by_text(w('ap.mstate.PLANNED')).count()==0
        assert not seen() & built,seen() & built
        folds=menu.locator('.ap-fold')
        assert folds.count()>=1 and menu.locator('.ap-fold[open]').count()==0
        expect(folds.filter(has_text=w('ap.mstate.BUILT_HELD')).first).to_be_visible()
        # The number in the line is the number of tasks in it.
        digits=lambda text:int(re.sub(r'\D','',text.translate(str.maketrans('০১২৩৪৫৬৭৮৯','0123456789'))))
        def counted(all):
            for i in range(all.count()): assert digits(all.nth(i).locator('>summary').inner_text().split('·')[-1])==all.nth(i).locator('li').count(),all.nth(i).inner_text()
        counted(folds)
        switch=page.locator('.ap-planned input')
        expect(switch).not_to_be_checked()
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
            small=page.evaluate("[...document.querySelectorAll('#app :is(a,button,input,summary)')].filter(e=>{const r=e.getBoundingClientRect();return (r.width||r.height)&&(r.width<44||r.height<44)}).map(e=>e.outerHTML.slice(0,90))")
            assert not small,(width,small)
            if shots and width in (390,1280): page.screenshot(path=f'{shots}/tasks-menu-{lang}-{width}.png',full_page=True)
        page.set_viewport_size(dict(width=390,height=844))
        for i in range(folds.count()): folds.nth(i).locator('>summary').click()
        assert built<=seen(),built-seen()
        # A search looks in the folded lines too.
        page.fill('.ap-search',w('ap.screen.O24'))
        expect(menu.locator('a[href$="/O24"]')).to_be_visible()
        page.fill('.ap-search','')
        # Asked for: they come, with their own word, and the choice is kept on this device.
        switch.check()
        expect(menu.get_by_text(w('ap.mstate.PLANNED')).first).to_be_visible()
        assert planned<=ids()
        assert page.evaluate("document.activeElement.closest('.ap-planned')!==null"),'the focus stays on the switch'
        assert not page.errors,page.errors
        page.close()
        page=start(lang)
        expect(page.locator('.ap-planned input')).to_be_checked()
        page.locator('.ap-planned input').uncheck()
        assert page.evaluate("localStorage.getItem('core10.planned')") is None
        assert not page.locator('.ap-directory').get_by_text(w('ap.mstate.PLANNED')).count()

        # "Tasks and access": what the menu learnt about rights sorts the tasks. Only the ones he can do are open.
        expect(page.locator('.ap-directory')).to_be_visible()
        page.wait_for_function("asked.includes('my_authority')")
        page.evaluate("location.hash='#/o/system/O19'")
        index=page.locator('.ap-work-index')
        can=index.locator('section',has_text=w('ap.work.can'))
        expect(can.locator('a')).to_have_count(2)       # the third right has ended
        assert {x.split('/')[-1] for x in can.locator('a').evaluate_all('all=>all.map(a=>a.hash)')}=={'register_item','register_barcode'}
        lines=index.locator('.ap-fold')
        assert index.locator('.ap-fold[open]').count()==0
        for key in ('ap.work.denied','ap.mstate.BUILT_HELD'): expect(lines.filter(has_text=w(key)).locator('>summary')).to_be_visible()
        assert not index.locator('a:visible .ap-chip-built_held').count()
        assert index.locator('section',has_text=w('ap.work.open')).count()==0,'nothing unchecked stands open'
        expect(page.locator('.ap-page')).not_to_contain_text(w('ap.mstate.PLANNED'))
        expect(page.locator('.ap-planned')).to_be_visible()
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
            if shots and width in (390,1280): page.screenshot(path=f'{shots}/tasks-access-{lang}-{width}.png',full_page=True)
        page.set_viewport_size(dict(width=390,height=844))
        lines.filter(has_text=w('ap.mstate.BUILT_HELD')).locator('>summary').click()
        expect(index.locator('.ap-chip-built_held').first).to_be_visible()

        # A task done at one branch cannot be told from the company's list, so it is never called "not given".
        page.evaluate("()=>{ for(let b; b=[...document.querySelectorAll('.ap-work-index .ap-fold button')][0];) b.click(); }")
        denied=lines.filter(has_text=w('ap.work.denied')).locator('a').evaluate_all('all=>all.map(a=>a.hash)')
        assert not {x.split('/')[-1] for x in denied} & set(at_place),denied

        # The answer about rights comes late. The menu and this page both sort themselves again when it does; nobody has to leave and come back.
        page.close()
        page=context.new_page(); page.errors=[]
        page.on('pageerror',lambda e:page.errors.append(str(e)))
        page.route('**/*',serve)
        page.goto('https://screen.invalid/#/o/more')
        page.evaluate("window.world={allow:['RegisterItem','RegisterParty','RegisterBarcode'],lost:null,slow:'my_authority'}")
        # Without the lists, so that only the rights decide where a task stands.
        few={**catalog,'ops':{op:meta for op,meta in catalog['ops'].items() if meta['kind']=='command' or op in ('status','hierarchy','my_authority')}}
        page.evaluate(START,[few,lang])
        page.wait_for_function("()=>!!window.release")
        where="()=>Object.fromEntries([...document.querySelectorAll('.ap-directory a')].map(a=>[a.hash,a.closest('.ap-fold')?.querySelector('summary').textContent.split(' · ')[0] ?? '']))"
        before=page.evaluate(where)
        page.evaluate("release()")
        page.wait_for_function("before=>JSON.stringify(("+where+")())!==JSON.stringify(before)",arg=before)
        after=page.evaluate(where)
        page.evaluate("location.hash='#/o'")
        expect(page.locator('.ap-tiles')).to_be_visible()
        page.evaluate("location.hash='#/o/more'")
        expect(menu_of(page)).to_be_visible()
        assert page.evaluate(where)==after,'the same as after leaving and coming back'
        page.close()
        page=context.new_page(); page.errors=[]
        page.on('pageerror',lambda e:page.errors.append(str(e)))
        page.route('**/*',serve)
        page.goto('https://screen.invalid/#/o')
        page.evaluate("window.world={allow:['RegisterItem','RegisterParty','RegisterBarcode'],lost:null,slow:'my_authority'}")
        page.evaluate(START,[catalog,lang])
        page.wait_for_function("()=>!!window.release")
        # On Home a group with nothing but plans is left out.
        tiles={x.split('/')[-1].lower() for x in page.locator('.ap-tiles a').evaluate_all('all=>all.map(a=>a.hash)')}
        assert only_planned and tiles and not tiles & {x.lower() for x in only_planned},tiles
        page.evaluate("location.hash='#/o/system/O19'")
        index=page.locator('.ap-work-index')
        expect(index.locator('.ap-fold',has_text=w('ap.work.open')).locator('>summary')).to_be_visible()
        assert index.locator('section',has_text=w('ap.work.can')).count()==0
        index.locator('.ap-search').fill('')
        index.locator('.ap-search').focus()
        page.evaluate("release()")
        expect(index.locator('section',has_text=w('ap.work.can')).locator('a')).to_have_count(2)
        assert page.evaluate("document.activeElement.classList.contains('ap-search')"),'the keyboard stays where it was'
        assert not page.errors,page.errors
        page.close()
        # The same with the keyboard on a task: the task moves to another group, and the keyboard goes with it.
        page=context.new_page(); page.errors=[]
        page.on('pageerror',lambda e:page.errors.append(str(e)))
        page.route('**/*',serve)
        page.goto('https://screen.invalid/#/o')
        page.evaluate("window.world={allow:['RegisterItem'],lost:null,slow:'my_authority'}")
        page.evaluate(START,[catalog,lang])
        page.wait_for_function("()=>!!window.release")
        page.evaluate("location.hash='#/o/system/O19'")
        fold=index_of(page).locator('.ap-fold',has_text=w('ap.work.open'))
        fold.locator('>summary').click()
        task=index_of(page).locator('a[href$="/f/register_item"]')
        for _ in range(20):
            if task.count(): break
            fold.locator('button').click()
        task.focus()
        page.evaluate("release()")
        expect(index_of(page).locator('section',has_text=w('ap.work.can')).locator('a')).to_have_count(1)
        assert page.evaluate("document.activeElement.hash?.endsWith('/f/register_item')"),'the keyboard stays on the task'
        assert not page.errors,page.errors
        page.close()

        # The list of businesses is live, but not for this person. That is "not given to you", never "not live yet".
        page=context.new_page(); page.errors=[]
        page.route('**/*',serve)
        page.goto('https://screen.invalid/#/o/more')
        page.evaluate("window.world={allow:[],lost:null,refused:'hierarchy'}")
        page.evaluate(START,[catalog,lang])
        fold=page.locator('.ap-directory .ap-fold',has=page.locator('a[href$="/O02"]'))
        expect(fold.locator('>summary')).to_contain_text(w('ap.mstate.NOT_GIVEN'))
        counted(page.locator('.ap-directory .ap-fold'))
        if shots: page.screenshot(path=f'{shots}/tasks-notgiven-{lang}-390.png',full_page=True)

        # Opened directly, nothing has been asked about rights. That stays so, and what is unknown is one line, not a list.
        page.close()
        page=start(lang,'#/o/system/O19')
        unknown=page.locator('.ap-work-index .ap-fold',has_text=w('ap.work.open'))
        expect(unknown.locator('>summary')).to_be_visible()
        assert unknown.get_attribute('open') is None and not page.evaluate("asked.includes('my_authority')")

        # No answer at all is not "the server did not answer properly".
        page.evaluate("world.lost='my_requests'; front.connect(null)")
        page.close()
        page=context.new_page(); page.errors=[]
        page.route('**/*',serve)
        page.goto('https://screen.invalid/#/o/approvals/O07')
        page.evaluate("window.world={allow:[],lost:'my_requests'}")
        page.evaluate(START,[catalog,lang])
        expect(page.locator('#app [role=alert]').first).to_contain_text(w('ap.why.none'))
        expect(page.locator('#app')).not_to_contain_text(w('ap.why.other'))
        if shots: page.screenshot(path=f'{shots}/tasks-noanswer-{lang}-390.png')
        page.close()
    browser.close()
`,JSON.stringify([catalog,owner,atPlace])],{stdio:['ignore','inherit','inherit']});
});
