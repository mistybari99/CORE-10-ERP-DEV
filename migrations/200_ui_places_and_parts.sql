-- 200 (PROVISIONAL number; lane L4, C10-CONNECT). Who is not the Owner reaches the home of his business, and a list of people says who they are (Center H-21.38 (1), (5)).
-- Read only: no table, grant, hold or registry row changes here.
--   * api.ui_business_hierarchy (114): until now only the Owner and whoever may open or change a shop got an answer, so the clerk and the approver had no list to open the
--     home of the business from. Now also whoever holds a right in a business gets the businesses, their legal entities and the sites where he
--     holds it, and nothing else: no places inside a site, no profiles, no papers. A right at the root is a right in every business, so it counts too, unless it is only about running the workspace. Everybody who got an answer before gets the same one.
--   * api.ui_staff_authority (114): a new last column, part, on the rows of members: OWNER, APPROVER, CLERK, REGISTRAR, CHECKER or MEMBER (api._ui_parts, 197), because people
--     have no names here. A new column needs the function made anew: same arguments, owner and grants. No row and no other column changes.
--   * api.ui_b04_treasury (114): the row of an approval says what was asked: legal entity, period, purpose, budget, customer and the dates. They were empty; the document of 134 has them.
-- K-3: the replaced bodies are checked by hash first. Renumbering: the file name, the '200' in the messages and the numbers in the comments.
-- Tests: tests/app-places-and-parts.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_business_hierarchy(text,uuid,uuid)')) IS DISTINCT FROM '8f44547e44c579b1a3751976c30ef084286cccb1d0c53c53537eacbefe461dc7' THEN
        RAISE EXCEPTION '200 base differs from the reviewed body of api.ui_business_hierarchy (114)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_staff_authority(text,uuid,uuid)')) IS DISTINCT FROM '205111c053a0f329714f53c8d89070f653758347bf34cf708a066db33ccb27d3' THEN
        RAISE EXCEPTION '200 base differs from the reviewed body of api.ui_staff_authority (114)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_b04_treasury(text,uuid,uuid)')) IS DISTINCT FROM '796ac8da22c1aa603df18931d313afa9be483196197aedbffc600911e17eb296' THEN
        RAISE EXCEPTION '200 base differs from the reviewed body of api.ui_b04_treasury (114)' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._ui_parts(uuid,uuid[])') IS NULL OR to_regclass('pol.effect_subject') IS NULL THEN
        RAISE EXCEPTION '200 requires the home of a business (197) and the documents of requests (134)' USING ERRCODE='55000'; END IF;
END $check$;

