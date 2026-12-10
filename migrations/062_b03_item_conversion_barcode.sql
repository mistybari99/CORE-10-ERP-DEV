-- B03 pre-build slice S3b (provisional number 062; branch b03/workspace; NOT admitted, delivered through b03/handoff/S3b).
-- Sources: Lead B03 design-only bundle §S3b, §3.1 (C/18), §3.2 (C/19), §3.11 (C/169), §3.12 (C/170), AP07-D1..D5; R02 table design T/241,
-- T/242, T/238, T/237, T/243; b03/DECISIONS.md D-09, D-11, D-29..D-32; MC04 Q-1, Q-2, Q-3.
--
-- What S3b builds:
--   * T/241 mdm.item (base unit -> T/248; item_code server-derived 'I-' + id hex; command_receipt_id, D-29), T/242 mdm.item_variant (no
--     producer: the CP0023 private variant contract is NOT FOUND IN LOCAL SOURCE, C032; every insert HELD), T/238 mdm.conversion (AP07-D3:
--     numerator / denominator numeric(38,12) > 0, exact rational; NULL-normalized uniqueness; occurrence_id added for the receipt link),
--     T/237 mdm.barcode_alias (AP07-D4 scheme trio both-or-neither; unique active alias per scope / scheme / code), T/243
--     mdm.master_retirement (evidence_id NOT NULL; no producer: E-1). All FORCE RLS, append-only, producer-guarded, no client privilege.
--   * C/18 RegisterItem 0.4 (api.register_item): item identity with a base unit and NO tracking choice; the result reports tracking_state
--     UNKNOWN (D-09; tracking.dimension BLOCKED in G, OD-A1 safe default). HELD before authority: variant_attributes (VARIANT_BRANCH_HELD,
--     C032) and alias (ITEM_ALIAS_HELD, T/239, Q-1). MC04 C029 ruling (2026-12-08): base writer allowed; no tracking-dependent write (D-47).
--   * C/19 PublishConversion 0.4 (api.publish_conversion): factors as decimal strings (exact; no float), > 0, scale <= 12; a global rule only
--     within one dimension (an item-specific rule may cross dimensions); no self; no inverse of an existing rule, an item rule against a
--     global rule included, either way (review 062 S-2; one lock per unordered unit pair); prospective only (a new start later than the
--     latest for the same from / to / item-or-global, at most 366 days ahead: review 062 S-1, the tables are append-only and a far start
--     could never be corrected).
--   * C/169 RegisterBarcode parent 0.4 (api.register_barcode): HELD before authority: the selected scheme branch (scheme_definition_id /
--     scheme_digest / issuer_namespace; DENY_NO_BUILD, Q-2, OD-A5 safe default NONE) and the pack branch (package_unit_id; C032).
--   * C/170 RetireMasterIdentity (api.retire_master_identity): K-1 HELD; validated, then 55000 RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED before
--     authority (E-1, Q-1). T/243 refuses every insert, the owner's included.
--   * Registry: K-1 RegisterItem, PublishConversion, RegisterBarcode SUPPORTED, RetireMasterIdentity HELD (062); K-5 MANDATORY x3.
-- Lead integration (lessons of 058-061, tests I-11..I-14):
--   * item_variant and master_retirement carry CHECK (false) (<table>_unadmitted) and no INSERT grant or policy: no row, also with triggers
--     bypassed. Every foreign key is led by an index. Per-table producer guard messages carry a KEY and a re-entry.
--   * The guard trigger function has no EXECUTE grant; mdm._tenant_root (invoker) is executable by c10_definer only; the four api
--     functions are definer-owned with a pinned search_path and executable by c10_app_writer only.
--   * The writers refuse a non-READ COMMITTED caller (C1E03) first, then bind the subject; a tenant that is not ACTIVE is refused 55000
--     before authority; effective_from is strict ISO-8601 with an explicit offset (hashed as the instant, api._instant); absent and
--     JSON-null optional keys hash as one request (jsonb_strip_nulls).
--   * Units are visible only under the live synthetic marker (061), so an item or conversion can be built only in an armed (synthetic)
--     database; with the marker dead the unit lookup (RLS-visible, not the RLS-blind FK) refuses 23503 unit_unknown. Items persist after
--     the marker dies (no marker column on mdm.item; disclosed, synthetic databases only until MC04 Q-2).
--   * RegisterBarcode with a variant_id is HELD 55000 BARCODE_VARIANT_BRANCH_HELD before authority (C032; review 062 S-3), so the variant
--     branch cannot go live without a change to this writer. Conversion factors hash as numeric(38,12) (review 062 N-1).
--   * api.retire_master_identity is a K-1 HELD stub: validated, then HELD; it reads and writes nothing, so it needs neither the
--     isolation check nor the tenant check. The base barcode scheme is the plain (unselected-scheme) branch (D-31); a qualified
--     scheme is HELD BARCODE_SCHEME_BRANCH_HELD.
-- Replaces no function created before 062 (K-3 slice S3b).

