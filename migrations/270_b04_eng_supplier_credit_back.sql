-- 270 (PROVISIONAL number; card ReverseSupplierCreditNote, Center K-223, not ruled yet, no C number yet; lane L1, C10-ENGINE), on 269.
-- A supplier's credit note that was written wrong is taken back. Until now it stayed for ever: the wrong amount on the bill, its number and its paper used up, and the return it stands on closed to C-210.
-- Sources: Center K-223 (the design), K-221 (11) (where it was asked for), K-220; 269 (the credit note), 248 (C-263, the same for a payment), 144 / 149 (what takes a bill down, C-202), 166 (a journal is
--   taken back by link), 168 (who may approve), 172 (an open item whose journal was taken back is owed no more); H-20.3 (by link, never an edit), H-21.34.
--
-- WHAT IT DOES. The request names the credit note and a reason. Each of its one or two journals gets its linked opposite, dated now. The bill asks again for what the note had taken off it. What the
--   supplier owed by it is owed no more: its open item is closed by the opposite of its journal (172). No goods and no money move.
-- RULES
--   * WHOLE AND ONCE. A part of a credit note is not taken back: the whole note goes, and the right one is written.
--   * ONLY WHILE ITS REST IS FREE. When a later bill was paid with what the supplier owed (C-202), it is HELD: the use of an advance has no way back yet (248).
--   * AFTERWARDS THE NOTE COUNTS FOR NOTHING: its quantities can be credited again, and C-210 may take the return back.
--   * THE NUMBER AND THE PAPER ARE FREE AGAIN, for one note at a time. The supplier's paper is one and its number too; when only our entry was wrong, the right entry bears both. The server finds
--     the note whose place the new one takes (takes_place_of), the approval of the new one says it, and the database lets exactly one note stand for a number.
--   * ANOTHER PERSON'S APPROVAL, ALWAYS, of exactly this reversal: no vote of the one who recorded the credit note, who registered its paper or who entered the bill that is owed again; the person who asks
--     never counts (056).
-- AUTHORITY: a right of its own at the legal entity of the credit note; the approval lives at the tenant root. A credit note that does not exist is refused in the words of a missing right.
-- STAYS HELD: the use of the rest for a later bill. NOT HERE: a part of a credit note, a date of its own, money that the supplier handed back (C-027).
-- A SECOND LINE in the database: a reversal has the opposites of exactly the journals of its note and names the one entry that opens the bill again; no other opposite entry of a credit note is taken; a
--   note takes the place only of one with the same number that was taken back.
-- The page's side is C10-CONNECT's: the operation, what the approver reads, and the lists that show a credit note.
-- Lock order: request key, the delivery (143), the bill and the advance in id order (149), audit. As 269 and C-202.
-- K-3: replaces five functions, all checked by hash first; signature, owner and ACL stay; the changed lines are marked 270.
-- Synthetic only. Renumbering: the file name and every '270' below. Tests: tests/b04-eng-supplier-credit-back-postgres.mjs (receipt key b04_cb_postgres).

