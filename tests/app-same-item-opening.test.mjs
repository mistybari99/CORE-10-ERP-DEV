// B03: follow one new product, never a fixture substitute. Synthetic socket only.
// The five sign-ins and restricted server follow app-demo-walk. No authority changes.
import assert from 'node:assert/strict';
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
import {DEMO_KEY,demoWorkspace,withPostgres} from '../ui/tests/lib-ui-money.mjs';

import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const WORDS=JSON.parse(readFileSync(new URL('../web/app-locales.json',import.meta.url),'utf8')).messages;
const PEOPLE=['owner','demo_clerk','demo_approver','registrar','checker'];

const HANDS=String.raw`
import json, os, sys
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
    owner=next(s for s in info['sessions'] if s['who']=='owner')
    user=dict(id=owner['subject'],aud='authenticated',app_metadata={},user_metadata={},created_at='2026-01-01T00:00:00Z')
    session=dict(access_token=owner['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,refresh_token='synthetic-not-used',user=user)
    p=browser.new_page(viewport=dict(width=390,height=844))
    p.set_default_timeout(10000)
    p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    p.on('request',observe)
    p.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");localStorage.setItem('core10.language','BN');")
    p.goto(origin+'/#/o')
    expect(p.locator('#app')).to_contain_text('DEMO')
    p.wait_for_load_state('networkidle')
    if not p.locator('.ap-path').count():
        p.get_by_role('link',name='ডেমো বেকারি').first.click()
    expect(p.locator('.ap-path')).to_be_visible()
    p.wait_for_load_state('networkidle')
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
    browser.close()
`;

if(process.argv.length===2) {
  test('B06 new kg item keeps its receipt identity across business settings and opening eligibility',()=>{
    assert.deepEqual(withPostgres(fileURLToPath(import.meta.url),[]),{home:true,cancel:true,excluded:true,barcode:true,reopened:true,eligible:true});
  });
} else await walkDemo(process.argv[2]);

async function walkDemo(host) {
  assert.ok(host?.startsWith('/') && !host.includes('://'),'private Unix socket required');
  const H=await uiHarness('flow',PEOPLE.slice(1),{socketDir:host,database:'flow'}),{admin,w,verify,S}=H,result={};
  const D=await demoWorkspace(host,'flow',S('owner'));let app,child;
  try {
    // ======================================================================== the workspace and its people, as in tests/app-demo-slice1.test.mjs
    await H.setup({});await D.arm();await D.signIn();await D.bootstrap();
    await admin`INSERT INTO auth.users (id,email) VALUES (${S('demo_approver')},'demo-reviewer-a@core10-demo.test'),(${S('demo_clerk')},'demo-staff@core10-demo.test'),
      (${S('registrar')},'demo-supervisor@core10-demo.test'),(${S('checker')},'demo-reviewer-b@core10-demo.test')`;
    await D.apply(D.batch());
    const [{t:T,business,site}]=await admin`SELECT t.id t,b.id business,a.id site FROM sas.tenant t JOIN org.business b ON b.tenant_id=t.id AND b.setup_key='demo-seed/bakery'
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

    const [{root}]=await admin`SELECT id AS root FROM iam.scope_registry WHERE tenant_id=${T} AND scope_kind='TENANT'`;
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    async function read(who,op,input){
      const res=await route({method:'POST',path:'/api/v1/workspace/'+op,authorization:'Bearer '+await H.token(who),
        body:{tenant_id:T,scope_id:root,input}});
      assert.equal(res.status,200,op);
      return res.body;
    }
    child=spawn('python3',['-c',HANDS],{stdio:['pipe','pipe','inherit']});
    const gone=new Promise((resolve,reject)=>child.once('exit',c=>c===0?resolve():reject(new Error('browser stopped: '+c))));
    gone.catch(()=>{});
    const put=x=>child.stdin.write(JSON.stringify(x)+'\n'),words=Object.fromEntries(Object.entries(WORDS).map(([k,v])=>[k,v.BN]));
    put({origin:'http://127.0.0.1:'+app.address().port,words,business,sessions:await sessions()});
    for await (const line of createInterface({input:child.stdout})) {
      const {phase,item,unit,barcode}=JSON.parse(line);
      const rows=await admin`SELECT id,name,base_uom_id FROM mdm.item WHERE tenant_id=${T} AND name LIKE 'M575%'`;
      if (phase==='home'||phase==='cancel') assert.equal(rows.length,0);
      else {
        assert.equal(rows.length,1);
        assert.equal(rows[0].id,item);
        assert.equal(rows[0].name,'M575 Silver Rain');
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
            const others=settings.businesses.filter(b=>b.business_id!==business);
            assert.ok(others.length,'A second authorized business is required for opening isolation. Opening status: '+sheet.held);
            for(const b of others){
              const elsewhere=await read('owner','opening_sheet',{business_id:b.business_id});
              assert.equal(elsewhere.business_id,b.business_id);
              assert.equal(elsewhere.more_goods,false);
              assert.ok(!elsewhere.goods.some(x=>x.item_id===item));
            }
            assert.equal(sheet.held,null,'Opening prerequisite: '+sheet.held);
          }
        }
      }
      console.error('Verified',phase);
      result[phase]=true;
      put(phase);
    }
    await gone;
  } finally {child?.kill();await new Promise(r=>app?app.close(r):r());await D.end();await w.end();await admin.end();}
  process.stdout.write(JSON.stringify(result));
}
