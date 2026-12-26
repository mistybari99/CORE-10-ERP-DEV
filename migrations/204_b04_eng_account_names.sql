-- 204 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): the name of an account in three languages, K-189 (5).
-- Sources: Center K-189 (5) (ruled 2026-12-25), H-20.3, H-21.33 (3), H-21.34; 084 (fin.account), 114 (what the Owner reads), 124 (account roles).
--
-- An account has a code and a kind, no name. Whoever writes a cost chooses between '5100' and '5200', and the reviewer reads '5100'.
-- SetAccountName (api.set_account_name; the C number is asked of control) gives an account of a legal entity its name:
--   * THREE LANGUAGES, always all three: BN, EN and ENG_BNG, the profiles of web/language.js. So no page ever has to fall back to another language.
--   * THE CODE STAYS WHAT COUNTS. A name chooses, posts and maps nothing; no engine reads it. A page shows it beside the code, never in its place.
--   * NO SECOND PERSON: no money moves and no posting changes. In return nothing is lost: a new name is a new revision, the names before it stay readable
--     with the person and the moment.
--   * ONE NAME, ONE ACCOUNT: two accounts of one entity never carry the same name in the same language at the same time. Capitals, doubled spaces and
--     invisible joiners make no other name. A name that was given up is free again.
--   * PLAIN TEXT: 1 to 80 characters. Control characters and those that hide or turn text round are refused; the two joiners that Bangla spelling needs are not.
--   * AUTHORITY: SetAccountName at the ENTITY. An unknown account is refused as authority (no existence oracle). An account that is no longer ACTIVE can
--     still be named: its old entries are read too.
--   * api.account_names: every account of one entity with its name in force and those before it, for the Owner and whoever may name there.
--   * api._account_names: the name in force of one account as {"BN","EN","ENG_BNG"}, NULL without one. For the reads of the other lanes; it asks no authority,
--     so only a function that has already asked may show what it answers.
--   Request: account_id, names {BN, EN, ENG_BNG}, expected_revision (0 for the first). Result: result_id, revision, command_receipt_id, audit_seq, replayed.
--
-- Lock order: request key, then the names of the entity (alone). No engine takes either, so no posting waits for a name.
-- K-3: replaces no function. Renumbering: the file name, the '204' in the messages below and in the last section.
-- Tests: tests/b04-eng-account-name-postgres.mjs (receipt key b04_an_postgres).

DO $check$ BEGIN
    IF to_regclass('fin.account') IS NULL OR to_regprocedure('api._ui_owner_reads(text,uuid,uuid)') IS NULL OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL THEN
        RAISE EXCEPTION '204 requires 084 and 114' USING ERRCODE='55000'; END IF;
    IF to_regclass('fin.account_name') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key = 'SetAccountName') THEN
        RAISE EXCEPTION '204 expects none of its objects before it' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. a name in the one form it is stored in; NULL when it is not one
