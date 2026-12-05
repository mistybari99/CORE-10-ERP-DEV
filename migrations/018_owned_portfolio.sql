-- 07E15 tables 416/417 and stage07C table 387. The private lookup rechecks
-- the signed legal documents and scoped grants. Row state alone proves no title.
CREATE TABLE sas.owned_portfolio (
    id uuid PRIMARY KEY,
    portfolio_key text NOT NULL UNIQUE CHECK (length(trim(portfolio_key)) > 0),
    ownership_evidence_digest text NOT NULL CHECK (ownership_evidence_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    registrar_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    state text NOT NULL CHECK (state IN ('PROPOSED','CERTIFIED','RETIRED'))
);
CREATE FUNCTION sas.guard_owned_portfolio() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM sas.platform_authority_grant WHERE id=NEW.registrar_grant_id
                   AND scope_kind='PLATFORM' AND tenant_id IS NULL) THEN
        RAISE EXCEPTION 'portfolio requires platform registrar' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND ((to_jsonb(OLD)-'state') IS DISTINCT FROM (to_jsonb(NEW)-'state')
       OR OLD.state='RETIRED' AND NEW.state<>'RETIRED' OR OLD.state='CERTIFIED' AND NEW.state='PROPOSED') THEN
        RAISE EXCEPTION 'portfolio custody is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER owned_portfolio_guard BEFORE INSERT OR UPDATE ON sas.owned_portfolio
    FOR EACH ROW EXECUTE FUNCTION sas.guard_owned_portfolio();

CREATE TABLE sas.owned_portfolio_membership (
    id uuid PRIMARY KEY,
    portfolio_id uuid NOT NULL REFERENCES sas.owned_portfolio(id) ON DELETE RESTRICT,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    effective_to timestamptz CHECK (isfinite(effective_to) AND effective_to>effective_from),
    ownership_evidence_digest text NOT NULL CHECK (ownership_evidence_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    registrar_grant_id uuid NOT NULL,
    independent_reviewer_grant_id uuid NOT NULL,
    state text NOT NULL CHECK (state IN ('PROPOSED','CERTIFIED','ENDED')),
    -- The effective period may be closed early. Retain its original signed
    -- endpoint, including an originally unbounded period, for evidence replay.
    registered_effective_to timestamptz,
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,effective_from), UNIQUE (tenant_id,id,portfolio_id),
    FOREIGN KEY (tenant_id,registrar_grant_id)
        REFERENCES sas.platform_authority_grant(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,independent_reviewer_grant_id)
        REFERENCES sas.platform_authority_grant(tenant_id,id) ON DELETE RESTRICT,
    CHECK (state<>'ENDED' OR effective_to IS NOT NULL),
    EXCLUDE USING gist (iam.tenant_identity_range(tenant_id,tenant_id,'[]') WITH &&,
                        tstzrange(effective_from,effective_to,'[)') WITH &&)
        WHERE (state IN ('CERTIFIED','ENDED'))
);
CREATE INDEX membership_legal_portfolio ON sas.owned_portfolio_membership(portfolio_id);
CREATE FUNCTION sas.guard_owned_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.registered_effective_to IS NOT NULL AND NEW.registered_effective_to IS DISTINCT FROM NEW.effective_to THEN
            RAISE EXCEPTION 'initial ownership period does not match its registered evidence' USING ERRCODE='23514';
        END IF;
        NEW.registered_effective_to:=NEW.effective_to;
    END IF;
    IF EXISTS (SELECT FROM sas.platform_authority_grant a JOIN sas.platform_authority_grant b
               ON a.principal_id=b.principal_id WHERE a.id=NEW.registrar_grant_id
               AND b.id=NEW.independent_reviewer_grant_id) THEN
        RAISE EXCEPTION 'ownership registrar and reviewer must be distinct principals' USING ERRCODE='23514';
    END IF;
    IF NEW.state='CERTIFIED' AND (TG_OP='INSERT' OR OLD.state IS DISTINCT FROM NEW.state) THEN
        PERFORM 1 FROM sas.owned_portfolio WHERE id=NEW.portfolio_id AND state='CERTIFIED' FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'certified membership requires a certified portfolio' USING ERRCODE='23514';
        END IF;
    END IF;
    IF TG_OP='UPDATE' AND ((to_jsonb(OLD)-ARRAY['state','effective_to']) IS DISTINCT FROM
                           (to_jsonb(NEW)-ARRAY['state','effective_to'])
       OR (NEW.effective_to IS DISTINCT FROM OLD.effective_to AND NOT (
            OLD.state='CERTIFIED' AND NEW.state='ENDED' AND NEW.effective_to IS NOT NULL
            AND (OLD.effective_to IS NULL OR NEW.effective_to<OLD.effective_to)))
       OR OLD.state='ENDED' AND NEW.state<>'ENDED' OR OLD.state='CERTIFIED' AND NEW.state='PROPOSED') THEN
        RAISE EXCEPTION 'membership custody is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER owned_membership_guard BEFORE INSERT OR UPDATE ON sas.owned_portfolio_membership
    FOR EACH ROW EXECUTE FUNCTION sas.guard_owned_membership();

