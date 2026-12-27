-- 269 (card C-298 RecognizeSupplierCreditNote, Center K-221, not ruled yet; lane L1, C10-ENGINE), on 268.
-- The supplier's credit note for goods that went back. HELD since 091; until now the answer of a return said what the supplier owes and the bill still asked for the full amount.
-- Sources: Center K-221 (the design), K-220 (the return); BP_Command_Fields C-298 (one FIN adjustment, no stock and no money moves); governance/B04.json, synthetic_completion_plan (S7: a separate
--   reviewed synthetic version; the 0.24r / 07E35R held version stays denied and gets no route); 091 (tables), 142 / 143 (the bill, its number, its price), 144 / 149 / 190 (what takes a bill
--   down, C-202), 168 (who may approve), 211 (how a kind of paper is added), 248 (C-263), 268 (the return, C-210); K-144 (tax), K-151 (numbers), H-20.3, H-21.34.
--
-- WHAT IT DOES. The supplier's paper is registered as a paper of its own kind, SUPPLIER_CREDIT_NOTE, at the legal entity. The request names the return, the bill, the supplier's number, how much of
--   which returned line it covers, the amount and that paper. In one entry, dated when it is posted: Dr the account the bill stands on / Cr the account the delivery credited. This closes there
--   what the return had opened. The bill goes down by the same amount. What is more than the rest of the bill (it was paid already) is owed by the supplier: Dr SUPPLIER_ADVANCE instead, an
--   open item under that supplier, used for a later bill of the same supplier, business and shop by C-202, which then names the credit note in place of a payment.
-- RULES
--   * HOW MUCH. Per line never more than what went back of it, less what was credited of it; never more than went back although it was billed, less what was credited; never more than this bill
--     billed of it, less what was credited on that bill line.
--   * THE PRICE is that of the bill, which is that of the delivery (143 takes no other). Half-up at 8 places over everything credited of the delivery line so far, so that the last piece closes it.
--   * ANOTHER AMOUNT is HELD and the answer says which one fits. The paper stays registered, nothing is booked.
--   * THE PAPER says the same supplier, number, amount, currency and moment as the request, and serves once, because its number does. Not dated after now, nor more than a day before the bill (the bill has a day, no hour).
--   * ONE NUMBER ONCE for a supplier at a legal entity, by the strict key of 142; one that only resembles another is HELD until the request names that other credit note (other_credit_notes).
--   * ANOTHER PERSON'S APPROVAL, ALWAYS: no vote of the one who recorded the return, who entered the bill or who registered the paper; the person who asks never counts (056). Its amount is that
--     of the credit note, up to the six places an approval carries. How it divides between the bill and the advance changes with every payment and is only told.
--   * C-202 WITH A CREDIT NOTE: whoever approved the credit note cannot have entered the bill that is paid with it, as with a payment (168).
--   * A RETURN WITH A CREDIT NOTE is not taken back by C-210. What a credit note took off a bill, and the use of its rest, is not taken back by C-263.
-- STAYS HELD: tax, another currency than the bill's, basis NONINVOICE. NOT HERE: the way back of a credit note written wrong (its own card and number, asked for in K-221 (11)), a discount, a bill
--   for goods that went back already, money the supplier hands back (C-027).
-- A SECOND LINE in the database: an entry on an open item has exactly one basis, a payment or a credit note; pur.check_supplier_credit_allocation holds every entry of a credit note against that note.
-- The page's side is C10-CONNECT's: the operation, the lists, and the reads that expect a payment behind every entry of a bill (155, 156, 171, 172, 189, 249).
-- AUTHORITY at the legal entity, as for a bill; the approval lives at the tenant root. The paper is registered with RegisterBankPaymentEvidence: whoever may register the papers of supplier money
--   there registers this one too (as 211).
-- Lock order: request key, the delivery (143), the number, the account roles (shared), the bill, audit. As 143 and 268: the delivery before the bill; as 248: the roles before the bill.
-- K-3: replaces twelve functions, all checked by hash first; signature, owner and ACL stay; the changed lines are marked 269.
-- Synthetic only. Renumbering: the file name and every '269' below. Tests: tests/b04-eng-supplier-credit-postgres.mjs (receipt key b04_cn_postgres).

DO $check$ DECLARE r record; BEGIN
    IF to_regprocedure('api._supplier_return_plan(uuid,jsonb,timestamptz)') IS NULL OR to_regprocedure('api._payment_approval(uuid,uuid,text,uuid,text,text,text,uuid[])') IS NULL
       OR to_regprocedure('api._invoice_number_loose_key(text)') IS NULL OR to_regprocedure('api._w3_advance_item(uuid,uuid,uuid,uuid,timestamptz,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '269 requires 142, 144, 168 and 268' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api.recognize_supplier_credit_note(text,uuid,jsonb,text)') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key = 'RecognizeSupplierCreditNote')
       OR (SELECT count(*) FROM pg_constraint WHERE conname IN ('supplier_credit_note_unadmitted','supplier_credit_line_unadmitted')) <> 2 THEN
        RAISE EXCEPTION '269 expects RecognizeSupplierCreditNote without a route and its tables closed' USING ERRCODE='55000'; END IF;
    FOR r IN SELECT * FROM (VALUES
        ('api.open_evidence_intent(text,uuid,jsonb,text)', '366a54d74dc23ea9903f3fc15dfe36caf799ebc7a00b66c4079075a7c9d01ba2'),
        ('api.register_evidence_artifact(text,uuid,jsonb,text)', 'f59235cf40bda39302064da006cdd8d2302fe08c28a9bb281eaee9e964931b4c'),
        ('pay.check_w3_allocation_tender()', '4becb52244abaa009f508434181bb8c554f1742584bce77ed868834b37b9add0'),
        ('api._open_item_allocation_request(jsonb)', 'c89928e4cbd6f29f6b2a89982906822d4990758f058f46899cd000f84cca39e0'),
        ('api._advance_items(uuid,uuid)', 'e98e0639cd6356e3590b6fecd71a123cbbd58336f139e595be0cbd37eec0dc6a'),
        ('api._advance_use_plan(uuid,jsonb)', '82b0289009b03d78c75eac2f6297fef0a5e994d1b7f6bae4832a1ac518a08b73'),
        ('api._post_advance_use(uuid,uuid,uuid,timestamptz,jsonb,jsonb)', '4631dbd7fd3026569f056a33e11013d6652366febe0c8ae33c512560dc0cde7e'),
        ('api.allocate_open_item(text,uuid,jsonb,text)', '6c8c0c3148e0b66a5493528401cb53fa98c97ac705572d27c994ac5c429e1dbc'),
        ('api._allocation_reversal_plan(uuid,jsonb)', '11f80e8667fde5b63b8de478081b7f6828bce1301738d197752f5dbec4a98a51'),
        ('api.reverse_stock_movement(text,uuid,jsonb,text)', 'fbd0d6ecc2be12baafb9d34e2c6e201635a002569d602970baf5f0b3acd9a38a'),
        ('pur.guard_w2_invoiced_receipt()', '6e843dcb87f4f929811bfba8a83aa27c7ce4688f8b04ad6ad9dd72ecb811c6ca'),
        ('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)', '7a886818f601af3bdfedb965fcb8002b828cfe64ccc2085dc24e1dafe0e1fd7d')) v(sig, h) LOOP
        IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(r.sig)) IS DISTINCT FROM r.h THEN
            RAISE EXCEPTION '269 base differs from the reviewed body of %', r.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. storage (091, closed until now and empty)
ALTER TABLE pur.supplier_credit_note DROP CONSTRAINT supplier_credit_note_unadmitted;
ALTER TABLE pur.supplier_credit_note ALTER COLUMN original_supplier_document_ref SET NOT NULL;
ALTER TABLE pur.supplier_credit_note ADD COLUMN actual_at timestamptz NOT NULL CONSTRAINT supplier_credit_note_actual_at_check CHECK (isfinite(actual_at));       -- what the paper says
ALTER TABLE pur.supplier_credit_note ADD COLUMN posted_at timestamptz NOT NULL CONSTRAINT supplier_credit_note_posted_at_check CHECK (isfinite(posted_at));
ALTER TABLE pur.supplier_credit_note ADD COLUMN amount numeric(30,8) NOT NULL;
ALTER TABLE pur.supplier_credit_note ADD COLUMN bill_open_item_id uuid NOT NULL;
ALTER TABLE pur.supplier_credit_note ADD COLUMN bill_amount numeric(30,8) NOT NULL;                                                                              -- what took the bill down
ALTER TABLE pur.supplier_credit_note ADD COLUMN advance_amount numeric(30,8) NOT NULL;                                                                           -- what the supplier owes
ALTER TABLE pur.supplier_credit_note ADD COLUMN advance_open_item_id uuid;
ALTER TABLE pur.supplier_credit_note ADD COLUMN advance_journal_id uuid;
ALTER TABLE pur.supplier_credit_note ADD CONSTRAINT supplier_credit_note_basis_invoice CHECK (basis_kind = 'INVOICE' AND noninvoice_basis_id IS NULL);
ALTER TABLE pur.supplier_credit_note ADD CONSTRAINT supplier_credit_note_amounts CHECK (amount > 0 AND amount <> 'NaN' AND bill_amount >= 0 AND advance_amount >= 0 AND bill_amount + advance_amount = amount);
ALTER TABLE pur.supplier_credit_note ADD CONSTRAINT supplier_credit_note_parts CHECK ((bill_amount > 0) = (journal_id IS NOT NULL) AND (advance_amount > 0) = (advance_journal_id IS NOT NULL)
    AND (advance_amount > 0) = (advance_open_item_id IS NOT NULL));
