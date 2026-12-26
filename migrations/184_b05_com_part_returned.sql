-- 184 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): AcceptReturn, a part of a counter sale comes back.
-- Sources: Master C-043 AcceptReturn, T-079 com.return_case, T-080 com.return_line; H-20.3, H-21.2 (a), H-21.34, K-157 (1), K-158, K-170 (4). Requires 174 to 183.
-- Choices are put to control in K_Corrections.
--
-- What one AcceptReturn does, in one transaction, for some of the goods of a sale of CommitOrder (177), after another person approved it:
--   * each line says how much of which line of the sale comes back, in the unit it was sold in, and what becomes of it:
--       RESTOCK (condition GOOD): the goods lie again where they were sold from, in the lot they came from;
--       DISCARD (condition GOOD or DAMAGED): they are thrown away. No stock moves; their cost goes from the cost of goods to waste, so the loss is seen as a loss.
--   * the cost of goods goes down by exactly the share these goods had in it when they were sold, not by today's average. When the last piece of a line is back,
--     exactly what the line cost has come back: the shares are differences of one running total, so no rounding is left over. The money works the same way;
--   * one journal takes the income, the discount and what the customer owes down together, on the accounts of the sale;
--   * T-079 and T-080 say who took it back, why, who approved, how much of what. Append-only. The sale itself is not changed.
-- A return is a new movement and a new journal that name the line they give back, not a reversal: a reversal takes a whole movement back (118), and here only a part of one comes.
-- Which lot: the server takes the lots of a line in the order they went out, so the earliest date first. Nobody can say which piece came from which lot, and the earlier
--   date is the careful answer.
-- Money: nothing leaves a drawer here. What the customer owes goes down first; what they had paid beyond the goods they keep is owed back and is paid out by
--   RecordVerifiedRefund (185). The database refuses new money on a bill beyond what is left of it, whoever writes it.
-- One sale comes back in one way: a sale with a return is not cancelled whole any more (its other goods come back by AcceptReturn), and a cancelled one takes no return.
-- Who: as CancelOrder (180): the right at the site of the sale and at the workspace's root, and an approval of exactly this by nobody who had a hand in the sale.
-- HELD: serial numbers and a delivery line (neither exists for a counter sale), QUARANTINE and every other disposition (the stock engine keeps AVAILABLE goods only), more than
--   one paper. C-043 asks for evidence_ids; here the list may be empty or absent, as for CancelOrder (K-170 (3)). review_id is optional, as in 180.
-- Lock order: that of 180; the two share the lock of the sale.
-- K-3: replaces api._order_unpaid, api._cancel_order_plan, fin.check_open_item_not_taken_back and api.ui_b04_effect_basis (180), each by body hash.
-- FE-132 pay.refund_case.return_id becomes a real foreign key; that table still takes no row (093). Renumbering: the file name and the two '184' at the end.
-- Tests: tests/b05-part-return-postgres.mjs (receipt key b05_part_return_postgres).