-- Characters are named by their code, never by a class: a class means something else in a database with another locale, and the table checks with this.
CREATE FUNCTION fin.account_name_text(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN length(t.n) BETWEEN 1 AND 80
                 AND t.n !~ '[\u0001-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]'
                 AND t.n ~ '[A-Za-z0-9\u00C0-\u1FFF\u2C00-\uD7FF]' THEN t.n END
      FROM (SELECT btrim(regexp_replace(normalize(p_name, NFC), '[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]+', ' ', 'g')) AS n) t
$$;
-- two names that a reader cannot tell apart are one: without capitals and joiners
CREATE FUNCTION fin.account_name_key(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT lower(regexp_replace(p_name, '[\u200C\u200D]', '', 'g'))
$$;
REVOKE ALL ON FUNCTION fin.account_name_text(text), fin.account_name_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fin.account_name_text(text), fin.account_name_key(text) TO c10_definer;

-- ---------------------------------------------------------------- 2. storage: the names of an account, append-only
CREATE TABLE fin.account_name (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL CONSTRAINT acn_tenant_fkey REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CONSTRAINT acn_version CHECK (version = 1),
    created_at timestamptz NOT NULL CONSTRAINT acn_created CHECK (isfinite(created_at)),
    account_id uuid NOT NULL,
    revision bigint NOT NULL CONSTRAINT acn_revision CHECK (revision >= 1),
    name_bn text NOT NULL,
    name_en text NOT NULL,
    name_eng_bng text NOT NULL,
    predecessor_id uuid,
    command_receipt_id uuid NOT NULL,
    CONSTRAINT acn_text CHECK (name_bn IS NOT DISTINCT FROM fin.account_name_text(name_bn) AND name_en IS NOT DISTINCT FROM fin.account_name_text(name_en)
                               AND name_eng_bng IS NOT DISTINCT FROM fin.account_name_text(name_eng_bng)),
    CONSTRAINT acn_chain CHECK ((revision = 1) = (predecessor_id IS NULL)),
    CONSTRAINT acn_key UNIQUE (tenant_id, id),
    CONSTRAINT acn_one_revision UNIQUE (tenant_id, account_id, revision),
    CONSTRAINT acn_same_account UNIQUE (tenant_id, account_id, id),
    CONSTRAINT acn_one_receipt UNIQUE (tenant_id, command_receipt_id),
    CONSTRAINT acn_one_successor UNIQUE (tenant_id, account_id, predecessor_id),
    CONSTRAINT acn_account_fkey FOREIGN KEY (tenant_id, account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT acn_predecessor_fkey FOREIGN KEY (tenant_id, account_id, predecessor_id) REFERENCES fin.account_name(tenant_id, account_id, id) ON DELETE RESTRICT,
    CONSTRAINT acn_receipt_fkey FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE FUNCTION fin.guard_account_name_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_NAME_PRODUCER_ONLY: fin.account_name is produced only by api.set_account_name (SetAccountName)' USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fin.guard_account_name_insert() FROM PUBLIC;
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON fin.account_name FOR EACH ROW EXECUTE FUNCTION fin.guard_account_name_insert();
CREATE TRIGGER preserve_b04_account_name_history BEFORE UPDATE OR DELETE OR TRUNCATE ON fin.account_name FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE fin.account_name ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON fin.account_name FROM PUBLIC;
GRANT SELECT, INSERT ON fin.account_name TO c10_definer;
CREATE POLICY c10_definer_select ON fin.account_name FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_insert ON fin.account_name FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 3. the name in force of one account, for the reads (private; it asks no authority)
CREATE FUNCTION api._account_names(p_tenant uuid, p_account uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object('BN', x.name_bn, 'EN', x.name_en, 'ENG_BNG', x.name_eng_bng)
      FROM fin.account_name x WHERE x.tenant_id = p_tenant AND x.account_id = p_account ORDER BY x.revision DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION api._account_names(uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api._account_names(uuid, uuid) OWNER TO c10_definer;

-- ---------------------------------------------------------------- 4. SetAccountName r1
CREATE FUNCTION api.set_account_name(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, revision bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); act text := 'SetAccountName'; q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt;
        aid uuid; exp bigint; bn text; en text; eb text; acc fin.account; sc uuid; prev fin.account_name; taken text; at timestamptz; res jsonb; s bigint;
        nid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$' AND jsonb_typeof(q) = 'object';
    ok := ok AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) f WHERE f NOT IN ('account_id','names','expected_revision'))
          AND jsonb_typeof(q->'account_id') = 'string' AND (q->>'account_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND jsonb_typeof(q->'expected_revision') = 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$'
          AND jsonb_typeof(q->'names') = 'object';
    ok := ok AND (SELECT count(*) = 3 AND bool_and(k IN ('BN','EN','ENG_BNG') AND jsonb_typeof(v) = 'string') FROM jsonb_each(q->'names') t(k, v));
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'set_account_name_request_invalid' USING ERRCODE='23514'; END IF;
    aid := (q->>'account_id')::uuid; exp := (q->>'expected_revision')::bigint;
    bn := fin.account_name_text(q->'names'->>'BN'); en := fin.account_name_text(q->'names'->>'EN'); eb := fin.account_name_text(q->'names'->>'ENG_BNG');
    IF bn IS NULL OR en IS NULL OR eb IS NULL THEN RAISE EXCEPTION 'account_name_not_readable' USING ERRCODE='23514'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: SetAccountName acts only inside a live synthetic isolation context (K-189); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', act, 'tenant_id', p_tenant, 'account_id', aid, 'expected_revision', exp, 'BN', bn, 'EN', en, 'ENG_BNG', eb));
    -- authority at the entity of the account, with a current chain; an unknown account is refused as authority (as C-025)
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO acc FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = aid;
    SELECT x.id INTO sc FROM iam.scope_registry x WHERE x.tenant_id = p_tenant AND x.scope_kind = 'ENTITY' AND x.entity_id = acc.entity_id
       AND x.valid_from <= statement_timestamp() AND (x.valid_to IS NULL OR statement_timestamp() < x.valid_to) AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, x.id));
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, act);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission(act);
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_name.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, act, p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, x.revision, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'fin.account_name' AND a.subject_id = x.id AND a.action_key = act), true
          FROM fin.account_name x WHERE x.tenant_id = p_tenant AND x.command_receipt_id = prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- one change of the names of an entity at a time: the revision and the names of the other accounts are read behind this lock
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_name:' || p_tenant::text || ':' || acc.entity_id::text, 0));
    SELECT * INTO prev FROM fin.account_name x WHERE x.tenant_id = p_tenant AND x.account_id = aid ORDER BY x.revision DESC LIMIT 1;
    IF coalesce(prev.revision, 0) <> exp THEN RAISE EXCEPTION 'account_name_revision_conflict' USING ERRCODE='23514'; END IF;
    IF (prev.name_bn, prev.name_en, prev.name_eng_bng) = (bn, en, eb) THEN RAISE EXCEPTION 'account_name_unchanged' USING ERRCODE='23514'; END IF;
    SELECT a.account_code INTO taken FROM fin.account a
      CROSS JOIN LATERAL (SELECT x.* FROM fin.account_name x WHERE x.tenant_id = p_tenant AND x.account_id = a.id ORDER BY x.revision DESC LIMIT 1) n
     WHERE a.tenant_id = p_tenant AND a.entity_id = acc.entity_id AND a.id <> aid
       AND (fin.account_name_key(n.name_bn) = fin.account_name_key(bn) OR fin.account_name_key(n.name_en) = fin.account_name_key(en)
            OR fin.account_name_key(n.name_eng_bng) = fin.account_name_key(eb)) ORDER BY a.account_code LIMIT 1;
    IF taken IS NOT NULL THEN RAISE EXCEPTION 'account_name_in_use' USING ERRCODE='23505', DETAIL='account ' || taken; END IF;
    at := clock_timestamp();
    res := jsonb_build_object('account_name_id', nid, 'account_id', aid, 'revision', exp + 1);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'fin.account_name',nid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,act,p_idempotency_key,h,'RECORDED',w.actor_id,sc,'k189.set-account-name.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO fin.account_name (id,tenant_id,version,created_at,account_id,revision,name_bn,name_en,name_eng_bng,predecessor_id,command_receipt_id)
      VALUES (nid,p_tenant,1,at,aid,exp + 1,bn,en,eb,prev.id,rcp);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, act, 'fin.account_name', nid, h);
    RETURN QUERY SELECT nid, exp + 1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. read: the accounts of an entity, each with its name in force and the names before it
