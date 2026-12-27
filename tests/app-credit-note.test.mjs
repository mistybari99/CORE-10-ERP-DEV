// The supplier's credit note for billed goods that went back (C-298, K-221, #538, #553), on the page and on the real server: which goods, the sum the server works out beside the supplier's paper, fewer goods than went
// back, another person's approval, and what stays with the supplier for a later bill. Synthetic data only, in a throwaway PostgreSQL. It runs where the server names the goods that wait for a credit note.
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

if (process.argv.length===2 && CONSOLE_OPS.supplier_credits) {
  test('A supplier credits goods that went back: the sum beside the paper, another person, the bill goes down and the rest pays a later bill, on the page and the real server',()=>{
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
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-credit-{name}-{width}.png'),full_page=width==390)
            page.set_viewport_size(dict(width=390,height=844))
    def answer(op,key):
        with page.expect_response(origin+'/api/v1/workspace/'+op) as got: tap(key)
        assert got.value.status==200,got.value.text()
    def tell(message,answer='done'):
        server.stdin.write(message+'\n'); server.stdin.flush()
        said=json.loads(server.stdout.readline()); assert said==answer,said
    card=lambda text:page.locator('.ap-cards .ap-order',has_text=text)
    send=page.get_by_role('button',name=w('ap.read.recognize_supplier_credit_note'),exact=True)
    base=origin+'/#/b/'+info['business']+'/buying/B20'; op='/f/supplier_credits'
    alert=app.locator('[role=alert]').first
    def again(): page.goto(origin+'/#/b/'+info['business']); page.goto(base+op); page.reload()
    page.goto(base)
    app.locator('a[href$="/f/supplier_credits"]').first.click()
    # What waits is known by the supplier, the bill and the goods. The sum is there already: nobody types what the system knows.
    waits=page.locator('.ap-cards .ap-order')
    expect(waits).to_have_count(1); expect(waits).to_contain_text('Synthetic mill'); expect(waits).to_contain_text('INV-১'); expect(waits).to_contain_text('২,৩৫০'); expect(waits).to_contain_text('Synthetic eggs'); expect(waits).to_contain_text('SR-১'); shot('list')
    waits.click(); says(w('ap.credit.compare')); says('২,৩৫০'); says(w('ap.credit.billDown')); silent(w('ap.credit.stays')); says('E-১'); says('বস্তা ভেজা এসেছিল'); expect(page.locator('#creditNo')).to_be_visible(); shot('compare')
    # The paper is for fewer goods: the quantities are said, and the server counts.
    tap('ap.credit.fewer'); goods=lambda name:page.locator('.ap-card',has_text='Synthetic '+name).locator('input[inputmode=decimal]')
    expect(goods('sugar')).to_have_value('৫.৫')
    for name in ('flour','sugar','eggs'): goods(name).fill('')
    tap('ap.credit.count'); expect(alert).to_contain_text(w('ap.credit.nothing'))
    goods('flour').fill('1'); goods('sugar').fill('5.6'); tap('ap.credit.count'); expect(alert).to_contain_text(w('ap.no.creditMuch')); goods('sugar').fill('2.5'); shot('fewer')
    answer('supplier_credits','ap.credit.count'); says('১,২৫০'); silent('Synthetic eggs')
    # What the person writes is on the paper. What is wrong is said before anything is sent.
    ask=lambda word='ap.desk.ask':tap(word)
    today,before=info['today'],info['before']
    ask(); expect(alert).to_contain_text(w('ap.credit.numberRule')); page.locator('#creditNo').fill('CN-1')
    ask(); expect(alert).to_contain_text(w('ap.credit.dateRule')); page.locator('#creditDay').fill(before); ask(); expect(alert).to_contain_text(w('ap.no.creditDate')); page.locator('#creditDay').fill(today); shot('fill')
    writes=('open_supplier_credit_paper','register_supplier_credit_paper','request_supplier_credit_approval','recognize_supplier_credit_note'); wrote=lambda:[x for x in sent if x['op'] in writes]
    assert not wrote()
    answer(writes[2],'ap.desk.ask'); says(w('ap.desk.waitingWhy')); says('CN-১'); says('১,২৫০'); expect(send).not_to_have_class(re.compile('ap-buy-send')); shot('asked')
    # Who agrees reads the goods beside what went back, the bill with what is open of it, and the number and the sum of the paper.
    other=person(info['readers']['rev2']); other.goto(origin+'/#/o/approvals/O06'); other.locator('.ap-review a[href*="/review_subject/"]').first.click(); subject=other.locator('.ap-subject')
    for text in ('Synthetic mill','SR-১','DN-১','INV-১','৯,০০০','Synthetic flour','Synthetic sugar','২.৫','৫.৫','CN-১','১,২৫০',w('ap.credit.wentBack'),w('ap.credit.price'),w('ap.credit.date')): expect(subject).to_contain_text(text)
    expect(subject).not_to_contain_text(w('ap.desk.unnamed')); shot('read',other); other.context.close()
    tell('approve rev2')
    # The page is closed before it is written down: it is still there, once.
    again(); asked=page.locator('.ap-desk-asked .ap-order'); expect(asked).to_have_count(1); expect(asked).to_contain_text(w('ap.desk.asked.APPROVED')); asked.click(); says(w('ap.desk.approved')); says('Synthetic flour'); expect(send).to_have_class(re.compile('ap-buy-send')); shot('approved')
    tell('books',{'1000':'0','1500':'0','2000':'-10000','2100':'2350'})
    answer(writes[3],'ap.read.recognize_supplier_credit_note'); says(w('ap.credit.done')); shot('done')
    tell('books',{'1000':'0','1500':'0','2000':'-8750','2100':'1100'})
    said=wrote(); plain=lambda x:{k:re.sub(r'(\.\d{3})0*Z$',r'\1Z',v) if k=='actual_at' else v for k,v in x['input'].items() if k!='valid_until'}      # the server writes the same moment longer
    assert [x['op'] for x in said]==list(writes) and plain(said[2])==plain(said[3]) and [x['scope_id'] for x in said]==[info['leaf'],info['leaf'],info['root'],info['leaf']] and 'other_credit_notes' not in plain(said[2]),said
    past=page.locator('.ap-rows li')
    tap('ap.read.supplier_credits'); expect(past).to_have_count(1); expect(past).to_contain_text('CN-১'); expect(past).to_contain_text(w('ap.credit.took')); expect(waits).to_have_count(1); expect(waits).to_contain_text('১,১০০'); shot('after')
    # The same number again: the paper is kept and nobody is asked. A number much like it: the person looks at both, and says that it is another one.
    waits.click(); count=len(wrote()); page.locator('#creditNo').fill('cn-1'); page.locator('#creditDay').fill(today); tap('ap.desk.ask'); expect(alert).to_contain_text(w('ap.no.creditTwice')); shot('twice')
    page.locator('#creditNo').fill('CN 1.'); tap('ap.desk.ask'); says(w('ap.credit.alikeWhy')); expect(page.locator('.ap-card[role=note]')).to_contain_text('CN-১'); expect(page.locator('#paper option:checked')).to_contain_text('CN ১.'); shot('alike')
    assert [x['op'] for x in wrote()[count:]]==[writes[0],writes[1]]*2,wrote()[count:]
    # Most of the bill is paid by now. What the credit note is above the rest needs an account of its own; until somebody chose it the page says so.
    tell('pay'); again(); waits.click(); says(w('ap.no.account')); expect(page.locator('#creditNo')).to_have_count(0); expect(page.get_by_role('button',name=w('ap.desk.ask'),exact=True)).to_have_count(0); shot('no-account')
    tell('role'); again(); waits.click(); says(w('ap.credit.stays')); says('৮৫০'); page.locator('#paper').select_option(index=1); shot('stays')
    answer(writes[2],'ap.credit.askOther'); assert len(wrote()[-1]['input']['other_credit_notes'])==1
    other=person(info['readers']['rev2']); other.goto(origin+'/#/o/approvals/O06'); other.locator('.ap-review a[href*="/review_subject/"]').first.click(); subject=other.locator('.ap-subject')
    for text in (w('ap.credit.alike'),'CN-১','CN ১.',w('ap.credit.before')): expect(subject).to_contain_text(text)
    expect(subject).not_to_contain_text(w('ap.desk.unnamed')); shot('read-alike',other); other.context.close()
    tell('approve rev2'); tap('ap.desk.checkApproval'); answer(writes[3],'ap.read.recognize_supplier_credit_note'); tap('ap.read.supplier_credits'); says(w('ap.credit.none')); expect(past).to_have_count(2); expect(past.first).to_contain_text(w('ap.credit.stillOwed')); shot('all-credited')
    tell('books',{'1000':'-7500','1500':'850','2000':'-1000','2100':'0'})
    # What stays with the supplier pays a later bill, named by the credit note.
    page.goto(origin+'/#/b/'+info['business']+'/buying/B21/f/b04_allocate_open_item'); waits.first.click(); expect(page.locator('#from option')).to_have_count(2); page.locator('#from').select_option(index=1); expect(page.locator('#from option:checked')).to_contain_text(w('ap.read.supplier_credits')+' CN ১.')
    page.locator('#bill').select_option(index=1); page.locator('#amount').fill('600'); shot('use'); answer('request_advance_use_approval','ap.desk.ask'); says('CN ১.')
    other=person(info['readers']['rev2']); other.goto(origin+'/#/o/approvals/O06'); other.locator('.ap-review a[href*="/review_subject/"]').first.click(); subject=other.locator('.ap-subject'); expect(subject).to_contain_text('CN ১.'); expect(subject).not_to_contain_text(w('ap.desk.unnamed')); other.context.close()
    tell('approve rev2'); tap('ap.desk.checkApproval'); answer('b04_allocate_open_item','ap.desk.useNow'); use=[x['input'] for x in sent if x['op']=='b04_allocate_open_item'][-1]; assert use['supplier_credit_id'] and 'tender_id' not in use,use
    # The lists of money know it by its own name, and goods that were credited are not taken back.
    other=person(info['readers']['maker']); other.goto(origin+'/#/b/'+info['business']+'/money/B41'); listed=other.locator('#app'); expect(listed).to_contain_text(w('ap.desk.kind.CREDIT_NOTE')); expect(listed).to_contain_text(w('ap.credit.number')+' CN-১'); shot('payments',other)
    other.goto(base+op); expect(listed).to_contain_text(w('ap.credit.askWho')); expect(listed).to_contain_text('CN ১.'); expect(other.locator('.ap-cards .ap-order')).to_have_count(0); other.context.close()
    other=person(info['readers']['boss']); other.goto(origin+'/#/b/'+info['business']+'/stock/B30'); listed=other.locator('#app'); expect(listed).to_contain_text(w('ap.credit.credited')); other.goto(origin+'/#/b/'+info['business']+'/stock/B30/f/b04_reverse_stock_movement/'+info['movement']); expect(listed).to_contain_text(w('ap.no.goodsCredited')); shot('no-way-back',other)
    other.goto(base+'/f/supplier_returns'); expect(listed).to_contain_text(w('ap.credit.came')+' ',use_inner_text=True); expect(other.locator('a[href$="/f/supplier_credits"]').last).to_be_visible(); shot('returns',other); other.context.close()
    # Two requests for the same goods: once one is written down, the other says why it is of no use. A vote of who entered the bill does not count, and that is said too.
    tell('return'); again(); expect(waits).to_have_count(1)
    def wish(number,voter):
        again(); page.locator('.ap-cards .ap-order',has_text='INV-২').last.click(); page.locator('#creditNo').fill(number); page.locator('#creditDay').fill(today); answer(writes[2],'ap.desk.ask'); says(w('ap.desk.waitingWhy')); tell('approve '+voter); tap('ap.desk.checkApproval')
    wish('CN-7','clerk'); says(w('ap.cost.lost')); expect(send).to_have_count(0); expect(page.get_by_role('button',name=w('ap.desk.askNew'),exact=True)).to_be_visible(); shot('lost')
    wish('CN-8','rev2'); wish('CN-9','rev2'); answer(writes[3],'ap.read.recognize_supplier_credit_note'); tap('ap.read.supplier_credits'); expect(asked).to_have_count(2); expect(page.locator('.ap-desk-asked')).to_contain_text(w('ap.no.creditMuch')); shot('too-much')
    asked.filter(has_text='CN-৮').click(); says(w('ap.no.creditMuch')); tap('ap.desk.askNew'); says(w('ap.credit.gone')); tap('ap.back')
    # The right without the right to keep the paper: said, and nothing was asked. No right: said.
    tell('return'); again(); expect(page.locator('.ap-cards .ap-order',has_text='INV-৩')).to_have_count(1)
    other=person(info['readers']['second']); other.goto(base+op); other.locator('.ap-cards .ap-order',has_text='INV-৩').click(); expect(other.locator('#app')).to_contain_text(w('ap.credit.paperWho')); expect(other.locator('#creditNo')).to_have_count(0); shot('paper-who',other); other.context.close()
    other=person(info['readers']['rev2']); other.goto(base+op); expect(other.locator('#app')).to_contain_text(w('ap.desk.noRight')); expect(other.locator('#app')).not_to_contain_text('CN-'); other.context.close()
    for step in ('list','ask','fewer'):
        page.reload()
        if step!='list': page.locator('.ap-cards .ap-order',has_text='INV-৩').last.click(); expect(page.locator('#creditNo')).to_be_visible()
        if step=='fewer': tap('ap.credit.fewer')
        for language in ('BN','ENG_BNG','EN'):
            page.locator('.ap-sheet select').first.select_option(language)
            expect(app).to_contain_text(words[{'list':'ap.credit.which','ask':'ap.credit.askWhy','fewer':'ap.credit.fewerLead'}[step]][language])
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(language,width)
                assert not page.evaluate("[...document.querySelectorAll('.ap-sheet button,.ap-sheet input,.ap-sheet select,.ap-sheet textarea')].filter(x=>x.checkVisibility() && x.getBoundingClientRect().height<44).map(x=>x.outerHTML)"),(language,width)
        page.locator('.ap-sheet select').first.select_option('BN')
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-credit-page-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_credit_page')
        psql(run_pg.migration_sql(Path('migrations')),db='app_credit_page')
        with subprocess.Popen(['node','tests/app-credit-note.test.mjs',str(sock),'app_credit_page'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
  const members=['maker','payer','boss','second','owner','buyer','shop','clerk',...ROUTE_MEMBERS], H=await uiHarness('cn',members,{socketDir,database}), {admin,w,verify,key,S,trust}=H;
  try {
    const {A}=await H.setup({A:members});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['AuthorizePurchase']);
    await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`);
    const entity=await fixture.entity(), now=(ms=0)=>new Date(Date.now()+ms).toISOString(), until=()=>now(3600000);
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await H.bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const done=async(who,op,input,scope)=>{const r=await call(who,op,input,scope,{idempotency_key:key(op)});assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const read=async(who,op,input,scope)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body;};
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},${A.vf},'ALLOW')`;
    const leaf=randomUUID(), profile=randomUUID(), business=randomUUID(), own=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-credit',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-credit',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-credit')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from) VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z')`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from) VALUES (${own},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z')`;});
    for (const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty','PublishConversion']) await A.grant('owner',action);
    const {site_id}=await done('owner','create_site',{business_id:business,site_name:'Synthetic shop',site_kind:'SHOP',site_code:'ONE',effective_from:now()});
    await done('owner','configure_location',{site_id,location_code:'STORE',location_kind:'STORE',effective_from:now()});
    const [{shop}]=await admin`SELECT id shop FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${site_id}`, [{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${site_id}`;
    const unit=async(code,digits)=>(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${code},'MASS',${digits}::integer) AS id`)[0].id, kg=await unit('kg',3), g=await unit('g',0), bag=await unit('bag',0), items={};
    for (const name of ['flour','sugar','eggs']) items[name]=(await done('owner','register_item',{item_name:'Synthetic '+name,item_kind:'GOODS',base_uom_id:kg})).item_id;
    for (const [from,n,d,item_id] of [[g,'1','1000'],[bag,'25','1',items.flour]])
      await H.as('owner',tx=>tx`SELECT * FROM api.publish_conversion(${S('owner')},${A.T}::uuid,${tx.json({from_uom_id:from,to_uom_id:kg,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:now(-1000),...(item_id ? {item_id} : {})})},${key('c')})`);
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if (state==='HELD') await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'999')`;
    await grantAt('owner','SetBusinessItemProfile',own);
    for (const [name,item_id] of Object.entries(items))
      await done('owner','set_item_settings',{business_id:business,item_id,expected_revision:0,effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
        accounting_class:'INVENTORY',tracking_mode:name==='eggs' ? 'LOT' : 'BULK',expiry_required:false,stock_cost_per_site:true,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg},own);
    const party=async party_name=>(await done('owner','register_party',{party_name,role_key:'supplier'})).party_id, mill=await party('Synthetic mill');
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for (const [code,kind] of [['1000','ASSET'],['1300','ASSET'],['1500','ASSET'],['2000','LIABILITY'],['2100','LIABILITY'],['5100','EXPENSE']]) account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) id`)[0].id;
    await admin.begin(async tx=>{ await tx`SET LOCAL session_replication_role=replica`;       // how the rule of the stock price is made is tested in app-method-ops
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${randomUUID()},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`; });
    await grantAt('owner','SetAccountRole',leaf);
    for (const [role_key,code] of [['INVENTORY','1300'],['GOODS_RECEIVED_NOT_INVOICED','2100'],['SUPPLIER_PAYABLE','2000'],['COST_OF_GOODS','5100']])
      await done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    for (const action of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence']) await grantAt('shop',action,shop);
    for (const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence']) await grantAt('boss',action,shop);
    for (const action of ['ReturnSupplierGoods','ReverseStockMovement']) await A.grant('boss',action);
    await A.grant('buyer','AuthorizePurchase'); await grantAt('clerk','MatchSupplierInvoice',leaf); await A.grant('clerk','ReviewAction');
    // The payer may do all of it; the second holds the right, but keeps no paper of the company.
    for (const action of ['RecognizeSupplierCreditNote','RecordManualBankTender','AllocateOpenItem']) { await grantAt('payer',action,leaf); await A.grant('payer',action); }
    for (const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence','SwitchContext']) await grantAt('payer',action,leaf);      // work_context names only the places a person may switch to
    for (const action of ['RecognizeSupplierCreditNote','SwitchContext']) await grantAt('second',action,leaf); await A.grant('second','RecognizeSupplierCreditNote');
    await new Promise(resolve=>setTimeout(resolve,1200));     // the item settings are in force
    const approve=async who=>{
      const x=(await read(who,'reviews',{})).rows[0];
      await done(who,'review_approve',{request_id:x.request_id ?? x.id,expected_request_version:Number(x.request_version),review_stage_key:x.stage_key,request_payload_hash:x.request_payload_hash,
        route_version_id:x.route_version_id,stage_assignment_id:x.stage_assignment_id,reason:'Synthetic: checked and agreed'});
    };
    const delivered=async(note_no,lines)=>{
      const order={entity_id:entity,supplier_id:mill,currency:'XTS',approved_limit:String(lines.reduce((sum,[,q,p])=>sum+q*p,0)),lines:lines.map(([item,q,p,u=kg],i)=>({line_key:'L'+i,item_id:items[item],qty:String(q),uom_id:u,unit_price:String(p)}))};
      await done('buyer','request_purchase_approval',{...order,valid_until:until()}); for (const who of ['rev1','rev2']) await approve(who);
      const po_id=(await done('buyer','b04_authorize_purchase',order)).result_id, {intent_id}=await done('shop','open_delivery_note',{po_id,note_no,expires_at:until()},shop);
      const note_id=(await done('shop','register_delivery_note',{intent_id,po_id,note_no,captured_at:now(-200)},shop)).artifact_id, rows=(await read('buyer','purchase_orders',{po_id})).rows;
      const id=(await done('shop','b04_record_receipt_evidence',{po_id,note_id,actual_at:now(-50),receipt_lines:lines.map(([,q,,u=kg,more={}],i)=>({po_line_id:rows[i].po_line_id,uom_id:u,location_id:place,qty_received:String(q),condition:'ACCEPTED',...more}))},shop)).result_id;
      return {id,po_id};
    };
    let bills=0, sheets=0;
    const billed=async d=>{
      const x=await read('clerk','supplier_invoices',{entity_id:entity,po_id:d.po_id},leaf);
      await done('clerk','b04_match_supplier_invoice',{po_id:d.po_id,supplier_id:x.supplier_id,invoice_number:'INV-'+(++bills),invoice_date:now(6*3600000).slice(0,10)>now().slice(0,10) ? now().slice(0,10) : now(6*3600000).slice(0,10),currency:x.currency,receipt_ids:[d.id],
        invoice_lines:x.receipt_lines.map(r=>({po_line_id:r.po_line_id,qty:r.left_in_order_unit,unit_price:x.rows.find(z=>z.po_line_id===r.po_line_id).unit_price,tax_amount:'0',receipt_allocations:[{receipt_line_id:r.receipt_line_id,quantity:r.left,uom_id:r.base_uom_id}]}))},leaf);
    };
    const sentBack=async(d,qty,reason)=>{
      const have=(await read('boss','supplier_returns',{business_id:business,receipt_id:d.id})).delivery.lines, f={sheet_kind:'SUPPLIER_RETURN',sheet_no:'SR-'+(++sheets)}, {intent_id}=await done('boss','open_stock_sheet',{...f,expires_at:until()},shop);
      const q={receipt_id:d.id,reason,sheet_id:(await done('boss','register_stock_sheet',{intent_id,...f,captured_at:now(-10)},shop)).artifact_id,
        lines:qty.map((n,i)=>({receipt_line_id:have[i].receipt_line_id,qty:n,uom_id:have[i].units[0].uom_id,condition:'DAMAGED',...(have[i].lot_id ? {lot_id:have[i].lot_id} : {})}))};
      await done('boss','request_supplier_return_approval',{...q,valid_until:until()}); await approve('rev1'); await done('boss','b04_return_supplier_goods',q);
    };
    const first=await delivered('DN-1',[['flour',4,1000,bag],['sugar',30,100],['eggs',10,200,kg,{lot_code:'E-1'}]]); await billed(first); await sentBack(first,['1','5.5','4'],'বস্তা ভেজা এসেছিল');
    const later=await delivered('DN-2',[['sugar',10,100]]); await billed(later);
    const moves=async()=>(await read('boss','stock_movements',{business_id:business})).rows;
    const movement=(await moves()).find(m=>m.source==='SUPPLIER_RETURN' && m.item_label==='Synthetic flour').movement_id;
    // The day of the shop, and the day before the bill.
    const day=ms=>new Date(Date.now()+6*3600000+ms).toISOString().slice(0,10);
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const reader=async who=>({token:await H.token(who),subject:S(who)});
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,business,root:A.R,leaf,movement,today:day(0),before:day(-2*86400000),readers:{rev2:await reader('rev2'),maker:await reader('maker'),second:await reader('second'),boss:await reader('boss')},...await reader('payer')}));
    for await (const message of createInterface({input:process.stdin})) {
      let said='done';
      if (message.startsWith('approve ')) await approve(message.slice(8));
      else if (message==='return') {        // the later delivery first; after that a new one, with a bill of its own
        const d=sheets===1 ? later : await delivered('DN-3',[['sugar',5,100]]); if (d!==later) await billed(d);
        await sentBack(d,[d===later ? '2' : '3'],'অন্য জাতের চিনি');
      } else if (message==='role') await done('owner','set_account_role',{entity_id:entity,role_key:'SUPPLIER_ADVANCE',account_id:account['1500'],expected_revision:0,effective_from:now(-500)},leaf);
      else if (message==='pay') {
        const bank=randomUUID(), [{item}]=await admin`SELECT i.id item FROM pur.invoice_match m JOIN fin.journal j ON j.occurrence_id=m.occurrence_id JOIN fin.journal_line l ON l.journal_id=j.id JOIN fin.open_item i ON i.journal_line_id=l.id WHERE m.invoice_number='INV-1'`;
        await admin.begin(async tx=>{ await tx`SET LOCAL session_replication_role=replica`;       // how a bank account is made is tested in app-supplier-payment
          await tx`INSERT INTO pay.bank_account (id,tenant_id,entity_id,account_alias,currency,masked_reference,state,ledger_account_id) VALUES (${bank},${A.T},${entity},'synthetic-bank','XTS','****0001','ACTIVE',${account['1000']})`; });
        const advice={bank_account_id:bank,external_ref:'TXN-1',amount:'7500',currency:'XTS',actual_at:now(-1000)}, {intent_id}=await done('payer','open_bank_advice',{...advice,expires_at:until()},leaf);
        const pay={...advice,party_id:mill,evidence_id:(await done('payer','register_bank_advice',{...advice,intent_id,captured_at:now(-1)},leaf)).artifact_id,allocations:[{open_item_id:item,amount:'7500'}]};
        await done('payer','request_supplier_payment_approval',{...pay,valid_until:until()}); await approve('rev1'); await done('payer','b04_record_manual_bank_tender',pay,leaf);
      } else {
        assert.equal(message,'books');
        said={};
        for (const code of ['1000','1500','2000','2100']) said[code]=(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
      }
      console.log(JSON.stringify(said));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
