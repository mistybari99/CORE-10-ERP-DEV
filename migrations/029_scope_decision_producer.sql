-- 029 (LOCAL CANDIDATE; CR-B02-MC-GENESIS-028-01 item 2 "current-authority decision production"; unreviewed).
-- Replaces the blanket 021 hold with a relational producer guard. A durable iam.scope_decision may exist ONLY if it is true to
-- the current facts at its decided_at; the database proves relational facts, never signatures (signed authority is
-- qualified by the trusted server dependency against an enrolled trust anchor, migration 030, and is recorded as evidence).
--   * DENY decisions (allowed=false) are always recordable but must still name an existing principal/scope (FKs).
--   * ALLOW decisions need: the named membership belongs to the same principal and EXACT scope, state ACTIVE, valid at
--     decided_at; an ALLOW grant for the same membership/action/scope valid and unrevoked at decided_at; no DENY grant
--     for the same membership/action/scope valid and unrevoked at decided_at; and decided_at must not be in the future.
-- The trigger keeps its 021 name so existing synthetic fixtures that disable it still do so only in throwaway databases.
CREATE OR REPLACE FUNCTION iam.require_scope_audit_producer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NOT NEW.allowed THEN RETURN NEW; END IF;
    IF NEW.membership_id IS NULL OR NEW.decided_at>clock_timestamp() THEN
        RAISE EXCEPTION 'ALLOW scope decision needs a membership and cannot be future-dated' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM iam.membership m
        WHERE m.tenant_id=NEW.tenant_id AND m.id=NEW.membership_id AND m.principal_id=NEW.principal_id AND m.scope_id=NEW.scope_id
          AND m.state='ACTIVE' AND m.valid_from<=NEW.decided_at AND (m.valid_to IS NULL OR m.valid_to>NEW.decided_at)) THEN
        RAISE EXCEPTION 'ALLOW scope decision requires the principal''s own ACTIVE membership in this exact scope' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM iam.authority_grant g
        WHERE g.tenant_id=NEW.tenant_id AND g.membership_id=NEW.membership_id AND g.scope_id=NEW.scope_id AND g.action_key=NEW.action_key
          AND g.effect='ALLOW' AND g.valid_from<=NEW.decided_at AND (g.valid_to IS NULL OR g.valid_to>NEW.decided_at)
          AND (g.revoked_at IS NULL OR g.revoked_at>NEW.decided_at)) THEN
        RAISE EXCEPTION 'ALLOW scope decision requires a current ALLOW grant for this action and scope' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM iam.authority_grant g
        WHERE g.tenant_id=NEW.tenant_id AND g.membership_id=NEW.membership_id AND g.scope_id=NEW.scope_id AND g.action_key=NEW.action_key
          AND g.effect='DENY' AND g.valid_from<=NEW.decided_at AND (g.valid_to IS NULL OR g.valid_to>NEW.decided_at)
          AND (g.revoked_at IS NULL OR g.revoked_at>NEW.decided_at)) THEN
        RAISE EXCEPTION 'ALLOW scope decision is overridden by a current DENY grant' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION iam.require_scope_audit_producer() FROM PUBLIC;