ALTER TABLE pur.supplier_credit_note ADD CONSTRAINT supplier_credit_note_one_paper UNIQUE (tenant_id, evidence_id);
ALTER TABLE pur.supplier_credit_note ADD CONSTRAINT supplier_credit_note_bill_open_item_id_fkey FOREIGN KEY (tenant_id, bill_open_item_id) REFERENCES fin.open_item(tenant_id, id) ON DELETE RESTRICT;
ALTER TABLE pur.supplier_credit_note ADD CONSTRAINT supplier_credit_note_advance_open_item_id_fkey FOREIGN KEY (tenant_id, advance_open_item_id) REFERENCES fin.open_item(tenant_id, id) ON DELETE RESTRICT;
ALTER TABLE pur.supplier_credit_note ADD CONSTRAINT supplier_credit_note_advance_journal_id_fkey FOREIGN KEY (tenant_id, advance_journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT;
DROP INDEX pur.supplier_credit_note_evidence_id_idx;                                                                                                             -- the unique key above has it
CREATE UNIQUE INDEX supplier_credit_note_number_once ON pur.supplier_credit_note (tenant_id, entity_id, supplier_id, api._invoice_number_key(supplier_credit_number));
CREATE INDEX supplier_credit_note_number_similar ON pur.supplier_credit_note (tenant_id, supplier_id, api._invoice_number_loose_key(supplier_credit_number));
CREATE INDEX supplier_credit_note_bill_open_item_id_idx ON pur.supplier_credit_note (tenant_id, bill_open_item_id);
CREATE INDEX supplier_credit_note_advance_open_item_id_idx ON pur.supplier_credit_note (tenant_id, advance_open_item_id) WHERE advance_open_item_id IS NOT NULL;
CREATE INDEX supplier_credit_note_advance_journal_id_idx ON pur.supplier_credit_note (tenant_id, advance_journal_id) WHERE advance_journal_id IS NOT NULL;
ALTER TABLE pur.supplier_credit_line DROP CONSTRAINT supplier_credit_line_unadmitted;
ALTER TABLE pur.supplier_credit_line ALTER COLUMN original_invoice_line_id SET NOT NULL;
ALTER TABLE pur.supplier_credit_line ADD COLUMN base_qty numeric(38,12) NOT NULL;                                                                                -- qty is in the unit of the return line
ALTER TABLE pur.supplier_credit_line ADD CONSTRAINT supplier_credit_line_figures CHECK (qty > 0 AND base_qty > 0 AND net_amount > 0 AND qty <> 'NaN' AND base_qty <> 'NaN' AND net_amount <> 'NaN');
ALTER TABLE pur.supplier_credit_line ADD CONSTRAINT supplier_credit_line_no_tax CHECK (tax_amount = 0 AND noninvoice_basis_line_id IS NULL);
ALTER TABLE pur.supplier_credit_line ADD CONSTRAINT supplier_credit_line_once UNIQUE (tenant_id, credit_id, return_line_id, original_invoice_line_id);
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['pur.supplier_credit_note','pur.supplier_credit_line'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b04_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION inv.guard_stock_document_insert(''S7'')', t);
        EXECUTE format('GRANT INSERT ON %s TO c10_definer', t);
        EXECUTE format('DROP POLICY c10_definer_select ON %s', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL)', t);
    END LOOP;
END $$;

-- what takes an open item down has exactly one basis: a payment (144) or a supplier's credit note
ALTER TABLE fin.open_item_allocation ALTER COLUMN tender_id DROP NOT NULL;
ALTER TABLE fin.open_item_allocation ADD COLUMN supplier_credit_id uuid;
ALTER TABLE fin.open_item_allocation ADD CONSTRAINT open_item_allocation_one_basis CHECK (num_nonnulls(tender_id, supplier_credit_id) = 1);
ALTER TABLE fin.open_item_allocation ADD CONSTRAINT open_item_allocation_supplier_credit_id_fkey FOREIGN KEY (tenant_id, supplier_credit_id) REFERENCES pur.supplier_credit_note(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX open_item_allocation_supplier_credit ON fin.open_item_allocation (tenant_id, supplier_credit_id) WHERE supplier_credit_id IS NOT NULL;

CREATE OR REPLACE FUNCTION pay.check_w3_allocation_tender() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE k record;
BEGIN
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.id = n.original_allocation_id WHERE a.tender_id <> n.tender_id) THEN
        RAISE EXCEPTION 'open_item_allocation_reversal_other_tender' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.id = n.original_allocation_id JOIN pay.tender t ON t.tenant_id = a.tenant_id AND t.id = a.tender_id
                WHERE a.occurrence_id <> t.occurrence_id AND t.direction IS DISTINCT FROM 'INFLOW') THEN          -- a customer's: only with the cash that goes back (181)
        RAISE EXCEPTION 'HELD: ADVANCE_USE_REVERSAL_HELD: the use of an advance is not taken back in r1; re-entry ReverseTenderAllocation (C-263)' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                WHERE n.original_allocation_id IS NULL AND (i.party_id IS DISTINCT FROM t.party_id OR i.currency <> t.currency)) THEN
        RAISE EXCEPTION 'open_item_allocation_tender_mismatch' USING ERRCODE='23514'; END IF;
    -- an advance is only used by allocations of the tender it came from; a customer's bill is a debit too, and money coming in pays it (178)
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                 JOIN fin.journal j ON j.tenant_id = l.tenant_id AND j.id = l.journal_id
                WHERE n.original_allocation_id IS NULL AND l.debit_base > 0 AND n.tender_id IS NOT NULL             -- 269: a credit note has a check of its own
                  AND NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = n.tenant_id AND t.id = n.tender_id AND t.direction = 'INFLOW')
                  AND NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = n.tenant_id AND t.id = n.tender_id AND t.occurrence_id = j.occurrence_id)
                  AND NOT EXISTS (SELECT FROM fin.open_item_allocation r WHERE r.tenant_id = n.tenant_id AND r.tender_id = n.tender_id AND r.occurrence_id = j.occurrence_id AND r.original_allocation_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'open_item_allocation_advance_of_another_tender' USING ERRCODE='23514'; END IF;
    -- a customer's advance (189) pays only by the cash that brought it, and goes back only with a tender that names it; the same cash pays one bill once
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                 JOIN fin.journal j ON j.tenant_id = l.tenant_id AND j.id = l.journal_id JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id
                WHERE n.original_allocation_id IS NULL AND l.credit_base > 0
                  AND CASE WHEN j.effect_slot = 'pay.customer_advance' THEN t.occurrence_id <> j.occurrence_id AND t.refund_of_advance_id IS DISTINCT FROM n.open_item_id
                           ELSE t.direction IS NOT DISTINCT FROM 'INFLOW' OR t.refund_of_advance_id IS NOT NULL END) THEN
        RAISE EXCEPTION 'open_item_allocation_advance_of_another_tender' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id AND t.direction = 'INFLOW' JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id AND l.debit_base > 0
                 JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.open_item_id = n.open_item_id AND a.tender_id = n.tender_id AND a.id <> n.id AND a.original_allocation_id IS NULL
                WHERE n.original_allocation_id IS NULL) THEN
        RAISE EXCEPTION 'open_item_allocation_same_cash_twice' USING ERRCODE='23514'; END IF;
    -- in its tender's own occurrence a bill takes the money, a supplier's what goes out and a customer's what comes in; in any other what bills get and advances give is the same amount, shop by shop
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                WHERE n.original_allocation_id IS NULL
                GROUP BY n.tenant_id, n.tender_id, n.occurrence_id, t.occurrence_id, t.direction, l.business_id, l.site_id
               HAVING CASE WHEN n.occurrence_id = t.occurrence_id THEN bool_or(CASE WHEN t.direction IS NOT DISTINCT FROM 'INFLOW' THEN l.credit_base > 0 ELSE l.debit_base > 0 END) ELSE sum(CASE WHEN l.debit_base > 0 THEN -n.amount ELSE n.amount END) <> 0 END) THEN
        RAISE EXCEPTION 'open_item_allocation_without_money' USING ERRCODE='23514'; END IF;
    FOR k IN SELECT DISTINCT n.tenant_id, n.tender_id FROM new_rows n WHERE n.original_allocation_id IS NULL AND n.tender_id IS NOT NULL ORDER BY 1, 2 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.tender_allocation:'||k.tenant_id::text||':'||k.tender_id::text, 0));
        IF (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) FROM fin.open_item_allocation a
              JOIN fin.open_item i ON i.tenant_id = a.tenant_id AND i.id = a.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
             WHERE a.tenant_id = k.tenant_id AND a.tender_id = k.tender_id
               AND CASE WHEN (SELECT t.direction FROM pay.tender t WHERE t.tenant_id = k.tenant_id AND t.id = k.tender_id) IS NOT DISTINCT FROM 'INFLOW' THEN l.debit_base > 0 ELSE l.credit_base > 0 END)
           > (SELECT t.amount FROM pay.tender t WHERE t.tenant_id = k.tenant_id AND t.id = k.tender_id) THEN
            RAISE EXCEPTION 'open_item_allocation_exceeds_tender' USING ERRCODE='23514'; END IF;
    END LOOP;
    -- what a bill gets from an advance is in the ledger too: the journal of the same occurrence and slot takes this amount off the bill's own account
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                WHERE n.original_allocation_id IS NULL AND n.occurrence_id <> t.occurrence_id AND (l.credit_base > 0 OR t.direction IS NOT DISTINCT FROM 'INFLOW')     -- a customer's: both sides (189)
                  AND NOT EXISTS (SELECT FROM fin.journal j JOIN fin.journal_line d ON d.tenant_id = j.tenant_id AND d.journal_id = j.id
                                   WHERE j.tenant_id = n.tenant_id AND j.occurrence_id = n.occurrence_id AND j.effect_slot = CASE WHEN t.direction IS NOT DISTINCT FROM 'INFLOW' THEN replace(n.allocation_slot, 'pay.advance_used:', 'pay.advance_use:') ELSE n.allocation_slot END
                                     AND d.account_id = l.account_id AND d.site_id = l.site_id AND CASE WHEN l.credit_base > 0 THEN d.debit_base ELSE d.credit_base END = n.amount)) THEN
        RAISE EXCEPTION 'open_item_allocation_without_journal' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;

-- every entry of a credit note against that note: on its own day the one entry on its own bill, later only its own rest, given to a bill of the same supplier and written in the ledger too
CREATE FUNCTION pur.check_supplier_credit_allocation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.id = n.original_allocation_id WHERE a.supplier_credit_id IS NOT NULL OR n.supplier_credit_id IS NOT NULL) THEN
        RAISE EXCEPTION 'HELD: SUPPLIER_CREDIT_REVERSAL_HELD: what a supplier''s credit note took off a bill is not taken back in r1; re-entry the card of the way back of a credit note (C-298)' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN pur.supplier_credit_note c ON c.tenant_id = n.tenant_id AND c.id = n.supplier_credit_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                WHERE i.party_id IS DISTINCT FROM c.supplier_id OR i.currency <> c.currency OR i.entity_id <> c.entity_id
                   OR CASE WHEN n.occurrence_id = c.occurrence_id THEN n.open_item_id <> c.bill_open_item_id OR n.amount <> c.bill_amount
                           ELSE l.debit_base > 0 AND n.open_item_id IS DISTINCT FROM c.advance_open_item_id END) THEN
        RAISE EXCEPTION 'open_item_allocation_credit_mismatch' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN pur.supplier_credit_note c ON c.tenant_id = n.tenant_id AND c.id = n.supplier_credit_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id WHERE n.occurrence_id <> c.occurrence_id
                GROUP BY n.tenant_id, n.supplier_credit_id, n.occurrence_id, l.business_id, l.site_id HAVING sum(CASE WHEN l.debit_base > 0 THEN -n.amount ELSE n.amount END) <> 0) THEN
        RAISE EXCEPTION 'open_item_allocation_without_credit' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                WHERE n.supplier_credit_id IS NOT NULL AND l.credit_base > 0
                  AND NOT EXISTS (SELECT FROM fin.journal j JOIN fin.journal_line d ON d.tenant_id = j.tenant_id AND d.journal_id = j.id
                                   WHERE j.tenant_id = n.tenant_id AND j.occurrence_id = n.occurrence_id AND j.effect_slot = n.allocation_slot AND d.account_id = l.account_id AND d.site_id = l.site_id AND d.debit_base = n.amount)) THEN
        RAISE EXCEPTION 'open_item_allocation_without_journal' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pur.check_supplier_credit_allocation() FROM PUBLIC;
CREATE TRIGGER check_supplier_credit_allocation AFTER INSERT ON fin.open_item_allocation REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION pur.check_supplier_credit_allocation();

-- ---------------------------------------------------------------- 2. the paper
CREATE FUNCTION ops.supplier_credit_note_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','c298.supplier-credit-note.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY credit note of a supplier for goods that went back (Center K-221)',
        'kind','SUPPLIER_CREDIT_NOTE','subject_kind','SUPPLIER_CREDIT_INTENT','intent_kind','SUPPLIER_CREDIT','target_key','supplier_credit',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterBankPaymentEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',65536,'content','UTF-8 JSON object {schema, label, supplier_id, supplier_credit_number, amount, currency, actual_at}; sha256(bytes) = expected_content_hash = intent target_digest',
        'one_artifact_per_intent',true,'synthetic_context_required',true)
