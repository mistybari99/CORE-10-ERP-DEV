"""Shared live shell for the G-UI-01 Chromium suites. Synthetic sessions only."""
from pathlib import Path
import json, os, subprocess, sys
from playwright.sync_api import sync_playwright, expect

LANGS = ('BN', 'ENG_BNG', 'EN')
WIDTHS = (320, 360, 390, 411, 1280)


def screen(page, sid):
    page.select_option('#ws-screen', sid)
    settled(page)


def settled(page):
    expect(page.locator('#workspace [aria-live]', has_text='…')).to_have_count(0)
    expect(page.locator('#workspace .ws-result:not(.ws-good,.ws-bad)')).to_have_count(0)


def layout(page):
    settled(page)
    page.locator('#workspace details').evaluate_all('els=>els.forEach(e=>e.open=true)')
    page.evaluate('document.fonts.ready')
    bad = page.evaluate("""() => {
      const bad=[];
      if(document.documentElement.scrollWidth>document.documentElement.clientWidth)bad.push('overflow');
      for(const e of document.querySelectorAll('#workspace :is(button,summary,input,select,textarea,a)')){
        if(!e.getClientRects().length)continue;
        const t=e.matches('[type=checkbox],[type=radio]')?e.closest('label'):e;
        const {width,height}=t.getBoundingClientRect();
        if(width<43.5||height<43.5)bad.push([e.tagName,e.id,width,height]);
      }
      return bad;
    }""")
    assert not bad, (page.viewport_size, bad[:5])
    page.locator('#workspace details').evaluate_all('els=>els.forEach(e=>e.open=false)')


def shot(page, name):
    if not os.getenv('UI_SHOT_DIR'):
        return
    settled(page)
    page.evaluate("document.querySelector('header').style.position='static'")
    page.evaluate('document.fonts.ready')
    page.evaluate('scrollTo(0,0)')
    box = page.locator('#workspace').bounding_box()
    page.screenshot(path=Path(os.environ['UI_SHOT_DIR']) / (name+'.png'), full_page=True,
                    clip=dict(x=0, y=int(box['y']), width=page.viewport_size['width'], height=int(box['height'])+2))


def run(suite, cases):
    root = Path(__file__).resolve().parents[2]
    server = subprocess.Popen(['node', 'ui/tests/ui-live-server.mjs', *sys.argv[1:], suite], cwd=root,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    results = {}
    try:
        info = json.loads(server.stdout.readline())
        origin = info['origin']
        with sync_playwright() as engine:
            browser = engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'))

            def open_page(who, lang='EN', width=390, *, timezone_id=None, mobile=False):
                u = info['users'][who]
                session = json.dumps({'access_token': u['token'], 'token_type': 'bearer', 'expires_in': 1800,
                    'expires_at': 4102444800, 'refresh_token': 'synthetic-not-used', 'user': {'id': u['subject'],
                    'aud': 'authenticated', 'app_metadata': {}, 'user_metadata': {}, 'created_at': '2026-01-01T00:00:00Z', 'is_anonymous': False}})
                page = browser.new_page(viewport={'width':width, 'height':860}, locale='en-US', timezone_id=timezone_id,
                                        is_mobile=mobile, has_touch=mobile)
                page.set_default_timeout(7500)
                page.add_init_script(f"try{{localStorage.setItem('core10.auth.{origin}/auth/v1',{json.dumps(session)});"
                                     f"localStorage.setItem('core10.language',{json.dumps(lang)})}}catch(e){{}}")
                page.posts = []
                page.on('request', lambda r: page.posts.append(r.url.split('/')[-1]) if '/api/v1/workspace/' in r.url else None)
                page.goto(origin)
                expect(page.locator('#workspace .ws-context')).to_be_visible()
                return page

            for key, fn in cases.items():
                obs = {}
                try:
                    fn(open_page, info, obs)
                    results[key] = dict(status='PASS', observed=obs)
                except Exception as e:
                    results[key] = dict(status='FAIL', observed=obs, failed=[f'{type(e).__name__}: {str(e)[:800]}'])
                finally:
                    for ctx in browser.contexts:
                        ctx.close()
            browser.close()
    finally:
        server.stdin.close()
        server.wait(timeout=20)
    failed = [k for k,v in results.items() if v['status']!='PASS']
    print(json.dumps({suite:'fail' if failed else 'pass','failed':failed,'tests':results}, ensure_ascii=False, indent=1))
    sys.exit(bool(failed))
