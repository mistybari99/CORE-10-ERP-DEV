-- THE DEMO WORKSPACE, WHAT SLICE 1 AND A RUNNING COST STILL LACK (C10-INTEGRATOR, lane L0; Center K-187 (1) (2), K-189 (1) (3) (4); it goes on
-- where 153, the demo bakery, and 162, the option "demo members", stopped). Only the DEV demo workspace (sas.tenant.setup_key
-- 'demo-preview-owner'); only under the live synthetic marker.
--
--   1. FOUR RIGHTS more for the Owner in the option "demo members": RegisterBankAccount and RegisterBankPaymentEvidence, without which no bill is
--      paid by the bank, and RegisterExpenseEvidence and RecordOperatingExpense, without which no running cost is written down. They came after
--      the list of 162 was made. Everything else in api._switch_demo_members is the body of 162 word for word; its hash is checked first.
--      The Owner still holds no approval action: a new bank account, a payment and a running cost each need another person as before.
--   2. FOUR ACCOUNTS more in the demo bakery's chart, and two account roles. 5500, 5600 and 5700 (rent, electricity, transport) are expense accounts
--      without a role: 153 gave its four expense accounts to the engines, and 167 refuses such an account. 2300, a liability, gets the role
--      OWNER_SUSPENSE: what the business owes the Owner for costs paid out of their own pocket. 1100, the cash of 153, gets CASH_ON_HAND: a drawer
--      cannot be opened without it. An account has a code and no name (K-189 (5)), so what each is for stands here and in its receipt.
--      A role that a person has already set for the bakery stays as it is; an account that already has another role is not taken (refused).
--
-- Both directions. OFF revokes the four rights with the others, by the same receipt; ON gives them back. Where a person switched the option OFF, it
-- stays OFF here, and the next ON gives all of them. An account is never taken away: it may have journals.
--
-- Where this writes no row (a NOTICE): no live synthetic marker, no demo workspace, an option that was never set up, no demo bakery. So a clean
-- database, CI and a production-shaped database get only the replaced function. Run again it finds its rights and its accounts and writes nothing.
-- Disclosed: as in 153, the accounts are written by 084's private writer and the two roles as rows, with receipts of the synthetic seed principal that
-- say that nobody reviewed them (K-159 (2)). The guard of 124 lets only c10_definer write a role, and names SetAccountRole as the one producer; another
-- needs a ruling, an owner and an independent review. This file is such a producer, once, like 153: ruled in K-189 (1) (3), lane L0, for the reading of
-- C10-REVIEW. It writes through one function owned by c10_definer, which is dropped at the end. Guard and SetAccountRole are unchanged: a person's own
-- change of a role still needs a second person.
-- Tests: tests/b04-eng-demo-members.test.mjs, tests/app-demo-slice1.test.mjs.

DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid=to_regprocedure('api._switch_demo_members(uuid,boolean,uuid,boolean,text,character,text,uuid[])'))
         IS DISTINCT FROM 'df130d65e0aeb0ed8feb5f1c29000aa10d8f682957cb78f287ce85f9b6345981' THEN
        RAISE EXCEPTION '173: the demo members switch is not the one of 162' USING ERRCODE='55000'; END IF;
    IF (SELECT count(*) FROM iam.grantable_action g WHERE g.action_key IN ('RegisterBankAccount','RegisterBankPaymentEvidence','RegisterExpenseEvidence','RecordOperatingExpense'))<>4 THEN
        RAISE EXCEPTION '173 requires the bank account, the bank paper and the running cost (147, 148, 167)' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the switch: the body of 162 and four rights
