-- CORE 10 Protected DEV preview: READ-ONLY readback before and after bootstrap-owner.sql (control ruling H-13.5, Lead G-15.1; control
-- H-16.3). Writes nothing: the whole unit runs in a READ ONLY transaction that is rolled back; run it with deploy/supabase/readonly-query.mjs,
-- which refuses any unit not wrapped that way (or calling a known side-effect function) and prints the rows as JSON lines. Its output goes to
-- a public Actions log, so it prints COUNTS AND BOOLEANS ONLY (H-16.3): no ids, no emails, no email domains, no names, no digest of any id,
-- no per-sign-in row and no day of any sign-in.
-- ONE result: one summary row. The sign-in counts use the eligibility block below, shared verbatim with bootstrap-owner.sql: users_eligible
-- (not anonymous, an email domain that is not reserved, not deleted, not banned now) and the counts of the sign-ins that are not eligible
-- (anonymous, reserved domain, no email domain, deleted, banned now). The bootstrap selects THE SOLE ELIGIBLE sign-in, so it can pass only
-- when users_eligible is 1 (anyone who signs up with a non-reserved email makes it 2 and the bootstrap refuses: fail closed). The
-- sole_eligible_* fields describe that one sign-in only when users_eligible is exactly 1 (null otherwise), as booleans and counts:
-- sole_eligible_has_active_principal / sole_eligible_principal_not_active (a non-ACTIVE principal makes the bootstrap refuse);
-- sole_eligible_other_memberships (memberships not ended outside the demo preview tenant), sole_eligible_demo_memberships (current ACTIVE
-- memberships in it), sole_eligible_other_grants (authority grants outside the demo preview tenant, revoked or not, plus platform and support
-- grants), sole_eligible_approval_grants (grants of ReviewAction or TransitionRequest anywhere, revoked or not), sole_eligible_platform_grants
-- (sas.platform_authority_grant rows) and sole_eligible_support_grants (sas.support_grant rows): control H-16.13, the bootstrap's Q9 refusal
-- (PREVIEW_OWNER_HOLDS_OTHER_ACCESS) fires, on the first and on the second run, if and only if approval_grants, platform_grants or
-- support_grants is not 0; other_memberships and other_grants are counted for the operator only (left untouched by the bootstrap).
-- The newest 107 demo binding (null without 107 or without a binding), as counts and booleans: demo_binding_epoch, demo_binding_unexpired
-- (valid_until still ahead), demo_binding_days_left (whole days to valid_until, 0 once passed), demo_system_identifier_stamped, whether it
-- was armed from the commit this readback was rendered with (demo_commit_matches; render_preview.py readback <commit>: the dispatched commit;
-- the placeholder is in the binding query below) and whether it names this project (demo_project_ref_matches; the db-apply workflow's PGUSER
-- suffix). The binding is read through query_to_xml so that the readback also runs on a database without 107 (no DO block and no
-- set_config: readonly-query.mjs refuses both kinds of side effect).
-- pg_control_system_execute_privilege is whether the reading role holds EXECUTE on pg_control_system() (has_function_privilege; the function
-- is not called): whether the system identifier can be read by this role at all.
BEGIN READ ONLY;
SELECT (SELECT count(*) FROM auth.users)                                                                  AS auth_users,
       (SELECT count(*) FROM iam.principal p WHERE p.state='ACTIVE'
           AND EXISTS (SELECT FROM auth.users u WHERE u.id::text=p.auth_subject))                          AS active_principals_of_auth_users,
       EXISTS (SELECT FROM iam.subject_trust_key)                                                          AS subject_key_pinned,
       (SELECT count(*) FROM sas.plan_version)                                                             AS plan_versions,
       (SELECT count(*) FROM pro.profile_version v WHERE v.state='READY')                                  AS ready_profiles,
       (SELECT count(*) FROM sas.tenant t WHERE t.setup_key='demo-preview-owner')                          AS preview_tenants,
       foundation.live_synthetic_marker() IS NOT NULL                                                      AS armed,
       has_function_privilege(current_user, 'pg_catalog.pg_control_system()', 'EXECUTE')                   AS pg_control_system_execute_privilege,
       (SELECT max(sequence) FROM foundation.migration)                                                    AS ledger_max,
       c.users_eligible, c.users_anonymous, c.users_reserved_domain, c.users_no_email, c.users_deleted, c.users_banned,
       CASE WHEN c.users_eligible = 1 THEN c.e_has_active_principal END                                    AS sole_eligible_has_active_principal,
       CASE WHEN c.users_eligible = 1 THEN c.e_principal_not_active END                                    AS sole_eligible_principal_not_active,
       CASE WHEN c.users_eligible = 1 THEN c.e_other_memberships END                                       AS sole_eligible_other_memberships,
       CASE WHEN c.users_eligible = 1 THEN c.e_demo_memberships END                                        AS sole_eligible_demo_memberships,
       CASE WHEN c.users_eligible = 1 THEN c.e_other_grants END                                            AS sole_eligible_other_grants,
       CASE WHEN c.users_eligible = 1 THEN c.e_approval_grants END                                         AS sole_eligible_approval_grants,
       CASE WHEN c.users_eligible = 1 THEN c.e_platform_grants END                                         AS sole_eligible_platform_grants,
       CASE WHEN c.users_eligible = 1 THEN c.e_support_grants END                                          AS sole_eligible_support_grants,
       (xpath('/row/epoch/text()', d.b))[1]::text::int                                                     AS demo_binding_epoch,
       (xpath('/row/unexpired/text()', d.b))[1]::text::boolean                                             AS demo_binding_unexpired,
       (xpath('/row/days_left/text()', d.b))[1]::text::int                                                 AS demo_binding_days_left,
       (xpath('/row/sysid/text()', d.b))[1]::text::boolean                                                 AS demo_system_identifier_stamped,
       (xpath('/row/commit_matches/text()', d.b))[1]::text::boolean                                        AS demo_commit_matches,
       (xpath('/row/project_ref_matches/text()', d.b))[1]::text::boolean                                   AS demo_project_ref_matches
  FROM (SELECT count(*) FILTER (WHERE f.eligible)                                                         AS users_eligible,
               count(*) FILTER (WHERE e.anonymous)                                                        AS users_anonymous,
               count(*) FILTER (WHERE NOT e.anonymous AND e.domain_class = 'reserved')                    AS users_reserved_domain,
               count(*) FILTER (WHERE NOT e.anonymous AND e.domain_class = 'none')                        AS users_no_email,
               count(*) FILTER (WHERE e.deleted)                                                          AS users_deleted,
               count(*) FILTER (WHERE e.banned)                                                           AS users_banned,
               bool_or(EXISTS (SELECT FROM iam.principal p WHERE p.auth_subject=u.id::text AND p.state='ACTIVE')) FILTER (WHERE f.eligible) AS e_has_active_principal,
               bool_or(EXISTS (SELECT FROM iam.principal p WHERE p.auth_subject=u.id::text AND p.state<>'ACTIVE')) FILTER (WHERE f.eligible) AS e_principal_not_active,
               sum((SELECT count(*) FROM iam.principal p JOIN iam.membership m ON m.principal_id=p.id
                     WHERE p.auth_subject=u.id::text AND m.tenant_id NOT IN (SELECT t.id FROM sas.tenant t WHERE t.setup_key='demo-preview-owner') AND m.state<>'ENDED' AND (m.valid_to IS NULL OR now()<m.valid_to)))
                 FILTER (WHERE f.eligible)                                                                AS e_other_memberships,
               sum((SELECT count(*) FROM iam.principal p JOIN iam.membership m ON m.principal_id=p.id
                     WHERE p.auth_subject=u.id::text AND m.tenant_id IN (SELECT t.id FROM sas.tenant t WHERE t.setup_key='demo-preview-owner') AND m.state='ACTIVE' AND m.valid_from<=now() AND (m.valid_to IS NULL OR now()<m.valid_to)))
                 FILTER (WHERE f.eligible)                                                                AS e_demo_memberships,
               sum((SELECT count(*) FROM iam.principal p JOIN iam.membership m ON m.principal_id=p.id
                      JOIN iam.authority_grant g ON g.tenant_id=m.tenant_id AND g.membership_id=m.id
                     WHERE p.auth_subject=u.id::text AND g.tenant_id NOT IN (SELECT t.id FROM sas.tenant t WHERE t.setup_key='demo-preview-owner'))
                   + (SELECT count(*) FROM iam.principal p JOIN sas.platform_authority_grant g ON g.principal_id=p.id WHERE p.auth_subject=u.id::text)
                   + (SELECT count(*) FROM iam.principal p JOIN sas.support_grant g ON g.support_principal_id=p.id WHERE p.auth_subject=u.id::text))
                 FILTER (WHERE f.eligible)                                                                AS e_other_grants,
               sum((SELECT count(*) FROM iam.principal p JOIN iam.membership m ON m.principal_id=p.id
                      JOIN iam.authority_grant g ON g.tenant_id=m.tenant_id AND g.membership_id=m.id
                     WHERE p.auth_subject=u.id::text AND g.action_key IN ('ReviewAction','TransitionRequest')))
                 FILTER (WHERE f.eligible)                                                                AS e_approval_grants,
               sum((SELECT count(*) FROM iam.principal p JOIN sas.platform_authority_grant g ON g.principal_id=p.id WHERE p.auth_subject=u.id::text))
                 FILTER (WHERE f.eligible)                                                                AS e_platform_grants,
               sum((SELECT count(*) FROM iam.principal p JOIN sas.support_grant g ON g.support_principal_id=p.id WHERE p.auth_subject=u.id::text))
                 FILTER (WHERE f.eligible)                                                                AS e_support_grants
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
       'SELECT b.epoch, b.valid_until > now() AS unexpired, greatest(0, floor(extract(epoch FROM b.valid_until - now()) / 86400))::int AS days_left,
               b.system_identifier IS NOT NULL AS sysid,
               b.deployment_commit = ''__READBACK_COMMIT__'' AS commit_matches, b.project_ref_claim = ''oveezwznpqmdehufupbf'' AS project_ref_matches
          FROM (SELECT 1) one LEFT JOIN LATERAL (SELECT * FROM foundation.demo_environment_binding x ORDER BY x.epoch DESC LIMIT 1) b ON true',
       false, true, '') END AS b) d;
ROLLBACK;
