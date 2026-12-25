-- 121 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): E8 (#176), C-210
-- ReverseStockMovement r1: a posted stock movement is taken back by one linked, opposite movement with its opposite journal. The first way for
-- a signed-in user to put right a wrong opening stock row.
-- Sources: Center BP_Commands C-210 (request movement_id, reason, evidence_id, review_id; result state REVERSED; guard "original movement,
-- available balance, period rules and paired finance reversal"; effect "linked inverse movement; no deletion"), T inv.movement_reversal (088),
-- H-20.3 (never relaxed), H-21.4 (E8), H-21.5 ("reversal by link only"), K-130, the 052 typed request route as C-168 (112) uses it.
--
-- What it does, in one transaction:
-- 1. The request is a NONMONETARY ReverseStockMovement request (052) for exactly {movement_id, reason, evidence_id}, approved to the quorum
--    of its policy by people other than the requester; the requester applies it, once, inside the review window (api._adopt_request).
-- 2. The 116 / 118 stock engine posts the reversal: the opposite movement of the whole quantity at the original's own value, in the original's
--    place, linked by original_movement_id, and the journal of the original with debit and credit exchanged, linked by original_journal_id.
--    Its rules decide: one reversal per movement, never a reversal of a reversal, never more than is on the shelf there, never a pool left
--    with units worth nothing (HELD, revaluation K-141), an open fiscal period, no back-dating into a reported period.
-- 3. One inv.movement_reversal row (reason, evidence, review), one COMMITTED receipt, the audit rows. Nothing is changed or deleted.
-- The reversal is dated now: the request carries no date, and a reported period is not rewritten.
--
-- Rules of the command:
-- * Synthetic only: outside a live marker the 088 hold is answered word for word.
-- * Authority at the tenant root: 052 registers an action and routes its review there. A grant below the root does not reverse.
-- * Which movements: only those whose source command is in api._reversible_stock_sources(). Now: the opening posting (C-22, 119). A movement of
--   a goods receipt, an issue or a count belongs to a document that other records build on (a receipt line that a supplier bill is matched to),
--   so each of those cards decides with its own review how its movements are taken back and adds its source there; until then 55000
--   STOCK_REVERSAL_SOURCE_HELD.
-- * A site paused or a profile suspended since does not stop a reversal: a correction must stay possible.
-- * evidence_id is an evidence artifact of the tenant (as ruled for the bank evidence, K-145 (6)); no kind of its own is admitted here.
-- * The whole movement only: the request has no quantity, so the Master's result state PARTIAL is never produced.
-- * After every movement of an item's pool is reversed, the opening posting takes the item again (119): reverse, stage the right sheet, post.
-- Not here: serials and lots (E7); a reversal by a site's own grant; a read of reversals (L4).
-- K-3: replaces api.reverse_stock_movement (created by 088, checked by hash first). Creates api._reversible_stock_sources and
-- inv.guard_movement_reversal_insert. K-1 ReverseStockMovement HELD (from 070) -> SUPPORTED by K-130; K-5 MANDATORY.
-- Renumbering: the file name AND the '121' in the promotion call and in the K-5 row at the end.
-- Tests: tests/b04-eng-reversal-postgres.mjs (receipt key b04_er_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)') IS NULL OR to_regprocedure('api._stock_pool_site(uuid,uuid,uuid,uuid)') IS NULL
       OR to_regprocedure('api._opening_posting_plan(uuid,uuid)') IS NULL OR to_regprocedure('iam._promote_grantable_action(text,text,text,text)') IS NULL
       OR to_regprocedure('api._adopt_request(text,uuid,uuid,text,bigint,text,text,uuid[],jsonb,text)') IS NULL THEN
        RAISE EXCEPTION '121 requires 052, 112, 116, 118 and 119' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._reversible_stock_sources()') IS NOT NULL
       OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'inv.movement_reversal'::regclass AND conname = 'movement_reversal_unadmitted')
       OR NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key='ReverseStockMovement' AND g.state='HELD' AND g.handler='reverse_stock_movement' AND g.handler_migration='070') THEN
        RAISE EXCEPTION '121 expects ReverseStockMovement HELD and none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.reverse_stock_movement(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '961cb44350101288f78edf8f273114bd72985865c292f6884bda5233b8f6c3bd' THEN
        RAISE EXCEPTION '121 base differs from the reviewed 088 body of api.reverse_stock_movement' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage: the hold lifted, one producer, the definer under the live marker
