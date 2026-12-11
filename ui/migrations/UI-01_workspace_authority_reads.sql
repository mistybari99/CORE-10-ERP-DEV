-- UI-01 (PROVISIONAL, UNNUMBERED: the Lead assigns the migration number at integration). CORE 10 UI thread, slice B02-A.
-- Read-only functions for the workspace screens: workspace status, the caller's OWN authority, and the staff/authority list.
-- Rules kept from the B02 readers (037, 047): every reader is SECURITY DEFINER owned by c10_definer, requires the 040 per-transaction
-- provider-signed subject binding, runs under READ COMMITTED, writes nothing, re-proves the caller's current membership or grant for the
-- exact tenant/scope, and is executable only by c10_app_writer. A refused read raises 42501 'authority held' (no existence oracle).
-- Reads are exact-scope only (R-08 inheritance OFF, B03 DoD 4); nothing here creates, widens or implies authority.

-- Display facts of one listed workspace. Gate: the caller's current tenant-root membership (iam._tenant_actor, as the 048 writers) is at
-- exactly this scope.
-- synthetic: this database carries a live synthetic isolation marker (044 sas.live_synthetic_marker over 039); the screens then show the
-- DEMO banner. The marker is the database's own fact, never a browser or request claim.
-- MC04 DEMO-ENV-r1 (2026-12-11 §8): the environment fields by their ruled names, from the same server fact (environment_kind DEMO only
-- under the live marker, else UNVERIFIED; production, outbound and operational activation are always false here). Until the Lead's
-- DEMO-ENV-r1 registry exists the live marker is the only source; the console refuses every command without it (UI-06).
CREATE FUNCTION api.ui_workspace_status(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (tenant_id uuid, scope_id uuid, tenant_name text, tenant_state text, tenant_version bigint, scope_kind text, synthetic boolean,
               environment_kind text, synthetic_scope boolean, production_allowed boolean, outbound_allowed boolean, operational_activation boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam._tenant_actor(p_subject, p_tenant) a WHERE a.root_id=p_scope AND a.principal_id IS NOT NULL) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    RETURN QUERY SELECT t.id, s.id, t.name::text, t.state::text, t.version::bigint, s.scope_kind::text,
           sas.live_synthetic_marker() IS NOT NULL,
           CASE WHEN sas.live_synthetic_marker() IS NOT NULL THEN 'DEMO' ELSE 'UNVERIFIED' END, sas.live_synthetic_marker() IS NOT NULL, false, false, false
      FROM sas.tenant t JOIN iam.scope_registry s ON s.tenant_id=t.id AND s.id=p_scope WHERE t.id=p_tenant;
END $$;

-- The caller's OWN authority facts for the action keys a screen shows (at most 64). Each fact is computed by the same resolver the writers
-- use (iam.resolve_scope_fact), so a control shown as available is exactly what the writer would admit at this instant; every write is
-- still re-authorized by its own api.* function. valid_to is the earliest end of the caller's own current exact-scope ALLOW grants.
-- Gate: the caller is a current member of the tenant (a non-member gets 42501, never a list of NOT_A_MEMBER facts).
CREATE FUNCTION api.ui_my_authority(p_subject text, p_tenant uuid, p_scope uuid, p_actions text[])
RETURNS TABLE (action_key text, fact text, allowed boolean, valid_to timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; k text; f record; at timestamptz;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR p_actions IS NULL OR cardinality(p_actions) NOT BETWEEN 1 AND 64
       OR EXISTS (SELECT FROM unnest(p_actions) x WHERE x IS NULL OR x COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$') THEN
        RAISE EXCEPTION 'ui_read_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT * INTO a FROM iam._tenant_actor(p_subject, p_tenant) LIMIT 1;
    IF a.principal_id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    at := clock_timestamp();
    FOR k IN SELECT DISTINCT x FROM unnest(p_actions) x ORDER BY 1 LOOP
        SELECT * INTO f FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, k);
        RETURN QUERY SELECT k, f.fact, f.fact IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT'),
            (SELECT min(g.valid_to) FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.membership_id=a.membership_id AND g.action_key=k
                AND g.scope_id=p_scope AND g.effect='ALLOW' AND g.revoked_at IS NULL AND g.valid_from<=at AND (g.valid_to IS NULL OR at<g.valid_to));
    END LOOP;
END $$;

-- Staff and authority of one workspace: memberships, grants (current, future, ended) and the grantable-action registry (for the grant form).
-- Gate: the caller holds a current ALLOW fact for GrantAuthority OR RevokeAuthority at exactly this scope. Rows carry ids and terms only;
-- the provider subject (login identity) of a member is never returned. At most 500 rows of each kind, newest first.
CREATE FUNCTION api.ui_staff_authority(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, principal_id uuid, membership_id uuid, scope_id uuid, action_key text, effect text, delegable boolean,
               parent_grant_id uuid, valid_from timestamptz, valid_to timestamptz, ended_at timestamptz, state text, subject_kind text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE g1 record; g2 record;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT * INTO g1 FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, 'GrantAuthority');
    SELECT * INTO g2 FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, 'RevokeAuthority');
    IF coalesce(g1.fact,'') NOT IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT')
       AND coalesce(g2.fact,'') NOT IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    RETURN QUERY (SELECT 'MEMBER'::text, m.id, m.principal_id, m.id, m.scope_id, NULL::text, NULL::text, NULL::boolean, NULL::uuid,
                         m.valid_from, m.valid_to, NULL::timestamptz, m.state::text, NULL::text
                    FROM iam.membership m WHERE m.tenant_id=p_tenant AND m.scope_id=p_scope ORDER BY m.created_at DESC, m.id LIMIT 500);
    RETURN QUERY (SELECT 'GRANT'::text, g.id, m.principal_id, g.membership_id, g.scope_id, g.action_key::text, g.effect::text, gt.delegable, g.parent_grant_id,
                         g.valid_from, g.valid_to, g.revoked_at,
                         CASE WHEN g.revoked_at IS NOT NULL THEN 'REVOKED' WHEN g.valid_to IS NOT NULL AND g.valid_to<=clock_timestamp() THEN 'EXPIRED'
                              WHEN g.valid_from>clock_timestamp() THEN 'FUTURE' ELSE 'CURRENT' END, NULL::text
                    FROM iam.authority_grant g JOIN iam.membership m ON m.tenant_id=g.tenant_id AND m.id=g.membership_id
                         LEFT JOIN iam.grant_terms gt ON gt.tenant_id=g.tenant_id AND gt.grant_id=g.id
                   WHERE g.tenant_id=p_tenant AND g.scope_id=p_scope ORDER BY g.created_at DESC, g.id LIMIT 500);
    RETURN QUERY SELECT 'ACTION'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, x.action_key::text, NULL::text, NULL::boolean, NULL::uuid,
                        NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, x.state::text, x.subject_kind::text
                   FROM iam.grantable_action x ORDER BY x.action_key;
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('ui_workspace_status','ui_my_authority','ui_staff_authority') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
    END LOOP;
END $$;
