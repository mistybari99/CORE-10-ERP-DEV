// Goods made from a recipe on the real screens (PB2, Center H-21.39): a signed browser, the real server and a throwaway synthetic PostgreSQL.
// One person opens an order for twenty loaves, a second takes the materials and brings some back, a third writes what came out. The entry was wrong: it is taken back with
// a second person, and written again with one spoiled loaf, again with a second person. An order nothing was made of is stopped, and curd is made with a lot and a date.
// Every press is made on the page; only the reviewers answer through the route. It runs where the server has the commands.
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

if (process.argv.length===2 && CONSOLE_OPS.work_orders) {
  test('Bread is made, taken back and made again on the screens of six people, and the stock follows',()=>{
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
    origin,business,one=info['origin'],info['business'],info['one']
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
    shop=origin+'/#/b/'+business+'/s/'+one+'/production/PB2'
    def at(role,op='work_orders'):
        page=person(role)
        page.goto(shop+'/f/'+op)
        return page
    def order(page,name,first=True):
        cards=page.locator('.ap-cards .ap-order').filter(has_text=name)
        (cards.first if first else cards.last).click()
        says(page,w('ap.make.materials'))
    def number(page,value): page.locator('#sheetNo').fill(value)
    def agree(page,action):
        says(page,w('ap.desk.waitingWhy'))
        assert tell('approve '+action)=='approved'
        tap(page,'ap.desk.checkApproval')
        says(page,w('ap.desk.approved'))

    # Without an account for goods in the making no order can be opened. The page says so, and asks for nothing.
    page=at('head','release_work_order')
    says(page,w('ap.make.noAccount'))
    expect(page.locator('#plan')).to_have_count(0)
    # Goods that change without a recipe are one press away from the list of what is made here.
    page.goto(shop+'/f/work_orders'); expect(page.locator('.ap-desk a[href$="/production/PB3/f/transformations"]')).to_have_count(1)
    page.close()
    page=person('owner')
    page.goto(origin+'/#/o/money/O23/'+info['tenant']+'/f/set_account_role')
    rows(page).filter(has_text=w('ap.role.WORK_IN_PROGRESS')).get_by_role('button').click()
    page.locator('#account').select_option(info['making'])
    tap(page,'ap.desk.save')
    expect(rows(page).filter(has_text=w('ap.role.WORK_IN_PROGRESS'))).to_contain_text('১৩৬০')
    page.wait_for_timeout(4000)
    page.close()

    # Twenty loaves, by a recipe for ten. The time is left as it is.
    page=at('head','release_work_order')
    page.locator('#recipe').select_option(info['bread'])
    says(page,'Synthetic flour')
    page.locator('#plan').fill('২০')
    shot(page,'make-start')
    tap(page,'ap.make.open')
    says(page,w('ap.make.opened'))
    page.close()

    # The materials: what the recipe asks for is offered, eleven went in, one comes back.
    page=at('cook')
    order(page,'Synthetic bread')
    shot(page,'make-order')
    tap(page,'ap.make.take')
    number(page,'USE-1')
    tap(page,'ap.make.fill')
    expect(page.locator('#take-0-qty')).to_have_value('১০')
    page.locator('#take-0-qty').fill('১১')
    shot(page,'make-take')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.make.saveTake')
    says(page,w('ap.make.takeSaved'))
    tap(page,'ap.make.toOrder')
    tap(page,'ap.make.giveBack')
    number(page,'BACK-1')
    page.locator('#back-0-qty').fill('১')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.make.saveBack')
    says(page,w('ap.make.backSaved'))
    page.close()

    # Twenty came out, as the recipe says: nobody else is asked.
    page=at('baker')
    order(page,'Synthetic bread')
    tap(page,'ap.make.finish')
    page.locator('#good').fill('২০')
    number(page,'OUT-1')
    shot(page,'make-finish')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.make.saveMade')
    says(page,w('ap.make.madeSaved'))
    page.close()

    # It was counted wrong. One person asks, who the rule names agrees, the person who asked takes it back.
    page=at('lead')
    order(page,'Synthetic bread')
    shot(page,'make-made')
    tap(page,'ap.make.undo')
    number(page,'UNDO-1')
    page.locator('#reason').fill('Synthetic: one loaf was burnt')
    tap(page,'ap.desk.ask')
    agree(page,'ReverseYield')
    tap(page,'ap.make.undo')
    says(page,w('ap.make.undoSaved'))
    page.close()

    # Who bakes may write it down again, but one loaf is spoiled, and that person may not ask for the approval.
    page=at('baker')
    order(page,'Synthetic bread')
    tap(page,'ap.make.finish')
    page.locator('#good').fill('১৯')
    page.locator('#bad').fill('১')
    number(page,'OUT-2')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.make.saveMade')
    says(page,w('ap.make.needsOther'))
    page.close()
    page=at('lead')
    order(page,'Synthetic bread')
    tap(page,'ap.make.finish')
    page.locator('#good').fill('১৯')
    page.locator('#bad').fill('১')
    page.locator('#sheet').select_option(index=1)      # the paper is there already
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.make.saveMade')
    says(page,w('ap.make.needsTitle'))
    shot(page,'make-needs')
    tap(page,'ap.desk.ask')
    agree(page,'RecordYield')
    shot(page,'make-approved')
    tap(page,'ap.make.saveMade')
    says(page,w('ap.make.madeSaved'))
    page.close()

    # An order nothing was made of is stopped by the person who asked for it.
    page=at('head','release_work_order')
    page.locator('#recipe').select_option(info['bread'])
    page.locator('#plan').fill('১০')
    tap(page,'ap.make.open')
    tap(page,'ap.make.toOrder')
    tap(page,'ap.make.cancel')
    page.locator('#reason').fill('Synthetic: the oven is broken')
    tap(page,'ap.desk.ask')
    agree(page,'CancelWorkOrder')
    tap(page,'ap.make.cancel')
    says(page,w('ap.make.cancelSaved'))
    page.close()

    # Curd is kept by lot, and its lot has a last day.
    page=at('head','release_work_order')
    page.locator('#recipe').select_option(info['curd'])
    page.locator('#plan').fill('৩')
    tap(page,'ap.make.open')
    says(page,w('ap.make.opened'))
    page.close()
    page=at('cook')
    order(page,'Synthetic curd')
    tap(page,'ap.make.take')
    number(page,'USE-2')
    tap(page,'ap.make.fill')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.make.saveTake')
    says(page,w('ap.make.takeSaved'))
    page.close()
    page=at('baker')
    order(page,'Synthetic curd')
    tap(page,'ap.make.finish')
    page.locator('#good').fill('৩')
    page.locator('#lot').fill('CURD-1')
    page.locator('#expiry').fill('2031-01-05')
    number(page,'OUT-3')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.make.saveMade')
    says(page,w('ap.make.madeSaved'))
    tap(page,'ap.make.toOrder')
    says(page,'CURD-১')
    tap(page,'ap.back')
    says(page,w('ap.make.ended'))
    shot(page,'make-list')
    page.close()

    # Somebody who was given the job of making goods, and nothing else, does all of it: opens the order, takes the materials, writes what came out and asks about the loaf that broke.
    page=at('worker','release_work_order')
    page.locator('#recipe').select_option(info['bread'])
    page.locator('#plan').fill('১০')
    tap(page,'ap.make.open')
    tap(page,'ap.make.toOrder')
    tap(page,'ap.make.take')
    number(page,'USE-3')
    tap(page,'ap.make.fill')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.make.saveTake')
    tap(page,'ap.make.toOrder')
    tap(page,'ap.make.finish')
    page.locator('#good').fill('৯')
    page.locator('#bad').fill('১')
    number(page,'OUT-4')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.make.saveMade')
    tap(page,'ap.desk.ask')
    agree(page,'RecordYield')
    tap(page,'ap.make.saveMade')
    says(page,w('ap.make.madeSaved'))
    page.close()
    page=person('maker')
    page.goto(origin+'/#/b/'+business+'/stock/B22')
    for name,quantity in {'Synthetic bread':'২৮','Synthetic flour':'৮৫','Synthetic curd':'৩','Synthetic milk':'২৯'}.items():
        expect(rows(page).filter(has_text=name)).to_contain_text(quantity)
    page.close()
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-bake-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_bake')
        psql(run_pg.migration_sql(Path('migrations')),db='app_bake')
        with subprocess.Popen(['node','tests/app-making-live.test.mjs',str(sock),'app_bake'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
  const members=['maker','owner','head','cook','baker','lead','worker',...ROUTE_MEMBERS];
  const H=await uiHarness('ml',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,trust,P,S}=H;
  try {
    const {A}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['IssueStock']);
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
    for(const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty'])await A.grant('owner',action);
    const newSite=async(b,code)=>{const {site_id:id}=await done('owner','create_site',{business_id:b.id,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      await done('owner','configure_location',{site_id:id,location_code:'STORE-'+code,location_kind:'STORE',effective_from:now()});
      const [{scope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${id}`,[{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${id}`;
      return {id,scope,place};};
    const one=await newSite(bakery,'ONE');
    const publish=async(code,kind,precision)=>(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${code},${kind},${precision}::integer) AS id`)[0].id;
    const kg=await publish('kg','MASS',3),pc=await publish('pc','COUNT',0),unitOf=name=>name==='bread' ? pc : kg;
    const items={};
    for(const name of ['flour','salt','milk','bread','curd'])items[name]=(await done('owner','register_item',{item_name:'Synthetic '+name,item_kind:'GOODS',base_uom_id:unitOf(name)})).item_id;
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if (state==='HELD') await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'134')`;
    await A.grant('owner','SetBusinessOption');await grantAt('owner','SetBusinessOption',leaf);
    await H.as('owner',tx=>tx`SELECT * FROM api.set_business_option(${S('owner')},${A.T}::uuid,${tx.json({entity_id:entity,business_id:bakery.id,option_key:'pack.production',mode:'VALUE',value:'true',reason:'synthetic option',expected_revision:0})},${key('op')})`);
    await grantAt('owner','SetBusinessItemProfile',bakery.scope);
    for(const [name,id] of Object.entries(items))
      await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:bakery.id,item_id:id,expected_revision:0,effective_from:now(300),roles:['RAW_MATERIAL','SELLABLE'],can_buy:true,can_sell:true,can_stock:true,
        can_manufacture:['bread','curd'].includes(name),can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:name==='curd'?'LOT':'BULK',expiry_required:name==='curd',valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,
        stock_uom_id:unitOf(name),purchase_uom_id:unitOf(name),sales_uom_id:unitOf(name)})},${key('p')})`);
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1300','ASSET'],['2100','LIABILITY'],['5200','EXPENSE'],['1360','ASSET']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    // FIXTURE: the shop's clock (a lot has a day), and the two registered methods
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO org.locale_policy (id,tenant_id,occurrence_id,version,created_at,state,scope_id,business_id,entity_id,locale,timezone,currency,jurisdiction,effective_from,review_id,language_profile_key,language_resource_manifest_digest,
          terminology_bundle_digest,fallback_profile_keys,change_mode,prior_id,actor_id,authority_decision_id)
        SELECT ${randomUUID()},${A.T},${randomUUID()},1,now(),'EFFECTIVE',${bakery.scope},${bakery.id},${entity},p.formatter,'UTC','XTS','XX','2025-01-01T00:00:00Z',NULL,p.profile_key,p.manifest_digest,p.terminology_bundle_digest,p.fallback_profile_keys,'BOOTSTRAP',NULL,${P.owner},${randomUUID()}
          FROM org.language_profile p ORDER BY p.profile_key LIMIT 1`;});
    const register=async(version,schema)=>{const id=randomUUID();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${id},${A.T},'method_version_ref',${version},${A.R},${schema},${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});return id;};
    const method=await register('ApproveOpening/1','c10.stock-valuation-method.r1');await register('PublishRecipeBOM/1','c10.recipe-method/1');
    await A.grant('owner','SetAccountRole');await grantAt('owner','SetAccountRole',leaf);
    for(const [role_key,code] of [['INVENTORY','1300'],['STOCK_WASTE','5200']])
      await done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    // the head opens and stops, the cook takes and brings back, the baker writes what came out; the lead does that too, takes it back, and may ask at the company
    for(const who of ['head','cook','baker','lead'])for(const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence','SwitchContext'])await grantAt(who,action,one.scope);
    for(const [who,...actions] of [['head','ReleaseWorkOrder'],['cook','ConsumeInputs','ReturnInputs'],['baker','RecordYield'],['lead','RecordYield','ReverseYield']])for(const action of actions)await grantAt(who,action,one.scope);
    for(const [who,...actions] of [['head','CancelWorkOrder'],['lead','RecordYield','ReverseYield'],['owner','PublishRecipeBOM']])for(const action of actions)await A.grant(who,action);
    for(const action of JOBS.MAKER.SITE.split(' '))await grantAt('worker',action,one.scope);
    for(const action of JOBS.MAKER.TENANT.split(' '))await A.grant('worker',action);
    await grantAt('owner','PublishRecipeBOM',bakery.scope);
    for(const action of ['PublishRecipeBOM','CancelWorkOrder'])await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,${action}::text,'NONMONETARY'::text)`);
    // The list of businesses answers whoever works there only from the read of train 10 on (207). Remove this line then.
    await new Promise(resolve=>setTimeout(resolve,1200));     // the item profiles are in force
    const policy=(await admin`SELECT x.policy_version_id p FROM pol.effective_approval_settings(${A.T}::uuid,${A.R}::uuid,'IssueStock',clock_timestamp()) x`)[0].p;
    const bring=async(site,item,qty,value,b=bakery)=>{const occ=randomUUID();
      await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES (${occ},${A.T},1,now(),now(),'inv.synthetic',${occ},${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED')`;
      await admin`SELECT api._post_stock_movement(${A.T}::uuid,${occ}::uuid,'inv.synthetic:1',${policy}::uuid,clock_timestamp(),${admin.json({direction:'RECEIPT',entity_id:entity,business_id:b.id,
        location_id:site.place,item_id:items[item],qty,uom_id:kg,inventory_account_id:account['1300'],offset_account_id:account['2100'],method_version_ref:method,value})}::jsonb,NULL::uuid)`;};
    await bring(one,'flour','100','5000');await bring(one,'salt','10','200');await bring(one,'milk','30','100');
    const agree=async action=>{
      let last;
      for (const who of ['rev1','rev2']) {
        const {body}=await call(who,'reviews',{},A.R),r=body.rows.find(x=>x.action_key===action);
        if (!r && last) break;                                // the server asks as many as its rule says
        assert.ok(r,who+' sees '+action+' '+JSON.stringify(body.rows));
        const answer=await call(who,'review_approve',{request_id:r.request_id??r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
          route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R,{idempotency_key:key('review')});
        assert.equal(answer.status,200,JSON.stringify(answer.body));
        last=answer.body.receipt;
      }
      return last;
    };
    const recipe=async(item,batch,lines)=>{const q={business_id:bakery.id,output_item_id:items[item],revision:1,input_lines:lines.map(([i,qty],n)=>({line_key:'R'+n,item_id:items[i],qty,uom_id:unitOf(i)})),planned_yield:batch,routing_ref:null,effective_from:now(1200)};
      await H.as('owner',tx=>tx`SELECT * FROM api.request_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'PublishRecipeBOM'::text,${tx.json(q)}::jsonb,'synthetic recipe'::text,'{}'::uuid[],NULL::bigint,${until()}::timestamptz,${key('ra')}::text)`);
      const {review_id}=await agree('PublishRecipeBOM');
      await H.as('owner',tx=>tx`SELECT * FROM api.publish_recipe_bom(${S('owner')},${A.T}::uuid,${tx.json({...q,review_id})},${key('rb')})`);
      return (await admin`SELECT id FROM mfg.bom WHERE tenant_id=${A.T} AND output_item_id=${items[item]}`)[0].id;};
    const bread=await recipe('bread','10',[['flour','5'],['salt','0.1']]),curd=await recipe('curd','3',[['milk','1']]);
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for (const who of ['maker','owner','head','cook','baker','lead','worker']) users[who]={token:await H.token(who),subject:S(who)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,business:bakery.id,one:one.id,bread,curd,making:account['1360'],users}));
    for await (const message of createInterface({input:process.stdin})) {
      await agree(message.replace('approve ',''));
      console.log(JSON.stringify('approved'));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
