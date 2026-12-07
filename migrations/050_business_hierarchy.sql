-- Legal entity, business, location, business lifecycle, business hierarchy and locale policy (B02 slice B; build thread B of
-- CLAUDE-B02-LEAD-01, 2026-12-07). Nothing in this file refers to its own number or name.
-- Owner decision C10-DEC-0013; MC04 rulings R-05 (membership is not authorization; done in 048) and R-07 (locale policy), 2026-12-07.
-- Sources (02_COMMAND_DESIGN_CANDIDATE.json /commands/n = C/n; 01_TABLE_DESIGN_CANDIDATE.json tables[n] = T/n):
--   C/268 ProvisionLegalEntity, C/12 ProvisionBusiness, C/187 ConfigureLocation, C/281 TransitionBusinessLifecycle,
--   C/291 ProvisionBusinessHierarchy, C/171 PublishLocalePolicy; T/282 org.business, T/285 org.hierarchy_setup_receipt,
--   T/287 org.locale_policy, T/288 org.location. FG-05, FG-06, FG-08, FG-09, FG-10, FG-11; OD-03.
-- Suite: tests/b02-business-hierarchy-postgres.mjs.
--
-- WHAT THIS DOES
--   FG-05  api.provision_legal_entity writes org.legal_entity (010) and its ENTITY scope. Base currency and jurisdiction are caller facts
--          (never a default); an absent one is HELD NEEDS_INFORMATION. R-06 (registration number rules) stays HELD: a registration_ref is
--          refused with 55000, and the definer insert policy admits only registration_ref IS NULL.
--   FG-06  api.provision_business writes org.business (012), org.business_entity, the BUSINESS scope and the first org.locale_policy row
--          (BOOTSTRAP) in one transaction. The business has no currency of its own (R-07): the stated base currency must equal the entity's,
--          and the locale policy carries the entity's currency and jurisdiction. Locale (a language profile key) and timezone are required;
--          an absent one is HELD NEEDS_INFORMATION.
--   FG-08  org.location (T/288) with same-site, acyclic, immutable parents; the LOCATION scope kind, lifted by NEW constraints here (001
--          and every earlier migration are unchanged; their constraints are dropped and re-added by name); api.configure_location.
--          A custodian (C/187 custodian_ref) is a link to a verified current ACTIVE tenant-root membership (org.location_custodian):
--          never a grant, never a membership (R-05), never legal ownership.
--   FG-10  api.transition_business_lifecycle: PAUSE (ACTIVE->PAUSED), RESUME (PAUSED->ACTIVE), ARCHIVE (ACTIVE|PAUSED->ARCHIVED, only
--          when no SITE scope of the business is current or future; it ends the BUSINESS scope). Expected version, review and reconciliation
--          evidence (same-tenant artifacts, the 038 precedent), append-only history in org.business_lifecycle. org.business.state and
--          version move only to a value a lifecycle row records (definer UPDATE policy).
--   FG-09  api.preflight_business_hierarchy (read-only; returns the normalized intent digest) and api.provision_business_hierarchy:
--          the whole request is validated (shape, NEEDS_INFORMATION, cycles, duplicate codes, profiles, languages, timezones, collisions)
--          before the first write; then business, association, scopes, first locale policy, sites and locations are written through the
--          same internal writers as the single commands (no nested public dispatch), with one command receipt, one audit record and one
--          org.hierarchy_setup_receipt carrying the result manifest built from the written rows and its digest. The same normalized
--          intent (quick or advanced form, any setup key) yields one hierarchy: the second request replays the first receipt.
--   FG-11  api.publish_locale_policy (R-07): one mode per change (DISPLAY_LOCALE: locale only; BUSINESS_TIMEZONE: timezone only); the new
--          row is a complete prospective snapshot whose other fields are carried from the prior version; the table trigger refuses any
--          change of currency, jurisdiction, entity, a second field, a fork or a retroactive start. BN, ENG_BNG and EN are the three
--          profiles of org.language_profile, a read-only mirror of web/locales.json (bundle b02-language-2) with a manifest digest.
--   Every writer is api.* SECURITY DEFINER, owned by c10_definer, SET search_path=pg_catalog, pg_temp, EXECUTE to c10_app_writer only.
--   Each: api._require_verified_subject first, pol.require_read_committed, request validation, [graph writers: pol.take_authority_barrier
--   FIRST], api._mint, tenant context (049 api._aud_context; the caller's c10.aud_tenant is saved, cleared and restored, no SET clause),
--   scope locks, sas.resource_admission(MANDATORY) (K-5), the idempotency key lock and replay, effects, one 049 audit record.
--   Lock order (K-4): authority graph -> ENTITY -> BUSINESS (org.lock_business_scopes) -> SITE/location hierarchy -> resource admission
--   -> domain key -> audit chain. New tables: FORCE RLS, c10_definer policies tenant_id = aud.rls_tenant(), tenant-scoped FKs, append-only.
--
-- DESIGN DECISIONS WHERE THE SOURCE IS SILENT (each listed for the Lead)
--   B-1 Effective instants are live (038 api._live_instant: the database clock within 5 s, never future): no retroactive or scheduled scope.
--   B-2 Provenance rows reference the command's ops.occurrence (T/287 occurrence_id); the command receipt is written last with the full
--       result projection and is linked through its occurrence. The hierarchy setup receipt also references its command receipt.
--   B-3 C/12 has no timezone; R-07 requires one for the first locale policy, so ProvisionBusiness takes p_timezone (absent = HELD
--       NEEDS_INFORMATION). C/291 has no locale, timezone or site_kind; the hierarchy request carries businesses[].locale,
--       businesses[].timezone and sites[].site_kind (absent = HELD NEEDS_INFORMATION). "locale" is a language profile key (BN, ENG_BNG, EN);
--       the stored locale is that profile's formatter from web/locales.json.
--   B-4 PublishLocalePolicy's review is an APPROVE pol.review_decision of an APPROVED pol.action_request for action PublishLocalePolicy at
--       the tenant root whose payload effect_digest equals the digest of exactly this change (043 convention), by a reviewer other than
--       the actor. Opening such a request needs slice E (pol.require_native_request admits it); until then the public writer refuses
--       every review. The BOOTSTRAP row needs no review (it is part of the reviewed business provisioning).
--   B-5 hierarchy result_manifest_ref (T/285 -> ops.evidence_artifact) is HELD (NULL): 011 has no HIERARCHY_RESULT_MANIFEST artifact kind.
--       The manifest itself is stored (jsonb) with a CHECKed digest.
--   B-6 ARCHIVE requires every SITE scope of the business ended (sites close through 042 first). Ending a SITE scope caps its LOCATION
--       scopes at the same instant (trigger), so 042 CloseSite needs no change.

DO $$ BEGIN
    IF to_regprocedure('api._append_audit(uuid,uuid,uuid,uuid,text,text,uuid,character)') IS NULL OR to_regclass('iam.grantable_action') IS NULL
       OR to_regprocedure('sas.resource_admission(text,text,text,text,timestamptz)') IS NULL OR to_regclass('org.site_lifecycle') IS NULL THEN
        RAISE EXCEPTION 'this migration requires 038, 042, 046, 048 and 049'; END IF;
    IF (SELECT count(*) FROM pg_constraint WHERE conrelid='iam.scope_registry'::regclass
         AND conname IN ('tenant_entity_business_site_shape','scope_registry_location_id_check','business_scope_coverage'))<>3 THEN
        RAISE EXCEPTION 'iam.scope_registry constraints are not the expected 038 set'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. language profiles (read-only mirror of web/locales.json)
CREATE FUNCTION org.language_profile_digest(p_key text, p_lang text, p_formatter text, p_numbering text, p_bundle text) RETURNS char(64)
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog
AS $$ SELECT encode(sha256(convert_to(concat_ws('|','c10.org.language_profile.v1',p_key,p_lang,p_formatter,p_numbering,p_bundle),'UTF8')),'hex')::char(64) $$;

CREATE TABLE org.language_profile (
    profile_key text PRIMARY KEY CHECK (profile_key COLLATE "C" ~ '^[A-Z][A-Z_]{0,31}$'),
    lang text NOT NULL CHECK (lang COLLATE "C" ~ '^[a-z]{2,3}$'),
    formatter text NOT NULL CHECK (formatter COLLATE "C" ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
    numbering text NOT NULL CHECK (numbering IN ('latn','beng')),
    bundle_version text NOT NULL CHECK (bundle_version COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    manifest_digest char(64) NOT NULL,
    terminology_bundle_digest char(64) NOT NULL CHECK (terminology_bundle_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    fallback_profile_keys text[] NOT NULL CHECK (cardinality(fallback_profile_keys) BETWEEN 1 AND 8),
    CONSTRAINT language_profile_manifest_matches CHECK (manifest_digest = org.language_profile_digest(profile_key,lang,formatter,numbering,bundle_version))
);
-- web/locales.json bundle b02-language-2: profiles, fallback ["EN","BN"], terminology source sha256 (CP0025 06_TERMINOLOGY_AND_MESSAGE_EXAMPLES.json)
INSERT INTO org.language_profile
SELECT k, l, f, 'latn', 'b02-language-2', org.language_profile_digest(k,l,f,'latn','b02-language-2'),
       '900e2343b3e99f1e67118ff2ace6b3b861a30759a589f54514596ba081e81c16', ARRAY['EN','BN']
  FROM (VALUES ('BN','bn','bn-BD'),('ENG_BNG','bn','bn-BD'),('EN','en','en')) v(k,l,f);
CREATE TRIGGER preserve_language_profile BEFORE UPDATE OR DELETE OR TRUNCATE ON org.language_profile
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

CREATE FUNCTION org.timezone_known(p text) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT p IS NOT NULL AND p COLLATE "C" ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){0,2}$' AND p COLLATE "C" !~ '^(posix|right)/'
       AND EXISTS (SELECT FROM pg_timezone_names z WHERE z.name=p)
$$;

-- ---------------------------------------------------------------- 2. org.location (T/288)
CREATE TABLE org.location (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version=1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL,
    site_id uuid NOT NULL,
    location_code text NOT NULL CHECK (location_code COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    kind text NOT NULL CHECK (kind COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    state text NOT NULL CHECK (state='ACTIVE'),
    parent_location_id uuid,
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    CONSTRAINT location_created_once CHECK (updated_at=created_at AND effective_from<=created_at),
    CONSTRAINT location_not_own_parent CHECK (parent_location_id <> id),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, site_id, id),
    UNIQUE (tenant_id, site_id, location_code),
    FOREIGN KEY (tenant_id, site_id) REFERENCES org.site(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, site_id, parent_location_id) REFERENCES org.location(tenant_id, site_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
-- Acyclic under the per-site hierarchy lock: the parent chain of a new row never reaches the row (rows are immutable, so this holds forever).
CREATE FUNCTION org.check_location() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE cur uuid := NEW.parent_location_id; n integer := 0;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('org.location_hierarchy:'||NEW.tenant_id::text||':'||NEW.site_id::text, 0));
    WHILE cur IS NOT NULL AND cur <> NEW.id LOOP
        n := n+1;
        IF n > 64 THEN RAISE EXCEPTION 'location_hierarchy_too_deep' USING ERRCODE='23514'; END IF;
        SELECT l.parent_location_id INTO cur FROM org.location l WHERE (l.tenant_id,l.site_id,l.id)=(NEW.tenant_id,NEW.site_id,cur);
        IF cur = NEW.id THEN RAISE EXCEPTION 'location_hierarchy_cycle' USING ERRCODE='23514'; END IF;
    END LOOP;
    RETURN NEW;
END $$;
CREATE TRIGGER check_location BEFORE INSERT ON org.location FOR EACH ROW EXECUTE FUNCTION org.check_location();
CREATE TRIGGER preserve_location BEFORE UPDATE OR DELETE OR TRUNCATE ON org.location FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- Custody link (C/187 custodian_ref): a verified current ACTIVE tenant-root membership of an ACTIVE principal. Not a grant, not legal ownership.
CREATE TABLE org.location_custodian (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    location_id uuid NOT NULL,
    custodian_principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    membership_id uuid NOT NULL,
    valid_from timestamptz NOT NULL CHECK (isfinite(valid_from)),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, location_id),
    FOREIGN KEY (tenant_id, location_id) REFERENCES org.location(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, membership_id) REFERENCES iam.membership(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
CREATE FUNCTION org.check_location_custodian() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id
                     JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(m.tenant_id,m.scope_id) AND r.scope_kind='TENANT'
                    WHERE (m.tenant_id,m.id)=(NEW.tenant_id,NEW.membership_id) AND m.principal_id=NEW.custodian_principal_id
                      AND m.state='ACTIVE' AND p.state='ACTIVE' AND m.valid_from<=NEW.valid_from AND (m.valid_to IS NULL OR NEW.valid_from<m.valid_to)) THEN
        RAISE EXCEPTION 'location_custodian_not_current_member' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_location_custodian BEFORE INSERT ON org.location_custodian FOR EACH ROW EXECUTE FUNCTION org.check_location_custodian();
CREATE TRIGGER preserve_location_custodian BEFORE UPDATE OR DELETE OR TRUNCATE ON org.location_custodian
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- ---------------------------------------------------------------- 3. the LOCATION scope kind (new constraints; earlier migrations unchanged)
ALTER TABLE iam.scope_registry DROP CONSTRAINT scope_registry_location_id_check;
ALTER TABLE iam.scope_registry DROP CONSTRAINT tenant_entity_business_site_shape;
ALTER TABLE iam.scope_registry ADD CONSTRAINT tenant_entity_business_site_location_shape CHECK (
       (scope_kind='TENANT'   AND entity_id IS NULL     AND business_id IS NULL     AND site_id IS NULL     AND location_id IS NULL)
    OR (scope_kind='ENTITY'   AND entity_id IS NOT NULL AND business_id IS NULL     AND site_id IS NULL     AND location_id IS NULL)
    OR (scope_kind='BUSINESS' AND entity_id IS NOT NULL AND business_id IS NOT NULL AND site_id IS NULL     AND location_id IS NULL)
    OR (scope_kind='SITE'     AND entity_id IS NOT NULL AND business_id IS NOT NULL AND site_id IS NOT NULL AND location_id IS NULL)
    OR (scope_kind='LOCATION' AND entity_id IS NOT NULL AND business_id IS NOT NULL AND site_id IS NOT NULL AND location_id IS NOT NULL));
ALTER TABLE iam.scope_registry DROP CONSTRAINT business_scope_coverage;
ALTER TABLE iam.scope_registry ADD CONSTRAINT business_scope_coverage CHECK (
       (scope_kind NOT IN ('BUSINESS','SITE','LOCATION') AND business_association_period IS NULL)
    OR (scope_kind IN ('BUSINESS','SITE','LOCATION') AND business_association_period IS NOT NULL
        AND tstzrange(valid_from, valid_to, '[)') <@ business_association_period));
ALTER TABLE iam.scope_registry ADD CONSTRAINT scope_location_fk FOREIGN KEY (tenant_id, site_id, location_id)
    REFERENCES org.location(tenant_id, site_id, id) ON DELETE RESTRICT;
ALTER TABLE iam.scope_registry ADD CONSTRAINT location_scope_no_overlap EXCLUDE USING gist (
    iam.tenant_identity_range(tenant_id, tenant_id, '[]') WITH &&, iam.tenant_identity_range(location_id, location_id, '[]') WITH &&,
    tstzrange(valid_from, valid_to, '[)') WITH &&) WHERE (scope_kind='LOCATION');
DROP TRIGGER business_scope_bind_period ON iam.scope_registry;
CREATE TRIGGER business_scope_bind_period BEFORE INSERT OR UPDATE OF valid_from, valid_to ON iam.scope_registry FOR EACH ROW
    WHEN (NEW.scope_kind IN ('BUSINESS','SITE','LOCATION')) EXECUTE FUNCTION org.resolve_business_association_period();
-- A LOCATION scope lies inside a SITE scope of its own site (under the business scope lock, the 038 guard's lock).
CREATE FUNCTION org.location_scope_within_site() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    PERFORM org.lock_business_scopes(NEW.tenant_id, NEW.business_id);
    IF NOT EXISTS (SELECT FROM iam.scope_registry s
                    WHERE s.tenant_id=NEW.tenant_id AND s.scope_kind='SITE' AND s.site_id=NEW.site_id AND s.business_id=NEW.business_id
                      AND s.entity_id=NEW.entity_id AND tstzrange(NEW.valid_from,NEW.valid_to,'[)') <@ tstzrange(s.valid_from,s.valid_to,'[)')) THEN
        RAISE EXCEPTION 'location_scope_outside_site_scope' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER location_scope_within_site BEFORE INSERT OR UPDATE OF valid_from, valid_to ON iam.scope_registry FOR EACH ROW
    WHEN (NEW.scope_kind='LOCATION') EXECUTE FUNCTION org.location_scope_within_site();
-- Ending a SITE scope (042 CloseSite) ends its LOCATION scopes at the same instant.
CREATE FUNCTION org.cap_location_scopes() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    UPDATE iam.scope_registry l SET valid_to=NEW.valid_to
     WHERE l.tenant_id=NEW.tenant_id AND l.scope_kind='LOCATION' AND l.site_id=NEW.site_id AND (l.valid_to IS NULL OR l.valid_to>NEW.valid_to);
    RETURN NULL;
END $$;
CREATE TRIGGER location_scope_cap AFTER UPDATE OF valid_to ON iam.scope_registry FOR EACH ROW
    WHEN (NEW.scope_kind='SITE' AND NEW.valid_to IS NOT NULL) EXECUTE FUNCTION org.cap_location_scopes();

-- ---------------------------------------------------------------- 4. business lifecycle history (C/281)
CREATE TABLE org.business_lifecycle (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    business_id uuid NOT NULL,
    transition text NOT NULL,
    from_state text NOT NULL,
    to_state text NOT NULL,
    result_version bigint NOT NULL CHECK (result_version>=2),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000),
    review_id uuid NOT NULL,
    reconciliation_ids uuid[] NOT NULL CHECK (cardinality(reconciliation_ids) BETWEEN 1 AND 1000 AND array_position(reconciliation_ids, NULL) IS NULL),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    CONSTRAINT business_lifecycle_transition CHECK ((transition,from_state,to_state) IN
        (('PAUSE','ACTIVE','PAUSED'),('RESUME','PAUSED','ACTIVE'),('ARCHIVE','ACTIVE','ARCHIVED'),('ARCHIVE','PAUSED','ARCHIVED'))),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, business_id, result_version),
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, review_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
CREATE TRIGGER preserve_business_lifecycle BEFORE UPDATE OR DELETE OR TRUNCATE ON org.business_lifecycle
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- ---------------------------------------------------------------- 5. locale policy (T/287; R-07)
CREATE TABLE org.locale_policy (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid NOT NULL,
    version bigint NOT NULL CHECK (version>=1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    state text NOT NULL CHECK (state='EFFECTIVE'),
    scope_id uuid NOT NULL,
    business_id uuid NOT NULL,
    entity_id uuid NOT NULL,
    locale text NOT NULL,
    timezone text NOT NULL CHECK (char_length(timezone) BETWEEN 1 AND 160),
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    jurisdiction text NOT NULL CHECK (jurisdiction COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    review_id uuid,
    language_profile_key text NOT NULL REFERENCES org.language_profile(profile_key) ON DELETE RESTRICT,
    language_resource_manifest_digest char(64) NOT NULL,
    terminology_bundle_digest char(64) NOT NULL,
    fallback_profile_keys text[] NOT NULL,
    change_mode text NOT NULL CHECK (change_mode IN ('BOOTSTRAP','DISPLAY_LOCALE','BUSINESS_TIMEZONE')),
    prior_id uuid,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    CONSTRAINT locale_policy_bootstrap_first CHECK ((change_mode='BOOTSTRAP') = (version=1) AND (version=1) = (prior_id IS NULL)),
    CONSTRAINT locale_policy_change_reviewed CHECK ((change_mode='BOOTSTRAP') = (review_id IS NULL)),
    CONSTRAINT locale_policy_prospective CHECK (effective_from<=created_at),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, version),
    UNIQUE (tenant_id, prior_id),
    FOREIGN KEY (tenant_id, prior_id) REFERENCES org.locale_policy(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, review_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
-- Every row (any role): the scope is the BUSINESS scope of its business and entity; currency and jurisdiction are the entity's (the legal and
-- accounting basis; never a business copy); the language fields are exactly one registered profile; the timezone is a known zone; the row
-- extends the scope's chain by one; a change touches exactly its mode's field; the start never precedes the prior version's.
CREATE FUNCTION org.check_locale_policy() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE sc iam.scope_registry; e org.legal_entity; lp org.language_profile; hd org.locale_policy;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('org.locale_policy:'||NEW.tenant_id::text||':'||NEW.scope_id::text, 0));
    SELECT * INTO sc FROM iam.scope_registry s WHERE (s.tenant_id,s.id)=(NEW.tenant_id,NEW.scope_id);
    IF sc.id IS NULL OR sc.scope_kind<>'BUSINESS' OR sc.business_id IS DISTINCT FROM NEW.business_id OR sc.entity_id IS DISTINCT FROM NEW.entity_id THEN
        RAISE EXCEPTION 'locale_policy_scope_mismatch' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM org.legal_entity l WHERE (l.tenant_id,l.id)=(NEW.tenant_id,NEW.entity_id);
    IF NEW.currency IS DISTINCT FROM e.base_currency OR NEW.jurisdiction IS DISTINCT FROM e.jurisdiction_key THEN
        RAISE EXCEPTION 'locale_policy_legal_basis_mismatch' USING ERRCODE='23514'; END IF;
    SELECT * INTO lp FROM org.language_profile x WHERE x.profile_key=NEW.language_profile_key;
    IF lp.profile_key IS NULL OR NEW.locale IS DISTINCT FROM lp.formatter OR NEW.language_resource_manifest_digest IS DISTINCT FROM lp.manifest_digest
       OR NEW.terminology_bundle_digest IS DISTINCT FROM lp.terminology_bundle_digest OR NEW.fallback_profile_keys IS DISTINCT FROM lp.fallback_profile_keys THEN
        RAISE EXCEPTION 'locale_policy_language_profile_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT org.timezone_known(NEW.timezone) THEN RAISE EXCEPTION 'timezone_unknown' USING ERRCODE='23514'; END IF;
    SELECT * INTO hd FROM org.locale_policy x WHERE (x.tenant_id,x.scope_id)=(NEW.tenant_id,NEW.scope_id) ORDER BY x.version DESC LIMIT 1;
    IF hd.id IS NULL THEN
        IF NEW.version<>1 OR NEW.prior_id IS NOT NULL OR NEW.change_mode<>'BOOTSTRAP' THEN RAISE EXCEPTION 'locale_policy_chain_mismatch' USING ERRCODE='23514'; END IF;
        RETURN NEW;
    END IF;
    IF NEW.version<>hd.version+1 OR NEW.prior_id IS DISTINCT FROM hd.id OR NEW.change_mode='BOOTSTRAP' THEN
        RAISE EXCEPTION 'locale_policy_chain_mismatch' USING ERRCODE='23514'; END IF;
    IF NEW.currency IS DISTINCT FROM hd.currency OR NEW.jurisdiction IS DISTINCT FROM hd.jurisdiction THEN
        RAISE EXCEPTION 'locale_policy_legal_basis_mismatch' USING ERRCODE='23514'; END IF;
    IF (NEW.change_mode='DISPLAY_LOCALE' AND (NEW.timezone IS DISTINCT FROM hd.timezone OR NEW.language_profile_key=hd.language_profile_key))
       OR (NEW.change_mode='BUSINESS_TIMEZONE' AND (NEW.language_profile_key IS DISTINCT FROM hd.language_profile_key OR NEW.timezone=hd.timezone)) THEN
        RAISE EXCEPTION 'locale_policy_mode_changes_other_field' USING ERRCODE='23514'; END IF;
    IF NEW.effective_from<hd.effective_from THEN RAISE EXCEPTION 'locale_policy_not_prospective' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_locale_policy BEFORE INSERT ON org.locale_policy FOR EACH ROW EXECUTE FUNCTION org.check_locale_policy();
CREATE TRIGGER preserve_locale_policy BEFORE UPDATE OR DELETE OR TRUNCATE ON org.locale_policy FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- ---------------------------------------------------------------- 6. hierarchy setup receipt (T/285)
CREATE TABLE org.hierarchy_setup_receipt (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    setup_key text NOT NULL CHECK (setup_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,95}$'),
    intent_digest char(64) NOT NULL CHECK (intent_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    entity_id uuid NOT NULL,
    result_manifest jsonb NOT NULL CHECK (jsonb_typeof(result_manifest)='object'),
    result_manifest_digest char(64) NOT NULL,
    result_manifest_ref uuid CHECK (result_manifest_ref IS NULL),   -- HELD (B-5)
    occurrence_id uuid NOT NULL,
    command_receipt_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    CONSTRAINT hierarchy_manifest_digest_matches CHECK (result_manifest_digest = encode(sha256(convert_to(result_manifest::text,'UTF8')),'hex')),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, setup_key),
    UNIQUE (tenant_id, intent_digest),
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, result_manifest_ref) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE TRIGGER preserve_hierarchy_setup_receipt BEFORE UPDATE OR DELETE OR TRUNCATE ON org.hierarchy_setup_receipt
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- Validates a ProvisionBusinessHierarchy request (C/291 plus B-3) and returns its normalized intent and digest. Raises the first violation:
-- 23514 hierarchy_request_invalid: <path>, 55000 HELD: NEEDS_INFORMATION <path>, 23514 hierarchy_location_cycle. The intent excludes
-- setup_key, effective_from and preflight_digest and sorts businesses, sites and locations by key, so quick and advanced forms of the same
-- hierarchy have one digest.
CREATE FUNCTION org.hierarchy_intent(p jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE k text; sel jsonb; b jsonb; s jsonb; l jsonb; bi integer := 0; si integer; li integer; pb text; ps text; pl text;
        u text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; code text := '^[A-Za-z0-9_.:/-]{1,64}$'; tok text := '^[A-Za-z0-9_.:/-]{1,160}$';
        bkeys text[] := '{}'; scodes text[] := '{}'; lcodes text[]; parents jsonb; cur text; n integer; nb jsonb := '[]'; ns jsonb; nl jsonb;
        cb integer := 0; cs integer := 0; cl integer := 0; intent jsonb;
BEGIN
    IF p IS NULL OR jsonb_typeof(p)<>'object' THEN RAISE EXCEPTION 'hierarchy_request_invalid: request' USING ERRCODE='23514'; END IF;
    FOR k IN SELECT jsonb_object_keys(p) ORDER BY 1 LOOP
        IF k NOT IN ('entity_selector','businesses','setup_key','preflight_digest','effective_from') THEN
            RAISE EXCEPTION 'hierarchy_request_invalid: %', k USING ERRCODE='23514'; END IF;
    END LOOP;
    sel := p->'entity_selector';
    IF jsonb_typeof(sel) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(sel))<>1
       OR NOT (sel ? 'entity_id' OR sel ? 'new_entity_intent_ref')
       OR jsonb_typeof(sel->(SELECT min(x) FROM jsonb_object_keys(sel) x)) IS DISTINCT FROM 'string'
       OR (sel->>(SELECT min(x) FROM jsonb_object_keys(sel) x)) COLLATE "C" !~ u THEN
        RAISE EXCEPTION 'hierarchy_request_invalid: entity_selector' USING ERRCODE='23514'; END IF;
    IF jsonb_typeof(p->'businesses') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'businesses') NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'hierarchy_request_invalid: businesses' USING ERRCODE='23514'; END IF;
    FOR b IN SELECT x FROM jsonb_array_elements(p->'businesses') x LOOP
        pb := 'businesses['||bi||']';
        IF jsonb_typeof(b)<>'object' THEN RAISE EXCEPTION 'hierarchy_request_invalid: %', pb USING ERRCODE='23514'; END IF;
        FOR k IN SELECT jsonb_object_keys(b) ORDER BY 1 LOOP
            IF k NOT IN ('business_key','business_name','profile_version_id','locale','timezone','sites') THEN
                RAISE EXCEPTION 'hierarchy_request_invalid: %.%', pb, k USING ERRCODE='23514'; END IF;
        END LOOP;
        IF jsonb_typeof(b->'business_key') IS DISTINCT FROM 'string' OR (b->>'business_key') COLLATE "C" !~ code OR (b->>'business_key')=ANY(bkeys) THEN
            RAISE EXCEPTION 'hierarchy_request_invalid: %.business_key', pb USING ERRCODE='23514'; END IF;
        bkeys := bkeys || (b->>'business_key');
        IF jsonb_typeof(b->'business_name') IS DISTINCT FROM 'string' OR char_length(normalize(b->>'business_name', NFC)) NOT BETWEEN 1 AND 4000 THEN
            RAISE EXCEPTION 'hierarchy_request_invalid: %.business_name', pb USING ERRCODE='23514'; END IF;
        IF jsonb_typeof(b->'profile_version_id') IS DISTINCT FROM 'string' OR (b->>'profile_version_id') COLLATE "C" !~ u THEN
            RAISE EXCEPTION 'hierarchy_request_invalid: %.profile_version_id', pb USING ERRCODE='23514'; END IF;
        FOREACH k IN ARRAY ARRAY['locale','timezone'] LOOP
            IF NOT b ? k OR jsonb_typeof(b->k)='null' THEN RAISE EXCEPTION 'HELD: NEEDS_INFORMATION %.%', pb, k USING ERRCODE='55000'; END IF;
            IF jsonb_typeof(b->k)<>'string' OR (b->>k) COLLATE "C" !~ tok THEN RAISE EXCEPTION 'hierarchy_request_invalid: %.%', pb, k USING ERRCODE='23514'; END IF;
        END LOOP;
        IF jsonb_typeof(b->'sites') IS DISTINCT FROM 'array' OR jsonb_array_length(b->'sites')>100 THEN
            RAISE EXCEPTION 'hierarchy_request_invalid: %.sites', pb USING ERRCODE='23514'; END IF;
        si := 0; ns := '[]';
        FOR s IN SELECT x FROM jsonb_array_elements(b->'sites') x LOOP
            ps := pb||'.sites['||si||']';
            IF jsonb_typeof(s)<>'object' THEN RAISE EXCEPTION 'hierarchy_request_invalid: %', ps USING ERRCODE='23514'; END IF;
            FOR k IN SELECT jsonb_object_keys(s) ORDER BY 1 LOOP
                IF k NOT IN ('site_code','site_name','site_kind','locations') THEN RAISE EXCEPTION 'hierarchy_request_invalid: %.%', ps, k USING ERRCODE='23514'; END IF;
            END LOOP;
            IF jsonb_typeof(s->'site_code') IS DISTINCT FROM 'string' OR (s->>'site_code') COLLATE "C" !~ code OR (s->>'site_code')=ANY(scodes) THEN
                RAISE EXCEPTION 'hierarchy_request_invalid: %.site_code', ps USING ERRCODE='23514'; END IF;
            scodes := scodes || (s->>'site_code');
            IF jsonb_typeof(s->'site_name') IS DISTINCT FROM 'string' OR char_length(normalize(s->>'site_name', NFC)) NOT BETWEEN 1 AND 4000 THEN
                RAISE EXCEPTION 'hierarchy_request_invalid: %.site_name', ps USING ERRCODE='23514'; END IF;
            IF NOT s ? 'site_kind' OR jsonb_typeof(s->'site_kind')='null' THEN RAISE EXCEPTION 'HELD: NEEDS_INFORMATION %.site_kind', ps USING ERRCODE='55000'; END IF;
            IF jsonb_typeof(s->'site_kind')<>'string' OR (s->>'site_kind') COLLATE "C" !~ tok THEN
                RAISE EXCEPTION 'hierarchy_request_invalid: %.site_kind', ps USING ERRCODE='23514'; END IF;
            IF jsonb_typeof(s->'locations') IS DISTINCT FROM 'array' OR jsonb_array_length(s->'locations')>500 THEN
                RAISE EXCEPTION 'hierarchy_request_invalid: %.locations', ps USING ERRCODE='23514'; END IF;
            li := 0; lcodes := '{}'; parents := '{}';
            FOR l IN SELECT x FROM jsonb_array_elements(s->'locations') x LOOP
                pl := ps||'.locations['||li||']';
                IF jsonb_typeof(l)<>'object' THEN RAISE EXCEPTION 'hierarchy_request_invalid: %', pl USING ERRCODE='23514'; END IF;
                FOR k IN SELECT jsonb_object_keys(l) ORDER BY 1 LOOP
                    IF k NOT IN ('location_code','location_kind','parent_location_code') THEN RAISE EXCEPTION 'hierarchy_request_invalid: %.%', pl, k USING ERRCODE='23514'; END IF;
                END LOOP;
                IF jsonb_typeof(l->'location_code') IS DISTINCT FROM 'string' OR (l->>'location_code') COLLATE "C" !~ tok OR (l->>'location_code')=ANY(lcodes) THEN
                    RAISE EXCEPTION 'hierarchy_request_invalid: %.location_code', pl USING ERRCODE='23514'; END IF;
                lcodes := lcodes || (l->>'location_code');
                IF jsonb_typeof(l->'location_kind') IS DISTINCT FROM 'string' OR (l->>'location_kind') COLLATE "C" !~ tok THEN
                    RAISE EXCEPTION 'hierarchy_request_invalid: %.location_kind', pl USING ERRCODE='23514'; END IF;
                IF l ? 'parent_location_code' AND (jsonb_typeof(l->'parent_location_code')<>'string' OR (l->>'parent_location_code') COLLATE "C" !~ tok) THEN
                    RAISE EXCEPTION 'hierarchy_request_invalid: %.parent_location_code', pl USING ERRCODE='23514'; END IF;
                li := li+1;
            END LOOP;
            -- parents name a location of the same site; the parent graph is acyclic
            li := 0;
            FOR l IN SELECT x FROM jsonb_array_elements(s->'locations') x LOOP
                IF l ? 'parent_location_code' THEN
                    IF NOT (l->>'parent_location_code')=ANY(lcodes) THEN
                        RAISE EXCEPTION 'hierarchy_request_invalid: %.locations[%].parent_location_code', ps, li USING ERRCODE='23514'; END IF;
                    parents := parents || jsonb_build_object(l->>'location_code', l->>'parent_location_code');
                END IF;
                li := li+1;
            END LOOP;
            FOREACH cur IN ARRAY lcodes LOOP
                k := cur; n := 0;
                WHILE parents ? k LOOP
                    k := parents->>k; n := n+1;
                    IF k=cur OR n>cardinality(lcodes) THEN RAISE EXCEPTION 'hierarchy_location_cycle' USING ERRCODE='23514'; END IF;
                END LOOP;
            END LOOP;
            SELECT coalesce(jsonb_agg(jsonb_build_object('location_code',x->>'location_code','location_kind',x->>'location_kind',
                       'parent_location_code',x->>'parent_location_code') ORDER BY x->>'location_code' COLLATE "C"),'[]') INTO nl
              FROM jsonb_array_elements(s->'locations') x;
            ns := ns || jsonb_build_object('site_code',s->>'site_code','site_name',normalize(s->>'site_name', NFC),'site_kind',s->>'site_kind','locations',nl);
            cs := cs+1; cl := cl+jsonb_array_length(nl); si := si+1;
        END LOOP;
        SELECT coalesce(jsonb_agg(x ORDER BY x->>'site_code' COLLATE "C"),'[]') INTO ns FROM jsonb_array_elements(ns) x;
        nb := nb || jsonb_build_object('business_key',b->>'business_key','business_name',normalize(b->>'business_name', NFC),
            'profile_version_id',lower(b->>'profile_version_id'),'locale',b->>'locale','timezone',b->>'timezone','sites',ns);
        cb := cb+1; bi := bi+1;
    END LOOP;
    SELECT jsonb_agg(x ORDER BY x->>'business_key' COLLATE "C") INTO nb FROM jsonb_array_elements(nb) x;
    intent := jsonb_build_object('entity_selector',jsonb_build_object((SELECT min(x) FROM jsonb_object_keys(sel) x),lower(sel->>(SELECT min(x) FROM jsonb_object_keys(sel) x))),
                                 'businesses',nb);
    RETURN jsonb_build_object('intent',intent,'digest',encode(sha256(convert_to('c10.org.hierarchy_intent.v1|'||intent::text,'UTF8')),'hex'),
                              'businesses',cb,'sites',cs,'locations',cl);
END $$;

-- ---------------------------------------------------------------- 7. internal writers (definer-owned invoker; called only by the writers below)
-- One business with its association, BUSINESS scope and first (BOOTSTRAP) locale policy from the entity's verified currency and jurisdiction.
CREATE FUNCTION api._provision_business(p_tenant uuid, p_entity uuid, p_name text, p_profile uuid, p_locale text, p_timezone text, p_setup_key text,
    p_effective_from timestamptz, p_actor uuid, p_decision uuid, p_occurrence uuid)
RETURNS TABLE (business_id uuid, association_id uuid, business_scope_id uuid, locale_policy_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE e org.legal_entity; lp org.language_profile; at timestamptz := clock_timestamp();
        bid uuid := gen_random_uuid(); aid uuid := gen_random_uuid(); sid uuid := gen_random_uuid(); lid uuid := gen_random_uuid();
BEGIN
    SELECT * INTO e FROM org.legal_entity l WHERE (l.tenant_id,l.id)=(p_tenant,p_entity) AND l.state='ACTIVE' AND l.effective_from<=p_effective_from;
    IF NOT FOUND OR NOT EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='ENTITY' AND r.entity_id=p_entity
                                   AND r.valid_from<=p_effective_from AND (r.valid_to IS NULL OR at<r.valid_to)) THEN
        RAISE EXCEPTION 'business_entity_not_current_in_tenant' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM pro.profile_version v WHERE v.id=p_profile AND v.state IN ('READY','PUBLISHED')) THEN
        RAISE EXCEPTION 'business_profile_not_ready' USING ERRCODE='23503'; END IF;
    SELECT * INTO lp FROM org.language_profile x WHERE x.profile_key=p_locale;
    IF NOT FOUND THEN RAISE EXCEPTION 'locale_profile_unknown' USING ERRCODE='23514'; END IF;
    IF NOT org.timezone_known(p_timezone) THEN RAISE EXCEPTION 'timezone_unknown' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM org.business x WHERE (x.tenant_id,x.setup_key)=(p_tenant,p_setup_key)) THEN
        RAISE EXCEPTION 'business_setup_key_already_used' USING ERRCODE='23505'; END IF;
    INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (bid,p_tenant,1,at,at,p_name,p_profile,'ACTIVE',p_setup_key);
    INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (aid,p_tenant,1,at,at,bid,p_entity,p_effective_from,NULL);
    INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,location_id,valid_from,valid_to)
      VALUES (sid,p_tenant,'BUSINESS',p_entity,bid,NULL,NULL,p_effective_from,NULL);
    INSERT INTO org.locale_policy (id,tenant_id,occurrence_id,version,created_at,state,scope_id,business_id,entity_id,locale,timezone,currency,jurisdiction,
        effective_from,review_id,language_profile_key,language_resource_manifest_digest,terminology_bundle_digest,fallback_profile_keys,change_mode,prior_id,
        actor_id,authority_decision_id)
      VALUES (lid,p_tenant,p_occurrence,1,at,'EFFECTIVE',sid,bid,p_entity,lp.formatter,p_timezone,e.base_currency,e.jurisdiction_key,
        p_effective_from,NULL,lp.profile_key,lp.manifest_digest,lp.terminology_bundle_digest,lp.fallback_profile_keys,'BOOTSTRAP',NULL,p_actor,p_decision);
    RETURN QUERY SELECT bid, aid, sid, lid;
END $$;

-- One location of an open site of an ACTIVE business, its LOCATION scope (ending with the SITE scope) and the optional custody link.
CREATE FUNCTION api._create_location(p_tenant uuid, p_site uuid, p_parent uuid, p_code text, p_kind text, p_custodian uuid, p_effective_from timestamptz,
    p_actor uuid, p_decision uuid, p_occurrence uuid)
RETURNS TABLE (location_id uuid, location_scope_id uuid, custodian_link_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ss iam.scope_registry; mid uuid; at timestamptz; lid uuid := gen_random_uuid(); scid uuid := gen_random_uuid(); cid uuid;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('org.location_hierarchy:'||p_tenant::text||':'||coalesce(p_site::text,''), 0));
    at := clock_timestamp();
    SELECT r.* INTO ss FROM iam.scope_registry r JOIN org.business b ON (b.tenant_id,b.id)=(r.tenant_id,r.business_id) AND b.state='ACTIVE'
     WHERE r.tenant_id=p_tenant AND r.scope_kind='SITE' AND r.site_id=p_site AND r.valid_from<=p_effective_from AND (r.valid_to IS NULL OR at<r.valid_to)
       AND EXISTS (SELECT FROM iam.scope_registry bs WHERE bs.tenant_id=p_tenant AND bs.scope_kind='BUSINESS' AND bs.business_id=r.business_id
                      AND bs.valid_from<=p_effective_from AND (bs.valid_to IS NULL OR at<bs.valid_to))
       AND NOT EXISTS (SELECT FROM org.site_lifecycle x WHERE (x.tenant_id,x.site_id,x.kind)=(p_tenant,p_site,'CLOSE'));
    IF NOT FOUND THEN RAISE EXCEPTION 'location_site_not_active_in_tenant' USING ERRCODE='23503'; END IF;
    IF p_parent IS NOT NULL AND NOT EXISTS (SELECT FROM org.location l WHERE (l.tenant_id,l.site_id,l.id)=(p_tenant,p_site,p_parent)) THEN
        RAISE EXCEPTION 'location_parent_not_in_site' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM org.location l WHERE (l.tenant_id,l.site_id,l.location_code)=(p_tenant,p_site,p_code)) THEN
        RAISE EXCEPTION 'location_code_already_used' USING ERRCODE='23505'; END IF;
    IF p_custodian IS NOT NULL THEN
        SELECT m.id INTO mid FROM iam.membership m JOIN iam.principal pr ON pr.id=m.principal_id
          JOIN iam.scope_registry root ON (root.tenant_id,root.id)=(m.tenant_id,m.scope_id) AND root.scope_kind='TENANT'
         WHERE m.tenant_id=p_tenant AND m.principal_id=p_custodian AND m.state='ACTIVE' AND pr.state='ACTIVE'
           AND m.valid_from<=p_effective_from AND (m.valid_to IS NULL OR at<m.valid_to)
         ORDER BY m.valid_from DESC, m.id LIMIT 1;
        IF mid IS NULL THEN RAISE EXCEPTION 'location_custodian_not_current_member' USING ERRCODE='23514'; END IF;
    END IF;
    INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,
        authority_decision_id,occurrence_id)
      VALUES (lid,p_tenant,1,at,at,p_site,p_code,p_kind,'ACTIVE',p_parent,p_effective_from,p_actor,p_decision,p_occurrence);
    INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,location_id,valid_from,valid_to)
      VALUES (scid,p_tenant,'LOCATION',ss.entity_id,ss.business_id,p_site,lid,p_effective_from,ss.valid_to);
    IF mid IS NOT NULL THEN
        cid := gen_random_uuid();
        INSERT INTO org.location_custodian (id,tenant_id,location_id,custodian_principal_id,membership_id,valid_from,actor_id,authority_decision_id,occurrence_id,created_at)
          VALUES (cid,p_tenant,lid,p_custodian,mid,p_effective_from,p_actor,p_decision,p_occurrence,at);
    END IF;
    RETURN QUERY SELECT lid, scid, cid;
