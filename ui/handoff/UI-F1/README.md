# UI-F1 handoff: the composed runtime binds the caller's subject (040)

Owner instruction 2026-12-11: record UI-F1 and write the exact fix as a handoff patch; the Lead merges it together with the screens.
LOCAL CANDIDATE from the UI thread: no PR, merge, CI or hosted action. SYNTHETIC data only.

## Finding
Once a provider key is pinned in `iam.subject_trust_key` (needed for every writer), each api.* function refuses a subject that is not bound
to the current transaction (040 `api._require_verified_subject`, 048 `api._require_bound_subject`). `src/runtime.ts` composes
`createRestrictedRootQueries`, `createRestrictedLifecycle`, `createRestrictedSettingsStore` and `createRestrictedSettingsAuthority` without
binding, and `RootQueries` never receives the caller's token. Result: `/api/v1/session` answers 503 and the workspace list is empty for
every signed-in person. (The UI's live fixture, `ui/tests/ui-live-server.mjs`, works around it and says so.)

## Fix (`runtime-bind.patch`, `git apply` on ui/workspace or canonical 565850d)
- `src/subject-assertion.ts`: `bindSubjectIfRequired` binds the bearer in a savepoint; if the database has no pinned key (`api.bind_subject`
  refuses with DETAIL `not_configured`) it goes on unbound, exactly as today; with a pinned key the token must bind to exactly the verified
  subject, otherwise `restricted_unauthenticated`. No bearer: nothing is bound and the database itself refuses the unbound subject.
- `src/restricted-runtime-postgres.ts`: `RestrictedOptions.bindSubject` also accepts `'when_required'`; `createRestrictedRootQueries(sql, opts)`
  runs each read in its own transaction with the bearer bound first, and refuses (fail closed) a binding call that has no bearer.
- `src/root-scope-backend.ts`, `src/resolve-scope.ts`, `src/server.ts`: the caller's own `authorization` travels with
  `registered` / `membership` / `denialBasis`; a token the database refuses to bind is "not signed in" (200, authenticated false), not 503.
- `src/runtime.ts`: the four restricted pieces are composed with `{bindSubject:'when_required'}`.
- `tests/resolve-scope.test.mjs`: the recorded lookup now carries the bearer (one expectation line).

Nothing else changes: no migration, no grant, no route, no locale key.

## Proof (local PostgreSQL 17, pinned image; synthetic)
`runtime-bound-session.mjs` (F1-01..F1-04), run with `python3 ui/tests/run_pg.py ui/handoff/UI-F1/runtime-bound-session.mjs`:
- red on the tree without the patch: exit 1, `/api/v1/session` 503 for owner, member and outsider (F1-01, F1-02, F1-04 FAIL);
- green with the patch: exit 0, F1-01..F1-04 PASS (owner and member see their workspace, settings answer with their own refusal, an
  unpinned-key token is "not signed in" with status 200, an outsider sees only its own workspace);
- `tests/runtime-compose.mjs` (the unpinned compatibility stage) still passes with the patch;
- `npm test` with the patch: 121/121 pass; `tsc --noEmit` clean.

## After the merge
`ui/tests/ui-live-server.mjs` can drop its `boundQueries` workaround and use `createRestrictedRootQueries(w,{bindSubject:true})`.
The Lead may add `runtime-bound-session.mjs` to `tests/` and to `tests/postgres.py` (a shared file; not changed by the UI thread).
