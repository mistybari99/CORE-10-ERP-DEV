-- S05C-0015, 0133, 0134 and 0143. Run after the synthetic B01 and AUD fixtures.
-- Every POL write here is a negative control. No capability or approval is seeded.
BEGIN;
CREATE FUNCTION pg_temp.policy_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
    SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

-- Isolate POL's own certification requirement from AUD's currently pending-only
-- model. LIKE copies the local checks without inventing a PASS or modifying AUD.
CREATE TEMP TABLE capability_shape (LIKE pol.capability INCLUDING ALL) ON COMMIT DROP;
DO $certification$
DECLARE refused_by text;
BEGIN
    BEGIN
        INSERT INTO capability_shape (id,version,created_at,updated_at,action_key,handler_key,
            schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id)
        VALUES (pg_temp.policy_id(94),1,'2026-01-01Z','2026-01-01Z','ResolveScope','fixture.handler',
            'fixture.v1',pg_temp.policy_id(815),'REGISTERED','aud.evidence_receipt',pg_temp.policy_id(3));
        RAISE EXCEPTION 'Missing POL certification hold independent of AUD status';
    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS refused_by = CONSTRAINT_NAME;
        IF refused_by <> 'capability_platform_attestation_dependency' THEN RAISE; END IF;
    END;
END
$certification$;

DO $test$
DECLARE
    scope uuid := pg_temp.policy_id(5);
    proof uuid := pg_temp.policy_id(91);
    registered uuid := pg_temp.policy_id(92);
    body jsonb := jsonb_build_object(
        'family','POLICY','schema_version','fixture.v1','artifact_hash',repeat('a',64),
        'effective_from','2026-12-07T00:00:00+06:00',
        'parameters',jsonb_build_object('policy_kind','fixture.policy','scope_id',scope,
            'handler_key','fixture.handler','rule_definition_id',registered,'proof_id',proof));
    malformed jsonb;
    relation regclass;
    refused_by text;
    evidence aud.evidence_receipt%ROWTYPE;
    artifact ops.evidence_artifact%ROWTYPE;
    tenant uuid;
    family_record record;
