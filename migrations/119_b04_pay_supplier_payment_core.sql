-- 119 PROVISIONAL NUMBER (card W3 #179, lane L2, C10-PURCHASE), stacked on 118 (the invoice posting writer). The final number is set on
-- issue #113 by the Integrator. The non-posting core of a supplier payment. It opens nothing.
-- Sources: Center BP_Command_Fields C-261 RecordManualBankTender (rows 6852-6878: request_schema, guard "Actual independent evidence and
-- unique bank reference; no API initiated transfer; unknown remains held; ... one tender per bank transaction, split allocation separate",
-- effects "PAY actual bank evidence; FIN allocation separately"), C-202 AllocateOpenItem (rows 5336-5360: guard "Verified tender, positive
-- not above available/open amount; FX basis explicit; duplicate prevented", effects "FIN allocation, not new cash recognition"), C-263
-- ReverseTenderAllocation (rows 6909-6935), the Master source C10-DETAIL-PROC-001-supplier-payment-allocation-and-reversals (bound to
-- C-261, C-202, C-263 and C-048), T-102 / T-103 as built in 087, H-20.3, M-562 BRIEF 3 ("W3 ... what can be done without a ruling").
--
-- Why only a core: the Master cannot yet store a supplier payment, so no writer can be built without a Master correction (K-145):
--   * T-307 pay.tender has no column for six of the eight C-261 request fields: bank_account_id, party_id, direction, actual_at,
--     external_ref, evidence_id; so "unique bank reference" has no key.
--   * T-103 fin.open_item_allocation has no column for C-202's tender_id, currency or allocation_basis_id; allocation_basis_id references
--     nothing anywhere in the Master; T-308 / T-309 need a customer order (K-036).
--   * No link from pay.bank_account to a ledger account, no bank or payable account kind, no producer of pay.bank_account rows, no bank
--     evidence kind on C/299, no business or site for the bank side of a payment journal (H-21.2a).
-- What this migration adds, and only that (private functions; no table, grant, policy, K-1 or K-5 row changes; every hold stays):
--   * api._bank_tender_request(jsonb), api._open_item_allocation_request(jsonb), api._allocation_reversal_request(jsonb): the three
--     Master request schemas, each normalized to one canonical form (lower-case uuids, trim_scale amounts, the instant in UTC), with
--     these disclosed tightenings: an amount of zero is refused (the Master audit contract of T-307 and T-103: amount > 0) and an
--     amount of 10^26 or more is refused (no journal line can hold it); actual_at must carry its UTC offset.
--   * api._open_item_position(tenant, open_item): what is stored about one open item: its entity, party, currency, the account,
--     business and site of its journal line, whether it is a PAYABLE (a credit on a LIABILITY account) or a RECEIVABLE (a debit on an
--     ASSET account), what was allocated and reversed, and what is outstanding. Outstanding is derived from allocations only (087).
--   * api._plan_supplier_payment(tenant, tender, allocations): under a transaction lock on every open item it names (the key the 087
--     insert trigger takes, in id order) it decides a whole supplier payment, or refuses it: an OUTFLOW from an ACTIVE bank account in
--     the tender's currency; a known party and evidence artifact; every open item a payable of that party and of the bank account's
--     entity, in that currency, named once, never paid above its outstanding amount; the allocations together never above the tender.
--     It returns the plan as JSON (the canonical tender, each allocation with the open item's position before and after, the totals
--     with the unallocated remainder, the sums per payable account, business and site, the payload hash, the posting facts). It writes
--     nothing.
-- Fail closed where the approved sources are silent (55000 HELD, each with its re-entry): an INFLOW (customer collection, B05); a
-- payment in another currency than the entity's base currency ("FX basis explicit": no rate source).
-- Not decided here (for control, K-145): where the tender is stored; whether the tender alone posts the bank side (and with which
-- business and site) or each allocation posts Dr payable / Cr bank at the payable's own business and site; the clearing account for
-- an unallocated remainder, an advance or an overpayment; cash payment to a supplier (C-260 is inflow only, K-139); the duplicate bank
-- reference check (no storage to check against); the evidence kind (an artifact must exist, its kind is not judged).

DO $$ BEGIN
    IF to_regclass('fin.open_item_allocation') IS NULL OR to_regclass('pay.bank_account') IS NULL OR to_regclass('ops.evidence_artifact') IS NULL
       OR to_regprocedure('api._post_supplier_invoice_match(uuid,uuid,uuid,timestamptz,jsonb,jsonb)') IS NULL
       OR to_regprocedure('pol.require_read_committed()') IS NULL OR to_regprocedure('api._payload_hash(jsonb)') IS NULL THEN
        RAISE EXCEPTION 'the supplier payment core requires 087 open items, 092 bank accounts and the invoice posting writer' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. the wire contracts (pure: they read no table)
-- one checker for the shared scalar kinds; returns NULL when the value fits
CREATE FUNCTION api._w3_field_fault(p jsonb, p_key text, p_kind text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE v jsonb := p->p_key; s text := p->>p_key;
BEGIN
    IF jsonb_typeof(v) IS DISTINCT FROM 'string' THEN RETURN p_key; END IF;
    IF p_kind = 'uuid' AND s COLLATE "C" !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$' THEN RETURN p_key; END IF;
    IF p_kind = 'currency' AND s COLLATE "C" !~ '^[A-Z]{3}$' THEN RETURN p_key; END IF;
    IF p_kind = 'key' AND s COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RETURN p_key; END IF;
    IF p_kind = 'text' AND char_length(s) NOT BETWEEN 1 AND 4000 THEN RETURN p_key; END IF;
    IF p_kind = 'amount' THEN
        IF char_length(s) > 36 OR s COLLATE "C" !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$' THEN RETURN p_key; END IF;
        IF s::numeric <= 0 OR s::numeric >= 100000000000000000000000000 THEN RETURN p_key || ': out of range'; END IF;
    END IF;
    RETURN NULL;
END $$;

-- STABLE, not IMMUTABLE: it reads an instant (the text carries its own offset, so the result does not depend on the session)
CREATE FUNCTION api._bank_tender_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; f record; at timestamptz;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('bank_account_id','party_id','amount','currency','direction','actual_at','external_ref','evidence_id')) THEN bad := 'request: unknown key';
    ELSE
        FOR f IN SELECT * FROM (VALUES ('bank_account_id','uuid'),('party_id','uuid'),('amount','amount'),('currency','currency'),('external_ref','key'),('evidence_id','uuid')) v(k, kind) LOOP
            bad := api._w3_field_fault(q, f.k, f.kind); EXIT WHEN bad IS NOT NULL;
        END LOOP;
        IF bad IS NULL AND (jsonb_typeof(q->'direction') IS DISTINCT FROM 'string' OR q->>'direction' NOT IN ('INFLOW','OUTFLOW')) THEN bad := 'direction'; END IF;
        -- a date-time with its UTC offset (RFC 3339), so the instant does not depend on a session time zone
        IF bad IS NULL AND (jsonb_typeof(q->'actual_at') IS DISTINCT FROM 'string'
           OR (q->>'actual_at') COLLATE "C" !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{1,6})?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$'
           OR (q->>'actual_at') COLLATE "C" < '0001') THEN bad := 'actual_at'; END IF;
        IF bad IS NULL THEN
            BEGIN at := (q->>'actual_at')::timestamptz; EXCEPTION WHEN datetime_field_overflow THEN bad := 'actual_at'; END;
        END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'bank_tender_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('bank_account_id', lower(q->>'bank_account_id'), 'party_id', lower(q->>'party_id'), 'amount', trim_scale((q->>'amount')::numeric)::text,
           'currency', q->>'currency', 'direction', q->>'direction', 'actual_at', to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
           'external_ref', q->>'external_ref', 'evidence_id', lower(q->>'evidence_id'));
