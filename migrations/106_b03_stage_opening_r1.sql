-- B03 C/21 StageOpening r1, synthetic-only (K-3 slice B03-S5-R1). Control CORE10_Q_BATON_CONTROL_3 C3-08 (Lead 5, 18 Dec 2026):
-- D2 lifts the C21 hold for StageOpening r1 ONLY: the outcome is a staged batch, VALIDATED or QUARANTINED, with NO economic effect (no fin /
-- inv row, no committed effect slot, a RECORDED receipt with effect_refs [] and no commit); a NEW successor K-1 key (K-1 rows are immutable,
-- 048; the 080 RegisterRuleDefinitionEvidence pattern); the independent reviewer requirement (OD-A3) stays with the approval, and C/22
-- ApproveOpening stays HELD exactly (OPENING_POSTING_HELD, 064, unchanged). D3: one source column maps to ONE target key; a request that maps
-- a column to two targets is refused 23514. Q6: an out-of-range or non-exact value is refused, never rounded or truncated. D5: this is 106;
-- the opening evidence pair is 105. D6: built from canonical f602b67. Fail-first suites: tests/b03-c21ff-postgres.mjs (FF-03, FF-07..FF-20;
-- FF-19 / FF-20 are the H-5.5 mapping cases: 200/201 populated, 300 mappings, UUID and header) and tests/b03-c21ne-postgres.mjs (NE-02,
-- NE-04, NE-05, NE-06-decision). The frozen B03 suites s5 (O5-01..O5-13) and exit (X-01) are amended by SA-029 / SA-030 (required_by 106).
--
-- Q5 (K-1 key names; the Lead's choice): StageOpening r1 is authorised by the NEW successor key StageOpeningR1 (NONMONETARY, handler
-- stage_opening, label 106, SUPPORTED, K-5 MANDATORY); the 064 StageOpening row stays HELD. The receipt keeps the command name
-- (action_key StageOpening, contract c21.stage-opening.synthetic.r1), as the C/299 receipt keeps RegisterEvidenceArtifact under its successor.
-- Q4: the source is the 105 opening source document c21.opening-source.synthetic.r1 (re-checked here before it is read).
--
-- C/21 api.stage_opening r1 (same signature, owner, ACL, SECURITY DEFINER and search_path as 064), in this order:
--   1. READ COMMITTED first (C1E03), the subject bound; the 064 request schema (1..300 mappings, as 064), narrowed for r1: a target key of
--      at most 145 characters (the longest key a quarantine coverage can name in full: 160 - len('REQUIRED_BLANK:')), and D3: every
--      source_column at most once (23514 opening_request_invalid; the 064 rule that every target_key is distinct still holds); header_row
--      must be 1 (23514 opening_header_row_unsupported: the r1 document carries its header as typed objects, not as a data row).
--   2. holds before authority, before any read: a conversion_version_id (55000 OPENING_CONVERSION_NOT_ADMITTED: a cell is converted only by
--      its header kind in r1); outside a live synthetic isolation context 55000 SYNTHETIC_CONTEXT_REQUIRED; a tenant that is not ACTIVE 55000.
--   3. the evidence fixes the scope (an unknown artifact meets authority at the tenant root: no existence oracle); authority StageOpeningR1 at
--      that scope; admission. 4. key lock and replay: a stored receipt is returned only after the bound actor, grant, scope chain and the single
--      tenant-root membership are re-proved at the live clock (the 104 lesson); another actor or a changed request 23505.
--   5. 23503 opening_artifact_unknown; 23514 opening_source_hash_mismatch (source_hash must be the artifact's content hash); the evidence scope
--      must be a current ENTITY scope (its legal entity is the batch entity; 23514 opening_scope_not_entity); as_of not in the future (23514
--      opening_as_of_future); one batch per (tenant, entity, source_hash, as_of) under a lock (23505 opening_batch_exists).
--   6. every mapped source_column is a header column (23514 opening_mapping_column_unknown). 7. each row, each mapping in request order:
--      a blank cell is UNKNOWN (absent from typed_facts, never zero) -- except a required column under REJECT_REQUIRED_BLANK, which
--      QUARANTINES the row with coverage REQUIRED_BLANK:<target_key>; a non-blank cell is converted by ops.opening_cell_fact by its header kind
--      (INTEGER: ^(0|-?[1-9][0-9]{0,17})$ as a JSON number; DECIMAL <= 12 fraction digits; DATE; DATETIME with seconds and <= 6 fraction
--      digits; TEXT 1..4000; KEY) and, when it cannot be held exactly, the value is refused and the row QUARANTINED with coverage
--      VALUE_REFUSED:<target_key> (Q6: refused, never rounded or truncated; the first problem in mapping order names the row). H-5.5: a row
--      with no such problem is counted AFTER conversion: T/240 holds at most 200 typed facts, so a row with more than 200 populated targets
--      (blank cells are not populated) is QUARANTINED whole with coverage VALUE_COUNT_EXCEEDED:<n> -- never truncated to 200 and never split
--      into two rows. A QUARANTINED row stores no value (typed_facts.values = []): no partial row exists for a later consumer to read; its
--      row_hash binds it to the source row in the artifact. A VALIDATED row has coverage COMPLETE or UNKNOWN and every populated value. The
--      batch is QUARANTINED when any row is, else VALIDATED.
--   8. writes: occurrence, receipt (RECORDED, effect_refs [], no commit), mdm.opening_batch, one mdm.import_row per source row (row_key
--      row:<n>, row_hash = sha256 of the row's JSON text = typed_facts.source_row_hash), audit. Nothing else.
-- Q6 / H-5.5 note for Control: a refused value, a required blank (REJECT_REQUIRED_BLANK) and a row over 200 populated targets quarantine
-- their ROW (the first fault named) instead of refusing the whole request, so a reviewer sees every faulty row at once; the request itself
-- is refused 23514 only for request / mapping / evidence faults. Ambiguous reuse (one source column to several target keys) is refused by D3
-- until a selected template authority defines source-reuse semantics (MC07 16 Dec: hold ambiguous reuse). source_timezone must name a zone
-- the server knows (pg_timezone_names; otherwise 23514 opening_request_invalid, before authority), never a pseudo-zone (localtime, posixrules,
-- Factory, the posix/ and right/ trees), and is applied to nothing; the accepted names follow the server's tzdata. A DATETIME cell
-- must carry its own offset (r1 converts nothing, D4: no FX). What r1 stores of the row_mapping: template_version_id in every row's
-- typed_facts; the whole request (header_row, source_timezone, mappings, blank_policy) is bound by the receipt's payload hash (replay and
-- an idempotency-key conflict compare it; opening_batch_exists does not) and is NOT stored readably in r1 -- a later reader (C22)
-- re-derives nothing from it; storing the mapping needs a column the T/240 table design does not have (an open question for the reviewed C22 admission, not opened here).
-- mdm.opening_batch / mdm.import_row: <table>_unadmitted CHECK (false) dropped, state limited to VALIDATED / QUARANTINED; INSERT for the
-- definer under the tenant policy; the producer guard admits them only for the definer (the r1 handler), only inside a live synthetic
-- isolation context, and a batch only on an OPENING_SOURCE_DOCUMENT artifact of the same content hash. The three crosswalk / manifest tables
-- keep their exact 064 holds.
-- K-3 (slice B03-S5-R1): replaces api.stage_opening and mdm.guard_b03_s5_insert (both created by 064, S5; listed for no other slice), each
-- checked by hash first. Creates ops.opening_cell_fact. No foreign key is added. 001-105 untouched.

DO $check$
BEGIN
    IF to_regprocedure('ops.opening_source_violation(bytea)') IS NULL OR to_regprocedure('api._prove_scoped(text,uuid,uuid,text)') IS NULL THEN
        RAISE EXCEPTION '106 requires 051 and 105' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('ops.opening_cell_fact(text,text,text)') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action WHERE action_key='StageOpeningR1') THEN
        RAISE EXCEPTION '106 expects no StageOpening r1 object before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='api.stage_opening(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '2ed9387dff950b9676c3b0e3e86faeb624fa9ed7eb50f6d55832b252136d9238'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='mdm.guard_b03_s5_insert()'::regprocedure)
        IS DISTINCT FROM 'b9db5e63837c7d3ea7887c84077081e8b1d8c3db5906cf7679e68d142dd6636c'
    THEN RAISE EXCEPTION '106 base differs from the reviewed 064 bodies' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the r1 cell conversion (Q6: exact or refused)
