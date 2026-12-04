"""CP07 browser half of the real-provider settings workflow (LOCAL CANDIDATE, unreviewed).
Chromium drives the shipped UI against the ACTUAL composed runtime (restricted DB role, real GoTrue). Every person signs in through the real
sign-in form; no token is minted or injected. Review is performed administrator-side by the node half between 'proposed' and 'reviewed'."""
import json
import os
import threading
import time
from http.server import ThreadingHTTPServer

from playwright.sync_api import sync_playwright, expect

from session_browser import make_relay

ACTION = "fixture.e2e.purchase"


def _wait(directory, name, node, seconds=60):
    deadline = time.monotonic() + seconds
    while not (directory / name).exists():
        if node.poll() is not None:
            raise RuntimeError("runtime half stopped before " + name)
        if time.monotonic() >= deadline:
            raise RuntimeError("timed out waiting for " + name)
        time.sleep(.05)


def exercise_settings_flow(directory, node, credentials):
    endpoint = directory / "shell.sock"
    deadline = time.monotonic() + 40
    while not endpoint.is_socket():
        if node.poll() is not None:
            return False
        if time.monotonic() >= deadline:
            raise RuntimeError("settings fixture did not expose its private socket")
        time.sleep(.05)
    Relay = make_relay(directory, "/api/v1/approval-settings/")
    with ThreadingHTTPServer(("127.0.0.1", 0), Relay) as relay:
        relay.app_socket = "shell.sock"
        threading.Thread(target=relay.serve_forever, daemon=True).start()
        origin = f"http://127.0.0.1:{relay.server_port}"
        evidence = {}
        try:
            with sync_playwright() as engine:
                browser = engine.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"))
                posts = []

                def new_page(width=390):
                    page = browser.new_page(viewport={"width": width, "height": 900}, locale="en-US")
                    page.set_default_timeout(8000)
                    page.on("request", lambda r: posts.append(r.url) if r.method == "POST" and "/approval-settings/" in r.url else None)
                    page.goto(origin)
                    return page

                def sign_in(page, who):
                    expect(page.get_by_role("button", name="Sign in", exact=True)).to_be_visible()
                    page.get_by_label("Email").fill(credentials[who]["email"])
                    page.get_by_label("Password").fill(credentials[who]["password"])
                    page.get_by_role("button", name="Sign in", exact=True).click()
                    expect(page.get_by_role("status")).to_contain_text("Signed in")

                def sign_out(page):
                    page.get_by_role("button", name="Sign out").click()
                    expect(page.get_by_role("button", name="Sign in", exact=True)).to_be_visible()

                def load(page):
                    panel = page.locator("#approval-settings")
                    expect(panel.locator("#settings-workspace")).to_be_visible()
                    assert panel.locator("#settings-workspace option").count() == 1
                    panel.locator("#settings-workspace").select_option(index=0)
                    panel.locator("input[name=action_key]").fill(ACTION)
                    panel.locator("#settings-load").click()
                    expect(panel.locator("#settings-submit")).to_be_enabled()  # enabled only after the server answered every read
                    return panel

                page = new_page()
                # ---- 1. proposer: real sign-in, nothing prefilled, local validation first, proposal recorded server-side ----
                sign_in(page, "proposer")
                panel = load(page)
                expect(panel.locator("#settings-state")).to_contain_text("Setup required")
                for name in ("threshold_amount", "currency", "reviewer_role_keys", "expiry_minutes", "qualification_age_minutes"):
                    expect(panel.locator(f"input[name={name}]")).to_have_value("")
                expect(panel.locator('input[value="independent.not_required"]')).to_be_disabled()  # mandatory review cannot be waived
                before = len(posts)
                panel.locator("#settings-submit").click()
                expect(panel.locator("#settings-errors li")).to_have_count(6)
                assert len(posts) == before  # invalid input sends nothing
                panel.locator("input[name=independent][value='independent.required']").check()
                panel.locator("input[name=threshold_amount]").fill("2500")
                panel.locator("input[name=currency]").fill("XTS")
                panel.locator("input[name=reviewer_role_keys]").fill("fixture.reviewer")
                panel.locator("input[name=expiry_minutes]").fill("45")
                panel.locator("input[name=qualification_age_minutes]").fill("12")
                panel.locator("#settings-submit").click()
                expect(panel.locator("#settings-result")).to_contain_text("Proposal recorded")
                expect(panel.locator("#settings-state")).to_contain_text("Proposed")
                # Saved is not effective, in every language.
                for lang, text in (("bn", "কোনো সেটিংস কার্যকর নেই"), ("en-bn", "Kono settings karjokor nei"), ("en", "No settings are effective")):
                    page.locator("#language").select_option(lang)
                    expect(panel.locator("#lifecycle-effective")).to_contain_text(text)
                evidence["proposed"] = True
                (directory / "proposed").touch()
                _wait(directory, "reviewed", node)
                review = json.loads((directory / "review.json").read_text())
                sign_out(page)

                # ---- 2. outsider (a member without any settings grant): the server holds everything ----
                sign_in(page, "outsider")
                panel = page.locator("#approval-settings")
                panel.locator("#settings-workspace").select_option(index=0)
                panel.locator("input[name=action_key]").fill(ACTION)
                panel.locator("#settings-load").click()
                expect(panel.locator("#settings-result")).to_contain_text("on hold")
                expect(panel.locator("#settings-state")).not_to_contain_text("Proposed")
                evidence["outsider_held"] = True
                sign_out(page)

                # ---- 3. publisher: publishes the independently reviewed proposal; cannot adopt it ----
                sign_in(page, "publisher")
                panel = load(page)
                expect(panel.locator("#settings-state")).to_contain_text("Proposed")
                form = page.locator("#lifecycle-form")
                for name in ("approval_id", "rule_definition_id", "proof_id", "effective_from", "schema_version"):
                    form.locator(f"input[name={name}]").fill(review[name])
                # A tampered approval reference is refused by the database; nothing is published.
                form.locator("input[name=approval_id]").fill(review["rule_definition_id"])
                page.locator("#lifecycle-publish").click()
                expect(panel.locator("#settings-result")).to_contain_text("on hold")
                expect(form.locator("input[name=publication_id]")).to_have_value("")
                form.locator("input[name=approval_id]").fill(review["approval_id"])
                page.locator("#lifecycle-publish").click()
                expect(panel.locator("#settings-result")).to_contain_text("Published")
                publication = form.locator("input[name=publication_id]").input_value()
                assert len(publication) == 36
                expect(page.locator("#lifecycle-effective")).to_contain_text("No settings are effective")
                page.locator("#lifecycle-adopt").click()  # the publisher holds no adoption authority
                expect(panel.locator("#settings-result")).to_contain_text("on hold")
                expect(page.locator("#lifecycle-effective")).to_contain_text("No settings are effective")
                evidence["published_not_effective"] = True
                sign_out(page)
                # Adoption needs the publication's effective_from (UTC) to be in the past on the database clock.
                from datetime import datetime, timezone
                start = datetime.strptime(review["effective_from"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
                time.sleep(max(0, (start - datetime.now(timezone.utc)).total_seconds() + 1.5))

                # ---- 4. adopter: qualified adoption makes it effective ----
                sign_in(page, "adopter")
                panel = load(page)
                expect(panel.locator("#settings-state")).to_contain_text("Proposed")
                form = page.locator("#lifecycle-form")
                form.locator("input[name=publication_id]").fill(publication)
                page.locator("#lifecycle-publish").click()  # adopter cannot publish
                expect(panel.locator("#settings-result")).to_contain_text("on hold")
                page.locator("#lifecycle-adopt").click()
                expect(panel.locator("#settings-result")).to_contain_text("Adopted")
                expect(panel.locator("#settings-state")).to_contain_text("Effective")
                expect(page.locator("#lifecycle-effective")).to_contain_text("Effective now: v1 · XTS 2500")
                for lang, state, effective in (("bn", "কার্যকর: স্বাধীন", "এখন কার্যকর"), ("en-bn", "Kaaje lagano", "Ekhon karjokor"), ("en", "Effective: published", "Effective now")):
                    page.locator("#language").select_option(lang)
                    expect(panel.locator("#settings-state")).to_contain_text(state)
                    expect(page.locator("#lifecycle-effective")).to_contain_text(effective)
                evidence["adopted_effective"] = True
                (directory / "adopted").touch()
                _wait(directory, "adopted-ok", node)
                sign_out(page)

                # ---- 5. revoker: suspend needs a reason; suspension is reversible; revocation is final; history is kept ----
                sign_in(page, "revoker")
                panel = load(page)
                expect(page.locator("#lifecycle-effective")).to_contain_text("Effective now: v1 · XTS 2500")
                form = page.locator("#lifecycle-form")
                page.locator("#lifecycle-suspend").click()  # empty reason refused
                expect(panel.locator("#settings-result")).to_contain_text("on hold")
                expect(page.locator("#lifecycle-effective")).to_contain_text("Effective now")
                form.locator("input[name=reason]").fill("e2e suspension")
                page.locator("#lifecycle-suspend").click()
                expect(panel.locator("#settings-result")).to_contain_text("no longer govern")
                expect(page.locator("#lifecycle-effective")).to_contain_text("No settings are effective")
                page.locator("#lifecycle-suspend").click()  # already suspended: refused
                expect(panel.locator("#settings-result")).to_contain_text("on hold")
                page.locator("#lifecycle-resume").click()
                expect(page.locator("#lifecycle-effective")).to_contain_text("Effective now: v1 · XTS 2500")
                form.locator("input[name=reason]").fill("e2e revocation")
                page.locator("#lifecycle-revoke").click()
                expect(page.locator("#lifecycle-effective")).to_contain_text("No settings are effective")
                page.locator("#lifecycle-resume").click()  # a revoked version is never revived
                expect(panel.locator("#settings-result")).to_contain_text("on hold")
                expect(page.locator("#lifecycle-effective")).to_contain_text("No settings are effective")
                expect(page.locator("#lifecycle-events li")).to_have_count(3)
                for lang, text in (("bn", "জীবনচক্রের ঘটনা"), ("en-bn", "Jibonchokrer ghotona"), ("en", "Lifecycle events")):
                    page.locator("#language").select_option(lang)
                    expect(page.get_by_role("heading", name=text)).to_be_visible()
                evidence["lifecycle"] = ["SUSPEND", "RESUME", "REVOKE"]
                # Nothing is persisted in the browser; layout holds at three widths.
                assert page.evaluate("document.cookie === '' && !location.search && !location.hash")
                for width in (320, 390, 1280):
                    page.set_viewport_size({"width": width, "height": 900})
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
                sign_out(page)
                browser.close()
            evidence["posts"] = sorted({u.rsplit("/", 1)[-1] for u in posts})
        except Exception:
            if os.environ.get("C10_DEBUG"):
                import traceback; traceback.print_exc()
            raise RuntimeError("real-provider settings workflow browser check failed") from None
        finally:
            relay.shutdown()
            (directory / "done").touch()
    return evidence
