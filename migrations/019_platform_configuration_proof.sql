-- E36 platform/BOOTSTRAP dispatches 161 and 173, restricted to OWNED_EMPIRE.
-- Version/basis facts and the command's eventual postcondition have distinct roles.
CREATE FUNCTION sas.owned_config_source_spec(p_dispatch text)
RETURNS TABLE(source_kind text, tenant_bound boolean, version_fields text[], projection_fields text[])
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT kind, scoped, versions, fields FROM (VALUES
        ('CFG-46-ProvisionTenant','sas.entitlement',true,
            ARRAY['version','valid_from','valid_to','state'], ARRAY['capability_key','valid_from','valid_to']),
        ('CFG-46-ProvisionTenant','sas.owned_portfolio_membership',true,
            ARRAY['effective_from','effective_to','state'],
            ARRAY['portfolio_id','effective_from','effective_to','registrar_grant_id','independent_reviewer_grant_id','state']),
        ('CFG-46-ProvisionTenant','sas.tenant_class_history',true,
            ARRAY['effective_from','effective_to'], ARRAY['tenant_class']),
        ('CFG-49-ProvisionTenant','sas.activation_policy_version',false,
            ARRAY['revision','effective_from','effective_to','state'], ARRAY['lane_key','state','release_manifest_hash','scope_ref']),
        ('CFG-49-ProvisionTenant','sas.activation_scope_registry',false,
            ARRAY['state'], ARRAY['adapter_version_id','authority_grant_id','state']),
        ('CFG-49-ProvisionTenant','sas.platform_activation_review',false,
            ARRAY[]::text[], ARRAY['scope_ref','reviewer_principal_id','authority_grant_id'])
    ) source(dispatch_key,kind,scoped,versions,fields)
    WHERE source.dispatch_key=p_dispatch
$$;

