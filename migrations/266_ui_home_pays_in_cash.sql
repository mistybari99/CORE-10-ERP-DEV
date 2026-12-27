-- 266 (PROVISIONAL number; lane L4, C10-CONNECT). Paying a supplier: the home of a business knows the way out of a drawer (C-328, K-212), and a voucher that cannot be paid with says why.
-- Read only: no table, grant, hold or registry row changes here.
--   * api._ui_business_steps (244): the step 'payment' knew only the bank. With a voucher that the command would take now it says what comes next for that one: the approval, the vote, the payment, each at
--     its shop (site_id). A payment through the bank that is as far along stays the one that is shown. With no such voucher the step says what it said, and an approval for a bank account that is closed is not one to go on with.
--   * api.ui_business_home (244): whoever holds PaySupplierInCash at this business opens the page too, as with every other right of its steps.
--   * api.ui_supplier_cash (261): why_not on a voucher, the word the command would answer now. More than the drawer holds, a bill that is paid: such a paper stays, nobody can use it, and the page can say so.
--     The amount of a drawer is in no answer (K-168 (4)); who reads this may ask for the approval, and gets the same word there.
--   * api._ui_supplier_in_cash_refusal (261): also for a voucher without a request.
-- K-3: the four replaced bodies are checked by hash first. Renumbering: the file name and the '266' in the messages. Tests: tests/app-supplier-cash.test.mjs, tests/app-business-home.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_supplier_in_cash_refusal(uuid,uuid,jsonb)')) IS DISTINCT FROM '78ee99a2c3b19ec43675208fb526027400f9bd25ef65c7da4d1621e54596e85c' THEN
        RAISE EXCEPTION '266 base differs from the reviewed body of api._ui_supplier_in_cash_refusal (261)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_supplier_cash(text,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM 'ee7e2c69ba118b2793502dccb0e4272285bd71c69da30560cd6a51f059f49784' THEN
        RAISE EXCEPTION '266 base differs from the reviewed body of api.ui_supplier_cash (261)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_business_steps(uuid,uuid,uuid,uuid,boolean,jsonb)')) IS DISTINCT FROM '91a60c67b58d29cbe6ee13056921bfa3f77e6734a03a60e38d66e11a49e33baa' THEN
        RAISE EXCEPTION '266 base differs from the reviewed body of api._ui_business_steps (244)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_business_home(text,uuid,uuid,uuid)')) IS DISTINCT FROM '69e59873df8d607e9862987ec77c652800a232009d70b42d2ef4799a916fd2dc' THEN
        RAISE EXCEPTION '266 base differs from the reviewed body of api.ui_business_home (244)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION api._ui_supplier_in_cash_refusal(p_tenant uuid, p_request uuid, p_document jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE plan jsonb; why text;
