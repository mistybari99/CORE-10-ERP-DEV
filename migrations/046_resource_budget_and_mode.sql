-- M046 resource budget and resource mode (DRAFT; CR-B02-LEAD-01-SYNTHETIC-FIRST-APPROVAL-REQUEST-01 section C, Owner-approved A1-A3
-- 2026-12-06; CR-OWNER-CONFIGURABLE-END-TO-END-20261206-01; CR-MC04-B02-SYNTHETIC-FIRST-DISPOSITION-01 item (3)).
-- Sources (CP0025 02_COMMAND_DESIGN_CANDIDATE.json / 01_TABLE_DESIGN_CANDIDATE.json):
--   /commands/115 EvaluateResourceBudget: "Verified provider measurements; unknown not zero; no cost-generating action; Measured nonnegative
--     quota and usage, explicit metric/window/evidence; unknown/stale unavailable not numeric zero ... derive recommended mode, no actual mode
--     change ... Authority: Platform root trust HOLD".
--   /commands/116 SetResourceMode (budget_receipt_id, resource_mode NORMAL|WARN|RESTRICTED|CRITICAL|UNAVAILABLE, reason; pre_state EVALUATED):
--     "Throttle optional work only; preserve mandatory integrity and export; no silent deletion; Append resource mode history under platform
--     owner authorization; do not automatically purchase or destroy history | Resolve exact budget receipt, project, freshness, approved
--     degradation policy and current authority. Preserve access controls, backup, accounting and mandatory safety; do not silently enable paid
--     tiers ... no payment, provider activation or limit promise. Authority: Platform root trust HOLD"; cross-field guard "Platform owner/resource
--     steward authority; no invented tenant_id"; envelope PLATFORM_RESOURCE_CONTROL (no tenant).
--   tables[382] sas.resource_budget ("Provider measurements versioned; unknown never zero; no cost-generating action. Infrastructure-wide
--     measurements only, no tenant business data"; unique environment/provider/project_ref/measured_at) and tables[383]
--     sas.resource_mode_history ("Append-only infrastructure mode decision; optional processing throttled; mandatory writes fail closed if
--     unsafe; no auto upgrade").
--   R02 13_FREE_FIRST_AND_SCALE_PLAN.md: "Start with an explicit resource budget and no automatic upgrade. 60/80/90% warning/restriction/
--     critical thresholds are proposed and must use actual quotas ... Hard quota/paused service returns explicit unavailable/held state; never
--     claim success without durable receipt"; R02 04 DAG B02: "Resource cost policy and disabled defaults only; provider measurement and
--     upgrade/migration receipt certification B11".
--
--
-- Branches.
--   * Platform-owner / resource-steward branch: the ONLY branch. Every writer resolves the verified subject's synthetic platform authority
--     (api._synthetic_platform_actor): an ACTIVE, finite PLATFORM grant for the exact capability, issued under the current head root
--     ceremony (newest usable ESTABLISH/ROTATE/RECOVER record in effect, root and witness ACTIVE, the actor neither of them), where that root
--     record and the grant are classified SYNTHETIC under THIS database's live M039 isolation marker. No platform trust key is consulted on
--     this path (no key-signed assertion is involved). Without a live marker (Protected DEV, production, any restored copy) every writer
--     refuses uniformly (42501 authority held); operational root trust stays HELD.
--   * Tenant-administrator branch: NOT APPLICABLE with authority. The resource budget is infrastructure-wide (no tenant column, "no invented
--     tenant_id", "under platform owner authorization"); a tenant root grant named SetResourceMode/EvaluateResourceBudget confers nothing and
--     the caller gets the same uniform refusal as anyone else.
--   * Provider measurement (B11) is HELD: measurement evidence rows exist only as synthetic fixtures written by the database owner inside an
--     armed database (sas.resource_measurement_evidence, bound to one project); no runtime role can write one, and none is usable outside
--     its live marker.
--
-- Configurable decision R1 RESOURCE_DEGRADATION policy (per platform; versioned; NO DEFAULT):
--   * Options: warn_at_pct < restrict_at_pct < critical_at_pct (whole percent of the ACTUAL measured quota, each 1..99), the freshness window
--     max_measurement_age_minutes (1..10080) and the number of distinct independent platform reviewers a later change needs
--     (required_reviewer_count 1..20). The 60/80/90 figures of the source are a proposal, not a default.
--   * No default: until a policy version is applied, EvaluateResourceBudget refuses (23514 resource_policy_not_configured), so no budget
--     receipt and no mode can exist; enforcement reads "no explicit budget" (optional work HELD, see the effect table).
--   * Change path: request (ConfigureResourcePolicy; review window at most 30 days, a cap this migration sets because no house rule bounds a
--     request window) -> independent platform review (ReviewAction at platform scope; never the requester, never the root or witness) inside
--     the window by at least GREATEST(the proposed count, the count in force) approvals and no rejection -> apply by the requester before the
--     review window closes (an approval is not a standing licence; refusal resource_policy_review_window_closed) while the prior version it
--     names is still the newest. Every row is append-only and refused by the database unless it is the outcome of exactly that chain.
--   * Effect: every new budget receipt binds the policy version in force when it is evaluated (its recommended mode is derived with those
--     thresholds and is never re-derived); SetResourceMode and enforcement judge freshness with the version in force at that instant.
--     Existing receipts and modes are not re-decided by a switch; a switch applies to evaluations made after it.
--   * Mandatory floors (not switches): unknown/stale measurements are never zero (they recommend UNAVAILABLE); a receipt with no MEASURED
--     metric recommends UNAVAILABLE; usage >= quota recommends UNAVAILABLE; evidence is bound to its project and time (recorded at or after
--     the window end and within the freshness window before the measurement); a mode is set only on the NEWEST receipt of its project and
--     never below that receipt's recommendation; the same mode may be re-affirmed only on a newer receipt; enforcement applies the most
--     severe recommendation of every fresh receipt newer than the mode's own receipt (newer evidence takes effect at once, never waits for a
--     mode change); export is never throttled; no purchase/provider/payment effect; append-only history.
-- Open Owner decision (disclosed, not implemented): whether a SetResourceMode change needs independent review. This migration records a
-- mode change on the platform SetResourceMode authority alone (no review), as the source contract states it.
--
-- Effect table (sas.resource_mode_effect; read by later enforcement through sas.resource_admission):
--   level        OPTIONAL work   MANDATORY work   EXPORT
--   NORMAL       ADMIT           ADMIT            ADMIT
--   WARN         WARN            ADMIT            ADMIT      WARN = admitted with a visible warning
--   RESTRICTED   HELD            ADMIT            ADMIT
--   CRITICAL     HELD            WARN             ADMIT
--   UNAVAILABLE  HELD            HELD             ADMIT      explicit unavailable/held state; nothing claims success
--   OPTIONAL work is judged at the most severe of the recorded mode and the recommendation of every fresh receipt at least as new as the
--   mode's receipt; no mode, or no fresh receipt, holds it. MANDATORY work is judged ONLY on the evidence: the recommendation of the
--   project's newest receipt (the last known one when it is stale); a mode set above the evidence constrains optional work only; no receipt
--   admits it (no explicit budget). Side effects: none (no purchase, no provider call, no deletion, no tenant change). No-effect: tenants,
--   entitlements, plans, history. No existing writer is changed by this migration: enforcement points that call sas.resource_admission are
--   later work (disclosed).

-- 0. Synthetic platform authority (shared with M047). Invoker check of one grant, then the subject-taking resolver.
-- Standard-SQL bodies are bound at creation (as in M039), so the restricted definer reads the live marker without USAGE on schema foundation.
CREATE FUNCTION sas.live_isolation_marker() RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT foundation.live_synthetic_marker();
END;
REVOKE ALL ON FUNCTION sas.live_isolation_marker() FROM PUBLIC;
CREATE FUNCTION sas.isolation_usable(p_marker uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT foundation.isolation_usable(p_marker);
END;
REVOKE ALL ON FUNCTION sas.isolation_usable(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.live_isolation_marker(), sas.isolation_usable(uuid) TO c10_definer;
CREATE FUNCTION sas.synthetic_platform_grant_current(p_grant uuid, p_principal uuid, p_capability text, p_tenant uuid, p_at timestamptz)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE mk uuid; g sas.platform_authority_grant; r sas.platform_root_trust_record;
BEGIN
    mk := sas.live_isolation_marker();
    IF mk IS NULL OR p_grant IS NULL OR p_principal IS NULL OR p_capability IS NULL OR p_at IS NULL THEN RETURN false; END IF;
    SELECT * INTO g FROM sas.platform_authority_grant x WHERE x.id=p_grant;
    -- the current head root ceremony (newest usable record in effect), which must be a live synthetic ESTABLISH/ROTATE/RECOVER
    SELECT * INTO r FROM sas.platform_root_trust_record x WHERE x.effective_at<=p_at AND sas.trust_row_usable(x.id,'ROOT')
     ORDER BY x.effective_at DESC, x.id DESC LIMIT 1;
    RETURN g.id IS NOT NULL AND r.id IS NOT NULL
       AND g.principal_id=p_principal AND g.capability_key=p_capability AND g.state='ACTIVE' AND g.root_trust_record_id=r.id
       AND ((p_tenant IS NULL AND g.scope_kind='PLATFORM' AND g.tenant_id IS NULL) OR (p_tenant IS NOT NULL AND g.scope_kind='TENANT' AND g.tenant_id=p_tenant))
       AND g.valid_from<=p_at AND g.valid_to IS NOT NULL AND p_at<g.valid_to
       AND EXISTS (SELECT FROM sas.trust_isolation_class c WHERE c.record_id=g.id AND c.record_kind='GRANT' AND c.isolation_marker_id=mk)
       AND EXISTS (SELECT FROM sas.trust_isolation_class c WHERE c.record_id=r.id AND c.record_kind='ROOT' AND c.isolation_marker_id=mk)
       AND r.event_kind IN ('ESTABLISH','ROTATE','RECOVER') AND (r.valid_until IS NULL OR p_at<r.valid_until)
       AND p_principal NOT IN (r.root_principal_id, r.independent_witness_principal_id)
       AND (SELECT count(*) FROM iam.principal p WHERE p.id IN (r.root_principal_id, r.independent_witness_principal_id, p_principal) AND p.state='ACTIVE')=3;
END $$;
REVOKE ALL ON FUNCTION sas.synthetic_platform_grant_current(uuid,uuid,text,uuid,timestamptz) FROM PUBLIC;

-- The verified subject's current synthetic platform grant for one capability (PLATFORM scope when p_tenant is NULL, else exactly that
-- tenant). Every failure is the same 42501 'authority held': nothing about tenants, grants or ceremonies is disclosed.
CREATE FUNCTION api._synthetic_platform_actor(p_subject text, p_capability text, p_tenant uuid)
RETURNS TABLE (actor_id uuid, grant_id uuid, marker_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE pid uuid; gid uuid; at timestamptz := clock_timestamp();
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    IF p_subject IS NULL OR length(p_subject)=0 OR p_capability IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT p.id INTO pid FROM iam.principal p WHERE p.auth_subject=p_subject AND p.state='ACTIVE';
    SELECT g.id INTO gid FROM sas.platform_authority_grant g
     WHERE pid IS NOT NULL AND g.principal_id=pid AND g.capability_key=p_capability AND g.state='ACTIVE'
       AND sas.synthetic_platform_grant_current(g.id, pid, p_capability, p_tenant, at)
     ORDER BY g.valid_from DESC, g.id LIMIT 1;
    IF gid IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    RETURN QUERY SELECT pid, gid, sas.live_isolation_marker();
END $$;

-- 1. Synthetic measurement evidence (fixture-only; verified provider measurement is B11 and HELD). Each evidence object belongs to exactly one
-- project (environment, provider, project_ref) and is usable only for that project's metrics.
CREATE TABLE sas.resource_measurement_evidence (
    id uuid PRIMARY KEY,
    environment text NOT NULL CHECK (environment COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    provider text NOT NULL CHECK (provider COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    project_ref text NOT NULL CHECK (project_ref COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    content_hash char(64) NOT NULL CHECK (content_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    media_type text NOT NULL CHECK (media_type COLLATE "C" ~ '^[A-Za-z0-9_.:/+-]{1,160}$'),
    object_bytes bytea NOT NULL CHECK (octet_length(object_bytes) BETWEEN 1 AND 1048576),
    isolation_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    CHECK (content_hash = encode(sha256(object_bytes),'hex'))
);
CREATE INDEX resource_evidence_marker ON sas.resource_measurement_evidence (isolation_marker_id);
-- Server-stamped: the live marker of this database (refused without one) and the database clock; caller values are discarded.
CREATE FUNCTION sas.stamp_synthetic_row() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE mk uuid := sas.live_isolation_marker();
BEGIN
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: platform resource records exist only under synthetic platform trust in an armed database (operational root trust and provider measurement are held)'
            USING ERRCODE='55000';
    END IF;
    NEW.isolation_marker_id := mk;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.stamp_synthetic_row() FROM PUBLIC;
CREATE FUNCTION sas.stamp_measurement_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    NEW.recorded_at := clock_timestamp();
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.stamp_measurement_evidence() FROM PUBLIC;
CREATE TRIGGER a_stamp_marker BEFORE INSERT ON sas.resource_measurement_evidence FOR EACH ROW EXECUTE FUNCTION sas.stamp_synthetic_row();
CREATE TRIGGER b_stamp_time BEFORE INSERT ON sas.resource_measurement_evidence FOR EACH ROW EXECUTE FUNCTION sas.stamp_measurement_evidence();

-- 2. Configuration family RESOURCE_DEGRADATION: request, independent platform review, applied versions.
CREATE TABLE sas.resource_policy_request (
    id uuid PRIMARY KEY,
    payload jsonb NOT NULL,
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    prior_policy_id uuid,
    required_reviewer_count integer NOT NULL CHECK (required_reviewer_count BETWEEN 1 AND 20),
    requested_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    platform_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    isolation_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    valid_until timestamptz NOT NULL CHECK (isfinite(valid_until)),
    idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    CHECK (valid_until > created_at AND valid_until <= created_at + interval '30 days')   -- review window cap (no house rule bounds one)
);
CREATE TABLE sas.resource_policy_review (
    id uuid PRIMARY KEY,
    request_id uuid NOT NULL REFERENCES sas.resource_policy_request(id) ON DELETE RESTRICT,
    reviewer_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    platform_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    decision text NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000),
    isolation_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    reviewed_at timestamptz NOT NULL CHECK (isfinite(reviewed_at)),
    UNIQUE (request_id, reviewer_id)
);
CREATE TABLE sas.resource_degradation_policy (
    id uuid PRIMARY KEY,
    version_no integer NOT NULL UNIQUE CHECK (version_no >= 1),
    warn_at_pct integer NOT NULL,
    restrict_at_pct integer NOT NULL,
    critical_at_pct integer NOT NULL,
    max_measurement_age_minutes integer NOT NULL CHECK (max_measurement_age_minutes BETWEEN 1 AND 10080),
    required_reviewer_count integer NOT NULL CHECK (required_reviewer_count BETWEEN 1 AND 20),
    supersedes_id uuid UNIQUE REFERENCES sas.resource_degradation_policy(id) ON DELETE RESTRICT,
    request_id uuid NOT NULL UNIQUE REFERENCES sas.resource_policy_request(id) ON DELETE RESTRICT,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    platform_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    isolation_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    CHECK (1 <= warn_at_pct AND warn_at_pct < restrict_at_pct AND restrict_at_pct < critical_at_pct AND critical_at_pct <= 99),
    CHECK ((version_no = 1) = (supersedes_id IS NULL))
);
ALTER TABLE sas.resource_policy_request ADD CONSTRAINT resource_policy_request_prior_fk
    FOREIGN KEY (prior_policy_id) REFERENCES sas.resource_degradation_policy(id) ON DELETE RESTRICT;
CREATE INDEX resource_policy_request_prior ON sas.resource_policy_request (prior_policy_id);
CREATE INDEX resource_policy_request_grant ON sas.resource_policy_request (platform_grant_id);
CREATE INDEX resource_policy_request_actor ON sas.resource_policy_request (requested_by);
CREATE INDEX resource_policy_request_marker ON sas.resource_policy_request (isolation_marker_id);
CREATE INDEX resource_policy_review_grant ON sas.resource_policy_review (platform_grant_id);
CREATE INDEX resource_policy_review_actor ON sas.resource_policy_review (reviewer_id);
CREATE INDEX resource_policy_review_marker ON sas.resource_policy_review (isolation_marker_id);
CREATE INDEX resource_policy_grant ON sas.resource_degradation_policy (platform_grant_id);
CREATE INDEX resource_policy_actor ON sas.resource_degradation_policy (actor_id);
CREATE INDEX resource_policy_marker ON sas.resource_degradation_policy (isolation_marker_id);

-- The policy version in force at an instant (newest usable version effective then); none = not configured.
CREATE FUNCTION sas.resource_policy_at(p_at timestamptz) RETURNS sas.resource_degradation_policy
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT p FROM sas.resource_degradation_policy p WHERE p.effective_from<=p_at AND sas.isolation_usable(p.isolation_marker_id)
     ORDER BY p.version_no DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION sas.resource_policy_at(timestamptz) FROM PUBLIC;
CREATE FUNCTION sas.resource_policy_newest() RETURNS sas.resource_degradation_policy
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT p FROM sas.resource_degradation_policy p ORDER BY p.version_no DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION sas.resource_policy_newest() FROM PUBLIC;

-- The exact configuration payload of a request (also the shape every writer must store).
CREATE FUNCTION sas.resource_policy_payload(p_warn integer, p_restrict integer, p_critical integer, p_age integer, p_reviewers integer, p_prior uuid)
RETURNS jsonb LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_strip_nulls(jsonb_build_object('family_key','RESOURCE_DEGRADATION','warn_at_pct',p_warn,'restrict_at_pct',p_restrict,
        'critical_at_pct',p_critical,'max_measurement_age_minutes',p_age,'required_reviewer_count',p_reviewers,'prior_policy_id',p_prior))
$$;
REVOKE ALL ON FUNCTION sas.resource_policy_payload(integer,integer,integer,integer,integer,uuid) FROM PUBLIC;

-- Every writer: a request names exactly the newest version, carries the exact payload shape, the derived quorum (never lower than the count in
-- force) and the requester's current synthetic ConfigureResourcePolicy grant.
CREATE FUNCTION sas.require_resource_policy_request() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE cur sas.resource_degradation_policy := sas.resource_policy_newest(); p jsonb := NEW.payload;
BEGIN
    IF jsonb_typeof(p) IS DISTINCT FROM 'object'
       OR p - ARRAY['family_key','warn_at_pct','restrict_at_pct','critical_at_pct','max_measurement_age_minutes','required_reviewer_count','prior_policy_id'] <> '{}'::jsonb
       OR p->>'family_key' IS DISTINCT FROM 'RESOURCE_DEGRADATION'
       OR EXISTS (SELECT FROM unnest(ARRAY['warn_at_pct','restrict_at_pct','critical_at_pct','max_measurement_age_minutes','required_reviewer_count']) k
                   WHERE jsonb_typeof(p->k) IS DISTINCT FROM 'number' OR (p->>k) !~ '^[1-9][0-9]{0,4}$')
       OR p IS DISTINCT FROM sas.resource_policy_payload((p->>'warn_at_pct')::int,(p->>'restrict_at_pct')::int,(p->>'critical_at_pct')::int,
                                                         (p->>'max_measurement_age_minutes')::int,(p->>'required_reviewer_count')::int,cur.id)
       OR NEW.prior_policy_id IS DISTINCT FROM cur.id
       OR NOT ((p->>'warn_at_pct')::int BETWEEN 1 AND 99 AND (p->>'warn_at_pct')::int < (p->>'restrict_at_pct')::int
               AND (p->>'restrict_at_pct')::int < (p->>'critical_at_pct')::int AND (p->>'critical_at_pct')::int <= 99
               AND (p->>'max_measurement_age_minutes')::int BETWEEN 1 AND 10080 AND (p->>'required_reviewer_count')::int BETWEEN 1 AND 20)
       OR NEW.required_reviewer_count <> GREATEST((p->>'required_reviewer_count')::int, coalesce(cur.required_reviewer_count,0))
       OR NEW.created_at > clock_timestamp() OR NEW.created_at < clock_timestamp() - interval '5 seconds'
       OR NOT sas.synthetic_platform_grant_current(NEW.platform_grant_id, NEW.requested_by, 'ConfigureResourcePolicy', NULL, NEW.created_at) THEN
        RAISE EXCEPTION 'a resource policy request needs exactly the RESOURCE_DEGRADATION payload, the newest prior version, the derived quorum and current platform authority'
            USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_resource_policy_request() FROM PUBLIC;

-- Every writer: an independent, currently authorized platform reviewer, once, inside the request window, before the request is used or rejected.
CREATE FUNCTION sas.require_resource_policy_review() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r sas.resource_policy_request;
BEGIN
    SELECT * INTO r FROM sas.resource_policy_request x WHERE x.id=NEW.request_id;
    IF r.id IS NULL OR NEW.reviewer_id=r.requested_by OR NEW.reviewed_at<r.created_at OR NEW.reviewed_at>=r.valid_until
       OR NEW.reviewed_at>clock_timestamp() OR NEW.reviewed_at<clock_timestamp()-interval '5 seconds'
       OR NOT sas.isolation_usable(r.isolation_marker_id)
       OR EXISTS (SELECT FROM sas.resource_degradation_policy p WHERE p.request_id=r.id)
       OR EXISTS (SELECT FROM sas.resource_policy_review v WHERE v.request_id=r.id AND v.decision='REJECT')
       OR NOT sas.synthetic_platform_grant_current(NEW.platform_grant_id, NEW.reviewer_id, 'ReviewAction', NULL, NEW.reviewed_at) THEN
        RAISE EXCEPTION 'a resource policy review needs an open request and an independent, currently authorized platform reviewer' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_resource_policy_review() FROM PUBLIC;

-- Every writer: a version exists only as the outcome of its own fully approved, unrejected, unused request, applied by its requester with
-- current authority before the request's review window closes, extending exactly the newest version, never effective before its last
-- approval or in the future.
CREATE FUNCTION sas.require_reviewed_resource_policy() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r sas.resource_policy_request; prev sas.resource_degradation_policy := sas.resource_policy_newest(); n integer; last_at timestamptz;
BEGIN
    SELECT * INTO r FROM sas.resource_policy_request x WHERE x.id=NEW.request_id;
    SELECT count(*), max(v.reviewed_at) INTO n, last_at FROM sas.resource_policy_review v
     WHERE v.request_id=NEW.request_id AND v.decision='APPROVE' AND v.reviewer_id<>r.requested_by AND v.reviewed_at<r.valid_until;
    -- applied while the review window the reviewers approved is still open (an approval is not a standing licence)
    IF r.id IS NOT NULL AND NEW.effective_from >= r.valid_until THEN
        RAISE EXCEPTION 'resource_policy_review_window_closed' USING ERRCODE='23514';
    END IF;
    IF r.id IS NULL OR n < r.required_reviewer_count
       OR EXISTS (SELECT FROM sas.resource_policy_review v WHERE v.request_id=r.id AND v.decision='REJECT')
       OR r.payload IS DISTINCT FROM sas.resource_policy_payload(NEW.warn_at_pct,NEW.restrict_at_pct,NEW.critical_at_pct,NEW.max_measurement_age_minutes,
                                                                NEW.required_reviewer_count,NEW.supersedes_id)
       OR NEW.actor_id<>r.requested_by OR r.prior_policy_id IS DISTINCT FROM prev.id
       OR NEW.version_no<>coalesce(prev.version_no,0)+1 OR NEW.supersedes_id IS DISTINCT FROM prev.id
       OR NOT sas.isolation_usable(r.isolation_marker_id)
       OR NEW.effective_from<last_at OR NEW.effective_from>clock_timestamp() OR NEW.effective_from<coalesce(prev.effective_from,'-infinity')
       OR NOT sas.synthetic_platform_grant_current(NEW.platform_grant_id, NEW.actor_id, 'ConfigureResourcePolicy', NULL, NEW.effective_from) THEN
        RAISE EXCEPTION 'a resource policy version requires its own approved, independently reviewed request extending the newest version' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_reviewed_resource_policy() FROM PUBLIC;

CREATE TRIGGER a_stamp_marker BEFORE INSERT ON sas.resource_policy_request FOR EACH ROW EXECUTE FUNCTION sas.stamp_synthetic_row();
CREATE TRIGGER b_policy_request BEFORE INSERT ON sas.resource_policy_request FOR EACH ROW EXECUTE FUNCTION sas.require_resource_policy_request();
CREATE TRIGGER a_stamp_marker BEFORE INSERT ON sas.resource_policy_review FOR EACH ROW EXECUTE FUNCTION sas.stamp_synthetic_row();
CREATE TRIGGER b_policy_review BEFORE INSERT ON sas.resource_policy_review FOR EACH ROW EXECUTE FUNCTION sas.require_resource_policy_review();
CREATE TRIGGER a_stamp_marker BEFORE INSERT ON sas.resource_degradation_policy FOR EACH ROW EXECUTE FUNCTION sas.stamp_synthetic_row();
CREATE TRIGGER b_reviewed_policy BEFORE INSERT ON sas.resource_degradation_policy FOR EACH ROW EXECUTE FUNCTION sas.require_reviewed_resource_policy();

-- 3. Budget receipts (EvaluateResourceBudget): an immutable evaluation record, never a mode change.
CREATE TABLE sas.resource_budget (
    id uuid PRIMARY KEY,
    version bigint NOT NULL CHECK (version = 1),            -- immutable posted fact; a correction is a new evaluation
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    environment text NOT NULL CHECK (environment COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    provider text NOT NULL CHECK (provider COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    project_ref text NOT NULL CHECK (project_ref COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    measured_at timestamptz NOT NULL CHECK (isfinite(measured_at)),
    usage_metrics jsonb NOT NULL,
    resource_mode text NOT NULL CHECK (resource_mode IN ('NORMAL','WARN','RESTRICTED','CRITICAL','UNAVAILABLE')),   -- the RECOMMENDED mode
    evidence_hash char(64) NOT NULL CHECK (evidence_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    policy_id uuid NOT NULL REFERENCES sas.resource_degradation_policy(id) ON DELETE RESTRICT,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    platform_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    isolation_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    UNIQUE (environment, provider, project_ref, measured_at),
    CHECK (measured_at <= created_at)
);
CREATE INDEX resource_budget_policy ON sas.resource_budget (policy_id);
CREATE INDEX resource_budget_actor ON sas.resource_budget (actor_id);
CREATE INDEX resource_budget_grant ON sas.resource_budget (platform_grant_id);
CREATE INDEX resource_budget_marker ON sas.resource_budget (isolation_marker_id);

CREATE FUNCTION sas.resource_mode_rank(p_mode text) RETURNS integer LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT CASE p_mode WHEN 'NORMAL' THEN 0 WHEN 'WARN' THEN 1 WHEN 'RESTRICTED' THEN 2 WHEN 'CRITICAL' THEN 3 WHEN 'UNAVAILABLE' THEN 4 END
$$;
REVOKE ALL ON FUNCTION sas.resource_mode_rank(text) FROM PUBLIC;

-- NULL when the metrics are a valid measurement set for this instant, else the reason. Strict: only the contract keys; a measured metric carries
-- usage and quota; an UNKNOWN/STALE/NOT_APPLICABLE one carries neither (an unknown value can never be read as zero); unique metric keys;
-- window_start < window_end <= measured_at; every evidence_ref is usable synthetic measurement evidence of this database, of THIS project,
-- recorded no earlier than its metric's window end and no earlier than the freshness window before the measurement (old evidence cannot be
-- re-dated into a fresh receipt), and not in the future.
CREATE FUNCTION sas.resource_metrics_problem(p_metrics jsonb, p_environment text, p_provider text, p_project_ref text, p_measured_at timestamptz,
                                             p_max_age_minutes integer) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE m jsonb; ws timestamptz; we timestamptz; keys text[] := '{}';
BEGIN
    IF jsonb_typeof(p_metrics) IS DISTINCT FROM 'array' OR jsonb_array_length(p_metrics) NOT BETWEEN 1 AND 1000 THEN RETURN 'metrics_shape'; END IF;
    FOR m IN SELECT value FROM jsonb_array_elements(p_metrics) LOOP
        IF jsonb_typeof(m) IS DISTINCT FROM 'object'
           OR m - ARRAY['metric_key','usage','quota','unit','window_start','window_end','evidence_ref','measurement_status'] <> '{}'::jsonb
           OR NOT (m ?& ARRAY['metric_key','measurement_status','unit','window_start','window_end','evidence_ref'])
           OR EXISTS (SELECT FROM jsonb_each(m) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
           OR (m->>'metric_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR (m->>'unit') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (m->>'measurement_status') NOT IN ('MEASURED','UNKNOWN','STALE','NOT_APPLICABLE')
           OR (m->>'evidence_ref') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN 'metric_shape'; END IF;
        IF (m->>'measurement_status')='MEASURED' THEN
            IF NOT (m ?& ARRAY['usage','quota']) OR (m->>'usage') COLLATE "C" !~ '^(0|[1-9][0-9]{0,23})(\.[0-9]{1,12})?$'
               OR (m->>'quota') COLLATE "C" !~ '^(0|[1-9][0-9]{0,23})(\.[0-9]{1,12})?$' THEN RETURN 'measured_value'; END IF;
        ELSIF m ? 'usage' OR m ? 'quota' THEN RETURN 'unknown_is_not_zero';
        END IF;
        IF (m->>'metric_key') = ANY(keys) THEN RETURN 'duplicate_metric'; END IF;
        keys := keys || (m->>'metric_key');
        BEGIN ws := (m->>'window_start')::timestamptz; we := (m->>'window_end')::timestamptz;
        EXCEPTION WHEN OTHERS THEN RETURN 'window'; END;
        IF NOT isfinite(ws) OR NOT isfinite(we) OR ws >= we OR we > p_measured_at THEN RETURN 'window'; END IF;
        IF NOT EXISTS (SELECT FROM sas.resource_measurement_evidence e WHERE e.id=(m->>'evidence_ref')::uuid
                         AND sas.isolation_usable(e.isolation_marker_id) AND e.recorded_at <= clock_timestamp()
                         AND (e.environment, e.provider, e.project_ref) = (p_environment, p_provider, p_project_ref)) THEN RETURN 'evidence'; END IF;
        IF p_max_age_minutes IS NULL OR NOT EXISTS (SELECT FROM sas.resource_measurement_evidence e WHERE e.id=(m->>'evidence_ref')::uuid
                         AND e.recorded_at >= we AND e.recorded_at >= p_measured_at - make_interval(mins => p_max_age_minutes)) THEN
            RETURN 'evidence_time'; END IF;
    END LOOP;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION sas.resource_metrics_problem(jsonb,text,text,text,timestamptz,integer) FROM PUBLIC;

-- Normalized metrics: ordered by metric_key (the payload and evidence hashes are independent of the caller's order).
CREATE FUNCTION sas.resource_metrics_normal(p_metrics jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce(jsonb_agg(e.value ORDER BY e.value->>'metric_key' COLLATE "C"), '[]'::jsonb) FROM jsonb_array_elements(p_metrics) e
$$;
REVOKE ALL ON FUNCTION sas.resource_metrics_normal(jsonb) FROM PUBLIC;

-- The recommended mode under one policy version: the most severe metric. UNKNOWN/STALE -> UNAVAILABLE (never zero); usage >= quota ->
-- UNAVAILABLE (hard quota); otherwise the percentage of the actual quota against the configured thresholds; NOT_APPLICABLE adds nothing;
-- a set with no MEASURED metric at all -> UNAVAILABLE (nothing was measured, so nothing is known to be safe).
CREATE FUNCTION sas.resource_recommended_mode(p_metrics jsonb, p_policy sas.resource_degradation_policy) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT CASE WHEN p_policy.id IS NULL THEN NULL
                WHEN NOT EXISTS (SELECT FROM jsonb_array_elements(p_metrics) m WHERE m->>'measurement_status'='MEASURED') THEN 'UNAVAILABLE'
                ELSE CASE max(r) WHEN 0 THEN 'NORMAL' WHEN 1 THEN 'WARN' WHEN 2 THEN 'RESTRICTED' WHEN 3 THEN 'CRITICAL' WHEN 4 THEN 'UNAVAILABLE' END END
      FROM (SELECT CASE
                WHEN p_policy.id IS NULL THEN NULL
                WHEN m->>'measurement_status' IN ('UNKNOWN','STALE') THEN 4
                WHEN m->>'measurement_status' = 'NOT_APPLICABLE' THEN 0
                WHEN (m->>'usage')::numeric >= (m->>'quota')::numeric THEN 4
                WHEN (m->>'usage')::numeric * 100 >= (m->>'quota')::numeric * p_policy.critical_at_pct THEN 3
                WHEN (m->>'usage')::numeric * 100 >= (m->>'quota')::numeric * p_policy.restrict_at_pct THEN 2
                WHEN (m->>'usage')::numeric * 100 >= (m->>'quota')::numeric * p_policy.warn_at_pct THEN 1
                ELSE 0 END AS r
              FROM jsonb_array_elements(p_metrics) m) x
$$;
REVOKE ALL ON FUNCTION sas.resource_recommended_mode(jsonb,sas.resource_degradation_policy) FROM PUBLIC;

-- The evidence hash: the project identity, the instant and every metric with the exact bytes digest of its evidence.
CREATE FUNCTION sas.resource_evidence_hash(p_environment text, p_provider text, p_project_ref text, p_measured_at timestamptz, p_metrics jsonb) RETURNS char(64)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT encode(sha256(convert_to(jsonb_build_object('environment',p_environment,'provider',p_provider,'project_ref',p_project_ref,
        'measured_at',trunc(extract(epoch FROM p_measured_at)*1000000)::text,
        'metrics',(SELECT coalesce(jsonb_agg(m || jsonb_build_object('evidence_hash',(SELECT e.content_hash::text FROM sas.resource_measurement_evidence e WHERE e.id=(m->>'evidence_ref')::uuid))
                                    ORDER BY m->>'metric_key' COLLATE "C"),'[]'::jsonb) FROM jsonb_array_elements(p_metrics) m))::text,'UTF8')),'hex')::char(64)
$$;
REVOKE ALL ON FUNCTION sas.resource_evidence_hash(text,text,text,timestamptz,jsonb) FROM PUBLIC;

-- Every writer: valid fresh measurements, the policy in force, the derived recommendation and evidence hash, current EvaluateResourceBudget authority.
CREATE FUNCTION sas.require_resource_budget() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE rp sas.resource_degradation_policy := sas.resource_policy_at(NEW.created_at);
BEGIN
    IF rp.id IS NULL OR NEW.policy_id IS DISTINCT FROM rp.id
       OR sas.resource_metrics_problem(NEW.usage_metrics, NEW.environment, NEW.provider, NEW.project_ref, NEW.measured_at, rp.max_measurement_age_minutes) IS NOT NULL
       OR NEW.usage_metrics IS DISTINCT FROM sas.resource_metrics_normal(NEW.usage_metrics)
       OR NEW.resource_mode IS DISTINCT FROM sas.resource_recommended_mode(NEW.usage_metrics, rp)
       OR NEW.evidence_hash IS DISTINCT FROM sas.resource_evidence_hash(NEW.environment,NEW.provider,NEW.project_ref,NEW.measured_at,NEW.usage_metrics)
       OR NEW.measured_at < NEW.created_at - make_interval(mins => rp.max_measurement_age_minutes)
       OR NEW.created_at > clock_timestamp() OR NEW.created_at < clock_timestamp() - interval '5 seconds'
       OR NOT sas.synthetic_platform_grant_current(NEW.platform_grant_id, NEW.actor_id, 'EvaluateResourceBudget', NULL, NEW.created_at) THEN
        RAISE EXCEPTION 'a budget receipt needs valid fresh measurements, the policy in force, the derived recommendation and current platform authority' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_resource_budget() FROM PUBLIC;
CREATE TRIGGER a_stamp_marker BEFORE INSERT ON sas.resource_budget FOR EACH ROW EXECUTE FUNCTION sas.stamp_synthetic_row();
CREATE TRIGGER b_budget BEFORE INSERT ON sas.resource_budget FOR EACH ROW EXECUTE FUNCTION sas.require_resource_budget();

-- 4. Resource mode history (SetResourceMode): append-only, one contiguous version chain per project.
CREATE TABLE sas.resource_mode_history (
    id uuid PRIMARY KEY,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    budget_receipt_id uuid NOT NULL REFERENCES sas.resource_budget(id) ON DELETE RESTRICT,
    resource_mode text NOT NULL CHECK (resource_mode IN ('NORMAL','WARN','RESTRICTED','CRITICAL','UNAVAILABLE')),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000),
    environment text NOT NULL,
    provider text NOT NULL,
    project_ref text NOT NULL,
    previous_id uuid UNIQUE REFERENCES sas.resource_mode_history(id) ON DELETE RESTRICT,
    policy_id uuid NOT NULL REFERENCES sas.resource_degradation_policy(id) ON DELETE RESTRICT,
    platform_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    isolation_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    UNIQUE (environment, provider, project_ref, version),
    CHECK ((version = 1) = (previous_id IS NULL))
);
CREATE INDEX resource_mode_receipt ON sas.resource_mode_history (budget_receipt_id);
CREATE INDEX resource_mode_policy ON sas.resource_mode_history (policy_id);
CREATE INDEX resource_mode_actor ON sas.resource_mode_history (actor_id);
CREATE INDEX resource_mode_grant ON sas.resource_mode_history (platform_grant_id);
CREATE INDEX resource_mode_marker ON sas.resource_mode_history (isolation_marker_id);

-- The mode recorded for a project at an instant (newest usable version created by then); none = no explicit budget.
CREATE FUNCTION sas.resource_mode_in_force(p_environment text, p_provider text, p_project_ref text, p_at timestamptz) RETURNS sas.resource_mode_history
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT h FROM sas.resource_mode_history h WHERE h.environment=p_environment AND h.provider=p_provider AND h.project_ref=p_project_ref
       AND h.created_at<=p_at AND sas.isolation_usable(h.isolation_marker_id) ORDER BY h.version DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION sas.resource_mode_in_force(text,text,text,timestamptz) FROM PUBLIC;

-- The project's newest usable receipt (by measurement instant) evaluated by an instant; none = never evaluated.
CREATE FUNCTION sas.resource_newest_receipt(p_environment text, p_provider text, p_project_ref text, p_at timestamptz) RETURNS sas.resource_budget
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT b FROM sas.resource_budget b WHERE b.environment=p_environment AND b.provider=p_provider AND b.project_ref=p_project_ref
       AND b.created_at<=p_at AND sas.isolation_usable(b.isolation_marker_id) ORDER BY b.measured_at DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION sas.resource_newest_receipt(text,text,text,timestamptz) FROM PUBLIC;

-- Every writer: the NEWEST usable receipt of the project (no cherry-picking an older favourable one), the next version after exactly the newest
-- one, a mode never below that receipt's recommendation, the same mode only re-affirmed on a newer receipt, evidence never older than the mode
-- it replaces, the receipt fresh under the policy in force, current SetResourceMode authority.
CREATE FUNCTION sas.require_resource_mode() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE b sas.resource_budget; prev sas.resource_mode_history; pb sas.resource_budget; rp sas.resource_degradation_policy := sas.resource_policy_at(NEW.created_at);
        nb sas.resource_budget;
BEGIN
    SELECT * INTO b FROM sas.resource_budget x WHERE x.id=NEW.budget_receipt_id;
    nb := sas.resource_newest_receipt(NEW.environment, NEW.provider, NEW.project_ref, NEW.created_at);
    SELECT * INTO prev FROM sas.resource_mode_history h WHERE h.environment=NEW.environment AND h.provider=NEW.provider AND h.project_ref=NEW.project_ref
     ORDER BY h.version DESC LIMIT 1;
    SELECT * INTO pb FROM sas.resource_budget x WHERE x.id=prev.budget_receipt_id;
    IF b.id IS NULL OR NOT sas.isolation_usable(b.isolation_marker_id) OR rp.id IS NULL OR NEW.policy_id IS DISTINCT FROM rp.id
       OR (NEW.environment, NEW.provider, NEW.project_ref) IS DISTINCT FROM (b.environment, b.provider, b.project_ref)
       OR NEW.version <> coalesce(prev.version,0)+1 OR NEW.previous_id IS DISTINCT FROM prev.id
       OR sas.resource_mode_rank(NEW.resource_mode) < sas.resource_mode_rank(b.resource_mode)
       OR nb.id IS DISTINCT FROM b.id
       OR (NEW.resource_mode = prev.resource_mode AND b.measured_at <= pb.measured_at)
       OR (pb.id IS NOT NULL AND b.measured_at < pb.measured_at)
       OR b.measured_at < NEW.created_at - make_interval(mins => rp.max_measurement_age_minutes)
       OR NEW.created_at < b.created_at OR NEW.created_at > clock_timestamp() OR NEW.created_at < clock_timestamp() - interval '5 seconds'
       OR NOT sas.synthetic_platform_grant_current(NEW.platform_grant_id, NEW.actor_id, 'SetResourceMode', NULL, NEW.created_at) THEN
        RAISE EXCEPTION 'a resource mode needs the newest fresh usable receipt of the project, the next version, a mode never below the evidence and current platform authority'
            USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_resource_mode() FROM PUBLIC;
CREATE TRIGGER a_stamp_marker BEFORE INSERT ON sas.resource_mode_history FOR EACH ROW EXECUTE FUNCTION sas.stamp_synthetic_row();
CREATE TRIGGER b_resource_mode BEFORE INSERT ON sas.resource_mode_history FOR EACH ROW EXECUTE FUNCTION sas.require_resource_mode();

-- 5. Effect table and the enforcement read (fail closed: unknown class, no mode or stale evidence never admits optional work).
CREATE FUNCTION sas.resource_mode_effect(p_mode text, p_work_class text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT CASE
        WHEN p_work_class = 'EXPORT' THEN 'ADMIT'
        WHEN p_work_class = 'MANDATORY' THEN CASE p_mode WHEN 'UNAVAILABLE' THEN 'HELD' WHEN 'CRITICAL' THEN 'WARN' ELSE 'ADMIT' END
        WHEN p_work_class = 'OPTIONAL' THEN CASE p_mode WHEN 'NORMAL' THEN 'ADMIT' WHEN 'WARN' THEN 'WARN' ELSE 'HELD' END
        ELSE 'HELD' END
$$;
REVOKE ALL ON FUNCTION sas.resource_mode_effect(text,text) FROM PUBLIC;

-- Enforcement read. EXPORT: always ADMIT. MANDATORY: judged only on the evidence: the recommendation of the project's newest receipt (the
-- last known one when it is stale); none = ADMIT (no explicit budget). OPTIONAL: no mode, no policy or no fresh receipt at least as new as
-- the mode's receipt = HELD; otherwise the most severe of the recorded mode and every such fresh receipt's recommendation (newer evidence
-- takes effect at once). Unknown work class or instant = HELD.
CREATE FUNCTION sas.resource_admission(p_environment text, p_provider text, p_project_ref text, p_work_class text, p_at timestamptz) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE h sas.resource_mode_history; hb sas.resource_budget; nb sas.resource_budget; rp sas.resource_degradation_policy; lvl integer;
BEGIN
    IF p_work_class IS NULL OR p_work_class NOT IN ('OPTIONAL','MANDATORY','EXPORT') OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN 'HELD'; END IF;
    IF p_work_class = 'EXPORT' THEN RETURN 'ADMIT'; END IF;
    IF p_work_class = 'MANDATORY' THEN
        nb := sas.resource_newest_receipt(p_environment, p_provider, p_project_ref, p_at);
        RETURN CASE WHEN nb.id IS NULL THEN 'ADMIT' ELSE sas.resource_mode_effect(nb.resource_mode, 'MANDATORY') END;
    END IF;
    h := sas.resource_mode_in_force(p_environment, p_provider, p_project_ref, p_at);
    rp := sas.resource_policy_at(p_at);
    IF h.id IS NULL OR rp.id IS NULL THEN RETURN 'HELD'; END IF;
    SELECT * INTO hb FROM sas.resource_budget x WHERE x.id=h.budget_receipt_id;
    SELECT max(sas.resource_mode_rank(b.resource_mode)) INTO lvl FROM sas.resource_budget b
     WHERE b.environment=p_environment AND b.provider=p_provider AND b.project_ref=p_project_ref AND b.created_at<=p_at
       AND sas.isolation_usable(b.isolation_marker_id) AND b.measured_at >= hb.measured_at
       AND b.measured_at >= p_at - make_interval(mins => rp.max_measurement_age_minutes);
    IF hb.id IS NULL OR lvl IS NULL THEN RETURN 'HELD'; END IF;
    lvl := GREATEST(lvl, sas.resource_mode_rank(h.resource_mode));
    RETURN sas.resource_mode_effect(CASE lvl WHEN 0 THEN 'NORMAL' WHEN 1 THEN 'WARN' WHEN 2 THEN 'RESTRICTED' WHEN 3 THEN 'CRITICAL' ELSE 'UNAVAILABLE' END, 'OPTIONAL');
END $$;
REVOKE ALL ON FUNCTION sas.resource_admission(text,text,text,text,timestamptz) FROM PUBLIC;

-- 6. History is never rewritten or deleted.
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['sas.resource_measurement_evidence','sas.resource_policy_request','sas.resource_policy_review','sas.resource_degradation_policy',
                             'sas.resource_budget','sas.resource_mode_history'] LOOP
        EXECUTE format('CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        -- the restricted definer sees a row only under its own live marker (a restored copy shows nothing)
        EXECUTE format('GRANT SELECT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (sas.isolation_usable(isolation_marker_id))', t);
        IF t <> 'sas.resource_measurement_evidence' THEN   -- measurement evidence: database owner (fixture) only
            EXECUTE format('GRANT INSERT ON %s TO c10_definer', t);
            EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (true)', t);
        END IF;
    END LOOP;
END $$;

-- 7. Writers and readers (platform branch only; verified subject first; READ COMMITTED; database clock).
-- Lock order: the platform resource-policy lock (exclusive for a policy change, shared for evaluations and mode changes) before any other lock.
-- Then: evaluation = budget key, project evaluation lock; mode change = project evaluation lock, project mode lock, mode key. Only the
-- project evaluation lock is shared by both, and neither waits on it while holding a lock the other takes after it (no cycle).

-- ConfigureResourcePolicy request.
CREATE FUNCTION api.request_resource_policy(p_subject text, p_warn_at_pct integer, p_restrict_at_pct integer, p_critical_at_pct integer,
    p_max_measurement_age_minutes integer, p_required_reviewer_count integer, p_valid_until timestamptz, p_idempotency_key text)
RETURNS TABLE (request_id uuid, required_reviewer_count integer, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; cur sas.resource_degradation_policy; payload jsonb; h char(64); prior sas.resource_policy_request; rid uuid := gen_random_uuid(); at timestamptz; q integer;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'ConfigureResourcePolicy', NULL);
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.resource_policy', 0));
    at := clock_timestamp();
    cur := sas.resource_policy_newest();
    SELECT * INTO prior FROM sas.resource_policy_request r WHERE r.idempotency_key=p_idempotency_key;
    payload := sas.resource_policy_payload(p_warn_at_pct,p_restrict_at_pct,p_critical_at_pct,p_max_measurement_age_minutes,p_required_reviewer_count,
                                           CASE WHEN prior.id IS NOT NULL THEN prior.prior_policy_id ELSE cur.id END);
    h := api._payload_hash(jsonb_build_object('action','ConfigureResourcePolicy','payload',payload,'valid_until',api._instant(p_valid_until)));
    IF prior.id IS NOT NULL THEN
        IF prior.requested_by <> a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, prior.required_reviewer_count, true; RETURN;
    END IF;
    IF p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RAISE EXCEPTION 'idempotency_key_required' USING ERRCODE='23514'; END IF;
    IF p_warn_at_pct IS NULL OR p_restrict_at_pct IS NULL OR p_critical_at_pct IS NULL OR p_max_measurement_age_minutes IS NULL OR p_required_reviewer_count IS NULL
       OR NOT (p_warn_at_pct BETWEEN 1 AND 99 AND p_warn_at_pct < p_restrict_at_pct AND p_restrict_at_pct < p_critical_at_pct AND p_critical_at_pct <= 99)
       OR p_max_measurement_age_minutes NOT BETWEEN 1 AND 10080 OR p_required_reviewer_count NOT BETWEEN 1 AND 20 THEN
        RAISE EXCEPTION 'resource_policy_invalid' USING ERRCODE='23514'; END IF;
    IF p_valid_until IS NULL OR NOT isfinite(p_valid_until) OR p_valid_until <= at OR p_valid_until > at + interval '30 days' THEN
        RAISE EXCEPTION 'resource_policy_request_window_invalid' USING ERRCODE='23514'; END IF;
    IF cur.id IS NOT NULL AND (cur.warn_at_pct, cur.restrict_at_pct, cur.critical_at_pct, cur.max_measurement_age_minutes, cur.required_reviewer_count)
                              = (p_warn_at_pct, p_restrict_at_pct, p_critical_at_pct, p_max_measurement_age_minutes, p_required_reviewer_count) THEN
        RAISE EXCEPTION 'resource_policy_unchanged' USING ERRCODE='23514'; END IF;
    -- Quorum floor (M041 rule): a change is approved by at least the count in force; the first version by its own count.
    q := GREATEST(p_required_reviewer_count, coalesce(cur.required_reviewer_count, 0));
    INSERT INTO sas.resource_policy_request (id,payload,payload_hash,prior_policy_id,required_reviewer_count,requested_by,platform_grant_id,isolation_marker_id,created_at,valid_until,idempotency_key)
      VALUES (rid,payload,h,cur.id,q,a.actor_id,a.grant_id,a.marker_id,at,p_valid_until,p_idempotency_key);
    RETURN QUERY SELECT rid, q, false;
END $$;

-- Independent platform review of one request (ReviewAction at platform scope). One decision per reviewer; a REJECT closes the request.
CREATE FUNCTION api.review_resource_policy(p_subject text, p_request uuid, p_decision text, p_reason text)
RETURNS TABLE (review_id uuid, approvals integer, required_reviewer_count integer, request_state text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; r sas.resource_policy_request; vid uuid := gen_random_uuid(); at timestamptz; rs text := normalize(p_reason, NFC); n integer;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'ReviewAction', NULL);
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.resource_policy', 0));
    at := clock_timestamp();
    SELECT * INTO r FROM sas.resource_policy_request x WHERE x.id=p_request;
    IF r.id IS NULL THEN RAISE EXCEPTION 'review_request_unknown' USING ERRCODE='23514'; END IF;
    IF r.requested_by = a.actor_id THEN RAISE EXCEPTION 'review_by_requester' USING ERRCODE='23514'; END IF;
    IF p_decision IS NULL OR p_decision NOT IN ('APPROVE','REJECT') OR rs IS NULL OR char_length(rs) NOT BETWEEN 1 AND 4000 THEN
        RAISE EXCEPTION 'review_decision_invalid' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM sas.resource_policy_review v WHERE v.request_id=r.id AND v.reviewer_id=a.actor_id) THEN
        RAISE EXCEPTION 'review_already_recorded' USING ERRCODE='23505'; END IF;
    IF at >= r.valid_until OR EXISTS (SELECT FROM sas.resource_degradation_policy p WHERE p.request_id=r.id)
       OR EXISTS (SELECT FROM sas.resource_policy_review v WHERE v.request_id=r.id AND v.decision='REJECT') THEN
        RAISE EXCEPTION 'review_request_closed' USING ERRCODE='23514'; END IF;
    INSERT INTO sas.resource_policy_review (id,request_id,reviewer_id,platform_grant_id,decision,reason,isolation_marker_id,reviewed_at)
      VALUES (vid,r.id,a.actor_id,a.grant_id,p_decision,rs,a.marker_id,at);
    SELECT count(*) INTO n FROM sas.resource_policy_review v WHERE v.request_id=r.id AND v.decision='APPROVE';
    RETURN QUERY SELECT vid, n, r.required_reviewer_count,
        CASE WHEN p_decision='REJECT' THEN 'REJECTED' WHEN n >= r.required_reviewer_count THEN 'APPROVED' ELSE 'PENDING' END;
END $$;

-- Apply: the requester, with current authority, once, after the quorum approved and nobody rejected, before the review window closes, while
-- the prior version is still the newest.
CREATE FUNCTION api.apply_resource_policy(p_subject text, p_request uuid)
RETURNS TABLE (policy_id uuid, version_no integer, effective_from timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; r sas.resource_policy_request; cur sas.resource_degradation_policy; pid uuid := gen_random_uuid(); at timestamptz; n integer;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'ConfigureResourcePolicy', NULL);
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.resource_policy', 0));
    at := clock_timestamp();
    SELECT * INTO r FROM sas.resource_policy_request x WHERE x.id=p_request;
    IF r.id IS NULL THEN RAISE EXCEPTION 'review_request_unknown' USING ERRCODE='23514'; END IF;
    IF r.requested_by <> a.actor_id THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF EXISTS (SELECT FROM sas.resource_degradation_policy p WHERE p.request_id=r.id) THEN RAISE EXCEPTION 'resource_policy_request_used' USING ERRCODE='23514'; END IF;
    SELECT count(*) INTO n FROM sas.resource_policy_review v WHERE v.request_id=r.id AND v.decision='APPROVE';
    IF n < r.required_reviewer_count OR EXISTS (SELECT FROM sas.resource_policy_review v WHERE v.request_id=r.id AND v.decision='REJECT') THEN
        RAISE EXCEPTION 'resource_policy_not_approved' USING ERRCODE='23514'; END IF;
    cur := sas.resource_policy_newest();
    IF r.prior_policy_id IS DISTINCT FROM cur.id THEN RAISE EXCEPTION 'resource_policy_stale' USING ERRCODE='23514'; END IF;
    -- an approval is not a standing licence: applied only while the review window the reviewers approved is open
    IF at >= r.valid_until THEN RAISE EXCEPTION 'resource_policy_review_window_closed' USING ERRCODE='23514'; END IF;
    INSERT INTO sas.resource_degradation_policy (id,version_no,warn_at_pct,restrict_at_pct,critical_at_pct,max_measurement_age_minutes,required_reviewer_count,
                                                 supersedes_id,request_id,actor_id,platform_grant_id,isolation_marker_id,effective_from)
      VALUES (pid,coalesce(cur.version_no,0)+1,(r.payload->>'warn_at_pct')::int,(r.payload->>'restrict_at_pct')::int,(r.payload->>'critical_at_pct')::int,
              (r.payload->>'max_measurement_age_minutes')::int,(r.payload->>'required_reviewer_count')::int,cur.id,r.id,a.actor_id,a.grant_id,a.marker_id,at);
    RETURN QUERY SELECT pid, coalesce(cur.version_no,0)+1, at;
END $$;

-- Read: the policy versions (newest last) and the requests not yet applied, for a holder of any platform resource capability.
CREATE FUNCTION api.resource_policy(p_subject text)
RETURNS TABLE (kind text, id uuid, version_no integer, warn_at_pct integer, restrict_at_pct integer, critical_at_pct integer,
               max_measurement_age_minutes integer, required_reviewer_count integer, state text, at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ok boolean := false; c text;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    FOREACH c IN ARRAY ARRAY['ConfigureResourcePolicy','ReviewAction','EvaluateResourceBudget','SetResourceMode'] LOOP
        BEGIN PERFORM api._synthetic_platform_actor(p_subject, c, NULL); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    RETURN QUERY
      SELECT 'POLICY'::text, p.id, p.version_no, p.warn_at_pct, p.restrict_at_pct, p.critical_at_pct, p.max_measurement_age_minutes, p.required_reviewer_count,
             'EFFECTIVE'::text, p.effective_from
        FROM sas.resource_degradation_policy p
      UNION ALL
      SELECT 'REQUEST'::text, r.id, NULL::integer, (r.payload->>'warn_at_pct')::int, (r.payload->>'restrict_at_pct')::int, (r.payload->>'critical_at_pct')::int,
             (r.payload->>'max_measurement_age_minutes')::int, r.required_reviewer_count,
             CASE WHEN EXISTS (SELECT FROM sas.resource_policy_review v WHERE v.request_id=r.id AND v.decision='REJECT') THEN 'REJECTED'
                  WHEN r.valid_until <= clock_timestamp() THEN 'EXPIRED'        -- an expired request can no longer be reviewed or applied
                  WHEN (SELECT count(*) FROM sas.resource_policy_review v WHERE v.request_id=r.id AND v.decision='APPROVE') >= r.required_reviewer_count THEN 'APPROVED'
                  ELSE 'PENDING' END, r.created_at
        FROM sas.resource_policy_request r WHERE NOT EXISTS (SELECT FROM sas.resource_degradation_policy p WHERE p.request_id=r.id)
      ORDER BY 1 DESC, 3, 10;
END $$;

-- EvaluateResourceBudget: record the measurements and the recommended mode; never changes the mode.
CREATE FUNCTION api.evaluate_resource_budget(p_subject text, p_environment text, p_provider text, p_project_ref text, p_measured_at timestamptz,
                                             p_usage_metrics jsonb, p_idempotency_key text)
RETURNS TABLE (budget_receipt_id uuid, resource_mode text, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; rp sas.resource_degradation_policy; mx jsonb; h char(64); prior sas.resource_budget; bid uuid := gen_random_uuid(); at timestamptz; why text; rec text;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'EvaluateResourceBudget', NULL);
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('sas.resource_policy', 0));
    mx := CASE WHEN jsonb_typeof(p_usage_metrics)='array' THEN sas.resource_metrics_normal(p_usage_metrics) ELSE p_usage_metrics END;
    h := api._payload_hash(jsonb_build_object('action','EvaluateResourceBudget','environment',p_environment,'provider',p_provider,'project_ref',p_project_ref,
                                              'measured_at',api._instant(p_measured_at),'usage_metrics',mx));
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.resource_budget_key:'||coalesce(p_idempotency_key,''), 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.resource_budget_project:'||jsonb_build_array(p_environment,p_provider,p_project_ref)::text, 0));
    at := clock_timestamp();
    SELECT * INTO prior FROM sas.resource_budget b WHERE b.idempotency_key=p_idempotency_key
        OR (b.environment=p_environment AND b.provider=p_provider AND b.project_ref=p_project_ref AND b.measured_at=p_measured_at)
     ORDER BY (b.idempotency_key=p_idempotency_key) DESC LIMIT 1;
    IF prior.id IS NOT NULL THEN
        -- same key: the recorded outcome for the same actor and payload, else a conflict; same source identity (project + instant) under
        -- another key: that measurement is already evaluated (one receipt per project and instant)
        IF prior.idempotency_key IS DISTINCT FROM p_idempotency_key THEN
            RAISE EXCEPTION 'resource_measurement_already_evaluated' USING ERRCODE='23505'; END IF;
        IF prior.actor_id <> a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, prior.resource_mode, true; RETURN;
    END IF;
    IF p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RAISE EXCEPTION 'idempotency_key_required' USING ERRCODE='23514'; END IF;
    IF p_environment IS NULL OR p_environment COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR p_provider IS NULL OR p_provider COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_project_ref IS NULL OR p_project_ref COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RAISE EXCEPTION 'resource_project_invalid' USING ERRCODE='23514'; END IF;
    rp := sas.resource_policy_at(at);
    IF rp.id IS NULL THEN RAISE EXCEPTION 'resource_policy_not_configured' USING ERRCODE='23514'; END IF;
    IF p_measured_at IS NULL OR NOT isfinite(p_measured_at) OR p_measured_at > at THEN RAISE EXCEPTION 'resource_measured_at_invalid' USING ERRCODE='23514'; END IF;
    IF p_measured_at < at - make_interval(mins => rp.max_measurement_age_minutes) THEN RAISE EXCEPTION 'resource_measurement_not_fresh' USING ERRCODE='23514'; END IF;
    why := sas.resource_metrics_problem(mx, p_environment, p_provider, p_project_ref, p_measured_at, rp.max_measurement_age_minutes);
    IF why IS NOT NULL THEN RAISE EXCEPTION 'resource_metrics_invalid: %', why USING ERRCODE='23514'; END IF;
    rec := sas.resource_recommended_mode(mx, rp);
    INSERT INTO sas.resource_budget (id,version,created_at,environment,provider,project_ref,measured_at,usage_metrics,resource_mode,evidence_hash,policy_id,actor_id,
                                     platform_grant_id,isolation_marker_id,idempotency_key,payload_hash)
      VALUES (bid,1,at,p_environment,p_provider,p_project_ref,p_measured_at,mx,rec,sas.resource_evidence_hash(p_environment,p_provider,p_project_ref,p_measured_at,mx),
              rp.id,a.actor_id,a.grant_id,a.marker_id,p_idempotency_key,h);
    RETURN QUERY SELECT bid, rec, false;
END $$;

-- SetResourceMode: append the next mode of the receipt's project. The expected version is mandatory (0 = no mode recorded yet).
CREATE FUNCTION api.set_resource_mode(p_subject text, p_budget_receipt uuid, p_resource_mode text, p_reason text, p_expected_version integer, p_idempotency_key text)
RETURNS TABLE (resource_mode text, version integer, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; b sas.resource_budget; prev sas.resource_mode_history; pb sas.resource_budget; rp sas.resource_degradation_policy; prior sas.resource_mode_history;
        h char(64); rs text := normalize(p_reason, NFC); hid uuid := gen_random_uuid(); at timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'SetResourceMode', NULL);
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('sas.resource_policy', 0));
    h := api._payload_hash(jsonb_build_object('action','SetResourceMode','budget_receipt_id',p_budget_receipt,'resource_mode',p_resource_mode,'reason',rs,
                                              'expected_version',p_expected_version));
    SELECT * INTO b FROM sas.resource_budget x WHERE x.id=p_budget_receipt;
    IF b.id IS NULL THEN RAISE EXCEPTION 'resource_budget_receipt_unknown' USING ERRCODE='23503'; END IF;
    -- The project's evaluation lock first (the same lock and order as api.evaluate_resource_budget: policy, then project): an evaluation of
    -- this project in flight is committed (or rolled back) before the newest-receipt floor below is judged, so the floor is never
    -- check-then-act against an uncommitted newer receipt. Then the mode lock and the key lock (evaluations never take them).
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.resource_budget_project:'||jsonb_build_array(b.environment,b.provider,b.project_ref)::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.resource_mode_project:'||jsonb_build_array(b.environment,b.provider,b.project_ref)::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.resource_mode_key:'||coalesce(p_idempotency_key,''), 0));
    at := clock_timestamp();
    SELECT * INTO prior FROM sas.resource_mode_history x WHERE x.idempotency_key=p_idempotency_key;
    IF prior.id IS NOT NULL THEN
        IF prior.actor_id <> a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.resource_mode, prior.version::integer, true; RETURN;
    END IF;
    IF p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RAISE EXCEPTION 'idempotency_key_required' USING ERRCODE='23514'; END IF;
    IF p_resource_mode IS NULL OR sas.resource_mode_rank(p_resource_mode) IS NULL THEN RAISE EXCEPTION 'resource_mode_invalid' USING ERRCODE='23514'; END IF;
    IF rs IS NULL OR char_length(rs) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'resource_mode_reason_required' USING ERRCODE='23514'; END IF;
    SELECT * INTO prev FROM sas.resource_mode_history x WHERE x.environment=b.environment AND x.provider=b.provider AND x.project_ref=b.project_ref
     ORDER BY x.version DESC LIMIT 1;
    -- A stale or missing version is a business conflict (23514), not a serialization failure a driver would retry.
    IF p_expected_version IS NULL THEN RAISE EXCEPTION 'resource_mode_expected_version_required' USING ERRCODE='23514'; END IF;
    IF p_expected_version <> coalesce(prev.version,0) THEN RAISE EXCEPTION 'resource_mode_version_conflict' USING ERRCODE='23514'; END IF;
    SELECT * INTO pb FROM sas.resource_budget x WHERE x.id=prev.budget_receipt_id;
    -- the same mode is re-affirmed only on newer evidence (a refresh); otherwise it is not a change
    IF p_resource_mode = prev.resource_mode AND b.measured_at <= pb.measured_at THEN RAISE EXCEPTION 'resource_mode_unchanged' USING ERRCODE='23514'; END IF;
    -- Floors: only the project's NEWEST receipt (no older, more favourable one); never below what it recommends; never resting on older
    -- evidence than the mode it replaces; fresh under the policy in force.
    IF pb.id IS NOT NULL AND b.measured_at < pb.measured_at THEN RAISE EXCEPTION 'resource_receipt_older_than_mode' USING ERRCODE='23514'; END IF;
    IF (sas.resource_newest_receipt(b.environment, b.provider, b.project_ref, at)).id IS DISTINCT FROM b.id THEN
        RAISE EXCEPTION 'resource_receipt_not_newest' USING ERRCODE='23514'; END IF;
    IF sas.resource_mode_rank(p_resource_mode) < sas.resource_mode_rank(b.resource_mode) THEN RAISE EXCEPTION 'resource_mode_below_evidence' USING ERRCODE='23514'; END IF;
    rp := sas.resource_policy_at(at);
    IF rp.id IS NULL OR b.measured_at < at - make_interval(mins => rp.max_measurement_age_minutes) THEN RAISE EXCEPTION 'resource_receipt_not_fresh' USING ERRCODE='23514'; END IF;
    INSERT INTO sas.resource_mode_history (id,version,created_at,budget_receipt_id,resource_mode,actor_id,reason,environment,provider,project_ref,previous_id,policy_id,
                                           platform_grant_id,isolation_marker_id,idempotency_key,payload_hash)
      VALUES (hid,coalesce(prev.version,0)+1,at,b.id,p_resource_mode,a.actor_id,rs,b.environment,b.provider,b.project_ref,prev.id,rp.id,a.grant_id,a.marker_id,p_idempotency_key,h);
    RETURN QUERY SELECT p_resource_mode, (coalesce(prev.version,0)+1)::integer, false;
END $$;

-- Read: the project's recorded mode (with its receipt's recommendation), the newest receipt (whose freshness decides `stale`) and what the
-- project admits now (platform resource authority only).
CREATE FUNCTION api.resource_mode_status(p_subject text, p_environment text, p_provider text, p_project_ref text)
RETURNS TABLE (resource_mode text, version integer, budget_receipt_id uuid, recommended_mode text, newest_receipt_id uuid, newest_recommended_mode text,
               measured_at timestamptz, stale boolean, optional_work text, mandatory_work text, export_work text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ok boolean := false; c text; h sas.resource_mode_history; b sas.resource_budget; nb sas.resource_budget; rp sas.resource_degradation_policy; at timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    FOREACH c IN ARRAY ARRAY['SetResourceMode','EvaluateResourceBudget','ConfigureResourcePolicy','ReviewAction'] LOOP
        BEGIN PERFORM api._synthetic_platform_actor(p_subject, c, NULL); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    at := clock_timestamp();
    h := sas.resource_mode_in_force(p_environment, p_provider, p_project_ref, at);
    SELECT * INTO b FROM sas.resource_budget x WHERE x.id=h.budget_receipt_id;
    nb := sas.resource_newest_receipt(p_environment, p_provider, p_project_ref, at);
    rp := sas.resource_policy_at(at);
    RETURN QUERY SELECT h.resource_mode, h.version::integer, h.budget_receipt_id, b.resource_mode, nb.id, nb.resource_mode, nb.measured_at,
        (nb.id IS NULL OR rp.id IS NULL OR nb.measured_at < at - make_interval(mins => rp.max_measurement_age_minutes)),
        sas.resource_admission(p_environment,p_provider,p_project_ref,'OPTIONAL',at), sas.resource_admission(p_environment,p_provider,p_project_ref,'MANDATORY',at),
        sas.resource_admission(p_environment,p_provider,p_project_ref,'EXPORT',at);
END $$;

-- 8. Ownership and grants: application roles execute the public writers/readers only; internal helpers stay with the definer.
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('_synthetic_platform_actor','request_resource_policy','review_resource_policy','apply_resource_policy','resource_policy',
                               'evaluate_resource_budget','set_resource_mode','resource_mode_status') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION sas.synthetic_platform_grant_current(uuid,uuid,text,uuid,timestamptz), sas.stamp_synthetic_row(),
    sas.resource_policy_at(timestamptz), sas.resource_policy_newest(), sas.resource_policy_payload(integer,integer,integer,integer,integer,uuid),
    sas.require_resource_policy_request(), sas.require_resource_policy_review(), sas.require_reviewed_resource_policy(),
    sas.resource_mode_rank(text), sas.resource_metrics_problem(jsonb,text,text,text,timestamptz,integer), sas.resource_metrics_normal(jsonb),
    sas.resource_recommended_mode(jsonb,sas.resource_degradation_policy), sas.resource_evidence_hash(text,text,text,timestamptz,jsonb),
    sas.require_resource_budget(), sas.resource_mode_in_force(text,text,text,timestamptz), sas.require_resource_mode(),
    sas.resource_mode_effect(text,text), sas.resource_admission(text,text,text,text,timestamptz),
    sas.resource_newest_receipt(text,text,text,timestamptz) TO c10_definer;
