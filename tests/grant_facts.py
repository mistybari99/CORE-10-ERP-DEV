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

def concurrent_membership_identity(psql, psql_args, env, db):
    """A reassignment transaction overlaps the initial grant for a new membership."""
    observations = []
    for index, isolation in enumerate(('READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE'), 1):
        original = f'00000000-0000-4000-8000-{1000+index:012d}'
        other = '00000000-0000-4000-8000-000000000001'
        subject = f'synthetic-membership-owner-{index}'
        psql(f"""
            INSERT INTO iam.principal VALUES ('{original}',1,now(),now(),'{subject}','ACTIVE');
            INSERT INTO iam.membership
                SELECT '{original}',tenant_id,1,now(),now(),'{original}',id,valid_from,NULL,'ACTIVE'
                FROM iam.scope_registry WHERE scope_kind='TENANT' ORDER BY id LIMIT 1;
        """, db=db)
        with subprocess.Popen([*psql_args(db), '-v', 'VERBOSITY=verbose'],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              text=True, env=env) as mover:
            try:
                mover.stdin.write(f"BEGIN ISOLATION LEVEL {isolation}; "
                                  "SET LOCAL statement_timeout='10s'; "
                                  "SET LOCAL idle_in_transaction_session_timeout='20s'; "
                                  f"SELECT principal_id FROM iam.membership WHERE id='{original}';\n")
                mover.stdin.flush()
                assert mover.stdout.readline().strip() == original
                psql(f"""
                    INSERT INTO iam.authority_grant
                        (id,tenant_id,version,created_at,updated_at,membership_id,scope_id,action_key,effect,valid_from)
                    SELECT '{original}',tenant_id,1,now(),now(),id,scope_id,'ResolveScope','ALLOW',valid_from
                    FROM iam.membership WHERE id='{original}';
                """, db=db)
                _, error = mover.communicate(
                    f"UPDATE iam.membership SET principal_id='{other}' WHERE id='{original}'; COMMIT;\n",
                    timeout=15)
                assert mover.returncode == 3 and '23514:' in error and 'identity is immutable' in error, error
            finally:
                if mover.poll() is None:
                    mover.kill()
                    mover.communicate()
        owner = psql(f"""
            SELECT p.auth_subject FROM iam.authority_grant g JOIN iam.membership m
              ON (m.tenant_id,m.id)=(g.tenant_id,g.membership_id)
            JOIN iam.principal p ON p.id=m.principal_id WHERE g.id='{original}';
        """, db=db)
        assert owner == subject, (isolation,owner)
        observations.append({'isolation':isolation,'old_principal_retained':True,'reassignment_sqlstate':'23514'})
    return observations
