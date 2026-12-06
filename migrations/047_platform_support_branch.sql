-- M047 platform-owner support branch (DRAFT; CR-B02-LEAD-01-OWNER-APPROVAL-M042-M047-RECORD-01 left the platform-owner branch of
-- GrantSupport/RevokeSupport to this migration; CR-B02-LEAD-01-SYNTHETIC-FIRST-APPROVAL-REQUEST-01; CR-OWNER-CONFIGURABLE-END-TO-END-20261206-01).
-- Sources (CP0025 02_COMMAND_DESIGN_CANDIDATE.json): /commands/101 GrantSupport, actor "platform owner or consented tenant administrator per
-- action", guard "Least privilege and expiry; audit every access; no magic admin bypass"; RevokeSupport (042 tenant branch, explicit,
-- immediate, final). Depends on 038 (support grant, access audit), 039 (isolation marker), 040 (verified subject), 042 (D1 support
-- lifecycle, revocation history, site close/pause revocation), 045 as integrated at b271be3 (TENANT_SUSPENDED revocation and its CHECKs;
-- support_access is 042's body, unchanged by 043-045, which withholds a suspended tenant as TENANT_NOT_ACTIVE) and 046 (synthetic platform
-- authority resolver).
--
-- Branches of GrantSupport / RevokeSupport after this migration:
--   * Tenant-administrator branch (038/042): unchanged. api.grant_support / api.revoke_support, iam root authority grant + scope decision.
--   * Platform-owner branch (this migration): api.platform_grant_support / api.platform_revoke_support. The verified subject must hold an
--     ACTIVE, finite platform authority grant for the exact capability (GrantSupport / RevokeSupport) scoped to EXACTLY that tenant
--     (scope_kind TENANT, tenant_id = the target; a PLATFORM-wide grant is not enough: tenant-specific explicit authorization), issued under
--     the current head root ceremony (root and witness ACTIVE, the actor neither of them), with that root record and the grant classified
--     SYNTHETIC under this database's live M039 marker (no platform trust key is consulted on this path). Without a live marker (Protected
--     DEV, production, a restored copy) the branch refuses uniformly and every platform-branch grant stops answering: operational platform
--     root trust stays HELD.
-- Tenant consent (lead decision for "consented"): a platform-branch grant needs a tenant-issued consent record. A tenant administrator who
-- holds GrantSupport at the tenant root (the consenting authority; no new capability label) issues api.consent_platform_support naming the
-- support principal, the exact scope, an expiry ceiling (at most 72 h, the 038 floor) and the tenant's own evidence artifact. The platform
-- GrantSupport must cite that consent, match its principal and scope, expire no later than its ceiling, and consumes it (single use). An
-- unused consent can be withdrawn by a GrantSupport holder at the tenant root (api.withdraw_platform_support_consent); a withdrawn or
-- expired consent is refused. A used consent is ended by revoking the grant (api.revoke_support). The consent issuer is never the support
-- principal nor the platform granter. The consent records the issuer's exact GrantSupport authority grant (as 042 records
-- granter_authority_grant_id) and its own decision (decided within 5 seconds before it); a consent stands only
-- while that authority is current: a platform grant on it is refused (platform_support_consent_issuer_authority_ended) and a grant already
-- made on it stops answering (CONSENT_AUTHORITY_ENDED, a reason code added to 042's set) and stays ended: the tenant consents again.
-- Floors kept for the platform branch exactly as for the tenant branch: D1 must be configured (no default), the grant binds the D1 version
-- in force, 72-hour maximum, no self-grant, ACTIVE support principal, current scope of THIS tenant, ACTIVE site, the tenant's own consent
-- evidence (the consent record's artifact), idempotency per tenant key + payload hash, every access audited, revocation explicit/immediate/
-- final, site close/pause revoke it.
-- Use-time: a platform-branch grant answers only while ITS platform grant is still current for that tenant (revoked, expired, superseded head
-- ceremony, dead marker, inactive principal -> GRANTER_AUTHORITY_ENDED) and its consent's issuer still holds the authority the consent
-- names (else CONSENT_AUTHORITY_ENDED); a later re-grant does not revive it.
-- Uniform refusal: any failure to resolve platform authority for the named tenant is the same 42501 'authority held', judged before anything
-- about the tenant is read, so nothing distinguishes an unknown tenant, another tenant, a missing grant or a dead marker.
-- Revocation causes: a platform-branch revocation is recorded with its own cause PLATFORM_REVOKED (the 042+045 cause set is amended; 045's
-- support_revocation_mode_setting is unchanged and its support_revocation_authority also admits PLATFORM_REVOKED; every CHECK replaced is
-- asserted to be its pinned 001-045 definition before it is dropped). A 045 tenant suspension (TERMINAL) revokes platform-branch grants of
-- the tenant like any other (TENANT_SUSPENDED, tenant shape). Mutual revocation (disclosed): the tenant branch (api.revoke_support, CONSENT_WITHDRAWN)
-- can revoke a platform-branch grant of its tenant, and the platform branch can revoke any support grant of the ONE tenant its RevokeSupport
-- grant names. A tenant finds both kinds of grant (and its open consents) with api.support_grants.
-- One record per GrantSupport decision: a tenant-branch support grant, a platform consent and a consent withdrawal each claim their decision
-- in sas.grant_support_decision_use (primary key (tenant_id, decision_id)), so no decision backs two of them under any concurrency: a
-- second claim waits for the first transaction and is refused once it commits.
-- Each claim conflict is its own named refusal (support_grant_decision_already_used, platform_support_consent_decision_already_used,
-- consent_withdrawal_decision_already_used). Rows written with triggers bypassed (session_replication_role replica, database owner only) are
-- outside this guarantee: the backfill claims the first record per decision and leaves any later one unclaimed (disclosed).
-- No configurable decision is added: the branch has no switch of its own (D1 governs both branches); no default is introduced.

-- 1. Tenant consent records (append-only, forced RLS) and their withdrawals.
CREATE TABLE sas.platform_support_consent (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    root_scope_id uuid NOT NULL,
    support_principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    support_scope_id uuid NOT NULL,
    max_expires_at timestamptz NOT NULL CHECK (isfinite(max_expires_at)),
    evidence_artifact_id uuid NOT NULL,
    issued_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    issuer_authority_grant_id uuid NOT NULL,              -- the issuer's exact GrantSupport authority grant (042 granter_authority_grant_id)
    authority_decision_id uuid NOT NULL,
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT platform_support_consent_decision_once UNIQUE (tenant_id, authority_decision_id),   -- backstop for trigger-bypassed writes; the decision claim refuses first
    CHECK (max_expires_at > created_at AND max_expires_at <= created_at + interval '72 hours'),
    CHECK (support_principal_id <> issued_by),
    FOREIGN KEY (tenant_id, root_scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, support_scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_artifact_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, issuer_authority_grant_id) REFERENCES iam.authority_grant(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX platform_consent_issuer_grant_fk ON sas.platform_support_consent (tenant_id, issuer_authority_grant_id);
CREATE INDEX platform_consent_root_fk ON sas.platform_support_consent (tenant_id, root_scope_id);
CREATE INDEX platform_consent_scope_fk ON sas.platform_support_consent (tenant_id, support_scope_id);
CREATE INDEX platform_consent_evidence_fk ON sas.platform_support_consent (tenant_id, evidence_artifact_id);
CREATE INDEX platform_consent_principal_fk ON sas.platform_support_consent (support_principal_id);
CREATE INDEX platform_consent_issuer_fk ON sas.platform_support_consent (issued_by);

CREATE TABLE sas.platform_support_consent_withdrawal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    consent_id uuid NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    withdrawn_at timestamptz NOT NULL CHECK (isfinite(withdrawn_at)),
    UNIQUE (tenant_id, consent_id),                       -- final: one withdrawal per consent
    CONSTRAINT platform_consent_withdrawal_decision_once UNIQUE (tenant_id, authority_decision_id),   -- backstop for trigger-bypassed writes; the decision claim refuses first
    FOREIGN KEY (tenant_id, consent_id) REFERENCES sas.platform_support_consent(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX platform_consent_withdrawal_actor_fk ON sas.platform_support_consent_withdrawal (actor_id);

-- The decision claims (append-only, forced RLS). The primary key is the single-use rule: an EXISTS check alone would let two concurrent
-- transactions both pass; a claim of a decision another open transaction already claimed waits for it and fails (23505) once it commits,
-- which each writer's trigger reports as its own named refusal.
CREATE TABLE sas.grant_support_decision_use (
    tenant_id uuid NOT NULL,
    decision_id uuid NOT NULL,
    used_by text NOT NULL CHECK (used_by IN ('SUPPORT_GRANT','PLATFORM_CONSENT','CONSENT_WITHDRAWAL')),
    record_id uuid NOT NULL,
    PRIMARY KEY (tenant_id, decision_id),
    FOREIGN KEY (tenant_id, decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
-- Tenant-branch support grants made before 047 claim their decisions now (the first record of a decision, if 042 ever recorded two).
INSERT INTO sas.grant_support_decision_use (tenant_id, decision_id, used_by, record_id)
SELECT DISTINCT ON (g.tenant_id, g.authority_decision_id) g.tenant_id, g.authority_decision_id, 'SUPPORT_GRANT', g.id
  FROM sas.support_grant g WHERE g.authority_decision_id IS NOT NULL
 ORDER BY g.tenant_id, g.authority_decision_id, g.created_at, g.id;

-- Every writer: a consent is issued now, at a TENANT root, under the issuer's own allowed GrantSupport decision at that root made for this
-- record (decided within the 5 seconds before it, as 034 requires of a live decision; claimed here, so used by no other consent, withdrawal
-- or tenant-branch support grant) and the issuer's exact GrantSupport authority grant, current now.
CREATE FUNCTION sas.require_platform_support_consent() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.created_at > clock_timestamp() OR NEW.created_at < clock_timestamp() - interval '5 seconds'
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.root_scope_id AND s.scope_kind='TENANT')
       OR NOT EXISTS (SELECT FROM iam.scope_decision x WHERE x.tenant_id=NEW.tenant_id AND x.id=NEW.authority_decision_id AND x.principal_id=NEW.issued_by
                        AND x.action_key='GrantSupport' AND x.allowed AND x.scope_id=NEW.root_scope_id
                        AND x.decided_at BETWEEN NEW.created_at - interval '5 seconds' AND NEW.created_at)
       OR NOT api._support_granter_current(NEW.tenant_id, NEW.issued_by, NEW.issuer_authority_grant_id, NEW.root_scope_id) THEN
        RAISE EXCEPTION 'a platform support consent needs the issuer''s own GrantSupport decision at the tenant root, now' USING ERRCODE='23514';
    END IF;
    BEGIN
        INSERT INTO sas.grant_support_decision_use (tenant_id, decision_id, used_by, record_id) VALUES (NEW.tenant_id, NEW.authority_decision_id, 'PLATFORM_CONSENT', NEW.id);
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'platform_support_consent_decision_already_used' USING ERRCODE='23514';
    END;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_platform_support_consent() FROM PUBLIC;

-- Every writer: a withdrawal ends an UNUSED consent only, under the actor's own GrantSupport decision at the consent's tenant root made for
-- this record (decided within the 5 seconds before it; claimed here, so used by no other record).
CREATE FUNCTION sas.require_platform_consent_withdrawal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE c sas.platform_support_consent;
BEGIN
    SELECT * INTO c FROM sas.platform_support_consent x WHERE x.tenant_id=NEW.tenant_id AND x.id=NEW.consent_id;
    IF c.id IS NULL OR NEW.withdrawn_at < c.created_at
       OR NEW.withdrawn_at > clock_timestamp() OR NEW.withdrawn_at < clock_timestamp() - interval '5 seconds'
       OR EXISTS (SELECT FROM sas.support_grant g WHERE g.tenant_id=NEW.tenant_id AND g.platform_consent_id=NEW.consent_id)
       OR NOT EXISTS (SELECT FROM iam.scope_decision x WHERE x.tenant_id=NEW.tenant_id AND x.id=NEW.authority_decision_id AND x.principal_id=NEW.actor_id
                        AND x.action_key='GrantSupport' AND x.allowed AND x.scope_id=c.root_scope_id
                        AND x.decided_at BETWEEN NEW.withdrawn_at - interval '5 seconds' AND NEW.withdrawn_at) THEN
        RAISE EXCEPTION 'a consent withdrawal needs an unused consent and the actor''s own GrantSupport decision at its tenant root, now' USING ERRCODE='23514';
    END IF;
    BEGIN
        INSERT INTO sas.grant_support_decision_use (tenant_id, decision_id, used_by, record_id) VALUES (NEW.tenant_id, NEW.authority_decision_id, 'CONSENT_WITHDRAWAL', NEW.id);
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'consent_withdrawal_decision_already_used' USING ERRCODE='23514';
    END;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_platform_consent_withdrawal() FROM PUBLIC;

CREATE TRIGGER platform_support_consent BEFORE INSERT ON sas.platform_support_consent FOR EACH ROW EXECUTE FUNCTION sas.require_platform_support_consent();
CREATE TRIGGER authority_barrier BEFORE INSERT ON sas.platform_support_consent_withdrawal FOR EACH ROW EXECUTE FUNCTION pol.authority_barrier_exclusive();
CREATE TRIGGER platform_consent_withdrawal BEFORE INSERT ON sas.platform_support_consent_withdrawal FOR EACH ROW EXECUTE FUNCTION sas.require_platform_consent_withdrawal();
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['sas.platform_support_consent','sas.platform_support_consent_withdrawal','sas.grant_support_decision_use'] LOOP
        EXECUTE format('CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT, INSERT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (true)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (true)', t);
    END LOOP;
END $$;

-- 2. Branch columns. The tenant branch keeps both of its references NOT NULL through the branch check, so no tenant floor is weakened.
ALTER TABLE sas.support_grant
    ALTER COLUMN granter_authority_grant_id DROP NOT NULL,
    ALTER COLUMN authority_decision_id DROP NOT NULL,
    ADD COLUMN platform_grant_id uuid,
    ADD COLUMN platform_consent_id uuid,
    ADD CONSTRAINT support_grant_one_branch CHECK (
        (platform_grant_id IS NULL AND platform_consent_id IS NULL AND granter_authority_grant_id IS NOT NULL AND authority_decision_id IS NOT NULL)
     OR (platform_grant_id IS NOT NULL AND platform_consent_id IS NOT NULL AND granter_authority_grant_id IS NULL AND authority_decision_id IS NULL)),
    -- a platform-branch grant names a platform authority grant of the SAME tenant (TENANT scope: (tenant_id, id) is unique there)
    ADD CONSTRAINT support_grant_platform_fk FOREIGN KEY (tenant_id, platform_grant_id) REFERENCES sas.platform_authority_grant(tenant_id, id) ON DELETE RESTRICT,
    -- and consumes one consent of that tenant, once
    ADD CONSTRAINT support_grant_platform_consent_fk FOREIGN KEY (tenant_id, platform_consent_id) REFERENCES sas.platform_support_consent(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT support_grant_consent_single_use UNIQUE (tenant_id, platform_consent_id);
CREATE INDEX support_grant_platform_fk ON sas.support_grant (tenant_id, platform_grant_id);

-- The CHECKs replaced here (support_revocation as amended by 045; support_access_audit below, as 042 left it) carry generated or 045 names;
-- their exact definitions in the 001-045 catalog are asserted first, so nothing else is ever dropped. support_revocation_mode_setting (045:
-- SITE_PAUSED / TENANT_SUSPENDED carry the bound setting version) is asserted and kept unchanged.
DO $$ BEGIN
    IF (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid='sas.support_revocation'::regclass AND c.conname='support_revocation_cause_check')
         IS DISTINCT FROM 'CHECK ((cause = ANY (ARRAY[''CONSENT_WITHDRAWN''::text, ''SITE_CLOSED''::text, ''SITE_PAUSED''::text, ''TENANT_SUSPENDED''::text])))'
       OR (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid='sas.support_revocation'::regclass AND c.conname='support_revocation_check')
         IS DISTINCT FROM 'CHECK (((cause = ''CONSENT_WITHDRAWN''::text) = ((idempotency_key IS NOT NULL) AND (payload_hash IS NOT NULL) AND (reason IS NOT NULL))))'
       OR (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid='sas.support_revocation'::regclass AND c.conname='support_revocation_check1')
         IS DISTINCT FROM 'CHECK (((cause = ''CONSENT_WITHDRAWN''::text) = (cause_event_id IS NULL)))'
       OR (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid='sas.support_revocation'::regclass AND c.conname='support_revocation_mode_setting')
         IS DISTINCT FROM 'CHECK (((cause = ANY (ARRAY[''SITE_PAUSED''::text, ''TENANT_SUSPENDED''::text])) = (lifecycle_setting_id IS NOT NULL)))'
       OR (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid='sas.support_revocation'::regclass AND c.conname='support_revocation_authority')
         IS DISTINCT FROM 'CHECK (((authority_decision_id IS NOT NULL) OR (cause = ''TENANT_SUSPENDED''::text)))'
       OR (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid='sas.support_access_audit'::regclass AND c.conname='support_access_audit_reason_code_check')
         IS DISTINCT FROM 'CHECK ((reason_code = ANY (ARRAY[''ACTIVE_GRANT''::text, ''EXPIRED''::text, ''OUT_OF_SCOPE''::text, ''SCOPE_NOT_CURRENT''::text, ''TENANT_NOT_ACTIVE''::text, ''GRANTER_AUTHORITY_ENDED''::text, ''REVOKED''::text, ''SITE_PAUSED''::text])))' THEN
        RAISE EXCEPTION '047: the CHECKs on sas.support_revocation / sas.support_access_audit are not the pinned 001-045 definitions' USING ERRCODE='55000'; END IF;
END $$;

-- The cause set (042 + 045 TENANT_SUSPENDED) gains PLATFORM_REVOKED; the CONSENT_WITHDRAWN shape rules extend to it; 045's
-- support_revocation_mode_setting stays; 045's support_revocation_authority (a decision unless TENANT_SUSPENDED) also admits PLATFORM_REVOKED,
-- whose authority is the named platform grant. authority_decision_id is already nullable (045).
ALTER TABLE sas.support_revocation
    DROP CONSTRAINT support_revocation_cause_check,
    DROP CONSTRAINT support_revocation_check,
    DROP CONSTRAINT support_revocation_check1,
    DROP CONSTRAINT support_revocation_authority,
    ADD CONSTRAINT support_revocation_cause_check CHECK (cause IN ('CONSENT_WITHDRAWN','SITE_CLOSED','SITE_PAUSED','TENANT_SUSPENDED','PLATFORM_REVOKED')),
    -- an explicit revocation carries all three of key, hash and reason; any other carries none of them (never a partial set)
    ADD CONSTRAINT support_revocation_explicit_shape CHECK (((cause IN ('CONSENT_WITHDRAWN','PLATFORM_REVOKED'))
        = (idempotency_key IS NOT NULL AND payload_hash IS NOT NULL AND reason IS NOT NULL))
        AND num_nonnulls(idempotency_key, payload_hash, reason) IN (0, 3)),
    ADD CONSTRAINT support_revocation_event_shape CHECK ((cause IN ('CONSENT_WITHDRAWN','PLATFORM_REVOKED')) = (cause_event_id IS NULL)),
    ADD CONSTRAINT support_revocation_authority CHECK (authority_decision_id IS NOT NULL OR cause IN ('TENANT_SUSPENDED','PLATFORM_REVOKED')),
    ADD COLUMN platform_grant_id uuid,
    -- tenant branch: no platform grant, never PLATFORM_REVOKED, a tenant decision (045: a platform-branch TENANT_SUSPENDED has none);
    -- platform branch: the platform grant, no tenant decision, PLATFORM_REVOKED only
    ADD CONSTRAINT support_revocation_one_branch CHECK (
        (platform_grant_id IS NULL AND cause <> 'PLATFORM_REVOKED' AND (authority_decision_id IS NOT NULL OR cause = 'TENANT_SUSPENDED'))
     OR (platform_grant_id IS NOT NULL AND authority_decision_id IS NULL AND cause = 'PLATFORM_REVOKED')),
    ADD CONSTRAINT support_revocation_platform_fk FOREIGN KEY (tenant_id, platform_grant_id) REFERENCES sas.platform_authority_grant(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX support_revocation_platform_fk ON sas.support_revocation (tenant_id, platform_grant_id);

-- 042's access reason codes gain CONSENT_AUTHORITY_ENDED: a platform-branch grant whose platform grant is current but whose consent issuer's
-- GrantSupport authority has ended (the consent's half of the 042 GRANTER_AUTHORITY_ENDED rule).
ALTER TABLE sas.support_access_audit DROP CONSTRAINT support_access_audit_reason_code_check,
    ADD CONSTRAINT support_access_audit_reason_code_check CHECK (reason_code IN
        ('ACTIVE_GRANT','EXPIRED','OUT_OF_SCOPE','SCOPE_NOT_CURRENT','TENANT_NOT_ACTIVE','GRANTER_AUTHORITY_ENDED','REVOKED','SITE_PAUSED','CONSENT_AUTHORITY_ENDED'));

-- 3. Every writer: a platform-branch row is made by the holder of that exact, current, synthetic, tenant-scoped platform grant, now; a
-- platform-branch support grant also consumes a matching, open (unexpired, unwithdrawn) consent of its tenant issued by someone else.
-- A well-formed tenant-branch support grant claims its decision in sas.grant_support_decision_use, as the consent and withdrawal triggers
-- do: one record per decision across the three GrantSupport records, under any concurrency (support_grant_decision_already_used).
-- A malformed row (a NULL decision or grant, or a consent) claims nothing and is left to support_grant_one_branch.
CREATE FUNCTION sas.require_platform_support_branch() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE actor uuid; at timestamptz; cap text; j jsonb := to_jsonb(NEW); c sas.platform_support_consent;
BEGIN
    IF NEW.platform_grant_id IS NULL THEN
        IF TG_TABLE_NAME = 'support_grant' AND j->>'authority_decision_id' IS NOT NULL AND j->>'granter_authority_grant_id' IS NOT NULL
           AND j->>'platform_consent_id' IS NULL THEN
            BEGIN
                INSERT INTO sas.grant_support_decision_use (tenant_id, decision_id, used_by, record_id)
                  VALUES (NEW.tenant_id, (j->>'authority_decision_id')::uuid, 'SUPPORT_GRANT', NEW.id);
            EXCEPTION WHEN unique_violation THEN
                RAISE EXCEPTION 'support_grant_decision_already_used' USING ERRCODE='23514';
            END;
        END IF;
        RETURN NEW;
    END IF;
    IF TG_TABLE_NAME = 'support_grant' THEN
        actor := j->>'granted_by'; at := (j->>'created_at')::timestamptz; cap := 'GrantSupport';
        SELECT * INTO c FROM sas.platform_support_consent x WHERE x.tenant_id=NEW.tenant_id AND x.id=(j->>'platform_consent_id')::uuid;
        IF c.id IS NULL OR c.support_principal_id::text IS DISTINCT FROM j->>'support_principal_id' OR c.support_scope_id::text IS DISTINCT FROM j->>'scope_id'
           OR c.evidence_artifact_id::text IS DISTINCT FROM j->>'consent_evidence_ref' OR c.issued_by = actor
           OR c.created_at > at OR at >= c.max_expires_at OR (j->>'expires_at')::timestamptz > c.max_expires_at
           OR EXISTS (SELECT FROM sas.platform_support_consent_withdrawal x WHERE x.tenant_id=c.tenant_id AND x.consent_id=c.id)
           OR NOT api._support_granter_current(c.tenant_id, c.issued_by, c.issuer_authority_grant_id, c.root_scope_id) THEN
            RAISE EXCEPTION 'a platform-branch support grant needs a matching, open tenant consent issued by someone else whose authority is current' USING ERRCODE='23514';
        END IF;
    ELSE
        actor := j->>'actor_id'; at := (j->>'revoked_at')::timestamptz; cap := 'RevokeSupport';
    END IF;
    IF at IS NULL OR at > clock_timestamp() OR at < clock_timestamp() - interval '5 seconds'
       OR NOT sas.synthetic_platform_grant_current(NEW.platform_grant_id, actor, cap, NEW.tenant_id, at) THEN
        RAISE EXCEPTION 'a platform-branch support record needs the current synthetic platform % grant for this tenant', cap USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_platform_support_branch() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.require_platform_support_branch(), sas.require_platform_support_consent(), sas.require_platform_consent_withdrawal() TO c10_definer;
CREATE TRIGGER support_platform_branch BEFORE INSERT ON sas.support_grant FOR EACH ROW EXECUTE FUNCTION sas.require_platform_support_branch();
CREATE TRIGGER support_platform_branch BEFORE INSERT ON sas.support_revocation FOR EACH ROW EXECUTE FUNCTION sas.require_platform_support_branch();

-- 4. Tenant consent writers. Verified subject first, READ COMMITTED, the GrantSupport authority at the tenant root (the 042 consenting
-- authority), idempotent per tenant key + payload hash.
CREATE FUNCTION api.consent_platform_support(p_subject text, p_tenant uuid, p_scope uuid, p_support_principal uuid, p_support_scope uuid,
                                             p_max_expires_at timestamptz, p_evidence_artifact uuid, p_idempotency_key text)
RETURNS TABLE (consent_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); prior sas.platform_support_consent; cid uuid:=gen_random_uuid(); at timestamptz; ag uuid;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'GrantSupport');
    IF NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ConsentPlatformSupport','tenant_id',p_tenant,'support_principal_id',p_support_principal,
                                              'scope_id',p_support_scope,'max_expires_at',api._instant(p_max_expires_at),'evidence_id',p_evidence_artifact));
    at := clock_timestamp();
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.platform_support_consent_key:'||p_tenant::text||':'||coalesce(p_idempotency_key,''), 0));
    SELECT * INTO prior FROM sas.platform_support_consent c WHERE c.tenant_id=p_tenant AND c.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.issued_by <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, true; RETURN;
    END IF;
    IF p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RAISE EXCEPTION 'idempotency_key_required' USING ERRCODE='23514'; END IF;
    IF p_max_expires_at IS NULL OR NOT isfinite(p_max_expires_at) OR p_max_expires_at <= at OR p_max_expires_at > at + interval '72 hours' THEN
        RAISE EXCEPTION 'support_expiry_outside_policy' USING ERRCODE='23514'; END IF;
    IF p_support_principal = w.actor_id THEN RAISE EXCEPTION 'support_self_grant' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM iam.principal p WHERE p.id=p_support_principal AND p.state='ACTIVE') THEN
        RAISE EXCEPTION 'support_principal_not_active' USING ERRCODE='23503'; END IF;
    IF NOT api._support_scope_current(p_tenant, p_support_scope) THEN
        RAISE EXCEPTION 'support_scope_not_current_in_tenant' USING ERRCODE='23503'; END IF;
    PERFORM api._tenant_artifact(p_tenant, p_evidence_artifact);
    -- The exact authority grant this consent rests on (as 042 grant_support records granter_authority_grant_id): the most recent current one.
    SELECT g.id INTO ag FROM iam.current_root_membership(p_subject, p_tenant, p_scope) m
      JOIN iam.authority_grant g ON g.tenant_id=p_tenant AND g.membership_id=m.membership_id
     WHERE g.scope_id=p_scope AND g.action_key='GrantSupport' AND g.effect='ALLOW' AND g.parent_grant_id IS NULL AND g.amount_cap IS NULL
       AND g.revoked_at IS NULL AND g.valid_from <= statement_timestamp() AND (g.valid_to IS NULL OR statement_timestamp() < g.valid_to)
     ORDER BY g.valid_from DESC, g.id LIMIT 1;
    IF ag IS NULL OR NOT api._support_granter_current(p_tenant, w.actor_id, ag, p_scope) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    INSERT INTO sas.platform_support_consent (id,tenant_id,root_scope_id,support_principal_id,support_scope_id,max_expires_at,evidence_artifact_id,issued_by,
                                              issuer_authority_grant_id,authority_decision_id,created_at,idempotency_key,payload_hash)
      VALUES (cid,p_tenant,p_scope,p_support_principal,p_support_scope,p_max_expires_at,p_evidence_artifact,w.actor_id,ag,w.authority_decision_id,at,p_idempotency_key,h);
    RETURN QUERY SELECT cid, false;
END $$;

-- Withdraw an UNUSED consent (final). The exclusive authority barrier orders it against every platform GrantSupport that might consume it.
CREATE FUNCTION api.withdraw_platform_support_consent(p_subject text, p_tenant uuid, p_scope uuid, p_consent uuid, p_reason text)
RETURNS TABLE (withdrawal_id uuid, withdrawn_at timestamptz, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; rs text := normalize(p_reason, NFC); prior sas.platform_support_consent_withdrawal; c sas.platform_support_consent; wid uuid:=gen_random_uuid(); at timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'GrantSupport');
    at := clock_timestamp();
    SELECT * INTO c FROM sas.platform_support_consent x WHERE x.tenant_id=p_tenant AND x.id=p_consent;
    IF c.id IS NULL OR c.root_scope_id <> p_scope THEN RAISE EXCEPTION 'platform_support_consent_unknown' USING ERRCODE='23503'; END IF;
    SELECT * INTO prior FROM sas.platform_support_consent_withdrawal x WHERE x.tenant_id=p_tenant AND x.consent_id=p_consent;
    IF FOUND THEN
        IF prior.actor_id = w.actor_id AND prior.reason = rs THEN RETURN QUERY SELECT prior.id, prior.withdrawn_at, true; RETURN; END IF;
        RAISE EXCEPTION 'platform_support_consent_withdrawn' USING ERRCODE='23514';
    END IF;
    IF rs IS NULL OR char_length(rs) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'platform_support_consent_reason_required' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM sas.support_grant g WHERE g.tenant_id=p_tenant AND g.platform_consent_id=p_consent) THEN
        RAISE EXCEPTION 'platform_support_consent_used' USING ERRCODE='23514'; END IF;
    INSERT INTO sas.platform_support_consent_withdrawal (id,tenant_id,consent_id,reason,actor_id,authority_decision_id,withdrawn_at)
      VALUES (wid,p_tenant,p_consent,rs,w.actor_id,w.authority_decision_id,at);
    RETURN QUERY SELECT wid, at, false;
END $$;

-- 5. GrantSupport, platform-owner branch. Order: verified subject, READ COMMITTED, tenant-specific synthetic platform authority (uniform
-- refusal), shared authority barrier of the tenant, then the tenant's consent and exactly the 042 floors.
CREATE FUNCTION api.platform_grant_support(p_subject text, p_tenant uuid, p_support_principal uuid, p_support_scope uuid,
                                           p_expires_at timestamptz, p_consent uuid, p_idempotency_key text)
RETURNS TABLE (support_grant_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); prior sas.support_grant; gid uuid:=gen_random_uuid(); at timestamptz; mode sas.support_lifecycle_setting; sc iam.scope_registry;
        c sas.platform_support_consent;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'GrantSupport', p_tenant);
    PERFORM pol.authority_barrier_shared(p_tenant);
    h := api._payload_hash(jsonb_build_object('action','GrantSupport','branch','PLATFORM','tenant_id',p_tenant,'support_principal_id',p_support_principal,
                                              'scope_id',p_support_scope,'expires_at',api._instant(p_expires_at),'consent_id',p_consent));
    at := clock_timestamp();
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.support_grant:'||p_tenant::text||':'||coalesce(p_idempotency_key,''), 0));
    SELECT * INTO prior FROM sas.support_grant g WHERE g.tenant_id=p_tenant AND g.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.granted_by <> a.actor_id OR prior.platform_grant_id IS NULL THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, true; RETURN;
    END IF;
    IF p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RAISE EXCEPTION 'idempotency_key_required' USING ERRCODE='23514'; END IF;
    -- a suspended (or otherwise not ACTIVE) tenant gets no new support grant: named, after authority (the uniform refusal stays first)
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id=p_tenant AND t.state='ACTIVE') THEN RAISE EXCEPTION 'tenant_not_active' USING ERRCODE='23514'; END IF;
    IF p_expires_at IS NULL OR NOT isfinite(p_expires_at) OR p_expires_at <= at OR p_expires_at > at + interval '72 hours' THEN
        RAISE EXCEPTION 'support_expiry_outside_policy' USING ERRCODE='23514'; END IF;
    IF p_support_principal = a.actor_id THEN RAISE EXCEPTION 'support_self_grant' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM iam.principal p WHERE p.id=p_support_principal AND p.state='ACTIVE') THEN
        RAISE EXCEPTION 'support_principal_not_active' USING ERRCODE='23503'; END IF;
    IF NOT api._support_scope_current(p_tenant, p_support_scope) THEN
        RAISE EXCEPTION 'support_scope_not_current_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT * INTO sc FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_support_scope;
    IF sc.scope_kind='SITE' AND org.site_state(p_tenant, sc.site_id, at) IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'support_site_not_active' USING ERRCODE='23514'; END IF;
    -- the tenant's consent: this tenant's, for exactly this principal and scope, open, unused, issued by someone else, with a ceiling
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.platform_support_consent_use:'||p_tenant::text||':'||coalesce(p_consent::text,''), 0));
    SELECT * INTO c FROM sas.platform_support_consent x WHERE x.tenant_id=p_tenant AND x.id=p_consent;
    IF c.id IS NULL THEN RAISE EXCEPTION 'platform_support_consent_unknown' USING ERRCODE='23503'; END IF;
    IF c.support_principal_id <> p_support_principal OR c.support_scope_id <> p_support_scope THEN
        RAISE EXCEPTION 'platform_support_consent_mismatch' USING ERRCODE='23514'; END IF;
    IF c.issued_by = a.actor_id THEN RAISE EXCEPTION 'platform_support_consent_self_issued' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM sas.platform_support_consent_withdrawal x WHERE x.tenant_id=p_tenant AND x.consent_id=c.id) THEN
        RAISE EXCEPTION 'platform_support_consent_withdrawn' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM sas.support_grant g WHERE g.tenant_id=p_tenant AND g.platform_consent_id=c.id) THEN
        RAISE EXCEPTION 'platform_support_consent_used' USING ERRCODE='23514'; END IF;
    IF at >= c.max_expires_at THEN RAISE EXCEPTION 'platform_support_consent_expired' USING ERRCODE='23514'; END IF;
    IF p_expires_at > c.max_expires_at THEN RAISE EXCEPTION 'support_expiry_beyond_consent' USING ERRCODE='23514'; END IF;
    -- the consent stands only while its issuer still holds the exact GrantSupport authority it was issued under
    IF NOT api._support_granter_current(p_tenant, c.issued_by, c.issuer_authority_grant_id, c.root_scope_id) THEN
        RAISE EXCEPTION 'platform_support_consent_issuer_authority_ended' USING ERRCODE='23514'; END IF;
    mode := sas.support_lifecycle_at(p_tenant, at);
    IF mode.id IS NULL THEN RAISE EXCEPTION 'support_lifecycle_not_configured' USING ERRCODE='23514'; END IF;
    INSERT INTO sas.support_grant (id,tenant_id,version,created_at,updated_at,support_principal_id,scope_id,consent_evidence_ref,expires_at,state,granted_by,
                                   granter_authority_grant_id,authority_decision_id,platform_grant_id,platform_consent_id,idempotency_key,payload_hash,lifecycle_setting_id,suspension_mode)
      VALUES (gid,p_tenant,1,at,at,p_support_principal,p_support_scope,c.evidence_artifact_id,p_expires_at,'ACTIVE',a.actor_id,NULL,NULL,a.grant_id,c.id,
              p_idempotency_key,h,mode.id,mode.suspension_mode);
    RETURN QUERY SELECT gid, false;
