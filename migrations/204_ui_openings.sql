-- 204 (PROVISIONAL number, set on #113; lane L4, C10-CONNECT). The list of opening imports says which one is in the books and what it is worth
-- (asked by C10-FLOW and C10-SCREENS on #460). Read only: no table, grant of authority, hold or registry row changes here, and api.ui_opening_status (071) stays.
--   * api.ui_openings(subject, tenant, scope): the rows of api.ui_opening_status, asked of it under its own check, and for each batch when it was posted (NULL
--     until then), its total and the currency.
-- Every member of the workspace may see that an opening exists (071), so the moment of posting is for them too. The total is money: it is given to whoever may
-- read the plan of an opening (126: ApproveOpening or ReviewAction at the root, or the Owner's reading right) and to the person who staged that batch; for
-- anyone else it is NULL. It is also NULL when a row of the batch carries no proper value: a sum that leaves rows out is never shown.
-- Renumbering: the file name and the number above. Tests: tests/app-opening-posting.test.mjs.
CREATE FUNCTION api.ui_openings(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, as_of timestamptz, state text, row_count integer, legacy_namespace text, subject_kind text, created_at timestamptz,
               total text, currency text, posted_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); me uuid; a text; money boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x WHERE x.root_id=p_scope;
    IF me IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    money := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    FOREACH a IN ARRAY ARRAY['ApproveOpening','ReviewAction'] LOOP
        EXIT WHEN money;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); money := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT b.kind, b.id, b.as_of, b.state, b.row_count, b.legacy_namespace, b.subject_kind, b.created_at,
             t.total, CASE WHEN t.total IS NOT NULL THEN (SELECT e.base_currency::text FROM mdm.opening_batch x JOIN org.legal_entity e ON e.tenant_id=x.tenant_id AND e.id=x.entity_id
                                                           WHERE x.tenant_id=p_tenant AND x.id=b.id) END,
             (SELECT o.created_at FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_posting', b.id::text))
        FROM api.ui_opening_status(p_subject, p_tenant, p_scope) b
        LEFT JOIN LATERAL (SELECT CASE WHEN count(*) = count(v.value) THEN trim_scale(sum(v.value))::text END AS total
                             FROM mdm.import_row r
                             LEFT JOIN LATERAL (SELECT CASE WHEN (f->>'value') COLLATE "C" ~ '^[0-9]{1,26}(\.[0-9]{1,6})?$' THEN (f->>'value')::numeric END AS value
                                                  FROM jsonb_array_elements(r.typed_facts->'values') f WHERE f->>'key'='stock.value' AND f->>'kind'='DECIMAL') v ON true
                            WHERE r.tenant_id=p_tenant AND r.batch_id=b.id) t
               ON b.kind='BATCH' AND (money OR EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_batch', b.id::text) AND o.actor_id=me))
       ORDER BY b.created_at DESC, b.id
       LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
ALTER FUNCTION api.ui_openings(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_openings(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_openings(text, uuid, uuid) TO c10_app_writer;
