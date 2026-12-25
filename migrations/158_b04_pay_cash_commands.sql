-- 158 (PROVISIONAL file number; the final number is set by the Integrator at the train; card W4 #180, lane L2, C10-PURCHASE): the public commands of a cashier's
-- drawer: C-201 ManageCashShift r1 and C-052 RecordCashHandover r1. H-21.32, H-21.33 (4).
-- Sources: Center K-146 (all points), K-155 (all points), K-149 (1) (account roles), K-130 (promotion); BP_Command_Fields C-201 (rows 5309-5335), C-052
-- (rows 1390-1417); 156 (the private engine: everything that is written is written there), 124 (roles), 151 (the evidence pair as the pattern).
--
-- What 158 opens, and only that:
--   * ManageCashShift: OPEN, CLOSE, HOLD, RELEASE (156) and POST_DIFFERENCE, all at the SITE scope. RecordCashHandover at the same scope. K-1 promotion of the two
--     092 stubs, K-5 MANDATORY.
--   * the pair CASH_COUNT_SHEET / CASH_COUNT_INTENT on C/301 and C/299 (K-146 (2)), authority key RegisterCashCountEvidence, SITE scope, synthetic only.
--   * the account role CASH_ON_HAND: an ASSET account of its own, for the entity or for one business. A drawer opens on the account in force when it opens.
--
-- The document, c201.cash-count-sheet.synthetic.r1: ONE UTF-8 JSON object, 1 byte .. 64 KiB, exactly {schema, label, command, request} and no member twice. command
--   is ManageCashShift or RecordCashHandover; request is that command's request without its evidence. So a sheet proves one action, word for word, and a handover's sheet
--   names both holders (K-155 (2)). What it says is compared with the request when the action is recorded; one sheet, one action.
-- Who:
--   * a drawer is OPENed by the person who will keep it, never in somebody's name; CLOSE and HOLD by anybody allowed at the site ("cashier or independent
--     closer"); RELEASE by neither the custodian nor the one who held it (156).
--   * a handover is recorded by one of the people in it. That the other one confirms it is a later card (K-155 (2)).
--   * POST_DIFFERENCE is asked by anybody allowed at the site and at the workspace's root, and approved on the 056 route by people who are neither the custodian, nor the one
--     who closed, nor the one who registered the count sheet, nor the one who asks. An approval with a vote of any of the four does not count here.
-- Disclosed additions to C-201: the actions RELEASE and POST_DIFFERENCE, and cash_shift_id (optional with RELEASE, where 156 asks for it; required with
--   POST_DIFFERENCE, whose other fields repeat the closing count: site, custodian, currency, actual_at and the sheet of the count).
-- The limit of a difference (K-146 (4)) is empty: there is no store for such a setting yet (K-162 (1)). So any opening difference puts the drawer on hold, a close is
--   CLOSED with whatever difference, and no difference reaches the ledger without the approval.
-- Limits: the first drawer of a site fixes the site's cash account (156); after the role gets another account, that site's drawers no longer open
--   (cash_shift_site_ledger_mismatch) until a rule for moving the money exists, and an OPEN dated before such a change is refused
--   (cash_shift_account_changed). When a site's scope has ended, its running drawers can no longer be closed here: nothing checks for them when a site is closed yet (K-164). A difference with more than six decimals cannot be approved (056), so it cannot be posted.
-- Still HELD: RecordCashTender (C-260), ResolveDiversion (C-056); everything 156 holds; a real count sheet.
-- K-3: replaces api.open_evidence_intent and api.register_evidence_artifact (151) and api.set_account_role (124), each checked by hash first. A later migration that
--   replaces them too starts from the bodies below.
-- Renumbering: the file name and the '158' in the registry rows. Tests: tests/b04-pay-cash-command-postgres.mjs (receipt key b04_pcc_postgres).

DO $check$
BEGIN
    IF to_regprocedure('api._record_cash_shift_action(uuid,uuid,uuid,jsonb,jsonb)') IS NULL OR to_regprocedure('ops.stock_sheet_schema()') IS NULL
       OR to_regprocedure('api._approved_request(uuid,uuid,text,uuid,text,text,text)') IS NULL OR to_regprocedure('api._account_role_at(uuid,uuid,uuid,text,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '158 requires 130, 134, 151 and 156' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM (VALUES ('api.open_evidence_intent','80002a1b161db04469d0b820133a1bd9372725d46a47374ee443449841b6e0b4'), ('api.register_evidence_artifact','8f2e7c4e985841b05feb243cce7681b122b4a339e3f063886e78102d4d1e31d6'), ('api.set_account_role','a7efe3384e5f146abfb8d63045edacd7d3ed7bc8d76f96ab64a377794e3669aa')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = (v.f || '(text,uuid,jsonb,text)')::regprocedure)) THEN
        RAISE EXCEPTION '158: an installed body of C/301, C/299 or C-312 differs from the one it extends' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM (VALUES ('api.manage_cash_shift','79543c48c31a1c442a6ed81cd65b40c4ff7d6ad24e46f96327aa801caafcbc75'), ('api.record_cash_handover','57d958cfc33078b5deed826e2d08c48caaa2af55b2c6d2bd8c6e0fc69cb7b1b9')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = (v.f || '(text,uuid,jsonb,text)')::regprocedure)) THEN
        RAISE EXCEPTION '158 expects the 092 stubs of C-201 and C-052' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the role of the cash account
ALTER TABLE fin.account_role_assignment DROP CONSTRAINT ara_role_known;
ALTER TABLE fin.account_role_assignment ADD CONSTRAINT ara_role_known CHECK (role_key IN ('INVENTORY','GOODS_RECEIVED_NOT_INVOICED','COST_OF_GOODS','STOCK_WASTE',
        'STOCK_COUNT_DIFFERENCE','OPENING_EQUITY','SUPPLIER_PAYABLE','SUPPLIER_ADVANCE','CASH_OVER_SHORT','CASH_ON_HAND'));
CREATE OR REPLACE FUNCTION api.set_account_role(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (assignment_id uuid, revision bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        iso text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
        own text[] := ARRAY['INVENTORY','SUPPLIER_ADVANCE','GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE','OPENING_EQUITY','CASH_ON_HAND'];
        q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; escope uuid; ent uuid; biz uuid; rk text; acct uuid;
        kinds text[]; acc record; ef timestamptz; at timestamptz; exp bigint; prev fin.account_role_assignment; mk uuid; s bigint; res jsonb;
        aid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); d pol.review_decision; r pol.action_request; rv uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND jsonb_typeof(q->'entity_id') = 'string' AND (q->>'entity_id') COLLATE "C" ~ uu;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    ent := (q->>'entity_id')::uuid;
    -- the entity's current ENTITY scope with a current chain; an unknown or foreign entity is refused as authority (no oracle)
    SELECT r.id INTO escope FROM iam.scope_registry r
     WHERE r.tenant_id=p_tenant AND r.scope_kind='ENTITY' AND r.entity_id=ent
       AND r.valid_from<=statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp()<r.valid_to)
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, r.id));
    IF escope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, escope, 'SetAccountRole');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('SetAccountRole');
    -- fields (23514); an absent and a null business_id are one request, account_id must be said, also when it is null
    ok := NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('entity_id','business_id','role_key','account_id','expected_revision','effective_from','review_id'))
          AND (NOT q ? 'business_id' OR jsonb_typeof(q->'business_id') = 'null' OR (jsonb_typeof(q->'business_id') = 'string' AND (q->>'business_id') COLLATE "C" ~ uu))
          AND (NOT q ? 'review_id' OR jsonb_typeof(q->'review_id') = 'null' OR (jsonb_typeof(q->'review_id') = 'string' AND (q->>'review_id') COLLATE "C" ~ uu))
          AND jsonb_typeof(q->'role_key') = 'string'
          AND q ? 'account_id' AND (jsonb_typeof(q->'account_id') = 'null' OR (jsonb_typeof(q->'account_id') = 'string' AND (q->>'account_id') COLLATE "C" ~ uu))
          AND jsonb_typeof(q->'expected_revision') = 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$'
          AND jsonb_typeof(q->'effective_from') = 'string' AND (q->>'effective_from') COLLATE "C" ~ iso;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    BEGIN ef := (q->>'effective_from')::timestamptz; EXCEPTION WHEN others THEN ef := NULL; END;
    IF ef IS NULL OR NOT isfinite(ef) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    biz := (q->>'business_id')::uuid; rk := q->>'role_key'; acct := (q->>'account_id')::uuid; exp := (q->>'expected_revision')::bigint;
    rv := (q->>'review_id')::uuid;
    kinds := CASE WHEN rk IN ('INVENTORY','SUPPLIER_ADVANCE','CASH_ON_HAND') THEN ARRAY['ASSET'] WHEN rk IN ('GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE') THEN ARRAY['LIABILITY']
                  WHEN rk = 'OPENING_EQUITY' THEN ARRAY['EQUITY'] WHEN rk IN ('COST_OF_GOODS','STOCK_WASTE','STOCK_COUNT_DIFFERENCE') THEN ARRAY['EXPENSE']
                  WHEN rk = 'CASH_OVER_SHORT' THEN ARRAY['EXPENSE','INCOME'] END;
    IF kinds IS NULL THEN RAISE EXCEPTION 'account_role_unknown' USING ERRCODE='23514'; END IF;
    IF acct IS NULL AND biz IS NULL THEN RAISE EXCEPTION 'account_role_default_needs_account' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','SetAccountRole','tenant_id',p_tenant,'entity_id',ent,'business_id',biz,'role_key',rk,'account_id',acct,
            'expected_revision',exp,'effective_from',api._instant(ef)) || CASE WHEN rv IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('review_id',rv) END);
    IF rv IS NOT NULL THEN
        SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = rv;
        SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id AND x.action_key = 'SetAccountRole'
           AND x.scope_id IN (SELECT c.scope_id FROM iam.scope_chain(p_tenant, escope) c);
        IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'account_role_review_unknown' USING ERRCODE='23503'; END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_role.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'SetAccountRole',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF coalesce(prior.result_projection->>'request_hash', prior.payload_hash::text) <> h::text THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, x.revision, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='fin.account_role_assignment' AND a.subject_id=x.id
                AND a.action_key='SetAccountRole'), true
          FROM fin.account_role_assignment x WHERE x.tenant_id=p_tenant AND x.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF rv IS NOT NULL THEN
        IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
        IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: account roles are synthetic-only until the marker rule changes' USING ERRCODE='55000'; END IF;
    -- one writer at a time per entity (the own-account rule reads every role of it); the clock is read after the lock
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_role:'||p_tenant::text||':'||ent::text, 0));
    at := clock_timestamp();
    SELECT x.* INTO prev FROM fin.account_role_assignment x
     WHERE x.tenant_id=p_tenant AND x.entity_id=ent AND x.business_id IS NOT DISTINCT FROM biz AND x.role_key=rk ORDER BY x.revision DESC LIMIT 1;
    IF coalesce(prev.revision, 0) <> exp THEN RAISE EXCEPTION 'account_role_revision_conflict' USING ERRCODE='23514'; END IF;
    IF ef > at + interval '366 days' OR ef < at - (CASE WHEN prev.id IS NULL AND biz IS NULL THEN interval '5 seconds' ELSE interval '0' END) THEN
        RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    IF prev.id IS NOT NULL AND ef <= prev.effective_from THEN RAISE EXCEPTION 'effective_time_not_after_previous_revision' USING ERRCODE='23514'; END IF;
    IF biz IS NOT NULL AND NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id=p_tenant AND be.business_id=biz AND be.entity_id=ent
                                       AND be.association_period @> ef) THEN
        RAISE EXCEPTION 'account_role_business_not_of_entity' USING ERRCODE='23514'; END IF;
    IF acct IS NULL THEN
        IF prev.account_id IS NULL THEN RAISE EXCEPTION 'account_role_nothing_to_clear' USING ERRCODE='23514'; END IF;
    ELSE
        SELECT a.id, a.account_kind, a.currency, a.state, e.base_currency INTO acc FROM fin.account a
          JOIN org.legal_entity e ON e.tenant_id=a.tenant_id AND e.id=a.entity_id
         WHERE a.tenant_id=p_tenant AND a.id=acct AND a.entity_id=ent;
        IF acc.id IS NULL THEN RAISE EXCEPTION 'account_unknown' USING ERRCODE='23503'; END IF;
        IF acc.state <> 'ACTIVE' THEN RAISE EXCEPTION 'account_role_account_not_active' USING ERRCODE='23514'; END IF;
        IF acc.account_kind <> ALL (kinds) THEN RAISE EXCEPTION 'account_role_account_kind' USING ERRCODE='23514', DETAIL=array_to_string(kinds, ','); END IF;
        IF acc.currency IS NOT NULL AND acc.currency <> acc.base_currency THEN RAISE EXCEPTION 'account_role_account_currency' USING ERRCODE='23514'; END IF;
        IF EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id=p_tenant AND x.account_id=acct AND x.role_key<>rk
                   AND (rk = ANY (own) OR x.role_key = ANY (own))) THEN
            RAISE EXCEPTION 'account_role_account_has_another_role' USING ERRCODE='23514'; END IF;
    END IF;
    -- a change of what is already there needs another person (asked last, so that a wrong request is not sent to a reviewer first)
    IF rv IS NULL AND (prev.id IS NOT NULL OR (biz IS NOT NULL AND EXISTS (SELECT FROM fin.account_role_assignment x
        WHERE x.tenant_id=p_tenant AND x.entity_id=ent AND x.business_id IS NULL AND x.role_key=rk))) THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_ROLE_CHANGE_NEEDS_REVIEW: this role already has an account here; re-entry the same request reviewed by another person (review_id)'
            USING ERRCODE='55000', DETAIL=rk; END IF;
    res := jsonb_build_object('assignment_id', aid, 'revision', exp + 1);
    IF rv IS NOT NULL THEN   -- the adoption: the requester only, exactly the approved payload, once; it writes the receipt
        SELECT x.target_receipt_id INTO rcp FROM api._adopt_request(p_subject, p_tenant, r.id, 'SetAccountRole', r.version, r.payload_hash::text,
            api._payload_hash(q - 'review_id')::text, ARRAY[aid], res || jsonb_build_object('request_hash', h), p_idempotency_key) x;
        occ := NULL;
    ELSE
        INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (occ,p_tenant,1,at,at,'fin.account_role_assignment',aid::text,h,w.actor_id,at,at,'RECORDED');
        INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
            contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
          VALUES (rcp,p_tenant,1,at,at,occ,'SetAccountRole',p_idempotency_key,h,'RECORDED',w.actor_id,escope,'k149-account-role.synthetic.r1',
            gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    END IF;
    INSERT INTO fin.account_role_assignment (id,tenant_id,version,created_at,updated_at,entity_id,business_id,role_key,account_id,revision,effective_from,
        predecessor_id,command_receipt_id,synthetic_marker_id)
      VALUES (aid,p_tenant,1,at,at,ent,biz,rk,acct,exp+1,ef,prev.id,rcp,mk);
    s := api._append_audit(p_tenant, escope, w.actor_id, occ, 'SetAccountRole', 'fin.account_role_assignment', aid, h);
    RETURN QUERY SELECT aid, exp + 1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 2. the requests (pure: they read no table)
-- C-201: {request: the 156 form, cash_shift_id}. POST_DIFFERENCE has the fields of a RELEASE.
CREATE FUNCTION api._manage_cash_shift_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; act text; bad text;
BEGIN
    IF jsonb_typeof(q) = 'object' THEN
        act := q->>'action';
        IF q ? 'cash_shift_id' OR act = 'POST_DIFFERENCE' THEN
            bad := CASE WHEN act IN ('RELEASE','POST_DIFFERENCE') THEN api._w3_field_fault(q, 'cash_shift_id', 'uuid') ELSE 'cash_shift_id' END;
            IF bad IS NOT NULL THEN RAISE EXCEPTION 'cash_shift_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
        END IF;
        IF act = 'POST_DIFFERENCE' THEN q := q || jsonb_build_object('action', 'RELEASE'); END IF;
        q := q - 'cash_shift_id';
    END IF;
    RETURN jsonb_build_object('request', api._cash_shift_request(q) || CASE WHEN act = 'POST_DIFFERENCE' THEN jsonb_build_object('action', act) ELSE '{}'::jsonb END,
             'cash_shift_id', lower(p_request->>'cash_shift_id'));
END $$;

-- ---------------------------------------------------------------- 3. the count sheet
CREATE FUNCTION ops.cash_count_sheet_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','c201.cash-count-sheet.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY sheet of a cashier''s drawer: a count, a hold, a release or a handover (Center K-146 (2), K-155 (2))',
        'kind','CASH_COUNT_SHEET','subject_kind','CASH_COUNT_INTENT','intent_kind','CASH_COUNT','target_key','cash_count',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterCashCountEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',65536,'content','UTF-8 JSON object {schema, label, command, request}; sha256(bytes) = expected_content_hash = intent target_digest',
        'one_artifact_per_intent',true,'synthetic_context_required',true)
