-- Lane L4; the number is final only when C10-INTEGRATOR composes the train. The reads behind C-22 ApproveOpening (119, #419) on the Opening screen B12 (Center H-21.27,
-- D-05). Two functions, both read only: no table, grant, hold or registry row changes, and no command is opened here.
--   * api.ui_opening_plan (new): what a staged opening batch would post, before anybody approves it. It asks the writer's own private plan
--     (api._opening_posting_plan), so a person sees exactly the rows and the total that the command posts. States:
--       READY      every row can be posted by the rules the plan checks; the rows, the total and the approval that stands for this plan
--       NOT_READY  the rule that refuses the batch and the row it names (nothing is skipped: one row refuses the whole batch)
--       POSTED     the batch became stock, and when
--     Not known before posting, as 119 says: a missing conversion, a closed fiscal period, stock that is not the first of its pool.
--     Who reads: the tenant's root Owner (114, H-21.12), else ApproveOpening or ReviewAction at the tenant root. A reviewer decides on these
--     rows, so he sees them. The amounts are the values of the business's stock: a member without one of the two is refused.
--   * api.ui_b04_effect_basis (101): its body unchanged, plus ApproveOpening. An approval is asked for the amount, currency and digest that
--     the server computes from the batch; no screen states them.
-- Without the live synthetic marker both answer HELD.
-- K-3: replaces api.ui_b04_effect_basis (101), checked by hash first.
DO $check$ BEGIN
    IF to_regprocedure('api._opening_posting_plan(uuid,uuid)') IS NULL THEN RAISE EXCEPTION 'the opening plan read requires the opening posting plan (119)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)'::regprocedure)
       <> 'f68337967d8a6bfe27e5d9e64d6fe5a95d50dad1b26081254b8ab6cc563a75ac' THEN
        RAISE EXCEPTION 'the base differs from the reviewed 101 body of api.ui_b04_effect_basis' USING ERRCODE='55000'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION api.ui_b04_effect_basis(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_request jsonb)
