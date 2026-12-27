-- 268 (PROVISIONAL number; lane L4, C10-CONNECT). A whole payment to a supplier is taken back, on the console: C-329 ReverseSupplierPayment (267, #539; Center K-213).
-- Read only: no table, grant, hold or registry row changes here, and no new right.
--   * api.ui_payments_back (new): one legal entity, one supplier or all: the newest 200 payments that stand, and how much of each is still on bills and how much paid a later one. For one payment that is named
--     (p_tender) and free the whole request of each way there is: the bank's documents of money that came back, the running drawers of its shop, or its own paper. A person picks the case and writes the
--     reason (H-21.38). Then the approvals that wait, each with the reason why the command would refuse it now, and the last hundred taken back. For the Owner, and for whoever has the command at that place. No amount of a drawer (K-168 (4)).
--   * api._ui_supplier_payment_entity (new, private): the legal entity of a payment to a supplier, NULL for anything else; api._ui_payment_back_refusal (new, private): what stands against a request now.
--     It keeps none of the locks of the plan.
--   * api.ui_b04_effect_basis (265), api._ui_may_finish (261), api._ui_involved (261): know ReverseSupplierPayment. A vote that will not count is said before it is given.
--   * api._ui_names (261): a payment through a bank says to whom, and the drawer of a request that names a payment is found by the shop of that payment.
--   * api.ui_supplier_report (261), api.ui_paid_bills (249), api.ui_supplier_cash (266): a payment that was taken back says so, and nothing of it waits for a bill any more.
--     ui_supplier_cash also gives posted_at of a bill, as ui_supplier_payment_desk does: a payment may not be older than its bill, and the page can say so before the voucher is registered (C10-FLOW, 8117814842).
-- K-3: the replaced bodies are checked by hash first. Renumbering: the file name, the '268' in the messages and 267 in the comments. Tests: tests/app-payments-back.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_may_finish(text,uuid,text,jsonb)')) IS DISTINCT FROM 'b533915b3f7494334bf58ee00e9dc9cf7bfae3c50672345a19edcdd15fac585a' THEN
        RAISE EXCEPTION '268 base differs from the reviewed body of api._ui_may_finish (261)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_involved(uuid,text,jsonb)')) IS DISTINCT FROM 'a62f55e69752dee4e1cd9e673c653cbccaf371d8b73cfabc68a0633c5aa3adb8' THEN
        RAISE EXCEPTION '268 base differs from the reviewed body of api._ui_involved (261)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_names(uuid,uuid[],boolean)')) IS DISTINCT FROM 'd5f4c1b2e1e422fd8c9cb18101f585d524c1b7f22e91eafc094f06109585fbd5' THEN
        RAISE EXCEPTION '268 base differs from the reviewed body of api._ui_names (261)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)')) IS DISTINCT FROM '332e95bb349845de829bd92d688b1836fb5d466910f2bf1cb9645e220fd6db46' THEN
        RAISE EXCEPTION '268 base differs from the reviewed body of api.ui_b04_effect_basis (265)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_supplier_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)')) IS DISTINCT FROM 'e042e9fa7e77a9c7e62abdd234a47c02d48c32bf95bd3dc6578ef53eb08f1174' THEN
        RAISE EXCEPTION '268 base differs from the reviewed body of api.ui_supplier_report (261)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_paid_bills(text,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM 'b207859ac238ff2f7759c4c97e81a4a69d4bf8d8e9090da8ae46c44990c37c47' THEN
        RAISE EXCEPTION '268 base differs from the reviewed body of api.ui_paid_bills (249)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_supplier_cash(text,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '870fdb3557940d8e9b3354eb84179334b00675fb78b679869c804c1f44c94610' THEN
        RAISE EXCEPTION '268 base differs from the reviewed body of api.ui_supplier_cash (266)' USING ERRCODE='55000'; END IF;
END $check$;

DO $needs$ BEGIN
    IF to_regprocedure('api._supplier_payment_reversal_plan(uuid,jsonb)') IS NULL OR to_regclass('pay.supplier_payment_reversal') IS NULL THEN RAISE EXCEPTION '268 requires 267' USING ERRCODE='55000'; END IF;
END $needs$;