$$;
-- what a sheet says, in the canonical form of its command, without the evidence; the evidence is put in only to pass the wire contract
CREATE FUNCTION api._cash_sheet_facts(p_command text, p_request jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE p_command
        WHEN 'ManageCashShift' THEN (SELECT (m->'request') - 'evidence_id' || jsonb_build_object('cash_shift_id', m->'cash_shift_id')
                                       FROM api._manage_cash_shift_request(p_request || '{"evidence_id":"00000000-0000-4000-8000-000000000000"}'::jsonb) m)
        ELSE api._cash_handover_request(p_request || '{"evidence_ids":["00000000-0000-4000-8000-000000000000"]}'::jsonb) - 'evidence_ids' END
$$;
-- NULL when the bytes are a valid r1 sheet, else the first violated rule (no truncation, no repair)
CREATE FUNCTION ops.cash_count_sheet_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb; v text;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 65536 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM ARRAY['command','label','request','schema'] THEN RETURN 'members'; END IF;
    IF d->'schema' IS DISTINCT FROM to_jsonb('c201.cash-count-sheet.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    IF d->'command' NOT IN (to_jsonb('ManageCashShift'::text), to_jsonb('RecordCashHandover'::text)) THEN RETURN 'command'; END IF;
    IF jsonb_typeof(d->'request') IS DISTINCT FROM 'object' OR d->'request' ? 'evidence_id' OR d->'request' ? 'evidence_ids' THEN RETURN 'request'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j->'request') x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF d->'request'->>'action' = 'POST_DIFFERENCE' THEN RETURN 'action'; END IF;       -- its paper is the sheet of the count
    BEGIN PERFORM api._cash_sheet_facts(d->>'command', d->'request');
    EXCEPTION WHEN check_violation THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL; RETURN v; END;
    RETURN NULL;
END $$;

ALTER TABLE ops.evidence_intent DROP CONSTRAINT evidence_intent_intent_kind_check;
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_intent_kind_check
    CHECK (intent_kind IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT','GOODS_RECEIPT','STOCK_SHEET','BANK_PAYMENT','CASH_COUNT'));
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_cash_count_target CHECK (intent_kind <> 'CASH_COUNT' OR target_key = 'cash_count');
ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_pair;
ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_pair CHECK ((kind,subject_kind) IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),
    ('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT'),('RPT_SOURCE_MANIFEST','SERVER_DERIVED'),
    ('IMPACT_PREVIEW_EVIDENCE','SERVER_DERIVED'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),('GOODS_RECEIPT_NOTE','GOODS_RECEIPT_INTENT'),
    ('STOCK_SHEET','STOCK_SHEET_INTENT'),('BANK_PAYMENT_ADVICE','BANK_PAYMENT_INTENT'),('CASH_COUNT_SHEET','CASH_COUNT_INTENT')));
