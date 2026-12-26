import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';

test('signed treasury separates budgets, commitments, credit and approvals in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

# The list says since opening_sheet came (C10-CONNECT, 8083111307) what was approved. Then nobody has to write it a second time.
TOLD=sys.argv[1]=='told'

def exercise(info,browser,count):
    before=count()
    origin=info['origin']
    base=origin+'/#/o/money/O22/'+info['tenant']+'/f/'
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
        p.expected=None
        def guard(route):
            req=route.request
            if req.url.startswith(origin+'/') and req.method=='GET': return route.continue_()
            if req.url.startswith(endpoint) and req.method=='POST':
                op=req.url[len(endpoint):]
                p.posts.append(op)
                if op in ['catalog','status','hierarchy','reviews','my_requests','forms','duplicates','treasury'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
                if op=='publish_budget' and p.expected and actor=='treasurer':
                    body=req.post_data_json
                    assert body['idempotency_key'] and body['input']['purpose_key']==p.expected
                    assert body['input']['review_id']==p.approved
                    assert body['input']['approved_amount']=='900'
                    assert body['input']['entity_id']==info['b04']['entity']
                    assert body['input']['period_id']==info['b04']['periods']['jan']
                    p.expected=None
                    return route.continue_()
            route.abort()
        p.route('**/*',guard)
        with p.expect_response(endpoint+'treasury') as first:
            p.goto(base+'treasury')
        p.approved=next(row['review_id'] for row in first.value.json()['rows'] if row['id']==info['b04']['unused'])
        return p

    def layout(p,lang,shot=None):
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert not any(token in p.locator('#app').inner_text() for token in ('PublishBudget','ReserveHeadroom','b04_consume_commitment',info['users']['staff']['principal'][:8]))
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    words={
    'EN': {'budget': 'Budget', 'mark': 'PROVISIONAL', 'screen': 'Budgets and credit', 'free': 'Still free', 'aside': 'Money set aside', 'credit': 'Credit limits',
           'asks': 'Approval requests', 'spend': 'Using set-aside money needs a checked record', 'held': 'Not open yet', 'approve': 'Approve',
           'ledger': 'Recording into the accounts is not switched on yet.'},
    'BN': {'budget': 'বাজেট', 'mark': 'অস্থায়ী', 'screen': 'বাজেট ও ক্রেডিট', 'free': 'এখনো খালি', 'aside': 'আলাদা রাখা টাকা', 'credit': 'ক্রেডিট লিমিট',
           'asks': 'অ্যাপ্রুভালের অনুরোধ', 'spend': 'আলাদা রাখা টাকা ব্যবহার করতে', 'held': 'এখনো চালু হয়নি', 'approve': 'অ্যাপ্রুভ করুন',
           'ledger': 'হিসাবের খাতায় তোলা এখনো চালু হয়নি।'},
    'ENG_BNG': {'budget': 'Budget · বাজেট', 'mark': 'PROVISIONAL · অস্থায়ী', 'screen': 'Budget ও Credit', 'free': 'এখনো খালি', 'aside': 'আলাদা রাখা টাকা (Commitment)',
                'credit': 'Credit Limit · ক্রেডিট লিমিট', 'asks': 'Approval Request', 'spend': 'আলাদা রাখা টাকা Use করতে', 'held': 'এখনো চালু হয়নি',
                'approve': 'Approve করুন', 'ledger': 'হিসাবের খাতায় Post করা এখনো চালু হয়নি।'},
}


    assert info.get('b04')
    for lang,w in words.items():
        p=open_page('treasurer',lang)
        expect(p.locator('#app [role=note]',has_text=w['mark'])).to_have_count(1)
        budget=p.locator('li[data-kind=BUDGET] article',has_text='ops.purchasing').filter(has_text='2026-12-01')
        expect(budget).to_have_count(1)
        expect(budget).to_contain_text(w['free'])
        for n in ('550','800'):
            expect(budget).to_contain_text(n.translate(str.maketrans('0123456789','০১২৩৪৫৬৭৮৯')) if lang=='BN' else n)
        for key in ('aside','credit','asks'):
            expect(p.locator('#app h4',has_text=w[key])).to_have_count(1)
        credit=p.locator('li[data-kind=CREDIT] article',has_text='Synthetic Wholesale Ltd')
        expect(credit).to_contain_text('১,৫০০' if lang=='BN' else '1,500')
        reserved=p.locator('li[data-kind=COMMITMENT] article',has_text='ops.repairs · v1')
        expect(reserved).to_contain_text('২৫০' if lang=='BN' else '250')
        expect(budget.locator('a')).to_contain_text('ops purchasing',use_inner_text=True)
        expect(reserved.locator('a')).to_contain_text('ops repairs · v১' if lang=='BN' else 'ops repairs · v1',use_inner_text=True)
        for kind in ('APPROVAL','CREDIT','COMMITMENT','BUDGET'):
            link=p.locator(f'li[data-kind={kind}] article a').first
            name=link.inner_text()
            link.click()
            expect(p.locator('.ap-card h3')).to_have_text(name,use_inner_text=True)
            p.go_back()
            expect(link).to_be_visible()
        layout(p,lang,'treasury')
        p.locator('a[href$="/publish_budget/'+info['b04']['unused']+'"]').click()
        expect(p.locator('.ap-sheet select').first).to_be_disabled()
        layout(p,lang,'publish')
        p.goto(base+'b04_consume_commitment')
        held=p.locator('.ap-held-control')
        expect(held).to_be_disabled()
        expect(held).to_contain_text(w['held'])
        expect(p.locator('.ap-form')).to_contain_text(w['spend'])
        layout(p,lang)
        assert 'treasury' in p.posts and not p.writes
        p.close()
    assert count()==before
    p=open_page('treasurer','EN')
    approval=p.locator('li[data-kind=APPROVAL] article',has_text=info['b04']['unused'])
    expect(approval).to_contain_text('XTS 900',use_inner_text=True)
    action=approval.locator('a.ap-button')
    action.click()
    if TOLD:
        for key in ('entity_id','period_id','purpose_key'): expect(p.locator('#ap-input-'+key)).to_have_count(0)
        for text in ('Synthetic Trading Ltd','January','ops purchasing'): expect(p.locator('.ap-sheet .ap-desk-facts')).to_contain_text(text)
    for key,value in [] if TOLD else [('entity_id','Synthetic Trading Ltd'),('period_id','January')]:
        pick=p.locator('#ap-input-'+key)
        option=pick.locator('option',has_text=value)
        expect(option).to_have_count(1)
        if key=='period_id': expect(option).to_contain_text('Synthetic Trading Ltd')
        pick.select_option(value=option.get_attribute('value'))
    for purpose in ('ops.purchasing',) if TOLD else ('ops.other','ops.purchasing'):
        # A purpose outside the list of names is written under "another value".
        if not TOLD:
            p.select_option('#ap-input-purpose_key','*')
            p.fill('#ap-other-purpose_key',purpose)
        p.expected=purpose
        with p.expect_response(endpoint+'publish_budget') as response:
            p.locator('.ap-sheet button[type=submit]').click()
        if purpose=='ops.other':
            expect(p.locator('.ap-sheet [role=status]:visible')).to_contain_text('does not match exactly these values')
        else:
            assert response.value.json()['status']=='COMMITTED'
            expect(p.locator('.ap-sheet [role=status]:visible',has_text='Done')).to_have_count(1)
    p.reload()
    p.goto(base+'treasury')
    budget=p.locator('li[data-kind=BUDGET] article',has_text='ops.purchasing').filter(has_text='2027-01-01')
    expect(budget).to_contain_text('XTS 900',use_inner_text=True)
    expect(approval).to_have_count(1)
    expect(action).to_have_count(0)
    assert p.writes==['publish_budget']*(1 if TOLD else 2)
    p.close()

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_treasury'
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
`,CONSOLE_OPS.opening_sheet ? 'told' : 'asked'],{stdio:['ignore','inherit','inherit']});
});
