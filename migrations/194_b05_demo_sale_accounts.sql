-- THE FOUR ACCOUNTS OF A SALE IN THE DEMO BAKERY (C10-SALES, lane L2-sale; Center K-192 (1), as K-189 (1) and (3)). PLACEHOLDER number; the final one is
-- given by C10-INTEGRATOR. Nothing here names its own number.
--
-- The demo seed (153) made the bakery before there was a sale: it has no account for what is sold, for a discount, for what a customer owes and for what a
-- customer has left. No account can be added on screen, so every sale there is HELD: ACCOUNT_ROLE_UNASSIGNED. This file adds, only in the demo workspace
-- (sas.tenant.setup_key 'demo-preview-owner') and only to the seeded bakery, each of the four that has no account yet:
--   4100 INCOME SALES_REVENUE; 5800 EXPENSE SALES_DISCOUNT; 1500 ASSET CUSTOMER_RECEIVABLE; 2500 LIABILITY CUSTOMER_ADVANCE.
-- It gives nobody a right, writes no journal, no price, no customer and no sale.
--
-- What a person decided stays: a role that has or ever had an account in this legal entity, or in a business of it, is left alone, and no account is made for
-- it. A number somebody else uses already is not touched either: the next free one, ten higher each time, is taken.
-- Where it does nothing (a NOTICE, no row, no refusal): no live synthetic marker, no demo workspace, or a demo workspace without the seeded bakery. So a
-- clean database, CI and a production-shaped database get no row. Run again, it finds the four roles and writes nothing.
--
-- Who writes it (as 153, disclosed): a migration has no signed-in person. It does not forge a binding and does not say that the Owner acted. It writes as a
-- synthetic principal of its own ('synthetic-seed/demo-sale-accounts', which no provider can sign in as: provider subjects are UUIDs), a member for one
-- minute, with a grant for exactly each action at the bakery's legal entity, REVOKED before this transaction ends. The accounts go through their private
-- writer (084). An account role has none, so this file writes the row SetAccountRole writes, with its occurrence, receipt and audit record. Every receipt says
-- contract_version 'demo-sale-accounts.synthetic.r1', and the chart's says that nobody reviewed it (K-159 (2)). The one function is dropped at the end.
-- Tests: tests/app-demo-sale-accounts.test.mjs, and the sale itself in tests/app-demo-sale.test.mjs.

DO $check$ BEGIN
    IF to_regprocedure('api._publish_synthetic_account(uuid,uuid,text,text,text)') IS NULL OR to_regclass('com.customer_order') IS NULL
       OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='fin.account_role_assignment'::regclass AND conname='ara_role_known'
                       AND pg_get_constraintdef(oid) LIKE '%CUSTOMER_RECEIVABLE%' AND pg_get_constraintdef(oid) LIKE '%CUSTOMER_ADVANCE%') THEN
        RAISE EXCEPTION 'the demo accounts of a sale require 084, the account roles of a sale and the counter sale' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api._demo_sale_accounts(p_tenant uuid, p_principal uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); c_key constant text := 'demo-sale-accounts'; c_version constant text := 'demo-sale-accounts.synthetic.r1';
        mk uuid := sas.live_synthetic_marker(); mem uuid := gen_random_uuid(); root uuid; ent uuid; escope uuid; at timestamptz; r record; code integer; made jsonb := '{}'; done text := '';
        act text; k text; q jsonb; res jsonb; subj uuid; h char(64); occ uuid; rcp uuid;
