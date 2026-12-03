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

CREATE FUNCTION pg_temp.cfg_id(n integer) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
-- These are in-memory typed vectors: their placeholder snapshot UUIDs never
-- enter an evidence store and are deliberately insufficient for a write.
CREATE FUNCTION pg_temp.shape_member(d text,n integer,kind text,src integer) RETURNS sas.platform_configuration_source_member
LANGUAGE sql AS $$
  SELECT jsonb_populate_record(NULL::sas.platform_configuration_source_member,jsonb_build_object(
    'id',pg_temp.cfg_id(50+n),'receipt_id',pg_temp.cfg_id(2),'member_ordinal',n,'dispatch_key',d,'source_kind',kind,
    'role','VERSION_OR_VERIFIED_BASIS','observed_version_digest',repeat('a',64),'projection_digest',repeat('b',64),
    'projection_schema_key','fixture.v1','observed_at','2030-01-01T00:00:00Z','effective_at','2030-01-01T00:00:00Z',
    'source_snapshot_ref',pg_temp.cfg_id(100+n),
    'target_tenant_id',CASE WHEN d='CFG-46-ProvisionTenant' THEN pg_temp.cfg_id(3) END,
    replace(kind,'.','_')||'_id',pg_temp.cfg_id(src)))
$$;
DO $vectors$
DECLARE
  d text;
  entitlement constant text:='CFG-46-ProvisionTenant';
  lane constant text:='CFG-49-ProvisionTenant';
  scope uuid:=pg_temp.cfg_id(4); review uuid:=pg_temp.cfg_id(5); tenant uuid:=pg_temp.cfg_id(3);
  receipt sas.platform_configuration_receipt;
  m sas.platform_configuration_source_member;
  members sas.platform_configuration_source_member[];
  changed sas.platform_configuration_source_member[];
  ids uuid[]:=ARRAY[pg_temp.cfg_id(11)];
  wanted text; result_hash text; reason text; j integer; owned jsonb;