DO $check$ DECLARE r record; BEGIN
    IF to_regclass('pur.supplier_credit_reversal') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key = 'ReverseSupplierCreditNote') THEN
        RAISE EXCEPTION '270 expects no ReverseSupplierCreditNote before it' USING ERRCODE='55000'; END IF;
    FOR r IN SELECT * FROM (VALUES
        ('pur.check_supplier_credit_allocation()', 'd1fdfa76923c2d55bdf5bbcbc793c837aa7afc16387f3505b51396971750c93a'),
        ('api._supplier_credit_plan(uuid,jsonb)', '3128838324bdc507a7911e74c2aa2f0211a90a54a97671a2025bec6a54983633'),
        ('api.recognize_supplier_credit_note(text,uuid,jsonb,text)', 'e86234b81fea7656186a5e9b088d0b062387e34c4e826e0a3b1202e95f1947da'),
        ('pur.guard_w2_invoiced_receipt()', '10289cd4dbcfae21fb5884079ab3ef94e3666d38fd4ed236a8f48403ae62ff9b'),
        ('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)', 'a83c14d8b4dff7e2095bd754be1dc59d1eb6775cb129b9360d1285537c9c42f8')) v(sig, h) LOOP
        IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(r.sig)) IS DISTINCT FROM r.h THEN
            RAISE EXCEPTION '270 base differs from the reviewed body of %', r.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE TABLE pur.supplier_credit_reversal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    credit_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    review_id uuid NOT NULL,                                                -- the approval
    reason text NOT NULL CONSTRAINT supplier_credit_reversal_reason_check CHECK (char_length(reason) BETWEEN 1 AND 200),
    posted_at timestamptz NOT NULL CONSTRAINT supplier_credit_reversal_posted_at_check CHECK (isfinite(posted_at)),
    journal_id uuid,                                                        -- the opposite of what took the bill down
    allocation_id uuid,                                                     -- the entry that opens the bill again by as much
    advance_journal_id uuid,                                                -- the opposite of what the supplier owed
    CONSTRAINT supplier_credit_reversal_parts CHECK (num_nonnulls(journal_id, advance_journal_id) > 0 AND (journal_id IS NULL) = (allocation_id IS NULL)),
    CONSTRAINT supplier_credit_reversal_key UNIQUE (tenant_id, id),
    CONSTRAINT supplier_credit_reversal_credit_once UNIQUE (tenant_id, credit_id),
    CONSTRAINT supplier_credit_reversal_occurrence_once UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT supplier_credit_reversal_allocation_once UNIQUE (tenant_id, allocation_id),
    CONSTRAINT supplier_credit_reversal_credit_id_fkey FOREIGN KEY (tenant_id, credit_id) REFERENCES pur.supplier_credit_note(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT supplier_credit_reversal_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT supplier_credit_reversal_review_id_fkey FOREIGN KEY (tenant_id, review_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT supplier_credit_reversal_journal_id_fkey FOREIGN KEY (tenant_id, journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT supplier_credit_reversal_allocation_id_fkey FOREIGN KEY (tenant_id, allocation_id) REFERENCES fin.open_item_allocation(tenant_id, id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT supplier_credit_reversal_advance_journal_id_fkey FOREIGN KEY (tenant_id, advance_journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX supplier_credit_reversal_review_id_idx ON pur.supplier_credit_reversal (tenant_id, review_id);
CREATE INDEX supplier_credit_reversal_journal_id_idx ON pur.supplier_credit_reversal (tenant_id, journal_id) WHERE journal_id IS NOT NULL;
CREATE INDEX supplier_credit_reversal_advance_journal_id_idx ON pur.supplier_credit_reversal (tenant_id, advance_journal_id) WHERE advance_journal_id IS NOT NULL;

-- one number and one paper stand once: the first note that bears them, and after it only one that takes the place of a note that was taken back
ALTER TABLE pur.supplier_credit_note ADD COLUMN takes_place_of uuid;
ALTER TABLE pur.supplier_credit_note ADD CONSTRAINT supplier_credit_note_takes_place_of_fkey FOREIGN KEY (tenant_id, takes_place_of) REFERENCES pur.supplier_credit_note(tenant_id, id) ON DELETE RESTRICT;
ALTER TABLE pur.supplier_credit_note ADD CONSTRAINT supplier_credit_note_place_once UNIQUE (tenant_id, takes_place_of);
ALTER TABLE pur.supplier_credit_note DROP CONSTRAINT supplier_credit_note_key1;                                                                                   -- the strict key below has it
ALTER TABLE pur.supplier_credit_note DROP CONSTRAINT supplier_credit_note_one_paper;
ALTER TABLE pur.supplier_credit_note ADD CONSTRAINT supplier_credit_note_one_paper UNIQUE NULLS NOT DISTINCT (tenant_id, evidence_id, takes_place_of);
DROP INDEX pur.supplier_credit_note_number_once;
CREATE UNIQUE INDEX supplier_credit_note_number_once ON pur.supplier_credit_note (tenant_id, entity_id, supplier_id, api._invoice_number_key(supplier_credit_number), takes_place_of) NULLS NOT DISTINCT;

CREATE FUNCTION pur.check_supplier_credit_place() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM pur.supplier_credit_note c JOIN pur.supplier_credit_reversal r ON r.tenant_id = c.tenant_id AND r.credit_id = c.id WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.takes_place_of
                      AND c.entity_id = NEW.entity_id AND c.supplier_id = NEW.supplier_id AND api._invoice_number_key(c.supplier_credit_number) = api._invoice_number_key(NEW.supplier_credit_number)) THEN
        RAISE EXCEPTION 'supplier_credit_place_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_supplier_credit_place BEFORE INSERT ON pur.supplier_credit_note FOR EACH ROW WHEN (NEW.takes_place_of IS NOT NULL) EXECUTE FUNCTION pur.check_supplier_credit_place();

-- a reversal against its note, whoever writes it: the opposites of exactly its journals, nothing of its rest used, and an entry on the bill that comes with it
CREATE FUNCTION pur.check_supplier_credit_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE c record;
BEGIN
    SELECT n.journal_id, n.advance_journal_id, n.advance_open_item_id, n.posted_at INTO c FROM pur.supplier_credit_note n WHERE n.tenant_id = NEW.tenant_id AND n.id = NEW.credit_id;
    IF NOT FOUND THEN RETURN NEW; END IF;                                            -- the foreign key refuses it
    IF NEW.posted_at < c.posted_at OR (SELECT count(*) FROM fin.journal r WHERE r.tenant_id = NEW.tenant_id AND r.occurrence_id = NEW.occurrence_id AND r.posted_at = NEW.posted_at
             AND ((r.id = NEW.journal_id AND r.original_journal_id = c.journal_id) OR (r.id = NEW.advance_journal_id AND r.original_journal_id = c.advance_journal_id))) <> num_nonnulls(c.journal_id, c.advance_journal_id)
       OR num_nonnulls(NEW.journal_id, NEW.advance_journal_id) <> num_nonnulls(c.journal_id, c.advance_journal_id)
       OR EXISTS (SELECT FROM fin.open_item_allocation a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.allocation_id) THEN
        RAISE EXCEPTION 'supplier_credit_reversal_mismatch' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||NEW.tenant_id::text||':'||c.advance_open_item_id::text, 0));
    IF (SELECT coalesce(sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END), 0) FROM fin.open_item_allocation a WHERE a.tenant_id = NEW.tenant_id AND a.open_item_id = c.advance_open_item_id) <> 0 THEN
        RAISE EXCEPTION 'supplier_credit_reversal_rest_used' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pur.check_supplier_credit_place(), pur.check_supplier_credit_reversal() FROM PUBLIC;
CREATE TRIGGER check_supplier_credit_reversal BEFORE INSERT ON pur.supplier_credit_reversal FOR EACH ROW EXECUTE FUNCTION pur.check_supplier_credit_reversal();
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.supplier_credit_reversal FOR EACH ROW EXECUTE FUNCTION inv.guard_stock_document_insert('S7');
CREATE TRIGGER preserve_b04_supplier_credit_reversal_history BEFORE UPDATE OR DELETE OR TRUNCATE ON pur.supplier_credit_reversal FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE pur.supplier_credit_reversal ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pur.supplier_credit_reversal FROM PUBLIC;
GRANT SELECT, INSERT ON pur.supplier_credit_reversal TO c10_definer;
CREATE POLICY c10_definer_select ON pur.supplier_credit_reversal FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_insert ON pur.supplier_credit_reversal FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);