CREATE OR REPLACE FUNCTION api._switch_demo_members(p_tenant uuid, p_on boolean, p_actor uuid, p_batch boolean, p_key text, p_hash char(64), p_reason text,
    p_people uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    c_version constant text := 'demo-members.synthetic.r1';
    c_owner constant text[] := ARRAY[
        'OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1','ApproveOpening',           -- opening
        'SetBusinessItemProfile','SetAccountRole','DefineFiscalPeriod','PublishChartOfAccounts',          -- set-up of the books
        'RecordPurchaseRequestSynthetic','AuthorizePurchase',                                             -- ask and order
        'RegisterGoodsReceiptEvidence','RecordReceiptEvidence','ReverseStockMovement',                    -- receive, and undo by link
        'MatchSupplierInvoice','RecordManualBankTender','AllocateOpenItem','ReverseTenderAllocation',     -- bill and payment
        'RegisterBankAccount','RegisterBankPaymentEvidence',                                              -- 173: the account that pays, and the bank's paper
        'RegisterExpenseEvidence','RecordOperatingExpense'];                                              -- 173: a running cost and its voucher
    c_approver constant text[] := ARRAY['ReviewAction','TransitionRequest'];
    c_clerk constant text[] := ARRAY['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1'];
    -- not given here: the Owner may give these to the clerk on screen (K-160 (3)); they are the clerk's side, the approver may not hold them
    c_clerk_may constant text[] := ARRAY['RegisterRuleDefinitionEvidence','RegisterRuleDefinition','RecordEvidence'];
    ctx0 text := current_setting('c10.aud_tenant', true); t sas.tenant; root uuid; at timestamptz; last jsonb; n bigint; missing text; people jsonb := '[]'; plat uuid[];
    who record; m uuid; given uuid[]; closed uuid[]; joined uuid[]; ended uuid[]; new_members uuid[] := '{}'; ids uuid[]; x uuid; s uuid; first boolean := true; changed boolean; res jsonb; a bigint;
    occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    SELECT * INTO t FROM sas.tenant y WHERE y.id=p_tenant;
    IF t.id IS NULL OR t.setup_key IS DISTINCT FROM 'demo-preview-owner' THEN
        RAISE EXCEPTION 'HELD: DEMO_MEMBERS_NOT_A_DEMO_WORKSPACE: only the demo workspace has this option; nothing written' USING ERRCODE='55000'; END IF;
    IF p_on AND sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: demo members are synthetic-only; nothing written' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pol.take_authority_barrier(p_tenant);      -- the lock every authority writer takes, before any grant is read
    at := clock_timestamp();
    SELECT count(*) INTO n FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.action_key='SetDemoMembers' AND c.contract_version=c_version;
    SELECT c.result_projection INTO last FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.action_key='SetDemoMembers' AND c.contract_version=c_version
       AND (c.result_projection->>'revision')::bigint=n;
    IF last IS NULL AND (p_people IS NULL OR NOT p_on) THEN
        RAISE EXCEPTION 'HELD: DEMO_MEMBERS_NOT_SET_UP: the option was never set up in this workspace; nothing written' USING ERRCODE='55000'; END IF;
    IF last IS NOT NULL THEN
        p_people := ARRAY[last->>'approver_id',last->>'clerk_id',last->>'registrar_id',last->>'checker_id']::uuid[]; END IF;
    SELECT coalesce(array_agg(g::uuid) FILTER (WHERE c.result_projection->>'state'='ON'), '{}'), coalesce(array_agg(g::uuid) FILTER (WHERE c.result_projection->>'state'='OFF'), '{}')
      INTO given, closed FROM ops.command_receipt c CROSS JOIN LATERAL jsonb_array_elements_text(c.result_projection->'grant_ids') g
     WHERE c.tenant_id=p_tenant AND c.action_key='SetDemoMembers' AND c.contract_version=c_version;
    SELECT coalesce(array_agg(y::uuid) FILTER (WHERE c.result_projection->>'state'='ON'), '{}'), coalesce(array_agg(y::uuid) FILTER (WHERE c.result_projection->>'state'='OFF'), '{}')
      INTO joined, ended FROM ops.command_receipt c CROSS JOIN LATERAL jsonb_array_elements_text(c.result_projection->'membership_ids') y
     WHERE c.tenant_id=p_tenant AND c.action_key='SetDemoMembers' AND c.contract_version=c_version;
    SELECT r.id INTO root FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='TENANT' AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to);

    IF p_on THEN
        IF t.state<>'ACTIVE' OR root IS NULL THEN
            RAISE EXCEPTION 'HELD: DEMO_MEMBERS_WORKSPACE_NOT_CURRENT: the demo workspace is not active; nothing written' USING ERRCODE='55000'; END IF;
        SELECT string_agg(k, ', ' ORDER BY k) INTO missing FROM (SELECT DISTINCT unnest(c_owner||c_approver||c_clerk)) u(k)
         WHERE NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key=k);
        IF missing IS NOT NULL THEN
            RAISE EXCEPTION 'HELD: DEMO_MEMBERS_UNKNOWN_ACTION: not in the registry: %; nothing written', missing USING ERRCODE='55000'; END IF;
        IF (SELECT count(DISTINCT u) FROM unnest(p_people||t.bootstrap_principal_id) u)<>5 THEN
            RAISE EXCEPTION 'HELD: DEMO_MEMBERS_ONE_PERSON: Owner, approver, clerk, registrar and checker must be five people; nothing written' USING ERRCODE='55000'; END IF;
        FOR who IN SELECT * FROM (VALUES (1,'owner',t.bootstrap_principal_id,c_owner),(2,'approver',p_people[1],c_approver),(3,'clerk',p_people[2],c_clerk),
                                     (4,'registrar',p_people[3],'{}'),(5,'checker',p_people[4],'{}')) v(o,part,principal,actions) ORDER BY o LOOP
            IF NOT EXISTS (SELECT FROM iam.principal p WHERE p.id=who.principal AND p.state='ACTIVE') OR (who.o>1 AND (
                   EXISTS (SELECT FROM sas.platform_authority_grant g LEFT JOIN sas.platform_root_trust_record r ON r.id=g.root_trust_record_id
                            WHERE g.principal_id=who.principal AND (who.o<4 OR r.policy_version_key IS DISTINCT FROM c_version))
                   OR EXISTS (SELECT FROM sas.support_grant g WHERE g.support_principal_id=who.principal))) THEN
                RAISE EXCEPTION 'HELD: DEMO_MEMBERS_PRINCIPAL: the % has no active principal, or holds platform or support access of another kind; nothing written', who.part USING ERRCODE='55000'; END IF;
            SELECT y.id INTO m FROM iam.membership y WHERE y.tenant_id=p_tenant AND y.principal_id=who.principal AND y.scope_id=root AND y.state='ACTIVE'
               AND y.valid_from<=at AND (y.valid_to IS NULL OR at<y.valid_to);
            IF m IS NULL THEN
                IF who.o=1 OR EXISTS (SELECT FROM iam.membership y WHERE y.tenant_id=p_tenant AND y.principal_id=who.principal AND NOT y.id=ANY(ended)) THEN
                    RAISE EXCEPTION 'HELD: DEMO_MEMBERS_MEMBERSHIP_ENDED: the membership of the % is not current; nothing written', who.part USING ERRCODE='55000'; END IF;
                m := gen_random_uuid();
                INSERT INTO iam.membership (id,tenant_id,version,created_at,updated_at,principal_id,scope_id,valid_from,valid_to,state)
                  VALUES (m,p_tenant,1,at,at,who.principal,root,at,NULL,'ACTIVE');
                IF who.o>3 THEN new_members := new_members || m; END IF;
            END IF;
            -- one person never holds both sides, and nothing a person decided is overruled
            IF EXISTS (SELECT FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.membership_id=m AND g.revoked_at IS NULL AND g.effect='ALLOW'
                         AND CASE WHEN who.o=1 THEN g.action_key=ANY(c_approver) ELSE NOT g.action_key=ANY(CASE WHEN who.o=3 THEN who.actions||c_clerk_may ELSE who.actions END) END) THEN
                RAISE EXCEPTION 'HELD: DEMO_MEMBERS_BOTH_SIDES: the % holds an action that belongs to another person; nothing written', who.part USING ERRCODE='55000'; END IF;
            IF EXISTS (SELECT FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.membership_id=m AND g.action_key=ANY(who.actions)
                         AND ((g.effect='DENY' AND g.revoked_at IS NULL)
                              OR (g.effect='ALLOW' AND g.revoked_at IS NOT NULL AND NOT g.id=ANY(closed)
                                  AND NOT EXISTS (SELECT FROM iam.authority_grant l WHERE l.tenant_id=p_tenant AND l.membership_id=m AND l.action_key=g.action_key
                                                    AND l.scope_id=g.scope_id AND l.effect='ALLOW' AND l.revoked_at IS NULL)))) THEN
                RAISE EXCEPTION 'HELD: DEMO_MEMBERS_DENIED: a person denied or revoked an action of the %; nothing written', who.part USING ERRCODE='55000'; END IF;
            people := people || jsonb_build_object('m',m,'actions',who.actions);
        END LOOP;
        -- scopes are judged at the clock: the seed may be in the same batch, and its sites start after the batch's statement time
        WITH w AS (INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
            SELECT gen_random_uuid(),p_tenant,1,at,at,(p->>'m')::uuid,k,r.id,NULL,NULL,at,NULL,NULL,'ALLOW'
              FROM jsonb_array_elements(people) p CROSS JOIN LATERAL jsonb_array_elements_text(p->'actions') k CROSS JOIN iam.scope_registry r
             WHERE r.tenant_id=p_tenant AND r.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE') AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to)
               AND NOT EXISTS (SELECT FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.membership_id=(p->>'m')::uuid AND g.action_key=k AND g.scope_id=r.id
                                 AND g.effect='ALLOW' AND g.revoked_at IS NULL AND g.parent_grant_id IS NULL AND g.amount_cap IS NULL
                                 AND g.valid_from<=at AND (g.valid_to IS NULL OR at<g.valid_to))
            RETURNING id)
        SELECT coalesce(array_agg(w.id ORDER BY w.id), '{}') INTO ids FROM w;
        plat := ARRAY(SELECT g.id FROM sas.platform_authority_grant g JOIN sas.platform_root_trust_record r ON r.id=g.root_trust_record_id
                       WHERE r.policy_version_key=c_version AND g.state='ACTIVE' AND at<g.valid_to ORDER BY g.id);
    ELSE
        -- what the option gave and is still live, with everything delegated from it
        ids := ARRAY(WITH RECURSIVE d AS (SELECT g.id FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.id=ANY(given)
                                          UNION SELECT c.id FROM d JOIN iam.authority_grant c ON c.tenant_id=p_tenant AND c.parent_grant_id=d.id)
                     SELECT g.id FROM d JOIN iam.authority_grant g ON g.tenant_id=p_tenant AND g.id=d.id WHERE g.revoked_at IS NULL ORDER BY g.id);
        UPDATE iam.authority_grant g SET revoked_at=at, version=g.version+1, updated_at=at WHERE g.tenant_id=p_tenant AND g.id=ANY(ids);
        -- the memberships the option made for registrar and checker; approver and clerk stay members
        WITH w AS (UPDATE iam.membership y SET valid_to=at, version=y.version+1, updated_at=at WHERE y.tenant_id=p_tenant AND y.id=ANY(joined) AND y.valid_to IS NULL RETURNING y.id)
        SELECT coalesce(array_agg(w.id ORDER BY w.id), '{}') INTO new_members FROM w;
        WITH w AS (UPDATE sas.platform_authority_grant g SET state='REVOKED' FROM sas.platform_root_trust_record r
                    WHERE r.id=g.root_trust_record_id AND r.policy_version_key=c_version AND g.state='ACTIVE' RETURNING g.id)
        SELECT coalesce(array_agg(w.id ORDER BY w.id), '{}') INTO plat FROM w;
    END IF;

    changed := cardinality(ids)>0 OR (cardinality(plat)>0 AND (NOT p_on OR to_jsonb(plat) IS DISTINCT FROM last->'platform_grant_ids')) OR last->>'state' IS DISTINCT FROM CASE WHEN p_on THEN 'ON' ELSE 'OFF' END;
    res := jsonb_build_object('state',CASE WHEN p_on THEN 'ON' ELSE 'OFF' END,'revision',n+1,'changed',changed,'by_batch',p_batch,'approver_id',p_people[1],'clerk_id',p_people[2],
                              'registrar_id',p_people[3],'checker_id',p_people[4],'membership_ids',to_jsonb(new_members),
                              'reason',p_reason,'grant_ids',to_jsonb(ids),'platform_grant_ids',to_jsonb(plat),
                              'platform_access',CASE WHEN p_on AND cardinality(plat)=2 THEN 'ON' ELSE 'OFF' END);
    IF p_batch AND NOT changed THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN res; END IF;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'iam.demo_members',rcp::text,p_hash,p_actor,at,at,'RECORDED');
    -- the authority epoch of every scope that changed (014): one GRANT per scope, one REVOKE per grant
    IF p_on THEN
        FOR s IN SELECT DISTINCT g.scope_id FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.id=ANY(ids) ORDER BY 1 LOOP
            PERFORM iam._record_revision(p_tenant,s,'GRANT',p_actor,at,p_hash,occ,NULL,NULL); END LOOP;
    ELSE
        FOREACH x IN ARRAY ids LOOP
            PERFORM iam._record_revision(p_tenant,(SELECT g.scope_id FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.id=x),'REVOKE',p_actor,at,p_hash,
                                         CASE WHEN first THEN occ END,x,at);
            first := false;
        END LOOP;
    END IF;
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'SetDemoMembers',p_key,p_hash,'RECORDED',p_actor,root,c_version,gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    a := api._append_audit(p_tenant,root,p_actor,occ,'SetDemoMembers','sas.tenant',p_tenant,p_hash);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN res || jsonb_build_object('receipt_id',rcp,'audit_seq',a);
END $$;

