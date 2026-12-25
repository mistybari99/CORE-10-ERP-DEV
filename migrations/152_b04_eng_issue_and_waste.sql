-- 152 (139 of C10-ENGINE; PROVISIONAL file number; the final number is set on issue #113 at the train; card E5 #173, second part, lane L1, C10-ENGINE): goods leave the stock.
-- C-206 IssueStock r1 (used up at the site) and C-033 RecordDisposition r1 (waste).
-- Sources: Center K-152 (1)-(5), (8) (ruled 2026-12-25);
-- K-149 (1) (account roles); BP_Commands / BP_Command_Fields C-206, C-033; 088 / 089 (tables and stubs); 116 / 118 (stock engine); 123 (reversal);
-- 124 (roles); 134 (approval lookup); 136 (the receipt, the pattern); 138 (the sheet); H-20.3, H-21.2 (a), H-21.5.
--
-- C-206: goods leave one place of one site because they are used there. For every line, in ONE transaction, one stock movement at the pool's moving
--   average with its journal, Dr COST_OF_GOODS / Cr the account the pool stands on, on the site's business and the site. Nobody types a value.
-- C-033: goods of one item at one place are thrown away. One movement, Dr STOCK_WASTE / Cr the account the pool stands on.
--
-- What 139 opens, and only that:
--   * inv.stock_issue loses its CHECK (false); purpose kind 'org.site' joins the six of 089; sheet_no (the number on the sheet) is added.
--   * inv.disposition, new, append-only: what was thrown away, why, on which sheet and by which approval (no 088 table holds kind and reason).
--   * api.issue_stock and api.record_disposition (signatures, owner, ACL and search_path unchanged). Contracts c206.issue-stock.synthetic.r1 and
--     c33.record-disposition.synthetic.r1; K-1 HELD -> SUPPORTED through iam._promote_grantable_action; K-5 MANDATORY.
--   * C-210 may reverse both (api._reversible_stock_sources). A reversed issue or waste brings the goods back at the value they left with.
--   * private helpers: api._stock_sheet_place, api._stock_base_quantity, api._lock_stock_pools, api._stock_pool_basis, api._approved_ceiling,
--     api._issue_stock_request, api._disposition_request, api._disposition_plan.
--
-- IssueStock request: location_id, purpose_ref, lines[1..1000] of {line_key, item_id, qty, uom_id}, actual_at, evidence_id (an ISSUE sheet of 138).
--   lot_id, serial_ids, source_line_id and a place of its own on a line are HELD by name when given.
-- RecordDisposition request: item_id, uom_id, location_id, qty, disposition_kind, reason, evidence_ids (exactly one, a WASTE sheet). item_id and
--   uom_id stand in for the Master's lot_id, which is HELD until lots exist (E7); so is a second evidence id.
-- Result of both: result_id (the row), command_receipt_id, audit_seq, replayed. The receipt's projection names movements, journals and value.
--
-- Rules:
--   * PURPOSE of an issue: the site the goods leave. Any other purpose is HELD, whether it exists or not (no existence oracle).
--   * AUTHORITY: IssueStock at the SITE the sheet was registered at; an unknown sheet and a sheet of a site without a grant answer the same (42501).
--     RecordDisposition at the tenant root, where the approval route (056) lives.
--   * SHEET: of the right kind, of the site of the place, used once; the same number of one kind at one site again only when nothing entered
--     under it stands any more.
--   * SECOND PERSON: none for an issue; always for waste. The approval names exactly these goods, quantity, place, kind, reason and sheet, and its
--     amount is a ceiling: the value of the moment is posted, and above the ceiling the waste is HELD.
--   * DAY: an issue is dated actual_at, never in the future; a waste is dated when it is posted (the request has no date).
--   * QUANTITY: exact in the unit's decimals and in the base unit, never rounded. Never more than is at that place, never below zero (engine).
--   * ACCOUNT AND METHOD of the stock side are those the pool stands on, so a later change of the INVENTORY role or of the method in force does
--     not lock goods in. The other side comes from 124 on that day; unassigned = HELD.
--   * POLICY VERSION on the journals: the approval policy in force for the action at the tenant root. Where the tenant never adopted one it is the default
--     route (131, K-158 (1)): of the approval for a waste, only named for an issue, which needs no second person (K-152 (4)). HELD when a setting was adopted and ended.
-- A refusal of the engine names the line in DETAIL.
-- Lock order: request key, sheet number, account roles (shared), item profiles (shared), pools, each sorted (as 136).
-- Order of checks: READ COMMITTED, bound subject, shape (23514), live marker (55000), tenant ACTIVE, authority, resource admission, replay (another
--   actor or payload 23505), plan, approval, writes.
-- Not here: issues for an order, a work order or a project (their own cards); reservations; a waste limit without a second person (a setting, K-152 (4)).
-- K-3: replaces api.issue_stock (089), api.record_disposition (088) and api._reversible_stock_sources (136), each checked by hash first.
-- Renumbering: the file name and the '152' in the last section. Tests: tests/b04-eng-issue-postgres.mjs (receipt key b04_ei_postgres).

DO $check$ BEGIN
    IF to_regprocedure('ops.stock_sheet_violation(bytea)') IS NULL OR to_regprocedure('api._unit_to_base(uuid,uuid,uuid,uuid,timestamptz,timestamptz)') IS NULL
       OR to_regprocedure('api._account_role_at(uuid,uuid,uuid,text,timestamptz)') IS NULL OR to_regprocedure('api._stock_pool_site(uuid,uuid,uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION '139 requires 118, 124, 136 and 138' USING ERRCODE='55000'; END IF;
    IF to_regclass('inv.disposition') IS NOT NULL OR to_regprocedure('api._stock_pool_basis(uuid,uuid,uuid,uuid,uuid)') IS NOT NULL
       OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'inv.stock_issue'::regclass AND conname = 'stock_issue_unadmitted')
       OR (SELECT count(*) FROM iam.grantable_action g WHERE g.state='HELD' AND (g.action_key, g.handler, g.handler_migration) IN (('IssueStock','issue_stock','071'),('RecordDisposition','record_disposition','070'))) <> 2 THEN
        RAISE EXCEPTION '139 expects IssueStock and RecordDisposition HELD and none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.issue_stock(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '78e35b387da8cb147c57867f2c5badd62ab564d4510290dd812c127fbfdcbc1c'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.record_disposition(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '0c00ccff77de583ce5224774c224703ef524c88949a3dfba8a15dc8e2151e01b'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._reversible_stock_sources()'::regprocedure)
        IS DISTINCT FROM '16fa839ffd42df0ab1a28d9f98697f649883d7cf083f388b6c6b796b1648ca5a' THEN
        RAISE EXCEPTION '139 base differs from the reviewed body of api.issue_stock, api.record_disposition or api._reversible_stock_sources' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE FUNCTION inv.guard_stock_document_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: %.% is produced only by its B04 % writer (D-30)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_ARGV[0] USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION inv.guard_stock_document_insert() FROM PUBLIC;