-- the places of the signed-in member's current rights: any right given at a company, a business, a shop or a place in it, and any right given at the root of the workspace,
-- which is a right in every business, but for the ones named here: they are about the workspace itself (its people, devices, support, profiles, settings and common lists).
-- A right that comes later counts by itself. NULL when there is none
CREATE FUNCTION api._ui_work_places(p_subject text, p_tenant uuid) RETURNS uuid[]
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    RETURN (SELECT array_agg(DISTINCT g.scope_id) FROM iam._tenant_actor(p_subject, p_tenant) me JOIN iam.authority_grant g ON g.tenant_id=p_tenant AND g.membership_id=me.membership_id
     WHERE (g.scope_id<>me.root_id OR NOT (g.action_key LIKE 'approval\_settings.%' OR g.action_key = ANY (ARRAY['AddMember','GrantAuthority','RevokeAuthority','RegisterRoleKey','AssignRoleKey',
               'EnrollDevice','RevokeDevice','GrantSupport','RevokeSupport','ConfigureSupportLifecycle','SwitchContext','SetDemoMembers','SuspendTenant','ComposeProfile','PreviewActivation','ActivateProfile',
               'RetirePack','ConfigureBusinessReactivation','TransitionCapabilityAssignment','RegisterCapability','ReviewCapabilityRegistration','RegisterParty','RegisterPartyContact','RegisterItem',
               'RegisterBarcode','PublishConversion','DefineAttribute','EnableTracking','PublishMasterAttribute','RegisterIdentityCrosswalk','ResolveDuplicate','RetireMasterIdentity','CaptureOccurrence',
               'PublishPolicy','PublishMetricDefinition','PublishReport','RefreshProjection','ReadScopedProjection','ResolveEffectiveConfiguration','CreateImpactPreview','RunScenario'])))
       AND g.effect='ALLOW' AND g.revoked_at IS NULL
       AND (SELECT f.fact FROM iam.resolve_scope_fact(p_subject, p_tenant, g.scope_id, g.action_key) f) IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT'));
END $$;
ALTER FUNCTION api._ui_work_places(text, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_work_places(text, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION api.ui_business_hierarchy(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, parent_id uuid, label text, code text, subkind text, state text, version bigint, currency text,
               parent_location_id uuid, effective_from timestamptz, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; at timestamptz; everything boolean := true; held uuid[]; biz uuid[]; shops uuid[];
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['ProvisionLegalEntity','ProvisionBusiness','TransitionBusinessLifecycle','ConfigureLocation','CreateSite','PauseSite',
                             'ResumeSite','CloseSite'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    -- anybody else sees where his work is, and nothing more
    IF NOT ok THEN
        everything := false; held := api._ui_work_places(p_subject, p_tenant);
        IF held IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    IF NOT everything THEN
        biz := ARRAY(SELECT b.id FROM org.business b WHERE b.tenant_id=p_tenant AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id = ANY (held)
                       AND (s.scope_kind='TENANT' OR s.business_id=b.id OR (s.scope_kind='ENTITY' AND EXISTS (SELECT FROM org.business_entity be
                            WHERE be.tenant_id=p_tenant AND be.business_id=b.id AND be.entity_id=s.entity_id AND be.association_period @> at)))));
        shops := ARRAY(SELECT o.id FROM org.site o WHERE o.tenant_id=p_tenant AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id = ANY (held)
                       AND (s.scope_kind='TENANT' OR (s.scope_kind='BUSINESS' AND s.business_id=o.business_id) OR (s.scope_kind IN ('SITE','LOCATION') AND s.site_id=o.id)
                            OR (s.scope_kind='ENTITY' AND EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id=p_tenant AND be.business_id=o.business_id AND be.entity_id=s.entity_id AND be.association_period @> at)))));
    END IF;
    RETURN QUERY
      SELECT 'ENTITY'::text, e.id, NULL::uuid, e.legal_name::text, e.jurisdiction_key::text, NULL::text, e.state::text, e.version, e.base_currency::text,
             NULL::uuid, e.effective_from, e.created_at
        FROM org.legal_entity e WHERE e.tenant_id=p_tenant
         AND (everything OR EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id=p_tenant AND be.entity_id=e.id AND be.business_id = ANY (biz) AND be.association_period @> at))
      UNION ALL
      SELECT 'BUSINESS', b.id,
             (SELECT be.entity_id FROM org.business_entity be WHERE be.tenant_id=p_tenant AND be.business_id=b.id AND be.valid_from<=at
                 AND (be.valid_to IS NULL OR be.valid_to>at) ORDER BY be.valid_from DESC LIMIT 1),
             b.name, NULL, (SELECT v.profile_key FROM pro.profile_version v WHERE v.id=b.profile_version_id), b.state, b.version, NULL, NULL,
             (SELECT min(r.valid_from) FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='BUSINESS' AND r.business_id=b.id), b.created_at
        FROM org.business b WHERE b.tenant_id=p_tenant AND (everything OR b.id = ANY (biz))
      UNION ALL
      SELECT 'SITE', s.id, s.business_id, s.name, s.site_code, s.site_kind,
             CASE l.kind WHEN 'PAUSE' THEN 'PAUSED' WHEN 'CLOSE' THEN 'CLOSED' ELSE 'ACTIVE' END, coalesce(l.seq, 0)::bigint, NULL, NULL,
             s.effective_from, s.created_at
        FROM org.site s
        LEFT JOIN LATERAL (SELECT x.seq, x.kind FROM org.site_lifecycle x WHERE x.tenant_id=p_tenant AND x.site_id=s.id ORDER BY x.seq DESC LIMIT 1) l ON true
       WHERE s.tenant_id=p_tenant AND (everything OR s.id = ANY (shops))
      UNION ALL
      SELECT 'LOCATION', o.id, o.site_id, o.location_code, NULL, o.kind, o.state, o.version, NULL, o.parent_location_id, o.effective_from, o.created_at
        FROM org.location o WHERE o.tenant_id=p_tenant AND everything
      UNION ALL
      SELECT 'PROFILE', v.id, NULL, v.profile_key, NULL, NULL, v.state, v.version::bigint, NULL, NULL, NULL, v.created_at
        FROM pro.profile_version v WHERE v.state IN ('READY','PUBLISHED') AND everything
      UNION ALL
      (SELECT 'EVIDENCE', x.id, NULL, x.media_type, NULL, NULL, NULL, NULL, NULL, NULL, x.captured_at, x.created_at
         FROM ops.evidence_artifact x WHERE x.tenant_id=p_tenant AND everything ORDER BY x.created_at DESC, x.id LIMIT 200);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

DROP FUNCTION api.ui_staff_authority(text, uuid, uuid);
CREATE FUNCTION api.ui_staff_authority(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, principal_id uuid, membership_id uuid, scope_id uuid, action_key text, effect text, delegable boolean,
               parent_grant_id uuid, valid_from timestamptz, valid_to timestamptz, ended_at timestamptz, state text, subject_kind text, part text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); g1 record; g2 record;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT * INTO g1 FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, 'GrantAuthority');
    SELECT * INTO g2 FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, 'RevokeAuthority');
    IF coalesce(g1.fact,'') NOT IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT')
       AND coalesce(g2.fact,'') NOT IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT')
       AND NOT api._ui_owner_reads(p_subject, p_tenant, p_scope) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);      -- the parts stand in a receipt of this workspace
    RETURN QUERY (SELECT 'MEMBER'::text, m.id, m.principal_id, m.id, m.scope_id, NULL::text, NULL::text, NULL::boolean, NULL::uuid,
                         m.valid_from, m.valid_to, NULL::timestamptz, m.state::text, NULL::text, api._ui_parts(p_tenant, ARRAY[m.principal_id])->>0
                    FROM iam.membership m WHERE m.tenant_id=p_tenant AND m.scope_id=p_scope ORDER BY m.created_at DESC, m.id LIMIT 500);
    RETURN QUERY (SELECT 'GRANT'::text, g.id, m.principal_id, g.membership_id, g.scope_id, g.action_key::text, g.effect::text, gt.delegable, g.parent_grant_id,
                         g.valid_from, g.valid_to, g.revoked_at,
                         CASE WHEN g.revoked_at IS NOT NULL THEN 'REVOKED' WHEN g.valid_to IS NOT NULL AND g.valid_to<=clock_timestamp() THEN 'EXPIRED'
                              WHEN g.valid_from>clock_timestamp() THEN 'FUTURE' ELSE 'CURRENT' END, NULL::text, NULL::text
                    FROM iam.authority_grant g JOIN iam.membership m ON m.tenant_id=g.tenant_id AND m.id=g.membership_id
                         LEFT JOIN iam.grant_terms gt ON gt.tenant_id=g.tenant_id AND gt.grant_id=g.id
                   WHERE g.tenant_id=p_tenant AND g.scope_id=p_scope ORDER BY g.created_at DESC, g.id LIMIT 500);
    RETURN QUERY SELECT 'ACTION'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, x.action_key::text, NULL::text, NULL::boolean, NULL::uuid,
                        NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, x.state::text, x.subject_kind::text, NULL::text
                   FROM iam.grantable_action x ORDER BY x.action_key;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