-- The T/240 fact of one source cell under its header kind, or NULL when the cell cannot be held exactly (refused, never rounded or
-- truncated). A blank cell is not a value: NULL as well (the caller treats blank before conversion).
CREATE FUNCTION ops.opening_cell_fact(p_key text, p_kind text, p_cell text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE f jsonb;
BEGIN
    IF p_key IS NULL OR p_kind IS NULL OR p_cell IS NULL OR p_cell = '' THEN RETURN NULL; END IF;
    IF p_kind = 'INTEGER' THEN
        IF p_cell COLLATE "C" !~ '^(0|-?[1-9][0-9]{0,17})$' THEN RETURN NULL; END IF;
        f := jsonb_build_object('key', p_key, 'kind', 'INTEGER', 'value', p_cell::numeric);
    ELSIF p_kind IN ('TEXT','KEY','DECIMAL','DATE','DATETIME') THEN
        f := jsonb_build_object('key', p_key, 'kind', p_kind, 'value', to_jsonb(p_cell));
    ELSE
        RETURN NULL;
    END IF;
    IF NOT coalesce(ops._fact_value_valid(f), false) THEN RETURN NULL; END IF;
    RETURN f;
END $$;

-- ---------------------------------------------------------------- 2. the two staging tables get their r1 producer
ALTER TABLE mdm.opening_batch DROP CONSTRAINT opening_batch_unadmitted;
ALTER TABLE mdm.opening_batch ADD CONSTRAINT opening_batch_r1_state CHECK (state IN ('VALIDATED','QUARANTINED'));
ALTER TABLE mdm.import_row DROP CONSTRAINT import_row_unadmitted;
ALTER TABLE mdm.import_row ADD CONSTRAINT import_row_r1_state CHECK (state IN ('VALIDATED','QUARANTINED'));
GRANT INSERT ON mdm.opening_batch, mdm.import_row TO c10_definer;
CREATE POLICY c10_definer_insert ON mdm.opening_batch FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_insert ON mdm.import_row FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());

