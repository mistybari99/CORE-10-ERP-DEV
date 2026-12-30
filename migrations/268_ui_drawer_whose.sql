-- 268 (lane L4, C10-CONNECT). A drawer says whose it is (C10-REVIEW-2 on #552, 8120216652; C10-SCREENS on #112).
-- Two drawers of one shop opened in the same minute read the same on the page, and the money could be given to the wrong one: then the count of neither agrees.
-- Read only: no table, grant, hold or registry row changes here, and no new right. No amount of a drawer (K-168 (4)).
--   * api.ui_payments_back (265), api.ui_operating_expenses (246), api.ui_supplier_cash (265): every drawer they tell has 'mine' (it is the reader's) and 'part' (what its keeper does in this
--     business, in the words api.ui_business_home uses: OWNER, APPROVER, CLERK, REGISTRAR, CHECKER, or MEMBER for anybody else). No name of a person.
--   * api._ui_member_parts (new, private): the part of each person that has one, once per read and not once per drawer. api._ui_parts (197) reads it there and answers as before.
--   * api._ui_whose (new, private): 'mine' and 'part' of one keeper.
-- K-3: the replaced bodies are checked by hash first. Renumbering: the file name and the '268' in the messages. Tests: tests/app-payments-back, app-expense-back, app-operating-expense, app-supplier-cash.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_parts(uuid,uuid[])')) IS DISTINCT FROM 'b57b1b4675cd8fe4db7ef854bd7d989e47b75d2c6d6aeb835ce07d30730aafd9' THEN
        RAISE EXCEPTION '268 base differs from the reviewed body of api._ui_parts (197)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_payments_back(text,uuid,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '97dd5a156a82c8b4bfee8024e6cc5454fac614aa8ea472182638c2f6d5e29050' THEN
        RAISE EXCEPTION '268 base differs from the reviewed body of api.ui_payments_back (265)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_operating_expenses(text,uuid,uuid,uuid)')) IS DISTINCT FROM '8828c1eeda44c6472e6c107848e9ee15f9091d63db4082dba6fb20ddbf89a4a2' THEN
        RAISE EXCEPTION '268 base differs from the reviewed body of api.ui_operating_expenses (246)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_supplier_cash(text,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '7be0ad85bd7b857e7fc06a30368c0f10722bf94de516f2c702222e474dcb19e4' THEN
        RAISE EXCEPTION '268 base differs from the reviewed body of api.ui_supplier_cash (265)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api._ui_member_parts(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    -- the people of the option 'demo members' while it is on, and the Owner, who stays the Owner whatever else they are
    WITH demo AS (SELECT c.result_projection AS r FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.action_key='SetDemoMembers'
                   ORDER BY (c.result_projection->>'revision')::bigint DESC LIMIT 1)
    SELECT coalesce((SELECT jsonb_object_agg(d.r->>k.field, k.part) FROM demo d CROSS JOIN (VALUES ('approver_id','APPROVER'),('clerk_id','CLERK'),('registrar_id','REGISTRAR'),('checker_id','CHECKER')) k(field, part)
                      WHERE d.r->>'state'='ON' AND d.r->>k.field IS NOT NULL), '{}'::jsonb)
           || coalesce((SELECT jsonb_build_object(o.id::text, 'OWNER') FROM iam.workspace_owner(p_tenant) o(id) WHERE o.id IS NOT NULL), '{}'::jsonb)
