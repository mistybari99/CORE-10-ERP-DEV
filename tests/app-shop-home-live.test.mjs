// The home of the demo bakery on the real server, with the five people Protected DEV has (Center H-21.38 (3), (5)): the Owner is led by the page alone.
// The first step says which right nobody holds; one press opens the form filled in; after the last right the step waits for the clerk, and the clerk's own
// home opens the page of the work. Synthetic data only, in a throwaway PostgreSQL. It runs where the server has business_home.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {DEMO_KEY,SEED_NUMBER,demoWorkspace} from '../ui/tests/lib-ui-money.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';

if (process.argv.length===2 && CONSOLE_OPS.business_home) {
  test('the home of the demo bakery leads the Owner from the missing right to the person whose turn it is, on the real server',()=>{
    execFileSync('python3',['-c',String.raw`
import json,os,re,shutil,subprocess,sys,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
sys.path.insert(0,'ui/tests')
import run_pg
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
def w(key,**k):
    text=words[key]['BN']
    for a,b in k.items(): text=text.replace('{'+a+'}',b)
    return text

def journey(browser,info):
    origin,business=info['origin'],info['business']
    errors=[]
    def person(role):
        user=info['users'][role]
        session=json.dumps(dict(access_token=user['token'],token_type='bearer',expires_in=3600,expires_at=4102444800,refresh_token='synthetic-not-used',
            user=dict(id=user['subject'],aud='authenticated',app_metadata={},user_metadata={},is_anonymous=False)))
        page=browser.new_page(viewport=dict(width=390,height=844),device_scale_factor=2 if os.getenv('APP_SHOTS') else 1)
        page.set_default_timeout(20000)
        page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(session)+");localStorage.setItem('core10.language','BN')")
        page.on('pageerror',lambda e:errors.append(str(e)))
        return page
    def shot(page,name):
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-{name}-{width}.png'),full_page=width==390)
            page.set_viewport_size(dict(width=390,height=844))
    line=lambda page,key:page.locator('.ap-path li').nth(['price_rule','opening','order','receipt','bill','payment','books'].index(key))
    def home(page):
        page.goto(origin+'/#/o/business')
        page.locator('.ap-card',has=page.locator('.ap-card-name')).first.click()
        expect(page.locator('.ap-path li')).to_have_count(7)

    # The Businesses tab is the list; the bakery is one press away.
    page=person('owner')
    home(page)
    assert page.url.endswith('#/b/'+business)
    for key in ('ap.home.stockNone','ap.home.owedNone','ap.home.ordersNone'): expect(page.locator('.ap-home')).to_contain_text(w(key))
    expect(line(page,'opening')).to_contain_text(w('ap.home.LATER',step=w('ap.home.step.price_rule')))
    shot(page,'home-start')
    # Three rights are missing. Each is given on a form that is already filled in.
    rule=line(page,'price_rule')
    for left in ('৩','২','১'):
        expect(rule).to_contain_text(w('ap.home.task.GIVE_RIGHT'))
        expect(rule).to_contain_text(w('ap.home.give',who=w('ap.home.who.CLERK')))
        if left!='১': expect(rule).to_contain_text(w('ap.home.giveMany',n=left))
        rule.get_by_role('button',name=w('ap.home.giveOpen'),exact=True).click()
        form=page.locator('.ap-sheet form')
        expect(form.locator('#ap-input-subject_id')).to_have_value(info['clerk'])
        expect(form.locator('#ap-input-subject_id option:checked')).to_contain_text(w('ap.home.who.CLERK'))
        assert form.locator('#ap-input-action_key').input_value() in ('RegisterRuleDefinitionEvidence','RecordEvidence','RegisterRuleDefinition')
        empty=form.evaluate("f=>[...f.querySelectorAll('[required]')].filter(x=>x.offsetParent && x.type!=='checkbox' && !x.disabled && !x.value).map(x=>x.id)")
        assert not empty,empty
        if left=='৩':
            # Every right in the list says what it lets a person do: no bare number, no "task", no code, and no two alike.
            names=form.locator('#ap-input-action_key').evaluate("s=>[...s.options].filter(o=>o.value).map(o=>[o.value,o.textContent])")
            assert len(names)>100,len(names)
            bad=[x for x in names if x[0] in x[1] or x[1] in (w('ap.right.unnamed'),w('ap.task')) or re.search('^[0-9০-৯]|_',x[1])]
            assert not bad,bad
            assert len({x[1] for x in names})==len(names),[x for x in names if [y[1] for y in names].count(x[1])>1]
            shot(page,'home-grant')
        with page.expect_response(re.compile('/api/v1/workspace/grant_authority')) as saved:
            page.locator('.ap-sheet [type=submit]').click()
            if page.locator('#ap-input-confirm').is_visible(): page.check('#ap-input-confirm'); page.locator('.ap-sheet [type=submit]').click()
        assert saved.value.status==200,saved.value.text()
        home(page)
    expect(rule).to_contain_text(w('ap.home.WAITING',who=w('ap.home.who.CLERK')))
    expect(rule).to_contain_text(w('ap.home.task.PROOF'))
    # The order needs no rule first: it is the Owner's now, and its button opens the page of orders.
    order=line(page,'order')
    expect(order).to_have_attribute('aria-current','step')
    shot(page,'home-waiting')
    order.locator('.ap-buy-send').click()
    expect(page.locator('#supplier')).to_be_visible()
    expect(page.locator('#supplier')).to_contain_text('ডেমো সরবরাহকারী ট্রেডার্স')
    shot(page,'order-supplier')
    page.close()

    # The clerk sees the same steps without the figures, and is led to the page of the rule.
    page=person('clerk')
    home(page)
    expect(page.locator('.ap-home .ap-kpis')).to_have_count(0)
    # The clerk is not shown the places inside a shop. The page does not say that there are none.
    expect(page.locator('#app')).not_to_contain_text(w('ap.fig.none.places'))
    rule=line(page,'price_rule')
    expect(rule).to_contain_text(w('ap.home.state.YOURS'))
    shot(page,'home-clerk')
    rule.locator('.ap-buy-send').click()
    page.wait_for_function("location.hash.includes('/opening/B12')")
    expect(page.locator('#app')).to_contain_text(w('ap.method.proof'))
    shot(page,'home-clerk-rule')
    page.close()
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-home-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    # The demo batch brings the migrations from the seed on, as on Protected DEV.
    chain=Path(tmp)/'migrations'
    chain.mkdir()
    for f in sorted(Path('migrations').glob('*.sql'))[:int(sys.argv[1])-1]: shutil.copy(f,chain)
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_home')
        psql(run_pg.migration_sql(chain),db='app_home')
        with subprocess.Popen(['node','tests/app-shop-home-live.test.mjs',str(sock),'app_home'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
            try:
                info=json.loads(server.stdout.readline())
                with sync_playwright() as engine:
                    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
                    journey(browser,info)
                    browser.close()
            finally:
                server.stdin.close()
        assert server.returncode==0
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`,String(SEED_NUMBER)],{stdio:['ignore','inherit','inherit']});
  });
} else if (process.argv.length>2) {
  await serve(...process.argv.slice(2));
}

