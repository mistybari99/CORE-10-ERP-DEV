-- UI-09 (PROVISIONAL, UNNUMBERED: the Lead assigns the migration number at integration). CORE 10 UI thread, slice B02-E.
-- Read-only: the workspace's business hierarchy for the "Business and sites" screen: legal entities, businesses, sites (with the state and
-- version the 038/042 site writers compute) and locations (050), plus the pick lists those writers need (ready profile versions, the
-- tenant's evidence records by id only).
-- Same rules as UI-01..UI-08: SECURITY DEFINER owned by c10_definer, 040 subject binding, READ COMMITTED, writes nothing, exact tenant root,
-- EXECUTE for c10_app_writer only, refusal 42501 'authority held'. The audit tenant context (049 H2) is set for the read and restored on
-- return. Rows carry no provider subject, payload hash, idempotency key, setup key or evidence body.

-- Gate: any one of the hierarchy and site writers' own actions at exactly this scope (api._prove_scoped inserts nothing):
-- ProvisionLegalEntity, ProvisionBusiness, TransitionBusinessLifecycle, ConfigureLocation, CreateSite, PauseSite, ResumeSite, CloseSite.
-- Rows (kind):
--   ENTITY    org.legal_entity: label = legal name, code = jurisdiction key, currency = base currency, state, version.
--   BUSINESS  org.business: parent = the entity of its current association, label = name, state, version (the 050 lifecycle's
--             expected version), profile = its profile version's key.
--   SITE      org.site: parent = business, label = name, code = site code, subkind = site kind; state and version are the site
--             lifecycle's own: the last event (none -> ACTIVE, PAUSE -> PAUSED, RESUME -> ACTIVE, CLOSE -> CLOSED) and its sequence
--             number (0 before any event), exactly what 042 api._site_event compares the expected version with.
--   LOCATION  org.location: parent = site, label = location code, subkind = kind, parent_location_id.
--   PROFILE   pro.profile_version in READY or PUBLISHED (what ProvisionBusiness accepts): label = profile key, version.
--   EVIDENCE  ops.evidence_artifact of this tenant, newest 200: id, media type, captured time (no body, no object reference). The site and
--             business lifecycle writers take evidence records by id (disposition plan, review, reconciliations); this list lets a person
--             pick one instead of typing an id. It shows nothing else about them.
CREATE FUNCTION api.ui_business_hierarchy(p_subject text, p_tenant uuid, p_scope uuid)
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
    FOREACH a IN ARRAY ARRAY['ProvisionLegalEntity','ProvisionBusiness','TransitionBusinessLifecycle','ConfigureLocation','CreateSite','PauseSite',
                             'ResumeSite','CloseSite'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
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
ALTER FUNCTION api.ui_business_hierarchy(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_business_hierarchy(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_business_hierarchy(text, uuid, uuid) TO c10_app_writer;
