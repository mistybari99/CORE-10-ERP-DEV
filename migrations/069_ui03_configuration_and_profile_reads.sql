-- UI-03 (PROVISIONAL, UNNUMBERED: the Lead assigns the migration number at integration). CORE 10 UI thread, slice B02-C.
-- Read-only: the workspace's attribute definitions with what is in effect now (055), for the "Configuration settings" screen, and the
-- profile catalog a ComposeProfile / PreviewActivation holder chooses from (012/013/043), for the "Profile activation preview" screen.
-- Same rules as UI-01/UI-02: SECURITY DEFINER owned by c10_definer, 040 subject binding, READ COMMITTED, writes nothing, exact tenant root,
-- EXECUTE for c10_app_writer only, refusal 42501 'authority held'. The audit tenant context (049 H2) is set for the read and restored on
-- return, as the 055 writers do. Rows carry no provider subject, payload hash, idempotency key or evidence body.

-- Gate: ResolveEffectiveConfiguration at exactly this scope (the 055 resolver's own action; api._prove_scoped inserts nothing). Admission:
-- its own K-5 row ReadAttributeSchemas, MANDATORY as the resolver's class (sas.resource_admission('ReadAttributeSchemas'); registered
-- below, as 059 registers ReadScopedProjection). Each row is one stored attribute
-- version; effective_state / effective_value_ref / valid_until are api._resolve_attribute_schema at now for its (entity_kind, attribute_key)
-- at this scope (the same function api.resolve_effective_configuration returns for attribute.schema), so the screen shows which version
-- is in effect without deciding it.
CREATE FUNCTION api.ui_attribute_schemas(p_subject text, p_tenant uuid, p_scope uuid)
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
    PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'ResolveEffectiveConfiguration');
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
ALTER FUNCTION api.ui_attribute_schemas(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_attribute_schemas(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_attribute_schemas(text, uuid, uuid) TO c10_app_writer;

-- Gate: ComposeProfile, PreviewActivation or ActivateProfile at exactly this scope (the 043 writers' own actions; api._prove_scoped inserts
-- nothing). Rows (kind):
--   BUSINESS  the workspace's businesses (id, name, state) a plan can be composed for;
--   PROFILE   the deployment's profile versions (id, profile_key, version, state);
--   PACK      the workspace's published / retired pack versions (id, pack_key, revision, state);
--   METHOD    the workspace's registered method versions (043 I-2: family 'method_version_ref'; id, version_key, effective_from/to);
--   PLAN      the workspace's activation plans (id, business_id, profile_version_id, state, created_at, result and reasons from the stored
--             manifest, whether a preview is stored). No manifest body, preview hash, payload hash or idempotency key.
CREATE FUNCTION api.ui_profile_catalog(p_subject text, p_tenant uuid, p_scope uuid)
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
    FOREACH a IN ARRAY ARRAY['ComposeProfile','PreviewActivation','ActivateProfile'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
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
ALTER FUNCTION api.ui_profile_catalog(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_profile_catalog(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_profile_catalog(text, uuid, uuid) TO c10_app_writer;

-- K-5 registry (054 sas.action_work_class, insert-only): every api function that calls the resource admission is a registered handler
-- (the canonical census in tests/b02-guards-postgres.mjs, tests/b02-configuration-engine-postgres.mjs K02 and the frozen B03 suite
-- tests/b03-hw1-postgres.mjs HW1-12). api.ui_attribute_schemas admits under its own key with the work class of the read it shows
-- (MANDATORY, as ResolveEffectiveConfiguration 055 and ReadScopedProjection 059).
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReadAttributeSchemas','MANDATORY','{ui_attribute_schemas}','069','UI-03: attribute definitions with the version in effect (a read, as ResolveEffectiveConfiguration)');