CREATE OR REPLACE FUNCTION pur.check_supplier_credit_allocation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.id = n.original_allocation_id WHERE (a.supplier_credit_id IS NOT NULL OR n.supplier_credit_id IS NOT NULL)
                  -- 270: only the reversal of the whole note opens its bill again, by the entry that it names
                  AND NOT (a.supplier_credit_id IS NOT DISTINCT FROM n.supplier_credit_id AND n.amount = a.amount
                           AND EXISTS (SELECT FROM pur.supplier_credit_reversal r
                                        WHERE r.tenant_id = n.tenant_id AND r.credit_id = a.supplier_credit_id AND r.allocation_id = n.id AND r.occurrence_id = n.occurrence_id))) THEN
        RAISE EXCEPTION 'HELD: SUPPLIER_CREDIT_REVERSAL_HELD: what a supplier''s credit note took off a bill is not taken back in r1; re-entry ReverseSupplierCreditNote, which takes the whole credit note back' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN pur.supplier_credit_note c ON c.tenant_id = n.tenant_id AND c.id = n.supplier_credit_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                WHERE i.party_id IS DISTINCT FROM c.supplier_id OR i.currency <> c.currency OR i.entity_id <> c.entity_id
                   OR CASE WHEN n.occurrence_id = c.occurrence_id THEN n.open_item_id <> c.bill_open_item_id OR n.amount <> c.bill_amount
                           ELSE l.debit_base > 0 AND n.open_item_id IS DISTINCT FROM c.advance_open_item_id END) THEN
        RAISE EXCEPTION 'open_item_allocation_credit_mismatch' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN pur.supplier_credit_note c ON c.tenant_id = n.tenant_id AND c.id = n.supplier_credit_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id WHERE n.occurrence_id <> c.occurrence_id AND n.original_allocation_id IS NULL     -- 270
                GROUP BY n.tenant_id, n.supplier_credit_id, n.occurrence_id, l.business_id, l.site_id HAVING sum(CASE WHEN l.debit_base > 0 THEN -n.amount ELSE n.amount END) <> 0) THEN
        RAISE EXCEPTION 'open_item_allocation_without_credit' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                WHERE n.supplier_credit_id IS NOT NULL AND n.original_allocation_id IS NULL AND l.credit_base > 0           -- 270
                  AND NOT EXISTS (SELECT FROM fin.journal j JOIN fin.journal_line d ON d.tenant_id = j.tenant_id AND d.journal_id = j.id
                                   WHERE j.tenant_id = n.tenant_id AND j.occurrence_id = n.occurrence_id AND j.effect_slot = n.allocation_slot AND d.account_id = l.account_id AND d.site_id = l.site_id AND d.debit_base = n.amount)) THEN
        RAISE EXCEPTION 'open_item_allocation_without_journal' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 2. the credit note itself (C-298): a note that was taken back counts for nothing
