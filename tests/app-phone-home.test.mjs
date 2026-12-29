// Separate from the two existing full walks. Use the same disposable five
// sessions and socket-only server, never a hosted token or a seeded item save.
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {createRestrictedLifecycle,createRestrictedRootQueries} from '../src/restricted-runtime-postgres.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {DEMO_KEY,demoWorkspace,withPostgres} from '../ui/tests/lib-ui-money.mjs';

const words=name=>JSON.parse(readFileSync(new URL('../web/'+name+'-locales.json',import.meta.url),'utf8')).messages;
const WORDS={...words('app'),'ws.value.COMMITTED':words('workspace')['ws.value.COMMITTED']};
const PEOPLE=['owner','demo_clerk','demo_approver','registrar','checker'];
// One person after another at the phone. Only what a person can do: open the home of the business, press what it offers, choose, write, press.
const HANDS=String.raw`
import json, os, sys, time
from playwright.sync_api import sync_playwright, expect
info=json.loads(sys.stdin.readline()); origin=info['origin']; shots=os.getenv('UI_SHOT_DIR')
t=lambda key: info['words'][key]
CLERK,OWNER,APPROVER,REGISTRAR,CHECKER='demo_clerk','owner','demo_approver','registrar','checker'

WHY='কাল্পনিক: মিলিয়ে দেখেছি'

def store(one):
    user=dict(id=one['subject'],aud='authenticated',app_metadata={},user_metadata={},created_at='2026-01-01T00:00:00Z')
    session=dict(access_token=one['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,refresh_token='synthetic-not-used',user=user)
    return "localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");localStorage.setItem('core10.language','BN');"

pages={}; asked={}; moved={}
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium')); refused=[]

    def seat(sessions):
        for one in sessions:
            page=browser.new_page(viewport={'width':390,'height':844},device_scale_factor=2); page.set_default_timeout(20000)
            page.route('**/*',lambda route: route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
            written=lambda r: 'idempotency_key' in (r.post_data or '')                    # a command, not a question: a page may ask what this person may not see
            page.on('response',lambda r: refused.append([r.status,r.url.split('/')[-1]]) if r.status>=400 and written(r.request) else None)
            page.on('requestfailed',lambda r: refused.append([r.failure,r.url.split('/')[-1]]) if written(r) else None)
            def begun(r,page=page):
                if '/api/' in r.url: asked[page].add(r); moved[page]=time.time()
            def over_(r,page=page):
                if r in asked[page]: asked[page].discard(r); moved[page]=time.time()
            asked[page]=set(); moved[page]=0; page.on('request',begun); page.on('requestfinished',over_); page.on('requestfailed',over_)
            page.add_init_script(store(one)); pages[one['who']]=page
    seat(info['sessions'])

    def calm(page):
        # nobody leaves a page that still waits for its answer: what was pressed would be lost, and the walk would call it done. 'networkidle' alone says
        # nothing after the first time on a page. Quiet is: every question to the server answered, and no new one for a moment
        page.wait_for_load_state('networkidle'); page.wait_for_timeout(350); late=time.time()+30
        while asked[page] or time.time()-moved[page]<.35:
            assert time.time()<late,('no answer from the server in 30 s',[r.url.split('/')[-1] for r in asked[page]])
            page.wait_for_timeout(50)
    def press(page,name,role='button',exact=True): page.locator('#app').get_by_role(role,name=name,exact=exact).first.click(); calm(page)
    def says(page,*words):
        for one in words: expect(page.locator('#app')).to_contain_text(one)
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),'wider than the phone: '+page.evaluate('location.hash')
    def choose(page,field,name):
        # the option that carries this name; two that do are told apart by the one that ends with it
        page.locator(field).first.wait_for()   # the page may still be reading: without this the walk was red by chance on a busy machine
        found=[x for x in page.evaluate('s=>[...document.querySelector(s).options].map(o=>o.text)',field) if name in x]; assert found,(field,name)
        page.locator(field).select_option(label=([x for x in found if x.split(' · ')[0].endswith(name)] or found)[0]); calm(page)
    writes=[]; errors=[]
    def record(req,who):
        if 'idempotency_key' in (req.post_data or ''): writes.append((who,req.url.split('/')[-1]))
    for who,p in pages.items():
        p.on('request',lambda req,who=who:record(req,who))
        p.on('pageerror',lambda error:errors.append(str(error)))
    def home(who):
        p=pages[who]
        if p.url=='about:blank': p.goto(origin+'/#/o')
        else:
            if p.locator('.ap-shade').count(): tap(p,'.ap-sheet .ap-back')
            p.locator('.ap-tabs [data-tab=home]').click()
            if p.url.endswith('#/o'): p.reload()
        calm(p); says(p,'DEMO')
        return p
    def bakery(who):
        p=home(who)
        if not p.locator('.ap-path').count(): press(p,'ডেমো বেকারি','link',False)
        expect(p.locator('.ap-path')).to_be_visible()
        return p
    def tap(p,selector):
        button=p.locator(selector).first
        expect(button).to_be_visible()
        size=button.bounding_box()
        assert min(size['width'],size['height'])>=44,(selector,size)
        button.click(); calm(p)
    def picture(p,name):
        if shots: p.screenshot(path=os.path.join(shots,'phone-'+name+'.png'))
    page=bakery(OWNER)
    tap(page,'.ap-flow summary')
    says(page,t('ap.flow.catalog'))
    tap(page,'.ap-flow-steps a')
    tap(page,'a.ap-add')
    name=page.locator('#ap-input-item_name')
    name.fill('M574 Unsent')
    page.go_back(); calm(page)
    assert not writes
    tap(page,'a.ap-add')
    name.fill('M574 Discard')
    tap(page,'.ap-discard')
    assert not writes
    tap(page,'a.ap-add')
    expect(name).to_have_value('')
    name.fill('M574 Blue Cloud')
    page.select_option('#ap-input-item_kind','GOODS')
    choose(page,'#ap-input-base_uom_id','কেজি')
    for language in ['ENG_BNG','EN','BN']:
        page.select_option('#ap-form-language',language)
        expect(name).to_have_value('M574 Blue Cloud')
        for width in [320,360,390,411,768,1280]:
            page.set_viewport_size(dict(width=width,height=844))
            says(page,info['languages']['ap.pick.close'][language])
            for selector in ['#ap-input-item_name','#ap-input-item_kind','#ap-input-base_uom_id','.ap-discard','.ap-sheet [type=submit]']:
                size=page.locator(selector).first.bounding_box()
                assert min(size['width'],size['height'])>=44,(width,language,selector,size)
            if width in (390,1280): picture(page,language+'-'+str(width))
    page.set_viewport_size(dict(width=390,height=844))
    assert not writes
    with page.expect_response('**/workspace/register_item') as saved:
        press(page,t('ap.check'))
    item_id=saved.value.json()['receipt']['item_id']
    assert item_id
    press(page,t('ap.itemFlow.viewItem'),'link')
    says(page,'M574 Blue Cloud','কেজি')
    assert writes==[(OWNER,'register_item')],writes
    picture(page,'saved')
    page=bakery(OWNER)
    # A persisted return expires the visit, never converting the locked
    # fields into the editable, unverified generic grant form.
    press(page,t('ap.home.giveOpen'))
    expect(page.locator('#ap-input-subject_id')).to_be_disabled()
    page.evaluate('''() => {
        window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));
        window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
    }''')
    calm(page)
    says(page,t('ap.mstate.VERIFICATION_FAILED'))
    expect(page.locator('#ap-input-subject_id')).to_have_count(0)
    assert writes==[(OWNER,'register_item')],writes
    press(page,t('ap.open.home'),'link')
    page=bakery(OWNER)
    # If a fresh verification is refused after the form opened, no command leaves.
    press(page,t('ap.home.giveOpen'))
    until=page.locator('#ap-input-valid_to').input_value()
    page.route('**/workspace/my_authority',lambda route:route.fulfill(status=403,json={}),times=1)
    press(page,t('ap.check'))
    says(page,t('ap.mstate.VERIFICATION_FAILED'))
    assert writes==[(OWNER,'register_item')],writes
    press(page,t('ap.open.home'),'link')
    # Keep the same expiry even across a minute boundary. A failed preflight
    # must not freeze a start timestamp which the server rejects after 5 s.
    page.wait_for_timeout(5500)
    for left in range(3,0,-1):
        press(page,t('ap.home.giveOpen'))
        expect(page.locator('.ap-sheet ol li')).to_have_count(left)
        says(page,t('ap.job.company'),t('ap.home.who.CLERK'))
        if left==3: page.locator('#ap-input-valid_to').fill(until)
        if left==2:
            picture(page,'remaining')
            # Simulate loss only in the browser after a real isolated commit.
            def lost(route):
                reply=route.fetch()
                assert reply.status==200 and reply.json()['receipt']['state']=='COMMITTED'
                route.fulfill(status=502,json={})
            page.route('**/workspace/grant_authority',lost,times=1)
        press(page,t('ap.check'))
        if left==2:
            says(page,t('ap.mstate.VERIFICATION_FAILED'))
            assert refused==[[502,'grant_authority']],refused
            refused.clear()
            assert page.locator('.ap-sheet [type=submit]').count()==0
        else: says(page,t('ws.value.COMMITTED'))
        press(page,t('ap.open.home'),'link')
    assert writes[1:]==[(OWNER,'grant_authority')]*3,writes
    def next_on_home(task,role):
        # The Owner can see the business. Platform-only participants may not.
        owner=pages[OWNER]
        owner.reload(); calm(owner)
        first=owner.locator('.ap-path li').first
        expect(first).to_contain_text(t('ap.home.task.'+task))
        expect(first).to_contain_text(t('ap.home.who.'+role))
    next_on_home('PROOF','CLERK')
    def turn(who):
        p=bakery(who); press(p,t('ap.home.do'),'link'); return p
    page=turn(CLERK)
    press(page,t('ap.method.paperNow'))
    page.locator('#app input[type=checkbox]').check()
    press(page,t('ap.method.proofNow'))
    next_on_home('PROOF_REVIEW','CHECKER')
    for who in (CHECKER,REGISTRAR):
        page=home(who)
        tap(page,'.ap-method-view')
        if who==CHECKER:
            page.locator('#reason').fill(WHY)
            press(page,t('ap.method.yes'))
            next_on_home('PROOF_REGISTER','REGISTRAR')
        else:
            press(page,t('ap.method.listNow'))
            next_on_home('REQUEST','CLERK')
    page=turn(CLERK)
    press(page,t('ap.desk.ask'),exact=False)
    next_on_home('REVIEW','APPROVER')
    page=home(APPROVER)
    press(page,t('ap.kpi.reviews'),'link',False)
    press(page,'অ্যাপ্রুভ করুন','link')
    page.locator('#ap-input-reason').fill(WHY)
    press(page,t('ap.check'))
    says(page,'অ্যাপ্রুভ হয়েছে')
    next_on_home('REGISTER','CLERK')
    page=turn(CLERK)
    press(page,t('ap.method.startNow'))
    # After the four-person method a later task is still the clerk's own.
    # Read the real Home again after the server's effective time.
    for _ in range(10):
        page=bakery(CLERK)
        first=page.locator('.ap-path li').nth(1)
        if first.get_by_role('link',name=t('ap.home.do'),exact=True).count(): break
        page.wait_for_timeout(6500)
        page.reload(); calm(page)
    first.get_by_role('link',name=t('ap.home.do'),exact=True).click(); calm(page)
    choose(page,'#open-0-place','শাখা ১')
    expect(page.locator('#open-0-item')).to_be_visible()
    # A dictionary entry alone is not a stock profile. Do not post an opening.
    choices=page.locator('#open-0-item option').evaluate_all("rows=>rows.map(row=>row.value).filter(Boolean)")
    assert choices and item_id not in choices
    picture(page,'opening')
    for who,op in [(CLERK,'record_release_evidence'),(CHECKER,'review_capability_registration'),
                   (REGISTRAR,'register_capability'),(CLERK,'request_method_definition'),
                   (APPROVER,'review_approve'),(CLERK,'register_method_definition')]:
        assert writes.count((who,op))==1,(who,op,writes)
    assert not errors and not refused,(errors,refused)
    print(json.dumps({'done':'phone'}),flush=True)
    browser.close()

`;
const file='tests/app-phone-home.test.mjs';
if (process.argv.length===2) {
  test('Phone Home to product, discard and readback, then individual rights and the five separate roles',()=>{
    assert.deepEqual(withPostgres(file,[]),{phone:'DONE'});
  });
} else await walkDemo(process.argv[2]);

