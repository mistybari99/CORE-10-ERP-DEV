-- DEMO MEMBERS (C10-INTEGRATOR, lane L0; Owner's yes 2026-12-24 and 2026-12-25, Center E-131, E-133, E-135, E-136, H-21.33 (8) A,
-- H-21.34, K-158 (3), K-166 (7), K-178): one option of the DEV demo
-- workspace. ON: the Owner may carry out the B04 commands of slice 1, one synthetic approver may review, one synthetic store clerk may only stage
-- an opening; and two more synthetic people may register and review a capability, which the stock valuation method needs (K-159 (1), 053). Those two
-- are members of the workspace without any right, so that they can open the page of the method (K-178). OFF: exactly those grants are revoked and
-- those two memberships end; nothing is deleted. ON is the default there; no other workspace can have it.
-- PROVISIONAL number 154: the final number is given when the train is composed. It comes after the demo seed, because a grant holds only at its
-- exact scope (051: nothing is inherited) and the seed makes the legal entity, the business and the sites.
--
-- Three parts:
--   1. api._switch_demo_members (private): the one place that writes. It works only in the workspace of deploy/supabase/preview/bootstrap-owner.sql
--      (sas.tenant.setup_key 'demo-preview-owner'); ON also needs the live synthetic marker. The people and the action lists are fixed here: no
--      caller can name another person, action or scope.
--   2. api.set_demo_members (SetDemoMembers): the Owner switches the option, with a reason. {"state":"ON"|"OFF","reason":text}.
--   3. the first ON, by the batch that carries this file, with the PLATFORM PART: one synthetic platform root, one release record of the demo
--      workspace, and two platform grants: RegisterCapability for the registrar, ReviewCapabilityRegistration for the checker.
--
-- Both directions. OFF -> ON: gives what is missing at every current TENANT, ENTITY, BUSINESS and SITE scope, so ON once more also covers a site
-- made later. ON -> OFF: revokes every live grant this option gave, with everything delegated from it. A grant a person gave stays as it is.
-- Posted openings, journals, orders and reviews are history and are not touched. Work that is still open waits: its next step asks for authority
-- again and is refused until the option is ON. Approver and clerk stay members, without authority. The memberships the option made for registrar and
-- checker end (valid_to); ON makes new ones. A membership a person gave them stays as it is.
--
-- The platform part follows the option in one direction only on screen. OFF revokes both platform grants at once. ON on screen gives the members
-- back and says platform_access OFF: 039 lets only the deployment write a platform grant, and a workspace's switch must never make one. A later run
-- of part 3 by a release gives them back while the option is ON. The root and the release record are history and stay; without a grant they open
-- nothing. A registered capability and a registered method stay registered.
--
-- Never an option (H-20.3): the five never overlap. The Owner gets no approval action, the approver only reviews, the clerk only stages, registrar
-- and checker hold nothing in the workspace; every command keeps its own check that another person approved it. A grant for an action that is still HELD opens nothing (051 ACTION_NOT_REGISTERED).
-- Refused, with nothing written: a DENY or a revocation by a person, an ended membership, a person who holds the other side.
--
-- Disclosed for the review:
--   * 051 api.grant_authority refuses a grant to oneself. Here the Owner's own ON gives the Owner the fixed list above back. It cannot be widened,
--     only the demo workspace has it, and it holds no approval action. SetDemoMembers itself is given once by the batch, outside the option, so
--     that OFF does not lock the option.
--   * The first ON is written by a synthetic principal of its own ('synthetic-seed/demo-members', which no provider can sign in as: provider
--     subjects are UUIDs), because no person acted. Approver and clerk are existing synthetic sign-ins of Protected DEV on a reserved domain; no
--     sign-in, password or key is made here.
--   * A platform grant is not bound to one workspace: 044 reads only grants of kind PLATFORM. What keeps these two in the demo: they hang on a root
--     that 039 classes as synthetic, so they are dead without this database's live marker; they carry these two capabilities and nothing else; 053
--     registers only SYNTHETIC capabilities; they end by themselves after 90 days. Registrar and checker are two more synthetic sign-ins on the
--     reserved domain, not the Owner, the approver or the clerk, and hold no right in the demo workspace; ON is refused while one of them does. Root and witness are principals that no
--     provider can sign in as. If any other platform root is there, nothing is written.
--   * c10_definer may now set these two grants, and no others, from ACTIVE to REVOKED (one column, one policy). It still can write no grant. It may
--     also put an end date on an open membership in the demo workspace, only of a person with a platform grant under the demo root (one policy).
--   * The release record names the commit this file was built on; its two hashes are taken from the ledger and from the selected capability schemas
--     of this database, so anybody can work them out again. It claims no test: the proof is a person's RecordEvidence.
--   * The method route also asks one member for RegisterRuleDefinitionEvidence, RegisterRuleDefinition and RecordEvidence. They are NOT given here.
--   * The state of the option is its newest receipt (contract_version 'demo-members.synthetic.r1'), which lists the grants given or revoked.
--
-- Where the batch does nothing (a NOTICE, no grant): no live synthetic marker, no demo workspace, or one of the four sign-ins that is not there. So a clean
-- database, CI and a production-shaped database get only the two functions, the two policies and the two registry rows. If a person switched the option OFF, a
-- later run of part 3 leaves it OFF.
-- Tests: tests/b04-eng-demo-members.test.mjs.