END $$;

CREATE FUNCTION api._open_item_allocation_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; f record;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('open_item_id','tender_id','amount','currency','allocation_basis_id')) THEN bad := 'request: unknown key';
    ELSE
        FOR f IN SELECT * FROM (VALUES ('open_item_id','uuid'),('tender_id','uuid'),('amount','amount'),('currency','currency'),('allocation_basis_id','uuid')) v(k, kind) LOOP
            bad := api._w3_field_fault(q, f.k, f.kind); EXIT WHEN bad IS NOT NULL;
        END LOOP;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'open_item_allocation_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('open_item_id', lower(q->>'open_item_id'), 'tender_id', lower(q->>'tender_id'), 'amount', trim_scale((q->>'amount')::numeric)::text,
           'currency', q->>'currency', 'allocation_basis_id', lower(q->>'allocation_basis_id'));
END $$;

CREATE FUNCTION api._allocation_reversal_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; f record;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('allocation_id','reversal_amount','currency','reason','evidence_id','review_id','allocation_kind')) THEN bad := 'request: unknown key';
    ELSE
        FOR f IN SELECT * FROM (VALUES ('allocation_id','uuid'),('reversal_amount','amount'),('currency','currency'),('reason','text'),('evidence_id','uuid'),('review_id','uuid')) v(k, kind) LOOP
            bad := api._w3_field_fault(q, f.k, f.kind); EXIT WHEN bad IS NOT NULL;
        END LOOP;
        IF bad IS NULL AND (jsonb_typeof(q->'allocation_kind') IS DISTINCT FROM 'string' OR q->>'allocation_kind' NOT IN ('FIN_OPEN_ITEM','PAY_TENDER_LINE')) THEN bad := 'allocation_kind'; END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'allocation_reversal_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('allocation_id', lower(q->>'allocation_id'), 'reversal_amount', trim_scale((q->>'reversal_amount')::numeric)::text, 'currency', q->>'currency',
           'reason', q->>'reason', 'evidence_id', lower(q->>'evidence_id'), 'review_id', lower(q->>'review_id'), 'allocation_kind', q->>'allocation_kind');
