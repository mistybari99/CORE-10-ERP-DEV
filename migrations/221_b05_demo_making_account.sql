-- THE ACCOUNT OF GOODS IN MAKING IN THE DEMO BAKERY (C10-INTEGRATOR, lane L0; Center H-21.39 (1), as K-189 (1) and K-192 (1)).
--
-- The demo seed (153) made the bakery before goods could be made: it has no account where materials wait between leaving the shelf and becoming goods. No
-- account can be added on screen, so every work order there is HELD: ACCOUNT_ROLE_UNASSIGNED. This file adds, only in the demo workspace
-- (sas.tenant.setup_key 'demo-preview-owner') and only to the seeded bakery, one account when there is none yet: 1600 ASSET WORK_IN_PROGRESS.
-- It gives nobody a right, writes no journal, no recipe and no order.
--
-- It is 200 word for word but for the list of roles and the names. What a person decided stays: a role that has or ever had an account in this legal entity,
-- or in a business of it, is left alone, and no account is made for it. A number somebody else uses already is not touched either: the next free one, ten
-- higher each time, is taken.
-- Where it does nothing (a NOTICE, no row, no refusal): no live synthetic marker, no demo workspace, or a demo workspace without the seeded bakery. So a
-- clean database, CI and a production-shaped database get no row. Run again, it finds the role and writes nothing.
--
-- Who writes it (as 153 and 200, disclosed): a migration has no signed-in person. It does not forge a binding and does not say that the Owner acted. It
-- writes as a synthetic principal of its own ('synthetic-seed/demo-making-account', which no provider can sign in as: provider subjects are UUIDs), a member
-- for one minute, with a grant for exactly each action at the bakery's legal entity, REVOKED before this transaction ends. Every receipt says
-- contract_version 'demo-making-account.synthetic.r1', and the chart's says that nobody reviewed it (K-159 (2)). The one function is dropped at the end.
-- Tests: tests/app-demo-making-account.test.mjs.

DO $check$ BEGIN
    IF to_regprocedure('api._publish_synthetic_account(uuid,uuid,text,text,text)') IS NULL OR to_regclass('mfg.work_order') IS NULL
       OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='fin.account_role_assignment'::regclass AND conname='ara_role_known'
                       AND pg_get_constraintdef(oid) LIKE '%WORK_IN_PROGRESS%') THEN
        RAISE EXCEPTION 'the demo account of making goods requires 084, the account role WORK_IN_PROGRESS and the work order' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api._demo_making_account(p_tenant uuid, p_principal uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); c_key constant text := 'demo-making-account'; c_version constant text := 'demo-making-account.synthetic.r1';
        mk uuid := sas.live_synthetic_marker(); mem uuid := gen_random_uuid(); root uuid; ent uuid; escope uuid; at timestamptz; r record; code integer; made jsonb := '{}'; done text := '';
        act text; k text; q jsonb; res jsonb; subj uuid; h char(64); occ uuid; rcp uuid;
BEGIN
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: the demo account is synthetic-only' USING ERRCODE='55000'; END IF;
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
    FOR r IN SELECT v.* FROM (VALUES (1,'WORK_IN_PROGRESS',1600,'ASSET')) v(n,role,code,kind)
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
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN 'goods in making have an account already; nothing written'; END IF;

    -- one receipt for the account, then one for its role, each with its decision, its occurrence and its audit record, as the commands write them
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
        RAISE EXCEPTION 'HELD: DEMO_MAKING_ACCOUNT_POSTCHECK: a grant is still live; nothing written' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN substr(done, 3) || ' written';
END $$;
REVOKE ALL ON FUNCTION api._demo_making_account(uuid,uuid) FROM PUBLIC;
ALTER FUNCTION api._demo_making_account(uuid,uuid) OWNER TO c10_definer;

DO $seed$
DECLARE c_subject constant text := 'synthetic-seed/demo-making-account'; t uuid; n integer; pr uuid; at timestamptz := clock_timestamp(); said text;
BEGIN
    IF foundation.live_synthetic_marker() IS NULL THEN RAISE NOTICE 'demo making account: no live synthetic marker; nothing written'; RETURN; END IF;
    SELECT count(*), min(x.id::text)::uuid INTO n, t FROM sas.tenant x WHERE x.setup_key='demo-preview-owner' AND x.state='ACTIVE';
    IF n = 0 THEN RAISE NOTICE 'demo making account: no demo workspace; nothing written'; RETURN; END IF;
    IF n > 1 THEN RAISE EXCEPTION 'HELD: DEMO_SEED_WORKSPACE_AMBIGUOUS: more than one demo workspace; nothing written' USING ERRCODE='55000'; END IF;
    SELECT p.id INTO pr FROM iam.principal p WHERE p.auth_subject=c_subject;
    IF pr IS NULL THEN
        pr := gen_random_uuid();
        INSERT INTO iam.principal (id,version,created_at,updated_at,auth_subject,state) VALUES (pr,1,at,at,c_subject,'ACTIVE');
    END IF;
    said := api._demo_making_account(t, pr);
    RAISE NOTICE 'demo making account: %', said;
END $seed$;

DROP FUNCTION api._demo_making_account(uuid,uuid);
