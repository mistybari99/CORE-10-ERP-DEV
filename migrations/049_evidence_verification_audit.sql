-- Evidence registry, independent verification and the per-tenant audit chain (B02 slice D; DRAFT by a child thread of CLAUDE-B02-LEAD-01,
-- 2026-12-07). Drafted as 051 and renumbered 049, the next free number after 048 (slice A). Nothing in this file refers to its own
-- number or name.
-- Owner decision C10-DEC-0013 (the A-H decision; it was numbered C10-DEC-0012 when this was drafted); MC04 rulings 2026-12-07 09:17 (R-10 = option খ; Q-2 is unrelated and is not touched here).
-- Sources: 02_COMMAND_DESIGN_CANDIDATE.json /commands/111 RecordEvidence, /112 AssignIndependentCheck, /113 ResolveDiscrepancy (contract
-- 0.4-semantic-audit-candidate); 01_TABLE_DESIGN_CANDIDATE.json tables[30] aud.audit_record, [31] aud.discrepancy, [32] aud.evidence_receipt,
-- [36] aud.release_identity, [37] aud.verification_case; governance/B02.json FND-B02-14/15/16 (milestone D).
-- Acceptance IDs: F1/NE-21, F2 (WF-VERIFY), R-10, F3/X7, H2, B-15 exact release. Suites: tests/b02-evidence-verification-postgres.mjs;
-- tests/b02-profile-activation-postgres.mjs (B-15).
--
-- WHAT THIS DOES
--   F1/NE-21  aud.evidence_subject_kind is the typed registry of evidence subjects: the 11 design kinds plus aud.release_identity, each
--             ADMITTED or HELD. aud.release_identity is a registered release (repository artifact hash, commit, build manifest hash,
--             environment). It is deployment-owned and immutable. aud.evidence_receipt is EXTENDED, not replaced, so that every 011/043
--             reader keeps working. api.record_evidence is the native RecordEvidence writer. It writes ops.occurrence, ops.command_receipt and
--             aud.evidence_receipt through the 011 binding trigger, and the receipt carries the actor's own RecordEvidence decision.
--             PASS/FAIL is admitted ONLY for subject kind aud.release_identity, and only in that release's own environment (a generated
--             release_identity_id with an FK on (tenant, release, environment)). The other ADMITTED kinds record OPEN/NOT_RUN. HELD kinds and a
--             verdict on any other kind are refused with 55000. The 011 documentary path (no decision) is unchanged: OPEN/NOT_RUN only,
--             subject = artifact, kind ops.evidence_artifact.
--   F2        api.assign_independent_check (AssignIndependentCheck) creates aud.verification_case in state ASSIGNED.
--             api.resolve_discrepancy (ResolveDiscrepancy) moves aud.discrepancy OPEN->RESOLVED, under three rules:
--               - the correction happens only through owning-domain receipts (aud.discrepancy_correction, one use per receipt, never an AUD
--                 or evidence action, never older than the discrepancy);
--               - the reconciliation is verified: at least one native PASS evidence receipt, recorded after the discrepancy, whose recorder
--                 is not the resolver when the work kind requires another person;
--               - nothing is overwritten: the discrepancy's references never change, and state is a guarded projection of the resolution row.
--   R-10      aud.verification_independence_setting holds append-only, per-tenant, per-work-kind settings (ConfigureVerificationIndependence,
--             written by api.set_verification_independence). With no setting row the mode is ANOTHER_PERSON (DEFAULT) for every tenant and
--             every work kind: the observer may not be the worker whose work is checked (the population artifact's registering actor).
--             aud.verification_work_kind is the deployment-owned floor. A mandatory legal/safety separation forces ANOTHER_PERSON
--             (MANDATORY_FLOOR); no setting, no direct insert and no owner UPDATE/DELETE/TRUNCATE can lower it. Raising is allowed.
--   F3/X7     aud.audit_record is a per-tenant hash chain. Each successful native writer appends exactly one record; a replay appends none.
--             record_hash = sha256 of a canonical, versioned, TimeZone-independent text ('c10.aud.audit_record.v1'|...|previous_hash). A CHECK
--             enforces it. Other controls:
--               - seq is contiguous from 1, and previous_hash is NULL only at seq 1;
--               - a self-FK links previous_hash to the prior record_hash;
--               - UNIQUE (tenant, seq) and UNIQUE (tenant, previous_hash) make a fork impossible even with triggers off;
--               - a BEFORE INSERT trigger takes the per-tenant advisory lock and re-checks the head link, so concurrent appends in one tenant
--                 serialise and other tenants do not wait;
--               - UPDATE/DELETE/TRUNCATE are refused.
--             aud.verify_audit_chain(tenant) re-walks the chain and returns (ok, length, head_hash, first_broken_seq).
--   H2        every new tenant table has FORCE RLS with c10_definer policies scoped by tenant_id = aud.rls_tenant(). The api writers set that
--             context (transaction-local, through api._aud_context) only AFTER the actor is proved relationally. Every public writer saves the
--             caller's c10.aud_tenant, clears it on entry and restores it on each return, so a value preset by the caller is invisible inside
--             (an error rolls the change back with its (sub)transaction). Not a SET clause: on the hosted platform the non-superuser migration
--             owner may not put a custom parameter in a function SET clause (permission denied to set parameter). With no context the definer
--             sees no tenant row. The two global registries hold no tenant data and are read-only to the definer (equivalent control).
--             Authorization is still never a session variable: the context only NARROWS what the definer can see or write, after api._prove.
--   B-15      (Owner 2026-12-07; MC04 R-11 FND-14) ActivateProfile (043, redefined in section 9b) opens only when every proof and every
--             included pack's proof is a native PASS of the activation release (the tenant's newest registered aud.release_identity). The
--             plan records that release (pro.activation_plan.release_identity_id, frozen with the activation).
--   Every writer is api.* SECURITY DEFINER, owned by c10_definer, SET search_path=pg_catalog, pg_temp. Each one:
--     - calls api._require_verified_subject(p_subject) first, then pol.require_read_committed();
--     - proves the actor with api._mint;
--     - uses an idempotency key and payload hash (same actor and payload = replay, otherwise 23505);
--     - is EXECUTE to c10_app_writer only.
--   No new SECURITY DEFINER function outside api. No application-role table privilege.
--
-- DESIGN DECISIONS WHERE THE SOURCE IS SILENT (each also listed for the Lead)
--   D1 aud.evidence_receipt is extended in place, keeping its 011 constraint NAMES. Its three CHECKs are redefined (after asserting their
--      pinned 011 text): a row without authority_decision_id must still be exactly the 011 documentary shape.
--   D2 'aud.release_identity' is added to the subject-kind enum: the audit contract's "registered release" and the requirement that
--      PASS evidence binds an exact commit/build/environment. The request has no release field, so a verdict on any other kind is HELD.
--   D3 the worker whose work is checked = the population artifact's registering actor (ops.artifact_provenance origin), and the work
--      kind = its provenance kind. Only population_ref_kind ops.evidence_artifact is admitted, because the request has no kind field.
--   D4 sample_rule is stored verbatim with a reproducible sample_digest (population hash | cutoff | rule). No sample is drawn.
--   D5 resolution_kind is CORRECTED (one or more correction receipts) or NO_CORRECTION_REQUIRED (none). Both need verified evidence.
--   D6 the design's single correction_receipt_ref column is kept and is always NULL. The command's set of up to 1000 receipts is held in
--      aud.discrepancy_correction.
--   D7 the setting writer follows the D-06 precedent (api.set_business_reactivation): mandatory expected_seq, stale 40001, unchanged 23514.
--   D8 refusal SQLSTATEs follow the house style: 23514 invalid/state, 23503 not in tenant, 23505 idempotency or reuse, 42501 authority or
--      independence, 55000 HELD, 40001 stale.
--
-- HELD (not implemented, refused or absent by design)
--   H-a writers for aud.release_identity (deployment-owned; registered by the database owner at build), aud.evidence_subject_kind and
--       aud.verification_work_kind (deployment-owned).
--   H-b which work kinds are legal/safety mandatory: not in the source; no row is seeded.
--   H-c the discrepancy producer (no command creates aud.discrepancy) and every verification_case state after ASSIGNED.
--   H-d subject kinds mdm.item, mdm.party, hr.worker, ast.asset, int.adapter_version (no table) and pro.profile_version (no tenant_id).
--   H-e population kinds rpt.projection_cursor and aud.fixture_manifest; expected kinds aud.acceptance_case and aud.fixture_manifest.
--   H-f an external anchor for the audit chain head (see residual R2).
--
-- RESIDUAL RISKS (disclosed, not hidden)
--   R1 B-15 (fixed in section 9b, Owner 2026-12-07). Without 9b, 043 ActivateProfile and pack proofs would accept ANY same-tenant PASS, and
--      this migration makes a native release PASS possible. 9b admits only a native PASS of the activation release = the tenant's newest
--      registered release. Which release is actually deployed is deployment-owned (HELD H-a): the newest REGISTERED release stands for it,
--      so a registration that is not the deployed build, or a rollback to an older build, is a deployment matter (an older build needs a
--      new registration). ComposeProfile/PreviewActivation keep 043's any-PASS pack check (no effect); the exact release is enforced where
--      activation opens. B-2 (pol.capability CHECK(false)) still blocks every capability assignment.
--   R2 The chain is tamper-EVIDENT against every role. It is tamper-PROOF against the application roles and the definer. A superuser can
--      still rewrite the chain consistently with triggers off; verify_audit_chain then breaks at the next link, but a rewrite of the head
--      (or of a whole tail) is detectable only against an external copy of head_hash (H-f).
--   R3 The 011 table aud.evidence_receipt keeps its pre-existing c10_definer SELECT USING(true) policy. Narrowing it would change every
--      011/043 consumer. The new definer INSERT policy on it IS tenant-scoped and admits native rows only.
--   R4 The RLS context is a GUC that only c10_definer code paths set. A session that can SET ROLE c10_definer (superuser/migrator) can set
--      any tenant context. That is no wider than what such a session can already do.
--   R5 "Owning domain" is checked negatively: the receipt is not an AUD/evidence action, is of this tenant, is RECORDED/COMPLETED without
--      error, and is newer than the discrepancy. There is no registry mapping an observed_ref_kind to its owning action keys.
--   R6 Floor changes (aud.verification_work_kind) are not serialised against an in-flight assignment. A floor raised during one
--      AssignIndependentCheck takes effect from the next call.
--   R7 tests/b02-profile-activation-postgres.mjs pins holds.receipt_result_check to the 011 text. That pin changes (see GATE IMPACT).
--   R8 The database owner can insert a complete resolution row and never project it. The discrepancy then stays OPEN, and the writer's
--      later resolution hits UNIQUE (tenant, discrepancy_id). The owner cannot flip the state without a complete resolution, and cannot
--      add corrections after the flip or to a NO_CORRECTION_REQUIRED resolution.
--   R9 RecordEvidence idempotency uses the 011 receipt key space (tenant, 'RecordEvidence', idempotency_key). A key already used by a
--      documentary producer receipt is refused as idempotency_key_reused_with_different_payload.
--   R10 The RLS context is a custom GUC (c10.aud_tenant). A deferred constraint trigger was rejected because it would run at COMMIT
--      under the caller's role.
--
-- OPEN OWNER/LEAD QUESTIONS
--   Q1 (answered by the Owner 2026-12-07: activation proofs bind the exact release; see R1 and section 9b.)
--   Q2 Which work kinds carry a mandatory legal/safety separation (H-b)?
--   Q3 Confirm the resolution_kind vocabulary (D5) and the worker = artifact registrant rule (D3).
--   Q4 Where is the audit chain head anchored externally (H-f)?
--
-- GATE IMPACT: profile_activation_postgres changes: faithful.holds (receipt_result_check is the D1 text below; pass_receipts 2), the faithful
-- and lifted exact-release cases (section 9b), and the lifted fixture (its PASS rows are release PASS rows). Dropping
-- evidence_receipt_result_check by NAME still lifts the hold.
-- RESTORE SAFETY: record_hash and sample_digest depend only on stored values (uuid text, epoch microseconds, hex), never on TimeZone or
-- search_path. Every function pins its search_path. pg_dump restores the CHECKs with the table, then the data, then the FKs (including
-- the chain self-FK) and the triggers; no trigger fires during the restore. The RLS context is never needed by a restore.

