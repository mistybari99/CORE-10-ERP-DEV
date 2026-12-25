-- 168 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): a purchase slip typed wrongly is withdrawn, C-320.
-- Sources: Center K-172 (2) (ruled 2026-12-25), K-138 and K-166 (goods bought at the market, C-317 RecordDirectPurchase), H-20.3, H-21.33 (3); 136 and 141.
--
-- A slip that was typed wrongly stayed in the list of unused slips for good. C-320 WithdrawPurchaseSlip (api.withdraw_purchase_slip) takes it out:
--   * ONLY A SLIP (k138.direct-purchase-note.synthetic.r1) that made no purchase. A slip that made one cannot be withdrawn, also after that purchase was
--     taken back: it is the paper of that order. A delivery note (136) belongs to its order and is not withdrawn here.
--   * NO SECOND PERSON: no goods and no money move. A reason is a must.
--   * THE SLIP STAYS READABLE. The document, its number and its provenance do not change; the withdrawal is a row of its own with the reason, the moment and the
--     person. There is no way back: a slip withdrawn by mistake is typed again (its number is free, K-138).
--   * A withdrawn slip makes no purchase any more, also where an approval for it was already given.
--   * AUTHORITY: WithdrawPurchaseSlip at the SITE the slip was registered at. An unknown document is refused as authority (no existence oracle).
--   * api.purchase_slip_withdrawal: who withdrew a slip, when and why, for the Owner and whoever may withdraw there.
--   Request: evidence_id, reason. Result: result_id, command_receipt_id, audit_seq, replayed.
--
-- Lock order: request key, then the slip (alone). A purchase holds its slip shared from its first plan on, before the entity's order numbers (141).
-- K-3: replaces api._direct_purchase_plan (141), checked by hash first; the new text is the lock and one check.
-- Renumbering: the file name, the '168' in the messages below, in the comment of the plan and in the last section.
-- Tests: tests/b04-eng-slip-withdraw-postgres.mjs (receipt key b04_sw_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._direct_purchase_plan(uuid,jsonb,timestamptz)') IS NULL OR to_regprocedure('pur.guard_purchase_order_insert()') IS NULL OR to_regprocedure('api._ui_owner_reads(text,uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION '168 requires 114, 135 and 141' USING ERRCODE='55000'; END IF;
    IF to_regclass('pur.direct_note_withdrawal') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key = 'WithdrawPurchaseSlip') THEN
        RAISE EXCEPTION '168 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = 'api._direct_purchase_plan(uuid,jsonb,timestamptz)'::regprocedure)
        IS DISTINCT FROM 'af8815d8f01874df806ba1b855e8d95a0607817054a8febdc823ec2da431cd08' THEN
        RAISE EXCEPTION '168 base differs from the reviewed 141 body' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage: the withdrawal of a slip, append-only
CREATE TABLE pur.direct_note_withdrawal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL CONSTRAINT dnw_tenant_fkey REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CONSTRAINT dnw_version CHECK (version = 1),
    created_at timestamptz NOT NULL,
    evidence_id uuid NOT NULL,
    reason text NOT NULL CONSTRAINT dnw_reason CHECK (length(btrim(reason)) BETWEEN 1 AND 500 AND reason !~ '[[:cntrl:]]'),
    command_receipt_id uuid NOT NULL,
    CONSTRAINT dnw_key UNIQUE (tenant_id, id),
    CONSTRAINT dnw_one_per_slip UNIQUE (tenant_id, evidence_id),
    CONSTRAINT dnw_one_receipt UNIQUE (tenant_id, command_receipt_id),
    CONSTRAINT dnw_evidence_fkey FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT dnw_receipt_fkey FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.direct_note_withdrawal FOR EACH ROW EXECUTE FUNCTION pur.guard_purchase_order_insert();
CREATE TRIGGER preserve_b04_direct_note_withdrawal_history BEFORE UPDATE OR DELETE OR TRUNCATE ON pur.direct_note_withdrawal FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE pur.direct_note_withdrawal ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pur.direct_note_withdrawal FROM PUBLIC;
GRANT SELECT, INSERT ON pur.direct_note_withdrawal TO c10_definer;
CREATE POLICY c10_definer_select ON pur.direct_note_withdrawal FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_insert ON pur.direct_note_withdrawal FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 2. the plan of a purchase refuses a withdrawn slip (the 141 body + the lock and one check)
CREATE OR REPLACE FUNCTION api._direct_purchase_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; sup uuid := (q->>'supplier_id')::uuid; eid uuid := (q->>'evidence_id')::uuid;
        act timestamptz; note jsonb; sc uuid; si record; ent uuid; cur text; total text; op jsonb; content jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    act := timestamptz 'epoch' + (q->>'bought_at')::bigint * interval '1 microsecond';
    IF act > p_at THEN RAISE EXCEPTION 'direct_purchase_date_in_future' USING ERRCODE='23514'; END IF;
    SELECT p.scope_id, convert_from(a.object_bytes, 'UTF8')::jsonb INTO sc, note FROM ops.artifact_provenance p
      JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'GOODS_RECEIPT_NOTE';
    IF NOT FOUND THEN RAISE EXCEPTION 'direct_purchase_note_unknown' USING ERRCODE='23503'; END IF;
    IF note->>'schema' <> 'k138.direct-purchase-note.synthetic.r1' THEN RAISE EXCEPTION 'direct_purchase_note_is_a_delivery_note' USING ERRCODE='23514'; END IF;
    IF note->>'supplier_id' <> sup::text THEN RAISE EXCEPTION 'direct_purchase_note_names_another_supplier' USING ERRCODE='23514'; END IF;
    -- 168: one slip, a purchase or a withdrawal: the purchase holds the slip (shared) until it ends, a withdrawal waits for it and it for a withdrawal
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('pur.direct_note:' || p_tenant::text || ':' || eid::text, 0));
    IF EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.direct_note_id = eid) THEN
        RAISE EXCEPTION 'direct_purchase_note_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM pur.direct_note_withdrawal x WHERE x.tenant_id = p_tenant AND x.evidence_id = eid) THEN
        RAISE EXCEPTION 'direct_purchase_note_withdrawn' USING ERRCODE='23514'; END IF;
    -- the site the document was registered at, its business, and the entity that business belonged to on the day
    SELECT s.id, s.business_id INTO si FROM iam.scope_registry r JOIN org.site s ON s.tenant_id = r.tenant_id AND s.id = r.site_id
     WHERE r.tenant_id = p_tenant AND r.id = sc AND r.scope_kind = 'SITE';
    SELECT be.entity_id, e.base_currency INTO ent, cur FROM org.business_entity be JOIN org.legal_entity e ON e.tenant_id = be.tenant_id AND e.id = be.entity_id
     WHERE be.tenant_id = p_tenant AND be.business_id = si.business_id AND be.association_period @> act;
    IF ent IS NULL THEN RAISE EXCEPTION 'direct_purchase_site_without_entity' USING ERRCODE='23514'; END IF;
    SELECT trim_scale(sum((x->>'qty')::numeric * (x->>'unit_price')::numeric))::text INTO total FROM jsonb_array_elements(q->'lines') x;
    -- the order as 135 would write it: supplier, items, units, prices, exactness. Its limit is its own total; its digest belongs to AuthorizePurchase and is not used
    IF length(split_part(total, '.', 1)) > 18 THEN RAISE EXCEPTION 'purchase_limit_not_enforceable' USING ERRCODE='23514'; END IF;
    op := api._purchase_order_plan(p_tenant, jsonb_build_object('entity_id', ent, 'supplier_id', sup, 'currency', cur, 'approved_limit', total, 'held', '[]'::jsonb,
              'lines', (SELECT jsonb_agg(x - 'location_id' ORDER BY o) FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o))));
    PERFORM api._aud_context(p_tenant);
    IF (note->>'total')::numeric <> total::numeric THEN RAISE EXCEPTION 'direct_purchase_total_differs_from_note' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pur.purchase_order o JOIN ops.evidence_artifact a ON a.tenant_id = p_tenant AND a.id = o.direct_note_id
                WHERE o.tenant_id = p_tenant AND o.entity_id = ent AND o.supplier_id = sup AND o.state <> 'ORDERED'
                  AND convert_from(a.object_bytes, 'UTF8')::jsonb->>'note_no' = note->>'note_no') THEN
        RAISE EXCEPTION 'direct_purchase_note_no_already_recorded' USING ERRCODE='23505'; END IF;
    content := jsonb_build_object('action', 'RecordDirectPurchase', 'contract', 'k138.record-direct-purchase.synthetic.r1', 'tenant_id', p_tenant, 'entity_id', ent,
        'business_id', si.business_id, 'site_id', si.id, 'supplier_id', sup, 'evidence_id', eid, 'note_no', note->>'note_no', 'bought_at', q->>'bought_at', 'currency', cur, 'total', total,
        'lines', (SELECT jsonb_agg(x || jsonb_build_object('location_id', q->'lines'->(o::int - 1)->>'location_id') ORDER BY o) FROM jsonb_array_elements(op->'lines') WITH ORDINALITY t(x, o)));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('scope_id', sc, 'effect_digest', api._payload_hash(content));
