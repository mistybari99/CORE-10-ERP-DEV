-- R3 #183 (Center H-21.4 R3, H-21.5, H-21.15; lane L4). What a business owes its suppliers, read from the rows of the bills (143, 145, 146)
-- and payments (144, 148, 149). A read only: no command is opened, no table written. The number is final only when the train is composed.
--   * supplier_bills: one row per posted bill and site, with what was paid on it and what is left.
--   * supplier_payables: only what still stands: bills not fully paid, and ADVANCE rows, money already with the supplier and not yet used.
--     An advance is its own row with its payment (tender_id): it is taken off a bill only by AllocateOpenItem (149).
--   * supplier_payments: one row per bill that a payment paid, one per reversal of such a row, and one for what a payment left over as an
--     advance. An advance used for a later bill is an ADVANCE_USED row: no new money. A payment that covers two sites shows each site its own part.
--   * Every amount is a row of the open item and allocation tables: the open bills of a site equal its payable account, the PAYMENT and
--     ADVANCE rows of a site equal what its bank lines paid out. Nothing is added across currencies, sites or legal entities.
--   * Not listed: a bill stored HELD (a price or number that needs a second person). It posted nothing and belongs to no site; it is shown
--     by api.ui_supplier_invoices (156).
-- Continuations: 'as recorded up to as_of', tied to a digest, as in 120 and 122 (REPORT_CHANGED).
-- Authority: the tenant's root Owner (114, H-21.12), over every legal entity of the business unless he selected one. Otherwise PostJournal,
-- MatchSupplierInvoice, RecordManualBankTender or AllocateOpenItem at the exact scope selected (R-08). Bills and payments are entered at the
-- legal entity, so a holder of one of the last three at an ENTITY scope may select it and name a business or site: he gets the rows of that
-- entity only, which api.ui_supplier_invoices and api.ui_supplier_payment_desk (156) show him anyway. PostJournal gives no such read.
-- enable_nestloop=off: right after a large import the tables have no statistics yet; the planner then took them for one row, joined them by
-- nested loops and ran the row policies for every pair (500 bills: 59 seconds; now under a second).
-- Synthetic only by the row policies; without a live marker the read answers HELD, never 'nothing owed'.
CREATE FUNCTION api.ui_supplier_report(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_report text,
    p_as_of timestamptz DEFAULT NULL, p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE
    previous_context text := current_setting('c10.aud_tenant',true);
    as_of_time timestamptz := coalesce(p_as_of,statement_timestamp());
    place iam.scope_registry;
    is_owner boolean;
    proved boolean := false;
    enters boolean := false;
    only_entity uuid;
    action text;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject,p_tenant,p_scope),false);
    IF NOT is_owner THEN
        FOREACH action IN ARRAY ARRAY['MatchSupplierInvoice','RecordManualBankTender','AllocateOpenItem','PostJournal'] LOOP
            BEGIN
                PERFORM api._prove_scoped(p_subject,p_tenant,p_scope,action);
                proved := true;
                enters := action<>'PostJournal';
                EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL;
            END;
        END LOOP;
        IF NOT proved THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s
     WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND OR p_report IS NULL OR p_report NOT IN ('supplier_bills','supplier_payables','supplier_payments') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier accounts are read only inside a live synthetic isolation context' USING ERRCODE='55000';
    END IF;
    only_entity := CASE WHEN is_owner AND place.scope_kind<>'ENTITY' THEN NULL ELSE place.entity_id END;
    IF p_page IS NULL OR p_page<0 OR (p_page>0 AND p_snapshot IS NULL) OR (p_snapshot IS NOT NULL AND p_as_of IS NULL)
       OR NOT isfinite(as_of_time) OR as_of_time>statement_timestamp() THEN
        RAISE EXCEPTION 'invalid supplier report request' USING ERRCODE='22023';
    END IF;
    -- A catalog probe names no business. It proves authority and reads no account.
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
        RETURN jsonb_build_object('as_of',as_of_time,'complete',false,'rows','[]'::jsonb);
    END IF;
    -- R-08 grants do not inherit. Staff must select the exact reporting scope, or the legal entity they enter bills and payments for.
    IF NOT is_owner AND NOT (enters AND place.scope_kind='ENTITY' AND EXISTS (SELECT FROM org.business_entity be
                                  WHERE be.tenant_id=p_tenant AND be.entity_id=place.entity_id AND be.business_id=p_business)) AND (place.scope_kind<>(CASE WHEN p_site IS NULL THEN 'BUSINESS' ELSE 'SITE' END)
                         OR place.business_id IS DISTINCT FROM p_business OR place.site_id IS DISTINCT FROM p_site) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    -- The selected business and site must be this tenant's and lie under the selected scope.
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business)
       OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s
            WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;

    -- One statement, one snapshot.
    WITH items AS MATERIALIZED (
        SELECT i.id, i.party_id, i.entity_id, i.due_date, i.original_amount, i.currency, j.occurrence_id, j.posted_at,
               x.site_id, s.name AS site_name, x.credit_base>0 AS is_bill
          FROM fin.open_item i
          JOIN fin.journal_line x ON x.tenant_id=i.tenant_id AND x.id=i.journal_line_id
          JOIN fin.account a ON a.tenant_id=x.tenant_id AND a.id=x.account_id
          JOIN fin.journal j ON j.tenant_id=x.tenant_id AND j.id=x.journal_id
          JOIN org.site s ON s.tenant_id=x.tenant_id AND s.id=x.site_id
         WHERE i.tenant_id=p_tenant AND i.created_at<=as_of_time AND x.business_id=p_business AND (p_site IS NULL OR x.site_id=p_site)
           AND (only_entity IS NULL OR i.entity_id=only_entity)
           -- what is owed to a supplier, or paid to him ahead; a customer's debt is another report
           AND ((x.credit_base>0 AND a.account_kind='LIABILITY') OR (x.debit_base>0 AND a.account_kind='ASSET' AND j.effect_slot ~ '^pay[.]advance(:|$)'))
    ), settled AS MATERIALIZED (
        SELECT o.id, o.open_item_id, o.tender_id, o.occurrence_id, o.allocation_slot, o.amount, o.original_allocation_id,
               CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END AS net
          FROM fin.open_item_allocation o JOIN items i ON i.id=o.open_item_id
         WHERE o.tenant_id=p_tenant AND o.created_at<=as_of_time
    ), basis AS (
        SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant,p_scope,p_business,p_site,extract(epoch FROM as_of_time),
            (SELECT string_agg(id::text,',' ORDER BY id) FROM items),(SELECT string_agg(id::text,',' ORDER BY id) FROM settled))::text,'UTF8')),'hex') AS fingerprint
    ), balances AS (
        SELECT i.*, coalesce(o.paid,0) AS paid FROM items i LEFT JOIN (SELECT open_item_id, sum(net) AS paid FROM settled GROUP BY open_item_id) o ON o.open_item_id=i.id
    ), listed AS (
        -- bills: every bill with what was paid on it; payables: what still stands, bills and advances
        SELECT CASE WHEN b.is_bill THEN 'BILL' ELSE 'ADVANCE' END AS kind, b.id, b.party_id, b.entity_id, b.site_id, b.site_name, b.currency,
               b.occurrence_id AS bill_occurrence, CASE WHEN NOT b.is_bill THEN coalesce(
                 (SELECT g.id FROM pay.tender g WHERE g.tenant_id=p_tenant AND g.occurrence_id=b.occurrence_id),
                 (SELECT min(g.tender_id::text)::uuid FROM fin.open_item_allocation g WHERE g.tenant_id=p_tenant AND g.occurrence_id=b.occurrence_id AND g.original_allocation_id IS NOT NULL)) END AS tender_id,
               b.due_date, b.posted_at AS at, b.original_amount AS amount, b.paid,
               NULL::uuid AS reverses
          FROM balances b WHERE (p_report='supplier_bills' AND b.is_bill) OR (p_report='supplier_payables' AND b.original_amount<>b.paid)
        UNION ALL
        -- payments: one row per bill a payment paid, one per reversal of such a row, and what a payment left over as an advance
        SELECT CASE WHEN o.original_allocation_id IS NOT NULL THEN 'REVERSAL' WHEN o.allocation_slot LIKE 'pay.advance_use:%' THEN 'ADVANCE_USED' ELSE 'PAYMENT' END, o.id, i.party_id, i.entity_id, i.site_id, i.site_name, i.currency,
               i.occurrence_id, o.tender_id, NULL, (SELECT g.posted_at FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.entity_id=i.entity_id
                 AND g.occurrence_id=o.occurrence_id AND g.effect_slot=o.allocation_slot), o.amount, NULL, o.original_allocation_id
          FROM settled o JOIN items i ON i.id=o.open_item_id WHERE p_report='supplier_payments' AND i.is_bill   -- the advance's own side of a use is not a payment
        UNION ALL
        SELECT 'ADVANCE', i.id, i.party_id, i.entity_id, i.site_id, i.site_name, i.currency, NULL, t.id, NULL, i.posted_at, i.original_amount, NULL, NULL
          FROM items i JOIN pay.tender t ON t.tenant_id=p_tenant AND t.occurrence_id=i.occurrence_id
         WHERE p_report='supplier_payments'   -- a bill has no tender on its occurrence, and neither has a reversal: its advance is no new money
    ), numbered AS (
        SELECT l.*, p.name AS supplier, e.legal_name, m.invoice_number, m.invoice_date, t.external_ref,
               row_number() OVER (ORDER BY CASE WHEN p_report='supplier_payments' THEN l.at END DESC, p.name, l.party_id, l.due_date, l.at, l.id) AS n
          FROM listed l
          JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=l.party_id
          JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=l.entity_id
          LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=l.bill_occurrence AND m.state='MATCHED'
          LEFT JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=l.tender_id
    )
    SELECT jsonb_build_object('as_of',as_of_time,'page',p_page,'snapshot',(SELECT fingerprint FROM basis),
        'next_page',CASE WHEN (SELECT count(*) FROM numbered)>(p_page::bigint+1)*500 THEN p_page::bigint+1 END,
        'complete',p_page=0 AND (SELECT count(*) FROM numbered)<=500,
        'business_id',p_business,'site_id',p_site,'rows',coalesce(jsonb_agg(
          jsonb_build_object('id',id,'kind',kind,'business_id',p_business,'site_id',site_id,'site_label',site_name,'supplier_id',party_id,'supplier_label',supplier,
            'entity_id',entity_id,'entity_label',legal_name,'tender_id',tender_id,'currency',currency,'amount',amount::text)
          || CASE WHEN p_report='supplier_payments' THEN jsonb_build_object('paid_at',at,'bank_reference',external_ref,'bill_number',invoice_number,'reverses_id',reverses)
             ELSE jsonb_build_object('bill_number',invoice_number,'bill_date',invoice_date,'due_date',due_date,'posted_at',at,'paid',paid::numeric(38,8)::text,
               'open',(amount-paid)::numeric(38,8)::text,'state',CASE WHEN paid=0 THEN 'OPEN' WHEN paid=amount THEN 'CLEARED' ELSE 'PARTIAL' END) END
          ORDER BY n),'[]'::jsonb))
      INTO result
      FROM numbered WHERE n>p_page::bigint*500 AND n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN
        RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000';
    END IF;
    RETURN result;
END $$;
ALTER FUNCTION api.ui_supplier_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_supplier_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_supplier_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text) TO c10_app_writer;