ALTER FUNCTION api.ui_staff_authority(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_staff_authority(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_staff_authority(text, uuid, uuid) TO c10_app_writer;

CREATE OR REPLACE FUNCTION api.ui_b04_treasury(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, entity_id uuid, period_id uuid, budget_envelope_id uuid, party_id uuid, label text, purpose_key text,
               amount text, remaining text, currency text, version bigint, state text, is_current boolean, open_amount text, headroom text,
               action_key text, review_id uuid, used boolean, mine boolean, valid_from timestamptz, valid_to timestamptz, expires_at timestamptz,
               created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; me uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['PublishBudget','ReserveHeadroom','ReleaseCommitment','PublishCreditPolicy'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT a.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) a LIMIT 1;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'ENTITY'::text, l.id, l.id, NULL::uuid, NULL::uuid, NULL::uuid, l.legal_name, NULL::text, NULL::text, NULL::text, l.base_currency::text,
             NULL::bigint, l.state, NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, NULL::timestamptz,
             NULL::timestamptz, NULL::timestamptz, l.created_at
        FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.state='ACTIVE';
    RETURN QUERY
      SELECT 'PERIOD'::text, f.id, f.entity_id, f.id, NULL::uuid, NULL::uuid, f.starts_on::text || ' – ' || f.ends_on::text, NULL::text, NULL::text, NULL::text,
             NULL::text, f.version, f.state, NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean,
             NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, f.created_at
        FROM fin.fiscal_period f WHERE f.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'BUDGET'::text, b.id, b.entity_id, b.period_id, b.id, NULL::uuid,
             l.legal_name || ' · ' || f.starts_on::text || ' – ' || f.ends_on::text || ' · ' || b.purpose_key, b.purpose_key,
             trim_scale(b.approved_amount)::text, NULL::text, b.currency::text, b.version, b.state, cur.is_current,
             trim_scale(o.open)::text, trim_scale(b.approved_amount - o.open)::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean,
             NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, b.created_at
        FROM tre.budget_envelope b
        JOIN org.legal_entity l ON (l.tenant_id, l.id) = (b.tenant_id, b.entity_id)
        JOIN fin.fiscal_period f ON (f.tenant_id, f.id) = (b.tenant_id, b.period_id)
        CROSS JOIN LATERAL (SELECT NOT EXISTS (SELECT FROM tre.budget_envelope y WHERE (y.tenant_id, y.entity_id, y.period_id, y.purpose_key)
                 = (b.tenant_id, b.entity_id, b.period_id, b.purpose_key) AND y.version > b.version) AS is_current) cur
        CROSS JOIN LATERAL (SELECT tre.open_commitments(p_tenant, b.entity_id, b.period_id, b.purpose_key) AS open) o
       WHERE b.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'COMMITMENT'::text, c.id, c.entity_id, NULL::uuid, ev.budget_envelope_id, NULL::uuid,
             coalesce((SELECT b.purpose_key || ' · v' || b.version FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=c.purpose_ref), c.purpose_ref_kind),
             NULL::text, trim_scale(c.amount)::text, trim_scale(tre.commitment_remaining(p_tenant, c.id))::text, c.currency::text, c.version, c.state,
             NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, NULL::timestamptz, NULL::timestamptz,
             c.expires_at, c.created_at
        FROM tre.spend_commitment c
        CROSS JOIN LATERAL (SELECT e.budget_envelope_id FROM tre.commitment_event e WHERE e.tenant_id=p_tenant AND e.commitment_id=c.id
                             ORDER BY e.event_ordinal LIMIT 1) ev
       WHERE c.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'CREDIT'::text, c.id, NULL::uuid, NULL::uuid, NULL::uuid, c.party_id, p.name, NULL::text, trim_scale(c.credit_limit)::text, NULL::text,
             c.currency, c.version, c.state, NULL::boolean, NULL::text, NULL::text, NULL::text, c.review_id, NULL::boolean, NULL::boolean,
             c.valid_from, c.valid_to, NULL::timestamptz, c.created_at
        FROM tre.credit_policy c JOIN mdm.party p ON (p.tenant_id, p.id) = (c.tenant_id, c.party_id)
       WHERE c.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'APPROVAL'::text, r.id, (x.document->>'entity_id')::uuid, (x.document->>'period_id')::uuid, (x.document->>'budget_envelope_id')::uuid,
             (x.document->>'party_id')::uuid, NULL::text, x.document->>'purpose_key', r.payload->>'amount', NULL::text,
             r.payload->>'currency', r.version, r.state, NULL::boolean, NULL::text, NULL::text, r.action_key,
             (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state='APPROVED'
               ORDER BY d.reviewed_at DESC, d.id LIMIT 1),
             EXISTS (SELECT FROM pol.effect_enforcement e WHERE e.tenant_id=p_tenant AND e.approval_request_id=r.id),
             r.requested_by = me, (x.document->>'valid_from')::timestamptz, (x.document->>'valid_to')::timestamptz, (x.document->>'expires_at')::timestamptz, r.created_at
        FROM pol.action_request r LEFT JOIN pol.effect_subject x ON x.tenant_id=r.tenant_id AND x.request_id=r.id      -- what was asked (134)
       WHERE r.tenant_id=p_tenant AND r.action_key IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy') AND r.payload ? 'effect_digest'
       ORDER BY r.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
