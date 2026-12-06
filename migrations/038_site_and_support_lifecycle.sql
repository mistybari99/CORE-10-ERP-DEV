-- CR-B02-LEAD-01-EXIT-BATCH-01 (CR-MC04-B02-EXIT-CLOSURE-01, Owner-approved bounded batch 2026-12-06).
-- Selected CP0025 contracts, master/current/02_COMMAND_DESIGN_CANDIDATE.json and 01_TABLE_DESIGN_CANDIDATE.json:
--   CreateSite / PauseSite / ResumeSite (ORG.Site; actor: owner / organization administrator), and
--   GrantSupport, consented tenant-administrator branch only (SAS.SupportGrant; least privilege, expiry, every access audited).
-- Every writer re-proves the verified subject's CURRENT tenant-root grant for the exact action (api._mint, database clock) and
-- records the decision. No platform-owner branch, no stock or finance effect, no deletion, no revival of an ended grant (see below). Site and support
-- history is append-only; a site's state is derived from its lifecycle history, never rewritten.
-- Live-write time rule (docs/B02_RUNTIME_ROLES.md, "Live writes vs. historical verification"): an effective instant must be the
-- database clock within a 5 second tolerance, never in the future and never before an event already observed, so recorded history
-- is never rewritten by backdating. Idempotency payload hashes use time-zone-independent instants (epoch microseconds) and
-- NFC-normalized text; a replay must come from the same actor.
-- Disclosed limits of this bounded slice: the stock / custody / order / obligation guards of PauseSite and ResumeSite have no
-- subject yet (those modules start in B04+), so the referenced disposition plan, reconciliations and review are required to be
-- existing same-tenant evidence artifacts and are recorded, not interpreted (no evidence-kind registry exists yet). The selected
-- design has no RevokeSupport command, so consent cannot be withdrawn early; a grant is therefore bounded to at most 72 hours. It ENDS
-- for good when it expires, and for good through the runtime when the exact GrantSupport authority grant the granter held is revoked
-- or reaches its end (a later re-grant of the authority never revives it) or the granted scope's own interval ends; only a direct
-- administrator rewrite of that revocation or interval in place (outside every api writer) could reopen it. Access is SUSPENDED (refused, and
-- allowed again if the condition clears before expiry) while the tenant is not ACTIVE, a scope above the granted one (ENTITY or
-- BUSINESS scope, entity or business state) is not current, or the granter's membership or root grant fact is not currently in force
-- (these states are rewritten in place, so there is no history to end the grant on). Command receipts use their own idempotency keys,
-- not ops.command_receipt.

-- 1. Site scopes: the scope registry admits SITE scopes bound to an existing same-tenant site of the same business, contained in
--    that business's BUSINESS scope and bound to the same business-entity association period as BUSINESS scopes.
ALTER TABLE iam.scope_registry
    DROP CONSTRAINT tenant_entity_business_shape,
    DROP CONSTRAINT scope_registry_site_id_check,
    DROP CONSTRAINT business_scope_coverage,
    ADD CONSTRAINT tenant_entity_business_site_shape CHECK (
        (scope_kind='TENANT' AND entity_id IS NULL AND business_id IS NULL AND site_id IS NULL)
        OR (scope_kind='ENTITY' AND entity_id IS NOT NULL AND business_id IS NULL AND site_id IS NULL)
        OR (scope_kind='BUSINESS' AND entity_id IS NOT NULL AND business_id IS NOT NULL AND site_id IS NULL)
        OR (scope_kind='SITE' AND entity_id IS NOT NULL AND business_id IS NOT NULL AND site_id IS NOT NULL)
    ),
    ADD CONSTRAINT business_scope_coverage CHECK (
        (scope_kind NOT IN ('BUSINESS','SITE') AND business_association_period IS NULL)
        OR (scope_kind IN ('BUSINESS','SITE') AND business_association_period IS NOT NULL
            AND tstzrange(valid_from,valid_to,'[)') <@ business_association_period)
    );
