"""Signed synthetic Chromium test. Run from repo root on a disposable socket only."""
from pathlib import Path
from datetime import date, timedelta
import json, os, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright, expect


def exercise(browser,p):
    info=json.loads(p.stdout.readline())
    origin=info['origin']
    def shot(page,name):
        if os.getenv('APP_SHOTS'):
            page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/(name+'.png')))
    page=browser.new_page(viewport=dict(width=390,height=844))
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    session=dict(access_token=info['token'],token_type='bearer',expires_in=3600,expires_at=4102444800,
        refresh_token='synthetic-not-used',user=dict(id=info['subject'],aud='authenticated',app_metadata={},user_metadata={},is_anonymous=False))
    page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");localStorage.setItem('core10.language','EN')")
    base=origin+'/#/b/'+info['business']+'/s/'+info['site']+'/'
    endpoint=origin+'/api/v1/workspace/'
    scope={'business_id':info['business'],'site_id':info['site']}
    page.goto(origin+'/#/o')
    page.wait_for_selector('.ap-tiles')
    report=page.locator('.ap-report')
    rows=report.locator('.ap-report-row')
    for route,op,count in [('reports/B46','trial_balance',2),('money/B42','journals',25)]:
        with page.expect_response(endpoint+op) as company:
            page.goto(origin+'/#/b/'+info['business']+'/'+route)
        assert company.value.status==200 and company.value.request.post_data_json['input']==dict(business_id=info['business'])
        report.locator('.ap-ledger-sites summary').click()
        with page.expect_response(endpoint+op) as reply:
            report.locator('.ap-ledger-sites a').click()
        expect(page).to_have_url(base+route)
        assert reply.value.status==200 and reply.value.request.post_data_json['input']==scope
        expect(rows).to_have_count(count)
        if op=='journals':
            expect(report).to_contain_text('Ledger date (may differ in Dhaka)')
            expect(report).to_contain_text('Reverses')
            expect(report).to_contain_text('Reversed by')
        for lang in ('BN','ENG_BNG','EN'):
            if page.input_value('#language')!=lang:
                with page.expect_response(endpoint+op):
                    page.select_option('#language',lang)
                expect(rows).to_have_count(count)
            for w in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=w,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                assert report.evaluate("e=>[...e.querySelectorAll('button,summary,input')].every(b=>!b.offsetHeight || b.offsetHeight>=44)")
                assert all(v not in report.inner_text() for v in (info['business'],info['site'],'UTC',reply.value.json()['snapshot']))
                if w in (390,1280):
                    screen=route.split('/')[1]
                    shot(page,f'{screen}-{lang}-{w}')
    with page.expect_response(endpoint+'journals') as first:
        report.locator('.ap-again').click()
    snapshot=first.value.json()
    assert snapshot['next_page']==1 and len(snapshot['rows'])==500
    with page.expect_response(endpoint+'journals') as tail:
        report.get_by_role('button',name='Next page').click()
    assert tail.value.request.post_data_json['input']==dict(scope,page=1,snapshot=snapshot['snapshot'],as_of=snapshot['as_of'])
    expect(rows).to_have_count(2)
    with page.expect_response(endpoint+'journals') as back:
        report.get_by_role('button',name='Previous page').click()
    assert back.value.json()['snapshot']==snapshot['snapshot']
    expect(rows).to_have_count(25)
    p.stdin.write('late\n')
    p.stdin.flush()
    assert p.stdout.readline().strip()=='posted'
    with page.expect_response(endpoint+'journals') as stale:
        report.get_by_role('button',name='Next page').click()
    assert stale.value.status==409 and stale.value.json()['reason']=='REPORT_CHANGED'
    expect(report).to_contain_text('report changed')
    expect(rows).to_have_count(0)
    with page.expect_response(endpoint+'journals') as fresh:
        report.locator('[role=alert] button').click()
    assert fresh.value.request.post_data_json['input']==scope
    assert fresh.value.json()['snapshot']!=snapshot['snapshot']
    report.locator('summary').click()
    report.locator('#ap-from').fill('2020-01-02T06:00')
    report.locator('#ap-until').fill('2020-01-01T06:00')
    report.locator('[type=submit]').click()
    expect(report).to_contain_text('Check the start')
    report.locator('#ap-from').fill('2020-01-01T06:00')
    with page.expect_response(endpoint+'journals') as period:
        report.locator('[type=submit]').click()
    assert period.value.request.post_data_json['input']==dict(scope,from_at='2020-01-01T00:00:00.000Z',as_of='2020-01-01T00:00:00.000Z')
    assert period.value.status==200
    expect(rows).to_have_count(0)
    # One journal posted at 00:30 Dhaka has the previous ledger date. Both
    # reports must use the selected instant, including across locale redraws.
    ledger_day=info['boundary'][:10]
    local_day=str(date.fromisoformat(ledger_day)+timedelta(days=1))
    start=local_day+'T00:00'
    cutoff=local_day+'T00:30'
    for route,op in [('money/B42','journals'),('reports/B46','trial_balance')]:
        if op=='trial_balance':
            with page.expect_response(endpoint+op) as other:
                page.goto(base+route)
            assert other.value.request.post_data_json['input']==scope
            report.locator('summary').click()
            expect(report.locator('#ap-from')).to_have_value('')
        report.locator('#ap-from').fill(start)
        report.locator('#ap-until').fill(local_day+'T00:29:59')
        with page.expect_response(endpoint+op) as early:
            report.locator('[type=submit]').click()
        assert early.value.status==200 and early.value.json()['rows']==[]
        report.locator('#ap-until').fill(cutoff)
        with page.expect_response(endpoint+op) as window:
            report.locator('[type=submit]').click()
        filtered=dict(scope,from_at=ledger_day+'T18:00:00.000Z',as_of=ledger_day+'T18:30:00.000Z')
        assert window.value.request.post_data_json['input']==filtered
        expect(rows).to_have_count(2)
        if op=='journals':
            assert {x['posted_on'] for x in window.value.json()['rows']}=={ledger_day}
            expect(rows.first).to_contain_text('Ledger date (may differ in Dhaka)')
        # Editing a date does not apply it. Changing language cannot expand
        # the report to all dates or erase the unsubmitted time.
        report.locator('#ap-until').fill(local_day+'T00:31')
        for lang in ('BN','ENG_BNG','EN'):
            with page.expect_response(endpoint+op) as relocalized:
                page.select_option('#language',lang)
            assert relocalized.value.request.post_data_json['input']==filtered
            expect(rows).to_have_count(2)
            expect(report.locator('#ap-from')).to_have_value(start)
            expect(report.locator('#ap-until')).to_have_value(local_day+'T00:31')
            expect(report.locator('#ap-until')).to_be_visible()
            clock=report.locator('.ap-applied-period').inner_text()
            assert ('০০:৩০:০০' if lang=='BN' else '00:30:00') in clock, clock
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert not errors,errors
    page.close()


def run(sock,db):
    with subprocess.Popen(['node','tests/app-ledger-browser.test.mjs','ledger-fixture',str(sock),db],
      text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as p:
        try:
            with sync_playwright() as engine:
                browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
                exercise(browser,p)
                browser.close()
        finally:
            p.stdin.close()
    assert p.returncode==0


if __name__ == '__main__':
    if len(sys.argv)==3:
        socket, database = sys.argv[1:]
        assert Path(socket).is_dir() and database=="ui_app_ledger"
        run(socket,database)
    else:
        assert len(sys.argv)==1
        import run_pg
        with tempfile.TemporaryDirectory(prefix='app-report-') as tmp:
            sock=Path(tmp)/'socket'
            sock.mkdir()
            cid,psql=run_pg.start(sock)
            try:
                psql('CREATE DATABASE ui_app_ledger')
                psql(run_pg.migration_sql(Path('migrations')),db='ui_app_ledger')
                run(sock,"ui_app_ledger")
            finally:
                subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
    print(json.dumps({"ui_app_ledger":"pass","tests":{"ledger":{"status":"PASS"}}}))
