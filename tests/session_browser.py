"""Drive Chromium against real shell responses over the isolated fixture socket."""
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import socket
import threading
import time

from playwright.sync_api import sync_playwright, expect
from visibility_check import check_initial_visibility


def make_relay(directory, app_post_prefix=None):
    """Relay handler between the host browser and the isolated app/provider sockets.
    Only the exact shell assets, the session probe and (optionally) POSTs under one fixed prefix reach the app."""
    class PrivateConnection(HTTPConnection):
        def connect(self):
            self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            self.sock.settimeout(6)
            self.sock.connect(str(directory / self.host))

    class Relay(BaseHTTPRequestHandler):
        # Relay bytes to either the shipped application or the real provider.
        # Never add an Authorization header; only the browser SDK supplies it.
        def forward(self):
            # "/?console" is shared on purpose: the app (card S1/S2) and the old console share one page, and the console
            # opens only in this hidden test mode, so the relay must admit both addresses (GET only, no writes).
            app_reads = {"/", "/?console", "/styles.css", "/shell.js", "/availability.js", "/approval-settings.js", "/provider-fetch.js", "/language.js",
                         "/auth-client.js", "/locales.json", "/api/v1/session", "/workspace.js", "/workspace-locales.json", "/app-main.js", "/app.css",
                         "/app-locales.json"}
            provider_posts = {"/auth/v1/token?grant_type=password", "/auth/v1/token?grant_type=refresh_token",
                              "/auth/v1/logout?scope=local"}
            app_post = app_post_prefix is not None and self.command == "POST" and self.path.startswith(app_post_prefix) and "?" not in self.path
            if not ((self.command == "GET" and self.path in app_reads) or
                    (self.command == "POST" and self.path in provider_posts) or app_post):
                self.send_error(404)
                return
            provider = self.path.startswith("/auth/v1/")
            path = self.path.removeprefix("/auth/v1") if provider else self.path
            conn = PrivateConnection("provider.sock" if provider else self.server.app_socket)
            try:
                headers = {k: self.headers[k] for k in ("Authorization", "Content-Type", "apikey", "X-Supabase-Api-Version")
                           if k in self.headers}
                body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                conn.request(self.command, path, body=body, headers=headers)
                response = conn.getresponse()
                body = response.read()
                self.send_response(response.status)
                for key in ("Content-Type", "Cache-Control", "Content-Security-Policy", "X-Content-Type-Options"):
                    if response.getheader(key):
                        self.send_header(key, response.getheader(key))
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            finally:
                conn.close()

        do_GET = forward
        do_POST = forward

        def log_message(self, *args):
            pass

    return Relay


