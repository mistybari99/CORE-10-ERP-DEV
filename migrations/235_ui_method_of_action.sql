-- 235 (PROVISIONAL number; lane L4, C10-CONNECT). The page of a method can be the page of the recipe method too (Center K-209 (4)).
-- Read only: no table, grant, hold or registry row changes here, and no rule.
--   THE GAP. A recipe needs one registered method (family method_version_ref, action PublishRecipeBOM, 196), and the commands of 053 register it. But the read that names every value those
--   commands take spoke of the valuation of the stock alone. And the proof recorded for the recipe method was shown to the checker as a proof of the valuation.
--   * api.ui_method_definitions(text,uuid,uuid,text), new: the same read with the action it is asked for. NULL: the valuation of the stock. An action without a schema is refused by name.
--     Who may read it stays the same. A proof that rests on the paper of another method is left out, for every action; a proof on any other paper stays.
--   * api.ui_method_definitions(text,uuid,uuid) (133): the same as NULL, so a page that names no action gets what it had.
-- K-3: the replaced body is checked by hash first. Renumbering: the file name and the '235' in the message. Tests: tests/app-method-ops.test.mjs, tests/b04-eng-valuation-method-postgres.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_method_definitions(text,uuid,uuid)')) IS DISTINCT FROM '22cbecbad9360e7651b57947cb7da60622db397fd65a028078d4549bc07d07c4' THEN
        RAISE EXCEPTION '235 base differs from the reviewed body of api.ui_method_definitions (133)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api.ui_method_definitions(p_subject text, p_tenant uuid, p_scope uuid, p_action text)
