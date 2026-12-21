# Preview live audit (Center H-21.14)

Owner yes E-124 (G-8.2 named yes). Workflow `.github/workflows/preview-live-audit.yml`, driver `tools/preview_live_audit.py`,
tests `tests/test_preview_live_audit.py`.

## What it does

- Runs after every successful run of "Protected DEV Worker deploy" (`workflow_run`), and when started by hand (`workflow_dispatch`).
  It runs only for a successful, dispatched run of the canonical branch `ccr-8b686ba2-vitt45` in this repository; the first step
  checks this again.
- Checks out the commit that was deployed: the deploy run's head commit, or for a manual start the canonical head read by API.
  It refuses any commit that is not on canonical. It never runs a pull request's code.
- Opens https://core10-erp-dev-owner-preview.mistybari99.workers.dev in Chromium (Playwright), signs in as the synthetic audit
  Owner, and walks every S_Screen_map screen (MENU, 135 asserted) at 390 and 1280 px in BN, ENG_BNG and EN.
- Per screen, language and width it measures:
  - the screen opens (its heading; no "not found");
  - the badge on the menu and on the page equals the state computed from the server's own catalog answer;
  - no "no permission" text for the Owner;
  - no command name, UUID, UTC time, ISO time or internal code in the visible text (the closed info box is not visible text);
  - "no data yet" in words, never a bare zero;
  - no sideways scroll;
  - every tap target at least 44 x 44 px.
- Once per run it also checks:
  - no write was attempted;
  - no read was refused for the Owner;
  - exactly one tenant workspace, marked synthetic;
  - the commit: the checked-out commit must equal the commit printed by the deploy job, and every static file the preview serves
    must equal that commit's `web/` file. The Worker itself reports no commit (see Gaps).
- It counts live, built-not-live and design-only screens.
- Output: `out/preview-audit/result.json` (summary first, then each check per screen per language/width), `summary.md`, and
  screenshots. All screens are captured in BN, plus any failing screen in the other languages. These are uploaded as the run artifact
  `preview-live-audit`. A short pass/fail table and the run link are posted as a comment on the one open issue titled
  `[preview-live-audit] results`; the workflow creates that issue once if it does not exist. Pin it once by hand.

## What it does not do

- It never submits a form or presses a command button. The only form it submits is the sign-in form. It moves between screens by
  address only.
- Every request is checked before it leaves the browser:
  - Allowed:
    - GET of the app's own files and routes;
    - POST only to:
      - the provider's password sign-in;
      - `/api/v1/workspace/catalog`;
      - the workspace ops that `src/workspace-console-route.ts` declares `kind: 'read'` (read from that file at run time);
      - `/api/v1/approval-settings/overview` and `/support-lifecycle`.
  - Everything else is stopped, and the audit fails with "write attempted".
- It never deploys, rolls back or dispatches anything. **A failed audit never rolls back.** It reports to Codex and the Owner;
  Codex fixes and releases through the existing protected workflows.
- It never prints, logs or stores the password or email:
  - no HAR, trace, video or browser state is recorded;
  - screenshots are taken only after sign-in, with the password field empty;
  - no token is written to the result.
- No spending: it runs on public-repository runners only.

## Setup for the Owner (once)

1. In the repository on GitHub, go to Settings → Environments → New environment and name it `preview-audit`.
2. In that environment, go to Deployment branches and tags → Selected branches and add `ccr-8b686ba2-vitt45`.
3. In Environment secrets, add `PREVIEW_AUDIT_EMAIL` and `PREVIEW_AUDIT_PASSWORD`. Generate the values and type them there only:
   never in chat, the Center, docs, logs or artifacts.

Without these two secrets the job stops with "preview-audit environment secrets missing" and does nothing else.

The audit Owner account is not created by this card. Whoever owns hosted provisioning creates it through the existing provisioning
path. Its limits:

- one synthetic account in the DEV project only;
- root member of the synthetic demo tenant only;
- no real data, no production, no other tenant.

## Gaps (known, not solved here)

- **Cloudflare Access.** The preview host sends anonymous requests to the Cloudflare Access login (the deploy workflow proves this
  on every deploy). The audit browser holds no Access credential. Until the Owner or control decides how the audit passes Access,
  the run stops with "the preview answered with the Cloudflare Access login" and fails. One way is an Access service token for this
  purpose, kept as two more `preview-audit` secrets; that would need the Owner's yes and a change to the driver.
- **No Worker commit endpoint.** The Worker does not report its commit. The audit uses two checks instead:
  - the "Deployed commit" line of the deploy job log;
  - a byte comparison of the served static files with the checked-out commit.

  A rollback, or a Worker version changed outside the workflow, is caught only when it changes a served static file. A rollback run
  makes the deployed commit "unknown", and the commit check fails.
- The workflow has not yet run on GitHub. Its gate step is tested against a fake GitHub API. The live walk is tested only offline,
  with `self-test`.

## Handover (paused 2026-12-21 under Owner H-21.24; next owner claude-mb after E2)
Not done yet: non-author review, the b01.yml wiring below, PR, exact-head CI, merge. No migration, so no db-apply.

b01.yml needs three things, in both the verify and rest copies of the step once the parallel parts (#339) are on canonical:
1. A comment line in the allow-list comment block:
   `# H-21.14 live preview audit (Owner yes E-124, G-8.2 named yes; card/h2114-preview-live-audit): the read-only workflow .github/workflows/preview-live-audit.yml (secrets only in the GitHub Environment preview-audit; no deploy or rollback path), its driver tools/preview_live_audit.py, its test tests/test_preview_live_audit.py and docs/PREVIEW_LIVE_AUDIT.md.`
2. These allow-list alternatives inside `grep -vxE '...'`:
   `\.github/workflows/preview-live-audit\.yml|tools/preview_live_audit\.py|tests/test_preview_live_audit\.py|docs/PREVIEW_LIVE_AUDIT\.md`
3. A step after "Install pinned development tools", in verify and copied whole into rest, with the matching step-name lists updated in deploy/release_tooling_test.py:
   `- name: Preview live audit self-test (Center H-21.14; workflow shape, driver checks, offline 135-screen walk; no network, no secret)`
   `  run: python3 -m unittest tests.test_preview_live_audit`
