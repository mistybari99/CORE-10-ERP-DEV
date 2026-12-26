-- 250 (PROVISIONAL number; lane L4, C10-CONNECT). Whoever opens the drawer sells and also takes the money (C10-REVIEW-2 on #512, 8096615799).
-- Read only: no table, grant, hold or registry row changes here; the home names the rights, and the Owner gives them as before.
--   * api._ui_day_steps (244): the step that opens a drawer also looks at RecordCashTender. The sale was written, the customer stood there, and "take the money" was refused.
--   * api._ui_step (244): a step that looks at more than one next thing sends whoever can do all of it, else the first part of it, else this one alone; and when nobody can do this one, each next thing that
--     nobody at all may do is given in the same go. With one next thing, or none, the answer is the one of before.
-- K-3: the two replaced bodies are checked by hash first. Renumbering: the file name and the '250' in the messages. Tests: tests/app-home-day.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_step(uuid,uuid,boolean,integer,jsonb)')) IS DISTINCT FROM 'a90b1584e597faad61817934ea8a9a10bf1d135624dc37b53b96ab3927ea5dc1' THEN
        RAISE EXCEPTION '250 base differs from the reviewed body of api._ui_step (244)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_day_steps(uuid,uuid,uuid,uuid,uuid[],jsonb,boolean)')) IS DISTINCT FROM 'a677d0492104243dda990c38fe5bd70a864353b733a52b7e9fac527d7d500db0' THEN
        RAISE EXCEPTION '250 base differs from the reviewed body of api._ui_day_steps (244)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION api._ui_step(p_tenant uuid, p_me uuid, p_owner boolean, p_no integer, p_draft jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE root uuid := mdm._tenant_root(p_tenant); st text := p_draft->>'state'; job text := p_draft->>'task'; op text := p_draft->>'op'; platform text := p_draft->>'platform'; why text := p_draft->>'reason';
        acts text[] := ARRAY(SELECT jsonb_array_elements_text(p_draft->'acts')); places uuid[] := ARRAY(SELECT jsonb_array_elements_text(p_draft->'places')::uuid);
        never uuid[] := array_remove(ARRAY(SELECT jsonb_array_elements_text(p_draft->'never')::uuid), NULL); one_only uuid := (p_draft->>'only')::uuid;
        papers text[] := CASE WHEN p_draft ? 'papers' THEN ARRAY(SELECT jsonb_array_elements_text(p_draft->'papers')) END; better text[]; work_next text; work text[]; work_at uuid[]; can uuid[]; next_ones uuid[]; best uuid; step jsonb;
