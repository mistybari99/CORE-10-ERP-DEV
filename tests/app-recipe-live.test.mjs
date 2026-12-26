// The recipe page (PB1, C-211) on the real server: the cook writes what one batch is made of, two others agree, the cook starts it, and the list shows it.
// Synthetic data only, in a throwaway PostgreSQL. It runs where the server has the recipes.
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

if (process.argv.length===2 && CONSOLE_OPS.recipes) {
  test('A recipe is written, agreed to by two others, started and followed by a next version on the page and the real server',()=>{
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
    tap=lambda key:page.get_by_role('button',name=w(key),exact=True).click()
    says=lambda text:expect(app).to_contain_text(text)
    def shot(name):
        text=app.inner_text()
        assert not re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-|UTC|undefined|NaN',text),text
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-recipe-{name}-{width}.png'),full_page=width==390)
            page.set_viewport_size(dict(width=390,height=844))
    def answer(op,key):
        with page.expect_response(origin+'/api/v1/workspace/'+op) as got: tap(key)
        assert got.value.status==200,got.value.text()

    # A business that does not make goods itself says so and offers no recipe.
    page.goto(origin+'/#/b/'+info['cafe']+'/packs/PB1/f/recipes')
    says(w('ap.no.recipeOff'))
    expect(page.get_by_role('button',name=w('ap.recipe.new'),exact=True)).to_have_count(0)
    # The bakery: the menu of the production pack opens the list, and the cook writes the first recipe by name.
    page.goto(origin+'/#/b/'+info['bakery']+'/packs/PB1')
    app.locator('a[href$="/f/recipes"]').first.click()
    says(w('ap.recipe.none'))
    tap('ap.recipe.new')
    page.locator('#good').select_option(label='Synthetic dough')
    page.locator('#yields').fill('১৪.৫')
    page.locator('#line-0-item').select_option(label='Synthetic flour')
    page.locator('#line-0-qty').fill('১০')
    tap('ap.addItem')
    page.locator('#line-1-item').select_option(label='Synthetic ghee')
    page.locator('#line-1-unit').select_option(info['gram'])
    page.locator('#line-1-qty').fill('৫০০')
    page.locator('#reason').fill('Synthetic: as we bake it')
    shot('form')
    answer('request_recipe','ap.desk.ask')
    says(w('ap.desk.waitingWhy'))
    expect(page.get_by_role('button',name=w('ap.recipe.publish'),exact=True)).to_have_count(0)
    server.stdin.write('approve\n'); server.stdin.flush()
    assert json.loads(server.stdout.readline())=='approved'
    tap('ap.desk.checkApproval')
    says(w('ap.desk.approved'))
    shot('approved')
    answer('publish_recipe','ap.recipe.publish')
    says(w('ap.recipe.saved'))
    tap('ap.read.recipes')
    row=page.locator('.ap-cards li',has_text='Synthetic dough')
    expect(row).to_contain_text('১৪.৫ কেজি')
    expect(row).to_contain_text(w('ap.recipe.ahead'))
    row.get_by_role('button').click()
    for text in ('Synthetic flour','১০ কেজি','Synthetic ghee','৫০০ গ্রাম','= ০.৫ কেজি'): says(text)
    shot('one')
    # The next version starts from this one, and may not start before it.
    tap('ap.recipe.next')
    says(w('ap.recipe.nextWhy'))
    expect(page.locator('#line-1-qty')).to_have_value('৫০০')
    page.locator('#from').fill(page.evaluate("new Date(Date.now()+30*3600000).toISOString().slice(0,16)"))
    page.locator('#reason').fill('Synthetic: earlier')
    tap('ap.desk.ask')
    says(w('ap.recipe.afterLast').split('{')[0])
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-recipe-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_recipe')
        psql(run_pg.migration_sql(Path('migrations')),db='app_recipe')
        with subprocess.Popen(['node','tests/app-recipe-live.test.mjs',str(sock),'app_recipe'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
  const members=['cook','owner',...ROUTE_MEMBERS], H=await uiHarness('rl',members,{socketDir,database}), {admin,w,verify,key,S,trust}=H;
  try {
    const {A}=await H.setup({A:members});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['AuthorizePurchase']);
    await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'PublishRecipeBOM','NONMONETARY'::text)`);
    const entity=await fixture.entity(), now=(ms=0)=>new Date(Date.now()+ms).toISOString();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await H.bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const done=async(who,op,input,scope)=>{const r=await call(who,op,input,scope,{idempotency_key:key(op)});assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},${A.vf},'ALLOW')`;
    const leaf=randomUUID(), profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-recipes',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-recipes',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    const newBusiness=async name=>{const id=randomUUID(),scope=randomUUID();
      await admin.begin(async tx=>{
        await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${id},${A.T},1,now(),now(),${name},${profile},'ACTIVE',${'setup-'+id.slice(0,8)})`;
        await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from) VALUES (${randomUUID()},${A.T},1,now(),now(),${id},${entity},'2025-01-01T00:00:00Z')`;
        await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from) VALUES (${scope},${A.T},'BUSINESS',${entity},${id},'2025-01-01T00:00:00Z')`;});
      return {id,scope};};
    const bakery=await newBusiness('Synthetic bakery'), cafe=await newBusiness('Synthetic cafe');
    await A.grant('cook','PublishRecipeBOM');
    for (const b of [bakery,cafe]) await grantAt('cook','PublishRecipeBOM',b.scope);
    await grantAt('cook','SwitchContext',bakery.scope);      // work_context names only the places a person may switch to, and the start is sent at the business
    // FIXTURE: the list of businesses answers only who may change a shop, until that read answers whoever works there (#482, 8081139123).
    await A.grant('cook','ConfigureLocation');
    await A.grant('owner','RegisterItem');
    const unit=async(code,kind,precision)=>(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${code},${kind},${precision}::integer) AS id`)[0].id;
    const kg=await unit('kg','MASS',3), g=await unit('g','MASS',0);
    // FIXTURE: C-311 is on hold (K-200); the test opens it for itself to say which goods this business keeps and makes.
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if (state==='HELD') await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'999')`;
    await grantAt('owner','SetBusinessOption',leaf);
    await grantAt('owner','SetBusinessItemProfile',bakery.scope);
    await done('owner','set_business_option',{entity_id:entity,business_id:bakery.id,option_key:'pack.production',mode:'VALUE',value:'true',reason:'Synthetic: it bakes',expected_revision:0},leaf);
    for (const [name,can_manufacture] of [['dough',true],['flour',false],['ghee',false]]) {
      const {item_id}=await done('owner','register_item',{item_name:'Synthetic '+name,item_kind:'GOODS',base_uom_id:kg});
      await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:bakery.id,item_id,expected_revision:0,effective_from:now(300),roles:['RAW_MATERIAL','SELLABLE'],
        can_buy:true,can_sell:true,can_stock:true,can_manufacture,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',
        negative_stock_allowed:false,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg})},${key('p')})`);
    }
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,numerator,denominator,rounding,effective_from)
        VALUES (${randomUUID()},${A.T},1,now(),now(),${g},${kg},1,1000,'HALF_EVEN','2025-01-01T00:00:00Z')`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from)
        VALUES (${randomUUID()},${A.T},'method_version_ref','PublishRecipeBOM/1',${A.R},'c10.recipe-method/1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z')`;});
    await new Promise(resolve=>setTimeout(resolve,1000));     // the settings of the goods are in force
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,bakery:bakery.id,cafe:cafe.id,gram:g,token:await H.token('cook'),subject:S('cook')}));
    for await (const message of createInterface({input:process.stdin})) {
      assert.equal(message,'approve');
      for (const who of ['rev1','rev2']) {
        const {body}=await call(who,'reviews',{}), r=body.rows.find(x=>x.action_key==='PublishRecipeBOM');
        assert.ok(r,who+' sees the request');
        await done(who,'review_approve',{request_id:r.request_id??r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
          route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);
      }
      console.log(JSON.stringify('approved'));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