$$;
-- NULL when the bytes are a valid r1 document, else the first violated rule
CREATE FUNCTION ops.supplier_credit_note_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 65536 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM ARRAY['actual_at','amount','currency','label','schema','supplier_credit_number','supplier_id'] THEN RETURN 'members'; END IF;
    IF d->'schema' IS DISTINCT FROM to_jsonb('c298.supplier-credit-note.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    RETURN api._supplier_credit_fact_fault(d);
END $$;
-- the five facts the paper and the request both say; NULL when each can be read, else the first that cannot
CREATE FUNCTION api._supplier_credit_fact_fault(p jsonb) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF jsonb_typeof(p->'supplier_credit_number') IS DISTINCT FROM 'string' OR char_length(p->>'supplier_credit_number') NOT BETWEEN 1 AND 4000 OR octet_length(p->>'supplier_credit_number') > 1000
       OR api._invoice_number_loose_key(p->>'supplier_credit_number') = '' THEN RETURN 'supplier_credit_number'; END IF;           -- as the number of a bill (142)
    RETURN coalesce(CASE WHEN p ? 'schema' THEN api._w3_field_fault(p, 'supplier_id', 'uuid') END, api._w3_field_fault(p, 'amount', 'amount'), api._w3_field_fault(p, 'currency', 'currency'), api._w4_field_fault(p, 'actual_at', 'instant'));
END $$;

-- the pair, added to every pair that stands, as 211 did it
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_supplier_credit_target CHECK (intent_kind <> 'SUPPLIER_CREDIT' OR target_key = 'supplier_credit');
ALTER TABLE ops.artifact_typed_subject ADD COLUMN supplier_credit_intent_id uuid;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_supplier_credit FOREIGN KEY (tenant_id, supplier_credit_intent_id) REFERENCES ops.evidence_intent(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX artifact_typed_subject_supplier_credit ON ops.artifact_typed_subject (tenant_id, supplier_credit_intent_id) WHERE supplier_credit_intent_id IS NOT NULL;
DO $pair$ DECLARE intents text; pair text; wanted text; kinds text; subjects text; BEGIN
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT intents FROM pg_constraint WHERE conrelid = 'ops.evidence_intent'::regclass AND conname = 'evidence_intent_intent_kind_check';
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT pair FROM pg_constraint WHERE conrelid = 'ops.artifact_provenance'::regclass AND conname = 'artifact_provenance_pair';
    SELECT pg_get_expr(d.adbin, d.adrelid) INTO STRICT wanted FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
     WHERE d.adrelid = 'ops.artifact_provenance'::regclass AND a.attname = 'intent_kind';
    SELECT pg_get_expr(d.adbin, d.adrelid) INTO STRICT kinds FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
     WHERE d.adrelid = 'ops.artifact_typed_subject'::regclass AND a.attname = 'subject_kind';
    -- every typed subject column there is, supplier_credit_intent_id the last of them
    SELECT string_agg(quote_ident(a.attname), ',' ORDER BY a.attnum) INTO STRICT subjects FROM pg_attribute a
     WHERE a.attrelid = 'ops.artifact_typed_subject'::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' AND a.attname NOT IN ('id','tenant_id','provenance_id');
    ALTER TABLE ops.evidence_intent DROP CONSTRAINT evidence_intent_intent_kind_check;
    EXECUTE format('ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_intent_kind_check CHECK ((%s) OR intent_kind = ''SUPPLIER_CREDIT'')', intents);
    ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_pair;
    EXECUTE format('ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_pair CHECK ((%s) OR (kind = ''SUPPLIER_CREDIT_NOTE'' AND subject_kind = ''SUPPLIER_CREDIT_INTENT''))', pair);
    -- the document's intent is a SUPPLIER_CREDIT intent (the provenance FK binds tenant, scope, intent and kind)
    EXECUTE format('ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind SET EXPRESSION AS (CASE WHEN subject_kind = ''SUPPLIER_CREDIT_INTENT'' THEN ''SUPPLIER_CREDIT'' ELSE %s END)', wanted);
    ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_one;
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_one CHECK (num_nonnulls(%s) = 1)', subjects);
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS (CASE WHEN supplier_credit_intent_id IS NOT NULL THEN ''SUPPLIER_CREDIT_INTENT'' ELSE %s END)', kinds);
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS (coalesce(%s))', subjects);
END $pair$;

-- C/301 OpenEvidenceIntent: the 211 body + SUPPLIER_CREDIT
CREATE OR REPLACE FUNCTION api.open_evidence_intent(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (intent_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; sc uuid; ex timestamptz; ok boolean; h text; w record; prior ops.command_receipt; pi ops.evidence_intent;
        at timestamptz; s bigint; iid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 1. structural: exactly the seven flat string fields of the 011 source payload
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT count(*) FROM jsonb_object_keys(q)) = 7
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE e.key NOT IN ('scope_id','intent_kind','intent_key','target_key','version_key',
                          'target_digest','expires_at') OR jsonb_typeof(e.value) <> 'string')
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'intent_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND char_length(q->>'intent_key') BETWEEN 1 AND 160 AND char_length(q->>'target_key') BETWEEN 1 AND 160
          AND char_length(q->>'version_key') BETWEEN 1 AND 160 AND (q->>'target_digest') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF ok THEN
        BEGIN ex := (q->>'expires_at')::timestamptz; ok := isfinite(ex) AND ops.evidence_time_matches(q->>'expires_at', ex) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_intent_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid;
    -- 2. holds, before authority and admission (D-05); 105: OPENING_IMPORT alone is admitted (RD-082 opening pair, C3-08 D1)
    IF (q->>'intent_kind') LIKE 'OPENING%' AND (q->>'intent_kind') <> 'OPENING_IMPORT' THEN
        RAISE EXCEPTION 'HELD: OPENING_INTENT_KIND_NOT_ADMITTED: OpenEvidenceIntent intent_kind %; re-entry MC04 19:53 Q-1 ACCEPT-MODIFIED: OPENING_IMPORT is a design candidate only (b03/candidate/e1_evidence_pairs.sql); B03 admission + RD-082 held-contract admission',
            q->>'intent_kind' USING ERRCODE='55000'; END IF;
    IF (q->>'intent_kind') NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','CASH_COUNT','STOCK_SHEET','EXPENSE','SALE_RETURN','BANK_RETURN','SUPPLIER_CASH','SUPPLIER_CREDIT') THEN
        RAISE EXCEPTION 'evidence_intent_kind_unknown' USING ERRCODE='23514'; END IF;
    IF (q->>'intent_kind') = 'OPENING_IMPORT' AND (q->>'target_key') <> 'opening_batch' THEN
        RAISE EXCEPTION 'evidence_intent_opening_target_invalid' USING ERRCODE='23514'; END IF;
    -- 124: GOODS_RECEIPT alone names the goods receipt
    IF (q->>'intent_kind') = 'GOODS_RECEIPT' AND (q->>'target_key') <> 'goods_receipt' THEN
        RAISE EXCEPTION 'evidence_intent_goods_receipt_target_invalid' USING ERRCODE='23514'; END IF;
    -- 147: BANK_PAYMENT alone names the bank payment
    IF (q->>'intent_kind') = 'BANK_PAYMENT' AND (q->>'target_key') <> 'bank_payment' THEN
        RAISE EXCEPTION 'evidence_intent_bank_payment_target_invalid' USING ERRCODE='23514'; END IF;
    -- 152: CASH_COUNT alone names the cash count
    IF (q->>'intent_kind') = 'CASH_COUNT' AND (q->>'target_key') <> 'cash_count' THEN
        RAISE EXCEPTION 'evidence_intent_cash_count_target_invalid' USING ERRCODE='23514'; END IF;
    -- 158: STOCK_SHEET alone names a stock sheet
    IF (q->>'intent_kind') = 'STOCK_SHEET' AND (q->>'target_key') <> 'stock_sheet' THEN
        RAISE EXCEPTION 'evidence_intent_stock_sheet_target_invalid' USING ERRCODE='23514'; END IF;
    -- 167: EXPENSE alone names the operating expense
    IF (q->>'intent_kind') = 'EXPENSE' AND (q->>'target_key') <> 'operating_expense' THEN
        RAISE EXCEPTION 'evidence_intent_expense_target_invalid' USING ERRCODE='23514'; END IF;
    -- 211: BANK_RETURN alone names money that came back into a bank account
    IF (q->>'intent_kind') = 'BANK_RETURN' AND (q->>'target_key') <> 'bank_return' THEN
        RAISE EXCEPTION 'evidence_intent_bank_return_target_invalid' USING ERRCODE='23514'; END IF;
    -- 257: SUPPLIER_CASH alone names a supplier paid out of a drawer
    IF (q->>'intent_kind') = 'SUPPLIER_CASH' AND (q->>'target_key') <> 'supplier_cash_payment' THEN
        RAISE EXCEPTION 'evidence_intent_supplier_cash_target_invalid' USING ERRCODE='23514'; END IF;
    -- 269: SUPPLIER_CREDIT alone names a supplier's credit note
    IF (q->>'intent_kind') = 'SUPPLIER_CREDIT' AND (q->>'target_key') <> 'supplier_credit' THEN
        RAISE EXCEPTION 'evidence_intent_supplier_credit_target_invalid' USING ERRCODE='23514'; END IF;
    -- 187: SALE_RETURN alone names a return of goods by a customer
    IF (q->>'intent_kind') = 'SALE_RETURN' AND (q->>'target_key') <> 'sale_return' THEN
        RAISE EXCEPTION 'evidence_intent_sale_return_target_invalid' USING ERRCODE='23514'; END IF;
    -- every RULE_DEFINITION target except the two 053 families and the B04 S1 chart family (account_definition_ref, 067) goes through the
    -- single admission point (pol.typed_definition_admission)
    IF (q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') NOT IN ('APPROVAL','method_version_ref','account_definition_ref')
       AND pol.typed_definition_admission(q->>'target_key') IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: OpenEvidenceIntent RULE_DEFINITION target %; %; MC04 combined ruling 2026-12-11 s5.2 (B03-PRE-B04-E2-TR)',
            q->>'target_key', pol.typed_definition_admission(q->>'target_key') USING ERRCODE='55000'; END IF;
    -- CAPABILITY_BLUEPRINT, method_version_ref, the four HW1 families and (105) OPENING_IMPORT are consumed only inside a live synthetic
    -- isolation context (053 B-2, 065 HW1, 106 StageOpening r1); outside it an intent would be a dead end (MC04 1yIAjyfw A5), so it is HELD
    -- before authority, like its consumer.
    IF ((q->>'intent_kind') IN ('CAPABILITY_BLUEPRINT','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','CASH_COUNT','STOCK_SHEET','EXPENSE','SALE_RETURN','BANK_RETURN','SUPPLIER_CASH','SUPPLIER_CREDIT') OR ((q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') <> 'APPROVAL'))
       AND sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: OpenEvidenceIntent % / % has no admitted consumer outside a live synthetic isolation context (B-2); re-entry: the consumer''s own non-synthetic admission',
            q->>'intent_kind', q->>'target_key' USING ERRCODE='55000'; END IF;
    h := ops.flat_evidence_hash(q);
    -- 3. authority at the intent scope, context, admission
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'OpenEvidenceIntent');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('OpenEvidenceIntent');
    -- 4. key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'OpenEvidenceIntent',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pi FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.source_receipt_id=prior.id;
        RETURN QUERY SELECT pi.id, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.evidence_intent' AND r.subject_id=pi.id
               AND r.action_key='OpenEvidenceIntent'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 5. domain: one intent per (tenant, scope, kind, key); a live expiry; an OPENING_IMPORT intent sits at a current ENTITY scope (its
    --    legal entity is the opening batch's entity, 106)
    IF (q->>'intent_kind') = 'OPENING_IMPORT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY') THEN
        RAISE EXCEPTION 'evidence_intent_opening_scope_not_entity' USING ERRCODE='23514'; END IF;
    -- 124: a goods receipt is recorded where the goods arrive, at a current SITE scope
    IF (q->>'intent_kind') = 'GOODS_RECEIPT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_goods_receipt_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 147: a bank payment belongs to the legal entity that holds the account, at a current ENTITY scope
    IF (q->>'intent_kind') = 'BANK_PAYMENT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY') THEN
        RAISE EXCEPTION 'evidence_intent_bank_payment_scope_not_entity' USING ERRCODE='23514'; END IF;
    -- 152: a drawer is counted where it stands, at a current SITE scope
    IF (q->>'intent_kind') = 'CASH_COUNT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_cash_count_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 158: a stock sheet is written where the stock is, at a current SITE scope
    IF (q->>'intent_kind') = 'STOCK_SHEET'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_stock_sheet_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 167: an expense belongs to a shop, at a current SITE scope
    IF (q->>'intent_kind') = 'EXPENSE'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_expense_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 211: a bank account belongs to one legal entity, at a current ENTITY scope
    IF (q->>'intent_kind') = 'BANK_RETURN'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY') THEN
        RAISE EXCEPTION 'evidence_intent_bank_return_scope_not_entity' USING ERRCODE='23514'; END IF;
    -- 257: a supplier is paid out of a drawer of one shop, at a current SITE scope
    IF (q->>'intent_kind') = 'SUPPLIER_CASH'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_supplier_cash_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 269: a supplier's credit note belongs to the legal entity that owes the bill, at a current ENTITY scope
    IF (q->>'intent_kind') = 'SUPPLIER_CREDIT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY') THEN
        RAISE EXCEPTION 'evidence_intent_supplier_credit_scope_not_entity' USING ERRCODE='23514'; END IF;
    -- 187: goods come back where they were sold, at a current SITE scope
    IF (q->>'intent_kind') = 'SALE_RETURN'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_sale_return_scope_not_site' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent:'||p_tenant::text||':'||sc::text||':'||(q->>'intent_kind')||':'||(q->>'intent_key'), 0));
    IF EXISTS (SELECT FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.scope_id=sc AND i.intent_kind=q->>'intent_kind'
               AND i.intent_key=q->>'intent_key') THEN
        RAISE EXCEPTION 'evidence_intent_key_exists' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    IF ex <= at THEN RAISE EXCEPTION 'evidence_intent_expiry_not_future' USING ERRCODE='23514'; END IF;
    res := jsonb_build_object('intent_id', iid);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.evidence_intent',iid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'OpenEvidenceIntent',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.11-part02-e10-design-candidate',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_intent (id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,
        source_receipt_id,occurrence_id,origin_actor_id,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at,recorded_at,source_payload,source_result)
      VALUES (iid,p_tenant,sc,q->>'intent_kind',q->>'intent_key',q->>'target_key',q->>'version_key',q->>'target_digest',ex,
        rcp,occ,w.actor_id,'ops.evidence_intent',iid::text,at,at,at,q,
        (SELECT c.native_evidence_result FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.id=rcp));
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'OpenEvidenceIntent', 'ops.evidence_intent', iid, h::char(64));
    RETURN QUERY SELECT iid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- C/299 RegisterEvidenceArtifact: the 211 body + SUPPLIER_CREDIT_NOTE
