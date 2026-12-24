-- 119 (PROVISIONAL file number; the final number is set on issue #113 at the train; card #171, E3, lane L1, C10-ENGINE under Center H-21.27):
-- C-22 ApproveOpening r1, the opening STOCK posting. A staged opening batch (C-21 StageOpening r1, 106) becomes stock on hand with its value:
-- one stock movement, one cost layer and one balanced journal per staged row, all in one transaction, through the private engines
-- api._post_stock_movement (116) and api._post_native_journal (113).
-- Sources: Center H-20.2 (B04 bakery path: opening posting C22; must-keep E3-19 + C22 opening), H-20.3 (never relaxed), H-21.2(a) (business
-- and site on every journal line and stock movement), H-21.4 E3, H-21.5 (engine integrity suite), K-130 (the one HELD -> SUPPORTED path),
-- K-133 / C-311 (115: the per-business item profile decides stock or asset), governance/B04.json C035#B04-part and
-- extra_native_support.ApproveOpening ("no second PostOpeningBatch"; untracked source only), 064 (the C-22 stub and its request), 106 (what
-- a staged batch is), issue #100 (the Lead's proposals D1-D9, unruled; the choices taken here are listed below for control, G-15.1).
--
-- What 119 opens, and only that:
--   * api.approve_opening (064 signature, owner, ACL, SECURITY DEFINER and search_path unchanged) posts a VALIDATED batch whose every row is
--     a complete opening STOCK row. Contract c22.approve-opening.synthetic.r1. Synthetic only: outside a live synthetic isolation context
--     the 064 hold OPENING_POSTING_HELD is answered exactly as before.
--   * K-1 ApproveOpening (MONETARY, handler approve_opening) moves HELD -> SUPPORTED through iam._promote_grantable_action (112, K-130); K-5
--     MANDATORY. Nothing else is promoted: StageOpening (064) stays HELD, StageOpeningR1 (106) stays as it is.
--   * api._opening_posting_plan(tenant, batch): private (the definer only). Resolves the staged rows into posting lines and returns them with
--     their total and the effect digest an approval is bound to. It writes nothing. A read for the screen (L4) may call it later.
-- No table, column, key, foreign key, policy or hold is added or lifted: the stock and journal tables are written by their engines only, and
-- mdm.opening_batch / mdm.import_row stay append-only (a batch is posted when its posting occurrence exists, see "one posting").
--
-- The opening stock row (r1 vocabulary). StageOpening r1 stores any target key; a batch can be posted only when EVERY row is VALIDATED with
-- coverage COMPLETE and carries exactly these eight facts (D2: one row that does not fit refuses the whole batch; nothing is skipped):
--   stock.site_code KEY, stock.location_code KEY          the place (org.site by its code, org.location by its code in that site)
--   stock.item_code KEY, stock.uom_code KEY               the item (mdm.item) and the unit the quantity is written in (mdm.unit)
--   stock.qty DECIMAL                                     > 0, at most the unit's decimal places
--   stock.value DECIMAL                                   > 0, the TOTAL value of the row in the entity's base currency, at most 6 places
--                                                         (what the approval route 056 can hold)
--   stock.inventory_account_code KEY                      an ASSET account of the batch's legal entity
--   stock.offset_account_code KEY                         an EQUITY account of that entity (opening balance equity)
-- Business and site come from the place, never from the request: a row posts in the business of its site, and every journal line carries
-- that business and site (H-21.2a). The same item may be stock in one business and equipment in another: the 115 profile of the row's
-- business decides, and a row whose profile is missing, suspended or not stock refuses the batch (ITEM_PROFILE_MISSING,
-- ITEM_PROFILE_SUSPENDED, stock_item_not_stockable).
-- At the opening date AND at the moment of posting: the site must be ACTIVE and the profile ACTIVE and stock at both, so a pause, a closing
-- or a suspension that comes after the opening date, or after the approval, still stops the posting. "The moment of posting" is the plan's
-- read inside this command: a change that commits in the milliseconds between that read and the pool locks counts as made after the posting.
-- What the plan proves: every rule above, the row's business belonging to the batch's entity, the accounts and their kinds, with the row
-- named, so nobody reviews a batch that cannot be posted for one of these. What only the posting finds, in the engines and with nothing
-- kept: a missing or inexact unit conversion, a fiscal period that is missing or not open, stock that is not the first of its pool, two rows
-- of one pool on two inventory accounts (STOCK_ACCOUNT_CHANGE_HELD), and a new sheet dated before a movement its pool still remembers
-- (STOCK_BACKDATED_HELD).
--
-- Command order: READ COMMITTED, bound subject, the 064 request shape (batch_id, review_receipt_id; 23514
-- opening_approval_request_invalid), the K-1 state and the live marker (55000, the 064 text), tenant ACTIVE, authority ApproveOpening at
-- the tenant root (the scope a MONETARY action and its approval live at, as PublishBudget 095), resource admission, idempotent replay (same
-- key and payload = the stored result, nothing written; another actor or payload 23505), then: the batch (23503 opening_batch_unknown; 23514
-- opening_batch_not_validated), maker-checker (below), one posting (23505 opening_batch_already_posted), the plan (named refusals with the
-- row in DETAIL), the review (23514 opening_review_invalid), the approval enforcement (056 api._enforce_native_effect: amount, currency and
-- effect digest must be the plan's, text for text), first-movement check, then the writes: one occurrence, the movements (each with its cost
-- layer and its journal), one RECORDED receipt, one audit row.
-- Maker-checker (OD-A3, D6): the principal who staged the batch can neither approve it (23514 opening_stager_cannot_approve) nor be one of
-- its reviewers (23514 opening_stager_cannot_review); the stager may ask for the approval, which decides nothing. The approval itself is the 041 / 056 effect approval: requested for exactly this plan
-- (amount = the plan total, the entity's base currency, effect digest = the plan digest), approved by the policy's quorum of independent
-- reviewers; the requester cannot review and no reviewer can execute (035 pol.effect_approval_valid). review_receipt_id names an APPROVE
-- pol.review_decision of that request (the PublishBudget review_id reading: api.cast_review writes no command receipt).
-- One posting per batch: the posting occurrence is (origin mdm.opening_posting, the batch id), unique per tenant (001). An approval is
-- single use (035). A retry with the same key replays; a second posting of the batch with another key is 23505.
-- First movement (D1): an opening row is the FIRST movement of its valuation pool: (tenant, entity, business, item) and the site,
-- or without the site when the business keeps one cost for all its sites (118; K-147, K-148). A pool that holds a movement which still stands refuses the batch (23514
-- opening_stock_not_first): stock that exists is corrected by a count or a receipt, not opened twice. A pool whose every movement has been
-- reversed holds nothing and opens again: that is how a wrong opening is put right (reverse it, E8, then post the right sheet; the engine's
-- period rule still applies, so the new sheet cannot be dated into a period before the reversal's). Checked under the pool locks, which this
-- command takes for all its pools in one order before any posting, after the profile locks (the 118 lock order).
-- Date: every movement and journal is dated the batch's as_of (never in the future, 106). Its fiscal period must be OPEN (084), and the item
-- profile and the unit conversion must be in force at as_of (115 / 062 allow no back-dating beyond 5 s), so an opening cannot be dated
-- before its item profiles exist. Disclosed limit of r1.
-- Valuation: the one registered definition of family method_version_ref in force at as_of (the engine keeps a pool on the method it started
-- with). None, or more than one, is HELD: the command never picks.
-- Receipt and effects: a RECORDED receipt (effect_refs [], no commit timestamp), as 095 PublishBudget and 115; its result projection names
-- the movements and journals. ops.committed_effect_slot INV_MOVEMENT / FIN_JOURNAL and the FE-070 binding stay closed (095 guard unchanged):
-- exactly-once comes from the engines' own keys (journal: tenant, entity, occurrence, effect kind, slot; movement: tenant, occurrence,
-- slot), the unique posting occurrence and the receipt key.
-- Still HELD here, each with its re-entry: opening receivables, payables and cash and any other ledger opening line (fin.open_item is
-- CHECK (false); an account-role map does not exist): OPENING rows other than stock refuse the batch; tracked stock (lots, expiry: E7);
-- reversal of an opening (E8 with ReverseStockMovement); real opening data (Operational Activation).
-- Decisions taken here for control to confirm or change (G-15.1): the r1 row vocabulary above; accounts named per row by code (no
-- account-role map exists); authority at the tenant root; review_receipt_id = an APPROVE review decision; D1 as "first movement of the
-- pool" (not per site); D2 whole batch refused; D4 no automatic balancing line (every row balances by itself against its equity account);
-- D7 reversal not built; site and profile must stand at the opening date and at the moment of posting; at most 1000 rows in one posting
-- (measured about 20 ms a row when the rows are different items; many rows of ONE item cost more, because each reads its whole pool: K-143
-- (b)) (55000 OPENING_SIZE_HELD above that).
-- K-3: replaces api.approve_opening (created by 064, checked by hash first). Creates api._opening_posting_plan.
-- Renumbering: the integrator changes the file name AND the '119' in the promotion call and in the K-5 row at the end.
-- Tests: tests/b04-eng-opening-postgres.mjs (receipt key b04_eo_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)') IS NULL
       OR to_regprocedure('api._check_native_journal_balance()') IS NULL
       OR to_regprocedure('api._enforce_native_effect(text,uuid,uuid,text,text,text,text,uuid)') IS NULL
       OR to_regprocedure('iam._promote_grantable_action(text,text,text,text)') IS NULL
       OR to_regprocedure('api.stage_opening(text,uuid,jsonb,text)') IS NULL OR to_regprocedure('org.site_state(uuid,uuid,timestamptz)') IS NULL
       OR to_regprocedure('api._stock_pool_site(uuid,uuid,uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION '119 requires 056, 106, 112, 116, the commit-time journal check (EJ-13) and the cost scope (K-147)' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._opening_posting_plan(uuid,uuid)') IS NOT NULL
       OR NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key='ApproveOpening' AND g.state='HELD' AND g.handler='approve_opening' AND g.handler_migration='064') THEN
        RAISE EXCEPTION '119 expects ApproveOpening K-1 HELD at 064 and no opening posting object before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.approve_opening(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM 'c23b0ed59e649de7e0635c35ad9260ff7990e1a6ca550ebeed9bf5e640391573' THEN
        RAISE EXCEPTION '119 base differs from the reviewed 064 body of api.approve_opening' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the plan: staged rows -> posting lines, total, effect digest (no write)
-- Result: {batch_id, entity_id, as_of, currency, method_version_ref, total, effect_digest, lines[{row_key, slot, business_id, site_id,
--          location_id, item_id, uom_id, qty, value, inventory_account_id, offset_account_id}]}; lines in source row order.
CREATE FUNCTION api._opening_posting_plan(p_tenant uuid, p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true);
        keys constant text[] := ARRAY['stock.inventory_account_code','stock.item_code','stock.location_code','stock.offset_account_code','stock.qty',
                                      'stock.site_code','stock.uom_code','stock.value'];
        b mdm.opening_batch; cur text; mrefs uuid[]; r record; f jsonb; got text[]; lines jsonb := '[]'::jsonb; total numeric := 0; tt text;
        st record; loc uuid; itm uuid; un record; inv record; off record; pr record; ts timestamptz; at timestamptz := clock_timestamp();
        q numeric; v numeric; n int := 0;
BEGIN
    IF p_tenant IS NULL OR p_batch IS NULL THEN RAISE EXCEPTION 'opening_batch_unknown' USING ERRCODE='23503'; END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO b FROM mdm.opening_batch x WHERE x.tenant_id = p_tenant AND x.id = p_batch;
    IF NOT FOUND THEN RAISE EXCEPTION 'opening_batch_unknown' USING ERRCODE='23503'; END IF;
    IF b.state <> 'VALIDATED' THEN RAISE EXCEPTION 'opening_batch_not_validated' USING ERRCODE='23514'; END IF;
    SELECT e.base_currency INTO cur FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = b.entity_id AND e.state = 'ACTIVE';
    IF cur IS NULL THEN RAISE EXCEPTION 'opening_entity_not_active' USING ERRCODE='23514'; END IF;
    SELECT array_agg(rd.id) INTO mrefs FROM pol.registered_definition rd
     WHERE rd.tenant_id = p_tenant AND rd.family_key = 'method_version_ref' AND rd.effective_from <= b.as_of
       AND (rd.effective_to IS NULL OR rd.effective_to > b.as_of);
    IF mrefs IS NULL THEN
        RAISE EXCEPTION 'HELD: OPENING_METHOD_NOT_REGISTERED: no valuation method definition (family method_version_ref) is in force at the opening date; re-entry a registered moving-average method definition for the tenant'
            USING ERRCODE='55000'; END IF;
    IF cardinality(mrefs) <> 1 THEN
        RAISE EXCEPTION 'HELD: OPENING_METHOD_AMBIGUOUS: more than one valuation method definition is in force at the opening date and the command never picks; re-entry one method in force, or a reviewed method choice per business'
            USING ERRCODE='55000'; END IF;
    FOR r IN SELECT x.row_key, x.typed_facts, x.coverage, x.state FROM mdm.import_row x WHERE x.tenant_id = p_tenant AND x.batch_id = p_batch
             ORDER BY substring(x.row_key from '^row:([0-9]{1,9})$')::int NULLS LAST, x.row_key LOOP
        n := n + 1;
        IF n > 1000 THEN
            RAISE EXCEPTION 'HELD: OPENING_SIZE_HELD: an opening posting of more than 1000 rows is not admitted in r1 (one transaction holds every pool lock); re-entry a reviewed size bound, or stage the stock in several batches'
                USING ERRCODE='55000'; END IF;
        IF r.state <> 'VALIDATED' OR r.coverage <> 'COMPLETE' THEN
            RAISE EXCEPTION 'opening_row_incomplete' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        SELECT coalesce(jsonb_object_agg(e->>'key', e), '{}'::jsonb), coalesce(array_agg(e->>'key' ORDER BY e->>'key'), '{}') INTO f, got
          FROM jsonb_array_elements(r.typed_facts->'values') e;
        IF got IS DISTINCT FROM keys
           OR EXISTS (SELECT FROM unnest(keys) k WHERE f->k->>'kind' <> CASE WHEN k IN ('stock.qty','stock.value') THEN 'DECIMAL' ELSE 'KEY' END) THEN
            RAISE EXCEPTION 'opening_row_not_stock' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        IF (f->'stock.qty'->>'value') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$' OR (f->'stock.value'->>'value') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,6})?$' THEN
            RAISE EXCEPTION 'opening_row_amount_invalid' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        q := (f->'stock.qty'->>'value')::numeric; v := (f->'stock.value'->>'value')::numeric;
        IF q <= 0 OR v <= 0 THEN RAISE EXCEPTION 'opening_row_amount_invalid' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        SELECT s.id, s.business_id INTO st FROM org.site s WHERE s.tenant_id = p_tenant AND s.site_code = f->'stock.site_code'->>'value';
        IF NOT FOUND THEN RAISE EXCEPTION 'opening_site_unknown' USING ERRCODE='23503', DETAIL=r.row_key; END IF;
        IF org.site_state(p_tenant, st.id, b.as_of) IS DISTINCT FROM 'ACTIVE' OR org.site_state(p_tenant, st.id, at) IS DISTINCT FROM 'ACTIVE' THEN
            RAISE EXCEPTION 'opening_site_not_active' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        SELECT l.id INTO loc FROM org.location l WHERE l.tenant_id = p_tenant AND l.site_id = st.id
           AND l.location_code = f->'stock.location_code'->>'value' AND l.state = 'ACTIVE' AND l.effective_from <= b.as_of;
        IF loc IS NULL THEN RAISE EXCEPTION 'opening_location_unknown' USING ERRCODE='23503', DETAIL=r.row_key; END IF;
        SELECT i.id INTO itm FROM mdm.item i WHERE i.tenant_id = p_tenant AND i.item_code = f->'stock.item_code'->>'value';
        IF itm IS NULL THEN RAISE EXCEPTION 'opening_item_unknown' USING ERRCODE='23503', DETAIL=r.row_key; END IF;
        SELECT u.id, u.precision INTO un FROM mdm.unit u WHERE u.tenant_id = p_tenant AND u.unit_code = f->'stock.uom_code'->>'value';
        IF NOT FOUND THEN RAISE EXCEPTION 'opening_unit_unknown' USING ERRCODE='23503', DETAIL=r.row_key; END IF;
        IF scale(trim_scale(q)) > un.precision THEN RAISE EXCEPTION 'opening_qty_precision' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        SELECT a.id, a.account_kind INTO inv FROM fin.account a WHERE a.tenant_id = p_tenant AND a.entity_id = b.entity_id
           AND a.account_code = f->'stock.inventory_account_code'->>'value' AND a.state = 'ACTIVE';
        SELECT a.id, a.account_kind INTO off FROM fin.account a WHERE a.tenant_id = p_tenant AND a.entity_id = b.entity_id
           AND a.account_code = f->'stock.offset_account_code'->>'value' AND a.state = 'ACTIVE';
        IF inv.id IS NULL OR off.id IS NULL THEN RAISE EXCEPTION 'opening_account_unknown' USING ERRCODE='23503', DETAIL=r.row_key; END IF;
        IF off.account_kind <> 'EQUITY' THEN RAISE EXCEPTION 'opening_offset_not_equity' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        IF inv.account_kind <> 'ASSET' THEN RAISE EXCEPTION 'stock_account_invalid' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        -- the engine's own rules on business and profile, asked here first with the row named; the profile also as it stands now
        IF NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id = p_tenant AND be.business_id = st.business_id AND be.entity_id = b.entity_id
                       AND be.association_period @> b.as_of) THEN
            RAISE EXCEPTION 'stock_business_not_of_entity' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        FOREACH ts IN ARRAY ARRAY[b.as_of, at] LOOP
            SELECT x.state, x.can_stock INTO pr FROM mdm.business_item_profile x
             WHERE x.tenant_id = p_tenant AND x.business_id = st.business_id AND x.item_id = itm AND x.effective_from <= ts
             ORDER BY x.effective_from DESC, x.revision DESC LIMIT 1;
            IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_PROFILE_MISSING' USING ERRCODE='55000', DETAIL=r.row_key; END IF;
            IF pr.state = 'SUSPENDED' THEN RAISE EXCEPTION 'ITEM_PROFILE_SUSPENDED' USING ERRCODE='55000', DETAIL=r.row_key; END IF;
            IF NOT pr.can_stock THEN RAISE EXCEPTION 'stock_item_not_stockable' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        END LOOP;
        total := total + v;
        lines := lines || jsonb_build_array(jsonb_build_object('row_key', r.row_key, 'slot', 'opening:' || r.row_key, 'business_id', st.business_id,
                   'site_id', st.id, 'location_id', loc, 'item_id', itm, 'uom_id', un.id, 'qty', trim_scale(q)::text, 'value', trim_scale(v)::text,
                   'inventory_account_id', inv.id, 'offset_account_id', off.id));
    END LOOP;
    IF n = 0 THEN RAISE EXCEPTION 'opening_batch_empty' USING ERRCODE='23514'; END IF;
    tt := trim_scale(total)::text;
    -- the approval route (056) holds an amount of at most 18 digits and 6 decimal places
    IF tt COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$' THEN RAISE EXCEPTION 'opening_total_not_enforceable' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('batch_id', b.id, 'entity_id', b.entity_id, 'as_of', b.as_of, 'currency', cur, 'method_version_ref', mrefs[1],
        'total', tt, 'lines', lines,
        'effect_digest', api._payload_hash(jsonb_build_object('action', 'ApproveOpening', 'contract', 'c22.approve-opening.synthetic.r1',
            'tenant_id', p_tenant, 'batch_id', b.id, 'entity_id', b.entity_id, 'as_of', api._instant(b.as_of), 'currency', cur,
            'method_version_ref', mrefs[1], 'total', tt, 'lines', lines)));
