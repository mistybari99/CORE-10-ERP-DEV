// Exercise the actual app module with synthetic workspace replies. No network or signed-in account.
import { execFileSync } from 'node:child_process';
import test from 'node:test';

test('C168 scoped publication uses the approved fields and only confirms an authorized result', () => {
  execFileSync('python3', ['-c', String.raw`
import os, json, re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
business = '11111111-1111-4111-8111-111111111111'
internal = re.compile(r'\b(?:'+ '|'.join(json.loads(Path('web/preview-registry.json').read_text())['commands']) +
                      r')\b|[a-f0-9]{8}-[a-f0-9]{4}-|\bUTC\b|\w+_\w+|\d{4}-\d{2}-\d{2}T')
def check_visible(page):
    visible = page.inner_text('#app')
    match = internal.search(visible)
    assert not match,(page.url,match.group(),visible[:240])
def serve(route):
    name = route.request.url.split('/')[-1]
    if not name:
        html = Path('web/index.html').read_text().replace('src="/shell.js"', '')
        return route.fulfill(content_type='text/html',body=html)
    if name.endswith(('.css','.js','.json')):
        return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page = browser.new_page()
    page.set_default_timeout(10000)
    errors = []
    page.on('pageerror', lambda e: errors.append(e))
    page.route('**/*',serve)
    for mode in ('held','real','missing','denied','success','delayed','ungranted','failed','cross'):
        for lang in (('BN','ENG_BNG','EN') if mode=='success' else ('EN',)):
            path='https://screen.invalid/#/b/'+business+'/parties/B10'
            page.goto('https://screen.invalid/')
            page.reload()
            page.evaluate("""async ([id,mode,lang])=>{
              const {mountApp}=await import('/app-main.js');
              const front=mountApp(document.querySelector('#app'));
              window.writes=[];
              window.reads=0;
              window.postWriteReads=0;
              const read={kind:'read',outcome:'SUPPORTED'};
              const command='publish_master_attribute';
              const catalog={screens:{publications:{ops:mode==='ungranted'?[]:[command]}},ops:{status:read,my_authority:read,hierarchy:read,parties:read,
                [command]:{kind:'command',action:'PublishMasterAttribute',outcome:mode==='held'?'HELD':'SUPPORTED'}}};
              if(mode!=='missing') catalog.ops.master_attributes=read;
              const ws={tenant_id:id,scope_id:id,scope_kind:'TENANT',name:'Test'};
              const marker={...ws,synthetic:mode!=='real',environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,
                outbound_allowed:false,operational_activation:false};
              const uuid=n=>id.replace(/^./,String(n));
              window.terms={attribute_schema_id:uuid(2),scope_id:id,subject_kind:mode==='delayed'?'mdm.item_variant':'mdm.party',
                review_id:uuid(3),effective_from:'2027-04-01T10:30:00.123456+06:00'};
              const schema={...terms,id:uuid(2),kind:'SCHEMA',action_key:'PublishMasterAttribute',attribute_key:'customer_type',state:'SCHEMA',review_id:null,version:null,
                effective_from:'2026-01-01T00:00:00Z'};
              const row={...schema,...terms,id:uuid(4),kind:'APPROVAL',mine:true,used:false,state:'APPROVED'};
              const version={...schema,id:uuid(5),kind:'VERSION',state:'ACTIVE',version:'12',effective_from:'2027-04-01T04:30:00.123456Z'};
              const result=rows=>({status:200,date:'Mon, 21 Dec 2026 04:00:00 GMT',body:{rows}});
              front.connect({workspaces:[ws],post:async(op,body)=>{
                if(op==='my_authority') return result([{allowed:true,action_key:'PublishMasterAttribute'}]);
                if(op==='catalog') return {status:200,body:catalog};
                if(op==='status') return result([marker]);
                if(op==='hierarchy') return result([{kind:'BUSINESS',id,label:'Shop',state:'ACTIVE',subkind:'T01'}]);
                if(op==='master_attributes'){
                  reads++;
                  if(mode==='denied') return {status:403,body:{}};
                  if(mode==='cross'&&reads===1) await new Promise(resolve=>window.releaseRead=resolve);
                  if(writes.length && !(mode==='cross' && window.releaseWrite)){
                    const first=++window.postWriteReads===1;
                    if(mode==='failed' && first) return {status:403,body:{}};
                    return result(mode==='delayed' && first?[{...version,id:uuid(6)},{...version,scope_id:uuid(7)},
                      {...version,effective_from:'2027-04-01T04:30:00.123457Z'},{...version,state:'PENDING'}]:[version]);
                  }
                  return result([schema,row,...[{mine:false},{used:true},{kind:'VERSION'},{action_key:'Other'},{attribute_schema_id:uuid(4)},{attribute_key:'other'},{scope_id:uuid(7)},
                    {tenant_id:uuid(8)},{state:'PENDING'},{effective_from:'2027-02-31T00:00:00Z'},
                    {effective_from:'2026-01-02T00:00:00Z'},{effective_from:null},{review_id:null},
                    {subject_kind:'other'}].map(x=>({...row,...x}))]);
                }
                if(op===command){
                  writes.push(body);
                  if(mode==='cross') await new Promise(resolve=>window.releaseWrite=resolve);
                  return {status:200,body:{status:'COMMITTED',receipt:{subject_ref:uuid(5),state:'ACTIVE',command_receipt_id:uuid(9)}}};
                }
                if(op!=='parties') throw Error(op);
                return result([]);
              }});
              front.setProfile(lang);
            }""",[business,mode,lang])
            url=path+'/f/publish_master_attribute'
            page.goto(url)
            if mode=='cross':
                page.wait_for_function('!!window.releaseRead')
                page.goto(url.replace('B10','B11'))
                expect(page.locator('.ap-publication-form')).to_be_visible()
                page.evaluate('releaseRead()')
                page.goto(url)
            sheet=page.locator('.ap-sheet')
            if mode in ('held','real','missing','denied','ungranted'):
                expect(sheet.locator('button[type=submit]')).to_have_count(0)
                expect(sheet.locator('input,select')).to_have_count(0)
                if mode!='denied':
                    expect(sheet.locator('.ap-held-control')).to_be_disabled()
                    assert page.evaluate('reads')==0
                else: expect(sheet.locator('.ap-button')).to_be_visible()
                assert page.evaluate('writes')==[]
                continue
            pick=sheet.locator('select')
            expect(pick.locator('option')).to_have_count(2)
            if mode in ('delayed','failed'):
                # A preview refresh before submit must not consume the receipt verification.
                sheet.locator('.ap-again').click()
                expect(pick.locator('option')).to_have_count(2)
                assert page.evaluate('reads>=2 && writes.length===0')
            expect(sheet.locator('input,textarea')).to_have_count(0)
            submit=sheet.locator('[type=submit]')
            expect(submit).to_be_disabled()
            pick.select_option('0')
            expect(sheet.locator('.ap-publication')).to_contain_text('customer type')
            def layout(prefix):
                for width in (320,360,390,768,1280):
                    page.set_viewport_size(dict(width=width,height=850))
                    check_visible(page)
                    assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                    assert sheet.locator('button,select,a').evaluate_all('els=>els.every(e=>e.offsetWidth>=44&&e.offsetHeight>=44)')
                    if os.getenv('APP_SHOTS') and width in (390,1280) and mode=='success':
                        page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'stub-{prefix}-{lang}-{width}.png'))
            layout('publication')
            submit.click()
            if mode=='cross':
                page.wait_for_function('!!window.releaseWrite')
                page.goto(url.replace('parties/B10','items/B06'))
                expect(page.locator('.ap-publication-form')).to_be_visible()
                page.evaluate('releaseWrite();window.releaseWrite=null')
                expect(sheet.locator('.ap-publication-form')).to_have_count(0)
                expect(sheet.locator('.ap-publication')).to_have_count(1)
                page.goto(url)
            if mode=='failed':
                expect(sheet.locator('[role=alert]')).to_be_visible()
                assert page.evaluate('postWriteReads===1')
                sheet.locator('.ap-button').click()
            result=sheet.locator('.ap-publication-result')
            expect(result).to_be_visible()
            if mode=='delayed':
                expect(result.locator('.ap-publication')).to_have_count(0)
                assert page.evaluate('postWriteReads===1')
                sheet.locator('.ap-again').click()
            expect(result.locator('.ap-publication')).to_contain_text('১২' if lang=='BN' else '12',use_inner_text=True)
            expect(result).to_contain_text('১০:৩০' if lang=='BN' else '10:30',use_inner_text=True)
            if mode in ('failed','delayed'):
                assert page.evaluate('postWriteReads===2')
            assert page.evaluate('writes.length===1 && !!writes[0].idempotency_key')
            assert page.evaluate('writes[0].input')==page.evaluate('terms')
            layout('published')
    assert not errors,errors
    browser.close()
`],{stdio:['ignore','inherit','inherit']});
});