BEGIN
    FOREACH relation IN ARRAY ARRAY['pol.capability'::regclass,'pol.registered_definition'::regclass,
                                    'pol.policy_version'::regclass] LOOP
        IF NOT EXISTS (SELECT FROM pg_class WHERE oid=relation AND relrowsecurity AND relforcerowsecurity)
            OR EXISTS (SELECT FROM pg_policy WHERE polrelid=relation)
            OR EXISTS (SELECT FROM pg_class AS c, LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) AS a
                       WHERE c.oid=relation AND a.grantee=0) THEN
            RAISE EXCEPTION 'POL source tables must stay private and deny by default: %',relation;
        END IF;
    END LOOP;
    IF NOT EXISTS (SELECT FROM pg_constraint
        WHERE conrelid='pol.capability'::regclass AND confrelid='aud.evidence_receipt'::regclass AND convalidated
          AND pg_get_constraintdef(oid) =
              'FOREIGN KEY (proof_tenant_id, proof_ref, required_result) REFERENCES aud.evidence_receipt(tenant_id, id, result) ON DELETE RESTRICT')
        THEN RAISE EXCEPTION 'Capability lost the native tenant/result-qualified evidence FK'; END IF;
    IF EXISTS (SELECT FROM pol.capability) OR EXISTS (SELECT FROM pol.registered_definition)
        OR EXISTS (SELECT FROM pol.policy_version) THEN
        RAISE EXCEPTION 'Unexpected POL bootstrap facts';
    END IF;
    IF pol.valid_policy_definition(body) IS NOT TRUE THEN
        RAISE EXCEPTION 'Selected typed POLICY shape rejected';
    END IF;
    IF pol.policy_start_matches('2026-12-07T17:59:00+23:59','2026-12-06 18:00Z') IS NOT TRUE
        OR pol.policy_start_matches('2017-01-01T00:59:60+01:00','2017-01-01 00:00Z') IS NOT TRUE
        OR pol.policy_start_matches('2017-01-02T00:59:60+01:00','2017-01-02 00:00Z') IS NOT FALSE
        THEN RAISE EXCEPTION 'Source date-time instant was misclassified'; END IF;
    FOR malformed IN SELECT v FROM (VALUES
        (body || '{"unknown":true}'), (body - 'schema_version'),
        (body || '{"family":"UNKNOWN"}'), (body || '{"artifact_hash":false}'),
        (body || '{"effective_from":"2026-02-30T00:00:00Z"}'),
        (body || '{"schema_version":9}'), (jsonb_set(body,'{parameters,handler_key}','"two words"')),
        (jsonb_set(body,'{parameters,action_grant}','true')),
        (jsonb_set(body,'{parameters,rule_definition_id}','"invalid-id"')),
        (body #- '{parameters,proof_id}'), (jsonb_set(body,'{parameters}','null'))
    ) AS cases(v) LOOP
        IF pol.valid_policy_definition(malformed) IS NOT FALSE THEN
            RAISE EXCEPTION 'Malformed typed policy definition accepted: %',malformed;
        END IF;
    END LOOP;
    SELECT * INTO STRICT evidence FROM aud.evidence_receipt WHERE id=pg_temp.policy_id(815);
    SELECT * INTO STRICT artifact FROM ops.evidence_artifact WHERE id=evidence.artifact_ref AND tenant_id=evidence.tenant_id;
    IF evidence.result NOT IN ('OPEN','NOT_RUN') OR artifact.state <> 'QUARANTINED' OR evidence.artifact_hash <> artifact.content_hash
        THEN RAISE EXCEPTION 'Original documentary fixture is not the pending 011 receipt'; END IF;
    BEGIN
        INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,
            schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id)
        VALUES (pg_temp.policy_id(94),1,'2026-01-01Z','2026-01-01Z','ResolveScope','fixture.handler','fixture.v1',
            artifact.id,'REGISTERED','ops.evidence_artifact',artifact.tenant_id);
        RAISE EXCEPTION 'Quarantined artifact was treated as handler proof';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    FOR tenant IN SELECT v FROM (VALUES (evidence.tenant_id),(pg_temp.policy_id(4))) AS cases(v) LOOP
        BEGIN
            INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,
                schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id)
            VALUES (pg_temp.policy_id(94),1,'2026-01-01Z','2026-01-01Z','ResolveScope','fixture.handler','fixture.v1',
                evidence.id,'REGISTERED','aud.evidence_receipt',tenant);
            RAISE EXCEPTION 'Pending or wrong-tenant evidence certified a handler';
        EXCEPTION WHEN check_violation THEN
            GET STACKED DIAGNOSTICS refused_by = CONSTRAINT_NAME;
            IF refused_by <> 'capability_platform_attestation_dependency' THEN RAISE; END IF;
        END;
    END LOOP;
    FOR family_record IN SELECT * FROM (VALUES
        ('APPROVAL','fixture.generic',true),('version_ref','fixture.generic',true),
        ('COMPETENCY_POLICY','1-fmc-practical-qualification-design',true),
        ('COMPETENCY_POLICY','0.2-d07-design-competency_policy-duty_designation',true),
        ('COMPETENCY_POLICY','0.1-cp0024-r2-design-competency_policy-duty_designation',true),
        ('PUR_ACCEPTANCE_METHOD','0.1-cp0024-r2-design-pur_acceptance_method',true),
        ('TRADE_SCAN_SCHEME','0.1-cp0024-r2-design-trade_scan_scheme',true),
        ('TRADE_MEASUREMENT_METHOD','0.1-cp0024-r2-design-trade_measurement_method',true),
        ('CAMPAIGN_ATTRIBUTION_METHOD','0.1-cp0024-r2-design-campaign_attribution_method',true),
        ('COMPETENCY_POLICY','0.1-cp0024-r2-design-trade_scan_scheme',false),
        ('UNKNOWN','fixture.generic',false),('APPROVAL','invalid version',false)
    ) AS cases(family, schema_key, expected) LOOP
        IF pol.valid_definition_family(family_record.family,family_record.schema_key) IS DISTINCT FROM family_record.expected
            THEN RAISE EXCEPTION 'Wrong structural result for family/schema %',family_record; END IF;
    END LOOP;
    -- Installed tenant/scope and syntactically valid policy bytes cannot create
    -- a reference to a registered and independently approved definition.
    BEGIN
        INSERT INTO pol.policy_version (id,tenant_id,version,created_at,updated_at,
            scope_id,policy_kind,definition,effective_from,proof_ref,proof_ref_kind)
        VALUES (pg_temp.policy_id(96),pg_temp.policy_id(3),1,'2026-01-01Z','2026-01-01Z',scope,'fixture.policy',body,
            '2026-12-06 18:00Z',proof,'aud.evidence_receipt');
        RAISE EXCEPTION 'Publication with unproven sources was accepted';
    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS refused_by = CONSTRAINT_NAME;
        IF refused_by <> 'policy_version_publication_proof_dependency' THEN RAISE; END IF;
    END;
    BEGIN
        INSERT INTO pol.policy_version (id,tenant_id,version,created_at,updated_at,
            scope_id,policy_kind,definition,effective_from,proof_ref,proof_ref_kind)
        VALUES (pg_temp.policy_id(96),pg_temp.policy_id(3),1,'2026-01-01Z','2026-01-01Z',scope,'different.kind',body,
            '2026-12-06 18:00Z',proof,'aud.evidence_receipt');
        RAISE EXCEPTION 'Mismatching embedded kind was accepted';
    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS refused_by = CONSTRAINT_NAME;
        IF refused_by = 'policy_version_publication_proof_dependency' THEN
            RAISE EXCEPTION 'Data mismatch was not caught by the structural check';
        END IF;
    END;
    BEGIN
        INSERT INTO pol.policy_version (id,tenant_id,version,created_at,updated_at,
            scope_id,policy_kind,definition,effective_from,proof_ref,proof_ref_kind)
        VALUES (pg_temp.policy_id(96),pg_temp.policy_id(3),1,'2026-01-01Z','2026-01-01Z',scope,'fixture.policy',body,
            '2026-12-06 18:01Z',proof,'aud.evidence_receipt');
        RAISE EXCEPTION 'Mismatching effective instant was accepted';
    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS refused_by = CONSTRAINT_NAME;
        IF refused_by = 'policy_version_publication_proof_dependency' THEN
            RAISE EXCEPTION 'Data mismatch was not caught by the structural check';
        END IF;
    END;
    BEGIN
        -- A foreign tenant and an unresolved receipt cannot support this descriptor.
        INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,
            schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id)
        VALUES (pg_temp.policy_id(94),1,'2026-01-01Z','2026-01-01Z','ResolveScope','fixture.handler','fixture.v1',
            proof,'REGISTERED','aud.evidence_receipt',pg_temp.policy_id(4));
        RAISE EXCEPTION 'Capability with missing proof was accepted';
    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS refused_by = CONSTRAINT_NAME;
        IF refused_by <> 'capability_platform_attestation_dependency' THEN RAISE; END IF;
    END;
    BEGIN
        INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,
            schema_version,definition_artifact_id,definition_hash,approval_id,effective_from)
        VALUES (registered,pg_temp.policy_id(3),'APPROVAL','fixture.1',scope,'fixture.v1',
            artifact.id,artifact.content_hash,pg_temp.policy_id(93),'2026-12-06 18:00Z');
        RAISE EXCEPTION 'Unproven approval created a registered definition';
    EXCEPTION WHEN check_violation THEN
        IF SQLERRM NOT LIKE '%definition_review_dependency%' THEN RAISE; END IF;
    END;
