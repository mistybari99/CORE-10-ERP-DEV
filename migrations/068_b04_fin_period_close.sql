-- B04 pre-build slice S2 migration 068 (final number; K-3 slice B04-S2; provisional 066 on b04/workspace 97ec5f3, delivered through b04/handoff/S2), integrated by the
-- Lead (CLAUDE-B02-LEAD-01) on claude/b04-s2-068 (Owner instruction 2026-12-11 17:58 item 3; no merge before the B04 admission). Sources: R02 table design fin.close_snapshot (CloseSnapshot), fin.period_reopen; commands C/50 ClosePeriod, C/235
-- ReopenPeriod; atomic source C10-DETAIL-FIN-001-period-close-locks-and-reopen; b04/reports/SLICE_PLAN.md S2; b04/DECISIONS.md D-15, D-16.
--
-- What S2 builds:
--   * fin.close_snapshot and fin.period_reopen with the Master invariants that are storage properties: snapshot entity = period entity, one
--     snapshot per (tenant, entity, period, version), hex trial-balance hash, a reconciliation reference of the one kind its FK can hold
--     (aud.evidence_receipt, D-15); a reopen names a snapshot OF ITS OWN period and a real review decision, at most one reopen per snapshot
--     (D-16); both append-only. The close lock itself ("close locks posting") is already a 067 storage property (journal_period_not_open).
--   * HELD, physically (CHECK (false), no write policy, no INSERT grant) and as public stubs (K-1 HELD, no K-5):
--       ClosePeriod: "certified reconciliations for exact period/entity/cutoff, control totals and source hashes, no arbitrary PASS" -- no
--       producer of a certified reconciliation receipt exists (the reconciliation commands are later B04 slices and C/299 is HELD), and the
--       trial balance is over journal lines that cannot exist while no journal producer is admitted (Q-2).
--       ReopenPeriod: reopens only a closed snapshot, which cannot exist while ClosePeriod is HELD; its independent review (C045) and the
--       period state transition are designed with ClosePeriod.
--   * fin.fiscal_period is not changed: the CLOSED/OPEN transition belongs to the ClosePeriod / ReopenPeriod writers and their K-3 handover.
-- Replaces no function created before 068 (K-3 slice B04-S2).

DO $$ BEGIN
    IF to_regclass('fin.fiscal_period') IS NULL OR to_regclass('aud.evidence_receipt') IS NULL OR to_regclass('pol.review_decision') IS NULL
       OR to_regclass('ops.occurrence') IS NULL OR to_regprocedure('api._require_bound_subject(text)') IS NULL THEN
        RAISE EXCEPTION '068 requires 001-067' USING ERRCODE='55000'; END IF;
    IF to_regclass('fin.close_snapshot') IS NOT NULL OR to_regclass('fin.period_reopen') IS NOT NULL THEN
        RAISE EXCEPTION '068 expects no S2 table before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. fin.close_snapshot (CloseSnapshot; HELD)
