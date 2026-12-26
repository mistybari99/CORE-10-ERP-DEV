-- 209 (PROVISIONAL number; lane L4, C10-CONNECT). Who writes down goods, suppliers, units, codes or papers finds the business he works in (C10-REVIEW-2, #494).
-- Read only: no table, grant, hold or registry row changes here.
--   THE GAP. These pages open from inside a business only. A member whose one right at the root was RegisterItem, RegisterParty, RegisterBarcode, PublishConversion, ResolveDuplicate or
--   CaptureOccurrence had the list itself and no business to open it from: 207 counted these six among the rights about the workspace alone. They now count as work, like every other right in a business.
--   * api._ui_work_places (207, private): the six names leave the list of exceptions. What he then gets is what every other worker gets from api.ui_business_hierarchy: the businesses, their legal
--     entities and the sites, and nothing inside them. Everybody who got an answer before gets the same one.
-- K-3: the replaced body is checked by hash first. Renumbering: the file name, the '209' in the message and 207 in the comments. Tests: tests/app-places-and-parts.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_work_places(text,uuid)')) IS DISTINCT FROM '90ca5ea60f793d5fae8a6e222221774858df85cc246f9930828ce9c454ceaa13' THEN
        RAISE EXCEPTION '209 base differs from the reviewed body of api._ui_work_places (207)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION api._ui_work_places(p_subject text, p_tenant uuid) RETURNS uuid[]
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    RETURN (SELECT array_agg(DISTINCT g.scope_id) FROM iam._tenant_actor(p_subject, p_tenant) me JOIN iam.authority_grant g ON g.tenant_id=p_tenant AND g.membership_id=me.membership_id
     WHERE (g.scope_id<>me.root_id OR NOT (g.action_key LIKE 'approval\_settings.%' OR g.action_key = ANY (ARRAY['AddMember','GrantAuthority','RevokeAuthority','RegisterRoleKey','AssignRoleKey',
               'EnrollDevice','RevokeDevice','GrantSupport','RevokeSupport','ConfigureSupportLifecycle','SwitchContext','SetDemoMembers','SuspendTenant','ComposeProfile','PreviewActivation','ActivateProfile',
               'RetirePack','ConfigureBusinessReactivation','TransitionCapabilityAssignment','RegisterCapability','ReviewCapabilityRegistration','RegisterPartyContact','DefineAttribute','EnableTracking','PublishMasterAttribute','RegisterIdentityCrosswalk','RetireMasterIdentity','PublishPolicy','PublishMetricDefinition','PublishReport','RefreshProjection','ReadScopedProjection','ResolveEffectiveConfiguration','CreateImpactPreview','RunScenario'])))
       AND g.effect='ALLOW' AND g.revoked_at IS NULL
       AND (SELECT f.fact FROM iam.resolve_scope_fact(p_subject, p_tenant, g.scope_id, g.action_key) f) IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT'));
END $$;
