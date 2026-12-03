"""Deterministic write-skew check for the private grant graph in disposable PostgreSQL."""
import subprocess


def concurrent_reparent(psql, psql_args, env, db):
    # Two distinct, equal-window grants. Either can become the other's child, but not both.
    first = '00000000-0000-4000-8000-000000000901'
    second = '00000000-0000-4000-8000-000000000905'
    psql(f"""
        INSERT INTO iam.principal
            SELECT '{second}',1,now(),now(),'synthetic-graph-peer','ACTIVE';
        INSERT INTO iam.membership
            SELECT '{second}',tenant_id,1,now(),now(),'{second}',scope_id,valid_from,NULL,'ACTIVE'
            FROM iam.authority_grant WHERE id='{first}';
        INSERT INTO iam.authority_grant
            (id,tenant_id,version,created_at,updated_at,membership_id,scope_id,action_key,effect,valid_from)
            SELECT '{second}',tenant_id,1,now(),now(),'{second}',scope_id,action_key,'ALLOW',valid_from
            FROM iam.authority_grant WHERE id='{first}';
    """, db=db)
    edit_first = f"UPDATE iam.authority_grant SET parent_grant_id='{second}' WHERE id='{first}';"
    edit_second = f"UPDATE iam.authority_grant SET parent_grant_id='{first}' WHERE id='{second}';"
    psql(edit_first, db=db, failure='require a serializable transaction')
    # Establish a second snapshot before the first transaction changes either edge.
    with subprocess.Popen([*psql_args(db), '-v', 'VERBOSITY=verbose'],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          text=True, env=env) as peer:
        try:
            peer.stdin.write("BEGIN ISOLATION LEVEL SERIALIZABLE; SET LOCAL statement_timeout='10s'; "
                             "SET LOCAL idle_in_transaction_session_timeout='20s'; "
                             "SELECT count(*) FROM iam.authority_grant;\n")
            peer.stdin.flush()
            assert peer.stdout.readline().strip() == '2', 'peer did not acquire its initial snapshot'
            psql("BEGIN ISOLATION LEVEL SERIALIZABLE;" + edit_first + "COMMIT;", db=db)
            _, error = peer.communicate(edit_second + "COMMIT;\n", timeout=15)
            assert peer.returncode == 3 and '40001:' in error, (peer.returncode, error)
        finally:
            if peer.poll() is None:
                peer.kill()
                peer.communicate()
    assert psql("SELECT count(*) FROM iam.authority_grant WHERE parent_grant_id IS NULL;", db=db) == '1'
    psql("BEGIN ISOLATION LEVEL SERIALIZABLE;" + edit_second + "COMMIT;", db=db, failure='cyclic parent grant')
    return {'committed_edges': 1, 'concurrent_peer_sqlstate': '40001', 'retry': 'cycle rejected'}
