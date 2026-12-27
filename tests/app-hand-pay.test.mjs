// The bills of a supplier paid by hand, out of the drawer of a shop, by one person on the page and on the real server: the voucher, another person's approval, the money (Center K-212).
// Synthetic data only, in a throwaway PostgreSQL. It runs where the server can pay a supplier in cash.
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

if (process.argv.length===2 && CONSOLE_OPS.pay_supplier_in_cash) {
  test('A supplier is paid out of a drawer with a voucher and another person, on the page and the real server',()=>{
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
    page=browser.new_page(viewport=dict(width=390,height=844),device_scale_factor=2 if os.getenv('APP_SHOTS') else 1)
    page.set_default_timeout(15000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(session)+");localStorage.setItem('core10.language','BN')")
    app=page.locator('#app')
    sent=[]
    page.on('request',lambda x:sent.append(dict(op=x.url.split('/')[-1],**json.loads(x.post_data))) if x.method=='POST' and '/api/v1/workspace/' in x.url else None)
    tap=lambda key:page.get_by_role('button',name=w(key),exact=True).click()
    says=lambda text:expect(app).to_contain_text(text)
    def shot(name):
        text=app.inner_text()
        assert not re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-|UTC|undefined|NaN',text),text
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-hand-{name}-{width}.png'),full_page=width==390)
            page.set_viewport_size(dict(width=390,height=844))
    def answer(op,key):
        with page.expect_response(origin+'/api/v1/workspace/'+op) as got: tap(key)
        assert got.value.status==200,got.value.text()

    def tell(message,answer):
        server.stdin.write(message+'\n'); server.stdin.flush()
        assert json.loads(server.stdout.readline())==answer
    card=lambda text:page.locator('.ap-cards .ap-order',has_text=text)
    hand=origin+'/#/b/'+info['business']+'/money/B41/f/supplier_cash'
    page.goto(origin+'/#/b/'+info['business']+'/money/B41')
    app.locator('a[href$="/f/supplier_cash"]').first.click()
    # Two shops: which one, before anybody's bills are shown. The other shop owes nothing.
    says(w('ap.hand.chooseShop'))
    page.locator('#site').select_option(label='Synthetic shop two')
    says(w('ap.desk.nothingOwed'))
    page.locator('#site').select_option(label='Synthetic shop')
    expect(card('Synthetic landlord')).to_contain_text('৳৪৭০' if info['currency']=='BDT' else '৪৭০')
    expect(card('Synthetic landlord')).to_contain_text('২টা বিলে')
    shot('list')
    card('Synthetic landlord').click()
    # One drawer is open: nobody has to choose it, and what it holds is not said.
    says(w('ap.cost.aDrawer')); expect(page.locator('#drawer')).to_have_count(0); expect(app).not_to_contain_text('৫০০')
    tap('ap.desk.reviewReceipt'); says(w('ap.desk.payNone'))
    bill=lambda text:page.locator('fieldset',has_text=text)
    bill('Synthetic water').locator('input').fill('121'); tap('ap.desk.reviewReceipt'); says(w('ap.no.payAbove'))
    bill('Synthetic water').locator('input').fill('৫০')
    bill('Synthetic rent').get_by_role('button',name=w('ap.desk.payAll'),exact=True).click()
    says('৪০০')
    # Money paid ahead has no account at this company yet: said before anything is written.
    page.locator('#amount').fill('450'); says(w('ap.desk.willStay').split('{amount}')[1]); tap('ap.desk.reviewReceipt'); says(w('ap.no.noAdvance'))
    page.locator('#amount').fill('')
    shot('write')
    tap('ap.desk.reviewReceipt'); says(w('ap.hand.voucherWhy')); says('Synthetic rent'); says('৩৫০')
    shot('review')
    answer('register_supplier_voucher','ap.cost.saveVoucher')
    says(w('ap.cost.voucherSaved')); says(w('ap.hand.askWhy'))
    shot('ask')
    # The page is closed before anybody asked: the voucher is still there.
    page.goto(origin+'/#/b/'+info['business']); page.goto(hand); page.reload()
    page.locator('#site').select_option(label='Synthetic shop')
    says(w('ap.cost.vouchers')); card('৪০০').click()
    says('Synthetic water'); answer('request_supplier_cash_approval','ap.desk.ask')
    says(w('ap.desk.waitingWhy')); expect(page.get_by_role('button',name=w('ap.desk.payNow'),exact=True)).not_to_have_class(re.compile('ap-buy-send'))
    # Whoever is asked reads what the voucher says, before the answer. The one who keeps the drawer is told that their answer will not count.
    def read(who,lost):
        user=info['readers'][who]
        other=browser.new_context(viewport=dict(width=390,height=844),device_scale_factor=2 if os.getenv('APP_SHOTS') else 1).new_page()
        other.set_default_timeout(15000)
        other.on('pageerror',lambda e:errors.append(who+': '+str(e)))
        own=json.dumps(dict(json.loads(session),access_token=user['token'],user=dict(json.loads(session)['user'],id=user['subject'])))
        other.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(own)+");localStorage.setItem('core10.language','BN')")
        other.goto(origin+'/#/o/approvals/O06')
        other.locator('.ap-review a[href*="/review_subject/"]').first.click()
        subject=other.locator('.ap-subject')
        for text in ('Synthetic landlord','Synthetic rent','Synthetic water','৪০০','৩৫০','৫০','Synthetic shop',w('ap.cost.drawerIs'),w('ap.hand.at')): expect(subject).to_contain_text(text)
        expect(subject).not_to_contain_text(w('ap.desk.arrived')); expect(subject).not_to_contain_text(w('ap.desk.unnamed'))
        expect(subject.get_by_text(w('ap.desk.voteLost'))).to_have_count(1 if lost else 0)
        text=other.inner_text('#app'); assert not re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-|UTC|undefined|NaN',text),text
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                other.set_viewport_size(dict(width=width,height=844)); other.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-hand-read-{who}-{width}.png'))
        other.context.close()
    read('till',True); read('rev1',False)
    # The approval of the one who keeps the drawer does not count: said here, and another person is asked.
    tell('approve till','approved'); tap('ap.desk.checkApproval')
    says(w('ap.cost.lost')); expect(page.get_by_role('button',name=w('ap.desk.payNow'),exact=True)).to_have_count(0)
    shot('lost')
    answer('request_supplier_cash_approval','ap.desk.ask'); says(w('ap.desk.waitingWhy'))
    tell('approve rev1','approved'); tap('ap.desk.checkApproval'); says(w('ap.desk.approved'))
    shot('approved')
    tell('books',{'1010':'0','2000':'-470'})      # opening a drawer is no entry in the books
    answer('pay_supplier_in_cash','ap.desk.payNow'); says(w('ap.desk.paid'))
    shot('paid')
    tell('books',{'1010':'-400','2000':'-70'})
    # The voucher, both requests and the payment say the same thing, word for word; the voucher at the shop, the request at the root.
    facts=lambda x:{k:v for k,v in x['input'].items() if k not in ('expires_at','captured_at','intent_id','valid_until','voucher_id')}
    said=[(op,x) for op in ('open_supplier_voucher','register_supplier_voucher','request_supplier_cash_approval','pay_supplier_in_cash') for x in sent if x['op']==op]
    assert [op for op,_ in said]==['open_supplier_voucher','register_supplier_voucher','request_supplier_cash_approval','request_supplier_cash_approval','pay_supplier_in_cash'],said
    assert all(facts(x)==facts(said[0][1]) for _,x in said),said
    assert len({x['scope_id'] for op,x in said if not op.startswith('request')})==1 and said[0][1]['scope_id']!=said[2][1]['scope_id'],said
    tap('ap.read.supplier_cash'); page.locator('#site').select_option(label='Synthetic shop')
    says(w('ap.hand.past')); expect(page.locator('.ap-rows li',has_text='Synthetic landlord')).to_contain_text('৪০০'); expect(card('Synthetic landlord')).to_contain_text('৭০')
    expect(app).not_to_contain_text(w('ap.cost.vouchers')); expect(app).not_to_contain_text(w('ap.desk.askedPayments'))
    # An approved payment for a bill that somebody else has paid by then: the reason stands on the card and in it, with nothing to press.
    owes=lambda amount:page.locator('.ap-cards .ap-order',has_text=w('ap.desk.owed')+' ').filter(has_text=amount)
    def ask(amount):
        owes('৭০').click(); bill('Synthetic water').locator('input').fill(amount); tap('ap.desk.reviewReceipt')
        answer('register_supplier_voucher','ap.cost.saveVoucher'); answer('request_supplier_cash_approval','ap.desk.ask'); says(w('ap.desk.waitingWhy')); tell('approve rev1','approved')
    # A voucher that nobody has asked about, for a bill that is paid by then (263): it stands apart with its reason, and it cannot be asked about.
    def write(amount):
        owes('৭০').click(); bill('Synthetic water').locator('input').fill(amount); tap('ap.desk.reviewReceipt')
        answer('register_supplier_voucher','ap.cost.saveVoucher'); says(w('ap.hand.askWhy'))
    write('65'); tap('ap.back'); says(w('ap.cost.vouchers')); expect(app).not_to_contain_text(w('ap.hand.stuck'))
    ask('60'); tap('ap.back'); ask('20'); tap('ap.desk.checkApproval'); answer('pay_supplier_in_cash','ap.desk.payNow'); says(w('ap.desk.paid'))
    tap('ap.read.supplier_cash'); page.locator('#site').select_option(label='Synthetic shop')
    expect(app).not_to_contain_text(w('ap.cost.vouchers')); says(w('ap.hand.stuck')); expect(card('৬৫')).to_contain_text(w('ap.no.payAbove'))
    shot('stuck-list'); card('৬৫').click()
    says(w('ap.no.payAbove')); says(w('ap.hand.stuckNew')); expect(app).not_to_contain_text(w('ap.hand.askWhy')); expect(page.locator('.ap-buy-send')).to_have_count(0)
    shot('stuck'); tap('ap.back')
    # Where only an account has not been chosen yet, the same voucher works once it is: nobody is told to write a new one.
    def unset(route):
        answer=route.fetch(); body=answer.json()
        for x in body.get('vouchers',[]): x['why_not']='ACCOUNT_ROLE_UNASSIGNED'
        route.fulfill(response=answer,json=body)
    page.route('**/api/v1/workspace/supplier_cash',unset); page.reload(); card('৬৫').click()
    says(w('ap.no.account')); expect(app).not_to_contain_text(w('ap.hand.stuckNew')); page.unroute('**/api/v1/workspace/supplier_cash'); page.reload()
    says(w('ap.no.payAbove')); card('৬০').click()
    says(w('ap.no.payAbove')); expect(page.get_by_role('button',name=w('ap.desk.payNow'),exact=True)).to_have_count(0); expect(page.get_by_role('button',name=w('ap.desk.ask'),exact=True)).to_have_count(0)
    shot('dead')
    # A bill that came into the books after the time on the voucher: said here with the time of the bill, and no voucher is written that nobody could use.
    minute=page.evaluate('Math.ceil(Date.now()/60000)*60000'); page.wait_for_timeout(max(0,minute-page.evaluate('Date.now()'))+300)
    tell('late bill','approved'); tap('ap.back'); owes('৯০').click()
    page.locator('#gave').fill(page.evaluate("at=>new Date(at+6*3600000).toISOString().slice(0,16)",minute)); bill('Synthetic late').locator('input').fill('40')
    count=len(sent); tap('ap.desk.reviewReceipt'); expect(app.locator('[role=alert]').first).to_contain_text(w('ap.hand.beforeBill').split('{time}')[1].lstrip('-এ')); assert len(sent)==count,sent[count:]
    shot('before-bill')
    page.locator('#gave').fill(page.evaluate("at=>new Date(at+6*3600000).toISOString().slice(0,16)",minute)); bill('Synthetic late').locator('input').fill(''); bill('Synthetic water').locator('input').fill('10')
    tap('ap.desk.reviewReceipt'); says(w('ap.hand.voucherWhy'))
    # The page of the shop itself, in every width and language.
    page.goto(origin+'/#/b/'+info['business']+'/s/'+info['site']+'/money/S13/f/supplier_cash'); says(w('ap.hand.owed')); expect(page.locator('#site')).to_have_count(0)
    owes('৯০').click()
    for language in ('BN','ENG_BNG','EN'):
        page.locator('.ap-sheet select').first.select_option(language)
        expect(app).to_contain_text(words['ap.hand.amount'][language])
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(language,width)
            assert not page.evaluate("[...document.querySelectorAll('.ap-sheet button,.ap-sheet input,.ap-sheet select')].filter(x=>x.checkVisibility() && x.getBoundingClientRect().height<44).map(x=>x.outerHTML)"),(language,width)
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-hand-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_hand_pay')
        psql(run_pg.migration_sql(Path('migrations')),db='app_hand_pay')
        with subprocess.Popen(['node','tests/app-hand-pay.test.mjs',str(sock),'app_hand_pay'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
  const members=['boss','buyer','clerk','till','owner',...ROUTE_MEMBERS], H=await uiHarness('hp',members,{socketDir,database}), {admin,w,verify,key,S,trust}=H;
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
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-hand',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-hand',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-hand')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from) VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z')`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from) VALUES (${randomUUID()},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z')`;});
    await A.grant('owner','CreateSite');
    const {site_id}=await done('owner','create_site',{business_id:business,site_name:'Synthetic shop',site_kind:'SHOP',site_code:'ONE',effective_from:now()});
    const [{shop}]=await admin`SELECT id shop FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${site_id}`;
    const {site_id:other}=await done('owner','create_site',{business_id:business,site_name:'Synthetic shop two',site_kind:'SHOP',site_code:'TWO',effective_from:now()});
    assert.ok(other);
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={}, [{currency}]=await admin`SELECT base_currency currency FROM org.legal_entity WHERE id=${entity}`;
    for (const [code,kind] of [['1010','ASSET'],['2000','LIABILITY'],['3000','LIABILITY'],['5100','EXPENSE']]) account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await grantAt('owner','SetAccountRole',leaf);
    for (const [role_key,code] of [['CASH_ON_HAND','1010'],['SUPPLIER_PAYABLE','2000']]) await done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    // One person writes the voucher, asks and pays. The cashier may approve, and so may an outsider to it.
    await A.grant('boss','PaySupplierInCash'); await A.grant('boss','ConfigureLocation');
    for (const action of ['PaySupplierInCash','OpenEvidenceIntent','RegisterExpenseEvidence','ManageCashShift']) await grantAt('boss',action,shop);
    for (const action of ['OpenEvidenceIntent','RegisterExpenseEvidence','RecordOperatingExpense']) await grantAt('buyer',action,shop);
    for (const action of ['OpenEvidenceIntent','ManageCashShift','RegisterCashCountEvidence']) await grantAt('till',action,shop);
    await A.grant('buyer','RecordOperatingExpense'); for (const who of ['rev1','till']) await A.grant(who,'ReviewAction');
    await A.grant('owner','RegisterParty');
    const {party_id}=await done('owner','register_party',{party_name:'Synthetic landlord',role_key:'supplier'});
    const approve=async who=>{
      const x=(await call(who,'reviews',{})).body.rows[0];
      await done(who,'review_approve',{request_id:x.request_id ?? x.id,expected_request_version:Number(x.request_version),review_stage_key:x.stage_key,request_payload_hash:x.request_payload_hash,
        route_version_id:x.route_version_id,stage_assignment_id:x.stage_assignment_id,reason:'Synthetic: checked and agreed'});
    };
    await new Promise(resolve=>setTimeout(resolve,600));      // nothing at a shop is older than the shop
    const owe=async(description,amount,due_date)=>{
      const q={site_id,expense_account_id:account['5100'],currency,actual_at:now(-100),amount,paid_from:'PAYABLE',party_id,due_date,description};
      const {intent_id}=await done('buyer','open_expense_voucher',{...q,expires_at:now(3600000)},shop), {artifact_id:voucher_id}=await done('buyer','register_expense_voucher',{...q,intent_id,captured_at:now(-20)},shop);
      await done('buyer','request_operating_expense_approval',{...q,voucher_id,valid_until:now(3600000)}); await approve('rev1');
      await done('buyer','b04_record_operating_expense',{...q,voucher_id});
    };
    await owe('Synthetic rent','350','2035-01-31'); await owe('Synthetic water','120','2035-02-28');
    const count={site_id,custodian_id:H.P.till,currency,action:'OPEN',actual_at:now(-60),counted_amount:'500'}, sheet=await done('till','open_cash_sheet',{...count,expires_at:now(3600000)},shop);
    await done('till','b04_manage_cash_shift',{...count,sheet_id:(await done('till','register_cash_sheet',{...count,intent_id:sheet.intent_id,captured_at:now()},shop)).artifact_id},shop);
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,business,site:site_id,currency,readers:{till:{token:await H.token('till'),subject:S('till')},rev1:{token:await H.token('rev1'),subject:S('rev1')}},token:await H.token('boss'),subject:S('boss')}));
    for await (const message of createInterface({input:process.stdin})) {
      if (message.startsWith('approve ')) { await approve(message.slice(8)); console.log(JSON.stringify('approved')); continue; }
      if (message==='late bill') { await owe('Synthetic late','40','2035-03-31'); console.log(JSON.stringify('approved')); continue; }
      assert.equal(message,'books');
      const books={};
      for (const code of ['1010','2000']) books[code]=(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
      console.log(JSON.stringify(books));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
