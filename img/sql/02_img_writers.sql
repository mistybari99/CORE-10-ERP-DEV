-- IMG protected boundary — UNNUMBERED CANDIDATE R2, part 2 of 2: the writers, the minimized read, the HELD surfaces, the registry rows and the
-- typed command-schema registry. R2 applies MC04 Part B (img/sources/mc04/MC04_2026-12-08_PART_B.md); per item: img/reports/MC04_NOTE_R2.md.
-- Applied after 01_img_tables.sql. Pattern: migrations/055 api.define_attribute (H1 bound subject, READ COMMITTED, validation, HELD branches,
-- payload hash, exact-scope authority api._mint_scoped, audit context, resource admission, idempotency key lock + replay, domain lock, rows,
-- hash-chained audit, caller context restored). Error classes: 23514 invalid/state, 23503 not found in this tenant, 23505 idempotency/duplicate,
-- 42501 authority/independence, 55000 HELD, 40001 stale version. Decisions: img/DECISIONS.md (D-IMG-xx).

-- ---------------------------------------------------------------- 0. private helpers (owned by the migration owner, EXECUTE to c10_definer only)
-- the effective value of one IMG setting at one protected scope; no row = the safest default (D-IMG-12)
CREATE FUNCTION img._setting(p_tenant uuid, p_scope uuid, p_key text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce((SELECT s.value FROM img.protected_setting s WHERE (s.tenant_id,s.scope_id,s.setting_key)=(p_tenant,p_scope,p_key) ORDER BY s.seq DESC LIMIT 1),
                    img.setting_default(p_key)) $$;

-- the current CERTIFIED binding of a protected scope to a manifest, else HELD (nothing protected is readable or writable without it)
CREATE FUNCTION img._certified_binding(p_tenant uuid, p_scope uuid, p_manifest uuid) RETURNS img.protected_scope_binding
LANGUAGE plpgsql STABLE SET search_path=pg_catalog, pg_temp AS $$
DECLARE b img.protected_scope_binding;
BEGIN
    SELECT x.* INTO b FROM img.protected_scope_binding x
     WHERE (x.tenant_id,x.scope_id)=(p_tenant,p_scope) AND x.binding_state='CERTIFIED'
       AND (p_manifest IS NULL OR x.baseline_manifest_id=p_manifest)
       AND x.valid_from<=clock_timestamp() AND (x.valid_to IS NULL OR x.valid_to>clock_timestamp())
       AND NOT EXISTS (SELECT FROM img.protected_scope_binding y WHERE (y.tenant_id,y.previous_binding_id)=(x.tenant_id,x.id))
     ORDER BY x.created_at DESC LIMIT 1;
    IF b.id IS NULL THEN
        RAISE EXCEPTION 'HELD: PROTECTED_SCOPE_NOT_CERTIFIED: no current CERTIFIED protected scope binding for this scope and manifest; re-entry ProposeProtectedScopeBinding -> CertifyProtectedScopeBinding (another person)'
            USING ERRCODE='55000'; END IF;
    RETURN b;
END $$;

-- idempotency replay: the prior receipt of (tenant, action, key) or NULL; another actor / payload / scope is refused
CREATE FUNCTION img._replay(p_tenant uuid, p_action text, p_key text, p_actor uuid, p_hash text, p_scope uuid) RETURNS ops.command_receipt
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
DECLARE prior ops.command_receipt;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('img.key:'||p_tenant::text||':'||p_action||':'||p_key, 0));
    SELECT c.* INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,p_action,p_key);
    IF prior.id IS NULL THEN RETURN NULL; END IF;
    IF prior.actor_id<>p_actor THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
    IF prior.payload_hash<>p_hash OR (p_scope IS NOT NULL AND prior.scope_id<>p_scope) THEN
        RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
    RETURN prior;
END $$;

CREATE FUNCTION img._receipt_projection(p_action text) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('kind','img.protected_receipt.v1','action',p_action) $$;

-- occurrence + RECORDED command receipt of one IMG write. R2 MC-IMG-11: the generic receipt carries no protected id or hash (a generic receipt
-- reader learns only that an IMG action happened); the protected facts live in img.protected_configuration_receipt.
CREATE FUNCTION img._receipt(p_tenant uuid, p_scope uuid, p_actor uuid, p_action text, p_key text, p_hash text, p_origin text, p_origin_id uuid,
    OUT receipt_id uuid, OUT occurrence_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
DECLARE at timestamptz := clock_timestamp(); pj jsonb := img._receipt_projection(p_action);
BEGIN
    receipt_id := gen_random_uuid(); occurrence_id := gen_random_uuid();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occurrence_id,p_tenant,1,at,at,p_origin,p_origin_id::text||'/'||p_action,p_hash,p_actor,at,at,'RECORDED');   -- one origin per (row, action)
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (receipt_id,p_tenant,1,at,at,occurrence_id,p_action,p_key,p_hash,'RECORDED',p_actor,p_scope,'CR-IMG-CAND/'||p_action||'/v1',gen_random_uuid(),
        api._payload_hash(pj),pj,'[]','{}');
END $$;

