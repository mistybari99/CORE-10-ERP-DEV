\set ON_ERROR_STOP on
-- Run against the empty disposable PostgreSQL instance before and after migrations.
SELECT 'ops.command_receipt'::regclass, 'int.canonical_event'::regclass,
       'int.outbox'::regclass, 'int.inbox'::regclass;
DO $test$
BEGIN
  IF EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('sas','iam','ops','int') AND c.relkind='r'
    AND NOT (c.relrowsecurity AND c.relforcerowsecurity)) THEN
    RAISE EXCEPTION 'Every foundation data table needs forced row security';
  END IF;
END
$test$;
-- Use a subtransaction for each deliberately denied statement.
DO $test$
BEGIN
  BEGIN
    UPDATE ops.command_receipt SET tenant_id=pg_temp.fid(4) WHERE id=pg_temp.fid(7);
    RAISE EXCEPTION 'foreign tenant accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    UPDATE int.outbox SET aggregate_ref=pg_temp.fid(5), payload=jsonb_set(payload,'{subject_ref}',to_jsonb(pg_temp.fid(5))) WHERE id=pg_temp.fid(10);
    RAISE EXCEPTION 'wrong typed aggregate accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    UPDATE ops.command_receipt SET request_ref=pg_temp.fid(4) WHERE id=pg_temp.fid(7);
    RAISE EXCEPTION 'unadmitted approval dependency accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE ops.command_receipt SET correlation_id=pg_temp.fid(80) WHERE id=pg_temp.fid(7);
    INSERT INTO int.canonical_event SELECT * FROM int.canonical_event;
    RAISE EXCEPTION 'duplicate event accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  IF (SELECT correlation_id FROM ops.command_receipt WHERE id=pg_temp.fid(7)) IS DISTINCT FROM pg_temp.fid(8) THEN
    RAISE EXCEPTION 'split transaction after error';
  END IF;
END
$test$;

CREATE ROLE b01_untrusted NOLOGIN NOSUPERUSER NOBYPASSRLS;
SET ROLE b01_untrusted;
DO $test$ BEGIN
  IF has_schema_privilege(current_user,'ops','USAGE') THEN
    RAISE EXCEPTION 'public access to private schema';
  END IF;
  BEGIN
    PERFORM 1 FROM ops.command_receipt;
    RAISE EXCEPTION 'private table readable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
-- Test fixtures temporarily give a non-owner SQL privileges to distinguish row
-- policy denial from absence of GRANT. The transaction rolls back all ACLs.
BEGIN;
GRANT USAGE ON SCHEMA ops TO b01_untrusted;
GRANT SELECT, INSERT ON ops.command_receipt TO b01_untrusted;
SET LOCAL ROLE b01_untrusted;
DO $test$ BEGIN
  IF EXISTS (SELECT FROM ops.command_receipt) THEN RAISE EXCEPTION 'RLS leaked row'; END IF;
  BEGIN
    INSERT INTO ops.command_receipt DEFAULT VALUES;
    RAISE EXCEPTION 'RLS allowed write';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
ROLLBACK;
