-- 114 (Center H-21.12, Owner E-123; reserved on the Migration numbers issue #113; K-3 slice H2112-OWNER-READS): the Owner reads everything of
-- his own, everywhere. Found by control at 7153de4: 14 api.ui_* reads admit a reader only when he holds one of the screen's writer actions
-- (or GrantAuthority / ReviewAction) at the scope, so a tenant's Owner without those grants is refused 42501 'authority held'.
-- Fix: one helper, api._ui_owner_reads, and each of the 14 reads re-created from its latest body with exactly one change: its authority gate
-- ALSO admits the tenant's root Owner, in addition to today's rule (nothing in today's rule is removed or loosened for anyone else).
-- Who is the Owner: the principal the tenant was created for (001 sas.tenant.bootstrap_principal_id: NOT NULL on every tenant and not
-- updatable by any CORE 10 role; ProvisionTenant copies it into 048 iam.owner_bootstrap, and the Protected DEV preview's Owner bootstrap
-- unit sets it to the Owner's own principal), while that principal holds the tenant's current root membership (048 iam._tenant_actor:
-- ACTIVE principal, ACTIVE tenant, exactly one current ACTIVE membership at the TENANT scope). Every staff member is also a member at the
-- root, so root membership alone does not single out the Owner; the tenant's own owner principal does.
-- Which scopes: every scope of that tenant that is current now with its whole chain current (051 iam.scope_chain): the root and every
-- ENTITY, BUSINESS, SITE and LOCATION below it. Reads that accept only the TENANT scope keep that shape check. Most of them return the
-- whole tenant; four list only rows held at the root scope itself (ui_attribute_schemas, ui_review_queue, ui_reviewer_roles, and the
-- unchanged ui_my_requests), so rows held at a lower scope are not shown by them, to the Owner or to anyone: that is a row-shape change for
-- a follow-up, not part of this gate change. Reads that accept a lower scope (api.ui_staff_authority) now admit the Owner there.
-- Kept as they are: staff stay limited to their own grants (the helper answers false for anyone who is not the tenant's owner principal);
-- another tenant gets nothing (the helper needs a current root membership in THIS tenant and a scope of THIS tenant); reading never gives
-- writing: every writer re-proves its own action (api._prove_scoped / api._mint_scoped / api._prove) and is not changed here, and the
-- per-row write hints inside the reads (can_capture, can_resolve, mine) still come from the caller's own action proofs.
-- Not changed, because they already admit every current root member (the Owner included): ui_workspace_status, ui_my_authority,
-- ui_tenant_lifecycle, ui_resource_mode, ui_opening_status, ui_work_context, ui_my_requests. Not changed by design:
-- ui_require_demo_environment (no subject) and ui_b04_effect_basis (it builds the digest of one named writer's request, so it stays bound to
-- that writer's action). The approval settings runtime (api.settings_*) is not an api.ui_* read and is not part of this change.
-- Same rules as UI-01..UI-14: SECURITY DEFINER owned by c10_definer, 040 subject binding first, READ COMMITTED, writes nothing, refusal
-- 42501 'authority held'. CREATE OR REPLACE keeps each read's owner, ACL and comment. Tests: tests/h2112-owner-reads-postgres.mjs.

-- The tenant's root Owner at a current scope of this tenant. Called only by the api.ui_* reads, inside their definer context, after
-- api._require_bound_subject. Takes the tenant's shared authority barrier, as api._prove_scoped does, so a concurrent end of the owner's
-- membership is seen consistently. Writes nothing. Not executable by c10_app_writer.
CREATE FUNCTION api._ui_owner_reads(p_subject text, p_tenant uuid, p_scope uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL THEN RETURN false; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    RETURN EXISTS (SELECT FROM iam._tenant_actor(p_subject, p_tenant) a
                     JOIN sas.tenant t ON t.id=p_tenant AND t.bootstrap_principal_id=a.principal_id
                    WHERE a.principal_id IS NOT NULL)
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, p_scope));
END $$;
REVOKE ALL ON FUNCTION api._ui_owner_reads(text, uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api._ui_owner_reads(text, uuid, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._ui_owner_reads(text, uuid, uuid) TO c10_definer;

-- api.ui_staff_authority: latest body from migrations/067_ui01_workspace_authority_reads.sql (GrantAuthority or RevokeAuthority fact)
CREATE OR REPLACE FUNCTION api.ui_staff_authority(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, principal_id uuid, membership_id uuid, scope_id uuid, action_key text, effect text, delegable boolean,
               parent_grant_id uuid, valid_from timestamptz, valid_to timestamptz, ended_at timestamptz, state text, subject_kind text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE g1 record; g2 record;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT * INTO g1 FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, 'GrantAuthority');
    SELECT * INTO g2 FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, 'RevokeAuthority');
    IF coalesce(g1.fact,'') NOT IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT')
       AND coalesce(g2.fact,'') NOT IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT')
       AND NOT api._ui_owner_reads(p_subject, p_tenant, p_scope) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    RETURN QUERY (SELECT 'MEMBER'::text, m.id, m.principal_id, m.id, m.scope_id, NULL::text, NULL::text, NULL::boolean, NULL::uuid,
                         m.valid_from, m.valid_to, NULL::timestamptz, m.state::text, NULL::text
                    FROM iam.membership m WHERE m.tenant_id=p_tenant AND m.scope_id=p_scope ORDER BY m.created_at DESC, m.id LIMIT 500);
    RETURN QUERY (SELECT 'GRANT'::text, g.id, m.principal_id, g.membership_id, g.scope_id, g.action_key::text, g.effect::text, gt.delegable, g.parent_grant_id,
                         g.valid_from, g.valid_to, g.revoked_at,
                         CASE WHEN g.revoked_at IS NOT NULL THEN 'REVOKED' WHEN g.valid_to IS NOT NULL AND g.valid_to<=clock_timestamp() THEN 'EXPIRED'
                              WHEN g.valid_from>clock_timestamp() THEN 'FUTURE' ELSE 'CURRENT' END, NULL::text
                    FROM iam.authority_grant g JOIN iam.membership m ON m.tenant_id=g.tenant_id AND m.id=g.membership_id
                         LEFT JOIN iam.grant_terms gt ON gt.tenant_id=g.tenant_id AND gt.grant_id=g.id
                   WHERE g.tenant_id=p_tenant AND g.scope_id=p_scope ORDER BY g.created_at DESC, g.id LIMIT 500);
    RETURN QUERY SELECT 'ACTION'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, x.action_key::text, NULL::text, NULL::boolean, NULL::uuid,
                        NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, x.state::text, x.subject_kind::text
                   FROM iam.grantable_action x ORDER BY x.action_key;
END $$;

-- api.ui_attribute_schemas: latest body from migrations/069_ui03_configuration_and_profile_reads.sql (one action proof)
CREATE OR REPLACE FUNCTION api.ui_attribute_schemas(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (id uuid, scope_id uuid, entity_kind text, attribute_key text, value_type text, sensitivity text, allowed_values text[],
               "precision" integer, effective_from timestamptz, version bigint, created_at timestamptz, effective_state text,
               in_effect boolean, valid_until text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ep bigint; at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT api._ui_owner_reads(p_subject, p_tenant, p_scope) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'ResolveEffectiveConfiguration'); END IF;
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReadAttributeSchemas');
    SELECT coalesce(max(v.epoch), 0) INTO ep FROM iam.authority_revision v WHERE v.tenant_id=p_tenant AND v.scope_id=p_scope;
    at := clock_timestamp();
    RETURN QUERY
      WITH rows AS (SELECT a.* FROM pol.attribute_schema a WHERE a.tenant_id=p_tenant AND a.scope_id=p_scope),
           eff AS (SELECT DISTINCT r.entity_kind ek, r.attribute_key ak,
                          api._resolve_attribute_schema(p_tenant, p_scope, p_scope, r.entity_kind, r.attribute_key, at, ep) res FROM rows r)
      SELECT r.id, r.scope_id, r.entity_kind, r.attribute_key, r.value_type, r.sensitivity, r.allowed_values, r."precision", r.effective_from,
             r.version, r.created_at, e.res->>'state', coalesce((e.res->>'effective_value_ref') = r.id::text, false),
             CASE WHEN (e.res->>'effective_value_ref') = r.id::text THEN e.res->>'valid_until' END
        FROM rows r JOIN eff e ON e.ek=r.entity_kind AND e.ak=r.attribute_key
       ORDER BY r.entity_kind, r.attribute_key, r.version DESC
       LIMIT 500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_profile_catalog: latest body from migrations/069_ui03_configuration_and_profile_reads.sql (any-of action proofs)
CREATE OR REPLACE FUNCTION api.ui_profile_catalog(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, label text, version text, state text, business_id uuid, profile_version_id uuid, created_at timestamptz,
               effective_from timestamptz, effective_to timestamptz, result text, reasons text[], previewed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['ComposeProfile','PreviewActivation','ActivateProfile'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'BUSINESS'::text, b.id, b.name::text, b.version::text, b.state::text, NULL::uuid, b.profile_version_id, b.created_at, NULL::timestamptz,
             NULL::timestamptz, NULL::text, NULL::text[], NULL::boolean
        FROM org.business b WHERE b.tenant_id=p_tenant
      UNION ALL
      SELECT 'PROFILE', v.id, v.profile_key, v.version::text, v.state, NULL, NULL, v.created_at, NULL, NULL, NULL, NULL, NULL
        FROM pro.profile_version v
      UNION ALL
      SELECT 'PACK', k.id, k.pack_key, k.revision::text, k.state, NULL, NULL, k.created_at, NULL, NULL, NULL, NULL, NULL
        FROM pro.pack_version k WHERE k.tenant_id=p_tenant
      UNION ALL
      SELECT 'METHOD', d.id, d.version_key, d.schema_version, NULL, NULL, NULL, NULL, d.effective_from, d.effective_to, NULL, NULL, NULL
        FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.family_key='method_version_ref'
      UNION ALL
      SELECT 'PLAN', p.id, NULL, p.version::text, p.state, p.business_id, p.profile_version_id, p.created_at, p.effective_from, NULL,
             p.manifest->>'result',
             CASE WHEN jsonb_typeof(p.manifest->'reasons')='array'
                  THEN ARRAY(SELECT x FROM jsonb_array_elements_text(p.manifest->'reasons') x) END,
             p.preview_hash IS NOT NULL
        FROM pro.activation_plan p WHERE p.tenant_id=p_tenant
      ORDER BY 1, 8 DESC NULLS LAST, 2
      LIMIT 1000;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_parties: latest body from migrations/070_ui04_master_data_reads.sql (one action proof)
CREATE OR REPLACE FUNCTION api.ui_parties(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (id uuid, party_code text, name text, party_kind text, state text, created_at timestamptz, roles text[], roles_later text[],
               roles_ended text[], role_until timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT api._ui_owner_reads(p_subject, p_tenant, p_scope) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'RegisterParty'); END IF;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      SELECT p.id, p.party_code, p.name, p.party_kind, p.state, p.created_at,
             ARRAY(SELECT DISTINCT r.role_key FROM mdm.party_role r WHERE r.tenant_id=p_tenant AND r.party_id=p.id
                     AND r.valid_from <= at AND (r.valid_to IS NULL OR r.valid_to > at) ORDER BY 1),
             ARRAY(SELECT DISTINCT r.role_key FROM mdm.party_role r WHERE r.tenant_id=p_tenant AND r.party_id=p.id AND r.valid_from > at ORDER BY 1),
             ARRAY(SELECT DISTINCT r.role_key FROM mdm.party_role r WHERE r.tenant_id=p_tenant AND r.party_id=p.id AND r.valid_to <= at ORDER BY 1),
             (SELECT min(r.valid_to) FROM mdm.party_role r WHERE r.tenant_id=p_tenant AND r.party_id=p.id
                AND r.valid_from <= at AND r.valid_to > at)
        FROM mdm.party p WHERE p.tenant_id=p_tenant
       ORDER BY p.created_at DESC, p.id
       LIMIT 500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_item_master: latest body from migrations/070_ui04_master_data_reads.sql (any-of action proofs)
CREATE OR REPLACE FUNCTION api.ui_item_master(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, code text, label text, state text, created_at timestamptz, item_kind text, base_uom_id uuid, base_unit text,
               dimension text, unit_precision integer, from_uom_id uuid, from_unit text, to_uom_id uuid, to_unit text, item_id uuid, item_label text,
               numerator text, denominator text, rounding text, effective_from timestamptz, in_effect boolean, scheme text, scope_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['RegisterItem','PublishConversion','RegisterBarcode'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      WITH u AS (SELECT * FROM mdm.unit x WHERE x.tenant_id=p_tenant),
           i AS (SELECT * FROM mdm.item x WHERE x.tenant_id=p_tenant)
      SELECT 'ITEM'::text, i.id, i.item_code, i.name, i.state, i.created_at, i.kind, i.base_uom_id, (SELECT u.unit_code FROM u WHERE u.id=i.base_uom_id),
             NULL::text, NULL::integer, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text,
             NULL::timestamptz, NULL::boolean, NULL::text, NULL::uuid
        FROM i
      UNION ALL
      SELECT 'UNIT', u.id, u.unit_code, u.unit_code, NULL, u.created_at, NULL, NULL, NULL, u.dimension, u."precision"::integer, NULL, NULL, NULL, NULL, NULL,
             NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
        FROM u
      UNION ALL
      SELECT 'CONVERSION', c.id, NULL, NULL, NULL, c.created_at, NULL, NULL, NULL, NULL, NULL, c.from_uom_id, (SELECT u.unit_code FROM u WHERE u.id=c.from_uom_id),
             c.to_uom_id, (SELECT u.unit_code FROM u WHERE u.id=c.to_uom_id), c.item_id, (SELECT i.name FROM i WHERE i.id=c.item_id),
             trim_scale(c.numerator)::text, trim_scale(c.denominator)::text, c.rounding, c.effective_from,
             c.effective_from <= at AND NOT EXISTS (SELECT FROM mdm.conversion n WHERE n.tenant_id=p_tenant AND n.from_uom_id=c.from_uom_id
               AND n.to_uom_id=c.to_uom_id AND n.item_id IS NOT DISTINCT FROM c.item_id AND n.effective_from > c.effective_from AND n.effective_from <= at),
             NULL, NULL
        FROM mdm.conversion c WHERE c.tenant_id=p_tenant
      UNION ALL
      SELECT 'BARCODE', b.id, b.code, (SELECT i.name FROM i WHERE i.id=b.item_id), b.state, b.created_at, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
             NULL, NULL, b.item_id, (SELECT i.name FROM i WHERE i.id=b.item_id), NULL, NULL, NULL, NULL, NULL, b.scheme, b.scope_id
        FROM mdm.barcode_alias b WHERE b.tenant_id=p_tenant
      ORDER BY 1, 6 DESC, 2
      LIMIT 2000;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_paper_forms: latest body from migrations/071_ui05_capture_duplicate_opening_reads.sql (one action proof)
CREATE OR REPLACE FUNCTION api.ui_paper_forms(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, form_key text, revision integer, scope_id uuid, form_name text, effective_from timestamptz, in_force boolean,
               can_capture boolean, form_hash text, fields jsonb, form_version_id uuid, origin_id text, occurred_at timestamptz, capture_state text,
               dedup_case_id uuid, facts jsonb, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz; scopes uuid[]; allowed uuid[] := '{}'; x uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT api._ui_owner_reads(p_subject, p_tenant, p_scope) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'CaptureOccurrence'); END IF;
    -- the scopes of the forms, then the caller's own proof at each (outside the audit context, as the writer proves)
    PERFORM api._aud_context(p_tenant);
    SELECT coalesce(array_agg(DISTINCT f.scope_id), '{}') INTO scopes FROM ops.paper_form_version f WHERE f.tenant_id=p_tenant;
    PERFORM set_config('c10.aud_tenant', '', true);
    FOREACH x IN ARRAY scopes LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, x, 'CaptureOccurrence'); allowed := allowed || x;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      SELECT 'FORM'::text, f.id, f.form_key, f.revision::integer, f.scope_id, f.field_schema->>'schema_version', f.effective_from, g.in_force,
             g.in_force AND (f.field_schema->'allowed_action_keys') ? 'CaptureOccurrence' AND f.scope_id = ANY(allowed),
             api._payload_hash(f.field_schema)::text,
             (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('key', e.value->'key', 'kind', e.value->'kind', 'label_key', e.value->'label_key',
                      'required', e.value->'required', 'sensitive', e.value->'sensitive', 'allowed_values', e.value->'allowed_values',
                      'precision', e.value->'precision', 'unit_key', e.value->'unit_key')) ORDER BY e.ordinality), '[]'::jsonb)
                FROM jsonb_array_elements(f.field_schema->'fields') WITH ORDINALITY e),
             NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, NULL::uuid, NULL::jsonb, f.created_at
        FROM ops.paper_form_version f
        CROSS JOIN LATERAL (SELECT f.effective_from <= at AND NOT EXISTS (SELECT FROM ops.paper_form_version y WHERE y.tenant_id=p_tenant
                 AND y.scope_id=f.scope_id AND y.form_key=f.form_key AND y.revision > f.revision AND y.effective_from <= at) AS in_force) g
       WHERE f.tenant_id=p_tenant;
    -- captures: the newest 200 receipts drive; each looks up its own occurrence and form (per-row index lookups, whatever the statistics)
    RETURN QUERY
      WITH fv AS MATERIALIZED (SELECT f.id, f.form_key, f.revision, f.field_schema FROM ops.paper_form_version f WHERE f.tenant_id=p_tenant),
           c AS MATERIALIZED (SELECT c.id, c.occurrence_id, c.scope_id, c.created_at, c.result_projection FROM ops.command_receipt c
                               WHERE c.tenant_id=p_tenant AND c.action_key='CaptureOccurrence' ORDER BY c.created_at DESC, c.id LIMIT 200)
      SELECT 'CAPTURE'::text, c.occurrence_id, f.form_key, f.revision::integer, c.scope_id, f.field_schema->>'schema_version', NULL::timestamptz, NULL::boolean,
             NULL::boolean, NULL::text, NULL::jsonb, f.id, o.origin_id, o.occurred_at,
             c.result_projection->>'state', (c.result_projection->>'dedup_case_id')::uuid,
             api._ui_form_facts(f.field_schema, c.result_projection->'actual_facts'->'values', false), c.created_at
        FROM c
        CROSS JOIN LATERAL (SELECT x.origin_id, x.occurred_at FROM ops.occurrence x WHERE x.tenant_id=p_tenant AND x.id=c.occurrence_id LIMIT 1) o
        JOIN fv f ON f.id::text = c.result_projection->>'form_version_id'
       ORDER BY c.created_at DESC, c.occurrence_id;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_duplicate_cases: latest body from migrations/071_ui05_capture_duplicate_opening_reads.sql (any-of action proofs)
CREATE OR REPLACE FUNCTION api.ui_duplicate_cases(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (id uuid, state text, decision text, reason text, form_version_id uuid, form_name text, first_occurrence_id uuid, first_origin text,
               first_at timestamptz, second_occurrence_id uuid, second_origin text, second_at timestamptz, identity jsonb, can_resolve boolean,
               created_at timestamptz, updated_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; scopes uuid[]; allowed uuid[] := '{}'; x uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['ResolveDuplicate','CaptureOccurrence'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT coalesce(array_agg(DISTINCT r.scope_id), '{}') INTO scopes FROM ops.dedup_case k
      JOIN ops.command_receipt r ON r.tenant_id=p_tenant AND r.id=k.opened_receipt_id WHERE k.tenant_id=p_tenant AND k.state='OPEN';
    PERFORM set_config('c10.aud_tenant', '', true);
    FOREACH x IN ARRAY scopes LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, x, 'ResolveDuplicate'); allowed := allowed || x;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    -- the newest 200 cases drive (open first); each looks up its own receipts, occurrences and form (per-row index lookups)
    RETURN QUERY
      WITH fv AS MATERIALIZED (SELECT f.id, f.field_schema FROM ops.paper_form_version f WHERE f.tenant_id=p_tenant),
           k AS MATERIALIZED (SELECT * FROM ops.dedup_case x WHERE x.tenant_id=p_tenant ORDER BY (x.state = 'OPEN') DESC, x.created_at DESC, x.id LIMIT 200)
      SELECT k.id, k.state, k.decision, k.reason, f.id, f.field_schema->>'schema_version',
             k.first_occurrence_id, o1.origin_id, o1.occurred_at, k.second_occurrence_id, o2.origin_id, o2.occurred_at,
             api._ui_form_facts(f.field_schema, c1.result_projection->'actual_facts'->'values', true),
             k.state = 'OPEN' AND o.scope_id = ANY(allowed), k.created_at, k.updated_at
        FROM k
        CROSS JOIN LATERAL (SELECT r.scope_id, r.result_projection->>'form_version_id' AS fid FROM ops.command_receipt r
                             WHERE r.tenant_id=p_tenant AND r.id=k.opened_receipt_id LIMIT 1) o
        CROSS JOIN LATERAL (SELECT x.origin_id, x.occurred_at FROM ops.occurrence x WHERE x.tenant_id=p_tenant AND x.id=k.first_occurrence_id LIMIT 1) o1
        CROSS JOIN LATERAL (SELECT x.origin_id, x.occurred_at FROM ops.occurrence x WHERE x.tenant_id=p_tenant AND x.id=k.second_occurrence_id LIMIT 1) o2
        LEFT JOIN LATERAL (SELECT r.result_projection FROM ops.command_receipt r WHERE r.tenant_id=p_tenant AND r.action_key='CaptureOccurrence'
                            AND r.occurrence_id=k.first_occurrence_id LIMIT 1) c1 ON true
        LEFT JOIN fv f ON f.id::text = o.fid
       ORDER BY (k.state = 'OPEN') DESC, k.created_at DESC, k.id;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_review_queue: latest body from migrations/073_ui08_review_queue.sql (one action proof)
CREATE OR REPLACE FUNCTION api.ui_review_queue(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, action_key text, amount text, currency text, state text, stage_key text, stage_assignment_id uuid,
               route_version_id uuid, request_version bigint, request_payload_hash text, required integer, approvals integer, valid_until timestamptz, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); me uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT api._ui_owner_reads(p_subject, p_tenant, p_scope) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'ReviewAction'); END IF;
    SELECT a.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) a LIMIT 1;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'REQUEST'::text, r.id, r.action_key, r.payload->>'amount', r.payload->>'currency', r.state, s.stage_key, s.id,
             coalesce(s.genesis_route_id, s.policy_version_id), r.version, r.payload_hash::text, s.required_reviewer_count::integer,
             (SELECT count(*)::integer FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.stage_assignment_id=s.id AND d.decision='APPROVE'),
             (SELECT b.valid_until FROM pol.review_intent_binding b WHERE (b.tenant_id, b.request_id) = (p_tenant, r.id)), r.created_at
        FROM pol.action_request r
        JOIN LATERAL (SELECT s.* FROM pol.approval_stage_assignment s WHERE s.tenant_id=p_tenant AND s.request_id=r.id AND s.state='PENDING'
                       ORDER BY s.stage_order LIMIT 1) s ON true
       WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope
         AND EXISTS (SELECT FROM pol.review_intent_binding b WHERE (b.tenant_id,b.request_id)=(p_tenant,r.id) AND b.valid_until>clock_timestamp())
         AND NOT EXISTS (SELECT FROM pol.approval_stage_assignment p WHERE (p.tenant_id,p.request_id)=(p_tenant,r.id)
                         AND p.stage_order<s.stage_order AND p.state<>'APPROVED')
         AND r.state IN ('SUBMITTED','PENDING') AND r.requested_by IS DISTINCT FROM me
         AND NOT EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.stage_assignment_id=s.id AND d.reviewer_id=me)
       ORDER BY r.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_business_hierarchy: latest body from migrations/074_ui09_business_hierarchy_reads.sql (any-of action proofs)
CREATE OR REPLACE FUNCTION api.ui_business_hierarchy(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, parent_id uuid, label text, code text, subkind text, state text, version bigint, currency text,
               parent_location_id uuid, effective_from timestamptz, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['ProvisionLegalEntity','ProvisionBusiness','TransitionBusinessLifecycle','ConfigureLocation','CreateSite','PauseSite',
                             'ResumeSite','CloseSite'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      SELECT 'ENTITY'::text, e.id, NULL::uuid, e.legal_name::text, e.jurisdiction_key::text, NULL::text, e.state::text, e.version, e.base_currency::text,
             NULL::uuid, e.effective_from, e.created_at
        FROM org.legal_entity e WHERE e.tenant_id=p_tenant
      UNION ALL
      SELECT 'BUSINESS', b.id,
             (SELECT be.entity_id FROM org.business_entity be WHERE be.tenant_id=p_tenant AND be.business_id=b.id AND be.valid_from<=at
                 AND (be.valid_to IS NULL OR be.valid_to>at) ORDER BY be.valid_from DESC LIMIT 1),
             b.name, NULL, (SELECT v.profile_key FROM pro.profile_version v WHERE v.id=b.profile_version_id), b.state, b.version, NULL, NULL,
             (SELECT min(r.valid_from) FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='BUSINESS' AND r.business_id=b.id), b.created_at
        FROM org.business b WHERE b.tenant_id=p_tenant
      UNION ALL
      SELECT 'SITE', s.id, s.business_id, s.name, s.site_code, s.site_kind,
             CASE l.kind WHEN 'PAUSE' THEN 'PAUSED' WHEN 'CLOSE' THEN 'CLOSED' ELSE 'ACTIVE' END, coalesce(l.seq, 0)::bigint, NULL, NULL,
             s.effective_from, s.created_at
        FROM org.site s
        LEFT JOIN LATERAL (SELECT x.seq, x.kind FROM org.site_lifecycle x WHERE x.tenant_id=p_tenant AND x.site_id=s.id ORDER BY x.seq DESC LIMIT 1) l ON true
       WHERE s.tenant_id=p_tenant
      UNION ALL
      SELECT 'LOCATION', o.id, o.site_id, o.location_code, NULL, o.kind, o.state, o.version, NULL, o.parent_location_id, o.effective_from, o.created_at
        FROM org.location o WHERE o.tenant_id=p_tenant
      UNION ALL
      SELECT 'PROFILE', v.id, NULL, v.profile_key, NULL, NULL, v.state, v.version::bigint, NULL, NULL, NULL, v.created_at
        FROM pro.profile_version v WHERE v.state IN ('READY','PUBLISHED')
      UNION ALL
      (SELECT 'EVIDENCE', x.id, NULL, x.media_type, NULL, NULL, NULL, NULL, NULL, NULL, x.captured_at, x.created_at
         FROM ops.evidence_artifact x WHERE x.tenant_id=p_tenant ORDER BY x.created_at DESC, x.id LIMIT 200);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_reviewer_roles: latest body from migrations/075_ui10_reviewer_roles_reads.sql (any-of action proofs)
CREATE OR REPLACE FUNCTION api.ui_reviewer_roles(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, reviewer_role text, role_kind text, principal_id uuid, operation text, version integer, valid_from timestamptz,
               valid_to timestamptz, holds_role boolean, reason text, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['RegisterRoleKey','AssignRoleKey'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      SELECT 'ROLE'::text, k.id, k.role_key, k.role_kind, NULL::uuid, NULL::text, NULL::integer, NULL::timestamptz, NULL::timestamptz,
             NULL::boolean, NULL::text, k.registered_at
        FROM iam.role_key k WHERE k.tenant_id=p_tenant
      UNION ALL
      SELECT 'ASSIGNMENT', h.id, k.role_key, k.role_kind, h.principal_id, h.operation, h.version, h.valid_from, h.valid_to,
             h.operation='ASSIGN' AND h.valid_from<=at AND (h.valid_to IS NULL OR at<h.valid_to), h.reason, h.recorded_at
        FROM (SELECT DISTINCT ON (x.role_key_id, x.principal_id) x.* FROM iam.role_assignment x
               WHERE x.tenant_id=p_tenant AND x.scope_id=p_scope ORDER BY x.role_key_id, x.principal_id, x.version DESC) h
        JOIN iam.role_key k ON (k.tenant_id,k.id)=(p_tenant,h.role_key_id)
      UNION ALL
      SELECT 'MEMBER', m.id, NULL, NULL, m.principal_id, NULL, NULL, m.valid_from, m.valid_to, true, NULL, m.created_at
        FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id
       WHERE m.tenant_id=p_tenant AND m.scope_id=p_scope AND m.state='ACTIVE' AND p.state='ACTIVE' AND m.valid_from<=at AND (m.valid_to IS NULL OR at<m.valid_to);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_devices: latest body from migrations/076_ui11_device_reads.sql (any-of action proofs)
CREATE OR REPLACE FUNCTION api.ui_devices(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, principal_id uuid, device_key text, fingerprint_prefix text, state text, version bigint, valid_from timestamptz,
               valid_to timestamptz, revoked_at timestamptz, own_device boolean, reason text, queue_disposition text, remote_wipe text, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; m record;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['EnrollDevice','RevokeDevice'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO m FROM iam._tenant_actor(p_subject, p_tenant);
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'SELF'::text, NULL::uuid, m.principal_id, NULL::text, NULL::text, NULL::text, NULL::bigint, NULL::timestamptz, NULL::timestamptz,
             NULL::timestamptz, true, NULL::text, NULL::text, NULL::text, NULL::timestamptz
       WHERE m.principal_id IS NOT NULL
      UNION ALL
      SELECT 'DEVICE', d.id, d.principal_id, d.device_key, left(d.public_key_fingerprint::text, 12), d.state, d.version, d.valid_from, d.valid_to,
             d.revoked_at, d.principal_id = m.principal_id, r.reason, r.queue_disposition, r.remote_wipe, d.created_at
        FROM iam.enrolled_device d
        LEFT JOIN iam.device_revision r ON r.tenant_id=d.tenant_id AND r.device_id=d.id AND r.kind='REVOKE'
       WHERE d.tenant_id=p_tenant;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_b04_treasury: latest body from migrations/101_ui07_b04_treasury_reads.sql (any-of action proofs)
CREATE OR REPLACE FUNCTION api.ui_b04_treasury(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, entity_id uuid, period_id uuid, budget_envelope_id uuid, party_id uuid, label text, purpose_key text,
               amount text, remaining text, currency text, version bigint, state text, is_current boolean, open_amount text, headroom text,
               action_key text, review_id uuid, used boolean, mine boolean, valid_from timestamptz, valid_to timestamptz, expires_at timestamptz,
               created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; me uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['PublishBudget','ReserveHeadroom','ReleaseCommitment','PublishCreditPolicy'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT a.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) a LIMIT 1;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'ENTITY'::text, l.id, l.id, NULL::uuid, NULL::uuid, NULL::uuid, l.legal_name, NULL::text, NULL::text, NULL::text, l.base_currency::text,
             NULL::bigint, l.state, NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, NULL::timestamptz,
             NULL::timestamptz, NULL::timestamptz, l.created_at
        FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.state='ACTIVE';
    RETURN QUERY
      SELECT 'PERIOD'::text, f.id, f.entity_id, f.id, NULL::uuid, NULL::uuid, f.starts_on::text || ' – ' || f.ends_on::text, NULL::text, NULL::text, NULL::text,
             NULL::text, f.version, f.state, NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean,
             NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, f.created_at
        FROM fin.fiscal_period f WHERE f.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'BUDGET'::text, b.id, b.entity_id, b.period_id, b.id, NULL::uuid,
             l.legal_name || ' · ' || f.starts_on::text || ' – ' || f.ends_on::text || ' · ' || b.purpose_key, b.purpose_key,
             trim_scale(b.approved_amount)::text, NULL::text, b.currency::text, b.version, b.state, cur.is_current,
             trim_scale(o.open)::text, trim_scale(b.approved_amount - o.open)::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean,
             NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, b.created_at
        FROM tre.budget_envelope b
        JOIN org.legal_entity l ON (l.tenant_id, l.id) = (b.tenant_id, b.entity_id)
        JOIN fin.fiscal_period f ON (f.tenant_id, f.id) = (b.tenant_id, b.period_id)
        CROSS JOIN LATERAL (SELECT NOT EXISTS (SELECT FROM tre.budget_envelope y WHERE (y.tenant_id, y.entity_id, y.period_id, y.purpose_key)
                 = (b.tenant_id, b.entity_id, b.period_id, b.purpose_key) AND y.version > b.version) AS is_current) cur
        CROSS JOIN LATERAL (SELECT tre.open_commitments(p_tenant, b.entity_id, b.period_id, b.purpose_key) AS open) o
       WHERE b.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'COMMITMENT'::text, c.id, c.entity_id, NULL::uuid, ev.budget_envelope_id, NULL::uuid,
             coalesce((SELECT b.purpose_key || ' · v' || b.version FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=c.purpose_ref), c.purpose_ref_kind),
             NULL::text, trim_scale(c.amount)::text, trim_scale(tre.commitment_remaining(p_tenant, c.id))::text, c.currency::text, c.version, c.state,
             NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, NULL::timestamptz, NULL::timestamptz,
             c.expires_at, c.created_at
        FROM tre.spend_commitment c
        CROSS JOIN LATERAL (SELECT e.budget_envelope_id FROM tre.commitment_event e WHERE e.tenant_id=p_tenant AND e.commitment_id=c.id
                             ORDER BY e.event_ordinal LIMIT 1) ev
       WHERE c.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'CREDIT'::text, c.id, NULL::uuid, NULL::uuid, NULL::uuid, c.party_id, p.name, NULL::text, trim_scale(c.credit_limit)::text, NULL::text,
             c.currency, c.version, c.state, NULL::boolean, NULL::text, NULL::text, NULL::text, c.review_id, NULL::boolean, NULL::boolean,
             c.valid_from, c.valid_to, NULL::timestamptz, c.created_at
        FROM tre.credit_policy c JOIN mdm.party p ON (p.tenant_id, p.id) = (c.tenant_id, c.party_id)
       WHERE c.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'APPROVAL'::text, r.id, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text, NULL::text, r.payload->>'amount', NULL::text,
             r.payload->>'currency', r.version, r.state, NULL::boolean, NULL::text, NULL::text, r.action_key,
             (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state='APPROVED'
               ORDER BY d.reviewed_at DESC, d.id LIMIT 1),
             EXISTS (SELECT FROM pol.effect_enforcement e WHERE e.tenant_id=p_tenant AND e.approval_request_id=r.id),
             r.requested_by = me, NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, r.created_at
        FROM pol.action_request r
       WHERE r.tenant_id=p_tenant AND r.action_key IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy') AND r.payload ? 'effect_digest'
       ORDER BY r.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_b04_books: latest body from migrations/102_ui13_b04_books_reads.sql (any-of action proofs)
CREATE OR REPLACE FUNCTION api.ui_b04_books(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, entity_id uuid, definition_id uuid, label text, action_key text, state text, currency text, account_kind text,
               revision bigint, accounts integer, starts_on text, ends_on text, effective_from text, review_id uuid, used boolean, mine boolean,
               version bigint, valid_from timestamptz, valid_to timestamptz, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; me uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['DefineFiscalPeriod','PublishChartOfAccounts'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x LIMIT 1;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'ENTITY'::text, l.id, l.id, NULL::uuid, l.legal_name, NULL::text, l.state, l.base_currency::text, NULL::text,
             (SELECT count(*) FROM fin.account_plan p WHERE p.tenant_id=p_tenant AND p.entity_id=l.id)::bigint, NULL::integer, NULL::text, NULL::text,
             NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, l.version, NULL::timestamptz, NULL::timestamptz, l.created_at
        FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.state='ACTIVE';
    RETURN QUERY
      SELECT 'PERIOD'::text, f.id, f.entity_id, NULL::uuid, l.legal_name || ' · ' || f.starts_on::text || ' – ' || f.ends_on::text, NULL::text, f.state, NULL::text, NULL::text,
             NULL::bigint, NULL::integer, f.starts_on::text, f.ends_on::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, f.version,
             NULL::timestamptz, NULL::timestamptz, f.created_at
        FROM fin.fiscal_period f JOIN org.legal_entity l ON (l.tenant_id, l.id) = (f.tenant_id, f.entity_id) WHERE f.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'CHART'::text, d.id, NULL::uuid, d.id, d.version_key, NULL::text,
             CASE WHEN d.effective_from > clock_timestamp() THEN 'FUTURE' WHEN d.effective_to IS NOT NULL AND d.effective_to <= clock_timestamp() THEN 'ENDED' ELSE 'CURRENT' END,
             NULL::text, NULL::text, NULL::bigint, n.accounts, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean,
             NULL::bigint, d.effective_from, d.effective_to, NULL::timestamptz
        FROM pol.registered_definition d
        CROSS JOIN LATERAL (SELECT CASE WHEN jsonb_typeof(b.doc->'accounts')='array' THEN jsonb_array_length(b.doc->'accounts') END AS accounts
                              FROM (SELECT api._ui_b04_json(e.object_bytes) AS doc FROM ops.evidence_artifact e
                                     WHERE e.tenant_id=p_tenant AND e.id=d.definition_artifact_id) b) n
       WHERE d.tenant_id=p_tenant AND d.family_key='account_definition_ref' AND d.schema_version='b04.chart_of_accounts.r1';
    RETURN QUERY
      SELECT 'PLAN'::text, p.id, p.entity_id, p.account_definition_ref, d.version_key, NULL::text, p.state, NULL::text, NULL::text, p.revision::bigint,
             NULL::integer, NULL::text, NULL::text, p.effective_from::text, p.review_id, NULL::boolean, NULL::boolean, p.version::bigint,
             NULL::timestamptz, NULL::timestamptz, p.created_at
        FROM fin.account_plan p LEFT JOIN pol.registered_definition d ON (d.tenant_id, d.id) = (p.tenant_id, p.account_definition_ref)
       WHERE p.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'ACCOUNT'::text, c.id, c.entity_id, NULL::uuid, l.legal_name || ' · ' || c.account_code, NULL::text, c.state, c.currency::text, c.account_kind, NULL::bigint,
             NULL::integer, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, c.version::bigint, NULL::timestamptz,
             NULL::timestamptz, c.created_at
        FROM fin.account c JOIN org.legal_entity l ON (l.tenant_id, l.id) = (c.tenant_id, c.entity_id) WHERE c.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'APPROVAL'::text, r.id, CASE WHEN (r.payload->'requested_payload'->>'entity_id') COLLATE "C" ~ '^[0-9a-f-]{36}$' THEN (r.payload->'requested_payload'->>'entity_id')::uuid END,
             CASE WHEN (r.payload->'requested_payload'->>'account_definition_ref') COLLATE "C" ~ '^[0-9a-f-]{36}$' THEN (r.payload->'requested_payload'->>'account_definition_ref')::uuid END,
             NULL::text, r.action_key, r.state, NULL::text, NULL::text,
             CASE WHEN jsonb_typeof(r.payload->'requested_payload'->'revision')='number' THEN (r.payload->'requested_payload'->>'revision')::bigint END,
             NULL::integer, r.payload->'requested_payload'->>'starts_on', r.payload->'requested_payload'->>'ends_on',
             r.payload->'requested_payload'->>'effective_from',
             (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state IN ('APPROVED','ADOPTED')
               ORDER BY d.reviewed_at DESC, d.id LIMIT 1),
             r.state='ADOPTED', r.requested_by = me, r.version, NULL::timestamptz, NULL::timestamptz, r.created_at
        FROM pol.action_request r
       WHERE r.tenant_id=p_tenant AND r.action_key IN ('DefineFiscalPeriod','PublishChartOfAccounts') AND r.payload->>'family_key'='NONMONETARY_REQUEST'
       ORDER BY r.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- api.ui_grant_places: latest body from migrations/109_uib02a_grant_places.sql (root GrantAuthority fact)
CREATE OR REPLACE FUNCTION api.ui_grant_places(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, scope_id uuid, scope_kind text, label text, entity_id uuid, business_id uuid, site_id uuid, location_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); m record; at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO m FROM iam._tenant_actor(p_subject, p_tenant);
    IF m.principal_id IS NULL OR m.root_id<>p_scope THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    IF coalesce(iam.root_grant_fact(p_subject, p_tenant, p_scope, 'GrantAuthority'), '')<>'ROOT_ALLOW_FACT' AND NOT api._ui_owner_reads(p_subject, p_tenant, p_scope) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      SELECT p.kind, p.id, p.scope_kind, p.label, p.entity_id, p.business_id, p.site_id, p.location_id
        FROM (SELECT 'PLACE'::text AS kind, r.id, r.scope_kind::text AS scope_kind,
                     CASE r.scope_kind
                       WHEN 'ENTITY' THEN (SELECT e.legal_name FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=r.entity_id)
                       WHEN 'BUSINESS' THEN (SELECT b.name FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=r.business_id)
                       WHEN 'SITE' THEN (SELECT s.name||' · '||s.site_code FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=r.site_id)
                       WHEN 'LOCATION' THEN (SELECT s.name||' › '||o.location_code FROM org.location o JOIN org.site s ON s.tenant_id=o.tenant_id AND s.id=o.site_id
                                              WHERE o.tenant_id=p_tenant AND o.id=r.location_id) END::text AS label,
                     r.entity_id, r.business_id, r.site_id, r.location_id
                FROM iam.scope_registry r
               WHERE r.tenant_id=p_tenant AND r.scope_kind<>'TENANT' AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to)
                 AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, r.id))) p
       ORDER BY array_position(ARRAY['ENTITY','BUSINESS','SITE','LOCATION'], p.scope_kind), p.label COLLATE "C", p.id
       LIMIT 500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