DROP TRIGGER business_scope_bind_period ON iam.scope_registry;
CREATE TRIGGER business_scope_bind_period
BEFORE INSERT OR UPDATE OF valid_from,valid_to ON iam.scope_registry
FOR EACH ROW WHEN (NEW.scope_kind IN ('BUSINESS','SITE')) EXECUTE FUNCTION org.resolve_business_association_period();

CREATE TABLE org.site (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    business_id uuid NOT NULL,
    site_code text NOT NULL CHECK (site_code COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 4000),
    site_kind text NOT NULL CHECK (site_kind COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    state text NOT NULL CHECK (state = 'ACTIVE'),   -- creation state; later states come only from org.site_lifecycle
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, business_id, id),
    UNIQUE (tenant_id, site_code),
    UNIQUE (tenant_id, idempotency_key),
    CHECK (effective_from <= created_at),
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
ALTER TABLE iam.scope_registry ADD CONSTRAINT scope_site_fk FOREIGN KEY (tenant_id, business_id, site_id)
    REFERENCES org.site(tenant_id, business_id, id) ON DELETE RESTRICT;
ALTER TABLE iam.scope_registry ADD CONSTRAINT site_scope_no_overlap
    EXCLUDE USING gist (iam.tenant_identity_range(tenant_id,tenant_id,'[]') WITH &&,
                        iam.tenant_identity_range(site_id,site_id,'[]') WITH &&,
                        tstzrange(valid_from,valid_to,'[)') WITH &&)
    WHERE (scope_kind='SITE');

-- A SITE scope never outlives (or predates) a BUSINESS scope of its business and entity: checked when a SITE scope is written, when
-- a BUSINESS scope's interval changes and when a BUSINESS scope is deleted (a business scope with open site scopes cannot be closed or
-- removed first). Writers of BUSINESS and SITE scopes of one business serialise on one per-business transaction lock taken here and
-- by api.create_site before it reads the business scope, and the check runs in READ COMMITTED after that lock, so it sees every
-- committed concurrent SITE or BUSINESS scope change (a snapshot taken earlier could miss one).
CREATE FUNCTION org.lock_business_scopes(p_tenant uuid, p_business uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
        RAISE EXCEPTION 'business and site scope writes require READ COMMITTED isolation' USING ERRCODE='C1E03';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('org.business_scope:'||p_tenant::text||':'||p_business::text, 0));
END $$;
REVOKE ALL ON FUNCTION org.lock_business_scopes(uuid,uuid) FROM PUBLIC;
CREATE FUNCTION org.site_scope_within_business() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t uuid; bid uuid; sid uuid; kind text;
BEGIN
    IF TG_OP='DELETE' THEN t:=OLD.tenant_id; bid:=OLD.business_id; sid:=OLD.id; kind:=OLD.scope_kind;
    ELSE t:=NEW.tenant_id; bid:=NEW.business_id; sid:=NEW.id; kind:=NEW.scope_kind; END IF;
    PERFORM org.lock_business_scopes(t, bid);
    IF EXISTS (SELECT FROM iam.scope_registry s
                WHERE s.tenant_id=t AND s.scope_kind='SITE' AND s.business_id=bid
                  AND (kind='BUSINESS' OR s.id=sid)
                  AND NOT EXISTS (SELECT FROM iam.scope_registry b
                                   WHERE b.tenant_id=s.tenant_id AND b.scope_kind='BUSINESS' AND b.business_id=s.business_id AND b.entity_id=s.entity_id
                                     AND tstzrange(s.valid_from,s.valid_to,'[)') <@ tstzrange(b.valid_from,b.valid_to,'[)'))) THEN
        RAISE EXCEPTION 'site_scope_outside_business_scope' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION org.site_scope_within_business() FROM PUBLIC;
CREATE TRIGGER site_scope_within_business AFTER INSERT OR UPDATE OF valid_from,valid_to ON iam.scope_registry
    FOR EACH ROW WHEN (NEW.scope_kind IN ('BUSINESS','SITE')) EXECUTE FUNCTION org.site_scope_within_business();
CREATE TRIGGER site_scope_within_business_delete AFTER DELETE ON iam.scope_registry
    FOR EACH ROW WHEN (OLD.scope_kind='BUSINESS') EXECUTE FUNCTION org.site_scope_within_business();