$$;
REVOKE ALL ON FUNCTION api._ui_member_parts(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api._ui_member_parts(uuid) TO c10_definer;

CREATE FUNCTION api._ui_whose(p_keeper uuid, p_me uuid, p_parts jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object('mine', coalesce(p_keeper=p_me, false), 'part', coalesce(p_parts->>p_keeper::text, 'MEMBER'))
$$;
REVOKE ALL ON FUNCTION api._ui_whose(uuid, uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api._ui_whose(uuid, uuid, jsonb) TO c10_definer;

CREATE OR REPLACE FUNCTION api._ui_parts(p_tenant uuid, p_people uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(jsonb_agg(DISTINCT coalesce(m.d->>p.who::text, 'MEMBER')), '[]'::jsonb)
      FROM (SELECT api._ui_member_parts(p_tenant) AS d) m CROSS JOIN unnest(p_people) p(who)
$$;

CREATE OR REPLACE FUNCTION api.ui_payments_back(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid, p_supplier uuid, p_tender uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := clock_timestamp(); place iam.scope_registry; here uuid; me uuid; parts jsonb; may jsonb; ok_here boolean; ok_root boolean; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'ReverseSupplierPayment'); END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier payments are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_tender IS NOT NULL AND api._ui_supplier_payment_entity(p_tenant, p_tender) IS DISTINCT FROM p_entity THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    here := api._entity_scope(p_tenant, p_entity);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    -- what this person may do: ask (at the root, where the approval stands), and take it back (there and at the legal entity)
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, here, 'ReverseSupplierPayment'); ok_here := true;
    EXCEPTION WHEN insufficient_privilege THEN ok_here := false; END;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), 'ReverseSupplierPayment'); ok_root := true;
    EXCEPTION WHEN insufficient_privilege THEN ok_root := false; END;
    may := jsonb_build_object('ask', ok_root, 'take_back', ok_root AND ok_here);
    PERFORM api._aud_context(p_tenant);
    parts := api._ui_member_parts(p_tenant);
    WITH every AS MATERIALIZED (   -- payments to suppliers out of this legal entity, those that stand and those taken back, each the newest first
        SELECT t.*, r.id AS back_id, r.reversal_case, r.reason, r.actual_at AS back_at, r.created_at AS back_recorded_at, r.tender_id AS back_tender,
               row_number() OVER (PARTITION BY r.id IS NULL ORDER BY coalesce(r.created_at, t.created_at) DESC, t.id) AS n
          FROM pay.tender t LEFT JOIN pay.supplier_payment_reversal r ON r.tenant_id=p_tenant AND r.payment_tender_id=t.id
         WHERE t.tenant_id=p_tenant AND t.direction='OUTFLOW' AND t.party_id IS NOT NULL AND (p_supplier IS NULL OR t.party_id=p_supplier OR t.id=p_tender) AND num_nonnulls(t.expense_account_id, t.refund_of_allocation_id, t.refund_of_advance_id)=0
           AND EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id=p_tenant AND j.occurrence_id=t.occurrence_id AND j.entity_id=p_entity)
    ), told AS MATERIALIZED (
        SELECT e.*, c.site_id, c.custodian_id, c.cash_ledger_account_id, jsonb_build_object('tender_id', e.id, 'supplier_id', e.party_id, 'supplier_label', y.name, 'paid_at', e.actual_at, 'recorded_at', e.created_at, 'paid_from', CASE WHEN c.id IS NULL THEN 'BANK' ELSE 'CASH' END,
                   'bank_reference', e.external_ref, 'account_alias', b.account_alias, 'drawer', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('custodian_id', c.custodian_id, 'site_id', c.site_id, 'site_label', s.name, 'opened_at', c.opened_at) || api._ui_whose(c.custodian_id, me, parts) END,
                   'amount', trim_scale(e.amount)::text, 'currency', e.currency) AS facts
          FROM (SELECT * FROM every WHERE n<=CASE WHEN back_id IS NULL THEN 200 ELSE 100 END OR id=p_tender ORDER BY n, id LIMIT 301) e JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=e.party_id
          LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=e.bank_account_id LEFT JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.id=e.cash_shift_id LEFT JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id
    ), ahead AS MATERIALIZED (   -- what waits with the supplier out of each payment: the rule of api._advance_items (149) and api._open_item_position for all of them at once
        SELECT o.id, sum(i.original_amount-coalesce(u.net, 0)) AS free
          FROM (SELECT t.id, t.occurrence_id AS occ FROM told t WHERE t.back_id IS NULL UNION SELECT t.id, a.occurrence_id FROM told t JOIN fin.open_item_allocation a ON a.tenant_id=p_tenant AND a.tender_id=t.id AND a.original_allocation_id IS NOT NULL WHERE t.back_id IS NULL) o
          JOIN fin.journal j ON j.tenant_id=p_tenant AND j.occurrence_id=o.occ JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.journal_id=j.id AND l.debit_base>0 JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.journal_line_id=l.id
          LEFT JOIN LATERAL (SELECT sum(CASE WHEN x.original_allocation_id IS NULL THEN x.amount ELSE -x.amount END) AS net FROM fin.open_item_allocation x WHERE x.tenant_id=p_tenant AND x.open_item_id=i.id) u ON true GROUP BY o.id
    ), stands AS MATERIALIZED (   -- on_bills: what C-263 can take off first. The rest that is not free paid a later bill
        SELECT t.*, coalesce(f.free, 0) AS free, u.on_bills FROM told t LEFT JOIN ahead f ON f.id=t.id
         CROSS JOIN LATERAL (SELECT coalesce(sum(o.amount), 0) AS on_bills FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.tender_id=t.id AND o.occurrence_id=t.occurrence_id AND o.original_allocation_id IS NULL
                                AND NOT EXISTS (SELECT FROM fin.open_item_allocation r WHERE r.tenant_id=p_tenant AND r.original_allocation_id=o.id)) u
         WHERE t.back_id IS NULL
    ), said AS MATERIALIZED (
        SELECT t.*, t.facts || jsonb_build_object('free', trim_scale(t.free)::text, 'on_bills', trim_scale(t.on_bills)::text, 'used_later', trim_scale(t.amount-t.free-t.on_bills)::text,
                   'why_not', CASE WHEN t.free=t.amount THEN NULL WHEN t.amount-t.free-t.on_bills>0 THEN 'USED_LATER' ELSE 'NOT_FREE' END) AS row FROM stands t
    ), one AS MATERIALIZED (SELECT * FROM stands WHERE id=p_tender AND free=amount
    ), papers AS MATERIALIZED (   -- the bank's documents of money that came in, registered at this legal entity, whose reference nothing bears
        SELECT v.artifact_id, f.created_at, d.doc FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
         WHERE v.tenant_id=p_tenant AND v.scope_id=here AND v.kind='BANK_RETURN_ADVICE' AND NOT pay.bank_reference_in_use(p_tenant, (d.doc->>'bank_account_id')::uuid, d.doc->>'external_ref')
    ), ways AS MATERIALIZED (   -- every request there is for the payment that is named, when it is free, but for the reason
        SELECT w.*, api._ui_payment_back_refusal(p_tenant, NULL, w.request || jsonb_build_object('reason', '-')) AS why FROM (
            SELECT t.id, 'MONEY_BACK' AS way, jsonb_build_object('tender_id', t.id, 'case', 'MONEY_BACK', 'bank_evidence_id', h.artifact_id) AS request,
                   jsonb_build_object('bank_reference', h.doc->'external_ref', 'came_back_at', h.doc->'actual_at', 'registered_at', h.created_at) AS about, h.created_at AS since
              FROM one t JOIN papers h ON (h.doc->>'bank_account_id')::uuid=t.bank_account_id AND (h.doc->>'amount')::numeric=t.amount AND h.doc->>'currency'=t.currency AND (h.doc->>'actual_at')::timestamptz BETWEEN t.actual_at AND at
            UNION ALL
            SELECT t.id, 'MONEY_BACK', jsonb_build_object('tender_id', t.id, 'case', 'MONEY_BACK', 'custodian_id', c.custodian_id), jsonb_build_object('drawer', jsonb_build_object('custodian_id', c.custodian_id, 'site_label', s.name, 'opened_at', c.opened_at) || api._ui_whose(c.custodian_id, me, parts)), c.opened_at
              FROM one t JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.site_id=t.site_id AND api._w4_current_member(p_tenant, c.custodian_id) JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id
             WHERE coalesce((SELECT e.state FROM pay.cash_shift_event e WHERE e.tenant_id=p_tenant AND e.shift_id=c.id ORDER BY e.event_no DESC LIMIT 1), 'OPEN')='OPEN'
            UNION ALL
            SELECT t.id, 'WRITTEN_WRONG', jsonb_build_object('tender_id', t.id, 'case', 'WRITTEN_WRONG', 'evidence_id', t.evidence_id), '{}'::jsonb, t.created_at FROM one t) w
    )
    SELECT jsonb_build_object('as_of', at, 'entity_id', p_entity, 'supplier_id', p_supplier, 'may', may,
        -- the payments that stand. why_not NOT_FREE: its bills come off first (paid_bills); USED_LATER: a part of it paid a later bill, and there is no way back of that yet
        'rows', (SELECT coalesce(jsonb_agg(t.row ORDER BY t.n), '[]'::jsonb) FROM said t WHERE t.n<=200),
        -- the one that is named. 'choices' are whole requests but for the reason, which a person writes. No choice of money that came back: BANK_DOCUMENT, the paper has to be registered first, as 'bank_paper' says; or
        -- NO_DRAWER, none is running at its shop. Both ways are null when the payment is not free; null for a payment that was taken back already
        'payment', (SELECT t.row || jsonb_build_object(
                       'bank_paper', CASE WHEN t.bank_account_id IS NOT NULL THEN jsonb_build_object('scope_id', here, 'bank_account_id', t.bank_account_id, 'amount', trim_scale(t.amount)::text, 'currency', t.currency) END,
                       'money_back', CASE WHEN t.free=t.amount THEN (SELECT jsonb_build_object('why_not', CASE WHEN count(*)=0 THEN CASE WHEN t.bank_account_id IS NULL THEN 'NO_DRAWER' ELSE 'BANK_DOCUMENT' END WHEN count(*) FILTER (WHERE w.why IS NULL)=0 THEN min(w.why) END,
                                'choices', coalesce(jsonb_agg(w.about || jsonb_build_object('why_not', w.why, 'request', CASE WHEN w.why IS NULL THEN w.request END) ORDER BY w.since, w.request::text), '[]'::jsonb)) FROM ways w WHERE w.way='MONEY_BACK') END,
                       'written_wrong', (SELECT jsonb_build_object('why_not', w.why, 'request', CASE WHEN w.why IS NULL THEN w.request END) FROM ways w WHERE w.way='WRITTEN_WRONG')) FROM said t WHERE t.id=p_tender),
        'more_rows', (SELECT count(*)>200 FROM every WHERE back_id IS NULL),
        -- asked for and not carried out yet. 'why_not' is what the command would answer now
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until, 'can_finish', k.can_finish AND NOT z.void AND z.why IS NULL, 'vote_not_counted', z.void,
                       'why_not', z.why, 'supplier_id', e.party_id, 'supplier_label', y.name, 'paid_at', e.actual_at, 'bank_reference', e.external_ref, 'in_cash', e.cash_shift_id IS NOT NULL, 'amount', trim_scale(e.amount)::text, 'currency', e.currency,
                       'came_back', (SELECT jsonb_build_object('bank_reference', d.doc->'external_ref', 'came_back_at', d.doc->'actual_at') FROM ops.evidence_artifact f CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
                                      WHERE f.tenant_id=p_tenant AND f.id=(k.document->>'bank_evidence_id')::uuid),
                       'request', k.document) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                   -- a payment taken back since: its other requests lead nowhere
                   FROM api._ui_open_requests(p_subject, p_tenant, 'ReverseSupplierPayment') k JOIN every e ON e.id=(k.document->>'tender_id')::uuid AND e.back_id IS NULL JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=e.party_id
                   CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'ReverseSupplierPayment', k.document) AS void, api._ui_payment_back_refusal(p_tenant, k.request_id, k.document) AS why) z),
        -- the last hundred that were taken back: which case, why, and where the money came in
        'taken_back', (SELECT coalesce(jsonb_agg(t.facts || jsonb_build_object('reversal_id', t.back_id, 'case', t.reversal_case, 'reason', t.reason, 'back_at', t.back_at, 'taken_back_at', t.back_recorded_at, 'back_reference', g.external_ref,
                       'back_drawer', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('custodian_id', c.custodian_id, 'site_label', s.name, 'opened_at', c.opened_at) || api._ui_whose(c.custodian_id, me, parts) END) ORDER BY t.n), '[]'::jsonb)
                   FROM told t LEFT JOIN pay.tender g ON g.tenant_id=p_tenant AND g.id=t.back_tender LEFT JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.id=g.cash_shift_id LEFT JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id WHERE t.back_id IS NOT NULL AND t.n<=100),
        'more_taken_back', (SELECT count(*)>100 FROM every WHERE back_id IS NOT NULL)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_operating_expenses(p_subject text, p_tenant uuid, p_scope uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; me uuid; parts jsonb; everything boolean; ok boolean; ent uuid; cur text;
        lack text[] := '{}'; r text; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    everything := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT everything AND place.scope_kind IN ('TENANT','SITE') THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'RecordOperatingExpense'); everything := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    -- who may take an expense back or move it must find it here
    FOREACH r IN ARRAY ARRAY['ReverseOperatingExpense','ReclassifyOperatingExpense'] LOOP
        IF NOT everything AND place.scope_kind<>'BUSINESS' THEN
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, r); everything := true;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END IF;
    END LOOP;
    ok := everything;
    IF NOT ok AND place.scope_kind='SITE' THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'RegisterExpenseEvidence'); ok := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: expenses are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- newest first, 100 at a time; the next page starts after the last expense shown, so a new one never shifts a row
    SELECT x.created_at, x.id INTO edge FROM fin.expense_voucher x WHERE x.tenant_id=p_tenant AND x.id=p_after AND everything
       AND (place.site_id IS NULL OR x.site_id=place.site_id) AND (place.business_id IS NULL OR x.business_id=place.business_id)
       AND (place.scope_kind<>'ENTITY' OR EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id=p_tenant AND j.id=x.journal_id AND j.entity_id=place.entity_id));
    IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'expense_unknown' USING ERRCODE='23503'; END IF;
    IF place.scope_kind='SITE' THEN
        SELECT e.id, e.base_currency INTO ent, cur FROM org.site s JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=s.business_id AND be.association_period @> at
          JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=be.entity_id WHERE s.tenant_id=p_tenant AND s.id=place.site_id;
        FOREACH r IN ARRAY ARRAY['SUPPLIER_PAYABLE','OWNER_SUSPENSE'] LOOP
            BEGIN PERFORM api._account_role_at(p_tenant, ent, place.business_id, r, at);
            EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || r; END;
        END LOOP;
        PERFORM api._aud_context(p_tenant);
    END IF;
    parts := api._ui_member_parts(p_tenant);
    WITH sheets AS MATERIALIZED (
        SELECT v.artifact_id, v.origin_actor_id=me AS mine, s.id AS site_id, s.name AS site_name, f.created_at, convert_from(f.object_bytes, 'UTF8')::jsonb->'request' AS said
          FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
          JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
         WHERE v.tenant_id=p_tenant AND v.kind='EXPENSE_VOUCHER' AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id)
           -- at a legal entity: the vouchers on its accounts
           AND (place.scope_kind<>'ENTITY' OR EXISTS (SELECT FROM fin.account k WHERE k.tenant_id=p_tenant AND k.entity_id=place.entity_id
                 AND k.id=(convert_from(f.object_bytes, 'UTF8')::jsonb->'request'->>'expense_account_id')::uuid))
           -- a voucher proves one expense
           AND NOT EXISTS (SELECT FROM fin.expense_voucher x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)),
    named AS MATERIALIZED (
        SELECT h.*, a.account_code, y.name AS party_name, b.account_alias, row_number() OVER (ORDER BY h.created_at DESC, h.artifact_id) AS n FROM sheets h
          LEFT JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=(h.said->>'expense_account_id')::uuid
          LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(h.said->>'party_id')::uuid
          LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(h.said->>'bank_account_id')::uuid
         WHERE everything OR h.mine),
    page AS MATERIALIZED (
        SELECT x.* FROM fin.expense_voucher x WHERE x.tenant_id=p_tenant AND everything AND (place.site_id IS NULL OR x.site_id=place.site_id)
           AND (place.business_id IS NULL OR x.business_id=place.business_id) AND (place.scope_kind<>'ENTITY' OR EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id=p_tenant AND j.id=x.journal_id AND j.entity_id=place.entity_id))
           AND (edge.id IS NULL OR (x.created_at, x.id)<(edge.created_at, edge.id))
         ORDER BY x.created_at DESC, x.id DESC LIMIT 101),
    shown AS (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p)
    SELECT jsonb_build_object(
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('expense_id', x.id, 'site_id', x.site_id, 'site_label', s.name, 'paid_from', x.paid_from, 'expense_account_id', a.id,
                     'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id), 'amount', trim_scale(x.amount)::text, 'currency', x.currency, 'actual_at', x.actual_at, 'recorded_at', x.created_at, 'description', x.description,
                     'party_id', x.party_id, 'party_label', y.name, 'custodian_id', c.custodian_id, 'drawer', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('site_label', s.name, 'opened_at', c.opened_at) || api._ui_whose(c.custodian_id, me, parts) END,
                     'account_alias', b.account_alias, 'external_ref', t.external_ref, 'journal_id', x.journal_id,
                     'mine', x.actor_id=me, 'entity_id', a.entity_id,
                     -- the shop has closed: the right at the legal entity counts
                     'site_closed', g.ended,
                     -- account_code is where the cost stands now. Its moves, first to last: empty when it stands where it was written
                     'moves', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', m.created_at, 'reason', m.reason, 'from_account_code', o.account_code, 'to_account_code', n.account_code) ORDER BY m.step), '[]'::jsonb)
                          FROM fin.expense_reclassification m JOIN fin.account o ON o.tenant_id=p_tenant AND o.id=m.from_account_id JOIN fin.account n ON n.tenant_id=p_tenant AND n.id=m.to_account_id
                         WHERE m.tenant_id=p_tenant AND m.expense_voucher_id=x.id),
                     -- may it go to another expense account ('accounts' below); null once it was taken back
                     'move', CASE WHEN NOT EXISTS (SELECT FROM fin.expense_reversal z WHERE z.tenant_id=p_tenant AND z.expense_voucher_id=x.id)
                         THEN jsonb_build_object('why_not', CASE WHEN a.state<>'ACTIVE' THEN 'ACCOUNT_CLOSED' END) END,
                     -- 172: null, or when and why it was taken back
                     'taken_back', (SELECT jsonb_build_object('at', z.created_at, 'reason', z.reason) FROM fin.expense_reversal z WHERE z.tenant_id=p_tenant AND z.expense_voucher_id=x.id),
                     -- null once it was taken back
                     'take_back', (SELECT t.b || jsonb_build_object('drawers', (SELECT coalesce(jsonb_agg(d.v || api._ui_whose((d.v->>'custodian_id')::uuid, me, parts) ORDER BY d.n), '[]'::jsonb) FROM jsonb_array_elements(t.b->'drawers') WITH ORDINALITY d(v, n)))
                                     FROM (SELECT api._ui_take_back(p_tenant, x.id) AS b) t))
                     -- owed: how much of it is still to be paid
                     || CASE WHEN i.id IS NOT NULL THEN jsonb_build_object('due_date', i.due_date, 'open', CASE WHEN EXISTS (SELECT FROM fin.expense_reversal z WHERE z.tenant_id=p_tenant AND z.expense_voucher_id=x.id) THEN '0' ELSE trim_scale(i.original_amount-coalesce(
                          (SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.open_item_id=i.id), 0))::text END)
                        ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
                   FROM shown x JOIN org.site s ON s.tenant_id=p_tenant AND s.id=x.site_id JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=fin.expense_account_now(p_tenant, x.id)
                   CROSS JOIN LATERAL (SELECT NOT EXISTS (SELECT FROM iam.scope_registry g WHERE g.tenant_id=p_tenant AND g.scope_kind='SITE' AND g.site_id=x.site_id AND (g.valid_to IS NULL OR g.valid_to>at)) AS ended) g
                   LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.party_id LEFT JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=x.tender_id
                   LEFT JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.id=t.cash_shift_id LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=t.bank_account_id
                   LEFT JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=x.open_item_id WHERE x.n<=100),
        'next_after', (SELECT x.id FROM shown x WHERE x.n=100 AND EXISTS (SELECT FROM shown z WHERE z.n=101)),
        -- the newest 200. 'expense' is what the voucher says: with voucher_id it is the whole expense
        'vouchers', (SELECT coalesce(jsonb_agg(jsonb_build_object('voucher_id', h.artifact_id, 'mine', h.mine, 'registered_at', h.created_at, 'site_label', h.site_name, 'account_code', h.account_code, 'account_names', api._account_names(p_tenant, (h.said->>'expense_account_id')::uuid),
                       'party_label', h.party_name, 'account_alias', h.account_alias, 'drawer', api._ui_drawer(p_tenant, h.site_id, (h.said->>'custodian_id')::uuid) || api._ui_whose((h.said->>'custodian_id')::uuid, me, parts),
                       'expense', h.said || jsonb_build_object('voucher_id', h.artifact_id)) ORDER BY h.n), '[]'::jsonb) FROM named h WHERE h.n<=200),
        'more_vouchers', (SELECT count(*)>200 FROM named),
        -- asked for and not recorded yet, while the voucher is still unused
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                       'can_finish', k.can_finish AND NOT z.void, 'vote_not_counted', z.void, 'site_label', h.site_name, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id), 'party_label', y.name, 'account_alias', b.account_alias,
                       'drawer', api._ui_drawer(p_tenant, h.site_id, (k.document->>'custodian_id')::uuid) || api._ui_whose((k.document->>'custodian_id')::uuid, me, parts), 'expense', (k.document-'evidence_id') || jsonb_build_object('voucher_id', k.document->'evidence_id')) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'RecordOperatingExpense') k JOIN sheets h ON h.artifact_id=(k.document->>'evidence_id')::uuid
                     CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'RecordOperatingExpense', k.document) AS void) z
                     JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=(k.document->>'expense_account_id')::uuid
                     LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(k.document->>'party_id')::uuid
                     LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(k.document->>'bank_account_id')::uuid WHERE everything),
        -- asked to be taken back and not taken back yet. 'why_not' says what has changed since: then only a new request helps, or nothing does
        'take_backs', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                       'can_finish', k.can_finish AND NOT z.void AND w.why IS NULL, 'vote_not_counted', z.void, 'why_not', w.why, 'expense_id', x.id, 'site_label', s.name, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id),
                       'description', x.description, 'amount', trim_scale(x.amount)::text, 'currency', x.currency, 'reason', k.document->'reason', 'custodian_id', k.document->'custodian_id',
                       'bank_evidence_id', k.document->'bank_evidence_id', 'bank_return', (SELECT d.v-'bank_evidence_id' FROM jsonb_array_elements(z.now->'bank_returns') d(v) WHERE d.v->>'bank_evidence_id'=k.document->>'bank_evidence_id'),
                       'drawer', api._ui_drawer(p_tenant, x.site_id, (k.document->>'custodian_id')::uuid) || api._ui_whose((k.document->>'custodian_id')::uuid, me, parts)) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'ReverseOperatingExpense') k JOIN fin.expense_voucher x ON x.tenant_id=p_tenant AND x.id=(k.document->>'expense_voucher_id')::uuid
                     CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'ReverseOperatingExpense', k.document) AS void, api._ui_take_back(p_tenant, x.id) AS now) z
                     -- the approval holds for the drawer that was running when it was asked for (172)
                     CROSS JOIN LATERAL (SELECT coalesce(z.now->>'why_not', CASE WHEN x.paid_from='CASH' AND NOT EXISTS (SELECT FROM jsonb_array_elements(z.now->'drawers') d JOIN pay.cash_shift c
                           ON c.tenant_id=p_tenant AND c.site_id=x.site_id AND c.custodian_id=(d->>'custodian_id')::uuid AND c.opened_at=(d->>'opened_at')::timestamptz
                         WHERE d->>'custodian_id'=k.document->>'custodian_id' AND c.created_at<=k.asked_at) THEN 'DRAWER_CHANGED'
                         WHEN x.paid_from='BANK' AND NOT EXISTS (SELECT FROM jsonb_array_elements(z.now->'bank_returns') d(v) WHERE d.v->>'bank_evidence_id'=k.document->>'bank_evidence_id') THEN 'BANK_DOCUMENT_CHANGED' END) AS why) w
                     JOIN org.site s ON s.tenant_id=p_tenant AND s.id=x.site_id JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=fin.expense_account_now(p_tenant, x.id)
                    WHERE everything AND z.now IS NOT NULL AND (place.site_id IS NULL OR x.site_id=place.site_id) AND (place.business_id IS NULL OR x.business_id=place.business_id)
                      AND (place.scope_kind<>'ENTITY' OR EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id=p_tenant AND j.id=x.journal_id AND j.entity_id=place.entity_id))),
        -- asked to be moved to another expense account and not moved yet. An approval holds for the account the cost stood on when it was asked for
        'moves_asked', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                       'can_finish', k.can_finish AND NOT z.void AND w.why IS NULL, 'vote_not_counted', z.void, 'why_not', w.why, 'expense_id', x.id, 'site_label', s.name, 'description', x.description,
                       'amount', trim_scale(x.amount)::text, 'currency', x.currency, 'reason', k.document->'reason', 'from_account_code', a.account_code, 'to_account_code', n.account_code, 'expense_account_id', n.id)
                       ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'ReclassifyOperatingExpense') k JOIN fin.expense_voucher x ON x.tenant_id=p_tenant AND x.id=(k.document->>'expense_voucher_id')::uuid
                     CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'ReclassifyOperatingExpense', k.document) AS void) z
                     JOIN org.site s ON s.tenant_id=p_tenant AND s.id=x.site_id JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=fin.expense_account_now(p_tenant, x.id)
                     JOIN fin.account n ON n.tenant_id=p_tenant AND n.id=(k.document->>'expense_account_id')::uuid
                     CROSS JOIN LATERAL (SELECT CASE WHEN EXISTS (SELECT FROM fin.expense_reclassification m WHERE m.tenant_id=p_tenant AND m.expense_voucher_id=x.id AND m.created_at>k.asked_at) THEN 'MOVED_SINCE'
                           WHEN a.state<>'ACTIVE' OR NOT api._ui_expense_account(p_tenant, n.id, x.currency) THEN 'ACCOUNT_CLOSED' END AS why) w
                    WHERE everything AND NOT EXISTS (SELECT FROM fin.expense_reversal q WHERE q.tenant_id=p_tenant AND q.expense_voucher_id=x.id) AND (place.site_id IS NULL OR x.site_id=place.site_id) AND (place.business_id IS NULL OR x.business_id=place.business_id)
                      AND (place.scope_kind<>'ENTITY' OR EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id=p_tenant AND j.id=x.journal_id AND j.entity_id=place.entity_id))),
        -- where a cost of this list may be moved: the expense accounts of its legal entity, in its currency (null: any)
        'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('entity_id', a.entity_id, 'expense_account_id', a.id, 'account_code', a.account_code, 'currency', a.currency) ORDER BY a.entity_id, a.account_code, a.id), '[]'::jsonb)
                       FROM fin.account a WHERE a.tenant_id=p_tenant AND everything AND api._ui_expense_account(p_tenant, a.id, coalesce(a.currency, ''))
                        AND a.entity_id IN (SELECT j.entity_id FROM shown x JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=x.journal_id WHERE x.n<=100)),
        -- the bank's papers of money that came back which no cost has used yet, newest 50: one with a wrong amount fits no cost, and is seen only here
        'bank_returns', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_evidence_id', h.artifact_id, 'registered_at', h.created_at, 'account_alias', h.account_alias) || (h.doc-'schema'-'label') ORDER BY h.created_at DESC, h.artifact_id), '[]'::jsonb)
                       FROM (SELECT h.*, b.account_alias FROM api._ui_bank_returns(p_tenant, CASE place.scope_kind WHEN 'ENTITY' THEN place.entity_id WHEN 'SITE' THEN ent END) h
                               JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(h.doc->>'bank_account_id')::uuid WHERE everything AND place.scope_kind<>'BUSINESS' ORDER BY h.created_at DESC, h.artifact_id LIMIT 50) h),
        -- at a shop: what a voucher may name there
        'choices', CASE WHEN place.scope_kind='SITE' THEN jsonb_build_object('site_id', place.site_id, 'currency', cur, 'missing_roles', to_jsonb(lack),
            'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('expense_account_id', a.id, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id)) ORDER BY a.account_code, a.id), '[]'::jsonb) FROM fin.account a
                          WHERE a.tenant_id=p_tenant AND a.entity_id=ent AND a.account_kind='EXPENSE' AND a.state='ACTIVE' AND (a.currency IS NULL OR a.currency=cur)
                            AND NOT EXISTS (SELECT FROM fin.account_role_assignment z WHERE z.tenant_id=p_tenant AND z.account_id=a.id)),
            'drawers', (SELECT coalesce(jsonb_agg(jsonb_build_object('custodian_id', c.custodian_id, 'opened_at', c.opened_at) || api._ui_whose(c.custodian_id, me, parts) ORDER BY (c.custodian_id=me) DESC, c.opened_at, c.id), '[]'::jsonb)
                          FROM pay.cash_shift c LEFT JOIN LATERAL (SELECT e.state FROM pay.cash_shift_event e WHERE e.tenant_id=p_tenant AND e.shift_id=c.id ORDER BY e.event_no DESC LIMIT 1) l ON true
                         WHERE c.tenant_id=p_tenant AND c.site_id=place.site_id AND coalesce(l.state, 'OPEN')='OPEN' AND api._w4_current_member(p_tenant, c.custodian_id)),
            'bank_accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_account_id', b.id, 'account_alias', b.account_alias, 'masked_reference', b.masked_reference, 'currency', b.currency)
                                ORDER BY b.account_alias, b.id), '[]'::jsonb) FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.entity_id=ent AND b.state='ACTIVE' AND b.currency=cur),
            'bank_documents', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_evidence_id', v.artifact_id, 'registered_at', f.created_at) || (convert_from(f.object_bytes, 'UTF8')::jsonb-'schema'-'label')
                                ORDER BY f.created_at, v.artifact_id), '[]'::jsonb)
                       FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                       JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id AND g.scope_kind='ENTITY' AND g.entity_id=ent
                      WHERE v.tenant_id=p_tenant AND v.kind='BANK_PAYMENT_ADVICE' AND (everything OR v.origin_actor_id=me)
                        AND NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)),
            -- who may be named as paid or owed: everybody of the register who is not only a customer
            'parties', (SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', y.id, 'party_label', y.name) ORDER BY y.name, y.id), '[]'::jsonb)
                          FROM (SELECT p.id, p.name FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.state='ACTIVE'
                                   AND EXISTS (SELECT FROM mdm.party_role q WHERE q.tenant_id=p_tenant AND q.party_id=p.id AND q.role_key<>'customer' AND q.valid_from<=at AND (q.valid_to IS NULL OR at<q.valid_to)
                                                  AND q.scope_id IN (mdm._tenant_root(p_tenant), api._entity_scope(p_tenant, ent)))
                                 ORDER BY p.name, p.id LIMIT 1000) y)) END) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_supplier_cash(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := clock_timestamp(); place iam.scope_registry; here iam.scope_registry; me uuid; parts jsonb; root uuid; cur text; ready boolean := NULL; may jsonb := NULL; a text; ok boolean; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','SITE') AND s.valid_to IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'PaySupplierInCash'); END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: cash payments to suppliers are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    root := mdm._tenant_root(p_tenant);
    -- one shop: the one of the place, or at the root the one that is named. Another shop and one that does not exist get the same answer
    IF place.scope_kind='SITE' OR p_site IS NOT NULL THEN
        SELECT s.* INTO here FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.scope_kind='SITE' AND s.site_id=coalesce(p_site, place.site_id) AND s.valid_to IS NULL AND (place.site_id IS NULL OR s.id=place.id);
        IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        SELECT e.base_currency INTO cur FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=here.entity_id;
        BEGIN PERFORM api._account_role_at(p_tenant, here.entity_id, here.business_id, 'SUPPLIER_ADVANCE', at); ready := true;
        EXCEPTION WHEN object_not_in_prerequisite_state THEN ready := false; END;
        -- what this person may do here: write the paper, ask (at the root, where the approval stands), pay
        may := '{}'::jsonb;
        FOREACH a IN ARRAY ARRAY['RegisterExpenseEvidence','OpenEvidenceIntent','PaySupplierInCash'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, here.id, a); ok := true;
            EXCEPTION WHEN insufficient_privilege THEN ok := false; END;
            may := may || jsonb_build_object(a, ok);
        END LOOP;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, root, 'PaySupplierInCash'); ok := true;
        EXCEPTION WHEN insufficient_privilege THEN ok := false; END;
        may := jsonb_build_object('register', (may->>'RegisterExpenseEvidence')::boolean AND (may->>'OpenEvidenceIntent')::boolean, 'ask', ok, 'pay', ok AND (may->>'PaySupplierInCash')::boolean);
    END IF;
    PERFORM api._aud_context(p_tenant);
    parts := api._ui_member_parts(p_tenant);
    WITH owed AS MATERIALIZED (   -- what this shop still owes: the bills api.ui_supplier_payment_desk shows, of one shop
        SELECT i.id, i.party_id, y.name AS supplier, i.due_date, i.original_amount, i.currency, j.occurrence_id, j.posted_at, i.original_amount-coalesce(u.net, 0) AS still
          FROM fin.open_item i JOIN fin.journal_line x ON x.tenant_id=p_tenant AND x.id=i.journal_line_id AND x.site_id=here.site_id AND x.business_id=here.business_id
          JOIN fin.account k ON k.tenant_id=p_tenant AND k.id=x.account_id AND k.account_kind='LIABILITY' JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=x.journal_id
          JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=i.party_id
          LEFT JOIN LATERAL (SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) AS net FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.open_item_id=i.id) u ON true
         WHERE i.tenant_id=p_tenant AND i.entity_id=here.entity_id AND i.currency=cur AND x.credit_base>0 AND j.effect_slot<>'pay.customer_advance' AND i.original_amount<>coalesce(u.net, 0)
           AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id)
    ), bills AS (
        SELECT t.*, m.invoice_number, m.invoice_date, v.description, row_number() OVER (ORDER BY t.due_date, t.posted_at, t.id) AS n FROM owed t
          LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=t.occurrence_id AND m.state='MATCHED'
          LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=t.occurrence_id WHERE t.party_id=p_supplier
    ), papers AS MATERIALIZED (
        SELECT v.artifact_id, v.origin_actor_id=me AS mine, s.id AS site_id, s.name AS site_name, f.created_at, convert_from(f.object_bytes, 'UTF8')::jsonb->'request' AS said
          FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
          JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
         WHERE v.tenant_id=p_tenant AND v.kind='SUPPLIER_CASH_VOUCHER' AND (here.site_id IS NULL OR s.id=here.site_id)
           AND NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)   -- a voucher proves one payment
    ), named AS (
        SELECT h.*, y.name AS supplier, row_number() OVER (ORDER BY h.created_at DESC, h.artifact_id) AS n FROM papers h LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(h.said->>'party_id')::uuid
    ), paid AS MATERIALIZED (
        SELECT t.*, y.name AS supplier, s.id AS site_id, s.name AS site_name, c.custodian_id, c.opened_at, row_number() OVER (ORDER BY t.created_at DESC, t.id) AS n
          FROM pay.tender t JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.id=t.cash_shift_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=t.party_id
         WHERE t.tenant_id=p_tenant AND t.direction='OUTFLOW' AND (here.site_id IS NULL OR c.site_id=here.site_id)
           AND EXISTS (SELECT FROM ops.command_receipt r WHERE r.tenant_id=p_tenant AND r.occurrence_id=t.occurrence_id AND r.action_key='PaySupplierInCash') ORDER BY t.created_at DESC, t.id LIMIT 101)
    SELECT jsonb_build_object('as_of', at, 'site_id', here.site_id, 'site_label', (SELECT s.name FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=here.site_id), 'supplier_id', p_supplier, 'currency', cur, 'may', may,
        -- false: this shop has no account for money paid ahead, so a payment may not be more than its bills
        'advance_ready', ready,
        'shops', CASE WHEN place.scope_kind='TENANT' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', s.id, 'site_label', s.name, 'scope_id', g.id) ORDER BY s.name, s.id), '[]'::jsonb)
                   FROM org.site s JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.site_id=s.id AND g.scope_kind='SITE' AND g.valid_to IS NULL WHERE s.tenant_id=p_tenant) ELSE '[]'::jsonb END,
        -- the suppliers this shop owes something
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_id', z.party_id, 'supplier_label', z.supplier, 'owed', trim_scale(z.owed)::text, 'bills', z.bills, 'first_due', z.first_due) ORDER BY z.first_due, z.supplier, z.party_id), '[]'::jsonb)
                   FROM (SELECT t.party_id, t.supplier, sum(t.still) AS owed, count(*) AS bills, min(t.due_date) AS first_due FROM owed t GROUP BY 1, 2) z),
        -- a payment names at most 1000 bills: the ones due first
        'bills', (SELECT coalesce(jsonb_agg(jsonb_build_object('open_item_id', b.id, 'bill_number', b.invoice_number, 'description', b.description, 'bill_date', b.invoice_date, 'due_date', b.due_date, 'posted_at', b.posted_at, 'amount', trim_scale(b.original_amount)::text,
                    'open', trim_scale(b.still)::text) ORDER BY b.n), '[]'::jsonb) FROM bills b WHERE b.n<=1000),
        'more_bills', (SELECT count(*)>1000 FROM bills),
        -- the running drawers of the shop; never what one of them holds (K-168 (4))
        'drawers', (SELECT coalesce(jsonb_agg(jsonb_build_object('custodian_id', c.custodian_id, 'opened_at', c.opened_at) || api._ui_whose(c.custodian_id, me, parts) ORDER BY (c.custodian_id=me) DESC, c.opened_at, c.id), '[]'::jsonb)
                      FROM pay.cash_shift c LEFT JOIN LATERAL (SELECT e.state FROM pay.cash_shift_event e WHERE e.tenant_id=p_tenant AND e.shift_id=c.id ORDER BY e.event_no DESC LIMIT 1) l ON true
                     WHERE c.tenant_id=p_tenant AND c.site_id=here.site_id AND coalesce(l.state, 'OPEN')='OPEN' AND api._w4_current_member(p_tenant, c.custodian_id)),
        -- the newest 200 that no payment has used. 'payment' is what the paper says: with voucher_id it is the whole payment. 'why_not' is what the command would answer now, before anybody is asked
        'vouchers', (SELECT coalesce(jsonb_agg(jsonb_build_object('voucher_id', h.artifact_id, 'mine', h.mine, 'registered_at', h.created_at, 'site_label', h.site_name, 'supplier_label', h.supplier,
                       'drawer', api._ui_drawer(p_tenant, h.site_id, (h.said->>'custodian_id')::uuid) || api._ui_whose((h.said->>'custodian_id')::uuid, me, parts), 'why_not', api._ui_supplier_in_cash_refusal(p_tenant, NULL, h.said || jsonb_build_object('evidence_id', h.artifact_id)),
                       'payment', h.said || jsonb_build_object('voucher_id', h.artifact_id)) ORDER BY h.n), '[]'::jsonb) FROM named h WHERE h.n<=200),
        'more_vouchers', (SELECT count(*)>200 FROM named),
        -- asked for and not paid yet, while the voucher is unused. 'why_not' is what the command would answer now
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until, 'can_finish', k.can_finish AND NOT z.void AND z.why IS NULL,
                       'vote_not_counted', z.void, 'why_not', z.why, 'site_label', h.site_name, 'supplier_label', h.supplier, 'drawer', api._ui_drawer(p_tenant, h.site_id, (k.document->>'custodian_id')::uuid) || api._ui_whose((k.document->>'custodian_id')::uuid, me, parts),
                       'payment', (k.document-'evidence_id') || jsonb_build_object('voucher_id', k.document->'evidence_id')) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                   FROM api._ui_open_requests(p_subject, p_tenant, 'PaySupplierInCash') k JOIN named h ON h.artifact_id=(k.document->>'evidence_id')::uuid
                   CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'PaySupplierInCash', k.document) AS void, api._ui_supplier_in_cash_refusal(p_tenant, k.request_id, k.document) AS why) z),
        -- the last hundred: which bills each one paid, and what was left with the supplier
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('tender_id', t.id, 'site_label', t.site_name, 'supplier_id', t.party_id, 'supplier_label', t.supplier, 'paid_at', t.actual_at, 'recorded_at', t.created_at,
                       'amount', trim_scale(t.amount)::text, 'currency', t.currency, 'custodian_id', t.custodian_id, 'drawer', jsonb_build_object('site_label', t.site_name, 'opened_at', t.opened_at) || api._ui_whose(t.custodian_id, me, parts),
                       'bills', p.bills, 'left_over', trim_scale(t.amount-p.used)::text, 'taken_back', (SELECT jsonb_build_object('case', z.reversal_case, 'at', z.actual_at, 'reason', z.reason) FROM pay.supplier_payment_reversal z WHERE z.tenant_id=p_tenant AND z.payment_tender_id=t.id)) ORDER BY t.n), '[]'::jsonb)
                   FROM paid t CROSS JOIN LATERAL (SELECT coalesce(sum(o.amount), 0) AS used, coalesce(jsonb_agg(jsonb_build_object('open_item_id', o.open_item_id, 'bill_number', m.invoice_number, 'description', v.description, 'amount', trim_scale(o.amount)::text)
                              ORDER BY i.due_date, i.id), '[]'::jsonb) AS bills
                          FROM fin.open_item_allocation o JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=o.open_item_id JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=l.journal_id
                          LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=j.occurrence_id AND m.state='MATCHED' LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=j.occurrence_id
                         WHERE o.tenant_id=p_tenant AND o.tender_id=t.id AND o.occurrence_id=t.occurrence_id AND o.original_allocation_id IS NULL) p WHERE t.n<=100),
        'more_payments', (SELECT count(*)>100 FROM paid)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
