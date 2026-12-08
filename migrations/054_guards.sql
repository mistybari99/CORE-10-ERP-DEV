-- M054 slice H guards (C10-DEC-0016 allocation H 054; thread contracts K-1..K-7 of governance/B02.json; MC04 rulings 2026-12-07 09:17).
--   F4 (AUD F4, FND-B02-25) quota guard: a per-action work class registry and sas.resource_admission called by every writer of the K-3 list
--      for slice H after its authority step and before any effect (K-5), at lock-order step 4 (K-4).
--   AP-02 EnrollDevice (approved P-3, C10-DEC-0015 exact delta; MC04 RT-4) on the selected T/154 iam.enrolled_device, and the original
--      C/196 RevokeDevice that assumes it, with online revalidation. Reuses FND-A/C authority (api._mint, iam._tenant_actor, H1
--      api._require_bound_subject) and the existing IAM storage: no other device store.
-- Sources: src/01_TABLE_DESIGN_CANDIDATE.json tables[154] iam.enrolled_device (id, tenant_id, principal_id, device_key, public_key_fingerprint
--   ^[0-9a-f]{64}$, valid_from, revoked_at, state; unique (tenant_id, device_key); "Bound user/tenant; revoke denies fresh replay. No secret
--   private key stored."); src/02_COMMAND_DESIGN_CANDIDATE.json C/196 RevokeDevice (request device_id, reason 1..4000, effective_at; result
--   subject_ref, state, evidence_ids, effect_refs; ACTIVE -> REVOKED; "invalidate replay grant and session; offline queue preserved for review
--   | E7 ... preserve only encrypted recoverable queue per policy; lost offline device cannot promise remote erasure"); RT-4 verbatim in the
--   thread card (verified signed actor H1, current membership and scope, qualified device public-key fingerprint, tenant/principal binding,
--   unique device key, valid interval, explicit lifecycle/revision and receipt; never a private key, shared credential or fabricated enrollment).
--
-- F4 DESIGN
--   * sas.action_work_class (support table): one insert-only row per action key with its work class and the api handlers that admit it.
--     Classes: the 046 MANDATORY / OPTIONAL / EXPORT effect table, plus CONTROL (always admitted): the resource control plane itself
--     (ConfigureResourcePolicy, SetResourceMode: a throttle must never lock out its own correction) and access-REDUCING commands
--     (SuspendTenant, RevokeSupport, WithdrawPlatformSupportConsent, RevokeDevice: a resource hold must never keep access open). Every other
--     K-3 writer and EnrollDevice is MANDATORY (046: held only under UNAVAILABLE, a warning under CRITICAL). No action is OPTIONAL or EXPORT.
--     The classification is this slice's K-1 proposal to the Lead; a reclassification is a later migration (rows are never rewritten).
--   * sas.resource_project_binding (support table): the one provider project this deployment's quota is measured on. Database-owner fixture
--     only (as 046 measurement evidence: provider measurement B11 is HELD), stamped with the live synthetic marker and the database clock, one
--     per marker, never rewritten. No binding (every production-shaped database) = no explicit budget: MANDATORY admitted, exactly 046.
--   * sas.resource_admission(action) (overload; the 046 five-argument reader is unchanged): unregistered action -> 55000 HELD; CONTROL/EXPORT
--     -> ADMIT without a lock; otherwise, when a project is bound, the shared resource-policy lock and the shared project evaluation lock
--     (the locks api.evaluate_resource_budget and api.set_resource_mode take exclusively, in the same order), then the 046 reader at the
--     database clock: HELD -> 55000, WARN -> a WARNING and admit. Placement in every writer: after its authority step (after the tenant
--     barrier where the writer takes one), before any domain lock, replay read or effect. Consequence (disclosed): under UNAVAILABLE a
--     MANDATORY writer's idempotent replay is HELD too (the replay read sits behind the domain lock, after admission by K-4).
--   * Earlier slices (K-5): this migration also registers the work classes of every earlier-slice writer that calls the 046 reader: B 050
--     ProvisionLegalEntity, ProvisionBusiness, ConfigureLocation, TransitionBusinessLifecycle, ProvisionBusinessHierarchy, PublishLocalePolicy;
--     C 051 ResolveScope, SwitchContext, RegisterRoleKey, AssignRoleKey, CreateSite, PauseSite, ResumeSite, CloseSite; E 052 RequestAction,
--     ReviewAction, TransitionRequest, AdoptRequest; F 053 RegisterCapability, ReviewCapabilityRegistration, PreviewActivation,
--     RegisterRuleDefinition (H-SF-05 at integration), all MANDATORY as their writers admit them. Their writers are not changed (K-3): they
--     keep calling the 046 five-argument reader with MANDATORY; the rows record their class for 055 and later, and the guards suite refuses
--     any api writer that calls the admission without a row. Fifteen rows cover sixteen handlers (RegisterRuleDefinition has two).
--     Register notes (review H integration): PauseSite, CloseSite, AssignRoleKey REVOKE and the 050 TransitionBusinessLifecycle PAUSE /
--     ARCHIVE reduce access yet their writers admit as MANDATORY; the four E 052 writers are stricter than MANDATORY (they refuse WARN, so
--     they hold under CRITICAL), so a later rewire onto the one-argument reader must not loosen them; and rows are insert-only, so a later
--     reclassification needs a new key or a governed exception, not an UPDATE.
--     K-5 names no 049-or-earlier action (the 049 writers are exempt); a later row is a later migration's INSERT.
--
-- AP-02 / C/196 DESIGN
--   * iam.enrolled_device: the T/154 columns plus a disclosed delta (version, created_at, updated_at, membership_id, scope_id, valid_to NOT NULL)
--     so the binding to the current membership and scope, the valid interval and the lifecycle revision are explicit. A device key and a
--     fingerprint are unique in their tenant forever (a revoked key is never re-enrolled; recovery or rotation is a NEW key). ACTIVE -> REVOKED
--     only, with its REVOKE revision; no producer but the definer (api.enroll_device), nothing deleted.
--   * iam.device_revision (support table): ENROLL / REVOKE per (tenant, principal), contiguous seq, the principal's replay epoch (a REVOKE
--     advances it: every pending envelope of that principal formed under an older epoch is no longer admissible and needs review), the actor,
--     authority decision, occurrence, command receipt, idempotency key, payload hash, contract version CR-B02-054/device/v1; a REVOKE records
--     queue PRESERVED_FOR_REVIEW and remote wipe NOT_CLAIMED.
--   * api.enroll_device: H1 bound subject, _mint EnrollDevice at the tenant root, the verified actor enrolls ITS OWN device only, current
--     membership, a 64-hex public-key fingerprint (nothing else accepted: no private key, no shared credential), live valid_from, valid_to
--     after it, receipt (ops.command_receipt RECORDED), revision, audit (049). Creates no grant: no automatic offline permission.
--   * api.revoke_device (C/196): _mint RevokeDevice at the tenant root; the device, its replay epoch and therefore every session/replay token
--     under it are invalidated in one transaction under the tenant device lock.
--   * api.revalidate_device (online revalidation reader): the device's own principal with a current membership presents the device key and
--     fingerprint; returns the current replay epoch, whether it advanced, the original enrollment receipt and offline_permissions NONE.
--   * iam.device_replay_admissible: the predicate a future ReplayEnvelope admission reads (definer only).
-- HELD / NOT BUILT (disclosed)
--   H-54-1 B03 ReplayEnvelope (C/82) and its offline queue store: HELD until AUTH-SIGN-01 / LC-B03-C011/C012 (RT-4). Nothing here replays.
--   H-54-2 device proof of possession: T/154 stores the fingerprint only, so the database does not verify a device signature; online
--          revalidation rests on the H1 provider-signed subject plus the device key and fingerprint (AUTH-SIGN-01).
--   H-54-3 rotation is RevokeDevice followed by EnrollDevice of a new key (two receipts); no atomic RotateDevice command is selected.
--   H-54-4 no maximum device credential lifetime policy exists; the requested valid_to is recorded as asked (must follow valid_from).
--   H-54-5 F5 owned-tenant security/operational hold (H-45-3) and the tenant-lifecycle policy family (H-45-2): HELD. Who may place or lift
--          an owned-tenant hold and which policy-family key identifies tenant lifecycle are undecided (sent to MC04 by the Lead). 054 adds NO
--          F5 entry point (no hold command, no new basis), so there is nothing here to answer 'HELD: F5'; the only path that reaches an owned
--          tenant, platform SuspendTenant, is refused unchanged inside 045 api._tenant_transition with 55000 'HELD: an owned tenant has no
--          commercial suspension ...' (the suite pins it). api._tenant_transition, sas.require_tenant_lifecycle_event and the lifecycle
--          CHECKs are not changed.
--   Q-1 the tenant-administrator SuspendTenant branch stays as it is (iam.grantable_action state HELD: not grantable); Q-2 the resume review
--          independence guard (42501 tenant_resume_review_not_independent) is unchanged; Q-3 SetResourceMode still has no review.

DO $$ BEGIN
    IF to_regprocedure('api._append_audit(uuid,uuid,uuid,uuid,text,text,uuid,character)') IS NULL
       OR to_regprocedure('sas.resource_admission(text,text,text,text,timestamptz)') IS NULL
       OR to_regprocedure('api._require_bound_subject(text)') IS NULL OR to_regclass('iam.grantable_action') IS NULL THEN
        RAISE EXCEPTION '054 requires 046, 048 and 049' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. F4 work class registry (support table)