DO $on$
DECLARE t sas.tenant; n integer; me uuid; last text; r jsonb;
BEGIN
    IF foundation.live_synthetic_marker() IS NULL THEN RAISE NOTICE 'demo rights: no live synthetic marker; nothing written'; RETURN; END IF;
    SELECT count(*) INTO n FROM sas.tenant x WHERE x.setup_key='demo-preview-owner';
    IF n = 0 THEN RAISE NOTICE 'demo rights: no demo workspace; nothing written'; RETURN; END IF;
    IF n > 1 THEN RAISE EXCEPTION 'HELD: DEMO_MEMBERS_WORKSPACE_AMBIGUOUS: more than one demo workspace; nothing written' USING ERRCODE='55000'; END IF;
    SELECT * INTO t FROM sas.tenant x WHERE x.setup_key='demo-preview-owner';
    PERFORM pol.take_authority_barrier(t.id);
    SELECT c.result_projection->>'state' INTO last FROM ops.command_receipt c WHERE c.tenant_id=t.id AND c.action_key='SetDemoMembers'
     ORDER BY (c.result_projection->>'revision')::bigint DESC LIMIT 1;
    IF last IS NULL THEN RAISE NOTICE 'demo rights: the option was never set up; nothing written'; RETURN; END IF;
    IF last='OFF' THEN RAISE NOTICE 'demo rights: a person switched the option OFF; left OFF'; RETURN; END IF;
    SELECT x.id INTO me FROM iam.principal x WHERE x.auth_subject='synthetic-seed/demo-members';
    r := api._switch_demo_members(t.id, true, me, true, 'demo-members/batch/'||gen_random_uuid()::text,
           api._payload_hash(jsonb_build_object('action','SetDemoMembers','tenant_id',t.id,'request',jsonb_build_object('state','ON','reason','K-187, K-189'))), 'K-187, K-189', NULL);
    RAISE NOTICE 'demo rights: ON, % grants written', jsonb_array_length(r->'grant_ids');
