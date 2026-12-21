-- #220. Count only the uncapped parts of the authorized hierarchy (074, 114).
-- Missing sources stay explicitly unavailable. Caller identity and tenant scope
-- are re-proved by ui_business_hierarchy, including on an empty workspace.
CREATE FUNCTION api._ui_board(p_subject text,p_tenant uuid,p_scope uuid,p_business uuid,p_site uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    counts record;
    unavailable jsonb:=jsonb_build_object('available',false,'value',NULL);
BEGIN
    WITH hierarchy AS MATERIALIZED (
        SELECT kind,id,parent_id,state,effective_from FROM api.ui_business_hierarchy(p_subject,p_tenant,p_scope)
         WHERE kind IN ('BUSINESS','SITE','LOCATION')
    ), businesses AS (
        SELECT id FROM hierarchy WHERE kind='BUSINESS' AND (p_business IS NULL OR id=p_business)
    ), sites AS (
        SELECT h.id,h.state,h.effective_from FROM hierarchy h JOIN businesses b ON h.parent_id=b.id
         WHERE h.kind='SITE' AND (p_site IS NULL OR h.id=p_site)
    )
    SELECT (SELECT count(*) FROM businesses) AS businesses,
           (SELECT count(*) FROM sites) AS sites,
           (SELECT count(*) FROM sites WHERE state='ACTIVE' AND effective_from<=statement_timestamp()) AS active_sites,
           (SELECT count(*) FROM hierarchy h JOIN sites s ON s.id=h.parent_id WHERE h.kind='LOCATION') AS locations
      INTO counts;
    IF (p_business IS NOT NULL AND counts.businesses<>1) OR
       (p_site IS NOT NULL AND (p_business IS NULL OR counts.sites<>1)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    RETURN jsonb_build_object('tenant_id',p_tenant,'scope_id',p_scope,'business_id',p_business,'site_id',p_site,
        'as_of',statement_timestamp(),'measures',jsonb_build_object(
            'businesses',jsonb_build_object('available',true,'value',counts.businesses),
            'sites',jsonb_build_object('available',true,'value',counts.sites),
            'active_sites',jsonb_build_object('available',true,'value',counts.active_sites),
            'locations',jsonb_build_object('available',true,'value',counts.locations),
            'money',unavailable,'stock',unavailable,'daily_sales',unavailable,'tasks',unavailable));
END $$;
ALTER FUNCTION api._ui_board(text,uuid,uuid,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_board(text,uuid,uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION api.ui_owner_board(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    RETURN api._ui_board(p_subject,p_tenant,p_scope,NULL,NULL);
END $$;
ALTER FUNCTION api.ui_owner_board(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_owner_board(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_owner_board(text,uuid,uuid) TO c10_app_writer;

CREATE FUNCTION api.ui_business_board(p_subject text,p_tenant uuid,p_scope uuid,p_business uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF p_business IS NULL THEN
        PERFORM 1 FROM api.ui_business_hierarchy(p_subject,p_tenant,p_scope) LIMIT 1;
        RETURN NULL;
    END IF;
    RETURN api._ui_board(p_subject,p_tenant,p_scope,p_business,NULL);
END $$;
ALTER FUNCTION api.ui_business_board(text,uuid,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_business_board(text,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_business_board(text,uuid,uuid,uuid) TO c10_app_writer;

CREATE FUNCTION api.ui_site_board(p_subject text,p_tenant uuid,p_scope uuid,p_business uuid,p_site uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF p_business IS NULL OR p_site IS NULL THEN
        PERFORM 1 FROM api.ui_business_hierarchy(p_subject,p_tenant,p_scope) LIMIT 1;
        RETURN NULL;
    END IF;
    RETURN api._ui_board(p_subject,p_tenant,p_scope,p_business,p_site);
END $$;
ALTER FUNCTION api.ui_site_board(text,uuid,uuid,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_site_board(text,uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_site_board(text,uuid,uuid,uuid,uuid) TO c10_app_writer;
