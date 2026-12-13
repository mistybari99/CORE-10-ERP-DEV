-- UI-12 (PROVISIONAL, UNNUMBERED: the Lead assigns the migration number at integration). CORE 10 UI thread, slice B02-H.
-- Read-only: the caller's own working place (051 C/2 context selection) for the "Where I work" screen: where they work now, the places they
-- may switch to, their own grants they may pass on (051 delegation through api.grant_authority) and the members they may pass them to.
-- Same rules as UI-01..UI-11: SECURITY DEFINER owned by c10_definer, 040 subject binding, READ COMMITTED, writes nothing, exact tenant root,
-- EXECUTE for c10_app_writer only, refusal 42501 'authority held'. The audit tenant context (049 H2) is set for the read and restored on
-- return. Rows carry no provider subject, payload hash or idempotency key.

-- Gate: the caller is a current member of the workspace (the rows are their own: their selection, the places their own SwitchContext grant
-- reaches, their own grants). Places are listed only where the 051 resolver gives the caller an ALLOW fact for SwitchContext, so the read
-- never shows a place the caller could not open. iam.resolve_scope_fact and iam.scope_chain write nothing.
-- Rows (kind):
--   CURRENT  the caller's latest context selection: scope_id, scope_kind, label, version, selected_at.
--   PLACE    a current scope (TENANT / ENTITY / BUSINESS / SITE / LOCATION) the caller may switch to: scope_id, scope_kind, label, entity_id,
--            business_id, site_id, location_id (the ids api.switch_context takes).
--   MYGRANT  the caller's own current, delegable ALLOW grants (grant id, action, scope, until): what they may pass on.
--   MEMBER   the other current members (principal_id): who a grant may be passed to. The writer checks everything again.
--   ACTION   the registered SUPPORTED action keys (048 iam.grantable_action: public registry facts, no tenant data): the pick list of
--            "may I do this here?".
CREATE FUNCTION api.ui_work_context(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, scope_id uuid, scope_kind text, label text, entity_id uuid, business_id uuid, site_id uuid, location_id uuid,
               action_key text, principal_id uuid, version integer, valid_from timestamptz, valid_to timestamptz, created_at timestamptz)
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
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      WITH place AS (
        SELECT r.id, r.scope_kind, r.entity_id, r.business_id, r.site_id, r.location_id,
               CASE r.scope_kind
                 WHEN 'TENANT' THEN (SELECT t.name FROM sas.tenant t WHERE t.id=p_tenant)
                 WHEN 'ENTITY' THEN (SELECT e.legal_name FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=r.entity_id)
                 WHEN 'BUSINESS' THEN (SELECT b.name FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=r.business_id)
                 WHEN 'SITE' THEN (SELECT s.name||' · '||s.site_code FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=r.site_id)
                 WHEN 'LOCATION' THEN (SELECT o.location_code FROM org.location o WHERE o.tenant_id=p_tenant AND o.id=r.location_id) END::text AS label
          FROM iam.scope_registry r
         WHERE r.tenant_id=p_tenant AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to))
      SELECT 'CURRENT'::text, h.id, h.scope_id, p.scope_kind, p.label, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text, h.principal_id,
             h.version, NULL::timestamptz, NULL::timestamptz, h.selected_at
        FROM (SELECT x.* FROM iam.context_selection x WHERE x.tenant_id=p_tenant AND x.principal_id=m.principal_id ORDER BY x.version DESC LIMIT 1) h
        LEFT JOIN place p ON p.id=h.scope_id
      UNION ALL
      SELECT 'PLACE', p.id, p.id, p.scope_kind, p.label, p.entity_id, p.business_id, p.site_id, p.location_id, NULL, NULL, NULL, NULL, NULL, NULL
        FROM place p
       WHERE (SELECT f.fact FROM iam.resolve_scope_fact(p_subject, p_tenant, p.id, 'SwitchContext') f)
             IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT')
      UNION ALL
      SELECT 'MYGRANT', g.id, g.scope_id, p.scope_kind, p.label, NULL, NULL, NULL, NULL, g.action_key, NULL, NULL, g.valid_from, g.valid_to, g.created_at
        FROM iam.authority_grant g
        JOIN iam.grant_terms gt ON (gt.tenant_id, gt.grant_id)=(p_tenant, g.id) AND gt.delegable
        LEFT JOIN place p ON p.id=g.scope_id
       WHERE g.tenant_id=p_tenant AND g.membership_id=m.membership_id AND g.effect='ALLOW' AND g.revoked_at IS NULL
         AND g.valid_from<=at AND (g.valid_to IS NULL OR at<g.valid_to)
      UNION ALL
      SELECT 'MEMBER', x.id, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, x.principal_id, NULL, x.valid_from, x.valid_to, x.created_at
        FROM iam.membership x JOIN iam.principal pr ON pr.id=x.principal_id
       WHERE x.tenant_id=p_tenant AND x.scope_id=p_scope AND x.state='ACTIVE' AND pr.state='ACTIVE' AND x.principal_id<>m.principal_id
         AND x.valid_from<=at AND (x.valid_to IS NULL OR at<x.valid_to)
      UNION ALL
      SELECT 'ACTION', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ga.action_key, NULL, NULL, NULL, NULL, NULL
        FROM iam.grantable_action ga WHERE ga.state='SUPPORTED';
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
ALTER FUNCTION api.ui_work_context(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_work_context(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_work_context(text, uuid, uuid) TO c10_app_writer;