CREATE OR REPLACE FUNCTION api._supplier_credit_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); r record; b record; l record; x record; doc jsonb; paper_by uuid; k text; known uuid[]; place_of uuid; lines jsonb := '[]'::jsonb; content jsonb; item record; pos jsonb;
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
                 AND api._invoice_number_key(c.supplier_credit_number) = api._invoice_number_key(p_q->>'supplier_credit_number')
                 AND NOT EXISTS (SELECT FROM pur.supplier_credit_reversal v WHERE v.tenant_id = c.tenant_id AND v.credit_id = c.id)) THEN                                    -- 270: a note that stands
        RAISE EXCEPTION 'supplier_credit_duplicate' USING ERRCODE='23505'; END IF;
    -- 270: a number that was written wrong and taken back is free for the note that takes that place; the last one of them, when it happened more than once
    SELECT c.id INTO place_of FROM pur.supplier_credit_note c WHERE c.tenant_id = p_tenant AND c.entity_id = r.entity_id AND c.supplier_id = r.supplier_id
       AND api._invoice_number_key(c.supplier_credit_number) = api._invoice_number_key(p_q->>'supplier_credit_number') AND NOT EXISTS (SELECT FROM pur.supplier_credit_note n WHERE n.tenant_id = p_tenant AND n.takes_place_of = c.id);
    SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}') INTO known FROM pur.supplier_credit_note c WHERE c.tenant_id = p_tenant AND c.entity_id = r.entity_id AND c.supplier_id = r.supplier_id
       AND api._invoice_number_loose_key(c.supplier_credit_number) = api._invoice_number_loose_key(p_q->>'supplier_credit_number')
       AND NOT EXISTS (SELECT FROM pur.supplier_credit_reversal v WHERE v.tenant_id = c.tenant_id AND v.credit_id = c.id);                                                      -- 270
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
             WHERE c.tenant_id = p_tenant AND y.receipt_line_id = x.receipt_line_id AND NOT EXISTS (SELECT FROM pur.supplier_credit_reversal v WHERE v.tenant_id = c.tenant_id AND v.credit_id = c.credit_id)       -- 270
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
        'amount', p_q->>'amount', 'other_credit_notes', coalesce(p_q->'other_credit_notes', '[]'::jsonb), 'lines', lines)
        || CASE WHEN place_of IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('takes_place_of', place_of) END;                                                                    -- 270
    content := content || jsonb_build_object('business_id', place.business_id, 'site_id', place.site_id, 'bill_open_item_id', item.id, 'payable_account_id', pos->>'account_id', 'advance_account_id', adv,
        'bill_amount', trim_scale(part)::text, 'advance_amount', trim_scale(total - part)::text, 'bill_outstanding_after', trim_scale(rest - part)::text, 'recorded_by', r.recorded_by, 'paper_by', paper_by,
        'bills_entered_by', to_jsonb(api._bills_entered_by(p_tenant, ARRAY[item.id])), 'approval_amount', trim_scale(ceil(total * 1000000) * 0.000001)::text, 'effect_digest', api._payload_hash(content));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content;