END $$;

-- One PublishLocalePolicy change (the complete prospective snapshot), with its occurrence, receipt and audit record. Called by
-- api.publish_locale_policy after authority, resource admission, scope and review checks, with the tenant context set.
CREATE FUNCTION api._publish_locale(p_tenant uuid, p_scope uuid, p_policy_scope uuid, p_mode text, p_locale text, p_timezone text, p_effective_from timestamptz,
    p_review uuid, p_expected_version bigint, p_idempotency_key text, p_actor uuid, p_decision uuid)
RETURNS TABLE (locale_policy_id uuid, version bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE h char(64); prior ops.command_receipt; hd org.locale_policy; nv org.locale_policy; lp org.language_profile; at timestamptz; s bigint; pj jsonb;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    IF p_tenant IS NULL OR p_policy_scope IS NULL OR p_mode IS NULL OR p_mode NOT IN ('DISPLAY_LOCALE','BUSINESS_TIMEZONE') OR p_review IS NULL
       OR p_expected_version IS NULL OR p_effective_from IS NULL OR p_actor IS NULL OR p_decision IS NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'locale_policy_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','PublishLocalePolicy','scope_id',p_policy_scope,'mode',p_mode,'locale',p_locale,'timezone',p_timezone,
                                              'effective_from',api._instant(p_effective_from),'review_id',p_review,'expected_version',p_expected_version));
    PERFORM pg_advisory_xact_lock(hashtextextended('org.locale_policy:'||p_tenant::text||':'||p_policy_scope::text, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'PublishLocalePolicy',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>p_actor THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'locale_policy_id')::uuid, (prior.result_projection->>'version')::bigint, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE (r.tenant_id,r.occurrence_id)=(p_tenant,prior.occurrence_id)), true;
        RETURN;
    END IF;
    SELECT * INTO hd FROM org.locale_policy x WHERE (x.tenant_id,x.scope_id)=(p_tenant,p_policy_scope) ORDER BY x.version DESC LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'locale_policy_scope_not_current_business' USING ERRCODE='23503'; END IF;
    IF hd.version<>p_expected_version THEN RAISE EXCEPTION 'locale_policy_version_conflict' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(p_effective_from, at);
    nv := hd;
    IF p_mode='DISPLAY_LOCALE' THEN
        SELECT * INTO lp FROM org.language_profile x WHERE x.profile_key=p_locale;
        IF NOT FOUND THEN RAISE EXCEPTION 'locale_profile_unknown' USING ERRCODE='23514'; END IF;
        IF lp.profile_key=hd.language_profile_key THEN RAISE EXCEPTION 'locale_policy_unchanged' USING ERRCODE='23514'; END IF;
        nv.locale := lp.formatter; nv.language_profile_key := lp.profile_key; nv.language_resource_manifest_digest := lp.manifest_digest;
        nv.terminology_bundle_digest := lp.terminology_bundle_digest; nv.fallback_profile_keys := lp.fallback_profile_keys;
    ELSE
        IF NOT org.timezone_known(p_timezone) THEN RAISE EXCEPTION 'timezone_unknown' USING ERRCODE='23514'; END IF;
        IF p_timezone=hd.timezone THEN RAISE EXCEPTION 'locale_policy_unchanged' USING ERRCODE='23514'; END IF;
        nv.timezone := p_timezone;
    END IF;
    nv.id := gen_random_uuid(); nv.occurrence_id := occ; nv.version := hd.version+1; nv.created_at := at; nv.effective_from := p_effective_from;
    nv.review_id := p_review; nv.change_mode := p_mode; nv.prior_id := hd.id; nv.actor_id := p_actor; nv.authority_decision_id := p_decision;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'org.command',rcp::text,h,p_actor,at,at,'RECORDED');
    INSERT INTO org.locale_policy VALUES (nv.*);
    pj := jsonb_build_object('locale_policy_id',nv.id::text,'version',nv.version);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'PublishLocalePolicy',p_idempotency_key,h,'RECORDED',p_actor,p_scope,'0.8-part02-e5-semantic-design-candidate',
        gen_random_uuid(),api._payload_hash(pj),pj,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, p_actor, occ, 'PublishLocalePolicy', 'org.locale_policy', nv.id, h);
    RETURN QUERY SELECT nv.id, nv.version, rcp, s, false;
