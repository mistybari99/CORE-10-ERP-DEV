-- B04 pre-build slice S3 migration 069 (final number; K-3 slice B04-S3; provisional 067 on b04/workspace 97ec5f3, delivered through b04/handoff/S3), integrated by the
-- Lead (CLAUDE-B02-LEAD-01) on claude/b04-s3-069 (Owner instruction 2026-12-11 17:58 item 3; no merge before the B04 admission). Sources: R02 table design fin.open_item (OpenItem), fin.open_item_allocation (OpenItemAllocation); commands C/49
-- RecognizeReceivable, C/201 AllocateOpenItem, C/262 ReverseTenderAllocation; b04/reports/SLICE_PLAN.md S3; b04/DECISIONS.md D-17, D-18.
--
-- What S3 builds:
--   * fin.open_item and fin.open_item_allocation with the Master invariants that are storage properties: one open item per journal line;
--     open item of the journal's entity and in the line's currency (D-17); original amount > 0; allocation amount > 0; one allocation per
--     (tenant, occurrence, allocation slot) (G5); a reversal links its original allocation of the SAME open item and is not itself a reversal;
--     no over-allocation (net allocated <= original amount) and no over-reversal (reversed <= original allocation), checked under a per-open-item
--     advisory lock (D-18); outstanding is derived from allocations only (no balance column); both append-only.
--   * HELD, physically (CHECK (false), no write policy, no INSERT grant) and as public stubs (K-1 HELD, no K-5):
--       RecognizeReceivable: "amount derived from certified source" -- no certified recognition basis registry exists, and the open item names
--       a journal line, which cannot exist while no journal producer is admitted (Q-2).
--       AllocateOpenItem: needs a verified pay.tender (B04 S8) and the FIN_OPEN_ITEM_ALLOCATION effect kind with its owning writer.
--       ReverseTenderAllocation: reverses only an existing allocation (none can exist) and delegates to the PAY line writer (S8).
-- Replaces no function created before 069 (K-3 slice B04-S3).

DO $$ BEGIN
    IF to_regclass('fin.journal_line') IS NULL OR to_regclass('mdm.party') IS NULL OR to_regclass('ops.occurrence') IS NULL
       OR to_regprocedure('api._require_bound_subject(text)') IS NULL THEN
        RAISE EXCEPTION '069 requires 001-068' USING ERRCODE='55000'; END IF;
    IF to_regclass('fin.open_item') IS NOT NULL OR to_regclass('fin.open_item_allocation') IS NOT NULL THEN
        RAISE EXCEPTION '069 expects no S3 table before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. fin.open_item (OpenItem; HELD)
