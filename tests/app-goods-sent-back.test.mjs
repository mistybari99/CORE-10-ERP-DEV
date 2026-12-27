// Goods go back to the supplier they came from (C-205, K-220, #537, #548), on the page and on the real server: which goods of which delivery, how much, in what condition and why, the paper, another person's approval.
// What they are worth and what the supplier then owes nobody types. Synthetic data only, in a throwaway PostgreSQL. It runs where the server names the deliveries of which something can go back.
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

if (process.argv.length===2 && CONSOLE_OPS.supplier_returns) {
  test('Goods go back to the supplier, billed or not, with the reason and another person, on the page and the real server',()=>{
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
    def person(user=None):
        page=browser.new_context(viewport=dict(width=390,height=844),device_scale_factor=2 if os.getenv('APP_SHOTS') else 1).new_page()
        page.set_default_timeout(15000)
        page.on('pageerror',lambda e:errors.append(str(e)))
        own=session if not user else json.dumps(dict(json.loads(session),access_token=user['token'],user=dict(json.loads(session)['user'],id=user['subject'])))
        page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(own)+");localStorage.setItem('core10.language','BN')")
        return page
    page=person(); app=page.locator('#app')
    sent=[]
    page.on('request',lambda x:sent.append(dict(op=x.url.split('/')[-1],**json.loads(x.post_data))) if x.method=='POST' and '/api/v1/workspace/' in x.url else None)
    tap=lambda key:page.get_by_role('button',name=w(key),exact=True).click()
    says=lambda text:expect(app).to_contain_text(text)
    silent=lambda text:expect(app).not_to_contain_text(text)
    def shot(name,page=page):
        text=page.inner_text('#app')
        assert not re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-|UTC|undefined|NaN|[A-Z]+_[A-Z]+',text),text
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-sentback-{name}-{width}.png'),full_page=width==390)
            page.set_viewport_size(dict(width=390,height=844))
    def answer(op,key):
        with page.expect_response(origin+'/api/v1/workspace/'+op) as got: tap(key)
        assert got.value.status==200,got.value.text()
    def tell(message,answer='done'):
        server.stdin.write(message+'\n'); server.stdin.flush()
        said=json.loads(server.stdout.readline()); assert said==answer,said
    card=lambda text:page.locator('.ap-cards .ap-order',has_text=text)
    send=page.get_by_role('button',name=w('ap.read.b04_return_supplier_goods'),exact=True)
    base=origin+'/#/b/'+info['business']+'/buying/B20'
    alert=app.locator('[role=alert]').first
    page.goto(base)
    app.locator('a[href$="/f/supplier_returns"]').first.click()
    # A delivery is known by its supplier and the number on its paper; what lies in it stands there too. Goods bought at the market are in the same list.
    orders=page.locator('.ap-cards .ap-order')
    expect(orders).to_have_count(3); expect(card('DN-১')).to_contain_text('Synthetic mill'); expect(card('DN-১')).to_contain_text('Synthetic eggs'); expect(card('M-১')).to_contain_text(w('ap.read.direct_purchases')); shot('list')
    card('DN-১').click(); says(w('ap.sentback.fill')); says(w('ap.sentback.billed')); says('E-১')
    flour,sugar=page.locator('.ap-card',has_text='Synthetic flour'),page.locator('.ap-card',has_text='Synthetic sugar')
    amount=lambda goods:goods.locator('input[inputmode=decimal]')
    # Nothing is asked for that the system knows, and what is wrong is said before anything is sent.
    tap('ap.desk.ask'); expect(alert).to_contain_text(w('ap.sentback.nothing'))
    # Kilos stand on the shelf and bags are written: the most is said in the unit that is chosen, and follows it.
    most=lambda n,all=None:w('ap.sentback.most').replace('{n}',n)+(' '+w('ap.sentback.mostAll').replace('{n}',all) if all else '')
    hint,unit=flour.locator('.ap-field small').first,flour.locator('select[id$=unit]'); expect(flour).to_contain_text('১০০ কেজি')
    expect(hint).to_have_text(most('৪ বস্তা','১০০ কেজি')); bags=unit.input_value(); unit.select_option(label='কেজি'); expect(hint).to_have_text(most('১০০ কেজি'))
    # What is wrong is said of the goods it is about, and the unit that was chosen is still chosen.
    amount(flour).fill('101'); tap('ap.desk.ask'); expect(alert).to_contain_text(w('ap.sentback.of').replace('{goods}','Synthetic flour').replace('{what}',most('১০০ কেজি'))); expect(unit.locator('option:checked')).to_have_text('কেজি')
    page.locator('.ap-sheet select').first.select_option('EN'); expect(unit.locator('option:checked')).to_have_text('kg'); page.locator('.ap-sheet select').first.select_option('BN'); expect(unit.locator('option:checked')).to_have_text('কেজি')
    unit.select_option(bags); amount(flour).fill('5'); tap('ap.desk.ask'); expect(alert).to_contain_text(most('৪ বস্তা','১০০ কেজি')+' '+w('ap.no.sentMuch')); amount(flour).scroll_into_view_if_needed(); shot('most')
    amount(flour).fill('1'); tap('ap.desk.ask'); expect(alert).to_contain_text(w('ap.sentback.conditionRule'))
    flour.locator('select[id$=condition]').select_option('DAMAGED'); amount(sugar).fill('5.5'); sugar.locator('select[id$=condition]').select_option('SPOILED')
    tap('ap.desk.ask'); expect(alert).to_contain_text(w('ap.sentback.reasonHint')); page.locator('#reason').fill('বস্তা ভেজা এসেছিল')
    tap('ap.desk.ask'); expect(alert).to_contain_text(w('ap.desk.sheetRule')); page.locator('#sheetNo').fill('SR-1'); shot('fill')
    assert not [x for x in sent if x['op'] in ('open_stock_sheet','request_supplier_return_approval')]
    answer('request_supplier_return_approval','ap.desk.ask'); says(w('ap.desk.waitingWhy')); says('১,৫৫০'); says(w('ap.sentback.owes')); says('৫৫০'); says('বস্তা ভেজা এসেছিল'); expect(send).not_to_have_class(re.compile('ap-buy-send')); shot('asked')
    # Who agrees reads the delivery, each of the goods beside what came, the condition, the reason and the number of the paper.
    other=person(info['readers']['rev2']); other.goto(origin+'/#/o/approvals/O06'); other.locator('.ap-review a[href*="/review_subject/"]').first.click(); subject=other.locator('.ap-subject')
    for text in ('Synthetic mill','DN-১','Synthetic flour','Synthetic sugar',w('ap.desk.condition.DAMAGED'),w('ap.desk.condition.SPOILED'),w('ap.sentback.howMuch'),w('ap.sentback.came'),'বস্তা ভেজা এসেছিল','SR-১','১,৫৫০'): expect(subject).to_contain_text(text)
    expect(subject).not_to_contain_text(w('ap.desk.unnamed')); shot('read',other); other.context.close()
    tell('approve rev2')
    # The page is closed before the work is done: it is still there, once, and its paper is not offered for another return.
    page.goto(origin+'/#/b/'+info['business']); page.goto(base+'/f/supplier_returns'); page.reload()
    asked=page.locator('.ap-desk-asked .ap-order'); expect(asked).to_have_count(1); expect(asked).to_contain_text(w('ap.desk.asked.APPROVED'))
    page.locator('.ap-cards .ap-order',has_text='DN-১').last.click(); expect(flour).to_contain_text(w('ap.sentback.askedHere')); expect(page.locator('#sheet')).to_have_count(0); tap('ap.back')
    asked.click(); says(w('ap.desk.approved')); expect(send).to_have_class(re.compile('ap-buy-send')); shot('approved')
    # The Owner reads that it is approved and whose turn it is, and has nothing to press.
    other=person(info['readers']['maker']); other.goto(base+'/f/supplier_returns'); mine=other.locator('.ap-desk-asked'); expect(mine).to_contain_text('DN-১'); expect(mine).to_contain_text(w('ap.desk.asked.APPROVED')); expect(mine.locator('button')).to_have_count(0); other.context.close()
    tell('books',{'1300':'9170','2000':'-3000','2100':'-6170'})
    answer('b04_return_supplier_goods','ap.read.b04_return_supplier_goods'); says(w('ap.sentback.done')); shot('done')
    tell('books',{'1300':'7620','2000':'-3000','2100':'-4620'})
    said=[x for x in sent if x['op'] in ('request_supplier_return_approval','b04_return_supplier_goods')]; plain=lambda x:{k:v for k,v in x['input'].items() if k!='valid_until'}
    assert [x['op'] for x in said]==['request_supplier_return_approval','b04_return_supplier_goods'] and plain(said[0])==plain(said[1]) and all(x['scope_id']==info['root'] for x in said),said
    assert {x['scope_id'] for x in sent if x['op'] in ('open_stock_sheet','register_stock_sheet')}=={info['shop']}
    # What went back is in the list of movements under its own name, and the delivery it came with is not taken back before it.
    tap('ap.read.supplier_returns'); past=page.locator('.ap-rows li'); expect(past).to_have_count(1); expect(past).to_contain_text('SR-১'); expect(past).to_contain_text(w('ap.sentback.owed')); shot('after')
    page.goto(origin+'/#/b/'+info['business']+'/stock/B30/f/b04_reverse_stock_movement/'+info['movement']); says(w('ap.no.goodsSent')); shot('delivery')
    page.goto(origin+'/#/b/'+info['business']+'/stock/B30'); says(w('ap.desk.source.SUPPLIER_RETURN')); says(w('ap.desk.wentBack')); shot('movements')
    other=person(info['readers']['maker']); other.goto(origin+'/#/b/'+info['business']+'/buying/B18'); expect(other.locator('#app')).to_contain_text(w('ap.desk.source.SUPPLIER_RETURN')+' ২৫ '); shot('receipts',other); other.context.close()
    # Two requests for the same goods: once one is carried out, the other says why it is of no use any more, and is asked again with the words already there.
    def ask(qty,paper,note='DN-১',goods=None):
        page.goto(origin+'/#/b/'+info['business']); page.goto(base+'/f/supplier_returns'); page.reload(); page.locator('.ap-cards .ap-order',has_text=note).last.click()
        goods=goods or flour; amount(goods).fill(qty); goods.locator('select[id$=condition]').select_option('WRONG_GOODS'); page.locator('#reason').fill('অন্য জাতের ময়দা'); page.locator('#sheetNo').fill(paper)
        answer('request_supplier_return_approval','ap.desk.ask'); says(w('ap.desk.waitingWhy')); tell('approve rev2')
    ask('3','SR-2'); ask('1','SR-3'); tap('ap.desk.checkApproval'); answer('b04_return_supplier_goods','ap.read.b04_return_supplier_goods'); says(w('ap.sentback.done')); tap('ap.read.supplier_returns')
    expect(asked).to_have_count(1); expect(page.locator('.ap-desk-asked')).to_contain_text(w('ap.no.sentMuch')); asked.click(); says(w('ap.no.sentMuch')); expect(send).to_have_count(0); shot('too-much')
    tap('ap.desk.askNew'); expect(amount(flour)).to_have_value('৩'); expect(page.locator('#reason')).to_have_value('অন্য জাতের ময়দা'); expect(page.locator('#sheet option:checked')).to_contain_text('SR-২')
    tap('ap.desk.ask'); expect(alert).to_contain_text(w('ap.no.sentMuch')); amount(flour).fill('২'); answer('request_supplier_return_approval','ap.desk.ask'); tell('approve rev2'); tap('ap.desk.checkApproval'); answer('b04_return_supplier_goods','ap.read.b04_return_supplier_goods')
    # All the flour is back. The lot of the eggs goes back as that lot, in grams if the person likes; what was bought at the market goes back the same way.
    tap('ap.read.supplier_returns'); page.locator('.ap-cards .ap-order',has_text='DN-১').last.click(); expect(flour).to_contain_text(w('ap.sentback.allBack')); expect(amount(flour)).to_have_count(0); shot('all-back')
    eggs=page.locator('.ap-card',has_text='Synthetic eggs'); eggs.locator('select[id$=unit]').select_option(label='গ্রাম' if eggs.locator('option',has_text='গ্রাম').count() else 'g'); ask_unit=eggs.locator('select[id$=unit]').input_value()
    amount(eggs).fill('2500'); eggs.locator('select[id$=condition]').select_option('EXPIRED'); page.locator('#reason').fill('মেয়াদ শেষ'); page.locator('#sheetNo').fill('SR-4'); answer('request_supplier_return_approval','ap.desk.ask'); says('E-১'); says('২,৫০০' if '২,৫০০' in page.inner_text('#app') else '২৫০০')
    last=[x for x in sent if x['op']=='request_supplier_return_approval'][-1]['input']['lines']; assert len(last)==1 and last[0]['uom_id']==ask_unit and last[0]['lot_id'],last
    tell('approve rev2'); tap('ap.desk.checkApproval'); answer('b04_return_supplier_goods','ap.read.b04_return_supplier_goods'); tap('ap.read.supplier_returns')
    page.locator('.ap-cards .ap-order',has_text='M-১').click(); amount(sugar).fill('2'); sugar.locator('select[id$=condition]').select_option('GOOD'); page.locator('#reason').fill('দরকার নেই'); page.locator('#sheetNo').fill('SR-5')
    answer('request_supplier_return_approval','ap.desk.ask'); says('M-১'); tell('approve rev2'); tap('ap.desk.checkApproval'); answer('b04_return_supplier_goods','ap.read.b04_return_supplier_goods')
    tap('ap.read.supplier_returns'); expect(page.locator('.ap-cards .ap-order',has_text='M-১')).to_have_count(0); expect(past).to_have_count(5); expect(asked).to_have_count(1); expect(page.locator('.ap-desk-asked')).to_contain_text(w('ap.no.sentMuch'))      # the one that is of no use stays until its time is over
    # A return written wrong is taken back from the list of movements; here it is crossed out, and the goods can go back again.
    tell('undo'); page.reload(); expect(past.filter(has_text='M-১')).to_contain_text(w('ap.sentback.undone')); expect(page.locator('.ap-cards .ap-order',has_text='M-১')).to_have_count(1); shot('undone')
    # The Owner reads all of it and is told who does it. The right without the right to hand in papers at the shop: said, and nothing was asked. No right: said.
    other=person(info['readers']['maker']); other.goto(base+'/f/supplier_returns'); expect(other.locator('#app')).to_contain_text(w('ap.sentback.askWho')); expect(other.locator('#app')).to_contain_text('DN-১'); expect(other.locator('.ap-cards .ap-order')).to_have_count(0); other.context.close()
    # An Owner who asked and gave the right away since still opens the request, reads all of it, and is told who does the rest.
    tell('owner may'); other=person(info['readers']['maker']); other.goto(base+'/f/supplier_returns'); other.locator('.ap-cards .ap-order',has_text='M-১').click(); other.locator('.ap-sheet input[inputmode=decimal]').first.fill('1'); other.locator('.ap-sheet select[id$=condition]').first.select_option('GOOD')
    other.locator('#reason').fill('মালিকের কথা'); other.locator('#sheetNo').fill('SR-8'); other.get_by_role('button',name=w('ap.desk.ask'),exact=True).click(); expect(other.locator('#app')).to_contain_text(w('ap.desk.waitingWhy')); tell('approve rev2'); tell('owner may not')
    other.goto(origin+'/#/b/'+info['business']); other.goto(base+'/f/supplier_returns'); other.reload(); other.locator('.ap-desk-asked .ap-order',has_text='M-১').click(); expect(other.locator('#app')).to_contain_text('মালিকের কথা'); expect(other.locator('#app')).to_contain_text(w('ap.sentback.askWho'))
    expect(other.get_by_role('button',name=w('ap.read.b04_return_supplier_goods'),exact=True)).to_have_count(0); shot('read-only',other); other.context.close()
    other=person(info['readers']['second']); other.goto(base+'/f/supplier_returns'); other.locator('.ap-cards .ap-order',has_text='DN-২').click(); other.locator('.ap-sheet input[inputmode=decimal]').first.fill('1'); other.locator('.ap-sheet select[id$=condition]').first.select_option('GOOD')
    other.locator('#reason').fill('পরীক্ষা'); other.locator('#sheetNo').fill('SR-9'); other.get_by_role('button',name=w('ap.desk.ask'),exact=True).click(); expect(other.locator('#app [role=alert]').first).to_contain_text(w('ap.sentback.paperWho')); shot('paper-who',other); other.context.close()
    other=person(info['readers']['rev2']); other.goto(base+'/f/supplier_returns'); expect(other.locator('#app')).to_contain_text(w('ap.desk.noRight')); expect(other.locator('#app')).not_to_contain_text('DN-'); other.context.close()
    for step in ('list','ask'):
        page.reload()
        if step=='ask': page.locator('.ap-cards .ap-order',has_text='DN-১').last.click(); expect(page.locator('#reason')).to_be_visible()
        for language in ('BN','ENG_BNG','EN'):
            page.locator('.ap-sheet select').first.select_option(language)
            expect(app).to_contain_text(words['ap.sentback.which' if step=='list' else 'ap.sentback.askWhy'][language])
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(language,width)
                assert not page.evaluate("[...document.querySelectorAll('.ap-sheet button,.ap-sheet input,.ap-sheet select,.ap-sheet textarea')].filter(x=>x.checkVisibility() && x.getBoundingClientRect().height<44).map(x=>x.outerHTML)"),(language,width)
        page.locator('.ap-sheet select').first.select_option('BN')
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-sentback-page-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_sentback_page')
        psql(run_pg.migration_sql(Path('migrations')),db='app_sentback_page')
        with subprocess.Popen(['node','tests/app-goods-sent-back.test.mjs',str(sock),'app_sentback_page'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
  const members=['maker','boss','second','owner','buyer','shop','clerk','market',...ROUTE_MEMBERS], H=await uiHarness('sk',members,{socketDir,database}), {admin,w,verify,key,S,trust}=H;
  try {
    const {A}=await H.setup({A:members});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['AuthorizePurchase']);
    await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`);
    const entity=await fixture.entity(), now=(ms=0)=>new Date(Date.now()+ms).toISOString(), until=()=>now(3600000);
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await H.bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const done=async(who,op,input,scope)=>{const r=await call(who,op,input,scope,{idempotency_key:key(op)});assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const read=async(who,op,input,scope)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body;};
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},${A.vf},'ALLOW')`;
    const leaf=randomUUID(), profile=randomUUID(), business=randomUUID(), own=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-sentback',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-sentback',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-sentback')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from) VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z')`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from) VALUES (${own},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z')`;});
    for (const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty','PublishConversion']) await A.grant('owner',action);
    const {site_id}=await done('owner','create_site',{business_id:business,site_name:'Synthetic shop',site_kind:'SHOP',site_code:'ONE',effective_from:now()});
    await done('owner','configure_location',{site_id,location_code:'STORE',location_kind:'STORE',effective_from:now()});
    const [{shop}]=await admin`SELECT id shop FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${site_id}`, [{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${site_id}`;
    const unit=async(code,digits)=>(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${code},'MASS',${digits}::integer) AS id`)[0].id, kg=await unit('kg',3), g=await unit('g',0), bag=await unit('bag',0), items={};
    for (const name of ['flour','sugar','eggs']) items[name]=(await done('owner','register_item',{item_name:'Synthetic '+name,item_kind:'GOODS',base_uom_id:kg})).item_id;
    for (const [from,n,d,item_id] of [[g,'1','1000'],[bag,'25','1',items.flour]])
      await H.as('owner',tx=>tx`SELECT * FROM api.publish_conversion(${S('owner')},${A.T}::uuid,${tx.json({from_uom_id:from,to_uom_id:kg,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:now(-1000),...(item_id ? {item_id} : {})})},${key('c')})`);
    const [{n,state}]=await admin`SELECT handler_migration n, state FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if (state==='HELD') await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'999')`;
    await grantAt('owner','SetBusinessItemProfile',own);
    for (const [name,item_id] of Object.entries(items))
      await done('owner','set_item_settings',{business_id:business,item_id,expected_revision:0,effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
        accounting_class:'INVENTORY',tracking_mode:name==='eggs' ? 'LOT' : 'BULK',expiry_required:false,stock_cost_per_site:true,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg},own);
    const party=async party_name=>(await done('owner','register_party',{party_name,role_key:'supplier'})).party_id, mill=await party('Synthetic mill'), trader=await party('Synthetic trader');
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for (const [code,kind] of [['1300','ASSET'],['2000','LIABILITY'],['2100','LIABILITY'],['5100','EXPENSE']]) account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) id`)[0].id;
    await admin.begin(async tx=>{ await tx`SET LOCAL session_replication_role=replica`;       // how the rule of the stock price is made is tested in app-method-ops
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${randomUUID()},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`; });
    await grantAt('owner','SetAccountRole',leaf);
    for (const [role_key,code] of [['INVENTORY','1300'],['GOODS_RECEIVED_NOT_INVOICED','2100'],['SUPPLIER_PAYABLE','2000'],['COST_OF_GOODS','5100']])
      await done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    for (const who of ['shop','market']) for (const action of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence']) await grantAt(who,action,shop);
    // The boss may do all of it; the second holds the right, but hands in no paper at the shop.
    for (const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence']) await grantAt('boss',action,shop);
    for (const who of ['boss','second']) await A.grant(who,'ReturnSupplierGoods');
    await A.grant('boss','ReverseStockMovement'); await A.grant('buyer','AuthorizePurchase'); await A.grant('market','RecordDirectPurchase'); await grantAt('clerk','MatchSupplierInvoice',leaf);
    await new Promise(resolve=>setTimeout(resolve,1200));     // the item settings are in force
    const approve=async who=>{
      const x=(await read(who,'reviews',{})).rows[0];
      await done(who,'review_approve',{request_id:x.request_id ?? x.id,expected_request_version:Number(x.request_version),review_stage_key:x.stage_key,request_payload_hash:x.request_payload_hash,
        route_version_id:x.route_version_id,stage_assignment_id:x.stage_assignment_id,reason:'Synthetic: checked and agreed'});
    };
    const delivered=async(note_no,lines)=>{
      const order={entity_id:entity,supplier_id:mill,currency:'XTS',approved_limit:String(lines.reduce((sum,[,q,p])=>sum+q*p,0)),lines:lines.map(([item,q,p,u=kg],i)=>({line_key:'L'+i,item_id:items[item],qty:String(q),uom_id:u,unit_price:String(p)}))};
      await done('buyer','request_purchase_approval',{...order,valid_until:until()}); for (const who of ['rev1','rev2']) await approve(who);
      const po_id=(await done('buyer','b04_authorize_purchase',order)).result_id, {intent_id}=await done('shop','open_delivery_note',{po_id,note_no,expires_at:until()},shop);
      const note_id=(await done('shop','register_delivery_note',{intent_id,po_id,note_no,captured_at:now(-200)},shop)).artifact_id, rows=(await read('buyer','purchase_orders',{po_id})).rows;
      const id=(await done('shop','b04_record_receipt_evidence',{po_id,note_id,actual_at:now(-50),receipt_lines:lines.map(([,q,,u=kg,more={}],i)=>({po_line_id:rows[i].po_line_id,uom_id:u,location_id:place,qty_received:String(q),condition:'ACCEPTED',...more}))},shop)).result_id;
      return {id,po_id};
    };
    const first=await delivered('DN-1',[['flour',4,1000,bag],['sugar',30,100],['eggs',10,200,kg,{lot_code:'E-1'}]]); await delivered('DN-2',[['sugar',5,10]]);
    // The sugar of the first delivery is billed.
    const x=await read('clerk','supplier_invoices',{entity_id:entity,po_id:first.po_id},leaf), r=x.receipt_lines[1], l=x.rows.find(z=>z.po_line_id===r.po_line_id);
    await done('clerk','b04_match_supplier_invoice',{po_id:first.po_id,supplier_id:x.supplier_id,invoice_number:'INV-1',invoice_date:now().slice(0,10),currency:x.currency,receipt_ids:[first.id],
      invoice_lines:[{po_line_id:r.po_line_id,qty:r.left_in_order_unit,unit_price:l.unit_price,tax_amount:'0',receipt_allocations:[{receipt_line_id:r.receipt_line_id,quantity:r.left,uom_id:r.base_uom_id}]}]},leaf);
    const slip={supplier_id:trader,slip_no:'M-1',total:'120'}, {intent_id}=await done('market','open_purchase_slip',{...slip,expires_at:until()},shop), slip_id=(await done('market','register_purchase_slip',{intent_id,...slip,captured_at:now(-100)},shop)).artifact_id;
    const bought={supplier_id:trader,slip_id,bought_at:now(-50),lines:[{line_key:'a',item_id:items.sugar,qty:'2',uom_id:kg,unit_price:'60',location_id:place}]};
    await done('market','request_direct_purchase_approval',{...bought,valid_until:until()}); await approve('rev1'); await done('market','b04_record_direct_purchase',bought);
    const moves=async()=>(await read('boss','stock_movements',{business_id:business})).rows;
    const movement=(await moves()).find(m=>m.source==='RECEIPT' && m.item_label==='Synthetic flour').movement_id;
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const reader=async who=>({token:await H.token(who),subject:S(who)});
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,business,root:A.R,shop,movement,readers:{rev2:await reader('rev2'),maker:await reader('maker'),second:await reader('second')},...await reader('boss')}));
    for await (const message of createInterface({input:process.stdin})) {
      let said='done';
      if (message.startsWith('approve ')) await approve(message.slice(8));
      else if (message==='owner may') { await A.grant('maker','ReturnSupplierGoods'); for (const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence']) await grantAt('maker',action,shop); }
      else if (message==='owner may not') await admin.begin(async tx=>{ await tx`SET LOCAL session_replication_role=replica`;
        const {count}=await tx`UPDATE iam.authority_grant SET valid_to=${now(-1)} WHERE tenant_id=${A.T} AND membership_id=${A.m.maker} AND action_key='ReturnSupplierGoods'`; assert.equal(count,1); });
      else if (message==='undo') {
        const m=(await moves()).find(m=>m.source==='SUPPLIER_RETURN' && m.sheet_no==='SR-5'), q={movement_id:m.movement_id,reason:'Synthetic: written wrong',evidence_id:m.evidence_id};
        await done('boss','request_stock_reversal',{...q,valid_until:until()}); for (const who of ['rev1','rev2']) await approve(who);
        await done('boss','b04_reverse_stock_movement',{...q,review_id:(await read('boss','stock_movements',{business_id:business})).rows.find(x=>x.movement_id===m.movement_id).request.review_id});
      } else {
        assert.equal(message,'books');
        said={};
        for (const code of ['1300','2000','2100']) said[code]=(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
      }
      console.log(JSON.stringify(said));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
