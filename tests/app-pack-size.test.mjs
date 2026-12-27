// How many of one unit are in another (C/19 PublishConversion, 062; K-215). The browser part runs the real app against a scripted server that decides as 062 does: one direction for a pair,
// a newer rule only after the older one, two kinds only for one item. The command itself is proven by tests/b03-s3b-postgres.mjs, the page on the real server by tests/app-conversion-live.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {refusalText} from '../web/app-buying.js';
import {deskOps,deskReady} from '../web/app-actions.js';

test('The form of factors is a page of its own, and every refusal of the command has its words',()=>{
  assert.equal(deskOps.publish_conversion,'pack');
  assert.equal(deskReady({ops:{}},'publish_conversion'),false,'without the list there is no page');
  for (const [reason,word] of [['conversion_inverse_exists','packBack'],['conversion_not_later','packAhead'],['conversion_exists','packAhead'],['conversion_dimension_mismatch','packKind'],['effective_time_not_live','time']]) assert.equal(refusalText(reason),'ap.no.'+word);
});
test('One dozen is twelve pieces: said as people say it, kept the way the goods are counted',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
w=lambda key:words[key]['BN']
def fill(key,**k):
    text=w(key)
    for name,value in k.items(): text=text.replace('{'+name+'}',value)
    return text
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"','').replace('<html ','<html data-theme="system" '))   # the shell always sets a theme
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
SCRIPT=r"""async(before)=>{
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,E,B,S,R]=[1,2,3,4,5].map(u), n=i=>'a'+String(i).padStart(7,'0')+'-0000-4000-8000-000000000000';
  Object.assign(window,{ids:{T,E,B,S,R},sent:[],world:{units:[],items:[],rules:[],may:true,held:false,drop:null,clock:0,cut:2000}});
  const at=()=>new Date(Date.now()+world.clock).toISOString(),ok=receipt=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:R,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const reads=['hierarchy','status','my_authority','items','units','parties','barcodes','item_settings'], commands={publish_unit:'PublishUnit',publish_conversion:'PublishConversion',register_item:'RegisterItem'};
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Paint shop',state:'ACTIVE',subkind:'T01'},{kind:'SITE',id:S,parent_id:B,label:'Main shop',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:action_key!=='PublishConversion'||world.may,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    units:()=>{ const now=Date.now()+world.clock, name=(list,id,key)=>list.find(x=>x.id===id)?.[key] ?? null;
      return {rows:[...Array(Math.max(0,2000-world.cut)).fill({kind:'BARCODE',id:R,label:'1'}),...world.rules.map(x=>({kind:'CONVERSION',label:null,...x,from_unit:name(world.units,x.from_uom_id,'code'),to_unit:name(world.units,x.to_uom_id,'code'),item_label:name(world.items,x.item_id,'label'),
        in_effect:Date.parse(x.effective_from)<=now && !world.rules.some(y=>y.from_uom_id===x.from_uom_id&&y.to_uom_id===x.to_uom_id&&y.item_id===x.item_id&&Date.parse(y.effective_from)>Date.parse(x.effective_from)&&Date.parse(y.effective_from)<=now)})),
        ...world.items.map(x=>({kind:'ITEM',state:'ACTIVE',item_kind:'GOODS',...x})),...world.units].slice(0,2000)}; },
    // 062: the same questions in the same order.
    publish_conversion:(q,scope)=>{
      const now=Date.now()+world.clock, ef=Date.parse(q.effective_from), item=q.item_id ?? null, unit=id=>world.units.find(x=>x.id===id), dec=/^[0-9]{1,26}([.][0-9]{1,12})?$/;
      if (scope!==T||!world.may) return no(403,'forbidden');
      if (Object.keys(q).some(k=>!['from_uom_id','to_uom_id','numerator','denominator','rounding','effective_from','item_id'].includes(k))||q.from_uom_id===q.to_uom_id||q.rounding!=='HALF_EVEN'||![q.numerator,q.denominator].every(x=>typeof x==='string'&&dec.test(x)&&Number(x)>0)) return no(422,'invalid','conversion_request_invalid');
      if (!(ef>=now-5000)) return no(422,'invalid','effective_time_not_live');
      if (!unit(q.from_uom_id)||!unit(q.to_uom_id)) return no(422,'invalid','unit_unknown');
      if (!item && unit(q.from_uom_id).dimension!==unit(q.to_uom_id).dimension) return no(422,'invalid','conversion_dimension_mismatch');
      if (world.rules.some(x=>x.from_uom_id===q.to_uom_id&&x.to_uom_id===q.from_uom_id&&(x.item_id===item||!x.item_id||!item))) return no(422,'invalid','conversion_inverse_exists');
      const last=Math.max(...world.rules.filter(x=>x.from_uom_id===q.from_uom_id&&x.to_uom_id===q.to_uom_id&&x.item_id===item).map(x=>Date.parse(x.effective_from)));
      if (last>=ef) return no(last===ef?409:422,'conflict',last===ef?'conversion_exists':'conversion_not_later');
      const id=n(500+world.rules.length);
      world.rules.push({id,created_at:at(),from_uom_id:q.from_uom_id,to_uom_id:q.to_uom_id,item_id:item,numerator:q.numerator,denominator:q.denominator,rounding:q.rounding,effective_from:q.effective_from});
      return ok({conversion_id:id,state:'ACTIVE'});
    }};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}])),
      ...(world.held?{publish_conversion:{kind:'command',outcome:'HELD',action:'PublishConversion',reason:'SYNTHETIC_HOLD'}}:{})},
      screens:{units:{ops:['publish_conversion','publish_unit'],authority:['PublishConversion','PublishUnit']},items:{ops:['register_item'],authority:['RegisterItem']},item_settings:{ops:[],authority:[]}},explore:{ops:{}}}};
    if (commands[op]) sent.push({op,input,scope_id,key:idempotency_key});
    if (world.refuse===op) { world.refuse=null; throw Error('never arrived'); }
    const known=commands[op] && (world.kept??={})[idempotency_key];
    const answer=known ? {status:200,body:{...known.body,status:'REPLAYED'}} : answers[op]?.(input??{},scope_id) ?? {rows:[]};
    if (commands[op] && answer.status===200) world.kept[idempotency_key]=answer;
    if (world.drop===op) { world.drop=null; throw Error('connection lost'); }
    const date=new Date(Date.now()+world.clock).toUTCString();
    return answer.status ? {...answer,date} : {status:200,body:answer,date};
  }});
}"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce',device_scale_factor=2 if os.getenv('APP_SHOTS') else 1)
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
    root='https://screen.invalid/#/b/'+ids['B']
    tap=lambda key:page.get_by_role('button',name=w(key),exact=True).click()
    says=lambda key:expect(app).to_contain_text(w(key))
    warns=lambda key:expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w(key))
    link=lambda key:page.get_by_role('link',name=w(key),exact=True)
    pick=lambda name,value:page.locator('#'+name).select_option(label=value)
    offered=lambda name:page.locator('#'+name+' option').all_inner_texts()[1:]
    have=lambda:page.locator('.ap-desk .ap-report-row').all_inner_texts()
    sent=lambda:[x for x in page.evaluate('sent') if x['op']=='publish_conversion']
    save=lambda:tap('ap.pack.save')
    count=lambda:page.locator('#count')
    note=lambda key,**k:expect(app).to_contain_text(fill(key,**k))
    done=lambda what:expect(page.locator('.ap-desk-done')).to_have_text(fill('ap.pack.saved',what=what))
    settled=lambda:expect(page.locator('#app [role=status]',has_text=w('ap.loading'))).to_have_count(0)
    def go(where,**change):
        page.evaluate('x=>Object.assign(world,x)',change)
        world,done=page.evaluate('[world,sent]')
        page.goto(root+where)
        page.reload()
        page.evaluate(SCRIPT,[world,done])
        settled()
    def look(name):
        for lang in ('EN','ENG_BNG','BN'):
            page.evaluate('l=>front.setProfile(l)',lang)
            page.wait_for_timeout(60)
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(name,lang,width)
                small=page.evaluate("[...document.querySelectorAll('#app :is(button:not([hidden]),a,select,input)')].filter(e=>e.offsetParent && !e.matches('.ap-info')).map(e=>[e.textContent.slice(0,30),e.getBoundingClientRect().width,e.getBoundingClientRect().height]).filter(x=>x[1]<44||x[2]<44)")
                assert not small,(name,lang,width,small)
                text=page.inner_text('#app')
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','[object','{','NaN','COUNT','MASS','VOLUME'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'pack-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))

    unit=lambda i,code,kind,parts=0:dict(kind='UNIT',id=f'a{i:07}-0000-4000-8000-000000000000',code=code,label=code,dimension=kind,unit_precision=parts)
    pc,dozen,box,bag,kg,g=[unit(i,*x) for i,x in enumerate([('pc','COUNT'),('dozen','COUNT'),('box','COUNT'),('bag','COUNT'),('kg','MASS',3),('g','MASS')],1)]
    item=lambda i,name,base:dict(id=f'c{i:07}-0000-4000-8000-000000000000',label=name,base_uom_id=base['id'])
    egg,flour,sugar,candle=item(1,'Synthetic egg',pc),item(2,'Synthetic flour',kg),item(3,'Synthetic sugar',kg),item(4,'Synthetic candle',dozen)
    body=lambda i=-1:{k:v for k,v in sent()[i]['input'].items() if k!='effective_from'}
    says_rule=lambda a,b,n,d='1',**x:dict(from_uom_id=a['id'],to_uom_id=b['id'],numerator=n,denominator=d,rounding='HALF_EVEN',**x)
    where='/items/B08/f/publish_conversion'

    # ------------------------------------------------ held on the server: the closed form of before, not this page
    go(where,held=True,units=[pc,dozen,box,bag,kg,g],items=[egg,flour,sugar])
    expect(page.locator('#big')).to_have_count(0)
    # ------------------------------------------------ one unit alone has nothing to be tied to
    go(where,held=False,units=[pc])
    says('ap.pack.two'); expect(page.locator('#big')).to_have_count(0)

    # ------------------------------------------------ a dozen: one question, answered already, and nothing about factors, rounding or a start
    go(where,units=[pc,dozen,box,bag,kg,g])
    look('first')
    pick('big','ডজন'); pick('small','ডজন')
    says('ap.pack.other'); expect(count()).to_have_count(0)
    pick('small','পিস')
    expect(count()).to_have_value('১২')
    assert page.locator('#who option:checked').inner_text()==w('ap.pack.all')
    assert page.locator('.ap-desk :is(input,select)').evaluate_all('l=>l.map(x=>x.id)')==['big','small','who','count']
    look('dozen')
    # Chosen the wrong way round, twelve dozen in a piece: the page turns it.
    pick('big','বস্তা'); pick('small','ডজন'); pick('big','পিস')
    assert [page.locator('#'+x+' option:checked').inner_text() for x in ('big','small')]==['ডজন','পিস']
    expect(count()).to_have_value('১২')
    page.evaluate("world.drop='publish_conversion';0")
    save(); warns('ap.desk.unknown')
    expect(count()).to_have_value('১২')
    save(); done('১ ডজন = ১২ পিস')
    assert len(sent())==2 and sent()[0]==sent()[1] and page.evaluate('world.rules.length')==1,sent()
    assert body()==says_rule(dozen,pc,'12') and sent()[0]['scope_id']==ids['T'],body()
    assert len(have())==1 and '১ ডজন = ১২ পিস' in have()[0] and w('ap.pack.all') in have()[0]
    look('saved')

    # ------------------------------------------------ a box holds another number of each item: the item is asked for, never guessed
    # The twelve of a dozen does not stay behind when the unit is changed to a box.
    pick('big','ডজন'); pick('small','পিস'); expect(count()).to_have_value('১২')
    pick('big','বাক্স'); expect(count()).to_have_value('')
    assert page.locator('#who').input_value()=='' and offered('who')==[w('ap.pack.all'),'Synthetic egg']
    says('ap.pack.whoSame')
    count().fill('30'); expect(count()).to_have_value('৩০')
    before=len(sent()); save(); warns('ap.pack.pickWho'); assert len(sent())==before
    pick('who','Synthetic egg')
    for wrong in ('','0','১২.','৩.০','-1','দশ'):
        count().fill(wrong); save(); warns('ap.qtyRule')
    assert len(sent())==before
    count().fill('৩০'); save(); done('১ বাক্স = ৩০ পিস')
    assert body()==says_rule(box,pc,'30',item_id=egg['id']),body()

    # ------------------------------------------------ a sack is counted and flour is weighed: only with an item, and only one kept in one of the two
    pick('big','বস্তা'); pick('small','কেজি')
    assert offered('who')==['Synthetic flour','Synthetic sugar'],offered('who')
    says('ap.pack.whoHint')
    pick('who','Synthetic flour'); count().fill('50')
    look('sack')
    save(); done('১ বস্তা = ৫০ কেজি')
    assert body()==says_rule(bag,kg,'50',item_id=flour['id']),body()
    pick('big','বস্তা'); pick('small','গ্রাম')
    note('ap.pack.noGoods',a='বস্তা',b='গ্রাম'); expect(count()).to_have_count(0)

    # ------------------------------------------------ the sack got lighter: what is written now is shown, the same number is not sent again
    pick('big','বস্তা'); pick('small','কেজি'); pick('who','Synthetic flour')
    note('ap.pack.now',what='১ বস্তা = ৫০ কেজি')
    count().fill('50'); before=len(sent()); save(); warns('ap.pack.same'); assert len(sent())==before
    look('change')
    # Its answer was lost and it had not arrived; the next press comes ten seconds later, when that "now" is no longer taken. The person sees nothing of it.
    count().fill('37.5')
    page.evaluate("world.refuse='publish_conversion';0"); save(); warns('ap.desk.unknown')
    page.evaluate("const was=Date.now;Date.now=()=>was()+10000;0"); before=len(sent()); save(); done('১ বস্তা = ৩৭.৫ কেজি')
    assert len(sent())==before+2 and sent()[-1]['key']!=sent()[-2]['key']
    assert sum('বস্তা' in x for x in have())==1 and '৩৭.৫' in ''.join(have())

    # ------------------------------------------------ candles are counted in dozens: the same words, kept the other way round
    go(where,units=[pc,dozen,box,bag,kg,g],items=[candle,flour],rules=[],clock=0)
    # The phone here is ten minutes slow: the start is the server's now, not the phone's.
    page.evaluate('world.clock=600000;0'); tap('ap.again'); settled()
    pick('big','ডজন'); pick('small','পিস'); before=len(sent()); save(); done('১ ডজন = ১২ পিস')
    assert len(sent())==before+1
    assert body()==says_rule(pc,dozen,'1','12'),body()
    assert '১ ডজন = ১২ পিস' in have()[0]
    # Eggs come later and are counted in pieces: the way is taken, so the page says it instead of asking the server for what it refuses.
    go(where,items=[candle,egg],clock=600000)
    pick('big','ডজন'); pick('small','পিস')
    note('ap.pack.misses',unit='পিস'); note('ap.pack.now',what='১ ডজন = ১২ পিস')
    pick('who','Synthetic egg'); says('ap.pack.shut'); expect(page.locator('.ap-buy-send')).to_have_count(0)
    look('shut')
    pick('who','Synthetic candle'); note('ap.pack.general',what='১ ডজন = ১২ পিস'); expect(page.locator('.ap-buy-send')).to_have_count(1)
    # Both ways, each for its own item: nothing can be said for all goods any more.
    go(where,rules=[dict(id='b0000001-0000-4000-8000-000000000000',item_id=egg['id'],effective_from='2026-01-01T00:00:00Z',**{k:v for k,v in says_rule(dozen,pc,'12').items()}),
                    dict(id='b0000002-0000-4000-8000-000000000000',item_id=candle['id'],effective_from='2026-01-01T00:00:00Z',**says_rule(pc,dozen,'1','12'))])
    pick('big','ডজন'); pick('small','পিস'); says('ap.pack.shutAll'); expect(page.locator('.ap-buy-send')).to_have_count(0)

    # ------------------------------------------------ a number set for later, and somebody else a moment earlier
    go(where,items=[flour],rules=[dict(id='b0000003-0000-4000-8000-000000000000',item_id=flour['id'],effective_from='2090-01-01T00:00:00Z',**says_rule(bag,kg,'40'))])
    pick('big','বস্তা'); pick('small','কেজি'); pick('who','Synthetic flour')
    expect(app).to_contain_text(w('ap.pack.ahead').split('{what}')[0]+'১ বস্তা = ৪০ কেজি'); expect(page.locator('.ap-buy-send')).to_have_count(0)
    go(where,rules=[],clock=0)
    pick('big','বস্তা'); pick('small','কেজি'); pick('who','Synthetic flour'); count().fill('50')
    page.evaluate("x=>{world.rules.push({...x,effective_from:new Date(Date.now()+60000).toISOString()})}",dict(id='b0000004-0000-4000-8000-000000000000',item_id=flour['id'],**says_rule(bag,kg,'45')))
    save(); warns('ap.no.packAhead')
    page.evaluate("x=>{world.rules=[x]}",dict(id='b0000005-0000-4000-8000-000000000000',item_id=flour['id'],effective_from='2026-01-01T00:00:00Z',**says_rule(kg,bag,'1','45')))
    save(); warns('ap.no.packBack')

    # ------------------------------------------------ a list so long that the server cuts it: said, and what was written is still told
    many=[dict(id=f'd{i:07}-0000-4000-8000-000000000000',item_id=None,effective_from='2026-01-01T00:00:00Z',**says_rule(box,bag,'2')) for i in range(2000)]
    go(where,items=[flour],rules=many)
    says('ap.pickerLimited'); expect(app).not_to_contain_text(w('ap.pack.two')); expect(page.locator('#big')).to_have_count(0)
    go(where,rules=many[:3],units=[bag,kg],cut=6)
    says('ap.pickerLimited')
    pick('big','বস্তা'); pick('small','কেজি'); pick('who','Synthetic flour'); count().fill('50')
    page.evaluate("world.cut=3;0"); save(); done('১ বস্তা = ৫০ কেজি')
    page.evaluate("world.cut=2000;0")
    # ------------------------------------------------ without the right: the list, and who can write
    go(where,may=False,units=[kg,g],rules=[dict(id='b0000006-0000-4000-8000-000000000000',item_id=None,effective_from='2026-01-01T00:00:00Z',**says_rule(kg,g,'1000'))])
    says('ap.pack.readOnly'); expect(page.locator('#big')).to_have_count(0)
    assert '১ কেজি = ১০০০ গ্রাম' in have()[0],have()
    # ------------------------------------------------ the list of units leads here by words a shop knows
    go('/items/B08',may=True)
    link('ap.read.publish_conversion').click()
    expect(page.locator('#big')).to_be_visible()
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',env:{...process.env,PYTHONUTF8:'1'},timeout:300000});
});
