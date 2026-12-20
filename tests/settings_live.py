"""Chromium: the real shell + settings panel against a real server, route, PG store and native authority.
Only provider token issuance is replaced: a locally minted session is placed in the official client's storage (SYNTHETIC)."""
import json, os, subprocess, sys
from playwright.sync_api import sync_playwright, expect

sock, db = sys.argv[1], sys.argv[2]
server = subprocess.Popen(["node", "tests/settings-live-server.mjs", sock, db], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
try:
    info = json.loads(server.stdout.readline())
    origin = info["origin"]

    def session_for(token, subject):
        return json.dumps({"access_token": token, "token_type": "bearer", "expires_in": 3600, "expires_at": 4102444800,
                           "refresh_token": "synthetic-not-used", "user": {"id": subject, "aud": "authenticated", "app_metadata": {}, "user_metadata": {}, "created_at": "2026-01-01T00:00:00Z", "is_anonymous": False}})

    with sync_playwright() as engine:
        browser = engine.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"))
        def open_page(token, subject, width=390):
            page = browser.new_page(viewport={"width": width, "height": 900}, locale="en-US")
            page.set_default_timeout(8000)
            page.add_init_script(f"try{{localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session_for(token, subject))})}}catch(e){{}}")
            page.goto(origin + "/?console")
            return page
        page = open_page(info["owner_token"], info["owner_subject"])
        panel = page.locator("#approval-settings")
        expect(page.get_by_role("status")).to_contain_text("Signed in")
        # Live mode: the workspace list came from the server; nothing is prefilled; actions disabled until loaded.
        expect(panel.locator("#settings-workspace")).to_be_visible()
        assert panel.locator("#settings-workspace option").count() == 2  # member of A (granted) and B (no grants)
        label = info["tenant"][:8] + " / " + info["scope"][:8]
        panel.locator("#settings-workspace").select_option(label=label)
        for name in ("threshold_amount", "currency", "reviewer_role_keys", "required_reviewer_count", "expiry_minutes", "qualification_age_minutes", "action_key"):
            expect(panel.locator(f"input[name={name}]")).to_have_value("")
        assert panel.locator("input[name=independent]:checked").count() == 0
        expect(panel.locator("#settings-submit")).to_be_disabled()
        expect(panel.locator("#settings-load")).to_be_disabled()
        panel.locator("input[name=action_key]").fill(info["mandatory_action"])
        expect(panel.locator("#settings-load")).to_be_enabled()
        panel.locator("#settings-load").click()
        expect(panel.locator("#settings-state")).to_contain_text("Setup required")
        expect(panel.locator("#settings-submit")).to_be_enabled()
        # Mandatory review: the alternative (maker-checker off) stays disabled; the browser cannot waive review.
        expect(panel.locator('input[value="independent.not_required"]')).to_be_disabled()
        # Local validation first: an empty submit sends nothing and shows seven errors (M041 adds the reviewer count).
        posts = []
        page.on("request", lambda r: posts.append(r.url) if r.method == "POST" else None)
        panel.locator("#settings-submit").click()
        expect(panel.locator("#settings-errors li")).to_have_count(7)
        assert posts == [], posts
        panel.locator("input[name=independent][value='independent.required']").check()
        panel.locator("input[name=threshold_amount]").fill("2500"); panel.locator("input[name=currency]").fill("XTS")
        panel.locator("input[name=reviewer_role_keys]").fill("fixture.reviewer"); panel.locator("input[name=expiry_minutes]").fill("45")
        panel.locator("input[name=qualification_age_minutes]").fill("12"); panel.locator("input[name=required_reviewer_count]").fill("2")
        panel.locator("#settings-submit").click()
        expect(panel.locator("#settings-result")).to_contain_text("Proposal recorded")
        expect(panel.locator("#settings-state")).to_contain_text("Proposed")
        expect(panel.locator("#settings-history li")).to_have_count(1)
        expect(panel.locator("#settings-history li").first).to_contain_text("Proposed")
        assert any(u.endswith("/api/v1/approval-settings/propose") for u in posts)
        # A page reload keeps the server-side history (no browser-side persistence of values).
        page.reload()
        expect(page.get_by_role("status")).to_contain_text("Signed in")
        assert panel.locator("input[name=threshold_amount]").input_value() == ""
        panel.locator("#settings-workspace").select_option(label=label)
        panel.locator("input[name=action_key]").fill(info["mandatory_action"]); panel.locator("#settings-load").click()
        expect(panel.locator("#settings-history li")).to_have_count(1)
        expect(panel.locator("#settings-state")).to_contain_text("Proposed")
        # Bangla / mixed language render the live strings.
        for lang, text in (("BN", "প্রস্তাবিত"), ("ENG_BNG", "Proposed: Independent Review"), ("EN", "Proposed")):
            page.locator("#language").select_option(lang)
            expect(panel.locator("#settings-state")).to_contain_text(text)
        # Withdraw returns to setup-required with the audit trail kept.
        panel.locator("#settings-withdraw").click()
        expect(panel.locator("#settings-result")).to_contain_text("withdrawn")
        expect(panel.locator("#settings-history li")).to_have_count(2)
        expect(panel.locator("#settings-state")).to_contain_text("Setup required")
        # Where review is NOT mandatory, the alternative (maker-checker configurable) becomes selectable.
        panel.locator("input[name=action_key]").fill(info["optional_action"]); panel.locator("#settings-load").click()
        expect(panel.locator('input[value="independent.not_required"]')).to_be_enabled()
        # The other workspace (a member without grants) is held: the server, not the browser, decides.
        panel.locator("#settings-workspace").select_option(index=0 if panel.locator("#settings-workspace option").nth(0).inner_text() != label else 1)
        panel.locator("input[name=action_key]").fill(info["mandatory_action"]); panel.locator("#settings-load").click()
        expect(panel.locator("#settings-result")).to_contain_text("was not completed")
        panel.locator("#settings-workspace").select_option(label=label)
        # Layout holds at three widths.
        for w in (320, 390, 1280):
            page.set_viewport_size({"width": w, "height": 900})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), w
        page.close()
        # A read-only principal: workspace is listed, but a proposal is held and records nothing.
        reader = open_page(info["reader_token"], info["reader_subject"])
        rpanel = reader.locator("#approval-settings")
        expect(reader.get_by_role("status")).to_contain_text("Signed in")
        assert rpanel.locator("#settings-workspace option").count() == 1
        rpanel.locator("input[name=action_key]").fill(info["mandatory_action"]); rpanel.locator("#settings-load").click()
        expect(rpanel.locator("#settings-submit")).to_be_enabled()
        rpanel.locator("input[name=independent][value='independent.required']").check()
        rpanel.locator("input[name=threshold_amount]").fill("1"); rpanel.locator("input[name=currency]").fill("XTS")
        rpanel.locator("input[name=reviewer_role_keys]").fill("fixture.reviewer"); rpanel.locator("input[name=expiry_minutes]").fill("5")
        rpanel.locator("input[name=qualification_age_minutes]").fill("5"); rpanel.locator("input[name=required_reviewer_count]").fill("1")
        rpanel.locator("#settings-submit").click()
        expect(rpanel.locator("#settings-result")).to_contain_text("was not completed")
        # No session: no live controls and no settings request is ever sent.
        anon = browser.new_page(viewport={"width": 390, "height": 900}); sent = []
        anon.on("request", lambda r: sent.append(r.url) if "/approval-settings/" in r.url else None)
        anon.goto(origin + "/?console")
        expect(anon.locator("#settings-load")).to_be_hidden(); expect(anon.locator("#settings-workspace")).to_be_hidden()
        assert sent == [], sent
        browser.close()
    print(json.dumps({"settings_live_browser": "pass"}))
finally:
    try:
        server.stdin.close()
    except Exception:
        pass
    server.wait(timeout=20)