END $$;

-- ---------------------------------------------------------------- 3. C-320 WithdrawPurchaseSlip r1
CREATE FUNCTION api.withdraw_purchase_slip(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); act text := 'WithdrawPurchaseSlip'; q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt;
        eid uuid; why text; sc uuid; note jsonb; at timestamptz; res jsonb; s bigint; wid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$' AND jsonb_typeof(q) = 'object';
    ok := ok AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) f WHERE f NOT IN ('evidence_id','reason'))
          AND jsonb_typeof(q->'evidence_id') = 'string' AND (q->>'evidence_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND jsonb_typeof(q->'reason') = 'string' AND length(btrim(q->>'reason')) BETWEEN 1 AND 500 AND (q->>'reason') !~ '[[:cntrl:]]';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'withdraw_purchase_slip_request_invalid' USING ERRCODE='23514'; END IF;
    eid := (q->>'evidence_id')::uuid; why := btrim(q->>'reason');
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: WithdrawPurchaseSlip acts only inside a live synthetic isolation context (K-172); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', act, 'tenant_id', p_tenant, 'evidence_id', eid, 'reason', why));
    -- authority at the site the slip was registered at; an unknown document is refused as authority (as C-025)
    PERFORM api._aud_context(p_tenant);
    SELECT p.scope_id, convert_from(a.object_bytes, 'UTF8')::jsonb INTO sc, note FROM ops.artifact_provenance p
      JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'GOODS_RECEIPT_NOTE';
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, act);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission(act);
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.direct_note_withdrawal.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, act, p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pur.direct_note_withdrawal' AND a.subject_id = x.id AND a.action_key = act), true
          FROM pur.direct_note_withdrawal x WHERE x.tenant_id = p_tenant AND x.command_receipt_id = prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF note->>'schema' IS DISTINCT FROM 'k138.direct-purchase-note.synthetic.r1' THEN RAISE EXCEPTION 'purchase_slip_is_a_delivery_note' USING ERRCODE='23514'; END IF;
    -- a purchase from this slip that is under way ends first
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.direct_note:' || p_tenant::text || ':' || eid::text, 0));
    IF EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.direct_note_id = eid) THEN RAISE EXCEPTION 'purchase_slip_made_a_purchase' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pur.direct_note_withdrawal x WHERE x.tenant_id = p_tenant AND x.evidence_id = eid) THEN RAISE EXCEPTION 'purchase_slip_already_withdrawn' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    res := jsonb_build_object('withdrawal_id', wid, 'evidence_id', eid, 'note_no', note->>'note_no');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.direct_note_withdrawal',wid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,act,p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c320.withdraw-purchase-slip.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO pur.direct_note_withdrawal (id,tenant_id,version,created_at,evidence_id,reason,command_receipt_id) VALUES (wid,p_tenant,1,at,eid,why,rcp);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, act, 'pur.direct_note_withdrawal', wid, h);
    RETURN QUERY SELECT wid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. read: who withdrew a slip, when and why; no row while it was not withdrawn
