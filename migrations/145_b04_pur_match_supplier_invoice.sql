-- 145 (PROVISIONAL file number; the final number is set by the Integrator at the train; card W2 #178, lane L2, C10-PURCHASE): C-026
-- MatchSupplierInvoice r1, the public command in front of the posting writer of 142. H-21.32 (slice 1), H-21.33 (4); K-144, K-149, K-151, K-154.
-- Sources: those rulings; BP_Commands / BP_Command_Fields C-026; 091 (tables and the stub); 142/143 (plan and writer); 124 (account roles);
-- 135/137 (the order and the receipt, and the pattern of a public command).
--
-- What it is: a supplier's bill for goods of one approved order that were received. When price, quantity, order and receipt agree it is MATCHED and
-- posts, in one transaction, Dr GOODS_RECEIVED_NOT_INVOICED / Cr SUPPLIER_PAYABLE per business and site, with its payables. When they do not agree, or
-- its number resembles another bill's, it is stored HELD with the reason: no journal, no payable (143). Everything else is refused and stores nothing.
--
-- What 145 opens, and only that:
--   * api.match_supplier_invoice (091 signature, owner, ACL and search_path unchanged), contract c26.match-supplier-invoice.synthetic.r1; K-1
--     HELD -> SUPPORTED through iam._promote_grantable_action; K-5 MANDATORY.
--   * private helpers: api._supplier_invoice_scope (which scope a bill is judged at), api._supplier_invoice_basis (payable account, due date, policy version),
--     api._supplier_invoice_as_sent (a kept request in its wire form).
--
-- Request: the C-026 fields, by the wire contract of 141. Result: result_id (the match, MATCHED or HELD), command_receipt_id, audit_seq, replayed. The
--   receipt's projection carries the Master result (match_id, journal_ids, open_item_ids), the state and the hold reason; for a HELD bill also the
--   normalized request itself, because the HELD rows of 143 do not keep the quantities per receipt line and a release (146) needs them.
--
-- Rules:
--   * WHERE: bills are office work, so authority is asked at the LEGAL ENTITY scope of the order. An unknown order and an order of an entity the caller
--     has no grant for give one and the same answer (42501).
--   * SECOND PERSON: a bill that agrees with an order other people approved and with goods that were received needs no further approval. A bill that
--     does not agree is HELD, and only another person resolves it (146). Whoever entered a bill may still approve its payment (148): K-162 (3).
--   * POLICY VERSION on the journal: of the approval that allowed the purchase (the order's own enforcement), as 137 does for the receipt.
--   * ACCOUNT: the role SUPPLIER_PAYABLE (124) on the day of posting, business first, then entity. Unassigned: refused with 55000 HELD, and
--     nothing is stored, unlike a bill that does not agree. One bill has one payable account:
--     when it covers two businesses whose payables are kept on different accounts it is HELD (enter one bill per business).
--   * POSTED at the moment it is entered (the receipt already carries the cost on the day the goods came); the engine refuses a closed period.
--   * DUE DATE = the bill's own date. No approved artifact holds payment terms, and C-026 has no member for them. An earlier due date than agreed
--     never hides a debt; terms per supplier come with their own card. A bill dated later than tomorrow (UTC) is refused; how old it
--     may be is not limited.
-- Lock order: request key, 'pur.invoice_match:po:<tenant>:<po>' (K-144 (9)), account roles (shared), then the locks of 142.
-- Order of checks: READ COMMITTED, bound subject, shape (23514), live marker (55000), tenant ACTIVE, authority at the entity, resource admission,
--   replay (another actor or payload 23505), basis, plan and writer (143, each with its own refusals).
-- Still HELD: tax, another currency, a price variance (K-140), inexact shares (K-141), bills above 10000 allocations (K-144 (7)).
-- Decisions taken here for control to confirm (G-15.1): authority at the entity; due date; date of posting; one payable account per bill.
-- K-3: replaces api.match_supplier_invoice (091), checked by hash first.
-- Renumbering: the file name and the '145' in the last section. Tests: tests/b04-pur-match-command-postgres.mjs (receipt key b04_pmc_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._post_supplier_invoice_match(uuid,uuid,uuid,timestamptz,jsonb,jsonb)') IS NULL OR to_regprocedure('api._plan_supplier_invoice_match(uuid,jsonb)') IS NULL
       OR to_regprocedure('api._account_role_at(uuid,uuid,uuid,text,timestamptz)') IS NULL OR to_regprocedure('api._goods_receipt_plan(uuid,jsonb,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '145 requires 124, 135, 137, 142 and 143' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key='MatchSupplierInvoice' AND g.state='HELD' AND g.handler='match_supplier_invoice' AND g.handler_migration='073')
       OR EXISTS (SELECT FROM sas.action_work_class c WHERE c.action_key='MatchSupplierInvoice') THEN
        RAISE EXCEPTION '145 expects MatchSupplierInvoice HELD at 073 without a K-5 row' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.match_supplier_invoice(text,uuid,jsonb,text)'::regprocedure)
       <> 'bc4ddd1a57dd9d94a4b56017158e77228c95fa6b65c87ba3dc0ec7096dfaec43' THEN
        RAISE EXCEPTION '145 expects the 091 stub of api.match_supplier_invoice' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the scope a bill is judged at: the current scope of the order's legal entity
-- NULL for an unknown order, an order of another tenant, or an entity without a current scope. The caller answers NULL as refused authority.
CREATE FUNCTION api._supplier_invoice_scope(p_tenant uuid, p_po uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT r.id FROM pur.purchase_order o JOIN iam.scope_registry r ON r.tenant_id = o.tenant_id AND r.scope_kind = 'ENTITY' AND r.entity_id = o.entity_id
     WHERE o.tenant_id = p_tenant AND o.id = p_po AND r.valid_from <= statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp() < r.valid_to)
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, r.id))
$$;

-- a normalized request (142) in the wire form again: 142 numbers the lines, the wire form has no number. Normalizing it once more gives p_q.
CREATE FUNCTION api._supplier_invoice_as_sent(p_q jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_set(p_q, '{invoice_lines}', (SELECT jsonb_agg(l - 'line_no' ORDER BY o) FROM jsonb_array_elements(p_q->'invoice_lines') WITH ORDINALITY t(l, o)))
$$;

-- ---------------------------------------------------------------- 2. what the writer needs and nobody types: the payable account, the due date, the policy version
-- p_q is a normalized request (142). Runs as the definer with the tenant context set, under the order's lock.
CREATE FUNCTION api._supplier_invoice_basis(p_tenant uuid, p_q jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ent uuid; pv uuid; biz record; acct uuid; one uuid;
BEGIN
    IF (p_q->>'invoice_date')::date > (p_at AT TIME ZONE 'UTC')::date + 1 THEN RAISE EXCEPTION 'supplier_invoice_date_in_future' USING ERRCODE='23514'; END IF;
    SELECT o.entity_id INTO ent FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.id = (p_q->>'po_id')::uuid;
    -- (an order approved on the default route of K-158 names that route instead of a policy version; the column comes with C10-ENGINE's card)
    SELECT coalesce(x.policy_version_id, (to_jsonb(x)->>'default_route_id')::uuid) INTO pv FROM ops.occurrence oc
      JOIN ops.command_receipt c ON c.tenant_id = p_tenant AND c.occurrence_id = oc.id AND c.action_key IN ('AuthorizePurchase','RecordDirectPurchase')
      JOIN pol.effect_enforcement x ON x.tenant_id = p_tenant AND x.id = (c.result_projection->>'enforcement_id')::uuid
     WHERE (oc.tenant_id, oc.origin_namespace, oc.origin_id) = (p_tenant, 'pur.purchase_order', p_q->>'po_id');
    IF pv IS NULL THEN
        RAISE EXCEPTION 'HELD: INVOICE_ORDER_BASIS_HELD: the order names no approval; re-entry an order given through AuthorizePurchase or a purchase recorded by RecordDirectPurchase' USING ERRCODE='55000'; END IF;
    FOR biz IN SELECT DISTINCT s.business_id AS id FROM jsonb_to_recordset(p_q->'invoice_lines') AS l(receipt_allocations jsonb)
                 CROSS JOIN LATERAL jsonb_to_recordset(l.receipt_allocations) AS a(receipt_line_id uuid)
                 JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.id = a.receipt_line_id
                 JOIN org.location lo ON lo.tenant_id = p_tenant AND lo.id = rl.location_id
                 JOIN org.site s ON s.tenant_id = p_tenant AND s.id = lo.site_id ORDER BY 1 LOOP
        one := api._account_role_at(p_tenant, ent, biz.id, 'SUPPLIER_PAYABLE', p_at);
        IF one <> acct THEN
            RAISE EXCEPTION 'HELD: INVOICE_PAYABLE_SPLIT_HELD: the bill covers businesses whose supplier payables are kept on different accounts; re-entry one bill for each business'
                USING ERRCODE='55000'; END IF;
        acct := one;
    END LOOP;
    IF acct IS NULL THEN                                                             -- no allocation names a receipt line that exists: the plan says which
        PERFORM api._plan_supplier_invoice_match(p_tenant, api._supplier_invoice_as_sent(p_q));
        RAISE EXCEPTION 'supplier_invoice_receipt_line_unknown' USING ERRCODE='23503';
    END IF;
    RETURN jsonb_build_object('payable_account_id', acct, 'due_date', p_q->>'invoice_date', 'policy_version_id', pv);
END $$;

-- ---------------------------------------------------------------- 3. C-026 MatchSupplierInvoice
CREATE OR REPLACE FUNCTION api.match_supplier_invoice(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; b jsonb; out jsonb;
        at timestamptz; s bigint; res jsonb; mid uuid; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'match_supplier_invoice_request_invalid' USING ERRCODE='23514'; END IF;
    IF jsonb_typeof(p_request->'invoice_lines') = 'array'
       AND (SELECT coalesce(sum(CASE WHEN jsonb_typeof(e->'receipt_allocations') = 'array' THEN jsonb_array_length(e->'receipt_allocations') ELSE 0 END), 0)
              FROM jsonb_array_elements(p_request->'invoice_lines') e WHERE jsonb_typeof(e) = 'object') > 10000 THEN
        RAISE EXCEPTION 'HELD: INVOICE_SIZE_HELD: an invoice of more than 10000 receipt allocations is not posted (K-144 (7)); re-entry the performance card for the Master size'
            USING ERRCODE='55000'; END IF;
    q := api._supplier_invoice_request(p_request);                                   -- 23514 supplier_invoice_request_invalid
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: MatchSupplierInvoice acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'MatchSupplierInvoice', 'tenant_id', p_tenant, 'request', q));
    -- authority at the scope of the order's legal entity; an unknown order is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    sc := api._supplier_invoice_scope(p_tenant, (q->>'po_id')::uuid);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'MatchSupplierInvoice');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('MatchSupplierInvoice');
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_match.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'MatchSupplierInvoice', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'match_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pur.invoice_match'
               AND a.subject_id = (prior.result_projection->>'match_id')::uuid AND a.action_key = 'MatchSupplierInvoice'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- one writer of an order's rows at a time (K-144 (9)); the clock is read after the lock and is the instant the bill is posted at
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_match:po:' || p_tenant::text || ':' || (q->>'po_id'), 0));
    at := clock_timestamp();
    b := api._supplier_invoice_basis(p_tenant, q, at);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.invoice_match',occ::text,h,w.actor_id,at,at,'RECORDED');
    out := api._post_supplier_invoice_match(p_tenant, occ, (b->>'policy_version_id')::uuid, at, p_request, b - 'policy_version_id');
    PERFORM api._aud_context(p_tenant);
    mid := (out->>'match_id')::uuid;
    res := (out - 'replayed') || jsonb_build_object('po_id', q->>'po_id', 'supplier_id', q->>'supplier_id', 'invoice_number', q->>'invoice_number', 'currency', q->>'currency',
             'posted_at', CASE WHEN out->>'state' = 'MATCHED' THEN api._instant(at) END, 'due_date', CASE WHEN out->>'state' = 'MATCHED' THEN b->>'due_date' END,
             'policy_version_id', b->>'policy_version_id')
           || CASE WHEN out->>'state' = 'HELD' THEN jsonb_build_object('request', q) ELSE '{}'::jsonb END;
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'MatchSupplierInvoice',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c26.match-supplier-invoice.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'MatchSupplierInvoice', 'pur.invoice_match', mid, h);
    RETURN QUERY SELECT mid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. ownership: the helpers are private
REVOKE ALL ON FUNCTION api._supplier_invoice_scope(uuid,uuid), api._supplier_invoice_as_sent(jsonb), api._supplier_invoice_basis(uuid,jsonb,timestamptz) FROM PUBLIC;
ALTER FUNCTION api._supplier_invoice_scope(uuid,uuid) OWNER TO c10_definer;
ALTER FUNCTION api._supplier_invoice_as_sent(jsonb) OWNER TO c10_definer;
ALTER FUNCTION api._supplier_invoice_basis(uuid,jsonb,timestamptz) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._supplier_invoice_scope(uuid,uuid), api._supplier_invoice_as_sent(jsonb), api._supplier_invoice_basis(uuid,jsonb,timestamptz) TO c10_definer;

-- ---------------------------------------------------------------- 5. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('MatchSupplierInvoice', 'match_supplier_invoice', '073', '145');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('MatchSupplierInvoice','MANDATORY','{match_supplier_invoice}','145',
     'B04 W2 C-026 MatchSupplierInvoice r1 (K-144, K-151): synthetic-only supplier bill against an approved order and its receipts, journal and payable in one transaction');
