"""Drive Chromium against real shell responses over the isolated fixture socket."""
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import socket
import threading
import time

from playwright.sync_api import sync_playwright, expect


def exercise_session_shell(directory, node):
    endpoint = directory / "shell.sock"
    deadline = time.monotonic() + 25
    while not endpoint.is_socket():
        if node.poll() is not None:
            return False
        if time.monotonic() >= deadline:
            raise RuntimeError("registered session fixture did not expose its private socket")
        time.sleep(.05)

    class PrivateConnection(HTTPConnection):
        def connect(self):
            self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            self.sock.settimeout(6)
            self.sock.connect(str(endpoint))

    class Relay(BaseHTTPRequestHandler):
        # No substitution of response data; the real application serves every
        # shell resource and the provider-verified session from its private socket.
        def do_GET(self):
            if self.path not in ("/", "/styles.css", "/shell.js", "/locales.json", "/api/v1/session"):
                self.send_error(404)
                return
            conn = PrivateConnection("localhost")
            try:
                conn.request("GET", self.path)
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

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Relay) as relay:
        thread = threading.Thread(target=relay.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as engine:
                browser = engine.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"))
                page = browser.new_page(viewport={"width": 390, "height": 740}, locale="en-US")
                with page.expect_response(lambda r: r.url.endswith("/api/v1/session")) as checked:
                    page.goto(f"http://127.0.0.1:{relay.server_port}")
                result = checked.value
                assert result.status == 200 and result.headers["cache-control"] == "no-store"
                assert result.json() == {"authenticated": True, "workspace": None, "admitted_actions": []}
                status = page.get_by_role("status")
                selector = page.get_by_role("combobox")
                for lang, title, empty in (("bn", "আপনি সাইন ইন করেছেন", "কোনো কর্মক্ষেত্র উপলব্ধ নেই"),
                                           ("en-bn", "Apni sign in korechhen", "kono workspace khola nei"),
                                           ("en", "Signed in", "No workspace is available")):
                    selector.select_option(lang)
                    expect(status).to_contain_text(title)
                    expect(status).to_contain_text(empty)
                assert page.evaluate("Object.keys(localStorage).every(k => k === 'core10.language') && document.cookie === ''")
                # A failed recheck clears the prior positive message. The retry
                # goes back to the live endpoint; it cannot reuse the old result.
                page.route("**/api/v1/session", lambda route: route.abort())
                page.get_by_role("button", name="Check again").click()
                expect(status).to_contain_text("Access check unavailable")
                expect(status).not_to_contain_text("Signed in")
                page.unroute("**/api/v1/session")
                page.get_by_role("button", name="Try again").click()
                expect(status).to_contain_text("Signed in")
                browser.close()
        finally:
            relay.shutdown()
            thread.join()
            (directory / "done").touch()
    return True