-- K-3 (B03-S5-R1): 064 body; opening_batch / import_row admit the r1 handler (the definer) only, synthetic-only; the other three tables keep
-- their exact 064 holds
CREATE OR REPLACE FUNCTION mdm.guard_b03_s5_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF TG_TABLE_NAME IN ('opening_batch','import_row') THEN
        IF current_user <> 'c10_definer' THEN
            RAISE EXCEPTION 'HELD: OPENING_PRODUCER_ONLY: mdm.% is written only by StageOpening r1 (api.stage_opening, 106, synthetic-only, StageOpeningR1); no other producer is admitted (Control CORE10_Q_BATON_CONTROL_3 C3-08 D2)', TG_TABLE_NAME
                USING ERRCODE='55000'; END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: mdm.% is staged only inside a live synthetic isolation context (B-2); real opening data stays HELD', TG_TABLE_NAME
                USING ERRCODE='55000'; END IF;
        IF TG_TABLE_NAME = 'opening_batch' THEN
            IF NOT EXISTS (SELECT FROM ops.artifact_provenance p
                   WHERE (p.tenant_id, p.artifact_id) = (NEW.tenant_id, NEW.artifact_id) AND p.kind = 'OPENING_SOURCE_DOCUMENT'
                     AND p.subject_kind = 'OPENING_IMPORT_INTENT' AND p.content_hash = NEW.source_hash) THEN
                RAISE EXCEPTION 'an opening batch is staged only on an OPENING_SOURCE_DOCUMENT artifact of its source hash' USING ERRCODE='23514'; END IF;
        END IF;
        RETURN NEW;
    END IF;
    IF TG_TABLE_NAME = 'legacy_identity_source_manifest' THEN
        RAISE EXCEPTION 'HELD: LEGACY_MANIFEST_HELD: mdm.legacy_identity_source_manifest has no producer in B03 (PrepareLegacyIdentitySourceManifest held 0.26r); re-entry MC04 19:53 Q-1 S5 or later (HELD): exact private producer, legitimate source access authorization, immutable namespace/source/record-membership digest and cutoff, typed pre-existing source provenance, independent review and exact 0.26r admission; no real legacy/IMG read'
            USING ERRCODE='55000'; END IF;
    IF TG_TABLE_NAME = 'identity_crosswalk' THEN
        RAISE EXCEPTION 'HELD: CROSSWALK_HELD: mdm.identity_crosswalk has no producer in B03 (RegisterIdentityCrosswalk held 0.26r); re-entry a complete legacy source manifest, the typed target kinds whose tables exist (HR / ASSET wait for B06), collision HOLD and an independent review' USING ERRCODE='55000'; END IF;
    IF TG_TABLE_NAME = 'identity_crosswalk_typed_target' THEN
        RAISE EXCEPTION 'HELD: CROSSWALK_HELD: mdm.identity_crosswalk_typed_target has no producer in B03 (RegisterIdentityCrosswalk held 0.26r); re-entry a complete legacy source manifest, the typed target kinds whose tables exist (HR / ASSET wait for B06), collision HOLD and an independent review' USING ERRCODE='55000'; END IF;
    RAISE EXCEPTION 'HELD: B03_S5_PRODUCER_ONLY: %.% has no producer in B03; re-entry an admitted S5 producer for this table', TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 3. C/21 StageOpening r1
