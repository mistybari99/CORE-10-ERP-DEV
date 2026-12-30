import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {composeRuntime} from '../src/runtime.ts';
import {openingMappings,stageReady,artifactReady,evidencePairs,intentReady} from '../web/app-evidence.js';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) test('Opening an evidence intent needs the authorized history read and screen',()=>{
  const op='open_evidence_intent';
  const catalog={ops:{[op]:{kind:'command',action:'OpenEvidenceIntent',outcome:'SUPPORTED'},
    my_authority:{kind:'read',outcome:'SUPPORTED'},evidence_intents:{kind:'read',outcome:'SUPPORTED'}},
    screens:{evidence:{ops:[op],authority:['OpenEvidenceIntent']}}};
  assert.ok(intentReady(catalog));
  assert.ok(!intentReady({...catalog,screens:{}}));
  assert.ok(!intentReady({...catalog,screens:{evidence:{ops:[op],authority:[]}}}));
  for(const my_authority of [undefined,{kind:'read',outcome:'HELD'}])
    assert.ok(!intentReady({...catalog,ops:{...catalog.ops,my_authority}}));
  catalog.ops.evidence_intents.outcome='HELD';
  assert.ok(!intentReady(catalog));
});
if (process.argv.length===2) test('Evidence submission requires the matching pair and intent picker',()=>{
  for(const pair of evidencePairs) {
    const read={kind:'read',outcome:'SUPPORTED'};
    const ops={my_authority:read,evidence_intents:read,[pair.list]:read,
      [pair.write]:{kind:'command',outcome:'SUPPORTED',action:pair.action}};
    const screens={[pair.list]:{ops:[pair.write],authority:[pair.action]}};
    assert.ok(artifactReady({ops,screens},pair));
    for(const name of Object.keys(ops))
      assert.ok(!artifactReady({ops:{...ops,[name]:undefined},screens},pair));
  }
});
if (process.argv.length===2) test('Opening staging needs one-to-one mappings, scoped authority and a released read',()=>{
  const header=[{column:'code'},{column:'product'}], selected={to:'item_ref',required:true};
  assert.equal(openingMappings(header,[selected,selected]),null);
  assert.equal(openingMappings(header,[{to:'skip'},{to:'skip'}]),null);
  assert.deepEqual(openingMappings(header,[selected,{to:'skip'}]),[{source_column:'code',target_key:'item_ref',required:true}]);
  const op='stage_opening_r1',read={kind:'read',outcome:'SUPPORTED'};
  const ops={my_authority:read,opening_staging:read,[op]:{kind:'command',outcome:'SUPPORTED',action:'StageOpeningR1'}};
  const screens={opening_staging:{ops:[op],authority:['StageOpeningR1']}};
  assert.ok(stageReady({ops,screens}));
  assert.ok(!stageReady({ops:{...ops,opening_staging:undefined},screens}));
});
if (process.argv.length===2 && CONSOLE_OPS.open_evidence_intent) {
  test('A signed author opens an evidence intent with the file digest and reads its expiry', () => {
    execFileSync('python3', ['-c', String.raw`
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone

from playwright.sync_api import sync_playwright, expect

sys.path.insert(0, 'ui/tests')
import run_pg


def exercise(browser, info, psql):
    origin = info['origin']

    def open_page(role):
        user = info['users'][role]
        session = json.dumps(dict(access_token=user['token'], token_type='bearer', expires_in=3600,
                                  expires_at=4102444800, refresh_token='synthetic-not-used',
                                  user=dict(id=user['subject'], aud='authenticated', app_metadata={},
                                            user_metadata={}, is_anonymous=False)))
        page = browser.new_page(locale='en-US')
        page.set_default_timeout(30000)
        page.add_init_script(f"localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session)})")
        page.add_init_script("localStorage.setItem('core10.language', 'BN')")
        page.goto(origin + '/#/o/settings/O16')
        return page

    endpoint=origin+'/api/v1/workspace/'
    import hashlib
    base=origin+'/#/o/audit/O25/'+info['tenant']+'/f/'
    page=open_page('author')
    page.route(endpoint+'work_context',lambda route:route.fulfill(status=503,json={}),times=1)
    page.goto(base+'open_evidence_intent')
    expect(page.locator('.ap-evidence > [role=alert]')).to_be_visible()
    page.locator('.ap-evidence .ap-again').click()
    expect(page.locator('#scope_id option')).to_have_count(2)
    form=page.locator('.ap-evidence form')
    expect(form).to_be_visible(timeout=10000)
    need=datetime.now(timezone.utc)+timedelta(days=1)
    data=b'{"fixture":"synthetic-rule"}'
    def fill():
        page.select_option('#intent_kind','approval')
        page.fill('#intent_key','Synthetic expenses')
        page.fill('#version_key','1')
        page.fill('#expires_at',(need+timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M'))
        page.set_input_files('#target_digest',dict(name='rule.json',mimeType='application/json',buffer=data))
    def check(prefix):
        for lang in ['BN','ENG_BNG','EN']:
            page.select_option('#ap-form-language',lang)
            if prefix=='intent': fill()
            if prefix=='upload': upload()
            if prefix=='mapping': map_document()
            for width in [320,360,390,768,1280]:
                page.set_viewport_size(dict(width=width,height=850))
                sheet=page.locator('.ap-sheet')
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                assert all(x not in sheet.inner_text() for x in [info['tenant'],'RULE_DEFINITION','OpenEvidenceIntent','APPROVAL','UTC',hashlib.sha256(data).hexdigest()])
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
    check('intent')
    with page.expect_response(endpoint+'open_evidence_intent') as sent, page.expect_response(endpoint+'evidence_intents') as read:
        form.locator('button[type=submit]').click()
    assert sent.value.status==200,sent.value.status
    body=sent.value.request.post_data_json
    assert body['idempotency_key']
    assert body['input']==dict(intent_kind='RULE_DEFINITION',target_key='APPROVAL',intent_key='Synthetic expenses',
        version_key='1',expires_at=need.strftime('%Y-%m-%dT%H:%M:00Z'),target_digest=hashlib.sha256(data).hexdigest())
    row,=read.value.json()['rows']
    assert row['intent_id']==sent.value.json()['receipt']['intent_id'] and row['expired']==False
    result=page.locator('.ap-intent-result')
    for text in ['Synthetic expenses','Approval rule','Recorded','Expires']:
        expect(result).to_contain_text(text)
    check('recorded')
    page.goto(base+'evidence_intents')
    expect(result).to_have_count(1)
    page.goto(base+'open_evidence_intent')
    page.locator('.ap-evidence button.ap-button').last.click()
    page.select_option('#scope_id',info['entity'])
    page.select_option('#intent_kind','opening')
    page.fill('#intent_key','Opening inventory')
    page.fill('#version_key','1')
    page.fill('#expires_at',(need+timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M'))
    column='12345678-1234-4123-8123-123456789abc'
    opening=json.dumps(dict(schema='c21.opening-source.synthetic.r1',label='Synthetic',
        header=[dict(column=column,kind='KEY')],rows=[['SYNTH'],['']])).encode()
    page.set_input_files('#target_digest',dict(name='opening.json',mimeType='application/json',buffer=opening))
    with page.expect_response(endpoint+'open_evidence_intent') as opened:
        form.locator('button[type=submit]').click()
    assert opened.value.status==200 and opened.value.request.post_data_json['scope_id']==info['entity']
    expect(result).to_contain_text('Opening inventory')
    if info['registration']:
        page.locator('.ap-evidence button.ap-button').last.click()
        fill()
        page.select_option('#intent_kind','account')
        page.fill('#intent_key','Synthetic account')
        form.locator('button[type=submit]').click()
        expect(result).to_contain_text('Synthetic account')
        page.locator('.ap-evidence button.ap-button').last.click()
        fill()
        page.select_option('#intent_kind','formula')
        page.fill('#intent_key','Synthetic recipe')
        form.locator('button[type=submit]').click()
        expect(result).to_contain_text('Synthetic recipe')
        for write,history,content in [
                ('register_rule_definition_evidence','rule_evidence',data),
                ('register_opening_source_evidence','opening_evidence',opening)]:
            page.goto(base+write)
            if history=='opening_evidence': page.select_option('#scope_id',info['entity'])
            expect(page.locator('#intent_id option')).to_have_count(2)
            expect(page.locator('#intent_id')).not_to_contain_text('Synthetic account')
            def upload():
                page.select_option('#intent_id',index=1)
                page.fill('#source_description','Synthetic manual source')
                page.set_input_files('#document',dict(name='source.json',mimeType='application/json',buffer=content))
            upload()
            check('upload')
            if history=='rule_evidence':
                # The writer commits, then the network loses its answer.
                lost=[]
                def drop(route):
                    reply=route.fetch()
                    assert reply.status==200
                    lost.append(route.request.post_data_json)
                    route.fulfill(status=503,json={})
                page.route(endpoint+write,drop,times=1)
                form.locator('[type=submit]').click()
                expect(form.locator('[role=alert]')).not_to_be_empty()
                upload()
            with page.expect_response(endpoint+write) as uploaded, page.expect_response(endpoint+history) as registered:
                form.locator('[type=submit]').click()
            assert uploaded.value.status==200,uploaded.value.status
            payload=uploaded.value.request.post_data_json
            if history=='rule_evidence':
                assert payload==lost[0] and uploaded.value.json()['status']=='REPLAYED'
            assert payload['input']['expected_content_hash']==hashlib.sha256(content).hexdigest()
            row,=registered.value.json()['rows']
            assert row['artifact_id']==uploaded.value.json()['receipt']['artifact_id']
            assert row['intent_id']==payload['input']['intent_id'] and row['state']=='QUARANTINED'
            expect(page.locator('.ap-artifact')).to_contain_text('Document isolated for review')
            assert payload['input']['content_base64'] not in page.inner_text('.ap-sheet')
            check('isolated')
            page.locator('.ap-evidence button.ap-button').last.click()
            if history=='opening_evidence': page.select_option('#scope_id',info['entity'])
            expect(page.locator('.ap-artifact')).to_have_count(1)
            expect(page.locator('#intent_id')).to_have_count(0)
    if info['stage']:
        page.goto(base+'stage_opening_r1')
        for offset,policy,expected in [(2,'UNKNOWN_NOT_ZERO','VALIDATED'),(3,'REJECT_REQUIRED_BLANK','QUARANTINED')]:
            page.select_option('#scope_id',info['entity'])
            def map_document():
                page.select_option('#artifact_id',index=1)
                page.select_option('#blank_policy',policy)
                page.fill('#as_of',(need-timedelta(days=offset)+timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M'))
                page.set_input_files('#document',dict(name='opening.json',mimeType='application/json',buffer=opening))
                page.select_option('#map-0','item_ref')
                page.locator('input[type=checkbox]').check()
                mapping=page.locator('.ap-field').filter(has=page.locator('#map-0'))
                assert column not in mapping.inner_text() and column.replace('-',' ') not in mapping.inner_text()
                mapping.locator('.ap-info').click()
                expect(mapping).to_contain_text(column,use_inner_text=True)
                mapping.locator('.ap-info').click()
            if offset==2: check('mapping')
            else: map_document()
            with page.expect_response(endpoint+'stage_opening_r1') as staged, page.expect_response(endpoint+'opening_staging') as stored:
                form.locator('[type=submit]').click()
            assert staged.value.status==200,staged.value.status
            sent=staged.value.request.post_data_json
            assert sent['scope_id']==info['entity'] and sent['input']['source_hash']==hashlib.sha256(opening).hexdigest()
            assert sent['input']['mappings']==[dict(source_column=column,target_key='item_ref',required=True)]
            assert 'content_base64' not in sent['input']
            receipt=staged.value.json()['receipt']
            assert receipt['state']==expected
            batch,=[r for r in stored.value.json()['rows'] if r['batch_id']==receipt['batch_id']]
            assert batch['row_count']==2 and batch['quarantined_rows']==offset-2
            card=page.locator('.ap-stage-result')
            expect(card).to_contain_text('Validated' if offset==2 else 'Rows held for review')
            expect(card).to_contain_text('Rows held · '+str(offset-2))
            disclosure=page.locator('.ap-evidence > .ap-infobox')
            assert receipt['validation_receipt_id'] not in page.inner_text('.ap-sheet')
            disclosure.locator('.ap-info').click()
            expect(disclosure).to_contain_text(receipt['validation_receipt_id'],use_inner_text=True)
            disclosure.locator('.ap-info').click()
            if offset==2:
                page.locator('.ap-evidence button.ap-button').last.click()
            else: check('staged')
    page.close()
    if info['places']:
        page=open_page('originator')
        page.goto(base+'open_evidence_intent')
        expect(page.locator('#scope_id option')).to_have_count(2)
        page.select_option('#scope_id',info['entity'])
        page.select_option('#intent_kind','opening')
        page.fill('#intent_key','Separate team')
        page.fill('#version_key','1')
        page.fill('#expires_at',(need+timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M'))
        page.set_input_files('#target_digest',dict(name='opening.json',mimeType='application/json',buffer=opening))
        with page.expect_response(endpoint+'open_evidence_intent') as sent:
            page.locator('.ap-evidence [type=submit]').click()
        expect(page.locator('.ap-intent-result')).to_contain_text('Separate team')
        ref=sent.value.json()['receipt']['intent_id']
        page.close()
        page=open_page('registrar')
        page.goto(base+'evidence_places')
        expect(page.locator('.ap-evidence article')).to_have_count(1)
        check('places')
        page.goto(base+'register_opening_source_evidence')
        with page.expect_response(endpoint+'catalog') as cat:
            page.select_option('#scope_id',info['entity'])
        assert cat.value.request.post_data_json['scope_id']==info['entity']
        expect(page.locator('#intent_id option')).to_have_count(2)
        page.select_option('#intent_id',ref)
        page.fill('#source_description','Separate evidence team')
        page.set_input_files('#document',dict(name='opening.json',mimeType='application/json',buffer=opening))
        with page.expect_response(endpoint+'register_opening_source_evidence') as saved:
            page.locator('.ap-evidence [type=submit]').click()
        assert saved.value.status==200
        assert saved.value.request.post_data_json['input']['intent_id']==ref
        expect(page.locator('.ap-artifact')).to_have_count(1)
        check('handoff')
        page.locator('.ap-evidence button.ap-button').last.click()
        page.select_option('#scope_id',info['entity'])
        expect(page.locator('.ap-artifact')).to_have_count(1)
        expect(page.locator('#intent_id')).to_have_count(0)
        page.close()
    staff=open_page('staff')
    staff.goto(base+'open_evidence_intent')
    expect(staff.locator('.ap-evidence [role=alert], .ap-evidence .ap-chip')).to_be_visible()
    expect(staff.locator('.ap-evidence form')).to_have_count(0)
    staff.close()

with tempfile.TemporaryDirectory(prefix='core10-ev-') as tmp:
    sock = Path(tmp) / 'socket'
    sock.mkdir()
    cid, psql = run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_ev')
        psql(run_pg.migration_sql(Path('migrations')), db='app_ev')
        with subprocess.Popen(['node', 'tests/app-evidence-screen.test.mjs', str(sock)],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
            try:
                info = json.loads(server.stdout.readline())
                with sync_playwright() as engine:
                    browser = engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'))
                    exercise(browser, info, psql)
                    browser.close()
            finally:
                server.stdin.close()
        assert server.returncode == 0
        print('Evidence browser proof passed')
    finally:
        subprocess.run([*run_pg.docker, 'stop', cid], check=True, stdout=subprocess.DEVNULL, env=run_pg.env)
`], {stdio:['ignore','pipe','inherit']});
  });
} else if (process.argv.length>2) {
  await serve(process.argv[2]);
}

