-- 124 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): account roles, K-149 (1).
-- Sources: Center K-149 (1) (ruled 2026-12-24 17:20Z under H-21.28), K-145 (5) SUPPLIER_ADVANCE, K-146 (4) CASH_OVER_SHORT, H-21.2(a), H-21.5,
-- D-03 (a business choice is a setting that works both ways). First user: E4 #172; then E5, E6, W2, W3, W4.
--
-- What it is: every stock, purchase, payment and cash command posts to accounts that the person at the counter must not have to name. A legal
-- entity says once which account of its chart plays each ROLE, a business of the entity may say otherwise for itself, and an engine command
-- asks by role. Nothing is ever guessed: a role without an account is HELD.
--   * T fin.account_role_assignment: append-only revisions per (tenant, entity, business or none, role). business_id NULL is the entity's
--     default. A business row with account_id NULL means: from here on the entity's default again. FORCE RLS, producer guard, live synthetic
--     marker on every row (as fin.account).
--   * C-312 SetAccountRole (api.set_account_role; number and second person ruled in Center H-21.33 (3)): one revision for one role. Authority at the
--     ENTITY scope, for a business's own row too: the chart of accounts is the entity's. K-1 NONMONETARY SUPPORTED at birth (as 105, 106 and 108),
--     K-5 MANDATORY.
--   * SECOND PERSON. Giving a role its first account needs none: nothing could be posted by that role before. A CHANGE needs one: a later revision, or
--     a business's own first row where the entity already has an account for the role. It goes through the 052 typed route, as C-168 (112):
--     RequestAction carries the request without review_id at the tenant's scope, other people review it, and the requester calls with review_id = the
--     final APPROVE; what is done is exactly what was reviewed. The receipt of such a revision names the request (request_ref).
--   * api._account_role_at(tenant, entity, business, role, at): the private resolver for the engine commands. The revision in force at the
--     business date, the business's own first, then the entity's; 55000 ACCOUNT_ROLE_UNASSIGNED or ACCOUNT_ROLE_ACCOUNT_NOT_ACTIVE otherwise.
--     It takes the entity's role lock in SHARE mode, so a change of roles and a posting never cross: call it BEFORE any item, pool or slot lock.
--
-- Rules of a revision:
--   * The nine roles of K-149, each with the kind of account it takes: INVENTORY and SUPPLIER_ADVANCE an ASSET; GOODS_RECEIVED_NOT_INVOICED and
--     SUPPLIER_PAYABLE a LIABILITY; OPENING_EQUITY an EQUITY; COST_OF_GOODS, STOCK_WASTE and STOCK_COUNT_DIFFERENCE an EXPENSE; CASH_OVER_SHORT
--     an EXPENSE or an INCOME (one account takes both the shortage and the excess).
--   * The account is an ACTIVE account of that entity, without a currency of its own or in the entity's base currency.
--   * A balance-sheet role has its accounts for itself: an account that served INVENTORY, SUPPLIER_ADVANCE, GOODS_RECEIVED_NOT_INVOICED,
--     SUPPLIER_PAYABLE or OPENING_EQUITY in any revision never serves another role of the entity: what the engine posts by role never mixes two
--     of these balances (H-20.3). An opening (119) names its accounts by code and is not judged by role here. The expense roles may share one.
--   * effective_from as in 115: at most 366 days ahead, later than the previous revision's; the entity's first revision may start up to 5 s before
--     the clock (until then nothing could be posted by that role); every later one, and every row of a business, starts at or after it: a posting
--     may already have taken the entity's account. Prospective only.
-- For the commands that use it (disclosed): a clearing entry (invoice against goods received, payment against payable) takes the account of the
-- line it clears, never the role again: the role may have moved to another account in between. A change of the INVENTORY account while a pool
-- holds units stays HELD by the stock engine (STOCK_ACCOUNT_CHANGE_HELD, 116).
-- K-3: replaces no function; creates the two above and the guard. Renumbering: the file name and the two '124' in the registry rows at the end.
-- Tests: tests/b04-eng-roles-postgres.mjs (receipt key b04_ar_postgres).

