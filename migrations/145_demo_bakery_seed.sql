-- DEMO SEED (C10-FLOW, lane L4-demo; Center H-21.32 (3), H-21.33 (7)): one fictitious bakery in the DEV demo workspace, written once.
-- PROVISIONAL number 145: the final number is given by C10-INTEGRATOR when the train is composed (H-21.33 (1)); nothing here names its own number.
--
-- What it writes, only into the demo workspace made by deploy/supabase/preview/bootstrap-owner.sql (sas.tenant.setup_key 'demo-preview-owner'):
--   one legal entity (BDT), one bakery business, two sites with one store each, units kg and pc (kept if they are there), the fiscal year that
--   contains today, eleven accounts, nine account roles (K-149), ten items with their business profile (K-133), one supplier.
-- Everything is fictitious. No stock, no journal, no order, no money: those come only from the real commands (tests/app-demo-slice1.test.mjs).
--
-- Where it does nothing (a NOTICE, no row, no refusal): a database without the live synthetic marker, or without the demo workspace. So the
-- chain on a clean database, CI and a production-shaped database get no row from it. Synthetic is never promoted (H-20.3).
-- Once: the ledger applies a migration once; if the same file is run again it finds its own legal entity, checks that the seed is whole and
-- writes nothing (HELD: DEMO_SEED_DRIFT if it is not whole). All or nothing: one transaction.
--
-- Who writes it (disclosed, for the independent review): the public commands accept only a signed-in person (040/048 subject binding) and a
-- migration has none. This file does NOT forge a binding and does NOT say that the Owner acted. It writes as its own synthetic principal
-- ('synthetic-seed/demo-bakery', which no provider can sign in as: provider subjects are UUIDs), member of the demo workspace for one minute.
-- Each action gets an exact-scope grant, a decision that the 029/051 guard checks against that grant, and the grant is REVOKED before this
-- transaction ends: no other session ever sees a usable one. Businesses, sites, locations, units, the fiscal period and accounts go through
-- the existing private writers (050, 057, 061, 084). The legal entity, items, profiles, the supplier and the account roles have no private
-- writer, so this file writes the rows their commands write (050, 060, 062, 115/118, 124), each with its occurrence, receipt and audit record;
-- the receipts say contract_version 'demo-seed.synthetic.r1', so a seeded row is always told apart from a person's command.
-- No trigger, guard, policy or constraint is switched off or changed. The four functions below are dropped at the end: nothing callable remains.
--
-- No approval is invented (K-159 (2)): a person's own chart of accounts and fiscal year need a review, these two have none, and their receipts
-- say so: result_projection.review = 'NOT_REVIEWED_DEMO', note 'not reviewed (demo)'.
--
-- NOT here: the valuation method definition (family method_version_ref). It comes only through the native 053 route, with real reviews by other
-- members (K-159 (1)). Until it is registered, opening and receipt answer HELD: OPENING_METHOD_NOT_REGISTERED / RECEIPT_METHOD_HELD.
-- Tests: tests/app-demo-seed.test.mjs.

DO $check$ BEGIN
    IF to_regclass('fin.account_role_assignment') IS NULL OR to_regclass('mdm.business_item_profile') IS NULL
       OR to_regprocedure('api._create_native_site(uuid,uuid,text,text,text,timestamptz,uuid,uuid,text,character)') IS NULL
       OR to_regprocedure('api._publish_synthetic_unit(uuid,text,text,integer)') IS NULL
       OR to_regprocedure('api._publish_synthetic_account(uuid,uuid,text,text,text)') IS NULL
       OR to_regprocedure('api._publish_synthetic_fiscal_period(uuid,uuid,date,date)') IS NULL
       OR NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='mdm.business_item_profile'::regclass AND attname='stock_cost_per_site' AND NOT attisdropped) THEN
        RAISE EXCEPTION 'the demo seed requires 050, 057, 061, 084, the item profile with its cost scope and the account roles' USING ERRCODE='55000'; END IF;
END $check$;

