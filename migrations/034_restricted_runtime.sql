-- 034: least-privilege application runtime (CR-B02-MC-CP07-RESTRICTED-RUNTIME-01 items 1, 4). LOCAL CANDIDATE, unreviewed.
-- Roles (all NOLOGIN groups; the operator creates LOGIN roles as members; none is SUPERUSER or BYPASSRLS):
--   c10_definer    internal owner of the api.* functions. It holds SELECT + a permissive RLS policy on the tables the guards read and INSERT only
--                  on the tables the native writers append to. It is NOT reachable by login, has no BYPASSRLS, and is never granted to the app.
--   c10_app_writer EXECUTE on the reviewed write/read api.* functions ONLY. No table, sequence or other function privilege.
--   c10_app_reader EXECUTE on the read-only api.* functions ONLY.
-- The migration authority stays a separate administrative role; the application never connects with it.
-- Authorization is NOT a session variable: every api.* function re-proves, relationally, the verified subject's current root membership in
-- the exact tenant/scope and a current ALLOW grant for the exact action, and the 032 guards re-prove the same facts at the write.
-- Live vs historical: a write made through api.* (current_user = c10_definer) takes its time ONLY from the database clock and is proved
-- against current authority; the function accepts no timestamp. Restore/verification (any other role) re-proves at the recorded instant.

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='c10_definer') THEN CREATE ROLE c10_definer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='c10_app_writer') THEN CREATE ROLE c10_app_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='c10_app_reader') THEN CREATE ROLE c10_app_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; END IF;
END $$;

-- ---------------------------------------------------------------- authority barrier (serialises authority/policy writes against in-flight live checks)
-- A live check (api.*, enforcement) takes the SHARED per-tenant barrier BEFORE it reads authority and holds it to COMMIT. Every write that can
-- change authority or the governing policy (grant, membership, settings publication/adoption/termination) takes the EXCLUSIVE barrier first. A
-- revocation therefore either commits before a check reads (and is seen) or waits until the checking transaction has committed (and orders after).
CREATE FUNCTION pol.authority_barrier_shared(p_tenant uuid) RETURNS void LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT pg_advisory_xact_lock_shared(hashtextextended('authority|'||lower(p_tenant::text),0)) $$;
CREATE FUNCTION pol.authority_barrier_exclusive() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN PERFORM pg_advisory_xact_lock(hashtextextended('authority|'||lower(NEW.tenant_id::text),0)); RETURN NEW; END $$;
REVOKE ALL ON FUNCTION pol.authority_barrier_shared(uuid), pol.authority_barrier_exclusive() FROM PUBLIC;
CREATE TRIGGER authority_barrier BEFORE INSERT OR UPDATE ON iam.authority_grant FOR EACH ROW EXECUTE FUNCTION pol.authority_barrier_exclusive();
CREATE TRIGGER authority_barrier BEFORE INSERT OR UPDATE ON iam.membership FOR EACH ROW EXECUTE FUNCTION pol.authority_barrier_exclusive();
CREATE TRIGGER authority_barrier BEFORE INSERT ON pol.settings_publication FOR EACH ROW EXECUTE FUNCTION pol.authority_barrier_exclusive();
CREATE TRIGGER authority_barrier BEFORE INSERT ON pol.settings_adoption FOR EACH ROW EXECUTE FUNCTION pol.authority_barrier_exclusive();

-- ---------------------------------------------------------------- definer: read where the guards read, insert only where the writers append
-- Only CORE 10 schemas: a hosted platform (e.g. Supabase auth/storage/realtime) has its own RLS tables, which the definer must never reach.
DO $$ DECLARE r record; s text; w text; BEGIN
    FOR s IN SELECT DISTINCT n.nspname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='r' AND c.relrowsecurity AND n.nspname IN ('api','aud','iam','int','ops','org','pol','pro','sas') LOOP
        EXECUTE format('GRANT USAGE ON SCHEMA %I TO c10_definer',s);
        EXECUTE format('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA %I TO c10_definer',s);
    END LOOP;
    FOR r IN SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='r' AND c.relrowsecurity AND n.nspname IN ('api','aud','iam','int','ops','org','pol','pro','sas') LOOP
        EXECUTE format('GRANT SELECT ON %I.%I TO c10_definer',r.nspname,r.relname);
        EXECUTE format('CREATE POLICY c10_definer_select ON %I.%I FOR SELECT TO c10_definer USING (true)',r.nspname,r.relname);
    END LOOP;
    FOREACH w IN ARRAY ARRAY['pol.approval_settings_version','pol.approval_settings_audit','pol.action_subject_kind','pol.settings_publication','pol.settings_adoption','pol.policy_version','iam.scope_decision'] LOOP
        EXECUTE format('GRANT INSERT ON %s TO c10_definer',w);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (true)',w);
    END LOOP;
    -- The guard functions were written for a superuser caller (row_security=off). A non-bypass role would ERROR on that setting; the
    -- definer's own narrow policies above are what let them read, so the setting is reset (the functions stay SECURITY INVOKER).
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proconfig::text LIKE '%row_security=off%' AND n.nspname NOT LIKE 'pg\_%' LOOP
        EXECUTE format('ALTER FUNCTION %s RESET row_security',r.sig);
    END LOOP;
