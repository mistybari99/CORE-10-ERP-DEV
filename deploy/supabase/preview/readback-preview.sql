-- CORE 10 Protected DEV preview: READ-ONLY readback before and after the rendered bootstrap-owner.sql (control ruling H-13.5, Lead G-15.1,
-- round 2). Writes nothing: the whole unit runs in a READ ONLY transaction that is rolled back; run it with deploy/supabase/readonly-query.mjs,
-- which refuses any unit not wrapped that way (or calling a known side-effect function) and prints the rows as JSON lines. Its output goes to
-- a public Actions log, so it returns no ids, no emails, no email domains, no names, no bare sha256 of an id, and no creation day.
-- Result 1: one summary row of counts and booleans, including the counts of the sign-ins that are NOT listed (anonymous, reserved domain, no
-- email domain, deleted, banned now), and the newest 107 demo binding (null without 107 or without a binding): its epoch, the UTC day of its
-- valid_until, whether a system identifier was stamped, whether it was armed from the commit this readback was rendered with (render_preview.py
-- readback <commit>: the dispatched commit; the placeholder is in the binding query below) and whether it names this project
-- (the db-apply workflow's PGUSER suffix). The binding is read through query_to_xml so that the readback also runs on a database without 107
-- (no DO block and no set_config: readonly-query.mjs refuses both kinds of side effect). pg_control_system_execute_privilege is whether the
-- reading role holds EXECUTE on pg_control_system() (has_function_privilege; the function is not called): whether the system identifier can
-- be read by this role at all.
-- Result 2: one row per ELIGIBLE provider sign-in (auth.users: not anonymous, an 'other' email domain, not deleted, not banned now; the
-- eligibility block below is shared verbatim with bootstrap-owner.sql), most recent sign-in first: its Owner pick (sha256 hex of
-- 'CORE10/preview-owner/v1/' and the id as text: the value the bootstrap is rendered with; a v4 UUID cannot be recovered from it), whether an
-- ACTIVE principal holds it, its count of current memberships, and the UTC day only of last_sign_in_at (the Owner recognises his own row by it).
BEGIN READ ONLY;
SELECT (SELECT count(*) FROM auth.users)                                                                  AS auth_users,
       (SELECT count(*) FROM iam.principal p WHERE p.state='ACTIVE'
           AND EXISTS (SELECT FROM auth.users u WHERE u.id::text=p.auth_subject))                          AS active_principals_of_auth_users,
       EXISTS (SELECT FROM iam.subject_trust_key)                                                          AS subject_key_pinned,
       (SELECT count(*) FROM sas.plan_version)                                                             AS plan_versions,
       (SELECT count(*) FROM pro.profile_version v WHERE v.state='READY')                                  AS ready_profiles,
       foundation.live_synthetic_marker() IS NOT NULL                                                      AS armed,
       has_function_privilege(current_user, 'pg_catalog.pg_control_system()', 'EXECUTE')                   AS pg_control_system_execute_privilege,
       (SELECT max(sequence) FROM foundation.migration)                                                    AS ledger_max,
       c.users_listed, c.users_anonymous, c.users_reserved_domain, c.users_no_email, c.users_deleted, c.users_banned,
       (xpath('/row/epoch/text()', d.b))[1]::text::int                                                     AS demo_binding_epoch,
       (xpath('/row/until_day/text()', d.b))[1]::text                                                      AS demo_valid_until_day_utc,
       (xpath('/row/sysid/text()', d.b))[1]::text::boolean                                                 AS demo_system_identifier_stamped,
       (xpath('/row/commit_matches/text()', d.b))[1]::text::boolean                                        AS demo_commit_matches,
       (xpath('/row/project_ref_matches/text()', d.b))[1]::text::boolean                                   AS demo_project_ref_matches
  FROM (SELECT count(*) FILTER (WHERE f.eligible)                                                         AS users_listed,
               count(*) FILTER (WHERE e.anonymous)                                                        AS users_anonymous,
               count(*) FILTER (WHERE NOT e.anonymous AND e.domain_class = 'reserved')                    AS users_reserved_domain,
               count(*) FILTER (WHERE NOT e.anonymous AND e.domain_class = 'none')                        AS users_no_email,
               count(*) FILTER (WHERE e.deleted)                                                          AS users_deleted,
               count(*) FILTER (WHERE e.banned)                                                           AS users_banned
          FROM auth.users u
-- >>> preview owner eligibility (ONE definition, verbatim in bootstrap-owner.sql and readback-preview.sql; deploy/release_tooling_test.py
-- checks they are identical). Provider columns are read through to_jsonb, so a provider schema without one of them reads it as null (the
-- bootstrap refuses such a schema before this block: PREVIEW_PROVIDER_COLUMNS_MISSING).
-- pick: the Owner pick digest, sha256 of the fixed prefix 'CORE10/preview-owner/v1/' and the user id as text (never the bare sha256(id));
-- domain: the lower-cased text after the last '@', trailing dots stripped; NULL without an email, without an '@' or when empty;
-- domain_class: 'none' without a domain, 'reserved' for a domain ending in .test, .example, .invalid or .localhost or equal to or under
-- example.com / example.net / example.org, else 'other'; eligible: not anonymous, an 'other' domain, not deleted, not banned now.
CROSS JOIN LATERAL (SELECT to_jsonb(u) AS j) x
CROSS JOIN LATERAL (SELECT nullif(regexp_replace(lower(substring(x.j->>'email' from '@([^@]*)$')), '\.+$', ''), '') AS domain) dm
CROSS JOIN LATERAL (SELECT encode(sha256(convert_to('CORE10/preview-owner/v1/'||u.id::text,'UTF8')),'hex') AS pick,
       coalesce((x.j->>'is_anonymous')::boolean, false) AS anonymous,
       CASE WHEN dm.domain IS NULL THEN 'none'
            WHEN dm.domain ~ '(^|\.)(test|example|invalid|localhost)$' OR dm.domain ~ '(^|\.)example\.(com|net|org)$' THEN 'reserved'
            ELSE 'other' END AS domain_class,
       nullif(x.j->>'deleted_at','') IS NOT NULL AS deleted,
       coalesce(nullif(x.j->>'banned_until','')::timestamptz > now(), false) AS banned) e
CROSS JOIN LATERAL (SELECT NOT e.anonymous AND e.domain_class = 'other' AND NOT e.deleted AND NOT e.banned AS eligible) f
-- <<< preview owner eligibility
       ) c
 CROSS JOIN LATERAL (SELECT CASE WHEN to_regclass('foundation.demo_environment_binding') IS NOT NULL THEN query_to_xml(
       'SELECT b.epoch, to_char(b.valid_until AT TIME ZONE ''UTC'', ''YYYY-MM-DD'') AS until_day, b.system_identifier IS NOT NULL AS sysid,
               b.deployment_commit = ''__READBACK_COMMIT__'' AS commit_matches, b.project_ref_claim = ''oveezwznpqmdehufupbf'' AS project_ref_matches
          FROM (SELECT 1) one LEFT JOIN LATERAL (SELECT * FROM foundation.demo_environment_binding x ORDER BY x.epoch DESC LIMIT 1) b ON true',
       false, true, '') END AS b) d;
SELECT e.pick                                                                                              AS owner_subject_sha256,
       EXISTS (SELECT FROM iam.principal p WHERE p.auth_subject=u.id::text AND p.state='ACTIVE')          AS has_active_principal,
       (SELECT count(*) FROM iam.principal p JOIN iam.membership m ON m.principal_id=p.id
         WHERE p.auth_subject=u.id::text AND m.state='ACTIVE' AND m.valid_from<=now() AND (m.valid_to IS NULL OR now()<m.valid_to)) AS current_memberships,
       to_char((x.j->>'last_sign_in_at')::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD')                    AS last_sign_in_day_utc
  FROM auth.users u
-- >>> preview owner eligibility (ONE definition, verbatim in bootstrap-owner.sql and readback-preview.sql; deploy/release_tooling_test.py
-- checks they are identical). Provider columns are read through to_jsonb, so a provider schema without one of them reads it as null (the
-- bootstrap refuses such a schema before this block: PREVIEW_PROVIDER_COLUMNS_MISSING).
-- pick: the Owner pick digest, sha256 of the fixed prefix 'CORE10/preview-owner/v1/' and the user id as text (never the bare sha256(id));
-- domain: the lower-cased text after the last '@', trailing dots stripped; NULL without an email, without an '@' or when empty;
-- domain_class: 'none' without a domain, 'reserved' for a domain ending in .test, .example, .invalid or .localhost or equal to or under
-- example.com / example.net / example.org, else 'other'; eligible: not anonymous, an 'other' domain, not deleted, not banned now.
CROSS JOIN LATERAL (SELECT to_jsonb(u) AS j) x
CROSS JOIN LATERAL (SELECT nullif(regexp_replace(lower(substring(x.j->>'email' from '@([^@]*)$')), '\.+$', ''), '') AS domain) dm
CROSS JOIN LATERAL (SELECT encode(sha256(convert_to('CORE10/preview-owner/v1/'||u.id::text,'UTF8')),'hex') AS pick,
       coalesce((x.j->>'is_anonymous')::boolean, false) AS anonymous,
       CASE WHEN dm.domain IS NULL THEN 'none'
            WHEN dm.domain ~ '(^|\.)(test|example|invalid|localhost)$' OR dm.domain ~ '(^|\.)example\.(com|net|org)$' THEN 'reserved'
            ELSE 'other' END AS domain_class,
       nullif(x.j->>'deleted_at','') IS NOT NULL AS deleted,
       coalesce(nullif(x.j->>'banned_until','')::timestamptz > now(), false) AS banned) e
CROSS JOIN LATERAL (SELECT NOT e.anonymous AND e.domain_class = 'other' AND NOT e.deleted AND NOT e.banned AS eligible) f
-- <<< preview owner eligibility
 WHERE f.eligible
 ORDER BY (x.j->>'last_sign_in_at')::timestamptz DESC NULLS LAST, 1;
ROLLBACK;
