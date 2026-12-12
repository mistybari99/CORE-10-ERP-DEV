"""CODEX_LOCAL only. Compare real HW5 rows across the 071 to 072 upgrade."""
import hashlib
import json
import shutil
import sys
import tempfile
from pathlib import Path

root = Path.cwd()
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'TR-001'))
import native  # The lane's original rootless PG17 driver and migration_sql.


def digest_history(db):
    # Cover producer inputs, versions, original evidence, all receipts, and the cursor.
    tables = ('rpt.source_snapshot', 'rpt.report_definition', 'rpt.metric_definition',
              'rpt.projection_cursor', 'pol.registered_definition', 'ops.command_receipt',
              'ops.occurrence', 'ops.evidence_artifact', 'ops.artifact_provenance',
              'ops.artifact_typed_subject', 'aud.audit_record')
    rows = ' UNION ALL '.join(
        f"SELECT '{t}:' || row_to_json(r)::text AS line FROM {t} r" for t in tables)
    return native.psql(
        "SELECT encode(sha256(convert_to(string_agg(line,chr(10) ORDER BY line),'UTF8')),'hex') "
        f"FROM ({rows}) AS history;", db, trace=False)


def check():
    db = 'b03_tr002a_history'
    migrations = root / 'migrations'
    files = sorted(migrations.glob('*.sql'))
    assert len(files) == 72 and files[-1].name == '072_b03_tr002a_snapshot_integrity.sql'
    for tool in ('initdb', 'pg_ctl', 'postgres', 'pg_isready', 'psql', 'pg_dump'):
        assert 'PostgreSQL) 17.12' in native.run(tool, '--version')
    with native.cluster() as socket:
        native.sock = socket
        assert native.psql("SELECT current_user,current_setting('server_version_num'),"
                           "current_setting('listen_addresses'),current_setting('unix_socket_permissions')") == 'postgres|170012||0700'
        native.psql('CREATE DATABASE ' + db)
        with tempfile.TemporaryDirectory() as folder:
            for migration in files[:-1]:
                shutil.copy(migration, folder)
            native.psql(native.migration_sql(Path(folder)), db)
        setup = json.loads(native.run('node', 'tests/b03-tr002a-postgres.mjs', 'local',
                                      socket, db, '--prepare-history'))
        assert setup['tr002a_history_setup'] == 'pass' and not setup['failed']
        before = digest_history(db)
        print('071 history sha256', before)
        rendered = native.migration_sql(migrations)
        print('072 migration sha256', hashlib.sha256(files[-1].read_bytes()).hexdigest())
        for step in ('upgrade', 'reapplication'):
            native.psql(rendered, db)
            after = digest_history(db)
            print(step, 'history sha256', after)
            assert before and after == before
        # Compare every original historical output against the validator. Use
        # the actual artifact bytes and the exact receipt, independent of cursor.
        rows = native.psql("""
            SELECT s.coverage_state, count(*), bool_and(
              rpt.qualified_source_snapshot(s.tenant_id,s.scope_id,s.projection_key,s.id,g.producer_receipt_id)
              IS NOT DISTINCT FROM jsonb_build_object('reason_key',m.body->'reason_key',
                'output',(m.body->'output') || jsonb_build_object('manifest_digest',a.content_hash)))
            FROM rpt.source_snapshot s
            JOIN ops.evidence_artifact a ON (a.tenant_id,a.id)=(s.tenant_id,s.source_manifest_ref)
            JOIN ops.artifact_provenance g ON (g.tenant_id,g.artifact_id)=(a.tenant_id,a.id)
            CROSS JOIN LATERAL (SELECT convert_from(a.object_bytes,'UTF8')::jsonb AS body) m
            GROUP BY s.coverage_state ORDER BY s.coverage_state;
        """, db)
        print('coverage | 071 rows | exact match after 072')
        print(rows)
        assert rows.splitlines() == ['COMPLETE|1|t', 'PARTIAL|2|t', 'UNKNOWN|1|t']
        assert native.psql("SELECT count(*) FROM rpt.source_snapshot", db) == '4'
        fk = native.psql("SELECT count(*) FILTER (WHERE NOT convalidated),count(*) "
                         "FROM pg_constraint WHERE contype='f'", db)
        print('unvalidated | total FKs', fk)
        assert fk == '0|686'
    assert not socket.parent.exists()
    print('CODEX_LOCAL history consistency PASS, cluster removed')


if __name__ == '__main__':
    check()
