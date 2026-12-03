-- S05C-0015, 0133, 0134 and 0143. Run after the synthetic B01 and AUD fixtures.
-- Every POL write here is a negative control. No capability or approval is seeded.
BEGIN;
CREATE FUNCTION pg_temp.policy_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
    SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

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
    IF EXISTS (SELECT FROM pol.capability) OR EXISTS (SELECT FROM pol.registered_definition)
        OR EXISTS (SELECT FROM pol.policy_version) THEN
        RAISE EXCEPTION 'Unexpected POL bootstrap facts';
    END IF;
    IF pol.valid_policy_definition(body) IS NOT TRUE THEN
        RAISE EXCEPTION 'Selected typed POLICY shape rejected';
    END IF;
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
    -- Installed tenant/scope and syntactically valid policy bytes cannot create
    -- a reference to a registered and independently approved definition.
    BEGIN
        INSERT INTO pol.policy_version (id,tenant_id,version,created_at,updated_at,
            scope_id,policy_kind,definition,effective_from,proof_ref,proof_ref_kind)
        VALUES (pg_temp.policy_id(96),pg_temp.policy_id(3),1,now(),now(),scope,'fixture.policy',body,
            '2026-12-06 18:00Z',proof,'aud.evidence_receipt');
        RAISE EXCEPTION 'Publication with unproven sources was accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO pol.policy_version (id,tenant_id,version,created_at,updated_at,
            scope_id,policy_kind,definition,effective_from,proof_ref,proof_ref_kind)
        VALUES (pg_temp.policy_id(96),pg_temp.policy_id(3),1,now(),now(),scope,'different.kind',body,
            '2026-12-06 18:00Z',proof,'aud.evidence_receipt');
        RAISE EXCEPTION 'Mismatching embedded kind was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO pol.policy_version (id,tenant_id,version,created_at,updated_at,
            scope_id,policy_kind,definition,effective_from,proof_ref,proof_ref_kind)
        VALUES (pg_temp.policy_id(96),pg_temp.policy_id(3),1,now(),now(),scope,'fixture.policy',body,
            '2026-12-06 18:01Z',proof,'aud.evidence_receipt');
        RAISE EXCEPTION 'Mismatching effective instant was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END
$test$;
ROLLBACK;
