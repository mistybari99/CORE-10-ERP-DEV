import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed paper forms show only public facts and available actions in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
from datetime import datetime,timedelta,timezone
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    origin=info['origin']
    base=origin+'/#/o/capture/B13/'+info['tenant']+'/f/'
    endpoint=origin+'/api/v1/workspace/'
    words=json.loads(Path('web/workspace-locales.json').read_text())['messages']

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
                if op in ['catalog','status','hierarchy','reviews','my_requests','forms','duplicates','openings'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
                if actor=='owner' and op=='capture_occurrence' and p.allow:
                    data=req.post_data_json['input']
                    assert data['origin_id']=='paper-0009' and data['form_version_id']==info['form']
                    assert data['form_hash'] and data['occurred_at']==p.stamp
                    facts={f['key']:f['value'] for f in data['values']}
                    assert facts==p.allow and 'note' not in facts
                    p.allow=None
                    return route.continue_()
            route.abort()
        p.route('**/*',guard)
        p.goto(base+'forms')
        return p

    def layout(p,lang,shot=None):
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert p.locator('.ap-facts').evaluate_all("els=>els.every(x=>getComputedStyle(x).display==='block')"),'one fact on each line'
            assert not any(token in p.locator('#app').inner_text() for token in ('CaptureOccurrence','capture_occurrence',info['users']['staff']['principal'][:8]))
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    for lang,lot,qty,private,dup in [('EN','Lot number','Quantity','Private field','may be a duplicate'),
            ('BN','লট নম্বর','পরিমাণ','ব্যক্তিগত ঘর','ডুপ্লিকেট হতে পারে'),
            ('ENG_BNG','Lot Number','Quantity','Private Field','Duplicate হতে পারে')]:
        p=open_page('owner',lang)
        form=p.locator('.ap-paper',has_text='synthetic-goods-received-v1 · r1')
        for word in (lot,qty,private): expect(form).to_contain_text(word,use_inner_text=True)
        expect(form.locator('a[href*="/capture_occurrence/"]')).to_have_count(1)
        entry=p.locator('.ap-paper',has_text='paper-0001')
        expect(entry).to_contain_text(lot+': LOT-A',use_inner_text=True)
        expect(entry).to_contain_text(qty+(': ২৫.৫' if lang=='BN' else ': 25.5'),use_inner_text=True)
        expect(p.locator('.ap-paper',has_text='online-0007')).to_contain_text(dup,use_inner_text=True)
        assert 'note' not in entry.inner_text().lower() and 'true' not in entry.inner_text()
        layout(p,lang,'paper')
        form.locator('a').click()
        expect(p.locator('.ap-sheet form select').first).to_be_disabled()
        layout(p,lang)
        for op in ('publish_form_version','capture_with_evidence','offline_replay'):
            p.goto(base+op)
            held=p.locator('.ap-held-control')
            expect(held).to_be_disabled()
            expect(held).to_contain_text('Not open yet' if lang=='EN' else 'এখনো চালু হয়নি')
            layout(p,lang)
        assert not p.writes
        p.close()
    # Additional synthetic response for a legitimate lot containing an underscore.
    p=open_page('owner','EN')
    def underscore(route):
        response=route.fetch()
        body=response.json()
        row=next(r for r in body['rows'] if r['origin_id']=='paper-0001')
        next(f for f in row['facts'] if f['key']=='lot')['value']='LOT_A'
        route.fulfill(response=response,json=body)
    p.route('**/workspace/forms',underscore)
    p.reload()
    entry=p.locator('.ap-paper',has_text='paper-0001')
    fact=entry.locator('.ap-facts li',has_text='Lot number')
    expect(fact.locator('.ap-info')).to_be_visible()
    assert 'LOT_A' not in fact.inner_text() and 'Nothing' not in fact.inner_text()
    fact.locator('.ap-info').click()
    expect(fact).to_contain_text('LOT_A',use_inner_text=True)
    p.close()
    assert count()==before

    p=open_page('owner','EN')
    p.goto(base+'capture_occurrence')
    selector=p.locator('.ap-sheet form select').first
    selector.select_option(index=1)
    p.fill('#ap-input-fact0','LOT-DRAFT')
    p.select_option('#ap-form-language','BN')
    expect(selector).to_have_value('0')
    expect(p.locator('#ap-input-fact0')).to_have_value('LOT-DRAFT')
    assert not p.writes and count()==before
    p.close()
    p=open_page('owner','EN')
    p.locator('.ap-paper a[href*="/capture_occurrence/"]').first.click()
    private=p.locator('.ap-private')
    expect(private.locator('input')).to_be_disabled()
    expect(private).to_contain_text('cannot be entered until a privacy rule is decided')
    now=datetime.now(timezone.utc).replace(microsecond=0)
    assert now.timestamp()*1000>=info['form_from']
    p.stamp=now.strftime('%Y-%m-%dT%H:%M:%S.000Z')
    p.fill('#ap-input-origin_id','paper-0009')
    # Chromium normalizes datetime-local to minutes when seconds are zero.
    # Playwright fill requires the same spelling as the normalized value.
    def wall_time(instant):
        return (instant+timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M:%S' if instant.second else '%Y-%m-%dT%H:%M')
    field=p.locator('#ap-input-occurred_at')
    for second in (0, 37):
        sample=wall_time(now.replace(second=second))
        field.fill(sample)
        expect(field).to_have_value(sample)
    field.fill(wall_time(now))
    p.fill('#ap-input-fact0','LOT-C')
    p.fill('#ap-input-fact1','3.1255')
    submit=p.locator('.ap-sheet button[type=submit]')
    p.allow=dict(lot='LOT-C',qty='3.1255')
    submit.click()
    expect(p.locator('.ap-sheet form [role=status]')).to_contain_text('too many decimal places')
    assert count()==before
    p.select_option('#ap-form-language','BN')
    expect(p.locator('#ap-input-fact0')).to_have_value('LOT-C')
    assert p.writes==['capture_occurrence']
    p.fill('#ap-input-fact1','3.125')
    p.select_option('#ap-input-fact2',label='হ্যাঁ')
    p.allow=dict(lot='LOT-C',qty='3.125',checked=True)
    submit.click()
    done=p.locator('.ap-capture-result')
    expect(done).to_contain_text('হয়ে গেছে')
    assert p.writes==['capture_occurrence','capture_occurrence'] and count()==before+1
    done.locator('a').click()
    entry=p.locator('.ap-paper',has_text='paper-0009')
    expect(entry).to_contain_text('LOT-C',use_inner_text=True)
    expect(entry).to_contain_text('৩.১২৫',use_inner_text=True)
    p.close()
    for lang in ('BN','ENG_BNG','EN'):
        p=open_page('owner',lang)
        entry=p.locator('.ap-paper',has_text='paper-0009')
        expect(entry).to_contain_text('৩.১২৫' if lang=='BN' else '3.125',use_inner_text=True)
        entry.evaluate("el=>el.scrollIntoView({block:'center'})")
        layout(p,lang,'captured')
        p.close()

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_paper'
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