END $$;

CREATE OR REPLACE FUNCTION api.recognize_supplier_credit_note(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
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
        actual_at,posted_at,amount,bill_open_item_id,bill_amount,advance_amount,advance_open_item_id,advance_journal_id,takes_place_of)
      VALUES (cid,p_tenant,(q->>'supplier_return_id')::uuid,(plan->>'supplier_id')::uuid,ent,(q->>'original_supplier_document_id')::uuid,q->>'supplier_credit_number',q->>'currency',(q->>'evidence_id')::uuid,
        (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = reqid AND d.decision = 'APPROVE' ORDER BY d.reviewed_at DESC, d.id LIMIT 1),occ,jid,'INVOICE',
        (q->>'actual_at')::timestamptz,at,(q->>'amount')::numeric,(plan->>'bill_open_item_id')::uuid,part,over,(adv->>'open_item_id')::uuid,ajid,(plan->>'takes_place_of')::uuid);     -- 270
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
             'posted_at', api._instant(at), 'effect_digest', plan->>'effect_digest', 'policy_version_id', e.policy_version_id, 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid)
             || CASE WHEN plan ? 'takes_place_of' THEN jsonb_build_object('takes_place_of', plan->'takes_place_of') ELSE '{}'::jsonb END;                                         -- 270
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecognizeSupplierCreditNote',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c298.recognize-supplier-credit-note.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecognizeSupplierCreditNote', 'pur.supplier_credit_note', cid, h);
    RETURN QUERY SELECT cid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 3. the request and the plan of a reversal
