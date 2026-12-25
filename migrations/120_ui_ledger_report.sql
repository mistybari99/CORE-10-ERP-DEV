-- R2 #182. E1 supplies dimensions. H-21.12 supplies the current Owner proof.
-- No posting rights. Staff require explicit journal authority at the selected scope.
-- Names keep their meaning (C10-REVIEW on #409, H-21.29):
--   * an account is shown by its own code. Only a code the screens refuse to print (an underscore, or the shape of a technical identifier such
--     as T01, WH-1, UTC, a date or a UUID) is replaced, by 'Account N', where N is its place in the whole chart of its legal entity in the
--     order the accounts were created. Accounts are append-only, so N never changes with the period, the site or the page.
--   * 'Journal N' is the journal's place among all journals of the selected business in the order they were written, so it is the same
--     journal in every period and at every site, and a new posting never renames an old one. N reveals how many journals the business has,
--     never whose they are. Two transactions that overlap in time may commit in the other order; N then settles once both are committed.
--   * every row names its legal entity: two entities of one business may use the same account code.
-- Without a live synthetic marker the 084 row policies hide every row; the read then answers HELD, as the writer does, never 'no postings'.
-- jit is off for this function: compiling the statement cost seconds on the first reads of every connection and saved nothing.
CREATE FUNCTION api.ui_ledger_report(p_subject text, p_tenant uuid, p_scope uuid,
    p_business uuid, p_site uuid, p_report text,
    p_from timestamptz DEFAULT NULL, p_as_of timestamptz DEFAULT NULL,
    p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE
    previous_context text := current_setting('c10.aud_tenant',true);
    as_of_time timestamptz := coalesce(p_as_of,statement_timestamp());
    result jsonb;
    place iam.scope_registry;
    is_owner boolean;
    only_entity uuid;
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
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: the ledger is read only inside a live synthetic isolation context (084 Q-1(a))' USING ERRCODE='55000';
    END IF;
    -- The Owner reads the whole business, also what it posted under an earlier legal entity (H-21.12). He is narrowed to one entity only where
    -- he selected that entity. Staff stay inside the entity of their scope.
    only_entity := CASE WHEN is_owner AND place.scope_kind<>'ENTITY' THEN NULL ELSE place.entity_id END;
    -- Inclusive posted instants, never a future cutoff. Continuations re-prove
    -- current authority and must present the original exact timestamp and digest.
    IF p_page IS NULL OR p_page<0 OR (p_page>0 AND p_snapshot IS NULL)
       OR (p_snapshot IS NOT NULL AND p_as_of IS NULL) OR NOT isfinite(as_of_time)
       OR as_of_time>statement_timestamp() OR NOT isfinite(p_from) OR p_from>as_of_time THEN
        RAISE EXCEPTION 'invalid report interval or continuation' USING ERRCODE='22023';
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
    -- Bound each scan before the joins. Otherwise a journal/account nested
    -- loop can re-run the journal_line parent RLS proof for every combination.
    -- Keep all four sources under the same definer, forced RLS and snapshot.
    WITH scoped_lines AS MATERIALIZED (
        SELECT tenant_id,journal_id,line_no,site_id,account_id,debit_base,credit_base
          FROM fin.journal_line
         WHERE tenant_id=p_tenant AND business_id=p_business AND (p_site IS NULL OR site_id=p_site)
    ), headers AS MATERIALIZED (
        SELECT tenant_id,id,entity_id,posted_at,original_journal_id FROM fin.journal
         WHERE tenant_id=p_tenant AND (only_entity IS NULL OR only_entity=entity_id)
           AND posted_at<=as_of_time AND (p_from IS NULL OR posted_at>=p_from)
           AND synthetic_marker_id=(SELECT sas.live_synthetic_marker())
    ), accounts AS MATERIALIZED (
        -- numbered over the whole chart of the entity, before any filter of this report
        SELECT tenant_id,id,entity_id,account_code,row_number() OVER (PARTITION BY entity_id ORDER BY created_at,id) AS account_no
          FROM fin.account
         WHERE tenant_id=p_tenant AND (only_entity IS NULL OR only_entity=entity_id)
    ), entities AS MATERIALIZED (
        SELECT tenant_id,id,base_currency,legal_name FROM org.legal_entity
         WHERE tenant_id=p_tenant AND (only_entity IS NULL OR only_entity=id)
    ), lines AS MATERIALIZED (
        SELECT j.id, j.posted_at, j.original_journal_id, l.line_no, l.site_id, l.account_id, l.debit_base, l.credit_base,
               a.account_code, a.account_no, e.base_currency, e.legal_name
          FROM headers j
          JOIN scoped_lines l ON l.tenant_id=j.tenant_id AND l.journal_id=j.id
          JOIN entities e ON e.tenant_id=j.tenant_id AND e.id=j.entity_id
          JOIN accounts a ON a.tenant_id=l.tenant_id AND a.id=l.account_id AND a.entity_id=j.entity_id
    ), basis AS (
        -- Both reports use the same ordered immutable journal-line identities.
        -- A late posting within the window invalidates the whole traversal.
        SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant,p_scope,p_business,p_site,
            extract(epoch FROM p_from),extract(epoch FROM as_of_time),
            string_agg(id::text||':'||line_no::text,',' ORDER BY id,line_no))::text,'UTF8')),'hex') AS fingerprint
          FROM lines
    ), entries AS (
        SELECT CASE WHEN p_report='journals' THEN site_id ELSE p_site END AS site_id,
               account_id, account_code, account_no, base_currency, legal_name,
               CASE WHEN p_report='journals' THEN id END AS document,
               CASE WHEN p_report='journals' THEN posted_at END AS posted,
               CASE WHEN p_report='journals' THEN line_no END AS seq,
               sum(debit_base)::text AS debit, sum(credit_base)::text AS credit
          FROM lines
         GROUP BY 1,2,3,4,5,6,7,8,9
    ), documents AS MATERIALIZED (
        -- Number every journal of the business first, then keep those of this report: only label a counterpart if it has lines in this
        -- authorized window.
        SELECT n.id, n.original_journal_id, n.document_no
          FROM (SELECT j.id, j.original_journal_id, row_number() OVER (ORDER BY j.created_at,j.id) AS document_no
                  FROM fin.journal j
                 WHERE p_report='journals' AND j.tenant_id=p_tenant
                   AND j.id IN (SELECT l.journal_id FROM fin.journal_line l WHERE l.tenant_id=p_tenant AND l.business_id=p_business)) n
         WHERE n.id IN (SELECT id FROM lines)
    ), numbered AS (
        SELECT *, row_number() OVER (PARTITION BY document ORDER BY seq) AS visible_line_no
          FROM entries
    ), page AS (
        SELECT n.*, d.document_no, d.original_journal_id IS NOT NULL AS is_reversal,
               parent.document_no AS reversal_of, child.document_no AS reversed_by
          FROM numbered n
          LEFT JOIN documents d ON d.id=n.document
          LEFT JOIN documents parent ON parent.id=d.original_journal_id
          LEFT JOIN documents child ON child.original_journal_id=d.id
         ORDER BY posted DESC, document, seq, legal_name, account_code, account_id, site_id
         LIMIT 501 OFFSET p_page::bigint*500
    )
    SELECT jsonb_build_object('as_of',as_of_time,'from_at',p_from,'page',p_page,
        'snapshot',(SELECT fingerprint FROM basis),
        'next_page',CASE WHEN (SELECT count(*)>500 FROM page) THEN p_page::bigint+1 END,
        'complete',p_page=0 AND (SELECT count(*)<=500 FROM page),
        'business_id',p_business,'site_id',p_site,'rows',coalesce(jsonb_agg(
          jsonb_build_object('business_id',p_business,'site_id',site_id,
            'account_label',CASE
              WHEN account_code ~* '_|(^|[^a-z0-9])(utc|api|t[0-9]+|wh-[0-9]+|fac-[0-9]+)([^a-z0-9]|$)|[0-9a-f]{8}-[0-9a-f]{4}-|[0-9]{4}-[0-9]{2}-[0-9]{2}'
                THEN 'Account '||account_no
              ELSE account_code END,'entity_label',legal_name,'currency',base_currency,'debit',debit,'credit',credit)
          || CASE WHEN p_report='journals' THEN jsonb_build_object('document_label','Journal '||document_no,
                    'visible_line_no',visible_line_no,'is_reversal',is_reversal,
                    'reversal_of_label','Journal '||reversal_of,'reversed_by_label','Journal '||reversed_by,
                    'posted_on',to_char(posted AT TIME ZONE 'UTC','YYYY-MM-DD')) ELSE '{}'::jsonb END
          ORDER BY posted DESC, document, seq, legal_name, account_code, account_id, site_id),'[]'::jsonb))
      INTO result FROM (SELECT * FROM page ORDER BY posted DESC, document, seq, legal_name, account_code, account_id, site_id LIMIT 500) shown;
    PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN
        RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000';
    END IF;
    RETURN result;
END $$;
ALTER FUNCTION api.ui_ledger_report(text,uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,integer,text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_ledger_report(text,uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_ledger_report(text,uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,integer,text) TO c10_app_writer;
