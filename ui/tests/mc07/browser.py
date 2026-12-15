"""Exercise the real UI module, CSS, focus and native controls with deterministic synthetic transport faults."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

here = Path(__file__).resolve().parent
web = here.parents[2] / 'web'
failed = []
with sync_playwright() as engine:
    browser = engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'))
    for lang in ('BN', 'ENG_BNG', 'EN'):
        for width in (320, 390, 768, 1280):
            page = browser.new_page(viewport={'width': width, 'height': 900}, timezone_id='America/New_York')
            def serve(route):
                name = route.request.url.split('/')[-1]
                if not name:
                    return route.fulfill(content_type='text/html', body='<meta charset=utf-8><link rel=stylesheet href="/styles.css"><section id=workspace class=panel></section>')
                if name in ('language.js', 'workspace.js', 'workspace-locales.json', 'styles.css'):
                    return route.fulfill(path=web / name)
                route.abort()
            page.route('**/*', serve)
            page.on('pageerror', lambda error: print('Browser error', str(error)[:200], flush=True))
            page.goto('https://workspace.test/')
            result = page.evaluate((here / 'faults.js').read_text(), lang)
            for key, errors in result.items():
                if errors:
                    failed.append([lang, width, key, errors])
            print(lang, width, json.dumps(result, ensure_ascii=False), flush=True)
            page.close()
    browser.close()
print('Failed groups', len(failed))
raise SystemExit(bool(failed))
