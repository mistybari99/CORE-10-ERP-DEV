-- C017 single native site writer (MC04 B02 exit readback 2026-12-08, Drive doc 19K2OTmEPG9vFcQjQm1PlRxB5wOad0qdMW9KG_IId8QM, section 3.1
--   "REQUIRE CHANGE BEFORE exit_receipt", the preferred and selected bounded forward fix). Decision basis: the standing Decision ID
--   C10-OWNER-STANDING-2026-12-08-70361b8e188f (a technical correction: the Lead proposes, MC04 rules; no Owner question). Thread contract
--   K-3: this migration is slice S; it replaces exactly api.create_site (038, before K-3) and api.provision_business_hierarchy (050, slice B).
--   Nothing in this file refers to its own number or name. Suite: tests/b02-site-writer-postgres.mjs (receipt key site_writer_postgres).
-- Sources: 038_site_and_support_lifecycle.sql:301-341 (api.create_site, never replaced before this migration) and
--   050_business_hierarchy.sql:851-978 (api.provision_business_hierarchy, never replaced before this migration); FG-09 (050:26-29: "written
--   through the same internal writers as the single commands (no nested public dispatch)").
--
-- WHAT THIS CHANGES
--   * NEW api._create_native_site: the ONLY function body that inserts org.site or a SITE scope (one atomic pair). Private: owner
--     c10_definer, SECURITY DEFINER, search_path pg_catalog, pg_temp; no EXECUTE for c10_app_writer, c10_app_reader or PUBLIC. It takes only
--     server-minted context from its two callers and rechecks: READ COMMITTED (C1E03), the server-minted context present (23514
--     site_writer_context_missing: tenant, actor, decision, payload hash), an NFC site name (23514 site_name_not_normalized), an allowed
--     authority decision of this tenant and actor for CreateSite or ProvisionBusinessHierarchy minted in the current transaction (42501
--     site_writer_authority_not_current), then the per-business lock
--     (org.lock_business_scopes; K-4: before the clock and the BUSINESS scope are read), a live effective time on the clock read after the
--     lock (23514 effective_time_not_live), and an ACTIVE same-tenant business whose BUSINESS scope (with its entity and tenant root) is
--     current and covers the effective time (23503 site_business_not_active_in_tenant). The SITE scope ends with that BUSINESS scope. Site
--     code uniqueness and every table constraint, RLS policy and the 038 SITE/BUSINESS scope trigger stay as they are.
--   * api.create_site (CreateSite, public): verbatim 038 except that its per-business lock, clock re-read, BUSINESS scope read and two
--     INSERTs are the helper call (same order, same refusals and messages for every public request, a missing request value included). Its authorization, payload hash, idempotency lock and replay are
--     unchanged.
--   * api.provision_business_hierarchy (ProvisionBusinessHierarchy, public): verbatim 050 except that its two inline INSERTs per site are
--     the helper call, with this command's own site idempotency key ('hierarchy:'||occurrence||':'||site_code) and payload hash, as before.
--     Its validation before the first write, authorization, receipts, audit record and result manifest (built from the written rows) are
--     unchanged. The helper adds, for these sites, the per-business lock, the live effective time on a later clock read, and the current
--     BUSINESS scope check that CreateSite already had. Disclosed differences: (1) a hierarchy site row's created_at is the helper's clock read
--     after that lock (no longer the command's first clock read); it is not part of the manifest, the receipts or the replay identity.
--     (2) each site's effective time is rechecked live (5 s, api._live_instant) on that later clock read, after the earlier business, site
--     and location rows of the same command: a hierarchy whose site insert comes more than 5 s after its effective_from is now refused
--     23514 effective_time_not_live and rolls back as a whole (the 050 command checked it once at its start).
--     (3) the decision must be minted in the current transaction (decided_at >= now()); a system clock stepped backwards between the
--     transaction start and api._mint would refuse a legitimate call 42501 (fails closed; not expected on a monotonic host clock).
--   * Owner, SECURITY DEFINER, search_path and the c10_app_writer grant of both public writers are kept (CREATE OR REPLACE); a fail-closed
--     self-check below asserts them, the helper's privileges, and that no other function body inserts org.site or a SITE scope.
--   * No table, column, constraint, trigger, policy, grantable action (K-1), work class (K-5) or support table (K-2) is added or changed.
--     No public action, wire argument or result column changes.

-- ---------------------------------------------------------------- 1. the single native site writer (private)
CREATE FUNCTION api._create_native_site(p_tenant uuid, p_business uuid, p_site_code text, p_site_name text, p_site_kind text,
    p_effective_from timestamptz, p_actor uuid, p_authority_decision uuid, p_idempotency_key text, p_payload_hash char(64))
RETURNS TABLE (site_id uuid, site_scope_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE b record; at timestamptz; sid uuid := gen_random_uuid(); scid uuid := gen_random_uuid();
BEGIN
    PERFORM pol.require_read_committed();
    -- the server-minted context only; a missing request value (business, code, name, kind, key) keeps the refusal the 038 writer gave:
    -- 23503 site_business_not_active_in_tenant for no business, the table's NOT NULL (23502) for the others
    IF p_tenant IS NULL OR p_actor IS NULL OR p_authority_decision IS NULL OR p_payload_hash IS NULL THEN
        RAISE EXCEPTION 'site_writer_context_missing' USING ERRCODE='23514'; END IF;
    -- the caller hashed the NFC form; a different stored name would not be the name its payload hash binds
    IF p_site_name IS DISTINCT FROM normalize(p_site_name, NFC) THEN RAISE EXCEPTION 'site_name_not_normalized' USING ERRCODE='23514'; END IF;
    -- server-minted context only (the calling wrapper's own api._mint in THIS transaction: decided_at is its clock read, never before the
    -- transaction start): an allowed authority decision of this tenant and this actor for one of the two site-creating actions; never a
    -- decision of another tenant, actor or action, a refusal, or a decision recorded by an earlier transaction
    IF NOT EXISTS (SELECT FROM iam.scope_decision d WHERE (d.tenant_id,d.id)=(p_tenant,p_authority_decision) AND d.principal_id=p_actor AND d.allowed
                     AND d.action_key IN ('CreateSite','ProvisionBusinessHierarchy') AND d.decided_at >= now()) THEN
        RAISE EXCEPTION 'site_writer_authority_not_current' USING ERRCODE='42501'; END IF;
    -- K-4 order: the per-business lock (the lock the SITE/BUSINESS scope trigger and every business scope writer take), THEN the clock
    -- and the BUSINESS scope are read: a concurrent close or delete either committed first (and is seen) or waits for this pair
    PERFORM org.lock_business_scopes(p_tenant, p_business);
    at := clock_timestamp();
    PERFORM api._live_instant(p_effective_from, at);
    -- an ACTIVE same-tenant business whose BUSINESS scope (with its entity and tenant root) is current now and covers the effective time:
    -- no orphan, closed or cross-tenant parent; the SITE scope ends no later than that BUSINESS scope
    SELECT r.id, r.entity_id, r.business_id, r.valid_to INTO b FROM iam.scope_registry r
     WHERE r.tenant_id=p_tenant AND r.scope_kind='BUSINESS' AND r.business_id=p_business
       AND r.valid_from <= p_effective_from AND (r.valid_to IS NULL OR at < r.valid_to)
       AND org.current_business_scope(p_tenant, r.entity_id, p_business) = r.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'site_business_not_active_in_tenant' USING ERRCODE='23503'; END IF;
    INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
      VALUES (sid,p_tenant,1,at,at,p_business,p_site_code,p_site_name,p_site_kind,'ACTIVE',p_effective_from,p_actor,p_authority_decision,p_idempotency_key,p_payload_hash);
    INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,valid_from,valid_to)
      VALUES (scid,p_tenant,'SITE',b.entity_id,b.business_id,sid,p_effective_from,b.valid_to);
    RETURN QUERY SELECT sid, scid;
END $$;

-- ---------------------------------------------------------------- 2. CreateSite (038 verbatim except the lines marked 057)
CREATE OR REPLACE FUNCTION api.create_site(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site_name text, p_site_kind text,
                                p_effective_from timestamptz, p_site_code text, p_idempotency_key text)
RETURNS TABLE (site_id uuid, site_scope_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); prior org.site; nm text; sid uuid; scid uuid; at timestamptz:=clock_timestamp();  -- 057: b, the ids are the helper's
BEGIN
    PERFORM pol.require_read_committed();
    nm := normalize(p_site_name, NFC);
    h := api._payload_hash(jsonb_build_object('action','CreateSite','business_id',p_business,'site_name',nm,'site_kind',p_site_kind,
                                              'effective_from',api._instant(p_effective_from),'site_code',p_site_code));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'CreateSite');
    PERFORM pg_advisory_xact_lock(hashtextextended('org.site:'||p_tenant::text||':'||coalesce(p_idempotency_key,''), 0));
    SELECT * INTO prior FROM org.site s WHERE s.tenant_id=p_tenant AND s.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, (SELECT r.id FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='SITE' AND r.site_id=prior.id ORDER BY r.valid_from LIMIT 1), true;
        RETURN;
    END IF;
    PERFORM api._live_instant(p_effective_from, at);
    -- 057 (C017): the per-business lock, the re-read clock, the live effective time, the current same-tenant BUSINESS scope and the
    -- atomic site + SITE scope pair are the single native writer api._create_native_site (the only INSERT of org.site and of a SITE scope).
    SELECT x.site_id, x.site_scope_id INTO sid, scid
      FROM api._create_native_site(p_tenant, p_business, p_site_code, nm, p_site_kind, p_effective_from, w.actor_id, w.authority_decision_id,
                                   p_idempotency_key, h) x;
    RETURN QUERY SELECT sid, scid, false;
END $$;

-- ---------------------------------------------------------------- 3. ProvisionBusinessHierarchy (050 verbatim except the lines marked 057)
CREATE OR REPLACE FUNCTION api.provision_business_hierarchy(p_subject text, p_tenant uuid, p_scope uuid, p_request jsonb)
RETURNS TABLE (setup_receipt_id uuid, business_ids uuid[], site_ids uuid[], location_ids uuid[], result_manifest_digest char(64), command_receipt_id uuid,
               audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; x jsonb; dg char(64); sk text; eff timestamptz; ent uuid; e org.legal_entity;
        prior org.hierarchy_setup_receipt; b jsonb; s jsonb; l jsonb; r record; lr record; at timestamptz; seq bigint; h char(64); pj jsonb;
        bids uuid[] := '{}'; sids uuid[] := '{}'; lids uuid[] := '{}'; mb jsonb := '[]'; ms jsonb; ml jsonb; man jsonb; mdg char(64);
        nsite uuid; nsite_scope uuid; placed jsonb; pending jsonb; progress boolean;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); hid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    x := org.hierarchy_intent(p_request);
    IF jsonb_typeof(p_request->'setup_key') IS DISTINCT FROM 'string' OR (p_request->>'setup_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,95}$' THEN
        RAISE EXCEPTION 'hierarchy_request_invalid: setup_key' USING ERRCODE='23514'; END IF;
    IF jsonb_typeof(p_request->'preflight_digest') IS DISTINCT FROM 'string' OR (p_request->>'preflight_digest') COLLATE "C" !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'hierarchy_request_invalid: preflight_digest' USING ERRCODE='23514'; END IF;
    IF jsonb_typeof(p_request->'effective_from') IS DISTINCT FROM 'string'
       OR (p_request->>'effective_from') COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
        RAISE EXCEPTION 'hierarchy_request_invalid: effective_from' USING ERRCODE='23514'; END IF;
    sk := p_request->>'setup_key'; eff := (p_request->>'effective_from')::timestamptz; dg := (x->>'digest')::char(64);
    IF NOT isfinite(eff) THEN RAISE EXCEPTION 'hierarchy_request_invalid: effective_from' USING ERRCODE='23514'; END IF;
    IF p_request->>'preflight_digest' <> dg THEN RAISE EXCEPTION 'hierarchy_preflight_digest_mismatch' USING ERRCODE='23514'; END IF;
    IF x->'intent'->'entity_selector' ? 'new_entity_intent_ref' THEN
        RAISE EXCEPTION 'HELD: a new legal entity intent is not supported here; provision the legal entity first (ProvisionLegalEntity)' USING ERRCODE='55000'; END IF;
    ent := (x->'intent'->'entity_selector'->>'entity_id')::uuid;
    h := api._payload_hash(jsonb_build_object('action','ProvisionBusinessHierarchy','intent_digest',dg));
    PERFORM pol.take_authority_barrier(p_tenant);    -- K-4: the authority graph lock first
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'ProvisionBusinessHierarchy');
    PERFORM api._aud_context(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('org.entity_scope:'||p_tenant::text||':'||ent::text, 0));
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit MANDATORY work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('org.hierarchy_setup_receipt.key:'||p_tenant::text||':'||sk, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('org.hierarchy_setup_receipt.intent:'||p_tenant::text||':'||dg, 0));
    -- replay: the same setup key with the same intent, or the same intent under another key (quick/advanced) by the same actor
    SELECT * INTO prior FROM org.hierarchy_setup_receipt y WHERE (y.tenant_id,y.setup_key)=(p_tenant,sk);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.intent_digest<>dg THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
    ELSE
        SELECT * INTO prior FROM org.hierarchy_setup_receipt y WHERE (y.tenant_id,y.intent_digest)=(p_tenant,dg);
        IF FOUND AND prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'hierarchy_intent_already_provisioned' USING ERRCODE='23505'; END IF;
    END IF;
    IF prior.id IS NOT NULL THEN
        RETURN QUERY SELECT prior.id,
            ARRAY(SELECT (y->>'business_id')::uuid FROM jsonb_array_elements(prior.result_manifest->'businesses') WITH ORDINALITY q(y,n) ORDER BY n),
            ARRAY(SELECT (z->>'site_id')::uuid FROM jsonb_array_elements(prior.result_manifest->'businesses') WITH ORDINALITY q(y,n),
                         jsonb_array_elements(y->'sites') WITH ORDINALITY t(z,m) ORDER BY n,m),
            ARRAY(SELECT (v->>'location_id')::uuid FROM jsonb_array_elements(prior.result_manifest->'businesses') WITH ORDINALITY q(y,n),
                         jsonb_array_elements(y->'sites') WITH ORDINALITY t(z,m), jsonb_array_elements(z->'locations') WITH ORDINALITY u(v,o) ORDER BY n,m,o),
            prior.result_manifest_digest, prior.command_receipt_id,
            (SELECT y.seq FROM aud.audit_record y WHERE (y.tenant_id,y.occurrence_id)=(p_tenant,prior.occurrence_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(eff, at);
    SELECT * INTO e FROM org.legal_entity y WHERE (y.tenant_id,y.id)=(p_tenant,ent) AND org.current_entity_scope(p_tenant,ent) IS NOT NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'HELD: the hierarchy entity is not a current legal entity of this tenant' USING ERRCODE='55000'; END IF;
    -- everything that can refuse is checked before the first write
    FOR b IN SELECT y FROM jsonb_array_elements(x->'intent'->'businesses') y LOOP
        IF NOT EXISTS (SELECT FROM pro.profile_version v WHERE v.id=(b->>'profile_version_id')::uuid AND v.state IN ('READY','PUBLISHED')) THEN
            RAISE EXCEPTION 'business_profile_not_ready' USING ERRCODE='23503'; END IF;
        IF NOT EXISTS (SELECT FROM org.language_profile v WHERE v.profile_key=b->>'locale') THEN RAISE EXCEPTION 'locale_profile_unknown' USING ERRCODE='23514'; END IF;
        IF NOT org.timezone_known(b->>'timezone') THEN RAISE EXCEPTION 'timezone_unknown' USING ERRCODE='23514'; END IF;
        IF EXISTS (SELECT FROM org.business v WHERE (v.tenant_id,v.setup_key)=(p_tenant,sk||':'||(b->>'business_key'))) THEN
            RAISE EXCEPTION 'hierarchy_business_key_already_used' USING ERRCODE='23505'; END IF;
        FOR s IN SELECT y FROM jsonb_array_elements(b->'sites') y LOOP
            IF EXISTS (SELECT FROM org.site v WHERE (v.tenant_id,v.site_code)=(p_tenant,s->>'site_code')) THEN
                RAISE EXCEPTION 'hierarchy_site_code_already_used' USING ERRCODE='23505'; END IF;
        END LOOP;
    END LOOP;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'org.command',rcp::text,h,w.actor_id,at,at,'RECORDED');
    FOR b IN SELECT y FROM jsonb_array_elements(x->'intent'->'businesses') y LOOP
        SELECT * INTO r FROM api._provision_business(p_tenant,ent,b->>'business_name',(b->>'profile_version_id')::uuid,b->>'locale',b->>'timezone',
                                                     sk||':'||(b->>'business_key'),eff,w.actor_id,w.authority_decision_id,occ);
        bids := bids || r.business_id; ms := '[]';
        FOR s IN SELECT y FROM jsonb_array_elements(b->'sites') y LOOP
            -- 057 (C017): the same single native writer as CreateSite; this composite keeps its own site idempotency key and payload hash
            SELECT y.site_id, y.site_scope_id INTO nsite, nsite_scope
              FROM api._create_native_site(p_tenant, r.business_id, s->>'site_code', s->>'site_name', s->>'site_kind', eff, w.actor_id,
                                           w.authority_decision_id, 'hierarchy:'||occ::text||':'||(s->>'site_code'),
                                           api._payload_hash(jsonb_build_object('action','ProvisionBusinessHierarchy','intent_digest',dg,
                                                                                'site_code',s->>'site_code'))) y;
            sids := sids || nsite;
            -- parents before children (the intent is acyclic): place every location whose parent is placed, until none is pending
            placed := '{}'; pending := s->'locations'; ml := '[]';
            WHILE jsonb_array_length(pending)>0 LOOP
                progress := false;
                FOR l IN SELECT y FROM jsonb_array_elements(pending) y LOOP
                    IF l->>'parent_location_code' IS NULL OR placed ? (l->>'parent_location_code') THEN
                        SELECT * INTO lr FROM api._create_location(p_tenant,nsite,(placed->>(l->>'parent_location_code'))::uuid,l->>'location_code',l->>'location_kind',
                                                                   NULL,eff,w.actor_id,w.authority_decision_id,occ);
                        placed := placed || jsonb_build_object(l->>'location_code',lr.location_id::text);
                        ml := ml || jsonb_build_object('location_code',l->>'location_code','location_id',lr.location_id::text,'location_scope_id',lr.location_scope_id::text);
                        progress := true;
                    END IF;
                END LOOP;
                SELECT coalesce(jsonb_agg(y),'[]') INTO pending FROM jsonb_array_elements(pending) y WHERE NOT placed ? (y->>'location_code');
                IF NOT progress THEN RAISE EXCEPTION 'hierarchy_location_cycle' USING ERRCODE='23514'; END IF;
            END LOOP;
            SELECT coalesce(jsonb_agg(y ORDER BY y->>'location_code' COLLATE "C"),'[]') INTO ml FROM jsonb_array_elements(ml) y;
            lids := lids || ARRAY(SELECT (y->>'location_id')::uuid FROM jsonb_array_elements(ml) WITH ORDINALITY q(y,n) ORDER BY n);
            ms := ms || jsonb_build_object('site_code',s->>'site_code','site_id',nsite::text,'site_scope_id',nsite_scope::text,'locations',ml);
        END LOOP;
        mb := mb || jsonb_build_object('business_key',b->>'business_key','business_id',r.business_id::text,'association_id',r.association_id::text,
                                       'business_scope_id',r.business_scope_id::text,'locale_policy_id',r.locale_policy_id::text,'sites',ms);
    END LOOP;
    -- the manifest is built from the rows just written (scope ids, codes), never from a caller assertion
    man := jsonb_build_object('schema','c10.org.hierarchy_result_manifest.v1','setup_key',sk,'intent_digest',dg,'entity_id',ent::text,'businesses',mb);
    mdg := encode(sha256(convert_to(man::text,'UTF8')),'hex')::char(64);
    pj := jsonb_build_object('setup_receipt_id',hid::text,'result_manifest_digest',mdg,'state','COMMITTED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ProvisionBusinessHierarchy',sk,h,'RECORDED',w.actor_id,p_scope,'0.11-part02-e10-design-candidate',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
    INSERT INTO org.hierarchy_setup_receipt (id,tenant_id,setup_key,intent_digest,entity_id,result_manifest,result_manifest_digest,result_manifest_ref,occurrence_id,
        command_receipt_id,actor_id,authority_decision_id,payload_hash,effective_from,created_at)
      VALUES (hid,p_tenant,sk,dg,ent,man,mdg,NULL,occ,rcp,w.actor_id,w.authority_decision_id,h,eff,at);
    seq := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'ProvisionBusinessHierarchy', 'org.hierarchy_setup_receipt', hid, h);
    RETURN QUERY SELECT hid, bids, sids, lids, mdg, rcp, seq, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. privileges and self-check
-- Privileges: the helper is private; the two public writers keep their owner and app grant (CREATE OR REPLACE keeps them; asserted below).
REVOKE ALL ON FUNCTION api._create_native_site(uuid,uuid,text,text,text,timestamptz,uuid,uuid,text,char) FROM PUBLIC, c10_app_writer, c10_app_reader;
ALTER FUNCTION api._create_native_site(uuid,uuid,text,text,text,timestamptz,uuid,uuid,text,char) OWNER TO c10_definer;

-- Fail-closed self-check.
DO $$ DECLARE f record; n integer; BEGIN
    FOR f IN SELECT x.sig, x.private, to_regprocedure(x.sig) AS oid FROM (VALUES
        ('api._create_native_site(uuid,uuid,text,text,text,timestamptz,uuid,uuid,text,char)',true),
        ('api.create_site(text,uuid,uuid,uuid,text,text,timestamptz,text,text)',false),
        ('api.provision_business_hierarchy(text,uuid,uuid,jsonb)',false)) x(sig,private) LOOP
        IF f.oid IS NULL OR NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=f.oid AND p.prosecdef AND pg_get_userbyid(p.proowner)='c10_definer'
                                         AND p.proconfig='{"search_path=pg_catalog, pg_temp"}'::text[]) THEN
            RAISE EXCEPTION 'C017: % is not c10_definer-owned SECURITY DEFINER with a pinned search_path', f.sig USING ERRCODE='55000'; END IF;
        IF f.private AND (has_function_privilege('c10_app_writer',f.oid,'EXECUTE') OR has_function_privilege('c10_app_reader',f.oid,'EXECUTE')
                          OR has_function_privilege('public',f.oid,'EXECUTE')) THEN
            RAISE EXCEPTION 'C017: the native site writer % is executable by an app role or PUBLIC', f.sig USING ERRCODE='55000'; END IF;
        IF NOT f.private AND NOT has_function_privilege('c10_app_writer',f.oid,'EXECUTE') THEN
            RAISE EXCEPTION 'C017: % lost its c10_app_writer grant', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
    SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace
     WHERE s.nspname NOT IN ('pg_catalog','information_schema')
       AND p.oid <> 'api._create_native_site(uuid,uuid,text,text,text,timestamptz,uuid,uuid,text,char)'::regprocedure
       AND (p.prosrc ~* 'insert\s+into\s+org\.site\s*\('
            OR p.prosrc ~* 'insert\s+into\s+iam\.scope_registry\s*\([^)]*\)\s*values\s*\(\s*[^,]+,\s*[^,]+,\s*''SITE''');
    IF n <> 0 THEN RAISE EXCEPTION 'C017: % other function bodies still insert org.site or a SITE scope', n USING ERRCODE='55000'; END IF;
END $$;
