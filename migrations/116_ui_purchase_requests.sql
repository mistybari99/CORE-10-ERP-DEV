-- #237. A site-scoped selector for migration 103, independent of the held PO path.
CREATE FUNCTION api.ui_purchase_requests(p_subject text,p_tenant uuid,p_scope uuid,p_site uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    old_context text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    owner_read boolean;
    leaf record;
    allowed boolean:=false;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    owner_read:=api._ui_owner_reads(p_subject,p_tenant,p_scope);
    PERFORM api._aud_context(p_tenant);
    -- The catalog supplies no site. Prove one accessible site, without returning any rows.
    FOR leaf IN
        SELECT s.id,s.business_id,s.entity_id FROM iam.scope_registry s
         WHERE s.tenant_id=p_tenant AND s.scope_kind='SITE'
           AND (p_site IS NULL OR s.site_id=p_site)
           AND EXISTS (SELECT FROM iam.scope_chain(p_tenant,s.id) c WHERE c.scope_id=p_scope)
    LOOP
        IF owner_read THEN allowed:=true;
        ELSE
            BEGIN
                PERFORM api._prove_scoped(p_subject,p_tenant,leaf.id,'RecordPurchaseRequestSynthetic');
                allowed:=true;
            EXCEPTION WHEN insufficient_privilege THEN CONTINUE;
            END;
        END IF;
        EXIT WHEN allowed;
    END LOOP;
    IF NOT allowed THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_site IS NULL THEN
        result:=jsonb_build_object('as_of',stamp,'complete',false,'rows','[]'::jsonb);
    ELSE
        WITH headers AS (
            SELECT r.id,r.state,r.requested_at,r.needed_at,s.name,d.line_count
              FROM pur.purchase_request r
              JOIN org.site s ON s.tenant_id=r.tenant_id AND s.id=r.site_id
              JOIN pur.manual_demand d ON d.tenant_id=r.tenant_id AND d.id=r.manual_demand_id
             WHERE r.tenant_id=p_tenant AND r.site_id=p_site AND r.entity_id=leaf.entity_id
               AND s.business_id=leaf.business_id AND r.synthetic_marker_id=sas.live_synthetic_marker()
               AND r.requested_at<=stamp
             ORDER BY r.requested_at DESC,r.id LIMIT 201
        ), selected AS (
            SELECT * FROM headers ORDER BY requested_at DESC,id LIMIT 200
        )
        SELECT jsonb_build_object('as_of',stamp,'complete',(SELECT count(*)<=200 FROM headers)
             AND coalesce(bool_and(lines.n=h.line_count),true),'rows',coalesce(jsonb_agg(jsonb_build_object(
                'purchase_request_id',h.id,'state',h.state,'site_id',p_site,'business_id',leaf.business_id,
                'site_label',h.name,'document_label','Request '||to_char(h.requested_at AT TIME ZONE 'UTC','DD Mon YYYY HH24:MI:SS'),
                'needed_at',h.needed_at,'lines',lines.items,'complete',lines.n=h.line_count)
                ORDER BY h.requested_at DESC,h.id),'[]'::jsonb))
          INTO result FROM selected h CROSS JOIN LATERAL (
             SELECT count(*) AS n,coalesce(jsonb_agg(jsonb_build_object(
                'line_id',l.id,'line_no',l.line_no,'item_id',l.item_id,'item_label',i.name,
                'uom_id',l.uom_id,'unit',u.unit_code,'quantity',l.qty::text) ORDER BY l.line_no),'[]'::jsonb) AS items
               FROM pur.purchase_request_line l
               JOIN mdm.item i ON i.tenant_id=l.tenant_id AND i.id=l.item_id
               JOIN mdm.unit u ON u.tenant_id=l.tenant_id AND u.id=l.uom_id
              WHERE l.tenant_id=p_tenant AND l.purchase_request_id=h.id
          ) lines;
    END IF;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_purchase_requests(text,uuid,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_purchase_requests(text,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_purchase_requests(text,uuid,uuid,uuid) TO c10_app_writer;
