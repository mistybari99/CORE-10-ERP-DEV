-- 143 PROVISIONAL NUMBER (card W4 #180, lane L2, C10-PURCHASE), stacked on 140 (bank accounts). The final number is set on
-- issue #113 by the Integrator.
-- The private cash shift engine: a cashier's drawer from its counted opening to its counted close, cash handed over, and the posting of a
-- counted shortage or excess after another person approved it. It opens no public command.
-- Sources: control's ruling K-146 (all points, 2026-12-24); Center BP_Command_Fields C-201 ManageCashShift (rows 5309-5335: "One active shift
-- per drawer/custodian policy; opening float and closing count distinct; variance review ... No extra cash recognition from count alone", "no
-- balancing plug"), C-052 RecordCashHandover (rows 1390-1417: "Actual holder and amount verified; distinct parties; no fabricated
-- acknowledgement"); T-298, T-299 as built in 092; H-16.21 (3) (day close = every shift closed plus a read); H-20.3; H-21.2(a).
--
-- What this migration opens, and only that:
--   * pay.cash_shift and pay.cash_custody (092, slice S8) lose their physical CHECK (false). pay.cash_shift is written once, at OPEN; what
--     happens to a shift afterwards is a row of the new append-only pay.cash_shift_event. Their only producers are the private writers below
--     (c10_definer with a transaction-local flag; any other INSERT is 55000).
--   * pay.tender.cash_shift_id exists from here on and is held empty until the cash payment writer (the next migration of this card).
--
-- How it works:
--   * The drawer is a person's: one active shift per site and custodian. "Expected" is computed, never typed: opening count + cash tenders in
--     - cash tenders out - handovers out + handovers in. The close stores what was counted beside what was expected, and that is all: a count
--     recognizes no cash and posts nothing.
--   * OPEN keeps what the same person's last close at this site counted beside the new float (K-155 (4)). A difference above the setting puts the shift on
--     HOLD at once (event 1, by the opener), and another person releases it. The setting ships empty, and then ANY difference does. The setting in force is
--     stored with every OPEN and CLOSE.
--   * HOLD freezes a shift: no handover, no tender, no close until RELEASE by a person who is neither the one who held it nor the custodian.
--   * A CLOSE whose difference is above the setting the caller passes (it ships empty) is stored HELD instead of CLOSED, with the same facts,
--     and becomes CLOSED by the same kind of RELEASE.
--   * A shortage or an excess reaches the ledger only through api._post_cash_count_difference, only after CLOSED, once per shift, approved by a
--     person who is neither the custodian nor the one who counted (K-155 (5)): shortage Dr over/short / Cr cash, excess Dr cash / Cr over/short, at the
--     shift's own business and site, dated at the count; when the count's period is closed since, dated at the approval (K-155 (7)).
--   * A handover moves custody, not money: it is between two drawers, or a drawer and a safe, of one site. Both ends stay in the site's cash
--     account, so it has no journal. No drawer gives more than it held at that moment and ever after, by the dates of its records.
-- Decisions beyond the ruling (G-15.1), for control to confirm: a fourth event kind DIFFERENCE keeps who approved the posting and makes it one
--   per shift; a RELEASE is also refused to the custodian; cash_ledger_account_id on the shift (all shifts of a site use one cash account, and that
--   account is never a bank's or a supplier advance); to_cash_shift_id beside the ruled cash_shift_id, because a handover between two drawers
--   touches two shifts; a custodian with a HELD close may open a new shift, as the ruling says ("while a shift without CLOSE exists").
-- Fail closed (55000 HELD, each with its re-entry): another currency than the site's entity's base; a handover with no active shift at either
--   end, between two sites, with several evidence documents or for a diversion case; a custodian who is a worker without a login (hr.worker).
-- For the caller: p_actor is the person the command authenticated; the engine compares persons but proves no authority. The cash and
--   over/short accounts come from the caller (CASH_OVER_SHORT: fin.account_role_assignment, K-149 (1), lane L1; no role names the cash
--   account yet). Each writer answers for its own effects on an occurrence; one occurrence per action is the command's part.
-- As ruled in K-155, on later cards: the receiver of a handover does not confirm it yet; a safe has no balance of its own, so cash that a safe gives is not
--   checked against what it holds (a safe is any location of the site: org.location.kind is free text). An opening difference is stored and released by a
--   second person, but posts no journal yet: the ruling names none (K-162 (4)). The float is compared with the same cashier's last count only: when another
--   cashier opens with less than the first one left, nobody is asked. The drawer of a cashier whose membership ended can be closed by another person, but not emptied (K-161 (9)).
-- Still HELD here, on purpose: ManageCashShift, RecordCashHandover, RecordCashTender and ResolveDiversion stay their stubs, K-1 HELD, no K-5
--   row; the evidence pair CASH_COUNT_SHEET (K-146 (2): until it lands an artifact only has to exist); customer cash (B05).

DO $$ BEGIN
    IF to_regclass('pay.cash_shift') IS NULL OR to_regclass('pay.cash_custody') IS NULL OR to_regprocedure('org.site_state(uuid,uuid,timestamptz)') IS NULL
       OR to_regprocedure('api._post_supplier_payment(uuid,uuid,uuid,jsonb,jsonb,jsonb)') IS NULL OR to_regprocedure('api.register_bank_account(text,uuid,jsonb,text)') IS NULL THEN
        RAISE EXCEPTION 'the cash shift engine requires 092 cash storage, the supplier payment engine and bank accounts' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM pay.cash_shift) OR EXISTS (SELECT FROM pay.cash_custody) THEN
        RAISE EXCEPTION 'the cash shift engine expects empty shifts and custody (092 held them physically)' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 0. the holds lifted, the ruled storage, the producer guards
ALTER TABLE pay.cash_shift DROP CONSTRAINT cash_shift_unadmitted,
    ADD COLUMN evidence_id uuid NOT NULL,
    ADD COLUMN occurrence_id uuid NOT NULL,
    ADD COLUMN actor_id uuid NOT NULL,
    ADD COLUMN cash_ledger_account_id uuid NOT NULL,
    ADD COLUMN previous_count numeric(38,8) CHECK (previous_count >= 0),       -- what this person's last close here counted; NULL for the first shift
    ADD COLUMN difference_limit numeric(38,8) CHECK (difference_limit >= 0),   -- the setting in force; NULL when it was empty
    ADD COLUMN basis_digest char(64) NOT NULL CONSTRAINT cash_shift_basis_digest_check CHECK (basis_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT cash_shift_written_at_open CHECK (state = 'OPEN' AND closed_at IS NULL),
    ADD CONSTRAINT cash_shift_occurrence_once UNIQUE (tenant_id, occurrence_id),
    ADD CONSTRAINT cash_shift_evidence_id_fkey FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT cash_shift_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT cash_shift_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES iam.principal(id) ON DELETE RESTRICT,
    ADD CONSTRAINT cash_shift_cash_ledger_account_id_fkey FOREIGN KEY (tenant_id, cash_ledger_account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX cash_shift_evidence_id_idx ON pay.cash_shift(tenant_id, evidence_id);
CREATE INDEX cash_shift_actor_id_idx ON pay.cash_shift(actor_id);
CREATE INDEX cash_shift_cash_ledger_account_id_idx ON pay.cash_shift(tenant_id, cash_ledger_account_id);

CREATE TABLE pay.cash_shift_event (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version = 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (updated_at = created_at),
    shift_id uuid NOT NULL,
    event_no integer NOT NULL CHECK (event_no >= 1),
    kind text NOT NULL,
    state text NOT NULL,                                                    -- the state of the shift from this event on
    actual_at timestamptz NOT NULL CHECK (isfinite(actual_at)),
    counted_amount numeric(38,8) CHECK (counted_amount >= 0),
    expected_amount numeric(38,8) CHECK (expected_amount >= 0),
    difference_limit numeric(38,8) CHECK (difference_limit >= 0),              -- CLOSE: the setting in force; NULL when it was empty
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    evidence_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    basis_digest char(64) NOT NULL CHECK (basis_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT cash_shift_event_kind_state CHECK ((kind, state) IN (('HOLD','HELD'),('RELEASE','OPEN'),('RELEASE','CLOSED'),('CLOSE','CLOSED'),('CLOSE','HELD'),('DIFFERENCE','CLOSED'))),
    CONSTRAINT cash_shift_event_count CHECK (CASE kind WHEN 'CLOSE' THEN num_nonnulls(counted_amount, expected_amount) = 2
                                                       WHEN 'HOLD' THEN num_nonnulls(counted_amount, expected_amount) IN (0, 2)
                                                       ELSE num_nonnulls(counted_amount, expected_amount) = 0 END
                                                  AND (kind = 'CLOSE' OR difference_limit IS NULL)),
    UNIQUE (tenant_id, id),
    CONSTRAINT cash_shift_event_in_order UNIQUE (tenant_id, shift_id, event_no),
    CONSTRAINT cash_shift_event_occurrence_once UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT cash_shift_event_shift_id_fkey FOREIGN KEY (tenant_id, shift_id) REFERENCES pay.cash_shift(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT cash_shift_event_evidence_id_fkey FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT cash_shift_event_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX cash_shift_event_one_close ON pay.cash_shift_event(tenant_id, shift_id) WHERE kind = 'CLOSE';
CREATE UNIQUE INDEX cash_shift_event_one_difference ON pay.cash_shift_event(tenant_id, shift_id) WHERE kind = 'DIFFERENCE';
CREATE INDEX cash_shift_event_evidence_id_idx ON pay.cash_shift_event(tenant_id, evidence_id);
CREATE INDEX cash_shift_event_actor_id_idx ON pay.cash_shift_event(actor_id);
CREATE TRIGGER preserve_b04_cash_shift_event_history BEFORE UPDATE OR DELETE OR TRUNCATE ON pay.cash_shift_event FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE pay.cash_shift_event ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pay.cash_shift_event FROM PUBLIC;

ALTER TABLE pay.cash_custody DROP CONSTRAINT cash_custody_unadmitted,
    ADD COLUMN cash_shift_id uuid,                                          -- the shift whose drawer gave
    ADD COLUMN to_cash_shift_id uuid,                                       -- the shift whose drawer got
    ADD COLUMN actor_id uuid NOT NULL,
    ADD COLUMN basis_digest char(64) NOT NULL CONSTRAINT cash_custody_basis_digest_check CHECK (basis_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT cash_custody_recorded CHECK (state = 'RECORDED' AND amount > 0),
    ADD CONSTRAINT cash_custody_two_parties CHECK ((from_custodian_ref_kind, from_custodian_ref) <> (to_custodian_ref_kind, to_custodian_ref)),
    ADD CONSTRAINT cash_custody_of_a_shift CHECK (num_nonnulls(cash_shift_id, to_cash_shift_id) >= 1 AND cash_shift_id <> to_cash_shift_id),
    ADD CONSTRAINT cash_custody_person_has_shift CHECK ((from_custodian_ref_kind <> 'iam.principal' OR cash_shift_id IS NOT NULL) AND (to_custodian_ref_kind <> 'iam.principal' OR to_cash_shift_id IS NOT NULL)),
    ADD CONSTRAINT cash_custody_cash_shift_id_fkey FOREIGN KEY (tenant_id, cash_shift_id) REFERENCES pay.cash_shift(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT cash_custody_to_cash_shift_id_fkey FOREIGN KEY (tenant_id, to_cash_shift_id) REFERENCES pay.cash_shift(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT cash_custody_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES iam.principal(id) ON DELETE RESTRICT;
CREATE INDEX cash_custody_cash_shift_id_idx ON pay.cash_custody(tenant_id, cash_shift_id);
CREATE INDEX cash_custody_to_cash_shift_id_idx ON pay.cash_custody(tenant_id, to_cash_shift_id);
CREATE INDEX cash_custody_actor_id_idx ON pay.cash_custody(actor_id);

ALTER TABLE pay.tender ADD COLUMN cash_shift_id uuid,
    ADD CONSTRAINT tender_cash_shift_unadmitted CHECK (cash_shift_id IS NULL),
    ADD CONSTRAINT tender_cash_shift_id_fkey FOREIGN KEY (tenant_id, cash_shift_id) REFERENCES pay.cash_shift(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX tender_cash_shift_id_idx ON pay.tender(tenant_id, cash_shift_id);

CREATE FUNCTION pay.guard_w4_cash_writer_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user = 'c10_definer' AND coalesce(current_setting('c10.w4_cash_writer', true), '') = '1' THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'HELD: %.% is produced only by its B04 S8 cash writer (D-30)', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000';
END $$;
-- one use per ledger account, also from the other side: a cash account never becomes a bank's or carries an open item (a supplier advance)
CREATE FUNCTION pay.check_w4_cash_ledger_use() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE acct uuid;
BEGIN
    IF TG_TABLE_NAME = 'bank_account' THEN acct := NEW.ledger_account_id; PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||NEW.tenant_id::text||':'||acct::text, 0));
    ELSE SELECT x.account_id INTO acct FROM fin.journal_line x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.journal_line_id; END IF;
    IF acct IS NOT NULL AND EXISTS (SELECT FROM pay.cash_shift s WHERE s.tenant_id = NEW.tenant_id AND s.cash_ledger_account_id = acct) THEN
        RAISE EXCEPTION 'cash_ledger_account_in_other_use' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_w4_cash_ledger_use BEFORE INSERT ON pay.bank_account FOR EACH ROW EXECUTE FUNCTION pay.check_w4_cash_ledger_use();   -- a bank payment credits its bank's account (140)
CREATE TRIGGER check_w4_cash_ledger_use BEFORE INSERT ON fin.open_item FOR EACH ROW EXECUTE FUNCTION pay.check_w4_cash_ledger_use();

GRANT SELECT, INSERT ON pay.cash_shift_event TO c10_definer;
GRANT INSERT ON pay.cash_shift, pay.cash_custody TO c10_definer;
CREATE POLICY c10_definer_select ON pay.cash_shift_event FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant());    -- replaced below, as for the others
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['pay.cash_shift','pay.cash_shift_event','pay.cash_custody'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b04_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION pay.guard_w4_cash_writer_insert()', t);
        EXECUTE format('DROP POLICY c10_definer_select ON %s', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 1. the wire contracts (pure: they read no table)
-- C-201 and C-052 as in the Master, normalized to one canonical form. Disclosed: RELEASE joins C-201's actions (K-146 (1), (5)); a HOLD may
-- carry a count, a RELEASE may not; 10^26 or more is refused (no journal line holds it); a handover of zero is refused; actual_at must carry its
-- UTC offset.
CREATE FUNCTION api._w4_field_fault(p jsonb, p_key text, p_kind text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE s text := p->>p_key; at timestamptz;
BEGIN
    IF p_kind = 'count' THEN                                                                -- an amount that may be zero
        IF jsonb_typeof(p->p_key) IS NOT DISTINCT FROM 'string' AND s COLLATE "C" ~ '^0(\.0{1,8})?$' THEN RETURN NULL; END IF;
        RETURN api._w3_field_fault(p, p_key, 'amount');
    ELSIF p_kind = 'instant' THEN                                                           -- RFC 3339 with its offset: no session time zone decides it
        IF jsonb_typeof(p->p_key) IS DISTINCT FROM 'string'
           OR s COLLATE "C" !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{1,6})?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$' THEN RETURN p_key; END IF;
        BEGIN at := s::timestamptz; EXCEPTION WHEN data_exception THEN RETURN p_key; END;   -- a day the month does not have, the year 0000, an offset beyond 15:59
        RETURN NULL;
    END IF;
    RETURN api._w3_field_fault(p, p_key, p_kind);
END $$;
CREATE FUNCTION api._w4_instant(p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
$$;

CREATE FUNCTION api._cash_shift_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; f record;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('site_id','custodian_id','action','actual_at','counted_amount','currency','evidence_id')) THEN bad := 'request: unknown key';
    ELSIF jsonb_typeof(q->'action') IS DISTINCT FROM 'string' OR q->>'action' NOT IN ('OPEN','CLOSE','HOLD','RELEASE') THEN bad := 'action';
    ELSE
        FOR f IN SELECT * FROM (VALUES ('site_id','uuid'),('custodian_id','uuid'),('actual_at','instant'),('counted_amount','count'),('currency','currency'),('evidence_id','uuid')) v(k, kind) LOOP
            CONTINUE WHEN f.k = 'counted_amount' AND q->>'action' IN ('HOLD','RELEASE') AND NOT q ? 'counted_amount';
            bad := CASE WHEN f.k = 'counted_amount' AND q->>'action' = 'RELEASE' THEN f.k ELSE api._w4_field_fault(q, f.k, f.kind) END;
            EXIT WHEN bad IS NOT NULL;
        END LOOP;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'cash_shift_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('site_id', lower(q->>'site_id'), 'custodian_id', lower(q->>'custodian_id'), 'action', q->>'action', 'actual_at', api._w4_instant((q->>'actual_at')::timestamptz),
           'counted_amount', trim_scale((q->>'counted_amount')::numeric)::text, 'currency', q->>'currency', 'evidence_id', lower(q->>'evidence_id'));
END $$;

CREATE FUNCTION api._cash_handover_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; f record;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('from_custodian_id','to_custodian_id','amount','currency','actual_at','evidence_ids','case_id')) THEN bad := 'request: unknown key';
    ELSE
        FOR f IN SELECT * FROM (VALUES ('from_custodian_id','uuid'),('to_custodian_id','uuid'),('amount','amount'),('currency','currency'),('actual_at','instant'),('case_id','uuid')) v(k, kind) LOOP
            CONTINUE WHEN f.k = 'case_id' AND NOT q ? 'case_id';
            bad := api._w4_field_fault(q, f.k, f.kind); EXIT WHEN bad IS NOT NULL;
        END LOOP;
        IF bad IS NULL AND lower(q->>'from_custodian_id') = lower(q->>'to_custodian_id') THEN bad := 'to_custodian_id: the same holder'; END IF;
        IF bad IS NULL AND (jsonb_typeof(q->'evidence_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(q->'evidence_ids') NOT BETWEEN 1 AND 1000) THEN bad := 'evidence_ids'; END IF;
        IF bad IS NULL AND EXISTS (SELECT FROM jsonb_array_elements(q->'evidence_ids') e WHERE api._w3_field_fault(jsonb_build_object('e', e), 'e', 'uuid') IS NOT NULL) THEN bad := 'evidence_ids'; END IF;
        IF bad IS NULL AND (SELECT count(DISTINCT lower(e)) <> count(*) FROM jsonb_array_elements_text(q->'evidence_ids') e) THEN bad := 'evidence_ids: duplicate'; END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'cash_handover_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('from_custodian_id', lower(q->>'from_custodian_id'), 'to_custodian_id', lower(q->>'to_custodian_id'), 'amount', trim_scale((q->>'amount')::numeric)::text,
           'currency', q->>'currency', 'actual_at', api._w4_instant((q->>'actual_at')::timestamptz), 'case_id', lower(q->>'case_id'),
           'evidence_ids', (SELECT jsonb_agg(lower(e) ORDER BY lower(e) COLLATE "C") FROM jsonb_array_elements_text(q->'evidence_ids') e));
END $$;

-- ---------------------------------------------------------------- 2. what a shift holds now (runs as its caller, a writer or the read)
-- Derived from the stored facts only. frozen_until: nothing of the shift may be dated before it (its last event). last_at: its last fact.
CREATE FUNCTION api._cash_shift_position(p_tenant uuid, p_shift uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object('cash_shift_id', s.id, 'site_id', s.site_id, 'business_id', x.business_id, 'entity_id', a.entity_id, 'custodian_id', s.custodian_id, 'opened_by', s.actor_id,
               'opened_at', api._w4_instant(s.opened_at), 'currency', s.currency, 'cash_ledger_account_id', s.cash_ledger_account_id,
               'previous_count', trim_scale(s.previous_count)::text, 'opening_difference', trim_scale(s.opening_amount - s.previous_count)::text,
               'opening', trim_scale(s.opening_amount)::text, 'tenders_in', trim_scale(t.inn)::text, 'tenders_out', trim_scale(t.out)::text,
               'handovers_in', trim_scale(h.inn)::text, 'handovers_out', trim_scale(h.out)::text,
               'expected', trim_scale(s.opening_amount + t.inn - t.out + h.inn - h.out)::text,
               'state', coalesce(e.state, 'OPEN'), 'event_no', coalesce(e.event_no, 0), 'frozen_until', api._w4_instant(coalesce(e.actual_at, s.opened_at)),
               'held_by', CASE WHEN e.state = 'HELD' THEN e.actor_id END,
               'last_at', api._w4_instant(greatest(coalesce(e.actual_at, s.opened_at), t.last_at, h.last_at)),
               'close', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('event_id', c.id, 'actual_at', api._w4_instant(c.actual_at), 'closed_by', c.actor_id, 'counted', trim_scale(c.counted_amount)::text,
                             'expected', trim_scale(c.expected_amount)::text, 'difference', trim_scale(c.counted_amount - c.expected_amount)::text) END,
               'difference_posted', EXISTS (SELECT FROM pay.cash_shift_event d WHERE d.tenant_id = s.tenant_id AND d.shift_id = s.id AND d.kind = 'DIFFERENCE'))
      FROM pay.cash_shift s
      JOIN org.site x ON x.tenant_id = s.tenant_id AND x.id = s.site_id
      JOIN fin.account a ON a.tenant_id = s.tenant_id AND a.id = s.cash_ledger_account_id
      LEFT JOIN LATERAL (SELECT v.state, v.event_no, v.actual_at, v.actor_id FROM pay.cash_shift_event v WHERE v.tenant_id = s.tenant_id AND v.shift_id = s.id ORDER BY v.event_no DESC LIMIT 1) e ON true
      LEFT JOIN pay.cash_shift_event c ON c.tenant_id = s.tenant_id AND c.shift_id = s.id AND c.kind = 'CLOSE'
      CROSS JOIN LATERAL (SELECT coalesce(sum(v.amount) FILTER (WHERE v.direction = 'INFLOW'), 0) AS inn, coalesce(sum(v.amount) FILTER (WHERE v.direction = 'OUTFLOW'), 0) AS out,
                                 max(v.actual_at) AS last_at FROM pay.tender v WHERE v.tenant_id = s.tenant_id AND v.cash_shift_id = s.id) t
      CROSS JOIN LATERAL (SELECT coalesce(sum(v.amount) FILTER (WHERE v.gets), 0) AS inn, coalesce(sum(v.amount) FILTER (WHERE NOT v.gets), 0) AS out, max(v.actual_at) AS last_at
                            FROM (SELECT g.amount, g.actual_at, false AS gets FROM pay.cash_custody g WHERE g.tenant_id = s.tenant_id AND g.cash_shift_id = s.id
                                  UNION ALL SELECT g.amount, g.actual_at, true FROM pay.cash_custody g WHERE g.tenant_id = s.tenant_id AND g.to_cash_shift_id = s.id) v) h
     WHERE s.tenant_id = p_tenant AND s.id = p_shift
$$;

-- the least the drawer ever holds from a moment on, by the dates of its own records: what may still leave it dated then
CREATE FUNCTION api._cash_shift_lowest(p_tenant uuid, p_shift uuid, p_from timestamptz) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH m AS (SELECT v.at, sum(v.moved) AS moved FROM (
                   SELECT t.actual_at AS at, CASE t.direction WHEN 'INFLOW' THEN t.amount ELSE -t.amount END AS moved FROM pay.tender t WHERE t.tenant_id = p_tenant AND t.cash_shift_id = p_shift
                   UNION ALL SELECT g.actual_at, -g.amount FROM pay.cash_custody g WHERE g.tenant_id = p_tenant AND g.cash_shift_id = p_shift
                   UNION ALL SELECT g.actual_at, g.amount FROM pay.cash_custody g WHERE g.tenant_id = p_tenant AND g.to_cash_shift_id = p_shift) v GROUP BY v.at)
    SELECT s.opening_amount + (SELECT min(b.balance) FROM (
               SELECT coalesce(sum(m.moved), 0) AS balance FROM m WHERE m.at <= p_from
               UNION ALL SELECT (SELECT sum(n.moved) FROM m n WHERE n.at <= m.at) FROM m WHERE m.at > p_from) b)
      FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.id = p_shift
$$;

-- a handover against its drawers, whoever writes it: the second line behind the writer, as for an allocation (137) and a cash payment
CREATE FUNCTION pay.check_w4_custody() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE k text; e record; pos jsonb; spots uuid[] := ARRAY[]::uuid[]; place uuid;
BEGIN
    PERFORM pol.require_read_committed();                                            -- what is read after a lock must be newer than the lock
    FOR k IN SELECT s.custodian_id::text FROM pay.cash_shift s WHERE s.tenant_id = NEW.tenant_id AND s.id IN (NEW.cash_shift_id, NEW.to_cash_shift_id) ORDER BY s.custodian_id::text COLLATE "C" LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||NEW.tenant_id::text||':'||k, 0));
    END LOOP;
    FOR e IN SELECT * FROM (VALUES (true, NEW.from_custodian_ref_kind, NEW.from_custodian_ref, NEW.cash_shift_id), (false, NEW.to_custodian_ref_kind, NEW.to_custodian_ref, NEW.to_cash_shift_id)) v(gives, kind, ref, shift) LOOP
        place := NULL;
        IF e.shift IS NOT NULL THEN
            IF NOT EXISTS (SELECT FROM pay.cash_shift s WHERE s.tenant_id = NEW.tenant_id AND s.id = e.shift) THEN RETURN NEW; END IF;   -- the foreign key refuses it
            pos := api._cash_shift_position(NEW.tenant_id, e.shift);                 -- nothing readable: refused below
            IF e.kind = 'iam.principal' AND (pos->>'custodian_id')::uuid = e.ref AND pos->>'state' = 'OPEN' AND pos->>'currency' = NEW.currency
               AND NEW.actual_at >= (pos->>'frozen_until')::timestamptz AND NEW.actual_at <= clock_timestamp()
               AND NOT (e.gives AND NEW.amount > api._cash_shift_lowest(NEW.tenant_id, e.shift, NEW.actual_at)) THEN place := (pos->>'site_id')::uuid; END IF;
        ELSIF e.kind = 'org.location' THEN
            SELECT l.site_id INTO place FROM org.location l WHERE l.tenant_id = NEW.tenant_id AND l.id = e.ref AND l.effective_from <= NEW.actual_at;
        END IF;
        IF place IS NULL THEN RAISE EXCEPTION 'cash_custody_drawer_mismatch' USING ERRCODE='23514'; END IF;
        spots := spots || place;
    END LOOP;
    IF spots[1] <> spots[2] THEN RAISE EXCEPTION 'cash_custody_drawer_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pay.check_w4_custody() FROM PUBLIC;
CREATE TRIGGER handover_fits_its_drawers BEFORE INSERT ON pay.cash_custody FOR EACH ROW EXECUTE FUNCTION pay.check_w4_custody();

-- the start of every writer and of the read: READ COMMITTED, a live marker, an ACTIVE tenant; it sets the tenant context
-- Refusals: C1E03 (not READ COMMITTED), 55000 HELD: CASH_NOT_ADMITTED (no live marker), 55000 HELD: tenant unknown or not ACTIVE. Every writer
--   gives them after the refusals of its arguments and before it looks for a stored result.
CREATE FUNCTION api._w4_enter(p_tenant uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: CASH_NOT_ADMITTED: cash shifts are kept only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant x WHERE x.id = p_tenant AND x.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
END $$;
-- a person who can hold or approve cash: an ACTIVE principal with a current ACTIVE tenant-root membership (as org.location_custodian, 050)
CREATE FUNCTION api._w4_current_member(p_tenant uuid, p_principal uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM iam.membership m JOIN iam.principal p ON p.id = m.principal_id
                     JOIN iam.scope_registry r ON r.tenant_id = m.tenant_id AND r.id = m.scope_id AND r.scope_kind = 'TENANT'
                    WHERE m.tenant_id = p_tenant AND m.principal_id = p_principal AND m.state = 'ACTIVE' AND p.state = 'ACTIVE'
                      AND m.valid_from <= clock_timestamp() AND (m.valid_to IS NULL OR clock_timestamp() < m.valid_to))
$$;

-- ---------------------------------------------------------------- 3. OPEN, CLOSE, HOLD and RELEASE
-- p_basis: OPEN {cash_ledger_account_id[, difference_limit]}; CLOSE {} or {difference_limit} (the setting's value in force; absent = the setting is empty:
--   an OPEN is then held for any difference, a CLOSE for none, because its difference is posted only after an approval);
--   HOLD {}; RELEASE {} or {cash_shift_id}: a HELD close, and a shift that OPEN itself put on hold for its difference, are released only by
--   naming the shift, so nobody accepts a difference by mistake (23514 cash_shift_ambiguous).
--   The limit is a setting, not the caller's words: a retry after the setting changed still gets the stored answer.
-- Result: {cash_shift_id, event_id (OPEN: null, or the hold it began with), action, state, opening, counted, expected, difference, payload_hash, replayed}.
-- Refusals, in this order: 23514 cash_shift_post_invalid (arguments, basis), 23514 cash_shift_request_invalid; under the occurrence lock the
--   stored result, or 23505 cash_shift_effect_conflict; 23514 cash_shift_in_future, 23503 cash_shift_actor_unknown,
--   23503 cash_shift_evidence_unknown;
--   OPEN: 23503 cash_shift_site_unknown, 23514 cash_shift_site_state, 23503 cash_shift_custodian_unknown, 55000 HELD: CASH_CURRENCY_HELD,
--     23505 cash_shift_already_active, 23514 cash_shift_before_last_event (the custodian's previous shift there), 23514 cash_shift_account_invalid,
--     23514 cash_shift_site_ledger_mismatch;
--   the others: 23503 cash_shift_none, 23514 cash_shift_ambiguous, 23514 cash_shift_state, 23514 cash_shift_currency_mismatch,
--     23514 cash_shift_before_last_event, 23514 cash_shift_same_person (RELEASE).
CREATE FUNCTION api._record_cash_shift_action(p_tenant uuid, p_occurrence uuid, p_actor uuid, p_request jsonb, p_basis jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w4_cash_writer', true);
        q jsonb; b jsonb := p_basis; act text; digest text; old record; pos jsonb; sid uuid; eid uuid; at timestamptz; acted_at timestamptz; st record; ent uuid; base text;
        exp numeric; cnt numeric; new_state text; ids uuid[]; led uuid; prev record;
BEGIN
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_actor IS NULL OR b IS NULL OR jsonb_typeof(b) <> 'object' THEN
        RAISE EXCEPTION 'cash_shift_post_invalid' USING ERRCODE='23514'; END IF;
    q := api._cash_shift_request(p_request); act := q->>'action';                     -- 23514 cash_shift_request_invalid
    IF EXISTS (SELECT FROM jsonb_object_keys(b) k WHERE (k, act) <> ('difference_limit', 'OPEN') AND k <> CASE act WHEN 'OPEN' THEN 'cash_ledger_account_id' WHEN 'CLOSE' THEN 'difference_limit' WHEN 'RELEASE' THEN 'cash_shift_id' ELSE '' END)
       OR (act = 'OPEN' AND api._w3_field_fault(b, 'cash_ledger_account_id', 'uuid') IS NOT NULL)
       OR (act IN ('OPEN','CLOSE') AND b ? 'difference_limit' AND api._w4_field_fault(b, 'difference_limit', 'count') IS NOT NULL)
       OR (act = 'RELEASE' AND b ? 'cash_shift_id' AND api._w3_field_fault(b, 'cash_shift_id', 'uuid') IS NOT NULL) THEN
        RAISE EXCEPTION 'cash_shift_post_invalid' USING ERRCODE='23514', DETAIL='basis'; END IF;
    digest := api._payload_hash(jsonb_build_object('request', q, 'actor_id', p_actor, 'basis',
                (SELECT coalesce(jsonb_object_agg(e.key, lower(e.value)), '{}'::jsonb) FROM jsonb_each_text(b - 'difference_limit') e)));
    acted_at := (q->>'actual_at')::timestamptz; cnt := (q->>'counted_amount')::numeric;
    PERFORM api._w4_enter(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.payment_post:'||p_tenant::text||':'||p_occurrence::text, 0));

    -- ---------------------------------------------------------- idempotent replay on the occurrence, before any other read
    SELECT s.id AS shift_id, e.id AS event_id, coalesce(e.state, 'OPEN') AS state, s.basis_digest, s.opening_amount, s.opening_amount AS counted_amount, s.previous_count AS expected_amount INTO old
      FROM pay.cash_shift s LEFT JOIN pay.cash_shift_event e ON e.tenant_id = s.tenant_id AND e.shift_id = s.id AND e.occurrence_id = s.occurrence_id WHERE s.tenant_id = p_tenant AND s.occurrence_id = p_occurrence;
    IF NOT FOUND THEN
        SELECT e.shift_id, e.id AS event_id, e.state, e.basis_digest, s.opening_amount, e.counted_amount, e.expected_amount INTO old
          FROM pay.cash_shift_event e JOIN pay.cash_shift s ON s.tenant_id = e.tenant_id AND s.id = e.shift_id WHERE e.tenant_id = p_tenant AND e.occurrence_id = p_occurrence;
    END IF;
    IF FOUND THEN
        IF old.basis_digest <> digest THEN RAISE EXCEPTION 'cash_shift_effect_conflict' USING ERRCODE='23505'; END IF;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('cash_shift_id', old.shift_id, 'event_id', old.event_id, 'action', act, 'state', old.state, 'opening', trim_scale(old.opening_amount)::text,
                 'counted', trim_scale(old.counted_amount)::text, 'expected', trim_scale(old.expected_amount)::text, 'difference', trim_scale(old.counted_amount - old.expected_amount)::text,
                 'payload_hash', digest, 'replayed', true);
    END IF;

    IF acted_at > clock_timestamp() THEN RAISE EXCEPTION 'cash_shift_in_future' USING ERRCODE='23514'; END IF;
    IF NOT api._w4_current_member(p_tenant, p_actor) THEN RAISE EXCEPTION 'cash_shift_actor_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'cash_shift_evidence_unknown' USING ERRCODE='23503'; END IF;
    -- the custodian's own lock covers every shift of the person: one active shift, and one change of a drawer at a time
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||(q->>'custodian_id'), 0));

    IF act = 'OPEN' THEN
        SELECT s.id, s.business_id, org.site_state(p_tenant, s.id, acted_at) AS state INTO st FROM org.site s WHERE s.tenant_id = p_tenant AND s.id = (q->>'site_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'cash_shift_site_unknown' USING ERRCODE='23503'; END IF;
        IF st.state IS DISTINCT FROM 'ACTIVE' THEN RAISE EXCEPTION 'cash_shift_site_state' USING ERRCODE='23514'; END IF;
        IF NOT api._w4_current_member(p_tenant, (q->>'custodian_id')::uuid) THEN RAISE EXCEPTION 'cash_shift_custodian_unknown' USING ERRCODE='23503'; END IF;
        SELECT le.id, le.base_currency INTO ent, base FROM org.business_entity be JOIN org.legal_entity le ON le.tenant_id = be.tenant_id AND le.id = be.entity_id
         WHERE be.tenant_id = p_tenant AND be.business_id = st.business_id AND be.association_period @> acted_at;
        IF base IS DISTINCT FROM q->>'currency' THEN
            RAISE EXCEPTION 'HELD: CASH_CURRENCY_HELD: a drawer is kept only in the base currency of the site''s legal entity (K-146); re-entry the FX rate rule' USING ERRCODE='55000'; END IF;
        IF EXISTS (SELECT FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.site_id = st.id AND s.custodian_id = (q->>'custodian_id')::uuid
                      AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE')) THEN
            RAISE EXCEPTION 'cash_shift_already_active' USING ERRCODE='23505'; END IF;
        SELECT e.actual_at, e.counted_amount INTO prev FROM pay.cash_shift s JOIN pay.cash_shift_event e ON e.tenant_id = s.tenant_id AND e.shift_id = s.id AND e.kind = 'CLOSE'
         WHERE s.tenant_id = p_tenant AND s.site_id = st.id AND s.custodian_id = (q->>'custodian_id')::uuid ORDER BY e.actual_at DESC LIMIT 1;
        IF acted_at <= prev.actual_at THEN RAISE EXCEPTION 'cash_shift_before_last_event' USING ERRCODE='23514'; END IF;
        led := (b->>'cash_ledger_account_id')::uuid;
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.site_cash:'||p_tenant::text||':'||st.id::text, 0));
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||p_tenant::text||':'||led::text, 0));
        IF NOT EXISTS (SELECT FROM fin.account c WHERE c.tenant_id = p_tenant AND c.id = led AND c.entity_id = ent AND c.state = 'ACTIVE' AND c.account_kind = 'ASSET')
           OR (NOT EXISTS (SELECT FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.cash_ledger_account_id = led)
               AND (EXISTS (SELECT FROM pay.bank_account t WHERE t.tenant_id = p_tenant AND t.ledger_account_id = led)
                    OR EXISTS (SELECT FROM fin.journal_line x JOIN fin.open_item i ON i.tenant_id = x.tenant_id AND i.journal_line_id = x.id WHERE x.tenant_id = p_tenant AND x.account_id = led))) THEN
            RAISE EXCEPTION 'cash_shift_account_invalid' USING ERRCODE='23514'; END IF;
        IF EXISTS (SELECT FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.site_id = st.id AND s.cash_ledger_account_id <> led) THEN
            RAISE EXCEPTION 'cash_shift_site_ledger_mismatch' USING ERRCODE='23514'; END IF;
        sid := gen_random_uuid(); at := clock_timestamp(); exp := prev.counted_amount;
        new_state := CASE WHEN abs(cnt - exp) > coalesce((b->>'difference_limit')::numeric, 0) THEN 'HELD' ELSE 'OPEN' END;
        PERFORM set_config('c10.w4_cash_writer', '1', true);
        INSERT INTO pay.cash_shift (id,tenant_id,version,created_at,updated_at,site_id,custodian_id,opened_at,closed_at,opening_amount,currency,state,evidence_id,occurrence_id,actor_id,cash_ledger_account_id,basis_digest,previous_count,difference_limit)
          VALUES (sid,p_tenant,1,at,at,st.id,(q->>'custodian_id')::uuid,acted_at,NULL,cnt,q->>'currency','OPEN',(q->>'evidence_id')::uuid,p_occurrence,p_actor,led,digest,exp,(b->>'difference_limit')::numeric);
        IF new_state = 'HELD' THEN
            eid := gen_random_uuid();
            INSERT INTO pay.cash_shift_event (id,tenant_id,version,created_at,updated_at,shift_id,event_no,kind,state,actual_at,counted_amount,expected_amount,currency,evidence_id,occurrence_id,actor_id,basis_digest)
              VALUES (eid,p_tenant,1,at,at,sid,1,'HOLD','HELD',acted_at,cnt,exp,q->>'currency',(q->>'evidence_id')::uuid,p_occurrence,p_actor,digest);
        END IF;
        pos := jsonb_build_object('opening', trim_scale(cnt)::text);
    ELSE
        -- CLOSE and HOLD speak of the shift that is still running; RELEASE of one that is HELD
        SELECT array_agg(s.id) INTO ids FROM pay.cash_shift s
         WHERE s.tenant_id = p_tenant AND s.site_id = (q->>'site_id')::uuid AND s.custodian_id = (q->>'custodian_id')::uuid
           AND CASE WHEN act = 'RELEASE' THEN api._cash_shift_position(p_tenant, s.id)->>'state' = 'HELD' AND s.id = coalesce((b->>'cash_shift_id')::uuid, s.id)
                    ELSE NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE') END;
        IF ids IS NULL THEN RAISE EXCEPTION 'cash_shift_none' USING ERRCODE='23503'; END IF;
        sid := ids[1]; pos := api._cash_shift_position(p_tenant, sid);
        IF cardinality(ids) > 1 OR (act = 'RELEASE' AND jsonb_typeof(pos->'close') = 'object' AND NOT b ? 'cash_shift_id')
           OR (act = 'RELEASE' AND NOT b ? 'cash_shift_id' AND EXISTS (SELECT FROM pay.cash_shift s JOIN pay.cash_shift_event e ON e.tenant_id = s.tenant_id AND e.shift_id = s.id
                 WHERE s.tenant_id = p_tenant AND s.id = sid AND e.occurrence_id = s.occurrence_id AND e.event_no = (pos->>'event_no')::int)) THEN
            RAISE EXCEPTION 'cash_shift_ambiguous' USING ERRCODE='23514'; END IF;
        IF act <> 'RELEASE' AND pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'cash_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
        IF pos->>'currency' <> q->>'currency' THEN RAISE EXCEPTION 'cash_shift_currency_mismatch' USING ERRCODE='23514'; END IF;
        IF acted_at < (pos->>'last_at')::timestamptz THEN RAISE EXCEPTION 'cash_shift_before_last_event' USING ERRCODE='23514'; END IF;
        IF act = 'RELEASE' AND p_actor IN ((pos->>'held_by')::uuid, (pos->>'custodian_id')::uuid) THEN
            RAISE EXCEPTION 'cash_shift_same_person' USING ERRCODE='23514'; END IF;
        exp := CASE WHEN cnt IS NOT NULL THEN (pos->>'expected')::numeric END;
        new_state := CASE act WHEN 'HOLD' THEN 'HELD'
                              WHEN 'RELEASE' THEN CASE WHEN jsonb_typeof(pos->'close') = 'object' THEN 'CLOSED' ELSE 'OPEN' END
                              ELSE CASE WHEN abs(cnt - exp) > (b->>'difference_limit')::numeric THEN 'HELD' ELSE 'CLOSED' END END;
        eid := gen_random_uuid(); at := clock_timestamp();
        PERFORM set_config('c10.w4_cash_writer', '1', true);
        INSERT INTO pay.cash_shift_event (id,tenant_id,version,created_at,updated_at,shift_id,event_no,kind,state,actual_at,counted_amount,expected_amount,currency,evidence_id,occurrence_id,actor_id,basis_digest,difference_limit)
          VALUES (eid,p_tenant,1,at,at,sid,(pos->>'event_no')::int + 1,act,new_state,acted_at,cnt,exp,q->>'currency',(q->>'evidence_id')::uuid,p_occurrence,p_actor,digest,(b->>'difference_limit')::numeric);
    END IF;
    PERFORM set_config('c10.w4_cash_writer', coalesce(flag0, ''), true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('cash_shift_id', sid, 'event_id', eid, 'action', act, 'state', new_state, 'opening', pos->>'opening', 'counted', trim_scale(cnt)::text,
             'expected', trim_scale(exp)::text, 'difference', trim_scale(cnt - exp)::text, 'payload_hash', digest, 'replayed', false);
END $$;

-- ---------------------------------------------------------------- 4. cash handed over
-- Each end is a person (iam.principal) or a place (org.location, a safe). A person with an active shift gives from or gets into that drawer.
-- Result: {custody_id, cash_shift_id, to_cash_shift_id, journal_ids [], payload_hash, replayed}.
-- Refusals, in this order: 23514 cash_shift_post_invalid, 23514 cash_handover_request_invalid; the stored result, or 23505
--   cash_shift_effect_conflict; 55000 HELD: CASH_HANDOVER_CASE_HELD, 55000 HELD: CASH_HANDOVER_EVIDENCE_HELD; 23514 cash_shift_in_future, 23503
--   cash_shift_actor_unknown, 23503 cash_shift_evidence_unknown; 23503 cash_handover_party_unknown (DETAIL from / to); 55000 HELD:
--   CASH_HANDOVER_SEVERAL_SHIFTS_HELD, 55000 HELD: CASH_HANDOVER_WITHOUT_SHIFT_HELD, 23514 cash_shift_state, 23514
--   cash_shift_currency_mismatch, 23514 cash_shift_before_last_event, 55000 HELD: CASH_HANDOVER_BETWEEN_SITES_HELD, 23514 cash_shift_not_enough_cash.
-- p_site: the site the handover happened at, when the caller knows it: a person's drawer is looked for there only. Without it a person with drawers at two sites is HELD.
CREATE FUNCTION api._record_cash_handover(p_tenant uuid, p_occurrence uuid, p_actor uuid, p_request jsonb, p_site uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w4_cash_writer', true);
        q jsonb; digest text; old record; at timestamptz; acted_at timestamptz; ends text[]; k text; i int; r record; short boolean := false; cid uuid := gen_random_uuid();
        kinds text[] := ARRAY[NULL, NULL]; shifts uuid[] := ARRAY[NULL, NULL]::uuid[]; sites uuid[] := ARRAY[NULL, NULL]::uuid[]; pos jsonb;
BEGIN
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_actor IS NULL THEN RAISE EXCEPTION 'cash_shift_post_invalid' USING ERRCODE='23514'; END IF;
    q := api._cash_handover_request(p_request);                                       -- 23514 cash_handover_request_invalid
    digest := api._payload_hash(jsonb_build_object('request', q, 'actor_id', p_actor));
    ends := ARRAY[q->>'from_custodian_id', q->>'to_custodian_id']; acted_at := (q->>'actual_at')::timestamptz;
    PERFORM api._w4_enter(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.payment_post:'||p_tenant::text||':'||p_occurrence::text, 0));
    SELECT c.id, c.cash_shift_id, c.to_cash_shift_id, c.basis_digest INTO old FROM pay.cash_custody c WHERE c.tenant_id = p_tenant AND c.occurrence_id = p_occurrence;
    IF FOUND THEN
        IF old.basis_digest <> digest THEN RAISE EXCEPTION 'cash_shift_effect_conflict' USING ERRCODE='23505'; END IF;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('custody_id', old.id, 'cash_shift_id', old.cash_shift_id, 'to_cash_shift_id', old.to_cash_shift_id, 'journal_ids', '[]'::jsonb, 'payload_hash', digest, 'replayed', true);
    END IF;
    IF q->>'case_id' IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: CASH_HANDOVER_CASE_HELD: a handover that settles a diversion belongs to ResolveDiversion (C-056); re-entry its discrepancy record' USING ERRCODE='55000'; END IF;
    IF jsonb_array_length(q->'evidence_ids') > 1 THEN
        RAISE EXCEPTION 'HELD: CASH_HANDOVER_EVIDENCE_HELD: a handover stores one evidence document (T-298 evidence_ref); re-entry storage for several' USING ERRCODE='55000'; END IF;
    IF acted_at > clock_timestamp() THEN RAISE EXCEPTION 'cash_shift_in_future' USING ERRCODE='23514'; END IF;
    IF NOT api._w4_current_member(p_tenant, p_actor) THEN RAISE EXCEPTION 'cash_shift_actor_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q->'evidence_ids'->>0)::uuid) THEN
        RAISE EXCEPTION 'cash_shift_evidence_unknown' USING ERRCODE='23503'; END IF;
    FOR k IN SELECT x FROM unnest(ends) x ORDER BY x COLLATE "C" LOOP                  -- both persons' locks, in id order
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||k, 0));
    END LOOP;
    FOR i IN 1..2 LOOP
        SELECT l.site_id INTO r FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = ends[i]::uuid AND l.effective_from <= acted_at;
        IF FOUND THEN kinds[i] := 'org.location'; sites[i] := r.site_id; CONTINUE; END IF;
        IF NOT api._w4_current_member(p_tenant, ends[i]::uuid) THEN
            RAISE EXCEPTION 'cash_handover_party_unknown' USING ERRCODE='23503', DETAIL=CASE i WHEN 1 THEN 'from' ELSE 'to' END; END IF;
        kinds[i] := 'iam.principal';
        SELECT count(*) AS n, min(s.id::text)::uuid AS shift_id, min(s.site_id::text)::uuid AS site_id INTO r FROM pay.cash_shift s
         WHERE s.tenant_id = p_tenant AND s.custodian_id = ends[i]::uuid AND (p_site IS NULL OR s.site_id = p_site)
           AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE');
        IF r.n > 1 THEN
            RAISE EXCEPTION 'HELD: CASH_HANDOVER_SEVERAL_SHIFTS_HELD: this person has an active shift at more than one site, and C-052 names no site; re-entry a site on the request' USING ERRCODE='55000'; END IF;
        shifts[i] := r.shift_id; sites[i] := r.site_id;
    END LOOP;
    IF (kinds[1] = 'iam.principal' AND shifts[1] IS NULL) OR (kinds[2] = 'iam.principal' AND shifts[2] IS NULL) OR num_nonnulls(shifts[1], shifts[2]) = 0 THEN
        RAISE EXCEPTION 'HELD: CASH_HANDOVER_WITHOUT_SHIFT_HELD: cash is handed over between two drawers, or a drawer and a safe; what a person without an active shift holds is on no count and at no site; re-entry a rule for cash outside a drawer (courier, bank deposit)' USING ERRCODE='55000'; END IF;
    FOR i IN 1..2 LOOP
        CONTINUE WHEN shifts[i] IS NULL;
        pos := api._cash_shift_position(p_tenant, shifts[i]);
        IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'cash_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
        IF pos->>'currency' <> q->>'currency' THEN RAISE EXCEPTION 'cash_shift_currency_mismatch' USING ERRCODE='23514'; END IF;
        IF acted_at < (pos->>'frozen_until')::timestamptz THEN RAISE EXCEPTION 'cash_shift_before_last_event' USING ERRCODE='23514'; END IF;
        short := short OR (i = 1 AND (q->>'amount')::numeric > api._cash_shift_lowest(p_tenant, shifts[i], acted_at));
    END LOOP;
    IF sites[1] <> sites[2] THEN
        RAISE EXCEPTION 'HELD: CASH_HANDOVER_BETWEEN_SITES_HELD: cash that changes its site needs a journal (H-21.2a: every site''s cash is its own); re-entry the transfer rule' USING ERRCODE='55000'; END IF;
    IF short THEN RAISE EXCEPTION 'cash_shift_not_enough_cash' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    PERFORM set_config('c10.w4_cash_writer', '1', true);
    INSERT INTO pay.cash_custody (id,tenant_id,version,created_at,updated_at,occurrence_id,from_custodian_ref,to_custodian_ref,amount,currency,actual_at,evidence_ref,state,from_custodian_ref_kind,to_custodian_ref_kind,
                                  cash_shift_id,to_cash_shift_id,actor_id,basis_digest)
      VALUES (cid,p_tenant,1,at,at,p_occurrence,ends[1]::uuid,ends[2]::uuid,(q->>'amount')::numeric,q->>'currency',acted_at,(q->'evidence_ids'->>0)::uuid,'RECORDED',kinds[1],kinds[2],shifts[1],shifts[2],p_actor,digest);
    PERFORM set_config('c10.w4_cash_writer', coalesce(flag0, ''), true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('custody_id', cid, 'cash_shift_id', shifts[1], 'to_cash_shift_id', shifts[2], 'journal_ids', '[]'::jsonb, 'payload_hash', digest, 'replayed', false);
END $$;

-- ---------------------------------------------------------------- 5. the counted shortage or excess, posted after approval
-- p_actor: the person who approved it: neither the custodian nor the one who counted. p_request: {cash_shift_id, evidence_id}. p_basis: {over_short_account_id} (role CASH_OVER_SHORT).
-- Result: {cash_shift_id, event_id, journal_id, difference, counted_at, posted_at, payload_hash, replayed}. The journal is
--   dated at the count, or at the approval when the count's period is closed since; the CLOSE event keeps the date of the count.
-- Refusals, in this order: 23514 cash_difference_post_invalid; the stored result, or 23505 cash_shift_effect_conflict; 23503
--   cash_shift_none, 23514 cash_shift_state (not CLOSED: still running, on hold, or a HELD close), 23505 cash_difference_already_posted, 23514
--   cash_difference_zero, 23503 cash_shift_actor_unknown, 23514 cash_shift_same_person (the custodian, the counter), 23503 cash_shift_evidence_unknown,
--   23514 cash_difference_account_invalid; then the 113 engine's own (a closed period among them).
CREATE FUNCTION api._post_cash_count_difference(p_tenant uuid, p_occurrence uuid, p_actor uuid, p_policy_version uuid, p_request jsonb, p_basis jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w4_cash_writer', true);
        q jsonb; digest text; old record; pos jsonb; who uuid; diff numeric; acct uuid; jid uuid; eid uuid := gen_random_uuid(); at timestamptz; dated timestamptz; slot constant text := 'pay.cash_count_difference';
BEGIN
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_actor IS NULL OR p_policy_version IS NULL OR p_request IS NULL OR p_basis IS NULL OR jsonb_typeof(p_request) <> 'object' OR jsonb_typeof(p_basis) <> 'object'
       OR EXISTS (SELECT FROM jsonb_object_keys(p_request) k WHERE k NOT IN ('cash_shift_id','evidence_id')) OR EXISTS (SELECT FROM jsonb_object_keys(p_basis) k WHERE k <> 'over_short_account_id')
       OR api._w3_field_fault(p_request, 'cash_shift_id', 'uuid') IS NOT NULL OR api._w3_field_fault(p_request, 'evidence_id', 'uuid') IS NOT NULL
       OR api._w3_field_fault(p_basis, 'over_short_account_id', 'uuid') IS NOT NULL THEN
        RAISE EXCEPTION 'cash_difference_post_invalid' USING ERRCODE='23514'; END IF;
    q := jsonb_build_object('cash_shift_id', lower(p_request->>'cash_shift_id'), 'evidence_id', lower(p_request->>'evidence_id')); acct := (p_basis->>'over_short_account_id')::uuid;
    digest := api._payload_hash(jsonb_build_object('request', q, 'actor_id', p_actor, 'policy_version_id', p_policy_version, 'over_short_account_id', acct));
    PERFORM api._w4_enter(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.payment_post:'||p_tenant::text||':'||p_occurrence::text, 0));
    SELECT e.id, e.shift_id, e.basis_digest INTO old FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.occurrence_id = p_occurrence;
    IF FOUND THEN
        IF old.basis_digest <> digest THEN RAISE EXCEPTION 'cash_shift_effect_conflict' USING ERRCODE='23505'; END IF;
        SELECT j.id, j.posted_at INTO jid, dated FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = slot;
        pos := api._cash_shift_position(p_tenant, old.shift_id);
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('cash_shift_id', old.shift_id, 'event_id', old.id, 'journal_id', jid, 'difference', pos->'close'->>'difference',
                 'counted_at', pos->'close'->'actual_at', 'posted_at', api._w4_instant(dated), 'payload_hash', digest, 'replayed', true);
    END IF;
    SELECT s.custodian_id INTO who FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.id = (q->>'cash_shift_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_shift_none' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||who::text, 0));
    pos := api._cash_shift_position(p_tenant, (q->>'cash_shift_id')::uuid);
    IF pos->>'state' <> 'CLOSED' THEN RAISE EXCEPTION 'cash_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
    IF (pos->>'difference_posted')::boolean THEN RAISE EXCEPTION 'cash_difference_already_posted' USING ERRCODE='23505'; END IF;
    diff := (pos->'close'->>'difference')::numeric;
    IF diff = 0 THEN RAISE EXCEPTION 'cash_difference_zero' USING ERRCODE='23514'; END IF;
    IF NOT api._w4_current_member(p_tenant, p_actor) THEN RAISE EXCEPTION 'cash_shift_actor_unknown' USING ERRCODE='23503'; END IF;
    IF p_actor IN (who, (pos->'close'->>'closed_by')::uuid) THEN RAISE EXCEPTION 'cash_shift_same_person' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'cash_shift_evidence_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM fin.account c WHERE c.tenant_id = p_tenant AND c.id = acct AND c.entity_id = (pos->>'entity_id')::uuid AND c.state = 'ACTIVE' AND c.account_kind IN ('EXPENSE','INCOME')) THEN
        RAISE EXCEPTION 'cash_difference_account_invalid' USING ERRCODE='23514'; END IF;
    dated := (pos->'close'->>'actual_at')::timestamptz;
    IF EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = (pos->>'entity_id')::uuid AND f.state = 'CLOSED'
                  AND (dated AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on) THEN dated := clock_timestamp(); END IF;
    jid := api._post_native_journal(p_tenant, (pos->>'entity_id')::uuid, p_occurrence, 'FIN_JOURNAL', slot, p_policy_version, dated,
             api._w3_two_lines(CASE WHEN diff < 0 THEN acct::text ELSE pos->>'cash_ledger_account_id' END, CASE WHEN diff < 0 THEN pos->>'cash_ledger_account_id' ELSE acct::text END,
                               pos->>'business_id', pos->>'site_id', trim_scale(abs(diff))::text, pos->>'currency'), NULL);
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    at := clock_timestamp();
    PERFORM set_config('c10.w4_cash_writer', '1', true);
    INSERT INTO pay.cash_shift_event (id,tenant_id,version,created_at,updated_at,shift_id,event_no,kind,state,actual_at,counted_amount,expected_amount,currency,evidence_id,occurrence_id,actor_id,basis_digest)
      VALUES (eid,p_tenant,1,at,at,(q->>'cash_shift_id')::uuid,(pos->>'event_no')::int + 1,'DIFFERENCE','CLOSED',at,NULL,NULL,pos->>'currency',(q->>'evidence_id')::uuid,p_occurrence,p_actor,digest);
    PERFORM set_config('c10.w4_cash_writer', coalesce(flag0, ''), true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('cash_shift_id', q->>'cash_shift_id', 'event_id', eid, 'journal_id', jid, 'difference', trim_scale(diff)::text,
             'counted_at', pos->'close'->'actual_at', 'posted_at', api._w4_instant(dated), 'payload_hash', digest, 'replayed', false);
END $$;

-- ---------------------------------------------------------------- 6. the day-close read (H-16.21 (3)); writes nothing
-- Every shift of a site that touched [p_from, p_to), each with its whole position. The caller turns a calendar day into the two instants.
-- closed: there was a shift and every one is CLOSED. A HELD close, a hold or a running drawer keeps the day open.
CREATE FUNCTION api._cash_day(p_tenant uuid, p_site uuid, p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); r jsonb;
BEGIN
    IF p_tenant IS NULL OR p_site IS NULL OR p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_from >= p_to THEN
        RAISE EXCEPTION 'cash_day_invalid' USING ERRCODE='23514'; END IF;
    PERFORM api._w4_enter(p_tenant);
    IF NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id = p_tenant AND s.id = p_site) THEN RAISE EXCEPTION 'cash_shift_site_unknown' USING ERRCODE='23503'; END IF;
    SELECT jsonb_build_object('site_id', p_site, 'closed', count(*) > 0 AND bool_and(x.p->>'state' = 'CLOSED'), 'shifts', coalesce(jsonb_agg(x.p ORDER BY x.opened_at, x.id), '[]'::jsonb)) INTO r
      FROM (SELECT s.id, s.opened_at, api._cash_shift_position(p_tenant, s.id) AS p FROM pay.cash_shift s
             WHERE s.tenant_id = p_tenant AND s.site_id = p_site AND s.opened_at < p_to
               AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE' AND e.actual_at < p_from)) x;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN r;
END $$;

-- ---------------------------------------------------------------- 7. ownership: private, definer only, no client EXECUTE
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('_w4_field_fault','_w4_instant','_cash_shift_request','_cash_handover_request','_cash_shift_position','_cash_shift_lowest','_w4_enter','_w4_current_member',
                    '_record_cash_shift_action','_record_cash_handover','_post_cash_count_difference','_cash_day') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;
REVOKE ALL ON FUNCTION pay.guard_w4_cash_writer_insert(), pay.check_w4_cash_ledger_use() FROM PUBLIC;
