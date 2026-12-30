// #594 • Serve the real application and locked provider. Only the synthetic
// session and workspace answers are controlled. This is not signed DB proof.
import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {generateKeyPairSync} from 'node:crypto';
import {createApp} from '../src/server.ts';

test('C168 publication waits for the shared editor and keeps live scope and approval checks',async t=>{
  const key=generateKeyPairSync('ec',{namedCurve:'P-256'}).publicKey.export({format:'jwk'});
  const server=createApp({trust:{issuer:'http://127.0.0.1/auth/v1',audience:'authenticated',
    algorithm:'ES256',publicKeys:{keys:[key]}},auth:{},browserAuth:{url:'/auth/v1'}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const child=spawn('python3',['-B','-u','-c',String.raw`
import json, os, sys, time, unittest
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

if not __debug__:raise RuntimeError('Python assertions must be enabled')
origin=sys.argv[1]
key=lambda n:'11111111-1111-4111-8111-'+str(n).zfill(12)
api='api/v1/workspace/'
editor='app-subjects.js'
source,ask,publish='master_attributes','request_attribute_publication','publish_master_attribute'
subjects,register='approval_subjects','register_approval_subject'
subject_route='#/o/settings/O14/'+key(21)+'/f/'
business='#/b/'+key(1)
other='#/b/'+key(2)+'/parties/B10/f/'
site=business+'/s/'+key(11)+'/parties/B10/f/'
action='PublishMasterAttribute'
base=business+'/parties/B10/f/'
access='api/v1/session'
date='Mon, 21 Dec 2026 04:00:00 GMT'
startup='styles.css app.css shell.js provider-fetch.js availability.js language.js approval-settings.js auth-client.js locales.json app-text.js app-main.js app-actions.js'.split()

class Desk:
    def __init__(self,browser,hold=(),theme='system',multi=False):
        self.held=set(hold)
        self.pending={}
        self.files,self.calls,self.writes,self.errors=[],[],[],[]
        self.revision=1
        self.allow=self.demo=True
        self.expired=self.adversarial=False
        self.committed=None
        self.roots={key(21):dict(tenant_id=key(21),scope_id=key(31),scope_kind='TENANT',name='Test')}
        if multi:self.roots[key(22)]=dict(tenant_id=key(22),scope_id=key(32),scope_kind='TENANT',name='Second')
        self.read_scopes=[]
        self.p=p=browser.new_page(viewport=dict(width=390,height=844),has_touch=True,color_scheme='dark')
        p.set_default_timeout(4200)
        user=dict(id=key(90),aud='authenticated',app_metadata={},user_metadata={},created_at='2026-01-01T00:00:00Z')
        auth=dict(access_token='synthetic',token_type='bearer',expires_at=4102444800,
                  expires_in=3600,refresh_token='unused',user=user)
        p.add_init_script("localStorage.setItem('core10.auth.'+location.origin+'/auth/v1',"+json.dumps(json.dumps(auth))+");localStorage.setItem('core10.language','EN')")
        p.add_init_script("localStorage.setItem('core10.theme','"+theme+"')")
        p.on('pageerror',lambda e:self.errors.append(str(e)))
        p.route('**/*',self.serve)
        self.form=p.locator('form.ap-publication-form')
        self.pick=self.form.locator('select')
        self.submit=self.form.locator('button[type=submit]')
        self.result=p.locator('.ap-publication-result')
        self.chip=p.locator('button.ap-context')
    def serve(self,r):
        q=r.request
        path=q.url.removeprefix(origin+'/')
        op=path.removeprefix(api)
        if q.url.startswith(origin+'/'):
            if q.method=='GET' and path in ['',editor,*startup]:
                self.files.append(path)
                if path not in self.held:return r.continue_()
            elif (q.method=='GET' and path==access) or (q.method=='POST' and path.startswith(api)):
                self.calls.append(op)
                if op!=access:
                    body=q.post_data_json
                    if 'idempotency_key' in body or op in [ask,publish,register]:self.writes.append((op,body))
                    if op==source:self.read_scopes.append((body['tenant_id'],body['scope_id']))
                if op not in self.held:return self.answer(op,r)
            else:
                self.errors.append(('unexpected',path))
                return r.abort()
            self.held.remove(op)
            self.pending[op]=r
            self.p.evaluate('op=>console.debug("held:"+op)',op)
            return
        self.errors.append('external request')
        r.abort()
    def barrier(self,op):
        if op not in self.pending:
            self.p.wait_for_event('console',predicate=lambda msg:msg.text=='held:'+op)
        assert op in self.pending
    def release(self,op):
        r=self.pending.pop(op)
        if op==editor:return r.continue_()
        self.answer(op,r)
    def answer(self,op,r):
        def reply(data,status=200):
            r.fulfill(status=status,json=data,headers={'Date':date,'Cache-Control':'no-store'})
        def rows(*records):reply(dict(rows=records))
        if op==access:
            if 'authorization' not in r.request.headers:
                return reply(dict(authenticated=False,workspace=None,admitted_actions=[]))
            return reply(dict(authenticated=True,workspace=None,workspaces=list(self.roots.values()),admitted_actions=[]))
        body=r.request.post_data_json
        ws=self.roots[body['tenant_id']]
        assert body['scope_id']==ws['scope_id']
        second=ws['tenant_id']==key(22)
        if op=='catalog':
            ops={k:dict(kind='read',outcome='SUPPORTED') for k in ('hierarchy','status','my_authority',source,subjects)}
            ops[register]=dict(kind='command',action='approval_settings.register_action',outcome='SUPPORTED')
            for k in (ask,publish):ops[k]=dict(kind='command',action=action,outcome='SUPPORTED')
            return reply(dict(ops=ops,visibility='RELEASED_ONLY',screens=dict(publications=dict(ops=[ask,publish]))))
        if op=='status':
            return rows(dict(**ws,synthetic=self.demo,environment_kind='DEMO',synthetic_scope=True,
                             production_allowed=False,outbound_allowed=False,operational_activation=False))
        if op=='hierarchy' and second:
            return rows(dict(kind='BUSINESS',id=key(2),label='Indigo Farm',state='ACTIVE',subkind='T01'))
        if op=='hierarchy':
            return rows(dict(kind='BUSINESS',id=key(1),label='Amber Bakery',state='ACTIVE',subkind='T01'),
                        dict(kind='SITE',parent_id=key(1),id=key(11),label='Mill',state='ACTIVE',subkind='FACTORY'))
        if op=='my_authority':
            end='2026-12-21T03:59:59Z' if self.expired else None
            return rows(*(dict(action_key=k,allowed=self.allow,fact='ROOT_ALLOW_FACT',valid_to=end)
                          for k in body['input']['actions']))
        if op==subjects:
            return rows(dict(action_key='TransitionCapabilityAssignment',subject_kind='NONMONETARY',
                             registered=False,as_of='2026-12-21T04:00:00Z'))
        if op in (ask,publish):
            assert not second and self.allow and self.demo and body['idempotency_key'].startswith('ui-')
            receipt=dict(command_receipt_id=key(55),request_id=key(56),state='SUBMITTED')
            if op==publish:
                receipt.update(state='ACTIVE',subject_ref=key(54))
                if self.committed:
                    assert body==self.committed
                    return reply(dict(status='REPLAYED',receipt=receipt))
                self.committed=body
                return r.abort()  # Commit succeeded but the first reply was lost.
            return reply(dict(status='COMMITTED',receipt=receipt))
        if op==source:
            schema=dict(id=key(51),attribute_schema_id=key(51),scope_id=ws['scope_id'],kind='SCHEMA',state='SCHEMA',
                        action_key=action,subject_kind='mdm.party',attribute_key='supplier_grade' if second else 'customer_grade',version=self.revision,
                        effective_from='2026-01-01T00:00:00Z')
            approval=dict(schema,id=key(52),review_id=key(53),kind='APPROVAL',state='APPROVED',
                          mine=True,used=False,effective_from='2027-03-01T04:00:00.123456Z')
            if self.committed:
                return rows(schema,dict(schema,id=key(54),kind='VERSION',state='ACTIVE',version='12',
                                        effective_from=approval['effective_from']))
            # Draft restoration separately requires every returned row to be well scoped.
            if not self.adversarial:return rows(schema,approval)
            return rows(schema,approval,dict(approval,used=True),dict(approval,mine=False),
                        dict(approval,scope_id=key(70)),dict(approval,tenant_id=key(71)),
                        dict(approval,effective_from='2026-12-21T03:59:59Z'))
        self.errors.append(('unexpected operation',op))
        r.abort()
    def visit(self,path):
        self.p.goto(origin+'/'+path)
    def frames(self):
        self.p.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(1))))')
    def resume(self):
        # Controlled lifecycle. The unchanged tab-return suite also uses native transitions.
        self.held.add(access)
        self.p.evaluate("""()=>{
            dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))
            dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))
        }""")
        self.barrier(access)
        assert not self.form.count() and not self.chip.count()
        self.release(access)
    def close(self,expected=()):
        assert [op for op,_ in self.writes]==list(expected)
        assert not self.pending and not self.errors,(list(self.pending),self.errors)
        self.p.context.close()

def startup_and_demand(browser):
    d=Desk(browser,[editor])
    p=d.p
    eager=[]
    for visit in ('cold','reload'):
        d.files.clear()
        with p.expect_response(origin+'/app-main.js') as main:
            if visit=='cold':p.goto(origin+'/#/o')
            else:p.reload()
        expect(d.chip).to_be_visible()
        body=main.value.body()
        assert body==Path('web/app-main.js').read_bytes()
        # The connectivity listener in main still names the selector.
        eager.append(b"className:'ap-publication-form'" in body or b'ap-publication-result' in body)
        print(visit,d.files,'main decoded',len(body),'publication form shipped',eager[-1])
        assert sorted(d.files)==sorted(['',*startup])
        assert not set(d.calls).intersection([source,subjects,ask,publish]) and not d.writes
    # Positive comparator on either revision. A read before the held module
    # proves eagerness directly, without treating a timeout as evidence.
    start=time.monotonic()
    with p.expect_request(lambda q:q.url in (origin+'/'+editor,origin+'/'+api+source)) as first:
        p.goto(origin+'/'+base+publish)
    deferred=first.value.url==origin+'/'+editor
    if deferred:
        d.barrier(editor)
        assert source not in d.calls and not d.writes
        expect(d.form).to_have_count(0)
        # Navigate rapidly with one outstanding import. Only the last host may draw.
        d.visit(subject_route+subjects)
        d.visit(base+ask)
        d.visit(base+publish)
        d.frames()
        assert d.files.count(editor)==1 and source not in d.calls and subjects not in d.calls
        d.release(editor)
    expect(d.pick.locator('option')).to_have_count(2)
    d.pick.select_option('0')
    expect(d.submit).to_be_enabled()
    expect(d.form).to_contain_text('customer grade')
    assert d.calls.count(source)==1 and not d.writes
    print('first demand',first.value.url.split('/')[-1],'authorized choice ready',
          round((time.monotonic()-start)*1000,1),'ms including barrier and selection')
    if deferred:
        d.visit(subject_route+subjects)
        expect(p.locator('.ap-subjects article')).to_have_count(1)
        assert d.files.count(editor)==1 and d.calls.count(subjects)==1
    d.close()
    assert deferred,'publication ran without waiting for the subjects module'
    assert not any(eager),'publication implementation shipped at startup'

def subjects_and_commands(browser):
    d=Desk(browser)
    p=d.p
    d.visit(subject_route+register)
    expect(p.locator('.ap-subjects form')).to_be_visible()
    p.select_option('#subject','TransitionCapabilityAssignment')
    expect(p.locator('.ap-subjects article')).to_be_visible()
    assert source not in d.calls and not d.writes
    d.visit(base+source)
    link=p.locator('.ap-sheet a[href$="/'+ask+'"]')
    expect(link).to_be_visible()
    expect(p.locator('.ap-sheet a[href$="/'+publish+'"]')).to_be_visible()
    link.tap()
    d.pick.select_option('0')
    reason=d.form.locator('[name=reason]')
    reason.fill('Synthetic review')
    d.form.locator('[name=effective_from]').fill('2027-03-01T10:00')
    d.form.locator('[name=valid_until]').fill('2027-03-01T12:00')
    old=d.form.element_handle()
    p.select_option('#ap-form-language','BN')
    p.wait_for_function('f=>!f.isConnected',arg=old)
    expect(reason).to_have_value('Synthetic review')
    expect(d.pick).to_have_value('0')
    assert not d.writes
    d.submit.tap()
    expect(d.result).to_be_visible()
    assert d.writes[0][0]==ask and d.writes[0][1]['input']==dict(attribute_schema_id=key(51),
        subject_kind='mdm.party',scope_id=key(31),effective_from='2027-03-01T04:00:00.000Z',
        valid_until='2027-03-01T06:00:00.000Z',reason='Synthetic review')
    # Publish an independently supplied approval. Do not manufacture a grant
    # from the request receipt. Consumed, foreign and expired rows are excluded.
    d.adversarial=True
    d.held.add(publish)
    d.visit(base+publish)
    expect(d.pick.locator('option')).to_have_count(2)
    d.pick.select_option('0')
    p.context.set_offline(True)
    expect(d.submit).to_be_disabled()
    d.form.evaluate('f=>f.requestSubmit()')
    p.context.set_offline(False)
    expect(d.submit).to_be_enabled()
    assert len(d.writes)==1
    d.submit.tap()
    d.barrier(publish)
    d.form.evaluate('f=>f.requestSubmit()')
    assert len(d.writes)==2
    d.release(publish)
    expect(p.locator('.ap-sheet [role=alert]:visible')).to_have_count(1)
    assert d.committed['input']==dict(attribute_schema_id=key(51),subject_kind='mdm.party',
        scope_id=key(31),effective_from='2027-03-01T04:00:00.123456Z',review_id=key(53))
    d.pick.select_option('0')
    assert len(d.writes)==2
    d.submit.focus()
    p.keyboard.press('Enter')
    expect(d.result.locator('article')).to_have_count(1)
    expect(d.result).to_contain_text('১২',use_inner_text=True)
    assert d.writes[1]==d.writes[2] and d.files.count(editor)==1
    d.close([ask,publish,publish])
    print('subjects first, request, offline refusal, one publication and explicit same-key replay')

def profiles(browser):
    for theme in ('system','dark','light'):
        d=Desk(browser,theme=theme)
        p=d.p
        d.visit('#/o')
        expect(d.chip).to_be_visible()
        assert editor not in d.files
        start=time.monotonic()
        with p.expect_response(origin+'/'+editor) as resource:d.visit(base+publish)
        expect(d.pick).to_be_visible()
        elapsed=round((time.monotonic()-start)*1000,1)
        # This is an identity-only response. Node may stream it without a length header.
        payload=resource.value.body()
        assert resource.value.status==200 and payload==Path('web/'+editor).read_bytes()
        assert 'content-encoding' not in resource.value.headers
        length=resource.value.headers.get('content-length')
        assert length is None or int(length)==len(payload)
        print(theme,'unheld first-open ms to visible picker',elapsed,'editor body bytes',len(payload),'identity')
        expect(p.locator('html')).to_have_attribute('data-theme',theme)
        sheet=p.locator('.ap-sheet')
        for lang in ('EN','BN','ENG_BNG'):
            if lang!='EN':
                old=d.form.element_handle()
                p.select_option('#ap-form-language',lang)
                p.wait_for_function('f=>!f.isConnected',arg=old)
            expect(p.locator('#ap-form-language')).to_have_value(lang)
            d.pick.select_option('0')
            expect(d.submit).to_be_enabled()
            for width in (320,360,390,411,1280):
                p.set_viewport_size(dict(width=width,height=844))
                assert sheet.evaluate("""s=>s.scrollWidth<=s.clientWidth &&
                  document.documentElement.scrollWidth<=innerWidth &&
                  [...s.querySelectorAll('a,button,select')].every(e=>e.offsetHeight>=44&&e.offsetWidth>=44)
                """),(theme,lang,width)
                assert key(51) not in sheet.inner_text() and action not in sheet.inner_text()
                detail=d.form.locator('article .ap-info')
                if width<768:
                    detail.tap()
                    expect(detail).to_have_attribute('aria-expanded','true')
                    detail.tap()
                else:
                    d.pick.focus()
                    p.keyboard.press('Tab')
                    expect(detail).to_be_focused()
                    p.keyboard.press('Enter')
                    expect(detail).to_have_attribute('aria-expanded','true')
                    p.keyboard.press('Enter')
                expect(detail).to_have_attribute('aria-expanded','false')
        assert d.calls.count(source)==d.files.count(editor)==1
        d.close()
    print('3 themes x 3 languages x 5 widths, scoped form and controls')

def stale_paths(browser):
    # No editor or private read before session verification. The module and
    # a first tenant's later schema reply must not mount into another route.
    d=Desk(browser,[access,editor,source],multi=True)
    p=d.p
    p.goto(origin+'/'+base+ask,wait_until='commit')
    d.barrier(access)
    assert editor not in d.files and d.calls==[access]
    d.release(access)
    d.barrier(editor)
    d.visit(site+ask)
    d.frames()
    assert not d.read_scopes
    d.release(editor)
    d.barrier(source)
    expect(p.locator('.ap-sheet')).to_contain_text('Mill')
    assert not d.form.count()
    d.visit(other+publish)
    expect(d.pick).to_contain_text('supplier grade')
    with p.expect_event('requestfinished',predicate=lambda q:q.url==origin+'/'+api+source) as old:
        d.release(source)
    assert old.value.response().json()['rows'][0]['scope_id']==key(31)
    d.frames()
    assert d.read_scopes==[(key(21),key(31)),(key(22),key(32))]
    expect(d.pick).to_contain_text('supplier grade')
    assert 'customer grade' not in p.locator('#app').text_content()
    assert d.files.count(editor)==1
    d.close()

    for change in ('logout','principal'):
        d=Desk(browser,[editor])
        p=d.p
        d.visit(base+publish)
        d.barrier(editor)
        p.evaluate("""change=>{
          const id='core10.auth.'+location.origin+'/auth/v1'
          if (change==='logout') localStorage.removeItem(id)
          else {
            const user=JSON.parse(localStorage.getItem(id))
            user.user.id='second-actor'
            localStorage.setItem(id,JSON.stringify(user))
          }
        }""",change)
        d.resume()
        expect(p.locator('#sign-in' if change=='logout' else '#retry')).to_be_visible()
        with p.expect_event('requestfinished',predicate=lambda q:q.url==origin+'/'+editor) as late:
            d.release(editor)
        assert late.value.response().body()==Path('web/'+editor).read_bytes()
        d.frames()
        assert not d.form.count() and source not in d.calls and 'Amber Bakery' not in p.locator('#app').text_content()
        d.close()
    print('access barrier, site switch, late replies, tenant, logout and principal replacement')

def draft_and_denials(browser):
    d=Desk(browser)
    p=d.p
    d.visit(base+ask)
    reason=d.form.locator('[name=reason]')
    for revision in (1,2):
        d.pick.select_option('0')
        reason.fill('Private reason')
        assert 'Private reason' not in p.evaluate('JSON.stringify([localStorage,sessionStorage])')
        d.revision=revision
        d.resume()
        expect(reason).to_have_value('Private reason' if revision==1 else '')
        expect(d.pick).to_have_value('0' if revision==1 else '')
    reason.fill('Private reason')
    d.allow=False
    d.resume()
    expect(p.locator('.ap-sheet [role=alert]')).to_be_visible()
    assert not reason.count() and 'Private reason' not in p.content()
    d.close()
    for flag in ('expired','demo'):
        d=Desk(browser)
        setattr(d,flag,flag=='expired')
        d.visit(base+publish)
        if flag=='demo':
            expect(d.p.locator('.ap-held-control')).to_be_disabled()
            assert source not in d.calls
        else:expect(d.p.locator('.ap-sheet [role=alert]')).to_be_visible()
        assert not d.form.count()
        d.close()
    print('draft revisions, revocation, expired authority and synthetic marker')

def failed_import(browser):
    d=Desk(browser,[editor])
    p=d.p
    d.visit(base+publish)
    d.barrier(editor)
    d.pending.pop(editor).abort()
    retry=p.locator('#app p[role=status] button.ap-button')
    expect(retry).to_be_visible()
    d.frames()
    assert d.files.count('')==d.files.count(editor)==1 and source not in d.calls and not d.writes
    # A browser may cache the failed module for this document. Retry must
    # either load the editor or stay closed, never fall through to a command.
    node=retry.element_handle()
    retry.click()
    p.wait_for_function('e=>!e.isConnected',arg=node)
    p.wait_for_selector('#app p[role=status] button.ap-button, .ap-publication-form')
    if retry.is_visible():
        assert source not in d.calls and d.files.count('')==1 and not d.writes
        print('failed module retained by document, explicit user reload')
        d.held.add(access)
        p.reload(wait_until='commit')
        d.barrier(access)
        assert source not in d.calls and not d.form.count()
        d.release(access)
    else:print('explicit retry recovered editor')
    expect(d.pick.locator('option')).to_have_count(2)
    assert d.calls.count(source)==1
    d.close()

with sync_playwright() as w:
    browser=w.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    # One pass per path. Preserve independent failures and close every context.
    class Publication(unittest.TestCase):
        def runTest(self):
            for check in (startup_and_demand,subjects_and_commands,profiles,stale_paths,draft_and_denials,failed_import):
                with self.subTest(path=check.__name__):
                    try:check(browser)
                    finally:
                        for context in browser.contexts:context.close()
    outcome=unittest.TextTestRunner().run(Publication())
    browser.close()
    if not outcome.wasSuccessful():sys.exit(1)
`,'http://127.0.0.1:'+server.address().port],{stdio:'inherit'});
  const [status,signal]=await once(child,'close');
  if (status!==0) throw Error('publication browser failed '+(signal??status));
});