END $$;

-- ---------------------------------------------------------------- 2. the position of one open item (runs as its caller, the plan)
CREATE FUNCTION api._open_item_position(p_tenant uuid, p_open_item uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object('open_item_id', i.id, 'entity_id', i.entity_id, 'party_id', i.party_id, 'currency', i.currency, 'due_date', i.due_date,
               'journal_id', x.journal_id, 'account_id', x.account_id, 'business_id', x.business_id, 'site_id', x.site_id,
               'side', CASE WHEN x.credit_base > 0 AND a.account_kind = 'LIABILITY' THEN 'PAYABLE'
                            WHEN x.debit_base > 0 AND a.account_kind = 'ASSET' THEN 'RECEIVABLE' END,
               'original', trim_scale(i.original_amount)::text, 'allocated', trim_scale(al.fwd)::text, 'reversed', trim_scale(al.rev)::text,
               'outstanding', trim_scale(i.original_amount - al.fwd + al.rev)::text,
               'state', CASE WHEN al.fwd - al.rev = 0 THEN 'OPEN' WHEN al.fwd - al.rev = i.original_amount THEN 'CLEARED' ELSE 'PARTIAL' END)
      FROM fin.open_item i
      JOIN fin.journal_line x ON x.tenant_id = i.tenant_id AND x.id = i.journal_line_id
      JOIN fin.account a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
      CROSS JOIN LATERAL (SELECT coalesce(sum(o.amount) FILTER (WHERE o.original_allocation_id IS NULL), 0) AS fwd,
                                 coalesce(sum(o.amount) FILTER (WHERE o.original_allocation_id IS NOT NULL), 0) AS rev
                            FROM fin.open_item_allocation o WHERE o.tenant_id = i.tenant_id AND o.open_item_id = i.id) al
     WHERE i.tenant_id = p_tenant AND i.id = p_open_item
$$;

-- ---------------------------------------------------------------- 3. the plan of a whole supplier payment (writes nothing)
-- p_tender: the C-261 request. p_allocations: [{open_item_id, amount}], 1 to 1000 entries, each open item once.
-- Refusals, in this order:
--   23514 bank_tender_request_invalid (the C-261 contract), 23514 supplier_payment_request_invalid (the allocation list)
--   C1E03 (not READ COMMITTED), 55000 HELD: PAYMENT_NOT_ADMITTED (no live marker), 55000 HELD: tenant unknown or not ACTIVE
--   55000 HELD: PAYMENT_INFLOW_HELD
--   23503 supplier_payment_bank_account_unknown, 23514 supplier_payment_bank_account_state, 23514 supplier_payment_currency_mismatch
--   23503 supplier_payment_party_unknown, 23503 supplier_payment_evidence_unknown, 55000 HELD: PAYMENT_FX_HELD
--   per allocation, the first in document order: 23503 supplier_payment_open_item_unknown, 23514 supplier_payment_entity_mismatch,
--     23514 supplier_payment_party_mismatch, 23514 supplier_payment_side_mismatch, 23514 supplier_payment_currency_mismatch,
--     23514 supplier_payment_over_allocated
--   23514 supplier_payment_exceeds_tender
CREATE FUNCTION api._plan_supplier_payment(p_tenant uuid, p_tender jsonb, p_allocations jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true);
        uuid_re constant text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
        t jsonb; al jsonb := '[]'::jsonb; a jsonb; n int := 0; bad text; ba record; ent record; r record; pos jsonb; outs jsonb := '[]'::jsonb;
        amt numeric; total numeric := 0; tender_amt numeric; fp record; lid text;
BEGIN
    t := api._bank_tender_request(p_tender);                                         -- 23514 bank_tender_request_invalid
    IF p_allocations IS NULL OR jsonb_typeof(p_allocations) <> 'array' OR jsonb_array_length(p_allocations) NOT BETWEEN 1 AND 1000 THEN bad := 'allocations';
    ELSE
        FOR a IN SELECT e FROM jsonb_array_elements(p_allocations) e LOOP
            n := n + 1;
            IF jsonb_typeof(a) <> 'object' OR EXISTS (SELECT FROM jsonb_object_keys(a) k WHERE k NOT IN ('open_item_id','amount')) THEN bad := format('allocations[%s]', n); EXIT; END IF;
            bad := coalesce(api._w3_field_fault(a, 'open_item_id', 'uuid'), api._w3_field_fault(a, 'amount', 'amount'));
            IF bad IS NOT NULL THEN bad := format('allocations[%s].%s', n, bad); EXIT; END IF;
            IF EXISTS (SELECT FROM jsonb_array_elements(al) e WHERE e->>'open_item_id' = lower(a->>'open_item_id')) THEN bad := format('allocations[%s].open_item_id: duplicate', n); EXIT; END IF;
            al := al || jsonb_build_object('n', n, 'open_item_id', lower(a->>'open_item_id'), 'amount', trim_scale((a->>'amount')::numeric)::text);
        END LOOP;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'supplier_payment_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    tender_amt := (t->>'amount')::numeric;

    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: PAYMENT_NOT_ADMITTED: supplier payments are planned only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant x WHERE x.id = p_tenant AND x.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    IF t->>'direction' <> 'OUTFLOW' THEN
        RAISE EXCEPTION 'HELD: PAYMENT_INFLOW_HELD: an INFLOW is a customer collection and belongs to the receivable side (B05); re-entry the receivable producer and its allocation rule'
            USING ERRCODE='55000'; END IF;

    SELECT b.id, b.entity_id, b.currency, b.state INTO ba FROM pay.bank_account b WHERE b.tenant_id = p_tenant AND b.id = (t->>'bank_account_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_bank_account_unknown' USING ERRCODE='23503'; END IF;
    IF ba.state <> 'ACTIVE' THEN RAISE EXCEPTION 'supplier_payment_bank_account_state' USING ERRCODE='23514'; END IF;
    IF ba.currency <> t->>'currency' THEN RAISE EXCEPTION 'supplier_payment_currency_mismatch' USING ERRCODE='23514', DETAIL='bank_account'; END IF;
    IF NOT EXISTS (SELECT FROM mdm.party p WHERE p.tenant_id = p_tenant AND p.id = (t->>'party_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_party_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (t->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_evidence_unknown' USING ERRCODE='23503'; END IF;
    SELECT e.base_currency INTO ent FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = ba.entity_id;
    IF ent.base_currency <> t->>'currency' THEN
        RAISE EXCEPTION 'HELD: PAYMENT_FX_HELD: a payment in another currency than the entity''s base currency needs an explicit FX basis (C-202) and its rate source; re-entry the FX rate rule'
            USING ERRCODE='55000'; END IF;

    -- lock every open item named, in id order (the key the 087 insert trigger takes), then read each position
    FOR lid IN SELECT e->>'open_item_id' FROM jsonb_array_elements(al) e ORDER BY (e->>'open_item_id') COLLATE "C" LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||lid, 0));
    END LOOP;
    FOR a IN SELECT e FROM jsonb_array_elements(al) e ORDER BY (e->>'n')::int LOOP
        pos := api._open_item_position(p_tenant, (a->>'open_item_id')::uuid); amt := (a->>'amount')::numeric;
        IF pos IS NULL THEN RAISE EXCEPTION 'supplier_payment_open_item_unknown' USING ERRCODE='23503', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        IF (pos->>'entity_id')::uuid <> ba.entity_id THEN RAISE EXCEPTION 'supplier_payment_entity_mismatch' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        IF pos->>'party_id' <> t->>'party_id' THEN RAISE EXCEPTION 'supplier_payment_party_mismatch' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        IF pos->>'side' IS DISTINCT FROM 'PAYABLE' THEN RAISE EXCEPTION 'supplier_payment_side_mismatch' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        IF pos->>'currency' <> t->>'currency' THEN RAISE EXCEPTION 'supplier_payment_currency_mismatch' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        IF amt > (pos->>'outstanding')::numeric THEN RAISE EXCEPTION 'supplier_payment_over_allocated' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        total := total + amt;
        outs := outs || jsonb_build_object('open_item_id', a->>'open_item_id', 'amount', a->>'amount', 'payable_account_id', pos->>'account_id',
                 'business_id', pos->>'business_id', 'site_id', pos->>'site_id', 'journal_id', pos->>'journal_id', 'due_date', pos->>'due_date',
                 'original', pos->>'original', 'outstanding_before', pos->>'outstanding',
                 'outstanding_after', trim_scale((pos->>'outstanding')::numeric - amt)::text,
                 'state_after', CASE WHEN (pos->>'outstanding')::numeric = amt THEN 'CLEARED' ELSE 'PARTIAL' END);
    END LOOP;
    IF total > tender_amt THEN RAISE EXCEPTION 'supplier_payment_exceeds_tender' USING ERRCODE='23514'; END IF;

    SELECT f.id, f.state INTO fp FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ba.entity_id
       AND ((t->>'actual_at')::timestamptz AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object(
        'tender', t, 'entity_id', ba.entity_id, 'allocations', outs,
        'totals', jsonb_build_object('tender', trim_scale(tender_amt)::text, 'allocated', trim_scale(total)::text, 'unallocated', trim_scale(tender_amt - total)::text),
        'per_site', (SELECT jsonb_agg(jsonb_build_object('payable_account_id', g.acct, 'business_id', g.biz, 'site_id', g.site, 'amount', trim_scale(g.amount)::text)
                                      ORDER BY g.acct, g.biz, g.site)
                       FROM (SELECT e->>'payable_account_id' acct, e->>'business_id' biz, e->>'site_id' site, sum((e->>'amount')::numeric) amount
                               FROM jsonb_array_elements(outs) e GROUP BY 1, 2, 3) g),
        'payload_hash', api._payload_hash(jsonb_build_object('tender', t, 'allocations',
                           (SELECT jsonb_agg(jsonb_build_object('open_item_id', e->>'open_item_id', 'amount', e->>'amount') ORDER BY (e->>'open_item_id') COLLATE "C") FROM jsonb_array_elements(al) e))),
        -- facts a posting writer needs; none of them is a decision of this function
        'posting_facts', jsonb_build_object('entity_base_currency', ent.base_currency, 'fx_required', false,
                                            'period_at_actual_at', CASE WHEN fp.id IS NULL THEN NULL ELSE jsonb_build_object('id', fp.id, 'state', fp.state) END,
                                            'bank_reference_checked', false));
END $$;

-- ---------------------------------------------------------------- 4. ownership: private, definer only, no client EXECUTE
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('_w3_field_fault','_bank_tender_request','_open_item_allocation_request','_allocation_reversal_request','_open_item_position','_plan_supplier_payment') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;
