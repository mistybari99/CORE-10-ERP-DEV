// The demo path walked by hand on the pages, the part every such walk shares (tests/app-demo-walk.test.mjs, tests/app-demo-making-walk.test.mjs): the demo bakery
// as Protected DEV has it with its five people, the real app with locally signed sessions, a page per person at 390 px, and what a hand can do there.
// FIXTURE, not product: the synthetic sign-ins. UI_SHOT_DIR=<dir> keeps the pictures. SYNTHETIC data only.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readdirSync,readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {uiHarness} from './lib-ui.mjs';
import {createApp} from '../../src/server.ts';
import {createRestrictedLifecycle,createRestrictedRootQueries} from '../../src/restricted-runtime-postgres.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';
import {DEMO_KEY,demoWorkspace} from './lib-ui-money.mjs';

const WORDS=JSON.parse(readFileSync(new URL('../../web/app-locales.json',import.meta.url),'utf8')).messages;
const PEOPLE=['owner','demo_clerk','demo_approver','registrar','checker'];
// One person after another at the phone. Only what a person can do: open the home of the business, press what it offers, choose, write, press.
const HANDS=String.raw`
import json, os, re, sys, time
from playwright.sync_api import sync_playwright, expect
info=json.loads(sys.stdin.readline()); origin=info['origin']; shots=os.getenv('UI_SHOT_DIR'); born=time.time(); taken=[0]
t=lambda key: info['words'][key]
CLERK,OWNER,APPROVER,REGISTRAR,CHECKER='demo_clerk','owner','demo_approver','registrar','checker'
B='b/'+info['business']; SHOP=B+'/s/'+info['site']; METHOD='o/money/O23/'+info['T']+'/f/method_definitions'
WHY='কাল্পনিক: মিলিয়ে দেখেছি'

def store(page,one):
    user=dict(id=one['subject'],aud='authenticated',app_metadata={},user_metadata={},created_at='2026-01-01T00:00:00Z')
    session=dict(access_token=one['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,refresh_token='synthetic-not-used',user=user)
    return "localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");localStorage.setItem('core10.language','BN');"

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium')); pages={}; refused=[]

    def seat(sessions):
        # a page per person; a renewed session is a new page
        for one in sessions:
            if one['who'] in pages: pages[one['who']].close()
            page=browser.new_page(viewport={'width':390,'height':844},device_scale_factor=2); page.set_default_timeout(15000)
            page.route('**/*',lambda route: route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
            page.on('response',lambda r: refused.append([r.status,r.url.split('/')[-1]]) if r.status>=400 and r.request.method=='POST' else None)
            page.add_init_script(store(page,one)); pages[one['who']]=page
    seat(info['sessions'])

    def calm(page): page.wait_for_load_state('networkidle'); page.wait_for_timeout(350)
    def text(page): return re.sub(r'\s+',' ',page.inner_text('#app'))
    def open_(who,path):
        global born
        if time.time()-born>180:
            print(json.dumps({'renew':True}),flush=True); seat(json.loads(sys.stdin.readline())); born=time.time()
        page=pages[who]; page.goto('about:blank'); page.goto(origin+'/#/'+path); expect(page.locator('#app h1, #app h2').first).to_be_visible(); calm(page); return page
    def press(page,name,role='button',exact=True): page.locator('#app').get_by_role(role,name=name,exact=exact).first.click(); calm(page)
    def says(page,*words):
        for one in words: expect(page.locator('#app')).to_contain_text(one)
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),'wider than the phone: '+page.evaluate('location.hash')
    def turn(who):
        page=open_(who,B); press(page,t('ap.home.do'),'link'); return page
    def choose(page,field,name):
        # the option that carries this name; two that do are told apart by the one that ends with it
        page.locator(field).first.wait_for()   # the page may still be reading: without this the walk was red by chance on a busy machine
        found=[x for x in page.evaluate('s=>[...document.querySelector(s).options].map(o=>o.text)',field) if name in x]; assert found,(field,name)
        page.locator(field).select_option(label=([x for x in found if x.split(' · ')[0].endswith(name)] or found)[0]); calm(page)
    def approve():
        page=open_(APPROVER,'o/approvals/O06'); press(page,'অ্যাপ্রুভ করুন','link'); page.locator('#ap-input-reason').fill(WHY); press(page,t('ap.check')); says(page,'অ্যাপ্রুভ হয়েছে')
    def shot(page,name):
        taken[0]+=1
        if shots: page.screenshot(path=os.path.join(shots,'%02d-%s.png'%(taken[0],name)),full_page=True)
    def done(step,page=None):
        if page: shot(page,step)
        print(json.dumps({'done':step}),flush=True)

`;
// The first steps of every walk: seven of them, four people.
export const STOCK_RULE=String.raw`
    # ------------------------------------------------------------------ how stock is valued: seven steps, four people
    for n in range(3):
        page=open_(OWNER,B); press(page,t('ap.home.giveOpen')); press(page,t('ap.check'))
    page=turn(CLERK); press(page,t('ap.method.paperNow')); page.locator('#app input[type=checkbox]').check(); press(page,t('ap.method.proofNow'))
    page=open_(CHECKER,METHOD); page.locator('#reason').fill(WHY); press(page,t('ap.method.yes'))
    page=open_(REGISTRAR,METHOD); press(page,t('ap.method.listNow'))
    page=turn(CLERK); press(page,t('ap.desk.ask'),exact=False)
    approve()
    page=turn(CLERK); press(page,t('ap.method.startNow')); shot(page,'method')
    for n in range(10):
        page=open_(CLERK,B)
        if page.get_by_role('link',name=t('ap.home.do'),exact=True).count(): break
        page.wait_for_timeout(8000)                                               # it starts within a minute
    done('method')

`;