async function walkDemo(host) {
  const H=await uiHarness('flow',PEOPLE.slice(1),{socketDir:host,database:'flow'}),{admin,w,verify,S}=H,result={};
  const D=await demoWorkspace(host,'flow',S('owner'));let app,child;
  try {
    await H.setup({});await D.arm();await D.signIn();await D.bootstrap();
    await admin`INSERT INTO auth.users (id,email) VALUES (${S('demo_approver')},'demo-reviewer-a@core10-demo.test'),(${S('demo_clerk')},'demo-staff@core10-demo.test'),
      (${S('registrar')},'demo-supervisor@core10-demo.test'),(${S('checker')},'demo-reviewer-b@core10-demo.test')`;
    await D.apply(D.batch());
    const [{id:T}]=await admin`SELECT id FROM sas.tenant WHERE setup_key=${DEMO_KEY}`;

    const tokens=new Map(),sessions=async()=>{const all=[];for(const who of PEOPLE){const token=await H.token(who);tokens.set(token,who);all.push({who,subject:S(who),token});}return all;};
    const auth={getUser:async jwt=>{const who=tokens.get(jwt);return {data:{user:who?{id:S(who),is_anonymous:false}:null},error:null};}};
    const queries={...createRestrictedRootQueries(w),registered:async id=>{const token=[...tokens].findLast(([,who])=>S(who)===id)?.[0];
      return !!token&&w.begin(async tx=>{await tx`SELECT api.bind_subject(${token})`;return (await tx`SELECT api.session_registered(${id}) AS ok`)[0].ok;});}};
    const lifecycle=createRestrictedLifecycle(w,verify,undefined,{bindSubject:true});
    app=createApp({sql:w,trust:H.trust,auth,queries,browserAuth:{url:'/auth/v1'}},{workspaces:a=>lifecycle.workspaces(a),workspaceConsole:createWorkspaceConsole(w,verify)});
    await new Promise((resolve,reject)=>app.once('error',reject).listen(0,'127.0.0.1',resolve));

    child=spawn('python3',['-c',HANDS],{stdio:['pipe','pipe','inherit']});
    const gone=new Promise((resolve,reject)=>child.once('exit',c=>c===0?resolve():reject(new Error('the walk stopped: '+c))));gone.catch(()=>{});
    const put=x=>child.stdin.write(JSON.stringify(x)+'\n'),words=Object.fromEntries(Object.entries(WORDS).map(([k,v])=>[k,v.BN]));
    put({origin:'http://127.0.0.1:'+app.address().port,words,languages:WORDS,sessions:await sessions()});
    for await(const line of createInterface({input:child.stdout})){const said=JSON.parse(line);result[said.done]='DONE';}
    await gone;
    const items=await admin`SELECT name FROM mdm.item WHERE tenant_id=${T} AND name LIKE 'M574%'`;
    assert.deepEqual(items.map(x=>x.name),['M574 Blue Cloud']);
  } finally {child?.kill();await new Promise(r=>app?app.close(r):r());await D.end();await w.end();await admin.end();}
  process.stdout.write(JSON.stringify(result));
}
