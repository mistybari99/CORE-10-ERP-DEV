// A shop's running cost (Center K-139, K-167): its voucher, the approval of another person, and the books (B41, S13).
// The browser part runs the real app against a scripted server. The server behind it is proven by tests/app-operating-expense.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {gunzipSync} from 'node:zlib';
import appText from '../web/app-text.js';
import {refusalText,roleAccounts} from '../web/app-buying.js';
import {deskOps,deskReady,stepOps} from '../web/app-actions.js';
import {MENU,screenOps,taskOps,unpackBundle} from '../web/app-main.js';

const STEPS=['open_expense_voucher','register_expense_voucher','request_operating_expense_approval','b04_record_operating_expense',
  'request_expense_reversal_approval','b04_reverse_operating_expense'];
test('Running costs are one task of the bank page and of the cash drawer of a shop, and the steps are inside it',()=>{
  const ops=Object.fromEntries(Object.keys(deskOps).map(op=>[op,{kind:'command',outcome:'SUPPORTED',action:'X'}]));
  for (const id of ['B41','S13']) {
    const row=MENU.find(x=>x.id===id);
    assert.ok(taskOps({ops},row).includes('operating_expenses'),id);
    for (const op of STEPS) assert.ok(stepOps.includes(op) && screenOps({ops},row).includes(op) && !taskOps({ops},row).includes(op),id+' '+op);
  }
  assert.equal(deskReady({ops:{}},'operating_expenses'),false);
  assert.equal(deskReady({ops:{operating_expenses:{kind:'read',outcome:'SUPPORTED'}}},'operating_expenses'),true);
});
test('A shop that cannot be closed because of its cash says which cash, on the form that closes it',()=>{
  // That form is one of the general ones: it takes the word named after the reason, and only from the words the app starts with.
  const core=Object.assign({},...JSON.parse(gunzipSync(Buffer.from(appText,'base64'))).map(x=>unpackBundle(x).messages));
  for (const reason of ['site_cash_drawer_running','site_cash_difference_unposted','site_cash_difference_business_paused']) {
    const word=core['ws.reason.'+reason];
    assert.ok(word?.BN && word.EN && word.ENG_BNG,reason);
    assert.equal(refusalText(reason,key=>key in core),reason==='site_cash_drawer_running' ? 'ap.no.drawerOpen' : 'ws.reason.'+reason);
  }
});
test('A cost that is refused says why in its own words',()=>{
  for (const [reason,word] of [['expense_same_person','tookPart'],['payment_same_person','tookPart'],['expense_not_enough_cash','cashShort'],['expense_no_shift','drawer'],['expense_shift_state','drawer'],
    ['expense_before_last_event','drawerTime'],['site_cash_drawer_running','drawerOpen'],['expense_shop_paused','costPaused'],['stock_only_expired_left','expiredLeft'],['stock_lot_expired','expiredLeft'],['NEGATIVE_STOCK_HELD','short'],
    ['EXPENSE_BANK_REVERSAL_MOVED','backMoved'],['EXPENSE_BANK_REVERSAL_BEFORE_MOVE','backBefore'],['expense_reversal_drawer_shop','backDrawer'],['STOCK_ZERO_VALUE_HELD','noValue'],['STOCK_REVERSAL_REVALUE_HELD','usedSince'],['expense_period_closed','period'],['expense_evidence_mismatch','voucher'],['expense_voucher_used','done'],
    ['expense_bank_reference_used','payTwice'],['expense_bank_evidence_mismatch','payPaper'],['expense_account_has_role','kind'],['expense_credit_account_invalid','account'],
    ['EXPENSE_CURRENCY_HELD','currency'],['expense_in_future','future'],['expense_site_unknown','place'],['supplier_payment_site_closed','place'],['expense_reversal_same_person','tookPart'],['expense_reversal_already','done'],['expense_reversal_unknown','changed'],['expense_reversal_period_closed','period'],['expense_reversal_account_invalid','account'],
    ['EXPENSE_BANK_REVERSAL_HELD','backBank'],['expense_reversal_is_paid','backPaid'],['expense_reversal_no_shift','backDrawer'],['expense_reversal_shift_state','backDrawer'],['expense_reversal_cash_account','backDrawer'],
    ['expense_reversal_custodian_unknown','backDrawer'],['expense_reversal_other_drawer','backChanged'],['invoice_match_not_held','done'],['supplier_payment_open_item_unknown','changed']]) assert.equal(refusalText(reason),'ap.no.'+word,reason);
});
test('The cash of the drawers and what the owner is owed each have an account of their own',()=>{
  const accounts=[['c','ASSET'],['s','ASSET'],['p','LIABILITY'],['o','LIABILITY'],['e','EXPENSE']].map(([account_id,account_kind])=>({account_id,account_kind}));
  const rows=[{role_key:'INVENTORY',account_id:'s'},{role_key:'SUPPLIER_PAYABLE',account_id:'p'}], ids=role=>roleAccounts(role,accounts,rows).map(x=>x.account_id);
  assert.deepEqual([ids('CASH_ON_HAND'),ids('OWNER_SUSPENSE')],[['c'],['o']]);
});
test('A running cost from the voucher to the books, and money paid before the bill, in a real browser',{skip:process.env.UI_SKIP_BROWSER==='1'},()=>{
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
  const [T,E,B,S,S2,SS,SS2,LAND,ES]=[1,2,3,4,5,6,7,8,9].map(u), id=x=>'a'+String(x).repeat(7)+'-0000-4000-8000-000000000000';
  const [POWER,CAR,TILL,TILL2,BANK,DOC,VOUCH,REQ,OLD,ADV]=[0,1,2,3,4,5,6,7,8,9].map(id), INTENT='b5000000-0000-4000-8000-000000000000',BILL='b6000000-0000-4000-8000-000000000000',BILL2='b7000000-0000-4000-8000-000000000000';
  Object.assign(window,{ids:{T,E,B,S,S2,SS,SS2,LAND,ES,POWER,CAR,TILL,TILL2,BANK,DOC,VOUCH,REQ,OLD,ADV,INTENT,BILL,BILL2},sent:[],
    world:{vouchers:[],docs:[],rows:[],ask:null,state:'SUBMITTED',drawers:2,roles:[],clerk:false,noAsk:false,noBank:false,drop:null,refuse:null,lost:false,pay:null,involved:false}});
  const at='2026-12-24T10:00:00Z',ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:REQ,...receipt}}}),no=(status,code,reason)=>({status,body:{code,reason}});
  const flat=x=>JSON.stringify(Object.entries(x).sort()),same=(a,b)=>flat(a)===flat(b);
  const reads=['hierarchy','status','my_authority','operating_expenses','cash_drawers','account_roles','grant_places','my_requests','supplier_payment_desk','supplier_payments','review_subject','reviews'];
  const commands={open_expense_voucher:'OpenEvidenceIntent',register_expense_voucher:'RegisterExpenseEvidence',b04_manage_cash_shift:'ManageCashShift',request_operating_expense_approval:'RecordOperatingExpense',b04_record_operating_expense:'RecordOperatingExpense',
    request_expense_reversal_approval:'ReverseOperatingExpense',b04_reverse_operating_expense:'ReverseOperatingExpense',
    open_bank_advice:'OpenEvidenceIntent',register_bank_advice:'RegisterBankPaymentEvidence',request_supplier_payment_approval:'RecordManualBankTender',b04_record_manual_bank_tender:'RecordManualBankTender',
    request_advance_use_approval:'AllocateOpenItem',b04_allocate_open_item:'AllocateOpenItem',review_approve:'ReviewAction',review_reject:'ReviewAction',review_return:'ReviewAction'};
  const code=x=>x===POWER?'5200':'5100', shop=x=>x===S?'North WH-1':'South WH-2';
  const said=x=>({site_label:shop(x.site_id),account_code:code(x.expense_account_id),party_label:x.party_id?'Synthetic landlord':null,account_alias:x.bank_account_id?'main-bank':null,
    drawer:x.custodian_id?{site_label:shop(x.site_id),opened_at:at,state:'OPEN'}:null});
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:S,parent_id:B,label:'North WH-1',state:'ACTIVE'},{kind:'SITE',id:S2,parent_id:B,label:'South WH-2',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:SS,scope_kind:'SITE',label:'North WH-1',entity_id:E,business_id:B,site_id:S},{kind:'PLACE',scope_id:SS2,scope_kind:'SITE',label:'South WH-2',entity_id:E,business_id:B,site_id:S2},
      {kind:'PLACE',scope_id:ES,scope_kind:'ENTITY',label:'Synthetic company',entity_id:E}]}),
    my_requests:()=>({rows:[]}),
    operating_expenses:(input,scope)=>{
      const site={[SS]:S,[SS2]:S2}[scope], root=scope===T;
      if (root ? world.clerk : !site) return no(403,'forbidden');
      if (input.after_expense_id) return input.after_expense_id===OLD?{rows:[{...world.old,expense_id:ADV,description:'Synthetic oldest'}],vouchers:[],requests:[],next_after:null}:no(422,'invalid','expense_unknown');
      const here=x=>root||x.site_id===site, all=!world.clerk;
      return {rows:all||world.sees?world.rows.filter(here):[],next_after:all&&world.old?OLD:null,more_vouchers:!!world.many,take_backs:all?(world.backs??[]).filter(here):[],
        vouchers:world.vouchers.filter(x=>here(x.expense)&&(all||x.mine)),
        requests:all&&world.ask&&['SUBMITTED','APPROVED'].includes(world.state)&&here(world.ask.expense)?[{...world.ask,state:world.state,vote_not_counted:world.lost,can_finish:world.state==='APPROVED'&&!world.lost&&!world.cannot}]:[],
        choices:root?null:{site_id:site,currency:'BDT',missing_roles:world.roles,accounts:world.noAccount?[]:[{expense_account_id:CAR,account_code:'5100'},{expense_account_id:POWER,account_code:'5200'}],
          drawers:[{custodian_id:TILL,mine:true,opened_at:at},{custodian_id:TILL2,mine:false,opened_at:at}].slice(0,world.drawers),
          bank_accounts:world.noBank?[]:[{bank_account_id:BANK,account_alias:'main-bank',masked_reference:'**** 1234',currency:'BDT'}],bank_documents:world.docs,parties:[{party_id:LAND,party_label:'Synthetic landlord'}]}};
    },
    open_expense_voucher:({expires_at,...q},scope)=>scope!==SS&&scope!==SS2?no(403,'forbidden'):(world.intent=q,ok({intent_id:INTENT})),
    register_expense_voucher:({intent_id,captured_at,...q},scope)=>scope!==SS&&scope!==SS2?no(403,'forbidden'):!same(q,world.intent)?no(422,'invalid','evidence_intent_digest_mismatch'):world.refuse?no(422,'invalid',world.refuse):(
      world.vouchers.some(x=>x.voucher_id===VOUCH)||world.vouchers.unshift({voucher_id:VOUCH,mine:true,registered_at:at,...said(q),expense:{...q,voucher_id:VOUCH}}),ok({artifact_id:VOUCH})),
    request_operating_expense_approval:({valid_until,...expense},scope)=>scope!==T||world.noAsk?no(403,'forbidden'):world.refuse?no(422,'invalid',world.refuse):(world.lost=false,world.state='SUBMITTED',
      world.ask={request_id:REQ,mine:true,asked_at:at,valid_until,...said(expense),expense},ok({approval_request_id:REQ})),
    b04_record_operating_expense:(input,scope)=>world.noRight?no(403,'forbidden'):world.lost?no(422,'invalid','expense_same_person'):world.state==='APPROVED'&&world.ask&&same(input,world.ask.expense)?(
      world.rows.unshift({expense_id:REQ,...said(input),...input,recorded_at:at,...(input.paid_from==='PAYABLE'?{open:input.amount}:{})}),world.vouchers=world.vouchers.filter(x=>x.voucher_id!==input.voucher_id),world.ask=null,ok({result_id:REQ}))
      :world.ask===null?ok({result_id:REQ}):no(409,'held','APPROVAL_INVALID'),
    request_expense_reversal_approval:({valid_until,...q},scope)=>{
      const row=world.rows.find(x=>x.expense_id===q.expense_id);
      if (scope!==T||world.noAsk) return no(403,'forbidden');
      if (world.refuse) return no(422,'invalid',world.refuse);
      const request_id=world.backs.length?OLD:REQ, till=row.take_back.drawers.find(x=>x.custodian_id===q.custodian_id);
      world.backs.unshift({request_id,state:'SUBMITTED',mine:true,can_finish:false,vote_not_counted:false,why_not:null,asked_at:at,valid_until,expense_id:row.expense_id,site_id:row.site_id,site_label:row.site_label,account_code:row.account_code,
        description:row.description,amount:row.amount,currency:row.currency,reason:q.reason,custodian_id:q.custodian_id??null,drawer:till?{...till,state:'OPEN'}:null});
      return ok({approval_request_id:request_id});
    },
    b04_reverse_operating_expense:(q,scope)=>{
      const row=world.rows.find(x=>x.expense_id===q.expense_id), agreed=world.backs.find(x=>x.expense_id===q.expense_id&&x.state==='APPROVED'&&!x.vote_not_counted&&!x.why_not);
      if (row.taken_back) return ok({result_id:REQ});
      if (!agreed||agreed.reason!==q.reason||agreed.custodian_id!==(q.custodian_id??null)) return no(409,'held','APPROVAL_INVALID');
      Object.assign(row,{taken_back:{at,reason:q.reason},take_back:null}); world.backs=world.backs.filter(x=>x.expense_id!==row.expense_id);
      return ok({result_id:REQ});
    },
    open_bank_advice:({expires_at,...q},scope)=>scope!==ES||world.noAdvice?no(403,'forbidden'):(world.bank=q,ok({intent_id:INTENT})),
    register_bank_advice:({intent_id,captured_at,...q},scope)=>scope!==ES?no(403,'forbidden'):!same(q,world.bank)?no(422,'invalid','evidence_intent_digest_mismatch'):ok({artifact_id:DOC}),
    supplier_payment_desk:input=>({rows:world.debt?[{supplier_id:LAND,supplier_label:'Synthetic landlord',currency:'BDT',owed:'1000',bills:2,paid_ahead:'40'}]:[],
      bills:input.supplier_id&&world.debt?[{open_item_id:BILL,bill_number:null,description:'Synthetic rent',bill_date:null,due_date:'2035-01-31',site_id:S,site_label:'North WH-1',currency:'BDT',amount:'600',open:'600'},
        {open_item_id:BILL2,bill_number:'INV-9',bill_date:'2026-12-01',due_date:'2035-01-31',site_id:S,site_label:'North WH-1',currency:'BDT',amount:'400',open:'400'}]:[],more_bills:false,
      advances:input.supplier_id&&world.debt?[{tender_id:ADV,bank_reference:'TXN-1',paid_at:at,site_id:S,site_label:'North WH-1',currency:'BDT',open:'40',not_for:world.notFor??[]}]:[],
      bank_accounts:[{bank_account_id:BANK,account_alias:'main-bank',masked_reference:'**** 1234',currency:'BDT'}],documents:[],
      shops:[{site_id:S,site_label:'North WH-1',business_id:B,business_label:'Bakery'},{site_id:S2,site_label:'South WH-2',business_id:B,business_label:'Bakery'}],suppliers:[{supplier_id:LAND,supplier_label:'Synthetic landlord'}],
      requests:world.pay?[world.pay]:[]}),
    request_supplier_payment_approval:({valid_until,...payment},scope)=>scope!==T?no(403,'forbidden'):(world.pay={request_id:REQ,state:'SUBMITTED',mine:true,asked_at:at,valid_until,can_finish:false,supplier_id:LAND,supplier_label:'Synthetic landlord',payment},ok({approval_request_id:REQ})),
    b04_record_manual_bank_tender:input=>world.pay?.state==='APPROVED'&&same(input,world.pay.payment)?ok({result_id:ADV}):no(409,'held','APPROVAL_INVALID'),
    review_subject:()=>world.subject?{request_id:REQ,state:'SUBMITTED',mine:false,involved:false,asked_at:at,valid_until:'2036-01-01T00:00:00Z',currency:'BDT',...world.subject}:({request_id:REQ,action_key:'RecordOperatingExpense',state:'SUBMITTED',mine:false,involved:world.involved,asked_at:at,valid_until:'2036-01-01T00:00:00Z',amount:'120.5',currency:'BDT',document:world.document,
      names:[{id:S,kind:'SITE',label:'North WH-1'},{id:CAR,kind:'ACCOUNT',label:'5100'},{id:VOUCH,kind:'DOCUMENT',label:null,registered_at:at},{id:LAND,kind:'PARTY',label:'Synthetic landlord'},...(world.noDrawer?[]:[{id:TILL,kind:'DRAWER',label:'North WH-1',opened_at:at,state:'OPEN'}])]})};
  if (before) { Object.assign(world,before[0]); sent.push(...before[1]); }      // what a reload keeps, before the page asks for anything
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.filter(x=>x!==world.closed).map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:{b04_tenders:{ops:Object.keys(commands),authority:Object.values(commands)},b04_open_items:{ops:['request_advance_use_approval','b04_allocate_open_item'],authority:['AllocateOpenItem']},
        reviews:{read:'reviews',ops:['review_approve','review_reject','review_return'],authority:['ReviewAction']}},explore:{ops:{}}}};
    if (commands[op]) sent.push({op,input,scope_id,key:idempotency_key});
    if (world.drop===op) { world.drop=null; answers[op](input,scope_id); throw Error('connection lost'); }
    const answer=answers[op]?.(input??{},scope_id) ?? {rows:[]};
    return structuredClone(answer.status ? answer : {status:200,body:answer});      // as over the wire: the page never holds the server's own rows
  }});
}"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')    # a colour is measured when it has settled
    page.set_default_timeout(10000)
    # Text that cannot be told from what is behind it: less than 4.5 to 1, read as the browser paints it.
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
    button=lambda key:page.get_by_role('button',name=w(key),exact=True)
    tap=lambda key:button(key).click()
    says=lambda key:expect(app).to_contain_text(w(key))
    hides=lambda key:expect(app).not_to_contain_text(w(key))
    warns=lambda key:expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w(key))
    sent=lambda op:[x for x in page.evaluate('sent') if x['op']==op]
    main=lambda *keys:expect(page.locator('.ap-desk .ap-buy-send')).to_have_text([w(x) for x in keys])    # one main button at a time
    # The browser forgets everything; what the server knows, and what was sent, stay.
    def reopen():
        world,done=page.evaluate('[world,sent]')
        page.reload()
        page.evaluate(SCRIPT,[world,done])
    def fresh(place=None,op='operating_expenses'):
        page.goto(place or root+'/money/B41')
        reopen()
        page.locator('#app a[href*="'+op+'"]').first.click()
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
                bad=[x for x in list(ids.values())+['UTC','undefined','null','NaN','_','ap.','[object','CASH','PAYABLE','OWNER','expense_'] if x in text]
                assert not bad,(name,lang,width,bad,text)
                if width==390:
                    for theme in ('light','dark','system'):
                        page.evaluate("t=>document.documentElement.dataset.theme=t",theme)
                        faint=page.evaluate(FAINT)
                        assert not faint,(name,lang,theme,faint)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'cost-{name}-{lang}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))
    pick=lambda field,value:page.locator('#'+field).select_option(value)

    # Nothing is sent until the voucher says what, how much, from where and which account.
    page.goto(root+'/money/B41')
    page.locator('#app a[href*="operating_expenses"]').first.click()
    says('ap.cost.none')
    look('empty')
    tap('ap.cost.new')
    pick('site',ids['S'])
    expect(button('ap.cost.saveVoucher')).to_have_count(0)      # where the money came from is asked first
    pick('from','CASH')
    tap('ap.cost.saveVoucher')
    warns('ap.cost.whatRule')
    page.locator('#what').fill(' রিকশাভাড়া ')
    tap('ap.cost.saveVoucher')
    warns('ap.cost.accountRule')
    pick('account',ids['CAR'])
    tap('ap.cost.saveVoucher')
    warns('ap.cost.drawerRule')
    expect(page.locator('#drawer')).to_contain_text(w('ap.cost.myDrawer'))
    pick('drawer',ids['TILL'])
    tap('ap.cost.saveVoucher')
    warns('ap.desk.amountRule')
    page.locator('#amount').fill('১২০.৫')
    page.locator('#spent').fill('2031-01-01T10:00')
    tap('ap.cost.saveVoucher')
    warns('ap.no.future')
    page.locator('#spent').fill('2026-12-24T16:30')
    look('voucher')
    assert not page.evaluate('sent')
    # The answer to the second step is lost: pressing again sends the same document with the same key, and opens no second place for it.
    page.evaluate("world.drop='register_expense_voucher'")
    tap('ap.cost.saveVoucher')
    warns('ap.desk.unknown')
    tap('ap.cost.saveVoucher')
    says('ap.cost.voucherSaved')
    fare=dict(site_id=ids['S'],expense_account_id=ids['CAR'],amount='120.5',currency='BDT',actual_at='2026-12-24T10:30:00.000Z',paid_from='CASH',description='রিকশাভাড়া',custodian_id=ids['TILL'])
    opened,saved=sent('open_expense_voucher'),sent('register_expense_voucher')
    assert len(opened)==1 and opened[0]['scope_id']==ids['SS'] and opened[0]['input'].pop('expires_at') and opened[0]['input']==fare,opened
    assert len(saved)==2 and saved[0]==saved[1] and saved[0]['scope_id']==ids['SS'],saved
    assert {k:v for k,v in saved[0]['input'].items() if k!='captured_at'}=={**fare,'intent_id':ids['INTENT']},saved
    says('ap.cost.drawerIs')
    expect(app).to_contain_text('North WH-১ · '+w('ap.cost.openedAt').split('{')[0].strip())
    look('kept')

    # The approval is asked for the whole company, with exactly what the voucher says.
    page.evaluate('world.noAsk=true')
    tap('ap.desk.ask')
    warns('ap.cost.askWho')
    page.evaluate("Object.assign(world,{noAsk:false,refuse:'expense_not_enough_cash'})")
    tap('ap.desk.ask')
    warns('ap.no.cashShort')
    page.evaluate('world.refuse=null')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    cost=dict(fare,voucher_id=ids['VOUCH'])
    asked=sent('request_operating_expense_approval')[-1]
    assert asked['scope_id']==ids['T'] and asked['input'].pop('valid_until') and asked['input']==cost,asked
    main('ap.desk.checkApproval')
    look('waiting')
    tap('ap.cost.save')
    warns('ap.no.approval')
    # Closed and opened again: the server gives the request back, and its voucher is not offered a second time.
    fresh()
    says('ap.cost.asked')
    hides('ap.cost.vouchers')
    look('asked')
    page.locator('.ap-desk-asked button').click()
    # Turned down by the other person: that is said, and it can be asked for again.
    page.evaluate("world.state='REJECTED'")
    tap('ap.desk.checkApproval')
    says('ap.desk.closed')
    expect(button('ap.cost.save')).to_have_count(0)
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    # Approved by somebody who took part: the page does not say that it is ready, and offers a new request.
    page.evaluate("Object.assign(world,{state:'APPROVED',lost:true})")
    tap('ap.desk.checkApproval')
    says('ap.cost.lost')
    hides('ap.desk.approved')
    expect(button('ap.cost.save')).to_have_count(0)
    look('lost')
    fresh()
    says('ap.cost.lost')
    says('ap.cost.vouchers')          # its voucher is open again
    page.locator('.ap-desk-asked button').click()
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    # Another person's request opens only when the server says that this person can finish it.
    page.evaluate("Object.assign(world.ask,{mine:false});Object.assign(world,{state:'APPROVED',cannot:true})")
    fresh()
    expect(page.locator('.ap-desk-asked button')).to_have_count(0)
    page.evaluate('world.cannot=false')
    fresh()
    says('ap.desk.youFinish')
    page.evaluate('world.ask.mine=true')
    fresh()
    page.locator('.ap-desk-asked button').click()
    says('ap.desk.approved')
    main('ap.cost.save')
    page.evaluate('world.noRight=true')
    tap('ap.cost.save')
    warns('ap.cost.saveWho')
    page.evaluate('world.noRight=false')
    # The answer is lost after the server did the work: the same press again carries the same key and the same cost.
    page.evaluate("world.drop='b04_record_operating_expense'")
    tap('ap.cost.save')
    warns('ap.desk.unknown')
    tap('ap.cost.save')
    says('ap.cost.saved')
    look('done')
    made=sent('b04_record_operating_expense')
    assert all(x['input']==cost and x['scope_id']==ids['T'] for x in made) and made[-1]['key']==made[-2]['key'],made
    tap('ap.read.operating_expenses')
    expect(page.locator('.ap-rows')).to_contain_text('রিকশাভাড়া')
    expect(page.locator('.ap-rows')).to_contain_text('৳১২০.৫')

    # From the bank, with a document that is not there yet. It is kept once: a voucher that is corrected afterwards names the same one.
    tap('ap.cost.new')
    pick('site',ids['S'])
    page.locator('#what').fill('Power 11')
    pick('account',ids['POWER'])
    pick('from','BANK')
    pick('bank',ids['BANK'])
    page.locator('#bankRef').fill('two words')
    page.locator('#amount').fill('80')
    page.locator('#spent').fill('2026-12-24T16:00')
    tap('ap.cost.saveVoucher')
    warns('ap.desk.refRule')
    page.locator('#bankRef').fill('TXN-৯')
    look('bank')
    page.evaluate('world.noAdvice=true')
    tap('ap.cost.saveVoucher')
    warns('ap.cost.bankWho')
    page.evaluate("Object.assign(world,{noAdvice:false,refuse:'expense_voucher_invalid'})")
    tap('ap.cost.saveVoucher')
    warns('ap.no.other')
    page.evaluate('world.refuse=null')
    page.locator('#what').fill('Power, November')
    tap('ap.cost.saveVoucher')
    says('ap.cost.voucherSaved')
    paid=dict(bank_account_id=ids['BANK'],external_ref='TXN-9',amount='80',currency='BDT',actual_at='2026-12-24T10:00:00.000Z')
    kept=sent('register_bank_advice')
    assert len(kept)==1 and kept[0]['scope_id']==ids['ES'] and {k:v for k,v in kept[0]['input'].items() if k not in ('intent_id','captured_at')}==paid,kept
    power=sent('register_expense_voucher')[-1]['input']
    assert {k:v for k,v in power.items() if k not in ('intent_id','captured_at')}==dict(paid,site_id=ids['S'],expense_account_id=ids['POWER'],paid_from='BANK',description='Power, November',bank_evidence_id=ids['DOC']),power

    # With a document of the bank that is there already, its own sum and time are used, and nothing about the bank is typed.
    page.evaluate("Object.assign(world,{vouchers:[],ask:null,docs:[{bank_evidence_id:ids.DOC,bank_account_id:ids.BANK,external_ref:'TXN-7',amount:'55',currency:'BDT',actual_at:'2026-12-20T09:08:07.654321Z',registered_at:'2026-12-21T00:00:00Z'}]})")
    fresh()
    tap('ap.cost.new')
    pick('site',ids['S'])
    page.locator('#what').fill('Synthetic water')
    pick('account',ids['POWER'])
    pick('from','BANK')
    page.locator('#amount').fill('99')         # typed before the document is chosen: the document's own sum still counts
    pick('doc',ids['DOC'])
    for field in ('amount','bank','bankRef','spent'): expect(page.locator('#'+field)).to_have_count(0)
    look('bankdoc')
    tap('ap.cost.saveVoucher')
    says('ap.cost.voucherSaved')
    water=sent('open_expense_voucher')[-1]['input']
    assert (water['amount'],water['actual_at'],water['external_ref'],water['bank_evidence_id'])==('55','2026-12-20T09:08:07.654321Z','TXN-7',ids['DOC']) and len(sent('register_bank_advice'))==1,water

    # Still owed: who gets the money is needed, and the due date is not before the cost.
    page.evaluate('Object.assign(world,{vouchers:[],drawers:0,roles:["OWNER_SUSPENSE"]})')
    fresh(place=root+'/s/'+ids['S']+'/money/S13')
    tap('ap.cost.new')
    expect(page.locator('#site')).to_have_count(0)
    pick('from','CASH')
    says('ap.cost.noDrawer')
    expect(page.locator('.ap-note a')).to_have_attribute('href',re.compile('/s/'+ids['S']+'/money/S13/f/b04_manage_cash_shift$'))      # one step to the page that opens a drawer
    look('nodrawer')
    # Where the page of the drawers is not there, the same is said, without a way that ends nowhere.
    page.evaluate("world.closed='cash_drawers'")
    fresh(place=root+'/s/'+ids['S']+'/money/S13')
    tap('ap.cost.new')
    pick('from','CASH')
    says('ap.cost.noDrawer')
    expect(page.locator('.ap-note a')).to_have_count(0)
    page.evaluate('world.closed=null')
    fresh(place=root+'/s/'+ids['S']+'/money/S13')
    tap('ap.cost.new')
    pick('from','OWNER')
    says('ap.cost.noRole')
    look('norole')
    expect(button('ap.cost.saveVoucher')).to_have_count(0)
    pick('from','PAYABLE')
    page.locator('#what').fill('Synthetic rent')
    pick('account',ids['POWER'])
    page.locator('#amount').fill('1000')
    page.locator('#spent').fill('2026-12-24T16:00')
    tap('ap.cost.saveVoucher')
    warns('ap.cost.partyRule')
    pick('party',ids['LAND'])
    page.locator('#due').fill('2026-12-23')
    tap('ap.cost.saveVoucher')
    warns('ap.cost.dueRule')
    page.locator('#due').fill('2035-01-31')
    look('owed')
    tap('ap.cost.saveVoucher')
    says('ap.cost.voucherSaved')
    rent=sent('register_expense_voucher')[-1]['input']
    assert (rent['paid_from'],rent['party_id'],rent['due_date'],'custodian_id' in rent)==('PAYABLE',ids['LAND'],'2035-01-31',False),rent
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    page.evaluate("world.state='APPROVED'")
    tap('ap.desk.checkApproval')
    tap('ap.cost.save')
    says('ap.cost.saved')
    page.evaluate("world.old={...world.rows[0],site_id:ids.S}")
    fresh()
    expect(page.locator('.ap-rows')).to_contain_text(w('ap.desk.open')+' ৳১,০০০')
    tap('ap.desk.more')
    expect(page.locator('.ap-rows')).to_contain_text('Synthetic oldest')
    look('list')
    # A cost that was taken back owes nothing any more. The list says so, and never that it was paid.
    page.evaluate("world.rows[0]={...world.rows[0],open:'0',taken_back:{at:'2026-12-24T10:00:00Z',reason:'Synthetic wrong shop'}}")
    fresh()
    first=page.locator('.ap-rows li').first
    for text in (w('ap.desk.undone'),'Synthetic wrong shop'): expect(first).to_contain_text(text)
    for key in ('ap.desk.state.CLEARED','ap.cost.from.PAYABLE'): expect(first).not_to_contain_text(w(key))
    expect(first.locator('s')).to_have_text('৳১,০০০')
    look('takenback')

    # Who reads the costs of one shop only is offered no taking back: that is asked for the whole company.
    page.evaluate("Object.assign(world,{clerk:true,sees:true}); Object.assign(world.rows[0],{taken_back:null,take_back:{why_not:null,drawers:[]}})")
    fresh(place=root+'/s/'+ids['S']+'/money/S13')
    expect(page.locator('.ap-report-row').first).to_contain_text('৳')
    expect(button('ap.desk.undo')).to_have_count(0)
    page.evaluate("Object.assign(world,{clerk:false,sees:false})")
    fresh(place=root+'/s/'+ids['S']+'/money/S13')
    expect(button('ap.desk.undo').first).to_be_visible()      # the same cost, for who may ask

    # Who only hands in vouchers at one shop sees the own ones, and is told who goes on.
    page.evaluate("Object.assign(world,{clerk:true,drawers:1,old:null,rows:[],vouchers:[],ask:null})")
    fresh(place=root+'/s/'+ids['S']+'/money/S13')
    tap('ap.cost.new')
    page.locator('#what').fill('Synthetic tea')
    pick('account',ids['CAR'])
    pick('from','CASH')
    expect(page.locator('#drawer')).to_have_count(0)        # the only drawer needs no choice
    page.locator('#amount').fill('30')
    # Nobody typed the time. After a lost answer the voucher still says the first one, so it stays one voucher.
    before=len(sent('open_expense_voucher'))
    page.evaluate("world.drop='register_expense_voucher'")
    tap('ap.cost.saveVoucher')
    warns('ap.desk.unknown')
    page.wait_for_timeout(50)
    tap('ap.cost.saveVoucher')
    says('ap.cost.voucherSaved')
    assert len(sent('open_expense_voucher'))==before+1 and sent('register_expense_voucher')[-1]==sent('register_expense_voucher')[-2]
    says('ap.cost.askWho')
    expect(button('ap.desk.ask')).to_have_count(0)
    look('clerk')
    assert sent('register_expense_voucher')[-1]['input']['custodian_id']==ids['TILL']
    page.evaluate('Object.assign(world,{noAccount:true,vouchers:[]})')
    fresh(place=root+'/s/'+ids['S']+'/money/S13')
    tap('ap.cost.new')
    says('ap.cost.noAccount')
    page.evaluate('Object.assign(world,{noAccount:false,clerk:false})')

    # Who has to decide reads all of it. Who took part is told before the vote, and is not offered a yes.
    page.evaluate("d=>{ world.document=d; }",dict(fare,evidence_id=ids['VOUCH'],party_id=ids['LAND'],due_date='2035-01-31'))
    subject='https://screen.invalid/#/o/approvals/O06/'+ids['T']+'/f/review_subject/'+ids['REQ']
    page.evaluate("h=>{ location.hash=h; }",subject.split('#')[1])
    # The drawer that pays has a shop and an opening time. A person's id is never on the page.
    expect(app).to_contain_text('North WH-১ · '+w('ap.cost.openedAt').split('{')[0].strip())
    hides('ap.cost.unnamed')
    expect(app).not_to_contain_text(ids['TILL'][:8])
    page.evaluate('world.noDrawer=true')
    reopen()
    says('ap.cost.unnamed')
    page.evaluate('world.noDrawer=false')
    reopen()
    hides('ap.cost.unnamed')
    for key in ('ap.cost.from.CASH','ap.cost.drawerIs','ap.cost.what','ap.cost.at','ap.cost.party'): says(key)
    expect(app).to_contain_text('রিকশাভাড়া')
    hides('ap.desk.unnamed')
    hides('ap.desk.voteLost')
    yes=page.locator('#app .ap-review-actions a[href*="review_approve"]')
    expect(yes).to_have_count(1)
    look('subject')
    page.evaluate('world.involved=true')
    reopen()
    says('ap.desk.voteLost')
    expect(yes).to_have_count(0)
    expect(page.locator('#app .ap-review-actions a[href*="review_reject"]')).to_have_count(1)
    look('involved')

    # Money paid to a supplier before the bill came: for one shop, and it names no bill.
    fresh(op='b04_record_manual_bank_tender')
    says('ap.desk.nothingOwed')
    tap('ap.desk.payAhead')
    pick('supplier',ids['LAND'])
    pick('bank',ids['BANK'])
    page.locator('#bankRef').fill('TXN-11')
    page.locator('#amount').fill('40')
    page.locator('#paidAt').fill('2026-12-24T16:00')
    tap('ap.desk.reviewReceipt')
    warns('ap.desk.shopRule')
    pick('shop',ids['S2'])
    look('ahead')
    tap('ap.desk.reviewReceipt')
    expect(app).to_contain_text(w('ap.desk.willStay').replace('{amount}','৳৪০'))
    expect(app).to_contain_text('South WH-২')
    look('aheadcheck')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    ahead=sent('request_supplier_payment_approval')[-1]['input']
    assert (ahead['allocations'],ahead['site_id'],ahead['party_id'],ahead['evidence_id'])==([],ids['S2'],ids['LAND'],ids['DOC']),ahead
    page.evaluate("Object.assign(world.pay,{state:'APPROVED',vote_not_counted:true})")
    tap('ap.desk.checkApproval')
    says('ap.cost.lost')
    expect(button('ap.desk.payNow')).to_have_count(0)
    page.evaluate("Object.assign(world.pay,{vote_not_counted:false,can_finish:true})")
    fresh(op='b04_record_manual_bank_tender')
    page.locator('.ap-desk-asked button').click()
    tap('ap.desk.payNow')
    says('ap.desk.paid')

    # A cost still owed has no bill number: what its voucher says stands there. A payment its clerk agreed to is not offered for it.
    page.evaluate('Object.assign(world,{debt:true,pay:null})')
    fresh(op='b04_record_manual_bank_tender')
    page.locator('.ap-order').first.click()
    expect(page.locator('legend').first).to_contain_text('Synthetic rent')
    page.evaluate('world.notFor=[ids.BILL]')
    fresh(place=root+'/buying/B21',op='b04_allocate_open_item')
    page.locator('.ap-order').first.click()
    pick('from',ids['ADV']+'/'+ids['S'])
    says('ap.desk.someNotFor')
    assert ids['BILL'] not in page.locator('#bill').inner_html() and ids['BILL2'] in page.locator('#bill').inner_html()
    look('notfor')
    page.evaluate('world.notFor=[ids.BILL,ids.BILL2]')
    fresh(place=root+'/buying/B21',op='b04_allocate_open_item')
    page.locator('.ap-order').first.click()
    pick('from',ids['ADV']+'/'+ids['S'])
    says('ap.no.payOther')
    expect(page.locator('#bill')).to_have_count(0)

    # A cost that was written wrongly. The list offers it, the page asks for the reason, and another person approves it.
    page.evaluate('''()=>{ const at='2026-12-24T10:00:00Z', till=(custodian_id,opened_at)=>({custodian_id,site_label:'North WH-1',opened_at});
      const cost=(expense_id,description,more)=>({expense_id,site_id:ids.S,site_label:'North WH-1',account_code:'5100',party_label:null,account_alias:null,amount:'50',currency:'BDT',actual_at:at,paid_from:'CASH',description,
        drawer:{site_label:'North WH-1',opened_at:at},taken_back:null,take_back:{why_not:null,drawers:[till(ids.TILL,at)]},...more});
      world.tills=[till(ids.TILL,'2026-12-25T03:00:00Z'),till(ids.TILL2,'2026-12-25T04:00:00Z')];
      Object.assign(world,{vouchers:[],old:null,ask:null,noAsk:false,refuse:null,clerk:false,drop:null,backs:[],rows:[cost(ids.ADV,'Synthetic cab'),
        cost(ids.VOUCH,'Synthetic power',{paid_from:'BANK',drawer:null,take_back:{why_not:'BANK_DOCUMENT',drawers:[]}}),
        cost(ids.DOC,'Synthetic rent',{paid_from:'PAYABLE',drawer:null,open:'20',take_back:{why_not:'PAID',drawers:[]}})]}); }''')
    row=lambda text:page.locator('.ap-rows li',has_text=text)
    undo=lambda text:row(text).get_by_role('button',name=w('ap.desk.undo')).click()
    fresh()
    look('backlist')
    # What cannot be taken back says why, and asks for nothing.
    for text,why in (('Synthetic power','ap.no.backBank'),('Synthetic rent','ap.no.backPaid')):
        undo(text)
        says(why)
        expect(page.locator('#reason')).to_have_count(0)
        expect(button('ap.desk.ask')).to_have_count(0)
        if text=='Synthetic power': look('backbank')
        fresh()
    undo('Synthetic cab')
    says('ap.desk.undoWhy')
    says('ap.cost.backTo')
    expect(page.locator('#till')).to_have_count(0)          # one drawer needs no choice
    look('back')
    tap('ap.desk.ask')
    warns('ap.desk.reasonRule')
    page.locator('#reason').fill('  Synthetic: typed twice ')
    page.evaluate('world.noAsk=true')
    tap('ap.desk.ask')
    warns('ap.desk.noRight')
    assert page.locator('#reason').input_value().strip()=='Synthetic: typed twice'
    page.evaluate('world.noAsk=false')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    asked=sent('request_expense_reversal_approval')[-1]
    assert asked['scope_id']==ids['T'] and asked['input'].pop('valid_until') and asked['input']==dict(expense_id=ids['ADV'],reason='Synthetic: typed twice',custodian_id=ids['TILL']),asked
    tap('ap.desk.undoNow')
    warns('ap.no.approval')
    # Approved by somebody who took part: of no use, and a new request can be made at once.
    page.evaluate("Object.assign(world.backs[0],{state:'APPROVED',vote_not_counted:true})")
    fresh()
    says('ap.read.b04_reverse_operating_expense')
    look('backasked')
    page.locator('.ap-desk-asked button').click()
    says('ap.cost.lost')
    expect(button('ap.desk.undoNow')).to_have_count(0)
    # Meanwhile the drawer was closed. Two others are open now, and the page asks which one gets the money.
    page.evaluate("Object.assign(world.rows[0].take_back,{drawers:world.tills}); Object.assign(world.backs[0],{vote_not_counted:false,why_not:'DRAWER_CHANGED'})")
    fresh()
    page.locator('.ap-desk-asked button').click()
    says('ap.no.backChanged')
    assert page.locator('#reason').input_value()=='Synthetic: typed twice'       # said once already
    page.locator('#reason').fill('Synthetic: not ours')
    tap('ap.desk.ask')
    warns('ap.cost.drawerRule')
    pick('till',ids['TILL2'])
    look('backdrawers')
    tap('ap.desk.ask')
    says('ap.desk.waitingWhy')
    assert sent('request_expense_reversal_approval')[-1]['input']['custodian_id']==ids['TILL2']
    # While a request is open the list does not offer the same cost a second time.
    fresh()
    expect(row('Synthetic power').get_by_role('button',name=w('ap.desk.undo'))).to_be_visible()
    expect(row('Synthetic cab').get_by_role('button',name=w('ap.desk.undo'))).to_have_count(0)
    page.evaluate("Object.assign(world.backs[0],{state:'APPROVED',can_finish:true})")
    fresh()
    page.locator('.ap-desk-asked button').first.click()
    main('ap.desk.undoNow')
    look('backready')
    # The answer gets lost on the way. The same thing goes again, with the same key, and the cost is taken back once.
    page.evaluate("world.drop='b04_reverse_operating_expense'")
    tap('ap.desk.undoNow')
    warns('ap.desk.unknown')
    tap('ap.desk.undoNow')
    says('ap.desk.undone')
    done=sent('b04_reverse_operating_expense')[-2:]
    assert done[0]==done[1] and done[0]['input']==dict(expense_id=ids['ADV'],reason='Synthetic: not ours',custodian_id=ids['TILL2']),done
    look('backdone')
    fresh()
    expect(row('Synthetic cab')).to_contain_text(w('ap.desk.undone'))
    # No open drawer at all: the page says what is missing.
    page.evaluate("Object.assign(world.rows[0],{taken_back:null,take_back:{why_not:'NO_DRAWER',drawers:[]}})")
    fresh()
    undo('Synthetic cab')
    says('ap.no.backDrawer')
    # Who decides reads which cost it is and where the money goes.
    page.evaluate('''()=>{ world.subject={action_key:'ReverseOperatingExpense',amount:'50',document:{expense_voucher_id:ids.ADV,reason:'Synthetic: not ours',custodian_id:ids.TILL2},
      names:[{id:ids.ADV,kind:'EXPENSE',label:'Synthetic cab',site_label:'North WH-1',account_code:'5100',paid_from:'CASH',actual_at:'2026-12-24T10:00:00Z',party_label:null,amount:'50',currency:'BDT'},{id:ids.TILL2,kind:'DRAWER',label:'North WH-1',opened_at:'2026-12-25T04:00:00Z',state:'OPEN'}]}; }''')
    page.evaluate("h=>{ location.hash=h; }",subject.split('#')[1])
    for key in ('ap.cost.backTo','ap.cost.from.CASH','ws.field.reason'): says(key)
    for text in ('Synthetic cab','Synthetic: not ours'): expect(app).to_contain_text(text)
    hides('ap.desk.unnamed')
    look('backsubject')
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',timeout:300000});
});
