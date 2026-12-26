// Goods from one shop to another on the real screens (W-03, Center H-21.39): a signed browser, the real server and a throwaway synthetic PostgreSQL.
// The bakery gives the account of goods on the way its use, one shop sends ten, the other takes in eight, one person asks to write that two came back, two others
// agree, and the person who asked settles it. Every press is made on the page; only the two reviewers answer through the route. It runs where the server has the commands.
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
import {JOBS} from '../web/app-actions.js';

if (process.argv.length===2 && CONSOLE_OPS.stock_transfers) {
  test('Ten are sent, eight arrive and two come back, on the screens of three people, and the stock of both shops follows',()=>{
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
    origin,business,one,two=info['origin'],info['business'],info['one'],info['two']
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
    at=lambda site:origin+'/#/b/'+business+'/s/'+site+'/stock/S08/f/b04_dispatch_stock'
    def stock(page,want):
        page.goto(origin+'/#/o')
        page.goto(origin+'/#/b/'+business+'/stock/B22')
        for name,quantity in want.items():
            expect(rows(page).filter(has_text='Synthetic flour').filter(has_text=name)).to_contain_text(quantity)

    # Nobody can send before goods on the way have an account. The page says so, and asks for nothing else.
    page=person('sender')
    page.goto(at(one))
    says(page,w('ap.move.noAccount'))
    expect(page.locator('#send-0-item')).to_have_count(0)
    shot(page,'way-no-account')
    page.close()
    page=person('owner')
    page.goto(origin+'/#/o/money/O23/'+info['tenant']+'/f/set_account_role')
    rows(page).filter(has_text=w('ap.role.GOODS_IN_TRANSIT')).get_by_role('button').click()
    page.locator('#account').select_option(info['way'])
    tap(page,'ap.desk.save')
    expect(rows(page).filter(has_text=w('ap.role.GOODS_IN_TRANSIT'))).to_contain_text('১৩৫০')
    page.wait_for_timeout(4000)   # the page writes 'left two seconds ago': by then the account must have had its use
    page.close()

    # The sender: from a shelf of this shop to the other shop.
    page=person('sender')
    page.goto(at(one))
    page.locator('#to').select_option(info['shelf2'])
    page.locator('#sheetNo').fill('OUT-1')
    page.locator('#send-0-item').select_option(info['flour'])
    page.locator('#send-0-qty').fill('১০')
    shot(page,'way-send')
    tap(page,'ap.desk.reviewReceipt')
    says(page,w('ap.move.staysOnWay'))
    tap(page,'ap.move.saveSend')
    says(page,w('ap.move.sendSaved'))
    page.close()

    # The day of the shop that sent them tells of the shipment. Whoever only keeps the books there may not open the shipments, and is shown no way to them; whoever settles them is.
    if os.getenv('DBG'): p=person('books'); p.goto(origin+'/#/b/'+business+'/s/'+one+'/money/S13/f/shop_day'); p.wait_for_timeout(6000); p.screenshot(path=os.environ['DBG'])
    for role,ways in (('books',0),('lead',1)):
        page=person(role)
        page.goto(origin+'/#/b/'+business+'/s/'+one+'/money/S13/f/shop_day')
        says(page,w('ap.close.wait.GOODS_NOT_TAKEN_IN').replace('{n}','১'))
        expect(page.locator('a[href$="/stock/S08/f/stock_transfers"]')).to_have_count(ways)
        shot(page,'way-day-'+role)
        if ways:
            page.locator('a[href$="/stock/S08/f/stock_transfers"]').click()
            says(page,'Synthetic TWO')
        page.close()

    # Whoever sent the goods may not take them in, and the clerk of the other shop may not either. The owner gives a person there that one job, on the page and in one press.
    arrive=origin+'/#/b/'+business+'/s/'+two+'/stock/S07/f/b04_confirm_receipt'
    page=person('taker')
    page.goto(arrive)
    says(page,w('ap.desk.noPlace'))
    page.close()
    page=person('owner')
    page.goto(origin+'/#/b/'+business+'/s/'+two+'/people/S05/f/grant_authority_below_root')
    tap(page,'ap.job.open')
    job=page.locator('.ap-job')
    job.locator('#job-who').select_option(info['taker'])
    job.locator('#job-kind').select_option(label=w('ap.job.RECEIVER'))
    given=job.locator('[data-right]')
    expect(given).to_have_count(4)
    assert sorted(given.evaluate_all('list=>list.map(x=>x.dataset.right)'))==['ConfirmReceipt SITE','OpenEvidenceIntent SITE','RegisterStockSheetEvidence SITE','SwitchContext SITE']
    expect(job.locator('.ap-chip')).to_have_count(1)     # what the clerk has already is said, and not given again
    shot(page,'way-job')
    job.locator('.ap-buy-send').click()
    expect(job).to_contain_text(w('ap.job.finished'),timeout=60000)
    page.close()

    # The receiver: eight of the ten.
    page=person('taker')
    page.goto(arrive)
    says(page,w('ap.move.toYou'))
    page.locator('.ap-cards .ap-order').first.click()
    shot(page,'way-arrived')
    tap(page,'ap.move.take')
    page.locator('#sheetNo').fill('IN-1')
    page.locator('#part-0-qty').fill('৮')
    tap(page,'ap.desk.reviewReceipt')
    says(page,w('ap.move.shortTitle'))
    shot(page,'way-short')
    tap(page,'ap.move.saveTake')
    says(page,w('ap.move.takePart'))
    page.close()

    # Two did not arrive. One person asks, two others agree on what they read, the same person settles.
    page=person('lead')
    page.goto(origin+'/#/b/'+business+'/stock/B23/f/b04_confirm_receipt')
    page.locator('.ap-cards .ap-order').first.click()
    tap(page,'ap.move.settle')
    page.locator('#kind').select_option('RETURNED')
    tap(page,'ap.move.all')
    page.locator('#sheetNo').fill('BACK-1')
    page.locator('#reason').fill('Synthetic: two bags stayed in the van')
    shot(page,'way-settle')
    tap(page,'ap.desk.ask')
    says(page,w('ap.desk.waitingWhy'))
    desk=person('rev1')
    desk.goto(origin+'/#/o/approvals/O06')
    desk.locator('.ap-review a[href*="/review_subject/"]').first.click()
    paper=desk.locator('.ap-subject')
    for text in ('Synthetic flour','২',w('ap.move.kind.RETURNED'),'Synthetic: two bags stayed in the van'): expect(paper).to_contain_text(text)
    expect(paper.locator('[role=note]')).to_have_count(0)
    shot(desk,'way-subject')
    desk.close()
    assert tell('approve SettleTransfer')=='approved'
    tap(page,'ap.desk.checkApproval')
    tap(page,'ap.move.saveSettle')
    says(page,w('ap.move.settleSaved'))
    shot(page,'way-settled')
    page.close()
    page=person('maker')
    stock(page,{'ONE':'৯২','TWO':'৩৮'})
    page.close()
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-way-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_way')
        psql(run_pg.migration_sql(Path('migrations')),db='app_way')
        with subprocess.Popen(['node','tests/app-transfer-live.test.mjs',str(sock),'app_way'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
  const members=['maker','owner','sender','taker','lead','books',...ROUTE_MEMBERS];
  const H=await uiHarness('wl',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,trust,P,S}=H;
  try {
    const {A}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['IssueStock','SettleTransfer']);
    const entity=await fixture.entity();
    const now=(ms=0)=>new Date(Date.now()+ms).toISOString(),until=()=>now(3600000);
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k)=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-receipt',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-receipt',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    const newBusiness=async(name,e)=>{const id=randomUUID(),scope=randomUUID();
      await admin.begin(async tx=>{
        await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${id},${A.T},1,now(),now(),${name},${profile},'ACTIVE',${'setup-'+id.slice(0,8)})`;
        await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${id},${e},'2025-01-01T00:00:00Z',NULL)`;
        await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${scope},${A.T},'BUSINESS',${e},${id},'2025-01-01T00:00:00Z',NULL)`;});
      return {id,scope};};
    const bakery=await newBusiness('Synthetic bakery',entity);
    for(const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty','GrantAuthority'])await A.grant('owner',action);
    const newSite=async(b,code)=>{const {site_id:id}=await done('owner','create_site',{business_id:b.id,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      await done('owner','configure_location',{site_id:id,location_code:'STORE-'+code,location_kind:'STORE',effective_from:now()});
      const [{scope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${id}`,[{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${id}`;
      return {id,scope,place};};
    const one=await newSite(bakery,'ONE'),two=await newSite(bakery,'TWO');
    const [{id:kg}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`;
    const items={};
    for(const name of ['Synthetic flour','Synthetic sugar'])items[name]=(await done('owner','register_item',{item_name:name,item_kind:'GOODS',base_uom_id:kg})).item_id;
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if (state==='HELD') await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'134')`;
    for(const b of [bakery]){await grantAt('owner','SetBusinessItemProfile',b.scope);
      for(const id of Object.values(items))
        await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:b.id,item_id:id,expected_revision:0,
          effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
          accounting_class:'INVENTORY',tracking_mode:'BULK',stock_cost_per_site:true,expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg})},${key('p')})`);}
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1300','ASSET'],['2100','LIABILITY'],['5100','EXPENSE'],['5200','EXPENSE'],['5300','EXPENSE'],['1350','ASSET']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    const method=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${method},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    await A.grant('owner','SetAccountRole');await grantAt('owner','SetAccountRole',leaf);
    for(const [role_key,code] of [['INVENTORY','1300'],['COST_OF_GOODS','5100'],['STOCK_WASTE','5200']])
      await done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    // the sender sends from ONE and the lead settles; each keeps their own papers. The taker at TWO may only open a paper, as the clerk of the demo does: the owner gives the rest on the page
    for(const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence','SwitchContext'])for(const [who,s] of [['lead',one],['lead',two]])await grantAt(who,action,s.scope);
    for(const action of JOBS.SENDER.SITE.split(' '))await grantAt('sender',action,one.scope);      // the job as the page gives it, and nothing else
    await grantAt('taker','OpenEvidenceIntent',two.scope);await grantAt('owner','RevokeAuthority',two.scope);     // the last one opens the list of who may do what at TWO
    for(const s of [one,two])await grantAt('lead','SettleTransfer',s.scope);await A.grant('lead','SettleTransfer');
    // FIXTURE: the shop's clock: the day of a shop needs one
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO org.locale_policy (id,tenant_id,occurrence_id,version,created_at,state,scope_id,business_id,entity_id,locale,timezone,currency,jurisdiction,effective_from,review_id,language_profile_key,language_resource_manifest_digest,
          terminology_bundle_digest,fallback_profile_keys,change_mode,prior_id,actor_id,authority_decision_id)
        SELECT ${randomUUID()},${A.T},${randomUUID()},1,now(),'EFFECTIVE',${bakery.scope},${bakery.id},${entity},p.formatter,'UTC','XTS','XX','2025-01-01T00:00:00Z',NULL,p.profile_key,p.manifest_digest,p.terminology_bundle_digest,p.fallback_profile_keys,'BOOTSTRAP',NULL,${P.owner},${randomUUID()}
          FROM org.language_profile p ORDER BY p.profile_key LIMIT 1`;});
    // PostJournal is on hold (074); it is promoted inside this throwaway database only, as in b05-shop-day
    const [pj]=await admin`SELECT handler h, handler_migration m, state s FROM iam.grantable_action WHERE action_key='PostJournal'`;if(pj.s==='HELD')await admin`SELECT iam._promote_grantable_action('PostJournal',${pj.h},${pj.m},'999')`;
    for(const who of ['books','lead'])await grantAt(who,'PostJournal',one.scope);await grantAt('books','SwitchContext',one.scope);      // it opens the day of the shop, not its shipments
    // The list of businesses answers whoever works there only from the read of train 10 on (207). Remove this line then.
    if (!CONSOLE_OPS.opening_sheet) for (const who of ['sender','lead']) await A.grant(who,'ConfigureLocation');
    await new Promise(resolve=>setTimeout(resolve,1200));     // the item profiles are in force
    const policy=(await admin`SELECT x.policy_version_id p FROM pol.effective_approval_settings(${A.T}::uuid,${A.R}::uuid,'IssueStock',clock_timestamp()) x`)[0].p;
    const bring=async(site,item,qty,value,b=bakery)=>{const occ=randomUUID();
      await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES (${occ},${A.T},1,now(),now(),'inv.synthetic',${occ},${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED')`;
      await admin`SELECT api._post_stock_movement(${A.T}::uuid,${occ}::uuid,'inv.synthetic:1',${policy}::uuid,clock_timestamp(),${admin.json({direction:'RECEIPT',entity_id:entity,business_id:b.id,
        location_id:site.place,item_id:items[item],qty,uom_id:kg,inventory_account_id:account['1300'],offset_account_id:account['2100'],method_version_ref:method,value})}::jsonb,NULL::uuid)`;};
    await bring(one,'Synthetic flour','100','5000');await bring(two,'Synthetic flour','30','1800');
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for (const who of ['maker','owner','sender','taker','lead','books','rev1']) users[who]={token:await H.token(who),subject:S(who)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,business:bakery.id,one:one.id,two:two.id,shelf2:two.place,flour:items['Synthetic flour'],way:account['1350'],taker:P.taker,users}));
    for await (const message of createInterface({input:process.stdin})) {
      const action=message.replace('approve ','');
      for (const who of ['rev1','rev2']) {
        const {body}=await call(who,'reviews',{},A.R),r=body.rows.find(x=>x.action_key===action);
        assert.ok(r,who+' sees '+action+' '+JSON.stringify(body.rows));
        const answer=await call(who,'review_approve',{request_id:r.request_id??r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
          route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R,{idempotency_key:key('review')});
        assert.equal(answer.status,200,JSON.stringify(answer.body));
      }
      console.log(JSON.stringify('approved'));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