DO $check$ DECLARE x record; BEGIN
    IF to_regclass('com.order_cancellation') IS NULL OR to_regprocedure('api._order_line_costs(uuid,uuid[])') IS NULL THEN RAISE EXCEPTION '184 requires 174 to 183' USING ERRCODE='55000'; END IF;
    IF to_regclass('com.return_case') IS NOT NULL THEN RAISE EXCEPTION '184 expects no return before it' USING ERRCODE='55000'; END IF;
    FOR x IN SELECT * FROM (VALUES
        ('api._order_unpaid(uuid,uuid)', '48fa225330e555a695ff64d186a9e9ce77636e5407aa7274533605337973dba0'),
        ('api._cancel_order_plan(uuid,jsonb)', '7a60f88f8d68485b810f09669d73630828a42abef808ffd0d1f02ed7c6f49299'),
        ('fin.check_open_item_not_taken_back()', '13acf45c1b7abbaa42f4814cd78aaadef234cd002799a64865001aadbf3761c0'),
        ('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)', '40cf6670c477152c74207083c06e846afaac4d46b62cf29c609d8aa9d0c59f86')) v(f, h) LOOP
        IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = x.f::regprocedure) <> x.h THEN
            RAISE EXCEPTION '184 base differs from the reviewed 180 body of %', x.f USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE TABLE com.return_case (                                             -- T-079, and who, the approval, the amounts and the links
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
    order_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000 AND reason ~ '[^[:space:]]'),
    state text NOT NULL CHECK (state = 'ACCEPTED'),
    evidence_id uuid,
    returned_at timestamptz NOT NULL CHECK (isfinite(returned_at)),
    returned_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    approval_request_id uuid NOT NULL,
    approver_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    gross_amount numeric(38,8) NOT NULL CHECK (gross_amount > 0),
    net_amount numeric(38,8) NOT NULL CHECK (net_amount >= 0),
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    journal_id uuid NOT NULL,
    command_receipt_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    CONSTRAINT return_case_updated_after_created CHECK (updated_at >= created_at),
    CONSTRAINT return_case_net_within CHECK (net_amount <= gross_amount),
    CONSTRAINT return_case_other_approver CHECK (approver_id <> returned_by),
    CONSTRAINT return_case_one_approval UNIQUE (tenant_id, approval_request_id),
    CONSTRAINT return_case_one_occurrence UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT return_case_one_journal UNIQUE (tenant_id, journal_id),
    CONSTRAINT return_case_one_receipt UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, order_id) REFERENCES com.customer_order(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, approval_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX return_case_order ON com.return_case (tenant_id, order_id);
CREATE INDEX return_case_evidence ON com.return_case (tenant_id, evidence_id);
CREATE INDEX return_case_day ON com.return_case (tenant_id, returned_at);
CREATE INDEX return_case_by ON com.return_case (returned_by);
CREATE INDEX return_case_approver ON com.return_case (approver_id);
CREATE INDEX return_case_marker ON com.return_case (synthetic_marker_id);

CREATE TABLE com.return_line (                                             -- T-080, and the shares of the line of the sale
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    parent_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    original_line_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CHECK (qty > 0),
    uom_id uuid NOT NULL,
    condition text NOT NULL CHECK (condition IN ('GOOD','DAMAGED')),
    disposition text NOT NULL CHECK (disposition IN ('RESTOCK','DISCARD')),
    gross_amount numeric(38,8) NOT NULL CHECK (gross_amount > 0),
    net_amount numeric(38,8) NOT NULL CHECK (net_amount >= 0),
    cost_amount numeric(38,8) NOT NULL CHECK (cost_amount > 0),
    UNIQUE (tenant_id, id),
    CONSTRAINT return_line_one_number UNIQUE (tenant_id, parent_id, line_no),
    CONSTRAINT return_line_net_within CHECK (net_amount <= gross_amount),
    CONSTRAINT return_line_damaged_not_sold_again CHECK (disposition = 'DISCARD' OR condition = 'GOOD'),
    FOREIGN KEY (tenant_id, parent_id) REFERENCES com.return_case(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, original_line_id) REFERENCES com.order_line(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX return_line_original ON com.return_line (tenant_id, original_line_id);
CREATE INDEX return_line_uom ON com.return_line (tenant_id, uom_id);

-- the second line behind the writer: goods come back once, of the sale the return names, in the unit they were sold in
CREATE FUNCTION com.check_return_line() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE l com.order_line;
BEGIN
    SELECT x.* INTO l FROM com.order_line x JOIN com.return_case r ON r.tenant_id = x.tenant_id AND r.order_id = x.order_id
     WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.original_line_id AND r.id = NEW.parent_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'return_line_of_another_sale' USING ERRCODE='23514'; END IF;
    IF l.uom_id <> NEW.uom_id THEN RAISE EXCEPTION 'return_unit_mismatch' USING ERRCODE='23514'; END IF;
    IF NEW.qty + coalesce((SELECT sum(x.qty) FROM com.return_line x WHERE x.tenant_id = NEW.tenant_id AND x.original_line_id = l.id), 0) > l.qty THEN
        RAISE EXCEPTION 'return_more_than_sold' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
-- ... and a sale comes back whole or in parts, not in both ways
CREATE FUNCTION com.check_sale_comes_back_one_way() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('com.order_cancellation:'||NEW.tenant_id::text||':'||NEW.order_id::text, 0));
    IF TG_TABLE_NAME = 'return_case' THEN
        IF EXISTS (SELECT FROM com.order_cancellation c WHERE c.tenant_id = NEW.tenant_id AND c.order_id = NEW.order_id) THEN RAISE EXCEPTION 'order_already_cancelled' USING ERRCODE='23505'; END IF;
    ELSIF EXISTS (SELECT FROM com.return_case r WHERE r.tenant_id = NEW.tenant_id AND r.order_id = NEW.order_id) THEN RAISE EXCEPTION 'order_partly_returned' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION com.check_return_line(), com.check_sale_comes_back_one_way() FROM PUBLIC;
CREATE TRIGGER check_return_line BEFORE INSERT ON com.return_line FOR EACH ROW EXECUTE FUNCTION com.check_return_line();
CREATE TRIGGER check_sale_comes_back_one_way BEFORE INSERT ON com.return_case FOR EACH ROW EXECUTE FUNCTION com.check_sale_comes_back_one_way();
CREATE TRIGGER check_sale_comes_back_one_way BEFORE INSERT ON com.order_cancellation FOR EACH ROW EXECUTE FUNCTION com.check_sale_comes_back_one_way();

-- the link that waited for this table (its own hold stays: no producer is added here)
ALTER TABLE pay.refund_case DROP CONSTRAINT refund_case_return_id_closed,
    ADD CONSTRAINT refund_case_return_id_fkey FOREIGN KEY (tenant_id, return_id) REFERENCES com.return_case(tenant_id, id) ON DELETE RESTRICT;   -- FE-132
CREATE INDEX refund_case_return_id_idx ON pay.refund_case (tenant_id, return_id);

DO $guard$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['return_case','return_line'] LOOP
        EXECUTE format('CREATE TRIGGER guard_com_producer BEFORE INSERT ON com.%I FOR EACH ROW EXECUTE FUNCTION com.guard_com_producer()', t);
        EXECUTE format('CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON com.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE com.%I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON com.%I FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT, INSERT ON com.%I TO c10_definer', t);
    END LOOP;
END $guard$;
CREATE POLICY c10_definer_select ON com.return_case FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = (SELECT sas.live_synthetic_marker()));
CREATE POLICY c10_definer_insert ON com.return_case FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_select ON com.return_line FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_insert ON com.return_line FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);

