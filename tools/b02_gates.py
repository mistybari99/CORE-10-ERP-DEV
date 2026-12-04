"""Explicit B02 PostgreSQL receipt gates (CR-B02-MC-GENESIS-028-01 item 5).
Every required scenario must be present AND have the exact expected value. Unknown extra scenarios are allowed only
if they are themselves passing strings; structured values are validated by name, never ignored. Adding a scenario to a
suite without adding it here fails the gate (strict key sets)."""
import re

PASS = 'pass'
FK = re.compile(r'^0/([0-9]+)$')
MIN_FKS = 100  # validated foreign keys in a full migration set; a shrinking count signals a dropped constraint


def _fk(value, gate):
    m = FK.match(value) if isinstance(value, str) else None
    if not m or int(m.group(1)) < MIN_FKS:
        raise ValueError(f'{gate}: restored foreign-key count must be 0 unvalidated of >= {MIN_FKS}, got {value!r}')


def _restore(entry, gate):
    if not isinstance(entry, dict) or set(entry) != {'result', 'fk_unvalidated_over_total'} or not isinstance(entry['result'], str) or not entry['result']:
        raise ValueError(f'{gate}: restore evidence must be {{result, fk_unvalidated_over_total}}')
    _fk(entry['fk_unvalidated_over_total'], gate)


def _codes(entry, required, allowed, gate, name):
    if not isinstance(entry, dict) or set(entry) != set(required):
        raise ValueError(f'{gate}.{name}: expected exactly {sorted(required)}, got {sorted(entry) if isinstance(entry, dict) else entry!r}')
    bad = {k: v for k, v in entry.items() if v not in allowed}
    if bad:
        raise ValueError(f'{gate}.{name}: unexpected SQLSTATE/refusal {bad}')


# gate -> (required pass scenarios, extra validators)
SPEC = {
    'native_review_postgres': {
        'pass': ['create_replay_conflict', 'negative_authority_scope_version', 'rollback_on_revalidation_failure', 'quorum_replay_immutability_no_effect',
                 'contention_and_command_idempotency', 'tenant_isolation', 'tampered_receipt_rejected', 'held_writer_fails_closed_and_rolls_back'],
        'other': {}},
    'owned_provisioning_postgres': {
        'pass': ['happy_replay_conflict_immutability', 'approval_negatives', 'concurrency_single_consumption', 'partial_failure_fabrication_sources',
                 'legacy_receipts_and_no_general_completed'],
        'other': {'rejection_reasons': lambda e, g: _codes(e, ['conflicting_replay', 'receipt_update', 'no_approval', 'foreign_tenant_approval'],
                                                           {'owned_provisioning_held', '23514', '55000'}, g, 'rejection_reasons'),
                  'restore': lambda e, g: _restore(e, g)}},
    'approval_state_postgres': {
        'pass': ['settings', 'origination'],
        'other': {
            'no_policy_or_authority_created': lambda e, g: None if e is True else (_ for _ in ()).throw(ValueError(g + ': no_policy_or_authority_created must be true')),
            'settings_negatives': lambda e, g: _codes(e, ['update', 'delete', 'truncate', 'audit_update', 'missing_audit', 'skipped_version', 'wrong_prior_chain', 'wrong_supersedes',
                                                         'time_regression', 'withdrawn_after_withdrawn', 'mismatched_audit', 'foreign_scope', 'bad_action_key'],
                                                        {'23514', '23503'}, g, 'settings_negatives'),
            'origination_negatives': lambda e, g: _codes(e, ['skip_stage', 'update_without_receipt', 'rewrite_digest', 'regress', 'delete_record', 'truncate_record',
                                                            'update_receipt', 'delete_receipt', 'truncate_receipt', 'insert_adopted', 'foreign_scope'],
                                                           {'23514', '23503'}, g, 'origination_negatives'),
            'http_route': lambda e, g: None if e == {'default_denied': 403, 'no_auth': 401, 'forged': 403, 'cross_tenant': 403, 'client_mandatory_flag': 400, 'unknown_field': 400,
                                                     'bad_content_type': 400, 'oversize': 400, 'get_method': 403, 'unknown_op': 403, 'waive_mandatory': 403,
                                                     'resolver_unknown': 403, 'resolver_unknown_catalog': 403} else (_ for _ in ()).throw(ValueError(g + ': http_route results differ')),
            'restore': lambda e, g: _restore(e, g)}},
}


def register(gate, passes, other):
    """Later migrations register their own strict gates here."""
    SPEC[gate] = {'pass': list(passes), 'other': dict(other)}


def validate(receipt):
    for gate, spec in SPEC.items():
        entry = receipt.get(gate)
        if not isinstance(entry, dict) or not entry:
            raise ValueError('B02 gate missing from PostgreSQL receipt: ' + gate)
        expected = set(spec['pass']) | set(spec['other'])
        if set(entry) != expected:
            raise ValueError(f'{gate}: scenario set differs; missing {sorted(expected - set(entry))} unexpected {sorted(set(entry) - expected)}')
        for name in spec['pass']:
            if entry[name] != PASS:
                raise ValueError(f'{gate}.{name} is not pass: {entry[name]!r}')
        for name, check in spec['other'].items():
            check(entry[name], gate)
    return True