// Only the disposable, socket-only database created above.
async function serve(socketDir,database) {
  let server;
  const H=await uiHarness(database,['registrar','checker','demo_approver','demo_clerk'],{socketDir,database}),{admin,w,P,S,trust}=H;
  try {
    const D=await demoWorkspace(socketDir,database,S('owner'));
    try {
      await H.setup({});await D.arm();await D.signIn();await D.bootstrap();
      await admin`INSERT INTO auth.users (id,email) VALUES (${S('demo_approver')},'demo-reviewer-a@core10-demo.test'),(${S('demo_clerk')},'demo-staff@core10-demo.test'),
        (${S('registrar')},'demo-supervisor@core10-demo.test'),(${S('checker')},'demo-reviewer-b@core10-demo.test')`;
      await D.apply(D.batch());
    } finally { await D.end?.(); }
    const [{t:tenant}]=await admin`SELECT id t FROM sas.tenant WHERE setup_key=${DEMO_KEY}`;
    const [{id:business}]=await admin`SELECT id FROM org.business WHERE tenant_id=${tenant} AND setup_key='demo-seed/bakery'`;
    // FIXTURE until the list of businesses answers whoever works there; that read comes together with opening_sheet (C10-CONNECT, 8083111307).
    if (!CONSOLE_OPS.opening_sheet) await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect)
      SELECT gen_random_uuid(),m.tenant_id,1,now(),now(),m.id,'ConfigureLocation',m.scope_id,now()-interval '1 minute','ALLOW' FROM iam.membership m
       WHERE m.tenant_id=${tenant} AND m.principal_id=${P.demo_clerk}`;
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for (const [name,who] of [['owner','owner'],['clerk','demo_clerk']]) users[name]={token:await H.token(who),subject:S(who)};
    assert.ok(P.demo_clerk);
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant,business,clerk:P.demo_clerk,users}));
    for await (const message of createInterface({input:process.stdin})) void message;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