END $on$;

-- ---------------------------------------------------------------- 2. the accounts
CREATE FUNCTION api._demo_cost_accounts(t uuid, ent uuid, pr uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE c_key constant text := 'demo-seed/bakery/cost-accounts'; c_version constant text := 'demo-accounts.synthetic.r1'; ctx0 text := current_setting('c10.aud_tenant', true);
        c_note constant jsonb := '{"review":"NOT_REVIEWED_DEMO","note":"not reviewed (demo)"}'; mk uuid := sas.live_synthetic_marker();
        escope uuid; r record; w record; acc uuid; ids jsonb := '{}'; work jsonb; at timestamptz; occ uuid; rcp uuid; h char(64); roles integer := 0;
BEGIN
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: the demo accounts are synthetic-only' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', t::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('demo.seed:'||t::text, 0));
    IF EXISTS (SELECT FROM ops.command_receipt c WHERE c.tenant_id=t AND c.contract_version=c_version) THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN 'already there; nothing written'; END IF;
    SELECT s.id INTO escope FROM iam.scope_registry s WHERE s.tenant_id=t AND s.scope_kind='ENTITY' AND s.entity_id=ent;
    -- a code that a person already took refuses the whole batch by 084's own rule (account_code_exists)
    FOR r IN SELECT * FROM (VALUES ('2300','LIABILITY','OWNER_POCKET'),('5500','EXPENSE','RENT'),('5600','EXPENSE','ELECTRICITY'),('5700','EXPENSE','TRANSPORT')) v(code,kind,meant_for) LOOP
        ids := ids || jsonb_build_object(r.code, jsonb_build_object('account_id', api._publish_synthetic_account(t,ent,r.code,r.kind,NULL), 'meant_for', r.meant_for));
        PERFORM set_config('c10.aud_tenant', t::text, true);
    END LOOP;
    work := jsonb_build_array(jsonb_build_object('action','PublishChartOfAccounts','key',c_key,'table','org.legal_entity','subject',ent,
        'request',jsonb_build_object('entity_id',ent,'accounts',ids),'result',c_note || jsonb_build_object('accounts',ids)));
    FOR r IN SELECT * FROM (VALUES ('CASH_ON_HAND','1100','ASSET'),('OWNER_SUSPENSE','2300','LIABILITY')) v(role,code,kind) LOOP
        CONTINUE WHEN EXISTS (SELECT FROM fin.account_role_assignment a WHERE a.tenant_id=t AND a.entity_id=ent AND a.role_key=r.role);
        SELECT a.id INTO acc FROM fin.account a WHERE a.tenant_id=t AND a.entity_id=ent AND a.account_code=r.code AND a.account_kind=r.kind AND a.state='ACTIVE';
        IF acc IS NULL OR EXISTS (SELECT FROM fin.account_role_assignment a WHERE a.tenant_id=t AND a.account_id=acc) THEN
            RAISE EXCEPTION 'HELD: DEMO_ACCOUNT_ROLE_TAKEN: account % of the demo bakery is missing or has another role; nothing written', r.code USING ERRCODE='55000'; END IF;
        work := work || jsonb_build_object('action','SetAccountRole','key',c_key||'/role/'||r.role,'table','fin.account_role_assignment','subject',gen_random_uuid(),'role',r.role,
            'request',jsonb_build_object('entity_id',ent,'role_key',r.role,'account_id',acc,'expected_revision',0),'result',c_note || '{"revision":1}');
    END LOOP;
    FOR w IN SELECT x.v FROM jsonb_array_elements(work) WITH ORDINALITY x(v, o) ORDER BY x.o LOOP
        at := clock_timestamp(); occ := gen_random_uuid(); rcp := gen_random_uuid();
        h := api._payload_hash(jsonb_build_object('action',w.v->>'action','tenant_id',t,'idempotency_key',w.v->>'key','request',w.v->'request'));
        INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (occ,t,1,at,at,'demo.seed',rcp::text,h,pr,at,at,'RECORDED');
        INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
            contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
          VALUES (rcp,t,1,at,at,occ,w.v->>'action',w.v->>'key',h,'RECORDED',pr,escope,c_version,gen_random_uuid(),api._payload_hash(w.v->'result'),w.v->'result','[]','{}');
        PERFORM api._append_audit(t,escope,pr,occ,w.v->>'action',w.v->>'table',(w.v->>'subject')::uuid,h);
        CONTINUE WHEN w.v->>'action' <> 'SetAccountRole';
        INSERT INTO fin.account_role_assignment (id,tenant_id,version,created_at,updated_at,entity_id,business_id,role_key,account_id,revision,effective_from,
            predecessor_id,command_receipt_id,synthetic_marker_id)
          VALUES ((w.v->>'subject')::uuid,t,1,at,at,ent,NULL,w.v->>'role',(w.v->'request'->>'account_id')::uuid,1,at,NULL,rcp,mk);
        roles := roles + 1;
    END LOOP;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN format('four accounts and %s roles written', roles);
