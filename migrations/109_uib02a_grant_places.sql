-- 109 (K-3 slice UI-B02A-PLACES; reserved on the Migration numbers issue #113 for PR #109; was the provisional ui/migrations/UI-NNN file, moved
-- here byte-for-byte in its SQL so canonical CI applies it, review N-081 MUST 1). Creates one new read function; replaces nothing.
-- CORE 10 B02/B03 catch-up (CLAUDE-DUET-mb, issue #108): the place list for "Give authority for one branch or site" (C-001 GrantAuthority,
-- 051 api.grant_authority with a scope_id below the tenant root; R-08 inheritance OFF, so the grant authorizes exactly that place).
-- Read-only. Same rules as UI-01..UI-12: SECURITY DEFINER owned by c10_definer, 040 subject binding, READ COMMITTED, writes nothing, exact
-- tenant root, EXECUTE for c10_app_writer only, refusal 42501 'authority held' (no existence oracle). The audit tenant context (049 H2) is set
-- for the read and restored on return. Rows carry no provider subject, payload hash or idempotency key.
-- Gate: the caller is a current member at the tenant root AND holds a current ROOT grant fact for GrantAuthority there, the same test the 051
-- writer makes through 040 api._prove (iam.root_grant_fact = ROOT_ALLOW_FACT; a delegated GrantAuthority is not enough to grant without a
-- parent, so its holder is not shown a form the writer would refuse). The writer re-checks everything.
-- Rows (kind PLACE): every scope below the root (ENTITY / BUSINESS / SITE / LOCATION) that is current now and whose whole 051 scope chain is
-- current (iam.scope_chain), i.e. exactly the places api.grant_authority would accept; the label is the place's own name (as UI-12), a
-- location with its site's name so two shelves with one code at two sites can be told apart. Rows come by level, then by name; at most 500.
CREATE FUNCTION api.ui_grant_places(p_subject text, p_tenant uuid, p_scope uuid)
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
    IF coalesce(iam.root_grant_fact(p_subject, p_tenant, p_scope, 'GrantAuthority'), '')<>'ROOT_ALLOW_FACT' THEN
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
ALTER FUNCTION api.ui_grant_places(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_grant_places(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_grant_places(text, uuid, uuid) TO c10_app_writer;