-- ---------------------------------------------------------------- 0. preconditions
DO $$ BEGIN
    IF to_regclass('aud.evidence_receipt') IS NULL OR to_regclass('ops.command_receipt') IS NULL OR to_regclass('iam.scope_decision') IS NULL
       OR to_regprocedure('api._mint(text,uuid,uuid,text)') IS NULL OR to_regprocedure('api._require_verified_subject(text)') IS NULL
       OR to_regprocedure('api._payload_hash(jsonb)') IS NULL OR to_regprocedure('api._instant(timestamptz)') IS NULL
       OR to_regprocedure('pol.require_read_committed()') IS NULL OR to_regprocedure('ops.bind_evidence_source()') IS NULL
       OR to_regprocedure('ops.flat_evidence_hash(jsonb)') IS NULL OR to_regprocedure('iam.reject_identity_retarget()') IS NULL
       OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='c10_definer') OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='c10_app_writer') THEN
        RAISE EXCEPTION 'evidence/verification precondition: the 011 evidence, 034/040 authority and restricted-role foundation is required';
    END IF;
    IF to_regclass('aud.audit_record') IS NOT NULL OR to_regclass('aud.release_identity') IS NOT NULL OR to_regclass('aud.verification_case') IS NOT NULL
       OR EXISTS (SELECT FROM pg_attribute WHERE attrelid='aud.evidence_receipt'::regclass AND attname IN ('authority_decision_id','release_identity_id') AND NOT attisdropped) THEN
        RAISE EXCEPTION 'evidence/verification precondition: slice D objects already exist';
    END IF;
    -- the three 011 CHECKs redefined below must still read exactly as 011 wrote them (no silent re-definition of a changed hold)
    IF (SELECT array_agg(conname||'='||pg_get_constraintdef(oid) ORDER BY conname) FROM pg_constraint WHERE conrelid='aud.evidence_receipt'::regclass
          AND conname IN ('evidence_receipt_check','evidence_receipt_result_check','evidence_receipt_subject_ref_kind_check'))
       IS DISTINCT FROM ARRAY['evidence_receipt_check=CHECK ((subject_ref = artifact_ref))',
                              'evidence_receipt_result_check=CHECK ((result = ANY (ARRAY[''OPEN''::text, ''NOT_RUN''::text])))',
                              'evidence_receipt_subject_ref_kind_check=CHECK ((subject_ref_kind = ''ops.evidence_artifact''::text))'] THEN
        RAISE EXCEPTION 'evidence/verification precondition: aud.evidence_receipt CHECKs differ from their pinned 011 definitions';
    END IF;
    -- B-15 (section 9b) redefines two 043 functions: they must still be exactly as 043 wrote them, and no plan is ACTIVE or RETIRED yet
    IF to_regprocedure('api.activate_profile(text,uuid,uuid,uuid,text,uuid[],timestamptz,uuid,uuid,uuid)') IS NULL OR to_regprocedure('pro.require_plan_progression()') IS NULL
       OR (SELECT array_agg(md5(p.prosrc) ORDER BY p.proname) FROM pg_proc p
            WHERE p.oid IN ('api.activate_profile(text,uuid,uuid,uuid,text,uuid[],timestamptz,uuid,uuid,uuid)'::regprocedure,'pro.require_plan_progression()'::regprocedure))
          IS DISTINCT FROM ARRAY['a0fb2d8d14d196843f89929f5736e3b1','6987bdb3a9d8e920c45ea09414564ae7'] THEN
        RAISE EXCEPTION 'evidence/verification precondition: the 043 activation functions differ from 043 as shipped';
    END IF;
    IF EXISTS (SELECT FROM pro.activation_plan WHERE state IN ('ACTIVE','RETIRED')) THEN
        RAISE EXCEPTION 'evidence/verification precondition: an activation plan is already ACTIVE or RETIRED (B-15 said none could be)';
    END IF;
END $$;

-- ---------------------------------------------------------------- 1. tenant context (H2) and canonical hashes
-- The definer's tenant context. NULL when unset: every tenant policy below then matches no row.
CREATE FUNCTION aud.rls_tenant() RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE SET search_path=pg_catalog
AS $$ SELECT nullif(current_setting('c10.aud_tenant', true), '')::uuid $$;

-- Set only after api._prove/_mint succeeded. The value lives until the calling public writer returns (each public writer saves the caller's
-- value, clears it on entry and restores it on every return; see H2).
CREATE FUNCTION api._aud_context(p_tenant uuid) RETURNS void LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
END $$;

CREATE FUNCTION aud.audit_record_hash(p_tenant uuid, p_seq bigint, p_id uuid, p_actor uuid, p_occurrence uuid, p_action text, p_scope uuid,
    p_occurred_at timestamptz, p_subject_table text, p_subject_id uuid, p_payload_hash char(64), p_previous_hash char(64))
RETURNS char(64) LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog
AS $$ SELECT encode(sha256(convert_to(concat_ws('|','c10.aud.audit_record.v1',p_tenant::text,p_seq::text,p_id::text,p_actor::text,
        coalesce(p_occurrence::text,'-'),p_action,p_scope::text,trunc(extract(epoch FROM p_occurred_at)*1000000)::text,p_subject_table,
        p_subject_id::text,p_payload_hash::text,coalesce(p_previous_hash::text,'-')),'UTF8')),'hex')::char(64) $$;

CREATE FUNCTION aud.sample_digest(p_population_hash text, p_cutoff timestamptz, p_rule text) RETURNS char(64)
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog
AS $$ SELECT encode(sha256(convert_to('c10.aud.sample.v1|'||p_population_hash||'|'||trunc(extract(epoch FROM p_cutoff)*1000000)::text||'|'||p_rule,'UTF8')),'hex')::char(64) $$;

