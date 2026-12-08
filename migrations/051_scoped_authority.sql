-- Scoped authority below the tenant root, context selection, the role-key registry and role assignment, and the command routes of the
-- 038/042 site writers (B02 slice C; build thread C of CLAUDE-B02-LEAD-01, 2026-12-08). Nothing in this file refers to its own number or name.
-- Owner decisions C10-DEC-0013 and C10-DEC-0016 (slice C: FND-B02-11, FND-B02-12, FND-B02-13); MC04 rulings R-02, R-04, R-08, R-09 (2026-12-07).
-- Sources (02_COMMAND_DESIGN_CANDIDATE.json /commands/n = C/n): C/2 SwitchContext, C/3 ResolveScope. No Master table holds role keys,
-- role assignments or context selections: the three new tables are support tables (K-2). Suite: tests/b02-scoped-authority-postgres.mjs.
--
-- WHAT THIS DOES
--   FND-B02-11 a scoped resolver (iam.resolve_scope_fact) over the TENANT, ENTITY, BUSINESS, SITE and LOCATION scopes and their parent chains
--          (iam.scope_chain: LOCATION -> SITE -> BUSINESS -> ENTITY -> TENANT, every link current now: the tenant ACTIVE, the entity scope
--          through 010 org.current_entity_scope, the business scope through 012 org.current_business_scope, the site and location scope
--          intervals). R-08 (does a grant at a higher scope also authorize lower scopes?) is NOT decided: the switch
--          iam.scope_inheritance_mode() answers OFF and the resolver refuses any other value with 55000 HELD, so a grant authorizes
--          ONLY its exact scope; an ALLOW above answers ANCESTOR_GRANT_NOT_INHERITED. R-02: DENY wins: a current DENY of the member for the
--          action at the scope OR at any ancestor scope answers DENY_FACT; a delegated ALLOW authorizes only while its whole chain is
--          current (048 iam.grant_chain_current: every link ALLOW, unrevoked, in force, held by a current ACTIVE member) and no delegator
--          holds a current DENY for the action at the scope or an ancestor (a deny-only parent never delegates); a capped leaf stays
--          UNRESOLVED_CURRENCY (H3). Facts that authorize: ROOT_ALLOW_FACT (tenant root), SCOPED_ALLOW_FACT, DELEGATED_ALLOW_FACT.
--          C/3 api.resolve_scope records the caller's own decision (allowed or not) in iam.scope_decision. C/2 api.switch_context selects
--          a current scope from the supplied tenant/entity/business/site/location ids (an ordinary direct operation, MC04: no review)
--          under a SwitchContext grant at that exact scope and returns its scope version (the caller's gap-free selection version).
--          api.grant_authority (048) accepts a current scope below the tenant root (048 D-2 closed); its body is otherwise word for word.
--          iam.require_scope_audit_producer (029) admits an ALLOW decision below the root held through the principal's tenant-root membership
--          (memberships are tenant-root only, R-05), with the exact-scope grant and no DENY at the scope or an ancestor; TENANT-scope
--          decisions are judged exactly as before.
--   FND-B02-12 R-09: iam.role_key (a typed, tenant-scoped registry; role kind REVIEWER only) written by api.register_role_key; iam.role_assignment
--          (append-only versions ASSIGN/REVOKE per tenant, role key, principal and scope, tied to the principal's root membership) written by
--          api.assign_role_key with bounded native authority (AssignRoleKey at the exact assignment scope), an expected version, a receipt
--          and an audit record; iam.role_key_eligibility is the lookup slice E calls. No review function changes here: reviewer_role_keys
--          is NOT declared effective (E owns api.cast_review and the review functions, K-3).
--   FND-B02-13 api.command_create_site / command_pause_site / command_resume_site / command_close_site: the command routes of the 038/042 site
--          writers (unchanged): the H1 binding guard, the authority proof, resource admission, the writer, then one command receipt and one
--          audit record; a replay returns the original receipt; a key first used on the direct path is refused (23505).
--   Grantable-action check for slice F: iam.action_registration_state (non-raising; calls the 048 check, never changes it).
--   K-1: SwitchContext, RegisterRoleKey and AssignRoleKey are new rows of iam.grantable_action (NONMONETARY, SUPPORTED, tenant-grantable,
--   not first-owner defaults). Every writer is api.* SECURITY DEFINER, owned by c10_definer, SET search_path=pg_catalog, pg_temp, EXECUTE to
--   c10_app_writer only. Each: api._require_bound_subject first (H1: the compatibility stage is HELD 55000), pol.require_read_committed,
--   request validation, [graph writers: pol.take_authority_barrier FIRST], the authority proof, the tenant context (049 api._aud_context;
--   the caller's c10.aud_tenant is saved, cleared and restored, no SET clause), scope locks, sas.resource_admission(MANDATORY) (K-5), the
--   idempotency key lock and replay, the domain lock, effects, one 049 audit record (K-4 order). New tables: FORCE RLS, c10_definer policies
--   tenant_id = aud.rls_tenant(), tenant-scoped FKs (role tables -> iam.scope_registry), append-only.
--
-- DESIGN DECISIONS WHERE THE SOURCE IS SILENT (each listed for the Lead)
--   C-1 A LOCATION's scope ancestry is SITE -> BUSINESS -> ENTITY -> TENANT; parent locations (org.location.parent_location_id) are not
--       authority ancestors. With R-08 OFF ancestry only decides DENY precedence; whether a parent location's DENY covers its children
--       belongs with R-08.
--   C-2 DENY precedence is conservative: a DENY at any ancestor scope wins over an exact-scope ALLOW (R-02 "DENY wins").
--   C-3 ResolveScope resolves the CALLER's own authority (the request names no subject), needs no grant, writes no command receipt and takes
--       no idempotency key (C/3 effects: none); each call records one decision. amount/currency (H3), record_refs, requested_field_paths
--       and context_rule_ref are HELD (55000): grants are SCOPE_ALL with the registered default fields, and an absent record context is
--       never authorization to all records.
--   C-4 scope_version (C/2 result) is the caller's gap-free context-selection version in the tenant (1, 2, ...); a client cache keyed by
--       an older version is stale ("clear previous cache"). It is not an authority-revision epoch.
--   C-5 GrantAuthority stays an administrative capability held at the tenant root (048 D-6); this file does not let a holder below the root
--       grant within its own scope. RegisterRoleKey is authorized at the tenant root; AssignRoleKey and SwitchContext at the exact scope.
--   C-6 Role assignment needs the assignee's current ACTIVE tenant-root membership for ASSIGN (REVOKE may end an assignment of a member who
--       has left); self-assignment is refused; one current assignment per (role key, principal, scope).
--   C-7 The 038/042 direct site writers stay executable (earlier suites call them); a key first used there cannot be replayed through
--       the route (23505). Whether to revoke them from c10_app_writer is listed for the Lead.

DO $$ BEGIN
    IF to_regprocedure('api._require_bound_subject(text)') IS NULL OR to_regclass('iam.grantable_action') IS NULL OR to_regclass('org.location') IS NULL
       OR to_regprocedure('api._append_audit(uuid,uuid,uuid,uuid,text,text,uuid,character)') IS NULL
       OR to_regprocedure('sas.resource_admission(text,text,text,text,timestamptz)') IS NULL THEN
        RAISE EXCEPTION 'this migration requires 046, 048, 049 and 050'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. the R-08 switch, the scope chain, the registration state
CREATE FUNCTION iam.scope_inheritance_mode() RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT 'OFF'::text $$;

-- The scope and its ancestors, every one current now (depth 0 = the scope). Empty when the scope or any link of its chain is not current.
CREATE FUNCTION iam.scope_chain(p_tenant uuid, p_scope uuid) RETURNS TABLE (scope_id uuid, scope_kind text, depth integer)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE s iam.scope_registry; at timestamptz := statement_timestamp(); root uuid; ent uuid; bus uuid; site uuid;
BEGIN
    SELECT * INTO s FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_scope AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to);
    IF NOT FOUND THEN RETURN; END IF;
    SELECT r.id INTO root FROM iam.scope_registry r JOIN sas.tenant t ON t.id=r.tenant_id
     WHERE r.tenant_id=p_tenant AND r.scope_kind='TENANT' AND t.state='ACTIVE' AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to);
    IF root IS NULL THEN RETURN; END IF;
    IF s.scope_kind='TENANT' THEN
        IF s.id<>root THEN RETURN; END IF;
        RETURN QUERY SELECT s.id, 'TENANT'::text, 0; RETURN;
    END IF;
    ent := org.current_entity_scope(p_tenant, s.entity_id);
    IF ent IS NULL OR (s.scope_kind='ENTITY' AND ent<>s.id) THEN RETURN; END IF;
    IF s.scope_kind='ENTITY' THEN RETURN QUERY VALUES (s.id,'ENTITY'::text,0),(root,'TENANT',1); RETURN; END IF;
    bus := org.current_business_scope(p_tenant, s.entity_id, s.business_id);
    IF bus IS NULL OR (s.scope_kind='BUSINESS' AND bus<>s.id) THEN RETURN; END IF;
    IF s.scope_kind='BUSINESS' THEN RETURN QUERY VALUES (s.id,'BUSINESS'::text,0),(ent,'ENTITY',1),(root,'TENANT',2); RETURN; END IF;
    SELECT r.id INTO site FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='SITE' AND r.site_id=s.site_id AND r.business_id=s.business_id
       AND r.entity_id=s.entity_id AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to);
    IF site IS NULL OR (s.scope_kind='SITE' AND site<>s.id) THEN RETURN; END IF;
    IF s.scope_kind='SITE' THEN RETURN QUERY VALUES (s.id,'SITE'::text,0),(bus,'BUSINESS',1),(ent,'ENTITY',2),(root,'TENANT',3); RETURN; END IF;
    IF s.scope_kind='LOCATION' THEN RETURN QUERY VALUES (s.id,'LOCATION'::text,0),(site,'SITE',1),(bus,'BUSINESS',2),(ent,'ENTITY',3),(root,'TENANT',4); END IF;