END $$;

-- ---------------------------------------------------------------- 8. writers
-- ProvisionLegalEntity (C/268). Request: legal_name, base_currency, jurisdiction_key, registration_ref (HELD R-06), setup_key, effective_from, evidence_id.
CREATE FUNCTION api.provision_legal_entity(p_subject text, p_tenant uuid, p_scope uuid, p_legal_name text, p_base_currency text, p_jurisdiction_key text,
    p_registration_ref text, p_setup_key text, p_effective_from timestamptz, p_evidence_id uuid)
RETURNS TABLE (entity_id uuid, entity_scope_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); nm text; prior ops.command_receipt; at timestamptz; s bigint; pj jsonb;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); eid uuid := gen_random_uuid(); sid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    nm := normalize(p_legal_name, NFC);
    IF nm IS NULL OR char_length(nm) NOT BETWEEN 1 AND 4000 OR p_setup_key IS NULL OR p_setup_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_base_currency COLLATE "C" !~ '^[A-Z]{3}$' OR p_jurisdiction_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR p_effective_from IS NULL THEN
        RAISE EXCEPTION 'legal_entity_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_base_currency IS NULL THEN RAISE EXCEPTION 'HELD: NEEDS_INFORMATION base_currency' USING ERRCODE='55000'; END IF;
    IF p_jurisdiction_key IS NULL THEN RAISE EXCEPTION 'HELD: NEEDS_INFORMATION jurisdiction_key' USING ERRCODE='55000'; END IF;
    IF p_registration_ref IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: R-06 legal registration number rules are not decided; registration_ref must be absent' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ProvisionLegalEntity','legal_name',nm,'base_currency',p_base_currency,'jurisdiction_key',p_jurisdiction_key,
                                              'setup_key',p_setup_key,'effective_from',api._instant(p_effective_from),'evidence_id',p_evidence_id));
    PERFORM pol.take_authority_barrier(p_tenant);    -- K-4: the authority graph lock first
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'ProvisionLegalEntity');
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('org.legal_entity.key:'||p_tenant::text||':'||p_setup_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'ProvisionLegalEntity',p_setup_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>p_scope THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'entity_id')::uuid, (prior.result_projection->>'entity_scope_id')::uuid, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE (r.tenant_id,r.occurrence_id)=(p_tenant,prior.occurrence_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(p_effective_from, at);
    IF p_evidence_id IS NOT NULL THEN PERFORM api._tenant_artifact(p_tenant, p_evidence_id); END IF;
    IF EXISTS (SELECT FROM org.legal_entity l WHERE (l.tenant_id,l.setup_key)=(p_tenant,p_setup_key)) THEN
        RAISE EXCEPTION 'legal_entity_setup_key_already_used' USING ERRCODE='23505'; END IF;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'org.command',rcp::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (eid,p_tenant,1,at,at,nm,NULL,p_base_currency,'ACTIVE',p_setup_key,p_jurisdiction_key,p_effective_from);
    INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,location_id,valid_from,valid_to)
      VALUES (sid,p_tenant,'ENTITY',eid,NULL,NULL,NULL,p_effective_from,NULL);
    pj := jsonb_build_object('entity_id',eid::text,'entity_scope_id',sid::text,'evidence_id',p_evidence_id::text);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ProvisionLegalEntity',p_setup_key,h,'RECORDED',w.actor_id,p_scope,'0.4-semantic-audit-candidate',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'ProvisionLegalEntity', 'org.legal_entity', eid, h);
    RETURN QUERY SELECT eid, sid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ProvisionBusiness (C/12 plus timezone, B-3).
