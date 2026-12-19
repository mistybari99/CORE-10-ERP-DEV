-- CORE 10 Protected DEV preview: Owner bootstrap unit (control ruling H-13.5, Owner 19:22; Lead G-15.1; control H-16.1/H-16.3). Plain SQL, NOT
-- a migration (adds no ledger row). This file is the pinned unit itself: it has NO placeholder and takes NO input (H-16.3: the Owner is not
-- picked from a printed list); deploy/supabase/preview/render_preview.py bootstrap only copies it, verified (no placeholder, no psql
-- meta-command), and prints its sha256 and size.
-- Run ONCE by the hosted migration owner (`postgres`: NOSUPERUSER, CREATEROLE, BYPASSRLS, owner of the CORE 10 schemas) through the existing
-- db-apply path (deploy/supabase/apply-simple.mjs: one simple-query message = one implicit transaction). Any refusal raises and nothing is written.
-- Local rehearsal: tests/preview-bootstrap-postgres.mjs; tooling self-test: deploy/release_tooling_test.py PreviewTooling.
--
-- What it does: gives the Owner's EXISTING sign-in a demo workspace and the owner role in it, so he can use the screens and commands already
-- built. It writes ONLY trust and identity rows (H-16.1), as the local UI tests do (tests/lib-settings-flow.mjs world()):
--   - iam.principal        0 or 1 row: the Owner's ACTIVE principal, only if none exists yet for his provider subject (identity row);
--   - sas.tenant           1 row: 'DEMO preview workspace (synthetic)', setup_key 'demo-preview-owner', RESERVED -> ACTIVE;
--   - iam.scope_registry   1 row: the TENANT root scope;
--   - iam.membership       1 row: the Owner's ACTIVE membership at that root;
--   - iam.authority_grant  17 rows: root-scope ALLOW grants for the Owner's membership, list below;
-- and two catalog rows that are KEPT, NEEDS CONTROL RULING (H-16.1 question), each only if absent:
--   - sas.plan_version     0 or 1 row: synthetic plan 'demo-preview' v1. Reason: sas.tenant.plan_version_id is NOT NULL
--                          (migrations/001_keys.sql:65), so a plan row is a schema prerequisite of the tenant row itself;
--   - pro.profile_version  0 or 1 row: synthetic READY profile 'synthetic-basic-shop' v1, only if no READY profile exists. Reason:
--                          api.provision_business needs one READY or PUBLISHED profile (migrations/050_business_hierarchy.sql:475,
--                          business_profile_not_ready) and the profile catalog has no writer (043 B-3), so without it the Owner's setup
--                          screen cannot create a business.
-- Nothing else: NO business rows (no legal entity, business, site, party, item, unit, evidence, settings): the Owner adds them through the
-- screens (H-16.1: the 7 mdm.unit rows of earlier rounds are dropped; so the unit takes no c10_definer grant at all). No
-- iam.owner_bootstrap / tenant class is written (no writer reachable here), so the owner_protected DENY guard of 051 does not cover this
-- membership (disclosed).
--
-- The Owner is identified WITHOUT any id, email or digest in the repository or in any input (H-16.3): the unit selects THE SOLE ELIGIBLE
-- sign-in of auth.users, by the eligibility block shared verbatim with readback-preview.sql (not anonymous, an email domain that is not
-- reserved, not deleted, not banned now). If the number of eligible sign-ins is not exactly 1 it refuses (PREVIEW_OWNER_NOT_UNIQUE).
-- Anonymous, reserved-domain (approver and test sign-ins), deleted, banned and email-less sign-ins are never candidates and never counted.
-- DISCLOSED (fail closed): anyone who signs up to the preview with a non-reserved email becomes a second eligible sign-in, and the bootstrap
-- then refuses; readback-preview.sql prints users_eligible (and the sole_eligible_* counts) so the operator sees beforehand whether it passes.
-- Q9 (H-16.1): the Owner's sign-in is never a synthetic or qualified approver. First run: refused (PREVIEW_OWNER_HOLDS_OTHER_ACCESS) if the
-- Owner's existing principal holds any membership not ended (state other than ENDED and valid_to not passed) in any tenant, or any
-- authority grant anywhere (iam.authority_grant of any of his memberships, revoked or not; sas.platform_authority_grant;
-- sas.support_grant). Second run: refused if he holds any membership not ended outside the demo preview tenant, any authority grant outside
-- it, any platform or support grant, or any grant of ReviewAction or TransitionRequest anywhere.
-- Refusals (SQLSTATE 55000 "HELD: <KEY>: ...", nothing written; the db-apply path prints the SQLSTATE only): not read committed; the
-- database not armed as demo (foundation.live_synthetic_marker() IS NULL); auth.users absent; auth.users without one of the columns the
-- eligibility block reads (email, deleted_at, banned_until, is_anonymous: PREVIEW_PROVIDER_COLUMNS_MISSING); not exactly one eligible
-- sign-in (PREVIEW_OWNER_NOT_UNIQUE); a non-ACTIVE principal holding the subject; more than one ACTIVE principal; the Q9 refusal above.
-- Other auth users (approvers, test sign-ins) are left untouched.
-- Second run (idempotent, decided): if a tenant with setup_key 'demo-preview-owner' already exists, the unit VERIFIES it (bootstrapped for this
-- Owner principal, ACTIVE, one current TENANT root, exactly one current membership of the Owner there, every action below a current ROOT ALLOW
-- fact, the Q9 second-run check) and then writes NOTHING (NOTICE "already bootstrapped"); if it does not verify it refuses
-- (HELD: PREVIEW_BOOTSTRAP_DRIFT). Why a verified no-op and not a refusal: the db-apply path can report "OUTCOME UNKNOWN" after a commit
-- (deploy/supabase/remote-apply.mjs), and a re-dispatch must then be safe and must say whether the workspace is in place; it never duplicates.
-- The read-back at the end returns only booleans and counts, never ids, names or emails (the apply path does not print rows: read the state
-- with readback-preview.sql through deploy/supabase/readonly-query.mjs).
SELECT pg_advisory_xact_lock(63010, 2);
DO $bootstrap$
DECLARE
    c_tenant_name constant text := 'DEMO preview workspace (synthetic)';
    c_setup_key   constant text := 'demo-preview-owner';
    c_plan_key    constant text := 'demo-preview';
    c_profile_key constant text := 'synthetic-basic-shop';
    -- Root-scope ALLOW grants for the Owner's membership. Source: the actions the local 'owner' (ui/tests/ui-live-server.mjs:30-31) and
    -- 'manager' (ui-live-server.mjs:153-154 and :171) are granted, kept to the SUPPORTED console commands of the six areas
    -- (src/workspace-console-route.ts CONSOLE_OPS, CONSOLE_SCREENS) and the action each api function proves or each screen read is gated on.
    -- Left out on purpose: GrantSupport/RevokeSupport (support), CaptureOccurrence/ResolveDuplicate (forms: need a form version from the private
    -- synthetic publisher), EnrollDevice/RevokeDevice (devices), SwitchContext (work context), ReviewAction/TransitionRequest (a second
    -- approver; Q9: never the Owner's sign-in), TransitionBusinessLifecycle/PauseSite/ResumeSite/CloseSite (each takes an evidence record by
    -- id: C/299 RegisterEvidenceArtifact is HELD), OpenEvidenceIntent (NORMAL resource mode), every B04 money action, ActivateProfile (HELD B-15).
    c_actions constant text[] := ARRAY[
        -- people and access: staff screen read is gated on GrantAuthority OR RevokeAuthority (067 api.ui_staff_authority); grant_authority,
        -- revoke_authority, add_member (048/051); roles screen read and register_role_key / assign_role / revoke_role (075, 051)
        'GrantAuthority','RevokeAuthority','AddMember','RegisterRoleKey','AssignRoleKey',
        -- setup (business screen, read gate 074 api.ui_business_hierarchy): provision_legal_entity, provision_business (050), create_site,
        -- configure_location (051 routes); none of them takes an evidence id it cannot get
        'ProvisionLegalEntity','ProvisionBusiness','CreateSite','ConfigureLocation',
        -- parties (read gate 070 api.ui_parties; register_party 060)
        'RegisterParty',
        -- items and units (read gate 070 api.ui_item_master: any of the three; register_item, publish_conversion, register_barcode 062)
        'RegisterItem','PublishConversion','RegisterBarcode',
        -- settings: configuration screen (read and lookup gate ResolveEffectiveConfiguration, 069/055; define_attribute 055) and profile screen
        -- (read gate any of ComposeProfile/PreviewActivation/ActivateProfile, 069; compose_profile, preview_activation 043/053)
        'DefineAttribute','ResolveEffectiveConfiguration','ComposeProfile','PreviewActivation'
    ];
    c_approval_actions constant text[] := ARRAY['ReviewAction','TransitionRequest'];
    at timestamptz := now();
    n bigint; v_subject text; v_principal uuid; v_plan uuid; v_tenant uuid; v_root uuid; v_membership uuid; a text;
    old sas.tenant;