-- One authority decision of the seed principal: a grant for exactly this action and scope, then the decision (029/051 guard checks it).
CREATE FUNCTION api._demo_seed_decision(p_tenant uuid, p_principal uuid, p_membership uuid, p_action text, p_scope uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE at timestamptz := clock_timestamp(); did uuid := gen_random_uuid();
BEGIN
    IF NOT EXISTS (SELECT FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.membership_id=p_membership AND g.action_key=p_action AND g.scope_id=p_scope) THEN
        INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
          VALUES (gen_random_uuid(),p_tenant,1,at,at,p_membership,p_action,p_scope,NULL,NULL,at,at+interval '1 minute',NULL,'ALLOW');
    END IF;
    at := clock_timestamp();
    INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
      VALUES (did,p_tenant,1,at,at,p_principal,p_membership,p_scope,p_action,true,'DEMO_SEED',NULL,at);
    RETURN did;
END $$;

-- One seeded command in two steps, as the commands do it: the decision and the occurrence, then (after a private writer, or before the row that
-- names the receipt) the receipt and the audit record.
CREATE FUNCTION api._demo_seed_open(p_tenant uuid, p_principal uuid, p_membership uuid, p_action text, p_scope uuid, p_key text, p_request jsonb,
    OUT decision_id uuid, OUT occurrence_id uuid, OUT receipt_id uuid, OUT payload_hash char(64))
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE at timestamptz;
BEGIN
    decision_id := api._demo_seed_decision(p_tenant, p_principal, p_membership, p_action, p_scope);
    payload_hash := api._payload_hash(jsonb_build_object('action',p_action,'tenant_id',p_tenant,'idempotency_key',p_key,'request',p_request));
    occurrence_id := gen_random_uuid(); receipt_id := gen_random_uuid(); at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occurrence_id,p_tenant,1,at,at,'demo.seed',receipt_id::text,payload_hash,p_principal,at,at,'RECORDED');