RETURNS TABLE (kind text, id uuid, action_key text, version_key text, handler_key text, schema_version text, state text, digest text, environment text,
               intent_id uuid, approval_id uuid, valid_from timestamptz, valid_to timestamptz, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean; a text; m record; at timestamptz; h pol.capability_handler_schema; rel uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['RegisterRuleDefinition','RecordEvidence'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN   -- a member of this workspace who holds one of the two platform actions sees what they review or register
        SELECT * INTO m FROM iam._tenant_actor(p_subject, p_tenant);
        ok := m.principal_id IS NOT NULL AND m.root_id = p_scope AND (EXISTS (SELECT FROM api._platform_authority(p_subject, 'ReviewCapabilityRegistration'))
              OR EXISTS (SELECT FROM api._platform_authority(p_subject, 'RegisterCapability')));
    END IF;
    IF ok IS NOT TRUE THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    -- no action named: the valuation of the stock, as before. Each action has one schema (053)
    SELECT * INTO h FROM pol.capability_handler_schema x WHERE CASE WHEN p_action IS NULL THEN x.schema_version = pol.stock_valuation_schema() ELSE x.action_key = p_action END;
    IF NOT FOUND THEN RAISE EXCEPTION 'method_action_unknown' USING ERRCODE='22023'; END IF;
    rel := aud.activation_release(p_tenant);
    RETURN QUERY
      WITH def AS (
        SELECT d.* FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.family_key='method_version_ref' AND d.schema_version=h.schema_version),
      proof AS (
        SELECT e.id, e.environment, e.created_at, api._capability_request_digest(h.action_key, h.handler_key, h.schema_version, '{}'::uuid[], e.id, p_tenant)::text AS dg
          FROM aud.evidence_receipt e WHERE e.tenant_id=p_tenant AND e.release_identity_id=rel AND pro.is_release_pass(p_tenant, e.id, rel)
           -- a proof that rests on the paper of another method is not a proof of this one
           AND NOT EXISTS (SELECT FROM ops.artifact_provenance pv JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.provenance_id)=(pv.tenant_id,pv.id)
                JOIN ops.evidence_intent it ON (it.tenant_id,it.id)=(ts.tenant_id,ts.rule_definition_intent_id)
                WHERE pv.tenant_id=p_tenant AND pv.artifact_id=e.artifact_ref AND it.intent_kind='RULE_DEFINITION' AND it.target_key='method_version_ref'
                  AND left(it.version_key, char_length(h.action_key)+1)<>h.action_key||'/'))
      SELECT 'SCHEMA'::text, NULL::uuid, h.action_key,
             h.action_key||'/'||(1+coalesce((SELECT max(substr(d.version_key, char_length(h.action_key)+2)::integer) FROM def d), 0))::text,
             h.handler_key, h.schema_version, pol.capability_reconciliation(h.action_key), NULL::text, NULL::text, NULL::uuid, NULL::uuid, NULL::timestamptz, NULL::timestamptz, NULL::timestamptz
      UNION ALL
      SELECT 'PAPER', ar.id, h.action_key, it.version_key, NULL, h.schema_version,
             CASE WHEN EXISTS (SELECT FROM def d WHERE d.version_key=it.version_key) THEN 'REGISTERED' WHEN it.expires_at<=at THEN 'EXPIRED' ELSE 'READY' END,
             ar.content_hash::text, NULL, it.id, NULL, NULL, it.expires_at, ar.created_at
        FROM ops.evidence_intent it JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.rule_definition_intent_id)=(it.tenant_id,it.id)
        JOIN ops.artifact_provenance pv ON (pv.tenant_id,pv.id)=(ts.tenant_id,ts.provenance_id) JOIN ops.evidence_artifact ar ON (ar.tenant_id,ar.id)=(pv.tenant_id,pv.artifact_id)
       WHERE it.tenant_id=p_tenant AND it.scope_id=p_scope AND it.intent_kind='RULE_DEFINITION' AND it.target_key='method_version_ref'
         AND left(it.version_key, char_length(h.action_key)+1)=h.action_key||'/'
      UNION ALL
      SELECT 'RELEASE', r.id, NULL, r.release_key, NULL, NULL, 'CURRENT', NULL, r.environment, NULL, NULL, NULL, NULL, r.created_at
        FROM aud.release_identity r WHERE r.tenant_id=p_tenant AND r.id=rel
      UNION ALL
      SELECT 'PROOF', p.id, h.action_key, NULL, h.handler_key, h.schema_version, 'PASS', p.dg, p.environment, NULL, NULL, NULL, NULL, p.created_at FROM proof p
      UNION ALL
      SELECT 'REVIEW', v.id, h.action_key, NULL, NULL, NULL, v.decision, v.request_digest::text, NULL, NULL, NULL, v.reviewed_at, v.valid_until, v.reviewed_at
        FROM pol.capability_registration_review v WHERE v.request_digest::text IN (SELECT p.dg FROM proof p)
      UNION ALL
      SELECT 'REQUEST', q.id, q.payload->>'action_key', q.payload->>'version_key', NULL, q.payload->>'schema_version', q.state, q.payload->>'definition_hash', NULL, (q.payload->>'evidence_intent_id')::uuid,
             CASE WHEN q.state='APPROVED' AND NOT EXISTS (SELECT FROM pol.registered_definition d JOIN pol.review_decision y ON (y.tenant_id,y.id)=(d.tenant_id,d.approval_id)
                                                           WHERE d.tenant_id=p_tenant AND y.request_id=q.id)
                  THEN (SELECT y.id FROM pol.review_decision y WHERE y.tenant_id=p_tenant AND y.request_id=q.id AND y.decision='APPROVE' ORDER BY y.reviewed_at DESC, y.id LIMIT 1) END,
             NULL, b.valid_until, q.created_at
        FROM pol.action_request q JOIN pol.review_intent_binding b ON (b.tenant_id,b.request_id)=(q.tenant_id,q.id)
       WHERE q.tenant_id=p_tenant AND q.scope_id=p_scope AND q.action_key='RegisterRuleDefinition' AND q.payload->>'family_key'='method_version_ref'
         AND q.payload->>'schema_version'=h.schema_version
      UNION ALL
      SELECT 'DEFINITION', d.id, h.action_key, d.version_key, NULL, d.schema_version,
             CASE WHEN d.effective_from>at THEN 'FUTURE' WHEN d.effective_to<=at THEN 'ENDED' ELSE 'IN_FORCE' END, d.definition_hash::text, NULL, NULL, d.approval_id, d.effective_from, d.effective_to, NULL
        FROM def d
      ORDER BY 1, 14 DESC NULLS LAST, 12 DESC LIMIT 500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
ALTER FUNCTION api.ui_method_definitions(text, uuid, uuid, text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_method_definitions(text, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_method_definitions(text, uuid, uuid, text) TO c10_app_writer;

CREATE OR REPLACE FUNCTION api.ui_method_definitions(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, action_key text, version_key text, handler_key text, schema_version text, state text, digest text, environment text,
               intent_id uuid, approval_id uuid, valid_from timestamptz, valid_to timestamptz, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    RETURN QUERY SELECT * FROM api.ui_method_definitions(p_subject, p_tenant, p_scope, NULL::text);
END $$;