-- Every fault is 23514 reverse_supplier_credit_note_request_invalid; DETAIL names the first field.
CREATE FUNCTION api._supplier_credit_reversal_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSE
        SELECT k INTO bad FROM jsonb_object_keys(q) k WHERE k NOT IN ('supplier_credit_note_id','reason') ORDER BY k COLLATE "C" LIMIT 1;
        bad := coalesce(bad, api._w4_field_fault(q, 'supplier_credit_note_id', 'uuid'), api._w4_field_fault(q, 'reason', 'text'));
        -- as the reason of a taken back cost (172): something to read, and no sign that turns the order of the letters round
        IF bad IS NULL AND ((q->>'reason') <> btrim(q->>'reason') OR char_length(q->>'reason') > 200 OR (q->>'reason') COLLATE "C" ~ '[[:cntrl:]]'
            OR (q->>'reason') COLLATE "C" ~ '[\u200e\u200f\u202a-\u202e\u2066-\u2069]' OR (q->>'reason') COLLATE "C" !~ '[^\u0020\u00a0\u00ad\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u2060\u3000\ufeff]') THEN bad := 'reason'; END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'reverse_supplier_credit_note_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('supplier_credit_note_id', lower(q->>'supplier_credit_note_id'), 'reason', q->>'reason');
END $$;

-- What another person approves and what is written. p_q: the canonical request. Takes the locks of the header, under which what it says stays true until the end of the transaction.
-- Refusals, in this order: 42501 authority held (there is no such credit note); 23505 supplier_credit_already_reversed; 55000 HELD: SUPPLIER_CREDIT_USED_HELD (DETAIL how much of the rest was used).
CREATE FUNCTION api._supplier_credit_reversal_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); c record; id uuid; used numeric; content jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    SELECT n.*, re.occurrence_id AS delivery, y.actor_id AS recorded_by, p.origin_actor_id AS paper_by INTO c FROM pur.supplier_credit_note n
      JOIN pur.supplier_return z ON z.tenant_id = n.tenant_id AND z.id = n.return_id JOIN pur.receipt_evidence re ON re.tenant_id = z.tenant_id AND re.id = z.receipt_id
      JOIN ops.occurrence y ON y.tenant_id = n.tenant_id AND y.id = n.occurrence_id JOIN ops.artifact_provenance p ON p.tenant_id = n.tenant_id AND p.artifact_id = n.evidence_id
     WHERE n.tenant_id = p_tenant AND n.id = (p_q->>'supplier_credit_note_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_post:' || p_tenant::text || ':' || c.delivery::text, 0));
    FOR id IN SELECT x FROM unnest(array_remove(ARRAY[c.bill_open_item_id, c.advance_open_item_id], NULL)) x ORDER BY x::text COLLATE "C" LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:' || p_tenant::text || ':' || id::text, 0));
    END LOOP;
    IF EXISTS (SELECT FROM pur.supplier_credit_reversal r WHERE r.tenant_id = p_tenant AND r.credit_id = c.id) THEN RAISE EXCEPTION 'supplier_credit_already_reversed' USING ERRCODE='23505'; END IF;
    SELECT coalesce(sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END), 0) INTO used FROM fin.open_item_allocation a WHERE a.tenant_id = p_tenant AND a.open_item_id = c.advance_open_item_id;
    IF used <> 0 THEN
        RAISE EXCEPTION 'HELD: SUPPLIER_CREDIT_USED_HELD: a later bill was paid with what the supplier owed by this credit note; re-entry the way back of the use of an advance (C-202)' USING ERRCODE='55000', DETAIL=trim_scale(used)::text; END IF;
    content := jsonb_build_object('action', 'ReverseSupplierCreditNote', 'contract', 'k223.reverse-supplier-credit-note.synthetic.r1', 'tenant_id', p_tenant, 'supplier_credit_note_id', c.id, 'reason', p_q->>'reason',
        'entity_id', c.entity_id, 'supplier_id', c.supplier_id, 'supplier_credit_number', c.supplier_credit_number, 'currency', c.currency, 'amount', trim_scale(c.amount)::text,
        'bill_open_item_id', c.bill_open_item_id, 'bill_amount', trim_scale(c.bill_amount)::text, 'advance_amount', trim_scale(c.advance_amount)::text);
    content := content || jsonb_build_object('journal_id', c.journal_id, 'advance_journal_id', c.advance_journal_id, 'advance_open_item_id', c.advance_open_item_id,
        'bill_outstanding_after', trim_scale((api._open_item_position(p_tenant, c.bill_open_item_id)->>'outstanding')::numeric + c.bill_amount)::text, 'recorded_by', c.recorded_by, 'paper_by', c.paper_by,
        'bills_entered_by', to_jsonb(api._bills_entered_by(p_tenant, ARRAY[c.bill_open_item_id])), 'approval_amount', trim_scale(ceil(c.amount * 1000000) * 0.000001)::text, 'effect_digest', api._payload_hash(content));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content;
