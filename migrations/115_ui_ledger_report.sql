-- R2 #182. E1 supplies dimensions. H-21.12 supplies the current Owner proof.
-- No posting rights. Staff require explicit journal authority at the selected scope.
CREATE FUNCTION api.ui_ledger_report(p_subject text, p_tenant uuid, p_scope uuid,
    p_business uuid, p_site uuid, p_report text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    previous_context text := current_setting('c10.aud_tenant',true);
    as_of_time timestamptz := statement_timestamp();
    result jsonb;
    place iam.scope_registry;
    is_owner boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := api._ui_owner_reads(p_subject,p_tenant,p_scope);
    IF NOT coalesce(is_owner,false) THEN
        PERFORM api._prove_scoped(p_subject,p_tenant,p_scope,'PostJournal');
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s
      WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND OR p_report IS NULL OR p_report NOT IN ('journals','trial_balance') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    -- A catalog probe has no business. It proves authority without reading any amounts.
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
        RETURN jsonb_build_object('as_of',as_of_time,'complete',false,'rows','[]'::jsonb);
    END IF;
    -- R-08 grants do not inherit. Staff must select the exact reporting scope.
    IF NOT is_owner AND (place.scope_kind<>(CASE WHEN p_site IS NULL THEN 'BUSINESS' ELSE 'SITE' END)
                         OR place.business_id IS DISTINCT FROM p_business OR place.site_id IS DISTINCT FROM p_site) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business)
       OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s
            WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;

    -- One statement snapshot. Base amounts always use the entity currency, never the transaction currency.
    WITH lines AS (
        SELECT j.id, j.posted_at, l.line_no, l.site_id, l.account_id, l.debit_base, l.credit_base,
               a.account_code, e.base_currency, e.legal_name
          FROM fin.journal j
          JOIN fin.journal_line l ON l.tenant_id=j.tenant_id AND l.journal_id=j.id
          JOIN org.legal_entity e ON e.tenant_id=j.tenant_id AND e.id=j.entity_id
          JOIN fin.account a ON a.tenant_id=l.tenant_id AND a.id=l.account_id AND a.entity_id=j.entity_id
         WHERE j.tenant_id=p_tenant AND l.business_id=p_business AND (p_site IS NULL OR l.site_id=p_site)
           AND (place.entity_id IS NULL OR place.entity_id=j.entity_id)
           AND j.posted_at<=as_of_time AND j.synthetic_marker_id=sas.live_synthetic_marker()
    ), entries AS (
        SELECT CASE WHEN p_report='journals' THEN site_id ELSE p_site END AS site_id,
               account_id, account_code, base_currency, legal_name,
               CASE WHEN p_report='journals' THEN id END AS document,
               CASE WHEN p_report='journals' THEN posted_at END AS posted,
               CASE WHEN p_report='journals' THEN line_no END AS seq,
               sum(debit_base)::text AS debit, sum(credit_base)::text AS credit
          FROM lines
         GROUP BY 1,2,3,4,5,6,7,8
    ), page AS (
        SELECT *, dense_rank() OVER (ORDER BY legal_name, account_code, account_id) AS account_no,
               dense_rank() OVER (ORDER BY posted DESC, document) AS document_no
          FROM entries ORDER BY posted DESC, document, seq, legal_name, account_code, account_id, site_id LIMIT 501
    )
    SELECT jsonb_build_object('as_of',as_of_time,'complete',(SELECT count(*)<=500 FROM page),
        'business_id',p_business,'site_id',p_site,'rows',coalesce(jsonb_agg(
          jsonb_build_object('business_id',p_business,'site_id',site_id,
            'account_label',CASE
              WHEN account_code ~ '^[0-9]+$' THEN account_code
              WHEN account_code ~ '^[A-Za-z0-9. /:]+$' AND account_code !~* '(^|[^a-z])(utc|api|t[0-9]+)([^a-z]|$)' THEN account_code
              ELSE 'Account '||account_no END,'currency',base_currency,'debit',debit,'credit',credit)
          || CASE WHEN p_report='journals' THEN jsonb_build_object('document_label','Journal '||document_no,
                    'posted_on',to_char(posted AT TIME ZONE 'UTC','YYYY-MM-DD')) ELSE '{}'::jsonb END
          ORDER BY posted DESC, document, seq, legal_name, account_code, account_id, site_id),'[]'::jsonb))
      INTO result FROM (SELECT * FROM page ORDER BY posted DESC, document, seq, legal_name, account_code, account_id, site_id LIMIT 500) shown;
    PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_ledger_report(text,uuid,uuid,uuid,uuid,text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_ledger_report(text,uuid,uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_ledger_report(text,uuid,uuid,uuid,uuid,text) TO c10_app_writer;

-- 084 already has executable stubs. Their presence is not an admission to post.
CREATE FUNCTION api.ui_journal_writers(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS TABLE(op text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF sas.live_synthetic_marker() IS NULL THEN RETURN; END IF;
    RETURN QUERY
      SELECT 'b04_'||g.handler
        FROM iam.grantable_action g
       WHERE (g.action_key,g.handler) IN (('PostJournal','post_journal'),('ReverseJournal','reverse_journal'))
         AND g.state='SUPPORTED'
         AND EXISTS (SELECT FROM iam.resolve_scope_fact(p_subject,p_tenant,p_scope,g.action_key) f
                      WHERE f.fact IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT'));
END $$;
ALTER FUNCTION api.ui_journal_writers(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_journal_writers(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_journal_writers(text,uuid,uuid) TO c10_app_writer;