-- Request (064): as_of, artifact_id, source_hash, row_mapping {template_version_id, header_row, source_timezone, mappings[1..300]
-- {source_column, target_key, conversion_version_id?, required}, blank_policy}. Result: batch_id, validation_receipt_id (the receipt), state.
CREATE OR REPLACE FUNCTION api.stage_opening(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (batch_id uuid, validation_receipt_id uuid, state text, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; m jsonb := p_request->'row_mapping'; ok boolean;
        aso timestamptz; h char(64); pv ops.artifact_provenance; sc uuid; w record; prior ops.command_receipt; at timestamptz; s bigint;
        ent uuid; art ops.evidence_artifact; v text; doc jsonb; cols jsonb; mp jsonb; rw jsonb; cell text; ck text; f jsonb; vals jsonb;
        rst text; cov text; unk boolean; rh text; n int := 0; bst text := 'VALIDATED'; nq int := 0;
        rk text[] := '{}'; rhs text[] := '{}'; rf jsonb[] := '{}'; rc text[] := '{}'; rs text[] := '{}';
        bid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    -- 1. structural: the 064 request schema (1..300 mappings), narrowed for r1 (target keys <= 145 characters, D3 one column -> one key)
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['artifact_id','as_of','row_mapping','source_hash']
          AND ops._fact_value_valid(jsonb_build_object('key','as_of','kind','DATETIME','value',q->'as_of'))
          AND ops._s4_uuid(q->'artifact_id')
          AND jsonb_typeof(q->'source_hash') = 'string' AND (q->>'source_hash') COLLATE "C" ~ '^[0-9a-f]{64}$'
          AND jsonb_typeof(m) = 'object'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(m) k) = ARRAY['blank_policy','header_row','mappings','source_timezone','template_version_id']
          AND ops._s4_uuid(m->'template_version_id')
          AND jsonb_typeof(m->'header_row') = 'number' AND (m->>'header_row') ~ '^[0-9]{1,9}$' AND (m->>'header_row')::int >= 1
          AND ops._s4_key(m->'source_timezone') AND EXISTS (SELECT FROM pg_catalog.pg_timezone_names z WHERE z.name = m->>'source_timezone')
          AND m->>'source_timezone' NOT IN ('localtime','posixrules','Factory') AND (m->>'source_timezone') COLLATE "C" !~ '^(posix|right)/'
          AND jsonb_typeof(m->'blank_policy') = 'string' AND m->>'blank_policy' IN ('UNKNOWN_NOT_ZERO','REJECT_REQUIRED_BLANK')
          AND jsonb_typeof(m->'mappings') = 'array' AND jsonb_array_length(m->'mappings') BETWEEN 1 AND 300
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(m->'mappings') e
                          WHERE NOT coalesce(jsonb_typeof(e) = 'object'
                                AND NOT EXISTS (SELECT FROM jsonb_object_keys(e) k WHERE k NOT IN ('source_column','target_key','conversion_version_id','required'))
                                AND ops._s4_key(e->'source_column') AND ops._s4_key(e->'target_key') AND char_length(e->>'target_key') <= 145
                                AND jsonb_typeof(e->'required') = 'boolean'
                                AND (NOT e ? 'conversion_version_id' OR ops._s4_uuid(e->'conversion_version_id')), false))
          AND (SELECT count(DISTINCT e->>'target_key') = count(*) FROM jsonb_array_elements(m->'mappings') e)
          AND (SELECT count(DISTINCT e->>'source_column') = count(*) FROM jsonb_array_elements(m->'mappings') e);
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'opening_request_invalid' USING ERRCODE='23514'; END IF;
    IF (m->>'header_row')::int <> 1 THEN RAISE EXCEPTION 'opening_header_row_unsupported' USING ERRCODE='23514'; END IF;
    aso := (q->>'as_of')::timestamptz;
    -- 2. holds, before authority and before any read
    IF EXISTS (SELECT FROM jsonb_array_elements(m->'mappings') e WHERE e ? 'conversion_version_id') THEN
        RAISE EXCEPTION 'HELD: OPENING_CONVERSION_NOT_ADMITTED: StageOpening r1 converts a source cell only by its header kind; a mapping conversion_version_id (a C/31 unit conversion) is not admitted in r1; re-entry a reviewed conversion consumer for opening rows'
            USING ERRCODE='55000'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: StageOpening r1 (c21.stage-opening.synthetic.r1) stages only a synthetic opening source document (C/299 OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT, 105) inside a live synthetic isolation context (B-2); real opening data stays HELD (Control CORE10_Q_BATON_CONTROL_3 C3-08 D1/D2; RD-082 opening pair synthetic-only)'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','StageOpening','tenant_id',p_tenant,'request',q - 'as_of','as_of',api._instant(aso)));
    -- 3. the evidence fixes the scope; an unknown artifact meets authority at the tenant root first (no existence oracle)
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT * INTO pv FROM ops.artifact_provenance x
     WHERE x.tenant_id = p_tenant AND x.artifact_id = (q->>'artifact_id')::uuid AND x.kind = 'OPENING_SOURCE_DOCUMENT';
    PERFORM set_config('c10.aud_tenant', '', true);
    sc := coalesce(pv.scope_id, mdm._tenant_root(p_tenant));
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'StageOpeningR1');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('StageOpeningR1');
    -- 4. key lock and replay: current authority before comparing or returning a stored result (104)
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.opening_batch.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key) = (p_tenant,'StageOpening',p_idempotency_key);
    IF FOUND THEN
        IF NOT EXISTS (
            SELECT FROM api._prove_scoped(p_subject, p_tenant, sc, 'StageOpeningR1') a
            WHERE (a.principal_id,a.membership_id)=(w.actor_id,w.membership_id)
        ) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        at := clock_timestamp();
        IF NOT EXISTS (
            SELECT FROM iam.scope_chain(p_tenant,sc) c
            JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(p_tenant,c.scope_id)
            HAVING bool_and(r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to))
               AND bool_or(c.scope_id=sc) AND bool_or(c.scope_kind='TENANT')
        ) OR NOT EXISTS (
            SELECT FROM iam.membership mb
            WHERE mb.tenant_id=p_tenant AND mb.principal_id=w.actor_id
              AND mb.scope_id=(SELECT c.scope_id FROM iam.scope_chain(p_tenant,sc) c WHERE c.scope_kind='TENANT')
              AND mb.valid_from<=at AND (mb.valid_to IS NULL OR at<mb.valid_to)
            HAVING count(*)=1 AND bool_and(mb.id=w.membership_id AND mb.state='ACTIVE')
        ) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'batch_id')::uuid, prior.id, prior.result_projection->>'state',
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='mdm.opening_batch'
               AND a.subject_id=(prior.result_projection->>'batch_id')::uuid AND a.action_key='StageOpening'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 5. the evidence and the batch identity
    IF pv.id IS NULL THEN RAISE EXCEPTION 'opening_artifact_unknown' USING ERRCODE='23503'; END IF;
    SELECT * INTO art FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id) = (p_tenant,pv.artifact_id);
    IF art.id IS NULL OR art.content_hash <> pv.content_hash OR art.content_hash <> q->>'source_hash' THEN
        RAISE EXCEPTION 'opening_source_hash_mismatch' USING ERRCODE='23514'; END IF;
    SELECT r.entity_id INTO ent FROM iam.scope_chain(p_tenant, sc) c JOIN iam.scope_registry r ON (r.tenant_id,r.id) = (p_tenant,c.scope_id)
     WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY';
    IF ent IS NULL THEN RAISE EXCEPTION 'opening_scope_not_entity' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    IF aso > at THEN RAISE EXCEPTION 'opening_as_of_future' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.opening_batch:'||p_tenant::text||':'||ent::text||':'||(q->>'source_hash')||':'||api._instant(aso), 0));
    IF EXISTS (SELECT FROM mdm.opening_batch b WHERE (b.tenant_id,b.entity_id,b.source_hash,b.as_of) = (p_tenant,ent,q->>'source_hash',aso)) THEN
        RAISE EXCEPTION 'opening_batch_exists' USING ERRCODE='23505'; END IF;
    -- 6. the r1 document (re-checked) and the mapping against its typed header
    v := ops.opening_source_violation(art.object_bytes);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'opening_source_document_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    doc := convert_from(art.object_bytes, 'UTF8')::jsonb;
    SELECT jsonb_object_agg(x.e->>'column', jsonb_build_object('i', x.o - 1, 'kind', x.e->>'kind')) INTO cols
      FROM jsonb_array_elements(doc->'header') WITH ORDINALITY x(e, o);
    IF EXISTS (SELECT FROM jsonb_array_elements(m->'mappings') e WHERE NOT cols ? (e->>'source_column')) THEN
        RAISE EXCEPTION 'opening_mapping_column_unknown' USING ERRCODE='23514'; END IF;
    -- 7. rows: blank = unknown (never zero); a refused value quarantines its row and names its key (Q6: never rounded or truncated); a row
    --    over 200 populated targets after conversion is quarantined whole (H-5.5); a quarantined row stores no value
    FOR rw IN SELECT x FROM jsonb_array_elements(doc->'rows') x LOOP
        n := n + 1; vals := '[]'::jsonb; rst := 'VALIDATED'; cov := NULL; unk := false;
        FOR mp IN SELECT e FROM jsonb_array_elements(m->'mappings') e LOOP
            ck := cols->(mp->>'source_column')->>'kind';
            cell := rw->>((cols->(mp->>'source_column')->>'i')::int);
            IF cell = '' THEN
                IF (mp->>'required')::boolean AND m->>'blank_policy' = 'REJECT_REQUIRED_BLANK' THEN
                    rst := 'QUARANTINED'; cov := 'REQUIRED_BLANK:'||(mp->>'target_key'); EXIT;
                ELSE
                    unk := true;
                END IF;
            ELSE
                f := ops.opening_cell_fact(mp->>'target_key', ck, cell);
                IF f IS NULL THEN
                    rst := 'QUARANTINED'; cov := 'VALUE_REFUSED:'||(mp->>'target_key'); EXIT;
                ELSE
                    vals := vals || jsonb_build_array(f);
                END IF;
            END IF;
        END LOOP;
        IF rst = 'VALIDATED' AND jsonb_array_length(vals) > 200 THEN
            rst := 'QUARANTINED'; cov := 'VALUE_COUNT_EXCEEDED:'||jsonb_array_length(vals); END IF;
        IF rst = 'VALIDATED' THEN cov := CASE WHEN unk THEN 'UNKNOWN' ELSE 'COMPLETE' END;
        ELSE bst := 'QUARANTINED'; nq := nq + 1; vals := '[]'; END IF;
        rh := encode(sha256(convert_to(rw::text, 'UTF8')), 'hex');
        rk := rk || ('row:'||n); rhs := rhs || rh; rc := rc || cov; rs := rs || rst;
        rf := rf || jsonb_build_object('template_version_id', m->>'template_version_id', 'source_row_hash', rh, 'values', vals);
    END LOOP;
    -- 8. write: occurrence, receipt (RECORDED, no effect), batch, rows, audit
    res := jsonb_build_object('batch_id', bid, 'state', bst, 'rows', n, 'quarantined_rows', nq, 'entity_id', ent, 'artifact_id', art.id);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mdm.opening_batch',bid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'StageOpening',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c21.stage-opening.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO mdm.opening_batch (id,tenant_id,version,created_at,updated_at,entity_id,as_of,artifact_id,source_hash,state)
      VALUES (bid,p_tenant,1,at,at,ent,aso,art.id,q->>'source_hash',bst);
    INSERT INTO mdm.import_row (id,tenant_id,version,created_at,updated_at,batch_id,row_key,row_hash,typed_facts,coverage,state)
      SELECT gen_random_uuid(),p_tenant,1,at,at,bid,u.k,u.h,u.f,u.c,u.s FROM unnest(rk, rhs, rf, rc, rs) AS u(k, h, f, c, s);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'StageOpening', 'mdm.opening_batch', bid, h);
    RETURN QUERY SELECT bid, rcp, bst, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. registry (K-1 successor key, K-5) and grants
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('StageOpeningR1','NONMONETARY','stage_opening','106','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('StageOpeningR1','MANDATORY','{stage_opening}','106',
     'B03 C/21 StageOpening r1 (Control CORE10_Q_BATON_CONTROL_3 C3-08 D2): synthetic-only staging of a 105 opening source document, VALIDATED / QUARANTINED, no economic effect');

REVOKE ALL ON FUNCTION ops.opening_cell_fact(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.opening_cell_fact(text, text, text) TO c10_definer;
