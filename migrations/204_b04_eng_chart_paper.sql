-- 204 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): a chart of accounts is handed in through the
-- public commands, and whoever reviews it sees its accounts. K-189 (2).
-- Sources: Center K-189 (2) (ruled 2026-12-25), K-160 (1), K-169, H-20.3, H-21.28; 058, 065, 081, 084, 102, 133, 154.
--
-- The way of a chart is native since 084: intent (C/301), paper (C/299), request, independent review and registration (C/278), publication for a legal
-- entity (C/231). One step of it was closed: C/299 answered HELD, RULE_DEFINITION_FAMILY_NOT_ADMITTED, for the paper of a chart. So only a test could
-- write one, and no workspace could add an account.
-- (1) THE PAPER. pol.typed_definition_admission, the one place that says which definition families may be handed in, admits account_definition_ref.
--     Only that family; the six others answer as before. Inside a live synthetic isolation context only, as every step of the way.
--     C/299 checks the paper as any rule document (JSON object, size, digest, its own intent). What a chart must look like is checked where it was
--     before: at the request, again at the registration and again at the publication. api.chart_definitions names a paper that is no chart INVALID.
-- (2) THE READ. api.chart_definitions: the way of every chart of the workspace, step by step: the next version of a chart, the papers, the requests with the
--     review to register with, the registered charts. With p_artifact it also answers the accounts of that one paper, so a reviewer votes on what he sees
--     and the page can start the next version from the last one. Accounts are shown only when the stored bytes still match their digest.
--     WHO: the Owner, whoever may ask for, hand in or publish a chart, and whoever may vote. Nobody else learns that a chart exists.
--
-- NOT HERE: a chart in a workspace that never adopted an approval setting. K-165 gave the default reviewer to other actions only (asked: K-196).
-- K-3: replaces pol.typed_definition_admission (081, HW5), checked by hash; the body is the present one with one line more. Renumbering: the file name and the
-- '204' in the messages and comments below.
-- Tests: tests/b04-eng-chart-paper-postgres.mjs (receipt key b04_cp_postgres).

DO $check$ BEGIN
    IF to_regprocedure('fin.chart_definition_violation(jsonb)') IS NULL OR to_regprocedure('api._ui_may_vote(text,uuid)') IS NULL OR to_regprocedure('api._ui_b04_json(bytea)') IS NULL THEN
        RAISE EXCEPTION '204 requires 084, 102 and 154' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace = 'api'::regnamespace AND p.proname = 'chart_definitions') THEN
        RAISE EXCEPTION '204 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('pol.typed_definition_admission(text)'))
       IS DISTINCT FROM '93a7e41d38adc10eaad56d23ba0981c3a48503280c4e90d28d4319c5226b85cf' THEN
        RAISE EXCEPTION '204 base differs from the reviewed body of pol.typed_definition_admission' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the family is admitted