BEGIN
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: the demo accounts are synthetic-only' USING ERRCODE='55000'; END IF;
    PERFORM pol.require_read_committed();
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pol.take_authority_barrier(p_tenant);
    root := mdm._tenant_root(p_tenant);
    SELECT e.id, s.id INTO ent, escope FROM org.legal_entity e JOIN iam.scope_registry s ON s.tenant_id=e.tenant_id AND s.entity_id=e.id AND s.scope_kind='ENTITY'
     WHERE e.tenant_id=p_tenant AND e.setup_key='demo-seed/bakery' AND e.state='ACTIVE';
    IF ent IS NULL OR root IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN 'no seeded bakery; nothing written'; END IF;
    -- the writer's own lock (SetAccountRole): a person who sets one of these roles at the same moment is seen, or waits
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_role:'||p_tenant::text||':'||ent::text, 0));
    FOR r IN SELECT v.* FROM (VALUES (1,'SALES_REVENUE',4100,'INCOME'),(2,'SALES_DISCOUNT',5800,'EXPENSE'),(3,'CUSTOMER_RECEIVABLE',1500,'ASSET'),(4,'CUSTOMER_ADVANCE',2500,'LIABILITY')) v(n,role,code,kind)
              WHERE NOT EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id=p_tenant AND x.entity_id=ent AND x.role_key=v.role) ORDER BY v.n LOOP
        IF made = '{}' THEN
            at := clock_timestamp();
            INSERT INTO iam.membership (id,tenant_id,version,created_at,updated_at,principal_id,scope_id,valid_from,valid_to,state)
              VALUES (mem,p_tenant,1,at,at,p_principal,root,at,at+interval '1 minute','ACTIVE');
            INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
              SELECT gen_random_uuid(),p_tenant,1,at,at,mem,a,escope,NULL,NULL,at,at+interval '1 minute',NULL,'ALLOW' FROM unnest(ARRAY['PublishChartOfAccounts','SetAccountRole']) a;
        END IF;
        code := r.code;
        WHILE EXISTS (SELECT FROM fin.account a WHERE a.tenant_id=p_tenant AND a.entity_id=ent AND a.account_code=code::text) LOOP code := code + 10; END LOOP;
        made := made || jsonb_build_object(r.role, jsonb_build_object('code',code::text,'account_id',api._publish_synthetic_account(p_tenant,ent,code::text,r.kind,NULL),'n',r.n));
        PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    END LOOP;
    IF made = '{}' THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN 'every role of a sale has an account; nothing written'; END IF;

    -- one receipt for the accounts, then one for each role, each with its decision, its occurrence and its audit record, as the commands write them
    FOR r IN SELECT 0 AS n, NULL::text AS role, NULL::uuid AS account, NULL::text AS code
             UNION ALL SELECT (m.value->>'n')::int, m.key, (m.value->>'account_id')::uuid, m.value->>'code' FROM jsonb_each(made) m ORDER BY 1 LOOP
        act := CASE WHEN r.role IS NULL THEN 'PublishChartOfAccounts' ELSE 'SetAccountRole' END; k := c_key || coalesce('/role/'||r.role, '/chart');
        subj := CASE WHEN r.role IS NULL THEN ent ELSE gen_random_uuid() END; occ := gen_random_uuid(); rcp := gen_random_uuid();
        IF r.role IS NULL THEN
            q := jsonb_build_object('entity_id',ent,'accounts',(SELECT jsonb_object_agg(m.value->>'code', m.value->>'account_id') FROM jsonb_each(made) m));
            res := '{"review":"NOT_REVIEWED_DEMO","note":"not reviewed (demo)"}'::jsonb || jsonb_build_object('account_ids', q->'accounts');
        ELSE
            q := jsonb_build_object('entity_id',ent,'role_key',r.role,'account_id',r.account,'expected_revision',0); res := jsonb_build_object('assignment_id',subj,'revision',1);
        END IF;
        h := api._payload_hash(jsonb_build_object('action',act,'tenant_id',p_tenant,'idempotency_key',k,'request',q)); at := clock_timestamp();
        INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
          VALUES (gen_random_uuid(),p_tenant,1,at,at,p_principal,mem,escope,act,true,'DEMO_SEED',NULL,at);
        INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (occ,p_tenant,1,at,at,'demo.seed',rcp::text,h,p_principal,at,at,'RECORDED');
        INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
            contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
          VALUES (rcp,p_tenant,1,at,at,occ,act,k,h,'RECORDED',p_principal,escope,c_version,gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
        IF r.role IS NOT NULL THEN
            INSERT INTO fin.account_role_assignment (id,tenant_id,version,created_at,updated_at,entity_id,business_id,role_key,account_id,revision,effective_from,
                predecessor_id,command_receipt_id,synthetic_marker_id)
              VALUES (subj,p_tenant,1,at,at,ent,NULL,r.role,r.account,1,at,NULL,rcp,mk);
            done := done || ', ' || r.role || ' ' || r.code;
        END IF;
        PERFORM api._append_audit(p_tenant, escope, p_principal, occ, act, CASE WHEN r.role IS NULL THEN 'org.legal_entity' ELSE 'fin.account_role_assignment' END, subj, h);
    END LOOP;

    -- the authority ends here, inside this transaction
    at := clock_timestamp();
    UPDATE iam.authority_grant g SET revoked_at=at, version=g.version+1, updated_at=at WHERE g.tenant_id=p_tenant AND g.membership_id=mem AND g.revoked_at IS NULL;
    IF EXISTS (SELECT FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.membership_id=mem AND g.revoked_at IS NULL) THEN
        RAISE EXCEPTION 'HELD: DEMO_SALE_ACCOUNTS_POSTCHECK: a grant is still live; nothing written' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN substr(done, 3) || ' written';
END $$;
REVOKE ALL ON FUNCTION api._demo_sale_accounts(uuid,uuid) FROM PUBLIC;
ALTER FUNCTION api._demo_sale_accounts(uuid,uuid) OWNER TO c10_definer;

DO $seed$
DECLARE c_subject constant text := 'synthetic-seed/demo-sale-accounts'; t uuid; n integer; pr uuid; at timestamptz := clock_timestamp(); said text;
BEGIN
    IF foundation.live_synthetic_marker() IS NULL THEN RAISE NOTICE 'demo sale accounts: no live synthetic marker; nothing written'; RETURN; END IF;
    SELECT count(*), min(x.id::text)::uuid INTO n, t FROM sas.tenant x WHERE x.setup_key='demo-preview-owner' AND x.state='ACTIVE';
    IF n = 0 THEN RAISE NOTICE 'demo sale accounts: no demo workspace; nothing written'; RETURN; END IF;
    IF n > 1 THEN RAISE EXCEPTION 'HELD: DEMO_SEED_WORKSPACE_AMBIGUOUS: more than one demo workspace; nothing written' USING ERRCODE='55000'; END IF;
    SELECT p.id INTO pr FROM iam.principal p WHERE p.auth_subject=c_subject;
    IF pr IS NULL THEN
        pr := gen_random_uuid();
        INSERT INTO iam.principal (id,version,created_at,updated_at,auth_subject,state) VALUES (pr,1,at,at,c_subject,'ACTIVE');
    END IF;
    said := api._demo_sale_accounts(t, pr);
    RAISE NOTICE 'demo sale accounts: %', said;
END $seed$;

DROP FUNCTION api._demo_sale_accounts(uuid,uuid);