END $$;

-- The grantable-action check as a value (slice F owns its later change): the subject kind of a registered SUPPORTED action whose handler
-- exists and whose tenant registry kind agrees, else UNKNOWN, HELD, HANDLER_MISSING or REGISTRY_DRIFT. It calls the 048 check unchanged.
CREATE FUNCTION iam.action_registration_state(p_tenant uuid, p_action text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    RETURN iam.grantable_action_check(p_tenant, p_action);
EXCEPTION WHEN check_violation THEN
    RETURN CASE SQLERRM WHEN 'action_not_grantable: held' THEN 'HELD' WHEN 'action_not_grantable: handler_missing' THEN 'HANDLER_MISSING'
                        WHEN 'action_not_grantable: registry_drift' THEN 'REGISTRY_DRIFT' ELSE 'UNKNOWN' END;
END $$;

-- ---------------------------------------------------------------- 2. the scoped resolver (FND-B02-11; R-02, R-08 OFF)
CREATE FUNCTION iam.resolve_scope_fact(p_subject text, p_tenant uuid, p_scope uuid, p_action text)
RETURNS TABLE (principal_id uuid, membership_id uuid, fact text)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE a record; chain uuid[]; reg text; at timestamptz := clock_timestamp();
BEGIN
    IF iam.scope_inheritance_mode() IS DISTINCT FROM 'OFF' THEN
        RAISE EXCEPTION 'HELD: R-08 ancestor-scope inheritance is not decided; only the OFF switch is supported' USING ERRCODE='55000'; END IF;
    SELECT * INTO a FROM iam._tenant_actor(p_subject, p_tenant) LIMIT 1;
    IF a.principal_id IS NULL THEN RETURN QUERY SELECT NULL::uuid, NULL::uuid, 'NOT_A_MEMBER'::text; RETURN; END IF;
    SELECT array_agg(c.scope_id ORDER BY c.depth) INTO chain FROM iam.scope_chain(p_tenant, p_scope) c;
    IF chain IS NULL THEN RETURN QUERY SELECT a.principal_id, a.membership_id, 'SCOPE_NOT_CURRENT'::text; RETURN; END IF;
    reg := iam.action_registration_state(p_tenant, p_action);
    IF reg NOT IN ('MONETARY','NONMONETARY') THEN RETURN QUERY SELECT a.principal_id, a.membership_id, 'ACTION_NOT_REGISTERED'::text; RETURN; END IF;
    RETURN QUERY
    WITH g AS (
        SELECT x.* FROM iam.authority_grant x
         WHERE x.tenant_id=p_tenant AND x.membership_id=a.membership_id AND x.action_key=p_action AND x.scope_id=ANY(chain)
           AND x.revoked_at IS NULL AND x.valid_from<=at AND (x.valid_to IS NULL OR at<x.valid_to)
    ), leaf AS (SELECT * FROM g WHERE g.scope_id=p_scope AND g.effect='ALLOW')
    SELECT a.principal_id, a.membership_id, CASE
        WHEN EXISTS (SELECT FROM g WHERE g.effect='DENY') THEN 'DENY_FACT'
        WHEN NOT EXISTS (SELECT FROM leaf) THEN
             CASE WHEN EXISTS (SELECT FROM g WHERE g.effect='ALLOW') THEN 'ANCESTOR_GRANT_NOT_INHERITED' ELSE 'NO_CURRENT_GRANT' END
        WHEN EXISTS (SELECT FROM leaf l WHERE l.parent_grant_id IS NOT NULL AND (NOT iam.grant_chain_current(p_tenant, l.id, at) OR EXISTS (
                WITH RECURSIVE anc AS (
                    SELECT p.* FROM iam.authority_grant p WHERE p.tenant_id=p_tenant AND p.id=l.parent_grant_id
                    UNION
                    SELECT q.* FROM anc JOIN iam.authority_grant q ON q.tenant_id=p_tenant AND q.id=anc.parent_grant_id)
                SELECT FROM anc WHERE anc.action_key<>p_action OR anc.scope_id<>p_scope OR EXISTS (
                    SELECT FROM iam.authority_grant d WHERE d.tenant_id=p_tenant AND d.membership_id=anc.membership_id AND d.action_key=p_action
                       AND d.effect='DENY' AND d.scope_id=ANY(chain) AND d.revoked_at IS NULL AND d.valid_from<=at AND (d.valid_to IS NULL OR at<d.valid_to)))))
             THEN 'UNRESOLVED_ANCESTRY'
        WHEN EXISTS (SELECT FROM leaf WHERE leaf.amount_cap IS NOT NULL) THEN 'UNRESOLVED_CURRENCY'
        WHEN EXISTS (SELECT FROM leaf WHERE leaf.parent_grant_id IS NULL) THEN
             CASE WHEN cardinality(chain)=1 THEN 'ROOT_ALLOW_FACT' ELSE 'SCOPED_ALLOW_FACT' END
        ELSE 'DELEGATED_ALLOW_FACT' END;
END $$;

-- The C writers' authority proof (the shared barrier, like 040 api._prove) and decision producer (like 035 api._mint). 034-050 writers keep
-- api._prove/_mint unchanged.
CREATE FUNCTION api._prove_scoped(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS TABLE (principal_id uuid, membership_id uuid, fact text)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE r record;
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    IF p_subject IS NULL OR p_tenant IS NULL OR p_scope IS NULL OR p_action IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT * INTO r FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, p_action);
    IF r.fact IS NULL OR r.fact NOT IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501', DETAIL=coalesce(r.fact,'NOT_A_MEMBER'); END IF;
    RETURN QUERY SELECT r.principal_id, r.membership_id, r.fact;
END $$;

CREATE FUNCTION api._mint_scoped(p_subject text, p_tenant uuid, p_scope uuid, p_action text)
RETURNS TABLE (actor_id uuid, membership_id uuid, authority_decision_id uuid, fact text)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE who record; at timestamptz; did uuid := gen_random_uuid();
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    SELECT * INTO who FROM api._prove_scoped(p_subject, p_tenant, p_scope, p_action);
    at := clock_timestamp();
    INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
      VALUES (did,p_tenant,1,at,at,who.principal_id,who.membership_id,p_scope,p_action,true,who.fact,NULL,at);
    RETURN QUERY SELECT who.principal_id, who.membership_id, did, who.fact;
END $$;

-- 029 producer guard: an ALLOW decision below the tenant root is held through the principal's tenant-root membership (R-05) and needs the
-- exact-scope ALLOW grant and no DENY at the scope or any ancestor scope; a TENANT-scope decision is judged exactly as in 029.
-- (034 reset this function's row_security setting; none is set here.)
CREATE OR REPLACE FUNCTION iam.require_scope_audit_producer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE kind text; chain uuid[];
BEGIN
    IF NOT NEW.allowed THEN RETURN NEW; END IF;
    IF NEW.membership_id IS NULL OR NEW.decided_at>clock_timestamp() THEN
        RAISE EXCEPTION 'ALLOW scope decision needs a membership and cannot be future-dated' USING ERRCODE='23514';
    END IF;
    SELECT s.scope_kind INTO kind FROM iam.scope_registry s WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.scope_id;
    IF kind IS NOT NULL AND kind<>'TENANT' THEN
        SELECT array_agg(c.scope_id ORDER BY c.depth) INTO chain FROM iam.scope_chain(NEW.tenant_id, NEW.scope_id) c;
        IF chain IS NULL OR NOT EXISTS (SELECT 1 FROM iam.membership m
            WHERE m.tenant_id=NEW.tenant_id AND m.id=NEW.membership_id AND m.principal_id=NEW.principal_id AND m.scope_id=chain[cardinality(chain)]
              AND m.state='ACTIVE' AND m.valid_from<=NEW.decided_at AND (m.valid_to IS NULL OR m.valid_to>NEW.decided_at)) THEN
            RAISE EXCEPTION 'ALLOW scope decision below the tenant root requires the principal''s own ACTIVE tenant-root membership and a current scope chain' USING ERRCODE='23514';
        END IF;
    ELSIF NOT EXISTS (SELECT 1 FROM iam.membership m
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
        WHERE g.tenant_id=NEW.tenant_id AND g.membership_id=NEW.membership_id AND (g.scope_id=NEW.scope_id OR g.scope_id=ANY(chain)) AND g.action_key=NEW.action_key
          AND g.effect='DENY' AND g.valid_from<=NEW.decided_at AND (g.valid_to IS NULL OR g.valid_to>NEW.decided_at)
          AND (g.revoked_at IS NULL OR g.revoked_at>NEW.decided_at)) THEN
        RAISE EXCEPTION 'ALLOW scope decision is overridden by a current DENY grant' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 3. support tables (K-2): role keys, role assignments, context selections
CREATE TABLE iam.role_key (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    role_key text NOT NULL CHECK (role_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    role_kind text NOT NULL CHECK (role_kind IN ('REVIEWER')),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    registered_at timestamptz NOT NULL CHECK (isfinite(registered_at)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, role_key),
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX role_key_actor ON iam.role_key(actor_id);
CREATE INDEX role_key_decision ON iam.role_key(tenant_id, authority_decision_id);
CREATE INDEX role_key_occurrence ON iam.role_key(tenant_id, occurrence_id);
CREATE TRIGGER preserve_role_key BEFORE UPDATE OR DELETE OR TRUNCATE ON iam.role_key FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

CREATE TABLE iam.role_assignment (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    role_key_id uuid NOT NULL,
    principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    membership_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    version integer NOT NULL CHECK (version >= 1),
    operation text NOT NULL CHECK (operation IN ('ASSIGN','REVOKE')),
    prior_id uuid,
    valid_from timestamptz NOT NULL CHECK (isfinite(valid_from)),
    valid_to timestamptz CHECK (valid_to IS NULL OR (isfinite(valid_to) AND valid_to > valid_from)),
    reason text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 4000),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, role_key_id, principal_id, scope_id, version),
    UNIQUE (tenant_id, idempotency_key),
    CHECK ((version = 1) = (prior_id IS NULL)),
    CHECK (version > 1 OR operation = 'ASSIGN'),
    CHECK ((operation = 'REVOKE') = (reason IS NOT NULL) AND (operation = 'ASSIGN' OR valid_to IS NULL)),
    CHECK (actor_id <> principal_id),
    FOREIGN KEY (tenant_id, role_key_id) REFERENCES iam.role_key(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, membership_id) REFERENCES iam.membership(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, prior_id) REFERENCES iam.role_assignment(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX role_assignment_key ON iam.role_assignment(tenant_id, role_key_id);
CREATE INDEX role_assignment_principal ON iam.role_assignment(principal_id);
CREATE INDEX role_assignment_membership ON iam.role_assignment(tenant_id, membership_id);
CREATE INDEX role_assignment_scope ON iam.role_assignment(tenant_id, scope_id);
CREATE INDEX role_assignment_prior ON iam.role_assignment(tenant_id, prior_id) WHERE prior_id IS NOT NULL;
CREATE INDEX role_assignment_actor ON iam.role_assignment(actor_id);
CREATE INDEX role_assignment_decision ON iam.role_assignment(tenant_id, authority_decision_id);
CREATE INDEX role_assignment_occurrence ON iam.role_assignment(tenant_id, occurrence_id);
-- One gap-free chain per (tenant, role key, principal, scope): the next version, linked to the current head; the membership is the
-- principal's tenant-root membership.
CREATE FUNCTION iam.check_role_assignment() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE head iam.role_assignment;
BEGIN
    SELECT * INTO head FROM iam.role_assignment x WHERE (x.tenant_id,x.role_key_id,x.principal_id,x.scope_id)=(NEW.tenant_id,NEW.role_key_id,NEW.principal_id,NEW.scope_id)
     ORDER BY x.version DESC LIMIT 1;
    IF NEW.version IS DISTINCT FROM coalesce(head.version,0)+1 OR NEW.prior_id IS DISTINCT FROM head.id THEN
        RAISE EXCEPTION 'role_assignment_chain_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM iam.membership m JOIN iam.scope_registry s ON (s.tenant_id,s.id)=(m.tenant_id,m.scope_id)
                    WHERE (m.tenant_id,m.id)=(NEW.tenant_id,NEW.membership_id) AND m.principal_id=NEW.principal_id AND s.scope_kind='TENANT')
       OR (head.id IS NOT NULL AND head.membership_id<>NEW.membership_id AND NEW.operation='REVOKE') THEN
        RAISE EXCEPTION 'role_assignment_membership_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_role_assignment BEFORE INSERT ON iam.role_assignment FOR EACH ROW EXECUTE FUNCTION iam.check_role_assignment();
CREATE TRIGGER preserve_role_assignment BEFORE UPDATE OR DELETE OR TRUNCATE ON iam.role_assignment FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

CREATE TABLE iam.context_selection (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    membership_id uuid NOT NULL,
    version integer NOT NULL CHECK (version >= 1),
    prior_id uuid,
    scope_id uuid NOT NULL,
    authority_decision_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    selected_at timestamptz NOT NULL CHECK (isfinite(selected_at)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, principal_id, version),
    UNIQUE (tenant_id, idempotency_key),
    CHECK ((version = 1) = (prior_id IS NULL)),
    FOREIGN KEY (tenant_id, membership_id) REFERENCES iam.membership(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, prior_id) REFERENCES iam.context_selection(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX context_selection_principal ON iam.context_selection(principal_id);
CREATE INDEX context_selection_membership ON iam.context_selection(tenant_id, membership_id);
CREATE INDEX context_selection_scope ON iam.context_selection(tenant_id, scope_id);
CREATE INDEX context_selection_prior ON iam.context_selection(tenant_id, prior_id) WHERE prior_id IS NOT NULL;
CREATE INDEX context_selection_decision ON iam.context_selection(tenant_id, authority_decision_id);
CREATE INDEX context_selection_occurrence ON iam.context_selection(tenant_id, occurrence_id);
CREATE FUNCTION iam.check_context_selection() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE head iam.context_selection;
BEGIN
    SELECT * INTO head FROM iam.context_selection x WHERE (x.tenant_id,x.principal_id)=(NEW.tenant_id,NEW.principal_id) ORDER BY x.version DESC LIMIT 1;
    IF NEW.version IS DISTINCT FROM coalesce(head.version,0)+1 OR NEW.prior_id IS DISTINCT FROM head.id THEN
        RAISE EXCEPTION 'context_selection_chain_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_context_selection BEFORE INSERT ON iam.context_selection FOR EACH ROW EXECUTE FUNCTION iam.check_context_selection();
CREATE TRIGGER preserve_context_selection BEFORE UPDATE OR DELETE OR TRUNCATE ON iam.context_selection FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- The principal's current selection (invoker; the caller has set the tenant context).
CREATE FUNCTION iam.current_context(p_tenant uuid, p_principal uuid) RETURNS TABLE (scope_id uuid, scope_version integer, scope_current boolean)
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT c.scope_id, c.version, EXISTS (SELECT FROM iam.scope_chain(c.tenant_id, c.scope_id))
      FROM iam.context_selection c WHERE c.tenant_id=p_tenant AND c.principal_id=p_principal ORDER BY c.version DESC LIMIT 1
$$;

-- R-09 lookup for slice E: is the principal a current holder of the role key at EXACTLY this scope (R-08 OFF)? The caller (a definer review
-- function) sets the tenant context first (049 api._aud_context); without it the lookup refuses rather than answer NOT_ASSIGNED.
CREATE FUNCTION iam.role_key_eligibility(p_tenant uuid, p_principal uuid, p_scope uuid, p_role_key text)
RETURNS TABLE (reason text, assignment_id uuid, assignment_version integer)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE rk iam.role_key; head iam.role_assignment; at timestamptz := clock_timestamp();
BEGIN
    IF p_tenant IS NULL OR aud.rls_tenant() IS DISTINCT FROM p_tenant THEN
        RAISE EXCEPTION 'role lookup requires the tenant context' USING ERRCODE='42501'; END IF;
    SELECT * INTO rk FROM iam.role_key k WHERE k.tenant_id=p_tenant AND k.role_key=p_role_key;
    IF NOT FOUND THEN RETURN QUERY SELECT 'ROLE_KEY_UNKNOWN'::text, NULL::uuid, NULL::integer; RETURN; END IF;
    IF NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, p_scope)) THEN RETURN QUERY SELECT 'SCOPE_NOT_CURRENT'::text, NULL::uuid, NULL::integer; RETURN; END IF;
    SELECT * INTO head FROM iam.role_assignment x WHERE (x.tenant_id,x.role_key_id,x.principal_id,x.scope_id)=(p_tenant,rk.id,p_principal,p_scope)
     ORDER BY x.version DESC LIMIT 1;
    IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_ASSIGNED'::text, NULL::uuid, NULL::integer; RETURN; END IF;
    RETURN QUERY SELECT CASE
        WHEN head.operation='REVOKE' THEN 'ASSIGNMENT_REVOKED'
        WHEN head.valid_to IS NOT NULL AND at>=head.valid_to THEN 'ASSIGNMENT_EXPIRED'
        WHEN NOT EXISTS (SELECT FROM iam.membership m JOIN iam.principal pr ON pr.id=m.principal_id
                          WHERE (m.tenant_id,m.id)=(p_tenant,head.membership_id) AND m.state='ACTIVE' AND pr.state='ACTIVE'
                            AND m.valid_from<=at AND (m.valid_to IS NULL OR at<m.valid_to)) THEN 'MEMBERSHIP_NOT_CURRENT'
        ELSE 'ELIGIBLE' END, head.id, head.version;
END $$;

-- ---------------------------------------------------------------- 4. K-1: the new tenant-grantable actions
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('SwitchContext','NONMONETARY','switch_context','051','SUPPORTED',false),
    ('RegisterRoleKey','NONMONETARY','register_role_key','051','SUPPORTED',false),
    ('AssignRoleKey','NONMONETARY','assign_role_key','051','SUPPORTED',false);

-- ---------------------------------------------------------------- 5. GrantAuthority below the tenant root (048 D-2 closed)
-- The 048 body word for word, except: a scope below the root must have a current scope chain, and SCOPE_BELOW_TENANT_ROOT_UNSUPPORTED
-- is no longer a hold (R-08 stays OFF in the resolver: such a grant authorizes its exact scope only).
CREATE OR REPLACE FUNCTION api.grant_authority(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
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
    -- below the tenant root: the whole scope chain (entity, business, site, location) must be current now
    IF kind<>'TENANT' AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant,v_scope)) THEN
        RAISE EXCEPTION 'grant_scope_not_current' USING ERRCODE='23514'; END IF;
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
    hold:=CASE WHEN r->>'record_selector_kind'<>'SCOPE_ALL' THEN 'RECORD_SELECTOR_NARROWING_UNSUPPORTED'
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

-- ---------------------------------------------------------------- 6. C/3 ResolveScope
CREATE FUNCTION api.resolve_scope(p_subject text, p_tenant uuid, p_request jsonb) RETURNS TABLE (decision_id uuid, allowed boolean, reason_code text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE r jsonb := p_request; k text; v_scope uuid; v_action text; f record; at timestamptz; did uuid := gen_random_uuid();
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR r IS NULL OR jsonb_typeof(r)<>'object' THEN RAISE EXCEPTION 'resolve_scope_request_invalid' USING ERRCODE='23514'; END IF;
    FOR k IN SELECT jsonb_object_keys(r) LOOP
        IF k NOT IN ('action_key','scope_id','amount','record_refs','requested_field_paths','context_rule_ref','currency') THEN
            RAISE EXCEPTION 'resolve_scope_request_invalid' USING ERRCODE='23514', DETAIL='unknown property '||k; END IF;
    END LOOP;
    IF jsonb_typeof(r->'action_key') IS DISTINCT FROM 'string' OR (r->>'action_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR jsonb_typeof(r->'scope_id') IS DISTINCT FROM 'string' OR (r->>'scope_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR (r ? 'amount' AND NOT r ? 'currency')
       OR (r ? 'amount' AND (jsonb_typeof(r->'amount')<>'string' OR (r->>'amount') COLLATE "C" !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$' OR length(r->>'amount')>36))
       OR (r ? 'currency' AND (jsonb_typeof(r->'currency')<>'string' OR (r->>'currency') COLLATE "C" !~ '^[A-Z]{3}$')) THEN
        RAISE EXCEPTION 'resolve_scope_request_invalid' USING ERRCODE='23514'; END IF;
    IF r ? 'amount' OR r ? 'currency' THEN
        RAISE EXCEPTION 'HELD: amount resolution needs the native amount proof (H3); resolve without amount and currency' USING ERRCODE='55000'; END IF;
    IF r ? 'record_refs' OR r ? 'requested_field_paths' OR r ? 'context_rule_ref' THEN
        RAISE EXCEPTION 'HELD: record, field and context-rule resolution is not supported; grants are SCOPE_ALL with the registered default fields' USING ERRCODE='55000'; END IF;
    v_scope := (r->>'scope_id')::uuid; v_action := r->>'action_key';
    PERFORM pol.authority_barrier_shared(p_tenant);
    IF NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=v_scope) THEN
        RAISE EXCEPTION 'resolve_scope_scope_not_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT * INTO f FROM iam.resolve_scope_fact(p_subject, p_tenant, v_scope, v_action);
    IF f.principal_id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    at := clock_timestamp();
    INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
      VALUES (did,p_tenant,1,at,at,f.principal_id,f.membership_id,v_scope,v_action,
              f.fact IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT'),f.fact,NULL,at);
    RETURN QUERY SELECT did, f.fact IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT'), f.fact;
END $$;

-- ---------------------------------------------------------------- 7. C/2 SwitchContext
CREATE FUNCTION api.switch_context(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (scope_id uuid, scope_version integer, selection_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); r jsonb := p_request; k text; u text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        v_e uuid; v_b uuid; v_s uuid; v_l uuid; lvl text; sel uuid; w record; h char(64); prior ops.command_receipt; head iam.context_selection; at timestamptz;
        s bigint; pj jsonb; nv integer; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); cid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR r IS NULL OR jsonb_typeof(r)<>'object' THEN
        RAISE EXCEPTION 'context_request_invalid' USING ERRCODE='23514'; END IF;
    FOR k IN SELECT jsonb_object_keys(r) LOOP
        IF k NOT IN ('tenant_id','entity_id','business_id','site_id','location_id') OR jsonb_typeof(r->k)<>'string' OR (r->>k) COLLATE "C" !~ u THEN
            RAISE EXCEPTION 'context_request_invalid' USING ERRCODE='23514', DETAIL=k; END IF;
    END LOOP;
    IF NOT r ? 'tenant_id' OR (r->>'tenant_id')::uuid<>p_tenant THEN RAISE EXCEPTION 'context_request_invalid' USING ERRCODE='23514', DETAIL='tenant_id'; END IF;
    v_e := (r->>'entity_id')::uuid; v_b := (r->>'business_id')::uuid; v_s := (r->>'site_id')::uuid; v_l := (r->>'location_id')::uuid;
    h := api._payload_hash(jsonb_build_object('action','SwitchContext','tenant_id',p_tenant,'entity_id',v_e,'business_id',v_b,'site_id',v_s,'location_id',v_l));
    PERFORM pol.authority_barrier_shared(p_tenant);   -- the shared graph lock before any scope read (R-04; no graph write here)
    lvl := CASE WHEN v_l IS NOT NULL THEN 'LOCATION' WHEN v_s IS NOT NULL THEN 'SITE' WHEN v_b IS NOT NULL THEN 'BUSINESS' WHEN v_e IS NOT NULL THEN 'ENTITY' ELSE 'TENANT' END;
    at := clock_timestamp();
    -- the deepest supplied level selects the scope; its row must carry every supplied ancestor id
    SELECT x.id INTO sel FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.scope_kind=lvl AND x.valid_from<=at AND (x.valid_to IS NULL OR at<x.valid_to)
       AND (v_l IS NULL OR x.location_id=v_l) AND (v_s IS NULL OR x.site_id=v_s) AND (v_b IS NULL OR x.business_id=v_b) AND (v_e IS NULL OR x.entity_id=v_e);
    IF sel IS NULL THEN
        IF EXISTS (SELECT FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.scope_kind=lvl AND x.valid_from<=at AND (x.valid_to IS NULL OR at<x.valid_to)
                      AND CASE lvl WHEN 'LOCATION' THEN x.location_id=v_l WHEN 'SITE' THEN x.site_id=v_s WHEN 'BUSINESS' THEN x.business_id=v_b
                                   WHEN 'ENTITY' THEN x.entity_id=v_e ELSE false END) THEN
            RAISE EXCEPTION 'context_hierarchy_mismatch' USING ERRCODE='23514'; END IF;
        RAISE EXCEPTION 'context_scope_not_current' USING ERRCODE='23503';
    END IF;
    IF NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sel)) THEN RAISE EXCEPTION 'context_scope_not_current' USING ERRCODE='23503'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sel, 'SwitchContext');
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('iam.context_selection.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'SwitchContext',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'scope_id')::uuid, (prior.result_projection->>'scope_version')::integer, (prior.result_projection->>'selection_id')::uuid,
            prior.id, (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.occurrence_id)=(p_tenant,prior.occurrence_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('iam.context_selection:'||p_tenant::text||':'||w.actor_id::text, 0));
    SELECT * INTO head FROM iam.context_selection x WHERE (x.tenant_id,x.principal_id)=(p_tenant,w.actor_id) ORDER BY x.version DESC LIMIT 1;
    nv := coalesce(head.version,0)+1; at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'iam.command',rcp::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO iam.context_selection (id,tenant_id,principal_id,membership_id,version,prior_id,scope_id,authority_decision_id,occurrence_id,idempotency_key,payload_hash,selected_at)
      VALUES (cid,p_tenant,w.actor_id,w.membership_id,nv,head.id,sel,w.authority_decision_id,occ,p_idempotency_key,h,at);
    pj := jsonb_build_object('scope_id',sel::text,'scope_version',nv,'selection_id',cid::text);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'SwitchContext',p_idempotency_key,h,'RECORDED',w.actor_id,sel,'0.4-semantic-audit-candidate',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
    s := api._append_audit(p_tenant, sel, w.actor_id, occ, 'SwitchContext', 'iam.context_selection', cid, h);
    RETURN QUERY SELECT sel, nv, cid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 8. R-09 RegisterRoleKey and AssignRoleKey
CREATE FUNCTION api.register_role_key(p_subject text, p_tenant uuid, p_role_key text, p_role_kind text, p_idempotency_key text)
RETURNS TABLE (role_key_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); root uuid; prior ops.command_receipt; at timestamptz; s bigint; pj jsonb;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); kid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_role_key IS NULL OR p_role_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR p_role_kind IS NULL OR p_role_kind NOT IN ('REVIEWER')
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'role_key_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','RegisterRoleKey','tenant_id',p_tenant,'role_key',p_role_key,'role_kind',p_role_kind));
    PERFORM pol.take_authority_barrier(p_tenant);    -- K-4: the authority graph lock first (role keys are part of the authority graph, R-04)
    SELECT a.root_id INTO root FROM iam._tenant_actor(p_subject, p_tenant) a;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'RegisterRoleKey');
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('iam.role_key.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterRoleKey',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'role_key_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.occurrence_id)=(p_tenant,prior.occurrence_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF EXISTS (SELECT FROM iam.role_key x WHERE (x.tenant_id,x.role_key)=(p_tenant,p_role_key)) THEN
        RAISE EXCEPTION 'role_key_already_registered' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'iam.command',rcp::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO iam.role_key (id,tenant_id,role_key,role_kind,actor_id,authority_decision_id,occurrence_id,idempotency_key,payload_hash,registered_at)
      VALUES (kid,p_tenant,p_role_key,p_role_kind,w.actor_id,w.authority_decision_id,occ,p_idempotency_key,h,at);
    pj := jsonb_build_object('role_key_id',kid::text,'role_key',p_role_key,'role_kind',p_role_kind);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterRoleKey',p_idempotency_key,h,'RECORDED',w.actor_id,root,'0.4-semantic-audit-candidate',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'RegisterRoleKey', 'iam.role_key', kid, h);
    RETURN QUERY SELECT kid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE FUNCTION api.assign_role_key(p_subject text, p_tenant uuid, p_scope uuid, p_role_key text, p_principal uuid, p_operation text,
    p_expected_version integer, p_valid_to timestamptz, p_reason text, p_idempotency_key text)
RETURNS TABLE (assignment_id uuid, version integer, operation text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); rs text; bid uuid; prior ops.command_receipt; rk iam.role_key;
        head iam.role_assignment; gm uuid; root uuid; cur integer; at timestamptz; s bigint; pj jsonb;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); aid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    rs := normalize(p_reason, NFC);
    IF p_tenant IS NULL OR p_scope IS NULL OR p_principal IS NULL OR p_role_key IS NULL OR p_role_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_operation IS NULL OR p_operation NOT IN ('ASSIGN','REVOKE') OR p_expected_version IS NULL OR p_expected_version<0
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR (rs IS NOT NULL AND char_length(rs) NOT BETWEEN 1 AND 4000) OR ((p_operation='REVOKE') <> (rs IS NOT NULL))
       OR (p_operation='REVOKE' AND p_valid_to IS NOT NULL) OR (p_valid_to IS NOT NULL AND NOT isfinite(p_valid_to)) THEN
        RAISE EXCEPTION 'role_assignment_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','AssignRoleKey','tenant_id',p_tenant,'scope_id',p_scope,'role_key',p_role_key,'principal_id',p_principal,
        'operation',p_operation,'expected_version',p_expected_version,'valid_to',api._instant(p_valid_to),'reason',rs));
    PERFORM pol.take_authority_barrier(p_tenant);    -- K-4: the authority graph lock first (a role assignment is a graph mutation, R-04)
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, p_scope, 'AssignRoleKey');
    PERFORM api._aud_context(p_tenant);
    -- K-4 step 4: the business scope lock when the scope lies at or below a business
    SELECT x.business_id INTO bid FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.id=p_scope;
    IF bid IS NOT NULL THEN PERFORM org.lock_business_scopes(p_tenant, bid); END IF;
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('iam.role_assignment.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'AssignRoleKey',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'assignment_id')::uuid, (prior.result_projection->>'version')::integer, prior.result_projection->>'operation',
            prior.id, (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.occurrence_id)=(p_tenant,prior.occurrence_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF p_principal=w.actor_id THEN RAISE EXCEPTION 'self_role_assignment_forbidden' USING ERRCODE='42501'; END IF;
    SELECT * INTO rk FROM iam.role_key x WHERE (x.tenant_id,x.role_key)=(p_tenant,p_role_key);
    IF NOT FOUND THEN RAISE EXCEPTION 'role_key_not_registered' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('iam.role_assignment:'||p_tenant::text||':'||rk.id::text||':'||p_principal::text||':'||p_scope::text, 0));
    at := clock_timestamp();
    SELECT * INTO head FROM iam.role_assignment x WHERE (x.tenant_id,x.role_key_id,x.principal_id,x.scope_id)=(p_tenant,rk.id,p_principal,p_scope)
     ORDER BY x.version DESC LIMIT 1;
    cur := coalesce(head.version, 0);
    IF p_expected_version<>cur THEN RAISE EXCEPTION 'role_assignment_version_conflict' USING ERRCODE='23514'; END IF;
    IF p_operation='ASSIGN' THEN
        IF head.operation='ASSIGN' AND (head.valid_to IS NULL OR at<head.valid_to) THEN RAISE EXCEPTION 'role_assignment_already_current' USING ERRCODE='23514'; END IF;
        IF p_valid_to IS NOT NULL AND p_valid_to<=at THEN RAISE EXCEPTION 'role_assignment_interval_invalid' USING ERRCODE='23514'; END IF;
        SELECT a.root_id INTO root FROM iam._tenant_actor(p_subject, p_tenant) a;
        SELECT m.id INTO gm FROM iam.membership m JOIN iam.principal pr ON pr.id=m.principal_id
         WHERE m.tenant_id=p_tenant AND m.principal_id=p_principal AND m.scope_id=root AND m.state='ACTIVE' AND pr.state='ACTIVE'
           AND m.valid_from<=at AND (m.valid_to IS NULL OR at<m.valid_to);
        IF gm IS NULL THEN RAISE EXCEPTION 'role_assignee_not_current_member' USING ERRCODE='23514'; END IF;
    ELSE
        IF head.id IS NULL OR head.operation='REVOKE' THEN RAISE EXCEPTION 'role_assignment_not_assigned' USING ERRCODE='23514'; END IF;
        gm := head.membership_id;
    END IF;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'iam.command',rcp::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO iam.role_assignment (id,tenant_id,role_key_id,principal_id,membership_id,scope_id,version,operation,prior_id,valid_from,valid_to,reason,
        actor_id,authority_decision_id,occurrence_id,idempotency_key,payload_hash,recorded_at)
      VALUES (aid,p_tenant,rk.id,p_principal,gm,p_scope,cur+1,p_operation,head.id,at,p_valid_to,rs,w.actor_id,w.authority_decision_id,occ,p_idempotency_key,h,at);
    pj := jsonb_build_object('assignment_id',aid::text,'version',cur+1,'operation',p_operation,'role_key',p_role_key,'principal_id',p_principal::text,'scope_id',p_scope::text);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'AssignRoleKey',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'0.4-semantic-audit-candidate',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'AssignRoleKey', 'iam.role_assignment', aid, h);
    RETURN QUERY SELECT aid, cur+1, p_operation, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 9. FND-B02-13 command routes of the 038/042 site writers
