-- 048: slice A, staff authority core (CR-B02-LEAD-01-FOUNDATION-CLOSURE; Owner decision C10-DEC-0013; MC04 rulings 2026-12-07 09:17).
-- LOCAL CANDIDATE: local and SYNTHETIC only until reviewed, CI-green at the exact head and merged; no hosted apply is authorized by this file.
--   FG-01 tenant-owner bootstrap inside ProvisionTenant (R-05): the first owner's principal eligibility, membership at the tenant root, bounded
--         first grants and their GRANT revisions commit atomically with the INDEPENDENT provisioning record, or nothing commits.
--         R-01 = গ: the default first-owner set is the FIXED B02 administrative set (iam.grantable_action.first_owner_default);
--         খ stays a setting: the tenant's bootstrap principal may record its own list before provisioning (api.choose_first_owner_actions).
--   FG-02 native authority-revision epoch producer: the 014 insert hold is lifted ONLY for the restricted definer (the bound native writers below),
--         and only for the next gap-free epoch of the (tenant, scope) under the tenant authority graph lock. Every other writer keeps 55000.
--   FG-03 GrantAuthority (/commands GrantAuthority): R-02 reduced first slice (effect ALLOW/DENY, verified subject and member, exact action and
--         tenant-root scope, interval, cap with typed currency, delegable, parent lineage, authority revision, immutable receipt). Unsupported
--         narrowing (record selector, predicate, field allow/deny lists, competency, context rule, a scope below the tenant root) is HELD with the
--         complete request preserved in a versioned change scope (re-entry under a new key once supported); a missing selector is invalid,
--         never "all records". DENY wins (009 root_grant_fact). A deny-only parent never delegates; a delegated grant is always ALLOW.
--         R-03 interim registry: iam.grantable_action is a typed classification plus an exact allowlisted handler check, written only by the
--         migration owner (no runtime role can register); unknown, platform, descriptor-only (tenant-registered but not allowlisted), HELD
--         (SuspendTenant tenant-administrator branch: Q-1 = ক) and drifted (tenant registry kind <> allowlist kind) actions are refused.
--   FG-04 RevokeAuthority with descendant cascade: one REVOKE revision per revoked grant at one instant, reason and actual revoker recorded.
--   R-05  AddMember: a typed membership writer; a membership is never an action authorization.
--   R-04  READ COMMITTED + a transaction-scoped tenant authority graph lock (the 034/036 exclusive barrier key 'authority|<tenant>', derived from
--         the stored tenant id only) taken by every writer here BEFORE it reads any grant, ancestor, scope, membership or revision; ordered row
--         locks on the involved grants (memberships need none: every membership write by any role takes the same exclusive lock through the
--         034 trigger, and the definer holds no membership UPDATE); fresh re-reads after the lock (VOLATILE, READ COMMITTED). Live checks hold the SHARED
--         side of the same lock (036), so a consequential authorization serialises with every graph mutation. 009's check_grant_edges is
--         NOT removed: every writer other than the restricted definer keeps its SERIALIZABLE requirement word for word; the definer, whose
--         only graph writers are the functions below, runs the same cycle and parent-bound checks under the graph lock in READ COMMITTED.
--   H1    (C024, part closed in A): every slice-A writer and the bootstrap leg refuse the compatibility stage (no provider key pinned):
--         HELD 55000. Once a key is pinned, the 040 per-transaction provider-signed binding is required (42501 otherwise).
-- Disclosed, not hidden:
--   D-1 A delegated grant is stored and bounded here, but 009 root_grant_fact still answers UNRESOLVED_DELEGATION for it: delegations do not
--       authorize until the scoped resolver (slice C, FG-07) lands. A cap is stored with its currency; capped grants answer
--       UNRESOLVED_CURRENCY until the native amount proof (H3, slices E/H).
--   D-2 Grants are written at the TENANT root scope only; a lower scope is HELD (R-08, slice C).
--   D-3 A tenant that already has a membership when it is provisioned (administrator-seeded synthetic fixtures of earlier suites; no runtime
--       writer can create one before provisioning) is provisioned without a bootstrap leg; the absence of an iam.owner_bootstrap row records it.
--   D-4 The initial entitlement is unchanged: an INDEPENDENT tenant's free entitlement still comes from 044's subscription transition.
--   D-5 The R-03 allowlist names tenant-side handlers present in 034–048. TransitionCapabilityAssignment stays MONETARY (its 043 workaround
--       is removed in slice E). Platform capabilities are never tenant-grantable.
--   D-6 GrantAuthority is an administrative capability (R-01 = গ): its holder may grant any SUPPORTED action without holding it, never to
--       itself. Two GrantAuthority holders can therefore grant each other any SUPPORTED action; the independent-review control (R-10 = খ,
--       slices D/E) is the mitigation, and until then every grant is attributable through its immutable receipt and revision.
--   D-7 No owner lock-out: nobody may DENY the bootstrap owner, and the owner's bootstrap grants cannot be revoked in slice A, not even by
--       the owner (owner transfer and recovery are later contracts); a member holding a current or scheduled root grant for an action
--       cannot receive a delegation of it, and a member holding a current or scheduled delegation cannot receive a root ALLOW for it (a
--       delegation turns its 009 fact into UNRESOLVED_DELEGATION; a root DENY stays possible). A DENY is never lifted by the
--       member it denies; a delegator with a current DENY for the action cannot delegate it. A tenant provisioned without a bootstrap
--       leg (D-3) has no protected owner.
--   D-8 A transaction that calls a live check (shared barrier) and then a slice-A writer (exclusive barrier) can deadlock against a twin;
--       PostgreSQL detects it (40P01). Runtime adapters must call writers in their own transaction. A HELD request skips the parent
--       checks (nothing is granted); any re-entry under a new key re-validates everything.
--   D-9 A capped root ALLOW on a monetary action turns that member's 009 fact into UNRESOLVED_CURRENCY until H3 (slices E/H), so a
--       GrantAuthority holder can withhold that action from another member as surely as with a DENY. The owner's bootstrap grants are
--       never MONETARY (the first_owner_default CHECK and first_owner_choice_monetary_unsupported), so no capped grant can shadow them.
--       D-7 protects only the bootstrap grants and the owner against a DENY: a monetary action granted to the owner later can be withheld
--       this way like any member's: the same outcome a RevokeAuthority holder can already cause (such a grant is revocable), here reachable
--       with GrantAuthority alone (see D-6); the owner, if it holds RevokeAuthority, can undo it by revoking the capped grant. The withheld
--       action fails closed; it is not an escalation.

DO $$ BEGIN
    IF to_regclass('sas.independent_provisioning') IS NULL OR to_regprocedure('api._require_verified_subject(text)') IS NULL THEN
        RAISE EXCEPTION '048 requires 040 and 044'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. H1 guard
CREATE FUNCTION api._require_bound_subject(p_subject text) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF NOT iam.subject_verification_required() THEN
        RAISE EXCEPTION 'HELD: provider-signed subject binding is not configured' USING ERRCODE='55000'; END IF;
    PERFORM api._require_verified_subject(p_subject);
END $$;

