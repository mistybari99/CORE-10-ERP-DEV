// "Give someone a job" in the demo workspace, on the real server (C10-REVIEW-2, 8095768983): whatever the page lets the Owner give there, the demo's people can still be
// changed afterwards. While the clerk, the registrar or the checker holds a right of another side, the option "demo members" cannot go ON again, and a release stops on it.
// Every part is held against the server's own switch with every job: what the page gives has to pass, and what it keeps back has to be what the server refuses.
// Synthetic data only, in a throwaway PostgreSQL.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {DEMO_KEY,SEED_NUMBER,demoWorkspace} from '../ui/tests/lib-ui-money.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';
import {JOBS,jobFor,jobRights,jobSheet,jobsOf,mayHaveJob} from '../web/app-actions.js';

const PARTS={APPROVER:'demo_approver',CLERK:'demo_clerk',REGISTRAR:'registrar',CHECKER:'checker'};
// The last word on who may hold what in the demo: the block of the newest migration that puts the option ON, as a release runs it.
const NEWEST=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort().map(f=>readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'))
  .filter(q=>/^DO \$on\$/m.test(q)&&q.includes('api._switch_demo_members(t.id, true')).at(-1);
assert.ok(NEWEST,'a migration puts the option ON');
const ON=`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${NEWEST.slice(NEWEST.indexOf('DO $on$'))}\nREVOKE c10_definer FROM CURRENT_USER;`;

if (process.argv.length===2 && CONSOLE_OPS.b04_dispatch_stock) {
  test('the page that gives a job says when the server cut its list of places or people',()=>{
    const shown=rows=>{
      const words=[], place={scope_kind:'SITE',scope_id:'s',site_id:'s',business_id:'b',label:'Shop'}, ops=Object.fromEntries(['grant_authority','grant_authority_below_root'].map(x=>[x,{kind:'command',outcome:'SUPPORTED'}]));
      jobSheet({data:{staff:[],...rows,grant_places:[place,...(rows.grant_places ?? [])]},route:{},ws:{scope_id:'r'},catalog:{ops},el:()=>null,t:key=>{ words.push(key); return key; },num:String,publicName:x=>x,dhakaInstant:()=>null,
        state:{job:{site:'s'}},serverNow:()=>'2026-01-01T00:00:00Z'});
      assert.ok(words.includes('ap.job.who'));
      return words.includes('ap.pickerLimited');
    };
    const many=kind=>Array.from({length:500},()=>({scope_kind:kind,kind}));
    assert.deepEqual([shown({}),shown({grant_places:many('ENTITY')}),shown({staff:many('GRANT')})],[false,true,true]);
  });
  test('a step of the home offers one job only when that job holds every right it needs, and the person may have it',()=>{
    const R=(action_key,place_kind='SITE')=>({action_key,place_kind});
    assert.equal(jobFor([R('CommitOrder'),R('RecordCashTender')],'CLERK'),'SELLER');assert.equal(jobFor([R('CommitOrder')],'MEMBER'),'SELLER');
    assert.equal(jobFor([R('SetSalesSettings','BUSINESS')],'CLERK'),'PRICES');assert.equal(jobFor([R('DispatchStock')],'MEMBER'),'SENDER');
    assert.equal(jobFor([R('CommitOrder')],'REGISTRAR'),null,'kept back in the demo');assert.equal(jobFor([R('DispatchStock')],'CLERK'),null);
    assert.equal(jobFor([R('CommitOrder'),R('AuthorizePurchase')],'CLERK'),null,'one right would still be missing');assert.equal(jobFor([R('CommitOrder','BUSINESS')],'CLERK'),null,'another place');
    assert.equal(jobFor([R('OpenEvidenceIntent')],'MEMBER'),null,'several jobs hold it');assert.equal(jobFor([],'MEMBER'),null);
  });
  test('a job given on the page never stops the next change of the demo members, on the real server',()=>{
    execFileSync('python3',['-c',String.raw`
import json,os,shutil,subprocess,sys,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
sys.path.insert(0,'ui/tests')
import run_pg
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
def w(key,**k):
    text=words[key]['BN']
    for a,b in k.items(): text=text.replace('{'+a+'}',b)
    return text

def journey(browser,info,again):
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
    options=lambda job:job.locator('#job-kind option').evaluate_all("x=>x.filter(o=>o.value).map(o=>[o.value,o.disabled,o.textContent])")
    page=person('owner')
    page.goto(origin+'/#/b/'+business+'/s/'+info['site']+'/people/S05/f/grant_authority_below_root')
    job=page.locator('.ap-job')
    given=[]
    page.on('request',lambda r:given.append((r.post_data_json['input']['subject_id'],r.post_data_json['input']['action_key'])) if '/grant_authority' in r.url else None)
    # From a step of the home: the server's own answer, with one step put in its place that asks for rights of the clerk; everything after the press is the real server.
    site=next(x for x in info['places'] if x['scope_kind']=='SITE' and x['site_id']==info['site'])['scope_id']
    def ask(route):
        reply=route.fetch(); home=reply.json()
        home['steps'][-1]=dict(no=len(home['steps']),key=home['steps'][-1]['key'],state='YOURS',task='GIVE_RIGHT',op='grant_authority_below_root',then='commit_order',waits_on=[],
            give=dict(to='CLERK',to_id=info['people']['CLERK'],rights=[dict(action_key=a,place_id=site,place_kind='SITE') for a in ('CommitOrder','RecordCashTender')]))
        route.fulfill(response=reply,json=home)
    owner=person('owner')
    owner.route('**/api/v1/workspace/business_home*',ask)
    owner.goto(origin+'/#/b/'+business)
    step=owner.locator('.ap-path li').last
    expect(step.get_by_role('button')).to_have_count(2)
    expect(step).not_to_contain_text(w('ap.home.giveMany').split('}')[1])      # one press gives them all
    shot(owner,'home-job')
    step.get_by_role('button',name=w('ap.home.giveJob',job=w('ap.job.SELLER')),exact=True).click()
    sheet=owner.locator('.ap-job')
    expect(owner.locator('.ap-title')).to_have_text(w('ap.job.title'))
    expect(sheet.locator('#job-who')).to_have_value(info['people']['CLERK'])
    expect(sheet.locator('#job-kind')).to_have_value('SELLER')
    if sheet.locator('#job-site').count(): expect(sheet.locator('#job-site')).to_have_value(site)
    # What the clerk has from the option already is known before anything is pressed.
    expect(sheet.locator('[data-right]')).to_have_count(16)
    expect(sheet.locator('.ap-buy-send')).to_be_visible()
    had=sheet.locator('.ap-chip').count()
    assert had>0,sheet.inner_text()
    assert not owner.locator('.ap-sheet form').count(),'the form for one right is not beside it'
    shot(owner,'home-job-sheet')
    sheet.locator('.ap-buy-send').click()
    expect(sheet).to_contain_text(w('ap.job.finished'),timeout=60000)
    # Back is the home it was opened from, read again.
    sheet.get_by_role('button',name=w('ap.open.home'),exact=True).click()
    expect(owner.locator('.ap-path')).to_be_visible(); assert owner.url.endswith('/#/b/'+business),owner.url
    owner.close()
    # This tab read the list of the people before that.
    page.reload()
    for part in ('CLERK','REGISTRAR','CHECKER'):
        who=info['people'][part]
        for kind in info['may'][part]:
            page.get_by_role('button',name=w('ap.job.open'),exact=True).click()
            job.locator('#job-who').select_option(who)
            seen=options(job)
            assert [k for k,no,_ in seen if not no]==info['may'][part] and len(seen)==len(info['jobs']),(part,seen)
            closed=[(k,said) for k,no,said in seen if no]
            assert all(said.endswith(w('ap.job.notDemo')) for _,said in closed),closed
            for k,_ in closed: expect(job.locator('.ap-job-closed')).to_contain_text(w('ap.job.'+k))
            if kind==info['may'][part][0]: shot(page,'job-part-'+part.lower())
            job.locator('#job-kind').select_option(kind)
            if (part,kind)==('CLERK','SELLER'):
                # Given from the step of the home already: at that shop nothing is left to press.
                expect(job).to_contain_text(w('ap.job.finished'),timeout=60000)
                expect(job.locator('.ap-buy-send')).to_have_count(0)
            else: job.locator('.ap-buy-send').click()
            expect(job).to_contain_text(w('ap.job.finished'),timeout=60000)
            job.get_by_role('button',name=w('ap.back'),exact=True).click()
    # The job first and the person after it: a job that is not for the second person is taken off, and there is nothing to press.
    page.get_by_role('button',name=w('ap.job.open'),exact=True).click()
    job.locator('#job-kind').select_option('SENDER')
    assert not any(no for _,no,_ in options(job)),options(job)
    before=len(given)
    for part in ('CLERK','REGISTRAR','CHECKER'):
        job.locator('#job-who').select_option(info['people'][part])
        expect(job.locator('#job-kind')).to_have_value('')
        expect(job.locator('.ap-job-closed')).to_be_visible()
        expect(job.locator('.ap-buy-send')).to_have_count(0)
        expect(job.locator('[data-right]')).to_have_count(0)
    assert len(given)==before,given[before:]
    # The next change of the demo's people goes through with everything that was given here.
    assert {x[0] for x in given}=={info['people'][k] for k in ('CLERK','REGISTRAR','CHECKER')},given
    again()
    # Who sets the prices may not add a customer. The page of the sales rules says whom to ask; the Owner gets the form for it from the same page (C10-REVIEW-2, 8096615799).
    rules=origin+'/#/b/'+business+'/sales/B32/f/set_sales_settings'
    clerk=person('registrar')
    clerk.goto(rules)
    expect(clerk.locator('.ap-desk')).to_contain_text(w('ap.sale.askCustomer'))
    expect(clerk.locator('.ap-desk a')).to_have_count(0)
    shot(clerk,'rules-ask')
    page.goto(rules)
    expect(page.locator('.ap-desk')).to_contain_text(w('ap.sale.noCustomer'))
    shot(page,'rules-add')
    page.get_by_role('link',name=w('ap.sale.addCustomer'),exact=True).click()
    page.locator('#ap-input-party_name').fill('খুচরা খদ্দের (কাল্পনিক)')
    page.locator('#ap-input-role_key').select_option('customer')
    page.get_by_role('button',name=w('ap.check'),exact=True).click()
    expect(page.locator('#app')).to_contain_text(w('ap.home.state.DONE'))
    clerk.get_by_role('button',name=w('ap.again'),exact=True).click()
    expect(clerk.locator('#walkIn')).to_contain_text('খুচরা খদ্দের')
    clerk.close()
    # Rights that no one job holds, at three kinds of place: the server's names are given, each at its own place, and nothing else.
    b=next(x for x in info['places'] if x['scope_kind']=='BUSINESS')['scope_id']
    owner=person('owner'); wanted=[('ConfirmReceipt',site,'SITE'),('RegisterParty',next(x for x in info['places'] if x['scope_kind']=='TENANT')['scope_id'],'TENANT'),('SetBusinessItemProfile',b,'BUSINESS')]; calls=[]
    def several(route):
        reply=route.fetch(); home=reply.json()
        home['steps'][-1]=dict(no=len(home['steps']),key=home['steps'][-1]['key'],state='YOURS',task='GIVE_RIGHT',op='grant_authority_below_root',then='commit_order',waits_on=[],
            give=dict(to='REGISTRAR',to_id=info['people']['REGISTRAR'],rights=[dict(action_key=a,place_id=p,place_kind=k,place_label='শাখা ১' if k=='SITE' else None) for a,p,k in wanted]))
        route.fulfill(response=reply,json=home)
    owner.route('**/api/v1/workspace/business_home*',several)
    # The third right is refused once by a broken line: what was given stays, and the rest goes on.
    owner.on('request',lambda r:calls.append(r.post_data_json['input']) if '/grant_authority' in r.url else None)
    cut=[]
    owner.route('**/api/v1/workspace/grant_authority*',lambda route:(cut.append(1),route.abort()) if route.request.post_data_json['input']['action_key']=='SetBusinessItemProfile' and not cut else route.continue_())
    owner.goto(origin+'/#/b/'+business); step=owner.locator('.ap-path li').last
    step.get_by_role('button',name=w('ap.home.giveAll',n='৩'),exact=True).click(); sheet=owner.locator('.ap-job')
    expect(sheet.locator('[data-right]')).to_have_count(3); expect(sheet.locator('[data-right]').first).to_contain_text('শাখা ১'); expect(sheet.locator('[data-right]').nth(1)).to_contain_text(w('ap.job.company'))
    expect(sheet.locator('.ap-chip')).to_have_count(0); sheet.locator('.ap-buy-send').click(); expect(sheet.locator('[role=alert]')).to_be_visible(timeout=60000); expect(sheet.locator('.ap-chip')).to_have_count(2)
    sheet.locator('.ap-buy-send').click(); expect(sheet).to_contain_text(w('ap.job.finished'),timeout=60000)
    assert calls[-1]==calls[-2] and [(x['action_key'],x.get('place_id')) for x in calls[:-1]]==[(a,None if k=='TENANT' else p) for a,p,k in wanted],calls
    # Opened once more, the page knows that all three are held.
    sheet.locator('.ap-buy-send').click(); step.get_by_role('button',name=w('ap.home.giveAll',n='৩'),exact=True).click(); expect(sheet).to_contain_text(w('ap.job.finished')); expect(sheet.locator('.ap-chip')).to_have_count(3); owner.close()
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
        with subprocess.Popen(['node','tests/app-demo-jobs-live.test.mjs',str(sock),'app_home'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
            try:
                info=json.loads(server.stdout.readline())
                with sync_playwright() as engine:
                    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
                    journey(browser,info,lambda:psql(info['on'],db='app_home'))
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
    const people=Object.fromEntries(Object.entries(PARTS).map(([part,who])=>[part,P[who]]));
    // The table of the page against the server's switch, one part and one job at a time; nothing of it stays.
    const [{id:root}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${tenant} AND scope_kind='TENANT'`;
    const data={staff:(await admin`SELECT action_key,state FROM iam.grantable_action`).map(x=>({...x,kind:'ACTION'})),
      grant_places:(await admin`SELECT id scope_id,scope_kind,business_id,site_id FROM iam.scope_registry WHERE tenant_id=${tenant}`).map(x=>({...x}))};
    const shop=data.grant_places.find(x=>x.scope_kind==='SITE'&&x.site_id===site),jobs=jobsOf(data);
    shop.business_id=business;
    assert.deepEqual(jobs,Object.keys(JOBS),'the server can give every job');
    for (const [part,who] of Object.entries(people)) for (const kind of jobs) {
      const rights=jobRights(kind,shop,data,root);assert.ok(rights.length);
      let stopped='';
      await admin.begin(async tx=>{
        await tx`SET LOCAL session_replication_role=replica`;
        for (const x of rights) await tx`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,valid_to,effect)
          SELECT gen_random_uuid(),m.tenant_id,1,now(),now(),m.id,${x.action_key},${x.place_id},now(),now()+interval '1 year','ALLOW' FROM iam.membership m WHERE m.tenant_id=${tenant} AND m.principal_id=${who}`;
        await tx`SET LOCAL session_replication_role=origin`;
        await tx.unsafe(ON);
        throw new Error('undone');
      }).catch(e=>{ if (e.message!=='undone') stopped=e.message; });
      if (mayHaveJob(part,kind)) assert.equal(stopped,'',`${part} ${kind}`); else assert.match(stopped,/^HELD: DEMO_MEMBERS_BOTH_SIDES/,`${part} ${kind}`);
    }
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for (const [name,who] of [['owner','owner'],['registrar','registrar']]) users[name]={token:await H.token(who),subject:S(who)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant,business,site,people,jobs,may:Object.fromEntries(Object.keys(PARTS).map(p=>[p,jobs.filter(k=>mayHaveJob(p,k))])),on:ON,users,places:data.grant_places}));
    for await (const message of createInterface({input:process.stdin})) void message;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