CREATE TABLE sas.action_work_class (
    action_key text PRIMARY KEY CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    work_class text NOT NULL CHECK (work_class IN ('MANDATORY','OPTIONAL','EXPORT','CONTROL')),
    handlers text[] NOT NULL CHECK (cardinality(handlers) BETWEEN 1 AND 16 AND array_position(handlers, NULL) IS NULL),
    handler_migration text NOT NULL CHECK (handler_migration COLLATE "C" ~ '^[0-9]{3}$'),
    rationale text NOT NULL CHECK (char_length(rationale) BETWEEN 1 AND 400)
);
INSERT INTO sas.action_work_class VALUES
    ('ConfigureResourcePolicy','CONTROL','{request_resource_policy,review_resource_policy,apply_resource_policy}','054','resource control plane: never throttled by itself'),
    ('SetResourceMode','CONTROL','{set_resource_mode}','054','resource control plane: never throttled by itself'),
    ('SuspendTenant','CONTROL','{suspend_tenant,platform_suspend_tenant}','054','reduces access: a resource hold never keeps a tenant running'),
    ('RevokeSupport','CONTROL','{platform_revoke_support}','054','reduces access: a resource hold never keeps support access open'),
    ('WithdrawPlatformSupportConsent','CONTROL','{withdraw_platform_support_consent}','054','reduces access: a resource hold never keeps a consent open'),
    ('RevokeDevice','CONTROL','{revoke_device}','054','reduces access: a resource hold never keeps a lost device admitted'),
    ('ResumeTenant','MANDATORY','{resume_tenant}','054','restores access: integrity work, held only when the project is UNAVAILABLE'),
    ('ProvisionTenant','MANDATORY','{provision_independent_tenant,review_platform_command}','054','platform command and its review'),
    ('PublishPlatformPlan','MANDATORY','{publish_platform_plan,review_platform_command}','054','platform command and its review'),
    ('IssuePlatformInvoice','MANDATORY','{issue_platform_invoice}','054','platform command'),
    ('RecordPlatformSettlement','MANDATORY','{record_platform_settlement}','054','platform command'),
    ('RenewPlatformSubscription','MANDATORY','{renew_platform_subscription,review_platform_command}','054','platform command and its review'),
    ('TransitionPlatformSubscription','MANDATORY','{transition_platform_subscription}','054','tenant subscription transition'),
    ('TransitionActivationLane','MANDATORY','{transition_activation_lane,review_platform_command}','054','platform command and its review'),
    ('GrantSupport','MANDATORY','{platform_grant_support}','054','opens support access'),
    ('ConsentPlatformSupport','MANDATORY','{consent_platform_support}','054','opens a support consent'),
    ('EnrollDevice','MANDATORY','{enroll_device}','054','binds a new device key'),
    -- earlier slices (K-5): class recorded here; their writers call the 046 reader with MANDATORY and are not changed (K-3)
    ('ProvisionLegalEntity','MANDATORY','{provision_legal_entity}','050','slice B: creates a legal entity scope'),
    ('ProvisionBusiness','MANDATORY','{provision_business}','050','slice B: creates a business scope'),
    ('ConfigureLocation','MANDATORY','{configure_location}','050','slice B: creates or changes a location'),
    ('TransitionBusinessLifecycle','MANDATORY','{transition_business_lifecycle}','050','slice B: business lifecycle transition'),
    ('ProvisionBusinessHierarchy','MANDATORY','{provision_business_hierarchy}','050','slice B: provisions a business hierarchy'),
    ('PublishLocalePolicy','MANDATORY','{publish_locale_policy}','050','slice B: publishes a locale policy'),
    ('TransitionRequest','MANDATORY','{transition_request}','052','slice E: request lifecycle transition'),
    -- H-SF-05: the remaining earlier-slice writers that call the 046 reader with MANDATORY (C 051, E 052, F 053); class recorded only (K-3)
    ('ResolveScope','MANDATORY','{resolve_scope}','051','slice C: C/3 scoped resolver'),
    ('SwitchContext','MANDATORY','{switch_context}','051','slice C: C/2 context selection'),
    ('RegisterRoleKey','MANDATORY','{register_role_key}','051','slice C: role-key registry'),
    ('AssignRoleKey','MANDATORY','{assign_role_key}','051','slice C: versioned role assignment'),
    ('CreateSite','MANDATORY','{command_create_site}','051','slice C: command route of the 038 site writer'),
    ('PauseSite','MANDATORY','{command_pause_site}','051','slice C: command route of the 042 site writer; reduces access but its writer admits as MANDATORY (register note)'),
    ('ResumeSite','MANDATORY','{command_resume_site}','051','slice C: command route of the 042 site writer'),
    ('CloseSite','MANDATORY','{command_close_site}','051','slice C: command route of the 042 site writer; reduces access but its writer admits as MANDATORY (register note)'),
    ('RequestAction','MANDATORY','{request_action}','052','slice E: RequestAction'),
    ('ReviewAction','MANDATORY','{review_action}','052','slice E: ReviewAction ACKNOWLEDGE'),
    ('AdoptRequest','MANDATORY','{_adopt_request}','052','slice E: AdoptRequest (api.adopt_request delegates to api._adopt_request)'),
    ('RegisterCapability','MANDATORY','{register_capability}','053','slice F: C/9 RegisterCapability, synthetic-only'),
    ('ReviewCapabilityRegistration','MANDATORY','{review_capability_registration}','053','slice F: review of a capability registration, synthetic-only'),
    ('PreviewActivation','MANDATORY','{preview_activation}','053','slice F: C/105 preview with diff'),
    ('RegisterRuleDefinition','MANDATORY','{request_method_definition,register_method_definition}','053','slice F: C/278 method_version_ref family producer (request and register), synthetic-only');
CREATE TRIGGER preserve_registry BEFORE UPDATE OR DELETE OR TRUNCATE ON sas.action_work_class
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- ---------------------------------------------------------------- 2. the deployment's measured project (support table; fixture only)
CREATE TABLE sas.resource_project_binding (
    id uuid PRIMARY KEY,
    environment text NOT NULL CHECK (environment COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    provider text NOT NULL CHECK (provider COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    project_ref text NOT NULL CHECK (project_ref COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    isolation_marker_id uuid NOT NULL UNIQUE REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at))
);
CREATE TRIGGER a_stamp_marker BEFORE INSERT ON sas.resource_project_binding FOR EACH ROW EXECUTE FUNCTION sas.stamp_synthetic_row();
CREATE TRIGGER b_stamp_time BEFORE INSERT ON sas.resource_project_binding FOR EACH ROW EXECUTE FUNCTION sas.stamp_measurement_evidence();
CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON sas.resource_project_binding
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- ---------------------------------------------------------------- 3. the admission (overload of the 046 reader)
-- Called by api writers (the definer) only. Lock order K-4 step 4: after the writer's authority step and tenant barrier, before its own domain
-- locks; the same order as the 046 evaluation and mode writers (policy lock, then the project evaluation lock), shared here.
CREATE FUNCTION sas.resource_admission(p_action text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE wc text; b sas.resource_project_binding; d text;
BEGIN
    SELECT x.work_class INTO wc FROM sas.action_work_class x WHERE x.action_key=p_action;
    IF wc IS NULL THEN
        RAISE EXCEPTION 'HELD: resource admission: this action has no registered work class' USING ERRCODE='55000'; END IF;
    IF wc IN ('CONTROL','EXPORT') THEN RETURN 'ADMIT'; END IF;
    SELECT * INTO b FROM sas.resource_project_binding x WHERE sas.isolation_usable(x.isolation_marker_id) ORDER BY x.recorded_at DESC, x.id LIMIT 1;
    IF b.id IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('sas.resource_policy', 0));
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('sas.resource_budget_project:'||jsonb_build_array(b.environment,b.provider,b.project_ref)::text, 0));
        IF wc='OPTIONAL' THEN
            PERFORM pg_advisory_xact_lock_shared(hashtextextended('sas.resource_mode_project:'||jsonb_build_array(b.environment,b.provider,b.project_ref)::text, 0));
        END IF;
    END IF;
    d := sas.resource_admission(b.environment, b.provider, b.project_ref, wc, clock_timestamp());
    IF d='HELD' THEN
        RAISE EXCEPTION 'HELD: resource admission: % is % work and the resource mode of this deployment holds it', p_action, wc USING ERRCODE='55000'; END IF;
    IF d='WARN' THEN
        RAISE WARNING 'resource admission: % proceeds under a resource warning', p_action; END IF;
    RETURN d;
END $$;

