# CORE 10 · controlled development

Start here: read C10-OWNER-MASTER first (Google Sheet `1c706xJE0Dmhc0ZkotB50dwL-e8mr8wsbpdzrr19S8QQ`), then follow its Parts G, H, I and J.

The R02 foundation includes the local workspace shell, private relational contracts and B02 identity checks. See `governance/B01.json` for the Lead appointment and `governance/B02.json` for tested commits, source bindings and open obligations. The default local server starts with a locked workspace. The isolated sign-in fixture composes an issuer-bound provider and native principal lookup. A registered current session receives an authenticated identity with an empty workspace and action list.

## Run locally

Use Node 24.22.3, npm 11.19.1, Python 3.12 with Playwright 1.62.0, and Chromium (verified on 156.0.8078.79). Run `npm ci --ignore-scripts --no-audit --no-fund`, then `npm start`. The application binds to 127.0.0.1. Generate the standalone static and JavaScript distribution in an empty directory with `node tools/build.mjs <directory>`. Its manifest pins every emitted byte. Select বাংলা, Eng-Bng or English in the header. The shell checks session access on load. A failed check exposes a retry.

Use the local Docker socket for the integration suite. Preload these immutable free-tool images:

```sh
docker --host=unix:///var/run/docker.sock pull postgres@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7
docker --host=unix:///var/run/docker.sock pull supabase/gotrue@sha256:85c8323c05854ba911a8b2968c513e7e1b4cf7ebf75a30124ae923e7127cf01f
docker --host=unix:///var/run/docker.sock pull node@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
docker --host=unix:///var/run/docker.sock pull ghcr.io/gitleaks/gitleaks@sha256:b5918eb91b8d2473cec722f066abb4352e4ffdc4ec9f4283ec143aba9ec9ebc4
python3 tools/verify.py
```

The suite runs TypeScript checking, Node acceptance tests, a new PostgreSQL 17.12 cluster without a network interface or TCP listener, real Chromium and Gitleaks. The database harness provisions only synthetic rows, races inbox consumers, reapplies migrations, introduces checksum drift, and restores into another disposable database. It drops its container on exit. `tools/scan.py` scans the Git index by default. The full suite scans the exact current commit and verifies a synthetic detection control.

## Contracts and storage

`src/contract.ts` defines the v1 intake envelope, ordered canonical payload hashing and scope checks. The verified-session parameter is private to the server. The B02 identity path verifies the signed subject, current provider session and native principal. Business commands still require their own verified authority, approval and transactional writer.

`migrations/` stages primary/composite keys, foreign keys, indexes and forced row security. Structural tables have no public data access. `governance/storage-sources.json` maps each physical shape to its selected source and identifies optional links held closed until their prerequisites exist. The B01 outbox supports receipt/occurrence subjects bound to the same original synthetic intake. Additional event families require their own source and writer admission. The private receipt lookup checks tenant, actor, scope, action, key, contract, occurrence and payload digest. A lookup cannot authorize a domain command.

`tools/migrate.py` emits an atomic psql transaction. Each migration has a sequence, name and SHA-256. A database lock serializes concurrent migrations. Gaps, changed applied bytes and a newer unknown ledger abort the transaction. Before adding admissible paths in later packages, implement and test the relevant versioned constraints and domain-level invariants. Never use the harness to select a hosted database.

## Integration gate

Manual CI runs on a standard disposable Ubuntu 24.04 runner. Each CI review ref pins the exact product tree and workflow commit. The runner checks the repository and ref before executing the pinned toolchain. The canonical branch receives component changes through a separately reviewed and tested PR. The current merge, CI job and verified recovery evidence are recorded in `governance/B02.json`.
