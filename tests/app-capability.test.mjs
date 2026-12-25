import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {MENU,screenCapability,operationCapability} from '../web/app-main.js';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';

const registry=JSON.parse(readFileSync('web/preview-registry.json'));
const ws={tenant_id:'11111111-1111-4111-8111-111111111111',scope_id:'22222222-2222-4222-8222-222222222222',scope_kind:'TENANT'};
const marker={...ws,synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,
  outbound_allowed:false,operational_activation:false};
const catalog={visibility:'RELEASED_ONLY',screens:{items:{ops:['register_item']}},
  ops:Object.fromEntries(['status','my_authority','hierarchy','items','register_item'].map(k=>[k,CONSOLE_OPS[k]]))};
const grant={action_key:'RegisterItem',allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null};
const ctx={registry,marker,ws,authority:{rows:[grant]}};
const screen=(id,overrides={},cat=catalog)=>screenCapability(cat,MENU.find(r=>r.id===id),{...ctx,...overrides});

test('Capability is distinct from deployment, readable lists and unrelated grants',()=>{
  assert.equal(screen('B06'),'OPERATIONAL');
  for(const change of [{offline:true},{marker:{...marker,scope_id:ws.tenant_id}},{authority:null},
    {authority:{rows:[{...grant,allowed:false,fact:'DENY_FACT'}]}},{authority:{failed:403}},
    {authority:{rows:[{...grant,valid_to:'2020-01-01T00:00:00Z'}],now:()=>Date.UTC(2026,1)}}])
    assert.equal(screen('B06',change),'READ_ONLY');
  for(const authority of [{failed:503},{rows:[grant,grant]},{rows:[{...grant,action_key:'RegisterParty'}]},
    {rows:[{...grant,fact:'DENY_FACT'}]},{rows:[{...grant,valid_to:'unknown'}]}])
    assert.equal(screen('B06',{authority}),'VERIFICATION_FAILED');
  assert.equal(screen('B06',{reads:{items:{failed:503}}}),'VERIFICATION_FAILED');
  assert.equal(screen('B06',{}, {...catalog,screens:{}}),'READ_ONLY');
  assert.equal(screen('B06',{}, {ops:{items:CONSOLE_OPS.items},visibility:'BUILT'}),'OPEN');
  // A person who may write must not be told that a live task is off, only because its lists were not opened yet.
  assert.equal(screen('B06',{},{...catalog,visibility:'BUILT'}),'OPEN');
  assert.equal(screen('B06',{authority:null},{...catalog,visibility:'BUILT',ops:{register_item:CONSOLE_OPS.register_item}}),'BUILT_HELD');
  assert.equal(screen('B06',{reads:{items:{rows:[]}}},{ops:{items:CONSOLE_OPS.items},visibility:'BUILT'}),'READ_ONLY');
  assert.equal(screen('PB1'),'PLANNED');
  assert.equal(operationCapability({explore:catalog},'register_item',ctx),'BUILT_HELD');
  assert.equal(operationCapability(catalog,'items',ctx),'READ_ONLY');
});

test('Isolated Chromium: switching workspace clears access, verification failure cannot become a write',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os,sys
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name:
        return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    route.fulfill(path='web/'+name)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    page.evaluate("""async ([ws,marker,catalog,grant])=>{
      const {mountApp}=await import('/app-main.js');
      const app=window.front=mountApp(document.querySelector('#app'));
      await app.setProfile('BN');
      window.writes=[];
      window.openAs=mode=>{
        const id=mode==='reader'?ws.scope_id:ws.tenant_id;
        history.replaceState(null,'','#/b/'+id+'/items');
        app.connect(null);
        app.connect({workspaces:[{...ws,tenant_id:id}],post:async(op,body)=>{
          if(op==='catalog')return {status:200,body:catalog};
          if(op==='status')return {status:200,body:{rows:[{...marker,tenant_id:id}]}};
          if(op==='hierarchy')return {status:200,body:{rows:[{kind:'BUSINESS',id,label:'নদী',state:'ACTIVE'}]}};
          if(op==='items')return {status:200,body:{rows:[{kind:'UNIT',id:ws.scope_id,label:'কেজি'}]}};
          if(op==='my_authority' && body.tenant_id===id && body.input.actions.join('')===grant.action_key)
            return mode==='error'?{status:503}:{status:200,body:{rows:[mode==='writer'?grant:{...grant,allowed:false,fact:'DENY_FACT'}]}};
          writes.push(op);
          return {status:403};
        }});
      };
    }""",json.loads(sys.argv[1]))
    labels=json.loads(Path('web/app-locales.json').read_text())['messages']
    for mode,key in [('writer','OPERATIONAL'),('reader','READ_ONLY'),('error','VERIFICATION_FAILED')]:
        page.evaluate('mode=>openAs(mode)',mode)
        badge=page.locator('.ap-directory a[href$="/B06"] .ap-chip')
        expect(badge).to_be_visible()
        for lang in ['BN','ENG_BNG','EN']:
            page.evaluate('lang=>front.setProfile(lang)',lang)
            for width in [320,360,390,768,1280]:
                page.set_viewport_size({'width':width,'height':844})
                expect(badge).to_have_text(labels['ap.mstate.'+key][lang])
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                if mode=='reader' and width in (390,1280) and os.getenv('APP_SHOTS'):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'cap-{lang}-{width}.png'))
        page.locator('.ap-directory a[href$="/B06"]').click()
        toolbar=page.locator('.ap-tools')
        if mode=='writer':
            expect(toolbar.locator('.ap-add')).to_have_text('+'+toolbar.locator('.ap-add .ap-sr').inner_text())
        else:
            expect(toolbar.locator('.ap-add')).to_have_count(0)
            expect(toolbar.locator('[role=alert]' if mode=='error' else '.ap-chip-read_only')).to_be_visible()
        page.evaluate("location.hash+='/f/register_item'")
        sheet=page.locator('.ap-sheet')
        if mode=='writer':
            expect(sheet.locator('#ap-input-item_name')).to_be_visible()
        else:
            expect(sheet.locator('[role=alert]')).to_be_visible()
            expect(sheet.locator('form,button[type=submit]')).to_have_count(0)
        for lang in ['BN','ENG_BNG','EN']:
            page.evaluate('lang=>front.setProfile(lang)',lang)
            for width in [320,360,390,768,1280]:
                page.set_viewport_size({'width':width,'height':844})
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                if mode=='reader' and width in (390,1280) and os.getenv('APP_SHOTS'):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'access-{lang}-{width}.png'))
    assert not page.evaluate('writes')
    assert not errors,errors
    browser.close()
`,JSON.stringify([ws,marker,catalog,grant])],{stdio:'inherit'});
});

test('Approval overview failure and validated support-only fallback override deployment inventory',()=>{
  assert.equal(screen('O14',{}, {ops:{},approvalFailed:true}),'VERIFICATION_FAILED');
  assert.equal(screen('O14',{}, {ops:{},support:null}),'VERIFICATION_FAILED');
  assert.equal(screen('O14',{}, {ops:{},support:{current:null,versions:[],requests:[]}}),'READ_ONLY');
});
