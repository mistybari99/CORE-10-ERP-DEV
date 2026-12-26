// A chart of accounts on the real screens (Center K-189 (2), K-196): a signed browser, the real server and a throwaway synthetic PostgreSQL.
// A workspace without any account writes its first list, another person reads and agrees to it on the page, it starts, the books of the company take it, and later one account more
// comes in the same way. Nobody types a code, a hash or a version. It runs where the server has the read of the charts.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures,ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';

if (process.argv.length===2 && CONSOLE_OPS.charts) {
  test('The first accounts and one more come into the books, each list read by another person first',()=>{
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
    origin,company=info['origin'],info['origin']+'/#/o/money/O23/'+info['tenant']+'/f/'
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

    bn=lambda text:text.translate(str.maketrans('0123456789','০১২৩৪৫৬৭৮৯'))
    def agree(name,see,fresh):
        # The reviewer opens the request, reads every account, and decides on the page.
        page=person('rev1')
        page.goto(origin+'/#/o/approvals/O06')
        page.locator('.ap-review a[href*="/review_subject/"]').first.click()
        paper=page.locator('.ap-subject')
        expect(rows(paper)).to_have_count(see)
        expect(paper.locator('.ap-chip')).to_have_count(fresh)
        expect(paper).not_to_contain_text(w('ap.desk.noPaper'))
        expect(paper.locator('[role=note]')).to_have_count(0)
        # What the new account is for, where the server gives the words that came with the list.
        if fresh: expect(paper).to_contain_text('দোকান ভাড়া' if info['said'] else w('ap.chart.unsaid'))
        shot(page,'chart-'+name)
        page.locator('.ap-review-actions a[href*="/review_approve/"]').click()
        page.locator('#ap-input-reason').first.fill('Synthetic: read and agreed')
        page.locator('.ap-form button[type=submit]').click()
        says(page,w('ws.value.APPROVED'))
        page.close()

    page=person('keeper')
    page.goto(company+'charts')
    says(page,w('ap.chart.first'))
    page.locator('#kind-0').select_option('ASSET')
    expect(page.locator('#number-0')).to_have_value('১০০০')
    tap(page,'ap.chart.more')
    page.locator('#kind-1').select_option('INCOME')
    page.locator('#purpose-0').fill('হাতে নগদ')
    page.locator('#purpose-1').fill('বিক্রি')
    shot(page,'chart-first')
    tap(page,'ap.desk.ask')
    says(page,w('ap.desk.waitingWhy'))
    agree('subject-first',2,0)
    tap(page,'ap.desk.checkApproval')
    says(page,w('ap.desk.approved'))
    shot(page,'chart-approved')
    tap(page,'ap.chart.startNow')
    says(page,w('ap.chart.saved').split('{time}')[0])
    assert tell('current 1')=='done'
    # The company's books take the list: asked on the same page, read again by the reviewer, and used.
    def publish(name,see,fresh):
        tap(page,'ap.again')
        page.locator('.ap-desk .ap-card .ap-report-row button').click()
        page.locator('#reason').fill('Synthetic: the accounts of the bakery')
        shot(page,'chart-give-'+name)
        tap(page,'ap.desk.ask')
        says(page,w('ap.desk.waitingWhy'))
        agree('subject-books-'+name,see,fresh)
        tap(page,'ap.desk.checkApproval')
        tap(page,'ap.chart.takeNow')
        says(page,w('ap.chart.taken'))
        says(page,w('ap.chart.nameNext'))
        shot(page,'chart-taken-'+name)
    publish('first',2,0)
    assert tell('accounts')==['1000','4000']

    # Later the bakery needs one account for its costs.
    tap(page,'ap.back')
    tap(page,'ap.chart.add')
    page.locator('#kind-0').select_option('EXPENSE')
    expect(page.locator('#number-0')).to_have_value('৫০০০')
    page.locator('#purpose-0').fill('দোকান ভাড়া')
    page.locator('#number-0').fill('4000')
    tap(page,'ap.desk.ask')
    says(page,w('ap.chart.twice').replace('{n}',bn('4000')))
    page.locator('#number-0').fill('5100')
    tap(page,'ap.desk.ask')
    says(page,w('ap.desk.waitingWhy'))
    agree('subject-more',3,1)
    tap(page,'ap.desk.checkApproval')
    tap(page,'ap.chart.startNow')
    says(page,w('ap.chart.saved').split('{time}')[0])
    shot(page,'chart-started')
    assert tell('current 2')=='done'
    publish('more',3,1)
    assert tell('accounts')==['1000','4000','5100']
    # The new account is there to be named and chosen.
    page.goto(company+'account_names')
    expect(row(page,bn('5100'))).to_contain_text(w('ws.value.EXPENSE'))
    page.close()
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-chart-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_chart_live')
        psql(run_pg.migration_sql(Path('migrations')),db='app_chart_live')
        with subprocess.Popen(['node','tests/app-chart-live.test.mjs',str(sock),'app_chart_live'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
  const members=['maker','keeper',...ROUTE_MEMBERS];
  const H=await uiHarness('cl',[...members,'outsider'],{socketDir,database});
  const {admin,w,trust,S}=H;
  try {
    const {A}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);      // no approval setting is made: a change of an account goes by the default route, one other person
    const entity=await fixture.entity();
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID();
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    for (const x of ['OpenEvidenceIntent','RegisterRuleDefinitionEvidence','RegisterRuleDefinition','PublishChartOfAccounts','ConfigureLocation']) await A.grant('keeper',x);
    await grantAt('keeper','SetAccountName',leaf);await grantAt('keeper','SwitchContext',leaf);
    await A.grant('rev1','ReviewAction');
    const tasks={
      // the list that was started is in force
      current:async n=>{ for (let i=0;i<60;i++) {
        const [x]=await admin`SELECT count(*)::int AS n FROM pol.registered_definition WHERE tenant_id=${A.T} AND family_key='account_definition_ref' AND effective_from<=clock_timestamp()`;
        if (x.n===Number(n)) return 'done';
        await new Promise(r=>setTimeout(r,1000)); } throw Error('not in force'); },
      accounts:async()=>(await admin`SELECT account_code AS c FROM fin.account WHERE tenant_id=${A.T} AND entity_id=${entity} ORDER BY 1`).map(x=>x.c)};
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const [{said}]=await admin`SELECT coalesce(bool_or('source_description'=ANY(p.proargnames)),false) AS said FROM pg_proc p WHERE p.oid=to_regprocedure('api.chart_definitions(text,uuid,uuid,uuid)')`;
    const users={};
    for (const who of ['keeper','rev1']) users[who]={token:await H.token(who),subject:S(who)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,users,said}));
    for await (const message of createInterface({input:process.stdin})) {
      const [task,who]=message.split(' ');
      console.log(JSON.stringify(await tasks[task](who)));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
