// The demo path walked by hand on the pages (Center H-21.39, H-21.35 (3)): every step is a press or a field at 390 px, in Bangla, by the person whose step it is.
//   method of cost -> opening stock -> a unit of the company, and how many pieces are in it -> order -> goods received (part of them) -> bill -> bank account and payment (with something paid ahead) ->
//   a running cost of the shop -> the clerk's two jobs -> customers, rules, prices, drawer -> a sale, its cash and the change -> the whole sale taken back and
//   its cash given back -> a sale on credit, a part of it taken back, the rest paid -> a safe added and money put into it -> another sale -> a second bill, paid
//   by hand out of the drawer -> that payment taken off its bill and the money taken back into the drawer -> the drawer counted and closed -> the day -> ten cakes sent to the other shop, eight taken in by the clerk there, two settled as lost with another person's approval ->
//   three of the cakes that arrived sold in that shop -> the books.
// tests/app-demo-slice1.test.mjs and tests/app-demo-sale.test.mjs walk the same path through the public route. They could not see that a page opened the wrong
// shop, or that a seller whose rights are complete for the route finds no place at the counter (#112, 8084754074 and 8084811526). This one does.
// The workspace is the demo bakery as Protected DEV has it, with its five people and nobody else. The Owner gives the clerk
// both jobs of a seller on the page; nothing is written past the pages. The goods sold are opening stock, not produced. Goods
// made here have the second walk of this file.
//
// The second walk. Goods made on the demo bakery, walked by hand on the pages from flour and sugar to the counter of the showroom (Center H-21.39 (1), (3)): at 390 px, in Bangla,
// by the demo's own five people. No cake is in the opening stock, so every cake that is sent and sold here was made here.
//   the shop makes goods -> the cake and the biscuits are made here -> the rule of goods that become other goods, and flour that becomes biscuits, agreed to by another
//   person -> the rule of recipes -> a recipe, agreed to by another person -> an order -> its materials -> ten cakes ->
//   ten sent to the other shop, eight taken in by the clerk, two settled as lost -> three sold there -> the books.
// Until a workspace without an approval setting can agree its first recipe (K-209 (3)), the way ends at the recipe: the home says so and sends nobody to ask.
// The test follows the migrations it finds: with that one the whole way is walked, without it the stop is.
// The home of the business leads to every step of making and sending, and it alone names the rights the clerk needs to take the goods in.
//
// A script walks here, not a person. FIXTURE, not product: the synthetic sign-ins. UI_SHOT_DIR=<dir> keeps the pictures. SYNTHETIC data only.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFile,spawn} from 'node:child_process';
import {readdirSync,readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {createRestrictedLifecycle,createRestrictedRootQueries} from '../src/restricted-runtime-postgres.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {DEMO_KEY,demoWorkspace,withPostgres} from '../ui/tests/lib-ui-money.mjs';

const WORDS=JSON.parse(readFileSync(new URL('../web/app-locales.json',import.meta.url),'utf8')).messages;
const PEOPLE=['owner','demo_clerk','demo_approver','registrar','checker'];
// One person after another at the phone. Only what a person can do: open the home of the business, press what it offers, choose, write, press.
const HANDS=String.raw`
import contextlib, greenlet, json, os, re, subprocess, sys, threading, time, traceback
from playwright.sync_api import sync_playwright, expect
info=json.loads(sys.stdin.readline()); origin=info['origin']; shots=os.getenv('UI_SHOT_DIR'); born=start=time.time(); taken=[0]
t=lambda key: info['words'][key]
CLERK,OWNER,APPROVER,REGISTRAR,CHECKER='demo_clerk','owner','demo_approver','registrar','checker'
B='b/'+info['business']; SHOP=B+'/s/'+info['site']; METHOD='o/money/O23/'+info['T']+'/f/method_definitions'
WHY='কাল্পনিক: মিলিয়ে দেখেছি'

still=[]
def watch(seconds):
    # some calls of the browser have no time limit of their own; a walk that stands still says on which line, and ends as a failure
    walk=greenlet.getcurrent()
    def bark():
        still.append(True)
        try: print('THE WALK STANDS STILL AFTER '+str(seconds)+' s, HERE:',*traceback.format_stack(walk.gr_frame or sys._current_frames()[threading.main_thread().ident]),sep='\n',file=sys.stderr,flush=True)
        finally:                                                                         # whatever went wrong with the telling: the browser goes, so the call that waits ends too
            threading.Timer(30,lambda:os._exit(1)).start(); below=[str(os.getpid())]
            for one in below: below+=subprocess.run(['pgrep','-P',one],capture_output=True,text=True).stdout.split()
            subprocess.run(['kill','-KILL',*below[1:]])
    dog=threading.Timer(seconds,bark); dog.daemon=True; dog.start(); return dog
dog=watch(float(os.getenv('WALK_LIMIT','720')))

def store(page,one):
    user=dict(id=one['subject'],aud='authenticated',app_metadata={},user_metadata={},created_at='2026-01-01T00:00:00Z')
    session=dict(access_token=one['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,refresh_token='synthetic-not-used',user=user)
    return "localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");localStorage.setItem('core10.language','BN');"

pages={}; answers=[]; asked={}; moved={}
@contextlib.contextmanager
def told():
    # a walk that ends as a failure says what each person had before them, and what the server answered last
    try: yield
    except BaseException:
        for who,page in ({} if still else pages).items():                                # a browser that is gone answers nothing
            try: seen=page.url.split('#')[-1]+' | '+page.locator('#app').inner_text(timeout=3000)[:900].replace('\n',' | ')
            except Exception as e: seen='no answer from the page: '+str(e)[:120]
            print('ON THE PHONE OF',who+':',seen,file=sys.stderr,flush=True)
        print('LAST ANSWERS:',*answers[-25:],sep='\n  ',file=sys.stderr,flush=True); raise

with sync_playwright() as pw, told():
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium')); refused=[]

    def seat(sessions):
        # a page per person; a renewed session is a new page
        for one in sessions:
            if one['who'] in pages: pages[one['who']].close()
            page=browser.new_page(viewport={'width':390,'height':844},device_scale_factor=2); page.set_default_timeout(15000)
            page.route('**/*',lambda route: route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
            written=lambda r: 'idempotency_key' in (r.post_data or '')                    # a command, not a question: a page may ask what this person may not see
            page.on('response',lambda r: refused.append([r.status,r.url.split('/')[-1]]) if r.status>=400 and written(r.request) else None)
            page.on('requestfailed',lambda r: refused.append([r.failure,r.url.split('/')[-1]]) if written(r) else None)
            page.on('response',lambda r,who=one['who']: answers.append((who,round(time.time()-start),r.status,r.url.split('/')[-1])) if '/api/' in r.url or r.status>=400 else None)
            page.on('requestfailed',lambda r,who=one['who']: answers.append((who,round(time.time()-start),r.failure,r.url.split('/')[-1])))
            def begun(r,page=page):
                if '/api/' in r.url: asked[page].add(r); moved[page]=time.time()
            def over_(r,page=page):
                if r in asked[page]: asked[page].discard(r); moved[page]=time.time()
            asked[page]=set(); moved[page]=0; page.on('request',begun); page.on('requestfinished',over_); page.on('requestfailed',over_)
            page.add_init_script(store(page,one)); pages[one['who']]=page
    seat(info['sessions'])

    def calm(page):
        # nobody leaves a page that still waits for its answer: what was pressed would be lost, and the walk would call it done. 'networkidle' alone says
        # nothing after the first time on a page. Quiet is: every question to the server answered, and no new one for a moment
        page.wait_for_load_state('networkidle'); page.wait_for_timeout(350); late=time.time()+30
        while asked[page] or time.time()-moved[page]<.35:
            assert time.time()<late,('no answer from the server in 30 s',[r.url.split('/')[-1] for r in asked[page]])
            page.wait_for_timeout(50)
    def text(page): return re.sub(r'\s+',' ',page.inner_text('#app'))
    def open_(who,path):
        global born
        if time.time()-born>180:
            print(json.dumps({'renew':True}),flush=True); seat(json.loads(sys.stdin.readline())); born=time.time()
        page=pages[who]; calm(page); page.goto('about:blank'); asked[page].clear(); page.goto(origin+'/#/'+path); expect(page.locator('#app h1, #app h2').first).to_be_visible(); calm(page); return page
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
    def refusal(op):                                                                     # the one the walk asked for, and no other
        assert [name for code,name in refused]==[op],refused
        refused.clear()
    def done(step,page=None):
        if page: shot(page,step)
        assert not refused,('a command was refused or lost',refused)
        print(json.dumps({'done':step}),flush=True)

`;
// The first steps of every walk: seven of them, four people.
const STOCK_RULE=String.raw`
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
async function walkDemo(host,steps,after) {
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
    child=spawn('python3',['-c',HANDS+steps+'\n    browser.close()\ndog.cancel()\n'],{stdio:['pipe','pipe','inherit']});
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
      const read=f=>readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8');
      const sql=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>/^\d{3}_b04_demo_\w*rights\.sql$/.test(f)).sort().map(read).filter(x=>x.includes('DO $on$')).at(-1);
      const said=await D.apply(`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${sql.slice(sql.indexOf('DO $on$'))}\nREVOKE c10_definer FROM CURRENT_USER;`);
      assert.ok(said.some(n=>/ rights: ON, \d+ grants written$/.test(n)),said.join(' | '));
    };
    await after({books,left,nextRelease,result});
  } finally {child?.kill();await new Promise(r=>app?app.close(r):r());await D.end();await w.end();await admin.end();}
  process.stdout.write(JSON.stringify(result));
}

// ============================================================================ the first walk
const STEPS=['method','opening','unit','pack','order','receipt','bill','payment','running_cost','rights','settings','prices','drawer','sale','taken_back','on_credit','part_back','credit_paid','safe','handover','bill_two','cash_paid','off_bill','money_back','day','sent','arrived','settled','showroom','books','next_release'];
const WALK=STOCK_RULE+String.raw`
    # ------------------------------------------------------------------ the first stock, by name: goods made elsewhere, not produced here
    page=turn(CLERK)
    for n,(shop,item,qty,price) in enumerate([('১','ময়দা','১০০','৬০'),('১','চিনি','৪০','১১০'),('২','ময়দা','৩০','৬২'),('১','কেক','২০','৩০'),('১','পাউরুটি','৬০','১৫'),('১','বিস্কুট','১০','১৮০')]):
        if n: press(page,t('ap.addItem'))
        choose(page,f'#open-{n}-place','শাখা '+shop); choose(page,f'#open-{n}-item',item); page.locator(f'#open-{n}-qty').fill(qty); page.locator(f'#open-{n}-price').fill(price)
    press(page,t('ap.desk.reviewReceipt')); says(page,'১৫,৫৬০'); shot(page,'opening-read')
    press(page,t('ap.open.save'))
    page=turn(OWNER); press(page,t('ap.desk.ask')); approve()
    page=turn(OWNER); press(page,t('ap.desk.postOpening')); says(page,t('ap.desk.openingPosted').split('{')[0]); done('opening',page)

    # ------------------------------------------------------------------ the Owner makes a unit the bakery does not have yet, and it is on the list
    page=open_(OWNER,B+'/items/B08/f/publish_unit'); choose(page,'#unit','ডজন'); press(page,t('ap.newUnit.add')); says(page,t('ap.newUnit.saved').replace('{name}','ডজন'))
    page=open_(OWNER,B+'/items/B08/f/publish_unit'); expect(page.locator('#app .ap-report-row strong').filter(has_text=re.compile('^ডজন$'))).to_have_count(1); done('unit',page)
    # twelve pieces in it, for every item: the page knows that one, and puts the pair the right way round
    PACK=B+'/items/B08/f/publish_conversion'; page=open_(OWNER,PACK); choose(page,'#big','ডজন'); choose(page,'#small','পিস'); expect(page.locator('#count')).to_have_value(re.compile('^(12|১২)$')); press(page,t('ap.pack.save')); says(page,'১ ডজন = ১২ পিস')
    page=open_(OWNER,PACK); expect(page.locator('#app .ap-report-row').filter(has_text='১ ডজন = ১২ পিস')).to_have_count(1); done('pack',page)

    # ------------------------------------------------------------------ an order, the eggs by the dozen, and fewer of them than were ordered
    page=turn(OWNER); choose(page,'#supplier','সরবরাহকারী'); choose(page,'#line-0-item','ময়দা'); page.locator('#line-0-qty').fill('৫০'); page.locator('#line-0-price').fill('৬৬')
    press(page,t('ap.addItem')); choose(page,'#line-1-item','ডিম'); choose(page,'#line-1-unit','ডজন'); page.locator('#line-1-qty').fill('২৫'); page.locator('#line-1-price').fill('৬০')
    press(page,t('ap.desk.ask')); approve()
    page=turn(OWNER); press(page,'৳৪,৮০০',exact=False); press(page,t('ap.desk.giveOrder')); says(page,t('ap.desk.orderGiven')); done('order',page)

    page=turn(OWNER); choose(page,'#site','শাখা ১')
    expect(page.locator('#site option:checked')).to_have_text('ডেমো শাখা ১')         # the shop that was chosen, at the first press
    press(page,'PO-',exact=False); page.locator('#noteNo').fill('DEMO-DN-1'); page.locator('#got-0-qty').fill('৫০'); page.locator('#got-1-qty').fill('২৪')
    press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.desk.saveReceipt')); says(page,t('ap.desk.receiptSaved')); done('receipt',page)

    # ------------------------------------------------------------------ the bill, the account that pays, more paid than owed
    page=turn(OWNER)
    if page.get_by_role('button',name='PO-').count(): press(page,'PO-',exact=False)
    page.locator('#billNo').fill('DEMO-INV-1'); page.locator('#billDate').fill(page.evaluate("new Date(Date.now()+6*3600000).toISOString().slice(0,10)"))
    page.locator('#bill-0-qty').fill('৫০'); page.locator('#bill-0-price').fill('৬৬'); press(page,t('ap.desk.reviewReceipt')); says(page,'৩,৩০০')
    press(page,t('ap.desk.saveBill')); says(page,t('ap.desk.billPosted')); done('bill',page)
    page=turn(OWNER); press(page,t('ap.desk.bankNew')); page.locator('#bankName').fill('demo-bank'); page.locator('#bankLast').fill('0001'); choose(page,'#account','১২০০'); page.locator('#reason').fill(WHY)
    press(page,t('ap.desk.ask')); approve(); page=turn(OWNER); press(page,t('ap.desk.bankAdd'))
    page=turn(OWNER); press(page,'সরবরাহকারী',exact=False); choose(page,'#bank','demo-bank'); page.locator('#bankRef').fill('DEMO-TXN-1'); page.locator('#amount').fill('৩৫০০')
    page.wait_for_timeout(max(0,60000-page.evaluate('Date.now()%60000'))+3000)         # the paper says the minute, and the bill comes first
    page.locator('#paidAt').fill(page.evaluate("new Date(Date.now()+6*3600000).toISOString().slice(0,16)")); press(page,t('ap.desk.payAll')); press(page,t('ap.desk.reviewReceipt')); says(page,'৳২০০')
    press(page,t('ap.desk.ask')); approve()
    page=turn(OWNER); press(page,'৳৩,৫০০',exact=False); press(page,t('ap.desk.payNow')); says(page,t('ap.desk.paid')); done('payment',page)

    # ------------------------------------------------------------------ a running cost out of the Owner's own pocket
    COST=SHOP+'/money/S13/f/operating_expenses'; page=open_(OWNER,COST); press(page,t('ap.cost.new')); page.locator('#what').fill('কাল্পনিক দোকান ভাড়া'); choose(page,'#account','৫৫০০')
    page.locator('#from').select_option('OWNER'); calm(page); page.locator('#amount').fill('১২০.৫'); press(page,t('ap.cost.saveVoucher')); press(page,t('ap.desk.ask')); approve()
    page=open_(OWNER,COST); press(page,'কাল্পনিক দোকান ভাড়া',exact=False); press(page,t('ap.cost.save')); says(page,t('ap.cost.saved')); done('running_cost',page)

    # ------------------------------------------------------------------ the Owner gives the clerk two jobs, selling and setting prices: every right of the route comes from these two presses
    for kind in ['SELLER','PRICES']:
        page=open_(OWNER,SHOP+'/people/S05/f/grant_authority_below_root'); press(page,t('ap.job.open')); choose(page,'#job-who','যিনি এন্ট্রি করেন'); page.locator('#job-kind').select_option(kind); calm(page)
        page.locator('.ap-job .ap-buy-send').click(); expect(page.locator('.ap-job')).to_contain_text(t('ap.job.finished'),timeout=60000)
    done('rights',page)

    # ------------------------------------------------------------------ a customer without a name, the rules, the prices, the drawer
    for name in ['খুচরা খদ্দের (কাল্পনিক)','রহিম (কাল্পনিক)']:
        page=open_(CLERK,B+'/parties/B10/f/register_party'); page.locator('#ap-input-party_name').fill(name); page.locator('#ap-input-role_key').select_option('customer'); press(page,t('ap.check'))
    page=open_(CLERK,B+'/sales/B32/f/set_sales_settings'); choose(page,'#walkIn','খুচরা খদ্দের'); choose(page,'#customer_credit_allowed',t('ap.sc.yes')); press(page,t('ap.desk.save')); says(page,t('ap.desk.saved')); done('settings',page)
    page=open_(CLERK,B+'/sales/B32/f/prepare_price_list'); press(page,t('ap.sale.firstList')); fields=page.locator('#app input[id^=price-]')
    expect(fields).to_have_count(3)
    for name,price in [('কেক','৫০'),('পাউরুটি','৪০'),('বিস্কুট','৩০০')]: page.get_by_label(re.compile(name)).first.fill(price)
    press(page,t('ap.sale.saveList')); press(page,t('ap.sale.publish')); says(page,t('ap.sale.published')); done('prices',page)
    DRAWER=SHOP+'/money/S13/f/b04_manage_cash_shift'; page=open_(CLERK,DRAWER); page.locator('#count').fill('০'); press(page,t('ap.sale.do.OPEN')); press(page,t('ap.sale.do.OPEN')); says(page,t('ap.sale.did.OPEN')); done('drawer',page)

    # ------------------------------------------------------------------ two cakes and a loaf, 200 in the hand, 60 back
    COUNTER=SHOP+'/sales/S12/f/commit_order'
    page=open_(CLERK,COUNTER)
    for name in ['ডেমো কেক','ডেমো কেক','ডেমো পাউরুটি']: press(page,name,exact=False)
    says(page,'৳১৪০'); press(page,t('ap.sale.cash')); page.locator('#given').fill('২০০'); says(page,'৳৬০'); press(page,t('ap.sale.take')); says(page,'৳৬০'); done('sale',page)
    receipt=page.locator('#app').get_by_role('link',name=t('ap.sale.seeVoucher'),exact=True).first.get_attribute('href')[2:]

    # ------------------------------------------------------------------ all of it back: another person agrees first, then the goods, then the cash
    page=open_(CLERK,receipt); press(page,t('ap.sale.takeBack')); page.locator('#reason').fill('কাল্পনিক: ভুল মাল'); press(page,t('ap.desk.ask')); approve()
    page=open_(CLERK,receipt); press(page,t('ap.sale.takeBack')); says(page,t('ap.sale.did.BACK')); press(page,'৳১৪০',exact=False); shot(page,'cash-back')
    page=open_(CLERK,receipt); assert not page.locator('#app').get_by_role('button',name='৳১৪০').count(),'the cash is given back once'; done('taken_back')

    # ------------------------------------------------------------------ three cakes on credit to a customer with a name; one comes back, and the rest is paid
    page=open_(CLERK,COUNTER)
    for _ in range(3): press(page,'ডেমো কেক',exact=False)
    choose(page,'#customer','রহিম'); press(page,t('ap.sale.credit')); says(page,'৳১৫০'); done('on_credit',page)
    owed=page.locator('#app').get_by_role('link',name=t('ap.sale.seeVoucher'),exact=True).first.get_attribute('href')[2:]
    page=open_(CLERK,owed); press(page,t('ap.sale.partBack')); page.locator('#back-1').fill('১'); page.locator('#reason').fill('কাল্পনিক: একটা ভাঙা'); press(page,t('ap.desk.ask')); approve()
    page=open_(CLERK,owed); press(page,t('ap.sale.partNow')); says(page,'৳১০০','৳৫০'); done('part_back',page)
    page=open_(CLERK,SHOP+'/sales/S12/f/b04_record_cash_tender'); press(page,'DEMO-',exact=False); press(page,t('ap.sale.take')); says(page,'৳১০০'); done('credit_paid',page)

    # ------------------------------------------------------------------ the Owner adds a safe to the shop, and the clerk puts money of the drawer into it
    page=open_(OWNER,SHOP+'/business/f/configure_location'); choose(page,'#app select[required]:not([id])','ডেমো শাখা ১'); page.locator('#ap-input-location_code').fill('SAFE-1'); page.locator('#ap-input-location_kind').select_option('SAFE')
    press(page,t('ap.check')); says(page,t('ap.saved')); done('safe',page)
    page=open_(CLERK,DRAWER); press(page,t('ap.sale.hand')); page.locator('#hand').select_option(index=1); page.locator('#handed').fill('১২০'); press(page,t('ap.sale.do.HAND')); says(page,'৳১২০'); press(page,t('ap.sale.do.HAND'))
    says(page,t('ap.sale.no.till')); refusal('b04_record_cash_handover')                                                                                       # 100 is there: more than that does not leave it
    press(page,t('ap.sale.hand')); page.locator('#hand').select_option(index=1); page.locator('#handed').fill('৭০'); press(page,t('ap.sale.do.HAND')); says(page,'৳৭০'); press(page,t('ap.sale.do.HAND')); says(page,t('ap.sale.did.HAND')); done('handover',page)

    # ------------------------------------------------------------------ one more sale, the drawer counted, and what the Owner reads of the day
    page=open_(CLERK,COUNTER); press(page,'ডেমো কেক',exact=False); press(page,t('ap.sale.cash')); press(page,t('ap.sale.take'))
    # ------------------------------------------------------------------ one dozen of the eggs is billed, and the Owner pays that bill by hand out of the clerk's drawer: a voucher, another person, then the money
    page=open_(OWNER,B+'/buying/B19/f/b04_match_supplier_invoice')
    if page.get_by_role('button',name='PO-').count(): press(page,'PO-',exact=False)
    page.locator('#billNo').fill('DEMO-INV-2'); page.locator('#billDate').fill(page.evaluate("new Date(Date.now()+6*3600000).toISOString().slice(0,10)")); expect(page.locator('#app .ap-buy-line')).to_have_count(1); says(page,'ডিম','২৪ ডজন (২৮৮ পিস)'); shot(page,'bill-dozen')
    page.locator('#bill-0-qty').fill('১'); page.locator('#bill-0-price').fill('৬০'); press(page,t('ap.desk.reviewReceipt')); says(page,'৳৬০'); press(page,t('ap.desk.saveBill')); says(page,t('ap.desk.billPosted')); done('bill_two',page)
    page.wait_for_timeout(6000)                                                          # untouched, the voucher says five seconds ago; the bill comes first
    CASH=SHOP+'/money/S13/f/supplier_cash'; page=open_(OWNER,CASH); press(page,'সরবরাহকারী',exact=False); press(page,t('ap.desk.payAll')); press(page,t('ap.desk.reviewReceipt')); says(page,'৳৬০'); press(page,t('ap.cost.saveVoucher'))
    says(page,t('ap.cost.voucherSaved')); shot(page,'cash-voucher'); press(page,t('ap.desk.ask')); approve()
    page=open_(OWNER,CASH); page.locator('#app .ap-order').filter(has_text='অনুমোদন হয়েছে').first.click(); calm(page); press(page,t('ap.desk.payNow')); says(page,t('ap.desk.paid')); shot(page,'cash-done')
    page=open_(OWNER,CASH); says(page,t('ap.hand.past'),'DEMO-INV-','৳৬০',t('ap.desk.nothingOwed')); done('cash_paid',page)
    # ------------------------------------------------------------------ the supplier gives those 60 back: the payment is taken off its bill, then taken back whole into the drawer that runs, each with another person's approval
    OFF=B+'/money/B41/f/paid_bills'; BACK=B+'/money/B41/f/payments_back'; page=open_(OWNER,BACK); page.locator('#app .ap-order').filter(has_text='৳৬০').first.click(); calm(page); says(page,t('ap.no.backOnBills')); shot(page,'back-on-bill')
    page=open_(OWNER,OFF); page.locator('#app .ap-order').filter(has_text='৳৬০').first.click(); calm(page); page.locator('#reason').fill('সরবরাহকারী টাকা ফেরত দিয়েছেন (কাল্পনিক)'); press(page,t('ap.desk.ask')); says(page,t('ap.desk.waitingWhy')); approve()
    page=open_(OWNER,OFF); page.locator('#app .ap-order').filter(has_text='অনুমোদন হয়েছে').first.click(); calm(page); press(page,t('ap.read.b04_reverse_tender_allocation')); says(page,t('ap.off.done')); done('off_bill',page)
    page=open_(OWNER,BACK); page.locator('#app .ap-order').filter(has_text='৳৬০').first.click(); calm(page); page.locator('#way').select_option('MONEY_BACK'); calm(page); page.locator('#reason').fill('সরবরাহকারী টাকা ফেরত দিয়েছেন (কাল্পনিক)'); shot(page,'back-ask')
    press(page,t('ap.desk.ask')); says(page,t('ap.desk.waitingWhy')); approve()
    page=open_(OWNER,BACK); page.locator('#app .ap-order').filter(has_text='অনুমোদন হয়েছে').first.click(); calm(page); press(page,t('ap.read.reverse_supplier_payment')); says(page,t('ap.payback.done')); shot(page,'back-done')
    page=open_(OWNER,BACK); says(page,t('ap.payback.past'),'৳৬০'); done('money_back',page)
    page=open_(OWNER,CASH); says(page,'৳৬০'); press(page,'সরবরাহকারী',exact=False); says(page,'DEMO-INV-'); shot(page,'owed-again')
    # 80 was in the drawer, 60 of it went to the supplier and came back
    page=open_(CLERK,DRAWER); page.locator('#count').fill('৮০'); press(page,t('ap.sale.do.CLOSE')); press(page,t('ap.sale.do.CLOSE')); says(page,'থাকার কথা','৳৮০','৳০'); shot(page,'drawer-closed')
    page=open_(OWNER,B+'/sales/B31'); press(page,t('ap.report.daily_sales')); says(page,'৳৩৪০','৳১৯০'); done('day',page)

    # ------------------------------------------------------------------ ten cakes to the other shop (W-03): whoever sends does not receive, and a third person agrees to what is lost
    MOVES='/stock/S09/f/stock_transfers'; SHOP2=B+'/s/'+info['other']
    page=open_(OWNER,SHOP+MOVES); press(page,t('ap.move.send')); choose(page,'#to','শাখা ২'); page.locator('#sheetNo').fill('SEND-DEMO-1'); choose(page,'#send-0-item','কেক'); page.locator('#send-0-qty').fill('১০')
    press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.move.saveSend')); says(page,t('ap.move.sendSaved')); done('sent',page)
    def job(kind):
        page=open_(OWNER,SHOP2+'/people/S05/f/grant_authority_below_root'); press(page,t('ap.job.open')); choose(page,'#job-who','যিনি এন্ট্রি করেন'); page.locator('#job-kind').select_option(kind); calm(page)
        page.locator('.ap-job .ap-buy-send').click(); expect(page.locator('.ap-job')).to_contain_text(t('ap.job.finished'),timeout=60000)
    job('RECEIVER')                                                                                                      # nothing else is given for this step
    page=open_(CLERK,SHOP2+MOVES); page.locator('#app .ap-order').first.click(); calm(page); press(page,t('ap.move.take')); page.locator('#sheetNo').fill('GOT-DEMO-1'); page.locator('#part-0-qty').fill('৮')
    press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.move.saveTake')); says(page,t('ap.move.takePart')); done('arrived',page)
    page=open_(OWNER,SHOP+MOVES); page.locator('#app .ap-order').first.click(); calm(page); press(page,t('ap.move.settle')); page.locator('#kind').select_option(label=t('ap.move.kind.LOST')); calm(page)
    page.locator('#part-0-qty').fill('২'); page.locator('#reason').fill('কাল্পনিক: পথে নষ্ট'); page.locator('#sheetNo').fill('LOST-DEMO-1'); press(page,t('ap.desk.ask')); approve()
    page=open_(OWNER,SHOP+MOVES); page.locator('#app .ap-order').filter(has_text='অনুমোদন হয়েছে').first.click(); calm(page); press(page,t('ap.move.saveSettle')); says(page,t('ap.move.settleSaved')); done('settled',page)

    # ------------------------------------------------------------------ three of the cakes that arrived, over the counter of the second shop
    job('SELLER'); page=open_(CLERK,SHOP2+'/money/S13/f/b04_manage_cash_shift'); page.locator('#count').fill('০'); press(page,t('ap.sale.do.OPEN')); press(page,t('ap.sale.do.OPEN'))
    page=open_(CLERK,SHOP2+'/sales/S12/f/commit_order')
    for _ in range(3): press(page,'ডেমো কেক',exact=False)
    says(page,'৳১৫০'); press(page,t('ap.sale.cash')); page.locator('#given').fill('২০০'); press(page,t('ap.sale.take')); says(page,'৳৫০'); done('showroom',page)
`;

// ============================================================================ the second walk: goods made here
const ROUTE=readdirSync(new URL('../migrations/',import.meta.url)).some(f=>/^\d{3}_b04_eng_recipe_default\.sql$/.test(f));
const MAKING_STEPS=['method','opening','makes','made_here','change_rule','changed','recipe_rule',...ROUTE?['recipe','order','taken','made','sent','arrived','settled','sold']:['stopped'],'books','next_release'];
const MAKES=STOCK_RULE+String.raw`
    import datetime
    SHOP2=B+'/s/'+info['other']; MAKE,MOVE=t('ap.home.step.making'),t('ap.home.step.transfer'); GOODS=B+'/items/B07/f/item_settings'
    def row(who,name): return open_(who,B).locator('#app li[data-state]').filter(has=pages[who].locator('.ap-row-name',has_text=name)).first
    def step(who,name):
        link=row(who,name).locator('a.ap-button'); expect(link).to_have_count(1); link.click(); calm(pages[who]); return pages[who]
    def first(page,words=''): page.locator('#app .ap-order').filter(has_text=words).first.click(); calm(page)
    def over(name): expect(row(OWNER,name)).to_contain_text(t('ap.home.state.DONE'))
    def until(who,name,words):
        for n in range(60):
            if words in row(who,name).inner_text(): return
            pages[who].wait_for_timeout(2000)
        raise AssertionError((name,words,row(who,name).inner_text()))

    # ------------------------------------------------------------------ the first stock: flour, sugar, bread and biscuits, and no cake
    page=turn(CLERK)
    for n,(shop,item,qty,price) in enumerate([('১','ময়দা','১০০','৬০'),('১','চিনি','৪০','১১০'),('২','ময়দা','৩০','৬২'),('১','পাউরুটি','৬০','১৫'),('১','বিস্কুট','১০','১৮০')]):
        if n: press(page,t('ap.addItem'))
        choose(page,f'#open-{n}-place','শাখা '+shop); choose(page,f'#open-{n}-item',item); page.locator(f'#open-{n}-qty').fill(qty); page.locator(f'#open-{n}-price').fill(price)
    press(page,t('ap.desk.reviewReceipt')); says(page,'১৪,৯৬০'); press(page,t('ap.open.save'))
    page=turn(OWNER); press(page,t('ap.desk.ask')); approve(); page=turn(OWNER); press(page,t('ap.desk.postOpening')); says(page,t('ap.desk.openingPosted').split('{')[0]); done('opening',page)

    # ------------------------------------------------------------------ this shop makes goods, and the cake is one of them
    page=step(OWNER,MAKE); press(page,t('ap.desk.change'),exact=False); page.locator('#mode').select_option('true'); calm(page); page.locator('#reason').fill('কাল্পনিক: এই দোকান নিজে বানায়'); press(page,t('ap.desk.save')); says(page,t('ap.opt.saved')); done('makes',page)
    for good in ['কেক','বিস্কুট']:                                                                                       # the home leads to the first one and asks for no second
        page=step(OWNER,MAKE) if good=='কেক' else open_(OWNER,GOODS); page.locator('#app li').filter(has_text='ডেমো '+good).get_by_role('button').first.click(); calm(page); page.locator('#use-make').check(); press(page,t('ap.desk.save')); says(page,t('ap.goods.saved').replace('{name}','ডেমো '+good))
    done('made_here',page)
    page.wait_for_timeout(2500)                                                                                          # it is in force a moment later

    # ------------------------------------------------------------------ a rule of its own for goods that become other goods, and one for recipes: each by the people of the first rule
    def rule(who,name):
        page=open_(who,METHOD); page.locator('#app select:not(#ap-form-language)').first.select_option(label=t(name)); calm(page); return page
    def in_force(name,home=False):                                                                                       # home: the clerk is led there by the home of the business
        way=lambda: step(CLERK,MAKE) if home else rule(CLERK,name)
        page=rule(CLERK,name); press(page,t('ap.method.paperNow')); page.locator('#app input[type=checkbox]').check(); press(page,t('ap.method.proofNow'))
        page=rule(CHECKER,name); page.locator('#reason').fill(WHY); press(page,t('ap.method.yes')); page=rule(REGISTRAR,name); press(page,t('ap.method.listNow'))
        page=way(); press(page,t('ap.desk.ask'),exact=False); approve(); page=way(); press(page,t('ap.method.startNow')); return page
    done('change_rule',in_force('ap.method.change'))

    # ------------------------------------------------------------------ five kilos of flour become four and a half of biscuits, half a kilo is lost; no recipe says so, so another person agrees
    page=open_(OWNER,SHOP+'/production/PB3/f/transform_lot')
    for n in range(60):                                                                                                  # the rule begins at the time it was given, a minute or two later
        if page.locator('#in-0-item').count(): break
        page.wait_for_timeout(2000); page=open_(OWNER,SHOP+'/production/PB3/f/transform_lot')
    page.wait_for_timeout(2500)                                                                                          # untouched, the time is two seconds ago: that must not be before the rule began
    choose(page,'#in-0-item','ময়দা'); page.locator('#in-0-qty').fill('৫'); choose(page,'#out-0-item','বিস্কুট'); page.locator('#out-0-qty').fill('৪.৫')
    says(page,'০.৫'); page.locator('#lost-0').fill('০.৫'); says(page,t('ap.change.even')); page.locator('#sheetNo').fill('CHANGE-DEMO-1'); press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.desk.ask')); approve()
    page=open_(OWNER,SHOP+'/production/PB3/f/transform_lot'); first(page); press(page,t('ap.change.save')); says(page,t('ap.change.saved')); done('changed',page)

    page=in_force('ap.method.recipe',home=True); done('recipe_rule',page)
`;
const STOPPED=String.raw`
    until(OWNER,MAKE,t('ap.home.state.HELD')); expect(row(OWNER,MAKE)).to_contain_text(t('ap.home.why.REVIEW_ROUTE_MISSING')); expect(row(OWNER,MAKE).locator('a.ap-button, button')).to_have_count(0); done('stopped',pages[OWNER])
`;
const MADE=String.raw`
    until(OWNER,MAKE,t('ap.home.task.RECIPE'))

    # ------------------------------------------------------------------ ten cakes from two kilos of flour and one of sugar: 230, so 23 for a cake
    page=step(OWNER,MAKE); press(page,t('ap.recipe.new'),exact=False); choose(page,'#good','কেক'); page.locator('#yields').fill('১০'); choose(page,'#line-0-item','ময়দা'); page.locator('#line-0-qty').fill('২')
    press(page,t('ap.addItem')); choose(page,'#line-1-item','চিনি'); page.locator('#line-1-qty').fill('১')
    starts=datetime.datetime.now(datetime.timezone.utc).replace(second=0,microsecond=0)+datetime.timedelta(minutes=2)
    page.locator('#from').fill((starts+datetime.timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M')); page.locator('#reason').fill('কাল্পনিক রেসিপি: এক দফায় ১০টা কেক'); press(page,t('ap.desk.ask')); approve()
    page=step(OWNER,MAKE); first(page,'কেক'); press(page,t('ap.recipe.publish')); says(page,t('ap.recipe.saved')); done('recipe',page)
    until(OWNER,MAKE,t('ap.home.task.RELEASE'))

    # ------------------------------------------------------------------ the order, its materials, and what came of them
    def making():
        page=step(OWNER,MAKE); page.locator('#site').select_option(label='ডেমো শাখা ১'); calm(page); return page
    page=making(); choose(page,'#recipe','কেক'); page.locator('#plan').fill('১০'); press(page,t('ap.make.open')); says(page,t('ap.make.opened')); done('order',page)
    page=making(); first(page); press(page,t('ap.make.take')); page.locator('#sheetNo').fill('ISS-DEMO-1'); press(page,t('ap.make.fill')); press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.make.saveTake')); says(page,t('ap.make.takeSaved')); done('taken',page)
    page=making(); first(page); press(page,t('ap.make.finish')); page.locator('#good').fill('১০'); page.locator('#sheetNo').fill('MADE-DEMO-1'); press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.make.saveMade')); says(page,t('ap.make.madeSaved')); done('made',page)
    over(MAKE)

    # ------------------------------------------------------------------ all ten to the showroom; the home names what the clerk still needs, the Owner gives it, eight arrive
    page=step(OWNER,MOVE); choose(page,'#to','শাখা ২'); page.locator('#sheetNo').fill('SEND-DEMO-1'); choose(page,'#send-0-item','কেক'); page.locator('#send-0-qty').fill('১০'); press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.move.saveSend')); done('sent',page)
    given=0
    while True:
        give=row(OWNER,MOVE).get_by_role('button',name=t('ap.home.giveOpen'),exact=True)
        if not give.count(): break
        given+=1; assert given<8,'the home asks for one right after another without end'
        give.click(); calm(pages[OWNER]); press(pages[OWNER],t('ap.check'))
    assert given,'the clerk held every right before the home named one'
    page=step(CLERK,MOVE); first(page); press(page,t('ap.move.take')); page.locator('#sheetNo').fill('GOT-DEMO-1'); page.locator('#part-0-qty').fill('৮'); press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.move.saveTake')); says(page,t('ap.move.takePart')); done('arrived',page)
    page=step(OWNER,MOVE); first(page); press(page,t('ap.move.settle')); page.locator('#kind').select_option(label=t('ap.move.kind.LOST')); calm(page)
    page.locator('#part-0-qty').fill('২'); page.locator('#reason').fill('কাল্পনিক: পথে নষ্ট'); page.locator('#sheetNo').fill('LOST-DEMO-1'); press(page,t('ap.desk.ask')); approve()
    page=step(OWNER,MOVE); first(page,'অনুমোদন হয়েছে'); press(page,t('ap.move.saveSettle')); says(page,t('ap.move.settleSaved')); done('settled',page); over(MOVE)

    # ------------------------------------------------------------------ three of the made cakes over the counter of the showroom, 200 in the hand, 50 back
    for kind in ['SELLER','PRICES']:
        page=open_(OWNER,SHOP2+'/people/S05/f/grant_authority_below_root'); press(page,t('ap.job.open')); choose(page,'#job-who','যিনি এন্ট্রি করেন'); page.locator('#job-kind').select_option(kind); calm(page)
        page.locator('.ap-job .ap-buy-send').click(); expect(page.locator('.ap-job')).to_contain_text(t('ap.job.finished'),timeout=60000)
    page=open_(CLERK,B+'/parties/B10/f/register_party'); page.locator('#ap-input-party_name').fill('খুচরা খদ্দের (কাল্পনিক)'); page.locator('#ap-input-role_key').select_option('customer'); press(page,t('ap.check'))
    page=open_(CLERK,B+'/sales/B32/f/set_sales_settings'); choose(page,'#walkIn','খুচরা খদ্দের'); choose(page,'#customer_credit_allowed',t('ap.sc.yes')); press(page,t('ap.desk.save'))
    page=open_(CLERK,B+'/sales/B32/f/prepare_price_list'); press(page,t('ap.sale.firstList'))
    for name,price in [('কেক','৫০'),('পাউরুটি','৪০'),('বিস্কুট','৩০০')]: page.get_by_label(re.compile(name)).first.fill(price)
    press(page,t('ap.sale.saveList')); press(page,t('ap.sale.publish'))
    page=open_(CLERK,SHOP2+'/money/S13/f/b04_manage_cash_shift'); page.locator('#count').fill('০'); press(page,t('ap.sale.do.OPEN')); press(page,t('ap.sale.do.OPEN'))
    page=open_(CLERK,SHOP2+'/sales/S12/f/commit_order')
    for _ in range(3): press(page,'ডেমো কেক',exact=False)
    says(page,'৳১৫০'); press(page,t('ap.sale.cash')); page.locator('#given').fill('২০০'); press(page,t('ap.sale.take')); says(page,'৳৫০'); done('sold',page)
`;

// Both walks are at work at the same time, each with a database, an app and phones of its own: most of a walk is waiting (a rule begins a minute later).
const FILE='tests/app-demo-walk.test.mjs';
if (process.argv.length===2) {
  const walks=Object.fromEntries(['bought','made'].map(w=>[w,promisify(execFile)(process.execPath,[fileURLToPath(import.meta.url),'walk',w],{maxBuffer:1<<26})]));
  for (const w of Object.values(walks)) w.catch(()=>{});                                                                 // each is asked for by its own test below
  const walked=async w=>{ const {stdout,stderr}=await walks[w].catch(e=>{ throw new Error('the walk "'+w+'" stopped\n'+e.stderr); }); if (stderr) console.error(stderr); return JSON.parse(stdout); };
  test('The demo path on a phone, pressed and written by its own five people from the opening stock to the end of the day',async()=>{
    assert.deepEqual(await walked('bought'),Object.fromEntries(STEPS.map(k=>[k,'DONE'])));
  });
  test('Goods made on the demo bakery, on a phone by its own five people: '+(ROUTE?'cakes from flour and sugar, sent to the showroom and sold there':'the way ends where nobody can agree the first recipe, and the home says so'),async()=>{
    assert.deepEqual(await walked('made'),Object.fromEntries(MAKING_STEPS.map(k=>[k,'DONE'])));
  });
}
else if (process.argv[2]==='walk') process.stdout.write(JSON.stringify(withPostgres(FILE,[process.argv[3]])));
else if (process.argv[3]==='bought') await walkDemo(process.argv[2],WALK,async({books,left,nextRelease,result})=>{
  assert.deepEqual(books,{1100:'300',1200:'-3500',1300:'20060',1400:'200',2100:'-1380',2200:'-60',2300:'-120.5',3100:'-15560',4100:'-300',5100:'180',5200:'60',5500:'120.5'});
  assert.deepEqual([left('ডেমো কেক'),left('ডেমো পাউরুটি'),left('ডেমো ডিম'),left('ডেমো ময়দা'),left('ডেমো ময়দা','DEMO-2'),left('ডেমো কেক','DEMO-2')],['7','60','288','150','30','5']);
  result.books='DONE';
  await nextRelease();result.next_release='DONE';
});
else await walkDemo(process.argv[2],MAKES+(ROUTE?MADE:STOPPED),async({books,left,nextRelease,result})=>{
  // 14,960 at first, 230 of it became ten cakes; 46 was lost on the way and 69 was sold. Goods in making (1600) and goods on the way (1700) are back at nothing
  // five kilos of flour became four and a half of biscuits, half a kilo was lost: the worth of the flour is in the biscuits, so the stock is worth what it was
  assert.deepEqual([left('ডেমো ময়দা'),left('ডেমো বিস্কুট')],[ROUTE?'93':'95','14.5']);
  assert.deepEqual(books,!ROUTE?{1300:'14960',3100:'-14960'}:{1100:'150',1300:'14845',3100:'-14960',4100:'-150',5100:'69',5200:'46'});
  if(ROUTE)assert.deepEqual([left('ডেমো কেক'),left('ডেমো কেক','DEMO-2'),left('ডেমো চিনি')],['0','5','39']);
  result.books='DONE';
  await nextRelease();result.next_release='DONE';
});
