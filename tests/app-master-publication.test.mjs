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
    for mode in ('held','real','missing','denied','success','delayed'):
        for lang in (('BN','ENG_BNG','EN') if mode=='success' else ('EN',)):
            path='https://screen.invalid/#/b/'+business+'/parties/B10'
            page.goto('https://screen.invalid/')
            page.reload()
            page.evaluate("""async ([id,mode,lang])=>{
              const {mountApp}=await import('/app-main.js');
              const front=mountApp(document.querySelector('#app'));
              window.writes=[];
              window.reads=0;
              const read={kind:'read',outcome:'SUPPORTED'};
              const command='publish_master_attribute';
              const catalog={ops:{status:read,hierarchy:read,parties:read,
                [command]:{kind:'command',action:'PublishMasterAttribute',outcome:mode==='held'?'HELD':'SUPPORTED'}}};
              if(mode!=='missing') catalog.ops.master_attributes=read;
              const ws={tenant_id:id,scope_id:id,scope_kind:'TENANT',name:'Test'};
              const marker={...ws,synthetic:mode!=='real',environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,
                outbound_allowed:false,operational_activation:false};
              const uuid=n=>id.replace(/^./,String(n));
              window.terms={attribute_schema_id:uuid(2),scope_id:id,subject_kind:'mdm.party',
                review_id:uuid(3),effective_from:'2027-04-01T10:30:00+06:00'};
              const row={kind:'APPROVAL',id:uuid(4),action_key:'PublishMasterAttribute',label:'Customer type',mine:true,used:false,state:'APPROVED',...terms};
              const version={...terms,kind:'VERSION',id:uuid(5),version:12,label:row.label,state:'ACTIVE'};
              const result=rows=>({status:200,body:{rows}});
              front.connect({workspaces:[ws],post:async(op,body)=>{
                if(op==='catalog') return {status:200,body:catalog};
                if(op==='status') return result([marker]);
                if(op==='hierarchy') return result([{kind:'BUSINESS',id,label:'Shop',state:'ACTIVE',subkind:'T01'}]);
                if(op==='master_attributes'){
                  reads++;
                  if(mode==='denied') return {status:403,body:{}};
                  if(writes.length) return result(mode==='delayed'&&reads===2?[{...version,scope_id:uuid(7)}]:[version]);
                  return result([row,...[{mine:false},{used:true},{scope_id:uuid(7)},{tenant_id:uuid(8)},{state:'PENDING'},
                     {action_key:'Other'},{effective_from:null},{review_id:null},{subject_kind:'other'}].map(x=>({...row,...x}))]);
                }
                if(op===command){
                  writes.push(body);
                  return {status:200,body:{status:'COMMITTED',receipt:{subject_ref:version.id,state:'ACTIVE',command_receipt_id:uuid(9)}}};
                }
                if(op!=='parties') throw Error(op);
                return result([]);
              }});
              front.setProfile(lang);
            }""",[business,mode,lang])
            page.goto(path)
            page.wait_for_selector('.ap-extra')
            page.locator('.ap-extra summary').click()
            page.locator('a[href$="/publish_master_attribute"]').click()
            sheet=page.locator('.ap-sheet')
            if mode in ('held','real','missing','denied'):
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
            expect(sheet.locator('input,textarea')).to_have_count(0)
            submit=sheet.locator('[type=submit]')
            expect(submit).to_be_disabled()
            pick.select_option('0')
            expect(sheet.locator('.ap-publication')).to_contain_text('Customer type')
            def layout(prefix):
                for width in (320,360,390,768,1280):
                    page.set_viewport_size(dict(width=width,height=850))
                    check_visible(page)
                    assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                    assert sheet.locator('button,select,a').evaluate_all('els=>els.every(e=>e.offsetWidth>=44&&e.offsetHeight>=44)')
                    if os.getenv('APP_SHOTS') and width in (390,1280) and mode=='success':
                        page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
            layout('publication')
            submit.click()
            result=sheet.locator('.ap-publication-result')
            expect(result).to_be_visible()
            if mode=='delayed':
                expect(result.locator('.ap-publication')).to_have_count(0)
                sheet.locator('.ap-button').click()
            expect(result.locator('.ap-publication')).to_contain_text('১২' if lang=='BN' else '12',use_inner_text=True)
            expect(result).to_contain_text('১০:৩০' if lang=='BN' else '10:30',use_inner_text=True)
            assert page.evaluate('writes.length===1 && !!writes[0].idempotency_key')
            assert page.evaluate('writes[0].input')==page.evaluate('terms')
            layout('published')
    assert not errors,errors
    browser.close()
`],{stdio:['ignore','inherit','inherit']});
});
