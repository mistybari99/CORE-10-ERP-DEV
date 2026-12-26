// The list of accounts of the books (Center K-189 (2), K-196): written, asked for, read by another person, started. O23 and the approvals.
// The browser part runs the real app against a scripted server. The commands and the read are proven by tests/app-charts.test.mjs of the console.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {chartAsked,chartBooks,chartNow,nextNumber,purposeText,refusalText} from '../web/app-buying.js';
import {deskReady,stepOps} from '../web/app-actions.js';
import {MENU,screenOps} from '../web/app-main.js';

const NOW=Date.parse('2026-12-26T10:00:00Z'), soon='2026-12-26T12:00:00Z', past='2026-12-26T09:00:00Z';
const chart=(version_key,state='CURRENT')=>({kind:'CHART',id:'c'+version_key,chart_key:version_key.split('/')[0],version_key,state,artifact_id:'a'+version_key});
const next=(version_key)=>({kind:'NEXT',id:null,chart_key:version_key.split('/')[0],version_key,state:'OPEN'});
const paper=(version_key,state='READY',more={})=>({kind:'PAPER',id:'p'+version_key,chart_key:version_key.split('/')[0],version_key,state,artifact_id:'p'+version_key,valid_to:soon,...more});
const request=(version_key,state,more={})=>({kind:'REQUEST',id:'r'+version_key,chart_key:version_key.split('/')[0],version_key,state,artifact_id:'p'+version_key,approval_id:null,valid_to:soon,...more});

