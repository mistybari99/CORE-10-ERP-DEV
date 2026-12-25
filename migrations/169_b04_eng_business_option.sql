-- 141 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): the options of a business, one store and
-- one command for all of them.
-- Sources: Center K-162 (1) (ruled 2026-12-25), H-21.34 (what a business may want either way is an option with a logical default; an integrity
-- control never is), H-20.3, H-21.5, K-149 (1) and H-21.33 (3) (the second person, 052). Users to come: K-146 the cash limit, K-157 (3)
-- pack.production, K-161 (5) the second person of a bank account, K-167 (9) expenses of a paused shop, K-170 (3) paper required and (5) days
-- allowed, K-174 (3) the tolerance of a yield.
--
-- (1) T pol.option_definition: which options there are. A row says what kind of value the option takes, the product's default, whether "none"
--     (no limit) is a value, where it may be set (the legal entity, a business of it, or both), and which direction LOOSENS a control: TRUE or
--     FALSE for a switch, HIGHER or LOWER for a number, NEVER when no direction does. Rows come from migrations only, each in the migration of the
--     command that reads it: no option without a reader. This migration brings none. An integrity control is never registered here.
-- (2) T pol.option_value: append-only revisions per (legal entity, business or none, option). mode VALUE carries a value, NONE is no limit, INHERIT
--     goes back: a business to its entity's value, an entity to the product's default. In force at a time is the highest revision that has
--     started, the business's own first, then the entity's, then the default. So a later revision that starts earlier takes the place of one
--     that still waits, and nobody is bound to a mistake with a date in the future. FORCE RLS, producer guard, live synthetic marker.
-- (3) SetBusinessOption (api.set_business_option; provisional name, the C-number is asked): one revision of one option. Authority at the ENTITY's own
--     scope, for a business's value too, as SetAccountRole (C-312). A reason is always given. Prospective only: from now (effective_from left out:
--     the moment it is carried out) or at most 366 days ahead.
--     SECOND PERSON (K-162 (1)). A change that loosens a control needs one, also the first change away from the default, and also one that would take
--     the place of a stricter value that still waits for its day, or that goes back to a looser one. It is compared at every moment from its
--     start on. A change that tightens, or leaves the control as it is, needs nobody. The review is the 052 route, as C-312: RequestAction with the
--     same request at the tenant's scope, other people decide, the requester carries out exactly that with review_id. In a workspace that never
--     adopted an approval setting such a review cannot be opened yet: K-165 gave the default route to exactly two actions (asked in Center).
-- (4) For the commands: api._option_on (a switch) and api._option_number (a number; NULL is no limit). Both hold the entity's option lock in SHARE
--     mode until the command ends, so a change and a command never cross: call them BEFORE any item, pool or slot lock, with the time the command took
--     after its own first lock. For reads: pol.option_in_force, without a lock. An option nobody registered is an error (OPTION_UNKNOWN), never a guess.
--     An AMOUNT is in the entity's base currency.
-- (5) api.ui_business_options: the options, what is in force, what waits, and the open requests. The Owner (114), else SetBusinessOption at the entity.
-- K-3: replaces no function. Renumbering: the file name and the two '169' in the registry rows at the end.
-- Tests: tests/b04-eng-option-postgres.mjs (receipt key b04_op_postgres).