-- the pair's intent is a CASH_COUNT intent (the provenance FK binds tenant, scope, intent and kind)
ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind SET EXPRESSION AS
    (CASE WHEN subject_kind='RULE_DEFINITION_INTENT' THEN 'RULE_DEFINITION' WHEN subject_kind='OPENING_IMPORT_INTENT' THEN 'OPENING_IMPORT'
          WHEN subject_kind='GOODS_RECEIPT_INTENT' THEN 'GOODS_RECEIPT' WHEN subject_kind='STOCK_SHEET_INTENT' THEN 'STOCK_SHEET' WHEN subject_kind='BANK_PAYMENT_INTENT' THEN 'BANK_PAYMENT'
          WHEN subject_kind='CASH_COUNT_INTENT' THEN 'CASH_COUNT' WHEN subject_kind='SERVER_DERIVED' THEN NULL ELSE subject_kind END);
ALTER TABLE ops.artifact_typed_subject ADD COLUMN cash_count_intent_id uuid;
ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_one;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_one
    CHECK (num_nonnulls(capability_blueprint_id,rule_definition_intent_id,report_definition_id,simulation_run_id,opening_import_intent_id,goods_receipt_intent_id,stock_sheet_intent_id,bank_payment_intent_id,cash_count_intent_id)=1);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS
    (CASE WHEN capability_blueprint_id IS NOT NULL THEN 'CAPABILITY_BLUEPRINT' WHEN report_definition_id IS NOT NULL OR simulation_run_id IS NOT NULL THEN 'SERVER_DERIVED'
          WHEN opening_import_intent_id IS NOT NULL THEN 'OPENING_IMPORT_INTENT' WHEN goods_receipt_intent_id IS NOT NULL THEN 'GOODS_RECEIPT_INTENT'
          WHEN stock_sheet_intent_id IS NOT NULL THEN 'STOCK_SHEET_INTENT'
          WHEN bank_payment_intent_id IS NOT NULL THEN 'BANK_PAYMENT_INTENT' WHEN cash_count_intent_id IS NOT NULL THEN 'CASH_COUNT_INTENT' ELSE 'RULE_DEFINITION_INTENT' END);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS
    (coalesce(capability_blueprint_id,rule_definition_intent_id,report_definition_id,simulation_run_id,opening_import_intent_id,goods_receipt_intent_id,stock_sheet_intent_id,bank_payment_intent_id,cash_count_intent_id));
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_cash_count FOREIGN KEY (tenant_id,cash_count_intent_id)
    REFERENCES ops.evidence_intent(tenant_id,id) ON DELETE RESTRICT;