CREATE OR REPLACE FUNCTION api.register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; ps jsonb; opening boolean; note boolean; bank boolean; cash boolean; sheet boolean; spent boolean; slip boolean; ret boolean; /* 257 */ handed boolean; cred boolean; pk text; psk text;
        ik text; act text; v text;
        sc uuid; aid uuid; b bytea; cap timestamptz; it ops.evidence_intent; w record; prior ops.command_receipt; src jsonb; h text; res jsonb;
        at timestamptz; s bigint; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); prov uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL
          AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'kind') COLLATE "C" ~ '^[A-Z_]{1,64}$' AND (q->>'subject_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND (q->>'subject_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'expected_content_hash') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_artifact_request_invalid' USING ERRCODE='23514'; END IF;
    IF (q->>'kind', q->>'subject_kind') IN (('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / % is a 0.24r original pair; no native producer is admitted in B02 or B03 (only synthetic fixtures write it); re-entry MC04 19:53 Q-1: one native writer per admitted pair, in its own slice with its K-3 handover',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    -- 105: the RD-082 opening pair joins the RULE_DEFINITION pair; 136: the goods receipt note joins them; 147: the bank payment advice too; 152: the cash count sheet; 158: the stock sheet; 167: the expense voucher; 187: the return slip; 211: the bank's document of money that came back; 257: the voucher of a supplier paid in cash; 269: a supplier's credit note; PARTY_CONSENT_EVIDENCE / PARTY and every other subject keep this hold
    IF (q->>'kind', q->>'subject_kind') NOT IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),
                                               ('GOODS_RECEIPT_NOTE','GOODS_RECEIPT_INTENT'),('BANK_PAYMENT_ADVICE','BANK_PAYMENT_INTENT'),('CASH_COUNT_SHEET','CASH_COUNT_INTENT'),
                                               ('STOCK_SHEET','STOCK_SHEET_INTENT'),
                                               ('EXPENSE_VOUCHER','EXPENSE_INTENT'),('SALE_RETURN_SLIP','SALE_RETURN_INTENT'),('BANK_RETURN_ADVICE','BANK_RETURN_INTENT'),('SUPPLIER_CASH_VOUCHER','SUPPLIER_CASH_INTENT'),
                                               ('SUPPLIER_CREDIT_NOTE','SUPPLIER_CREDIT_INTENT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / %; re-entry MC04 19:53 Q-1(c): RD-082 held-contract admission listing only OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and PARTY_CONSENT_EVIDENCE / PARTY on the versioned 0.24r addendum; every other subject 55000 before writes',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    opening := q->>'kind' = 'OPENING_SOURCE_DOCUMENT'; note := q->>'kind' = 'GOODS_RECEIPT_NOTE'; bank := q->>'kind' = 'BANK_PAYMENT_ADVICE'; cash := q->>'kind' = 'CASH_COUNT_SHEET';
    sheet := q->>'kind' = 'STOCK_SHEET';
    spent := q->>'kind' = 'EXPENSE_VOUCHER'; slip := q->>'kind' = 'SALE_RETURN_SLIP'; ret := q->>'kind' = 'BANK_RETURN_ADVICE'; cred := q->>'kind' = 'SUPPLIER_CREDIT_NOTE'; handed := q->>'kind' = 'SUPPLIER_CASH_VOUCHER';   -- 231
    ps := CASE WHEN opening THEN ops.opening_source_schema() WHEN note THEN ops.goods_receipt_note_schema() WHEN bank THEN ops.bank_payment_advice_schema() WHEN cash THEN ops.cash_count_sheet_schema() WHEN sheet THEN ops.stock_sheet_schema() WHEN spent THEN ops.expense_voucher_schema() WHEN slip THEN ops.sale_return_slip_schema() WHEN ret THEN ops.bank_return_advice_schema() WHEN handed THEN ops.supplier_cash_voucher_schema() WHEN cred THEN ops.supplier_credit_note_schema() ELSE ops.rule_definition_pair_schema() END;
    pk := ps->>'kind'; psk := ps->>'subject_kind'; act := ps->>'authority_action';
    ik := CASE WHEN opening THEN 'OPENING_IMPORT' WHEN note THEN 'GOODS_RECEIPT' WHEN bank THEN 'BANK_PAYMENT' WHEN cash THEN 'CASH_COUNT' WHEN sheet THEN 'STOCK_SHEET' WHEN spent THEN 'EXPENSE' WHEN slip THEN 'SALE_RETURN' WHEN ret THEN 'BANK_RETURN' WHEN handed THEN 'SUPPLIER_CASH' WHEN cred THEN 'SUPPLIER_CREDIT' ELSE 'RULE_DEFINITION' END;
    -- HW4 / 105: 1. structure: exactly the eight flat strings and content_base64
    ok := (SELECT count(*) FROM jsonb_object_keys(q)) = 9
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE e.key NOT IN ('scope_id','kind','subject_kind','subject_id','quarantined_object_ref',
                          'expected_content_hash','captured_at','source_description','content_base64') OR jsonb_typeof(e.value) <> 'string')
          AND char_length(q->>'source_description') BETWEEN 1 AND 4000
          AND (q->>'quarantined_object_ref') COLLATE "C" ~ ('^'||p_tenant::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
    IF ok THEN
        BEGIN
            cap := (q->>'captured_at')::timestamptz; b := decode(q->>'content_base64', 'base64');
            ok := isfinite(cap) AND ops.evidence_time_matches(q->>'captured_at', cap) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_artifact_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; aid := split_part(q->>'quarantined_object_ref', '/', 2)::uuid;
    -- 2. hold before authority: synthetic only
    IF sas.live_synthetic_marker() IS NULL THEN
        IF spent THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact EXPENSE_VOUCHER / EXPENSE_INTENT (c10.expense-voucher.synthetic.r1) is synthetic-only (K-139); a real voucher stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF opening THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT (c21.opening-source.synthetic.r1) is synthetic-only; a real opening source document stays HELD (RD-082 opening pair admitted synthetic-only, Control CORE10_Q_BATON_CONTROL_3 C3-08 D1)'
                USING ERRCODE='55000'; END IF;
        IF note THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact GOODS_RECEIPT_NOTE / GOODS_RECEIPT_INTENT (c25.goods-receipt-note.synthetic.r1) is synthetic-only (K-149 (3)); a real delivery note stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF bank THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact BANK_PAYMENT_ADVICE / BANK_PAYMENT_INTENT (c261.bank-payment-advice.synthetic.r1) is synthetic-only (K-145 (6)); a real bank document stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF cash THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact CASH_COUNT_SHEET / CASH_COUNT_INTENT (c201.cash-count-sheet.synthetic.r1) is synthetic-only (K-146 (2)); a real count sheet stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF sheet THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact STOCK_SHEET / STOCK_SHEET_INTENT (e5.stock-sheet.synthetic.r1) is synthetic-only (K-152 (3)); a real stock sheet stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF ret THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact BANK_RETURN_ADVICE / BANK_RETURN_INTENT (k185.bank-return-advice.synthetic.r1) is synthetic-only; a real bank document stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF handed THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact SUPPLIER_CASH_VOUCHER / SUPPLIER_CASH_INTENT (k212.supplier-cash-voucher.synthetic.r1) is synthetic-only; a real voucher stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF cred THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact SUPPLIER_CREDIT_NOTE / SUPPLIER_CREDIT_INTENT (c298.supplier-credit-note.synthetic.r1) is synthetic-only; a real credit note stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF slip THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact SALE_RETURN_SLIP / SALE_RETURN_INTENT (c268.sale-return-slip.synthetic.r1) is synthetic-only; a real return slip stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact RULE_DEFINITION_DOCUMENT / RULE_DEFINITION_INTENT (mc04.rule-definition-pair.synthetic.r1) is synthetic-only; real evidence bytes are OA-R5'
            USING ERRCODE='55000'; END IF;
    -- 3. content: size, media, digest (no caller-generated review or evidence id); the opening pair: the r1 format (Q4)
    IF octet_length(b) NOT BETWEEN 1 AND (ps->>'max_bytes')::int THEN RAISE EXCEPTION 'evidence_artifact_size_invalid' USING ERRCODE='23514'; END IF;
    IF encode(sha256(b), 'hex') <> q->>'expected_content_hash' THEN RAISE EXCEPTION 'evidence_artifact_content_mismatch' USING ERRCODE='23514'; END IF;
    IF opening THEN
        v := ops.opening_source_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'opening_source_document_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF note THEN
        v := ops.goods_receipt_note_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'goods_receipt_note_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF bank THEN
        v := ops.bank_payment_advice_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'bank_payment_advice_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF cash THEN
        v := ops.cash_count_sheet_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'cash_count_sheet_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF sheet THEN
        v := ops.stock_sheet_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'stock_sheet_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF spent THEN
        v := ops.expense_voucher_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'expense_voucher_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF slip THEN
        v := ops.sale_return_slip_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'sale_return_slip_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF ret THEN
        v := ops.bank_return_advice_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'bank_return_advice_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF handed THEN
        v := ops.supplier_cash_voucher_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'supplier_cash_voucher_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF cred THEN
        v := ops.supplier_credit_note_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'supplier_credit_note_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSE
        BEGIN ok := jsonb_typeof(convert_from(b, 'UTF8')::jsonb) = 'object'; EXCEPTION WHEN OTHERS THEN ok := false; END;
        IF NOT ok THEN RAISE EXCEPTION 'evidence_artifact_media_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    -- 4. authority at the scope (successor key per pair; the K-1 RegisterEvidenceArtifact row stays HELD), context, admission
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, act);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission(act);
    src := jsonb_build_object('scope_id',sc,'kind',pk,'subject_kind',psk,'subject_id',q->>'subject_id',
        'quarantined_object_ref',q->>'quarantined_object_ref','expected_content_hash',q->>'expected_content_hash','captured_at',q->>'captured_at',
        'source_description',q->>'source_description');
    h := ops.flat_evidence_hash(src);
    -- 5. key lock and replay (same actor, same payload)
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_artifact.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterEvidenceArtifact',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'artifact_id')::uuid, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.evidence_artifact'
               AND r.subject_id=(prior.result_projection->>'artifact_id')::uuid AND r.action_key='RegisterEvidenceArtifact'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 6. the intent: same tenant and scope, the pair's intent kind, live, digest bound, (RULE_DEFINITION) family admitted, not yet consumed
    --    (one artifact per intent)
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.consume:'||p_tenant::text||':'||(q->>'subject_id'), 0));
    SELECT * INTO it FROM ops.evidence_intent i WHERE (i.tenant_id,i.id,i.scope_id)=(p_tenant,(q->>'subject_id')::uuid,sc) AND i.intent_kind=ik;
    IF NOT FOUND THEN RAISE EXCEPTION 'evidence_intent_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    IF it.expires_at <= at THEN RAISE EXCEPTION 'evidence_intent_expired' USING ERRCODE='23514'; END IF;
    IF it.target_digest <> q->>'expected_content_hash' THEN RAISE EXCEPTION 'evidence_intent_digest_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT opening AND NOT note AND NOT bank AND NOT cash AND NOT sheet AND NOT spent AND NOT slip AND NOT ret AND NOT handed AND NOT cred AND it.target_key <> 'method_version_ref' AND (it.target_key = 'APPROVAL' OR pol.typed_definition_admission(it.target_key) IS NOT NULL) THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: RegisterEvidenceArtifact for target %; %', it.target_key,
            coalesce(pol.typed_definition_admission(it.target_key), 'the 053 chain keeps its own evidence') USING ERRCODE='55000'; END IF;
    IF NOT opening AND it.target_key = 'method_version_ref' THEN   -- K-160 (1): exactly the document its version calls for
        v := pol.method_document_violation(b, it.version_key);
        IF v = 'HELD' THEN
            RAISE EXCEPTION 'HELD: VALUATION_METHOD_HELD: only MOVING_AVERAGE is admitted as the stock valuation method; re-entry Q-077 (another method with its reviewed engine)' USING ERRCODE='55000'; END IF;
        IF v IS NOT NULL THEN RAISE EXCEPTION 'method_definition_parameters_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    IF EXISTS (SELECT FROM ops.artifact_provenance p WHERE p.tenant_id=p_tenant AND p.subject_ref=it.id) THEN
        RAISE EXCEPTION 'evidence_intent_already_consumed' USING ERRCODE='23505'; END IF;
    IF cap > at OR cap < it.recorded_at - interval '1 day' THEN RAISE EXCEPTION 'evidence_artifact_capture_time_invalid' USING ERRCODE='23514'; END IF;
    -- 7. write: occurrence, receipt (0.24r wire), artifact, provenance, typed subject, audit
    res := jsonb_build_object('artifact_id', aid, 'content_hash', q->>'expected_content_hash', 'status', 'QUARANTINED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.evidence_artifact',aid::text,h,w.actor_id,cap,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterEvidenceArtifact',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.24r-evidence-pair-design',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_artifact (id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES (aid,p_tenant,1,at,at,q->>'quarantined_object_ref',q->>'expected_content_hash','application/json',cap,'QUARANTINED',b);
    INSERT INTO ops.artifact_provenance (id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES (prov,p_tenant,aid,sc,rcp,pk,psk,it.id,q->>'expected_content_hash','QUARANTINED',src);
    IF opening THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,opening_import_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF note THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,goods_receipt_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF bank THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,bank_payment_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF cash THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,cash_count_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF sheet THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,stock_sheet_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF spent THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,expense_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF slip THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,sale_return_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF ret THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,bank_return_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF handed THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,supplier_cash_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF cred THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,supplier_credit_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSE
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,rule_definition_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterEvidenceArtifact', 'ops.evidence_artifact', aid, h::char(64));
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 3. C-298: the request and the plan (private; they write nothing)
-- Every fault of the request is 23514 recognize_supplier_credit_note_request_invalid; DETAIL names the first field.
CREATE FUNCTION api._supplier_credit_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSE
        SELECT k INTO bad FROM jsonb_object_keys(q) k WHERE k NOT IN ('supplier_return_id','original_supplier_document_id','supplier_credit_number','currency','amount','tax_amount','credit_lines','actual_at','evidence_id',
                                                                     'basis_kind','other_credit_notes') ORDER BY k COLLATE "C" LIMIT 1;
        bad := coalesce(bad, api._w3_field_fault(q, 'supplier_return_id', 'uuid'), api._w3_field_fault(q, 'original_supplier_document_id', 'uuid'), api._supplier_credit_fact_fault(q), api._w3_field_fault(q, 'evidence_id', 'uuid'),
                        CASE WHEN q ? 'tax_amount' THEN api._w4_field_fault(q, 'tax_amount', 'count') END);
        IF bad IS NULL AND (jsonb_typeof(q->'basis_kind') IS DISTINCT FROM 'string' OR q->>'basis_kind' NOT IN ('INVOICE','NONINVOICE')) THEN bad := 'basis_kind'; END IF;
        IF bad IS NULL AND q ? 'other_credit_notes' THEN
            IF jsonb_typeof(q->'other_credit_notes') <> 'array' OR jsonb_array_length(q->'other_credit_notes') NOT BETWEEN 1 AND 100 THEN bad := 'other_credit_notes';
            ELSIF EXISTS (SELECT FROM jsonb_array_elements(q->'other_credit_notes') x WHERE NOT coalesce(ops._s4_uuid(x), false)) THEN bad := 'other_credit_notes'; END IF;
        END IF;
        IF bad IS NULL AND (jsonb_typeof(q->'credit_lines') IS DISTINCT FROM 'array' OR jsonb_array_length(q->'credit_lines') NOT BETWEEN 1 AND 1000) THEN bad := 'credit_lines'; END IF;
        IF bad IS NULL THEN
            SELECT format('credit_lines[%s]', o) INTO bad FROM jsonb_array_elements(q->'credit_lines') WITH ORDINALITY t(l, o)
             WHERE CASE WHEN jsonb_typeof(l) <> 'object' THEN true
                        ELSE NOT coalesce(NOT EXISTS (SELECT FROM jsonb_object_keys(l) k WHERE k NOT IN ('return_line_id','original_invoice_line_id','qty')) AND ops._s4_uuid(l->'return_line_id')
                              AND (NOT l ? 'original_invoice_line_id' OR ops._s4_uuid(l->'original_invoice_line_id'))
                              AND jsonb_typeof(l->'qty') = 'string' AND (l->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$' AND (l->>'qty') COLLATE "C" ~ '[1-9]', false) END
             ORDER BY o LIMIT 1; END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'recognize_supplier_credit_note_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    IF q->>'basis_kind' = 'NONINVOICE' THEN
        RAISE EXCEPTION 'HELD: SUPPLIER_CREDIT_WITHOUT_BILL_HELD: only a credit note for goods that were billed is booked; re-entry the card of a credit without a bill (RegisterNonInvoiceSupplierCreditBasis)' USING ERRCODE='55000'; END IF;
    IF (q->>'tax_amount')::numeric > 0 THEN
        RAISE EXCEPTION 'HELD: SUPPLIER_CREDIT_TAX_HELD: a tax amount needs the input tax account and the tax rule version, as on the bill (K-144); re-entry the tax posting rule (B07)' USING ERRCODE='55000'; END IF;
    RETURN jsonb_strip_nulls(jsonb_build_object('supplier_return_id', lower(q->>'supplier_return_id'), 'original_supplier_document_id', lower(q->>'original_supplier_document_id'), 'supplier_credit_number', q->>'supplier_credit_number',
        'currency', q->>'currency', 'amount', trim_scale((q->>'amount')::numeric)::text, 'actual_at', api._w4_instant((q->>'actual_at')::timestamptz), 'evidence_id', lower(q->>'evidence_id'), 'basis_kind', 'INVOICE',
        'other_credit_notes', (SELECT jsonb_agg(DISTINCT lower(x)) FROM jsonb_array_elements_text(q->'other_credit_notes') x),
        'credit_lines', (SELECT jsonb_agg(jsonb_build_object('return_line_id', lower(l->>'return_line_id'), 'original_invoice_line_id', lower(l->>'original_invoice_line_id'), 'qty', trim_scale((l->>'qty')::numeric)::text) ORDER BY o)
                           FROM jsonb_array_elements(q->'credit_lines') WITH ORDINALITY t(l, o))));
END $$;

-- What another person approves and what is written. p_q: the canonical request. Takes the locks of the header, under which what it says stays true until the end of the transaction.
-- Refusals, in this order: 23503 supplier_credit_return_unknown, supplier_credit_bill_unknown; 23514 supplier_credit_bill_mismatch; 55000 HELD: SUPPLIER_CREDIT_FX_HELD; 23503 supplier_credit_evidence_unknown;
--   23514 supplier_credit_evidence_mismatch (DETAIL the facts that differ), supplier_credit_date_invalid; 23505 supplier_credit_duplicate; 23514 supplier_credit_confirmation_mismatch; 55000 HELD:
--   SUPPLIER_CREDIT_NUMBER_SIMILAR_HELD (DETAIL the credit notes it resembles); per line in the order of the request: 23503 supplier_credit_line_unknown; 23514 supplier_credit_return_reversed,
--   supplier_credit_line_not_billed, supplier_credit_bill_line_required, supplier_credit_line_repeated, supplier_credit_qty_inexact, supplier_credit_over_returned (HINT what is left); 55000 HELD:
--   SUPPLIER_CREDIT_ZERO_VALUE_HELD; then 55000 HELD: SUPPLIER_CREDIT_AMOUNT_HELD (DETAIL the amount that fits), and HELD: ACCOUNT_ROLE_* when the rest needs SUPPLIER_ADVANCE.
CREATE FUNCTION api._supplier_credit_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); r record; b record; l record; x record; doc jsonb; paper_by uuid; k text; known uuid[]; lines jsonb := '[]'::jsonb; content jsonb; item record; pos jsonb;
        bl uuid; nb int; q numeric; v numeric; room numeric; done_q numeric; done_v numeric; done_line numeric; done_bill numeric; billed numeric; on_bill numeric; total numeric := 0; rest numeric; part numeric;
        place record; grni uuid; adv uuid; adv_no text; amt numeric := (p_q->>'amount')::numeric; at timestamptz := (p_q->>'actual_at')::timestamptz;
        E12 constant numeric := 1000000000000; E8 constant numeric := 100000000;
BEGIN
    PERFORM api._aud_context(p_tenant);
    SELECT z.id, z.receipt_id, re.occurrence_id, o.entity_id, o.supplier_id, y.actor_id AS recorded_by INTO r
      FROM pur.supplier_return z JOIN pur.receipt_evidence re ON re.tenant_id = z.tenant_id AND re.id = z.receipt_id JOIN pur.purchase_order o ON o.tenant_id = re.tenant_id AND o.id = re.po_id
      JOIN ops.occurrence y ON y.tenant_id = z.tenant_id AND y.id = z.occurrence_id WHERE z.tenant_id = p_tenant AND z.id = (p_q->>'supplier_return_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_credit_return_unknown' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_post:' || p_tenant::text || ':' || r.occurrence_id::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.supplier_credit:key:' || p_tenant::text || ':' || r.entity_id::text || ':' || r.supplier_id::text || ':' || api._invoice_number_loose_key(p_q->>'supplier_credit_number'), 0));
    SELECT m.id, m.supplier_id, m.entity_id, m.currency, m.invoice_date, m.occurrence_id INTO b FROM pur.invoice_match m
     WHERE m.tenant_id = p_tenant AND m.id = (p_q->>'original_supplier_document_id')::uuid AND m.state = 'MATCHED';
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_credit_bill_unknown' USING ERRCODE='23503'; END IF;
    IF b.supplier_id <> r.supplier_id OR b.entity_id <> r.entity_id THEN RAISE EXCEPTION 'supplier_credit_bill_mismatch' USING ERRCODE='23514'; END IF;
    IF b.currency <> p_q->>'currency' THEN
        RAISE EXCEPTION 'HELD: SUPPLIER_CREDIT_FX_HELD: a credit note in another currency than its bill needs the rate source; re-entry the FX rate rule' USING ERRCODE='55000'; END IF;
    -- the paper: registered at this legal entity, and it says what the request says
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb, p.origin_actor_id INTO doc, paper_by FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
      JOIN iam.scope_registry s ON s.tenant_id = p.tenant_id AND s.id = p.scope_id AND s.scope_kind = 'ENTITY' AND s.entity_id = r.entity_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = (p_q->>'evidence_id')::uuid AND p.kind = 'SUPPLIER_CREDIT_NOTE';
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_credit_evidence_unknown' USING ERRCODE='23503'; END IF;
    k := concat_ws(',', CASE WHEN (doc->>'actual_at')::timestamptz <> at THEN 'actual_at' END, CASE WHEN (doc->>'amount')::numeric <> amt THEN 'amount' END, CASE WHEN doc->>'currency' <> p_q->>'currency' THEN 'currency' END,
                        CASE WHEN doc->>'supplier_credit_number' <> p_q->>'supplier_credit_number' THEN 'supplier_credit_number' END, CASE WHEN (doc->>'supplier_id')::uuid <> r.supplier_id THEN 'supplier_id' END);
    IF k <> '' THEN RAISE EXCEPTION 'supplier_credit_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
    IF at > clock_timestamp() OR (at AT TIME ZONE 'UTC')::date < b.invoice_date - 1 THEN RAISE EXCEPTION 'supplier_credit_date_invalid' USING ERRCODE='23514'; END IF;
    -- its number (K-151)
    IF EXISTS (SELECT FROM pur.supplier_credit_note c WHERE c.tenant_id = p_tenant AND c.entity_id = r.entity_id AND c.supplier_id = r.supplier_id
                 AND api._invoice_number_key(c.supplier_credit_number) = api._invoice_number_key(p_q->>'supplier_credit_number')) THEN
        RAISE EXCEPTION 'supplier_credit_duplicate' USING ERRCODE='23505'; END IF;
    SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}') INTO known FROM pur.supplier_credit_note c WHERE c.tenant_id = p_tenant AND c.entity_id = r.entity_id AND c.supplier_id = r.supplier_id
       AND api._invoice_number_loose_key(c.supplier_credit_number) = api._invoice_number_loose_key(p_q->>'supplier_credit_number');
    IF EXISTS (SELECT FROM jsonb_array_elements_text(p_q->'other_credit_notes') z WHERE z::uuid <> ALL (known)) THEN RAISE EXCEPTION 'supplier_credit_confirmation_mismatch' USING ERRCODE='23514'; END IF;
    SELECT string_agg(z::text, ', ' ORDER BY z) INTO k FROM unnest(known) z WHERE NOT coalesce(p_q->'other_credit_notes' ? z::text, false);
    IF k IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: SUPPLIER_CREDIT_NUMBER_SIMILAR_HELD: this number resembles that of another credit note of this supplier; re-entry the same request that names it as another one (other_credit_notes), approved by another person'
            USING ERRCODE='55000', DETAIL=k; END IF;
    -- the lines
    FOR l IN SELECT o AS line_no, (z->>'return_line_id')::uuid AS line_id, (z->>'original_invoice_line_id')::uuid AS bill_line, (z->>'qty')::numeric AS qty
               FROM jsonb_array_elements(p_q->'credit_lines') WITH ORDINALITY t(z, o) ORDER BY o LOOP
        SELECT y.id, y.receipt_line_id, y.qty, y.base_qty, m.qty AS received, c.base_value AS worth, rl.line_no AS receipt_line_no, si.business_id, si.id AS site_id,
               EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = y.movement_ref) AS reversed INTO x
          FROM pur.supplier_return_line y JOIN pur.receipt_line rl ON rl.tenant_id = y.tenant_id AND rl.id = y.receipt_line_id JOIN org.location lo ON lo.tenant_id = rl.tenant_id AND lo.id = rl.location_id
          JOIN org.site si ON si.tenant_id = lo.tenant_id AND si.id = lo.site_id JOIN inv.movement m ON m.tenant_id = rl.tenant_id AND m.occurrence_id = r.occurrence_id AND m.movement_slot = 'pur.receipt_line:' || rl.line_no
          JOIN fin.cost_layer c ON c.tenant_id = m.tenant_id AND c.movement_id = m.id
         WHERE y.tenant_id = p_tenant AND y.return_id = r.id AND y.id = l.line_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'supplier_credit_line_unknown' USING ERRCODE='23503', DETAIL=l.line_id::text; END IF;
        IF x.reversed THEN RAISE EXCEPTION 'supplier_credit_return_reversed' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        -- the line of this bill that asked for these goods; named by the request only when there are several
        SELECT count(DISTINCT a.invoice_line_id), min(a.invoice_line_id::text)::uuid, sum(a.base_qty) INTO nb, bl, on_bill FROM pur.invoice_receipt_allocation a JOIN pur.invoice_match_line i ON i.tenant_id = a.tenant_id AND i.id = a.invoice_line_id
         WHERE a.tenant_id = p_tenant AND a.receipt_line_id = x.receipt_line_id AND i.parent_id = b.id AND (l.bill_line IS NULL OR i.id = l.bill_line);
        IF nb = 0 THEN RAISE EXCEPTION 'supplier_credit_line_not_billed' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        IF nb > 1 THEN RAISE EXCEPTION 'supplier_credit_bill_line_required' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        IF EXISTS (SELECT FROM jsonb_array_elements(lines) z WHERE z->>'return_line_id' = l.line_id::text AND z->>'original_invoice_line_id' = bl::text) THEN
            RAISE EXCEPTION 'supplier_credit_line_repeated' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        IF mod(l.qty * x.base_qty * E12, x.qty) <> 0 THEN RAISE EXCEPTION 'supplier_credit_qty_inexact' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        q := trim_scale(div(l.qty * x.base_qty * E12, x.qty) * 0.000000000001);
        -- what was credited before of this returned line, of this delivery line and on this bill line, with the lines above
        SELECT coalesce(sum(z.base_qty), 0), coalesce(sum(z.net_amount), 0), coalesce(sum(z.base_qty) FILTER (WHERE z.return_line_id = x.id), 0), coalesce(sum(z.base_qty) FILTER (WHERE z.bill_line = bl), 0)
          INTO done_q, done_v, done_line, done_bill FROM (
            SELECT c.base_qty, c.net_amount, c.return_line_id, c.original_invoice_line_id AS bill_line FROM pur.supplier_credit_line c JOIN pur.supplier_return_line y ON y.tenant_id = c.tenant_id AND y.id = c.return_line_id
             WHERE c.tenant_id = p_tenant AND y.receipt_line_id = x.receipt_line_id
            UNION ALL SELECT (z->>'base_qty')::numeric, (z->>'net_amount')::numeric, (z->>'return_line_id')::uuid, (z->>'original_invoice_line_id')::uuid FROM jsonb_array_elements(lines) z WHERE z->>'receipt_line_id' = x.receipt_line_id::text) z;
        SELECT coalesce(sum(a.base_qty), 0) INTO billed FROM pur.invoice_receipt_allocation a WHERE a.tenant_id = p_tenant AND a.receipt_line_id = x.receipt_line_id;
        room := greatest(least(x.base_qty - done_line, billed + api._supplier_returned(p_tenant, x.receipt_line_id) - x.received - done_q, on_bill - done_bill), 0);
        IF q > room THEN RAISE EXCEPTION 'supplier_credit_over_returned' USING ERRCODE='23514', DETAIL=l.line_id::text, HINT=trim_scale(room)::text; END IF;
        v := trim_scale(div(2 * x.worth * (done_q + q) * E8 + x.received, 2 * x.received) * 0.00000001 - done_v);
        IF v <= 0 THEN RAISE EXCEPTION 'HELD: SUPPLIER_CREDIT_ZERO_VALUE_HELD: so little is credited that it is worth nothing at 8 places; re-entry a larger quantity' USING ERRCODE='55000', DETAIL=l.line_id::text; END IF;
        total := total + v;
        -- one return is of one shop (268), and one delivery credited one account
        SELECT x.business_id, x.site_id INTO place;
        grni := (SELECT z.account_id FROM fin.journal j JOIN fin.journal_line z ON z.tenant_id = j.tenant_id AND z.journal_id = j.id AND z.credit_base > 0
                  WHERE j.tenant_id = p_tenant AND j.entity_id = r.entity_id AND j.occurrence_id = r.occurrence_id AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'inv.movement:pur.receipt_line:' || x.receipt_line_no LIMIT 1);
        lines := lines || jsonb_build_object('line_no', l.line_no, 'return_line_id', x.id, 'original_invoice_line_id', bl, 'receipt_line_id', x.receipt_line_id, 'qty', trim_scale(l.qty)::text, 'base_qty', q::text, 'net_amount', v::text,
                     'credit_account_id', grni);
    END LOOP;
    IF total <> amt THEN
        RAISE EXCEPTION 'HELD: SUPPLIER_CREDIT_AMOUNT_HELD: the credit note says another amount than these goods cost on the bill; re-entry a credit note of the amount that fits, or the card that writes a difference off'
            USING ERRCODE='55000', DETAIL=trim_scale(total)::text; END IF;
    IF ceil(total * 1000000) * 0.000001 >= 1000000000000000000 THEN RAISE EXCEPTION 'supplier_credit_total_not_enforceable' USING ERRCODE='23514'; END IF;
    -- the account for a rest, before the bill is locked (248); that there is none matters only when there is a rest
    BEGIN adv := api._account_role_at(p_tenant, r.entity_id, place.business_id, 'SUPPLIER_ADVANCE', clock_timestamp());
    EXCEPTION WHEN object_not_in_prerequisite_state THEN adv_no := SQLERRM; END;
    PERFORM api._aud_context(p_tenant);
    -- the bill, where these goods were billed
    SELECT i.id INTO STRICT item FROM fin.journal j JOIN fin.journal_line z ON z.tenant_id = j.tenant_id AND z.journal_id = j.id AND z.credit_base > 0 AND z.business_id = place.business_id AND z.site_id = place.site_id
      JOIN fin.open_item i ON i.tenant_id = z.tenant_id AND i.journal_line_id = z.id WHERE j.tenant_id = p_tenant AND j.entity_id = r.entity_id AND j.occurrence_id = b.occurrence_id;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:' || p_tenant::text || ':' || item.id::text, 0));
    pos := api._open_item_position(p_tenant, item.id); rest := (pos->>'outstanding')::numeric; part := least(rest, total);
    IF part < total AND adv IS NULL THEN RAISE EXCEPTION '%', adv_no USING ERRCODE='55000'; END IF;
    content := jsonb_build_object('action', 'RecognizeSupplierCreditNote', 'contract', 'c298.recognize-supplier-credit-note.synthetic.r1', 'tenant_id', p_tenant, 'entity_id', r.entity_id, 'supplier_id', r.supplier_id,
        'supplier_return_id', r.id, 'original_supplier_document_id', b.id, 'supplier_credit_number', p_q->>'supplier_credit_number', 'actual_at', p_q->>'actual_at', 'evidence_id', p_q->>'evidence_id', 'currency', p_q->>'currency',
        'amount', p_q->>'amount', 'other_credit_notes', coalesce(p_q->'other_credit_notes', '[]'::jsonb), 'lines', lines);
    content := content || jsonb_build_object('business_id', place.business_id, 'site_id', place.site_id, 'bill_open_item_id', item.id, 'payable_account_id', pos->>'account_id', 'advance_account_id', adv,
        'bill_amount', trim_scale(part)::text, 'advance_amount', trim_scale(total - part)::text, 'bill_outstanding_after', trim_scale(rest - part)::text, 'recorded_by', r.recorded_by, 'paper_by', paper_by,
        'bills_entered_by', to_jsonb(api._bills_entered_by(p_tenant, ARRAY[item.id])), 'approval_amount', trim_scale(ceil(total * 1000000) * 0.000001)::text, 'effect_digest', api._payload_hash(content));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content;
END $$;

-- who approved this credit note; NULL when that is not known (as api._payment_approved_by, 168)
CREATE FUNCTION api._supplier_credit_approved_by(p_tenant uuid, p_credit uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT array_agg(d.reviewer_id) FROM pur.supplier_credit_note c JOIN pol.review_decision v ON v.tenant_id = c.tenant_id AND v.id = c.review_id
      JOIN pol.review_decision d ON d.tenant_id = v.tenant_id AND d.request_id = v.request_id AND d.decision = 'APPROVE' WHERE c.tenant_id = p_tenant AND c.id = p_credit
$$;

-- ---------------------------------------------------------------- 4. C-298 RecognizeSupplierCreditNote
-- Result: the credit note, command_receipt_id, audit_seq, replayed; the stored answer also says what took the bill down, what the supplier owes and the journals.
-- Refusals: 42501 unbound subject, no right, unknown return; 23514 recognize_supplier_credit_note_request_invalid; 55000 HELD: SYNTHETIC_CONTEXT_REQUIRED, HELD: tenant not ACTIVE; 23505
--   idempotency_key_reused_by_another_actor, idempotency_key_reused_with_different_payload; the plan's; C1E01 enforcement_held:APPROVAL_INVALID; 23514 payment_same_person.
CREATE FUNCTION api.recognize_supplier_credit_note(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; reqid uuid; e record;
        ent uuid; part numeric; over numeric; acct uuid; jid uuid; ajid uuid; adv jsonb; at timestamptz; res jsonb; s bigint;
        cid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'recognize_supplier_credit_note_request_invalid' USING ERRCODE='23514', DETAIL='idempotency_key'; END IF;
    q := api._supplier_credit_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecognizeSupplierCreditNote acts only inside a live synthetic isolation context (K-221); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecognizeSupplierCreditNote', 'tenant_id', p_tenant, 'request', q));
    -- authority at the legal entity of the return; an unknown return is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    SELECT api._entity_scope(p_tenant, o.entity_id) INTO sc FROM pur.supplier_return z JOIN pur.receipt_evidence re ON re.tenant_id = z.tenant_id AND re.id = z.receipt_id JOIN pur.purchase_order o ON o.tenant_id = re.tenant_id AND o.id = re.po_id
     WHERE z.tenant_id = p_tenant AND z.id = (q->>'supplier_return_id')::uuid;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RecognizeSupplierCreditNote');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecognizeSupplierCreditNote');
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.supplier_credit_note.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecognizeSupplierCreditNote', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'supplier_credit_note_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pur.supplier_credit_note'
               AND a.subject_id = (prior.result_projection->>'supplier_credit_note_id')::uuid AND a.action_key = 'RecognizeSupplierCreditNote'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._supplier_credit_plan(p_tenant, q);
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    reqid := api._payment_approval(p_tenant, root, 'RecognizeSupplierCreditNote', w.actor_id, plan->>'approval_amount', plan->>'currency', plan->>'effect_digest',
               ARRAY[(plan->>'recorded_by')::uuid, (plan->>'paper_by')::uuid] || ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(plan->'bills_entered_by') x));
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecognizeSupplierCreditNote', plan->>'approval_amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp(); ent := (plan->>'entity_id')::uuid; part := (plan->>'bill_amount')::numeric; over := (plan->>'advance_amount')::numeric; acct := (plan->'lines'->0->>'credit_account_id')::uuid;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.supplier_credit_note',cid::text,h,w.actor_id,at,at,'RECORDED');
    IF part > 0 THEN
        jid := api._post_native_journal(p_tenant, ent, occ, 'FIN_JOURNAL', 'pur.supplier_credit', e.policy_version_id, at,
                 api._w3_two_lines(plan->>'payable_account_id', acct::text, plan->>'business_id', plan->>'site_id', plan->>'bill_amount', plan->>'currency'), NULL);
        PERFORM api._aud_context(p_tenant);
    END IF;
    IF over > 0 THEN                                             -- more than is left of the bill: the supplier owes it
        ajid := api._post_native_journal(p_tenant, ent, occ, 'FIN_JOURNAL', 'pur.supplier_credit_advance', e.policy_version_id, at,
                  api._w3_two_lines(plan->>'advance_account_id', acct::text, plan->>'business_id', plan->>'site_id', plan->>'advance_amount', plan->>'currency'), NULL);
        PERFORM api._aud_context(p_tenant);
        PERFORM set_config('c10.w3_payment_writer', '1', true);
        adv := api._w3_advance_item(p_tenant, ent, (plan->>'supplier_id')::uuid, ajid, at, at);
        PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    END IF;
    INSERT INTO pur.supplier_credit_note (id,tenant_id,return_id,supplier_id,entity_id,original_supplier_document_ref,supplier_credit_number,currency,evidence_id,review_id,occurrence_id,journal_id,basis_kind,
        actual_at,posted_at,amount,bill_open_item_id,bill_amount,advance_amount,advance_open_item_id,advance_journal_id)
      VALUES (cid,p_tenant,(q->>'supplier_return_id')::uuid,(plan->>'supplier_id')::uuid,ent,(q->>'original_supplier_document_id')::uuid,q->>'supplier_credit_number',q->>'currency',(q->>'evidence_id')::uuid,
        (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = reqid AND d.decision = 'APPROVE' ORDER BY d.reviewed_at DESC, d.id LIMIT 1),occ,jid,'INVOICE',
        (q->>'actual_at')::timestamptz,at,(q->>'amount')::numeric,(plan->>'bill_open_item_id')::uuid,part,over,(adv->>'open_item_id')::uuid,ajid);
    INSERT INTO pur.supplier_credit_line (id,tenant_id,credit_id,return_line_id,line_no,qty,base_qty,net_amount,tax_amount,original_invoice_line_id)
      SELECT gen_random_uuid(),p_tenant,cid,l.return_line_id,l.line_no,l.qty,l.base_qty,l.net_amount,0,l.original_invoice_line_id
        FROM jsonb_to_recordset(plan->'lines') AS l(line_no bigint, return_line_id uuid, original_invoice_line_id uuid, qty numeric, base_qty numeric, net_amount numeric);
    IF part > 0 THEN
        PERFORM set_config('c10.w3_payment_writer', '1', true);
        INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,supplier_credit_id)
          VALUES (gen_random_uuid(),p_tenant,1,at,at,(plan->>'bill_open_item_id')::uuid,occ,'pur.supplier_credit',part,NULL,cid);
        PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    END IF;
    res := q || jsonb_build_object('supplier_credit_note_id', cid, 'supplier_id', plan->>'supplier_id', 'bill_open_item_id', plan->>'bill_open_item_id', 'bill_amount', plan->>'bill_amount',
             'bill_outstanding_after', plan->>'bill_outstanding_after', 'advance_amount', plan->>'advance_amount', 'advance_open_item_id', adv->'open_item_id', 'journal_ids', to_jsonb(array_remove(ARRAY[jid, ajid], NULL)),
             'posted_at', api._instant(at), 'effect_digest', plan->>'effect_digest', 'policy_version_id', e.policy_version_id, 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecognizeSupplierCreditNote',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c298.recognize-supplier-credit-note.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecognizeSupplierCreditNote', 'pur.supplier_credit_note', cid, h);
    RETURN QUERY SELECT cid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. C-202 with a credit note in place of a payment, and C-263, which takes no credit note back
CREATE OR REPLACE FUNCTION api._open_item_allocation_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; f record;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('open_item_id','tender_id','supplier_credit_id','amount','currency')) THEN bad := 'request: unknown key';
    ELSIF q ? 'supplier_credit_id' AND q ? 'tender_id' THEN bad := 'supplier_credit_id';                          -- 269: a payment or a credit note, never both
    ELSE
        FOR f IN SELECT * FROM (VALUES ('open_item_id','uuid'),(CASE WHEN q ? 'supplier_credit_id' THEN 'supplier_credit_id' ELSE 'tender_id' END,'uuid'),('amount','amount'),('currency','currency')) v(k, kind) LOOP
            bad := api._w3_field_fault(q, f.k, f.kind); EXIT WHEN bad IS NOT NULL;
        END LOOP;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'open_item_allocation_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN CASE WHEN q ? 'supplier_credit_id' THEN jsonb_build_object('supplier_credit_id', lower(q->>'supplier_credit_id')) ELSE jsonb_build_object('tender_id', lower(q->>'tender_id')) END
        || jsonb_build_object('open_item_id', lower(q->>'open_item_id'), 'amount', trim_scale((q->>'amount')::numeric)::text,
           'currency', q->>'currency');