CREATE FUNCTION api.provision_business(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid, p_business_name text, p_profile_version uuid,
    p_locale text, p_base_currency text, p_timezone text, p_setup_key text, p_effective_from timestamptz)
RETURNS TABLE (business_id uuid, association_id uuid, business_scope_id uuid, locale_policy_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); nm text; prior ops.command_receipt; e org.legal_entity; r record;
        at timestamptz; s bigint; pj jsonb; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    nm := normalize(p_business_name, NFC);
    IF p_entity IS NULL OR nm IS NULL OR char_length(nm) NOT BETWEEN 1 AND 4000 OR p_profile_version IS NULL
       OR p_setup_key IS NULL OR p_setup_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR p_locale COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_base_currency COLLATE "C" !~ '^[A-Z]{3}$' OR p_timezone COLLATE "C" !~ '^[A-Za-z0-9_.:/+-]{1,160}$' OR p_effective_from IS NULL THEN
        RAISE EXCEPTION 'business_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_locale IS NULL THEN RAISE EXCEPTION 'HELD: NEEDS_INFORMATION locale' USING ERRCODE='55000'; END IF;
    IF p_base_currency IS NULL THEN RAISE EXCEPTION 'HELD: NEEDS_INFORMATION base_currency' USING ERRCODE='55000'; END IF;
    IF p_timezone IS NULL THEN RAISE EXCEPTION 'HELD: NEEDS_INFORMATION timezone' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ProvisionBusiness','entity_id',p_entity,'business_name',nm,'profile_version_id',p_profile_version,
                                              'locale',p_locale,'base_currency',p_base_currency,'timezone',p_timezone,'setup_key',p_setup_key,
                                              'effective_from',api._instant(p_effective_from)));
    PERFORM pol.take_authority_barrier(p_tenant);    -- K-4: the authority graph lock first
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'ProvisionBusiness');
    PERFORM api._aud_context(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('org.entity_scope:'||p_tenant::text||':'||p_entity::text, 0));
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('org.business.key:'||p_tenant::text||':'||p_setup_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'ProvisionBusiness',p_setup_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>p_scope THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'business_id')::uuid, (prior.result_projection->>'association_id')::uuid,
            (prior.result_projection->>'business_scope_id')::uuid, (prior.result_projection->>'locale_policy_id')::uuid, prior.id,
            (SELECT x.seq FROM aud.audit_record x WHERE (x.tenant_id,x.occurrence_id)=(p_tenant,prior.occurrence_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(p_effective_from, at);
    SELECT * INTO e FROM org.legal_entity l WHERE (l.tenant_id,l.id)=(p_tenant,p_entity) AND org.current_entity_scope(p_tenant,p_entity) IS NOT NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'business_entity_not_current_in_tenant' USING ERRCODE='23503'; END IF;
    -- R-07: base currency belongs to the legal/accounting basis; the business states it, it never holds a second one
    IF e.base_currency<>p_base_currency THEN RAISE EXCEPTION 'business_currency_not_entity_currency' USING ERRCODE='23514'; END IF;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'org.command',rcp::text,h,w.actor_id,at,at,'RECORDED');
    SELECT * INTO r FROM api._provision_business(p_tenant,p_entity,nm,p_profile_version,p_locale,p_timezone,p_setup_key,p_effective_from,w.actor_id,w.authority_decision_id,occ);
    pj := jsonb_build_object('business_id',r.business_id::text,'association_id',r.association_id::text,'business_scope_id',r.business_scope_id::text,
                             'locale_policy_id',r.locale_policy_id::text,'state','PROVISIONED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ProvisionBusiness',p_setup_key,h,'RECORDED',w.actor_id,p_scope,'0.4-semantic-audit-candidate',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'ProvisionBusiness', 'org.business', r.business_id, h);
    RETURN QUERY SELECT r.business_id, r.association_id, r.business_scope_id, r.locale_policy_id, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ConfigureLocation (C/187).
CREATE FUNCTION api.configure_location(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_parent_location uuid, p_location_code text,
    p_location_kind text, p_custodian uuid, p_effective_from timestamptz, p_idempotency_key text)
RETURNS TABLE (location_id uuid, location_scope_id uuid, custodian_link_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); prior ops.command_receipt; bid uuid; r record; at timestamptz; s bigint; pj jsonb;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_site IS NULL OR p_location_code IS NULL OR p_location_code COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_location_kind IS NULL OR p_location_kind COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR p_effective_from IS NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'location_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ConfigureLocation','site_id',p_site,'parent_location_id',p_parent_location,'location_code',p_location_code,
                                              'location_kind',p_location_kind,'custodian_ref',p_custodian,'effective_from',api._instant(p_effective_from)));
    PERFORM pol.take_authority_barrier(p_tenant);    -- K-4: the authority graph lock first
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'ConfigureLocation');
    PERFORM api._aud_context(p_tenant);
    SELECT st.business_id INTO bid FROM org.site st WHERE (st.tenant_id,st.id)=(p_tenant,p_site);
    IF bid IS NOT NULL THEN
        PERFORM org.lock_business_scopes(p_tenant, bid);
        PERFORM pg_advisory_xact_lock(hashtextextended('org.location_hierarchy:'||p_tenant::text||':'||p_site::text, 0));
    END IF;
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('org.location.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'ConfigureLocation',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>p_scope THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'location_id')::uuid, (prior.result_projection->>'location_scope_id')::uuid,
            (prior.result_projection->>'custodian_link_id')::uuid, prior.id,
            (SELECT x.seq FROM aud.audit_record x WHERE (x.tenant_id,x.occurrence_id)=(p_tenant,prior.occurrence_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(p_effective_from, at);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'org.command',rcp::text,h,w.actor_id,at,at,'RECORDED');
    SELECT * INTO r FROM api._create_location(p_tenant,p_site,p_parent_location,p_location_code,p_location_kind,p_custodian,p_effective_from,
                                              w.actor_id,w.authority_decision_id,occ);
    pj := jsonb_build_object('location_id',r.location_id::text,'location_scope_id',r.location_scope_id::text,'custodian_link_id',r.custodian_link_id::text,'state','ACTIVE');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ConfigureLocation',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'0.4-semantic-audit-candidate',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'ConfigureLocation', 'org.location', r.location_id, h);
    RETURN QUERY SELECT r.location_id, r.location_scope_id, r.custodian_link_id, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- TransitionBusinessLifecycle (C/281).
CREATE FUNCTION api.transition_business_lifecycle(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_transition text, p_effective_at timestamptz,
    p_reason text, p_review uuid, p_reconciliation_ids uuid[], p_expected_version bigint, p_idempotency_key text)
RETURNS TABLE (business_id uuid, state text, version bigint, lifecycle_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); rs text; prior ops.command_receipt; b org.business; x uuid; nxt text;
        at timestamptz; s bigint; pj jsonb; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); lid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    rs := normalize(p_reason, NFC);
    IF p_business IS NULL OR p_transition IS NULL OR p_transition NOT IN ('PAUSE','RESUME','ARCHIVE') OR p_effective_at IS NULL
       OR rs IS NULL OR char_length(rs) NOT BETWEEN 1 AND 4000 OR p_review IS NULL
       OR p_reconciliation_ids IS NULL OR cardinality(p_reconciliation_ids) NOT BETWEEN 1 AND 1000 OR array_position(p_reconciliation_ids, NULL) IS NOT NULL
       OR (SELECT count(DISTINCT y) FROM unnest(p_reconciliation_ids) y)<>cardinality(p_reconciliation_ids)
       OR p_expected_version IS NULL OR p_expected_version<0
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'business_lifecycle_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','TransitionBusinessLifecycle','business_id',p_business,'transition',p_transition,
                                              'effective_at',api._instant(p_effective_at),'reason',rs,'review_id',p_review,
                                              'reconciliation_ids',to_jsonb(p_reconciliation_ids),'expected_version',p_expected_version));
    PERFORM pol.take_authority_barrier(p_tenant);    -- K-4: the authority graph lock first
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'TransitionBusinessLifecycle');
    PERFORM api._aud_context(p_tenant);
    PERFORM org.lock_business_scopes(p_tenant, p_business);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('org.business_lifecycle.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'TransitionBusinessLifecycle',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>p_scope THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'business_id')::uuid, prior.result_projection->>'state', (prior.result_projection->>'version')::bigint,
            (prior.result_projection->>'lifecycle_id')::uuid, prior.id,
            (SELECT y.seq FROM aud.audit_record y WHERE (y.tenant_id,y.occurrence_id)=(p_tenant,prior.occurrence_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO b FROM org.business y WHERE (y.tenant_id,y.id)=(p_tenant,p_business);
    IF NOT FOUND THEN RAISE EXCEPTION 'business_not_in_tenant' USING ERRCODE='23503'; END IF;
    -- a stale version is a business conflict (23514, the 038 precedent), not a serialization failure a driver would retry
    IF b.version<>p_expected_version THEN RAISE EXCEPTION 'business_version_conflict' USING ERRCODE='23514'; END IF;
    nxt := CASE WHEN p_transition='PAUSE' AND b.state='ACTIVE' THEN 'PAUSED' WHEN p_transition='RESUME' AND b.state='PAUSED' THEN 'ACTIVE'
                WHEN p_transition='ARCHIVE' AND b.state IN ('ACTIVE','PAUSED') THEN 'ARCHIVED' END;
    IF nxt IS NULL THEN RAISE EXCEPTION 'business_state_does_not_allow_%', lower(p_transition) USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(p_effective_at, at);
    PERFORM api._tenant_artifact(p_tenant, p_review);
    FOREACH x IN ARRAY p_reconciliation_ids LOOP PERFORM api._tenant_artifact(p_tenant, x); END LOOP;
    IF p_transition='ARCHIVE' AND EXISTS (SELECT FROM iam.scope_registry y WHERE y.tenant_id=p_tenant AND y.scope_kind='SITE' AND y.business_id=p_business
                                              AND (y.valid_to IS NULL OR y.valid_to>p_effective_at)) THEN
        RAISE EXCEPTION 'business_archive_requires_closed_sites' USING ERRCODE='23514'; END IF;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'org.command',rcp::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO org.business_lifecycle (id,tenant_id,business_id,transition,from_state,to_state,result_version,effective_at,reason,review_id,reconciliation_ids,
        actor_id,authority_decision_id,occurrence_id,created_at)
      VALUES (lid,p_tenant,p_business,p_transition,b.state,nxt,b.version+1,p_effective_at,rs,p_review,p_reconciliation_ids,w.actor_id,w.authority_decision_id,occ,at);
    UPDATE org.business y SET state=nxt, version=b.version+1, updated_at=at WHERE (y.tenant_id,y.id)=(p_tenant,p_business);
    IF p_transition='ARCHIVE' THEN
        UPDATE iam.scope_registry y SET valid_to=p_effective_at
         WHERE y.tenant_id=p_tenant AND y.scope_kind='BUSINESS' AND y.business_id=p_business AND (y.valid_to IS NULL OR y.valid_to>p_effective_at);
    END IF;
    pj := jsonb_build_object('business_id',p_business::text,'state',nxt,'version',b.version+1,'lifecycle_id',lid::text);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'TransitionBusinessLifecycle',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'0.4-semantic-audit-candidate',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'TransitionBusinessLifecycle', 'org.business_lifecycle', lid, h);
    RETURN QUERY SELECT p_business, nxt, b.version+1, lid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ProvisionBusinessHierarchy preflight (C/291 PREFLIGHTED): read-only; the normalized intent digest a request must carry as preflight_digest.
CREATE FUNCTION api.preflight_business_hierarchy(p_subject text, p_tenant uuid, p_scope uuid, p_request jsonb)
RETURNS TABLE (intent_digest char(64), business_count integer, site_count integer, location_count integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE x jsonb;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    PERFORM api._prove(p_subject, p_tenant, p_scope, 'ProvisionBusinessHierarchy');
    x := org.hierarchy_intent(p_request);
    RETURN QUERY SELECT (x->>'digest')::char(64), (x->>'businesses')::integer, (x->>'sites')::integer, (x->>'locations')::integer;
END $$;

-- ProvisionBusinessHierarchy (C/291 COMMITTED). Validate all, then write all through the internal writers in this one transaction.
CREATE FUNCTION api.provision_business_hierarchy(p_subject text, p_tenant uuid, p_scope uuid, p_request jsonb)
RETURNS TABLE (setup_receipt_id uuid, business_ids uuid[], site_ids uuid[], location_ids uuid[], result_manifest_digest char(64), command_receipt_id uuid,
               audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; x jsonb; dg char(64); sk text; eff timestamptz; ent uuid; e org.legal_entity;
        prior org.hierarchy_setup_receipt; b jsonb; s jsonb; l jsonb; r record; lr record; at timestamptz; seq bigint; h char(64); pj jsonb;
        bids uuid[] := '{}'; sids uuid[] := '{}'; lids uuid[] := '{}'; mb jsonb := '[]'; ms jsonb; ml jsonb; man jsonb; mdg char(64);
        nsite uuid; nsite_scope uuid; placed jsonb; pending jsonb; progress boolean;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); hid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    x := org.hierarchy_intent(p_request);
    IF jsonb_typeof(p_request->'setup_key') IS DISTINCT FROM 'string' OR (p_request->>'setup_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,95}$' THEN
        RAISE EXCEPTION 'hierarchy_request_invalid: setup_key' USING ERRCODE='23514'; END IF;
    IF jsonb_typeof(p_request->'preflight_digest') IS DISTINCT FROM 'string' OR (p_request->>'preflight_digest') COLLATE "C" !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'hierarchy_request_invalid: preflight_digest' USING ERRCODE='23514'; END IF;
    IF jsonb_typeof(p_request->'effective_from') IS DISTINCT FROM 'string'
       OR (p_request->>'effective_from') COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
        RAISE EXCEPTION 'hierarchy_request_invalid: effective_from' USING ERRCODE='23514'; END IF;
    sk := p_request->>'setup_key'; eff := (p_request->>'effective_from')::timestamptz; dg := (x->>'digest')::char(64);
    IF NOT isfinite(eff) THEN RAISE EXCEPTION 'hierarchy_request_invalid: effective_from' USING ERRCODE='23514'; END IF;
    IF p_request->>'preflight_digest' <> dg THEN RAISE EXCEPTION 'hierarchy_preflight_digest_mismatch' USING ERRCODE='23514'; END IF;
    IF x->'intent'->'entity_selector' ? 'new_entity_intent_ref' THEN
        RAISE EXCEPTION 'HELD: a new legal entity intent is not supported here; provision the legal entity first (ProvisionLegalEntity)' USING ERRCODE='55000'; END IF;
    ent := (x->'intent'->'entity_selector'->>'entity_id')::uuid;
    h := api._payload_hash(jsonb_build_object('action','ProvisionBusinessHierarchy','intent_digest',dg));
    PERFORM pol.take_authority_barrier(p_tenant);    -- K-4: the authority graph lock first
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'ProvisionBusinessHierarchy');
    PERFORM api._aud_context(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('org.entity_scope:'||p_tenant::text||':'||ent::text, 0));
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('org.hierarchy_setup_receipt.key:'||p_tenant::text||':'||sk, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('org.hierarchy_setup_receipt.intent:'||p_tenant::text||':'||dg, 0));
    -- replay: the same setup key with the same intent, or the same intent under another key (quick/advanced) by the same actor
    SELECT * INTO prior FROM org.hierarchy_setup_receipt y WHERE (y.tenant_id,y.setup_key)=(p_tenant,sk);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.intent_digest<>dg THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
    ELSE
        SELECT * INTO prior FROM org.hierarchy_setup_receipt y WHERE (y.tenant_id,y.intent_digest)=(p_tenant,dg);
        IF FOUND AND prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'hierarchy_intent_already_provisioned' USING ERRCODE='23505'; END IF;
    END IF;
    IF prior.id IS NOT NULL THEN
        RETURN QUERY SELECT prior.id,
            ARRAY(SELECT (y->>'business_id')::uuid FROM jsonb_array_elements(prior.result_manifest->'businesses') WITH ORDINALITY q(y,n) ORDER BY n),
            ARRAY(SELECT (z->>'site_id')::uuid FROM jsonb_array_elements(prior.result_manifest->'businesses') WITH ORDINALITY q(y,n),
                         jsonb_array_elements(y->'sites') WITH ORDINALITY t(z,m) ORDER BY n,m),
            ARRAY(SELECT (v->>'location_id')::uuid FROM jsonb_array_elements(prior.result_manifest->'businesses') WITH ORDINALITY q(y,n),
                         jsonb_array_elements(y->'sites') WITH ORDINALITY t(z,m), jsonb_array_elements(z->'locations') WITH ORDINALITY u(v,o) ORDER BY n,m,o),
            prior.result_manifest_digest, prior.command_receipt_id,
            (SELECT y.seq FROM aud.audit_record y WHERE (y.tenant_id,y.occurrence_id)=(p_tenant,prior.occurrence_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(eff, at);
    SELECT * INTO e FROM org.legal_entity y WHERE (y.tenant_id,y.id)=(p_tenant,ent) AND org.current_entity_scope(p_tenant,ent) IS NOT NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'HELD: the hierarchy entity is not a current legal entity of this tenant' USING ERRCODE='55000'; END IF;
    -- everything that can refuse is checked before the first write
    FOR b IN SELECT y FROM jsonb_array_elements(x->'intent'->'businesses') y LOOP
        IF NOT EXISTS (SELECT FROM pro.profile_version v WHERE v.id=(b->>'profile_version_id')::uuid AND v.state IN ('READY','PUBLISHED')) THEN
            RAISE EXCEPTION 'business_profile_not_ready' USING ERRCODE='23503'; END IF;
        IF NOT EXISTS (SELECT FROM org.language_profile v WHERE v.profile_key=b->>'locale') THEN RAISE EXCEPTION 'locale_profile_unknown' USING ERRCODE='23514'; END IF;
        IF NOT org.timezone_known(b->>'timezone') THEN RAISE EXCEPTION 'timezone_unknown' USING ERRCODE='23514'; END IF;
        IF EXISTS (SELECT FROM org.business v WHERE (v.tenant_id,v.setup_key)=(p_tenant,sk||':'||(b->>'business_key'))) THEN
            RAISE EXCEPTION 'hierarchy_business_key_already_used' USING ERRCODE='23505'; END IF;
        FOR s IN SELECT y FROM jsonb_array_elements(b->'sites') y LOOP
            IF EXISTS (SELECT FROM org.site v WHERE (v.tenant_id,v.site_code)=(p_tenant,s->>'site_code')) THEN
                RAISE EXCEPTION 'hierarchy_site_code_already_used' USING ERRCODE='23505'; END IF;
        END LOOP;
    END LOOP;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'org.command',rcp::text,h,w.actor_id,at,at,'RECORDED');
    FOR b IN SELECT y FROM jsonb_array_elements(x->'intent'->'businesses') y LOOP
        SELECT * INTO r FROM api._provision_business(p_tenant,ent,b->>'business_name',(b->>'profile_version_id')::uuid,b->>'locale',b->>'timezone',
                                                     sk||':'||(b->>'business_key'),eff,w.actor_id,w.authority_decision_id,occ);
        bids := bids || r.business_id; ms := '[]';
        FOR s IN SELECT y FROM jsonb_array_elements(b->'sites') y LOOP
            nsite := gen_random_uuid(); nsite_scope := gen_random_uuid();
            INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,
                idempotency_key,payload_hash)
              VALUES (nsite,p_tenant,1,at,at,r.business_id,s->>'site_code',s->>'site_name',s->>'site_kind','ACTIVE',eff,w.actor_id,w.authority_decision_id,
                'hierarchy:'||occ::text||':'||(s->>'site_code'),api._payload_hash(jsonb_build_object('action','ProvisionBusinessHierarchy','intent_digest',dg,
                'site_code',s->>'site_code')));
            INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,location_id,valid_from,valid_to)
              VALUES (nsite_scope,p_tenant,'SITE',ent,r.business_id,nsite,NULL,eff,NULL);
            sids := sids || nsite;
            -- parents before children (the intent is acyclic): place every location whose parent is placed, until none is pending
            placed := '{}'; pending := s->'locations'; ml := '[]';
            WHILE jsonb_array_length(pending)>0 LOOP
                progress := false;
                FOR l IN SELECT y FROM jsonb_array_elements(pending) y LOOP
                    IF l->>'parent_location_code' IS NULL OR placed ? (l->>'parent_location_code') THEN
                        SELECT * INTO lr FROM api._create_location(p_tenant,nsite,(placed->>(l->>'parent_location_code'))::uuid,l->>'location_code',l->>'location_kind',
                                                                   NULL,eff,w.actor_id,w.authority_decision_id,occ);
                        placed := placed || jsonb_build_object(l->>'location_code',lr.location_id::text);
                        ml := ml || jsonb_build_object('location_code',l->>'location_code','location_id',lr.location_id::text,'location_scope_id',lr.location_scope_id::text);
                        progress := true;
                    END IF;
                END LOOP;
                SELECT coalesce(jsonb_agg(y),'[]') INTO pending FROM jsonb_array_elements(pending) y WHERE NOT placed ? (y->>'location_code');
                IF NOT progress THEN RAISE EXCEPTION 'hierarchy_location_cycle' USING ERRCODE='23514'; END IF;
            END LOOP;
            SELECT coalesce(jsonb_agg(y ORDER BY y->>'location_code' COLLATE "C"),'[]') INTO ml FROM jsonb_array_elements(ml) y;
            lids := lids || ARRAY(SELECT (y->>'location_id')::uuid FROM jsonb_array_elements(ml) WITH ORDINALITY q(y,n) ORDER BY n);
            ms := ms || jsonb_build_object('site_code',s->>'site_code','site_id',nsite::text,'site_scope_id',nsite_scope::text,'locations',ml);
        END LOOP;
        mb := mb || jsonb_build_object('business_key',b->>'business_key','business_id',r.business_id::text,'association_id',r.association_id::text,
                                       'business_scope_id',r.business_scope_id::text,'locale_policy_id',r.locale_policy_id::text,'sites',ms);
    END LOOP;
    -- the manifest is built from the rows just written (scope ids, codes), never from a caller assertion
    man := jsonb_build_object('schema','c10.org.hierarchy_result_manifest.v1','setup_key',sk,'intent_digest',dg,'entity_id',ent::text,'businesses',mb);
    mdg := encode(sha256(convert_to(man::text,'UTF8')),'hex')::char(64);
    pj := jsonb_build_object('setup_receipt_id',hid::text,'result_manifest_digest',mdg,'state','COMMITTED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ProvisionBusinessHierarchy',sk,h,'RECORDED',w.actor_id,p_scope,'0.11-part02-e10-design-candidate',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
    INSERT INTO org.hierarchy_setup_receipt (id,tenant_id,setup_key,intent_digest,entity_id,result_manifest,result_manifest_digest,result_manifest_ref,occurrence_id,
        command_receipt_id,actor_id,authority_decision_id,payload_hash,effective_from,created_at)
      VALUES (hid,p_tenant,sk,dg,ent,man,mdg,NULL,occ,rcp,w.actor_id,w.authority_decision_id,h,eff,at);
    seq := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'ProvisionBusinessHierarchy', 'org.hierarchy_setup_receipt', hid, h);
    RETURN QUERY SELECT hid, bids, sids, lids, mdg, rcp, seq, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- PublishLocalePolicy (C/171; R-07). Request: scope_id (the BUSINESS scope), mode, locale XOR timezone, effective_from, review_id; plus the
-- expected version of the scope's policy chain.
CREATE FUNCTION api.publish_locale_policy(p_subject text, p_tenant uuid, p_scope uuid, p_policy_scope uuid, p_mode text, p_locale text, p_timezone text,
    p_effective_from timestamptz, p_review uuid, p_expected_version bigint, p_idempotency_key text)
RETURNS TABLE (locale_policy_id uuid, version bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; dg char(64); d pol.review_decision; rq pol.action_request;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_policy_scope IS NULL OR p_mode IS NULL OR p_effective_from IS NULL OR p_review IS NULL OR p_expected_version IS NULL OR p_expected_version<1
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR NOT ((p_mode='DISPLAY_LOCALE' AND p_locale IS NOT NULL AND p_timezone IS NULL)
            OR (p_mode='BUSINESS_TIMEZONE' AND p_timezone IS NOT NULL AND p_locale IS NULL))
       OR p_locale COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR p_timezone COLLATE "C" !~ '^[A-Za-z0-9_.:/+-]{1,160}$' THEN
        RAISE EXCEPTION 'locale_policy_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'PublishLocalePolicy');
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM iam.scope_registry y WHERE (y.tenant_id,y.id)=(p_tenant,p_policy_scope) AND y.scope_kind='BUSINESS'
                     AND org.current_business_scope(p_tenant,y.entity_id,y.business_id)=y.id) THEN
        RAISE EXCEPTION 'locale_policy_scope_not_current_business' USING ERRCODE='23503'; END IF;
    -- B-4: an independent approval of exactly this change (the effective instant is not part of the approval digest, the 043 convention)
    dg := api._payload_hash(jsonb_build_object('action','PublishLocalePolicy','scope_id',p_policy_scope,'mode',p_mode,'locale',p_locale,'timezone',p_timezone,
                                               'expected_version',p_expected_version));
    SELECT * INTO d FROM pol.review_decision y WHERE (y.tenant_id,y.id)=(p_tenant,p_review);
    IF NOT FOUND THEN RAISE EXCEPTION 'locale_policy_review_not_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT * INTO rq FROM pol.action_request y WHERE (y.tenant_id,y.id)=(d.tenant_id,d.request_id);
    IF d.decision<>'APPROVE' OR rq.id IS NULL OR rq.action_key<>'PublishLocalePolicy' OR rq.scope_id<>p_scope OR rq.state<>'APPROVED'
       OR rq.payload->>'effect_digest' IS DISTINCT FROM dg::text OR d.reviewer_id=w.actor_id THEN
        RAISE EXCEPTION 'locale_policy_review_not_an_approval_of_this_change' USING ERRCODE='42501'; END IF;
    RETURN QUERY SELECT * FROM api._publish_locale(p_tenant,p_scope,p_policy_scope,p_mode,p_locale,p_timezone,p_effective_from,p_review,p_expected_version,
                                                   p_idempotency_key,w.actor_id,w.authority_decision_id);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 9. privileges, RLS
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['language_profile','location','location_custodian','business_lifecycle','locale_policy','hierarchy_setup_receipt'] LOOP
        EXECUTE format('ALTER TABLE org.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE org.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON org.%I FROM PUBLIC',t);
        EXECUTE format('GRANT SELECT ON org.%I TO c10_definer',t);
    END LOOP;
    -- the global language registry: no tenant data, read-only to the definer
    CREATE POLICY c10_definer_select ON org.language_profile FOR SELECT TO c10_definer USING (true);
    FOREACH t IN ARRAY ARRAY['location','location_custodian','business_lifecycle','locale_policy','hierarchy_setup_receipt'] LOOP
        EXECUTE format('GRANT INSERT ON org.%I TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_select ON org.%I FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())',t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON org.%I FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant())',t);
    END LOOP;
END $$;
-- 010/012 tables: the definer may insert rows of its context tenant only (their USING(true) read policies are unchanged). R-06: no registration.
GRANT INSERT ON org.legal_entity, org.business, org.business_entity TO c10_definer;
CREATE POLICY c10_definer_insert ON org.legal_entity FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND registration_ref IS NULL AND state='ACTIVE');
CREATE POLICY c10_definer_insert ON org.business FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND state='ACTIVE' AND version=1);
CREATE POLICY c10_definer_insert ON org.business_entity FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
-- the business state and version move only to a value an appended lifecycle row records
GRANT UPDATE (state, version, updated_at) ON org.business TO c10_definer;
CREATE POLICY c10_definer_transition ON org.business FOR UPDATE TO c10_definer USING (tenant_id = aud.rls_tenant())
    WITH CHECK (tenant_id = aud.rls_tenant() AND EXISTS (SELECT FROM org.business_lifecycle l
        WHERE l.tenant_id=business.tenant_id AND l.business_id=business.id AND l.result_version=business.version AND l.to_state=business.state));
