-- 122 (PROVISIONAL file number; the final number is set on issue #113 at the train; Center K-143 (b), ruled by control 2026-12-24; lane L1,
-- C10-ENGINE): the definer's row policy on fin.journal reads the live synthetic marker once per statement instead of once per row.
-- Sources: K-143 (b), the cost note in the header of 116 ("about 2.4 s at 5000 movements in one pool; evaluated once per statement about 0.06 s"),
-- H-20.3 (synthetic never promoted, tenant isolation: unchanged here).
--
-- Why: 113 wrote the policy as synthetic_marker_id = sas.live_synthetic_marker(). The function is STABLE, and PostgreSQL still calls it for every
-- row it tests. fin.journal_line, inv.movement and fin.cost_layer are visible only through their journal, so every read of a pool or a ledger
-- pays that call for each of its rows, and one posting costs more with every movement the pool already holds.
-- What 122 changes, and only that: the same comparison with the function inside a scalar sub-select, which the planner evaluates once per
-- statement (an InitPlan). The rows it admits are the same: the function is STABLE, so within one statement it has one answer. No live marker is
-- still NULL and admits no row. Name, command, role and the insert policy stay as they are. No function, table, column or grant is touched.
-- The other tables whose policy has this form (accounts, periods, units, item profiles, ...) hold few rows per read; they are not changed here.
-- Tests: tests/b04-eng-marker-postgres.mjs (receipt key b04_em_postgres).

DO $$ BEGIN
    IF (SELECT p.qual FROM pg_policies p WHERE p.schemaname = 'fin' AND p.tablename = 'journal' AND p.policyname = 'c10_definer_select' AND p.cmd = 'SELECT'
          AND p.roles = '{c10_definer}') IS DISTINCT FROM '((tenant_id = aud.rls_tenant()) AND (synthetic_marker_id = sas.live_synthetic_marker()))' THEN
        RAISE EXCEPTION '122 expects the 113 select policy on fin.journal' USING ERRCODE='55000'; END IF;
END $$;
ALTER POLICY c10_definer_select ON fin.journal
    USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = (SELECT sas.live_synthetic_marker()));
