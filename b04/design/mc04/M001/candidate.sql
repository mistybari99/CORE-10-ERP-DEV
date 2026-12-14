-- M001, isolated forward candidate only. No production migration or public route.
BEGIN;
CREATE FUNCTION fin._manual_shape(q jsonb, base text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
    uu constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
    money constant text := '^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$';
    precise constant text := '^(0|[1-9][0-9]*)(\.[0-9]{1,12})?$';
    fields constant text[] := ARRAY['line_key','account_id','debit_base','credit_base','transaction_amount','currency','fx_rate'];
    row_data jsonb; d numeric; c numeric; amount numeric; debit numeric := 0; credit numeric := 0;
    lines jsonb[] := '{}'; n int := 0;
BEGIN
    IF jsonb_typeof(q) IS DISTINCT FROM 'object' OR base IS NULL OR base COLLATE "C" !~ '^[A-Z]{3}$' THEN
        RAISE EXCEPTION 'manual_wire_invalid' USING ERRCODE='23514';
    END IF;
    IF NOT coalesce(q ?& ARRAY['entity_id','period_id','lines','evidence_ids']
        AND q - ARRAY['entity_id','period_id','lines','evidence_ids']='{}'
        AND (q->>'entity_id') COLLATE "C" ~ uu AND (q->>'period_id') COLLATE "C" ~ uu
        AND jsonb_typeof(q->'lines')='array' AND jsonb_typeof(q->'evidence_ids')='array',false) THEN
        RAISE EXCEPTION 'manual_wire_invalid' USING ERRCODE='23514';
    END IF;
    IF jsonb_array_length(q->'lines') NOT BETWEEN 2 AND 1000 OR jsonb_array_length(q->'evidence_ids')>1000
       OR EXISTS (SELECT FROM jsonb_array_elements_text(q->'evidence_ids') t(id)
                   GROUP BY id HAVING id IS NULL OR id COLLATE "C" !~ uu OR count(*)>1)
       OR EXISTS (SELECT FROM jsonb_array_elements(q->'lines') t(v)
                   GROUP BY v->>'line_key' HAVING count(*)>1) THEN
        RAISE EXCEPTION 'manual_wire_invalid' USING ERRCODE='23514';
    END IF;
    FOR row_data IN SELECT value FROM jsonb_array_elements(q->'lines') LOOP
        IF jsonb_typeof(row_data)<>'object' THEN
            RAISE EXCEPTION 'manual_wire_invalid' USING ERRCODE='23514';
        END IF;
        IF NOT (row_data ?& fields AND row_data-fields='{}'
             AND NOT EXISTS (SELECT FROM jsonb_each(row_data) WHERE jsonb_typeof(value)<>'string')
             AND (row_data->>'line_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
             AND (row_data->>'account_id') COLLATE "C" ~ uu AND row_data->>'currency'=base
             AND length(row_data->>'debit_base')<=36 AND length(row_data->>'credit_base')<=36
             AND length(row_data->>'transaction_amount')<=40 AND length(row_data->>'fx_rate')<=40
             AND (row_data->>'debit_base') COLLATE "C" ~ money AND (row_data->>'credit_base') COLLATE "C" ~ money
             AND (row_data->>'transaction_amount') COLLATE "C" ~ precise AND (row_data->>'fx_rate') COLLATE "C" ~ precise) THEN
            RAISE EXCEPTION 'manual_wire_invalid' USING ERRCODE='23514';
        END IF;
        d := (row_data->>'debit_base')::numeric;
        c := (row_data->>'credit_base')::numeric;
        amount := (row_data->>'transaction_amount')::numeric;
        IF (d>0)=(c>0) OR amount<>d+c OR (row_data->>'fx_rate')::numeric<>1 OR amount>=1e26 THEN
            RAISE EXCEPTION 'manual_wire_invalid' USING ERRCODE='23514';
        END IF;
        debit := debit+d;
        credit := credit+c;
        n := n+1;
        lines := array_append(lines, row_data || jsonb_build_object('ordinal',n,
            'debit_base',trim_scale(d)::text,'credit_base',trim_scale(c)::text,
            'transaction_amount',trim_scale(amount)::text,'fx_rate','1'));
    END LOOP;
    IF debit<>credit OR debit<=0 OR debit>=1e18 OR scale(trim_scale(debit))>6 THEN
        RAISE EXCEPTION 'manual_wire_invalid' USING ERRCODE='23514';
    END IF;
    RETURN jsonb_build_object('amount',trim_scale(debit)::text,'currency',base,'lines',lines);
END $$;
REVOKE ALL ON FUNCTION fin._manual_shape(jsonb,text) FROM PUBLIC;

-- Only a reviewed eligibility producer can populate this facet. An ACTIVE
-- account, a chart version or a business code alone implies no permission.
CREATE TABLE fin.manual_eligibility (
    tenant_id uuid NOT NULL, account_id uuid NOT NULL, chart_id uuid NOT NULL,
    revision bigint NOT NULL CHECK (revision>0), account_version bigint NOT NULL CHECK (account_version>=0),
    definition_id uuid NOT NULL, manual_allowed boolean NOT NULL, controlled boolean NOT NULL,
    requires_dimension boolean NOT NULL, valid_from timestamptz NOT NULL, valid_to timestamptz NOT NULL,
    CHECK (isfinite(valid_from) AND isfinite(valid_to) AND valid_from<valid_to),
    CHECK (NOT manual_allowed OR (NOT controlled AND NOT requires_dimension)),
    PRIMARY KEY (tenant_id,account_id,chart_id,revision),
    FOREIGN KEY (tenant_id,account_id) REFERENCES fin.account(tenant_id,id),
    FOREIGN KEY (tenant_id,chart_id) REFERENCES fin.account_plan(tenant_id,id),
    FOREIGN KEY (tenant_id,definition_id) REFERENCES pol.registered_definition(tenant_id,id)
);
CREATE INDEX manual_rule_chart ON fin.manual_eligibility(tenant_id,chart_id);
CREATE INDEX manual_rule_definition ON fin.manual_eligibility(tenant_id,definition_id);

-- A typed origin is internal. The client cannot supply a book, eligibility,
-- posting time, approval principal, policy or document digest in C46.
CREATE TABLE fin.manual_origin (
    tenant_id uuid NOT NULL, id uuid NOT NULL, revision bigint NOT NULL CHECK (revision>0),
    scope_id uuid NOT NULL, review_scope_id uuid NOT NULL, entity_id uuid NOT NULL,
    chart_id uuid NOT NULL, book_id uuid NOT NULL, period_id uuid NOT NULL,
    occurrence_id uuid NOT NULL, evidence_id uuid NOT NULL, content_hash text NOT NULL,
    source_receipt_id uuid NOT NULL, posted_at timestamptz NOT NULL CHECK (isfinite(posted_at)),
    valid_until timestamptz NOT NULL CHECK (isfinite(valid_until)),
    target_hash char(64) NOT NULL CHECK (target_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY (tenant_id,id), UNIQUE (tenant_id,occurrence_id), UNIQUE (tenant_id,evidence_id),
    FOREIGN KEY (tenant_id,entity_id) REFERENCES org.legal_entity(tenant_id,id),
    FOREIGN KEY (tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id),
    FOREIGN KEY (tenant_id,review_scope_id) REFERENCES iam.scope_registry(tenant_id,id),
    FOREIGN KEY (tenant_id,chart_id) REFERENCES fin.account_plan(tenant_id,id),
    FOREIGN KEY (tenant_id,period_id) REFERENCES fin.fiscal_period(tenant_id,id),
    FOREIGN KEY (tenant_id,book_id) REFERENCES pol.registered_definition(tenant_id,id),
    FOREIGN KEY (tenant_id,occurrence_id) REFERENCES ops.occurrence(tenant_id,id),
    FOREIGN KEY (tenant_id,source_receipt_id) REFERENCES ops.command_receipt(tenant_id,id),
    FOREIGN KEY (tenant_id,evidence_id,content_hash) REFERENCES ops.evidence_artifact(tenant_id,id,content_hash)
);
CREATE INDEX manual_origin_entity ON fin.manual_origin(tenant_id,entity_id);
CREATE INDEX manual_origin_scope ON fin.manual_origin(tenant_id,scope_id);
CREATE INDEX manual_origin_review ON fin.manual_origin(tenant_id,review_scope_id);
CREATE INDEX manual_origin_chart ON fin.manual_origin(tenant_id,chart_id);
CREATE INDEX manual_origin_period ON fin.manual_origin(tenant_id,period_id);
CREATE INDEX manual_origin_book ON fin.manual_origin(tenant_id,book_id);
CREATE INDEX manual_origin_receipt ON fin.manual_origin(tenant_id,source_receipt_id);
CREATE INDEX manual_origin_hash ON fin.manual_origin(tenant_id,evidence_id,content_hash);

CREATE TABLE fin.manual_intent (
    tenant_id uuid NOT NULL, request_id uuid NOT NULL, origin_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES iam.principal(id), creation_key text NOT NULL,
    policy_id uuid NOT NULL, settings_id uuid NOT NULL, summary jsonb NOT NULL,
    digest char(64) NOT NULL, PRIMARY KEY (tenant_id,request_id),
    UNIQUE (tenant_id,origin_id), UNIQUE (tenant_id,actor_id,creation_key),
    CHECK (creation_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    CHECK (jsonb_typeof(summary)='object' AND digest=api._payload_hash(summary)),
    FOREIGN KEY (tenant_id,origin_id) REFERENCES fin.manual_origin(tenant_id,id),
    FOREIGN KEY (tenant_id,request_id) REFERENCES pol.action_request(tenant_id,id),
    FOREIGN KEY (tenant_id,policy_id) REFERENCES pol.policy_version(tenant_id,id),
    FOREIGN KEY (tenant_id,settings_id) REFERENCES pol.approval_settings_version(tenant_id,id)
);
CREATE INDEX manual_actor ON fin.manual_intent(actor_id);
CREATE INDEX manual_policy ON fin.manual_intent(tenant_id,policy_id);
CREATE INDEX manual_settings ON fin.manual_intent(tenant_id,settings_id);
CREATE TABLE fin.manual_intent_line (
    tenant_id uuid NOT NULL, request_id uuid NOT NULL, ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 1000),
    line_key text NOT NULL CHECK (line_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    account_id uuid NOT NULL, chart_id uuid NOT NULL, rule_revision bigint NOT NULL,
    PRIMARY KEY (tenant_id,request_id,ordinal), UNIQUE (tenant_id,request_id,line_key),
    FOREIGN KEY (tenant_id,request_id) REFERENCES fin.manual_intent(tenant_id,request_id),
    FOREIGN KEY (tenant_id,account_id,chart_id,rule_revision)
        REFERENCES fin.manual_eligibility(tenant_id,account_id,chart_id,revision)
);
CREATE INDEX manual_line_rule ON fin.manual_intent_line(tenant_id,account_id,chart_id,rule_revision);

DO $$
DECLARE rel text;
BEGIN
    FOREACH rel IN ARRAY ARRAY['manual_eligibility','manual_origin','manual_intent','manual_intent_line'] LOOP
        EXECUTE format('ALTER TABLE fin.%I ENABLE ROW LEVEL SECURITY',rel);
        EXECUTE format('ALTER TABLE fin.%I FORCE ROW LEVEL SECURITY',rel);
        EXECUTE format('REVOKE ALL ON fin.%I FROM PUBLIC',rel);
        EXECUTE format('CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON fin.%I
                       FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',rel);
    END LOOP;
END $$;

-- Private resolver. The original creation object stays separate from the
-- server's verified economic origin. Never infer the latter from an account.
CREATE FUNCTION fin._manual_resolve(t uuid, origin uuid, q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE o fin.manual_origin; cur text; shape jsonb; bound jsonb; decision record; at_time timestamptz;
BEGIN
    PERFORM pol.require_read_committed();
    SELECT * INTO o FROM fin.manual_origin WHERE tenant_id=t AND id=origin;
    IF NOT FOUND OR sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'manual_source_held' USING ERRCODE='55000';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.fiscal_period:'||t::text||':'||o.entity_id::text,0));
    -- The existing plan row cannot lock out a newer revision. Serialize
    -- against the publisher's entity key before selecting the active chart.
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_plan:'||t::text||':'||o.entity_id::text,0));
    SELECT e.base_currency INTO cur FROM org.legal_entity e
      JOIN fin.fiscal_period p ON (p.tenant_id,p.entity_id)=(e.tenant_id,e.id)
      JOIN fin.account_plan h ON (h.tenant_id,h.entity_id)=(e.tenant_id,e.id)
     WHERE e.tenant_id=t AND e.id=o.entity_id AND e.state='ACTIVE' AND p.id=o.period_id AND p.state='OPEN'
       AND p.synthetic_marker_id=sas.live_synthetic_marker()
       AND (o.posted_at AT TIME ZONE 'UTC')::date BETWEEN p.starts_on AND p.ends_on
       AND h.id=o.chart_id AND h.state='PUBLISHED' AND h.effective_from<=(o.posted_at AT TIME ZONE 'UTC')::date
       AND NOT EXISTS (SELECT FROM fin.account_plan newer WHERE newer.tenant_id=t AND newer.entity_id=e.id
            AND newer.state='PUBLISHED' AND newer.revision>h.revision
            AND newer.effective_from<=(o.posted_at AT TIME ZONE 'UTC')::date)
     FOR SHARE OF e,p,h;
    IF cur IS NULL THEN RAISE EXCEPTION 'manual_period_held' USING ERRCODE='55000'; END IF;
    shape := fin._manual_shape(q,cur);
    IF (q->>'entity_id')::uuid<>o.entity_id OR (q->>'period_id')::uuid<>o.period_id
       OR q->'evidence_ids'<>jsonb_build_array(o.evidence_id)
       OR api._payload_hash(q)<>o.target_hash THEN
        RAISE EXCEPTION 'manual_origin_mismatch' USING ERRCODE='23514';
    END IF;
    PERFORM 1 FROM fin.account a WHERE a.tenant_id=t AND a.id IN
        (SELECT (v->>'account_id')::uuid FROM jsonb_array_elements(q->'lines') x(v))
        ORDER BY a.id FOR SHARE;
    PERFORM 1 FROM fin.manual_origin WHERE tenant_id=t AND id=origin FOR UPDATE;
    at_time := clock_timestamp();
    -- 011 admits only quarantined artifacts. Do not infer a verification
    -- verdict from the hash, intent, audit registration or the existence of a row.
    IF o.valid_until<=at_time OR org.current_entity_scope(t,o.entity_id) IS DISTINCT FROM o.scope_id
       OR NOT EXISTS (SELECT FROM ops.evidence_artifact a
            JOIN ops.artifact_provenance v ON v.tenant_id=a.tenant_id AND v.artifact_id=a.id
            JOIN ops.command_receipt r ON r.tenant_id=v.tenant_id AND r.id=v.producer_receipt_id
            WHERE a.tenant_id=t AND a.id=o.evidence_id AND a.content_hash=o.content_hash
              AND v.scope_id=o.scope_id AND r.id=o.source_receipt_id AND r.occurrence_id=v.occurrence_id
              AND r.action_key='RegisterEvidenceArtifact' AND v.occurrence_id=o.occurrence_id
              AND v.content_hash=o.content_hash AND encode(sha256(a.object_bytes),'hex')=o.content_hash
              AND EXISTS (SELECT FROM aud.evidence_subject_kind k
                 WHERE k.kind='ops.evidence_artifact' AND k.state='ADMITTED' AND k.verdict_admitted)
              AND a.state<>'QUARANTINED' AND v.verification_state<>'QUARANTINED') THEN
        RAISE EXCEPTION 'manual_source_held' USING ERRCODE='55000';
    END IF;
    SELECT jsonb_agg(v || jsonb_build_object('account_version',a.version,'rule_revision',f.revision,
            'definition_id',f.definition_id) ORDER BY (v->>'ordinal')::int)
      INTO bound FROM jsonb_array_elements(shape->'lines') x(v)
      JOIN fin.account a ON a.tenant_id=t AND a.id=(v->>'account_id')::uuid
      JOIN LATERAL (SELECT * FROM fin.manual_eligibility f WHERE f.tenant_id=t AND f.account_id=a.id
        AND f.chart_id=o.chart_id AND f.valid_from<=at_time ORDER BY revision DESC LIMIT 1) f ON true
      JOIN pol.registered_definition d ON d.tenant_id=t AND d.id=f.definition_id
     WHERE a.entity_id=o.entity_id AND a.state='ACTIVE' AND a.synthetic_marker_id=sas.live_synthetic_marker()
       AND (a.currency IS NULL OR a.currency=cur) AND f.account_version=a.version AND f.valid_to>at_time
       AND f.manual_allowed AND NOT f.controlled AND NOT f.requires_dimension
       AND d.scope_id=o.scope_id AND d.effective_from<=at_time AND (d.effective_to IS NULL OR at_time<d.effective_to);
    IF jsonb_array_length(bound) IS DISTINCT FROM jsonb_array_length(q->'lines') THEN
        RAISE EXCEPTION 'manual_eligibility_held' USING ERRCODE='55000';
    END IF;
    SELECT * INTO decision FROM pol.effective_approval_settings(t,o.review_scope_id,'PostJournal',at_time);
    IF NOT FOUND OR decision.parameters->>'currency' IS DISTINCT FROM cur THEN
        RAISE EXCEPTION 'manual_policy_held' USING ERRCODE='55000';
    END IF;
    RETURN shape || jsonb_build_object('schema','M001-proposal-2','version','0.15-e14-design',
        'action','PostJournal','route','MANUAL','tenant',t,'scope',o.scope_id,'review_scope',o.review_scope_id,
        'entity',o.entity_id,'period',o.period_id,'chart',o.chart_id,'book',o.book_id,'source',o.id,
        'revision',o.revision,'occurrence',o.occurrence_id,'posted_at',api._instant(o.posted_at),
        'evidence',o.evidence_id,'content_hash',o.content_hash,'receipt',o.source_receipt_id,
        'target_hash',o.target_hash,'policy',decision.policy_version_id,'settings',decision.settings_version_id,
        'assignment',decision.assignment_digest,'lines',bound);
END $$;
REVOKE ALL ON FUNCTION fin._manual_resolve(uuid,uuid,jsonb) FROM PUBLIC;

-- Candidate internal entry only. No grant. 041 derives quorum and calls
-- 036 _open_request. No adoption, enforcement or posting in this operation.
CREATE FUNCTION fin._manual_request(subject text,t uuid,origin uuid,q jsonb,k text)
RETURNS TABLE(request_id uuid,stage_id uuid,posting_basis_digest char(64))
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE o fin.manual_origin; actor uuid; doc jsonb; dg char(64); saved fin.manual_intent; opened record;
BEGIN
    PERFORM api._require_bound_subject(subject);
    PERFORM pol.authority_barrier_shared(t);
    IF k IS NULL OR k COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'manual_key_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO o FROM fin.manual_origin WHERE tenant_id=t AND id=origin;
    IF NOT FOUND THEN RAISE EXCEPTION 'manual_source_held' USING ERRCODE='55000'; END IF;
    SELECT principal_id INTO actor FROM api._prove_scoped(subject,t,o.scope_id,'PostJournal');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.manual:'||t::text||':'||actor::text||':'||k,0));
    doc := fin._manual_resolve(t,origin,q) || jsonb_build_object('actor',actor,'key',k);
    dg := api._payload_hash(doc);
    PERFORM api._prove_scoped(subject,t,o.scope_id,'PostJournal');
    SELECT * INTO saved FROM fin.manual_intent m WHERE m.tenant_id=t AND m.actor_id=actor AND m.creation_key=k;
    IF FOUND THEN
        IF saved.summary<>doc THEN RAISE EXCEPTION 'manual_replay_conflict' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT saved.request_id,s.id,saved.digest FROM pol.approval_stage_assignment s
            WHERE s.tenant_id=t AND s.request_id=saved.request_id AND s.stage_order=1;
        RETURN;
    END IF;
    SELECT * INTO STRICT opened FROM api.request_effect_approval(subject,t,o.review_scope_id,'PostJournal',
        doc->>'amount',doc->>'currency',dg,o.valid_until,NULL::int);
    IF fin._manual_resolve(t,origin,q) IS DISTINCT FROM (doc - ARRAY['actor','key']) THEN
        RAISE EXCEPTION 'manual_source_changed' USING ERRCODE='40001'; END IF;
    PERFORM api._prove_scoped(subject,t,o.scope_id,'PostJournal');
    INSERT INTO fin.manual_intent(tenant_id,request_id,origin_id,actor_id,creation_key,policy_id,settings_id,summary,digest)
      VALUES (t,opened.request_id,origin,actor,k,(doc->>'policy')::uuid,(doc->>'settings')::uuid,doc,dg);
    INSERT INTO fin.manual_intent_line(tenant_id,request_id,ordinal,line_key,account_id,chart_id,rule_revision)
      SELECT t,opened.request_id,(v->>'ordinal')::int,v->>'line_key',(v->>'account_id')::uuid,o.chart_id,
             (v->>'rule_revision')::bigint FROM jsonb_array_elements(doc->'lines') x(v);
    RETURN QUERY SELECT opened.request_id,opened.stage_id,dg;
END $$;
REVOKE ALL ON FUNCTION fin._manual_request(text,uuid,uuid,jsonb,text) FROM PUBLIC;

-- Verify the current reviewer behind every recorded approval, under the
-- shared authority barrier. 051 refuses unresolved roots and amount caps.
CREATE FUNCTION fin._manual_reviewers(t uuid,req uuid,review_scope uuid,actor uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE request_row pol.action_request; rule record; role_name text;
        ctx text := current_setting('c10.aud_tenant',true);
BEGIN
    PERFORM pol.authority_barrier_shared(t);
    SELECT * INTO request_row FROM pol.action_request
        WHERE tenant_id=t AND id=req AND scope_id=review_scope AND requested_by=actor FOR UPDATE;
    IF NOT FOUND OR request_row.state<>'APPROVED' THEN
        RAISE EXCEPTION 'manual_reviewer_held' USING ERRCODE='42501'; END IF;
    SELECT * INTO rule FROM pol.effective_approval_settings(t,review_scope,request_row.action_key,clock_timestamp());
    -- Only a single explicit reviewer role has unambiguous semantics here.
    -- Never infer a role from an uncapped ReviewAction grant.
    role_name := rule.parameters #>> '{reviewer_role_keys,0}';
    IF role_name IS NULL OR rule.parameters->'reviewer_role_keys' IS DISTINCT FROM jsonb_build_array(role_name)
       OR NOT pol.request_fully_approved(t,req)
       OR EXISTS (SELECT FROM pol.approval_stage_assignment s
          WHERE s.tenant_id=t AND s.request_id=req AND (
            s.policy_version_id IS DISTINCT FROM rule.policy_version_id
            OR s.required_reviewer_count IS DISTINCT FROM pol.quorum_of(rule.parameters)
            OR s.required_reviewer_count<>(SELECT count(DISTINCT d.reviewer_id) FROM pol.review_decision d
                WHERE d.tenant_id=t AND d.request_id=req AND d.stage_assignment_id=s.id AND d.decision='APPROVE'))) THEN
        RAISE EXCEPTION 'manual_reviewer_held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(t);
    IF NOT EXISTS (SELECT FROM iam.scope_registry sc WHERE sc.tenant_id=t AND sc.id=review_scope
        AND sc.scope_kind='TENANT' AND sc.valid_from<=clock_timestamp()
        AND (sc.valid_to IS NULL OR sc.valid_to>clock_timestamp()))
       OR EXISTS (SELECT FROM pol.review_decision d
        LEFT JOIN iam.principal p ON p.id=d.reviewer_id
        LEFT JOIN iam.scope_decision sd ON sd.tenant_id=t AND sd.id=d.review_authority_decision_id
        LEFT JOIN LATERAL iam.resolve_scope_fact(p.auth_subject,t,review_scope,'ReviewAction') f ON true
        LEFT JOIN LATERAL iam.role_key_eligibility(t,d.reviewer_id,review_scope,role_name) el ON true
        LEFT JOIN iam.role_assignment a ON a.tenant_id=t AND a.id=el.assignment_id
        WHERE d.tenant_id=t AND d.request_id=req AND d.decision='APPROVE'
          AND (p.state IS DISTINCT FROM 'ACTIVE' OR d.reviewer_id=actor OR f.principal_id IS DISTINCT FROM d.reviewer_id
            OR sd.principal_id IS DISTINCT FROM d.reviewer_id OR sd.membership_id IS DISTINCT FROM f.membership_id
            OR sd.scope_id IS DISTINCT FROM review_scope OR sd.action_key IS DISTINCT FROM 'ReviewAction'
            OR sd.allowed IS NOT TRUE OR f.fact IS DISTINCT FROM 'ROOT_ALLOW_FACT'
            OR el.reason IS DISTINCT FROM 'ELIGIBLE' OR a.membership_id IS DISTINCT FROM sd.membership_id
            OR a.valid_from>d.reviewed_at OR a.recorded_at>d.reviewed_at))
       OR NOT EXISTS (SELECT FROM pol.review_intent_binding b WHERE b.tenant_id=t AND b.request_id=req
            AND b.intent_version='CR-B02-POLICY-LIFECYCLE/v1' AND b.mode='REVIEW_ONLY'
            AND b.valid_until>clock_timestamp()) THEN
        RAISE EXCEPTION 'manual_reviewer_held' USING ERRCODE='42501'; END IF;
    PERFORM set_config('c10.aud_tenant',coalesce(ctx,''),true);
END $$;
REVOKE ALL ON FUNCTION fin._manual_reviewers(uuid,uuid,uuid,uuid) FROM PUBLIC;

-- Check the original C46 apply wire against the locked server projection.
-- This is the precondition of the single 056 enforcement inside the future
-- G2A transaction. Never consume an approval in a standalone verification.
CREATE FUNCTION fin._manual_apply_guard(subject text,t uuid,q jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE m fin.manual_intent; o fin.manual_origin; r pol.action_request; at_time timestamptz;
        actor uuid; doc jsonb; raw_target jsonb; settings record;
BEGIN
    PERFORM api._require_bound_subject(subject);
    PERFORM pol.authority_barrier_shared(t);
    IF jsonb_typeof(q) IS DISTINCT FROM 'object' OR NOT coalesce(
        (q->>'posting_basis_id') COLLATE "C" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        AND jsonb_typeof(q->'posting_basis_digest')='string'
        AND (q->>'posting_basis_digest') COLLATE "C" ~ '^[0-9a-f]{64}$',false) THEN
        RAISE EXCEPTION 'manual_basis_invalid' USING ERRCODE='23514';
    END IF;
    SELECT * INTO m FROM fin.manual_intent i WHERE i.tenant_id=t AND i.request_id=(q->>'posting_basis_id')::uuid;
    IF NOT FOUND OR m.digest<>q->>'posting_basis_digest' THEN
        RAISE EXCEPTION 'manual_basis_invalid' USING ERRCODE='C1E01'; END IF;
    SELECT * INTO STRICT o FROM fin.manual_origin WHERE tenant_id=t AND id=m.origin_id;
    raw_target := q - ARRAY['posting_basis_id','posting_basis_digest'];
    PERFORM fin._manual_resolve(t,o.id,raw_target);
    SELECT * INTO STRICT r FROM pol.action_request WHERE tenant_id=t AND id=m.request_id FOR UPDATE;
    -- Waits above may outlast an actor, reviewer, source, policy or chart.
    doc := fin._manual_resolve(t,o.id,raw_target) || jsonb_build_object('actor',m.actor_id,'key',m.creation_key);
    SELECT principal_id INTO actor FROM api._prove_scoped(subject,t,o.scope_id,'PostJournal');
    IF actor IS DISTINCT FROM m.actor_id OR r.requested_by<>actor OR r.scope_id<>o.review_scope_id
        OR doc<>m.summary OR api._payload_hash(doc)<>m.digest THEN
        RAISE EXCEPTION 'manual_target_changed' USING ERRCODE='42501'; END IF;
    -- 051 refuses unresolved authority including capped leaves. 035 alone
    -- validates the historical review but cannot establish current authority.
    PERFORM fin._manual_reviewers(t,r.id,o.review_scope_id,actor);
    at_time := clock_timestamp();
    SELECT * INTO settings FROM pol.effective_approval_settings(t,r.scope_id,'PostJournal',at_time);
    IF NOT FOUND OR settings.settings_version_id IS DISTINCT FROM m.settings_id
       OR settings.policy_version_id IS DISTINCT FROM m.policy_id OR o.valid_until<=at_time
       OR NOT EXISTS (SELECT FROM pol.review_intent_binding b WHERE b.tenant_id=t
           AND b.request_id=r.id AND b.valid_until>at_time)
       OR EXISTS (SELECT FROM pol.effect_enforcement e WHERE e.tenant_id=t AND e.approval_request_id=r.id)
       OR pol.effect_approval_valid(t,r.scope_id,'PostJournal',r.id,m.digest,doc->>'amount',doc->>'currency',
           m.policy_id,actor,(settings.parameters->>'expiry_minutes')::int,true,at_time) IS NOT TRUE THEN
        RAISE EXCEPTION 'manual_approval_invalid' USING ERRCODE='C1E01'; END IF;
END $$;
REVOKE ALL ON FUNCTION fin._manual_apply_guard(text,uuid,jsonb) FROM PUBLIC;

-- C47 ordinary only. No client-provided replacement lines or approval IDs.
CREATE FUNCTION fin._manual_reversal_wire(q jsonb) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE uu constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
        fields constant text[] := ARRAY['journal_id','reason','correction_period_id','evidence_ids'];
BEGIN
    IF jsonb_typeof(q) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'manual_reversal_invalid' USING ERRCODE='23514'; END IF;
    IF NOT coalesce(q ?& fields AND q-fields='{}'
        AND (q->>'journal_id') COLLATE "C" ~ uu AND (q->>'correction_period_id') COLLATE "C" ~ uu
        AND jsonb_typeof(q->'reason')='string' AND length(q->>'reason') BETWEEN 1 AND 4000
        AND jsonb_typeof(q->'evidence_ids')='array',false) THEN
        RAISE EXCEPTION 'manual_reversal_invalid' USING ERRCODE='23514'; END IF;
    IF jsonb_array_length(q->'evidence_ids')>1000 OR EXISTS (
        SELECT FROM jsonb_array_elements_text(q->'evidence_ids') t(id)
        GROUP BY id HAVING id IS NULL OR id COLLATE "C" !~ uu OR count(*)>1) THEN
        RAISE EXCEPTION 'manual_reversal_invalid' USING ERRCODE='23514'; END IF;
    RETURN (q->>'journal_id')::uuid;
END $$;
REVOKE ALL ON FUNCTION fin._manual_reversal_wire(jsonb) FROM PUBLIC;

-- Pure calculation on the internal original. No source or approval verdict.
CREATE FUNCTION fin._manual_inverse(q jsonb, original jsonb, base text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE normalized jsonb; swapped jsonb;
BEGIN
    PERFORM fin._manual_reversal_wire(q);
    normalized := fin._manual_shape(original,base);
    SELECT jsonb_agg(v || jsonb_build_object('credit_base',v->'debit_base','debit_base',v->'credit_base')
                     ORDER BY n) INTO swapped
        FROM jsonb_array_elements(normalized->'lines') WITH ORDINALITY x(v,n);
    RETURN normalized || jsonb_build_object('target',q,'lines',swapped);
END $$;
REVOKE ALL ON FUNCTION fin._manual_inverse(jsonb,jsonb,text) FROM PUBLIC;

-- Read the original C46 effect, never a client projection. The result is
-- input for a separate reversal review, not authority to post. The owning
-- transaction still needs G2A, independent review and full dependency proof.
CREATE FUNCTION fin._manual_reversal_source(t uuid,q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE jid uuid := fin._manual_reversal_wire(q); j fin.journal; receipt record;
        original jsonb; stored jsonb; ordered_ids jsonb; base text;
BEGIN
    PERFORM pol.require_read_committed();
    SELECT * INTO j FROM fin.journal WHERE tenant_id=t AND id=jid AND original_journal_id IS NULL
        AND posting_route='MANUAL' AND effect_kind='FIN_JOURNAL' FOR UPDATE;
    IF NOT FOUND OR EXISTS (SELECT FROM fin.journal WHERE tenant_id=t AND original_journal_id=jid) THEN
        RAISE EXCEPTION 'manual_original_held' USING ERRCODE='55000'; END IF;
    SELECT e.base_currency INTO base FROM org.legal_entity e
      JOIN fin.fiscal_period p ON p.tenant_id=e.tenant_id AND p.entity_id=e.id
     WHERE e.tenant_id=t AND e.id=j.entity_id AND e.state='ACTIVE' AND p.state='OPEN'
       AND p.id=(q->>'correction_period_id')::uuid AND p.synthetic_marker_id=sas.live_synthetic_marker()
     FOR SHARE OF e,p;
    IF NOT FOUND THEN RAISE EXCEPTION 'manual_period_held' USING ERRCODE='55000'; END IF;
    SELECT r.id AS receipt_id, s.id AS slot_id, r.result_projection, m.summary
      INTO STRICT receipt FROM ops.committed_effect_slot s
      JOIN ops.effect_binding b ON b.tenant_id=t AND b.id=s.typed_binding_id AND b.slot_id=s.id
      JOIN ops.command_receipt r ON r.tenant_id=t AND r.occurrence_id=s.occurrence_id
      JOIN fin.manual_intent m ON m.tenant_id=t AND m.request_id=j.posting_basis_request_id
      JOIN pol.effect_enforcement a ON a.tenant_id=t AND a.approval_request_id=m.request_id
     WHERE s.tenant_id=t AND s.occurrence_id=j.occurrence_id AND s.effect_kind=j.effect_kind
       AND s.writer_domain='FIN' AND s.effect_ref=jid AND s.reversal_of_slot_id IS NULL
       AND b.journal_id=jid AND b.target_kind=s.effect_kind
       AND r.action_key='PostJournal' AND r.state='COMMITTED' AND r.contract_version='0.15-e14-design'
       AND r.scope_id=org.current_entity_scope(t,j.entity_id) AND r.actor_id=m.actor_id
       AND m.digest=j.posting_basis_digest AND a.effect_digest=m.digest AND a.action_key=r.action_key
       AND NOT EXISTS (SELECT FROM ops.committed_effect_slot x WHERE x.tenant_id=t AND x.reversal_of_slot_id=s.id)
     FOR SHARE OF s,b,r,m,a;
    SELECT jsonb_agg(l.id ORDER BY l.line_no),
           jsonb_agg(jsonb_build_object('line_key',i.line_key,'account_id',l.account_id,
             'debit_base',trim_scale(l.debit_base)::text,'credit_base',trim_scale(l.credit_base)::text,
             'transaction_amount',trim_scale(l.transaction_amount)::text,'currency',l.currency,
             'fx_rate',trim_scale(l.fx_rate)::text) ORDER BY l.line_no)
      INTO ordered_ids,stored FROM fin.journal_line l
      LEFT JOIN fin.manual_intent_line i ON i.tenant_id=l.tenant_id AND i.request_id=j.posting_basis_request_id
        AND i.ordinal=l.line_no AND i.account_id=l.account_id
     WHERE l.tenant_id=t AND l.journal_id=jid;
    IF receipt.result_projection IS DISTINCT FROM jsonb_build_object('journal_id',jid,'line_ids',ordered_ids)
       OR stored IS DISTINCT FROM (SELECT jsonb_agg(v-ARRAY['ordinal','account_version','rule_revision','definition_id']
                                        ORDER BY n)
            FROM jsonb_array_elements(receipt.summary->'lines') WITH ORDINALITY x(v,n)) THEN
        RAISE EXCEPTION 'manual_original_held' USING ERRCODE='55000'; END IF;
    original := jsonb_build_object('entity_id',j.entity_id,'period_id',j.period_id,
                       'lines',stored,'evidence_ids',jsonb_build_array(receipt.summary->'evidence'));
    RETURN fin._manual_inverse(q,original,base) || jsonb_build_object('schema','M001-reverse-1',
        'branch','ordinary','entity',j.entity_id,'original_version',j.version,'original_basis',j.posting_basis_request_id,
        'original_digest',j.posting_basis_digest,'receipt',receipt.receipt_id,
        'slot',receipt.slot_id,'original_line_ids',ordered_ids);
EXCEPTION WHEN no_data_found OR too_many_rows THEN
    RAISE EXCEPTION 'manual_original_held' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION fin._manual_reversal_source(uuid,jsonb) FROM PUBLIC;

-- C47 has no review_id. Resolve exactly one matching, separate 041 request.
-- This private lookup cannot consume it. The independent reversal issuer,
-- evidence and dependent-effect resolver remain prerequisites of any writer.
CREATE FUNCTION fin._manual_reversal_review(subject text,t uuid,q jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE src jsonb; o fin.manual_origin; actor uuid; settings record; dg text;
        req uuid; moment timestamptz; fresh record;
BEGIN
    PERFORM api._require_bound_subject(subject);
    PERFORM pol.authority_barrier_shared(t);
    src := fin._manual_reversal_source(t,q);
    SELECT x.* INTO STRICT o FROM fin.manual_origin x JOIN fin.manual_intent i
      ON i.tenant_id=x.tenant_id AND i.origin_id=x.id
     WHERE x.tenant_id=t AND i.request_id=(src->>'original_basis')::uuid
       AND x.entity_id=(src->>'entity')::uuid AND x.scope_id=org.current_entity_scope(t,x.entity_id);
    SELECT principal_id INTO STRICT actor FROM api._prove_scoped(subject,t,o.scope_id,'ReverseJournal');
    SELECT * INTO STRICT settings FROM pol.effective_approval_settings(t,o.review_scope_id,'ReverseJournal',clock_timestamp());
    dg := api._payload_hash(src || jsonb_build_object('tenant',t,'scope',o.scope_id,'actor',actor,
        'action','ReverseJournal','version','0.15-e14-design','review_scope',o.review_scope_id,
        'settings',settings.settings_version_id,'policy',settings.policy_version_id,'assignment',settings.assignment_digest));
    SELECT r.id INTO STRICT req FROM pol.action_request r
      WHERE r.tenant_id=t AND r.scope_id=o.review_scope_id AND r.action_key='ReverseJournal'
        AND r.id<>(src->>'original_basis')::uuid AND r.requested_by=actor AND r.state='APPROVED'
        AND r.payload=jsonb_build_object('effect_digest',dg,'amount',src->>'amount','currency',src->>'currency')
      ORDER BY r.id FOR UPDATE;
    -- A second matching approval could commit while this lookup waited.
    -- Re-read under READ COMMITTED with the original and request locked.
    IF (SELECT array_agg(r.id) FROM pol.action_request r WHERE r.tenant_id=t
         AND r.scope_id=o.review_scope_id AND r.action_key='ReverseJournal' AND r.state='APPROVED'
         AND r.requested_by=actor AND r.payload->>'effect_digest'=dg) IS DISTINCT FROM ARRAY[req]
        OR fin._manual_reversal_source(t,q) IS DISTINCT FROM src
        OR (SELECT principal_id FROM api._prove_scoped(subject,t,o.scope_id,'ReverseJournal')) IS DISTINCT FROM actor THEN
        RAISE EXCEPTION 'manual_target_changed' USING ERRCODE='42501'; END IF;
    PERFORM fin._manual_reviewers(t,req,o.review_scope_id,actor);
    moment := clock_timestamp();
    SELECT * INTO STRICT fresh FROM pol.effective_approval_settings(t,o.review_scope_id,'ReverseJournal',moment);
    IF fresh.settings_version_id IS DISTINCT FROM settings.settings_version_id
       OR fresh.policy_version_id IS DISTINCT FROM settings.policy_version_id
       OR fresh.assignment_digest IS DISTINCT FROM settings.assignment_digest
       OR fresh.parameters->>'currency' IS DISTINCT FROM src->>'currency'
       OR NOT EXISTS (SELECT FROM pol.review_intent_binding b WHERE b.tenant_id=t AND b.request_id=req
                         AND b.mode='REVIEW_ONLY' AND b.valid_until>moment)
       OR EXISTS (SELECT FROM pol.effect_enforcement e WHERE e.tenant_id=t AND e.approval_request_id=req)
       OR pol.effect_approval_valid(t,o.review_scope_id,'ReverseJournal',req,dg,src->>'amount',src->>'currency',
           fresh.policy_version_id,actor,(fresh.parameters->>'expiry_minutes')::int,true,moment) IS NOT TRUE THEN
        RAISE EXCEPTION 'manual_approval_invalid' USING ERRCODE='C1E01'; END IF;
    RETURN req;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
    RAISE EXCEPTION 'manual_reversal_review_held' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION fin._manual_reversal_review(text,uuid,jsonb) FROM PUBLIC;
COMMIT;