END $$;

-- Deferred constraint triggers fire at COMMIT as the committing role. The two settings-audit pairing checks are fixed read-only existence
-- queries; they run as the definer (owner c10_definer, pinned search_path) so the application role needs no read privilege on those tables.
-- This is the ONLY SECURITY DEFINER use outside api.*, it is limited to these two functions, and neither takes caller input beyond NEW.
GRANT CREATE ON SCHEMA pol TO c10_definer;
ALTER FUNCTION pol.require_settings_audit() SECURITY DEFINER SET search_path=pg_catalog, pg_temp;
ALTER FUNCTION pol.require_settings_audit_matches() SECURITY DEFINER SET search_path=pg_catalog, pg_temp;
ALTER FUNCTION pol.require_settings_audit() OWNER TO c10_definer;
ALTER FUNCTION pol.require_settings_audit_matches() OWNER TO c10_definer;
REVOKE CREATE ON SCHEMA pol FROM c10_definer;

-- ---------------------------------------------------------------- live vs historical authority (item 4)
CREATE OR REPLACE FUNCTION pol.settings_authority_ok(p_tenant uuid, p_scope uuid, p_principal uuid, p_decision uuid, p_action text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE d iam.scope_decision%ROWTYPE;
BEGIN
    IF current_user='c10_definer' THEN PERFORM pol.authority_barrier_shared(p_tenant); END IF; -- LIVE: serialise against concurrent revocation first
    SELECT * INTO d FROM iam.scope_decision WHERE tenant_id=p_tenant AND id=p_decision;
    IF NOT FOUND OR NOT d.allowed OR d.principal_id<>p_principal OR d.scope_id<>p_scope OR d.action_key<>p_action OR d.decided_at>p_at THEN RETURN false; END IF;
    IF NOT pol.authorized_at(p_tenant,p_principal,p_scope,p_action,p_at) THEN RETURN false; END IF;
    IF current_user='c10_definer' THEN
        -- LIVE write (only the api.* functions run as this role): the instant must be the database's own, within seconds of now, never future;
        -- authority is re-proved at the current database time under the barrier.
        IF p_at > clock_timestamp() OR p_at < clock_timestamp() - interval '5 seconds' OR d.decided_at < clock_timestamp() - interval '5 seconds' THEN RETURN false; END IF;
        IF NOT pol.authorized_at(p_tenant,p_principal,p_scope,p_action,clock_timestamp()) THEN RETURN false; END IF;
    END IF;
    RETURN true; -- any other role is migration/restore/verification: the record is re-proved at its own observation instant (historical)
END $$;
REVOKE ALL ON FUNCTION pol.settings_authority_ok(uuid,uuid,uuid,uuid,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.settings_authority_ok(uuid,uuid,uuid,uuid,text,timestamptz), pol.micros_to_ts(text), pol.authority_barrier_shared(uuid), pol.authority_barrier_exclusive() TO c10_definer;

-- ---------------------------------------------------------------- api.* (the ONLY surface of the application roles)
CREATE SCHEMA api AUTHORIZATION c10_definer;
REVOKE ALL ON SCHEMA api FROM PUBLIC;
GRANT USAGE ON SCHEMA api TO c10_app_writer, c10_app_reader;

-- Verified-subject authority proof: exactly one current root membership in the exact tenant/scope AND a current root ALLOW grant fact for the
-- exact action, read under the shared authority barrier. Internal (no application EXECUTE).
CREATE FUNCTION api._prove(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS TABLE (principal_id uuid, membership_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    IF p_subject IS NULL OR length(p_subject)=0 OR p_tenant IS NULL OR p_scope IS NULL OR p_action IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    RETURN QUERY SELECT m.principal_id, m.membership_id FROM iam.current_root_membership(p_subject,p_tenant,p_scope) m
      WHERE iam.root_grant_fact(p_subject,p_tenant,p_scope,p_action)='ROOT_ALLOW_FACT';
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION api._prove(text,uuid,uuid,text) FROM PUBLIC;

-- Any settings authority at all (used to gate reads): one of the six approval_settings.* actions.
CREATE FUNCTION api._any_settings(p_subject text, p_tenant uuid, p_scope uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a text;
BEGIN
    FOREACH a IN ARRAY ARRAY['approval_settings.read','approval_settings.propose','approval_settings.withdraw','approval_settings.publish','approval_settings.adopt','approval_settings.register_action'] LOOP
        BEGIN PERFORM api._prove(p_subject,p_tenant,p_scope,a); RETURN; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION api._any_settings(text,uuid,uuid) FROM PUBLIC;

-- Produces the ALLOW decision for the verified subject and an approval_settings.* action at DATABASE time. Returns the observation instant.
CREATE FUNCTION api.authorize(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS TABLE (actor_id uuid, authority_decision_id uuid, observed_at text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE who record; at timestamptz:=clock_timestamp(); new_id uuid:=gen_random_uuid();
BEGIN
    IF p_action NOT LIKE 'approval\_settings.%' THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO who FROM api._prove(p_subject,p_tenant,p_scope,p_action);
    INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
      VALUES (new_id,p_tenant,1,at,at,who.principal_id,who.membership_id,p_scope,p_action,true,'NATIVE_PRODUCER',NULL,at);
    RETURN QUERY SELECT who.principal_id, new_id, ((extract(epoch FROM at)*1000000)::bigint)::text;
END $$;

CREATE FUNCTION api.settings_versions(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_lock boolean) RETURNS SETOF pol.approval_settings_version
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    IF p_lock THEN PERFORM pg_advisory_xact_lock(hashtextextended('approval-settings|'||lower(p_tenant::text)||'|'||lower(p_scope::text)||'|'||p_action,0)); END IF;
    RETURN QUERY SELECT * FROM pol.approval_settings_version WHERE tenant_id=p_tenant AND scope_id=p_scope AND action_key=p_action ORDER BY version_no;
END $$;

CREATE FUNCTION api.settings_derive(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_at_micros text) RETURNS TABLE (subject_kind text, base_policy_version_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    RETURN QUERY SELECT (SELECT k.subject_kind FROM pol.action_subject_kind k WHERE k.tenant_id=p_tenant AND k.action_key=p_action),
                        (SELECT e.policy_version_id FROM pol.effective_approval_settings(p_tenant,p_scope,p_action,pol.micros_to_ts(p_at_micros)) e);
END $$;

-- Appends one version + its audit row. The decision must be one api.authorize produced for THIS subject within seconds; the instant is the decision's.
CREATE FUNCTION api.settings_append(p_subject text, p_version jsonb, p_audit jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE v pol.approval_settings_version; a pol.approval_settings_audit; d iam.scope_decision; act text;
BEGIN
    v:=jsonb_populate_record(NULL::pol.approval_settings_version,p_version); a:=jsonb_populate_record(NULL::pol.approval_settings_audit,p_audit);
    SELECT * INTO d FROM iam.scope_decision WHERE tenant_id=v.tenant_id AND id=v.authority_decision_id;
    act:=CASE v.state WHEN 'PROPOSED' THEN 'approval_settings.propose' ELSE 'approval_settings.withdraw' END;
    IF NOT FOUND OR d.action_key<>act OR d.scope_id<>v.scope_id OR d.principal_id<>v.actor_id OR a.actor_id<>v.actor_id OR a.version_id<>v.id OR a.tenant_id<>v.tenant_id
       OR d.decided_at<>pol.micros_to_ts(v.observed_at) OR a.observed_at<>v.observed_at THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM 1 FROM api._prove(p_subject,v.tenant_id,v.scope_id,act) p WHERE p.principal_id=v.actor_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    INSERT INTO pol.approval_settings_version SELECT v.*; INSERT INTO pol.approval_settings_audit SELECT a.*;
END $$;

CREATE FUNCTION api.register_action(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_kind text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record;
BEGIN
    SELECT * INTO w FROM api.authorize(p_subject,p_tenant,p_scope,'approval_settings.register_action');
    INSERT INTO pol.action_subject_kind (tenant_id,action_key,scope_id,subject_kind,actor_id,authority_decision_id,observed_at) VALUES (p_tenant,p_action,p_scope,p_kind,w.actor_id,w.authority_decision_id,w.observed_at);
END $$;

CREATE FUNCTION api.publish_settings(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_settings_version uuid, p_approval uuid, p_rule_definition uuid, p_proof uuid,
    p_effective_from timestamptz, p_effective_to timestamptz, p_schema_version text) RETURNS TABLE (publication_id uuid, policy_version_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; sv pol.approval_settings_version; pid uuid:=gen_random_uuid(); pub uuid:=gen_random_uuid(); at timestamptz:=clock_timestamp(); def jsonb;
BEGIN
    SELECT * INTO w FROM api.authorize(p_subject,p_tenant,p_scope,'approval_settings.publish');
    SELECT * INTO sv FROM pol.approval_settings_version WHERE tenant_id=p_tenant AND id=p_settings_version AND scope_id=p_scope AND action_key=p_action;
    IF NOT FOUND OR sv.state<>'PROPOSED' THEN RAISE EXCEPTION 'settings_version_unknown' USING ERRCODE='23514'; END IF;
    def:=jsonb_build_object('family','POLICY','schema_version',p_schema_version,'artifact_hash',sv.artifact_hash,'effective_from',to_char(p_effective_from AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'parameters',jsonb_build_object('policy_kind','approval_settings:'||p_settings_version,'scope_id',p_scope,'handler_key','approval.route','rule_definition_id',p_rule_definition,'proof_id',p_proof));
    INSERT INTO pol.policy_version (id,tenant_id,version,created_at,updated_at,scope_id,policy_kind,definition,effective_from,effective_to,proof_ref,proof_ref_kind,publication_approval_id)
      VALUES (pid,p_tenant,1,at,at,p_scope,'approval_settings:'||p_settings_version,def,p_effective_from,p_effective_to,p_proof,'aud.evidence_receipt',p_approval);
    INSERT INTO pol.settings_publication (id,tenant_id,scope_id,action_key,settings_version_id,policy_version_id,proposal_digest,artifact_hash,actor_id,authority_decision_id,observed_at)
      VALUES (pub,p_tenant,p_scope,p_action,p_settings_version,pid,sv.proposal_digest,sv.artifact_hash,w.actor_id,w.authority_decision_id,w.observed_at);
    RETURN QUERY SELECT pub,pid;
END $$;

CREATE FUNCTION api.adopt_settings(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_publication uuid) RETURNS TABLE (adoption_id uuid, assignment_digest text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; p pol.settings_publication; new_id uuid:=gen_random_uuid(); dig text;
BEGIN
    SELECT * INTO w FROM api.authorize(p_subject,p_tenant,p_scope,'approval_settings.adopt');
    SELECT * INTO p FROM pol.settings_publication WHERE tenant_id=p_tenant AND id=p_publication AND scope_id=p_scope AND action_key=p_action;
    IF NOT FOUND THEN RAISE EXCEPTION 'settings_publication_unknown' USING ERRCODE='23514'; END IF;
    dig:=encode(sha256(convert_to(p.policy_version_id||'|'||p_scope||'|'||p_action||'|'||p.proposal_digest,'UTF8')),'hex');
    INSERT INTO pol.settings_adoption (id,tenant_id,scope_id,action_key,publication_id,assigned_scope_id,assignment_digest,adopted_by,authority_decision_id,observed_at)
      VALUES (new_id,p_tenant,p_scope,p_action,p_publication,p_scope,dig,w.actor_id,w.authority_decision_id,w.observed_at);
    RETURN QUERY SELECT new_id,dig;
END $$;

CREATE FUNCTION api.effective_settings(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_at timestamptz)
RETURNS TABLE (settings_version_id uuid, version_no integer, policy_version_id uuid, parameters jsonb, proposal_digest text, assignment_digest text, adoption_id uuid,
               rule_definition_id uuid, proof_ref uuid, definition_hash text, effective_from timestamptz, effective_to timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    RETURN QUERY SELECT e.settings_version_id,e.version_no,e.policy_version_id,e.parameters,e.proposal_digest,e.assignment_digest,e.adoption_id,
        pv.rule_definition_id,pv.proof_ref,pv.definition_hash::text,pv.effective_from,pv.effective_to
      FROM pol.effective_approval_settings(p_tenant,p_scope,p_action,p_at) e JOIN pol.policy_version pv ON pv.tenant_id=p_tenant AND pv.id=e.policy_version_id;
END $$;

CREATE FUNCTION api.workspaces(p_subject text) RETURNS TABLE (tenant_id uuid, scope_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
    SELECT DISTINCT m.tenant_id, m.scope_id FROM iam.principal p JOIN iam.membership m ON m.principal_id=p.id
      CROSS JOIN LATERAL iam.current_root_membership(p.auth_subject,m.tenant_id,m.scope_id) AS c
     WHERE p.auth_subject=p_subject AND p.state='ACTIVE' ORDER BY m.tenant_id, m.scope_id
$$;

CREATE FUNCTION api.action_subject_kind(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    RETURN (SELECT k.subject_kind FROM pol.action_subject_kind k WHERE k.tenant_id=p_tenant AND k.action_key=p_action);
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer',r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer',r.sig); END IF;
        IF r.proname IN ('settings_versions','settings_derive','effective_settings','workspaces','action_subject_kind') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_reader',r.sig); END IF;
    END LOOP;
END $$;