-- ---------------------------------------------------------------- 4. T/154 iam.enrolled_device and its revisions
CREATE TABLE iam.enrolled_device (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version IN (1,2)),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
    principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    membership_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    device_key text NOT NULL CHECK (device_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    public_key_fingerprint char(64) NOT NULL CHECK (public_key_fingerprint COLLATE "C" ~ '^[0-9a-f]{64}$'),
    valid_from timestamptz NOT NULL CHECK (isfinite(valid_from)),
    valid_to timestamptz NOT NULL CHECK (isfinite(valid_to)),
    revoked_at timestamptz,
    state text NOT NULL CHECK (state IN ('ACTIVE','REVOKED')),
    PRIMARY KEY (id),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, device_key),
    UNIQUE (tenant_id, public_key_fingerprint),
    CHECK (valid_to > valid_from),
    CHECK ((state='REVOKED') = (revoked_at IS NOT NULL) AND (state='REVOKED') = (version=2)),
    FOREIGN KEY (tenant_id, membership_id) REFERENCES iam.membership(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX enrolled_device_principal ON iam.enrolled_device(principal_id);
CREATE INDEX enrolled_device_membership ON iam.enrolled_device(tenant_id, membership_id);
CREATE INDEX enrolled_device_scope ON iam.enrolled_device(tenant_id, scope_id);

CREATE TABLE iam.device_revision (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    device_id uuid NOT NULL,
    principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    seq bigint NOT NULL CHECK (seq >= 1),
    kind text NOT NULL CHECK (kind IN ('ENROLL','REVOKE')),
    device_version bigint NOT NULL,
    replay_epoch bigint NOT NULL CHECK (replay_epoch >= 0),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    reason text,
    queue_disposition text,
    remote_wipe text,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    command_receipt_id uuid NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    contract_version text NOT NULL CHECK (contract_version = 'CR-B02-054/device/v1'),
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    CHECK ((kind='ENROLL' AND device_version=1 AND reason IS NULL AND queue_disposition IS NULL AND remote_wipe IS NULL)
        OR (kind='REVOKE' AND device_version=2 AND char_length(btrim(reason)) BETWEEN 1 AND 4000 AND char_length(reason) <= 4000
            AND queue_disposition='PRESERVED_FOR_REVIEW' AND remote_wipe='NOT_CLAIMED')),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, principal_id, seq),
    UNIQUE (tenant_id, device_id, device_version),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, device_id) REFERENCES iam.enrolled_device(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX device_revision_principal ON iam.device_revision(principal_id);
CREATE INDEX device_revision_actor ON iam.device_revision(actor_id);
CREATE INDEX device_revision_scope ON iam.device_revision(tenant_id, scope_id);
CREATE INDEX device_revision_occurrence ON iam.device_revision(tenant_id, occurrence_id);
CREATE INDEX device_revision_decision ON iam.device_revision(tenant_id, authority_decision_id);

-- The principal's current replay epoch: 0 before any revision; a REVOKE advances it by one.
CREATE FUNCTION iam.device_replay_epoch(p_tenant uuid, p_principal uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce((SELECT r.replay_epoch FROM iam.device_revision r WHERE r.tenant_id=p_tenant AND r.principal_id=p_principal ORDER BY r.seq DESC LIMIT 1), 0)
$$;

-- No producer but the definer (api.enroll_device / api.revoke_device); the row moves only ACTIVE -> REVOKED with its REVOKE revision.
CREATE FUNCTION iam.guard_enrolled_device() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: an enrolled device is produced and revoked only by api.enroll_device and api.revoke_device' USING ERRCODE='55000'; END IF;
    IF TG_OP='INSERT' THEN
        IF NEW.state<>'ACTIVE' OR NEW.version<>1 OR NEW.revoked_at IS NOT NULL OR NEW.updated_at<>NEW.created_at THEN
            RAISE EXCEPTION 'enrolled_device_insert_invalid' USING ERRCODE='23514'; END IF;
        RETURN NEW;
    END IF;
    IF (NEW.id, NEW.tenant_id, NEW.created_at, NEW.principal_id, NEW.membership_id, NEW.scope_id, NEW.device_key, NEW.public_key_fingerprint, NEW.valid_from, NEW.valid_to)
       IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.created_at, OLD.principal_id, OLD.membership_id, OLD.scope_id, OLD.device_key, OLD.public_key_fingerprint, OLD.valid_from, OLD.valid_to)
       OR OLD.state<>'ACTIVE' OR NEW.state<>'REVOKED' OR NEW.version<>OLD.version+1
       OR NOT EXISTS (SELECT FROM iam.device_revision r WHERE r.tenant_id=NEW.tenant_id AND r.device_id=NEW.id AND r.kind='REVOKE'
                        AND r.device_version=NEW.version AND r.effective_at=NEW.revoked_at) THEN
        RAISE EXCEPTION 'enrolled_device_transition_invalid' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_enrolled_device BEFORE INSERT OR UPDATE ON iam.enrolled_device FOR EACH ROW EXECUTE FUNCTION iam.guard_enrolled_device();
CREATE TRIGGER preserve_device BEFORE DELETE OR TRUNCATE ON iam.enrolled_device FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

CREATE FUNCTION iam.guard_device_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE d iam.enrolled_device; last iam.device_revision;
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: a device revision is produced only by api.enroll_device and api.revoke_device' USING ERRCODE='55000'; END IF;
    SELECT * INTO d FROM iam.enrolled_device x WHERE x.tenant_id=NEW.tenant_id AND x.id=NEW.device_id;
    SELECT * INTO last FROM iam.device_revision r WHERE r.tenant_id=NEW.tenant_id AND r.principal_id=NEW.principal_id ORDER BY r.seq DESC LIMIT 1;
    IF d.id IS NULL OR d.principal_id<>NEW.principal_id OR d.state<>'ACTIVE' OR d.version<>NEW.device_version-(CASE NEW.kind WHEN 'REVOKE' THEN 1 ELSE 0 END)
       OR NEW.seq IS DISTINCT FROM coalesce(last.seq,0)+1
       OR NEW.replay_epoch IS DISTINCT FROM coalesce(last.replay_epoch,0)+(CASE NEW.kind WHEN 'REVOKE' THEN 1 ELSE 0 END) THEN
        RAISE EXCEPTION 'device_revision_out_of_order' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_device_revision BEFORE INSERT ON iam.device_revision FOR EACH ROW EXECUTE FUNCTION iam.guard_device_revision();
CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON iam.device_revision FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- The replay predicate a future ReplayEnvelope admission (B03, HELD H-54-1) reads: the key is enrolled in this tenant with this fingerprint,
-- ACTIVE, inside its interval, its membership current, and the presented epoch is the principal's current one.
CREATE FUNCTION iam.device_replay_admissible(p_tenant uuid, p_device_key text, p_fingerprint text, p_epoch bigint, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce((SELECT d.public_key_fingerprint::text=p_fingerprint AND d.state='ACTIVE' AND d.valid_from<=p_at AND p_at<d.valid_to
                            AND p_epoch=iam.device_replay_epoch(d.tenant_id, d.principal_id)
                            AND EXISTS (SELECT FROM iam.membership m JOIN iam.principal pr ON pr.id=m.principal_id
                                         WHERE (m.tenant_id,m.id)=(d.tenant_id,d.membership_id) AND m.principal_id=d.principal_id AND m.state='ACTIVE'
                                           AND pr.state='ACTIVE' AND m.valid_from<=p_at AND (m.valid_to IS NULL OR p_at<m.valid_to))
                       FROM iam.enrolled_device d WHERE d.tenant_id=p_tenant AND d.device_key=p_device_key), false)
$$;

-- ---------------------------------------------------------------- 5. AP-02 EnrollDevice
CREATE FUNCTION api.enroll_device(p_subject text, p_tenant uuid, p_scope uuid, p_principal uuid, p_device_key text, p_public_key_fingerprint text,
    p_valid_from timestamptz, p_valid_to timestamptz, p_idempotency_key text)
RETURNS TABLE (device_id uuid, state text, replay_epoch bigint, revision_seq bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; m record; h char(64); prior ops.command_receipt; pr iam.device_revision; at timestamptz;
        did uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid(); sq bigint; ep bigint; s bigint;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return (049 H2)
    PERFORM api._require_bound_subject(p_subject);    -- H1: a provider-signed subject bound in this transaction, no compatibility stage
    PERFORM pol.require_read_committed();
    -- RT-4: only a qualified public-key fingerprint is accepted (64 lower-case hex); there is no field for a private key or shared credential.
    IF p_tenant IS NULL OR p_scope IS NULL OR p_principal IS NULL
       OR p_device_key IS NULL OR p_device_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_public_key_fingerprint IS NULL OR p_public_key_fingerprint COLLATE "C" !~ '^[0-9a-f]{64}$'
       OR p_valid_from IS NULL OR p_valid_to IS NULL OR NOT isfinite(p_valid_from) OR NOT isfinite(p_valid_to) OR p_valid_to <= p_valid_from
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'device_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','EnrollDevice','tenant_id',p_tenant,'scope_id',p_scope,'principal_id',p_principal,'device_key',p_device_key,
            'public_key_fingerprint',p_public_key_fingerprint,'valid_from',api._instant(p_valid_from),'valid_to',api._instant(p_valid_to)));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'EnrollDevice');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('EnrollDevice');   -- 054 F4: after authority, before any effect (K-4 step 4)
    PERFORM pg_advisory_xact_lock(hashtextextended('iam.enrolled_device:'||p_tenant::text, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'EnrollDevice',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>p_scope THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pr FROM iam.device_revision r WHERE r.tenant_id=p_tenant AND r.command_receipt_id=prior.id;
        RETURN QUERY SELECT pr.device_id, (SELECT d.state FROM iam.enrolled_device d WHERE d.tenant_id=p_tenant AND d.id=pr.device_id), pr.replay_epoch, pr.seq, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='iam.enrolled_device' AND a.subject_id=pr.device_id AND a.action_key='EnrollDevice'),
            true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- a device binds to the tenant: its root scope only (no narrower device scope has a contract)
    IF NOT EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_scope AND r.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'device_scope_not_tenant_root' USING ERRCODE='42501'; END IF;
    -- RT-4: the verified actor enrolls its OWN device; no enrollment is made for (fabricated on behalf of) another principal
    IF p_principal <> w.actor_id THEN RAISE EXCEPTION 'device_enrollment_principal_mismatch' USING ERRCODE='42501'; END IF;
    SELECT * INTO m FROM iam._tenant_actor(p_subject, p_tenant);
    IF m.membership_id IS NULL OR m.principal_id<>w.actor_id THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(p_valid_from, at);
    IF EXISTS (SELECT FROM iam.enrolled_device d WHERE d.tenant_id=p_tenant AND d.device_key=p_device_key) THEN
        RAISE EXCEPTION 'device_key_already_enrolled' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM iam.enrolled_device d WHERE d.tenant_id=p_tenant AND d.public_key_fingerprint=p_public_key_fingerprint) THEN
        RAISE EXCEPTION 'device_fingerprint_already_enrolled' USING ERRCODE='23505'; END IF;
    SELECT coalesce(max(r.seq),0)+1 INTO sq FROM iam.device_revision r WHERE r.tenant_id=p_tenant AND r.principal_id=w.actor_id;
    ep := iam.device_replay_epoch(p_tenant, w.actor_id);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'iam.device_revision',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'EnrollDevice',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'CR-B02-054/device/v1',gen_random_uuid(),
        api._payload_hash(jsonb_build_object('device_id',did,'revision_id',rid,'replay_epoch',ep)),
        jsonb_build_object('device_id',did,'revision_id',rid,'replay_epoch',ep),'[]','{}');
    INSERT INTO iam.enrolled_device (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,device_key,public_key_fingerprint,valid_from,valid_to,revoked_at,state)
      VALUES (did,p_tenant,1,at,at,w.actor_id,m.membership_id,p_scope,p_device_key,p_public_key_fingerprint,p_valid_from,p_valid_to,NULL,'ACTIVE');
    INSERT INTO iam.device_revision (id,tenant_id,device_id,principal_id,seq,kind,device_version,replay_epoch,effective_at,reason,queue_disposition,remote_wipe,
        actor_id,authority_decision_id,scope_id,occurrence_id,command_receipt_id,idempotency_key,payload_hash,contract_version,recorded_at)
      VALUES (rid,p_tenant,did,w.actor_id,sq,'ENROLL',1,ep,p_valid_from,NULL,NULL,NULL,w.actor_id,w.authority_decision_id,p_scope,occ,rcp,p_idempotency_key,h,
        'CR-B02-054/device/v1',at);
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'EnrollDevice', 'iam.enrolled_device', did, h);
    RETURN QUERY SELECT did, 'ACTIVE'::text, ep, sq, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. C/196 RevokeDevice
CREATE FUNCTION api.revoke_device(p_subject text, p_tenant uuid, p_scope uuid, p_device_id uuid, p_reason text, p_effective_at timestamptz, p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, replay_epoch bigint, queue_disposition text, remote_wipe text, evidence_ids uuid[], effect_refs uuid[],
               command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); rs text := normalize(p_reason, NFC); prior ops.command_receipt; pr iam.device_revision;
        d iam.enrolled_device; at timestamptz; rid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid(); sq bigint; ep bigint; s bigint;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_device_id IS NULL OR p_effective_at IS NULL OR NOT isfinite(p_effective_at)
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'device_request_invalid' USING ERRCODE='23514'; END IF;
    IF rs IS NULL OR char_length(btrim(rs)) < 1 OR char_length(rs) > 4000 THEN RAISE EXCEPTION 'device_revocation_reason_required' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','RevokeDevice','tenant_id',p_tenant,'scope_id',p_scope,'device_id',p_device_id,'reason',rs,
            'effective_at',api._instant(p_effective_at)));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RevokeDevice');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RevokeDevice');   -- 054 F4: after authority, before any effect (K-4 step 4)
    PERFORM pg_advisory_xact_lock(hashtextextended('iam.enrolled_device:'||p_tenant::text, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RevokeDevice',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>p_scope THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pr FROM iam.device_revision r WHERE r.tenant_id=p_tenant AND r.command_receipt_id=prior.id;
        RETURN QUERY SELECT pr.device_id, 'REVOKED'::text, pr.replay_epoch, pr.queue_disposition, pr.remote_wipe, '{}'::uuid[], ARRAY[pr.id], prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='iam.enrolled_device' AND a.subject_id=pr.device_id AND a.action_key='RevokeDevice'),
            true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF NOT EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_scope AND r.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'device_scope_not_tenant_root' USING ERRCODE='42501'; END IF;
    SELECT * INTO d FROM iam.enrolled_device x WHERE x.tenant_id=p_tenant AND x.id=p_device_id;
    IF d.id IS NULL THEN RAISE EXCEPTION 'device_not_in_tenant' USING ERRCODE='23503'; END IF;
    IF d.state<>'ACTIVE' THEN RAISE EXCEPTION 'device_already_revoked' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(p_effective_at, at);
    SELECT coalesce(max(r.seq),0)+1 INTO sq FROM iam.device_revision r WHERE r.tenant_id=p_tenant AND r.principal_id=d.principal_id;
    ep := iam.device_replay_epoch(p_tenant, d.principal_id)+1;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'iam.device_revision',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RevokeDevice',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'CR-B02-054/device/v1',gen_random_uuid(),
        api._payload_hash(jsonb_build_object('device_id',d.id,'revision_id',rid,'replay_epoch',ep)),
        jsonb_build_object('device_id',d.id,'revision_id',rid,'replay_epoch',ep),'[]','{}');
    INSERT INTO iam.device_revision (id,tenant_id,device_id,principal_id,seq,kind,device_version,replay_epoch,effective_at,reason,queue_disposition,remote_wipe,
        actor_id,authority_decision_id,scope_id,occurrence_id,command_receipt_id,idempotency_key,payload_hash,contract_version,recorded_at)
      VALUES (rid,p_tenant,d.id,d.principal_id,sq,'REVOKE',2,ep,p_effective_at,rs,'PRESERVED_FOR_REVIEW','NOT_CLAIMED',w.actor_id,w.authority_decision_id,p_scope,occ,rcp,
        p_idempotency_key,h,'CR-B02-054/device/v1',at);
    UPDATE iam.enrolled_device x SET state='REVOKED', revoked_at=p_effective_at, version=x.version+1, updated_at=at WHERE x.tenant_id=p_tenant AND x.id=d.id;
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RevokeDevice', 'iam.enrolled_device', d.id, h);
    RETURN QUERY SELECT d.id, 'REVOKED'::text, ep, 'PRESERVED_FOR_REVIEW'::text, 'NOT_CLAIMED'::text, '{}'::uuid[], ARRAY[rid], rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. online revalidation (reader)
