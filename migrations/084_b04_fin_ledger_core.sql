-- B04 pre-build slice S1 (provisional number 067; branch b04/workspace; NOT admitted, delivered through b04/handoff/S1). The Lead assigns the
-- final number. Sources: R02 table design fin.fiscal_period, fin.account_plan, fin.account, fin.fx_rate_version, fin.journal, fin.journal_line;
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
-- S1-W1 (MC04 final verification 2026-12-11, CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11, s6 S1 BUILD-NOW; section 13): native
-- DefineFiscalPeriod, the CHART_OF_ACCOUNTS definition family and native PublishChartOfAccounts, DEMO (live synthetic marker) only. The
-- account_plan hold is lifted (producer guard, tenant policies); fin.account and fin.fiscal_period get their native producers next to the fixtures.
-- K-3 slice B04-S1 (handover HW1 -> B04-S1): replaces api.open_evidence_intent, pol.require_native_request, pol.require_native_definition
-- (065) and the 065 typed overloads of api.request_method_definition / api.register_method_definition (same signatures; a chart branch
-- delegates to the private fin._request_chart_definition / fin._register_chart_definition). b04/DECISIONS.md D-36.

DO $$ BEGIN
    IF to_regclass('org.legal_entity') IS NULL OR to_regclass('ops.occurrence') IS NULL OR to_regclass('pol.policy_version') IS NULL
       OR to_regclass('pol.registered_definition') IS NULL OR to_regclass('pol.review_decision') IS NULL OR to_regclass('ops.evidence_artifact') IS NULL
       OR to_regclass('foundation.synthetic_isolation_marker') IS NULL OR to_regprocedure('sas.live_synthetic_marker()') IS NULL
       OR to_regprocedure('aud.rls_tenant()') IS NULL OR to_regprocedure('pol.require_read_committed()') IS NULL
       OR to_regprocedure('api._require_bound_subject(text)') IS NULL OR to_regtype('iam.tenant_identity_range') IS NULL
       OR to_regclass('ops.committed_effect_slot') IS NULL THEN
        RAISE EXCEPTION '067 requires 001-066 (B01, B02, the B03 effect core 058 and the B03 held work 065-066)' USING ERRCODE='55000'; END IF;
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

