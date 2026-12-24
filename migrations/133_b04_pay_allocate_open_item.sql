-- 133 (PROVISIONAL file number; the final number is set by the Integrator at the train; card W3 #179, lane L2, C10-PURCHASE): C-202 AllocateOpenItem r1:
-- a supplier's advance is used for a later bill. H-21.33 (4).
-- Sources: K-145 (1), (3), (5) ("applying an advance to a later bill is a C-202 allocation that needs a second person"), K-154 (1); BP_Command_Fields C-202;
-- 087 (open items and the stub), 128 (engine and its checks), 132 (where an advance comes from); 056; 123/125 as the pattern of a public command.
--
-- What it is: a payment took more than its bills, or a paid bill was taken back, so the supplier owes that money: an advance. This command uses a part of it
-- for a bill: Dr SUPPLIER_PAYABLE / Cr SUPPLIER_ADVANCE at the bill's business and shop, on the accounts of the two lines it clears. No money moves.
--
-- What 133 opens, and only that:
--   * api.allocate_open_item (087 signature, owner, ACL and search_path unchanged), contract c202.allocate-open-item.synthetic.r1; K-1 HELD -> SUPPORTED through
--     iam._promote_grantable_action; K-5 MANDATORY.
--   * private: api._advance_use_plan (what is approved; writes nothing), api._post_advance_use (the writer), api._advance_items (the advances of a tender).
--   * pay.check_w3_allocation_tender knows the two sides of such an allocation.
--
-- Request: open_item_id (the bill), tender_id (the payment the advance comes from), amount, currency. allocation_basis_id was dropped by K-145 (3).
-- Result: allocation_id (the first; the projection lists all), command_receipt_id, audit_seq, replayed.
-- Storage: for each advance used, oldest first, one journal and two allocations of the tender: 'pay.advance_use:<advance>' on the bill (with that journal) and
--   'pay.advance_used:<advance>' on the advance. Both open items go down by the same amount in one statement; the trigger refuses one without the other.
--
-- Rules:
--   * WHERE: authority at the LEGAL ENTITY of the bill; an unknown bill gives the same answer as a missing grant (42501). The recorder holds the grant at the
--     tenant's root too (K-157 (1)), because the approval of money sits there.
--   * SECOND PERSON: always (056 route, MONETARY). Using the same amount again is another decision and needs another approval.
--   * SAME supplier, legal entity, currency, business and shop. An advance of another shop is HELD: it would move money between shops (H-21.2 (a)).
--   * NOT IN THE APPROVAL: which advances of the payment are used; a reversal in between can add one. Payment, supplier, bill and amount are fixed.
--   * Never more than the advance still holds, nor than the bill still owes. DATED at the moment it is recorded.
-- Lock order: request key, then the bill and the advances in id order (087's key).
-- Still HELD: taking such a use back (it goes with ReverseTenderAllocation, C-263), refund of an advance (C-027, B06), receivables (B05).
-- K-3: replaces api.allocate_open_item (087) and pay.check_w3_allocation_tender (128), both checked by hash first.
-- Renumbering: the file name and the '133' in the last section. Tests: tests/b04-pay-bank-command-postgres.mjs (receipt key b04_pbc_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._plan_payment_allocations(uuid,uuid,uuid,text,timestamptz,jsonb)') IS NULL OR to_regprocedure('api._entity_scope(uuid,uuid)') IS NULL
       OR to_regprocedure('api._approved_request(uuid,uuid,text,uuid,text,text,text)') IS NULL THEN
        RAISE EXCEPTION '133 requires 123, 128 and 131' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key='AllocateOpenItem' AND g.state='HELD' AND g.handler='allocate_open_item' AND g.handler_migration='069')
       OR EXISTS (SELECT FROM sas.action_work_class c WHERE c.action_key='AllocateOpenItem') THEN
        RAISE EXCEPTION '133 expects AllocateOpenItem HELD at 069 without a K-5 row' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.allocate_open_item(text,uuid,jsonb,text)'::regprocedure)
       <> '541d98f40284b91910e83556d4c17017ff09ce1542a42d3b9eb47aae2b26a173'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='pay.check_w3_allocation_tender()'::regprocedure)
       <> '6758646865f7baee0e23b66f7466b590802728ea77668ca8eb44918c605762ae' THEN
        RAISE EXCEPTION '133 base differs from the 087 stub or the 128 trigger body' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the check behind the writers: the 128 body + the two sides of an advance's use
-- A forward allocation is either the money of its tender (same occurrence), or paid out of an advance of that tender: then the statement that writes it also
-- takes the same amount from advances of the same tender. The tender's own cap counts what its bills got, not the advance it left.
CREATE OR REPLACE FUNCTION pay.check_w3_allocation_tender() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE k record;
BEGIN
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.id = n.original_allocation_id WHERE a.tender_id <> n.tender_id) THEN
        RAISE EXCEPTION 'open_item_allocation_reversal_other_tender' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.id = n.original_allocation_id JOIN pay.tender t ON t.tenant_id = a.tenant_id AND t.id = a.tender_id
                WHERE a.occurrence_id <> t.occurrence_id) THEN
        RAISE EXCEPTION 'HELD: ADVANCE_USE_REVERSAL_HELD: the use of an advance is not taken back in r1; re-entry ReverseTenderAllocation (C-263)' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                WHERE n.original_allocation_id IS NULL AND (i.party_id IS DISTINCT FROM t.party_id OR i.currency <> t.currency)) THEN
        RAISE EXCEPTION 'open_item_allocation_tender_mismatch' USING ERRCODE='23514'; END IF;
    -- an advance is only used by allocations of the tender it came from
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                 JOIN fin.journal j ON j.tenant_id = l.tenant_id AND j.id = l.journal_id
                WHERE n.original_allocation_id IS NULL AND l.debit_base > 0
                  AND NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = n.tenant_id AND t.id = n.tender_id AND t.occurrence_id = j.occurrence_id)
                  AND NOT EXISTS (SELECT FROM fin.open_item_allocation r WHERE r.tenant_id = n.tenant_id AND r.tender_id = n.tender_id AND r.occurrence_id = j.occurrence_id AND r.original_allocation_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'open_item_allocation_advance_of_another_tender' USING ERRCODE='23514'; END IF;
    -- in its tender's own occurrence a bill takes the money; in any other what bills get and advances give is the same amount, shop by shop
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                WHERE n.original_allocation_id IS NULL
                GROUP BY n.tenant_id, n.tender_id, n.occurrence_id, t.occurrence_id, l.business_id, l.site_id
               HAVING CASE WHEN n.occurrence_id = t.occurrence_id THEN bool_or(l.debit_base > 0) ELSE sum(CASE WHEN l.debit_base > 0 THEN -n.amount ELSE n.amount END) <> 0 END) THEN
        RAISE EXCEPTION 'open_item_allocation_without_money' USING ERRCODE='23514'; END IF;
    FOR k IN SELECT DISTINCT n.tenant_id, n.tender_id FROM new_rows n WHERE n.original_allocation_id IS NULL ORDER BY 1, 2 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.tender_allocation:'||k.tenant_id::text||':'||k.tender_id::text, 0));
        IF (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) FROM fin.open_item_allocation a
              JOIN fin.open_item i ON i.tenant_id = a.tenant_id AND i.id = a.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
             WHERE a.tenant_id = k.tenant_id AND a.tender_id = k.tender_id AND l.credit_base > 0)
           > (SELECT t.amount FROM pay.tender t WHERE t.tenant_id = k.tenant_id AND t.id = k.tender_id) THEN
            RAISE EXCEPTION 'open_item_allocation_exceeds_tender' USING ERRCODE='23514'; END IF;
    END LOOP;
    -- what a bill gets from an advance is in the ledger too: the journal of the same occurrence and slot takes this amount off the bill's own account
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                WHERE n.original_allocation_id IS NULL AND n.occurrence_id <> t.occurrence_id AND l.credit_base > 0
                  AND NOT EXISTS (SELECT FROM fin.journal j JOIN fin.journal_line d ON d.tenant_id = j.tenant_id AND d.journal_id = j.id
                                   WHERE j.tenant_id = n.tenant_id AND j.occurrence_id = n.occurrence_id AND j.effect_slot = n.allocation_slot AND d.account_id = l.account_id
                                     AND d.site_id = l.site_id AND d.debit_base = n.amount)) THEN
        RAISE EXCEPTION 'open_item_allocation_without_journal' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 2. the advances of a tender: its own remainder and what its reversals gave back, oldest first