CREATE FUNCTION api.account_names(p_subject text, p_tenant uuid, p_entity uuid)
RETURNS TABLE (account_id uuid, account_code text, account_kind text, state text, names jsonb, revision bigint, history jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT x.id INTO sc FROM iam.scope_registry x WHERE x.tenant_id = p_tenant AND x.scope_kind = 'ENTITY' AND x.entity_id = p_entity
       AND x.valid_from <= statement_timestamp() AND (x.valid_to IS NULL OR statement_timestamp() < x.valid_to) AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, x.id));
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, sc), false) THEN PERFORM api._prove_scoped(p_subject, p_tenant, sc, 'SetAccountName'); END IF;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY SELECT a.id, a.account_code, a.account_kind, a.state, api._account_names(p_tenant, a.id), coalesce(n.top, 0), coalesce(n.old, '[]'::jsonb)
      FROM fin.account a LEFT JOIN LATERAL (
        SELECT max(x.revision) AS top, jsonb_agg(jsonb_build_object('revision', x.revision, 'BN', x.name_bn, 'EN', x.name_en, 'ENG_BNG', x.name_eng_bng,
                   'named_at', x.created_at, 'named_by', c.actor_id) ORDER BY x.revision DESC) AS old
          FROM fin.account_name x JOIN ops.command_receipt c ON c.tenant_id = p_tenant AND c.id = x.command_receipt_id WHERE x.tenant_id = p_tenant AND x.account_id = a.id) n ON true
     WHERE a.tenant_id = p_tenant AND a.entity_id = p_entity ORDER BY a.account_code;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('set_account_name','account_names') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 6. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('SetAccountName','NONMONETARY','set_account_name','204','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('SetAccountName','MANDATORY','{set_account_name}','204','K-189 (5): the name of an account in three languages, beside its code; append-only; synthetic only');
