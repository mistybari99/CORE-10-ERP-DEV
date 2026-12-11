-- B04 pre-build slice S1 migration 067 (final number; K-3 slice B04-S1; provisional 065 on b04/workspace 97ec5f3, delivered through b04/handoff/S1), integrated by the
-- Lead (CLAUDE-B02-LEAD-01) on claude/b04-s1-067 (Owner instruction 2026-12-11 17:58 item 3; no merge before the B04 admission). Sources: R02 table design fin.fiscal_period, fin.account_plan, fin.account, fin.fx_rate_version, fin.journal, fin.journal_line;
-- R02 commands C/46 PostJournal, C/47 ReverseJournal, C/231 PublishChartOfAccounts, C/154 PublishFXRate; b04/reports/SLICE_PLAN.md S1;
-- b04/DECISIONS.md D-03, D-06..D-10, D-25; MC04 combined ruling 2026-12-11 (CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11) §3 Q-1..Q-3.
--
-- What S1 builds:
--   * Schema fin and the six S1 tables with every Master invariant that is a storage property: exactly one positive side per journal line,
--     base amounts >= 0, FX > 0, a balanced journal of at least two lines checked at commit (deferred constraint triggers), account and
--     period of the journal's entity, account ACTIVE, period OPEN and covering posted_at, no period overlap per entity (exclusion with the
--     inclusive ends_on), one journal per (tenant, entity, occurrence, effect kind, effect slot) (G5), reversal by link only (one reversal per
--     journal, same entity, no self-reversal), lines only inside the journal's own posting transaction, append-only history on every table.
--   * HELD, physically (CHECK (false), no write policy, no INSERT grant): fin.journal and fin.journal_line (Q-2 ruled two typed routes,
--     a private native engine for subledger postings and a manual PostJournal bound to an approved pol.action_request; neither is admitted),
--     fin.account_plan (PublishChartOfAccounts: the CHART_OF_ACCOUNTS successor, Q-1(b), is not admitted), fin.fx_rate_version (PublishFXRate:
--     no qualified FX evidence pair; C/299 is HELD in 058). The four public commands are HELD stubs (K-1 rows HELD, no K-5).
--   * The journal shape is fixed before the first posting: posting_route SUBLEDGER | MANUAL, posting_basis_request_id -> pol.action_request
--     (MANUAL only), the basis digest required (Q-2); journal_line.dimension_ref NULL-only with no FK (Q-3, C037, CLOSED_OPTIONAL_LINK).
--   * fin.fiscal_period and fin.account carry synthetic_marker_id NOT NULL -> foundation.synthetic_isolation_marker, bound by both RLS
--     predicates to the LIVE marker (the 061 mdm.unit precedent, MC04 B03 Q-2(c)); their only producers are the private, definer-only
--     api._publish_synthetic_fiscal_period and api._publish_synthetic_account (no receipt, audit row or actor: isolated fixtures, D-06),
--     accepted for the isolated pre-build by Q-1(a) on the 061 terms; they are no evidence of native genesis. The native producers are a
--     versioned support action DefineFiscalPeriod and PublishChartOfAccounts (Q-1(b)), designed in b04/design/Q1_FIN_GENESIS.md, built at
--     B04 admission; until then no public writer exists.
--   * No effect kind is opened: 058's ops.committed_effect_slot / ops.effect_binding are untouched (FIN_JOURNAL opens with the first journal
--     producer and its own K-3 handover, D-04). journal.review_id is NULL-only: the Master gives it no target (D-10).
-- Replaces no function created before 067 (K-3 slice B04-S1).

DO $$ BEGIN
    IF to_regclass('org.legal_entity') IS NULL OR to_regclass('ops.occurrence') IS NULL OR to_regclass('pol.policy_version') IS NULL
       OR to_regclass('pol.registered_definition') IS NULL OR to_regclass('pol.review_decision') IS NULL OR to_regclass('ops.evidence_artifact') IS NULL
       OR to_regclass('foundation.synthetic_isolation_marker') IS NULL OR to_regprocedure('sas.live_synthetic_marker()') IS NULL
       OR to_regprocedure('aud.rls_tenant()') IS NULL OR to_regprocedure('pol.require_read_committed()') IS NULL
       OR to_regprocedure('api._require_bound_subject(text)') IS NULL OR to_regtype('iam.tenant_identity_range') IS NULL
       OR to_regclass('ops.committed_effect_slot') IS NULL THEN
        RAISE EXCEPTION '067 requires 001-066 (B01, B02 and the B03 effect core 058)' USING ERRCODE='55000'; END IF;
    IF to_regnamespace('fin') IS NOT NULL THEN RAISE EXCEPTION '067 expects no fin schema before it' USING ERRCODE='55000'; END IF;