-- The device's own principal, with a current tenant membership, presents the device key and its fingerprint. Wrong device, tenant, principal
-- or fingerprint, a revoked or expired key, or an ended device membership: one uniform 42501 device_not_current. Confers no permission.
CREATE FUNCTION api.revalidate_device(p_subject text, p_tenant uuid, p_device_key text, p_public_key_fingerprint text, p_replay_epoch bigint)
RETURNS TABLE (device_id uuid, replay_epoch bigint, epoch_refreshed boolean, valid_to timestamptz, enrollment_receipt_id uuid, offline_permissions text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); m record; d iam.enrolled_device; ep bigint; at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_device_key IS NULL OR p_device_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_public_key_fingerprint IS NULL OR p_public_key_fingerprint COLLATE "C" !~ '^[0-9a-f]{64}$' OR p_replay_epoch IS NULL OR p_replay_epoch < 0 THEN
        RAISE EXCEPTION 'device_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT * INTO m FROM iam._tenant_actor(p_subject, p_tenant);
    IF m.membership_id IS NULL THEN RAISE EXCEPTION 'device_not_current' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    -- shared with the exclusive lock of api.revoke_device: a revocation in flight is committed before this read
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('iam.enrolled_device:'||p_tenant::text, 0));
    at := clock_timestamp();
    SELECT * INTO d FROM iam.enrolled_device x WHERE x.tenant_id=p_tenant AND x.device_key=p_device_key;
    ep := iam.device_replay_epoch(p_tenant, m.principal_id);
    IF d.id IS NULL OR d.principal_id<>m.principal_id OR d.public_key_fingerprint::text<>p_public_key_fingerprint
       OR NOT iam.device_replay_admissible(p_tenant, p_device_key, p_public_key_fingerprint, ep, at) THEN
        RAISE EXCEPTION 'device_not_current' USING ERRCODE='42501'; END IF;
    IF p_replay_epoch > ep THEN RAISE EXCEPTION 'device_replay_epoch_unknown' USING ERRCODE='23514'; END IF;
    RETURN QUERY SELECT d.id, ep, p_replay_epoch < ep, d.valid_to,
        (SELECT r.command_receipt_id FROM iam.device_revision r WHERE r.tenant_id=p_tenant AND r.device_id=d.id AND r.kind='ENROLL'), 'NONE'::text;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 8. K-1 action registry rows (048 iam.grantable_action, insert-only)
INSERT INTO iam.grantable_action VALUES
    ('EnrollDevice','NONMONETARY','enroll_device','054','SUPPORTED',false),
    ('RevokeDevice','NONMONETARY','revoke_device','054','SUPPORTED',false);

-- ---------------------------------------------------------------- 9. the K-3 writers of slice H: admission after authority
-- api.suspend_tenant: latest definition 045_tenant_suspension.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.suspend_tenant(p_subject text, p_tenant uuid, p_scope uuid, p_reason text, p_effective_from timestamptz, p_policy_version uuid,
                                   p_expected_version bigint, p_idempotency_key text)
RETURNS TABLE (tenant_id uuid, state text, version bigint, event_id uuid, evidence_ids uuid[], effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); rs text; prior sas.tenant_lifecycle;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    rs := normalize(p_reason, NFC);
    h := api._payload_hash(jsonb_build_object('action','SuspendTenant','branch','TENANT','tenant_id',p_tenant,'reason',rs,
            'effective_from',api._instant(p_effective_from),'policy_version_id',p_policy_version,'expected_version',p_expected_version));
    -- Exclusive authority barrier FIRST: in-flight shared readers (support_access, _prove) finish first; later ones see the suspension.
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT l.* INTO prior FROM sas.tenant_lifecycle l JOIN iam.principal p ON p.id=l.actor_id
     WHERE l.tenant_id=p_tenant AND l.idempotency_key=p_idempotency_key AND l.branch='TENANT' AND p.auth_subject=p_subject;
    IF FOUND THEN    -- the verified subject's own key: replay, or 23505 for a different payload (inside _tenant_transition)
        RETURN QUERY SELECT * FROM api._tenant_transition(p_tenant,'SUSPEND','TENANT',prior.actor_id,NULL,NULL,NULL,p_effective_from,rs,p_policy_version,NULL,NULL,
                                                          p_expected_version,p_idempotency_key,h);
        RETURN;
    END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'SuspendTenant');
    PERFORM sas.resource_admission('SuspendTenant');   -- 054 F4: after authority, before any effect (K-4 step 4)
    RETURN QUERY SELECT * FROM api._tenant_transition(p_tenant,'SUSPEND','TENANT',w.actor_id,w.authority_decision_id,NULL,NULL,p_effective_from,rs,p_policy_version,
                                                      NULL,NULL,p_expected_version,p_idempotency_key,h);
END $$;

-- api.platform_suspend_tenant: latest definition 045_tenant_suspension.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.platform_suspend_tenant(p_subject text, p_tenant uuid, p_reason text, p_effective_from timestamptz, p_policy_version uuid,
                                            p_expected_version bigint, p_idempotency_key text)
RETURNS TABLE (tenant_id uuid, state text, version bigint, event_id uuid, evidence_ids uuid[], effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); rs text;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'platform_authority_not_current' USING ERRCODE='42501'; END IF;
    rs := normalize(p_reason, NFC);
    h := api._payload_hash(jsonb_build_object('action','SuspendTenant','branch','PLATFORM','tenant_id',p_tenant,'reason',rs,
            'effective_from',api._instant(p_effective_from),'policy_version_id',p_policy_version,'expected_version',p_expected_version));
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT * INTO a FROM api._platform_actor(p_subject, 'SuspendTenant');                    -- [DEP-044] live synthetic PLATFORM grant
    PERFORM sas.resource_admission('SuspendTenant');   -- 054 F4: after authority, before any effect (K-4 step 4)
    RETURN QUERY SELECT * FROM api._tenant_transition(p_tenant,'SUSPEND','PLATFORM',a.actor_id,NULL,a.grant_id,a.root_id,p_effective_from,rs,p_policy_version,
                                                      NULL,NULL,p_expected_version,p_idempotency_key,h);
END $$;

-- api.resume_tenant: latest definition 045_tenant_suspension.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.resume_tenant(p_subject text, p_tenant uuid, p_effective_at timestamptz, p_review uuid, p_reconciliation_ids uuid[],
                                  p_expected_version bigint, p_idempotency_key text)
RETURNS TABLE (tenant_id uuid, state text, version bigint, event_id uuid, evidence_ids uuid[], effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); rc uuid[];
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'platform_authority_not_current' USING ERRCODE='42501'; END IF;
    -- Review fix C3: the reconciliation set is canonical (sorted) in the payload hash and in the recorded event; order never matters.
    rc := CASE WHEN p_reconciliation_ids IS NULL THEN NULL ELSE coalesce((SELECT array_agg(x ORDER BY x) FROM unnest(p_reconciliation_ids) x),'{}') END;
    h := api._payload_hash(jsonb_build_object('action','ResumeTenant','tenant_id',p_tenant,'effective_at',api._instant(p_effective_at),'review_id',p_review,
            'reconciliation_ids',to_jsonb(rc),'expected_version',p_expected_version));
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT * INTO a FROM api._platform_tenant_actor(p_subject, 'ResumeTenant', p_tenant);
    PERFORM sas.resource_admission('ResumeTenant');   -- 054 F4: after authority, before any effect (K-4 step 4)
    RETURN QUERY SELECT * FROM api._tenant_transition(p_tenant,'RESUME','PLATFORM',a.actor_id,NULL,a.grant_id,a.root_id,p_effective_at,NULL,NULL,
                                                      p_review,rc,p_expected_version,p_idempotency_key,h);
END $$;

-- api.set_resource_mode: latest definition 046_resource_budget_and_mode.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.set_resource_mode(p_subject text, p_budget_receipt uuid, p_resource_mode text, p_reason text, p_expected_version integer, p_idempotency_key text)
RETURNS TABLE (resource_mode text, version integer, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; b sas.resource_budget; prev sas.resource_mode_history; pb sas.resource_budget; rp sas.resource_degradation_policy; prior sas.resource_mode_history;
        h char(64); rs text := normalize(p_reason, NFC); hid uuid := gen_random_uuid(); at timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'SetResourceMode', NULL);
    PERFORM sas.resource_admission('SetResourceMode');   -- 054 F4: after authority, before any effect (K-4 step 4)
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

-- api.request_resource_policy: latest definition 046_resource_budget_and_mode.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.request_resource_policy(p_subject text, p_warn_at_pct integer, p_restrict_at_pct integer, p_critical_at_pct integer,
    p_max_measurement_age_minutes integer, p_required_reviewer_count integer, p_valid_until timestamptz, p_idempotency_key text)
RETURNS TABLE (request_id uuid, required_reviewer_count integer, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; cur sas.resource_degradation_policy; payload jsonb; h char(64); prior sas.resource_policy_request; rid uuid := gen_random_uuid(); at timestamptz; q integer;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'ConfigureResourcePolicy', NULL);
    PERFORM sas.resource_admission('ConfigureResourcePolicy');   -- 054 F4: after authority, before any effect (K-4 step 4)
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

-- api.review_resource_policy: latest definition 046_resource_budget_and_mode.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.review_resource_policy(p_subject text, p_request uuid, p_decision text, p_reason text)
RETURNS TABLE (review_id uuid, approvals integer, required_reviewer_count integer, request_state text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; r sas.resource_policy_request; vid uuid := gen_random_uuid(); at timestamptz; rs text := normalize(p_reason, NFC); n integer;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'ReviewAction', NULL);
    PERFORM sas.resource_admission('ConfigureResourcePolicy');   -- 054 F4: after authority, before any effect (K-4 step 4)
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

-- api.apply_resource_policy: latest definition 046_resource_budget_and_mode.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.apply_resource_policy(p_subject text, p_request uuid)
RETURNS TABLE (policy_id uuid, version_no integer, effective_from timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; r sas.resource_policy_request; cur sas.resource_degradation_policy; pid uuid := gen_random_uuid(); at timestamptz; n integer;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'ConfigureResourcePolicy', NULL);
    PERFORM sas.resource_admission('ConfigureResourcePolicy');   -- 054 F4: after authority, before any effect (K-4 step 4)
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

