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
from datetime import datetime,timedelta,timezone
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

def journey(browser,info,sql):
    origin,business=info['origin'],info['business']
    errors=[]
    def person(role):
        user=info['users'][role]
        session=json.dumps(dict(access_token=user['token'],token_type='bearer',expires_in=3600,expires_at=4102444800,refresh_token='synthetic-not-used',
            user=dict(id=user['subject'],aud='authenticated',app_metadata={},user_metadata={},is_anonymous=False)))
        page=browser.new_page(viewport=dict(width=390,height=844),device_scale_factor=2 if os.getenv('APP_SHOTS') else 1)
        page.set_default_timeout(20000)
        page.add_init_script("if(location.protocol!=='about:'){localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(session)+");localStorage.setItem('core10.language','BN')}")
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
        page.locator('.ap-path li').first.wait_for()
        # Seven steps to the books; a server that knows the whole day (215) goes on to the drawer, with or without a second shop.
        assert page.locator('.ap-path li').count() in (7,12,13),page.locator('.ap-path li').count()

    # The Businesses tab is the list; the bakery is one press away.
    page=person('owner')
    home(page)
    assert page.url.endswith('#/b/'+business)
    for key in ('ap.home.stockNone','ap.home.owedNone','ap.home.ordersNone'): expect(page.locator('.ap-home')).to_contain_text(w(key))
    expect(line(page,'opening')).to_contain_text(w('ap.home.LATER',step=w('ap.home.step.price_rule')))
    shot(page,'home-start')
    # Three rights are missing: one press opens them together, with the person and each right already named. Nothing is chosen from a list.
    rule,button=line(page,'price_rule'),lambda name:page.get_by_role('button',name=name,exact=True)
    asked=[]
    page.on('request',lambda r:asked.append(r.post_data_json['input']) if '/grant_authority' in r.url else None)
    expect(rule).to_contain_text(w('ap.home.task.GIVE_RIGHT')); expect(rule).to_contain_text(w('ap.home.give',who=w('ap.home.who.CLERK')))
    expect(rule.get_by_role('button')).to_have_count(2); expect(button(w('ap.home.giveAll',n='৩'))).to_have_class(re.compile('ap-buy-send')); expect(rule).not_to_contain_text(w('ap.home.giveMany').split('}')[1])
    button(w('ap.home.giveAll',n='৩')).click()
    sheet=page.locator('.ap-job'); rights=sheet.locator('[data-right]')
    expect(sheet).to_contain_text(w('ap.home.step.price_rule')); expect(sheet).to_contain_text(w('ap.home.who.CLERK')); expect(rights).to_have_count(3); expect(sheet.locator('select')).to_have_count(0)
    assert [x.split()[0] for x in rights.evaluate_all('x=>x.map(y=>y.dataset.right)')]==['RegisterRuleDefinitionEvidence','RecordEvidence','RegisterRuleDefinition']
    assert not re.search('[A-Za-z]{5,}',rights.first.locator('xpath=..').inner_text()),rights.first.locator('xpath=..').inner_text()
    expect(sheet.locator('.ap-buy-send')).to_have_text(w('ap.job.giveAll',n='৩')); shot(page,'home-give-all')
    # Back is the home it came from, by the arrow above and by the button below; nothing was given.
    page.locator('.ap-back').first.click(); page.locator('.ap-path li').first.wait_for(); assert page.url.endswith('#/b/'+business) and not asked,(page.url,asked)
    # One of them given by hand, as the Owner of the demo did: the form is filled in, and afterwards the page says how many are left and gives them.
    button(w('ap.home.giveOpen')).click()
    form=page.locator('.ap-sheet form')
    expect(form.locator('#ap-input-subject_id')).to_have_value(info['clerk'])
    expect(form.locator('#ap-input-subject_id option:checked')).to_contain_text(w('ap.home.who.CLERK'))
    expect(form.locator('#ap-input-action_key')).to_have_value('RegisterRuleDefinitionEvidence')
    empty=form.evaluate("f=>[...f.querySelectorAll('[required]')].filter(x=>x.offsetParent && x.type!=='checkbox' && !x.disabled && !x.value).map(x=>x.id)")
    assert not empty,empty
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
    app=page.locator('#app'); expect(app).to_contain_text(w('ap.home.giveLeft',n='২')); expect(button(w('ap.home.giveAll',n='২'))).to_have_class(re.compile('ap-buy-send')); shot(page,'home-give-left')
    # The home, read again, asks for the other two alone: what the clerk has is not given twice.
    button(w('ap.open.home')).click(); assert page.url.endswith('#/b/'+business),page.url
    expect(button(w('ap.home.giveAll',n='২'))).to_be_visible(); shot(page,'home-two-left'); button(w('ap.home.giveAll',n='২')).click()
    expect(rights).to_have_count(2); sheet.locator('.ap-buy-send').click(); expect(sheet).to_contain_text(w('ap.job.finished'))
    expect(sheet.locator('.ap-buy-send')).to_have_text(w('ap.open.home')); shot(page,'home-give-done')
    assert [(x['subject_id'],x['action_key'],x['effect'],x['delegable']) for x in asked]==[(info['clerk'],a,'ALLOW',False) for a in ('RegisterRuleDefinitionEvidence','RecordEvidence','RegisterRuleDefinition')],asked
    sheet.locator('.ap-buy-send').click(); page.locator('.ap-path li').first.wait_for(); assert page.url.endswith('#/b/'+business),page.url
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
    expect(page.locator('.ap-title')).to_have_text(w('ap.read.method_definitions'))      # a step of the rule is named after its page, not 'a task'
    expect(page.get_by_role('link',name=w('ap.open.home'),exact=True)).to_have_attribute('href','#/b/'+business)
    shot(page,'home-clerk-rule')
    page.close()

    # One press gives the clerk the whole job of a seller at this shop, one right after the other, each with the server's own check. No form fifteen times.
    counter=origin+'/#/b/'+business+'/s/'+info['site']+'/sales/S12/f/commit_order'
    page=person('owner')
    page.goto(origin+'/#/b/'+business+'/s/'+info['site']+'/people/S05/f/grant_authority_below_root')
    page.get_by_role('button',name=w('ap.job.open'),exact=True).click()
    job=page.locator('.ap-job')
    job.locator('#job-who').select_option(info['clerk'])
    barred=job.locator('#job-who option:disabled').all_inner_texts()
    assert len(barred)==1 and all(w('ap.job.approves') in x for x in barred),barred
    job.locator('#job-kind').select_option('SELLER')
    rights=job.locator('[data-right]')
    expect(rights).to_have_count(16)
    assert not re.search('[A-Za-z]{5,}',rights.first.locator('xpath=..').inner_text()),rights.first.locator('xpath=..').inner_text()
    # What the clerk has already is said, and not given again.
    expect(job.locator('.ap-buy-send')).to_be_visible()
    had=job.locator('.ap-chip').count()
    assert had>0
    shot(page,'job')
    sent=[]
    page.on('request',lambda r:sent.append(r.post_data_json['input']) if '/grant_authority' in r.url else None)
    # The line drops at the ninth right. What was given stays, the page says where it stopped, and the rest goes on with the same key.
    cut=[]
    def drop(route):
        if route.request.post_data_json['input']['action_key']=='AcceptReturn' and not cut: cut.append(route.request.post_data_json); return route.abort()
        route.continue_()
    page.route('**/api/v1/workspace/grant_authority*',drop)
    job.locator('.ap-buy-send').click()
    expect(job.locator('[role=alert]')).to_be_visible(timeout=60000)
    # Where it stopped and how to go on is in sight without looking for it.
    expect(job.locator('[role=alert]')).to_be_in_viewport(); expect(job.locator('.ap-buy-send')).to_be_in_viewport()
    expect(job.locator('[role=alert]')).to_contain_text(w('ws.err.unavailable'))
    given=job.locator('.ap-chip').count()
    assert had<given<16,(had,given)
    expect(job.locator('.ap-buy-send')).to_have_text(re.compile('^'+w('ap.job.giveRest').split('{n}')[0]))
    shot(page,'job-stopped')
    keys=[]
    page.on('request',lambda r:keys.append(r.post_data_json['idempotency_key']) if '/grant_authority' in r.url else None)
    del sent[-1]
    job.locator('.ap-buy-send').click()
    expect(job).to_contain_text(w('ap.job.finished'),timeout=60000)
    assert keys[0]==cut[0]['idempotency_key'],(keys,cut)
    expect(job.locator('.ap-chip')).to_have_count(16)
    assert len(sent)==16-had and len({(x['action_key'],x.get('place_id')) for x in sent})==len(sent),(had,sent)
    assert all(x['subject_id']==info['clerk'] and x['effect']=='ALLOW' and x['delegable'] is False for x in sent),sent
    assert sorted(x['action_key'] for x in sent if 'place_id' not in x)==['AcceptReturn','CancelOrder','ManageCashShift','RegisterParty'],sent
    shot(page,'job-done')
    # Again from the start: the server says that all of it is held, and there is nothing to press.
    job.get_by_role('button',name=w('ap.back'),exact=True).click()
    page.get_by_role('button',name=w('ap.job.open'),exact=True).click()
    job.locator('#job-who').select_option(info['clerk'])
    job.locator('#job-kind').select_option('SELLER')
    expect(job).to_contain_text(w('ap.job.finished'))
    expect(job.locator('.ap-buy-send')).to_have_count(0)
    def again():
        page.reload()
        page.get_by_role('button',name=w('ap.job.open'),exact=True).click()
        job.locator('#job-who').select_option(info['clerk'])
        job.locator('#job-kind').select_option('SELLER')
        expect(rights.first).to_be_visible()
        expect(job).not_to_contain_text(w('ap.loading'))
    one=lambda action,kind:job.locator('[data-right="'+action+' '+kind+'"]')
    mine="FROM iam.membership m WHERE m.id=g.membership_id AND m.principal_id='"+info['clerk']+"'"
    # FIXTURE: one right ends tomorrow. The page says until when and gives that one for longer; the server takes it beside the one that ends.
    sql("UPDATE iam.authority_grant g SET valid_to=now()+interval '20 hours' "+mine+" AND g.action_key='CommitOrder' AND g.effect='ALLOW'")
    again()
    expect(job).not_to_contain_text(w('ap.job.finished'))
    expect(one('CommitOrder','SITE').locator('.ap-chip')).to_have_text(re.compile(w('ap.job.untilDay').split('{time}')[-1]+'$'))
    expect(job.locator('.ap-buy-send')).to_have_text(w('ap.job.giveRest').replace('{n}','১'))
    shot(page,'job-ends')
    # For a shorter while it is enough, and nothing is left to give.
    long=job.locator('#job-until').input_value()
    job.locator('#job-until').fill((datetime.now(timezone.utc)+timedelta(hours=16)).strftime('%Y-%m-%dT%H:%M'))
    job.locator('#job-until').blur()
    expect(job).to_contain_text(w('ap.job.finished'))
    job.locator('#job-until').fill(long)
    job.locator('#job-until').blur()
    del sent[:]
    job.locator('.ap-buy-send').click()
    expect(job).to_contain_text(w('ap.job.finished'))
    assert [x['action_key'] for x in sent]==['CommitOrder'],sent
    again()
    expect(job).to_contain_text(w('ap.job.finished'))
    # FIXTURE: a bar in the whole company. It counts in the shop too, so neither place is said to be held and nothing is given in vain.
    sql("INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect) SELECT gen_random_uuid(),m.tenant_id,1,now(),now(),m.id,'AcceptReturn',m.scope_id,now()-interval '1 minute','DENY' FROM iam.membership m WHERE m.tenant_id='"+info['tenant']+"' AND m.principal_id='"+info['clerk']+"'")
    again()
    for kind in ('SITE','TENANT'): expect(one('AcceptReturn',kind)).to_contain_text(w('ap.job.barred'))
    expect(job).to_contain_text(w('ap.job.barredWhy').replace('{n}','২'))
    expect(job).not_to_contain_text(w('ap.job.finished'))
    expect(job.locator('.ap-buy-send')).to_have_count(0)
    expect(one('CancelOrder','SITE')).to_contain_text(w('ap.job.has'))
    shot(page,'job-barred')
    page.close()
    page=person('clerk')
    page.goto(counter)
    expect(page.locator('.ap-desk')).to_be_visible()
    expect(page.locator('#app')).not_to_contain_text(w('ap.loading'))
    expect(page.locator('#app')).not_to_contain_text(w('ap.desk.noPlace'))
    expect(page.locator('#app')).not_to_contain_text(w('ap.denied'))
    shot(page,'job-counter')
    page.close()

    # Work that cannot be done yet says what comes first and leads there; no form stands there with nothing to choose in it (H-21.38 (1)).
    page=person('owner')
    form,card=page.locator('.ap-sheet form'),page.locator('.ap-sheet .ap-nothing')
    def visit(hub,screen,op,level=None,record=''):
        page.goto('about:blank')
        page.goto(origin+(level or '/#/o')+'/'+hub+'/'+screen+('' if level else '/'+info['tenant'])+'/f/'+op+record)
        expect(form.or_(card)).to_have_count(1)
    for at,word,first in ((('people','O09','assign_role'),'ap.none.role','register_role_key'),(('people','O09','revoke_role'),'ap.none.any',None),(('people','O10','check_scope'),'ap.none.place',None),
        (('people','O08','delegate_authority'),'ap.none.grant',None),(('shell','O11','switch_context'),'ap.none.place',None),(('devices','O12','revoke_device'),'ap.none.any',None),(('setup','O03','preview_activation'),'ap.none.profile','compose_profile'),
        (('money','O22','publish_budget'),'ap.none.approval','request_budget_approval'),(('money','O22','request_reserve_approval'),'ap.none.budget','request_budget_approval'),(('money','O22','reserve_headroom'),'ap.none.approval','request_reserve_approval'),
        (('money','O22','release_commitment'),'ap.none.any',None),(('money','O23','b04_define_fiscal_period'),'ap.none.approval','b04_request_period_approval'),(('money','O23','b04_request_chart_approval'),'ap.none.chart',None),
        (('setup','B03','pause_site','/#/b/'+business),'ap.noRecord',None),(('setup','B03','close_site','/#/b/'+business),'ap.noRecord',None),(('setup','B03','resume_site','/#/b/'+business),'ap.none.any',None)):
        visit(*at)
        expect(card.locator('[role=status]')).to_have_text(w(word))
        expect(form).to_have_count(0)
        expect(card.locator('a')).to_have_count(1 if first else 0)
        if first: assert ('/f/'+first) in card.locator('a').get_attribute('href'),(at,first)
        if at[2] in ('publish_budget','pause_site'): shot(page,'nothing-'+at[2])
    # A record that was there and is not any more: said, whatever comes first.
    visit('money','O22','publish_budget',record='/'+info['tenant'])
    expect(card.locator('[role=status]')).to_have_text(w('ap.none.gone')); expect(card.locator('a')).to_have_count(0)
    # A list that came back full may lack the very record. Nothing is said about it.
    def full(route):
        answer=route.fetch(); body=answer.json(); row=dict(kind='APPROVAL',id=info['tenant'],state='SUBMITTED',used=False,created_at='2026-12-01T00:00:00Z')
        route.fulfill(response=answer,json={**body,'rows':body['rows']+[row]*200})
    page.route('**/api/v1/workspace/treasury',full)
    visit('money','O22','publish_budget'); expect(card).to_have_count(0); expect(form.locator('.ap-list-bound').first).to_have_text(w('ap.pickerLimited'))
    page.unroute('**/api/v1/workspace/treasury',full)
    # A question: how long it waits for a yes stands there already, a day from now in Dhaka, and no part of the form is empty.
    visit('money','O22','request_budget_approval')
    waits=datetime.fromisoformat(page.locator('#ap-input-valid_until').input_value()).replace(tzinfo=timezone(timedelta(hours=6)))-datetime.now(timezone.utc)
    assert timedelta(hours=23)<waits<timedelta(hours=25),waits
    expect(page.locator('label[for=ap-input-valid_until]')).to_have_text(w('ap.askUntil')+' · '+w('ap.dhaka'))
    assert not page.locator('.ap-sheet fieldset:visible').evaluate_all('l=>l.filter(x=>x.childElementCount===1).length')
    shot(page,'ask-budget')
    # With a role there is somebody to give it to, and people are known by what they do, not by the day they came.
    visit('people','O09','register_role_key')
    form.locator('#ap-input-reviewer_role').select_option('stock_checker')
    with page.expect_response(origin+'/api/v1/workspace/register_role_key') as made: form.locator('[type=submit]').click()
    assert made.value.status==200,made.value.text()
    visit('people','O09','assign_role')
    who=[x for x in page.locator('#ap-input-principal_id option').all_inner_texts()[1:]]
    for part in ('OWNER','CLERK'): assert any(w('ap.home.who.'+part) in x for x in who),who
    shot(page,'role-people')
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
                    journey(browser,info,lambda q:psql('SET session_replication_role=replica;'+q,db='app_home'))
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
    const [{id:site}]=await admin`SELECT id FROM org.site WHERE tenant_id=${tenant} AND site_code='DEMO-1'`;
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for (const [name,who] of [['owner','owner'],['clerk','demo_clerk']]) users[name]={token:await H.token(who),subject:S(who)};
    assert.ok(P.demo_clerk);
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant,business,site,clerk:P.demo_clerk,users}));
    for await (const message of createInterface({input:process.stdin})) void message;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