END $$;

CREATE SCHEMA fin;
REVOKE ALL ON SCHEMA fin FROM PUBLIC;
GRANT USAGE ON SCHEMA fin TO c10_definer;

-- ---------------------------------------------------------------- 1. fin.fiscal_period (FiscalPeriod; "no overlap; close locks posting")
CREATE TABLE fin.fiscal_period (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    entity_id uuid NOT NULL,
    starts_on date NOT NULL CHECK (isfinite(starts_on)),
    ends_on date NOT NULL CHECK (isfinite(ends_on)),
    -- OPEN / CLOSED only; closing is S2 (ClosePeriod) with its own K-3 handover; the S1 publisher produces OPEN only
    state text NOT NULL CHECK (state IN ('OPEN','CLOSED')),
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    CONSTRAINT fiscal_period_dates CHECK (starts_on <= ends_on),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, entity_id, starts_on),
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    -- Master: half-open [starts_on, ends_on + 1); a closed daterange '[]' is the same set
    CONSTRAINT fiscal_period_no_overlap EXCLUDE USING gist (iam.tenant_identity_range(tenant_id, tenant_id, '[]') WITH &&,
        iam.tenant_identity_range(entity_id, entity_id, '[]') WITH &&, daterange(starts_on, ends_on, '[]') WITH &&)
);
CREATE INDEX fiscal_period_entity ON fin.fiscal_period(tenant_id, entity_id);
CREATE INDEX fiscal_period_marker ON fin.fiscal_period(synthetic_marker_id);

