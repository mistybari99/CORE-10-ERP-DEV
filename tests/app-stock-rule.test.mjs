// The rule by which stock gets its price (Center K-159 (1), K-160, K-177 (2)): the page 'method_definitions' under B12 and O23.
// Every step is pressed on the real page against the real server and a throwaway synthetic PostgreSQL, by the person whose step it is.
// Two of them hold no right in the company at all. Harness, not product: the platform root with its two grants, and the release row.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {syntheticRoot,platformGrant} from './lib-synthetic-root.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {deskMenu,deskOps,deskReady,stepOps} from '../web/app-actions.js';
import {RULE_STEPS,ruleStep} from '../web/app-buying.js';
import {MENU,taskOps} from '../web/app-main.js';

const COMMANDS=['record_release_evidence','review_capability_registration','register_capability','request_method_definition','register_method_definition'];
if (process.argv.length===2) {
  test('The step of now is the first thing missing, and nothing that has ended still counts',()=>{
    const now=Date.parse('2026-12-25T10:00:00Z'),soon='2026-12-25T11:00:00Z',past='2026-12-25T09:00:00Z';
    const schema=state=>({kind:'SCHEMA',version_key:'ApproveOpening/2',state}),paper={kind:'PAPER',id:'p',version_key:'ApproveOpening/2',state:'READY',intent_id:'i',valid_to:soon};
    const proof={kind:'PROOF',id:'e',digest:'d'},yes={kind:'REVIEW',digest:'d',state:'APPROVE',valid_to:soon},no={...yes,state:'REJECT'};
    const request={kind:'REQUEST',id:'r',version_key:'ApproveOpening/2',state:'SUBMITTED',intent_id:'i',valid_to:soon},approved={...request,state:'APPROVED',approval_id:'a'};
    const at=(...rows)=>ruleStep(rows,now).step,none=schema('NONE'),listed=schema('RECONCILED');
    assert.deepEqual(RULE_STEPS,['paper','proof','check','list','ask','answer','start']);
    assert.equal(at(none),'paper');
    assert.equal(at(none,{...paper,valid_to:past}),'paper','a paper that has ended');
    assert.equal(at(none,{...paper,state:'EXPIRED'}),'paper');
    assert.equal(at(none,{...paper,version_key:'ApproveOpening/1'}),'paper','a paper of an earlier version');
    assert.equal(at(none,paper),'proof');
    assert.equal(at(none,paper,proof),'check');
    assert.equal(at(none,paper,proof,{...yes,digest:'other'}),'check','an answer about another result');
    assert.equal(at(none,paper,proof,no,yes),'check','the newest answer counts');
    assert.equal(at(none,paper,proof,{...yes,valid_to:past}),'check','a yes that has ended');
    assert.equal(at(none,paper,proof,yes),'list');
    assert.equal(at(listed,paper),'ask');
    assert.equal(at(listed),'paper','the list stays, the paper is written again');
    assert.equal(at(listed,paper,request),'answer');
    assert.equal(at(listed,paper,{...request,state:'REJECTED'}),'ask');
    assert.equal(at(listed,paper,{...request,valid_to:past}),'ask');
    assert.equal(at(listed,{...paper,valid_to:past},approved),'paper','a request falls with its paper');
    assert.equal(at(listed,paper,approved),'start');
    assert.equal(at(listed,{...paper,valid_to:past},{...paper,id:'p2',intent_id:'j'},approved),'ask','an approval for an older paper does not start the newer one');
    assert.equal(at(schema('DRIFT'),paper),'drift');
    for (const state of ['IN_FORCE','FUTURE']) assert.equal(at(listed,{kind:'DEFINITION',state}),null,state);
    assert.equal(at(listed,{kind:'DEFINITION',state:'ENDED'}),'paper');
    assert.throws(()=>at(),'no list, no step');
    assert.throws(()=>at(schema('SOMETHING_NEW')));
  });
  test('The page is one task under the opening stock and the books, and its steps are not tasks of their own',()=>{
    const catalog={ops:{method_definitions:{kind:'read',outcome:'SUPPORTED'},...Object.fromEntries(COMMANDS.map(op=>[op,{kind:'command',action:'X',outcome:'SUPPORTED'}]))}};
    assert.deepEqual(deskMenu.method,['B12','O23']);
    for (const id of deskMenu.method) {
      const tasks=taskOps(catalog,MENU.find(x=>x.id===id));
      assert.ok(tasks.includes('method_definitions'),id);
      for (const op of COMMANDS) { assert.ok(!tasks.includes(op),op); assert.ok(stepOps.includes(op) && deskOps[op]==='method',op); }
    }
    assert.equal(deskReady({ops:{}},'register_capability'),false);
    assert.equal(deskReady(catalog,'register_capability'),true);
  });
  test('The rule goes from its paper to being in force on the page, each step by its own person',()=>{
    execFileSync('python3',['-c',String.raw`
import json,os,re,subprocess,sys,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
sys.path.insert(0,'ui/tests')
import run_pg
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
w=lambda key,lang='BN':words[key][lang]

def journey(browser,info,server):
    origin,tenant=info['origin'],info['tenant']
    errors=[]
    def tell(message):
        server.stdin.write(message+'\n')
        server.stdin.flush()
        return json.loads(server.stdout.readline())
    def person(role,lang='BN'):
        user=info['users'][role]
        session=json.dumps(dict(access_token=user['token'],token_type='bearer',expires_in=3600,expires_at=4102444800,refresh_token='synthetic-not-used',
            user=dict(id=user['subject'],aud='authenticated',app_metadata={},user_metadata={},is_anonymous=False)))
        page=browser.new_page(locale='en-US',viewport=dict(width=390,height=844),reduced_motion='reduce')
        page.set_default_timeout(15000)
        page.on('pageerror',lambda e:errors.append(role+': '+str(e)))
        page.add_init_script(f"localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session)})")
        page.add_init_script(f"localStorage.setItem('core10.language', '{lang}')")
        # Found from the menu of the company's books: nobody types an address.
        page.goto(origin+'/#/o/money/O23')
        more=page.locator('#app details.ap-extra').filter(has=page.locator('a[href$="/method_definitions"]'))
        expect(more).to_have_count(1)
        more.locator('summary').first.click()
        page.get_by_role('link',name=re.compile(re.escape(w('ap.read.method_definitions',lang)))).first.click()
        expect(page.locator('.ap-desk')).to_contain_text(w('ap.method.average',lang))
        assert page.evaluate('location.hash')=='#/o/money/O23/'+tenant+'/f/method_definitions'
        return page
    main=lambda page:page.locator('.ap-desk')
    says=lambda page,key,lang='BN':expect(main(page)).to_contain_text(w(key,lang).split('{')[0])
    tap=lambda page,key:page.get_by_role('button',name=w(key),exact=True).click()
    STEPS=['paper','proof','check','list','ask','answer','start']
    def at(page,step,done,lang='BN'):
        now=page.locator('.ap-desk li[aria-current=step]')
        expect(now).to_contain_text(w('ap.method.'+step,lang))
        expect(now).to_contain_text(w('ap.method.now',lang))
        rows=page.locator('.ap-desk ol li').all_inner_texts()
        assert [s for s,x in zip(STEPS,rows) if w('ap.method.done',lang) in x]==done,rows
    def look(page,name):
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(name,width)
            small=page.evaluate("[...document.querySelectorAll('.ap-desk button,.ap-desk a')].filter(e=>e.offsetHeight<44).map(e=>e.innerText)")
            assert not small,(name,width,small)
            if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'rule-{name}-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))
        text=page.inner_text('#app')
        assert not re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-|[0-9a-f]{40}|UTC|undefined|NaN|\[object|ap\.|ws\.|MOVING_AVERAGE|ApproveOpening',text),text
    def every_language(role,step,done):
        for lang in ('EN','ENG_BNG'):
            page=person(role,lang)
            at(page,step,done,lang)
            look(page,step+'-'+lang)
            page.close()

    clerk=person('clerk')
    at(clerk,'paper',[])
    every_language('clerk','paper',[])
    look(clerk,'paper')
    # A person of the company without the right sees whose turn it is, and no button that will be refused.
    only=person('asker')
    says(only,'ap.method.notYours')
    expect(only.get_by_role('button',name=w('ap.method.paperNow'),exact=True)).to_have_count(0)
    # The answer to the paper is lost after the server filed it: the same press again files nothing twice.
    def lose(route):
        route.fetch()
        route.abort()
    clerk.route('**/register_rule_definition_evidence',lose)
    tap(clerk,'ap.method.paperNow')
    says(clerk,'ap.desk.unknown')
    clerk.unroute('**/register_rule_definition_evidence')
    tap(clerk,'ap.method.paperNow')
    at(clerk,'proof',['paper'])
    # No release record yet: nothing to say yes to.
    says(clerk,'ap.method.noRelease')
    expect(clerk.get_by_role('button',name=w('ap.method.proofNow'),exact=True)).to_have_count(0)
    tell('release')
    tap(clerk,'ap.again')
    assert tell('count papers')==1

    expect(main(clerk)).to_contain_text('rule-test')
    look(clerk,'proof')
    tap(clerk,'ap.method.proofNow')
    says(clerk,'ap.method.seenFirst')
    clerk.locator('.ap-desk input[type=checkbox]').check()
    tap(clerk,'ap.method.proofNow')
    at(clerk,'check',['paper','proof'])

    # The two people of the software side hold no right in the company, and find the page all the same.
    checker,registrar=person('checker'),person('registrar')
    at(registrar,'check',['paper','proof'])
    registrar.locator('#reason').fill('Synthetic: not mine')
    tap(registrar,'ap.method.yes')
    says(registrar,'ap.method.notYours')
    at(registrar,'check',['paper','proof'])
    tap(checker,'ap.method.yes')
    says(checker,'ap.method.why')
    checker.locator('#reason').fill('Synthetic: a result is missing')
    look(checker,'check')
    tap(checker,'ap.method.no')
    says(checker,'ap.method.saidNo')
    at(checker,'check',['paper','proof'])
    expect(checker.locator('#reason')).to_have_value('')
    checker.locator('#reason').fill('Synthetic: compared, right')
    tap(checker,'ap.method.yes')
    at(checker,'list',['paper','proof','check'])
    tap(checker,'ap.method.listNow')
    says(checker,'ap.method.notYours')

    tap(registrar,'ap.again')
    at(registrar,'list',['paper','proof','check'])
    look(registrar,'list')
    tap(registrar,'ap.method.listNow')
    at(registrar,'ask',['paper','proof','check','list'])
    says(registrar,'ap.method.notYours')

    # The paper runs out before anyone asks: it is written again, and the list keeps the rest.
    tell('end papers')
    tap(clerk,'ap.again')
    at(clerk,'paper',['proof','check','list'])
    tap(clerk,'ap.method.paperNow')
    at(clerk,'ask',['paper','proof','check','list'])
    says(clerk,'ap.method.notYours')

    tap(only,'ap.again')
    at(only,'ask',['paper','proof','check','list'])
    look(only,'ask')
    only.locator('#until').fill('2020-01-01T10:00')
    tap(only,'ap.desk.ask')
    says(only,'ap.desk.untilRule')
    only.locator('#until').fill('2035-01-01T10:00')
    tap(only,'ap.desk.ask')
    at(only,'answer',['paper','proof','check','list','ask'])
    look(only,'answer')
    expect(only.locator('.ap-desk a[href$="/approvals/O07"]')).to_be_visible()
    tap(clerk,'ap.again')
    at(clerk,'answer',['paper','proof','check','list','ask'])
    expect(clerk.locator('.ap-desk a[href$="/approvals/O07"]')).to_have_count(0)      # another person's request

    tell('approve')
    # Only the person who asked can start it.
    other=person('second')
    at(other,'start',['paper','proof','check','list','ask','answer'])
    says(other,'ap.desk.askerFinishes')
    expect(other.get_by_role('button',name=w('ap.method.startNow'),exact=True)).to_have_count(0)
    tap(only,'ap.again')
    at(only,'start',['paper','proof','check','list','ask','answer'])
    look(only,'start')
    tap(only,'ap.method.startNow')
    says(only,'ap.method.future')
    look(only,'future')
    expect(only.locator('.ap-desk ol')).to_have_count(0)
    tell('wait')
    tap(only,'ap.again')
    says(only,'ap.method.inForce')
    says(only,'ap.method.openingAfter')
    look(only,'inforce')

    # Where recipes are kept, their rule goes the same way (K-209 (4)), and after it the rule of goods that become other goods (C-038). The page opens at the first rule that is not in
    # force, and each keeps its own papers.
    for rule in info['more']:
        lead=lambda page:expect(page.locator('#which')).to_have_value(rule)
        page=person('clerk')
        lead(page)
        says(page,'ap.method.'+rule+'Lead')
        at(page,'paper',[])
        look(page,rule+'-paper')
        tap(page,'ap.method.paperNow')
        at(page,'proof',['paper'])
        page.locator('.ap-desk input[type=checkbox]').check()
        tap(page,'ap.method.proofNow')
        at(page,'check',['paper','proof'])
        for page in (checker,registrar):                             # their pages were open at the first rule and stay there until they choose
            tap(page,'ap.again')
            says(page,'ap.method.inForce')
            page.locator('#which').select_option(rule)
            at(page,'check',['paper','proof'])
        checker.locator('#reason').fill('Synthetic: compared, right')
        tap(checker,'ap.method.yes')
        at(checker,'list',['paper','proof','check'])
        tap(registrar,'ap.again')
        tap(registrar,'ap.method.listNow')
        at(registrar,'ask',['paper','proof','check','list'])
        last=person('second')
        lead(last)
        last.locator('#until').fill('2035-01-01T10:00')
        tap(last,'ap.desk.ask')
        at(last,'answer',['paper','proof','check','list','ask'])
        tell('approve')
        tap(last,'ap.again')
        tap(last,'ap.method.startNow')
        says(last,'ap.method.future')
        tell('wait '+rule)
        tap(last,'ap.again')
        says(last,'ap.method.inForce')
        says(last,'ap.method.'+rule+'After')
        look(last,rule+'-inforce')
    if info['more']:
        # Every rule is one choice away, and all of them stand.
        last.locator('#which').select_option('stock')
        says(last,'ap.method.lead')
        says(last,'ap.method.inForce')
        assert tell('count rules')==[1]*(1+len(info['more']))
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-rule-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_rule')
        psql(run_pg.migration_sql(Path('migrations')),db='app_rule')
        with subprocess.Popen(['node','tests/app-stock-rule.test.mjs',str(sock),'app_rule'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
} else {
  await serve(...process.argv.slice(2));
}

// Only the disposable, socket-only database created above.
async function serve(socketDir,database) {
  let server;
  const members=['maker','clerk','asker','second','reviewer','checker','registrar'];
  const H=await uiHarness('rule',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,trust,P}=H,sha=b=>createHash('sha256').update(b).digest('hex');
  try {
    const {A}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    for (const action of ['OpenEvidenceIntent','RegisterRuleDefinitionEvidence','RecordEvidence']) await A.grant('clerk',action);
    for (const who of ['asker','second']) await A.grant(who,'RegisterRuleDefinition');
    await A.grant('reviewer','ReviewAction');
    const root=await syntheticRoot(admin),at=new Date(Date.now()-60000);
    await platformGrant(admin,root,{principal:P.checker,capability:'ReviewCapabilityRegistration'});
    await platformGrant(admin,root,{principal:P.registrar,capability:'RegisterCapability'});
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const MORE={recipe:['recipes',{action_key:'PublishRecipeBOM'}],change:['transformations',{action_key:'TransformLot'}]};
    const rows=async(input={})=>(await call('clerk','method_definitions',input)).body.rows, started=async input=>(await rows(input)).filter(x=>x.kind==='DEFINITION' && x.state==='IN_FORCE').length;
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for (const who of members) users[who]={token:await H.token(who),subject:H.S(who)};
    const more=[];
    for (const [rule,[op,input]] of Object.entries(MORE)) if (CONSOLE_OPS[op]!==undefined && (await call('clerk','method_definitions',input)).status===200) more.push(rule);
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,users,
      more}));
    const commands={
      'count papers':async()=>(await rows()).filter(x=>x.kind==='PAPER').length,
      release:async()=>{
        await admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
          VALUES (${randomUUID()},${A.T},1,${at},${at},'rule-test',${sha('repo')},${sha('commit').slice(0,40)},${sha('build')},'SYNTH-STAGING')`;
        return 'recorded';
      },
      // Time passes: the test cannot wait a week.
      'end papers':async()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
        await tx`UPDATE ops.evidence_intent SET expires_at=clock_timestamp()-interval '1 second' WHERE tenant_id=${A.T}`;return 'ended';}),
      approve:async()=>{
        const r=(await call('reviewer','reviews',{})).body.rows.find(x=>x.action_key==='RegisterRuleDefinition');
        assert.ok(r,'the reviewer sees the request');
        const answer=await call('reviewer','review_approve',{request_id:r.request_id??r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,
          request_payload_hash:r.request_payload_hash,route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},{idempotency_key:key('review')});
        assert.equal(answer.status,200,JSON.stringify(answer.body));
        return 'approved';
      },
      wait:async()=>{
        while (!await started()) await new Promise(resolve=>setTimeout(resolve,500));
        return 'in force';
      },
      ...Object.fromEntries(more.map(rule=>['wait '+rule,async()=>{
        while (!await started(MORE[rule][1])) await new Promise(resolve=>setTimeout(resolve,500));
        return 'in force';
      }])),
      'count rules':async()=>Promise.all([undefined,...more.map(rule=>MORE[rule][1])].map(started))
    };
    for await (const message of createInterface({input:process.stdin})) console.log(JSON.stringify(await commands[message]()));
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
