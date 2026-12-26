-- Lane L4; the number is final only when C10-INTEGRATOR composes the train. The home page of a business (Center H-21.38 (3), (5)). One new read,
-- api.ui_business_home, and five private helpers. Nothing is written or opened here: no table, grant, hold or registry row changes, and no earlier
-- function is replaced.
--   * figures: what the stock is worth, what suppliers are still owed (and what is paid ahead: two amounts, never one net amount), and the open
--     orders. The same rows, rules and currency as the reports stock_valuation, supplier_payables and purchase_orders, added up by the server, so no
--     page adds up money. An empty list is 'nothing', not 'not known'. An order belongs to the legal entity: entity_businesses says how many
--     businesses share these orders. Only the Owner of the workspace gets figures; anybody else gets null and reads the reports he has a right to.
--   * steps: the seven steps from the first rule to the books, each from what stands in the records, never from a flag: price_rule, opening, order,
--     receipt, bill, payment, books. state is DONE, YOURS (op says which console operation), WAITING (waits_on says for whom), LATER (after says which
--     step comes first) or HELD (reason). A step that was taken back is not done.
--   * who can do the next task is asked of the same authority facts the commands ask (iam.resolve_scope_fact), and who may not is left out: who asked,
--     who voted, who staged the opening, who entered the bill, and who alone could do the task after this one, which needs another person. waits_on names a part, never a person's id: OWNER, the four parts of the option
--     'demo members' (162), else MEMBER. If nobody can, the Owner is told which rights are missing and at which place, and the member who already
--     holds most of them (give). The command itself still decides.
-- Who reads: the Owner of the workspace; else a member who holds one of the rights of these steps at this business, its legal entity, one of its
-- sites or the workspace root. Without the live synthetic marker the read answers HELD.
DO $check$ BEGIN
    IF to_regprocedure('api._ui_vote_void(uuid,uuid,text,jsonb)') IS NULL OR to_regprocedure('api._opening_posting_plan(uuid,uuid)') IS NULL
       OR to_regprocedure('pol.stock_valuation_method(uuid,timestamptz)') IS NULL OR to_regprocedure('iam.workspace_owner(uuid)') IS NULL THEN
        RAISE EXCEPTION 'the home of a business requires 119, 131, 133 and 170' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. who can do it now: every action at its place, by one and the same person