CREATE FUNCTION api._advance_items(p_tenant uuid, p_tender uuid) RETURNS TABLE (open_item_id uuid, posted_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT i.id, j.posted_at FROM (SELECT t.occurrence_id AS o FROM pay.tender t WHERE t.tenant_id = p_tenant AND t.id = p_tender
                        UNION SELECT a.occurrence_id FROM fin.open_item_allocation a WHERE a.tenant_id = p_tenant AND a.tender_id = p_tender AND a.original_allocation_id IS NOT NULL) x
      JOIN fin.journal j ON j.tenant_id = p_tenant AND j.occurrence_id = x.o JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.journal_id = j.id AND l.debit_base > 0
      JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.journal_line_id = l.id
     ORDER BY j.posted_at, i.id
$$;

-- ---------------------------------------------------------------- 3. the plan: what another person approves and what is written. p_q: the C-202 request in canonical form (128)
CREATE FUNCTION api._advance_use_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); amt numeric := (p_q->>'amount')::numeric; tid uuid := (p_q->>'tender_id')::uuid; bill jsonb; t record; id uuid; pos jsonb;
        lft numeric := amt; held uuid[]; there numeric := 0; take numeric; uses jsonb := '[]'::jsonb; root uuid; rep int := 0; dg text;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    -- the bill and every advance the tender has now, in id order (the key of 087). Only these are used: an advance that a reversal commits while this waits
    -- is the youngest, was not locked here, and serves the next request
    SELECT array_agg(x.i ORDER BY x.i::text COLLATE "C") INTO held FROM (SELECT a.open_item_id AS i FROM api._advance_items(p_tenant, tid) a UNION SELECT (p_q->>'open_item_id')::uuid) x;
    FOREACH id IN ARRAY held LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||id::text, 0));
    END LOOP;
    bill := api._open_item_position(p_tenant, (p_q->>'open_item_id')::uuid);
    IF bill IS NULL THEN RAISE EXCEPTION 'allocate_open_item_unknown' USING ERRCODE='23503'; END IF;
    IF bill->>'side' IS DISTINCT FROM 'PAYABLE' THEN
        RAISE EXCEPTION 'HELD: ALLOCATION_SIDE_HELD: only a supplier''s bill takes an advance in r1; re-entry the receivable producer (B05)' USING ERRCODE='55000'; END IF;
    -- a payment of another legal entity is answered like one that does not exist
    SELECT x.id, x.party_id, x.currency INTO t FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.id = tid
       AND EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.occurrence_id = x.occurrence_id AND j.entity_id = (bill->>'entity_id')::uuid);
    IF NOT FOUND THEN RAISE EXCEPTION 'allocate_open_item_tender_unknown' USING ERRCODE='23503'; END IF;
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
    -- the same amount may be used again, and a digest is enforced once for ever (035): the digest also says which equal use this is (123)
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