ALTER TABLE inv.stock_issue DROP CONSTRAINT stock_issue_unadmitted;
ALTER TABLE inv.stock_issue DROP CONSTRAINT stock_issue_purpose_ref_kind_check;
ALTER TABLE inv.stock_issue ADD CONSTRAINT stock_issue_purpose_ref_kind_check
    CHECK (purpose_ref_kind IN ('pur.purchase_request', 'com.customer_order', 'mfg.work_order', 'job.project', 'job.service_job', 'tre.budget_envelope', 'org.site'));
ALTER TABLE inv.stock_issue ADD CONSTRAINT stock_issue_issued CHECK (state = 'ISSUED');
ALTER TABLE inv.stock_issue ADD COLUMN sheet_no text NOT NULL CONSTRAINT stock_issue_sheet_no_check CHECK (sheet_no COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$');
CREATE UNIQUE INDEX stock_issue_one_sheet ON inv.stock_issue (tenant_id, evidence_id);
DROP INDEX inv.stock_issue_evidence_id_idx;
CREATE INDEX stock_issue_sheet_no ON inv.stock_issue (tenant_id, sheet_no);

CREATE TABLE inv.disposition (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid NOT NULL,
    version bigint NOT NULL CONSTRAINT disposition_version_check CHECK (version >= 0),
    created_at timestamptz NOT NULL CONSTRAINT disposition_created_at_check CHECK (isfinite(created_at)),
    state text NOT NULL CONSTRAINT disposition_state_check CHECK (state = 'POSTED'),
    location_id uuid NOT NULL,
    item_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CONSTRAINT disposition_qty_check CHECK (qty > 0),
    uom_id uuid NOT NULL,
    base_qty numeric(38,12) NOT NULL CONSTRAINT disposition_base_qty_check CHECK (base_qty > 0),
    disposition_kind text NOT NULL CONSTRAINT disposition_kind_check CHECK (disposition_kind IN ('DAMAGED','EXPIRED','SPOILED')),
    reason text NOT NULL CONSTRAINT disposition_reason_check CHECK (char_length(reason) BETWEEN 1 AND 4000),
    evidence_id uuid NOT NULL,
    sheet_no text NOT NULL CONSTRAINT disposition_sheet_no_check CHECK (sheet_no COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    approval_request_id uuid NOT NULL,
    CONSTRAINT disposition_key UNIQUE (tenant_id, id),
    CONSTRAINT disposition_one_sheet UNIQUE (tenant_id, evidence_id),
    CONSTRAINT disposition_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT disposition_location_id_fkey FOREIGN KEY (tenant_id, location_id) REFERENCES org.location(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT disposition_item_id_fkey FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT disposition_uom_id_fkey FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT disposition_evidence_id_fkey FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT disposition_approval_request_id_fkey FOREIGN KEY (tenant_id, approval_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX disposition_occurrence_id_idx ON inv.disposition (tenant_id, occurrence_id);
CREATE INDEX disposition_location_id_idx ON inv.disposition (tenant_id, location_id);
CREATE INDEX disposition_item_id_idx ON inv.disposition (tenant_id, item_id);
CREATE INDEX disposition_uom_id_idx ON inv.disposition (tenant_id, uom_id);
CREATE INDEX disposition_approval_request_id_idx ON inv.disposition (tenant_id, approval_request_id);
CREATE INDEX disposition_sheet_no ON inv.disposition (tenant_id, sheet_no);
CREATE TRIGGER preserve_b04_disposition_history BEFORE UPDATE OR DELETE OR TRUNCATE ON inv.disposition FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE inv.disposition ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON inv.disposition FROM PUBLIC;
GRANT SELECT ON inv.disposition TO c10_definer;
DROP POLICY c10_definer_select ON inv.stock_issue;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['inv.stock_issue','inv.disposition'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b04_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION inv.guard_stock_document_insert(%L)', t, CASE t WHEN 'inv.stock_issue' THEN 'S5' ELSE 'S4' END);
        EXECUTE format('GRANT INSERT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 2. what every stock document needs (private; they write nothing)
-- the sheet and its place: {scope_id, site_id, business_id, entity_id, currency, sheet_no}. The caller has asked for authority already.
CREATE FUNCTION api._stock_sheet_place(p_tenant uuid, p_sheet uuid, p_kind text, p_location uuid, p_act timestamptz, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE sc uuid; doc jsonb; si record; ent uuid; cur text;
BEGIN
    SELECT p.scope_id, convert_from(a.object_bytes, 'UTF8')::jsonb INTO sc, doc FROM ops.artifact_provenance p
      JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = p_sheet AND p.kind = 'STOCK_SHEET';
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_sheet_unknown' USING ERRCODE='23503'; END IF;
    IF doc->>'sheet_kind' <> p_kind THEN RAISE EXCEPTION 'stock_sheet_of_another_kind' USING ERRCODE='23514'; END IF;
    SELECT s.id, s.business_id INTO si FROM iam.scope_registry r JOIN org.site s ON s.tenant_id = r.tenant_id AND s.id = r.site_id
     WHERE r.tenant_id = p_tenant AND r.id = sc AND r.scope_kind = 'SITE';
    IF si.id IS NULL OR org.site_state(p_tenant, si.id, p_act) IS DISTINCT FROM 'ACTIVE' OR org.site_state(p_tenant, si.id, p_at) IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'stock_site_not_active' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM org.location lo WHERE lo.tenant_id = p_tenant AND lo.id = p_location AND lo.site_id = si.id AND lo.state = 'ACTIVE' AND lo.effective_from <= p_act) THEN
        RAISE EXCEPTION 'stock_location_unknown' USING ERRCODE='23503'; END IF;
    SELECT e.id, e.base_currency INTO ent, cur FROM org.business_entity be JOIN org.legal_entity e ON e.tenant_id = be.tenant_id AND e.id = be.entity_id
     WHERE be.tenant_id = p_tenant AND be.business_id = si.business_id AND be.association_period @> p_act;
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_business_not_of_entity' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('scope_id', sc, 'site_id', si.id, 'business_id', si.business_id, 'entity_id', ent, 'currency', cur, 'sheet_no', doc->>'sheet_no');
END $$;

-- a quantity in the item's base unit, exact or refused: {base_uom_id, base_qty}
CREATE FUNCTION api._stock_base_quantity(p_tenant uuid, p_item uuid, p_uom uuid, p_qty numeric, p_act timestamptz, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE bu uuid; pr integer; cv record; x numeric; E12 constant numeric := 1000000000000;
BEGIN
    SELECT i.base_uom_id INTO bu FROM mdm.item i WHERE i.tenant_id = p_tenant AND i.id = p_item;
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_item_unknown' USING ERRCODE='23503'; END IF;
    SELECT u.precision INTO pr FROM mdm.unit u WHERE u.tenant_id = p_tenant AND u.id = p_uom;
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_unit_unknown' USING ERRCODE='23503'; END IF;
    IF scale(p_qty) > pr THEN RAISE EXCEPTION 'stock_qty_precision' USING ERRCODE='23514'; END IF;
    SELECT * INTO cv FROM api._unit_to_base(p_tenant, p_item, p_uom, bu, p_act, p_at);
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_conversion_missing' USING ERRCODE='23514'; END IF;
    x := p_qty * cv.num * E12;
    IF mod(x, cv.den) <> 0 OR div(x, cv.den) >= E12 * 100000000000000000000000000 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('base_uom_id', bu, 'base_qty', trim_scale(div(x, cv.den) * 0.000000000001)::text);
END $$;

-- the engine's own locks for a whole document, in one order: every profile (shared), then every pool
CREATE FUNCTION api._lock_stock_pools(p_tenant uuid, p_entity uuid, p_business uuid, p_site uuid, p_items uuid[]) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE i uuid;
BEGIN
    FOR i IN SELECT DISTINCT x FROM unnest(p_items) x ORDER BY x LOOP
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:' || p_tenant::text || ':' || p_business::text || ':' || i::text, 0));
    END LOOP;
    FOR i IN SELECT DISTINCT x FROM unnest(p_items) x ORDER BY x LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('inv.pool:' || p_tenant::text || ':' || p_entity::text || ':' || p_business::text || ':' || i::text
            || coalesce(':' || api._stock_pool_site(p_tenant, p_business, i, p_site)::text, ''), 0));
    END LOOP;
END $$;

-- what the pool stands on, read from its latest movement under the pool lock: the inventory account and the valuation method; no row when the item
-- never moved there
CREATE FUNCTION api._stock_pool_basis(p_tenant uuid, p_entity uuid, p_business uuid, p_item uuid, p_site uuid, OUT inventory_account_id uuid, OUT method_version_ref uuid)
RETURNS record
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE psite uuid := api._stock_pool_site(p_tenant, p_business, p_item, p_site); accts uuid[]; m record; j uuid;
BEGIN
    SELECT array_agg(a.id) INTO accts FROM inv.stock_account a
      JOIN org.location l ON l.tenant_id = p_tenant AND l.id = a.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
     WHERE a.tenant_id = p_tenant AND a.title_entity_id = p_entity AND a.item_id = p_item AND s.business_id = p_business AND (psite IS NULL OR s.id = psite);
    SELECT x.id, x.occurrence_id, x.movement_slot, x.inbound INTO m FROM (
        SELECT i.id, i.occurrence_id, i.movement_slot, i.created_at, true AS inbound FROM inv.movement i WHERE i.tenant_id = p_tenant AND i.to_account_id = ANY (accts)
        UNION ALL
        SELECT o.id, o.occurrence_id, o.movement_slot, o.created_at, false FROM inv.movement o WHERE o.tenant_id = p_tenant AND o.from_account_id = ANY (accts)) x
     ORDER BY x.created_at DESC LIMIT 1;
    IF NOT FOUND THEN RETURN; END IF;
    -- by key, one step at a time
    SELECT c.method_version_ref INTO method_version_ref FROM fin.cost_layer c WHERE c.tenant_id = p_tenant AND c.movement_id = m.id;
    SELECT x.id INTO j FROM fin.journal x WHERE x.tenant_id = p_tenant AND x.entity_id = p_entity AND x.occurrence_id = m.occurrence_id AND x.effect_kind = 'FIN_JOURNAL'
       AND x.effect_slot = 'inv.movement:' || m.movement_slot;
    SELECT x.account_id INTO inventory_account_id FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = j
       AND CASE WHEN m.inbound THEN x.debit_base ELSE x.credit_base END > 0 LIMIT 1;
END $$;

-- an approval of exactly this effect whose amount is a ceiling: the newest one valid now for this person, else the newest approved one
CREATE FUNCTION api._approved_ceiling(p_tenant uuid, p_scope uuid, p_action text, p_actor uuid, p_currency text, p_digest text, OUT request_id uuid, OUT ceiling text)
RETURNS record
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT r.id, r.payload->>'amount' FROM pol.action_request r
      LEFT JOIN LATERAL pol.approval_rule_in_force(p_tenant, p_scope, p_action, clock_timestamp()) s ON true
     WHERE r.tenant_id = p_tenant AND r.scope_id = p_scope AND r.action_key = p_action AND r.state = 'APPROVED' AND r.payload->>'effect_digest' = p_digest
     ORDER BY coalesce(pol.effect_approval_valid(p_tenant, p_scope, p_action, r.id, p_digest, r.payload->>'amount', p_currency, s.rule_id, p_actor,
                                                 (s.parameters->>'expiry_minutes')::integer, true, clock_timestamp()), false) DESC, r.created_at DESC, r.id LIMIT 1
$$;

-- ---------------------------------------------------------------- 3. the requests in one canonical form (no table read)
CREATE FUNCTION api._issue_stock_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; lines jsonb := '[]'::jsonb; held text[] := '{}'; k text; t timestamptz;
BEGIN
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('location_id','purpose_ref','lines','actual_at','evidence_id'))
          AND ops._s4_uuid(q->'location_id') AND ops._s4_uuid(q->'purpose_ref') AND ops._s4_uuid(q->'evidence_id') AND jsonb_typeof(q->'actual_at') = 'string'
          AND (q->>'actual_at') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
          AND jsonb_typeof(q->'lines') = 'array' AND jsonb_array_length(q->'lines') BETWEEN 1 AND 1000;
    IF ok THEN BEGIN t := (q->>'actual_at')::timestamptz; ok := isfinite(t); EXCEPTION WHEN others THEN ok := false; END; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'issue_stock_request_invalid' USING ERRCODE='23514'; END IF;
    FOR l IN SELECT x FROM jsonb_array_elements(q->'lines') WITH ORDINALITY z(x, o) ORDER BY o LOOP
        ok := jsonb_typeof(l) = 'object'
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('line_key','item_id','qty','uom_id','lot_id','serial_ids','source_line_id','location_id'))
              AND ops._s4_key(l->'line_key') AND ops._s4_uuid(l->'item_id') AND ops._s4_uuid(l->'uom_id')
              AND jsonb_typeof(l->'qty') = 'string' AND (l->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$';
        IF NOT coalesce(ok, false) OR (l->>'qty')::numeric = 0 THEN RAISE EXCEPTION 'issue_stock_request_invalid' USING ERRCODE='23514'; END IF;
        FOREACH k IN ARRAY ARRAY['lot_id','serial_ids','source_line_id','location_id'] LOOP
            IF l ? k AND jsonb_typeof(l->k) <> 'null' AND k <> ALL (held) THEN held := held || k; END IF;
        END LOOP;
        lines := lines || jsonb_build_array(jsonb_build_object('line_key', l->>'line_key', 'item_id', l->>'item_id', 'uom_id', l->>'uom_id', 'qty', trim_scale((l->>'qty')::numeric)::text));
    END LOOP;
    IF (SELECT count(DISTINCT x->>'line_key') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines) THEN
        RAISE EXCEPTION 'issue_stock_request_invalid' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('location_id', q->>'location_id', 'purpose_ref', q->>'purpose_ref', 'actual_at', api._instant(t), 'evidence_id', q->>'evidence_id',
                              'lines', lines, 'held', to_jsonb(held));
END $$;

CREATE FUNCTION api._disposition_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; held text[] := '{}'; lot boolean;
BEGIN
    lot := jsonb_typeof(q) = 'object' AND q ? 'lot_id' AND jsonb_typeof(q->'lot_id') <> 'null';
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('item_id','uom_id','lot_id','location_id','qty','disposition_kind','reason','evidence_ids'))
          AND (lot OR (ops._s4_uuid(q->'item_id') AND ops._s4_uuid(q->'uom_id'))) AND ops._s4_uuid(q->'location_id')
          AND jsonb_typeof(q->'qty') = 'string' AND (q->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$'
          AND jsonb_typeof(q->'disposition_kind') = 'string' AND q->>'disposition_kind' IN ('DAMAGED','EXPIRED','SPOILED')
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000 AND q->>'reason' ~ '[^[:space:]]'
          AND jsonb_typeof(q->'evidence_ids') = 'array' AND jsonb_array_length(q->'evidence_ids') BETWEEN 1 AND 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'evidence_ids') x WHERE NOT coalesce(ops._s4_uuid(x), false));
    IF NOT coalesce(ok, false) OR (q->>'qty')::numeric = 0 THEN RAISE EXCEPTION 'record_disposition_request_invalid' USING ERRCODE='23514'; END IF;
    IF lot THEN held := held || 'lot_id'::text; END IF;
    IF jsonb_array_length(q->'evidence_ids') > 1 THEN held := held || 'a second evidence_id'::text; END IF;
    RETURN jsonb_build_object('item_id', q->>'item_id', 'uom_id', q->>'uom_id', 'location_id', q->>'location_id', 'qty', trim_scale((q->>'qty')::numeric)::text,
        'disposition_kind', q->>'disposition_kind', 'reason', q->>'reason', 'evidence_id', q->'evidence_ids'->>0, 'held', to_jsonb(held));
END $$;

-- the waste as it would be posted at p_at, and the digest an approval is bound to (no value: the amount of the approval is the ceiling)
CREATE FUNCTION api._disposition_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; pl jsonb; b jsonb; content jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: DISPOSITION_MEMBER_HELD: RecordDisposition r1 does not carry %; re-entry the lot card (E7), or a rule for more than one sheet',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    pl := api._stock_sheet_place(p_tenant, (q->>'evidence_id')::uuid, 'WASTE', (q->>'location_id')::uuid, p_at, p_at);
    b := api._stock_base_quantity(p_tenant, (q->>'item_id')::uuid, (q->>'uom_id')::uuid, (q->>'qty')::numeric, p_at, p_at);
    content := (q - 'held') || b || jsonb_build_object('action', 'RecordDisposition', 'contract', 'c33.record-disposition.synthetic.r1', 'tenant_id', p_tenant,
                   'site_id', pl->>'site_id', 'currency', pl->>'currency');
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || pl || jsonb_build_object('effect_digest', api._payload_hash(content));
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace
              AND p.proname IN ('_stock_sheet_place','_stock_base_quantity','_lock_stock_pools','_stock_pool_basis','_approved_ceiling','_issue_stock_request','_disposition_request','_disposition_plan') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 4. C-206 IssueStock r1
CREATE OR REPLACE FUNCTION api.issue_stock(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; pl jsonb; act timestamptz; at timestamptz;
        eid uuid; loc uuid; ent uuid; biz uuid; sit uuid; cogs uuid; pv uuid; ln jsonb; b jsonb; bs record; out jsonb; lines jsonb := '[]'::jsonb; n int := 0;
        mids uuid[] := '{}'; jids uuid[] := '{}'; total numeric := 0; s bigint; res jsonb; st text; msg text; det text; hin text;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'issue_stock_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._issue_stock_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: IssueStock acts only inside a live synthetic isolation context (K-152); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'IssueStock', 'tenant_id', p_tenant, 'request', q));
    eid := (q->>'evidence_id')::uuid; loc := (q->>'location_id')::uuid;
    -- authority at the site the sheet was registered at; an unknown sheet is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    SELECT p.scope_id INTO sc FROM ops.artifact_provenance p WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'STOCK_SHEET';
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'IssueStock');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('IssueStock');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_issue.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'IssueStock', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'issue_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'inv.stock_issue'
               AND a.subject_id = (prior.result_projection->>'issue_id')::uuid AND a.action_key = 'IssueStock'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: ISSUE_MEMBER_HELD: IssueStock r1 does not carry %; re-entry the lot and serial card (E7), or the card of that source line',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    at := clock_timestamp();
    IF act > at THEN RAISE EXCEPTION 'issue_date_in_future' USING ERRCODE='23514'; END IF;
    pl := api._stock_sheet_place(p_tenant, eid, 'ISSUE', loc, act, at);
    ent := (pl->>'entity_id')::uuid; biz := (pl->>'business_id')::uuid; sit := (pl->>'site_id')::uuid;
    IF q->>'purpose_ref' <> pl->>'site_id' THEN
        RAISE EXCEPTION 'HELD: ISSUE_PURPOSE_HELD: r1 issues goods only for use at the site they leave (purpose_ref = that site); re-entry the card of the purpose' USING ERRCODE='55000'; END IF;
    -- one sheet, one issue; its number again only when nothing entered under it stands
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_sheet:' || p_tenant::text || ':' || sit::text || ':ISSUE:' || (pl->>'sheet_no'), 0));
    IF EXISTS (SELECT FROM inv.stock_issue x WHERE x.tenant_id = p_tenant AND x.evidence_id = eid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM inv.stock_issue x JOIN org.location l ON l.tenant_id = p_tenant AND l.id = x.location_id AND l.site_id = sit
                 JOIN inv.movement m ON m.tenant_id = p_tenant AND m.occurrence_id = x.occurrence_id
                WHERE x.tenant_id = p_tenant AND x.sheet_no = pl->>'sheet_no'
                  AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = m.id)) THEN
        RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    IF pol.default_route_applies(p_tenant, 'IssueStock') THEN SELECT d.id INTO pv FROM api._default_approval_route(p_tenant) d;   -- 131: no setting was ever adopted
    ELSE SELECT x.policy_version_id INTO pv FROM pol.effective_approval_settings(p_tenant, mdm._tenant_root(p_tenant), 'IssueStock', at) x; END IF;
    IF pv IS NULL THEN RAISE EXCEPTION 'HELD: ISSUE_POLICY_HELD: no approval policy is in force for IssueStock; re-entry its settings at the tenant root' USING ERRCODE='55000'; END IF;
    cogs := api._account_role_at(p_tenant, ent, biz, 'COST_OF_GOODS', act);
    PERFORM api._lock_stock_pools(p_tenant, ent, biz, sit, ARRAY(SELECT (x->>'item_id')::uuid FROM jsonb_array_elements(q->'lines') x));
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.stock_issue',rid::text,h,w.actor_id,act,at,'RECORDED');
    BEGIN
        FOR ln IN SELECT x FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := n + 1;
            b := api._stock_base_quantity(p_tenant, (ln->>'item_id')::uuid, (ln->>'uom_id')::uuid, (ln->>'qty')::numeric, act, at);
            SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, ent, biz, (ln->>'item_id')::uuid, sit);
            IF bs.inventory_account_id IS NULL THEN RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514'; END IF;   -- nothing ever came in
            PERFORM api._item_profile_at(p_tenant, biz, (ln->>'item_id')::uuid, at);   -- set aside since that day: refused by name; the engine asks for the day itself
            out := api._post_stock_movement(p_tenant, occ, 'inv.stock_issue:' || n, pv, act,
                     jsonb_build_object('direction', 'ISSUE', 'entity_id', ent, 'business_id', biz, 'location_id', loc, 'item_id', ln->>'item_id', 'qty', b->>'base_qty',
                        'uom_id', b->>'base_uom_id', 'inventory_account_id', bs.inventory_account_id, 'offset_account_id', cogs, 'method_version_ref', bs.method_version_ref), NULL);
            PERFORM api._aud_context(p_tenant);
            mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid; total := total + (out->>'value')::numeric;
            lines := lines || jsonb_build_array(ln || b || jsonb_build_object('line_no', n));
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text), HINT = coalesce(hin, '');
    END;
    INSERT INTO inv.stock_issue (id,tenant_id,occurrence_id,version,created_at,state,location_id,purpose_ref,lines,actual_at,evidence_id,purpose_ref_kind,sheet_no)
      VALUES (rid,p_tenant,occ,1,at,'ISSUED',loc,sit,lines,act,eid,'org.site',pl->>'sheet_no');
    res := jsonb_build_object('issue_id', rid, 'state', 'ISSUED', 'site_id', sit, 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids), 'total', trim_scale(total)::text,
             'currency', pl->>'currency', 'policy_version_id', pv);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'IssueStock',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c206.issue-stock.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'IssueStock', 'inv.stock_issue', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. C-033 RecordDisposition r1
