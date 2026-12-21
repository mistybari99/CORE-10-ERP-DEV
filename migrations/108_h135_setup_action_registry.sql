-- 108 (K-3 slice B04-H135-SETUP-ACTIONS). H-13.5 preview, issue #104 (Owner yes to 108 as proposed there, 2026-12-18).
-- 050 (business hierarchy) never registered four of its six actions in the 048 grant registry iam.grantable_action, while every later writer
-- migration (051..106) registers its own. So the 051 resolver answers ACTION_NOT_REGISTERED for them even when the member holds a current
-- root ALLOW grant, the screen keeps their buttons disabled, and GrantAuthority cannot grant them. This migration appends the four rows in
-- the pattern of 060 and 062 (K-1): NONMONETARY, handler = the 050 api function, handler_migration '050', SUPPORTED, first_owner_default false.
-- 050's other two actions, ProvisionBusinessHierarchy and PublishLocalePolicy, stay unregistered: neither has a console route, and #104 does
-- not cover them.
-- Nothing else changes: no grant is created, no function or other row is touched, the fixed first-owner set (first_owner_default) is
-- unchanged, and every command keeps its own checks. Their 054 work class rows (K-5, MANDATORY) already exist and are not changed.
-- Disclosed effects (review of #110; Lead decision G-15.1: behaviour is not changed here):
--   * api.choose_first_owner_actions (048:384-411) accepts any SUPPORTED NONMONETARY registered action, so a tenant's bootstrap principal can
--     now name these four in an explicit first-owner choice. That is the owner's own choice, not an automatic grant, and it is the same for
--     every K-1 row added since (060, 062, ...).
--   * Known limit, for a later card: a DELEGATED grant of one of these actions reads DELEGATED_ALLOW_FACT in the 051 resolver (so the screen
--     enables the button), but the 050 writers prove through 040 api._prove / 009 root_grant_fact, which answers UNRESOLVED_DELEGATION, so the
--     command is refused (42501). The same UI/handler mismatch already exists for every 034-050 action; 108 does not widen what a command admits.
-- Proof: tests/h135-setup-actions-postgres.mjs (receipt key h135_setup_actions_postgres; SA-07 negative grantors, SA-08 the delegation limit).

DO $$ BEGIN
    IF to_regclass('iam.grantable_action') IS NULL OR to_regclass('sas.action_work_class') IS NULL
       OR to_regprocedure('iam.resolve_scope_fact(text,uuid,uuid,text)') IS NULL THEN
        RAISE EXCEPTION '108 requires 048, 051 and 054'; END IF;
    IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
         AND p.proname IN ('provision_legal_entity','provision_business','configure_location','transition_business_lifecycle')) <> 4 THEN
        RAISE EXCEPTION '108 requires the four 050 handlers, one each'; END IF;
    IF (SELECT count(*) FROM sas.action_work_class w WHERE w.handler_migration='050' AND w.work_class='MANDATORY'
         AND (w.action_key, w.handlers) IN (('ProvisionLegalEntity','{provision_legal_entity}'::text[]),('ProvisionBusiness','{provision_business}'::text[]),
             ('ConfigureLocation','{configure_location}'::text[]),('TransitionBusinessLifecycle','{transition_business_lifecycle}'::text[]))) <> 4 THEN
        RAISE EXCEPTION '108 requires the 054 work class rows of the four 050 actions'; END IF;
END $$;

-- ---------------------------------------------------------------- registry (K-1; 048 iam.grantable_action, insert-only)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('ProvisionLegalEntity','NONMONETARY','provision_legal_entity','050','SUPPORTED',false),
    ('ProvisionBusiness','NONMONETARY','provision_business','050','SUPPORTED',false),
    ('ConfigureLocation','NONMONETARY','configure_location','050','SUPPORTED',false),
    ('TransitionBusinessLifecycle','NONMONETARY','transition_business_lifecycle','050','SUPPORTED',false);
