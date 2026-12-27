-- 252 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): every row policy reads the live synthetic
-- marker once per statement instead of once per row, as 122 did for fin.journal (K-143 (b)).
-- Sources: K-203 (A) (measured by C10-FLOW; ruled YES 2026-12-27), H-21.37 (a read answers within five seconds), K-143 (b) and 122 (the ruled form), H-20.3 (tenant isolation and
-- 'synthetic is never promoted': unchanged).
--
-- Why: 36 policies (train 16) call sas.live_synthetic_marker() where PostgreSQL asks it again for every row it tests, a quarter to half a millisecond each. The day of a
-- shop (229) and daily_sales (182) read every payment of the shop: with 5000 sales daily_sales took 12.6 s, with 60000 the day was stopped after more than
-- 5 minutes; with this file the same day takes 2.6 s (local PostgreSQL 17, synthetic rows). The drawer and the next sale have the same cost (K-203).
-- What it changes, and only that: in the USING part of a policy of c10_definer that has one of the two known texts, the function stands inside a scalar
-- sub-select, which the planner evaluates once per statement (an InitPlan). The rows admitted are the same: within one statement a STABLE function has one
-- answer, and no live marker still admits no row. Name, command, role and every WITH CHECK stay as they are. No function, table, column or grant is touched.
-- A policy with any other text around the marker stops the file: it is then read by a person first.
-- From here on a new policy is written in this form; the suite looks at all of them.
-- Tests: tests/b05-shop-day-postgres.mjs SD-11 (receipt key b05_shop_day_postgres).

DO $policies$
DECLARE r record; n int := 0;
BEGIN
    FOR r IN SELECT p.polrelid::regclass AS t, p.polname, p.polroles, p.polpermissive, pg_get_expr(p.polqual, p.polrelid) AS q FROM pg_policy p
              WHERE replace(pg_get_expr(p.polqual, p.polrelid), '( SELECT sas.live_synthetic_marker() AS live_synthetic_marker)', '') LIKE '%live_synthetic_marker%' ORDER BY 1, 2 LOOP
        IF NOT r.polpermissive OR r.polroles <> ARRAY['c10_definer'::regrole::oid] OR r.q NOT IN ('((tenant_id = aud.rls_tenant()) AND (synthetic_marker_id = sas.live_synthetic_marker()))',
                                                                       '((tenant_id = aud.rls_tenant()) AND (sas.live_synthetic_marker() IS NOT NULL))') THEN
            RAISE EXCEPTION '252 does not know the policy % of %', r.polname, r.t USING ERRCODE='55000'; END IF;
        EXECUTE format('ALTER POLICY %I ON %s USING (%s)', r.polname, r.t, replace(r.q, 'sas.live_synthetic_marker()', '(SELECT sas.live_synthetic_marker())'));
        n := n+1;
    END LOOP;
    -- the result is checked, not a number of policies: other files move some to this form by themselves (219) and bring new ones
    IF EXISTS (SELECT FROM pg_policy p WHERE replace(pg_get_expr(p.polqual, p.polrelid), '( SELECT sas.live_synthetic_marker() AS live_synthetic_marker)', '') LIKE '%live_synthetic_marker%') THEN
        RAISE EXCEPTION '252 left a policy that asks for the marker row by row (% changed)', n USING ERRCODE='55000'; END IF;
END $policies$;
