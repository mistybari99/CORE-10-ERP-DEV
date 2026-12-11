-- UI-06 (PROVISIONAL, UNNUMBERED: the Lead assigns the migration number at integration). CORE 10 UI thread, slice UI-00 (MC04 2026-12-11 §7/§8).
-- The workspace console's fail-closed DEMO gate. MC04 DEMO-ENV-r1: environment_kind=DEMO, synthetic_scope=true, production_allowed=false,
-- outbound_allowed=false, operational_activation=false, default deny; a browser header, query, local storage, domain or client role is never
-- proof. Until the Lead's DEMO-ENV-r1 registry (server-only identity, attested) exists, the only server fact is this database's own live
-- synthetic isolation marker (044 sas.live_synthetic_marker over 039). The console adapter calls this gate first in every command
-- transaction (after binding the subject); without the marker the command is refused HELD ENVIRONMENT_NOT_DEMO and nothing is written.
-- The gate is no permission: every writer still re-proves authority, scope, approvals and its own holds. It reads no tenant data.
CREATE FUNCTION api.ui_require_demo_environment() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: ENVIRONMENT_NOT_DEMO: this database is not a verified DEMO environment' USING ERRCODE='55000';
    END IF;
    RETURN 'DEMO';
END $$;
ALTER FUNCTION api.ui_require_demo_environment() OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_require_demo_environment() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_require_demo_environment() TO c10_app_writer;