END $$;

-- 6. RevokeSupport, platform-owner branch: explicit, immediate (exclusive barrier before any shared one), final, idempotent; cause PLATFORM_REVOKED.
CREATE FUNCTION api.platform_revoke_support(p_subject text, p_tenant uuid, p_support_grant uuid, p_reason text, p_idempotency_key text)
RETURNS TABLE (support_grant_id uuid, revocation_id uuid, revoked_at timestamptz, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); rs text; prior sas.support_revocation; rid uuid:=gen_random_uuid(); at timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- authority first (uniform refusal; an unauthorized caller never takes the tenant's barrier), then the exclusive barrier, then authority
    -- again: judged after any wait behind in-flight readers.
    PERFORM api._synthetic_platform_actor(p_subject, 'RevokeSupport', p_tenant);
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'RevokeSupport', p_tenant);
    rs := normalize(p_reason, NFC);
    h := api._payload_hash(jsonb_build_object('action','RevokeSupport','branch','PLATFORM','tenant_id',p_tenant,'support_grant_id',p_support_grant,'reason',rs));
    at := clock_timestamp();
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.support_revocation:'||p_tenant::text||':'||coalesce(p_idempotency_key,''), 0));
    SELECT * INTO prior FROM sas.support_revocation v WHERE v.tenant_id=p_tenant AND v.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id <> a.actor_id OR prior.platform_grant_id IS NULL THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.support_grant_id, prior.id, prior.revoked_at, true; RETURN;
    END IF;
    IF p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RAISE EXCEPTION 'idempotency_key_required' USING ERRCODE='23514'; END IF;
    IF rs IS NULL OR char_length(rs) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'support_revocation_reason_required' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.support_grant g WHERE g.tenant_id=p_tenant AND g.id=p_support_grant) THEN
        RAISE EXCEPTION 'support_grant_not_in_tenant' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=p_tenant AND v.support_grant_id=p_support_grant) THEN
        RAISE EXCEPTION 'support_grant_already_revoked' USING ERRCODE='23514'; END IF;
    INSERT INTO sas.support_revocation (id,tenant_id,support_grant_id,cause,reason,cause_event_id,lifecycle_setting_id,actor_id,authority_decision_id,platform_grant_id,
                                        revoked_at,idempotency_key,payload_hash)
      VALUES (rid,p_tenant,p_support_grant,'PLATFORM_REVOKED',rs,NULL,NULL,a.actor_id,NULL,a.grant_id,at,p_idempotency_key,h);
    RETURN QUERY SELECT p_support_grant, rid, at, false;
