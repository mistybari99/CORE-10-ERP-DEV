// A running cost put right by one person on the page, on the real server: moved to the right account, and the bank's money taken back with its paper.
// Synthetic data only, in a throwaway PostgreSQL. It runs where the server can move a cost (203).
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

if (process.argv.length===2 && CONSOLE_OPS.b04_reclassify_operating_expense) {
  test('A cost is moved to the right account and one the bank gave back is taken back, on the page and the real server',()=>{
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
    page=browser.new_page(viewport=dict(width=390,height=844),device_scale_factor=2 if os.getenv('APP_SHOTS') else 1)
    page.set_default_timeout(15000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(session)+");localStorage.setItem('core10.language','BN')")
    app=page.locator('#app')
    tap=lambda key:page.get_by_role('button',name=w(key),exact=True).click()
    says=lambda text:expect(app).to_contain_text(text)
    def shot(name):
        text=app.inner_text()
        assert not re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-|UTC|undefined|NaN',text),text
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-cost-{name}-{width}.png'),full_page=width==390)
            page.set_viewport_size(dict(width=390,height=844))
    def answer(op,key):
        with page.expect_response(origin+'/api/v1/workspace/'+op) as got: tap(key)
        assert got.value.status==200,got.value.text()

    def agree():
        server.stdin.write('approve\n'); server.stdin.flush()
        assert json.loads(server.stdout.readline())=='approved'
        tap('ap.desk.checkApproval')
        says(w('ap.desk.approved'))
    row=lambda text:page.locator('.ap-rows li',has_text=text)
    of=lambda text,key:row(text).get_by_role('button',name=w(key),exact=True)
    page.goto(origin+'/#/b/'+info['business']+'/money/B41')
    app.locator('a[href$="/f/operating_expenses"]').first.click()
    expect(row('Synthetic light bill')).to_contain_text('৫১০০')
    shot('list')
    of('Synthetic light bill','ap.cost.moveIt').click()
    page.locator('#to').select_option(label='৫২০০')
    page.locator('#reason').fill('Synthetic: electricity')
    shot('move')
    answer('request_expense_move_approval','ap.desk.ask')
    says(w('ap.desk.waitingWhy'))
    agree()
    answer('b04_reclassify_operating_expense','ap.cost.moveNow')
    says(w('ap.cost.moved'))
    shot('moved')
    tap('ap.read.operating_expenses')
    expect(row('Synthetic light bill')).to_contain_text(w('ap.cost.wasOn')+' ৫১০০')
    # What the bank paid: its paper first, then the approval, then the reversal.
    of('Synthetic rent','ap.desk.undo').click()
    says(w('ap.cost.returnLead'))
    page.locator('#ref').fill('BACK-1')
    shot('paper')
    answer('register_bank_return_advice','ap.cost.keepReturn')
    says(w('ap.cost.returnKept'))
    page.locator('#reason').fill('Synthetic: paid twice')
    shot('back')
    answer('request_expense_reversal_approval','ap.desk.ask')
    says(w('ap.desk.waitingWhy'))
    agree()
    answer('b04_reverse_operating_expense','ap.desk.undoNow')
    says(w('ap.desk.undone'))
    shot('back-done')
    server.stdin.write('books\n'); server.stdin.flush()
    assert json.loads(server.stdout.readline())=={'5100':'0','5200':'50','1020':'0','2300':'-50'}
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-cost-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_cost_live')
        psql(run_pg.migration_sql(Path('migrations')),db='app_cost_live')
        with subprocess.Popen(['node','tests/app-cost-live.test.mjs',str(sock),'app_cost_live'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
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
  const members=['boss','clerk','manager','owner',...ROUTE_MEMBERS], H=await uiHarness('cl',members,{socketDir,database}), {admin,w,verify,key,S,trust}=H;
  try {
    const {A}=await H.setup({A:members});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A), entity=await fixture.entity(), now=(ms=0)=>new Date(Date.now()+ms).toISOString();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await H.bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const done=async(who,op,input,scope)=>{const r=await call(who,op,input,scope,{idempotency_key:key(op)});assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},${A.vf},'ALLOW')`;
    const leaf=randomUUID(), profile=randomUUID(), business=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-cost',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-cost',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-cost')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from) VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z')`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from) VALUES (${randomUUID()},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z')`;});
    await A.grant('owner','CreateSite');
    const {site_id}=await done('owner','create_site',{business_id:business,site_name:'Synthetic shop',site_kind:'SHOP',site_code:'ONE',effective_from:now()});
    const [{shop}]=await admin`SELECT id shop FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${site_id}`;
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for (const [code,kind] of [['1020','ASSET'],['2300','LIABILITY'],['5100','EXPENSE'],['5200','EXPENSE']]) account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await grantAt('owner','SetAccountRole',leaf);
    await done('owner','set_account_role',{entity_id:entity,role_key:'OWNER_SUSPENSE',account_id:account['2300'],expected_revision:0,effective_from:now(-2000)},leaf);
    // One person puts it right: asks, keeps the bank's paper, carries it out. Another one approves.
    for (const action of ['ReverseOperatingExpense','ReclassifyOperatingExpense']) { await A.grant('boss',action); await grantAt('boss',action,shop); }
    for (const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence']) for (const who of ['boss','clerk']) await grantAt(who,action,leaf);
    for (const action of ['OpenEvidenceIntent','RegisterExpenseEvidence']) await grantAt('clerk',action,shop);
    await A.grant('manager','RecordOperatingExpense'); await grantAt('manager','RecordOperatingExpense',shop); await A.grant('rev1','ReviewAction');
    // FIXTURE: the list of businesses answers only who may change a shop, until that read answers whoever works there (#482, 8081139123).
    await A.grant('boss','ConfigureLocation');
    const approve=async request_id=>{
      const rows=(await call('rev1','reviews',{})).body.rows, x=request_id ? rows.find(x=>[x.id,x.request_id].includes(request_id)) : rows[0];
      await done('rev1','review_approve',{request_id:x.request_id ?? x.id,expected_request_version:Number(x.request_version),review_stage_key:x.stage_key,request_payload_hash:x.request_payload_hash,
        route_version_id:x.route_version_id,stage_assignment_id:x.stage_assignment_id,reason:'Synthetic: checked and agreed'});
    };
    const bank_account_id=randomUUID();
    await admin.begin(async tx=>{
      await tx`SET LOCAL session_replication_role=replica`;
      const own={id:bank_account_id,tenant_id:A.T,entity_id:entity,account_alias:'MAIN-BANK',currency:'XTS',masked_reference:'***1234',state:'ACTIVE',ledger_account_id:account['1020']};
      for (const {n,t} of await tx`SELECT attname n, format_type(atttypid,atttypmod) t FROM pg_attribute WHERE attrelid='pay.bank_account'::regclass AND attnum>0 AND NOT attisdropped AND attnotnull AND attgenerated='' AND NOT atthasdef`)
        own[n]??=t==='uuid'?randomUUID():t.startsWith('timestamp')?now(-5000):t==='bigint'?1:'a'.repeat(64);
      await tx`INSERT INTO pay.bank_account ${tx(own)}`;
    });
    await new Promise(resolve=>setTimeout(resolve,600));      // a cost cannot be older than its shop
    const record=async q=>{
      const {intent_id}=await done('clerk','open_expense_voucher',{...q,expires_at:now(3600000)},shop), {artifact_id:voucher_id}=await done('clerk','register_expense_voucher',{...q,intent_id,captured_at:now(-20)},shop);
      await approve((await done('manager','request_operating_expense_approval',{...q,voucher_id,valid_until:now(3600000)})).approval_request_id);
      await done('manager','b04_record_operating_expense',{...q,voucher_id});
    };
    const said={site_id,expense_account_id:account['5100'],currency:'XTS',actual_at:now(-100)};
    await record({...said,amount:'50',paid_from:'OWNER',description:'Synthetic light bill'});
    const paid={bank_account_id,external_ref:'TXN-1',amount:'80',currency:'XTS',actual_at:said.actual_at}, {intent_id}=await done('clerk','open_bank_advice',{...paid,expires_at:now(3600000)},leaf);
    const {artifact_id:bank_evidence_id}=await done('clerk','register_bank_advice',{...paid,intent_id,captured_at:now(-20)},leaf);
    await record({...said,...paid,bank_evidence_id,paid_from:'BANK',description:'Synthetic rent'});
    // The page writes whole minutes: the bank gives the money back in a later minute than it was paid.
    const minute=60000-Date.parse(said.actual_at)%60000;
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(said.actual_at)+minute+1000-Date.now())));
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,business,token:await H.token('boss'),subject:S('boss')}));
    for await (const message of createInterface({input:process.stdin})) {
      if (message==='approve') { await approve(); console.log(JSON.stringify('approved')); continue; }
      assert.equal(message,'books');
      const books={};
      for (const code of ['5100','5200','1020','2300']) books[code]=(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
      console.log(JSON.stringify(books));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