BEGIN
  result_hash:=sas.owned_config_result_digest(tenant,ids);
  IF result_hash IS DISTINCT FROM '5520ab974a4f0d941c1f6898f90e2683fbcbfada7bd3043c88b5769888fd0188'
     OR sas.owned_config_result_digest(tenant,ARRAY[pg_temp.cfg_id(11),pg_temp.cfg_id(11)]) IS NOT NULL
     THEN RAISE EXCEPTION 'Invalid command result digest'; END IF;
  IF sas.owned_config_result_digest(tenant,ARRAY[ids]) IS NOT NULL
     OR sas.owned_config_result_digest(tenant,ARRAY[]::uuid[]) IS NULL
    THEN RAISE EXCEPTION 'Result requires a flat UUID list, including the empty list'; END IF;
  FOREACH d IN ARRAY ARRAY[entitlement,lane] LOOP
    IF d=entitlement THEN
      wanted:='cb4f2993b6ac6fb119c2e7bc17e6c81c47ed4021505ed5569c95e74c33d61658';
      members:=ARRAY[pg_temp.shape_member(d,1,'sas.entitlement',11),pg_temp.shape_member(d,2,'sas.owned_portfolio_membership',12),
                     pg_temp.shape_member(d,3,'sas.tenant_class_history',13)];
    ELSE
      wanted:='9c36bc5e40f78b674801ff08f44eda3a4ec5e911dd8e91fb33bfc552f7ec8b56';
      members:=ARRAY[pg_temp.shape_member(d,1,'sas.activation_policy_version',21),pg_temp.shape_member(d,2,'sas.activation_scope_registry',4),
                     pg_temp.shape_member(d,3,'sas.platform_activation_review',5)];
    END IF;
    IF sas.owned_config_source_digest(d,pg_temp.cfg_id(2),tenant,scope,review,members,ids) IS DISTINCT FROM wanted
      THEN RAISE EXCEPTION 'Independent ordered digest mismatch for %',d; END IF;
    IF sas.owned_config_source_digest(d,pg_temp.cfg_id(2),tenant,scope,review,ARRAY[members],ids) IS NOT NULL
       OR sas.owned_config_source_digest(d,pg_temp.cfg_id(2),tenant,scope,review,members,ARRAY[ids]) IS NOT NULL
      THEN RAISE EXCEPTION 'Nested source or expected entitlement list accepted for %',d; END IF;
    SELECT * INTO receipt FROM jsonb_populate_record(NULL::sas.platform_configuration_receipt,jsonb_build_object(
      'id',pg_temp.cfg_id(2),'registered_scope_id',scope,'review_id',review,'root_trust_record_id',pg_temp.cfg_id(6),
      'authority_grant_id',pg_temp.cfg_id(7),'target_tenant_id',tenant,'dispatch_key',d,'action_version','0.4-semantic-audit-candidate',
      'invocation_key','fixture','request_digest',repeat('c',64),'proof_manifest_digest',repeat('d',64),'resolved_source_digest',wanted,
      'result_digest',result_hash,'decision_state','APPLIED','recorded_at','2030-01-01T00:00:00Z'));
    IF sas.owned_config_receipt_shape_matches(receipt,members,repeat('c',64),repeat('d',64),tenant,ids) IS NOT TRUE
       OR sas.owned_config_receipt_shape_matches(receipt,members,repeat('f',64),repeat('d',64),tenant,ids) IS NOT FALSE
       OR sas.owned_config_receipt_shape_matches(receipt,members,repeat('c',64),repeat('f',64),tenant,ids) IS NOT FALSE
       OR sas.owned_config_receipt_shape_matches(receipt,members,repeat('c',64),repeat('d',64),pg_temp.cfg_id(9),ids) IS NOT FALSE
       OR sas.owned_config_receipt_shape_matches(receipt,members,repeat('c',64),repeat('d',64),tenant,ARRAY[pg_temp.cfg_id(99)]) IS NOT FALSE
      THEN RAISE EXCEPTION 'Source-to-result shape comparison failed for %',d; END IF;
    FOR j IN 1..15 LOOP
      changed:=members; m:=changed[2];
      CASE j
        WHEN 1 THEN m.role:='SUPPORTING_FACT_OR_OUTPUT';
        WHEN 2 THEN m.member_ordinal:=7;
        WHEN 3 THEN m.dispatch_key:='CFG-49-ConfigureProviderConnection';
        WHEN 4 THEN m.source_kind:='sas.plan_version';
        WHEN 5 THEN m.observed_version_digest:='x';
        WHEN 6 THEN m.source_snapshot_ref:='https://example.invalid/fixture';
        WHEN 7 THEN m.receipt_id:=pg_temp.cfg_id(99);
        WHEN 8 THEN m.target_tenant_id:=pg_temp.cfg_id(99);
        WHEN 9 THEN m.sas_entitlement_id:=pg_temp.cfg_id(11);
        WHEN 10 THEN m.projection_digest:=repeat('f',64);
        WHEN 11 THEN m.effective_at:=m.effective_at+interval '1 microsecond';
        WHEN 12 THEN m.source_snapshot_ref:=pg_temp.cfg_id(400);
        WHEN 13 THEN m:=changed[1];
        WHEN 14 THEN m.id:=NULL;
        WHEN 15 THEN m.id:=(changed[1]).id;
      END CASE;
      changed[2]:=m;
      IF sas.owned_config_receipt_shape_matches(receipt,changed,repeat('c',64),repeat('d',64),tenant,ids) IS NOT FALSE
        THEN RAISE EXCEPTION 'Altered source % passed for %',j,d; END IF;
    END LOOP;
    IF sas.owned_config_receipt_shape_matches(receipt,members[1:2],repeat('c',64),repeat('d',64),tenant,ids) IS NOT FALSE THEN
      RAISE EXCEPTION 'Incomplete members accepted'; END IF;
    BEGIN
      INSERT INTO sas.platform_configuration_receipt SELECT receipt.*;
      RAISE EXCEPTION 'A structural match invented a successful receipt';
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS reason=CONSTRAINT_NAME;
      IF reason IS DISTINCT FROM 'config_receipt_native_writer_dependency' THEN RAISE; END IF;
    END;
    BEGIN
      m:=members[2];
      INSERT INTO sas.platform_configuration_source_member SELECT m.*;
      RAISE EXCEPTION 'A UUID/digest invented a protected snapshot';
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS reason=CONSTRAINT_NAME;
      IF reason IS DISTINCT FROM 'config_member_platform_snapshot_dependency' THEN RAISE; END IF;
    END;
  END LOOP;
  members:=ARRAY[pg_temp.shape_member(lane,1,'sas.activation_policy_version',21),pg_temp.shape_member(lane,2,'sas.activation_scope_registry',4),
      pg_temp.shape_member(lane,3,'sas.platform_activation_review',5)];
  m:=members[1]; m.target_tenant_id:=tenant; members[1]:=m;
  IF sas.owned_config_source_digest(lane,pg_temp.cfg_id(2),tenant,scope,review,members,ids) IS NULL THEN
      RAISE EXCEPTION 'Global catalog basis with matching result tenant was rejected'; END IF;
  members:=ARRAY[pg_temp.shape_member(entitlement,1,'sas.owned_portfolio_membership',12),
                 pg_temp.shape_member(entitlement,2,'sas.tenant_class_history',13)];
  IF sas.owned_config_source_digest(entitlement,pg_temp.cfg_id(2),tenant,scope,review,members,ARRAY[]::uuid[]) IS NULL
     OR sas.owned_config_source_digest(entitlement,pg_temp.cfg_id(2),tenant,scope,review,members,ids) IS NOT NULL
    THEN RAISE EXCEPTION 'Actual entitlement result coverage changed'; END IF;
  IF sas.owned_config_projection(lane,'sas.activation_scope_registry',
      '{"adapter_version_id":null,"authority_grant_id":{"unrelated_private_field":"redact"},"state":"ACTIVE"}') IS NOT NULL
    THEN RAISE EXCEPTION 'An untyped nested field entered a native projection'; END IF;
  owned:=jsonb_build_object('version',1,'state','ACTIVE','valid_from','2030-01-01T06:00:00+06:00','valid_to',NULL,
      'capability_key','fixture','entitlement_source','OWNED_FULL','owned_membership_id',pg_temp.cfg_id(12),
      'plan_version_id',NULL,'subscription_term_history_id',NULL,'override_review_id',NULL);
  IF sas.owned_config_projection(entitlement,'sas.entitlement',owned) #>> '{projection,valid_from}'
      IS DISTINCT FROM '2030-01-01T00:00:00.000000Z'
     OR sas.owned_config_projection(entitlement,'sas.entitlement',owned||'{"entitlement_source":"PLAN"}') IS NOT NULL
     OR sas.owned_config_projection(entitlement,'sas.entitlement',owned||jsonb_build_object('plan_version_id',scope)) IS NOT NULL
     OR sas.owned_config_projection(entitlement,'sas.entitlement',owned||jsonb_build_object('subscription_term_history_id',scope)) IS NOT NULL
     OR sas.owned_config_projection(entitlement,'sas.entitlement',owned||jsonb_build_object('override_review_id',scope)) IS NOT NULL
     OR sas.owned_config_projection(entitlement,'sas.entitlement',owned-'owned_membership_id') IS NOT NULL
    THEN RAISE EXCEPTION 'Owned source mode, required evidence, or UTC normalization changed'; END IF;
  IF sas.owned_config_projection(lane,'sas.activation_scope_registry',
      '{"adapter_version_id":null,"authority_grant_id":"00000000-0000-4000-8000-000000000007","state":"ACTIVE","unrelated_private_field":"redact"}')
      IS DISTINCT FROM '{"observed_version":{"state":"ACTIVE"},"projection":{"adapter_version_id":null,"authority_grant_id":"00000000-0000-4000-8000-000000000007","state":"ACTIVE"}}'::jsonb
     OR sas.owned_config_projection(lane,'sas.activation_scope_registry','{"state":"ACTIVE"}') IS NOT NULL
     OR sas.owned_config_projection(entitlement,'sas.plan_version','{}') IS NOT NULL
    THEN RAISE EXCEPTION 'Source projection did not preserve the selected field boundary'; END IF;
  BEGIN
    TRUNCATE sas.platform_configuration_receipt, sas.platform_configuration_source_member;
    RAISE EXCEPTION 'Immutable platform evidence could be truncated';
  EXCEPTION WHEN check_violation THEN NULL; END;
END
$vectors$;
CREATE ROLE b02_config_proof_observer NOLOGIN;
SET LOCAL ROLE b02_config_proof_observer;
DO $access$
BEGIN
  BEGIN
    PERFORM FROM sas.platform_configuration_source_member;
    RAISE EXCEPTION 'Restricted platform evidence exposed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM FROM sas.owned_config_source_spec('CFG-49-ProvisionTenant');
    RAISE EXCEPTION 'Private proof mechanism exposed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END
$access$;
RESET ROLE;
ROLLBACK;
