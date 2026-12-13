-- UI-10 (PROVISIONAL, UNNUMBERED: the Lead assigns the migration number at integration). CORE 10 UI thread, slice B02-F.
-- Read-only: the workspace's reviewer roles (051 R-09) for the "Reviewer roles" screen: the registered role keys, the latest assignment
-- of each (role, person) at the workspace's root scope, and the current members a role can be given to.
-- Same rules as UI-01..UI-09: SECURITY DEFINER owned by c10_definer, 040 subject binding, READ COMMITTED, writes nothing, exact tenant root,
-- EXECUTE for c10_app_writer only, refusal 42501 'authority held'. The audit tenant context (049 H2) is set for the read and restored on
-- return. Rows carry no provider subject, payload hash or idempotency key.

-- Gate: RegisterRoleKey or AssignRoleKey at exactly this scope (the 051 writers' own actions; api._prove_scoped inserts nothing).
-- Rows (kind):
--   ROLE        iam.role_key: id, reviewer_role (the role key), role_kind, registered_at.
--   ASSIGNMENT  the HEAD (highest version) of iam.role_assignment for each (role key, person) at this scope: reviewer_role, principal_id,
--               operation (ASSIGN | REVOKE), version (what api.assign_role_key compares as the expected version), valid_from, valid_to,
--               holds_role (ASSIGN and not ended now), reason (REVOKE only).
--   MEMBER      the current ACTIVE root memberships of the workspace (principal_id): the people a role can be given to. The writer checks
--               membership again.
CREATE FUNCTION api.ui_reviewer_roles(p_subject text, p_tenant uuid, p_scope uuid)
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
    FOREACH a IN ARRAY ARRAY['RegisterRoleKey','AssignRoleKey'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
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
ALTER FUNCTION api.ui_reviewer_roles(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_reviewer_roles(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_reviewer_roles(text, uuid, uuid) TO c10_app_writer;