END $$;
REVOKE ALL ON FUNCTION api._opening_posting_plan(uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api._opening_posting_plan(uuid, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._opening_posting_plan(uuid, uuid) TO c10_definer;

-- ---------------------------------------------------------------- 2. C-22 ApproveOpening r1
-- Request (064): batch_id, review_receipt_id. Result: batch_id, movement_ids, journal_ids (source row order), state POSTED.
CREATE OR REPLACE FUNCTION api.approve_opening(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (batch_id uuid, movement_ids uuid[], journal_ids uuid[], state text, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; h char(64); root uuid; w record;
        prior ops.command_receipt; bid uuid; b mdm.opening_batch; stager uuid; plan jsonb; d pol.review_decision; ak text; e record; ln jsonb;
        pk record; at timestamptz; s bigint; out jsonb; mids uuid[] := '{}'; jids uuid[] := '{}'; res jsonb;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['batch_id','review_receipt_id']
          AND ops._s4_uuid(q->'batch_id') AND ops._s4_uuid(q->'review_receipt_id');
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'opening_approval_request_invalid' USING ERRCODE='23514'; END IF;
    -- the 064 hold, word for word: while the K-1 row is HELD, and outside a live synthetic isolation context (real opening data)
    IF NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key = 'ApproveOpening' AND g.state = 'SUPPORTED')
       OR sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: OPENING_POSTING_HELD: ApproveOpening (native INV/FIN opening posting is B04; no committed effect slot in B03); re-entry B04 admitted, the INV/FIN effect kinds admitted in T412, C035 closed and the C006 B04 part'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ApproveOpening', 'tenant_id', p_tenant, 'request', q));
    bid := (q->>'batch_id')::uuid;
    -- authority at the tenant root, before any read of the batch (no existence oracle)
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'ApproveOpening');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ApproveOpening');
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.opening_posting.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ApproveOpening', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'batch_id')::uuid,
            ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(prior.result_projection->'movement_ids') WITH ORDINALITY t(x, o) ORDER BY o),
            ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(prior.result_projection->'journal_ids') WITH ORDINALITY t(x, o) ORDER BY o),
            prior.result_projection->>'state',
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'mdm.opening_batch'
               AND a.subject_id = (prior.result_projection->>'batch_id')::uuid AND a.action_key = 'ApproveOpening'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- the batch, the maker, one posting
    SELECT * INTO b FROM mdm.opening_batch x WHERE x.tenant_id = p_tenant AND x.id = bid;
    IF NOT FOUND THEN RAISE EXCEPTION 'opening_batch_unknown' USING ERRCODE='23503'; END IF;
    IF b.state <> 'VALIDATED' THEN RAISE EXCEPTION 'opening_batch_not_validated' USING ERRCODE='23514'; END IF;
    SELECT o.actor_id INTO stager FROM ops.occurrence o
     WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_batch', bid::text);
    IF stager IS NULL THEN RAISE EXCEPTION 'opening_batch_unknown' USING ERRCODE='23503'; END IF;
    IF stager = w.actor_id THEN RAISE EXCEPTION 'opening_stager_cannot_approve' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.opening_posting:' || p_tenant::text || ':' || bid::text, 0));
    IF EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_posting', bid::text)) THEN
        RAISE EXCEPTION 'opening_batch_already_posted' USING ERRCODE='23505'; END IF;
    plan := api._opening_posting_plan(p_tenant, bid);
    PERFORM api._aud_context(p_tenant);
    -- the review: an APPROVE decision of this tenant on an ApproveOpening effect-approval request; the stager is not one of its reviewers
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = (q->>'review_receipt_id')::uuid AND x.decision = 'APPROVE';
    SELECT r.action_key INTO ak FROM pol.action_request r WHERE r.tenant_id = p_tenant AND r.id = d.request_id;
    IF d.id IS NULL OR ak IS DISTINCT FROM 'ApproveOpening' THEN RAISE EXCEPTION 'opening_review_invalid' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.request_id = d.request_id AND x.reviewer_id = stager) THEN
        RAISE EXCEPTION 'opening_stager_cannot_review' USING ERRCODE='23514'; END IF;
    -- the approval is for exactly this plan: amount, currency and effect digest, text for text; single use (035 / 056)
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ApproveOpening', plan->>'total', plan->>'currency',
        plan->>'effect_digest', d.request_id);
    PERFORM api._aud_context(p_tenant);
    -- first movement: the profile locks first (the 118 lock order: the cost scope of an item cannot change under us), then every pool of
    -- the plan, locked in one order under the engine's own pool key; each pool must hold no movement that still stands
    FOR pk IN SELECT DISTINCT x->>'business_id' AS biz, x->>'item_id' AS itm FROM jsonb_array_elements(plan->'lines') x ORDER BY 1, 2 LOOP
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:' || p_tenant::text || ':' || pk.biz || ':' || pk.itm, 0));
    END LOOP;
    FOR pk IN SELECT DISTINCT x->>'business_id' AS biz, x->>'item_id' AS itm,
                     api._stock_pool_site(p_tenant, (x->>'business_id')::uuid, (x->>'item_id')::uuid, (x->>'site_id')::uuid)::text AS psite
                FROM jsonb_array_elements(plan->'lines') x ORDER BY 1, 2, 3 NULLS FIRST LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('inv.pool:' || p_tenant::text || ':' || b.entity_id::text || ':' || pk.biz || ':' || pk.itm
                                                       || coalesce(':' || pk.psite, ''), 0));
        IF EXISTS (SELECT FROM inv.stock_account a
                     JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
                     JOIN org.site st ON st.tenant_id = l.tenant_id AND st.id = l.site_id
                    WHERE a.tenant_id = p_tenant AND a.title_entity_id = b.entity_id AND a.item_id = pk.itm::uuid AND st.business_id = pk.biz::uuid
                      AND (pk.psite IS NULL OR st.id = pk.psite::uuid)
                      AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND (m.to_account_id = a.id OR m.from_account_id = a.id)
                                  AND m.original_movement_id IS NULL
                                  AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = m.id))) THEN
            RAISE EXCEPTION 'opening_stock_not_first' USING ERRCODE='23514',
                DETAIL = (SELECT string_agg(x->>'row_key', ',' ORDER BY o) FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o)
                           WHERE x->>'business_id' = pk.biz AND x->>'item_id' = pk.itm AND (pk.psite IS NULL OR x->>'site_id' = pk.psite)); END IF;
    END LOOP;
    -- the writes: one occurrence, then each row through the stock engine (movement + cost layer + balanced journal), receipt, audit
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mdm.opening_posting',bid::text,h,w.actor_id,b.as_of,at,'RECORDED');
    FOR ln IN SELECT x FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
        out := api._post_stock_movement(p_tenant, occ, ln->>'slot', e.policy_version_id, b.as_of,
                 jsonb_build_object('direction', 'RECEIPT', 'entity_id', b.entity_id, 'business_id', ln->>'business_id', 'location_id', ln->>'location_id',
                    'item_id', ln->>'item_id', 'qty', ln->>'qty', 'uom_id', ln->>'uom_id', 'inventory_account_id', ln->>'inventory_account_id',
                    'offset_account_id', ln->>'offset_account_id', 'method_version_ref', plan->>'method_version_ref', 'value', ln->>'value'), NULL);
        mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    res := jsonb_build_object('batch_id', bid, 'state', 'POSTED', 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids),
                              'total', plan->>'total', 'currency', plan->>'currency', 'effect_digest', plan->>'effect_digest',
                              'enforcement_id', e.enforcement_id, 'policy_version_id', e.policy_version_id, 'review_decision_id', d.id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ApproveOpening',p_idempotency_key,h,'RECORDED',w.actor_id,root,'c22.approve-opening.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'ApproveOpening', 'mdm.opening_batch', bid, h);
    RETURN QUERY SELECT bid, mids, jids, 'POSTED'::text, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 3. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('ApproveOpening', 'approve_opening', '064', '119');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ApproveOpening','MANDATORY','{approve_opening}','119',
     'B04 E3 C-22 ApproveOpening r1 (Center H-20.2, H-21.4 E3): synthetic-only opening stock posting of a staged batch through the 116 stock engine, with the 056 effect approval');
