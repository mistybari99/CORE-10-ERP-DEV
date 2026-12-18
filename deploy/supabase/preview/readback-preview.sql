-- CORE 10 Protected DEV preview: READ-ONLY readback before and after the rendered bootstrap-owner.sql (control ruling H-13.5, Lead G-15.1).
-- Writes nothing: the whole unit runs in a READ ONLY transaction that is rolled back; run it with deploy/supabase/readonly-query.mjs, which
-- refuses any unit not wrapped that way and prints the rows as JSON lines. It returns no ids, no emails, no email domains, no names, no
-- subjects. The DO block only sets a transaction-local setting (allowed in a read-only transaction) so that a refused pg_control_system()
-- is reported as "no" instead of aborting the readback.
-- Result 1: one summary row of counts and booleans.
-- Result 2: one row per provider sign-in (auth.users), oldest first: the sha256 hex of its id as text (the digest the bootstrap is rendered
-- with; a v4 UUID cannot be recovered from it), is_anonymous, the email domain class ('reserved' for a domain ending in .test, .example,
-- .invalid or .localhost, or equal to or under example.com / example.net / example.org; 'other' for any other domain; 'none' with no email),
-- whether an ACTIVE principal holds it, its count of current memberships, and the UTC day only of last_sign_in_at and created_at.
-- Provider columns are read through to_jsonb, so a provider schema without one of them reads it as null.
BEGIN READ ONLY;
DO $probe$
BEGIN
    BEGIN
        PERFORM 1 FROM pg_control_system();
        PERFORM set_config('core10.readback.pg_control_system', 'yes', true);
    EXCEPTION WHEN OTHERS THEN
        PERFORM set_config('core10.readback.pg_control_system', 'no', true);
    END;
END $probe$;
SELECT (SELECT count(*) FROM auth.users)                                                                  AS auth_users,
       (SELECT count(*) FROM iam.principal p WHERE p.state='ACTIVE'
           AND EXISTS (SELECT FROM auth.users u WHERE u.id::text=p.auth_subject))                          AS active_principals_of_auth_users,
       EXISTS (SELECT FROM iam.subject_trust_key)                                                          AS subject_key_pinned,
       (SELECT count(*) FROM sas.plan_version)                                                             AS plan_versions,
       (SELECT count(*) FROM pro.profile_version v WHERE v.state='READY')                                  AS ready_profiles,
       foundation.live_synthetic_marker() IS NOT NULL                                                      AS armed,
       current_setting('core10.readback.pg_control_system') = 'yes'                                        AS pg_control_system_callable,
       (SELECT max(sequence) FROM foundation.migration)                                                    AS ledger_max;
SELECT encode(sha256(convert_to(u.id::text,'UTF8')),'hex')                                                AS subject_sha256,
       coalesce((x.j->>'is_anonymous')::boolean, false)                                                    AS is_anonymous,
       CASE WHEN nullif(x.j->>'email','') IS NULL THEN 'none'
            WHEN lower(substring(x.j->>'email' from '@([^@]*)$')) ~ '(^|\.)(test|example|invalid|localhost)$'
              OR lower(substring(x.j->>'email' from '@([^@]*)$')) ~ '(^|\.)example\.(com|net|org)$' THEN 'reserved'
            ELSE 'other' END                                                                               AS email_domain_class,
       EXISTS (SELECT FROM iam.principal p WHERE p.auth_subject=u.id::text AND p.state='ACTIVE')          AS has_active_principal,
       (SELECT count(*) FROM iam.principal p JOIN iam.membership m ON m.principal_id=p.id
         WHERE p.auth_subject=u.id::text AND m.state='ACTIVE' AND m.valid_from<=now() AND (m.valid_to IS NULL OR now()<m.valid_to)) AS current_memberships,
       to_char((x.j->>'last_sign_in_at')::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD')                    AS last_sign_in_day_utc,
       to_char((x.j->>'created_at')::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD')                         AS created_day_utc
  FROM auth.users u CROSS JOIN LATERAL (SELECT to_jsonb(u) AS j) x
 ORDER BY (x.j->>'created_at')::timestamptz NULLS LAST, 1;
ROLLBACK;