CREATE TABLE org.site_lifecycle (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    site_id uuid NOT NULL,
    seq integer NOT NULL CHECK (seq >= 1),
    kind text NOT NULL CHECK (kind IN ('PAUSE','RESUME')),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    reason text CHECK (char_length(reason) BETWEEN 1 AND 4000),
    disposition_plan_id uuid,
    review_id uuid,
    reconciliation_ids uuid[],
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    observed_at timestamptz NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, site_id, seq),
    UNIQUE (tenant_id, idempotency_key),
    CHECK (effective_at <= observed_at),
    -- The state machine is ACTIVE -> PAUSED -> ACTIVE -> ...: odd events pause, even events resume (contiguity enforced below).
    CHECK ((seq % 2 = 1) = (kind = 'PAUSE')),
    CHECK ((kind='PAUSE' AND reason IS NOT NULL AND disposition_plan_id IS NOT NULL AND review_id IS NULL AND reconciliation_ids IS NULL)
        OR (kind='RESUME' AND reason IS NULL AND disposition_plan_id IS NULL AND review_id IS NOT NULL
            AND cardinality(reconciliation_ids) BETWEEN 1 AND 1000 AND array_position(reconciliation_ids, NULL) IS NULL)),
    FOREIGN KEY (tenant_id, site_id) REFERENCES org.site(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, disposition_plan_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, review_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);

-- Contiguous history that never takes effect before something already recorded (the site's creation or the previous event).
CREATE FUNCTION org.site_lifecycle_contiguous() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE last_seq integer; last_obs timestamptz; created timestamptz;
BEGIN
    SELECT s.created_at INTO created FROM org.site s WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.site_id;
    SELECT l.seq, l.observed_at INTO last_seq, last_obs FROM org.site_lifecycle l
     WHERE l.tenant_id=NEW.tenant_id AND l.site_id=NEW.site_id ORDER BY l.seq DESC LIMIT 1;
    IF NEW.seq <> coalesce(last_seq,0)+1 THEN RAISE EXCEPTION 'site_lifecycle_not_contiguous' USING ERRCODE='23514'; END IF;
    IF NEW.effective_at < coalesce(last_obs, created) THEN RAISE EXCEPTION 'site_lifecycle_out_of_order' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION org.site_lifecycle_contiguous() FROM PUBLIC;
CREATE TRIGGER site_lifecycle_contiguous BEFORE INSERT ON org.site_lifecycle FOR EACH ROW EXECUTE FUNCTION org.site_lifecycle_contiguous();

-- State at an instant, derived from history only.
CREATE FUNCTION org.site_state(p_tenant uuid, p_site uuid, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT CASE WHEN s.id IS NULL OR p_at < s.effective_from THEN NULL
                ELSE coalesce((SELECT CASE l.kind WHEN 'PAUSE' THEN 'PAUSED' ELSE 'ACTIVE' END FROM org.site_lifecycle l
                                WHERE l.tenant_id=p_tenant AND l.site_id=p_site AND l.effective_at <= p_at ORDER BY l.seq DESC LIMIT 1), 'ACTIVE') END
    FROM (SELECT NULL) x LEFT JOIN org.site s ON s.tenant_id=p_tenant AND s.id=p_site
$$;
REVOKE ALL ON FUNCTION org.site_state(uuid,uuid,timestamptz) FROM PUBLIC;

-- 2. Support grants: consented, scoped, bounded expiry; every access attempt by a support principal of the tenant is audited.
CREATE TABLE sas.support_grant (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    support_principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    consent_evidence_ref uuid NOT NULL,
    expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
    state text NOT NULL CHECK (state = 'ACTIVE'),   -- expiry and ending conditions are evaluated at use time, never by rewriting
    granted_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    -- The exact GrantSupport authority grant the granter held at grant time. Access requires THIS grant to be still current and
    -- unrevoked under the granter's current root membership: revoking it ends the support grant for good, and a later re-grant of
    -- the same authority does not revive it.
    granter_authority_grant_id uuid NOT NULL,
    authority_decision_id uuid NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '72 hours'),
    CHECK (support_principal_id <> granted_by),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, consent_evidence_ref) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, granter_authority_grant_id) REFERENCES iam.authority_grant(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE TABLE sas.support_access_audit (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid,                                   -- NULL when the requested scope is not a scope of this tenant
    support_principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    support_grant_id uuid,
    purpose text NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 1000),
    allowed boolean NOT NULL,
    reason_code text NOT NULL CHECK (reason_code IN ('ACTIVE_GRANT','EXPIRED','OUT_OF_SCOPE','SCOPE_NOT_CURRENT','TENANT_NOT_ACTIVE','GRANTER_AUTHORITY_ENDED')),
    observed_at timestamptz NOT NULL,
    UNIQUE (tenant_id, id),
    CHECK (allowed = (reason_code = 'ACTIVE_GRANT') AND (NOT allowed OR (support_grant_id IS NOT NULL AND scope_id IS NOT NULL))),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, support_grant_id) REFERENCES sas.support_grant(tenant_id, id) ON DELETE RESTRICT
);

