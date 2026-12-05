-- Run on the native 017 owned setup fixture, including after pg_restore.
-- Positive restricted projections exercise actual rows, without treating a
-- review as an activation policy, a runtime grant, or a protected snapshot.
DO $native$
DECLARE
    s sas.activation_scope_registry;
    r sas.platform_activation_review;
    projected jsonb;
BEGIN
    SELECT * INTO STRICT s FROM sas.activation_scope_registry WHERE scope_key='exact-owned-setup-fixture';
    SELECT * INTO STRICT r FROM sas.platform_activation_review
        WHERE scope_ref=s.id AND lane_key='OWNED_OPERATION' AND transition='AUTHORIZE' AND decision='APPROVED';
    projected:=sas.owned_config_projection('CFG-49-ProvisionTenant','sas.activation_scope_registry',to_jsonb(s));
    IF projected IS DISTINCT FROM jsonb_build_object(
        'observed_version',jsonb_build_object('state',s.state),
        'projection',jsonb_build_object('adapter_version_id',s.adapter_version_id,'authority_grant_id',s.authority_grant_id,'state',s.state))
    THEN RAISE EXCEPTION 'Native scope projection lost its source identity or field mask'; END IF;
    projected:=sas.owned_config_projection('CFG-49-ProvisionTenant','sas.platform_activation_review',to_jsonb(r));
    IF projected IS DISTINCT FROM jsonb_build_object('observed_version','{}'::jsonb,
        'projection',jsonb_build_object('scope_ref',s.id,'reviewer_principal_id',r.reviewer_principal_id,
                                       'authority_grant_id',r.authority_grant_id))
       OR sas.owned_config_projection('CFG-46-ProvisionTenant','sas.platform_activation_review',to_jsonb(r)) IS NOT NULL
       OR EXISTS (SELECT FROM sas.platform_configuration_receipt)
       OR EXISTS (SELECT FROM sas.platform_configuration_source_member)
    THEN RAISE EXCEPTION 'Wrong review projection, dispatch substitution, or operational receipt'; END IF;
END
$native$;