-- ---------------------------------------------------------------- 2. fin.account (ChartOfAccounts; "controlled subledger accounts")
CREATE TABLE fin.account (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    entity_id uuid NOT NULL,
    account_code text NOT NULL CHECK (account_code COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    account_kind text NOT NULL CHECK (account_kind COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    currency char(3) CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, entity_id, account_code),
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX account_entity ON fin.account(tenant_id, entity_id);
CREATE INDEX account_marker ON fin.account(synthetic_marker_id);

-- ---------------------------------------------------------------- 3. fin.account_plan (PublishChartOfAccounts; HELD)
CREATE TABLE fin.account_plan (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    entity_id uuid NOT NULL,
    revision bigint NOT NULL CHECK (revision >= 0),
    account_definition_ref uuid NOT NULL,
    effective_from date NOT NULL CHECK (isfinite(effective_from)),
    review_id uuid NOT NULL,
    -- HELD: the CHART_OF_ACCOUNTS successor and PublishChartOfAccounts are not admitted (Q-1(b))
    CONSTRAINT account_plan_unadmitted CHECK (false),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_definition_ref) REFERENCES pol.registered_definition(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, review_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX account_plan_occurrence ON fin.account_plan(tenant_id, occurrence_id) WHERE occurrence_id IS NOT NULL;
CREATE INDEX account_plan_entity ON fin.account_plan(tenant_id, entity_id);
CREATE INDEX account_plan_definition ON fin.account_plan(tenant_id, account_definition_ref);
CREATE INDEX account_plan_review ON fin.account_plan(tenant_id, review_id);

-- ---------------------------------------------------------------- 4. fin.fx_rate_version (PublishFXRate; HELD)
CREATE TABLE fin.fx_rate_version (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    base_currency text NOT NULL CHECK (base_currency COLLATE "C" ~ '^[A-Z]{3}$'),
    quote_currency text NOT NULL CHECK (quote_currency COLLATE "C" ~ '^[A-Z]{3}$'),
    rate numeric(38,12) NOT NULL CHECK (rate > 0),
    rate_kind text NOT NULL CHECK (rate_kind COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    source_evidence_id uuid NOT NULL,
    CONSTRAINT fx_rate_version_distinct_currencies CHECK (base_currency <> quote_currency),
    -- HELD: the FX source evidence producer (C/299 RegisterEvidenceArtifact) is HELD (058, D-14)
    CONSTRAINT fx_rate_version_unadmitted CHECK (false),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, source_evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX fx_rate_version_occurrence ON fin.fx_rate_version(tenant_id, occurrence_id) WHERE occurrence_id IS NOT NULL;
CREATE INDEX fx_rate_version_source ON fin.fx_rate_version(tenant_id, source_evidence_id);

-- ---------------------------------------------------------------- 5. fin.journal (Journal; HELD)
CREATE TABLE fin.journal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    entity_id uuid NOT NULL,
    period_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    effect_kind text NOT NULL CHECK (effect_kind COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    effect_slot text NOT NULL CHECK (effect_slot COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    policy_version_id uuid NOT NULL,
    original_journal_id uuid,
    posted_at timestamptz NOT NULL CHECK (isfinite(posted_at)),
    posting_basis_digest char(64) CHECK (posting_basis_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    -- Q-2 (MC04 combined ruling 2026-12-11, D-25): two typed posting routes only, no generic basis store. SUBLEDGER: the owning INV / PUR /
    -- PAY / TRE / FIN writer calls the private api._post_native_journal in its own locked transaction; its basis is its typed native fact
    -- and its effect slot (occurrence_id, effect_kind, effect_slot). MANUAL: public PostJournal; posting_basis_request_id is the exact
    -- approved pol.action_request whose effect digest binds the canonical lines. Both routes carry the canonical basis digest.
    posting_route text NOT NULL CONSTRAINT journal_posting_route_known CHECK (posting_route IN ('SUBLEDGER', 'MANUAL')),
    posting_basis_request_id uuid,
    CONSTRAINT journal_manual_names_request CHECK ((posting_route = 'MANUAL') = (posting_basis_request_id IS NOT NULL)),
    CONSTRAINT journal_basis_digest_present CHECK (posting_basis_digest IS NOT NULL),
    -- the Master gives review_id no target: NULL-only; a manual journal's review is the review of its approved request (D-10, Q-2, C045)
    review_id uuid CONSTRAINT journal_review_unadmitted CHECK (review_id IS NULL),
    CONSTRAINT journal_no_self_reversal CHECK (original_journal_id <> id),
    -- HELD: B04 is not admitted; neither Q-2 route is built, and posting needs an admitted fiscal period and chart version (Q-1(b))
    CONSTRAINT journal_unadmitted CHECK (false),
    UNIQUE (tenant_id, id),
    CONSTRAINT journal_effect_slot_unique UNIQUE (tenant_id, entity_id, occurrence_id, effect_kind, effect_slot),
    CONSTRAINT journal_one_reversal UNIQUE (tenant_id, original_journal_id),
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, period_id) REFERENCES fin.fiscal_period(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, policy_version_id) REFERENCES pol.policy_version(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, original_journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, posting_basis_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX journal_entity ON fin.journal(tenant_id, entity_id);
CREATE INDEX journal_basis_request ON fin.journal(tenant_id, posting_basis_request_id) WHERE posting_basis_request_id IS NOT NULL;
CREATE INDEX journal_period ON fin.journal(tenant_id, period_id);
CREATE INDEX journal_occurrence ON fin.journal(tenant_id, occurrence_id);
CREATE INDEX journal_policy ON fin.journal(tenant_id, policy_version_id);

-- ---------------------------------------------------------------- 6. fin.journal_line (JournalLine; HELD)
CREATE TABLE fin.journal_line (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    journal_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no >= 0),
    account_id uuid NOT NULL,
    debit_base numeric(38,8) NOT NULL CHECK (debit_base >= 0),
    credit_base numeric(38,8) NOT NULL CHECK (credit_base >= 0),
    transaction_amount numeric(38,12) NOT NULL CHECK (transaction_amount > 0),
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    fx_rate numeric(38,12) NOT NULL CHECK (fx_rate > 0),
    -- Q-3 (MC04 combined ruling 2026-12-11, C037): CLOSED_OPTIONAL_LINK, NULL-only and no FK until a qualified dimension resolver exists
    dimension_ref uuid CONSTRAINT journal_line_dimension_ref_closed CHECK (dimension_ref IS NULL),
    CONSTRAINT journal_line_one_side CHECK ((debit_base > 0) <> (credit_base > 0)),
    -- HELD with fin.journal (Q-2)
    CONSTRAINT journal_line_unadmitted CHECK (false),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, journal_id, line_no),
    FOREIGN KEY (tenant_id, journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX journal_line_journal ON fin.journal_line(tenant_id, journal_id);
CREATE INDEX journal_line_account ON fin.journal_line(tenant_id, account_id);

-- ---------------------------------------------------------------- 7. journal invariants (triggers; SECURITY INVOKER, pinned search_path)
-- 7a. a journal: period of its entity, OPEN, covering posted_at (UTC date, D-08); a reversal names an original of the same entity; the
--     journal id is registered as posted in THIS transaction (lines may be added only there, 7b)
CREATE FUNCTION fin.check_b04_journal_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p record; d date := (NEW.posted_at AT TIME ZONE 'UTC')::date;
BEGIN
    SELECT f.entity_id, f.state, f.starts_on, f.ends_on INTO p FROM fin.fiscal_period f WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.period_id;
    IF FOUND THEN
        IF p.entity_id <> NEW.entity_id THEN RAISE EXCEPTION 'journal_period_not_in_entity' USING ERRCODE='23514'; END IF;
        IF p.state <> 'OPEN' THEN RAISE EXCEPTION 'journal_period_not_open' USING ERRCODE='23514'; END IF;
        IF d < p.starts_on OR d > p.ends_on THEN RAISE EXCEPTION 'journal_posted_at_outside_period' USING ERRCODE='23514'; END IF;
    END IF;
    IF NEW.original_journal_id IS NOT NULL AND EXISTS (SELECT FROM fin.journal o WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.original_journal_id
                                                       AND o.entity_id <> NEW.entity_id) THEN
        RAISE EXCEPTION 'journal_reversal_entity_mismatch' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.b04_journal_xact', coalesce(nullif(current_setting('c10.b04_journal_xact', true), ''), '') || ',' || NEW.id::text, true);
    RETURN NEW;
END $$;
CREATE TRIGGER check_b04_journal BEFORE INSERT ON fin.journal FOR EACH ROW EXECUTE FUNCTION fin.check_b04_journal_insert();

-- 7b. a line: inside its journal's posting transaction (no line is appended to a posted journal); account of the journal's entity and ACTIVE
CREATE FUNCTION fin.check_b04_journal_line_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE je uuid; a record;
BEGIN
    IF position(',' || NEW.journal_id::text IN coalesce(current_setting('c10.b04_journal_xact', true), '')) = 0 THEN
        RAISE EXCEPTION 'journal_line_outside_posting_transaction' USING ERRCODE='23514'; END IF;
    SELECT j.entity_id INTO je FROM fin.journal j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_id;
    SELECT x.entity_id, x.state INTO a FROM fin.account x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.account_id;
    IF je IS NOT NULL AND a.entity_id IS NOT NULL THEN
        IF a.entity_id <> je THEN RAISE EXCEPTION 'journal_line_account_not_in_journal_entity' USING ERRCODE='23514'; END IF;
        IF a.state <> 'ACTIVE' THEN RAISE EXCEPTION 'journal_line_account_not_active' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_b04_journal_line BEFORE INSERT ON fin.journal_line FOR EACH ROW EXECUTE FUNCTION fin.check_b04_journal_line_insert();

-- 7c. at commit: every journal written in the transaction has at least two lines and sum(debit_base) = sum(credit_base) (G1)
CREATE FUNCTION fin.check_b04_journal_balanced() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t uuid; j uuid; n bigint; dr numeric; cr numeric;
BEGIN
    IF TG_TABLE_NAME = 'journal' THEN t := NEW.tenant_id; j := NEW.id; ELSE t := NEW.tenant_id; j := NEW.journal_id; END IF;
    SELECT count(*), coalesce(sum(l.debit_base), 0), coalesce(sum(l.credit_base), 0) INTO n, dr, cr
      FROM fin.journal_line l WHERE l.tenant_id = t AND l.journal_id = j;
    IF n < 2 THEN RAISE EXCEPTION 'journal_needs_two_lines' USING ERRCODE='23514'; END IF;
    IF dr <> cr THEN RAISE EXCEPTION 'journal_unbalanced' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_b04_journal_balanced AFTER INSERT ON fin.journal DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION fin.check_b04_journal_balanced();
CREATE CONSTRAINT TRIGGER check_b04_journal_line_balanced AFTER INSERT ON fin.journal_line DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION fin.check_b04_journal_balanced();

-- ---------------------------------------------------------------- 8. producer guards (fiscal_period, account), history, RLS, privileges
CREATE FUNCTION fin.guard_b04_fiscal_period_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: FISCAL_PERIOD_PRODUCER_ONLY: fin.fiscal_period is produced only by the private synthetic fixture api._publish_synthetic_fiscal_period (MC04 combined ruling 2026-12-11 Q-1(a)); re-entry the native DefineFiscalPeriod support action at B04 admission (Q-1(b))'
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_b04_fiscal_period_producer BEFORE INSERT ON fin.fiscal_period FOR EACH ROW EXECUTE FUNCTION fin.guard_b04_fiscal_period_insert();
CREATE FUNCTION fin.guard_b04_account_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_PRODUCER_ONLY: fin.account is produced only by the private synthetic fixture api._publish_synthetic_account (MC04 combined ruling 2026-12-11 Q-1(a)); re-entry the native PublishChartOfAccounts at B04 admission (Q-1(b))'
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_b04_account_producer BEFORE INSERT ON fin.account FOR EACH ROW EXECUTE FUNCTION fin.guard_b04_account_insert();

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['fiscal_period','account','account_plan','fx_rate_version','journal','journal_line'] LOOP
        EXECUTE format('CREATE TRIGGER preserve_b04_%s_history BEFORE UPDATE OR DELETE OR TRUNCATE ON fin.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t, t);
        EXECUTE format('ALTER TABLE fin.%I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON fin.%I FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON fin.%I TO c10_definer', t);
    END LOOP;
    -- the HELD tables: tenant-scoped read only (a producer adds its write policy and grant with its own K-3 handover)
    FOREACH t IN ARRAY ARRAY['account_plan','fx_rate_version','journal','journal_line'] LOOP
        EXECUTE format('CREATE POLICY c10_definer_select ON fin.%I FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())', t);
    END LOOP;
    -- the synthetic masters: read and insert only under the LIVE synthetic marker (061 precedent)
    FOREACH t IN ARRAY ARRAY['fiscal_period','account'] LOOP
        EXECUTE format('GRANT INSERT ON fin.%I TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON fin.%I FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker())', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON fin.%I FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker())', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 9. the private synthetic publishers (isolated fixtures; D-06, Q-1(a))
CREATE FUNCTION api._publish_synthetic_fiscal_period(p_tenant uuid, p_entity uuid, p_starts_on date, p_ends_on date) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); mk uuid; pid uuid := gen_random_uuid(); at timestamptz; es text;
BEGIN
    IF p_tenant IS NULL OR p_entity IS NULL OR p_starts_on IS NULL OR p_ends_on IS NULL OR NOT isfinite(p_starts_on) OR NOT isfinite(p_ends_on)
       OR p_starts_on > p_ends_on THEN
        RAISE EXCEPTION 'fiscal_period_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: FISCAL_PERIOD_GENESIS_NOT_ADMITTED: fin.fiscal_period genesis outside a live synthetic isolation context; its native producer is the versioned support action DefineFiscalPeriod (provisional identifier, MC04 combined ruling 2026-12-11 Q-1(b)), not admitted; re-entry B04 admission S1'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant) THEN RAISE EXCEPTION 'fiscal_period_tenant_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    SELECT e.state INTO es FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = p_entity;
    IF NOT FOUND THEN RAISE EXCEPTION 'fiscal_period_entity_unknown' USING ERRCODE='23503'; END IF;
    IF es <> 'ACTIVE' THEN RAISE EXCEPTION 'HELD: legal entity not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.fiscal_period:'||p_tenant::text||':'||p_entity::text, 0));
    IF EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = p_entity
               AND daterange(f.starts_on, f.ends_on, '[]') && daterange(p_starts_on, p_ends_on, '[]')) THEN
        RAISE EXCEPTION 'fiscal_period_overlap' USING ERRCODE='23P01'; END IF;
    at := clock_timestamp();
    INSERT INTO fin.fiscal_period (id,tenant_id,version,created_at,updated_at,entity_id,starts_on,ends_on,state,synthetic_marker_id)
      VALUES (pid,p_tenant,1,at,at,p_entity,p_starts_on,p_ends_on,'OPEN',mk);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN pid;
END $$;

CREATE FUNCTION api._publish_synthetic_account(p_tenant uuid, p_entity uuid, p_account_code text, p_account_kind text, p_currency text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); mk uuid; aid uuid := gen_random_uuid(); at timestamptz; es text;
BEGIN
    IF p_tenant IS NULL OR p_entity IS NULL OR p_account_code IS NULL OR p_account_code COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_account_kind IS NULL OR p_account_kind COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR (p_currency IS NOT NULL AND p_currency COLLATE "C" !~ '^[A-Z]{3}$') THEN
        RAISE EXCEPTION 'account_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_GENESIS_NOT_ADMITTED: fin.account genesis outside a live synthetic isolation context; its native producer is PublishChartOfAccounts from an approved CHART_OF_ACCOUNTS definition (MC04 combined ruling 2026-12-11 Q-1(b)), not admitted; re-entry B04 admission S1'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant) THEN RAISE EXCEPTION 'account_tenant_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    SELECT e.state INTO es FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = p_entity;
    IF NOT FOUND THEN RAISE EXCEPTION 'account_entity_unknown' USING ERRCODE='23503'; END IF;
    IF es <> 'ACTIVE' THEN RAISE EXCEPTION 'HELD: legal entity not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account:'||p_tenant::text||':'||p_entity::text||':'||p_account_code, 0));
    IF EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.entity_id = p_entity AND a.account_code = p_account_code) THEN
        RAISE EXCEPTION 'account_code_exists' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    INSERT INTO fin.account (id,tenant_id,version,created_at,updated_at,entity_id,account_code,account_kind,currency,state,synthetic_marker_id)
      VALUES (aid,p_tenant,1,at,at,p_entity,p_account_code,p_account_kind,p_currency,'ACTIVE',mk);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN aid;