-- Each route: the H1 guard, READ COMMITTED, [PAUSE/CLOSE: the exclusive barrier first, as 042 does], the authority proof (040 api._prove,
-- the same root authority the writer then mints), resource admission, the unchanged writer (its own decision, key lock, replay and effects),
-- then the tenant context, one command receipt (the writer's payload hash) and one audit record. A replay returns the original receipt.
CREATE FUNCTION api.command_create_site(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site_name text, p_site_kind text,
    p_effective_from timestamptz, p_site_code text, p_idempotency_key text)
RETURNS TABLE (site_id uuid, site_scope_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; c record; si org.site; prior ops.command_receipt; at timestamptz; s bigint; pj jsonb;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'site_command_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO w FROM api._prove(p_subject, p_tenant, p_scope, 'CreateSite');
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    SELECT * INTO c FROM api.create_site(p_subject, p_tenant, p_scope, p_business, p_site_name, p_site_kind, p_effective_from, p_site_code, p_idempotency_key);
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO prior FROM ops.command_receipt x WHERE (x.tenant_id,x.action_key,x.idempotency_key)=(p_tenant,'CreateSite',p_idempotency_key);
    IF c.replayed THEN
        IF prior.id IS NULL THEN RAISE EXCEPTION 'idempotency_key_used_outside_command_route' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT c.site_id, c.site_scope_id, prior.id, (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.occurrence_id)=(p_tenant,prior.occurrence_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO si FROM org.site x WHERE (x.tenant_id,x.id)=(p_tenant,c.site_id);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'org.command',rcp::text,si.payload_hash,si.actor_id,at,at,'RECORDED');
    pj := jsonb_build_object('site_id',c.site_id::text,'site_scope_id',c.site_scope_id::text,'authority_decision_id',si.authority_decision_id::text);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'CreateSite',p_idempotency_key,si.payload_hash,'RECORDED',si.actor_id,p_scope,'0.4-semantic-audit-candidate',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, si.actor_id, occ, 'CreateSite', 'org.site', c.site_id, si.payload_hash);
    RETURN QUERY SELECT c.site_id, c.site_scope_id, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- The receipt and audit record of one site lifecycle event (invoker; called by the three routes below after the writer returned).
CREATE FUNCTION api._site_event_receipt(p_tenant uuid, p_scope uuid, p_action text, p_idempotency_key text, p_site uuid, p_state text, p_version integer,
    p_replayed boolean) RETURNS TABLE (command_receipt_id uuid, audit_seq bigint)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE prior ops.command_receipt; ev org.site_lifecycle; at timestamptz; s bigint; pj jsonb; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    SELECT * INTO prior FROM ops.command_receipt x WHERE (x.tenant_id,x.action_key,x.idempotency_key)=(p_tenant,p_action,p_idempotency_key);
    IF p_replayed THEN
        IF prior.id IS NULL THEN RAISE EXCEPTION 'idempotency_key_used_outside_command_route' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.occurrence_id)=(p_tenant,prior.occurrence_id)); RETURN;
    END IF;
    SELECT * INTO ev FROM org.site_lifecycle x WHERE (x.tenant_id,x.idempotency_key)=(p_tenant,p_idempotency_key);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'org.command',rcp::text,ev.payload_hash,ev.actor_id,at,at,'RECORDED');
    pj := jsonb_build_object('site_id',p_site::text,'state',p_state,'version',p_version,'lifecycle_id',ev.id::text,'authority_decision_id',ev.authority_decision_id::text);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,p_action,p_idempotency_key,ev.payload_hash,'RECORDED',ev.actor_id,p_scope,'0.4-semantic-audit-candidate',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, ev.actor_id, occ, p_action, 'org.site_lifecycle', ev.id, ev.payload_hash);
    RETURN QUERY SELECT rcp, s;