// Only the disposable, socket-only database created above.
async function serve(socketDir) {
  const places=!!CONSOLE_OPS.evidence_places;
  const roles=['maker','author','staff',...(places?['originator','registrar']:[])];
  const H=await uiHarness('evint',roles,{socketDir,database:'app_ev'});
  const {admin,w,trust}=H;
  let server;
  try {
    const {A}=await H.setup({A:roles});
    await H.normalMode();
    await H.demoMarker();
    await A.grant('author','OpenEvidenceIntent');
    await H.profileCatalog(A,'evidence');
    const [{scope}]=await admin`SELECT id AS scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='ENTITY'`;
    await A.grant('maker','GrantAuthority');
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,H.verify,{visibility:'RELEASED_ONLY'}));
    const stage=!!CONSOLE_OPS.stage_opening_r1;
    const registration=!!CONSOLE_OPS.register_opening_source_evidence;
    if (registration) await A.grant('author','RegisterRuleDefinitionEvidence');
    const grants=['SwitchContext','OpenEvidenceIntent',...(registration?['RegisterOpeningSourceEvidence']:[]),
      ...(stage?['StageOpeningR1']:[])].map(k=>['author',k]);
    if (places) grants.push(['originator','OpenEvidenceIntent'],['registrar','RegisterOpeningSourceEvidence']);
    for(const [actor,action] of grants) {
      const grant=await route({method:'POST',path:'/api/v1/workspace/grant_authority_below_root',
        authorization:await H.bearer('maker'),body:{tenant_id:A.T,scope_id:A.R,idempotency_key:H.key('place'),
          input:{subject_id:H.P[actor],place_id:scope,action_key:action,effect:'ALLOW',delegable:false,
            valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString()}}});
      assert.equal(grant.status,200,action);
    }
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{
      id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false
    }},error:null})};
    const runtime=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,
      authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth});
    server=runtime.app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for(const k of roles.filter(k=>k!=='maker')) users[k]={token:await H.token(k),subject:H.S(k)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,scope:A.R,entity:scope,registration,stage,places,users}));
    for await(const _ of process.stdin) break;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}

