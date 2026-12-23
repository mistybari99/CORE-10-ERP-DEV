// Isolated Chromium. Server-authorized hierarchy is the only navigation source.
import {execFileSync} from 'node:child_process';
import test from 'node:test';

test('Place selector uses only returned sites, handles keyboard, search and revoked access',()=>{
  execFileSync('python3',['-c',String.raw`
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import os,json
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name:
        return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    route.fulfill(path='web/'+name)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page()
    page.set_default_timeout(4500)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    page.evaluate("""async ()=>{
      const {mountApp}=await import('/app-main.js');
      const app=window.front=mountApp(document.querySelector('#app'));
      await app.setProfile('BN');
      const key=i=>'11111111-1111-4111-8111-'+String(i).padStart(12,'0');
      window.unexpected=[];
      window.delayed=true;
      window.second='#/b/'+key(2)+'/s/'+key(5);
      const biz=(i,label,subkind)=>({kind:'BUSINESS',id:key(i),label,subkind,state:'ACTIVE'});
      const site=(i,b,label,subkind)=>({kind:'SITE',id:key(i),parent_id:key(b),label,subkind,state:'ACTIVE',code:'PRIVATE_ID'});
      window.start=restricted=>{
        app.connect(null);
        app.connect({workspaces:[{tenant_id:key(8),scope_id:key(9),scope_kind:'TENANT',name:'বাণিজ্য'}],post:async op=>{
          const read={kind:'read',outcome:'SUPPORTED'};
          if(op==='catalog') return {status:200,body:{ops:{hierarchy:read,...(window.delayed?{owner_board:read}:{})}}};
          if(op==='owner_board'){
            await new Promise(resolve=>window.ready=resolve);
            const m=value=>({available:true,value});
            return {status:200,body:{tenant_id:key(8),scope_id:key(9),business_id:null,site_id:null,
              as_of:'2026-01-02T10:00:00Z',measures:{businesses:m(2),sites:m(3),active_sites:m(3),locations:m(0)}}};
          }
          if(op!=='hierarchy'){unexpected.push(op);return {status:403}}
          return {status:200,body:{rows:[biz(1,'পদ্মা বেকারি','T01'),site(3,1,'পদ্মা উৎপাদন','FACTORY'),
            site(4,1,'পদ্মা বিক্রয় কেন্দ্র','SHOWROOM'),site(6,7,'অন্য শাখা','SHOP'),
            ...(restricted||window.revoked?[]:[biz(2,'রঙের ঘর','T04'),site(5,2,'উত্তরা','WAREHOUSE')])]}};
        }});
      };
      start(false);
    }""")
    chip=page.locator('button.ap-context')
    modal=page.locator('.ap-place-picker')
    page.wait_for_function('!!window.ready')
    chip.click()
    modal.locator('input').fill('উত্তরা')
    page.evaluate('window.delayed=false;ready()')
    page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    expect(modal.locator('input')).to_have_value('উত্তরা')
    expect(modal.locator('input')).to_be_focused()
    page.keyboard.press('Escape')
    expect(page.locator('.ap-board-report time')).to_be_visible()
    expect(chip).to_be_focused()
    # Reopen synchronously before the queued native close event can fire.
    chip.evaluate('''button=>{
      button.click();
      document.querySelector('.ap-place-picker').close();
      button.click();
      if(document.querySelectorAll('.ap-place-picker').length!==1) throw Error('duplicate picker');
    }''')
    expect(modal.locator('input')).to_be_focused()
    page.keyboard.press('Escape')
    expect(chip).to_be_focused()
    labels=json.loads(Path('web/app-locales.json').read_text())['messages']
    for lang in ['BN','ENG_BNG','EN']:
        page.evaluate('lang=>front.setProfile(lang)',lang)
        for width,height in [(320,568),(360,740),(390,844),(768,1024),(1280,800)]:
            page.set_viewport_size(dict(width=width,height=height))
            chip.focus()
            page.keyboard.press('Enter')
            search=modal.locator('input')
            expect(search).to_be_focused()
            modal.locator('details').first.locator('summary').click()
            assert labels['ap.pick.factory'][lang] in modal.inner_text()
            assert 'PRIVATE_ID' not in modal.inner_text() and 'অন্য শাখা' not in modal.inner_text()
            assert modal.evaluate('d=>d.scrollWidth<=d.clientWidth && d.getBoundingClientRect().right<=innerWidth')
            for item in modal.locator('input,a,summary,button').all():
                box=item.bounding_box()
                if box and item.is_visible():
                    assert box['height']>=44 and box['width']>=44,(width,lang,box)
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'picker-{lang}-{width}.png'))
            search.fill('missing')
            expect(modal.locator('[role=status]')).to_have_text(labels['ap.empty'][lang])
            search.fill(labels['ap.pick.warehouse'][lang])
            expect(modal.locator('details a')).to_have_count(1)
            page.keyboard.press('Escape')
            expect(chip).to_be_focused()
    chip.click()
    modal.locator('input').fill('উত্তরা')
    modal.locator('details a').click()
    page.wait_for_function('location.hash===second')
    expect(chip).to_contain_text('উত্তরা')
    chip.click()
    page.evaluate('window.revoked=true')
    modal.locator('details a[aria-current]').click()
    expect(page.locator('#app')).not_to_contain_text('উত্তরা')
    page.wait_for_function('location.hash===second')
    expect(chip).not_to_contain_text('উত্তরা')
    chip.click()
    assert 'রঙের ঘর' not in modal.inner_text()
    page.evaluate('start(true)')
    expect(modal).to_have_count(0)
    expect(chip).not_to_contain_text('উত্তরা')
    chip.click()
    assert 'উত্তরা' not in modal.inner_text() and 'রঙের ঘর' not in modal.inner_text()
    assert not page.evaluate('unexpected')
    assert not errors,errors
    browser.close()
`],{stdio:'inherit'});
});