DO $$ BEGIN
    IF to_regclass('mdm.unit') IS NULL OR to_regclass('ops.evidence_artifact') IS NULL OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL
       OR to_regprocedure('sas.resource_admission(text)') IS NULL OR to_regprocedure('api._payload_hash(jsonb)') IS NULL
       OR to_regprocedure('api._instant(timestamptz)') IS NULL OR to_regprocedure('pol.require_read_committed()') IS NULL
       OR to_regprocedure('api._aud_context(uuid)') IS NULL OR to_regprocedure('aud.rls_tenant()') IS NULL
       OR to_regprocedure('iam.reject_identity_retarget()') IS NULL OR to_regprocedure('api._require_bound_subject(text)') IS NULL
       OR NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid::regprocedure::text LIKE 'api._append_audit(%') OR to_regclass('sas.action_work_class') IS NULL
       OR to_regclass('iam.grantable_action') IS NULL THEN
        RAISE EXCEPTION '062 requires 009, 011, 036, 038, 046, 048, 049, 051, 054 and 061' USING ERRCODE='55000'; END IF;
    IF to_regclass('mdm.item') IS NOT NULL THEN RAISE EXCEPTION '062 expects no mdm.item before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. T/241 mdm.item
CREATE TABLE mdm.item (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    item_code text NOT NULL CHECK (item_code COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200 AND name = btrim(name)),
    kind text NOT NULL CHECK (kind COLLATE "C" ~ '^[A-Z][A-Z_]{0,63}$'),
    base_uom_id uuid NOT NULL,
    state text NOT NULL CHECK (state = 'ACTIVE'),
    command_receipt_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, item_code),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, base_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX item_base_uom ON mdm.item(tenant_id, base_uom_id);

-- ---------------------------------------------------------------- 2. T/242 mdm.item_variant (no producer in B03)
CREATE TABLE mdm.item_variant (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    item_id uuid NOT NULL,
    variant_code text NOT NULL CHECK (variant_code COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    attributes jsonb NOT NULL CHECK (jsonb_typeof(attributes) = 'object'),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, item_id, id),
    UNIQUE (tenant_id, item_id, variant_code),
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    -- VARIANT_BRANCH_HELD, physical (review 062 lessons, as 060 party_contact_unadmitted): no row while C032 stands
    CONSTRAINT item_variant_unadmitted CHECK (false)
);

