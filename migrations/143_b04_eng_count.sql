-- 143 (PROVISIONAL file number; the final number is set on issue #113 at the train; card E6 #174, lane L1, C10-ENGINE): counting the stock.
-- C-031 RecordCount r1 (what was counted) and C-209 ApproveCountAdjustment r1 (the difference is booked).
-- Sources: Center K-152 (3)-(8) (ruled 2026-12-25);
-- K-149 (1) (role STOCK_COUNT_DIFFERENCE); BP_Command_Fields C-031, C-209 (E12, E21R: evidence-only count, watermark for every account, exact
-- independent approval, HOLD / recount if changed, one use of a discrepancy); 089 / 090 (tables and stubs); 116 / 118 (stock engine); 141 (the sheet);
-- 142 (place, quantity, locks, basis of a pool); H-20.3, H-21.2 (a), H-21.5.
--
-- C-031: a person counts stock accounts of ONE place at ONE moment. In one transaction: the count, a line per account with the quantity as counted
--   and in the base unit, what the books held (never shown to the caller, not in the result either) with the movement watermark of the account,
--   and a discrepancy for every account that differs. No stock moves and no journal is written.
-- C-209: other people approve chosen discrepancies of one count; each becomes one stock movement with its journal, all in one transaction:
--     fewer than the books: Dr STOCK_COUNT_DIFFERENCE / Cr the account the pool stands on, at the moving average (the engine values it);
--     more than the books:  Dr the account the pool stands on / Cr STOCK_COUNT_DIFFERENCE, at the pool's average, half-up at 8 places.
--
-- What 143 opens, and only that:
--   * the six tables of 089 / 090 that a count needs lose their CHECK (false): count_session (+ evidence_id, sheet_no), count_observation
--     (+ base_qty), serial_count_snapshot (rows of kind NON_SERIAL only; serial rows stay refused by CHECK), count_discrepancy (kind QUANTITY only),
--     count_adjustment and count_adjustment_line.
--   * api.record_count and api.approve_count_adjustment (signatures, owner, ACL and search_path unchanged). Contracts c31.record-count.synthetic.r1
--     and c209.approve-count-adjustment.synthetic.r1; K-1 HELD -> SUPPORTED through iam._promote_grantable_action; K-5 MANDATORY.
--   * private helpers: api._stock_account_state, api._stock_pool_totals, api._count_request, api._count_adjustment_request,
--     api._count_adjustment_plan.
--
-- RecordCount request: location_id, snapshot_at, observations[1..1000] of {account_id, observed_qty (0 allowed), uom_id}, evidence_ids (exactly
--   one, a COUNT sheet of 141). serial_ids and evidence_ref of a line and a second evidence id are HELD by name when given.
-- ApproveCountAdjustment request: count_id, discrepancy_ids[1..1000], review_id (an APPROVE decision of the approval), reason.
-- Result of both: result_id (the count / the adjustment), command_receipt_id, audit_seq, replayed. The receipt's projection names the
--   discrepancies, and for an adjustment its movements, journals and value.
--
-- Rules:
--   * AUTHORITY: RecordCount at the SITE of the sheet; an unknown sheet and a sheet of a site without a grant answer the same (42501).
--     ApproveCountAdjustment at the tenant root, where the approval route (056) lives.
--   * MOMENT: snapshot_at is when the goods were counted, never in the future. A count is HELD when anything was recorded on, or is dated on, one of
--     its accounts after that moment: count again. The same is asked again, under the pool's lock, when the difference is booked.
--   * ACCOUNT: only a stock account that exists at that place; goods without one are received or opened first, never counted into being.
--   * SHEET: a COUNT sheet of the site of the place; one sheet, one count; its number once per site (a count is never taken back).
--   * SECOND PERSON: always, also where the tenant never adopted an approval setting (then the default route of 132 serves). The approval (056 route, MONETARY) names exactly this count, these discrepancies, their quantities and the reason. Its amount
--     is a ceiling for the sum of all differences without sign, so that a gain never hides a loss. Neither the person who books the difference nor
--     anybody who approved it may be the person who counted.
--   * DAY: a difference is dated snapshot_at. If that day's period is closed, or the pool already moved in a later period, the engines hold it:
--     count again.
--   * More goods than the books where the pool holds nothing have no average: HELD (K-141).
--   * CORRECTION: C-210 does not reverse a count difference (its source is not in api._reversible_stock_sources); a new count corrects it.
-- Lock order: request key, sheet number and then the moment (C-031) or the count (C-209), account roles (shared), item profiles (shared), pools, each sorted (as 137 and 142).
-- Not here: serials and lots (E7 and later), a count of goods owned by somebody else, a limit without a second person (K-152 (4)), and the list of
--   accounts to count for a screen (a read of the connect lane; it must not show the quantity of the books).
-- K-3: replaces api.record_count and api.approve_count_adjustment (089), each checked by hash first.
-- Renumbering: the file name and the '143' in the last section. Tests: tests/b04-eng-count-postgres.mjs (receipt key b04_ek_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._stock_sheet_place(uuid,uuid,text,uuid,timestamptz,timestamptz)') IS NULL OR to_regprocedure('api._stock_pool_basis(uuid,uuid,uuid,uuid,uuid)') IS NULL
       OR to_regprocedure('api._account_role_at(uuid,uuid,uuid,text,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '143 requires 124 and 142' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._stock_account_state(uuid,uuid)') IS NOT NULL
       OR (SELECT count(*) FROM pg_constraint WHERE conname IN ('count_session_unadmitted','count_observation_unadmitted','serial_count_snapshot_unadmitted','count_discrepancy_unadmitted',
                                                               'count_adjustment_unadmitted','count_adjustment_line_unadmitted')) <> 6
       OR (SELECT count(*) FROM iam.grantable_action g WHERE g.state='HELD' AND (g.action_key, g.handler, g.handler_migration) IN (('RecordCount','record_count','071'),('ApproveCountAdjustment','approve_count_adjustment','071'))) <> 2 THEN
        RAISE EXCEPTION '143 expects RecordCount and ApproveCountAdjustment HELD and none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.record_count(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '6b1fb576c3eafd9da8914864c19c480410d16fe0ad6ac8a571e1e52555d905ca'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.approve_count_adjustment(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM 'a11d90ddca7edf90e3db5b489fceb38835cdd1943d01b01bcb257724ea2154aa' THEN
        RAISE EXCEPTION '143 base differs from the reviewed body of api.record_count or api.approve_count_adjustment' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
ALTER TABLE inv.count_session DROP CONSTRAINT count_session_unadmitted;
ALTER TABLE inv.count_session ADD CONSTRAINT count_session_observed CHECK (state = 'OBSERVED');
ALTER TABLE inv.count_session ADD COLUMN evidence_id uuid NOT NULL;
ALTER TABLE inv.count_session ADD COLUMN sheet_no text NOT NULL CONSTRAINT count_session_sheet_no_check CHECK (sheet_no COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$');
ALTER TABLE inv.count_session ADD CONSTRAINT count_session_one_sheet UNIQUE (tenant_id, evidence_id);
ALTER TABLE inv.count_session ADD CONSTRAINT count_session_evidence_id_fkey FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX count_session_sheet_no ON inv.count_session (tenant_id, sheet_no);
ALTER TABLE inv.count_observation DROP CONSTRAINT count_observation_unadmitted;
ALTER TABLE inv.count_observation ADD COLUMN base_qty numeric(38,12) NOT NULL CONSTRAINT count_observation_base_qty_check CHECK (base_qty >= 0);
ALTER TABLE inv.count_observation ADD CONSTRAINT count_observation_one_account UNIQUE (tenant_id, parent_id, account_id);
ALTER TABLE inv.count_observation ADD CONSTRAINT count_observation_r1 CHECK (serial_ids IS NULL AND evidence_ref IS NULL);
ALTER TABLE inv.serial_count_snapshot DROP CONSTRAINT serial_count_snapshot_unadmitted;
ALTER TABLE inv.serial_count_snapshot ADD CONSTRAINT serial_count_snapshot_r1
    CHECK (tracking_kind IS NOT NULL AND tracking_kind = 'NON_SERIAL' AND expected_base_qty IS NOT NULL AND expected_base_qty >= 0 AND base_uom_id IS NOT NULL AND tracking_policy_version_id IS NULL);
ALTER TABLE inv.count_discrepancy DROP CONSTRAINT count_discrepancy_unadmitted;
ALTER TABLE inv.count_discrepancy ADD CONSTRAINT count_discrepancy_r1 CHECK (kind = 'QUANTITY' AND serial_id IS NULL AND comparison_version = 1 AND signed_base_delta <> 0);
ALTER TABLE inv.count_adjustment DROP CONSTRAINT count_adjustment_unadmitted;
ALTER TABLE inv.count_adjustment ADD CONSTRAINT count_adjustment_r1 CHECK (state = 'APPROVED' AND occurrence_id IS NOT NULL);
ALTER TABLE inv.count_adjustment_line DROP CONSTRAINT count_adjustment_line_unadmitted;
ALTER TABLE inv.count_adjustment_line ADD CONSTRAINT count_adjustment_line_r1 CHECK (movement_id IS NOT NULL AND journal_id IS NOT NULL AND signed_base_delta <> 0);
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['count_session','count_observation','serial_count_snapshot','count_discrepancy','count_adjustment','count_adjustment_line'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b04_producer BEFORE INSERT ON inv.%I FOR EACH ROW EXECUTE FUNCTION inv.guard_stock_document_insert(%L)', t, CASE WHEN t IN ('count_session','count_observation','count_adjustment') THEN 'S5' ELSE 'S6' END);
        EXECUTE format('GRANT INSERT ON inv.%I TO c10_definer', t);
        EXECUTE format('DROP POLICY c10_definer_select ON inv.%I', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON inv.%I FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON inv.%I FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 2. private helpers
-- what the books hold on one stock account, and its watermark. Movements are append-only, so their number and quantity name one state of it.
CREATE FUNCTION api._stock_account_state(p_tenant uuid, p_account uuid, OUT qty numeric, OUT last_at timestamptz, OUT watermark text)
RETURNS record
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH m AS (
        SELECT i.qty, i.created_at, i.occurred_at FROM inv.movement i WHERE i.tenant_id = p_tenant AND i.to_account_id = p_account
        UNION ALL
        SELECT -o.qty, o.created_at, o.occurred_at FROM inv.movement o WHERE o.tenant_id = p_tenant AND o.from_account_id = p_account),
    s AS (SELECT count(*) AS n, coalesce(sum(m.qty), 0) AS q, max(greatest(m.created_at, m.occurred_at)) AS at FROM m)
    SELECT trim_scale(s.q), s.at, api._payload_hash(jsonb_build_object('account_id', p_account, 'movements', s.n, 'qty', trim_scale(s.q)::text, 'last_at', api._instant(s.at)))::text FROM s
$$;

-- quantity and value of the pool an item stands in at a site (the caller holds the pool's lock)
CREATE FUNCTION api._stock_pool_totals(p_tenant uuid, p_entity uuid, p_business uuid, p_item uuid, p_site uuid, OUT qty numeric, OUT value numeric)
RETURNS record
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE psite uuid := api._stock_pool_site(p_tenant, p_business, p_item, p_site); accts uuid[];
BEGIN
    SELECT array_agg(a.id) INTO accts FROM inv.stock_account a
      JOIN org.location l ON l.tenant_id = p_tenant AND l.id = a.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
     WHERE a.tenant_id = p_tenant AND a.title_entity_id = p_entity AND a.item_id = p_item AND s.business_id = p_business AND (psite IS NULL OR s.id = psite);
    SELECT coalesce(sum(x.sgn * x.q), 0), coalesce(sum(x.sgn * c.base_value), 0) INTO qty, value FROM (
        SELECT i.id, i.qty AS q, 1 AS sgn FROM inv.movement i WHERE i.tenant_id = p_tenant AND i.to_account_id = ANY (accts)
        UNION ALL
        SELECT o.id, o.qty, -1 FROM inv.movement o WHERE o.tenant_id = p_tenant AND o.from_account_id = ANY (accts)) x
      JOIN fin.cost_layer c ON c.tenant_id = p_tenant AND c.movement_id = x.id;
END $$;

CREATE FUNCTION api._count_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; lines jsonb := '[]'::jsonb; held text[] := '{}'; k text; t timestamptz;
BEGIN
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('location_id','snapshot_at','observations','evidence_ids'))
          AND ops._s4_uuid(q->'location_id') AND jsonb_typeof(q->'snapshot_at') = 'string'
          AND (q->>'snapshot_at') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
          AND jsonb_typeof(q->'evidence_ids') = 'array' AND jsonb_array_length(q->'evidence_ids') BETWEEN 1 AND 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'evidence_ids') x WHERE NOT coalesce(ops._s4_uuid(x), false))
          AND jsonb_typeof(q->'observations') = 'array' AND jsonb_array_length(q->'observations') BETWEEN 1 AND 1000;
    IF ok THEN BEGIN t := (q->>'snapshot_at')::timestamptz; ok := isfinite(t); EXCEPTION WHEN others THEN ok := false; END; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'record_count_request_invalid' USING ERRCODE='23514'; END IF;
    IF jsonb_array_length(q->'evidence_ids') > 1 THEN held := held || 'a second evidence_id'::text; END IF;
    FOR l IN SELECT x FROM jsonb_array_elements(q->'observations') WITH ORDINALITY z(x, o) ORDER BY o LOOP
        ok := jsonb_typeof(l) = 'object'
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('account_id','observed_qty','uom_id','serial_ids','evidence_ref'))
              AND ops._s4_uuid(l->'account_id') AND ops._s4_uuid(l->'uom_id')
              AND jsonb_typeof(l->'observed_qty') = 'string' AND (l->>'observed_qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$';
        IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'record_count_request_invalid' USING ERRCODE='23514'; END IF;
        FOREACH k IN ARRAY ARRAY['serial_ids','evidence_ref'] LOOP
            IF l ? k AND jsonb_typeof(l->k) <> 'null' AND k <> ALL (held) THEN held := held || k; END IF;
        END LOOP;
        lines := lines || jsonb_build_array(jsonb_build_object('account_id', l->>'account_id', 'uom_id', l->>'uom_id', 'observed_qty', trim_scale((l->>'observed_qty')::numeric)::text));
    END LOOP;
    -- one line per account: two would leave open which one was counted
    IF (SELECT count(DISTINCT x->>'account_id') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines) THEN
        RAISE EXCEPTION 'record_count_request_invalid' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('location_id', q->>'location_id', 'snapshot_at', api._instant(t), 'evidence_id', q->'evidence_ids'->>0, 'observations', lines, 'held', to_jsonb(held));
END $$;

CREATE FUNCTION api._count_adjustment_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean;
BEGIN
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('count_id','discrepancy_ids','review_id','reason'))
          AND ops._s4_uuid(q->'count_id') AND (NOT q ? 'review_id' OR ops._s4_uuid(q->'review_id'))
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000 AND q->>'reason' ~ '[^[:space:]]'
          AND jsonb_typeof(q->'discrepancy_ids') = 'array' AND jsonb_array_length(q->'discrepancy_ids') BETWEEN 1 AND 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'discrepancy_ids') x WHERE NOT coalesce(ops._s4_uuid(x), false));
    IF ok THEN ok := (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(q->'discrepancy_ids') x) = jsonb_array_length(q->'discrepancy_ids'); END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'approve_count_adjustment_request_invalid' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('count_id', q->>'count_id', 'review_id', q->>'review_id', 'reason', q->>'reason',
        'discrepancy_ids', (SELECT jsonb_agg(x ORDER BY x COLLATE "C") FROM jsonb_array_elements_text(q->'discrepancy_ids') x));
