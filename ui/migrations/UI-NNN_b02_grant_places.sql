-- UI-NNN (PROVISIONAL, UNNUMBERED: the Lead assigns the migration number at integration and moves this file into migrations/).
-- CORE 10 B02/B03 catch-up (CLAUDE-DUET-mb, issue #108): the place list for "Give authority for one branch or site" (C-001 GrantAuthority,
-- 051 api.grant_authority with a scope_id below the tenant root; R-08 inheritance OFF, so the grant authorizes exactly that place).
-- Read-only. Same rules as UI-01..UI-12: SECURITY DEFINER owned by c10_definer, 040 subject binding, READ COMMITTED, writes nothing, exact
-- tenant root, EXECUTE for c10_app_writer only, refusal 42501 'authority held' (no existence oracle). The audit tenant context (049 H2) is set
-- for the read and restored on return. Rows carry no provider subject, payload hash or idempotency key.
-- Gate: the caller is a current member at the tenant root AND holds a current ALLOW fact for GrantAuthority at that root (the 051 writer
-- admits a root grant without a parent only from such a holder, api._prove at actor.root_id). The writer re-checks everything.
-- Rows (kind PLACE): every scope below the root (ENTITY / BUSINESS / SITE / LOCATION) that is current now and whose whole 051 scope chain is
-- current (iam.scope_chain), i.e. exactly the places api.grant_authority would accept; the label is the place's own name (as UI-12).
CREATE FUNCTION api.ui_grant_places(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, scope_id uuid, scope_kind text, label text, entity_id uuid, business_id uuid, site_id uuid, location_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); m record; g record; at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO m FROM iam._tenant_actor(p_subject, p_tenant);
    IF m.principal_id IS NULL OR m.root_id<>p_scope THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT * INTO g FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, 'GrantAuthority');
    IF coalesce(g.fact,'') NOT IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      SELECT 'PLACE'::text, r.id, r.scope_kind::text,
             CASE r.scope_kind
               WHEN 'ENTITY' THEN (SELECT e.legal_name FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=r.entity_id)
               WHEN 'BUSINESS' THEN (SELECT b.name FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=r.business_id)
               WHEN 'SITE' THEN (SELECT s.name||' · '||s.site_code FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=r.site_id)
               WHEN 'LOCATION' THEN (SELECT o.location_code FROM org.location o WHERE o.tenant_id=p_tenant AND o.id=r.location_id) END::text,
             r.entity_id, r.business_id, r.site_id, r.location_id
        FROM iam.scope_registry r
       WHERE r.tenant_id=p_tenant AND r.scope_kind<>'TENANT' AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to)
         AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, r.id))
       ORDER BY r.entity_id NULLS FIRST, r.business_id NULLS FIRST, r.site_id NULLS FIRST, r.location_id NULLS FIRST
       LIMIT 500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
ALTER FUNCTION api.ui_grant_places(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_grant_places(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_grant_places(text, uuid, uuid) TO c10_app_writer;