CREATE FUNCTION api._ui_who_can(p_tenant uuid, p_actions text[], p_places uuid[], p_not uuid[], p_only uuid) RETURNS uuid[]
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(array_agg(p.id ORDER BY p.id), '{}')
      FROM (SELECT DISTINCT m.principal_id FROM iam.authority_grant g JOIN iam.membership m ON m.tenant_id=p_tenant AND m.id=g.membership_id
             WHERE g.tenant_id=p_tenant AND g.action_key=p_actions[1] AND g.scope_id=p_places[1] AND g.effect='ALLOW' AND g.revoked_at IS NULL) c
      JOIN iam.principal p ON p.id=c.principal_id
     WHERE NOT p.id = ANY (array_remove(coalesce(p_not, '{}'), NULL)) AND (p_only IS NULL OR p.id=p_only)
       AND NOT EXISTS (SELECT FROM unnest(p_actions, p_places) n(action_key, place) CROSS JOIN LATERAL iam.resolve_scope_fact(p.auth_subject, p_tenant, n.place, n.action_key) f
                        WHERE f.fact NOT IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT'))
$$;

-- The part a person has in the workspace. The four named parts are those of the option 'demo members' while it is ON (162).
CREATE FUNCTION api._ui_parts(p_tenant uuid, p_people uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH demo AS (SELECT c.result_projection AS r FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.action_key='SetDemoMembers'
                   ORDER BY (c.result_projection->>'revision')::bigint DESC LIMIT 1)
    SELECT coalesce(jsonb_agg(DISTINCT CASE WHEN p.who=iam.workspace_owner(p_tenant) THEN 'OWNER'
             ELSE coalesce((SELECT k.part FROM demo d CROSS JOIN (VALUES ('approver_id','APPROVER'),('clerk_id','CLERK'),('registrar_id','REGISTRAR'),('checker_id','CHECKER')) k(field, part)
                             WHERE d.r->>'state'='ON' AND d.r->>k.field=p.who::text), 'MEMBER') END), '[]'::jsonb)
      FROM unnest(p_people) p(who)
$$;

-- ---------------------------------------------------------------- 2. the open approvals of one action, whoever asked
-- The rule is that of api._ui_open_requests (154). That one answers only for the person who is signed in (own requests, or all to who reviews), so it cannot say
-- whose turn it is to somebody else; the test holds the two against each other.
CREATE FUNCTION api._ui_open_effects(p_tenant uuid, p_action text)
RETURNS TABLE (request_id uuid, approved boolean, asked_by uuid, voted uuid[], effect_digest text, document jsonb, asked_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE root uuid := mdm._tenant_root(p_tenant); at timestamptz := clock_timestamp(); rule record; mins integer;
BEGIN
    SELECT * INTO rule FROM pol.approval_rule_in_force(p_tenant, root, p_action, at);
    mins := (rule.parameters->>'expiry_minutes')::integer;
    RETURN QUERY
      SELECT r.id, r.state='APPROVED', r.requested_by, ARRAY(SELECT d.reviewer_id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id),
             x.effect_digest::text, x.document, r.created_at
        FROM pol.action_request r JOIN pol.effect_subject x ON x.tenant_id=p_tenant AND x.request_id=r.id
        JOIN pol.review_intent_binding b ON b.tenant_id=p_tenant AND b.request_id=r.id
       WHERE r.tenant_id=p_tenant AND r.scope_id=root AND r.action_key=p_action
         AND CASE WHEN r.state='APPROVED' THEN coalesce(pol.effect_approval_valid(p_tenant, root, p_action, r.id, x.effect_digest::text, x.amount, x.currency, rule.rule_id, r.requested_by, mins, true, at), false)
                                               AND NOT api._ui_vote_void(p_tenant, r.id, p_action, x.document)
                  ELSE r.state IN ('SUBMITTED','PENDING') AND b.valid_until>at END
         AND NOT EXISTS (SELECT FROM pol.effect_enforcement u WHERE u.tenant_id=p_tenant AND u.scope_id=root AND u.action_key=p_action AND u.effect_digest=x.effect_digest);
END $$;

-- ---------------------------------------------------------------- 3. the figures
CREATE FUNCTION api._ui_business_figures(p_tenant uuid, p_business uuid, p_entity uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
    WITH accounts AS MATERIALIZED (   -- the stock of the reports (125): available, with an owner on paper, at any site of the business
        SELECT a.id, e.base_currency FROM inv.stock_account a JOIN org.location l ON l.tenant_id=p_tenant AND l.id=a.location_id
          JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=a.title_entity_id
         WHERE a.tenant_id=p_tenant AND s.business_id=p_business AND a.status='AVAILABLE'
    ), stock AS (
        SELECT v.base_currency, sum(v.sign*c.base_value) AS value
          FROM (SELECT x.base_currency, m.id, 1 AS sign FROM inv.movement m JOIN accounts x ON x.id=m.to_account_id WHERE m.tenant_id=p_tenant
                UNION ALL SELECT x.base_currency, m.id, -1 FROM inv.movement m JOIN accounts x ON x.id=m.from_account_id WHERE m.tenant_id=p_tenant) v
          JOIN fin.cost_layer c ON c.tenant_id=p_tenant AND c.movement_id=v.id GROUP BY v.base_currency
    ), items AS MATERIALIZED (        -- what is owed to a supplier, or paid to him ahead (172); what a customer paid ahead is not (189)
        SELECT i.id, i.original_amount, i.currency, x.credit_base>0 AS is_bill
          FROM fin.open_item i JOIN fin.journal_line x ON x.tenant_id=p_tenant AND x.id=i.journal_line_id
          JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.account_id JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=x.journal_id
         WHERE i.tenant_id=p_tenant AND x.business_id=p_business
           AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL)
           AND ((x.credit_base>0 AND a.account_kind='LIABILITY' AND j.effect_slot<>'pay.customer_advance') OR (x.debit_base>0 AND a.account_kind='ASSET' AND j.effect_slot ~ '^pay[.]advance(:|$)'))
    ), used AS (
        SELECT o.open_item_id, sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) AS net FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant GROUP BY o.open_item_id
    ), standing AS (
        SELECT i.is_bill, i.currency, i.original_amount-coalesce(u.net, 0) AS still FROM items i LEFT JOIN used u ON u.open_item_id=i.id WHERE i.original_amount<>coalesce(u.net, 0)
    ), orders AS MATERIALIZED (
        SELECT o.id, o.state, o.currency::text AS currency FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity AND o.state IN ('ORDERED','PART_RECEIVED')
    )
    SELECT jsonb_build_object(
        'stock', (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', s.base_currency, 'value', trim_scale(s.value)::text) ORDER BY s.base_currency), '[]'::jsonb) FROM stock s),
        'owed', (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', z.currency, 'owed', trim_scale(z.owed)::text, 'bills', z.bills, 'paid_ahead', trim_scale(z.ahead)::text) ORDER BY z.currency), '[]'::jsonb)
                   FROM (SELECT t.currency, coalesce(sum(t.still) FILTER (WHERE t.is_bill), 0) AS owed, count(*) FILTER (WHERE t.is_bill) AS bills,
                                coalesce(sum(t.still) FILTER (WHERE NOT t.is_bill), 0) AS ahead FROM standing t GROUP BY t.currency) z),
        'orders', jsonb_build_object('open', (SELECT count(*) FROM orders), 'part_received', (SELECT count(*) FROM orders o WHERE o.state='PART_RECEIVED'),
            'amounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', z.currency, 'total', trim_scale(z.total)::text) ORDER BY z.currency), '[]'::jsonb)
                          FROM (SELECT o.currency, sum(l.qty*l.unit_price) AS total FROM orders o JOIN pur.purchase_line l ON l.tenant_id=p_tenant AND l.po_id=o.id GROUP BY o.currency) z)))