-- 3. History is never rewritten or deleted (same guard as other append-only platform history).
CREATE TRIGGER preserve_site_history BEFORE UPDATE OR DELETE OR TRUNCATE ON org.site
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_site_lifecycle_history BEFORE UPDATE OR DELETE OR TRUNCATE ON org.site_lifecycle
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_support_grant_history BEFORE UPDATE OR DELETE OR TRUNCATE ON sas.support_grant
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_support_access_audit BEFORE UPDATE OR DELETE OR TRUNCATE ON sas.support_access_audit
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['org.site','org.site_lifecycle','sas.support_grant','sas.support_access_audit'] LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT, INSERT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (true)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (true)', t);
    END LOOP;
END $$;
-- The definer may add SITE scopes only (never tenant, entity or business scopes).
GRANT INSERT ON iam.scope_registry TO c10_definer;
CREATE POLICY c10_definer_insert_site_scope ON iam.scope_registry FOR INSERT TO c10_definer WITH CHECK (scope_kind = 'SITE');
GRANT EXECUTE ON FUNCTION org.site_state(uuid,uuid,timestamptz) TO c10_definer;
GRANT EXECUTE ON FUNCTION org.lock_business_scopes(uuid,uuid) TO c10_definer;

-- 4. Writers (verified subject; current tenant-root grant for the exact action; database clock).
CREATE FUNCTION api._payload_hash(p jsonb) RETURNS char(64)
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT encode(sha256(convert_to(p::text, 'UTF8')), 'hex')::char(64)
$$;
-- Time-zone-independent instant for payload hashes (epoch microseconds; same form as sas.platform_instant).
CREATE FUNCTION api._instant(p timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT trunc(extract(epoch FROM p)*1000000)::text
$$;
-- A live effective instant: the database clock within the 5 second tolerance, never in the future.
CREATE FUNCTION api._live_instant(p timestamptz, p_at timestamptz) RETURNS void
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF p IS NULL OR NOT isfinite(p) OR p > p_at OR p < p_at - interval '5 seconds' THEN
        RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514';
    END IF;
END $$;
-- A same-tenant evidence artifact: the only accepted form of consent, disposition, reconciliation or review reference here.
CREATE FUNCTION api._tenant_artifact(p_tenant uuid, p_artifact uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF p_artifact IS NULL OR NOT EXISTS (SELECT FROM ops.evidence_artifact a WHERE a.tenant_id=p_tenant AND a.id=p_artifact) THEN
        RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503';
    END IF;
END $$;

-- A support scope is current only with its whole parent chain: the tenant ACTIVE with a current TENANT root, and for an ENTITY,
-- BUSINESS or SITE scope the current ENTITY scope (entity ACTIVE), the current BUSINESS scope (business ACTIVE) and the SITE scope's own
-- interval, all evaluated at the same instant.
CREATE FUNCTION api._support_scope_current(p_tenant uuid, p_scope uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT EXISTS (
        SELECT FROM iam.scope_registry r JOIN sas.tenant t ON t.id=r.tenant_id
         WHERE r.tenant_id=p_tenant AND r.id=p_scope AND t.state='ACTIVE'
           AND r.valid_from <= statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp() < r.valid_to)
           AND EXISTS (SELECT FROM iam.scope_registry root WHERE root.tenant_id=p_tenant AND root.scope_kind='TENANT'
                         AND root.valid_from <= statement_timestamp() AND (root.valid_to IS NULL OR statement_timestamp() < root.valid_to))
           AND CASE r.scope_kind
                 WHEN 'TENANT' THEN true
                 WHEN 'ENTITY' THEN org.current_entity_scope(p_tenant, r.entity_id) = r.id
                 WHEN 'BUSINESS' THEN org.current_business_scope(p_tenant, r.entity_id, r.business_id) = r.id
                 WHEN 'SITE' THEN org.current_business_scope(p_tenant, r.entity_id, r.business_id) IS NOT NULL
                 ELSE false END)
$$;
-- The granter's exact GrantSupport authority grant is still in force: unrevoked, within its validity, held through the granter's
-- current root membership of the decision's tenant root, and the root grant fact for the action is still ROOT_ALLOW_FACT.
CREATE FUNCTION api._support_granter_current(p_tenant uuid, p_granter uuid, p_authority_grant uuid, p_root uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT EXISTS (
        SELECT FROM iam.principal p
          JOIN iam.current_root_membership(p.auth_subject, p_tenant, p_root) m ON m.principal_id=p.id
          JOIN iam.authority_grant g ON g.tenant_id=p_tenant AND g.id=p_authority_grant AND g.membership_id=m.membership_id
         WHERE p.id=p_granter AND g.scope_id=p_root AND g.action_key='GrantSupport' AND g.effect='ALLOW'
           AND g.parent_grant_id IS NULL AND g.amount_cap IS NULL AND g.revoked_at IS NULL
           AND g.valid_from <= statement_timestamp() AND (g.valid_to IS NULL OR statement_timestamp() < g.valid_to)
           AND iam.root_grant_fact(p.auth_subject, p_tenant, p_root, 'GrantSupport') = 'ROOT_ALLOW_FACT')
$$;

CREATE FUNCTION api.create_site(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site_name text, p_site_kind text,
                                p_effective_from timestamptz, p_site_code text, p_idempotency_key text)
RETURNS TABLE (site_id uuid, site_scope_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); prior org.site; b record; nm text; sid uuid:=gen_random_uuid(); scid uuid:=gen_random_uuid(); at timestamptz:=clock_timestamp();
BEGIN
    PERFORM pol.require_read_committed();
    nm := normalize(p_site_name, NFC);
    h := api._payload_hash(jsonb_build_object('action','CreateSite','business_id',p_business,'site_name',nm,'site_kind',p_site_kind,
                                              'effective_from',api._instant(p_effective_from),'site_code',p_site_code));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'CreateSite');
    PERFORM pg_advisory_xact_lock(hashtextextended('org.site:'||p_tenant::text||':'||coalesce(p_idempotency_key,''), 0));
    SELECT * INTO prior FROM org.site s WHERE s.tenant_id=p_tenant AND s.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, (SELECT r.id FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='SITE' AND r.site_id=prior.id ORDER BY r.valid_from LIMIT 1), true;
        RETURN;
    END IF;
    PERFORM api._live_instant(p_effective_from, at);
    -- Same per-business lock as the scope guard, BEFORE the business scope is read: a concurrent close or delete of the BUSINESS
    -- scope either commits first (and is seen below) or waits until this SITE scope is committed (and then sees it). The clock is
    -- read again after the lock (and any earlier wait), so a close that committed meanwhile is judged at the instant it is seen,
    -- and the effective time must still be live then.
    PERFORM org.lock_business_scopes(p_tenant, p_business);
    at := clock_timestamp();
    PERFORM api._live_instant(p_effective_from, at);
    -- An ACTIVE same-tenant business whose BUSINESS scope (with its entity and tenant root) is current now and covers the effective
    -- time: no orphan, closed or cross-tenant parent. The SITE scope ends no later than that BUSINESS scope.
    SELECT r.id, r.entity_id, r.business_id, r.valid_to INTO b FROM iam.scope_registry r
     WHERE r.tenant_id=p_tenant AND r.scope_kind='BUSINESS' AND r.business_id=p_business
       AND r.valid_from <= p_effective_from AND (r.valid_to IS NULL OR at < r.valid_to)
       AND org.current_business_scope(p_tenant, r.entity_id, p_business) = r.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'site_business_not_active_in_tenant' USING ERRCODE='23503'; END IF;
    INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
      VALUES (sid,p_tenant,1,at,at,p_business,p_site_code,nm,p_site_kind,'ACTIVE',p_effective_from,w.actor_id,w.authority_decision_id,p_idempotency_key,h);
    INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,valid_from,valid_to)
      VALUES (scid,p_tenant,'SITE',b.entity_id,b.business_id,sid,p_effective_from,b.valid_to);
    RETURN QUERY SELECT sid, scid, false;
END $$;

CREATE FUNCTION api._site_event(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_site uuid, p_kind text, p_effective timestamptz,
                                 p_reason text, p_plan uuid, p_review uuid, p_recon uuid[], p_expected_version integer, p_idempotency_key text, p_payload jsonb)
RETURNS TABLE (site_id uuid, state text, version integer, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64):=api._payload_hash(p_payload); prior org.site_lifecycle; cur integer; at timestamptz:=clock_timestamp(); r uuid;
BEGIN
    PERFORM pol.require_read_committed();
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, p_action);
    IF NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site) THEN RAISE EXCEPTION 'site_not_in_tenant' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('org.site_lifecycle:'||p_tenant::text||':'||p_site::text, 0));
    SELECT * INTO prior FROM org.site_lifecycle l WHERE l.tenant_id=p_tenant AND l.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.site_id <> p_site THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.site_id, CASE prior.kind WHEN 'PAUSE' THEN 'PAUSED' ELSE 'ACTIVE' END, prior.seq, true;
        RETURN;
    END IF;
    SELECT coalesce(max(l.seq),0) INTO cur FROM org.site_lifecycle l WHERE l.tenant_id=p_tenant AND l.site_id=p_site;
    -- A stale or missing version is a business conflict (23514), not a serialization failure a driver would retry.
    IF p_kind='RESUME' AND p_expected_version IS NULL THEN RAISE EXCEPTION 'site_expected_version_required' USING ERRCODE='23514'; END IF;
    IF p_expected_version IS NOT NULL AND p_expected_version <> cur THEN RAISE EXCEPTION 'site_version_conflict' USING ERRCODE='23514'; END IF;
    IF (p_kind='PAUSE') <> (cur % 2 = 0) THEN RAISE EXCEPTION 'site_state_does_not_allow_%', lower(p_kind) USING ERRCODE='23514'; END IF;
    PERFORM api._live_instant(p_effective, at);
    IF p_kind='PAUSE' THEN PERFORM api._tenant_artifact(p_tenant, p_plan);
    ELSE
        PERFORM api._tenant_artifact(p_tenant, p_review);
        IF p_recon IS NULL OR cardinality(p_recon)=0 THEN RAISE EXCEPTION 'site_reconciliation_required' USING ERRCODE='23514'; END IF;
        FOREACH r IN ARRAY p_recon LOOP PERFORM api._tenant_artifact(p_tenant, r); END LOOP;
    END IF;
    INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,review_id,reconciliation_ids,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
      VALUES (gen_random_uuid(),p_tenant,p_site,cur+1,p_kind,p_effective,p_reason,p_plan,p_review,p_recon,w.actor_id,w.authority_decision_id,at,p_idempotency_key,h);
    RETURN QUERY SELECT p_site, CASE p_kind WHEN 'PAUSE' THEN 'PAUSED' ELSE 'ACTIVE' END, cur+1, false;