BEGIN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'HELD: PREVIEW_BOOTSTRAP_ISOLATION: the bootstrap requires read committed' USING ERRCODE='55000'; END IF;
    IF foundation.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: PREVIEW_NOT_ARMED: this database carries no live synthetic marker (not armed as demo); nothing written' USING ERRCODE='55000'; END IF;
    IF to_regclass('auth.users') IS NULL THEN
        RAISE EXCEPTION 'HELD: PREVIEW_NO_PROVIDER_USERS: auth.users is absent; nothing written' USING ERRCODE='55000'; END IF;
    -- round 3 SHOULD-2: the eligibility block reads these columns through to_jsonb, where a missing one reads as null and would pass
    IF (SELECT count(*) FROM pg_attribute a WHERE a.attrelid = 'auth.users'::regclass AND a.attnum > 0 AND NOT a.attisdropped
          AND a.attname = ANY (ARRAY['email','deleted_at','banned_until','is_anonymous'])) <> 4 THEN
        RAISE EXCEPTION 'HELD: PREVIEW_PROVIDER_COLUMNS_MISSING: auth.users lacks email, deleted_at, banned_until or is_anonymous; nothing written' USING ERRCODE='55000'; END IF;
    -- H-16.3: THE SOLE ELIGIBLE sign-in (no pick, no input)
    SELECT count(*), min(u.id::text) INTO n, v_subject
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
     WHERE f.eligible;
    IF n <> 1 THEN
        RAISE EXCEPTION 'HELD: PREVIEW_OWNER_NOT_UNIQUE: the bootstrap needs exactly one eligible sign-in (readback users_eligible); nothing written' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM iam.principal p WHERE p.auth_subject=v_subject AND p.state<>'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: PREVIEW_OWNER_PRINCIPAL_NOT_ACTIVE: the Owner''s principal exists but is not ACTIVE; nothing written' USING ERRCODE='55000'; END IF;
    SELECT count(*) INTO n FROM iam.principal p WHERE p.auth_subject=v_subject AND p.state='ACTIVE';
    IF n > 1 THEN RAISE EXCEPTION 'HELD: PREVIEW_OWNER_PRINCIPAL_AMBIGUOUS: more than one ACTIVE principal; nothing written' USING ERRCODE='55000'; END IF;
    SELECT p.id INTO v_principal FROM iam.principal p WHERE p.auth_subject=v_subject AND p.state='ACTIVE';

    SELECT count(*) INTO n FROM sas.tenant t WHERE t.setup_key=c_setup_key;
    IF n > 1 THEN RAISE EXCEPTION 'HELD: PREVIEW_BOOTSTRAP_DRIFT: more than one demo preview workspace; nothing written' USING ERRCODE='55000'; END IF;
    SELECT t.id INTO v_tenant FROM sas.tenant t WHERE t.setup_key=c_setup_key;   -- NULL on the first run
    -- ---- Q9 (H-16.1): the Owner's sign-in holds no other access (first run: none at all; second run: none outside the demo tenant and no
    -- approval grant anywhere). v_tenant IS NULL on the first run, so "outside the demo tenant" is then "anywhere".
    IF EXISTS (SELECT FROM iam.principal p JOIN iam.membership m ON m.principal_id=p.id
                WHERE p.auth_subject=v_subject AND m.tenant_id IS DISTINCT FROM v_tenant AND m.state<>'ENDED' AND (m.valid_to IS NULL OR at<m.valid_to))
       OR EXISTS (SELECT FROM iam.principal p JOIN iam.membership m ON m.principal_id=p.id
                    JOIN iam.authority_grant g ON g.tenant_id=m.tenant_id AND g.membership_id=m.id
                   WHERE p.auth_subject=v_subject AND (g.tenant_id IS DISTINCT FROM v_tenant OR g.action_key=ANY(c_approval_actions)))
       OR EXISTS (SELECT FROM iam.principal p JOIN sas.platform_authority_grant g ON g.principal_id=p.id WHERE p.auth_subject=v_subject)
       OR EXISTS (SELECT FROM iam.principal p JOIN sas.support_grant g ON g.support_principal_id=p.id WHERE p.auth_subject=v_subject) THEN
        RAISE EXCEPTION 'HELD: PREVIEW_OWNER_HOLDS_OTHER_ACCESS: the Owner''s sign-in holds another membership or grant (Q9: never a synthetic or approver sign-in); nothing written'
            USING ERRCODE='55000'; END IF;

    -- ---- second run: verify, then write nothing
    IF v_tenant IS NOT NULL THEN
        SELECT * INTO old FROM sas.tenant t WHERE t.id=v_tenant;
        SELECT s.id INTO v_root FROM iam.scope_registry s WHERE s.tenant_id=old.id AND s.scope_kind='TENANT' AND s.valid_from<=at AND (s.valid_to IS NULL OR at<s.valid_to);
        IF v_principal IS NULL OR old.bootstrap_principal_id<>v_principal OR old.state<>'ACTIVE' OR v_root IS NULL
           OR (SELECT count(*) FROM iam.current_root_membership(v_subject, old.id, v_root))<>1
           OR EXISTS (SELECT FROM unnest(c_actions) x(k) WHERE iam.root_grant_fact(v_subject, old.id, v_root, x.k)<>'ROOT_ALLOW_FACT') THEN
            RAISE EXCEPTION 'HELD: PREVIEW_BOOTSTRAP_DRIFT: a demo preview workspace exists but does not verify for the Owner; nothing written' USING ERRCODE='55000'; END IF;
        RAISE NOTICE 'preview bootstrap: already bootstrapped and verified; nothing written';
        RETURN;
    END IF;

    -- ---- the Owner's principal (identity row), only if none exists for his subject
    IF v_principal IS NULL THEN
        v_principal := gen_random_uuid();
        INSERT INTO iam.principal (id,version,created_at,updated_at,auth_subject,state) VALUES (v_principal,1,at,at,v_subject,'ACTIVE');
    END IF;
    -- ---- plan (KEPT, NEEDS CONTROL RULING: the tenant's NOT NULL plan_version_id, 001_keys.sql:65): seedPlan's row, only if absent
    SELECT pv.id INTO v_plan FROM sas.plan_version pv WHERE pv.plan_key=c_plan_key AND pv.version=1;
    IF v_plan IS NULL THEN
        v_plan := gen_random_uuid();
        INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
        VALUES (v_plan,1,at,at,c_plan_key,0,'BDT',
                jsonb_build_object('family','SAAS_PLAN','schema_version','demo-preview.v1','artifact_hash',repeat('a',64),'effective_from','2026-01-01T00:00:00Z','parameters','{}'::jsonb),
                1,at,'synthetic','synthetic','synthetic',0);
    END IF;
    -- ---- tenant, root scope, membership: exactly as world() (tests/lib-settings-flow.mjs)
    v_tenant := gen_random_uuid(); v_root := gen_random_uuid(); v_membership := gen_random_uuid();
    INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
    VALUES (v_tenant,1,at,at,c_tenant_name,v_plan,'RESERVED',c_setup_key,v_principal,
            encode(sha256(convert_to('CORE10/preview/bootstrap-owner/v1/'||c_setup_key,'UTF8')),'hex'));
    INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (v_root,v_tenant,'TENANT',at);
    UPDATE sas.tenant SET state='ACTIVE' WHERE id=v_tenant;
    INSERT INTO iam.membership (id,tenant_id,version,created_at,updated_at,principal_id,scope_id,valid_from,valid_to,state)
    VALUES (v_membership,v_tenant,1,at,at,v_principal,v_root,at,NULL,'ACTIVE');
    -- ---- root-scope ALLOW grants: exactly as world().grant
    FOREACH a IN ARRAY c_actions LOOP
        INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
        VALUES (gen_random_uuid(),v_tenant,1,at,at,v_membership,a,v_root,NULL,NULL,at,NULL,NULL,'ALLOW');
    END LOOP;
    -- ---- profile catalog (KEPT, NEEDS CONTROL RULING: 050_business_hierarchy.sql:475): one synthetic READY profile as profileCatalog
    -- (ui/tests/lib-ui.mjs), only if none is READY
    IF NOT EXISTS (SELECT FROM pro.profile_version v WHERE v.state='READY') THEN
        IF EXISTS (SELECT FROM pro.profile_version v WHERE v.profile_key=c_profile_key AND v.version=1) THEN
            RAISE EXCEPTION 'HELD: PREVIEW_PROFILE_KEY_TAKEN: profile % v1 exists but is not READY; nothing written', c_profile_key USING ERRCODE='55000'; END IF;
        INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state)
        VALUES (gen_random_uuid(),1,at,at,c_profile_key,
                jsonb_build_object('family','PROFILE','schema_version','profile.v1','artifact_hash',repeat('a',64),'effective_from','2026-01-01T00:00:00Z',
                  'parameters',jsonb_build_object('profile_key',c_profile_key,'required_methods','[]'::jsonb,'conditional_methods','[]'::jsonb,
                    'excluded_methods','[]'::jsonb,'pack_version_ids','[]'::jsonb,'proof_id',gen_random_uuid())),
                'READY');
    END IF;

    -- ---- post-check (inside the transaction: any failure rolls everything back)
    IF (SELECT count(*) FROM iam.current_root_membership(v_subject, v_tenant, v_root))<>1 THEN
        RAISE EXCEPTION 'HELD: PREVIEW_BOOTSTRAP_POSTCHECK: the Owner''s root membership does not resolve' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM unnest(c_actions) x(k) WHERE iam.root_grant_fact(v_subject, v_tenant, v_root, x.k)<>'ROOT_ALLOW_FACT') THEN
        RAISE EXCEPTION 'HELD: PREVIEW_BOOTSTRAP_POSTCHECK: a grant does not resolve to a root ALLOW fact' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM pro.profile_version v WHERE v.state='READY') THEN
        RAISE EXCEPTION 'HELD: PREVIEW_BOOTSTRAP_POSTCHECK: no READY profile' USING ERRCODE='55000'; END IF;
    RAISE NOTICE 'preview bootstrap: workspace written (% root grants)', cardinality(c_actions);