END $$;

CREATE OR REPLACE FUNCTION api._advance_items(p_tenant uuid, p_tender uuid) RETURNS TABLE (open_item_id uuid, posted_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT i.id, j.posted_at FROM (SELECT t.occurrence_id AS o FROM pay.tender t WHERE t.tenant_id = p_tenant AND t.id = p_tender
                        UNION SELECT a.occurrence_id FROM fin.open_item_allocation a WHERE a.tenant_id = p_tenant AND a.tender_id = p_tender AND a.original_allocation_id IS NOT NULL) x
      JOIN fin.journal j ON j.tenant_id = p_tenant AND j.occurrence_id = x.o JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.journal_id = j.id AND l.debit_base > 0
      JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.journal_line_id = l.id
    UNION ALL                                                                        -- 269: what a supplier's credit note left over, named by the credit note
    SELECT c.advance_open_item_id, c.posted_at FROM pur.supplier_credit_note c WHERE c.tenant_id = p_tenant AND c.id = p_tender AND c.advance_open_item_id IS NOT NULL
     ORDER BY 2, 1
$$;

CREATE OR REPLACE FUNCTION api._advance_use_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); amt numeric := (p_q->>'amount')::numeric; tid uuid := coalesce(p_q->>'tender_id', p_q->>'supplier_credit_id')::uuid; bill jsonb; t record; id uuid; pos jsonb;
        lft numeric := amt; held uuid[]; there numeric := 0; take numeric; uses jsonb := '[]'::jsonb; root uuid; rep int := 0; dg text;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    -- the bill and every advance the tender has now, in id order (the key of 087). Only these are used: an advance that a reversal commits while this waits
    -- was not locked here, and serves the next request
    SELECT array_agg(x.i ORDER BY x.i::text COLLATE "C") INTO held FROM (SELECT a.open_item_id AS i FROM api._advance_items(p_tenant, tid) a UNION SELECT (p_q->>'open_item_id')::uuid) x;
    FOREACH id IN ARRAY held LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||id::text, 0));
    END LOOP;
    bill := api._open_item_position(p_tenant, (p_q->>'open_item_id')::uuid);
    IF bill IS NULL THEN RAISE EXCEPTION 'allocate_open_item_unknown' USING ERRCODE='23503'; END IF;
    IF bill->>'side' IS DISTINCT FROM 'PAYABLE' THEN
        RAISE EXCEPTION 'HELD: ALLOCATION_SIDE_HELD: only a supplier''s bill takes an advance in r1; re-entry the receivable producer (B05)' USING ERRCODE='55000'; END IF;
    -- a payment or a credit note of another legal entity is answered like one that does not exist
    IF p_q ? 'supplier_credit_id' THEN                                               -- 269
        SELECT x.id, x.supplier_id AS party_id, x.currency INTO t FROM pur.supplier_credit_note x WHERE x.tenant_id = p_tenant AND x.id = tid AND x.entity_id = (bill->>'entity_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'allocate_open_item_credit_unknown' USING ERRCODE='23503'; END IF;
    ELSE
    SELECT x.id, x.party_id, x.currency INTO t FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.id = tid
       AND EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.occurrence_id = x.occurrence_id AND j.entity_id = (bill->>'entity_id')::uuid);
    IF NOT FOUND THEN RAISE EXCEPTION 'allocate_open_item_tender_unknown' USING ERRCODE='23503'; END IF;
    END IF;
    IF t.party_id IS DISTINCT FROM (bill->>'party_id')::uuid THEN RAISE EXCEPTION 'allocate_open_item_party_mismatch' USING ERRCODE='23514'; END IF;
    IF p_q->>'currency' <> bill->>'currency' OR p_q->>'currency' <> t.currency THEN RAISE EXCEPTION 'allocate_open_item_currency_mismatch' USING ERRCODE='23514'; END IF;
    IF (p_q->>'amount') COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'allocate_open_item_amount_not_enforceable' USING ERRCODE='23514'; END IF;
    IF amt > (bill->>'outstanding')::numeric THEN RAISE EXCEPTION 'allocate_open_item_above_bill' USING ERRCODE='23514'; END IF;
    FOR id IN SELECT a.open_item_id FROM api._advance_items(p_tenant, tid) a WHERE a.open_item_id = ANY (held) ORDER BY a.posted_at, a.open_item_id LOOP
        pos := api._open_item_position(p_tenant, id);
        CONTINUE WHEN (pos->>'outstanding')::numeric = 0;
        IF pos->>'business_id' <> bill->>'business_id' OR pos->>'site_id' <> bill->>'site_id' THEN there := there + (pos->>'outstanding')::numeric; CONTINUE; END IF;
        take := least(lft, (pos->>'outstanding')::numeric);
        IF take > 0 THEN
            uses := uses || jsonb_build_object('advance_open_item_id', id, 'advance_account_id', pos->>'account_id', 'amount', trim_scale(take)::text);
            lft := lft - take; END IF;
    END LOOP;
    IF lft > 0 THEN
        IF there >= lft THEN
            RAISE EXCEPTION 'HELD: ADVANCE_OTHER_SHOP_HELD: the rest of this advance belongs to another shop than the bill; re-entry the transfer rule between shops (H-21.2 (a))'
                USING ERRCODE='55000'; END IF;
        RAISE EXCEPTION 'allocate_open_item_above_advance' USING ERRCODE='23514'; END IF;
    -- the same amount may be used again, and a digest is enforced once for ever (035): the digest also says which equal use this is (135)
    root := mdm._tenant_root(p_tenant);
    LOOP
        rep := rep + 1;
        dg := api._payload_hash(jsonb_build_object('action', 'AllocateOpenItem', 'contract', 'c202.allocate-open-item.synthetic.r1', 'tenant_id', p_tenant, 'request', p_q, 'equal_use_no', rep));
        EXIT WHEN NOT EXISTS (SELECT FROM pol.effect_enforcement x WHERE x.tenant_id = p_tenant AND x.scope_id = root AND x.action_key = 'AllocateOpenItem' AND x.effect_digest = dg);
    END LOOP;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('entity_id', bill->>'entity_id', 'amount', p_q->>'amount', 'currency', p_q->>'currency', 'payable_account_id', bill->>'account_id', 'business_id', bill->>'business_id',
        'site_id', bill->>'site_id', 'uses', uses, 'bill_outstanding_after', trim_scale((bill->>'outstanding')::numeric - amt)::text, 'equal_use_no', rep, 'effect_digest', dg);
