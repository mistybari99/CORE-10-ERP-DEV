-- 242 (PROVISIONAL number; lane L4, C10-CONNECT). Goods kept by lot can be bought at the market from the page (C10-ENGINE's 8091345268 on #112; Center K-138, K-171, K-153).
-- Read only: no table, grant, hold or registry row changes here, and no rule. The rule is that of the command (b04_eng_direct_lots).
--   * api.ui_direct_purchases (205): lot_goods, the goods that the businesses of the listed slips keep by lot, with expiry_required, and business_id on a slip. Only for who also reads what was
--     paid: at a site no purchase is asked for. So the page asks for the lot before the request does.
-- K-3: the replaced body is checked by hash first; every other field is unchanged. Renumbering: the file name and the '242' in the message. Tests: tests/app-direct-purchase.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_direct_purchases(text,uuid,uuid)')) IS DISTINCT FROM '87ec4691e821a13d429b410ffdc91e822d031033abcbc1e73ee1df3ec1a96ba9' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_direct_purchases (205)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION api.ui_direct_purchases(p_subject text, p_tenant uuid, p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; ok boolean; money boolean; a text; result jsonb;
        receives uuid[] := '{}'; withdraws uuid[] := '{}'; spot record;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false); money := ok OR place.scope_kind='TENANT';
    IF NOT ok AND place.scope_kind<>'BUSINESS' THEN
        FOREACH a IN ARRAY CASE WHEN money THEN ARRAY['RecordDirectPurchase'] ELSE ARRAY['RegisterGoodsReceiptEvidence','RecordReceiptEvidence'] END LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    -- whoever may only withdraw a slip (195) sees the slips of that shop, as the shop does, without what was paid
    IF NOT ok AND place.scope_kind='SITE' THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'WithdrawPurchaseSlip'); ok := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: purchase slips are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- the purchase also receives the goods, so whoever records it needs RecordReceiptEvidence at the site too. Said before others are asked to agree
    FOR spot IN SELECT x.id, x.site_id FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.scope_kind='SITE' AND (place.site_id IS NULL OR x.site_id=place.site_id)
                AND (place.business_id IS NULL OR x.business_id=place.business_id) AND EXISTS (SELECT FROM org.location l WHERE l.tenant_id=p_tenant AND l.site_id=x.site_id AND l.state='ACTIVE') LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, spot.id, 'RecordReceiptEvidence'); receives := receives || spot.site_id;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    -- the command asks for the right at the site the slip was registered at
    FOR spot IN SELECT x.id FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.scope_kind='SITE' AND (place.site_id IS NULL OR x.site_id=place.site_id)
                AND (place.business_id IS NULL OR x.business_id=place.business_id) LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, spot.id, 'WithdrawPurchaseSlip'); withdraws := withdraws || spot.id;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    WITH slips AS MATERIALIZED (
        SELECT v.artifact_id, v.scope_id, w.created_at AS withdrawn_at, w.reason, s.id AS site_id, s.name AS site_name, s.business_id, f.created_at, convert_from(f.object_bytes, 'UTF8')::jsonb AS doc
          FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
          JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
          LEFT JOIN pur.direct_note_withdrawal w ON w.tenant_id=p_tenant AND w.evidence_id=v.artifact_id
         WHERE v.tenant_id=p_tenant AND v.kind='GOODS_RECEIPT_NOTE' AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id)
           AND convert_from(f.object_bytes, 'UTF8')::jsonb->>'schema'='k138.direct-purchase-note.synthetic.r1'
           -- a slip makes one purchase
           AND NOT EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.direct_note_id=v.artifact_id)),
    named AS MATERIALIZED (
        SELECT n.*, y.name AS supplier_name, e.base_currency, row_number() OVER (PARTITION BY n.withdrawn_at IS NULL ORDER BY coalesce(n.withdrawn_at, n.created_at) DESC, n.artifact_id) AS n FROM slips n
          LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(n.doc->>'supplier_id')::uuid
          LEFT JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=n.business_id AND be.association_period @> at
          LEFT JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=be.entity_id)
    SELECT jsonb_build_object(
        -- the newest 200
        'slips', (SELECT coalesce(jsonb_agg(jsonb_build_object('slip_id', x.artifact_id, 'slip_no', x.doc->>'note_no', 'supplier_id', x.doc->>'supplier_id', 'supplier_label', x.supplier_name,
                      'site_id', x.site_id, 'site_label', x.site_name, 'registered_at', x.created_at, 'can_withdraw', x.scope_id=ANY(withdraws))
                      || CASE WHEN money THEN jsonb_build_object('business_id', x.business_id, 'total', x.doc->>'total', 'currency', x.base_currency) ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb) FROM named x WHERE x.n<=200 AND x.withdrawn_at IS NULL),
        -- where a purchase is asked for: what the businesses of these slips keep by lot. A line of such goods names its lot, and its expiry date where one is
        -- asked for. The rule in force is the command's own (166)
        'lot_goods', (SELECT coalesce(jsonb_agg(jsonb_build_object('business_id', g.business_id, 'item_id', g.item_id, 'expiry_required', k.expiry_required) ORDER BY g.business_id, g.item_id), '[]'::jsonb)
                        FROM (SELECT DISTINCT p.business_id, p.item_id FROM mdm.business_item_profile p WHERE money AND p.tenant_id=p_tenant
                                 AND p.business_id IN (SELECT x.business_id FROM named x WHERE x.n<=200 AND x.withdrawn_at IS NULL)) g
                        JOIN LATERAL api._stock_tracking(p_tenant, g.business_id, g.item_id) k ON k.tracking_mode='LOT'),
        'more_slips', (SELECT count(*)>200 FROM named x WHERE x.withdrawn_at IS NULL),
        -- typed wrongly and taken out (195): the newest 50, with the reason. The slip itself stays as it was written
        'withdrawn', (SELECT coalesce(jsonb_agg(jsonb_build_object('slip_id', x.artifact_id, 'slip_no', x.doc->>'note_no', 'supplier_label', x.supplier_name, 'site_id', x.site_id,
                      'site_label', x.site_name, 'registered_at', x.created_at, 'withdrawn_at', x.withdrawn_at, 'reason', x.reason)
                      || CASE WHEN money THEN jsonb_build_object('total', x.doc->>'total', 'currency', x.base_currency) ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
                     FROM named x WHERE x.n<=50 AND x.withdrawn_at IS NOT NULL),
        'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code, 'location_kind', l.kind, 'site_id', s.id, 'site_label', s.name, 'can_receive', s.id=ANY(receives))
                      ORDER BY s.name, s.id, l.location_code, l.id), '[]'::jsonb)
                     FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                    WHERE l.tenant_id=p_tenant AND l.state='ACTIVE' AND l.effective_from<=at AND (place.site_id IS NULL OR s.id=place.site_id)
                      AND (place.business_id IS NULL OR s.business_id=place.business_id)),
        -- at a site, where the slip is written: who may be named on it. The rule of the order (135): a party with the role in force at the root or at the entity
        'suppliers', (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_id', y.id, 'supplier_label', y.name) ORDER BY y.name, y.id), '[]'::jsonb)
                        FROM (SELECT p.id, p.name FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.state='ACTIVE' AND place.scope_kind='SITE'
                                 AND EXISTS (SELECT FROM mdm.party_role r WHERE r.tenant_id=p_tenant AND r.party_id=p.id AND r.role_key='supplier' AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to)
                                                AND (r.scope_id=mdm._tenant_root(p_tenant) OR r.scope_id IN (SELECT org.current_entity_scope(p_tenant, be.entity_id) FROM org.site z
                                                      JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=z.business_id AND be.association_period @> at
                                                     WHERE z.tenant_id=p_tenant AND z.id=place.site_id)))
                               ORDER BY p.name, p.id LIMIT 1000) y),
        -- asked for and not recorded yet, while the slip is still unused and was not withdrawn
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                      'can_finish', k.can_finish, 'slip_no', x.doc->>'note_no', 'site_id', x.site_id, 'site_label', x.site_name, 'supplier_label', x.supplier_name,
                      'total', x.doc->>'total', 'currency', x.base_currency, 'purchase', (k.document-'evidence_id') || jsonb_build_object('slip_id', k.document->'evidence_id'))
                      ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'RecordDirectPurchase') k JOIN named x ON x.artifact_id=(k.document->>'evidence_id')::uuid AND x.withdrawn_at IS NULL WHERE money)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
