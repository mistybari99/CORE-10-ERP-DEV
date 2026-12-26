-- THE DEMO WORKSPACE, WHO MAY TAKE A COST BACK AND WHO MAY SELL (C10-INTEGRATOR, lane L0; Center K-197 (2), K-192 (2)(a), K-198 (6), K-191 (6);
-- the Owner's standing yes for rights inside the option "demo members": DEMO-RIGHTS-STANDING, E-140, E-141). Only the DEV demo workspace (sas.tenant.setup_key
-- 'demo-preview-owner'); only under the live synthetic marker.
--
--   1. FOUR RIGHTS more for the Owner in the option, because the Owner cannot give a right to their own account and nobody else there has them:
--      ReverseOperatingExpense (a wrong running cost taken back), CorrectLotExpiry (C-319), WithdrawPurchaseSlip (C-320) and PublishRecipeBOM (C-211).
--      A cost, a lot's date and a recipe still need another person's yes; a slip withdrawn moves no goods and no money and needs none, only a reason.
--      The Owner still holds no approval action.
--   2. TWO RIGHTS of the Owner that come with their commands: ReclassifyOperatingExpense (C-326, a cost moved to the right account, with another person's
--      yes) and SetAccountName (C-325, a name for an account). While a command is not in the registry the option leaves its right out and works as before;
--      the first ON after it is there gives it. The switch need not be replaced again for them: the train that brings the command runs ON.
--   3. FIFTEEN RIGHTS that the clerk MAY hold: those of the counter sale and of its drawer, cash handed over included (#490), and SwitchContext, through which a
--      page finds the shop its person works in (without it no counter opens). This gives the clerk nothing; the Owner gives each one on screen, and may take
--      it back there. Until now the option refused to go ON as soon as the clerk held one of them (DEMO_MEMBERS_BOTH_SIDES), and a release that runs ON
--      again would have stopped. Any other extra right still stops it, by the same name.
--
-- The registrar and the checker MAY hold the same fifteen, when the Owner gives them on screen: on Protected DEV the Owner gave the checker AcceptReturn on
-- 26 December, and the option would have stopped this release for it. The option itself still gives these two nothing.
--
-- The clerk still never approves, and the approver still only reviews and may hold none of these. Everything else
-- in api._switch_demo_members is the body of 173 word for word; its hash is checked first.
--
-- Both directions. OFF revokes the Owner's new rights with the other rights of the option, by the same receipt; ON gives them back. A right that the Owner
-- gave the clerk is a person's decision: neither ON nor OFF touches it. Where a person switched the option OFF it stays OFF here, and the next ON gives all.
-- Where this writes no row (a NOTICE): no live synthetic marker, no demo workspace, an option that was never set up. So a clean database, CI and a
-- production-shaped database get only the replaced function. Run again it finds its rights and writes nothing.
-- Tests: tests/b04-eng-demo-members.test.mjs.

DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid=to_regprocedure('api._switch_demo_members(uuid,boolean,uuid,boolean,text,character,text,uuid[])'))
         IS DISTINCT FROM '4c4eb0c8e48d5d8d831e348e272f465c41251747493e89af9d4151e50fdf5d19' THEN
        RAISE EXCEPTION '201: the demo members switch is not the one of 173' USING ERRCODE='55000'; END IF;
    IF (SELECT count(*) FROM iam.grantable_action g WHERE g.action_key IN ('ReverseOperatingExpense','CorrectLotExpiry','WithdrawPurchaseSlip','PublishRecipeBOM','CommitOrder','RecordCashTender','ManageCashShift','RecordCashHandover','RegisterCashCountEvidence',
          'SetSalesSettings','PreparePriceList','ApprovePrice','RegisterParty','AllocateOpenItem','CancelOrder','AcceptReturn','RecordVerifiedRefund','RegisterSaleReturnEvidence','SwitchContext'))<>19 THEN
        RAISE EXCEPTION '201 requires the running cost taken back (172), the counter sale (175 to 193), the lot date, the slip and the recipe (194 to 196)' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the switch: the body of 173, four rights, two that come with their commands, and fifteen that may be held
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
        'RegisterExpenseEvidence','RecordOperatingExpense',                                               -- 173: a running cost and its voucher
        'ReverseOperatingExpense',                                                                        -- K-197: take a wrong running cost back
        'CorrectLotExpiry','WithdrawPurchaseSlip','PublishRecipeBOM'];                                    -- C-319, C-320, C-211 (194 to 196)
    -- the Owner's too, each from the first ON after its command is in the registry (K-198 (6) C-326, K-191 (6) C-325)
    c_owner_later constant text[] := ARRAY['ReclassifyOperatingExpense','SetAccountName'];
    c_approver constant text[] := ARRAY['ReviewAction','TransitionRequest'];
    c_clerk constant text[] := ARRAY['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1'];
    -- not given here: the Owner may give these on screen, the three of the valuation method to the clerk only (K-160 (3)), those of the counter sale to the
    -- clerk, the registrar and the checker; the approver may hold none of them
    c_clerk_may constant text[] := ARRAY['RegisterRuleDefinitionEvidence','RegisterRuleDefinition','RecordEvidence'];
    c_sells constant text[] := ARRAY['CommitOrder','RecordCashTender','ManageCashShift','RecordCashHandover','RegisterCashCountEvidence','SetSalesSettings','PreparePriceList','ApprovePrice',   -- K-192 (2)(a): the counter
        'RegisterParty','AllocateOpenItem','CancelOrder','AcceptReturn','RecordVerifiedRefund','RegisterSaleReturnEvidence','SwitchContext'];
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
        FOR who IN SELECT * FROM (VALUES (1,'owner',t.bootstrap_principal_id,
                                         c_owner||ARRAY(SELECT k FROM unnest(c_owner_later) k WHERE EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key=k))),(2,'approver',p_people[1],c_approver),(3,'clerk',p_people[2],c_clerk),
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
                         AND CASE WHEN who.o=1 THEN g.action_key=ANY(c_approver) ELSE NOT g.action_key=ANY(who.actions||CASE WHEN who.o=3 THEN c_clerk_may||c_sells WHEN who.o>3 THEN c_sells ELSE '{}' END) END) THEN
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
           api._payload_hash(jsonb_build_object('action','SetDemoMembers','tenant_id',t.id,'request',jsonb_build_object('state','ON','reason','K-192, K-197'))), 'K-192, K-197', NULL);
    RAISE NOTICE 'demo rights: ON, % grants written', jsonb_array_length(r->'grant_ids');
END $on$;