END $$;

CREATE OR REPLACE FUNCTION api._post_advance_use(p_tenant uuid, p_occurrence uuid, p_policy_version uuid, p_at timestamptz, p_q jsonb, p_plan jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE u jsonb; out jsonb := '[]'::jsonb; jid uuid; flag0 text := current_setting('c10.w3_payment_writer', true);
BEGIN
    FOR u IN SELECT e FROM jsonb_array_elements(p_plan->'uses') WITH ORDINALITY x(e, o) ORDER BY o LOOP
        jid := api._post_native_journal(p_tenant, (p_plan->>'entity_id')::uuid, p_occurrence, 'FIN_JOURNAL', 'pay.advance_use:'||(u->>'advance_open_item_id'), p_policy_version, p_at,
                 api._w3_two_lines(p_plan->>'payable_account_id', u->>'advance_account_id', p_plan->>'business_id', p_plan->>'site_id', u->>'amount', p_plan->>'currency'), NULL);
        out := out || jsonb_build_object('allocation_id', gen_random_uuid(), 'advance_open_item_id', u->>'advance_open_item_id', 'amount', u->>'amount', 'journal_id', jid);
    END LOOP;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id,supplier_credit_id)
      SELECT CASE WHEN s.bill THEN (e->>'allocation_id')::uuid ELSE gen_random_uuid() END,p_tenant,1,p_at,p_at,
             CASE WHEN s.bill THEN (p_q->>'open_item_id')::uuid ELSE (e->>'advance_open_item_id')::uuid END,p_occurrence,
             CASE WHEN s.bill THEN 'pay.advance_use:' ELSE 'pay.advance_used:' END||(e->>'advance_open_item_id'),(e->>'amount')::numeric,NULL,(p_q->>'tender_id')::uuid,(p_q->>'supplier_credit_id')::uuid
        FROM jsonb_array_elements(out) e CROSS JOIN (VALUES (true),(false)) s(bill) ORDER BY 6;
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    RETURN out;
END $$;