DO $check$ BEGIN
    IF to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL OR to_regprocedure('iam._record_revision(uuid,uuid,text,uuid,timestamptz,character,uuid,uuid,timestamptz)') IS NULL
       OR to_regprocedure('sas.live_synthetic_marker()') IS NULL THEN
        RAISE EXCEPTION 'the demo members option requires 044, 048 and 051' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the switch
-- p_people (approver, clerk, registrar, checker) counts only for the first ON; afterwards the people are those of the first receipt. The result says whether anything
-- changed; without a change the batch (p_batch) writes nothing at all, a person's request still gets its receipt.
CREATE FUNCTION api._switch_demo_members(p_tenant uuid, p_on boolean, p_actor uuid, p_batch boolean, p_key text, p_hash char(64), p_reason text,
    p_people uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    c_version constant text := 'demo-members.synthetic.r1';
    c_owner constant text[] := ARRAY[
        'OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1','ApproveOpening',           -- opening
        'SetBusinessItemProfile','SetAccountRole','DefineFiscalPeriod','PublishChartOfAccounts',          -- set-up of the books
        'RecordPurchaseRequestSynthetic','AuthorizePurchase',                                             -- ask and order
        'RegisterGoodsReceiptEvidence','RecordReceiptEvidence','ReverseStockMovement',                    -- receive, and undo by link
        'MatchSupplierInvoice','RecordManualBankTender','AllocateOpenItem','ReverseTenderAllocation'];    -- bill and payment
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
REVOKE ALL ON FUNCTION api._switch_demo_members(uuid,boolean,uuid,boolean,text,character,text,uuid[]) FROM PUBLIC;
ALTER FUNCTION api._switch_demo_members(uuid,boolean,uuid,boolean,text,character,text,uuid[]) OWNER TO c10_definer;
-- the switch may end the platform grants of the demo root, and nothing else about any platform grant
GRANT UPDATE (state) ON sas.platform_authority_grant TO c10_definer;
GRANT EXECUTE ON FUNCTION sas.trust_lineage_ref(jsonb,text) TO c10_definer;   -- 039's guard on every such change calls it; it only reads the row it is given
CREATE POLICY c10_definer_end_demo ON sas.platform_authority_grant FOR UPDATE TO c10_definer
    USING (state='ACTIVE' AND EXISTS (SELECT FROM sas.platform_root_trust_record r WHERE r.id=root_trust_record_id AND r.policy_version_key='demo-members.synthetic.r1'))
    WITH CHECK (state='REVOKED');
-- and end the memberships it made for the two people who hold them
GRANT UPDATE (valid_to, version, updated_at) ON iam.membership TO c10_definer;
CREATE POLICY c10_definer_end_demo ON iam.membership FOR UPDATE TO c10_definer
    USING (valid_to IS NULL AND EXISTS (SELECT FROM sas.tenant t WHERE t.id=tenant_id AND t.setup_key='demo-preview-owner')
           AND EXISTS (SELECT FROM sas.platform_authority_grant g JOIN sas.platform_root_trust_record r ON r.id=g.root_trust_record_id
                        WHERE g.principal_id=membership.principal_id AND r.policy_version_key='demo-members.synthetic.r1'))
    WITH CHECK (valid_to<=clock_timestamp());

-- ---------------------------------------------------------------- 2. SetDemoMembers: the Owner's switch
CREATE FUNCTION api.set_demo_members(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (state text, revision bigint, changed boolean, grants integer, platform_access text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; h char(64); root uuid; w record; prior ops.command_receipt; r jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(p_tenant IS NOT NULL AND jsonb_typeof(q)='object' AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$', false) THEN
        RAISE EXCEPTION 'demo_members_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT coalesce(NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('state','reason')) AND jsonb_typeof(q->'state')='string' AND q->>'state' IN ('ON','OFF')
            AND jsonb_typeof(q->'reason')='string' AND btrim(q->>'reason')<>'' AND char_length(q->>'reason')<=400, false) THEN
        RAISE EXCEPTION 'demo_members_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT s.id INTO root FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.scope_kind='TENANT';
    IF root IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'SetDemoMembers');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('SetDemoMembers');
    h := api._payload_hash(jsonb_build_object('action','SetDemoMembers','tenant_id',p_tenant,'request',q));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'SetDemoMembers',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        r := prior.result_projection || jsonb_build_object('receipt_id',prior.id,'audit_seq',
               (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.occurrence_id=prior.occurrence_id AND a.action_key='SetDemoMembers'));
    ELSE
        r := api._switch_demo_members(p_tenant, q->>'state'='ON', w.actor_id, false, p_idempotency_key, h, q->>'reason', NULL);
    END IF;
    RETURN QUERY SELECT r->>'state', (r->>'revision')::bigint, (r->>'changed')::boolean, jsonb_array_length(r->'grant_ids'), r->>'platform_access', (r->>'receipt_id')::uuid, (r->>'audit_seq')::bigint, prior.id IS NOT NULL;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.set_demo_members(text,uuid,jsonb,text) FROM PUBLIC;
ALTER FUNCTION api.set_demo_members(text,uuid,jsonb,text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.set_demo_members(text,uuid,jsonb,text) TO c10_app_writer;

INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('SetDemoMembers','NONMONETARY','set_demo_members','154','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('SetDemoMembers','MANDATORY','{set_demo_members}','154','K-158 (3), H-21.34: the demo members option of the DEV demo workspace; OFF must always be possible');

-- ---------------------------------------------------------------- 3. the first ON
DO $on$
DECLARE n integer; t sas.tenant; root uuid; owner_m uuid; me uuid; who text; mail text; subject text; people uuid[] := '{}'; p uuid; at timestamptz; last text; r jsonb; root_id uuid; k text; staff uuid[] := '{}';
    c_key constant text := 'demo-members.synthetic.r1';
BEGIN
    IF foundation.live_synthetic_marker() IS NULL THEN RAISE NOTICE 'demo members: no live synthetic marker; nothing written'; RETURN; END IF;
    SELECT count(*) INTO n FROM sas.tenant x WHERE x.setup_key='demo-preview-owner';
    IF n = 0 THEN RAISE NOTICE 'demo members: no demo workspace; nothing written'; RETURN; END IF;
    IF n > 1 THEN RAISE EXCEPTION 'HELD: DEMO_MEMBERS_WORKSPACE_AMBIGUOUS: more than one demo workspace; nothing written' USING ERRCODE='55000'; END IF;
    IF to_regclass('auth.users') IS NULL THEN RAISE NOTICE 'demo members: no provider sign-ins; nothing written'; RETURN; END IF;
    SELECT * INTO t FROM sas.tenant x WHERE x.setup_key='demo-preview-owner';
    FOREACH mail IN ARRAY ARRAY['demo-reviewer-a@core10-demo.test','demo-staff@core10-demo.test','demo-supervisor@core10-demo.test','demo-reviewer-b@core10-demo.test'] LOOP
        who := (ARRAY['approver','store clerk','registrar','checker'])[cardinality(people)+1];
        SELECT count(*), min(u.id::text) INTO n, subject FROM auth.users u WHERE lower(u.email)=mail;
        IF n = 0 THEN RAISE NOTICE 'demo members: no synthetic % sign-in; nothing written', who; RETURN; END IF;
        -- read through to_jsonb, as bootstrap-owner.sql does: a provider schema without one of these columns reads it as null
        IF n > 1 OR EXISTS (SELECT FROM auth.users u CROSS JOIN LATERAL (SELECT to_jsonb(u) AS j) x WHERE u.id::text=subject
                             AND (coalesce((x.j->>'is_anonymous')::boolean,false) OR x.j->>'deleted_at' IS NOT NULL OR (x.j->>'banned_until')::timestamptz > now())) THEN
            RAISE EXCEPTION 'HELD: DEMO_MEMBERS_SIGN_IN: the synthetic % sign-in is not one usable sign-in; nothing written', who USING ERRCODE='55000'; END IF;
        SELECT x.id INTO p FROM iam.principal x WHERE x.auth_subject=subject;
        IF p IS NULL THEN RAISE EXCEPTION 'HELD: DEMO_MEMBERS_PRINCIPAL: the synthetic % has no principal; nothing written', who USING ERRCODE='55000'; END IF;
        people := people || p;
    END LOOP;
    PERFORM pol.take_authority_barrier(t.id);
    SELECT c.result_projection->>'state' INTO last FROM ops.command_receipt c WHERE c.tenant_id=t.id AND c.action_key='SetDemoMembers'
     ORDER BY (c.result_projection->>'revision')::bigint DESC LIMIT 1;
    IF last='OFF' THEN RAISE NOTICE 'demo members: a person switched the option OFF; left OFF'; RETURN; END IF;
    at := clock_timestamp();
    SELECT x.id INTO me FROM iam.principal x WHERE x.auth_subject='synthetic-seed/demo-members';
    IF me IS NULL THEN
        me := gen_random_uuid();
        INSERT INTO iam.principal (id,version,created_at,updated_at,auth_subject,state) VALUES (me,1,at,at,'synthetic-seed/demo-members','ACTIVE');
    END IF;
    -- the platform part: root, release record, two grants (E-135). Written here and nowhere else. The switch below judges all five people; if it
    -- refuses, none of this stays.
    IF EXISTS (SELECT FROM sas.platform_root_trust_record y WHERE y.policy_version_key<>c_key) THEN
        RAISE EXCEPTION 'HELD: DEMO_MEMBERS_OTHER_ROOT: another platform root is in this database; nothing written' USING ERRCODE='55000'; END IF;
    SELECT y.id INTO root_id FROM sas.platform_root_trust_record y WHERE y.policy_version_key=c_key;
    IF root_id IS NULL THEN
        root_id := gen_random_uuid();
        FOREACH k IN ARRAY ARRAY['synthetic-seed/demo-platform-root','synthetic-seed/demo-platform-witness'] LOOP
            p := gen_random_uuid(); staff := staff || p;
            INSERT INTO iam.principal (id,version,created_at,updated_at,auth_subject,state) VALUES (p,1,at,at,k,'ACTIVE');
        END LOOP;
        INSERT INTO sas.platform_root_trust_record (id,root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,policy_version_key,event_kind,effective_at,valid_until)
          VALUES (root_id,staff[1],encode(sha256(convert_to('C10-OWNER-MASTER E-135, E-136: synthetic platform root of the DEV demo workspace','UTF8')),'hex'),staff[2],
                  encode(sha256(convert_to('no ceremony: synthetic, K-166 (7)','UTF8')),'hex'),c_key,'ESTABLISH',at,NULL);
    END IF;
    IF NOT EXISTS (SELECT FROM sas.trust_isolation_class c WHERE c.record_id=root_id AND c.record_kind='ROOT' AND c.isolation_marker_id=foundation.live_synthetic_marker()) THEN
        RAISE EXCEPTION 'HELD: DEMO_MEMBERS_OTHER_ROOT: the demo root is not synthetic under the live marker; nothing written' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM aud.release_identity y WHERE y.tenant_id=t.id AND y.release_key=c_key) THEN
        INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
          SELECT gen_random_uuid(),t.id,1,at,at,c_key,
                 (SELECT encode(sha256(convert_to(coalesce(string_agg(y.sequence||':'||y.sha256,E'\n' ORDER BY y.sequence),''),'UTF8')),'hex') FROM foundation.migration y),
                 'd2b032dcb5309a7506fc47f636183387a6a805c2',
                 (SELECT encode(sha256(convert_to(string_agg(y.action_key||':'||y.handler_key||':'||y.schema_version,E'\n' ORDER BY y.action_key COLLATE "C"),'UTF8')),'hex') FROM pol.capability_handler_schema y),
                 'PROTECTED-DEV-DEMO';
    END IF;
    FOR n IN 1..2 LOOP
        k := (ARRAY['RegisterCapability','ReviewCapabilityRegistration'])[n];
        IF NOT EXISTS (SELECT FROM sas.platform_authority_grant g WHERE g.principal_id=people[2+n] AND g.capability_key=k AND g.state='ACTIVE' AND at<g.valid_to) THEN
            INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
              VALUES (gen_random_uuid(),people[2+n],k,'PLATFORM',NULL,at,at+interval '90 days','ACTIVE',encode(sha256(convert_to('C10-OWNER-MASTER E-135, E-136: '||k,'UTF8')),'hex'),root_id);
        END IF;
    END LOOP;
    r := api._switch_demo_members(t.id, true, me, true, 'demo-members/batch/'||gen_random_uuid()::text,
           api._payload_hash(jsonb_build_object('action','SetDemoMembers','tenant_id',t.id,'request',jsonb_build_object('state','ON','reason','DEV-BOOTSTRAP-R2'))), 'DEV-BOOTSTRAP-R2', people);
    -- the switch itself, once, outside the option: OFF never takes it away
    SELECT s.id INTO root FROM iam.scope_registry s WHERE s.tenant_id=t.id AND s.scope_kind='TENANT';
    SELECT m.id INTO owner_m FROM iam.membership m WHERE m.tenant_id=t.id AND m.principal_id=t.bootstrap_principal_id AND m.scope_id=root AND m.state='ACTIVE';
    IF NOT EXISTS (SELECT FROM iam.authority_grant g WHERE g.tenant_id=t.id AND g.membership_id=owner_m AND g.action_key='SetDemoMembers') THEN
        INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
          VALUES (gen_random_uuid(),t.id,1,at,at,owner_m,'SetDemoMembers',root,NULL,NULL,at,NULL,NULL,'ALLOW');
    END IF;
    RAISE NOTICE 'demo members: ON, % grants written, platform access %', jsonb_array_length(r->'grant_ids'), r->>'platform_access';
END $on$;
