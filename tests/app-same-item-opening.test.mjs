// B03: follow one new product, never a fixture substitute. Synthetic socket only.
// The five sign-ins and restricted server follow app-demo-walk. Only the disposable demo uses the three checked valuation grants.
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {createRestrictedLifecycle,createRestrictedRootQueries} from '../src/restricted-runtime-postgres.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {DEMO_KEY,demoWorkspace,registerMethod,withPostgres} from '../ui/tests/lib-ui-money.mjs';

import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const WORDS=JSON.parse(readFileSync(new URL('../web/app-locales.json',import.meta.url),'utf8')).messages;
const PEOPLE=['owner','demo_clerk','demo_approver','registrar','checker'];

const HANDS=String.raw`
import json, os, re, sys
from playwright.sync_api import sync_playwright, expect

info=json.loads(sys.stdin.readline())
origin=info['origin']
t=info['words'].__getitem__
writes=[]
def observe(request):
    if 'idempotency_key' in (request.post_data or ''):
        writes.append(request.url.split('/')[-1])

def check(phase,**data):
    print(json.dumps(dict(phase=phase,**data)),flush=True)
    assert json.loads(sys.stdin.readline())==phase

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    def bakery(who,board=False):
        person=next(s for s in info['sessions'] if s['who']==who)
        user=dict(id=person['subject'],aud='authenticated',app_metadata={},user_metadata={},created_at='2026-01-01T00:00:00Z')
        session=dict(access_token=person['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,refresh_token='synthetic-not-used',user=user)
        p=browser.new_page(viewport=dict(width=390,height=844))
        p.set_default_timeout(10000)
        p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
        p.on('request',observe)
        p.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");localStorage.setItem('core10.language','BN');")
        p.goto(origin+'/#/o')
        expect(p.locator('#app')).to_contain_text('DEMO')
        p.wait_for_load_state('networkidle')
        if board: return p
        if not p.locator('.ap-path').count():
            p.locator('a[href$="/b/'+info['business']+'"]').first.click()
        expect(p.locator('.ap-path')).to_be_visible()
        p.wait_for_load_state('networkidle')
        assert p.url.endswith('/b/'+info['business'])
        return p
    p=bakery('owner')
    pending=set()
    def navigation(message):
        if message.text.startswith('M575 More '):
            route=message.text.replace(info['business'],'BUSINESS')
            print(re.sub('[0-9a-f-]{36}','ID',route),'hierarchy in flight',len(pending),file=sys.stderr,flush=True)
    p.on('request',lambda r:pending.add(r) if r.url.endswith('/workspace/hierarchy') else None)
    p.on('requestfinished',lambda r:pending.discard(r))
    p.on('requestfailed',lambda r:pending.discard(r))
    p.on('console',navigation)
    assert not writes
    check('home')
    assert p.locator('.ap-flow summary').is_visible(), 'B06 prerequisite missing: demo business Home has no workflow summary'
    p.locator('.ap-flow summary').click()
    p.locator('.ap-flow-steps a[href$="/B06"]').click()
    add=p.locator('a.ap-add:not(.ap-preview)')
    add.click()
    field=p.locator('#ap-input-item_name')
    field.fill('M575 Discard')
    p.locator('.ap-discard').click()
    add.click()
    expect(field).to_have_value('')
    assert not writes
    check('cancel')
    name='M575 Silver Rain'
    field.fill(name)
    p.select_option('#ap-input-item_kind','GOODS')
    kg=p.locator('#ap-input-base_uom_id option').filter(has_text='কেজি')
    expect(kg).to_have_count(1)
    unit=kg.get_attribute('value')
    p.select_option('#ap-input-base_uom_id',unit)
    with p.expect_response('**/workspace/register_item') as saved:
        p.locator('.ap-sheet [type=submit]').click()
    assert saved.value.ok and writes==['register_item']
    item=saved.value.json()['receipt']['item_id']
    assert item and p.locator('.ap-record-link').get_attribute('href').endswith('/items/'+item)
    check('excluded',item=item,unit=unit)
    # Keep the actual saved receipt available for the barcode shortcut.
    receipt=p.locator('.ap-master-result')
    expect(receipt.locator('.ap-next-code'),'RegisterBarcode unavailable for the new item').to_be_visible()
    receipt.locator('.ap-next-code').click()
    expect(p.locator('#ap-input-item_id')).to_have_value(item)
    expect(p.locator('#ap-input-item_id')).to_be_disabled()
    p.fill('#ap-input-code','2000000005751')
    p.select_option('#ap-input-scheme','EAN13')
    with p.expect_response('**/workspace/register_barcode') as alias:
        p.locator('.ap-sheet [type=submit]').click()
    assert alias.value.ok
    check('barcode',item=item,barcode=alias.value.json()['receipt']['barcode_id'])
    def listing(screen):
        # Capture the rendered destination at the actual tap without waiting for reload.
        p.evaluate('''() => {
            const tap = e => {
                const a = e.target.closest('[data-tab=more]');
                if (!a) return;
                console.info('M575 More tap', location.hash, a.getAttribute('href'));
                document.removeEventListener('click', tap, true);
                window.addEventListener('hashchange', () => console.info('M575 More landed',location.hash), {once:true});
            };
            document.addEventListener('click', tap, true);
        }''')
        if p.locator('.ap-shade').count(): p.locator('.ap-sheet .ap-back').click()
        p.locator('.ap-tabs [data-tab=more]').click()
        p.locator('.ap-group a[href$="/'+screen+'"]').click()
    listing('B06')
    p.locator('a[href$="/items/'+item+'"]').click()
    expect(p.locator('.ap-item-data')).to_be_visible()
    p.reload()
    assert p.url.endswith('/items/'+item)
    digits=str.maketrans('০১২৩৪৫৬৭৮৯','0123456789')
    assert p.locator('.ap-item-codes strong').inner_text().translate(digits)=='2000000005751'
    expect(p.locator('#app')).to_contain_text(name)
    expect(p.locator('#app')).to_contain_text('কেজি')
    assert writes==['register_item','register_barcode']
    check('reopened',item=item)
    listing('B07')
    p.locator('.ap-extra:not([open]) > summary').click()
    p.locator('a[href$="/item_settings"]').click()
    row=p.locator('.ap-report-row').filter(has_text='Silver Rain')
    expect(row).to_contain_text(t('ap.goods.unsaid'))
    row.get_by_role('button').click()
    p.select_option('#what','INVENTORY')
    p.locator('#use-sell').check()
    # A new loose bulk good. Never downgrade a previously tracked item.
    expect(p.locator('#kept')).to_have_value('')
    p.select_option('#kept','BULK')
    if p.locator('#sold').count(): p.select_option('#sold',unit)
    with p.expect_response('**/workspace/set_item_settings') as setting:
        p.get_by_role('button',name=t('ap.desk.save'),exact=True).click()
    assert setting.value.ok
    payload=setting.value.request.post_data_json['input']
    assert payload['item_id']==item and payload['business_id']==info['business']
    assert payload['stock_uom_id']==payload['sales_uom_id']==unit
    expect(p.locator('.ap-desk-done')).to_contain_text('Silver Rain')
    p.reload()
    expect(row).to_contain_text(t('ap.goods.sell'))
    assert writes==['register_item','register_barcode','set_item_settings']
    check('eligible',item=item,unit=unit)
    # Only after the signed valuation handoff. Enter the shop through the clerk's Home task.
    clerk=bakery('demo_clerk')
    task=clerk.locator('.ap-path li').nth(1)
    task.get_by_role('link',name=t('ap.home.do'),exact=True).click()
    place=clerk.locator('#open-0-place')
    expect(place).to_be_visible()
    place.select_option(info['store'])
    expect(place.locator('option:checked')).to_contain_text('শাখা ১')
    picker=clerk.locator('#open-0-item')
    expect(picker.locator('option[value="'+item+'"]')).to_contain_text('Silver Rain')
    picker.select_option(item)
    if clerk.locator('#open-0-unit').count(): clerk.select_option('#open-0-unit','kg')
    clerk.fill('#open-0-qty','১০')
    clerk.fill('#open-0-price','১৮০')
    clerk.get_by_role('button',name=t('ap.desk.reviewReceipt'),exact=True).click()
    summary=clerk.locator('.ap-buy-summary')
    expect(summary).to_contain_text('Silver Rain')
    expect(summary).to_contain_text('১০ কেজি')
    expect(summary).to_contain_text('১,৮০০')
    with clerk.expect_response('**/workspace/stage_opening_r1') as staged:
        clerk.get_by_role('button',name=t('ap.open.save'),exact=True).click()
    assert staged.value.ok
    assert writes[3:]==['open_evidence_intent','register_opening_source_evidence','stage_opening_r1']
    batch=staged.value.json()['receipt']['batch_id']
    check('staged',item=item,batch=batch)
    def opening():
        owner=bakery('owner')
        owner.locator('.ap-path li').nth(1).get_by_role('link',name=t('ap.home.do'),exact=True).click()
        row=owner.locator('.ap-report-row').filter(has_text='M৫৭৫ Silver Rain')
        expect(row).to_contain_text('১,৮০০')
        expect(row).to_contain_text('১০ কেজি')
        expect(owner.locator('select:has(option[value="'+batch+'"])')).to_have_value(batch)
        return owner
    owner=opening()
    with owner.expect_response('**/workspace/request_opening_approval') as ask:
        owner.get_by_role('button',name=t('ap.desk.ask'),exact=True).click()
    assert ask.value.ok and ask.value.request.post_data_json['input']['batch_id']==batch
    request=ask.value.json()['receipt']['approval_request_id']
    print('Opening requested, locating independent inbox',file=sys.stderr,flush=True)
    reviewer=bakery('demo_approver',board=True)
    reviewer.locator('a[href$="/approvals/O06"]').first.click()
    reviewer.locator('.ap-review a[href$="/review_approve/'+request+'"]').click()
    reviewer.locator('#ap-input-reason').fill('কাল্পনিক: মিলিয়ে দেখা হয়েছে')
    with reviewer.expect_response('**/workspace/review_approve') as decision:
        reviewer.get_by_role('button',name=t('ap.check'),exact=True).click()
    assert decision.value.ok and decision.value.request.post_data_json['input']['request_id']==request
    expect(reviewer.locator('#app')).to_contain_text('অ্যাপ্রুভ হয়েছে')
    check('approved',item=item,batch=batch,request=request)
    owner.close()
    owner=opening()
    post=owner.get_by_role('button',name=t('ap.desk.postOpening'),exact=True)
    # Drop only the first real response, after the server has committed.
    lost=[]
    def interrupt(route):
        response=route.fetch(max_redirects=0)
        lost.append((route.request.post_data_json,response.json()))
        route.abort()
    owner.route('**/workspace/approve_opening',interrupt,times=1)
    post.click()
    expect(owner.locator('#app')).to_contain_text(t('ap.desk.unknown'))
    original,committed=lost[0]
    assert original['input']['batch_id']==batch and original['idempotency_key']
    assert committed['receipt']['state']=='POSTED'
    with owner.expect_response('**/workspace/approve_opening') as retry:
        post.click()
    assert retry.value.ok and retry.value.request.post_data_json==original
    replay=retry.value.json()
    assert replay['status']=='REPLAYED' and replay['receipt']==committed['receipt']
    expect(owner.locator('#app')).to_contain_text(t('ap.desk.openingPosted').split('{')[0])
    check('posted',item=item,batch=batch,opened=committed['receipt'],once=original['idempotency_key'])
    # Reopen the actual stock report. Both tabs must read this item at the selected site.
    listing('B22')
    stock=p.locator('.ap-report-row').filter(has_text='Silver Rain')
    expect(stock.locator('.ap-stock-balance')).to_have_text('১০ কেজি')
    p.reload()
    expect(stock.locator('.ap-stock-balance')).to_have_text('১০ কেজি')
    expect(stock).to_contain_text('শাখা ১')
    p.get_by_role('button',name=t('ap.stockValue'),exact=True).click()
    expect(stock.locator('.ap-stock-value')).to_contain_text('১,৮০০')
    expect(stock).to_contain_text('১০ কেজি')
    check('reconciled',item=item)
    browser.close()
`;

