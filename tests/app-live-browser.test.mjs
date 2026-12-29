// S2b. Use the same isolated PostgreSQL image and signed synthetic session as
// the console acceptance suites. No provider, hosted database or HTTP stubs.
// ui/tools/coverage.mjs pins every .py under ui/tests, so this lives with the app tests.
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { MENU } from '../web/app-main.js';
import { CONSOLE_OPS } from '../src/workspace-console-route.ts';

test('real app: read-only navigation then one explicitly confirmed synthetic revocation', () => {
  // UI-00's 32 non-link screens, expressed as native workspace read or form routes.
  const destinations = [
    'status','staff','support','lifecycle','resource','configuration','profile','reviews','my_requests','roles',
    'devices','work_context','hierarchy','parties','items','units','barcodes','forms','duplicates','openings',
    'treasury','b04_books','b04_close_period','b04_recognize_receivable','b04_reserve_stock','b04_dispatch_stock',
    'b04_place_quality_hold','b04_record_purchase_request','b04_record_cash_tender','b04_import_bank_statement',
    'b04_allocate_cost','b04_define_consolidation_perimeter'
  ].map(op=>{
    const row = MENU.find(r=>r.ops.includes(op));
    return [row.group.toLowerCase(),row.id,op,CONSOLE_OPS[op].action];
  });
  const reads = Object.keys(CONSOLE_OPS).filter(k => CONSOLE_OPS[k].kind === 'read');
  execFileSync('python3', ['-c', String.raw`
import json, os, signal, subprocess, sys, tempfile, threading, time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

reads = set(json.loads(sys.argv[1]))
labels = json.loads(Path('web/app-locales.json').read_text())['messages']
shots = os.getenv('APP_SHOTS')

LIMIT = int(os.environ.get('APP_WALK_SECONDS','120'))
@contextmanager
def deadline(browser, walk):
    # Some calls of Playwright wait for the browser without any limit (set_viewport_size, evaluate). Once the browser never answered one, and CI stood
    # still for 25 minutes without a word (run 52022006078). A walk that takes too long loses its browser: the waiting call fails at its own line.
    pid = next(x['id'] for x in browser.new_browser_cdp_session().send('SystemInfo.getProcessInfo')['processInfo'] if x['type']=='browser')
    late = []
    def stop():
        try:
            late.extend((page.url,page.viewport_size) for context in browser.contexts for page in context.pages)
        finally:                                              # whatever the reading of the pages does, the browser is stopped
            late.append('stopped')
            os.kill(pid,signal.SIGKILL)
    timer, began = threading.Timer(LIMIT,stop), time.monotonic()
    timer.start()
    try:
        yield
    except BaseException as error:
        if late:
            raise AssertionError(f'the browser did not answer: walk {walk} had {LIMIT} s; its pages {late[:-1]}') from error
        raise
    finally:
        timer.cancel()
    if os.environ.get('APP_WALK_TIMES'): print(walk,round(time.monotonic()-began,1),file=sys.stderr)

def exercise(info, browser, lang, actor="manager", **kind):
    with deadline(browser,(lang,actor,*kind)):
        return walk(info,browser,lang,actor,**kind)

def walk(info, browser, lang, actor="manager", *, revoke=False, overview=False, grant=False, attribute=False, compose=False):
    origin = info['origin']
    user = info['users'][actor]
    auth = dict(access_token=user['token'], token_type='bearer', expires_in=1800, expires_at=4102444800,
                refresh_token='synthetic-not-used', user=dict(id=user['subject'], aud='authenticated',
                app_metadata={}, user_metadata={}, created_at='2026-01-01T00:00:00Z', is_anonymous=False))
    page = browser.new_page(viewport=dict(width=390,height=844),timezone_id='America/New_York' if attribute else None,device_scale_factor=2 if overview or grant or actor in ('staff','outsider') else 1)
    page.set_default_timeout(10000)
    page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(auth))+");"+
                         "localStorage.setItem('core10.language',"+json.dumps(lang)+");")
    errors, posts, denied, carried = [], [], [], []
    page.on('pageerror',lambda e: errors.append(str(e)))

    allowed_grant = None
    def guard(route):
        request = route.request
        path = urlsplit(request.url).path
        if request.url.startswith(origin+'/'):
            if request.method == 'GET':
                return route.continue_()
            if request.method == 'POST' and path.startswith('/api/v1/workspace/'):
                op = path.split('/')[-1]
                posts.append(op)
                if op=='catalog': carried.append(request.post_data_json.get('reads'))
                if compose and path=='/api/v1/workspace/'+op and posts.count(op)==1:
                    if op=='compose_profile':
                        assert request.post_data_json['input']==dict(business_id=info['catalog']['business'],
                            profile_version_id=info['catalog']['PROFILE']['basic'],pack_version_ids=[],method_version_ids=[])
                        return route.continue_()
                    if op=='preview_activation':
                        assert request.post_data_json['input']=={'activation_plan_id':plan}
                        return route.continue_()
                if attribute and path=='/api/v1/workspace/define_attribute' and posts.count(op)<=2:
                    fields=request.post_data_json['input']
                    assert fields['attribute_key']=='shelf_life_days' and fields['value_type']=='DECIMAL'
                    return route.continue_()
                if grant and path=='/api/v1/workspace/grant_authority' and posts.count(op)==1:
                    fields=request.post_data_json['input']
                    assert fields['subject_id']==info['users']['viewer']['principal'] and fields['action_key']=='RevokeAuthority'
                    assert fields['effect']=='ALLOW' and fields['delegable'] is False
                    return route.continue_()
                if revoke and allowed_grant and path=='/api/v1/workspace/revoke_authority' and posts.count(op)==1:
                    assert request.post_data_json['input']['grant_id']==allowed_grant
                    return route.continue_()
                if path == '/api/v1/workspace/'+op and op in reads | {'catalog'} and 'idempotency_key' not in request.post_data_json:
                    return route.continue_()
        denied.append((request.method,path))
        route.abort()

    page.route('**/*',guard)
    hierarchy = info['hierarchy']
    business = '#/b/'+hierarchy['business']
    site = business+'/s/'+hierarchy['main']
    def link(href):
        return page.locator('#app a[href="'+href+'"]').first

    def layout(name):
        for width in (320,360,390,411,768,1024,1280,1440):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (lang,width,name)
            visible = page.inner_text('#app')
            assert not any(x in visible for x in (hierarchy['business'],hierarchy['main'],'PauseSite','pause_site','UTC'))
            if shots and width in (390,1280):
                page.screenshot(path=str(Path(shots)/f'{name}-{lang}-{width}.png'))

    def expanded_sheet(group,screen,op):
        page.goto(origin+'/#/o/'+group+'/'+screen+'/'+info['tenant']+'/f/'+op)
        sheet=page.locator('.ap-sheet')
        expect(sheet).to_be_visible()
        page.wait_for_function("loading=>!document.querySelector('#app').innerText.includes(loading)",arg=labels['ap.loading'][lang])
        page.locator('#app details').evaluate_all('els=>els.forEach(el=>el.open=true)')
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),(op,lang,width)
            assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth'),(op,lang,width)
        assert op not in posts
        return sheet

    with page.expect_response(lambda r:r.url==origin+'/api/v1/workspace/catalog') as response:
        page.goto(origin+'/#/o')
    assert response.value.status==200
    catalog = response.value.json()['ops']
    # The first two reads of a company come with its catalog, each with its own answer or refusal.
    opening = response.value.json()['reads']
    assert set(opening)=={'hierarchy','status'} and all(x['status'] in (200,403) for x in opening.values()),opening
    first = opening['hierarchy']
    if actor in ('owner','staff','newcomer'):
        expect(page.locator('.ap-tiles')).to_be_visible()
        if first['status']==403:
            expect(page.locator('button.ap-context')).to_have_count(0)
            assert 'Synthetic Main Branch' not in page.inner_text('#app')
        else:
            assert first['status']==200
            allowed=[r for r in first['body']['rows'] if r['kind']=='BUSINESS']
            expect(page.locator('button.ap-context')).to_have_count(1 if allowed else 0)
            if allowed:
                page.locator('button.ap-context').click()
                expect(page.locator('.ap-place-group')).to_have_count(len(allowed))
                page.keyboard.press('Escape')
    if actor in ('staff','outsider'):
        # UB-04: an authenticated member may read staff without being able to grant.
        # The other workspace has a membership only. Never substitute the demo tenant.
        tenant=response.value.request.post_data_json['tenant_id']
        people=origin+'/#/o/people/O08/'+tenant+'/f/'
        words=json.loads(Path('web/workspace-locales.json').read_text())['messages']
        if actor=='staff':
            with page.expect_response(origin+'/api/v1/workspace/my_authority') as permission:
                page.goto(people+'grant_authority')
            assert permission.value.json()['rows'][0]['allowed'] is False
            expect(page.locator('.ap-sheet h3')).to_have_text(words['ws.outcome.NOT_ALLOWED'][lang])
            expect(page.locator('.ap-sheet [role=alert]')).to_contain_text(words['ws.fact.NO_CURRENT_GRANT'][lang])
            expect(page.locator('.ap-sheet button[type=submit]')).to_be_disabled()
            if lang=='EN':
                expect(page.locator('.ap-sheet h3')).to_contain_text('Not allowed for you')
                expect(page.locator('.ap-sheet [role=alert]')).to_contain_text('no current grant')
        else:
            assert tenant!=info['tenant']
            with page.expect_response(origin+'/api/v1/workspace/staff') as refusal:
                page.goto(people+'staff')
            assert refusal.value.status==403
            message={'EN':'You do not have current authority for this','BN':'এর জন্য আপনার এখন অথরিটি নেই',
                     'ENG_BNG':'এর জন্য আপনার এখন Authority নেই'}[lang]
            expect(page.locator('#app [role=alert]').first).to_contain_text(message)
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            body=page.locator('#app').inner_text()
            assert all(key not in body for key in ('SQLSTATE','ERROR','api.',tenant,'GrantAuthority','grant_authority'))
            if shots and width in (390,1280):
                page.screenshot(path=str(Path(shots)/f'{actor}-denial-{lang}-{width}.png'),scale='css')
        if actor=='staff':
            system=origin+'/#/o/system/O18/'+tenant+'/f/'
            page.goto(system+'lifecycle')
            expect(page.locator('.ap-note').filter(has_text=labels['ap.empty'][lang])).to_have_count(1)
            for name,reason in [('suspend_tenant','TENANT_SUSPEND_ACTION_HELD'),('resume_tenant','RESUME_IS_PLATFORM_ACTION')]:
                page.goto(system+name)
                sheet=page.locator('.ap-sheet')
                expect(sheet.locator('.ap-held-control')).to_be_disabled()
                expect(sheet).to_contain_text(words['ws.hold.'+reason][lang])
                assert reason not in sheet.inner_text()
                sheet.locator('.ap-info').first.click()
                expect(sheet.locator('.ap-infotext:visible').first).to_contain_text(reason)
                sheet.locator('.ap-info').first.click()
                sheet.locator('button[type=submit]').click()
                expect(sheet.locator('[role=status]')).to_contain_text(words['ws.hold.'+reason][lang])
                for width in (320,360,390,768,1280):
                    page.set_viewport_size(dict(width=width,height=844))
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                    assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                    if shots and width in (390,1280) and name=='resume_tenant':
                        sheet.evaluate('s=>s.scrollTop=0')
                        page.screenshot(path=str(Path(shots)/f'resume-{lang}-{width}.png'))
                assert name not in posts
            # UB2-09 and UB2-10: staff sees actual current resource admission.
            with page.expect_response(origin+'/api/v1/workspace/resource') as response_mode:
                page.goto(system+'resource')
            mode,admit={'EN':('Normal','Goes through'),'BN':('স্বাভাবিক','চলবে'),
                        'ENG_BNG':('Normal','Goes Through')}[lang]
            assert response_mode.value.status==200
            data=response_mode.value.json()['rows']
            assert len(data)==1
            row=page.locator('.ap-rows .ap-card')
            expect(row).to_have_count(1)
            expect(row.locator('h4')).to_contain_text(mode)
            expect(row.locator('dl')).to_contain_text(admit)
            for field in ['optional_work','mandatory_work','export_work']:
                pair=row.locator('dl > div').filter(has_text=words['ws.field.'+field][lang])
                expect(pair.locator('dd')).to_have_text(words['ws.value.'+data[0][field]][lang])
            expect(row.locator('dl')).to_contain_text(words['ws.field.stale'][lang])
            assert 'proj-' not in row.inner_text()
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                if shots and width in (390,1280):
                    page.screenshot(path=str(Path(shots)/f'resource-{lang}-{width}.png'),scale='css')
        assert 'grant_authority' not in posts and not denied and not errors
        page.close()
        return
    if overview:
        # UB-01: the overview subset is distinct from every grant on the full list.
        assert actor=='owner'
        demo,authority={'EN':('DEMO workspace','actions allowed'),'BN':('DEMO ওয়ার্কস্পেস','অথরিটি'),
                        'ENG_BNG':('DEMO Workspace','Authority')}[lang]
        overview_keys=response.value.json()['screens']['overview']['authority']
        page.goto(origin+'/#/o/people/O10/'+info['tenant']+'/f/my_authority')
        expect(page.locator('.ap-practice')).to_contain_text(demo)
        expect(page.locator('#app .ap-lead')).to_contain_text('Synthetic')
        box=page.locator('.ap-authority')
        expect(box.locator('summary')).to_contain_text(authority)
        expect(box.locator('li')).to_have_count(len(overview_keys))
        allowed=box.locator('li[data-allowed=true]')
        expect(allowed).to_have_count(12)
        expected={'GrantAuthority','RevokeAuthority','GrantSupport','RevokeSupport','ComposeProfile','PreviewActivation',
                  'RegisterParty','RegisterItem','PublishConversion','RegisterBarcode','CaptureOccurrence','ResolveDuplicate'}
        assert all(any(key in row for row in allowed.all_text_contents()) for key in expected)
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            assert not any(key in box.inner_text() for key in overview_keys)
            if shots and width in (390,1280):
                page.screenshot(path=str(Path(shots)/f'authority-{lang}-{width}.png'),scale='css')
        # UB-02: preserve the public site name and level; its exact reference is in info.
        words=json.loads(Path('web/workspace-locales.json').read_text())['messages']
        people=origin+'/#/o/people/O08/'+info['tenant']+'/f/'
        page.goto(people+'staff')
        expect(page.locator('.ap-rows li[data-state=REVOKED]')).to_have_count(1)
        assert page.locator('.ap-rows li[data-state=CURRENT]').count()>=3
        op='grant_authority_below_root'
        page.goto(people+op)
        form=page.locator('.ap-sheet form')
        expect(page.locator('.ap-sheet .ap-bar')).to_contain_text(words['ws.op.'+op][lang])
        expect(page.locator('.ap-sheet .ap-bar')).not_to_contain_text('Not open yet' if lang=='EN' else 'এখনো চালু হয়নি')
        expect(form.locator('.ap-chip-live')).to_have_count(1)
        expect(form.locator('.ws-hold')).to_have_count(0)
        picker=form.locator('#ap-input-place_id')
        level=words['ws.value.SITE'][lang]
        branch=picker.locator('option').filter(has_text='Synthetic Main Branch · '+level)
        expect(branch).to_have_count(1)
        picker.select_option(branch.get_attribute('value'))
        place=picker.locator('..')
        place.locator('.ap-info').last.click()
        expect(place).to_contain_text('Synthetic Main Branch · MAIN · '+level)
        place.locator('.ap-info').last.click()
        expect(place).not_to_contain_text('MAIN',use_inner_text=True)
        picker.select_option('')
        form.locator('[type=submit]').click()
        expect(form.locator('[role=alert]:visible')).to_contain_text(words['ws.missing'][lang].split('{')[0].strip())
        assert op not in posts
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.locator('.ap-sheet').evaluate('s=>s.scrollWidth<=s.clientWidth')
            if shots and width in (390,1280):
                page.screenshot(path=str(Path(shots)/f'branch-{lang}-{width}.png'),scale='css')
        # UB-05: overview and staff reads are expanded in U0B above. Also open
        # each catalog-listed staff action in its own native sheet on a phone.
        for action in response.value.json()['screens']['staff']['ops']:
            page.goto(people+action)
            expect(page.locator('.ap-sheet')).to_be_visible()
            page.wait_for_function("loading=>!document.querySelector('#app').innerText.includes(loading)",arg=labels['ap.loading'][lang])
            page.locator('#app details').evaluate_all('els=>els.forEach(el=>el.open=true)')
            for width in (320,360,390):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
                assert page.locator('.ap-sheet').evaluate('s=>s.scrollWidth<=s.clientWidth'),(action,lang,width)
        # A delegated allow from the scope resolver is insufficient for direct
        # grants (051 requires api._prove at the tenant root for either target).
        page.route('**/workspace/my_authority',lambda route: route.fulfill(json={'rows':[
            dict(action_key='GrantAuthority',allowed=True,fact='DELEGATED_ALLOW_FACT')]}))
        for target in ('grant_authority','grant_authority_below_root'):
            page.goto(people+target)
            page.reload()
            expect(page.locator('.ap-sheet button[type=submit]')).to_be_disabled()
            expect(page.locator('.ap-sheet [role=alert]')).to_have_text(labels['ap.rootRequired'][lang])
            assert target not in posts
        assert not errors and not denied
        page.close()
        return
    if compose:
        setup=origin+'/#/o/setup/O04/'+info['tenant']+'/f/'
        page.goto(setup+'compose_profile')
        form=page.locator('.ap-sheet form')
        form.locator('#ap-input-business_id').select_option(info['catalog']['business'])
        form.locator('#ap-input-profile_version_id').select_option(info['catalog']['PROFILE']['basic'])
        with page.expect_response('**/workspace/compose_profile') as made:
            form.locator('[type=submit]').click()
        assert made.value.status==200
        expect(form.locator('[role=status]')).to_contain_text('Done')
        plan=made.value.json()['receipt']['activation_plan_id']
        page.goto(setup+'profile')
        row=page.locator('.ap-rows li[data-state=COMPATIBLE]')
        expect(row).to_have_count(1)
        preview=row.locator('.ap-preview-plan')
        assert preview.get_attribute('href').endswith('/preview_activation/'+plan)
        preview.click()
        expect(form.locator('select')).to_have_value('0')
        with page.expect_response('**/workspace/preview_activation') as result:
            form.locator('[type=submit]').click()
        assert result.value.status==200
        assert result.value.request.post_data_json['input']=={'activation_plan_id':plan}
        obligations=result.value.json()['receipt']['open_obligations']
        expect(page.locator('.ap-sheet [role=status]').filter(has_text='Open work items')).to_have_count(1)
        assert posts.count('compose_profile')==1 and posts.count('preview_activation')==1
        for profile in ('EN','BN','ENG_BNG'):
            page.select_option('#ap-form-language',profile)
            title=json.loads(Path('web/workspace-locales.json').read_text())['messages']['ws.field.open_obligations'][profile]
            expect(page.locator('.ap-sheet [role=status]')).to_contain_text(title)
            value=str(obligations)
            if profile=='BN': value=value.translate(str.maketrans('0123456789','০১২৩৪৫৬৭৮৯'))
            expect(page.locator('.ap-sheet [role=status] strong')).to_have_text(value)
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.locator('.ap-sheet').evaluate('s=>s.scrollWidth<=s.clientWidth')
                if shots and width in (390,1280):
                    page.screenshot(path=str(Path(shots)/f'preview-{profile}-{width}.png'))
        page.goto(setup+'profile')
        expect(page.locator('.ap-rows li[data-state=PREVIEWED]')).to_have_count(2)
        assert posts.count('compose_profile')==posts.count('preview_activation')==1 and not denied and not errors
        page.close()
        return
    if attribute:
        # UC-06: the writer decides whether the combination is valid.
        settings=origin+'/#/o/settings/O16/'+info['tenant']+'/f/'
        page.goto(settings+'define_attribute')
        form=page.locator('.ap-sheet form')
        form.locator('#ap-input-entity_kind').select_option('mdm.item_variant')
        form.locator('#ap-input-attribute_key').fill('shelf_life_days')
        form.locator('#ap-input-value_type').select_option('DECIMAL')
        form.locator('#ap-input-sensitivity').select_option('internal')
        form.locator('#ap-input-allowed_values').fill('10\n20')
        form.locator('#ap-start-now').check()
        with page.expect_response('**/workspace/define_attribute') as refusal:
            form.locator('[type=submit]').click()
        assert refusal.value.status>=400
        result=form.locator('[role=status]')
        expect(result).to_contain_text('Allowed values are only for the list kind')
        assert 'attribute_type_incoherent' not in result.inner_text()
        before=list(posts)
        page.select_option('#ap-form-language','BN')
        expect(form.locator('#ap-input-allowed_values')).to_have_value('10\n20')
        assert 'define_attribute' not in posts[len(before):]
        form.locator('#ap-input-allowed_values').fill('')
        form.locator('#ap-input-precision').fill('1')
        # Manual Dhaka time must not shift to the device zone.
        from datetime import datetime,timedelta,timezone
        scheduled=datetime.now(timezone(timedelta(hours=6)))+timedelta(days=1)
        form.locator('#ap-start-now').uncheck()
        form.locator('#ap-input-effective_from').fill(scheduled.strftime('%Y-%m-%dT%H:%M'))
        with page.expect_response('**/workspace/define_attribute') as accepted:
            form.locator('[type=submit]').click()
        assert accepted.value.request.post_data_json['input']['effective_from']==scheduled.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:00.000Z')
        assert accepted.value.status==200 and accepted.value.json()['status']=='COMMITTED'
        expect(result).to_contain_text('হয়ে গেছে')
        assert posts.count('define_attribute')==2
        page.goto(settings+'configuration')
        row=page.locator('.ap-rows li').filter(has_text='shelf_life_days')
        expect(row).to_have_count(1)
        for profile in ('BN','ENG_BNG','EN'):
            page.set_viewport_size(dict(width=390,height=844))
            page.select_option('#language',profile)
            expect(row).to_contain_text(json.loads(Path('web/workspace-locales.json').read_text())['messages']['ws.value.value_type.DECIMAL'][profile])
            assert 'shelf_life_days' not in row.inner_text()
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                if shots and width in (390,1280):
                    row.scroll_into_view_if_needed()
                    page.screenshot(path=str(Path(shots)/f'added-field-{profile}-{width}.png'))
        assert posts.count('define_attribute')==2 and not denied and not errors
        page.close()
        return
    if grant:
        # UB-03: incomplete input never leaves the device. A language change keeps the draft.
        from datetime import datetime,timedelta,timezone
        assert actor=='owner'
        people=origin+'/#/o/people/O08/'+info['tenant']+'/f/'
        with page.expect_response(origin+'/api/v1/workspace/staff') as staff:
            page.goto(people+'grant_authority')
        form=page.locator('.ap-sheet form')
        form.locator('[type=submit]').click()
        expect(form.locator('[role=alert]:visible')).to_contain_text('Fill in:')
        assert 'grant_authority' not in posts
        viewer=info['users']['viewer']['principal']
        values={'subject_id':viewer,'action_key':'RevokeAuthority','effect':'ALLOW','delegable':'no'}
        for key,value in values.items():
            form.locator('#ap-input-'+key).select_option(value)
        for field in ('valid_from','valid_to'):
            expect(form.locator('label[for=ap-input-'+field+']')).to_contain_text('Dhaka time')
        form.locator('#ap-start-now').check()
        end=(datetime.now(timezone(timedelta(hours=6)))+timedelta(days=10)).strftime('%Y-%m-%dT%H:%M')
        form.locator('#ap-input-valid_to').fill(end)
        before=list(posts)
        page.select_option('#ap-form-language','BN')
        expect(page.locator('.ap-sheet .ap-bar')).to_contain_text('অথরিটি দিন')
        for key,value in values.items():
            expect(form.locator('#ap-input-'+key)).to_have_value(value)
        expect(form.locator('#ap-start-now')).to_be_checked()
        expect(form.locator('#ap-input-valid_to')).to_have_value(end)
        assert [p for p in posts[len(before):] if p not in ('catalog','status','staff','my_authority')]==[]
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.locator('.ap-sheet').evaluate('s=>s.scrollWidth<=s.clientWidth')
        with page.expect_response(origin+'/api/v1/workspace/grant_authority') as outcome:
            form.locator('[type=submit]').click()
        assert outcome.value.status==200 and outcome.value.json()['status']=='COMMITTED',outcome.value.status
        from email.utils import parsedate_to_datetime
        stamp=outcome.value.request.post_data_json['input']['valid_from']
        assert 0 <= (datetime.fromisoformat(stamp.replace('Z','+00:00'))-parsedate_to_datetime(staff.value.headers['date'])).total_seconds()<60
        expect(page.locator('.ap-sheet [role=status]')).to_contain_text('হয়ে গেছে')
        expect(page.locator('.ap-sheet .ap-card')).to_contain_text('অধিকার ফিরিয়ে নেওয়া')
        assert 'RevokeAuthority' not in page.locator('.ap-sheet').inner_text()
        assert posts.count('grant_authority')==1
        for profile in ('BN','EN','ENG_BNG'):
            page.select_option('#ap-form-language',profile)
            expect(page.locator('.ap-sheet [role=status]')).to_have_text(json.loads(Path('web/workspace-locales.json').read_text())['messages']['ws.value.COMMITTED'][profile])
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                if shots: page.screenshot(path=str(Path(shots)/f'grant-{profile}-{width}.png'),scale='css')
        with page.expect_response(origin+'/api/v1/workspace/staff') as refreshed:
            page.goto(people+'staff')
        rows=page.locator('.ap-rows li[data-state=CURRENT][data-action=RevokeAuthority]')
        expect(rows).to_have_count(4)
        assert posts.count('grant_authority')==1 and not denied and not errors
        page.close()
        return
    if revoke:
        # U0B-05 only after the read-only receipt invariant, isolated DB only.
        assert actor=='owner'
        with page.expect_response(origin+'/api/v1/workspace/staff') as staff:
            page.goto(origin+'/#/o/people/O08/'+info['tenant']+'/f/revoke_authority')
        grants = [r for r in staff.value.json()['rows'] if r['kind']=='GRANT' and r['state'] in ('CURRENT','FUTURE')]
        index = next(i for i,r in enumerate(grants) if r['action_key']=='ReviewAction' and r['effect']=='DENY')
        form = page.locator('.ap-sheet form')
        form.locator('select').first.select_option(value=str(index))
        form.locator('#ap-input-reason').fill('Demo: the review block is no longer needed')
        button = form.locator('[type=submit]')
        button.click()
        warning = form.locator('.ap-confirm-warning')
        expect(warning).to_contain_text({'EN':'I understand this cannot be undone','BN':'আমি বুঝেছি, এটি আর ফেরানো যাবে না।',
                                         'ENG_BNG':'আমি বুঝেছি, এটি আর Undo করা যাবে না।'}[lang])
        assert 'revoke_authority' not in posts and not denied
        warning.scroll_into_view_if_needed()
        layout('confirm')
        form.locator('#ap-input-confirm').check()
        expect(warning).to_have_count(0)
        if lang!='EN':
            assert not denied and not errors
            page.close()
            return
        allowed_grant=grants[index]['id']
        with page.expect_response(origin+'/api/v1/workspace/revoke_authority') as outcome:
            button.click()
        assert outcome.value.status==200 and outcome.value.json()['status']=='COMMITTED'
        expect(form.locator('[role=status]')).to_have_text(labels['ap.saved']['EN'])
        assert posts.count('revoke_authority')==1 and not denied and not errors
        assert outcome.value.json()['receipt']['grant_id']==allowed_grant
        page.close()
        return allowed_grant
    if actor=='newcomer':
        # This tenant has only a root membership for this principal. No writer action grants.
        expect(page.locator('.ap-tiles')).to_be_visible()
        for path in ('#/o','#/o/business/O02'):
            page.goto(origin+'/'+path)
            if first['status']==403:
                expect(page.locator('.ap-pending').first).to_contain_text(labels['ap.readPending'][lang])
                expect(page.locator('.ap-pending',has_text=labels['ap.pending.businesses'][lang]).first).to_be_visible()
                expect(page.locator('.ap-infotext').first).to_be_hidden()
            else:
                companies = [r for r in first['body']['rows'] if r['kind']=='BUSINESS']
                expect(page.locator('.ap-cards .ap-card')).to_have_count(len(companies))
                if not companies: expect(page.locator('#app')).to_contain_text(labels['ap.board.none'][lang])
            assert 'not_authorized' not in page.inner_text('#app')
            assert 'অনুমতি নেই' not in page.inner_text('#app')
            layout('pending-'+path.split('/')[-1])
        assert not errors and not denied
        page.close()
        return
    if actor=='owner':
        assert catalog['items']['outcome']=='SUPPORTED'
        # U0B-01..03: exact environment mark, every expanded screen and all original widths.
        mark = {'EN':'DEMO · SYNTHETIC · NOT OPERATIONAL','BN':'DEMO · SYNTHETIC · বাস্তব কাজে চালু নয়',
                'ENG_BNG':'DEMO · SYNTHETIC · Real কাজে চালু নয়'}[lang]
        paths = json.loads(sys.argv[2])
        assert len(paths)==32
        words = {**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**labels}
        aliases = dict(status='overview',lifecycle='suspension',my_requests='requests',hierarchy='business',
                       work_context='workplace',treasury='b04_treasury',b04_books='b04_ledger')
        for group,screen,op,action in paths:
            path = '#/o/'+group+'/'+screen+'/'+info['tenant']+'/f/'+op
            page.goto(origin+'/'+path)
            banner = page.locator('#app [data-environment=DEMO]')
            expect(banner).to_have_text(mark)
            expect(banner).to_be_visible()
            # The counter money page and the pages for goods between shops have the name of their task, as every page of the sale has.
            keys = (['ap.read.'+op] if op in ('b04_record_cash_tender','b04_dispatch_stock','b04_confirm_receipt') else [])+['ap.design.'+str(action),'ws.op.'+op,'ws.screen.'+aliases.get(op,op)]
            expected = next(words[key][lang] for key in keys if key in words)
            expect(page.locator('#app .ap-title')).to_have_text(expected)
            expect(page.locator('#app')).not_to_contain_text(labels['ap.err.notFound'][lang])
            page.wait_for_function("loading=>!document.querySelector('#app').innerText.includes(loading)",arg=labels['ap.loading'][lang])
            if op=='profile':
                checked,why={'EN':('Checked','has no passed proof yet'),'BN':('যাচাই হয়েছে','পাস করা প্রমাণ নেই'),
                             'ENG_BNG':('Previewed','Pass করা Proof নেই')}[lang]
                preview=page.locator('.ap-rows li[data-state=PREVIEWED]')
                expect(preview).to_have_count(1)
                expect(preview).to_contain_text(checked)
                expect(page.locator('.ap-rows li[data-state=REJECTED]')).to_contain_text(why)
                assert 'pack_proof_not_pass' not in page.locator('#app').inner_text()
            if op=='configuration':
                kind={'EN':'Pick from a list','BN':'তালিকা থেকে বাছাই','ENG_BNG':'Pick from List'}[lang]
                row=page.locator('.ap-rows li').filter(has_text='customer_grade')
                expect(row).to_have_count(1)
                expect(row).to_contain_text(kind)
                expect(row).to_contain_text('A, B, C')
                expect(row).to_contain_text(words['ws.yes'][lang])
                assert 'customer_grade' not in row.inner_text()
            if op=='support':
                # UB2-06: grant history is separate from consent rows.
                active,ended={'EN':('Active','Ended by this workspace'),'BN':('চালু','এই ওয়ার্কস্পেস বন্ধ করেছে'),
                              'ENG_BNG':('Active','Ended by Workspace')}[lang]
                current=page.locator('.ap-rows li[data-kind=GRANT][data-state=ACTIVE]')
                revoked=page.locator('.ap-rows li[data-kind=GRANT][data-state=REVOKED]')
                expect(current).to_have_count(1)
                expect(revoked).to_have_count(1)
                expect(revoked).to_contain_text(ended)
                expect(current.locator('dl')).to_contain_text(active)
                expect(current.locator('dl')).to_contain_text(words['ws.field.expires_at'][lang])
                expect(revoked.locator('dl')).to_contain_text(words['ws.field.ended_at'][lang])
                assert info['users']['support']['principal'] not in page.locator('#app').inner_text()
            page.locator('#app details').evaluate_all('els=>els.forEach(el=>el.open=true)')
            for width in (320,360,390,411,768,1024,1280,1440):
                page.set_viewport_size(dict(width=width,height=844))
                bad = page.evaluate("""() => {
                  const bad=[];
                  if(document.documentElement.scrollWidth>document.documentElement.clientWidth)bad.push('overflow');
                  for(const el of document.querySelectorAll('#app button,#app select,#app summary,#app a,#app textarea,#app input')){
                    const r=el.getBoundingClientRect();
                    if(!r.width||!r.height||getComputedStyle(el).visibility==='hidden')continue;
                    const target=el.matches('[type=checkbox],[type=radio]')?(el.closest('label')??el):el;
                    if(target.getBoundingClientRect().height<44)bad.push(el.tagName+':'+el.className);
                  }
                  return bad;
                }""")
                assert not bad,(lang,width,op,bad)
                if shots and op=='profile' and width in (390,1280):
                    page.screenshot(path=str(Path(shots)/f'plan-{lang}-{width}.png'))
                if shots and op=='configuration' and width in (390,1280):
                    page.screenshot(path=str(Path(shots)/f'attributes-{lang}-{width}.png'))
                if shots and op=='support' and width in (390,1280):
                    page.screenshot(path=str(Path(shots)/f'support-history-{lang}-{width}.png'),full_page=True)
                if shots and op=='items' and width in (390,1280):
                    page.screenshot(path=str(Path(shots)/f'mark-{lang}-{width}.png'))
        # UC-09 includes every open configuration and profile action.
        for op in ('define_attribute','resolve_effective_configuration'):
            expanded_sheet('settings','O15' if op=='resolve_effective_configuration' else 'O16',op)
        for op in ('compose_profile','preview_activation'):
            expanded_sheet('setup','O04',op)
        activation=expanded_sheet('setup','O04','activate_profile')
        expect(activation.locator('.ap-held-control')).to_contain_text('Not open yet' if lang=='EN' else 'এখনো চালু হয়নি')
        expect(activation.locator('.ap-held-control')).to_be_disabled()
        # UC-05: every held setting still opens for inspection.
        for op in ('define_attribute_reference','define_attribute_units','enable_tracking',
                   'publish_configuration_assignment','reset_configuration_assignment'):
            sheet=expanded_sheet('settings','O16',op)
            expect(sheet.locator('.ap-chip-built')).to_be_visible()
            expect(sheet.locator('.ap-held-control')).to_be_disabled()
            expect(sheet.locator('.ap-held-control')).to_contain_text('Not open yet' if lang=='EN' else 'এখনো চালু হয়নি')
            expect(sheet).to_contain_text(words['ws.hold.'+catalog[op]['reason']][lang])
        # UB2-10: each expanded action now occupies its own sheet.
        for op in ('grant_support','revoke_support'):
            expanded_sheet('security','O13',op)
        for op in ('suspend_tenant','resume_tenant'):
            expanded_sheet('system','O18',op)
        # UD-07 and UD-09: check each held variant on its own sheet.
        for screen,ops in [('B07',['register_item_variant','register_item_alias','retire_master_identity']),
                           ('B08',[x for x in ['publish_unit'] if catalog[x]['outcome']=='HELD']),   # open since C-330
                           ('B09',['register_barcode_scheme','register_barcode_pack','register_barcode_variant'])]:
            for op in ops:
                sheet=expanded_sheet('items',screen,op)
                expect(sheet.locator('.ap-held-control')).to_be_disabled()
                expect(sheet.locator('.ap-held-control')).to_contain_text('Not open yet' if lang=='EN' else 'এখনো চালু হয়নি')
                expect(sheet).to_contain_text(words['ws.hold.'+catalog[op]['reason']][lang])
        prefix = '#/o/items/'
        item = prefix+'B06/'+info['tenant']+'/f/items'
        barcode = prefix+'B09/'+info['tenant']+'/f/barcodes'
        page.goto(origin+'/'+item)
        page.reload() # Exercise initial deep link before detail and Back.
        search = page.locator('.ap-search')
        expect(page.locator('.ap-rows a')).to_have_count(2)
        rice=link(item+'/'+info['items']['rice'])
        expect(rice).to_have_count(1)
        expect(rice).to_contain_text('Synthetic Rice ৫kg' if lang=='BN' else 'Synthetic Rice 5kg')
        expect(rice.locator('.ap-unit-name')).to_have_text('পিস' if lang=='BN' else 'pc')
        layout('catalog')
        for digits in ('২০০০০০০০০০০১৭','2000000000017'):
            search.fill(digits)
            expect(page.locator('.ap-rows a')).to_have_count(1)
            expect(link(item+'/'+info['items']['rice'])).to_be_visible()
        layout('find-item')
        search.fill('২০০০০০০০০০০১৭')
        search.press('Enter')
        expect(page.locator('.ap-item-codes')).to_be_visible()
        page.go_back()
        expect(search).to_have_value('২০০০০০০০০০০১৭')
        expect(page.locator('.ap-rows a')).to_have_count(1)
        layout('search-return')
        link(item+'/'+info['items']['rice']).click()
        expect(page.locator('.ap-details')).to_contain_text('পিস' if lang=='BN' else 'pc')
        expect(page.locator('.ap-item-codes')).to_contain_text('২০০০০০০০০০০১৭' if lang=='BN' else '2000000000017')
        expect(page.locator('.ap-conversion')).to_have_text('১ বাক্স = ১২ পিস' if lang=='BN' else '1 box = 12 pc')
        layout('item-detail')
        units=prefix+'B08/'+info['tenant']+'/f/units/'
        expect(page.locator('.ap-item-data a[href^="'+units+'"]')).to_have_count(2)
        page.locator('.ap-item-codes a').click()
        page.wait_for_url('**/'+barcode+'/*')
        link(item+'/'+info['items']['rice']).click()
        expect(page.locator('.ap-item-codes')).to_be_visible()
        assert page.url.endswith(item+'/'+info['items']['rice'])
        page.locator('.ap-item-data a[href^="'+units+'"]').first.click()
        expect(page.locator('.ap-unit-rules a')).to_have_count(1)
        page.goto(origin+'/'+item+'/'+info['items']['lentil'])
        expect(page.locator('.ap-details')).to_contain_text('কেজি' if lang=='BN' else 'kg')
        expect(page.locator('.ap-conversion')).to_have_count(0)
        expect(page.locator('.ap-item-codes')).not_to_contain_text('2000000000017')
        expect(page.locator('.ap-item-codes')).not_to_contain_text('২০০০০০০০০০০১৭')
        page.goto(origin+'/'+barcode)
        expect(page.locator('.ap-rows a')).to_have_count(1)
        expect(search).to_have_value('')
        barcode_row=page.locator('.ap-rows a',has_text='২০০০০০০০০০০১৭' if lang=='BN' else '2000000000017')
        expect(barcode_row).to_contain_text('Synthetic Rice ৫kg' if lang=='BN' else 'Synthetic Rice 5kg')
        search.fill('200000000001')
        search.press('Enter')
        assert page.url.endswith(barcode)
        expect(page.locator('.ap-rows a')).to_have_count(0)
        search.fill('২০০০০০০০০০০১৭')
        expect(page.locator('.ap-rows a')).to_contain_text('২০০০০০০০০০০১৭' if lang=='BN' else '2000000000017')
        layout('find-barcode')
        # S13 U0B-04. Use the real signed session and keep the no-write guard above.
        page.goto(origin+'/#/o/parties/B11/'+info['tenant']+'/f/register_party')
        name=page.locator('#ap-input-party_name')
        name.fill('Synthetic offline supplier')
        page.select_option('#ap-input-role_key','supplier')
        submit=page.locator('.ap-sheet button[type=submit]')
        expect(submit).to_be_enabled()
        before=list(posts)
        page.context.set_offline(True)
        warning=page.locator('.ap-offline')
        expect(warning).to_be_visible()
        expect(warning).to_contain_text({'EN':'You are offline','BN':'অফলাইনে','ENG_BNG':'Offline'}[lang])
        expect(submit).to_be_disabled()
        page.locator('.ap-sheet form').evaluate('form=>form.requestSubmit()')
        layout('offline')
        expect(name).to_have_value('Synthetic offline supplier')
        page.context.set_offline(False)
        expect(warning).to_be_hidden()
        expect(submit).to_be_enabled()
        expect(name).to_have_value('Synthetic offline supplier')
        expect(page.locator('#ap-input-role_key')).to_have_value('supplier')
        assert posts==before and not denied
        suppliers='#/o/parties/B11/'+info['tenant']+'/f/parties'
        page.goto(origin+'/'+suppliers)
        supplier=page.locator('.ap-party a',has_text='Synthetic Wholesale Ltd')
        supplier.click()
        order=page.locator('.ap-supplier-step[href*="/f/b04_authorize_purchase/"]')
        expect(order).to_be_visible()
        assert page.locator('.ap-supplier-step').count()==5
        layout('supplier-links')
        ref=order.get_attribute('href').split('/')[-1]
        demand=page.locator('.ap-supplier-demand a')
        # With the synthetic request on the server the link opens it, else the held form.
        native='record_purchase_request_synthetic'
        direct=catalog.get(native,{}).get('outcome')=='SUPPORTED'
        assert demand.get_attribute('href').endswith('/f/'+(native if direct else 'b04_record_purchase_request'))
        assert ref not in demand.get_attribute('href')
        expect(demand.locator('.ap-chip-built_held')).to_have_count(0 if direct else 1)
        demand.click()
        if direct:
            expect(page.locator('.ap-purchase')).to_be_visible()
        else:
            expect(page.locator('.ap-request-line')).to_have_count(1)
            expect(page.locator('.ap-sheet')).to_contain_text(labels['ap.buy.draft'][lang])
        page.go_back()
        expect(order).to_be_visible()
        order.click()
        # The order has its own page once the server gives orders; until then it is the held form.
        ordering=catalog['b04_authorize_purchase']['outcome']=='SUPPORTED'
        if ordering:
            expect(page.locator('#supplier')).to_have_value(ref)
            layout('order')
        else:
            expect(page.locator('.ap-suppliers select')).to_have_value(ref)
            page.goto(origin+'/#/o/buying/B17/'+info['tenant']+'/f/b04_authorize_purchase/'+info['items']['rice'])
            expect(page.locator('.ap-suppliers select')).to_have_value('')
        for path,op in [('parties/B11','b04_approve_supplier_qualification'),('buying/B16','b04_record_supplier_quote'),
                        ('buying/B17','b04_authorize_purchase'),('buying/B19','b04_match_supplier_invoice'),
                        ('buying/B16','b04_publish_rfq')]:
            if op=='b04_authorize_purchase' and ordering: continue
            page.goto(origin+'/#/o/'+path+'/'+info['tenant']+'/f/'+op)
            if op=='b04_match_supplier_invoice' and catalog[op]['outcome']=='SUPPORTED':
                # A bill has its own page too: it belongs to a legal entity, and whoever writes down suppliers sees the ones of his businesses.
                expect(page.locator('.ap-desk')).to_contain_text('Synthetic Traders Ltd')
                layout('bill')
                continue
            picker = page.locator('.ap-suppliers')
            expect(picker).to_contain_text('Synthetic Wholesale Ltd')
            expect(picker).not_to_contain_text('Synthetic Corner Shop')
            if op=='b04_publish_rfq':
                picker.get_by_role('checkbox').check()
                expect(picker.get_by_role('checkbox')).to_be_checked()
                layout('suppliers')
            else:
                picker.locator('select').select_option(label='Synthetic Wholesale Ltd')
            page.locator('.ap-sheet [type=submit]').click()
            expect(page.locator('.ap-sheet [role=status]')).to_contain_text(labels['ap.form.notLive'][lang])
        page.goto(origin+'/#/o/buying/B15/'+info['tenant']+'/f/b04_record_purchase_request')
        lines = page.locator('.ap-request-line')
        expect(lines).to_have_count(1)
        first = lines.first
        def find_rice(line):
            panel=line.locator('.ap-product-find')
            panel.locator('summary').click()
            search=panel.locator('input')
            expect(search).to_be_focused()
            search.fill('২০০০০০০০০০০১')
            expect(panel.locator('button')).to_have_count(0)
            search.fill('২০০০০০০০০০০১৭')
            search.press('Enter')
            expect(panel.locator('button')).to_have_count(1)
            expect(line.locator('select')).to_have_value('')
            panel.evaluate("e=>e.scrollIntoView({block:'center'})")
            layout('product-picker')
            assert panel.evaluate("e=>[...e.querySelectorAll('summary,input,button')].every(x=>x.offsetHeight>=44 && x.offsetWidth>=44)")
            panel.locator('button').click()
            expect(line.locator('select')).to_have_value(info['items']['rice'])
            expect(line.locator('input[inputmode=decimal]')).to_be_focused()
        find_rice(first)
        first.locator('select').select_option(value=info['items']['rice'])
        expect(first.locator('.ap-unit')).to_have_text('পিস' if lang=='BN' else 'pc')
        qty = first.locator('input[inputmode=decimal]')
        qty.fill('০')
        expect(qty).to_have_attribute('aria-invalid','true')
        qty.fill('১২.৫' if lang=='BN' else '12.5')
        expect(qty).to_have_attribute('aria-invalid','true')
        first.locator('select').select_option(value=info['items']['lentil'])
        expect(qty).to_have_attribute('aria-invalid','false')
        first.locator('textarea').fill(' ')
        expect(first.locator('textarea')).to_have_attribute('aria-invalid','true')
        first.locator('textarea').fill('ডাল' if lang=='BN' else 'Lentils')
        expect(first.locator('textarea')).to_have_attribute('aria-invalid','false')
        page.locator('.ap-line-add').click()
        expect(lines).to_have_count(2)
        lines.last.locator('select').select_option(value=info['items']['rice'])
        expect(lines.last.locator('.ap-unit')).to_have_text('পিস' if lang=='BN' else 'pc')
        page.fill('#ap-field-4','Synthetic demand')
        page.select_option('#ap-form-language','EN' if lang=='BN' else 'BN')
        expect(lines).to_have_count(2)
        expect(first.locator('select')).to_have_value(info['items']['lentil'])
        expect(qty).to_have_value('12.5' if lang=='BN' else '১২.৫')
        page.select_option('#ap-form-language',lang)
        expect(lines).to_have_count(2)
        held_address=page.url
        page.goto(origin+'/'+suppliers)
        expect(supplier).to_be_visible()
        page.goto(held_address)
        expect(lines).to_have_count(2)
        expect(page.locator('#ap-field-4')).to_have_value('Synthetic demand')
        expect(lines.last.locator('select')).to_have_value(info['items']['rice'])
        first.evaluate("e => e.scrollIntoView({block:'start'})")
        layout('request-lines')
        lines.last.locator('.ap-line-remove').click()
        expect(lines).to_have_count(1)
        expect(qty).to_have_value('১২.৫' if lang=='BN' else '12.5')
        expect(first.locator('textarea')).to_have_value('ডাল' if lang=='BN' else 'Lentils')
        page.locator('.ap-sheet [type=submit]').click()
        expect(page.locator('.ap-sheet [role=status]')).to_contain_text(labels['ap.form.notLive'][lang])
        # Goods of an order have their own page once the server takes them; until then it is the held form.
        receiving=catalog['b04_record_receipt_evidence']['outcome']=='SUPPORTED'
        if receiving:
            page.goto(origin+'/#/o/buying/B18/'+info['tenant']+'/f/b04_record_receipt_evidence')
            expect(page.locator('.ap-desk')).to_contain_text('Synthetic Main Branch')
            expect(page.locator('.ap-receive')).to_have_count(0)
            layout('receive-order')
        for op in ('b04_confirm_receipt','b04_record_receipt_evidence'):
            if op=='b04_record_receipt_evidence' and receiving: continue
            if op=='b04_confirm_receipt' and catalog[op]['outcome']=='SUPPORTED':
                # Goods from another place have their own page: what was sent is read, nobody types it, and nothing is on its way here.
                page.goto(origin+'/#/o/buying/B18/'+info['tenant']+'/f/'+op)
                expect(page.locator('.ap-desk')).to_contain_text('Synthetic Main Branch')
                expect(page.locator('.ap-receive')).to_have_count(0)
                layout('receive')
                continue
            page.goto(origin+'/#/o/buying/B18/'+info['tenant']+'/f/'+op)
            row = page.locator('.ap-receive .ap-request-line').first
            find_rice(row)
            row.locator('select').select_option(value=info['items']['rice'])
            quantity = row.locator('input[inputmode=decimal]')
            quantity.fill('০')
            expect(quantity).to_have_attribute('aria-invalid','false')
            quantity.fill('১২.৫' if lang=='BN' else '12.5')
            expect(quantity).to_have_attribute('aria-invalid','true')
            row.locator('select').select_option(value=info['items']['lentil'])
            expect(quantity).to_have_attribute('aria-invalid','false')
            expect(row.locator('.ap-unit')).to_have_text('কেজি' if lang=='BN' else 'kg')
            lot = row.locator('[id$="-lot_code"]')
            expiry = row.locator('[id$="-expiry_date"]')
            if op=='b04_record_receipt_evidence':
                lot.fill('A-007')
                expect(lot).to_have_value('A-০০৭' if lang=='BN' else 'A-007')
                expiry.fill('২৯/০২/২০২৭')
                expect(expiry).to_have_attribute('aria-invalid','true')
                expiry.fill('29/02/2028')
                expect(expiry).to_have_attribute('aria-invalid','false')
                expect(expiry).to_have_value('২৯/০২/২০২৮' if lang=='BN' else '29/02/2028')
            else:
                expect(lot).to_have_count(0)
                expect(expiry).to_have_count(0)
            page.locator('.ap-line-add').click()
            expect(page.locator('.ap-request-line')).to_have_count(2)
            if op=='b04_record_receipt_evidence':
                second = page.locator('.ap-request-line').last
                second.locator('select').select_option(value=info['items']['lentil'])
                expect(second.locator('[id$="-lot_code"]')).to_have_value('')
            page.locator('.ap-line-remove').last.click()
            expect(quantity).to_have_value('১২.৫' if lang=='BN' else '12.5')
            row.evaluate("e => e.scrollIntoView({block:'start'})")
            layout('receive' if op=='b04_confirm_receipt' else 'evidence')
            if op=='b04_record_receipt_evidence':
                row.locator('select').select_option(value=info['items']['rice'])
                expect(lot).to_have_value('')
                expect(expiry).to_have_value('')
            page.locator('.ap-sheet [type=submit]').click()
            expect(page.locator('.ap-sheet [role=status]')).to_contain_text(labels['ap.form.notLive'][lang])
        assert {'items','barcodes','parties'} <= set(posts)
        units = prefix+'B08/'+info['tenant']+'/f/units'
        page.goto(origin+'/'+units)
        equation = '১ বাক্স = ১২ পিস' if lang=='BN' else '1 box = 12 pc'
        box = 'বাক্স' if lang=='BN' else 'box'
        for query in ('BOX', box):
            search.fill(query)
            expect(page.locator('.ap-rows a')).to_have_count(2)
            expect(page.locator('.ap-rows .ap-conversion')).to_have_text(equation)
        search.fill('kg')
        future = page.locator('.ap-rows a').filter(has_text='১০০০' if lang=='BN' else '1000')
        expect(future).to_contain_text(labels['ap.notInEffect'][lang])
        expect(future.locator('.ap-conversion')).to_have_text('১ কেজি = ১০০০ গ্রাম' if lang=='BN' else '1 kg = 1000 g')
        search.fill('')
        assert '12.000000000000' not in page.locator('#app').inner_text()
        assert '১২.০০০০০০০০০০০০' not in page.locator('#app').inner_text()
        layout('units')
        future.click()
        expect(page.locator('.ap-details')).to_contain_text('না' if lang=='BN' else 'No')
        page.goto(origin+'/'+units)
        search.fill(box)
        page.locator('.ap-rows a').filter(has_text=equation).click()
        expect(page.locator('.ap-details')).to_contain_text('হ্যাঁ' if lang=='BN' else 'Yes')
        page.goto(origin+'/'+units)
        search.fill(box)
        page.locator('.ap-rows a').filter(has_not_text=equation).click()
        expect(page.locator('.ap-details')).to_contain_text('দশমিকের ঘর' if lang=='BN' else 'Decimal')
        expect(page.locator('.ap-unit-rules a')).to_have_count(1)
        expect(page.locator('.ap-unit-rules .ap-conversion')).to_have_text(equation)
        layout('unit-rules')
        page.locator('.ap-unit-rules a').click()
        expect(page.locator('.ap-details')).to_contain_text('হ্যাঁ' if lang=='BN' else 'Yes')
        assert {'items','barcodes','units'} <= set(posts)
        assert not denied and not errors, (denied,errors)
        page.close()
        return
    expect(link(business)).to_contain_text('Synthetic Corner Shop')
    expect(page.locator('#language')).to_have_value(lang)
    expect(page.locator('.ap-directory')).to_have_count(0)
    expect(page.locator('.ap-tiles')).to_be_visible()
    expect(page.locator('header .brand,header .ap-context,header .ap-find,header #language')).to_have_count(4)
    expect(page.locator('.ap-signout')).to_have_count(0)
    layout('real-owner')
    import re
    # Actual signed shell, including OS theme changes and keyboard-only navigation.
    def check_shell():
        for width in (320,360,390,411,768,1024,1280,1440):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('''()=>{
              const box=selector=>document.querySelector(selector).getBoundingClientRect()
              return document.documentElement.scrollWidth<=innerWidth &&
                box('.brand').right<=box('.ap-context').left &&
                box('.ap-context').right<=box('.ap-find').left &&
                [...document.querySelectorAll('.ap-tab,header button,header select')].every(e=>{
                  const r=e.getBoundingClientRect()
                  return r.width>=44 && r.height>=44 && (e.ariaLabel||e.labels?.length)
                })
            }'''),(lang,width)
    # E166 B / H21.104: P120 + Unified 2.1.0 appearance.js (SHA-256
    # a6535d24cd4663ed14a95ece536512d9c874aecbec79b11110ad664b730a9a35).
    panels={'dark':'rgb(18, 27, 39)','light':'rgb(255, 255, 255)'}
    def rgb(color):
        color=color.strip()
        if re.fullmatch('#[0-9a-fA-F]{3}',color):
            color='#'+''.join(c*2 for c in color[1:])
        if re.fullmatch('#[0-9a-fA-F]{6}',color):
            return 'rgb(%d, %d, %d)' % tuple(bytes.fromhex(color[1:]))
        assert re.fullmatch(r'rgb\(\d+, \d+, \d+\)',color),color
        return color

    def contrast(a,b):
        def luminance(color):
            channels=[int(c)/255 for c in re.findall(r'\d+',rgb(color))]
            r,g,b=[c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4 for c in channels]
            return .2126*r+.7152*g+.0722*b
        lo,hi=sorted((luminance(a),luminance(b)))
        return (hi+.05)/(lo+.05)

    def check_palette(os_mode,selection):
        expected=panels[os_mode if selection=='system' else selection]
        root=page.locator('html')
        expect(root).to_have_attribute('data-theme',selection)
        assert root.evaluate("e=>e.classList.contains('ap-night')")==(os_mode=='dark')
        surface=root.evaluate("e=>getComputedStyle(e).getPropertyValue('--surface')")
        assert rgb(surface)==expected,(lang,os_mode,selection,surface)
        expect(page.locator('.ap-kpi:not(.ap-kpi-error):visible').first).to_be_visible()
        cards=page.locator('.ap-kpi:visible').evaluate_all('''nodes=>nodes.map(node=>{
          const style=getComputedStyle(node)
          const token=name=>style.getPropertyValue('--'+name)
          const colors=selector=>[...node.querySelectorAll(selector)].filter(e=>e.checkVisibility()).map(e=>getComputedStyle(e).color)
          return {error:node.matches('.ap-kpi-error'), background:style.backgroundColor,
                  surface:token('surface'), caution:token('caution'), navy:token('navy'), deep:token('deep'),
                  labels:colors('.ap-kpi-label'), values:colors('.ap-kpi-n,.ap-home-n,.ap-kpi-note')}
        })''')
        assert any(not card['error'] for card in cards),(lang,selection,cards)
        for card in cards:
            assert rgb(card['surface'])==expected,(lang,selection,card)
            assert expected not in [rgb(card[k]) for k in ('navy','deep','caution')]
            background=card['background']
            assert background==(rgb(card['caution']) if card['error'] else expected),(lang,selection,card)
            assert card['labels'] and card['values'],card
            for color in card['labels']+card['values']:
                assert contrast(color,background)>=4.5,(lang,selection,color,background)
        print('DS01',lang,os_mode,selection,expected,'cards',len(cards),'errors',sum(c['error'] for c in cards),file=sys.stderr)

    def check_search_focus():
        # The keyboard outline has a positive offset, so its neighbour is the enclosing surface.
        ring,adjacent=page.locator('.ap-search:focus-visible').evaluate('''e=>{
          const s=getComputedStyle(e)
          if(s.outlineStyle==='none'||!(parseFloat(s.outlineWidth)>0 && parseFloat(s.outlineOffset)>0))
            throw Error('search focus outline missing')
          let parent=e.parentElement
          while(getComputedStyle(parent).backgroundColor==='rgba(0, 0, 0, 0)') parent=parent.parentElement
          return [s.outlineColor,getComputedStyle(parent).backgroundColor]
        }''')
        assert contrast(ring,adjacent)>=3,(lang,ring,adjacent)

    page.emulate_media(color_scheme='dark',reduced_motion='reduce')
    expect(page.locator('html')).to_have_class(re.compile('ap-night'))
    expect(page.locator('.ap-tab').first).to_have_css('transition-duration','0s')
    check_palette('dark','system')
    check_shell()
    layout('night-owner')
    toggle=page.locator('.ap-collapse summary')
    toggle.press('Enter')
    expect(page.locator('.ap-tabs')).to_have_attribute('data-collapsed','true')
    expect(page.locator('.ap-tabs')).to_have_css('width','72px')
    toggle.press('Space')
    expect(page.locator('.ap-tabs')).to_have_attribute('data-collapsed','false')
    page.keyboard.press('Control+k')
    expect(page.locator('.ap-search')).to_be_focused()
    check_search_focus()
    theme=page.locator('.ap-account select')
    theme.select_option('light')
    assert page.evaluate("localStorage.getItem('core10.theme')")=='light'
    page.locator('[data-tab=home]').click()
    expect(page.locator('.ap-kpi').first).to_have_css('background-color','rgb(255, 255, 255)')
    check_palette('dark','light')
    check_shell()
    page.keyboard.press('Control+k')
    expect(page.locator('.ap-search')).to_be_focused()
    check_search_focus()
    page.locator('[data-tab=more]').click()
    theme.select_option('dark')
    page.emulate_media(color_scheme='light')
    expect(page.locator('html')).to_have_attribute('data-theme','dark')
    expect(page.locator('html')).not_to_have_class(re.compile('ap-night'))
    assert page.evaluate("localStorage.getItem('core10.theme')")=='dark'
    page.locator('[data-tab=home]').click()
    check_palette('light','dark')
    page.locator('[data-tab=more]').click()
    theme.select_option('system')
    assert page.evaluate("localStorage.getItem('core10.theme')")=='system'
    page.locator('[data-tab=home]').click()
    expect(link(business)).to_be_visible()
    check_palette('light','system')
    picker=page.locator('.ap-place-picker')
    page.locator('button.ap-context').click()
    picker.locator('input').fill('Main Branch')
    expect(picker.locator('details a')).to_have_count(1)
    picker.locator('details a').click()
    expect(page.locator('button.ap-context')).to_contain_text('Synthetic Main Branch')
    page.locator('button.ap-context').click()
    expect(picker.locator('details a[aria-current]')).to_have_count(1)
    picker.locator('a[href="#/o"]').click()
    expect(page.locator('.ap-tiles')).to_be_visible()
    assert 'switch_context' not in posts and not denied and not errors
    page.locator('[data-tab=more]').click()
    expect(page.locator('.ap-account .ap-signout')).to_be_visible()
    layout('account')
    page.locator('[data-tab=home]').click()
    link(business).click()
    expect(link(business+'/s')).to_be_visible()
    layout('real-business')
    link(business+'/s').click()
    expect(link(site)).to_contain_text('Synthetic Main Branch')
    expect(link(business+'/s/'+hierarchy['paused'])).to_contain_text('Synthetic Lake Road Branch')
    layout('real-sites')
    link(site).click()
    pause = link(site+'/business/f/pause_site')
    assert catalog['pause_site']['outcome']=='SUPPORTED'
    expect(pause.locator('.ap-chip')).to_have_text(labels['ap.mstate.LIVE'][lang])
    layout('real-site')
    pause.click()
    expect(page.locator('.ap-sheet fieldset')).to_have_count(4)
    layout('real-pause')
    page.goto(origin+business+'/buying/B15')
    held = link(business+'/buying/B15/f/b04_record_purchase_request')
    assert catalog['b04_record_purchase_request']['outcome']=='HELD'
    page.locator('.ap-fold>summary').click()
    expect(held.locator('.ap-chip')).to_have_text(labels['ap.mstate.BUILT'][lang])
    held.click()
    page.locator('.ap-sheet [type=submit]').click()
    expect(page.locator('.ap-sheet [role=status]')).to_contain_text(labels['ap.form.notLive'][lang])
    layout('real-held')
    branch=page.locator('#ap-field-0')
    branch.select_option(value=hierarchy['main'])
    page.fill('#ap-field-4','Draft A')
    page.fill('#ap-field-3','2027-02-01T10:00')
    branch.select_option(value=hierarchy['paused'])
    expect(page.locator('#ap-field-4')).to_have_value('')
    expect(page.locator('#ap-field-3')).to_have_value('')
    page.fill('#ap-field-4','Draft B')
    branch.select_option(value=hierarchy['main'])
    expect(page.locator('#ap-field-4')).to_have_value('Draft A')
    expect(page.locator('#ap-field-3')).to_have_value('2027-02-01T10:00')
    branch.select_option(value=hierarchy['paused'])
    expect(page.locator('#ap-field-4')).to_have_value('Draft B')
    page.goto(origin+site+'/buying/B15/f/b04_record_purchase_request')
    expect(branch).to_be_disabled()
    expect(branch).to_have_value(hierarchy['main'])
    expect(branch.locator('option[value="'+hierarchy['paused']+'"]')).to_have_count(0)
    def no_stock():
        # Until the server has the stock report the screen says there is nothing yet. With it, this person's read is refused and no number is shown.
        if 'stock_on_hand' in reads:
            expect(page.locator('.ap-report [role=alert]')).to_contain_text(labels['ap.pending.data'][lang])
            expect(page.locator('.ap-report-row')).to_have_count(0)
        else: expect(page.locator('.ap-stock-balance')).to_have_text(labels['ap.empty'][lang])
    stock = business+'/stock/B22'
    page.goto(origin+stock)
    no_stock()
    expect(link(site+'/stock/S06')).to_contain_text('Synthetic Main Branch')
    expect(link(business+'/s/'+hierarchy['paused']+'/stock/S06')).to_contain_text('Synthetic Lake Road Branch')
    expect(link(business+'/buying/B18')).to_be_visible()
    layout('stock-business')
    pin=page.locator('.ap-pin')
    pin.press('Space')
    expect(pin).to_have_attribute('aria-pressed','true')
    favorite=page.locator('.ap-side [data-jump=favorites]')
    expect(favorite.locator('option')).to_have_count(2)
    link(site+'/stock/S06').click()
    no_stock()
    expect(link(stock)).to_be_visible()
    expect(favorite).to_have_count(0)
    for code in ('S07','S08','S09','S10','S11'):
        expect(link(site+'/stock/'+code)).to_be_visible()
    arriving=catalog['b04_confirm_receipt']['outcome']=='SUPPORTED'
    expect(link(site+'/stock/S07').locator('.ap-chip')).to_have_text(labels['ap.mstate.'+('OPEN' if arriving or 'receipts' in catalog else 'BUILT')][lang])
    layout('stock-site')
    link(site+'/stock/S07').click()
    held='b04_confirm_receipt'
    if catalog[held]['outcome']=='SUPPORTED':
        # Goods from another shop: this person may not take them in, so the page names none and has nothing to press.
        page.goto(origin+'/#'+site.split('#')[-1]+'/stock/S07/f/b04_confirm_receipt')
        expect(page.locator('.ap-desk')).to_contain_text('Synthetic Main Branch')
        expect(page.locator('.ap-desk')).to_contain_text(labels['ap.desk.noRight'][lang])
        expect(page.locator('.ap-desk .ap-order, .ap-desk .ap-buy-send, .ap-desk [type=submit]')).to_have_count(0)
        held='b04_move_stock_within_site'
        page.goto(origin+'/#'+site.split('#')[-1]+'/stock/S09')
    assert catalog[held]['outcome']=='HELD'
    code='S07' if held=='b04_confirm_receipt' else 'S09'
    # A task that is built but not yet live may stand folded away.
    link(site+'/stock/'+code+'/f/'+held).wait_for(state='attached')     # the page is there before the fold is looked for
    if page.locator('.ap-fold:not([open])').count(): page.locator('.ap-fold>summary').first.click()
    link(site+'/stock/'+code+'/f/'+held).click()
    expect(page.locator('.ap-sheet')).to_contain_text('Synthetic Main Branch')
    if 'items' not in catalog and held=='b04_confirm_receipt':
        expect(page.locator('.ap-receive')).to_have_text(labels['ap.noPicker'][lang])
        assert 'items' not in posts
    page.locator('.ap-sheet [type=submit]').click()
    expect(page.locator('.ap-sheet [role=status]')).to_contain_text(labels['ap.form.notLive'][lang])
    assert carried and all(x==['hierarchy','status'] for x in carried),carried   # every catalog brought them
    assert set(posts)-{'catalog'} <= {op for op,meta in catalog.items() if meta['kind']=='read'}
    assert not denied and not errors, (denied,errors)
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
                for lang in ('BN','ENG_BNG','EN'):
                    exercise(info,browser,lang)
                    exercise(info,browser,lang,"owner")
                    exercise(info,browser,lang,"newcomer")
                    exercise(info,browser,lang,"owner",overview=True)
                assert psql('SELECT count(*) FROM ops.command_receipt',db=db)==receipts
                # Migration 048 writes revocations to iam.authority_command.
                before=int(psql('SELECT count(*) FROM iam.authority_command',db=db))
                for lang in ('BN','ENG_BNG','EN'):
                    revoked=exercise(info,browser,lang,'owner',revoke=True)
                from uuid import UUID
                assert int(psql('SELECT count(*) FROM iam.authority_command',db=db))==before+1
                assert psql(f"SELECT count(*) FROM iam.authority_revision WHERE revoked_grant_id='{UUID(revoked)}' AND change_kind='REVOKE'",db=db)=='1'
                assert psql('SELECT count(*) FROM ops.command_receipt',db=db)==receipts
                exercise(info,browser,'EN','owner',grant=True)
                for lang in ('BN','ENG_BNG','EN'):
                    for actor in ('staff','outsider'):
                        exercise(info,browser,lang,actor)
                assert int(psql('SELECT count(*) FROM iam.authority_command',db=db))==before+2
                exercise(info,browser,'EN','owner',attribute=True)
                exercise(info,browser,'EN','owner',compose=True)
                browser.close()
        finally:
            server.stdin.close()
            server.wait(timeout=20)
    finally:
        subprocess.run([*run_pg.docker,'stop','--time','20',cid],env=run_pg.env,capture_output=True,check=True)
`, JSON.stringify(reads),JSON.stringify(destinations)], {stdio:['ignore','ignore','inherit']});
});
