-- 167 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): the expiry date of a lot corrected (C-319), and
-- waste and count differences of an item that is set aside.
-- Sources: Center K-171 (1) and (2) (ruled 2026-12-25), K-153, K-149 (3), H-20.3, H-21.2 (a), H-21.33 (3); 052 (the reviewed request), 115, 158, 166.
--
-- (1) C-319 CorrectLotExpiry (api.correct_lot_expiry). A date typed wrongly at the receipt made good goods unusable, or kept spoiled goods in use. One
--     command says what the date really is, ALWAYS with a second person, a reason and a paper. It moves no goods and no money.
--     * T inv.lot_expiry_correction, append-only: revisions per lot, each with the date before and after. inv.stock_lot and the receipt line keep the date
--       as it was typed, so every date a lot ever had stays readable (api.lot_expiry_dates).
--     * api._lot_expiry gives the date in force: the last correction, else the date of the receipt. The three functions that ask for a lot's date (which lot
--       leaves first, a further receipt of the lot, waste) ask here now; every later command must do the same. A correction says that the date was always
--       this one, so it also counts for an issue dated earlier that is written down after it. What was posted before it stays.
--     * REQUEST {lot_id, current_expiry_date, expiry_date, reason, evidence_ids [one stock sheet of kind LOT_DATE], review_id}. The dates are YYYY-MM-DD;
--       absent or null = no date. current_expiry_date is what the requester saw: when it is not the date in force any more, the command is refused.
--       "No date" is refused while a business keeps the item with a date that is a must. The paper is one of a site where the lot was.
--     * SECOND PERSON: the 052 route, as C-312. RequestAction with the same request at the tenant's scope, another person decides, the requester carries
--       out exactly that with review_id. In a workspace that never adopted an approval setting one independent
--       reviewer decides (K-179 (1), 164).
--     * Authority at the tenant's root, as RecordDisposition: a lot belongs to the whole company, not to one shop.
-- (2) K-171 (2). An item its business has set aside (SUSPENDED) can still leave as waste (C-033) and be corrected after a count (C-209): both already need
--     another person's approval. api._stock_profile_at decides it by the slot of the engine; every other movement of such an item stays refused.
-- Lock order: request key, lot code, the item's profile in every business that has one (exclusive, sorted). Issue, waste and receipt hold one of these, so
--     a correction and a command that reads the date never cross.
-- K-3: replaces ops.stock_sheet_schema and ops.stock_sheet_violation (158) by one more kind of sheet, and api._issue_lot_split, api._goods_receipt_plan,
--     api._disposition_plan and api._post_stock_movement (166); each checked by hash first, and only the lines about (1) and (2) differ.
-- Renumbering: the file name and the two '167' in the registry rows. Tests: tests/b04-eng-lot-date-postgres.mjs (receipt key b04_ld_postgres).

