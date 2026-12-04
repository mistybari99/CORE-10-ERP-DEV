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


def _truthy(*keys):
    def check(entry, gate):
        if not isinstance(entry, dict) or set(entry) != set(keys) or any(entry[k] is not True for k in keys):
            raise ValueError(f'{gate}: expected exactly these true flags {sorted(keys)}, got {entry!r}')
    return check


def _mixed(required_codes, true_flags=()):
    """A dict of SQLSTATE refusals plus optional true flags, with exact keys."""
    def check(entry, gate):
        codes, flags = required_codes, set(true_flags)
        if not isinstance(entry, dict) or set(entry) != set(codes) | flags:
            raise ValueError(f'{gate}: expected exactly {sorted(set(codes) | flags)}, got {sorted(entry) if isinstance(entry, dict) else entry!r}')
        for k, allowed in codes.items():
            if entry[k] not in allowed:
                raise ValueError(f'{gate}.{k}: unexpected SQLSTATE {entry[k]!r}, expected one of {sorted(allowed)}')
        for k in flags:
            if entry[k] is not True:
                raise ValueError(f'{gate}.{k} must be true')
    return check


C14 = {'23514'}
C14_3 = {'23514', '23503'}
C14_5 = {'23514', '23505'}
register('genesis_route_postgres', ['genesis'], {
    'scope_decision_producer': _mixed({k: C14_3 | {'23502'} for k in ['no_grant_for_action', 'other_principals_membership', 'missing_membership', 'future_dated',
                                                                    'before_grant_valid', 'deny_overrides_allow']}, ['valid_allow_recorded']),
    'route_creation': _mixed({k: C14 for k in ['wrong_authority_action', 'other_actors_decision', 'bad_route_version', 'not_approval_family',
                                                'expiry_before_creation', 'duplicate_live_route']}),
    'route_immutable': _mixed({k: C14 for k in ['update', 'delete', 'truncate']}),
    'production_hold_still_fails_closed': lambda e, g: None if e is True else (_ for _ in ()).throw(ValueError(g + ': production hold control must be true')),
    'stage_basis': _mixed({**{k: C14_3 for k in ['neither_basis', 'both_bases', 'wrong_stage_key', 'wrong_order', 'request_binds_different_definition',
                                                  'request_wrong_action', 'unknown_route', 'zero_reviewers', 'ordinary_stage_null_policy']},
                           'second_stage_for_same_route': {'23505'}}),
    'review_independence': _mixed({**{k: C14_3 for k in ['requester_self_approval', 'intent_actor_review', 'other_reviewers_decision', 'wrong_route_policy_digest',
                                                          'review_before_request', 'ordinary_basis_on_genesis_stage', 'both_bases', 'neither_basis']},
                                   'duplicate_reviewer_vote': {'23505'}}),
    'stage_quorum': _mixed({'early_approval': C14, 'one_of_two': C14}, ['two_of_two']),
    'after_genesis': _mixed({k: C14_5 for k in ['new_stage_on_consumed_route', 'new_route_for_same_scope_family', 'review_on_consumed_route']}),
    'revocation': _mixed({**{k: C14 for k in ['wrong_authority_action', 'before_creation', 'replacement_while_live', 'stage_on_revoked_route', 'update_revocation']},
                          'duplicate_revocation': {'23505'}}, ['replacement_after_revocation']),
    'expiry': _mixed({'stage_on_expired_route': C14}, ['replacement_after_expiry']),
    'isolation': _mixed({'foreign_route_in_stage': C14_3}),
    'restore': lambda e, g: _restore(e, g)})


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
