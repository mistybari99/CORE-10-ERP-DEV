-- 213 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): a workspace that never adopted an approval
-- setting can agree its first recipe. K-209 (3).
-- Sources: Center K-209 (3), K-150 (7), K-158 (1), K-165, K-166 (4), K-196, H-20.3, H-21.39 (1); 132, 164, 196, 208.
--
-- THE GAP. A recipe is published only after another person approved exactly that recipe (C-211, 196). In a workspace without a setting there was nobody
--   to ask: the request ended with review_route_unavailable, so a new bakery could make nothing. The same gap as the chart of accounts before 208.
-- THE RULE. The default route of 132, one independent reviewer, also serves this request, at the tenant's root, while the workspace never adopted a
--   setting. Nothing of C-211 changes: whoever asks never reviews, only they publish, exactly what was approved, once, with the right at that business.
--     * A setting decides as soon as one is adopted, for any action; an approval given on the default route is then no longer used.
--     * An approval on the default route stands for 24 hours (K-166 (4)).
-- NOT SERVED, as before: every other request without money, any place below the root, a payload that is not such a request.
-- K-3: replaces pol.default_route_serves (208), checked by hash. No new object. Renumbering: the file name and the '213' in the messages below.
-- Tests: tests/b04-eng-recipe-default-postgres.mjs (receipt key b04_rd_postgres).

DO $check$ BEGIN
    IF NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key='PublishRecipeBOM' AND g.state='SUPPORTED' AND g.subject_kind='NONMONETARY') THEN
        RAISE EXCEPTION '213 requires 196' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid=to_regprocedure('pol.default_route_serves(uuid,uuid,text,jsonb)'))
         IS DISTINCT FROM 'a9db9147aa0cc6ab0aa2ccdd323c7e0f2074920b36ee8fbefe70bc27ed9eef7e' THEN
        RAISE EXCEPTION '213 base differs from the reviewed body of pol.default_route_serves' USING ERRCODE='55000'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION pol.default_route_serves(p_tenant uuid, p_scope uuid, p_action text, p_payload jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN p_action='RegisterRuleDefinition'
                THEN coalesce(p_payload->>'family_key' IN ('method_version_ref','account_definition_ref'), false)   -- K-159 (1); K-196: the chart of accounts
                     AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
                     AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant)
                WHEN p_action IN ('SetAccountRole','RegisterBankAccount','SetBusinessOption','CorrectLotExpiry','CancelWorkOrder',
                                  'PublishChartOfAccounts','DefineFiscalPeriod','PublishRecipeBOM')   -- K-165, K-176 (2), K-179 (1), K-183 (3), K-196, K-209 (3)
                     AND p_payload->>'family_key' IS NOT DISTINCT FROM 'NONMONETARY_REQUEST'
                THEN pol.action_kind_in_force(p_tenant,p_scope,p_action) IS NOT DISTINCT FROM 'NONMONETARY'
                     AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
                     AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant)
                ELSE pol.action_kind_in_force(p_tenant,p_scope,p_action) IS NOT DISTINCT FROM 'MONETARY' AND pol.default_route_applies(p_tenant,p_action) END
$$;
