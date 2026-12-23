-- PROVISIONAL NUMBER (CLAUDE-DUET-MST-BUILD-01, issue #381, Owner directive BUILD RESUMPTION 01, 2026-12-22). The number 113 only makes this
-- draft contiguous with canonical 16bcee2 (ledger ends at 112) so it can be tested alone; it is NOT reserved. The integrator assigns the real
-- number at local rehearsal on the Migration numbers issue #113 (it lands after #337/#378/#379 (113) and #248 (114) and the 115..133 drafts).
-- The suite finds the file by name (NNN_ui_hierarchy_places.sql), so renumbering needs no test change. Creates three new functions; replaces,
-- drops and changes nothing (no applied migration and no existing function is touched).
--
-- What it is: the "hierarchy_places" read proposed by CODEX-ENGINE-01 on #381 (2026-12-22 08:48Z): the businesses and sites the caller may
-- navigate to, filtered by the server, for the business/site selector. It is a separate read beside 074 api.ui_business_hierarchy (UI-09),
-- whose row contract and gate are not changed.
--
-- Contract (one jsonb object, the route returns it as the 200 body):
--   {tenant_id, scope_id, as_of, complete, rows:[{kind, id, scope_id, parent_id, label, subkind, state, effective_from, context_only}]}
--   as_of           server time of the read, UTC, 'YYYY-MM-DDTHH:MI:SS.ffffffZ'.
--   complete        true only for the proven full list of the tenant at the tenant root without truncation; false otherwise, and then no
--                   workspace total may be inferred from the rows. The read returns no count or total of anything.
--   BUSINESS row    id = org.business.id, parent_id NULL, scope_id = its current BUSINESS registry scope, label = business name,
--                   subkind = its profile key, state = business state, effective_from = first BUSINESS registry valid_from (as 074).
--   SITE row        id = org.site.id, parent_id = its business id when that business is also returned (navigable or as context), else NULL;
--                   scope_id = its current SITE registry scope, label = site name, subkind = site kind (SHOP, BRANCH, FACTORY, SHOWROOM,
--                   WAREHOUSE, ... as stored), state = the 042 site lifecycle state (ACTIVE / PAUSED / CLOSED), effective_from = site's.
--   context row     kind BUSINESS, context_only = true: the parent business of a returned site, shown only when its disclosure is authorized,
--                   with id and label only (scope_id, subkind, state, effective_from NULL): never navigable, no totals.
--   Only scopes current now whose whole 051 scope chain is current are returned (a site of a closed or moved business is not).
--   rows are ordered businesses first, then sites, each by label (COLLATE "C") then id; at most 500 rows (then complete = false).
--
-- Who may read, and what (decided on every call; nothing is cached):
--   The requested scope (p_scope) must be a current TENANT, BUSINESS or SITE scope of p_tenant with its whole chain current; ENTITY and
--   LOCATION scopes and anything else are refused 42501 'authority held' (no existence oracle).
--   OWNER (approved: Center H-21.12 / Owner E-123, the predicate of #248 api._ui_owner_reads): the principal the tenant was created for
--   (sas.tenant.bootstrap_principal_id) while it holds the tenant's current ACTIVE root membership (048 iam._tenant_actor: ACTIVE principal,
--   ACTIVE tenant, exactly one current ACTIVE root membership), checked under the tenant's shared authority barrier. At the TENANT scope
--   every business and site (complete = true); at a BUSINESS scope that business and its sites; at a SITE scope that site, with its
--   business as a context-only row. He needs no action grant. Reading gives no writing: every writer re-proves its own action.
--   STAFF (everyone else): FAIL CLOSED. CODEX-ENGINE-01 found no approved staff hierarchy-read entitlement in 074/114 and Control has not
--   approved the staff read predicate (#381). So every caller who is not the Owner is refused 42501 'authority held', whatever grants he
--   holds: no new action key or grant is created, and read access is not inferred from a writer grant, a PLACE / work context or
--   SwitchContext selection, a sibling, or a displayed parent. ADMISSION CONDITION AC-381-1 (open): Control names the staff predicate (which
--   existing proof, at which scope, admits a staff member to read a business or a site, and whether its parent label may be disclosed).
--   It is then one change in this function: compute the caller's readable scopes and disclosable parents and pass them to
--   api._hp_rows, which already enforces the row rules below (proven by the suite through the private function).
--
-- Row rules (api._hp_rows, private): a row is returned only for a scope in the readable set; a site's parent is returned only when the
-- business is readable or in the disclosable set (then as context_only); a sibling site of a readable site is never added; a readable
-- BUSINESS scope does not add its sites by itself (the caller computes descendants); scopes of another tenant are never returned.
--
-- Same rules as UI-01..UI-14 (074, 109): SECURITY DEFINER owned by c10_definer, 040 subject binding first, READ COMMITTED, writes nothing,
-- EXECUTE for c10_app_writer only, refusal 42501 'authority held'. The audit tenant context (049 H2) is set for the read and restored.
-- Rows carry no provider subject, payload hash, idempotency key, setup key, code or evidence.
-- Not here (other lanes): the route op /api/v1/workspace/hierarchy_places, its strict input (only {} accepted) and its catalog entry
-- (src/workspace-console-*.ts, L4 codex-connector, H-21.15); the selector (L3 codex-screens); CI wiring and the K-3 slice (L0).
-- Tests: tests/ui-hierarchy-places-postgres.mjs.

-- The tenant's root Owner (same predicate as #248 api._ui_owner_reads, without the scope argument; kept separate so this read does not
-- depend on the order in which #248 lands). Called only inside the definer context of the read. Writes nothing.
CREATE FUNCTION api._hp_owner(p_subject text, p_tenant uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._require_bound_subject(p_subject);   -- direct guard first (CODEX-ENGINE-01 note on #389: verified-only subject census)
    IF p_tenant IS NULL THEN RETURN false; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    RETURN EXISTS (SELECT FROM iam._tenant_actor(p_subject, p_tenant) a
                     JOIN sas.tenant t ON t.id=p_tenant AND t.bootstrap_principal_id=a.principal_id
                    WHERE a.principal_id IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION api._hp_owner(text, uuid) FROM PUBLIC;
ALTER FUNCTION api._hp_owner(text, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._hp_owner(text, uuid) TO c10_definer;

-- Rows for an already authorized set of scopes. p_read: registry scope ids the caller may navigate to (BUSINESS or SITE; others ignored).
-- p_context: BUSINESS registry scope ids whose name may be shown as the parent of a returned site. p_limit: at most this many rows (1..1000).
-- Private: not executable by the app role.
-- Currency is decided in one pass (review N-1 of #389, query cost): a BUSINESS scope is current when it is its business's current scope
-- (012 org.current_business_scope: ACTIVE tenant with a current root, current ENTITY scope, ACTIVE business, current period), one call per
-- requested business scope; a SITE scope is current when its registry period is current and its (entity, business) has a current BUSINESS
-- scope. That is exactly the chain 051 iam.scope_chain proves for BUSINESS and SITE, without one plpgsql call per row.
CREATE FUNCTION api._hp_rows(p_tenant uuid, p_read uuid[], p_context uuid[], p_limit integer)
RETURNS TABLE (kind text, id uuid, scope_id uuid, parent_id uuid, label text, subkind text, state text, effective_from timestamptz, context_only boolean)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE at timestamptz := statement_timestamp();
BEGIN
    IF p_tenant IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 THEN RETURN; END IF;
    RETURN QUERY
      WITH req AS (SELECT DISTINCT x.sid, x.ctx FROM (SELECT u AS sid, false AS ctx FROM unnest(coalesce(p_read, '{}'::uuid[])) u
                                                  UNION ALL SELECT u, true FROM unnest(coalesce(p_context, '{}'::uuid[])) u) x WHERE x.sid IS NOT NULL),
           reg AS (SELECT r.*, q.ctx FROM req q JOIN iam.scope_registry r ON r.tenant_id=p_tenant AND r.id=q.sid
                    WHERE r.scope_kind IN ('BUSINESS','SITE') AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to)),
           curb AS MATERIALIZED (   -- current BUSINESS scopes among the requested ones and the parents of the requested sites
             SELECT DISTINCT r.id, r.entity_id, r.business_id FROM iam.scope_registry r
              WHERE r.tenant_id=p_tenant AND r.scope_kind='BUSINESS'
                AND (r.entity_id, r.business_id) IN (SELECT g.entity_id, g.business_id FROM reg g)
                AND r.id = org.current_business_scope(p_tenant, r.entity_id, r.business_id)),
           nb AS (SELECT g.* FROM reg g JOIN curb c ON c.id=g.id WHERE g.scope_kind='BUSINESS' AND NOT g.ctx),
           ns AS (SELECT g.* FROM reg g WHERE g.scope_kind='SITE' AND NOT g.ctx
                     AND EXISTS (SELECT FROM curb c WHERE (c.entity_id, c.business_id)=(g.entity_id, g.business_id))),
           cb AS (SELECT g.* FROM reg g JOIN curb c ON c.id=g.id WHERE g.scope_kind='BUSINESS' AND g.ctx
                     AND NOT EXISTS (SELECT FROM nb WHERE nb.business_id=g.business_id)
                     AND EXISTS (SELECT FROM ns WHERE ns.business_id=g.business_id)),
           first_from AS (SELECT x.business_id, min(x.valid_from) AS ef FROM iam.scope_registry x
                           WHERE x.tenant_id=p_tenant AND x.scope_kind='BUSINESS' AND x.business_id IN (SELECT nb.business_id FROM nb)
                           GROUP BY x.business_id),
           out AS (
             SELECT 'BUSINESS'::text AS k, b.id AS i, r.id AS sc, NULL::uuid AS par, b.name::text AS lbl, v.profile_key::text AS sub,
                    b.state::text AS st, f.ef AS ef, false AS ctx, 0 AS lvl
               FROM nb r JOIN org.business b ON b.tenant_id=p_tenant AND b.id=r.business_id
               LEFT JOIN pro.profile_version v ON v.id=b.profile_version_id
               LEFT JOIN first_from f ON f.business_id=b.id
             UNION ALL
             SELECT 'BUSINESS', b.id, NULL::uuid, NULL::uuid, b.name::text, NULL::text, NULL::text, NULL::timestamptz, true, 0
               FROM cb r JOIN org.business b ON b.tenant_id=p_tenant AND b.id=r.business_id
             UNION ALL
             SELECT 'SITE', s.id, r.id,
                    CASE WHEN EXISTS (SELECT FROM nb WHERE nb.business_id=s.business_id) OR EXISTS (SELECT FROM cb WHERE cb.business_id=s.business_id)
                         THEN s.business_id END,
                    s.name::text, s.site_kind::text,
                    CASE l.kind WHEN 'PAUSE' THEN 'PAUSED' WHEN 'CLOSE' THEN 'CLOSED' ELSE 'ACTIVE' END, s.effective_from, false, 1
               FROM ns r JOIN org.site s ON s.tenant_id=p_tenant AND s.id=r.site_id AND s.business_id=r.business_id
               LEFT JOIN LATERAL (SELECT x.kind FROM org.site_lifecycle x WHERE x.tenant_id=p_tenant AND x.site_id=s.id ORDER BY x.seq DESC LIMIT 1) l ON true)
      SELECT o.k, o.i, o.sc, o.par, o.lbl, o.sub, o.st, o.ef, o.ctx FROM out o ORDER BY o.lvl, o.lbl COLLATE "C", o.i LIMIT p_limit;
END $$;
REVOKE ALL ON FUNCTION api._hp_rows(uuid, uuid[], uuid[], integer) FROM PUBLIC;
ALTER FUNCTION api._hp_rows(uuid, uuid[], uuid[], integer) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._hp_rows(uuid, uuid[], uuid[], integer) TO c10_definer;

CREATE FUNCTION api.ui_hierarchy_places(p_subject text, p_tenant uuid, p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); k text; s iam.scope_registry; at timestamptz;
        rd uuid[] := '{}'; cx uuid[] := '{}'; full_list boolean := false; n integer; body jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- Owner only (AC-381-1: the staff predicate is not approved, so staff fail closed). Rechecked on every call under the shared barrier.
    IF NOT api._hp_owner(p_subject, p_tenant) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT c.scope_kind INTO k FROM iam.scope_chain(p_tenant, p_scope) c WHERE c.depth=0;
    IF k IS NULL OR k NOT IN ('TENANT','BUSINESS','SITE') THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO s FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_scope;
    PERFORM api._aud_context(p_tenant);
    at := statement_timestamp();
    IF k='TENANT' THEN
        rd := ARRAY(SELECT r.id FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind IN ('BUSINESS','SITE')
                       AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to));
        full_list := true;
    ELSIF k='BUSINESS' THEN
        rd := ARRAY[s.id] || ARRAY(SELECT r.id FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='SITE'
                       AND r.entity_id=s.entity_id AND r.business_id=s.business_id AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to));
    ELSE
        rd := ARRAY[s.id];
        cx := ARRAY(SELECT c.scope_id FROM iam.scope_chain(p_tenant, p_scope) c WHERE c.scope_kind='BUSINESS');
    END IF;
    -- 501 rows asked, at most 500 returned: complete only when nothing was cut (review N-3); one call of the row builder
    SELECT coalesce(max(q.total), 0)::integer,
           coalesce(jsonb_agg(jsonb_build_object('kind', q.kind, 'id', q.id, 'scope_id', q.scope_id, 'parent_id', q.parent_id,
               'label', q.label, 'subkind', q.subkind, 'state', q.state,
               'effective_from', to_char(q.effective_from AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), 'context_only', q.context_only)
               ORDER BY q.o) FILTER (WHERE q.o <= 500), '[]'::jsonb)
      INTO n, body
      FROM (SELECT h.*, count(*) OVER () AS total
              FROM api._hp_rows(p_tenant, rd, cx, 501) WITH ORDINALITY h(kind, id, scope_id, parent_id, label, subkind, state, effective_from,
                                                                          context_only, o)) q;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('tenant_id', p_tenant, 'scope_id', p_scope,
                              'as_of', to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                              'complete', full_list AND n <= 500, 'rows', body);
END $$;
ALTER FUNCTION api.ui_hierarchy_places(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_hierarchy_places(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_hierarchy_places(text, uuid, uuid) TO c10_app_writer;
COMMENT ON FUNCTION api.ui_hierarchy_places(text, uuid, uuid) IS
  'Read only (#381 hierarchy_places): businesses and sites the caller may navigate to; Owner only until AC-381-1 (staff predicate) is approved.';