CREATE INDEX artifact_typed_subject_cash_count ON ops.artifact_typed_subject(tenant_id, cash_count_intent_id) WHERE cash_count_intent_id IS NOT NULL;

-- ---------------------------------------------------------------- 4. C/301 OpenEvidenceIntent: the 151 body + CASH_COUNT
CREATE OR REPLACE FUNCTION api.open_evidence_intent(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (intent_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; sc uuid; ex timestamptz; ok boolean; h text; w record; prior ops.command_receipt; pi ops.evidence_intent;
        at timestamptz; s bigint; iid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 1. structural: exactly the seven flat string fields of the 011 source payload
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT count(*) FROM jsonb_object_keys(q)) = 7
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE e.key NOT IN ('scope_id','intent_kind','intent_key','target_key','version_key',
                          'target_digest','expires_at') OR jsonb_typeof(e.value) <> 'string')
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'intent_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND char_length(q->>'intent_key') BETWEEN 1 AND 160 AND char_length(q->>'target_key') BETWEEN 1 AND 160
          AND char_length(q->>'version_key') BETWEEN 1 AND 160 AND (q->>'target_digest') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF ok THEN
        BEGIN ex := (q->>'expires_at')::timestamptz; ok := isfinite(ex) AND ops.evidence_time_matches(q->>'expires_at', ex) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_intent_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid;
    -- 2. holds, before authority and admission (D-05); 105: OPENING_IMPORT alone is admitted (RD-082 opening pair, C3-08 D1)
    IF (q->>'intent_kind') LIKE 'OPENING%' AND (q->>'intent_kind') <> 'OPENING_IMPORT' THEN
        RAISE EXCEPTION 'HELD: OPENING_INTENT_KIND_NOT_ADMITTED: OpenEvidenceIntent intent_kind %; re-entry MC04 19:53 Q-1 ACCEPT-MODIFIED: OPENING_IMPORT is a design candidate only (b03/candidate/e1_evidence_pairs.sql); B03 admission + RD-082 held-contract admission',
            q->>'intent_kind' USING ERRCODE='55000'; END IF;
    IF (q->>'intent_kind') NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','STOCK_SHEET','CASH_COUNT') THEN
        RAISE EXCEPTION 'evidence_intent_kind_unknown' USING ERRCODE='23514'; END IF;
    IF (q->>'intent_kind') = 'OPENING_IMPORT' AND (q->>'target_key') <> 'opening_batch' THEN
        RAISE EXCEPTION 'evidence_intent_opening_target_invalid' USING ERRCODE='23514'; END IF;
    -- 135: GOODS_RECEIPT alone names the goods receipt
    IF (q->>'intent_kind') = 'GOODS_RECEIPT' AND (q->>'target_key') <> 'goods_receipt' THEN
        RAISE EXCEPTION 'evidence_intent_goods_receipt_target_invalid' USING ERRCODE='23514'; END IF;
    -- 144: BANK_PAYMENT alone names the bank payment
    IF (q->>'intent_kind') = 'BANK_PAYMENT' AND (q->>'target_key') <> 'bank_payment' THEN
        RAISE EXCEPTION 'evidence_intent_bank_payment_target_invalid' USING ERRCODE='23514'; END IF;
    -- 138: STOCK_SHEET alone names a stock sheet
    IF (q->>'intent_kind') = 'STOCK_SHEET' AND (q->>'target_key') <> 'stock_sheet' THEN
        RAISE EXCEPTION 'evidence_intent_stock_sheet_target_invalid' USING ERRCODE='23514'; END IF;
    -- 158: CASH_COUNT alone names the cash count
    IF (q->>'intent_kind') = 'CASH_COUNT' AND (q->>'target_key') <> 'cash_count' THEN
        RAISE EXCEPTION 'evidence_intent_cash_count_target_invalid' USING ERRCODE='23514'; END IF;
    -- every RULE_DEFINITION target except the two 053 families and the B04 S1 chart family (account_definition_ref, 067) goes through the
    -- single admission point (pol.typed_definition_admission)
    IF (q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') NOT IN ('APPROVAL','method_version_ref','account_definition_ref')
       AND pol.typed_definition_admission(q->>'target_key') IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: OpenEvidenceIntent RULE_DEFINITION target %; %; MC04 combined ruling 2026-12-11 s5.2 (B03-PRE-B04-E2-TR)',
            q->>'target_key', pol.typed_definition_admission(q->>'target_key') USING ERRCODE='55000'; END IF;
    -- CAPABILITY_BLUEPRINT, method_version_ref, the four HW1 families and (105) OPENING_IMPORT are consumed only inside a live synthetic
    -- isolation context (053 B-2, 065 HW1, 106 StageOpening r1); outside it an intent would be a dead end (MC04 1yIAjyfw A5), so it is HELD
    -- before authority, like its consumer.
    IF ((q->>'intent_kind') IN ('CAPABILITY_BLUEPRINT','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','STOCK_SHEET','CASH_COUNT') OR ((q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') <> 'APPROVAL'))
       AND sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: OpenEvidenceIntent % / % has no admitted consumer outside a live synthetic isolation context (B-2); re-entry: the consumer''s own non-synthetic admission',
            q->>'intent_kind', q->>'target_key' USING ERRCODE='55000'; END IF;
    h := ops.flat_evidence_hash(q);
    -- 3. authority at the intent scope, context, admission
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'OpenEvidenceIntent');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('OpenEvidenceIntent');
    -- 4. key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'OpenEvidenceIntent',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pi FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.source_receipt_id=prior.id;
        RETURN QUERY SELECT pi.id, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.evidence_intent' AND r.subject_id=pi.id
               AND r.action_key='OpenEvidenceIntent'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 5. domain: one intent per (tenant, scope, kind, key); a live expiry; an OPENING_IMPORT intent sits at a current ENTITY scope (its
    --    legal entity is the opening batch's entity, 106)
    IF (q->>'intent_kind') = 'OPENING_IMPORT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY') THEN
        RAISE EXCEPTION 'evidence_intent_opening_scope_not_entity' USING ERRCODE='23514'; END IF;
    -- 135: a goods receipt is recorded where the goods arrive, at a current SITE scope
    IF (q->>'intent_kind') = 'GOODS_RECEIPT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_goods_receipt_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 144: a bank payment belongs to the legal entity that holds the account, at a current ENTITY scope
    IF (q->>'intent_kind') = 'BANK_PAYMENT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY') THEN
        RAISE EXCEPTION 'evidence_intent_bank_payment_scope_not_entity' USING ERRCODE='23514'; END IF;
    -- 138: a stock sheet is written where the stock is, at a current SITE scope
    IF (q->>'intent_kind') = 'STOCK_SHEET'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_stock_sheet_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 158: a drawer is counted where it stands, at a current SITE scope
    IF (q->>'intent_kind') = 'CASH_COUNT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_cash_count_scope_not_site' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent:'||p_tenant::text||':'||sc::text||':'||(q->>'intent_kind')||':'||(q->>'intent_key'), 0));
    IF EXISTS (SELECT FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.scope_id=sc AND i.intent_kind=q->>'intent_kind'
               AND i.intent_key=q->>'intent_key') THEN
        RAISE EXCEPTION 'evidence_intent_key_exists' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    IF ex <= at THEN RAISE EXCEPTION 'evidence_intent_expiry_not_future' USING ERRCODE='23514'; END IF;
    res := jsonb_build_object('intent_id', iid);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.evidence_intent',iid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'OpenEvidenceIntent',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.11-part02-e10-design-candidate',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_intent (id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,
        source_receipt_id,occurrence_id,origin_actor_id,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at,recorded_at,source_payload,source_result)
      VALUES (iid,p_tenant,sc,q->>'intent_kind',q->>'intent_key',q->>'target_key',q->>'version_key',q->>'target_digest',ex,
        rcp,occ,w.actor_id,'ops.evidence_intent',iid::text,at,at,at,q,
        (SELECT c.native_evidence_result FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.id=rcp));
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'OpenEvidenceIntent', 'ops.evidence_intent', iid, h::char(64));
    RETURN QUERY SELECT iid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. C/299 RegisterEvidenceArtifact: the 151 body + the cash count sheet
CREATE OR REPLACE FUNCTION api.register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; ps jsonb; opening boolean; note boolean; bank boolean; sheet boolean; cash boolean; pk text; psk text;
        ik text; act text; v text;
        sc uuid; aid uuid; b bytea; cap timestamptz; it ops.evidence_intent; w record; prior ops.command_receipt; src jsonb; h text; res jsonb;
        at timestamptz; s bigint; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); prov uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL
          AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'kind') COLLATE "C" ~ '^[A-Z_]{1,64}$' AND (q->>'subject_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND (q->>'subject_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'expected_content_hash') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_artifact_request_invalid' USING ERRCODE='23514'; END IF;
    IF (q->>'kind', q->>'subject_kind') IN (('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / % is a 0.24r original pair; no native producer is admitted in B02 or B03 (only synthetic fixtures write it); re-entry MC04 19:53 Q-1: one native writer per admitted pair, in its own slice with its K-3 handover',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    -- 105: the RD-082 opening pair joins the RULE_DEFINITION pair; 135: the goods receipt note joins them; 144: the bank payment advice too; 151: the stock sheet; 158: the cash count sheet; PARTY_CONSENT_EVIDENCE / PARTY and every other subject keep this hold
    IF (q->>'kind', q->>'subject_kind') NOT IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),
                                               ('GOODS_RECEIPT_NOTE','GOODS_RECEIPT_INTENT'),('BANK_PAYMENT_ADVICE','BANK_PAYMENT_INTENT'),('STOCK_SHEET','STOCK_SHEET_INTENT'),('CASH_COUNT_SHEET','CASH_COUNT_INTENT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / %; re-entry MC04 19:53 Q-1(c): RD-082 held-contract admission listing only OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and PARTY_CONSENT_EVIDENCE / PARTY on the versioned 0.24r addendum; every other subject 55000 before writes',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    opening := q->>'kind' = 'OPENING_SOURCE_DOCUMENT'; note := q->>'kind' = 'GOODS_RECEIPT_NOTE'; bank := q->>'kind' = 'BANK_PAYMENT_ADVICE'; sheet := q->>'kind' = 'STOCK_SHEET'; cash := q->>'kind' = 'CASH_COUNT_SHEET';
    ps := CASE WHEN opening THEN ops.opening_source_schema() WHEN note THEN ops.goods_receipt_note_schema() WHEN bank THEN ops.bank_payment_advice_schema() WHEN sheet THEN ops.stock_sheet_schema() WHEN cash THEN ops.cash_count_sheet_schema() ELSE ops.rule_definition_pair_schema() END;
    pk := ps->>'kind'; psk := ps->>'subject_kind'; act := ps->>'authority_action';
    ik := CASE WHEN opening THEN 'OPENING_IMPORT' WHEN note THEN 'GOODS_RECEIPT' WHEN bank THEN 'BANK_PAYMENT' WHEN sheet THEN 'STOCK_SHEET' WHEN cash THEN 'CASH_COUNT' ELSE 'RULE_DEFINITION' END;
    -- HW4 / 105: 1. structure: exactly the eight flat strings and content_base64
    ok := (SELECT count(*) FROM jsonb_object_keys(q)) = 9
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE e.key NOT IN ('scope_id','kind','subject_kind','subject_id','quarantined_object_ref',
                          'expected_content_hash','captured_at','source_description','content_base64') OR jsonb_typeof(e.value) <> 'string')
          AND char_length(q->>'source_description') BETWEEN 1 AND 4000
          AND (q->>'quarantined_object_ref') COLLATE "C" ~ ('^'||p_tenant::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
    IF ok THEN
        BEGIN
            cap := (q->>'captured_at')::timestamptz; b := decode(q->>'content_base64', 'base64');
            ok := isfinite(cap) AND ops.evidence_time_matches(q->>'captured_at', cap) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_artifact_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; aid := split_part(q->>'quarantined_object_ref', '/', 2)::uuid;
    -- 2. hold before authority: synthetic only
    IF sas.live_synthetic_marker() IS NULL THEN
        IF opening THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT (c21.opening-source.synthetic.r1) is synthetic-only; a real opening source document stays HELD (RD-082 opening pair admitted synthetic-only, Control CORE10_Q_BATON_CONTROL_3 C3-08 D1)'
                USING ERRCODE='55000'; END IF;
        IF note THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact GOODS_RECEIPT_NOTE / GOODS_RECEIPT_INTENT (c25.goods-receipt-note.synthetic.r1) is synthetic-only (K-149 (3)); a real delivery note stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF bank THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact BANK_PAYMENT_ADVICE / BANK_PAYMENT_INTENT (c261.bank-payment-advice.synthetic.r1) is synthetic-only (K-145 (6)); a real bank document stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF sheet THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact STOCK_SHEET / STOCK_SHEET_INTENT (e5.stock-sheet.synthetic.r1) is synthetic-only (K-152 (3)); a real stock sheet stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF cash THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact CASH_COUNT_SHEET / CASH_COUNT_INTENT (c201.cash-count-sheet.synthetic.r1) is synthetic-only (K-146 (2)); a real count sheet stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact RULE_DEFINITION_DOCUMENT / RULE_DEFINITION_INTENT (mc04.rule-definition-pair.synthetic.r1) is synthetic-only; real evidence bytes are OA-R5'
            USING ERRCODE='55000'; END IF;
    -- 3. content: size, media, digest (no caller-generated review or evidence id); the opening pair: the r1 format (Q4)
    IF octet_length(b) NOT BETWEEN 1 AND (ps->>'max_bytes')::int THEN RAISE EXCEPTION 'evidence_artifact_size_invalid' USING ERRCODE='23514'; END IF;
    IF encode(sha256(b), 'hex') <> q->>'expected_content_hash' THEN RAISE EXCEPTION 'evidence_artifact_content_mismatch' USING ERRCODE='23514'; END IF;
    IF opening THEN
        v := ops.opening_source_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'opening_source_document_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF note THEN
        v := ops.goods_receipt_note_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'goods_receipt_note_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF bank THEN
        v := ops.bank_payment_advice_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'bank_payment_advice_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF sheet THEN
        v := ops.stock_sheet_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'stock_sheet_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF cash THEN
        v := ops.cash_count_sheet_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'cash_count_sheet_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSE
        BEGIN ok := jsonb_typeof(convert_from(b, 'UTF8')::jsonb) = 'object'; EXCEPTION WHEN OTHERS THEN ok := false; END;
        IF NOT ok THEN RAISE EXCEPTION 'evidence_artifact_media_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    -- 4. authority at the scope (successor key per pair; the K-1 RegisterEvidenceArtifact row stays HELD), context, admission
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, act);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission(act);
    src := jsonb_build_object('scope_id',sc,'kind',pk,'subject_kind',psk,'subject_id',q->>'subject_id',
        'quarantined_object_ref',q->>'quarantined_object_ref','expected_content_hash',q->>'expected_content_hash','captured_at',q->>'captured_at',
        'source_description',q->>'source_description');
    h := ops.flat_evidence_hash(src);
    -- 5. key lock and replay (same actor, same payload)
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_artifact.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterEvidenceArtifact',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'artifact_id')::uuid, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.evidence_artifact'
               AND r.subject_id=(prior.result_projection->>'artifact_id')::uuid AND r.action_key='RegisterEvidenceArtifact'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 6. the intent: same tenant and scope, the pair's intent kind, live, digest bound, (RULE_DEFINITION) family admitted, not yet consumed
    --    (one artifact per intent)
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.consume:'||p_tenant::text||':'||(q->>'subject_id'), 0));
    SELECT * INTO it FROM ops.evidence_intent i WHERE (i.tenant_id,i.id,i.scope_id)=(p_tenant,(q->>'subject_id')::uuid,sc) AND i.intent_kind=ik;
    IF NOT FOUND THEN RAISE EXCEPTION 'evidence_intent_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    IF it.expires_at <= at THEN RAISE EXCEPTION 'evidence_intent_expired' USING ERRCODE='23514'; END IF;
    IF it.target_digest <> q->>'expected_content_hash' THEN RAISE EXCEPTION 'evidence_intent_digest_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT opening AND NOT note AND NOT bank AND NOT sheet AND NOT cash AND it.target_key <> 'method_version_ref' AND (it.target_key = 'APPROVAL' OR pol.typed_definition_admission(it.target_key) IS NOT NULL) THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: RegisterEvidenceArtifact for target %; %', it.target_key,
            coalesce(pol.typed_definition_admission(it.target_key), 'the 053 chain keeps its own evidence') USING ERRCODE='55000'; END IF;
    IF NOT opening AND it.target_key = 'method_version_ref' THEN   -- K-160 (1): exactly the document its version calls for
        v := pol.method_document_violation(b, it.version_key);
        IF v = 'HELD' THEN
            RAISE EXCEPTION 'HELD: VALUATION_METHOD_HELD: only MOVING_AVERAGE is admitted as the stock valuation method; re-entry Q-077 (another method with its reviewed engine)' USING ERRCODE='55000'; END IF;
        IF v IS NOT NULL THEN RAISE EXCEPTION 'method_definition_parameters_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    IF EXISTS (SELECT FROM ops.artifact_provenance p WHERE p.tenant_id=p_tenant AND p.subject_ref=it.id) THEN
        RAISE EXCEPTION 'evidence_intent_already_consumed' USING ERRCODE='23505'; END IF;
    IF cap > at OR cap < it.recorded_at - interval '1 day' THEN RAISE EXCEPTION 'evidence_artifact_capture_time_invalid' USING ERRCODE='23514'; END IF;
    -- 7. write: occurrence, receipt (0.24r wire), artifact, provenance, typed subject, audit
    res := jsonb_build_object('artifact_id', aid, 'content_hash', q->>'expected_content_hash', 'status', 'QUARANTINED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.evidence_artifact',aid::text,h,w.actor_id,cap,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterEvidenceArtifact',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.24r-evidence-pair-design',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_artifact (id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES (aid,p_tenant,1,at,at,q->>'quarantined_object_ref',q->>'expected_content_hash','application/json',cap,'QUARANTINED',b);
    INSERT INTO ops.artifact_provenance (id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES (prov,p_tenant,aid,sc,rcp,pk,psk,it.id,q->>'expected_content_hash','QUARANTINED',src);
    IF opening THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,opening_import_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF note THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,goods_receipt_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF bank THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,bank_payment_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF sheet THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,stock_sheet_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF cash THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,cash_count_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSE
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,rule_definition_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterEvidenceArtifact', 'ops.evidence_artifact', aid, h::char(64));
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. what both commands share
-- the SITE scope a sheet was registered at, and its site; nothing for anything else
CREATE FUNCTION api._cash_sheet_scope(p_tenant uuid, p_artifact uuid) RETURNS TABLE (scope_id uuid, site_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT r.id, r.site_id FROM ops.artifact_provenance p JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id AND r.scope_kind = 'SITE'
     WHERE p.tenant_id = p_tenant AND p.artifact_id = p_artifact AND p.kind = 'CASH_COUNT_SHEET'
$$;
-- Refusals: 23514 cash_sheet_mismatch (DETAIL the first field that differs), 23505 cash_sheet_used.
CREATE FUNCTION api._require_cash_sheet(p_tenant uuid, p_artifact uuid, p_command text, p_facts jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE doc jsonb; said jsonb; k text;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_sheet:' || p_tenant::text || ':' || p_artifact::text, 0));
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb INTO doc FROM ops.evidence_artifact a WHERE a.tenant_id = p_tenant AND a.id = p_artifact;
    IF doc->>'command' IS DISTINCT FROM p_command THEN RAISE EXCEPTION 'cash_sheet_mismatch' USING ERRCODE='23514', DETAIL='command'; END IF;
    said := api._cash_sheet_facts(p_command, doc->'request');
    SELECT x INTO k FROM jsonb_object_keys(said || p_facts) x WHERE said->x IS DISTINCT FROM p_facts->x ORDER BY x COLLATE "C" LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'cash_sheet_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
    IF EXISTS (SELECT FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.evidence_id = p_artifact) OR EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.evidence_id = p_artifact)
       OR EXISTS (SELECT FROM pay.cash_custody c WHERE c.tenant_id = p_tenant AND c.evidence_ref = p_artifact) THEN
        RAISE EXCEPTION 'cash_sheet_used' USING ERRCODE='23505'; END IF;
END $$;

-- ---------------------------------------------------------------- 7. the posting of a counted difference: what is approved
-- p_request: the canonical C-201 request of a POST_DIFFERENCE. Everything that would refuse the posting is said here, before anybody is asked to approve it.
-- Result: {cash_shift_id, close_event_id, entity_id, custodian_id, counted_by, sheet_by, counted, expected, difference, amount, currency, over_short_account_id, effect_digest}.
-- Refusals, in this order: 23503 cash_shift_none; 23514 cash_shift_state; 23514 cash_difference_other_count (DETAIL the field that is not the closing count's);
--   23505 cash_difference_already_posted; 23514 cash_difference_zero; 23514 cash_difference_not_enforceable; 55000 HELD: ACCOUNT_ROLE_UNASSIGNED (130).
CREATE FUNCTION api._cash_difference_plan(p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request->'request'; sid uuid := (p_request->>'cash_shift_id')::uuid; pos jsonb; c record; bad text; diff numeric; amt text; plan jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||(q->>'custodian_id'), 0));
    IF NOT EXISTS (SELECT FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.id = sid AND s.site_id = (q->>'site_id')::uuid AND s.custodian_id = (q->>'custodian_id')::uuid) THEN
        RAISE EXCEPTION 'cash_shift_none' USING ERRCODE='23503'; END IF;
    pos := api._cash_shift_position(p_tenant, sid);
    IF pos->>'state' <> 'CLOSED' THEN RAISE EXCEPTION 'cash_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
    SELECT e.* INTO c FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = sid AND e.kind = 'CLOSE';
    bad := CASE WHEN c.evidence_id <> (q->>'evidence_id')::uuid THEN 'evidence_id' WHEN c.actual_at <> (q->>'actual_at')::timestamptz THEN 'actual_at' WHEN c.currency <> q->>'currency' THEN 'currency' END;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'cash_difference_other_count' USING ERRCODE='23514', DETAIL=bad; END IF;
    IF (pos->>'difference_posted')::boolean THEN RAISE EXCEPTION 'cash_difference_already_posted' USING ERRCODE='23505'; END IF;
    diff := c.counted_amount - c.expected_amount; amt := trim_scale(abs(diff))::text;
    IF diff = 0 THEN RAISE EXCEPTION 'cash_difference_zero' USING ERRCODE='23514'; END IF;
    IF amt COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'cash_difference_not_enforceable' USING ERRCODE='23514'; END IF;
    plan := jsonb_build_object('cash_shift_id', sid, 'close_event_id', c.id, 'entity_id', pos->>'entity_id', 'custodian_id', q->>'custodian_id', 'counted_by', c.actor_id, 'sheet_by', (SELECT p.origin_actor_id FROM ops.artifact_provenance p WHERE p.tenant_id = p_tenant AND p.artifact_id = c.evidence_id),
              'counted', trim_scale(c.counted_amount)::text, 'expected', trim_scale(c.expected_amount)::text, 'difference', trim_scale(diff)::text, 'amount', amt, 'currency', pos->>'currency',
              'over_short_account_id', api._account_role_at(p_tenant, (pos->>'entity_id')::uuid, (pos->>'business_id')::uuid, 'CASH_OVER_SHORT', clock_timestamp()));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN plan || jsonb_build_object('effect_digest', api._payload_hash(jsonb_build_object('action', 'ManageCashShift', 'contract', 'c201.manage-cash-shift.synthetic.r1', 'tenant_id', p_tenant) || plan));
END $$;

-- 134's api._approved_request, but among the valid approvals of the same effect one without a vote of p_people comes first: a later approval that an involved person
-- voted on must not hide a sound one. The caller still refuses when only such a one is left.
CREATE FUNCTION api._approved_request_without(p_tenant uuid, p_scope uuid, p_action text, p_actor uuid, p_amount text, p_currency text, p_digest text, p_people uuid[]) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT r.id FROM pol.action_request r
      LEFT JOIN LATERAL pol.effective_approval_settings(p_tenant, p_scope, p_action, clock_timestamp()) s ON true
     WHERE r.tenant_id = p_tenant AND r.scope_id = p_scope AND r.action_key = p_action AND r.state = 'APPROVED'
       AND r.payload->>'effect_digest' = p_digest AND r.payload->>'amount' = p_amount
     ORDER BY coalesce(pol.effect_approval_valid(p_tenant, p_scope, p_action, r.id, p_digest, p_amount, p_currency, s.policy_version_id, p_actor,
                                                 (s.parameters->>'expiry_minutes')::integer, true, clock_timestamp()), false) DESC,
              EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = r.id AND d.decision = 'APPROVE' AND d.reviewer_id = ANY (p_people)),
              r.created_at DESC, r.id LIMIT 1
$$;

-- ---------------------------------------------------------------- 8. C-201 ManageCashShift
-- Result: result_id (the shift), command_receipt_id, audit_seq, replayed. The stored projection holds the 156 answer beside the request's own fields.
-- Refusals, in this order: 23514 manage_cash_shift_request_invalid (the frame), 23514 cash_shift_request_invalid (DETAIL the field); 55000 HELD: SYNTHETIC_CONTEXT_REQUIRED,
--   HELD: tenant not ACTIVE; 42501 (an unknown sheet, a sheet of another site, no right at the site); the stored result, or 23505; then
--   POST_DIFFERENCE: the plan's own (7), C1E01 (no approval of exactly this), 23514 cash_shift_same_person, C1E03 and 055/056's own, 156's own;
--   the others: 23514 cash_sheet_mismatch, 23505 cash_sheet_used, OPEN: 23514 cash_shift_not_your_drawer, 55000 HELD: ACCOUNT_ROLE_UNASSIGNED, 23514 cash_shift_account_changed; 156's own.
CREATE OR REPLACE FUNCTION api.manage_cash_shift(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); m jsonb; q jsonb; act text; h char(64); sh record; root uuid; w record; prior ops.command_receipt; plan jsonb; no uuid[]; reqid uuid; v record; e record;
        st record; basis jsonb := '{}'; out jsonb; at timestamptz; s bigint; res jsonb; sid uuid; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'manage_cash_shift_request_invalid' USING ERRCODE='23514'; END IF;
    m := api._manage_cash_shift_request(p_request); q := m->'request'; act := q->>'action';
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ManageCashShift acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ManageCashShift', 'tenant_id', p_tenant) || m);
    -- authority at the site the sheet was registered at, which is the site of the request; anything else is refused as authority, in the same words
    -- (the DETAIL of 051 still tells a caller without the right that the sheet exists in this tenant, as in 136 and 142 to 146: K-164)
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO sh FROM api._cash_sheet_scope(p_tenant, (q->>'evidence_id')::uuid);
    IF sh.site_id IS DISTINCT FROM (q->>'site_id')::uuid THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sh.scope_id, 'ManageCashShift');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ManageCashShift');
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_shift.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ManageCashShift', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sh.scope_id THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'cash_shift_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.occurrence_id = prior.occurrence_id AND a.action_key = 'ManageCashShift'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF act = 'POST_DIFFERENCE' THEN
        plan := api._cash_difference_plan(p_tenant, m);
        PERFORM api._aud_context(p_tenant);
        root := mdm._tenant_root(p_tenant);
        -- the custodian, who closed, who registered the sheet, who asks: a vote of any of them does not count here
        no := ARRAY[w.actor_id, (plan->>'custodian_id')::uuid, (plan->>'counted_by')::uuid, (plan->>'sheet_by')::uuid];
        reqid := api._approved_request_without(p_tenant, root, 'ManageCashShift', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest', no);
        IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
        SELECT (array_agg(d.reviewer_id ORDER BY d.created_at DESC, d.id))[1] AS approver,
               bool_or(d.reviewer_id = ANY (no)) AS involved INTO v
          FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = reqid AND d.decision = 'APPROVE';
        IF v.involved IS NOT FALSE THEN RAISE EXCEPTION 'cash_shift_same_person' USING ERRCODE='23514', DETAIL='approval'; END IF;
        SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ManageCashShift', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
        PERFORM api._aud_context(p_tenant);
    ELSE
        PERFORM api._require_cash_sheet(p_tenant, (q->>'evidence_id')::uuid, 'ManageCashShift', q - 'evidence_id' || jsonb_build_object('cash_shift_id', m->'cash_shift_id'));
        IF act = 'OPEN' THEN
            IF w.actor_id <> (q->>'custodian_id')::uuid THEN RAISE EXCEPTION 'cash_shift_not_your_drawer' USING ERRCODE='23514'; END IF;
            SELECT be.entity_id, be.business_id INTO st FROM org.site x JOIN org.business_entity be ON be.tenant_id = x.tenant_id AND be.business_id = x.business_id AND be.association_period @> (q->>'actual_at')::timestamptz
             WHERE x.tenant_id = p_tenant AND x.id = sh.site_id;
            IF NOT FOUND THEN RAISE EXCEPTION 'cash_shift_site_state' USING ERRCODE='23514'; END IF;
            basis := jsonb_build_object('cash_ledger_account_id', api._account_role_at(p_tenant, st.entity_id, st.business_id, 'CASH_ON_HAND', (q->>'actual_at')::timestamptz));
            -- a date before a change of the role would fix a shop on the account that the business has left
            IF basis->>'cash_ledger_account_id' <> api._account_role_at(p_tenant, st.entity_id, st.business_id, 'CASH_ON_HAND', clock_timestamp())::text THEN
                RAISE EXCEPTION 'cash_shift_account_changed' USING ERRCODE='23514'; END IF;
            PERFORM api._aud_context(p_tenant);
        ELSIF m->>'cash_shift_id' IS NOT NULL THEN basis := jsonb_build_object('cash_shift_id', m->>'cash_shift_id'); END IF;
    END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.cash_shift',occ::text,h,w.actor_id,(q->>'actual_at')::timestamptz,at,'RECORDED');
    IF act = 'POST_DIFFERENCE' THEN
        out := api._post_cash_count_difference(p_tenant, occ, v.approver, e.policy_version_id, jsonb_build_object('cash_shift_id', m->>'cash_shift_id', 'evidence_id', q->>'evidence_id'),
                 jsonb_build_object('over_short_account_id', plan->>'over_short_account_id'));
    ELSE out := api._record_cash_shift_action(p_tenant, occ, w.actor_id, jsonb_strip_nulls(q), basis); END IF;
    PERFORM api._aud_context(p_tenant);
    sid := (out->>'cash_shift_id')::uuid;
    res := q || coalesce(plan, '{}'::jsonb) || (out - 'replayed') || jsonb_build_object('contract', 'c201.manage-cash-shift.synthetic.r1');
    IF act = 'POST_DIFFERENCE' THEN res := res || jsonb_build_object('enforcement_id', e.enforcement_id, 'approval_request_id', reqid, 'approved_by', v.approver, 'policy_version_id', e.policy_version_id); END IF;
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ManageCashShift',p_idempotency_key,h,'RECORDED',w.actor_id,sh.scope_id,'c201.manage-cash-shift.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sh.scope_id, w.actor_id, occ, 'ManageCashShift', 'pay.cash_shift', sid, h);
    RETURN QUERY SELECT sid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 9. C-052 RecordCashHandover
-- Result: result_id (the custody row), command_receipt_id, audit_seq, replayed.
-- Refusals, in this order: 23514 record_cash_handover_request_invalid (the frame), 23514 cash_handover_request_invalid (DETAIL the field); 55000 HELD: SYNTHETIC_CONTEXT_REQUIRED,
--   HELD: tenant not ACTIVE; 42501 (an unknown sheet, no right at its site); the stored result, or 23505; 23514 cash_sheet_mismatch, 23505
--   cash_sheet_used; 23514 cash_handover_not_a_party; 23503 cash_handover_party_not_here (DETAIL from / to: not a place of this site and not a person with a
--   running drawer here, whatever else it may be); 156's own.
CREATE OR REPLACE FUNCTION api.record_cash_handover(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sh record; w record; prior ops.command_receipt; k text; out jsonb; at timestamptz; s bigint; res jsonb; cid uuid;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_cash_handover_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._cash_handover_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordCashHandover acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordCashHandover', 'tenant_id', p_tenant, 'request', q));
    -- authority at the site the sheet was registered at; an unknown sheet is refused as authority, in the same words (see 8)
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO sh FROM api._cash_sheet_scope(p_tenant, (q->'evidence_ids'->>0)::uuid);
    IF sh.scope_id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sh.scope_id, 'RecordCashHandover');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordCashHandover');
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custody.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordCashHandover', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sh.scope_id THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'custody_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.occurrence_id = prior.occurrence_id AND a.action_key = 'RecordCashHandover'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM api._require_cash_sheet(p_tenant, (q->'evidence_ids'->>0)::uuid, 'RecordCashHandover', q - 'evidence_ids');
    IF w.actor_id::text NOT IN (q->>'from_custodian_id', q->>'to_custodian_id') THEN RAISE EXCEPTION 'cash_handover_not_a_party' USING ERRCODE='23514'; END IF;
    -- both holders at this site, read under the engine's own locks in its own order: what it finds next is what was found here
    FOR k IN SELECT x FROM unnest(ARRAY[q->>'from_custodian_id', q->>'to_custodian_id']) x ORDER BY x COLLATE "C" LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||k, 0));
    END LOOP;
    SELECT x.side INTO k FROM (VALUES (1, 'from', (q->>'from_custodian_id')::uuid), (2, 'to', (q->>'to_custodian_id')::uuid)) x(n, side, id)
     WHERE NOT EXISTS (SELECT FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = x.id AND l.site_id = sh.site_id)
       AND NOT EXISTS (SELECT FROM pay.cash_shift c WHERE c.tenant_id = p_tenant AND c.custodian_id = x.id AND c.site_id = sh.site_id
                          AND NOT EXISTS (SELECT FROM pay.cash_shift_event v WHERE v.tenant_id = p_tenant AND v.shift_id = c.id AND v.kind = 'CLOSE')) ORDER BY x.n LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'cash_handover_party_not_here' USING ERRCODE='23503', DETAIL=k; END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.cash_custody',occ::text,h,w.actor_id,(q->>'actual_at')::timestamptz,at,'RECORDED');
    out := api._record_cash_handover(p_tenant, occ, w.actor_id, jsonb_strip_nulls(q), sh.site_id);
    PERFORM api._aud_context(p_tenant);
    cid := (out->>'custody_id')::uuid;
    res := q || (out - 'replayed') || jsonb_build_object('site_id', sh.site_id, 'state', 'RECORDED', 'contract', 'c52.record-cash-handover.synthetic.r1');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordCashHandover',p_idempotency_key,h,'RECORDED',w.actor_id,sh.scope_id,'c52.record-cash-handover.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sh.scope_id, w.actor_id, occ, 'RecordCashHandover', 'pay.cash_custody', cid, h);
    RETURN QUERY SELECT cid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 10. ownership: the helpers are private
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('_manage_cash_shift_request','_cash_sheet_facts','_cash_sheet_scope','_require_cash_sheet','_cash_difference_plan','_approved_request_without') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;
REVOKE ALL ON FUNCTION ops.cash_count_sheet_schema(), ops.cash_count_sheet_violation(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.cash_count_sheet_schema(), ops.cash_count_sheet_violation(bytea) TO c10_definer;

-- ---------------------------------------------------------------- 11. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('ManageCashShift', 'manage_cash_shift', '074', '158');
SELECT iam._promote_grantable_action('RecordCashHandover', 'record_cash_handover', '074', '158');
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RegisterCashCountEvidence','NONMONETARY','register_evidence_artifact','158','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ManageCashShift','MANDATORY','{manage_cash_shift}','158',
     'B04 W4 C-201 ManageCashShift r1 (K-146, K-155): synthetic-only opening, close, hold, release of a cashier''s drawer and the approved posting of a counted difference'),
    ('RecordCashHandover','MANDATORY','{record_cash_handover}','158','B04 W4 C-052 RecordCashHandover r1 (K-155 (1), (2)): synthetic-only cash handed over between two drawers, or a drawer and a safe, of one site'),
    ('RegisterCashCountEvidence','MANDATORY','{register_evidence_artifact}','158',
     'B04 W4 cash count sheet (Center K-146 (2)): C/299 CASH_COUNT_SHEET / CASH_COUNT_INTENT, synthetic-only c201.cash-count-sheet.synthetic.r1');
