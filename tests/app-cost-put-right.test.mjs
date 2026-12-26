// A running cost put right after it was recorded: moved to another account (C-326, K-198), and taken back once the bank gave the money back (K-199).
// The browser part runs the real app against a scripted server that answers in the shape of read 203. The server behind it is proven by tests/app-expense-moved.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {refusalText} from '../web/app-buying.js';
import {deskOps,stepOps} from '../web/app-actions.js';

const STEPS=['open_bank_return_advice','register_bank_return_advice','request_expense_move_approval','b04_reclassify_operating_expense'];
test('Putting a cost right is a step of the list of costs, and each refusal has its own words',()=>{
  for (const op of STEPS) assert.ok(deskOps[op]==='cost' && stepOps.includes(op),op);
  for (const [reason,word] of [['expense_reclassification_same_person','tookPart'],['expense_reclassification_same_account','moveSame'],['expense_reclassification_old_account_inactive','moveClosed'],
    ['expense_reclassification_account_invalid','moveClosed'],['expense_reclassification_account_has_role','kind'],['expense_reclassification_period_closed','period'],['expense_reclassification_taken_back','done'],
    ['expense_reclassification_unknown','changed'],['expense_reversal_moved','backMoved'],['expense_reversal_before_move','backBefore'],['expense_reversal_bank_evidence_mismatch','payPaper'],
    ['expense_reversal_bank_evidence_unknown','payPaper'],['expense_reversal_bank_reference_used','payTwice']]) assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('A cost goes to the right account, and one the bank paid is taken back with the paper of the bank',{skip:process.env.UI_SKIP_BROWSER==='1'},()=>{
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
  const [T,E,B,S,ES,POWER,CAR,OTHER,REQ]=[1,2,3,4,5,6,7,8,9].map(u), [CAB,RENT,BANK,PAPER,INTENT,PAPER2]=['a','b','c','d','e','f'].map(u);
  const at='2026-12-20T10:00:00Z', names={'5100':{BN:'গাড়ি ভাড়া',EN:'Transport',ENG_BNG:'Transport'},'5200':{BN:'বিদ্যুৎ',EN:'Power',ENG_BNG:'Power'}};
  const cost=(expense_id,description,more)=>({expense_id,site_id:S,site_label:'North WH-1',site_closed:false,entity_id:E,expense_account_id:CAR,account_code:'5100',account_names:names['5100'],party_label:null,account_alias:null,amount:'50',currency:'BDT',
    actual_at:at,paid_from:'OWNER',description,drawer:null,taken_back:null,moves:[],move:{why_not:null},take_back:{why_not:null,drawers:[]},...more});
  Object.assign(window,{ids:{T,E,B,S,ES,POWER,CAR,OTHER,REQ,CAB,RENT,BANK,PAPER,INTENT,PAPER2},sent:[],asked:[],world:{may:true,refuse:null,drop:null,moves:[],backs:[],papers:[],
    rows:[cost(CAB,'Synthetic light bill'),cost(RENT,'Synthetic rent',{site_closed:true,paid_from:'BANK',account_alias:'main-bank',amount:'80',take_back:{why_not:'BANK_DOCUMENT',drawers:[],bank_returns:[],bank_account_id:BANK,entity_scope_id:ES}})]}});
  const ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REQ,...receipt}}}), no=(status,code,reason)=>({status,body:{code,reason}}), same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
  const codeOf=id=>id===POWER?'5200':'5100', find=id=>world.rows.find(x=>x.expense_id===id);
  const request=(row,more)=>({request_id:REQ,state:'SUBMITTED',mine:true,can_finish:false,vote_not_counted:false,why_not:null,asked_at:at,expense_id:row.expense_id,site_id:row.site_id,site_label:row.site_label,description:row.description,amount:row.amount,currency:row.currency,...more});
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},{kind:'SITE',id:S,parent_id:B,label:'North WH-1',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:ES,scope_kind:'ENTITY',label:'Synthetic company',entity_id:E}]}),
    operating_expenses:(input,scope)=>scope!==T?no(403,'forbidden'):{rows:world.rows,next_after:null,more_vouchers:false,vouchers:[],requests:[],take_backs:world.backs,moves_asked:world.moves,choices:null,
      accounts:world.one?[]:[{entity_id:E,expense_account_id:CAR,account_code:'5100',account_names:names['5100'],currency:null},{entity_id:E,expense_account_id:POWER,account_code:'5200',account_names:names['5200'],currency:'BDT'},
        {entity_id:B,expense_account_id:OTHER,account_code:'7700',currency:null},{entity_id:E,expense_account_id:OTHER,account_code:'8800',currency:'USD'}],
      bank_returns:world.papers.map(x=>({bank_evidence_id:x.id,registered_at:at,account_alias:'main-bank',...x.doc}))},
    request_expense_move_approval:({valid_until,...q},scope)=>{
      if (scope!==T) return no(403,'forbidden');
      if (world.refuse) return no(422,'invalid',world.refuse);
      const row=find(q.expense_id);
      world.moves=[request(row,{valid_until,reason:q.reason,from_account_code:row.account_code,from_account_names:row.account_names,to_account_code:codeOf(q.expense_account_id),to_account_names:names[codeOf(q.expense_account_id)],expense_account_id:q.expense_account_id})];
      return ok({approval_request_id:REQ});
    },
    b04_reclassify_operating_expense:q=>{
      const row=find(q.expense_id), agreed=world.moves[0];
      if (!agreed) return ok({result_id:REQ});
      if (agreed.state!=='APPROVED'||agreed.why_not||agreed.reason!==q.reason||agreed.expense_account_id!==q.expense_account_id) return no(409,'held','APPROVAL_INVALID');
      row.moves.push({at:new Date(Date.now()-60000*world.ago).toISOString(),reason:q.reason,from_account_code:row.account_code,from_account_names:row.account_names,to_account_code:codeOf(q.expense_account_id),to_account_names:names[codeOf(q.expense_account_id)]});
      Object.assign(row,{expense_account_id:q.expense_account_id,account_code:codeOf(q.expense_account_id),account_names:names[codeOf(q.expense_account_id)]});
      row.take_back.why_not=row.account_code==='5100'?null:'MOVED'; world.moves=[];
      return ok({result_id:REQ});
    },
    open_bank_return_advice:({expires_at,...q},scope)=>scope!==ES?no(403,'forbidden'):(world.bank=q,ok({intent_id:INTENT})),
    register_bank_return_advice:({intent_id,captured_at,...q},scope)=>{
      if (scope!==ES) return no(403,'forbidden');
      if (intent_id!==INTENT||!same(q,world.bank)) return no(422,'invalid','evidence_intent_digest_mismatch');
      const row=find(RENT), id=world.papers.length?PAPER2:PAPER;
      if (!world.papers.some(x=>same(x.doc,q))) { world.papers.push({id,doc:q}); row.take_back.why_not=null; row.take_back.bank_returns.push({bank_evidence_id:id,external_ref:q.external_ref,came_back_at:q.actual_at,registered_at:at}); }
      return ok({artifact_id:id});
    },
    request_expense_reversal_approval:({valid_until,...q},scope)=>{
      const row=find(q.expense_id), paper=row.take_back.bank_returns?.find(x=>x.bank_evidence_id===q.bank_evidence_id);
      if (scope!==T||!paper) return no(422,'invalid','expense_reversal_bank_evidence_unknown');
      world.backs=[request(row,{valid_until,reason:q.reason,account_code:row.account_code,account_names:row.account_names,custodian_id:null,drawer:null,bank_evidence_id:q.bank_evidence_id,bank_return:{external_ref:paper.external_ref,came_back_at:paper.came_back_at}})];
      return ok({approval_request_id:REQ});
    },
    b04_reverse_operating_expense:q=>{
      const row=find(q.expense_id), agreed=world.backs[0];
      if (agreed?.state!=='APPROVED'||agreed.reason!==q.reason||agreed.bank_evidence_id!==q.bank_evidence_id) return no(409,'held','APPROVAL_INVALID');
      Object.assign(row,{taken_back:{at,reason:q.reason},take_back:null,move:null}); world.backs=[]; world.papers=[];
      return ok({result_id:REQ});
    },
    review_subject:()=>({request_id:REQ,state:'SUBMITTED',mine:false,involved:false,asked_at:at,valid_until:'2036-01-01T00:00:00Z',currency:'BDT',...world.subject})};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }
  world.ago??=2;
  const commands={open_bank_return_advice:'OpenEvidenceIntent',register_bank_return_advice:'RegisterBankPaymentEvidence',request_expense_move_approval:'ReclassifyOperatingExpense',b04_reclassify_operating_expense:'ReclassifyOperatingExpense',
    request_expense_reversal_approval:'ReverseOperatingExpense',b04_reverse_operating_expense:'ReverseOperatingExpense',review_approve:'ReviewAction',review_reject:'ReviewAction',review_return:'ReviewAction'};
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    const have=Object.entries(commands).filter(([x])=>!(world.without??[]).includes(x));
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(['hierarchy','status','my_authority','grant_places','operating_expenses','review_subject','reviews','my_requests'].map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),
      ...Object.fromEntries(have.map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},screens:{b04_tenders:{ops:have.map(([x])=>x),authority:[...new Set(have.map(([,a])=>a))]}},explore:{ops:{}}}};
    if (idempotency_key) sent.push({op,input,scope_id,idempotency_key}); else asked.push({op,input,scope_id});
    const answer=answers[op]?.(input??{},scope_id) ?? {rows:[]};
    if (world.drop===op) { world.drop=null; throw Error('lost'); }
    return structuredClone(answer.status ? answer : {status:200,body:answer});   // what the page holds is a copy, as from a real server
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
    def go(op='operating_expenses'):
        world,done=page.evaluate('[world,sent]')
        page.goto('https://screen.invalid/#/b/'+ids['B']+'/money/B41')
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
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'right-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))




    row=lambda text:page.locator('.ap-rows li',has_text=text)
    of=lambda text,key:row(text).get_by_role('button',name=w(key),exact=True)
    sent=lambda op:page.evaluate('op=>sent.filter(x=>x.op===op)',op)
    go()
    expect(row('Synthetic light bill')).to_contain_text('৫১০০ · গাড়ি ভাড়া')
    expect(row('Synthetic rent')).to_contain_text(w('ap.cost.shopClosed'))
    look('list')
    # It stands on the wrong account. Only accounts of the same company and currency are offered, and not the one it stands on.
    of('Synthetic light bill','ap.cost.moveIt').click()
    says('ap.cost.moveWhy')
    expect(page.locator('#to')).to_contain_text('৫২০০ · বিদ্যুৎ')
    assert page.locator('#to option:not([value=""])').count()==1,page.locator('#to').inner_html()
    tap('ap.desk.ask')
    warns('ap.cost.accountRule')
    page.locator('#to').select_option(ids['POWER'])
    tap('ap.desk.ask')
    warns('ap.desk.reasonRule')
    page.locator('#reason').fill(' Synthetic: electricity ')
    look('move')
    page.evaluate("world.refuse='expense_reclassification_period_closed'")
    tap('ap.desk.ask')
    warns('ap.no.period')
    expect(page.locator('#to')).to_have_value(ids['POWER'])
    page.evaluate('world.refuse=null')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    last=sent('request_expense_move_approval')[-1]
    assert last['scope_id']==ids['T'] and last['input'].pop('valid_until') and last['input']==dict(expense_id=ids['CAB'],expense_account_id=ids['POWER'],reason='Synthetic: electricity'),last
    look('asked')
    # While it is asked for, the list offers neither the same again nor taking it back.
    go()
    expect(of('Synthetic light bill','ap.cost.moveIt')).to_have_count(0)
    expect(of('Synthetic light bill','ap.desk.undo')).to_have_count(0)
    expect(page.locator('.ap-desk-asked')).to_contain_text('৫১০০ · গাড়ি ভাড়া → ৫২০০ · বিদ্যুৎ')
    look('listasked')
    # The cost moved in between: this approval is of no use, and the page says so and lets the person ask again.
    page.evaluate("Object.assign(world.moves[0],{state:'APPROVED',why_not:'MOVED_SINCE'})")
    go()
    page.locator('.ap-desk-asked button').click()
    says('ap.no.moveSince')
    expect(page.locator('#reason')).to_have_value('Synthetic: electricity')
    expect(page.get_by_role('button',name=w('ap.cost.moveNow'))).to_have_count(0)
    # An approval that is of no use holds nothing back: the cost can be moved or taken back from the list again.
    go()
    expect(of('Synthetic light bill','ap.cost.moveIt')).to_have_count(1)
    expect(of('Synthetic light bill','ap.desk.undo')).to_have_count(1)
    page.evaluate("Object.assign(world.moves[0],{why_not:null,can_finish:true})")
    go()
    page.locator('.ap-desk-asked button').click()
    look('ready')
    page.evaluate("world.drop='b04_reclassify_operating_expense'")
    tap('ap.cost.moveNow')
    warns('ap.desk.unknown')
    tap('ap.cost.moveNow')
    says('ap.cost.moved')
    two=sent('b04_reclassify_operating_expense')
    assert len(two)==2 and two[0]==two[1] and two[0]['input']==dict(expense_id=ids['CAB'],expense_account_id=ids['POWER'],reason='Synthetic: electricity'),two
    look('moved')
    go()
    expect(row('Synthetic light bill')).to_contain_text('৫২০০ · বিদ্যুৎ')
    expect(row('Synthetic light bill')).to_contain_text(w('ap.cost.wasOn')+' ৫১০০ · গাড়ি ভাড়া')
    # It cannot go back while that account is closed: the page says why it stays, and offers no way there.
    page.evaluate("world.rows[0].move.why_not='ACCOUNT_CLOSED'")
    go()
    expect(of('Synthetic light bill','ap.cost.moveIt')).to_have_count(0)
    of('Synthetic light bill','ap.desk.undo').click()
    says('ap.no.backMoved')
    expect(page.get_by_role('button',name=w('ap.cost.moveBack'),exact=True)).to_have_count(0)
    page.evaluate("world.rows[0].move.why_not=null")
    go()
    # A moved cost goes back to its first account before it can be taken back. One button leads there, with that account chosen.
    of('Synthetic light bill','ap.desk.undo').click()
    says('ap.no.backMoved')
    expect(page.locator('#reason')).to_have_count(0)
    look('backmoved')
    tap('ap.cost.moveBack')
    says('ap.cost.moveWhy')
    expect(page.locator('#to')).to_have_value(ids['CAR'])
    tap('ap.back')

    # The bank paid the rent of a shop that has closed. The money came back into the same account, the whole of it.
    page.evaluate("world.without=['register_bank_return_advice']")
    go()
    of('Synthetic rent','ap.desk.undo').click()
    says('ap.no.backBank')
    expect(page.locator('#ref')).to_have_count(0)
    # Who cannot ask for a cost to be taken back is not asked for the bank's paper of it either.
    page.evaluate("world.without=['request_expense_reversal_approval']")
    page.goto('https://screen.invalid/#/b/'+ids['B']+'/money/B41')
    go()
    expect(row('Synthetic rent')).to_have_count(1)
    expect(of('Synthetic rent','ap.desk.undo')).to_have_count(0)
    page.evaluate('world.without=[]')
    go()
    of('Synthetic rent','ap.desk.undo').click()
    says('ap.cost.returnLead')
    tap('ap.cost.keepReturn')
    warns('ap.desk.refRule')
    page.locator('#ref').fill('BACK-১')
    came=lambda text:page.locator('#came').fill(text)
    came('2026-12-19T10:00')
    tap('ap.cost.keepReturn')
    warns('ap.cost.cameEarly')
    came('2099-01-01T10:00')
    tap('ap.cost.keepReturn')
    warns('ap.no.future')
    # The cost was moved and put back after that day. The bank's paper would fit no cost then, so it is not kept.
    page.evaluate("world.rows[1].moves=[{at:'2026-12-23T10:00:00Z',reason:'Synthetic',from_account_code:'5100',to_account_code:'5200'},{at:'2026-12-23T11:00:00Z',reason:'Synthetic',from_account_code:'5200',to_account_code:'5100'}]")
    go()
    of('Synthetic rent','ap.desk.undo').click()
    page.locator('#ref').fill('BACK-১')
    came('2026-12-22T10:00')
    tap('ap.cost.keepReturn')
    warns('ap.no.backBefore')
    assert not sent('open_bank_return_advice')
    page.evaluate('world.rows[1].moves=[]')
    go()
    of('Synthetic rent','ap.desk.undo').click()
    page.locator('#ref').fill('BACK-১')
    came('2026-12-22T10:00')
    look('paper')
    page.evaluate("world.drop='register_bank_return_advice'")
    tap('ap.cost.keepReturn')
    warns('ap.desk.unknown')
    tap('ap.cost.keepReturn')
    says('ap.cost.returnKept')
    opened,kept=sent('open_bank_return_advice'),sent('register_bank_return_advice')
    assert len(opened)==1 and len(kept)==2 and kept[0]==kept[1] and kept[0]['scope_id']==ids['ES'],(opened,kept)
    fact=dict(bank_account_id=ids['BANK'],external_ref='BACK-1',amount='80',currency='BDT',actual_at='2026-12-22T04:00:00.000Z')
    assert {k:kept[0]['input'][k] for k in fact}==fact,kept
    expect(page.locator('.ap-desk')).to_contain_text('BACK-১')
    page.locator('#reason').fill('Synthetic: shop closed')
    look('back')
    # One paper: it is the one, and nobody is asked which.
    expect(page.locator('#paper')).to_have_count(0)
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    assert sent('request_expense_reversal_approval')[-1]['input']['bank_evidence_id']==ids['PAPER']
    # That approval is of no use any more: its reason is there for the next one.
    page.evaluate("Object.assign(world.backs[0],{state:'APPROVED',why_not:'BANK_DOCUMENT_CHANGED'})")
    go()
    page.locator('.ap-desk-asked button').click()
    says('ap.no.backPaper')
    expect(page.locator('#reason')).to_have_value('Synthetic: shop closed')
    page.evaluate('world.backs=[]')
    # Two papers of the same sum: the person says which one it is.
    page.evaluate("world.rows[1].take_back.bank_returns.push({bank_evidence_id:ids.PAPER2,external_ref:'BACK-2',came_back_at:'2026-12-23T04:00:00Z'})")
    go()
    expect(page.locator('.ap-desk')).to_contain_text(w('ap.cost.returns'))
    look('returns')
    of('Synthetic rent','ap.desk.undo').click()
    page.locator('#reason').fill('Synthetic: shop closed')
    tap('ap.desk.ask')
    warns('ap.cost.paperRule')
    page.locator('#paper').select_option(ids['PAPER'])
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    last=sent('request_expense_reversal_approval')[-1]['input']
    assert last.pop('valid_until') and last==dict(expense_id=ids['RENT'],reason='Synthetic: shop closed',bank_evidence_id=ids['PAPER']),last
    page.evaluate("Object.assign(world.backs[0],{state:'APPROVED',can_finish:true})")
    go()
    page.locator('.ap-desk-asked button').click()
    expect(page.locator('.ap-desk .ap-card').first).to_contain_text('BACK-১')
    tap('ap.desk.undoNow')
    says('ap.desk.undone')
    assert sent('b04_reverse_operating_expense')[-1]['input']==dict(expense_id=ids['RENT'],reason='Synthetic: shop closed',bank_evidence_id=ids['PAPER'])
    go()
    expect(row('Synthetic rent')).to_contain_text(w('ap.desk.undone'))
    expect(of('Synthetic rent','ap.cost.moveIt')).to_have_count(0)
    # What the page cannot do it says, and asks for nothing.
    page.evaluate("Object.assign(world.rows[1],{taken_back:null,move:{why_not:null},take_back:{why_not:'BANK_BEFORE_MOVE',drawers:[],bank_returns:[],bank_account_id:ids.BANK,entity_scope_id:ids.ES}})")
    go()
    of('Synthetic rent','ap.desk.undo').click()
    says('ap.no.backBefore')
    expect(page.locator('#ref')).to_have_count(0)
    page.evaluate('world.one=true')
    go()
    of('Synthetic rent','ap.cost.moveIt').click()
    says('ap.cost.noOther')
    page.evaluate("world.rows[1].move.why_not='ACCOUNT_CLOSED'")
    go()
    expect(of('Synthetic rent','ap.cost.moveIt')).to_have_count(0)
    # Who decides reads which cost it is, where it goes, and what the bank says.
    cost="{id:ids.CAB,kind:'EXPENSE',label:'Synthetic light bill',site_label:'North WH-1',account_code:'5100',paid_from:'BANK',actual_at:'2026-12-20T10:00:00Z',party_label:null}"
    for name,document,named,said in (
        ('move',"expense_account_id:ids.POWER","{id:ids.POWER,kind:'ACCOUNT',label:'5200',names:{BN:'বিদ্যুৎ',EN:'Power',ENG_BNG:'Power'}}",(w('ap.cost.moveTo'),'৫২০০ · বিদ্যুৎ')),
        ('back',"bank_evidence_id:ids.PAPER","{id:ids.PAPER,kind:'DOCUMENT',label:null,document_kind:'BANK_RETURN_ADVICE',external_ref:'BACK-1',came_back_at:'2026-12-22T04:00:00Z',amount:'80',currency:'BDT'}",(w('ap.cost.returnPaper'),'BACK-১','৳৮০'))):
        page.evaluate("()=>{ world.subject={action_key:'"+dict(move='ReclassifyOperatingExpense',back='ReverseOperatingExpense')[name]+"',amount:'80',document:{expense_voucher_id:ids.CAB,reason:'Synthetic: why',"+document+"},names:["+cost+","+named+"]}; }")
        world,done=page.evaluate('[world,sent]')
        page.goto('https://screen.invalid/#/o/approvals/O06/'+ids['T']+'/f/review_subject/'+ids['REQ'])
        page.reload()
        page.evaluate(SCRIPT,[world,done])
        for text in ('Synthetic light bill','Synthetic: why',*said): expect(app).to_contain_text(text)
        expect(app).not_to_contain_text(w('ap.desk.unnamed'))
        look('subject'+name)
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',timeout:600000});
});
