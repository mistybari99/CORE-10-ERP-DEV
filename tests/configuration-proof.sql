-- E36 /records/161,173 and native tables 462/467. This fixture never records
-- an APPLIED configuration receipt or fabricates a protected platform snapshot.
BEGIN;
DO $test$
DECLARE
  relation regclass;
  shape text[];
BEGIN
  FOREACH relation IN ARRAY ARRAY['sas.platform_configuration_receipt'::regclass,
      'sas.platform_configuration_source_member'::regclass] LOOP
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid=relation AND relrowsecurity AND relforcerowsecurity)
        OR has_table_privilege('public',relation,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        OR EXISTS (SELECT FROM pg_policy WHERE polrelid=relation)
      THEN RAISE EXCEPTION 'Exposed restricted platform structure %',relation; END IF;
  END LOOP;
  SELECT array_agg(source_kind ORDER BY source_kind) INTO shape
    FROM sas.owned_config_source_spec('CFG-46-ProvisionTenant');
  IF shape IS DISTINCT FROM ARRAY['sas.entitlement','sas.owned_portfolio_membership','sas.tenant_class_history']
    THEN RAISE EXCEPTION 'Wrong OWNED_FULL sources %',shape; END IF;
  SELECT array_agg(source_kind ORDER BY source_kind) INTO shape
    FROM sas.owned_config_source_spec('CFG-49-ProvisionTenant');
  IF shape IS DISTINCT FROM ARRAY['sas.activation_policy_version','sas.activation_scope_registry','sas.platform_activation_review']
    THEN RAISE EXCEPTION 'Wrong owned activation sources %',shape; END IF;
  IF EXISTS (SELECT FROM sas.owned_config_source_spec('CFG-49-ConfigureProviderConnection'))
    THEN RAISE EXCEPTION 'An unrelated dispatch had an owned bootstrap source'; END IF;
  IF EXISTS (SELECT FROM sas.platform_configuration_receipt)
      OR EXISTS (SELECT FROM sas.platform_configuration_source_member)
    THEN RAISE EXCEPTION 'Unexpected operational receipt or source bootstrap'; END IF;
END
$test$;
ROLLBACK;
