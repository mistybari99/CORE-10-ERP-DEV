// Center S_Screen_map IDs. Deliberately independent of MENU so a replaced screen fails.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { MENU, screenState } from '../web/app-main.js';
import { CONSOLE_OPS } from '../src/workspace-console-route.ts';

const ids = 'O01 O02 O03 O04 O05 O06 O07 O08 O09 O10 O11 O12 O13 O14 O15 O16 O17 O18 O19 O20 O21 O22 O23 O24 O25 O26 O27 O28 O29 B01 B02 B03 B04 B05 B06 B07 B08 B09 B10 B11 B12 B13 B14 B15 B16 B17 B18 B19 B20 B21 B22 B23 B24 B25 B26 B27 B28 B29 B30 B31 B32 B33 B34 B35 B36 B37 B38 B39 B40 B41 B42 B43 B44 B45 B46 B47 B48 B49 B50 B51 B52 B53 B54 B55 B56 B57 B58 B59 S01 S02 S03 S04 S05 S06 S07 S08 S09 S10 S11 S12 S13 S14 S15 S16 PB1 PB2 PB3 PB4 PB5 PB6 PB7 PR1 PR2 PR3 PP1 PP2 PP3 PRG PM1 PM2 PM3 PI1 PI2 PC1 PC2 PC3 PC4 PE1 PE2 PS1 PS2 PT1 PT2 PA1 PD1'.split(' ');
test('Center audit: 135 screens × three languages × five widths', () => {
  assert.equal(ids.length,135);
  assert.deepEqual(MENU.map(r=>r.id).sort(),ids.sort());
  const ops = Object.entries(CONSOLE_OPS);
  const catalog = {
    visibility:'RELEASED_ONLY',
    ops:Object.fromEntries(ops.filter(([,o])=>o.outcome==='SUPPORTED')),
    explore:{ops:Object.fromEntries(ops.filter(([,o])=>o.outcome!=='SUPPORTED'))}
  };
  // Screens that open for reading as soon as the server has their list. Until then they stay in the "built, not on" group.
  const lists = [['PB1','recipes'],['S13','operating_expenses'],['B23','stock_transfers'],['S08','stock_transfers'],['PB2','work_orders'],['PB3','transformations'],['B29','lots'],['S10','lots'],['S11','stock_counts'],['B24','stock_counts'],['B15','purchase_requests'],['B42','journals'],['B46','trial_balance'],
    ['B22','stock_on_hand'],['S06','stock_on_hand'],['B17','purchase_orders'],['B18','receipts'],['S07','receipts'],['B30','stock_movements'],
    ['B31','sales'],['B37','customer_dues'],['B40','customer_payments'],['B43','shop_day'],
    ['B19','supplier_bills'],['B20','supplier_returns'],['B21','supplier_payables'],['B41','supplier_payments'],['O14','approval_subjects'],['O20','read_scoped_projection'],['O25','evidence_intents'],['O27','scenario_runs']].filter(([,op])=>CONSOLE_OPS[op]?.outcome==='SUPPORTED').map(([id])=>id);
  const rows = MENU.map(r=>[r.id,r.group.toLowerCase(),screenState(catalog,r)]);
  execFileSync('python3',['-c',String.raw`
import json,os,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
catalog,rows,lists=json.loads(sys.argv[1])
shots=os.getenv('APP_SHOTS')
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name:
        return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')):
        return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    page.evaluate(r"""async catalog=>{
      const {mountApp}=await import('/app-main.js');
      const id='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222';
      // The audit walks all 135 screens, so the planned ones are shown here. Hidden is the default (app-owner-tasks).
      localStorage.setItem('core10.planned','1');
      const app=window.front=mountApp(document.querySelector('#app'));
      window.denied=[];
      await app.setProfile("BN");
      await app.connect({workspaces:[{tenant_id:id,scope_id:id,scope_kind:'TENANT',name:'Demo'}],
        post:async op=>{
          if(op==='catalog') return {status:200,body:catalog};
          if(catalog.ops[op]?.kind!=='read'){denied.push(op);throw Error('unexpected write');}
          // An empty report still says when it was read and that it is whole.
          return {status:200,body:{as_of:'2026-12-24T00:00:00Z',complete:true,rows:op==='hierarchy'?[
            {kind:'BUSINESS',id,label:'Bakery',state:'ACTIVE',subkind:'T01'},
            {kind:'SITE',id:site,parent_id:id,label:'Shop',state:'ACTIVE'}]:[]}};
        }});
      const labels=(await (await fetch('/app-locales.json')).json()).messages;
      const commands=Object.keys((await (await fetch('/preview-registry.json')).json()).commands);
      const internal=new RegExp('\\b(?:'+commands.join('|')+')\\b|[a-f0-9]{8}-[a-f0-9]{4}-|\\bUTC\\b|\\w+_\\w+|\\d{4}-\\d{2}-\\d{2}T');
      const open=async hash=>{
        history.replaceState(null,'',hash);
        dispatchEvent(new HashChangeEvent('hashchange'));
        await new Promise(resolve=>setTimeout(resolve,0));
      };
      const read=new Set();
      window.audit=async ([rows,lang,lists])=>{
        const failures=[], counts={LIVE:0,BUILT:0,DESIGN:0};
        const b='#/b/'+id, bases={O:'#/o',B:b,S:b+'/s/'+site,P:b};
        const root=document.querySelector('#app');
        for(const level of ['O','B','S','P']){
          const base=bases[level];
          await open(base+(level==='P'?'/packs':'/more'));
          // What is built but not live is folded: open the folds, as a person would, to read the words in them.
          for(const fold of root.querySelectorAll('.ap-directory .ap-fold')) fold.open=true;
          const readOnly=new Set('O01 O02 O04 O05 O06 O07 O08 O09 O10 O11 O12 O13 O15 O16 O18 O19 O22 O23 O28 B01 B02 B03 B04 B06 B07 B08 B09 B10 B11 B12 B13 B14 B36 B58 S01 S02 S03 S04 S16'.split(' ').concat(lists));
          const coverage=new Map([...root.querySelectorAll('.ap-directory a')].map(a=>[a.hash,a.querySelector('.ap-chip')?.dataset.coverage]));
          const links=new Map([...root.querySelectorAll('.ap-directory a')].map(a=>[a.hash,a.querySelector('.ap-chip')?.innerText]));
          for(const [code,group,state] of rows.filter(([key])=>key.startsWith(level))){
            const path=['O01','S01','B01'].includes(code)?base:code==='B03'?base+'/s':base+'/'+(level==='P'?'packs':group)+'/'+code;
            const check=(ok,why)=>{if(!ok) failures.push([code,why])};
            check(coverage.get(path)===state,'deployment coverage '+coverage.get(path));
            const expectedBadge=readOnly.has(code)?'READ_ONLY':state==='DESIGN'?'PLANNED':'BUILT_HELD';
            // A report counts as open only after it was read once here.
            const report=['B18','B19','B21','B22','B30','B31','B37','B40','B41','B42','B46','S06','S07'].includes(code) && lists.includes(code), first=report && !read.has(code);
            if(report) read.add(code);
            check(links.get(path)===labels['ap.mstate.'+(first?'OPEN':expectedBadge)][lang],'menu badge '+links.get(path));
            await open(path);
            const visible=root.innerText;
            const title=root.querySelector('h2')?.innerText;
            const expected=({B01:'Bakery',S01:'Shop',O01:labels['ap.board.title'][lang],B03:labels['ap.sites'][lang]})[code]??labels['ap.screen.'+code][lang];
            check(title===expected,'heading '+title);
            check(!visible.includes(labels['ap.err.notFound'][lang]) && !/no permission|অনুমতি নেই/i.test(visible),'unavailable');
            if(['B22','S06'].includes(code) && state==='DESIGN') check(root.querySelector('.ap-stock-balance')?.innerText===labels['ap.empty'][lang],'unknown stock');
            const leak=visible.match(internal);
            check(!leak,'internal '+leak?.[0]);
            check(document.documentElement.scrollWidth<=innerWidth,'overflow');
            for(const el of root.querySelectorAll('a,button,input,select,textarea,summary')){
              const r=el.getBoundingClientRect();
              if(r.width||r.height)check(r.width>=44&&r.height>=44,'tap '+el.className+' '+r.width+'x'+r.height);
            }
            for(const el of root.querySelectorAll('.ap-company>.ap-chip:not(.ap-chip-active,.ap-chip-paused,.ap-demo),.ap-plan>.ap-chip'))
              check(el.innerText===labels[report?'ap.reportLive':'ap.mstate.'+(el.closest('.ap-plan')?state:expectedBadge)][lang],'page badge');
            counts[state]++;
          }
        }
        return {counts,failures};
      };
    }""",catalog)
    page.wait_for_selector('.ap-asof',timeout=5000)
    for lang in ('BN','ENG_BNG','EN'):
        page.evaluate('lang=>front.setProfile(lang)',lang)
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            report=page.evaluate('args=>audit(args)',[rows,lang,lists])
            print('Audit:',lang,width,report['counts'],report['failures'][:8],flush=True)
            errors.extend(report['failures'])
            assert sum(report['counts'].values())==135
            # Center baseline for this fixture. New server mappings can promote screens.
            assert report['counts']['LIVE'] >= 41 and report['counts']['DESIGN'] <= 53
            if shots:
                page.screenshot(path=str(Path(shots)/f'audit-{lang}-{width}.png'))
    assert not page.evaluate('denied')
    assert not errors,errors[:10]
    browser.close()
`, JSON.stringify([catalog,rows,lists])],{stdio:['ignore','inherit','inherit']});
});
