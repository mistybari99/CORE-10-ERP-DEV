-- CORE 10 Protected DEV preview: ARMING unit TEMPLATE (control H-13.5, Owner 19:22; Owner yes DEMO-MARKER-ARM 2026-12-18 17:28, which is
-- for this arming unit only; migration 107 itself arms nothing). Plain SQL, NOT a migration (adds no ledger row). This file is the pinned
-- template; deploy/supabase/preview/render_preview.py renders the unit (`arm <commit40> <out>`) by replacing its ONE placeholder (in
-- c_commit below) with the dispatched commit, 40 lowercase hex. The unrendered template refuses itself.
-- Run by the hosted migration owner (`postgres`: NOSUPERUSER, CREATEROLE, BYPASSRLS, owner of the marker table) through the db-apply path
-- (deploy/supabase/apply-simple.mjs: one simple-query message = one implicit transaction). Any refusal raises and nothing is written.
-- Local rehearsal: tests/preview-bootstrap-postgres.mjs (case group A); tooling self-test: deploy/release_tooling_test.py PreviewTooling.
--
-- What it does: calls 107's foundation.arm_demo_environment(project ref, commit, valid_until) once, inside this one transaction, holding the
-- release unit lock pg_advisory_xact_lock(63010, 1) (the two-int form: 107 checks classid 63010, objid 1, objsubid 2). 107 creates the hosted
-- provisioner role if absent (NOLOGIN; the owner's creator membership is its one ADMIN row), inserts the singleton marker if absent and
-- appends the next binding epoch; afterwards foundation.live_synthetic_marker() is live and the 072 gate api.ui_require_demo_environment()
-- answers DEMO, so the console commands stop being HELD on this database.
--   - project ref: 'oveezwznpqmdehufupbf', the one in the db-apply workflow's PGUSER suffix (postgres.<ref>);
--   - commit: the dispatched commit (the workflow passes github.sha, already checked equal to the canonical head);
--   - valid_until: clock_timestamp() + 90 days - 5 minutes (107 refuses anything after now + 90 days; the margin keeps the arm-time check,
--     which reads the clock again, from failing on a slow transaction).
-- Fails closed when 107 is absent (PREVIEW_ARM_NEEDS_107: no arm function, no binding table, or no 107 ledger row), when the template is not
-- rendered (PREVIEW_ARM_NOT_RENDERED), when not read committed, and on every refusal of arm itself (the local 039 provisioner exists, the
-- caller is not the marker owner, the hosted provisioner shape is wrong, the marker belongs to another provisioner, the marker is not live
-- afterwards). The post-check then requires the marker live and the newest binding to carry exactly this commit and project ref and a
-- system identifier.
-- Control H-16.2 (while the seal and A1-A10 are deferred): arming REFUSES
--   - PREVIEW_ARM_NO_SYSTEM_IDENTIFIER when 107 reads a NULL system identifier (foundation.demo_system_identifier(): the caller, the marker
--     owner and c10_definer must all be able to execute pg_control_system()), so no binding ever rests on the role OID and valid_until alone
--     (107's Q2 fallback is never used by this unit);
--   - PREVIEW_ARM_UNEXPIRED_BINDING when an unexpired epoch already exists (any binding whose valid_until is still ahead): one dispatch gives
--     one 90-day binding, and a repeat neither extends it nor appends an epoch. A new arm is possible only once every binding has expired.
-- Nothing is ever updated or deleted (the binding table is append-only).
-- The read-back at the end returns only booleans, the epoch and the UTC day of valid_until: no id, digest, OID or system identifier (the
-- apply path does not print rows: read the state with readback-preview.sql through deploy/supabase/readonly-query.mjs). The migration owner
-- has no USAGE on schema api, so it reads foundation.live_synthetic_marker() and the binding table (it owns it; BYPASSRLS), never
-- api.demo_environment_status().
SELECT pg_advisory_xact_lock(63010, 1);
DO $arm$
DECLARE
    c_commit  constant text := '__DEPLOYMENT_COMMIT__';   -- render_preview.py replaces this ONE placeholder
    c_ref     constant text := 'oveezwznpqmdehufupbf';
    v_until   timestamptz;
    v_commit  text;
    v_ref     text;
    v_sysid   bigint;
BEGIN
    IF c_commit COLLATE "C" !~ '^[0-9a-f]{40}$' THEN
        RAISE EXCEPTION 'HELD: PREVIEW_ARM_NOT_RENDERED: render this template with render_preview.py; nothing written' USING ERRCODE='55000'; END IF;
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'HELD: PREVIEW_ARM_ISOLATION: arming requires read committed' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('foundation.arm_demo_environment(text,text,timestamptz)') IS NULL
       OR to_regclass('foundation.demo_environment_binding') IS NULL
       OR to_regclass('foundation.migration') IS NULL
       OR NOT EXISTS (SELECT FROM foundation.migration WHERE sequence=107 AND name='107_h21_demo_marker.sql') THEN
        RAISE EXCEPTION 'HELD: PREVIEW_ARM_NEEDS_107: migration 107 (hosted demo marker) is not applied here; nothing written' USING ERRCODE='55000'; END IF;
    -- H-16.2: no arm on the role OID and valid_until alone
    IF foundation.demo_system_identifier() IS NULL THEN
        RAISE EXCEPTION 'HELD: PREVIEW_ARM_NO_SYSTEM_IDENTIFIER: 107 reads no system identifier here; nothing written' USING ERRCODE='55000'; END IF;
    -- H-16.2: one dispatch, one 90-day binding; a repeat does not extend it
    IF EXISTS (SELECT FROM foundation.demo_environment_binding b WHERE b.valid_until > clock_timestamp()) THEN
        RAISE EXCEPTION 'HELD: PREVIEW_ARM_UNEXPIRED_BINDING: an unexpired demo binding exists; a repeat does not extend it; nothing written' USING ERRCODE='55000'; END IF;
    v_until := clock_timestamp() + interval '90 days' - interval '5 minutes';
    PERFORM foundation.arm_demo_environment(c_ref, c_commit, v_until);
    -- post-check: live, and the newest binding is this arm
    IF foundation.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: PREVIEW_ARM_POSTCHECK: the marker is not live after arming' USING ERRCODE='55000'; END IF;
    SELECT b.deployment_commit, b.project_ref_claim, b.system_identifier INTO v_commit, v_ref, v_sysid
      FROM foundation.demo_environment_binding b ORDER BY b.epoch DESC LIMIT 1;
    IF v_commit IS DISTINCT FROM c_commit OR v_ref IS DISTINCT FROM c_ref OR v_sysid IS NULL THEN
        RAISE EXCEPTION 'HELD: PREVIEW_ARM_POSTCHECK: the newest binding is not this arm' USING ERRCODE='55000'; END IF;
    PERFORM set_config('core10.preview.arm_commit', c_commit, true);
    RAISE NOTICE 'preview arm: marker live';
END $arm$;
-- Read-back (booleans, the epoch and a UTC day only)
SELECT foundation.live_synthetic_marker() IS NOT NULL                                     AS marker_live,
       b.epoch                                                                           AS epoch,
       to_char(b.valid_until AT TIME ZONE 'UTC', 'YYYY-MM-DD')                           AS valid_until_day_utc,
       b.deployment_commit = current_setting('core10.preview.arm_commit')                AS commit_matches,
       b.project_ref_claim = 'oveezwznpqmdehufupbf'                                      AS project_ref_matches,
       b.system_identifier IS NOT NULL                                                   AS system_identifier_stamped
  FROM foundation.demo_environment_binding b ORDER BY b.epoch DESC LIMIT 1;