END $$;

-- ---------------------------------------------------------------- 4. ReverseSupplierCreditNote
-- Result: the reversal, command_receipt_id, audit_seq, replayed; the stored answer also says what the bill asks for now and the journals.
-- Refusals: 42501 unbound subject, no right, unknown credit note; 23514 reverse_supplier_credit_note_request_invalid; 55000 HELD: SYNTHETIC_CONTEXT_REQUIRED, HELD: tenant not ACTIVE; 23505
--   idempotency_key_reused_by_another_actor, idempotency_key_reused_with_different_payload; the plan's; C1E01 enforcement_held:APPROVAL_INVALID; 23514 payment_same_person.
CREATE FUNCTION api.reverse_supplier_credit_note(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; reqid uuid; e record;
        ent uuid; jid uuid; ajid uuid; aid uuid; at timestamptz; res jsonb; s bigint; rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'reverse_supplier_credit_note_request_invalid' USING ERRCODE='23514', DETAIL='idempotency_key'; END IF;
    q := api._supplier_credit_reversal_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ReverseSupplierCreditNote acts only inside a live synthetic isolation context (K-223); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReverseSupplierCreditNote', 'tenant_id', p_tenant, 'request', q));
    -- authority at the legal entity of the credit note; an unknown one is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    SELECT api._entity_scope(p_tenant, c.entity_id) INTO sc FROM pur.supplier_credit_note c WHERE c.tenant_id = p_tenant AND c.id = (q->>'supplier_credit_note_id')::uuid;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ReverseSupplierCreditNote');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReverseSupplierCreditNote');
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.supplier_credit_reversal.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReverseSupplierCreditNote', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'supplier_credit_reversal_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pur.supplier_credit_reversal'
               AND a.subject_id = (prior.result_projection->>'supplier_credit_reversal_id')::uuid AND a.action_key = 'ReverseSupplierCreditNote'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._supplier_credit_reversal_plan(p_tenant, q);
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    reqid := api._payment_approval(p_tenant, root, 'ReverseSupplierCreditNote', w.actor_id, plan->>'approval_amount', plan->>'currency', plan->>'effect_digest',
               ARRAY[(plan->>'recorded_by')::uuid, (plan->>'paper_by')::uuid] || ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(plan->'bills_entered_by') x));
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ReverseSupplierCreditNote', plan->>'approval_amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp(); ent := (plan->>'entity_id')::uuid;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.supplier_credit_reversal',rid::text,h,w.actor_id,at,at,'RECORDED');
    IF plan->>'journal_id' IS NOT NULL THEN
        jid := api._post_native_journal(p_tenant, ent, occ, 'FIN_JOURNAL', 'pur.supplier_credit:reversal', e.policy_version_id, at, NULL, (plan->>'journal_id')::uuid);
        PERFORM api._aud_context(p_tenant); aid := gen_random_uuid();
    END IF;
    IF plan->>'advance_journal_id' IS NOT NULL THEN
        ajid := api._post_native_journal(p_tenant, ent, occ, 'FIN_JOURNAL', 'pur.supplier_credit_advance:reversal', e.policy_version_id, at, NULL, (plan->>'advance_journal_id')::uuid);
        PERFORM api._aud_context(p_tenant);
    END IF;
    INSERT INTO pur.supplier_credit_reversal (id,tenant_id,credit_id,occurrence_id,review_id,reason,posted_at,journal_id,allocation_id,advance_journal_id)
      VALUES (rid,p_tenant,(q->>'supplier_credit_note_id')::uuid,occ,(SELECT d.id FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = reqid AND d.decision = 'APPROVE' ORDER BY d.reviewed_at DESC, d.id LIMIT 1),
        q->>'reason',at,jid,aid,ajid);
    IF aid IS NOT NULL THEN                                      -- the bill is open again by what the credit note had taken off it
        PERFORM set_config('c10.w3_payment_writer', '1', true);
        INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,supplier_credit_id)
          SELECT aid,p_tenant,1,at,at,a.open_item_id,occ,'pur.supplier_credit:reversal',a.amount,a.id,a.supplier_credit_id FROM fin.open_item_allocation a JOIN pur.supplier_credit_note c ON c.tenant_id = a.tenant_id AND c.id = a.supplier_credit_id
           WHERE a.tenant_id = p_tenant AND a.supplier_credit_id = (q->>'supplier_credit_note_id')::uuid AND a.occurrence_id = c.occurrence_id;
        PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    END IF;
    res := q || jsonb_build_object('supplier_credit_reversal_id', rid, 'supplier_id', plan->>'supplier_id', 'supplier_credit_number', plan->>'supplier_credit_number', 'amount', plan->>'amount', 'currency', plan->>'currency',
             'bill_open_item_id', plan->>'bill_open_item_id', 'bill_amount', plan->>'bill_amount', 'bill_outstanding_after', plan->>'bill_outstanding_after', 'advance_amount', plan->>'advance_amount',
             'journal_ids', to_jsonb(array_remove(ARRAY[jid, ajid], NULL)), 'posted_at', api._instant(at), 'effect_digest', plan->>'effect_digest', 'policy_version_id', e.policy_version_id, 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReverseSupplierCreditNote',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'k223.reverse-supplier-credit-note.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ReverseSupplierCreditNote', 'pur.supplier_credit_reversal', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. the return behind a credit note (C-210): it stays while a note for it stands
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
        IF EXISTS (SELECT FROM pur.supplier_return_line x JOIN pur.supplier_credit_line c ON c.tenant_id = x.tenant_id AND c.return_line_id = x.id WHERE x.tenant_id = NEW.tenant_id AND x.movement_ref = NEW.original_movement_id
                      AND NOT EXISTS (SELECT FROM pur.supplier_credit_reversal v WHERE v.tenant_id = c.tenant_id AND v.credit_id = c.credit_id)) THEN              -- 270: a note that stands
            RAISE EXCEPTION 'HELD: CREDITED_RETURN_REVERSAL_HELD: the supplier gave a credit note for these goods; re-entry the way back of that credit note (ReverseSupplierCreditNote), then of the return' USING ERRCODE='55000'; END IF;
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

-- ---------------------------------------------------------------- 6. the page that asks for the approval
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

-- ---------------------------------------------------------------- 7. ownership and the registry: a new right, open from the start, then K-5
ALTER FUNCTION api._supplier_credit_reversal_plan(uuid,jsonb) OWNER TO c10_definer;
ALTER FUNCTION api.reverse_supplier_credit_note(text,uuid,jsonb,text) OWNER TO c10_definer;
DO $$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._supplier_credit_reversal_request(jsonb)','api._supplier_credit_reversal_plan(uuid,jsonb)','api.reverse_supplier_credit_note(text,uuid,jsonb,text)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', f);
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION api.reverse_supplier_credit_note(text,uuid,jsonb,text) TO c10_app_writer;
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('ReverseSupplierCreditNote','MONETARY','reverse_supplier_credit_note','270','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReverseSupplierCreditNote','MANDATORY','{reverse_supplier_credit_note}','270','B04 ReverseSupplierCreditNote r1 (K-223): synthetic-only, a whole supplier credit note taken back by linked opposites, with another person''s approval');