ALTER TABLE inv.movement_reversal DROP CONSTRAINT movement_reversal_unadmitted;
CREATE FUNCTION inv.guard_movement_reversal_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: %.% is produced only by its B04 S4 writer (D-30)', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000'; END IF;
    -- a reversal row stands only beside the opposite movement it records, posted under the same occurrence
    IF NOT EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = NEW.tenant_id AND m.occurrence_id = NEW.occurrence_id
                   AND m.original_movement_id = NEW.movement_id) THEN
        RAISE EXCEPTION 'movement_reversal_without_movement' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION inv.guard_movement_reversal_insert() FROM PUBLIC;
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON inv.movement_reversal FOR EACH ROW EXECUTE FUNCTION inv.guard_movement_reversal_insert();
GRANT INSERT ON inv.movement_reversal TO c10_definer;
DROP POLICY c10_definer_select ON inv.movement_reversal;
CREATE POLICY c10_definer_select ON inv.movement_reversal FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_insert ON inv.movement_reversal FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 2. the sources whose movements this command may reverse
-- ops.occurrence.origin_namespace of the original movement. A card that wants its movements reversed here replaces this function.
CREATE FUNCTION api._reversible_stock_sources() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$ SELECT ARRAY['mdm.opening_posting'] $$;
REVOKE ALL ON FUNCTION api._reversible_stock_sources() FROM PUBLIC;
ALTER FUNCTION api._reversible_stock_sources() OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._reversible_stock_sources() TO c10_definer;

-- ---------------------------------------------------------------- 3. C-210 ReverseStockMovement r1
-- Request {movement_id, reason, evidence_id, review_id}; review_id = an APPROVE of the typed request whose payload is the first three
-- (stored as given; whether the request is fully approved is judged by its adoption, not by which of its approvals is named).
-- Result: result_id = the inv.movement_reversal row, the COMMITTED receipt, the audit seq, replayed.
CREATE OR REPLACE FUNCTION api.reverse_stock_movement(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; h char(64); dg char(64); root uuid; w record;
        d pol.review_decision; r pol.action_request; pv uuid; prior ops.command_receipt; m record; a record; at timestamptz; s bigint; out jsonb;
        mid uuid; occ uuid := gen_random_uuid(); vid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['evidence_id','movement_id','reason','review_id']
          AND ops._s4_uuid(q->'movement_id') AND ops._s4_uuid(q->'evidence_id') AND ops._s4_uuid(q->'review_id')
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000 AND q->>'reason' ~ '[^[:space:]]';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'reverse_stock_movement_request_invalid' USING ERRCODE='23514'; END IF;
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
    SELECT g.policy_version_id INTO pv FROM pol.approval_stage_assignment g WHERE g.tenant_id = p_tenant AND g.id = d.stage_assignment_id;
    -- the movement, its source, the evidence
    SELECT x.id, o.origin_namespace INTO m FROM inv.movement x JOIN ops.occurrence o ON o.tenant_id = x.tenant_id AND o.id = x.occurrence_id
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
    -- the adoption: the requester only, the exact approved payload, the whole quorum, inside the window, once
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, r.id, 'ReverseStockMovement', r.version, r.payload_hash::text, dg, ARRAY[vid],
        jsonb_build_object('movement_reversal_id', vid, 'movement_id', mid, 'request_hash', h, 'effect_digest', dg), p_idempotency_key);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.movement_reversal',mid::text,h,w.actor_id,at,at,'RECORDED');
    out := api._post_stock_movement(p_tenant, occ, 'reversal', pv, at, NULL, mid);
    PERFORM api._aud_context(p_tenant);
    INSERT INTO inv.movement_reversal (id,tenant_id,occurrence_id,version,created_at,state,movement_id,reason,evidence_id,review_id)
      VALUES (vid,p_tenant,occ,1,at,'REVERSED',mid,q->>'reason',(q->>'evidence_id')::uuid,d.id);
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'ReverseStockMovement', 'inv.movement_reversal', vid, h);
    RETURN QUERY SELECT vid, a.target_receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('ReverseStockMovement', 'reverse_stock_movement', '070', '121');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReverseStockMovement','MANDATORY','{reverse_stock_movement}','121',
     'B04 E8 C-210 ReverseStockMovement r1 (Center H-21.4 E8): synthetic-only reversal of one stock movement and its journal through the 116 / 118 stock engine, from an adopted NONMONETARY request (052)');
