// What a business does with its items, on the real screens (Center K-200, C-311): a signed browser, the real server and a throwaway synthetic PostgreSQL.
// A person on a phone says what flour, bread and an oven are for, turns making on where the page leads, changes one, stops using it and takes it back. Once goods have come in,
// what can no longer change is told and not asked. Only that arrival is made by the engine itself. It runs where the server has the read of the settings.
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

if (process.argv.length===2 && CONSOLE_OPS.item_settings) {
  test('A person says on a phone what the business does with its items',()=>{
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
    origin,company=info['origin'],info['origin']+'/#/b/'+info['bakery']+'/items/B07/f/'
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

    pick=lambda page,name,value:page.locator('#'+name).select_option(value)
    use=lambda page,name:page.locator('#use-'+name)
    saved=lambda page,name:says(page,w('ap.goods.saved').replace('{name}',name))

    page=person('keeper')
    page.goto(company+'item_settings')
    expect(rows(page)).to_have_count(3)
    expect(row(page,'Flour')).to_contain_text(w('ap.goods.unsaid'))
    shot(page,'goods')
    # Flour comes by the bag, is used in making, and every lot has its last day.
    row(page,'Flour').get_by_role('button').click()
    pick(page,'what','INVENTORY')
    use(page,'buy').check()
    use(page,'used').check()
    pick(page,'bought',info['bag'])
    pick(page,'kept','EXPIRY')
    expect(use(page,'make')).to_be_disabled()
    shot(page,'goods-flour')
    tap(page,'ap.desk.save')
    saved(page,'Flour')
    expect(row(page,'Flour')).to_contain_text(w('ap.goods.buy')+' · '+w('ap.goods.used'))
    # An oven is looked after, not counted.
    row(page,'Oven').get_by_role('button').click()
    pick(page,'what','ASSET')
    use(page,'buy').check()
    use(page,'maintain').check()
    tap(page,'ap.desk.save')
    saved(page,'Oven')
    # Bread cannot be made here until making is on. After that the same form takes it.
    row(page,'Bread').get_by_role('button').click()
    says(page,w('ap.goods.makeOff'))
    assert tell('making')=='done'
    page.reload()
    row(page,'Bread').get_by_role('button').click()
    pick(page,'what','INVENTORY')
    use(page,'make').check()
    use(page,'sell').check()
    pick(page,'kept','BULK')
    tap(page,'ap.desk.save')
    saved(page,'Bread')
    expect(row(page,'Bread')).to_contain_text(w('ap.goods.make'))

    # Flour is also sold from now on. The change starts at once, a moment after the one before.
    row(page,'Flour').get_by_role('button').click()
    says(page,w('ap.goods.INVENTORY'))
    expect(page.locator('#what')).to_have_count(0)
    expect(page.locator('#bought')).to_have_value(info['bag'])
    use(page,'sell').check()
    tap(page,'ap.desk.save')
    saved(page,'Flour')
    # Not used any more, and later used again with every answer still there.
    page.wait_for_timeout(2500)
    row(page,'Flour').get_by_role('button').click()
    says(page,w('ap.goods.before'))
    tap(page,'ap.goods.stop')
    tap(page,'ap.goods.stopNow')
    saved(page,'Flour')
    page.wait_for_timeout(2500)
    tap(page,'ap.again')
    expect(row(page,'Flour')).to_contain_text(w('ap.goods.aside'))
    row(page,'Flour').get_by_role('button').click()
    expect(use(page,'sell')).to_be_checked()
    shot(page,'goods-aside')
    tap(page,'ap.goods.again')
    saved(page,'Flour')
    page.wait_for_timeout(2500)
    tap(page,'ap.again')
    expect(row(page,'Flour')).not_to_contain_text(w('ap.goods.aside'))
    expect(row(page,'Flour')).to_contain_text(w('ap.goods.sell'))
    # Bread has come in: how it is counted and valued is told, and the rest can still change.
    assert tell('move')=='done'
    tap(page,'ap.again')
    row(page,'Bread').get_by_role('button').click()
    says(page,w('ap.goods.costSite'))
    for gone in ('#what','#kept','#cost'): expect(page.locator(gone)).to_have_count(0)
    shot(page,'goods-moved')
    use(page,'used').check()
    tap(page,'ap.desk.save')
    saved(page,'Bread')
    page.close()
    kept=tell('kept')
    assert kept==info['want'],kept

    # The Owner reads all of it and is offered nothing to press.
    page=person('maker')
    page.goto(company+'item_settings')
    says(page,w('ap.goods.readOnly'))
    row(page,'Flour').get_by_role('button').click()
    says(page,w('ap.goods.sell'))
    expect(page.locator('.ap-desk :is(input,select)')).to_have_count(0)
    page.close()
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-goods-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_goods')
        psql(run_pg.migration_sql(Path('migrations')),db='app_goods')
        with subprocess.Popen(['node','tests/app-goods-use-live.test.mjs',str(sock),'app_goods'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
  const members=['maker','owner','keeper',...ROUTE_MEMBERS];
  const H=await uiHarness('gl',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,trust,P,S}=H;
  try {
    const {A}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    const {AuthorizePurchase:policy}=await fixture.routeMoney(['AuthorizePurchase']);
    const entity=await fixture.entity();
    const now=(ms=0)=>new Date(Date.now()+ms).toISOString();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k)=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID();
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    const bakery=randomUUID(),place=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-receipt',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-receipt',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${bakery},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-goods')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${bakery},${entity},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${place},${A.T},'BUSINESS',${entity},${bakery},'2025-01-01T00:00:00Z',NULL)`;});
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if (state==='HELD') await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'999')`;
    for (const action of ['SetBusinessItemProfile','SwitchContext']) await grantAt('keeper',action,place);
    const unit=async(code,kind,precision)=>(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${code},${kind},${precision}::integer) AS id`)[0].id;
    const kg=await unit('kg','MASS',3),pc=await unit('pc','COUNT',0),bag=await unit('bag','COUNT',0);
    for (const action of ['RegisterItem','CreateSite','ConfigureLocation']) await A.grant('owner',action);
    const items={};
    for (const [name,base] of [['Bread',pc],['Flour',kg],['Oven',pc]]) items[name]=(await done('owner','register_item',{item_name:name,item_kind:'GOODS',base_uom_id:base})).item_id;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,numerator,denominator,rounding,effective_from,item_id)
        VALUES (${randomUUID()},${A.T},1,now(),now(),${bag},${kg},50,1,'HALF_EVEN','2025-01-01T00:00:00Z',${items.Flour})`;});
    const {site_id}=await done('owner','create_site',{business_id:bakery,site_name:'Synthetic shop',site_kind:'SHOP',site_code:'ONE',effective_from:now()});
    const {location_id}=await done('owner','configure_location',{site_id,location_code:'STORE',location_kind:'STORE',effective_from:now()});
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account=async(code,kind)=>(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    const stock=await account('1300','ASSET'),received=await account('2100','LIABILITY');
    await grantAt('owner','SetBusinessOption',leaf);
    const tasks={
      making:()=>done('owner','set_business_option',{entity_id:entity,business_id:bakery,option_key:'pack.production',mode:'VALUE',value:'true',reason:'Synthetic: it bakes',expected_revision:0},leaf),
      // FIXTURE: five loaves come in through the stock engine itself.
      move:async()=>{
        const method=randomUUID(),occurrence=randomUUID();
        await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
          await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
            VALUES (${method},${A.T},'method_version_ref','moving-average/1',${A.R},'v1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
        await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (${occurrence},${A.T},1,now(),now(),'inv.movement',${occurrence},${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED')`;
        await admin`SELECT api._post_stock_movement(${A.T}::uuid,${occurrence}::uuid,'m1',${policy}::uuid,clock_timestamp(),${admin.json({direction:'RECEIPT',entity_id:entity,business_id:bakery,location_id,item_id:items.Bread,
          qty:'5',uom_id:pc,inventory_account_id:stock,offset_account_id:received,method_version_ref:method,value:'100'})}::jsonb,NULL::uuid)`;
      },
      // What the database holds in the end, newest first.
      kept:async()=>(await admin`SELECT i.name, p.revision::int AS revision, p.state, p.roles, p.can_buy, p.can_sell, p.can_stock, p.can_manufacture, p.can_maintain, p.accounting_class, p.tracking_mode, p.expiry_required, p.stock_cost_per_site
        FROM mdm.business_item_profile p JOIN mdm.item i ON i.tenant_id=p.tenant_id AND i.id=p.item_id WHERE p.tenant_id=${A.T} ORDER BY i.name, p.revision`).map(x=>Object.values(x).join(' '))};
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for (const who of ['maker','keeper']) users[who]={token:await H.token(who),subject:S(who)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,bakery,bag,users,want:[
      'Bread 1 ACTIVE SELLABLE false true true true false INVENTORY BULK false true','Bread 2 ACTIVE RAW_MATERIAL,SELLABLE false true true true false INVENTORY BULK false true',
      'Flour 1 ACTIVE RAW_MATERIAL true false true false false INVENTORY LOT true true','Flour 2 ACTIVE RAW_MATERIAL,SELLABLE true true true false false INVENTORY LOT true true',
      'Flour 3 SUSPENDED RAW_MATERIAL,SELLABLE true true true false false INVENTORY LOT true true','Flour 4 ACTIVE RAW_MATERIAL,SELLABLE true true true false false INVENTORY LOT true true',
      'Oven 1 ACTIVE EQUIPMENT true false false false true ASSET BULK false false']}));
    for await (const message of createInterface({input:process.stdin})) {
      const answer=await tasks[message]();
      console.log(JSON.stringify(message==='kept' ? answer : 'done'));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