if(process.argv.length===2) {
  test('B06 new kg item keeps its receipt identity across business settings and approved opening, replay and valuation',()=>{
    assert.deepEqual(withPostgres(fileURLToPath(import.meta.url),[]),{home:true,cancel:true,excluded:true,barcode:true,reopened:true,eligible:true,posted:true,reconciled:true});
  });
} else await walkDemo(process.argv[2]);

async function walkDemo(host) {
  assert.ok(host?.startsWith('/') && !host.includes('://'),'private Unix socket required');
  const H=await uiHarness('flow',PEOPLE.slice(1),{socketDir:host,database:'flow'}),{admin,w,verify,S,P,key,bearer}=H,result={};
  const D=await demoWorkspace(host,'flow',S('owner'));let app,child;
  try {
    // ======================================================================== the workspace and its people, as in tests/app-demo-slice1.test.mjs
    await H.setup({});await D.arm();await D.signIn();await D.bootstrap();
    await admin`INSERT INTO auth.users (id,email) VALUES (${S('demo_approver')},'demo-reviewer-a@core10-demo.test'),(${S('demo_clerk')},'demo-staff@core10-demo.test'),
      (${S('registrar')},'demo-supervisor@core10-demo.test'),(${S('checker')},'demo-reviewer-b@core10-demo.test')`;
    await D.apply(D.batch());
    const [{t:T,owner,business,site}]=await admin`SELECT t.id t,t.bootstrap_principal_id owner,b.id business,a.id site FROM sas.tenant t JOIN org.business b ON b.tenant_id=t.id AND b.setup_key='demo-seed/bakery'
      JOIN org.site a ON a.tenant_id=t.id AND a.site_code='DEMO-1' WHERE t.setup_key=${DEMO_KEY}`;

    // ======================================================================== the real app with locally signed sessions
    const tokens=new Map(),sessions=async()=>{const all=[];for(const who of PEOPLE){const token=await H.token(who);tokens.set(token,who);all.push({who,subject:S(who),token});}return all;};
    const auth={getUser:async jwt=>{const who=tokens.get(jwt);return {data:{user:who?{id:S(who),is_anonymous:false}:null},error:null};}};
    const queries={...createRestrictedRootQueries(w),registered:async id=>{const token=[...tokens].findLast(([,who])=>S(who)===id)?.[0];
      return !!token&&w.begin(async tx=>{await tx`SELECT api.bind_subject(${token})`;return (await tx`SELECT api.session_registered(${id}) AS ok`)[0].ok;});}};
    const lifecycle=createRestrictedLifecycle(w,verify,undefined,{bindSubject:true});
    // Resolve the same packaged auth client even when dependencies are hoisted outside the checkout.
    const client=new URL('./umd/supabase.js',import.meta.resolve('@supabase/supabase-js'));
    const readResource=name=>readFile(name==='auth-client.js'?client:new URL('../web/'+name,import.meta.url));
    app=createApp({sql:w,trust:H.trust,auth,queries,browserAuth:{url:'/auth/v1'}},{readResource,workspaces:a=>lifecycle.workspaces(a),workspaceConsole:createWorkspaceConsole(w,verify)});
    await new Promise((resolve,reject)=>app.once('error',reject).listen(0,'127.0.0.1',resolve));

    const [{r:R}]=await admin`SELECT id r FROM iam.scope_registry WHERE tenant_id=${T} AND scope_kind='TENANT'`;
    P.owner=owner;
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify)),now=(ms=0)=>new Date(Date.now()+ms).toISOString();
    const call=async(who,op,input,scope=R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k)=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const read=async(who,op,input={},scope=R)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body;};
    const review=async request=>{const r=(await read('demo_approver','reviews')).rows.find(x=>x.id===request||x.request_id===request);assert.ok(r,'the approver sees the request');
      await done('demo_approver','review_approve',{request_id:request,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'কাল্পনিক: মিলিয়ে দেখা হয়েছে'});};
    const [{entity}]=await admin`SELECT entity_id entity FROM org.business_entity WHERE tenant_id=${T} AND business_id=${business}`;
    const [{store}]=await admin`SELECT id store FROM org.location WHERE tenant_id=${T} AND site_id=${site} AND kind='STORE'`;
    assert.ok(PEOPLE.every(k=>P[k]));
    assert.equal(new Set(PEOPLE.map(k=>P[k])).size,5);
    // app-opening-sheet-read: disclosed comparison fixture only. No item, stock, accounts, shops or permission rows copied.
    const other=await admin.begin(async tx=>{   // FIXTURE: a second business, of another legal entity
      const e=uuid(),b=uuid();
      await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO org.legal_entity SELECT (jsonb_populate_record(x,jsonb_build_object('id',${e}::text,'legal_name','Synthetic other company','setup_key','synthetic-other'))).* FROM org.legal_entity x WHERE x.id=${entity}`;
      await tx`INSERT INTO org.business SELECT (jsonb_populate_record(x,jsonb_build_object('id',${b}::text,'name','Synthetic other business','setup_key','synthetic-other'))).* FROM org.business x WHERE x.id=${business}`;
      const [be]=await tx`SELECT string_agg(quote_ident(column_name),',') c FROM information_schema.columns WHERE table_schema='org' AND table_name='business_entity' AND is_generated='NEVER'`;
      await tx.unsafe(`INSERT INTO org.business_entity (${be.c}) SELECT ${be.c} FROM jsonb_populate_record(NULL::org.business_entity,(SELECT to_jsonb(x)-'association_period'||$1::text::jsonb FROM org.business_entity x WHERE x.business_id=$2))`,
        [JSON.stringify({id:uuid(),business_id:b,entity_id:e}),business]);
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${T},'ENTITY',${e},${now(-86400000)})`;
      return {e,b};});

    const here={business_id:business},away={business_id:other.b};
    const sheet=()=>read('demo_clerk','opening_sheet',here);
    async function isolated(item){
      const bare=await read('owner','opening_sheet',away);
      assert.equal(bare.business_id,other.b);
      assert.deepEqual([bare.places,bare.accounts,bare.goods,bare.more_goods],[[],null,[],false]);
      const separate=await read('owner','item_settings',{...away,item_id:item});
      assert.equal(separate.business.business_id,other.b);
      assert.deepEqual(separate.business.items.map(x=>[x.item_id,x.revision,x.now,x.next]),[[item,0,null,null]]);
      assert.equal((await call('demo_approver','opening_sheet',away)).status,403);
      assert.equal((await call('demo_approver','opening_sheet',here)).status,403);
    }

    async function valuation(){
      assert.equal((await sheet()).held,'OPENING_METHOD_NOT_REGISTERED');
      for(const action_key of ['RegisterRuleDefinitionEvidence','RegisterRuleDefinition','RecordEvidence'])
        await done('owner','grant_authority',{subject_id:P.demo_clerk,action_key,valid_from:now(-25),valid_to:now(7200000),effect:'ALLOW',delegable:false});
      const method=await registerMethod(H,{T,R,who:'demo_clerk',registrar:'registrar',checker:'checker',done,send,read,review});
      assert.deepEqual(method.refused_method,[409,'VALUATION_METHOD_HELD']);
      assert.equal(method.requester,P.demo_clerk);
      assert.deepEqual(method.reviewers,[P.demo_approver]);
      const [chosen]=await admin`SELECT convert_from(a.object_bytes,'UTF8')::jsonb->>'method' AS method,
        pol.stock_valuation_method(${T}::uuid,now()) in_force FROM pol.registered_definition d
        JOIN ops.evidence_artifact a ON a.id=d.definition_artifact_id WHERE d.id=${method.definition_id} AND d.approval_id IS NOT NULL`;
      assert.deepEqual({...chosen},{method:'MOVING_AVERAGE',in_force:[method.definition_id]});
      assert.equal((await sheet()).held,null);
      assert.equal((await read('owner','opening_sheet',away)).held,'ACCOUNT_ROLE_UNASSIGNED');
    }

    async function reconcile(item){
      const good=(await sheet()).goods.find(x=>x.item_id===item);
      assert.deepEqual(good.opened,[site]);
      for(const op of ['stock_on_hand','stock_valuation']){
        const report=await read('owner',op,here);
        assert.equal(report.complete,true);
        const matches=report.rows.filter(x=>x.item_id===item);
        assert.equal(matches.length,1);
        const [r]=matches;
        assert.deepEqual([r.business_id,r.site_id,r.item_label,r.unit,r.quantity],[business,site,'M575 Silver Rain','kg','10']);
        if(op==='stock_valuation') assert.deepEqual([r.currency,Number(r.value)],['BDT',1800]);
      }
      await isolated(item);
    }

    async function verifyOpening(item,batch_id,{phase,request}){
      const plan=()=>read('owner','opening_plan',{batch_id});
      const ready=await plan();
      assert.deepEqual([ready.state,ready.total,ready.currency,ready.rows.length],['READY','1800','BDT',1]);
      const [line]=ready.rows;
      assert.deepEqual([line.item_label,line.unit,Number(line.quantity),Number(line.value)],['M575 Silver Rain','kg',10,1800]);
      if(phase==='staged') return;
      const approval=ready.approval;
      assert.equal(approval.request_id,request);
      const [decision]=await admin`SELECT r.requested_by,d.reviewer_id FROM pol.action_request r
        JOIN pol.review_decision d ON d.tenant_id=r.tenant_id AND d.request_id=r.id
        WHERE r.tenant_id=${T} AND r.id=${approval.request_id} AND d.id=${approval.review_id} AND d.decision='APPROVE'`;
      assert.deepEqual([decision.requested_by,decision.reviewer_id],[P.owner,P.demo_approver]);
      const input={batch_id,review_receipt_id:approval.review_id};
      assert.equal((await send('demo_clerk','approve_opening',input)).status,403);
      assert.deepEqual((await sheet()).goods.find(x=>x.item_id===item).opened,[]);
      return input;
    }
    async function verifyPosting(item,batch_id,input,opened,once,unit){
      assert.ok(once);
      assert.deepEqual([opened.state,opened.movement_ids.length,opened.journal_ids.length],['POSTED',1,1]);
      const replay=await send('owner','approve_opening',input,R,once);
      assert.deepEqual([replay.status,replay.body.status],[200,'REPLAYED']);
      const moves=await admin`SELECT m.id,m.qty,m.uom_id,m.from_account_id,a.location_id,m.occurrence_id,m.movement_slot FROM inv.movement m JOIN inv.stock_account a ON a.tenant_id=m.tenant_id AND a.id=m.to_account_id
        WHERE m.tenant_id=${T} AND a.item_id=${item}`;
      assert.deepEqual(moves.map(x=>x.id),opened.movement_ids);
      const [move]=moves;
      assert.deepEqual([Number(move.qty),move.uom_id,move.from_account_id,move.location_id],[10,unit,null,store]);
      assert.deepEqual(replay.body.receipt.movement_ids,opened.movement_ids);
      assert.deepEqual(replay.body.receipt.journal_ids,opened.journal_ids);
      const staged=await admin`SELECT actor_id FROM ops.occurrence WHERE tenant_id=${T}
        AND origin_namespace='mdm.opening_batch' AND origin_id=${batch_id}`;
      assert.deepEqual(staged.map(x=>x.actor_id),[P.demo_clerk]);
      const journals=await admin`SELECT o.actor_id,j.id,sum(l.debit_base) debit,sum(l.credit_base) credit
        FROM ops.occurrence o JOIN fin.journal j ON j.tenant_id=o.tenant_id AND j.occurrence_id=o.id
        JOIN fin.journal_line l ON l.tenant_id=j.tenant_id AND l.journal_id=j.id
        WHERE o.tenant_id=${T} AND o.origin_namespace='mdm.opening_posting' AND o.origin_id=${batch_id}
        GROUP BY o.actor_id,j.id`;
      assert.deepEqual(journals.map(j=>[j.actor_id,j.id,Number(j.debit),Number(j.credit)]),
        [[P.owner,opened.journal_ids[0],1800,1800]]);
      const lines=await admin`SELECT a.account_code,l.debit_base,l.credit_base FROM fin.journal j
        JOIN fin.journal_line l ON l.tenant_id=j.tenant_id AND l.journal_id=j.id
        JOIN fin.account a ON a.tenant_id=l.tenant_id AND a.id=l.account_id
        WHERE j.tenant_id=${T} AND j.id=${opened.journal_ids[0]} AND j.occurrence_id=${move.occurrence_id}
          AND j.effect_slot='inv.movement:'||${move.movement_slot} AND l.business_id=${business} AND l.site_id=${site}
        ORDER BY a.account_code`;
      const expected=[['1300',1800,0],['3100',0,1800]];
      assert.deepEqual(lines.map(l=>[l.account_code,Number(l.debit_base),Number(l.credit_base)]),expected);
      for(const op of ['journals','trial_balance']){
        const report=await read('owner',op,here);
        assert.equal(report.complete,true);
        assert.deepEqual(report.rows.map(r=>[r.account_label,Number(r.debit),Number(r.credit)]).sort(),expected);
        const otherReport=await read('owner',op,away);
        assert.equal(otherReport.complete,true);
        assert.deepEqual(otherReport.rows,[]);
      }
      // 241: staff cannot read at the tenant root. Test the exact business separately.
      const scopes=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${T}
        AND scope_kind='BUSINESS' AND business_id=${business} AND site_id IS NULL`;
      assert.equal(scopes.length,1);
      for(const who of PEOPLE.slice(1)){
        assert.equal((await call(who,'trial_balance',here,R)).status,403);
        const trial=await call(who,'trial_balance',here,scopes[0].id);
        console.error('Business trial balance access',who,trial.status);
        assert.equal(trial.status,403,'no PostJournal authority in the four synthetic staff roles');
      }
      await reconcile(item);
    }
    child=spawn('python3',['-c',HANDS],{stdio:['pipe','pipe','inherit']});
    const gone=new Promise((resolve,reject)=>child.once('exit',c=>c===0?resolve():reject(new Error('browser stopped: '+c))));
    gone.catch(()=>{});
    const put=x=>child.stdin.write(JSON.stringify(x)+'\n'),words=Object.fromEntries(Object.entries(WORDS).map(([k,v])=>[k,v.BN]));
    put({origin:'http://127.0.0.1:'+app.address().port,words,business,store,sessions:await sessions()});
    let stagedBatch,approvedInput;
    for await (const line of createInterface({input:child.stdout})) {
      const event=JSON.parse(line),{phase,item,unit,barcode,batch}=event;
      const rows=await admin`SELECT id,name,base_uom_id FROM mdm.item WHERE tenant_id=${T} AND name LIKE 'M575%'`;
      if (phase==='home'||phase==='cancel') assert.equal(rows.length,0);
      else {
        assert.equal(rows.length,1);
        assert.equal(rows[0].id,item);
        assert.equal(rows[0].name,'M575 Silver Rain');
        if(phase==='staged'){
          assert.ok(batch);
          stagedBatch=batch;
          await verifyOpening(item,batch,event);
        }
        if(phase==='approved'){
          assert.equal(batch,stagedBatch);
          approvedInput=await verifyOpening(item,batch,event);
        }
        if(phase==='posted'){
          assert.equal(batch,stagedBatch);
          await verifyPosting(item,batch,approvedInput,event.opened,event.once,rows[0].base_uom_id);
        }
        if (phase==='reconciled') await reconcile(item);
        if (phase==='barcode') {
          const aliases=await admin`SELECT item_id FROM mdm.barcode_alias WHERE tenant_id=${T} AND id=${barcode} AND code='2000000005751' AND scheme='EAN13'`;
          assert.deepEqual(aliases.map(x=>x.item_id),[item]);
        }
        if (phase==='excluded'||phase==='eligible') {
          assert.equal(rows[0].base_uom_id,unit);
          const settings=await read('owner','item_settings',{business_id:business,item_id:item});
          const [entry]=settings.business.items;
          assert.equal(entry.item_id,item);
          assert.equal(entry.base_uom_id,unit);
          assert.equal(settings.business.business_id,business);
          assert.ok(entry.units.some(x=>x.uom_id===unit && x.unit==='kg'));
          if (phase==='excluded') assert.ok(!entry.now && !entry.next && entry.revision===0);
          const sheet=await read('demo_clerk','opening_sheet',{business_id:business});
          assert.equal(sheet.business_id,business);
          assert.equal(sheet.more_goods,false);
          assert.ok(sheet.places.some(x=>x.site_id===site));
          assert.ok(sheet.goods.length);
          const matches=sheet.goods.filter(x=>x.item_id===item);
          if (phase==='excluded') assert.equal(matches.length,0);
          else {
            const active=entry.now;
            assert.ok(active?.can_sell && active.can_stock && active.roles.includes('SELLABLE'));
            assert.equal(active.accounting_class,'INVENTORY');
            assert.equal(active.stock_uom_id,unit);
            assert.equal(active.sales_uom_id,unit);
            assert.equal(active.tracking_mode,'BULK');
            assert.equal(active.expiry_required,false);
            assert.equal(matches.length,1);
            assert.equal(matches[0].item_label,rows[0].name);
            assert.equal(matches[0].units[0].code,'kg');
            assert.equal(matches[0].by_lot,false);
            assert.deepEqual(matches[0].opened,[]);
            const profiles=await admin`SELECT DISTINCT business_id FROM mdm.business_item_profile WHERE tenant_id=${T} AND item_id=${item}`;
            assert.deepEqual(profiles.map(x=>x.business_id),[business]);
            assert.ok(settings.businesses.some(b=>b.business_id===other.b));
            await isolated(item);
            await valuation();
          }
        }
      }
      console.error('Verified',phase);
      if(!['staged','approved'].includes(phase)) result[phase]=true;
      put(phase);
    }
    await gone;
  } finally {child?.kill();await new Promise(r=>app?app.close(r):r());await D.end();await w.end();await admin.end();}
  process.stdout.write(JSON.stringify(result));
}