-- ---------------------------------------------------------------- 3. T/238 mdm.conversion (AP07-D3)
CREATE TABLE mdm.conversion (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    from_uom_id uuid NOT NULL,
    to_uom_id uuid NOT NULL,
    item_id uuid,
    numerator numeric(38,12) NOT NULL CHECK (numerator > 0),
    denominator numeric(38,12) NOT NULL CHECK (denominator > 0),
    rounding text NOT NULL CHECK (rounding COLLATE "C" ~ '^[A-Z][A-Z_]{0,63}$'),
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    occurrence_id uuid,
    CHECK (from_uom_id <> to_uom_id),
    UNIQUE (tenant_id, id),
    UNIQUE NULLS NOT DISTINCT (tenant_id, from_uom_id, to_uom_id, item_id, effective_from),
    FOREIGN KEY (tenant_id, from_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, to_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX conversion_from ON mdm.conversion(tenant_id, from_uom_id);
CREATE INDEX conversion_to ON mdm.conversion(tenant_id, to_uom_id);
CREATE INDEX conversion_item ON mdm.conversion(tenant_id, item_id);
CREATE INDEX conversion_occurrence ON mdm.conversion(tenant_id, occurrence_id) WHERE occurrence_id IS NOT NULL;

-- ---------------------------------------------------------------- 4. T/237 mdm.barcode_alias (AP07-D4)
CREATE TABLE mdm.barcode_alias (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    state text NOT NULL CHECK (state = 'ACTIVE'),
    item_id uuid NOT NULL,
    variant_id uuid,
    code text NOT NULL CHECK (code COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    scheme text NOT NULL CHECK (scheme COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_]{0,63}$'),
    scope_id uuid NOT NULL,
    scheme_definition_id uuid,
    scheme_digest char(64) CHECK (scheme_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    issuer_namespace text CHECK (issuer_namespace COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    CONSTRAINT barcode_scheme_trio_both_or_neither CHECK (num_nonnulls(scheme_definition_id, scheme_digest, issuer_namespace) IN (0, 3)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, scheme, code),
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id, variant_id) REFERENCES mdm.item_variant(tenant_id, item_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX barcode_alias_occurrence ON mdm.barcode_alias(tenant_id, occurrence_id) WHERE occurrence_id IS NOT NULL;
CREATE INDEX barcode_alias_item ON mdm.barcode_alias(tenant_id, item_id);
CREATE INDEX barcode_alias_variant ON mdm.barcode_alias(tenant_id, item_id, variant_id) WHERE variant_id IS NOT NULL;

-- ---------------------------------------------------------------- 5. T/243 mdm.master_retirement (no producer in B03; E-1)
CREATE TABLE mdm.master_retirement (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    subject_ref uuid NOT NULL,
    subject_kind text NOT NULL CHECK (subject_kind COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    successor_ref uuid,
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 2000),
    evidence_id uuid NOT NULL,
    subject_ref_kind text NOT NULL CHECK (subject_ref_kind IN ('org.business','org.site','mdm.item','mdm.party','hr.worker','ast.asset','ops.occurrence',
        'ops.evidence_artifact','pol.policy_version','pro.profile_version','int.adapter_version')),
    successor_ref_kind text CHECK (successor_ref_kind IN ('mdm.item','mdm.item_variant','mdm.party')),
    CHECK ((successor_ref IS NULL) = (successor_ref_kind IS NULL)),
    CHECK (successor_ref IS DISTINCT FROM subject_ref),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    -- RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED, physical: no row while E-1 / Q-1 stand
    CONSTRAINT master_retirement_unadmitted CHECK (false)
);
CREATE INDEX master_retirement_occurrence ON mdm.master_retirement(tenant_id, occurrence_id) WHERE occurrence_id IS NOT NULL;
CREATE INDEX master_retirement_evidence ON mdm.master_retirement(tenant_id, evidence_id);

-- ---------------------------------------------------------------- 6. producer guards, history, RLS, privileges
CREATE FUNCTION mdm.guard_b03_item_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF TG_TABLE_NAME = 'item_variant' THEN
        RAISE EXCEPTION 'HELD: VARIANT_BRANCH_HELD: mdm.item_variant has no producer in B03 (CP0023 private variant contract not found in local source); re-entry C032 closed: CP0021/CP0023 reuse proof or a reviewed AP07 delta'
            USING ERRCODE='55000'; END IF;
    IF TG_TABLE_NAME = 'master_retirement' THEN
        RAISE EXCEPTION 'HELD: RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED: mdm.master_retirement has no producer in B03 (evidence_id NOT NULL, no admitted retirement evidence pair); re-entry MC04 19:53 Q-1 S3b (HELD): native MDM owner, exact subject-kind resolver, same-tenant typed FK, same-kind successor, reviewed crosswalk and the admitted pair delta, only for a proven subject type'
            USING ERRCODE='55000'; END IF;
    IF current_user <> 'c10_definer' AND TG_TABLE_NAME = 'item' THEN
        RAISE EXCEPTION 'HELD: ITEM_PRODUCER_ONLY: mdm.item is produced only by its B03 S3b writer api.register_item (C/18 RegisterItem 0.4); re-entry another producer only with its own K-1 row, K-3 owner and independent review'
            USING ERRCODE='55000'; END IF;
    IF current_user <> 'c10_definer' AND TG_TABLE_NAME = 'conversion' THEN
        RAISE EXCEPTION 'HELD: CONVERSION_PRODUCER_ONLY: mdm.conversion is produced only by its B03 S3b writer api.publish_conversion (C/19 PublishConversion 0.4, AP07-D3); re-entry another producer only with its own K-1 row, K-3 owner and independent review'
            USING ERRCODE='55000'; END IF;
    IF current_user <> 'c10_definer' AND TG_TABLE_NAME = 'barcode_alias' THEN
        RAISE EXCEPTION 'HELD: BARCODE_PRODUCER_ONLY: mdm.barcode_alias is produced only by its B03 S3b writer api.register_barcode (C/169 RegisterBarcode parent 0.4); re-entry another producer only with its own K-1 row, K-3 owner and independent review'
            USING ERRCODE='55000'; END IF;
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: B03_S3B_PRODUCER_ONLY: mdm.% has no producer outside its B03 S3b writer; re-entry an admitted producer with its own K-1 row', TG_TABLE_NAME
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['mdm.item','mdm.item_variant','mdm.conversion','mdm.barcode_alias','mdm.master_retirement'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b03_item_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION mdm.guard_b03_item_insert()', t);
        EXECUTE format('CREATE TRIGGER preserve_b03_item_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())', t);
        IF t IN ('mdm.item','mdm.conversion','mdm.barcode_alias') THEN
            EXECUTE format('GRANT INSERT ON %s TO c10_definer', t);
            EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant())', t);
        END IF;
    END LOOP;
END $$;

-- the tenant root scope (current), for tenant-level master data (items, conversions; D-24, D-29)
CREATE FUNCTION mdm._tenant_root(p_tenant uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT r.id FROM iam.scope_registry r WHERE r.tenant_id = p_tenant AND r.scope_kind = 'TENANT'
       AND r.valid_from <= statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp() < r.valid_to)
$$;

-- ---------------------------------------------------------------- 7. C/18 RegisterItem 0.4
-- Request: item_name, item_kind, base_uom_id, plus optional alias and variant_attributes (both HELD). Result: item_id, variant_id (NULL),
-- tracking_state UNKNOWN.
CREATE FUNCTION api.register_item(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (item_id uuid, variant_id uuid, tracking_state text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; root uuid; un uuid; at timestamptz; s bigint;
        iid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('item_name','item_kind','base_uom_id','alias','variant_attributes'))
          AND jsonb_typeof(q->'item_name') = 'string' AND char_length(btrim(q->>'item_name')) BETWEEN 1 AND 200 AND q->>'item_name' = btrim(q->>'item_name')
          AND jsonb_typeof(q->'item_kind') = 'string' AND (q->>'item_kind') COLLATE "C" ~ '^[A-Z][A-Z_]{0,63}$'
          AND jsonb_typeof(q->'base_uom_id') = 'string' AND (q->>'base_uom_id') COLLATE "C" ~ uu;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'item_request_invalid' USING ERRCODE='23514'; END IF;
    IF q ? 'variant_attributes' AND jsonb_typeof(q->'variant_attributes') <> 'null' THEN
        RAISE EXCEPTION 'HELD: VARIANT_BRANCH_HELD: RegisterItem variant_attributes (variant/pack branch, C032); re-entry C032 closed: CP0021/CP0023 reuse proof or a reviewed AP07 delta'
            USING ERRCODE='55000'; END IF;
    IF q ? 'alias' AND jsonb_typeof(q->'alias') <> 'null' THEN
        RAISE EXCEPTION 'HELD: ITEM_ALIAS_HELD: RegisterItem alias (T/239 identity crosswalk); re-entry B03 S5 crosswalk (MC04 19:53 Q-1 accepted no alias evidence pair)' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    -- absent and JSON-null optional keys are one request (review 060 N-a)
    h := api._payload_hash(jsonb_build_object('action','RegisterItem','tenant_id',p_tenant,'request',jsonb_strip_nulls(q)));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'RegisterItem');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterItem');
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.item.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterItem',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT i.id, NULL::uuid, 'UNKNOWN'::text, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='mdm.item' AND a.subject_id=i.id AND a.action_key='RegisterItem'), true
          FROM mdm.item i WHERE i.tenant_id=p_tenant AND i.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- the base unit: this tenant's, visible (S3a: only under the live synthetic marker until Q-2)
    SELECT u.id INTO un FROM mdm.unit u WHERE u.tenant_id=p_tenant AND u.id=(q->>'base_uom_id')::uuid;
    IF un IS NULL THEN RAISE EXCEPTION 'unit_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    res := jsonb_build_object('item_id', iid, 'variant_id', NULL, 'tracking_state', 'UNKNOWN');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mdm.item',iid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterItem',p_idempotency_key,h,'RECORDED',w.actor_id,root,'0.4-semantic-audit-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO mdm.item (id,tenant_id,version,created_at,updated_at,item_code,name,kind,base_uom_id,state,command_receipt_id)
      VALUES (iid,p_tenant,1,at,at,'I-'||replace(iid::text,'-',''),q->>'item_name',q->>'item_kind',un,'ACTIVE',rcp);
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'RegisterItem', 'mdm.item', iid, h);
    RETURN QUERY SELECT iid, NULL::uuid, 'UNKNOWN'::text, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 8. C/19 PublishConversion 0.4 (AP07-D3)
-- Request: from_uom_id, to_uom_id, numerator, denominator (decimal strings), rounding, effective_from, plus optional item_id.
-- Result: conversion_id, ACTIVE.
CREATE FUNCTION api.publish_conversion(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (conversion_id uuid, state text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; dec text := '^[0-9]{1,26}([.][0-9]{1,12})?$';
        q jsonb := p_request; ok boolean; ef timestamptz; num numeric; den numeric; fu uuid; tu uuid; it uuid; fd text; td text; latest timestamptz;
        h char(64); w record; prior ops.command_receipt; root uuid; at timestamptz; s bigint;
        cid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('from_uom_id','to_uom_id','numerator','denominator','rounding','effective_from','item_id'))
          AND jsonb_typeof(q->'from_uom_id') = 'string' AND (q->>'from_uom_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'to_uom_id') = 'string' AND (q->>'to_uom_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'numerator') = 'string' AND (q->>'numerator') COLLATE "C" ~ dec
          AND jsonb_typeof(q->'denominator') = 'string' AND (q->>'denominator') COLLATE "C" ~ dec
          AND jsonb_typeof(q->'rounding') = 'string' AND (q->>'rounding') COLLATE "C" ~ '^[A-Z][A-Z_]{0,63}$'
          AND jsonb_typeof(q->'effective_from') = 'string'
          AND (q->>'effective_from') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
          AND (NOT q ? 'item_id' OR jsonb_typeof(q->'item_id') = 'null' OR (jsonb_typeof(q->'item_id') = 'string' AND (q->>'item_id') COLLATE "C" ~ uu))
          AND q->>'from_uom_id' <> q->>'to_uom_id';
    IF ok THEN
        BEGIN ef := (q->>'effective_from')::timestamptz; num := (q->>'numerator')::numeric; den := (q->>'denominator')::numeric;
              ok := isfinite(ef) AND num > 0 AND den > 0;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'conversion_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    fu := (q->>'from_uom_id')::uuid; tu := (q->>'to_uom_id')::uuid; it := nullif(q->>'item_id','')::uuid;
    h := api._payload_hash(jsonb_build_object('action','PublishConversion','tenant_id',p_tenant,
            'request',(((q - 'effective_from') - 'item_id') - 'numerator') - 'denominator',
            'item_id',it,'effective_from',api._instant(ef),'numerator',num::numeric(38,12)::text,'denominator',den::numeric(38,12)::text));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'PublishConversion');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('PublishConversion');
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.conversion.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'PublishConversion',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT v.id, 'ACTIVE'::text, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='mdm.conversion' AND a.subject_id=v.id AND a.action_key='PublishConversion'), true
          FROM mdm.conversion v WHERE v.tenant_id=p_tenant AND v.occurrence_id=prior.occurrence_id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    IF ef < at - interval '5 seconds' OR ef > at + interval '366 days' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    SELECT u.dimension INTO fd FROM mdm.unit u WHERE u.tenant_id=p_tenant AND u.id=fu;
    SELECT u.dimension INTO td FROM mdm.unit u WHERE u.tenant_id=p_tenant AND u.id=tu;
    IF fd IS NULL OR td IS NULL THEN RAISE EXCEPTION 'unit_unknown' USING ERRCODE='23503'; END IF;
    IF it IS NOT NULL AND NOT EXISTS (SELECT FROM mdm.item i WHERE i.tenant_id=p_tenant AND i.id=it) THEN
        RAISE EXCEPTION 'item_unknown' USING ERRCODE='23503'; END IF;
    -- certified dimension: a global rule converts within one dimension; an item-specific physical rule may cross dimensions
    IF it IS NULL AND fd <> td THEN RAISE EXCEPTION 'conversion_dimension_mismatch' USING ERRCODE='23514'; END IF;
    -- one lock per unordered unit pair (item and global alike): a rule and any inverse of it serialize
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.conversion:'||p_tenant::text||':'||least(fu,tu)::text||':'||greatest(fu,tu)::text, 0));
    -- no inverse: the same item or global, an item rule against a global rule, and a global rule against any item rule
    IF EXISTS (SELECT FROM mdm.conversion v WHERE v.tenant_id=p_tenant AND v.from_uom_id=tu AND v.to_uom_id=fu
               AND (v.item_id IS NOT DISTINCT FROM it OR v.item_id IS NULL OR it IS NULL)) THEN
        RAISE EXCEPTION 'conversion_inverse_exists' USING ERRCODE='23514'; END IF;
    SELECT max(v.effective_from) INTO latest FROM mdm.conversion v
     WHERE v.tenant_id=p_tenant AND v.from_uom_id=fu AND v.to_uom_id=tu AND v.item_id IS NOT DISTINCT FROM it;
    IF latest = ef THEN RAISE EXCEPTION 'conversion_exists' USING ERRCODE='23505'; END IF;
    IF latest > ef THEN RAISE EXCEPTION 'conversion_not_later' USING ERRCODE='23514'; END IF;
    res := jsonb_build_object('conversion_id', cid, 'state', 'ACTIVE');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mdm.conversion',cid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'PublishConversion',p_idempotency_key,h,'RECORDED',w.actor_id,root,'0.4-semantic-audit-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,item_id,numerator,denominator,rounding,effective_from,occurrence_id)
      VALUES (cid,p_tenant,1,at,at,fu,tu,it,num,den,q->>'rounding',ef,occ);
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'PublishConversion', 'mdm.conversion', cid, h);
    RETURN QUERY SELECT cid, 'ACTIVE'::text, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 9. C/169 RegisterBarcode parent 0.4
-- Request: item_id, code, scheme, scope_id, plus optional variant_id. HELD keys: scheme_definition_id, scheme_digest, issuer_namespace
-- (selected 0.2-d07 branch) and package_unit_id (pack branch). Result: barcode_id, ACTIVE.
CREATE FUNCTION api.register_barcode(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (barcode_id uuid, state text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        q jsonb := p_request; ok boolean; sc uuid; it uuid; vr uuid; h char(64); w record; prior ops.command_receipt; at timestamptz; s bigint;
        bid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('item_id','variant_id','code','scheme','scope_id',
                          'scheme_definition_id','scheme_digest','issuer_namespace','package_unit_id'))
          AND jsonb_typeof(q->'item_id') = 'string' AND (q->>'item_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'scope_id') = 'string' AND (q->>'scope_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'code') = 'string' AND (q->>'code') COLLATE "C" ~ kp
          AND jsonb_typeof(q->'scheme') = 'string' AND (q->>'scheme') COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_]{0,63}$'
          AND (NOT q ? 'variant_id' OR jsonb_typeof(q->'variant_id') = 'null' OR (jsonb_typeof(q->'variant_id') = 'string' AND (q->>'variant_id') COLLATE "C" ~ uu));
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'barcode_request_invalid' USING ERRCODE='23514'; END IF;
    IF (q ? 'scheme_definition_id' AND jsonb_typeof(q->'scheme_definition_id') <> 'null') OR (q ? 'scheme_digest' AND jsonb_typeof(q->'scheme_digest') <> 'null')
       OR (q ? 'issuer_namespace' AND jsonb_typeof(q->'issuer_namespace') <> 'null') THEN
        RAISE EXCEPTION 'HELD: BARCODE_SCHEME_BRANCH_HELD: RegisterBarcode selected 0.2-d07 qualified scheme branch (DENY_NO_BUILD; OD-A5 safe default NONE); re-entry MC04 19:53 Q-2 (TRADE_SCAN_SCHEME, schema 0.1-cp0024-r2-design-trade_scan_scheme, AP07-D2: certified handler, consumer, proof and admission; DENY_NO_BUILD until then)'
            USING ERRCODE='55000'; END IF;
    IF q ? 'package_unit_id' AND jsonb_typeof(q->'package_unit_id') <> 'null' THEN
        RAISE EXCEPTION 'HELD: BARCODE_PACK_BRANCH_HELD: RegisterBarcode pack branch (C032); re-entry the CP0021 UNIT_PACK reuse proof' USING ERRCODE='55000'; END IF;
    IF q ? 'variant_id' AND jsonb_typeof(q->'variant_id') <> 'null' THEN
        RAISE EXCEPTION 'HELD: BARCODE_VARIANT_BRANCH_HELD: RegisterBarcode variant_id (variant branch, C032: mdm.item_variant has no producer in B03); re-entry C032 closed: CP0021/CP0023 reuse proof or a reviewed AP07 delta'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    sc := (q->>'scope_id')::uuid; it := (q->>'item_id')::uuid; vr := nullif(q->>'variant_id','')::uuid;
    h := api._payload_hash(jsonb_build_object('action','RegisterBarcode','tenant_id',p_tenant,'request',jsonb_strip_nulls(q) - 'variant_id','variant_id',vr));
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RegisterBarcode');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterBarcode');
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.barcode_alias.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterBarcode',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT b.id, b.state, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='mdm.barcode_alias' AND a.subject_id=b.id AND a.action_key='RegisterBarcode'), true
          FROM mdm.barcode_alias b WHERE b.tenant_id=p_tenant AND b.occurrence_id=prior.occurrence_id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF NOT EXISTS (SELECT FROM mdm.item i WHERE i.tenant_id=p_tenant AND i.id=it) THEN RAISE EXCEPTION 'item_unknown' USING ERRCODE='23503'; END IF;
    -- one active alias per (scope, scheme, code): a collision is explicit, never a silent merge
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.barcode_alias:'||p_tenant::text||':'||sc::text||':'||(q->>'scheme')||':'||(q->>'code'), 0));
    IF EXISTS (SELECT FROM mdm.barcode_alias b WHERE b.tenant_id=p_tenant AND b.scope_id=sc AND b.scheme=q->>'scheme' AND b.code=q->>'code') THEN
        RAISE EXCEPTION 'barcode_collision' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    res := jsonb_build_object('barcode_id', bid, 'state', 'ACTIVE');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mdm.barcode_alias',bid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterBarcode',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.4-semantic-audit-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO mdm.barcode_alias (id,tenant_id,occurrence_id,version,created_at,state,item_id,variant_id,code,scheme,scope_id)
      VALUES (bid,p_tenant,occ,1,at,'ACTIVE',it,vr,q->>'code',q->>'scheme',sc);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterBarcode', 'mdm.barcode_alias', bid, h);
    RETURN QUERY SELECT bid, 'ACTIVE'::text, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 10. C/170 RetireMasterIdentity (K-1 HELD; E-1)
-- Request: subject_ref, subject_kind, reason, evidence_id, plus optional successor_ref.
CREATE FUNCTION api.retire_master_identity(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (retirement_id uuid, state text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('subject_ref','subject_kind','reason','evidence_id','successor_ref'))
          AND (q->>'subject_ref') COLLATE "C" ~ uu AND (q->>'evidence_id') COLLATE "C" ~ uu
          AND q->>'subject_kind' IN ('org.business','org.site','mdm.item','mdm.party','hr.worker','ast.asset','ops.occurrence','ops.evidence_artifact',
                                     'pol.policy_version','pro.profile_version','int.adapter_version')
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(btrim(q->>'reason')) BETWEEN 1 AND 2000
          AND (NOT q ? 'successor_ref' OR jsonb_typeof(q->'successor_ref') = 'null' OR ((q->>'successor_ref') COLLATE "C" ~ uu AND q->>'successor_ref' <> q->>'subject_ref'));
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'retirement_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED: RetireMasterIdentity % (evidence_id NOT NULL; no admitted retirement evidence pair); re-entry MC04 19:53 Q-1 S3b (HELD): native MDM owner, exact subject-kind resolver, same-tenant typed FK, same-kind successor, reviewed crosswalk and the admitted pair delta, only for a proven subject type; then the T/239 crosswalk-reviewed guard (S5)',
        q->>'subject_kind' USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 11. registry (K-1, K-5)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RegisterItem','NONMONETARY','register_item','062','SUPPORTED',false),
    ('PublishConversion','NONMONETARY','publish_conversion','062','SUPPORTED',false),
    ('RegisterBarcode','NONMONETARY','register_barcode','062','SUPPORTED',false),
    ('RetireMasterIdentity','NONMONETARY','retire_master_identity','062','HELD',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RegisterItem','MANDATORY','{register_item}','062','B03 S3b: C/18 item identity (bundle 3.1 MANDATORY candidate); C029 ruled: no tracking-dependent write until TR-01..TR-08'),
    ('PublishConversion','MANDATORY','{publish_conversion}','062','B03 S3b: C/19 unit conversion (bundle 3.2 MANDATORY candidate)'),
    ('RegisterBarcode','MANDATORY','{register_barcode}','062','B03 S3b: C/169 parent 0.4 barcode alias (bundle 3.11 MANDATORY candidate)');

-- ---------------------------------------------------------------- 12. ownership and privileges
-- the trigger function runs through its trigger and needs no EXECUTE grant (as 058-061); the invoker helper is called only by the definer
REVOKE ALL ON FUNCTION mdm.guard_b03_item_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION mdm._tenant_root(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mdm._tenant_root(uuid) TO c10_definer;
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('register_item','publish_conversion','register_barcode','retire_master_identity') AND p.prosecdef LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
    END LOOP;
END $$;
