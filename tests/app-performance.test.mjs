import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import text,{layout} from '../web/app-text.js';
import later from '../web/app-sales-text.js';
import {unpackBundle} from '../web/app-main.js';
import {deskOps,salesPages,stepOps} from '../web/app-actions.js';

test('P0 signed-in static pack matches both locale sources and stays below 160 KiB',()=>{
  assert.ok(text.length<160*1024);
  assert.ok(readFileSync(new URL('../web/app-text.js',import.meta.url)).length<160*1024);
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(layout,'base64'))),
    JSON.parse(readFileSync(new URL('../web/preview-registry.json',import.meta.url))));
  const sources=['app-locales.json','workspace-locales.json'].map(name=>
    JSON.parse(readFileSync(new URL('../web/'+name,import.meta.url))));
  // Only the old console's own words are left out, and nothing the app loads names one of them.
  const consoleOnly=/^(ux\.(?!formGroup\.|infoText\.)|ws\.intro\.)/, web=new URL('../web/',import.meta.url);
  const code=readdirSync(web).filter(f=>/^(app-|shell).*\.js$/.test(f) && !['app-text.js','app-sales-text.js','app-placements.js'].includes(f)).map(f=>[f,readFileSync(new URL(f,web),'utf8')]);
  assert.deepEqual(code.flatMap(([f,x])=>[...x.matchAll(/['"`]((?:ux|ws\.intro)\.[\w.]*)/g)].filter(m=>consoleOnly.test(m[1])).map(m=>f+' '+m[1])),[]);
  const [app,shared]=JSON.parse(gunzipSync(Buffer.from(text,'base64')));
  // A word waits for the pages of buying and selling only when nothing else names it, in full or by its beginning, or when it is a step inside a sales page.
  const steps=stepOps.filter(op=>salesPages.includes(deskOps[op])).map(op=>'ap.read.'+op);
  const rest=[...code.filter(([f])=>!['app-buying.js','app-sales.js'].includes(f)).map(([,x])=>x),readFileSync(new URL('../web/preview-registry.json',import.meta.url),'utf8')].join('\n');
  const early=x=>["'",'"','`'].some(q=>rest.includes(q+x));
  assert.deepEqual(Object.keys(later).filter(key=>key in app.messages),[],'a word is in one place only');
  assert.deepEqual(Object.keys(later).filter(key=>!key.startsWith('ap.') || !steps.includes(key) && (early(key+"'") || early(key+'"') || early(key+'`') ||
    key.split('.').some((_,n,parts)=>n && ["'",'"','`','${'].some(end=>early(parts.slice(0,n).join('.')+'.'+end))))),[],'a page that is there from the start names this word');
  Object.assign(app.messages,later);
  assert.ok(Object.keys(sources[0].messages).every(key=>!consoleOnly.test(key)));
  const packed=[app,shared].map(unpackBundle);
  // A word is left out only when nothing names it: neither in full, nor by a beginning that ends at one of its dots.
  const src=new URL('../src/',import.meta.url);
  const all=[...code.map(([,x])=>x),...readdirSync(src).map(f=>readFileSync(new URL(f,src),'utf8')),readFileSync(new URL('../web/preview-registry.json',import.meta.url),'utf8')].join('\n');
  const says=x=>["'",'"','`'].some(q=>all.includes(q+x));
  const left=sources.map((b,i)=>Object.keys(b.messages).filter(key=>!consoleOnly.test(key) && !(key in packed[i].messages)));
  assert.deepEqual(left.flat().filter(key=>says(key+"'") || says(key+'"') || says(key+'`') ||
    key.split('.').some((_,n,parts)=>n && ["'",'"','`','${'].some(end=>says(parts.slice(0,n).join('.')+'.'+end)))),[],'A word the app names is missing: run node tools/gen-app-text.mjs');
  assert.ok(left[0].length+left[1].length>0);
  const used=sources.map(({source,review,eng_bng_style,...b},i)=>({...b,messages:Object.fromEntries(Object.entries(b.messages).filter(([key])=>key in packed[i].messages))}));
  assert.deepEqual(packed,used,
    'Run node tools/gen-app-text.mjs after locale changes');
});

// Opt-in performance run: CORE10_BENCH=1 RUNS=3 node tests/app-performance.test.mjs
// Use the same isolated PG17 harness as app-live-browser. The provider is stubbed.
// Output is timing and static resource names only, never tokens or row data.
import {execFileSync} from 'node:child_process';
if (process.env.CORE10_BENCH==='1') test('Signed synthetic startup waterfall',()=>{
  execFileSync('python3',['-c',String.raw`
# Signed synthetic harness, no endpoint interception. Browser network shaping via CDP.
import json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
sys.path.insert(0,'ui/tests')
import run_pg
def measure(info,browser,lang,width,slow):
    origin=info['origin']
    user=info['users']['manager']
    auth=dict(access_token=user['token'], token_type='bearer',expires_in=1800,expires_at=4102444800,refresh_token='synthetic-not-used',user=dict(id=user['subject'],aud='authenticated',app_metadata={},user_metadata={},created_at='2026-01-01T00:00:00Z',is_anonymous=False))
    page=browser.new_page(viewport=dict(width=width,height=844),is_mobile=width<768,has_touch=width<768)
    page.set_default_timeout(45000)
    page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(auth))+");localStorage.setItem('core10.language',"+json.dumps(lang)+");")
    page.add_init_script("""window.timings={lcp:0,cls:0,shifts:[]};
    new PerformanceObserver(list=>{for(const e of list.getEntries()) timings.lcp=Math.round(e.startTime)})
      .observe({type:'largest-contentful-paint',buffered:true});
    new PerformanceObserver(list=>{for(const e of list.getEntries()) {
      if(e.hadRecentInput) continue;
      const shifts=timings.shifts;
      if(shifts.length && (e.startTime-shifts[0].startTime>5000 || e.startTime-shifts.at(-1).startTime>1000)) shifts.length=0;
      shifts.push(e);
      timings.cls=Math.max(timings.cls,shifts.reduce((n,x)=>n+x.value,0));
    }}).observe({type:'layout-shift',buffered:true});
    new MutationObserver(()=>{
      if(!timings.board && document.querySelector('a.ap-card[href^="#/b/"]')) timings.board=performance.now()
    }).observe(document,{childList:true,subtree:true})""")
    cdp=page.context.new_cdp_session(page)
    cdp.send('Network.enable')
    cdp.send('Performance.enable')
    if slow: cdp.send('Network.emulateNetworkConditions',dict(offline=False,latency=150,downloadThroughput=200000,uploadThroughput=90000))
    for warm in range(2):
        page.goto(origin+'/#/o') if not warm else page.reload()
        page.wait_for_selector('a.ap-card')
        page.wait_for_timeout(650)
        result=page.evaluate("""()=>({board:Math.round(timings.board),lcp:timings.lcp,cls:timings.cls,
          document:performance.getEntriesByType('navigation').map(n=>[n.domainLookupEnd-n.domainLookupStart,n.connectEnd-n.connectStart,n.responseStart,n.responseEnd]),
          paint:Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime),waterfall:performance.getEntriesByType('resource').map(r=>[new URL(r.name).pathname.split('/').pop(),Math.round(r.startTime),Math.round(r.responseStart-r.startTime),Math.round(r.duration),r.transferSize])})""")
        result.update(width=width,lang=lang,slow=slow,warm=warm)
        result.update({v['name']:round(v['value']*1000) for v in cdp.send('Performance.getMetrics')['metrics'] if v['name'] in ['ScriptDuration','LayoutDuration','TaskDuration']})
        print(json.dumps(result),flush=True)
        requests=[row[0] for row in result['waterfall']]
        assert not set(requests).intersection({'app-buying.js','app-sales.js','app-sales-text.js','app-projections.js','app-scenarios.js','app-evidence.js','app-subjects.js',
          'app-activation.js','app-reactivation.js','preview-registry.json','workspace-locales.json','app-locales.json'})
        for key in ('session','app-text.js','catalog','hierarchy','status','locales.json'):
            assert requests.count(key)==1, key
    def navigate(path,selector):
        page.evaluate("path=>{window.start=performance.now();location.hash=path}",path)
        page.wait_for_selector(selector)
        return round(page.evaluate("performance.now()-start"))
    if os.getenv('APP_SHOTS') and not slow:
        page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'board-{lang}-{width}.png'))
    b='#/b/'+info['hierarchy']['business']
    nav=navigate(b,'a.ap-tile[href$="/buying"]')
    page.locator('button.ap-context').click()
    page.locator('.ap-place-picker input').fill('Main Branch')
    page.evaluate('window.start=performance.now()')
    page.locator('.ap-place-picker details a').click()
    page.locator('button.ap-context',has_text='Main Branch').wait_for()
    switch=round(page.evaluate('performance.now()-start'))
    buying=navigate(b+'/buying/B15','a[href$="/f/b04_record_purchase_request"]')
    print(json.dumps(dict(nav=nav,switch=switch,buying=buying,slow=slow,width=width)),flush=True)
    page.close()
    owner=info['users']['owner']
    auth.update(access_token=owner['token'])
    auth['user']['id']=owner['subject']
    page=browser.new_page(viewport=dict(width=width,height=844),is_mobile=width<768)
    page.set_default_timeout(45000)
    page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(auth))+");localStorage.setItem('core10.language',"+json.dumps(lang)+");")
    if slow:
        cdp=page.context.new_cdp_session(page)
        cdp.send('Network.enable')
        cdp.send('Network.emulateNetworkConditions',dict(offline=False,latency=150,downloadThroughput=200000,uploadThroughput=90000))
    page.goto(origin+'/#/o')
    page.wait_for_selector('.ap-tiles')
    lookup=navigate('#/o/items/B06/'+info['tenant']+'/f/items','.ap-search')
    page.evaluate('window.start=performance.now()')
    page.locator('.ap-search').fill('২০০০০০০০০০০১৭')
    page.locator('.ap-rows a').wait_for()
    print(json.dumps(dict(product=lookup,search=round(page.evaluate('performance.now()-start')),slow=slow,width=width)),flush=True)
    page.close()
with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_board'
        psql('CREATE DATABASE '+db)
        psql(run_pg.migration_sql(Path('migrations')),db=db)
        server=subprocess.Popen(['node','ui/tests/ui-live-server.mjs',str(sock),db],
                                env=dict(PATH=os.environ['PATH'],HOME=tmp,PGPASSFILE=os.devnull),stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            info=json.loads(server.stdout.readline())
            principal=info['users']['newcomer']['principal']
            assert psql(f"SELECT count(*),count(g.id) FROM iam.membership m JOIN iam.scope_registry s ON s.id=m.scope_id LEFT JOIN iam.authority_grant g ON g.membership_id=m.id WHERE m.principal_id='{principal}' AND s.scope_kind='TENANT'",db=db)=='1|0'
            receipts=psql('SELECT count(*) FROM ops.command_receipt',db=db)
            with sync_playwright() as engine:
                browser=engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'))
                for i in range(int(os.getenv('RUNS','1'))):
                    cases=[(390,'BN',False),(1280,'EN',False),(390,'BN',True)]
                    if os.getenv('APP_SHOTS'): cases=[(w,l,False) for w in [390,1280] for l in ['BN','ENG_BNG','EN']]
                    for w,lang,slow in cases:
                        measure(info,browser,lang,w,slow)
                browser.close()
        finally:
            server.stdin.close()
            server.wait(timeout=20)
    finally:
        subprocess.run([*run_pg.docker,'stop','--time','20',cid],env=run_pg.env,capture_output=True,check=True)
`],{stdio:'inherit'});
});