-- Pure minimization of a privately supplied native row, with no lookup or
-- authority of its own. Missing fields are distinguishable from a native null.
CREATE FUNCTION sas.owned_config_projection(p_dispatch text, p_kind text, p_native jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
    spec record;
    field text;
    field_kind text;
    value jsonb;
    version_data jsonb := '{}';
    projection jsonb := '{}';
BEGIN
    SELECT * INTO spec FROM sas.owned_config_source_spec(p_dispatch) WHERE source_kind=p_kind;
    IF NOT FOUND OR jsonb_typeof(p_native)<>'object' THEN RETURN NULL; END IF;
    IF p_kind='sas.entitlement' AND (
        p_native->>'entitlement_source' IS DISTINCT FROM 'OWNED_FULL'
        OR int.valid_event_fact(jsonb_build_object('key','owned_membership_id','kind','ID',
            'value',p_native->'owned_membership_id')) IS NOT TRUE
        OR p_native->'plan_version_id' IS DISTINCT FROM 'null'::jsonb
        OR p_native->'subscription_term_history_id' IS DISTINCT FROM 'null'::jsonb
        OR p_native->'override_review_id' IS DISTINCT FROM 'null'::jsonb
    ) THEN RETURN NULL; END IF;
    IF (p_kind='sas.owned_portfolio_membership' AND p_native->>'state' IS DISTINCT FROM 'CERTIFIED')
       OR (p_kind='sas.tenant_class_history' AND p_native->>'tenant_class' IS DISTINCT FROM 'OWNED_EMPIRE')
       OR (p_kind='sas.activation_policy_version' AND p_native->>'lane_key' IS DISTINCT FROM 'OWNED_OPERATION')
    THEN RETURN NULL; END IF;
    FOR field IN SELECT DISTINCT k FROM unnest(spec.version_fields || spec.projection_fields) k LOOP
        value := p_native->field;
        IF value IS NULL THEN RETURN NULL; END IF;
        IF value='null'::jsonb THEN
            IF field NOT IN ('effective_to','valid_to','adapter_version_id','scope_ref') THEN RETURN NULL; END IF;
        ELSIF field='release_manifest_hash' THEN
            IF jsonb_typeof(value)<>'string' OR (value #>> '{}') COLLATE "C" !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
        ELSE
            field_kind := CASE
                WHEN field IN ('version','revision') THEN 'INTEGER'
                WHEN field IN ('valid_from','valid_to','effective_from','effective_to') THEN 'DATETIME'
                WHEN right(field,3)='_id' OR field='scope_ref' THEN 'ID'
                ELSE 'KEY' END;
            IF NOT int.valid_event_fact(jsonb_build_object('key',field,'kind',field_kind,'value',value))
                THEN RETURN NULL; END IF;
            IF field_kind='DATETIME' THEN
                BEGIN
                    value := to_jsonb(to_char((value #>> '{}')::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
                EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format OR invalid_time_zone_displacement_value
                    THEN RETURN NULL;
                END;
            ELSIF field_kind='ID' THEN
                value := to_jsonb((value #>> '{}')::uuid);
            ELSIF field_kind='INTEGER' THEN
                IF (value #>> '{}')::numeric NOT BETWEEN 0 AND 9223372036854775807 THEN RETURN NULL; END IF;
                value := to_jsonb((value #>> '{}')::numeric::bigint);
            END IF;
        END IF;
        IF field=ANY(spec.version_fields) THEN version_data := version_data || jsonb_build_object(field,value); END IF;
        IF field=ANY(spec.projection_fields) THEN projection := projection || jsonb_build_object(field,value); END IF;
    END LOOP;
    RETURN jsonb_build_object('observed_version',version_data,'projection',projection);
END
$$;

-- These native identities cannot change. Bind the root to the recorded grant
-- and the independent review to its actual registered scope on restore too.
CREATE UNIQUE INDEX config_grant_root_key ON sas.platform_authority_grant(id,root_trust_record_id);
CREATE UNIQUE INDEX config_review_scope_key ON sas.platform_activation_review(id,scope_ref);
CREATE TABLE sas.platform_configuration_receipt (
    id uuid PRIMARY KEY,
    registered_scope_id uuid NOT NULL REFERENCES sas.activation_scope_registry(id) ON DELETE RESTRICT,
    authority_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    root_trust_record_id uuid NOT NULL REFERENCES sas.platform_root_trust_record(id) ON DELETE RESTRICT,
    review_id uuid REFERENCES sas.platform_activation_review(id) ON DELETE RESTRICT,
    target_tenant_id uuid REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    dispatch_key text NOT NULL CHECK (dispatch_key IN ('CFG-46-ProvisionTenant','CFG-49-ProvisionTenant')),
    action_version text NOT NULL CHECK (action_version='0.4-semantic-audit-candidate'),
    invocation_key text NOT NULL CHECK (invocation_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    request_digest text NOT NULL CHECK (request_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    proof_manifest_digest text NOT NULL CHECK (proof_manifest_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    resolved_source_digest text NOT NULL CHECK (resolved_source_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    result_digest text NOT NULL CHECK (result_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    decision_state text NOT NULL CHECK (decision_state IN ('APPLIED','NOT_APPLICABLE','HELD','NO_CHANGE')),
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    UNIQUE (registered_scope_id,dispatch_key,invocation_key),
    UNIQUE (id,dispatch_key),
    UNIQUE (id,target_tenant_id),
    UNIQUE (id,registered_scope_id),
    UNIQUE (id,review_id),
    FOREIGN KEY (authority_grant_id,root_trust_record_id)
        REFERENCES sas.platform_authority_grant(id,root_trust_record_id) ON DELETE RESTRICT,
    FOREIGN KEY (review_id,registered_scope_id)
        REFERENCES sas.platform_activation_review(id,scope_ref) ON DELETE RESTRICT,
    CHECK (decision_state <> 'APPLIED' OR (review_id IS NOT NULL AND target_tenant_id IS NOT NULL)),
    -- Table 462 requires an actual private owning-handler resolution. There is
    -- no such writer yet, and a read-only preview may not record even a HELD.
    CONSTRAINT config_receipt_native_writer_dependency CHECK (false)
);

CREATE TABLE sas.platform_configuration_source_member (
    id uuid PRIMARY KEY,
    receipt_id uuid NOT NULL REFERENCES sas.platform_configuration_receipt(id) ON DELETE RESTRICT,
    dispatch_key text NOT NULL,
    member_ordinal bigint NOT NULL CHECK (member_ordinal > 0),
    source_kind text NOT NULL,
    role text NOT NULL CHECK (role='VERSION_OR_VERIFIED_BASIS'),
    observed_version_digest text NOT NULL CHECK (observed_version_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    projection_digest text NOT NULL CHECK (projection_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    projection_schema_key text NOT NULL CHECK (projection_schema_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    observed_at timestamptz NOT NULL CHECK (isfinite(observed_at)),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    -- Server-generated opaque UUID for the private encrypted projection.
    source_snapshot_ref text NOT NULL CHECK (source_snapshot_ref COLLATE "C" ~
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    target_tenant_id uuid REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    sas_entitlement_id uuid,
    sas_owned_portfolio_membership_id uuid,
    sas_tenant_class_history_id uuid,
    sas_activation_policy_version_id uuid,
    sas_activation_scope_registry_id uuid REFERENCES sas.activation_scope_registry(id) ON DELETE RESTRICT,
    sas_platform_activation_review_id uuid REFERENCES sas.platform_activation_review(id) ON DELETE RESTRICT,
    UNIQUE(receipt_id,member_ordinal),
    FOREIGN KEY(receipt_id,dispatch_key) REFERENCES sas.platform_configuration_receipt(id,dispatch_key) ON DELETE RESTRICT,
    FOREIGN KEY(receipt_id,target_tenant_id) REFERENCES sas.platform_configuration_receipt(id,target_tenant_id) ON DELETE RESTRICT,
    FOREIGN KEY(receipt_id,sas_activation_scope_registry_id)
        REFERENCES sas.platform_configuration_receipt(id,registered_scope_id) ON DELETE RESTRICT,
    FOREIGN KEY(receipt_id,sas_platform_activation_review_id)
        REFERENCES sas.platform_configuration_receipt(id,review_id) ON DELETE RESTRICT,
    FOREIGN KEY(target_tenant_id,sas_owned_portfolio_membership_id) REFERENCES sas.owned_portfolio_membership(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY(target_tenant_id,sas_tenant_class_history_id) REFERENCES sas.tenant_class_history(tenant_id,id) ON DELETE RESTRICT,
    CHECK (num_nonnulls(sas_entitlement_id,sas_owned_portfolio_membership_id,sas_tenant_class_history_id,
        sas_activation_policy_version_id,sas_activation_scope_registry_id,sas_platform_activation_review_id)=1),
    CHECK (
        (dispatch_key='CFG-46-ProvisionTenant' AND target_tenant_id IS NOT NULL AND (
            (source_kind='sas.entitlement' AND sas_entitlement_id IS NOT NULL) OR
            (source_kind='sas.owned_portfolio_membership' AND sas_owned_portfolio_membership_id IS NOT NULL) OR
            (source_kind='sas.tenant_class_history' AND sas_tenant_class_history_id IS NOT NULL)))
        OR (dispatch_key='CFG-49-ProvisionTenant' AND (
            (source_kind='sas.activation_policy_version' AND sas_activation_policy_version_id IS NOT NULL) OR
            (source_kind='sas.activation_scope_registry' AND sas_activation_scope_registry_id IS NOT NULL) OR
            (source_kind='sas.platform_activation_review' AND sas_platform_activation_review_id IS NOT NULL)))
    ),
    CONSTRAINT config_member_activation_policy_dependency CHECK (sas_activation_policy_version_id IS NULL),
    CONSTRAINT config_member_entitlement_dependency CHECK (sas_entitlement_id IS NULL),
    -- Table 467 /invariants/1. Keep this gate independently of the parent:
    -- a digest or a tenant artifact cannot substitute for protected platform
    -- snapshot retention, its producer's proof and the actual encrypted bytes.
    CONSTRAINT config_member_platform_snapshot_dependency CHECK (false)
);
CREATE INDEX config_receipt_review_fk ON sas.platform_configuration_receipt(review_id);
CREATE INDEX config_member_membership_fk ON sas.platform_configuration_source_member(target_tenant_id,sas_owned_portfolio_membership_id)
    WHERE sas_owned_portfolio_membership_id IS NOT NULL;
CREATE INDEX config_member_class_fk ON sas.platform_configuration_source_member(target_tenant_id,sas_tenant_class_history_id)
    WHERE sas_tenant_class_history_id IS NOT NULL;
ALTER TABLE sas.platform_configuration_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.platform_configuration_receipt FORCE ROW LEVEL SECURITY;
ALTER TABLE sas.platform_configuration_source_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.platform_configuration_source_member FORCE ROW LEVEL SECURITY;
REVOKE ALL ON sas.platform_configuration_receipt,sas.platform_configuration_source_member FROM PUBLIC;
REVOKE ALL ON FUNCTION sas.owned_config_source_spec(text),sas.owned_config_projection(text,text,jsonb) FROM PUBLIC;
CREATE TRIGGER immutable_platform_config_receipt BEFORE UPDATE OR DELETE ON sas.platform_configuration_receipt
FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER retain_platform_config_receipts BEFORE TRUNCATE ON sas.platform_configuration_receipt
FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER retain_platform_config_members BEFORE TRUNCATE ON sas.platform_configuration_source_member
FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER immutable_platform_config_member BEFORE UPDATE OR DELETE ON sas.platform_configuration_source_member
FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget();

-- Digest the ordered structural proof from private typed members. This is not
-- an artifact verifier: callers still need the protected snapshot and actual
-- handler postcondition. No lookup, writer or grant is installed by this function.
CREATE FUNCTION sas.owned_config_source_digest(p_dispatch text, p_receipt uuid,
    p_tenant uuid, p_scope uuid, p_review uuid, p_members sas.platform_configuration_source_member[],
    p_expected_entitlements uuid[])
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
    m sas.platform_configuration_source_member;
    source_id uuid;
    last_kind text;
    last_id uuid;
    ordinal bigint := 0;
    expected text[];
    seen text[] := ARRAY[]::text[];
    leaves text[] := ARRAY[]::text[];
    entitlement_ids uuid[] := ARRAY[]::uuid[];
    member_ids uuid[] := ARRAY[]::uuid[];
    hex_pattern CONSTANT text := '^[0-9a-f]{64}$';
    uuid_pattern CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
    SELECT array_agg(source_kind ORDER BY source_kind COLLATE "C") INTO expected
        FROM sas.owned_config_source_spec(p_dispatch);
    IF expected IS NULL OR array_ndims(p_members) IS DISTINCT FROM 1
       OR coalesce(array_ndims(p_expected_entitlements),1)<>1 OR cardinality(p_expected_entitlements) > 1000
       OR EXISTS (SELECT FROM unnest(p_expected_entitlements) AS e(id) GROUP BY id HAVING id IS NULL OR count(*)>1)
    THEN RETURN NULL; END IF;
    IF p_dispatch='CFG-46-ProvisionTenant' AND cardinality(p_expected_entitlements)=0 THEN
        expected := array_remove(expected,'sas.entitlement');
    END IF;
    FOREACH m IN ARRAY p_members LOOP
        ordinal := ordinal + 1;
        IF m.id IS NULL OR m.id=ANY(member_ids) OR m.receipt_id IS DISTINCT FROM p_receipt OR m.dispatch_key IS DISTINCT FROM p_dispatch
           OR m.member_ordinal IS DISTINCT FROM ordinal OR m.role IS DISTINCT FROM 'VERSION_OR_VERIFIED_BASIS'
           OR m.source_kind IS NULL OR NOT m.source_kind=ANY(expected)
           OR (m.projection_schema_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$') IS NOT TRUE
           OR (m.observed_version_digest COLLATE "C" ~ hex_pattern) IS NOT TRUE
           OR (m.projection_digest COLLATE "C" ~ hex_pattern) IS NOT TRUE
           OR (m.source_snapshot_ref COLLATE "C" ~ uuid_pattern) IS NOT TRUE
           OR isfinite(m.observed_at) IS NOT TRUE OR isfinite(m.effective_at) IS NOT TRUE
           OR num_nonnulls(m.sas_entitlement_id,m.sas_owned_portfolio_membership_id,m.sas_tenant_class_history_id,
                m.sas_activation_policy_version_id,m.sas_activation_scope_registry_id,m.sas_platform_activation_review_id) <> 1
        THEN RETURN NULL; END IF;
        member_ids := array_append(member_ids,m.id);
        source_id := CASE m.source_kind
            WHEN 'sas.entitlement' THEN m.sas_entitlement_id
            WHEN 'sas.owned_portfolio_membership' THEN m.sas_owned_portfolio_membership_id
            WHEN 'sas.tenant_class_history' THEN m.sas_tenant_class_history_id
            WHEN 'sas.activation_policy_version' THEN m.sas_activation_policy_version_id
            WHEN 'sas.activation_scope_registry' THEN m.sas_activation_scope_registry_id
            WHEN 'sas.platform_activation_review' THEN m.sas_platform_activation_review_id
        END;
        IF source_id IS NULL OR
           (p_dispatch='CFG-46-ProvisionTenant' AND m.target_tenant_id IS DISTINCT FROM p_tenant) OR
           (p_dispatch='CFG-49-ProvisionTenant' AND m.target_tenant_id IS NOT NULL AND m.target_tenant_id<>p_tenant) OR
           (m.source_kind='sas.activation_scope_registry' AND source_id<>p_scope) OR
           (m.source_kind='sas.platform_activation_review' AND source_id<>p_review)
        THEN RETURN NULL; END IF;
        -- A stable order survives row storage and interval/restore differences.
        -- Each new tenant has one class/membership/activation basis; multiple
        -- distinct entitlements retain their individual source identities.
        IF last_kind IS NOT NULL AND (
              (m.source_kind COLLATE "C",source_id) <= (last_kind COLLATE "C",last_id)
              OR (m.source_kind=last_kind AND m.source_kind <> 'sas.entitlement'))
        THEN RETURN NULL; END IF;
        IF m.source_kind='sas.entitlement' THEN entitlement_ids := array_append(entitlement_ids,source_id); END IF;
        IF last_kind IS DISTINCT FROM m.source_kind THEN seen := array_append(seen,m.source_kind); END IF;
        last_kind := m.source_kind;
        last_id := source_id;
        leaves := array_append(leaves,ops.flat_evidence_hash(jsonb_build_object(
            'ordinal',ordinal::text,'source_kind',m.source_kind,'source_id',source_id::text,'role',m.role,
            'target_tenant_id',coalesce(m.target_tenant_id::text,''),'observed_version_digest',m.observed_version_digest,
            'projection_digest',m.projection_digest,'projection_schema_key',m.projection_schema_key,
            'observed_at',sas.platform_instant(m.observed_at),'effective_at',sas.platform_instant(m.effective_at),
            'source_snapshot_ref',m.source_snapshot_ref)));
    END LOOP;
    IF seen IS DISTINCT FROM expected OR (p_dispatch='CFG-46-ProvisionTenant'
        AND NOT (entitlement_ids @> p_expected_entitlements AND entitlement_ids <@ p_expected_entitlements))
    THEN RETURN NULL; END IF;
    RETURN ops.flat_evidence_hash(jsonb_build_object('dispatch_key',p_dispatch,'registered_scope_id',p_scope::text,
        'review_id',p_review::text,'target_tenant_id',p_tenant::text,
        'ordered_member_digests',array_to_string(leaves,',')));
END
$$;
REVOKE ALL ON FUNCTION sas.owned_config_source_digest(text,uuid,uuid,uuid,uuid,sas.platform_configuration_source_member[],uuid[]) FROM PUBLIC;


-- Canonical sorted-key JSON SHA-256 for the actual /commands/99 result. Retain
-- the emitted order when hashing. The public result is separate from private
-- proof members; this helper takes no trust or authorization decision.
CREATE FUNCTION sas.owned_config_result_digest(p_tenant uuid,p_entitlements uuid[]) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT encode(sha256(convert_to('{"entitlement_ids":[' ||
        coalesce((SELECT string_agg(to_json(id::text)::text,',' ORDER BY pos)
                  FROM unnest(p_entitlements) WITH ORDINALITY ids(id,pos)),'') ||
        '],"tenant_id":' || to_json(p_tenant::text)::text || '}','UTF8')),'hex')
    WHERE coalesce(array_ndims(p_entitlements),1)=1 AND cardinality(p_entitlements)<=1000
      AND NOT EXISTS (SELECT FROM unnest(p_entitlements) AS x(id) GROUP BY id HAVING id IS NULL OR count(*)>1)
$$;
REVOKE ALL ON FUNCTION sas.owned_config_result_digest(uuid,uuid[]) FROM PUBLIC;

-- Compare the entire proposed receipt with its ordered source and terminal
-- evidence. The owning transaction must supply the actual result and verified
-- request/proof hashes. Structural agreement cannot open the two storage gates.
CREATE FUNCTION sas.owned_config_receipt_shape_matches(p_receipt sas.platform_configuration_receipt,
    p_members sas.platform_configuration_source_member[], p_request_digest text,
    p_proof_manifest_digest text, p_result_tenant uuid, p_result_entitlements uuid[])
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce(
        p_receipt.action_version='0.4-semantic-audit-candidate' AND p_receipt.decision_state='APPLIED'
        AND p_receipt.id IS NOT NULL AND p_receipt.root_trust_record_id IS NOT NULL
        AND p_receipt.authority_grant_id IS NOT NULL AND isfinite(p_receipt.recorded_at)
        AND p_receipt.invocation_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
        AND p_receipt.target_tenant_id=p_result_tenant
        AND p_request_digest COLLATE "C" ~ '^[0-9a-f]{64}$' AND p_receipt.request_digest=p_request_digest
        AND p_proof_manifest_digest COLLATE "C" ~ '^[0-9a-f]{64}$' AND p_receipt.proof_manifest_digest=p_proof_manifest_digest
        AND p_receipt.resolved_source_digest=sas.owned_config_source_digest(p_receipt.dispatch_key,p_receipt.id,
            p_result_tenant,p_receipt.registered_scope_id,p_receipt.review_id,p_members,p_result_entitlements)
        AND p_receipt.result_digest=sas.owned_config_result_digest(p_result_tenant,p_result_entitlements),false)
$$;
REVOKE ALL ON FUNCTION sas.owned_config_receipt_shape_matches(sas.platform_configuration_receipt,
    sas.platform_configuration_source_member[],text,text,uuid,uuid[]) FROM PUBLIC;