END
$test$;

-- Exercise the actual relational checks and GiST exclusion on temporary work
-- only. PostgreSQL LIKE copies table checks/indexes but omits foreign keys.
-- These fixtures neither certify a capability nor publish a policy.
CREATE TEMP TABLE policy_shape (LIKE pol.policy_version INCLUDING ALL) ON COMMIT DROP;
CREATE FUNCTION pg_temp.policy_shape(n integer, tenant_number integer, scope_number integer,
        kind text, starts timestamptz, ends timestamptz) RETURNS void LANGUAGE sql AS $$
    INSERT INTO policy_shape (id,tenant_id,version,created_at,updated_at,scope_id,policy_kind,
            definition,effective_from,effective_to,proof_ref,proof_ref_kind)
    SELECT pg_temp.policy_id(n),pg_temp.policy_id(tenant_number),n,'2026-01-01Z','2026-01-01Z',pg_temp.policy_id(scope_number),kind,
        jsonb_build_object('family','POLICY','schema_version','fixture.v1','artifact_hash',repeat('b',64),
            'effective_from',to_char(starts AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'parameters',jsonb_build_object('policy_kind',kind,'scope_id',pg_temp.policy_id(scope_number),
                'handler_key','fixture.handler','rule_definition_id',pg_temp.policy_id(92),'proof_id',pg_temp.policy_id(91))),
        starts,ends,pg_temp.policy_id(91),'aud.evidence_receipt'
$$;
-- Verify the publication-specific prerequisite even if a registered definition
-- and an ordinary nonqualifying receipt later become available.
DO $publication$
DECLARE refused_by text;
BEGIN
    BEGIN
        PERFORM pg_temp.policy_shape(99,3,5,'fixture.A','2030-01-01Z','2031-01-01Z');
        RAISE EXCEPTION 'Missing POL publication proof hold independent of definition registration';
    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS refused_by = CONSTRAINT_NAME;
        IF refused_by <> 'policy_version_publication_proof_dependency' THEN RAISE; END IF;
    END;
END
$publication$;
-- Inspect the independent temporal constraints in the temporary shape after
-- proving the publication hold. The native POL tables retain all constraints.
ALTER TABLE pg_temp.policy_shape DROP CONSTRAINT policy_version_publication_proof_dependency;
DO $intervals$
BEGIN
    PERFORM pg_temp.policy_shape(100,3,5,'fixture.A','2030-01-01Z','2031-01-01Z');
    PERFORM pg_temp.policy_shape(101,3,5,'fixture.A','2031-01-01Z',NULL);
    PERFORM pg_temp.policy_shape(102,3,5,'fixture.B','2030-01-01Z',NULL);
    PERFORM pg_temp.policy_shape(103,3,6,'fixture.A','2030-01-01Z',NULL);
    PERFORM pg_temp.policy_shape(104,4,7,'fixture.A','2030-01-01Z',NULL);
    BEGIN
        PERFORM pg_temp.policy_shape(105,3,5,'fixture.A','2030-06-01Z','2030-08-01Z');
        RAISE EXCEPTION 'Overlapping same-scope policy kind accepted';
    EXCEPTION WHEN exclusion_violation THEN NULL;
    END;
    BEGIN
        PERFORM pg_temp.policy_shape(106,3,5,'fixture.A','2030-06-01Z','2030-06-01Z');
        RAISE EXCEPTION 'Empty policy interval accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        PERFORM pg_temp.policy_shape(107,3,5,'past','2025-01-01Z','2025-06-01Z');
        RAISE EXCEPTION 'Backdated new publication accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    IF (SELECT count(*) FROM policy_shape) <> 5 THEN RAISE EXCEPTION 'Policy interval control'; END IF;
END
$intervals$;
CREATE ROLE b02_policy_facts_observer NOLOGIN;
SET LOCAL ROLE b02_policy_facts_observer;
DO $denied$
BEGIN
    BEGIN
        PERFORM FROM pol.capability;
        RAISE EXCEPTION 'Untrusted observer read certification data';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        DELETE FROM pol.policy_version;
        RAISE EXCEPTION 'Untrusted observer gained a policy writer';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END
$denied$;
RESET ROLE;
ROLLBACK;