RETURNS TABLE (amount text, currency text, effect_digest text, request jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        ver bigint; cur text; env tre.budget_envelope; d text; amt text; plan jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR jsonb_typeof(q) IS DISTINCT FROM 'object'
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, p_action);
    PERFORM api._aud_context(p_tenant);
    IF p_action = 'PublishBudget' THEN
        IF (q->>'entity_id') COLLATE "C" !~ uu OR (q->>'period_id') COLLATE "C" !~ uu OR q->>'purpose_key' IS NULL OR q->>'approved_amount' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT l.base_currency INTO cur FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.id=(q->>'entity_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'entity_unknown' USING ERRCODE='23503'; END IF;
        SELECT coalesce(max(b.version),0)+1 INTO ver FROM tre.budget_envelope b
         WHERE (b.tenant_id,b.entity_id,b.period_id,b.purpose_key)=(p_tenant,(q->>'entity_id')::uuid,(q->>'period_id')::uuid,q->>'purpose_key');
        q := jsonb_build_object('entity_id',q->'entity_id','period_id',q->'period_id','purpose_key',q->'purpose_key','approved_amount',q->'approved_amount','currency',cur);
        d := tre.publish_budget_digest(p_tenant, q, ver); amt := q->>'approved_amount';
    ELSIF p_action = 'ReserveHeadroom' THEN
        IF (q->>'budget_envelope_id') COLLATE "C" !~ uu OR q->>'amount' IS NULL OR q->>'purpose_ref' IS NULL OR q->>'expires_at' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT * INTO env FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=(q->>'budget_envelope_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'budget_envelope_unknown' USING ERRCODE='23503'; END IF;
        BEGIN PERFORM (q->>'expires_at')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_build_object('entity_id',env.entity_id::text,'budget_envelope_id',env.id::text,'amount',q->'amount','currency',env.currency::text,
                                'purpose_ref',q->'purpose_ref','expires_at',q->'expires_at');
        d := tre.reserve_headroom_digest(p_tenant, q); amt := q->>'amount'; cur := env.currency;
    ELSIF p_action = 'ApproveOpening' THEN
        IF (q->>'batch_id') COLLATE "C" !~ uu OR q->>'batch_id' IS NULL THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: OPENING_POSTING_HELD: an opening is approved and posted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        IF EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_posting', q->>'batch_id')) THEN
            RAISE EXCEPTION 'opening_batch_already_posted' USING ERRCODE='23505'; END IF;
        plan := api._opening_posting_plan(p_tenant, (q->>'batch_id')::uuid);
        q := jsonb_build_object('batch_id', q->'batch_id'); d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSE
        IF (q->>'party_id') COLLATE "C" !~ uu OR q->>'credit_limit' IS NULL OR q->>'currency' IS NULL OR q->>'valid_from' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        BEGIN PERFORM (q->>'valid_from')::timestamptz, (q->>'valid_to')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_strip_nulls(jsonb_build_object('party_id',q->'party_id','scope_id',p_scope::text,'credit_limit',q->'credit_limit','currency',q->'currency',
                                'valid_from',q->'valid_from','valid_to',q->'valid_to'));
        SELECT coalesce(max(c.version),0)+1 INTO ver FROM tre.credit_policy c WHERE (c.tenant_id,c.party_id,c.scope_id)=(p_tenant,(q->>'party_id')::uuid,p_scope);
        d := tre.credit_policy_digest(p_tenant, q, ver); amt := q->>'credit_limit'; cur := q->>'currency';
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN QUERY SELECT amt, cur, d, q;
END $$;

CREATE FUNCTION api.ui_opening_plan(p_subject text, p_tenant uuid, p_scope uuid, p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a text; ok boolean; me uuid; b mdm.opening_batch; stager uuid; posted timestamptz;
        plan jsonb; msg text; det text; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok THEN
        IF NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
            RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        FOREACH a IN ARRAY ARRAY['ApproveOpening','ReviewAction'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an opening plan is read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no batch. It proves authority and reads nothing.
    IF p_batch IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('state', NULL, 'rows', '[]'::jsonb); END IF;
    SELECT * INTO b FROM mdm.opening_batch x WHERE x.tenant_id=p_tenant AND x.id=p_batch;
    IF NOT FOUND THEN RAISE EXCEPTION 'opening_batch_unknown' USING ERRCODE='23503'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    SELECT o.actor_id INTO stager FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_batch', p_batch::text);
    SELECT o.created_at INTO posted FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_posting', p_batch::text);
    result := jsonb_build_object('batch_id', b.id, 'as_of', b.as_of, 'staged_by_me', coalesce(stager = me, false),
        'entity_label', (SELECT e.legal_name FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=b.entity_id));
    IF posted IS NOT NULL THEN
        result := result || jsonb_build_object('state', 'POSTED', 'posted_at', posted, 'rows', '[]'::jsonb);
    ELSE
        BEGIN
            plan := api._opening_posting_plan(p_tenant, p_batch);
        EXCEPTION WHEN SQLSTATE '23503' OR SQLSTATE '23514' OR SQLSTATE '55000' THEN
            -- the plan's own named refusal; anything else is a fault and stays one
            GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL;
        END;
        PERFORM api._aud_context(p_tenant);
        IF plan IS NULL THEN
            result := result || jsonb_build_object('state', 'NOT_READY', 'reason', coalesce(substring(msg FROM '^HELD: ([A-Z][A-Z0-9_]{2,80}):'), msg),
                                                   'row_key', nullif(det, ''), 'rows', '[]'::jsonb);
        ELSE
            result := result || jsonb_build_object('state', 'READY', 'total', plan->>'total', 'currency', plan->>'currency',
                'rows', (SELECT jsonb_agg(jsonb_build_object('row_key', x->>'row_key', 'business_label', z.name, 'site_label', s.name, 'location_code', l.location_code,
                              'item_label', i.name, 'unit', u.unit_code, 'quantity', x->>'qty', 'value', x->>'value',
                              'inventory_account', ia.account_code, 'offset_account', oa.account_code) ORDER BY o)
                           FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o)
                           JOIN org.business z ON z.tenant_id=p_tenant AND z.id=(x->>'business_id')::uuid
                           JOIN org.site s ON s.tenant_id=p_tenant AND s.id=(x->>'site_id')::uuid
                           JOIN org.location l ON l.tenant_id=p_tenant AND l.id=(x->>'location_id')::uuid
                           JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=(x->>'item_id')::uuid
                           JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=(x->>'uom_id')::uuid
                           JOIN fin.account ia ON ia.tenant_id=p_tenant AND ia.id=(x->>'inventory_account_id')::uuid
                           JOIN fin.account oa ON oa.tenant_id=p_tenant AND oa.id=(x->>'offset_account_id')::uuid),
                -- The newest approval asked for exactly this plan. One asked for an earlier plan of the batch has another digest and is not
                -- shown: the command would refuse it. review_id is what the command takes, given once the quorum has approved.
                'approval', (SELECT jsonb_build_object('request_id', r.id, 'state', r.state, 'mine', r.requested_by = me, 'asked_at', r.created_at,
                                 'review_id', (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE'
                                                AND r.state='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1))
                               FROM pol.action_request r
                              WHERE r.tenant_id=p_tenant AND r.action_key='ApproveOpening' AND r.payload->>'effect_digest'=plan->>'effect_digest'
                              ORDER BY r.created_at DESC, r.id LIMIT 1));
        END IF;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_opening_plan(text, uuid, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_opening_plan(text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_opening_plan(text, uuid, uuid, uuid) TO c10_app_writer;