END $$;

-- ---------------------------------------------------------------- 10. the four public commands: HELD before authority (K-1 HELD, no K-5)
-- Request: a JSON object; anything else, or a malformed idempotency key, is 23514 <command>_request_invalid before the hold.
CREATE FUNCTION api.post_journal(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (journal_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'post_journal_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: POSTING_NOT_ADMITTED: PostJournal is the manual route only (MC04 combined ruling 2026-12-11 Q-2(ii)): posting_basis_id must be an approved pol.action_request whose effect digest binds the server-recomputed canonical lines, checked by api._enforce_native_effect, over an admitted fiscal period and chart version with independent accountant review; none is admitted; re-entry B04 admission with C024, C025 and C037 dimension applicability'
        USING ERRCODE='55000';
END $$;

CREATE FUNCTION api.reverse_journal(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (journal_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'reverse_journal_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: POSTING_NOT_ADMITTED: ReverseJournal reverses only an original posted journal, exactly once, with its original dimensions, amounts and rate provenance under current approval (MC04 combined ruling 2026-12-11 Q-2), and no journal producer is admitted; re-entry B04 admission with PostJournal'
        USING ERRCODE='55000';
END $$;

CREATE FUNCTION api.publish_chart_of_accounts(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (account_plan_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'publish_chart_of_accounts_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: ACCOUNT_DEFINITION_FAMILY_NOT_ADMITTED: PublishChartOfAccounts publishes one approved registered CHART_OF_ACCOUNTS definition, a separate B04 FIN successor and not an E-2 family (C/301 -> C/299 -> POL review -> C/278 -> C/231, MC04 combined ruling 2026-12-11 Q-1(b)), and it is not admitted; re-entry B04 admission S1 native producers'
        USING ERRCODE='55000';
END $$;

CREATE FUNCTION api.publish_fx_rate(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (fx_rate_version_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'publish_fx_rate_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: FX_SOURCE_EVIDENCE_NOT_ADMITTED: PublishFXRate needs an exact qualified FX evidence pair, source and version and its producer C/299 RegisterEvidenceArtifact is HELD (058, D-14); no rate is fabricated (MC04 combined ruling 2026-12-11 Q-1); re-entry an admitted FX evidence pair'
        USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 11. registry (K-1 HELD x4; no K-5: refused before admission)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('PostJournal','MONETARY','post_journal','067','HELD',false),
    ('ReverseJournal','MONETARY','reverse_journal','067','HELD',false),
    ('PublishChartOfAccounts','NONMONETARY','publish_chart_of_accounts','067','HELD',false),
    ('PublishFXRate','NONMONETARY','publish_fx_rate','067','HELD',false);

-- ---------------------------------------------------------------- 12. ownership and privileges
-- trigger functions run through their triggers and need no EXECUTE grant (as 058-064); the private publishers are definer-owned with no
-- other grantee; the four public stubs are definer-owned and executable by the app role only
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='fin' AND p.proname IN ('check_b04_journal_insert','check_b04_journal_line_insert','check_b04_journal_balanced',
                                                       'guard_b04_fiscal_period_insert','guard_b04_account_insert'))
                OR (n.nspname='api' AND p.proname IN ('_publish_synthetic_fiscal_period','_publish_synthetic_account','post_journal','reverse_journal',
                                                       'publish_chart_of_accounts','publish_fx_rate')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
            IF r.proname IN ('post_journal','reverse_journal','publish_chart_of_accounts','publish_fx_rate') THEN
                EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
        END IF;
    END LOOP;
END $$;
