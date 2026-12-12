-- UI-08 (PROVISIONAL, UNNUMBERED: the Lead assigns the number at integration). CORE 10 UI thread, B02 catch-up: the review queue.
-- Read-only, for the "Reviews" screen that drives the merged B02 writer api.review_action (052, C/7 ReviewAction). The B04 money approvals
-- (effect-approval requests, 041) are reviewed here too. Same rules as UI-01..UI-06 (definer c10_definer, bound subject, READ COMMITTED,
-- exact tenant root, EXECUTE for c10_app_writer only, 42501 'authority held', audit tenant context set and restored).

-- The review queue (B02 052 ReviewAction): open requests of this workspace with a PENDING stage that the caller did not ask for and has not
-- reviewed yet, with exactly the values api.review_action compares (request version, stage key, payload hash, route version, stage id).
-- Every request (036 _open_request, 052 RequestAction) carries a review intent binding, so api.review_action reviews B04 effect approvals too.
-- Gate: ReviewAction at exactly this TENANT scope. Whether the caller may review a given request is decided again by the writer.
CREATE FUNCTION api.ui_review_queue(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, action_key text, amount text, currency text, state text, stage_key text, stage_assignment_id uuid,
               route_version_id uuid, request_version bigint, request_payload_hash text, required integer, approvals integer, valid_until timestamptz, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); me uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'ReviewAction');
    SELECT a.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) a LIMIT 1;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'REQUEST'::text, r.id, r.action_key, r.payload->>'amount', r.payload->>'currency', r.state, s.stage_key, s.id,
             coalesce(s.genesis_route_id, s.policy_version_id), r.version, r.payload_hash::text, s.required_reviewer_count::integer,
             (SELECT count(*)::integer FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.stage_assignment_id=s.id AND d.decision='APPROVE'),
             (SELECT b.valid_until FROM pol.review_intent_binding b WHERE (b.tenant_id, b.request_id) = (p_tenant, r.id)), r.created_at
        FROM pol.action_request r
        JOIN LATERAL (SELECT s.* FROM pol.approval_stage_assignment s WHERE s.tenant_id=p_tenant AND s.request_id=r.id AND s.state='PENDING'
                       ORDER BY s.stage_order LIMIT 1) s ON true
       WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope
         AND EXISTS (SELECT FROM pol.review_intent_binding b WHERE (b.tenant_id,b.request_id)=(p_tenant,r.id) AND b.valid_until>clock_timestamp())
         AND NOT EXISTS (SELECT FROM pol.approval_stage_assignment p WHERE (p.tenant_id,p.request_id)=(p_tenant,r.id)
                         AND p.stage_order<s.stage_order AND p.state<>'APPROVED')
         AND r.state IN ('SUBMITTED','PENDING') AND r.requested_by IS DISTINCT FROM me
         AND NOT EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.stage_assignment_id=s.id AND d.reviewer_id=me)
       ORDER BY r.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

ALTER FUNCTION api.ui_review_queue(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_review_queue(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_review_queue(text, uuid, uuid) TO c10_app_writer;