def exercise_session_shell(directory, node, credentials):
    endpoint = directory / "shell.sock"
    deadline = time.monotonic() + 25
    while not endpoint.is_socket():
        if node.poll() is not None:
            return False
        if time.monotonic() >= deadline:
            raise RuntimeError("registered session fixture did not expose its private socket")
        time.sleep(.05)

    Relay = make_relay(directory)

    with ThreadingHTTPServer(("127.0.0.1", 0), Relay) as relay:
        relay.app_socket = "shell.sock"
        thread = threading.Thread(target=relay.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as engine:
                browser = engine.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"))
                page = browser.new_page(viewport={"width": 390, "height": 740}, locale="en-US")
                page.set_default_timeout(6000)
                check_initial_visibility(page, f"http://127.0.0.1:{relay.server_port}")
                status = page.get_by_role("status")
                expect(status).to_contain_text("No workspace available")
                expect(page.get_by_role("button", name="Sign in", exact=True)).to_be_visible()
                page.get_by_label("Email").fill(credentials["ordinary"]["email"])
                page.get_by_label("Password").fill("incorrect-synthetic-password")
                page.get_by_role("button", name="Sign in", exact=True).click()
                expect(status).to_contain_text("Sign-in failed")
                assert page.locator("input[name=password]").input_value() == ""
                page.get_by_label("Password").fill(credentials["ordinary"]["password"])
                with page.expect_response(lambda r: r.url.endswith("/api/v1/session")) as checked:
                    page.get_by_role("button", name="Sign in", exact=True).click()
                result = checked.value
                assert result.status == 200 and result.headers["cache-control"] == "no-store"
                assert result.json() == {"authenticated": True, "workspace": None, "admitted_actions": []}
                status = page.get_by_role("status")
                selector = page.get_by_role("combobox")
                for lang, title, empty in (("BN", "আপনি সাইন ইন করেছেন", "কোনো ওয়ার্কস্পেস নেই"),
                                           ("ENG_BNG", "আপনি Sign in করেছেন", "কোনো Workspace নেই"),
                                           ("EN", "Signed in", "No workspace is available")):
                    selector.select_option(lang)
                    expect(status).to_contain_text(title)
                    expect(status).to_contain_text(empty)
                page.reload()
                expect(status).to_contain_text("Signed in")
                assert page.locator("input[name=password]").input_value() == ""
                assert page.locator("input[name=email]").input_value() == ""
                assert page.evaluate("document.cookie === '' && !location.search && !location.hash")
                expect(page.get_by_label("Password")).not_to_be_visible()
                # A failed recheck clears the prior positive message. The retry
                # goes back to the live endpoint; it cannot reuse the old result.
                page.route("**/api/v1/session", lambda route: route.abort())
                page.get_by_role("button", name="Check again").click()
                expect(status).to_contain_text("Access check unavailable")
                expect(status).not_to_contain_text("Signed in")
                page.unroute("**/api/v1/session")
                page.get_by_role("button", name="Try again").click()
                expect(status).to_contain_text("Signed in")
                with page.expect_response(lambda r: r.url.endswith("/api/v1/session")) as ended:
                    page.get_by_role("button", name="Sign out").click()
                assert ended.value.json() == {"authenticated": False, "workspace": None, "admitted_actions": []}
                expect(status).to_contain_text("No workspace available")
                expect(page.get_by_role("button", name="Sign in", exact=True)).to_be_visible()
                relay.app_socket = "held.sock"
                restricted_page = browser.new_page()
                restricted_page.goto(f"http://127.0.0.1:{relay.server_port}")
                restricted_page.get_by_label("Email").fill(credentials["restricted"]["email"])
                restricted_page.get_by_label("Password").fill(credentials["restricted"]["password"])
                restricted_page.get_by_role("button", name="Sign in", exact=True).click()
                availability = restricted_page.locator("#availability")
                expect(availability).to_be_visible()
                # Switching language on the held view translates in place: no new access check is sent.
                held_checks = []
                restricted_page.on("request", lambda r: held_checks.append(r.url) if r.url.endswith("/api/v1/session") else None)
                for language, heading in (("BN", "প্ল্যাটফর্ম চালু করা আপাতত স্থগিত"),
                                          ("ENG_BNG", "Platform Activation আপাতত স্থগিত"),
                                          ("EN", "Platform activation on hold")):
                    restricted_page.get_by_role("combobox").select_option(language)
                    expect(restricted_page.locator("#availability-title")).to_have_text(heading)
                    assert availability.locator("button, a, form").count() == 0
                assert held_checks == [], held_checks
                (directory / "retire-scope").touch()
                deadline = time.monotonic() + 6
                while not (directory / "scope-retired").exists():
                    if time.monotonic() >= deadline:
                        raise RuntimeError("scope retirement timed out")
                    time.sleep(.05)
                with restricted_page.expect_response(lambda r: r.url.endswith("/api/v1/session")) as retired:
                    restricted_page.get_by_role("button", name="Check again").click()
                assert "availability" not in retired.value.json()
                expect(availability).to_be_hidden()
                browser.close()
        except Exception:
            if os.environ.get("C10_DEBUG"):
                import traceback; traceback.print_exc()
            # Never surface SDK traffic, form data, or browser action arguments.
            raise RuntimeError("ordinary browser provider sign-in, session or sign-out check failed") from None
        finally:
            relay.shutdown()
            thread.join()
            (directory / "done").touch()
    return True
