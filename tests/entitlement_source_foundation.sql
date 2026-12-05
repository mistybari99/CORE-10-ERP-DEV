-- Source-mode XOR, plan/term link and partition exclusion are structural only.
-- Copy the physical constraints to a temporary shape table; never disable
-- the owning writer guards or seed fake actual entitlements/reviews.
BEGIN;
CREATE TEMP TABLE entitlement_shape (LIKE sas.entitlement INCLUDING ALL) ON COMMIT DROP;
DO $$ DECLARE t text; target regclass; row_count bigint; BEGIN
    FOREACH t IN ARRAY ARRAY['platform_subscription','subscription_term_history','entitlement'] LOOP
        target := ('sas.'||t)::regclass;
        IF NOT EXISTS (SELECT FROM pg_class WHERE oid=target AND relrowsecurity AND relforcerowsecurity)
            OR EXISTS (SELECT FROM pg_policy WHERE polrelid=target)
            OR has_table_privilege('b01_untrusted',target,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
            RAISE EXCEPTION 'entitlement source not private: %',t;
        END IF;
        BEGIN EXECUTE format('INSERT INTO sas.%I DEFAULT VALUES',t);
            RAISE EXCEPTION 'writer bypass: %',t;
        EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
        BEGIN EXECUTE format('UPDATE sas.%I SET id=id',t);
            RAISE EXCEPTION 'update bypass: %',t;
        EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
        BEGIN EXECUTE format('DELETE FROM sas.%I',t);
            RAISE EXCEPTION 'history bypass: %',t;
        EXCEPTION WHEN check_violation THEN NULL; END;
        EXECUTE format('SELECT count(*) FROM sas.%I',t) INTO row_count;
        IF row_count<>0 THEN RAISE EXCEPTION 'unadmitted entitlement fact'; END IF;
    END LOOP;
END $$;
DO $$ DECLARE
    tenant uuid:=gen_random_uuid(); root uuid:=gen_random_uuid(); custody uuid:=gen_random_uuid();
    plan uuid:=gen_random_uuid(); term uuid:=gen_random_uuid(); review uuid:=gen_random_uuid();
    case_row record; rejected text;
BEGIN
    FOR case_row IN SELECT * FROM (VALUES
      ('OWNED_FULL',NULL::uuid,custody,NULL::uuid,NULL::uuid,true),
      ('PLAN',plan,NULL::uuid,term,NULL::uuid,true),
      ('APPROVED_OVERRIDE',NULL::uuid,NULL::uuid,NULL::uuid,review,true),
      ('OWNED_FULL',plan,custody,NULL::uuid,NULL::uuid,false),
      ('OWNED_FULL',NULL::uuid,NULL::uuid,NULL::uuid,review,false),
      ('PLAN',plan,custody,term,NULL::uuid,false),
      ('PLAN',plan,NULL::uuid,NULL::uuid,NULL::uuid,false),
      ('APPROVED_OVERRIDE',NULL::uuid,custody,NULL::uuid,review,false),
      ('APPROVED_OVERRIDE',NULL::uuid,NULL::uuid,NULL::uuid,NULL::uuid,false)
    ) AS m(source,plan_id,member_id,term_id,review_id,valid) LOOP
        BEGIN
            INSERT INTO entitlement_shape(id,tenant_id,version,created_at,updated_at,plan_version_id,
                capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,
                subscription_term_history_id,override_review_id)
            VALUES(gen_random_uuid(),tenant,1,now(),now(),case_row.plan_id,'fixture.capability',
              '2026-01-01Z','2026-02-01Z','ACTIVE',case_row.source,root,'synthetic shape only',case_row.member_id,case_row.term_id,case_row.review_id);
            IF NOT case_row.valid THEN RAISE EXCEPTION 'invalid proof combination accepted'; END IF;
        EXCEPTION WHEN check_violation THEN
            GET STACKED DIAGNOSTICS rejected=CONSTRAINT_NAME;
            -- LIKE may assign an equivalent generated check name. Confirm the
            -- exact constraint expression rather than a guessed temp name.
            IF case_row.valid OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='entitlement_shape'::regclass
                 AND conname=rejected AND pg_get_constraintdef(oid) LIKE '%entitlement_source%OWNED_FULL%') THEN RAISE; END IF;
        END;
    END LOOP;
    -- Identical time and capability for a different source is allowed by the
    -- structural contract, while overlaps in the same source/scope are not.
    BEGIN
        INSERT INTO entitlement_shape SELECT gen_random_uuid(),tenant_id,version,created_at,updated_at,
             plan_version_id,capability_key,'2026-01-15Z','2026-02-15Z',state,entitlement_source,scope_id,reason,
             owned_membership_id,subscription_term_history_id,override_review_id
        FROM entitlement_shape WHERE entitlement_source='OWNED_FULL';
        RAISE EXCEPTION 'overlap accepted';
    EXCEPTION WHEN exclusion_violation THEN NULL; END;
    INSERT INTO entitlement_shape SELECT gen_random_uuid(),tenant_id,version,created_at,updated_at,
             plan_version_id,capability_key,'2026-02-01Z','2026-03-01Z',state,entitlement_source,scope_id,reason,
             owned_membership_id,subscription_term_history_id,override_review_id
        FROM entitlement_shape WHERE entitlement_source='OWNED_FULL';
    IF (SELECT count(*) FROM entitlement_shape)<>4 THEN RAISE EXCEPTION 'unexpected structural shape count'; END IF;
END $$;
ROLLBACK;
