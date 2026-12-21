import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed books show the selected company, period and chart approvals in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    origin=info['origin']
    base=origin+'/#/o/money/O23/'+info['tenant']+'/f/'
    endpoint=origin+'/api/v1/workspace/'

    def open_page(actor,lang):
        user=info['users'][actor]
        session=dict(access_token=user['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,
                     refresh_token='synthetic-not-used',user=dict(id=user['subject'],aud='authenticated',
                     app_metadata={},user_metadata={},is_anonymous=False))
        p=browser.new_page(viewport={'width':390,'height':860},device_scale_factor=2,locale='en-US',timezone_id='America/New_York')
        p.set_default_timeout(12000)
        p.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");"+
                          "localStorage.setItem('core10.language',"+json.dumps(lang)+");")
        p.posts=[]
        p.writes=[]
        p.allow=None
        def guard(route):
            req=route.request
            if req.url.startswith(origin+'/') and req.method=='GET': return route.continue_()
            if req.url.startswith(endpoint) and req.method=='POST':
                op=req.url[len(endpoint):]
                p.posts.append(op)
                if op in ['catalog','status','hierarchy','reviews','my_requests','forms','duplicates','b04_books'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
                if op==p.allow and actor=='accountant':
                    p.allow=None
                    assert req.post_data_json['idempotency_key']
                    return route.continue_()
            route.abort()
        p.route('**/*',guard)
        p.goto(base+'b04_books')
        return p

    def layout(p,lang,shot=None):
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert not any(token in p.locator('#app').inner_text() for token in ('PostJournal','ReverseJournal','b04_post_journal','b04_reverse_journal','b04_publish_fx_rate','b04_register_chart_definition','PublishFxRate','PublishFXRate',info['users']['staff']['principal'][:8]))
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    words=json.loads(Path('web/workspace-locales.json').read_text())['messages']

    chart=info['b04books']['chart_approval']
    for lang in ('BN','ENG_BNG','EN'):
        def w(key): return words['ws.'+key][lang]
        p=open_page('accountant',lang)
        expect(p.locator('#app .ap-asof')).to_be_visible()
        expect(p.locator('#app p[role=note]')).to_contain_text(w('provisionalMark'))
        expect(p.locator('.ap-bar .ap-title')).to_have_text(w('screen.b04_ledger'))
        period=p.locator('li[data-kind=PERIOD]',has_text='Synthetic Trading Ltd · 2027-02-01 – 2027-02-28')
        expect(period).to_contain_text(w('value.OPEN'),use_inner_text=True)
        for field,day in [('starts_on',1),('ends_on',28)]:
            date=period.locator('dl > div',has_text=w('field.'+field)).locator('dd')
            value=f'February {day}, 2027' if lang=='EN' else None
            if lang!='EN':
                value=p.evaluate("(day)=>new Intl.DateTimeFormat('bn-BD',{day:'numeric',month:'long',year:'numeric',numberingSystem:'latn',timeZone:'Asia/Dhaka'}).format(new Date(Date.UTC(2027,1,day)))",day)
                if lang=='BN': value=value.translate(str.maketrans('0123456789','০১২৩৪৫৬৭৮৯'))
            expect(date).to_have_text(value,use_inner_text=True)
        approval=p.locator('li[data-kind=APPROVAL]',has_text=chart)
        expect(approval).to_contain_text('Synthetic Trading Ltd',use_inner_text=True)
        expect(approval.locator('a.ap-row')).to_contain_text(w('moneyStep.PublishChartOfAccounts'))
        expect(approval.locator('dl > div',has_text=w('field.revision')).locator('dd')).to_have_text('০' if lang=='BN' else '0')
        expect(approval.locator('a.ap-button')).to_contain_text(w('op.b04_publish_chart_of_accounts'))
        pending=p.locator('li[data-kind=APPROVAL]',has_text='2027-03-01')
        expect(pending).to_contain_text(w('moneyStep.DefineFiscalPeriod'),use_inner_text=True)
        expect(pending).to_contain_text(w('value.SUBMITTED'),use_inner_text=True)
        expect(pending.locator('a.ap-button')).to_have_count(0)
        template=p.locator('li[data-kind=CHART]',has_text='synthetic-shop-chart/1')
        expect(template.locator('dl > div',has_text=w('field.accounts')).locator('dd')).to_have_text('৪' if lang=='BN' else '4')
        company=p.locator('li[data-kind=ENTITY]',has_text='Synthetic Trading Ltd')
        expect(company.locator('a[href*="/b04_request_chart_approval/"]')).to_have_count(1)
        layout(p,lang,'books')
        approval.locator('a.ap-button').click()
        expect(p.locator('.ap-approved-chart')).to_contain_text('Synthetic Trading Ltd')
        expect(p.locator('.ap-sheet input,.ap-sheet select,.ap-sheet textarea')).to_have_count(0)
        layout(p,lang,'chart')
        for op in ('b04_register_chart_definition','b04_post_journal'):
            p.goto(base+op)
            expect(p.locator('.ap-held-control')).to_be_disabled()
            expect(p.locator('.ap-sheet button[type=submit]:enabled')).to_have_count(0)
            if op=='b04_register_chart_definition':
                expect(p.locator('.ap-sheet')).to_contain_text(w('hold.EVIDENCE_PRODUCER_HELD'),use_inner_text=True)
        assert not p.writes
        p.close()
    p=open_page('viewer','EN')
    expect(p.locator('#app [role=alert]')).to_have_count(1)
    expect(p.locator('li[data-kind]')).to_have_count(0)
    p.close()
    assert count()==before

    p=open_page('accountant','EN')
    with p.expect_response(endpoint+'b04_books') as initial: p.reload()
    terms=next(row for row in initial.value.json()['rows'] if row['id']==chart)
    approval=p.locator('li[data-kind=APPROVAL]',has_text=chart)
    approval.locator('a.ap-button').click()
    expect(p.locator('.ap-sheet input,.ap-sheet select,.ap-sheet textarea')).to_have_count(0)
    def submit(op):
        p.allow=op
        with p.expect_response(endpoint+op) as sent,p.expect_response(endpoint+'b04_books') as refresh:
            p.locator('.ap-sheet button[type=submit]').click()
        payload=sent.value.request.post_data_json['input']
        if op=='b04_publish_chart_of_accounts':
            assert payload==dict(entity_id=terms['entity_id'],account_definition_ref=terms['definition_id'],
                revision=int(terms['revision']),effective_from=terms['effective_from'],review_id=terms['review_id'])
        else:
            assert payload['valid_until']==expected
        result=sent.value.json()
        assert result['status']=='COMMITTED'
        receipt=p.locator('.ap-book-receipt[data-form^="'+op+':"]')
        expect(receipt).to_contain_text('Done')
        return result['receipt'],refresh.value.json()['rows'],receipt
    saved,rows,receipt=submit('b04_publish_chart_of_accounts')
    expect(approval).to_have_count(1)
    expect(approval.locator('a.ap-button')).to_have_count(0)
    expect(receipt).to_contain_text(saved['account_plan_id'])
    for code in ('1000','1100','2000','4000'):
        account=p.locator('li[data-kind=ACCOUNT]',has_text='Synthetic Trading Ltd · '+code)
        expect(account).to_have_count(1)
        assert code not in account.inner_text()
    plan=p.locator('li[data-kind=PLAN]',has_text='synthetic-shop-chart/1')
    expect(plan).to_have_count(1)
    expect(plan.locator('dl > div',has_text=words['ws.field.revision']['EN']).locator('dd')).to_have_text('0')
    account.locator('a.ap-row').click()
    expect(p.locator('.ap-card h3')).to_be_visible()
    expect(p.locator('.ap-book-receipt')).to_have_count(0)
    p.go_back()
    expect(receipt).to_be_visible()
    p.goto(base+'b04_request_chart_approval')
    expect(p.locator('label[for=ap-input-valid_until]')).to_contain_text('Dhaka time')
    p.goto(base+'b04_request_period_approval')
    expect(p.locator('label[for=ap-input-valid_until]')).to_contain_text('Dhaka time')
    day=p.evaluate('new Date(Date.now()+2*864e5).toISOString().slice(0,10)')
    expected=day+'T06:00:00.000Z'
    company=p.locator('#ap-input-entity_id')
    company.select_option(value=company.locator('option',has_text='Synthetic Trading Ltd').get_attribute('value'))
    for key,value in [('starts_on','2027-04-01'),('ends_on','2027-04-30'),('reason','April books'),
                      ('valid_until',day+'T12:00')]:
        p.fill('#ap-input-'+key,value)
    saved,rows,receipt=submit('b04_request_period_approval')
    expect(receipt).to_contain_text('Waiting for reviewers')
    period=p.locator('li[data-kind=APPROVAL]',has_text=saved['request_id'])
    for value in ('Accounting period','2027-04-01','Waiting for reviewers'): expect(period).to_contain_text(value)
    assert p.writes==['b04_publish_chart_of_accounts','b04_request_period_approval']
    p.close()
    p=open_page('rev1','EN')
    p.goto(origin+'/#/o/approvals/O06/'+info['tenant']+'/f/reviews')
    expect(p.locator('.ap-review',has_text='Accounting period')).to_have_count(2)
    assert not p.writes
    p.close()

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_books'
        psql('CREATE DATABASE '+db)
        psql(run_pg.migration_sql(Path('migrations')),db=db)
        server=subprocess.Popen(['node','ui/tests/ui-live-server.mjs',str(sock),db],
                                env=dict(PATH=os.environ['PATH'],HOME=tmp,PGPASSFILE=os.devnull),stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            info=json.loads(server.stdout.readline())
            def count(): return int(psql('SELECT count(*) FROM ops.command_receipt',db=db))
            with sync_playwright() as engine:
                browser=engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'))
                exercise(info,browser,count)
                browser.close()
        finally:
            server.stdin.close()
            server.wait(timeout=20)
    finally:
        subprocess.run([*run_pg.docker,'stop','--time','20',cid],env=run_pg.env,capture_output=True,check=True)
`],{stdio:['ignore','inherit','inherit']});
});