BEGIN
    -- the plan locks the drawer, the voucher and the supplier's account. The block always ends in an exception, which lets those locks go: this is a read of a whole list
    BEGIN plan := api._supplier_in_cash_plan(p_tenant, api._supplier_in_cash_request(p_document));
        RAISE EXCEPTION 'planned' USING ERRCODE='P0263';
    EXCEPTION WHEN SQLSTATE 'P0263' THEN why := NULL;
        WHEN check_violation OR foreign_key_violation OR unique_violation OR object_not_in_prerequisite_state THEN why := CASE WHEN SQLERRM LIKE 'HELD: %' THEN btrim(split_part(SQLERRM, ':', 2)) ELSE SQLERRM END; END;
    PERFORM api._aud_context(p_tenant);
    -- the approval holds for the drawer that was running when it was asked for; a voucher nobody has asked about yet (no request) has none
    RETURN coalesce(why, CASE WHEN p_request IS NOT NULL AND plan->>'effect_digest' IS DISTINCT FROM (SELECT x.effect_digest::text FROM pol.effect_subject x WHERE x.tenant_id = p_tenant AND x.request_id = p_request) THEN 'DRAWER_CHANGED' END);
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
        'bills', (SELECT coalesce(jsonb_agg(jsonb_build_object('open_item_id', b.id, 'bill_number', b.invoice_number, 'description', b.description, 'bill_date', b.invoice_date, 'due_date', b.due_date, 'amount', trim_scale(b.original_amount)::text,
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
                       'bills', p.bills, 'left_over', trim_scale(t.amount-p.used)::text) ORDER BY t.n), '[]'::jsonb)
                   FROM paid t CROSS JOIN LATERAL (SELECT coalesce(sum(o.amount), 0) AS used, coalesce(jsonb_agg(jsonb_build_object('open_item_id', o.open_item_id, 'bill_number', m.invoice_number, 'description', v.description, 'amount', trim_scale(o.amount)::text)
                              ORDER BY i.due_date, i.id), '[]'::jsonb) AS bills
                          FROM fin.open_item_allocation o JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=o.open_item_id JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=l.journal_id
                          LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=j.occurrence_id AND m.state='MATCHED' LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=j.occurrence_id
                         WHERE o.tenant_id=p_tenant AND o.tender_id=t.id AND o.occurrence_id=t.occurrence_id AND o.original_allocation_id IS NULL) p WHERE t.n<=100),
        'more_payments', (SELECT count(*)>100 FROM paid)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api._ui_business_steps(p_tenant uuid, p_business uuid, p_entity uuid, p_me uuid, p_owner boolean, p_open jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE
    keys constant text[] := ARRAY['price_rule','opening','order','receipt','bill','payment','books'];
    at timestamptz := clock_timestamp(); root uuid := mdm._tenant_root(p_tenant); leaf uuid := api._entity_scope(p_tenant, p_entity);
    has boolean[]; shops uuid[]; r record; b mdm.opening_batch; plan jsonb; stager uuid; x uuid; msg text;
    n integer; st text; job text; op text; acts text[]; places uuid[]; never uuid[]; one_only uuid; later text; why text;
    draft jsonb; result jsonb := '[]'; hand record; found_hand boolean; bank record; at_shop uuid;
BEGIN
    shops := ARRAY(SELECT g.id FROM org.site s JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.scope_kind='SITE' AND g.site_id=s.id AND g.valid_from<=at AND (g.valid_to IS NULL OR at<g.valid_to)
                    WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND org.site_state(p_tenant, s.id, at)='ACTIVE' ORDER BY s.name, s.id);
    -- what stands: a movement, a bill or a payment that was taken back does not count
    WITH here AS (SELECT a.id FROM inv.stock_account a JOIN org.location l ON l.tenant_id=p_tenant AND l.id=a.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                   WHERE a.tenant_id=p_tenant AND s.business_id=p_business),
    came AS MATERIALIZED (SELECT m.occurrence_id FROM inv.movement m JOIN here a ON a.id=m.to_account_id
                   WHERE m.tenant_id=p_tenant AND m.original_movement_id IS NULL AND NOT EXISTS (SELECT FROM inv.movement v WHERE v.tenant_id=p_tenant AND v.original_movement_id=m.id)),
    bills AS MATERIALIZED (SELECT i.id FROM fin.open_item i JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=l.journal_id
                   WHERE i.tenant_id=p_tenant AND l.business_id=p_business AND l.credit_base>0
                     AND EXISTS (SELECT FROM pur.invoice_match m WHERE m.tenant_id=p_tenant AND m.occurrence_id=j.occurrence_id AND m.state='MATCHED')
                     AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL))
    SELECT ARRAY[pol.stock_valuation_method(p_tenant, at) IS NOT NULL,
                 EXISTS (SELECT FROM came c JOIN ops.occurrence o ON o.tenant_id=p_tenant AND o.id=c.occurrence_id WHERE o.origin_namespace='mdm.opening_posting'),
                 EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity),
                 EXISTS (SELECT FROM came c JOIN pur.receipt_evidence e ON e.tenant_id=p_tenant AND e.occurrence_id=c.occurrence_id),
                 EXISTS (SELECT FROM bills),
                 coalesce((SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) FROM fin.open_item_allocation o JOIN bills y ON y.id=o.open_item_id WHERE o.tenant_id=p_tenant), 0)>0,
                 EXISTS (SELECT FROM fin.journal_line l WHERE l.tenant_id=p_tenant AND l.business_id=p_business)] INTO has;

    FOR n IN 1..7 LOOP
        draft := NULL; st := NULL; job := NULL; op := NULL; acts := NULL; places := NULL; never := '{}'; one_only := NULL; later := NULL; why := NULL;
        IF has[n] THEN st := 'DONE';
        ELSIF n=1 THEN
            draft := api._ui_rule_task(p_tenant, pol.stock_valuation_schema());
        ELSIF n=2 THEN
            IF NOT has[1] THEN st := 'LATER'; later := keys[1];
            ELSE
                plan := NULL; stager := NULL;
                SELECT y.* INTO b FROM mdm.opening_batch y WHERE y.tenant_id=p_tenant AND y.entity_id=p_entity AND y.state='VALIDATED'
                   AND NOT EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id)=(p_tenant, 'mdm.opening_posting', y.id::text)) ORDER BY y.created_at DESC, y.id LIMIT 1;
                IF b.id IS NOT NULL THEN
                    BEGIN plan := api._opening_posting_plan(p_tenant, b.id);
                    EXCEPTION WHEN SQLSTATE '23503' OR SQLSTATE '23514' OR SQLSTATE '55000' THEN   -- the plan's own named refusal, as in api.ui_opening_plan (126)
                        GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; why := coalesce(substring(msg FROM '^HELD: ([A-Z][A-Z0-9_]{2,80}):'), msg);
                    END;
                    PERFORM api._aud_context(p_tenant);
                    IF NOT EXISTS (SELECT FROM jsonb_array_elements(plan->'lines') l WHERE l->>'business_id'=p_business::text) THEN plan := NULL; END IF;   -- another business of the entity
                END IF;
                IF plan IS NULL THEN job := 'STAGE'; op := 'stage_opening_r1'; acts := ARRAY['StageOpeningR1','OpenEvidenceIntent','RegisterOpeningSourceEvidence']; places := ARRAY[leaf,leaf,leaf];
                ELSE
                    SELECT o.actor_id INTO stager FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id)=(p_tenant, 'mdm.opening_batch', b.id::text);
                    SELECT * INTO r FROM jsonb_to_recordset(p_open->'ApproveOpening') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], effect_digest text, document jsonb, asked_at timestamptz) WHERE q.effect_digest=plan->>'effect_digest' ORDER BY q.approved DESC, q.asked_at DESC LIMIT 1;
                    acts := ARRAY['ApproveOpening']; places := ARRAY[root]; never := ARRAY[stager];
                    IF r.request_id IS NULL THEN job := 'REQUEST'; op := 'request_opening_approval';
                    ELSIF r.approved THEN job := 'FINISH'; op := 'approve_opening'; never := never || r.voted;
                    ELSE job := 'REVIEW'; never := never || r.asked_by || r.voted; END IF;
                END IF;
            END IF;
        ELSIF n=3 THEN
            SELECT * INTO r FROM jsonb_to_recordset(p_open->'AuthorizePurchase') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], effect_digest text, document jsonb, asked_at timestamptz) WHERE lower(q.document->>'entity_id')=p_entity::text ORDER BY q.approved DESC, q.asked_at DESC LIMIT 1;
            acts := ARRAY['AuthorizePurchase']; places := ARRAY[root];
            IF r.request_id IS NULL THEN job := 'REQUEST'; op := 'request_purchase_approval';
            ELSIF r.approved THEN job := 'FINISH'; op := 'b04_authorize_purchase'; never := r.voted;
            ELSE job := 'REVIEW'; never := r.asked_by || r.voted; END IF;
        ELSIF n=4 THEN
            IF NOT has[1] THEN st := 'LATER'; later := keys[1];      -- goods without a price rule have no cost: the receipt is held
            ELSIF NOT EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity AND o.state IN ('ORDERED','PART_RECEIVED')) THEN st := 'LATER'; later := keys[3];
            ELSIF cardinality(shops)=0 THEN st := 'HELD'; why := 'NO_OPEN_SITE';
            ELSE
                -- a delivery note of an open order that no receipt has used yet
                SELECT v.scope_id INTO x FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                 WHERE v.tenant_id=p_tenant AND v.kind='GOODS_RECEIPT_NOTE' AND v.scope_id = ANY (shops) AND NOT EXISTS (SELECT FROM pur.receipt_evidence e WHERE e.tenant_id=p_tenant AND e.evidence_ref=v.artifact_id)
                   AND EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity AND o.state IN ('ORDERED','PART_RECEIVED') AND o.id::text=convert_from(f.object_bytes, 'UTF8')::jsonb->>'po_id')
                 ORDER BY f.created_at DESC, v.artifact_id LIMIT 1;
                IF x IS NOT NULL THEN job := 'RECORD'; op := 'b04_record_receipt_evidence'; acts := ARRAY['RecordReceiptEvidence']; places := ARRAY[x];
                ELSE
                    job := 'NOTE'; op := 'open_delivery_note'; acts := ARRAY['RecordReceiptEvidence','OpenEvidenceIntent','RegisterGoodsReceiptEvidence'];
                    x := api._ui_place_for(p_tenant, acts, shops, p_me); places := ARRAY[x,x,x];
                END IF;
            END IF;
        ELSIF n=5 THEN
            IF NOT has[4] THEN st := 'LATER'; later := keys[4];
            ELSE job := 'RECORD'; op := 'b04_match_supplier_invoice'; acts := ARRAY['MatchSupplierInvoice']; places := ARRAY[leaf]; END IF;
        ELSIF n=6 THEN
            -- paid out of a drawer (C-328): a voucher the command would take now. What was asked for comes first, the furthest along; a voucher without a good request is asked about anew
            found_hand := false; at_shop := NULL;
            IF has[5] THEN
                FOR hand IN SELECT v.scope_id, g.site_id, q.request_id, coalesce(q.approved, false) AS approved, q.asked_by, q.voted,
                                   coalesce(q.document, convert_from(f.object_bytes, 'UTF8')::jsonb->'request' || jsonb_build_object('evidence_id', v.artifact_id)) AS document
                              FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id
                              LEFT JOIN LATERAL (SELECT o.* FROM jsonb_to_recordset(p_open->'PaySupplierInCash') AS o(request_id uuid, approved boolean, asked_by uuid, voted uuid[], document jsonb, asked_at timestamptz)
                                                  WHERE (o.document->>'evidence_id')::uuid=v.artifact_id UNION ALL SELECT NULL, NULL, NULL, NULL, NULL, NULL) q ON true
                             WHERE v.tenant_id=p_tenant AND v.kind='SUPPLIER_CASH_VOUCHER' AND v.scope_id = ANY (shops) AND NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id=p_tenant AND t.evidence_id=v.artifact_id)
                             ORDER BY q.approved DESC NULLS LAST, q.asked_at DESC NULLS LAST, f.created_at DESC, v.artifact_id LIMIT 50 LOOP      -- a paper nobody can pay with stays: the newest fifty are looked at
                    IF api._ui_supplier_in_cash_refusal(p_tenant, hand.request_id, hand.document) IS NULL THEN found_hand := true; EXIT; END IF;
                END LOOP;
            END IF;
            SELECT q.* INTO bank FROM jsonb_to_recordset(p_open->'RecordManualBankTender') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], effect_digest text, document jsonb, asked_at timestamptz) JOIN pay.bank_account k ON k.tenant_id=p_tenant AND k.id=(q.document->>'bank_account_id')::uuid AND k.entity_id=p_entity AND k.state='ACTIVE'
             WHERE NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id=p_tenant AND t.evidence_id=(q.document->>'evidence_id')::uuid) ORDER BY q.approved DESC, q.asked_at DESC LIMIT 1;
            IF NOT has[5] THEN st := 'LATER'; later := keys[5];
            ELSIF found_hand AND (bank.request_id IS NULL OR (hand.approved AND NOT bank.approved)) THEN      -- a payment through the bank that is as far along stays the one that is shown
                at_shop := hand.site_id; acts := ARRAY['PaySupplierInCash','PaySupplierInCash']; places := ARRAY[hand.scope_id,root];      -- asked for at the root, paid at the shop; the command wants the right at both
                IF hand.request_id IS NULL THEN job := 'REQUEST'; op := 'request_supplier_cash_approval';
                ELSIF hand.approved THEN job := 'FINISH'; op := 'pay_supplier_in_cash'; never := hand.voted;
                ELSE job := 'REVIEW'; never := hand.asked_by || hand.voted || api._ui_involved(p_tenant, 'PaySupplierInCash', hand.document); END IF;
            ELSIF NOT EXISTS (SELECT FROM pay.bank_account k WHERE k.tenant_id=p_tenant AND k.entity_id=p_entity AND k.state='ACTIVE') THEN
                SELECT q.id, q.state='APPROVED' AS approved, q.requested_by, ARRAY(SELECT d.reviewer_id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=q.id) AS voted INTO r
                  FROM pol.action_request q JOIN pol.review_intent_binding v ON v.tenant_id=p_tenant AND v.request_id=q.id
                 WHERE q.tenant_id=p_tenant AND q.action_key='RegisterBankAccount' AND lower(q.payload->'requested_payload'->>'entity_id')=p_entity::text
                   AND (api._ui_request_state(p_tenant, q.id, q.state)='APPROVED' OR (q.state IN ('SUBMITTED','PENDING') AND v.valid_until>at)) ORDER BY (q.state='APPROVED') DESC, q.created_at DESC, q.id LIMIT 1;
                acts := ARRAY['RegisterBankAccount','RegisterBankAccount']; places := ARRAY[root,leaf];      -- asked for at the root, opened at the legal entity by who asked
                IF r.id IS NULL THEN job := 'BANK_REQUEST'; op := 'request_bank_account';
                ELSIF r.approved THEN job := 'BANK_REGISTER'; op := 'register_bank_account'; one_only := r.requested_by;
                ELSE job := 'REVIEW'; never := r.requested_by || r.voted; END IF;
            ELSE
                r := bank;
                IF r.request_id IS NULL THEN job := 'REQUEST'; op := 'request_supplier_payment_approval';
                    acts := ARRAY['RecordManualBankTender','RecordManualBankTender','OpenEvidenceIntent','RegisterBankPaymentEvidence']; places := ARRAY[leaf,root,leaf,leaf];
                ELSIF r.approved THEN job := 'FINISH'; op := 'b04_record_manual_bank_tender'; acts := ARRAY['RecordManualBankTender']; places := ARRAY[leaf]; never := r.voted;
                ELSE job := 'REVIEW'; never := r.asked_by || r.voted || api._ui_involved(p_tenant, 'RecordManualBankTender', r.document); END IF;
            END IF;
        ELSE st := 'LATER'; later := keys[2]; END IF;

        draft := coalesce(draft, jsonb_strip_nulls(jsonb_build_object('state', st, 'task', job, 'op', op, 'acts', to_jsonb(acts), 'places', to_jsonb(places), 'never', to_jsonb(never), 'only', one_only, 'after', later, 'reason', why)));
        result := result || jsonb_build_array(api._ui_step(p_tenant, p_me, p_owner, n, draft || jsonb_build_object('key', keys[n]) || jsonb_strip_nulls(jsonb_build_object('site_id', at_shop))));
    END LOOP;
    -- the rest of a day (H-21.39)
    FOR draft IN SELECT d.value FROM jsonb_array_elements(api._ui_day_steps(p_tenant, p_business, p_entity, p_me, shops, p_open, has[2] OR has[4])) WITH ORDINALITY d(value, o) ORDER BY d.o LOOP
        result := result || jsonb_build_array(api._ui_step(p_tenant, p_me, p_owner, jsonb_array_length(result)+1, draft));
    END LOOP;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_business_home(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); is_owner boolean; me record; at timestamptz := statement_timestamp(); shop org.business; ent uuid; result jsonb;
        rights constant text[] := ARRAY['RegisterRuleDefinition','RecordEvidence','StageOpeningR1','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','MatchSupplierInvoice','RegisterBankAccount',
            'RecordManualBankTender','PaySupplierInCash','ReviewAction',
            'RegisterExpenseEvidence','RecordOperatingExpense','SetBusinessOption','SetBusinessItemProfile','PublishRecipeBOM','ReleaseWorkOrder','ConsumeInputs','RecordYield','SetAccountRole','DispatchStock','ConfirmReceipt',
            'SettleTransfer','SetSalesSettings','PreparePriceList','ApprovePrice','ManageCashShift','CommitOrder','RecordCashTender','AcceptReturn','CancelOrder','RecordVerifiedRefund'];
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT * INTO me FROM iam._tenant_actor(p_subject, p_tenant);
    IF me.principal_id IS NULL OR me.root_id IS DISTINCT FROM p_scope THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO shop FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business;
    SELECT e.entity_id INTO ent FROM org.business_entity e WHERE e.tenant_id=p_tenant AND e.business_id=p_business AND e.association_period @> at;
    -- anybody else: one of the rights of these steps, held now, at a place this business is under or that is under it. A catalog probe names no business
    IF NOT is_owner AND NOT EXISTS (SELECT FROM iam.authority_grant g JOIN iam.scope_registry s ON s.tenant_id=p_tenant AND s.id=g.scope_id
            WHERE g.tenant_id=p_tenant AND g.membership_id=me.membership_id AND g.action_key = ANY (rights) AND g.effect='ALLOW' AND g.revoked_at IS NULL
              AND (p_business IS NULL OR s.scope_kind='TENANT' OR (s.scope_kind='ENTITY' AND s.entity_id=ent) OR s.business_id=p_business)
              AND (SELECT f.fact FROM iam.resolve_scope_fact(p_subject, p_tenant, g.scope_id, g.action_key) f) IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT')) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: the home of a business is read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_business IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', at, 'business_id', NULL, 'figures', NULL, 'steps', '[]'::jsonb); END IF;
    IF shop.id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    result := jsonb_build_object('as_of', at, 'business_id', shop.id, 'business_label', shop.name,
        'entity_label', (SELECT e.legal_name FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=ent),
        'entity_businesses', (SELECT count(*) FROM org.business_entity e WHERE e.tenant_id=p_tenant AND e.entity_id=ent AND e.association_period @> at),
        'figures', CASE WHEN is_owner THEN api._ui_business_figures(p_tenant, p_business, ent) END,
        'steps', CASE WHEN ent IS NULL THEN '[]'::jsonb ELSE api._ui_business_steps(p_tenant, p_business, ent, me.principal_id, is_owner,
            (SELECT jsonb_object_agg(a.action_key, (SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) FROM api._ui_open_effects(p_tenant, a.action_key) q))
               FROM unnest(ARRAY['ApproveOpening','AuthorizePurchase','RecordManualBankTender','PaySupplierInCash','RecordOperatingExpense','RecordYield','SettleTransfer','AcceptReturn','CancelOrder']) a(action_key))) END);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
