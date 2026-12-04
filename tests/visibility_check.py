"""Deterministically interrupt the first unsigned access check in real Chromium."""
import time
from playwright.sync_api import expect


def check_initial_visibility(page, url):
    """Hold the first real HTTP request; restore visibility before releasing it.

    Browser visibility is simulated (not an OS tab switch) to control ordering.
    The actual shipped shell and subsequent HTTP response remain under test.
    """
    endpoint = '**/api/v1/session'
    pending = []
    count = 0
    page.add_init_script("""Object.defineProperty(document, 'hidden', {
      configurable: true, get: () => Boolean(window.__fixtureHidden)
    });""")

    def delay_first(route):
        nonlocal count
        count += 1
        if count == 1:
            assert 'authorization' not in route.request.headers
            pending.append(route)
        else:
            route.fallback()

    page.route(endpoint, delay_first)
    try:
        page.goto(url, wait_until='commit')
        deadline = time.monotonic() + 6
        while not pending:
            if time.monotonic() > deadline:
                raise AssertionError('initial unsigned access request never arrived')
            page.wait_for_timeout(20)
        expect(page.locator('#state')).to_have_text('Checking access…')
        page.evaluate("""() => {
          window.__fixtureHidden = true;
          document.dispatchEvent(new Event('visibilitychange'));
          window.__fixtureHidden = false;
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        # Fresh request must finish while the invalidated initial one is held.
        expect(page.locator('#state')).to_have_text('No workspace available', timeout=6000)
        assert count == 2, 'visibility restore must issue exactly one fresh access check'
        expect(page.locator('#availability')).to_be_hidden()
        # Late failure from the old request may not replace the current result.
        with page.expect_response(lambda r: r.url.endswith('/api/v1/session') and r.status == 503):
            pending[0].fulfill(status=503, json={'code': 'unavailable'})
        pending.clear()
        page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        expect(page.locator('#state')).to_have_text('No workspace available')
        expect(page.locator('#availability')).to_be_hidden()
    finally:
        for route in pending:
            route.abort()
        page.unroute(endpoint, delay_first)
