-- 203 PROVISIONAL NUMBER (card B5-2 #188, the two follow-ups of Center K-174 (5); lane L1, C10-ENGINE), stacked on 202. The final number is set on issue #113 by the Integrator.
-- C-322 CancelWorkOrder r1 and C-323 ReverseYield r1: an order that is not made after all, and a yield that was written down wrongly. Both only with a second person.
-- Sources: Center K-174 (5), K-158, K-165, K-183 (ruled 2026-12-25: the numbers and (2) to (7) as built); H-20.3 (never relaxed), H-21.5 (reversal by link only), H-21.34; the pattern of
--   C-210 (123) for the movements and of C-319 (194) for the reviewed request.
--
-- C-323 ReverseYield {yield_id, reason, evidence_id}: every movement of the yield is taken back by one linked, opposite movement with its opposite journal, at the value it was
--   written with. The value waits on WORK_IN_PROGRESS again and the order is open again: materials can be taken or returned, the right yield can be written, or the order can
--   be cancelled. When nothing good had come out, the journal that wrote the value off is reversed.
--   * AUTHORITY at the order's site, and another person's approval of exactly this reversal (056 route at the root of the workspace, its amount covers the value). Whoever
--     wrote the yield down does not approve it.
--   * THE GOODS MUST STILL BE THERE: as many as came out, in the place and the lot they were put in, and the stock must still bear their value (inv.movement, 118). What was
--     used, sold or moved comes back by its own command first. The engine refuses it otherwise, and then no line of the yield moves.
--   * It is dated now. A period that was reported is not rewritten. For the same reason nothing is entered on the order afterwards with a date before the reversal: until then
--     the value was in the goods, and a second yield of that day would take it from WORK_IN_PROGRESS twice.
--   * The links between the lots stay as they were written: a recall that looks at one lot too many is safe, one too few is not.
-- C-322 CancelWorkOrder {work_order_id, reason, review_id}: the order is closed for good. No goods and no money move.
--   * Only while nothing of it is in the pot: no materials were taken, or all of them came back. An order with a yield is not cancelled; its yield is taken back first.
--   * AUTHORITY at the root of the workspace and a reviewed request (052), as C-319: asked by one person, approved by another, applied once by the person who asked. In a
--     workspace without any approval setting the default route serves it (one independent reviewer).
-- WHAT STAYS. Nothing is changed or deleted: the order, its yield, their papers and their numbers stay; each undoing is a row of its own with who, when, why and the approval.
-- ONE YIELD STANDS. An order can have a second yield only after the first was taken back; the table itself says so (yield_one_per_order over the reversal it follows).
-- NOT HERE: taking a transformation back (C-038), a part of a yield, a cancelled order opened again.
-- Synthetic only, as 200 to 202. Lock order: request key, the order, the profiles, the pools; as 201.
-- K-3: replaces api._work_order_state (201), api._require_open_order and api._work_order_open_from (200), and pol.default_route_serves (164), all checked by hash.
-- Renumbering: the file name and the '203' in the registry rows. Tests: tests/b05-undo-postgres.mjs.

DO $check$ DECLARE f record; BEGIN
    IF to_regclass('mfg.yield') IS NULL OR to_regclass('mfg.transformation') IS NULL THEN RAISE EXCEPTION '203 requires 201 and 202' USING ERRCODE='55000'; END IF;
    IF to_regclass('mfg.yield_reversal') IS NOT NULL OR to_regclass('mfg.work_order_cancellation') IS NOT NULL
       OR EXISTS (SELECT FROM iam.grantable_action WHERE action_key IN ('CancelWorkOrder','ReverseYield')) THEN
        RAISE EXCEPTION '203 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    FOR f IN SELECT * FROM (VALUES
        ('api._work_order_state(uuid,uuid)', '367d0d57f3c5044703040b69d27fe724bc695893c27df122ceeb81e37effd39f'),
        ('api._require_open_order(text)', 'eb469a1c339a3debca5d87ebbc9af77677f2139548a813a53c8e00a1e95c068e'),
        ('api._work_order_open_from(uuid,uuid)', '832bd27f15a763b59093f2d5aaca02d1e2a474ee3262a15bcb28c7d1ba9eaccd'),
        ('pol.default_route_serves(uuid,uuid,text,jsonb)', 'f2fd8c0b0a6dff22c9f05be8c34d26ee2bb9bda3296b0729dd98cedf7bb0fdff')) v(sig, h) LOOP
        IF to_regprocedure(f.sig) IS NULL
           OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(f.sig)) IS DISTINCT FROM f.h THEN
            RAISE EXCEPTION '203 base differs from the reviewed body of %', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE TABLE mfg.yield_reversal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version = 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    work_order_id uuid NOT NULL,
    yield_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    reason text NOT NULL CONSTRAINT yield_reversal_reason CHECK (length(btrim(reason)) BETWEEN 1 AND 500 AND reason = btrim(reason)),
    evidence_id uuid NOT NULL,
    value numeric(38,8) NOT NULL CHECK (value >= 0),                       -- what waits on WORK_IN_PROGRESS again
    loss_journal_id uuid,                                                  -- the reversal of the write-off, when nothing good had come out
    approval_request_id uuid NOT NULL,                                     -- the second person's
    UNIQUE (tenant_id, id),
    CONSTRAINT yield_reversal_of_order UNIQUE (tenant_id, work_order_id, id),
    CONSTRAINT yield_reversal_one_per_yield UNIQUE (tenant_id, yield_id),
    CONSTRAINT yield_reversal_one_occurrence UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT yield_reversal_one_approval UNIQUE (tenant_id, approval_request_id),
    CONSTRAINT yield_reversal_order_fkey FOREIGN KEY (tenant_id, work_order_id) REFERENCES mfg.work_order(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT yield_reversal_occurrence_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT yield_reversal_evidence_fkey FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT yield_reversal_loss_journal_fkey FOREIGN KEY (tenant_id, loss_journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT yield_reversal_approval_fkey FOREIGN KEY (tenant_id, approval_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX yield_reversal_yield ON mfg.yield_reversal (tenant_id, work_order_id, yield_id);
CREATE INDEX yield_reversal_evidence ON mfg.yield_reversal (tenant_id, evidence_id);
CREATE INDEX yield_reversal_loss_journal ON mfg.yield_reversal (tenant_id, loss_journal_id);
-- a yield and its order are named together, so a reversal can only be of this order's yield
ALTER TABLE mfg.yield ADD CONSTRAINT yield_of_order UNIQUE (tenant_id, work_order_id, id);
ALTER TABLE mfg.yield_reversal ADD CONSTRAINT yield_reversal_yield_fkey FOREIGN KEY (tenant_id, work_order_id, yield_id) REFERENCES mfg.yield(tenant_id, work_order_id, id) ON DELETE RESTRICT;

-- one yield of an order stands: the next one names the reversal it follows, and one reversal is followed once
ALTER TABLE mfg.yield ADD COLUMN follows_reversal_id uuid;
ALTER TABLE mfg.yield ADD CONSTRAINT yield_follows_reversal_fkey FOREIGN KEY (tenant_id, work_order_id, follows_reversal_id) REFERENCES mfg.yield_reversal(tenant_id, work_order_id, id) ON DELETE RESTRICT;
ALTER TABLE mfg.yield DROP CONSTRAINT yield_one_per_order;
ALTER TABLE mfg.yield ADD CONSTRAINT yield_one_per_order UNIQUE NULLS NOT DISTINCT (tenant_id, work_order_id, follows_reversal_id);
CREATE FUNCTION mfg.name_followed_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    SELECT r.id INTO NEW.follows_reversal_id FROM mfg.yield_reversal r WHERE r.tenant_id = NEW.tenant_id AND r.work_order_id = NEW.work_order_id
       AND NOT EXISTS (SELECT FROM mfg.yield y WHERE y.tenant_id = NEW.tenant_id AND y.work_order_id = NEW.work_order_id AND y.follows_reversal_id = r.id);
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mfg.name_followed_reversal() FROM PUBLIC;
CREATE TRIGGER name_followed_reversal BEFORE INSERT ON mfg.yield FOR EACH ROW EXECUTE FUNCTION mfg.name_followed_reversal();

CREATE TABLE mfg.work_order_cancellation (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version = 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    work_order_id uuid NOT NULL,
    reason text NOT NULL CONSTRAINT work_order_cancellation_reason CHECK (length(btrim(reason)) BETWEEN 1 AND 500 AND reason = btrim(reason)),
    approval_request_id uuid NOT NULL,                                     -- the second person's
    command_receipt_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    CONSTRAINT work_order_cancellation_once UNIQUE (tenant_id, work_order_id),
    CONSTRAINT work_order_cancellation_one_approval UNIQUE (tenant_id, approval_request_id),
    CONSTRAINT work_order_cancellation_one_receipt UNIQUE (tenant_id, command_receipt_id),
    CONSTRAINT work_order_cancellation_order_fkey FOREIGN KEY (tenant_id, work_order_id) REFERENCES mfg.work_order(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT work_order_cancellation_approval_fkey FOREIGN KEY (tenant_id, approval_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT work_order_cancellation_receipt_fkey FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['mfg.yield_reversal','mfg.work_order_cancellation'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b05_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION mfg.guard_b05_producer()', t);
        EXECUTE format('CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT, INSERT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 2. the state of an order, still worked out and never chosen
ALTER TABLE mfg.work_order DROP CONSTRAINT work_order_state_known;
ALTER TABLE mfg.work_order ADD CONSTRAINT work_order_state_known CHECK (state IN ('RELEASED','IN_PROGRESS','COMPLETED','CANCELLED'));
CREATE OR REPLACE FUNCTION api._work_order_state(p_tenant uuid, p_order uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN EXISTS (SELECT FROM mfg.work_order_cancellation x WHERE x.tenant_id = p_tenant AND x.work_order_id = p_order) THEN 'CANCELLED'
                WHEN EXISTS (SELECT FROM mfg.yield x WHERE x.tenant_id = p_tenant AND x.work_order_id = p_order
                               AND NOT EXISTS (SELECT FROM mfg.yield_reversal r WHERE r.tenant_id = p_tenant AND r.yield_id = x.id)) THEN 'COMPLETED'
                WHEN EXISTS (SELECT FROM mfg.wip_record x WHERE x.tenant_id = p_tenant AND x.work_order_id = p_order) THEN 'IN_PROGRESS' ELSE 'RELEASED' END
$$;
CREATE OR REPLACE FUNCTION api._require_open_order(p_state text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF p_state = 'COMPLETED' THEN RAISE EXCEPTION 'work_order_completed' USING ERRCODE='23514'; END IF;
    IF p_state = 'CANCELLED' THEN RAISE EXCEPTION 'work_order_cancelled' USING ERRCODE='23514'; END IF;
END $$;

CREATE OR REPLACE FUNCTION api._work_order_open_from(p_tenant uuid, p_order uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT greatest(least(o.created_at, o.planned_start), (SELECT max(r.created_at) FROM mfg.yield_reversal r WHERE r.tenant_id = p_tenant AND r.work_order_id = p_order))
      FROM mfg.work_order o WHERE o.tenant_id = p_tenant AND o.id = p_order
$$;

-- ---------------------------------------------------------------- 3. the default route also serves CancelWorkOrder
CREATE OR REPLACE FUNCTION pol.default_route_serves(p_tenant uuid, p_scope uuid, p_action text, p_payload jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN p_action='RegisterRuleDefinition'
                THEN p_payload->>'family_key' IS NOT DISTINCT FROM 'method_version_ref'
                     AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
                     AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant)
                WHEN p_action IN ('SetAccountRole','RegisterBankAccount','SetBusinessOption','CorrectLotExpiry','CancelWorkOrder')   -- K-165, K-176 (2), K-179 (1), K-183 (3)
                     AND p_payload->>'family_key' IS NOT DISTINCT FROM 'NONMONETARY_REQUEST'
                THEN pol.action_kind_in_force(p_tenant,p_scope,p_action) IS NOT DISTINCT FROM 'NONMONETARY'
                     AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
                     AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant)
                ELSE pol.action_kind_in_force(p_tenant,p_scope,p_action) IS NOT DISTINCT FROM 'MONETARY' AND pol.default_route_applies(p_tenant,p_action) END
$$;

-- ---------------------------------------------------------------- 4. ReverseYield r1
CREATE FUNCTION api._reverse_yield_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean;
BEGIN
    ok := jsonb_typeof(q) = 'object' AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['evidence_id','reason','yield_id']
          AND ops._s4_uuid(q->'yield_id') AND ops._s4_uuid(q->'evidence_id')
          AND jsonb_typeof(q->'reason') = 'string' AND length(btrim(q->>'reason')) BETWEEN 1 AND 500 AND (q->>'reason') !~ '[[:cntrl:]]';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'reverse_yield_request_invalid' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('yield_id', q->>'yield_id', 'evidence_id', q->>'evidence_id', 'reason', btrim(q->>'reason'));
END $$;

-- what a reversal will do, worked out in one place (writes nothing): its digest is what the second person approves
CREATE FUNCTION api._reverse_yield_plan(p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; y mfg.yield; wo mfg.work_order; cur text; back jsonb; content jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO y FROM mfg.yield x WHERE x.tenant_id = p_tenant AND x.id = (q->>'yield_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'yield_unknown' USING ERRCODE='23503'; END IF;
    SELECT * INTO wo FROM mfg.work_order x WHERE x.tenant_id = p_tenant AND x.id = y.work_order_id;
    IF EXISTS (SELECT FROM mfg.yield_reversal x WHERE x.tenant_id = p_tenant AND x.yield_id = y.id) THEN RAISE EXCEPTION 'yield_already_reversed' USING ERRCODE='23505'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact x WHERE x.tenant_id = p_tenant AND x.id = (q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'yield_reversal_evidence_unknown' USING ERRCODE='23503'; END IF;
    SELECT e.base_currency INTO cur FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = wo.entity_id;
    SELECT coalesce(jsonb_agg(jsonb_build_object('line_no', l.line_no, 'movement_id', l.movement_id, 'item_id', l.item_id, 'lot_id', l.lot_id, 'location_id', l.location_id,
             'base_qty', trim_scale(l.base_qty)::text, 'value', trim_scale(l.value)::text) ORDER BY l.line_no), '[]'::jsonb) INTO back
      FROM mfg.yield_output_line l WHERE l.tenant_id = p_tenant AND l.parent_id = y.id;
    content := jsonb_build_object('action', 'ReverseYield', 'contract', 'k174.reverse-yield.synthetic.r1', 'tenant_id', p_tenant, 'yield_id', y.id, 'work_order_id', wo.id, 'site_id', wo.site_id,
        'evidence_id', q->>'evidence_id', 'reason', q->>'reason', 'currency', cur, 'value', trim_scale(y.value)::text, 'goods', back, 'loss_journal_id', y.loss_journal_id);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('effect_digest', api._payload_hash(content));
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_reverse_yield_request','_reverse_yield_plan') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

CREATE FUNCTION api.reverse_yield(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; at timestamptz; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
        y mfg.yield; wo mfg.work_order; plan jsonb; root uuid; ap record; e record; ln jsonb; out jsonb; loss uuid; st text;
        mids uuid[] := '{}'; jids uuid[] := '{}';
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'reverse_yield_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._reverse_yield_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ReverseYield acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReverseYield', 'tenant_id', p_tenant, 'request', q));
    PERFORM api._aud_context(p_tenant);
    -- authority at the site of the order; an unknown yield is refused as authority (no existence oracle)
    SELECT * INTO y FROM mfg.yield x WHERE x.tenant_id = p_tenant AND x.id = (q->>'yield_id')::uuid;
    SELECT * INTO wo FROM mfg.work_order x WHERE x.tenant_id = p_tenant AND x.id = y.work_order_id;
    sc := api._site_scope(p_tenant, wo.site_id);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ReverseYield');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReverseYield');
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.yield_reversal.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReverseYield', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'yield_reversal_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'mfg.yield_reversal'
               AND a.subject_id = (prior.result_projection->>'yield_reversal_id')::uuid AND a.action_key = 'ReverseYield'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.work_order:' || p_tenant::text || ':' || wo.id::text, 0));
    plan := api._reverse_yield_plan(p_tenant, q);
    PERFORM api._aud_context(p_tenant);
    -- another person's approval of exactly this reversal, and not of the person who wrote the yield down
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO ap FROM api._approved_ceiling(p_tenant, root, 'ReverseYield', w.actor_id, plan->>'currency', plan->>'effect_digest');
    IF ap.request_id IS NULL THEN
        RAISE EXCEPTION 'HELD: YIELD_REVERSAL_APPROVAL_HELD: a yield is taken back only with another person''s approval; re-entry an approval of exactly this reversal (056 route); its amount is the highest value it covers'
            USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM pol.review_decision d JOIN ops.occurrence o ON o.tenant_id = p_tenant AND o.id = y.occurrence_id
                WHERE d.tenant_id = p_tenant AND d.request_id = ap.request_id AND d.decision = 'APPROVE' AND d.reviewer_id = o.actor_id) THEN
        RAISE EXCEPTION 'yield_reversal_approved_by_its_writer' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ReverseYield', ap.ceiling, plan->>'currency', plan->>'effect_digest', ap.request_id);
    PERFORM api._aud_context(p_tenant);
    IF y.value > ap.ceiling::numeric THEN
        RAISE EXCEPTION 'HELD: YIELD_REVERSAL_ABOVE_APPROVAL_HELD: the yield is worth %, more than the approved %; re-entry a new approval', plan->>'value', ap.ceiling USING ERRCODE='55000'; END IF;
    IF y.output_qty > 0 THEN PERFORM api._lock_stock_pools(p_tenant, wo.entity_id, wo.business_id, wo.site_id, ARRAY[wo.output_item_id]); END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mfg.yield_reversal',rid::text,h,w.actor_id,at,at,'RECORDED');
    IF y.loss_journal_id IS NOT NULL THEN
        loss := api._post_native_journal(p_tenant, wo.entity_id, occ, 'FIN_JOURNAL', 'mfg.yield_reversal.loss', e.policy_version_id, at, NULL, y.loss_journal_id);
        PERFORM api._aud_context(p_tenant);
        jids := jids || loss;
    END IF;
    FOR ln IN SELECT x FROM jsonb_array_elements(plan->'goods') WITH ORDINALITY t(x, o) ORDER BY o LOOP
        out := api._post_stock_movement(p_tenant, occ, 'mfg.yield_output_line:' || (ln->>'line_no'), e.policy_version_id, at, NULL, (ln->>'movement_id')::uuid);
        PERFORM api._aud_context(p_tenant);
        mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid;
    END LOOP;
    INSERT INTO mfg.yield_reversal (id,tenant_id,version,created_at,work_order_id,yield_id,occurrence_id,reason,evidence_id,value,loss_journal_id,approval_request_id)
      VALUES (rid,p_tenant,1,at,wo.id,y.id,occ,q->>'reason',(q->>'evidence_id')::uuid,y.value,loss,ap.request_id);
    st := api._work_order_state(p_tenant, wo.id);
    UPDATE mfg.work_order o SET state = st, version = o.version + 1, updated_at = greatest(at, o.updated_at) WHERE o.tenant_id = p_tenant AND o.id = wo.id;
    res := jsonb_build_object('yield_reversal_id', rid, 'yield_id', y.id, 'work_order_id', wo.id, 'state', st, 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids), 'value', plan->>'value',
             'currency', plan->>'currency', 'effect_digest', plan->>'effect_digest', 'policy_version_id', e.policy_version_id, 'approval_request_id', ap.request_id, 'approved_ceiling', ap.ceiling, 'enforcement_id', e.enforcement_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReverseYield',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'k174.reverse-yield.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ReverseYield', 'mfg.yield_reversal', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. CancelWorkOrder r1
CREATE FUNCTION api.cancel_work_order(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); act text := 'CancelWorkOrder'; q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; root uuid;
        oid uuid; why text; rv uuid; wo mfg.work_order; d pol.review_decision; r pol.action_request; at timestamptz; res jsonb; s bigint; cid uuid := gen_random_uuid(); rcp uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$' AND jsonb_typeof(q) = 'object';
    ok := ok AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) f WHERE f NOT IN ('work_order_id','reason','review_id'))
          AND ops._s4_uuid(q->'work_order_id') AND (coalesce(jsonb_typeof(q->'review_id'), 'null') = 'null' OR ops._s4_uuid(q->'review_id'))
          AND jsonb_typeof(q->'reason') = 'string' AND length(btrim(q->>'reason')) BETWEEN 1 AND 500 AND (q->>'reason') !~ '[[:cntrl:]]';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'cancel_work_order_request_invalid' USING ERRCODE='23514'; END IF;
    oid := (q->>'work_order_id')::uuid; why := btrim(q->>'reason'); rv := (q->>'review_id')::uuid;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: CancelWorkOrder acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', act, 'tenant_id', p_tenant, 'work_order_id', oid, 'reason', why, 'review_id', rv));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, act);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission(act);
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.work_order_cancellation.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, act, p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.result_projection->>'request_hash' IS DISTINCT FROM h::text THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'mfg.work_order_cancellation' AND a.subject_id = x.id AND a.action_key = act), true
          FROM mfg.work_order_cancellation x WHERE x.tenant_id = p_tenant AND x.command_receipt_id = prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- one entry of an order at a time; its state is read under the lock
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.work_order:' || p_tenant::text || ':' || oid::text, 0));
    SELECT * INTO wo FROM mfg.work_order x WHERE x.tenant_id = p_tenant AND x.id = oid;
    IF NOT FOUND THEN RAISE EXCEPTION 'work_order_unknown' USING ERRCODE='23503'; END IF;
    PERFORM api._require_open_order(wo.state);
    IF EXISTS (SELECT FROM api._work_order_inputs(p_tenant, oid) i WHERE i.base_qty <> i.returned_qty OR i.value <> i.returned_value) THEN
        RAISE EXCEPTION 'work_order_has_materials' USING ERRCODE='23514'; END IF;
    -- the second person, asked last, so that a wrong request is not sent to a reviewer first
    IF rv IS NULL THEN
        RAISE EXCEPTION 'HELD: WORK_ORDER_CANCELLATION_NEEDS_REVIEW: a work order is cancelled only with another person''s approval; re-entry the same request reviewed by another person (review_id)' USING ERRCODE='55000'; END IF;
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = rv;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id AND x.action_key = act AND x.scope_id = root;
    IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'work_order_cancellation_review_unknown' USING ERRCODE='23503'; END IF;
    IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
    IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    res := jsonb_build_object('cancellation_id', cid, 'work_order_id', oid, 'state', 'CANCELLED', 'request_hash', h);
    -- the adoption: the requester only, exactly the approved payload, once; it writes the receipt
    SELECT x.target_receipt_id INTO rcp FROM api._adopt_request(p_subject, p_tenant, r.id, act, r.version, r.payload_hash::text,
        api._payload_hash(q - 'review_id')::text, ARRAY[cid], res, p_idempotency_key) x;
    PERFORM api._aud_context(p_tenant);
    INSERT INTO mfg.work_order_cancellation (id,tenant_id,version,created_at,work_order_id,reason,approval_request_id,command_receipt_id) VALUES (cid,p_tenant,1,at,oid,why,r.id,rcp);
    UPDATE mfg.work_order o SET state = 'CANCELLED', version = o.version + 1, updated_at = greatest(at, o.updated_at) WHERE o.tenant_id = p_tenant AND o.id = oid;
    s := api._append_audit(p_tenant, root, w.actor_id, NULL, act, 'mfg.work_order_cancellation', cid, h);
    RETURN QUERY SELECT cid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. read: what was undone on one order, oldest first
CREATE FUNCTION api.work_order_undoings(p_subject text, p_tenant uuid, p_order uuid)
RETURNS TABLE (undoing_id uuid, kind text, yield_id uuid, reason text, undone_by uuid, undone_at timestamptz, approval_request_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid; a text; ok boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._aud_context(p_tenant);
    SELECT api._site_scope(p_tenant, o.site_id) INTO sc FROM mfg.work_order o WHERE o.tenant_id = p_tenant AND o.id = p_order;
    PERFORM set_config('c10.aud_tenant', '', true);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- the Owner reads every site (114); otherwise one of the actions on work orders at this site
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, sc), false);
    FOREACH a IN ARRAY ARRAY['ReleaseWorkOrder','ConsumeInputs','ReturnInputs','RecordYield','ReverseYield','CancelWorkOrder'] LOOP
        EXIT WHEN ok;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, sc, a); ok := true; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT z.* FROM (
        SELECT x.id, 'YIELD_REVERSED'::text, x.yield_id, x.reason, o.actor_id, x.created_at AS at, x.approval_request_id FROM mfg.yield_reversal x
          JOIN ops.occurrence o ON o.tenant_id = p_tenant AND o.id = x.occurrence_id WHERE x.tenant_id = p_tenant AND x.work_order_id = p_order
        UNION ALL
        SELECT x.id, 'CANCELLED', NULL, x.reason, c.actor_id, x.created_at, x.approval_request_id FROM mfg.work_order_cancellation x
          JOIN ops.command_receipt c ON c.tenant_id = p_tenant AND c.id = x.command_receipt_id WHERE x.tenant_id = p_tenant AND x.work_order_id = p_order) z ORDER BY z.at;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('reverse_yield','cancel_work_order','work_order_undoings') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 7. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('ReverseYield','MONETARY','reverse_yield','203','SUPPORTED',false),
    ('CancelWorkOrder','NONMONETARY','cancel_work_order','203','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReverseYield','MANDATORY','{reverse_yield}','203','C-323, B05 B5-2 (K-174 (5)): synthetic-only yield taken back by linked opposite movements and journals, with a second person'),
    ('CancelWorkOrder','MANDATORY','{cancel_work_order}','203','C-322, B05 B5-2 (K-174 (5)): synthetic-only work order with nothing in the pot closed for good, with a second person; no stock and no money moves');