-- api.provision_independent_tenant: latest definition 048_staff_authority.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.provision_independent_tenant(p_subject text, p_tenant uuid, p_review_id uuid, p_consent_evidence_id uuid, p_idempotency_key text)
RETURNS TABLE (tenant_id uuid, class_id uuid, tenant_class text, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); prior sas.independent_provisioning; at timestamptz; cid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); root uuid;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_review_id IS NULL OR p_consent_evidence_id IS NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'provisioning_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO a FROM api._platform_actor(p_subject, 'ProvisionTenant');
    h := api._independent_provisioning_digest(p_tenant, p_consent_evidence_id);
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.independent_provisioning:'||p_tenant::text, 0));
    PERFORM pol.take_authority_barrier(p_tenant);
    PERFORM sas.resource_admission('ProvisionTenant');   -- 054 F4: after authority, before any effect (K-4 step 4)
    SELECT * INTO prior FROM sas.independent_provisioning x WHERE x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.tenant_id, prior.class_id, 'INDEPENDENT'::text, true; RETURN;
    END IF;
    at := clock_timestamp();
    IF NOT sas.activation_lane_active('INDEPENDENT_ONBOARDING', at) THEN
        RAISE EXCEPTION 'HELD: INDEPENDENT_ONBOARDING lane is not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM api._require_platform_review(p_review_id,'ProvisionTenant',h,a.actor_id,'provisioning_review_not_independent_approval_of_this_request');
    IF EXISTS (SELECT FROM sas.independent_provisioning x WHERE x.review_id=p_review_id) THEN
        RAISE EXCEPTION 'provisioning_review_already_consumed' USING ERRCODE='23505'; END IF;
    SELECT r.id INTO root FROM sas.tenant t JOIN iam.scope_registry r ON r.tenant_id=t.id AND r.scope_kind='TENANT'
     WHERE t.id=p_tenant AND t.state='ACTIVE' AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to);
    IF root IS NULL THEN
        RAISE EXCEPTION 'tenant_not_active_with_root' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM sas.tenant_class_history c WHERE c.tenant_id=p_tenant AND (c.effective_to IS NULL OR c.effective_to>at)) THEN
        RAISE EXCEPTION 'tenant_already_classified' USING ERRCODE='23514'; END IF;
    PERFORM api._tenant_artifact(p_tenant, p_consent_evidence_id);
    INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'sas.independent_provisioning',cid::text,h,a.actor_id,at,at,'RECORDED');
    INSERT INTO sas.tenant_class_history (id,tenant_id,tenant_class,portfolio_ref,effective_from,effective_to,review_id,owned_membership_id,certified_portfolio_id)
      VALUES (cid,p_tenant,'INDEPENDENT',NULL,at,NULL,p_review_id,NULL,NULL);
    INSERT INTO sas.independent_provisioning VALUES (gen_random_uuid(),p_tenant,cid,a.actor_id,a.grant_id,p_review_id,p_consent_evidence_id,occ,p_idempotency_key,h,at);
    IF NOT EXISTS (SELECT FROM iam.membership m WHERE m.tenant_id=p_tenant) THEN
        PERFORM iam._bootstrap_first_owner(p_tenant, root, at, a.actor_id);
    END IF;
    SET CONSTRAINTS sas.independent_class_requires_provisioning IMMEDIATE; SET CONSTRAINTS sas.independent_class_requires_provisioning DEFERRED;
    RETURN QUERY SELECT p_tenant, cid, 'INDEPENDENT'::text, false;
END $$;

-- api.publish_platform_plan: latest definition 044_platform_commercial_lifecycle.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.publish_platform_plan(p_subject text, p_plan_key text, p_revision text, p_capability_keys text[], p_term_kind text,
    p_price text, p_currency text, p_effective_from timestamptz, p_review_id uuid, p_billing_interval text, p_price_basis text,
    p_free_statement text, p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); prior sas.plan_publication; pid uuid:=gen_random_uuid(); at timestamptz; pr numeric; rev bigint;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO a FROM api._platform_actor(p_subject,'PublishPlatformPlan');
    PERFORM sas.resource_admission('PublishPlatformPlan');   -- 054 F4: after authority, before any effect (K-4 step 4)
    IF p_plan_key IS NULL OR p_plan_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR p_revision IS NULL OR p_revision COLLATE "C" !~ '^[0-9]{1,18}$'
       OR p_capability_keys IS NULL OR cardinality(p_capability_keys)<1 OR EXISTS (SELECT FROM unnest(p_capability_keys) k WHERE k IS NULL OR k COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$')
       OR (SELECT count(DISTINCT k) FROM unnest(p_capability_keys) k)<>cardinality(p_capability_keys)
       OR p_term_kind IS NULL OR p_term_kind NOT IN ('FREE','PAID_CANDIDATE') OR p_price IS NULL OR p_price COLLATE "C" !~ '^(0|[1-9][0-9]{0,17})(\.[0-9]{1,8})?$'
       OR p_currency IS NULL OR p_currency COLLATE "C" !~ '^[A-Z]{3}$'
       OR p_billing_interval IS NULL OR p_billing_interval NOT IN ('MONTH','YEAR','NONE') OR p_price_basis IS NULL OR p_price_basis NOT IN ('FIXED_TERM','SEAT_TERM','USAGE_TIER')
       OR p_effective_from IS NULL OR NOT isfinite(p_effective_from) OR p_free_statement NOT IN ('NO_PAYABLE','ZERO_INFORMATIONAL')
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'plan_request_invalid' USING ERRCODE='23514'; END IF;
    pr := p_price::numeric; rev := p_revision::bigint;
    -- Floors (not switches): FREE price exactly zero; PAID_CANDIDATE never zero; a paid candidate has no free statement; held capabilities never in a plan.
    IF (p_term_kind='FREE' AND pr<>0) OR (p_term_kind='PAID_CANDIDATE' AND (pr<=0 OR p_billing_interval='NONE')) THEN
        RAISE EXCEPTION 'plan_price_floor' USING ERRCODE='23514'; END IF;
    IF p_term_kind='PAID_CANDIDATE' AND p_free_statement IS NOT NULL THEN RAISE EXCEPTION 'free_statement_only_on_free_plan' USING ERRCODE='23514'; END IF;
    IF p_capability_keys && ARRAY['A-01.01','E-10.02','G-02.05','I-06.07'] THEN
        RAISE EXCEPTION 'HELD: held capability cannot be published in a plan' USING ERRCODE='55000'; END IF;
    h := api._plan_request_digest(p_plan_key,p_revision,p_capability_keys,p_term_kind,p_price,p_currency,p_effective_from,p_billing_interval,p_price_basis,p_free_statement);
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.plan_publication:'||p_idempotency_key, 0));
    SELECT * INTO prior FROM sas.plan_publication x WHERE x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.publisher_id<>a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.plan_version_id, 'PUBLISHED_CANDIDATE'::text, ARRAY[prior.plan_version_id], true; RETURN;
    END IF;
    at := clock_timestamp();
    IF p_effective_from < at - interval '5 seconds' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    PERFORM api._require_platform_review(p_review_id,'PublishPlatformPlan',h,a.actor_id,'plan_review_not_independent_approval_of_this_request');
    IF EXISTS (SELECT FROM sas.plan_publication x WHERE x.review_id=p_review_id) THEN RAISE EXCEPTION 'plan_review_already_consumed' USING ERRCODE='23505'; END IF;
    INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,effective_to,term_kind,price_basis,billing_interval,price)
      VALUES (pid,rev,at,at,p_plan_key,
        CASE WHEN p_term_kind='FREE' THEN 0 WHEN p_billing_interval='MONTH' THEN pr ELSE round(pr/12,8) END,
        p_currency,
        jsonb_build_object('family','PLATFORM_PLAN','schema_version','CR-B02-M044/platform_plan/v1','artifact_hash',h,
          'effective_from',api._instant(p_effective_from),
          'parameters',jsonb_build_object('plan_key',p_plan_key,'capability_keys',(SELECT jsonb_agg(k ORDER BY k) FROM unnest(p_capability_keys) k),
            'limits_ref',NULL,'term_rule_ref',NULL,'price_rule_ref',NULL,          -- B-7: not in the /274 request; explicit nulls
            'free_first',p_term_kind='FREE','free_statement',p_free_statement)),
        rev,p_effective_from,NULL,p_term_kind,p_price_basis,p_billing_interval,pr);
    INSERT INTO sas.plan_publication VALUES (pid,a.actor_id,a.grant_id,p_review_id,p_idempotency_key,h,at);
    RETURN QUERY SELECT pid, 'PUBLISHED_CANDIDATE'::text, ARRAY[pid], false;
END $$;

-- api.issue_platform_invoice: latest definition 044_platform_commercial_lifecycle.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.issue_platform_invoice(p_subject text, p_subscription_tenant uuid, p_subscription uuid, p_period_start timestamptz, p_period_end timestamptz,
    p_invoice_key text, p_review_id uuid, p_issuer_entity_id uuid, p_invoice_basis_version_id uuid)