CREATE OR REPLACE FUNCTION api.allocate_open_item(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (allocation_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sale boolean; q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; reqid uuid; e record; uses jsonb;
        at timestamptz; s bigint; res jsonb; aid uuid; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'allocate_open_item_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._open_item_allocation_request(p_request);                               -- 23514 open_item_allocation_request_invalid
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: AllocateOpenItem acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'AllocateOpenItem', 'tenant_id', p_tenant, 'request', q));
    -- authority at the legal entity of the bill; an unknown bill is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    -- a customer's bill: the customer's own advance pays it, and the right is asked at the shop of the sale (189)
    SELECT x.id INTO sc FROM com.customer_order o JOIN iam.scope_registry x ON x.tenant_id = p_tenant AND x.site_id = o.site_id AND x.scope_kind = 'SITE' AND x.valid_to IS NULL
     WHERE o.tenant_id = p_tenant AND o.open_item_id = (q->>'open_item_id')::uuid;
    sale := FOUND;
    IF NOT sale THEN SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = (q->>'open_item_id')::uuid; END IF;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'AllocateOpenItem');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('AllocateOpenItem');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item_allocation.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    IF sale AND q ? 'supplier_credit_id' THEN RAISE EXCEPTION 'allocate_open_item_credit_unknown' USING ERRCODE='23503'; END IF;       -- 269: a customer's bill is not paid by a supplier
    IF sale THEN
        RETURN QUERY SELECT * FROM api._use_customer_advance(p_tenant, w.actor_id, sc, q, p_idempotency_key, h);
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'AllocateOpenItem', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'allocation_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'fin.open_item_allocation'
               AND a.subject_id = (prior.result_projection->>'allocation_id')::uuid AND a.action_key = 'AllocateOpenItem'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._advance_use_plan(p_tenant, q);
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    -- the money went out by another approval: a vote of this bill's clerk there cannot be made good by one here
    IF (CASE WHEN q ? 'supplier_credit_id' THEN api._supplier_credit_approved_by(p_tenant, (q->>'supplier_credit_id')::uuid) ELSE api._payment_approved_by(p_tenant, (q->>'tender_id')::uuid) END) && api._bills_entered_by(p_tenant, ARRAY[(q->>'open_item_id')::uuid]) IS NOT FALSE THEN
        RAISE EXCEPTION 'payment_same_person' USING ERRCODE='23514', DETAIL=CASE WHEN q ? 'supplier_credit_id' THEN 'approval of the credit note' ELSE 'approval of the payment' END; END IF;
    reqid := api._payment_approval(p_tenant, root, 'AllocateOpenItem', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest',
               (SELECT p.origin_actor_id FROM (SELECT t.evidence_id FROM pay.tender t WHERE t.tenant_id = p_tenant AND t.id = (q->>'tender_id')::uuid
                                               UNION ALL SELECT c.evidence_id FROM pur.supplier_credit_note c WHERE c.tenant_id = p_tenant AND c.id = (q->>'supplier_credit_id')::uuid) t
                  JOIN ops.artifact_provenance p ON p.tenant_id = p_tenant AND p.artifact_id = t.evidence_id) || api._bills_entered_by(p_tenant, ARRAY[(q->>'open_item_id')::uuid])
               -- 257: and of the cashier whose drawer paid it
               || ARRAY(SELECT c.custodian_id FROM pay.tender t JOIN pay.cash_shift c ON c.tenant_id = t.tenant_id AND c.id = t.cash_shift_id WHERE t.tenant_id = p_tenant AND t.id = (q->>'tender_id')::uuid));
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'AllocateOpenItem', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'fin.open_item_allocation',occ::text,h,w.actor_id,at,at,'RECORDED');
    uses := api._post_advance_use(p_tenant, occ, e.policy_version_id, at, q, plan);
    PERFORM api._aud_context(p_tenant);
    aid := (uses->0->>'allocation_id')::uuid;
    res := q || jsonb_build_object('allocation_id', aid, 'allocations', uses, 'bill_outstanding_after', plan->>'bill_outstanding_after', 'posted_at', api._instant(at), 'equal_use_no', plan->'equal_use_no',
             'effect_digest', plan->>'effect_digest', 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid, 'policy_version_id', e.policy_version_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'AllocateOpenItem',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c202.allocate-open-item.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'AllocateOpenItem', 'fin.open_item_allocation', aid, h);
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api._allocation_reversal_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); o record; amt numeric := (p_q->>'reversal_amount')::numeric; acct uuid; clerks uuid[]; plan jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    IF EXISTS (SELECT FROM fin.open_item_allocation a WHERE a.tenant_id = p_tenant AND a.id = (p_q->>'allocation_id')::uuid AND a.supplier_credit_id IS NOT NULL) THEN          -- 269
        RAISE EXCEPTION 'HELD: SUPPLIER_CREDIT_REVERSAL_HELD: a supplier''s credit note took this off the bill, no payment did; re-entry the card of the way back of a credit note (C-298)' USING ERRCODE='55000'; END IF;
    SELECT a.id, a.amount, a.original_allocation_id, a.occurrence_id, a.open_item_id, i.entity_id, i.currency, l.business_id, t.id AS tender_id, t.occurrence_id AS paid_in, t.direction, t.evidence_id,
           y.actor_id AS recorded_by, p.origin_actor_id AS paper_by, c.custodian_id AS paid_by INTO STRICT o
      FROM fin.open_item_allocation a JOIN fin.open_item i ON i.tenant_id = a.tenant_id AND i.id = a.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
      JOIN pay.tender t ON t.tenant_id = a.tenant_id AND t.id = a.tender_id JOIN ops.occurrence y ON y.tenant_id = t.tenant_id AND y.id = t.occurrence_id
      LEFT JOIN ops.artifact_provenance p ON p.tenant_id = t.tenant_id AND p.artifact_id = t.evidence_id LEFT JOIN pay.cash_shift c ON c.tenant_id = t.tenant_id AND c.id = t.cash_shift_id
     WHERE a.tenant_id = p_tenant AND a.id = (p_q->>'allocation_id')::uuid;
    IF o.original_allocation_id IS NOT NULL THEN RAISE EXCEPTION 'allocation_reversal_of_reversal' USING ERRCODE='23514'; END IF;
    IF p_q->>'allocation_kind' <> 'FIN_OPEN_ITEM' THEN
        RAISE EXCEPTION 'HELD: PAYMENT_TENDER_LINE_HELD: a PAY_TENDER_LINE belongs to a customer order (B05); re-entry its writer' USING ERRCODE='55000'; END IF;
    IF o.direction IS DISTINCT FROM 'OUTFLOW' OR api._open_item_position(p_tenant, o.open_item_id)->>'side' IS DISTINCT FROM 'PAYABLE' THEN
        RAISE EXCEPTION 'HELD: CUSTOMER_CASH_REVERSAL_HELD: only what was paid of a supplier''s bill is taken back here; re-entry ReverseTenderAllocation (C-263)' USING ERRCODE='55000'; END IF;
    IF o.occurrence_id <> o.paid_in THEN
        RAISE EXCEPTION 'HELD: ADVANCE_USE_REVERSAL_HELD: the use of an advance is not taken back in r1; re-entry ReverseTenderAllocation (C-263)' USING ERRCODE='55000'; END IF;
    IF o.evidence_id IS DISTINCT FROM (p_q->>'evidence_id')::uuid THEN RAISE EXCEPTION 'allocation_reversal_evidence_not_of_payment' USING ERRCODE='23514'; END IF;
    IF o.currency <> p_q->>'currency' THEN RAISE EXCEPTION 'allocation_reversal_currency_mismatch' USING ERRCODE='23514'; END IF;
    IF amt > o.amount THEN RAISE EXCEPTION 'allocation_reversal_above_original' USING ERRCODE='23514'; END IF;
    IF amt < o.amount THEN
        RAISE EXCEPTION 'HELD: PAYMENT_PARTIAL_REVERSAL_HELD: a part of an allocation cannot be reversed by link (a link mirrors a whole journal); reverse it whole and allocate again; re-entry a control ruling on partial reversal'
            USING ERRCODE='55000'; END IF;
    IF (p_q->>'reversal_amount') COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'allocation_reversal_amount_not_enforceable' USING ERRCODE='23514'; END IF;
    acct := api._account_role_at(p_tenant, o.entity_id, o.business_id, 'SUPPLIER_ADVANCE', clock_timestamp());
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||p_tenant::text||':'||acct::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||o.open_item_id::text, 0));
    IF EXISTS (SELECT FROM fin.open_item_allocation x WHERE x.tenant_id = p_tenant AND x.original_allocation_id = o.id) THEN
        RAISE EXCEPTION 'allocation_reversal_already_reversed' USING ERRCODE='23505'; END IF;
    clerks := api._bills_entered_by(p_tenant, ARRAY[o.open_item_id]);
    plan := jsonb_build_object('entity_id', o.entity_id, 'open_item_id', o.open_item_id, 'tender_id', o.tender_id, 'amount', p_q->>'reversal_amount', 'currency', p_q->>'currency',
        'advance_account_id', acct, 'bill_outstanding_after', trim_scale((api._open_item_position(p_tenant, o.open_item_id)->>'outstanding')::numeric + amt)::text);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    -- an allocation is taken back once, so the digest needs no count of equal requests
    RETURN plan || jsonb_build_object('recorded_by', o.recorded_by, 'paper_by', o.paper_by, 'paid_by', o.paid_by, 'bills_entered_by', to_jsonb(clerks),
        'effect_digest', api._payload_hash(jsonb_build_object('action', 'ReverseTenderAllocation', 'contract', 'c263.reverse-tender-allocation.synthetic.r1', 'tenant_id', p_tenant, 'request', p_q,
            'entity_id', o.entity_id, 'open_item_id', o.open_item_id, 'tender_id', o.tender_id, 'advance_account_id', acct)));
END $$;

