-- B03 pre-build slice S3a (provisional number 061; branch b03/workspace; NOT admitted, delivered through b03/handoff/S3a).
-- Sources: Lead B03 design-only bundle §S3a, AP07-D1, AP07-D2, AP07-D5; R02 table design T/248; b03/DECISIONS.md D-10, D-28;
-- b03/reports/MC04_QUESTIONS.md Q-2 (c).
--
-- What S3a builds:
--   * T/248 mdm.unit (precision 0..12) plus synthetic_marker_id NOT NULL -> foundation.synthetic_isolation_marker (D-10). The binding is
--     NOT NULL + FK + both RLS predicates (there is no marker CHECK: liveness is not an immutable row property). FORCE RLS: the definer sees
--     and inserts a unit only under this database's LIVE synthetic marker, so to the definer a unit published in an armed throwaway database
--     is dead anywhere else (restore, import, another cluster). Disclosed (039 owner limits): the owner / BYPASSRLS and FK checks still see
--     such a row, and an owner under session_replication_role=replica can write one; no B03 writer runs as owner. Append-only; a producer
--     guard; the marker FK column is indexed.
--   * No public unit writer (AP07-D1): no api function, no K-1 / K-5 row. Unit genesis is the rule-genesis chain C/301 -> C/299 -> POL
--     review -> C/278 -> native MDM publisher (AP07-D2), and C/278 admits no UNIT family (053:547). Under MC04 19:53 Q-2 (Q-2(c)) the only
--     producer is the private api._publish_synthetic_unit (definer-only, the 053 synthetic-isolation precedent): it requires READ COMMITTED,
--     refuses 55000 UNIT_GENESIS_FAMILY_NOT_ADMITTED unless the synthetic marker is live, and 55000 for a tenant that is not ACTIVE. The
--     marker binding is never relaxed (Q-2(c)): a future native private UNIT_PUBLISH, through C/278 once UNIT_AND_ALIASES /
--     UNIT_ROLE_AND_PACKAGE are admitted, is a separate producer. Unit genesis is an isolated S3a fixture (D-53): no receipt, audit row or
--     actor is written for it.
--   * The 055 DefineAttribute `units` hold (ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED) is NOT lifted: synthetic units are not an admitted
--     registry, and lifting it replaces a 055 function (K-3 handover by the 055 owner).
--   * The publisher lives in api as an internal `_` helper (D-28): B01 restricted-runtime pins SECURITY DEFINER outside api to exactly three
--     functions, so a definer function in mdm would break that shared invariant. It is still private: no app role and no PUBLIC execute.
-- Replaces no function created before 061 (K-3 slice S3a).

DO $$ BEGIN
    IF to_regnamespace('mdm') IS NULL OR to_regclass('foundation.synthetic_isolation_marker') IS NULL
       OR to_regprocedure('sas.live_synthetic_marker()') IS NULL OR to_regprocedure('aud.rls_tenant()') IS NULL
       OR to_regprocedure('pol.require_read_committed()') IS NULL THEN
        RAISE EXCEPTION '061 requires 039, 044, 049 and 060' USING ERRCODE='55000'; END IF;
    IF to_regclass('mdm.unit') IS NOT NULL THEN RAISE EXCEPTION '061 expects no mdm.unit before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. T/248 mdm.unit
CREATE TABLE mdm.unit (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    unit_code text NOT NULL CHECK (unit_code COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    dimension text NOT NULL CHECK (dimension COLLATE "C" ~ '^[A-Z][A-Z_]{0,63}$'),
    precision bigint NOT NULL CHECK (precision >= 0 AND precision <= 12),
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, unit_code)
);
CREATE INDEX unit_marker ON mdm.unit(synthetic_marker_id);

-- ---------------------------------------------------------------- 2. producer guard, history, RLS (live marker only), privileges
CREATE FUNCTION mdm.guard_b03_unit_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: UNIT_PRODUCER_ONLY: mdm.unit is produced only by the private unit publisher api._publish_synthetic_unit (no public unit writer, AP07-D1); re-entry MC04 Q-2: a native private UNIT_PUBLISH through C/278'
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_b03_unit_producer BEFORE INSERT ON mdm.unit FOR EACH ROW EXECUTE FUNCTION mdm.guard_b03_unit_insert();
CREATE TRIGGER preserve_b03_unit_history BEFORE UPDATE OR DELETE OR TRUNCATE ON mdm.unit FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE mdm.unit ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON mdm.unit FROM PUBLIC;
GRANT SELECT, INSERT ON mdm.unit TO c10_definer;
CREATE POLICY c10_definer_select ON mdm.unit FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_insert ON mdm.unit FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());

-- ---------------------------------------------------------------- 3. the private unit publisher (synthetic isolation only; D-10)
CREATE FUNCTION api._publish_synthetic_unit(p_tenant uuid, p_unit_code text, p_dimension text, p_precision integer) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); mk uuid; uid uuid := gen_random_uuid(); at timestamptz;
BEGIN
    IF p_tenant IS NULL OR p_unit_code IS NULL OR p_unit_code COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_dimension IS NULL OR p_dimension COLLATE "C" !~ '^[A-Z][A-Z_]{0,63}$' OR p_precision IS NULL OR p_precision NOT BETWEEN 0 AND 12 THEN
        RAISE EXCEPTION 'unit_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant', '', true);
    -- a transaction snapshot taken before a concurrent publish would miss its row and hit the raw unique violation (as 053 publishers)
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: UNIT_GENESIS_FAMILY_NOT_ADMITTED: mdm.unit genesis outside a live synthetic isolation context; re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED: UNIT_AND_ALIASES (CP0021 UNIT_PUBLISH oneOf/0) and UNIT_ROLE_AND_PACKAGE (oneOf/1) are proposed private family keys, each admitted only with its source-certified schema, handler and review through C/301 -> C/299 -> POL review -> C/278'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant) THEN RAISE EXCEPTION 'unit_tenant_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.unit:'||p_tenant::text||':'||p_unit_code, 0));
    IF EXISTS (SELECT FROM mdm.unit u WHERE u.tenant_id = p_tenant AND u.unit_code = p_unit_code) THEN
        RAISE EXCEPTION 'unit_code_exists' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    INSERT INTO mdm.unit (id,tenant_id,version,created_at,updated_at,unit_code,dimension,precision,synthetic_marker_id)
      VALUES (uid,p_tenant,1,at,at,p_unit_code,p_dimension,p_precision,mk);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN uid;
END $$;

-- ---------------------------------------------------------------- 4. ownership and privileges (definer only; no app or public execute)
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='mdm' AND p.proname='guard_b03_unit_insert') OR (n.nspname='api' AND p.proname='_publish_synthetic_unit') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        -- the trigger function runs through its trigger and needs no EXECUTE grant (as 058-060)
        IF r.prosecdef THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        END IF;
    END LOOP;
END $$;
