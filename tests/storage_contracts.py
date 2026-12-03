"""Storage boundary probes for CR-B01-CLOSURE-20261203-01, using synthetic fixtures only."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from select import select
import subprocess
import time
from uuid import UUID

from migrate import migration_sql

ROOT = Path(__file__).resolve().parents[1]
TABLES = json.loads((ROOT / 'governance/storage-sources.json').read_text())['base_definitions']
# Selected tables 158 (identity/index and time), 272 (receipt evidence), 173 (payload schema).
# Selected table member SHA-256 cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df.
# /tables/173/definition/columns/10/validation SHA-256 4a41ccba06aa54f00da745285fa6a1aad2fa97d42319f3b964214196ee181c71.
# /shared_response_envelope from command member e2870d327e21eb36c239ed6eddb948ea5ccb1ff844522f4bda01b765cd4c5897.
TOKEN = 'a' * 160
UID = str(UUID(int=42))
ROOT_INSERT = """INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from,valid_to)
    SELECT gen_random_uuid(),{tenant},'TENANT','{start}',{end}
    FROM iam.scope_registry WHERE id='00000000-0000-4000-8000-000000000005'"""


def root_insert(start, end='NULL', tenant='tenant_id'):
    return ROOT_INSERT.format(start=start, end=end, tenant=tenant)


def quote(value):
    return "'" + value.replace("'", "''") + "'"


def leap_timestamps():
    """Use the reviewed tzdata 2026c snapshot as an offline UTC insertion oracle."""
    reference = (ROOT / 'tests/data/leapseconds').read_bytes()
    assert sha256(reference).hexdigest() == '8f066f297a37a798d5103321957c5f5f4f1c9dda0f3d05db30b77bec3491659e'
    months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split()
    east = timezone(timedelta(hours=5, minutes=30))
    west = timezone(-timedelta(hours=3, minutes=30))
    for line in reference.decode().splitlines():
        if not line.startswith('Leap\t'):
            continue
        _, year, month, day, clock, sign, mode = line.split()
        assert (clock, sign, mode) == ('23:59:60', '+', 'S')
        minute = datetime(int(year), months.index(month) + 1, int(day), 23, 59, tzinfo=timezone.utc)
        for zone in (timezone.utc, east, west):
            local = minute.astimezone(zone)
            offset = local.strftime('%z')
            yield local.strftime('%Y-%m-%dT%H:%M:60') + offset[:3] + ':' + offset[3:], True

    for value in ('1997-12-31T23:59:60Z', '2017-12-31T23:59:60Z',
                  '2018-01-01T05:29:60+05:30', '2019-01-31T23:59:60Z',
                  '2017-12-31T20:29:60.123-03:30', '1971-12-31T23:59:60Z',
                  '2030-12-31T23:59:60Z', '2016-12-31T23:59:60+00:01'):
        yield value, False
    for value in ('1998-12-31t23:59:60.000001z', '2017-01-01T05:29:60.123456789+05:30',
                  '2017-12-31T23:59:59.999999Z', '2018-01-01T00:00:00Z'):
        yield value, True


def set_timestamps(*timestamps):
    facts = [dict(key='clock', kind='DATETIME', value=value) for value in timestamps]
    return "UPDATE int.outbox SET payload=jsonb_set(payload,'{facts}'," + quote(json.dumps(facts)) + "::jsonb)"


def cases():
    # Each trial is rolled back, including accepted transactions.
    yield 'root/same-start', root_insert('2026-01-01Z'), {'23505', '23P01'}
    yield 'root/overlapping-open', root_insert('2026-01-02Z'), {'23P01'}
    yield 'root/historical-overlap', root_insert('2025-12-01Z', "'2026-02-01Z'"), {'23P01'}
    yield 'root/adjacent', root_insert('2025-12-01Z', "'2026-01-01Z'"), {'OK'}
    adjacent = root_insert('2025-12-01Z', "'2026-01-01Z'")
    adjacent_row = (" WHERE scope_kind='TENANT' AND valid_from='2025-12-01Z'"
                    " AND tenant_id='00000000-0000-4000-8000-000000000003'")
    yield 'root/update-into-overlap', adjacent + "; UPDATE iam.scope_registry SET valid_to='2026-01-02Z'" + adjacent_row, {'23P01'}
    yield 'root/update-with-gap', adjacent + "; UPDATE iam.scope_registry SET valid_to='2025-12-31Z'" + adjacent_row, {'OK'}
    yield 'root/other-tenant', root_insert('2026-01-01Z', tenant="(SELECT id FROM sas.tenant ORDER BY id DESC LIMIT 1)"), {'OK'}

    def receipt(name, fields, valid=False):
        return 'receipt/' + name, 'UPDATE ops.command_receipt SET ' + fields, {'OK' if valid else '23514'}

    for state in ('CAPTURED', 'RECORDED'):
        yield receipt(state, "state=" + quote(state), True)
        yield receipt(state + '/effect', "state=" + quote(state) + ",effect_refs='[\"" + UID + "\"]'")
        yield receipt(state + '/timestamp', "state=" + quote(state) + ",committed_at=now()")
    for state in ('HELD', 'CONFLICT', 'REJECTED', 'RETRYABLE_FAILURE', 'NOT_APPLICABLE'):
        fields = "state=" + quote(state)
        yield receipt(state, fields + ",error_code='fixture',safe_next_action='Retry'", True)
        yield receipt(state + '/no-action', fields + ",error_code='fixture'")
        yield receipt(state + '/no-code', fields + ",safe_next_action='Retry'")
        yield receipt(state + '/timestamp', fields + ",error_code='fixture',safe_next_action='Retry',committed_at=now()")
    for name, fields in {
        'pending-no-request': "state='PENDING_AUTHORITY'",
        'pending-unadmitted-request': "state='PENDING_AUTHORITY',request_ref=gen_random_uuid()",
        'queued-no-intent': "state='QUEUED'",
        'queued-unadmitted-intent': "state='QUEUED',intent_ref=gen_random_uuid()",
        'commit-no-time': "state='COMMITTED',committed_at=NULL",
        'commit-unadmitted-writer': "state='COMMITTED',committed_at=now()",
        'unknown': "state='fixture_other'",
    }.items():
        yield receipt(name, fields)

    def payload(name, changes, valid=False):
        sql = 'UPDATE int.outbox SET payload=payload || ' + quote(json.dumps(changes)) + '::jsonb'
        return 'outbox/' + name, sql, {'OK' if valid else '23514'}

    fact = dict(key='item', kind='TEXT', value='বাংলা')
    yield payload('original', {}, True)
    yield payload('undeclared', {'extra_fixture_field': True})
    yield payload('scalar-fact', {'facts': [3]})
    yield payload('missing-field', {'facts': [{'key': 'item', 'kind': 'TEXT'}]})
    yield payload('extra-fact-field', {'facts': [dict(fact, other=True)]})
    yield payload('bad-key', {'facts': [dict(fact, key=' ')]})
    yield payload('unknown-kind', {'facts': [dict(fact, kind='OTHER')]})
    yield payload('null-value', {'facts': [dict(fact, value=None)]})
    yield payload('null-kind', {'facts': [dict(fact, kind=None)]})
    values = {
        'TEXT': (['বাংলা', 'x' * 4000], ['', 1, 'x' * 4001]),
        'KEY': ([TOKEN, 'a:/b-C_1'], [True, 'a b', TOKEN+'a']),
        'ENUM': (['ok'], [3, 'a b']),
        'ID': ([UID], [3, 'not-uuid']),
        'REFERENCE': ([UID], [False, UID.replace('-', '')]),
        'DECIMAL': (['-0.000000000001', '9' * 40], [1.5, '01', '1.0000000000000', '9'*41]),
        'INTEGER': ([0, -12, 1.0], [True, '2', 1.25]),
        'BOOLEAN': ([False, True], [0, 'true']),
        'DATE': (['2024-02-29'], ['2025-02-29', '2026-1-01', 20260101]),
        'DATETIME': (['2024-02-29T23:59:59.12Z', '2026-01-01t00:00:00+05:30',
                      '2016-12-31T23:59:60Z', '2017-01-01T05:29:60+05:30'],
                     ['2026-02-30T12:00:00Z', '2026-01-01T24:00:00Z', '2026-01-01T00:00:00', '2016-12-31T12:59:60Z', True]),
    }
    for kind, (good, bad) in values.items():
        for valid, group in ((True, good), (False, bad)):
            for index, value in enumerate(group):
                yield payload(f'{kind}/{valid}/{index}', {'facts': [dict(fact, kind=kind, value=value)]}, valid)
    for value, valid in leap_timestamps():
        yield 'outbox/leap/' + value, set_timestamps(value), {'OK' if valid else '23514'}
    yield 'outbox/leap/mixed', set_timestamps('2016-12-31T23:59:60Z', '2017-12-31T23:59:60Z'), {'23514'}
    yield payload('200-facts', {'facts': [fact] * 200}, True)
    yield payload('201-facts', {'facts': [fact] * 201})
    refs = [str(UUID(int=n)) for n in range(1001)]
    yield payload('1000-effects', {'effect_refs': refs[:1000]}, True)
    yield payload('1001-effects', {'effect_refs': refs})
    yield payload('duplicate-effect', {'effect_refs': [UID, UID]})
    yield payload('invalid-effect', {'effect_refs': [3]})
    yield payload('malformed-effect', {'effect_refs': ['invalid']})
    # Original identity/FK constraints remain active for qualified receipt and occurrence subjects.
    yield 'outbox/occurrence-subject', """UPDATE int.outbox SET aggregate_ref_kind='ops.occurrence',
        aggregate_ref=occurrence_id,payload=jsonb_set(payload,'{subject_ref}',to_jsonb(occurrence_id))""", {'OK'}


def probe(psql, db):
    setup = """
    CREATE FUNCTION pg_temp.try_write(statement text) RETURNS text LANGUAGE plpgsql AS $probe$
    BEGIN
      EXECUTE statement;
      RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback valid fixture';
    EXCEPTION WHEN SQLSTATE 'Z0001' THEN RETURN 'OK';
              WHEN integrity_constraint_violation THEN RETURN SQLSTATE;
    END $probe$;
    """
    trials = list(cases())
    statements = [f'SELECT pg_temp.try_write({quote(statement)});' for _, statement, _ in trials]
    observed = psql(setup + '\n'.join(statements), db=db).splitlines()
    assert len(observed) == len(trials)
    results = {name: actual for (name, _, _), actual in zip(trials, observed)}
    failures = {name: results[name] for name, _, allowed in trials if results[name] not in allowed}
    if failures:
        raise AssertionError(f'{len(failures)}/{len(trials)} unexpected durable results: {failures}')
    return results


def row_snapshot(psql, db):
    # Also preserve every original migration timestamp and checksum.
    selects = [f"(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM {table} t)"
               for table in TABLES]
    selects.append("(SELECT jsonb_agg(to_jsonb(t) ORDER BY sequence) FROM foundation.migration t WHERE sequence<=5)")
    return psql("SELECT jsonb_build_array(" + ','.join(selects) + ')', db=db)


def migration_through(version):
    with TemporaryDirectory() as folder:
        for path in sorted((ROOT / 'migrations').glob('*.sql'))[:version]:
            shutil.copy(path, folder)
        return migration_sql(Path(folder))


def upgrade(psql, migration, fixtures):
    parent = migration_through(5)
    psql('CREATE DATABASE b01_legacy')
    psql(parent, db='b01_legacy')
    psql(fixtures, db='b01_legacy')
    psql(set_timestamps('2017-01-01T05:29:60.123+05:30', '2017-12-31T23:59:59Z'), db='b01_legacy')
    original = row_snapshot(psql, 'b01_legacy')
    invalid = {
        'leap': (set_timestamps('2017-12-31T23:59:60Z'), 'outbox_typed_payload'),
        'overlap': (root_insert('2026-01-02Z'), 'tenant_root_no_overlap'),
        'commit': ("UPDATE ops.command_receipt SET state='COMMITTED'", 'b01_receipt_evidence'),
        'payload': ("""UPDATE int.outbox SET payload=payload || '{"unexpected":true}'::jsonb""", 'outbox_typed_payload'),
    }
    for label, (modification, constraint) in invalid.items():
        db = 'b01_bad_' + label
        psql(f'CREATE DATABASE {db} TEMPLATE b01_legacy')
        psql(modification, db=db)
        before = row_snapshot(psql, db)
        psql(migration, db=db, failure=constraint)
        assert row_snapshot(psql, db) == before
        assert psql('SELECT max(sequence) FROM foundation.migration', db=db) == '5'
        assert psql("SELECT to_regtype('iam.tenant_identity_range') IS NULL", db=db) == 't'
    # An already-applied 006 also needs full validation, with its ledger preserved.
    db = 'b01_from_six'
    psql(f'CREATE DATABASE {db} TEMPLATE b01_legacy')
    psql(migration_through(6), db=db)
    ledger = 'SELECT jsonb_agg(to_jsonb(m) ORDER BY sequence) FROM foundation.migration m'
    sixth_ledger = psql(ledger, db=db)
    invalid_db = 'b01_bad_six'
    psql(f'CREATE DATABASE {invalid_db} TEMPLATE {db}')
    psql(set_timestamps('2018-01-01T05:29:60+05:30'), db=invalid_db)
    invalid_rows = row_snapshot(psql, invalid_db)
    psql(migration, db=invalid_db, failure='outbox_typed_payload')
    assert row_snapshot(psql, invalid_db) == invalid_rows and psql(ledger, db=invalid_db) == sixth_ledger
    psql(migration_through(7), db=db)
    assert row_snapshot(psql, db) == original
    seventh_ledger = json.loads(psql(ledger, db=db))
    assert seventh_ledger[:-1] == json.loads(sixth_ledger)
    # Both additive B02 witnesses are NULL on every original B01 row.
    # Compare the complete post-upgrade rows, including those two new fields.
    upgraded_original = json.loads(original)
    for table, column in [('ops.command_receipt', 'native_evidence_result'),
                          ('iam.scope_registry', 'business_association_period')]:
        for row in upgraded_original[list(TABLES).index(table)]:
            row[column] = None
    psql(migration, db=db)
    assert json.loads(row_snapshot(psql, db)) == upgraded_original
    assert json.loads(psql(ledger, db=db))[:7] == seventh_ledger
    psql(migration, db='b01_legacy')
    psql(migration, db='b01_legacy')
    assert json.loads(row_snapshot(psql, 'b01_legacy')) == upgraded_original
    leap_holds = {}
    for held_db in ('b01_bad_leap', invalid_db):
        retained = psql("SELECT payload->'facts'->0->>'value' FROM int.outbox", db=held_db)
        leap_holds[held_db] = dict(ledger_after=int(psql('SELECT max(sequence) FROM foundation.migration', db=held_db)),
                                   retained_value=retained, original_rows_and_ledger_preserved=True)
    return probe(psql, 'b01_legacy'), leap_holds



def contention(psql, psql_args, env, db):
    # Each schedule starts with the same tenant and no root. Different starts
    # compete on the time exclusion constraint, not the unique start index.
    tenant = psql('SELECT max(id::text) FROM sas.tenant', db=db)
    results = []
    for first_day, second_day, finish in [(10, 11, 'COMMIT'), (11, 10, 'COMMIT'), (10, 11, 'ROLLBACK')]:
        trial_db = db if finish == 'ROLLBACK' else f'{db}_first_{first_day}'
        if trial_db != db:
            psql(f'CREATE DATABASE {trial_db} TEMPLATE {db}')
        args = psql_args(trial_db)
        first_id, second_id = str(UUID(int=first_day)), str(UUID(int=second_day))

        def insert(day, row_id):
            return f"""INSERT INTO iam.scope_registry(id,tenant_id,scope_kind,valid_from)
                VALUES ('{row_id}','{tenant}','TENANT','2026-01-{day}T00:00Z')"""

        with ThreadPoolExecutor(1) as pool, subprocess.Popen(
            args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env
        ) as holder:
            try:
                holder.stdin.write("SET idle_in_transaction_session_timeout='20s'; BEGIN; "
                                   + insert(first_day, first_id) + " RETURNING id||' '||pg_backend_pid();\n")
                holder.stdin.flush()
                assert select([holder.stdout], [], [], 8)[0], 'first root insert timed out'
                line = holder.stdout.readline().split()
                assert line and line[0] == first_id, ('first root insert failed', line)
                first_pid = int(line[1])

                sql = ("SET application_name='b01_root_waiter'; SET statement_timeout='15s'; "
                       + insert(second_day, second_id) + ' RETURNING id;')
                waiter = pool.submit(subprocess.run, [*args, '-v', 'VERBOSITY=verbose'], input=sql,
                                     capture_output=True, text=True, env=env, timeout=20)
                deadline = time.monotonic() + 8
                while True:
                    waiting_pid = psql(f"""SELECT pid FROM pg_stat_activity WHERE datname=current_database()
                        AND application_name='b01_root_waiter' AND wait_event_type='Lock'
                        AND pg_blocking_pids(pid)=ARRAY[{first_pid}]""", db=trial_db)
                    if waiting_pid:
                        break
                    if waiter.done():
                        raise AssertionError(('second insert never waited', waiter.result()))
                    assert time.monotonic() < deadline, 'second insert did not block on the first'
                    time.sleep(0.02)

                _, first_error = holder.communicate(finish + ';\n', timeout=8)
                assert holder.returncode == 0, first_error
                second = waiter.result(timeout=20)
            finally:
                if holder.poll() is None:
                    holder.communicate('ROLLBACK;\n', timeout=8)

        if finish == 'COMMIT':
            assert second.returncode == 3 and '23P01:' in second.stderr and (
                'violates exclusion constraint "tenant_root_no_overlap"' in second.stderr
            ), (second.returncode, second.stdout, second.stderr)
            winner = first_id
        else:
            assert second.returncode == 0 and second.stdout.strip() == second_id, (second.stdout, second.stderr)
            winner = second_id
        # Check all roots of the tenant, plus effectiveness at the overlap.
        stored = psql(f"""SELECT id||'|'||(tstzrange(valid_from,valid_to,'[)') @>
            '2026-01-12T00:00Z'::timestamptz)::text FROM iam.scope_registry
            WHERE tenant_id='{tenant}' ORDER BY id""", db=trial_db).splitlines()
        assert stored == [winner + '|true'], stored
        results.append(dict(first_day=first_day, second_day=second_day, holder_pid=first_pid,
                            waiter_pid=int(waiting_pid), first_terminal=finish, second_exit=second.returncode,
                            second_diagnostic=second.stderr.strip(), stored_root=winner))
    return results
