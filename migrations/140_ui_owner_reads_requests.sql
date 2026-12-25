-- 140 (PROVISIONAL number; lane L4, C10-CONNECT). Center K-169, which amends K-156 (3): the Owner reads what anybody of the workspace asked an
-- approval for, by the rule of every other read (api._ui_owner_reads, 114 and 131). Until now the Owner saw the request in Approvals and was
-- refused its document, and the order and receipt pages gave an empty list.
--   * api.ui_review_subject and api._ui_open_requests also answer the Owner. Everybody else stays as before: who asked, and who may vote.
--   * Reading gives nothing more. A vote still needs ReviewAction (052), and a command still needs its own action.
--   * can_finish said yes to every reader of an approved request, except to its approvers, also to one who does not hold the action; the command
--     then refused. The Owner would have met that first. It now asks api._ui_may_finish: the action, held where its command asks for it.
-- Reads only: no command, table or grant to an application role changes. Renumbering: the file name and the '140' in the messages.
-- A lane that adds an action whose command does not ask at the root of the workspace replaces api._ui_may_finish and adds that action.
-- Tests: tests/app-goods-receipt.test.mjs.
DO $check$ BEGIN
    IF to_regprocedure('api._ui_may_finish(text,uuid,text,jsonb)') IS NOT NULL THEN
        RAISE EXCEPTION '140 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('api._ui_open_requests(text,uuid,text)'))
       IS DISTINCT FROM 'f6240248a909e3540a1554b495b38d91ca6d20957c289d176f6b1a8121e96e5b' THEN
        RAISE EXCEPTION '140 base differs from the reviewed 138 body of api._ui_open_requests' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('api.ui_review_subject(text,uuid,uuid,uuid)'))
       IS DISTINCT FROM '952e7c9bf47a1cf23068e2a46988b9a0e86f37d547cdef5e25f6512ded71f890' THEN
        RAISE EXCEPTION '140 base differs from the reviewed 138 body of api.ui_review_subject' USING ERRCODE='55000'; END IF;
END $check$;

-- Does this person hold the action where its command asks for it? A receipt asks at the site of its note (137); the others at the root.
CREATE FUNCTION api._ui_may_finish(p_subject text, p_tenant uuid, p_action text, p_document jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid;
BEGIN
    -- outside the block below: a subject that is not bound is refused, never answered with false
    PERFORM api._require_bound_subject(p_subject);
    IF p_action = 'RecordReceiptEvidence' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->'evidence_ids'->>0)::uuid AND v.kind = 'GOODS_RECEIPT_NOTE';
    ELSE sc := mdm._tenant_root(p_tenant); END IF;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, sc, p_action);
    EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN true;
END $$;
ALTER FUNCTION api._ui_may_finish(text,uuid,text,jsonb) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_may_finish(text,uuid,text,jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION api._ui_open_requests(p_subject text, p_tenant uuid, p_action text)
RETURNS TABLE (request_id uuid, state text, mine boolean, asked_at timestamptz, valid_until timestamptz, can_finish boolean, document jsonb)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE root uuid; me uuid; reads boolean := api._ui_may_vote(p_subject, p_tenant); at timestamptz := clock_timestamp(); rule record; mins integer;
BEGIN
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    -- the Owner reads what anybody asked; can_finish below stays with who holds the action (K-169)
    reads := reads OR coalesce(api._ui_owner_reads(p_subject, p_tenant, root), false);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    SELECT * INTO rule FROM pol.approval_rule_in_force(p_tenant, root, p_action, at);
    mins := (rule.parameters->>'expiry_minutes')::integer;
    RETURN QUERY
      SELECT r.id, r.state, r.requested_by = me, r.created_at,
             CASE WHEN r.state = 'APPROVED' THEN (SELECT max(d.reviewed_at) FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = r.id AND d.decision = 'APPROVE')
                       + make_interval(mins => mins) ELSE b.valid_until END,
             -- 056 takes it from anybody who holds the action where the command asks for it, except from a person who approved it
             r.state = 'APPROVED' AND coalesce(pol.effect_approval_valid(p_tenant, root, p_action, r.id, x.effect_digest::text, x.amount, x.currency, rule.rule_id, me, mins, true, at), false)
               AND api._ui_may_finish(p_subject, p_tenant, p_action, x.document),
             x.document
        FROM pol.action_request r JOIN pol.effect_subject x ON x.tenant_id = p_tenant AND x.request_id = r.id
        JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = r.id
       WHERE r.tenant_id = p_tenant AND r.scope_id = root AND r.action_key = p_action AND (r.requested_by = me OR reads)
         AND CASE WHEN r.state = 'APPROVED' THEN coalesce(pol.effect_approval_valid(p_tenant, root, p_action, r.id, x.effect_digest::text, x.amount, x.currency, rule.rule_id, r.requested_by, mins, true, at), false)
                  ELSE r.state IN ('SUBMITTED','PENDING') AND b.valid_until > at END
         -- one digest is enforced once for ever (035): a second approval of the same effect leads nowhere after the first was used
         AND NOT EXISTS (SELECT FROM pol.effect_enforcement u WHERE u.tenant_id = p_tenant AND u.scope_id = root AND u.action_key = p_action AND u.effect_digest = x.effect_digest);
END $$;

CREATE OR REPLACE FUNCTION api.ui_review_subject(p_subject text, p_tenant uuid, p_scope uuid, p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); reads boolean; me uuid; r record; doc jsonb; ids uuid[]; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id = p_tenant AND s.id = p_scope AND s.scope_kind = 'TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    IF me IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- a catalog probe names no request; it proves membership and reads nothing
    IF p_request IS NULL THEN PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN jsonb_build_object('request_id', NULL); END IF;
    -- who may vote, and the Owner (K-169): reading gives no vote, that still needs ReviewAction
    reads := api._ui_may_vote(p_subject, p_tenant) OR coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    PERFORM api._aud_context(p_tenant);
    SELECT q.*, b.valid_until, x.document AS kept INTO r FROM pol.action_request q
      LEFT JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = q.id
      LEFT JOIN pol.effect_subject x ON x.tenant_id = p_tenant AND x.request_id = q.id
     WHERE q.tenant_id = p_tenant AND q.id = p_request AND q.scope_id = p_scope;
    -- the same answer for no such request and for somebody else's
    IF NOT FOUND OR NOT (r.requested_by = me OR reads) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    doc := coalesce(r.kept, CASE WHEN jsonb_typeof(r.payload->'requested_payload') = 'object' THEN r.payload->'requested_payload' END);
    SELECT coalesce(array_agg((v #>> '{}')::uuid), '{}') INTO ids FROM jsonb_path_query(coalesce(doc, '{}'::jsonb), 'strict $.**') v
     WHERE jsonb_typeof(v) = 'string' AND (v #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    SELECT jsonb_build_object('request_id', r.id, 'action_key', r.action_key, 'state', r.state, 'mine', r.requested_by = me, 'asked_at', r.created_at, 'valid_until', r.valid_until,
        'amount', r.payload->'amount', 'currency', r.payload->'currency',
        -- null: the request was made without one (K-156 (4)), and the page says so
        'document', doc,
        'names', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'label', n.label) || coalesce(n.facts, '{}'::jsonb) ORDER BY n.kind, n.label, n.id), '[]'::jsonb) FROM api._ui_names(p_tenant, ids, reads) n)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
