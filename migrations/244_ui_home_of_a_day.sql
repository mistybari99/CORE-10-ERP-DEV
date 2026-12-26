-- 244 (PROVISIONAL number; lane L4, C10-CONNECT). The home of a business shows the way through a whole day (Center H-21.39; C10-SCREENS on #112, 8090792731).
-- Read only: no table, grant, hold or registry row changes here, and no rule.
--   THE GAP. The numbered way ended at the books. A person who had bought, received and paid found no next step to running costs, to making goods, to the shop, the sale, a return and the drawer.
--   * api._ui_day_steps (new, private): the steps after the seventh, each from what stands in the records: expense, making, transfer, sale, sale_back, day_end. A cost taken back and a yield taken back
--     are not done. A sale is done when its money came or when it is on credit (TAKE_CASH until then), and stays done when the customer brings the goods back: that is the step after it, and it is
--     done when nothing is owed back any more (GIVE_CASH). Both name the sale (order_id). transfer stands there only where the business has two open shops. While the business has not
--     switched production on, making says SWITCH_ON with optional: true: a shop that makes nothing has nothing to do there, and the page need not wait for it. The same for goods between two shops and goods back from a customer that nobody has begun.
--   * A step at one shop says which one (site_id). An account the books still need is named (role_key) and asked for before the work that would be refused without it.
--   * What a page needs is asked for together (C10-FLOW, 8092985333): the paper and the command of one press are one person's, and the page has to find the place: api._ui_who_opens (new, private).
--     Whoever cannot open it gets SwitchContext there with the rest. Without this the home sent the receiver of goods to a page that could not open.
--   * api._ui_rule_task and api._ui_step (new, private): the task of a method and what a step says, as 242 had them, now for more than one method and more than seven steps. api._ui_place_for: the shop where I can, else
--     where somebody can. api._ui_business_steps and api.ui_business_home (197) use them; the first seven steps say what they said.
--   * api.ui_business_home: who holds one of the rights of the new steps at this business opens the page too, and reads whose turn it is. Figures stay the Owner's.
--   * No amount of a drawer, a cost or a sale is in a step (K-168 (4)).
-- K-3: each replaced body is checked by its hash first. Renumbering: the file name and the '244' in the messages. Tests: tests/app-home-day.test.mjs, tests/app-business-home.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_business_steps(uuid,uuid,uuid,uuid,boolean,jsonb)')) IS DISTINCT FROM '99e5d646609653e5361893c75fd0a2403c98f3cf489e50d224d1cb1db767a103' THEN
        RAISE EXCEPTION '244 base differs from the reviewed body of api._ui_business_steps (242)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_business_home(text,uuid,uuid,uuid)')) IS DISTINCT FROM 'c049acbf4f5550bddbb601ab487f876430783e2a12b8fd52ce36d0656be962f0' THEN
        RAISE EXCEPTION '244 base differs from the reviewed body of api.ui_business_home (197)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api._ui_place_for(p_tenant uuid, p_acts text[], p_shops uuid[], p_me uuid) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT s.id FROM unnest(p_shops) WITH ORDINALITY s(id, o) CROSS JOIN LATERAL api._ui_who_can(p_tenant, p_acts, array_fill(s.id, ARRAY[cardinality(p_acts)]), NULL, NULL) w(people)
     ORDER BY p_me = ANY (w.people) DESC, cardinality(w.people)>0 DESC, s.o LIMIT 1
$$;