RETURNS TABLE (subject_ref uuid, state text, effect_refs uuid[], reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; s sas.platform_subscription; p sas.plan_version; fs text;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    SELECT * INTO a FROM api._platform_actor(p_subject,'IssuePlatformInvoice');
    PERFORM sas.resource_admission('IssuePlatformInvoice');   -- 054 F4: after authority, before any effect (K-4 step 4)
    IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end<=p_period_start OR p_invoice_key IS NULL OR p_invoice_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_review_id IS NULL OR p_issuer_entity_id IS NULL OR p_invoice_basis_version_id IS NULL THEN
        RAISE EXCEPTION 'invoice_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO s FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_subscription_tenant,p_subscription);
    IF NOT FOUND THEN RAISE EXCEPTION 'subscription_not_found' USING ERRCODE='23503'; END IF;
    SELECT * INTO p FROM sas.plan_version x WHERE x.id=s.plan_version_id;
    IF p.term_kind='FREE' THEN
        -- D-04 (Owner): the plan VERSION's own parameter selects the document. No default: a version without it is refused.
        fs := p.definition->'parameters'->>'free_statement';
        IF fs IS NULL THEN RAISE EXCEPTION 'free_statement_not_configured' USING ERRCODE='23514'; END IF;
        IF fs='ZERO_INFORMATIONAL' THEN
            RAISE EXCEPTION 'HELD: zero informational statement needs an issuer binding; no issuer binding writer is admitted (B-8)' USING ERRCODE='55000'; END IF;
        RETURN QUERY SELECT NULL::uuid,'NOT_APPLICABLE'::text,'{}'::uuid[],'FREE plan: no payable, no document (D-04 NO_PAYABLE)'::text; RETURN;
    END IF;
    IF NOT sas.activation_lane_active('COMMERCIAL_BILLING', clock_timestamp()) THEN
        RAISE EXCEPTION 'HELD: COMMERCIAL_BILLING lane is not ACTIVE' USING ERRCODE='55000'; END IF;
    RAISE EXCEPTION 'HELD: issuer binding and FIN/PAY posting not admitted (B-8, B-9)' USING ERRCODE='55000';
END $$;

-- api.record_platform_settlement: latest definition 044_platform_commercial_lifecycle.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.record_platform_settlement(p_subject text, p_tenant uuid, p_platform_invoice_id uuid, p_amount text, p_currency text, p_settlement_kind text,
    p_evidence_id uuid, p_source_key text, p_review_id uuid, p_issuer_entity_id uuid, p_settlement_channel text, p_original_settlement_id uuid)
RETURNS TABLE (subject_ref uuid, state text, effect_refs uuid[], reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM api._platform_actor(p_subject,'RecordPlatformSettlement');
    PERFORM sas.resource_admission('RecordPlatformSettlement');   -- 054 F4: after authority, before any effect (K-4 step 4)
    IF p_platform_invoice_id IS NULL OR p_amount IS NULL OR p_amount COLLATE "C" !~ '^(0|[1-9][0-9]{0,17})(\.[0-9]{1,8})?$' OR p_currency IS NULL OR p_currency COLLATE "C" !~ '^[A-Z]{3}$'
       OR p_evidence_id IS NULL OR p_source_key IS NULL OR p_source_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR p_review_id IS NULL OR p_issuer_entity_id IS NULL
       OR p_settlement_kind IS NULL OR NOT coalesce(
            (p_settlement_kind='VERIFIED_RECEIPT' AND p_settlement_channel IN ('CASH','MANUAL_BANK','PROVIDER') AND p_original_settlement_id IS NULL)
         OR (p_settlement_kind='VERIFIED_REFUND' AND p_settlement_channel IN ('CASH','MANUAL_BANK','PROVIDER') AND p_original_settlement_id IS NOT NULL)
         OR (p_settlement_kind='CREDIT_NOTE' AND p_settlement_channel IS NULL AND p_original_settlement_id IS NULL), false) THEN
        RAISE EXCEPTION 'settlement_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_amount::numeric=0 THEN RAISE EXCEPTION 'settlement_amount_must_be_positive (FREE yields no payable)' USING ERRCODE='23514'; END IF;
    -- Channel switch (D-05). PROVIDER needs the PROVIDER lane; CASH/MANUAL_BANK/CREDIT_NOTE need the COMMERCIAL_BILLING lane. With the lanes ON
    -- (synthetic only) the next prerequisite refuses: no platform invoice can exist, and issuer posting is not admitted (B-8, B-9).
    IF p_settlement_channel='PROVIDER' AND NOT sas.activation_lane_active('PROVIDER', clock_timestamp()) THEN
        RAISE EXCEPTION 'HELD: PROVIDER lane is not ACTIVE (no activated adapter)' USING ERRCODE='55000'; END IF;
    IF NOT sas.activation_lane_active('COMMERCIAL_BILLING', clock_timestamp()) THEN
        RAISE EXCEPTION 'HELD: COMMERCIAL_BILLING lane is not ACTIVE' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.platform_invoice i WHERE (i.tenant_id,i.id)=(p_tenant,p_platform_invoice_id)) THEN
        RAISE EXCEPTION 'platform_invoice_not_found' USING ERRCODE='23503'; END IF;
    RAISE EXCEPTION 'HELD: settlement posting to issuer legal books not admitted (B-9)' USING ERRCODE='55000';
END $$;

-- api.renew_platform_subscription: latest definition 044_platform_commercial_lifecycle.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.renew_platform_subscription(p_subject text, p_tenant uuid, p_subscription uuid, p_plan uuid, p_term_end timestamptz,
    p_expected_version bigint, p_review_id uuid, p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, renewal_kind text, effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); prior sas.platform_subscription_renewal; at timestamptz; s sas.platform_subscription; p sas.plan_version; ts text; st text;
        last sas.subscription_term_history; start_at timestamptz; kind text; tid uuid:=gen_random_uuid(); eff jsonb; k text; eid uuid; ids uuid[]; sc uuid;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_subscription IS NULL OR p_plan IS NULL OR p_term_end IS NULL OR NOT isfinite(p_term_end) OR p_expected_version IS NULL
       OR p_expected_version<1 OR p_review_id IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'platform_renewal_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO a FROM api._platform_actor(p_subject, 'RenewPlatformSubscription');
    PERFORM sas.resource_admission('RenewPlatformSubscription');   -- 054 F4: after authority, before any effect (K-4 step 4)
    h := api._platform_renewal_digest(p_tenant, p_subscription, p_plan, p_term_end, p_expected_version);
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.platform_subscription_renewal:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM sas.platform_subscription_renewal x WHERE x.tenant_id=p_tenant AND x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT coalesce(array_agg((e->>'id')::uuid),'{}') INTO ids FROM jsonb_array_elements(prior.effect_refs) e;
        RETURN QUERY SELECT prior.subscription_id, (SELECT x.state FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,prior.subscription_id)),
                            prior.renewal_kind, ids, true; RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.platform_subscription:'||p_tenant::text, 0));
    at := clock_timestamp();
    PERFORM api._require_platform_review(p_review_id,'RenewPlatformSubscription',h,a.actor_id,'platform_renewal_review_not_independent_approval_of_this_request');
    IF EXISTS (SELECT FROM sas.platform_subscription_renewal x WHERE x.review_id=p_review_id) THEN
        RAISE EXCEPTION 'platform_renewal_review_already_consumed' USING ERRCODE='23505'; END IF;
    IF sas.current_tenant_class(p_tenant, at) IS DISTINCT FROM 'INDEPENDENT' THEN
        RAISE EXCEPTION 'HELD: platform subscription requires a current INDEPENDENT tenant class' USING ERRCODE='55000'; END IF;
    SELECT t.state INTO ts FROM sas.tenant t WHERE t.id=p_tenant;
    IF ts IS DISTINCT FROM 'SUSPENDED' THEN
        RAISE EXCEPTION 'HELD: the platform renewal branch serves only a SUSPENDED tenant; an ACTIVE tenant renews through TransitionPlatformSubscription' USING ERRCODE='55000'; END IF;
    SELECT * INTO s FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'subscription_not_found' USING ERRCODE='23503'; END IF;
    IF s.version<>p_expected_version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    -- A renewal never reactivates a cancelled or suspended subscription (its span having ended changes nothing): that is the tenant's own
    -- RESUME_FREE or a new subscription, never this branch.
    IF s.state IN ('CANCELLED','SUSPENDED') THEN
        RAISE EXCEPTION 'platform_renewal_refused_for_a_cancelled_or_suspended_subscription' USING ERRCODE='23514'; END IF;
    -- CONTINUE while the subscription is ACTIVE now; LAPSED only when its last recorded term is an ACTIVE term that has ended (EXPIRED).
    st := sas.subscription_state_at(p_tenant, p_subscription, at);
    SELECT * INTO last FROM sas.subscription_term_history x WHERE x.tenant_id=p_tenant AND x.subscription_id=p_subscription AND x.state='ACTIVE'
       ORDER BY x.term_end DESC, x.effective_at DESC LIMIT 1;
    IF st='ACTIVE' THEN
        kind := 'CONTINUE';
        SELECT max(x.term_end) INTO start_at FROM sas.subscription_term_history x WHERE x.tenant_id=p_tenant AND x.subscription_id=p_subscription
           AND x.state IN ('ACTIVE','SUSPENDED') AND x.term_end>at;
    ELSIF st='EXPIRED' THEN
        kind := 'LAPSED'; start_at := at;
    ELSE
        RAISE EXCEPTION 'platform_renewal_requires_an_active_or_lapsed_term' USING ERRCODE='23514';
    END IF;
    IF p_plan<>last.plan_version_id THEN
        RAISE EXCEPTION 'HELD: a renewal onto another plan version is a future-effective plan change (B-14)' USING ERRCODE='55000'; END IF;
    IF p_term_end<=start_at THEN RAISE EXCEPTION 'platform_renewal_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO p FROM sas.published_plan(p_plan, start_at);
    IF p.id IS NULL THEN RAISE EXCEPTION 'plan_not_published_or_not_effective' USING ERRCODE='23514'; END IF;
    IF p.term_kind<>'FREE' OR p.price<>0 THEN RAISE EXCEPTION 'free_transition_requires_zero_price_plan' USING ERRCODE='23514'; END IF;
    SELECT r.id INTO sc FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='TENANT' AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to)
     ORDER BY r.valid_from DESC LIMIT 1;
    IF sc IS NULL THEN RAISE EXCEPTION 'tenant_not_active_with_root' USING ERRCODE='23503'; END IF;
    IF sas.tenant_live_term_overlaps(p_tenant, start_at, p_term_end) THEN
        RAISE EXCEPTION 'tenant_has_an_overlapping_subscription_term' USING ERRCODE='23514'; END IF;
    UPDATE sas.platform_subscription x SET version=x.version+1, updated_at=at,
           plan_version_id=CASE WHEN kind='LAPSED' THEN p_plan ELSE x.plan_version_id END,
           term_start=CASE WHEN kind='LAPSED' THEN start_at ELSE x.term_start END,
           term_end=CASE WHEN kind='LAPSED' THEN p_term_end ELSE x.term_end END,
           state=CASE WHEN kind='LAPSED' THEN 'ACTIVE' ELSE x.state END
     WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription);
    INSERT INTO sas.subscription_term_history (id,tenant_id,subscription_id,plan_version_id,term_start,term_end,state,terms_hash,effective_at,review_id,platform_review_id)
      VALUES (tid,p_tenant,p_subscription,p_plan,start_at,p_term_end,'ACTIVE',p.definition->>'artifact_hash',at,NULL,p_review_id);
    eff := jsonb_build_array(jsonb_build_object('kind','sas.subscription_term_history','id',tid::text));
    FOR k IN SELECT x FROM jsonb_array_elements_text(p.definition->'parameters'->'capability_keys') x ORDER BY 1 LOOP
        IF EXISTS (SELECT FROM sas.entitlement e WHERE e.tenant_id=p_tenant AND e.scope_id=sc AND e.capability_key=k AND e.entitlement_source='PLAN'
                   AND e.state<>'VOID' AND e.valid_from<p_term_end AND start_at<coalesce(e.valid_to,'infinity')) THEN
            RAISE EXCEPTION 'capability_already_entitled_by_another_subscription' USING ERRCODE='23514'; END IF;
        eid := gen_random_uuid();
        INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
          VALUES (eid,p_tenant,1,at,at,p_plan,k,start_at,p_term_end,'ACTIVE','PLAN',sc,'RenewPlatformSubscription '||kind,NULL,tid,NULL);
        eff := eff || jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',eid::text));
    END LOOP;
    INSERT INTO sas.platform_subscription_renewal VALUES (gen_random_uuid(),p_tenant,p_subscription,tid,kind,ts,a.actor_id,a.grant_id,p_review_id,p_idempotency_key,h,eff,at);
    SELECT array_agg((e->>'id')::uuid) INTO ids FROM jsonb_array_elements(eff) e;
    SET CONSTRAINTS sas.plan_entitlement_requires_transition IMMEDIATE; SET CONSTRAINTS sas.plan_entitlement_requires_transition DEFERRED;   -- run the commit-time check now, as the definer
    RETURN QUERY SELECT p_subscription, (SELECT x.state FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription)), kind, ids, false;
END $$;