-- the provenance row of a stored artifact (snapshot_provenance_id of a source member)
CREATE FUNCTION img._provenance(p_tenant uuid, p_artifact uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path=pg_catalog, pg_temp AS $$
DECLARE v uuid;
BEGIN
    SELECT p.id INTO v FROM ops.artifact_provenance p WHERE (p.tenant_id,p.artifact_id)=(p_tenant,p_artifact) ORDER BY p.recorded_at, p.id LIMIT 1;
    IF v IS NULL THEN RAISE EXCEPTION 'artifact_provenance_missing' USING ERRCODE='23514'; END IF;
    RETURN v;
END $$;

-- one protected configuration receipt and its ordered source members. p_members: [{kind, role, id, version, projection, provenance}].
CREATE FUNCTION img._config_receipt(p_tenant uuid, p_scope uuid, p_command_receipt uuid, p_binding uuid, p_manifest uuid, p_decision uuid,
    p_dispatch text, p_members jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
DECLARE rid uuid := gen_random_uuid(); at timestamptz := clock_timestamp(); m jsonb; i bigint := 0; k text; ov char(64); vids jsonb := '[]'; post jsonb := '[]';
BEGIN
    FOR m IN SELECT e FROM jsonb_array_elements(p_members) e LOOP
        vids := vids || jsonb_build_array(jsonb_build_object('kind',m->>'kind','id',m->>'id','version',m->'version'));
        IF m->>'role' = 'ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY' THEN post := post || jsonb_build_array(m->'projection'); END IF;
    END LOOP;
    INSERT INTO img.protected_configuration_receipt (id,tenant_id,scope_id,command_receipt_id,protected_binding_id,baseline_manifest_id,custodian_decision_id,
        dispatch_key,decision_ordinal,source_manifest_digest,postcondition_digest,member_count,created_at)
      VALUES (rid,p_tenant,p_scope,p_command_receipt,p_binding,p_manifest,p_decision,p_dispatch,1,api._payload_hash(jsonb_build_object('members',vids)),
        api._payload_hash(jsonb_build_object('postconditions',post)),jsonb_array_length(p_members),at);
    FOR m IN SELECT e FROM jsonb_array_elements(p_members) e LOOP
        i := i + 1; k := m->>'kind';
        ov := api._payload_hash(jsonb_build_object('kind',k,'id',m->>'id','version',m->'version'));
        -- source_snapshot_ref is generated by the table (R2 MC-IMG-10): never supplied here
        INSERT INTO img.protected_configuration_source_member (id,tenant_id,receipt_id,member_ordinal,source_kind,role,observed_version_digest,projection_digest,
            projection_schema_key,observed_at,effective_at,snapshot_provenance_id,img_protected_baseline_manifest_id,img_parity_case_id,
            img_bridge_proposal_id,img_bridge_parity_binding_id,img_protected_scope_binding_id,img_protected_setting_id,img_protected_setting_proposal_id)
          VALUES (gen_random_uuid(),p_tenant,rid,i,k,m->>'role',ov,api._payload_hash(m->'projection'),
            k||'.projection.v1',at,at,(m->>'provenance')::uuid,
            CASE WHEN k='img.protected_baseline_manifest' THEN (m->>'id')::uuid END, CASE WHEN k='img.parity_case' THEN (m->>'id')::uuid END,
            CASE WHEN k='img.bridge_proposal' THEN (m->>'id')::uuid END, CASE WHEN k='img.bridge_parity_binding' THEN (m->>'id')::uuid END,
            CASE WHEN k='img.protected_scope_binding' THEN (m->>'id')::uuid END, CASE WHEN k='img.protected_setting' THEN (m->>'id')::uuid END,
            CASE WHEN k='img.protected_setting_proposal' THEN (m->>'id')::uuid END);
    END LOOP;
    RETURN rid;
END $$;

-- minimized projections (no source_ref, no bytes): what a receipt member and the protected read expose
CREATE FUNCTION img._manifest_projection(m img.protected_baseline_manifest) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('id',m.id,'legacy_key',m.legacy_key,'source_sha',m.source_sha,'artifact_hash',m.artifact_hash,'state',m.state,'scope_id',m.scope_id) $$;
CREATE FUNCTION img._binding_projection(b img.protected_scope_binding) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('id',b.id,'scope_id',b.scope_id,'business_id',b.business_id,'baseline_manifest_id',b.baseline_manifest_id,
        'binding_state',b.binding_state,'previous_binding_id',b.previous_binding_id,'owner_approval_digest',b.owner_approval_digest,
        'restricted_policy_version_id',b.restricted_policy_version_id,'valid_from',b.valid_from,'valid_to',b.valid_to) $$;
CREATE FUNCTION img._case_projection(c img.parity_case) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('id',c.id,'manifest_id',c.manifest_id,'candidate_release_id',c.candidate_release_id,'environment',c.environment,
        'test_key',c.test_key,'state',c.state,'result',c.result,'artifact_hash',c.artifact_hash,'version',c.version) $$;

-- ---------------------------------------------------------------- 1. RegisterBaselineEvidence (CFG-50 record 177; Master result_state BASELINED)
-- R2 MC-IMG-02. Kept: the tenant key and the global source_sha uniqueness (no copy). Added:
--   * the custodian's source identity is validated: source_ref is a canonical 'custodian:<key>/<path>' identity, and the stored artifact IS
--     the canonical source manifest img.canonical_source_manifest(legacy_key, source_ref, source_sha), byte for byte (canonical hashing);
--   * ONE uniform refusal (outcome REFUSED, PROTECTED_SOURCE_NOT_ADMITTED, no ids, no reason) for every source outcome: not canonical, no
--     such artifact, artifact not the canonical manifest, digest mismatch, or the source already held here or in any other tenant. Nothing
--     tells the caller why, or whether the source exists anywhere;
--   * authority first (exact-scope grant), then a probe rate guard: an actor with 5 refused source claims in the rolling 24 h of its tenant
--     is held (42501) even for a valid claim. Each refusal is recorded only in the claimant's own tenant (img.protected_source_refusal) and
--     audited. The limit is a security control, not a business choice (D-IMG-26).
-- Malformed input (not hex, credential-bearing reference) stays a 23514 format error: it discloses nothing about any source.
CREATE FUNCTION api.img_register_baseline_evidence(p_subject text, p_tenant uuid, p_scope uuid, p_legacy_key text, p_source_ref text, p_source_sha text,
    p_artifact_id uuid, p_artifact_hash text, p_idempotency_key text)
RETURNS TABLE (outcome text, refusal_code text, manifest_id uuid, command_receipt_id uuid, configuration_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$'; w record; h char(64); prior ops.command_receipt;
        kind text; mid uuid := gen_random_uuid(); r record; at timestamptz; s bigint; cr uuid; m img.protected_baseline_manifest; pv uuid;
        admitted boolean := false; refused integer; fid uuid; focc uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_artifact_id IS NULL
       OR p_legacy_key IS NULL OR p_legacy_key COLLATE "C" !~ kp
       OR p_source_ref IS NULL OR char_length(p_source_ref) NOT BETWEEN 1 AND 4000 OR p_source_ref ~ '[[:space:][:cntrl:]]'
       OR p_source_ref ~ '://[^/]*@' OR p_source_ref ~* '(password|secret|token|apikey|api_key)='
       OR p_source_sha IS NULL OR p_source_sha COLLATE "C" !~ '^[0-9a-f]{64}$'
       OR p_artifact_hash IS NULL OR p_artifact_hash COLLATE "C" !~ '^[0-9a-f]{64}$'
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ kp THEN
        RAISE EXCEPTION 'baseline_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('schema','img.register_baseline_evidence.request.v2','action','RegisterBaselineEvidence','tenant_id',p_tenant,
            'scope_id',p_scope,'legacy_key',p_legacy_key,'source_ref',p_source_ref,'source_sha',p_source_sha,'artifact_id',p_artifact_id,'artifact_hash',p_artifact_hash));
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, p_scope, 'RegisterBaselineEvidence');   -- exact protected scope; no root inheritance
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterBaselineEvidence');
    prior := img._replay(p_tenant, 'RegisterBaselineEvidence', p_idempotency_key, w.actor_id, h, p_scope);
    IF prior.id IS NOT NULL THEN
        SELECT x.* INTO m FROM img.protected_baseline_manifest x WHERE (x.tenant_id,x.command_receipt_id)=(p_tenant,prior.id);
        RETURN QUERY SELECT 'BASELINED'::text, NULL::text, m.id, prior.id,
            (SELECT c.id FROM img.protected_configuration_receipt c WHERE (c.tenant_id,c.command_receipt_id)=(p_tenant,prior.id)),
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'img.protected_baseline_manifest',m.id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT x.scope_kind INTO kind FROM iam.scope_registry x WHERE (x.tenant_id,x.id)=(p_tenant,p_scope);
    IF kind IS DISTINCT FROM 'BUSINESS' THEN RAISE EXCEPTION 'protected_scope_must_be_business' USING ERRCODE='23514'; END IF;
    -- probe rate guard (R-IMG-2): after authority, before any source is looked at
    PERFORM pg_advisory_xact_lock(hashtextextended('img.source_claims:'||p_tenant::text||':'||w.actor_id::text, 0));
    SELECT count(*) INTO refused FROM img.protected_source_refusal x
     WHERE (x.tenant_id,x.actor_id)=(p_tenant,w.actor_id) AND x.attempted_at > clock_timestamp() - interval '24 hours';
    IF refused >= 5 THEN RAISE EXCEPTION 'protected_source_claim_rate_limited' USING ERRCODE='42501'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('img.baseline:'||p_tenant::text||':'||p_legacy_key, 0));
    IF EXISTS (SELECT FROM img.protected_baseline_manifest x WHERE (x.tenant_id,x.legacy_key)=(p_tenant,p_legacy_key))
       AND img._setting(p_tenant, p_scope, 'baseline.rebaseline') <> 'ALLOWED' THEN
        RAISE EXCEPTION 'rebaseline_blocked_by_setting: baseline.rebaseline is BLOCKED for this protected scope' USING ERRCODE='23514'; END IF;
    -- the custodian source identity and its canonical hashing; any miss is the uniform refusal below
    IF p_source_ref COLLATE "C" ~ '^custodian:[a-z0-9][a-z0-9-]{0,62}/[A-Za-z0-9_.:/-]+$'
       AND EXISTS (SELECT FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id,a.content_hash)=(p_tenant,p_artifact_id,p_artifact_hash)
                   AND a.object_bytes = convert_to(img.canonical_source_manifest(p_legacy_key, p_source_ref, p_source_sha), 'UTF8')) THEN
        pv := img._provenance(p_tenant, p_artifact_id);
        PERFORM pg_advisory_xact_lock(hashtextextended('img.source:'||p_source_sha, 0));
        BEGIN
            SELECT * INTO r FROM img._receipt(p_tenant, p_scope, w.actor_id, 'RegisterBaselineEvidence', p_idempotency_key, h, 'img.protected_baseline_manifest', mid);
            at := clock_timestamp();
            INSERT INTO img.protected_baseline_manifest (id,tenant_id,version,created_at,updated_at,source_ref,source_sha,artifact_hash,legacy_key,state,scope_id,
                artifact_id,command_receipt_id,registered_by)
              VALUES (mid,p_tenant,1,at,at,p_source_ref,p_source_sha,p_artifact_hash,p_legacy_key,'BASELINED',p_scope,p_artifact_id,r.receipt_id,w.actor_id);
            admitted := true;
        EXCEPTION WHEN unique_violation THEN
            admitted := false;   -- the protected source is already held (here or in another tenant): never copied, never disclosed
        END;
    END IF;
    IF NOT admitted THEN
        fid := gen_random_uuid(); focc := gen_random_uuid(); at := clock_timestamp();
        INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (focc,p_tenant,1,at,at,'img.protected_source_refusal',fid::text||'/RegisterBaselineEvidence',h,w.actor_id,at,at,'RECORDED');
        INSERT INTO img.protected_source_refusal (id,tenant_id,scope_id,actor_id,authority_decision_id,occurrence_id,attempt_digest,attempted_at)
          VALUES (fid,p_tenant,p_scope,w.actor_id,w.authority_decision_id,focc,h,at);
        PERFORM api._append_audit(p_tenant, p_scope, w.actor_id, focc, 'RegisterBaselineEvidence', 'img.protected_source_refusal', fid, h);
        RETURN QUERY SELECT 'REFUSED'::text, 'PROTECTED_SOURCE_NOT_ADMITTED'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::bigint, false;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT x.* INTO m FROM img.protected_baseline_manifest x WHERE (x.tenant_id,x.id)=(p_tenant,mid);
    s := api._append_audit(p_tenant, p_scope, w.actor_id, r.occurrence_id, 'RegisterBaselineEvidence', 'img.protected_baseline_manifest', mid, h);
    cr := img._config_receipt(p_tenant, p_scope, r.receipt_id, NULL, mid, w.authority_decision_id, 'CFG-50-RegisterBaselineEvidence',
        jsonb_build_array(jsonb_build_object('kind','img.protected_baseline_manifest','role','ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY','id',mid,'version',1,
            'projection',img._manifest_projection(m),'provenance',pv)));
    RETURN QUERY SELECT 'BASELINED'::text, NULL::text, mid, r.receipt_id, cr, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 2. protected scope binding: propose / certify (another person) / revoke
