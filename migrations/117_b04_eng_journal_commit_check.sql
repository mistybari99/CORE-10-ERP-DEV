-- 117 (PROVISIONAL file number; issue #113 lists this card at 120, the integrator sets the final number at the train; card #344 EJ-13,
-- lane L1, C10-ENGINE; successor of PR #379 by CODEX-ENGINE-01, taken over under Center H-21.27 / H-21.18): the balance check of a journal at
-- COMMIT runs as the definer, so a journal posted by a command that an application role calls can commit.
-- Sources: Center H-20.3 (a balanced journal at commit with two lines or more, never relaxed), H-21.5 (engine integrity suite), the review of
-- #337 finding S1 and EJ-13 of tests/b04-eng-journal-postgres.mjs ("a writer called by an app role needs a K-3 handover of that check to a
-- definer checker (the 098 / 103 api._check_* precedent) before its first commit").
--
-- Why: 084 binds the two deferred constraint triggers check_b04_journal_balanced (fin.journal) and check_b04_journal_line_balanced
-- (fin.journal_line) to fin.check_b04_journal_balanced(), a SECURITY INVOKER function. A deferred trigger fires at COMMIT, after every
-- SECURITY DEFINER writer has returned, as the session role (PostgreSQL 17; PostgreSQL 18 runs it as the role that queued it, and the
-- definer checker is right under both, so it must not be "simplified" back). An application role has no privilege on schema fin, so
-- every command that posts through api._post_native_journal (113) or api._post_stock_movement (116) would be refused at its own COMMIT
-- (42501) whatever it posted. Until now every journal was committed by the cluster owner in tests, so nothing showed it.
--
-- What 117 does, and only that:
--   * api._check_native_journal_balance(): the same rule as 084 7c (at least two lines, sum(debit_base) = sum(credit_base), 23514
--     journal_needs_two_lines / journal_unbalanced), SECURITY DEFINER, owned by c10_definer, pinned search_path, no EXECUTE for PUBLIC or any
--     application role. It reads the lines under forced RLS in the tenant of the INSERTED row (never a tenant the session names) and
--     restores the caller's tenant context before it returns. A journal the definer can no longer see when it is checked (the synthetic
--     marker is no longer live in this database) is refused 55000 JOURNAL_NOT_ADMITTED: the check fails closed, for the owner too.
--   * The two constraint triggers keep their names, tables, AFTER INSERT, DEFERRABLE INITIALLY DEFERRED, FOR EACH ROW; only the function
--     they call changes. The rule is not relaxed and no journal can commit without it.
--   * fin.check_b04_journal_balanced() (084) is left in place, bound to nothing: 117 creates new objects only and replaces, alters or drops
--     no function (K-3: nothing to list as replaced).
-- Not opened here: no command, no K-1 / K-5 row, no grant to an application role, no table or column, no effect kind. Both engines stay
-- private. The first public writer still carries its own authorization, receipt and audit row.
-- Tests: tests/b04-eng-commit-postgres.mjs (receipt key b04_ec_postgres).

DO $$ BEGIN
    IF to_regprocedure('api._check_native_journal_balance()') IS NOT NULL THEN
        RAISE EXCEPTION 'api._check_native_journal_balance already exists' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._post_native_journal(uuid,uuid,uuid,text,text,uuid,timestamptz,jsonb,uuid)') IS NULL
       OR to_regprocedure('fin.check_b04_journal_balanced()') IS NULL OR to_regprocedure('api._aud_context(uuid)') IS NULL
       OR NOT EXISTS (SELECT FROM pg_trigger t WHERE t.tgrelid = 'fin.journal'::regclass AND t.tgname = 'check_b04_journal_balanced'
                         AND t.tgfoid = 'fin.check_b04_journal_balanced()'::regprocedure AND t.tgdeferrable AND t.tginitdeferred)
       OR NOT EXISTS (SELECT FROM pg_trigger t WHERE t.tgrelid = 'fin.journal_line'::regclass AND t.tgname = 'check_b04_journal_line_balanced'
                         AND t.tgfoid = 'fin.check_b04_journal_balanced()'::regprocedure AND t.tgdeferrable AND t.tginitdeferred) THEN
        RAISE EXCEPTION '117 requires 084 (the deferred journal balance triggers) and 113 (the native journal engine)' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. the checker: 084 7c, as the definer, in the row's own tenant
CREATE FUNCTION api._check_native_journal_balance() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); j uuid; n bigint; dr numeric; cr numeric;
BEGIN
    IF TG_RELID = 'fin.journal'::regclass THEN j := NEW.id;
    ELSIF TG_RELID = 'fin.journal_line'::regclass THEN j := NEW.journal_id;
    ELSE RAISE EXCEPTION 'journal_balance_check_misbound' USING ERRCODE='55000'; END IF;
    PERFORM api._aud_context(NEW.tenant_id);
    SELECT count(*), coalesce(sum(l.debit_base), 0), coalesce(sum(l.credit_base), 0) INTO n, dr, cr
      FROM fin.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.journal_id = j;
    IF n < 2 THEN
        -- the journal itself not visible: its synthetic marker is no longer live here (the 113 row policy); said as what it is
        IF NOT EXISTS (SELECT FROM fin.journal x WHERE x.tenant_id = NEW.tenant_id AND x.id = j) THEN
            RAISE EXCEPTION 'HELD: JOURNAL_NOT_ADMITTED: a journal is checked at commit only inside a live synthetic isolation context (H-21.2, 084 Q-1(a))'
                USING ERRCODE='55000'; END IF;
        RAISE EXCEPTION 'journal_needs_two_lines' USING ERRCODE='23514';
    END IF;
    IF dr <> cr THEN RAISE EXCEPTION 'journal_unbalanced' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN NULL;
END $$;
ALTER FUNCTION api._check_native_journal_balance() OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._check_native_journal_balance() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api._check_native_journal_balance() TO c10_definer;

-- ---------------------------------------------------------------- 2. the two deferred triggers, rebound in this one transaction
DROP TRIGGER check_b04_journal_balanced ON fin.journal;
CREATE CONSTRAINT TRIGGER check_b04_journal_balanced AFTER INSERT ON fin.journal DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION api._check_native_journal_balance();
DROP TRIGGER check_b04_journal_line_balanced ON fin.journal_line;
CREATE CONSTRAINT TRIGGER check_b04_journal_line_balanced AFTER INSERT ON fin.journal_line DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION api._check_native_journal_balance();