-- ---------------------------------------------------------------- 3. fin.account_plan (PublishChartOfAccounts; native, section 13)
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
    -- produced only by the native PublishChartOfAccounts (section 13; producer guard below)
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
        RAISE EXCEPTION 'HELD: FISCAL_PERIOD_PRODUCER_ONLY: fin.fiscal_period is produced only by the native DefineFiscalPeriod writer (api.define_fiscal_period) and the private synthetic fixture api._publish_synthetic_fiscal_period, both under the live synthetic marker (MC04 final verification 2026-12-11 s6 S1)'
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_b04_fiscal_period_producer BEFORE INSERT ON fin.fiscal_period FOR EACH ROW EXECUTE FUNCTION fin.guard_b04_fiscal_period_insert();
CREATE FUNCTION fin.guard_b04_account_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_PRODUCER_ONLY: fin.account is produced only by the native PublishChartOfAccounts writer (api.publish_chart_of_accounts) and the private synthetic fixture api._publish_synthetic_account, both under the live synthetic marker (MC04 final verification 2026-12-11 s6 S1)'
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_b04_account_producer BEFORE INSERT ON fin.account FOR EACH ROW EXECUTE FUNCTION fin.guard_b04_account_insert();
CREATE FUNCTION fin.guard_b04_account_plan_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_PLAN_PRODUCER_ONLY: fin.account_plan is produced only by the native PublishChartOfAccounts writer (api.publish_chart_of_accounts; MC04 final verification 2026-12-11 s6 S1)'
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_b04_account_plan_producer BEFORE INSERT ON fin.account_plan FOR EACH ROW EXECUTE FUNCTION fin.guard_b04_account_plan_insert();

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['fiscal_period','account','account_plan','fx_rate_version','journal','journal_line'] LOOP
        EXECUTE format('CREATE TRIGGER preserve_b04_%s_history BEFORE UPDATE OR DELETE OR TRUNCATE ON fin.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t, t);
        EXECUTE format('ALTER TABLE fin.%I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON fin.%I FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON fin.%I TO c10_definer', t);
    END LOOP;
    -- the HELD tables and account_plan: tenant-scoped read (a producer adds its write policy and grant: account_plan below, section 13)
    FOREACH t IN ARRAY ARRAY['account_plan','fx_rate_version','journal','journal_line'] LOOP
        EXECUTE format('CREATE POLICY c10_definer_select ON fin.%I FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())', t);
    END LOOP;
    GRANT INSERT ON fin.account_plan TO c10_definer;
    CREATE POLICY c10_definer_insert ON fin.account_plan FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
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
        RAISE EXCEPTION 'HELD: FISCAL_PERIOD_GENESIS_NOT_ADMITTED: fin.fiscal_period genesis outside a live synthetic isolation context; its native producer DefineFiscalPeriod is DEMO-only too (MC04 final verification 2026-12-11 s6 S1, s8); a real fiscal calendar is Operational Activation (R1, R7)'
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
        RAISE EXCEPTION 'HELD: ACCOUNT_GENESIS_NOT_ADMITTED: fin.account genesis outside a live synthetic isolation context; its native producer PublishChartOfAccounts is DEMO-only too (MC04 final verification 2026-12-11 s6 S1, s8); real accounts are Operational Activation (R1, R5)'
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

-- ---------------------------------------------------------------- 10. the public commands still HELD before authority (K-1 HELD, no K-5)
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

-- C/231 PublishChartOfAccounts: native (MC04 final verification 2026-12-11 s6 S1); defined in section 13 after its helpers
-- (fin.chart_definition_violation).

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

-- ---------------------------------------------------------------- 13. S1 native producers (MC04 final verification 2026-12-11 s6 S1)
-- BUILD-NOW, synthetic (DEMO) only: every row written here is bound to the live synthetic isolation marker or refused 55000 *_SYNTHETIC_ONLY
-- (s8 DEMO-ENV-r1: the marker design is the Lead's). Real fiscal calendars, real charts and a qualified accountant are OA (R1, R5, R7).
-- (a) DefineFiscalPeriod: a versioned NONMONETARY support action. The approval is the B02 typed request route (C/5 RequestAction with
--     requested_payload = {entity_id, starts_on, ends_on}, C/7 ReviewAction by independent reviewers to the policy quorum); the writer names
--     the final APPROVE decision (review_id) and adopts that request inside its own transaction (api._adopt_request: the requester only,
--     the exact approved payload digest, once), then writes the OPEN period. Receipt (COMMITTED, the adoption), consumption and audit are one
--     transaction with the period.
-- (b) The CHART_OF_ACCOUNTS definition family: family key account_definition_ref (already in the 013/065 allowlists), schema
--     b04.chart_of_accounts.r1 (fin.chart_definition_violation). Chain C/301 OpenEvidenceIntent (K-3: the chart target is admitted) ->
--     C/299 RULE_DEFINITION pair (owned by B03 S1-E1C/TR-A; a fixture in the suite until then) -> C/278 request and register (the 065 typed
--     overloads delegate the chart family to two private producers; K-5 RegisterRuleDefinition unchanged) -> POL review (cast_review, independent, quorum) -> pol.registered_definition.
--     K-3 handovers HW1 -> B04-S1: api.open_evidence_intent, pol.require_native_request, pol.require_native_definition,
--     api.request_method_definition, api.register_method_definition (the 065 typed overloads). Every other family and action is unchanged.
-- (c) PublishChartOfAccounts (C/231): the Master request {entity_id, revision, account_definition_ref, effective_from, review_id}. The
--     publication is approved like (a) (a typed request of PublishChartOfAccounts with the request minus review_id, adopted in the writer); the
--     definition must be a registered, current chart of the request's scope with unaltered bytes; revision is the next one of the entity; a
--     later revision may add accounts but never changes an existing one. One fin.account_plan row and the new fin.account rows (ACTIVE).
-- Synthetic accountant role: the requester holds DefineFiscalPeriod / PublishChartOfAccounts; the reviewers are independent (C025, C045).

CREATE FUNCTION fin.chart_definition_violation(d jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE a jsonb; seen jsonb := '{}'::jsonb; n integer := 0;
BEGIN
    IF d IS NULL OR jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF NOT (d ?& ARRAY['schema_version','chart_key','scope_id','accounts']) OR d - ARRAY['schema_version','chart_key','scope_id','accounts'] <> '{}'::jsonb THEN
        RETURN 'keys'; END IF;
    IF d->>'schema_version' IS DISTINCT FROM 'b04.chart_of_accounts.r1' OR jsonb_typeof(d->'schema_version') <> 'string' THEN RETURN 'schema_version'; END IF;
    IF jsonb_typeof(d->'chart_key') <> 'string' OR (d->>'chart_key') COLLATE "C" !~ '^[A-Za-z0-9_.:-]{1,150}$' THEN RETURN 'chart_key'; END IF;
    IF jsonb_typeof(d->'scope_id') <> 'string' OR (d->>'scope_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN 'scope_id'; END IF;
    IF jsonb_typeof(d->'accounts') <> 'array' OR jsonb_array_length(d->'accounts') NOT BETWEEN 1 AND 500 THEN RETURN 'accounts'; END IF;
    FOR a IN SELECT x FROM jsonb_array_elements(d->'accounts') x LOOP
        n := n + 1;
        IF jsonb_typeof(a) <> 'object' OR NOT (a ?& ARRAY['account_code','account_kind','currency','parent_code'])
           OR a - ARRAY['account_code','account_kind','currency','parent_code'] <> '{}'::jsonb THEN RETURN 'account_keys:'||n; END IF;
        IF jsonb_typeof(a->'account_code') <> 'string' OR (a->>'account_code') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RETURN 'account_code:'||n; END IF;
        IF seen ? (a->>'account_code') THEN RETURN 'duplicate_code:'||(a->>'account_code'); END IF;
        IF jsonb_typeof(a->'account_kind') <> 'string' OR (a->>'account_kind') NOT IN ('ASSET','LIABILITY','EQUITY','INCOME','EXPENSE') THEN
            RETURN 'account_kind:'||(a->>'account_code'); END IF;
        IF NOT (jsonb_typeof(a->'currency') = 'null' OR (jsonb_typeof(a->'currency') = 'string' AND (a->>'currency') COLLATE "C" ~ '^[A-Z]{3}$')) THEN
            RETURN 'currency:'||(a->>'account_code'); END IF;
        IF jsonb_typeof(a->'parent_code') <> 'null' THEN
            -- the parent is an EARLIER account of the same document (so the parent graph is acyclic) of the same kind
            IF jsonb_typeof(a->'parent_code') <> 'string' OR NOT seen ? (a->>'parent_code') THEN RETURN 'parent_unknown:'||(a->>'account_code'); END IF;
            IF seen->>(a->>'parent_code') IS DISTINCT FROM a->>'account_kind' THEN RETURN 'parent_kind:'||(a->>'account_code'); END IF;
        END IF;
        seen := seen || jsonb_build_object(a->>'account_code', a->>'account_kind');
    END LOOP;
    RETURN NULL;
END $$;

-- K-3 (B04-S1, handover HW1 -> B04-S1): 065 body; the chart family is admitted at C/301 (it is consumed only under the live marker, as before)
CREATE OR REPLACE FUNCTION api.open_evidence_intent(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (intent_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; sc uuid; ex timestamptz; ok boolean; h text; w record; prior ops.command_receipt; pi ops.evidence_intent;
        at timestamptz; s bigint; iid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 1. structural: exactly the seven flat string fields of the 011 source payload
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT count(*) FROM jsonb_object_keys(q)) = 7
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE e.key NOT IN ('scope_id','intent_kind','intent_key','target_key','version_key',
                          'target_digest','expires_at') OR jsonb_typeof(e.value) <> 'string')
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'intent_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND char_length(q->>'intent_key') BETWEEN 1 AND 160 AND char_length(q->>'target_key') BETWEEN 1 AND 160
          AND char_length(q->>'version_key') BETWEEN 1 AND 160 AND (q->>'target_digest') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF ok THEN
        BEGIN ex := (q->>'expires_at')::timestamptz; ok := isfinite(ex) AND ops.evidence_time_matches(q->>'expires_at', ex) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_intent_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid;
    -- 2. holds, before authority and admission (D-05)
    IF (q->>'intent_kind') LIKE 'OPENING%' THEN
        RAISE EXCEPTION 'HELD: OPENING_INTENT_KIND_NOT_ADMITTED: OpenEvidenceIntent intent_kind %; re-entry MC04 19:53 Q-1 ACCEPT-MODIFIED: OPENING_IMPORT is a design candidate only (b03/candidate/e1_evidence_pairs.sql); B03 admission + RD-082 held-contract admission',
            q->>'intent_kind' USING ERRCODE='55000'; END IF;
    IF (q->>'intent_kind') NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION') THEN
        RAISE EXCEPTION 'evidence_intent_kind_unknown' USING ERRCODE='23514'; END IF;
    -- every RULE_DEFINITION target except the two 053 families and the B04 S1 chart family (account_definition_ref, 067) goes through the
    -- single admission point (pol.typed_definition_admission)
    IF (q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') NOT IN ('APPROVAL','method_version_ref','account_definition_ref')
       AND pol.typed_definition_admission(q->>'target_key') IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: OpenEvidenceIntent RULE_DEFINITION target %; %; MC04 combined ruling 2026-12-11 s5.2 (B03-PRE-B04-E2-TR)',
            q->>'target_key', pol.typed_definition_admission(q->>'target_key') USING ERRCODE='55000'; END IF;
    -- CAPABILITY_BLUEPRINT, method_version_ref and the four HW1 families are consumed only inside a live synthetic isolation context (053
    -- B-2, 065 HW1); outside it an intent would be a dead end (MC04 1yIAjyfw A5), so it is HELD before authority, like its consumer.
    IF ((q->>'intent_kind') = 'CAPABILITY_BLUEPRINT' OR ((q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') <> 'APPROVAL'))
       AND sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: OpenEvidenceIntent % / % has no admitted consumer outside a live synthetic isolation context (B-2); re-entry: the consumer''s own non-synthetic admission',
            q->>'intent_kind', q->>'target_key' USING ERRCODE='55000'; END IF;
    h := ops.flat_evidence_hash(q);
    -- 3. authority at the intent scope, context, admission
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'OpenEvidenceIntent');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('OpenEvidenceIntent');
    -- 4. key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'OpenEvidenceIntent',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pi FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.source_receipt_id=prior.id;
        RETURN QUERY SELECT pi.id, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.evidence_intent' AND r.subject_id=pi.id
               AND r.action_key='OpenEvidenceIntent'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 5. domain: one intent per (tenant, scope, kind, key); a live expiry
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent:'||p_tenant::text||':'||sc::text||':'||(q->>'intent_kind')||':'||(q->>'intent_key'), 0));
    IF EXISTS (SELECT FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.scope_id=sc AND i.intent_kind=q->>'intent_kind'
               AND i.intent_key=q->>'intent_key') THEN
        RAISE EXCEPTION 'evidence_intent_key_exists' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    IF ex <= at THEN RAISE EXCEPTION 'evidence_intent_expiry_not_future' USING ERRCODE='23514'; END IF;
    res := jsonb_build_object('intent_id', iid);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.evidence_intent',iid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'OpenEvidenceIntent',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.11-part02-e10-design-candidate',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_intent (id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,
        source_receipt_id,occurrence_id,origin_actor_id,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at,recorded_at,source_payload,source_result)
      VALUES (iid,p_tenant,sc,q->>'intent_kind',q->>'intent_key',q->>'target_key',q->>'version_key',q->>'target_digest',ex,
        rcp,occ,w.actor_id,'ops.evidence_intent',iid::text,at,at,at,q,
        (SELECT c.native_evidence_result FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.id=rcp));
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'OpenEvidenceIntent', 'ops.evidence_intent', iid, h::char(64));
    RETURN QUERY SELECT iid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- K-3 (B04-S1, handover E -> F -> HW1 -> B04-S1): 065 body + the chart branch; every other family and action unchanged
CREATE OR REPLACE FUNCTION pol.require_native_request() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE native boolean:=NEW.action_key IN ('initial_owned_empire_classification','RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle');
        typed boolean;
BEGIN
    typed := NOT native AND NEW.payload->>'family_key' IS NOT DISTINCT FROM 'NONMONETARY_REQUEST'
             AND EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=NEW.tenant_id AND k.action_key=NEW.action_key AND k.scope_id=NEW.scope_id AND k.subject_kind='NONMONETARY');
    IF NOT native AND NOT typed AND NOT EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=NEW.tenant_id AND k.action_key=NEW.action_key AND k.scope_id=NEW.scope_id AND k.subject_kind='MONETARY') THEN
        RAISE EXCEPTION 'qualified native POL writer unavailable for this action' USING ERRCODE='55000';
    END IF;
    IF NEW.version<>1 OR NEW.state NOT IN ('SUBMITTED','PENDING') OR NEW.updated_at<>NEW.created_at OR NEW.created_at>clock_timestamp() THEN
        RAISE EXCEPTION 'a new request must be version 1, SUBMITTED/PENDING and not future-dated' USING ERRCODE='23514';
    END IF;
    IF NEW.action_key='RegisterRuleDefinition' AND NEW.payload->>'family_key' IS NOT DISTINCT FROM 'method_version_ref' THEN
        -- 053 (FND-B02-20): the method_version_ref family, only under the live synthetic isolation marker (B-2), with exactly its typed payload
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)' USING ERRCODE='55000';
        END IF;
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object'
           OR NOT (NEW.payload ?& ARRAY['family_key','action_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'])
           OR NEW.payload - ARRAY['family_key','action_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'] <> '{}'::jsonb
           OR EXISTS (SELECT 1 FROM jsonb_each(NEW.payload) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
           OR (NEW.payload->>'action_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (NEW.payload->>'version_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR left(NEW.payload->>'version_key', char_length(NEW.payload->>'action_key')+1) COLLATE "C" <> ((NEW.payload->>'action_key')||'/') COLLATE "C"
           OR substr(NEW.payload->>'version_key', char_length(NEW.payload->>'action_key')+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
           OR (NEW.payload->>'schema_version') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (NEW.payload->>'definition_artifact_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'evidence_intent_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a method_version_ref RegisterRuleDefinition request requires exactly its typed payload, a live synthetic isolation context and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='RegisterRuleDefinition' AND NEW.payload->>'family_key' IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE') THEN
        -- 065 (HW1, MC04 Q1/Q2 s2): the four typed families, only under the live synthetic isolation marker, with exactly their typed payload
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: TYPED_DEFINITION_SYNTHETIC_ONLY: the % family has no admitted producer outside a live synthetic isolation context (B-2)', NEW.payload->>'family_key' USING ERRCODE='55000';
        END IF;
        IF pol.typed_definition_admission(NEW.payload->>'family_key') IS NOT NULL THEN
            RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: the % family is not admitted (MC04 combined ruling 2026-12-11 s5.2)', NEW.payload->>'family_key' USING ERRCODE='55000';
        END IF;
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object'
           OR NOT (NEW.payload ?& ARRAY['family_key','definition_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'])
           OR NEW.payload - ARRAY['family_key','definition_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'] <> '{}'::jsonb
           OR EXISTS (SELECT 1 FROM jsonb_each(NEW.payload) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
           OR (NEW.payload->>'definition_key') COLLATE "C" !~ '^[A-Za-z0-9_.:-]{1,150}$'
           OR left(NEW.payload->>'version_key', char_length(NEW.payload->>'definition_key')+1) COLLATE "C" <> ((NEW.payload->>'definition_key')||'/') COLLATE "C"
           OR substr(NEW.payload->>'version_key', char_length(NEW.payload->>'definition_key')+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
           OR NEW.payload->>'schema_version' IS DISTINCT FROM pol.definition_family_source(NEW.payload->>'family_key')->>'schema_version'
           OR (NEW.payload->>'definition_artifact_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'evidence_intent_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a typed definition RegisterRuleDefinition request requires exactly its typed payload, a live synthetic isolation context and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='RegisterRuleDefinition' AND NEW.payload->>'family_key' IS NOT DISTINCT FROM 'account_definition_ref' THEN
        -- 067 (B04 S1, MC04 final verification 2026-12-11 s6 S1): the CHART_OF_ACCOUNTS definition family (family key account_definition_ref,
        -- schema b04.chart_of_accounts.r1), only under the live synthetic isolation marker (DEMO), with exactly its typed payload
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: CHART_DEFINITION_SYNTHETIC_ONLY: the CHART_OF_ACCOUNTS family has no admitted producer outside a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8)' USING ERRCODE='55000';
        END IF;
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object'
           OR NOT (NEW.payload ?& ARRAY['family_key','definition_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'])
           OR NEW.payload - ARRAY['family_key','definition_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'] <> '{}'::jsonb
           OR EXISTS (SELECT 1 FROM jsonb_each(NEW.payload) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
           OR (NEW.payload->>'definition_key') COLLATE "C" !~ '^[A-Za-z0-9_.:-]{1,150}$'
           OR left(NEW.payload->>'version_key', char_length(NEW.payload->>'definition_key')+1) COLLATE "C" <> ((NEW.payload->>'definition_key')||'/') COLLATE "C"
           OR substr(NEW.payload->>'version_key', char_length(NEW.payload->>'definition_key')+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
           OR NEW.payload->>'schema_version' IS DISTINCT FROM 'b04.chart_of_accounts.r1'
           OR (NEW.payload->>'definition_artifact_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'evidence_intent_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a chart of accounts RegisterRuleDefinition request requires exactly its typed payload, a live synthetic isolation context and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='RegisterRuleDefinition' THEN
        IF NEW.payload->>'family_key' IS DISTINCT FROM 'APPROVAL' OR (NEW.payload->>'definition_hash') IS NULL
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'RegisterRuleDefinition request requires the APPROVAL family, a definition hash and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='PublishPolicy' THEN
        IF NEW.payload->>'family_key' IS DISTINCT FROM 'APPROVAL'
           OR (NEW.payload->>'definition_hash') IS NULL OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'rule_definition_id') IS NULL OR (NEW.payload->>'rule_definition_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'proof_id') IS NULL OR (NEW.payload->>'proof_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'policy_kind') IS NULL OR (NEW.payload->>'policy_kind') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (NEW.payload->>'effective_from') IS NULL
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'PublishPolicy request requires the APPROVAL family, definition, rule definition, proof, kind, start and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='ConfigureSupportLifecycle' THEN
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object' OR NOT (NEW.payload ?& ARRAY['family_key','suspension_mode'])
           OR NEW.payload - ARRAY['family_key','suspension_mode','prior_setting_id'] <> '{}'::jsonb
           OR NEW.payload->>'family_key' IS DISTINCT FROM 'SUPPORT_LIFECYCLE'
           OR coalesce(NEW.payload->>'suspension_mode','') NOT IN ('REVERSIBLE','TERMINAL')
           OR (NEW.payload ? 'prior_setting_id' AND (jsonb_typeof(NEW.payload->'prior_setting_id') IS DISTINCT FROM 'string'
               OR (NEW.payload->>'prior_setting_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
           OR NOT EXISTS (SELECT 1 FROM iam.scope_registry s WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.scope_id AND s.scope_kind='TENANT')
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'ConfigureSupportLifecycle request requires exactly the SUPPORT_LIFECYCLE family, a mode, the prior setting, the tenant root and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF typed THEN
        -- exactly the typed family: target payload, reason (not blank), evidence (unique uuids), optional source version; NO amount/currency
        IF NOT (NEW.payload ?& ARRAY['family_key','action_key','requested_payload','reason','evidence_ids'])
           OR NEW.payload - ARRAY['family_key','action_key','requested_payload','reason','evidence_ids','source_expected_version'] <> '{}'::jsonb
           OR NEW.payload->>'action_key' IS DISTINCT FROM NEW.action_key
           OR jsonb_typeof(NEW.payload->'requested_payload') IS DISTINCT FROM 'object' OR octet_length((NEW.payload->'requested_payload')::text) > 65536
           OR jsonb_typeof(NEW.payload->'reason') IS DISTINCT FROM 'string' OR char_length(NEW.payload->>'reason') NOT BETWEEN 1 AND 4000
           OR (NEW.payload->>'reason') !~ '[^[:space:]]'
           OR jsonb_typeof(NEW.payload->'evidence_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.payload->'evidence_ids') > 1000
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.payload->'evidence_ids') e
                       WHERE jsonb_typeof(e) IS DISTINCT FROM 'string' OR (e#>>'{}') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           OR (SELECT count(DISTINCT e) FROM jsonb_array_elements(NEW.payload->'evidence_ids') e) <> jsonb_array_length(NEW.payload->'evidence_ids')
           OR (NEW.payload ? 'source_expected_version' AND (jsonb_typeof(NEW.payload->'source_expected_version') IS DISTINCT FROM 'string'
               OR (NEW.payload->>'source_expected_version') COLLATE "C" !~ '^(0|[1-9][0-9]{0,18})$'))
           OR EXISTS (SELECT 1 FROM iam.grantable_action g WHERE g.action_key=NEW.action_key AND g.subject_kind<>'NONMONETARY')
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a typed non-monetary request requires exactly its typed payload (no amount), a reason, unique evidence ids and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NOT native THEN
        IF (NEW.payload->>'amount') IS NULL OR (NEW.payload->>'amount') COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$'
           OR (NEW.payload->>'currency') IS NULL OR (NEW.payload->>'currency') COLLATE "C" !~ '^[A-Za-z0-9._-]{1,16}$'
           OR (NEW.payload->>'effect_digest') IS NULL OR (NEW.payload->>'effect_digest') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'an effect approval request requires the exact amount, currency, effect digest and the requester''s current authority for the action' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

-- K-3 (B04-S1, handover F -> HW1 -> B04-S1): 065 body + the chart family (the native writer, the live marker, the pinned schema)
CREATE OR REPLACE FUNCTION pol.require_native_definition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE d pol.review_decision%ROWTYPE; r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; g pol.genesis_route%ROWTYPE;
        tf boolean := NEW.family_key IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE');
        coa boolean := NEW.family_key = 'account_definition_ref';   -- 067 (B04 S1): the CHART_OF_ACCOUNTS family
BEGIN
    IF NEW.family_key NOT IN ('APPROVAL','method_version_ref') AND NOT tf AND NOT coa THEN
        RAISE EXCEPTION 'qualified native definition writer unavailable for this family' USING ERRCODE='55000';
    END IF;
    IF NEW.family_key='method_version_ref' THEN   -- 053 (FND-B02-20): only the native writer, only under the live synthetic isolation marker (B-2)
        IF current_user<>'c10_definer' THEN
            RAISE EXCEPTION 'method_definition_requires_the_native_writer' USING ERRCODE='42501';
        END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)' USING ERRCODE='55000';
        END IF;
    END IF;
    IF tf THEN   -- 065 (HW1): the same boundary for the four typed families
        IF current_user<>'c10_definer' THEN
            RAISE EXCEPTION 'typed_definition_requires_the_native_writer' USING ERRCODE='42501';
        END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: TYPED_DEFINITION_SYNTHETIC_ONLY: the % family has no admitted producer outside a live synthetic isolation context (B-2)', NEW.family_key USING ERRCODE='55000';
        END IF;
        IF pol.typed_definition_admission(NEW.family_key) IS NOT NULL THEN
            RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: the % family is not admitted (MC04 combined ruling 2026-12-11 s5.2)', NEW.family_key USING ERRCODE='55000';
        END IF;
    END IF;
    IF coa THEN   -- 067 (B04 S1): only the native chart writer, only under the live marker (DEMO), only the pinned schema
        IF current_user<>'c10_definer' THEN
            RAISE EXCEPTION 'chart_definition_requires_the_native_writer' USING ERRCODE='42501';
        END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: CHART_DEFINITION_SYNTHETIC_ONLY: the CHART_OF_ACCOUNTS family has no admitted producer outside a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8)' USING ERRCODE='55000';
        END IF;
    END IF;
    SELECT * INTO d FROM pol.review_decision WHERE tenant_id=NEW.tenant_id AND id=NEW.approval_id;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=d.request_id;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=d.stage_assignment_id;
    IF d.id IS NULL OR r.id IS NULL OR d.decision<>'APPROVE' OR r.action_key<>'RegisterRuleDefinition' OR r.scope_id<>NEW.scope_id
       OR r.payload->>'family_key' IS DISTINCT FROM NEW.family_key OR r.payload->>'definition_hash' IS DISTINCT FROM NEW.definition_hash
       OR r.state<>'APPROVED' OR NOT pol.request_fully_approved(r.tenant_id,r.id)
       OR d.reviewer_id=r.requested_by OR NEW.effective_from<d.reviewed_at
       OR EXISTS (SELECT 1 FROM pol.registered_definition o JOIN pol.review_decision od ON (od.tenant_id,od.id)=(o.tenant_id,o.approval_id)
                  WHERE o.tenant_id=NEW.tenant_id AND od.request_id=d.request_id) THEN
        RAISE EXCEPTION 'definition registration requires an approved, independently reviewed RegisterRuleDefinition request for exactly this definition' USING ERRCODE='23514';
    END IF;
    IF NEW.family_key='method_version_ref' AND (s.genesis_route_id IS NOT NULL
       OR r.payload->>'version_key' IS DISTINCT FROM NEW.version_key OR r.payload->>'schema_version' IS DISTINCT FROM NEW.schema_version
       OR r.payload->>'definition_artifact_id' IS DISTINCT FROM NEW.definition_artifact_id::text
       OR pol.capability_reconciliation(r.payload->>'action_key') IS DISTINCT FROM 'RECONCILED') THEN
        RAISE EXCEPTION 'a method_version_ref definition requires exactly the reviewed version, schema and artifact, an ordinary review route and a reconciled synthetic capability' USING ERRCODE='23514';
    END IF;
    IF tf AND (s.genesis_route_id IS NOT NULL
       OR r.payload->>'version_key' IS DISTINCT FROM NEW.version_key OR r.payload->>'schema_version' IS DISTINCT FROM NEW.schema_version
       OR r.payload->>'definition_artifact_id' IS DISTINCT FROM NEW.definition_artifact_id::text
       OR NEW.schema_version IS DISTINCT FROM pol.definition_family_source(NEW.family_key)->>'schema_version') THEN
        RAISE EXCEPTION 'a typed definition requires exactly the reviewed version, pinned schema and artifact and an ordinary review route' USING ERRCODE='23514';
    END IF;
    IF coa AND (s.genesis_route_id IS NOT NULL
       OR r.payload->>'version_key' IS DISTINCT FROM NEW.version_key OR r.payload->>'schema_version' IS DISTINCT FROM NEW.schema_version
       OR r.payload->>'definition_artifact_id' IS DISTINCT FROM NEW.definition_artifact_id::text OR NEW.schema_version IS DISTINCT FROM 'b04.chart_of_accounts.r1') THEN
        RAISE EXCEPTION 'a chart of accounts definition requires exactly the reviewed version, pinned schema and artifact and an ordinary review route' USING ERRCODE='23514';
    END IF;
    IF s.genesis_route_id IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('genesis-route|'||s.genesis_route_id,0));
        SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=NEW.tenant_id AND id=s.genesis_route_id;
        IF g.id IS NULL OR g.scope_id<>NEW.scope_id OR g.family_key<>NEW.family_key OR g.definition_hash::text<>NEW.definition_hash
           OR pol.genesis_route_state(g.tenant_id,g.id,clock_timestamp())<>'OPEN'
           OR EXISTS (SELECT 1 FROM pol.registered_definition o WHERE o.tenant_id=NEW.tenant_id AND o.scope_id=NEW.scope_id AND o.family_key=NEW.family_key) THEN
            RAISE EXCEPTION 'genesis definition requires an OPEN route for exactly this scope, family and hash and no prior definition' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

-- C/278 for the chart family: request (private producer, called only from the 065 typed overload of api.request_method_definition, so the
-- K-5 RegisterRuleDefinition handler names are unchanged). The definition hash must be the artifact's content hash and the schema
-- b04.chart_of_accounts.r1; the document must be a valid chart of this scope with this key.
CREATE FUNCTION fin._request_chart_definition(p_subject text, p_tenant uuid, p_scope uuid, p_family_key text, p_definition_key text, p_version_key text,
    p_schema_version text, p_definition_artifact_id uuid, p_definition_hash text, p_evidence_intent_id uuid, p_review_until timestamptz, p_idempotency_key text)
RETURNS TABLE (request_id uuid, stage_id uuid, required_reviewers integer, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); pat constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        w record; mk uuid; pl jsonb; h char(64); prior ops.command_receipt; it ops.evidence_intent; ar ops.evidence_artifact; body jsonb; v text;
        dh text; rt record; q integer; o record; at timestamptz; s bigint; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_family_key IS NULL
       OR p_definition_key IS NULL OR p_definition_key COLLATE "C" !~ '^[A-Za-z0-9_.:-]{1,150}$'
       OR p_version_key IS NULL OR p_version_key COLLATE "C" !~ pat
       OR left(p_version_key, char_length(p_definition_key)+1) COLLATE "C" <> (p_definition_key||'/') COLLATE "C"
       OR substr(p_version_key, char_length(p_definition_key)+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
       OR p_schema_version IS DISTINCT FROM 'b04.chart_of_accounts.r1' OR p_definition_artifact_id IS NULL
       OR p_definition_hash IS NULL OR p_definition_hash COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_evidence_intent_id IS NULL
       OR p_review_until IS NULL OR NOT isfinite(p_review_until) OR p_review_until<=clock_timestamp()
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ pat THEN
        RAISE EXCEPTION 'chart_definition_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_family_key <> 'account_definition_ref' THEN RAISE EXCEPTION 'chart_definition_family_only' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: CHART_DEFINITION_SYNTHETIC_ONLY: the CHART_OF_ACCOUNTS family has no admitted producer outside a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8)' USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterRuleDefinition');
    h := api._payload_hash(jsonb_build_object('command','RequestChartDefinition','scope_id',p_scope,'family_key',p_family_key,'definition_key',p_definition_key,
            'version_key',p_version_key,'schema_version',p_schema_version,'definition_artifact_id',p_definition_artifact_id,'definition_hash',p_definition_hash,
            'evidence_intent_id',p_evidence_intent_id,'review_until',api._instant(p_review_until)));
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.chart_definition.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterRuleDefinition',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.result_projection->>'command' IS DISTINCT FROM 'RequestChartDefinition' THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.request_id, x.id, x.required_reviewer_count::integer,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id,a.action_key)=(p_tenant,'pol.action_request',x.request_id,'RegisterRuleDefinition')), true
          FROM pol.approval_stage_assignment x WHERE x.tenant_id=p_tenant AND x.request_id=(prior.result_projection->>'request_id')::uuid ORDER BY x.stage_order LIMIT 1;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.chart_definition:'||p_tenant::text||':'||p_definition_key, 0));
    IF EXISTS (SELECT FROM pol.registered_definition d WHERE (d.tenant_id,d.scope_id,d.family_key,d.version_key)=(p_tenant,p_scope,p_family_key,p_version_key)) THEN
        RAISE EXCEPTION 'chart_definition_version_already_registered' USING ERRCODE='23505'; END IF;
    SELECT * INTO it FROM ops.evidence_intent x WHERE (x.tenant_id,x.id)=(p_tenant,p_evidence_intent_id);
    SELECT * INTO ar FROM ops.evidence_artifact x WHERE (x.tenant_id,x.id)=(p_tenant,p_definition_artifact_id);
    IF it.id IS NULL OR ar.id IS NULL THEN RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    dh := ar.content_hash::text;
    IF dh <> p_definition_hash THEN RAISE EXCEPTION 'chart_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    IF it.scope_id<>p_scope OR it.intent_kind<>'RULE_DEFINITION' OR it.target_key<>p_family_key OR it.version_key IS DISTINCT FROM p_version_key
       OR it.target_digest::text<>dh OR it.expires_at<=clock_timestamp() OR ar.object_bytes IS NULL OR encode(sha256(ar.object_bytes),'hex')<>dh
       OR NOT EXISTS (SELECT FROM ops.artifact_provenance pv JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.provenance_id)=(pv.tenant_id,pv.id)
                       WHERE pv.tenant_id=p_tenant AND pv.artifact_id=ar.id AND pv.subject_ref=it.id AND ts.rule_definition_intent_id=it.id) THEN
        RAISE EXCEPTION 'chart_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    BEGIN body := convert_from(ar.object_bytes, 'UTF8')::jsonb; EXCEPTION WHEN others THEN body := NULL; END;
    v := fin.chart_definition_violation(body);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'chart_definition_invalid: %', v USING ERRCODE='23514'; END IF;
    IF body->>'chart_key' <> p_definition_key THEN RAISE EXCEPTION 'chart_definition_key_mismatch' USING ERRCODE='23514'; END IF;
    IF body->>'scope_id' <> p_scope::text THEN RAISE EXCEPTION 'chart_definition_scope_mismatch' USING ERRCODE='23514'; END IF;
    SELECT * INTO rt FROM pol.review_route(p_tenant, p_scope, dh, clock_timestamp());
    IF NOT FOUND OR rt.policy_version_id IS NULL OR rt.genesis_route_id IS NOT NULL THEN
        RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;   -- a chart is never reviewed on an Owner genesis route
    q := pol.require_quorum(pol.policy_quorum(p_tenant, rt.policy_version_id), NULL);
    IF q < 1 OR q > 20 THEN RAISE EXCEPTION 'review_quorum_not_configured' USING ERRCODE='23514'; END IF;
    pl := jsonb_build_object('family_key',p_family_key,'definition_key',p_definition_key,'version_key',p_version_key,'schema_version','b04.chart_of_accounts.r1',
            'definition_artifact_id',p_definition_artifact_id::text,'definition_hash',dh,'evidence_intent_id',p_evidence_intent_id::text);
    SELECT * INTO o FROM api._open_request(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition', pl, p_review_until, q, rt.policy_version_id, NULL, rt.route_digest);
    at := clock_timestamp();
    res := jsonb_build_object('command','RequestChartDefinition','request_id',o.request_id,'definition_hash',dh);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pol.action_request',o.request_id::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterRuleDefinition',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'0.11-part02-e10-design-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RegisterRuleDefinition', 'pol.action_request', o.request_id, h);
    RETURN QUERY SELECT o.request_id, o.stage_id, q, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- C/278 for the chart family: register (private producer, called only from the 065 typed overload of api.register_method_definition).
-- The requester registers the independently approved request, once;
-- the bytes and the document are re-checked; no back-dating (5 s tolerance), never before the review.
CREATE FUNCTION fin._register_chart_definition(p_subject text, p_tenant uuid, p_scope uuid, p_family_key text, p_approval_id uuid,
    p_effective_from timestamptz, p_effective_to timestamptz, p_idempotency_key text)
RETURNS TABLE (definition_id uuid, state text, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); pat constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        w record; mk uuid; h char(64); prior ops.command_receipt; d pol.review_decision; r pol.action_request; ar ops.evidence_artifact; body jsonb; v text;
        at timestamptz; s bigint; did uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_family_key IS NULL OR p_approval_id IS NULL OR p_effective_from IS NULL OR NOT isfinite(p_effective_from) OR p_effective_to IS NOT NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ pat THEN
        RAISE EXCEPTION 'chart_definition_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_family_key <> 'account_definition_ref' THEN RAISE EXCEPTION 'chart_definition_family_only' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: CHART_DEFINITION_SYNTHETIC_ONLY: the CHART_OF_ACCOUNTS family has no admitted producer outside a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8)' USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterRuleDefinition');
    h := api._payload_hash(jsonb_build_object('command','RegisterChartDefinition','scope_id',p_scope,'family_key',p_family_key,'approval_id',p_approval_id,
            'effective_from',api._instant(p_effective_from)));
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.chart_definition.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterRuleDefinition',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.result_projection->>'command' IS DISTINCT FROM 'RegisterChartDefinition' THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'definition_id')::uuid, 'REGISTERED'::text,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.registered_definition',(prior.result_projection->>'definition_id')::uuid)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO d FROM pol.review_decision x WHERE (x.tenant_id,x.id)=(p_tenant,p_approval_id);
    SELECT * INTO r FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,d.request_id);
    IF d.id IS NULL OR r.id IS NULL OR r.action_key<>'RegisterRuleDefinition' OR r.payload->>'family_key' IS DISTINCT FROM p_family_key
       OR r.scope_id<>p_scope OR d.decision<>'APPROVE' OR r.state<>'APPROVED' THEN
        RAISE EXCEPTION 'review_request_unknown' USING ERRCODE='23514'; END IF;
    IF w.actor_id<>r.requested_by THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.chart_definition:'||p_tenant::text||':'||(r.payload->>'definition_key'), 0));
    IF EXISTS (SELECT FROM pol.registered_definition x JOIN pol.review_decision xd ON (xd.tenant_id,xd.id)=(x.tenant_id,x.approval_id)
                WHERE x.tenant_id=p_tenant AND (x.approval_id=p_approval_id OR xd.request_id=r.id)) THEN
        RAISE EXCEPTION 'approval_already_consumed' USING ERRCODE='23505'; END IF;
    SELECT * INTO ar FROM ops.evidence_artifact x WHERE x.tenant_id=p_tenant AND x.id::text=r.payload->>'definition_artifact_id';
    IF ar.id IS NULL OR ar.object_bytes IS NULL OR encode(sha256(ar.object_bytes),'hex')<>r.payload->>'definition_hash'
       OR NOT EXISTS (SELECT FROM ops.evidence_intent x WHERE x.tenant_id=p_tenant AND x.id::text=r.payload->>'evidence_intent_id' AND x.expires_at>clock_timestamp()) THEN
        RAISE EXCEPTION 'chart_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    BEGIN body := convert_from(ar.object_bytes, 'UTF8')::jsonb; EXCEPTION WHEN others THEN body := NULL; END;
    v := fin.chart_definition_violation(body);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'chart_definition_invalid: %', v USING ERRCODE='23514'; END IF;
    IF p_effective_from < d.reviewed_at OR p_effective_from < clock_timestamp() - interval '5 seconds' THEN
        RAISE EXCEPTION 'chart_definition_effective_window_invalid' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (did,p_tenant,p_family_key,r.payload->>'version_key',p_scope,r.payload->>'schema_version',ar.id,r.payload->>'definition_hash',p_approval_id,p_effective_from,NULL);
    res := jsonb_build_object('command','RegisterChartDefinition','definition_id',did,'request_id',r.id);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pol.registered_definition',did::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterRuleDefinition',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'0.11-part02-e10-design-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RegisterRuleDefinition', 'pol.registered_definition', did, h);
    RETURN QUERY SELECT did, 'REGISTERED'::text, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- C/278 typed overloads of 065 (HW1), K-3 handover HW1 -> B04-S1: the same signatures, owner and grants, the 065 body unchanged, plus one
-- delegation for the chart family at the top (so no further overload of the two handler names exists)
CREATE OR REPLACE FUNCTION api.request_method_definition(p_subject text, p_tenant uuid, p_scope uuid, p_family_key text, p_definition_key text, p_version_key text,
    p_schema_version text, p_definition_artifact_id uuid, p_definition_hash text, p_evidence_intent_id uuid, p_review_until timestamptz, p_idempotency_key text)
RETURNS TABLE (request_id uuid, stage_id uuid, required_reviewers integer, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); pat constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        w record; mk uuid; pl jsonb; h char(64); prior pol.typed_definition_command; ps pol.approval_stage_assignment; src jsonb;
        it ops.evidence_intent; ar ops.evidence_artifact; body jsonb; doc jsonb; v text; rt record; pv pol.policy_version; q integer; o record;
        occ uuid; s bigint; n bigint;
BEGIN
    -- 067 (B04 S1, D-36): the CHART_OF_ACCOUNTS family (account_definition_ref) has its own private producer; every other family runs the
    -- 065 body below unchanged
    IF p_family_key = 'account_definition_ref' THEN
        RETURN QUERY SELECT * FROM fin._request_chart_definition(p_subject, p_tenant, p_scope, p_family_key, p_definition_key, p_version_key,
            p_schema_version, p_definition_artifact_id, p_definition_hash, p_evidence_intent_id, p_review_until, p_idempotency_key);
        RETURN;
    END IF;
    PERFORM set_config('c10.aud_tenant', '', true);   -- R10 (049): the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_family_key IS NULL OR p_family_key COLLATE "C" !~ pat
       OR p_definition_key IS NULL OR p_definition_key COLLATE "C" !~ '^[A-Za-z0-9_.:-]{1,150}$'
       OR p_version_key IS NULL OR p_version_key COLLATE "C" !~ pat
       OR left(p_version_key, char_length(p_definition_key)+1) COLLATE "C" <> (p_definition_key||'/') COLLATE "C"
       OR substr(p_version_key, char_length(p_definition_key)+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
       OR p_schema_version IS NULL OR p_schema_version COLLATE "C" !~ pat OR p_definition_artifact_id IS NULL
       OR p_definition_hash IS NULL OR p_definition_hash COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_evidence_intent_id IS NULL
       OR p_review_until IS NULL OR NOT isfinite(p_review_until) OR p_review_until<=clock_timestamp()
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ pat THEN
        RAISE EXCEPTION 'typed_definition_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pol.require_typed_definition_family(p_family_key);   -- formula_ref and every unlisted family: 55000 before anything else
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: TYPED_DEFINITION_SYNTHETIC_ONLY: the % family has no admitted producer outside a live synthetic isolation context (B-2); re-entry B03-PRE-B04-E2-TR: its non-synthetic admission (B03 admission gate, consumer proof, MC04)', p_family_key USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition');   -- actor first: nothing stored is disclosed without authority
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit RegisterRuleDefinition' USING ERRCODE='55000'; END IF;
    pl := jsonb_build_object('family_key',p_family_key,'definition_key',p_definition_key,'version_key',p_version_key,'schema_version',p_schema_version,
            'definition_artifact_id',p_definition_artifact_id::text,'definition_hash',p_definition_hash,'evidence_intent_id',p_evidence_intent_id::text);
    h := api._payload_hash(jsonb_build_object('command','RequestTypedDefinition','scope_id',p_scope,'payload',pl,'review_until',api._instant(p_review_until)));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition_command:'||p_tenant::text||':RequestTypedDefinition:'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pol.typed_definition_command c WHERE (c.tenant_id,c.command,c.idempotency_key)=(p_tenant,'RequestTypedDefinition',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO ps FROM pol.approval_stage_assignment x WHERE (x.tenant_id,x.request_id)=(p_tenant,prior.request_id) ORDER BY x.stage_order LIMIT 1;
        RETURN QUERY SELECT prior.request_id, ps.id, ps.required_reviewer_count::integer,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.action_request',prior.request_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    src := pol.definition_family_source(p_family_key);
    IF p_schema_version IS DISTINCT FROM src->>'schema_version' THEN RAISE EXCEPTION 'typed_definition_schema_not_selected' USING ERRCODE='23514'; END IF;
    -- lock order (request and register): the UNIT_AND_ALIASES family lock first, then the definition key lock
    IF p_family_key='UNIT_AND_ALIASES' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition_family:'||p_tenant::text||':'||p_family_key, 0)); END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition:'||p_tenant::text||':'||p_family_key||':'||p_definition_key, 0));
    IF EXISTS (SELECT FROM pol.registered_definition d WHERE (d.tenant_id,d.scope_id,d.family_key,d.version_key)=(p_tenant,p_scope,p_family_key,p_version_key)) THEN
        RAISE EXCEPTION 'typed_definition_version_already_registered' USING ERRCODE='23505'; END IF;
    SELECT * INTO it FROM ops.evidence_intent x WHERE (x.tenant_id,x.id)=(p_tenant,p_evidence_intent_id);
    SELECT * INTO ar FROM ops.evidence_artifact x WHERE (x.tenant_id,x.id)=(p_tenant,p_definition_artifact_id);
    IF it.id IS NULL OR ar.id IS NULL THEN RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    IF it.scope_id<>p_scope OR it.intent_kind<>'RULE_DEFINITION' OR it.target_key<>p_family_key OR it.version_key IS DISTINCT FROM p_version_key
       OR it.target_digest::text<>p_definition_hash OR it.expires_at<=clock_timestamp()
       OR ar.content_hash::text<>p_definition_hash OR ar.object_bytes IS NULL OR encode(sha256(ar.object_bytes),'hex')<>p_definition_hash
       OR NOT EXISTS (SELECT FROM ops.artifact_provenance pv JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.provenance_id)=(pv.tenant_id,pv.id)
                       WHERE pv.tenant_id=p_tenant AND pv.artifact_id=ar.id AND pv.subject_ref=it.id AND ts.rule_definition_intent_id=it.id) THEN
        RAISE EXCEPTION 'typed_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    BEGIN body := convert_from(ar.object_bytes, 'UTF8')::jsonb; EXCEPTION WHEN others THEN body := NULL; END;
    IF body IS NULL OR jsonb_typeof(body) <> 'object' THEN RAISE EXCEPTION 'typed_definition_parameters_invalid: not_object' USING ERRCODE='23514'; END IF;
    SELECT * INTO rt FROM pol.review_route(p_tenant, p_scope, p_definition_hash, clock_timestamp());
    IF NOT FOUND OR rt.policy_version_id IS NULL OR rt.genesis_route_id IS NOT NULL THEN
        RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;   -- a typed definition is never reviewed on an Owner genesis route
    SELECT * INTO pv FROM pol.policy_version x WHERE (x.tenant_id,x.id)=(p_tenant,rt.policy_version_id);
    doc := pol.typed_definition_document(p_family_key, body, rt.policy_version_id, pv.definition_hash, NULL, p_definition_artifact_id, p_definition_hash, NULL, NULL);
    v := pol.typed_definition_violation(p_family_key, doc);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'typed_definition_parameters_invalid: %', v USING ERRCODE='23514'; END IF;
    IF pol.typed_definition_key(p_family_key, body) IS DISTINCT FROM p_definition_key THEN RAISE EXCEPTION 'typed_definition_key_mismatch' USING ERRCODE='23514'; END IF;
    IF lower(body->>'scope_id') IS DISTINCT FROM p_scope::text THEN RAISE EXCEPTION 'typed_definition_scope_mismatch' USING ERRCODE='23514'; END IF;
    IF body ? 'variant_id' THEN
        RAISE EXCEPTION 'HELD: VARIANT_BRANCH_HELD: UNIT_ROLE_AND_PACKAGE variant_id (mdm.item_variant has no producer in B03, C032); re-entry C032 closed: CP0021/CP0023 reuse proof or a reviewed AP07 delta' USING ERRCODE='55000'; END IF;
    IF body ? 'supersedes_version_id' THEN
        RAISE EXCEPTION 'HELD: SUPERSESSION_HELD: % supersedes_version_id (prospective supersession of a registered version); re-entry B03-PRE-B04-E2-TR successor: a reviewed supersession rule (UNIT_PUBLISH runtime_acceptance) with its own proof', p_family_key USING ERRCODE='55000'; END IF;
    SELECT count(*) INTO n FROM pol.registered_definition d WHERE (d.tenant_id,d.scope_id,d.family_key)=(p_tenant,p_scope,p_family_key)
       AND left(d.version_key, char_length(p_definition_key)+1) COLLATE "C" = (p_definition_key||'/') COLLATE "C";
    IF p_family_key IN ('UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE') AND ((body->>'expected_subject_version')::bigint <> n
       OR substr(p_version_key, char_length(p_definition_key)+2)::bigint <> n+1) THEN
        RAISE EXCEPTION 'typed_definition_subject_version_stale' USING ERRCODE='23514'; END IF;
    PERFORM pol.require_typed_definition_parents(p_tenant, p_scope, p_family_key, body);
    q := pol.require_quorum(pol.policy_quorum(p_tenant, rt.policy_version_id), NULL);   -- M041: derived from the policy, never stated by the client
    IF q < 1 OR q > 20 THEN RAISE EXCEPTION 'review_quorum_not_configured' USING ERRCODE='23514'; END IF;
    SELECT * INTO o FROM api._open_request(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition', pl, p_review_until, q, rt.policy_version_id, NULL, rt.route_digest);
    SELECT c.occurrence_id INTO occ FROM pol.review_intent_binding b JOIN ops.command_receipt c ON (c.tenant_id,c.id)=(b.tenant_id,b.creation_receipt_id)
     WHERE (b.tenant_id,b.request_id)=(p_tenant,o.request_id);
    INSERT INTO pol.typed_definition_command (id,tenant_id,command,family_key,idempotency_key,payload_hash,actor_id,marker_id,request_id,definition_id,recorded_at)
      VALUES (gen_random_uuid(),p_tenant,'RequestTypedDefinition',p_family_key,p_idempotency_key,h,w.actor_id,mk,o.request_id,NULL,clock_timestamp());
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RegisterRuleDefinition', 'pol.action_request', o.request_id, h);
    RETURN QUERY SELECT o.request_id, o.stage_id, q, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api.register_method_definition(p_subject text, p_tenant uuid, p_scope uuid, p_family_key text, p_approval_id uuid,
    p_effective_from timestamptz, p_effective_to timestamptz, p_idempotency_key text)
RETURNS TABLE (definition_id uuid, state text, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); pat constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        w record; mk uuid; h char(64); prior pol.typed_definition_command; d pol.review_decision; r pol.action_request; sa pol.approval_stage_assignment;
        pv pol.policy_version; ar ops.evidence_artifact; body jsonb; doc jsonb; v text; dk text; rb uuid; did uuid:=gen_random_uuid(); s bigint;
BEGIN
    -- 067 (B04 S1, D-36): the CHART_OF_ACCOUNTS family has its own private producer; every other family runs the 065 body below unchanged
    IF p_family_key = 'account_definition_ref' THEN
        RETURN QUERY SELECT * FROM fin._register_chart_definition(p_subject, p_tenant, p_scope, p_family_key, p_approval_id, p_effective_from,
            p_effective_to, p_idempotency_key);
        RETURN;
    END IF;
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_family_key IS NULL OR p_approval_id IS NULL OR p_effective_from IS NULL OR NOT isfinite(p_effective_from)
       OR (p_effective_to IS NOT NULL AND (NOT isfinite(p_effective_to) OR p_effective_to<=p_effective_from))
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ pat THEN
        RAISE EXCEPTION 'typed_definition_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pol.require_typed_definition_family(p_family_key);
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: TYPED_DEFINITION_SYNTHETIC_ONLY: the % family has no admitted producer outside a live synthetic isolation context (B-2); re-entry B03-PRE-B04-E2-TR: its non-synthetic admission (B03 admission gate, consumer proof, MC04)', p_family_key USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition');
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit RegisterRuleDefinition' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('command','RegisterTypedDefinition','scope_id',p_scope,'family_key',p_family_key,'approval_id',p_approval_id,
            'effective_from',api._instant(p_effective_from),'effective_to',CASE WHEN p_effective_to IS NULL THEN NULL ELSE api._instant(p_effective_to) END));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition_command:'||p_tenant::text||':RegisterTypedDefinition:'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pol.typed_definition_command c WHERE (c.tenant_id,c.command,c.idempotency_key)=(p_tenant,'RegisterTypedDefinition',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.definition_id, 'REGISTERED'::text,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.registered_definition',prior.definition_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO d FROM pol.review_decision x WHERE (x.tenant_id,x.id)=(p_tenant,p_approval_id);
    SELECT * INTO r FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,d.request_id);
    IF d.id IS NULL OR r.id IS NULL OR r.action_key<>'RegisterRuleDefinition' OR r.payload->>'family_key' IS DISTINCT FROM p_family_key
       OR r.scope_id<>p_scope OR d.decision<>'APPROVE' OR r.state<>'APPROVED' THEN
        RAISE EXCEPTION 'review_request_unknown' USING ERRCODE='23514'; END IF;
    IF w.actor_id<>r.requested_by THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    dk := r.payload->>'definition_key';
    -- AMBIGUOUS_UNIT_ALIAS spans units (definition keys): a per (tenant, family) lock serialises the cross-unit alias check below, so of two
    -- concurrent registrations of different units sharing one alias key the second sees the first (READ COMMITTED, the check runs after the
    -- lock). Lock order as in the request: the family lock first, then the definition key lock.
    IF p_family_key='UNIT_AND_ALIASES' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition_family:'||p_tenant::text||':'||p_family_key, 0)); END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition:'||p_tenant::text||':'||p_family_key||':'||dk, 0));
    IF EXISTS (SELECT FROM pol.registered_definition x JOIN pol.review_decision xd ON (xd.tenant_id,xd.id)=(x.tenant_id,x.approval_id)
                WHERE x.tenant_id=p_tenant AND (x.approval_id=p_approval_id OR xd.request_id=r.id)) THEN
        RAISE EXCEPTION 'approval_already_consumed' USING ERRCODE='23505'; END IF;
    SELECT * INTO ar FROM ops.evidence_artifact x WHERE x.tenant_id=p_tenant AND x.id::text=r.payload->>'definition_artifact_id';
    IF ar.id IS NULL OR ar.object_bytes IS NULL OR encode(sha256(ar.object_bytes),'hex')<>r.payload->>'definition_hash'
       OR NOT EXISTS (SELECT FROM ops.evidence_intent x WHERE x.tenant_id=p_tenant AND x.id::text=r.payload->>'evidence_intent_id' AND x.expires_at>clock_timestamp()) THEN
        RAISE EXCEPTION 'typed_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    body := convert_from(ar.object_bytes, 'UTF8')::jsonb;
    IF p_effective_from<d.reviewed_at OR p_effective_from<clock_timestamp()
       OR (p_family_key IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD')
           AND (p_effective_from<>(body->>'valid_from')::timestamptz OR p_effective_to IS DISTINCT FROM (body->>'valid_to')::timestamptz)) THEN
        RAISE EXCEPTION 'typed_definition_effective_window_invalid' USING ERRCODE='23514'; END IF;
    -- the full request with every chain-bound field now known: the policy of the review stage, the review binding, the interval
    SELECT * INTO sa FROM pol.approval_stage_assignment x WHERE (x.tenant_id,x.id)=(p_tenant,d.stage_assignment_id);
    SELECT * INTO pv FROM pol.policy_version x WHERE (x.tenant_id,x.id)=(p_tenant,sa.policy_version_id);
    SELECT b.id INTO rb FROM pol.review_intent_binding b WHERE (b.tenant_id,b.request_id)=(p_tenant,r.id);
    doc := pol.typed_definition_document(p_family_key, body, sa.policy_version_id, pv.definition_hash, rb, ar.id, ar.content_hash::text, p_effective_from, p_effective_to);
    v := pol.typed_definition_violation(p_family_key, doc);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'typed_definition_parameters_invalid: %', v USING ERRCODE='23514'; END IF;
    PERFORM pol.require_typed_definition_parents(p_tenant, p_scope, p_family_key, body);
    IF EXISTS (SELECT FROM pol.registered_definition x WHERE (x.tenant_id,x.scope_id,x.family_key)=(p_tenant,p_scope,p_family_key)
                 AND left(x.version_key, char_length(dk)+1) COLLATE "C" = (dk||'/') COLLATE "C"
                 AND tstzrange(x.effective_from, x.effective_to, '[)') && tstzrange(p_effective_from, p_effective_to, '[)')) THEN
        RAISE EXCEPTION 'typed_definition_overlaps_an_applicable_version' USING ERRCODE='23514'; END IF;
    -- AMBIGUOUS_UNIT_ALIAS (UNIT_PUBLISH issue code): one (namespace, normalized key) per applicable unit in the scope
    IF p_family_key='UNIT_AND_ALIASES' AND EXISTS (
        SELECT FROM pol.registered_definition x JOIN ops.evidence_artifact a ON (a.tenant_id,a.id)=(x.tenant_id,x.definition_artifact_id),
               jsonb_array_elements(convert_from(a.object_bytes,'UTF8')::jsonb->'aliases') oa, jsonb_array_elements(body->'aliases') na
         WHERE (x.tenant_id,x.scope_id,x.family_key)=(p_tenant,p_scope,'UNIT_AND_ALIASES')
           AND left(x.version_key, char_length(dk)+1) COLLATE "C" <> (dk||'/') COLLATE "C"
           AND tstzrange(x.effective_from, x.effective_to, '[)') && tstzrange(p_effective_from, p_effective_to, '[)')
           AND (oa->>'namespace', oa->>'normalized_key') = (na->>'namespace', na->>'normalized_key')) THEN
        RAISE EXCEPTION 'typed_definition_alias_ambiguous' USING ERRCODE='23514'; END IF;
    INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (did,p_tenant,p_family_key,r.payload->>'version_key',p_scope,r.payload->>'schema_version',ar.id,r.payload->>'definition_hash',p_approval_id,p_effective_from,p_effective_to);
    INSERT INTO pol.typed_definition_command (id,tenant_id,command,family_key,idempotency_key,payload_hash,actor_id,marker_id,request_id,definition_id,recorded_at)
      VALUES (gen_random_uuid(),p_tenant,'RegisterTypedDefinition',p_family_key,p_idempotency_key,h,w.actor_id,mk,r.id,did,clock_timestamp());
    s := api._append_audit(p_tenant, p_scope, w.actor_id, NULL, 'RegisterRuleDefinition', 'pol.registered_definition', did, h);
    RETURN QUERY SELECT did, 'REGISTERED'::text, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- DefineFiscalPeriod (versioned support action b04.s1.define_fiscal_period.r1; no R02 command writes fin.fiscal_period, b04/design/Q1_FIN_GENESIS.md).
-- Request: entity_id, starts_on, ends_on (finite ISO dates, inclusive), review_id (the final APPROVE of a typed DefineFiscalPeriod request whose
-- requested_payload is exactly the request without review_id). No calendar, year start or period length is assumed.
CREATE FUNCTION api.define_fiscal_period(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (fiscal_period_id uuid, state text, request_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        q jsonb := p_request; ok boolean; sd date; ed date; mk uuid; eff jsonb; dg char(64); h char(64); d pol.review_decision; r pol.action_request;
        w record; prior ops.command_receipt; es text; a record; s bigint; at timestamptz; pid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND q ?& ARRAY['entity_id','starts_on','ends_on','review_id'] AND q - ARRAY['entity_id','starts_on','ends_on','review_id'] = '{}'::jsonb
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE jsonb_typeof(e.value) <> 'string')
          AND (q->>'entity_id') COLLATE "C" ~ uu AND (q->>'review_id') COLLATE "C" ~ uu
          AND (q->>'starts_on') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND (q->>'ends_on') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
    IF ok THEN
        BEGIN sd := (q->>'starts_on')::date; ed := (q->>'ends_on')::date;
              ok := to_char(sd,'YYYY-MM-DD') = q->>'starts_on' AND to_char(ed,'YYYY-MM-DD') = q->>'ends_on' AND sd <= ed;
        EXCEPTION WHEN others THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'define_fiscal_period_request_invalid' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: FISCAL_PERIOD_SYNTHETIC_ONLY: DefineFiscalPeriod writes fin.fiscal_period only under a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8 DEMO-ENV-r1); a real fiscal calendar is Operational Activation (R1, R7)'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    eff := q - 'review_id';
    dg := api._payload_hash(eff);
    h := api._payload_hash(jsonb_build_object('action','DefineFiscalPeriod','tenant_id',p_tenant,'request',q));
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id=p_tenant AND x.id=(q->>'review_id')::uuid;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=d.request_id;
    IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;   -- unknown = not adoptable by this caller
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, r.scope_id, 'DefineFiscalPeriod');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('DefineFiscalPeriod');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.fiscal_period.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'DefineFiscalPeriod',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.request_ref IS DISTINCT FROM r.id OR prior.result_projection->>'request_hash' IS DISTINCT FROM h THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'fiscal_period_id')::uuid, 'OPEN'::text, r.id, prior.id,
            (SELECT x.seq FROM aud.audit_record x WHERE (x.tenant_id,x.subject_table,x.subject_id,x.action_key)=(p_tenant,'fin.fiscal_period',(prior.result_projection->>'fiscal_period_id')::uuid,'DefineFiscalPeriod')), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
    -- An adopted approval is spent: refuse it before any domain check, so a reuse reads as a reuse (not as a later overlap or revision).
    IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    SELECT e.state INTO es FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = (q->>'entity_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'fiscal_period_entity_unknown' USING ERRCODE='23503'; END IF;
    IF es <> 'ACTIVE' THEN RAISE EXCEPTION 'HELD: legal entity not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.fiscal_period:'||p_tenant::text||':'||(q->>'entity_id'), 0));
    IF EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = (q->>'entity_id')::uuid
               AND daterange(f.starts_on, f.ends_on, '[]') && daterange(sd, ed, '[]')) THEN
        RAISE EXCEPTION 'fiscal_period_overlap' USING ERRCODE='23P01'; END IF;
    -- the adoption: the requester only, the exact approved payload, once (receipt COMMITTED, consumption, request ADOPTED, audit)
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, r.id, 'DefineFiscalPeriod', r.version, r.payload_hash::text, dg, ARRAY[pid],
        jsonb_build_object('fiscal_period_id',pid,'request_hash',h,'effect_digest',dg), p_idempotency_key);
    at := clock_timestamp();
    INSERT INTO fin.fiscal_period (id,tenant_id,version,created_at,updated_at,entity_id,starts_on,ends_on,state,synthetic_marker_id)
      VALUES (pid,p_tenant,1,at,at,(q->>'entity_id')::uuid,sd,ed,'OPEN',mk);
    s := api._append_audit(p_tenant, r.scope_id, w.actor_id, NULL, 'DefineFiscalPeriod', 'fin.fiscal_period', pid, h);
    RETURN QUERY SELECT pid, 'OPEN'::text, r.id, a.target_receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE FUNCTION api.publish_chart_of_accounts(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (account_plan_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        q jsonb := p_request; ok boolean; ef date; rev bigint; mk uuid; eff jsonb; dg char(64); h char(64); d pol.review_decision; r pol.action_request;
        w record; prior ops.command_receipt; es text; rd pol.registered_definition; ar ops.evidence_artifact; body jsonb; v text; acc jsonb; ex fin.account;
        news jsonb := '[]'::jsonb; refs uuid[]; a record; s bigint; at timestamptz; plan uuid := gen_random_uuid(); nid uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND q ?& ARRAY['entity_id','revision','account_definition_ref','effective_from','review_id']
          AND q - ARRAY['entity_id','revision','account_definition_ref','effective_from','review_id'] = '{}'::jsonb
          AND jsonb_typeof(q->'entity_id') = 'string' AND (q->>'entity_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'account_definition_ref') = 'string' AND (q->>'account_definition_ref') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'review_id') = 'string' AND (q->>'review_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'revision') = 'number' AND (q->>'revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,8})$'
          AND jsonb_typeof(q->'effective_from') = 'string' AND (q->>'effective_from') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
    IF ok THEN
        BEGIN ef := (q->>'effective_from')::date; ok := to_char(ef,'YYYY-MM-DD') = q->>'effective_from'; rev := (q->>'revision')::bigint;
        EXCEPTION WHEN others THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'publish_chart_of_accounts_request_invalid' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: CHART_OF_ACCOUNTS_SYNTHETIC_ONLY: PublishChartOfAccounts writes fin.account only under a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8 DEMO-ENV-r1); real accounts and a qualified accountant are Operational Activation (R1, R5)'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    eff := q - 'review_id';
    dg := api._payload_hash(eff);
    h := api._payload_hash(jsonb_build_object('action','PublishChartOfAccounts','tenant_id',p_tenant,'request',q));
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id=p_tenant AND x.id=(q->>'review_id')::uuid;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=d.request_id;
    IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, r.scope_id, 'PublishChartOfAccounts');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('PublishChartOfAccounts');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_plan.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'PublishChartOfAccounts',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.request_ref IS DISTINCT FROM r.id OR prior.result_projection->>'request_hash' IS DISTINCT FROM h THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'account_plan_id')::uuid, prior.id,
            (SELECT x.seq FROM aud.audit_record x WHERE (x.tenant_id,x.subject_table,x.subject_id,x.action_key)=(p_tenant,'fin.account_plan',(prior.result_projection->>'account_plan_id')::uuid,'PublishChartOfAccounts')), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
    -- An adopted approval is spent: refuse it before any domain check, so a reuse reads as a reuse (not as a later overlap or revision).
    IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    SELECT e.state INTO es FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = (q->>'entity_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'account_plan_entity_unknown' USING ERRCODE='23503'; END IF;
    IF es <> 'ACTIVE' THEN RAISE EXCEPTION 'HELD: legal entity not ACTIVE' USING ERRCODE='55000'; END IF;
    -- the definition: a registered chart of the request's scope, current now, with unaltered bytes and a valid document
    SELECT * INTO rd FROM pol.registered_definition x WHERE x.tenant_id=p_tenant AND x.id=(q->>'account_definition_ref')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'account_definition_unknown' USING ERRCODE='23503'; END IF;
    IF rd.family_key <> 'account_definition_ref' OR rd.schema_version <> 'b04.chart_of_accounts.r1' THEN
        RAISE EXCEPTION 'account_definition_not_a_chart' USING ERRCODE='23514'; END IF;
    IF rd.scope_id <> r.scope_id THEN RAISE EXCEPTION 'account_definition_scope_mismatch' USING ERRCODE='23514'; END IF;
    IF rd.effective_from > clock_timestamp() OR (rd.effective_to IS NOT NULL AND rd.effective_to <= clock_timestamp()) THEN
        RAISE EXCEPTION 'account_definition_not_current' USING ERRCODE='23514'; END IF;
    SELECT * INTO ar FROM ops.evidence_artifact x WHERE x.tenant_id=p_tenant AND x.id=rd.definition_artifact_id;
    IF ar.object_bytes IS NULL OR encode(sha256(ar.object_bytes),'hex') <> rd.definition_hash THEN
        RAISE EXCEPTION 'account_definition_bytes_altered' USING ERRCODE='23514'; END IF;
    BEGIN body := convert_from(ar.object_bytes, 'UTF8')::jsonb; EXCEPTION WHEN others THEN body := NULL; END;
    v := fin.chart_definition_violation(body);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'account_definition_invalid: %', v USING ERRCODE='23514'; END IF;
    -- one publisher per entity at a time: the revision and the existing accounts are read under this lock
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_plan:'||p_tenant::text||':'||(q->>'entity_id'), 0));
    IF rev <> (SELECT count(*) FROM fin.account_plan x WHERE x.tenant_id=p_tenant AND x.entity_id=(q->>'entity_id')::uuid) THEN
        RAISE EXCEPTION 'chart_revision_not_next' USING ERRCODE='23514'; END IF;
    FOR acc IN SELECT y FROM jsonb_array_elements(body->'accounts') y LOOP
        SELECT * INTO ex FROM fin.account x WHERE x.tenant_id=p_tenant AND x.entity_id=(q->>'entity_id')::uuid AND x.account_code=acc->>'account_code';
        IF FOUND THEN
            IF ex.account_kind <> acc->>'account_kind' OR ex.currency IS DISTINCT FROM acc->>'currency' THEN
                RAISE EXCEPTION 'chart_revision_changes_account: %', acc->>'account_code' USING ERRCODE='23514'; END IF;
        ELSE
            news := news || jsonb_build_array(acc || jsonb_build_object('id', gen_random_uuid()));
        END IF;
    END LOOP;
    SELECT array_agg(x) INTO refs FROM (SELECT plan AS x UNION ALL SELECT (y->>'id')::uuid FROM jsonb_array_elements(news) y) z;
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, r.id, 'PublishChartOfAccounts', r.version, r.payload_hash::text, dg, refs,
        jsonb_build_object('account_plan_id',plan,'request_hash',h,'effect_digest',dg,'accounts_created',jsonb_array_length(news)), p_idempotency_key);
    at := clock_timestamp();
    INSERT INTO fin.account_plan (id,tenant_id,occurrence_id,version,created_at,state,entity_id,revision,account_definition_ref,effective_from,review_id)
      VALUES (plan,p_tenant,NULL,1,at,'PUBLISHED',(q->>'entity_id')::uuid,rev,rd.id,ef,d.id);
    FOR acc IN SELECT y FROM jsonb_array_elements(news) y LOOP
        INSERT INTO fin.account (id,tenant_id,version,created_at,updated_at,entity_id,account_code,account_kind,currency,state,synthetic_marker_id)
          VALUES ((acc->>'id')::uuid,p_tenant,1,at,at,(q->>'entity_id')::uuid,acc->>'account_code',acc->>'account_kind',acc->>'currency','ACTIVE',mk);
    END LOOP;
    s := api._append_audit(p_tenant, r.scope_id, w.actor_id, NULL, 'PublishChartOfAccounts', 'fin.account_plan', plan, h);
    RETURN QUERY SELECT plan, a.target_receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 11. registry (K-1: PostJournal, ReverseJournal, PublishFXRate HELD; DefineFiscalPeriod and
-- PublishChartOfAccounts SUPPORTED with K-5 MANDATORY rows, section 13)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('PostJournal','MONETARY','post_journal','067','HELD',false),
    ('ReverseJournal','MONETARY','reverse_journal','067','HELD',false),
    ('PublishChartOfAccounts','NONMONETARY','publish_chart_of_accounts','067','SUPPORTED',false),
    ('DefineFiscalPeriod','NONMONETARY','define_fiscal_period','067','SUPPORTED',false),
    ('PublishFXRate','NONMONETARY','publish_fx_rate','067','HELD',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('DefineFiscalPeriod','MANDATORY','{define_fiscal_period}','067','B04 S1 native fiscal period: an adopted typed NONMONETARY request (052), DEMO (live synthetic marker) only'),
    ('PublishChartOfAccounts','MANDATORY','{publish_chart_of_accounts}','067','B04 S1 native chart publication: an adopted typed NONMONETARY request over a registered CHART_OF_ACCOUNTS definition, DEMO only');

-- ---------------------------------------------------------------- 12. ownership and privileges
-- trigger functions run through their triggers and need no EXECUTE grant (as 058-064); the private publishers are definer-owned with no
-- other grantee; the four public stubs are definer-owned and executable by the app role only
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='fin' AND p.proname IN ('check_b04_journal_insert','check_b04_journal_line_insert','check_b04_journal_balanced',
                                                       'guard_b04_fiscal_period_insert','guard_b04_account_insert','guard_b04_account_plan_insert',
                                                       'chart_definition_violation'))
                OR (n.nspname='api' AND p.proname IN ('_publish_synthetic_fiscal_period','_publish_synthetic_account','post_journal','reverse_journal',
                                                       'publish_chart_of_accounts','publish_fx_rate','define_fiscal_period')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
            IF r.proname IN ('post_journal','reverse_journal','publish_chart_of_accounts','publish_fx_rate','define_fiscal_period') THEN
                EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
        END IF;
    END LOOP;
END $$;
-- the chart document check and the two private chart producers run only inside the definer writers (SECURITY INVOKER, no client EXECUTE)
GRANT EXECUTE ON FUNCTION fin.chart_definition_violation(jsonb) TO c10_definer;
REVOKE ALL ON FUNCTION fin._request_chart_definition(text,uuid,uuid,text,text,text,text,uuid,text,uuid,timestamptz,text),
    fin._register_chart_definition(text,uuid,uuid,text,uuid,timestamptz,timestamptz,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fin._request_chart_definition(text,uuid,uuid,text,text,text,text,uuid,text,uuid,timestamptz,text),
    fin._register_chart_definition(text,uuid,uuid,text,uuid,timestamptz,timestamptz,text) TO c10_definer;
