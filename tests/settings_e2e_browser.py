"""CP07 browser half of the real-provider settings workflow (LOCAL CANDIDATE, unreviewed).
Chromium drives the shipped UI against the ACTUAL composed runtime (restricted DB role, real GoTrue). Every person signs in through the real
sign-in form; no token is minted or injected. REQUEST, INDEPENDENT REVIEW (two signed-in reviewers), REGISTRATION and PUBLICATION REQUEST are all done
here through the application by the qualified signed-in users (CR-B02-MC-CP07-B1B3-REMEDIATION-01 B3); the administrator side seeds only the disclosed
evidence receipt and Owner-ceremony genesis route, then verifies the stored chain."""
import json
import os
import threading
import time
from datetime import datetime, timedelta, timezone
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
                    page.goto(origin + "/?console")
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
                for name in ("threshold_amount", "currency", "reviewer_role_keys", "required_reviewer_count", "expiry_minutes", "qualification_age_minutes"):
                    expect(panel.locator(f"input[name={name}]")).to_have_value("")
                expect(panel.locator('input[value="independent.not_required"]')).to_be_disabled()  # mandatory review cannot be waived
                before = len(posts)
                panel.locator("#settings-submit").click()
                expect(panel.locator("#settings-errors li")).to_have_count(7)
                assert len(posts) == before  # invalid input sends nothing
                panel.locator("input[name=independent][value='independent.required']").check()
                panel.locator("input[name=threshold_amount]").fill("2500")
                panel.locator("input[name=currency]").fill("XTS")
                panel.locator("input[name=reviewer_role_keys]").fill("fixture.reviewer")
                panel.locator("input[name=expiry_minutes]").fill("45")
                panel.locator("input[name=qualification_age_minutes]").fill("12")
                panel.locator("input[name=required_reviewer_count]").fill("2")
                panel.locator("#settings-submit").click()
                expect(panel.locator("#settings-result")).to_contain_text("Proposal recorded")
                expect(panel.locator("#settings-state")).to_contain_text("Proposed")
                # Saved is not effective, in every language.
                for lang, text in (("BN", "কোনো সেটিংস কার্যকর নেই"), ("ENG_BNG", "কোনো Settings কার্যকর নেই"), ("EN", "No settings are effective")):
                    page.locator("#language").select_option(lang)
                    expect(panel.locator("#lifecycle-effective")).to_contain_text(text)
                evidence["proposed"] = True
                (directory / "proposed").touch()
                _wait(directory, "seeded", node)
                seed = json.loads((directory / "seed.json").read_text())
                sign_out(page)

                # ---- 2. outsider (a member without any settings grant): the server holds everything ----
                sign_in(page, "outsider")
                panel = page.locator("#approval-settings")
                panel.locator("#settings-workspace").select_option(index=0)
                panel.locator("input[name=action_key]").fill(ACTION)
                panel.locator("#settings-load").click()
                expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                expect(panel.locator("#settings-state")).not_to_contain_text("Proposed")
                evidence["outsider_held"] = True
                sign_out(page)

                def iso(moment):
                    return moment.replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")

                def review_until():
                    return iso(datetime.now(timezone.utc) + timedelta(hours=1))

                def fill(form, **values):
                    for name, value in values.items():
                        form.locator(f"input[name={name}]").fill(value)

                def vote_as(who, request_id, last):
                    """A signed-in reviewer approves the request. Only the vote that completes the STORED quorum yields an approval reference."""
                    sign_in(page, who)
                    panel = load(page)
                    form = page.locator("#lifecycle-form")
                    fill(form, request_id=request_id, reason=f"e2e independent review by {who}", approval_id="")
                    page.locator("#lifecycle-approve").click()
                    expect(panel.locator("#settings-result")).to_contain_text("review is recorded")
                    approval = form.locator("input[name=approval_id]").input_value()
                    if last:
                        assert len(approval) == 36
                    else:
                        assert approval == ""  # one of two required reviewers does not approve the request
                        page.locator("#lifecycle-approve").click()  # a reviewer cannot vote twice
                        expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                    sign_out(page)
                    return approval

                # ---- 3. requester: opens the registration review request (request authority only); cannot review it ----
                sign_in(page, "requester")
                panel = load(page)
                expect(panel.locator("#settings-state")).to_contain_text("Proposed")
                form = page.locator("#lifecycle-form")
                # M041: the form has no quorum input; the database derives the stage quorum (2) from the policy.
                expect(form.locator("input[name=quorum]")).to_have_count(0)
                fill(form, review_until="not-a-date")
                page.locator("#lifecycle-request-register").click()  # an invalid review window is refused
                expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                expect(form.locator("input[name=request_id]")).to_have_value("")
                fill(form, review_until=review_until())
                page.locator("#lifecycle-request-register").click()
                expect(panel.locator("#settings-result")).to_contain_text("Review requested")
                registration_request = form.locator("input[name=request_id]").input_value()
                assert len(registration_request) == 36
                fill(form, reason="e2e self review")
                page.locator("#lifecycle-approve").click()  # the requester cannot review their own request
                expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                (directory / "request.json").write_text(json.dumps({"request_id": registration_request}))
                (directory / "requested").touch()
                evidence["registration_requested"] = True
                sign_out(page)

                # ---- 4. two independent signed-in reviewers: the request is approved only when the stored quorum is complete ----
                vote_as("rev1", registration_request, last=False)
                registration_approval = vote_as("rev2", registration_request, last=True)
                evidence["registration_approved_by_reviewers"] = True

                # ---- 5. requester registers the approved definition, then asks for the publication review (start and expiry are part of what is reviewed) ----
                sign_in(page, "requester")
                panel = load(page)
                form = page.locator("#lifecycle-form")
                fill(form, approval_id=registration_approval, version_key=seed["version_key"], schema_version=seed["schema_version"], artifact_id=seed["artifact_id"])
                page.locator("#lifecycle-register").click()
                expect(panel.locator("#settings-result")).to_contain_text("Registered")
                rule_definition = form.locator("input[name=rule_definition_id]").input_value()
                assert len(rule_definition) == 36
                page.locator("#lifecycle-register").click()  # registering the same approval twice is refused
                expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                start = datetime.now(timezone.utc) + timedelta(seconds=60)
                effective_from = iso(start + timedelta(seconds=1) if start.microsecond else start)
                fill(form, proof_id=seed["proof_id"], effective_from=effective_from, effective_to="", review_until=review_until(), request_id="")
                page.locator("#lifecycle-request-publish").click()
                expect(panel.locator("#settings-result")).to_contain_text("Review requested")
                publication_request = form.locator("input[name=request_id]").input_value()
                assert len(publication_request) == 36 and publication_request != registration_request
                evidence["definition_registered"] = True
                sign_out(page)
                vote_as("rev1", publication_request, last=False)
                publication_approval = vote_as("rev2", publication_request, last=True)
                assert publication_approval != registration_approval
                evidence["publication_approved_by_reviewers"] = True
                review = {"approval_id": publication_approval, "rule_definition_id": rule_definition, "proof_id": seed["proof_id"],
                          "effective_from": effective_from, "schema_version": seed["schema_version"]}

                # ---- 6. publisher: publishes the independently reviewed proposal; cannot adopt it ----
                sign_in(page, "publisher")
                panel = load(page)
                expect(panel.locator("#settings-state")).to_contain_text("Proposed")
                form = page.locator("#lifecycle-form")
                for name in ("approval_id", "rule_definition_id", "proof_id", "effective_from", "schema_version"):
                    form.locator(f"input[name={name}]").fill(review[name])
                # An approval reference of the wrong request (the registration review) is refused by the database; nothing is published.
                form.locator("input[name=approval_id]").fill(registration_approval)
                page.locator("#lifecycle-publish").click()
                expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                expect(form.locator("input[name=publication_id]")).to_have_value("")
                form.locator("input[name=approval_id]").fill(review["approval_id"])
                # A different start than the one the reviewers approved is refused too.
                form.locator("input[name=effective_from]").fill(iso(start + timedelta(seconds=300)))
                page.locator("#lifecycle-publish").click()
                expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                expect(form.locator("input[name=publication_id]")).to_have_value("")
                form.locator("input[name=effective_from]").fill(review["effective_from"])
                page.locator("#lifecycle-publish").click()
                expect(panel.locator("#settings-result")).to_contain_text("Published")
                publication = form.locator("input[name=publication_id]").input_value()
                assert len(publication) == 36
                expect(page.locator("#lifecycle-effective")).to_contain_text("No settings are effective")
                page.locator("#lifecycle-adopt").click()  # the publisher holds no adoption authority
                expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                expect(page.locator("#lifecycle-effective")).to_contain_text("No settings are effective")
                evidence["published_not_effective"] = True
                sign_out(page)
                # Adoption needs the publication's effective_from (UTC) to be in the past on the database clock.
                start = datetime.strptime(review["effective_from"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
                time.sleep(max(0, (start - datetime.now(timezone.utc)).total_seconds() + 1.5))

                # ---- 7. adopter: qualified adoption makes it effective ----
                sign_in(page, "adopter")
                panel = load(page)
                expect(panel.locator("#settings-state")).to_contain_text("Proposed")
                form = page.locator("#lifecycle-form")
                form.locator("input[name=publication_id]").fill(publication)
                page.locator("#lifecycle-publish").click()  # adopter cannot publish
                expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                page.locator("#lifecycle-adopt").click()
                expect(panel.locator("#settings-result")).to_contain_text("Adopted")
                expect(panel.locator("#settings-state")).to_contain_text("Effective")
                expect(page.locator("#lifecycle-effective")).to_contain_text("Effective now: v1 · XTS 2500")
                for lang, state, effective in (("BN", "কার্যকর: স্বাধীন", "এখন কার্যকর: ভার্সন 1 · XTS 2500"), ("ENG_BNG", "কার্যকর: Independent Review", "এখন কার্যকর: Version 1 · XTS 2500"), ("EN", "Effective: published", "Effective now: v1 · XTS 2500")):
                    page.locator("#language").select_option(lang)
                    expect(panel.locator("#settings-state")).to_contain_text(state)
                    expect(page.locator("#lifecycle-effective")).to_contain_text(effective)
                evidence["adopted_effective"] = True
                (directory / "adopted").touch()
                _wait(directory, "adopted-ok", node)
                sign_out(page)

                # ---- 8. revoker: suspend needs a reason; suspension is reversible; revocation is final; history is kept ----
                sign_in(page, "revoker")
                panel = load(page)
                expect(page.locator("#lifecycle-effective")).to_contain_text("Effective now: v1 · XTS 2500")
                form = page.locator("#lifecycle-form")
                form.locator("input[name=reason]").fill("")  # the shared reason field still holds an earlier reviewer's text
                page.locator("#lifecycle-suspend").click()  # empty reason refused
                expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                expect(page.locator("#lifecycle-effective")).to_contain_text("Effective now")
                form.locator("input[name=reason]").fill("e2e suspension")
                page.locator("#lifecycle-suspend").click()
                expect(panel.locator("#settings-result")).to_contain_text("no longer govern")
                expect(page.locator("#lifecycle-effective")).to_contain_text("No settings are effective")
                page.locator("#lifecycle-suspend").click()  # already suspended: refused
                expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                page.locator("#lifecycle-resume").click()
                expect(page.locator("#lifecycle-effective")).to_contain_text("Effective now: v1 · XTS 2500")
                # A resumption is reported as governing again, never as "no longer govern".
                expect(panel.locator("#settings-result")).to_contain_text("effective again")
                form.locator("input[name=reason]").fill("e2e revocation")
                page.locator("#lifecycle-revoke").click()
                expect(page.locator("#lifecycle-effective")).to_contain_text("No settings are effective")
                page.locator("#lifecycle-resume").click()  # a revoked version is never revived
                expect(panel.locator("#settings-result")).to_contain_text("was not completed")
                expect(page.locator("#lifecycle-effective")).to_contain_text("No settings are effective")
                expect(page.locator("#lifecycle-events li")).to_have_count(3)
                for lang, text, kinds in (("BN", "লাইফসাইকেলের ঘটনা", ("সাসপেন্ড করা হয়েছে", "আবার চালু করা হয়েছে", "বাতিল করা হয়েছে")),
                                         ("ENG_BNG", "Lifecycle Events", ("Suspend করা হয়েছে", "Resume করা হয়েছে", "Revoke করা হয়েছে")),
                                         ("EN", "Lifecycle events", ("Suspended", "Resumed", "Revoked"))):
                    page.locator("#language").select_option(lang)
                    expect(page.get_by_role("heading", name=text)).to_be_visible()
                    # Event kinds are localized; the person's own reasons are shown unchanged in every language.
                    for n, kind in enumerate(kinds):
                        expect(page.locator("#lifecycle-events li").nth(n)).to_contain_text(kind)
                    expect(page.locator("#lifecycle-events li").nth(0)).to_contain_text("e2e suspension")
                assert [page.locator("#lifecycle-events li").nth(n).get_attribute("data-kind") for n in range(3)] == ["SUSPEND", "RESUME", "REVOKE"]
                evidence["lifecycle"] = ["SUSPEND", "RESUME", "REVOKE"]
                # Nothing is persisted in the browser; layout holds at three widths.
                # The only query is the console's own test switch (S1 #152); nothing else is kept in the address.
                assert page.evaluate("document.cookie === '' && location.search === '?console' && !location.hash")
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