END $$;

-- 7. Tenant-facing read of the tenant's support grants (both branches) and platform-support consents, for a caller holding GrantSupport or
-- RevokeSupport at the tenant root, so a tenant can find and revoke a platform-branch grant or withdraw an unused consent. Nothing for anyone else.
CREATE FUNCTION api.support_grants(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, branch text, support_principal_id uuid, scope_id uuid, actor_id uuid, created_at timestamptz, expires_at timestamptz,
               suspension_mode text, consent_id uuid, state text, ended_at timestamptz, end_cause text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ok boolean:=false; a text; at timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    FOREACH a IN ARRAY ARRAY['GrantSupport','RevokeSupport'] LOOP
        BEGIN PERFORM api._prove(p_subject,p_tenant,p_scope,a); ok:=true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    at := clock_timestamp();
    RETURN QUERY
      SELECT 'GRANT'::text, g.id, CASE WHEN g.platform_grant_id IS NULL THEN 'TENANT' ELSE 'PLATFORM' END, g.support_principal_id, g.scope_id, g.granted_by,
             g.created_at, g.expires_at, g.suspension_mode, g.platform_consent_id,
             CASE WHEN v.id IS NOT NULL THEN 'REVOKED' WHEN g.expires_at <= at THEN 'EXPIRED' ELSE 'ACTIVE' END, v.revoked_at, v.cause
        FROM sas.support_grant g LEFT JOIN sas.support_revocation v ON v.tenant_id=g.tenant_id AND v.support_grant_id=g.id
       WHERE g.tenant_id=p_tenant
      UNION ALL
      SELECT 'CONSENT'::text, c.id, 'PLATFORM'::text, c.support_principal_id, c.support_scope_id, c.issued_by, c.created_at, c.max_expires_at, NULL::text, c.id,
             CASE WHEN x.id IS NOT NULL THEN 'WITHDRAWN' WHEN u.id IS NOT NULL THEN 'USED' WHEN c.max_expires_at <= at THEN 'EXPIRED'
                  WHEN NOT api._support_granter_current(c.tenant_id, c.issued_by, c.issuer_authority_grant_id, c.root_scope_id) THEN 'ISSUER_AUTHORITY_ENDED'
                  ELSE 'OPEN' END,
             x.withdrawn_at, CASE WHEN x.id IS NOT NULL THEN 'WITHDRAWN' END
        FROM sas.platform_support_consent c
        LEFT JOIN sas.platform_support_consent_withdrawal x ON x.tenant_id=c.tenant_id AND x.consent_id=c.id
        LEFT JOIN sas.support_grant u ON u.tenant_id=c.tenant_id AND u.platform_consent_id=c.id
       WHERE c.tenant_id=p_tenant
      ORDER BY 1 DESC, 7, 2;
END $$;

-- 8. support_access (042 body): a platform-branch grant answers only while its own platform grant is current for this tenant.
CREATE OR REPLACE FUNCTION api.support_access(p_subject text, p_tenant uuid, p_scope uuid, p_purpose text)
 RETURNS TABLE(allowed boolean, support_grant_id uuid, audit_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
#variable_conflict use_column
DECLARE pid uuid; sc uuid; gr sas.support_grant; first_id uuid; revoked_id uuid; allowed_id uuid; code text; groot uuid; site uuid; cn sas.platform_support_consent;
        aid uuid:=gen_random_uuid(); at timestamptz:=clock_timestamp();
BEGIN
    PERFORM pol.require_read_committed();
    IF p_purpose IS NULL OR char_length(p_purpose) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'support_purpose_required' USING ERRCODE='23514'; END IF;
    IF p_subject IS NULL OR length(p_subject)=0 OR p_tenant IS NULL OR p_scope IS NULL THEN
        RETURN QUERY SELECT false, NULL::uuid, NULL::uuid; RETURN;
    END IF;
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.authority_barrier_shared(p_tenant);
    at := clock_timestamp();
    SELECT p.id INTO pid FROM iam.principal p WHERE p.auth_subject=p_subject AND p.state='ACTIVE';
    IF pid IS NULL OR NOT EXISTS (SELECT FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.support_principal_id=pid) THEN
        RETURN QUERY SELECT false, NULL::uuid, NULL::uuid; RETURN;
    END IF;
    SELECT r.id, CASE WHEN r.scope_kind='SITE' THEN r.site_id END INTO sc, site FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_scope;
    SELECT x.id INTO first_id FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
       AND x.state='ACTIVE' AND x.expires_at > at
       AND NOT EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=x.tenant_id AND v.support_grant_id=x.id)
     ORDER BY x.expires_at DESC, x.id LIMIT 1;
    IF first_id IS NULL THEN
        SELECT x.id INTO revoked_id FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
           AND x.expires_at > at AND EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=x.tenant_id AND v.support_grant_id=x.id)
         ORDER BY x.expires_at DESC, x.id LIMIT 1;
        code := CASE WHEN revoked_id IS NOT NULL THEN 'REVOKED'
                     WHEN EXISTS (SELECT FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid) THEN 'EXPIRED'
                     ELSE 'OUT_OF_SCOPE' END;
    ELSIF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id=p_tenant AND t.state='ACTIVE') THEN code := 'TENANT_NOT_ACTIVE';
    ELSIF NOT api._support_scope_current(p_tenant, sc) THEN code := 'SCOPE_NOT_CURRENT';
    ELSIF site IS NOT NULL AND org.site_state(p_tenant, site, at) IS DISTINCT FROM 'ACTIVE' THEN code := 'SITE_PAUSED';
    ELSE
        code := 'GRANTER_AUTHORITY_ENDED';
        FOR gr IN SELECT x.* FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
                     AND x.state='ACTIVE' AND x.expires_at > at
                     AND NOT EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=x.tenant_id AND v.support_grant_id=x.id)
                   ORDER BY x.expires_at DESC, x.id LOOP
            IF gr.platform_grant_id IS NOT NULL THEN
                -- both halves current: the platform holder's grant for this tenant and the consent issuer's GrantSupport authority
                IF sas.synthetic_platform_grant_current(gr.platform_grant_id, gr.granted_by, 'GrantSupport', p_tenant, at) THEN
                    SELECT * INTO cn FROM sas.platform_support_consent x WHERE x.tenant_id=gr.tenant_id AND x.id=gr.platform_consent_id;
                    IF cn.id IS NOT NULL AND api._support_granter_current(p_tenant, cn.issued_by, cn.issuer_authority_grant_id, cn.root_scope_id) THEN
                        code := 'ACTIVE_GRANT'; allowed_id := gr.id; EXIT;
                    END IF;
                    code := 'CONSENT_AUTHORITY_ENDED';
                END IF;
            ELSE
                SELECT d.scope_id INTO groot FROM iam.scope_decision d WHERE d.tenant_id=gr.tenant_id AND d.id=gr.authority_decision_id;
                IF groot IS NOT NULL AND api._support_granter_current(p_tenant, gr.granted_by, gr.granter_authority_grant_id, groot) THEN
                    code := 'ACTIVE_GRANT'; allowed_id := gr.id; EXIT;
                END IF;
            END IF;
        END LOOP;
    END IF;
    INSERT INTO sas.support_access_audit (id,tenant_id,scope_id,support_principal_id,support_grant_id,purpose,allowed,reason_code,observed_at)
      VALUES (aid,p_tenant,sc,pid,coalesce(allowed_id, first_id, revoked_id),p_purpose,code='ACTIVE_GRANT',code,at);
    RETURN QUERY SELECT code='ACTIVE_GRANT', allowed_id, aid;
END $$;

-- 9. Ownership and grants (support_access keeps its ACL; the new writers and reader get exactly theirs).
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('platform_grant_support','platform_revoke_support','consent_platform_support','withdraw_platform_support_consent','support_grants') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
