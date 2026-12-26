-- 200 (PROVISIONAL number, set on #113; lane L4, C10-CONNECT). Whoever decides about an option of a business reads what counts today, not only what is asked
-- (Center K-156 (3), K-162 (1), K-176; C10-ENGINE's 165). Read only: no table, grant, hold or registry row changes here.
--   * api.ui_review_subject (170): 'option' for a request of SetBusinessOption: the option, its default, and the value in force with where it comes from.
-- K-3: the replaced body is checked by hash first. Renumbering: the file name and the '200' in the messages. Tests: tests/app-business-options.test.mjs.
DO $check$ BEGIN
    IF to_regprocedure('pol.option_in_force(uuid,uuid,uuid,text,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '200 requires the options of a business (165)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_review_subject(text,uuid,uuid,uuid)')) IS DISTINCT FROM 'e795bf1f6776531b2fd9817b6620a49656adb156008ae80c406b75a392c93d97' THEN
        RAISE EXCEPTION '200 base differs from the reviewed body of api.ui_review_subject (170)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION api.ui_review_subject(p_subject text, p_tenant uuid, p_scope uuid, p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); reads boolean; me uuid; r record; doc jsonb; ids uuid[]; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id = p_tenant AND s.id = p_scope AND s.scope_kind = 'TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    IF me IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- a catalog probe names no request; it proves membership and reads nothing
    IF p_request IS NULL THEN PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN jsonb_build_object('request_id', NULL); END IF;
    -- who may vote, and the Owner (K-169): reading gives no vote, that still needs ReviewAction
    reads := api._ui_may_vote(p_subject, p_tenant) OR coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    PERFORM api._aud_context(p_tenant);
    SELECT q.*, b.valid_until, x.document AS kept INTO r FROM pol.action_request q
      LEFT JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = q.id
      LEFT JOIN pol.effect_subject x ON x.tenant_id = p_tenant AND x.request_id = q.id
     WHERE q.tenant_id = p_tenant AND q.id = p_request AND q.scope_id = p_scope;
    -- the same answer for no such request and for somebody else's
    IF NOT FOUND OR NOT (r.requested_by = me OR reads) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    doc := coalesce(r.kept, CASE WHEN jsonb_typeof(r.payload->'requested_payload') = 'object' THEN r.payload->'requested_payload' END);
    SELECT coalesce(array_agg((v #>> '{}')::uuid), '{}') INTO ids FROM jsonb_path_query(coalesce(doc, '{}'::jsonb), 'strict $.**') v
     WHERE jsonb_typeof(v) = 'string' AND (v #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    SELECT jsonb_build_object('request_id', r.id, 'action_key', r.action_key, 'state', r.state, 'mine', r.requested_by = me, 'asked_at', r.created_at, 'valid_until', r.valid_until,
        -- the reader took part in this, so the command will not count their vote. Said before they vote: afterwards only a new request helps
        'involved', me = ANY (api._ui_involved(p_tenant, r.action_key, r.kept)),
        -- a change of an option (165): what the option is and what counts now where it is to change. NULL when the request names none, or without the live marker
        'option', (SELECT jsonb_build_object('option_key', o.option_key, 'purpose', o.purpose, 'value_kind', o.value_kind, 'default_value', o.default_value, 'loosens', o.loosens,
                          'currency', e.base_currency, 'value', f.value, 'source', f.source, 'as_of', statement_timestamp())
                     FROM pol.option_definition o
                     JOIN org.legal_entity e ON e.tenant_id = p_tenant AND e.id::text = lower(doc->>'entity_id')
                     LEFT JOIN org.business b ON b.tenant_id = p_tenant AND b.id::text = lower(doc->>'business_id')
                    CROSS JOIN LATERAL pol.option_in_force(p_tenant, e.id, b.id, o.option_key, statement_timestamp()) f
                    WHERE r.action_key = 'SetBusinessOption' AND o.option_key = doc->>'option_key' AND (b.id IS NOT NULL OR doc->>'business_id' IS NULL)
                      AND sas.live_synthetic_marker() IS NOT NULL),
        'amount', r.payload->'amount', 'currency', r.payload->'currency',
        -- null: the request was made without one (K-156 (4)), and the page says so
        'document', doc,
        'names', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'label', n.label) || coalesce(n.facts, '{}'::jsonb) ORDER BY n.kind, n.label, n.id), '[]'::jsonb) FROM api._ui_names(p_tenant, ids, reads) n)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