if (process.argv.length===2) test('O25 keeps distinct signed origins and fails safely when history labels or reads are unavailable',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile, uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

sys.path.insert(0, 'ui/tests')
import run_pg

words = json.loads(Path('web/app-locales.json').read_text())['messages']


def journey(browser, info):
    origin = info['origin']
    api = origin + '/api/v1/workspace/'
    url = origin + '/#/o/audit/O25/' + info['tenant'] + '/f/evidence_intents'
    user = info['users']['maker']
    session = json.dumps(dict(access_token=user['token'], token_type='bearer', expires_in=3600,
        expires_at=4102444800, refresh_token='synthetic-not-used', user=dict(id=user['subject'],
        aud='authenticated', app_metadata={}, user_metadata={}, is_anonymous=False)))
    requests = []
    def visit(theme):
        page = browser.new_page(locale='en-US', viewport=dict(width=390, height=844),
                                has_touch=True, color_scheme='dark')
        page.add_init_script(f"localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session)})")
        page.add_init_script(f"localStorage.setItem('core10.theme', '{theme}')")
        page.add_init_script("localStorage.setItem('core10.language', 'BN')")
        page.on('request', lambda r: requests.append(r) if r.url.startswith(api) else None)
        with page.expect_response(api+'grant_places') as places, page.expect_response(api+'evidence_intents') as history:
            page.goto(url)
        assert places.value.status == history.value.status == 200
        return page, places.value.json()['rows'], history.value.json()

    # The existing signed transfer harness gives the lead two sites and the owner a root read.
    # Prepare two intents only, outside the reader's browser. Neither registers nor posts stock.
    page, places, initial = visit('system')
    page.close()
    sites = {p['site_id']: p for p in places if p['scope_kind']=='SITE'}
    one, two = (sites[info[k]] for k in ('one','two'))
    assert one['scope_id'] != two['scope_id'] and one['label'] != two['label']
    lead = browser.new_context()
    until = (datetime.now(timezone.utc)+timedelta(days=1)).strftime('%Y-%m-%dT%H:%M:00Z')
    for site in (one,two):
        result = lead.request.post(api+'open_stock_sheet', headers={'Authorization':'Bearer '+info['users']['lead']['token']},
            data=dict(tenant_id=info['tenant'], scope_id=site['scope_id'], idempotency_key=str(uuid.uuid4()),
                      input=dict(sheet_kind='COUNT', sheet_no='COUNT-1', expires_at=until)))
        assert result.status == 200 and result.json()['status']=='COMMITTED'
    lead.close()

    # Unintercepted owner history. Exercise real language changes, Tab and touch.
    for theme in ('light','dark','system'):
        page, places, history = visit(theme)
        assert page.locator('html').get_attribute('data-theme') == theme
        rows = history['rows']
        assert len(rows) == len(initial['rows'])+2
        assert [r['scope_id'] for r in rows[:2]] == [two['scope_id'],one['scope_id']]
        assert rows[0]['intent_id'] != rows[1]['intent_id']
        sheet = page.locator('.ap-sheet')
        cards = sheet.locator('.ap-intent-result')
        expect(cards).to_have_count(len(rows))
        assert cards.nth(0).locator('strong').inner_text() == cards.nth(1).locator('strong').inner_text()
        for lang in ('BN','ENG_BNG','EN'):
            page.select_option('#ap-form-language',lang)
            expect(cards.first).to_contain_text(words['ap.evRecorded'][lang])
            for i,site in enumerate((two,one)):
                card = cards.nth(i)
                expect(card).to_contain_text(words['ap.site'][lang]+' · '+site['label'])
                assert [one,two][i]['label'] not in card.inner_text()
                assert all(rows[i][key] not in card.inner_text() for key in ('intent_key','intent_id','scope_id'))
                assert words['ap.evUntil'][lang] in card.inner_text() and words['ap.dhaka'][lang] in card.inner_text()
            for width in (320,360,390,411,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert sheet.evaluate('s=>[s,...s.querySelectorAll("article,.ap-chip")].every(x=>x.scrollWidth<=x.clientWidth)')
                assert sheet.locator('button:visible,select:visible').evaluate_all(
                    'xs=>xs.length>3 && xs.every(x=>x.offsetWidth>=44 && x.offsetHeight>=44)')
        detail = cards.first.locator('button.ap-info')
        for _ in range(10):
            if detail.evaluate('e=>e===document.activeElement'): break
            page.keyboard.press('Tab')
        expect(detail).to_be_focused()
        page.keyboard.press('Enter')
        expect(cards.first.locator('.ap-infotext')).to_contain_text(rows[0]['intent_id'])
        detail.tap()
        expect(cards.first.locator('.ap-infotext')).to_be_hidden()
        if theme!='system': page.close()

    # Controlled replies only from this point. Keep the native selector and refresh path.
    entity = next(p for p in places if p['scope_kind']=='ENTITY')
    root = page.input_value('#scope_id')
    options = page.locator('#scope_id option')
    assert options.count()==2 and all(site['scope_id'] not in options.evaluate_all('xs=>xs.map(x=>x.value)') for site in (one,two))
    names = [entity,dict(two,label='Same place'),dict(one,label='Same place')]
    report = dict(history,complete=False,as_of='2026-05-02T19:37:00Z',
                  rows=[dict(rows[0],expired=True,expires_at='2026-05-01T19:01:00Z'),
                        dict(rows[1],expired=False,expires_at='2026-05-03T19:01:00Z')])
    replies = {'work_context':dict(rows=[]),'grant_places':dict(rows=names),
               'evidence_places':dict(as_of=history['as_of'],complete=True,rows=[],opening_intents=[]),
               'evidence_intents':report}
    def respond(route):
        reply = replies[route.request.url.split('/')[-1]]
        if isinstance(reply,int): route.fulfill(status=reply,json={})
        else: route.fulfill(json=reply)
    for op in replies: page.route(api+op,respond)
    def refresh(scope=None, retry=False):
        with page.expect_response(api+'evidence_intents') as result:
            if scope: page.select_option('#scope_id',scope)
            elif retry: sheet.get_by_role('button',name=words['ap.retry']['EN'],exact=True).tap()
            else: sheet.locator('.ap-again').click()
        assert result.value.request.post_data_json['scope_id']==(scope or root)
        expect(sheet.locator('.ap-evidence > [role=status]')).to_have_count(0)

    refresh()
    expect(cards).to_have_count(2)
    for i in (0,1): expect(cards.nth(i)).to_contain_text('Unknown')
    expect(cards.first).to_contain_text('Expired')
    expect(cards.first).to_contain_text('May 2, 2026, 1:01 AM')
    expect(cards.last).to_contain_text('Expires')
    expect(sheet.locator('.ap-asof')).to_contain_text('1:37 AM')
    expect(sheet).to_contain_text(words['ap.list.bound']['EN'])
    names[2] = dict(one,label=' Same   place ')
    refresh()
    for i in (0,1): expect(cards.nth(i)).to_contain_text('Unknown')
    names[1:] = [dict(two,label=None),dict(one,label=one['scope_id'])]
    refresh()
    for i in (0,1):
        expect(cards.nth(i)).to_contain_text('Unknown')
        assert root not in cards.nth(i).inner_text() and one['scope_id'] not in cards.nth(i).inner_text()
    replies['grant_places'] = 403
    refresh()
    expect(cards).to_have_count(2)
    for i in (0,1): expect(cards.nth(i)).to_contain_text('Organization · Unknown')
    replies['grant_places'] = dict(rows=[entity,two,one])
    report['rows'] = []
    report['complete'] = True
    refresh()
    expect(cards).to_have_count(0)
    expect(sheet).to_contain_text(words['ap.empty']['EN'])
    replies['evidence_intents'] = 503
    refresh()
    expect(sheet.locator('[role=alert]')).to_be_visible()
    expect(cards).to_have_count(0)
    report['rows'] = [rows[0],dict(rows[1],scope_id=entity['scope_id'],intent_key='Entity paper')]
    replies['evidence_intents'] = report
    refresh(retry=True)
    expect(cards).to_have_count(2)
    expect(cards.first).to_contain_text(two['label'])
    refresh(entity['scope_id'])
    expect(cards).to_have_count(1)
    expect(cards.first).to_contain_text('Entity paper')
    expect(cards.first).to_contain_text(entity['label'])
    expect(sheet).not_to_contain_text(two['label'])
    replies['evidence_intents'] = 403
    refresh(root)
    expect(sheet.locator('[role=alert]')).to_have_text(words['ap.denied']['EN'])
    expect(cards).to_have_count(0)
    expect(sheet).not_to_contain_text('Entity paper')
    page.close()
    assert all(r.url.split('/')[-1] in {'catalog',*replies} and 'idempotency_key' not in r.post_data_json for r in requests)

with tempfile.TemporaryDirectory(prefix='core10-o25-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_way')
        psql(run_pg.migration_sql(Path('migrations')),db='app_way')
        with subprocess.Popen(['node','tests/app-transfer-live.test.mjs',str(sock),'app_way'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
            try:
                info=json.loads(server.stdout.readline())
                with sync_playwright() as engine:
                    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
                    journey(browser,info)
                    browser.close()
            finally:
                server.stdin.close()
        assert server.returncode==0
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{stdio:['ignore','pipe','inherit']});
});