BEGIN
    -- a review is for whoever reviews, wherever the work is
    IF job='REVIEW' THEN op := 'review_approve'; acts := ARRAY['ReviewAction']; places := ARRAY[root]; END IF;
    step := jsonb_build_object('no', p_no, 'key', p_draft->'key') || jsonb_strip_nulls(jsonb_build_object('after', p_draft->'after', 'starts_at', p_draft->'starts_at', 'task', job, 'op', op,
                'site_id', p_draft->'site_id', 'order_id', p_draft->'order_id', 'optional', p_draft->'optional', 'role_key', p_draft->'role_key'));
    IF st IS NULL THEN
        IF platform IS NOT NULL THEN
            can := ARRAY(SELECT p.id FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id WHERE m.tenant_id=p_tenant AND m.scope_id=root AND NOT p.id = ANY (never)
                            AND EXISTS (SELECT FROM sas.platform_authority_grant g WHERE g.principal_id=p.id AND g.capability_key=platform AND g.state='ACTIVE')
                            AND EXISTS (SELECT FROM iam._tenant_actor(p.auth_subject, p_tenant) t WHERE t.principal_id=p.id) AND EXISTS (SELECT FROM api._platform_authority(p.auth_subject, platform)) ORDER BY p.id);
        ELSE
            -- the page writes the paper and gives the command in one go, so it is one person who may do both
            IF papers IS NOT NULL THEN acts := acts || papers; places := places || array_fill(places[1], ARRAY[cardinality(papers)]); END IF;
            -- who can do the next thing too comes first; nobody has to be given that right for this one
            better := ARRAY(SELECT jsonb_array_elements_text(p_draft->'better'));
            -- all of what follows, else the first part of it, else this one alone
            FOR k IN REVERSE cardinality(better)..0 LOOP
                can := api._ui_who_opens(p_tenant, api._ui_who_can(p_tenant, acts || better[1:k], places || array_fill(places[1], ARRAY[k]), never, one_only), acts, places);
                EXIT WHEN cardinality(can)>0;
            END LOOP;
            -- nobody: then the right to work at that place is among what may be missing
            IF cardinality(can)=0 THEN
                -- and what nobody at all may do next is given in the same go
                FOREACH work_next IN ARRAY better LOOP
                    IF cardinality(api._ui_who_can(p_tenant, ARRAY[work_next], places[1:1], NULL, NULL))=0 THEN places := places || places[1]; acts := acts || work_next; END IF;
                END LOOP;
                SELECT acts || array_agg('SwitchContext'::text ORDER BY g.id), places || array_agg(g.id ORDER BY g.id) INTO work, work_at FROM iam.scope_registry g WHERE g.tenant_id=p_tenant AND g.scope_kind<>'TENANT' AND g.id = ANY (places);
                acts := coalesce(work, acts); places := coalesce(work_at, places);
            END IF;
            -- the next task needs another person: whoever alone could do that one is not sent into a dead end here while somebody else can do this
            IF job IN ('STAGE','PROOF','REQUEST','BANK_REQUEST','RECIPE','SETTLE') AND cardinality(can)>1 THEN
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
                'rights', (SELECT jsonb_agg(jsonb_build_object('action_key', q.a, 'place_id', q.s, 'place_kind', g.scope_kind, 'place_label', coalesce(e.legal_name, y.name, z.name)) ORDER BY q.o)
                             FROM unnest(acts, places) WITH ORDINALITY q(a, s, o) JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=q.s
                             LEFT JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=g.entity_id AND g.scope_kind='ENTITY' LEFT JOIN org.site y ON y.tenant_id=p_tenant AND y.id=g.site_id LEFT JOIN org.business z ON z.tenant_id=p_tenant AND z.id=g.business_id AND g.scope_kind='BUSINESS'
                            WHERE best IS NULL OR NOT EXISTS (SELECT FROM iam.principal p CROSS JOIN LATERAL iam.resolve_scope_fact(p.auth_subject, p_tenant, q.s, q.a) f WHERE p.id=best AND f.fact LIKE '%_ALLOW_FACT'))));
            step := step || jsonb_build_object('op', CASE WHEN best IS NULL THEN 'add_member' WHEN jsonb_path_exists(step, '$.give.rights[*] ? (@.place_kind <> "TENANT")') THEN 'grant_authority_below_root' ELSE 'grant_authority' END);
        END IF;
    END IF;
    RETURN step || jsonb_build_object('state', st, 'waits_on', api._ui_parts(p_tenant, CASE WHEN st IN ('YOURS','WAITING') THEN array_remove(can, p_me) END))
                                          || CASE WHEN why IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('reason', why) END;
END $$;

