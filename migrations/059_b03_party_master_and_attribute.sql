-- B03 pre-build slice S2 (provisional number 059; branch b03/workspace; NOT admitted, delivered through b03/handoff/S2).
-- Sources: Lead B03 design-only bundle §S2, §3.3 (C/20), §3.10 (C/168), §3.14 (C/191), AP04; R02 table design T/245, T/247, T/236, T/246,
-- T/55; b03/design/registry.json (OD-A4); b03/DECISIONS.md D-22..D-26.
--
-- What S2 builds:
--   * schemas mdm and com; T/245 mdm.party, T/247 mdm.party_role, T/236 mdm.attribute_version, T/55 com.consent_record (AP04, real party ->
--     consent -> contact order) and T/246 mdm.party_contact with the AP04-D2 composite FK (tenant_id, consent_ref, party_id) ->
--     com.consent_record(tenant_id, id, party_id). T/437 mdm.party_initial_attribute_value is NOT created (e21r branch HELD).
--     Every table: FORCE RLS, append-only (statement trigger), a producer guard, no client privilege. mdm.party and mdm.party_role carry
--     command_receipt_id (the receipt that produced them; replay lookup; D-22).
--   * C/20 RegisterParty 0.21r (api.register_party): the party, its roles at one or more scopes (authority at EVERY role scope), RECORDED
--     no-effect receipt, occurrence and one audit row. party_code is server-derived: 'P-' || the party id without dashes (D-22).
--     HELD before authority, nothing written: attribute_values (e21r, T/437) PARTY_INITIAL_ATTRIBUTE_HELD; contact_ref (AP04/C/191)
--     PARTY_CONTACT_REF_HELD; alias (T/239 crosswalk, MC04 Q-1) PARTY_ALIAS_HELD.
--   * C/191 RegisterPartyContact 0.4 (api.register_party_contact): authority at the tenant root scope (a party has no single scope; D-24).
--     consent_ref given: HELD 55000 CONSENT_REF_HELD (re-entry MC04 Q-1: the AP04 consent evidence pair). consent_ref absent: the contact
--     is recorded ACTIVE with consent_state NOT_ASSERTED -- no consent is asserted, never an implicit opt-in (OD-A4 safe default
--     CONSENT_REQUIRED governs USE of the contact for outreach, which B03 does not build).
--   * C/125 RecordConsent is NOT built (E-1): no function, no K-1 row; com.consent_record refuses every insert, the owner's included,
--     55000 CONSENT_EVIDENCE_PAIR_NOT_ADMITTED.
--   * C/168 PublishMasterAttribute 0.4 (api.publish_master_attribute): OPTIONAL work. Validates the G 055 schema (tenant, entity kind,
--     scope chain), then the 052 review: an APPROVE decision of a PublishMasterAttribute request for this schema / subject kind / scope,
--     whose reviewer is not the publisher, used once (D-23). The e21r changed branch (a second publication of one schema at one scope) is
--     HELD 55000 ATTRIBUTE_CHANGE_HELD.
--   * Registry: K-1 RegisterParty, RegisterPartyContact, PublishMasterAttribute SUPPORTED (059); K-5 MANDATORY, MANDATORY, OPTIONAL.
-- Replaces no function created before 059 (K-3 slice S2).

DO $$ BEGIN
    IF to_regclass('pol.attribute_schema') IS NULL OR to_regclass('pol.review_decision') IS NULL OR to_regclass('ops.evidence_artifact') IS NULL
       OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL OR to_regprocedure('iam.scope_chain(uuid,uuid)') IS NULL
       OR to_regprocedure('sas.resource_admission(text)') IS NULL OR to_regprocedure('api._payload_hash(jsonb)') IS NULL THEN
        RAISE EXCEPTION '059 requires 011, 022, 038, 051, 054 and 055' USING ERRCODE='55000'; END IF;
    IF to_regnamespace('mdm') IS NOT NULL OR to_regnamespace('com') IS NOT NULL THEN
        RAISE EXCEPTION '059 expects no mdm / com schema before it' USING ERRCODE='55000'; END IF;
