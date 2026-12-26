-- 213 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): a workspace that never adopted an approval
-- setting can take a stock entry back. K-210.
-- Sources: Center K-210, K-209 (3), K-158 (1), K-165, K-166 (4), H-20.3, H-21.5; 123, 132, 164, 212.
--
-- THE GAP. C-210 takes a wrong stock entry back after another person approved exactly that. In a workspace without a setting there was nobody to ask:
--   the request ended with review_route_unavailable, and the wrong entry stayed in the stock.
-- THE RULE. The default route of 132, one independent reviewer, also serves this request, at the tenant's root, while the workspace never adopted a
--   setting; its approval stands for 24 hours (K-166 (4)), and a setting decides as soon as one is adopted. The journal of the reversal then names the
--   default route as its approval rule, as every other journal approved that way (132).
-- NOTHING ELSE of C-210 changes: the same sources, the whole movement, its own value, once, never what a settled count has seen (K-194).
-- K-3: replaces pol.default_route_serves (212) and api.reverse_stock_movement (123), both checked by hash; in the second only the line that reads the
--   approval rule. No new object. Renumbering: the file name and the '213' in the message below.
-- Tests: tests/b04-eng-reversal-postgres.mjs, ER-14; tests/b04-eng-default-request-postgres.mjs, EN-04.

DO $check$ DECLARE f record; BEGIN
    FOR f IN SELECT * FROM (VALUES
        ('pol.default_route_serves(uuid,uuid,text,jsonb)', 'cc3e57dfecbd6c98c07be0f2a8bbe92b7801f06eaed1a92f42a4de363c595fa1'),
        ('api.reverse_stock_movement(text,uuid,jsonb,text)', 'd9f04a04d1a750ca48c76a6e6f87342a1ceda548ce612398af3f6f14b4143cfd')) v(sig, h) LOOP
        IF to_regprocedure(f.sig) IS NULL OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(f.sig)) IS DISTINCT FROM f.h THEN
            RAISE EXCEPTION '213 base differs from the reviewed body of %', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. which requests the default route serves
CREATE OR REPLACE FUNCTION pol.default_route_serves(p_tenant uuid, p_scope uuid, p_action text, p_payload jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN p_action='RegisterRuleDefinition'
                THEN coalesce(p_payload->>'family_key' IN ('method_version_ref','account_definition_ref'), false)   -- K-159 (1); K-196: the chart of accounts
                     AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
                     AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant)
                WHEN p_action IN ('SetAccountRole','RegisterBankAccount','SetBusinessOption','CorrectLotExpiry','CancelWorkOrder',
                                  'PublishChartOfAccounts','DefineFiscalPeriod','PublishRecipeBOM','ReverseStockMovement')   -- K-165, K-176 (2), K-179 (1), K-183 (3), K-196, K-209 (3), K-210
                     AND p_payload->>'family_key' IS NOT DISTINCT FROM 'NONMONETARY_REQUEST'
                THEN pol.action_kind_in_force(p_tenant,p_scope,p_action) IS NOT DISTINCT FROM 'NONMONETARY'
                     AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
                     AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant)
                ELSE pol.action_kind_in_force(p_tenant,p_scope,p_action) IS NOT DISTINCT FROM 'MONETARY' AND pol.default_route_applies(p_tenant,p_action) END
$$;

-- ---------------------------------------------------------------- 2. C-210: the journal names the rule that approved it, a setting or the default route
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
    SELECT coalesce(g.policy_version_id, g.default_route_id) INTO pv FROM pol.approval_stage_assignment g WHERE g.tenant_id = p_tenant AND g.id = d.stage_assignment_id;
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
