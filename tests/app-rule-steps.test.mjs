// The two rules of the books on one page (Center K-160, K-209 (4)), against a scripted server: what a real one does not show in one run. A server that keeps one rule only,
// an approval that counts no more, and what was typed for one rule not staying for the other. The way itself is walked in tests/app-stock-rule.test.mjs.
import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('Each rule has its own proof and its own draft, and a server with one rule is not asked for two',()=>{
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
SCRIPT=r"""async(set)=>{
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,PAPER,INTENT,RELEASE,ASK,RULE,RECEIPT]=[1,2,3,4,5,6,7].map(u), at=()=>new Date().toISOString().replace(/\.\d+Z$/,'Z'), soon=()=>new Date(Date.now()+86400000).toISOString();
  Object.assign(window,{ids:{T,PAPER,INTENT,RELEASE,ASK,RULE},sent:[],world:{two:true,step:'proof',...set}});
  const rows=name=>{
    const none={id:null,version_key:name+'/1',state:null,digest:null,intent_id:null,approval_id:null,valid_from:null,valid_to:null,created_at:at()};
    const list=[{...none,kind:'SCHEMA',state:world.step==='proof' ? 'NONE' : 'RECONCILED',action_key:name,handler_key:name,schema_version:name+'.r1'},{...none,kind:'RELEASE',id:RELEASE,version_key:'release-1',environment:'DEV'},
      {...none,kind:'PAPER',id:PAPER,state:'READY',digest:'a'.repeat(64),intent_id:INTENT,valid_to:soon()}];
    if (name==='stock' && world.done) list.push({...none,kind:'DEFINITION',id:RULE,state:'IN_FORCE',valid_from:at()});
    if (world.lapsed) list.push({...none,kind:'REQUEST',id:ASK,state:'ASK_AGAIN',intent_id:INTENT,valid_to:soon()});
    return {as_of:at(),rows:list};
  };
  const answers={
    hierarchy:()=>({rows:[]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    method_definitions:({action_key})=>!action_key ? rows('stock') : world.two===true ? rows('recipe') : {status:world.two,body:{code:world.two===400 ? 'invalid' : 'error'}},
    record_release_evidence:()=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:RECEIPT}}})};
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    const may=action=>({kind:'command',outcome:'SUPPORTED',action}), steps={record_release_evidence:'RecordEvidence',review_capability_registration:'ReviewCapabilityRegistration',register_capability:'RegisterCapability',request_method_definition:'RegisterRuleDefinition',register_method_definition:'RegisterRuleDefinition'};
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(['hierarchy','status','my_authority','method_definitions','recipes'].map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),
      open_evidence_intent:may('OpenEvidenceIntent'),register_rule_definition_evidence:may('RegisterRuleDefinitionEvidence'),...Object.fromEntries(Object.entries(steps).map(([x,a])=>[x,may(a)]))},
      screens:{method_definitions:{ops:Object.keys(steps),authority:[...new Set(Object.values(steps))]}},explore:{ops:{}}}};
    if (idempotency_key) sent.push({op,input,scope_id});
    const answer=answers[op]?.(input??{},scope_id) ?? {rows:[]};
    return answer.status ? answer : {status:200,body:answer};
  }});
}"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')
    page.set_default_timeout(10000)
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
    def go(**world):
        page.goto('https://screen.invalid/#/o/money/O23/'+ids['T']+'/f/method_definitions')
        page.reload()
        page.evaluate(SCRIPT,world)
        expect(page.locator('.ap-desk')).to_be_visible()
        expect(page.locator('#app [role=status]',has_text=w('ap.loading'))).to_have_count(0)
    # A server with both rules: the choice stands above, each rule proves itself with its own test, and a tick for one is no tick for the other.
    go()
    seen=page.locator('.ap-desk input[type=checkbox]')
    seen.check()
    page.locator('#which').select_option('recipe')
    says('ap.method.recipeLead')
    expect(seen).not_to_be_checked()
    tap('ap.method.proofNow')
    warns('ap.method.seenFirst')
    assert not page.evaluate('sent')
    for rule,test in (('recipe','recipe.method.release'),('stock','stock.valuation.release')):
        page.locator('#which').select_option(rule)
        says('ap.method.lead' if rule=='stock' else 'ap.method.recipeLead')
        seen.check()
        tap('ap.method.proofNow')
        expect(seen).not_to_be_checked()
        said=page.evaluate('sent').pop()
        assert (said['op'],said['input'])==('record_release_evidence',dict(release_id=ids['RELEASE'],environment='DEV',artifact_id=ids['PAPER'],artifact_hash='a'*64,test_key=test,result='PASS')),said
    # The first rule is in force: it opens at the other one, when there is another.
    go(done=True)
    expect(page.locator('#which')).to_have_value('recipe')
    for status in (400,422):
        go(done=True,two=status)
        expect(page.locator('#which')).to_have_count(0)
        says('ap.method.lead')
        says('ap.method.openingAfter')
    # A server in trouble is no server with one rule.
    go(done=True,two=500)
    says('ws.err.unavailable')
    expect(page.locator('.ap-desk-done')).to_have_count(0)
    # The approval came too late, or who gave it may not do so any more: said where it is asked again.
    go(step='ask',lapsed=True)
    says('ap.desk.askAgain')
    expect(page.get_by_role('button',name=w('ap.desk.ask'),exact=True)).to_be_visible()
    go(step='ask')
    expect(page.locator('#app')).not_to_contain_text(w('ap.desk.askAgain'))
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',timeout:300000});
});
