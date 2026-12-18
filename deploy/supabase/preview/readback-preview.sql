-- CORE 10 Protected DEV preview: READ-ONLY readback before and after deploy/supabase/preview/bootstrap-owner.sql (control ruling H-13.5).
-- Writes nothing: the whole unit runs in a READ ONLY transaction that is rolled back. It returns ONE row of counts and booleans only: no ids,
-- no names, no emails, no subjects. The DO block only sets a transaction-local setting (allowed in a read-only transaction) so that a refused
-- pg_control_system() is reported as "no" instead of aborting the readback.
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
ROLLBACK;