$$;

-- ---------------------------------------------------------------- 4. the steps. p_open: the open approvals of 2, asked for by the read itself (only a console read may list them)
CREATE FUNCTION api._ui_business_steps(p_tenant uuid, p_business uuid, p_entity uuid, p_me uuid, p_owner boolean, p_open jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE
    keys constant text[] := ARRAY['price_rule','opening','order','receipt','bill','payment','books'];
    at timestamptz := clock_timestamp(); root uuid := mdm._tenant_root(p_tenant); leaf uuid := api._entity_scope(p_tenant, p_entity);
    has boolean[]; shops uuid[]; h pol.capability_handler_schema; rel uuid; r record; b mdm.opening_batch; plan jsonb; stager uuid; x uuid; msg text;
    n integer; st text; job text; op text; acts text[]; places uuid[]; never uuid[]; one_only uuid; platform text; later text; why text; starts timestamptz;
    can uuid[]; next_ones uuid[]; best uuid; step jsonb; result jsonb := '[]';
BEGIN
    shops := ARRAY(SELECT g.id FROM org.site s JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.scope_kind='SITE' AND g.site_id=s.id AND g.valid_from<=at AND (g.valid_to IS NULL OR at<g.valid_to)
                    WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND org.site_state(p_tenant, s.id, at)='ACTIVE' ORDER BY s.name, s.id);
    -- what stands: a movement, a bill or a payment that was taken back does not count
    WITH here AS (SELECT a.id FROM inv.stock_account a JOIN org.location l ON l.tenant_id=p_tenant AND l.id=a.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                   WHERE a.tenant_id=p_tenant AND s.business_id=p_business),
    came AS MATERIALIZED (SELECT m.occurrence_id FROM inv.movement m JOIN here a ON a.id=m.to_account_id
                   WHERE m.tenant_id=p_tenant AND m.original_movement_id IS NULL AND NOT EXISTS (SELECT FROM inv.movement v WHERE v.tenant_id=p_tenant AND v.original_movement_id=m.id)),
    bills AS MATERIALIZED (SELECT i.id FROM fin.open_item i JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=l.journal_id
                   WHERE i.tenant_id=p_tenant AND l.business_id=p_business AND l.credit_base>0
                     AND EXISTS (SELECT FROM pur.invoice_match m WHERE m.tenant_id=p_tenant AND m.occurrence_id=j.occurrence_id AND m.state='MATCHED')
                     AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL))
    SELECT ARRAY[pol.stock_valuation_method(p_tenant, at) IS NOT NULL,
                 EXISTS (SELECT FROM came c JOIN ops.occurrence o ON o.tenant_id=p_tenant AND o.id=c.occurrence_id WHERE o.origin_namespace='mdm.opening_posting'),
                 EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity),
                 EXISTS (SELECT FROM came c JOIN pur.receipt_evidence e ON e.tenant_id=p_tenant AND e.occurrence_id=c.occurrence_id),
                 EXISTS (SELECT FROM bills),
                 coalesce((SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) FROM fin.open_item_allocation o JOIN bills y ON y.id=o.open_item_id WHERE o.tenant_id=p_tenant), 0)>0,
                 EXISTS (SELECT FROM fin.journal_line l WHERE l.tenant_id=p_tenant AND l.business_id=p_business)] INTO has;

    FOR n IN 1..7 LOOP
        st := NULL; job := NULL; op := NULL; acts := NULL; places := NULL; never := '{}'; one_only := NULL; platform := NULL; later := NULL; why := NULL; starts := NULL;
        IF has[n] THEN st := 'DONE';
        ELSIF n=1 THEN
            SELECT * INTO h FROM pol.capability_handler_schema c WHERE c.schema_version=pol.stock_valuation_schema();
            SELECT min(d.effective_from) INTO starts FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.family_key='method_version_ref' AND d.schema_version=h.schema_version AND d.effective_from>at;
            IF starts IS NOT NULL THEN st := 'WAITING'; job := 'START';
            ELSIF pol.capability_reconciliation(h.action_key)='RECONCILED' THEN
                -- the open request of the rule; an approval that 133 would refuse now (used, its paper run out, its route replaced) is none
                SELECT q.id, q.state='APPROVED' AS approved, q.requested_by, ARRAY(SELECT d.reviewer_id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=q.id) AS voted INTO r
                  FROM pol.action_request q JOIN pol.review_intent_binding v ON v.tenant_id=p_tenant AND v.request_id=q.id
                 WHERE q.tenant_id=p_tenant AND q.scope_id=root AND q.action_key='RegisterRuleDefinition' AND q.payload->>'family_key'='method_version_ref' AND q.payload->>'schema_version'=h.schema_version
                   AND EXISTS (SELECT FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.id::text=q.payload->>'evidence_intent_id' AND i.expires_at>at)
                   AND CASE WHEN q.state='APPROVED' THEN NOT EXISTS (SELECT FROM pol.registered_definition d JOIN pol.review_decision y ON y.tenant_id=p_tenant AND y.id=d.approval_id WHERE d.tenant_id=p_tenant AND y.request_id=q.id)
                                 AND (pol.default_route_serves(p_tenant, root, 'RegisterRuleDefinition', q.payload)
                                      OR NOT EXISTS (SELECT FROM pol.approval_stage_assignment g WHERE g.tenant_id=p_tenant AND g.request_id=q.id AND g.default_route_id IS NOT NULL))
                            ELSE q.state IN ('SUBMITTED','PENDING') AND v.valid_until>at END
                 ORDER BY (q.state='APPROVED') DESC, q.created_at DESC, q.id LIMIT 1;
                IF r.id IS NULL THEN job := 'REQUEST'; op := 'request_method_definition'; acts := ARRAY['RegisterRuleDefinition','OpenEvidenceIntent','RegisterRuleDefinitionEvidence']; places := ARRAY[root,root,root];
                ELSIF r.approved THEN job := 'REGISTER'; op := 'register_method_definition'; acts := ARRAY['RegisterRuleDefinition']; places := ARRAY[root]; one_only := r.requested_by;
                ELSE job := 'REVIEW'; never := r.requested_by || r.voted; END IF;
            ELSE
                rel := aud.activation_release(p_tenant);
                -- the newest proof of this release, a reviewed one first
                SELECT e.id, y.reviewer_id INTO r FROM aud.evidence_receipt e
                  LEFT JOIN LATERAL (SELECT v.reviewer_id FROM pol.capability_registration_review v WHERE v.decision='APPROVE' AND v.valid_until>at
                        AND v.request_digest=api._capability_request_digest(h.action_key, h.handler_key, h.schema_version, '{}'::uuid[], e.id, p_tenant) ORDER BY v.reviewed_at DESC LIMIT 1) y ON true
                 WHERE e.tenant_id=p_tenant AND e.release_identity_id=rel AND pro.is_release_pass(p_tenant, e.id, rel) ORDER BY (y.reviewer_id IS NOT NULL) DESC, e.created_at DESC, e.id LIMIT 1;
                IF rel IS NULL THEN st := 'HELD'; why := 'RELEASE_RECORD_MISSING';
                ELSIF pol.capability_reconciliation(h.action_key)='DRIFT' THEN st := 'HELD'; why := 'CAPABILITY_DRIFT';
                -- one person writes the paper, records the proof, asks for the rule and registers it: 133 lets only who asked register
                ELSIF r.id IS NULL THEN job := 'PROOF'; op := 'record_release_evidence'; acts := ARRAY['OpenEvidenceIntent','RegisterRuleDefinitionEvidence','RecordEvidence','RegisterRuleDefinition']; places := ARRAY[root,root,root,root];
                ELSIF r.reviewer_id IS NULL THEN job := 'PROOF_REVIEW'; op := 'review_capability_registration'; platform := 'ReviewCapabilityRegistration';
                ELSE job := 'PROOF_REGISTER'; op := 'register_capability'; platform := 'RegisterCapability'; never := ARRAY[r.reviewer_id]; END IF;
            END IF;
        ELSIF n=2 THEN
            IF NOT has[1] THEN st := 'LATER'; later := keys[1];
            ELSE
                plan := NULL; stager := NULL;
                SELECT y.* INTO b FROM mdm.opening_batch y WHERE y.tenant_id=p_tenant AND y.entity_id=p_entity AND y.state='VALIDATED'
                   AND NOT EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id)=(p_tenant, 'mdm.opening_posting', y.id::text)) ORDER BY y.created_at DESC, y.id LIMIT 1;
                IF b.id IS NOT NULL THEN
                    BEGIN plan := api._opening_posting_plan(p_tenant, b.id);
                    EXCEPTION WHEN SQLSTATE '23503' OR SQLSTATE '23514' OR SQLSTATE '55000' THEN   -- the plan's own named refusal, as in api.ui_opening_plan (126)
                        GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; why := coalesce(substring(msg FROM '^HELD: ([A-Z][A-Z0-9_]{2,80}):'), msg);
                    END;
                    PERFORM api._aud_context(p_tenant);
                    IF NOT EXISTS (SELECT FROM jsonb_array_elements(plan->'lines') l WHERE l->>'business_id'=p_business::text) THEN plan := NULL; END IF;   -- another business of the entity
                END IF;
                IF plan IS NULL THEN job := 'STAGE'; op := 'stage_opening_r1'; acts := ARRAY['StageOpeningR1','OpenEvidenceIntent','RegisterOpeningSourceEvidence']; places := ARRAY[leaf,leaf,leaf];
                ELSE
                    SELECT o.actor_id INTO stager FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id)=(p_tenant, 'mdm.opening_batch', b.id::text);
                    SELECT * INTO r FROM jsonb_to_recordset(p_open->'ApproveOpening') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], effect_digest text, document jsonb, asked_at timestamptz) WHERE q.effect_digest=plan->>'effect_digest' ORDER BY q.approved DESC, q.asked_at DESC LIMIT 1;
                    acts := ARRAY['ApproveOpening']; places := ARRAY[root]; never := ARRAY[stager];
                    IF r.request_id IS NULL THEN job := 'REQUEST'; op := 'request_opening_approval';
                    ELSIF r.approved THEN job := 'FINISH'; op := 'approve_opening'; never := never || r.voted;
                    ELSE job := 'REVIEW'; never := never || r.asked_by || r.voted; END IF;
                END IF;
            END IF;
        ELSIF n=3 THEN
            SELECT * INTO r FROM jsonb_to_recordset(p_open->'AuthorizePurchase') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], effect_digest text, document jsonb, asked_at timestamptz) WHERE lower(q.document->>'entity_id')=p_entity::text ORDER BY q.approved DESC, q.asked_at DESC LIMIT 1;
            acts := ARRAY['AuthorizePurchase']; places := ARRAY[root];
            IF r.request_id IS NULL THEN job := 'REQUEST'; op := 'request_purchase_approval';
            ELSIF r.approved THEN job := 'FINISH'; op := 'b04_authorize_purchase'; never := r.voted;
            ELSE job := 'REVIEW'; never := r.asked_by || r.voted; END IF;
        ELSIF n=4 THEN
            IF NOT has[1] THEN st := 'LATER'; later := keys[1];      -- goods without a price rule have no cost: the receipt is held
            ELSIF NOT EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity AND o.state IN ('ORDERED','PART_RECEIVED')) THEN st := 'LATER'; later := keys[3];
            ELSIF cardinality(shops)=0 THEN st := 'HELD'; why := 'NO_OPEN_SITE';
            ELSE
                -- a delivery note of an open order that no receipt has used yet
                SELECT v.scope_id INTO x FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                 WHERE v.tenant_id=p_tenant AND v.kind='GOODS_RECEIPT_NOTE' AND v.scope_id = ANY (shops) AND NOT EXISTS (SELECT FROM pur.receipt_evidence e WHERE e.tenant_id=p_tenant AND e.evidence_ref=v.artifact_id)
                   AND EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity AND o.state IN ('ORDERED','PART_RECEIVED') AND o.id::text=convert_from(f.object_bytes, 'UTF8')::jsonb->>'po_id')
                 ORDER BY f.created_at DESC, v.artifact_id LIMIT 1;
                IF x IS NOT NULL THEN job := 'RECORD'; op := 'b04_record_receipt_evidence'; acts := ARRAY['RecordReceiptEvidence']; places := ARRAY[x];
                ELSE
                    job := 'NOTE'; op := 'open_delivery_note'; acts := ARRAY['RecordReceiptEvidence','OpenEvidenceIntent','RegisterGoodsReceiptEvidence'];
                    -- the site where I can, else one where somebody can, else the first
                    SELECT ARRAY[s.id,s.id,s.id] INTO places FROM unnest(shops) WITH ORDINALITY s(id, o) CROSS JOIN LATERAL api._ui_who_can(p_tenant, acts, ARRAY[s.id,s.id,s.id], NULL, NULL) w(people)
                     ORDER BY p_me = ANY (w.people) DESC, cardinality(w.people)>0 DESC, s.o LIMIT 1;
                END IF;
            END IF;
        ELSIF n=5 THEN
            IF NOT has[4] THEN st := 'LATER'; later := keys[4];
            ELSE job := 'RECORD'; op := 'b04_match_supplier_invoice'; acts := ARRAY['MatchSupplierInvoice']; places := ARRAY[leaf]; END IF;
        ELSIF n=6 THEN
            IF NOT has[5] THEN st := 'LATER'; later := keys[5];
            ELSIF NOT EXISTS (SELECT FROM pay.bank_account k WHERE k.tenant_id=p_tenant AND k.entity_id=p_entity AND k.state='ACTIVE') THEN
                SELECT q.id, q.state='APPROVED' AS approved, q.requested_by, ARRAY(SELECT d.reviewer_id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=q.id) AS voted INTO r
                  FROM pol.action_request q JOIN pol.review_intent_binding v ON v.tenant_id=p_tenant AND v.request_id=q.id
                 WHERE q.tenant_id=p_tenant AND q.action_key='RegisterBankAccount' AND lower(q.payload->'requested_payload'->>'entity_id')=p_entity::text
                   AND (q.state='APPROVED' OR (q.state IN ('SUBMITTED','PENDING') AND v.valid_until>at)) ORDER BY (q.state='APPROVED') DESC, q.created_at DESC, q.id LIMIT 1;
                acts := ARRAY['RegisterBankAccount','RegisterBankAccount']; places := ARRAY[root,leaf];      -- asked for at the root, opened at the legal entity by who asked
                IF r.id IS NULL THEN job := 'BANK_REQUEST'; op := 'request_bank_account';
                ELSIF r.approved THEN job := 'BANK_REGISTER'; op := 'register_bank_account'; one_only := r.requested_by;
                ELSE job := 'REVIEW'; never := r.requested_by || r.voted; END IF;
            ELSE
                SELECT q.* INTO r FROM jsonb_to_recordset(p_open->'RecordManualBankTender') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], effect_digest text, document jsonb, asked_at timestamptz) JOIN pay.bank_account k ON k.tenant_id=p_tenant AND k.id=(q.document->>'bank_account_id')::uuid AND k.entity_id=p_entity
                 WHERE NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id=p_tenant AND t.evidence_id=(q.document->>'evidence_id')::uuid) ORDER BY q.approved DESC, q.asked_at DESC LIMIT 1;
                IF r.request_id IS NULL THEN job := 'REQUEST'; op := 'request_supplier_payment_approval';
                    acts := ARRAY['RecordManualBankTender','RecordManualBankTender','OpenEvidenceIntent','RegisterBankPaymentEvidence']; places := ARRAY[leaf,root,leaf,leaf];
                ELSIF r.approved THEN job := 'FINISH'; op := 'b04_record_manual_bank_tender'; acts := ARRAY['RecordManualBankTender']; places := ARRAY[leaf]; never := r.voted;
                ELSE job := 'REVIEW'; never := r.asked_by || r.voted || api._ui_involved(p_tenant, 'RecordManualBankTender', r.document); END IF;
            END IF;
        ELSE st := 'LATER'; later := keys[2]; END IF;
        IF job='REVIEW' THEN op := 'review_approve'; acts := ARRAY['ReviewAction']; places := ARRAY[root]; END IF;

        step := jsonb_build_object('no', n, 'key', keys[n]) || jsonb_strip_nulls(jsonb_build_object('after', later, 'starts_at', starts, 'task', job, 'op', op));
        IF st IS NULL THEN
            IF platform IS NOT NULL THEN
                can := ARRAY(SELECT p.id FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id WHERE m.tenant_id=p_tenant AND m.scope_id=root AND NOT p.id = ANY (never)
                                AND EXISTS (SELECT FROM sas.platform_authority_grant g WHERE g.principal_id=p.id AND g.capability_key=platform AND g.state='ACTIVE')
                                AND EXISTS (SELECT FROM iam._tenant_actor(p.auth_subject, p_tenant) t WHERE t.principal_id=p.id) AND EXISTS (SELECT FROM api._platform_authority(p.auth_subject, platform)) ORDER BY p.id);
            ELSE
                can := api._ui_who_can(p_tenant, acts, places, never, one_only);
                -- the next task needs another person: whoever alone could do that one is not sent into a dead end here while somebody else can do this
                IF job IN ('STAGE','PROOF','REQUEST','BANK_REQUEST') AND cardinality(can)>1 THEN
                    next_ones := api._ui_who_can(p_tenant, ARRAY[CASE job WHEN 'STAGE' THEN 'ApproveOpening' ELSE 'ReviewAction' END], ARRAY[root], NULL, NULL);
                    IF cardinality(next_ones)=1 THEN can := array_remove(can, next_ones[1]); END IF;
                END IF;
            END IF;
            IF p_me = ANY (can) THEN st := 'YOURS';
            ELSIF cardinality(can)>0 THEN st := 'WAITING';
            ELSIF platform IS NOT NULL THEN st := 'HELD'; why := 'NO_PLATFORM_PERSON';
            ELSIF EXISTS (SELECT FROM unnest(acts) a WHERE iam.action_registration_state(p_tenant, a) NOT IN ('MONETARY','NONMONETARY')) THEN st := 'HELD'; why := 'ACTION_HELD';
            ELSIF NOT p_owner THEN st := 'WAITING'; can := ARRAY[iam.workspace_owner(p_tenant)];
            ELSE
                -- nobody can: the member who holds most of it, a reviewer last, gets what is missing. The Owner does not give a right to himself
                st := 'YOURS';
                SELECT p.id INTO best FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id
                  CROSS JOIN LATERAL (SELECT count(*) AS holds FROM unnest(acts, places) q(a, s) CROSS JOIN LATERAL iam.resolve_scope_fact(p.auth_subject, p_tenant, q.s, q.a) f WHERE f.fact LIKE '%_ALLOW_FACT') c
                 WHERE m.tenant_id=p_tenant AND m.scope_id=root AND p.id<>p_me AND NOT p.id = ANY (never) AND (one_only IS NULL OR p.id=one_only)
                   AND EXISTS (SELECT FROM iam._tenant_actor(p.auth_subject, p_tenant) t WHERE t.principal_id=p.id)
                 ORDER BY c.holds DESC, (job<>'REVIEW' AND EXISTS (SELECT FROM iam.resolve_scope_fact(p.auth_subject, p_tenant, root, 'ReviewAction') f WHERE f.fact LIKE '%_ALLOW_FACT')),
                          (api._ui_parts(p_tenant, ARRAY[p.id])->>0)<>'CLERK', m.created_at, p.id LIMIT 1;
                step := step || jsonb_build_object('then', op, 'task', 'GIVE_RIGHT', 'give', jsonb_build_object('to_id', best, 'to', api._ui_parts(p_tenant, ARRAY[best])->0,
                    'rights', (SELECT jsonb_agg(jsonb_build_object('action_key', q.a, 'place_id', q.s, 'place_kind', g.scope_kind, 'place_label', coalesce(e.legal_name, y.name)) ORDER BY q.o)
                                 FROM unnest(acts, places) WITH ORDINALITY q(a, s, o) JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=q.s
                                 LEFT JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=g.entity_id AND g.scope_kind='ENTITY' LEFT JOIN org.site y ON y.tenant_id=p_tenant AND y.id=g.site_id
                                WHERE best IS NULL OR NOT EXISTS (SELECT FROM iam.principal p CROSS JOIN LATERAL iam.resolve_scope_fact(p.auth_subject, p_tenant, q.s, q.a) f WHERE p.id=best AND f.fact LIKE '%_ALLOW_FACT'))));
                step := step || jsonb_build_object('op', CASE WHEN best IS NULL THEN 'add_member' WHEN jsonb_path_exists(step, '$.give.rights[*] ? (@.place_kind <> "TENANT")') THEN 'grant_authority_below_root' ELSE 'grant_authority' END);
            END IF;
        END IF;
        result := result || jsonb_build_array(step || jsonb_build_object('state', st, 'waits_on', api._ui_parts(p_tenant, CASE WHEN st IN ('YOURS','WAITING') THEN array_remove(can, p_me) END))
                                              || CASE WHEN why IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('reason', why) END);
        can := NULL;
    END LOOP;
    RETURN result;