-- ---------------------------------------------------------------- 2. R-03 interim registry (typed classification + allowlisted handler)
CREATE TABLE iam.grantable_action (
    action_key text PRIMARY KEY CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    subject_kind text NOT NULL CHECK (subject_kind IN ('MONETARY','NONMONETARY')),
    handler text NOT NULL CHECK (handler COLLATE "C" ~ '^[a-z_]{1,63}$'),
    handler_migration text NOT NULL CHECK (handler_migration COLLATE "C" ~ '^[0-9]{3}$'),
    state text NOT NULL CHECK (state IN ('SUPPORTED','HELD')),
    first_owner_default boolean NOT NULL,
    CHECK (NOT first_owner_default OR (state='SUPPORTED' AND subject_kind='NONMONETARY'))
);
INSERT INTO iam.grantable_action VALUES
    ('GrantAuthority','NONMONETARY','grant_authority','048','SUPPORTED',true),
    ('RevokeAuthority','NONMONETARY','revoke_authority','048','SUPPORTED',true),
    ('AddMember','NONMONETARY','add_member','048','SUPPORTED',true),
    ('approval_settings.read','NONMONETARY','authorize','034','SUPPORTED',true),
    ('approval_settings.propose','NONMONETARY','authorize','034','SUPPORTED',true),
    ('approval_settings.withdraw','NONMONETARY','authorize','034','SUPPORTED',true),
    ('approval_settings.publish','NONMONETARY','authorize','034','SUPPORTED',false),
    ('approval_settings.adopt','NONMONETARY','authorize','034','SUPPORTED',false),
    ('approval_settings.register_action','NONMONETARY','register_action','034','SUPPORTED',false),
    ('approval_settings.revoke','NONMONETARY','end_settings','035','SUPPORTED',false),
    ('approval_settings.resume','NONMONETARY','end_settings','035','SUPPORTED',false),
    ('PublishPolicy','NONMONETARY','request_policy_publication','036','SUPPORTED',false),
    ('RegisterRuleDefinition','NONMONETARY','request_definition_registration','036','SUPPORTED',false),
    ('ReviewAction','NONMONETARY','cast_review','036','SUPPORTED',false),
    ('CreateSite','NONMONETARY','create_site','038','SUPPORTED',false),
    ('PauseSite','NONMONETARY','pause_site','038','SUPPORTED',false),
    ('ResumeSite','NONMONETARY','resume_site','038','SUPPORTED',false),
    ('GrantSupport','NONMONETARY','grant_support','038','SUPPORTED',false),
    ('CloseSite','NONMONETARY','close_site','042','SUPPORTED',false),
    ('RevokeSupport','NONMONETARY','revoke_support','042','SUPPORTED',false),
    ('ConfigureSupportLifecycle','NONMONETARY','request_support_lifecycle','042','SUPPORTED',false),
    ('ComposeProfile','NONMONETARY','compose_profile','043','SUPPORTED',false),
    ('PreviewActivation','NONMONETARY','preview_activation','043','SUPPORTED',false),
    ('ActivateProfile','NONMONETARY','activate_profile','043','SUPPORTED',false),
    ('RetirePack','NONMONETARY','retire_pack','043','SUPPORTED',false),
    ('ConfigureBusinessReactivation','NONMONETARY','set_business_reactivation','043','SUPPORTED',false),
    ('TransitionCapabilityAssignment','MONETARY','transition_capability_assignment','043','SUPPORTED',false),
    ('SuspendTenant','NONMONETARY','suspend_tenant','045','HELD',false);
CREATE TRIGGER preserve_grantable_action BEFORE UPDATE OR DELETE OR TRUNCATE ON iam.grantable_action
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- Returns the action's subject kind or refuses. VOLATILE: called after the graph lock, it reads fresh rows.
CREATE FUNCTION iam.grantable_action_check(p_tenant uuid, p_action text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE g iam.grantable_action; k text;
BEGIN
    SELECT * INTO g FROM iam.grantable_action x WHERE x.action_key=p_action;
    IF NOT FOUND THEN RAISE EXCEPTION 'action_not_grantable: unknown' USING ERRCODE='23514'; END IF;
    IF g.state<>'SUPPORTED' THEN RAISE EXCEPTION 'action_not_grantable: held' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname=g.handler) THEN
        RAISE EXCEPTION 'action_not_grantable: handler_missing' USING ERRCODE='23514'; END IF;
    SELECT x.subject_kind INTO k FROM pol.action_subject_kind x WHERE x.tenant_id=p_tenant AND x.action_key=p_action;
    IF FOUND AND k<>g.subject_kind THEN RAISE EXCEPTION 'action_not_grantable: registry_drift' USING ERRCODE='23514'; END IF;
    RETURN g.subject_kind;
END $$;

