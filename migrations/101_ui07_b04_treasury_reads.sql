-- UI-07 (PROVISIONAL, UNNUMBERED: the Lead assigns the number at integration). CORE 10 UI thread, UI-B04-S11 (budgets, commitments, credit policies).
-- PROVISIONAL like the B04 writers it reads: applies only after the B04 chain (067-078, branch b04/workspace, not on canonical). Until those
-- writers reach canonical these functions are NOT applied (ui/tests/run_pg.py applies ui/migrations/b04 only when migration 077 exists) and
-- the console route answers HELD B04_NOT_ON_CANONICAL for every B04 op.
-- Same rules as UI-01..UI-06: SECURITY DEFINER owned by c10_definer, 040 subject binding, READ COMMITTED, exact tenant root, EXECUTE for
-- c10_app_writer only, refusal 42501 'authority held', the audit tenant context set for the read and restored on return. Nothing is decided
-- here that a writer does not decide again: "headroom" is shown as the writer computes it (approved amount - open commitments of the key).

-- Gate: PublishBudget, ReserveHeadroom, ReleaseCommitment or PublishCreditPolicy at exactly this TENANT scope. Rows (kind):
--   ENTITY      id, label (legal name), currency (base currency)
--   PERIOD      id, entity_id, label (starts_on - ends_on), state (OPEN | CLOSED)
--   BUDGET      id, entity_id, period_id, label (entity · period · purpose key), purpose_key, amount (approved), currency, version, state,
--               is_current (the highest version of its key), open_amount (open commitments of the key), headroom, created_at
--   COMMITMENT  id, entity_id, budget_envelope_id (of its ISSUE event), label (purpose: a budget's purpose key · version, else its kind), amount, remaining, currency, state, expires_at, created_at
--   CREDIT      id, party_id, label (party name), amount (credit limit), currency, version, state, valid_from, valid_to, created_at
--   APPROVAL    id (effect-approval request), action_key, amount, currency, state, review_id (its final APPROVE review once APPROVED),
--               used (an effect enforcement already names it: one use only), mine (the caller asked for it), created_at
CREATE FUNCTION api.ui_b04_treasury(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, entity_id uuid, period_id uuid, budget_envelope_id uuid, party_id uuid, label text, purpose_key text,
               amount text, remaining text, currency text, version bigint, state text, is_current boolean, open_amount text, headroom text,
               action_key text, review_id uuid, used boolean, mine boolean, valid_from timestamptz, valid_to timestamptz, expires_at timestamptz,
               created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; me uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    FOREACH a IN ARRAY ARRAY['PublishBudget','ReserveHeadroom','ReleaseCommitment','PublishCreditPolicy'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT a.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) a LIMIT 1;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'ENTITY'::text, l.id, l.id, NULL::uuid, NULL::uuid, NULL::uuid, l.legal_name, NULL::text, NULL::text, NULL::text, l.base_currency::text,
             NULL::bigint, l.state, NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, NULL::timestamptz,
             NULL::timestamptz, NULL::timestamptz, l.created_at
        FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.state='ACTIVE';
    RETURN QUERY
      SELECT 'PERIOD'::text, f.id, f.entity_id, f.id, NULL::uuid, NULL::uuid, f.starts_on::text || ' – ' || f.ends_on::text, NULL::text, NULL::text, NULL::text,
             NULL::text, f.version, f.state, NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean,
             NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, f.created_at
        FROM fin.fiscal_period f WHERE f.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'BUDGET'::text, b.id, b.entity_id, b.period_id, b.id, NULL::uuid,
             l.legal_name || ' · ' || f.starts_on::text || ' – ' || f.ends_on::text || ' · ' || b.purpose_key, b.purpose_key,
             trim_scale(b.approved_amount)::text, NULL::text, b.currency::text, b.version, b.state, cur.is_current,
             trim_scale(o.open)::text, trim_scale(b.approved_amount - o.open)::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean,
             NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, b.created_at
        FROM tre.budget_envelope b
        JOIN org.legal_entity l ON (l.tenant_id, l.id) = (b.tenant_id, b.entity_id)
        JOIN fin.fiscal_period f ON (f.tenant_id, f.id) = (b.tenant_id, b.period_id)
        CROSS JOIN LATERAL (SELECT NOT EXISTS (SELECT FROM tre.budget_envelope y WHERE (y.tenant_id, y.entity_id, y.period_id, y.purpose_key)
                 = (b.tenant_id, b.entity_id, b.period_id, b.purpose_key) AND y.version > b.version) AS is_current) cur
        CROSS JOIN LATERAL (SELECT tre.open_commitments(p_tenant, b.entity_id, b.period_id, b.purpose_key) AS open) o
       WHERE b.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'COMMITMENT'::text, c.id, c.entity_id, NULL::uuid, ev.budget_envelope_id, NULL::uuid,
             coalesce((SELECT b.purpose_key || ' · v' || b.version FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=c.purpose_ref), c.purpose_ref_kind),
             NULL::text, trim_scale(c.amount)::text, trim_scale(tre.commitment_remaining(p_tenant, c.id))::text, c.currency::text, c.version, c.state,
             NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, NULL::timestamptz, NULL::timestamptz,
             c.expires_at, c.created_at
        FROM tre.spend_commitment c
        CROSS JOIN LATERAL (SELECT e.budget_envelope_id FROM tre.commitment_event e WHERE e.tenant_id=p_tenant AND e.commitment_id=c.id
                             ORDER BY e.event_ordinal LIMIT 1) ev
       WHERE c.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'CREDIT'::text, c.id, NULL::uuid, NULL::uuid, NULL::uuid, c.party_id, p.name, NULL::text, trim_scale(c.credit_limit)::text, NULL::text,
             c.currency, c.version, c.state, NULL::boolean, NULL::text, NULL::text, NULL::text, c.review_id, NULL::boolean, NULL::boolean,
             c.valid_from, c.valid_to, NULL::timestamptz, c.created_at
        FROM tre.credit_policy c JOIN mdm.party p ON (p.tenant_id, p.id) = (c.tenant_id, c.party_id)
       WHERE c.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'APPROVAL'::text, r.id, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text, NULL::text, r.payload->>'amount', NULL::text,
             r.payload->>'currency', r.version, r.state, NULL::boolean, NULL::text, NULL::text, r.action_key,
             (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state='APPROVED'
               ORDER BY d.reviewed_at DESC, d.id LIMIT 1),
             EXISTS (SELECT FROM pol.effect_enforcement e WHERE e.tenant_id=p_tenant AND e.approval_request_id=r.id),
             r.requested_by = me, NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, r.created_at
        FROM pol.action_request r
       WHERE r.tenant_id=p_tenant AND r.action_key IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy') AND r.payload ? 'effect_digest'
       ORDER BY r.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- The effect basis an approval request must name (056: never the caller's amount alone), computed by the writer's OWN digest function for
-- exactly the request the person will later send, at the version the writer will use. The caller must hold the action at the scope the
-- writer proves (the tenant root; for a credit policy the request's scope). Writes nothing. Returns the amount and currency in the form
-- api.request_effect_approval accepts, the digest, and the request exactly as the writer will read it (the console sends that request, plus
-- the review, so what was approved is what is sent). Refusals: 42501 authority held; 23514 the request is not one the writer reads.
CREATE FUNCTION api.ui_b04_effect_basis(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_request jsonb)
RETURNS TABLE (amount text, currency text, effect_digest text, request jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        ver bigint; cur text; env tre.budget_envelope; d text; amt text;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR jsonb_typeof(q) IS DISTINCT FROM 'object'
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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

ALTER FUNCTION api.ui_b04_treasury(text, uuid, uuid) OWNER TO c10_definer;
ALTER FUNCTION api.ui_b04_effect_basis(text, uuid, uuid, text, jsonb) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_b04_treasury(text, uuid, uuid), api.ui_b04_effect_basis(text, uuid, uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_b04_treasury(text, uuid, uuid), api.ui_b04_effect_basis(text, uuid, uuid, text, jsonb) TO c10_app_writer;