CREATE OR REPLACE FUNCTION api._ui_day_steps(p_tenant uuid, p_business uuid, p_entity uuid, p_me uuid, p_shops uuid[], p_open jsonb, p_goods boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE
    at timestamptz := clock_timestamp(); root uuid := mdm._tenant_root(p_tenant); leaf uuid := api._entity_scope(p_tenant, p_entity); biz uuid := api._sales_business_scope(p_tenant, p_business);
    sold boolean; paid boolean; own boolean; r record; o record; d jsonb; x uuid; k text; second boolean; goods boolean; result jsonb := '[]';
    paper constant text[] := ARRAY['OpenEvidenceIntent','RegisterStockSheetEvidence'];
    no_shop constant jsonb := '{"state":"HELD","reason":"NO_OPEN_SITE"}';
BEGIN
    -- ---- running costs: the voucher, another person's yes, the books
    d := NULL;
    IF EXISTS (SELECT FROM fin.expense_voucher e WHERE e.tenant_id=p_tenant AND e.business_id=p_business AND NOT EXISTS (SELECT FROM fin.expense_reversal z WHERE z.tenant_id=p_tenant AND z.expense_voucher_id=e.id)) THEN d := '{"state":"DONE"}';
    ELSIF cardinality(p_shops)=0 THEN d := no_shop;
    ELSE
        -- a voucher that no expense has used; one that was asked for already comes first
        SELECT v.artifact_id, v.scope_id, q.request_id, q.approved, q.asked_by, q.voted, q.document INTO r FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
          LEFT JOIN jsonb_to_recordset(p_open->'RecordOperatingExpense') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], document jsonb, asked_at timestamptz) ON (q.document->>'evidence_id')::uuid=v.artifact_id
         WHERE v.tenant_id=p_tenant AND v.kind='EXPENSE_VOUCHER' AND v.scope_id = ANY (p_shops) AND NOT EXISTS (SELECT FROM fin.expense_voucher e WHERE e.tenant_id=p_tenant AND e.evidence_id=v.artifact_id)
         ORDER BY q.approved DESC NULLS LAST, q.asked_at DESC NULLS LAST, f.created_at DESC, v.artifact_id LIMIT 1;
        x := coalesce(r.scope_id, api._ui_place_for(p_tenant, ARRAY['OpenEvidenceIntent','RegisterExpenseEvidence'], p_shops, p_me));
        d := CASE WHEN r.artifact_id IS NULL THEN jsonb_build_object('task', 'VOUCHER', 'op', 'open_expense_voucher', 'acts', ARRAY['OpenEvidenceIntent','RegisterExpenseEvidence'], 'places', ARRAY[x,x])
                  WHEN r.request_id IS NULL THEN jsonb_build_object('task', 'REQUEST', 'op', 'request_operating_expense_approval', 'acts', ARRAY['RecordOperatingExpense','RecordOperatingExpense'], 'places', ARRAY[x,root])
                  WHEN r.approved THEN jsonb_build_object('task', 'FINISH', 'op', 'b04_record_operating_expense', 'acts', ARRAY['RecordOperatingExpense'], 'places', ARRAY[x], 'never', r.voted)
                  ELSE jsonb_build_object('task', 'REVIEW', 'never', r.asked_by || r.voted || api._ui_involved(p_tenant, 'RecordOperatingExpense', r.document)) END || jsonb_build_object('place', x);
    END IF;
    result := result || jsonb_build_array(d || '{"key":"expense"}');

    -- ---- goods made here: an order that runs comes first, else what is still missing before one can be given
    d := NULL;
    IF EXISTS (SELECT FROM mfg.work_order w WHERE w.tenant_id=p_tenant AND w.business_id=p_business AND api._work_order_state(p_tenant, w.id)='COMPLETED') THEN d := '{"state":"DONE"}';
    ELSE
        SELECT w.id, api._site_scope(p_tenant, w.site_id) AS place, s.now, q.request_id, q.approved, q.asked_by, q.voted, q.document INTO r FROM mfg.work_order w CROSS JOIN LATERAL (SELECT api._work_order_state(p_tenant, w.id) AS now) s
          LEFT JOIN jsonb_to_recordset(p_open->'RecordYield') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], document jsonb, asked_at timestamptz) ON (q.document->>'work_order_id')::uuid=w.id
         WHERE w.tenant_id=p_tenant AND w.business_id=p_business AND s.now IN ('RELEASED','IN_PROGRESS') ORDER BY q.approved DESC NULLS LAST, (s.now='IN_PROGRESS') DESC, q.asked_at DESC NULLS LAST, w.created_at DESC, w.id LIMIT 1;
        IF r.id IS NOT NULL THEN
            d := CASE WHEN r.now='RELEASED' THEN jsonb_build_object('task', 'TAKE', 'op', 'consume_inputs', 'acts', ARRAY['ConsumeInputs'], 'papers', paper)
                      WHEN r.request_id IS NULL THEN jsonb_build_object('task', 'YIELD', 'op', 'record_yield', 'acts', ARRAY['RecordYield'], 'papers', paper)
                      WHEN r.approved THEN jsonb_build_object('task', 'FINISH', 'op', 'record_yield', 'acts', ARRAY['RecordYield'], 'never', r.voted)
                      ELSE jsonb_build_object('task', 'REVIEW', 'never', r.asked_by || r.voted || api._ui_involved(p_tenant, 'RecordYield', r.document)) END
                 || jsonb_build_object('places', ARRAY[r.place], 'place', r.place);
        ELSIF NOT api._makes_goods(p_tenant, p_business, at) THEN
            d := jsonb_build_object('task', 'SWITCH_ON', 'op', 'set_business_option', 'acts', ARRAY['SetBusinessOption'], 'places', ARRAY[leaf], 'optional', true);
        ELSIF cardinality(p_shops)=0 THEN d := no_shop;
        ELSIF NOT EXISTS (SELECT FROM mfg.bom b WHERE b.tenant_id=p_tenant AND b.business_id=p_business AND b.effective_from<=at) THEN
            SELECT min(b.effective_from) AS starts INTO o FROM mfg.bom b WHERE b.tenant_id=p_tenant AND b.business_id=p_business;
            SELECT q.id, q.state='APPROVED' AS approved, q.requested_by, ARRAY(SELECT y.reviewer_id FROM pol.review_decision y WHERE y.tenant_id=p_tenant AND y.request_id=q.id) AS voted INTO r
              FROM pol.action_request q JOIN pol.review_intent_binding v ON v.tenant_id=p_tenant AND v.request_id=q.id
             WHERE q.tenant_id=p_tenant AND q.action_key='PublishRecipeBOM' AND lower(q.payload->'requested_payload'->>'business_id')=p_business::text
               AND (api._ui_request_state(p_tenant, q.id, q.state)='APPROVED' OR (q.state IN ('SUBMITTED','PENDING') AND v.valid_until>at)) ORDER BY (q.state='APPROVED') DESC, q.created_at DESC, q.id LIMIT 1;
            d := CASE WHEN o.starts IS NOT NULL THEN jsonb_build_object('state', 'WAITING', 'task', 'START', 'starts_at', o.starts)
                      WHEN r.approved THEN jsonb_build_object('task', 'FINISH', 'op', 'publish_recipe', 'acts', ARRAY['PublishRecipeBOM'], 'places', ARRAY[biz], 'only', r.requested_by)      -- who asked, nobody else
                      WHEN r.id IS NOT NULL THEN jsonb_build_object('task', 'REVIEW', 'never', r.requested_by || r.voted)
                      -- goods it makes; then the method of a recipe, as the rule for the worth of stock; then the recipe, by one person who may ask for it and put it into force
                      WHEN NOT EXISTS (SELECT FROM (SELECT DISTINCT ON (y.item_id) y.can_manufacture, y.state FROM mdm.business_item_profile y WHERE y.tenant_id=p_tenant AND y.business_id=p_business
                                                     ORDER BY y.item_id, y.revision DESC) z WHERE z.can_manufacture AND z.state='ACTIVE') THEN
                           jsonb_build_object('task', 'SWITCH_ON', 'op', 'set_item_settings', 'acts', ARRAY['SetBusinessItemProfile'], 'places', ARRAY[biz])
                      WHEN NOT EXISTS (SELECT FROM pol.registered_definition m WHERE m.tenant_id=p_tenant AND m.family_key='method_version_ref' AND m.schema_version='c10.recipe-method/1'
                                          AND m.effective_from<=at AND (m.effective_to IS NULL OR m.effective_to>at)) THEN api._ui_rule_task(p_tenant, 'c10.recipe-method/1')
                      -- where nobody could be asked for the yes, the page sends nobody to ask
                      WHEN NOT EXISTS (SELECT FROM pol.effective_approval_settings(p_tenant, root, 'PublishRecipeBOM', at) y WHERE y.policy_version_id IS NOT NULL)
                           AND NOT pol.default_route_serves(p_tenant, root, 'PublishRecipeBOM', '{"family_key":"NONMONETARY_REQUEST"}') THEN '{"state":"HELD","reason":"REVIEW_ROUTE_MISSING"}'::jsonb
                      ELSE jsonb_build_object('task', 'RECIPE', 'op', 'request_recipe', 'acts', ARRAY['PublishRecipeBOM','PublishRecipeBOM'], 'places', ARRAY[root,biz]) END;
        ELSE
            k := api._ui_role_missing(p_tenant, p_entity, p_business, ARRAY['WORK_IN_PROGRESS'], at);
            x := api._ui_place_for(p_tenant, ARRAY['ReleaseWorkOrder'], p_shops, p_me);
            d := CASE WHEN k IS NOT NULL THEN jsonb_build_object('task', 'SWITCH_ON', 'op', 'set_account_role', 'acts', ARRAY['SetAccountRole'], 'places', ARRAY[leaf], 'role_key', k)
                      ELSE jsonb_build_object('task', 'RELEASE', 'op', 'release_work_order', 'acts', ARRAY['ReleaseWorkOrder'], 'places', ARRAY[x], 'place', x) END;
        END IF;
    END IF;
    goods := p_goods OR coalesce(d->>'state', '')='DONE';
    result := result || jsonb_build_array(d || '{"key":"making"}');

    -- ---- from one shop to another: only where there are two
    d := NULL;
    SELECT w.id, w.occurrence_id, s.now, api._site_scope(p_tenant, w.from_site_id) AS from_place, api._site_scope(p_tenant, w.to_site_id) AS to_place, q.request_id, q.approved, q.asked_by, q.voted, q.document,
           (SELECT c.actor_id FROM ops.occurrence c WHERE c.tenant_id=p_tenant AND c.id=w.occurrence_id) AS sender INTO r
      FROM inv.transfer w CROSS JOIN LATERAL (SELECT api._transfer_state(p_tenant, w.id) AS now) s
      LEFT JOIN jsonb_to_recordset(p_open->'SettleTransfer') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], document jsonb, asked_at timestamptz) ON (q.document->>'transfer_id')::uuid=w.id
     WHERE w.tenant_id=p_tenant AND w.business_id=p_business ORDER BY (s.now IN ('RECEIVED','SETTLED')) DESC, q.approved DESC NULLS LAST, q.asked_at DESC NULLS LAST, w.created_at DESC, w.id LIMIT 1;
    IF r.now IN ('RECEIVED','SETTLED') THEN d := '{"state":"DONE"}';
    ELSIF r.now='DISPATCHED' THEN d := jsonb_build_object('task', 'RECEIVE', 'op', 'b04_confirm_receipt', 'acts', ARRAY['ConfirmReceipt'], 'papers', paper, 'places', ARRAY[r.to_place], 'place', r.to_place, 'never', ARRAY[r.sender]);
    ELSIF r.id IS NOT NULL THEN
        d := CASE WHEN r.request_id IS NULL THEN jsonb_build_object('task', 'SETTLE', 'op', 'request_transfer_settlement_approval', 'acts', ARRAY['SettleTransfer','SettleTransfer'], 'places', ARRAY[r.from_place,root])
                  WHEN r.approved THEN jsonb_build_object('task', 'FINISH', 'op', 'b04_settle_transfer', 'acts', ARRAY['SettleTransfer','SettleTransfer'],
                       'places', ARRAY[CASE r.document->>'settlement_kind' WHEN 'RECEIVED_LATER' THEN r.to_place ELSE r.from_place END,root], 'never', r.voted)
                  ELSE jsonb_build_object('task', 'REVIEW', 'never', r.asked_by || r.voted || api._ui_involved(p_tenant, 'SettleTransfer', r.document)) END || jsonb_build_object('place', r.from_place);
    ELSIF cardinality(p_shops)>1 THEN
        k := api._ui_role_missing(p_tenant, p_entity, p_business, ARRAY['GOODS_IN_TRANSIT'], at);
        x := api._ui_place_for(p_tenant, ARRAY['DispatchStock'], p_shops, p_me);
        d := CASE WHEN NOT goods THEN '{"state":"LATER","after":"receipt"}'::jsonb
                  WHEN k IS NOT NULL THEN jsonb_build_object('task', 'SWITCH_ON', 'op', 'set_account_role', 'acts', ARRAY['SetAccountRole'], 'places', ARRAY[leaf], 'role_key', k, 'optional', true)
                  ELSE jsonb_build_object('task', 'SEND', 'op', 'b04_dispatch_stock', 'acts', ARRAY['DispatchStock'], 'papers', paper, 'places', ARRAY[x], 'place', x, 'optional', true) END;
    END IF;
    IF d IS NOT NULL THEN result := result || jsonb_build_array(d || '{"key":"transfer"}'); END IF;

    -- ---- a sale: the settings, the price, an open drawer, and the money, unless it is on credit. What the customer brings back later does not undo that something was sold
    d := NULL;
    sold := EXISTS (SELECT FROM com.customer_order c JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id WHERE c.tenant_id=p_tenant AND s.business_id=p_business);
    paid := sold AND EXISTS (SELECT FROM com.customer_order c JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id WHERE c.tenant_id=p_tenant AND s.business_id=p_business
                               AND (c.on_credit OR c.open_item_id IS NULL OR api._order_unpaid(p_tenant, c.open_item_id)<=0));
    own := coalesce((SELECT g.cash_only_into_own_drawer FROM com.sales_setting g WHERE g.tenant_id=p_tenant AND g.business_id=p_business ORDER BY g.revision DESC LIMIT 1), false);
    IF paid THEN d := '{"state":"DONE"}';
    ELSIF sold THEN
        SELECT c.id, api._site_scope(p_tenant, c.site_id) AS place INTO r FROM com.customer_order c JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id
         WHERE c.tenant_id=p_tenant AND s.business_id=p_business ORDER BY c.sold_at DESC, c.id LIMIT 1;
        d := api._ui_drawer_task(p_tenant, r.place, p_me, own, jsonb_build_object('task', 'TAKE_CASH', 'op', 'b04_record_cash_tender', 'acts', ARRAY['RecordCashTender'], 'order_id', r.id));
    ELSIF NOT goods THEN d := '{"state":"LATER","after":"receipt"}';
    ELSIF cardinality(p_shops)=0 THEN d := no_shop;
    ELSIF NOT api._has_effect_rule(p_tenant, 'CommitOrder', at) THEN d := '{"state":"HELD","reason":"SALE_POLICY_HELD"}';
    ELSIF NOT EXISTS (SELECT FROM org.locale_policy l WHERE l.tenant_id=p_tenant AND l.business_id=p_business) THEN d := '{"state":"HELD","reason":"BUSINESS_TIMEZONE_HELD"}';
    ELSE
        k := api._ui_role_missing(p_tenant, p_entity, p_business, ARRAY['COST_OF_GOODS','SALES_REVENUE','CUSTOMER_RECEIVABLE','CASH_ON_HAND'], at);
        SELECT g.price_needs_second_person INTO second FROM com.sales_setting g WHERE g.tenant_id=p_tenant AND g.business_id=p_business ORDER BY g.revision DESC LIMIT 1;
        IF k IS NOT NULL THEN d := jsonb_build_object('task', 'SWITCH_ON', 'op', 'set_account_role', 'acts', ARRAY['SetAccountRole'], 'places', ARRAY[leaf], 'role_key', k);
        ELSIF second IS NULL THEN d := jsonb_build_object('task', 'SWITCH_ON', 'op', 'set_sales_settings', 'acts', ARRAY['SetSalesSettings'], 'places', ARRAY[biz]);
        ELSIF NOT EXISTS (SELECT FROM com.price_rule p WHERE p.tenant_id=p_tenant AND p.scope_id=biz AND p.effective_from<=at) THEN
            SELECT min(p.effective_from) AS starts INTO o FROM com.price_rule p WHERE p.tenant_id=p_tenant AND p.scope_id=biz;
            -- a list somebody has prepared and nobody has put into force
            SELECT p.prepared_by INTO r FROM com.price_draft p WHERE p.tenant_id=p_tenant AND p.scope_id=biz AND p.base_revision=0 ORDER BY p.created_at DESC, p.id LIMIT 1;
            d := CASE WHEN o.starts IS NOT NULL THEN jsonb_build_object('state', 'WAITING', 'task', 'START', 'starts_at', o.starts)
                      WHEN r.prepared_by IS NOT NULL THEN jsonb_build_object('task', 'PRICE', 'op', 'approve_price', 'acts', ARRAY['ApprovePrice'], 'places', ARRAY[biz], 'never', CASE WHEN second THEN ARRAY[r.prepared_by] ELSE '{}' END)
                      ELSE jsonb_build_object('task', 'PRICE', 'op', 'prepare_price_list', 'acts', ARRAY['PreparePriceList'], 'places', ARRAY[biz]) END;
        ELSE
            SELECT * INTO r FROM api._ui_live_drawer(p_tenant, p_shops, p_me);
            x := coalesce(r.place, api._ui_place_for(p_tenant, ARRAY['ManageCashShift','CommitOrder'], p_shops, p_me));
            d := CASE WHEN r.now='OPEN' THEN jsonb_build_object('task', 'SELL', 'op', 'commit_order', 'acts', ARRAY['CommitOrder'])
                      -- a drawer on hold is let go by somebody else than who held it and whose it is
                      WHEN r.now='HELD' THEN jsonb_build_object('task', 'DRAWER_OPEN', 'op', 'b04_manage_cash_shift', 'acts', ARRAY['ManageCashShift'], 'never', ARRAY[r.custodian_id, r.held_by])
                      ELSE jsonb_build_object('task', 'DRAWER_OPEN', 'op', 'b04_manage_cash_shift', 'acts', ARRAY['ManageCashShift'], 'papers', ARRAY['OpenEvidenceIntent','RegisterCashCountEvidence'], 'better', ARRAY['CommitOrder','RecordCashTender']) END
                 || jsonb_build_object('places', ARRAY[x], 'place', x);
        END IF;
    END IF;
    result := result || jsonb_build_array(d || '{"key":"sale"}');

    -- ---- goods back from a customer: always with another person's yes; and the money that goes back with them
    d := NULL;
    IF NOT sold THEN d := '{"state":"LATER","after":"sale"}';
    ELSIF EXISTS (SELECT FROM com.customer_order c JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id WHERE c.tenant_id=p_tenant AND s.business_id=p_business
             AND (EXISTS (SELECT FROM com.order_cancellation z WHERE z.tenant_id=p_tenant AND z.order_id=c.id) OR EXISTS (SELECT FROM com.return_case z WHERE z.tenant_id=p_tenant AND z.order_id=c.id))) THEN
        -- what is still owed to a customer; who agreed to the return does not give its money
        SELECT z.* INTO r FROM (
            SELECT c.id, c.site_id, y.returned_at AS at, y.approver_id, com.return_owed_back(p_tenant, y.id)>0 AS owed FROM com.return_case y JOIN com.customer_order c ON c.tenant_id=p_tenant AND c.id=y.order_id WHERE y.tenant_id=p_tenant AND c.business_id=p_business
            UNION ALL
            SELECT c.id, c.site_id, y.cancelled_at, y.approver_id, EXISTS (SELECT FROM fin.open_item_allocation a WHERE a.tenant_id=p_tenant AND a.open_item_id=c.open_item_id AND a.original_allocation_id IS NULL
                                                                              AND NOT EXISTS (SELECT FROM fin.open_item_allocation b WHERE b.tenant_id=p_tenant AND b.original_allocation_id=a.id))
              FROM com.order_cancellation y JOIN com.customer_order c ON c.tenant_id=p_tenant AND c.id=y.order_id WHERE y.tenant_id=p_tenant AND c.business_id=p_business) z ORDER BY z.owed, z.at DESC, z.id LIMIT 1;
        d := CASE WHEN NOT r.owed THEN '{"state":"DONE"}'::jsonb
                  ELSE api._ui_drawer_task(p_tenant, api._site_scope(p_tenant, r.site_id), p_me, own,
                         jsonb_build_object('task', 'GIVE_CASH', 'op', 'b04_record_verified_refund', 'acts', ARRAY['RecordVerifiedRefund'], 'order_id', r.id, 'never', ARRAY[r.approver_id])) END;
    ELSE
        SELECT q.*, a.action, api._site_scope(p_tenant, c.site_id) AS place INTO r FROM unnest(ARRAY['AcceptReturn','CancelOrder']) a(action)
          CROSS JOIN LATERAL jsonb_to_recordset(p_open->a.action) AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], document jsonb, asked_at timestamptz)
          JOIN com.customer_order c ON c.tenant_id=p_tenant AND c.id=(q.document->>'order_id')::uuid JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id AND s.business_id=p_business
         ORDER BY q.approved DESC, q.asked_at DESC, q.request_id LIMIT 1;
        IF r.request_id IS NULL THEN SELECT api._site_scope(p_tenant, c.site_id) INTO x FROM com.customer_order c JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id
              WHERE c.tenant_id=p_tenant AND s.business_id=p_business ORDER BY c.sold_at DESC, c.id LIMIT 1;
        ELSE x := r.place; END IF;
        d := CASE WHEN r.request_id IS NULL THEN jsonb_build_object('task', 'REQUEST', 'op', 'request_part_return_approval', 'acts', ARRAY['AcceptReturn','AcceptReturn'], 'places', ARRAY[x,root], 'optional', true)
                  WHEN r.approved THEN jsonb_build_object('task', 'FINISH', 'op', CASE r.action WHEN 'AcceptReturn' THEN 'accept_return' ELSE 'cancel_order' END, 'acts', ARRAY[r.action], 'places', ARRAY[x], 'never', r.voted)
                  ELSE jsonb_build_object('task', 'REVIEW', 'never', r.asked_by || r.voted || com.sale_hands(p_tenant, (r.document->>'order_id')::uuid)) END || jsonb_build_object('place', x);
    END IF;
    result := result || jsonb_build_array(d || '{"key":"sale_back"}');

    -- ---- the drawer is counted and closed
    d := NULL;
    IF NOT paid THEN d := '{"state":"LATER","after":"sale"}';
    ELSIF EXISTS (SELECT FROM pay.cash_shift c JOIN org.site s ON s.tenant_id=p_tenant AND s.id=c.site_id JOIN pay.cash_shift_event e ON e.tenant_id=p_tenant AND e.shift_id=c.id AND e.kind='CLOSE'
                   WHERE c.tenant_id=p_tenant AND s.business_id=p_business) THEN d := '{"state":"DONE"}';
    ELSE
        SELECT * INTO r FROM api._ui_live_drawer(p_tenant, p_shops, p_me);
        d := CASE WHEN r.place IS NULL THEN no_shop      -- its shop is not open any more
                  WHEN r.now='HELD' THEN jsonb_build_object('task', 'DRAWER_OPEN', 'op', 'b04_manage_cash_shift', 'acts', ARRAY['ManageCashShift'], 'places', ARRAY[r.place], 'place', r.place, 'never', ARRAY[r.custodian_id, r.held_by])
                  ELSE jsonb_build_object('task', 'DRAWER_CLOSE', 'op', 'b04_manage_cash_shift', 'acts', ARRAY['ManageCashShift'], 'papers', ARRAY['OpenEvidenceIntent','RegisterCashCountEvidence'], 'places', ARRAY[r.place], 'place', r.place) END;
    END IF;
    result := result || jsonb_build_array(d || '{"key":"day_end"}');

    -- a step at one shop says which one
    RETURN (SELECT jsonb_agg(q.s || coalesce((SELECT jsonb_build_object('site_id', g.site_id) FROM iam.scope_registry g WHERE g.tenant_id=p_tenant AND g.id=(q.s->>'place')::uuid), '{}'::jsonb) ORDER BY q.o)
              FROM jsonb_array_elements(result) WITH ORDINALITY q(s, o));
END $$;
