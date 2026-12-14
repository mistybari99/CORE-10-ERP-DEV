"""Check existing RELEASED_ONLY navigation over a private socket database and loopback app."""
import json
import os
from pathlib import Path
import subprocess
import sys

from playwright.sync_api import expect, sync_playwright

messages = json.loads(Path('web/workspace-locales.json').read_text())['messages']
server = subprocess.Popen(
    ['node', str(Path(__file__).with_name('server.mjs')), *sys.argv[1:]],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
)
try:
    info = json.loads(server.stdout.readline())
    origin = info['origin']
    session = json.dumps({
        'access_token': info['token'], 'token_type': 'bearer', 'expires_in': 1800,
        'expires_at': 4102444800, 'refresh_token': 'synthetic-unused',
        'user': {'id': info['id'], 'aud': 'authenticated', 'app_metadata': {}, 'user_metadata': {}},
    })
    with sync_playwright() as engine:
        browser = engine.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'])
        for profile in ('BN', 'ENG_BNG', 'EN'):
            page = browser.new_page(viewport={'width': 320, 'height': 860})
            page.set_default_timeout(10000)
            page.add_init_script(
                f"localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session)});"
                f"localStorage.setItem('core10.language', {json.dumps(profile)});"
            )
            ops = []
            page.on('request', lambda r: ops.append(r.url.split('/api/v1/workspace/')[1])
                    if '/api/v1/workspace/' in r.url else None)
            page.goto(origin)
            expect(page.locator('#workspace .ws-context')).to_be_visible()
            picker = page.locator('#ws-screen')
            for width in (320, 360, 390, 411, 1280):
                page.set_viewport_size({'width': width, 'height': 860})
                for screen in ('overview', 'approval'):
                    picker.select_option(screen)
                    expect(page.locator('#workspace h3').first).to_have_text(messages['ws.screen.' + screen][profile])
                    expect(page.locator('#workspace .ws-context')).to_be_visible()
                    expect(picker.locator('option[value^="b04_"]')).to_have_count(0)
                    if screen == 'approval':
                        expect(page.locator('#workspace a[href="#approval-settings"]')).to_be_visible()
                    assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), (profile, width)
            page.reload()
            expect(page.locator('#workspace .ws-context')).to_be_visible()
            expect(picker.locator('option[value^="b04_"]')).to_have_count(0)
            assert ops.count('catalog') >= 2 and 'status' in ops
            assert set(ops) <= {'catalog', 'status', 'my_authority'}
            page.close()
            print('Q08-05 PASS', profile, '320 360 390 411 1280 overview, approval link, reload, no B04 fetch')
        browser.close()
finally:
    server.stdin.close()
    if server.wait(timeout=15):
        raise RuntimeError('isolated UI server failed')