CREATE FUNCTION api.img_propose_scope_binding(p_subject text, p_tenant uuid, p_scope uuid, p_manifest uuid, p_owner_approval_artifact uuid,
    p_owner_approval_digest text, p_restricted_policy_version uuid, p_valid_from timestamptz, p_valid_to timestamptz, p_idempotency_key text)
RETURNS TABLE (binding_id uuid, binding_state text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); prior ops.command_receipt; sr iam.scope_registry; bid uuid := gen_random_uuid();
        r record; at timestamptz; s bigint; b img.protected_scope_binding; pv uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_manifest IS NULL OR p_owner_approval_artifact IS NULL OR p_restricted_policy_version IS NULL
       OR p_owner_approval_digest IS NULL OR p_owner_approval_digest COLLATE "C" !~ '^[0-9a-f]{64}$'
       OR p_valid_from IS NULL OR NOT isfinite(p_valid_from) OR (p_valid_to IS NOT NULL AND (NOT isfinite(p_valid_to) OR p_valid_to <= p_valid_from))
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'scope_binding_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('schema','img.propose_protected_scope_binding.request.v2','action','ProposeProtectedScopeBinding','tenant_id',p_tenant,'scope_id',p_scope,'manifest_id',p_manifest,
            'owner_approval_artifact_id',p_owner_approval_artifact,'owner_approval_digest',p_owner_approval_digest,'restricted_policy_version_id',p_restricted_policy_version,
            'valid_from',api._instant(p_valid_from),'valid_to',CASE WHEN p_valid_to IS NULL THEN NULL ELSE api._instant(p_valid_to) END));
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, p_scope, 'ProposeProtectedScopeBinding');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ProposeProtectedScopeBinding');
    prior := img._replay(p_tenant, 'ProposeProtectedScopeBinding', p_idempotency_key, w.actor_id, h, p_scope);
    IF prior.id IS NOT NULL THEN
        SELECT x.* INTO b FROM img.protected_scope_binding x WHERE (x.tenant_id,x.command_receipt_id)=(p_tenant,prior.id);
        RETURN QUERY SELECT b.id, b.binding_state, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'img.protected_scope_binding',b.id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF p_valid_from < clock_timestamp() - interval '5 seconds' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    SELECT x.* INTO sr FROM iam.scope_registry x WHERE (x.tenant_id,x.id)=(p_tenant,p_scope);
    IF sr.scope_kind IS DISTINCT FROM 'BUSINESS' OR sr.business_id IS NULL THEN RAISE EXCEPTION 'protected_scope_must_be_business' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM img.protected_baseline_manifest x WHERE (x.tenant_id,x.id,x.scope_id)=(p_tenant,p_manifest,p_scope)) THEN
        RAISE EXCEPTION 'baseline_manifest_not_found_in_scope' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id,a.content_hash)=(p_tenant,p_owner_approval_artifact,p_owner_approval_digest)) THEN
        RAISE EXCEPTION 'owner_approval_artifact_not_found' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM pol.policy_version v WHERE (v.tenant_id,v.id)=(p_tenant,p_restricted_policy_version)
                   AND v.effective_from<=clock_timestamp() AND (v.effective_to IS NULL OR v.effective_to>clock_timestamp())) THEN
        RAISE EXCEPTION 'restricted_policy_version_not_in_force' USING ERRCODE='23514'; END IF;
    pv := img._provenance(p_tenant, p_owner_approval_artifact);
    PERFORM pg_advisory_xact_lock(hashtextextended('img.binding:'||p_tenant::text||':'||p_scope::text, 0));
    IF EXISTS (SELECT FROM img.protected_scope_binding x WHERE (x.tenant_id,x.scope_id)=(p_tenant,p_scope) AND x.binding_state IN ('PROPOSED','CERTIFIED')
               AND NOT EXISTS (SELECT FROM img.protected_scope_binding y WHERE (y.tenant_id,y.previous_binding_id)=(x.tenant_id,x.id))) THEN
        RAISE EXCEPTION 'protected_scope_binding_already_live: revoke the live binding first' USING ERRCODE='23505'; END IF;
    SELECT * INTO r FROM img._receipt(p_tenant, p_scope, w.actor_id, 'ProposeProtectedScopeBinding', p_idempotency_key, h, 'img.protected_scope_binding', bid);
    at := clock_timestamp();
    INSERT INTO img.protected_scope_binding (id,tenant_id,scope_id,business_id,baseline_manifest_id,owner_approval_digest,restricted_policy_version_id,valid_from,
        valid_to,binding_state,previous_binding_id,owner_approval_artifact_id,actor_id,command_receipt_id,created_at)
      VALUES (bid,p_tenant,p_scope,sr.business_id,p_manifest,p_owner_approval_digest,p_restricted_policy_version,p_valid_from,p_valid_to,'PROPOSED',NULL,
        p_owner_approval_artifact,w.actor_id,r.receipt_id,at);
    SELECT x.* INTO b FROM img.protected_scope_binding x WHERE (x.tenant_id,x.id)=(p_tenant,bid);
    s := api._append_audit(p_tenant, p_scope, w.actor_id, r.occurrence_id, 'ProposeProtectedScopeBinding', 'img.protected_scope_binding', bid, h);
    PERFORM img._config_receipt(p_tenant, p_scope, r.receipt_id, bid, p_manifest, w.authority_decision_id, 'IMG-CAND-ProposeProtectedScopeBinding',
        jsonb_build_array(jsonb_build_object('kind','img.protected_scope_binding','role','ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY','id',bid,'version',1,
            'projection',img._binding_projection(b),'provenance',pv)));
    RETURN QUERY SELECT bid, 'PROPOSED'::text, r.receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- one successor row (CERTIFIED or REVOKED) for the live head of a binding chain. Shared by certify and revoke (private).
CREATE FUNCTION img._binding_successor(p_subject text, p_tenant uuid, p_binding uuid, p_to text, p_reason text, p_idempotency_key text, p_schema text)
RETURNS TABLE (binding_id uuid, binding_state text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ak text := CASE p_to WHEN 'CERTIFIED' THEN 'CertifyProtectedScopeBinding' ELSE 'RevokeProtectedScopeBinding' END;
        w record; h char(64); prior ops.command_receipt; head img.protected_scope_binding; b img.protected_scope_binding; sc uuid; nid uuid := gen_random_uuid();
        r record; at timestamptz; s bigint; pv uuid;
BEGIN
    IF p_tenant IS NULL OR p_binding IS NULL OR p_to NOT IN ('CERTIFIED','REVOKED') OR p_schema IS NULL
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 OR p_reason !~ '[^[:space:]]'
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'scope_binding_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('schema',p_schema,'action',ak,'tenant_id',p_tenant,'binding_id',p_binding,'reason',p_reason));
    -- the binding's scope is read with the definer's own rights before authority only to name the exact scope; an unknown id is refused as
    -- authority held, exactly like a scope the caller holds no grant in (nothing is disclosed)
    PERFORM api._aud_context(p_tenant);
    SELECT x.scope_id INTO sc FROM img.protected_scope_binding x WHERE (x.tenant_id,x.id)=(p_tenant,p_binding);
    PERFORM set_config('c10.aud_tenant', '', true);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, ak);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission(ak);
    prior := img._replay(p_tenant, ak, p_idempotency_key, w.actor_id, h, sc);
    IF prior.id IS NOT NULL THEN
        SELECT x.* INTO b FROM img.protected_scope_binding x WHERE (x.tenant_id,x.command_receipt_id)=(p_tenant,prior.id);
        RETURN QUERY SELECT b.id, b.binding_state, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'img.protected_scope_binding',b.id)), true;
        RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('img.binding:'||p_tenant::text||':'||sc::text, 0));
    SELECT x.* INTO head FROM img.protected_scope_binding x WHERE (x.tenant_id,x.id)=(p_tenant,p_binding);
    IF EXISTS (SELECT FROM img.protected_scope_binding y WHERE (y.tenant_id,y.previous_binding_id)=(p_tenant,head.id)) THEN
        RAISE EXCEPTION 'scope_binding_not_head: a later row of this binding chain exists' USING ERRCODE='40001'; END IF;
    IF head.binding_state='REVOKED' THEN RAISE EXCEPTION 'scope_binding_revoked' USING ERRCODE='23514'; END IF;
    IF p_to='CERTIFIED' THEN
        IF head.binding_state<>'PROPOSED' THEN RAISE EXCEPTION 'scope_binding_not_proposed' USING ERRCODE='23514'; END IF;
        -- mandatory separation: the certifier is never the proposer (not a setting)
        IF w.actor_id=head.actor_id THEN RAISE EXCEPTION 'certifier_must_be_another_person' USING ERRCODE='42501'; END IF;
        IF NOT EXISTS (SELECT FROM pol.policy_version v WHERE (v.tenant_id,v.id)=(p_tenant,head.restricted_policy_version_id)
                       AND v.effective_from<=clock_timestamp() AND (v.effective_to IS NULL OR v.effective_to>clock_timestamp())) THEN
            RAISE EXCEPTION 'restricted_policy_version_not_in_force' USING ERRCODE='23514'; END IF;
    END IF;
    pv := img._provenance(p_tenant, head.owner_approval_artifact_id);
    SELECT * INTO r FROM img._receipt(p_tenant, sc, w.actor_id, ak, p_idempotency_key, h, 'img.protected_scope_binding', nid);
    at := clock_timestamp();
    INSERT INTO img.protected_scope_binding (id,tenant_id,scope_id,business_id,baseline_manifest_id,owner_approval_digest,restricted_policy_version_id,valid_from,
        valid_to,binding_state,previous_binding_id,owner_approval_artifact_id,actor_id,command_receipt_id,created_at)
      VALUES (nid,p_tenant,sc,head.business_id,head.baseline_manifest_id,head.owner_approval_digest,head.restricted_policy_version_id,head.valid_from,head.valid_to,
        p_to,head.id,head.owner_approval_artifact_id,w.actor_id,r.receipt_id,at);
    SELECT x.* INTO b FROM img.protected_scope_binding x WHERE (x.tenant_id,x.id)=(p_tenant,nid);
    s := api._append_audit(p_tenant, sc, w.actor_id, r.occurrence_id, ak, 'img.protected_scope_binding', nid, h);
    PERFORM img._config_receipt(p_tenant, sc, r.receipt_id, nid, head.baseline_manifest_id, w.authority_decision_id, 'IMG-CAND-'||ak,
        jsonb_build_array(jsonb_build_object('kind','img.protected_scope_binding','role','ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY','id',nid,'version',1,
            'projection',img._binding_projection(b),'provenance',pv),
          jsonb_build_object('kind','img.protected_scope_binding','role','VERSION_OR_VERIFIED_BASIS','id',head.id,'version',1,
            'projection',img._binding_projection(head),'provenance',pv)));
    RETURN QUERY SELECT nid, p_to, r.receipt_id, s, false;