// `steps`: Python, indented by four, with the names of HANDS. `after`: what the database is asked when the walk is over. Returns {step: 'DONE'}.
export async function walkDemo(host,steps,after) {
  const H=await uiHarness('flow',PEOPLE.slice(1),{socketDir:host,database:'flow'}),{admin,w,verify,S}=H,result={};
  const D=await demoWorkspace(host,'flow',S('owner'));let app,child;
  try {
    // ======================================================================== the workspace and its people, as in tests/app-demo-slice1.test.mjs
    await H.setup({});await D.arm();await D.signIn();await D.bootstrap();
    await admin`INSERT INTO auth.users (id,email) VALUES (${S('demo_approver')},'demo-reviewer-a@core10-demo.test'),(${S('demo_clerk')},'demo-staff@core10-demo.test'),
      (${S('registrar')},'demo-supervisor@core10-demo.test'),(${S('checker')},'demo-reviewer-b@core10-demo.test')`;
    await D.apply(D.batch());
    const [{t:T,business,site,other}]=await admin`SELECT t.id t,b.id business,a.id site,z.id other FROM sas.tenant t JOIN org.business b ON b.tenant_id=t.id AND b.setup_key='demo-seed/bakery'
      JOIN org.site a ON a.tenant_id=t.id AND a.site_code='DEMO-1' JOIN org.site z ON z.tenant_id=t.id AND z.site_code='DEMO-2' WHERE t.setup_key=${DEMO_KEY}`;

    // ======================================================================== the real app with locally signed sessions
    const tokens=new Map(),sessions=async()=>{const all=[];for(const who of PEOPLE){const token=await H.token(who);tokens.set(token,who);all.push({who,subject:S(who),token});}return all;};
    const auth={getUser:async jwt=>{const who=tokens.get(jwt);return {data:{user:who?{id:S(who),is_anonymous:false}:null},error:null};}};
    const queries={...createRestrictedRootQueries(w),registered:async id=>{const token=[...tokens].findLast(([,who])=>S(who)===id)?.[0];
      return !!token&&w.begin(async tx=>{await tx`SELECT api.bind_subject(${token})`;return (await tx`SELECT api.session_registered(${id}) AS ok`)[0].ok;});}};
    const lifecycle=createRestrictedLifecycle(w,verify,undefined,{bindSubject:true});
    app=createApp({sql:w,trust:H.trust,auth,queries,browserAuth:{url:'/auth/v1'}},{workspaces:a=>lifecycle.workspaces(a),workspaceConsole:createWorkspaceConsole(w,verify)});
    await new Promise((resolve,reject)=>app.once('error',reject).listen(0,'127.0.0.1',resolve));

    // ======================================================================== the walk; a session is renewed before it runs out
    child=spawn('python3',['-c',HANDS+steps+'\n    browser.close()\n'],{stdio:['pipe','pipe','inherit']});
    const gone=new Promise((resolve,reject)=>child.once('exit',c=>c===0?resolve():reject(new Error('the walk stopped: '+c))));gone.catch(()=>{});
    const put=x=>child.stdin.write(JSON.stringify(x)+'\n'),words=Object.fromEntries(Object.entries(WORDS).map(([k,v])=>[k,v.BN]));
    put({origin:'http://127.0.0.1:'+app.address().port,words,T,business,site,other,sessions:await sessions()});
    for await(const line of createInterface({input:child.stdout})){const said=JSON.parse(line);if(said.renew)put(await sessions());else result[said.done]='DONE';}
    await gone;

    const books=Object.fromEntries((await admin`SELECT a.account_code c,trim_scale(sum(l.debit_base-l.credit_base))::text v FROM fin.journal_line l JOIN fin.account a ON a.id=l.account_id
      WHERE l.tenant_id=${T} GROUP BY 1 HAVING sum(l.debit_base-l.credit_base)<>0`).map(r=>[r.c,r.v]));
    const stock=await admin`SELECT i.name,s.site_code site,trim_scale(sum(CASE WHEN m.to_account_id=k.id THEN m.qty ELSE -m.qty END))::text qty FROM inv.stock_account k
      JOIN inv.movement m ON k.id IN (m.to_account_id,m.from_account_id) JOIN mdm.item i ON i.id=k.item_id JOIN org.location l ON l.id=k.location_id JOIN org.site s ON s.id=l.site_id
      WHERE k.tenant_id=${T} GROUP BY 1,2`;
    const left=(name,at='DEMO-1')=>stock.find(x=>x.name===name.normalize('NFC')&&x.site===at)?.qty;
    // the next release puts the demo's option ON again, with the newest file that does it; what the Owner gave the clerk does not stop it
    const nextRelease=async()=>{
      const read=f=>readFileSync(new URL('../../migrations/'+f,import.meta.url),'utf8');
      const sql=readdirSync(new URL('../../migrations/',import.meta.url)).filter(f=>/^\d{3}_b04_demo_\w*rights\.sql$/.test(f)).sort().map(read).filter(x=>x.includes('DO $on$')).at(-1);
      const said=await D.apply(`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${sql.slice(sql.indexOf('DO $on$'))}\nREVOKE c10_definer FROM CURRENT_USER;`);
      assert.ok(said.some(n=>/ rights: ON, \d+ grants written$/.test(n)),said.join(' | '));
    };
    await after({books,left,nextRelease,result});
  } finally {child?.kill();await new Promise(r=>app?app.close(r):r());await D.end();await w.end();await admin.end();}
  process.stdout.write(JSON.stringify(result));
}