-- ---------------------------------------------------------------- 3. receipts, terms, the R-01 খ setting, the bootstrap record
CREATE TABLE iam.authority_command (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    action_key text NOT NULL CHECK (action_key IN ('GrantAuthority','RevokeAuthority','AddMember','BootstrapOwner')),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    request jsonb NOT NULL CHECK (jsonb_typeof(request)='object'),
    state text NOT NULL CHECK (state IN ('COMMITTED','HELD')),
    hold_reason text CHECK (hold_reason IN ('RECORD_SELECTOR_NARROWING_UNSUPPORTED','FIELD_NARROWING_UNSUPPORTED','COMPETENCY_UNSUPPORTED',
                                            'CONTEXT_RULE_UNSUPPORTED','SCOPE_BELOW_TENANT_ROOT_UNSUPPORTED')),
    change_scope_version text NOT NULL CHECK (change_scope_version='CR-B02-048/authority/v1'),
    grant_id uuid,
    membership_id uuid,
    revoked_grant_ids uuid[],
    reason text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 4000),
    occurrence_id uuid NOT NULL,
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, action_key, idempotency_key),
    CHECK ((state='HELD') = (hold_reason IS NOT NULL)),
    CHECK (state='HELD' OR action_key<>'GrantAuthority' OR grant_id IS NOT NULL),
    CHECK (action_key<>'RevokeAuthority' OR (reason IS NOT NULL AND cardinality(revoked_grant_ids)>=1)),
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, grant_id) REFERENCES iam.authority_grant(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, membership_id) REFERENCES iam.membership(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX authority_command_occurrence ON iam.authority_command(tenant_id, occurrence_id);
CREATE INDEX authority_command_grant ON iam.authority_command(tenant_id, grant_id) WHERE grant_id IS NOT NULL;
CREATE INDEX authority_command_membership ON iam.authority_command(tenant_id, membership_id) WHERE membership_id IS NOT NULL;
CREATE INDEX authority_command_actor ON iam.authority_command(actor_id);

CREATE TABLE iam.grant_terms (
    tenant_id uuid NOT NULL,
    grant_id uuid NOT NULL,
    delegable boolean NOT NULL,
    currency char(3) CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    record_selector_kind text NOT NULL CHECK (record_selector_kind='SCOPE_ALL'),
    field_mode text NOT NULL CHECK (field_mode='REGISTERED_ACTION_DEFAULT'),
    command_id uuid NOT NULL,
    PRIMARY KEY (tenant_id, grant_id),
    FOREIGN KEY (tenant_id, grant_id) REFERENCES iam.authority_grant(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_id) REFERENCES iam.authority_command(tenant_id, id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX grant_terms_command ON iam.grant_terms(tenant_id, command_id);
-- A cap carries its currency; a DENY carries neither and is never delegable.
CREATE FUNCTION iam.check_grant_terms() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE g iam.authority_grant;
BEGIN
    SELECT * INTO g FROM iam.authority_grant x WHERE (x.tenant_id,x.id)=(NEW.tenant_id,NEW.grant_id);
    IF (g.amount_cap IS NULL) <> (NEW.currency IS NULL) OR (g.effect='DENY' AND (NEW.delegable OR g.amount_cap IS NOT NULL)) THEN
        RAISE EXCEPTION 'grant terms do not match the grant' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;
-- Not deferred: a deferred trigger would fire at COMMIT as the committing (application) role. The grant row is always written first.
CREATE TRIGGER grant_terms_match AFTER INSERT ON iam.grant_terms FOR EACH ROW EXECUTE FUNCTION iam.check_grant_terms();

CREATE TABLE iam.first_owner_choice (
    tenant_id uuid PRIMARY KEY REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    action_keys text[] NOT NULL CHECK (cardinality(action_keys) BETWEEN 1 AND 64),
    chooser_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at))
);
CREATE INDEX first_owner_choice_chooser ON iam.first_owner_choice(chooser_id);

CREATE TABLE iam.owner_bootstrap (
    tenant_id uuid PRIMARY KEY REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    class_id uuid NOT NULL,
    principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    membership_id uuid NOT NULL,
    action_set_source text NOT NULL CHECK (action_set_source IN ('FIXED_B02_ADMIN','OWNER_CHOICE')),
    action_keys text[] NOT NULL CHECK (cardinality(action_keys) BETWEEN 1 AND 64),
    command_id uuid NOT NULL,
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    FOREIGN KEY (tenant_id, class_id) REFERENCES sas.tenant_class_history(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, membership_id) REFERENCES iam.membership(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_id) REFERENCES iam.authority_command(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX owner_bootstrap_principal ON iam.owner_bootstrap(principal_id);
CREATE INDEX owner_bootstrap_membership ON iam.owner_bootstrap(tenant_id, membership_id);
CREATE INDEX owner_bootstrap_command ON iam.owner_bootstrap(tenant_id, command_id);

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['iam.authority_command','iam.grant_terms','iam.first_owner_choice','iam.owner_bootstrap'] LOOP
        EXECUTE format('CREATE TRIGGER preserve_row BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['iam.grantable_action','iam.authority_command','iam.grant_terms','iam.first_owner_choice','iam.owner_bootstrap'] LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC',t);
        EXECUTE format('GRANT SELECT ON %s TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (true)',t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['iam.authority_command','iam.grant_terms','iam.first_owner_choice','iam.owner_bootstrap','iam.membership','iam.authority_grant','iam.authority_revision'] LOOP
        EXECUTE format('GRANT INSERT ON %s TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (true)',t);
    END LOOP;
END $$;
-- The definer may only END a grant (RevokeAuthority); every other grant column stays immutable to it.
GRANT UPDATE (revoked_at, version, updated_at) ON iam.authority_grant TO c10_definer;
CREATE POLICY c10_definer_revoke ON iam.authority_grant FOR UPDATE TO c10_definer USING (revoked_at IS NULL) WITH CHECK (revoked_at IS NOT NULL);

-- ---------------------------------------------------------------- 4. FG-02 epoch producer (014 hold lifted for the restricted definer only)
CREATE OR REPLACE FUNCTION iam.hold_authority_revision_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $function$
BEGIN
    IF current_user<>'c10_definer' THEN
        RAISE EXCEPTION 'verified native authority transition unavailable' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('authority|'||lower(NEW.tenant_id::text),0));
    IF NEW.epoch IS DISTINCT FROM (SELECT coalesce(max(r.epoch),0)+1 FROM iam.authority_revision r WHERE r.tenant_id=NEW.tenant_id AND r.scope_id=NEW.scope_id) THEN
        RAISE EXCEPTION 'authority revision epoch must be the next epoch of its scope' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $function$;

-- One revision; its occurrence is p_occ (the command's) or a new one of its own (several revisions of one command share no occurrence: 014
-- keeps (tenant, scope, occurrence) unique). Returns the epoch.
CREATE FUNCTION iam._record_revision(p_tenant uuid, p_scope uuid, p_kind text, p_actor uuid, p_at timestamptz, p_hash char(64), p_occ uuid,
                                     p_revoked uuid, p_revoked_at timestamptz) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE rid uuid:=gen_random_uuid(); occ uuid:=p_occ; ns text; oid text; ep bigint;
BEGIN
    IF occ IS NULL THEN
        occ:=gen_random_uuid(); ns:='iam.authority_revision'; oid:=rid::text;
        INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (occ,p_tenant,1,p_at,p_at,ns,oid,p_hash,p_actor,p_at,p_at,'RECORDED');
    ELSE
        SELECT o.origin_namespace,o.origin_id INTO ns,oid FROM ops.occurrence o WHERE o.tenant_id=p_tenant AND o.id=occ;
    END IF;
    SELECT coalesce(max(r.epoch),0)+1 INTO ep FROM iam.authority_revision r WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope;
    INSERT INTO iam.authority_revision (id,tenant_id,scope_id,epoch,revoked_grant_id,occurred_at,occurrence_id,change_kind,actor_id,occurrence_hash,origin_namespace,origin_id,grant_revoked_at)
      VALUES (rid,p_tenant,p_scope,ep,p_revoked,p_at,occ,p_kind,p_actor,p_hash,ns,oid,p_revoked_at);
    RETURN ep;
END $$;

-- ---------------------------------------------------------------- 5. R-04: 009 kept; the definer's graph writes run under the graph lock
CREATE OR REPLACE FUNCTION iam.check_grant_edges() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog AS $function$
BEGIN
    IF TG_OP = 'INSERT' AND NEW.parent_grant_id IS NULL THEN
        RETURN NULL;
    END IF;
    IF current_user = 'c10_definer' AND current_setting('transaction_isolation') = 'read committed' THEN
        -- The bound native writers took this lock before any read; taking it again is a no-op for them and makes any other definer
        -- statement wait for the in-flight graph writer. Every query below takes a fresh READ COMMITTED snapshot after the lock.
        PERFORM pg_advisory_xact_lock(hashtextextended('authority|'||lower(NEW.tenant_id::text),0));
    ELSIF current_setting('transaction_isolation') <> 'serializable' THEN
        RAISE EXCEPTION 'grant graph edits require a serializable transaction' USING ERRCODE='25000';
    END IF;
    IF EXISTS (
        WITH RECURSIVE ancestors(id, parent_id) AS (
            SELECT g.id, g.parent_grant_id FROM iam.authority_grant AS g
            WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.parent_grant_id
            UNION
            SELECT g.id, g.parent_grant_id FROM ancestors AS a JOIN iam.authority_grant AS g
              ON g.tenant_id = NEW.tenant_id AND g.id = a.parent_id
        )
        SELECT FROM ancestors WHERE id = NEW.id
    ) THEN
        RAISE EXCEPTION 'cyclic parent grant' USING ERRCODE='23514';
    END IF;
    IF EXISTS (
        SELECT FROM iam.authority_grant AS child JOIN iam.authority_grant AS parent
          ON (parent.tenant_id,parent.id) = (child.tenant_id,child.parent_grant_id)
        JOIN iam.membership AS cm ON (cm.tenant_id,cm.id) = (child.tenant_id,child.membership_id)
        JOIN iam.membership AS pm ON (pm.tenant_id,pm.id) = (parent.tenant_id,parent.membership_id)
        WHERE child.tenant_id = NEW.tenant_id AND (child.id = NEW.id OR parent.id = NEW.id)
          AND (parent.effect <> 'ALLOW' OR cm.principal_id = pm.principal_id
               OR child.valid_from < parent.valid_from
               OR (parent.valid_to IS NOT NULL AND (child.valid_to IS NULL OR child.valid_to > parent.valid_to))
               OR (parent.amount_cap IS NOT NULL AND (child.amount_cap IS NULL OR child.amount_cap > parent.amount_cap)))
    ) THEN
        RAISE EXCEPTION 'grant exceeds parent bounds' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $function$;

-- ---------------------------------------------------------------- 6. shared helpers (invoker; run as the definer inside api.*)
-- The verified subject's current membership at the tenant root (exactly one, ACTIVE); NULL row when none.
CREATE FUNCTION iam._tenant_actor(p_subject text, p_tenant uuid) RETURNS TABLE (principal_id uuid, membership_id uuid, root_id uuid)
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT m.principal_id, m.membership_id, r.id FROM iam.scope_registry r CROSS JOIN LATERAL iam.current_root_membership(p_subject,p_tenant,r.id) m
     WHERE r.tenant_id=p_tenant AND r.scope_kind='TENANT'
$$;

-- Every grant from p_grant up to its root is ALLOW, unrevoked, current at p_at, and held by a current ACTIVE membership of an ACTIVE principal.
CREATE FUNCTION iam.grant_chain_current(p_tenant uuid, p_grant uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
    WITH RECURSIVE chain AS (
        SELECT g.* FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.id=p_grant
        UNION
        SELECT p.* FROM chain c JOIN iam.authority_grant p ON (p.tenant_id,p.id)=(c.tenant_id,c.parent_grant_id)
    )
    SELECT EXISTS (SELECT FROM chain) AND NOT EXISTS (
        SELECT FROM chain c
         WHERE c.effect<>'ALLOW' OR c.revoked_at IS NOT NULL OR p_at<c.valid_from OR (c.valid_to IS NOT NULL AND p_at>=c.valid_to)
            OR NOT EXISTS (SELECT FROM iam.membership m JOIN iam.principal pr ON pr.id=m.principal_id
                            WHERE (m.tenant_id,m.id)=(c.tenant_id,c.membership_id) AND m.state='ACTIVE' AND pr.state='ACTIVE'
                              AND m.valid_from<=p_at AND (m.valid_to IS NULL OR p_at<m.valid_to)))
$$;

CREATE FUNCTION iam._ts(p text) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF p IS NULL OR p COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN RETURN NULL; END IF;
    RETURN CASE WHEN isfinite(p::timestamptz) THEN p::timestamptz END;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

-- The /commands GrantAuthority request schema (additionalProperties false, required set, types, conditionals). Returns the first violation.
CREATE FUNCTION iam._grant_request_invalid(r jsonb) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE k text; u text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; a text;
BEGIN
    IF r IS NULL OR jsonb_typeof(r)<>'object' THEN RETURN 'request'; END IF;
    FOR k IN SELECT jsonb_object_keys(r) LOOP
        IF k NOT IN ('subject_id','action_key','scope_id','valid_from','valid_to','amount_cap','competency_id','parent_grant_id','effect','delegable',
                     'record_selector_kind','record_ref','predicate_version_ref','field_mode','allowed_field_paths','denied_field_paths','context_rule_ref','currency') THEN
            RETURN 'unknown property '||k; END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['subject_id','action_key','scope_id','valid_from','valid_to','effect','delegable','record_selector_kind','field_mode'] LOOP
        IF NOT r ? k THEN RETURN 'missing '||k; END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['subject_id','scope_id','competency_id','parent_grant_id','record_ref','predicate_version_ref','context_rule_ref'] LOOP
        IF r ? k AND (jsonb_typeof(r->k)<>'string' OR (r->>k) COLLATE "C" !~ u) THEN RETURN k; END IF;
    END LOOP;
    IF jsonb_typeof(r->'action_key')<>'string' OR (r->>'action_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RETURN 'action_key'; END IF;
    IF jsonb_typeof(r->'valid_from')<>'string' OR iam._ts(r->>'valid_from') IS NULL THEN RETURN 'valid_from'; END IF;
    IF jsonb_typeof(r->'valid_to')<>'string' OR iam._ts(r->>'valid_to') IS NULL THEN RETURN 'valid_to'; END IF;
    IF r ? 'amount_cap' AND (jsonb_typeof(r->'amount_cap')<>'string' OR char_length(r->>'amount_cap')>36
                             OR (r->>'amount_cap') COLLATE "C" !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$') THEN RETURN 'amount_cap'; END IF;
    IF r ? 'currency' AND (jsonb_typeof(r->'currency')<>'string' OR (r->>'currency') COLLATE "C" !~ '^[A-Z]{3}$') THEN RETURN 'currency'; END IF;
    IF jsonb_typeof(r->'effect')<>'string' OR r->>'effect' NOT IN ('ALLOW','DENY') THEN RETURN 'effect'; END IF;
    IF jsonb_typeof(r->'delegable')<>'boolean' THEN RETURN 'delegable'; END IF;
    IF jsonb_typeof(r->'record_selector_kind')<>'string' OR r->>'record_selector_kind' NOT IN ('SCOPE_ALL','EXACT_RECORD','REGISTERED_PREDICATE') THEN RETURN 'record_selector_kind'; END IF;
    IF jsonb_typeof(r->'field_mode')<>'string' OR r->>'field_mode' NOT IN ('REGISTERED_ACTION_DEFAULT','EXPLICIT_ALLOWLIST') THEN RETURN 'field_mode'; END IF;
    FOREACH k IN ARRAY ARRAY['allowed_field_paths','denied_field_paths'] LOOP
        IF r ? k THEN
            IF jsonb_typeof(r->k)<>'array' OR jsonb_array_length(r->k)>500 THEN RETURN k; END IF;
            IF EXISTS (SELECT FROM jsonb_array_elements(r->k) e WHERE jsonb_typeof(e)<>'string' OR char_length(e#>>'{}') NOT BETWEEN 1 AND 300)
               OR (SELECT count(DISTINCT e#>>'{}') FROM jsonb_array_elements(r->k) e)<>jsonb_array_length(r->k) THEN RETURN k; END IF;
        END IF;
    END LOOP;
    IF r->>'record_selector_kind'='EXACT_RECORD' AND NOT r ? 'record_ref' THEN RETURN 'record_ref'; END IF;
    IF r->>'record_selector_kind'='REGISTERED_PREDICATE' AND NOT r ? 'predicate_version_ref' THEN RETURN 'predicate_version_ref'; END IF;
    -- a selector reference that does not belong to its selector kind is invalid: it is never dropped (R-02: a selector is never widened)
    IF r->>'record_selector_kind'<>'EXACT_RECORD' AND r ? 'record_ref' THEN RETURN 'record_ref'; END IF;
    IF r->>'record_selector_kind'<>'REGISTERED_PREDICATE' AND r ? 'predicate_version_ref' THEN RETURN 'predicate_version_ref'; END IF;
    IF r->>'field_mode'='EXPLICIT_ALLOWLIST' AND NOT r ? 'allowed_field_paths' THEN RETURN 'allowed_field_paths'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 7. R-01 খ: the bootstrap principal's own first-owner list
CREATE FUNCTION api.choose_first_owner_actions(p_subject text, p_tenant uuid, p_action_keys text[], p_idempotency_key text)
RETURNS TABLE (state text, action_keys text[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE h char(64); me uuid; prior iam.first_owner_choice; a text; acts text[]; at timestamptz;
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_action_keys IS NULL OR cardinality(p_action_keys) NOT BETWEEN 1 AND 64 OR array_position(p_action_keys,NULL) IS NOT NULL
       OR (SELECT count(DISTINCT x) FROM unnest(p_action_keys) x)<>cardinality(p_action_keys) THEN
        RAISE EXCEPTION 'first_owner_choice_invalid' USING ERRCODE='23514'; END IF;
    acts:=ARRAY(SELECT x FROM unnest(p_action_keys) x ORDER BY x);
    h:=api._payload_hash(jsonb_build_object('action','ChooseFirstOwnerActions','tenant_id',p_tenant,'action_keys',to_jsonb(acts)));
    PERFORM pol.take_authority_barrier(p_tenant);                  -- R-04: the graph lock before any read
    at:=clock_timestamp();
    SELECT p.id INTO me FROM iam.principal p JOIN sas.tenant t ON t.bootstrap_principal_id=p.id
     WHERE t.id=p_tenant AND p.auth_subject=p_subject AND p.state='ACTIVE';
    IF me IS NULL THEN RAISE EXCEPTION 'first_owner_choice_requires_bootstrap_principal' USING ERRCODE='42501'; END IF;
    SELECT * INTO prior FROM iam.first_owner_choice x WHERE x.tenant_id=p_tenant;
    IF FOUND THEN
        IF prior.idempotency_key=p_idempotency_key AND prior.payload_hash=h THEN RETURN QUERY SELECT 'RECORDED'::text, prior.action_keys, true; RETURN; END IF;
        RAISE EXCEPTION 'first_owner_choice_already_recorded' USING ERRCODE='23505';
    END IF;
    IF EXISTS (SELECT FROM iam.membership m WHERE m.tenant_id=p_tenant) OR EXISTS (SELECT FROM iam.owner_bootstrap b WHERE b.tenant_id=p_tenant) THEN
        RAISE EXCEPTION 'first_owner_already_bootstrapped' USING ERRCODE='23514'; END IF;
    FOREACH a IN ARRAY acts LOOP
        IF iam.grantable_action_check(p_tenant,a)<>'NONMONETARY' THEN RAISE EXCEPTION 'first_owner_choice_monetary_unsupported' USING ERRCODE='23514'; END IF;
    END LOOP;
    INSERT INTO iam.first_owner_choice VALUES (p_tenant,acts,me,p_idempotency_key,h,at);
    RETURN QUERY SELECT 'RECORDED'::text, acts, false;
END $$;

-- ---------------------------------------------------------------- 8. FG-01 bootstrap leg (called only by ProvisionTenant, inside its transaction)
CREATE FUNCTION iam._bootstrap_first_owner(p_tenant uuid, p_root uuid, p_at timestamptz, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE pr uuid; src text; acts text[]; a text; mid uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid();
        gid uuid; cls uuid; h char(64); first boolean:=true;
BEGIN
    IF NOT iam.subject_verification_required() THEN
        RAISE EXCEPTION 'HELD: provider-signed subject binding is not configured' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('authority|'||lower(p_tenant::text),0));
    SELECT t.bootstrap_principal_id INTO pr FROM sas.tenant t WHERE t.id=p_tenant;
    IF NOT EXISTS (SELECT FROM iam.principal p WHERE p.id=pr AND p.state='ACTIVE') THEN
        RAISE EXCEPTION 'first_owner_ineligible' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM iam.membership m WHERE m.tenant_id=p_tenant) OR EXISTS (SELECT FROM iam.owner_bootstrap b WHERE b.tenant_id=p_tenant) THEN
        RAISE EXCEPTION 'first_owner_already_bootstrapped' USING ERRCODE='23514'; END IF;
    SELECT c.action_keys INTO acts FROM iam.first_owner_choice c WHERE c.tenant_id=p_tenant;
    IF FOUND THEN src:='OWNER_CHOICE';
    ELSE src:='FIXED_B02_ADMIN'; acts:=ARRAY(SELECT g.action_key FROM iam.grantable_action g WHERE g.first_owner_default ORDER BY g.action_key);
    END IF;
    FOREACH a IN ARRAY acts LOOP
        IF iam.grantable_action_check(p_tenant,a)<>'NONMONETARY' THEN RAISE EXCEPTION 'first_owner_choice_monetary_unsupported' USING ERRCODE='23514'; END IF;
    END LOOP;
    SELECT c.id INTO cls FROM sas.tenant_class_history c WHERE c.tenant_id=p_tenant AND c.effective_from<=p_at AND (c.effective_to IS NULL OR p_at<c.effective_to);
    h:=api._payload_hash(jsonb_build_object('action','BootstrapOwner','tenant_id',p_tenant,'class_id',cls,'principal_id',pr,'source',src,'action_keys',to_jsonb(acts)));
    INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,p_at,p_at,'iam.authority_command',cid::text,h,p_actor,p_at,p_at,'RECORDED');
    INSERT INTO iam.membership VALUES (mid,p_tenant,1,p_at,p_at,pr,p_root,p_at,NULL,'ACTIVE');
    INSERT INTO iam.authority_command (id,tenant_id,action_key,actor_id,idempotency_key,payload_hash,request,state,hold_reason,change_scope_version,
        grant_id,membership_id,revoked_grant_ids,reason,occurrence_id,recorded_at)
      VALUES (cid,p_tenant,'BootstrapOwner',p_actor,'bootstrap.'||cls::text,h,
        jsonb_build_object('principal_id',pr,'source',src,'action_keys',to_jsonb(acts)),'COMMITTED',NULL,'CR-B02-048/authority/v1',NULL,mid,NULL,NULL,occ,p_at);
    FOREACH a IN ARRAY acts LOOP
        gid:=gen_random_uuid();
        INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
          VALUES (gid,p_tenant,1,p_at,p_at,mid,a,p_root,NULL,NULL,p_at,NULL,NULL,'ALLOW');
        INSERT INTO iam.grant_terms VALUES (p_tenant,gid,true,NULL,'SCOPE_ALL','REGISTERED_ACTION_DEFAULT',cid);
        PERFORM iam._record_revision(p_tenant,p_root,'GRANT',p_actor,p_at,h,CASE WHEN first THEN occ END,NULL,NULL);
        first:=false;
    END LOOP;
    INSERT INTO iam.owner_bootstrap VALUES (p_tenant,cls,pr,mid,src,acts,cid,p_at);
    RETURN mid;
END $$;

-- ProvisionTenant (044) with the bootstrap leg: identical to 044 except (a) the tenant authority graph lock is taken before the provisioning
-- reads, and (b) a tenant with no membership gets its first owner atomically (D-3 for a tenant that already has one).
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

-- ---------------------------------------------------------------- 9. R-05 AddMember
CREATE FUNCTION api.add_member(p_subject text, p_tenant uuid, p_principal uuid, p_valid_to timestamptz, p_idempotency_key text)
RETURNS TABLE (state text, membership_id uuid, command_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE h char(64); actor record; prior iam.authority_command; at timestamptz; mid uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid();
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_principal IS NULL OR (p_valid_to IS NOT NULL AND NOT isfinite(p_valid_to))
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'member_request_invalid' USING ERRCODE='23514'; END IF;
    h:=api._payload_hash(jsonb_build_object('action','AddMember','tenant_id',p_tenant,'principal_id',p_principal,'valid_to',api._instant(p_valid_to)));
    PERFORM pol.take_authority_barrier(p_tenant);
    at:=clock_timestamp();
    SELECT * INTO actor FROM iam._tenant_actor(p_subject,p_tenant);
    IF actor.principal_id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO prior FROM iam.authority_command x WHERE x.tenant_id=p_tenant AND x.action_key='AddMember' AND x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>actor.principal_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.state, prior.membership_id, prior.id, true; RETURN;
    END IF;
    PERFORM 1 FROM api._prove(p_subject,p_tenant,actor.root_id,'AddMember');
    IF p_valid_to IS NOT NULL AND p_valid_to<=at THEN RAISE EXCEPTION 'membership_interval_invalid' USING ERRCODE='23514'; END IF;
    PERFORM 1 FROM iam.principal p WHERE p.id=p_principal AND p.state='ACTIVE';
    IF NOT FOUND THEN RAISE EXCEPTION 'principal_not_active' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM iam.membership m WHERE m.tenant_id=p_tenant AND m.principal_id=p_principal AND m.scope_id=actor.root_id
               AND (m.valid_to IS NULL OR at<m.valid_to)) THEN
        RAISE EXCEPTION 'member_already_current' USING ERRCODE='23505'; END IF;
    INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'iam.authority_command',cid::text,h,actor.principal_id,at,at,'RECORDED');
    INSERT INTO iam.membership VALUES (mid,p_tenant,1,at,at,p_principal,actor.root_id,at,p_valid_to,'ACTIVE');
    INSERT INTO iam.authority_command (id,tenant_id,action_key,actor_id,idempotency_key,payload_hash,request,state,hold_reason,change_scope_version,
        grant_id,membership_id,revoked_grant_ids,reason,occurrence_id,recorded_at)
      VALUES (cid,p_tenant,'AddMember',actor.principal_id,p_idempotency_key,h,jsonb_build_object('principal_id',p_principal,'valid_to',p_valid_to),
        'COMMITTED',NULL,'CR-B02-048/authority/v1',NULL,mid,NULL,NULL,occ,at);
    RETURN QUERY SELECT 'COMMITTED'::text, mid, cid, false;
END $$;

-- ---------------------------------------------------------------- 10. FG-03 GrantAuthority
CREATE FUNCTION api.grant_authority(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (state text, grant_id uuid, command_id uuid, revision_epoch bigint, hold_reason text, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE r jsonb:=p_request; bad text; h char(64); actor record; prior iam.authority_command; at timestamptz;
        v_subject uuid; v_action text; v_scope uuid; v_from timestamptz; v_to timestamptz; v_cap numeric; v_cur text; v_eff text; v_del boolean; v_parent uuid;
        kind text; skind text; hold text; gm uuid; par iam.authority_grant; pt iam.grant_terms; ep bigint;
        gid uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid();
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'grant_request_invalid' USING ERRCODE='23514', DETAIL='tenant or idempotency key'; END IF;
    bad:=iam._grant_request_invalid(r);
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'grant_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    IF (r ? 'amount_cap') <> (r ? 'currency') THEN RAISE EXCEPTION 'grant_amount_currency_pair_required' USING ERRCODE='23514'; END IF;
    v_subject:=(r->>'subject_id')::uuid; v_action:=r->>'action_key'; v_scope:=(r->>'scope_id')::uuid; v_from:=iam._ts(r->>'valid_from'); v_to:=iam._ts(r->>'valid_to');
    v_cap:=(r->>'amount_cap')::numeric; v_cur:=r->>'currency'; v_eff:=r->>'effect'; v_del:=(r->>'delegable')::boolean; v_parent:=(r->>'parent_grant_id')::uuid;
    h:=api._payload_hash(jsonb_build_object('action','GrantAuthority','tenant_id',p_tenant,'request',r));
    PERFORM pol.take_authority_barrier(p_tenant);                  -- R-04: the tenant graph lock BEFORE any grant/ancestor/scope/revision read
    at:=clock_timestamp();
    SELECT * INTO actor FROM iam._tenant_actor(p_subject,p_tenant);
    IF actor.principal_id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO prior FROM iam.authority_command x WHERE x.tenant_id=p_tenant AND x.action_key='GrantAuthority' AND x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>actor.principal_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.state, prior.grant_id, prior.id,
            (SELECT v.epoch FROM iam.authority_revision v WHERE v.tenant_id=p_tenant AND v.occurrence_id=prior.occurrence_id), prior.hold_reason, true;
        RETURN;
    END IF;
    -- authority: a root grant needs the actor's own current GrantAuthority at the tenant root; a delegation needs the actor to hold the parent
    IF v_parent IS NULL THEN
        PERFORM 1 FROM api._prove(p_subject,p_tenant,actor.root_id,'GrantAuthority');
    ELSE
        PERFORM 1 FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.id IN (
            WITH RECURSIVE chain AS (SELECT x.id,x.parent_grant_id FROM iam.authority_grant x WHERE x.tenant_id=p_tenant AND x.id=v_parent
                                     UNION SELECT y.id,y.parent_grant_id FROM chain c JOIN iam.authority_grant y ON y.tenant_id=p_tenant AND y.id=c.parent_grant_id)
            SELECT chain.id FROM chain) ORDER BY g.id FOR UPDATE;                     -- ordered row locks on the whole parent lineage
        SELECT * INTO par FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.id=v_parent;
        IF NOT FOUND THEN RAISE EXCEPTION 'parent_grant_not_in_tenant' USING ERRCODE='23503'; END IF;
        IF par.membership_id<>actor.membership_id THEN RAISE EXCEPTION 'delegation_requires_parent_holder' USING ERRCODE='42501'; END IF;
    END IF;
    SELECT s.scope_kind INTO kind FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=v_scope AND s.valid_from<=at AND (s.valid_to IS NULL OR at<s.valid_to);
    IF kind IS NULL THEN RAISE EXCEPTION 'grant_scope_not_in_tenant' USING ERRCODE='23503'; END IF;
    skind:=iam.grantable_action_check(p_tenant,v_action);
    IF v_subject=actor.principal_id THEN RAISE EXCEPTION 'self_grant_forbidden' USING ERRCODE='42501'; END IF;
    SELECT m.id INTO gm FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id
     WHERE m.tenant_id=p_tenant AND m.principal_id=v_subject AND m.scope_id=actor.root_id AND m.state='ACTIVE' AND p.state='ACTIVE'
       AND m.valid_from<=at AND (m.valid_to IS NULL OR at<m.valid_to);
    IF gm IS NULL THEN RAISE EXCEPTION 'grantee_not_current_member' USING ERRCODE='23514'; END IF;
    -- no owner lock-out: nobody may DENY the tenant's bootstrap owner (owner transfer and recovery are later contracts)
    IF v_eff='DENY' AND EXISTS (SELECT FROM iam.owner_bootstrap b WHERE b.tenant_id=p_tenant AND b.membership_id=gm) THEN
        RAISE EXCEPTION 'owner_protected' USING ERRCODE='42501'; END IF;
    IF v_from<at-interval '5 seconds' THEN RAISE EXCEPTION 'grant_interval_not_live' USING ERRCODE='23514'; END IF;
    IF v_to<=v_from THEN RAISE EXCEPTION 'grant_interval_invalid' USING ERRCODE='23514'; END IF;
    IF v_cap IS NOT NULL AND skind<>'MONETARY' THEN RAISE EXCEPTION 'grant_amount_on_nonmonetary_action' USING ERRCODE='23514'; END IF;
    IF v_eff='DENY' AND v_cap IS NOT NULL THEN RAISE EXCEPTION 'grant_deny_carries_no_amount' USING ERRCODE='23514'; END IF;
    IF v_eff='DENY' AND v_del THEN RAISE EXCEPTION 'grant_deny_not_delegable' USING ERRCODE='23514'; END IF;
    -- R-02: unsupported narrowing is HELD with the full request preserved; nothing is granted
    hold:=CASE WHEN kind<>'TENANT' THEN 'SCOPE_BELOW_TENANT_ROOT_UNSUPPORTED'
               WHEN r->>'record_selector_kind'<>'SCOPE_ALL' THEN 'RECORD_SELECTOR_NARROWING_UNSUPPORTED'
               WHEN r->>'field_mode'<>'REGISTERED_ACTION_DEFAULT' OR r ? 'allowed_field_paths' OR r ? 'denied_field_paths' THEN 'FIELD_NARROWING_UNSUPPORTED'
               WHEN r ? 'competency_id' THEN 'COMPETENCY_UNSUPPORTED'
               WHEN r ? 'context_rule_ref' THEN 'CONTEXT_RULE_UNSUPPORTED' END;
    -- the symmetric rule: a root ALLOW for a member holding a current or scheduled delegation of the action at that scope would be shadowed by
    -- it (009 answers UNRESOLVED_DELEGATION), so it is refused rather than reported COMMITTED and silently ineffective
    IF hold IS NULL AND v_parent IS NULL AND v_eff='ALLOW' AND EXISTS (SELECT FROM iam.authority_grant x WHERE x.tenant_id=p_tenant AND x.membership_id=gm
           AND x.parent_grant_id IS NOT NULL AND x.action_key=v_action AND x.scope_id=v_scope AND x.revoked_at IS NULL AND (x.valid_to IS NULL OR at<x.valid_to)) THEN
        RAISE EXCEPTION 'grantee_holds_delegation' USING ERRCODE='23514'; END IF;
    IF hold IS NULL AND v_parent IS NOT NULL THEN
        IF v_eff<>'ALLOW' THEN RAISE EXCEPTION 'delegated_deny_unsupported' USING ERRCODE='23514'; END IF;
        IF par.effect<>'ALLOW' THEN RAISE EXCEPTION 'parent_grant_not_allow' USING ERRCODE='23514'; END IF;
        -- DENY wins in delegation too: a delegator with a current DENY for the parent's action at its scope cannot pass it on
        IF EXISTS (SELECT FROM iam.authority_grant d WHERE d.tenant_id=p_tenant AND d.membership_id=actor.membership_id AND d.effect='DENY'
                      AND d.action_key=par.action_key AND d.scope_id=par.scope_id AND d.revoked_at IS NULL
                      AND d.valid_from<=at AND (d.valid_to IS NULL OR at<d.valid_to)) THEN
            RAISE EXCEPTION 'delegator_denied' USING ERRCODE='42501'; END IF;
        IF NOT iam.grant_chain_current(p_tenant,par.id,at) THEN RAISE EXCEPTION 'parent_grant_not_current' USING ERRCODE='23514'; END IF;
        SELECT * INTO pt FROM iam.grant_terms t WHERE (t.tenant_id,t.grant_id)=(p_tenant,par.id);
        IF pt.grant_id IS NULL OR NOT pt.delegable THEN RAISE EXCEPTION 'parent_grant_not_delegable' USING ERRCODE='23514'; END IF;
        IF par.action_key<>v_action OR par.scope_id<>v_scope THEN RAISE EXCEPTION 'delegation_action_or_scope_mismatch' USING ERRCODE='23514'; END IF;
        IF par.amount_cap IS NOT NULL AND v_cur IS DISTINCT FROM pt.currency AND v_cap IS NOT NULL THEN
            RAISE EXCEPTION 'delegation_currency_mismatch' USING ERRCODE='23514'; END IF;
        IF v_from<par.valid_from OR (par.valid_to IS NOT NULL AND v_to>par.valid_to)
           OR (par.amount_cap IS NOT NULL AND (v_cap IS NULL OR v_cap>par.amount_cap)) THEN
            RAISE EXCEPTION 'delegation_exceeds_parent' USING ERRCODE='23514'; END IF;
        -- a delegation never shrinks existing root authority: 009 answers UNRESOLVED_DELEGATION for a member holding a delegated grant, so a
        -- member that already holds a current or scheduled root grant (ALLOW or DENY) for this action and scope cannot receive a delegation of it
        IF EXISTS (SELECT FROM iam.authority_grant x WHERE x.tenant_id=p_tenant AND x.membership_id=gm AND x.parent_grant_id IS NULL
                      AND x.action_key=par.action_key AND x.scope_id=par.scope_id AND x.revoked_at IS NULL AND (x.valid_to IS NULL OR at<x.valid_to)) THEN
            RAISE EXCEPTION 'grantee_holds_root_grant' USING ERRCODE='23514'; END IF;
    END IF;
    INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'iam.authority_command',cid::text,h,actor.principal_id,at,at,CASE WHEN hold IS NULL THEN 'RECORDED' ELSE 'HELD' END);
    IF hold IS NOT NULL THEN
        INSERT INTO iam.authority_command (id,tenant_id,action_key,actor_id,idempotency_key,payload_hash,request,state,hold_reason,change_scope_version,
            grant_id,membership_id,revoked_grant_ids,reason,occurrence_id,recorded_at)
          VALUES (cid,p_tenant,'GrantAuthority',actor.principal_id,p_idempotency_key,h,r,'HELD',hold,'CR-B02-048/authority/v1',NULL,NULL,NULL,NULL,occ,at);
        RETURN QUERY SELECT 'HELD'::text, NULL::uuid, cid, NULL::bigint, hold, false; RETURN;
    END IF;
    INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (gid,p_tenant,1,at,at,gm,v_action,v_scope,v_parent,v_cap,v_from,v_to,NULL,v_eff);
    INSERT INTO iam.grant_terms VALUES (p_tenant,gid,v_del,v_cur,'SCOPE_ALL','REGISTERED_ACTION_DEFAULT',cid);
    ep:=iam._record_revision(p_tenant,v_scope,CASE WHEN v_parent IS NULL THEN 'GRANT' ELSE 'DELEGATE' END,actor.principal_id,at,h,occ,NULL,NULL);
    INSERT INTO iam.authority_command (id,tenant_id,action_key,actor_id,idempotency_key,payload_hash,request,state,hold_reason,change_scope_version,
        grant_id,membership_id,revoked_grant_ids,reason,occurrence_id,recorded_at)
      VALUES (cid,p_tenant,'GrantAuthority',actor.principal_id,p_idempotency_key,h,r,'COMMITTED',NULL,'CR-B02-048/authority/v1',gid,gm,NULL,NULL,occ,at);
    RETURN QUERY SELECT 'COMMITTED'::text, gid, cid, ep, NULL::text, false;
END $$;

-- ---------------------------------------------------------------- 11. FG-04 RevokeAuthority with descendant cascade
CREATE FUNCTION api.revoke_authority(p_subject text, p_tenant uuid, p_grant_id uuid, p_reason text, p_idempotency_key text)
RETURNS TABLE (state text, grant_id uuid, revoked_grant_ids uuid[], command_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE h char(64); actor record; prior iam.authority_command; at timestamptz; g iam.authority_grant; ids uuid[]; x uuid; first boolean:=true;
        cid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); parent_holder uuid;
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_grant_id IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'revocation_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_reason IS NULL OR btrim(p_reason)='' OR char_length(p_reason)>4000 THEN RAISE EXCEPTION 'revocation_reason_required' USING ERRCODE='23514'; END IF;
    h:=api._payload_hash(jsonb_build_object('action','RevokeAuthority','tenant_id',p_tenant,'grant_id',p_grant_id,'reason',p_reason));
    PERFORM pol.take_authority_barrier(p_tenant);
    at:=clock_timestamp();
    SELECT * INTO actor FROM iam._tenant_actor(p_subject,p_tenant);
    IF actor.principal_id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO prior FROM iam.authority_command c WHERE c.tenant_id=p_tenant AND c.action_key='RevokeAuthority' AND c.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>actor.principal_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.state, prior.grant_id, prior.revoked_grant_ids, prior.id, true; RETURN;
    END IF;
    -- the subtree, locked in id order before it is read for the decision
    ids:=ARRAY(WITH RECURSIVE d AS (SELECT y.id FROM iam.authority_grant y WHERE y.tenant_id=p_tenant AND y.id=p_grant_id
                                    UNION SELECT c.id FROM d JOIN iam.authority_grant c ON c.tenant_id=p_tenant AND c.parent_grant_id=d.id)
               SELECT d.id FROM d ORDER BY d.id);
    PERFORM 1 FROM iam.authority_grant y WHERE y.tenant_id=p_tenant AND y.id=ANY(ids) ORDER BY y.id FOR UPDATE;
    SELECT * INTO g FROM iam.authority_grant y WHERE y.tenant_id=p_tenant AND y.id=p_grant_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'grant_not_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT p.membership_id INTO parent_holder FROM iam.authority_grant p WHERE p.tenant_id=p_tenant AND p.id=g.parent_grant_id;
    IF parent_holder IS DISTINCT FROM actor.membership_id THEN
        PERFORM 1 FROM api._prove(p_subject,p_tenant,actor.root_id,'RevokeAuthority');
    END IF;
    IF g.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'grant_already_revoked' USING ERRCODE='23514'; END IF;
    -- no owner lock-out: the owner's bootstrap grants are not revocable in slice A, not even by the owner (transfer/recovery come later)
    IF EXISTS (SELECT FROM iam.owner_bootstrap b JOIN iam.grant_terms t ON (t.tenant_id,t.command_id)=(b.tenant_id,b.command_id)
                WHERE b.tenant_id=p_tenant AND t.grant_id=p_grant_id) THEN
        RAISE EXCEPTION 'owner_bootstrap_grant_protected' USING ERRCODE='42501'; END IF;
    -- no self-release: a DENY is never lifted by the member it denies
    IF g.effect='DENY' AND g.membership_id=actor.membership_id THEN RAISE EXCEPTION 'self_deny_revocation_forbidden' USING ERRCODE='42501'; END IF;
    ids:=ARRAY(SELECT y.id FROM iam.authority_grant y WHERE y.tenant_id=p_tenant AND y.id=ANY(ids) AND y.revoked_at IS NULL
               ORDER BY (y.id<>p_grant_id), y.id);
    UPDATE iam.authority_grant y SET revoked_at=at, version=y.version+1, updated_at=at WHERE y.tenant_id=p_tenant AND y.id=ANY(ids);
    INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'iam.authority_command',cid::text,h,actor.principal_id,at,at,'RECORDED');
    FOREACH x IN ARRAY ids LOOP
        PERFORM iam._record_revision(p_tenant,(SELECT y.scope_id FROM iam.authority_grant y WHERE y.tenant_id=p_tenant AND y.id=x),'REVOKE',
                                     actor.principal_id,at,h,CASE WHEN first THEN occ END,x,at);
        first:=false;
    END LOOP;
    INSERT INTO iam.authority_command (id,tenant_id,action_key,actor_id,idempotency_key,payload_hash,request,state,hold_reason,change_scope_version,
        grant_id,membership_id,revoked_grant_ids,reason,occurrence_id,recorded_at)
      VALUES (cid,p_tenant,'RevokeAuthority',actor.principal_id,p_idempotency_key,h,jsonb_build_object('grant_id',p_grant_id,'reason',p_reason),
        'COMMITTED',NULL,'CR-B02-048/authority/v1',p_grant_id,NULL,ids,p_reason,occ,at);
    RETURN QUERY SELECT 'COMMITTED'::text, p_grant_id, ids, cid, false;
END $$;

-- ---------------------------------------------------------------- 12. ownership and privileges
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname, n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='api' AND p.proname IN ('_require_bound_subject','choose_first_owner_actions','add_member','grant_authority','revoke_authority'))
                OR (n.nspname='iam' AND p.proname IN ('grantable_action_check','check_grant_terms','_record_revision','_tenant_actor','grant_chain_current',
                                                       '_ts','_grant_request_invalid','_bootstrap_first_owner')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.nspname='api' THEN EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig); END IF;
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
        IF r.nspname='api' AND left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