DO $check$ DECLARE f record; BEGIN
    IF to_regclass('inv.lot_expiry_correction') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action WHERE action_key = 'CorrectLotExpiry')
       OR EXISTS (SELECT FROM pg_proc WHERE proname IN ('_lot_expiry','_stock_profile_at','correct_lot_expiry','lot_expiry_dates')) THEN
        RAISE EXCEPTION '167 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    FOR f IN SELECT * FROM (VALUES
        ('ops.stock_sheet_schema()', 'ad97940d79e363cfbfb25b5c2c5e43a63b20c766b0b856e45ae40133ecc58b09'),
        ('ops.stock_sheet_violation(bytea)', '3cf74c2c9ae643ed0b8ba3b1fac10a2810a4ad68225957e90ecf8925a3b39c05'),
        ('api._issue_lot_split(uuid,uuid,uuid,uuid,uuid,numeric,uuid,timestamptz)', '90c777a944b2d65b4e101575e3f58d3f2df0e31b1f870d213907fbc6c7eec107'),
        ('api._goods_receipt_plan(uuid,jsonb,timestamptz)', '3372dd26e4d0f0aa966db80c8142c51593bb2e37cd0e580571474b0a62261753'),
        ('api._disposition_plan(uuid,jsonb,timestamptz)', 'ac3316a0fd760526356332c5e01bf4d7c31077dd5044ece49beb92c5a4664c0f'),
        ('api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)', '1c79827938a090b0c22214dcef2776c6ef6a2f56c1c6d15909727e723993f124')) v(sig, h) LOOP
        IF to_regprocedure(f.sig) IS NULL OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(f.sig)) IS DISTINCT FROM f.h THEN
            RAISE EXCEPTION '167 base differs from the reviewed body of %', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE TABLE inv.lot_expiry_correction (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    lot_id uuid NOT NULL,
    revision bigint NOT NULL CHECK (revision >= 1),
    previous_expiry_date date CHECK (isfinite(previous_expiry_date)),
    expiry_date date CHECK (isfinite(expiry_date)),                         -- NULL: the lot has no date
    reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
    evidence_id uuid NOT NULL,
    approval_request_id uuid NOT NULL,
    predecessor_id uuid,
    command_receipt_id uuid NOT NULL,
    CONSTRAINT lec_changes_the_date CHECK (expiry_date IS DISTINCT FROM previous_expiry_date),
    CONSTRAINT lec_revision_chain CHECK ((revision = 1) = (predecessor_id IS NULL)),
    CONSTRAINT lec_key UNIQUE (tenant_id, id),
    CONSTRAINT lec_one_revision UNIQUE (tenant_id, lot_id, revision),
    CONSTRAINT lec_one_paper UNIQUE (tenant_id, evidence_id),
    CONSTRAINT lec_one_approval UNIQUE (tenant_id, approval_request_id),
    CONSTRAINT lec_one_receipt UNIQUE (tenant_id, command_receipt_id),
    CONSTRAINT lec_lot_fkey FOREIGN KEY (tenant_id, lot_id) REFERENCES inv.stock_lot(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT lec_evidence_fkey FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT lec_approval_fkey FOREIGN KEY (tenant_id, approval_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT lec_predecessor_fkey FOREIGN KEY (tenant_id, predecessor_id) REFERENCES inv.lot_expiry_correction(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT lec_receipt_fkey FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX lec_predecessor ON inv.lot_expiry_correction (tenant_id, predecessor_id) WHERE predecessor_id IS NOT NULL;
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON inv.lot_expiry_correction FOR EACH ROW EXECUTE FUNCTION inv.guard_stock_document_insert('S4');
CREATE TRIGGER preserve_b04_lot_expiry_correction_history BEFORE UPDATE OR DELETE OR TRUNCATE ON inv.lot_expiry_correction FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE inv.lot_expiry_correction ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON inv.lot_expiry_correction FROM PUBLIC;
GRANT SELECT, INSERT ON inv.lot_expiry_correction TO c10_definer;
CREATE POLICY c10_definer_select ON inv.lot_expiry_correction FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_insert ON inv.lot_expiry_correction FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 2. one more kind of stock sheet: the paper that shows the date
CREATE OR REPLACE FUNCTION ops.stock_sheet_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','e5.stock-sheet.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY sheet of a stock issue, a waste, a count or a corrected lot date (Center K-152 (3))',
        'kind','STOCK_SHEET','subject_kind','STOCK_SHEET_INTENT','intent_kind','STOCK_SHEET','target_key','stock_sheet',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterStockSheetEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',65536,'content','UTF-8 JSON object {schema, label, sheet_no, sheet_kind}; sha256(bytes) = expected_content_hash = intent target_digest',
        'sheet_kinds',jsonb_build_array('ISSUE','WASTE','COUNT','LOT_DATE'),'one_artifact_per_intent',true,'synthetic_context_required',true)
$$;
CREATE OR REPLACE FUNCTION ops.stock_sheet_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 65536 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM ARRAY['label','schema','sheet_kind','sheet_no'] THEN RETURN 'members'; END IF;
    IF d->'schema' IS DISTINCT FROM to_jsonb('e5.stock-sheet.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    IF NOT coalesce(ops._s4_key(d->'sheet_no'), false) THEN RETURN 'sheet_no'; END IF;
    IF jsonb_typeof(d->'sheet_kind') IS DISTINCT FROM 'string' OR d->>'sheet_kind' NOT IN ('ISSUE','WASTE','COUNT','LOT_DATE') THEN RETURN 'sheet_kind'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 3. helpers (private; they write nothing)
-- the expiry date of a lot in force: the last correction, else the date of its receipt; NULL when it has none (or there is no such lot)
CREATE FUNCTION api._lot_expiry(p_tenant uuid, p_lot uuid) RETURNS date
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN c.id IS NULL THEN g.expiry_date ELSE c.expiry_date END
      FROM inv.stock_lot g
      LEFT JOIN LATERAL (SELECT x.id, x.expiry_date FROM inv.lot_expiry_correction x WHERE x.tenant_id = p_tenant AND x.lot_id = p_lot ORDER BY x.revision DESC LIMIT 1) c ON true
     WHERE g.tenant_id = p_tenant AND g.id = p_lot
$$;

-- how the business keeps an item on a day, for the engine: as api._item_profile_at, but an item set aside is given back where the movement may touch it
CREATE FUNCTION api._stock_profile_at(p_tenant uuid, p_business uuid, p_item uuid, p_at timestamptz, p_set_aside_too boolean) RETURNS mdm.business_item_profile
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE p mdm.business_item_profile;
BEGIN
    IF p_set_aside_too IS NOT TRUE THEN RETURN api._item_profile_at(p_tenant, p_business, p_item, p_at); END IF;
    SELECT x.* INTO p FROM mdm.business_item_profile x
     WHERE x.tenant_id = p_tenant AND x.business_id = p_business AND x.item_id = p_item AND x.effective_from <= p_at
     ORDER BY x.effective_from DESC, x.revision DESC LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_PROFILE_MISSING' USING ERRCODE='55000'; END IF;
    RETURN p;
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_lot_expiry','_stock_profile_at') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 4. the readers of the date (166)
CREATE OR REPLACE FUNCTION api._issue_lot_split(p_tenant uuid, p_entity uuid, p_business uuid, p_item uuid, p_location uuid, p_qty numeric, p_lot uuid, p_act timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE mode text; dayt date; exp date; r record; rest numeric := p_qty; take numeric; past numeric := 0; parts jsonb := '[]'::jsonb;
BEGIN
    SELECT z.tracking_mode INTO mode FROM api._stock_tracking(p_tenant, p_business, p_item) z;
    IF mode IS DISTINCT FROM 'LOT' THEN
        IF p_lot IS NOT NULL THEN RAISE EXCEPTION 'stock_lot_not_tracked' USING ERRCODE='23514'; END IF;
        RETURN jsonb_build_array(jsonb_build_object('qty', trim_scale(p_qty)::text));
    END IF;
    dayt := api._business_day(p_tenant, p_business, p_act);
    IF p_lot IS NOT NULL THEN
        SELECT api._lot_expiry(p_tenant, g.id) INTO exp FROM inv.stock_lot g WHERE g.tenant_id = p_tenant AND g.id = p_lot AND g.item_id = p_item;
        IF NOT FOUND THEN RAISE EXCEPTION 'stock_lot_unknown' USING ERRCODE='23503'; END IF;
        IF exp < dayt THEN RAISE EXCEPTION 'stock_lot_expired' USING ERRCODE='23514'; END IF;
    END IF;
    FOR r IN
        WITH a AS MATERIALIZED (
                SELECT s.id, s.lot_id, api._lot_expiry(p_tenant, g.id) AS expiry_date, g.created_at FROM inv.stock_account s JOIN inv.stock_lot g ON g.tenant_id = p_tenant AND g.id = s.lot_id
                 WHERE s.tenant_id = p_tenant AND s.location_id = p_location AND s.title_entity_id = p_entity AND s.external_owner_party_id IS NULL AND s.item_id = p_item
                   AND s.variant_id IS NULL AND s.status = 'AVAILABLE' AND s.custodian_ref_kind = 'org.location' AND s.custodian_ref = p_location),
             mv AS MATERIALIZED (
                SELECT a.id, i.occurred_at, i.qty FROM a JOIN inv.movement i ON i.tenant_id = p_tenant AND i.to_account_id = a.id
                UNION ALL
                SELECT a.id, o.occurred_at, -o.qty FROM a JOIN inv.movement o ON o.tenant_id = p_tenant AND o.from_account_id = a.id),
             bal AS (SELECT m.id, m.occurred_at, m.qty, sum(m.qty) OVER (PARTITION BY m.id ORDER BY m.occurred_at) AS held FROM mv m),
             lot AS (SELECT b.id, min(b.occurred_at) FILTER (WHERE b.qty > 0) AS first_in,
                            least(coalesce(sum(b.qty) FILTER (WHERE b.occurred_at <= p_act), 0), min(b.held) FILTER (WHERE b.occurred_at > p_act)) AS free
                       FROM bal b GROUP BY b.id)
        SELECT a.lot_id, a.expiry_date, lot.free FROM a JOIN lot ON lot.id = a.id WHERE lot.free > 0
         ORDER BY a.expiry_date NULLS LAST, lot.first_in, a.created_at, a.lot_id
    LOOP
        IF r.expiry_date < dayt THEN past := past + r.free; CONTINUE; END IF;
        IF p_lot IS NOT NULL AND (r.lot_id <> p_lot OR r.free < p_qty) THEN
            RAISE EXCEPTION 'HELD: FEFO_ORDER_HELD: the lot named is not the one that must leave first, or does not hold the whole line; re-entry the line without lot_id (the lots are then chosen by expiry date), or a rule for another order (K-153)'
                USING ERRCODE='55000'; END IF;
        take := least(rest, r.free);
        parts := parts || jsonb_build_array(jsonb_build_object('lot_id', r.lot_id, 'qty', trim_scale(take)::text));
        rest := rest - take;
        EXIT WHEN rest = 0;
    END LOOP;
    IF rest > 0 THEN
        IF past >= rest THEN RAISE EXCEPTION 'stock_only_expired_left' USING ERRCODE='23514'; END IF;
        IF (api._item_profile_at(p_tenant, p_business, p_item, p_act)).negative_stock_allowed THEN
            RAISE EXCEPTION 'HELD: NEGATIVE_STOCK_HELD: negative stock with its pending cost stays held even where the profile allows it (K-141 undecided)' USING ERRCODE='55000'; END IF;
        RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514';
    END IF;
    RETURN parts;
END $$;

CREATE OR REPLACE FUNCTION api._goods_receipt_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; pid uuid := (q->>'po_id')::uuid; eid uuid := (q->>'evidence_id')::uuid;
        act timestamptz; note jsonb; sc uuid; si record; o record; mrefs uuid[]; l jsonb; n int := 0; pl record; un record; cv record; pc record; pr record;
        base numeric; val numeric; x numeric; total numeric := 0; lines jsonb := '[]'::jsonb; over jsonb; inv_a uuid; grni_a uuid; accepted boolean;
        prog jsonb; content jsonb; tr record; dayt date; g record; seen jsonb := '{}'::jsonb; k text;
        E12 constant numeric := 1000000000000; U12 constant numeric := 0.000000000001; E8 constant numeric := 100000000; U8 constant numeric := 0.00000001;
BEGIN
    PERFORM api._aud_context(p_tenant);
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: RECEIPT_MEMBER_HELD: RecordReceiptEvidence r1 does not carry %; re-entry the serial card, the inspection card, or a rule for more than one note',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    IF act > p_at THEN RAISE EXCEPTION 'receipt_date_in_future' USING ERRCODE='23514'; END IF;
    -- the note: where it was registered, which order it names
    SELECT p.scope_id, convert_from(a.object_bytes, 'UTF8')::jsonb INTO sc, note FROM ops.artifact_provenance p
      JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'GOODS_RECEIPT_NOTE';
    IF NOT FOUND THEN RAISE EXCEPTION 'receipt_note_unknown' USING ERRCODE='23503'; END IF;
    -- 141: the document of a direct purchase names no order; it belongs to the one order that was written from it
    IF coalesce((note->>'po_id')::uuid, (SELECT d.id FROM pur.purchase_order d WHERE d.tenant_id = p_tenant AND d.direct_note_id = eid)) IS DISTINCT FROM pid THEN RAISE EXCEPTION 'receipt_note_names_another_order' USING ERRCODE='23514'; END IF;
    SELECT p.supplier_id, p.entity_id, p.currency, p.order_code, p.direct_note_id INTO o FROM pur.purchase_order p WHERE p.tenant_id = p_tenant AND p.id = pid;
    IF NOT FOUND THEN RAISE EXCEPTION 'receipt_po_unknown' USING ERRCODE='23503'; END IF;
    -- 141: such an order stands for one purchase that a second person approved; after a reversal the corrected purchase is a new one, and nothing more comes in here
    IF o.direct_note_id <> eid THEN RAISE EXCEPTION 'receipt_order_of_a_direct_purchase' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pur.receipt_evidence re WHERE re.tenant_id = p_tenant AND re.evidence_ref = eid) THEN
        RAISE EXCEPTION 'receipt_note_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (WITH same AS MATERIALIZED (
                   SELECT re.occurrence_id, 'pur.receipt_line:' || rl.line_no AS slot FROM pur.receipt_evidence re
                     JOIN ops.evidence_artifact a ON a.tenant_id = p_tenant AND a.id = re.evidence_ref
                     JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.parent_id = re.id AND rl.condition = 'ACCEPTED'
                    WHERE re.tenant_id = p_tenant AND re.po_id = pid AND convert_from(a.object_bytes, 'UTF8')::jsonb->>'note_no' = note->>'note_no')
               SELECT FROM same s JOIN inv.movement m ON m.tenant_id = p_tenant AND m.occurrence_id = s.occurrence_id AND m.movement_slot = s.slot
                WHERE NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = m.id)) THEN
        RAISE EXCEPTION 'receipt_note_no_already_recorded' USING ERRCODE='23505'; END IF;
    -- the site and its business, on the day and now
    SELECT s.id, s.business_id INTO si FROM iam.scope_registry r JOIN org.site s ON s.tenant_id = r.tenant_id AND s.id = r.site_id
     WHERE r.tenant_id = p_tenant AND r.id = sc AND r.scope_kind = 'SITE';
    IF si.id IS NULL OR org.site_state(p_tenant, si.id, act) IS DISTINCT FROM 'ACTIVE' OR org.site_state(p_tenant, si.id, p_at) IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'receipt_site_not_active' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id = p_tenant AND be.business_id = si.business_id AND be.entity_id = o.entity_id
                     AND be.association_period @> act) THEN
        RAISE EXCEPTION 'receipt_site_not_of_order_entity' USING ERRCODE='23514'; END IF;
    accepted := EXISTS (SELECT FROM jsonb_array_elements(q->'receipt_lines') z WHERE z->>'condition' = 'ACCEPTED');
    IF accepted THEN
        mrefs := pol.stock_valuation_method(p_tenant, act);   -- K-160 (2): only definitions of the stock valuation schema
        IF mrefs IS NULL THEN
            RAISE EXCEPTION 'HELD: RECEIPT_METHOD_HELD: no stock valuation method (family method_version_ref) is in force on the day of the receipt; re-entry a registered moving-average method definition for the tenant' USING ERRCODE='55000'; END IF;
        IF cardinality(mrefs) <> 1 THEN
            RAISE EXCEPTION 'HELD: RECEIPT_METHOD_AMBIGUOUS: more than one stock valuation method is in force on the day of the receipt and the command never picks; re-entry one method in force' USING ERRCODE='55000'; END IF;
        inv_a := api._account_role_at(p_tenant, o.entity_id, si.business_id, 'INVENTORY', act);
        grni_a := api._account_role_at(p_tenant, o.entity_id, si.business_id, 'GOODS_RECEIVED_NOT_INVOICED', act);
    END IF;
    -- what came in before is known by its stock movements; where they cannot be seen (written under another isolation context) the order cannot be judged
    IF EXISTS (SELECT FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.parent_id = re.id AND rl.condition = 'ACCEPTED'
                WHERE re.tenant_id = p_tenant AND re.po_id = pid
                  AND NOT EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.occurrence_id = re.occurrence_id AND m.movement_slot = 'pur.receipt_line:' || rl.line_no)) THEN
        RAISE EXCEPTION 'HELD: RECEIPT_LEDGER_HELD: an earlier receipt of this order has no stock movement that can be read here; re-entry the isolation context it was written in' USING ERRCODE='55000'; END IF;
    SELECT jsonb_object_agg(z.po_line_id, to_jsonb(z)) INTO prog FROM api._order_progress(p_tenant, pid) z;
    FOR l IN SELECT z FROM jsonb_array_elements(q->'receipt_lines') WITH ORDINALITY t(z, ord) ORDER BY ord LOOP
        n := n + 1;
        IF NOT prog ? (l->>'po_line_id') THEN RAISE EXCEPTION 'receipt_po_line_unknown' USING ERRCODE='23503', DETAIL=n::text; END IF;
        SELECT * INTO pl FROM jsonb_to_record(prog->(l->>'po_line_id')) AS z(item_id uuid, uom_id uuid, base_uom_id uuid, unit_price numeric, num numeric, den numeric);
        IF NOT EXISTS (SELECT FROM org.location lo WHERE lo.tenant_id = p_tenant AND lo.id = (l->>'location_id')::uuid AND lo.site_id = si.id
                         AND lo.state = 'ACTIVE' AND lo.effective_from <= act) THEN
            RAISE EXCEPTION 'receipt_location_unknown' USING ERRCODE='23503', DETAIL=n::text; END IF;
        SELECT u.id, u.precision INTO un FROM mdm.unit u WHERE u.tenant_id = p_tenant AND u.id = (l->>'uom_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'receipt_unit_unknown' USING ERRCODE='23503', DETAIL=n::text; END IF;
        IF scale((l->>'qty_received')::numeric) > un.precision THEN RAISE EXCEPTION 'receipt_qty_precision' USING ERRCODE='23514', DETAIL=n::text; END IF;
        SELECT * INTO cv FROM api._unit_to_base(p_tenant, pl.item_id, un.id, pl.base_uom_id, act, p_at);
        IF NOT FOUND THEN RAISE EXCEPTION 'receipt_unit_without_conversion' USING ERRCODE='23514', DETAIL=n::text; END IF;
        x := (l->>'qty_received')::numeric * cv.num * E12;
        IF mod(x, cv.den) <> 0 OR div(x, cv.den) >= E12 * 100000000000000000000000000 THEN
            RAISE EXCEPTION 'receipt_conversion_inexact' USING ERRCODE='23514', DETAIL=n::text; END IF;
        base := div(x, cv.den) * U12; val := NULL;
        -- 166: a lot only where the business keeps the item by lot; goods taken in need theirs
        SELECT * INTO tr FROM api._stock_tracking(p_tenant, si.business_id, pl.item_id);
        IF l ? 'lot_code' AND tr.tracking_mode IS DISTINCT FROM 'LOT' THEN RAISE EXCEPTION 'receipt_lot_not_tracked' USING ERRCODE='23514', DETAIL=n::text; END IF;
        IF l->>'condition' = 'ACCEPTED' THEN
            SELECT z.state, z.can_buy, z.can_stock INTO pr FROM mdm.business_item_profile z WHERE z.tenant_id = p_tenant AND z.business_id = si.business_id
               AND z.item_id = pl.item_id AND z.effective_from <= act ORDER BY z.effective_from DESC, z.revision DESC LIMIT 1;
            IF NOT FOUND OR pr.state <> 'ACTIVE' OR NOT pr.can_buy THEN RAISE EXCEPTION 'receipt_item_not_bought_here' USING ERRCODE='23514', DETAIL=n::text; END IF;
            PERFORM api._item_profile_at(p_tenant, si.business_id, pl.item_id, p_at);   -- set aside since that day: refused by name (ITEM_PROFILE_SUSPENDED)
            IF NOT pr.can_stock THEN
                RAISE EXCEPTION 'HELD: RECEIPT_NOT_STOCK_HELD: this business does not keep the item as stock; goods received as equipment or expense need their own rule; re-entry the asset receipt card'
                    USING ERRCODE='55000', DETAIL=n::text; END IF;
            IF tr.tracking_mode = 'LOT' THEN
                IF NOT l ? 'lot_code' THEN RAISE EXCEPTION 'receipt_lot_required' USING ERRCODE='23514', DETAIL=n::text; END IF;
                IF tr.expiry_required AND NOT l ? 'expiry_date' THEN RAISE EXCEPTION 'receipt_expiry_required' USING ERRCODE='23514', DETAIL=n::text; END IF;
                -- one lot code of an item, one expiry date: as known already (167: the corrected one), and within this receipt
                k := pl.item_id::text || ':' || (l->>'lot_code');
                SELECT api._lot_expiry(p_tenant, z.id) AS expiry_date INTO g FROM inv.stock_lot z WHERE z.tenant_id = p_tenant AND z.item_id = pl.item_id AND z.lot_code = l->>'lot_code';
                IF (FOUND AND g.expiry_date IS DISTINCT FROM (l->>'expiry_date')::date) OR (seen ? k AND seen->>k IS DISTINCT FROM l->>'expiry_date') THEN
                    RAISE EXCEPTION 'receipt_lot_other_expiry' USING ERRCODE='23514', DETAIL=n::text; END IF;
                seen := seen || jsonb_build_object(k, l->>'expiry_date');
                IF l ? 'expiry_date' THEN
                    dayt := coalesce(dayt, api._business_day(p_tenant, si.business_id, act));
                    IF (l->>'expiry_date')::date < dayt THEN RAISE EXCEPTION 'receipt_lot_expired' USING ERRCODE='23514', DETAIL=n::text; END IF;
                END IF;
            END IF;
            -- the order's price is per order unit; its factor is read as the received unit's (same day, same known rows), so equal units give quantity x price
            SELECT * INTO pc FROM api._unit_to_base(p_tenant, pl.item_id, pl.uom_id, pl.base_uom_id, act, p_at);
            IF NOT FOUND THEN RAISE EXCEPTION 'receipt_unit_without_conversion' USING ERRCODE='23514', DETAIL=n::text; END IF;
            -- the price was agreed for the order unit as it was on the day of the order (a line that had no factor then is above the order, see below)
            IF pc.num * pl.den <> pc.den * pl.num THEN
                RAISE EXCEPTION 'HELD: RECEIPT_ORDER_UNIT_HELD: the unit of the order holds another quantity on the day of the receipt than when the order was given, so its price no longer says what these goods cost; re-entry a new order in the present unit'
                    USING ERRCODE='55000', DETAIL=n::text; END IF;
            x := base * pl.unit_price * pc.den * E8;
            IF mod(x, pc.num) <> 0 THEN
                RAISE EXCEPTION 'HELD: RECEIPT_ROUNDING_HELD: the value of a received line is not exact at 8 places; re-entry the approved rounding rule and its account (K-141)'
                    USING ERRCODE='55000', DETAIL=n::text; END IF;
            val := div(x, pc.num) * U8; total := total + val;
        END IF;
        lines := lines || jsonb_build_array(l || jsonb_build_object('line_no', n, 'item_id', pl.item_id, 'base_uom_id', pl.base_uom_id, 'base_qty', trim_scale(base)::text,
                                                                    'value', trim_scale(val)::text));
    END LOOP;
    -- above the order: per order line, what stands plus what is accepted now, against what was ordered
    SELECT coalesce(jsonb_agg(jsonb_build_object('po_line_id', z.po_line_id, 'ordered', trim_scale(z.qty)::text, 'ordered_unit_id', z.uom_id, 'stands_base', trim_scale(z.stands)::text,
                                                 'now_base', trim_scale(w.now)::text) ORDER BY z.line_no), '[]'::jsonb) INTO over
      FROM (SELECT (t->>'po_line_id')::uuid AS po_line_id, sum((t->>'base_qty')::numeric) AS now FROM jsonb_array_elements(lines) t WHERE t->>'condition' = 'ACCEPTED' GROUP BY 1) w
      JOIN jsonb_each(prog) e ON e.key = w.po_line_id::text
      CROSS JOIN LATERAL jsonb_to_record(e.value) AS z(po_line_id uuid, line_no bigint, uom_id uuid, qty numeric, num numeric, den numeric, stands numeric)
     WHERE (z.stands + w.now) * z.den > z.qty * z.num OR z.num IS NULL;
    content := jsonb_build_object('action', 'RecordReceiptEvidence', 'contract', 'c25.record-receipt-evidence.synthetic.r1', 'tenant_id', p_tenant, 'po_id', pid,
        'evidence_id', eid, 'actual_at', q->>'actual_at', 'site_id', si.id, 'currency', o.currency, 'total', trim_scale(total)::text, 'lines', lines, 'above_order', over);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('scope_id', sc, 'business_id', si.business_id, 'entity_id', o.entity_id, 'order_code', o.order_code, 'note_no', note->>'note_no',
        'method_version_ref', mrefs[1], 'inventory_account_id', inv_a, 'offset_account_id', grni_a, 'effect_digest', api._payload_hash(content));
END $$;

CREATE OR REPLACE FUNCTION api._disposition_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; pl jsonb; b jsonb; content jsonb; itm uuid := (q->>'item_id')::uuid; uom uuid := (q->>'uom_id')::uuid; ex date; li uuid; lu uuid; mode text;
BEGIN
    PERFORM api._aud_context(p_tenant);
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: DISPOSITION_MEMBER_HELD: RecordDisposition r1 does not carry %; re-entry a rule for more than one sheet',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    pl := api._stock_sheet_place(p_tenant, (q->>'evidence_id')::uuid, 'WASTE', (q->>'location_id')::uuid, p_at, p_at);
    -- 166: a lot says which item it is (its base unit when none is named); an item kept by lot needs one, and only goods past their date are EXPIRED
    IF q ? 'lot_id' THEN
        SELECT z.item_id, i.base_uom_id INTO li, lu FROM inv.stock_lot z JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = z.item_id
         WHERE z.tenant_id = p_tenant AND z.id = (q->>'lot_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'stock_lot_unknown' USING ERRCODE='23503'; END IF;
        IF itm <> li THEN RAISE EXCEPTION 'stock_lot_of_another_item' USING ERRCODE='23514'; END IF;
        itm := li; uom := coalesce(uom, lu);
        -- 167: the date as it stands now; the profile lock (shared) keeps a correction of it (C-319) out until this command ends
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:' || p_tenant::text || ':' || (pl->>'business_id') || ':' || itm::text, 0));
        ex := api._lot_expiry(p_tenant, (q->>'lot_id')::uuid);
    END IF;
    SELECT z.tracking_mode INTO mode FROM api._stock_tracking(p_tenant, (pl->>'business_id')::uuid, itm) z;
    IF mode = 'LOT' AND NOT q ? 'lot_id' THEN RAISE EXCEPTION 'stock_lot_required' USING ERRCODE='23514'; END IF;
    IF mode IS DISTINCT FROM 'LOT' AND q ? 'lot_id' THEN RAISE EXCEPTION 'stock_lot_not_tracked' USING ERRCODE='23514'; END IF;
    IF q ? 'lot_id' AND q->>'disposition_kind' = 'EXPIRED' AND (ex IS NULL OR ex >= api._business_day(p_tenant, (pl->>'business_id')::uuid, p_at)) THEN
        RAISE EXCEPTION 'disposition_lot_not_expired' USING ERRCODE='23514'; END IF;
    b := api._stock_base_quantity(p_tenant, itm, uom, (q->>'qty')::numeric, p_at, p_at);
    content := (q - 'held') || b || jsonb_build_object('item_id', itm, 'uom_id', uom, 'action', 'RecordDisposition', 'contract', 'c33.record-disposition.synthetic.r1', 'tenant_id', p_tenant,
                   'site_id', pl->>'site_id', 'currency', pl->>'currency');
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || pl || jsonb_build_object('effect_digest', api._payload_hash(content));
END $$;

-- ---------------------------------------------------------------- 5. the engine: goods of an item set aside (K-171 (2))
CREATE OR REPLACE FUNCTION api._post_stock_movement(p_tenant uuid, p_occurrence uuid, p_slot text, p_policy_version uuid, p_occurred_at timestamptz,
                                         p_request jsonb, p_original_movement uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.e2_stock_engine', true);
        uuid_re constant text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
        mk uuid; r jsonb := p_request; dir text; ent uuid; biz uuid; loc uuid; itm uuid; uom uuid; inv_acct uuid; off_acct uuid; mref uuid;
        q numeric; qs numeric; val numeric; cur text; siteid uuid; prof mdm.business_item_profile; cv record; x numeric; d numeric;
        old record; orig record; acct uuid; mid uuid := gen_random_uuid(); lid uuid := gen_random_uuid(); jid uuid; at timestamptz;
        oh_q numeric; oh_v numeric; at_q numeric; last_at timestamptz; n_mv bigint; n_cl bigint;
        accts uuid[]; last_mv uuid; last_mvat timestamptz; pool_acct uuid; ojid uuid; psite uuid;
        digest char(64); known boolean; in_force boolean; pool_mref uuid; lot uuid; trk record;
BEGIN
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_occurred_at IS NULL OR NOT isfinite(p_occurred_at)
       OR p_slot IS NULL OR p_slot COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,120}$' OR (p_request IS NULL) = (p_original_movement IS NULL) THEN
        RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_request IS NOT NULL THEN
        IF jsonb_typeof(r) <> 'object' OR r->>'direction' IS NULL OR r->>'direction' NOT IN ('RECEIPT','ISSUE')
           OR coalesce(r->>'entity_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'business_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'location_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'item_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'uom_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'inventory_account_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'offset_account_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'method_version_ref', '') COLLATE "C" !~ uuid_re
           OR jsonb_typeof(r->'qty') IS DISTINCT FROM 'string' OR (r->>'qty') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$'
           OR (r->>'direction' = 'RECEIPT' AND (jsonb_typeof(r->'value') IS DISTINCT FROM 'string' OR (r->>'value') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,8})?$'))
           OR (r->>'direction' = 'ISSUE' AND r ? 'value')
           OR (r ? 'lot_id' AND coalesce(r->>'lot_id', '') COLLATE "C" !~ uuid_re)
           OR EXISTS (SELECT FROM jsonb_object_keys(r) k WHERE k NOT IN ('direction','entity_id','business_id','location_id','item_id','qty','uom_id',
                      'inventory_account_id','offset_account_id','method_version_ref','value','lot_id')) THEN
            RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
        dir := r->>'direction'; ent := (r->>'entity_id')::uuid; biz := (r->>'business_id')::uuid; loc := (r->>'location_id')::uuid;
        itm := (r->>'item_id')::uuid; uom := (r->>'uom_id')::uuid; inv_acct := (r->>'inventory_account_id')::uuid;
        off_acct := (r->>'offset_account_id')::uuid; mref := (r->>'method_version_ref')::uuid; q := (r->>'qty')::numeric;
        lot := (r->>'lot_id')::uuid;
        IF q <= 0 OR (dir = 'RECEIPT' AND (r->>'value')::numeric <= 0) OR inv_acct = off_acct THEN
            RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: STOCK_NOT_ADMITTED: the native stock engine moves stock only inside a live synthetic isolation context (H-21.2, H-20.3)'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    -- lock order, always: the effect slot, then the item's profile (shared), then the valuation pool
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement:'||p_tenant::text||':'||p_occurrence::text||':'||p_slot, 0));

    -- ---------------------------------------------------------- idempotent replay on the effect slot, before any master-data check
    -- K-143 (a): the canonical request as it was entered (decimals trimmed, uuids and instants normalized) is stored as a digest with the
    -- movement; a retry is that request or it is refused. Nothing is converted or derived again, so no conversion or clock can change it.
    digest := api._payload_hash(jsonb_build_object('contract', 'e2.stock-request.v1', 'policy_version_id', p_policy_version,
        'occurred_at', api._instant(p_occurred_at), 'reversal_of', p_original_movement,
        'request', CASE WHEN p_request IS NOT NULL THEN jsonb_build_object('direction', dir, 'entity_id', ent, 'business_id', biz, 'location_id', loc,
            'item_id', itm, 'qty', trim_scale(q)::text, 'uom_id', uom, 'inventory_account_id', inv_acct, 'offset_account_id', off_acct,
            'method_version_ref', mref, 'value', CASE WHEN dir = 'RECEIPT' THEN trim_scale((r->>'value')::numeric)::text END)
            || CASE WHEN lot IS NOT NULL THEN jsonb_build_object('lot_id', lot) ELSE '{}'::jsonb END END));
    SELECT m.id, m.qty, m.uom_id, m.request_digest, a.id AS acct, a.title_entity_id, c.id AS layer, c.base_value INTO old
      FROM inv.movement m
      JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = coalesce(m.to_account_id, m.from_account_id)
      JOIN fin.cost_layer c ON c.tenant_id = m.tenant_id AND c.movement_id = m.id
     WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence AND m.movement_slot = p_slot;
    IF FOUND THEN
        IF old.request_digest <> digest THEN RAISE EXCEPTION 'stock_effect_slot_conflict' USING ERRCODE='23505'; END IF;
        SELECT j.id INTO jid FROM fin.journal j
         WHERE j.tenant_id = p_tenant AND j.entity_id = old.title_entity_id AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL'
           AND j.effect_slot = 'inv.movement:'||p_slot;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('movement_id', old.id, 'journal_id', jid, 'cost_layer_id', old.layer, 'stock_account_id', old.acct,
                                  'qty', trim_scale(old.qty)::text, 'stock_uom_id', old.uom_id, 'value', trim_scale(old.base_value)::text, 'replayed', true);
    END IF;

    -- ---------------------------------------------------------- the basis: given, or mirrored from the original movement
    IF p_original_movement IS NOT NULL THEN
        SELECT m.id, m.from_account_id, m.to_account_id, m.qty, m.uom_id, m.original_movement_id, m.occurrence_id, m.movement_slot, m.occurred_at,
               a.location_id, a.title_entity_id, a.item_id, a.lot_id, c.base_value, c.method_version_ref, s.business_id
          INTO orig
          FROM inv.movement m
          JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = coalesce(m.to_account_id, m.from_account_id)
          JOIN fin.cost_layer c ON c.tenant_id = m.tenant_id AND c.movement_id = m.id
          JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
          JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
         WHERE m.tenant_id = p_tenant AND m.id = p_original_movement;
        IF NOT FOUND THEN RAISE EXCEPTION 'stock_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        IF orig.original_movement_id IS NOT NULL THEN RAISE EXCEPTION 'stock_reversal_of_reversal' USING ERRCODE='23514'; END IF;
        IF p_occurred_at < orig.occurred_at THEN RAISE EXCEPTION 'stock_reversal_before_original' USING ERRCODE='23514'; END IF;
        dir := CASE WHEN orig.to_account_id IS NOT NULL THEN 'ISSUE' ELSE 'RECEIPT' END;   -- the reversal moves the other way
        ent := orig.title_entity_id; biz := orig.business_id; loc := orig.location_id; itm := orig.item_id; uom := orig.uom_id;
        lot := orig.lot_id;                                                    -- the same goods, so the same lot (166)
        qs := orig.qty; val := orig.base_value; mref := orig.method_version_ref;
        SELECT j.id INTO ojid FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.entity_id = ent AND j.occurrence_id = orig.occurrence_id
           AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'inv.movement:'||orig.movement_slot;
        IF ojid IS NULL THEN RAISE EXCEPTION 'stock_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        SELECT x.account_id INTO inv_acct FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = ojid
           AND CASE WHEN dir = 'ISSUE' THEN x.debit_base ELSE x.credit_base END > 0 LIMIT 1;        -- the original's inventory account
        SELECT l.site_id INTO siteid FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = loc;
        -- the profile lock before the pool lock, always (118): the cost scope cannot change while a movement of this business and item runs
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:'||p_tenant::text||':'||biz::text||':'||itm::text, 0));
    ELSE
        -- business and site through the location; the business linked to the title entity at occurred_at
        SELECT l.site_id, s.business_id INTO cv FROM org.location l JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
         WHERE l.tenant_id = p_tenant AND l.id = loc;
        IF NOT FOUND OR cv.business_id <> biz THEN RAISE EXCEPTION 'stock_location_not_of_business' USING ERRCODE='23514'; END IF;
        IF NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id = p_tenant AND be.business_id = biz AND be.entity_id = ent
                       AND be.association_period @> p_occurred_at)
           OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = ent AND e.state = 'ACTIVE') THEN
            RAISE EXCEPTION 'stock_business_not_of_entity' USING ERRCODE='23514'; END IF;
        IF NOT EXISTS (SELECT FROM mdm.item i WHERE i.tenant_id = p_tenant AND i.id = itm) THEN
            RAISE EXCEPTION 'stock_item_unknown' USING ERRCODE='23514'; END IF;
        siteid := cv.site_id;
        -- the profile lock before the pool lock, always (118): the cost scope cannot change while a movement of this business and item runs
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:'||p_tenant::text||':'||biz::text||':'||itm::text, 0));
        -- 167 (K-171 (2)): goods of an item set aside may still leave as waste and be corrected after a count, both with another person's approval
        prof := api._stock_profile_at(p_tenant, biz, itm, p_occurred_at, p_slot = 'inv.disposition' OR starts_with(p_slot, 'inv.count_discrepancy:'));
        IF NOT prof.can_stock THEN RAISE EXCEPTION 'stock_item_not_stockable' USING ERRCODE='23514'; END IF;
        -- 166: how the item is tracked is, like its cost scope, a property of all its stock here, so the newest revision decides
        SELECT * INTO trk FROM api._stock_tracking(p_tenant, biz, itm);
        IF trk.tracking_mode = 'LOT' THEN
            IF lot IS NULL THEN
                RAISE EXCEPTION 'HELD: STOCK_LOT_REQUIRED: this business keeps the item by lot and the movement names none; re-entry the lot member of that command' USING ERRCODE='55000'; END IF;
            IF NOT EXISTS (SELECT FROM inv.stock_lot g WHERE g.tenant_id = p_tenant AND g.id = lot AND g.item_id = itm) THEN
                RAISE EXCEPTION 'stock_lot_unknown' USING ERRCODE='23503'; END IF;
        ELSIF lot IS NOT NULL THEN RAISE EXCEPTION 'stock_lot_not_tracked' USING ERRCODE='23514'; END IF;
        IF prof.valuation_method <> 'MOVING_AVERAGE' THEN
            RAISE EXCEPTION 'HELD: STOCK_VALUATION_HELD: only the approved moving average is built (Q-077)' USING ERRCODE='55000'; END IF;
        -- decided under the pool lock below: a pool that holds units goes on with its own version after that version's end
        SELECT true, rd.effective_to IS NULL OR rd.effective_to > p_occurred_at INTO known, in_force FROM pol.registered_definition rd
         WHERE rd.tenant_id = p_tenant AND rd.id = mref AND rd.family_key = 'method_version_ref' AND rd.effective_from <= p_occurred_at;
        IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = inv_acct AND a.entity_id = ent AND a.state = 'ACTIVE'
                       AND a.account_kind = 'ASSET')
           OR NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = off_acct AND a.entity_id = ent AND a.state = 'ACTIVE') THEN
            RAISE EXCEPTION 'stock_account_invalid' USING ERRCODE='23514'; END IF;
        IF dir = 'RECEIPT' THEN val := (r->>'value')::numeric; END IF;
    END IF;

    -- ---------------------------------------------------------- the valuation pool, under its lock
    -- K-147 / K-148: one pool per site (default), or one pool for the business when the item's profile in this business says so
    psite := api._stock_pool_site(p_tenant, biz, itm, siteid);
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.pool:'||p_tenant::text||':'||ent::text||':'||biz::text||':'||itm::text||coalesce(':'||psite::text, ''), 0));
    -- a movement and its reversal always share one pool, so the pool lock alone decides which of two reversals is first
    IF p_original_movement IS NOT NULL
       AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.original_movement_id = p_original_movement) THEN
        RAISE EXCEPTION 'stock_movement_already_reversed' USING ERRCODE='23505'; END IF;
    -- the pool's stock accounts (every location of the business), and the one physically here, which an outbound movement may never exceed
    SELECT coalesce(array_agg(a.id), '{}') INTO accts
      FROM inv.stock_account a
      JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
      JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
     WHERE a.tenant_id = p_tenant AND a.title_entity_id = ent AND a.item_id = itm AND s.business_id = biz AND (psite IS NULL OR s.id = psite);
    SELECT a.id INTO acct FROM inv.stock_account a
     WHERE a.tenant_id = p_tenant AND a.location_id = loc AND a.title_entity_id = ent AND a.external_owner_party_id IS NULL AND a.item_id = itm
       AND a.variant_id IS NULL AND a.lot_id IS NOT DISTINCT FROM lot AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
    -- quantity and value of the pool, and the quantity at this location, in one read over the movements of those accounts only. last_at, the
    -- latest business date the pool holds, leaves out a movement and its reversal when both stand in one fiscal period: together they moved
    -- nothing in any period, so a movement dated by mistake into a later period no longer holds the pool once it is reversed there. A pair
    -- across two periods counts: each period's end carries one half of it
    WITH mv AS (SELECT i.id, i.qty, i.occurred_at, i.created_at, i.original_movement_id, i.to_account_id AS account_id, true AS inbound
                  FROM inv.movement i WHERE i.tenant_id = p_tenant AND i.to_account_id = ANY (accts)
                UNION ALL
                SELECT o.id, o.qty, o.occurred_at, o.created_at, o.original_movement_id, o.from_account_id, false
                  FROM inv.movement o WHERE o.tenant_id = p_tenant AND o.from_account_id = ANY (accts))
    SELECT count(*), count(c.id), coalesce(sum(CASE WHEN m.inbound THEN m.qty ELSE -m.qty END), 0),
           coalesce(sum(CASE WHEN m.inbound THEN c.base_value ELSE -c.base_value END), 0),
           max(m.occurred_at) FILTER (WHERE coalesce(rv.id, og.id) IS NULL OR NOT EXISTS (
               SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent
                  AND (m.occurred_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on
                  AND (coalesce(rv.occurred_at, og.occurred_at) AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on)),
           coalesce(sum(CASE WHEN m.inbound THEN m.qty ELSE -m.qty END) FILTER (WHERE m.account_id = acct), 0),
           (array_agg(m.id ORDER BY m.created_at DESC))[1], max(m.created_at), (array_agg(c.method_version_ref ORDER BY m.created_at DESC))[1]
      INTO n_mv, n_cl, oh_q, oh_v, last_at, at_q, last_mv, last_mvat, pool_mref
      FROM mv m
      LEFT JOIN mv rv ON rv.original_movement_id = m.id
      LEFT JOIN mv og ON og.id = m.original_movement_id
      LEFT JOIN fin.cost_layer c ON c.tenant_id = p_tenant AND c.movement_id = m.id;
    -- the movement's own time, always after the pool's latest movement (also when the server clock steps back): created_at is the valuation order
    at := greatest(clock_timestamp(), last_mvat + interval '1 microsecond');
    -- exact conversion into the stock unit, among the conversions published up to that time: a replay reads the same ones
    IF p_request IS NOT NULL THEN
        IF uom = prof.stock_uom_id THEN qs := q;
        ELSE
            SELECT c.numerator, c.denominator INTO cv FROM mdm.conversion c
             WHERE c.tenant_id = p_tenant AND c.from_uom_id = uom AND c.to_uom_id = prof.stock_uom_id AND (c.item_id = itm OR c.item_id IS NULL)
               AND c.effective_from <= p_occurred_at AND c.created_at <= at
             ORDER BY (c.item_id IS NULL), c.effective_from DESC LIMIT 1;
            IF NOT FOUND THEN RAISE EXCEPTION 'stock_conversion_missing' USING ERRCODE='23514'; END IF;
            x := q * cv.numerator * 1000000000000;
            IF mod(x, cv.denominator) <> 0 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514'; END IF;
            qs := div(x, cv.denominator) * 0.000000000001;                     -- a multiplication is exact; numeric division rounds long values
            IF qs <= 0 OR qs >= 100000000000000000000000000 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514'; END IF;
        END IF;
        uom := prof.stock_uom_id;
    END IF;
    IF n_mv <> n_cl THEN RAISE EXCEPTION 'stock_pool_inconsistent' USING ERRCODE='55000'; END IF;       -- a movement without its cost layer: never written
    -- the method version: a pool starts, and starts again once empty, on a version in force; while it holds units it goes on with its own
    -- version, also after that version's end (the rule that valued the units does not change); another version is a revaluation
    IF p_request IS NOT NULL AND NOT (coalesce(in_force, false) OR (coalesce(known, false) AND oh_q > 0 AND pool_mref = mref)) THEN
        RAISE EXCEPTION 'stock_method_not_in_force' USING ERRCODE='23514'; END IF;
    IF oh_q > 0 AND pool_mref <> mref THEN
        RAISE EXCEPTION 'HELD: STOCK_METHOD_CHANGE_HELD: the pool holds movements valued under another method version; a change of valuation method needs its own revaluation card'
            USING ERRCODE='55000'; END IF;
    -- valued in commit order (perpetual moving average); a movement dated in an earlier fiscal period than the pool's latest movement is held,
    -- because it would change the valuation that period already reports
    IF last_at IS NOT NULL AND last_at > p_occurred_at AND EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent
           AND (last_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on AND (p_occurred_at AT TIME ZONE 'UTC')::date < f.starts_on) THEN
        RAISE EXCEPTION 'HELD: STOCK_BACKDATED_HELD: the pool already holds a movement in a later fiscal period; a movement dated into an earlier period would need its valuation recomputed (K-141)'
            USING ERRCODE='55000'; END IF;
    -- one inventory account while the pool holds units: the account of its latest movement. An emptied pool may start again on another one, so a
    -- receipt on a wrong account can be reversed and entered again; a reversal carries its original's account and obeys the same rule
    IF oh_q > 0 THEN
        SELECT x.account_id INTO pool_acct
          FROM inv.movement m
          JOIN fin.journal j ON j.tenant_id = m.tenant_id AND j.entity_id = ent AND j.occurrence_id = m.occurrence_id AND j.effect_kind = 'FIN_JOURNAL'
           AND j.effect_slot = 'inv.movement:'||m.movement_slot
          JOIN fin.journal_line x ON x.tenant_id = j.tenant_id AND x.journal_id = j.id
           AND CASE WHEN m.to_account_id IS NOT NULL THEN x.debit_base ELSE x.credit_base END > 0
         WHERE m.tenant_id = p_tenant AND m.id = last_mv LIMIT 1;
        IF pool_acct IS DISTINCT FROM inv_acct THEN
            RAISE EXCEPTION 'HELD: STOCK_ACCOUNT_CHANGE_HELD: the pool is carried on another inventory account; moving it needs its own reclassification card'
                USING ERRCODE='55000'; END IF;
    END IF;

    IF p_original_movement IS NOT NULL THEN
        -- what the pool keeps must stay consistent: nothing at all, or units with a positive value (never units worth zero, MC07 8002762981)
        IF dir = 'ISSUE' AND (qs > at_q OR qs > oh_q OR val > oh_v OR (qs = oh_q AND val <> oh_v) OR (qs < oh_q AND val >= oh_v)) THEN
            RAISE EXCEPTION 'HELD: STOCK_REVERSAL_REVALUE_HELD: the pool can no longer absorb this receipt at its own value; a revaluation is K-141'
                USING ERRCODE='55000'; END IF;
    ELSIF dir = 'ISSUE' THEN
        IF qs > at_q OR qs > oh_q THEN
            IF prof.negative_stock_allowed THEN
                RAISE EXCEPTION 'HELD: NEGATIVE_STOCK_HELD: negative stock with its pending cost stays held even where the profile allows it (K-141 undecided)'
                    USING ERRCODE='55000'; END IF;
            RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514';
        END IF;
        IF qs = oh_q THEN val := oh_v;                                         -- the pool empties: the whole remaining value, no residue
        ELSE x := oh_v * qs * 100000000; d := div(x, oh_q);                    -- half-up at 8 places, integer arithmetic
             IF 2 * (x - d * oh_q) >= oh_q THEN d := d + 1; END IF;
             val := d * 0.00000001;                                            -- exact, as above
        END IF;
        IF val <= 0 THEN
            RAISE EXCEPTION 'HELD: STOCK_ZERO_VALUE_HELD: an issue valued at zero needs the undecided rounding account (K-141)' USING ERRCODE='55000'; END IF;
        IF qs < oh_q AND val >= oh_v THEN                                       -- the precision boundary: units would be left worth zero
            RAISE EXCEPTION 'HELD: STOCK_ZERO_VALUE_HELD: an issue that would leave units worth zero needs the undecided rounding account (K-141)'
                USING ERRCODE='55000'; END IF;
    END IF;

    -- ---------------------------------------------------------- write: stock account, movement, cost layer, then the journal
    SELECT e.base_currency INTO cur FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = ent;
    PERFORM set_config('c10.e2_stock_engine', '1', true);
    IF acct IS NULL THEN
        acct := gen_random_uuid();
        INSERT INTO inv.stock_account (id,tenant_id,version,created_at,updated_at,location_id,title_entity_id,external_owner_party_id,item_id,lot_id,
                                       status,custodian_ref,custodian_ref_kind,variant_id)
          VALUES (acct,p_tenant,1,at,at,loc,ent,NULL,itm,lot,'AVAILABLE',loc,'org.location',NULL)
          ON CONFLICT DO NOTHING;
        SELECT a.id INTO acct FROM inv.stock_account a
         WHERE a.tenant_id = p_tenant AND a.location_id = loc AND a.title_entity_id = ent AND a.external_owner_party_id IS NULL AND a.item_id = itm
           AND a.variant_id IS NULL AND a.lot_id IS NOT DISTINCT FROM lot AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
    END IF;
    INSERT INTO inv.movement (id,tenant_id,version,created_at,updated_at,occurrence_id,movement_slot,from_account_id,to_account_id,qty,uom_id,
                              original_movement_id,occurred_at,request_digest)
      VALUES (mid,p_tenant,1,at,at,p_occurrence,p_slot,CASE WHEN dir = 'ISSUE' THEN acct END,CASE WHEN dir = 'RECEIPT' THEN acct END,qs,uom,
              p_original_movement,p_occurred_at,digest);
    INSERT INTO fin.cost_layer (id,tenant_id,version,created_at,updated_at,entity_id,movement_id,qty,base_value,method_version_ref)
      VALUES (lid,p_tenant,1,at,at,ent,mid,qs,val,mref);
    PERFORM set_config('c10.e2_stock_engine', coalesce(flag0, ''), true);

    -- after the movement: the journal engine takes the slot of a stock movement only for a movement that is there
    IF p_original_movement IS NOT NULL THEN
        jid := api._post_native_journal(p_tenant, ent, p_occurrence, 'FIN_JOURNAL', 'inv.movement:'||p_slot, p_policy_version, p_occurred_at,
                                        NULL, ojid);
    ELSE
        jid := api._post_native_journal(p_tenant, ent, p_occurrence, 'FIN_JOURNAL', 'inv.movement:'||p_slot, p_policy_version, p_occurred_at,
                 jsonb_build_array(
                   jsonb_build_object('account_id', CASE WHEN dir = 'RECEIPT' THEN inv_acct ELSE off_acct END, 'business_id', biz, 'site_id', siteid,
                                      'side', 'DEBIT', 'transaction_amount', trim_scale(val)::text, 'currency', cur, 'fx_rate', '1'),
                   jsonb_build_object('account_id', CASE WHEN dir = 'RECEIPT' THEN off_acct ELSE inv_acct END, 'business_id', biz, 'site_id', siteid,
                                      'side', 'CREDIT', 'transaction_amount', trim_scale(val)::text, 'currency', cur, 'fx_rate', '1')), NULL);
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('movement_id', mid, 'journal_id', jid, 'cost_layer_id', lid, 'stock_account_id', acct, 'qty', trim_scale(qs)::text,
                              'stock_uom_id', uom, 'value', trim_scale(val)::text, 'replayed', false);
END $$;

-- ---------------------------------------------------------------- 6. C-319 CorrectLotExpiry
CREATE FUNCTION api.correct_lot_expiry(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, revision bigint, expiry_date date, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); act text := 'CorrectLotExpiry'; q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; root uuid;
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; dd text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
        lot uuid; was date; new_date date; why text; eid uuid; rv uuid; d pol.review_decision; r pol.action_request; g record; pap record; prev record; cur date; b record;
        at timestamptz; res jsonb; s bigint; cid uuid := gen_random_uuid(); rcp uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    -- the shape; an absent and a null optional member are one request
    ok := p_tenant IS NOT NULL AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$' AND jsonb_typeof(q) = 'object';
    ok := ok AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) f WHERE f NOT IN ('lot_id','current_expiry_date','expiry_date','reason','evidence_ids','review_id'))
          AND jsonb_typeof(q->'lot_id') = 'string' AND (q->>'lot_id') COLLATE "C" ~ uu
          AND (coalesce(jsonb_typeof(q->'current_expiry_date'), 'null') = 'null' OR (jsonb_typeof(q->'current_expiry_date') = 'string' AND (q->>'current_expiry_date') COLLATE "C" ~ dd))
          AND (coalesce(jsonb_typeof(q->'expiry_date'), 'null') = 'null' OR (jsonb_typeof(q->'expiry_date') = 'string' AND (q->>'expiry_date') COLLATE "C" ~ dd))
          AND (coalesce(jsonb_typeof(q->'review_id'), 'null') = 'null' OR (jsonb_typeof(q->'review_id') = 'string' AND (q->>'review_id') COLLATE "C" ~ uu))
          AND jsonb_typeof(q->'reason') = 'string' AND length(btrim(q->>'reason')) BETWEEN 1 AND 500 AND (q->>'reason') !~ '[[:cntrl:]]'
          AND jsonb_typeof(q->'evidence_ids') = 'array';
    IF coalesce(ok, false) THEN
        ok := jsonb_array_length(q->'evidence_ids') = 1 AND jsonb_typeof(q->'evidence_ids'->0) = 'string' AND (q->'evidence_ids'->>0) COLLATE "C" ~ uu; END IF;
    IF coalesce(ok, false) THEN
        BEGIN was := (q->>'current_expiry_date')::date; new_date := (q->>'expiry_date')::date; EXCEPTION WHEN others THEN ok := false; END; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'correct_lot_expiry_request_invalid' USING ERRCODE='23514'; END IF;
    lot := (q->>'lot_id')::uuid; why := btrim(q->>'reason'); eid := (q->'evidence_ids'->>0)::uuid; rv := (q->>'review_id')::uuid;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: CorrectLotExpiry acts only inside a live synthetic isolation context (K-171); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', act, 'tenant_id', p_tenant, 'lot_id', lot, 'current_expiry_date', was, 'expiry_date', new_date, 'reason', why, 'evidence_id', eid, 'review_id', rv));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, act);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission(act);
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.lot_expiry_correction.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, act, p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.result_projection->>'request_hash' IS DISTINCT FROM h::text THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, x.revision, x.expiry_date, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'inv.lot_expiry_correction' AND a.subject_id = x.id AND a.action_key = act), true
          FROM inv.lot_expiry_correction x WHERE x.tenant_id = p_tenant AND x.command_receipt_id = prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT z.id, z.item_id, z.lot_code INTO g FROM inv.stock_lot z WHERE z.tenant_id = p_tenant AND z.id = lot;
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_lot_unknown' USING ERRCODE='23503'; END IF;
    -- one correction of a lot at a time, and none beside a command that has read its date (receipts lock the code; issues and waste the profile, shared)
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_lot:' || p_tenant::text || ':' || g.lot_code, 0));
    FOR b IN SELECT DISTINCT x.business_id FROM mdm.business_item_profile x WHERE x.tenant_id = p_tenant AND x.item_id = g.item_id ORDER BY x.business_id LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('mdm.business_item_profile:' || p_tenant::text || ':' || b.business_id::text || ':' || g.item_id::text, 0));
    END LOOP;
    at := clock_timestamp();
    SELECT x.id, x.revision INTO prev FROM inv.lot_expiry_correction x WHERE x.tenant_id = p_tenant AND x.lot_id = lot ORDER BY x.revision DESC LIMIT 1;
    cur := api._lot_expiry(p_tenant, lot);
    IF cur IS DISTINCT FROM was THEN RAISE EXCEPTION 'lot_expiry_changed_meanwhile' USING ERRCODE='23514'; END IF;
    IF new_date IS NOT DISTINCT FROM cur THEN RAISE EXCEPTION 'lot_expiry_nothing_to_change' USING ERRCODE='23514'; END IF;
    IF new_date IS NULL AND EXISTS (SELECT FROM (SELECT DISTINCT ON (x.business_id) x.expiry_required FROM mdm.business_item_profile x
            WHERE x.tenant_id = p_tenant AND x.item_id = g.item_id ORDER BY x.business_id, x.revision DESC) z WHERE z.expiry_required) THEN
        RAISE EXCEPTION 'lot_expiry_required' USING ERRCODE='23514'; END IF;
    -- the paper: a stock sheet of this kind, of a site where the lot was, for one correction
    SELECT sc.site_id, convert_from(a.object_bytes, 'UTF8')::jsonb->>'sheet_kind' AS kind INTO pap FROM ops.artifact_provenance p
      JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id JOIN iam.scope_registry sc ON sc.tenant_id = p.tenant_id AND sc.id = p.scope_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'STOCK_SHEET';
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_sheet_unknown' USING ERRCODE='23503'; END IF;
    IF pap.kind <> 'LOT_DATE' THEN RAISE EXCEPTION 'stock_sheet_of_another_kind' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM inv.stock_account a JOIN org.location l ON l.tenant_id = p_tenant AND l.id = a.location_id WHERE a.tenant_id = p_tenant AND a.lot_id = lot AND l.site_id = pap.site_id) THEN
        RAISE EXCEPTION 'stock_lot_never_at_this_site' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM inv.lot_expiry_correction x WHERE x.tenant_id = p_tenant AND x.evidence_id = eid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    -- the second person, asked last, so that a wrong request is not sent to a reviewer first
    IF rv IS NULL THEN
        RAISE EXCEPTION 'HELD: LOT_EXPIRY_NEEDS_REVIEW: the date of a lot is corrected only with another person''s approval; re-entry the same request reviewed by another person (review_id)' USING ERRCODE='55000'; END IF;
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = rv;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id AND x.action_key = act AND x.scope_id = root;
    IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'lot_expiry_review_unknown' USING ERRCODE='23503'; END IF;
    IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
    IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    res := jsonb_build_object('correction_id', cid, 'lot_id', lot, 'revision', coalesce(prev.revision, 0) + 1, 'previous_expiry_date', cur, 'expiry_date', new_date, 'request_hash', h);
    -- the adoption: the requester only, exactly the approved payload, once; it writes the receipt
    SELECT x.target_receipt_id INTO rcp FROM api._adopt_request(p_subject, p_tenant, r.id, act, r.version, r.payload_hash::text,
        api._payload_hash(q - 'review_id')::text, ARRAY[cid], res, p_idempotency_key) x;
    INSERT INTO inv.lot_expiry_correction (id,tenant_id,version,created_at,lot_id,revision,previous_expiry_date,expiry_date,reason,evidence_id,approval_request_id,predecessor_id,command_receipt_id)
      VALUES (cid,p_tenant,1,at,lot,coalesce(prev.revision, 0) + 1,cur,new_date,why,eid,r.id,prev.id,rcp);
    s := api._append_audit(p_tenant, root, w.actor_id, NULL, act, 'inv.lot_expiry_correction', cid, h);
    RETURN QUERY SELECT cid, coalesce(prev.revision, 0) + 1, new_date, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. read: every date a lot ever had, newest first; revision 0 is the date of its receipt
