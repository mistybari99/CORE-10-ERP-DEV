"""Exercise the B02 evidence migrations over populated, tenant-bound history."""
import hashlib
import json
from pathlib import Path

from storage_contracts import migration_through

FIXTURES = {
    8: ('membership', 'seed_membership'),
    9: ('grant_facts', 'seed_grants'),
    10: ('legal_entity', 'seed_legal_entity'),
    11: ('evidence_facts', 'seed_evidence'),
    12: ('business_scope', 'seed_business_scope'),
    13: ('policy_facts', None),
    14: ('authority_revision', None),
    15: ('principal_identity', None),
}

BASE_TABLES = ['sas.plan_version', 'sas.tenant', 'iam.principal', 'iam.scope_registry',
               'iam.membership', 'iam.authority_grant', 'org.legal_entity', 'ops.occurrence',
               'ops.command_receipt', 'int.canonical_event', 'int.outbox', 'int.inbox']
ADDED_TABLES = {
    11: ['ops.evidence_intent', 'ops.evidence_artifact', 'ops.artifact_provenance',
         'ops.artifact_typed_subject', 'aud.evidence_receipt'],
    12: ['pro.profile_version', 'org.business', 'org.business_entity'],
    13: ['pol.capability', 'pol.policy_version', 'pol.registered_definition'],
    14: ['iam.authority_revision'],
}

def snapshot(psql, db, tables):
    # Every table in this scoped list has one immutable primary key named id.
    parts = [f"'{name}', (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM {name} t)"
             for name in tables]
    return json.loads(psql('SELECT jsonb_build_object(' + ','.join(parts) + ')', db=db))

def verify_authority_chain(psql, dump_database):
    tests = Path(__file__).resolve().parent
    def exercise(db, version, seed):
        file, variable = FIXTURES[version]
        flags = f"\\set {variable} {'true' if seed else 'false'}\n" if variable else ''
        psql(flags + (tests/(file+'.sql')).read_text(), db=db)
    upgrade = 'b02_evidence_upgrade'
    fresh = 'b02_evidence_fresh'
    restored = 'b02_evidence_restore'
    latest = max(FIXTURES)
    for db, initial_version in [(fresh, latest), (upgrade, 10)]:
        psql('CREATE DATABASE '+db)
        psql(migration_through(initial_version), db=db)
        psql((tests/'fixtures.sql').read_text(), db=db)
        tables = list(BASE_TABLES)
        for version in FIXTURES:
            if version > initial_version:
                original = snapshot(psql, db, tables)
                psql(migration_through(version), db=db)
                result = snapshot(psql, db, tables)
                for name, old_rows in original.items():
                    assert len(result[name]) == len(old_rows), name
                    for old, new in zip(old_rows, result[name]):
                        assert all(new[key] == value for key, value in old.items()), (name, old['id'])
            exercise(db, version, True)
            tables.extend(ADDED_TABLES.get(version, []))
    before = snapshot(psql, upgrade, tables)
    ledger = 'SELECT sequence,name,sha256,applied_at FROM foundation.migration ORDER BY sequence'
    ledger_before = psql(ledger, db=upgrade)
    psql(migration_through(latest), db=upgrade)
    assert snapshot(psql, upgrade, tables) == before
    psql('CREATE DATABASE '+restored)
    psql(dump_database(upgrade), db=restored)
    for version in FIXTURES:
        exercise(restored, version, False)
    assert snapshot(psql, restored, tables) == before
    assert psql(ledger, db=restored) == psql(ledger, db=upgrade) == ledger_before
    return {'fresh': True, 'upgraded_from_010_through': latest, 'populated_restore': True,
            'tables_preserved': len(tables),
            'restore_sha256': hashlib.sha256(json.dumps(before, sort_keys=True).encode()).hexdigest()}
