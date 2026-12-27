import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed item conversion and duplicate barcode refusal in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    origin=info['origin']
    base=origin+'/#/o/items/'+info['tenant']+'/f/'
    endpoint=origin+'/api/v1/workspace/'
    words=json.loads(Path('web/workspace-locales.json').read_text())['messages']

    def open_page(actor,lang,no_registry=False):
        user=info['users'][actor]
        session=dict(access_token=user['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,
                     refresh_token='synthetic-not-used',user=dict(id=user['subject'],aud='authenticated',
                     app_metadata={},user_metadata={},is_anonymous=False))
        p=browser.new_page(viewport={'width':390,'height':860},device_scale_factor=2,locale='en-US',timezone_id='America/New_York')
        p.set_default_timeout(12000)
        p.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");"+
                          "localStorage.setItem('core10.language',"+json.dumps(lang)+");")
        p.check_index=False
        p.posts=[]
        p.writes=[]
        p.allow=None
        def guard(route):
            req=route.request
            if no_registry and req.url in [origin+'/preview-registry.json',origin+'/app-text.js']: return route.abort()
            if req.url.startswith(origin+'/') and req.method=='GET': return route.continue_()
            if req.url.startswith(endpoint) and req.method=='POST':
                op=req.url[len(endpoint):]
                p.posts.append(op)
                if op=='my_authority':
                    body=req.post_data_json
                    assert set(body)=={'tenant_id','scope_id','input'} and body['tenant_id']==info['tenant']
                    assert body['input'] in [dict(actions=[key]) for key in ['PublishConversion','RegisterBarcode','RegisterItem']] or (
                        p.check_index and body['input']==dict(actions=['RegisterItem','RegisterParty','PublishConversion','RegisterBarcode']))
                    return route.continue_()
                if op in ['catalog','status','hierarchy','reviews','my_requests','items','units','barcodes'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
                if actor=='owner' and p.allow==op:
                    data=req.post_data_json['input']
                    if op=='publish_conversion':
                        assert data['rounding']=='HALF_EVEN' and data['effective_from']
                        assert data['from_uom_id']==info['units']['box'] and data['to_uom_id']==info['units']['kg']
                        assert data['item_id']==info['items']['lentil'] and data['numerator']=='2.5' and data['denominator']=='1'
                    elif op=='register_item':
                        assert data==dict(item_name='Synthetic flour',item_kind='GOODS',base_uom_id=info['units']['kg'])
                    elif op=='register_barcode' and hasattr(p,'created_item'):
                        assert data==dict(code='2000000000024',item_id=p.created_item,scheme='EAN13')
                    else:
                        assert op=='register_barcode' and data['code']=='2000000000017'
                        assert data['item_id']==info['items']['lentil'] and data['scheme']=='EAN13'
                    p.allow=None
                    return route.continue_()
            route.abort()
        p.route('**/*',guard)
        p.goto(base+'units')
        return p

    def layout(p,lang,shot=None):
        for width in (320,360,390,411,768,1024,1280,1440):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert not any(token in p.locator('#app').inner_text() for token in ('PublishConversion','register_barcode',info['users']['staff']['principal'][:8]))
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    p=open_page('owner','EN')
    p.goto(base+'publish_conversion')
    # "1 box = 2.5 kg, for lentils": two units, the item and one number. Everything else the page writes itself.
    # Rice is counted in pieces here, so a box of so many kilograms could never be used for it: it is not offered.
    p.select_option('#big',info['units']['box'])
    p.select_option('#small',info['units']['kg'])
    assert p.locator('#who option').evaluate_all('l=>l.slice(1).map(x=>x.value)')==[info['items']['lentil']]
    p.select_option('#who',info['items']['lentil'])
    p.fill('#count','2.5')
    assert p.locator('.ap-desk :is(input,select)').count()==4
    layout(p,'EN','pack-live')
    submit=p.locator('.ap-sheet button[type=submit]')
    p.allow='publish_conversion'
    p.locator('.ap-buy-send').click()
    expect(p.locator('.ap-desk-done')).to_contain_text('1 box = 2.5 kg')
    expect(p.locator('.ap-desk .ap-report-row',has_text='1 box = 2.5 kg')).to_have_count(1)
    p.goto(base+'units')
    expect(p.locator('.ap-conversion',has_text='1 box = 2.5 kg')).to_have_count(1)
    assert count()==before+1
    p.goto(base+'register_barcode')
    p.select_option('#ap-input-item_id',info['items']['lentil'])
    p.fill('#ap-input-code','2000000000017')
    p.select_option('#ap-input-scheme','EAN13')
    p.allow='register_barcode'
    submit.click()
    expect(p.locator('.ap-sheet form [role=status]')).to_contain_text('already belongs to another item')
    assert p.writes==['publish_conversion','register_barcode']
    assert count()==before+1
    p.goto(base+'barcodes')
    expect(p.locator('.ap-rows a',has_text='2000000000017')).to_have_count(1)
    expect(p.locator('.ap-rows a',has_text='2000000000017')).to_contain_text('Synthetic Rice 5kg')
    p.close()
    for lang in ('BN','ENG_BNG','EN'):
        p=open_page('owner',lang)
        row=p.locator('.ap-conversion',has_text='১ বাক্স = ২.৫ কেজি' if lang=='BN' else '1 box = 2.5 kg')
        expect(row).to_have_count(1)
        row.evaluate("el=>el.scrollIntoView({block:'center'})")
        layout(p,lang,'conversion')
        p.close()

    p=open_page('owner','EN',no_registry=True)
    p.goto(origin+'/#/o/system/O19')
    expect(p.locator('.ap-work-index .ap-rows').first).to_be_visible()
    expect(p.locator('.ap-work-check,.ap-work-index .ap-chip-operational')).to_have_count(0)
    assert 'my_authority' not in p.posts and not p.writes
    p.close()

    # O19: check only on explicit request. The real form must verify again.
    for actor,lang in [('staff','BN'),('owner','BN'),('owner','ENG_BNG'),('owner','EN')]:
        p=open_page(actor,lang)
        p.check_index=True
        p.goto(origin+'/#/o/system/O19')
        index=p.locator('.ap-work-index')
        check=index.locator('.ap-work-check')
        expect(check).to_be_visible()
        expect(index.locator('.ap-chip-operational')).to_have_count(0)
        assert 'my_authority' not in p.posts
        check.click()
        expect(check).to_be_enabled()
        assert p.posts.count('my_authority')==1 and not p.writes
        if actor=='staff':
            expect(index.locator('.ap-chip-operational')).to_have_count(0)
            p.close()
            continue
        expect(index.locator('.ap-chip-operational')).to_have_count(4)
        expect(index.locator('.ap-chip-live')).to_have_count(0)
        expect(index.locator('.ap-chip-built_held').first).to_be_hidden()
        index.locator('.ap-fold>summary').last.click()
        expect(index.locator('.ap-chip-built_held').first).to_be_visible()
        layout(p,lang,'access')
        pick=index.locator('a[href$="/register_item"]')
        name=pick.locator('.ap-row-name').inner_text()
        p.context.set_offline(True)
        expect(check).to_be_disabled()
        expect(index.locator('.ap-chip-operational')).to_have_count(0)
        p.context.set_offline(False)
        expect(check).to_be_enabled()
        expect(index.locator('.ap-chip-operational')).to_have_count(0)
        index.locator('input').fill(name)
        expect(pick).to_be_visible()
        pick.click()
        expect(p.locator('#ap-input-item_name')).to_be_visible()
        assert p.posts.count('my_authority')==2 and not p.writes
        p.fill('#ap-input-item_name','Draft flour')
        p.go_back()
        expect(check).to_be_visible()
        expect(index.locator('.ap-chip-operational')).to_have_count(0)
        index.locator('input').fill(name)
        pick.click()
        expect(p.locator('#ap-input-item_name')).to_have_value('Draft flour')
        assert p.posts.count('my_authority')==3 and not p.writes
        p.close()

    # Real receipts, separately authorized picker, linked write and both master reads.
    p=open_page('owner','BN')
    p.goto(base+'register_item')
    p.fill('#ap-input-item_name','Synthetic flour')
    p.select_option('#ap-input-item_kind','GOODS')
    p.select_option('#ap-input-base_uom_id',info['units']['kg'])
    for lang in ['BN','ENG_BNG','EN']:
        p.select_option('#ap-form-language',lang)
        expect(p.locator('#ap-input-item_name')).to_have_value('Synthetic flour')
        expect(p.locator('#ap-input-item_kind')).to_have_value('GOODS')
        layout(p,lang,'new-item')
    p.allow='register_item'
    with p.expect_response(endpoint+'register_item') as answer:
        p.locator('.ap-sheet [type=submit]').click()
    assert answer.value.ok
    p.created_item=answer.value.json()['receipt']['item_id']
    receipt=p.locator('.ap-master-result')
    expect(receipt.locator('.ap-next-code')).to_be_visible()
    assert count()==before+2
    saved=receipt.locator('.ap-record-link').get_attribute('href')
    assert saved.endswith('/items/'+p.created_item)
    for lang in ['BN','ENG_BNG','EN']:
        p.select_option('#ap-form-language',lang)
        expect(receipt.locator('.ap-next-code')).to_be_visible()
        layout(p,lang,'item-done')
    receipt.locator('.ap-next-code').click()
    item=p.locator('#ap-input-item_id')
    expect(item).to_have_value(p.created_item)
    expect(item).to_be_disabled()
    p.fill('#ap-input-code','২০০০০০০০০০০২৪')
    p.select_option('#ap-input-scheme','EAN13')
    for lang in ['BN','ENG_BNG','EN']:
        p.select_option('#ap-form-language',lang)
        expect(item).to_have_value(p.created_item)
        expect(p.locator('#ap-input-code')).to_have_value('২০০০০০০০০০০২৪')
        layout(p,lang,'add-code')
    p.allow='register_barcode'
    with p.expect_response(endpoint+'register_barcode') as answer:
        p.locator('.ap-sheet [type=submit]').click()
    assert answer.value.ok
    code=answer.value.json()['receipt']['barcode_id']
    record=receipt.locator('.ap-record-link')
    expect(record).to_be_visible()
    assert record.get_attribute('href').endswith('/barcodes/'+code)
    record.click()
    expect(p.locator('.ap-card').first).to_contain_text('Synthetic flour')
    expect(p.locator('#app')).to_contain_text('2000000000024')
    p.goto(origin+'/'+saved)
    expect(p.locator('.ap-card').first).to_contain_text('Synthetic flour')
    expect(p.locator('#app')).to_contain_text('2000000000024')
    assert p.writes==['register_item','register_barcode'] and count()==before+3
    p.goto(base+'register_barcode/'+info['tenant'])
    expect(p.locator('.ap-sheet button[type=submit]')).to_be_disabled()
    assert count()==before+3
    p.close()

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_conversion'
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
