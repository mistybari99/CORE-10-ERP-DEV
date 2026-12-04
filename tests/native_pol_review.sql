-- Structural tests for selected native 309/310/316/459. No authority seed or
-- trigger disabling: all operational native review paths must remain held.
DO $$ DECLARE t text; target regclass; row_count bigint; BEGIN
    FOREACH t IN ARRAY ARRAY['action_request','approval_stage_assignment','review_intent_binding','review_decision','review_intent_consumption'] LOOP
        target := ('pol.'||t)::regclass;
        IF NOT EXISTS (SELECT FROM pg_class WHERE oid=target AND relrowsecurity AND relforcerowsecurity)
            OR EXISTS (SELECT FROM pg_policy WHERE polrelid=target)
            OR EXISTS (SELECT FROM pg_class c, LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
                WHERE c.oid=target AND a.grantee=0) THEN
            RAISE EXCEPTION 'native review not private: %',t;
        END IF;
        IF has_table_privilege('b01_untrusted',target,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
            RAISE EXCEPTION 'native review exposed: %',t;
        END IF;
        IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=target AND tgname='held_native_writer' AND tgenabled='O') THEN
            RAISE EXCEPTION 'native review producer hold missing: %',t;
        END IF;
        BEGIN
            EXECUTE format('INSERT INTO pol.%I DEFAULT VALUES',t);
            RAISE EXCEPTION 'direct insert bypass: %',t;
        EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
        BEGIN
            EXECUTE format('UPDATE pol.%I SET id=id',t);
            RAISE EXCEPTION 'direct update bypass: %',t;
        EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
        BEGIN
            EXECUTE format('DELETE FROM pol.%I',t);
            RAISE EXCEPTION 'direct delete bypass: %',t;
        EXCEPTION WHEN check_violation THEN NULL; END;
        IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=target AND tgname='retain_native_review'
             AND tgenabled='O' AND (tgtype & 32)=32) THEN
            RAISE EXCEPTION 'truncate hold missing: %',t; END IF;
        EXECUTE format('SELECT count(*) FROM pol.%I',t) INTO STRICT row_count;
        IF row_count <> 0 THEN RAISE EXCEPTION 'unadmitted review fact: %',t; END IF;
    END LOOP;
END $$;
DO $$ BEGIN
    IF has_function_privilege('b01_untrusted','pol.hold_native_review_writer()','EXECUTE')
       OR has_function_privilege('b01_untrusted','pol.require_initial_owned_review_binding()','EXECUTE')
       OR has_function_privilege('b01_untrusted','pol.require_apply_consumption_basis()','EXECUTE') THEN
        RAISE EXCEPTION 'native review writer exposed'; END IF;
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='pol.review_decision'::regclass
      AND tgname='initial_owned_review_binding' AND tgenabled='O') THEN RAISE EXCEPTION 'missing A/v1 review binding'; END IF;
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='pol.registered_definition'::regclass
        AND conname='definition_native_review_fk' AND confrelid='pol.review_decision'::regclass)
       OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='sas.tenant_class_history'::regclass
        AND conname='class_native_review_fk' AND confrelid='pol.review_decision'::regclass) THEN
        RAISE EXCEPTION 'missing native review links'; END IF;
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='sas.tenant_class_history'::regclass
        AND conname='class_requires_native_tenant_pol_review')
       OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='pol.policy_version'::regclass
        AND conname='policy_version_publication_proof_dependency') THEN
        RAISE EXCEPTION 'premature operational admission'; END IF;
END $$;