-- api.transition_platform_subscription: latest definition 044_platform_commercial_lifecycle.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.transition_platform_subscription(p_subject text, p_tenant uuid, p_scope uuid, p_subscription uuid, p_transition text,
    p_plan uuid, p_term_start timestamptz, p_term_end timestamptz, p_review uuid, p_policy_version_id uuid, p_expected_version bigint,
    p_commercial_review uuid, p_change_effective_at timestamptz, p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; dg char(64); h char(64); prior sas.subscription_transition; at timestamptz; s sas.platform_subscription; p sas.plan_version; c record;
        cur sas.subscription_term_history; tid uuid:=gen_random_uuid(); eff jsonb; k text; eid uuid; newstate text; cut timestamptz; ids uuid[];
        span_end timestamptz; v uuid; ins_end timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_transition IS NULL OR p_transition NOT IN ('ACTIVATE_FREE','RENEW_FREE','SUSPEND','RESUME_FREE','CANCEL','PROPOSE_PAID','ACTIVATE_PAID','RENEW_PAID','RESUME_PAID','SCHEDULE_PLAN_CHANGE')
       OR p_subscription IS NULL OR p_plan IS NULL OR p_review IS NULL OR p_policy_version_id IS NULL OR p_expected_version IS NULL OR p_expected_version<0
       OR p_term_start IS NULL OR p_term_end IS NULL OR NOT isfinite(p_term_start) OR NOT isfinite(p_term_end) OR p_term_end<=p_term_start
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR (p_transition IN ('ACTIVATE_PAID','RENEW_PAID','RESUME_PAID') AND p_commercial_review IS NULL)
       OR (p_transition='SCHEDULE_PLAN_CHANGE' AND p_change_effective_at IS NULL) THEN
        RAISE EXCEPTION 'subscription_request_invalid' USING ERRCODE='23514'; END IF;
    dg := api._subscription_transition_digest(p_tenant,p_subscription,p_transition,p_plan,p_term_start,p_term_end,p_expected_version,p_commercial_review,p_change_effective_at);
    h := api._payload_hash(jsonb_build_object('digest',dg,'term_start',api._instant(p_term_start),'review_id',p_review,'policy_version_id',p_policy_version_id));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'TransitionPlatformSubscription');
    IF NOT EXISTS (SELECT FROM iam.scope_registry r WHERE (r.tenant_id,r.id)=(p_tenant,p_scope) AND r.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'subscription_requires_tenant_root_scope' USING ERRCODE='42501'; END IF;
    PERFORM sas.resource_admission('TransitionPlatformSubscription');   -- 054 F4: after authority, before any effect (K-4 step 4)
    -- Paid and scheduled branches (B-8, B-9, B-14): exact named refusal in prerequisite order. Nothing is written, no access changes.
    IF p_transition IN ('ACTIVATE_PAID','RENEW_PAID','RESUME_PAID') THEN
        IF NOT sas.activation_lane_active('COMMERCIAL_BILLING', clock_timestamp()) THEN
            RAISE EXCEPTION 'HELD: COMMERCIAL_BILLING lane is not ACTIVE' USING ERRCODE='55000'; END IF;
        RAISE EXCEPTION 'HELD: no admitted issuer binding / commercial activation review writer (B-8)' USING ERRCODE='55000';
    END IF;
    IF p_transition='SCHEDULE_PLAN_CHANGE' THEN
        RAISE EXCEPTION 'HELD: no selected executor applies a future-effective plan change (B-14)' USING ERRCODE='55000'; END IF;
    -- Restore inertness (B-1): a transition that creates or extends commercial state needs THIS database's live synthetic marker. SUSPEND and
    -- CANCEL only remove access and stay available.
    IF p_transition IN ('ACTIVATE_FREE','RENEW_FREE','RESUME_FREE','PROPOSE_PAID') AND sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: platform commercial state requires the live synthetic marker' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.subscription_transition:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM sas.subscription_transition x WHERE x.tenant_id=p_tenant AND x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT coalesce(array_agg((e->>'id')::uuid),'{}') INTO ids FROM jsonb_array_elements(prior.effect_refs) e;
        RETURN QUERY SELECT prior.subscription_id, (SELECT x.state FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,prior.subscription_id)), ids, true;
        RETURN;
    END IF;
    -- C-275: every subscription write of a tenant is serialized (the tenant-wide live-term check below then reads committed state).
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.platform_subscription:'||p_tenant::text, 0));
    at := clock_timestamp();
    -- Floor: owned tenants are never subscribers; their entitlement never depends on a commercial subscription.
    IF sas.current_tenant_class(p_tenant, at) IS DISTINCT FROM 'INDEPENDENT' THEN
        RAISE EXCEPTION 'HELD: platform subscription requires a current INDEPENDENT tenant class' USING ERRCODE='55000'; END IF;
    SELECT * INTO p FROM sas.published_plan(p_plan, greatest(p_term_start, at - interval '5 seconds'));
    IF p.id IS NULL THEN RAISE EXCEPTION 'plan_not_published_or_not_effective' USING ERRCODE='23514'; END IF;
    IF p_transition<>'PROPOSE_PAID' AND (p.term_kind<>'FREE' OR p.price<>0) THEN RAISE EXCEPTION 'free_transition_requires_zero_price_plan' USING ERRCODE='23514'; END IF;
    IF p_transition='PROPOSE_PAID' AND p.term_kind<>'PAID_CANDIDATE' THEN RAISE EXCEPTION 'paid_proposal_requires_paid_candidate' USING ERRCODE='23514'; END IF;
    SELECT * INTO s FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription) FOR UPDATE;
    IF coalesce(s.version,0)<>p_expected_version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    -- The current row: of the rows covering now, the one recorded last (as sas.subscription_state_at). The live span ends at the latest end of
    -- a live row of this subscription: an already made renewal extends it.
    SELECT * INTO cur FROM sas.subscription_term_history x WHERE x.tenant_id=p_tenant AND x.subscription_id=p_subscription AND x.state<>'PROPOSED'
       AND x.term_start<=at AND at<x.term_end ORDER BY x.effective_at DESC, x.term_start DESC LIMIT 1;
    SELECT max(x.term_end) INTO span_end FROM sas.subscription_term_history x WHERE x.tenant_id=p_tenant AND x.subscription_id=p_subscription
       AND x.state IN ('ACTIVE','SUSPENDED') AND x.term_end>at;
    CASE p_transition
    WHEN 'ACTIVATE_FREE' THEN
        IF s.id IS NOT NULL AND coalesce(cur.state,'NONE') IN ('ACTIVE','SUSPENDED') THEN RAISE EXCEPTION 'subscription_already_active' USING ERRCODE='23514'; END IF;
        PERFORM api._live_instant(p_term_start, at); newstate:='ACTIVE'; ins_end:=p_term_end;
    WHEN 'RENEW_FREE' THEN
        -- A renewal continues the live span exactly where it ends, on the SAME plan version. Another plan is a future-effective plan change (B-14).
        IF cur.state IS DISTINCT FROM 'ACTIVE' OR p_term_start IS DISTINCT FROM span_end THEN RAISE EXCEPTION 'renewal_must_continue_the_active_term' USING ERRCODE='23514'; END IF;
        IF p_plan<>cur.plan_version_id THEN
            RAISE EXCEPTION 'HELD: a renewal onto another plan version is a future-effective plan change (B-14)' USING ERRCODE='55000'; END IF;
        newstate:='ACTIVE'; ins_end:=p_term_end;
    WHEN 'RESUME_FREE' THEN
        -- RESUME_FREE restores exactly the suspended span: from the resumption instant to the end of the SUSPENDED row (which a suspension
        -- extended over every renewal it voided). The approval binds that end; a different end or plan is refused.
        IF cur.state IS DISTINCT FROM 'SUSPENDED' THEN RAISE EXCEPTION 'resume_requires_suspended' USING ERRCODE='23514'; END IF;
        IF p_term_end<>cur.term_end OR p_plan<>cur.plan_version_id THEN RAISE EXCEPTION 'resume_restores_exactly_the_suspended_span' USING ERRCODE='23514'; END IF;
        PERFORM api._live_instant(p_term_start, at); newstate:='ACTIVE'; ins_end:=p_term_end;
    WHEN 'SUSPEND' THEN
        IF cur.state IS DISTINCT FROM 'ACTIVE' THEN RAISE EXCEPTION 'suspend_requires_active' USING ERRCODE='23514'; END IF;
        PERFORM api._live_instant(p_term_start, at); newstate:='SUSPENDED'; ins_end:=span_end;
    WHEN 'CANCEL' THEN
        IF coalesce(cur.state,'NONE') NOT IN ('ACTIVE','SUSPENDED') THEN RAISE EXCEPTION 'cancel_requires_active_or_suspended' USING ERRCODE='23514'; END IF;
        PERFORM api._live_instant(p_term_start, at); newstate:='CANCELLED'; ins_end:=span_end;
    WHEN 'PROPOSE_PAID' THEN newstate:='PROPOSED'; ins_end:=p_term_end;     -- a proposal never changes access; a new subscription starts (and stays) PROPOSED
    END CASE;
    -- A cut-over (inside the live tolerance, so never after now and never at or after the current row's end) must also fall after the current
    -- row's start: the narrowed row keeps a non-empty term.
    IF p_transition IN ('SUSPEND','CANCEL','RESUME_FREE') AND p_term_start<=cur.term_start THEN
        RAISE EXCEPTION 'cut_over_must_follow_the_current_term_start' USING ERRCODE='23514'; END IF;
    -- A suspension or cancellation covers the WHOLE live span (the current term and every already made renewal); its approval binds that end.
    IF newstate IN ('SUSPENDED','CANCELLED') AND (p_term_end IS DISTINCT FROM span_end OR p_plan<>cur.plan_version_id) THEN
        RAISE EXCEPTION 'cut_over_must_keep_term_end_and_plan' USING ERRCODE='23514'; END IF;
    -- Independent, single-use approval of the exact transition (requester and every approver differ from the executing actor).
    SELECT * INTO c FROM api._consume_effect_approval(p_subject, p_tenant, p_scope, 'TransitionPlatformSubscription', p_review, p_policy_version_id, dg);
    eff := jsonb_build_array(jsonb_build_object('kind','sas.subscription_term_history','id',tid::text));
    IF p_transition IN ('SUSPEND','CANCEL','RESUME_FREE') THEN
        cut := p_term_start;
        -- the current live row ends at the cut (with its PLAN entitlements)
        UPDATE sas.subscription_term_history x SET term_end=cut WHERE (x.tenant_id,x.id)=(p_tenant,cur.id);
        UPDATE sas.entitlement e SET valid_to=cut, version=e.version+1, updated_at=at
         WHERE e.tenant_id=p_tenant AND e.entitlement_source='PLAN' AND e.subscription_term_history_id=cur.id AND e.state='ACTIVE' AND e.valid_to>cut;
    END IF;
    IF p_transition IN ('SUSPEND','CANCEL') THEN
        -- every not-yet-started ACTIVE term (an already made renewal) is voided with its PLAN entitlements: nothing outlives the cut-over
        FOR v IN SELECT x.id FROM sas.subscription_term_history x WHERE x.tenant_id=p_tenant AND x.subscription_id=p_subscription AND x.state='ACTIVE'
                   AND x.term_start>=cut AND x.id<>cur.id ORDER BY x.term_start LOOP
            UPDATE sas.subscription_term_history x SET state='CANCELLED' WHERE (x.tenant_id,x.id)=(p_tenant,v);
            eff := eff || jsonb_build_array(jsonb_build_object('kind','sas.subscription_term_history','id',v::text,'change','VOIDED'));
            FOR eid IN UPDATE sas.entitlement e SET state='VOID', version=e.version+1, updated_at=at
                        WHERE e.tenant_id=p_tenant AND e.entitlement_source='PLAN' AND e.subscription_term_history_id=v AND e.state='ACTIVE' RETURNING e.id LOOP
                eff := eff || jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',eid::text,'change','VOIDED'));
            END LOOP;
        END LOOP;
    END IF;
    IF newstate IN ('ACTIVE','SUSPENDED') AND sas.tenant_live_term_overlaps(p_tenant, p_term_start, ins_end) THEN
        RAISE EXCEPTION 'tenant_has_an_overlapping_subscription_term' USING ERRCODE='23514'; END IF;
    IF s.id IS NULL THEN
        INSERT INTO sas.platform_subscription (id,tenant_id,version,created_at,updated_at,plan_version_id,term_start,term_end,state)
          VALUES (p_subscription,p_tenant,1,at,at,p_plan,p_term_start,ins_end,newstate);
    ELSE
        -- The row carries the CURRENT period. A proposal and a renewal (a future term) do not switch it before they start (invoicing reads it).
        UPDATE sas.platform_subscription x SET version=x.version+1, updated_at=at,
               plan_version_id=CASE WHEN p_transition IN ('PROPOSE_PAID','RENEW_FREE') THEN x.plan_version_id ELSE p_plan END,
               term_start=CASE WHEN p_transition IN ('PROPOSE_PAID','RENEW_FREE') THEN x.term_start ELSE p_term_start END,
               term_end=CASE WHEN p_transition IN ('PROPOSE_PAID','RENEW_FREE') THEN x.term_end ELSE ins_end END,
               state=CASE WHEN p_transition IN ('PROPOSE_PAID','RENEW_FREE') THEN x.state ELSE newstate END
         WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription);
    END IF;
    INSERT INTO sas.subscription_term_history (id,tenant_id,subscription_id,plan_version_id,term_start,term_end,state,terms_hash,effective_at,review_id)
      VALUES (tid,p_tenant,p_subscription,p_plan,p_term_start,ins_end,newstate,p.definition->>'artifact_hash',at,p_review);
    IF newstate='ACTIVE' THEN
        FOR k IN SELECT x FROM jsonb_array_elements_text(p.definition->'parameters'->'capability_keys') x ORDER BY 1 LOOP
            IF EXISTS (SELECT FROM sas.entitlement e WHERE e.tenant_id=p_tenant AND e.scope_id=p_scope AND e.capability_key=k AND e.entitlement_source='PLAN'
                       AND e.state<>'VOID' AND e.valid_from<ins_end AND p_term_start<coalesce(e.valid_to,'infinity')) THEN
                RAISE EXCEPTION 'capability_already_entitled_by_another_subscription' USING ERRCODE='23514'; END IF;
            eid := gen_random_uuid();
            INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
              VALUES (eid,p_tenant,1,at,at,p_plan,k,p_term_start,ins_end,'ACTIVE','PLAN',p_scope,'TransitionPlatformSubscription '||p_transition,NULL,tid,NULL);
            eff := eff || jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',eid::text));
        END LOOP;
    END IF;
    INSERT INTO sas.subscription_transition VALUES (gen_random_uuid(),p_tenant,p_subscription,p_transition,tid,p_review,p_policy_version_id,c.enforcement_id,
        w.actor_id,w.authority_decision_id,p_idempotency_key,h,eff,at);
    SELECT array_agg((e->>'id')::uuid) INTO ids FROM jsonb_array_elements(eff) e;
    SET CONSTRAINTS sas.plan_entitlement_requires_transition IMMEDIATE; SET CONSTRAINTS sas.plan_entitlement_requires_transition DEFERRED;   -- run the commit-time check now, as the definer
    RETURN QUERY SELECT p_subscription, (SELECT x.state FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription)), ids, false;