-- ---------------------------------------------------------------- 4. the writer: the plan's journals, then both sides of every use in one statement
-- Called with a plan made in the same transaction, whose locks are still held. Returns [{allocation_id, advance_open_item_id, amount, journal_id}].
CREATE FUNCTION api._post_advance_use(p_tenant uuid, p_occurrence uuid, p_policy_version uuid, p_at timestamptz, p_q jsonb, p_plan jsonb) RETURNS jsonb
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
    INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
      SELECT CASE WHEN s.bill THEN (e->>'allocation_id')::uuid ELSE gen_random_uuid() END,p_tenant,1,p_at,p_at,
             CASE WHEN s.bill THEN (p_q->>'open_item_id')::uuid ELSE (e->>'advance_open_item_id')::uuid END,p_occurrence,
             CASE WHEN s.bill THEN 'pay.advance_use:' ELSE 'pay.advance_used:' END||(e->>'advance_open_item_id'),(e->>'amount')::numeric,NULL,(p_q->>'tender_id')::uuid
        FROM jsonb_array_elements(out) e CROSS JOIN (VALUES (true),(false)) s(bill) ORDER BY 6;
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    RETURN out;
END $$;

-- ---------------------------------------------------------------- 5. C-202 AllocateOpenItem
CREATE OR REPLACE FUNCTION api.allocate_open_item(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (allocation_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; reqid uuid; e record; uses jsonb;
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
    SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = (q->>'open_item_id')::uuid;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'AllocateOpenItem');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('AllocateOpenItem');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item_allocation.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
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
    reqid := api._approved_request(p_tenant, root, 'AllocateOpenItem', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest');
    IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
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

-- ---------------------------------------------------------------- 6. ownership: the helpers are private
DO $$ DECLARE sig text; BEGIN
    FOREACH sig IN ARRAY ARRAY['api._advance_items(uuid,uuid)','api._advance_use_plan(uuid,jsonb)','api._post_advance_use(uuid,uuid,uuid,timestamptz,jsonb,jsonb)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 7. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('AllocateOpenItem', 'allocate_open_item', '069', '133');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('AllocateOpenItem','MANDATORY','{allocate_open_item}','133',
     'B04 W3 C-202 AllocateOpenItem r1 (K-145 (5)): synthetic-only use of a supplier''s advance for a bill, journal and both open items in one transaction');
