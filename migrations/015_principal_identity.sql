-- An ERP principal identifies one provider subject. Its state may change.
-- Existing receipts and memberships stay attached to the same original person
-- when access is disabled or restored. No selected action transfers that ID.
CREATE TRIGGER principal_identity_immutable BEFORE UPDATE ON iam.principal
FOR EACH ROW WHEN ((OLD.id,OLD.auth_subject) IS DISTINCT FROM (NEW.id,NEW.auth_subject))
EXECUTE FUNCTION iam.reject_subject_reassignment();

CREATE TRIGGER principal_identity_retained BEFORE DELETE ON iam.principal
FOR EACH ROW EXECUTE FUNCTION iam.reject_subject_reassignment();

CREATE TRIGGER principal_history_retained BEFORE TRUNCATE ON iam.principal
FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_subject_reassignment();
