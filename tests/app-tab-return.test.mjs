// Run the unchanged unsigned visibility contract against the actual shell.
import {test} from 'node:test';
import {execFileSync} from 'node:child_process';

test('M-586 initial unsigned return renews once and ignores the late failure',()=>{
  execFileSync('python3',['-B','-c',String.raw`
import os,sys
from playwright.sync_api import sync_playwright
sys.path.insert(0,'tests')
from visibility_check import check_initial_visibility

origin='https://unsigned.invalid/'
def local(route):
    url=route.request.url
    assert url.startswith(origin)
    path=url[len(origin):] or 'index.html'
    if path=='api/v1/session':
        return route.fulfill(json=dict(authenticated=False,workspace=None,admitted_actions=[]))
    if '/' not in path and path.endswith(('.js','.json','.css','.html')):
        return route.fulfill(path='web/'+path)
    route.abort()

with sync_playwright() as w:
    b=w.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    p=b.new_page()
    p.route('**/*',local)
    check_initial_visibility(p,origin)
    b.close()
`],{stdio:'inherit'});
});
