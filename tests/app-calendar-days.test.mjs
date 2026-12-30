// #295. A ledger day is a calendar value. Only the report's as-of instant crosses midnight.
import {execFileSync} from 'node:child_process';
import test from 'node:test';

test('Books and journal days survive New York and Dhaka browser clocks in all languages',()=>{
  execFileSync('python3',['-c',String.raw`
import os
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

origin='https://screen.invalid/'
tenant='11111111-1111-4111-8111-111111111111'
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name:
        html=Path('web/index.html').read_text().replace('src="/shell.js"','')
        return route.fulfill(content_type='text/html',body=html)
    if name.endswith(('.css','.js','.json')):
        return route.fulfill(path='web/'+name)
    route.abort()

with sync_playwright() as engine:
    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    for zone in ['America/New_York','Asia/Dhaka']:
        for lang in ['BN','ENG_BNG','EN']:
            page=browser.new_page(timezone_id=zone,locale='en-US')
            page.route('**/*',serve)
            page.goto(origin)
            page.evaluate("""async ([id,lang])=>{
              const {mountApp}=await import('/app-main.js');
              const front=mountApp(document.querySelector('#app'));
              const rows={
                status:[],
                hierarchy:[{kind:'BUSINESS',id,label:'Synthetic shop',state:'ACTIVE',subkind:'T01'}],
                b04_books:[
                  ...[{}, {accounts:null}, {accounts:0}, {accounts:3}].map((counts,i)=>({
                    kind:'CHART',id:id.replace(/^1/,String(i+4)),label:'Synthetic chart '+i,state:'CURRENT',...counts})),
                  {kind:'ENTITY',id:id.replace(/^1/,'8'),label:'Sample entity',revision:'0'},
                  {kind:'PLAN',id:id.replace(/^1/,'9'),label:'Sample plan',revision:null},
                  {kind:'APPROVAL',id:id.replace(/^1/,'a'),label:'New chart',action_key:'PublishChartOfAccounts',revision:'12'},
                  {kind:'APPROVAL',id:id.replace(/^1/,'b'),label:'New period',action_key:'DefineFiscalPeriod',revision:null},
                  {kind:'PERIOD',id:id.replace(/^1/,'2'),label:'January',starts_on:'2027-01-01',ends_on:'2027-01-31',state:'OPEN'},
                  {kind:'APPROVAL',id:id.replace(/^1/,'3'),label:'Chart approval',effective_from:'2027-02-01',state:'APPROVED'}
                ],
                journals:[{business_id:id,site_id:null,account_label:'Cash',document_label:'Synthetic journal',
                  posted_on:'2027-01-01',debit:'12.30',credit:'0.00',currency:'BDT'}]
              };
              const ops=Object.fromEntries(Object.keys(rows).map(key=>[key,{kind:'read',outcome:'SUPPORTED'}]));
              front.connect({workspaces:[{tenant_id:id,scope_id:id,scope_kind:'TENANT',name:'Synthetic books'}],
                post:async (op,body)=>{
                  if (body?.idempotency_key) window.wrote=true;
                  return {status:200,body:op==='catalog'?{ops}:op==='journals'?
                  {rows:rows.journals,complete:true,as_of:'2027-01-01T19:15:00Z'}:{rows:rows[op]}};
                }});
              await front.setProfile(lang);
            }""",[tenant,lang])
            # Fixed expected calendar labels, independent of the formatter under test.
            labels=['January 1, 2027','January 31, 2027','February 1, 2027','Jan 2','1:15 AM'] if lang=='EN' else [
                '1 জানুয়ারি, 2027','31 জানুয়ারি, 2027','1 ফেব্রুয়ারি, 2027','2 জানু','01:15']
            if lang=='BN':
                labels=[x.translate(str.maketrans('0123456789','০১২৩৪৫৬৭৮৯')) for x in labels]
            first,last,effective,next_day,clock=labels
            books=origin+'#/o/money/O23/'+tenant+'/f/b04_books/'
            page.goto(books+'2'+tenant[1:])
            for day in [first,last]:
                expect(page.get_by_text(day,exact=True).first).to_be_visible()
            for width in [320,360,390,768,1280]:
                page.set_viewport_size({'width':width,'height':850})
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                if width in [390,1280] and zone=='America/New_York' and os.getenv('APP_SHOTS'):
                    page.screenshot(path=f"{os.environ['APP_SHOTS']}/days-{lang}-{width}.png")
            page.goto(books+'3'+tenant[1:])
            expect(page.get_by_text(effective,exact=True).first).to_be_visible()
            words=json.loads(Path('web/workspace-locales.json').read_text())['messages']
            unknown=words['ws.value.UNKNOWN'][lang]
            for digit,field,value in [('4','accounts',unknown),('5','accounts',unknown),('6','accounts','০' if lang=='BN' else '0'),
                                       ('7','accounts','৩' if lang=='BN' else '3'),('8','revision','০' if lang=='BN' else '0'),('9','revision',unknown),
                                       ('a','revision','১২' if lang=='BN' else '12')]:
                page.goto(books+digit+tenant[1:])
                expect(page.locator('#app p[role=note]').first).to_contain_text(words['ws.provisionalMark'][lang])
                expect(page.get_by_text(words['ws.field.'+field][lang],exact=True).locator('..').locator('dd')).to_have_text(value,timeout=2000)
                other='revision' if field=='accounts' else 'accounts'
                expect(page.get_by_text(words['ws.field.'+other][lang],exact=True)).to_have_count(0)
            page.goto(books+'b'+tenant[1:])
            expect(page.get_by_text(words['ws.field.revision'][lang],exact=True)).to_have_count(0)
            assert not page.evaluate('window.wrote')
            page.goto(origin+'#/b/'+tenant+'/money/B42')
            expect(page.locator('.ap-report-row')).to_contain_text(first)
            for value in [next_day,clock]:
                expect(page.locator('.ap-report .ap-asof')).to_contain_text(value)
            page.close()
    browser.close()
`],{stdio:['ignore','inherit','inherit']});
});
