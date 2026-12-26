-- 205 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): a vote counts only while the person who
-- gave it may still approve (Center K-185 (8), ruled 2026-12-25).
-- Sources: Center K-185 (8), H-20.3, H-21.33 (3); 031, 035, 036, 050, 052, 067, 132.
--
-- THE GAP. The right to approve was asked for at the moment of the vote and never again. Somebody who was suspended an hour later, or lost the
-- right, had still approved: the payment, the changed account role or the new rule went through on that vote.
-- THE RULE. At the moment a command uses an approval, every stage of the request must still have its full number of different people who approved
--     it and who may approve now: principal and membership ACTIVE and current, ReviewAction allowed at the request's scope and not denied. This is
--     pol.authorized_at, the test that let the vote in. A vote that no longer counts stays in the history as it was given.
--     * A person who has the right back before the command runs counts again: what counts is the moment of use.
--     * There is no option for it (H-21.34: a control of integrity).
-- WHERE.
--     (a) Money: pol.effect_approval_valid, so the enforcement (035), the finders of an approved request and the list of open requests follow. The
--         refusal is the one there is: enforcement_held:APPROVAL_INVALID; a request that no longer counts leaves the list of what can be finished.
--     (b) Everything else that rests on a vote: one trigger on the five tables where a used approval is written down. pol.review_intent_consumption (every
--         typed adoption of 052: account roles, options, reversals, periods, bank accounts, expiry dates, master data, the chart), pol.registered_definition,
--         pol.policy_version, sas.support_lifecycle_setting and org.locale_policy. Refusal: approval_reviewer_no_longer_authorized.
-- THE WAY ON is a new request; nothing stops a second one for the same thing.
-- NOT HERE: the first classification of a workspace (it already asks, 041) and the reviews of the platform's own people (sas.platform_command_review),
--     which have rights of their own.
-- Renumbering: the file name only.
-- Tests: tests/b04-eng-approver-current-postgres.mjs (receipt key b04_ac_postgres).

DO $check$ BEGIN
    IF to_regprocedure('pol.approvers_current(uuid,uuid,timestamptz)') IS NOT NULL OR to_regprocedure('pol.require_current_approvers()') IS NOT NULL THEN
        RAISE EXCEPTION '218 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
         WHERE oid = to_regprocedure('pol.effect_approval_valid(uuid,uuid,text,uuid,text,text,text,uuid,uuid,integer,boolean,timestamptz)'))
       IS DISTINCT FROM 'bbfe0a14986663b75395da3637af8af87af94f814ef09420cb38287df05ffd21' THEN
        RAISE EXCEPTION '218 expects the body of pol.effect_approval_valid from 132' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the rule
CREATE FUNCTION pol.approvers_current(p_tenant uuid, p_request uuid, p_at timestamp with time zone) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM pol.approval_stage_assignment s WHERE s.tenant_id=p_tenant AND s.request_id=p_request)
       AND NOT EXISTS (SELECT 1 FROM pol.approval_stage_assignment s JOIN pol.action_request r ON r.tenant_id=s.tenant_id AND r.id=s.request_id
                        WHERE s.tenant_id=p_tenant AND s.request_id=p_request
                          AND (SELECT count(DISTINCT d.reviewer_id) FROM pol.review_decision d
                                WHERE d.tenant_id=s.tenant_id AND d.stage_assignment_id=s.id AND d.decision='APPROVE'
                                  AND pol.authorized_at(p_tenant,d.reviewer_id,r.scope_id,'ReviewAction',p_at)) < s.required_reviewer_count)
$$;
REVOKE ALL ON FUNCTION pol.approvers_current(uuid,uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.approvers_current(uuid,uuid,timestamptz) TO c10_definer;

-- ---------------------------------------------------------------- 2. money: the shared check of every approved effect (the body of 132 and one line)
CREATE OR REPLACE FUNCTION pol.effect_approval_valid(p_tenant uuid, p_scope uuid, p_action text, p_request uuid, p_effect_digest text, p_amount text, p_currency text, p_policy uuid, p_actor uuid, p_expiry_minutes integer, p_independent boolean, p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path=pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM pol.action_request r
        WHERE r.tenant_id=p_tenant AND r.id=p_request AND r.scope_id=p_scope AND r.action_key=p_action AND r.state='APPROVED'
          AND r.payload->>'effect_digest'=p_effect_digest AND r.payload->>'amount'=p_amount AND r.payload->>'currency'=p_currency
          AND pol.request_fully_approved(p_tenant,r.id)
          AND NOT EXISTS (SELECT 1 FROM pol.approval_stage_assignment s WHERE s.tenant_id=r.tenant_id AND s.request_id=r.id AND coalesce(s.policy_version_id,s.default_route_id) IS DISTINCT FROM p_policy)
          AND (SELECT max(d.reviewed_at) FROM pol.review_decision d WHERE d.tenant_id=r.tenant_id AND d.request_id=r.id AND d.decision='APPROVE') + make_interval(mins => p_expiry_minutes) > p_at
          AND NOT EXISTS (SELECT 1 FROM pol.review_decision d WHERE d.tenant_id=r.tenant_id AND d.request_id=r.id AND d.decision='APPROVE'
                           AND p_independent AND (d.reviewer_id=r.requested_by OR d.reviewer_id=p_actor))
          AND pol.approvers_current(p_tenant,r.id,p_at))   -- K-185 (8)
$$;

-- ---------------------------------------------------------------- 3. every other use of a vote
-- TG_ARGV[0] names the column with the review the row rests on. A row without one is judged by the gates of its own table.
CREATE FUNCTION pol.require_current_approvers() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog, pg_temp AS $$
DECLARE rv uuid := (to_jsonb(NEW)->>TG_ARGV[0])::uuid; rq uuid;
BEGIN
    IF rv IS NULL THEN RETURN NEW; END IF;
    SELECT d.request_id INTO rq FROM pol.review_decision d WHERE d.tenant_id=NEW.tenant_id AND d.id=rv;
    IF FOUND AND NOT pol.approvers_current(NEW.tenant_id,rq,clock_timestamp()) THEN
        RAISE EXCEPTION 'approval_reviewer_no_longer_authorized' USING ERRCODE='23514',
            DETAIL='somebody who approved this may no longer approve (K-185 (8)); a new request is needed'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_current_approvers() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.require_current_approvers() TO c10_definer;
-- The name sorts after every other check of the same table, so a request that was never fully approved is refused with the reason of that table (042).
CREATE TRIGGER require_current_approvers BEFORE INSERT ON pol.review_intent_consumption FOR EACH ROW EXECUTE FUNCTION pol.require_current_approvers('final_review_decision_id');
CREATE TRIGGER require_current_approvers BEFORE INSERT ON pol.registered_definition FOR EACH ROW EXECUTE FUNCTION pol.require_current_approvers('approval_id');
CREATE TRIGGER require_current_approvers BEFORE INSERT ON pol.policy_version FOR EACH ROW EXECUTE FUNCTION pol.require_current_approvers('publication_approval_id');
CREATE TRIGGER reviewers_still_current BEFORE INSERT ON sas.support_lifecycle_setting FOR EACH ROW EXECUTE FUNCTION pol.require_current_approvers('approval_id');
CREATE TRIGGER require_current_approvers BEFORE INSERT ON org.locale_policy FOR EACH ROW EXECUTE FUNCTION pol.require_current_approvers('review_id');