CREATE FUNCTION api.purchase_slip_withdrawal(p_subject text, p_tenant uuid, p_evidence uuid)
RETURNS TABLE (withdrawn_at timestamptz, reason text, withdrawn_by uuid, note_no text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._aud_context(p_tenant);
    SELECT p.scope_id INTO sc FROM ops.artifact_provenance p WHERE p.tenant_id = p_tenant AND p.artifact_id = p_evidence AND p.kind = 'GOODS_RECEIPT_NOTE';
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, sc), false) THEN PERFORM api._prove_scoped(p_subject, p_tenant, sc, 'WithdrawPurchaseSlip'); END IF;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY SELECT x.created_at, x.reason, c.actor_id, c.result_projection->>'note_no'
      FROM pur.direct_note_withdrawal x JOIN ops.command_receipt c ON c.tenant_id = p_tenant AND c.id = x.command_receipt_id WHERE x.tenant_id = p_tenant AND x.evidence_id = p_evidence;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('withdraw_purchase_slip','purchase_slip_withdrawal') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 5. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('WithdrawPurchaseSlip','NONMONETARY','withdraw_purchase_slip','168','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('WithdrawPurchaseSlip','MANDATORY','{withdraw_purchase_slip}','168','C-320 (K-172 (2)): a purchase slip that made no purchase is withdrawn with a reason; it stays readable; synthetic only');
