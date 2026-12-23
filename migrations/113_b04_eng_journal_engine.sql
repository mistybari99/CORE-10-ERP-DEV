-- 113 (card #169, E1, lane L1; RESERVE 113 #169 on issue #113): the shared native journal engine api._post_native_journal.
-- Sources: Center H-20.2 (the shared journal engine is referenced, never defined; issue #102 G3), H-21.2(a) (every journal line carries
-- business and site, the C037 dimension that replaces the NULL-only dimension_ref), H-21.4 E1, H-21.5 (engine integrity suite),
-- H-21.10 (Owner E-121: the mb lane builds E1 next), 084 Q-2 (two typed posting routes; SUBLEDGER = this private engine).
--
-- What 113 opens, and only that:
--   * fin.journal and fin.journal_line lose their physical CHECK (false) holds for the SUBLEDGER route only. The MANUAL route (public
--     PostJournal bound to an approved pol.action_request) stays HELD by journal_manual_route_held; api.post_journal / reverse_journal stay
--     their HELD stubs. A journal is synthetic-only: it carries the LIVE synthetic marker (NOT NULL + FK + insert policy), so no synthetic
--     posting can be promoted into a real environment (the 061 / 084 precedent).
--   * fin.journal_line gets business_id and site_id NOT NULL, the site bound to its business by the composite FK to
--     org.site(tenant_id, business_id, id); the business must be linked to the journal's legal entity at posted_at (org.business_entity).
--     dimension_ref stays NULL-only and unused (kept so 084's shape and its suite stay true; business and site are the dimension now).
--   * One writer per effect: the only producer is the private SECURITY DEFINER api._post_native_journal, run as c10_definer, which sets a
--     transaction-local engine flag; a direct INSERT (any role, the owner included) without that flag is refused 55000.
--   * Idempotent replay: (tenant, entity, occurrence, effect kind, effect slot) is unique (084 G5); a replay with the same canonical basis
--     digest returns the same journal and writes nothing; a changed basis for the same slot is refused 23505. Amounts and rates are canonical
--     (trim_scale: 100.5 and 100.50 are one basis).
--   * Exact conversion: each line's base side must equal round(transaction_amount * fx_rate, 8) exactly; otherwise 23514.
--   * Reversal by link only: a reversal names the original journal and gets its lines from the engine (every line mirrored, the same
--     account, business, site, currency, amount and rate); one reversal per journal (084), never a free-form reversal.
--   * Closed period, period of another entity, inactive account, unbalanced or one-line journals stay refused by 084's triggers.
-- Not opened here: no public command, no K-1 / K-5 row (the engine is private; each subledger writer that calls it carries its own command,
-- authority check and audit row in the same transaction), no effect kind in ops.committed_effect_slot (FIN_JOURNAL opens with the first
-- subledger writer, E2 / E3, and its K-3 handover, 084 D-04).

DO $$ BEGIN
    IF to_regclass('fin.journal') IS NULL OR to_regclass('fin.journal_line') IS NULL OR to_regclass('org.site') IS NULL
       OR to_regclass('org.business_entity') IS NULL OR to_regprocedure('sas.live_synthetic_marker()') IS NULL
       OR to_regprocedure('pol.require_read_committed()') IS NULL OR to_regprocedure('aud.rls_tenant()') IS NULL THEN
        RAISE EXCEPTION '113 requires 001-112 (084 FIN ledger core, 038 sites, 012 business scope, 044 marker)' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM fin.journal) OR EXISTS (SELECT FROM fin.journal_line) THEN
        RAISE EXCEPTION '113 expects an empty journal (084 held it physically)' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. journal: SUBLEDGER only, synthetic marker bound
ALTER TABLE fin.journal DROP CONSTRAINT journal_unadmitted;
ALTER TABLE fin.journal ADD CONSTRAINT journal_manual_route_held CHECK (posting_route = 'SUBLEDGER');
ALTER TABLE fin.journal ADD COLUMN synthetic_marker_id uuid NOT NULL
    REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT;
CREATE INDEX journal_marker ON fin.journal(synthetic_marker_id);

-- ---------------------------------------------------------------- 2. journal_line: business and site on every line
ALTER TABLE fin.journal_line DROP CONSTRAINT journal_line_unadmitted;
ALTER TABLE fin.journal_line ADD COLUMN business_id uuid NOT NULL;
ALTER TABLE fin.journal_line ADD COLUMN site_id uuid NOT NULL;
ALTER TABLE fin.journal_line ADD CONSTRAINT journal_line_business_fk
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT;
ALTER TABLE fin.journal_line ADD CONSTRAINT journal_line_site_of_business_fk
    FOREIGN KEY (tenant_id, business_id, site_id) REFERENCES org.site(tenant_id, business_id, id) ON DELETE RESTRICT;
ALTER TABLE fin.journal_line ADD CONSTRAINT journal_line_exact_conversion
    CHECK (greatest(debit_base, credit_base) = round(transaction_amount * fx_rate, 8));
CREATE INDEX journal_line_business ON fin.journal_line(tenant_id, business_id);
CREATE INDEX journal_line_site ON fin.journal_line(tenant_id, business_id, site_id);

-- ---------------------------------------------------------------- 3. one writer: the engine flag, business of the journal's entity
CREATE FUNCTION fin.guard_e1_native_journal_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' OR coalesce(current_setting('c10.e1_native_journal', true), '') <> '1' THEN
        RAISE EXCEPTION 'HELD: JOURNAL_ENGINE_ONLY: fin.% is written only by the private native engine api._post_native_journal', TG_TABLE_NAME
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
-- named a_* so that it fires first among the BEFORE INSERT triggers (they fire in name order): a non-engine writer is refused before 084's checks
CREATE TRIGGER a_guard_e1_journal_engine BEFORE INSERT ON fin.journal FOR EACH ROW EXECUTE FUNCTION fin.guard_e1_native_journal_insert();
CREATE TRIGGER a_guard_e1_journal_line_engine BEFORE INSERT ON fin.journal_line FOR EACH ROW EXECUTE FUNCTION fin.guard_e1_native_journal_insert();

CREATE FUNCTION fin.check_e1_journal_line_dimension() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE j record;
BEGIN
    SELECT x.entity_id, x.posted_at INTO j FROM fin.journal x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.journal_id;
    IF FOUND AND NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id = NEW.tenant_id AND be.business_id = NEW.business_id
                             AND be.entity_id = j.entity_id AND be.association_period @> j.posted_at) THEN
        RAISE EXCEPTION 'journal_line_business_not_in_journal_entity' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_e1_journal_line_dimension BEFORE INSERT ON fin.journal_line FOR EACH ROW EXECUTE FUNCTION fin.check_e1_journal_line_dimension();