END $$;

CREATE FUNCTION api.img_certify_scope_binding(p_subject text, p_tenant uuid, p_binding uuid, p_reason text, p_idempotency_key text)
RETURNS TABLE (binding_id uuid, binding_state text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true);
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    RETURN QUERY SELECT * FROM img._binding_successor(p_subject, p_tenant, p_binding, 'CERTIFIED', p_reason, p_idempotency_key,
        'img.certify_protected_scope_binding.request.v2');
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE FUNCTION api.img_revoke_scope_binding(p_subject text, p_tenant uuid, p_binding uuid, p_reason text, p_idempotency_key text)
RETURNS TABLE (binding_id uuid, binding_state text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true);
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    RETURN QUERY SELECT * FROM img._binding_successor(p_subject, p_tenant, p_binding, 'REVOKED', p_reason, p_idempotency_key,
        'img.revoke_protected_scope_binding.request.v2');
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 3. OpenParityCase (candidate producer of the OPEN case the Master never produces)
CREATE FUNCTION api.img_open_parity_case(p_subject text, p_tenant uuid, p_scope uuid, p_manifest uuid, p_candidate_release uuid, p_test_key text,
    p_idempotency_key text)
RETURNS TABLE (parity_case_id uuid, state text, version bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$'; w record; h char(64); prior ops.command_receipt;
        b img.protected_scope_binding; env text; cid uuid := gen_random_uuid(); r record; at timestamptz; s bigint; c img.parity_case; mf img.protected_baseline_manifest;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_manifest IS NULL OR p_candidate_release IS NULL OR p_test_key IS NULL OR p_test_key COLLATE "C" !~ kp
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ kp THEN
        RAISE EXCEPTION 'parity_case_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('schema','img.open_parity_case.request.v2','action','OpenParityCase','tenant_id',p_tenant,'scope_id',p_scope,'manifest_id',p_manifest,
            'candidate_release_id',p_candidate_release,'test_key',p_test_key));
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, p_scope, 'OpenParityCase');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('OpenParityCase');
    prior := img._replay(p_tenant, 'OpenParityCase', p_idempotency_key, w.actor_id, h, p_scope);
    IF prior.id IS NOT NULL THEN
        SELECT x.* INTO c FROM img.parity_case x WHERE (x.tenant_id,x.open_receipt_id)=(p_tenant,prior.id);
        RETURN QUERY SELECT c.id, c.state, c.version, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id,a.action_key)=(p_tenant,'img.parity_case',c.id,'OpenParityCase')), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    b := img._certified_binding(p_tenant, p_scope, p_manifest);
    SELECT x.* INTO mf FROM img.protected_baseline_manifest x WHERE (x.tenant_id,x.id)=(p_tenant,p_manifest);
    SELECT x.environment INTO env FROM aud.release_identity x WHERE (x.tenant_id,x.id)=(p_tenant,p_candidate_release);
    IF env IS NULL THEN RAISE EXCEPTION 'candidate_release_not_found' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('img.parity:'||p_tenant::text||':'||p_manifest::text||':'||p_candidate_release::text, 0));
    IF EXISTS (SELECT FROM img.parity_case x WHERE (x.tenant_id,x.manifest_id,x.candidate_release_id,x.environment,x.test_key)
               =(p_tenant,p_manifest,p_candidate_release,env,p_test_key)) THEN
        RAISE EXCEPTION 'parity_case_already_open' USING ERRCODE='23505'; END IF;
    SELECT * INTO r FROM img._receipt(p_tenant, p_scope, w.actor_id, 'OpenParityCase', p_idempotency_key, h, 'img.parity_case', cid);
    at := clock_timestamp();
    INSERT INTO img.parity_case (id,tenant_id,version,created_at,updated_at,manifest_id,test_key,artifact_hash,result,state,scope_id,candidate_release_id,environment,
        test_receipt_id,evidence_receipt_id,open_receipt_id,record_receipt_id,recorded_by,recorded_at)
      VALUES (cid,p_tenant,1,at,at,p_manifest,p_test_key,NULL,'NOT_RUN','OPEN',p_scope,p_candidate_release,env,NULL,NULL,r.receipt_id,NULL,NULL,NULL);
    SELECT x.* INTO c FROM img.parity_case x WHERE (x.tenant_id,x.id)=(p_tenant,cid);
    s := api._append_audit(p_tenant, p_scope, w.actor_id, r.occurrence_id, 'OpenParityCase', 'img.parity_case', cid, h);
    PERFORM img._config_receipt(p_tenant, p_scope, r.receipt_id, b.id, p_manifest, w.authority_decision_id, 'IMG-CAND-OpenParityCase',
        jsonb_build_array(jsonb_build_object('kind','img.parity_case','role','ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY','id',cid,'version',1,
            'projection',img._case_projection(c),'provenance',img._provenance(p_tenant, mf.artifact_id)),
          jsonb_build_object('kind','img.protected_baseline_manifest','role','VERSION_OR_VERIFIED_BASIS','id',p_manifest,'version',1,
            'projection',img._manifest_projection(mf),'provenance',img._provenance(p_tenant, mf.artifact_id))));
    RETURN QUERY SELECT cid, 'OPEN'::text, 1::bigint, r.receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. RecordParityEvidence (CFG-50 record 178): OPEN -> RECORDED, truthful only
CREATE FUNCTION api.img_record_parity_evidence(p_subject text, p_tenant uuid, p_parity_case uuid, p_expected_version bigint, p_test_receipt uuid,
    p_artifact_hash text, p_result text, p_idempotency_key text)
