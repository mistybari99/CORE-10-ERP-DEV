-- UI-04, migration 070 (number assigned by the Lead, CLAUDE-B02-LEAD-01, at integration from the ui/workspace handoff B03-A, a0d9be4;
-- Owner message 2026-12-11 21:30 item 2). CORE 10 UI thread, slice B03-A. Read-only.
-- Read-only: the workspace's parties with their roles (060) and its items, units, conversions and barcodes (061/062), for the "Parties and
-- roles", "Items and variants", "Units and conversions" and "Barcodes" screens. Same rules as UI-01..UI-03: SECURITY DEFINER owned by
-- c10_definer, 040 subject binding, READ COMMITTED, writes nothing, exact tenant root, EXECUTE for c10_app_writer only, refusal 42501
-- 'authority held'. The audit tenant context (049 H2) is set for the read and restored on return, as the B03 writers do; units stay
-- visible only under the live synthetic marker (061 RLS), so a dead marker shows no unit. Rows carry no payload hash, idempotency key or
-- receipt body. Nothing is computed for the person beyond "in effect now" for a conversion (the latest start at or before now for the
-- same from / to / item-or-all, the rule the 062 writer keeps prospective).

-- Gate: RegisterParty at exactly this TENANT scope (the 060 writer's own action; api._prove_scoped inserts nothing). One row per party
-- with its role keys at any scope: current now, starting later, ended.
CREATE FUNCTION api.ui_parties(p_subject text, p_tenant uuid, p_scope uuid)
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
    PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'RegisterParty');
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
ALTER FUNCTION api.ui_parties(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_parties(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_parties(text, uuid, uuid) TO c10_app_writer;

-- Gate: RegisterItem, PublishConversion or RegisterBarcode at exactly this TENANT scope (the 062 writers' own actions). Rows (kind):
--   ITEM        id, item code, name, item kind, base unit, state (variants: none can exist in B03, 062 item_variant_unadmitted);
--   UNIT        id, unit code, dimension, decimal places (unit_precision) (only under the live synthetic marker, 061);
--   CONVERSION  id, from / to unit, item (NULL = every item), factors (decimal text, trailing zeros removed), rounding, start, in effect now;
--   BARCODE     id, code, scheme, item, scope, state.
CREATE FUNCTION api.ui_item_master(p_subject text, p_tenant uuid, p_scope uuid)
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
    FOREACH a IN ARRAY ARRAY['RegisterItem','PublishConversion','RegisterBarcode'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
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
ALTER FUNCTION api.ui_item_master(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_item_master(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_item_master(text, uuid, uuid) TO c10_app_writer;