-- ---------------------------------------------------------------- 2. release identity (deployment-owned, immutable; no writer: HELD H-a)
CREATE TABLE aud.release_identity (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version=1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL,
    release_key text NOT NULL CHECK (release_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    repository_artifact_hash char(64) NOT NULL CHECK (repository_artifact_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    commit_ref text NOT NULL CHECK (commit_ref COLLATE "C" ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
    build_manifest_hash char(64) NOT NULL CHECK (build_manifest_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    environment text NOT NULL CHECK (environment COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    CONSTRAINT release_identity_registered_once CHECK (updated_at=created_at),
    UNIQUE (tenant_id, release_key, environment),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, id, environment)
);
CREATE FUNCTION aud.check_release_identity() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.created_at>clock_timestamp() THEN RAISE EXCEPTION 'release_identity_not_yet_registered' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_release_identity BEFORE INSERT ON aud.release_identity FOR EACH ROW EXECUTE FUNCTION aud.check_release_identity();
CREATE TRIGGER immutable_release_identity BEFORE UPDATE OR DELETE OR TRUNCATE ON aud.release_identity FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- ---------------------------------------------------------------- 3. typed evidence-subject registry (F1/NE-21)
CREATE TABLE aud.evidence_subject_kind (
    kind text PRIMARY KEY CHECK (kind COLLATE "C" ~ '^[a-z_]{1,32}\.[a-z_]{1,63}$'),
    state text NOT NULL CHECK (state IN ('ADMITTED','HELD')),
    verdict_admitted boolean NOT NULL,
    basis text NOT NULL CHECK (char_length(basis) BETWEEN 1 AND 4000),
    -- a PASS/FAIL verdict binds a release identity (the generated release_identity_id below); no other kind can carry one
    CONSTRAINT evidence_subject_kind_verdict CHECK (NOT verdict_admitted OR (state='ADMITTED' AND kind='aud.release_identity'))
);
CREATE FUNCTION aud.check_evidence_subject_kind() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.state='ADMITTED' AND (SELECT count(*) FROM pg_attribute a WHERE a.attrelid=to_regclass(NEW.kind) AND a.attname IN ('tenant_id','id')
                                   AND a.atttypid='uuid'::regtype AND NOT a.attisdropped)<>2 THEN
        RAISE EXCEPTION 'evidence_subject_kind_not_a_tenant_table' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_evidence_subject_kind BEFORE INSERT ON aud.evidence_subject_kind FOR EACH ROW EXECUTE FUNCTION aud.check_evidence_subject_kind();
CREATE TRIGGER immutable_evidence_subject_kind BEFORE UPDATE OR DELETE OR TRUNCATE ON aud.evidence_subject_kind FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
INSERT INTO aud.evidence_subject_kind (kind,state,verdict_admitted,basis) VALUES
    ('aud.release_identity','ADMITTED',true,'registered release: PASS/FAIL binds exact commit, build manifest and environment (C10-DEC-0013 F1/NE-21)'),
    ('ops.evidence_artifact','ADMITTED',false,'011 documentary subject; OPEN/NOT_RUN'),
    ('ops.occurrence','ADMITTED',false,'design subject kind; OPEN/NOT_RUN'),
    ('org.business','ADMITTED',false,'design subject kind; OPEN/NOT_RUN'),
    ('org.site','ADMITTED',false,'design subject kind; OPEN/NOT_RUN'),
    ('pol.policy_version','ADMITTED',false,'design subject kind; OPEN/NOT_RUN'),
    ('mdm.item','HELD',false,'design subject kind; no table'),
    ('mdm.party','HELD',false,'design subject kind; no table'),
    ('hr.worker','HELD',false,'design subject kind; no table'),
    ('ast.asset','HELD',false,'design subject kind; no table'),
    ('int.adapter_version','HELD',false,'design subject kind; no table'),
    ('pro.profile_version','HELD',false,'design subject kind; table has no tenant_id, so tenant binding cannot be proved');

-- Shared by the writer and the native-row trigger: the registered kind, the verdict rule, the subject in the tenant, the release environment.
CREATE FUNCTION aud.evidence_subject_check(p_tenant uuid, p_kind text, p_subject uuid, p_environment text, p_result text, p_at timestamptz)
RETURNS void LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE k aud.evidence_subject_kind; hit boolean; r aud.release_identity;
BEGIN
    SELECT * INTO k FROM aud.evidence_subject_kind x WHERE x.kind=p_kind;
    IF NOT FOUND THEN RAISE EXCEPTION 'evidence_subject_kind_unknown' USING ERRCODE='23514'; END IF;
    IF k.state<>'ADMITTED' THEN RAISE EXCEPTION 'HELD: evidence subject kind % has no admitted subject table', k.kind USING ERRCODE='55000'; END IF;
    IF p_result IN ('PASS','FAIL') AND NOT k.verdict_admitted THEN
        RAISE EXCEPTION 'HELD: a PASS/FAIL verdict binds a registered release identity; % records OPEN or NOT_RUN only', k.kind USING ERRCODE='55000'; END IF;
    EXECUTE format('SELECT EXISTS (SELECT FROM %s s WHERE s.tenant_id=$1 AND s.id=$2)', to_regclass(k.kind)) INTO hit USING p_tenant, p_subject;
    IF hit IS NOT TRUE THEN RAISE EXCEPTION 'evidence_subject_not_in_tenant' USING ERRCODE='23503'; END IF;
    IF k.kind='aud.release_identity' THEN
        SELECT * INTO r FROM aud.release_identity x WHERE (x.tenant_id,x.id)=(p_tenant,p_subject);
        IF r.environment IS DISTINCT FROM p_environment THEN RAISE EXCEPTION 'evidence_environment_not_release_environment' USING ERRCODE='23514'; END IF;
        IF r.created_at>p_at THEN RAISE EXCEPTION 'evidence_precedes_release_registration' USING ERRCODE='23514'; END IF;
    END IF;
END $$;

-- ---------------------------------------------------------------- 4. aud.evidence_receipt extended (D1)
ALTER TABLE aud.evidence_receipt ADD COLUMN authority_decision_id uuid;
ALTER TABLE aud.evidence_receipt ADD COLUMN release_identity_id uuid GENERATED ALWAYS AS (CASE WHEN subject_ref_kind='aud.release_identity' THEN subject_ref END) STORED;
ALTER TABLE aud.evidence_receipt
    DROP CONSTRAINT evidence_receipt_result_check,
    DROP CONSTRAINT evidence_receipt_subject_ref_kind_check,
    DROP CONSTRAINT evidence_receipt_check,
    -- same NAMES as 011. A row without a decision is exactly the 011 documentary shape. A verdict needs the decision AND a release.
    ADD CONSTRAINT evidence_receipt_result_check CHECK (result IN ('OPEN','NOT_RUN')
        OR (result IN ('PASS','FAIL') AND authority_decision_id IS NOT NULL AND release_identity_id IS NOT NULL)),
    ADD CONSTRAINT evidence_receipt_subject_ref_kind_check CHECK (subject_ref_kind='ops.evidence_artifact' OR authority_decision_id IS NOT NULL),
    ADD CONSTRAINT evidence_receipt_check CHECK (subject_ref=artifact_ref OR authority_decision_id IS NOT NULL),
    ADD CONSTRAINT evidence_receipt_subject_kind_registered FOREIGN KEY (subject_ref_kind) REFERENCES aud.evidence_subject_kind(kind) ON DELETE RESTRICT,
    ADD CONSTRAINT evidence_receipt_decision_fkey FOREIGN KEY (tenant_id,authority_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT,
    ADD CONSTRAINT evidence_receipt_release_fkey FOREIGN KEY (tenant_id,release_identity_id,environment) REFERENCES aud.release_identity(tenant_id,id,environment) ON DELETE RESTRICT,
    ADD CONSTRAINT evidence_receipt_decision_once UNIQUE (tenant_id,authority_decision_id);

-- Native rows only (a decision present). Runs after ops.bind_evidence_source (trigger names sort), so origin_actor_id and recorded_at are bound.
CREATE FUNCTION aud.bind_native_verdict() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.authority_decision_id IS NULL THEN RETURN NEW; END IF;
    IF NOT EXISTS (SELECT FROM iam.scope_decision d WHERE (d.tenant_id,d.id)=(NEW.tenant_id,NEW.authority_decision_id) AND d.allowed
                     AND d.action_key='RecordEvidence' AND d.scope_id=NEW.scope_id AND d.principal_id=NEW.origin_actor_id AND d.decided_at<=NEW.recorded_at) THEN
        RAISE EXCEPTION 'evidence_decision_mismatch' USING ERRCODE='23514'; END IF;
    PERFORM aud.evidence_subject_check(NEW.tenant_id, NEW.subject_ref_kind, NEW.subject_ref, NEW.environment, NEW.result, NEW.recorded_at);
    RETURN NEW;
END $$;
CREATE TRIGGER bind_native_verdict BEFORE INSERT ON aud.evidence_receipt FOR EACH ROW EXECUTE FUNCTION aud.bind_native_verdict();

-- ---------------------------------------------------------------- 5. independence: floor registry and per-tenant settings (R-10)
CREATE TABLE aud.verification_work_kind (
    work_kind text PRIMARY KEY CHECK (work_kind COLLATE "C" ~ '^[A-Z][A-Z0-9_]{0,159}$'),
    mandatory_separation boolean NOT NULL,
    basis text NOT NULL CHECK (char_length(basis) BETWEEN 1 AND 4000),
    registered_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(registered_at))
);
-- A floor is only ever raised: false->true is the one admitted UPDATE; lowering, deleting a mandatory row or truncating is refused.
CREATE FUNCTION aud.guard_separation_floor() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF TG_OP='TRUNCATE' OR (TG_OP='DELETE' AND OLD.mandatory_separation) OR (TG_OP='UPDATE' AND OLD.mandatory_separation AND NOT NEW.mandatory_separation) THEN
        RAISE EXCEPTION 'mandatory_separation_cannot_be_lowered' USING ERRCODE='23514'; END IF;
    IF TG_OP='DELETE' OR (NEW.work_kind,NEW.registered_at) IS DISTINCT FROM (OLD.work_kind,OLD.registered_at)
       OR NOT (NEW.mandatory_separation AND NOT OLD.mandatory_separation) THEN
        RAISE EXCEPTION 'verification_work_kind identity is immutable' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_separation_floor BEFORE UPDATE OR DELETE ON aud.verification_work_kind FOR EACH ROW EXECUTE FUNCTION aud.guard_separation_floor();
CREATE TRIGGER guard_separation_floor_truncate BEFORE TRUNCATE ON aud.verification_work_kind FOR EACH STATEMENT EXECUTE FUNCTION aud.guard_separation_floor();

CREATE TABLE aud.verification_independence_setting (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    work_kind text NOT NULL CHECK (work_kind COLLATE "C" ~ '^[A-Z][A-Z0-9_]{0,159}$'),
    seq bigint NOT NULL CHECK (seq>=1),
    mode text NOT NULL CHECK (mode IN ('ANOTHER_PERSON','SELF_CHECK_ALLOWED')),
    scope_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000),
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    UNIQUE (tenant_id, work_kind, seq), UNIQUE (tenant_id, idempotency_key), UNIQUE (tenant_id, id), UNIQUE (tenant_id, authority_decision_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE FUNCTION aud.check_independence_setting() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.verification_independence_setting:'||NEW.tenant_id::text||':'||NEW.work_kind, 0));
    IF NEW.seq<>(SELECT coalesce(max(x.seq),0)+1 FROM aud.verification_independence_setting x WHERE (x.tenant_id,x.work_kind)=(NEW.tenant_id,NEW.work_kind)) THEN
        RAISE EXCEPTION 'verification_independence_setting_not_contiguous' USING ERRCODE='23514'; END IF;
    IF NEW.mode='SELF_CHECK_ALLOWED' AND EXISTS (SELECT FROM aud.verification_work_kind k WHERE k.work_kind=NEW.work_kind AND k.mandatory_separation) THEN
        RAISE EXCEPTION 'mandatory_separation_cannot_be_lowered' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM iam.scope_decision d WHERE (d.tenant_id,d.id)=(NEW.tenant_id,NEW.authority_decision_id) AND d.allowed
                     AND d.action_key='ConfigureVerificationIndependence' AND d.scope_id=NEW.scope_id AND d.principal_id=NEW.actor_id AND d.decided_at<=NEW.created_at) THEN
        RAISE EXCEPTION 'verification_independence_decision_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_independence_setting BEFORE INSERT ON aud.verification_independence_setting FOR EACH ROW EXECUTE FUNCTION aud.check_independence_setting();
CREATE TRIGGER immutable_independence_setting BEFORE UPDATE OR DELETE OR TRUNCATE ON aud.verification_independence_setting FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- The effective mode: a mandatory floor wins; else the newest setting; else the DEFAULT ANOTHER_PERSON (R-10 option খ, every tenant, every kind).
CREATE FUNCTION aud.effective_independence(p_tenant uuid, p_work_kind text) RETURNS TABLE (mode text, mode_source text, setting_id uuid)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    WITH s AS (SELECT x.id, x.mode FROM aud.verification_independence_setting x WHERE (x.tenant_id,x.work_kind)=(p_tenant,p_work_kind) ORDER BY x.seq DESC LIMIT 1),
         f AS (SELECT coalesce(bool_or(k.mandatory_separation),false) m FROM aud.verification_work_kind k WHERE k.work_kind=p_work_kind)
    SELECT CASE WHEN f.m THEN 'ANOTHER_PERSON' WHEN s.id IS NOT NULL THEN s.mode ELSE 'ANOTHER_PERSON' END,
           CASE WHEN f.m THEN 'MANDATORY_FLOOR' WHEN s.id IS NOT NULL THEN 'SETTING' ELSE 'DEFAULT' END,
           s.id
      FROM f LEFT JOIN s ON true
$$;

-- ---------------------------------------------------------------- 6. verification case (F2, AssignIndependentCheck)
CREATE TABLE aud.verification_case (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version=1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL,
    scope_id uuid NOT NULL,
    population_ref uuid NOT NULL,
    population_ref_kind text NOT NULL CHECK (population_ref_kind IN ('ops.evidence_artifact','rpt.projection_cursor','aud.fixture_manifest')),
    population_cutoff timestamptz NOT NULL CHECK (isfinite(population_cutoff)),
    sample_rule text NOT NULL CHECK (char_length(sample_rule) BETWEEN 1 AND 4000),
    observer_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    state text NOT NULL CHECK (state='ASSIGNED'),
    population_hash text NOT NULL CHECK (population_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    work_kind text NOT NULL CHECK (work_kind COLLATE "C" ~ '^[A-Z][A-Z0-9_]{0,159}$'),
    worker_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    independence text NOT NULL CHECK (independence IN ('INDEPENDENT','SELF_CHECK')),
    mode text NOT NULL CHECK (mode IN ('ANOTHER_PERSON','SELF_CHECK_ALLOWED')),
    mode_source text NOT NULL CHECK (mode_source IN ('DEFAULT','SETTING','MANDATORY_FLOOR')),
    setting_id uuid,
    sample_digest char(64) NOT NULL,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT verification_case_created_once CHECK (updated_at=created_at),
    CONSTRAINT verification_case_independence CHECK (independence='INDEPENDENT' OR mode='SELF_CHECK_ALLOWED'),
    CONSTRAINT verification_case_floor CHECK (mode_source<>'MANDATORY_FLOOR' OR mode='ANOTHER_PERSON'),
    CONSTRAINT verification_case_sample CHECK (sample_digest=aud.sample_digest(population_hash,population_cutoff,sample_rule)),
    UNIQUE (tenant_id, id), UNIQUE (tenant_id, idempotency_key), UNIQUE (tenant_id, authority_decision_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, setting_id) REFERENCES aud.verification_independence_setting(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, population_ref, population_hash) REFERENCES ops.evidence_artifact(tenant_id, id, content_hash) ON DELETE RESTRICT
);
CREATE FUNCTION aud.check_verification_case() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE a ops.evidence_artifact; v ops.artifact_provenance; eff record;
BEGIN
    IF NEW.population_ref_kind<>'ops.evidence_artifact' THEN
        RAISE EXCEPTION 'HELD: population kind % has no admitted table', NEW.population_ref_kind USING ERRCODE='55000'; END IF;
    SELECT * INTO a FROM ops.evidence_artifact x WHERE (x.tenant_id,x.id)=(NEW.tenant_id,NEW.population_ref);
    IF NOT FOUND THEN RAISE EXCEPTION 'population_not_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT * INTO v FROM ops.artifact_provenance x WHERE (x.tenant_id,x.artifact_id)=(NEW.tenant_id,NEW.population_ref);
    IF NOT FOUND THEN RAISE EXCEPTION 'population_has_no_provenance' USING ERRCODE='23514'; END IF;
    IF NEW.population_hash<>a.content_hash OR NEW.work_kind<>v.kind OR NEW.worker_id<>v.origin_actor_id THEN
        RAISE EXCEPTION 'verification_case_population_mismatch' USING ERRCODE='23514'; END IF;
    IF NEW.population_cutoff<a.captured_at THEN RAISE EXCEPTION 'population_cutoff_before_capture' USING ERRCODE='23514'; END IF;
    IF NEW.population_cutoff>NEW.created_at OR NEW.created_at>clock_timestamp() THEN RAISE EXCEPTION 'population_cutoff_in_future' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM iam.membership m JOIN iam.scope_registry s ON (s.tenant_id,s.id)=(m.tenant_id,m.scope_id) AND s.scope_kind='TENANT'
                     JOIN iam.principal p ON p.id=m.principal_id AND p.state='ACTIVE'
                    WHERE m.tenant_id=NEW.tenant_id AND m.principal_id=NEW.observer_id AND m.state='ACTIVE'
                      AND m.valid_from<=NEW.created_at AND (m.valid_to IS NULL OR NEW.created_at<m.valid_to)) THEN
        RAISE EXCEPTION 'observer_not_current_member' USING ERRCODE='23514'; END IF;
    IF NEW.independence IS DISTINCT FROM (CASE WHEN NEW.observer_id=NEW.worker_id THEN 'SELF_CHECK' ELSE 'INDEPENDENT' END) THEN
        RAISE EXCEPTION 'verification_case_independence_mismatch' USING ERRCODE='23514'; END IF;
    SELECT * INTO eff FROM aud.effective_independence(NEW.tenant_id, NEW.work_kind);
    IF (NEW.mode,NEW.mode_source,NEW.setting_id) IS DISTINCT FROM (eff.mode,eff.mode_source,eff.setting_id) THEN
        RAISE EXCEPTION 'verification_case_mode_mismatch' USING ERRCODE='23514'; END IF;
    IF NEW.independence='SELF_CHECK' AND NEW.mode<>'SELF_CHECK_ALLOWED' THEN
        RAISE EXCEPTION 'verification_observer_not_independent' USING ERRCODE='42501'; END IF;
    IF NOT EXISTS (SELECT FROM iam.scope_decision d WHERE (d.tenant_id,d.id)=(NEW.tenant_id,NEW.authority_decision_id) AND d.allowed
                     AND d.action_key='AssignIndependentCheck' AND d.scope_id=NEW.scope_id AND d.principal_id=NEW.actor_id AND d.decided_at<=NEW.created_at) THEN
        RAISE EXCEPTION 'verification_case_decision_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_verification_case BEFORE INSERT ON aud.verification_case FOR EACH ROW EXECUTE FUNCTION aud.check_verification_case();
CREATE TRIGGER immutable_verification_case BEFORE UPDATE OR DELETE OR TRUNCATE ON aud.verification_case FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- ---------------------------------------------------------------- 7. discrepancy, resolution, corrections (F2, ResolveDiscrepancy)
CREATE TABLE aud.discrepancy (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version>=1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (updated_at>=created_at),
    verification_case_id uuid NOT NULL,
    observed_ref uuid NOT NULL,
    observed_ref_kind text NOT NULL CHECK (observed_ref_kind IN ('ops.evidence_artifact','ops.occurrence','aud.evidence_receipt')),
    expected_ref uuid NOT NULL,
    expected_ref_kind text NOT NULL CHECK (expected_ref_kind IN ('ops.evidence_artifact','aud.acceptance_case','aud.fixture_manifest')),
    correction_receipt_ref uuid CONSTRAINT discrepancy_correction_set_in_child CHECK (correction_receipt_ref IS NULL),
    state text NOT NULL CHECK (state IN ('OPEN','RESOLVED')),
    UNIQUE (tenant_id, id), UNIQUE (tenant_id, verification_case_id, observed_ref),
    FOREIGN KEY (tenant_id, verification_case_id) REFERENCES aud.verification_case(tenant_id, id) ON DELETE RESTRICT
);
CREATE TABLE aud.discrepancy_resolution (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    discrepancy_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    resolution_kind text NOT NULL CHECK (resolution_kind IN ('CORRECTED','NO_CORRECTION_REQUIRED')),
    evidence_ids uuid[] NOT NULL CHECK (cardinality(evidence_ids) BETWEEN 1 AND 1000 AND array_ndims(evidence_ids)=1 AND array_position(evidence_ids,NULL) IS NULL),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    resolved_at timestamptz NOT NULL CHECK (isfinite(resolved_at)),
    UNIQUE (tenant_id, id), UNIQUE (tenant_id, id, discrepancy_id), UNIQUE (tenant_id, discrepancy_id), UNIQUE (tenant_id, idempotency_key),
    UNIQUE (tenant_id, authority_decision_id),
    FOREIGN KEY (tenant_id, discrepancy_id) REFERENCES aud.discrepancy(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE TABLE aud.discrepancy_correction (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    resolution_id uuid NOT NULL,
    discrepancy_id uuid NOT NULL,
    correction_receipt_id uuid NOT NULL,
    UNIQUE (tenant_id, correction_receipt_id),
    FOREIGN KEY (tenant_id, resolution_id, discrepancy_id) REFERENCES aud.discrepancy_resolution(tenant_id, id, discrepancy_id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, correction_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);

-- Discrepancies have no producer command (HELD H-c). Every insert is created OPEN with references that resolve in the tenant. The only
-- admitted change is OPEN->RESOLVED with version+1, and only once the resolution row exists: a guarded projection, never an overwrite.
CREATE FUNCTION aud.check_discrepancy() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE hit boolean;
BEGIN
    IF TG_OP='UPDATE' THEN
        IF OLD.state='OPEN' AND NEW.state='RESOLVED' AND NEW.version=OLD.version+1
           AND (NEW.id,NEW.tenant_id,NEW.created_at,NEW.verification_case_id,NEW.observed_ref,NEW.observed_ref_kind,NEW.expected_ref,NEW.expected_ref_kind,NEW.correction_receipt_ref)
               IS NOT DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.created_at,OLD.verification_case_id,OLD.observed_ref,OLD.observed_ref_kind,OLD.expected_ref,OLD.expected_ref_kind,OLD.correction_receipt_ref)
           -- the resolution exists and is complete: CORRECTED has at least one correction, NO_CORRECTION_REQUIRED has none
           AND EXISTS (SELECT FROM aud.discrepancy_resolution r WHERE (r.tenant_id,r.discrepancy_id)=(NEW.tenant_id,NEW.id)
                         AND (r.resolution_kind='CORRECTED') = EXISTS (SELECT FROM aud.discrepancy_correction c WHERE (c.tenant_id,c.resolution_id)=(r.tenant_id,r.id))) THEN
            RETURN NEW; END IF;
        RAISE EXCEPTION 'discrepancy_state_changes_only_through_resolution' USING ERRCODE='23514';
    END IF;
    IF NEW.state<>'OPEN' OR NEW.version<>1 THEN RAISE EXCEPTION 'discrepancy_created_open_only' USING ERRCODE='23514'; END IF;
    IF NEW.expected_ref_kind IN ('aud.acceptance_case','aud.fixture_manifest') THEN
        RAISE EXCEPTION 'HELD: discrepancy expected_ref_kind % has no table', NEW.expected_ref_kind USING ERRCODE='55000'; END IF;
    IF NEW.expected_ref_kind<>'ops.evidence_artifact' OR NEW.observed_ref_kind NOT IN ('ops.evidence_artifact','ops.occurrence','aud.evidence_receipt') THEN
        RAISE EXCEPTION 'discrepancy_reference_kind_invalid' USING ERRCODE='23514'; END IF;
    EXECUTE format('SELECT EXISTS (SELECT FROM %s s WHERE s.tenant_id=$1 AND s.id=$2)', to_regclass(NEW.observed_ref_kind)) INTO hit USING NEW.tenant_id, NEW.observed_ref;
    IF hit IS NOT TRUE OR NOT EXISTS (SELECT FROM aud.verification_case c WHERE (c.tenant_id,c.id)=(NEW.tenant_id,NEW.verification_case_id))
       OR NOT EXISTS (SELECT FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id)=(NEW.tenant_id,NEW.expected_ref)) THEN
        RAISE EXCEPTION 'discrepancy_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_discrepancy BEFORE INSERT OR UPDATE ON aud.discrepancy FOR EACH ROW EXECUTE FUNCTION aud.check_discrepancy();
CREATE TRIGGER retain_discrepancy BEFORE DELETE OR TRUNCATE ON aud.discrepancy FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- Verified reconciliation: every evidence id is a native PASS of this tenant, recorded after the discrepancy. Under ANOTHER_PERSON (DEFAULT or
-- floor) for the case's work kind, neither the resolver nor any evidence recorder is the case's worker, and no recorder is the resolver.
CREATE FUNCTION aud.check_discrepancy_resolution() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE d aud.discrepancy; c aud.verification_case; eff record; e aud.evidence_receipt; x uuid;
BEGIN
    SELECT * INTO d FROM aud.discrepancy y WHERE (y.tenant_id,y.id)=(NEW.tenant_id,NEW.discrepancy_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'discrepancy_not_found' USING ERRCODE='23503'; END IF;
    IF d.state<>'OPEN' THEN RAISE EXCEPTION 'discrepancy_not_open' USING ERRCODE='23514'; END IF;
    IF NEW.resolved_at<=d.created_at OR NEW.resolved_at>clock_timestamp()
       OR (SELECT count(DISTINCT y) FROM unnest(NEW.evidence_ids) y)<>cardinality(NEW.evidence_ids) THEN
        RAISE EXCEPTION 'discrepancy_resolution_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO c FROM aud.verification_case y WHERE (y.tenant_id,y.id)=(d.tenant_id,d.verification_case_id);
    SELECT * INTO eff FROM aud.effective_independence(NEW.tenant_id, c.work_kind);
    IF eff.mode='ANOTHER_PERSON' AND NEW.actor_id=c.worker_id THEN RAISE EXCEPTION 'resolver_not_independent' USING ERRCODE='42501'; END IF;
    FOREACH x IN ARRAY NEW.evidence_ids LOOP
        SELECT * INTO e FROM aud.evidence_receipt y WHERE (y.tenant_id,y.id)=(NEW.tenant_id,x);
        IF NOT FOUND THEN RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
        IF e.result<>'PASS' OR e.authority_decision_id IS NULL THEN RAISE EXCEPTION 'reconciliation_not_verified' USING ERRCODE='23514'; END IF;
        IF e.recorded_at<=d.created_at OR e.recorded_at>NEW.resolved_at THEN RAISE EXCEPTION 'reconciliation_precedes_discrepancy' USING ERRCODE='23514'; END IF;
        IF eff.mode='ANOTHER_PERSON' AND e.origin_actor_id IN (NEW.actor_id, c.worker_id) THEN RAISE EXCEPTION 'reconciliation_not_independent' USING ERRCODE='42501'; END IF;
    END LOOP;
    IF NOT EXISTS (SELECT FROM iam.scope_decision y WHERE (y.tenant_id,y.id)=(NEW.tenant_id,NEW.authority_decision_id) AND y.allowed
                     AND y.action_key='ResolveDiscrepancy' AND y.scope_id=NEW.scope_id AND y.principal_id=NEW.actor_id AND y.decided_at<=NEW.resolved_at) THEN
        RAISE EXCEPTION 'discrepancy_resolution_decision_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_discrepancy_resolution BEFORE INSERT ON aud.discrepancy_resolution FOR EACH ROW EXECUTE FUNCTION aud.check_discrepancy_resolution();
CREATE TRIGGER immutable_discrepancy_resolution BEFORE UPDATE OR DELETE OR TRUNCATE ON aud.discrepancy_resolution FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- Correction only through the owning domain's receipts (R5: checked negatively), each used once, none older than the discrepancy.
CREATE FUNCTION aud.check_discrepancy_correction() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE r ops.command_receipt; d aud.discrepancy; k text;
BEGIN
    SELECT * INTO r FROM ops.command_receipt y WHERE (y.tenant_id,y.id)=(NEW.tenant_id,NEW.correction_receipt_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'correction_receipt_not_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT * INTO d FROM aud.discrepancy y WHERE (y.tenant_id,y.id)=(NEW.tenant_id,NEW.discrepancy_id);
    SELECT y.resolution_kind INTO k FROM aud.discrepancy_resolution y WHERE (y.tenant_id,y.id)=(NEW.tenant_id,NEW.resolution_id);
    IF k IS DISTINCT FROM 'CORRECTED' THEN RAISE EXCEPTION 'discrepancy_resolution_invalid' USING ERRCODE='23514'; END IF;
    -- corrections join a resolution only while its discrepancy is still OPEN (the writer adds them before the OPEN->RESOLVED projection)
    IF d.state<>'OPEN' THEN RAISE EXCEPTION 'discrepancy_not_open' USING ERRCODE='23514'; END IF;
    IF r.action_key IN ('RecordEvidence','AssignIndependentCheck','ResolveDiscrepancy','ConfigureVerificationIndependence','OpenEvidenceIntent','RegisterEvidenceArtifact') THEN
        RAISE EXCEPTION 'correction_not_owning_domain' USING ERRCODE='23514'; END IF;
    IF r.state NOT IN ('RECORDED','COMPLETED') OR r.error_code IS NOT NULL THEN RAISE EXCEPTION 'correction_receipt_not_effective' USING ERRCODE='23514'; END IF;
    IF r.created_at<=d.created_at THEN RAISE EXCEPTION 'correction_precedes_discrepancy' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM aud.discrepancy_correction y WHERE (y.tenant_id,y.correction_receipt_id)=(NEW.tenant_id,NEW.correction_receipt_id)) THEN
        RAISE EXCEPTION 'correction_receipt_already_used' USING ERRCODE='23505'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_discrepancy_correction BEFORE INSERT ON aud.discrepancy_correction FOR EACH ROW EXECUTE FUNCTION aud.check_discrepancy_correction();
CREATE TRIGGER immutable_discrepancy_correction BEFORE UPDATE OR DELETE OR TRUNCATE ON aud.discrepancy_correction FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- Completeness is checked when the discrepancy turns RESOLVED (check_discrepancy, UPDATE branch). A deferred constraint trigger is NOT used: it
-- would run at COMMIT under the caller's role, outside the definer context, where the application role has no access to schema aud.

-- ---------------------------------------------------------------- 8. per-tenant audit chain (F3/X7)
CREATE TABLE aud.audit_record (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version=1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL,
    seq bigint NOT NULL CHECK (seq>=1),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    occurrence_id uuid,
    action_key text NOT NULL CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    scope_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
    subject_table text NOT NULL CHECK (subject_table COLLATE "C" ~ '^[a-z_]{1,32}\.[a-z_]{1,63}$'),
    subject_id uuid NOT NULL,
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    previous_hash char(64) CHECK (previous_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    record_hash char(64) NOT NULL,
    CONSTRAINT audit_record_appended_once CHECK (updated_at=created_at),
    CONSTRAINT audit_record_genesis CHECK ((seq=1) = (previous_hash IS NULL)),
    CONSTRAINT audit_record_hash_matches CHECK (record_hash=aud.audit_record_hash(tenant_id,seq,id,actor_id,occurrence_id,action_key,scope_id,occurred_at,
        subject_table,subject_id,payload_hash,previous_hash)),
    UNIQUE (tenant_id, seq),
    UNIQUE (tenant_id, previous_hash),
    UNIQUE (tenant_id, record_hash),
    FOREIGN KEY (tenant_id, previous_hash) REFERENCES aud.audit_record(tenant_id, record_hash) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
-- Every append, by any role, takes the tenant's chain lock and must link to the current head.
CREATE FUNCTION aud.audit_chain_link() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE head aud.audit_record;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.audit_record:'||NEW.tenant_id::text, 0));
    SELECT * INTO head FROM aud.audit_record r WHERE r.tenant_id=NEW.tenant_id ORDER BY r.seq DESC LIMIT 1;
    IF NEW.seq IS DISTINCT FROM coalesce(head.seq,0)+1 OR NEW.previous_hash IS DISTINCT FROM head.record_hash THEN
        RAISE EXCEPTION 'audit_chain_link_mismatch' USING ERRCODE='23514'; END IF;
    IF NEW.occurred_at>clock_timestamp() OR NEW.created_at>clock_timestamp() OR NEW.created_at<head.created_at THEN
        RAISE EXCEPTION 'audit_record_time_invalid' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER audit_chain_link BEFORE INSERT ON aud.audit_record FOR EACH ROW EXECUTE FUNCTION aud.audit_chain_link();
CREATE TRIGGER append_only_audit_record BEFORE UPDATE OR DELETE OR TRUNCATE ON aud.audit_record FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

CREATE FUNCTION aud.verify_audit_chain(p_tenant uuid) RETURNS TABLE (ok boolean, length bigint, head_hash char(64), first_broken_seq bigint)
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE r aud.audit_record; prev char(64); expect bigint:=1; broken bigint; n bigint:=0;
BEGIN
    FOR r IN SELECT * FROM aud.audit_record x WHERE x.tenant_id=p_tenant ORDER BY x.seq LOOP
        n := n+1;
        IF broken IS NULL AND (r.seq<>expect OR r.previous_hash IS DISTINCT FROM prev
           OR r.record_hash IS DISTINCT FROM aud.audit_record_hash(r.tenant_id,r.seq,r.id,r.actor_id,r.occurrence_id,r.action_key,r.scope_id,r.occurred_at,
                                                                   r.subject_table,r.subject_id,r.payload_hash,r.previous_hash)) THEN
            broken := r.seq; END IF;
        prev := r.record_hash; expect := r.seq+1;
    END LOOP;
    RETURN QUERY SELECT broken IS NULL, n, prev, broken;
END $$;

-- Internal: one record per successful native write; callers are api writers after _mint and _aud_context.
CREATE FUNCTION api._append_audit(p_tenant uuid, p_scope uuid, p_actor uuid, p_occurrence uuid, p_action text, p_subject_table text, p_subject_id uuid,
    p_payload_hash char(64)) RETURNS bigint LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
DECLARE head aud.audit_record; n bigint; rid uuid:=gen_random_uuid(); at timestamptz;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.audit_record:'||p_tenant::text, 0));
    SELECT * INTO head FROM aud.audit_record r WHERE r.tenant_id=p_tenant ORDER BY r.seq DESC LIMIT 1;
    n := coalesce(head.seq,0)+1; at := clock_timestamp();
    INSERT INTO aud.audit_record (id,tenant_id,version,created_at,updated_at,seq,actor_id,occurrence_id,action_key,scope_id,occurred_at,subject_table,subject_id,
        payload_hash,previous_hash,record_hash)
      VALUES (rid,p_tenant,1,at,at,n,p_actor,p_occurrence,p_action,p_scope,at,p_subject_table,p_subject_id,p_payload_hash,head.record_hash,
        aud.audit_record_hash(p_tenant,n,rid,p_actor,p_occurrence,p_action,p_scope,at,p_subject_table,p_subject_id,p_payload_hash,head.record_hash));
    RETURN n;
END $$;

-- ---------------------------------------------------------------- 9. writers
-- RecordEvidence (/commands/111). Request fields only: subject_kind, subject_id, environment, artifact_hash, test_id, result, artifact_ref.
CREATE FUNCTION api.record_evidence(p_subject text, p_tenant uuid, p_scope uuid, p_subject_kind text, p_subject_id uuid, p_environment text,
    p_artifact_hash text, p_test_id text, p_result text, p_artifact_ref uuid, p_idempotency_key text)
RETURNS TABLE (evidence_receipt_id uuid, command_receipt_id uuid, result text, release_identity_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; pl jsonb; h char(64); prior ops.command_receipt; e aud.evidence_receipt; a ops.evidence_artifact; at timestamptz; s bigint;
        occ uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid(); eid uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- R10: the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_subject_kind IS NULL OR p_subject_kind COLLATE "C" !~ '^[a-z_]{1,32}\.[a-z_]{1,63}$' OR p_subject_id IS NULL
       OR p_environment IS NULL OR p_environment COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_artifact_hash IS NULL OR p_artifact_hash COLLATE "C" !~ '^[a-f0-9]{64}$'
       OR p_test_id IS NULL OR p_test_id COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_result IS NULL OR p_result NOT IN ('PASS','FAIL','OPEN','NOT_RUN') OR p_artifact_ref IS NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'evidence_request_invalid' USING ERRCODE='23514'; END IF;
    -- the 011 source payload: all strings, hashed with ops.flat_evidence_hash (the binding trigger re-derives it from the row)
    pl := jsonb_build_object('subject_kind',p_subject_kind,'subject_id',p_subject_id::text,'environment',p_environment,'test_id',p_test_id,
                             'artifact_hash',p_artifact_hash,'result',p_result,'artifact_ref',p_artifact_ref::text);
    h := ops.flat_evidence_hash(pl)::char(64);
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RecordEvidence');
    PERFORM api._aud_context(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.record_evidence:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RecordEvidence',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        SELECT * INTO e FROM aud.evidence_receipt x WHERE (x.tenant_id,x.source_receipt_id)=(p_tenant,prior.id);
        IF prior.payload_hash<>h OR prior.scope_id<>p_scope OR e.authority_decision_id IS NULL THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT e.id, prior.id, e.result, e.release_identity_id,
            (SELECT r.seq FROM aud.audit_record r WHERE (r.tenant_id,r.subject_table,r.subject_id)=(p_tenant,'aud.evidence_receipt',e.id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    PERFORM aud.evidence_subject_check(p_tenant, p_subject_kind, p_subject_id, p_environment, p_result, at);
    SELECT * INTO a FROM ops.evidence_artifact x WHERE (x.tenant_id,x.id)=(p_tenant,p_artifact_ref);
    IF NOT FOUND THEN RAISE EXCEPTION 'evidence_artifact_not_in_tenant' USING ERRCODE='23503'; END IF;
    IF a.content_hash<>p_artifact_hash OR NOT EXISTS (SELECT FROM ops.artifact_provenance v
         WHERE (v.tenant_id,v.artifact_id,v.scope_id,v.content_hash)=(p_tenant,p_artifact_ref,p_scope,p_artifact_hash) AND v.recorded_at<=at) THEN
        RAISE EXCEPTION 'evidence_artifact_mismatch' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.evidence_tuple:'||p_tenant::text||':'||p_subject_id::text||':'||p_environment||':'||p_test_id||':'||p_artifact_hash, 0));
    IF EXISTS (SELECT FROM aud.evidence_receipt x WHERE (x.tenant_id,x.subject_ref,x.environment,x.test_id,x.artifact_hash)=(p_tenant,p_subject_id,p_environment,p_test_id,p_artifact_hash)) THEN
        RAISE EXCEPTION 'evidence_already_recorded' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'aud.evidence_receipt',eid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordEvidence',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'0.4-semantic-audit-candidate',gen_random_uuid(),
        ops.flat_evidence_hash(jsonb_build_object('evidence_receipt_id',eid::text))::char(64),jsonb_build_object('evidence_receipt_id',eid::text),'[]','{}');
    INSERT INTO aud.evidence_receipt (id,tenant_id,version,created_at,updated_at,subject_ref,environment,test_id,artifact_hash,result,artifact_ref,subject_ref_kind,
        scope_id,source_receipt_id,source_payload,authority_decision_id)
      VALUES (eid,p_tenant,1,at,at,p_subject_id,p_environment,p_test_id,p_artifact_hash,p_result,p_artifact_ref,p_subject_kind,p_scope,rcp,pl,w.authority_decision_id);
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RecordEvidence', 'aud.evidence_receipt', eid, h);
    RETURN QUERY SELECT eid, rcp, p_result, CASE WHEN p_subject_kind='aud.release_identity' THEN p_subject_id END, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ConfigureVerificationIndependence (R-10 option খ; D7). The DEFAULT needs no row; a mandatory floor is never lowered.
CREATE FUNCTION api.set_verification_independence(p_subject text, p_tenant uuid, p_scope uuid, p_work_kind text, p_mode text, p_expected_seq bigint,
    p_reason text, p_idempotency_key text)
RETURNS TABLE (setting_id uuid, seq bigint, mode text, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); prior aud.verification_independence_setting; cur bigint; last text; at timestamptz; sid uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- R10: the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_work_kind IS NULL OR p_work_kind COLLATE "C" !~ '^[A-Z][A-Z0-9_]{0,159}$' OR p_mode IS NULL OR p_mode NOT IN ('ANOTHER_PERSON','SELF_CHECK_ALLOWED')
       OR p_expected_seq IS NULL OR p_expected_seq<0 OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'verification_independence_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ConfigureVerificationIndependence','scope_id',p_scope,'work_kind',p_work_kind,'mode',p_mode,
                                              'expected_seq',p_expected_seq,'reason',p_reason));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'ConfigureVerificationIndependence');
    PERFORM api._aud_context(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.verification_independence_setting.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM aud.verification_independence_setting x WHERE (x.tenant_id,x.idempotency_key)=(p_tenant,p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, prior.seq, prior.mode, true; PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.verification_independence_setting:'||p_tenant::text||':'||p_work_kind, 0));
    IF p_mode='SELF_CHECK_ALLOWED' AND EXISTS (SELECT FROM aud.verification_work_kind k WHERE k.work_kind=p_work_kind AND k.mandatory_separation) THEN
        RAISE EXCEPTION 'mandatory_separation_cannot_be_lowered' USING ERRCODE='23514'; END IF;
    SELECT coalesce(max(x.seq),0) INTO cur FROM aud.verification_independence_setting x WHERE (x.tenant_id,x.work_kind)=(p_tenant,p_work_kind);
    IF cur<>p_expected_seq THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    SELECT x.mode INTO last FROM aud.verification_independence_setting x WHERE (x.tenant_id,x.work_kind,x.seq)=(p_tenant,p_work_kind,cur);
    IF last IS NOT DISTINCT FROM p_mode THEN RAISE EXCEPTION 'verification_independence_unchanged' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    INSERT INTO aud.verification_independence_setting (id,tenant_id,work_kind,seq,mode,scope_id,actor_id,authority_decision_id,reason,idempotency_key,payload_hash,created_at)
      VALUES (sid,p_tenant,p_work_kind,cur+1,p_mode,p_scope,w.actor_id,w.authority_decision_id,p_reason,p_idempotency_key,h,at);
    PERFORM api._append_audit(p_tenant, p_scope, w.actor_id, NULL, 'ConfigureVerificationIndependence', 'aud.verification_independence_setting', sid, h);
    RETURN QUERY SELECT sid, cur+1, p_mode, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- AssignIndependentCheck (/commands/112). Request fields only: population_ref, population_cutoff, sample_rule, observer_id (D3, D4).
CREATE FUNCTION api.assign_independent_check(p_subject text, p_tenant uuid, p_scope uuid, p_population_ref uuid, p_population_cutoff timestamptz,
    p_sample_rule text, p_observer_id uuid, p_idempotency_key text)
RETURNS TABLE (verification_case_id uuid, state text, work_kind text, independence text, mode_source text, sample_digest char(64), replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); prior aud.verification_case; a ops.evidence_artifact; v ops.artifact_provenance; eff record; ind text; at timestamptz;
        cid uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- R10: the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_population_ref IS NULL OR p_population_cutoff IS NULL OR NOT isfinite(p_population_cutoff) OR p_sample_rule IS NULL
       OR char_length(p_sample_rule) NOT BETWEEN 1 AND 4000 OR p_observer_id IS NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'verification_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','AssignIndependentCheck','scope_id',p_scope,'population_ref',p_population_ref,
                                              'population_cutoff',api._instant(p_population_cutoff),'sample_rule',p_sample_rule,'observer_id',p_observer_id));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'AssignIndependentCheck');
    PERFORM api._aud_context(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.verification_case:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM aud.verification_case x WHERE (x.tenant_id,x.idempotency_key)=(p_tenant,p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, prior.state, prior.work_kind, prior.independence, prior.mode_source, prior.sample_digest, true; PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO a FROM ops.evidence_artifact x WHERE (x.tenant_id,x.id)=(p_tenant,p_population_ref);
    IF NOT FOUND THEN RAISE EXCEPTION 'population_not_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT * INTO v FROM ops.artifact_provenance x WHERE (x.tenant_id,x.artifact_id)=(p_tenant,p_population_ref);
    IF NOT FOUND THEN RAISE EXCEPTION 'population_has_no_provenance' USING ERRCODE='23514'; END IF;
    -- read the effective mode under the setting lock, so a concurrent setting change is either wholly before or wholly after this case
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.verification_independence_setting:'||p_tenant::text||':'||v.kind, 0));
    SELECT * INTO eff FROM aud.effective_independence(p_tenant, v.kind);
    ind := CASE WHEN p_observer_id=v.origin_actor_id THEN 'SELF_CHECK' ELSE 'INDEPENDENT' END;
    at := clock_timestamp();
    INSERT INTO aud.verification_case (id,tenant_id,version,created_at,updated_at,scope_id,population_ref,population_ref_kind,population_cutoff,sample_rule,observer_id,
        state,population_hash,work_kind,worker_id,independence,mode,mode_source,setting_id,sample_digest,actor_id,authority_decision_id,idempotency_key,payload_hash)
      VALUES (cid,p_tenant,1,at,at,p_scope,p_population_ref,'ops.evidence_artifact',p_population_cutoff,p_sample_rule,p_observer_id,
        'ASSIGNED',a.content_hash,v.kind,v.origin_actor_id,ind,eff.mode,eff.mode_source,eff.setting_id,aud.sample_digest(a.content_hash,p_population_cutoff,p_sample_rule),
        w.actor_id,w.authority_decision_id,p_idempotency_key,h);
    PERFORM api._append_audit(p_tenant, p_scope, w.actor_id, NULL, 'AssignIndependentCheck', 'aud.verification_case', cid, h);
    RETURN QUERY SELECT cid, 'ASSIGNED'::text, v.kind, ind, eff.mode_source, aud.sample_digest(a.content_hash,p_population_cutoff,p_sample_rule), false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ResolveDiscrepancy (/commands/113). Request fields only: discrepancy_id, resolution_kind, correction_receipt_ids[<=1000], evidence_ids[<=1000].
CREATE FUNCTION api.resolve_discrepancy(p_subject text, p_tenant uuid, p_scope uuid, p_discrepancy_id uuid, p_resolution_kind text,
    p_correction_receipt_ids uuid[], p_evidence_ids uuid[], p_idempotency_key text)
RETURNS TABLE (discrepancy_id uuid, state text, resolution_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); prior aud.discrepancy_resolution; d aud.discrepancy; ev uuid[]; co uuid[]; x uuid; at timestamptz; rid uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- R10: the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_discrepancy_id IS NULL OR p_resolution_kind IS NULL OR p_resolution_kind NOT IN ('CORRECTED','NO_CORRECTION_REQUIRED')
       OR p_correction_receipt_ids IS NULL OR p_evidence_ids IS NULL
       OR coalesce(array_ndims(p_correction_receipt_ids),1)<>1 OR coalesce(array_ndims(p_evidence_ids),1)<>1
       OR array_position(p_correction_receipt_ids,NULL) IS NOT NULL OR array_position(p_evidence_ids,NULL) IS NOT NULL
       OR cardinality(p_correction_receipt_ids)>1000 OR cardinality(p_evidence_ids)>1000
       OR (SELECT count(DISTINCT y) FROM unnest(p_correction_receipt_ids) y)<>cardinality(p_correction_receipt_ids)
       OR (SELECT count(DISTINCT y) FROM unnest(p_evidence_ids) y)<>cardinality(p_evidence_ids)
       OR (p_resolution_kind='CORRECTED')<>(cardinality(p_correction_receipt_ids)>0)
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'discrepancy_resolution_invalid' USING ERRCODE='23514'; END IF;
    IF cardinality(p_evidence_ids)=0 THEN RAISE EXCEPTION 'reconciliation_evidence_required' USING ERRCODE='23514'; END IF;
    -- order-independent payload: both sets sorted
    ev := ARRAY(SELECT y FROM unnest(p_evidence_ids) y ORDER BY y);
    co := ARRAY(SELECT y FROM unnest(p_correction_receipt_ids) y ORDER BY y);
    h := api._payload_hash(jsonb_build_object('action','ResolveDiscrepancy','scope_id',p_scope,'discrepancy_id',p_discrepancy_id,
                                              'resolution_kind',p_resolution_kind,'correction_receipt_ids',to_jsonb(co),'evidence_ids',to_jsonb(ev)));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'ResolveDiscrepancy');
    PERFORM api._aud_context(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.discrepancy_resolution:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM aud.discrepancy_resolution y WHERE (y.tenant_id,y.idempotency_key)=(p_tenant,p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.discrepancy_id, 'RESOLVED'::text, prior.id, true; PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- serialise resolutions of one discrepancy with an advisory lock, then read through the SELECT policy (FOR UPDATE would apply the
    -- UPDATE policy, state='OPEN', and a RESOLVED discrepancy would read as absent instead of not open)
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.discrepancy:'||p_tenant::text||':'||p_discrepancy_id::text, 0));
    SELECT * INTO d FROM aud.discrepancy y WHERE (y.tenant_id,y.id)=(p_tenant,p_discrepancy_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'discrepancy_not_found' USING ERRCODE='23503'; END IF;
    IF d.state<>'OPEN' THEN RAISE EXCEPTION 'discrepancy_not_open' USING ERRCODE='23514'; END IF;
    FOREACH x IN ARRAY co LOOP PERFORM pg_advisory_xact_lock(hashtextextended('aud.discrepancy_correction:'||p_tenant::text||':'||x::text, 0)); END LOOP;
    at := clock_timestamp();
    INSERT INTO aud.discrepancy_resolution (id,tenant_id,discrepancy_id,scope_id,resolution_kind,evidence_ids,actor_id,authority_decision_id,idempotency_key,payload_hash,resolved_at)
      VALUES (rid,p_tenant,p_discrepancy_id,p_scope,p_resolution_kind,ev,w.actor_id,w.authority_decision_id,p_idempotency_key,h,at);
    FOREACH x IN ARRAY co LOOP
        INSERT INTO aud.discrepancy_correction (id,tenant_id,resolution_id,discrepancy_id,correction_receipt_id) VALUES (gen_random_uuid(),p_tenant,rid,p_discrepancy_id,x);
    END LOOP;
    UPDATE aud.discrepancy y SET state='RESOLVED', version=y.version+1, updated_at=at WHERE (y.tenant_id,y.id)=(p_tenant,p_discrepancy_id);
    PERFORM api._append_audit(p_tenant, p_scope, w.actor_id, NULL, 'ResolveDiscrepancy', 'aud.discrepancy_resolution', rid, h);
    RETURN QUERY SELECT p_discrepancy_id, 'RESOLVED'::text, rid, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 9b. B-15 exact release for profile activation (Owner 2026-12-07)
-- Owner: "profile চালু করার জন্য PASS প্রমাণ হতে হবে ঠিক ওই release-এর, তার aud.release_identity-র সাথে বাঁধা। একই tenant-এর অন্য কোনো PASS
-- দিয়ে যেন চালু না হয়।" (MC04 R-11: "D FND-14 PASS/FAIL evidence with exact release".)
-- The activation release is the tenant's newest registered aud.release_identity (registration is deployment-owned, HELD H-a). Two
-- releases registered at the same instant name no single release: activation stays HELD. ActivateProfile (043, redefined below with the
-- 043 body unchanged except the marked lines) opens only when EVERY proof and EVERY included pack's proof is a native PASS (a decision
-- recorded) of exactly that release; the plan records the release it was activated on, frozen with the rest of the activation.
CREATE FUNCTION aud.activation_release(p_tenant uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT CASE WHEN count(*)=1 THEN min(r.id::text)::uuid END
      FROM aud.release_identity r
     WHERE r.tenant_id=p_tenant AND r.created_at=(SELECT max(x.created_at) FROM aud.release_identity x WHERE x.tenant_id=p_tenant)
$$;
CREATE FUNCTION pro.is_release_pass(p_tenant uuid, p_receipt uuid, p_release uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT p_release IS NOT NULL AND EXISTS (SELECT FROM aud.evidence_receipt e WHERE (e.tenant_id,e.id)=(p_tenant,p_receipt) AND e.result='PASS'
                                                AND e.authority_decision_id IS NOT NULL AND e.release_identity_id=p_release)
$$;
REVOKE ALL ON FUNCTION aud.activation_release(uuid), pro.is_release_pass(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION aud.activation_release(uuid), pro.is_release_pass(uuid,uuid,uuid) TO c10_definer;

ALTER TABLE pro.activation_plan ADD COLUMN release_identity_id uuid,
    ADD CONSTRAINT activation_plan_release_fkey FOREIGN KEY (tenant_id,release_identity_id) REFERENCES aud.release_identity(tenant_id,id) ON DELETE RESTRICT,
    ADD CONSTRAINT activation_plan_release_bound CHECK ((state IN ('ACTIVE','RETIRED'))=(release_identity_id IS NOT NULL));

-- 043 pro.require_plan_progression with release_identity_id added to the activation fields (set once at PREVIEWED->ACTIVE, then frozen)
CREATE OR REPLACE FUNCTION pro.require_plan_progression() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.version<>OLD.version+1
       OR (to_jsonb(NEW)-ARRAY['version','updated_at','state','preview_hash','effective_from','activated_by','activation_decision_id','proof_ids','release_identity_id'])
          IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['version','updated_at','state','preview_hash','effective_from','activated_by','activation_decision_id','proof_ids','release_identity_id'])
       OR NOT ((OLD.state,NEW.state) IN (('COMPATIBLE','PREVIEWED'),('PREVIEWED','PREVIEWED'),('PREVIEWED','ACTIVE'),('ACTIVE','RETIRED')))
       OR (OLD.state IN ('ACTIVE','RETIRED') AND (NEW.preview_hash,NEW.effective_from,NEW.activated_by,NEW.activation_decision_id,NEW.proof_ids,NEW.release_identity_id)
           IS DISTINCT FROM (OLD.preview_hash,OLD.effective_from,OLD.activated_by,OLD.activation_decision_id,OLD.proof_ids,OLD.release_identity_id)) THEN
        RAISE EXCEPTION 'activation plan changes only by its state progression' USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;

-- 043 api.activate_profile; changed lines: the c10.aud_tenant save/clear/restore (H2), the variable rel, the B-15 exact-release block, release_identity_id=rel
CREATE OR REPLACE FUNCTION api.activate_profile(p_subject text, p_tenant uuid, p_scope uuid, p_activation_plan_id uuid, p_preview_hash text,
    p_proof_ids uuid[], p_effective_from timestamptz, p_supersede_review_id uuid, p_supersede_policy_version_id uuid, p_disposition_plan_id uuid)
RETURNS TABLE (activation_plan_id uuid, state text, assignment_ids uuid[], superseded_plan_id uuid, withdrawn_assignment_ids uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; p pro.activation_plan; old pro.activation_plan; at timestamptz; m jsonb; b jsonb; mm pro.activation_method_member; ids uuid[]:='{}'; wd uuid[]:='{}';
        aid uuid; bad text; mode text; c record; occ uuid; tid uuid; dg char(64); a record; lk uuid[]; xid uuid; rel uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- R10: the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_activation_plan_id IS NULL OR p_preview_hash IS NULL OR p_preview_hash COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_effective_from IS NULL
       OR p_proof_ids IS NULL OR cardinality(p_proof_ids)<1 OR cardinality(p_proof_ids)>100 THEN
        RAISE EXCEPTION 'activation_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'ActivateProfile');
    SELECT * INTO p FROM pro.activation_plan x WHERE (x.tenant_id,x.id)=(p_tenant,p_activation_plan_id) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'activation_plan_not_found' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pro.business_activation:'||p_tenant::text||':'||p.business_id::text, 0));
    IF p.state IN ('ACTIVE','RETIRED') AND p.preview_hash=p_preview_hash AND p.activated_by=w.actor_id AND p.effective_from=p_effective_from AND p.proof_ids=p_proof_ids THEN
        SELECT coalesce(array_agg(x.id ORDER BY x.id),'{}') INTO ids FROM pro.capability_assignment x
          JOIN pro.activation_method_member y ON (y.tenant_id,y.id)=(x.tenant_id,x.activation_method_member_id) WHERE y.activation_plan_id=p.id;
        RETURN QUERY SELECT p.id, p.state, ids, NULL::uuid, '{}'::uuid[], true; PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF p.state<>'PREVIEWED' THEN RAISE EXCEPTION 'activation_requires_PREVIEWED_plan' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(p_effective_from, at);
    -- exact preview: the catalog, eligibility, open obligations and the reactivation situation must still produce the stored and presented hash
    m := pro.compile_manifest(p_tenant, p.business_id, p.profile_version_id, p.request_pack_ids, p.request_method_ids, at);
    IF api._payload_hash(m)<>p.manifest_hash THEN RAISE EXCEPTION 'preview_stale: catalog changed' USING ERRCODE='40001'; END IF;
    b := pro.preview_basis(p_tenant, p.business_id, p.scope_id, m, at);
    IF p_preview_hash<>p.preview_hash THEN RAISE EXCEPTION 'preview_mismatch' USING ERRCODE='40001'; END IF;
    IF api._payload_hash(b)<>p.preview_hash THEN RAISE EXCEPTION 'preview_stale: eligibility, obligations or reactivation setting changed' USING ERRCODE='40001'; END IF;
    -- D-09 (held): a conditional method has no selected predicate evaluator; it is never activated by default.
    IF EXISTS (SELECT FROM pro.activation_method_member x WHERE (x.tenant_id,x.activation_plan_id)=(p_tenant,p.id) AND x.decision='HELD') THEN
        RAISE EXCEPTION 'HELD: conditional method activation is held (D-09)' USING ERRCODE='55000'; END IF;
    -- test evidence: every proof is a same-tenant PASS receipt. None can exist in a faithful database (B-15).
    SELECT string_agg(x::text,',' ORDER BY x) INTO bad FROM unnest(p_proof_ids) x
     WHERE NOT EXISTS (SELECT FROM aud.evidence_receipt e WHERE (e.tenant_id,e.id)=(p_tenant,x) AND e.result='PASS');
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'HELD: activation proof is not a PASS evidence receipt' USING ERRCODE='55000'; END IF;
    -- B-15 exact release (049): every activation proof and every included pack's proof is a native PASS of the activation release
    PERFORM api._aud_context(p_tenant);
    rel := aud.activation_release(p_tenant);
    IF rel IS NULL OR EXISTS (SELECT FROM unnest(p_proof_ids) x WHERE NOT pro.is_release_pass(p_tenant, x, rel)) THEN
        RAISE EXCEPTION 'HELD: activation proof is not a PASS of the activation release' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM pro.activation_pack_member pm JOIN pro.pack_version pk ON (pk.tenant_id,pk.id)=(pm.tenant_id,pm.pack_version_id)
                WHERE (pm.tenant_id,pm.activation_plan_id)=(p_tenant,p.id) AND NOT pro.is_release_pass(p_tenant, pk.proof_ref, rel)) THEN
        RAISE EXCEPTION 'HELD: pack proof is not a PASS of the activation release' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id=p_tenant AND t.state='ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    SELECT string_agg(e->>'action_key',',' ORDER BY e->>'action_key') INTO bad FROM jsonb_array_elements(b->'eligibility') e WHERE NOT (e->>'eligible')::boolean;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'HELD: entitlement not eligible for %', bad USING ERRCODE='55000'; END IF;
    -- D-06
    SELECT * INTO old FROM pro.activation_plan x WHERE (x.tenant_id,x.business_id)=(p_tenant,p.business_id) AND x.state='ACTIVE' FOR UPDATE;
    IF FOUND THEN
        mode := pro.business_reactivation_mode(p_tenant, p.business_id);
        IF mode IS NULL THEN RAISE EXCEPTION 'business_reactivation_not_configured' USING ERRCODE='23514'; END IF;
        IF mode='REFUSE' THEN RAISE EXCEPTION 'business_has_an_active_plan' USING ERRCODE='23514'; END IF;
        IF p_supersede_review_id IS NULL OR p_supersede_policy_version_id IS NULL OR p_disposition_plan_id IS NULL THEN
            RAISE EXCEPTION 'supersede_requires_review_policy_and_disposition' USING ERRCODE='23514'; END IF;
        PERFORM api._tenant_artifact(p_tenant, p_disposition_plan_id);
        -- Lock every assignment the batch closes (the per-assignment lock C-293 and RetirePack take), in id order, then re-read under the locks.
        SELECT coalesce(array_agg(x.id ORDER BY x.id),'{}') INTO lk FROM pro.capability_assignment x
          JOIN pro.activation_method_member y ON (y.tenant_id,y.id)=(x.tenant_id,x.activation_method_member_id)
         WHERE x.tenant_id=p_tenant AND y.activation_plan_id=old.id AND x.valid_to IS NULL;
        FOREACH xid IN ARRAY lk LOOP
            PERFORM pg_advisory_xact_lock(hashtextextended('pro.capability_assignment:'||p_tenant::text||':'||xid::text, 0)); END LOOP;
        dg := pro.supersede_digest(p_tenant, old.id, p.id, p_disposition_plan_id);
        SELECT * INTO c FROM api._consume_effect_approval(p_subject, p_tenant, p_scope, 'TransitionCapabilityAssignment', p_supersede_review_id, p_supersede_policy_version_id, dg);
        occ := gen_random_uuid(); tid := gen_random_uuid();
        INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (occ,p_tenant,1,at,at,'pro.capability_transition',tid::text,dg,w.actor_id,at,at,'RECORDED');
        INSERT INTO pro.capability_transition VALUES (tid,p_tenant,p_scope,'SUPERSEDE',w.actor_id,w.authority_decision_id,p_supersede_review_id,p_supersede_policy_version_id,
            p_disposition_plan_id,c.enforcement_id,occ,'activate:'||p.id::text,dg,p_effective_from,at);
        FOR a IN SELECT x.id FROM pro.capability_assignment x JOIN pro.activation_method_member y ON (y.tenant_id,y.id)=(x.tenant_id,x.activation_method_member_id)
                 WHERE x.tenant_id=p_tenant AND y.activation_plan_id=old.id AND x.id=ANY(lk) AND x.valid_to IS NULL ORDER BY x.id LOOP
            INSERT INTO pro.capability_assignment_event VALUES (gen_random_uuid(),p_tenant,a.id,
                (SELECT count(*)+1 FROM pro.capability_assignment_event e WHERE (e.tenant_id,e.assignment_id)=(p_tenant,a.id)),
                'WITHDRAW',p_effective_from,p_supersede_review_id,p_supersede_policy_version_id,p_disposition_plan_id,occ,tid);
            UPDATE pro.capability_assignment x SET valid_to=p_effective_from, version=x.version+1, updated_at=at WHERE (x.tenant_id,x.id)=(p_tenant,a.id);
            wd := wd||a.id;
        END LOOP;
        UPDATE pro.activation_plan x SET version=x.version+1, updated_at=at, state='RETIRED' WHERE (x.tenant_id,x.id)=(p_tenant,old.id);
    END IF;
    FOR mm IN SELECT * FROM pro.activation_method_member x WHERE (x.tenant_id,x.activation_plan_id)=(p_tenant,p.id) AND x.decision='ELIGIBLE' ORDER BY x.action_key LOOP
        aid := gen_random_uuid();
        INSERT INTO pro.capability_assignment VALUES (aid,p_tenant,1,at,at,p.business_id,mm.capability_id,mm.method_version_ref,p_effective_from,NULL,mm.id);
        ids := ids||aid;
    END LOOP;
    UPDATE pro.activation_plan x SET version=x.version+1, updated_at=at, state='ACTIVE', effective_from=p_effective_from, activated_by=w.actor_id,
           activation_decision_id=w.authority_decision_id, proof_ids=p_proof_ids, release_identity_id=rel WHERE (x.tenant_id,x.id)=(p_tenant,p.id);
    RETURN QUERY SELECT p.id, 'ACTIVE'::text, ids, old.id, wd, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 10. privileges, RLS (H2)
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['evidence_subject_kind','release_identity','verification_work_kind','verification_independence_setting','verification_case',
                             'discrepancy','discrepancy_resolution','discrepancy_correction','audit_record'] LOOP
        EXECUTE format('ALTER TABLE aud.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE aud.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON aud.%I FROM PUBLIC',t);
    END LOOP;
    -- the two global registries: no tenant data, read-only to the definer (equivalent control)
    FOREACH t IN ARRAY ARRAY['evidence_subject_kind','verification_work_kind'] LOOP
        EXECUTE format('GRANT SELECT ON aud.%I TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_select ON aud.%I FOR SELECT TO c10_definer USING (true)',t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['release_identity','verification_independence_setting','verification_case','discrepancy','discrepancy_resolution',
                             'discrepancy_correction','audit_record'] LOOP
        EXECUTE format('GRANT SELECT ON aud.%I TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_select ON aud.%I FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())',t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['verification_independence_setting','verification_case','discrepancy_resolution','discrepancy_correction','audit_record'] LOOP
        EXECUTE format('GRANT INSERT ON aud.%I TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON aud.%I FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant())',t);
    END LOOP;
END $$;
GRANT UPDATE (state, version, updated_at) ON aud.discrepancy TO c10_definer;
CREATE POLICY c10_definer_resolve ON aud.discrepancy FOR UPDATE TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND state='OPEN') WITH CHECK (tenant_id = aud.rls_tenant() AND state='RESOLVED');
-- 011 table: the definer may now insert NATIVE rows of its context tenant only (R3: its USING(true) read policy is unchanged)
GRANT INSERT ON aud.evidence_receipt TO c10_definer;
CREATE POLICY c10_definer_insert_native ON aud.evidence_receipt FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND authority_decision_id IS NOT NULL);

DO $$ DECLARE r record; BEGIN
    -- aud helpers: never PUBLIC; the definer executes those that its writers, policies, triggers and CHECKs call
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='aud'
             AND p.proname IN ('rls_tenant','audit_record_hash','sample_digest','evidence_subject_check','effective_independence','verify_audit_chain',
                               'check_release_identity','check_evidence_subject_kind','bind_native_verdict','guard_separation_floor','check_independence_setting',
                               'check_verification_case','check_discrepancy','check_discrepancy_resolution','check_discrepancy_correction',
                               'audit_chain_link') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.proname IN ('rls_tenant','audit_record_hash','sample_digest','evidence_subject_check','effective_independence') THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig); END IF;
    END LOOP;
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('_aud_context','_append_audit','record_evidence','set_verification_independence','assign_independent_check','resolve_discrepancy') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