-- scopes: ENTITY, BUSINESS and LOCATION scopes of the context tenant (never TENANT); a BUSINESS scope may be ended (ARCHIVE) in the context
-- tenant; a LOCATION scope may be ended (the SITE-close cap runs inside 042 CloseSite, which sets no tenant context).
CREATE POLICY c10_definer_insert_org_scope ON iam.scope_registry FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND scope_kind IN ('ENTITY','BUSINESS','LOCATION'));
CREATE POLICY c10_definer_end_business_scope ON iam.scope_registry FOR UPDATE TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND scope_kind='BUSINESS') WITH CHECK (tenant_id = aud.rls_tenant() AND scope_kind='BUSINESS' AND valid_to IS NOT NULL);
CREATE POLICY c10_definer_end_location_scope ON iam.scope_registry FOR UPDATE TO c10_definer
    USING (scope_kind='LOCATION') WITH CHECK (scope_kind='LOCATION' AND valid_to IS NOT NULL);

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='org'
             AND p.proname IN ('language_profile_digest','timezone_known','hierarchy_intent','check_location','check_location_custodian',
                               'location_scope_within_site','cap_location_scopes','check_locale_policy') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.proname IN ('language_profile_digest','timezone_known','hierarchy_intent') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig); END IF;
    END LOOP;
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('_provision_business','_create_location','_publish_locale','provision_legal_entity','provision_business','configure_location',
                               'transition_business_lifecycle','preflight_business_hierarchy','provision_business_hierarchy','publish_locale_policy') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