END $$;

CREATE SCHEMA mdm;
CREATE SCHEMA com;
REVOKE ALL ON SCHEMA mdm FROM PUBLIC;
REVOKE ALL ON SCHEMA com FROM PUBLIC;
GRANT USAGE ON SCHEMA mdm TO c10_definer;
GRANT USAGE ON SCHEMA com TO c10_definer;

-- ---------------------------------------------------------------- 1. T/245 mdm.party
CREATE TABLE mdm.party (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    party_code text NOT NULL CHECK (party_code COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200 AND name = btrim(name)),
    party_kind text NOT NULL CHECK (party_kind COLLATE "C" ~ '^[A-Z][A-Z_]{0,63}$'),
    state text NOT NULL CHECK (state = 'ACTIVE'),
    command_receipt_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, party_code),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------- 2. T/247 mdm.party_role
CREATE TABLE mdm.party_role (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    party_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    role_key text NOT NULL CHECK (role_key COLLATE "C" ~ '^[a-z][a-z0-9_]{0,63}$'),
    valid_from timestamptz NOT NULL CHECK (isfinite(valid_from)),
    valid_to timestamptz CHECK (valid_to IS NULL OR (isfinite(valid_to) AND valid_to > valid_from)),
    command_receipt_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, party_id, scope_id, role_key, valid_from),
    FOREIGN KEY (tenant_id, party_id) REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX party_role_party ON mdm.party_role(tenant_id, party_id);

-- ---------------------------------------------------------------- 3. T/236 mdm.attribute_version
CREATE TABLE mdm.attribute_version (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    state text NOT NULL CHECK (state = 'ACTIVE'),
    attribute_schema_id uuid NOT NULL,
    subject_kind text NOT NULL CHECK (subject_kind IN ('mdm.party','mdm.item_variant')),
    scope_id uuid NOT NULL,
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    review_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, review_id),
    UNIQUE (tenant_id, attribute_schema_id, scope_id),
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, attribute_schema_id) REFERENCES pol.attribute_schema(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, review_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX attribute_version_occurrence ON mdm.attribute_version(tenant_id, occurrence_id) WHERE occurrence_id IS NOT NULL;

-- ---------------------------------------------------------------- 4. T/55 com.consent_record (AP04; writer C/125 NOT built)
CREATE TABLE com.consent_record (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    party_id uuid NOT NULL,
    purpose text NOT NULL CHECK (purpose COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    channel text NOT NULL CHECK (channel COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    decision text NOT NULL CHECK (decision IN ('GRANT','WITHDRAW')),
    actual_at timestamptz NOT NULL CHECK (isfinite(actual_at)),
    evidence_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, id, party_id),
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, party_id) REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX consent_record_occurrence ON com.consent_record(tenant_id, occurrence_id) WHERE occurrence_id IS NOT NULL;

-- ---------------------------------------------------------------- 5. T/246 mdm.party_contact (AP04-D2 composite consent FK)
CREATE TABLE mdm.party_contact (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    state text NOT NULL CHECK (state = 'ACTIVE'),
    party_id uuid NOT NULL,
    contact_kind text NOT NULL CHECK (contact_kind COLLATE "C" ~ '^[A-Z][A-Z_]{0,63}$'),
    contact_value text NOT NULL CHECK (char_length(contact_value) BETWEEN 1 AND 320 AND contact_value = btrim(contact_value)),
    role_key text NOT NULL CHECK (role_key COLLATE "C" ~ '^[a-z][a-z0-9_]{0,63}$'),
    consent_ref uuid,
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, party_id) REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, consent_ref, party_id) REFERENCES com.consent_record(tenant_id, id, party_id) ON DELETE RESTRICT
);
CREATE INDEX party_contact_occurrence ON mdm.party_contact(tenant_id, occurrence_id) WHERE occurrence_id IS NOT NULL;
CREATE INDEX party_contact_party ON mdm.party_contact(tenant_id, party_id, contact_kind, role_key);

