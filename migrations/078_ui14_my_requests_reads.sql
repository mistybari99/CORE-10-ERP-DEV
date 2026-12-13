-- UI-14 (PROVISIONAL, UNNUMBERED: the Lead assigns the migration number at integration). CORE 10 UI thread, slice B02-I.
-- Read-only: the caller's own requests (052 C/5 RequestAction and 041 effect approvals) for the "My requests" screen that drives the merged
-- B02 writer api.transition_request (052, C/189 TransitionRequest: WITHDRAW by the requester, EXPIRE by any holder once the review window
-- has passed). Same rules as UI-01..UI-12: SECURITY DEFINER owned by c10_definer, 040 subject binding, READ COMMITTED, writes nothing,
-- exact tenant root, EXECUTE for c10_app_writer only, refusal 42501 'authority held'. The audit tenant context (049 H2) is set for the read
-- and restored on return. Rows carry no provider subject, payload hash or idempotency key.

-- Gate: the caller is a current member of the workspace (MINE rows are their own requests). LAPSED rows (other people's open requests whose
-- review window has passed) are listed only when the 051 resolver gives the caller an ALLOW fact for TransitionRequest at the root, so the
-- read never offers "mark as expired" to someone the writer would refuse. iam.resolve_scope_fact writes nothing.
-- Rows (kind):
--   MINE    a request the caller asked for, in any state: action, amount and currency (money requests only), state, request version (what
--           api.transition_request compares), approvals so far and approvals needed on the open stage, review window end, whether the window
--           has passed, whether the writer would let the requester withdraw it now (open, or approved but typed and not yet used), and the
--           reason of the newest RETURN / REJECT decision (what a reviewer said).
--   LAPSED  another person's request that is still open (or approved, typed and unused) and whose review window has passed: the writer lets
--           a TransitionRequest holder mark it EXPIRED. The writer checks everything again at commit.
CREATE FUNCTION api.ui_my_requests(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, action_key text, amount text, currency text, state text, version bigint, approvals integer, required integer,
               valid_until timestamptz, window_passed boolean, can_withdraw boolean, decision_reason text, reason text, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); m record; at timestamptz; may_expire boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO m FROM iam._tenant_actor(p_subject, p_tenant);
    IF m.principal_id IS NULL OR m.root_id<>p_scope THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    may_expire := (SELECT f.fact FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, 'TransitionRequest') f)
                  IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT');
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      WITH req AS (
        SELECT r.*, b.valid_until AS until, b.id AS binding_id,
               (b.intent_version='CR-B02-REQUEST-LIFECYCLE-E/v1' AND b.mode='APPLY_AFTER_REVIEW') AS typed,
               EXISTS (SELECT FROM pol.review_intent_consumption c WHERE (c.tenant_id,c.binding_id)=(p_tenant,b.id)) AS used
          FROM pol.action_request r
          LEFT JOIN pol.review_intent_binding b ON (b.tenant_id,b.request_id)=(p_tenant,r.id)
         WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope),
      open AS (
        SELECT q.*, (q.binding_id IS NOT NULL AND q.state<>'ADOPTED' AND NOT q.used
                     AND (q.state IN ('SUBMITTED','PENDING') OR (q.state='APPROVED' AND coalesce(q.typed,false)))) AS movable
          FROM req q)
      SELECT CASE WHEN o.requested_by=m.principal_id THEN 'MINE' ELSE 'LAPSED' END::text, o.id, o.action_key,
             o.payload->>'amount', o.payload->>'currency', o.state, o.version,
             (SELECT count(*)::integer FROM pol.review_decision d JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.id)=(d.tenant_id,d.stage_assignment_id)
               WHERE d.tenant_id=p_tenant AND d.request_id=o.id AND d.decision='APPROVE'
                 AND s.id=(SELECT s2.id FROM pol.approval_stage_assignment s2 WHERE (s2.tenant_id,s2.request_id)=(p_tenant,o.id)
                           ORDER BY (s2.state='PENDING') DESC, s2.stage_order DESC LIMIT 1)),
             (SELECT s2.required_reviewer_count::integer FROM pol.approval_stage_assignment s2 WHERE (s2.tenant_id,s2.request_id)=(p_tenant,o.id)
               ORDER BY (s2.state='PENDING') DESC, s2.stage_order DESC LIMIT 1),
             o.until, (o.until IS NOT NULL AND at>=o.until), (o.requested_by=m.principal_id AND o.movable),
             (SELECT d.reason FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=o.id AND d.decision IN ('RETURN','REJECT')
               ORDER BY d.reviewed_at DESC LIMIT 1),
             CASE WHEN o.requested_by=m.principal_id AND o.payload->>'family_key'='NONMONETARY_REQUEST' THEN o.payload->>'reason' END,
             o.created_at
        FROM open o
       WHERE o.requested_by=m.principal_id
          OR (may_expire AND o.movable AND o.until IS NOT NULL AND at>=o.until)
       ORDER BY o.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
ALTER FUNCTION api.ui_my_requests(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_my_requests(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_my_requests(text, uuid, uuid) TO c10_app_writer;
