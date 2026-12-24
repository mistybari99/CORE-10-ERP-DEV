-- 130 (PROVISIONAL file number; the final number is set by the Integrator at the train; card W2 #178, lane L2, C10-PURCHASE): ResolveInvoiceMatch r1,
-- what another person does with a supplier bill that was stored HELD. Ruled by K-154 (5) under H-21.28; K-144 (4), K-151. The Master names no command
-- for it, so the command number in BP_Commands is control's to give.
--
-- What it is: a bill that does not agree with its order, or whose number resembles another bill's, is stored HELD by C-026 (127/129) and has no effect.
-- One other person looks at it once and says:
--   * RELEASE, 'this is another bill': the bill is posted as C-026 would have posted it, now, from the request kept with it. That person names the bills
--     it resembles (other_bill_ids); a resembled bill that is not named still holds it, a named one it does not resemble is refused (127).
--   * WITHDRAW, 'this bill does not count' (the same bill, or a wrong one): nothing is posted, ever, from it. The right bill can be entered again.
-- The HELD bill itself is never changed (it is append-only); the answer is a row beside it, and a released bill is a second, MATCHED match.
--
-- What 130 opens, and only that:
--   * table pur.invoice_match_resolution: append-only, one row for a HELD match, produced only by api.resolve_invoice_match as c10_definer under the live
--     synthetic marker. A row guard keeps the second person, the HELD state and the link to the released bill also below the command.
--   * api.resolve_invoice_match, contract resolve-invoice-match.synthetic.r1; K-1 SUPPORTED MONETARY (a release makes a payable), no default grant; K-5 MANDATORY.
--
-- Request: match_id, decision (RELEASE or WITHDRAW), reason (1 to 500 characters), and for RELEASE other_bill_ids (1 to 100 match ids).
-- Result: result_id (the resolution), command_receipt_id, audit_seq, replayed. The projection names the decision, the released match, journals and payables.
--
-- Rules:
--   * WHERE: the scope of the bill's legal entity, as 129. An unknown bill and a bill of an entity without a grant give one and the same answer (42501).
--   * WHO: never the person who entered the bill (42501 invoice_resolution_needs_another_person), for both decisions.
--   * WHAT can be released in r1: only a bill held for its number. A dearer or cheaper price waits for the variance rule and its account (K-140); a bill whose
--     quantities do not add up is wrong and is entered again; above the ordered quantity or the order's limit needs its own approval of that amount. For
--     all of them RELEASE is HELD with that re-entry, and WITHDRAW works.
--   * At the release everything is judged again by the plan of 126 and the writer of 127. When the bill no longer agrees, the release is refused as a whole.
-- Lock order: request key, the bill ('pur.invoice_match_resolution:<tenant>:<match>'), then as 129.
-- K-3: replaces no function. Renumbering: the file name and the two '130' in the last section.
-- Tests: tests/b04-pur-match-command-postgres.mjs (receipt key b04_pmc_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._supplier_invoice_basis(uuid,jsonb,timestamptz)') IS NULL OR to_regprocedure('api._supplier_invoice_as_sent(jsonb)') IS NULL THEN
        RAISE EXCEPTION '130 requires 129' USING ERRCODE='55000'; END IF;
    IF to_regclass('pur.invoice_match_resolution') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action WHERE action_key='ResolveInvoiceMatch') THEN
        RAISE EXCEPTION '130 expects none of its objects before it' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. table
CREATE TABLE pur.invoice_match_resolution (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    match_id uuid NOT NULL,                                                  -- the HELD bill
    decision text NOT NULL CONSTRAINT imr_decision_known CHECK (decision IN ('RELEASE','WITHDRAW')),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
    released_match_id uuid,                                                  -- the MATCHED bill a release made
    entered_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    resolved_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    occurrence_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    CONSTRAINT imr_another_person CHECK (entered_by <> resolved_by),
    CONSTRAINT imr_release_names_its_bill CHECK ((decision = 'RELEASE') = (released_match_id IS NOT NULL)),
    CONSTRAINT imr_not_itself CHECK (released_match_id <> match_id),
    UNIQUE (tenant_id, id),
    CONSTRAINT imr_once UNIQUE (tenant_id, match_id),
    CONSTRAINT imr_released_once UNIQUE (tenant_id, released_match_id),
    UNIQUE (tenant_id, occurrence_id),
    FOREIGN KEY (tenant_id, match_id) REFERENCES pur.invoice_match(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, released_match_id) REFERENCES pur.invoice_match(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX imr_entered_by ON pur.invoice_match_resolution(entered_by);
CREATE INDEX imr_resolved_by ON pur.invoice_match_resolution(resolved_by);
CREATE INDEX imr_marker ON pur.invoice_match_resolution(synthetic_marker_id);

-- ---------------------------------------------------------------- 2. producer guard, history, RLS, privileges
CREATE FUNCTION pur.guard_invoice_resolution_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE m record;
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: INVOICE_RESOLUTION_PRODUCER_ONLY: pur.invoice_match_resolution is produced only by api.resolve_invoice_match (ResolveInvoiceMatch); re-entry another producer only with its own K-1 row, K-3 owner and independent review'
            USING ERRCODE='55000'; END IF;
    SELECT x.state, x.supplier_id, x.entity_id, x.invoice_number, o.actor_id INTO m FROM pur.invoice_match x
      JOIN ops.occurrence o ON o.tenant_id = x.tenant_id AND o.id = x.occurrence_id WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.match_id;
    IF m.state IS DISTINCT FROM 'HELD' OR m.actor_id <> NEW.entered_by
       OR NOT EXISTS (SELECT FROM ops.occurrence o WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.occurrence_id AND o.actor_id = NEW.resolved_by)
       OR (NEW.released_match_id IS NOT NULL AND NOT EXISTS (SELECT FROM pur.invoice_match r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.released_match_id
             AND r.state = 'MATCHED' AND r.occurrence_id = NEW.occurrence_id AND (r.supplier_id, r.entity_id, r.invoice_number) = (m.supplier_id, m.entity_id, m.invoice_number))) THEN
        RAISE EXCEPTION 'invoice_resolution_not_of_a_held_bill' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.invoice_match_resolution FOR EACH ROW EXECUTE FUNCTION pur.guard_invoice_resolution_insert();
CREATE TRIGGER preserve_invoice_resolution_history BEFORE UPDATE OR DELETE OR TRUNCATE ON pur.invoice_match_resolution
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE pur.invoice_match_resolution ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pur.invoice_match_resolution FROM PUBLIC;
GRANT SELECT, INSERT ON pur.invoice_match_resolution TO c10_definer;
CREATE POLICY c10_definer_select ON pur.invoice_match_resolution FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_insert ON pur.invoice_match_resolution FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
REVOKE ALL ON FUNCTION pur.guard_invoice_resolution_insert() FROM PUBLIC;

-- ---------------------------------------------------------------- 3. ResolveInvoiceMatch
CREATE FUNCTION api.resolve_invoice_match(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); uu constant text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
        q jsonb := p_request; rel boolean; others jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; m record; req jsonb; b jsonb; out jsonb;
        at timestamptz; s bigint; res jsonb; rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR jsonb_typeof(q) IS DISTINCT FROM 'object'
       OR jsonb_typeof(q->'match_id') IS DISTINCT FROM 'string' OR (q->>'match_id') COLLATE "C" !~ uu
       OR jsonb_typeof(q->'decision') IS DISTINCT FROM 'string' OR (q->>'decision') NOT IN ('RELEASE','WITHDRAW')
       OR jsonb_typeof(q->'reason') IS DISTINCT FROM 'string' OR char_length(q->>'reason') > 500 OR (q->>'reason') !~ '[^[:space:]]'
       OR EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('match_id','decision','reason','other_bill_ids'))
       OR (q ? 'other_bill_ids') <> (q->>'decision' = 'RELEASE') THEN
        RAISE EXCEPTION 'resolve_invoice_match_request_invalid' USING ERRCODE='23514'; END IF;
    rel := q->>'decision' = 'RELEASE';
    IF rel THEN
        IF jsonb_typeof(q->'other_bill_ids') <> 'array' THEN RAISE EXCEPTION 'resolve_invoice_match_request_invalid' USING ERRCODE='23514', DETAIL='other_bill_ids'; END IF;
        IF jsonb_array_length(q->'other_bill_ids') NOT BETWEEN 1 AND 100
           OR EXISTS (SELECT FROM jsonb_array_elements(q->'other_bill_ids') x WHERE jsonb_typeof(x) <> 'string' OR (x#>>'{}') COLLATE "C" !~ uu) THEN
            RAISE EXCEPTION 'resolve_invoice_match_request_invalid' USING ERRCODE='23514', DETAIL='other_bill_ids'; END IF;
        SELECT jsonb_agg(DISTINCT lower(x)) INTO others FROM jsonb_array_elements_text(q->'other_bill_ids') x;
    END IF;
    q := jsonb_strip_nulls(jsonb_build_object('match_id', lower(q->>'match_id'), 'decision', q->>'decision', 'reason', q->>'reason', 'other_bill_ids', others));
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ResolveInvoiceMatch acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ResolveInvoiceMatch', 'tenant_id', p_tenant, 'request', q));
    -- authority at the scope of the bill's legal entity; an unknown bill is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    SELECT x.id, x.state, x.hold_reason, x.invoice_number, x.occurrence_id, o.actor_id, c.result_projection->'request' AS request INTO m
      FROM pur.invoice_match x JOIN ops.occurrence o ON o.tenant_id = p_tenant AND o.id = x.occurrence_id
      LEFT JOIN ops.command_receipt c ON c.tenant_id = p_tenant AND c.occurrence_id = x.occurrence_id AND c.action_key = 'MatchSupplierInvoice'
     WHERE x.tenant_id = p_tenant AND x.id = (q->>'match_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT r.id INTO sc FROM pur.invoice_match x JOIN iam.scope_registry r ON r.tenant_id = p_tenant AND r.scope_kind = 'ENTITY' AND r.entity_id = x.entity_id
     WHERE x.tenant_id = p_tenant AND x.id = m.id AND r.valid_from <= statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp() < r.valid_to)
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, r.id));
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ResolveInvoiceMatch');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ResolveInvoiceMatch');
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_match_resolution.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ResolveInvoiceMatch', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'resolution_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pur.invoice_match_resolution'
               AND a.subject_id = (prior.result_projection->>'resolution_id')::uuid AND a.action_key = 'ResolveInvoiceMatch'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF m.actor_id = w.actor_id THEN RAISE EXCEPTION 'invoice_resolution_needs_another_person' USING ERRCODE='42501'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_match_resolution:' || p_tenant::text || ':' || m.id::text, 0));
    IF m.state <> 'HELD' THEN RAISE EXCEPTION 'invoice_match_not_held' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pur.invoice_match_resolution x WHERE x.tenant_id = p_tenant AND x.match_id = m.id) THEN
        RAISE EXCEPTION 'invoice_match_already_resolved' USING ERRCODE='23505'; END IF;
    IF rel AND NOT starts_with(m.hold_reason, 'supplier_invoice_number_similar') THEN
        RAISE EXCEPTION 'HELD: INVOICE_RELEASE_HELD: only a bill held for its number can be released; this one is held for %; re-entry a corrected bill, the price variance rule (K-140), or an approval above the order',
            split_part(m.hold_reason, ':', 1) USING ERRCODE='55000'; END IF;
    IF rel AND m.request IS NULL THEN
        RAISE EXCEPTION 'HELD: INVOICE_REQUEST_NOT_KEPT: the bill was not entered through MatchSupplierInvoice; re-entry the bill entered again' USING ERRCODE='55000'; END IF;
    IF rel THEN PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_match:po:' || p_tenant::text || ':' || (m.request->>'po_id'), 0)); END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.invoice_match_resolution',rid::text,h,w.actor_id,at,at,'RECORDED');
    IF rel THEN
        b := api._supplier_invoice_basis(p_tenant, m.request, at);
        out := api._post_supplier_invoice_match(p_tenant, occ, (b->>'policy_version_id')::uuid, at, api._supplier_invoice_as_sent(m.request),
                                                (b - 'policy_version_id') || jsonb_build_object('confirmed_other_bills', others));
        PERFORM api._aud_context(p_tenant);
        IF out->>'state' <> 'MATCHED' THEN                                            -- judged again and still not in order: nothing of this release stays
            RAISE EXCEPTION 'HELD: INVOICE_STILL_HELD: the bill is still held for %; re-entry a release that names every bill it resembles, or a corrected bill',
                split_part(out->>'hold_reason', ':', 1) USING ERRCODE='55000', DETAIL=out->>'hold_reason'; END IF;
    END IF;
    INSERT INTO pur.invoice_match_resolution (id,tenant_id,version,created_at,updated_at,match_id,decision,reason,released_match_id,entered_by,resolved_by,occurrence_id,synthetic_marker_id)
      VALUES (rid,p_tenant,1,at,at,m.id,q->>'decision',q->>'reason',(out->>'match_id')::uuid,m.actor_id,w.actor_id,occ,sas.live_synthetic_marker());
    res := jsonb_build_object('resolution_id', rid, 'match_id', m.id, 'decision', q->>'decision', 'reason', q->>'reason', 'invoice_number', m.invoice_number, 'hold_reason', m.hold_reason,
             'released_match_id', out->'match_id', 'state', CASE WHEN rel THEN 'MATCHED' ELSE 'WITHDRAWN' END, 'journal_ids', coalesce(out->'journal_ids', '[]'::jsonb),
             'open_item_ids', coalesce(out->'open_item_ids', '[]'::jsonb), 'open_items', coalesce(out->'open_items', '[]'::jsonb), 'totals', out->'totals',
             'other_bill_ids', others, 'posted_at', CASE WHEN rel THEN api._instant(at) END, 'due_date', b->'due_date', 'policy_version_id', b->'policy_version_id');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ResolveInvoiceMatch',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'resolve-invoice-match.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ResolveInvoiceMatch', 'pur.invoice_match_resolution', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.resolve_invoice_match(text,uuid,jsonb,text) FROM PUBLIC;
ALTER FUNCTION api.resolve_invoice_match(text,uuid,jsonb,text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.resolve_invoice_match(text,uuid,jsonb,text) TO c10_definer, c10_app_writer;

-- ---------------------------------------------------------------- 4. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('ResolveInvoiceMatch','MONETARY','resolve_invoice_match','130','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ResolveInvoiceMatch','MANDATORY','{resolve_invoice_match}','130',
     'B04 W2 ResolveInvoiceMatch r1 (K-154 (5), K-151): synthetic-only release or withdrawal of a HELD supplier bill by a person who did not enter it');
