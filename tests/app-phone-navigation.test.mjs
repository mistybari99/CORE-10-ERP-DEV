// Isolated Chromium. Only synthetic catalog, status, hierarchy and board reads are supplied.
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
    page=browser.new_page(has_touch=True)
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
        window.resume=null;
        app.connect(null);
        app.connect({subject:key(mode==='restricted'?20:21),
          workspaces:[{tenant_id:key(8),scope_id:key(9),scope_kind:'TENANT',name:'Demo'}],
          post:async op=>{
            if(op==='catalog') return {status:200,body:{ops:{hierarchy:{kind:'read',outcome:'SUPPORTED'},items:{kind:'read',outcome:'SUPPORTED'}}}};
            if(op!=='hierarchy'){unexpected.push(op);return {status:403}}
            if(mode==='delay') mode=await new Promise(resolve=>window.resume=resolve);
            if(mode==='retry'){mode='full';return {status:503}}
            if(mode==='denied') return {status:403};
            const rows=[biz(1,'Amber Bakery'),site(3,1,'Amber Shop')];
            if(mode!=='restricted') rows.push(biz(2,'Indigo Paint'),site(4,2,'Indigo Depot'));
            return {status:200,body:{rows}};
          }});
      };
      window.slowBoard=op=>{
        app.connect(null);
        window.releaseBoard=null;
        const read={kind:'read',outcome:'SUPPORTED'};
        app.connect({subject:key(21),workspaces:[{tenant_id:key(8),scope_id:key(9),scope_kind:'TENANT',name:'Demo'}],
          post:async name=>{
            if(name==='catalog') return {status:200,body:{ops:{hierarchy:read,[op]:read}}};
            if(name==='hierarchy') return {status:200,body:{rows:[biz(1,'Amber Bakery'),site(3,1,'Amber Shop')]}};
            if(name!==op){unexpected.push(name);return {status:403}}
            await new Promise(resolve=>window.releaseBoard=resolve);
            const one={available:true,value:1};
            return {status:200,body:{tenant_id:key(8),scope_id:key(9),business_id:name==='site_board'?key(1):null,
              site_id:name==='site_board'?key(3):null,as_of:'2026-01-02T10:00:00Z',
              measures:{businesses:one,sites:one,active_sites:one,locations:one}}};
          }});
      };
      window.stockSession=actor=>{
        const read={kind:'read',outcome:'SUPPORTED'};
        window.language=id=>app.setProfile(id);
        window.calls=[];
        window.reply='normal';
        app.connect(null);
        app.connect({subject:key(actor),workspaces:[{tenant_id:key(8),scope_id:key(9),scope_kind:'TENANT',name:'Demo'}],
          post:async (op,{input})=>{
            if(op==='catalog') return {status:200,body:{ops:{hierarchy:read,stock_on_hand:read}}};
            if(op==='hierarchy') return {status:200,body:{rows:[biz(1,'Amber Bakery'),site(3,1,'Amber Shop')]}};
            if(op!=='stock_on_hand'){unexpected.push(op);return {status:403}}
            calls.push(input);
            if(reply==='denied') return {status:403};
            if(reply==='delay') await new Promise(resolve=>window.finishStock=resolve);
            return {status:200,body:{business_id:key(1),site_id:input.site_id??null,
              as_of:'2026-01-02T10:00:00.000123+00:00',page:0,next_page:null,complete:true,
              ...(reply==='wrongScope'?{scope_id:key(66)}:{}),
              snapshot:(reply==='changed'?'b':'a').repeat(64),
              rows:['Dawn 73','Flour'].map(item_label=>({business_id:key(1),site_id:key(3),
                ...(reply==='wrongRow'?{scope_id:key(66)}:{}),
                site_label:'Amber Shop',item_label,quantity:'5',unit:'kg'}))}};
          }});
      };
      // A second company can finish after the first board is usable.
      window.splitRoots=()=>{
        app.connect(null);
        window.finishRoot=null;
        app.connect({subject:key(21),workspaces:[12,8].map(i=>({
          tenant_id:key(i),scope_id:key(i+1),scope_kind:'TENANT',name:'Demo'})),
          post:async (op,body)=>{
            if(op==='catalog') return {status:200,body:{ops:{
              hierarchy:{kind:'read',outcome:'SUPPORTED'},status:{kind:'read',outcome:'SUPPORTED'}}}};
            if(op==='status') return {status:200,body:{rows:[]}};
            if(op!=='hierarchy'){unexpected.push(op);return {status:403}}
            if(body.tenant_id===key(12)){
              await new Promise(resolve=>window.finishRoot=resolve);
              return {status:200,body:{rows:[biz(2,'Indigo Paint'),site(4,2,'Amber Shop')]}};
            }
            return {status:200,body:{rows:[biz(1,'Amber Bakery'),site(3,1,'Amber Shop')]}};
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
        expect(app.locator('.ap-launch,.ap-hero,.ap-trail')).to_have_count(0)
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
        card=app.locator(f'.ap-hero[href="{business}"]')
        expect(card).to_be_visible()
        assert card.evaluate("e=>e.getBoundingClientRect().top<document.querySelector('.ap-kpis').getBoundingClientRect().top")
        app.locator(f'a.ap-card[href="{business}"]').click()
        expect(chip).to_have_text('Amber Bakery')
        expect(home).to_have_attribute('href',business)
        paths=app.locator('.ap-sites,.ap-launch a')
        assert paths.evaluate_all('links=>links.map(a=>a.hash)')==[business+'/s',business+'/items/B06']
        assert paths.evaluate_all('links=>links.every(a=>a.offsetWidth>=44 && a.offsetHeight>=44)')
        # Site destinations remain a choice, never an implicit first-site switch.
        paths.first.focus()
        page.keyboard.press('Enter')
        expect(app.locator('.ap-cards a[href="'+valid+'"]')).to_be_visible()
        back.click()
        expect(chip).to_have_text('Amber Bakery')
        expect(paths).to_have_count(2)
        go(valid)
        expect(chip).to_contain_text('Amber Shop')
        expect(home).to_have_attribute('href',valid)
        expect(home).to_have_attribute('aria-current','page')
        assert 'Indigo' not in app.inner_text()
        if width in (390,1280) and os.getenv('UI_SHOT_DIR'):
            go(wrong)
            expect(app).to_contain_text(word('ap.err.notFound'))
            page.screenshot(path=str(Path(os.environ['UI_SHOT_DIR'])/f'recovery-{lang}-{width}.png'))
    more=app.locator('[data-tab=more]')
    items=app.locator('.ap-group a[href$="/B06"]')
    # A keyboard return to Home should land on the authorized context.
    # A tap must not move focus there. Neither should open the picker.
    picker=app.locator('.ap-place-picker')
    for width in [320,360,390,411,768,1280]:
        page.set_viewport_size(dict(width=width,height=844))
        for path in ['#/o',business,valid]:
            go(path)
            expect(home).to_have_attribute('href',path)
            expect(home).to_have_attribute('aria-current','page')
            more.press('Enter')
            page.wait_for_function('h=>location.hash===h',arg=path+'/more')
            expect(more).to_have_attribute('aria-current','page')
            home.press('Enter')
            expect(home).to_have_attribute('aria-current','page')
            expect(chip).to_be_focused()
            expect(picker).to_have_count(0)
            page.keyboard.press('Space')
            expect(picker.locator('input')).to_be_focused()
            expect(picker.locator('a[aria-current]')).to_have_attribute('href',path)
            page.keyboard.press('Escape')
            expect(chip).to_be_focused()
            more.tap()
            expect(more).to_have_attribute('aria-current','page')
            home.tap()
            expect(home).to_have_attribute('aria-current','page')
            expect(chip).not_to_be_focused()
            expect(picker).to_have_count(0)
            assert page.evaluate('location.hash')==path
            home.press('Enter')
            expect(chip).to_be_focused()
            expect(picker).to_have_count(0)
            # Two keyboard-style activations in one turn, after the URL
            # changes but before hashchange replaces the old Home link.
            more.press('Enter')
            expect(more).to_have_attribute('aria-current','page')
            assert home.evaluate('''link=>{
                link.focus();
                link.click();
                if (location.hash!==link.hash || !link.isConnected) return false;
                link.click();
                return true;
            }''')
            expect(home).to_have_attribute('aria-current','page')
            expect(chip).to_be_focused()
            expect(picker).to_have_count(0)
            assert page.evaluate('location.hash')==path
    find=page.locator('header button.ap-find')
    language=page.locator('#language')
    for path,op,control in [('#/o','owner_board',chip),(valid,'site_board',chip),(valid,'site_board',language),
                            ('#/o','owner_board',find),(valid,'site_board',find)]:
        go(path+'/more')
        expect(more).to_have_attribute('aria-current','page')
        page.evaluate('op=>slowBoard(op)',op)
        expect(chip).to_have_attribute('aria-haspopup','dialog')
        home.press('Enter')
        page.wait_for_function('!!window.releaseBoard')
        expect(chip).to_be_focused()
        if control is find: page.keyboard.press('Tab')
        if control is language: language.focus()
        expect(control).to_be_focused()
        page.evaluate('releaseBoard()')
        expect(app.locator('.ap-board-report time')).to_be_visible()
        expect(control).to_be_focused()
        expect(picker).to_have_count(0)
    def delay(path):
        go(path)
        page.evaluate("start('delay')")
        page.wait_for_function('!!window.resume')
        assert not items.count()
    def release(mode='full'):
        page.evaluate('mode=>resume(mode)',mode)
    def request(path,keyboard=False):
        delay(path)
        if keyboard: more.press('Enter')
        else: more.tap()
        assert page.evaluate('location.hash')==path
        assert not items.count()
    # Hold the hierarchy response across the More gesture, not for a timer.
    for width in [320,360,390,411,768,1280]:
        page.set_viewport_size(dict(width=width,height=844))
        request(business,keyboard=width>=768)
        release()
        expect(items).to_have_count(1)
        expect(items).to_have_attribute('href',business+'/items/B06')
        expect(home).to_have_attribute('href',business)
        page.go_back()
        expect(home).to_have_attribute('aria-current','page')
        assert page.evaluate('location.hash')==business
        more.click()
        expect(items).to_have_count(1)
        home.click()
        expect(home).to_have_attribute('aria-current','page')
    request(valid,keyboard=True)
    release()
    page.wait_for_function('p=>location.hash===p',arg=valid+'/more')
    expect(chip).to_contain_text('Amber Shop')
    expect(home).to_have_attribute('href',valid)
    request(business)
    home.click()
    release()
    board()
    request(business)
    back.click()
    release()
    board()
    request(business)
    go(other)
    release()
    expect(chip).to_contain_text('Indigo Paint')
    assert page.evaluate('location.hash')==other and not items.count()
    request(wrong)
    release()
    expect(app).to_contain_text(word('ap.err.notFound'))
    expect(home).to_have_attribute('href','#/o')
    assert not items.count()
    request(other)
    page.evaluate("window.stale=window.resume;start('restricted');stale('full')")
    expect(app).to_contain_text(word('ap.err.notFound'))
    assert not items.count() and 'Indigo' not in app.inner_text()
    for status in ['denied','retry']:
        request(business)
        release(status)
        expect(app.locator('[role=alert]')).to_be_visible()
        assert not items.count()
        if status=='retry':
            app.get_by_role('button',name=word('ap.retry'),exact=True).click()
            expect(chip).to_have_text('Amber Bakery')
            expect(home).to_have_attribute('aria-current','page')
            assert not items.count()
    # The late company has an identically named shop. Restore only the
    # focused place in the same business, never the first matching label.
    modal=page.locator('.ap-place-picker')
    field=modal.locator('input')
    target=modal.locator(f'a[href="{valid}"]')
    def partial():
        go(business)
        page.evaluate('splitRoots()')
        page.wait_for_function('!!window.finishRoot')
        expect(chip).to_have_text('Amber Bakery')
        chip.press('Enter')
        expect(field).to_be_focused()
        expect(modal.locator('[role=status]')).to_be_visible()
    for width in [320,360,390,411,768,1280]:
        page.set_viewport_size(dict(width=width,height=844))
        partial()
        field.fill('Amber Shop')
        for _ in range(4): page.keyboard.press('Tab')
        expect(target).to_be_focused()
        page.evaluate('finishRoot()')
        expect(modal.locator('details a')).to_have_count(2)
        expect(target).to_be_focused()
        expect(field).to_have_value('Amber Shop')
        page.keyboard.press('Enter')
        page.wait_for_function('h=>location.hash===h',arg=valid)
        expect(chip).to_have_text('Amber Shop')
    partial()
    summary=target.locator('..').locator('summary')
    summary.press('Enter')
    expect(target).to_be_hidden()
    page.evaluate('finishRoot()')
    expect(modal.locator('summary')).to_have_count(2)
    expect(target).to_be_hidden()
    expect(summary).to_be_focused()
    page.keyboard.press('Escape')
    expect(chip).to_be_focused()
    partial()
    target.focus()
    page.evaluate("start('denied');finishRoot()")
    expect(app.locator('[role=alert]')).to_be_visible()
    expect(modal).to_have_count(0)
    assert 'Amber' not in page.locator('body').inner_text()
    page.evaluate("start('full')")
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
    expect(chip).not_to_be_focused()
    expect(picker).to_have_count(0)
    go(wrong)
    expect(app).to_contain_text(word('ap.err.notFound'))
    page.evaluate("start('denied')")
    expect(app.locator('[role=alert]')).to_be_visible()
    expect(app).not_to_contain_text(word('ap.err.notFound'))
    expect(home).to_have_attribute('href','#/o')
    # Only a verified repeat of the same stock page may recover text.
    alternate={'BN':'ENG_BNG','ENG_BNG':'EN','EN':'BN'}[lang]
    query=app.locator('.ap-report input.ap-search')
    stock=app.locator('.ap-report-row')
    def switch(profile):
        page.evaluate('p=>window.language(p)',profile)
    go('#/o')
    page.evaluate('stockSession(21)')
    board()
    app.locator(f'a.ap-hero[href="{business}"]').click()
    listing=app.locator('.ap-launch a[href$="/B22"]')
    expect(listing).to_have_attribute('href',business+'/stock/B22')
    expect(app.locator('.ap-launch a[href$="/B06"]')).to_have_count(0)
    listing.focus()
    page.keyboard.press('Enter')
    expect(stock).to_have_count(2)
    crumb=app.locator('.ap-trail a')
    expect(crumb).to_have_attribute('href',business)
    crumb.click()
    expect(listing).to_be_visible()
    for address in [business+'/stock/B22',valid+'/stock/S06']:
        go(address)
        expect(stock).to_have_count(2)
        expect(query).to_have_value('')
        query.fill('Dawn ৭৩')
        expect(stock).to_have_count(1)
        query.evaluate('x=>x.setSelectionRange(1,3)')
        switch(alternate)
        expect(query).to_have_value('Dawn ৭৩')
        expect(query).to_be_focused()
        assert query.evaluate('x=>[x.selectionStart,x.selectionEnd]')==[1,3]
        expect(stock).to_have_count(1)
        first,again=page.evaluate('calls.slice(-2)')
        assert again==dict(first,page=0,snapshot='a'*64,as_of='2026-01-02T10:00:00.000123+00:00')
        assert not page.evaluate("JSON.stringify([calls,location.href,localStorage,sessionStorage]).includes('Dawn')")
        for issue in ['wrongScope','wrongRow','changed']:
            page.evaluate("v=>window.reply=v",issue)
            switch(lang)
            expect(app.locator('.ap-report [role=alert]')).to_be_visible()
            expect(query).to_have_count(0)
            expect(stock).to_have_count(0)
            page.evaluate("reply='normal'")
            if issue!='changed':
                switch(alternate)
                expect(query).to_have_value('')
                expect(stock).to_have_count(2)
                query.fill('Dawn ৭৩')
    page.evaluate('stockSession(21)')
    expect(stock).to_have_count(2)
    query.fill('Dawn')
    page.evaluate("reply='delay'")
    switch(alternate)
    page.wait_for_function('!!window.finishStock')
    expect(query).to_have_count(0)
    page.evaluate("stockSession(22);finishStock()")
    expect(stock).to_have_count(2)
    expect(query).to_have_value('')
    query.fill('Dawn')
    page.evaluate("reply='denied'")
    switch(lang)
    expect(app.locator('.ap-report .ap-pending')).to_be_visible()
    expect(query).to_have_count(0)
    expect(stock).to_have_count(0)
    assert not page.evaluate('unexpected')
    assert not errors,errors
    browser.close()
`,lang],{stdio:'inherit'});
});