CREATE OR REPLACE FUNCTION api.record_disposition(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); root uuid; w record; prior ops.command_receipt; plan jsonb; at timestamptz; ap record; e record;
        eid uuid; loc uuid; ent uuid; biz uuid; sit uuid; itm uuid; waste uuid; bs record; out jsonb; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_disposition_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._disposition_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordDisposition acts only inside a live synthetic isolation context (K-152); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordDisposition', 'tenant_id', p_tenant, 'request', q));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'RecordDisposition');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordDisposition');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.disposition.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordDisposition', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'disposition_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'inv.disposition'
               AND a.subject_id = (prior.result_projection->>'disposition_id')::uuid AND a.action_key = 'RecordDisposition'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    plan := api._disposition_plan(p_tenant, q, at);
    PERFORM api._aud_context(p_tenant);
    eid := (q->>'evidence_id')::uuid; loc := (q->>'location_id')::uuid; itm := (q->>'item_id')::uuid;
    ent := (plan->>'entity_id')::uuid; biz := (plan->>'business_id')::uuid; sit := (plan->>'site_id')::uuid;
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_sheet:' || p_tenant::text || ':' || sit::text || ':WASTE:' || (plan->>'sheet_no'), 0));
    IF EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id = p_tenant AND x.evidence_id = eid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM inv.disposition x JOIN org.location l ON l.tenant_id = p_tenant AND l.id = x.location_id AND l.site_id = sit
                 JOIN inv.movement m ON m.tenant_id = p_tenant AND m.occurrence_id = x.occurrence_id
                WHERE x.tenant_id = p_tenant AND x.sheet_no = plan->>'sheet_no'
                  AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = m.id)) THEN
        RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    -- another person's approval of exactly this waste
    SELECT * INTO ap FROM api._approved_ceiling(p_tenant, root, 'RecordDisposition', w.actor_id, plan->>'currency', plan->>'effect_digest');
    IF ap.request_id IS NULL THEN
        RAISE EXCEPTION 'HELD: DISPOSITION_APPROVAL_HELD: waste needs an approval of exactly these goods, place, kind and reason by another person (056 route); its amount is the highest value it covers'
            USING ERRCODE='55000'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordDisposition', ap.ceiling, plan->>'currency', plan->>'effect_digest', ap.request_id);
    PERFORM api._aud_context(p_tenant);
    waste := api._account_role_at(p_tenant, ent, biz, 'STOCK_WASTE', at);
    PERFORM api._lock_stock_pools(p_tenant, ent, biz, sit, ARRAY[itm]);
    SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, ent, biz, itm, sit);
    IF bs.inventory_account_id IS NULL THEN RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514'; END IF;   -- nothing ever came in
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.disposition',rid::text,h,w.actor_id,at,at,'RECORDED');
    out := api._post_stock_movement(p_tenant, occ, 'inv.disposition', e.policy_version_id, at,
             jsonb_build_object('direction', 'ISSUE', 'entity_id', ent, 'business_id', biz, 'location_id', loc, 'item_id', itm, 'qty', plan->>'base_qty', 'uom_id', plan->>'base_uom_id',
                'inventory_account_id', bs.inventory_account_id, 'offset_account_id', waste, 'method_version_ref', bs.method_version_ref), NULL);
    PERFORM api._aud_context(p_tenant);
    IF (out->>'value')::numeric > ap.ceiling::numeric THEN
        RAISE EXCEPTION 'HELD: DISPOSITION_ABOVE_APPROVAL_HELD: the goods are worth % now, more than the approved %; re-entry a new approval', out->>'value', ap.ceiling USING ERRCODE='55000'; END IF;
    INSERT INTO inv.disposition (id,tenant_id,occurrence_id,version,created_at,state,location_id,item_id,qty,uom_id,base_qty,disposition_kind,reason,evidence_id,sheet_no,approval_request_id)
      VALUES (rid,p_tenant,occ,1,at,'POSTED',loc,itm,(q->>'qty')::numeric,(q->>'uom_id')::uuid,(plan->>'base_qty')::numeric,q->>'disposition_kind',q->>'reason',eid,plan->>'sheet_no',ap.request_id);
    res := jsonb_build_object('disposition_id', rid, 'state', 'POSTED', 'site_id', sit, 'movement_ids', jsonb_build_array(out->>'movement_id'), 'journal_ids', jsonb_build_array(out->>'journal_id'),
             'value', out->>'value', 'currency', plan->>'currency', 'approved_ceiling', ap.ceiling, 'effect_digest', plan->>'effect_digest', 'policy_version_id', e.policy_version_id,
             'enforcement_id', e.enforcement_id, 'approval_request_id', ap.request_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordDisposition',p_idempotency_key,h,'RECORDED',w.actor_id,root,'c33.record-disposition.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'RecordDisposition', 'inv.disposition', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. both may be reversed (123: the card that wants it replaces this list)
CREATE OR REPLACE FUNCTION api._reversible_stock_sources() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$ SELECT ARRAY['mdm.opening_posting','pur.receipt_evidence','inv.stock_issue','inv.disposition'] $$;

-- ---------------------------------------------------------------- 7. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('IssueStock', 'issue_stock', '071', '152');
SELECT iam._promote_grantable_action('RecordDisposition', 'record_disposition', '070', '152');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('IssueStock','MANDATORY','{issue_stock}','152','B04 E5 C-206 IssueStock r1 (K-152): synthetic-only issue of goods used at a site, stock and journal in one transaction'),
    ('RecordDisposition','MANDATORY','{record_disposition}','152','B04 E5 C-033 RecordDisposition r1 (K-152): synthetic-only waste with another person''s approval, stock and journal in one transaction');