END $$;

-- PauseSite's selected request schema has no expected version; the per-site lock and the state machine serialise it.
CREATE FUNCTION api.pause_site(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_reason text, p_effective_from timestamptz,
                               p_disposition_plan uuid, p_idempotency_key text)
RETURNS TABLE (site_id uuid, state text, version integer, replayed boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
    SELECT * FROM api._site_event(p_subject,p_tenant,p_scope,'PauseSite',p_site,'PAUSE',p_effective_from,normalize(p_reason, NFC),p_disposition_plan,NULL,NULL,NULL,p_idempotency_key,
        jsonb_build_object('action','PauseSite','site_id',p_site,'reason',normalize(p_reason, NFC),'effective_from',api._instant(p_effective_from),'disposition_plan_id',p_disposition_plan))
$$;

CREATE FUNCTION api.resume_site(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_effective_at timestamptz, p_reconciliation_ids uuid[],
                                p_review uuid, p_expected_version integer, p_idempotency_key text)
RETURNS TABLE (site_id uuid, state text, version integer, replayed boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
    SELECT * FROM api._site_event(p_subject,p_tenant,p_scope,'ResumeSite',p_site,'RESUME',p_effective_at,NULL,NULL,p_review,p_reconciliation_ids,
        p_expected_version,p_idempotency_key,
        jsonb_build_object('action','ResumeSite','site_id',p_site,'effective_at',api._instant(p_effective_at),'reconciliation_ids',to_jsonb(p_reconciliation_ids),
                           'review_id',p_review,'expected_version',p_expected_version))
$$;

CREATE FUNCTION api.grant_support(p_subject text, p_tenant uuid, p_scope uuid, p_support_principal uuid, p_support_scope uuid,
                                  p_expires_at timestamptz, p_consent_evidence uuid, p_idempotency_key text)
RETURNS TABLE (support_grant_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); prior sas.support_grant; gid uuid:=gen_random_uuid(); at timestamptz:=clock_timestamp(); ag uuid;
BEGIN
    PERFORM pol.require_read_committed();
    h := api._payload_hash(jsonb_build_object('action','GrantSupport','tenant_id',p_tenant,'support_principal_id',p_support_principal,
                                              'scope_id',p_support_scope,'expires_at',api._instant(p_expires_at),'consent_evidence_id',p_consent_evidence));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'GrantSupport');
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.support_grant:'||p_tenant::text||':'||coalesce(p_idempotency_key,''), 0));
    SELECT * INTO prior FROM sas.support_grant g WHERE g.tenant_id=p_tenant AND g.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.granted_by <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, true; RETURN;
    END IF;
    IF p_expires_at IS NULL OR NOT isfinite(p_expires_at) OR p_expires_at <= at OR p_expires_at > at + interval '72 hours' THEN
        RAISE EXCEPTION 'support_expiry_outside_policy' USING ERRCODE='23514'; END IF;
    IF p_support_principal = w.actor_id THEN RAISE EXCEPTION 'support_self_grant' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM iam.principal p WHERE p.id=p_support_principal AND p.state='ACTIVE') THEN
        RAISE EXCEPTION 'support_principal_not_active' USING ERRCODE='23503'; END IF;
    IF NOT api._support_scope_current(p_tenant, p_support_scope) THEN
        RAISE EXCEPTION 'support_scope_not_current_in_tenant' USING ERRCODE='23503'; END IF;
    PERFORM api._tenant_artifact(p_tenant, p_consent_evidence);
    -- The exact authority grant this decision rests on (the most recent current one if the granter holds several).
    SELECT g.id INTO ag FROM iam.current_root_membership(p_subject, p_tenant, p_scope) m
      JOIN iam.authority_grant g ON g.tenant_id=p_tenant AND g.membership_id=m.membership_id
     WHERE g.scope_id=p_scope AND g.action_key='GrantSupport' AND g.effect='ALLOW' AND g.parent_grant_id IS NULL AND g.amount_cap IS NULL
       AND g.revoked_at IS NULL AND g.valid_from <= statement_timestamp() AND (g.valid_to IS NULL OR statement_timestamp() < g.valid_to)
     ORDER BY g.valid_from DESC, g.id LIMIT 1;
    IF ag IS NULL OR NOT api._support_granter_current(p_tenant, w.actor_id, ag, p_scope) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    INSERT INTO sas.support_grant (id,tenant_id,version,created_at,updated_at,support_principal_id,scope_id,consent_evidence_ref,expires_at,state,granted_by,granter_authority_grant_id,authority_decision_id,idempotency_key,payload_hash)
      VALUES (gid,p_tenant,1,at,at,p_support_principal,p_support_scope,p_consent_evidence,p_expires_at,'ACTIVE',w.actor_id,ag,w.authority_decision_id,p_idempotency_key,h);
    RETURN QUERY SELECT gid, false;
