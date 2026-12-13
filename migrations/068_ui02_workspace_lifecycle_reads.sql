-- UI-02 (PROVISIONAL, UNNUMBERED: the Lead assigns the migration number at integration). CORE 10 UI thread, slice B02-B.
-- Read-only: the workspace's own suspension / resume history (045 sas.tenant_lifecycle), for the "Workspace suspension" screen, and the
-- deployment's resource mode as it applies to work in this workspace (046/054), for the "Resource mode" screen.
-- Same rules as UI-01: SECURITY DEFINER owned by c10_definer, 040 subject binding, READ COMMITTED, writes nothing, exact tenant root,
-- EXECUTE for c10_app_writer only, refusal 42501 'authority held'.
-- Gate: the caller's current tenant-root membership at exactly this scope (the same gate as api.ui_workspace_status): a member may see
-- why and since when the workspace is suspended. Rows carry no provider subject, no payload hash and no idempotency key.
CREATE FUNCTION api.ui_tenant_lifecycle(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (id uuid, seq integer, kind text, basis text, branch text, effective_at timestamptz, observed_at timestamptz, reason text,
               tenant_version bigint, actor_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam._tenant_actor(p_subject, p_tenant) a WHERE a.root_id=p_scope AND a.principal_id IS NOT NULL) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    RETURN QUERY SELECT l.id, l.seq, l.kind, l.basis, l.branch, l.effective_at, l.observed_at, l.reason, l.tenant_version, l.actor_id
      FROM sas.tenant_lifecycle l WHERE l.tenant_id=p_tenant ORDER BY l.seq DESC LIMIT 200;
END $$;
ALTER FUNCTION api.ui_tenant_lifecycle(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_tenant_lifecycle(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_tenant_lifecycle(text, uuid, uuid) TO c10_app_writer;

-- The resource mode in force for this deployment, as members see it: the same binding the writers' admission uses (054 sas.resource_admission:
-- the newest usable sas.resource_project_binding), the mode in force (046 sas.resource_mode_in_force), whether the newest measurement is
-- stale under the policy in force, and the admission each work class gets now (ADMIT / WARN / HELD). The platform read
-- api.resource_mode_status stays platform-only; this one adds nothing a writer would not apply to the member's own work, and shows no
-- provider or project reference. No binding: no row. Gate: as above.
CREATE FUNCTION api.ui_resource_mode(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (environment text, resource_mode text, mode_version integer, measured_at timestamptz, stale boolean,
               optional_work text, mandatory_work text, export_work text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE b sas.resource_project_binding; h sas.resource_mode_history; nb sas.resource_budget; rp sas.resource_degradation_policy; at timestamptz;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam._tenant_actor(p_subject, p_tenant) a WHERE a.root_id=p_scope AND a.principal_id IS NOT NULL) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO b FROM sas.resource_project_binding x WHERE sas.isolation_usable(x.isolation_marker_id) ORDER BY x.recorded_at DESC, x.id LIMIT 1;
    IF b.id IS NULL THEN RETURN; END IF;
    at := clock_timestamp();
    h := sas.resource_mode_in_force(b.environment, b.provider, b.project_ref, at);
    nb := sas.resource_newest_receipt(b.environment, b.provider, b.project_ref, at);
    rp := sas.resource_policy_at(at);
    RETURN QUERY SELECT b.environment, h.resource_mode, h.version::integer, nb.measured_at,
        (nb.id IS NULL OR rp.id IS NULL OR nb.measured_at < at - make_interval(mins => rp.max_measurement_age_minutes)),
        sas.resource_admission(b.environment,b.provider,b.project_ref,'OPTIONAL',at), sas.resource_admission(b.environment,b.provider,b.project_ref,'MANDATORY',at),
        sas.resource_admission(b.environment,b.provider,b.project_ref,'EXPORT',at);
END $$;
ALTER FUNCTION api.ui_resource_mode(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_resource_mode(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_resource_mode(text, uuid, uuid) TO c10_app_writer;

-- K-5 registry (054 sas.action_work_class, insert-only): every api function that calls the resource admission is a registered handler
-- (the canonical census in tests/b02-guards-postgres.mjs, tests/b02-configuration-engine-postgres.mjs K02 and the frozen B03 suite
-- tests/b03-hw1-postgres.mjs HW1-12). api.ui_resource_mode calls only the 5-argument reader to report each class's admission and admits
-- nothing, so its row records a class only (as the K-5 rows of slices B 050 and E 052): CONTROL, never throttled by itself, so a resource
-- hold never hides the mode in force from the members it applies to.
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReadResourceMode','CONTROL','{ui_resource_mode}','068','UI-02: members'' read of the resource mode in force; reports each class''s admission and admits nothing (as 046 api.resource_mode_status)');