CREATE FUNCTION api._ui_supplier_payment_entity(p_tenant uuid, p_tender uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT j.entity_id FROM pay.tender t JOIN fin.journal j ON j.tenant_id = p_tenant AND j.occurrence_id = t.occurrence_id
     WHERE t.tenant_id = p_tenant AND t.id = p_tender AND t.direction = 'OUTFLOW' AND t.party_id IS NOT NULL AND num_nonnulls(t.expense_account_id, t.refund_of_allocation_id, t.refund_of_advance_id) = 0 LIMIT 1
$$;
ALTER FUNCTION api._ui_supplier_payment_entity(uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_supplier_payment_entity(uuid, uuid) FROM PUBLIC;

CREATE FUNCTION api._ui_payment_back_refusal(p_tenant uuid, p_request uuid, p_document jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE plan jsonb; why text;
BEGIN
    -- the plan locks the payment, its bank account or a cashier, and the advances. The block always ends in an exception, which lets those locks go: this is a read of a whole list
    BEGIN plan := api._supplier_payment_reversal_plan(p_tenant, api._supplier_payment_reversal_request(p_document));
        RAISE EXCEPTION 'planned' USING ERRCODE='P0329';
    EXCEPTION WHEN SQLSTATE 'P0329' THEN why := NULL;
        WHEN check_violation OR foreign_key_violation OR unique_violation OR object_not_in_prerequisite_state THEN why := CASE WHEN SQLERRM LIKE 'HELD: %' THEN btrim(split_part(SQLERRM, ':', 2)) ELSE SQLERRM END; END;
    PERFORM api._aud_context(p_tenant);
    -- the approval holds for the drawer that was running, and for the parts the payment was in, when it was asked for. A choice nobody has asked about yet (no request) has neither
    RETURN coalesce(why, CASE WHEN p_request IS NOT NULL AND plan->>'effect_digest' IS DISTINCT FROM (SELECT x.effect_digest::text FROM pol.effect_subject x WHERE x.tenant_id = p_tenant AND x.request_id = p_request)
        THEN CASE WHEN (SELECT s.opened_at FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.id = (plan->>'cash_shift_id')::uuid) > (SELECT x.recorded_at FROM pol.effect_subject x WHERE x.tenant_id = p_tenant AND x.request_id = p_request)
                  THEN 'DRAWER_CHANGED' ELSE 'PAYMENT_CHANGED' END END);
END $$;
ALTER FUNCTION api._ui_payment_back_refusal(uuid, uuid, jsonb) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_payment_back_refusal(uuid, uuid, jsonb) FROM PUBLIC;

CREATE FUNCTION api.ui_payments_back(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid, p_supplier uuid, p_tender uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := clock_timestamp(); place iam.scope_registry; here uuid; may jsonb; ok_here boolean; ok_root boolean; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'ReverseSupplierPayment'); END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier payments are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_tender IS NOT NULL AND api._ui_supplier_payment_entity(p_tenant, p_tender) IS DISTINCT FROM p_entity THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    here := api._entity_scope(p_tenant, p_entity);
    -- what this person may do: ask (at the root, where the approval stands), and take it back (there and at the legal entity)
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, here, 'ReverseSupplierPayment'); ok_here := true;
    EXCEPTION WHEN insufficient_privilege THEN ok_here := false; END;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), 'ReverseSupplierPayment'); ok_root := true;
    EXCEPTION WHEN insufficient_privilege THEN ok_root := false; END;
    may := jsonb_build_object('ask', ok_root, 'take_back', ok_root AND ok_here);
    PERFORM api._aud_context(p_tenant);
    WITH every AS MATERIALIZED (   -- payments to suppliers out of this legal entity, those that stand and those taken back, each the newest first
        SELECT t.*, r.id AS back_id, r.reversal_case, r.reason, r.actual_at AS back_at, r.created_at AS back_recorded_at, r.tender_id AS back_tender,
               row_number() OVER (PARTITION BY r.id IS NULL ORDER BY coalesce(r.created_at, t.created_at) DESC, t.id) AS n
          FROM pay.tender t LEFT JOIN pay.supplier_payment_reversal r ON r.tenant_id=p_tenant AND r.payment_tender_id=t.id
         WHERE t.tenant_id=p_tenant AND t.direction='OUTFLOW' AND t.party_id IS NOT NULL AND (p_supplier IS NULL OR t.party_id=p_supplier OR t.id=p_tender) AND num_nonnulls(t.expense_account_id, t.refund_of_allocation_id, t.refund_of_advance_id)=0
           AND EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id=p_tenant AND j.occurrence_id=t.occurrence_id AND j.entity_id=p_entity)
    ), told AS MATERIALIZED (
        SELECT e.*, c.site_id, c.custodian_id, c.cash_ledger_account_id, jsonb_build_object('tender_id', e.id, 'supplier_id', e.party_id, 'supplier_label', y.name, 'paid_at', e.actual_at, 'recorded_at', e.created_at, 'paid_from', CASE WHEN c.id IS NULL THEN 'BANK' ELSE 'CASH' END,
                   'bank_reference', e.external_ref, 'account_alias', b.account_alias, 'drawer', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('custodian_id', c.custodian_id, 'site_id', c.site_id, 'site_label', s.name, 'opened_at', c.opened_at) END,
                   'amount', trim_scale(e.amount)::text, 'currency', e.currency) AS facts
          FROM (SELECT * FROM every WHERE n<=CASE WHEN back_id IS NULL THEN 200 ELSE 100 END OR id=p_tender ORDER BY n, id LIMIT 301) e JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=e.party_id
          LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=e.bank_account_id LEFT JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.id=e.cash_shift_id LEFT JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id
    ), ahead AS MATERIALIZED (   -- what waits with the supplier out of each payment: the rule of api._advance_items (149) and api._open_item_position for all of them at once
        SELECT o.id, sum(i.original_amount-coalesce(u.net, 0)) AS free
          FROM (SELECT t.id, t.occurrence_id AS occ FROM told t WHERE t.back_id IS NULL UNION SELECT t.id, a.occurrence_id FROM told t JOIN fin.open_item_allocation a ON a.tenant_id=p_tenant AND a.tender_id=t.id AND a.original_allocation_id IS NOT NULL WHERE t.back_id IS NULL) o
          JOIN fin.journal j ON j.tenant_id=p_tenant AND j.occurrence_id=o.occ JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.journal_id=j.id AND l.debit_base>0 JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.journal_line_id=l.id
          LEFT JOIN LATERAL (SELECT sum(CASE WHEN x.original_allocation_id IS NULL THEN x.amount ELSE -x.amount END) AS net FROM fin.open_item_allocation x WHERE x.tenant_id=p_tenant AND x.open_item_id=i.id) u ON true GROUP BY o.id
    ), stands AS MATERIALIZED (   -- on_bills: what C-263 can take off first. The rest that is not free paid a later bill
        SELECT t.*, coalesce(f.free, 0) AS free, u.on_bills FROM told t LEFT JOIN ahead f ON f.id=t.id
         CROSS JOIN LATERAL (SELECT coalesce(sum(o.amount), 0) AS on_bills FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.tender_id=t.id AND o.occurrence_id=t.occurrence_id AND o.original_allocation_id IS NULL
                                AND NOT EXISTS (SELECT FROM fin.open_item_allocation r WHERE r.tenant_id=p_tenant AND r.original_allocation_id=o.id)) u
         WHERE t.back_id IS NULL
    ), said AS MATERIALIZED (
        SELECT t.*, t.facts || jsonb_build_object('free', trim_scale(t.free)::text, 'on_bills', trim_scale(t.on_bills)::text, 'used_later', trim_scale(t.amount-t.free-t.on_bills)::text,
                   'why_not', CASE WHEN t.free=t.amount THEN NULL WHEN t.amount-t.free-t.on_bills>0 THEN 'USED_LATER' ELSE 'NOT_FREE' END) AS row FROM stands t
    ), one AS MATERIALIZED (SELECT * FROM stands WHERE id=p_tender AND free=amount
    ), papers AS MATERIALIZED (   -- the bank's documents of money that came in, registered at this legal entity, whose reference nothing bears
        SELECT v.artifact_id, f.created_at, d.doc FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
         WHERE v.tenant_id=p_tenant AND v.scope_id=here AND v.kind='BANK_RETURN_ADVICE' AND NOT pay.bank_reference_in_use(p_tenant, (d.doc->>'bank_account_id')::uuid, d.doc->>'external_ref')
    ), ways AS MATERIALIZED (   -- every request there is for the payment that is named, when it is free, but for the reason
        SELECT w.*, api._ui_payment_back_refusal(p_tenant, NULL, w.request || jsonb_build_object('reason', '-')) AS why FROM (
            SELECT t.id, 'MONEY_BACK' AS way, jsonb_build_object('tender_id', t.id, 'case', 'MONEY_BACK', 'bank_evidence_id', h.artifact_id) AS request,
                   jsonb_build_object('bank_reference', h.doc->'external_ref', 'came_back_at', h.doc->'actual_at', 'registered_at', h.created_at) AS about, h.created_at AS since
              FROM one t JOIN papers h ON (h.doc->>'bank_account_id')::uuid=t.bank_account_id AND (h.doc->>'amount')::numeric=t.amount AND h.doc->>'currency'=t.currency AND (h.doc->>'actual_at')::timestamptz BETWEEN t.actual_at AND at
            UNION ALL
            SELECT t.id, 'MONEY_BACK', jsonb_build_object('tender_id', t.id, 'case', 'MONEY_BACK', 'custodian_id', c.custodian_id), jsonb_build_object('drawer', jsonb_build_object('custodian_id', c.custodian_id, 'site_label', s.name, 'opened_at', c.opened_at)), c.opened_at
              FROM one t JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.site_id=t.site_id AND api._w4_current_member(p_tenant, c.custodian_id) JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id
             WHERE coalesce((SELECT e.state FROM pay.cash_shift_event e WHERE e.tenant_id=p_tenant AND e.shift_id=c.id ORDER BY e.event_no DESC LIMIT 1), 'OPEN')='OPEN'
            UNION ALL
            SELECT t.id, 'WRITTEN_WRONG', jsonb_build_object('tender_id', t.id, 'case', 'WRITTEN_WRONG', 'evidence_id', t.evidence_id), '{}'::jsonb, t.created_at FROM one t) w
    )
    SELECT jsonb_build_object('as_of', at, 'entity_id', p_entity, 'supplier_id', p_supplier, 'may', may,
        -- the payments that stand. why_not NOT_FREE: its bills come off first (paid_bills); USED_LATER: a part of it paid a later bill, and there is no way back of that yet
        'rows', (SELECT coalesce(jsonb_agg(t.row ORDER BY t.n), '[]'::jsonb) FROM said t WHERE t.n<=200),
        -- the one that is named. 'choices' are whole requests but for the reason, which a person writes. No choice of money that came back: BANK_DOCUMENT, the paper has to be registered first, as 'bank_paper' says; or
        -- NO_DRAWER, none is running at its shop. Both ways are null when the payment is not free; null for a payment that was taken back already
        'payment', (SELECT t.row || jsonb_build_object(
                       'bank_paper', CASE WHEN t.bank_account_id IS NOT NULL THEN jsonb_build_object('scope_id', here, 'bank_account_id', t.bank_account_id, 'amount', trim_scale(t.amount)::text, 'currency', t.currency) END,
                       'money_back', CASE WHEN t.free=t.amount THEN (SELECT jsonb_build_object('why_not', CASE WHEN count(*)=0 THEN CASE WHEN t.bank_account_id IS NULL THEN 'NO_DRAWER' ELSE 'BANK_DOCUMENT' END WHEN count(*) FILTER (WHERE w.why IS NULL)=0 THEN min(w.why) END,
                                'choices', coalesce(jsonb_agg(w.about || jsonb_build_object('why_not', w.why, 'request', CASE WHEN w.why IS NULL THEN w.request END) ORDER BY w.since, w.request::text), '[]'::jsonb)) FROM ways w WHERE w.way='MONEY_BACK') END,
                       'written_wrong', (SELECT jsonb_build_object('why_not', w.why, 'request', CASE WHEN w.why IS NULL THEN w.request END) FROM ways w WHERE w.way='WRITTEN_WRONG')) FROM said t WHERE t.id=p_tender),
        'more_rows', (SELECT count(*)>200 FROM every WHERE back_id IS NULL),
        -- asked for and not carried out yet. 'why_not' is what the command would answer now
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until, 'can_finish', k.can_finish AND NOT z.void AND z.why IS NULL, 'vote_not_counted', z.void,
                       'why_not', z.why, 'supplier_id', e.party_id, 'supplier_label', y.name, 'paid_at', e.actual_at, 'bank_reference', e.external_ref, 'in_cash', e.cash_shift_id IS NOT NULL, 'amount', trim_scale(e.amount)::text, 'currency', e.currency,
                       'came_back', (SELECT jsonb_build_object('bank_reference', d.doc->'external_ref', 'came_back_at', d.doc->'actual_at') FROM ops.evidence_artifact f CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
                                      WHERE f.tenant_id=p_tenant AND f.id=(k.document->>'bank_evidence_id')::uuid),
                       'request', k.document) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                   -- a payment taken back since: its other requests lead nowhere
                   FROM api._ui_open_requests(p_subject, p_tenant, 'ReverseSupplierPayment') k JOIN every e ON e.id=(k.document->>'tender_id')::uuid AND e.back_id IS NULL JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=e.party_id
                   CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'ReverseSupplierPayment', k.document) AS void, api._ui_payment_back_refusal(p_tenant, k.request_id, k.document) AS why) z),
        -- the last hundred that were taken back: which case, why, and where the money came in
        'taken_back', (SELECT coalesce(jsonb_agg(t.facts || jsonb_build_object('reversal_id', t.back_id, 'case', t.reversal_case, 'reason', t.reason, 'back_at', t.back_at, 'taken_back_at', t.back_recorded_at, 'back_reference', g.external_ref,
                       'back_drawer', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('custodian_id', c.custodian_id, 'site_label', s.name, 'opened_at', c.opened_at) END) ORDER BY t.n), '[]'::jsonb)
                   FROM told t LEFT JOIN pay.tender g ON g.tenant_id=p_tenant AND g.id=t.back_tender LEFT JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.id=g.cash_shift_id LEFT JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id WHERE t.back_id IS NOT NULL AND t.n<=100),
        'more_taken_back', (SELECT count(*)>100 FROM every WHERE back_id IS NOT NULL)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_payments_back(text, uuid, uuid, uuid, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_payments_back(text, uuid, uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_payments_back(text, uuid, uuid, uuid, uuid, uuid) TO c10_app_writer;

CREATE OR REPLACE FUNCTION api._ui_may_finish(p_subject text, p_tenant uuid, p_action text, p_document jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid;
BEGIN
    -- outside the block below: a subject that is not bound is refused, never answered with false
    PERFORM api._require_bound_subject(p_subject);
    IF p_action = 'RecordReceiptEvidence' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->'evidence_ids'->>0)::uuid AND v.kind = 'GOODS_RECEIPT_NOTE';
    ELSIF p_action = 'RecordManualBankTender' THEN
        SELECT api._entity_scope(p_tenant, b.entity_id) INTO sc FROM pay.bank_account b WHERE b.tenant_id = p_tenant AND b.id = (p_document->>'bank_account_id')::uuid;
    ELSIF p_action = 'AllocateOpenItem' THEN
        SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = (p_document->>'open_item_id')::uuid;
    ELSIF p_action = 'ReverseTenderAllocation' THEN
        -- the legal entity of the bill; the command also asks for the right at the root, where the approval stands
        SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item_allocation o JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = o.open_item_id WHERE o.tenant_id = p_tenant AND o.id = (p_document->>'allocation_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'PaySupplierInCash' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->>'evidence_id')::uuid AND v.kind = 'SUPPLIER_CASH_VOUCHER';
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'ReverseSupplierPayment' THEN
        -- the legal entity in whose books the payment stands; the command also asks for the right at the root, where the approval stands
        sc := api._entity_scope(p_tenant, api._ui_supplier_payment_entity(p_tenant, (p_document->>'tender_id')::uuid));
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'RecordOperatingExpense' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->>'evidence_id')::uuid AND v.kind = 'EXPENSE_VOUCHER';
    ELSIF p_action IN ('CancelOrder','AcceptReturn') THEN
        SELECT g.id INTO sc FROM com.customer_order o JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = o.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL
         WHERE o.tenant_id = p_tenant AND o.id = (p_document->>'order_id')::uuid;
    ELSIF p_action = 'RecordVerifiedRefund' THEN
        SELECT g.id INTO sc FROM api._customer_advance(p_tenant, (p_document->>'original_tender_id')::uuid) a JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = a.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL;
    ELSIF p_action IN ('ReverseOperatingExpense','ReclassifyOperatingExpense') THEN
        sc := api._ui_expense_scope(p_tenant, (p_document->>'expense_voucher_id')::uuid);
    ELSIF p_action = 'SettleTransfer' THEN
        -- where the goods turned up, or where they left; the command also asks for the right at the root, where the approval stands
        SELECT api._site_scope(p_tenant, CASE p_document->>'settlement_kind' WHEN 'RECEIVED_LATER' THEN t.to_site_id ELSE t.from_site_id END) INTO sc
          FROM inv.transfer t WHERE t.tenant_id = p_tenant AND t.id = (p_document->>'transfer_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'ManageCashShift' THEN
        -- the shop of the drawer; the command also asks for the right at the root, where the approval stands
        SELECT g.id INTO sc FROM pay.cash_shift x JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = x.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL WHERE x.tenant_id = p_tenant AND x.id = (p_document->>'cash_shift_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action IN ('RecordYield','ReverseYield') THEN
        -- where the order is made; the command also asks for the right at the root, where the approval stands
        SELECT api._site_scope(p_tenant, o.site_id) INTO sc FROM mfg.work_order o WHERE o.tenant_id = p_tenant AND o.id = CASE p_action WHEN 'RecordYield' THEN (p_document->>'work_order_id')::uuid
                 ELSE (SELECT y.work_order_id FROM mfg.yield y WHERE y.tenant_id = p_tenant AND y.id = (p_document->>'yield_id')::uuid) END;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'TransformLot' THEN
        -- where the goods stand; the command also asks for the right at the root, where the approval stands
        SELECT api._site_scope(p_tenant, l.site_id) INTO sc FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = (p_document->'input_lines'->0->>'location_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSE sc := mdm._tenant_root(p_tenant); END IF;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, sc, p_action);
    EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN true;
END $$;

CREATE OR REPLACE FUNCTION api._ui_involved(p_tenant uuid, p_action text, p_document jsonb) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(array_agg(DISTINCT x.who) FILTER (WHERE x.who IS NOT NULL), '{}') FROM (
        SELECT v.origin_actor_id FROM ops.artifact_provenance v
         WHERE v.tenant_id = p_tenant AND v.artifact_id IN ((p_document->>'evidence_id')::uuid, (p_document->>'bank_evidence_id')::uuid) AND p_action IN ('RecordOperatingExpense','RecordManualBankTender','ReverseOperatingExpense','PaySupplierInCash','ReverseSupplierPayment')
        UNION ALL SELECT (p_document->>'custodian_id')::uuid WHERE p_action IN ('RecordOperatingExpense','PaySupplierInCash','ReverseSupplierPayment')
        -- a whole payment taken back (267): who recorded it, who registered its paper, the cashier whose drawer paid
        UNION ALL SELECT unnest(ARRAY[y.actor_id, v.origin_actor_id, s.custodian_id]) FROM pay.tender t JOIN ops.occurrence y ON y.tenant_id = p_tenant AND y.id = t.occurrence_id
                  LEFT JOIN ops.artifact_provenance v ON v.tenant_id = p_tenant AND v.artifact_id = t.evidence_id LEFT JOIN pay.cash_shift s ON s.tenant_id = p_tenant AND s.id = t.cash_shift_id
         WHERE p_action = 'ReverseSupplierPayment' AND t.tenant_id = p_tenant AND t.id = (p_document->>'tender_id')::uuid
        -- what a cash payment to a supplier left over: the cashier whose drawer paid it (257)
        UNION ALL SELECT s.custodian_id FROM pay.tender t JOIN pay.cash_shift s ON s.tenant_id = p_tenant AND s.id = t.cash_shift_id
         WHERE p_action = 'AllocateOpenItem' AND t.tenant_id = p_tenant AND t.id = (p_document->>'tender_id')::uuid AND t.direction = 'OUTFLOW'
        -- taken back: who recorded the expense, who registered its voucher, whose drawer paid and whose gets the money
        UNION ALL SELECT unnest(ARRAY[x.actor_id, (SELECT v.origin_actor_id FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = x.evidence_id AND v.kind = 'EXPENSE_VOUCHER'),
                 (SELECT s.custodian_id FROM pay.tender t JOIN pay.cash_shift s ON s.tenant_id = p_tenant AND s.id = t.cash_shift_id WHERE t.tenant_id = p_tenant AND t.id = x.tender_id), (p_document->>'custodian_id')::uuid])
          FROM fin.expense_voucher x WHERE p_action = 'ReverseOperatingExpense' AND x.tenant_id = p_tenant AND x.id = (p_document->>'expense_voucher_id')::uuid
        -- goods that did not arrive: who sent the shipment and who received it
        UNION ALL SELECT o.actor_id FROM inv.transfer t JOIN ops.occurrence o ON o.tenant_id = p_tenant AND (o.id = t.occurrence_id
                    OR o.id IN (SELECT e.occurrence_id FROM inv.transfer_event e WHERE e.tenant_id = p_tenant AND e.transfer_id = t.id AND e.kind = 'RECEIVED'))
         WHERE p_action = 'SettleTransfer' AND t.tenant_id = p_tenant AND t.id = (p_document->>'transfer_id')::uuid
        -- the difference of a count: whose drawer it is, who counted, who registered the sheet
        UNION ALL SELECT unnest(ARRAY[(p_document->>'custodian_id')::uuid, (api._cash_count(p_tenant, k.id, k.opening)->>'counted_by')::uuid,
                 (SELECT v.origin_actor_id FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->>'evidence_id')::uuid)])
          FROM (SELECT (p_document->>'cash_shift_id')::uuid AS id, api._cash_count_is_opening(p_tenant, (p_document->>'cash_shift_id')::uuid, (p_document->>'evidence_id')::uuid) AS opening) k WHERE p_action = 'ManageCashShift'
        -- what an order gave: who took its materials or brought them back; taken back again: who wrote it down
        UNION ALL SELECT o.actor_id FROM ops.occurrence o WHERE p_action = 'RecordYield' AND o.tenant_id = p_tenant
           AND o.id IN (SELECT x.occurrence_id FROM mfg.wip_record x WHERE x.tenant_id = p_tenant AND x.work_order_id = (p_document->>'work_order_id')::uuid
                        UNION ALL SELECT x.occurrence_id FROM mfg.input_return x WHERE x.tenant_id = p_tenant AND x.work_order_id = (p_document->>'work_order_id')::uuid)
        UNION ALL SELECT o.actor_id FROM mfg.yield y JOIN ops.occurrence o ON o.tenant_id = p_tenant AND o.id = y.occurrence_id
         WHERE p_action = 'ReverseYield' AND y.tenant_id = p_tenant AND y.id = (p_document->>'yield_id')::uuid
        -- moved to another expense account: who recorded the expense, who registered its voucher, who made the move before
        UNION ALL SELECT unnest(ARRAY[x.actor_id, (SELECT v.origin_actor_id FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = x.evidence_id AND v.kind = 'EXPENSE_VOUCHER'),
                 (SELECT m.actor_id FROM fin.expense_reclassification m WHERE m.tenant_id = p_tenant AND m.expense_voucher_id = x.id ORDER BY m.step DESC LIMIT 1)])
          FROM fin.expense_voucher x WHERE p_action = 'ReclassifyOperatingExpense' AND x.tenant_id = p_tenant AND x.id = (p_document->>'expense_voucher_id')::uuid
        UNION ALL SELECT v.origin_actor_id FROM pay.tender t JOIN ops.artifact_provenance v ON v.tenant_id = t.tenant_id AND v.artifact_id = t.evidence_id
         WHERE p_action = 'AllocateOpenItem' AND t.tenant_id = p_tenant AND t.id = (p_document->>'tender_id')::uuid
        -- a payment taken off a bill (248): who recorded the payment, who registered its paper, the cashier whose drawer paid
        UNION ALL SELECT unnest(ARRAY[y.actor_id, v.origin_actor_id, s.custodian_id]) FROM fin.open_item_allocation x JOIN pay.tender t ON t.tenant_id = p_tenant AND t.id = x.tender_id
                  JOIN ops.occurrence y ON y.tenant_id = p_tenant AND y.id = t.occurrence_id LEFT JOIN ops.artifact_provenance v ON v.tenant_id = p_tenant AND v.artifact_id = t.evidence_id
                  LEFT JOIN pay.cash_shift s ON s.tenant_id = p_tenant AND s.id = t.cash_shift_id
         WHERE p_action = 'ReverseTenderAllocation' AND x.tenant_id = p_tenant AND x.id = (p_document->>'allocation_id')::uuid
        UNION ALL SELECT unnest(api._bills_entered_by(p_tenant, CASE p_action WHEN 'AllocateOpenItem' THEN ARRAY[(p_document->>'open_item_id')::uuid]
                 WHEN 'ReverseTenderAllocation' THEN ARRAY(SELECT x.open_item_id FROM fin.open_item_allocation x WHERE x.tenant_id = p_tenant AND x.id = (p_document->>'allocation_id')::uuid)
                 WHEN 'RecordManualBankTender' THEN ARRAY(SELECT (e->>'open_item_id')::uuid FROM jsonb_array_elements(p_document->'allocations') e)
                 WHEN 'PaySupplierInCash' THEN ARRAY(SELECT (e->>'open_item_id')::uuid FROM jsonb_array_elements(p_document->'allocations') e) ELSE '{}' END))) x(who)
$$;

CREATE OR REPLACE FUNCTION api._ui_names(p_tenant uuid, p_ids uuid[], p_money boolean) RETURNS TABLE (id uuid, kind text, label text, facts jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH ids AS MATERIALIZED (SELECT DISTINCT u AS id FROM unnest(p_ids) u)
    SELECT i.id, 'ENTITY' AS kind, t.legal_name AS label, NULL::jsonb AS facts FROM ids i JOIN org.legal_entity t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'BUSINESS', t.name, NULL FROM ids i JOIN org.business t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'SITE', t.name, NULL FROM ids i JOIN org.site t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'LOCATION', s.name || ' / ' || t.location_code, NULL FROM ids i JOIN org.location t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
    UNION ALL SELECT i.id, 'PARTY', t.name, NULL FROM ids i JOIN mdm.party t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ITEM', t.name, NULL FROM ids i JOIN mdm.item t ON t.tenant_id = p_tenant AND t.id = i.id
    -- goods that moved: which, how much, where and when; a delivery also by its order
    UNION ALL SELECT i.id, 'MOVEMENT', y.name, jsonb_build_object('quantity', trim_scale(m.qty)::text, 'unit', u.unit_code, 'direction', CASE WHEN m.to_account_id IS NOT NULL THEN 'IN' ELSE 'OUT' END, 'occurred_at', m.occurred_at,
                'site_label', s.name, 'location_code', l.location_code, 'lot_code', g.lot_code, 'order_code', w.order_code, 'supplier_label', p.name)
                FROM ids i JOIN inv.movement m ON m.tenant_id = p_tenant AND m.id = i.id JOIN inv.stock_account k ON k.tenant_id = p_tenant AND k.id = coalesce(m.to_account_id, m.from_account_id)
                JOIN mdm.item y ON y.tenant_id = p_tenant AND y.id = k.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.uom_id
                JOIN org.location l ON l.tenant_id = p_tenant AND l.id = k.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id LEFT JOIN inv.stock_lot g ON g.tenant_id = p_tenant AND g.id = k.lot_id
                LEFT JOIN pur.receipt_evidence e ON e.tenant_id = p_tenant AND e.occurrence_id = m.occurrence_id LEFT JOIN pur.purchase_order w ON w.tenant_id = p_tenant AND w.id = e.po_id
                LEFT JOIN mdm.party p ON p.tenant_id = p_tenant AND p.id = w.supplier_id
    -- a lot by its goods and what is printed on it
    UNION ALL SELECT i.id, 'LOT', m.name, jsonb_build_object('lot_code', t.lot_code, 'expiry_date', api._lot_expiry(p_tenant, t.id)) FROM ids i JOIN inv.stock_lot t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id
    UNION ALL SELECT i.id, 'UNIT', t.unit_code, NULL FROM ids i JOIN mdm.unit t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ACCOUNT', t.account_code, jsonb_build_object('names', api._account_names(p_tenant, t.id)) FROM ids i JOIN fin.account t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ORDER', t.order_code, jsonb_build_object('supplier_label', y.name, 'state', t.state) FROM ids i JOIN pur.purchase_order t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.supplier_id
    -- a line of an order: what was ordered, to set beside what came
    UNION ALL SELECT i.id, 'ORDER_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'ordered', trim_scale(t.qty)::text, 'unit', u.unit_code)
                -- the person who asked may be somebody to whom the order page shows no price
                || CASE WHEN p_money THEN jsonb_build_object('unit_price', trim_scale(t.unit_price)::text) ELSE '{}'::jsonb END
                FROM ids i JOIN pur.purchase_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = t.uom_id
    UNION ALL SELECT i.id, 'BANK_ACCOUNT', t.account_alias, jsonb_build_object('names', api._account_names(p_tenant, t.ledger_account_id)) FROM ids i JOIN pay.bank_account t ON t.tenant_id = p_tenant AND t.id = i.id
    -- a bill by the number the supplier gave it, a running cost still owed by its words; an opening balance has neither
    UNION ALL SELECT i.id, 'BILL', coalesce(m.invoice_number, v.description), jsonb_build_object('supplier_label', y.name, 'due_date', t.due_date)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.original_amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.open_item t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
                JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = t.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id
                LEFT JOIN pur.invoice_match m ON m.tenant_id = p_tenant AND m.occurrence_id = j.occurrence_id AND m.state = 'MATCHED'
                LEFT JOIN fin.expense_voucher v ON v.tenant_id = p_tenant AND v.occurrence_id = j.occurrence_id
               WHERE j.effect_slot <> 'pay.customer_advance'
    -- what one payment paid of one bill: the bill by its number, the payment by its reference; cash out of a drawer has none
    UNION ALL SELECT i.id, 'BILL_PAYMENT', w.d->>'label', w.d-'label'-CASE WHEN p_money THEN '{}'::text[] ELSE ARRAY['amount','currency'] END
                FROM ids i JOIN fin.open_item_allocation o ON o.tenant_id = p_tenant AND o.id = i.id CROSS JOIN LATERAL (SELECT api._ui_bill_payment(p_tenant, o.id) AS d) w WHERE w.d IS NOT NULL
    -- money a customer left (190): whose, where and when
    UNION ALL SELECT i.id, 'CUSTOMER_ADVANCE', y.name, jsonb_build_object('site_label', s.name, 'taken_at', n.actual_at)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.original_amount)::text, 'currency', t.currency, 'owes', trim_scale(api._customer_owes(p_tenant, l.site_id, t.party_id, t.currency))::text) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.open_item t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
                JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = t.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id AND j.effect_slot = 'pay.customer_advance'
                JOIN pay.tender n ON n.tenant_id = p_tenant AND n.occurrence_id = j.occurrence_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
    -- the earlier payment whose rest is used, by the bank's reference; cash at a counter has none and is known by who gave it
    UNION ALL SELECT i.id, 'PAYMENT', t.external_ref, jsonb_build_object('paid_at', t.actual_at) || CASE WHEN t.direction = 'INFLOW' THEN jsonb_build_object('customer_label', y.name)
                     WHEN t.cash_shift_id IS NOT NULL THEN jsonb_build_object('supplier_label', y.name, 'in_cash', true) WHEN t.party_id IS NOT NULL THEN jsonb_build_object('supplier_label', y.name) ELSE '{}'::jsonb END
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END FROM ids i JOIN pay.tender t ON t.tenant_id = p_tenant AND t.id = i.id
                LEFT JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
    UNION ALL SELECT i.id, 'DOCUMENT', NULL, jsonb_build_object('document_kind', t.kind, 'registered_at', f.created_at)
                -- the number on a customer's slip: who approves sets it beside the paper (193)
                || CASE WHEN t.kind = 'SALE_RETURN_SLIP' THEN jsonb_build_object('paper_no', api._return_slip_no(p_tenant, i.id)) ELSE '{}'::jsonb END
                || CASE WHEN t.kind = 'STOCK_SHEET' THEN jsonb_build_object('paper_no', convert_from(f.object_bytes, 'UTF8')::jsonb->>'sheet_no') ELSE '{}'::jsonb END
                -- the bank's paper of money that came back: the books take its date
                || CASE WHEN t.kind = 'BANK_RETURN_ADVICE' THEN (SELECT jsonb_build_object('external_ref', z.doc->'external_ref', 'came_back_at', z.doc->'actual_at')
                       || CASE WHEN p_money THEN jsonb_build_object('amount', z.doc->'amount', 'currency', z.doc->'currency') ELSE '{}'::jsonb END FROM (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) z) ELSE '{}'::jsonb END
                FROM ids i JOIN ops.artifact_provenance t ON t.tenant_id = p_tenant AND t.artifact_id = i.id
                JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = i.id
    -- a running cost by its words: a request to take one back names nothing else
    UNION ALL SELECT i.id, 'EXPENSE', t.description, jsonb_build_object('site_label', s.name, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id), 'paid_from', t.paid_from, 'actual_at', t.actual_at, 'party_label', y.name)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.expense_voucher t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN fin.account a ON a.tenant_id = p_tenant AND a.id = fin.expense_account_now(p_tenant, t.id) LEFT JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
    -- whose drawer pays: the keeper's newest one at the shop the same request names, by the shop and the time it was opened
    UNION ALL SELECT i.id, 'DRAWER', w.d->>'site_label', w.d-'site_label' FROM ids i JOIN iam.principal o ON o.id = i.id JOIN ids x ON true
                JOIN org.site t ON t.tenant_id = p_tenant AND t.id = coalesce((SELECT e.site_id FROM fin.expense_voucher e WHERE e.tenant_id = p_tenant AND e.id = x.id),
                       (SELECT h.site_id FROM pay.tender g JOIN pay.cash_shift h ON h.tenant_id = p_tenant AND h.id = g.cash_shift_id WHERE g.tenant_id = p_tenant AND g.id = x.id), x.id)
                CROSS JOIN LATERAL (SELECT api._ui_drawer(p_tenant, t.id, i.id) AS d) w WHERE w.d IS NOT NULL
    -- a line of a count that differs. Who may ask for its adjustment reads the books on the count page
    UNION ALL SELECT i.id, 'COUNT_DIFFERENCE', m.name, jsonb_build_object('difference', trim_scale(t.signed_base_delta)::text, 'unit', u.unit_code, 'counted', trim_scale(o.base_qty)::text)
                || coalesce((SELECT jsonb_build_object('lot_code', z.lot_code) FROM inv.stock_lot z WHERE z.tenant_id = p_tenant AND z.id = k.lot_id), '{}'::jsonb)
                FROM ids i JOIN inv.count_discrepancy t ON t.tenant_id = p_tenant AND t.id = i.id JOIN inv.count_observation o ON o.tenant_id = p_tenant AND o.id = t.observation_id
                JOIN inv.stock_account k ON k.tenant_id = p_tenant AND k.id = o.account_id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = k.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    UNION ALL SELECT i.id, 'COUNT', s.name || ' / ' || l.location_code, jsonb_build_object('sheet_no', t.sheet_no, 'counted_at', t.snapshot_at) FROM ids i JOIN inv.count_session t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN org.location l ON l.tenant_id = p_tenant AND l.id = t.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
    -- a sale: who asked for it to be taken back may see no other sale, but this one is open to that person
    UNION ALL SELECT i.id, 'SALE', t.order_code, jsonb_build_object('sold_at', t.sold_at, 'site_label', s.name, 'customer_label', y.name)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.net_amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN com.customer_order t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.customer_id
    -- a line of a sale: what was sold, to set beside what comes back
    UNION ALL SELECT i.id, 'SALE_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'sold', trim_scale(t.qty)::text, 'unit', u.unit_code)
                || CASE WHEN p_money THEN jsonb_build_object('unit_price', trim_scale(t.unit_price)::text) ELSE '{}'::jsonb END
                FROM ids i JOIN com.order_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = t.uom_id
    -- a shipment by the number on its paper, and a part of it: what was sent and what is still on the way
    UNION ALL SELECT i.id, 'TRANSFER', t.sheet_no, jsonb_build_object('from_label', f.name || ' / ' || a.location_code, 'to_label', g.name || ' / ' || b.location_code, 'sent_at', t.dispatched_at)
                FROM ids i JOIN inv.transfer t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site f ON f.tenant_id = p_tenant AND f.id = t.from_site_id JOIN org.site g ON g.tenant_id = p_tenant AND g.id = t.to_site_id
                JOIN org.location a ON a.tenant_id = p_tenant AND a.id = t.from_location_id JOIN org.location b ON b.tenant_id = p_tenant AND b.id = t.to_location_id
    UNION ALL SELECT i.id, 'TRANSFER_LINE', m.name, jsonb_build_object('sent', trim_scale(l.base_qty)::text, 'unit', u.unit_code, 'lot_code', z.lot_code,
                        'on_the_way', trim_scale(l.base_qty - coalesce((SELECT sum(x.base_qty) FROM inv.transfer_event_line x WHERE x.tenant_id = p_tenant AND x.transfer_line_id = l.id), 0))::text)
                FROM ids i JOIN inv.transfer_line l ON l.tenant_id = p_tenant AND l.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = l.item_id
                JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = l.base_uom_id LEFT JOIN inv.stock_lot z ON z.tenant_id = p_tenant AND z.id = l.lot_id
    -- one running of a drawer: the shop and when it was opened and closed
    UNION ALL SELECT i.id, 'CASH_SHIFT', s.name, jsonb_build_object('opened_at', t.opened_at, 'closed_at', (SELECT e.actual_at FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = t.id AND e.kind = 'CLOSE'))
                FROM ids i JOIN pay.cash_shift t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
    -- an order to make goods by its number: what was planned, and what of each material is in the pot beside what the recipe asks for that plan
    UNION ALL SELECT i.id, 'WORK_ORDER', t.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'planned', trim_scale(t.planned_qty)::text, 'unit', u.unit_code, 'state', t.state,
                        'materials', api._ui_order_materials(p_tenant, t.id))
                FROM ids i JOIN mfg.work_order t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    UNION ALL SELECT i.id, 'YIELD', o.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'made', trim_scale(t.output_qty)::text, 'spoiled', trim_scale(t.waste_qty)::text, 'unit', u.unit_code,
                        'made_at', t.actual_at, 'sheet_no', t.sheet_no)
                FROM ids i JOIN mfg.yield t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mfg.work_order o ON o.tenant_id = p_tenant AND o.id = t.work_order_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = o.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = o.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    -- the method a request rests on, by its version
    UNION ALL SELECT i.id, 'METHOD', t.version_key, NULL FROM ids i JOIN pol.registered_definition t ON t.tenant_id = p_tenant AND t.id = i.id AND t.family_key = 'method_version_ref'