END $$;

-- the adjustment an approval is bound to: the count, each discrepancy with its basis, the reason; no value (the approval's amount is the ceiling)
CREATE FUNCTION api._count_adjustment_plan(p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; cs record; ent uuid; cur text; did uuid; d record; o record; lines jsonb := '[]'::jsonb; content jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    SELECT c.id, c.observer_id, c.snapshot_at, c.location_id, s.id AS site_id, s.business_id INTO cs FROM inv.count_session c
      JOIN org.location l ON l.tenant_id = p_tenant AND l.id = c.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
     WHERE c.tenant_id = p_tenant AND c.id = (q->>'count_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'count_unknown' USING ERRCODE='23503'; END IF;
    SELECT e.id, e.base_currency INTO ent, cur FROM org.business_entity be JOIN org.legal_entity e ON e.tenant_id = be.tenant_id AND e.id = be.entity_id
     WHERE be.tenant_id = p_tenant AND be.business_id = cs.business_id AND be.association_period @> cs.snapshot_at;
    -- one discrepancy at a time, each by its key: one join over the whole list let the planner compare every line with every other
    FOR did IN SELECT x::uuid FROM jsonb_array_elements_text(q->'discrepancy_ids') x LOOP
        SELECT x.id, x.observation_id, x.snapshot_id, x.signed_base_delta, x.base_uom_id, x.basis_hash INTO d FROM inv.count_discrepancy x WHERE x.tenant_id = p_tenant AND x.id = did;
        IF NOT FOUND THEN RAISE EXCEPTION 'count_discrepancy_unknown' USING ERRCODE='23503'; END IF;
        SELECT x.line_no, x.account_id INTO o FROM inv.count_observation x WHERE x.tenant_id = p_tenant AND x.id = d.observation_id AND x.parent_id = cs.id;
        IF NOT FOUND THEN RAISE EXCEPTION 'count_discrepancy_unknown' USING ERRCODE='23503'; END IF;      -- of another count
        lines := lines || jsonb_build_array(jsonb_build_object('discrepancy_id', d.id, 'line_no', o.line_no, 'account_id', o.account_id,
                   'item_id', (SELECT a.item_id FROM inv.stock_account a WHERE a.tenant_id = p_tenant AND a.id = o.account_id),
                   'signed_base_delta', trim_scale(d.signed_base_delta)::text, 'base_uom_id', d.base_uom_id, 'basis_hash', d.basis_hash,
                   'watermark', (SELECT sn.movement_watermark FROM inv.serial_count_snapshot sn WHERE sn.tenant_id = p_tenant AND sn.id = d.snapshot_id)));
    END LOOP;
    SELECT jsonb_agg(x ORDER BY (x->>'line_no')::int) INTO lines FROM jsonb_array_elements(lines) x;
    content := jsonb_build_object('action', 'ApproveCountAdjustment', 'contract', 'c209.approve-count-adjustment.synthetic.r1', 'tenant_id', p_tenant, 'count_id', cs.id,
                   'snapshot_at', api._instant(cs.snapshot_at), 'location_id', cs.location_id, 'currency', cur, 'reason', q->>'reason', 'lines', lines);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('effect_digest', api._payload_hash(content), 'observer_id', cs.observer_id, 'site_id', cs.site_id, 'business_id', cs.business_id, 'entity_id', ent);
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace
              AND p.proname IN ('_stock_account_state','_stock_pool_totals','_count_request','_count_adjustment_request','_count_adjustment_plan') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 3. C-031 RecordCount r1
CREATE OR REPLACE FUNCTION api.record_count(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; pl jsonb; snap timestamptz; at timestamptz;
        eid uuid; loc uuid; ent uuid; biz uuid; sit uuid; ln jsonb; acc record; b jsonb; bk record; n int := 0; oid uuid; sid uuid; did uuid; delta numeric;
        dids uuid[] := '{}'; items uuid[]; s bigint; res jsonb; st text; msg text; det text; hin text;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_count_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._count_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordCount acts only inside a live synthetic isolation context (K-152); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordCount', 'tenant_id', p_tenant, 'request', q));
    eid := (q->>'evidence_id')::uuid; loc := (q->>'location_id')::uuid;
    -- authority at the site the sheet was registered at; an unknown sheet is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    SELECT p.scope_id INTO sc FROM ops.artifact_provenance p WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'STOCK_SHEET';
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RecordCount');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordCount');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.count_session.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordCount', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'count_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'inv.count_session'
               AND a.subject_id = (prior.result_projection->>'count_id')::uuid AND a.action_key = 'RecordCount'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: COUNT_MEMBER_HELD: RecordCount r1 does not carry %; re-entry the serial card, or a rule for more than one sheet',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    snap := timestamptz 'epoch' + (q->>'snapshot_at')::bigint * interval '1 microsecond';
    at := clock_timestamp();
    IF snap > at THEN RAISE EXCEPTION 'count_moment_in_future' USING ERRCODE='23514'; END IF;
    pl := api._stock_sheet_place(p_tenant, eid, 'COUNT', loc, snap, at);
    ent := (pl->>'entity_id')::uuid; biz := (pl->>'business_id')::uuid; sit := (pl->>'site_id')::uuid;
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_sheet:' || p_tenant::text || ':' || sit::text || ':COUNT:' || (pl->>'sheet_no'), 0));
    IF EXISTS (SELECT FROM inv.count_session x WHERE x.tenant_id = p_tenant AND x.evidence_id = eid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM inv.count_session x JOIN org.location l ON l.tenant_id = p_tenant AND l.id = x.location_id AND l.site_id = sit
                WHERE x.tenant_id = p_tenant AND x.sheet_no = pl->>'sheet_no') THEN RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    -- one count per place and moment: two entered together would otherwise meet at the unique key and read as a fault
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.count_moment:' || p_tenant::text || ':' || loc::text || ':' || (q->>'snapshot_at'), 0));
    IF EXISTS (SELECT FROM inv.count_session x WHERE x.tenant_id = p_tenant AND x.location_id = loc AND x.snapshot_at = snap) THEN
        RAISE EXCEPTION 'count_already_recorded_for_moment' USING ERRCODE='23505'; END IF;
    -- nothing moves on these stocks while the books are read
    SELECT array_agg(a.item_id) INTO items FROM jsonb_array_elements(q->'observations') x JOIN inv.stock_account a ON a.tenant_id = p_tenant AND a.id = (x->>'account_id')::uuid;
    PERFORM api._lock_stock_pools(p_tenant, ent, biz, sit, coalesce(items, '{}'::uuid[]));
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.count_session',rid::text,h,w.actor_id,snap,at,'RECORDED');
    INSERT INTO inv.count_session (id,tenant_id,version,created_at,updated_at,location_id,snapshot_at,state,observer_id,evidence_id,sheet_no)
      VALUES (rid,p_tenant,1,at,at,loc,snap,'OBSERVED',w.actor_id,eid,pl->>'sheet_no');
    BEGIN
        FOR ln IN SELECT x FROM jsonb_array_elements(q->'observations') WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := n + 1;
            SELECT a.id, a.item_id, a.version INTO acc FROM inv.stock_account a
             WHERE a.tenant_id = p_tenant AND a.id = (ln->>'account_id')::uuid AND a.location_id = loc AND a.title_entity_id = ent;
            IF NOT FOUND THEN RAISE EXCEPTION 'count_account_unknown' USING ERRCODE='23503'; END IF;
            b := api._stock_base_quantity(p_tenant, acc.item_id, (ln->>'uom_id')::uuid, (ln->>'observed_qty')::numeric, snap, at);
            SELECT * INTO bk FROM api._stock_account_state(p_tenant, acc.id);
            IF bk.last_at > snap THEN
                RAISE EXCEPTION 'HELD: COUNT_STOCK_MOVED: goods moved on this stock after the moment of the count; re-entry a new count' USING ERRCODE='55000'; END IF;
            oid := gen_random_uuid(); sid := gen_random_uuid(); delta := (b->>'base_qty')::numeric - bk.qty;
            INSERT INTO inv.count_observation (id,tenant_id,parent_id,line_no,account_id,observed_qty,uom_id,base_qty)
              VALUES (oid,p_tenant,rid,n,acc.id,(ln->>'observed_qty')::numeric,(ln->>'uom_id')::uuid,(b->>'base_qty')::numeric);
            INSERT INTO inv.serial_count_snapshot (id,tenant_id,observation_id,account_id,account_version,movement_watermark,membership_hash,captured_at,tracking_kind,expected_base_qty,base_uom_id)
              VALUES (sid,p_tenant,oid,acc.id,acc.version,bk.watermark,api._payload_hash('[]'::jsonb),at,'NON_SERIAL',bk.qty,(b->>'base_uom_id')::uuid);
            IF delta <> 0 THEN
                did := gen_random_uuid(); dids := dids || did;
                INSERT INTO inv.count_discrepancy (id,tenant_id,observation_id,snapshot_id,comparison_version,ordinal,signed_base_delta,base_uom_id,kind,basis_hash)
                  VALUES (did,p_tenant,oid,sid,1,n,delta,(b->>'base_uom_id')::uuid,'QUANTITY',
                    api._payload_hash(jsonb_build_object('observation_id', oid, 'snapshot_id', sid, 'account_id', acc.id, 'counted', b->>'base_qty', 'books', bk.qty::text,
                                                         'signed_base_delta', trim_scale(delta)::text, 'watermark', bk.watermark, 'comparison_version', 1)));
            END IF;
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text), HINT = coalesce(hin, '');
    END;
    -- which lines differ is named; how much the books held is not
    res := jsonb_build_object('count_id', rid, 'state', 'OBSERVED', 'site_id', sit, 'discrepancy_ids', to_jsonb(dids));
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordCount',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c31.record-count.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordCount', 'inv.count_session', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. C-209 ApproveCountAdjustment r1
CREATE OR REPLACE FUNCTION api.approve_count_adjustment(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); root uuid; w record; prior ops.command_receipt; plan jsonb; at timestamptz; snap timestamptz; ap record; e record;
        ent uuid; biz uuid; sit uuid; loc uuid; ln jsonb; bk record; bs record; pool record; delta numeric; val numeric; diff uuid; out jsonb; n int := 0; total numeric := 0;
        mids uuid[] := '{}'; jids uuid[] := '{}'; s bigint; res jsonb; st text; msg text; det text; hin text;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'approve_count_adjustment_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._count_adjustment_request(p_request);
    IF q->>'review_id' IS NULL THEN RAISE EXCEPTION 'approve_count_adjustment_request_invalid' USING ERRCODE='23514'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ApproveCountAdjustment acts only inside a live synthetic isolation context (K-152); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ApproveCountAdjustment', 'tenant_id', p_tenant, 'request', q));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'ApproveCountAdjustment');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ApproveCountAdjustment');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.count_adjustment.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ApproveCountAdjustment', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'adjustment_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'inv.count_adjustment'
               AND a.subject_id = (prior.result_projection->>'adjustment_id')::uuid AND a.action_key = 'ApproveCountAdjustment'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._count_adjustment_plan(p_tenant, q);
    PERFORM api._aud_context(p_tenant);
    ent := (plan->>'entity_id')::uuid; biz := (plan->>'business_id')::uuid; sit := (plan->>'site_id')::uuid; loc := (plan->>'location_id')::uuid;
    snap := timestamptz 'epoch' + (plan->>'snapshot_at')::bigint * interval '1 microsecond';
    IF w.actor_id = (plan->>'observer_id')::uuid THEN RAISE EXCEPTION 'count_adjustment_by_the_counter' USING ERRCODE='23514'; END IF;
    -- one adjustment of a count at a time, and a discrepancy already booked is named before an approval is looked at or spent
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.count_adjustment:' || p_tenant::text || ':' || (q->>'count_id'), 0));
    IF EXISTS (SELECT FROM jsonb_array_elements_text(q->'discrepancy_ids') z WHERE EXISTS (SELECT FROM inv.count_adjustment_line x WHERE x.tenant_id = p_tenant AND x.discrepancy_id = z::uuid)) THEN
        RAISE EXCEPTION 'count_discrepancy_already_adjusted' USING ERRCODE='23505'; END IF;
    -- the approval the caller names, of exactly this adjustment
    SELECT r.id AS request_id, r.payload->>'amount' AS ceiling INTO ap FROM pol.review_decision d JOIN pol.action_request r ON r.tenant_id = p_tenant AND r.id = d.request_id
     WHERE d.tenant_id = p_tenant AND d.id = (q->>'review_id')::uuid AND d.decision = 'APPROVE' AND r.scope_id = root AND r.action_key = 'ApproveCountAdjustment' AND r.state = 'APPROVED'
       AND r.payload->>'effect_digest' = plan->>'effect_digest';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'HELD: COUNT_APPROVAL_HELD: a count difference needs an approval of exactly this count, these differences and this reason (056 route); its amount is the highest value it covers'
            USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = ap.request_id AND d.decision = 'APPROVE' AND d.reviewer_id = (plan->>'observer_id')::uuid) THEN
        RAISE EXCEPTION 'count_adjustment_approved_by_the_counter' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ApproveCountAdjustment', ap.ceiling, plan->>'currency', plan->>'effect_digest', ap.request_id);
    PERFORM api._aud_context(p_tenant);
    diff := api._account_role_at(p_tenant, ent, biz, 'STOCK_COUNT_DIFFERENCE', snap);
    PERFORM api._lock_stock_pools(p_tenant, ent, biz, sit, ARRAY(SELECT (x->>'item_id')::uuid FROM jsonb_array_elements(plan->'lines') x));
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.count_adjustment',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO inv.count_adjustment (id,tenant_id,occurrence_id,version,created_at,state,count_id,discrepancy_ids,review_id,reason)
      VALUES (rid,p_tenant,occ,1,at,'APPROVED',(q->>'count_id')::uuid,q->'discrepancy_ids',(q->>'review_id')::uuid,q->>'reason');
    BEGIN
        FOR ln IN SELECT x FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := (ln->>'line_no')::int; delta := (ln->>'signed_base_delta')::numeric;
            SELECT * INTO bk FROM api._stock_account_state(p_tenant, (ln->>'account_id')::uuid);
            IF bk.watermark <> ln->>'watermark' THEN
                RAISE EXCEPTION 'HELD: COUNT_STOCK_MOVED: goods moved on this stock after the moment of the count; re-entry a new count' USING ERRCODE='55000'; END IF;
            SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, ent, biz, (ln->>'item_id')::uuid, sit);
            val := NULL;
            IF delta > 0 THEN
                SELECT * INTO pool FROM api._stock_pool_totals(p_tenant, ent, biz, (ln->>'item_id')::uuid, sit);
                IF pool.qty <= 0 THEN
                    RAISE EXCEPTION 'HELD: COUNT_SURPLUS_NO_AVERAGE: more goods than the books where the books hold none have no average value; re-entry K-141, or a receipt or an opening for them' USING ERRCODE='55000'; END IF;
                val := trim_scale(div(2 * pool.value * delta * 100000000 + pool.qty, 2 * pool.qty) * 0.00000001);      -- half-up at 8 places, exact
                IF val <= 0 THEN RAISE EXCEPTION 'HELD: COUNT_SURPLUS_ZERO_VALUE: the difference is worth less than the books can hold (K-141)' USING ERRCODE='55000'; END IF;
            END IF;
            out := api._post_stock_movement(p_tenant, occ, 'inv.count_discrepancy:' || n, e.policy_version_id, snap,
                     jsonb_build_object('direction', CASE WHEN delta > 0 THEN 'RECEIPT' ELSE 'ISSUE' END, 'entity_id', ent, 'business_id', biz, 'location_id', loc, 'item_id', ln->>'item_id',
                        'qty', trim_scale(abs(delta))::text, 'uom_id', ln->>'base_uom_id', 'inventory_account_id', bs.inventory_account_id, 'offset_account_id', diff,
                        'method_version_ref', bs.method_version_ref) || CASE WHEN delta > 0 THEN jsonb_build_object('value', val::text) ELSE '{}'::jsonb END, NULL);
            PERFORM api._aud_context(p_tenant);
            mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid; total := total + (out->>'value')::numeric;
            INSERT INTO inv.count_adjustment_line (id,tenant_id,adjustment_id,discrepancy_id,action_request_id,review_id,movement_id,journal_id,approved_basis_hash,signed_base_delta)
              VALUES (gen_random_uuid(),p_tenant,rid,(ln->>'discrepancy_id')::uuid,ap.request_id,(q->>'review_id')::uuid,(out->>'movement_id')::uuid,(out->>'journal_id')::uuid,ln->>'basis_hash',delta);
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text), HINT = coalesce(hin, '');
    END;
    IF total > ap.ceiling::numeric THEN
        RAISE EXCEPTION 'HELD: COUNT_ABOVE_APPROVAL_HELD: the differences are worth % now, more than the approved %; re-entry a new approval', trim_scale(total), ap.ceiling USING ERRCODE='55000'; END IF;
    res := jsonb_build_object('adjustment_id', rid, 'state', 'APPROVED', 'count_id', q->>'count_id', 'site_id', sit, 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids),
             'total', trim_scale(total)::text, 'currency', plan->>'currency', 'approved_ceiling', ap.ceiling, 'effect_digest', plan->>'effect_digest', 'policy_version_id', e.policy_version_id,
             'enforcement_id', e.enforcement_id, 'approval_request_id', ap.request_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ApproveCountAdjustment',p_idempotency_key,h,'RECORDED',w.actor_id,root,'c209.approve-count-adjustment.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'ApproveCountAdjustment', 'inv.count_adjustment', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('RecordCount', 'record_count', '071', '143');
SELECT iam._promote_grantable_action('ApproveCountAdjustment', 'approve_count_adjustment', '071', '143');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RecordCount','MANDATORY','{record_count}','143','B04 E6 C-031 RecordCount r1 (K-152): synthetic-only blind count with the movement watermark of every account; no stock moves'),
    ('ApproveCountAdjustment','MANDATORY','{approve_count_adjustment}','143','B04 E6 C-209 ApproveCountAdjustment r1 (K-152): synthetic-only count difference with other people''s approval, stock and journal in one transaction');