RETURNS TABLE (parity_case_id uuid, state text, result text, version bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); prior ops.command_receipt; sc uuid; c img.parity_case; b img.protected_scope_binding;
        e aud.evidence_receipt; tr ops.command_receipt; r record; at timestamptz; s bigint; mf img.protected_baseline_manifest;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_parity_case IS NULL OR p_expected_version IS NULL OR p_test_receipt IS NULL
       OR p_artifact_hash IS NULL OR p_artifact_hash COLLATE "C" !~ '^[0-9a-f]{64}$'
       OR p_result IS NULL OR p_result NOT IN ('PASS','FAIL','OPEN','NOT_RUN')
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'parity_evidence_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_result IN ('OPEN','NOT_RUN') THEN   -- 049 admits only PASS/FAIL test evidence: there is no truthful receipt for these results
        RAISE EXCEPTION 'HELD: PARITY_RESULT_WITHOUT_EVIDENCE: RecordParityEvidence result % has no admitted test evidence; re-entry when 049 admits it', p_result
            USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('schema','img.record_parity_evidence.request.v2','action','RecordParityEvidence','tenant_id',p_tenant,'parity_case_id',p_parity_case,
            'expected_version',p_expected_version,'test_receipt_id',p_test_receipt,'artifact_hash',p_artifact_hash,'result',p_result));
    PERFORM api._aud_context(p_tenant);
    SELECT x.scope_id INTO sc FROM img.parity_case x WHERE (x.tenant_id,x.id)=(p_tenant,p_parity_case);
    PERFORM set_config('c10.aud_tenant', '', true);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;   -- unknown = not authorized: nothing disclosed
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RecordParityEvidence');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordParityEvidence');
    prior := img._replay(p_tenant, 'RecordParityEvidence', p_idempotency_key, w.actor_id, h, sc);
    IF prior.id IS NOT NULL THEN
        SELECT x.* INTO c FROM img.parity_case x WHERE (x.tenant_id,x.record_receipt_id)=(p_tenant,prior.id);
        RETURN QUERY SELECT c.id, c.state, c.result, c.version, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id,a.action_key)=(p_tenant,'img.parity_case',c.id,'RecordParityEvidence')), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('img.parity_case:'||p_tenant::text||':'||p_parity_case::text, 0));
    SELECT x.* INTO c FROM img.parity_case x WHERE (x.tenant_id,x.id)=(p_tenant,p_parity_case) FOR UPDATE;
    b := img._certified_binding(p_tenant, sc, c.manifest_id);
    IF c.state<>'OPEN' THEN RAISE EXCEPTION 'parity_case_already_recorded' USING ERRCODE='23514'; END IF;
    IF c.version<>p_expected_version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    -- truthful: the receipt is a RecordEvidence receipt whose evidence names exactly this candidate release, environment, test, artifact and result
    SELECT x.* INTO tr FROM ops.command_receipt x WHERE (x.tenant_id,x.id)=(p_tenant,p_test_receipt);
    SELECT x.* INTO e FROM aud.evidence_receipt x WHERE (x.tenant_id,x.source_receipt_id)=(p_tenant,p_test_receipt) ORDER BY x.recorded_at DESC LIMIT 1;
    IF tr.id IS NULL OR tr.action_key<>'RecordEvidence' OR e.id IS NULL THEN RAISE EXCEPTION 'test_receipt_not_found' USING ERRCODE='23503'; END IF;
    IF e.subject_ref_kind<>'aud.release_identity' OR e.subject_ref<>c.candidate_release_id OR e.environment<>c.environment OR e.test_id<>c.test_key
       OR e.artifact_hash<>p_artifact_hash OR e.result<>p_result THEN
        RAISE EXCEPTION 'parity_evidence_not_truthful: the test receipt does not record this release, environment, test, artifact and result' USING ERRCODE='23514'; END IF;
    -- recorder separation (Owner setting, safest default ANOTHER_PERSON): the recorder is not the person who recorded the test evidence.
    -- R2: a deployment-owned 049 mandatory separation floor for IMG parity recording is never relaxed by SELF_ALLOWED.
    IF w.actor_id = tr.actor_id AND (img._setting(p_tenant, sc, 'parity.recorder_separation') <> 'SELF_ALLOWED'
       OR EXISTS (SELECT FROM aud.verification_work_kind k WHERE k.work_kind='IMG_PARITY_RECORDING' AND k.mandatory_separation)) THEN
        RAISE EXCEPTION 'parity_recorder_must_be_another_person: parity.recorder_separation is ANOTHER_PERSON' USING ERRCODE='42501'; END IF;
    SELECT * INTO r FROM img._receipt(p_tenant, sc, w.actor_id, 'RecordParityEvidence', p_idempotency_key, h, 'img.parity_case', c.id);
    at := clock_timestamp();
    UPDATE img.parity_case x SET version=x.version+1, updated_at=at, state='RECORDED', result=p_result, artifact_hash=p_artifact_hash, test_receipt_id=tr.id,
        evidence_receipt_id=e.id, record_receipt_id=r.receipt_id, recorded_by=w.actor_id, recorded_at=at
     WHERE (x.tenant_id,x.id)=(p_tenant,c.id) AND x.version=p_expected_version;
    SELECT x.* INTO c FROM img.parity_case x WHERE (x.tenant_id,x.id)=(p_tenant,p_parity_case);
    SELECT x.* INTO mf FROM img.protected_baseline_manifest x WHERE (x.tenant_id,x.id)=(p_tenant,c.manifest_id);
    s := api._append_audit(p_tenant, sc, w.actor_id, r.occurrence_id, 'RecordParityEvidence', 'img.parity_case', c.id, h);
    PERFORM img._config_receipt(p_tenant, sc, r.receipt_id, b.id, c.manifest_id, w.authority_decision_id, 'CFG-50-RecordParityEvidence',
        jsonb_build_array(jsonb_build_object('kind','img.parity_case','role','ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY','id',c.id,'version',c.version,
            'projection',img._case_projection(c),'provenance',img._provenance(p_tenant, e.artifact_ref)),
          jsonb_build_object('kind','img.protected_baseline_manifest','role','VERSION_OR_VERIFIED_BASIS','id',mf.id,'version',1,
            'projection',img._manifest_projection(mf),'provenance',img._provenance(p_tenant, mf.artifact_id))));
    RETURN QUERY SELECT c.id, c.state, c.result, c.version, r.receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. ProposeBridge (CFG-50 record 179): WRITER_HELD (R2 MC-IMG-07/08/09)
-- Typed input is validated, then HELD before authority or any protected read, because two parents are not admitted:
--   MC-IMG-07: a SCOPED protected RequestAction lifecycle. 052 RequestAction is tenant-root only: a root request would show protected ids and
--              hashes to every root request reader, and nothing proves the requester cannot review. R1's root request path is removed (no
--              img.bridge_payload, no root ProposeBridge subject); re-entry: a scoped protected request/review lifecycle (B09).
--   MC-IMG-09: a versioned canonical release parity manifest. The required parity set must come from it, not from the cases opened; the
--              opened set is only a floor here. Re-entry: the release manifest producer (B09).
-- What the bridge row WILL hold when re-entered is fixed by the table now: approval_ref is pol.review_decision only; rollback_ref is candidate
-- evidence only (rollback_evidence_status CANDIDATE_ONLY, no PASS claim; REC backup/restore HELD to B09); a bridge proposed under
-- bridge.parity_gate = ALL_RECORDED is a diagnostic PROPOSED record and never activation eligible.
-- The preconditions the writer runs at re-entry, after exact-scope authority (private; c10_definer only; no application surface). Returns the
-- record a proposal would be: PROPOSED, the gate in force, diagnostic under ALL_RECORDED, never activation eligible.
CREATE FUNCTION img._bridge_preconditions(p_tenant uuid, p_scope uuid, p_manifest uuid, p_mapping_artifact uuid, p_rollback_artifact uuid,
    p_candidate_release uuid, p_parity_case_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog, pg_temp AS $$
DECLARE b img.protected_scope_binding; mf img.protected_baseline_manifest; gate text; n integer;
BEGIN
    IF p_tenant IS NULL OR p_scope IS NULL OR p_manifest IS NULL OR p_mapping_artifact IS NULL OR p_rollback_artifact IS NULL OR p_candidate_release IS NULL
       OR p_mapping_artifact = p_rollback_artifact OR p_parity_case_ids IS NULL OR coalesce(array_ndims(p_parity_case_ids),0) <> 1
       OR cardinality(p_parity_case_ids) NOT BETWEEN 1 AND 1000 OR array_position(p_parity_case_ids, NULL) IS NOT NULL
       OR (SELECT count(DISTINCT x) FROM unnest(p_parity_case_ids) x) <> cardinality(p_parity_case_ids) THEN
        RAISE EXCEPTION 'bridge_request_invalid' USING ERRCODE='23514'; END IF;
    b := img._certified_binding(p_tenant, p_scope, p_manifest);
    SELECT x.* INTO mf FROM img.protected_baseline_manifest x WHERE (x.tenant_id,x.id,x.scope_id)=(p_tenant,p_manifest,p_scope);
    IF mf.id IS NULL THEN RAISE EXCEPTION 'baseline_manifest_not_found_in_scope' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id)=(p_tenant,p_mapping_artifact))
       OR NOT EXISTS (SELECT FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id)=(p_tenant,p_rollback_artifact)) THEN
        RAISE EXCEPTION 'bridge_artifact_not_found' USING ERRCODE='23503'; END IF;
    -- every named case belongs to this manifest and candidate release; the set is at least every OPENED case (a floor: the REQUIRED set comes
    -- from a versioned canonical release parity manifest, which is HELD, MC-IMG-09)
    SELECT count(*) INTO n FROM img.parity_case x WHERE x.tenant_id=p_tenant AND x.id = ANY (p_parity_case_ids)
       AND x.manifest_id=p_manifest AND x.candidate_release_id=p_candidate_release;
    IF n <> cardinality(p_parity_case_ids) THEN RAISE EXCEPTION 'parity_case_not_in_manifest_release' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM img.parity_case x WHERE (x.tenant_id,x.manifest_id,x.candidate_release_id)=(p_tenant,p_manifest,p_candidate_release)
               AND NOT (x.id = ANY (p_parity_case_ids))) THEN
        RAISE EXCEPTION 'parity_case_set_incomplete: every opened parity case of this manifest and candidate release is bound' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM img.parity_case x WHERE x.tenant_id=p_tenant AND x.id = ANY (p_parity_case_ids) AND x.state<>'RECORDED') THEN
        RAISE EXCEPTION 'parity_case_not_recorded' USING ERRCODE='23514'; END IF;
    gate := img._setting(p_tenant, p_scope, 'bridge.parity_gate');
    IF gate <> 'ALL_RECORDED' AND EXISTS (SELECT FROM img.parity_case x WHERE x.tenant_id=p_tenant AND x.id = ANY (p_parity_case_ids) AND x.result<>'PASS') THEN
        RAISE EXCEPTION 'parity_gate_not_met: bridge.parity_gate is ALL_PASS and a bound case is not PASS' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('state','PROPOSED','parity_gate',gate,'diagnostic',gate='ALL_RECORDED','activation_eligible',false,
        'rollback_evidence_status','CANDIDATE_ONLY','approval_ref_kind','pol.review_decision','parity_case_count',n);
