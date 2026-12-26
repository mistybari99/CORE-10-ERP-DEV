// A payment that is on the wrong bill comes off it, on the page and on the real server: chosen, a reason, another person's approval, and the money waits for the right bill (C-263, Center K-145 (1), H-21.38).
// Synthetic data only, in a throwaway PostgreSQL. It runs where the server names the payments that stand on a bill.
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

if (process.argv.length===2 && CONSOLE_OPS.paid_bills) {
  test('A payment on the wrong bill comes off it with a reason and another person, on the page and the real server',()=>{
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
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-off-{name}-{width}.png'),full_page=width==390)
            page.set_viewport_size(dict(width=390,height=844))
    def answer(op,key):
        with page.expect_response(origin+'/api/v1/workspace/'+op) as got: tap(key)
        assert got.value.status==200,got.value.text()
    def tell(message,answer='done'):
        server.stdin.write(message+'\n'); server.stdin.flush()
        said=json.loads(server.stdout.readline()); assert said==answer,said
    card=lambda text:page.locator('.ap-cards .ap-order',has_text=text)
    take=page.get_by_role('button',name=w('ap.read.b04_reverse_tender_allocation'),exact=True)
    base=origin+'/#/b/'+info['business']+'/money/B41'
    page.goto(base)
    app.locator('a[href$="/f/paid_bills"]').first.click()
    # The money would have nowhere to wait: said with the way to the account, and nothing can be chosen yet.
    says(w('ap.no.account')); says('Synthetic rent'); expect(page.locator('.ap-cards .ap-order')).to_have_count(0)
    expect(app.locator('a[href*="/O23/f/account_roles"]')).to_have_count(1)
    tell('role'); tap('ap.again')
    silent(w('ap.no.account')); expect(page.locator('.ap-cards .ap-order')).to_have_count(3)
    # Every payment by its supplier, its bill, the bank's own number and the day. One supplier or all of them.
    expect(card('Synthetic rent')).to_contain_text('Synthetic landlord'); expect(card('Synthetic rent')).to_contain_text('২০০'); expect(card('Synthetic rent')).to_contain_text('TXN-1'.replace('1','১'))
    shot('list')
    page.locator('#supplier').select_option(label='Synthetic mills'); expect(page.locator('.ap-cards .ap-order')).to_have_count(1); says('Synthetic flour')
    page.locator('#supplier').select_option(label=w('ap.off.all')); expect(page.locator('.ap-cards .ap-order')).to_have_count(3)
    card('Synthetic rent').click()
    # Only the reason is written. What is asked for came from the server, and the page says what will happen to the money.
    says(w('ap.off.stays')); says('৩০০'); expect(app.locator('dt',has_text=w('ap.desk.bankRef'))).to_have_count(1); expect(app.locator('.ap-form input:not([type=datetime-local]):not([type=hidden])')).to_have_count(0)
    tap('ap.desk.ask'); expect(app.locator('[role=alert]').first).to_contain_text(w('ap.off.reasonHint'))
    page.locator('#reason').fill('এটা পানির বিলের টাকা ছিল')
    shot('ask')
    answer('request_payment_off_bill_approval','ap.desk.ask')
    says(w('ap.desk.waitingWhy')); says('এটা পানির বিলের টাকা ছিল'); expect(take).not_to_have_class(re.compile('ap-buy-send'))
    # Whoever is asked reads which payment and which bill. Who recorded the payment is told before the answer that it would not count.
    def read(who,lost):
        other=person(info['readers'][who])
        other.goto(origin+'/#/o/approvals/O06')
        other.locator('.ap-review a[href*="/review_subject/"]').first.click()
        subject=other.locator('.ap-subject')
        for text in ('Synthetic landlord','Synthetic rent','২০০','TXN','এটা পানির বিলের টাকা ছিল',w('ap.off.stays'),w('ap.desk.bill')): expect(subject).to_contain_text(text)
        expect(subject).not_to_contain_text(w('ap.desk.unnamed'))
        expect(subject.get_by_text(w('ap.desk.voteLost'))).to_have_count(1 if lost else 0)
        shot('read-'+who,other); other.context.close()
    read('payer',True); read('rev2',False)
    # The approval of who paid does not count. The same payment is asked for again with the words already there, and another person agrees.
    tell('approve payer'); tap('ap.desk.checkApproval')
    says(w('ap.cost.lost')); expect(take).to_have_count(0)
    shot('lost')
    tap('ap.desk.askNew'); expect(page.locator('#reason')).to_have_value('এটা পানির বিলের টাকা ছিল')
    answer('request_payment_off_bill_approval','ap.desk.ask'); says(w('ap.desk.waitingWhy'))
    # Agreed on the page. It says who finishes the work, and leads to the other requests and to the home of the business.
    other=person(info['readers']['rev2'])
    other.goto(origin+'/#/o/approvals/O06')
    other.locator('.ap-review a[href*="/review_approve/"]').first.click()
    other.locator('#ap-input-reason').fill('পড়ে দেখেছি, ঠিক আছে'); other.locator('.ap-sheet button[type=submit]').click()
    sheet=other.locator('.ap-sheet')
    for text in (w('ws.value.APPROVED'),w('ap.desk.askerFinishes')): expect(sheet).to_contain_text(text)
    expect(sheet.get_by_role('link',name=w('ap.open.home'),exact=True)).to_have_attribute('href',re.compile('^#/b/[0-9a-f-]{36}$'))
    shot('agreed',other)
    sheet.get_by_role('link',name=w('ap.screen.O06'),exact=True).click()
    expect(other).to_have_url(origin+'/#/o/approvals/O06'); expect(other.locator('.ap-sheet')).to_have_count(0)
    other.context.close()
    tap('ap.desk.checkApproval'); says(w('ap.desk.approved')); expect(take).to_have_class(re.compile('ap-buy-send'))
    shot('approved')
    # The page is closed before the work is done: it is still there, once.
    page.goto(origin+'/#/b/'+info['business']); page.goto(base+'/f/paid_bills'); page.reload()
    says(w('ap.desk.askedPayments')); expect(page.locator('.ap-desk-asked .ap-order')).to_have_count(1); expect(card('Synthetic rent')).to_have_count(1)
    card('Synthetic rent').click()
    tell('books',{'1000':'-295.5','2000':'-199.5','1500':'0'})
    answer('b04_reverse_tender_allocation','ap.read.b04_reverse_tender_allocation'); says(w('ap.off.done'))
    shot('done')
    tell('books',{'1000':'-295.5','2000':'-399.5','1500':'200'})       # the bank does not move
    # What was asked and what was done say the same. The approval of money stands at the top of the company.
    said=[x for x in sent if x['op'] in ('request_payment_off_bill_approval','b04_reverse_tender_allocation')]
    plain=lambda x:{k:v for k,v in x['input'].items() if k!='valid_until'}
    assert [x['op'] for x in said]==['request_payment_off_bill_approval']*2+['b04_reverse_tender_allocation'],said
    assert plain(said[0])==plain(said[1])==plain(said[2]),said
    assert said[0]['scope_id']==said[1]['scope_id']==info['root'],said
    # From here to the right bill: the money is there, waiting.
    page.get_by_role('link',name=w('ap.off.next'),exact=True).click()
    says(w('ap.read.b04_allocate_open_item')); says('Synthetic landlord')
    page.goto(base+'/f/paid_bills'); page.reload()
    past=page.locator('.ap-rows li',has_text='Synthetic rent'); expect(past).to_contain_text('২০০'); expect(past).to_contain_text(w('ap.off.ahead').split('{amount}')[1].strip()); expect(past).to_contain_text('এটা পানির বিলের টাকা ছিল')
    expect(page.locator('.ap-desk-asked')).to_have_count(0); expect(page.locator('.ap-cards .ap-order')).to_have_count(2)
    shot('after')
    # Agreed to, and then the account for money paid ahead was changed: the reason stands on the card and in it, and it is asked for again.
    card('Synthetic water').click(); page.locator('#reason').fill('Synthetic: twice'); answer('request_payment_off_bill_approval','ap.desk.ask'); says(w('ap.desk.waitingWhy'))
    tell('approve rev2'); tell('other account'); tap('ap.desk.checkApproval')
    says(w('ap.no.offChanged')); expect(take).to_have_count(0); tap('ap.back')
    says(w('ap.no.offChanged')); expect(page.locator('.ap-desk-asked .ap-order')).to_have_count(1)
    # Someone with the right at the legal entity only reads all of it, and is told who does it. Nothing there can be pressed.
    other=person(info['readers']['buyer']); other.goto(base+'/f/paid_bills')
    expect(other.locator('#app')).to_contain_text(w('ap.off.who')); expect(other.locator('#app')).to_contain_text('Synthetic flour'); expect(other.locator('.ap-cards .ap-order')).to_have_count(0)
    other.context.close()
    # Someone without the right who has only the address is told that, and who can give it.
    other=person(info['readers']['rev2']); other.goto(base+'/f/paid_bills')
    expect(other.locator('#app')).to_contain_text(w('ap.desk.noRight')); expect(other.locator('#app')).not_to_contain_text('Synthetic flour')
    shot('no-right',other); other.context.close()
    for step in ('list','ask'):
        if step=='ask': card('Synthetic flour').click(); expect(page.locator('#reason')).to_be_visible()
        for language in ('BN','ENG_BNG','EN'):
            page.locator('.ap-sheet select').first.select_option(language)
            expect(app).to_contain_text(words['ap.off.which' if step=='list' else 'ap.off.askWhy'][language])
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(language,width)
                assert not page.evaluate("[...document.querySelectorAll('.ap-sheet button,.ap-sheet input,.ap-sheet select,.ap-sheet textarea')].filter(x=>x.checkVisibility() && x.getBoundingClientRect().height<44).map(x=>x.outerHTML)"),(language,width)
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-off-page-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_off_page')
        psql(run_pg.migration_sql(Path('migrations')),db='app_off_page')
        with subprocess.Popen(['node','tests/app-off-bill.test.mjs',str(sock),'app_off_page'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
  const members=['boss','buyer','payer','owner',...ROUTE_MEMBERS], H=await uiHarness('of',members,{socketDir,database}), {admin,w,verify,key,S,trust}=H;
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
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-off',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-off',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-off')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from) VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z')`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from) VALUES (${randomUUID()},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z')`;});
    await A.grant('owner','CreateSite');
    const {site_id}=await done('owner','create_site',{business_id:business,site_name:'Synthetic shop',site_kind:'SHOP',site_code:'ONE',effective_from:now()});
    const [{shop}]=await admin`SELECT id shop FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${site_id}`;
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={}, currency='XTS';
    for (const [code,kind] of [['1000','ASSET'],['2000','LIABILITY'],['1500','ASSET'],['1510','ASSET'],['5100','EXPENSE']]) account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) id`)[0].id;
    await grantAt('owner','SetAccountRole',leaf);
    const role=(role_key,code)=>done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    await role('SUPPLIER_PAYABLE','2000');
    // One person has the right in both places, one at the legal entity only. Who paid may approve things too, and that vote does not count here.
    for (const action of ['ReverseTenderAllocation','AllocateOpenItem']) { await grantAt('boss',action,leaf); await A.grant('boss',action); }
    for (const action of ['ReverseTenderAllocation','SwitchContext']) await grantAt('buyer',action,leaf);      // work_context names only the places a person may switch to
    for (const action of ['OpenEvidenceIntent','RegisterExpenseEvidence','RecordOperatingExpense']) await grantAt('buyer',action,shop);
    for (const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence','RecordManualBankTender']) await grantAt('payer',action,leaf);
    await A.grant('buyer','RecordOperatingExpense'); await A.grant('payer','RecordManualBankTender'); for (const who of ['rev1','rev2','payer']) await A.grant(who,'ReviewAction');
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
    const rent=await bill(supplier.landlord,'Synthetic rent','300','2035-01-31'), water=await bill(supplier.landlord,'Synthetic water','120','2035-02-28'), flour=await bill(supplier.mills,'Synthetic flour','75','2035-03-31');
    const bank=randomUUID();
    await admin.begin(async tx=>{ await tx`SET LOCAL session_replication_role=replica`;       // how a bank account is made is tested in app-supplier-payment
      await tx`INSERT INTO pay.bank_account (id,tenant_id,entity_id,account_alias,currency,masked_reference,state,ledger_account_id) VALUES (${bank},${A.T},${entity},'synthetic-bank',${currency},'****0001','ACTIVE',${account['1000']})`; });
    for (const [external_ref,party_id,amount,allocations] of [['TXN-1',supplier.landlord,'220.5',[{open_item_id:rent,amount:'200'},{open_item_id:water,amount:'20.5'}]],['TXN-2',supplier.mills,'75',[{open_item_id:flour,amount:'75'}]]]) {
      const paper={bank_account_id:bank,external_ref,amount,currency,actual_at:now(-100)}, {intent_id}=await done('payer','open_bank_advice',{...paper,expires_at:now(3600000)},leaf);
      const payment={...paper,party_id,evidence_id:(await done('payer','register_bank_advice',{...paper,intent_id,captured_at:now(-10)},leaf)).artifact_id,allocations};
      await done('payer','request_supplier_payment_approval',{...payment,valid_until:now(3600000)}); await approve('rev1');
      await done('payer','b04_record_manual_bank_tender',payment,leaf);
    }
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const reader=async who=>({token:await H.token(who),subject:S(who)});
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,business,root:A.R,readers:{payer:await reader('payer'),rev2:await reader('rev2'),buyer:await reader('buyer')},...await reader('boss')}));
    for await (const message of createInterface({input:process.stdin})) {
      let said='done';
      if (message.startsWith('approve ')) await approve(message.slice(8));
      else if (message==='role') await role('SUPPLIER_ADVANCE','1500');
      else if (message==='other account') await admin.begin(async tx=>{ await tx`SET LOCAL session_replication_role=replica`; await tx`UPDATE fin.account_role_assignment SET account_id=${account['1510']} WHERE entity_id=${entity} AND role_key='SUPPLIER_ADVANCE'`; });
      else {
        assert.equal(message,'books');
        said={};
        for (const code of ['1000','2000','1500']) said[code]=(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
      }
      console.log(JSON.stringify(said));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