END $$;

-- ---------------------------------------------------------------- 5. the read
CREATE FUNCTION api.ui_business_home(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); is_owner boolean; me record; at timestamptz := statement_timestamp(); shop org.business; ent uuid; result jsonb;
        rights constant text[] := ARRAY['RegisterRuleDefinition','RecordEvidence','StageOpeningR1','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','MatchSupplierInvoice','RegisterBankAccount',
            'RecordManualBankTender','ReviewAction'];
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT * INTO me FROM iam._tenant_actor(p_subject, p_tenant);
    IF me.principal_id IS NULL OR me.root_id IS DISTINCT FROM p_scope THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO shop FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business;
    SELECT e.entity_id INTO ent FROM org.business_entity e WHERE e.tenant_id=p_tenant AND e.business_id=p_business AND e.association_period @> at;
    -- anybody else: one of the rights of these steps, held now, at a place this business is under or that is under it. A catalog probe names no business
    IF NOT is_owner AND NOT EXISTS (SELECT FROM iam.authority_grant g JOIN iam.scope_registry s ON s.tenant_id=p_tenant AND s.id=g.scope_id
            WHERE g.tenant_id=p_tenant AND g.membership_id=me.membership_id AND g.action_key = ANY (rights) AND g.effect='ALLOW' AND g.revoked_at IS NULL
              AND (p_business IS NULL OR s.scope_kind='TENANT' OR (s.scope_kind='ENTITY' AND s.entity_id=ent) OR s.business_id=p_business)
              AND (SELECT f.fact FROM iam.resolve_scope_fact(p_subject, p_tenant, g.scope_id, g.action_key) f) IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT')) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: the home of a business is read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_business IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', at, 'business_id', NULL, 'figures', NULL, 'steps', '[]'::jsonb); END IF;
    IF shop.id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    result := jsonb_build_object('as_of', at, 'business_id', shop.id, 'business_label', shop.name,
        'entity_label', (SELECT e.legal_name FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=ent),
        'entity_businesses', (SELECT count(*) FROM org.business_entity e WHERE e.tenant_id=p_tenant AND e.entity_id=ent AND e.association_period @> at),
        'figures', CASE WHEN is_owner THEN api._ui_business_figures(p_tenant, p_business, ent) END,
        'steps', CASE WHEN ent IS NULL THEN '[]'::jsonb ELSE api._ui_business_steps(p_tenant, p_business, ent, me.principal_id, is_owner,
            (SELECT jsonb_object_agg(a.action_key, (SELECT coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) FROM api._ui_open_effects(p_tenant, a.action_key) q))
               FROM unnest(ARRAY['ApproveOpening','AuthorizePurchase','RecordManualBankTender']) a(action_key))) END);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._ui_who_can(uuid,text[],uuid[],uuid[],uuid)','api._ui_parts(uuid,uuid[])','api._ui_open_effects(uuid,text)','api._ui_business_figures(uuid,uuid,uuid)',
                             'api._ui_business_steps(uuid,uuid,uuid,uuid,boolean,jsonb)','api.ui_business_home(text,uuid,uuid,uuid)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;
GRANT EXECUTE ON FUNCTION api.ui_business_home(text, uuid, uuid, uuid) TO c10_app_writer;
