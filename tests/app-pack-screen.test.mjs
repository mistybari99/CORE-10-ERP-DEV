import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {packGroups} from '../web/app-activation.js';
import {MENU,opState,screenOps} from '../web/app-main.js';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {uiHarness} from '../ui/tests/lib-ui.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const id=n=>`${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const row={assignment_id:id(1),business_id:id(2),pack_member_id:id(3),pack_key:'pos',action_key:'CommitOrder',
  assignment_state:'ACTIVE',valid_from:'2026-12-20T00:00:00Z',valid_to:null};

if (process.argv.length===2) {
  test('Pack features stay with their own business and pack, and a broken row is never shown as a full list',()=>{
    const other={...row,assignment_id:id(4),pack_key:'dealer'},elsewhere={...row,assignment_id:id(5),business_id:id(6)};
    const all=packGroups([row,other,elsewhere,{...row,assignment_id:id(7),action_key:'CancelOrder'}],{uuid});
    assert.deepEqual(all.map(g=>[g.business_id,g.pack_key,g.rows.length]),[[id(2),'pos',2],[id(2),'dealer',1],[id(6),'pos',1]]);
    assert.deepEqual(packGroups([row,elsewhere],{uuid,business:id(6)}).map(g=>g.rows),[[elsewhere]]);
    assert.deepEqual(packGroups([],{uuid}),[]);
    for (const delta of [{assignment_id:'x'},{business_id:null},{pack_key:''},{action_key:undefined},{assignment_state:'SOMETHING'},
      {valid_from:null},{valid_to:'soon'}]) assert.throws(()=>packGroups([{...row,...delta}],{uuid}),JSON.stringify(delta));
    assert.throws(()=>packGroups([row,row],{uuid}));
    assert.throws(()=>packGroups(undefined,{uuid}));
  });
  test('The list and the two held changes are on the setup screens only when the server has them, and stay held',()=>{
    const ops={'pack_assignments':{kind:'read',outcome:'SUPPORTED'},'retire_pack':{kind:'command',action:'RetirePack',outcome:'HELD'},
      'transition_capability_assignment':{kind:'command',action:'TransitionCapabilityAssignment',outcome:'HELD'}};
    for (const screen of ['O04','B02']) {
      const menu=MENU.find(x=>x.id===screen);
      const none=screenOps({ops:{}},menu),some=screenOps({ops:{pack_assignments:ops.pack_assignments},explore:{ops}},menu);
      for (const op of Object.keys(ops)) {
        assert.ok(!none.includes(op));
        assert.ok(some.includes(op),screen+': '+op);
      }
    }
    assert.equal(opState({ops:{pack_assignments:ops.pack_assignments},explore:{ops}},'pack_assignments'),'LIVE');
    for (const op of ['retire_pack','transition_capability_assignment']) assert.equal(opState({ops:{},explore:{ops}},op),'BUILT');
  });
}
if (process.argv.length===2 && CONSOLE_OPS.pack_assignments) {
  test('Signed reader sees the pack list, staff are refused, and the held changes send nothing',()=>{
    execFileSync('python3',['-c',String.raw`
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from playwright.sync_api import sync_playwright, expect

sys.path.insert(0, 'ui/tests')
import run_pg

labels=json.loads(Path('web/app-locales.json').read_text())['messages']


def exercise(browser, info):
    origin=info['origin']
    endpoint=origin+'/api/v1/workspace/'

    def open_page(role):
        user=info['users'][role]
        session=json.dumps(dict(access_token=user['token'],token_type='bearer',expires_in=3600,
                                expires_at=4102444800,refresh_token='synthetic-not-used',
                                user=dict(id=user['subject'],aud='authenticated',app_metadata={},
                                          user_metadata={},is_anonymous=False)))
        page=browser.new_page(locale='en-US')
        page.set_default_timeout(30000)
        page.add_init_script(f"localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session)})")
        page.add_init_script("localStorage.setItem('core10.language', 'BN')")
        page.goto(origin+'/#/o/settings/O16')
        return page

    def check(page,prefix,hidden,shows,form=None):
        for lang in ['BN','ENG_BNG','EN']:
            if form:
                # A held form has no language list of its own; the page behind it has.
                page.goto(shop)
                page.select_option('#language',lang)
                page.goto(form)
                page.locator('.ap-sheet form [type=submit]').click()
                expect(page.locator('.ap-sheet .ap-held-control')).to_be_disabled()
            else:
                page.select_option('#ap-form-language',lang)
            for width in [320,360,390,768,1280]:
                page.set_viewport_size(dict(width=width,height=850))
                sheet=page.locator('.ap-sheet')
                for key in shows: expect(sheet).to_contain_text(labels[key][lang])
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                text=sheet.inner_text()
                assert all(x not in text for x in [*hidden,'UTC']),(prefix,lang,text)
                small=sheet.evaluate('''s=>[...s.querySelectorAll('a,button,select,input')].map(e=>[e.className,e.getBoundingClientRect()])
                    .filter(([,r])=>r.width && (r.width<44 || r.height<44)).map(([c,r])=>[c,r.width,r.height])''')
                assert not small,(prefix,width,small)
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
        page.set_viewport_size(dict(width=390,height=850))

    owner=origin+'/#/o/setup/O04/'+info['tenant']
    shop=origin+'/#/b/'+info['business']+'/setup/B02'
    writes=[]
    watch=lambda p:p.on('request',lambda q:writes.append(q.url) if q.url.endswith(('/retire_pack','/transition_capability_assignment')) else None)
    # The database has no assignment producer yet (#281), so the true answer is an empty list, never a zero or a sample.
    # The author may only retire packs and opens it from the owner level. The business screen also reads the hierarchy, as the owner can.
    for role,base in [('author',owner),('maker',shop)]:
        page=open_page(role)
        watch(page)
        page.goto(base)
        more=page.locator('.ap-extra summary')
        if base==shop: more.click()
        row=page.locator('a[href$="/f/pack_assignments"]')
        expect(row).to_have_count(1)
        with page.expect_response(endpoint+'pack_assignments') as answer:
            row.click()
        assert answer.value.status==200
        assert answer.value.json()['rows']==[]
        expect(page.locator('.ap-packs')).to_contain_text(labels['ap.pack.note']['BN'])
        expect(page.locator('.ap-pack')).to_have_count(0)
        if role=='author': page.close()
    check(page,'packempty',[info['tenant'],info['business'],'pack_assignments'],['ap.empty','ap.pack.note'])
    # Layout of a filled list. These rows are made here, not read from the database.
    ident=lambda n:str(n)*8+'-1111-4111-8111-111111111111'
    rows=[dict(assignment_id=ident(n),business_id=info['business'],pack_member_id=ident(9),pack_key='synthetic-pos-pack',action_key=action,
               assignment_state=state,valid_from='2026-12-20T18:30:00.000Z',valid_to=end)
          for n,action,state,end in [(1,'CommitOrder','ACTIVE',None),(2,'CancelOrder','PAUSED',None),(3,'RecordCashTender','WITHDRAWN','2026-12-22T18:30:00.000Z')]]
    rows.append(dict(rows[0],assignment_id=ident(4),business_id=ident(5)))
    page.route(endpoint+'pack_assignments',lambda route:route.fulfill(status=200,json=dict(rows=rows)))
    page.locator('.ap-packs .ap-again').click()
    expect(page.locator('.ap-pack')).to_have_count(1)
    expect(page.locator('.ap-pack-feature')).to_have_count(3)
    page.select_option('#ap-form-language','EN')
    expect(page.locator('.ap-pack')).to_contain_text('Dec 21, 2026')
    check(page,'packlist',[info['business'],ident(1),'CommitOrder','PAUSED'],['ap.design.CommitOrder','ap.design.CancelOrder'])
    page.unroute(endpoint+'pack_assignments')
    # A refused read is said as refused, with a way to try again.
    page.route(endpoint+'pack_assignments',lambda route:route.fulfill(status=503,json={}),times=1)
    page.locator('.ap-packs .ap-again').click()
    expect(page.locator('.ap-packs [role=alert]')).to_be_visible()
    page.locator('.ap-packs button.ap-button').click()
    expect(page.locator('.ap-packs')).to_contain_text(labels['ap.empty']['EN'])
    # Both changes are held: the control is off and says why, and nothing is sent.
    for op,action,reason in [('retire_pack','RetirePack','ASSIGNMENT_ISSUANCE_BLOCKED'),
                             ('transition_capability_assignment','TransitionCapabilityAssignment','EFFECT_BASIS_NOT_NATIVE')]:
        check(page,op.split('_')[0],[action,reason,op,'assignment_id'],
              ['ws.hold.'+reason,'ap.field.assignment_id','ap.field.disposition_plan_id'],shop+'/f/'+op)
    assert not writes,writes
    page.close()
    staff=open_page('staff')
    staff.goto(owner+'/f/pack_assignments')
    expect(staff.locator('.ap-packs [role=alert]')).to_have_text(labels['ap.denied']['BN'])
    expect(staff.locator('.ap-pack')).to_have_count(0)
    staff.close()


with tempfile.TemporaryDirectory(prefix='core10-packs-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_packs')
        psql(run_pg.migration_sql(Path('migrations')),db='app_packs')
        with subprocess.Popen(['node','tests/app-pack-screen.test.mjs',str(sock)],
                              stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
            try:
                info=json.loads(server.stdout.readline())
                with sync_playwright() as engine:
                    browser=engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'))
                    exercise(browser,info)
                    browser.close()
            finally:
                server.stdin.close()
        assert server.returncode==0
        print('Pack browser proof passed')
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{stdio:['ignore','pipe','inherit']});
  });
} else if (process.argv.length>2) {
  await serve(process.argv[2]);
}

// Only the disposable, socket-only database created above.
async function serve(socketDir) {
  let server;
  const members=['maker','author','staff'];
  const H=await uiHarness('packs',members,{socketDir,database:'app_packs'});
  const {admin,w,trust}=H;
  try {
    const {A}=await H.setup({A:members});
    await H.normalMode();
    await H.demoMarker();
    const {business}=await H.profileCatalog(A,'packs');
    for (const action of ['RetirePack','TransitionCapabilityAssignment']) await A.grant('author',action);
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{
      id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false
    }},error:null})};
    const runtime=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,
      authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth});
    server=runtime.app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for (const k of members) users[k]={token:await H.token(k),subject:H.S(k)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,business,users}));
    for await (const _ of process.stdin) break;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