END $$;

-- The writer: typed input validated (discloses nothing), then HELD for every caller before authority or any protected read. ProposeBridge is
-- HELD in iam.grantable_action, so it is never granted nor resolved (048/051); a grant row cannot reach it.
CREATE FUNCTION api.img_propose_bridge(p_subject text, p_tenant uuid, p_scope uuid, p_manifest uuid, p_mapping_artifact uuid, p_rollback_artifact uuid,
    p_candidate_release uuid, p_parity_case_ids uuid[], p_idempotency_key text)
RETURNS TABLE (bridge_proposal_id uuid, state text, diagnostic boolean, activation_eligible boolean, command_receipt_id uuid, configuration_receipt_id uuid,
               audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- request schema img.propose_bridge.request.v2 (img.command_schema)
    IF p_tenant IS NULL OR p_scope IS NULL OR p_manifest IS NULL OR p_mapping_artifact IS NULL OR p_rollback_artifact IS NULL OR p_candidate_release IS NULL
       OR p_mapping_artifact = p_rollback_artifact
       OR p_parity_case_ids IS NULL OR coalesce(array_ndims(p_parity_case_ids),0) <> 1 OR cardinality(p_parity_case_ids) NOT BETWEEN 1 AND 1000
       OR array_position(p_parity_case_ids, NULL) IS NOT NULL OR (SELECT count(DISTINCT x) FROM unnest(p_parity_case_ids) x) <> cardinality(p_parity_case_ids)
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'bridge_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: PROPOSE_BRIDGE_HELD: no bridge proposal is written and nothing protected is read: MC-IMG-07 scoped protected RequestAction lifecycle (protected request visibility, requester cannot review) and MC-IMG-09 versioned canonical release parity manifest (required parity set) are not admitted; re-entry: B09 admission of both parents, then registry SUPPORTED and img._bridge_preconditions after exact-scope authority'
        USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 6. protected settings (MC-IMG-13, MC04 Part B3): proposal, then apply
-- ProposeImgProtectedSetting writes an immutable proposal: the exact old and new value, scope, key, expected version (CAS), reason, and the
-- change payload + digest an independent reviewer approves. ConfigureImgProtectedSetting applies one proposal once:
--   TIGHTEN (to a safer value): directly, by another person than the proposer while protected_setting.second_reviewer = REQUIRED (default);
--   RELAX (to a less safe value): ONLY by adopting a tenant-root RequestAction('ConfigureImgProtectedSetting') whose requested payload is
--     exactly the proposal's change payload, approved by the Owner's POL route (independent reviewers; the requester never reviews), adopted
--     by its requester (= the proposer) through api._adopt_request; approval_ref = the final APPROVE decision. The change payload names only
--     governance metadata (setting key/values, scope id, version), never a protected source, artifact or parity id (MC-IMG-07 note).
-- R1's unreviewed relaxation path (a direct api.img_configure_protected_setting(scope,key,value,...)) is removed.
CREATE FUNCTION img._setting_seq(p_tenant uuid, p_scope uuid, p_key text) RETURNS bigint
LANGUAGE sql STABLE SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce((SELECT max(s.seq) FROM img.protected_setting s WHERE (s.tenant_id,s.scope_id,s.setting_key)=(p_tenant,p_scope,p_key)),0) $$;
CREATE FUNCTION img._proposal_projection(x img.protected_setting_proposal) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('id',x.id,'scope_id',x.scope_id,'setting_key',x.setting_key,'old_value',x.old_value,'new_value',x.new_value,
        'direction',x.direction,'expected_seq',x.expected_seq,'change_digest',x.change_digest) $$;
CREATE FUNCTION img._setting_projection(x img.protected_setting) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('id',x.id,'scope_id',x.scope_id,'setting_key',x.setting_key,'seq',x.seq,'value',x.value,'previous_value',x.previous_value,
        'direction',x.direction,'proposal_id',x.proposal_id,'review_request_id',x.review_request_id,'approval_ref',x.approval_ref) $$;

CREATE FUNCTION api.img_propose_protected_setting(p_subject text, p_tenant uuid, p_scope uuid, p_key text, p_value text, p_expected_seq bigint,
    p_reason text, p_idempotency_key text)
RETURNS TABLE (proposal_id uuid, setting_key text, old_value text, new_value text, direction text, expected_seq bigint, change_payload jsonb,
               change_digest text, command_receipt_id uuid, configuration_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); prior ops.command_receipt; kind text; cur bigint; curv text;
        pid uuid := gen_random_uuid(); dir text; pl jsonb; dg char(64); r record; at timestamptz; s bigint; cr uuid; x0 img.protected_setting_proposal;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_expected_seq IS NULL OR p_expected_seq < 0
       OR p_key IS NULL OR img.setting_default(p_key) IS NULL OR p_value IS NULL OR img.setting_rank(p_key, p_value) IS NULL
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 OR p_reason !~ '[^[:space:]]'
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'img_setting_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('schema','img.propose_img_protected_setting.request.v2','action','ProposeImgProtectedSetting','tenant_id',p_tenant,
            'scope_id',p_scope,'setting_key',p_key,'value',p_value,'expected_seq',p_expected_seq,'reason',p_reason));
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, p_scope, 'ProposeImgProtectedSetting');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ProposeImgProtectedSetting');
    prior := img._replay(p_tenant, 'ProposeImgProtectedSetting', p_idempotency_key, w.actor_id, h, p_scope);
    IF prior.id IS NOT NULL THEN
        SELECT x.* INTO x0 FROM img.protected_setting_proposal x WHERE (x.tenant_id,x.command_receipt_id)=(p_tenant,prior.id);
        RETURN QUERY SELECT x0.id, x0.setting_key, x0.old_value, x0.new_value, x0.direction, x0.expected_seq, x0.change_payload, x0.change_digest::text, prior.id,
            (SELECT c.id FROM img.protected_configuration_receipt c WHERE (c.tenant_id,c.command_receipt_id)=(p_tenant,prior.id)),
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'img.protected_setting_proposal',x0.id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT x.scope_kind INTO kind FROM iam.scope_registry x WHERE (x.tenant_id,x.id)=(p_tenant,p_scope);
    IF kind IS DISTINCT FROM 'BUSINESS' THEN RAISE EXCEPTION 'protected_scope_must_be_business' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('img.setting:'||p_tenant::text||':'||p_scope::text||':'||p_key, 0));
    cur := img._setting_seq(p_tenant, p_scope, p_key); curv := img._setting(p_tenant, p_scope, p_key);
    IF cur <> p_expected_seq THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    IF curv = p_value THEN RAISE EXCEPTION 'setting_unchanged' USING ERRCODE='23514'; END IF;
    dir := CASE WHEN img.setting_rank(p_key, p_value) > img.setting_rank(p_key, curv) THEN 'RELAX' ELSE 'TIGHTEN' END;
    pl := jsonb_build_object('kind','img.protected_setting_change.v1','schema_version','img.protected_setting.v1','proposal_id',pid,'scope_id',p_scope,
            'setting_key',p_key,'old_value',curv,'new_value',p_value,'expected_seq',cur);
    dg := api._payload_hash(pl);
    SELECT * INTO r FROM img._receipt(p_tenant, p_scope, w.actor_id, 'ProposeImgProtectedSetting', p_idempotency_key, h, 'img.protected_setting_proposal', pid);
    at := clock_timestamp();
    INSERT INTO img.protected_setting_proposal (id,tenant_id,scope_id,setting_key,old_value,new_value,direction,expected_seq,change_payload,change_digest,reason,
        proposed_by,authority_decision_id,command_receipt_id,created_at)
      VALUES (pid,p_tenant,p_scope,p_key,curv,p_value,dir,cur,pl,dg,p_reason,w.actor_id,w.authority_decision_id,r.receipt_id,at);
    SELECT x.* INTO x0 FROM img.protected_setting_proposal x WHERE (x.tenant_id,x.id)=(p_tenant,pid);
    s := api._append_audit(p_tenant, p_scope, w.actor_id, r.occurrence_id, 'ProposeImgProtectedSetting', 'img.protected_setting_proposal', pid, h);
    cr := img._config_receipt(p_tenant, p_scope, r.receipt_id, NULL, NULL, w.authority_decision_id, 'IMG-CAND-ProposeImgProtectedSetting',
        jsonb_build_array(jsonb_build_object('kind','img.protected_setting_proposal','role','ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY','id',pid,'version',1,
            'projection',img._proposal_projection(x0),'provenance',NULL)));
    RETURN QUERY SELECT pid, p_key, curv, p_value, dir, cur, pl, dg::text, r.receipt_id, cr, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE FUNCTION api.img_configure_protected_setting(p_subject text, p_tenant uuid, p_proposal uuid, p_expected_seq bigint, p_request uuid,
    p_expected_request_version bigint, p_request_payload_hash text, p_idempotency_key text)