test('The page is one task under the books, and its steps are not tasks of their own',()=>{
  const ops={charts:{kind:'read',outcome:'SUPPORTED'},...Object.fromEntries(['request_chart_definition','register_chart_definition'].map(x=>[x,{kind:'command',outcome:'SUPPORTED',action:'RegisterRuleDefinition'}]))};
  assert.ok(screenOps({ops},MENU.find(x=>x.id==='O23')).includes('charts'));
  assert.equal(deskReady({ops:{}},'charts'),false);
  assert.equal(deskReady({ops},'request_chart_definition'),true);
  for (const op of ['request_chart_definition','register_chart_definition']) assert.ok(stepOps.includes(op));
});
test('The next version, its paper and its approval are found among the rows, and nothing that has ended counts',()=>{
  const of=(rows,which)=>{ const {step,version,key,last,before}=chartNow(rows,NOW,which); return [step,version,key,last?.version_key,before]; };
  assert.deepEqual(of([]),['write','accounts/1','accounts',undefined,null]);
  assert.deepEqual(of([paper('bakery/1')]),['ask','bakery/1','bakery',undefined,null]);
  assert.deepEqual(of([paper('bakery/1','INVALID'),paper('bakery/1','READY',{valid_to:past})]),['write','accounts/1','accounts',undefined,null]);
  const two=[chart('bakery/2','ENDED'),chart('bakery/10'),chart('bakery/9','ENDED'),next('bakery/11')];
  assert.deepEqual(of(two),['write','bakery/11','bakery','bakery/10',null]);                        // ten comes after nine
  assert.deepEqual(of([...two,paper('bakery/10','REGISTERED')]),['write','bakery/11','bakery','bakery/10',null]);
  assert.equal(of([...two,paper('bakery/11'),request('bakery/11','SUBMITTED')])[0],'answer');
  assert.equal(of([...two,paper('bakery/11'),request('bakery/11','APPROVED',{approval_id:'x'})])[0],'start');
  assert.deepEqual(of([...two,paper('bakery/11'),request('bakery/11','APPROVED',{approval_id:'x',valid_to:past})])[0],'ask');
  assert.deepEqual(of([...two,paper('bakery/11'),request('bakery/11','ASK_AGAIN')]),['ask','bakery/11','bakery','bakery/10','ASK_AGAIN']);
  assert.deepEqual(of([...two,paper('bakery/11'),request('bakery/11','REJECTED'),request('bakery/11','SUBMITTED',{valid_to:past})]),['ask','bakery/11','bakery','bakery/10','REJECTED']);
  // The paper of a request is the one that was asked about, also when a newer one lies beside it.
  assert.equal(chartNow([paper('bakery/1','READY',{artifact_id:'newer'}),paper('bakery/1'),request('bakery/1','SUBMITTED')],NOW).paper.artifact_id,'pbakery/1');
  assert.equal(chartNow([paper('bakery/1','READY',{artifact_id:'newer'}),paper('bakery/1')],NOW).paper.artifact_id,'newer');
  // Two companies may keep two lists. The one asked for is shown; one nobody keeps is not.
  const both=[chart('shop/1'),chart('bakery/1'),next('bakery/2'),next('shop/2')];
  assert.deepEqual([of(both)[2],of(both,'bakery')[2],of(both,'other')[2]],['shop','bakery','shop']);
});
test('Each company has the list in its books, waits for it, or does not have it',()=>{
  const at={id:'c2',chart_key:'bakery'}, firm=(id,revision,state='ACTIVE')=>({kind:'ENTITY',id,entity_id:id,label:id,state,revision}), plan=(entity_id,revision,definition_id,label)=>({kind:'PLAN',entity_id,revision,definition_id,label});
  const ask=(entity_id,state,more={})=>({kind:'APPROVAL',action_key:'PublishChartOfAccounts',entity_id,definition_id:'c2',revision:1,state,used:false,review_id:null,...more});
  const of=rows=>chartBooks(rows,at).map(x=>[x.id,x.taken,x.asked?.state ?? null,x.lapsed]);
  assert.deepEqual(of([firm('a','0'),firm('b','1'),firm('closed','1','CLOSED'),plan('b',1,'c2','bakery/2')]),[['a',false,null,false],['b',true,null,false]]);
  assert.deepEqual(of([firm('a',10),plan('a',9,'c2','bakery/2'),plan('a',10,'c1','bakery/1')]),[['a',false,null,false]]);      // the newest plan counts, and ten is after nine
  assert.deepEqual(of([firm('a',1),plan('a',1,'x','shop/1')]),[]);                                                             // it keeps another list
  assert.deepEqual(of([firm('a',1),plan('a',1,'c1','bakery/1'),ask('a','SUBMITTED')]),[['a',false,'SUBMITTED',false]]);
  assert.deepEqual(of([firm('a',1),ask('a','APPROVED',{review_id:'r'})]),[['a',false,'APPROVED',false]]);
  for (const x of [ask('a','APPROVED'),ask('a','APPROVED',{review_id:'r',used:true}),ask('a','SUBMITTED',{revision:0}),ask('a','SUBMITTED',{definition_id:'c1'}),ask('b','SUBMITTED'),ask('a','SUBMITTED',{action_key:'DefineFiscalPeriod'}),ask('a','REJECTED')])
    assert.deepEqual(of([firm('a',1),x]),[['a',false,null,false]]);
  assert.deepEqual(of([firm('a',1),ask('a','ASK_AGAIN')]),[['a',false,null,true]]);
  assert.equal(refusalText('chart_revision_changes_account'),'ap.no.chartOther');
  assert.equal(refusalText('chart_revision_not_next'),'ap.no.changed');
});
test('A new account gets the next free number of its kind',()=>{
  const a=(account_code,account_kind)=>({account_code,account_kind});
  assert.equal(nextNumber('ASSET',[]),'1000');
  assert.equal(nextNumber('EXPENSE',[]),'5000');
  assert.equal(nextNumber('EXPENSE',[a('5100','EXPENSE'),a('5200','EXPENSE'),a('4000','INCOME')]),'5210');
  assert.equal(nextNumber('EXPENSE',[a('5100','EXPENSE'),a('5110','ASSET')]),'5120');                // taken by another kind
  assert.equal(nextNumber('INCOME',[a('sales','INCOME'),a('4000','EXPENSE')]),'4010');
});
test('Whoever decides gets the accounts of the very list that was asked, and what is new in it',async()=>{
  const rows=[chart('bakery/1'),next('bakery/2'),paper('bakery/2'),request('bakery/2','SUBMITTED')], one={account_code:'1000'}, two={account_code:'5000'};
  const asked=[], ask=async input=>{ asked.push(input); return {rows:rows.map(x=>({...x,accounts:input.artifact_id===x.artifact_id && x.artifact_id ? x.kind==='CHART' ? [one] : [one,two] : null}))}; };
  assert.deepEqual(await chartAsked(ask,{request_id:'rbakery/2',action_key:'RegisterRuleDefinition',document:null}),{accounts:[one,two].map(x=>({...x,purpose:undefined})),known:[{...one,purpose:undefined}],version:2,before:1});
  assert.deepEqual(await chartAsked(ask,{request_id:'x',action_key:'PublishChartOfAccounts',document:{account_definition_ref:'cbakery/1'}}),{accounts:[{...one,purpose:undefined}],known:undefined,version:1,before:undefined});
  asked.length=0;
  assert.equal(await chartAsked(ask,{request_id:'a rule for stock',action_key:'RegisterRuleDefinition',document:null}),null);
  assert.deepEqual(asked,[{}]);
});
test('What an account is for goes in with the list and comes out beside its number',async()=>{
  const lines=[{account_code:'5110',purpose:'দোকান ভাড়া: মাসে একবার'},{account_code:'511',purpose:'Gas'},{account_code:'1000'}];
  assert.equal(purposeText(lines),'5110: দোকান ভাড়া: মাসে একবার\n511: Gas');
  assert.equal(purposeText([{account_code:'1000'}]),'');
  // The server takes 4000 characters. What was written first gives way, whole lines at a time.
  const many=purposeText(Array.from({length:100},(_,i)=>({account_code:String(5000+i),purpose:'x'.repeat(60)}))).split('\n');
  assert.ok(many.join('\n').length<=4000 && many.length===59 && many[0].startsWith('5000: ') && many.every(x=>x.length===66));
  const row={...paper('bakery/1'),source_description:purposeText(lines)}, rows=[row,request('bakery/1','SUBMITTED',{source_description:row.source_description})];
  const got=await chartAsked(async()=>({rows:rows.map(x=>({...x,accounts:lines.map(({account_code})=>({account_code}))}))}),{request_id:'rbakery/1',action_key:'RegisterRuleDefinition'});
  assert.deepEqual(got.accounts,[{account_code:'5110',purpose:'দোকান ভাড়া: মাসে একবার'},{account_code:'511',purpose:'Gas'},{account_code:'1000',purpose:undefined}]);
});
test('What is new is what the server says is new, for a company beside its own books',async()=>{
  const charts=[1,2,3].map(n=>({...chart('bakery/'+n),accounts:Array.from({length:n},(_,i)=>({account_code:String(i+1)}))})), ask=async()=>({rows:[...charts,{...chart('other/2'),accounts:[]}]});
  const of=async (new_accounts,action_key='PublishChartOfAccounts')=>{ const x=await chartAsked(ask,{request_id:'x',action_key,new_accounts,document:{entity_id:'e',account_definition_ref:'cbakery/3'}});
    return [x.known?.map(y=>y.account_code).join(''),x.before,x.accounts.map(y=>y.purpose ?? '-').join('|')]; };
  // Two versions at once: each account has the words of its own paper. A text that names no account says nothing about one.
  assert.deepEqual(await of([{account_code:'2',purpose:'1: Cash\n2: Rent'},{account_code:'3',purpose:'A list of accounts'}]),['1',undefined,'-|Rent|-']);
  assert.deepEqual(await of([{account_code:'1',purpose:null},{account_code:'2',purpose:null},{account_code:'3',purpose:null}]),[undefined,undefined,'-|-|-']);     // the first list of a company: nothing to compare
  assert.deepEqual(await of([]),['123',undefined,'-|-|-']);
  for (const older of [undefined,null]) assert.deepEqual(await of(older),['12',2,'-|-|-']);          // a server that does not say: the version before
});
test('Accounts are added, read by another person and started on the page, and nobody meets a code of the system',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os,re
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
  const [T,E,CHART,PAPER,INTENT,ASK,YES,RECEIPT]=[1,2,3,4,5,6,7,8].map(u), at=()=>new Date().toISOString().replace(/\.\d+Z$/,'Z'), day=86400000;
  const a=(account_code,account_kind,parent_code=null)=>({account_code,account_kind,currency:null,parent_code});
  Object.assign(window,{ids:{T,E,CHART,PAPER,INTENT,ASK,YES,RECEIPT},sent:[],world:{me:'keeper',may:true,refuse:{},plans:[],gives:[],charts:[{n:1,accounts:[a('1000','ASSET'),a('1100','ASSET','1000'),{...a('5100','EXPENSE'),account_names:{BN:'বিদ্যুৎ বিল',EN:'Electricity',ENG_BNG:'Electricity'}}]}],papers:[],requests:[]}});
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }
  const none={artifact_id:null,digest:null,intent_id:null,approval_id:null,mine:null,valid_from:null,valid_to:null,created_at:null,accounts:null};
  const rows=artifact=>{
    const told=(id,accounts)=>({artifact_id:id,source_description:world.silent ? undefined : world.papers.find(p=>p.id===id || 'chart'+p.n===id)?.said ?? 'Synthetic paper',account_count:accounts.length,accounts:id===artifact && !world.torn ? accounts : null}), c=world.charts, list=[];
    for (const x of [...c].reverse()) list.push({...none,kind:'CHART',id:CHART.slice(0,-1)+x.n,chart_key:'bakery',version_key:'bakery/'+x.n,state:'CURRENT',valid_from:at(),...told('chart'+x.n,x.accounts)});
    if (c.length) list.push({...none,kind:'NEXT',id:null,chart_key:'bakery',version_key:'bakery/'+(c.length+1),state:'OPEN'});
    if (world.second) list.push({...none,kind:'CHART',id:CHART.slice(0,-1)+'9',chart_key:'shop',version_key:'shop/1',state:'CURRENT',valid_from:at(),...told('shop1',[a('1900','ASSET')])},{...none,kind:'NEXT',id:null,chart_key:'shop',version_key:'shop/2',state:'OPEN'});
    for (const x of [...world.papers].reverse()) list.push({...none,kind:'PAPER',id:x.id,chart_key:x.key,version_key:x.version,state:x.state ?? (c.length>=x.n ? 'REGISTERED' : 'READY'),digest:x.hash,intent_id:INTENT,mine:true,valid_to:new Date(Date.now()+7*day).toISOString(),...told(x.id,x.accounts)});
    for (const x of [...world.requests].reverse()) list.push({...none,kind:'REQUEST',id:x.id,chart_key:x.key,version_key:x.version,state:x.state,digest:x.hash,intent_id:INTENT,approval_id:x.state==='APPROVED' && !x.used ? YES : null,mine:world.me==='keeper',valid_to:x.until,...told(x.paper,world.papers.find(p=>p.id===x.paper).accounts)});
    return list;
  };
  const command=receipt=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:RECEIPT,...receipt}}});
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:world.may,fact:world.may ? 'ROOT_ALLOW_FACT' : 'NO_FACT',valid_to:null}))}),
    charts:({artifact_id})=>world.closed ? {status:403,body:{code:'forbidden'}} : ({as_of:at(),rows:rows(artifact_id)}),
    review_subject:({request_id})=>{ const g=world.gives.find(x=>x.id===request_id);
      if (g) return {request_id,action_key:'PublishChartOfAccounts',state:g.state,mine:world.me==='keeper',involved:false,asked_at:at(),valid_until:g.valid_until,names:[{id:E,kind:'ENTITY',label:'Synthetic company'}],
        document:{entity_id:E,revision:g.revision+6,account_definition_ref:g.account_definition_ref,effective_from:g.effective_from,reason:g.reason}};
      const x=world.requests.find(x=>x.id===request_id); return {request_id,action_key:'RegisterRuleDefinition',state:x.state,mine:world.me==='keeper',involved:false,asked_at:at(),valid_until:x.until,document:null,names:[]}; },
    b04_books:()=>world.noBooks ? {status:403,body:{code:'forbidden'}} : ({as_of:at(),rows:[{kind:'ENTITY',id:E,entity_id:E,label:'Synthetic company',state:'ACTIVE',revision:world.plans.length},
      ...world.plans.map((x,i)=>({kind:'PLAN',id:RECEIPT,entity_id:E,definition_id:x.account_definition_ref,label:'bakery/'+(i+1),revision:i+1})),
      ...[...world.gives].reverse().map(x=>({kind:'APPROVAL',id:x.id,entity_id:E,definition_id:x.account_definition_ref,action_key:'PublishChartOfAccounts',state:x.state,revision:x.revision,effective_from:x.effective_from,review_id:x.state==='APPROVED' ? YES : null,used:!!x.used,mine:world.me==='keeper'}))]}),
    b04_request_chart_approval:x=>{ world.gives.push({...x,id:ASK,state:'SUBMITTED'}); return command({request_id:ASK}); },
    b04_publish_chart_of_accounts:x=>{ world.gives.at(-1).used=true; world.plans.push(x); return command({account_plan_id:RECEIPT}); },
    open_evidence_intent:x=>{ world.intent=x; return command({intent_id:INTENT}); },
    register_rule_definition_evidence:x=>{
      const text=new TextDecoder().decode(Uint8Array.from(atob(x.content_base64),c=>c.charCodeAt(0))), doc=JSON.parse(text);
      world.papers.push({id:'paper'+(world.papers.length+1),key:doc.chart_key,version:world.intent.version_key,n:Number(world.intent.version_key.split('/')[1]),hash:x.expected_content_hash,accounts:doc.accounts,doc,said:x.source_description,...(world.spoil ? {state:'INVALID'} : {})});
      return command({artifact_id:'paper'+world.papers.length}); },
    request_chart_definition:x=>{ const p=world.papers.findLast(p=>p.id===x.artifact_id), id=ASK.slice(0,-1)+(world.requests.length+1);
      world.requests.push({id,key:x.chart_key,version:x.version_key,state:'SUBMITTED',hash:x.artifact_hash,paper:p.id,until:x.valid_until}); return command({request_id:id}); },
    register_chart_definition:x=>{ const q=world.requests.at(-1); q.used=true; world.charts.push({n:world.charts.length+1,accounts:world.papers.find(p=>p.id===q.paper).accounts}); return command({definition_id:CHART}); }};
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    const may=action=>({kind:'command',outcome:'SUPPORTED',action}), own=world.me==='keeper';
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(['hierarchy','status','my_authority','charts','review_subject','reviews','b04_books'].map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),
      open_evidence_intent:may('OpenEvidenceIntent'),register_rule_definition_evidence:may('RegisterRuleDefinitionEvidence'),request_chart_definition:may('RegisterRuleDefinition'),register_chart_definition:may('RegisterRuleDefinition'),
      b04_request_chart_approval:may('PublishChartOfAccounts'),b04_publish_chart_of_accounts:may('PublishChartOfAccounts')},
      screens:{charts:{ops:['request_chart_definition','register_chart_definition'],authority:['RegisterRuleDefinition','RegisterRuleDefinitionEvidence','PublishChartOfAccounts']}},explore:{ops:{}}}};
    if (idempotency_key) { sent.push({op,input,scope_id,key:idempotency_key}); if (world.refuse[op]) return {status:409,body:{code:'conflict',reason:world.refuse[op]}}; }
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
    def go(op='charts',where='money/O23'):
        world,done=page.evaluate('[world,sent]')
        page.goto('https://screen.invalid/#/o/'+where+('' if where=='money/O23' else '/f/'+op))
        page.reload()
        page.evaluate(SCRIPT,[world,done])
        if where=='money/O23':
            page.wait_for_selector('#app details')
            page.evaluate("document.querySelectorAll('#app details').forEach(d=>{ d.open=true; })")     # the list of the books is this screen itself; its other tasks are folded
            page.locator('#app a[href*="/f/'+op+'"]').first.click()
        expect(page.locator('.ap-desk')).to_be_visible()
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
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','ASSET','EXPENSE','[object','bakery'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'chart-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))
    last=lambda:page.evaluate('sent').pop()
    count=lambda op:len([x for x in page.evaluate('sent') if x['op']==op])

    # What is there stands in sight, with what each account is.
    go()
    expect(row('৫১০০')).to_contain_text(w('ws.value.EXPENSE'))
    expect(row('১১০০')).to_contain_text(w('ap.chart.under').replace('{name}','১০০০'))
    expect(row('৫১০০')).to_contain_text('৫১০০ · বিদ্যুৎ বিল')          # where the server says the name of an account, it stands beside the number
    says('ap.chart.next')
    look('list')
    # The company's books do not have the list yet. They take it from a day on, after another person agreed.
    expect(page.locator('.ap-buy-send')).to_have_count(0)            # first what is open, then more accounts
    tap_give=lambda key:page.get_by_role('button',name=w(key)+' · Synthetic company',exact=True).click()
    tap_give('ap.chart.give')
    page.locator('#day').fill('')
    tap('ap.desk.ask')
    warns('ap.chart.dayRule')
    page.locator('#day').fill('2026-12-01')
    tap('ap.desk.ask')
    warns('ap.desk.reasonRule')
    page.locator('#reason').fill('Synthetic: the accounts of the bakery')
    look('give')
    page.evaluate("world.refuse={b04_request_chart_approval:'chart_revision_changes_account'}")
    tap('ap.desk.ask')
    warns('ap.no.chartOther')
    expect(page.locator('#reason')).to_have_value('Synthetic: the accounts of the bakery')
    page.evaluate('world.refuse={}')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    said=page.evaluate('sent').pop()['input']
    assert said.pop('valid_until') and said==dict(entity_id=ids['E'],revision=0,account_definition_ref=ids['CHART'][:-1]+'1',effective_from='2026-12-01',reason='Synthetic: the accounts of the bakery'),said
    tap('ap.back')
    expect(row('Synthetic company')).to_contain_text(w('ap.chart.waits'))
    # Who decides reads whose books, from when, why, and every account; how many lists came before is no matter of theirs.
    page.evaluate("world.me='reviewer'")
    go('review_subject/'+ids['ASK'],'approvals/O06/'+ids['T'])
    expect(page.locator('.ap-subject .ap-report-row')).to_have_count(3)
    for text in ('Synthetic company','Synthetic: the accounts of the bakery',w('ap.chart.version').replace('{n}','১')): expect(page.locator('.ap-subject')).to_contain_text(text)
    expect(page.locator('.ap-subject dt',has_text=re.compile('^'+w('ap.recipe.version')+'$'))).to_have_count(0)
    expect(page.locator('.ap-subject [role=note]')).to_have_count(0)
    page.evaluate("world.me='keeper',world.gives[0].state='ASK_AGAIN'")
    go()
    tap_give('ap.chart.give')
    says('ap.desk.askAgain')
    page.evaluate("world.gives[0].state='APPROVED',world.me='reviewer'")
    tap('ap.back')
    tap('ap.again')
    tap_give('ap.chart.look')
    says('ap.desk.askerFinishes')
    page.evaluate("world.me='keeper'")
    tap('ap.desk.checkApproval')
    expect(page.locator('.ap-buy-send')).to_have_count(1)
    tap('ap.chart.takeNow')
    says('ap.chart.taken')
    said=page.evaluate('sent').pop()
    assert (said['op'],said['input'])==('b04_publish_chart_of_accounts',dict(entity_id=ids['E'],revision=0,account_definition_ref=ids['CHART'][:-1]+'1',effective_from='2026-12-01',review_id=ids['YES'])),said
    look('taken')
    tap('ap.back')
    expect(row('Synthetic company').get_by_role('button')).to_have_count(0)
    expect(page.locator('.ap-buy-send')).to_have_count(1)
    # Who may not read the books of the company is not told about them, and the list stays.
    page.evaluate('world.noBooks=true')
    tap('ap.again')
    expect(row('৫১০০')).to_have_count(1)
    expect(row('Synthetic company')).to_have_count(0)
    page.evaluate('world.noBooks=false')
    # A list whose accounts cannot be read is no list to go on from.
    page.evaluate('world.torn=true')
    tap('ap.again')
    warns('ws.err.unavailable')
    page.evaluate('world.torn=false')
    tap('ap.retry')
    expect(row('৫১০০')).to_have_count(1)
    # Two accounts are added. The number is worked out, and one's own may stand in its place.
    tap('ap.chart.add')
    tap('ap.desk.ask')
    warns('ap.chart.kindRule')
    page.locator('#kind-0').select_option('EXPENSE')
    expect(page.locator('#number-0')).to_have_value('৫১১০')
    tap('ap.desk.ask')
    warns('ap.chart.purposeRule')
    page.locator('#purpose-0').fill('  দোকান   ভাড়া ')
    page.locator('#kind-0').select_option('ASSET')
    expect(page.locator('#number-0')).to_have_value('১১১০')
    page.locator('#kind-0').select_option('EXPENSE')
    tap('ap.chart.more')
    page.locator('#kind-1').select_option('EXPENSE')
    expect(page.locator('#number-1')).to_have_value('৫১২০')          # the first new one counts too
    tap('ap.desk.ask')
    warns('ap.chart.purposeRule')
    page.locator('#purpose-1').fill('গ্যাস বিল')
    page.locator('#number-1').fill('')
    tap('ap.desk.ask')
    warns('ap.chart.numberRule')
    page.locator('#number-1').fill('৫১০০')
    tap('ap.desk.ask')
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w('ap.chart.twice').replace('{n}','৫১০০ · বিদ্যুৎ বিল'))
    page.locator('#number-1').fill('৫৩০০')
    page.locator('#kind-1').select_option('INCOME')
    expect(page.locator('#number-1')).to_have_value('৫৩০০')          # a number of one's own stays
    page.locator('#kind-1').select_option('EXPENSE')
    look('form')
    assert count('open_evidence_intent')==0
    # The paper goes in, the question is refused: the page goes on with the paper, and does not hand in a second one.
    page.evaluate("world.refuse={request_chart_definition:'something_else'}")
    tap('ap.desk.ask')
    warns('ap.no.other')
    says('ap.chart.paper')
    expect(row('৫৩০০')).to_contain_text(w('ap.chart.new'))
    expect(row('৫৩০০')).to_contain_text('গ্যাস বিল')
    assert page.evaluate('world.papers[0].said')=='5110: দোকান ভাড়া\n5300: গ্যাস বিল',page.evaluate('world.papers[0].said')
    expect(row('১০০০').first.locator('.ap-chip')).to_have_count(0)
    doc=page.evaluate('world.papers[0].doc')
    a=lambda c,k,p=None:dict(account_code=c,account_kind=k,currency=None,parent_code=p)
    assert doc==dict(schema_version='b04.chart_of_accounts.r1',chart_key='bakery',scope_id=ids['T'],accounts=[a('1000','ASSET'),a('1100','ASSET','1000'),a('5100','EXPENSE'),a('5110','EXPENSE'),a('5300','EXPENSE')]),doc
    intent=page.evaluate("sent.find(x=>x.op==='open_evidence_intent').input")
    assert (intent['intent_kind'],intent['target_key'],intent['version_key'],intent['target_digest'])==('RULE_DEFINITION','account_definition_ref','bakery/2',page.evaluate('world.papers[0].hash')),intent
    look('paper')
    page.evaluate('world.refuse={}')
    # The list can still be changed before anybody is asked: what is new comes back, what was there does not.
    tap('ap.chart.rewrite')
    expect(page.locator('.ap-buy-line')).to_have_count(2)
    expect(page.locator('#purpose-1')).to_have_value('গ্যাস বিল')
    page.locator('.ap-buy-line').nth(1).get_by_role('button',name=w('ap.chart.drop'),exact=True).click()
    expect(page.locator('.ap-buy-line')).to_have_count(1)
    expect(page.locator('#number-0')).to_have_value('৫১১০')
    tap('ap.back')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    assert count('register_rule_definition_evidence')==1
    said=last()
    assert said['op']=='request_chart_definition' and {k:v for k,v in said['input'].items() if k!='valid_until'}==dict(chart_key='bakery',version_key='bakery/2',artifact_id='paper1',artifact_hash=page.evaluate('world.papers[0].hash'),intent_id=ids['INTENT']),said
    expect(page.locator('.ap-buy-send')).to_have_count(1)
    look('waiting')
    # Another person reads every account, the new ones first, before the vote.
    page.evaluate("world.me='reviewer'")
    request=page.evaluate('world.requests[0].id')
    go('review_subject/'+request,'approvals/O06/'+ids['T'])
    rows=page.locator('.ap-subject .ap-report-row')
    expect(rows).to_have_count(5)
    expect(rows.nth(0)).to_contain_text('৫১১০')
    expect(rows.nth(0)).to_contain_text('দোকান ভাড়া')
    expect(rows.nth(1)).to_contain_text('গ্যাস বিল')
    expect(page.locator('.ap-subject')).to_contain_text(w('ap.chart.newWhy').replace('{n}','১'))
    expect(page.locator('.ap-subject')).not_to_contain_text(w('ap.chart.unsaid'))
    expect(rows.nth(1)).to_contain_text(w('ap.chart.new'))
    expect(rows.nth(2).locator('.ap-chip')).to_have_count(0)
    expect(page.locator('.ap-subject')).to_contain_text(w('ap.chart.version').replace('{n}','২'))
    expect(page.locator('.ap-subject')).not_to_contain_text(w('ap.desk.noPaper'))
    look('subject')
    # Where nobody wrote what a new account is for, whoever decides is told so. The old ones are not asked about.
    page.evaluate('world.silent=true')
    go('review_subject/'+request,'approvals/O06/'+ids['T'])
    expect(page.locator('.ap-subject .ap-report-row',has_text=w('ap.chart.unsaid'))).to_have_count(2)
    look('unsaid')
    page.evaluate('Object.assign(world,{torn:true,silent:false})')
    go('review_subject/'+request,'approvals/O06/'+ids['T'])
    expect(page.locator('.ap-subject [role=alert]')).to_contain_text(w('ap.chart.unread'))
    page.evaluate('Object.assign(world,{torn:false,closed:true})')
    go('review_subject/'+request,'approvals/O06/'+ids['T'])
    expect(page.locator('.ap-subject')).to_contain_text(w('ap.desk.noPaper'))
    # It was not approved: said, with the list still there to ask again.
    page.evaluate("Object.assign(world,{closed:false,me:'keeper'}),world.requests[0].state='REJECTED'")
    go()
    says('ap.chart.refused')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    # Approved. Only who asked starts it.
    page.evaluate("world.requests[1].state='APPROVED',world.me='reviewer'")
    go()
    says('ap.desk.askerFinishes')
    expect(page.get_by_role('button',name=w('ap.chart.startNow'),exact=True)).to_have_count(0)
    page.evaluate("world.me='keeper'")
    go()
    expect(page.locator('.ap-buy-send')).to_have_count(1)
    look('approved')
    tap('ap.chart.startNow')
    expect(page.locator('.ap-desk-done')).to_contain_text(w('ap.chart.saved').split('{time}')[0])
    said=last()
    assert said['op']=='register_chart_definition' and set(said['input'])=={'approval_id','effective_from'} and said['input']['approval_id']==ids['YES'],said
    expect(page.locator('details .ap-report-row')).to_have_count(5)
    assert count('register_chart_definition')==1
    look('started')
    # A paper the server cannot use is no list to ask with.
    page.evaluate('world.spoil=true')
    tap('ap.chart.add')
    page.locator('#kind-0').select_option('EQUITY')
    page.locator('#purpose-0').fill('মালিকের মূলধন')
    expect(page.locator('#number-0')).to_have_value('৩০০০')
    asked=count('request_chart_definition')
    tap('ap.desk.ask')
    warns('ap.chart.notTaken')
    assert count('request_chart_definition')==asked
    page.evaluate('world.spoil=false')
    # A workspace without a list writes the first one. The key is no question of a person.
    page.evaluate('Object.assign(world,{charts:[],papers:[],requests:[]})')
    go()
    says('ap.chart.first')
    page.locator('#kind-0').select_option('ASSET')
    expect(page.locator('#number-0')).to_have_value('১০০০')
    page.locator('#purpose-0').fill('হাতে নগদ')
    look('first')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    assert last()['input']['version_key']=='accounts/1'
    # A list handed in elsewhere is changed here: which account stands under which, and its money, are not lost on the way.
    page.evaluate('''()=>{ const a=(account_code,account_kind,parent_code=null,currency=null)=>({account_code,account_kind,currency,parent_code}), old=[a('1000','ASSET')];
      Object.assign(world,{charts:[{n:1,accounts:old}],requests:[],papers:[{id:'paper1',key:'bakery',version:'bakery/2',n:2,hash:'b'.repeat(64),accounts:[...old,a('1200','ASSET','1000','BDT')]}]}); }''')
    go()
    tap('ap.chart.rewrite')
    page.locator('#purpose-0').fill('ব্যাংকে টাকা')
    tap('ap.chart.more')
    page.locator('#kind-1').select_option('EXPENSE')
    page.locator('#purpose-1').fill('বেতন')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    assert page.evaluate('world.papers.at(-1).doc.accounts')==[a('1000','ASSET'),dict(a('1200','ASSET','1000'),currency='BDT'),a('5000','EXPENSE')],page.evaluate('world.papers.at(-1).doc.accounts')
    # The server takes five hundred accounts and no more: said before anything is sent.
    page.evaluate("Object.assign(world,{requests:[],papers:[],charts:[{n:1,accounts:Array.from({length:500},(_,i)=>({account_code:String(1000+i),account_kind:'ASSET',currency:null,parent_code:null}))}]})")
    go()
    tap('ap.chart.add')
    page.locator('#kind-0').select_option('EXPENSE')
    page.locator('#purpose-0').fill('বেতন')
    asked=count('open_evidence_intent')
    tap('ap.desk.ask')
    warns('ap.chart.tooMany')
    # What does not fit beside the paper is said, never cut off.
    page.evaluate("world.charts[0].accounts.length=1")
    go()
    tap('ap.chart.add')
    for i in range(62):
        if i: tap('ap.chart.more')
        page.locator(f'#kind-{i}').select_option('EXPENSE')
        page.locator(f'#purpose-{i}').fill('ক'*60)
    tap('ap.desk.ask')
    warns('ap.chart.purposeLong')
    assert count('open_evidence_intent')==asked
    # Two companies with two lists: which one is asked, and the other opens with its own accounts.
    page.evaluate("Object.assign(world,{second:true,charts:[{n:1,accounts:[{account_code:'1000',account_kind:'ASSET',currency:null,parent_code:null}]}]})")
    go()
    expect(page.locator('#which option[value]:not([value=""])')).to_have_count(2)
    expect(row('১৯০০')).to_have_count(0)
    page.locator('#which').select_option('shop')
    expect(row('১৯০০')).to_have_count(1)
    expect(row('১০০০')).to_have_count(0)
    page.evaluate('world.second=false')
    # Without the right the list is readable and nothing can be written.
    page.evaluate("Object.assign(world,{may:false,requests:[]})")
    go()
    says('ap.method.notYours')
    expect(page.locator('.ap-desk select')).to_have_count(0)
    expect(page.locator('.ap-buy-send')).to_have_count(0)
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',timeout:600000});
});
