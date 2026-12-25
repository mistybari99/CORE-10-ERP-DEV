-- 164 (PROVISIONAL file number; the final number is set by the Integrator at the train; lane L2, C10-PURCHASE): two rules of a cashier's drawer.
-- Sources: Center K-162 (4) and K-164 (7), ruled YES 2026-12-25; K-146, K-155; 150 (engine), 152 (C-201), 042 (a site is closed).
--
-- (4) THE DIFFERENCE OF AN OPENING COUNT reaches the ledger like the one of a closing count: C-201 POST_DIFFERENCE, whose fields then repeat the opening (its time and its sheet).
--   The sheet says which of the two counts is meant. Opened with less than the same cashier's last close counted: Dr over/short / Cr cash; with more: the reverse. Dated at the
--   opening; in a closed period, at the posting.
--   * The same approval rule: no vote of the custodian, of the one who opened, of the one who registered the sheet, or of the one who asks.
--   * Once per shift, as its own event kind OPENING_DIFFERENCE and its own journal slot, beside the closing one. A drawer on hold is released first. It may run or be closed;
--     the event keeps the state and the date from which records are taken, so a running drawer goes on as if nothing had happened.
--   * A cashier's first drawer at a site has no earlier count, so no difference: its float comes from an opening balance or a handover, never from here.
--   What the drawer should hold is not changed by the posting: it counts from the opening count.
-- (7) A SITE IS NOT CLOSED WHILE A DRAWER THERE IS RUNNING: 23514 site_cash_drawer_running, DETAIL the number of drawers. Running is every shift that is not CLOSED, so also one on hold,
--   and a close that waits for its release. The rule is a trigger on org.site_lifecycle, so it holds for every writer of a CLOSE. The other direction: no drawer opens at a site that
--   has been closed, whatever date it is given (23514 cash_shift_site_state). Both sides take the site's cash lock, so whichever comes first is seen by the other.
--   A difference that nobody posted does not stop the closing. Afterwards it can no longer be posted here, because the site's scope has ended: post it first.
--   When the synthetic marker is not live, the drawers cannot be seen, and not seen is not none: 55000 HELD in a database that ever had a marker. One that never had any has no drawer.
--
-- Requests, digests and results of a closing difference are word for word as before; every position also says opening_difference_posted.
-- K-3: replaces api._cash_shift_position and api._post_cash_count_difference (150) and api._cash_difference_plan (152), each checked by hash first; signature, owner, ACL unchanged.
-- Renumbering: the file name. Tests: tests/b04-pay-drawer-rules-postgres.mjs (receipt key b04_pdr_postgres).

DO $check$ BEGIN
    IF to_regclass('pay.cash_shift_event') IS NULL OR to_regclass('org.site_lifecycle') IS NULL THEN RAISE EXCEPTION '164 requires 042, 150 and 152' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM (VALUES
            ('api._cash_shift_position(uuid,uuid)','7468bca67fb8d6f828ac5a0700520ae078139430fa4ebf31e5c1e81920a6e0af'),
            ('api._post_cash_count_difference(uuid,uuid,uuid,uuid,jsonb,jsonb)','580c0b1b4b14673e5533c1b285f8398403fe15bfcbd265d8f426e964463cbfd1'),
            ('api._cash_difference_plan(uuid,jsonb)','abb9f37d8682ff76eb3d0dea3059ff1b1535105455553828776177cc094b0a8d')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(v.f))) THEN
        RAISE EXCEPTION '164: an installed body of the cash drawer differs from the one it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the event
ALTER TABLE pay.cash_shift_event DROP CONSTRAINT cash_shift_event_kind_state,
    ADD CONSTRAINT cash_shift_event_kind_state CHECK ((kind, state) IN (('HOLD','HELD'),('RELEASE','OPEN'),('RELEASE','CLOSED'),('CLOSE','CLOSED'),('CLOSE','HELD'),('DIFFERENCE','CLOSED'),
        ('OPENING_DIFFERENCE','OPEN'),('OPENING_DIFFERENCE','CLOSED')));
CREATE UNIQUE INDEX cash_shift_event_one_opening_difference ON pay.cash_shift_event(tenant_id, shift_id) WHERE kind = 'OPENING_DIFFERENCE';

-- ---------------------------------------------------------------- 2. the two counts of a shift
-- which count a sheet belongs to: the opening's own sheet means the opening, anything else the close (which then compares it)
CREATE FUNCTION api._cash_count_is_opening(p_tenant uuid, p_shift uuid, p_evidence uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.id = p_shift AND s.evidence_id = p_evidence)
       AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = p_shift AND e.kind = 'CLOSE' AND e.evidence_id = p_evidence)