-- What brings the method of one schema into force: the paper and its proof, the reviews, the request and the registration (133). 'state' only where nobody has to act.
CREATE FUNCTION api._ui_rule_task(p_tenant uuid, p_schema text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE at timestamptz := clock_timestamp(); root uuid := mdm._tenant_root(p_tenant); h pol.capability_handler_schema; rel uuid; r record;
        st text; job text; op text; acts text[]; places uuid[]; never uuid[] := '{}'; one_only uuid; platform text; why text; starts timestamptz;
BEGIN
    SELECT * INTO h FROM pol.capability_handler_schema c WHERE c.schema_version=p_schema;
    SELECT min(d.effective_from) INTO starts FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.family_key='method_version_ref' AND d.schema_version=h.schema_version AND d.effective_from>at;
    IF starts IS NOT NULL THEN st := 'WAITING'; job := 'START';
    ELSIF pol.capability_reconciliation(h.action_key)='RECONCILED' THEN
        -- the open request of the rule; an approval that 133 would refuse now (used, its paper run out, its route replaced) is none
        SELECT q.id, q.state='APPROVED' AS approved, q.requested_by, ARRAY(SELECT d.reviewer_id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=q.id) AS voted INTO r
          FROM pol.action_request q JOIN pol.review_intent_binding v ON v.tenant_id=p_tenant AND v.request_id=q.id
         WHERE q.tenant_id=p_tenant AND q.scope_id=root AND q.action_key='RegisterRuleDefinition' AND q.payload->>'family_key'='method_version_ref' AND q.payload->>'schema_version'=h.schema_version
           AND EXISTS (SELECT FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.id::text=q.payload->>'evidence_intent_id' AND i.expires_at>at)
           AND CASE WHEN q.state='APPROVED' THEN api._ui_request_state(p_tenant, q.id, q.state)='APPROVED' AND NOT EXISTS (SELECT FROM pol.registered_definition d JOIN pol.review_decision y ON y.tenant_id=p_tenant AND y.id=d.approval_id WHERE d.tenant_id=p_tenant AND y.request_id=q.id)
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
    RETURN jsonb_strip_nulls(jsonb_build_object('state', st, 'task', job, 'op', op, 'acts', to_jsonb(acts), 'places', to_jsonb(places), 'never', to_jsonb(never), 'only', one_only, 'platform', platform, 'reason', why, 'starts_at', starts));
END $$;

-- Of these people, those whose page finds the place of the work: the Owner and whoever gives rights read every place; everybody else those where they may choose to work (SwitchContext). A page
-- of a business or a legal entity also opens from the root, for a right that is held there; a page of a shop does not.
CREATE FUNCTION api._ui_who_opens(p_tenant uuid, p_people uuid[], p_acts text[], p_places uuid[]) RETURNS uuid[]
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(array_agg(p.id ORDER BY p.id), '{}') FROM iam.principal p
     WHERE p.id = ANY (p_people) AND (p.id = iam.workspace_owner(p_tenant) OR iam.root_grant_fact(p.auth_subject, p_tenant, mdm._tenant_root(p_tenant), 'GrantAuthority') IS NOT DISTINCT FROM 'ROOT_ALLOW_FACT'
        OR NOT EXISTS (SELECT FROM unnest(p_acts, p_places) q(act, place) JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=q.place AND g.scope_kind<>'TENANT'
                        WHERE NOT EXISTS (SELECT FROM iam.resolve_scope_fact(p.auth_subject, p_tenant, q.place, 'SwitchContext') f WHERE f.fact LIKE '%_ALLOW_FACT')
                          AND (g.scope_kind='SITE' OR NOT EXISTS (SELECT FROM iam.resolve_scope_fact(p.auth_subject, p_tenant, mdm._tenant_root(p_tenant), q.act) f WHERE f.fact LIKE '%_ALLOW_FACT'))))
$$;

-- One step as the page reads it, from its draft: whose turn it is, or which right nobody holds yet.
CREATE FUNCTION api._ui_step(p_tenant uuid, p_me uuid, p_owner boolean, p_no integer, p_draft jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE root uuid := mdm._tenant_root(p_tenant); st text := p_draft->>'state'; job text := p_draft->>'task'; op text := p_draft->>'op'; platform text := p_draft->>'platform'; why text := p_draft->>'reason';
        acts text[] := ARRAY(SELECT jsonb_array_elements_text(p_draft->'acts')); places uuid[] := ARRAY(SELECT jsonb_array_elements_text(p_draft->'places')::uuid);
        never uuid[] := array_remove(ARRAY(SELECT jsonb_array_elements_text(p_draft->'never')::uuid), NULL); one_only uuid := (p_draft->>'only')::uuid;
        papers text[] := CASE WHEN p_draft ? 'papers' THEN ARRAY(SELECT jsonb_array_elements_text(p_draft->'papers')) END; better text[]; work text[]; work_at uuid[]; can uuid[]; next_ones uuid[]; best uuid; step jsonb;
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
            can := api._ui_who_opens(p_tenant, api._ui_who_can(p_tenant, acts || better, places || array_fill(places[1], ARRAY[cardinality(better)]), never, one_only), acts, places);
            IF cardinality(better)>0 AND cardinality(can)=0 THEN can := api._ui_who_opens(p_tenant, api._ui_who_can(p_tenant, acts, places, never, one_only), acts, places); END IF;
            -- nobody: then the right to work at that place is among what may be missing
            IF cardinality(can)=0 THEN
                -- and what nobody at all may do next is given in the same go
                IF cardinality(better)>0 AND cardinality(api._ui_who_can(p_tenant, better, array_fill(places[1], ARRAY[cardinality(better)]), NULL, NULL))=0 THEN
                    places := places || array_fill(places[1], ARRAY[cardinality(better)]); acts := acts || better; END IF;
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

-- The first of these roles that names no account the books could use now.
CREATE FUNCTION api._ui_role_missing(p_tenant uuid, p_entity uuid, p_business uuid, p_roles text[], p_at timestamptz) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE k text;
BEGIN
    FOREACH k IN ARRAY p_roles LOOP
        BEGIN PERFORM api._account_role_at(p_tenant, p_entity, p_business, k, p_at);
        EXCEPTION WHEN object_not_in_prerequisite_state THEN RETURN k; END;
    END LOOP;
    RETURN NULL;
END $$;

-- A drawer that is not closed: mine first, an open one before one on hold.
CREATE FUNCTION api._ui_live_drawer(p_tenant uuid, p_shops uuid[], p_me uuid) RETURNS TABLE (place uuid, custodian_id uuid, now text, held_by uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT g.id, c.custodian_id, coalesce(e.state, 'OPEN'), e.actor_id FROM pay.cash_shift c JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.site_id=c.site_id AND g.scope_kind='SITE' AND g.id = ANY (p_shops)
      LEFT JOIN LATERAL (SELECT v.state, v.actor_id FROM pay.cash_shift_event v WHERE v.tenant_id=p_tenant AND v.shift_id=c.id ORDER BY v.event_no DESC LIMIT 1) e ON true
     WHERE c.tenant_id=p_tenant AND coalesce(e.state, 'OPEN')<>'CLOSED' ORDER BY (c.custodian_id=p_me) DESC, coalesce(e.state, 'OPEN')='OPEN' DESC, c.opened_at DESC, c.id LIMIT 1
$$;

-- Cash is taken or given at the drawer that is open at this shop; only by whose drawer it is where the business says so. Without an open one, that comes first.
CREATE FUNCTION api._ui_drawer_task(p_tenant uuid, p_place uuid, p_me uuid, p_own boolean, p_task jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE r record;
BEGIN
    IF p_place IS NULL THEN RETURN '{"state":"HELD","reason":"NO_OPEN_SITE"}'; END IF;      -- the shop has closed since
    SELECT * INTO r FROM api._ui_live_drawer(p_tenant, ARRAY[p_place], p_me);
    RETURN CASE WHEN r.now='OPEN' THEN p_task || CASE WHEN p_own THEN jsonb_build_object('only', r.custodian_id) ELSE '{}'::jsonb END
                WHEN r.now='HELD' THEN jsonb_build_object('task', 'DRAWER_OPEN', 'op', 'b04_manage_cash_shift', 'acts', ARRAY['ManageCashShift'], 'never', ARRAY[r.custodian_id, r.held_by])
                ELSE jsonb_build_object('task', 'DRAWER_OPEN', 'op', 'b04_manage_cash_shift', 'acts', ARRAY['ManageCashShift'], 'papers', ARRAY['OpenEvidenceIntent','RegisterCashCountEvidence']) END
           || jsonb_build_object('places', ARRAY[p_place], 'place', p_place);
END $$;

-- The steps after the books, as drafts for api._ui_step.
CREATE FUNCTION api._ui_day_steps(p_tenant uuid, p_business uuid, p_entity uuid, p_me uuid, p_shops uuid[], p_open jsonb, p_goods boolean) RETURNS jsonb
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
                      ELSE jsonb_build_object('task', 'DRAWER_OPEN', 'op', 'b04_manage_cash_shift', 'acts', ARRAY['ManageCashShift'], 'papers', ARRAY['OpenEvidenceIntent','RegisterCashCountEvidence'], 'better', ARRAY['CommitOrder']) END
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

CREATE OR REPLACE FUNCTION api._ui_business_steps(p_tenant uuid, p_business uuid, p_entity uuid, p_me uuid, p_owner boolean, p_open jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE
    keys constant text[] := ARRAY['price_rule','opening','order','receipt','bill','payment','books'];
    at timestamptz := clock_timestamp(); root uuid := mdm._tenant_root(p_tenant); leaf uuid := api._entity_scope(p_tenant, p_entity);
    has boolean[]; shops uuid[]; r record; b mdm.opening_batch; plan jsonb; stager uuid; x uuid; msg text;
    n integer; st text; job text; op text; acts text[]; places uuid[]; never uuid[]; one_only uuid; later text; why text;
    draft jsonb; result jsonb := '[]';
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
        draft := NULL; st := NULL; job := NULL; op := NULL; acts := NULL; places := NULL; never := '{}'; one_only := NULL; later := NULL; why := NULL;
        IF has[n] THEN st := 'DONE';
        ELSIF n=1 THEN
            draft := api._ui_rule_task(p_tenant, pol.stock_valuation_schema());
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
                    x := api._ui_place_for(p_tenant, acts, shops, p_me); places := ARRAY[x,x,x];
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
                   AND (api._ui_request_state(p_tenant, q.id, q.state)='APPROVED' OR (q.state IN ('SUBMITTED','PENDING') AND v.valid_until>at)) ORDER BY (q.state='APPROVED') DESC, q.created_at DESC, q.id LIMIT 1;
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

        draft := coalesce(draft, jsonb_strip_nulls(jsonb_build_object('state', st, 'task', job, 'op', op, 'acts', to_jsonb(acts), 'places', to_jsonb(places), 'never', to_jsonb(never), 'only', one_only, 'after', later, 'reason', why)));
        result := result || jsonb_build_array(api._ui_step(p_tenant, p_me, p_owner, n, draft || jsonb_build_object('key', keys[n])));
    END LOOP;
    -- the rest of a day (H-21.39)
    FOR draft IN SELECT d.value FROM jsonb_array_elements(api._ui_day_steps(p_tenant, p_business, p_entity, p_me, shops, p_open, has[2] OR has[4])) WITH ORDINALITY d(value, o) ORDER BY d.o LOOP
        result := result || jsonb_build_array(api._ui_step(p_tenant, p_me, p_owner, jsonb_array_length(result)+1, draft));
    END LOOP;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_business_home(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); is_owner boolean; me record; at timestamptz := statement_timestamp(); shop org.business; ent uuid; result jsonb;
        rights constant text[] := ARRAY['RegisterRuleDefinition','RecordEvidence','StageOpeningR1','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','MatchSupplierInvoice','RegisterBankAccount',
            'RecordManualBankTender','ReviewAction',
            'RegisterExpenseEvidence','RecordOperatingExpense','SetBusinessOption','SetBusinessItemProfile','PublishRecipeBOM','ReleaseWorkOrder','ConsumeInputs','RecordYield','SetAccountRole','DispatchStock','ConfirmReceipt',
            'SettleTransfer','SetSalesSettings','PreparePriceList','ApprovePrice','ManageCashShift','CommitOrder','RecordCashTender','AcceptReturn','CancelOrder','RecordVerifiedRefund'];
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
               FROM unnest(ARRAY['ApproveOpening','AuthorizePurchase','RecordManualBankTender','RecordOperatingExpense','RecordYield','SettleTransfer','AcceptReturn','CancelOrder']) a(action_key))) END);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._ui_place_for(uuid,text[],uuid[],uuid)','api._ui_rule_task(uuid,text)','api._ui_step(uuid,uuid,boolean,integer,jsonb)','api._ui_who_opens(uuid,uuid[],text[],uuid[])','api._ui_role_missing(uuid,uuid,uuid,text[],timestamptz)',
                             'api._ui_live_drawer(uuid,uuid[],uuid)','api._ui_drawer_task(uuid,uuid,uuid,boolean,jsonb)','api._ui_day_steps(uuid,uuid,uuid,uuid,uuid[],jsonb,boolean)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;