CREATE FUNCTION api.lot_expiry_dates(p_subject text, p_tenant uuid, p_lot uuid)
RETURNS TABLE (revision bigint, expiry_date date, in_force boolean, recorded_at timestamptz, reason text, evidence_id uuid, asked_by uuid, approved_by uuid[])
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); root uuid; last_rev bigint;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    root := mdm._tenant_root(p_tenant);
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, root), false) THEN PERFORM api._prove_scoped(p_subject, p_tenant, root, 'CorrectLotExpiry'); END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT coalesce(max(x.revision), 0) INTO last_rev FROM inv.lot_expiry_correction x WHERE x.tenant_id = p_tenant AND x.lot_id = p_lot;
    RETURN QUERY
      SELECT c.revision, c.expiry_date, c.revision = last_rev, c.created_at, c.reason, c.evidence_id, r.requested_by,
             ARRAY(SELECT z.reviewer_id FROM pol.review_decision z WHERE z.tenant_id = p_tenant AND z.request_id = r.id AND z.decision = 'APPROVE' ORDER BY z.reviewed_at, z.id)
        FROM inv.lot_expiry_correction c JOIN pol.action_request r ON r.tenant_id = p_tenant AND r.id = c.approval_request_id
       WHERE c.tenant_id = p_tenant AND c.lot_id = p_lot
      UNION ALL
      SELECT 0::bigint, g.expiry_date, last_rev = 0, g.created_at, NULL::text, NULL::uuid, NULL::uuid, '{}'::uuid[] FROM inv.stock_lot g WHERE g.tenant_id = p_tenant AND g.id = p_lot
       ORDER BY 1 DESC;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('correct_lot_expiry','lot_expiry_dates') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 8. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('CorrectLotExpiry','NONMONETARY','correct_lot_expiry','167','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('CorrectLotExpiry','MANDATORY','{correct_lot_expiry}','167','C-319 (K-171 (1)): the expiry date of a lot corrected with a second person, a reason and a paper; synthetic only');