END $$;
REVOKE ALL ON FUNCTION api._demo_cost_accounts(uuid,uuid,uuid) FROM PUBLIC;
ALTER FUNCTION api._demo_cost_accounts(uuid,uuid,uuid) OWNER TO c10_definer;

DO $accounts$
DECLARE t uuid; n integer; ent uuid; pr uuid; said text;
BEGIN
    IF foundation.live_synthetic_marker() IS NULL THEN RAISE NOTICE 'demo accounts: no live synthetic marker; nothing written'; RETURN; END IF;
    SELECT count(*), min(x.id::text)::uuid INTO n, t FROM sas.tenant x WHERE x.setup_key='demo-preview-owner' AND x.state='ACTIVE';
    IF n = 0 THEN RAISE NOTICE 'demo accounts: no demo workspace; nothing written'; RETURN; END IF;
    IF n > 1 THEN RAISE EXCEPTION 'HELD: DEMO_SEED_WORKSPACE_AMBIGUOUS: more than one demo workspace; nothing written' USING ERRCODE='55000'; END IF;
    SELECT e.id INTO ent FROM org.legal_entity e WHERE e.tenant_id=t AND e.setup_key='demo-seed/bakery';
    SELECT p.id INTO pr FROM iam.principal p WHERE p.auth_subject='synthetic-seed/demo-bakery';
    IF ent IS NULL OR pr IS NULL THEN RAISE NOTICE 'demo accounts: no demo bakery; nothing written'; RETURN; END IF;
    said := api._demo_cost_accounts(t, ent, pr);
    RAISE NOTICE 'demo accounts: %', said;
END $accounts$;

DROP FUNCTION api._demo_cost_accounts(uuid,uuid,uuid);
