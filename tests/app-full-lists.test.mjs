// A list the server cuts off may lack the very record that is looked for. The form then says so beside that choice (finding RC-F1: the places of a right).
// The browser part runs the real app against a scripted server.
import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('A form says it beside the choice when the list it chooses from came back full, and only then',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
words=json.loads(Path('web/app-locales.json').read_text())['messages']
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
SCRIPT=r"""async([count,lang,people,grants])=>{
  const {mountApp}=await import('/app-main.js');
  const id=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0'), T=id(1), at='2026-12-20T10:00:00Z';
  const answers={
    hierarchy:()=>[{kind:'ENTITY',id:id(2),label:'Synthetic company',state:'ACTIVE'},{kind:'BUSINESS',id:id(3),parent_id:id(2),label:'Bakery',state:'ACTIVE',subkind:'T01'}],
    status:()=>[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}],
    my_authority:input=>(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null})),
    staff:()=>[...Array.from({length:people},(_,i)=>({kind:'MEMBER',principal_id:id(20000+i),label:'Synthetic person '+(i+1),state:'ACTIVE'})),
      ...Array.from({length:grants},(_,i)=>({kind:'GRANT',id:id(30000+i),principal_id:id(20000),action_key:'RecordReceiptEvidence',effect:'ALLOW'})),{kind:'ACTION',action_key:'RecordReceiptEvidence',state:'SUPPORTED'}],
    grant_places:()=>Array.from({length:count},(_,i)=>({kind:'PLACE',scope_id:id(1000+i),scope_kind:'SITE',label:'Shop '+(i+1),entity_id:id(2),business_id:id(3),site_id:id(5000+i),location_id:null}))};
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile(lang);
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input})=>op==='catalog'
    ? {status:200,body:{as_of:at,ops:{...Object.fromEntries(Object.keys(answers).map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),grant_authority_below_root:{kind:'command',outcome:'SUPPORTED',action:'GrantAuthority'}},screens:{}}}
    : {status:200,body:{as_of:at,rows:answers[op]?.(input??{}) ?? []}}});
}"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    # 500 rights already given do not make the list of people or of rights a short one.
    for count,lang,people,grants,full in ((499,'BN',1,500,[]),(499,'BN',500,1,['subject_id']),(500,'BN',1,1,['place_id']),(500,'ENG_BNG',1,1,['place_id']),(500,'EN',1,1,['place_id'])):
        page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')
        page.set_default_timeout(10000)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',serve)
        page.goto('https://screen.invalid/#/o')
        page.evaluate(SCRIPT,[count,lang,people,grants])
        page.evaluate("location.hash='#/o/people/O08/11111111-1111-4111-8111-000000000001/f/grant_authority_below_root'")
        place=page.locator('.ap-field',has=page.locator('#ap-input-place_id'))
        expect(place).to_be_visible()
        expect(place.locator('option[value]:not([value=""])')).to_have_count(count)
        said=page.locator('.ap-field',has=page.locator('.ap-list-bound')).locator('select')
        assert [x.get_attribute('id') for x in said.all()]==['ap-input-'+x for x in full],(count,people,grants)
        if count==500:
            expect(place.locator('.ap-list-bound')).to_have_text(words['ap.pickerLimited'][lang])
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(lang,width)
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    place.scroll_into_view_if_needed()
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'full-list-{lang}-{width}.png'))
        assert not errors,errors
        page.close()
    browser.close()
`],{stdio:'inherit',timeout:300000});
});