$$;
-- one count, in one form: what was counted, beside what, when, by whom, and whether its difference is in the ledger. NULL: the shift has no such count
CREATE FUNCTION api._cash_count(p_tenant uuid, p_shift uuid, p_opening boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object('event_id', c.id, 'counted', trim_scale(c.counted)::text, 'expected', trim_scale(c.expected)::text, 'difference', trim_scale(c.counted - c.expected)::text,
             'actual_at', api._w4_instant(c.actual_at), 'counted_by', c.actor_id, 'evidence_id', c.evidence_id,
             'posted', EXISTS (SELECT FROM pay.cash_shift_event d WHERE d.tenant_id = p_tenant AND d.shift_id = p_shift AND d.kind = CASE WHEN p_opening THEN 'OPENING_DIFFERENCE' ELSE 'DIFFERENCE' END))
      FROM (SELECT NULL::uuid AS id, s.opening_amount AS counted, s.previous_count AS expected, s.opened_at AS actual_at, s.actor_id, s.evidence_id
              FROM pay.cash_shift s WHERE p_opening AND s.tenant_id = p_tenant AND s.id = p_shift
            UNION ALL
            SELECT e.id, e.counted_amount, e.expected_amount, e.actual_at, e.actor_id, e.evidence_id
              FROM pay.cash_shift_event e WHERE NOT p_opening AND e.tenant_id = p_tenant AND e.shift_id = p_shift AND e.kind = 'CLOSE') c
$$;
CREATE OR REPLACE FUNCTION api._cash_shift_position(p_tenant uuid, p_shift uuid) RETURNS jsonb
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
               'difference_posted', EXISTS (SELECT FROM pay.cash_shift_event d WHERE d.tenant_id = s.tenant_id AND d.shift_id = s.id AND d.kind = 'DIFFERENCE'),
               'opening_difference_posted', EXISTS (SELECT FROM pay.cash_shift_event d WHERE d.tenant_id = s.tenant_id AND d.shift_id = s.id AND d.kind = 'OPENING_DIFFERENCE'))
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
CREATE OR REPLACE FUNCTION api._post_cash_count_difference(p_tenant uuid, p_occurrence uuid, p_actor uuid, p_policy_version uuid, p_request jsonb, p_basis jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE cnt jsonb; opening boolean; ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w4_cash_writer', true);
        q jsonb; digest text; old record; pos jsonb; who uuid; diff numeric; acct uuid; jid uuid; eid uuid := gen_random_uuid(); at timestamptz; dated timestamptz; slot text;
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
    SELECT e.id, e.shift_id, e.basis_digest, e.kind INTO old FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.occurrence_id = p_occurrence;
    IF FOUND THEN
        IF old.basis_digest <> digest THEN RAISE EXCEPTION 'cash_shift_effect_conflict' USING ERRCODE='23505'; END IF;
        opening := old.kind = 'OPENING_DIFFERENCE'; slot := CASE WHEN opening THEN 'pay.cash_opening_difference' ELSE 'pay.cash_count_difference' END;
        SELECT j.id, j.posted_at INTO jid, dated FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = slot;
        cnt := api._cash_count(p_tenant, old.shift_id, opening);
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('cash_shift_id', old.shift_id, 'event_id', old.id, 'journal_id', jid, 'difference', cnt->>'difference',
                 'counted_at', cnt->'actual_at', 'posted_at', api._w4_instant(dated), 'payload_hash', digest, 'replayed', true);
    END IF;
    SELECT s.custodian_id INTO who FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.id = (q->>'cash_shift_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_shift_none' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||who::text, 0));
    pos := api._cash_shift_position(p_tenant, (q->>'cash_shift_id')::uuid);
    opening := api._cash_count_is_opening(p_tenant, (q->>'cash_shift_id')::uuid, (q->>'evidence_id')::uuid); slot := CASE WHEN opening THEN 'pay.cash_opening_difference' ELSE 'pay.cash_count_difference' END;
    IF pos->>'state' <> 'CLOSED' AND NOT (opening AND pos->>'state' = 'OPEN') THEN RAISE EXCEPTION 'cash_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
    cnt := api._cash_count(p_tenant, (q->>'cash_shift_id')::uuid, opening);
    IF (cnt->>'posted')::boolean THEN RAISE EXCEPTION 'cash_difference_already_posted' USING ERRCODE='23505'; END IF;
    diff := (cnt->>'difference')::numeric;
    IF coalesce(diff, 0) = 0 THEN RAISE EXCEPTION 'cash_difference_zero' USING ERRCODE='23514'; END IF;
    IF NOT api._w4_current_member(p_tenant, p_actor) THEN RAISE EXCEPTION 'cash_shift_actor_unknown' USING ERRCODE='23503'; END IF;
    IF p_actor IN (who, (cnt->>'counted_by')::uuid) THEN RAISE EXCEPTION 'cash_shift_same_person' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'cash_shift_evidence_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM fin.account c WHERE c.tenant_id = p_tenant AND c.id = acct AND c.entity_id = (pos->>'entity_id')::uuid AND c.state = 'ACTIVE' AND c.account_kind IN ('EXPENSE','INCOME')) THEN
        RAISE EXCEPTION 'cash_difference_account_invalid' USING ERRCODE='23514'; END IF;
    dated := (cnt->>'actual_at')::timestamptz;
    IF EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = (pos->>'entity_id')::uuid AND f.state = 'CLOSED'
                  AND (dated AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on) THEN dated := clock_timestamp(); END IF;
    jid := api._post_native_journal(p_tenant, (pos->>'entity_id')::uuid, p_occurrence, 'FIN_JOURNAL', slot, p_policy_version, dated,
             api._w3_two_lines(CASE WHEN diff < 0 THEN acct::text ELSE pos->>'cash_ledger_account_id' END, CASE WHEN diff < 0 THEN pos->>'cash_ledger_account_id' ELSE acct::text END,
                               pos->>'business_id', pos->>'site_id', trim_scale(abs(diff))::text, pos->>'currency'), NULL);
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    at := clock_timestamp();
    PERFORM set_config('c10.w4_cash_writer', '1', true);
    INSERT INTO pay.cash_shift_event (id,tenant_id,version,created_at,updated_at,shift_id,event_no,kind,state,actual_at,counted_amount,expected_amount,currency,evidence_id,occurrence_id,actor_id,basis_digest)
      VALUES (eid,p_tenant,1,at,at,(q->>'cash_shift_id')::uuid,(pos->>'event_no')::int + 1,CASE WHEN opening THEN 'OPENING_DIFFERENCE' ELSE 'DIFFERENCE' END,pos->>'state',
              CASE WHEN opening THEN (pos->>'frozen_until')::timestamptz ELSE at END,NULL,NULL,pos->>'currency',(q->>'evidence_id')::uuid,p_occurrence,p_actor,digest);
    PERFORM set_config('c10.w4_cash_writer', coalesce(flag0, ''), true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('cash_shift_id', q->>'cash_shift_id', 'event_id', eid, 'journal_id', jid, 'difference', trim_scale(diff)::text,
             'counted_at', cnt->'actual_at', 'posted_at', api._w4_instant(dated), 'payload_hash', digest, 'replayed', false);
END $$;
CREATE OR REPLACE FUNCTION api._cash_difference_plan(p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request->'request'; sid uuid := (p_request->>'cash_shift_id')::uuid; pos jsonb; c jsonb; opening boolean; bad text; diff numeric; amt text; plan jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||(q->>'custodian_id'), 0));
    IF NOT EXISTS (SELECT FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.id = sid AND s.site_id = (q->>'site_id')::uuid AND s.custodian_id = (q->>'custodian_id')::uuid) THEN
        RAISE EXCEPTION 'cash_shift_none' USING ERRCODE='23503'; END IF;
    pos := api._cash_shift_position(p_tenant, sid);
    opening := api._cash_count_is_opening(p_tenant, sid, (q->>'evidence_id')::uuid);
    IF pos->>'state' <> 'CLOSED' AND NOT (opening AND pos->>'state' = 'OPEN') THEN RAISE EXCEPTION 'cash_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
    c := api._cash_count(p_tenant, sid, opening);
    bad := CASE WHEN c->>'evidence_id' <> q->>'evidence_id' THEN 'evidence_id' WHEN (c->>'actual_at')::timestamptz <> (q->>'actual_at')::timestamptz THEN 'actual_at' WHEN pos->>'currency' <> q->>'currency' THEN 'currency' END;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'cash_difference_other_count' USING ERRCODE='23514', DETAIL=bad; END IF;
    IF (c->>'posted')::boolean THEN RAISE EXCEPTION 'cash_difference_already_posted' USING ERRCODE='23505'; END IF;
    diff := coalesce((c->>'difference')::numeric, 0); amt := trim_scale(abs(diff))::text;
    IF diff = 0 THEN RAISE EXCEPTION 'cash_difference_zero' USING ERRCODE='23514'; END IF;
    IF amt COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'cash_difference_not_enforceable' USING ERRCODE='23514'; END IF;
    plan := jsonb_build_object('cash_shift_id', sid, 'entity_id', pos->>'entity_id', 'custodian_id', q->>'custodian_id', 'counted_by', c->>'counted_by', 'sheet_by', (SELECT p.origin_actor_id FROM ops.artifact_provenance p WHERE p.tenant_id = p_tenant AND p.artifact_id = (c->>'evidence_id')::uuid),
              'counted', c->>'counted', 'expected', c->>'expected', 'difference', trim_scale(diff)::text, 'amount', amt, 'currency', pos->>'currency',
              'over_short_account_id', api._account_role_at(p_tenant, (pos->>'entity_id')::uuid, (pos->>'business_id')::uuid, 'CASH_OVER_SHORT', clock_timestamp()))
              || CASE WHEN opening THEN jsonb_build_object('count', 'OPENING') ELSE jsonb_build_object('close_event_id', c->>'event_id') END;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN plan || jsonb_build_object('effect_digest', api._payload_hash(jsonb_build_object('action', 'ManageCashShift', 'contract', 'c201.manage-cash-shift.synthetic.r1', 'tenant_id', p_tenant) || plan));