CREATE TABLE sas.tenant_class_history (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    tenant_class text NOT NULL CHECK (tenant_class IN ('OWNED_EMPIRE','INDEPENDENT')),
    portfolio_ref uuid,
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    effective_to timestamptz CHECK (isfinite(effective_to) AND effective_to>effective_from),
    review_id uuid NOT NULL,
    owned_membership_id uuid,
    certified_portfolio_id uuid REFERENCES sas.owned_portfolio(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,effective_from),
    FOREIGN KEY (tenant_id,owned_membership_id,certified_portfolio_id)
        REFERENCES sas.owned_portfolio_membership(tenant_id,id,portfolio_id) ON DELETE RESTRICT,
    CHECK ((tenant_class='INDEPENDENT' AND portfolio_ref IS NULL AND
            owned_membership_id IS NULL AND certified_portfolio_id IS NULL)
        OR (tenant_class='OWNED_EMPIRE' AND owned_membership_id IS NOT NULL AND certified_portfolio_id IS NOT NULL
            AND (portfolio_ref IS NULL OR portfolio_ref=certified_portfolio_id))),
    EXCLUDE USING gist (iam.tenant_identity_range(tenant_id,tenant_id,'[]') WITH &&,
                        tstzrange(effective_from,effective_to,'[)') WITH &&),
    -- Replace only with native same-tenant pol.review_decision (316), exact
    -- reviewed action/policy/stage/actor scope and atomic class transition.
    CONSTRAINT class_requires_native_tenant_pol_review CHECK (false)
);
CREATE TRIGGER retain_owned_portfolio BEFORE DELETE OR TRUNCATE ON sas.owned_portfolio
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER retain_owned_membership BEFORE DELETE OR TRUNCATE ON sas.owned_portfolio_membership
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER retain_tenant_class BEFORE DELETE OR TRUNCATE ON sas.tenant_class_history
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE sas.owned_portfolio ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.owned_portfolio FORCE ROW LEVEL SECURITY;
ALTER TABLE sas.owned_portfolio_membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.owned_portfolio_membership FORCE ROW LEVEL SECURITY;
ALTER TABLE sas.tenant_class_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.tenant_class_history FORCE ROW LEVEL SECURITY;
REVOKE ALL ON sas.owned_portfolio,sas.owned_portfolio_membership,sas.tenant_class_history FROM PUBLIC;
REVOKE ALL ON FUNCTION sas.guard_owned_portfolio(),sas.guard_owned_membership() FROM PUBLIC;

-- Source facts for one private signature verification. Current independently
-- maintained checkpoint/packets are checked by src/owned-portfolio.ts.
CREATE FUNCTION sas.current_ownership_grant(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('record',to_jsonb(g)-'authority_evidence_digest' ||
           jsonb_build_object('valid_from',sas.platform_instant(g.valid_from),'valid_to',sas.platform_instant(g.valid_to)),
           'authority_evidence_digest',g.authority_evidence_digest)
    FROM sas.platform_authority_grant g JOIN iam.principal p ON p.id=g.principal_id
    WHERE g.id=p_id AND p.state='ACTIVE' AND g.state='ACTIVE'
      AND g.valid_from<=statement_timestamp() AND statement_timestamp()<g.valid_to
      AND NOT EXISTS (SELECT FROM sas.platform_authority_grant other
          WHERE other.id<>g.id AND other.principal_id=g.principal_id AND other.capability_key=g.capability_key
            AND other.scope_kind=g.scope_kind AND other.tenant_id IS NOT DISTINCT FROM g.tenant_id
            AND other.state='ACTIVE' AND other.valid_from<=statement_timestamp()
            AND (other.valid_to IS NULL OR statement_timestamp()<other.valid_to))
$$;
CREATE FUNCTION sas.owned_membership_basis(p_tenant uuid,p_portfolio uuid,p_membership uuid,p_portfolio_reviewer uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object(
        'observed_at',sas.platform_instant(statement_timestamp()),
        'history',sas.provisioning_authority_evidence(principal.auth_subject,registrar.capability_key)->'history',
        'portfolio',jsonb_build_object('id',p.id,'portfolio_key',p.portfolio_key),
        'membership',jsonb_build_object('id',m.id,'tenant_id',m.tenant_id,'portfolio_id',m.portfolio_id,
            'portfolio_evidence_digest',p.ownership_evidence_digest,'bootstrap_fingerprint',t.bootstrap_fingerprint,
            'effective_from',sas.platform_instant(m.effective_from),'effective_to',sas.platform_instant(m.registered_effective_to)),
        'portfolio_digest',p.ownership_evidence_digest,'membership_digest',m.ownership_evidence_digest,
        'portfolio_registrar',sas.current_ownership_grant(p.registrar_grant_id),
        'portfolio_reviewer',sas.current_ownership_grant(p_portfolio_reviewer),
        'membership_registrar',sas.current_ownership_grant(m.registrar_grant_id),
        'membership_reviewer',sas.current_ownership_grant(m.independent_reviewer_grant_id))
    FROM sas.owned_portfolio p JOIN sas.owned_portfolio_membership m ON m.portfolio_id=p.id
    JOIN sas.tenant t ON t.id=m.tenant_id
    JOIN sas.platform_authority_grant registrar ON registrar.id=p.registrar_grant_id
    JOIN iam.principal principal ON principal.id=registrar.principal_id
    WHERE (t.id,p.id,m.id)=(p_tenant,p_portfolio,p_membership)
      AND t.state='ACTIVE' AND p.state='CERTIFIED' AND m.state='CERTIFIED'
      AND m.effective_from<=statement_timestamp() AND (m.effective_to IS NULL OR statement_timestamp()<m.effective_to)
$$;
REVOKE ALL ON FUNCTION sas.current_ownership_grant(uuid),sas.owned_membership_basis(uuid,uuid,uuid,uuid) FROM PUBLIC;