END $$;

-- api.transition_activation_lane: latest definition 044_platform_commercial_lifecycle.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.transition_activation_lane(p_subject text, p_lane text, p_state text, p_expected_revision bigint, p_review_id uuid, p_idempotency_key text)
RETURNS TABLE (lane_policy_version_id uuid, lane_key text, state text, revision bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE mk uuid; a record; h char(64); prior sas.synthetic_lane_transition; at timestamptz; rev bigint; vid uuid:=gen_random_uuid(); v sas.activation_policy_version;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'TransitionActivationLane has no admitted executable producer' USING ERRCODE='55000'; END IF;
    IF p_lane IS NULL OR p_lane NOT IN ('INDEPENDENT_ONBOARDING','COMMERCIAL_BILLING','PROVIDER') THEN
        RAISE EXCEPTION 'HELD: no synthetic producer for this lane' USING ERRCODE='55000'; END IF;
    IF p_state IS NULL OR p_state NOT IN ('DISABLED','ACTIVE','SUSPENDED') OR p_review_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision<0
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'lane_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO a FROM api._platform_actor(p_subject, 'TransitionActivationLane');
    PERFORM sas.resource_admission('TransitionActivationLane');   -- 054 F4: after authority, before any effect (K-4 step 4)
    h := api._lane_request_digest(p_lane, p_state, p_expected_revision);
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.activation_policy_version:'||p_lane, 0));
    SELECT * INTO prior FROM sas.synthetic_lane_transition x WHERE x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO v FROM sas.activation_policy_version x WHERE x.id=prior.lane_policy_version_id;
        RETURN QUERY SELECT v.id, v.lane_key, v.state, v.revision, true; RETURN;
    END IF;
    SELECT coalesce(max(x.revision),0) INTO rev FROM sas.activation_policy_version x WHERE x.policy_key='synthetic:'||p_lane;
    IF rev<>p_expected_revision THEN RAISE EXCEPTION 'stale_expected_revision' USING ERRCODE='40001'; END IF;
    PERFORM api._require_platform_review(p_review_id,'TransitionActivationLane',h,a.actor_id,'lane_review_not_independent_synthetic_approval');
    IF EXISTS (SELECT FROM sas.synthetic_lane_transition x WHERE x.review_id=p_review_id) THEN
        RAISE EXCEPTION 'lane_review_already_consumed' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    rev := rev+1;
    INSERT INTO sas.activation_policy_version (id,policy_key,revision,lane_key,state,effective_from,effective_to,review_id,release_manifest_hash,scope_ref,registered_scope_id,platform_review_id,migration_version)
      VALUES (vid,'synthetic:'||p_lane,rev,p_lane,p_state,at,NULL,p_review_id,h,NULL,NULL,NULL,NULL);
    INSERT INTO sas.synthetic_lane_transition VALUES (vid,mk,a.actor_id,a.grant_id,p_review_id,p_idempotency_key,h,at);
    SET CONSTRAINTS sas.lane_requires_basis IMMEDIATE; SET CONSTRAINTS sas.lane_requires_basis DEFERRED;   -- run the commit-time check now, as the definer
    RETURN QUERY SELECT vid, p_lane, p_state, rev, false;
END $$;

-- api.review_platform_command: latest definition 044_platform_commercial_lifecycle.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.review_platform_command(p_subject text, p_action text, p_request_digest text, p_decision text, p_reason text, p_valid_until timestamptz)
RETURNS TABLE (review_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; rid uuid:=gen_random_uuid(); cap text; at timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    cap := api._platform_review_capability(p_action);
    at := clock_timestamp();
    IF cap IS NULL OR p_request_digest IS NULL OR p_request_digest COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_decision IS NULL OR p_decision NOT IN ('APPROVE','REJECT')
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000
       OR p_valid_until IS NULL OR NOT isfinite(p_valid_until) OR p_valid_until<=at OR p_valid_until>at+interval '24 hours' THEN
        RAISE EXCEPTION 'platform_review_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO a FROM api._platform_actor(p_subject, cap);
    PERFORM sas.resource_admission(p_action);   -- 054 F4: after authority, before any effect (K-4 step 4)
    INSERT INTO sas.platform_command_review VALUES (rid,p_action,p_request_digest,a.actor_id,a.grant_id,p_decision,p_reason,at,p_valid_until);
    RETURN QUERY SELECT rid;
END $$;

-- api.platform_grant_support: latest definition 047_platform_support_branch.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.platform_grant_support(p_subject text, p_tenant uuid, p_support_principal uuid, p_support_scope uuid,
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
    PERFORM sas.resource_admission('GrantSupport');   -- 054 F4: after authority, before any effect (K-4 step 4)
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

-- api.platform_revoke_support: latest definition 047_platform_support_branch.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.platform_revoke_support(p_subject text, p_tenant uuid, p_support_grant uuid, p_reason text, p_idempotency_key text)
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
    PERFORM sas.resource_admission('RevokeSupport');   -- 054 F4: after authority, before any effect (K-4 step 4)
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

-- api.consent_platform_support: latest definition 047_platform_support_branch.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.consent_platform_support(p_subject text, p_tenant uuid, p_scope uuid, p_support_principal uuid, p_support_scope uuid,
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
    PERFORM sas.resource_admission('ConsentPlatformSupport');   -- 054 F4: after authority, before any effect (K-4 step 4)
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

-- api.withdraw_platform_support_consent: latest definition 047_platform_support_branch.sql, verbatim except the admission line.
CREATE OR REPLACE FUNCTION api.withdraw_platform_support_consent(p_subject text, p_tenant uuid, p_scope uuid, p_consent uuid, p_reason text)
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
    PERFORM sas.resource_admission('WithdrawPlatformSupportConsent');   -- 054 F4: after authority, before any effect (K-4 step 4)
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

-- ---------------------------------------------------------------- 10. RLS, ownership and privileges
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['sas.action_work_class','sas.resource_project_binding','iam.enrolled_device','iam.device_revision'] LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON %s TO c10_definer', t);
    END LOOP;
END $$;
-- the registry: no tenant data, read-only to the definer; the binding: visible only under its own live marker (a restored copy shows nothing)
CREATE POLICY c10_definer_select ON sas.action_work_class FOR SELECT TO c10_definer USING (true);
CREATE POLICY c10_definer_select ON sas.resource_project_binding FOR SELECT TO c10_definer USING (sas.isolation_usable(isolation_marker_id));
-- the device tables: the definer's context tenant only (049 H2), set after the writer's authority step
CREATE POLICY c10_definer_select ON iam.enrolled_device FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_select ON iam.device_revision FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant());
GRANT INSERT ON iam.enrolled_device, iam.device_revision TO c10_definer;
CREATE POLICY c10_definer_insert ON iam.enrolled_device FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_insert ON iam.device_revision FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
-- the definer may only END a device (RevokeDevice); every other column stays immutable to it
GRANT UPDATE (state, revoked_at, version, updated_at) ON iam.enrolled_device TO c10_definer;
CREATE POLICY c10_definer_revoke ON iam.enrolled_device FOR UPDATE TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND state='ACTIVE') WITH CHECK (tenant_id = aud.rls_tenant() AND state='REVOKED');

REVOKE ALL ON FUNCTION sas.resource_admission(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.resource_admission(text) TO c10_definer;
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname, n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='iam' AND p.proname IN ('device_replay_epoch','guard_enrolled_device','guard_device_revision','device_replay_admissible'))
                OR (n.nspname='api' AND p.proname IN ('enroll_device','revoke_device','revalidate_device')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
        IF r.nspname='api' THEN
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
        END IF;
    END LOOP;
END $$;