END $$;

-- ---------------------------------------------------------------- 3. a site and its drawers
-- did this database ever have a synthetic marker? Bound at creation, as sas.live_synthetic_marker (044): c10_definer does not enter the schema foundation
CREATE FUNCTION pay.synthetic_marker_recorded() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT EXISTS (SELECT 1 FROM foundation.synthetic_isolation_marker);
END;
CREATE FUNCTION pay.guard_site_close_drawers() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); n int;
BEGIN
    PERFORM pol.require_read_committed();
    IF sas.live_synthetic_marker() IS NULL THEN
        IF pay.synthetic_marker_recorded() THEN
            RAISE EXCEPTION 'HELD: SITE_CASH_DRAWERS_UNKNOWN: the drawers of this site cannot be read without a live synthetic isolation context; re-entry a live context, or Operational Activation'
                USING ERRCODE='55000'; END IF;
        RETURN NEW; END IF;
    PERFORM set_config('c10.aud_tenant', NEW.tenant_id::text, true);                 -- the writer of a site's events has no tenant context of its own (042)
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.site_cash:'||NEW.tenant_id::text||':'||NEW.site_id::text, 0));
    SELECT count(*) INTO n FROM pay.cash_shift s WHERE s.tenant_id = NEW.tenant_id AND s.site_id = NEW.site_id AND api._cash_shift_position(s.tenant_id, s.id)->>'state' <> 'CLOSED';
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF n > 0 THEN RAISE EXCEPTION 'site_cash_drawer_running' USING ERRCODE='23514', DETAIL=n::text; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER no_drawer_running BEFORE INSERT ON org.site_lifecycle FOR EACH ROW WHEN (NEW.kind = 'CLOSE') EXECUTE FUNCTION pay.guard_site_close_drawers();
CREATE FUNCTION pay.guard_drawer_site_open() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.site_cash:'||NEW.tenant_id::text||':'||NEW.site_id::text, 0));
    IF EXISTS (SELECT FROM org.site_lifecycle l WHERE l.tenant_id = NEW.tenant_id AND l.site_id = NEW.site_id AND l.kind = 'CLOSE') THEN
        RAISE EXCEPTION 'cash_shift_site_state' USING ERRCODE='23514', DETAIL='CLOSED'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER site_not_closed BEFORE INSERT ON pay.cash_shift FOR EACH ROW EXECUTE FUNCTION pay.guard_drawer_site_open();

-- ---------------------------------------------------------------- 4. ownership: everything here is private
REVOKE ALL ON FUNCTION api._cash_count_is_opening(uuid,uuid,uuid), api._cash_count(uuid,uuid,boolean), pay.synthetic_marker_recorded(), pay.guard_site_close_drawers(), pay.guard_drawer_site_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.synthetic_marker_recorded() TO c10_definer;
ALTER FUNCTION api._cash_count_is_opening(uuid,uuid,uuid) OWNER TO c10_definer;
ALTER FUNCTION api._cash_count(uuid,uuid,boolean) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._cash_count_is_opening(uuid,uuid,uuid), api._cash_count(uuid,uuid,boolean) TO c10_definer;