END $$;

CREATE FUNCTION api.command_pause_site(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_reason text, p_effective_from timestamptz,
    p_disposition_plan uuid, p_idempotency_key text)
RETURNS TABLE (site_id uuid, state text, version integer, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; c record; e record;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'site_command_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pol.take_authority_barrier(p_tenant);    -- K-4: PAUSE can withhold support (042): the exclusive barrier first
    SELECT * INTO w FROM api._prove(p_subject, p_tenant, p_scope, 'PauseSite');
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    SELECT * INTO c FROM api.pause_site(p_subject, p_tenant, p_scope, p_site, p_reason, p_effective_from, p_disposition_plan, p_idempotency_key);
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO e FROM api._site_event_receipt(p_tenant, p_scope, 'PauseSite', p_idempotency_key, c.site_id, c.state, c.version, c.replayed);
    RETURN QUERY SELECT c.site_id, c.state, c.version, e.command_receipt_id, e.audit_seq, c.replayed;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE FUNCTION api.command_resume_site(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_effective_at timestamptz, p_reconciliation_ids uuid[],
    p_review uuid, p_expected_version integer, p_idempotency_key text)
RETURNS TABLE (site_id uuid, state text, version integer, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; c record; e record;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'site_command_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO w FROM api._prove(p_subject, p_tenant, p_scope, 'ResumeSite');
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    SELECT * INTO c FROM api.resume_site(p_subject, p_tenant, p_scope, p_site, p_effective_at, p_reconciliation_ids, p_review, p_expected_version, p_idempotency_key);
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO e FROM api._site_event_receipt(p_tenant, p_scope, 'ResumeSite', p_idempotency_key, c.site_id, c.state, c.version, c.replayed);
    RETURN QUERY SELECT c.site_id, c.state, c.version, e.command_receipt_id, e.audit_seq, c.replayed;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE FUNCTION api.command_close_site(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_effective_at timestamptz, p_reason text,
    p_review uuid, p_reconciliation_ids uuid[], p_expected_version integer, p_idempotency_key text)
RETURNS TABLE (site_id uuid, state text, version integer, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; c record; e record;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'site_command_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pol.take_authority_barrier(p_tenant);    -- K-4: CLOSE ends support (042): the exclusive barrier first
    SELECT * INTO w FROM api._prove(p_subject, p_tenant, p_scope, 'CloseSite');
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    SELECT * INTO c FROM api.close_site(p_subject, p_tenant, p_scope, p_site, p_effective_at, p_reason, p_review, p_reconciliation_ids, p_expected_version, p_idempotency_key);
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO e FROM api._site_event_receipt(p_tenant, p_scope, 'CloseSite', p_idempotency_key, c.site_id, c.state, c.version, c.replayed);
    RETURN QUERY SELECT c.site_id, c.state, c.version, e.command_receipt_id, e.audit_seq, c.replayed;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 10. privileges, RLS (H2)
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['role_key','role_assignment','context_selection'] LOOP
        EXECUTE format('ALTER TABLE iam.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE iam.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON iam.%I FROM PUBLIC',t);
        EXECUTE format('GRANT SELECT, INSERT ON iam.%I TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_select ON iam.%I FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())',t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON iam.%I FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant())',t);
    END LOOP;
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname, n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='iam' AND p.proname IN ('scope_inheritance_mode','scope_chain','action_registration_state','resolve_scope_fact',
                                                       'check_role_assignment','check_context_selection','current_context','role_key_eligibility'))
                OR (n.nspname='api' AND p.proname IN ('_prove_scoped','_mint_scoped','_site_event_receipt','resolve_scope','switch_context','register_role_key',
                                                       'assign_role_key','command_create_site','command_pause_site','command_resume_site','command_close_site')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.nspname='api' THEN EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig); END IF;
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
        IF r.nspname='api' AND left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