RETURNS TABLE (setting_id uuid, setting_key text, value text, seq bigint, direction text, approval_ref uuid, command_receipt_id uuid,
               configuration_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); prior ops.command_receipt; sc uuid; p img.protected_setting_proposal;
        cur bigint; sid uuid := gen_random_uuid(); ad record; dec uuid; rcp uuid; occ uuid; at timestamptz; s bigint; cr uuid; x0 img.protected_setting; r record;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_proposal IS NULL OR p_expected_seq IS NULL OR p_expected_seq < 0
       OR (p_request IS NULL) <> (p_expected_request_version IS NULL) OR (p_request IS NULL) <> (p_request_payload_hash IS NULL)
       OR p_expected_request_version < 0 OR p_request_payload_hash COLLATE "C" !~ '^[0-9a-f]{64}$'
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'img_setting_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('schema','img.configure_img_protected_setting.request.v2','action','ConfigureImgProtectedSetting',
            'tenant_id',p_tenant,'proposal_id',p_proposal,'expected_seq',p_expected_seq,'request_id',p_request,'expected_request_version',p_expected_request_version,
            'request_payload_hash',p_request_payload_hash));
    -- the proposal's scope is read only to name the exact scope; an unknown proposal is refused as authority held (nothing disclosed)
    PERFORM api._aud_context(p_tenant);
    SELECT x.scope_id INTO sc FROM img.protected_setting_proposal x WHERE (x.tenant_id,x.id)=(p_tenant,p_proposal);
    PERFORM set_config('c10.aud_tenant', '', true);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ConfigureImgProtectedSetting');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ConfigureImgProtectedSetting');
    SELECT x.* INTO p FROM img.protected_setting_proposal x WHERE (x.tenant_id,x.id)=(p_tenant,p_proposal);
    -- replay: a TIGHTEN apply is replayed by its own receipt; a RELAX apply by the adoption receipt (api._adopt_request checks actor and payload)
    PERFORM pg_advisory_xact_lock(hashtextextended('img.key:'||p_tenant::text||':ConfigureImgProtectedSetting:'||p_idempotency_key, 0));
    SELECT x.* INTO prior FROM ops.command_receipt x WHERE (x.tenant_id,x.action_key,x.idempotency_key)=(p_tenant,'ConfigureImgProtectedSetting',p_idempotency_key);
    IF prior.id IS NOT NULL THEN
        IF prior.request_ref IS NULL THEN
            prior := img._replay(p_tenant, 'ConfigureImgProtectedSetting', p_idempotency_key, w.actor_id, h, sc);
        ELSIF p_request IS NULL THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505';
        ELSE
            SELECT * INTO ad FROM api._adopt_request(p_subject, p_tenant, p_request, 'ConfigureImgProtectedSetting', p_expected_request_version,
                p_request_payload_hash, p.change_digest, ARRAY[sid], img._receipt_projection('ConfigureImgProtectedSetting'), p_idempotency_key);
            PERFORM api._aud_context(p_tenant);
        END IF;
        SELECT x.* INTO x0 FROM img.protected_setting x WHERE (x.tenant_id,x.command_receipt_id)=(p_tenant,prior.id);
        IF x0.id IS NULL OR x0.proposal_id <> p_proposal THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x0.id, x0.setting_key, x0.value, x0.seq, x0.direction, x0.approval_ref, prior.id,
            (SELECT c.id FROM img.protected_configuration_receipt c WHERE (c.tenant_id,c.command_receipt_id)=(p_tenant,prior.id)),
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'img.protected_setting',x0.id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('img.setting:'||p_tenant::text||':'||sc::text||':'||p.setting_key, 0));
    IF EXISTS (SELECT FROM img.protected_setting x WHERE (x.tenant_id,x.proposal_id)=(p_tenant,p.id)) THEN
        RAISE EXCEPTION 'setting_proposal_already_applied' USING ERRCODE='23505'; END IF;
    cur := img._setting_seq(p_tenant, sc, p.setting_key);
    IF cur <> p.expected_seq OR cur <> p_expected_seq THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    IF p.direction = 'TIGHTEN' THEN
        IF p_request IS NOT NULL THEN RAISE EXCEPTION 'img_setting_request_invalid: a tightening adopts no review request' USING ERRCODE='23514'; END IF;
        IF img._setting(p_tenant, sc, 'protected_setting.second_reviewer') = 'REQUIRED' AND w.actor_id = p.proposed_by THEN
            RAISE EXCEPTION 'second_reviewer_required' USING ERRCODE='42501'; END IF;
        SELECT * INTO r FROM img._receipt(p_tenant, sc, w.actor_id, 'ConfigureImgProtectedSetting', p_idempotency_key, h, 'img.protected_setting', sid);
        rcp := r.receipt_id; occ := r.occurrence_id;
    ELSE
        -- a relaxation is never applied without an independent review of exactly this change (Part B3)
        IF p_request IS NULL THEN RAISE EXCEPTION 'relaxation_requires_independent_review' USING ERRCODE='42501'; END IF;
        IF w.actor_id <> p.proposed_by THEN RAISE EXCEPTION 'adopter_not_requester' USING ERRCODE='42501'; END IF;
        SELECT * INTO ad FROM api._adopt_request(p_subject, p_tenant, p_request, 'ConfigureImgProtectedSetting', p_expected_request_version,
            p_request_payload_hash, p.change_digest, ARRAY[sid], img._receipt_projection('ConfigureImgProtectedSetting'), p_idempotency_key);
        PERFORM api._aud_context(p_tenant);
        SELECT x.final_review_decision_id INTO dec FROM pol.review_intent_consumption x WHERE (x.tenant_id,x.id)=(p_tenant,ad.consumption_id);
        rcp := ad.target_receipt_id;
        SELECT x.occurrence_id INTO occ FROM ops.command_receipt x WHERE (x.tenant_id,x.id)=(p_tenant,rcp);
    END IF;
    at := clock_timestamp();
    INSERT INTO img.protected_setting (id,tenant_id,scope_id,setting_key,seq,value,previous_value,direction,schema_version,proposal_id,review_request_id,
        approval_ref,reason,actor_id,authority_decision_id,command_receipt_id,created_at)
      VALUES (sid,p_tenant,sc,p.setting_key,cur+1,p.new_value,p.old_value,p.direction,'img.protected_setting.v1',p.id,
        CASE WHEN p.direction='RELAX' THEN p_request END,dec,p.reason,w.actor_id,w.authority_decision_id,rcp,at);
    SELECT x.* INTO x0 FROM img.protected_setting x WHERE (x.tenant_id,x.id)=(p_tenant,sid);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ConfigureImgProtectedSetting', 'img.protected_setting', sid, h);
    cr := img._config_receipt(p_tenant, sc, rcp, NULL, NULL, w.authority_decision_id, 'IMG-CAND-ConfigureImgProtectedSetting',
        jsonb_build_array(jsonb_build_object('kind','img.protected_setting','role','ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY','id',sid,'version',1,
            'projection',img._setting_projection(x0),'provenance',NULL),
          jsonb_build_object('kind','img.protected_setting_proposal','role','VERSION_OR_VERIFIED_BASIS','id',p.id,'version',1,
            'projection',img._proposal_projection(p),'provenance',NULL)));
    RETURN QUERY SELECT sid, p.setting_key, p.new_value, cur+1, p.direction, dec, rcp, cr, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. ReadProtectedImgStatus: minimized, exact grant + certified binding
