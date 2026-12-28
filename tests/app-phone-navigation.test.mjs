// Isolated Chromium. Only catalog and authorized hierarchy reads are supplied.
import test from 'node:test';
import {execFileSync} from 'node:child_process';

for (const lang of ['BN','ENG_BNG','EN']) test('Home recovers from unknown businesses and mismatched sites in '+lang,()=>{
  execFileSync('python3',['-c',String.raw`
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import json, os, sys
lang=sys.argv[1]
labels=json.loads(Path('web/app-locales.json').read_text())['messages']
word=lambda key:labels[key][lang]
key=lambda n:'11111111-1111-4111-8111-'+str(n).zfill(12)
business='#/b/'+key(1)
valid=business+'/s/'+key(3)
other='#/b/'+key(2)
unknown='#/b/'+key(99)
wrong=business+'/s/'+key(4)
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name:
        return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    route.fulfill(path='web/'+name)
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_default_timeout(5000)
    page.route('**/*',serve)
    page.goto('https://screen.invalid/'+unknown)
    page.select_option('#language',lang)
    page.evaluate("""async lang=>{
      const {mountApp}=await import('/app-main.js');
      const app=mountApp(document.querySelector('#app'));
      await app.setProfile(lang);
      const key=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
      const biz=(i,label)=>({kind:'BUSINESS',id:key(i),label,state:'ACTIVE',subkind:'T01'});
      const site=(i,b,label)=>({kind:'SITE',id:key(i),parent_id:key(b),label,state:'ACTIVE',subkind:'SHOP'});
      window.unexpected=[];
      window.start=mode=>{
        app.connect(null);
        app.connect({subject:key(mode==='restricted'?20:21),
          workspaces:[{tenant_id:key(8),scope_id:key(9),scope_kind:'TENANT',name:'Demo'}],
          post:async op=>{
            if(op==='catalog') return {status:200,body:{ops:{hierarchy:{kind:'read',outcome:'SUPPORTED'}}}};
            if(op!=='hierarchy'){unexpected.push(op);return {status:403}}
            if(mode==='delay') await new Promise(resolve=>window.resume=resolve);
            if(mode==='denied') return {status:403};
            const rows=[biz(1,'Amber Bakery'),site(3,1,'Amber Shop')];
            if(mode!=='restricted') rows.push(biz(2,'Indigo Paint'),site(4,2,'Indigo Depot'));
            return {status:200,body:{rows}};
          }});
      };
      start('full');
    }""",lang)
    app=page.locator('#app')
    home=app.locator('[data-tab=home]')
    back=app.locator('.ap-back')
    chip=page.locator('header .ap-context')
    def go(path):
        page.evaluate('p=>location.hash=p',path)
    def board():
        page.wait_for_function("location.hash==='#/o'")
        expect(app).to_contain_text('Amber Bakery')
    def recover(path,control):
        go(path)
        expect(app).to_contain_text(word('ap.err.notFound'))
        expect(control).to_have_attribute('href','#/o')
        expect(chip).to_have_text(word('ap.board.title'))
        assert not app.locator('.ap-tabs a[href^="#/b/"]').count()
        assert not app.locator('.ap-tabs [aria-current]').count()
        assert 'Amber' not in app.inner_text() and 'Indigo' not in app.inner_text()
        box=control.bounding_box()
        assert min(box['width'],box['height'])>=44,box
        control.click()
        board()
    for width in [320,360,390,411,768,1280]:
        page.set_viewport_size(dict(width=width,height=844))
        recover(wrong,home)
        recover(unknown,home)
        recover(wrong+'/stock/f/register_item',back)
        # Ordinary browsing after recovery never needs a handoff or business_home.
        app.locator(f'a.ap-card[href="{business}"]').click()
        expect(chip).to_have_text('Amber Bakery')
        expect(home).to_have_attribute('href',business)
        go(valid)
        expect(chip).to_contain_text('Amber Shop')
        expect(home).to_have_attribute('href',valid)
        expect(home).to_have_attribute('aria-current','page')
        assert 'Indigo' not in app.inner_text()
        if width in (390,1280) and os.getenv('UI_SHOT_DIR'):
            go(wrong)
            expect(app).to_contain_text(word('ap.err.notFound'))
            page.screenshot(path=str(Path(os.environ['UI_SHOT_DIR'])/f'recovery-{lang}-{width}.png'))
    go(other)
    expect(chip).to_contain_text('Indigo Paint')
    page.evaluate("start('restricted')")
    recover(other,home)
    assert 'Indigo' not in page.locator('body').inner_text()
    # Leaving a link during loading must not let a late hierarchy move us back.
    go(valid)
    expect(chip).to_contain_text('Amber Shop')
    page.evaluate("start('delay')")
    page.wait_for_function('!!window.resume')
    home.focus()
    page.keyboard.press('Enter')
    page.evaluate('resume()')
    board()
    go(wrong)
    expect(app).to_contain_text(word('ap.err.notFound'))
    page.evaluate("start('denied')")
    expect(app.locator('[role=alert]')).to_be_visible()
    expect(app).not_to_contain_text(word('ap.err.notFound'))
    expect(home).to_have_attribute('href','#/o')
    assert not page.evaluate('unexpected')
    assert not errors,errors
    browser.close()
`,lang],{stdio:'inherit'});
});