END $bootstrap$;
-- Read-back: booleans and counts only (never ids, names or emails).
SELECT (SELECT count(*) FROM sas.tenant t WHERE t.setup_key='demo-preview-owner')                                      AS preview_tenants,
       EXISTS (SELECT FROM sas.tenant t WHERE t.setup_key='demo-preview-owner' AND t.state='ACTIVE')                    AS tenant_active,
       EXISTS (SELECT FROM sas.tenant t JOIN iam.scope_registry s ON s.tenant_id=t.id AND s.scope_kind='TENANT'
                WHERE t.setup_key='demo-preview-owner' AND s.valid_from<=now() AND (s.valid_to IS NULL OR now()<s.valid_to)) AS root_scope_current,
       (SELECT count(*) FROM sas.tenant t JOIN iam.membership m ON m.tenant_id=t.id JOIN iam.principal p ON p.id=m.principal_id
         JOIN auth.users u ON u.id::text=p.auth_subject
         WHERE t.setup_key='demo-preview-owner' AND m.state='ACTIVE' AND p.state='ACTIVE')                             AS owner_memberships,
       (SELECT count(*) FROM sas.tenant t JOIN iam.authority_grant g ON g.tenant_id=t.id
         WHERE t.setup_key='demo-preview-owner' AND g.effect='ALLOW' AND g.revoked_at IS NULL)                          AS owner_root_grants,
       EXISTS (SELECT FROM pro.profile_version v WHERE v.state='READY')                                                 AS profile_ready,
       EXISTS (SELECT FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid WHERE r.rolname='c10_definer'
                AND a.member=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND (a.inherit_option OR a.set_option)) AS definer_held,
       foundation.live_synthetic_marker() IS NOT NULL                                                                   AS armed;
