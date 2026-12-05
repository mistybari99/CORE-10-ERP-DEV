-- R02 native ReviewAction E5/E7/E9, table 309/310/316/459/460 mutation rules.
-- Add independent integrity checks BEFORE introducing any operational writer.
-- Retain all earlier holds. This migration does not admit an authority path.
CREATE FUNCTION pol.preserve_action_review_basis() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF (to_jsonb(OLD)-ARRAY['state','version','updated_at']) IS DISTINCT FROM
       (to_jsonb(NEW)-ARRAY['state','version','updated_at'])
       OR NEW.version<>OLD.version+1 OR NEW.updated_at<OLD.updated_at THEN
        RAISE EXCEPTION 'action request basis or version changed outside compare-and-set' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.preserve_action_review_basis() FROM PUBLIC;
CREATE TRIGGER stable_action_review_basis BEFORE UPDATE ON pol.action_request
    FOR EACH ROW EXECUTE FUNCTION pol.preserve_action_review_basis();

CREATE FUNCTION pol.preserve_approval_stage_basis() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF (to_jsonb(OLD)-'state') IS DISTINCT FROM (to_jsonb(NEW)-'state') THEN
        RAISE EXCEPTION 'stage assignment basis is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.preserve_approval_stage_basis() FROM PUBLIC;
CREATE TRIGGER stable_approval_stage_basis BEFORE UPDATE ON pol.approval_stage_assignment
    FOR EACH ROW EXECUTE FUNCTION pol.preserve_approval_stage_basis();

-- Do not lose append-only guarantees when the blanket hold is replaced for
-- the request and stage state transitions. No native review row is rewritten.
CREATE TRIGGER immutable_review_intent BEFORE UPDATE ON pol.review_intent_binding
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER immutable_review_decision BEFORE UPDATE ON pol.review_decision
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER immutable_review_consumption BEFORE UPDATE ON pol.review_intent_consumption
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- Option A: the durable authority decision must refer to the reviewer's own
-- current membership and scope, not merely some same-tenant membership UUID.
-- The original 022 exact stage/digest guard and 021 producer hold still apply.
-- This is a necessary relational condition, NOT an authority resolver. The
-- writer must still validate the signed native decision, grant, qualified
-- original policy/assignment, full route and historical approvals under lock.
CREATE FUNCTION pol.require_current_initial_review_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE request_kind text;
BEGIN
    SELECT r.action_key INTO STRICT request_kind FROM pol.action_request r
      WHERE (r.tenant_id,r.id)=(NEW.tenant_id,NEW.request_id);
    IF request_kind='initial_owned_empire_classification' AND NOT EXISTS (
        SELECT FROM pol.action_request r
        JOIN iam.scope_decision a ON (a.tenant_id,a.id)=(r.tenant_id,NEW.review_authority_decision_id)
        JOIN iam.membership m ON (m.tenant_id,m.id)=(a.tenant_id,a.membership_id)
        JOIN iam.principal p ON p.id=m.principal_id
        JOIN iam.scope_registry s ON (s.tenant_id,s.id)=(r.tenant_id,r.scope_id)
        WHERE (r.tenant_id,r.id)=(NEW.tenant_id,NEW.request_id)
          AND r.state IN ('SUBMITTED','RECORDED')
          AND a.allowed AND a.action_key='ReviewAction'
          AND a.principal_id=NEW.reviewer_id AND m.principal_id=NEW.reviewer_id
          AND a.scope_id=r.scope_id AND m.scope_id=r.scope_id AND s.scope_kind='TENANT'
          AND r.requested_by<>p.id AND p.state='ACTIVE' AND m.state='ACTIVE'
          AND isfinite(m.valid_from) AND m.valid_from<=a.decided_at
          AND m.valid_from<=statement_timestamp()
          AND (m.valid_to IS NULL OR (isfinite(m.valid_to) AND a.decided_at<m.valid_to
                   AND NEW.reviewed_at<m.valid_to AND statement_timestamp()<m.valid_to))
          AND s.valid_from<=a.decided_at AND s.valid_from<=statement_timestamp()
          AND (s.valid_to IS NULL OR (a.decided_at<s.valid_to AND NEW.reviewed_at<s.valid_to
                   AND statement_timestamp()<s.valid_to))
          AND a.decided_at<=NEW.reviewed_at AND NEW.reviewed_at<=statement_timestamp()
          AND NOT EXISTS (SELECT FROM iam.membership competing
            WHERE competing.tenant_id=m.tenant_id AND competing.principal_id=m.principal_id
              AND competing.scope_id=m.scope_id AND competing.id<>m.id
              AND competing.valid_from<=statement_timestamp()
              AND (competing.valid_to IS NULL OR statement_timestamp()<competing.valid_to))
    ) THEN
        RAISE EXCEPTION 'initial review authority membership not current or not exact' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_current_initial_review_membership() FROM PUBLIC;
CREATE TRIGGER current_initial_review_membership BEFORE INSERT ON pol.review_decision
    FOR EACH ROW EXECUTE FUNCTION pol.require_current_initial_review_membership();