-- ---------------------------------------------------------------- 2. what is left of a bill
-- what the goods that came back took off a bill; 0 for every bill that is not a customer's
CREATE FUNCTION com.bill_returned(p_tenant uuid, p_open_item uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(sum(r.net_amount), 0) FROM com.customer_order o JOIN com.return_case r ON r.tenant_id = o.tenant_id AND r.order_id = o.id WHERE o.tenant_id = p_tenant AND o.open_item_id = p_open_item
$$;
REVOKE ALL ON FUNCTION com.bill_returned(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION com.bill_returned(uuid,uuid) TO c10_definer;

-- 180: no new money on a bill that was taken back; and none beyond what is left of one
CREATE OR REPLACE FUNCTION fin.check_open_item_not_taken_back() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE back numeric;
BEGIN
    IF fin.open_item_taken_back(NEW.tenant_id, NEW.open_item_id) THEN RAISE EXCEPTION 'open_item_taken_back' USING ERRCODE='23514'; END IF;
    back := com.bill_returned(NEW.tenant_id, NEW.open_item_id);
    IF back > 0 AND NEW.amount + back + (SELECT coalesce(sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END), 0) FROM fin.open_item_allocation a
                                          WHERE a.tenant_id = NEW.tenant_id AND a.open_item_id = NEW.open_item_id)
                    > (SELECT i.original_amount FROM fin.open_item i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.open_item_id) THEN
        RAISE EXCEPTION 'open_item_over_allocated' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;

-- what a customer still has to pay for an order (177, 180): less what came back, and never below 0
CREATE OR REPLACE FUNCTION api._order_unpaid(p_tenant uuid, p_open_item uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce((SELECT CASE WHEN fin.open_item_taken_back(p_tenant, i.id) THEN 0 ELSE
                              greatest(i.original_amount - com.bill_returned(p_tenant, i.id) - coalesce((SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END)
                                                              FROM fin.open_item_allocation a WHERE a.tenant_id = p_tenant AND a.open_item_id = i.id), 0), 0) END
                       FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = p_open_item), 0)
$$;

-- 180: a whole sale is taken back, and only a whole one
CREATE OR REPLACE FUNCTION api._cancel_order_plan(p_tenant uuid, q jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE o com.customer_order; r jsonb := q - 'review_id'; amt text; mv jsonb;
BEGIN
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id = p_tenant AND x.id = (q->>'order_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'cancel_order_unknown' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM com.order_cancellation c WHERE c.tenant_id = p_tenant AND c.order_id = o.id) THEN RAISE EXCEPTION 'order_already_cancelled' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM com.return_case r WHERE r.tenant_id = p_tenant AND r.order_id = o.id) THEN RAISE EXCEPTION 'order_partly_returned' USING ERRCODE='23514'; END IF;
    IF q ? 'evidence_id' AND NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'cancel_order_evidence_unknown' USING ERRCODE='23503'; END IF;
    amt := trim_scale(o.net_amount)::text;
    SELECT jsonb_agg(m.id ORDER BY m.movement_slot COLLATE "C") INTO mv FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.occurrence_id = o.occurrence_id;
    RETURN jsonb_build_object('request', r, 'amount', amt, 'currency', o.currency, 'effect_digest', api._payload_hash(jsonb_build_object('action', 'CancelOrder', 'tenant_id', p_tenant,
             'request', r, 'amount', amt, 'currency', o.currency, 'journal_id', o.journal_id, 'movements', mv)));
END $$;

-- ---------------------------------------------------------------- 3. the request and the plan (private)
-- C-043 in one form (pure: it reads no table). 23514 accept_return_request_invalid, DETAIL the member; for a line 'line N: member'.
CREATE FUNCTION api._accept_return_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; l jsonb; n int := 0; lines jsonb := '[]'::jsonb; held text;
BEGIN
    SELECT x INTO bad FROM jsonb_object_keys(q) x WHERE x NOT IN ('order_id','return_lines','reason','evidence_ids','review_id') ORDER BY x LIMIT 1;
    bad := coalesce(bad, CASE WHEN ops._s4_uuid(q->'order_id') IS NOT TRUE THEN 'order_id'
        WHEN jsonb_typeof(q->'return_lines') IS DISTINCT FROM 'array' OR jsonb_array_length(q->'return_lines') NOT BETWEEN 1 AND 1000 THEN 'return_lines'
        WHEN NOT coalesce(jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000 AND q->>'reason' ~ '[^[:space:]]', false) THEN 'reason'
        WHEN q ? 'evidence_ids' AND (jsonb_typeof(q->'evidence_ids') <> 'array' OR EXISTS (SELECT FROM jsonb_path_query(q, 'strict $.evidence_ids[*]', silent => true) e WHERE ops._s4_uuid(e) IS NOT TRUE)) THEN 'evidence_ids'
        WHEN q ? 'review_id' AND ops._s4_uuid(q->'review_id') IS NOT TRUE THEN 'review_id' END);
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'accept_return_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    FOR l IN SELECT e FROM jsonb_array_elements(q->'return_lines') WITH ORDINALITY y(e, o) ORDER BY o LOOP
        n := n + 1;
        IF jsonb_typeof(l) <> 'object' THEN RAISE EXCEPTION 'accept_return_request_invalid' USING ERRCODE='23514', DETAIL='line '||n; END IF;
        SELECT x INTO bad FROM jsonb_object_keys(l) x WHERE x NOT IN ('original_line_id','qty','uom_id','condition','disposition','serial_ids','original_delivery_line_id') ORDER BY x LIMIT 1;
        bad := coalesce(bad, CASE WHEN ops._s4_uuid(l->'original_line_id') IS NOT TRUE THEN 'original_line_id'
            WHEN NOT coalesce(jsonb_typeof(l->'qty') = 'string' AND l->>'qty' COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})(\.[0-9]{1,12})?$' AND l->>'qty' COLLATE "C" ~ '[1-9]', false) THEN 'qty'
            WHEN ops._s4_uuid(l->'uom_id') IS NOT TRUE THEN 'uom_id'
            WHEN NOT coalesce(l->>'condition' IN ('GOOD','DAMAGED') AND jsonb_typeof(l->'condition') = 'string', false) THEN 'condition'
            WHEN NOT coalesce(jsonb_typeof(l->'disposition') = 'string' AND l->>'disposition' COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$', false) THEN 'disposition' END);
        IF bad IS NOT NULL THEN RAISE EXCEPTION 'accept_return_request_invalid' USING ERRCODE='23514', DETAIL='line '||n||': '||bad; END IF;
        held := coalesce(held, CASE WHEN l ? 'serial_ids' THEN 'serial_ids' WHEN l ? 'original_delivery_line_id' THEN 'original_delivery_line_id' WHEN l->>'disposition' NOT IN ('RESTOCK','DISCARD') THEN 'disposition '||(l->>'disposition') END);
        IF l->>'disposition' = 'RESTOCK' AND l->>'condition' <> 'GOOD' THEN RAISE EXCEPTION 'return_damaged_not_sold_again' USING ERRCODE='23514', DETAIL='line '||n; END IF;
        lines := lines || jsonb_build_object('original_line_id', lower(l->>'original_line_id'), 'qty', trim_scale((l->>'qty')::numeric)::text, 'uom_id', lower(l->>'uom_id'), 'condition', l->'condition', 'disposition', l->'disposition');
    END LOOP;
    IF jsonb_array_length(coalesce(q->'evidence_ids', '[]')) > 1 THEN held := coalesce(held, 'evidence_ids (more than one)'); END IF;
    IF held IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: RETURN_MEMBER_HELD: AcceptReturn r1 does not carry %; re-entry the card of that member', held USING ERRCODE='55000'; END IF;
    RETURN jsonb_strip_nulls(jsonb_build_object('order_id', lower(q->>'order_id'), 'return_lines', lines, 'reason', q->>'reason',
             'evidence_ids', CASE WHEN jsonb_array_length(coalesce(q->'evidence_ids', '[]')) = 1 THEN jsonb_build_array(lower(q#>>'{evidence_ids,0}')) END, 'review_id', lower(q->>'review_id')));
END $$;

-- What an approval is asked for: {request (without review_id), amount (what goes off the bill), gross, currency, lines, effect_digest}. Each line: {line_no, line (its id), item_id, before,
--   gross, net, cost, parts: [{movement_id, lot_id, uom_id, qty, value}]}. Before is how much of the line had come back until then: one piece more is
--   another return, and needs an approval of its own. A part is what comes back of one movement of the sale. The digest names all of it.
-- 23503 return_order_unknown; 23505 order_already_cancelled; 23503 return_evidence_unknown; per line (DETAIL 'line N'): 23503 return_line_unknown; 23514 return_unit_mismatch,
--   return_qty_precision, return_more_than_sold (DETAIL also what is left), return_qty_too_small, stock_conversion_inexact.
CREATE FUNCTION api._accept_return_plan(p_tenant uuid, q jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE o com.customer_order; ol com.order_line; r jsonb := q - 'review_id'; l jsonb; n int := 0; seen jsonb := '{}'::jsonb; was numeric; now_ numeric; qt numeric; g numeric; d numeric; net numeric; tot_g numeric := 0; tot_n numeric := 0;
        m record; whole numeric; a numeric; b numeric; c0 numeric; lo numeric; hi numeric; v numeric; cost numeric; parts jsonb; lines jsonb := '[]'::jsonb; E12 constant numeric := 1000000000000;
BEGIN
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id = p_tenant AND x.id = (q->>'order_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'return_order_unknown' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM com.order_cancellation c WHERE c.tenant_id = p_tenant AND c.order_id = o.id) THEN RAISE EXCEPTION 'order_already_cancelled' USING ERRCODE='23505'; END IF;
    IF q ? 'evidence_ids' AND NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q#>>'{evidence_ids,0}')::uuid) THEN
        RAISE EXCEPTION 'return_evidence_unknown' USING ERRCODE='23503'; END IF;
    FOR l IN SELECT e FROM jsonb_array_elements(q->'return_lines') WITH ORDINALITY y(e, k) ORDER BY k LOOP
        n := n + 1; qt := (l->>'qty')::numeric;
        SELECT x.* INTO ol FROM com.order_line x WHERE x.tenant_id = p_tenant AND x.order_id = o.id AND x.id = (l->>'original_line_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'return_line_unknown' USING ERRCODE='23503', DETAIL='line '||n; END IF;
        IF ol.uom_id <> (l->>'uom_id')::uuid THEN RAISE EXCEPTION 'return_unit_mismatch' USING ERRCODE='23514', DETAIL='line '||n; END IF;
        IF scale(qt) > (SELECT u.precision FROM mdm.unit u WHERE u.tenant_id = p_tenant AND u.id = ol.uom_id) THEN RAISE EXCEPTION 'return_qty_precision' USING ERRCODE='23514', DETAIL='line '||n; END IF;
        was := coalesce((seen->>ol.id::text)::numeric, (SELECT sum(x.qty) FROM com.return_line x WHERE x.tenant_id = p_tenant AND x.original_line_id = ol.id), 0); now_ := was + qt;
        IF now_ > ol.qty THEN RAISE EXCEPTION 'return_more_than_sold' USING ERRCODE='23514', DETAIL='line '||n||': '||trim_scale(ol.qty - was)::text; END IF;
        seen := seen || jsonb_build_object(ol.id::text, now_::text);
        -- shares of one running total, so that all shares together are the whole
        net := round(ol.net_amount * now_ / ol.qty, 2) - round(ol.net_amount * was / ol.qty, 2);
        d := round(ol.discount * now_ / ol.qty, 2) - round(ol.discount * was / ol.qty, 2); g := net + d;
        -- the goods of this line as they went out, first lot first
        SELECT sum(x.qty) INTO whole FROM inv.movement x WHERE x.tenant_id = p_tenant AND x.occurrence_id = o.occurrence_id AND split_part(split_part(x.movement_slot, ':', 2), '.', 1) = ol.line_no::text;
        IF mod(was * whole * E12, ol.qty) <> 0 OR mod(now_ * whole * E12, ol.qty) <> 0 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514', DETAIL='line '||n; END IF;
        a := div(was * whole * E12, ol.qty) * 0.000000000001; b := div(now_ * whole * E12, ol.qty) * 0.000000000001;
        c0 := 0; cost := 0; parts := '[]'::jsonb;
        FOR m IN SELECT x.id, x.qty, x.uom_id, k.lot_id, c.base_value FROM inv.movement x JOIN inv.stock_account k ON k.tenant_id = p_tenant AND k.id = x.from_account_id JOIN fin.cost_layer c ON c.tenant_id = p_tenant AND c.movement_id = x.id
                  WHERE x.tenant_id = p_tenant AND x.occurrence_id = o.occurrence_id AND split_part(split_part(x.movement_slot, ':', 2), '.', 1) = ol.line_no::text
                  ORDER BY coalesce(nullif(split_part(split_part(x.movement_slot, ':', 2), '.', 2), '')::int, 0) LOOP
            lo := greatest(a, c0) - c0; hi := least(b, c0 + m.qty) - c0;
            IF hi > lo THEN
                v := round(m.base_value * hi / m.qty, 8) - round(m.base_value * lo / m.qty, 8);
                IF v <= 0 THEN RAISE EXCEPTION 'return_qty_too_small' USING ERRCODE='23514', DETAIL='line '||n; END IF;
                cost := cost + v;
                parts := parts || jsonb_strip_nulls(jsonb_build_object('movement_id', m.id, 'lot_id', m.lot_id, 'uom_id', m.uom_id, 'qty', trim_scale(hi - lo)::text, 'value', trim_scale(v)::text)); END IF;
            c0 := c0 + m.qty;
        END LOOP;
        IF g <= 0 OR cost <= 0 THEN RAISE EXCEPTION 'return_qty_too_small' USING ERRCODE='23514', DETAIL='line '||n; END IF;
        tot_g := tot_g + g; tot_n := tot_n + net;
        lines := lines || jsonb_build_object('line_no', ol.line_no, 'line', ol.id, 'item_id', ol.item_id, 'before', trim_scale(was)::text, 'gross', trim_scale(g)::text, 'net', trim_scale(net)::text, 'cost', trim_scale(cost)::text, 'parts', parts);
    END LOOP;
    RETURN jsonb_build_object('request', r, 'amount', trim_scale(tot_n)::text, 'gross', trim_scale(tot_g)::text, 'currency', o.currency, 'lines', lines, 'effect_digest', api._payload_hash(jsonb_build_object(
             'action', 'AcceptReturn', 'tenant_id', p_tenant, 'request', r, 'amount', trim_scale(tot_n)::text, 'currency', o.currency, 'journal_id', o.journal_id, 'lines', lines)));
END $$;

-- ---------------------------------------------------------------- 4. AcceptReturn (C-043)
-- Result: return_id, order_id, amount (what went off the bill), command_receipt_id, audit_seq, replayed. The receipt's projection is the Master's: {return_id, movement_ids, journal_ids}.
-- Refusals after authority (an unknown sale is refused as authority), in this order: 23514 accept_return_request_invalid (DETAIL), return_damaged_not_sold_again; 55000
--   RETURN_MEMBER_HELD, SYNTHETIC_CONTEXT_REQUIRED; under the key the stored result or 23505; those of the plan; C1E01 (no approval of exactly this); 23514 accept_return_same_person,
--   accept_return_review_mismatch; those of 055/056; 55000 ACCOUNT_ROLE_UNASSIGNED (STOCK_WASTE, only for goods thrown away); those of the two engines (DETAIL 'line N').
CREATE FUNCTION api.accept_return(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (return_id uuid, order_id uuid, amount text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; mk uuid; o com.customer_order; plan jsonb;
        no uuid[]; reqid uuid; v record; e record; l record; pt jsonb; bs record; cogs uuid; waste uuid; revn uuid; disc uuid; recv uuid; n int := 0; k int; mv jsonb; mvs jsonb := '[]'::jsonb; jl jsonb := '[]'::jsonb; js jsonb;
        jid uuid; net numeric; gross numeric; at timestamptz; res jsonb; s bigint; es text; msg text; det text; hin text; cid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$', false) THEN
        RAISE EXCEPTION 'accept_return_request_invalid' USING ERRCODE='23514'; END IF;
    IF ops._s4_uuid(q->'order_id') IS NOT TRUE THEN RAISE EXCEPTION 'accept_return_request_invalid' USING ERRCODE='23514', DETAIL='order_id'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    -- authority at the site of the sale; an unknown sale is refused as authority
    PERFORM api._aud_context(p_tenant);
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id = p_tenant AND x.id = (q->>'order_id')::uuid;
    SELECT x.id INTO sc FROM iam.scope_registry x WHERE x.tenant_id = p_tenant AND x.site_id = o.site_id AND x.scope_kind = 'SITE' AND x.valid_to IS NULL;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'AcceptReturn');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('AcceptReturn');
    q := api._accept_return_request(q);
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: AcceptReturn acts only inside a live synthetic isolation context; re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'AcceptReturn', 'tenant_id', p_tenant, 'request', q));
    PERFORM pg_advisory_xact_lock(hashtextextended('com.return_case.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'AcceptReturn',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT c.id, c.order_id, trim_scale(c.net_amount)::text, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='com.return_case' AND a.subject_id=c.id AND a.action_key='AcceptReturn'), true
          FROM com.return_case c WHERE c.tenant_id=p_tenant AND c.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;

    -- ---------------------------------------------------------- the sale, its goods and its bill, each under its lock, in the order of 180
    PERFORM pg_advisory_xact_lock(hashtextextended('com.order_cancellation:'||p_tenant::text||':'||o.id::text, 0));
    PERFORM api._lock_stock_pools(p_tenant, o.entity_id, o.business_id, o.site_id, ARRAY(SELECT x.item_id FROM com.order_line x WHERE x.tenant_id=p_tenant AND x.order_id=o.id));
    IF o.open_item_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||o.open_item_id::text, 0)); END IF;
    plan := api._accept_return_plan(p_tenant, q); net := (plan->>'amount')::numeric; gross := (plan->>'gross')::numeric;

    -- ---------------------------------------------------------- the approval: of exactly this, by somebody who had no hand in the sale
    no := ARRAY[w.actor_id] || com.sale_hands(p_tenant, o.id);
    root := mdm._tenant_root(p_tenant);
    reqid := api._approved_request_without(p_tenant, root, 'AcceptReturn', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest', no);
    IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT (array_agg(d.reviewer_id ORDER BY d.reviewed_at DESC, d.id))[1] AS approver, bool_or(d.reviewer_id = ANY (no)) AS involved, bool_or(d.id = (q->>'review_id')::uuid) AS named INTO v
      FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=reqid AND d.decision='APPROVE';
    IF v.involved IS NOT FALSE THEN RAISE EXCEPTION 'accept_return_same_person' USING ERRCODE='23514', DETAIL='approval'; END IF;
    IF q ? 'review_id' AND v.named IS NOT TRUE THEN RAISE EXCEPTION 'accept_return_review_mismatch' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'AcceptReturn', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);

    -- ---------------------------------------------------------- the accounts of the sale; a return changes no account
    SELECT x.account_id INTO cogs FROM fin.journal j JOIN fin.journal_line x ON x.tenant_id=j.tenant_id AND x.journal_id=j.id
     WHERE j.tenant_id=p_tenant AND j.occurrence_id=o.occurrence_id AND j.id<>o.journal_id AND x.debit_base>0 LIMIT 1;
    SELECT (array_agg(x.account_id) FILTER (WHERE x.credit_base>0))[1], (array_agg(x.account_id) FILTER (WHERE x.id=i.journal_line_id))[1], (array_agg(x.account_id) FILTER (WHERE x.debit_base>0 AND x.id IS DISTINCT FROM i.journal_line_id))[1]
      INTO revn, recv, disc FROM fin.journal_line x LEFT JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=o.open_item_id WHERE x.tenant_id=p_tenant AND x.journal_id=o.journal_id;
    at := clock_timestamp();
    IF q->'return_lines' @> '[{"disposition":"DISCARD"}]' THEN waste := api._account_role_at(p_tenant, o.entity_id, o.business_id, 'STOCK_WASTE', at); END IF;

    -- ---------------------------------------------------------- write: the goods and their cost line by line, the income and the bill, the return
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'com.return_case',cid::text,h,w.actor_id,at,at,'RECORDED');
    js := '[]'::jsonb;
    BEGIN
        FOR l IN SELECT x.o, x.p, r.r FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY x(p, o) JOIN jsonb_array_elements(q->'return_lines') WITH ORDINALITY r(r, o) ON r.o=x.o ORDER BY x.o LOOP
            n := l.o;
            IF l.r->>'disposition' = 'DISCARD' THEN
                jid := api._post_native_journal(p_tenant, o.entity_id, occ, 'FIN_JOURNAL', 'com.return_waste:'||n, e.policy_version_id, at,
                         api._w3_two_lines(waste::text, cogs::text, o.business_id::text, o.site_id::text, l.p->>'cost', o.currency), NULL);
                PERFORM api._aud_context(p_tenant);
                js := js || to_jsonb(jid);
            ELSE
                k := 0;
                FOR pt IN SELECT y FROM jsonb_array_elements(l.p->'parts') WITH ORDINALITY t(y, z) ORDER BY z LOOP
                    k := k + 1;
                    SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, o.entity_id, o.business_id, (l.p->>'item_id')::uuid, o.site_id);
                    mv := api._post_stock_movement(p_tenant, occ, 'com.return_line:'||n||'.'||k, e.policy_version_id, at, jsonb_strip_nulls(jsonb_build_object('direction','RECEIPT','entity_id',o.entity_id,
                            'business_id',o.business_id,'location_id',o.location_id,'item_id',l.p->>'item_id','uom_id',pt->>'uom_id','qty',pt->>'qty','value',pt->>'value','lot_id',pt->>'lot_id',
                            'inventory_account_id',bs.inventory_account_id,'offset_account_id',cogs,'method_version_ref',bs.method_version_ref)), NULL);
                    PERFORM api._aud_context(p_tenant);
                    mvs := mvs || (mv->'movement_id'); js := js || (mv->'journal_id');
                END LOOP;
            END IF;
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS es = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = es, MESSAGE = msg, DETAIL = 'line '||n||coalesce(': '||nullif(det, ''), ''), HINT = coalesce(hin, '');
    END;
    jl := jl || jsonb_build_object('account_id',revn,'side','DEBIT','transaction_amount',trim_scale(gross)::text);
    IF gross > net THEN jl := jl || jsonb_build_object('account_id',disc,'side','CREDIT','transaction_amount',trim_scale(gross-net)::text); END IF;
    IF net > 0 THEN jl := jl || jsonb_build_object('account_id',recv,'side','CREDIT','transaction_amount',trim_scale(net)::text); END IF;
    jid := api._post_native_journal(p_tenant, o.entity_id, occ, 'FIN_JOURNAL', 'com.sale_returned', e.policy_version_id, at,
             (SELECT jsonb_agg(y || jsonb_build_object('business_id',o.business_id,'site_id',o.site_id,'currency',o.currency,'fx_rate','1') ORDER BY z) FROM jsonb_array_elements(jl) WITH ORDINALITY t(y, z)), NULL);
    PERFORM api._aud_context(p_tenant);
    res := jsonb_build_object('return_id', cid, 'movement_ids', mvs, 'journal_ids', jsonb_build_array(jid) || js);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'AcceptReturn',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c43.accept-return.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO com.return_case (id,tenant_id,version,created_at,updated_at,order_id,occurrence_id,reason,state,evidence_id,returned_at,returned_by,approval_request_id,approver_id,gross_amount,net_amount,currency,journal_id,command_receipt_id,synthetic_marker_id)
      VALUES (cid,p_tenant,1,at,at,o.id,occ,q->>'reason','ACCEPTED',(q#>>'{evidence_ids,0}')::uuid,at,w.actor_id,reqid,v.approver,gross,net,o.currency,jid,rcp,mk);
    INSERT INTO com.return_line (id,tenant_id,parent_id,line_no,original_line_id,qty,uom_id,condition,disposition,gross_amount,net_amount,cost_amount)
      SELECT gen_random_uuid(),p_tenant,cid,x.o,(x.p->>'line')::uuid,(r.r->>'qty')::numeric,(r.r->>'uom_id')::uuid,r.r->>'condition',r.r->>'disposition',(x.p->>'gross')::numeric,(x.p->>'net')::numeric,(x.p->>'cost')::numeric
        FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY x(p, o) JOIN jsonb_array_elements(q->'return_lines') WITH ORDINALITY r(r, o) ON r.o=x.o ORDER BY x.o;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'AcceptReturn', 'com.return_case', cid, h);
    RETURN QUERY SELECT cid, o.id, trim_scale(net)::text, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. what an approval is asked for: the 180 body, and one more action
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
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','RecordDirectPurchase','RecordDisposition','ApproveCountAdjustment','RecordOperatingExpense','CancelOrder','AcceptReturn') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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
        -- within the order the command asks for no approval, so none is opened
        IF jsonb_array_length(plan->'above_order') = 0 THEN RAISE EXCEPTION 'receipt_needs_no_approval' USING ERRCODE='23514'; END IF;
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
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'AcceptReturn' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods come back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._accept_return_plan(p_tenant, api._accept_return_request(q));
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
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

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._accept_return_request(jsonb)','api._accept_return_plan(uuid,jsonb)','api.accept_return(text,uuid,jsonb,text)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;
GRANT EXECUTE ON FUNCTION api.accept_return(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 6. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('AcceptReturn','MONETARY','accept_return','184','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('AcceptReturn','MANDATORY','{accept_return}','184','L2-sale C-043 AcceptReturn r1: synthetic-only part of a counter sale taken back, stock or waste, cost, income and receivable in one transaction');