-- R2 MC-IMG-11: this is the ONE protected scoped adapter that reads img; nothing generic (resolver, search, analytics, support, snapshots)
-- reaches img. It exposes hashes, states and ids of this scope only: never source_ref or artifact bytes. Every read is an authority decision.
CREATE FUNCTION api.img_read_protected_status(p_subject text, p_tenant uuid, p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; b img.protected_scope_binding; mf img.protected_baseline_manifest; out jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL THEN RAISE EXCEPTION 'img_read_request_invalid' USING ERRCODE='23514'; END IF;
    -- request schema img.read_protected_img.request.v2 (img.command_schema)
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, p_scope, 'ReadProtectedImg');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReadProtectedImg');
    b := img._certified_binding(p_tenant, p_scope, NULL);
    SELECT x.* INTO mf FROM img.protected_baseline_manifest x WHERE (x.tenant_id,x.id)=(p_tenant,b.baseline_manifest_id);
    out := jsonb_build_object(
        'scope_id',p_scope,
        'binding',jsonb_build_object('id',b.id,'binding_state',b.binding_state,'valid_from',b.valid_from,'valid_to',b.valid_to,
                                     'owner_approval_digest',b.owner_approval_digest),
        'manifest',jsonb_build_object('id',mf.id,'legacy_key',mf.legacy_key,'source_sha',mf.source_sha,'artifact_hash',mf.artifact_hash,'state',mf.state),
        'parity_cases',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'test_key',c.test_key,'candidate_release_id',c.candidate_release_id,
                          'environment',c.environment,'state',c.state,'result',c.result,'artifact_hash',c.artifact_hash) ORDER BY c.test_key, c.id),'[]'::jsonb)
                        FROM img.parity_case c WHERE (c.tenant_id,c.manifest_id)=(p_tenant,mf.id)),
        'bridge_proposals',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'state',x.state,'proposal_digest',x.proposal_digest,
                          'parity_gate',x.parity_gate,'diagnostic',x.diagnostic,'activation_eligible',x.activation_eligible,
                          'rollback_evidence_status',x.rollback_evidence_status) ORDER BY x.created_at, x.id),'[]'::jsonb)
                        FROM img.bridge_proposal x WHERE (x.tenant_id,x.manifest_id)=(p_tenant,mf.id)),
        'settings',(SELECT jsonb_object_agg(k, jsonb_build_object('value',img._setting(p_tenant,p_scope,k),'seq',img._setting_seq(p_tenant,p_scope,k)))
                    FROM unnest(ARRAY['baseline.rebaseline','parity.recorder_separation','bridge.parity_gate','protected_setting.second_reviewer']) k),
        'propose_bridge','HELD',
        'parity_required_set','HELD',
        'rollback_evidence','CANDIDATE_ONLY',
        'rec_backup_restore','HELD',
        'img_bridge_lane','HELD',
        'activation_eligible',false,
        'held_reason','ProposeBridge HELD (MC-IMG-07 scoped protected request lifecycle; MC-IMG-09 versioned release parity manifest); REC backup/restore HELD (B09); IMG GO / IMG_BRIDGE activation has no admitted producer, attestation (07E35R) or Owner IMG GO; no protected data leaves this scope');
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN out;
END $$;

-- ---------------------------------------------------------------- 8. IMG_BRIDGE activation: HELD stub (no producer may exist yet)
CREATE FUNCTION api.img_request_bridge_activation(p_subject text, p_tenant uuid, p_bridge_proposal uuid, p_idempotency_key text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    RAISE EXCEPTION 'HELD: IMG_BRIDGE_LANE_HELD: IMG bridge activation (lane IMG_BRIDGE) has no admitted producer; re-entry: 07E35R IMG_BRIDGE attestation binding, Owner IMG GO (OD-08), B09 exit evidence, CORE 10 Lead integration'
        USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 9. registry rows (K-1, K-5). handler_migration '000' = unnumbered candidate (D-IMG-03)
-- R2 MC-IMG-15: 10 rows = 8 writers + ProposeBridge (HELD: not grantable through staff authority while it is a HELD writer) + the read.
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RegisterBaselineEvidence','NONMONETARY','img_register_baseline_evidence','000','SUPPORTED',false),
    ('ProposeProtectedScopeBinding','NONMONETARY','img_propose_scope_binding','000','SUPPORTED',false),
    ('CertifyProtectedScopeBinding','NONMONETARY','img_certify_scope_binding','000','SUPPORTED',false),
    ('RevokeProtectedScopeBinding','NONMONETARY','img_revoke_scope_binding','000','SUPPORTED',false),
    ('OpenParityCase','NONMONETARY','img_open_parity_case','000','SUPPORTED',false),
    ('RecordParityEvidence','NONMONETARY','img_record_parity_evidence','000','SUPPORTED',false),
    ('ProposeBridge','NONMONETARY','img_propose_bridge','000','HELD',false),
    ('ProposeImgProtectedSetting','NONMONETARY','img_propose_protected_setting','000','SUPPORTED',false),
    ('ConfigureImgProtectedSetting','NONMONETARY','img_configure_protected_setting','000','SUPPORTED',false),
    ('ReadProtectedImg','NONMONETARY','img_read_protected_status','000','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RegisterBaselineEvidence','MANDATORY','{img_register_baseline_evidence}','000','IMG candidate: CFG-50 RegisterBaselineEvidence (B09 protected baseline)'),
    ('ProposeProtectedScopeBinding','MANDATORY','{img_propose_scope_binding}','000','IMG candidate: protected scope binding proposal'),
    ('CertifyProtectedScopeBinding','MANDATORY','{img_certify_scope_binding}','000','IMG candidate: protected scope binding certification (another person)'),
    ('RevokeProtectedScopeBinding','MANDATORY','{img_revoke_scope_binding}','000','IMG candidate: protected scope binding revocation'),
    ('OpenParityCase','MANDATORY','{img_open_parity_case}','000','IMG candidate: OPEN parity case producer'),
    ('RecordParityEvidence','MANDATORY','{img_record_parity_evidence}','000','IMG candidate: CFG-50 RecordParityEvidence'),
    ('ProposeBridge','MANDATORY','{img_propose_bridge}','000','IMG candidate: CFG-50 ProposeBridge (HELD writer: checks, then HELD)'),
    ('ProposeImgProtectedSetting','MANDATORY','{img_propose_protected_setting}','000','IMG candidate: protected setting proposal (Part B3)'),
    ('ConfigureImgProtectedSetting','MANDATORY','{img_configure_protected_setting}','000','IMG candidate: protected setting apply (relaxation only after independent review)'),
    ('ReadProtectedImg','MANDATORY','{img_read_protected_status}','000','IMG candidate: minimized protected read');

-- ---------------------------------------------------------------- 10. typed command-schema registry (R2 MC-IMG-15), then immutable
INSERT INTO img.command_schema (function_signature, kind, action_key, request_schema_key, dispatch_key) VALUES
    ('api.img_register_baseline_evidence(text,uuid,uuid,text,text,text,uuid,text,text)','WRITER','RegisterBaselineEvidence',
        'img.register_baseline_evidence.request.v2','CFG-50-RegisterBaselineEvidence'),
    ('api.img_propose_scope_binding(text,uuid,uuid,uuid,uuid,text,uuid,timestamptz,timestamptz,text)','WRITER','ProposeProtectedScopeBinding',
        'img.propose_protected_scope_binding.request.v2','IMG-CAND-ProposeProtectedScopeBinding'),
    ('api.img_certify_scope_binding(text,uuid,uuid,text,text)','WRITER','CertifyProtectedScopeBinding',
        'img.certify_protected_scope_binding.request.v2','IMG-CAND-CertifyProtectedScopeBinding'),
    ('api.img_revoke_scope_binding(text,uuid,uuid,text,text)','WRITER','RevokeProtectedScopeBinding',
        'img.revoke_protected_scope_binding.request.v2','IMG-CAND-RevokeProtectedScopeBinding'),
    ('api.img_open_parity_case(text,uuid,uuid,uuid,uuid,text,text)','WRITER','OpenParityCase','img.open_parity_case.request.v2','IMG-CAND-OpenParityCase'),
    ('api.img_record_parity_evidence(text,uuid,uuid,bigint,uuid,text,text,text)','WRITER','RecordParityEvidence',
        'img.record_parity_evidence.request.v2','CFG-50-RecordParityEvidence'),
    ('api.img_propose_protected_setting(text,uuid,uuid,text,text,bigint,text,text)','WRITER','ProposeImgProtectedSetting',
        'img.propose_img_protected_setting.request.v2','IMG-CAND-ProposeImgProtectedSetting'),
    ('api.img_configure_protected_setting(text,uuid,uuid,bigint,uuid,bigint,text,text)','WRITER','ConfigureImgProtectedSetting',
        'img.configure_img_protected_setting.request.v2','IMG-CAND-ConfigureImgProtectedSetting'),
    ('api.img_propose_bridge(text,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],text)','WRITER_HELD','ProposeBridge','img.propose_bridge.request.v2',NULL),
    ('api.img_read_protected_status(text,uuid,uuid)','READ','ReadProtectedImg','img.read_protected_img.request.v2',NULL),
    ('api.img_request_bridge_activation(text,uuid,uuid,text)','STUB_HELD',NULL,'img.request_bridge_activation.request.v2',NULL);
CREATE TRIGGER img_command_schema_immutable BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON img.command_schema
    FOR EACH STATEMENT EXECUTE FUNCTION img.reject_change();
ALTER TABLE img.command_schema ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- 11. ownership and privileges
-- R2 MC-IMG-15 / MC-IMG-11: no public helper grant. The application roles get EXECUTE on the eleven api.img_* functions only: no img helper,
-- no USAGE on schema img (R1's img.bridge_payload grant and schema USAGE are removed).
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, n.nspname, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='img' AND p.proname IN ('_setting','_setting_seq','_certified_binding','_replay','_receipt','_receipt_projection','_provenance',
                    '_config_receipt','_manifest_projection','_binding_projection','_case_projection','_proposal_projection','_setting_projection','_binding_successor',
                    '_bridge_preconditions'))
                OR (n.nspname='api' AND p.proname IN ('img_register_baseline_evidence','img_propose_scope_binding','img_certify_scope_binding',
                    'img_revoke_scope_binding','img_open_parity_case','img_record_parity_evidence','img_propose_bridge','img_propose_protected_setting',
                    'img_configure_protected_setting','img_read_protected_status','img_request_bridge_activation')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
        END IF;
    END LOOP;
END $$;