CREATE OR REPLACE FUNCTION pol.typed_definition_admission(p_family text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path=pg_catalog
AS $$
    SELECT CASE p_family
        -- 204 (K-189 (2)): the chart of accounts. Its consumer is native since 084 (request, review, register, publish) and checks the whole document;
        -- C/299 now takes its paper. Nothing else asks here about this family.
        WHEN 'account_definition_ref' THEN NULL
        -- HW4 (TR-02, MC04 final ruling s3 E-1): admitted; pol.tracking_manifest_violation still refuses every document unless the
        -- resolved manifest (066 pins + MC04-TR-MANIFEST-SYN-20261211-r1) is COMPLETE and the pack binding is qualified
        WHEN 'formula_version_ref' THEN NULL
        -- HW5 (TR-B, MC04 final ruling s3 E-2): admitted; pol.metric_coverage_violation and the native parents refuse every other document
        WHEN 'formula_ref' THEN NULL
        WHEN 'TRADE_SCAN_SCHEME' THEN 'TYPED_FAMILY_CONSUMER_NOT_PROVEN: schema 0.1-cp0024-r2-design-trade_scan_scheme pinned and validated; re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED, bounded by the combined ruling s5.2: '
            || 'the first selected C81/C84/C169 branch that actually uses it, with issuer/version/digest/collision and unknown denial proof, before that consumer, and the C/299 RULE_DEFINITION evidence pair successor (MC04 Q-E1 / combined ruling s5.3; C/299 stays K-1 HELD until then), then one forward migration admits this family alone (K-3 HW1 handover of pol.typed_definition_admission)'
        WHEN 'TRADE_MEASUREMENT_METHOD' THEN 'TYPED_FAMILY_CONSUMER_NOT_PROVEN: schema 0.1-cp0024-r2-design-trade_measurement_method pinned and validated; re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED, bounded by the combined ruling s5.2: '
            || 'the first selected C81/C84/C169 measured branch that actually uses it, with dimension/precision/unknown denial proof, before that consumer, and the C/299 RULE_DEFINITION evidence pair successor (MC04 Q-E1 / combined ruling s5.3; C/299 stays K-1 HELD until then), then one forward migration admits this family alone (K-3 HW1 handover of pol.typed_definition_admission)'
        WHEN 'UNIT_AND_ALIASES' THEN 'TYPED_FAMILY_CONSUMER_NOT_PROVEN: CP0021 UNIT_PUBLISH oneOf/0 pinned and validated; re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED, bounded by the combined ruling s5.2: '
            || 'C032, the first measured unit consumer (B04 first measured use) with its native publisher, before that consumer, and the C/299 RULE_DEFINITION evidence pair successor (MC04 Q-E1 / combined ruling s5.3; C/299 stays K-1 HELD until then), then one forward migration admits this family alone (K-3 HW1 handover of pol.typed_definition_admission)'
        WHEN 'UNIT_ROLE_AND_PACKAGE' THEN 'TYPED_FAMILY_CONSUMER_NOT_PROVEN: CP0021 UNIT_PUBLISH oneOf/1 pinned and validated; re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED, bounded by the combined ruling s5.2: '
            || 'C032, the pack/variant measured consumer (CP0021 UNIT_PACK / CP0023 CommitVariantPreviewSet), before that consumer, and the C/299 RULE_DEFINITION evidence pair successor (MC04 Q-E1 / combined ruling s5.3; C/299 stays K-1 HELD until then), then one forward migration admits this family alone (K-3 HW1 handover of pol.typed_definition_admission)'
        ELSE 'UNKNOWN_TYPED_FAMILY: no B03 re-entry; only APPROVAL, method_version_ref and the six typed families formula_ref, formula_version_ref, TRADE_SCAN_SCHEME, '
            || 'TRADE_MEASUREMENT_METHOD, UNIT_AND_ALIASES and UNIT_ROLE_AND_PACKAGE are known here' END
$$;

-- ---------------------------------------------------------------- 2. read: the way of every chart, and the accounts of one paper
CREATE FUNCTION api.chart_definitions(p_subject text, p_tenant uuid, p_scope uuid, p_artifact uuid)
RETURNS TABLE (kind text, id uuid, chart_key text, version_key text, state text, artifact_id uuid, digest text, intent_id uuid, approval_id uuid, mine boolean,
               valid_from timestamptz, valid_to timestamptz, created_at timestamptz, account_count integer, accounts jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); fam constant text := 'account_definition_ref'; ver constant text := '^(.+)/([1-9][0-9]{0,8})$';
        ok boolean; a text; me uuid; at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id = p_tenant AND s.id = p_scope AND s.scope_kind = 'TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) OR api._ui_may_vote(p_subject, p_tenant);
    IF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['RegisterRuleDefinition','RegisterRuleDefinitionEvidence','PublishChartOfAccounts'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      WITH def AS (
        SELECT d.* FROM pol.registered_definition d WHERE d.tenant_id = p_tenant AND d.scope_id = p_scope AND d.family_key = fam),
      paper AS (
        SELECT ar.id AS artifact, ar.content_hash::text AS dg, ar.created_at AS handed, it.id AS intent, it.version_key AS vk, it.expires_at AS until, c.actor_id AS who,
               CASE WHEN encode(sha256(ar.object_bytes), 'hex') = ar.content_hash::text THEN api._ui_b04_json(ar.object_bytes) END AS doc
          FROM ops.evidence_intent it
          JOIN ops.artifact_typed_subject ts ON ts.tenant_id = p_tenant AND ts.rule_definition_intent_id = it.id
          JOIN ops.artifact_provenance pv ON pv.tenant_id = p_tenant AND pv.id = ts.provenance_id
          JOIN ops.evidence_artifact ar ON ar.tenant_id = p_tenant AND ar.id = pv.artifact_id
          JOIN ops.command_receipt c ON c.tenant_id = p_tenant AND c.id = pv.producer_receipt_id
         WHERE it.tenant_id = p_tenant AND it.scope_id = p_scope AND it.intent_kind = 'RULE_DEFINITION' AND it.target_key = fam
         ORDER BY ar.created_at DESC, ar.id LIMIT 200),
      way AS (
        SELECT 'NEXT'::text AS k, NULL::uuid AS i, x.ck, x.ck||'/'||(max(x.n) + 1)::text AS vk, 'OPEN'::text AS st, NULL::uuid AS artifact, NULL::text AS dg, NULL::uuid AS intent,
               NULL::uuid AS approval, NULL::boolean AS own, NULL::timestamptz AS vf, NULL::timestamptz AS vt, NULL::timestamptz AS made
          FROM (SELECT substring(d.version_key FROM ver) AS ck, substring(d.version_key FROM '/([1-9][0-9]{0,8})$')::bigint AS n FROM def d) x GROUP BY x.ck
        UNION ALL
        SELECT 'PAPER', p.artifact, substring(p.vk FROM ver), p.vk,
               CASE WHEN EXISTS (SELECT FROM def d WHERE d.definition_artifact_id = p.artifact) THEN 'REGISTERED'
                    WHEN fin.chart_definition_violation(p.doc) IS NOT NULL OR p.doc->>'chart_key' IS DISTINCT FROM substring(p.vk FROM ver) OR p.doc->>'scope_id' <> p_scope::text THEN 'INVALID'
                    WHEN EXISTS (SELECT FROM def d WHERE d.version_key = p.vk) THEN 'VERSION_TAKEN'
                    WHEN p.until <= at THEN 'EXPIRED' ELSE 'READY' END,
               p.artifact, p.dg, p.intent, NULL, p.who = me, NULL, p.until, p.handed
          FROM paper p
        UNION ALL
        (SELECT 'REQUEST', q.id, q.payload->>'definition_key', q.payload->>'version_key', q.state, (q.payload->>'definition_artifact_id')::uuid, q.payload->>'definition_hash',
                (q.payload->>'evidence_intent_id')::uuid,
                CASE WHEN q.state = 'APPROVED' AND NOT EXISTS (SELECT FROM pol.registered_definition d JOIN pol.review_decision y ON (y.tenant_id, y.id) = (d.tenant_id, d.approval_id)
                                                                WHERE d.tenant_id = p_tenant AND y.request_id = q.id)
                     THEN (SELECT y.id FROM pol.review_decision y WHERE y.tenant_id = p_tenant AND y.request_id = q.id AND y.decision = 'APPROVE' ORDER BY y.reviewed_at DESC, y.id LIMIT 1) END,
                q.requested_by = me, NULL, b.valid_until, q.created_at
           FROM pol.action_request q LEFT JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = q.id
          WHERE q.tenant_id = p_tenant AND q.scope_id = p_scope AND q.action_key = 'RegisterRuleDefinition' AND q.payload->>'family_key' = fam
          ORDER BY q.created_at DESC, q.id LIMIT 200)
        UNION ALL
        SELECT 'CHART', d.id, substring(d.version_key FROM ver), d.version_key,
               CASE WHEN d.effective_from > at THEN 'FUTURE' WHEN d.effective_to <= at THEN 'ENDED' ELSE 'CURRENT' END,
               d.definition_artifact_id, d.definition_hash, NULL, d.approval_id, NULL, d.effective_from, d.effective_to, NULL
          FROM def d)
      SELECT w.k, w.i, w.ck, w.vk, w.st, w.artifact, w.dg, w.intent, w.approval, w.own, w.vf, w.vt, w.made,
             CASE WHEN jsonb_typeof(b.doc->'accounts') = 'array' THEN jsonb_array_length(b.doc->'accounts') END,
             CASE WHEN w.artifact = p_artifact THEN b.doc->'accounts' END
        FROM way w LEFT JOIN LATERAL (
          SELECT CASE WHEN encode(sha256(e.object_bytes), 'hex') = w.dg THEN api._ui_b04_json(e.object_bytes) END AS doc
            FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = w.artifact) b ON true
       ORDER BY w.k, w.made DESC NULLS LAST, w.vf DESC NULLS LAST, w.vk, w.i;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.chart_definitions(text, uuid, uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api.chart_definitions(text, uuid, uuid, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.chart_definitions(text, uuid, uuid, uuid) TO c10_app_writer;