-- ---------------------------------------------------------------- 4. privileges and policies: the definer only, tenant + live marker
-- Synthetic never promoted (H-20.3, the 061 / 084 fiscal_period and account precedent): 084's tenant-only read policies are replaced so that
-- the definer sees a journal, and a line through its journal, only under the LIVE marker the journal carries; a copied or restored database
-- (dead marker) shows none of them to any definer read.
GRANT INSERT ON fin.journal, fin.journal_line TO c10_definer;
DROP POLICY c10_definer_select ON fin.journal;
DROP POLICY c10_definer_select ON fin.journal_line;
CREATE POLICY c10_definer_select ON fin.journal FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_insert ON fin.journal FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_select ON fin.journal_line FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id = journal_line.tenant_id AND j.id = journal_line.journal_id));
CREATE POLICY c10_definer_insert ON fin.journal_line FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id = journal_line.tenant_id AND j.id = journal_line.journal_id));

-- ---------------------------------------------------------------- 5. the engine
-- p_lines: a JSON array of at least two objects {account_id, business_id, site_id, side ('DEBIT'|'CREDIT'), transaction_amount, currency,
-- fx_rate}; amounts as JSON strings or numbers. For a reversal p_lines is NULL and p_original_journal names the journal to reverse.
CREATE FUNCTION api._post_native_journal(p_tenant uuid, p_entity uuid, p_occurrence uuid, p_effect_kind text, p_effect_slot text,
                                         p_policy_version uuid, p_posted_at timestamptz, p_lines jsonb, p_original_journal uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.e1_native_journal', true);
        mk uuid; jid uuid := gen_random_uuid(); pid uuid; at timestamptz; lines jsonb; l jsonb; n int := 0; digest text; old record;
        amt numeric; fx numeric; base numeric;
BEGIN
    IF p_tenant IS NULL OR p_entity IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_posted_at IS NULL OR NOT isfinite(p_posted_at)
       OR p_effect_kind IS NULL OR p_effect_kind COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_effect_slot IS NULL OR p_effect_slot COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR (p_original_journal IS NULL) = (p_lines IS NULL) THEN
        RAISE EXCEPTION 'journal_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: JOURNAL_NOT_ADMITTED: the native journal engine posts only inside a live synthetic isolation context (H-21.2, 084 Q-1(a))'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.journal:'||p_tenant::text||':'||p_entity::text||':'||p_occurrence::text||':'
                                                   ||p_effect_kind||':'||p_effect_slot, 0));

    -- the lines: given, or mirrored from the original for a reversal (reversal by link only)
    IF p_original_journal IS NOT NULL THEN
        SELECT o.entity_id INTO old FROM fin.journal o WHERE o.tenant_id = p_tenant AND o.id = p_original_journal;
        IF NOT FOUND THEN RAISE EXCEPTION 'journal_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        SELECT jsonb_agg(jsonb_build_object('account_id', x.account_id, 'business_id', x.business_id, 'site_id', x.site_id,
                         'side', CASE WHEN x.debit_base > 0 THEN 'CREDIT' ELSE 'DEBIT' END, 'transaction_amount', trim_scale(x.transaction_amount)::text,
                         'currency', x.currency, 'fx_rate', trim_scale(x.fx_rate)::text) ORDER BY x.line_no)
          INTO lines FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = p_original_journal;
    ELSE
        IF jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) < 2 THEN
            RAISE EXCEPTION 'journal_needs_two_lines' USING ERRCODE='23514'; END IF;
        lines := '[]'::jsonb;
        FOR l IN SELECT e FROM jsonb_array_elements(p_lines) e LOOP
            IF jsonb_typeof(l) <> 'object' OR l->>'side' IS NULL OR l->>'side' NOT IN ('DEBIT','CREDIT')
               OR coalesce(l->>'account_id', '') COLLATE "C" !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$' OR coalesce(l->>'business_id', '') COLLATE "C" !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
               OR coalesce(l->>'site_id', '') COLLATE "C" !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
               OR l->>'currency' IS NULL OR (l->>'currency') COLLATE "C" !~ '^[A-Z]{3}$'
               OR l->>'transaction_amount' IS NULL OR l->>'fx_rate' IS NULL
               OR (l->>'transaction_amount') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$' OR (l->>'fx_rate') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$' THEN
                RAISE EXCEPTION 'journal_line_invalid' USING ERRCODE='23514'; END IF;
            lines := lines || jsonb_build_array(jsonb_build_object('account_id', (l->>'account_id')::uuid, 'business_id', (l->>'business_id')::uuid,
                     'site_id', (l->>'site_id')::uuid, 'side', l->>'side', 'transaction_amount', trim_scale((l->>'transaction_amount')::numeric)::text,
                     'currency', l->>'currency', 'fx_rate', trim_scale((l->>'fx_rate')::numeric)::text));
        END LOOP;
    END IF;
    digest := encode(sha256(convert_to(jsonb_build_object('entity_id', p_entity, 'occurrence_id', p_occurrence, 'effect_kind', p_effect_kind,
                     'effect_slot', p_effect_slot, 'policy_version_id', p_policy_version,
                     'posted_at', to_char(p_posted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                     'original_journal_id', p_original_journal, 'lines', lines)::text, 'UTF8')), 'hex');

    -- idempotent replay on the effect slot
    SELECT j.id, j.posted_at, j.posting_basis_digest INTO old FROM fin.journal j
     WHERE j.tenant_id = p_tenant AND j.entity_id = p_entity AND j.occurrence_id = p_occurrence AND j.effect_kind = p_effect_kind
       AND j.effect_slot = p_effect_slot;
    IF FOUND THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        -- The formatted UTC year in the basis does not encode the era. Compare the instant too.
        IF old.posted_at = p_posted_at AND old.posting_basis_digest = digest THEN RETURN old.id; END IF;
        RAISE EXCEPTION 'journal_effect_slot_conflict' USING ERRCODE='23505';
    END IF;

    SELECT f.id INTO pid FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = p_entity
       AND (p_posted_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on;
    IF NOT FOUND THEN RAISE EXCEPTION 'journal_no_period_for_posted_at' USING ERRCODE='23514'; END IF;

    PERFORM set_config('c10.e1_native_journal', '1', true);
    at := clock_timestamp();
    INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,
                             original_journal_id,posted_at,posting_basis_digest,posting_route,posting_basis_request_id,review_id,synthetic_marker_id)
      VALUES (jid,p_tenant,1,at,at,p_entity,pid,p_occurrence,p_effect_kind,p_effect_slot,p_policy_version,
              p_original_journal,p_posted_at,digest,'SUBLEDGER',NULL,NULL,mk);
    FOR l IN SELECT e FROM jsonb_array_elements(lines) e LOOP
        n := n + 1;
        amt := (l->>'transaction_amount')::numeric; fx := (l->>'fx_rate')::numeric; base := round(amt * fx, 8);
        INSERT INTO fin.journal_line (id,tenant_id,version,created_at,updated_at,journal_id,line_no,account_id,debit_base,credit_base,
                                      transaction_amount,currency,fx_rate,dimension_ref,business_id,site_id)
          VALUES (gen_random_uuid(),p_tenant,1,at,at,jid,n,(l->>'account_id')::uuid,
                  CASE WHEN l->>'side' = 'DEBIT' THEN base ELSE 0 END, CASE WHEN l->>'side' = 'CREDIT' THEN base ELSE 0 END,
                  amt,l->>'currency',fx,NULL,(l->>'business_id')::uuid,(l->>'site_id')::uuid);
    END LOOP;
    PERFORM set_config('c10.e1_native_journal', coalesce(flag0, ''), true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jid;
END $$;

-- ---------------------------------------------------------------- 6. ownership: definer-only, no client EXECUTE
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='fin' AND p.proname IN ('guard_e1_native_journal_insert','check_e1_journal_line_dimension'))
                OR (n.nspname='api' AND p.proname = '_post_native_journal') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        END IF;
    END LOOP;
END $$;