-- ---------------------------------------------------------------- 6. producer guards, append-only, RLS, privileges
CREATE FUNCTION mdm.guard_b03_mdm_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: %.% is produced only by its B03 S2 writer (api.register_party, api.register_party_contact, api.publish_master_attribute)',
            TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE FUNCTION com.guard_b03_consent_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'HELD: CONSENT_EVIDENCE_PAIR_NOT_ADMITTED: com.consent_record has no producer in B03 (C/125 RecordConsent not built); re-entry MC04 Q-1 (E-1 consent evidence pair, AP04 gate B, C034 closed)'
        USING ERRCODE='55000';
END $$;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['mdm.party','mdm.party_role','mdm.attribute_version','mdm.party_contact','com.consent_record'] LOOP
        IF t = 'com.consent_record' THEN
            EXECUTE format('CREATE TRIGGER guard_b03_consent_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION com.guard_b03_consent_insert()', t);
        ELSE
            EXECUTE format('CREATE TRIGGER guard_b03_mdm_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION mdm.guard_b03_mdm_insert()', t);
            EXECUTE format('GRANT INSERT ON %s TO c10_definer', t);
            EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant())', t);
        END IF;
        EXECUTE format('CREATE TRIGGER preserve_b03_mdm_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 7. C/20 RegisterParty 0.21r
-- Request: party_name, party_kind, roles [{scope_id, role_key, valid_from?, valid_to?}] (1..32), plus optional alias, contact_ref,
-- attribute_values (all three HELD). Result: party_id, role_ids.
CREATE FUNCTION api.register_party(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (party_id uuid, role_ids uuid[], command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; e jsonb; sc uuid; s0 uuid; at timestamptz;
        vf timestamptz; vt timestamptz; s bigint; rids uuid[] := '{}'; rid uuid;
        pid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 1. structural
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('party_name','party_kind','roles','alias','contact_ref','attribute_values'))
          AND jsonb_typeof(q->'party_name') = 'string' AND char_length(btrim(q->>'party_name')) BETWEEN 1 AND 200 AND q->>'party_name' = btrim(q->>'party_name')
          AND jsonb_typeof(q->'party_kind') = 'string' AND (q->>'party_kind') COLLATE "C" ~ '^[A-Z][A-Z_]{0,63}$'
          AND jsonb_typeof(q->'roles') = 'array' AND jsonb_array_length(q->'roles') BETWEEN 1 AND 32;
    IF ok THEN
        FOR e IN SELECT x FROM jsonb_array_elements(q->'roles') x LOOP
            ok := ok AND jsonb_typeof(e) = 'object'
                  AND NOT EXISTS (SELECT FROM jsonb_object_keys(e) k WHERE k NOT IN ('scope_id','role_key','valid_from','valid_to'))
                  AND jsonb_typeof(e->'scope_id') = 'string' AND (e->>'scope_id') COLLATE "C" ~ uu
                  AND jsonb_typeof(e->'role_key') = 'string' AND (e->>'role_key') COLLATE "C" ~ '^[a-z][a-z0-9_]{0,63}$'
                  AND (NOT e ? 'valid_from' OR jsonb_typeof(e->'valid_from') = 'string')
                  AND (NOT e ? 'valid_to' OR jsonb_typeof(e->'valid_to') = 'string');
            EXIT WHEN NOT ok;
            BEGIN
                vf := (e->>'valid_from')::timestamptz; vt := (e->>'valid_to')::timestamptz;
                ok := (vf IS NULL OR isfinite(vf)) AND (vt IS NULL OR isfinite(vt)) AND (vt IS NULL OR vt > coalesce(vf, clock_timestamp()));
            EXCEPTION WHEN OTHERS THEN ok := false; END;
            EXIT WHEN NOT ok;
        END LOOP;
        ok := ok AND (SELECT count(DISTINCT (x->>'scope_id', x->>'role_key')) FROM jsonb_array_elements(q->'roles') x) = jsonb_array_length(q->'roles');
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'party_request_invalid' USING ERRCODE='23514'; END IF;
    -- 2. holds, before authority and admission (nothing written; the key stays reusable)
    IF q ? 'attribute_values' AND jsonb_typeof(q->'attribute_values') <> 'null' THEN
        RAISE EXCEPTION 'HELD: PARTY_INITIAL_ATTRIBUTE_HELD: RegisterParty attribute_values (e21r branch, T/437); re-entry G 055 merged, published attribute versions exist and an independent review is done'
            USING ERRCODE='55000'; END IF;
    IF q ? 'contact_ref' AND jsonb_typeof(q->'contact_ref') <> 'null' THEN
        RAISE EXCEPTION 'HELD: PARTY_CONTACT_REF_HELD: RegisterParty contact_ref; re-entry as C/191 consent branch: MC04 Q-1 (AP04 consent pair), real party -> consent -> contact'
            USING ERRCODE='55000'; END IF;
    IF q ? 'alias' AND jsonb_typeof(q->'alias') <> 'null' THEN
        RAISE EXCEPTION 'HELD: PARTY_ALIAS_HELD: RegisterParty alias (T/239 identity crosswalk); re-entry MC04 Q-1 and B03 S5 crosswalk'
            USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','RegisterParty','tenant_id',p_tenant,'request',q));
    s0 := (q->'roles'->0->>'scope_id')::uuid;
    -- 3. authority at every role scope (distinct, in a fixed order), context, admission
    FOR sc IN SELECT DISTINCT (x->>'scope_id')::uuid FROM jsonb_array_elements(q->'roles') x ORDER BY 1 LOOP
        SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RegisterParty');
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterParty');
    -- 4. key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.party.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterParty',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>s0 THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT p.id, (SELECT array_agg(r.id ORDER BY r.created_at, r.id) FROM mdm.party_role r WHERE r.tenant_id=p_tenant AND r.command_receipt_id=prior.id),
            prior.id, (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='mdm.party' AND a.subject_id=p.id AND a.action_key='RegisterParty'),
            true
          FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 5. time: a role starts no earlier than the database clock minus the 038 tolerance
    at := clock_timestamp();
    IF EXISTS (SELECT FROM jsonb_array_elements(q->'roles') x WHERE x ? 'valid_from' AND (x->>'valid_from')::timestamptz < at - interval '5 seconds') THEN
        RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    -- 6. domain: T245, then T247
    res := jsonb_build_object('party_id', pid);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mdm.party',pid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterParty',p_idempotency_key,h,'RECORDED',w.actor_id,s0,'0.21r-held-integration-design-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO mdm.party (id,tenant_id,version,created_at,updated_at,party_code,name,party_kind,state,command_receipt_id)
      VALUES (pid,p_tenant,1,at,at,'P-'||replace(pid::text,'-',''),q->>'party_name',q->>'party_kind','ACTIVE',rcp);
    FOR e IN SELECT x FROM jsonb_array_elements(q->'roles') x LOOP
        rid := gen_random_uuid(); rids := rids || rid;
        INSERT INTO mdm.party_role (id,tenant_id,version,created_at,updated_at,party_id,scope_id,role_key,valid_from,valid_to,command_receipt_id)
          VALUES (rid,p_tenant,1,at,at,pid,(e->>'scope_id')::uuid,e->>'role_key',coalesce((e->>'valid_from')::timestamptz,at),(e->>'valid_to')::timestamptz,rcp);
    END LOOP;
    s := api._append_audit(p_tenant, s0, w.actor_id, occ, 'RegisterParty', 'mdm.party', pid, h);
    RETURN QUERY SELECT pid, rids, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 8. C/191 RegisterPartyContact 0.4
-- Request: party_id, contact_kind, contact_value, role_key, effective_from, plus optional consent_ref (HELD). Result: contact_id, ACTIVE,
-- consent_state NOT_ASSERTED (contact history only).
CREATE FUNCTION api.register_party_contact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (contact_id uuid, state text, consent_state text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        q jsonb := p_request; ok boolean; ef timestamptz; h char(64); w record; prior ops.command_receipt; root uuid; pt uuid; at timestamptz; s bigint;
        cid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 1. structural
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('party_id','contact_kind','contact_value','role_key','effective_from','consent_ref'))
          AND jsonb_typeof(q->'party_id') = 'string' AND (q->>'party_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'contact_kind') = 'string' AND (q->>'contact_kind') COLLATE "C" ~ '^[A-Z][A-Z_]{0,63}$'
          AND jsonb_typeof(q->'contact_value') = 'string' AND char_length(q->>'contact_value') BETWEEN 1 AND 320 AND q->>'contact_value' = btrim(q->>'contact_value')
          AND jsonb_typeof(q->'role_key') = 'string' AND (q->>'role_key') COLLATE "C" ~ '^[a-z][a-z0-9_]{0,63}$'
          AND jsonb_typeof(q->'effective_from') = 'string'
          AND (NOT q ? 'consent_ref' OR jsonb_typeof(q->'consent_ref') = 'null' OR (jsonb_typeof(q->'consent_ref') = 'string' AND (q->>'consent_ref') COLLATE "C" ~ uu));
    IF ok THEN BEGIN ef := (q->>'effective_from')::timestamptz; ok := isfinite(ef); EXCEPTION WHEN OTHERS THEN ok := false; END; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'party_contact_request_invalid' USING ERRCODE='23514'; END IF;
    -- 2. hold, before authority and admission
    IF q ? 'consent_ref' AND jsonb_typeof(q->'consent_ref') <> 'null' THEN
        RAISE EXCEPTION 'HELD: CONSENT_REF_HELD: RegisterPartyContact consent_ref; re-entry MC04 Q-1 (E-1 AP04 consent evidence pair; AP04 gate B; real party -> consent -> contact; C034 closed)'
            USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','RegisterPartyContact','tenant_id',p_tenant,'request',q - 'effective_from','effective_from',api._instant(ef)));
    -- 3. authority at the tenant root scope (D-24), context, admission
    SELECT r.id INTO root FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='TENANT'
       AND r.valid_from<=statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp()<r.valid_to);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'RegisterPartyContact');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterPartyContact');
    -- 4. key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.party_contact.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterPartyContact',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT k.id, k.state, CASE WHEN k.consent_ref IS NULL THEN 'NOT_ASSERTED' ELSE 'ASSERTED' END, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='mdm.party_contact' AND a.subject_id=k.id AND a.action_key='RegisterPartyContact'),
            true
          FROM mdm.party_contact k WHERE k.tenant_id=p_tenant AND k.occurrence_id=prior.occurrence_id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 5. time, then the party (shared lock), then the contact
    at := clock_timestamp();
    IF ef < at - interval '5 seconds' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    -- T245 is append-only (no update or delete path), so a present party stays present: a shared advisory lock on the party orders this
    -- contact behind any later party-level writer (merge / retire re-entry) without the UPDATE privilege a FOR SHARE row lock needs
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.party:'||p_tenant::text||':'||(q->>'party_id'), 0));
    SELECT p.id INTO pt FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.id=(q->>'party_id')::uuid;
    IF pt IS NULL THEN RAISE EXCEPTION 'party_unknown' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.party_contact:'||p_tenant::text||':'||pt::text||':'||(q->>'contact_kind')||':'||(q->>'role_key'), 0));
    IF EXISTS (SELECT FROM mdm.party_contact k WHERE k.tenant_id=p_tenant AND k.party_id=pt AND k.contact_kind=q->>'contact_kind'
               AND k.role_key=q->>'role_key' AND k.contact_value=q->>'contact_value') THEN
        RAISE EXCEPTION 'party_contact_exists' USING ERRCODE='23505'; END IF;
    res := jsonb_build_object('contact_id', cid, 'state', 'ACTIVE', 'consent_state', 'NOT_ASSERTED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mdm.party_contact',cid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterPartyContact',p_idempotency_key,h,'RECORDED',w.actor_id,root,'0.4-semantic-audit-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO mdm.party_contact (id,tenant_id,occurrence_id,version,created_at,state,party_id,contact_kind,contact_value,role_key,consent_ref,effective_from)
      VALUES (cid,p_tenant,occ,1,at,'ACTIVE',pt,q->>'contact_kind',q->>'contact_value',q->>'role_key',NULL,ef);
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'RegisterPartyContact', 'mdm.party_contact', cid, h);
    RETURN QUERY SELECT cid, 'ACTIVE'::text, 'NOT_ASSERTED'::text, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 9. C/168 PublishMasterAttribute 0.4
-- Request: attribute_schema_id, subject_kind, scope_id, effective_from, review_id. Result: subject_ref (the attribute version), ACTIVE,
-- evidence_ids [], effect_refs [] (the receipt's).
CREATE FUNCTION api.publish_master_attribute(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, evidence_ids jsonb, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        q jsonb := p_request; ok boolean; ef timestamptz; sc uuid; h char(64); w record; prior ops.command_receipt; at timestamptz; s bigint;
        sch pol.attribute_schema; rv pol.review_decision; rq pol.action_request;
        vid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 1. structural
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT count(*) FROM jsonb_object_keys(q)) = 5
          AND NOT EXISTS (SELECT FROM jsonb_each(q) x WHERE x.key NOT IN ('attribute_schema_id','subject_kind','scope_id','effective_from','review_id')
                          OR jsonb_typeof(x.value) <> 'string')
          AND (q->>'attribute_schema_id') COLLATE "C" ~ uu AND (q->>'scope_id') COLLATE "C" ~ uu AND (q->>'review_id') COLLATE "C" ~ uu
          AND q->>'subject_kind' IN ('mdm.party','mdm.item_variant');
    IF ok THEN BEGIN ef := (q->>'effective_from')::timestamptz; ok := isfinite(ef); EXCEPTION WHEN OTHERS THEN ok := false; END; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'attribute_publication_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid;
    h := api._payload_hash(jsonb_build_object('action','PublishMasterAttribute','tenant_id',p_tenant,'request',q - 'effective_from','effective_from',api._instant(ef)));
    -- 2. authority at the publication scope, context, admission (OPTIONAL)
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'PublishMasterAttribute');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('PublishMasterAttribute');
    -- 3. key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.attribute_version.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'PublishMasterAttribute',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT v.id, v.state, '[]'::jsonb, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='mdm.attribute_version' AND a.subject_id=v.id AND a.action_key='PublishMasterAttribute'),
            true
          FROM mdm.attribute_version v WHERE v.tenant_id=p_tenant AND v.occurrence_id=prior.occurrence_id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 4. time
    at := clock_timestamp();
    IF ef < at - interval '5 seconds' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    -- 5. the G 055 schema: this tenant, this entity kind, its scope on the publication scope's chain, in force by effective_from
    SELECT * INTO sch FROM pol.attribute_schema a WHERE a.tenant_id=p_tenant AND a.id=(q->>'attribute_schema_id')::uuid;
    IF sch.id IS NULL THEN RAISE EXCEPTION 'attribute_schema_unknown' USING ERRCODE='23503'; END IF;
    IF sch.entity_kind <> q->>'subject_kind' THEN RAISE EXCEPTION 'attribute_subject_kind_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sch.scope_id) THEN
        RAISE EXCEPTION 'attribute_scope_outside_schema_scope' USING ERRCODE='23514'; END IF;
    IF sch.effective_from > ef THEN RAISE EXCEPTION 'attribute_schema_not_in_force' USING ERRCODE='23514'; END IF;
    -- 6. the 052 review (D-23): an APPROVE decision of a PublishMasterAttribute request for exactly this schema / subject kind / scope, by a
    --    reviewer who is not the publisher, bound to the request payload, used once
    SELECT * INTO rv FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.id=(q->>'review_id')::uuid;
    IF rv.id IS NULL THEN RAISE EXCEPTION 'review_decision_unknown' USING ERRCODE='23503'; END IF;
    SELECT * INTO rq FROM pol.action_request r WHERE r.tenant_id=p_tenant AND r.id=rv.request_id;
    IF rv.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_approving' USING ERRCODE='23514'; END IF;
    IF rq.action_key IS DISTINCT FROM 'PublishMasterAttribute' OR rq.scope_id IS DISTINCT FROM sc
       OR rq.payload->>'attribute_schema_id' IS DISTINCT FROM q->>'attribute_schema_id' OR rq.payload->>'subject_kind' IS DISTINCT FROM q->>'subject_kind'
       OR rv.request_payload_digest IS DISTINCT FROM rq.payload_hash THEN
        RAISE EXCEPTION 'review_request_mismatch' USING ERRCODE='23514'; END IF;
    IF rv.reviewer_id = w.actor_id THEN RAISE EXCEPTION 'review_by_publisher' USING ERRCODE='42501'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.attribute_version:'||p_tenant::text||':'||sch.id::text||':'||sc::text, 0));
    IF EXISTS (SELECT FROM mdm.attribute_version v WHERE v.tenant_id=p_tenant AND v.review_id=rv.id) THEN
        RAISE EXCEPTION 'review_already_used' USING ERRCODE='23505'; END IF;
    -- 7. the e21r changed branch: a second publication of one schema at one scope
    IF EXISTS (SELECT FROM mdm.attribute_version v WHERE v.tenant_id=p_tenant AND v.attribute_schema_id=sch.id AND v.scope_id=sc) THEN
        RAISE EXCEPTION 'HELD: ATTRIBUTE_CHANGE_HELD: PublishMasterAttribute changed branch (e21r); re-entry G 055 merged and C/11 live; an independent review for protected or sensitive profiles'
            USING ERRCODE='55000'; END IF;
    res := jsonb_build_object('subject_ref', vid, 'state', 'ACTIVE', 'evidence_ids', '[]'::jsonb);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mdm.attribute_version',vid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'PublishMasterAttribute',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.4-semantic-audit-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO mdm.attribute_version (id,tenant_id,occurrence_id,version,created_at,state,attribute_schema_id,subject_kind,scope_id,effective_from,review_id)
      VALUES (vid,p_tenant,occ,1,at,'ACTIVE',sch.id,q->>'subject_kind',sc,ef,rv.id);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'PublishMasterAttribute', 'mdm.attribute_version', vid, h);
    RETURN QUERY SELECT vid, 'ACTIVE'::text, '[]'::jsonb, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 10. registry (K-1, K-5)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RegisterParty','NONMONETARY','register_party','059','SUPPORTED',false),
    ('RegisterPartyContact','NONMONETARY','register_party_contact','059','SUPPORTED',false),
    ('PublishMasterAttribute','NONMONETARY','publish_master_attribute','059','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RegisterParty','MANDATORY','{register_party}','059','B03 S2: C/20 party master (bundle 3.3 MANDATORY candidate)'),
    ('RegisterPartyContact','MANDATORY','{register_party_contact}','059','B03 S2: C/191 party contact (bundle 3.14 MANDATORY candidate)'),
    ('PublishMasterAttribute','OPTIONAL','{publish_master_attribute}','059','B03 S2: C/168 attribute publication (bundle 3.10 OPTIONAL candidate)');

-- ---------------------------------------------------------------- 11. ownership and privileges
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='mdm' AND p.proname IN ('guard_b03_mdm_insert')) OR (n.nspname='com' AND p.proname IN ('guard_b03_consent_insert'))
                OR (n.nspname='api' AND p.proname IN ('register_party','register_party_contact','publish_master_attribute')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
        END IF;
    END LOOP;
END $$;
