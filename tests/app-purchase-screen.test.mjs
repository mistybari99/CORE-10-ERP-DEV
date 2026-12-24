import {createInterface} from 'node:readline';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {actionResult,sendAttempt} from '../web/app-actions.js';
import {purchasePayload,purchaseScope,historyCursor,nextPurchaseDraft,invalidatePurchaseResults,purchaseOptions,currentPurchaseSelection} from '../web/app-buying.js';
import {opState,screenOps,MENU} from '../web/app-main.js';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

const op='record_purchase_request_synthetic';
if (process.argv.length===2) test('B15 requires a released site picker, request and stored results',()=>{
  const read={kind:'read',outcome:'SUPPORTED'};
  const write={kind:'command',outcome:'SUPPORTED',action:'RecordPurchaseRequestSynthetic'};
  const catalog={ops:{[op]:write,manual_purchase_options:read,purchase_requests:read},screens:{b04_purchase:{ops:[op]}}};
  assert.equal(opState(catalog,op),'LIVE');
  assert.ok(screenOps(catalog,MENU.find(r=>r.id==='B15')).includes(op));
  for (const k of ['manual_purchase_options','purchase_requests'])
    assert.equal(opState({...catalog,ops:{...catalog.ops,[k]:{...read,outcome:'HELD'}}},op),'BUILT');
  assert.equal(opState({...catalog,ops:{purchase_requests:read}},'purchase_requests'),'BUILT');
  assert.equal(opState({...catalog,screens:{}},op),'BUILT');
  assert.equal(opState({explore:{ops:{[op]:write}}},op),'BUILT');
});
if (process.argv.length===2) test('Late purchase completion keeps drafts opened during navigation',async()=>{
  const cache=new Map([['old list',{tenant:'one',list:true,site:'A'}]]);
  const completion=Promise.resolve().then(()=>invalidatePurchaseResults(cache,'one','A'));
  cache.set('next draft',{tenant:'one',site:'B',lines:[{qty:'3.25'}]});
  cache.set('same site draft',{tenant:'one',site:'A',lines:[{qty:'1'}]});
  cache.set('other tenant',{tenant:'two',site:'A',list:true});
  await completion;
  assert.deepEqual([...cache.keys()],['next draft','same site draft','other tenant']);
  assert.equal(cache.get('next draft').lines[0].qty,'3.25');
});
if (process.argv.length===2) test('New request at B preserves unsent A while discarding B, permission and receipt',()=>{
  const a={reason:'A',when:'2026-12-21',lines:[{qty:'3.5'}]};
  const fresh=nextPurchaseDraft({tenant:'T',site:'B',done:true,receipt:{},places:[{}],goods:[{}],
    drafts:new Map([['A',a],['B',{reason:'B'}]])});
  assert.deepEqual(fresh,{tenant:'T',lines:[{}],drafts:new Map([['A',a]])});
});
if (process.argv.length===2) test('B15 follows independent item and site pages and rejects stale or missing grants',async()=>{
  const as_of='2026-12-23T00:00:00Z';
  const site={kind:'SITE',site_id:'one',business_id:'business',entity_id:'entity',site_label:'A',can_request:true};
  const item={kind:'ITEM',item_id:'flour',uom_id:'unit',unit:'kg',item_label:'Flour',precision:3};
  const first={as_of,page:0,next_page:1,complete:false,rows:[item]};
  const last={as_of,page:1,next_page:null,complete:false,rows:[site]};
  const calls=[];
  const response=await purchaseOptions(async input=>{calls.push(input); return input.page ? last : first;});
  assert.deepEqual(calls,[{},{page:1}]);
  const valid=(rows,complete=true)=>currentPurchaseSelection({...response,rows,complete},site,[item],[{item_id:'flour',uom_id:'unit'}]);
  assert.ok(valid(response.rows));
  for (const change of [{can_request:false},{can_request:undefined},{can_request:'true'},{site_id:'other'},{entity_id:'two'},{business_id:'two'}])
    assert.equal(valid([item,{...site,...change}]),false);
  for (const change of [{precision:2},{uom_id:'other'},{unit:'g'},{item_label:'Other'}])
    assert.equal(valid([site,{...item,...change}]),false);
  for (const rows of [[site],[item],[site,site,item],[site,item,item]]) assert.equal(valid(rows),false);
  assert.equal(valid(response.rows,false),false);
  for (const next_page of [0,2,null,undefined,'1']) await assert.rejects(purchaseOptions(async()=>({...first,next_page})));
  const signal=new AbortController();
  await assert.rejects(purchaseOptions(async()=>{signal.abort();return first;},signal.signal));
});
if (process.argv.length===2) test('B15 needs both receipt IDs and the stored request state',()=>{
  const id='11111111-1111-4111-8111-111111111111';
  const result=extra=>actionResult(op,{status:200,body:{status:'COMMITTED',receipt:{
    state:'REQUESTED',purchase_request_id:id,command_receipt_id:id,...extra}}});
  assert.equal(result({}),'ap.saved');
  for (const extra of [{state:null},{command_receipt_id:'bad'},{purchase_request_id:undefined}])
    assert.equal(result(extra),null);
});
if (process.argv.length===2) test('Business filter never rewrites workspace, site or receipt identity',()=>{
  const input={site_id:'site',purchase_request_id:'receipt'};
  assert.deepEqual(purchaseScope({business:'A',site:'site'},input),{...input,business_id:'A'});
  assert.deepEqual(purchaseScope({},input),input);
  assert.deepEqual(purchaseScope({business:'B'},{page:3}),{business_id:'B',page:3});
});
if (process.argv.length===2) test('Lost receipt retry from Owner and business shares one key for a verified site',async()=>{
  const target={business_id:'A',entity_id:'entity',site_id:'site',can_request:true};
  const ws={tenant_id:'t',scope_id:'s'},attempts=new Map(),sent=[];
  const submit=async(_op,body)=>{sent.push(body);throw Error('connection lost');};
  for (const route of [{business:'A'},{},{business:'A',site:'site'}]) {
    const input=purchasePayload(route,target,{reason:'same demand'});
    await sendAttempt({},submit,op,ws,input,attempts);
  }
  assert.equal(sent.length,3);
  assert.equal(sent[0].input.business_id,'A');
  assert.ok(sent[0].idempotency_key);
  assert.deepEqual(sent,[sent[0],sent[0],sent[0]]);
  assert.equal(purchasePayload({business:'B'},target,{}),null);
  assert.equal(purchasePayload({site:'elsewhere'},target,{}),null);
  assert.equal(purchasePayload({},{...target,can_request:false},{}),null);
});
if (process.argv.length===2) test('History follows only a server-issued boundary and verifies exact readback',()=>{
  const page=(ids,next=null)=>({rows:ids.map(purchase_request_id=>({purchase_request_id})),next_after_request_id:next,complete:!next});
  assert.equal(historyCursor(page(['a','b'],'b')),'b');
  assert.equal(historyCursor(page(['c']),'b'),null);
  assert.equal(historyCursor(page(['a']),null,'a'),null);
  assert.throws(()=>historyCursor({...page(['a']),complete:false}));
  assert.throws(()=>historyCursor(page(['a','c'],'c'),'b',null,['a','b']));
  assert.throws(()=>historyCursor({...page(['a']),page:1}));
  assert.throws(()=>historyCursor({...page(['c']),page:0},'b'));
  assert.equal(historyCursor({...page(['c']),page:null,complete:false},'b'),null);
  for (const bad of [page(['a','b'],'a'),page(['a','a']),page([],'x'),page([]),page(['b','c']),page(Array(201).fill('c'))])
    assert.throws(()=>historyCursor(bad,'b'));
  for (const bad of [page(['x']),page(['a','x']),page(['a'],'a'),{...page(['a']),complete:false}])
    assert.throws(()=>historyCursor(bad,null,'a'));
});
if (process.argv.length===2 && CONSOLE_OPS[op]) {
  test('Site-only buyer submits once and sees the stored quantities on the signed screen', () => {
    execFileSync('python3',['-c',String.raw`
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone

from playwright.sync_api import sync_playwright, expect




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
    assert control('supplier')=='ready'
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

def separate_drafts(open_page,info):
    # A second principal has explicit leaf grants on both sites. The original
    # buyer stays restricted. Saving TWO must not overwrite a draft on ONE.
    page=open_page('dual')
    endpoint=info['origin']+'/api/v1/workspace/'
    form=info['origin']+'/#/o/buying/B15/'+info['tenant']+'/f/record_purchase_request_synthetic'
    writes=[]
    page.on('request',lambda r:writes.append(r.post_data_json) if r.url==endpoint+'record_purchase_request_synthetic' else None)
    page.goto(form)
    expect(page.locator('#site_id option')).to_have_count(3)
    page.select_option('#ap-form-language','EN')
    for site,reason,qty,days in [('site','Keep at ONE','7.25',4),('other','Save at TWO','2.75',5)]:
        page.select_option('#site_id',value=info[site])
        expect(page.locator('#reason')).to_have_value('')
        expect(page.locator('#line-0-qty')).to_have_value('')
        page.select_option('#line-0-item',index=1)
        page.fill('#reason',reason)
        page.fill('#line-0-qty',qty)
        when=(datetime.now(timezone.utc)+timedelta(days=days,hours=6)).strftime('%Y-%m-%dT%H:%M')
        page.fill('#needed_at',when)
        if site=='site':
            first=when
    page.select_option('#site_id',value=info['site'])
    expect(page.locator('#reason')).to_have_value('Keep at ONE')
    expect(page.locator('#needed_at')).to_have_value(first)
    page.select_option('#site_id',value=info['other'])
    expect(page.locator('#line-0-qty')).to_have_value('2.75')
    page.locator('.ap-purchase form [type=submit]').click()
    expect(page.locator('.ap-demand-review')).not_to_contain_text('Keep at ONE')
    with page.expect_response(endpoint+'purchase_requests') as saved:
        page.locator('.ap-buy-send').click()
    assert saved.value.status==200 and saved.value.request.post_data_json['input']['site_id']==info['other']
    assert len(writes)==1 and writes[0]['input']['site_id']==info['other']
    expect(page.locator('.ap-buy-result')).to_contain_text('Synthetic TWO')
    with page.expect_response(endpoint+'manual_purchase_options'):
        page.locator('.ap-purchase').get_by_role('button',name='Request a purchase').click()
    page.select_option('#site_id',value=info['other'])
    expect(page.locator('#reason')).to_have_value('')
    expect(page.locator('#line-0-qty')).to_have_value('')
    page.select_option('#site_id',value=info['site'])
    page.goto(info['origin']+'/#/o')
    with page.expect_response(endpoint+'manual_purchase_options'):
        page.goto(form)
    expect(page.locator('#site_id')).to_have_value(info['site'])
    expect(page.locator('#reason')).to_have_value('Keep at ONE')
    expect(page.locator('#needed_at')).to_have_value(first)
    for lang,qty in [('BN','৭.২৫'),('ENG_BNG','7.25'),('EN','7.25')]:
        page.select_option('#ap-form-language',lang)
        expect(page.locator('#line-0-qty')).to_have_value(qty)
        expect(page.locator('.ap-buy-result')).to_have_count(0)
    assert len(writes)==1
    page.close()


def typed_names(open_page,info,server):
    # Names people typed look like codes to a filter. The form must show them and store them letter for letter.
    server.stdin.write('names\n')
    server.stdin.flush()
    names=json.loads(server.stdout.readline())
    page=open_page('dual')
    page.goto(info['origin']+'/#/o/buying/B15/'+info['tenant']+'/f/record_purchase_request_synthetic')
    page.select_option('#site_id',value=info['site'])
    for lang in ('EN','ENG_BNG','BN'):
        page.select_option('#ap-form-language',lang)
        for name,item in names.items():
            expect(page.locator(f'#line-0-item option[value="{item}"]')).to_contain_text(name)
    form=page.locator('.ap-purchase form')
    page.fill('#reason','Synthetic names')
    page.fill('#needed_at',(datetime.now(timezone.utc)+timedelta(days=3,hours=6)).strftime('%Y-%m-%dT%H:%M'))
    for i,(name,item) in enumerate(names.items()):
        if i:
            form.locator('button[type=button].ap-button').last.click()
        page.select_option(f'#line-{i}-item',value=item)
        page.fill(f'#line-{i}-qty',str(i+1))
        expect(page.locator(f'#line-{i}-description')).to_have_value(name)
    form.locator('[type=submit]').click()
    for name in names:
        expect(page.locator('.ap-demand-review')).to_contain_text(name)
    with page.expect_response(info['origin']+'/api/v1/workspace/purchase_requests') as read:
        page.locator('.ap-buy-send').click()
    assert [x['item_label'] for x in read.value.json()['rows'][0]['lines']]==list(names)
    for name in names:
        expect(page.locator('.ap-buy-result')).to_contain_text(name)
    server.stdin.write('descriptions\n')
    server.stdin.flush()
    stored=json.loads(server.stdout.readline())
    assert stored==[[name,name] for name in names],stored
    page.close()


def exercise(browser, info, server):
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
    base=origin+'/#/o/system/O19/'+info['tenant']+'/f/'
    page=open_page('buyer')
    page.goto(base+'record_purchase_request_synthetic')
    form=page.locator('.ap-purchase form')
    expect(form).to_be_visible(timeout=10000)
    expect(page.locator('#site_id option')).to_have_count(2)
    page.select_option('#site_id',index=1)
    finder=form.locator('.ap-product-find')
    finder.locator('summary').click()
    finder.locator('input').fill('flour')
    finder.locator('input').press('Enter')
    expect(page.locator('#line-0-item')).to_have_value('')
    finder.locator('button').click()
    expect(page.locator('#line-0-qty')).to_be_focused()
    expect(page.locator('#line-0-description')).to_have_value('Synthetic flour')
    page.select_option('#line-0-item',index=1)
    expect(page.locator('#line-0-description')).to_have_value('Synthetic flour')
    page.fill('#line-0-qty','১২.১২৫')
    page.fill('#reason','Synthetic purchase')
    need=datetime.now(timezone.utc)+timedelta(days=2)
    page.fill('#needed_at',(need+timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M'))
    def check(prefix):
        for lang in ['BN','ENG_BNG','EN']:
            page.select_option('#ap-form-language',lang)
            for width in [320,360,390,768,1280]:
                page.set_viewport_size(dict(width=width,height=850))
                sheet=page.locator('.ap-sheet')
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                assert all(x not in sheet.inner_text() for x in [info['tenant'],info['site'],info['other'],'RecordPurchaseRequestSynthetic','Synthetic TWO','UTC'])
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
    form.locator('button[type=button].ap-button').last.click()
    page.select_option('#line-1-item',index=1)
    page.fill('#line-1-qty','০.৫')
    page.fill('#line-1-description','Second delivery')
    check('buy')
    writes=[]
    page.on('request',lambda req:writes.append(req.url) if req.url.endswith('/record_purchase_request_synthetic') else None)
    page.fill('#line-0-qty','12.1234')
    form.locator('[type=submit]').click()
    expect(form.locator('[role=alert]')).not_to_be_empty()
    assert not writes
    page.fill('#line-0-qty','12.125')
    form.locator('[type=submit]').click()
    review=page.locator('.ap-demand-review')
    expect(review).to_be_visible()
    expect(review).to_contain_text('Synthetic ONE')
    expect(review).to_contain_text('12.125')
    expect(review).to_contain_text('Second delivery')
    assert not writes
    check('confirm')
    review.locator('button').first.click()
    expect(page.locator('#line-1-qty')).to_have_value('0.5')
    page.goto(base+'purchase_requests')
    page.wait_for_selector('#site_id')
    page.go_back()
    expect(page.locator('#line-0-qty')).to_have_value('12.125')
    expect(page.locator('#line-1-description')).to_have_value('Second delivery')
    expect(page.locator('#reason')).to_have_value('Synthetic purchase')
    form.locator('[type=submit]').click()
    submit=review.locator('.ap-buy-send')
    page.context.set_offline(True)
    expect(submit).to_be_disabled()
    page.context.set_offline(False)
    expect(submit).to_be_enabled()
    assert not writes
    # Isolated negative fault on the final options read. No command may follow.
    page.route(endpoint+'manual_purchase_options',lambda route:route.fulfill(status=403,json={}),times=1)
    submit.click()
    expect(page.locator('.ap-purchase [role=alert]')).to_be_visible()
    assert not writes
    page.locator('.ap-purchase button.ap-button').click()
    expect(page.locator('#line-1-description')).to_have_value('Second delivery')
    form.locator('[type=submit]').click()
    # Lose only the first readback. The retry must not resubmit a committed request.
    page.route(endpoint+'purchase_requests',lambda route:route.fulfill(status=503,json={}),times=1)
    with page.expect_response(endpoint+'record_purchase_request_synthetic') as sent, page.expect_response(endpoint+'purchase_requests') as read:
        submit.evaluate('b=>{b.click();b.click()}')
    assert sent.value.status==200
    body=sent.value.request.post_data_json
    assert body['idempotency_key'] and body['input']['site_id']==info['site']
    assert body['input']['business_id']==info['business']
    assert body['input']['needed_at']==need.strftime('%Y-%m-%dT%H:%M:00.000Z')
    assert body['input']['lines'][0]['qty']=='12.125'
    assert read.value.status==503
    expect(page.locator('.ap-purchase [role=alert]')).to_be_visible()
    expect(page.locator('.ap-purchase form')).to_have_count(0)
    page.route(endpoint+'purchase_requests',lambda route:route.fulfill(status=200,json={
        'rows':[],'complete':True,'as_of':need.isoformat()}),times=1)
    page.locator('.ap-purchase button.ap-button').click()
    expect(page.locator('.ap-purchase')).to_contain_text('Request saved')
    expect(page.locator('.ap-purchase form')).to_have_count(0)
    with page.expect_response(endpoint+'purchase_requests') as read:
        page.locator('.ap-purchase .ap-again').click()
    assert len(writes)==1 and read.value.status==200
    assert read.value.request.post_data_json['input']=={'site_id':info['site'],
        'purchase_request_id':sent.value.json()['receipt']['purchase_request_id']}
    row,=read.value.json()['rows']
    assert [x['quantity'] for x in row['lines']]==['12.125000000000','0.500000000000']
    assert row['purchase_request_id']==sent.value.json()['receipt']['purchase_request_id']
    result=page.locator('.ap-buy-result')
    for text in ['Synthetic flour','12.125','0.5','Synthetic ONE','Purchase requested']:
        expect(result).to_contain_text(text)
    check('bought')
    page.goto(base+'purchase_requests')
    with page.expect_response(endpoint+'purchase_requests') as read:
        page.select_option('#site_id',index=1)
    assert read.value.request.post_data_json['input']=={'site_id':info['site']}
    expect(result.first).to_contain_text('Synthetic flour')
    if info['oldest']:
        expect(result).to_have_count(20)
        assert read.value.json()['next_after_request_id']
        for _ in range(9):
            page.get_by_role('button',name='Older requests').click()
            expect(result).to_have_count(20)
        assert page.locator('.ap-buy-pager').evaluate('e=>e.getBoundingClientRect().bottom<innerHeight')
        with page.expect_response(endpoint+'purchase_requests') as older:
            page.get_by_role('button',name='Older requests').click()
        assert older.value.request.post_data_json['input']==dict(site_id=info['site'],
            after_request_id=read.value.json()['next_after_request_id'])
        expect(result).to_have_count(1)
        assert older.value.json()['rows'][0]['purchase_request_id']==info['oldest']
        check('history')
        with page.expect_response(endpoint+'purchase_requests') as previous:
            page.get_by_role('button',name='Newer requests').click()
        assert previous.value.request.post_data_json['input']=={'site_id':info['site']}
        expect(result).to_have_count(20)
        with page.expect_response(endpoint+'purchase_requests') as latest:
            page.get_by_role('button',name='Back to latest requests').click()
        assert latest.value.request.post_data_json['input']=={'site_id':info['site']}
        expect(result).to_have_count(20)
        assert len(writes)==1
        page.route(endpoint+'purchase_requests',lambda route:route.fulfill(status=403,json={}),times=1)
        page.locator('.ap-purchase .ap-again').click()
        expect(page.locator('.ap-purchase [role=alert]')).to_be_visible()
        expect(result).to_have_count(0)
        expect(page.locator('.ap-buy-pager')).to_have_count(0)
    # A single-site return must reload authorized history once. A failed
    # permission refresh on the following return must not replay older rows.
    page.goto(base+'record_purchase_request_synthetic')
    expect(page.locator('.ap-buy-result')).to_have_count(1)
    calls=[]
    page.on('request',lambda req:calls.append(req.url) if req.url.endswith('/purchase_requests') else None)
    with page.expect_response(endpoint+'manual_purchase_options'):
        page.goto(base+'purchase_requests')
    expect(result.first).to_contain_text('Synthetic flour')
    assert len(calls)==1
    page.goto(base+'record_purchase_request_synthetic')
    expect(page.locator('.ap-buy-result')).to_have_count(1)
    calls.clear()
    page.route(endpoint+'manual_purchase_options',lambda route:route.fulfill(status=403,json={}),times=1)
    page.goto(base+'purchase_requests')
    expect(page.locator('.ap-purchase [role=alert]')).to_be_visible()
    expect(result).to_have_count(0)
    assert not calls and len(writes)==1
    page.close()
    owner=open_page('maker')
    business=origin+'/#/b/'+info['business']+'/buying/B15/f/'
    with owner.expect_response(endpoint+'manual_purchase_options') as scoped:
        owner.goto(business+'purchase_requests')
    assert scoped.value.request.post_data_json['input']==dict(business_id=info['business'])
    with owner.expect_response(endpoint+'purchase_requests') as listed:
        owner.select_option('#site_id',value=info['site'])
    assert listed.value.request.post_data_json['input']==dict(site_id=info['site'],business_id=info['business'])
    expect(owner.locator('.ap-buy-result').first).to_contain_text('Synthetic flour')
    owner.goto(business+'record_purchase_request_synthetic')
    owner.select_option('#site_id',value=info['site'])
    expect(owner.locator('.ap-purchase [role=alert]')).to_be_visible()
    expect(owner.locator('.ap-purchase [type=submit], .ap-buy-send')).to_have_count(0)
    owner.close()
    staff=open_page('staff')
    staff.goto(base+'record_purchase_request_synthetic')
    expect(staff.locator('.ap-purchase [role=alert], .ap-purchase .ap-chip')).to_be_visible()
    expect(staff.locator('.ap-purchase form')).to_have_count(0)
    staff.close()
    supplier_journey(open_page,info,server)
    separate_drafts(open_page,info)
    typed_names(open_page,info,server)


def run(sock,db):
    with subprocess.Popen(['node', 'tests/app-purchase-screen.test.mjs', str(sock),db],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
        try:
            info = json.loads(server.stdout.readline())
            with sync_playwright() as engine:
                browser = engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'))
                exercise(browser, info, server)
                browser.close()
        finally:
            server.stdin.close()
    assert server.returncode == 0


sys.path.insert(0, 'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-buyer-') as tmp:
    sock = Path(tmp) / 'socket'
    sock.mkdir()
    cid, psql = run_pg.start(sock)
    try:
        psql('CREATE DATABASE ui_app_purchase')
        psql(run_pg.migration_sql(Path('migrations')), db='ui_app_purchase')
        run(sock,"ui_app_purchase")
    finally:
        subprocess.run([*run_pg.docker, 'stop', cid], check=True, stdout=subprocess.DEVNULL, env=run_pg.env)
`],{stdio:['ignore','pipe','inherit']});
  });
} else if (process.argv.length>2) {
  await serve(process.argv[2],process.argv[3]);
}

