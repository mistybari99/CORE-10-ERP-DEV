-- Unnumbered forward candidate after E1. Install atomically under the migration runner.
-- The posting function restores its caller's context before these AFTER triggers fire.
-- Use the inserted tenant, never a login-supplied tenant or a grant on fin to the app.
CREATE FUNCTION api._check_native_journal_balance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
SET c10.aud_tenant = '' AS $$
DECLARE
    j uuid;
    n bigint;
    dr numeric;
    cr numeric;
BEGIN
    IF TG_RELID = 'fin.journal'::regclass THEN
        j := NEW.id;
    ELSIF TG_RELID = 'fin.journal_line'::regclass THEN
        j := NEW.journal_id;
    ELSE
        RAISE EXCEPTION 'journal_trigger_source_invalid' USING ERRCODE='23514';
    END IF;
    -- Function-local SET restores the prior context on return or exception.
    PERFORM api._aud_context(NEW.tenant_id);
    SELECT count(*), sum(l.debit_base), sum(l.credit_base) INTO n, dr, cr
      FROM fin.journal_line l
     WHERE l.tenant_id = NEW.tenant_id AND l.journal_id = j;
    IF n < 2 THEN RAISE EXCEPTION 'journal_needs_two_lines' USING ERRCODE='23514'; END IF;
    IF dr IS NULL OR cr IS NULL OR dr <> cr THEN
        RAISE EXCEPTION 'journal_unbalanced' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
ALTER FUNCTION api._check_native_journal_balance() OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._check_native_journal_balance() FROM PUBLIC;

DROP TRIGGER check_b04_journal_balanced ON fin.journal;
CREATE CONSTRAINT TRIGGER check_b04_journal_balanced AFTER INSERT ON fin.journal
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION api._check_native_journal_balance();
DROP TRIGGER check_b04_journal_line_balanced ON fin.journal_line;
CREATE CONSTRAINT TRIGGER check_b04_journal_line_balanced AFTER INSERT ON fin.journal_line
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION api._check_native_journal_balance();