DO $check$ BEGIN
    IF to_regclass('org.business_entity') IS NULL OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL
       OR to_regprocedure('api._adopt_request(text,uuid,uuid,text,bigint,text,text,uuid[],jsonb,text)') IS NULL
       OR to_regprocedure('sas.live_synthetic_marker()') IS NULL OR to_regprocedure('sas.resource_admission(text)') IS NULL
       OR to_regprocedure('api._instant(timestamptz)') IS NULL OR to_regprocedure('iam.reject_identity_retarget()') IS NULL
       OR to_regprocedure('api._ui_owner_reads(text,uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION '141 requires 038, 050, 051, 052, 054, 061, 062 and 114' USING ERRCODE='55000'; END IF;
    IF to_regclass('pol.option_definition') IS NOT NULL OR to_regclass('pol.option_value') IS NOT NULL
       OR EXISTS (SELECT FROM pg_proc WHERE proname IN ('set_business_option','ui_business_options','_option_on','_option_number','option_in_force','option_canonical','option_loosens','option_change_loosens')) THEN
        RAISE EXCEPTION '141 expects none of its objects before it' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. what a value is, and what loosens
CREATE FUNCTION pol.option_canonical(p_kind text, p_value text) RETURNS text   -- the one way to write a value of that kind; NULL when it is not one
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE p_kind
        WHEN 'BOOL'    THEN CASE WHEN p_value IN ('true','false') THEN p_value END
        WHEN 'WHOLE'   THEN CASE WHEN p_value COLLATE "C" ~ '^(0|[1-9][0-9]{0,8})$' THEN p_value END
        WHEN 'AMOUNT'  THEN CASE WHEN p_value COLLATE "C" ~ '^(0|[1-9][0-9]{0,13})([.][0-9]{1,6})?$' THEN trim_scale(p_value::numeric)::text END
        WHEN 'PERCENT' THEN CASE WHEN p_value COLLATE "C" ~ '^(0|[1-9][0-9]{0,2})([.][0-9]{1,4})?$' THEN CASE WHEN p_value::numeric <= 100 THEN trim_scale(p_value::numeric)::text END END
    END
$$;
-- a value NULL is "none": no limit, which is looser than every number
CREATE FUNCTION pol.option_loosens(p_loosens text, p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE
        WHEN p_loosens = 'NEVER' OR p_from IS NOT DISTINCT FROM p_to THEN false
        WHEN p_loosens = 'TRUE'  THEN p_to = 'true'
        WHEN p_loosens = 'FALSE' THEN p_to = 'false'
        WHEN p_from IS NULL THEN false
        WHEN p_to IS NULL THEN true
        WHEN p_loosens = 'HIGHER' THEN p_to::numeric > p_from::numeric
        WHEN p_loosens = 'LOWER'  THEN p_to::numeric < p_from::numeric
        ELSE true END
$$;

-- ---------------------------------------------------------------- 2. tables
CREATE TABLE pol.option_definition (
    option_key text PRIMARY KEY CHECK (option_key COLLATE "C" ~ '^[a-z][a-z0-9_]{0,39}([.][a-z][a-z0-9_]{0,39}){1,3}$'),
    value_kind text NOT NULL CHECK (value_kind IN ('BOOL','WHOLE','AMOUNT','PERCENT')),
    default_value text,                                                     -- NULL: none (no limit)
    none_allowed boolean NOT NULL,
    loosens text NOT NULL CHECK (loosens IN ('NEVER','TRUE','FALSE','HIGHER','LOWER')),
    place text NOT NULL CHECK (place IN ('ENTITY','BUSINESS','BOTH')),
    handler_migration text NOT NULL CHECK (handler_migration ~ '^[0-9]{3}$'),
    purpose text NOT NULL CHECK (length(purpose) BETWEEN 10 AND 400),
    CONSTRAINT option_default_is_a_value CHECK (default_value IS NULL OR default_value IS NOT DISTINCT FROM pol.option_canonical(value_kind, default_value)),
    CONSTRAINT option_none_is_for_numbers CHECK (NOT none_allowed OR value_kind <> 'BOOL'),
    CONSTRAINT option_default_none_allowed CHECK (default_value IS NOT NULL OR none_allowed),
    CONSTRAINT option_direction_of_kind CHECK (loosens = 'NEVER' OR (value_kind = 'BOOL') = (loosens IN ('TRUE','FALSE')))
);
CREATE TABLE pol.option_value (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    entity_id uuid NOT NULL,
    business_id uuid,                                                       -- NULL: the entity's own value
    option_key text NOT NULL REFERENCES pol.option_definition(option_key) ON DELETE RESTRICT,
    mode text NOT NULL CHECK (mode IN ('VALUE','NONE','INHERIT')),
    value text,
    reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
    revision bigint NOT NULL CHECK (revision >= 1),
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    predecessor_id uuid,
    command_receipt_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    CONSTRAINT opv_value_of_mode CHECK ((mode = 'VALUE') = (value IS NOT NULL)),
    CONSTRAINT opv_revision_chain CHECK ((revision = 1) = (predecessor_id IS NULL)),
    CONSTRAINT opv_first_says_something CHECK (revision > 1 OR mode <> 'INHERIT'),
    CONSTRAINT opv_prospective CHECK (effective_from >= created_at),
    UNIQUE (tenant_id, id),
    CONSTRAINT opv_one_revision UNIQUE NULLS NOT DISTINCT (tenant_id, entity_id, business_id, option_key, revision),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, predecessor_id) REFERENCES pol.option_value(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX opv_business ON pol.option_value(tenant_id, business_id) WHERE business_id IS NOT NULL;
CREATE INDEX opv_option ON pol.option_value(option_key);
CREATE INDEX opv_predecessor ON pol.option_value(tenant_id, predecessor_id) WHERE predecessor_id IS NOT NULL;
CREATE INDEX opv_marker ON pol.option_value(synthetic_marker_id);

-- ---------------------------------------------------------------- 3. guards, history, RLS, privileges
CREATE FUNCTION pol.guard_option_value_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: OPTION_PRODUCER_ONLY: pol.option_value is produced only by api.set_business_option (SetBusinessOption); re-entry another producer only with its own K-1 row, K-3 owner and independent review'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM pol.option_definition d WHERE d.option_key = NEW.option_key AND (d.place = 'BOTH' OR (d.place = 'BUSINESS') = (NEW.business_id IS NOT NULL))
                   AND CASE NEW.mode WHEN 'VALUE' THEN NEW.value IS NOT DISTINCT FROM pol.option_canonical(d.value_kind, NEW.value) WHEN 'NONE' THEN d.none_allowed ELSE true END) THEN
        RAISE EXCEPTION 'option_value_not_of_definition' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_option_value_producer BEFORE INSERT ON pol.option_value
    FOR EACH ROW EXECUTE FUNCTION pol.guard_option_value_insert();
CREATE TRIGGER preserve_option_value_history BEFORE UPDATE OR DELETE OR TRUNCATE ON pol.option_value
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER immutable_option_definition BEFORE UPDATE OR DELETE OR TRUNCATE ON pol.option_definition
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE pol.option_definition ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE pol.option_value ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pol.option_definition, pol.option_value FROM PUBLIC;
GRANT SELECT ON pol.option_definition TO c10_definer;
GRANT SELECT, INSERT ON pol.option_value TO c10_definer;
CREATE POLICY c10_definer_select ON pol.option_definition FOR SELECT TO c10_definer USING (true);
CREATE POLICY c10_definer_select ON pol.option_value FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_insert ON pol.option_value FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());

-- ---------------------------------------------------------------- 4. what is in force (internal)
CREATE FUNCTION pol.option_in_force(p_tenant uuid, p_entity uuid, p_business uuid, p_key text, p_at timestamptz)
RETURNS TABLE (value_kind text, value text, source text, value_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT d.value_kind,
           CASE WHEN b.mode IN ('VALUE','NONE') THEN b.value WHEN e.mode IN ('VALUE','NONE') THEN e.value ELSE d.default_value END,
           CASE WHEN b.mode IN ('VALUE','NONE') THEN 'BUSINESS' WHEN e.mode IN ('VALUE','NONE') THEN 'ENTITY' ELSE 'DEFAULT' END,
           CASE WHEN b.mode IN ('VALUE','NONE') THEN b.id WHEN e.mode IN ('VALUE','NONE') THEN e.id END
      FROM pol.option_definition d
      LEFT JOIN LATERAL (SELECT x.id, x.mode, x.value FROM pol.option_value x WHERE x.tenant_id = p_tenant AND x.entity_id = p_entity AND x.business_id = p_business
                           AND x.option_key = p_key AND x.effective_from <= p_at ORDER BY x.revision DESC LIMIT 1) b ON true
      LEFT JOIN LATERAL (SELECT x.id, x.mode, x.value FROM pol.option_value x WHERE x.tenant_id = p_tenant AND x.entity_id = p_entity AND x.business_id IS NULL
                           AND x.option_key = p_key AND x.effective_from <= p_at ORDER BY x.revision DESC LIMIT 1) e ON true
     WHERE d.option_key = p_key
$$;
CREATE FUNCTION api._option_on(p_tenant uuid, p_entity uuid, p_business uuid, p_key text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE o record;
BEGIN
    IF p_tenant IS NULL OR p_entity IS NULL OR p_at IS NULL THEN RAISE EXCEPTION 'option_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('pol.option:'||p_tenant::text||':'||p_entity::text, 0));
    SELECT * INTO o FROM pol.option_in_force(p_tenant, p_entity, p_business, p_key, p_at);
    IF o.value_kind IS DISTINCT FROM 'BOOL' THEN
        RAISE EXCEPTION 'HELD: OPTION_UNKNOWN: % is not a registered switch; re-entry the migration that registers it', p_key USING ERRCODE='55000'; END IF;
    RETURN o.value = 'true';
END $$;
CREATE FUNCTION api._option_number(p_tenant uuid, p_entity uuid, p_business uuid, p_key text, p_at timestamptz) RETURNS numeric   -- NULL: no limit
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE o record;
BEGIN
    IF p_tenant IS NULL OR p_entity IS NULL OR p_at IS NULL THEN RAISE EXCEPTION 'option_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('pol.option:'||p_tenant::text||':'||p_entity::text, 0));
    SELECT * INTO o FROM pol.option_in_force(p_tenant, p_entity, p_business, p_key, p_at);
    IF o.value_kind IS NULL OR o.value_kind = 'BOOL' THEN
        RAISE EXCEPTION 'HELD: OPTION_UNKNOWN: % is not a registered number; re-entry the migration that registers it', p_key USING ERRCODE='55000'; END IF;
    RETURN o.value::numeric;
END $$;
-- whether a new revision of one place loosens the control at any moment from its start on. Every moment at which a value can change is asked.
CREATE FUNCTION pol.option_change_loosens(p_tenant uuid, p_entity uuid, p_business uuid, p_key text, p_mode text, p_value text, p_from timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(bool_or(pol.option_loosens(d.loosens, was.value,
               CASE WHEN p_mode <> 'INHERIT' THEN p_value WHEN p_business IS NULL THEN d.default_value ELSE up.value END)), true)
      FROM pol.option_definition d
      CROSS JOIN LATERAL (SELECT p_from AS t UNION SELECT x.effective_from FROM pol.option_value x WHERE x.tenant_id = p_tenant AND x.entity_id = p_entity
                            AND (x.business_id IS NULL OR x.business_id = p_business) AND x.option_key = p_key AND x.effective_from > p_from) m
      CROSS JOIN LATERAL pol.option_in_force(p_tenant, p_entity, p_business, p_key, m.t) was
      CROSS JOIN LATERAL pol.option_in_force(p_tenant, p_entity, NULL, p_key, m.t) up
     WHERE d.option_key = p_key
$$;
DO $own$ DECLARE f regprocedure; BEGIN
    FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE (p.pronamespace='pol'::regnamespace AND p.proname IN ('option_canonical','option_loosens','option_in_force','option_change_loosens','guard_option_value_insert'))
                OR (p.pronamespace='api'::regnamespace AND p.proname IN ('_option_on','_option_number')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', f); END LOOP;
END $own$;
ALTER FUNCTION api._option_on(uuid, uuid, uuid, text, timestamptz) OWNER TO c10_definer;
ALTER FUNCTION api._option_number(uuid, uuid, uuid, text, timestamptz) OWNER TO c10_definer;

-- ---------------------------------------------------------------- 5. SetBusinessOption
-- Request: entity_id, option_key, mode (VALUE, NONE, INHERIT), reason, expected_revision (0 for the first of this place); value, a string, with VALUE
--   only; optional business_id (absent or null = the entity's own value), effective_from (absent or null = the moment it is carried out), review_id
--   (a change that loosens needs it).
-- Result: option_value_id, revision, effective_from, command_receipt_id, audit_seq, replayed.
CREATE FUNCTION api.set_business_option(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (option_value_id uuid, revision bigint, effective_from timestamptz, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$'; act text := 'SetBusinessOption';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        iso text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
        q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; escope uuid; ent uuid; biz uuid; k text; md text; val text; why text;
        def pol.option_definition; ef timestamptz; at timestamptz; exp bigint; prev pol.option_value; mk uuid; s bigint; res jsonb;
        vid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); d pol.review_decision; r pol.action_request; rv uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND jsonb_typeof(q->'entity_id') = 'string' AND (q->>'entity_id') COLLATE "C" ~ uu;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'option_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    ent := (q->>'entity_id')::uuid;
    -- the entity's current ENTITY scope with a current chain; an unknown or foreign entity is refused as authority (no oracle)
    SELECT x.id INTO escope FROM iam.scope_registry x
     WHERE x.tenant_id=p_tenant AND x.scope_kind='ENTITY' AND x.entity_id=ent
       AND x.valid_from<=statement_timestamp() AND (x.valid_to IS NULL OR statement_timestamp()<x.valid_to)
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, x.id));
    IF escope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, escope, act);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission(act);
    -- fields (23514); an absent and a null optional field are one request
    ok := NOT EXISTS (SELECT FROM jsonb_object_keys(q) f WHERE f NOT IN ('entity_id','business_id','option_key','mode','value','reason','expected_revision','effective_from','review_id'))
          AND (coalesce(jsonb_typeof(q->'business_id'), 'null') = 'null' OR (jsonb_typeof(q->'business_id') = 'string' AND (q->>'business_id') COLLATE "C" ~ uu))
          AND (coalesce(jsonb_typeof(q->'review_id'), 'null') = 'null' OR (jsonb_typeof(q->'review_id') = 'string' AND (q->>'review_id') COLLATE "C" ~ uu))
          AND (coalesce(jsonb_typeof(q->'effective_from'), 'null') = 'null' OR (jsonb_typeof(q->'effective_from') = 'string' AND (q->>'effective_from') COLLATE "C" ~ iso))
          AND jsonb_typeof(q->'option_key') = 'string'
          AND jsonb_typeof(q->'mode') = 'string' AND q->>'mode' IN ('VALUE','NONE','INHERIT')
          AND CASE WHEN q->>'mode' = 'VALUE' THEN jsonb_typeof(q->'value') = 'string' ELSE coalesce(jsonb_typeof(q->'value'), 'null') = 'null' END
          AND jsonb_typeof(q->'reason') = 'string' AND length(btrim(q->>'reason')) BETWEEN 1 AND 500 AND (q->>'reason') !~ '[[:cntrl:]]'
          AND jsonb_typeof(q->'expected_revision') = 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'option_request_invalid' USING ERRCODE='23514'; END IF;
    IF q->>'effective_from' IS NOT NULL THEN
        BEGIN ef := (q->>'effective_from')::timestamptz; EXCEPTION WHEN others THEN ef := NULL; END;
        IF ef IS NULL OR NOT isfinite(ef) THEN RAISE EXCEPTION 'option_request_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    biz := (q->>'business_id')::uuid; k := q->>'option_key'; md := q->>'mode'; why := btrim(q->>'reason'); exp := (q->>'expected_revision')::bigint; rv := (q->>'review_id')::uuid;
    SELECT * INTO def FROM pol.option_definition x WHERE x.option_key = k;
    IF def.option_key IS NULL THEN RAISE EXCEPTION 'option_unknown' USING ERRCODE='23514'; END IF;
    IF def.place = 'BUSINESS' AND biz IS NULL THEN RAISE EXCEPTION 'option_is_of_a_business' USING ERRCODE='23514'; END IF;
    IF def.place = 'ENTITY' AND biz IS NOT NULL THEN RAISE EXCEPTION 'option_is_of_the_entity' USING ERRCODE='23514'; END IF;
    IF md = 'NONE' AND NOT def.none_allowed THEN RAISE EXCEPTION 'option_needs_a_value' USING ERRCODE='23514'; END IF;
    IF md = 'VALUE' THEN
        val := pol.option_canonical(def.value_kind, q->>'value');
        IF val IS NULL THEN RAISE EXCEPTION 'option_value_invalid' USING ERRCODE='23514', DETAIL=def.value_kind; END IF;
    END IF;
    h := api._payload_hash(jsonb_build_object('action',act,'tenant_id',p_tenant,'entity_id',ent,'business_id',biz,'option_key',k,'mode',md,'value',val,'reason',why,
            'expected_revision',exp,'effective_from',CASE WHEN ef IS NOT NULL THEN api._instant(ef) END,'review_id',rv));
    IF rv IS NOT NULL THEN
        SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = rv;
        SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id AND x.action_key = act
           AND x.scope_id IN (SELECT c.scope_id FROM iam.scope_chain(p_tenant, escope) c);
        IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'option_review_unknown' USING ERRCODE='23503'; END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.option.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,act,p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF coalesce(prior.result_projection->>'request_hash', prior.payload_hash::text) <> h::text THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, x.revision, x.effective_from, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='pol.option_value' AND a.subject_id=x.id AND a.action_key=act), true
          FROM pol.option_value x WHERE x.tenant_id=p_tenant AND x.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF rv IS NOT NULL THEN
        IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
        IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: options of a business are synthetic-only until the marker rule changes' USING ERRCODE='55000'; END IF;
    -- one writer at a time per entity, and no command that has read an option of it; the clock is read after the lock
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.option:'||p_tenant::text||':'||ent::text, 0));
    at := clock_timestamp();
    SELECT x.* INTO prev FROM pol.option_value x
     WHERE x.tenant_id=p_tenant AND x.entity_id=ent AND x.business_id IS NOT DISTINCT FROM biz AND x.option_key=k ORDER BY x.revision DESC LIMIT 1;
    IF coalesce(prev.revision, 0) <> exp THEN RAISE EXCEPTION 'option_revision_conflict' USING ERRCODE='23514'; END IF;
    IF ef < at OR ef > at + interval '366 days' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    ef := coalesce(ef, at);
    IF biz IS NOT NULL AND NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id=p_tenant AND be.business_id=biz AND be.entity_id=ent AND be.association_period @> ef) THEN
        RAISE EXCEPTION 'option_business_not_of_entity' USING ERRCODE='23514'; END IF;
    IF (prev.id IS NULL AND md = 'INHERIT') OR (prev.mode = md AND prev.value IS NOT DISTINCT FROM val AND prev.effective_from <= ef) THEN
        RAISE EXCEPTION 'option_nothing_to_change' USING ERRCODE='23514'; END IF;
    -- asked last, so that a wrong request is not sent to a reviewer first
    IF rv IS NULL AND pol.option_change_loosens(p_tenant, ent, biz, k, md, val, ef) THEN
        RAISE EXCEPTION 'HELD: OPTION_CHANGE_NEEDS_REVIEW: this change loosens a control; re-entry the same request reviewed by another person (review_id)' USING ERRCODE='55000', DETAIL=k; END IF;
    res := jsonb_build_object('option_value_id', vid, 'revision', exp + 1);
    IF rv IS NOT NULL THEN   -- the adoption: the requester only, exactly the approved payload, once; it writes the receipt
        SELECT x.target_receipt_id INTO rcp FROM api._adopt_request(p_subject, p_tenant, r.id, act, r.version, r.payload_hash::text,
            api._payload_hash(q - 'review_id')::text, ARRAY[vid], res || jsonb_build_object('request_hash', h), p_idempotency_key) x;
        occ := NULL;
    ELSE
        INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (occ,p_tenant,1,at,at,'pol.option_value',vid::text,h,w.actor_id,at,at,'RECORDED');
        INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
            contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
          VALUES (rcp,p_tenant,1,at,at,occ,act,p_idempotency_key,h,'RECORDED',w.actor_id,escope,'k162-business-option.synthetic.r1',
            gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    END IF;
    INSERT INTO pol.option_value (id,tenant_id,version,created_at,updated_at,entity_id,business_id,option_key,mode,value,reason,revision,effective_from,predecessor_id,command_receipt_id,synthetic_marker_id)
      VALUES (vid,p_tenant,1,at,at,ent,biz,k,md,val,why,exp+1,ef,prev.id,rcp,mk);
    s := api._append_audit(p_tenant, escope, w.actor_id, occ, act, 'pol.option_value', vid, h);
    RETURN QUERY SELECT vid, exp + 1, ef, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. the read of the console
CREATE FUNCTION api.ui_business_options(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); place iam.scope_registry; at timestamptz := statement_timestamp(); me uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN
        PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'SetBusinessOption'); END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: options are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('options', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    WITH places AS (
        SELECT NULL::uuid AS business_id, NULL::text AS label
        UNION ALL SELECT b.id, b.name FROM org.business_entity be JOIN org.business b ON b.tenant_id=p_tenant AND b.id=be.business_id
                   WHERE be.tenant_id=p_tenant AND be.entity_id=p_entity AND be.association_period @> at
    ), asked AS (
        SELECT DISTINCT ON (q->>'business_id', q->>'option_key') q, r.id, r.state, r.requested_by, r.created_at,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id,
               (SELECT b.valid_until FROM pol.review_intent_binding b WHERE b.tenant_id=p_tenant AND b.request_id=r.id) AS valid_until
          FROM pol.action_request r CROSS JOIN LATERAL (SELECT r.payload->'requested_payload') p(q)
         WHERE r.tenant_id=p_tenant AND r.action_key='SetBusinessOption' AND lower(q->>'entity_id')=p_entity::text
         ORDER BY q->>'business_id', q->>'option_key', r.created_at DESC, r.id)
    SELECT jsonb_build_object('entity_id', p_entity, 'as_of', at, 'currency', (SELECT e.base_currency FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity),
        'options', (SELECT coalesce(jsonb_agg(jsonb_build_object('option_key', d.option_key, 'value_kind', d.value_kind, 'default_value', d.default_value, 'none_allowed', d.none_allowed,
                        'loosens', d.loosens, 'place', d.place, 'purpose', d.purpose) ORDER BY d.option_key), '[]'::jsonb) FROM pol.option_definition d),
        -- for each option and place: the value in force and where it comes from (null = none), the revision to name in a change, and what waits for its day
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('option_key', d.option_key, 'business_id', p.business_id, 'business_label', p.label, 'value', f.value, 'source', f.source,
                    'revision', coalesce((SELECT max(x.revision) FROM pol.option_value x WHERE x.tenant_id=p_tenant AND x.entity_id=p_entity AND x.business_id IS NOT DISTINCT FROM p.business_id AND x.option_key=d.option_key), 0),
                    'waiting', (SELECT coalesce(jsonb_agg(jsonb_build_object('mode', x.mode, 'value', x.value, 'effective_from', x.effective_from, 'reason', x.reason) ORDER BY x.effective_from), '[]'::jsonb)
                                  FROM pol.option_value x WHERE x.tenant_id=p_tenant AND x.entity_id=p_entity AND x.business_id IS NOT DISTINCT FROM p.business_id AND x.option_key=d.option_key AND x.effective_from>at
                                   AND NOT EXISTS (SELECT FROM pol.option_value y WHERE y.tenant_id=p_tenant AND y.entity_id=p_entity AND y.business_id IS NOT DISTINCT FROM x.business_id AND y.option_key=x.option_key
                                                    AND y.revision>x.revision AND y.effective_from<=x.effective_from)))
                    ORDER BY d.option_key, p.business_id IS NOT NULL, p.label, p.business_id), '[]'::jsonb)
                   FROM pol.option_definition d JOIN places p ON d.place='BOTH' OR (d.place='BUSINESS')=(p.business_id IS NOT NULL)
                   CROSS JOIN LATERAL pol.option_in_force(p_tenant, p_entity, p.business_id, d.option_key, at) f),
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.id, 'state', k.state, 'mine', k.requested_by=me, 'asked_at', k.created_at, 'valid_until', k.valid_until, 'review_id', k.review_id,
                        'asked', k.q) ORDER BY k.created_at DESC, k.id), '[]'::jsonb) FROM asked k WHERE k.state<>'ADOPTED')) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
REVOKE ALL ON FUNCTION api.set_business_option(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.set_business_option(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.set_business_option(text, uuid, jsonb, text) TO c10_app_writer;
REVOKE ALL ON FUNCTION api.ui_business_options(text, uuid, uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api.ui_business_options(text, uuid, uuid, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.ui_business_options(text, uuid, uuid, uuid) TO c10_app_writer;

-- ---------------------------------------------------------------- 7. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('SetBusinessOption','NONMONETARY','set_business_option','169','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('SetBusinessOption','MANDATORY','{set_business_option}','169','K-162 (1) the options of a business: what a business may want either way, read by the engine commands');
