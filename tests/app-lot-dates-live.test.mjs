// Goods kept by lot on the real screens (Center C-319, K-171): a signed browser, the real server and a throwaway synthetic PostgreSQL.
// A shopkeeper on a phone takes milk in with its lot and date and counts one lot; the manager puts a wrong date right after two others agreed, reading the packet's number and both dates.
// It runs where the server has the read of the lots.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures,ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {salesFixtures} from './b05-sales-fixtures.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

if (process.argv.length===2 && CONSOLE_OPS.lots) {
  test('A lot comes in, is counted and has its date put right on the phone',()=>{
    execFileSync('python3',['-c',String.raw`
import json,os,re,subprocess,sys,tempfile
from pathlib import Path
from email.utils import formatdate
from playwright.sync_api import sync_playwright,expect
sys.path.insert(0,'ui/tests')
import run_pg
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
w=lambda key:words[key]['BN']

def journey(browser,info,server):
    origin,company=info['origin'],info['origin']+'/#/b/'+info['bakery']+'/stock/B29/f/'
    errors=[]
    def tell(message):
        server.stdin.write(message+'\n')
        server.stdin.flush()
        return json.loads(server.stdout.readline())
    def person(role):
        user=info['users'][role]
        session=json.dumps(dict(access_token=user['token'],token_type='bearer',expires_in=3600,expires_at=4102444800,refresh_token='synthetic-not-used',
            user=dict(id=user['subject'],aud='authenticated',app_metadata={},user_metadata={},is_anonymous=False)))
        page=browser.new_page(locale='en-US',viewport=dict(width=390,height=844))
        page.set_default_timeout(15000)
        page.on('pageerror',lambda e:errors.append(role+': '+str(e)))
        page.add_init_script(f"localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session)})")
        page.add_init_script("localStorage.setItem('core10.language', 'BN')")
        # Every phone here runs three minutes ahead. The papers must still carry the server's time, or the server refuses them.
        page.add_init_script("(D=>{ window.trueNow=()=>D.now(); window.Date=class extends D{ constructor(...a){ a.length?super(...a):super(D.now()+180000); } static now(){ return D.now()+180000; } }; })(Date)")
        page.goto(origin+'/#/o')
        return page
    def shot(page,name):
        text=page.inner_text('#app')
        assert not re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-|UTC|undefined|NaN',text),text
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-{name}-{width}.png'))
            page.set_viewport_size(dict(width=390,height=844))
    tap=lambda page,key:page.get_by_role('button',name=w(key),exact=True).click()
    says=lambda page,text:expect(page.locator('#app')).to_contain_text(text)
    rows=lambda page:page.locator('.ap-report-row')
    row=lambda page,text:rows(page).filter(has_text=text)

    put=lambda page,name,value:page.locator('#'+name).fill(value)
    bn=lambda text:text.translate(str.maketrans('0123456789','০১২৩৪৫৬৭৮৯'))
    shop,company=(info['origin']+'/#/b/'+info['bakery']+x for x in ('/s/'+info['one']+'/stock/','/stock/B29/f/'))

    # The shop takes milk in. The page asks for the lot and the last day before the server has to.
    page=person('shop')
    page.goto(shop+'S07/f/b04_record_receipt_evidence')
    page.locator('.ap-desk .ap-order').first.click()
    expect(page.locator('#got-0-lot')).to_be_visible()
    expect(page.locator('#got-1-lot')).to_have_count(0)
    put(page,'noteNo','DN-1')
    put(page,'got-0-qty','10')
    tap(page,'ap.desk.reviewReceipt')
    says(page,w('ap.make.lotRule'))
    put(page,'got-0-lot','M-১')
    tap(page,'ap.desk.reviewReceipt')
    says(page,w('ap.make.expiryRule'))
    put(page,'got-0-expiry',info['days']['far'])
    page.get_by_role('button',name=w('ap.lot.another'),exact=True).first.click()
    put(page,'got-1-qty','6')
    put(page,'got-1-lot','M-2')
    put(page,'got-1-expiry',info['days']['past'])
    put(page,'got-2-qty','5')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.desk.saveReceipt')
    says(page,w('ap.no.lotExpired'))                             # its day had passed: not taken in as good goods
    tap(page,'ap.buy.change')
    put(page,'got-1-expiry',info['days']['near'])
    tap(page,'ap.desk.reviewReceipt')
    shot(page,'lots-receipt')
    tap(page,'ap.desk.saveReceipt')
    says(page,w('ap.desk.receiptSaved'))
    # Each lot is counted by its own number.
    page.wait_for_timeout(3500)                                   # a count begins two seconds before its page opens, by a clock of whole seconds; nobody reaches the shelf faster
    page.goto(shop+'S11/f/b04_record_count')
    legend=page.locator('.ap-buy-line legend')
    expect(legend).to_have_count(3)
    second=[x.inner_text() for x in legend.all()].index(next(x.inner_text() for x in legend.all() if bn('M-2') in x.inner_text()))
    put(page,'sheetNo','C-1')
    put(page,f'count-{second}-qty','5')
    shot(page,'lots-count')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.desk.saveCount')
    says(page,w('ap.desk.countSaved'))
    # The lots are there to read, without what the books hold and without a way to change a date.
    page.goto(shop+'S10/f/lots')
    expect(page.locator('.ap-desk .ap-order')).to_have_count(2)
    page.locator('.ap-desk .ap-order',has_text=bn('M-1')).click()
    expect(page.locator('#app')).not_to_contain_text(w('ap.lot.fix'))
    expect(page.locator('.ap-desk dt',has_text=re.compile('^'+w('ap.lot.left')+'$'))).to_have_count(0)
    page.close()

    # The manager sees both, and asks for the date that stands on the packet.
    head=person('head')
    head.goto(company+'lots')
    head.locator('.ap-desk .ap-order',has_text=bn('M-1')).click()
    says(head,w('ap.lot.left'))
    tap(head,'ap.lot.fix')
    put(head,'date',info['days']['near'])
    put(head,'reason','The packet says another month')
    put(head,'sheetNo','LD-1')
    shot(head,'lots-ask')
    tap(head,'ap.desk.ask')
    says(head,w('ap.desk.waiting'))
    # Who approves reads the goods, the lot and both dates, and nothing on the page is left without a name.
    page=person('rev1')
    page.goto(origin+'/#/o/approvals/O06')
    page.locator('.ap-review a[href*="/review_subject/"]').first.click()
    paper=page.locator('.ap-subject')
    for text in ('Synthetic milk',bn('M-1'),bn('LD-1'),'The packet says another month',w('ap.lot.dateNow'),w('ap.lot.dateRight')): expect(paper).to_contain_text(text)
    expect(paper.locator('[role=note]')).to_have_count(0)
    shot(page,'lots-subject')
    page.close()
    assert tell('approve CorrectLotExpiry')=='approved'
    tap(head,'ap.desk.checkApproval')
    tap(head,'ap.lot.now')
    says(head,w('ap.lot.saved'))
    shot(head,'lots-done')
    # One lot went bad: it is chosen among the lots, who approves reads which one, and the goods leave that lot and no other.
    if info['waste']:
        head.goto(company.replace('/B29/f/','/B27/f/')+'b04_record_disposition')
        tap(head,'ap.desk.newWaste')
        store=head.locator('#place option',has_text='ONE')
        expect(head.locator('#place')).to_be_visible()                  # two shops, so the store is asked first
        head.locator('#place').select_option(value=store.first.get_attribute('value'))
        expect(head.locator('#item option',has_text=bn('M-2'))).to_have_count(1)
        head.locator('#item').select_option(label=next(x for x in head.locator('#item option').all_inner_texts() if bn('M-2') in x))
        put(head,'qty','2')
        head.locator('#kind').select_option('EXPIRED')
        put(head,'reason','Synthetic: left in the sun')
        put(head,'sheetNo','W-1')
        tap(head,'ap.desk.ask')
        says(head,w('ap.no.lotFresh'))                          # its last day has not come
        head.locator('#kind').select_option('SPOILED')
        shot(head,'lots-waste')
        tap(head,'ap.desk.ask')
        says(head,w('ap.desk.waitingWhy'))
        page=person('rev1')
        page.goto(origin+'/#/o/approvals/O06')
        page.locator('.ap-review a[href*="/review_subject/"]').first.click()
        for text in ('Synthetic milk',bn('M-2'),'Synthetic: left in the sun'): expect(page.locator('.ap-subject')).to_contain_text(text)
        shot(page,'lots-waste-subject')
        page.close()
        assert tell('approve RecordDisposition')=='approved'
        tap(head,'ap.desk.checkApproval')
        tap(head,'ap.desk.saveWaste')
        says(head,w('ap.desk.wasteSaved'))
        left=tell('left')
        assert left==info['left'],left
    head.close()
    assert not errors,errors
    kept=tell('kept')
    assert kept==info['want'],kept

with tempfile.TemporaryDirectory(prefix='core10-lots-live-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_lots_live')
        psql(run_pg.migration_sql(Path('migrations')),db='app_lots_live')
        with subprocess.Popen(['node','tests/app-lot-dates-live.test.mjs',str(sock),'app_lots_live'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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

// Only the disposable, socket-only database created above. The people, shops, items and rights are those of tests/app-lots.test.mjs.
async function serve(socketDir,database) {
  let server;
  const members=['maker','owner','buyer','shop','shop2','head','checker','accountant','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('ll',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,trust,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['AuthorizePurchase','RecordDisposition']);
    await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'CorrectLotExpiry'::text,'NONMONETARY'::text)`);
    const entity=await fixture.entity();
    const now=(ms=0)=>new Date(Date.now()+ms).toISOString(),until=()=>now(3600000);
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k)=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const read=async(who,op,input,scope)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body;};

    // ---- fixtures: one entity with a business of two sites, a second business and a second entity; items, supplier, accounts, open period, method
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-lots',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-lots',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    for(const [scope,e] of [[leaf,entity]])
      await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${scope},${A.T},'ENTITY',${e},now()-interval '1 day')`;
    const newBusiness=async(name,e)=>{const id=randomUUID(),scope=randomUUID();
      await admin.begin(async tx=>{
        await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${id},${A.T},1,now(),now(),${name},${profile},'ACTIVE',${'setup-'+id.slice(0,8)})`;
        await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${id},${e},'2025-01-01T00:00:00Z',NULL)`;
        await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${scope},${A.T},'BUSINESS',${e},${id},'2025-01-01T00:00:00Z',NULL)`;});
      return {id,scope};};
    const bakery=await newBusiness('Synthetic bakery',entity);
    for(const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty'])await A.grant('owner',action);
    const newSite=async(b,code)=>{const {site_id:id}=await done('owner','create_site',{business_id:b.id,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      await done('owner','configure_location',{site_id:id,location_code:'STORE-'+code,location_kind:'STORE',effective_from:now()});
      const [{scope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${id}`,[{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${id}`;
      return {id,scope,place};};
    const one=await newSite(bakery,'ONE'),two=await newSite(bakery,'TWO');
    const [{id:kg}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`;
    const items={};
    for(const name of ['Synthetic milk','Synthetic sugar','Synthetic eggs'])items[name]=(await done('owner','register_item',{item_name:name,item_kind:'GOODS',base_uom_id:kg})).item_id;
    // C-311, where it is still HELD, is opened in this throwaway database only. Milk is kept by lot and always has a date, eggs may have one, sugar is not kept by lot
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if(state==='HELD')await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'999')`;
    await grantAt('owner','SetBusinessItemProfile',bakery.scope);
    for(const [name,id] of Object.entries(items))
      await done('owner','set_item_settings',{business_id:bakery.id,item_id:id,expected_revision:0,effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,
        can_maintain:false,accounting_class:'INVENTORY',tracking_mode:name==='Synthetic sugar'?'BULK':'LOT',expiry_required:name==='Synthetic milk',stock_cost_per_site:true,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg},bakery.scope);
    const supplier=(await done('owner','register_party',{party_name:'Synthetic mill',role_key:'supplier'})).party_id;
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1300','ASSET'],['1310','ASSET'],['2100','LIABILITY'],['5100','EXPENSE']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${randomUUID()},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    await grantAt('accountant','SetAccountRole',leaf);
    await A.grant('buyer','AuthorizePurchase');
    for(const action of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence','RegisterStockSheetEvidence','RecordCount'])
      for(const [who,s] of [['shop',one],['shop2',two]])await grantAt(who,action,s.scope);
    for(const s of [one,two])for(const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence'])await grantAt('head',action,s.scope);
    await A.grant('head','CorrectLotExpiry');await A.grant('head','RecordDisposition');await A.grant('checker','ApproveCountAdjustment');
    await grantAt('nobody','RegisterItem',one.scope);await B.grant('outsider','CorrectLotExpiry');
    for(const [role_key,code] of [['INVENTORY','1300'],['GOODS_RECEIVED_NOT_INVOICED','2100'],['STOCK_WASTE','5100']])await done('accountant','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    // The page dates a receipt two seconds back and drops the part of a second: up to three seconds before now. What it needs must be in force by then.
    await new Promise(resolve=>setTimeout(resolve,3500));

    const reviewBy=async(who,request_id,seenBy=who)=>{const r=(await read(seenBy,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return send(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    // FIXTURE: the business has its time zone, and an order of milk and sugar waits at the shop.
    await salesFixtures({...H,seedEvidence:makeFixtures(admin,P.maker).seedEvidence},'app-lots-live').timezone(A,'owner',{...bakery,E:entity});
    const order={entity_id:entity,supplier_id:supplier,currency:'XTS',approved_limit:'500',lines:[{line_key:'milk',item_id:items['Synthetic milk'],qty:'30',uom_id:kg,unit_price:'2'},{line_key:'sugar',item_id:items['Synthetic sugar'],qty:'10',uom_id:kg,unit_price:'3'}]};
    const ordered=(await done('buyer','request_purchase_approval',{...order,valid_until:until()},A.R)).approval_request_id;
    for (const who of ['rev1','rev2']) assert.equal((await reviewBy(who,ordered)).status,200);
    await done('buyer','b04_authorize_purchase',order,A.R);
    for (const [who,s] of [['shop',one],['head',one]]) await grantAt(who,'SwitchContext',s.scope);
    const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10),days={far:day(300),near:day(30),past:day(-3)};
    const kept=async()=>(await admin`SELECT z.lot_code, z.expiry_date::text AS came, (api._lot_expiry(${A.T}::uuid,z.id))::text AS now, (SELECT count(*)::int FROM inv.lot_expiry_correction c WHERE c.lot_id=z.id) AS n
      FROM inv.stock_lot z WHERE z.tenant_id=${A.T} ORDER BY z.lot_code`).map(x=>Object.values(x).join(' '));
    // Whether goods are thrown away lot by lot is said by the page's own read.
    const waste=(await read('head','stock_places',{},A.R)).waste_by_lot===true;
    const left=async()=>(await admin`SELECT z.lot_code||' '||trim_scale(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)) AS x FROM inv.stock_lot z JOIN inv.stock_account a ON a.tenant_id=z.tenant_id AND a.lot_id=z.id
      JOIN inv.movement m ON m.tenant_id=z.tenant_id AND a.id IN (m.from_account_id,m.to_account_id) WHERE z.tenant_id=${A.T} GROUP BY z.lot_code ORDER BY 1`).map(r=>r.x);
    const approve=async action=>{
      const [{id}]=await admin`SELECT id FROM pol.action_request WHERE tenant_id=${A.T} AND action_key=${action} AND state='SUBMITTED'`;
      for (const who of ['rev1','rev2']) assert.equal((await reviewBy(who,id)).status,200);
      return 'approved';
    };
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for (const who of ['shop','head','rev1','rev2']) users[who]={token:await H.token(who),subject:S(who)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,bakery:bakery.id,one:one.id,days,users,waste,left:['M-1 10','M-2 4'],want:[['M-1',days.far,days.near,1].join(' '),['M-2',days.near,days.near,0].join(' ')]}));
    for await (const message of createInterface({input:process.stdin})) {
      const [task,about]=message.split(' ');
      console.log(JSON.stringify(await {kept,left,approve}[task](about)));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