END $$;

-- Support access check for the verified support subject. Allowed only through an unexpired grant for that exact tenant and scope,
-- while the tenant is ACTIVE, the scope and its whole parent chain are current, and the granter still holds the exact GrantSupport
-- authority grant the support grant was made under (a revoked authority stays ended even if the same authority is granted again).
-- Every unexpired grant for the scope is evaluated: access is allowed if any one of them passes. Every attempt by a principal that
-- holds or held a support grant in the tenant is audited there. Any other caller (unknown subject, a principal with no support
-- grant in the tenant, a wrong tenant/scope pair) gets the same uniform refusal and writes nothing into the tenant, so the call
-- neither reveals which scopes a tenant has nor lets an unrelated caller fill a tenant's append-only audit.
CREATE FUNCTION api.support_access(p_subject text, p_tenant uuid, p_scope uuid, p_purpose text)
RETURNS TABLE (allowed boolean, support_grant_id uuid, audit_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE pid uuid; sc uuid; gr sas.support_grant; first_id uuid; allowed_id uuid; code text; groot uuid;
        aid uuid:=gen_random_uuid(); at timestamptz:=clock_timestamp();
BEGIN
    PERFORM pol.require_read_committed();
    IF p_purpose IS NULL OR char_length(p_purpose) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'support_purpose_required' USING ERRCODE='23514'; END IF;
    IF p_subject IS NULL OR length(p_subject)=0 OR p_tenant IS NULL OR p_scope IS NULL THEN
        RETURN QUERY SELECT false, NULL::uuid, NULL::uuid; RETURN;
    END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT p.id INTO pid FROM iam.principal p WHERE p.auth_subject=p_subject AND p.state='ACTIVE';
    IF pid IS NULL OR NOT EXISTS (SELECT FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.support_principal_id=pid) THEN
        RETURN QUERY SELECT false, NULL::uuid, NULL::uuid; RETURN;
    END IF;
    SELECT r.id INTO sc FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_scope;
    SELECT x.id INTO first_id FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
       AND x.state='ACTIVE' AND x.expires_at > at ORDER BY x.expires_at DESC, x.id LIMIT 1;
    IF first_id IS NULL THEN
        code := CASE WHEN EXISTS (SELECT FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid)
                     THEN 'EXPIRED' ELSE 'OUT_OF_SCOPE' END;
    ELSIF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id=p_tenant AND t.state='ACTIVE') THEN code := 'TENANT_NOT_ACTIVE';
    ELSIF NOT api._support_scope_current(p_tenant, sc) THEN code := 'SCOPE_NOT_CURRENT';
    ELSE
        code := 'GRANTER_AUTHORITY_ENDED';
        FOR gr IN SELECT x.* FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
                     AND x.state='ACTIVE' AND x.expires_at > at ORDER BY x.expires_at DESC, x.id LOOP
            SELECT d.scope_id INTO groot FROM iam.scope_decision d WHERE d.tenant_id=gr.tenant_id AND d.id=gr.authority_decision_id;
            IF groot IS NOT NULL AND api._support_granter_current(p_tenant, gr.granted_by, gr.granter_authority_grant_id, groot) THEN
                code := 'ACTIVE_GRANT'; allowed_id := gr.id; EXIT;
            END IF;
        END LOOP;
    END IF;
    INSERT INTO sas.support_access_audit (id,tenant_id,scope_id,support_principal_id,support_grant_id,purpose,allowed,reason_code,observed_at)
      VALUES (aid,p_tenant,sc,pid,coalesce(allowed_id, first_id),p_purpose,code='ACTIVE_GRANT',code,at);
    RETURN QUERY SELECT code='ACTIVE_GRANT', allowed_id, aid;
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('_payload_hash','_instant','_live_instant','_tenant_artifact','create_site','_site_event','pause_site','resume_site','grant_support','support_access','_support_scope_current','_support_granter_current') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
