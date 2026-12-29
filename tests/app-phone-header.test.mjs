// M-579 / UX-R1. Real app header, synthetic read-only hierarchy, isolated Chromium.
import {execFileSync} from 'node:child_process';
import test from 'node:test';

test('Header keeps language, place and search reachable at large text sizes', () => {
  execFileSync('python3',['-c',String.raw`
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import os
errors=[]
reads=[]
key=lambda n:'11111111-1111-4111-8111-'+str(n).zfill(12)
name='নমুনা বেকারি '+ 'Demonstration'*6
def serve(route):
    req=route.request
    path=req.url.removeprefix('https://screen.invalid/')
    if req.url.startswith('https://screen.invalid/'):
        if req.method=='GET':
            if not path:
                html=Path('web/index.html').read_text().replace('<head>','<head><meta name="core10-auth" content="/test-provider">')
                return route.fulfill(content_type='text/html',body=html)
            if path=='api/v1/session':
                return route.fulfill(json=dict(authenticated=True,workspace=None,admitted_actions=[],workspaces=[
                    dict(tenant_id=key(8),scope_id=key(9),scope_kind='TENANT',name='Demo')]))
            if '/' not in path and path.endswith(('.js','.css','.json')):
                return route.fulfill(path='web/'+path)
        if req.method=='POST' and path.startswith('api/v1/workspace/'):
            op=path.split('/')[-1]
            reads.append(op)
            if op=='catalog':
                return route.fulfill(json=dict(ops=dict(hierarchy=dict(kind='read',outcome='SUPPORTED'))))
            if op=='hierarchy':
                return route.fulfill(json=dict(rows=[
                    dict(kind='BUSINESS',id=key(1),state='ACTIVE',label=name,subkind='T01'),
                    dict(kind='SITE',id=key(2),parent_id=key(1),state='ACTIVE',label='Demo shop',subkind='SHOP')
                ]))
    errors.append('unexpected request')
    route.abort()
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(reduced_motion='reduce',has_touch=True)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.add_init_script("""window.supabase={AuthClient:class {
      onAuthStateChange(){}
      async getSession(){return {data:{session:{access_token:'isolated-synthetic'}}}}
    }}""")
    page.goto('https://screen.invalid/#/o')
    context=page.locator('button.ap-context')
    expect(context).to_be_visible()
    page.locator('#app a[href^="#/b/"]').first.click()
    expect(context).to_contain_text('নমুনা বেকারি')
    assert name in context.get_attribute('aria-label')
    address=page.url
    failures=[]
    for profile in ['BN','ENG_BNG','EN']:
        page.select_option('#language',profile)
        expect(context).to_be_visible()
        for width in [320,360,390,411,768,1280]:
            page.set_viewport_size(dict(width=width,height=844))
            for size in [100,125,150,200]:
                issue=page.evaluate("""size=>{
                  const root=document.documentElement;
                  root.style.fontSize=size+'%';
                  const box=sel=>document.querySelector(sel).getBoundingClientRect();
                  const controls=['.brand','.ap-context','.ap-find','#language'].map(box);
                  if(root.scrollWidth>innerWidth)return 'page overflow';
                  for(const [i,r] of controls.entries()){
                    if(r.width<44 || r.height<44 || r.left<0 || r.right>innerWidth || r.bottom>box('header').bottom)
                      return 'target '+i+' '+r.width+'x'+r.height;
                    if(controls.slice(0,i).some(a=>a.right>r.left && a.left<r.right && a.top<r.bottom && a.bottom>r.top))
                      return 'overlap';
                  }
                  if(size===100 && controls.some(r=>r.top>controls[0].bottom))return 'wrapped at normal size';
                }""",size)
                if issue: failures.append((profile,width,size,issue))
                if os.getenv('APP_SHOTS') and width in [320,390,1280] and size in [100,200]:
                    page.screenshot(path=os.environ['APP_SHOTS']+f'/context-{profile}-{width}-{size}.png')
            if width in (320,1280):
                context.focus()
                page.keyboard.press('Enter')
                expect(page.locator('.ap-place-picker')).to_be_visible()
                page.keyboard.press('Escape')
                expect(context).to_be_focused()
        page.locator('.brand').focus()
        for target in [context,page.locator('.ap-find'),page.locator('#language')]:
            page.keyboard.press('Tab')
            expect(target).to_be_focused()
        page.keyboard.press('Shift+Tab')
        expect(page.locator('.ap-find')).to_be_focused()
        # The search ring is painted on the dark header, even in light mode.
        for theme in ('light','dark','system'):
            ratio=page.locator('.ap-find').evaluate("""(e,theme)=>{
              document.documentElement.dataset.theme=theme;
              const s=getComputedStyle(e);
              if(!e.matches(':focus-visible') || s.outlineStyle==='none' || parseFloat(s.outlineWidth)<2) return 0;
              const lum=color=>color.match(/[0-9]+/g).slice(0,3).reduce((total,c,i)=>{
                const v=Number(c)/255;
                return total+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
              },0);
              const a=lum(s.outlineColor),b=lum(getComputedStyle(e.closest('header')).backgroundColor);
              return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
            }""",theme)
            print(profile,theme,'search focus contrast',round(ratio,2),flush=True)
            assert ratio>=3,(profile,theme,ratio)
        assert page.url==address
    # A very tall business name must scroll away rather than cover the board.
    page.set_viewport_size(dict(width=320,height=600))
    refresh=page.locator('.ap-page .ap-again').first
    refresh.evaluate('e=>e.scrollIntoView({block:"center"})')
    page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    if os.getenv('APP_SHOTS'):
        page.screenshot(path=os.environ['APP_SHOTS']+'/long-name.png')
    assert refresh.evaluate("""e=>{
      const r=e.getBoundingClientRect();
      return e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    }"""),'A tall title hides the business actions'
    # A short title on a real scrollable menu must not slide behind a wrapped header.
    page.locator('.ap-tab[data-tab=more]').click()
    expect(page).to_have_url(address+'/more')
    expect(page.locator('.ap-group').first).to_be_visible()
    back=page.locator('.ap-page > .ap-bar .ap-back')
    expect(back).to_be_visible()
    for scale in [200,100,200]:
        page.evaluate('s=>document.documentElement.style.fontSize=s+"%"',scale)
        page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
        page.evaluate('window.scrollTo(0,250)')
        assert page.evaluate('scrollY')>150,(scale,page.evaluate('scrollY'))
        back.evaluate('e=>e.focus({preventScroll:true})')
        expect(back).to_be_focused()
        page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
        if os.getenv('APP_SHOTS'):
            page.screenshot(path=os.environ['APP_SHOTS']+f'/scrolled-{scale}.png')
        assert back.evaluate("""e=>{
          const r=e.getBoundingClientRect(),header=document.querySelector('header').getBoundingClientRect();
          const bar=e.closest('.ap-bar').getBoundingClientRect();
          return header.top===0 && bar.top>=header.bottom && bar.top<header.bottom+1 &&
            e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
        }"""),'Back hidden or detached from header after scrolling'
    back.tap()
    expect(page).to_have_url(address)
    assert reads==['catalog','hierarchy']
    assert not errors,errors
    assert not failures,(len(failures),failures[:4])
    browser.close()
`],{stdio:'inherit'});
});