$$;

CREATE OR REPLACE FUNCTION api.ui_b04_effect_basis(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_request jsonb)
RETURNS TABLE (amount text, currency text, effect_digest text, request jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        ver bigint; cur text; env tre.budget_envelope; d text; amt text; plan jsonb; asked boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR jsonb_typeof(q) IS DISTINCT FROM 'object'
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','PaySupplierInCash','AllocateOpenItem','ReverseTenderAllocation','ReverseSupplierPayment','RecordDirectPurchase','ReturnSupplierGoods','RecognizeSupplierCreditNote','ReverseSupplierCreditNote','RecordDisposition','ApproveCountAdjustment','SettleTransfer','RecordYield','ReverseYield','TransformLot','RecordOperatingExpense','ReverseOperatingExpense','ReclassifyOperatingExpense','CancelOrder','AcceptReturn','RecordVerifiedRefund','ManageCashShift') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, p_action);
    PERFORM api._aud_context(p_tenant);
    IF p_action = 'PublishBudget' THEN
        IF (q->>'entity_id') COLLATE "C" !~ uu OR (q->>'period_id') COLLATE "C" !~ uu OR q->>'purpose_key' IS NULL OR q->>'approved_amount' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT l.base_currency INTO cur FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.id=(q->>'entity_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'entity_unknown' USING ERRCODE='23503'; END IF;
        SELECT coalesce(max(b.version),0)+1 INTO ver FROM tre.budget_envelope b
         WHERE (b.tenant_id,b.entity_id,b.period_id,b.purpose_key)=(p_tenant,(q->>'entity_id')::uuid,(q->>'period_id')::uuid,q->>'purpose_key');
        q := jsonb_build_object('entity_id',q->'entity_id','period_id',q->'period_id','purpose_key',q->'purpose_key','approved_amount',q->'approved_amount','currency',cur);
        d := tre.publish_budget_digest(p_tenant, q, ver); amt := q->>'approved_amount';
    ELSIF p_action = 'ReserveHeadroom' THEN
        IF (q->>'budget_envelope_id') COLLATE "C" !~ uu OR q->>'amount' IS NULL OR q->>'purpose_ref' IS NULL OR q->>'expires_at' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT * INTO env FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=(q->>'budget_envelope_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'budget_envelope_unknown' USING ERRCODE='23503'; END IF;
        BEGIN PERFORM (q->>'expires_at')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_build_object('entity_id',env.entity_id::text,'budget_envelope_id',env.id::text,'amount',q->'amount','currency',env.currency::text,
                                'purpose_ref',q->'purpose_ref','expires_at',q->'expires_at');
        d := tre.reserve_headroom_digest(p_tenant, q); amt := q->>'amount'; cur := env.currency;
    ELSIF p_action = 'ApproveOpening' THEN
        IF (q->>'batch_id') COLLATE "C" !~ uu OR q->>'batch_id' IS NULL THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: OPENING_POSTING_HELD: an opening is approved and posted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        IF EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_posting', q->>'batch_id')) THEN
            RAISE EXCEPTION 'opening_batch_already_posted' USING ERRCODE='23505'; END IF;
        plan := api._opening_posting_plan(p_tenant, (q->>'batch_id')::uuid);
        q := jsonb_build_object('batch_id', q->'batch_id'); d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'AuthorizePurchase' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an order is authorized only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._purchase_order_plan(p_tenant, api._purchase_order_request(q));
        d := plan->>'effect_digest'; amt := plan->>'approved_limit'; cur := plan->>'currency';
    ELSIF p_action = 'RecordReceiptEvidence' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are received only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._goods_receipt_plan(p_tenant, api._goods_receipt_request(q), clock_timestamp());
        -- within the order the command asks for no approval, so none is opened, unless a settled count already saw the goods (231)
        IF jsonb_array_length(plan->'above_order') = 0 AND NOT plan ? 'counted_before' THEN RAISE EXCEPTION 'receipt_needs_no_approval' USING ERRCODE='23514'; END IF;
        d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'RecordDirectPurchase' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are bought without an order only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._direct_purchase_plan(p_tenant, api._direct_purchase_request(q), clock_timestamp());
        d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'RecordOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is recorded only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._operating_expense_plan(p_tenant, api._operating_expense_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'ReverseOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is taken back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._expense_reversal_plan(p_tenant, api._expense_reversal_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'SettleTransfer' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods that did not arrive are settled only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- nobody types the amount: it is what these goods are worth in the books, worked out by the engine
        plan := api._transfer_event_plan(p_tenant, api._transfer_request(q, 'SettleTransfer'), q->>'settlement_kind', clock_timestamp());
        PERFORM api._transfer_sheet_once(p_tenant, (plan->>'site_id')::uuid, 'TRANSFER_SETTLE', (plan->>'evidence_id')::uuid, plan->>'sheet_no');
        -- a worth may have eight places and an approval carries six: its amount is the highest value it covers, so it goes up
        d := plan->>'effect_digest'; amt := trim_scale(ceil((plan->>'value')::numeric * 1000000) * 0.000001)::text; cur := plan->>'currency';
    ELSIF p_action = 'ManageCashShift' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a drawer is counted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- of the steps of a drawer only this one has an amount and an approval. The approver reads what differs; what a running drawer began with is not told
        IF q->>'action' IS DISTINCT FROM 'POST_DIFFERENCE' THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        plan := api._cash_difference_plan(p_tenant, api._manage_cash_shift_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
        q := q || jsonb_build_object('count', coalesce(plan->>'count', 'CLOSE'), 'difference', plan->'difference')
               || CASE WHEN plan ? 'count' THEN '{}'::jsonb ELSE jsonb_build_object('counted', plan->'counted', 'expected', plan->'expected') END;
    ELSIF p_action IN ('RecordYield','ReverseYield') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are made only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        IF p_action = 'RecordYield' THEN
            plan := api._record_yield_plan(p_tenant, api._record_yield_request(q), clock_timestamp());
            PERFORM api._ui_yield_sheet_once(p_tenant, (plan->>'site_id')::uuid, (plan->>'evidence_id')::uuid, plan->>'sheet_no');
            -- nobody is asked to agree to what needs no second person
            IF NOT (plan->>'needs_approval')::boolean THEN RAISE EXCEPTION 'yield_needs_no_approval' USING ERRCODE='23514'; END IF;
        ELSE plan := api._reverse_yield_plan(p_tenant, api._reverse_yield_request(q)); END IF;
        -- nobody types the amount: it is what the materials are worth in the books. A worth may have eight places and an approval carries six, and it is the highest value covered, so it goes up
        d := plan->>'effect_digest'; amt := trim_scale(ceil((plan->>'value')::numeric * 1000000) * 0.000001)::text; cur := plan->>'currency';
    ELSIF p_action = 'ReclassifyOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is moved to another account only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._expense_reclassification_plan(p_tenant, api._expense_reclassification_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'TransformLot' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods become other goods only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._transform_lot_plan(p_tenant, api._transform_lot_request(q), clock_timestamp());
        -- nobody types the amount: it is what the goods that go in are worth in the books now, and it goes up to the six places an approval carries
        d := plan->>'effect_digest'; amt := trim_scale(ceil(api._ui_transform_worth(p_tenant, plan) * 1000000) * 0.000001)::text; cur := plan->>'currency';
    ELSIF p_action = 'ReverseTenderAllocation' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a payment is taken off a bill only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the request of the command: it names no review, the server finds it
        IF q ? 'review_id' THEN RAISE EXCEPTION 'allocation_reversal_request_invalid' USING ERRCODE='23514', DETAIL='request: unknown key'; END IF;
        q := api._allocation_reversal_request(q || jsonb_build_object('review_id', '00000000-0000-0000-0000-000000000000')) - 'review_id';
        -- an allocation that does not exist, or of another workspace, is refused in the words of a missing right
        IF NOT EXISTS (SELECT FROM fin.open_item_allocation x WHERE x.tenant_id = p_tenant AND x.id = (q->>'allocation_id')::uuid) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        plan := api._allocation_reversal_plan(p_tenant, q);
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'ReverseSupplierPayment' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a payment to a supplier is taken back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        q := api._supplier_payment_reversal_request(q);
        -- what is no payment to a supplier of this workspace is refused in the words of a missing right, as the command does
        IF api._ui_supplier_payment_entity(p_tenant, (q->>'tender_id')::uuid) IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        plan := api._supplier_payment_reversal_plan(p_tenant, q);
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'PaySupplierInCash' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a supplier is paid only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._supplier_in_cash_plan(p_tenant, api._supplier_in_cash_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action IN ('RecordManualBankTender','AllocateOpenItem') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a supplier is paid only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := CASE p_action WHEN 'RecordManualBankTender' THEN api._manual_bank_tender_plan(p_tenant, api._manual_bank_tender_request(q))
                              ELSE api._advance_use_plan(p_tenant, api._open_item_allocation_request(q)) END;
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'CancelOrder' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a sale is taken back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._cancel_order_plan(p_tenant, api._cancel_order_request(q));
        PERFORM api._return_in_time(p_tenant, (q->>'order_id')::uuid, clock_timestamp());
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'AcceptReturn' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods come back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._accept_return_plan(p_tenant, api._accept_return_request(q));
        PERFORM api._return_in_time(p_tenant, (q->>'order_id')::uuid, clock_timestamp());
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'RecordVerifiedRefund' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a customer''s advance goes back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the drawer is chosen when the money is given, so the question need not name one
        plan := api._advance_refund_plan(p_tenant, api._cash_refund_request(jsonb_build_object('cash_shift_id', '00000000-0000-0000-0000-000000000000') || q));
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'ReturnSupplierGoods' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods go back to a supplier only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- nobody types the amount: it is what the goods cost in their delivery
        plan := api._supplier_return_plan(p_tenant, api._supplier_return_request(q), clock_timestamp());
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'RecognizeSupplierCreditNote' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a supplier''s credit note is booked only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        q := api._supplier_credit_request(q); plan := api._supplier_credit_plan(p_tenant, q);
        d := plan->>'effect_digest'; amt := plan->>'approval_amount'; cur := plan->>'currency';
    ELSIF p_action = 'ReverseSupplierCreditNote' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a supplier''s credit note is taken back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        q := api._supplier_credit_reversal_request(q); plan := api._supplier_credit_reversal_plan(p_tenant, q);
        d := plan->>'effect_digest'; amt := plan->>'approval_amount'; cur := plan->>'currency';
    ELSIF p_action IN ('RecordDisposition','ApproveCountAdjustment') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: waste and count differences are posted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the approval's amount is a ceiling a person names (K-152 (5)): it is part of the approval, not of the request the writer reads.
        -- Without it the writer's own request is prepared, so a command sent again finds the same approval after it was used.
        asked := q ? 'approved_limit'; amt := q->>'approved_limit'; q := q - 'approved_limit';
        IF asked AND (amt IS NULL OR amt COLLATE "C" !~ '^(0|[1-9][0-9]{0,17})([.][0-9]{1,6})?$' OR amt::numeric = 0) THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        IF p_action = 'RecordDisposition' THEN
            plan := api._disposition_plan(p_tenant, api._disposition_request(q), clock_timestamp());
            IF asked AND EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id=p_tenant AND x.evidence_id=(plan->>'evidence_id')::uuid) THEN
                RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
        ELSE
            plan := api._count_adjustment_plan(p_tenant, api._count_adjustment_request(q));
            IF asked AND EXISTS (SELECT FROM inv.count_adjustment_line x WHERE x.tenant_id=p_tenant AND x.discrepancy_id IN (SELECT (z->>'discrepancy_id')::uuid FROM jsonb_array_elements(plan->'lines') z)) THEN
                RAISE EXCEPTION 'count_discrepancy_already_adjusted' USING ERRCODE='23505'; END IF;
            -- C-209 names the review itself: the newest approval of exactly this document that the caller did not give. Whether it still holds is the
            -- writer's question. No approval: the nil id, and the writer answers with its own hold.
            IF NOT asked THEN
                q := q || jsonb_build_object('review_id', coalesce((SELECT v.id FROM pol.review_decision v JOIN pol.action_request r ON r.tenant_id=p_tenant AND r.id=v.request_id
                       WHERE v.tenant_id=p_tenant AND v.decision='APPROVE' AND r.scope_id=p_scope AND r.action_key=p_action AND r.state='APPROVED' AND r.payload->>'effect_digest'=plan->>'effect_digest'
                         AND NOT EXISTS (SELECT FROM pol.review_decision o JOIN iam._tenant_actor(p_subject, p_tenant) x ON x.principal_id=o.reviewer_id
                                          WHERE o.tenant_id=p_tenant AND o.request_id=r.id AND o.decision='APPROVE')
                       ORDER BY v.reviewed_at DESC, v.id LIMIT 1), '00000000-0000-0000-0000-000000000000')); END IF;
        END IF;
        d := plan->>'effect_digest'; cur := plan->>'currency';
    ELSE
        IF (q->>'party_id') COLLATE "C" !~ uu OR q->>'credit_limit' IS NULL OR q->>'currency' IS NULL OR q->>'valid_from' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        BEGIN PERFORM (q->>'valid_from')::timestamptz, (q->>'valid_to')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_strip_nulls(jsonb_build_object('party_id',q->'party_id','scope_id',p_scope::text,'credit_limit',q->'credit_limit','currency',q->'currency',
                                'valid_from',q->'valid_from','valid_to',q->'valid_to'));
        SELECT coalesce(max(c.version),0)+1 INTO ver FROM tre.credit_policy c WHERE (c.tenant_id,c.party_id,c.scope_id)=(p_tenant,(q->>'party_id')::uuid,p_scope);
        d := tre.credit_policy_digest(p_tenant, q, ver); amt := q->>'credit_limit'; cur := q->>'currency';
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN QUERY SELECT amt, cur, d, q;
END $$;

CREATE OR REPLACE FUNCTION api.ui_supplier_report(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_report text,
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
    at_shop boolean;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject,p_tenant,p_scope),false);
    IF NOT is_owner THEN
        -- at a shop AllocateOpenItem is for a customer's advance (190): it opens no supplier's account
        PERFORM api._aud_context(p_tenant);
        at_shop := EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='SITE');
        PERFORM set_config('c10.aud_tenant','',true);
        FOREACH action IN ARRAY ARRAY['MatchSupplierInvoice','RecordManualBankTender','AllocateOpenItem','PostJournal'] LOOP
            CONTINUE WHEN action='AllocateOpenItem' AND at_shop;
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
               x.site_id, s.name AS site_name, x.credit_base>0 AS is_bill,
               -- 172: taken back since, as the books stood then: neither a bill nor owed
               EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL AND g.created_at<=as_of_time) AS taken_back
          FROM fin.open_item i
          JOIN fin.journal_line x ON x.tenant_id=i.tenant_id AND x.id=i.journal_line_id
          JOIN fin.account a ON a.tenant_id=x.tenant_id AND a.id=x.account_id
          JOIN fin.journal j ON j.tenant_id=x.tenant_id AND j.id=x.journal_id
          JOIN org.site s ON s.tenant_id=x.tenant_id AND s.id=x.site_id
         WHERE i.tenant_id=p_tenant AND i.created_at<=as_of_time AND x.business_id=p_business AND (p_site IS NULL OR x.site_id=p_site)
           AND (only_entity IS NULL OR i.entity_id=only_entity)
           -- what is owed to a supplier, or paid to him ahead; a customer's debt is another report
           AND ((x.credit_base>0 AND a.account_kind='LIABILITY' AND j.effect_slot<>'pay.customer_advance') OR (x.debit_base>0 AND a.account_kind='ASSET' AND j.effect_slot ~ '^pay[.]advance(:|$)'))
    ), settled AS MATERIALIZED (
        SELECT o.id, o.open_item_id, o.tender_id, o.occurrence_id, o.allocation_slot, o.amount, o.original_allocation_id,
               CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END AS net
          FROM fin.open_item_allocation o JOIN items i ON i.id=o.open_item_id
         WHERE o.tenant_id=p_tenant AND o.created_at<=as_of_time
    ), basis AS (
        SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant,p_scope,p_business,p_site,extract(epoch FROM as_of_time),
            (SELECT string_agg(id::text||CASE WHEN taken_back THEN ':taken_back' ELSE '' END,',' ORDER BY id) FROM items),(SELECT string_agg(id::text,',' ORDER BY id) FROM settled))::text,'UTF8')),'hex') AS fingerprint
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
          FROM balances b WHERE NOT b.taken_back AND ((p_report='supplier_bills' AND b.is_bill) OR (p_report='supplier_payables' AND b.original_amount<>b.paid))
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
        SELECT l.*, p.name AS supplier, e.legal_name, m.invoice_number, m.invoice_date, v.description, t.external_ref, t.cash_shift_id IS NOT NULL AS in_cash,
               row_number() OVER (ORDER BY CASE WHEN p_report='supplier_payments' THEN l.at END DESC, p.name, l.party_id, l.due_date, l.at, l.id) AS n
          FROM listed l
          JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=l.party_id
          JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=l.entity_id
          LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=l.bill_occurrence AND m.state='MATCHED'
          LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=l.bill_occurrence
          LEFT JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=l.tender_id
    )
    SELECT jsonb_build_object('as_of',as_of_time,'page',p_page,'snapshot',(SELECT fingerprint FROM basis),
        'next_page',CASE WHEN (SELECT count(*) FROM numbered)>(p_page::bigint+1)*500 THEN p_page::bigint+1 END,
        'complete',p_page=0 AND (SELECT count(*) FROM numbered)<=500,
        'business_id',p_business,'site_id',p_site,'rows',coalesce(jsonb_agg(
          jsonb_build_object('id',id,'kind',kind,'business_id',p_business,'site_id',site_id,'site_label',site_name,'supplier_id',party_id,'supplier_label',supplier,
            'entity_id',entity_id,'entity_label',legal_name,'tender_id',tender_id,'currency',currency,'amount',amount::text)
          || CASE WHEN p_report='supplier_payments' THEN jsonb_build_object('paid_at',at,'bank_reference',external_ref,'in_cash',in_cash,'bill_number',invoice_number,'description',description,'reverses_id',reverses,
               -- the whole payment was taken back since, as the books stood then: whether its money came back or it was written wrong
               'taken_back',(SELECT jsonb_build_object('case', z.reversal_case, 'at', z.actual_at, 'reason', z.reason) FROM pay.supplier_payment_reversal z WHERE z.tenant_id=p_tenant AND z.payment_tender_id=numbered.tender_id AND z.created_at<=as_of_time))
             ELSE jsonb_build_object('bill_number',invoice_number,'description',description,'bill_date',invoice_date,'due_date',due_date,'posted_at',at,'paid',paid::numeric(38,8)::text,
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

CREATE OR REPLACE FUNCTION api.ui_paid_bills(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid, p_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := clock_timestamp(); place iam.scope_registry; biz uuid; here uuid; ready jsonb := '{}'; may jsonb; ok_here boolean; ok_root boolean; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'ReverseTenderAllocation'); END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier payments are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    here := api._entity_scope(p_tenant, p_entity);
    -- what this person may do: ask (at the root, where the approval stands), and take it off (there and at the legal entity)
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, here, 'ReverseTenderAllocation'); ok_here := true;
    EXCEPTION WHEN insufficient_privilege THEN ok_here := false; END;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), 'ReverseTenderAllocation'); ok_root := true;
    EXCEPTION WHEN insufficient_privilege THEN ok_root := false; END;
    may := jsonb_build_object('ask', ok_root, 'take_back', ok_root AND ok_here);
    PERFORM api._aud_context(p_tenant);
    -- a business without an account for money paid ahead: the money would have nowhere to wait
    FOR biz IN SELECT DISTINCT be.business_id FROM org.business_entity be WHERE be.tenant_id=p_tenant AND be.entity_id=p_entity ORDER BY 1 LOOP
        BEGIN PERFORM api._account_role_at(p_tenant, p_entity, biz, 'SUPPLIER_ADVANCE', at); ready := ready || jsonb_build_object(biz::text, true);
        EXCEPTION WHEN object_not_in_prerequisite_state THEN ready := ready || jsonb_build_object(biz::text, false); END;
    END LOOP;
    WITH paid AS MATERIALIZED (   -- what payments themselves paid of suppliers' bills, the newest first; the use of an advance is not among it (HELD in the command)
        SELECT o.id, o.amount, o.tender_id, i.party_id, i.due_date, i.original_amount, i.currency, x.business_id, x.site_id, j.occurrence_id AS bill_occurrence, t.actual_at, t.created_at, t.external_ref, t.evidence_id, t.cash_shift_id IS NOT NULL AS in_cash,
               r.id AS back_id, r.occurrence_id AS back_occurrence, r.created_at AS back_at, row_number() OVER (PARTITION BY r.id IS NULL ORDER BY coalesce(r.created_at, t.created_at) DESC, o.id) AS n
          FROM pay.tender t JOIN fin.open_item_allocation o ON o.tenant_id=p_tenant AND o.tender_id=t.id AND o.occurrence_id=t.occurrence_id AND o.original_allocation_id IS NULL
          JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=o.open_item_id AND i.entity_id=p_entity AND (p_supplier IS NULL OR i.party_id=p_supplier)
          JOIN fin.journal_line x ON x.tenant_id=p_tenant AND x.id=i.journal_line_id AND x.credit_base>0 JOIN fin.account k ON k.tenant_id=p_tenant AND k.id=x.account_id AND k.account_kind='LIABILITY'
          JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=x.journal_id AND j.effect_slot<>'pay.customer_advance'
          LEFT JOIN fin.open_item_allocation r ON r.tenant_id=p_tenant AND r.original_allocation_id=o.id
         WHERE t.tenant_id=p_tenant AND t.direction='OUTFLOW'
    ), told AS MATERIALIZED (
        SELECT p.*, y.name AS supplier, b.name AS business_name, s.name AS site_name, m.invoice_number, m.invoice_date, v.description
          FROM (SELECT * FROM paid WHERE n<=CASE WHEN back_id IS NULL THEN 200 ELSE 100 END ORDER BY n, id LIMIT 300) p JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=p.party_id
          JOIN org.business b ON b.tenant_id=p_tenant AND b.id=p.business_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=p.site_id
          LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=p.bill_occurrence AND m.state='MATCHED' LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=p.bill_occurrence
    ), said AS MATERIALIZED (
        SELECT t.id, t.n, t.back_id IS NULL AS stands, jsonb_build_object('allocation_id', t.id, 'supplier_id', t.party_id, 'supplier_label', t.supplier, 'bill_number', t.invoice_number, 'description', t.description, 'bill_date', t.invoice_date, 'due_date', t.due_date,
                   'bill_amount', trim_scale(t.original_amount)::text, 'business_id', t.business_id, 'business_label', t.business_name, 'site_id', t.site_id, 'site_label', t.site_name, 'tender_id', t.tender_id, 'paid_at', t.actual_at, 'bank_reference', t.external_ref,
                   'in_cash', t.in_cash, 'amount', trim_scale(t.amount)::text, 'currency', t.currency) AS facts, t.tender_id, t.amount, t.currency, t.evidence_id, t.business_id, t.back_at, t.back_occurrence FROM told t
    )
    SELECT jsonb_build_object('as_of', at, 'entity_id', p_entity, 'supplier_id', p_supplier, 'may', may,
        -- what still stands on a bill. 'request' is the whole request but for the reason, which a person writes; null with 'why_not' when the command would refuse it
        'rows', (SELECT coalesce(jsonb_agg(s.facts || jsonb_build_object('why_not', w.why, 'request', CASE WHEN w.why IS NULL THEN jsonb_build_object('allocation_id', s.id, 'reversal_amount', trim_scale(s.amount)::text, 'currency', s.currency, 'evidence_id', s.evidence_id) END)
                       ORDER BY s.n), '[]'::jsonb) FROM said s CROSS JOIN LATERAL (SELECT CASE WHEN scale(trim_scale(s.amount))>6 THEN 'allocation_reversal_amount_not_enforceable' WHEN NOT coalesce((ready->>s.business_id::text)::boolean, false) THEN 'ACCOUNT_ROLE_UNASSIGNED' END AS why) w
                   WHERE s.stands),
        'more_rows', (SELECT count(*)>200 FROM paid WHERE back_id IS NULL),
        -- asked for and not carried out yet. 'why_not' is what the command would answer now
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until, 'can_finish', k.can_finish AND NOT z.void AND z.why IS NULL, 'vote_not_counted', z.void,
                       'why_not', z.why, 'supplier_id', i.party_id, 'supplier_label', y.name, 'bill_number', m.invoice_number, 'description', v.description, 'paid_at', t.actual_at, 'bank_reference', t.external_ref, 'in_cash', t.cash_shift_id IS NOT NULL,
                       'request', k.document-'allocation_kind') ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                   FROM api._ui_open_requests(p_subject, p_tenant, 'ReverseTenderAllocation') k JOIN fin.open_item_allocation o ON o.tenant_id=p_tenant AND o.id=(k.document->>'allocation_id')::uuid
                   JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=o.open_item_id AND i.entity_id=p_entity JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=i.party_id JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=o.tender_id
                   JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=l.journal_id
                   LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=j.occurrence_id AND m.state='MATCHED' LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=j.occurrence_id
                   CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'ReverseTenderAllocation', k.document) AS void, api._ui_allocation_back_refusal(p_tenant, k.request_id, k.document) AS why) z
                  WHERE (p_supplier IS NULL OR i.party_id=p_supplier)
                    -- another request took it off since: this one leads nowhere
                    AND NOT EXISTS (SELECT FROM fin.open_item_allocation r WHERE r.tenant_id=p_tenant AND r.original_allocation_id=o.id)),
        -- the last hundred that were taken off, each with the reason, and what of that money still waits for another bill
        'taken_back', (SELECT coalesce(jsonb_agg(s.facts || jsonb_build_object('taken_back_at', s.back_at, 'reason', g.said->>'reason',
                       'still_ahead', (SELECT trim_scale(a.original_amount-coalesce((SELECT sum(CASE WHEN u.original_allocation_id IS NULL THEN u.amount ELSE -u.amount END) FROM fin.open_item_allocation u WHERE u.tenant_id=p_tenant AND u.open_item_id=a.id), 0))::text
                                         FROM fin.open_item a WHERE a.tenant_id=p_tenant AND a.id=(g.said->'advance'->>'open_item_id')::uuid AND NOT EXISTS (SELECT FROM pay.supplier_payment_reversal z WHERE z.tenant_id=p_tenant AND z.payment_tender_id=s.tender_id)),
                       -- the payment itself was taken back since: nothing of it waits for a bill
                       'payment_taken_back', (SELECT jsonb_build_object('case', z.reversal_case, 'at', z.actual_at, 'reason', z.reason) FROM pay.supplier_payment_reversal z WHERE z.tenant_id=p_tenant AND z.payment_tender_id=s.tender_id)) ORDER BY s.n), '[]'::jsonb)
                   FROM said s LEFT JOIN LATERAL (SELECT c.result_projection AS said FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.occurrence_id=s.back_occurrence AND c.action_key='ReverseTenderAllocation') g ON true WHERE NOT s.stands),
        'more_taken_back', (SELECT count(*)>100 FROM paid WHERE back_id IS NOT NULL)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_supplier_cash(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := clock_timestamp(); place iam.scope_registry; here iam.scope_registry; me uuid; root uuid; cur text; ready boolean := NULL; may jsonb := NULL; a text; ok boolean; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','SITE') AND s.valid_to IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'PaySupplierInCash'); END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: cash payments to suppliers are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    root := mdm._tenant_root(p_tenant);
    -- one shop: the one of the place, or at the root the one that is named. Another shop and one that does not exist get the same answer
    IF place.scope_kind='SITE' OR p_site IS NOT NULL THEN
        SELECT s.* INTO here FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.scope_kind='SITE' AND s.site_id=coalesce(p_site, place.site_id) AND s.valid_to IS NULL AND (place.site_id IS NULL OR s.id=place.id);
        IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        SELECT e.base_currency INTO cur FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=here.entity_id;
        BEGIN PERFORM api._account_role_at(p_tenant, here.entity_id, here.business_id, 'SUPPLIER_ADVANCE', at); ready := true;
        EXCEPTION WHEN object_not_in_prerequisite_state THEN ready := false; END;
        -- what this person may do here: write the paper, ask (at the root, where the approval stands), pay
        may := '{}'::jsonb;
        FOREACH a IN ARRAY ARRAY['RegisterExpenseEvidence','OpenEvidenceIntent','PaySupplierInCash'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, here.id, a); ok := true;
            EXCEPTION WHEN insufficient_privilege THEN ok := false; END;
            may := may || jsonb_build_object(a, ok);
        END LOOP;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, root, 'PaySupplierInCash'); ok := true;
        EXCEPTION WHEN insufficient_privilege THEN ok := false; END;
        may := jsonb_build_object('register', (may->>'RegisterExpenseEvidence')::boolean AND (may->>'OpenEvidenceIntent')::boolean, 'ask', ok, 'pay', ok AND (may->>'PaySupplierInCash')::boolean);
    END IF;
    PERFORM api._aud_context(p_tenant);
    WITH owed AS MATERIALIZED (   -- what this shop still owes: the bills api.ui_supplier_payment_desk shows, of one shop
        SELECT i.id, i.party_id, y.name AS supplier, i.due_date, i.original_amount, i.currency, j.occurrence_id, j.posted_at, i.original_amount-coalesce(u.net, 0) AS still
          FROM fin.open_item i JOIN fin.journal_line x ON x.tenant_id=p_tenant AND x.id=i.journal_line_id AND x.site_id=here.site_id AND x.business_id=here.business_id
          JOIN fin.account k ON k.tenant_id=p_tenant AND k.id=x.account_id AND k.account_kind='LIABILITY' JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=x.journal_id
          JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=i.party_id
          LEFT JOIN LATERAL (SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) AS net FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.open_item_id=i.id) u ON true
         WHERE i.tenant_id=p_tenant AND i.entity_id=here.entity_id AND i.currency=cur AND x.credit_base>0 AND j.effect_slot<>'pay.customer_advance' AND i.original_amount<>coalesce(u.net, 0)
           AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id)
    ), bills AS (
        SELECT t.*, m.invoice_number, m.invoice_date, v.description, row_number() OVER (ORDER BY t.due_date, t.posted_at, t.id) AS n FROM owed t
          LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=t.occurrence_id AND m.state='MATCHED'
          LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=t.occurrence_id WHERE t.party_id=p_supplier
    ), papers AS MATERIALIZED (
        SELECT v.artifact_id, v.origin_actor_id=me AS mine, s.id AS site_id, s.name AS site_name, f.created_at, convert_from(f.object_bytes, 'UTF8')::jsonb->'request' AS said
          FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
          JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
         WHERE v.tenant_id=p_tenant AND v.kind='SUPPLIER_CASH_VOUCHER' AND (here.site_id IS NULL OR s.id=here.site_id)
           AND NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)   -- a voucher proves one payment
    ), named AS (
        SELECT h.*, y.name AS supplier, row_number() OVER (ORDER BY h.created_at DESC, h.artifact_id) AS n FROM papers h LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(h.said->>'party_id')::uuid
    ), paid AS MATERIALIZED (
        SELECT t.*, y.name AS supplier, s.id AS site_id, s.name AS site_name, c.custodian_id, c.opened_at, row_number() OVER (ORDER BY t.created_at DESC, t.id) AS n
          FROM pay.tender t JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.id=t.cash_shift_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=t.party_id
         WHERE t.tenant_id=p_tenant AND t.direction='OUTFLOW' AND (here.site_id IS NULL OR c.site_id=here.site_id)
           AND EXISTS (SELECT FROM ops.command_receipt r WHERE r.tenant_id=p_tenant AND r.occurrence_id=t.occurrence_id AND r.action_key='PaySupplierInCash') ORDER BY t.created_at DESC, t.id LIMIT 101)
    SELECT jsonb_build_object('as_of', at, 'site_id', here.site_id, 'site_label', (SELECT s.name FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=here.site_id), 'supplier_id', p_supplier, 'currency', cur, 'may', may,
        -- false: this shop has no account for money paid ahead, so a payment may not be more than its bills
        'advance_ready', ready,
        'shops', CASE WHEN place.scope_kind='TENANT' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', s.id, 'site_label', s.name, 'scope_id', g.id) ORDER BY s.name, s.id), '[]'::jsonb)
                   FROM org.site s JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.site_id=s.id AND g.scope_kind='SITE' AND g.valid_to IS NULL WHERE s.tenant_id=p_tenant) ELSE '[]'::jsonb END,
        -- the suppliers this shop owes something
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_id', z.party_id, 'supplier_label', z.supplier, 'owed', trim_scale(z.owed)::text, 'bills', z.bills, 'first_due', z.first_due) ORDER BY z.first_due, z.supplier, z.party_id), '[]'::jsonb)
                   FROM (SELECT t.party_id, t.supplier, sum(t.still) AS owed, count(*) AS bills, min(t.due_date) AS first_due FROM owed t GROUP BY 1, 2) z),
        -- a payment names at most 1000 bills: the ones due first
        'bills', (SELECT coalesce(jsonb_agg(jsonb_build_object('open_item_id', b.id, 'bill_number', b.invoice_number, 'description', b.description, 'bill_date', b.invoice_date, 'due_date', b.due_date, 'posted_at', b.posted_at, 'amount', trim_scale(b.original_amount)::text,
                    'open', trim_scale(b.still)::text) ORDER BY b.n), '[]'::jsonb) FROM bills b WHERE b.n<=1000),
        'more_bills', (SELECT count(*)>1000 FROM bills),
        -- the running drawers of the shop; never what one of them holds (K-168 (4))
        'drawers', (SELECT coalesce(jsonb_agg(jsonb_build_object('custodian_id', c.custodian_id, 'mine', c.custodian_id=me, 'opened_at', c.opened_at) ORDER BY (c.custodian_id=me) DESC, c.opened_at, c.id), '[]'::jsonb)
                      FROM pay.cash_shift c LEFT JOIN LATERAL (SELECT e.state FROM pay.cash_shift_event e WHERE e.tenant_id=p_tenant AND e.shift_id=c.id ORDER BY e.event_no DESC LIMIT 1) l ON true
                     WHERE c.tenant_id=p_tenant AND c.site_id=here.site_id AND coalesce(l.state, 'OPEN')='OPEN' AND api._w4_current_member(p_tenant, c.custodian_id)),
        -- the newest 200 that no payment has used. 'payment' is what the paper says: with voucher_id it is the whole payment. 'why_not' is what the command would answer now, before anybody is asked
        'vouchers', (SELECT coalesce(jsonb_agg(jsonb_build_object('voucher_id', h.artifact_id, 'mine', h.mine, 'registered_at', h.created_at, 'site_label', h.site_name, 'supplier_label', h.supplier,
                       'drawer', api._ui_drawer(p_tenant, h.site_id, (h.said->>'custodian_id')::uuid), 'why_not', api._ui_supplier_in_cash_refusal(p_tenant, NULL, h.said || jsonb_build_object('evidence_id', h.artifact_id)),
                       'payment', h.said || jsonb_build_object('voucher_id', h.artifact_id)) ORDER BY h.n), '[]'::jsonb) FROM named h WHERE h.n<=200),
        'more_vouchers', (SELECT count(*)>200 FROM named),
        -- asked for and not paid yet, while the voucher is unused. 'why_not' is what the command would answer now
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until, 'can_finish', k.can_finish AND NOT z.void AND z.why IS NULL,
                       'vote_not_counted', z.void, 'why_not', z.why, 'site_label', h.site_name, 'supplier_label', h.supplier, 'drawer', api._ui_drawer(p_tenant, h.site_id, (k.document->>'custodian_id')::uuid),
                       'payment', (k.document-'evidence_id') || jsonb_build_object('voucher_id', k.document->'evidence_id')) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                   FROM api._ui_open_requests(p_subject, p_tenant, 'PaySupplierInCash') k JOIN named h ON h.artifact_id=(k.document->>'evidence_id')::uuid
                   CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'PaySupplierInCash', k.document) AS void, api._ui_supplier_in_cash_refusal(p_tenant, k.request_id, k.document) AS why) z),
        -- the last hundred: which bills each one paid, and what was left with the supplier
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('tender_id', t.id, 'site_label', t.site_name, 'supplier_id', t.party_id, 'supplier_label', t.supplier, 'paid_at', t.actual_at, 'recorded_at', t.created_at,
                       'amount', trim_scale(t.amount)::text, 'currency', t.currency, 'custodian_id', t.custodian_id, 'drawer', jsonb_build_object('site_label', t.site_name, 'opened_at', t.opened_at),
                       'bills', p.bills, 'left_over', trim_scale(t.amount-p.used)::text, 'taken_back', (SELECT jsonb_build_object('case', z.reversal_case, 'at', z.actual_at, 'reason', z.reason) FROM pay.supplier_payment_reversal z WHERE z.tenant_id=p_tenant AND z.payment_tender_id=t.id)) ORDER BY t.n), '[]'::jsonb)
                   FROM paid t CROSS JOIN LATERAL (SELECT coalesce(sum(o.amount), 0) AS used, coalesce(jsonb_agg(jsonb_build_object('open_item_id', o.open_item_id, 'bill_number', m.invoice_number, 'description', v.description, 'amount', trim_scale(o.amount)::text)
                              ORDER BY i.due_date, i.id), '[]'::jsonb) AS bills
                          FROM fin.open_item_allocation o JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=o.open_item_id JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=l.journal_id
                          LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=j.occurrence_id AND m.state='MATCHED' LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=j.occurrence_id
                         WHERE o.tenant_id=p_tenant AND o.tender_id=t.id AND o.occurrence_id=t.occurrence_id AND o.original_allocation_id IS NULL) p WHERE t.n<=100),
        'more_payments', (SELECT count(*)>100 FROM paid)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