CREATE TABLE fin.close_snapshot (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    entity_id uuid NOT NULL,
    period_id uuid NOT NULL,
    cutoff timestamptz NOT NULL CHECK (isfinite(cutoff)),
    trial_balance_hash char(64) NOT NULL CHECK (trial_balance_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    reconciliation_ref uuid NOT NULL,
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    -- the Master enum names four kinds but its FK holds aud.evidence_receipt only: the kind must say what the FK enforces (D-15)
    reconciliation_ref_kind text NOT NULL CONSTRAINT close_snapshot_reconciliation_kind CHECK (reconciliation_ref_kind = 'aud.evidence_receipt'),
    -- HELD: no certified reconciliation producer, no postable journal (Q-2 routes not admitted)
    CONSTRAINT close_snapshot_unadmitted CHECK (false),
    UNIQUE (tenant_id, id),
    CONSTRAINT close_snapshot_version_unique UNIQUE (tenant_id, entity_id, period_id, version),
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, period_id) REFERENCES fin.fiscal_period(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, reconciliation_ref) REFERENCES aud.evidence_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX close_snapshot_period ON fin.close_snapshot(tenant_id, period_id);
CREATE INDEX close_snapshot_reconciliation ON fin.close_snapshot(tenant_id, reconciliation_ref);

-- ---------------------------------------------------------------- 2. fin.period_reopen (HELD)
CREATE TABLE fin.period_reopen (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    period_id uuid NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000 AND reason = btrim(reason)),
    review_id uuid NOT NULL,
    close_snapshot_id uuid NOT NULL,
    -- HELD with ClosePeriod: no closed snapshot can exist
    CONSTRAINT period_reopen_unadmitted CHECK (false),
    UNIQUE (tenant_id, id),
    -- a snapshot is reopened at most once; a later close writes a new snapshot (D-16)
    CONSTRAINT period_reopen_once UNIQUE (tenant_id, close_snapshot_id),
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, period_id) REFERENCES fin.fiscal_period(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, review_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, close_snapshot_id) REFERENCES fin.close_snapshot(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX period_reopen_occurrence ON fin.period_reopen(tenant_id, occurrence_id) WHERE occurrence_id IS NOT NULL;
CREATE INDEX period_reopen_period ON fin.period_reopen(tenant_id, period_id);
CREATE INDEX period_reopen_review ON fin.period_reopen(tenant_id, review_id);

-- ---------------------------------------------------------------- 3. cross-row invariants (SECURITY INVOKER, pinned search_path)
CREATE FUNCTION fin.check_b04_close_snapshot_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.period_id AND f.entity_id <> NEW.entity_id) THEN
        RAISE EXCEPTION 'close_snapshot_period_not_in_entity' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_b04_close_snapshot BEFORE INSERT ON fin.close_snapshot FOR EACH ROW EXECUTE FUNCTION fin.check_b04_close_snapshot_insert();

CREATE FUNCTION fin.check_b04_period_reopen_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF EXISTS (SELECT FROM fin.close_snapshot s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.close_snapshot_id AND s.period_id <> NEW.period_id) THEN
        RAISE EXCEPTION 'period_reopen_snapshot_of_another_period' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_b04_period_reopen BEFORE INSERT ON fin.period_reopen FOR EACH ROW EXECUTE FUNCTION fin.check_b04_period_reopen_insert();

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['close_snapshot','period_reopen'] LOOP
        EXECUTE format('CREATE TRIGGER preserve_b04_%s_history BEFORE UPDATE OR DELETE OR TRUNCATE ON fin.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t, t);
        EXECUTE format('ALTER TABLE fin.%I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON fin.%I FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON fin.%I TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON fin.%I FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 4. the two public commands: HELD before authority (K-1 HELD, no K-5)
CREATE FUNCTION api.close_period(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (close_snapshot_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'close_period_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: RECONCILIATION_EVIDENCE_NOT_ADMITTED: ClosePeriod needs certified reconciliation receipts for the exact period, entity and cutoff (no arbitrary PASS) and a trial balance over posted journals; no reconciliation producer is admitted and no journal producer is admitted (MC04 combined ruling 2026-12-11 Q-2); re-entry B04 admission with the Q-2 journal routes and an admitted reconciliation receipt producer (B04 S9 bank reconciliation)'
        USING ERRCODE='55000';
END $$;

CREATE FUNCTION api.reopen_period(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (period_reopen_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'reopen_period_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: PERIOD_NOT_CLOSABLE: ReopenPeriod reopens only a closed snapshot and ClosePeriod is HELD; re-entry with ClosePeriod (independent review C045 and the period state transition are designed with it)'
        USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 5. registry (K-1 HELD x2; no K-5)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('ClosePeriod','NONMONETARY','close_period','068','HELD',false),
    ('ReopenPeriod','NONMONETARY','reopen_period','068','HELD',false);

-- ---------------------------------------------------------------- 6. ownership and privileges
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='fin' AND p.proname IN ('check_b04_close_snapshot_insert','check_b04_period_reopen_insert'))
                OR (n.nspname='api' AND p.proname IN ('close_period','reopen_period')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
        END IF;
    END LOOP;
END $$;
