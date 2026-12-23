// Signed Playwright journey included in tests/app-purchase-screen.test.mjs.
// The socket fixture accepts control messages only from its test parent.
export const supplierJourney=String.raw`
def supplier_journey(open_page,info,server):
    def control(message):
        server.stdin.write(message+'\n')
        server.stdin.flush()
        return json.loads(server.stdout.readline())
    origin=info['origin']
    endpoint=origin+'/api/v1/workspace/'
    write=endpoint+'record_purchase_request_synthetic'
    results=endpoint+'purchase_requests'
    options=endpoint+'manual_purchase_options'
    before=control('counts')
    def prepare():
        page=open_page('buyer')
        page.goto(origin+'/#/o/parties/B11/'+info['tenant']+'/f/parties')
        page.locator('.ap-party a',has_text='Synthetic Wholesale Ltd').click()
        with page.expect_response(options) as choices:
            page.locator('.ap-supplier-demand a').click()
        assert choices.value.status==200
        assert [x['site_id'] for x in choices.value.json()['rows'] if x['kind']=='SITE']==[info['site']]
        page.select_option('#site_id',value=info['site'])
        page.select_option('#ap-form-language','EN')
        form=page.locator('.ap-purchase form')
        page.fill('#reason','Synthetic branch demand')
        need=datetime.now(timezone.utc)+timedelta(days=3,hours=6)
        page.fill('#needed_at',need.strftime('%Y-%m-%dT%H:%M'))
        for i,qty in enumerate(['৩.২৫','১.৭৫']):
            if i:
                form.locator('button[type=button].ap-button').last.click()
            page.select_option(f'#line-{i}-item',index=1)
            page.fill(f'#line-{i}-qty',qty)
            page.fill(f'#line-{i}-description',f'Synthetic delivery {i+1}')
        form.locator('[type=submit]').click()
        expect(page.locator('.ap-demand-review')).to_contain_text('Synthetic delivery 2')
        return page

    def shot(page,name):
        if os.getenv('APP_SHOTS'):
            page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/(name+'.png')))
    page=prepare()
    attempts=[]
    page.on('request',lambda req:attempts.append(req.post_data_json) if req.url==write else None)
    saved=[]
    def lose_reply(route):
        reply=route.fetch()
        assert reply.status==200 and reply.json()['status']=='COMMITTED'
        saved.append(reply.json()['receipt'])
        route.abort()
    page.route(write,lose_reply,times=1)
    send=page.locator('.ap-buy-send')
    send.click()
    expect(page.locator('.ap-purchase form [role=alert]')).not_to_be_empty()
    assert len(attempts)==len(saved)==1
    assert all(k not in attempts[0]['input'] for k in ('supplier_id','party_id','demand_ref'))
    expect(page.locator('#line-1-qty')).to_have_value('1.75')
    page.locator('.ap-purchase form [type=submit]').click()
    with page.expect_response(write) as replay,page.expect_response(results) as read:
        send.evaluate('b=>{b.click();b.click()}')
    assert len(attempts)==2 and attempts[0]==attempts[1] and attempts[0]['idempotency_key']
    assert replay.value.status==200 and replay.value.json()['status']=='REPLAYED'
    assert replay.value.json()['receipt']==saved[0]
    rid=saved[0]['purchase_request_id']
    assert read.value.status==200 and read.value.request.post_data_json['input']==dict(site_id=info['site'],purchase_request_id=rid)
    row,=read.value.json()['rows']
    assert row['purchase_request_id']==rid and row['business_id']==info['business'] and row['site_id']==info['site']
    assert [x['quantity'] for x in row['lines']]==['3.250000000000','1.750000000000']
    expect(page.locator('.ap-buy-result')).to_contain_text('1.75')
    for lang in ('BN','ENG_BNG','EN'):
        page.select_option('#ap-form-language',lang)
        expect(page.locator('.ap-buy-result')).to_contain_text('Synthetic flour')
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=850))
            sheet=page.locator('.ap-sheet')
            assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
            assert all(v not in sheet.inner_text() for v in [rid,info['site'],info['other'],'Synthetic TWO','RecordPurchaseRequestSynthetic','UTC'])
            if width in (390,1280):
                shot(page,f'replay-{lang}-{width}')
    assert len(attempts)==2
    after=control('counts')
    assert after==dict(requests=before['requests']+1,audit=before['audit']+1)
    page.close()

    page=prepare()
    assert control('arm')=='armed'
    with page.expect_response(options) as preflight,page.expect_response(write) as denied:
        page.locator('.ap-buy-send').click()
    assert preflight.value.status==200
    assert denied.value.status==403 and denied.value.json()['code']=='not_authorized'
    assert not denied.value.json().get('receipt') and denied.value.json()['effect_refs']==[]
    expect(page.locator('.ap-purchase [role=alert]')).to_have_text('This action is unavailable here.')
    expect(page.locator('.ap-buy-send,.ap-buy-result,.ap-purchase form')).to_have_count(0)
    assert control('denied')==after
    page.close()
`;