DO $check$ BEGIN
    IF to_regclass('fin.account') IS NULL OR to_regclass('org.business_entity') IS NULL OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL
       OR to_regprocedure('api._adopt_request(text,uuid,uuid,text,bigint,text,text,uuid[],jsonb,text)') IS NULL
       OR to_regprocedure('sas.live_synthetic_marker()') IS NULL OR to_regprocedure('sas.resource_admission(text)') IS NULL
       OR to_regprocedure('api._instant(timestamptz)') IS NULL OR to_regprocedure('iam.reject_identity_retarget()') IS NULL THEN
        RAISE EXCEPTION '124 requires 038, 050, 051, 052, 054, 061, 062 and 084' USING ERRCODE='55000'; END IF;
    IF to_regclass('fin.account_role_assignment') IS NOT NULL OR EXISTS (SELECT FROM pg_proc WHERE pronamespace='api'::regnamespace AND proname IN ('set_account_role','_account_role_at')) THEN
        RAISE EXCEPTION '124 expects none of its objects before it' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. table
CREATE TABLE fin.account_role_assignment (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    entity_id uuid NOT NULL,
    business_id uuid,                                                       -- NULL: the entity's default
    role_key text NOT NULL CONSTRAINT ara_role_known CHECK (role_key IN ('INVENTORY','GOODS_RECEIVED_NOT_INVOICED','COST_OF_GOODS','STOCK_WASTE',
        'STOCK_COUNT_DIFFERENCE','OPENING_EQUITY','SUPPLIER_PAYABLE','SUPPLIER_ADVANCE','CASH_OVER_SHORT')),
    account_id uuid,                                                        -- NULL on a business row: the entity's default again
    revision bigint NOT NULL CHECK (revision >= 1),
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    predecessor_id uuid,
    command_receipt_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    CONSTRAINT ara_entity_default_has_account CHECK (account_id IS NOT NULL OR business_id IS NOT NULL),
    CONSTRAINT ara_revision_chain CHECK ((revision = 1) = (predecessor_id IS NULL)),
    CONSTRAINT ara_first_has_account CHECK (revision > 1 OR account_id IS NOT NULL),
    UNIQUE (tenant_id, id),
    CONSTRAINT ara_one_revision UNIQUE NULLS NOT DISTINCT (tenant_id, entity_id, business_id, role_key, revision),
    CONSTRAINT ara_one_start UNIQUE NULLS NOT DISTINCT (tenant_id, entity_id, business_id, role_key, effective_from),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, predecessor_id) REFERENCES fin.account_role_assignment(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ara_business ON fin.account_role_assignment(tenant_id, business_id) WHERE business_id IS NOT NULL;
CREATE INDEX ara_account ON fin.account_role_assignment(tenant_id, account_id) WHERE account_id IS NOT NULL;
CREATE INDEX ara_predecessor ON fin.account_role_assignment(tenant_id, predecessor_id) WHERE predecessor_id IS NOT NULL;
CREATE INDEX ara_marker ON fin.account_role_assignment(synthetic_marker_id);

-- ---------------------------------------------------------------- 2. producer guard, history, RLS, privileges
CREATE FUNCTION fin.guard_account_role_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_ROLE_PRODUCER_ONLY: fin.account_role_assignment is produced only by api.set_account_role (SetAccountRole); re-entry another producer only with its own K-1 row, K-3 owner and independent review'
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_account_role_producer BEFORE INSERT ON fin.account_role_assignment
    FOR EACH ROW EXECUTE FUNCTION fin.guard_account_role_insert();
CREATE TRIGGER preserve_account_role_history BEFORE UPDATE OR DELETE OR TRUNCATE ON fin.account_role_assignment
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE fin.account_role_assignment ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON fin.account_role_assignment FROM PUBLIC;
GRANT SELECT, INSERT ON fin.account_role_assignment TO c10_definer;
CREATE POLICY c10_definer_select ON fin.account_role_assignment FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_insert ON fin.account_role_assignment FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
REVOKE ALL ON FUNCTION fin.guard_account_role_insert() FROM PUBLIC;

-- ---------------------------------------------------------------- 3. resolver (internal, for the engine commands)
CREATE FUNCTION api._account_role_at(p_tenant uuid, p_entity uuid, p_business uuid, p_role text, p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE acct uuid;
BEGIN
    IF p_tenant IS NULL OR p_entity IS NULL OR p_role IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN
        RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('fin.account_role:'||p_tenant::text||':'||p_entity::text, 0));
    -- the business's own revision in force; one that names no account points back to the entity's default
    IF p_business IS NOT NULL THEN
        SELECT x.account_id INTO acct FROM fin.account_role_assignment x
         WHERE x.tenant_id = p_tenant AND x.entity_id = p_entity AND x.business_id = p_business AND x.role_key = p_role AND x.effective_from <= p_at
         ORDER BY x.revision DESC LIMIT 1;
    END IF;
    IF acct IS NULL THEN
        SELECT x.account_id INTO acct FROM fin.account_role_assignment x
         WHERE x.tenant_id = p_tenant AND x.entity_id = p_entity AND x.business_id IS NULL AND x.role_key = p_role AND x.effective_from <= p_at
         ORDER BY x.revision DESC LIMIT 1;
    END IF;
    IF acct IS NULL THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_ROLE_UNASSIGNED: % has no account at that date; re-entry SetAccountRole for the legal entity or the business', p_role
            USING ERRCODE='55000', DETAIL=p_role; END IF;
    IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = acct AND a.entity_id = p_entity AND a.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_ROLE_ACCOUNT_NOT_ACTIVE: the account of % is not active; re-entry SetAccountRole with an active account', p_role
            USING ERRCODE='55000', DETAIL=p_role; END IF;
    RETURN acct;
END $$;
REVOKE ALL ON FUNCTION api._account_role_at(uuid, uuid, uuid, text, timestamptz) FROM PUBLIC;
ALTER FUNCTION api._account_role_at(uuid, uuid, uuid, text, timestamptz) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._account_role_at(uuid, uuid, uuid, text, timestamptz) TO c10_definer;

-- ---------------------------------------------------------------- 4. SetAccountRole
-- Request: entity_id, role_key, account_id (null only for a business that goes back to the entity's default), expected_revision (0 for the
--   first), effective_from; optional business_id (absent or null = the entity's default), review_id (a change needs it).
-- Result: assignment_id, revision, command_receipt_id, audit_seq, replayed.
CREATE FUNCTION api.set_account_role(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (assignment_id uuid, revision bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        iso text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
        own text[] := ARRAY['INVENTORY','SUPPLIER_ADVANCE','GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE','OPENING_EQUITY'];
        q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; escope uuid; ent uuid; biz uuid; rk text; acct uuid;
        kinds text[]; acc record; ef timestamptz; at timestamptz; exp bigint; prev fin.account_role_assignment; mk uuid; s bigint; res jsonb;
        aid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); d pol.review_decision; r pol.action_request; rv uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND jsonb_typeof(q->'entity_id') = 'string' AND (q->>'entity_id') COLLATE "C" ~ uu;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    ent := (q->>'entity_id')::uuid;
    -- the entity's current ENTITY scope with a current chain; an unknown or foreign entity is refused as authority (no oracle)
    SELECT r.id INTO escope FROM iam.scope_registry r
     WHERE r.tenant_id=p_tenant AND r.scope_kind='ENTITY' AND r.entity_id=ent
       AND r.valid_from<=statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp()<r.valid_to)
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, r.id));
    IF escope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, escope, 'SetAccountRole');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('SetAccountRole');
    -- fields (23514); an absent and a null business_id are one request, account_id must be said, also when it is null
    ok := NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('entity_id','business_id','role_key','account_id','expected_revision','effective_from','review_id'))
          AND (NOT q ? 'business_id' OR jsonb_typeof(q->'business_id') = 'null' OR (jsonb_typeof(q->'business_id') = 'string' AND (q->>'business_id') COLLATE "C" ~ uu))
          AND (NOT q ? 'review_id' OR jsonb_typeof(q->'review_id') = 'null' OR (jsonb_typeof(q->'review_id') = 'string' AND (q->>'review_id') COLLATE "C" ~ uu))
          AND jsonb_typeof(q->'role_key') = 'string'
          AND q ? 'account_id' AND (jsonb_typeof(q->'account_id') = 'null' OR (jsonb_typeof(q->'account_id') = 'string' AND (q->>'account_id') COLLATE "C" ~ uu))
          AND jsonb_typeof(q->'expected_revision') = 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$'
          AND jsonb_typeof(q->'effective_from') = 'string' AND (q->>'effective_from') COLLATE "C" ~ iso;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    BEGIN ef := (q->>'effective_from')::timestamptz; EXCEPTION WHEN others THEN ef := NULL; END;
    IF ef IS NULL OR NOT isfinite(ef) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    biz := (q->>'business_id')::uuid; rk := q->>'role_key'; acct := (q->>'account_id')::uuid; exp := (q->>'expected_revision')::bigint;
    rv := (q->>'review_id')::uuid;
    kinds := CASE WHEN rk IN ('INVENTORY','SUPPLIER_ADVANCE') THEN ARRAY['ASSET'] WHEN rk IN ('GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE') THEN ARRAY['LIABILITY']
                  WHEN rk = 'OPENING_EQUITY' THEN ARRAY['EQUITY'] WHEN rk IN ('COST_OF_GOODS','STOCK_WASTE','STOCK_COUNT_DIFFERENCE') THEN ARRAY['EXPENSE']
                  WHEN rk = 'CASH_OVER_SHORT' THEN ARRAY['EXPENSE','INCOME'] END;
    IF kinds IS NULL THEN RAISE EXCEPTION 'account_role_unknown' USING ERRCODE='23514'; END IF;
    IF acct IS NULL AND biz IS NULL THEN RAISE EXCEPTION 'account_role_default_needs_account' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','SetAccountRole','tenant_id',p_tenant,'entity_id',ent,'business_id',biz,'role_key',rk,'account_id',acct,
            'expected_revision',exp,'effective_from',api._instant(ef)) || CASE WHEN rv IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('review_id',rv) END);
    IF rv IS NOT NULL THEN
        SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = rv;
        SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id AND x.action_key = 'SetAccountRole'
           AND x.scope_id IN (SELECT c.scope_id FROM iam.scope_chain(p_tenant, escope) c);
        IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'account_role_review_unknown' USING ERRCODE='23503'; END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_role.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'SetAccountRole',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF coalesce(prior.result_projection->>'request_hash', prior.payload_hash::text) <> h::text THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, x.revision, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='fin.account_role_assignment' AND a.subject_id=x.id
                AND a.action_key='SetAccountRole'), true
          FROM fin.account_role_assignment x WHERE x.tenant_id=p_tenant AND x.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF rv IS NOT NULL THEN
        IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
        IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: account roles are synthetic-only until the marker rule changes' USING ERRCODE='55000'; END IF;
    -- one writer at a time per entity (the own-account rule reads every role of it); the clock is read after the lock
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_role:'||p_tenant::text||':'||ent::text, 0));
    at := clock_timestamp();
    SELECT x.* INTO prev FROM fin.account_role_assignment x
     WHERE x.tenant_id=p_tenant AND x.entity_id=ent AND x.business_id IS NOT DISTINCT FROM biz AND x.role_key=rk ORDER BY x.revision DESC LIMIT 1;
    IF coalesce(prev.revision, 0) <> exp THEN RAISE EXCEPTION 'account_role_revision_conflict' USING ERRCODE='23514'; END IF;
    IF ef > at + interval '366 days' OR ef < at - (CASE WHEN prev.id IS NULL AND biz IS NULL THEN interval '5 seconds' ELSE interval '0' END) THEN
        RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    IF prev.id IS NOT NULL AND ef <= prev.effective_from THEN RAISE EXCEPTION 'effective_time_not_after_previous_revision' USING ERRCODE='23514'; END IF;
    IF biz IS NOT NULL AND NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id=p_tenant AND be.business_id=biz AND be.entity_id=ent
                                       AND be.association_period @> ef) THEN
        RAISE EXCEPTION 'account_role_business_not_of_entity' USING ERRCODE='23514'; END IF;
    IF acct IS NULL THEN
        IF prev.account_id IS NULL THEN RAISE EXCEPTION 'account_role_nothing_to_clear' USING ERRCODE='23514'; END IF;
    ELSE
        SELECT a.id, a.account_kind, a.currency, a.state, e.base_currency INTO acc FROM fin.account a
          JOIN org.legal_entity e ON e.tenant_id=a.tenant_id AND e.id=a.entity_id
         WHERE a.tenant_id=p_tenant AND a.id=acct AND a.entity_id=ent;
        IF acc.id IS NULL THEN RAISE EXCEPTION 'account_unknown' USING ERRCODE='23503'; END IF;
        IF acc.state <> 'ACTIVE' THEN RAISE EXCEPTION 'account_role_account_not_active' USING ERRCODE='23514'; END IF;
        IF acc.account_kind <> ALL (kinds) THEN RAISE EXCEPTION 'account_role_account_kind' USING ERRCODE='23514', DETAIL=array_to_string(kinds, ','); END IF;
        IF acc.currency IS NOT NULL AND acc.currency <> acc.base_currency THEN RAISE EXCEPTION 'account_role_account_currency' USING ERRCODE='23514'; END IF;
        IF EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id=p_tenant AND x.account_id=acct AND x.role_key<>rk
                   AND (rk = ANY (own) OR x.role_key = ANY (own))) THEN
            RAISE EXCEPTION 'account_role_account_has_another_role' USING ERRCODE='23514'; END IF;
    END IF;
    -- a change of what is already there needs another person (asked last, so that a wrong request is not sent to a reviewer first)
    IF rv IS NULL AND (prev.id IS NOT NULL OR (biz IS NOT NULL AND EXISTS (SELECT FROM fin.account_role_assignment x
        WHERE x.tenant_id=p_tenant AND x.entity_id=ent AND x.business_id IS NULL AND x.role_key=rk))) THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_ROLE_CHANGE_NEEDS_REVIEW: this role already has an account here; re-entry the same request reviewed by another person (review_id)'
            USING ERRCODE='55000', DETAIL=rk; END IF;
    res := jsonb_build_object('assignment_id', aid, 'revision', exp + 1);
    IF rv IS NOT NULL THEN   -- the adoption: the requester only, exactly the approved payload, once; it writes the receipt
        SELECT x.target_receipt_id INTO rcp FROM api._adopt_request(p_subject, p_tenant, r.id, 'SetAccountRole', r.version, r.payload_hash::text,
            api._payload_hash(q - 'review_id')::text, ARRAY[aid], res || jsonb_build_object('request_hash', h), p_idempotency_key) x;
        occ := NULL;
    ELSE
        INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (occ,p_tenant,1,at,at,'fin.account_role_assignment',aid::text,h,w.actor_id,at,at,'RECORDED');
        INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
            contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
          VALUES (rcp,p_tenant,1,at,at,occ,'SetAccountRole',p_idempotency_key,h,'RECORDED',w.actor_id,escope,'k149-account-role.synthetic.r1',
            gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    END IF;
    INSERT INTO fin.account_role_assignment (id,tenant_id,version,created_at,updated_at,entity_id,business_id,role_key,account_id,revision,effective_from,
        predecessor_id,command_receipt_id,synthetic_marker_id)
      VALUES (aid,p_tenant,1,at,at,ent,biz,rk,acct,exp+1,ef,prev.id,rcp,mk);
    s := api._append_audit(p_tenant, escope, w.actor_id, occ, 'SetAccountRole', 'fin.account_role_assignment', aid, h);
    RETURN QUERY SELECT aid, exp + 1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.set_account_role(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.set_account_role(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.set_account_role(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 5. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('SetAccountRole','NONMONETARY','set_account_role','124','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('SetAccountRole','MANDATORY','{set_account_role}','124','K-149 (1) account roles: which account each engine command posts to, an engine precondition for E4, E5, E6, W2, W3 and W4');
