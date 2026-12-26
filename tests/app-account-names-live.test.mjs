// The names of accounts and an approval that no longer counts, on the real screens (Center K-191, K-195 (5), C-325): a signed browser, the real server and a
// throwaway synthetic PostgreSQL. One person gives an account its name in O23, and another sees it beside the number where accounts are chosen. That person asks to change an
// account; who approved loses the right to approve, the page says to ask again, and the change is made with another approval.
// Every press is made on the page; only the reviewers answer through the route. It runs where the server has the read of the names.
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

if (process.argv.length===2 && CONSOLE_OPS.account_names) {
  test('An account gets its name and is chosen by it, and a change is asked again when its approval no longer counts',()=>{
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

    # The list says which accounts have no name. A name is given in Bangla and in English; the third language takes the English one.
    page=person('namer')
    page.goto(company+'account_names')
    expect(row(page,'১৩০০')).to_contain_text(w('ap.name.none'))
    expect(row(page,'১৩০০')).to_contain_text(w('ap.role.INVENTORY'))
    expect(row(page,'১৩১০')).to_contain_text(w('ap.name.unused'))
    shot(page,'names')
    row(page,'১৩০০').get_by_role('button').click()
    page.locator('#nameBN').fill('গুদামের মাল')
    tap(page,'ap.desk.save')
    expect(page.get_by_role('alert').filter(has_text=re.compile('.'))).to_contain_text(w('ap.name.both'))
    page.locator('#nameEN').fill('Stock in store')
    shot(page,'name-give')
    tap(page,'ap.desk.save')
    says(page,w('ap.name.saved'))
    expect(row(page,'১৩০০')).to_contain_text('গুদামের মাল')
    # Two accounts cannot have one name: which is which would be lost.
    row(page,'১৩১০').get_by_role('button').click()
    page.locator('#nameBN').fill('গুদামের মাল')
    page.locator('#nameEN').fill('Another')
    tap(page,'ap.desk.save')
    says(page,w('ap.no.nameUsed'))
    page.locator('#nameBN').fill('দোকানের মাল')
    tap(page,'ap.desk.save')
    says(page,w('ap.name.saved'))
    # A better name later: the one before stays to be read.
    row(page,'১৩০০').get_by_role('button').click()
    page.locator('#nameBN').fill('বড় গুদামের মাল')
    tap(page,'ap.desk.save')
    says(page,w('ap.name.saved'))
    row(page,'১৩০০').get_by_role('button').click()
    says(page,w('ap.name.before'))
    expect(rows(page).filter(has_text='গুদামের মাল')).to_have_count(1)
    page.close()

    # Whoever chooses an account reads the name beside the number, also in English.
    page=person('owner')
    page.goto(company+'set_account_role')
    role=w('ap.role.INVENTORY')
    expect(row(page,role)).to_contain_text('বড় গুদামের মাল')
    row(page,role).get_by_role('button').click()
    says(page,w('ap.desk.changeWhy'))
    expect(page.locator('#account')).to_contain_text('দোকানের মাল')
    def ask(reason):
        page.locator('#account').select_option(info['other'])
        page.locator('#reason').fill(reason)
        tap(page,'ap.desk.ask')
        says(page,w('ap.desk.waitingWhy'))
        says(page,'দোকানের মাল')
    def look():
        tap(page,'ap.again')
        says(page,role)
    ask('Synthetic: goods stand in the shop')
    assert tell('approve rev1')=='done'
    look()
    says(page,w('ap.desk.approved'))
    expect(page.get_by_role('button',name=w('ap.desk.changeNow'),exact=True)).to_have_count(1)
    # Who approved may not approve any more: the page does not offer what the server refuses, says why, and asks again.
    assert tell('bar rev1')=='done'
    look()
    says(page,w('ap.desk.askAgain'))
    expect(page.get_by_role('button',name=w('ap.desk.changeNow'),exact=True)).to_have_count(0)
    shot(page,'role-ask-again')
    ask('Synthetic: asked again')
    assert tell('approve rev2')=='done'
    look()
    says(page,w('ap.desk.approved'))
    tap(page,'ap.desk.changeNow')
    says(page,w('ap.desk.rolesLead'))
    expect(row(page,role)).to_contain_text('বড় গুদামের মাল')
    expect(row(page,role)).to_contain_text('দোকানের মাল')          # from tomorrow
    shot(page,'roles-named')
    page.close()
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-named-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_named')
        psql(run_pg.migration_sql(Path('migrations')),db='app_named')
        with subprocess.Popen(['node','tests/app-account-names-live.test.mjs',str(sock),'app_named'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
  const members=['maker','owner','namer',...ROUTE_MEMBERS];
  const H=await uiHarness('nl',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,trust,S}=H;
  try {
    const {A}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);      // no approval setting is made: a change of an account goes by the default route, one other person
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
    // A business of the company: from the read of train 10 on (207) whoever holds a right in it finds the company in the list. Until then only who may open a place does;
    // remove the last line then.
    const bakery=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-receipt',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-receipt',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${bakery},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-names')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${bakery},${entity},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},'BUSINESS',${entity},${bakery},'2025-01-01T00:00:00Z',NULL)`;});
    if (!CONSOLE_OPS.opening_sheet) for (const who of ['owner','namer']) await A.grant(who,'ConfigureLocation');
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1300','ASSET'],['1310','ASSET'],['2100','LIABILITY']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await A.grant('owner','SetAccountRole');await grantAt('owner','SetAccountRole',leaf);await grantAt('namer','SetAccountName',leaf);
    for(const who of ['owner','namer'])await grantAt(who,'SwitchContext',leaf);
    for(const who of ['rev1','rev2'])await A.grant(who,'ReviewAction');
    await done('owner','set_account_role',{entity_id:entity,role_key:'INVENTORY',account_id:account['1300'],expected_revision:0,effective_from:now(-2000)},leaf);
    const tasks={
      approve:async who=>{
        const {body}=await call(who,'reviews',{},A.R),r=body.rows.find(x=>x.action_key==='SetAccountRole');
        assert.ok(r,who+' sees the request '+JSON.stringify(body.rows));
        const answer=await call(who,'review_approve',{request_id:r.request_id??r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
          route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R,{idempotency_key:key('review')});
        assert.equal(answer.status,200,JSON.stringify(answer.body));
      },
      // FIXTURE: the right to approve is ended by hand
      bar:who=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
        await tx`UPDATE iam.authority_grant SET revoked_at=now() WHERE tenant_id=${A.T} AND membership_id=${A.m[who]} AND action_key='ReviewAction'`;})};
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for (const who of ['owner','namer']) users[who]={token:await H.token(who),subject:S(who)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,other:account['1310'],users}));
    for await (const message of createInterface({input:process.stdin})) {
      const [task,who]=message.split(' ');
      await tasks[task](who);
      console.log(JSON.stringify('done'));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
