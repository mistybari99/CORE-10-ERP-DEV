"""Storage boundary probes for CR-B01-CLOSURE-20261203-01, using synthetic fixtures only."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from threading import Barrier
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
    FROM iam.scope_registry ORDER BY valid_from LIMIT 1"""


def root_insert(start, end='NULL', tenant='tenant_id'):
    return ROOT_INSERT.format(start=start, end=end, tenant=tenant)


def quote(value):
    return "'" + value.replace("'", "''") + "'"


def cases():
    # Each trial is rolled back, including accepted transactions.
    yield 'root/same-start', root_insert('2026-01-01Z'), {'23505', '23P01'}
    yield 'root/overlapping-open', root_insert('2026-01-02Z'), {'23P01'}
    yield 'root/historical-overlap', root_insert('2025-12-01Z', "'2026-02-01Z'"), {'23P01'}
    yield 'root/adjacent', root_insert('2025-12-01Z', "'2026-01-01Z'"), {'OK'}
    adjacent = root_insert('2025-12-01Z', "'2026-01-01Z'")
    yield 'root/update-into-overlap', adjacent + "; UPDATE iam.scope_registry SET valid_to='2026-01-02Z' WHERE valid_to IS NOT NULL", {'23P01'}
    yield 'root/update-with-gap', adjacent + "; UPDATE iam.scope_registry SET valid_to='2025-12-31Z' WHERE valid_to IS NOT NULL", {'OK'}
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


def upgrade(psql, migration, fixtures):
    with TemporaryDirectory() as folder:
        for path in sorted((ROOT / 'migrations').glob('*.sql'))[:5]:
            shutil.copy(path, folder)
        parent = migration_sql(Path(folder))
    psql('CREATE DATABASE b01_legacy')
    psql(parent, db='b01_legacy')
    psql(fixtures, db='b01_legacy')
    original = row_snapshot(psql, 'b01_legacy')
    invalid = {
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
    psql(migration, db='b01_legacy')
    psql(migration, db='b01_legacy')
    assert row_snapshot(psql, 'b01_legacy') == original
    return probe(psql, 'b01_legacy')


def contention(psql, db):
    # Competing intervals have different starts, so only the effective-time constraint can deny one.
    barrier = Barrier(2)
    def contender(day):
        barrier.wait()
        insert = root_insert(f'2026-01-{day}Z', tenant="(SELECT max(id::text)::uuid FROM sas.tenant)")
        sql = f"""DO $test$ BEGIN {insert}; EXCEPTION WHEN exclusion_violation THEN NULL; END $test$;"""
        psql(sql, db=db)
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(contender, ['10', '11']))
    assert psql("SELECT count(*) FROM iam.scope_registry WHERE tenant_id=(SELECT max(id::text)::uuid FROM sas.tenant)", db=db) == '1'