CREATE TABLE fin.open_item (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    entity_id uuid NOT NULL,
    party_id uuid NOT NULL,
    journal_line_id uuid NOT NULL,
    due_date date NOT NULL CHECK (isfinite(due_date)),
    original_amount numeric(38,8) NOT NULL CONSTRAINT open_item_amount_positive CHECK (original_amount > 0),
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    -- HELD: no certified recognition basis; journal lines are HELD (Q-2 routes not admitted)
    CONSTRAINT open_item_unadmitted CHECK (false),
    UNIQUE (tenant_id, id),
    CONSTRAINT open_item_one_per_line UNIQUE (tenant_id, journal_line_id),
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, party_id) REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, journal_line_id) REFERENCES fin.journal_line(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX open_item_entity ON fin.open_item(tenant_id, entity_id);
CREATE INDEX open_item_party ON fin.open_item(tenant_id, party_id);

-- ---------------------------------------------------------------- 2. fin.open_item_allocation (OpenItemAllocation; HELD)
CREATE TABLE fin.open_item_allocation (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    open_item_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    allocation_slot text NOT NULL CHECK (allocation_slot COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    amount numeric(38,8) NOT NULL CONSTRAINT open_item_allocation_amount_positive CHECK (amount > 0),
    original_allocation_id uuid,
    CONSTRAINT open_item_allocation_not_self CHECK (original_allocation_id <> id),
    -- HELD: AllocateOpenItem needs a verified tender (S8); no open item can exist
    CONSTRAINT open_item_allocation_unadmitted CHECK (false),
    UNIQUE (tenant_id, id),
    CONSTRAINT open_item_allocation_slot_unique UNIQUE (tenant_id, occurrence_id, allocation_slot),
    FOREIGN KEY (tenant_id, open_item_id) REFERENCES fin.open_item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, original_allocation_id) REFERENCES fin.open_item_allocation(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX open_item_allocation_item ON fin.open_item_allocation(tenant_id, open_item_id);
CREATE INDEX open_item_allocation_original ON fin.open_item_allocation(tenant_id, original_allocation_id) WHERE original_allocation_id IS NOT NULL;

-- ---------------------------------------------------------------- 3. cross-row invariants (SECURITY INVOKER, pinned search_path)
-- 3a. an open item: of its journal's entity, in its line's currency (D-17)
CREATE FUNCTION fin.check_b04_open_item_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE je uuid; lc text;
BEGIN
    SELECT j.entity_id, l.currency INTO je, lc FROM fin.journal_line l JOIN fin.journal j ON j.tenant_id = l.tenant_id AND j.id = l.journal_id
     WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.journal_line_id;
    IF je IS NOT NULL AND je <> NEW.entity_id THEN RAISE EXCEPTION 'open_item_line_not_in_entity' USING ERRCODE='23514'; END IF;
    IF lc IS NOT NULL AND lc <> NEW.currency THEN RAISE EXCEPTION 'open_item_currency_not_line_currency' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_b04_open_item BEFORE INSERT ON fin.open_item FOR EACH ROW EXECUTE FUNCTION fin.check_b04_open_item_insert();

-- 3b. an allocation, under the open item's advisory lock (D-18): a forward allocation keeps net allocated <= original amount; a reversal names
--     a forward allocation of the same open item and keeps its reversals <= that allocation
CREATE FUNCTION fin.check_b04_open_item_allocation_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE orig_amt numeric; fwd numeric; rev numeric; o record;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||NEW.tenant_id::text||':'||NEW.open_item_id::text, 0));
    SELECT i.original_amount INTO orig_amt FROM fin.open_item i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.open_item_id;
    IF NEW.original_allocation_id IS NULL THEN
        SELECT coalesce(sum(a.amount) FILTER (WHERE a.original_allocation_id IS NULL), 0), coalesce(sum(a.amount) FILTER (WHERE a.original_allocation_id IS NOT NULL), 0)
          INTO fwd, rev FROM fin.open_item_allocation a WHERE a.tenant_id = NEW.tenant_id AND a.open_item_id = NEW.open_item_id;
        IF orig_amt IS NOT NULL AND fwd - rev + NEW.amount > orig_amt THEN RAISE EXCEPTION 'open_item_over_allocated' USING ERRCODE='23514'; END IF;
    ELSE
        SELECT a.open_item_id, a.amount, a.original_allocation_id INTO o FROM fin.open_item_allocation a
         WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.original_allocation_id;
        IF FOUND THEN
            IF o.original_allocation_id IS NOT NULL THEN RAISE EXCEPTION 'open_item_allocation_reversal_of_reversal' USING ERRCODE='23514'; END IF;
            IF o.open_item_id <> NEW.open_item_id THEN RAISE EXCEPTION 'open_item_allocation_reversal_other_item' USING ERRCODE='23514'; END IF;
            SELECT coalesce(sum(a.amount), 0) INTO rev FROM fin.open_item_allocation a
             WHERE a.tenant_id = NEW.tenant_id AND a.original_allocation_id = NEW.original_allocation_id;
            IF rev + NEW.amount > o.amount THEN RAISE EXCEPTION 'open_item_allocation_over_reversed' USING ERRCODE='23514'; END IF;
        END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_b04_open_item_allocation BEFORE INSERT ON fin.open_item_allocation FOR EACH ROW EXECUTE FUNCTION fin.check_b04_open_item_allocation_insert();

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['open_item','open_item_allocation'] LOOP
        EXECUTE format('CREATE TRIGGER preserve_b04_%s_history BEFORE UPDATE OR DELETE OR TRUNCATE ON fin.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t, t);
        EXECUTE format('ALTER TABLE fin.%I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON fin.%I FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON fin.%I TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON fin.%I FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 4. the three public commands: HELD before authority (K-1 HELD, no K-5)
CREATE FUNCTION api.recognize_receivable(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (open_item_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'recognize_receivable_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: RECOGNITION_BASIS_NOT_ADMITTED: RecognizeReceivable derives its amount from a certified recognition basis and no certified basis registry is admitted (PROJECT_BILLING is a later package); the open item names a journal line and no journal producer is admitted; re-entry B04 admission: the Q-2(i) native journal route (MC04 combined ruling 2026-12-11) and an admitted recognition basis kind (C024: server-derived amount)'
        USING ERRCODE='55000';
END $$;

CREATE FUNCTION api.allocate_open_item(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (allocation_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'allocate_open_item_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: TENDER_NOT_ADMITTED: AllocateOpenItem allocates a verified pay.tender and no tender writer is admitted (B04 S8); no open item can exist while RecognizeReceivable is HELD; re-entry B04 S8 with the FIN_OPEN_ITEM_ALLOCATION effect kind and its K-3 handover on 058'
        USING ERRCODE='55000';
END $$;

CREATE FUNCTION api.reverse_tender_allocation(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (allocation_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'reverse_tender_allocation_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: ALLOCATION_NOT_ADMITTED: ReverseTenderAllocation reverses an existing allocation through the PAY line writer and no allocation or tender writer is admitted; re-entry B04 S8 (PAY tender allocation writer) with AllocateOpenItem'
        USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 5. registry (K-1 HELD x3; no K-5)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RecognizeReceivable','MONETARY','recognize_receivable','069','HELD',false),
    ('AllocateOpenItem','MONETARY','allocate_open_item','069','HELD',false),
    ('ReverseTenderAllocation','MONETARY','reverse_tender_allocation','069','HELD',false);

-- ---------------------------------------------------------------- 6. ownership and privileges
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='fin' AND p.proname IN ('check_b04_open_item_insert','check_b04_open_item_allocation_insert'))
                OR (n.nspname='api' AND p.proname IN ('recognize_receivable','allocate_open_item','reverse_tender_allocation')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
        END IF;
    END LOOP;
END $$;
