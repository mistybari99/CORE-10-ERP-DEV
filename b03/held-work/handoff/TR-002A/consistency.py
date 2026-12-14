"""M009. Exercise committed visibility, then compare an untouched PG17 restore."""
import json
from pathlib import Path

from upgrade import digest_history, native


def check():
    source = 'b03_tr002a'
    target = source + '_copy'
    with native.cluster() as sock:
        native.sock = sock
        assert native.psql("SELECT current_user,current_setting('server_version_num'),"
                           "current_setting('listen_addresses'),current_setting('unix_socket_permissions')") == 'postgres|170012||0700'
        native.psql('CREATE DATABASE ' + source)
        native.psql(native.migration_sql(Path('migrations')), source)
        receipt = json.loads(native.run('node', 'tests/b03-tr002a-postgres.mjs', 'local', sock, source))
        assert receipt['b03_tr002a_postgres'] == 'pass' and not receipt['failed']
        cases = {name: row['status'] for name, row in receipt['tests'].items()}
        assert cases.get('M009-visibility') == 'PASS', 'missing concurrent visibility evidence'
        assert {k for k, v in cases.items() if v == 'NOT_RUN'} == {
            'MC04-TR002A-' + suffix for suffix in ('02-history', '03', '04-integration', '05-gates')}
        native.psql('CREATE DATABASE ' + target)
        archive = native.run('pg_dump', '-h', sock, '-U', 'postgres', '-d', source, show=False)
        assert 'OWNER TO c10_definer' in archive and 'session_replication_role' not in archive
        native.psql(archive, target)
        # Use the original census with owners and grants intact. A copied
        # isolation marker is never reactivated to read the restored evidence.
        census = Path('tests/postgres.py').read_text().split('owner_census = """', 1)[1].split('"""', 1)[0]
        queries = {
            'owners_acl_rls': (census, None),
            'snapshot_count': ('SELECT count(*) FROM rpt.source_snapshot', '5'),
            'fk_invalid_total': ("SELECT count(*) FILTER (WHERE NOT convalidated), count(*) "
                                 "FROM pg_constraint WHERE contype='f'", '0|686'),
            'effects': ("""SELECT (SELECT count(*) FROM ops.command_receipt WHERE committed_at IS NOT NULL),
                         (SELECT count(*) FROM ops.committed_effect_slot), (SELECT count(*) FROM ops.effect_binding),
                         (SELECT count(*) FROM ops.configuration_consumption_effect)""", '0|0|0|0')
        }
        for name, (query, expected) in queries.items():
            before, after = [native.psql(query, db, trace=False) for db in (source, target)]
            print(name, before, after)
            assert before and before == after and (expected is None or before == expected), name
        # The test marker is bound to the original DB. Reuse the standard
        # restricted login harness and assert the exact refusal on the copy.
        copy = json.loads(native.run('node', 'tests/b03-tr002a-postgres.mjs', 'local', sock, target, '--restored'))
        assert copy['tr002a_restore'] == 'pass' and copy['tests']['M009-restored']['status'] == 'PASS'
        original, restored = map(digest_history, (source, target))
        print('11-table history SHA-256', original, restored)
        assert original and original == restored
    assert not sock.parent.exists()
    print('CODEX_LOCAL M009 visibility and restore consistency PASS')


if __name__ == '__main__':
    check()
