// Q119 • Real shell with controlled synthetic read replies only. No grants, posting or database setup.
import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('B42/B46 keep legal names on their own authorized rows and in local search',()=>{
  execFileSync('python3',['-B','-c',String.raw`
from pathlib import Path
import json, os
from playwright.sync_api import sync_playwright, expect

origin = 'https://ledger.invalid/'
key = lambda n: '11111111-1111-4111-8111-' + str(n).zfill(12)
workspace = dict(tenant_id=key(21), scope_id=key(31), scope_kind='TENANT', name='Synthetic books')
reports = {'money/B42':'journals', 'reports/B46':'trial_balance'}
reads = ('hierarchy','status',*reports.values())
names = ['Orchid Mills 7','River Mills 8']
words = json.loads(Path('web/app-locales.json').read_text())['messages']
stamp = '2026-12-20T18:30:00.000123Z'

def ledger(op, scope, labels):
    rows = []
    for i,label in enumerate(labels):
        row = dict(business_id=scope['business_id'],site_id=scope.get('site_id'),
                   account_label='1000-02',currency='BDT',debit='1250.75',credit='0.00',
                   cost_basis='BUSINESS_AVERAGE')
        if label is not None: row['entity_label'] = label
        if op=='journals':
            row.update(document_label='Journal '+str(5+i),visible_line_no=1,posted_on='2026-12-20')
            if i==0: row.update(is_reversal=True,reversal_of_label='Journal 4')
            if i==1: row.update(reversed_by_label='Journal 7')
        rows.append(row)
    return dict(business_id=scope['business_id'],site_id=scope.get('site_id'),rows=rows,
                as_of=scope.get('as_of',stamp),from_at=scope.get('from_at'),page=scope.get('page',0),
                complete=True,next_page=None,snapshot='a'*64)

def exercise(browser,theme):
    page = browser.new_page(viewport=dict(width=390,height=844), has_touch=True, color_scheme='dark')
    page.add_init_script("""window.supabase={AuthClient:class {
        onAuthStateChange(){}
        async getSession(){return {data:{session:{user:{id:'synthetic'},access_token:'isolated-synthetic'}}}}
    }}""")
    page.add_init_script(f"localStorage.setItem('core10.language','BN');localStorage.setItem('core10.theme','{theme}')")
    calls, errors, pending = [], [], []
    page.on('pageerror',lambda e:errors.append(str(e)))
    def serve(route):
        q = route.request
        path = q.url.removeprefix(origin)
        if q.method=='GET' and q.url.startswith(origin):
            if path=='':
                html = Path('web/index.html').read_text().replace('<head>','<head><meta name="core10-auth" content="/test-provider">')
                return route.fulfill(content_type='text/html',body=html)
            if path=='api/v1/session':
                return route.fulfill(json=dict(authenticated=True,workspace=None,workspaces=[workspace],admitted_actions=[]))
            if '/' not in path and path.endswith(('.js','.css','.json')):
                return route.fulfill(path='web/'+path)
        op = path.split('/')[-1]
        if q.method!='POST' or not q.url.startswith(origin+'api/v1/workspace/') or op not in ('catalog',*reads):
            errors.append(path)
            return route.abort()
        body = q.post_data_json
        assert body['tenant_id']==key(21) and body['scope_id']==key(31) and 'idempotency_key' not in body
        calls.append((op,body.get('input',{})))
        if op=='catalog':
            return route.fulfill(json=dict(ops={k:dict(kind='read',outcome='SUPPORTED') for k in reads},
                                           visibility='RELEASED_ONLY',screens={}))
        if op=='status':
            return route.fulfill(json=dict(rows=[dict(tenant_id=key(21),scope_id=key(31),synthetic=True,
                synthetic_scope=True,environment_kind='DEMO',production_allowed=False,outbound_allowed=False,operational_activation=False)]))
        if op=='hierarchy':
            return route.fulfill(json=dict(rows=[
                dict(kind='BUSINESS',id=key(1),label='Demo Bakery',state='ACTIVE',subkind='T01'),
                dict(kind='BUSINESS',id=key(2),label='Demo Paint',state='ACTIVE',subkind='T04'),
                dict(kind='SITE',id=key(11),parent_id=key(1),label='Demo Factory',state='ACTIVE',subkind='FACTORY')]))
        return answer(route,op,body['input'])
    page.route('**/*',serve)
    report = page.locator('.ap-report')
    rows = report.locator('.ap-report-row')
    search = report.locator('input[type=search]')
    def visit(path,business=1,site=None):
        with page.expect_response(origin+'api/v1/workspace/'+reports[path]):
            page.goto(origin+'#/b/'+key(business)+('/s/'+key(site) if site else '')+'/'+path)
    mode = 'normal'
    def answer(route,op,scope):
        if mode=='delay':
            pending.append((route,ledger(op,scope,['Former books'])))
            return
        if mode=='denied': return route.fulfill(status=403,json=dict(code='forbidden'))
        if mode=='changed': return route.fulfill(status=409,json=dict(reason='REPORT_CHANGED'))
        labels = names
        if scope['business_id']==key(2): labels = ['Paint House']
        elif mode=='edge': labels = ['Twin Books','Twin Books',None,'',key(91),'api.post_journal','WH-91']
        elif mode=='page': labels = ['Page two'] if scope.get('page') else ['Page one']*500
        body = ledger(op,scope,labels)
        if mode=='page': body.update(complete=False,next_page=None if scope.get('page') else 1)
        if mode=='foreign': body['rows'][0].update(business_id=key(2),entity_label='Other books')
        return route.fulfill(json=body)

    def refresh():
        report.locator('.ap-again').click()
    def expect_search(query,count):
        search.fill(query)
        expect(rows).to_have_count(count)
    for path,op in reports.items():
        mode = 'normal'
        visit(path)
        expect(rows).to_have_count(2)
        assert calls[-1]==(op,dict(business_id=key(1)))
        assert page.locator('html').get_attribute('data-theme')==theme
        for profile in ('BN','ENG_BNG','EN'):
            if page.input_value('#language')!=profile:
                with page.expect_response(origin+'api/v1/workspace/'+op):
                    page.select_option('#language',profile)
            expect(rows).to_have_count(2)
            assert calls[-1]==(op,dict(business_id=key(1)))
            local = lambda s: s.translate(str.maketrans('0123456789','০১২৩৪৫৬৭৮৯')) if profile=='BN' else s
            before = rows.all_inner_texts()
            for i,line in enumerate(before):
                assert local(names[i]) in line and local(names[1-i]) not in line
                assert local('1000-02') in line and local('৳1,250.75') in line and local('৳0.00') in line
                assert words['ap.avgCost'][profile] in line and key(1) not in line
                if op=='journals':
                    assert words['ap.ledger.bookDate'][profile] in line
                    assert words[['ap.ledger.undo','ap.ledger.reversed'][i]][profile] in line
            calls_before = len(calls)
            for w in (320,360,390,411,1280):
                page.set_viewport_size(dict(width=w,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                assert report.evaluate("""s=>[s,...s.querySelectorAll('.ap-report-row,small,.ap-balances')]
                    .every(e=>e.scrollWidth<=e.clientWidth+1) && [...s.querySelectorAll('button,summary,input')]
                    .every(e=>!e.offsetHeight || (e.offsetWidth>=44 && e.offsetHeight>=44))""")
                if w<768: search.tap()
                else:
                    report.locator('.ap-again').focus()
                    page.keyboard.press('Tab')
                expect(search).to_be_focused()
                if theme=='light' and (profile,w) in [('BN',390),('EN',1280)] and os.getenv('APP_SHOTS'):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/(path[-3:]+'-'+profile+'.png')))
                if w==1280: page.keyboard.type('river')
                else: search.fill('river')
                expect(rows).to_have_count(1)
                assert rows.first.inner_text()==before[1]
                expect_search('ORCHID MILLS ৭',1)
                assert rows.first.inner_text()==before[0]
                expect_search('',2)
                assert rows.all_inner_texts()==before
            assert len(calls)==calls_before

        if theme!='light': continue
        mode = 'edge'
        refresh()
        expect(rows).to_have_count(7)
        expect(rows.filter(has_text='Twin Books')).to_have_count(2)
        assert not any(x in report.inner_text() for x in [*names,key(91),'api.post_journal','WH-91','null','undefined'])
        expect_search('twin books',2)
        for unsafe in (key(91),'post_journal','WH-91','Orchid'): expect_search(unsafe,0)
        expect_search('1000-02',7)
        expect_search('',7)
        mode = 'page'
        refresh()
        expect(rows).to_have_count(25)
        expect(rows.first).to_contain_text('Page one')
        next_page = report.get_by_role('button',name='Next page')
        next_page.click()
        expect(rows).to_have_count(1)
        expect(rows.first).to_contain_text('Page two')
        assert calls[-1]==(op,dict(business_id=key(1),as_of=stamp,snapshot='a'*64,page=1))
        expect_search('Page one',0)
        expect_search('',1)
        report.get_by_role('button',name='Previous page').click()
        expect(rows).to_have_count(25)
        mode = 'changed'
        next_page.click()
        expect(report).to_contain_text('report changed')
        expect(rows).to_have_count(0)
        mode = 'normal'
        report.locator('[role=alert] button').click()
        expect(rows).to_have_count(2)
        assert calls[-1]==(op,dict(business_id=key(1)))

        visit(path,site=11)
        expect(rows.first).to_contain_text(names[0])
        assert calls[-1]==(op,dict(business_id=key(1),site_id=key(11)))
        report.locator('summary').click()
        report.locator('#ap-from').fill('2026-12-21T00:00')
        report.locator('#ap-until').fill('2026-12-21T00:30')
        report.locator('[type=submit]').click()
        expect(report.locator('.ap-applied-period')).to_contain_text('00:30:00')
        period = dict(business_id=key(1),site_id=key(11),from_at='2026-12-20T18:00:00.000Z',as_of='2026-12-20T18:30:00.000Z')
        assert calls[-1]==(op,period)
        page.select_option('#language','BN')
        expect(report.locator('.ap-applied-period')).to_contain_text('০০:৩০:০০')
        expect(rows.first).to_contain_text('Orchid Mills ৭')
        assert calls[-1]==(op,period)
        for refusal in ('foreign','denied'):
            mode = refusal
            refresh()
            expect(report.locator('.ap-note[role=alert]')).to_be_visible()
            expect(rows).to_have_count(0)
            expect(search).to_have_count(0)
            assert not any(s in report.inner_text() for s in ['Other books','Orchid','River'])
            mode = 'normal'
            report.locator('.ap-note button.ap-button').click()
            expect(rows.first).to_contain_text('Orchid Mills ৭')

        # A delayed site result must not populate a new business or its search.
        mode = 'delay'
        with page.expect_request(origin+'api/v1/workspace/'+op):
            refresh()
        expect(rows).to_have_count(0)
        expect(search).to_have_count(0)
        mode = 'normal'
        visit(path,business=2)
        expect(rows.first).to_contain_text('Paint House')
        assert calls[-1]==(op,dict(business_id=key(2)))
        route,late = pending.pop()
        route.fulfill(json=late)
        expect_search('Former',0)
        expect_search('',1)
        expect(rows.first).to_contain_text('Paint House')
        assert 'Orchid' not in report.inner_text()
    page.close()
    assert not errors and not pending, errors

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    for theme in ('light','dark','system'):
        exercise(browser,theme)
    browser.close()
`],{stdio:'inherit'});
});