-- ---------------------------------------------------------------- 6. C-210: a return with a credit note stays
CREATE OR REPLACE FUNCTION api.reverse_stock_movement(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; h char(64); dg char(64); root uuid; w record;
        d pol.review_decision; r pol.action_request; pv uuid; prior ops.command_receipt; m record; a record; at timestamptz; s bigint; out jsonb;
        cnt timestamptz; named timestamptz; tot record; val numeric; mid uuid; occ uuid := gen_random_uuid(); vid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k WHERE k <> 'counted_at') = ARRAY['evidence_id','movement_id','reason','review_id']
          AND ops._s4_uuid(q->'movement_id') AND ops._s4_uuid(q->'evidence_id') AND ops._s4_uuid(q->'review_id')
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000 AND q->>'reason' ~ '[^[:space:]]';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'reverse_stock_movement_request_invalid' USING ERRCODE='23514'; END IF;
    -- 255 (K-204 (7)): the moment of the count that saw this delivery, when there is one: whoever approves reads it
    IF q ? 'counted_at' THEN
        named := api._production_moment(q->'counted_at');
        IF named IS NULL THEN RAISE EXCEPTION 'reverse_stock_movement_request_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    -- the 088 hold, word for word: while the K-1 row is HELD, and outside a live synthetic isolation context
    IF NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key = 'ReverseStockMovement' AND g.state = 'SUPPORTED')
       OR sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: STOCK_SOURCE_NOT_ADMITTED: ReverseStockMovement moves, reserves, issues or reverses stock and no stock can exist: no stock movement producer is admitted (opening import C22 is HELD; RecordReceiptEvidence is HELD in B04-S7) and the INV_MOVEMENT / INV_RESERVATION effect kinds are not opened on 058; re-entry the first admitted stock movement producer with its INV effect kind K-3 handover on 058, and the Q-2(i) native journal route for any FIN effect (MC04 combined ruling 2026-12-11)' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReverseStockMovement', 'tenant_id', p_tenant, 'request', q));
    dg := api._payload_hash(q - 'review_id');
    mid := (q->>'movement_id')::uuid;
    -- authority at the tenant root, before any read (no existence oracle)
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'ReverseStockMovement');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReverseStockMovement');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement_reversal.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReverseStockMovement', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.result_projection->>'request_hash' IS DISTINCT FROM h THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'movement_reversal_id')::uuid, prior.id,
            (SELECT x.seq FROM aud.audit_record x WHERE x.tenant_id = p_tenant AND x.subject_table = 'inv.movement_reversal'
               AND x.subject_id = (prior.result_projection->>'movement_reversal_id')::uuid AND x.action_key = 'ReverseStockMovement'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- the review: an APPROVE of a ReverseStockMovement request at the tenant root; a spent approval reads as spent
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = (q->>'review_id')::uuid AND x.decision = 'APPROVE';
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id;
    IF r.id IS NULL OR r.action_key <> 'ReverseStockMovement' OR r.scope_id <> root THEN RAISE EXCEPTION 'stock_reversal_review_invalid' USING ERRCODE='23514'; END IF;
    IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    SELECT coalesce(g.policy_version_id, g.default_route_id) INTO pv FROM pol.approval_stage_assignment g WHERE g.tenant_id = p_tenant AND g.id = d.stage_assignment_id;
    -- the movement, its source, the evidence
    SELECT x.id, o.origin_namespace, x.movement_slot, x.occurred_at, x.qty, x.uom_id, x.occurrence_id, y.id AS acct, y.title_entity_id, y.item_id, y.lot_id, y.location_id, l.site_id, z.business_id, c.base_value, c.method_version_ref INTO m
      FROM inv.movement x JOIN ops.occurrence o ON o.tenant_id = x.tenant_id AND o.id = x.occurrence_id
      JOIN inv.stock_account y ON y.tenant_id = x.tenant_id AND y.id = coalesce(x.to_account_id, x.from_account_id) JOIN fin.cost_layer c ON c.tenant_id = x.tenant_id AND c.movement_id = x.id
      JOIN org.location l ON l.tenant_id = y.tenant_id AND l.id = y.location_id JOIN org.site z ON z.tenant_id = l.tenant_id AND z.id = l.site_id
     WHERE x.tenant_id = p_tenant AND x.id = mid;
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_movement_unknown' USING ERRCODE='23503'; END IF;
    IF m.origin_namespace = 'inv.movement_reversal' THEN RAISE EXCEPTION 'stock_reversal_of_reversal' USING ERRCODE='23514'; END IF;
    IF m.origin_namespace <> ALL (api._reversible_stock_sources()) THEN
        RAISE EXCEPTION 'HELD: STOCK_REVERSAL_SOURCE_HELD: the movement belongs to a document whose own card has not admitted its reversal; re-entry that card (E4, E5, E6)'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact x WHERE x.tenant_id = p_tenant AND x.id = (q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'stock_reversal_evidence_unknown' USING ERRCODE='23503'; END IF;
    -- one reversal per movement, decided here first, so that the second of two callers reads it as such (the engine checks it again)
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement_reversal:' || p_tenant::text || ':' || mid::text, 0));
    IF EXISTS (SELECT FROM inv.movement x WHERE x.tenant_id = p_tenant AND x.original_movement_id = mid) THEN
        RAISE EXCEPTION 'stock_movement_already_reversed' USING ERRCODE='23505'; END IF;
    -- 268: the stock before the adoption. The adoption writes the audit chain of the workspace, and every other command holds its goods when it comes to that; the other way
    -- round a reversal and any entry of the same goods at the same moment wait for each other and one of them fails. The delivery (143) likewise
    PERFORM api._lock_stock_pools(p_tenant, m.title_entity_id, m.business_id, m.site_id, ARRAY[m.item_id]);
    IF starts_with(m.movement_slot, 'pur.receipt_line:') THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_post:' || p_tenant::text || ':' || m.occurrence_id::text, 0)); END IF;
    IF starts_with(m.movement_slot, 'pur.supplier_return_line:') THEN                -- 269: a credit note for this return holds the same lock while it is written
        PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_post:' || p_tenant::text || ':' || re.occurrence_id::text, 0))
           FROM pur.supplier_return_line x JOIN pur.supplier_return z ON z.tenant_id = x.tenant_id AND z.id = x.return_id JOIN pur.receipt_evidence re ON re.tenant_id = z.tenant_id AND re.id = z.receipt_id
          WHERE x.tenant_id = p_tenant AND x.movement_ref = mid; END IF;
    -- the adoption: the requester only, the exact approved payload, the whole quorum, inside the window, once
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, r.id, 'ReverseStockMovement', r.version, r.payload_hash::text, dg, ARRAY[vid],
        jsonb_build_object('movement_reversal_id', vid, 'movement_id', mid, 'request_hash', h, 'effect_digest', dg)
          || CASE WHEN named IS NOT NULL THEN jsonb_build_object('counted_at', api._instant(named)) ELSE '{}'::jsonb END, p_idempotency_key);
    PERFORM api._aud_context(p_tenant);
    -- 255: a line of a delivery whose goods a settled count already saw. The delivery goes back whole and what was counted stays: the same quantity is put on the
    -- books as found by the count. The approval names the count; a count that is settled after the approval asks for a new one. Decided under the lock of the pool
    IF starts_with(m.movement_slot, 'pur.receipt_line:') THEN cnt := api._stock_first_count(p_tenant, m.acct, m.occurred_at); END IF;
    IF cnt IS NULL AND named IS NOT NULL THEN RAISE EXCEPTION 'stock_reversal_not_counted' USING ERRCODE='23514'; END IF;
    IF cnt IS NOT NULL AND cnt IS DISTINCT FROM named THEN
        RAISE EXCEPTION 'HELD: STOCK_BEFORE_COUNT_HELD: these goods were counted at this place after that date and the books already stand on that count; re-entry a request that names the count (counted_at), approved by another person: the delivery goes back and the counted quantity stays'
            USING ERRCODE='55000', DETAIL=to_char(cnt AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'); END IF;
    IF cnt IS NOT NULL THEN
        -- what they are worth: the average of the stock without this delivery, half-up at 8 places. When the stock does not bear that (all of it used, or worth less
        -- than the delivery), the value of the delivery itself: then the stock keeps its value and the count difference carries the price
        SELECT * INTO tot FROM api._stock_pool_totals(p_tenant, m.title_entity_id, m.business_id, m.item_id, m.site_id);
        val := m.base_value;
        IF tot.qty > m.qty AND tot.value > m.base_value THEN
            val := trim_scale(div(2 * (tot.value - m.base_value) * m.qty * 100000000 + (tot.qty - m.qty), 2 * (tot.qty - m.qty)) * 0.00000001);
            IF val <= 0 THEN val := m.base_value; END IF;
        END IF;
    END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.movement_reversal',mid::text,h,w.actor_id,at,at,'RECORDED');
    IF cnt IS NOT NULL THEN                                      -- first the counted goods, then the delivery out: the shelf never holds less than was counted
        out := api._post_stock_movement(p_tenant, occ, 'inv.reversal_counted', pv, at,
                 jsonb_build_object('direction', 'RECEIPT', 'entity_id', m.title_entity_id, 'business_id', m.business_id, 'location_id', m.location_id, 'item_id', m.item_id, 'qty', trim_scale(m.qty)::text, 'uom_id', m.uom_id,
                    'inventory_account_id', (SELECT x.account_id FROM fin.journal j JOIN fin.journal_line x ON x.tenant_id = j.tenant_id AND x.journal_id = j.id AND x.debit_base > 0
                                              WHERE j.tenant_id = p_tenant AND j.entity_id = m.title_entity_id AND j.occurrence_id = m.occurrence_id AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'inv.movement:' || m.movement_slot LIMIT 1),
                    'offset_account_id', api._account_role_at(p_tenant, m.title_entity_id, m.business_id, 'STOCK_COUNT_DIFFERENCE', at), 'method_version_ref', m.method_version_ref, 'value', trim_scale(val)::text)
                 || CASE WHEN m.lot_id IS NOT NULL THEN jsonb_build_object('lot_id', m.lot_id) ELSE '{}'::jsonb END, NULL);
        PERFORM api._aud_context(p_tenant);
    END IF;
    out := api._post_stock_movement(p_tenant, occ, 'reversal', pv, at, NULL, mid);
    PERFORM api._aud_context(p_tenant);
    -- 268 (K-220 (7)): goods come back from a supplier: the difference that was booked beside them goes back with them
    PERFORM api._post_native_journal(p_tenant, m.title_entity_id, occ, 'FIN_JOURNAL', 'pur.supplier_return_difference:reversal', pv, at, NULL, x.difference_journal_id)
       FROM pur.supplier_return_line x WHERE x.tenant_id = p_tenant AND x.movement_ref = mid AND x.difference_journal_id IS NOT NULL;
    PERFORM api._aud_context(p_tenant);
    INSERT INTO inv.movement_reversal (id,tenant_id,occurrence_id,version,created_at,state,movement_id,reason,evidence_id,review_id)
      VALUES (vid,p_tenant,occ,1,at,'REVERSED',mid,q->>'reason',(q->>'evidence_id')::uuid,d.id);
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'ReverseStockMovement', 'inv.movement_reversal', vid, h);
    RETURN QUERY SELECT vid, a.target_receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION pur.guard_w2_invoiced_receipt() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE o record;
BEGIN
    IF NEW.original_movement_id IS NULL THEN RETURN NEW; END IF;
    SELECT m.occurrence_id, m.movement_slot INTO o FROM inv.movement m WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.original_movement_id;
    -- 269 (K-221 (9)): goods that went back and that the supplier credited do not come back by an opposite: the credit would stand for nothing
    IF FOUND AND starts_with(o.movement_slot, 'pur.supplier_return_line:') THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_post:'||NEW.tenant_id::text||':'||re.occurrence_id::text, 0))
           FROM pur.supplier_return_line x JOIN pur.supplier_return z ON z.tenant_id = x.tenant_id AND z.id = x.return_id JOIN pur.receipt_evidence re ON re.tenant_id = z.tenant_id AND re.id = z.receipt_id
          WHERE x.tenant_id = NEW.tenant_id AND x.movement_ref = NEW.original_movement_id;
        IF EXISTS (SELECT FROM pur.supplier_return_line x JOIN pur.supplier_credit_line c ON c.tenant_id = x.tenant_id AND c.return_line_id = x.id WHERE x.tenant_id = NEW.tenant_id AND x.movement_ref = NEW.original_movement_id) THEN
            RAISE EXCEPTION 'HELD: CREDITED_RETURN_REVERSAL_HELD: the supplier gave a credit note for these goods; re-entry the way back of that credit note (C-298), then of the return' USING ERRCODE='55000'; END IF;
        RETURN NEW;
    END IF;
    IF NOT FOUND OR NOT starts_with(o.movement_slot, 'pur.receipt_line:') THEN RETURN NEW; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_post:'||NEW.tenant_id::text||':'||o.occurrence_id::text, 0));
    IF EXISTS (SELECT FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id = re.tenant_id AND rl.parent_id = re.id
                 JOIN pur.invoice_receipt_allocation a ON a.tenant_id = rl.tenant_id AND a.receipt_line_id = rl.id
                WHERE re.tenant_id = NEW.tenant_id AND re.occurrence_id = o.occurrence_id AND 'pur.receipt_line:' || rl.line_no = o.movement_slot) THEN
        RAISE EXCEPTION 'HELD: INVOICED_RECEIPT_REVERSAL_HELD: a supplier invoice is matched against this receipt; goods already billed go back through a supplier return and its credit note (C-205, C-298), not through a reversal of the receipt'
            USING ERRCODE='55000'; END IF;
    -- 268 (K-220 (7)): goods of this line went back to the supplier: that is taken back first
    IF EXISTS (SELECT FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id = re.tenant_id AND rl.parent_id = re.id
                WHERE re.tenant_id = NEW.tenant_id AND re.occurrence_id = o.occurrence_id AND 'pur.receipt_line:' || rl.line_no = o.movement_slot AND api._supplier_returned(re.tenant_id, rl.id) > 0) THEN
        RAISE EXCEPTION 'HELD: RETURNED_RECEIPT_REVERSAL_HELD: goods of this delivery line went back to the supplier; re-entry the reversal of that return, then of the delivery'
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 7. the page that asks for the approval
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
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','PaySupplierInCash','AllocateOpenItem','ReverseTenderAllocation','ReverseSupplierPayment','RecordDirectPurchase','ReturnSupplierGoods','RecognizeSupplierCreditNote','RecordDisposition','ApproveCountAdjustment','SettleTransfer','RecordYield','ReverseYield','TransformLot','RecordOperatingExpense','ReverseOperatingExpense','ReclassifyOperatingExpense','CancelOrder','AcceptReturn','RecordVerifiedRefund','ManageCashShift') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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

-- ---------------------------------------------------------------- 8. ownership and the registry: a new right, open from the start (there was no route and no HELD row to promote), then K-5
ALTER FUNCTION api._supplier_credit_plan(uuid,jsonb) OWNER TO c10_definer;
ALTER FUNCTION api.recognize_supplier_credit_note(text,uuid,jsonb,text) OWNER TO c10_definer;
DO $$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['ops.supplier_credit_note_schema()','ops.supplier_credit_note_violation(bytea)','api._supplier_credit_fact_fault(jsonb)','api._supplier_credit_request(jsonb)','api._supplier_credit_plan(uuid,jsonb)',
                             'api._supplier_credit_approved_by(uuid,uuid)','api.recognize_supplier_credit_note(text,uuid,jsonb,text)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', f);
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION api.recognize_supplier_credit_note(text,uuid,jsonb,text) TO c10_app_writer;
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RecognizeSupplierCreditNote','MONETARY','recognize_supplier_credit_note','269','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RecognizeSupplierCreditNote','MANDATORY','{recognize_supplier_credit_note}','269','B04 C-298 RecognizeSupplierCreditNote r1 (K-221): synthetic-only credit note of a supplier for returned goods with another person''s approval, journal and bill in one transaction');