// Only the disposable, socket-only database created above.
async function serve(socketDir,database) {
  let server;
  const members=['maker','owner','staff','buyer','dual'];
  const H=await uiHarness('purread',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,trust}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();

    const {business}=await H.profileCatalog(A,'manual');
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:"RELEASED_ONLY"}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    await A.grant('owner','CreateSite');
    async function site(code) {
      const r=await call('owner','create_site',{business_id:business,site_name:'Synthetic '+code,site_kind:'SHOP',
        site_code:code,effective_from:new Date().toISOString()},{idempotency_key:key(code)});
      assert.equal(r.status,200,JSON.stringify(r.body));
      return r.body.receipt.site_id;
    }
    const site_id=await site('ONE'),other=await site('TWO');
    await A.grant('owner','GrantAuthority');
    await A.grant('owner','RegisterItem');
    async function grantSite(actor,target) {
      const [{id:place_id}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND site_id=${target} AND scope_kind='SITE'`;
      const grant=await call('owner','grant_authority_below_root',{subject_id:H.P[actor],place_id,
        action_key:'RecordPurchaseRequestSynthetic',effect:'ALLOW',delegable:false,
        valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString()},
        {idempotency_key:key('grant-'+actor+'-'+target)});
      assert.equal(grant.status,200,JSON.stringify(grant.body));
    }
    await grantSite('buyer',site_id);
    await grantSite('dual',site_id);
    await grantSite('dual',other);
    const [{id:uom_id}]=await admin`SELECT api._publish_synthetic_unit(${A.T},'kg','WEIGHT',3) id`;
    const item=await call('owner','register_item',{item_name:'Synthetic flour',item_kind:'GOODS',base_uom_id:uom_id},
      {idempotency_key:key('item')});
    assert.equal(item.status,200,JSON.stringify(item.body));
    // Optional slow history exercise. All 200 rows use the scoped writer in the disposable DB.
    let oldest=null;
    if (process.env.CORE10_BUY_HISTORY==='1') {
      const picker=await call('buyer','manual_purchase_options',{business_id:business});
      const place=picker.body.rows.find(row=>row.site_id===site_id);
      const good=picker.body.rows.find(row=>row.kind==='ITEM');
      const input={business_id:business,site_id,entity_id:place.entity_id,
        needed_at:new Date(Date.now()+3600000).toISOString(),reason:'Synthetic history',
        lines:[{item_id:good.item_id,uom_id,line_no:1,description:'Synthetic flour',qty:'1'}]};
      for (let index=0;index<200;index++) {
        const saved=await call('buyer',op,input,{idempotency_key:key('history')});
        assert.equal(saved.body.status,'COMMITTED');
        oldest ??=saved.body.receipt.purchase_request_id;
      }
    }
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{
      id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false
    }},error:null})};
    let armed=false,denied=false;
    // Like the route-level race test, revoke after preflight but before the
    // real command. Do not stub either the command or the refusal.
    function withRace(config,services) {
      const live=services.workspaceConsole;
      return createApp(config,{...services,workspaceConsole:{...live,command:async(...args)=>{
        if (!armed || args[0]!==op) return live.command(...args);
        armed=false;
        await A.grant('buyer','RecordPurchaseRequestSynthetic',{effect:'DENY',from:new Date(Date.now()-1000)});
        const before=await H.census();
        try {
          return await live.command(...args);
        } finally {
          assert.deepEqual(H.delta(before,await H.census()),{});
          denied=true;
        }
      }}});
    }
    const runtime=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,
      authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp:withRace,sql:w,auth});
    server=runtime.app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for(const k of ['buyer','staff','maker','dual']) users[k]={token:await H.token(k),subject:H.S(k)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,site:site_id,other,users,business,oldest}));
    for await (const message of createInterface({input:process.stdin})) {
      if (message==='supplier') {
        // Preserve the preceding site-only purchase tests. Only the separate
        // supplier journey also needs the party register grant (read 070).
        assert.equal((await call('buyer','parties',{})).status,403);
        await A.grant('owner','RegisterParty');
        await A.grant('buyer','RegisterParty');
        const supplier=await call('owner','register_party',{party_name:'Synthetic Wholesale Ltd',role_key:'supplier'},
          {idempotency_key:key('supplier')});
        assert.equal(supplier.status,200);
        console.log(JSON.stringify('ready'));
        continue;
      }
      if (message==='names') {
        const names={};
        for (const item_name of ['Oil_1L','Oil_5L','T20 biscuit','চাল 25']) {
          const saved=await call('owner','register_item',{item_name,item_kind:'GOODS',base_uom_id:uom_id},{idempotency_key:key('name')});
          assert.equal(saved.status,200,JSON.stringify(saved.body));
          names[item_name]=saved.body.receipt.item_id;
        }
        console.log(JSON.stringify(names));
        continue;
      }
      if (message==='descriptions') {
        const rows=await admin`SELECT i.name,l.description FROM pur.purchase_request_line l JOIN pur.purchase_request r ON r.id=l.purchase_request_id AND r.tenant_id=l.tenant_id
          JOIN mdm.item i ON i.id=l.item_id AND i.tenant_id=l.tenant_id WHERE r.tenant_id=${A.T} AND r.reason='Synthetic names' ORDER BY l.line_no`;
        console.log(JSON.stringify(rows.map(x=>[x.name,x.description])));
        continue;
      }
      if (message==='arm') {
        armed=true;
        console.log(JSON.stringify('armed'));
        continue;
      }
      assert.ok(message==='counts' || (message==='denied' && denied));
      const [counts]=await admin`SELECT (SELECT count(*)::int FROM pur.purchase_request WHERE tenant_id=${A.T}) requests,
        (SELECT count(*)::int FROM aud.audit_record WHERE tenant_id=${A.T} AND action_key='RecordPurchaseRequestSynthetic') audit`;
      console.log(JSON.stringify(counts));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
