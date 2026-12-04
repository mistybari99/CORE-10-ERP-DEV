"""Exercise the B02 evidence migrations over populated, tenant-bound history."""
import hashlib
import json
import os
from pathlib import Path
import subprocess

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
    16: ('platform-authority', None),
    17: ('platform-review', None),
    18: ('owned-portfolio', None),
    19: ('configuration-proof', None),
    20: ('activation_policy', None),
    21: ('resolve-authority', None),
    22: ('native_pol_review', None),
    23: ('entitlement_source_foundation', None),
    24: ('native_review_integrity', None),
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
    16: ['sas.platform_root_trust_record', 'sas.platform_authority_grant'],
    17: ['sas.activation_scope_registry', 'sas.platform_activation_review'],
    18: ['sas.owned_portfolio', 'sas.owned_portfolio_membership', 'sas.tenant_class_history'],
    19: ['sas.platform_configuration_receipt', 'sas.platform_configuration_source_member'],
    20: ['sas.activation_policy_version'],
    21: ['iam.scope_decision'],
    22: ['pol.action_request', 'pol.approval_stage_assignment', 'pol.review_intent_binding', 'pol.review_decision', 'pol.review_intent_consumption'],
    23: ['sas.platform_subscription', 'sas.subscription_term_history', 'sas.entitlement'],
}

def snapshot(psql, db, tables):
    # Every table in this scoped list has one immutable primary key named id.
    parts = [f"'{name}', (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM {name} t)"
             for name in tables]
    return json.loads(psql('SELECT jsonb_build_object(' + ','.join(parts) + ')', db=db))

def verify_platform_review(psql, dump_database, socket_dir):
    tests = Path(__file__).resolve().parent
    archive = socket_dir.parent / 'signed-review-public-evidence.json'
    def run_fixture(db, mode):
        subprocess.run(['node', str(tests / 'platform-review.mjs'), str(socket_dir), db, mode,
                        str(archive)], stdout=subprocess.PIPE, check=True, timeout=60,
                       env={'PATH': os.environ['PATH'], 'PGPASSFILE': os.devnull})

    # Each independently signed case starts with a distinct initial ceremony.
    modes = ['missing-kind', 'foreign-kind', 'self-mandate', 'late-expiry', 'fresh']
    for mode in modes:
        database = 'b02_review_' + mode.replace('-', '_')
        psql('CREATE DATABASE ' + database + ' TEMPLATE b01_clean')
        run_fixture(database, mode)

    original = 'b02_review_fresh'
    restored = 'b02_review_recovered'
    tables = ['iam.principal', *ADDED_TABLES[16], *ADDED_TABLES[17], 'sas.tenant', 'ops.command_receipt']
    before = snapshot(psql, original, tables)
    assert before['sas.platform_activation_review'] and not before['sas.tenant'] and not before['ops.command_receipt']
    psql('CREATE DATABASE ' + restored)
    psql(dump_database(original), db=restored)
    assert snapshot(psql, restored, tables) == before
    for database in [original, restored]:
        psql((tests / 'configuration-proof-native.sql').read_text(), db=database)
    run_fixture(restored, 'restore')
    return {'signed_cases': modes, 'populated_restore': True}

def verify_owned_fixtures(psql, dump_database, socket_dir):
    tests = Path(__file__).resolve().parent
    results = {}
    for fixture, name, version in [('owned-portfolio', 'portfolio', 18), ('activation-policy', 'lane', 20)]:
        # Each fixture has a different explicitly signed, private root.
        original = 'b02_' + name
        restored = original + '_restore'
        public_proof = socket_dir.parent / (name + '-public-proof.json')
        psql('CREATE DATABASE ' + original + ' TEMPLATE b01_clean')
        psql((tests / 'fixtures.sql').read_text(), db=original)
        def run(db, mode):
            subprocess.run(['node', str(tests / (fixture + '.mjs')), str(socket_dir), db, mode,
                            str(public_proof)], stdout=subprocess.PIPE, check=True, timeout=60,
                           env={'PATH': os.environ['PATH'], 'PGPASSFILE': os.devnull})
        run(original, 'seed')
        tables = [*BASE_TABLES, *ADDED_TABLES[16], *ADDED_TABLES[17], *ADDED_TABLES[version]]
        before = snapshot(psql, original, tables)
        psql('CREATE DATABASE ' + restored)
        psql(dump_database(original), db=restored)
        assert snapshot(psql, restored, tables) == before
        run(restored, 'restore')
        results[name] = ['signed fixture', 'restored original proof']
    return results

def verify_authority_chain(psql, dump_database, socket_dir):
    tests = Path(__file__).resolve().parent
    # The isolated fixture stores public verification evidence across restore.
    # Its signing keys stay in the native Node fixture process.
    def signed_authority(db, mode, checkpoint):
        effects = ['sas.tenant', 'iam.membership', 'iam.authority_grant', 'ops.occurrence',
                   'ops.command_receipt', 'int.outbox', 'int.inbox']
        before = snapshot(psql, db, effects)
        subprocess.run(['node', str(tests / 'platform-authority.mjs'), str(socket_dir),
                        db, mode, str(checkpoint)], stdout=subprocess.PIPE, text=True, check=True,
                       env={'PATH': os.environ['PATH'], 'PGPASSFILE': os.devnull})
        assert snapshot(psql, db, effects) == before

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
            if version == 16:
                signed_authority(db, 'seed', socket_dir.parent / (db + '-public-proof.json'))
    before = snapshot(psql, upgrade, tables)
    ledger = 'SELECT sequence,name,sha256,applied_at FROM foundation.migration ORDER BY sequence'
    ledger_before = psql(ledger, db=upgrade)
    psql(migration_through(latest), db=upgrade)
    assert snapshot(psql, upgrade, tables) == before
    psql('CREATE DATABASE '+restored)
    psql(dump_database(upgrade), db=restored)
    for version in FIXTURES:
        exercise(restored, version, False)
    checkpoint = socket_dir.parent / (upgrade + '-public-proof.json')
    signed_authority(restored, 'restore', checkpoint)
    assert snapshot(psql, restored, tables) == before
    assert psql(ledger, db=restored) == psql(ledger, db=upgrade) == ledger_before
    stale = 'b02_authority_stale'
    psql('CREATE DATABASE ' + stale)
    psql(migration_through(latest), db=stale)
    psql((tests / 'fixtures.sql').read_text(), db=stale)
    signed_authority(stale, 'stale', checkpoint)
    return {'fresh': True, 'upgraded_from_010_through': latest, 'populated_restore': True,
            'signed_platform_grant': ['fresh', 'populated upgrade', 'restore', 'stale snapshot rejected'],
            'owned_review': verify_platform_review(psql, dump_database, socket_dir),
            'owned_fixtures': verify_owned_fixtures(psql, dump_database, socket_dir),
            'tables_preserved': len(tables),
            'restore_sha256': hashlib.sha256(json.dumps(before, sort_keys=True).encode()).hexdigest()}