END $$;
CREATE FUNCTION api._demo_seed_close(p_tenant uuid, p_principal uuid, p_action text, p_scope uuid, p_key text, p_opened record, p_table text, p_subject uuid,
    p_result jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE at timestamptz := clock_timestamp();
BEGIN
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (p_opened.receipt_id,p_tenant,1,at,at,p_opened.occurrence_id,p_action,p_key,p_opened.payload_hash,'RECORDED',p_principal,p_scope,'demo-seed.synthetic.r1',
        gen_random_uuid(),api._payload_hash(p_result),p_result,'[]','{}');
    PERFORM api._append_audit(p_tenant, p_scope, p_principal, p_opened.occurrence_id, p_action, p_table, p_subject, p_opened.payload_hash);
END $$;

CREATE FUNCTION api._demo_seed_bakery(p_tenant uuid, p_principal uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); c_key constant text := 'demo-seed/bakery'; c_receipts constant integer := 36;
        c_note constant jsonb := '{"review":"NOT_REVIEWED_DEMO","note":"not reviewed (demo)"}'; -- K-159 (2)
        mk uuid := sas.live_synthetic_marker(); st constant timestamptz := statement_timestamp(); root uuid; mem uuid := gen_random_uuid(); at timestamptz; c record; r record; b record; s record;
        ent uuid; escope uuid; biz uuid; bscope uuid; prof uuid; sup uuid; itm uuid; rid uuid; k text; nm text; h char(64); today date; units jsonb := '{}'; accounts jsonb := '{}'; q jsonb;
BEGIN
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: the demo seed is synthetic-only' USING ERRCODE='55000'; END IF;
    PERFORM pol.require_read_committed();
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pol.take_authority_barrier(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('demo.seed:'||p_tenant::text, 0));
    -- a second run: whole, or refused; nothing is written either way
    IF EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.setup_key=c_key) THEN
        IF (SELECT count(*) FROM ops.command_receipt x WHERE x.tenant_id=p_tenant AND x.contract_version='demo-seed.synthetic.r1') <> c_receipts
           OR (SELECT count(*) FROM org.site x JOIN org.business y ON y.tenant_id=x.tenant_id AND y.id=x.business_id WHERE x.tenant_id=p_tenant AND y.setup_key=c_key) <> 2
           OR EXISTS (SELECT FROM iam.authority_grant g JOIN iam.membership m ON m.tenant_id=g.tenant_id AND m.id=g.membership_id
                       WHERE g.tenant_id=p_tenant AND m.principal_id=p_principal AND g.revoked_at IS NULL) THEN
            RAISE EXCEPTION 'HELD: DEMO_SEED_DRIFT: the demo bakery exists but is not whole; nothing written' USING ERRCODE='55000'; END IF;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN 'already seeded, whole; nothing written';
    END IF;
    root := mdm._tenant_root(p_tenant);
    SELECT v.id INTO prof FROM pro.profile_version v WHERE v.state='READY' ORDER BY (v.profile_key='synthetic-basic-shop') DESC, v.created_at, v.id LIMIT 1;
    IF root IS NULL OR prof IS NULL THEN RAISE EXCEPTION 'HELD: DEMO_SEED_WORKSPACE_INCOMPLETE: no current root scope or no READY profile; nothing written' USING ERRCODE='55000'; END IF;
    at := clock_timestamp();
    INSERT INTO iam.membership (id,tenant_id,version,created_at,updated_at,principal_id,scope_id,valid_from,valid_to,state)
      VALUES (mem,p_tenant,1,at,at,p_principal,root,at,at+interval '1 minute','ACTIVE');

    -- the legal entity and its ENTITY scope (as 050 ProvisionLegalEntity). It and the business start with the unit's statement (st), not at the
    -- clock: the scope readers (050 current_business_scope, 051 scope_chain) judge by statement_timestamp(), and the whole batch is one statement
    ent := gen_random_uuid(); escope := gen_random_uuid(); nm := normalize('ডেমো বেকারি লিমিটেড (কাল্পনিক)', NFC);
    SELECT * INTO c FROM api._demo_seed_open(p_tenant,p_principal,mem,'ProvisionLegalEntity',root,c_key,
        jsonb_build_object('legal_name',nm,'base_currency','BDT','jurisdiction_key','BD','setup_key',c_key));
    PERFORM api._demo_seed_close(p_tenant,p_principal,'ProvisionLegalEntity',root,c_key,c,'org.legal_entity',ent,jsonb_build_object('entity_id',ent::text,'entity_scope_id',escope::text));
    at := clock_timestamp();
    INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (ent,p_tenant,1,at,at,nm,NULL,'BDT','ACTIVE',c_key,'BD',st);
    INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,location_id,valid_from,valid_to)
      VALUES (escope,p_tenant,'ENTITY',ent,NULL,NULL,NULL,st,NULL);

    -- the business (050 _provision_business), two sites (057 _create_native_site) and a store in each (050 _create_location)
    nm := normalize('ডেমো বেকারি', NFC);
    SELECT * INTO c FROM api._demo_seed_open(p_tenant,p_principal,mem,'ProvisionBusiness',root,c_key,
        jsonb_build_object('entity_id',ent,'business_name',nm,'profile_version_id',prof,'locale','BN','timezone','Asia/Dhaka','setup_key',c_key));
    SELECT * INTO b FROM api._provision_business(p_tenant,ent,nm,prof,'BN','Asia/Dhaka',c_key,st,p_principal,c.decision_id,c.occurrence_id);
    biz := b.business_id; bscope := b.business_scope_id;
    PERFORM api._demo_seed_close(p_tenant,p_principal,'ProvisionBusiness',root,c_key,c,'org.business',biz,jsonb_build_object('business_id',biz::text,'association_id',b.association_id::text,
        'business_scope_id',bscope::text,'locale_policy_id',b.locale_policy_id::text,'state','PROVISIONED'));
    FOR r IN SELECT * FROM (VALUES ('DEMO-1','ডেমো শাখা ১'),('DEMO-2','ডেমো শাখা ২')) v(code,name) LOOP
        nm := normalize(r.name, NFC); k := c_key||'/site/'||r.code;
        h := api._payload_hash(jsonb_build_object('action','CreateSite','business_id',biz,'site_name',nm,'site_kind','SHOP','site_code',r.code));
        SELECT * INTO s FROM api._create_native_site(p_tenant,biz,r.code,nm,'SHOP',clock_timestamp(),p_principal,
            api._demo_seed_decision(p_tenant,p_principal,mem,'CreateSite',root),k,h);
        SELECT * INTO c FROM api._demo_seed_open(p_tenant,p_principal,mem,'ConfigureLocation',root,k||'/store',
            jsonb_build_object('site_id',s.site_id,'location_code','STORE-'||r.code,'location_kind','STORE'));
        SELECT * INTO s FROM api._create_location(p_tenant,s.site_id,NULL,'STORE-'||r.code,'STORE',NULL,clock_timestamp(),p_principal,c.decision_id,c.occurrence_id);
        PERFORM api._demo_seed_close(p_tenant,p_principal,'ConfigureLocation',root,k||'/store',c,'org.location',s.location_id,
            jsonb_build_object('location_id',s.location_id::text,'location_scope_id',s.location_scope_id::text,'state','ACTIVE'));
    END LOOP;

    -- units (061): a unit code is one per workspace, so one that is already there is used, if it measures the same thing
    FOR r IN SELECT * FROM (VALUES ('kg','MASS',3),('pc','COUNT',0)) v(code,dimension,digits) LOOP
        SELECT u.id INTO rid FROM mdm.unit u WHERE u.tenant_id=p_tenant AND u.unit_code=r.code AND u.dimension=r.dimension;
        units := units || jsonb_build_object(r.code, coalesce(rid, api._publish_synthetic_unit(p_tenant,r.code,r.dimension,r.digits)));
        PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    END LOOP;

    -- the fiscal year (July to June) that contains today, and the accounts (084)
    today := (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
    today := make_date(extract(year FROM today)::integer - CASE WHEN extract(month FROM today) < 7 THEN 1 ELSE 0 END, 7, 1);
    rid := api._publish_synthetic_fiscal_period(p_tenant,ent,today,(today + interval '1 year' - interval '1 day')::date);
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT * INTO c FROM api._demo_seed_open(p_tenant,p_principal,mem,'DefineFiscalPeriod',escope,c_key||'/year',
        jsonb_build_object('entity_id',ent,'starts_on',today,'ends_on',(today + interval '1 year' - interval '1 day')::date));
    PERFORM api._demo_seed_close(p_tenant,p_principal,'DefineFiscalPeriod',escope,c_key||'/year',c,'fin.fiscal_period',rid,
        c_note || jsonb_build_object('fiscal_period_id',rid));
    FOR r IN SELECT * FROM (VALUES ('1100','ASSET',NULL),('1200','ASSET',NULL),('1300','ASSET','INVENTORY'),('1400','ASSET','SUPPLIER_ADVANCE'),
        ('2100','LIABILITY','GOODS_RECEIVED_NOT_INVOICED'),('2200','LIABILITY','SUPPLIER_PAYABLE'),('3100','EQUITY','OPENING_EQUITY'),
        ('5100','EXPENSE','COST_OF_GOODS'),('5200','EXPENSE','STOCK_WASTE'),('5300','EXPENSE','STOCK_COUNT_DIFFERENCE'),('5400','EXPENSE','CASH_OVER_SHORT')) v(code,kind,role) LOOP
        accounts := accounts || jsonb_build_object(r.code, api._publish_synthetic_account(p_tenant,ent,r.code,r.kind,NULL));
        CONTINUE WHEN r.role IS NULL;                     -- 1100 cash, 1200 bank (RegisterBankAccount takes one without a role)
        -- which account the engines post to (124 SetAccountRole, the entity's first revision)
        rid := gen_random_uuid();
        SELECT * INTO c FROM api._demo_seed_open(p_tenant,p_principal,mem,'SetAccountRole',escope,c_key||'/role/'||r.role,
            jsonb_build_object('entity_id',ent,'role_key',r.role,'account_id',accounts->>r.code,'expected_revision',0));
        PERFORM api._demo_seed_close(p_tenant,p_principal,'SetAccountRole',escope,c_key||'/role/'||r.role,c,'fin.account_role_assignment',rid,jsonb_build_object('assignment_id',rid,'revision',1));
        at := clock_timestamp();
        INSERT INTO fin.account_role_assignment (id,tenant_id,version,created_at,updated_at,entity_id,business_id,role_key,account_id,revision,effective_from,
            predecessor_id,command_receipt_id,synthetic_marker_id)
          VALUES (rid,p_tenant,1,at,at,ent,NULL,r.role,(accounts->>r.code)::uuid,1,at,NULL,c.receipt_id,mk);
    END LOOP;

    -- one record for the chart, as for the fiscal year: a person's own chart needs a review, this one says that nobody gave one
    SELECT * INTO c FROM api._demo_seed_open(p_tenant,p_principal,mem,'PublishChartOfAccounts',escope,c_key||'/chart',jsonb_build_object('entity_id',ent,'accounts',accounts));
    PERFORM api._demo_seed_close(p_tenant,p_principal,'PublishChartOfAccounts',escope,c_key||'/chart',c,'org.legal_entity',ent,
        c_note || jsonb_build_object('account_ids',accounts));

    -- ten items (062 RegisterItem) with what the bakery does with each (115/118 SetBusinessItemProfile)
    FOR r IN SELECT * FROM (VALUES
        ('flour','ডেমো ময়দা','kg','RAW_MATERIAL'),('sugar','ডেমো চিনি','kg','RAW_MATERIAL'),('butter','ডেমো মাখন','kg','RAW_MATERIAL'),
        ('yeast','ডেমো ইস্ট','kg','RAW_MATERIAL'),('egg','ডেমো ডিম','pc','RAW_MATERIAL'),('cake-box','ডেমো কেকের বাক্স','pc','PACKAGING'),
        ('bread-bag','ডেমো পাউরুটির প্যাকেট','pc','PACKAGING'),('bread','ডেমো পাউরুটি','pc','SELLABLE'),('cake','ডেমো কেক','pc','SELLABLE'),
        ('biscuit','ডেমো বিস্কুট','kg','SELLABLE')) v(code,name,unit,role) LOOP
        itm := gen_random_uuid(); nm := normalize(r.name, NFC);
        SELECT * INTO c FROM api._demo_seed_open(p_tenant,p_principal,mem,'RegisterItem',root,c_key||'/item/'||r.code,
            jsonb_build_object('item_name',nm,'item_kind','GOODS','base_uom_id',units->>r.unit));
        PERFORM api._demo_seed_close(p_tenant,p_principal,'RegisterItem',root,c_key||'/item/'||r.code,c,'mdm.item',itm,jsonb_build_object('item_id',itm,'variant_id',NULL,'tracking_state','UNKNOWN'));
        at := clock_timestamp();
        INSERT INTO mdm.item (id,tenant_id,version,created_at,updated_at,item_code,name,kind,base_uom_id,state,command_receipt_id)
          VALUES (itm,p_tenant,1,at,at,'I-'||replace(itm::text,'-',''),nm,'GOODS',(units->>r.unit)::uuid,'ACTIVE',c.receipt_id);
        q := jsonb_build_object('business_id',biz,'item_id',itm,'expected_revision',0,'roles',jsonb_build_array(r.role),'can_buy',r.role<>'SELLABLE',
            'can_sell',r.role='SELLABLE','can_stock',true,'accounting_class','INVENTORY','tracking_mode','BULK','valuation_method','MOVING_AVERAGE',
            'negative_stock_allowed',false,'stock_uom_id',units->>r.unit);
        rid := gen_random_uuid();
        SELECT * INTO c FROM api._demo_seed_open(p_tenant,p_principal,mem,'SetBusinessItemProfile',bscope,c_key||'/profile/'||r.code,q);
        PERFORM api._demo_seed_close(p_tenant,p_principal,'SetBusinessItemProfile',bscope,c_key||'/profile/'||r.code,c,'mdm.business_item_profile',rid,
            jsonb_build_object('profile_id',rid,'revision',1,'state','ACTIVE'));
        at := clock_timestamp();
        INSERT INTO mdm.business_item_profile (id,tenant_id,version,created_at,updated_at,business_id,item_id,variant_id,revision,effective_from,state,roles,can_buy,can_sell,
            can_stock,can_manufacture,can_rent,can_maintain,accounting_class,tracking_mode,expiry_required,valuation_method,negative_stock_allowed,stock_uom_id,
            purchase_uom_id,sales_uom_id,account_override_id,predecessor_id,command_receipt_id,synthetic_marker_id,stock_cost_per_site)
          VALUES (rid,p_tenant,1,at,at,biz,itm,NULL,1,at,'ACTIVE',ARRAY[r.role],r.role<>'SELLABLE',r.role='SELLABLE',true,false,false,false,'INVENTORY','BULK',false,
            'MOVING_AVERAGE',false,(units->>r.unit)::uuid,(units->>r.unit)::uuid,(units->>r.unit)::uuid,NULL,NULL,c.receipt_id,mk,true);
    END LOOP;

    -- one supplier (060 RegisterParty)
    sup := gen_random_uuid(); rid := gen_random_uuid(); nm := normalize('ডেমো সরবরাহকারী ট্রেডার্স (কাল্পনিক)', NFC);
    SELECT * INTO c FROM api._demo_seed_open(p_tenant,p_principal,mem,'RegisterParty',root,c_key||'/supplier',
        jsonb_build_object('party_name',nm,'party_kind','ORGANIZATION','roles',jsonb_build_array(jsonb_build_object('scope_id',root,'role_key','supplier'))));
    PERFORM api._demo_seed_close(p_tenant,p_principal,'RegisterParty',root,c_key||'/supplier',c,'mdm.party',sup,jsonb_build_object('party_id',sup,'role_ids',jsonb_build_array(rid)));
    at := clock_timestamp();
    INSERT INTO mdm.party (id,tenant_id,version,created_at,updated_at,party_code,name,party_kind,state,command_receipt_id)
      VALUES (sup,p_tenant,1,at,at,'P-'||replace(sup::text,'-',''),nm,'ORGANIZATION','ACTIVE',c.receipt_id);
    INSERT INTO mdm.party_role (id,tenant_id,version,created_at,updated_at,party_id,scope_id,role_key,valid_from,valid_to,command_receipt_id)
      VALUES (rid,p_tenant,1,at,at,sup,root,'supplier',at,NULL,c.receipt_id);

    -- the seed principal's authority ends here, inside this transaction
    at := clock_timestamp();
    UPDATE iam.authority_grant g SET revoked_at=at, version=g.version+1, updated_at=at WHERE g.tenant_id=p_tenant AND g.membership_id=mem AND g.revoked_at IS NULL;
    IF EXISTS (SELECT FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.membership_id=mem AND g.revoked_at IS NULL)
       OR (SELECT count(*) FROM ops.command_receipt x WHERE x.tenant_id=p_tenant AND x.contract_version='demo-seed.synthetic.r1') <> c_receipts THEN
        RAISE EXCEPTION 'HELD: DEMO_SEED_POSTCHECK: a grant is still live or a receipt is missing; nothing written' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN 'one bakery, two sites, ten items, one supplier written';
END $$;

DO $own$ DECLARE f regprocedure; BEGIN
    FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_demo_seed_decision','_demo_seed_open','_demo_seed_close','_demo_seed_bakery') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;

DO $seed$
DECLARE c_subject constant text := 'synthetic-seed/demo-bakery'; t uuid; n integer; pr uuid; at timestamptz := clock_timestamp(); said text;
BEGIN
    IF foundation.live_synthetic_marker() IS NULL THEN RAISE NOTICE 'demo seed: no live synthetic marker; nothing written'; RETURN; END IF;
    SELECT count(*), min(x.id::text)::uuid INTO n, t FROM sas.tenant x WHERE x.setup_key='demo-preview-owner' AND x.state='ACTIVE';
    IF n = 0 THEN RAISE NOTICE 'demo seed: no demo workspace; nothing written'; RETURN; END IF;
    IF n > 1 THEN RAISE EXCEPTION 'HELD: DEMO_SEED_WORKSPACE_AMBIGUOUS: more than one demo workspace; nothing written' USING ERRCODE='55000'; END IF;
    SELECT p.id INTO pr FROM iam.principal p WHERE p.auth_subject=c_subject;
    IF pr IS NULL THEN
        pr := gen_random_uuid();
        INSERT INTO iam.principal (id,version,created_at,updated_at,auth_subject,state) VALUES (pr,1,at,at,c_subject,'ACTIVE');
    END IF;
    said := api._demo_seed_bakery(t, pr);
    RAISE NOTICE 'demo seed: %', said;
END $seed$;

DROP FUNCTION api._demo_seed_bakery(uuid,uuid);
DROP FUNCTION api._demo_seed_close(uuid,uuid,text,uuid,text,record,text,uuid,jsonb);
DROP FUNCTION api._demo_seed_open(uuid,uuid,uuid,text,uuid,text,jsonb);
DROP FUNCTION api._demo_seed_decision(uuid,uuid,uuid,text,uuid);
