// A payment to a supplier that came back, or that was never made, is taken back whole, on the page and on the real server (C-329, #514, #545): which of the two, the bank's paper or the drawer, a reason, another person's approval.
// Synthetic data only, in a throwaway PostgreSQL. It runs where the server names the payments that can be taken back.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures,ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

if (process.argv.length===2 && CONSOLE_OPS.payments_back) {
  test('A payment to a supplier is taken back whole, with the reason and another person, on the page and the real server',()=>{
    execFileSync('python3',['-c',String.raw`
import json,os,re,subprocess,sys,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
sys.path.insert(0,'ui/tests')
import run_pg
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
w=lambda key:words[key]['BN']

def journey(browser,info,server):
    origin,errors=info['origin'],[]
    session=json.dumps(dict(access_token=info['token'],token_type='bearer',expires_in=3600,expires_at=4102444800,refresh_token='synthetic-not-used',
        user=dict(id=info['subject'],aud='authenticated',app_metadata={},user_metadata={},is_anonymous=False)))
    def person(user=None):
        page=browser.new_context(viewport=dict(width=390,height=844),device_scale_factor=2 if os.getenv('APP_SHOTS') else 1).new_page()
        page.set_default_timeout(15000)
        page.on('pageerror',lambda e:errors.append(str(e)))
        own=session if not user else json.dumps(dict(json.loads(session),access_token=user['token'],user=dict(json.loads(session)['user'],id=user['subject'])))
        page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(own)+");localStorage.setItem('core10.language','BN')")
        return page
    page=person(); app=page.locator('#app')
    sent=[]
    page.on('request',lambda x:sent.append(dict(op=x.url.split('/')[-1],**json.loads(x.post_data))) if x.method=='POST' and '/api/v1/workspace/' in x.url else None)
    tap=lambda key:page.get_by_role('button',name=w(key),exact=True).click()
    says=lambda text:expect(app).to_contain_text(text)
    silent=lambda text:expect(app).not_to_contain_text(text)
    def shot(name,page=page):
        text=page.inner_text('#app')
        assert not re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-|UTC|undefined|NaN|[A-Z]+_[A-Z]+',text),text
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-payback-{name}-{width}.png'),full_page=width==390)
            page.set_viewport_size(dict(width=390,height=844))
    def answer(op,key):
        with page.expect_response(origin+'/api/v1/workspace/'+op) as got: tap(key)
        assert got.value.status==200,got.value.text()
    def tell(message,answer='done'):
        server.stdin.write(message+'\n'); server.stdin.flush()
        said=json.loads(server.stdout.readline()); assert said==answer,said
    card=lambda text:page.locator('.ap-cards .ap-order',has_text=text)
    take=page.get_by_role('button',name=w('ap.read.reverse_supplier_payment'),exact=True)
    base=origin+'/#/b/'+info['business']+'/money/B41'
    page.goto(base)
    app.locator('a[href$="/f/payments_back"]').first.click()
    # Every payment by its supplier, the bank's own number or the drawer, and the day. The one that still stands on a bill says so.
    expect(page.locator('.ap-cards .ap-order')).to_have_count(4); expect(card('TXN-১')).to_contain_text('২০০'); expect(card(w('ap.cost.from.CASH'))).to_contain_text('৯০')
    expect(page.locator('.ap-cards li',has_text='TXN-১')).to_contain_text(w('ap.no.backOnBills')); shot('list')
    page.locator('#supplier').select_option(label='Synthetic mills'); expect(page.locator('.ap-cards .ap-order')).to_have_count(1)
    page.locator('#supplier').select_option(label=w('ap.off.all')); expect(page.locator('.ap-cards .ap-order')).to_have_count(4)
    card('TXN-১').click(); says(w('ap.no.backOnBills')); expect(app.locator('a[href$="/f/paid_bills"]')).to_have_count(1); expect(page.locator('#way')).to_have_count(0); shot('on-bills'); tap('ap.back')
    # The bank sent the money back: what its paper says is written, and nothing else is asked. A wrong number or a time before the payment is stopped here.
    card('TXN-২').click(); page.locator('#way').select_option('MONEY_BACK'); says(w('ap.cost.returnLead')); expect(page.locator('#reason')).to_have_count(0)
    tap('ap.cost.keepReturn'); expect(app.locator('[role=alert]').first).to_contain_text(w('ap.desk.refRule'))
    page.locator('#ref').fill('BACK-7'); page.locator('#came').fill('2024-01-01T10:00'); tap('ap.cost.keepReturn'); expect(app.locator('[role=alert]').first).to_contain_text(w('ap.cost.cameEarly'))
    page.wait_for_timeout(max(0,(info['paid']//60000+1)*60000-page.evaluate('Date.now()'))+1500)      # the time on the paper is a whole minute after the payment, and the page never runs ahead of the server's whole seconds
    page.locator('#came').fill(page.evaluate("new Date(Date.now()+6*3600000).toISOString().slice(0,16)")); shot('paper')
    answer('register_bank_return_advice','ap.cost.keepReturn'); says(w('ap.cost.returnKept')); says('BACK-৭'); says(w('ap.payback.stays.MONEY_BACK'))
    # Another paper can be written when this one is wrong, and the one that is kept is still there.
    tap('ap.payback.otherPaper'); expect(page.locator('#ref')).to_have_value(''); tap('ap.payback.keptPapers'); says('BACK-৭')
    tap('ap.desk.ask'); expect(app.locator('[role=alert]').first).to_contain_text(w('ap.payback.reasonHint.MONEY_BACK'))
    page.locator('#reason').fill('হিসাব নম্বর ভুল ছিল'); shot('ask')
    answer('request_payment_back_approval','ap.desk.ask'); says(w('ap.desk.waitingWhy')); says('হিসাব নম্বর ভুল ছিল'); says('BACK-৭'); expect(take).not_to_have_class(re.compile('ap-buy-send'))
    def read(who,texts,lost):
        other=person(info['readers'][who])
        other.goto(origin+'/#/o/approvals/O06')
        other.locator('.ap-review a[href*="/review_subject/"]').first.click()
        subject=other.locator('.ap-subject')
        for text in texts: expect(subject).to_contain_text(text)
        expect(subject).not_to_contain_text(w('ap.desk.unnamed'))
        expect(subject.get_by_text(w('ap.desk.voteLost'))).to_have_count(1 if lost else 0)
        shot('read-'+who,other); other.context.close()
    paper=('Synthetic mills','TXN-২','৭৫','BACK-৭','হিসাব নম্বর ভুল ছিল',w('ap.payback.payment'),w('ap.payback.case.MONEY_BACK'),w('ap.cost.returnPaper'),w('ap.payback.stays.MONEY_BACK'))
    read('payer',paper,True); read('rev2',paper,False)
    # The approval of who paid does not count. It is asked for again with the words already there, and another person agrees.
    tell('approve payer'); tap('ap.desk.checkApproval'); says(w('ap.cost.lost')); expect(take).to_have_count(0); shot('lost')
    tap('ap.desk.askNew'); expect(page.locator('#reason')).to_have_value('হিসাব নম্বর ভুল ছিল'); expect(page.locator('#way')).to_have_value('MONEY_BACK')
    answer('request_payment_back_approval','ap.desk.ask'); says(w('ap.desk.waitingWhy')); tell('approve rev2')
    # The page is closed before the work is done: it is still there, once.
    page.goto(origin+'/#/b/'+info['business']); page.goto(base+'/f/payments_back'); page.reload()
    says(w('ap.desk.askedPayments')); expect(page.locator('.ap-desk-asked .ap-order')).to_have_count(1); expect(card('TXN-২')).to_have_count(1)
    card('TXN-২').click(); says(w('ap.desk.approved')); expect(take).to_have_class(re.compile('ap-buy-send')); shot('approved')
    tell('books',{'1000':'-335','1010':'-90','2000':'-220','1500':'225'})
    answer('reverse_supplier_payment','ap.read.reverse_supplier_payment'); says(w('ap.payback.done')); shot('done')
    tell('books',{'1000':'-260','1010':'-90','2000':'-220','1500':'150'})
    # What was asked and what was done say the same. The approval stands at the top of the company, the money in its own books.
    said=[x for x in sent if x['op'] in ('request_payment_back_approval','reverse_supplier_payment')]; plain=lambda x:{k:v for k,v in x['input'].items() if k!='valid_until'}
    assert [x['op'] for x in said]==['request_payment_back_approval']*2+['reverse_supplier_payment'] and plain(said[0])==plain(said[1])==plain(said[2]),said
    assert said[0]['scope_id']==said[1]['scope_id']==info['root'] and said[2]['scope_id']==info['leaf'],said
    # It was never paid, only written: no paper of the bank is asked for.
    def whole(name,way,reason,stays,drawer=None):
        page.goto(origin+'/#/b/'+info['business']); page.goto(base+'/f/payments_back'); page.reload(); card(name).click(); page.locator('#way').select_option(way)
        says(w(stays)); expect(page.locator('#ref')).to_have_count(0); says(w('ap.payback.reasonHint.'+('CASH_BACK' if way=='MONEY_BACK' else way)))
        if drawer: choose(drawer)
        page.locator('#reason').fill(reason); shot('ask-'+way.lower())
        answer('request_payment_back_approval','ap.desk.ask'); says(w('ap.desk.waitingWhy')); tell('approve rev2'); tap('ap.desk.checkApproval'); says(w('ap.desk.approved'))
    whole('TXN-৩','WRITTEN_WRONG','একই টাকা দুবার লেখা হয়েছিল','ap.payback.stays.WRITTEN_WRONG'); answer('reverse_supplier_payment','ap.read.reverse_supplier_payment'); says(w('ap.payback.done'))
    tell('books',{'1000':'-200','1010':'-90','2000':'-220','1500':'90'})
    # Cash that came back goes into a drawer that is open. The drawer it was asked for closed meanwhile: said, and asked for again with the one that runs now.
    # Two drawers of one shop, opened in the same minute: each says whose it is, and until one is chosen nothing goes out.
    tell('two drawers'); clerk=w('ap.cost.drawerOf').replace('{who}',w('ap.home.who.CLERK'))
    def choose(whose):
        options=page.locator('#choice option'); texts=[x for x in options.all_inner_texts() if 'Synthetic shop' in x]
        assert len(texts)==2 and len(set(texts))==2 and sum(clerk in x for x in texts)==1 and sum(w('ap.cost.aDrawer') in x for x in texts)==1,texts
        before=len(sent); page.locator('#reason').fill('x'); tap('ap.desk.ask'); expect(app.locator('[role=alert]').first).to_contain_text(w('ap.payback.drawerRule')); assert len(sent)==before
        page.locator('#choice').select_option(index=[whose in x for x in options.all_inner_texts()].index(True)); expect(page.locator('#choice option:checked')).to_contain_text(whose)
    whole(w('ap.cost.from.CASH'),'MONEY_BACK','দোকানি নগদ ফেরত দিয়েছে','ap.payback.stays.MONEY_BACK',clerk); says(clerk); says(w('ap.cost.backTo')); says(w('ap.hand.amount')); expect(app).not_to_contain_text(w('ap.desk.paidAmount'))
    tell('new drawer'); tap('ap.desk.checkApproval'); says(w('ap.no.backChanged')); expect(take).to_have_count(0); shot('drawer-changed')
    tap('ap.desk.askNew'); expect(page.locator('#choice option:checked')).to_contain_text(clerk); shot('two-drawers'); answer('request_payment_back_approval','ap.desk.ask'); tell('approve rev2'); tap('ap.desk.checkApproval'); answer('reverse_supplier_payment','ap.read.reverse_supplier_payment'); says(w('ap.payback.done'))
    tell('books',{'1000':'-200','1010':'0','2000':'-220','1500':'0'})
    page.goto(origin+'/#/b/'+info['business']); page.goto(base+'/f/payments_back'); page.reload()
    past=page.locator('.ap-rows li'); expect(past).to_have_count(3); expect(page.locator('.ap-cards .ap-order')).to_have_count(1); expect(page.locator('.ap-desk-asked')).to_have_count(0)
    expect(past.filter(has_text=clerk)).to_have_count(1); expect(past.filter(has_text='BACK-৭')).to_contain_text(w('ap.payback.case.MONEY_BACK')); expect(past.filter(has_text='TXN-৩')).to_contain_text(w('ap.payback.case.WRITTEN_WRONG')); shot('after')
    # Someone with the right at the legal entity only reads all of it, and is told who does it. Someone without the right is told that.
    other=person(info['readers']['buyer']); other.goto(base+'/f/payments_back')
    expect(other.locator('#app')).to_contain_text(w('ap.off.who')); expect(other.locator('#app')).to_contain_text('TXN-১'); expect(other.locator('.ap-cards .ap-order')).to_have_count(0); other.context.close()
    other=person(info['readers']['rev2']); other.goto(base+'/f/payments_back')
    expect(other.locator('#app')).to_contain_text(w('ap.desk.noRight')); expect(other.locator('#app')).not_to_contain_text('TXN'); other.context.close()
    tell('one more')
    for step in ('list','ask'):
        page.reload()
        if step=='ask': card('TXN-৪').click(); page.locator('#way').select_option('WRITTEN_WRONG'); expect(page.locator('#reason')).to_be_visible()
        for language in ('BN','ENG_BNG','EN'):
            page.locator('.ap-sheet select').first.select_option(language)
            expect(app).to_contain_text(words['ap.payback.which' if step=='list' else 'ap.payback.askWhy'][language])
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(language,width)
                assert not page.evaluate("[...document.querySelectorAll('.ap-sheet button,.ap-sheet input,.ap-sheet select,.ap-sheet textarea')].filter(x=>x.checkVisibility() && x.getBoundingClientRect().height<44).map(x=>x.outerHTML)"),(language,width)
        page.locator('.ap-sheet select').first.select_option('BN')
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-payback-page-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_payback_page')
        psql(run_pg.migration_sql(Path('migrations')),db='app_payback_page')
        with subprocess.Popen(['node','tests/app-payback.test.mjs',str(sock),'app_payback_page'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
            try:
                info=json.loads(server.stdout.readline())
                with sync_playwright() as engine:
                    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
                    journey(browser,info,server)
                    browser.close()
            finally:
                server.stdin.close()
        assert server.returncode==0
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{stdio:['ignore','inherit','inherit']});
  });
} else if (process.argv.length>2) {
  await serve(...process.argv.slice(2));
}

// Only the disposable, socket-only database created above.
async function serve(socketDir,database) {
  let server;
  const members=['boss','buyer','payer','owner','till','helper',...ROUTE_MEMBERS], H=await uiHarness('pk',members,{socketDir,database}), {admin,w,verify,key,S,trust}=H;
  try {
    const {A}=await H.setup({A:members});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A), entity=await fixture.entity(), now=(ms=0)=>new Date(Date.now()+ms).toISOString();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await H.bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const done=async(who,op,input,scope)=>{const r=await call(who,op,input,scope,{idempotency_key:key(op)});assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},${A.vf},'ALLOW')`;
    const leaf=randomUUID(), profile=randomUUID(), business=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-payback',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-payback',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-payback')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from) VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z')`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from) VALUES (${randomUUID()},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z')`;});
    await A.grant('owner','CreateSite');
    const {site_id}=await done('owner','create_site',{business_id:business,site_name:'Synthetic shop',site_kind:'SHOP',site_code:'ONE',effective_from:now()});
    const [{shop}]=await admin`SELECT id shop FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${site_id}`;
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={}, currency='XTS';
    for (const [code,kind] of [['1000','ASSET'],['1010','ASSET'],['2000','LIABILITY'],['1500','ASSET'],['5100','EXPENSE']]) account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) id`)[0].id;
    await grantAt('owner','SetAccountRole',leaf);
    const role=(role_key,code)=>done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    await role('SUPPLIER_PAYABLE','2000'); await role('SUPPLIER_ADVANCE','1500'); await role('CASH_ON_HAND','1010');
    // One person has the right in both places, one at the legal entity only. Who paid may approve things too, and that vote does not count here.
    for (const action of ['ReverseTenderAllocation','ReverseSupplierPayment']) { await grantAt('boss',action,leaf); await A.grant('boss',action); }
    for (const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence','SwitchContext']) await grantAt('boss',action,leaf);
    for (const action of ['ReverseSupplierPayment','SwitchContext']) await grantAt('buyer',action,leaf);      // work_context names only the places a person may switch to
    for (const action of ['OpenEvidenceIntent','RegisterExpenseEvidence','RecordOperatingExpense','PaySupplierInCash']) await grantAt('buyer',action,shop);
    for (const who of ['till','helper']) for (const action of ['OpenEvidenceIntent','ManageCashShift','RegisterCashCountEvidence']) await grantAt(who,action,shop);
    for (const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence','RecordManualBankTender']) await grantAt('payer',action,leaf);
    await A.grant('buyer','RecordOperatingExpense'); await A.grant('buyer','PaySupplierInCash'); await A.grant('payer','RecordManualBankTender'); for (const who of ['rev1','rev2','payer']) await A.grant(who,'ReviewAction');
    await A.grant('owner','RegisterParty');
    const approve=async who=>{
      const x=(await call(who,'reviews',{})).body.rows[0];
      await done(who,'review_approve',{request_id:x.request_id ?? x.id,expected_request_version:Number(x.request_version),review_stage_key:x.stage_key,request_payload_hash:x.request_payload_hash,
        route_version_id:x.route_version_id,stage_assignment_id:x.stage_assignment_id,reason:'Synthetic: checked and agreed'});
    };
    const supplier={};
    for (const name of ['landlord','mills']) supplier[name]=(await done('owner','register_party',{party_name:'Synthetic '+name,role_key:'supplier'})).party_id;
    await new Promise(resolve=>setTimeout(resolve,600));      // nothing at a shop is older than the shop
    const bill=async(party_id,description,amount,due_date)=>{
      const q={site_id,expense_account_id:account['5100'],currency,actual_at:now(-100),amount,paid_from:'PAYABLE',party_id,due_date,description};
      const {intent_id}=await done('buyer','open_expense_voucher',{...q,expires_at:now(3600000)},shop), {artifact_id:voucher_id}=await done('buyer','register_expense_voucher',{...q,intent_id,captured_at:now(-20)},shop);
      await done('buyer','request_operating_expense_approval',{...q,voucher_id,valid_until:now(3600000)}); await approve('rev1');
      await done('buyer','b04_record_operating_expense',{...q,voucher_id});
      return (await admin`SELECT open_item_id id FROM fin.expense_voucher WHERE evidence_id=${voucher_id}`)[0].id;
    };
    const rent=await bill(supplier.landlord,'Synthetic rent','300','2035-01-31'), water=await bill(supplier.landlord,'Synthetic water','120','2035-02-28');
    const bank=randomUUID();
    await admin.begin(async tx=>{ await tx`SET LOCAL session_replication_role=replica`;       // how a bank account is made is tested in app-supplier-payment
      await tx`INSERT INTO pay.bank_account (id,tenant_id,entity_id,account_alias,currency,masked_reference,state,ledger_account_id) VALUES (${bank},${A.T},${entity},'synthetic-bank',${currency},'****0001','ACTIVE',${account['1000']})`; });
    let paid;
    const byBank=async(external_ref,party_id,amount,where)=>{
      const paper={bank_account_id:bank,external_ref,amount,currency,actual_at:paid=now(-100)}, {intent_id}=await done('payer','open_bank_advice',{...paper,expires_at:now(3600000)},leaf);
      const payment={...paper,party_id,evidence_id:(await done('payer','register_bank_advice',{...paper,intent_id,captured_at:now(-10)},leaf)).artifact_id,...where};
      await done('payer','request_supplier_payment_approval',{...payment,valid_until:now(3600000)}); await approve('rev1');
      await done('payer','b04_record_manual_bank_tender',payment,leaf);
    };
    // One payment on a bill, two that wait for a bill, and one out of a drawer whose bill it came off already.
    await byBank('TXN-1',supplier.landlord,'200',{allocations:[{open_item_id:rent,amount:'200'}]});
    await byBank('TXN-2',supplier.mills,'75',{allocations:[],site_id}); await byBank('TXN-3',supplier.landlord,'60',{allocations:[],site_id});
    const person=async who=>(await admin`SELECT principal_id id FROM iam.membership WHERE id=${A.m[who]}`)[0].id, till=await person('till');
    const count=async (more,who='till')=>{ const q={site_id,custodian_id:await person(who),currency,...more}, {intent_id}=await done(who,'open_cash_sheet',{...q,expires_at:now(3600000)},shop);
      await done(who,'b04_manage_cash_shift',{...q,sheet_id:(await done(who,'register_cash_sheet',{...q,intent_id,captured_at:now()},shop)).artifact_id},shop); };
    await count({action:'OPEN',actual_at:now(-50),counted_amount:'500'}); await new Promise(resolve=>setTimeout(resolve,60));
    const cash={site_id,custodian_id:till,party_id:supplier.landlord,amount:'90',currency,actual_at:now(-5),allocations:[{open_item_id:water,amount:'90'}]}, {intent_id}=await done('buyer','open_supplier_voucher',{...cash,expires_at:now(3600000)},shop);
    const hand={...cash,voucher_id:(await done('buyer','register_supplier_voucher',{...cash,intent_id,captured_at:now(-1)},shop)).artifact_id};
    await done('buyer','request_supplier_cash_approval',{...hand,valid_until:now(3600000)}); await approve('rev1');
    const tender=(await done('buyer','pay_supplier_in_cash',hand,shop)).result_id;
    const off={...(await call('boss','paid_bills',{entity_id:entity},leaf)).body.rows.find(x=>x.tender_id===tender).request,reason:'Synthetic: off its bill first'};
    await done('boss','request_payment_off_bill_approval',{...off,valid_until:now(3600000)}); await approve('rev1'); await done('boss','b04_reverse_tender_allocation',off,leaf);
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const reader=async who=>({token:await H.token(who),subject:S(who)});
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,business,root:A.R,leaf,paid:Date.parse(paid),readers:{payer:await reader('payer'),rev2:await reader('rev2'),buyer:await reader('buyer')},...await reader('boss')}));
    for await (const message of createInterface({input:process.stdin})) {
      let said='done';
      if (message.startsWith('approve ')) await approve(message.slice(8));
      else if (message==='new drawer') { await count({action:'CLOSE',actual_at:now(-1),counted_amount:'410'}); await count({action:'OPEN',actual_at:now(-1),counted_amount:'410'}); }
      else if (message==='two drawers') {
        // A second cashier opens a drawer in the same shop, and the demo says what the first one does here. The option itself is tested in b04-eng-demo-members.
        await count({action:'OPEN',actual_at:now(-1),counted_amount:'500'},'helper'); const [approver_id,checker_id]=[await person('owner'),await person('payer')];
        await admin.begin(async tx=>{ await tx`SET LOCAL session_replication_role=replica`; const id=randomUUID();
          const plain=(await tx`SELECT attname n FROM pg_attribute WHERE attrelid='ops.command_receipt'::regclass AND attnum>0 AND NOT attisdropped AND attgenerated=''`).map(x=>x.n);
          await tx`INSERT INTO ops.command_receipt ${tx(plain)} SELECT ${tx(plain.map(n=>'n.'+n))} FROM (SELECT x FROM ops.command_receipt x WHERE x.tenant_id=${A.T} ORDER BY x.created_at LIMIT 1) c
            CROSS JOIN LATERAL jsonb_populate_record(c.x,jsonb_build_object('id',${id}::text,'occurrence_id',${id}::text,'action_key','SetDemoMembers','idempotency_key',${id}::text,'request_ref',NULL,
              'result_projection',${tx.json({revision:'1',state:'ON',approver_id,clerk_id:till,registrar_id:null,checker_id})}::jsonb)) n`; });
      }
      else if (message==='one more') await byBank('TXN-4',supplier.mills,'40',{allocations:[],site_id});
      else {
        assert.equal(message,'books');
        said={};
        for (const code of ['1000','1010','2000','1500']) said[code]=(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
      }
      console.log(JSON.stringify(said));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
